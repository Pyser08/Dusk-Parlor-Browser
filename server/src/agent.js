// 서버 Chrome의 리수 페이지 안에 주입되는 스크립트.
// DOM을 직렬화하고, 바뀐 부분만 __parlorEmit 바인딩으로 내보낸다.
(() => {
  // 모든 프레임(플러그인 iframe 포함)에서 실행된다. 어느 프레임의 메시지인지는
  // 서버가 바인딩 호출의 실행 맥락으로 구분해 붙인다(DESIGN-frames.md).
  if (window.__parlor) return;
  const emit = (ops) => { if (ops.length) try { window.__parlorEmit(JSON.stringify(ops)); } catch {} };

  const ids = new WeakMap();
  const byId = new Map();
  const skipped = new WeakSet();
  let nextId = 1;
  let sent = new Set(); // 클라이언트가 이미 가진 노드 id

  const idOf = (n) => {
    let i = ids.get(n);
    if (!i) { i = nextId++; ids.set(n, i); byId.set(i, new WeakRef(n)); }
    return i;
  };
  const node = (i) => byId.get(i)?.deref() || null;
  const known = (n) => { const i = ids.get(n); return i && sent.has(i) ? i : 0; };

  // blob: 주소는 폰에서 열 수 없으니 서버 경유 주소로 바꾼다.
  const fix = (v) => (v.indexOf('blob:') < 0 ? v
    : v.replace(/blob:[^\s"'()<>]+/g, (u) => '/__parlor/blob?u=' + encodeURIComponent(u)));
  const isField = (n) => n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' || n.tagName === 'SELECT';
  const SKIP_LINK = /modulepreload|preload|prefetch|manifest/i;
  const keep = (n) => n.nodeType === 1 || n.nodeType === 3 || n.nodeType === 8;
  // iframe 내용은 프레임별로 따로 미러하므로 원본 문서 주소(src/srcdoc)는 보내지 않는다.
  const FRAME_ATTR = /^(src|srcdoc)$/i;
  const dropAttr = (n, name) => /^on/i.test(name) || (n.tagName === 'IFRAME' && FRAME_ATTR.test(name));

  function ser(n) {
    const i = idOf(n);
    sent.add(i);
    if (n.nodeType === 3) {
      return { i, t: 3, v: n.parentNode?.nodeName === 'STYLE' ? fix(n.data) : n.data };
    }
    if (n.nodeType !== 1) return { i, t: 8 };
    const tag = n.tagName;
    // 스크립트는 폰으로 보내지 않는다(실행은 서버에서만).
    if (tag === 'SCRIPT' || tag === 'NOSCRIPT' || tag === 'BASE' ||
        (tag === 'LINK' && SKIP_LINK.test(n.getAttribute('rel') || ''))) {
      skipped.add(n);
      return { i, t: 8 };
    }
    const a = [];
    for (const at of n.attributes) if (!dropAttr(n, at.name)) a.push([at.name, fix(at.value)]);
    const o = { i, t: 1, n: n.localName, a, c: [] };
    if (n.namespaceURI !== 'http://www.w3.org/1999/xhtml') o.ns = n.namespaceURI;
    if (isField(n)) {
      o.v = n.value;
      if (n.type === 'checkbox' || n.type === 'radio') o.k = n.checked;
    }
    for (const c of n.childNodes) if (keep(c)) o.c.push(ser(c));
    return o;
  }

  function unsend(n) {
    const i = ids.get(n);
    if (i) sent.delete(i);
    for (const c of n.childNodes) unsend(c);
  }

  // 리수는 답변이 한 토막 올 때마다 메시지 HTML을 통째로 갈아 끼운다. 그대로 보내면 같은 글을 매번 다시
  // 보내고 폰도 매번 새로 그린다. 그래서 빠진 노드와 새 노드를 짝지어 id를 물려주고 달라진 곳만 보낸다.
  // 자기 상태가 있는 요소(입력칸·캔버스·iframe·소리 등)와 폰에 보내지 않는 요소는 짝짓지 않는다.
  const NO_MORPH = /^(script|noscript|base|link|style|iframe|canvas|video|audio|input|textarea|select|option|object|embed)$/i;
  function morph(old, n, ops, dirty) {
    const i = known(old);
    if (!i || known(n) || old.isConnected || dirty.has(old) || skipped.has(old) || old.nodeType !== n.nodeType) return 0;
    if (n.nodeType === 1) {
      if (old.localName !== n.localName || old.namespaceURI !== n.namespaceURI || NO_MORPH.test(n.localName)) return 0;
      if (n.localName.includes('-') || old.isContentEditable || n.isContentEditable) return 0;
    }
    ids.delete(old);
    ids.set(n, i);
    byId.set(i, new WeakRef(n));
    if (n.nodeType === 3) {
      if (n.data !== old.data) {
        ops.push(old.data && n.data.startsWith(old.data)
          ? { op: 'more', i, v: n.data.slice(old.data.length) } : { op: 'text', i, v: n.data });
      }
      return i;
    }
    if (n.nodeType !== 1) return i;
    for (const at of n.attributes) {
      if (!dropAttr(n, at.name) && old.getAttribute(at.name) !== at.value) ops.push({ op: 'attr', i, k: at.name, v: fix(at.value) });
    }
    for (const at of old.attributes) {
      if (!dropAttr(n, at.name) && !n.hasAttribute(at.name)) ops.push({ op: 'attr', i, k: at.name, v: null });
    }
    const was = [...old.childNodes].filter(keep);
    const now = [...n.childNodes].filter(keep);
    let same = was.length === now.length;
    const c = now.map((ch, k) => {
      const have = known(ch);
      const r = have || (was[k] ? morph(was[k], ch, ops, dirty) : 0);
      if (!r || have) same = false;
      return r ? { r } : ser(ch);
    });
    if (!same) ops.push({ op: 'kids', p: i, c });
    return i;
  }

  const mo = new MutationObserver((recs) => {
    const ops = [];
    const dirty = new Set();
    const removed = new Set();
    const gone = new Map(); // 부모 → 빠진 노드들(순서대로)
    for (const r of recs) {
      const t = r.target;
      if (r.type === 'childList') {
        if (known(t) && !skipped.has(t)) dirty.add(t);
        for (const n of r.removedNodes) {
          removed.add(n);
          if (!keep(n)) continue;
          if (!gone.has(t)) gone.set(t, []);
          gone.get(t).push(n);
        }
        continue;
      }
      const ti = known(t);
      if (!ti) continue;
      if (r.type === 'attributes') {
        if (dropAttr(t, r.attributeName) || skipped.has(t)) continue;
        const v = t.getAttribute(r.attributeName);
        ops.push({ op: 'attr', i: ti, k: r.attributeName, v: v == null ? null : fix(v) });
      } else if (r.type === 'characterData') {
        if (t.parentNode && skipped.has(t.parentNode)) continue;
        ops.push({ op: 'text', i: ti, v: t.parentNode?.nodeName === 'STYLE' ? fix(t.data) : t.data });
      }
    }
    for (const p of dirty) {
      if (!p.isConnected) continue;
      const c = [];
      const olds = (gone.get(p) || []).filter((n) => !n.isConnected && known(n));
      let k = 0;
      for (const ch of p.childNodes) {
        if (!keep(ch)) continue;
        let ci = known(ch);
        if (!ci && k < olds.length) ci = morph(olds[k++], ch, ops, dirty);
        c.push(ci ? { r: ci } : ser(ch));
      }
      ops.push({ op: 'kids', p: ids.get(p), c });
    }
    for (const n of removed) if (!n.isConnected) unsend(n);
    emit(ops);
  });

  // 복사: 서버 Chrome의 클립보드가 아니라 폰 클립보드로 보낸다.
  const emitClip = (t) => { if (t) emit([{ op: 'clip', text: String(t) }]); };
  if (window.Clipboard) {
    const cw = Clipboard.prototype.writeText;
    const cwr = Clipboard.prototype.write;
    Clipboard.prototype.writeText = function (t) { emitClip(t); return cw.call(this, t).catch(() => {}); };
    Clipboard.prototype.write = function (items) {
      for (const it of items || []) {
        if (it.types?.includes('text/plain')) it.getType('text/plain').then((b) => b.text()).then(emitClip, () => {});
      }
      return cwr.call(this, items).catch(() => {});
    };
  }
  // 클립보드 읽기: 서버 클립보드가 아니라 폰에서 붙여넣은 내용을 돌려준다.
  const clipWait = new Map();
  let clipReq = 0;
  const askClip = () => new Promise((ok, no) => {
    const id = ++clipReq;
    clipWait.set(id, { ok, no });
    emit([{ op: 'clipread', id }]);
    setTimeout(() => { if (clipWait.delete(id)) no(new DOMException('시간 초과', 'NotAllowedError')); }, 120000);
  });
  if (window.Clipboard) {
    Clipboard.prototype.readText = function () { return askClip(); };
    Clipboard.prototype.read = function () {
      return askClip().then((t) => [new ClipboardItem({ 'text/plain': new Blob([t], { type: 'text/plain' }) })]);
    };
  }
  const exec = Document.prototype.execCommand;
  Document.prototype.execCommand = function (cmd, ...rest) {
    if (String(cmd).toLowerCase() === 'copy') {
      const a = this.activeElement;
      emitClip(a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT')
        ? a.value.slice(a.selectionStart ?? 0, a.selectionEnd ?? 0) : String(this.getSelection?.() || ''));
    }
    return exec.call(this, cmd, ...rest);
  };
  // 알림: 서버 화면이 아니라 폰 안내 화면에 띄운다.
  class ParlorNotification extends EventTarget {
    constructor(title, opts = {}) {
      super();
      this.title = String(title);
      this.body = String(opts.body ?? '');
      emit([{ op: 'notify', title: this.title, body: this.body }]);
    }
    close() {}
    static get permission() { return 'granted'; }
    static requestPermission(cb) { cb?.('granted'); return Promise.resolve('granted'); }
  }
  try { window.Notification = ParlorNotification; } catch {}

  // 소리: 서버 Chrome은 소리가 꺼져 있으므로 재생·정지를 폰에 알려 폰에서 재생한다.
  // 원래 재생도 그대로 둬서 ended 같은 이벤트에 기대는 앱 로직은 그대로 돈다.
  const mediaIds = new WeakMap();
  let nextMedia = 1;
  const mediaId = (el) => { let m = mediaIds.get(el); if (!m) { m = nextMedia++; mediaIds.set(el, m); } return m; };
  const phoneUrl = (u) => {
    if (!u) return '';
    if (u.startsWith(location.origin + '/')) return u.slice(location.origin.length);
    return fix(u);
  };
  const MP = HTMLMediaElement.prototype;
  const origPlay = MP.play;
  const origPause = MP.pause;
  MP.play = function () {
    emit([{ op: 'media', m: mediaId(this), i: known(this), action: 'play', src: phoneUrl(this.currentSrc || this.src),
      loop: !!this.loop, volume: this.muted ? 0 : this.volume, t: this.currentTime || 0, video: this.tagName === 'VIDEO' }]);
    return origPlay.call(this);
  };
  MP.pause = function () {
    emit([{ op: 'media', m: mediaId(this), i: known(this), action: 'pause' }]);
    return origPause.call(this);
  };
  // TTS
  if (window.SpeechSynthesis) {
    const sp = SpeechSynthesis.prototype.speak;
    const sc = SpeechSynthesis.prototype.cancel;
    SpeechSynthesis.prototype.speak = function (u) {
      emit([{ op: 'speak', text: String(u?.text ?? ''), lang: u?.lang || '', rate: u?.rate ?? 1, pitch: u?.pitch ?? 1, volume: u?.volume ?? 1, voice: u?.voice?.name || '' }]);
      try { return sp.call(this, u); } catch {}
    };
    SpeechSynthesis.prototype.cancel = function () {
      emit([{ op: 'speak-cancel' }]);
      return sc.call(this);
    };
  }

  // 캔버스: 그림은 DOM에 없으므로 바뀔 때마다 이미지로 보낸다. WebGL은 그린 뒤에도 읽을 수 있게 한다.
  const getCtx = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, opts) {
    if (/webgl/i.test(type)) opts = { ...(opts || {}), preserveDrawingBuffer: true };
    return getCtx.call(this, type, opts);
  };
  // 그림을 이미지로 바꾸는(인코딩) 일은 무겁고 리수 화면을 멈추게 한다. 그래서
  //  · 실제로 그린 캔버스만(그리기 함수를 부르면 '바뀜' 표시) 다시 만든다. 그대로 있는 캔버스는 건드리지 않는다.
  //  · 큰 캔버스는 긴 변 1024px로 줄여서 webp로 만든다(폰은 원래 크기로 늘려 그린다).
  //  · 계속 움직이는 캔버스는 인코딩에 걸린 시간의 8배(최소 0.4초)마다 한 번만 보낸다.
  const dirty = new WeakSet();
  const canvasLast = new WeakMap(); // 캔버스 → { d, next }
  const mark = (c) => { if (c) dirty.add(c); };
  const C2D = window.CanvasRenderingContext2D?.prototype;
  if (C2D) {
    for (const k of ['fillRect', 'clearRect', 'strokeRect', 'fill', 'stroke', 'drawImage', 'putImageData', 'fillText', 'strokeText', 'reset', 'roundRect', 'drawFocusIfNeeded']) {
      const f = C2D[k];
      if (typeof f !== 'function') continue;
      C2D[k] = function (...a) { mark(this.canvas); return f.apply(this, a); };
    }
  }
  for (const P of [window.WebGLRenderingContext?.prototype, window.WebGL2RenderingContext?.prototype]) {
    if (!P) continue;
    for (const k of ['drawArrays', 'drawElements', 'clear', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) {
      const f = P[k];
      if (typeof f !== 'function') continue;
      P[k] = function (...a) { mark(this.canvas); return f.apply(this, a); };
    }
  }
  const BRC = window.ImageBitmapRenderingContext?.prototype;
  if (BRC?.transferFromImageBitmap) { const f = BRC.transferFromImageBitmap; BRC.transferFromImageBitmap = function (...a) { mark(this.canvas); return f.apply(this, a); }; }
  const shrink = document.createElement('canvas');
  const encode = (c) => {
    const big = Math.max(c.width, c.height);
    let src = c;
    if (big > 1024) {
      const r = 1024 / big;
      shrink.width = Math.max(1, Math.round(c.width * r));
      shrink.height = Math.max(1, Math.round(c.height * r));
      const g = shrink.getContext('2d');
      g.clearRect(0, 0, shrink.width, shrink.height);
      g.drawImage(c, 0, 0, shrink.width, shrink.height);
      src = shrink;
    }
    return src.toDataURL('image/webp', 0.85);
  };
  setInterval(() => {
    const now = performance.now();
    for (const c of document.getElementsByTagName('canvas')) {
      if (c === shrink) continue;
      const i = known(c);
      if (!i || !c.width || !c.height || !c.getClientRects().length) continue;
      const last = canvasLast.get(c);
      if (last && !dirty.has(c)) continue;          // 처음 본 캔버스는 한 번 보낸다
      if (last && now < last.next) continue;         // 너무 자주 보내지 않는다
      dirty.delete(c);
      const t0 = performance.now();
      let d;
      try { d = encode(c); } catch { continue; } // 다른 출처 그림으로 오염된 캔버스
      const took = performance.now() - t0;
      canvasLast.set(c, { d, next: performance.now() + Math.max(400, took * 8) });
      if (last && last.d === d) continue;
      emit([{ op: 'canvas', i, d }]);
    }
  }, 200);

  // 서버 화면은 아무도 보지 않으므로 그리지 않는다. 투명(opacity:0)이면 배치·누르기 판정은 그대로 되고
  // Chrome이 흐림·그림자·움직이는 배경 등을 실제로 칠하는 일만 건너뛴다.
  // 문서에 태그를 넣지 않는 방식(adoptedStyleSheets)이라 폰으로는 전해지지 않는다.
  if (!window.__parlorPaint) {
    const hide = new CSSStyleSheet();
    hide.replaceSync('html{opacity:0!important}');
    const noPaint = () => {
      if (!document.adoptedStyleSheets.includes(hide)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, hide];
    };
    noPaint();
    setInterval(noPaint, 1000); // 앱이 목록을 통째로 바꿔도 다시 넣는다
  }

  // Chrome 전용 파일 API는 서버 화면에서만 열리므로 막아서, 리수가 input[type=file]·다운로드 링크를 쓰게 한다.
  for (const k of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) {
    try { delete Window.prototype[k]; delete window[k]; } catch {}
  }

  // 입력값: 이벤트와 프로그램에서 바꾼 값(전송 후 비우기 등)을 모두 잡는다.
  const pendingVals = new Map();
  let valQueued = false;
  const flushVals = () => {
    valQueued = false;
    const ops = [];
    for (const [i, n] of pendingVals) ops.push({ op: 'val', i, v: n.value, k: !!n.checked });
    pendingVals.clear();
    emit(ops);
  };
  const queueVal = (n) => {
    const i = known(n);
    if (!i) return;
    pendingVals.set(i, n);
    if (!valQueued) { valQueued = true; queueMicrotask(flushVals); }
  };
  for (const C of [HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement]) {
    for (const prop of ['value', 'checked', 'selectedIndex']) {
      const d = Object.getOwnPropertyDescriptor(C.prototype, prop);
      if (!d || !d.set) continue;
      Object.defineProperty(C.prototype, prop, {
        ...d,
        set(v) { d.set.call(this, v); queueVal(this); },
      });
    }
  }
  const onVal = (e) => { if (e.target instanceof Element && isField(e.target)) queueVal(e.target); };
  document.addEventListener('input', onVal, true);
  document.addEventListener('change', onVal, true);

  // 스크롤(리수의 자동 맨아래 스크롤 등)
  const scrolls = new Map();
  let scrollQueued = false;
  document.addEventListener('scroll', (e) => {
    const t = e.target === document ? document.scrollingElement : e.target;
    const i = t && known(t);
    if (!i) return;
    scrolls.set(i, t);
    if (scrollQueued) return;
    scrollQueued = true;
    setTimeout(() => {
      scrollQueued = false;
      const ops = [];
      for (const [i, t] of scrolls) ops.push({ op: 'scroll', i, x: t.scrollLeft, y: t.scrollTop });
      scrolls.clear();
      emit(ops);
    }, 30);
  }, true);

  function snap() {
    sent = new Set();
    const root = document.documentElement;
    if (!root) return;
    const ops = [{ op: 'snap', root: ser(root), title: document.title }];
    const se = document.scrollingElement;
    if (se && known(se)) ops.push({ op: 'scroll', i: known(se), x: se.scrollLeft, y: se.scrollTop });
    emit(ops);
  }

  mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });

  // 폰의 터치는 아이콘 안쪽 SVG 조각(폭 0인 선 등)을 눌린 요소로 잡는다. 그런 조각은 크기가 없어
  // 누를 좌표를 못 구하므로 아이콘 전체(<svg>)를 기준으로 삼는다.
  const tapTarget = (n) => {
    if (n && n.nodeType !== 1) n = n.parentElement;
    if (n instanceof SVGElement && n.ownerSVGElement) {
      let svg = n.ownerSVGElement;
      while (svg.ownerSVGElement) svg = svg.ownerSVGElement;
      n = svg;
    }
    return n;
  };

  const caret = (n, s, e) => {
    if (n && s != null) try { n.setSelectionRange(s, e ?? s); } catch {} // 숫자 칸 등은 커서를 못 맞춘다
  };

  // 여러 줄 칸의 Enter가 줄바꿈인지 '보내기'인지는 앱만 안다. 폰은 일단 줄을 바꿔 보여 주고,
  // 앱이 막았는지(보내기였는지)를 여기서 알려 주면 되돌리고 다음부터는 바꾸지 않는다.
  window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key !== 'Enter' || t?.tagName !== 'TEXTAREA') return;
    setTimeout(() => { const i = known(t); if (i) emit([{ op: 'enter', i, h: e.shiftKey, p: e.defaultPrevented }]); });
  }, true);

  window.__parlor = {
    snap,
    node,
    // 서버가 iframe 요소(DOM.getFrameOwner로 찾은)의 노드 id를 알아내는 데 쓴다.
    idOf,
    // iframe 내용 영역의 화면 좌표(클릭 좌표를 프레임 안 → 바깥으로 바꿀 때)
    frameOffset(i) {
      const n = node(i);
      if (!n || !n.isConnected) return null;
      const r = n.getBoundingClientRect();
      const cs = getComputedStyle(n);
      return { x: r.left + n.clientLeft + parseFloat(cs.paddingLeft), y: r.top + n.clientTop + parseFloat(cs.paddingTop) };
    },
    // 클릭할 화면 좌표. 다른 요소에 가려져 있으면 null(→ el.click()으로 대체), iframe에 가려졌으면 { covered }.
    point(i, fx, fy, noScroll) {
      const orig = node(i);
      const n = tapTarget(orig);
      if (!n || !n.isConnected || !n.getBoundingClientRect) return null;
      if (!noScroll) n.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      const r = n.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      // 폰에서 누른 자리(요소 안 비율)가 있으면 그 자리를 먼저 누른다. 큰 배경처럼 가운데가 가려진 요소 때문.
      if (n === orig && Number.isFinite(fx) && Number.isFinite(fy)) {
        const px = r.left + fx * r.width;
        const py = r.top + fy * r.height;
        const h = document.elementFromPoint(px, py);
        if (h && (h === n || n.contains(h))) return { x: px, y: py };
      }
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      // 플러그인 창(iframe)에 가려져 있으면 누르지 않는다. 폰에서 창 안을 누른 것이 잘못 와도
      // 아래 화면 버튼이 눌리지 않게(iPad 크롬에서 창이 겹겹이 열리던 문제).
      if (hit && hit.tagName === 'IFRAME' && hit !== n && !n.contains(hit)) return { covered: true };
      if (!hit || !(hit === n || n.contains(hit))) return null;
      return { x, y };
    },
    // 폰의 서식 편집기(contenteditable)에서 친 글자. Svelte bind:textContent 등은 input 이벤트로 읽는다.
    edit(i, v) {
      const n = node(i);
      if (!n) return;
      n.focus?.();
      n.textContent = v;
      n.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    },
    clipAnswer(id, text) {
      const w = clipWait.get(id);
      if (!w) return;
      clipWait.delete(id);
      if (text == null) w.no(new DOMException('사용자가 취소함', 'NotAllowedError'));
      else w.ok(String(text));
    },
    // 우클릭 자리를 못 구했을 때의 대체
    context(i) {
      let n = tapTarget(node(i));
      if (n && n.nodeType !== 1) n = n.parentElement;
      n?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
    },
    click(i) {
      let n = tapTarget(node(i));
      while (n && typeof n.click !== 'function') n = n.parentElement; // SVG 요소에는 click()이 없다
      n?.click();
    },
    // 키를 누르기 전: 그 칸에 포커스와 커서 자리를 맞춘다. 서식 편집기는 커서를 맞출 수 없어 false.
    focus(i, s, e) {
      const n = node(i);
      n?.focus?.();
      caret(n, s, e);
      return !!n && !n.isContentEditable;
    },
    // 플러그인 iframe(별도 프로세스) 안의 키 입력. 헤드리스 Chrome에서 실제 키 이벤트를 OOPIF로
    // 보내면 그 뒤 마우스 입력이 iframe에 닿지 않는 문제가 있어(DESIGN-frames.md) 이벤트를 직접 만든다.
    key(i, k) {
      const n = (i && node(i)) || document.activeElement || document.body;
      n.focus?.();
      caret(n, k.s, k.e);
      const init = { key: k.key, code: k.key, bubbles: true, cancelable: true, composed: true,
        shiftKey: !!k.shift, ctrlKey: !!k.ctrl, altKey: !!k.alt, metaKey: !!k.meta };
      const go = n.dispatchEvent(new KeyboardEvent('keydown', init));
      if (go && k.key === 'Enter' && !k.ctrl && !k.alt && !k.meta) {
        if (n.tagName === 'INPUT' && n.form) n.form.requestSubmit?.();
        else if (n.tagName === 'TEXTAREA') {
          n.setRangeText('\n', n.selectionStart, n.selectionEnd, 'end');
          n.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertLineBreak' }));
        } else if (n.tagName === 'BUTTON') n.click();
      }
      n.dispatchEvent(new KeyboardEvent('keyup', init));
    },
    apply(ev) {
      const n = ev.i ? node(ev.i) : document.scrollingElement;
      if (!n) return;
      if (ev.type === 'scroll') { n.scrollLeft = ev.x; n.scrollTop = ev.y; return; }
      if (ev.type === 'input' || ev.type === 'change') {
        if (n.type === 'checkbox' || n.type === 'radio') n.checked = !!ev.k;
        else n.value = ev.v;
        n.dispatchEvent(new Event(ev.type, { bubbles: true }));
      }
    },
    async blob(u) {
      const r = await fetch(u);
      const b = new Uint8Array(await r.arrayBuffer());
      let s = '';
      for (let k = 0; k < b.length; k += 0x8000) s += String.fromCharCode.apply(null, b.subarray(k, k + 0x8000));
      return { t: r.headers.get('content-type') || 'application/octet-stream', d: btoa(s) };
    },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', snap, { once: true });
  else snap();
})();
