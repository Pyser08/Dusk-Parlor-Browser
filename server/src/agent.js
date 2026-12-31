// 서버 Chrome의 리수 페이지 안에 주입되는 스크립트.
// DOM을 직렬화하고, 바뀐 부분만 __parlorEmit 바인딩으로 내보낸다.
(() => {
  // 모든 프레임(플러그인 iframe 포함)에서 실행된다. 어느 프레임의 메시지인지는
  // 서버가 바인딩 호출의 실행 맥락으로 구분해 붙인다(DESIGN-frames.md).
  if (window.__parlor) return;
  // 리스는 창이 초점을 다시 받으면 파일 고르기를 취소한 것으로 친다. 폰에서 고르는 동안에는 그 신호를 막는다.
  // 창에 오는 신호는 등록한 순서대로 불리므로, 리스보다 먼저 실행되는 여기서 걸어 둔다.
  const picking = new Set();
  window.addEventListener('focus', (e) => { if (picking.size && e.target === window) e.stopImmediatePropagation(); }, true);
  const emit = (ops) => { if (ops.length) try { window.__parlorEmit(JSON.stringify(ops)); } catch {} };

  const ids = new WeakMap();
  const byId = new Map();
  const skipped = new WeakSet();
  let nextId = 1;
  let sent = new Set(); // 클라이언트가 이미 가진 노드 id
  let kidsOf = new Map(); // 노드 id → 폰이 지금 가진 자식 id들(순서대로)

  const idOf = (n) => {
    let i = ids.get(n);
    if (!i) { i = nextId++; ids.set(n, i); }
    if (!byId.has(i)) byId.set(i, new WeakRef(n)); // 떼었다가(unsend) 다시 붙인 노드
    return i;
  };
  const at = (i) => byId.get(i)?.deref() || null;
  // 밖(폰 입력)에서 id로 찾을 때: 모아 둔 변화를 먼저 반영해야 방금 새로 만든 노드로 이어진다
  const node = (i) => { flush(); return at(i); };
  const known = (n) => { const i = ids.get(n); return i && sent.has(i) ? i : 0; };

  // blob: 주소는 폰에서 열 수 없으니 서버 경유 주소로 바꾼다.
  const fix = (v) => (v.indexOf('blob:') < 0 ? v
    : v.replace(/blob:[^\s"'()<>]+/g, (u) => '/__parlor/blob?u=' + encodeURIComponent(u)));
  // 플러그인 창에는 받아 오기(fetch)를 막아 둔 곳이 있어(CSP) 제가 만든 blob도 주소로는 다시 못 읽는다. 만들 때 기억해 두고 바로 꺼낸다.
  // 그림을 띄우고 곧바로 주소를 버리는 앱도 있어서, 작은 것은 버린 뒤에도 폰이 받아 갈 틈(30초)을 준다
  const blobs = new Map(); // 주소 → Blob
  const { createObjectURL, revokeObjectURL } = URL;
  URL.createObjectURL = function (o) { const u = createObjectURL.call(this, o); if (o instanceof Blob) blobs.set(u, o); return u; };
  URL.revokeObjectURL = function (u) {
    const b = blobs.get(String(u));
    if (b) { if (b.size > 5e6) blobs.delete(String(u)); else setTimeout(() => blobs.delete(String(u)), 30000); }
    return revokeObjectURL.call(this, u);
  };
  const isField = (n) => n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' || n.tagName === 'SELECT';
  // ── 그림자 DOM ── 플러그인이 attachShadow로 만든 화면은 문서를 훑어서는 보이지 않고, 변화·입력 신호도 그 안에서만 난다.
  // 그래서 만드는 때를 알아 두고 그림자마다 따로 지켜본다. closed로 만든 것은 밖에서 찾을 수 없어 shades로 기억한다
  const shades = new WeakMap(); // 요소 → 그 그림자
  const roots = new Set();      // 지켜보는 그림자들(WeakRef)
  const born = new Set();       // 아직 폰에 알리지 않은 그림자의 주인
  const shadeOf = (n) => n.shadowRoot || shades.get(n) || null;
  const up = (n) => n.parentNode || n.host || null; // 그림자 밖까지 올라간다
  const within = (a, n) => { for (; n; n = up(n)) if (n === a) return true; return false; };
  const deep = (e) => e.composedPath?.()[0] || e.target; // 그림자 안에서 난 신호의 진짜 요소
  const active = (d = document) => { let a = d.activeElement; for (let s; a && (s = shadeOf(a))?.activeElement; ) a = s.activeElement; return a; };
  const hitAt = (x, y) => { let h = document.elementFromPoint(x, y); for (let s, k; h && (s = shadeOf(h)) && (k = s.elementFromPoint(x, y)) && k !== h; ) h = k; return h; };
  const WATCH = { subtree: true, childList: true, attributes: true, characterData: true, attributeOldValue: true, characterDataOldValue: true };
  function watch(root) {
    mo.observe(root, WATCH);
    for (const [k, f] of heard) root.addEventListener(k, f, true);
  }
  const heard = []; // 문서와 그림자마다 걸 듣개들
  function shade(n) {
    const s = shadeOf(n);
    if (s && !shades.has(n)) { shades.set(n, s); roots.add(new WeakRef(s)); watch(s); }
    return s;
  }
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (o) {
    const s = attach.call(this, o);
    shades.set(this, s); roots.add(new WeakRef(s)); watch(s);
    if (known(this)) { born.add(this); wake(); }
    return s;
  };

  // ── 맨 위에 뜨는 것 ── showModal()로 띄운 대화 상자와 popover는 떠 있는지가 속성에 안 남아서 따로 알린다
  const modals = new Map(); // 떠 있는 대화 상자 → 띄운 차례
  let modalNo = 0;
  const modalOf = (n) => { if (n.localName !== 'dialog' || !n.matches(':modal')) return 0; if (!modals.has(n)) modals.set(n, ++modalNo); return modals.get(n); };
  const topModal = () => { for (const d of modals.keys()) if (!d.isConnected || !d.matches(':modal')) modals.delete(d); return [...modals.keys()].pop(); };
  const popped = (n) => n.hasAttribute('popover') && n.matches(':popover-open');

  const SKIP_LINK = /modulepreload|preload|prefetch|manifest/i;
  const keep = (n) => n.nodeType === 1 || n.nodeType === 3 || n.nodeType === 8;
  // iframe 내용은 프레임별로 따로 미러하므로 원본 문서 주소(src/srcdoc)는 보내지 않는다.
  const FRAME_ATTR = /^(src|srcdoc)$/i;
  const dropAttr = (n, name) => ((name.charCodeAt(0) | 32) === 111 && (name.charCodeAt(1) | 32) === 110) // on으로 시작하는 것
    || (n.localName === 'iframe' && FRAME_ATTR.test(name));

  // 노드 하나를 글로 옮긴 모양. 폰의 build와 짝이다:
  //   글자 { v }, 요소 { n: 이름, a: [속성, 값, …], c: [자식…], ns }, 그 밖 { t: 8 }. 빈 것은 적지 않는다.
  //   그림자가 있으면 s에 같은 모양으로 넣는다. m: 대화 상자가 떠 있는 차례, p: popover가 떠 있음
  //   i(번호)는 바로 앞 노드의 다음 번호면 적지 않는다. 그러면 같은 창을 다시 열 때 글이 똑같아져 압축하면 거의 남지 않는다.
  // 속성은 이름으로 읽는다. n.attributes를 훑으면 속성마다 객체가 생겨 두 배 느리고 메모리에도 계속 남는다.
  const HTML = 'http://www.w3.org/1999/xhtml';
  const SVG = 'http://www.w3.org/2000/svg';
  let last = 0;
  const ser = (n) => { last = -1; return pack(n); }; // 맨 위 노드에는 번호가 꼭 있다
  function pack(n) {
    const i = idOf(n);
    sent.add(i);
    const o = {};
    if (i !== last + 1) o.i = i;
    last = i;
    if (n.nodeType === 3) {
      o.v = n.parentNode?.nodeName === 'STYLE' ? fix(n.data) : n.data;
      return o;
    }
    if (n.nodeType === 11) { kidsIn(n, i, o); return o; } // 그림자
    if (n.nodeType !== 1) { o.t = 8; return o; }
    const tag = n.localName;
    // 스크립트는 폰으로 보내지 않는다(실행은 서버에서만).
    if (tag === 'script' || tag === 'noscript' || tag === 'base' ||
        (tag === 'meta' && n.hasAttribute('http-equiv')) || // 창에 걸린 CSP를 옮기면 폰이 그 창의 그림을 막는다
        (tag === 'link' && SKIP_LINK.test(n.getAttribute('rel') || ''))) {
      skipped.add(n);
      o.t = 8;
      return o;
    }
    o.n = tag;
    if (tag === 'canvas') canvasLast.delete(n); // 폰에는 빈 캔버스가 새로 생기니 그림도 다시 보낸다
    if (n.namespaceURI !== HTML) o.ns = n.namespaceURI === SVG ? 1 : n.namespaceURI;
    const a = [];
    for (const k of n.getAttributeNames()) if (!dropAttr(n, k)) a.push(k, fix(n.getAttribute(k) ?? ''));
    if (a.length) o.a = a;
    if (isField(n)) {
      o.v = n.value;
      if (n.type === 'checkbox' || n.type === 'radio') o.k = n.checked;
    }
    const m = modalOf(n), s = shade(n);
    if (m) o.m = m;
    if (popped(n)) o.p = 1;
    if (s) o.s = pack(s);
    kidsIn(n, i, o);
    return o;
  }
  function kidsIn(n, i, o) {
    const kids = [];
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (!keep(c)) continue;
      (o.c ||= []).push(pack(c));
      kids.push(ids.get(c));
    }
    kidsOf.set(i, kids);
  }

  function unsend(n) {
    const i = ids.get(n);
    // 앱이 자식을 나중에 떼면 변화 기록에 안 잡히므로, 폰이 가진 자식 목록으로도 따라 내려간다(다른 곳에 살아 있으면 그대로 둠)
    const had = kidsOf.get(i) || [];
    if (i) { sent.delete(i); kidsOf.delete(i); }
    const s = n.nodeType === 1 && shadeOf(n);
    if (s) unsend(s);
    for (let c = n.firstChild; c; c = c.nextSibling) unsend(c);
    for (const k of had) { const c = at(k); if (c && sent.has(k) && !c.isConnected) unsend(c); }
    if (i) byId.delete(i); // 남겨 두면 창을 여닫을 때마다 끝없이 쌓인다
  }

  // 리수는 답변이 한 토막 올 때마다 메시지 HTML을 통째로 갈아 끼운다. 그대로 보내면 같은 글을 매번 다시
  // 보내고 폰도 매번 새로 그린다. 그래서 빠진 노드와 새 노드를 짝지어 id를 물려주고 달라진 곳만 보낸다.
  // 자기 상태가 있는 요소(입력칸·캔버스·iframe·소리 등)와 폰에 보내지 않는 요소는 짝짓지 않는다.
  const NO_MORPH = /^(script|noscript|base|link|style|iframe|canvas|video|audio|input|textarea|select|option|object|embed|dialog)$/i;
  function morph(old, n, ops) {
    const i = known(old);
    if (!i || known(n) || old.isConnected || skipped.has(old) || old.nodeType !== n.nodeType) return 0;
    if (n.nodeType === 1) {
      if (old.localName !== n.localName || old.namespaceURI !== n.namespaceURI || NO_MORPH.test(n.localName)) return 0;
      if (n.localName.includes('-') || old.isContentEditable || n.isContentEditable) return 0;
      if (shadeOf(old) || shadeOf(n) || n.hasAttribute('popover')) return 0;
    }
    ids.delete(old);
    ids.set(n, i);
    byId.set(i, new WeakRef(n));
    // 폰은 같은 상자로 알고 있으니 스크롤 번호도 물려준다. 안 그러면 서버가 보낸 자리를 옛것으로 알고 버린다
    if (rolled.has(old)) rolled.set(n, { q: rolled.get(old).q, x: NaN, y: NaN });
    if (n.nodeType === 3) {
      if (n.data !== old.data) {
        ops.push(old.data && n.data.startsWith(old.data)
          ? { op: 'more', i, v: n.data.slice(old.data.length) } : { op: 'text', i, v: n.data });
      }
      return i;
    }
    if (n.nodeType !== 1) return i;
    for (const k of n.getAttributeNames()) {
      const v = n.getAttribute(k);
      if (!dropAttr(n, k) && old.getAttribute(k) !== v) ops.push({ op: 'attr', i, k, v: fix(v ?? '') });
    }
    for (const k of old.getAttributeNames()) {
      if (!dropAttr(n, k) && !n.hasAttribute(k)) ops.push({ op: 'attr', i, k, v: null });
    }
    // 프레임워크는 상자를 버릴 때 자식부터 하나씩 떼기도 한다 → 지금 자식이 아니라 폰이 가진 자식과 비교한다
    const was = (kidsOf.get(i) || []).map(at);
    const now = [...n.childNodes].filter(keep);
    let same = was.length === now.length;
    const c = now.map((ch, k) => {
      const have = known(ch);
      const r = have || (was[k] ? morph(was[k], ch, ops) : 0);
      if (!r || have) same = false;
      return r ? { r } : ser(ch);
    });
    if (!same) ops.push({ op: 'kids', p: i, c });
    kidsOf.set(i, c.map((x) => x.r || x.i));
    return i;
  }

  // 변화는 멎을 때까지 잠깐 모아서 보낸다. 공식 RisuAI는 답변 한 토막마다 메시지 상자를 버리고 몇 번에 나눠 새로 만드는데,
  // 만드는 도중에 보내면 짝을 못 찾아 메시지를 통째로 다시 보내고 폰에서는 메시지가 비었다 채워진다.
  // 10ms 동안 조용하면 보내고(50ms에 한 번까지), 계속 바뀌어도 100ms는 넘기지 않는다.
  let buf = [];
  let flushTimer = 0;
  let flushed = 0;
  let firstRec = 0;
  let lastRec = 0;
  const tick = () => {
    const now = performance.now();
    const due = Math.min(firstRec + 100, Math.max(lastRec + 10, flushed + 50));
    if (now >= due) flush();
    else flushTimer = setTimeout(tick, due - now);
  };
  // 누른 뒤의 첫 변화는 모으지 않고 바로 보낸다. 기다리면 리스가 자리를 재고 Chrome이 화면을 칠하는 일(0.1초쯤)이 먼저 끼어든다.
  // 있던 요소를 빼고 새로 넣는 중이면 다시 만드는 도중일 수 있으므로(위 설명) 그때는 원래대로 모은다.
  let quick = 0;
  let pressed = 0;
  const redo = () => buf.some((r) => [...r.removedNodes].some((n) => n.nodeType === 1)) && buf.some((r) => r.addedNodes.length);
  for (const k of ['pointerdown', 'click', 'keydown']) window.addEventListener(k, () => { quick = 2; pressed = performance.now(); }, true);
  const wake = () => { if (!flushTimer) { firstRec = lastRec = performance.now(); flushTimer = setTimeout(tick, 10); } };
  const mo = new MutationObserver((recs) => {
    lastRec = performance.now();
    if (!buf.length) firstRec = lastRec;
    for (const r of recs) buf.push(r);
    if (quick && lastRec - pressed < 1000 && !redo()) { quick--; flush(); return; }
    if (!flushTimer) flushTimer = setTimeout(tick, 10);
  });
  // 메시지가 내 말인지 캐릭터 말인지는 화면만 봐서는 알 수 없어서, 리스 데이터를 읽어 이름표를 달아 둔다(읽기만 함).
  function markRoles() {
    const list = document.querySelectorAll('.risu-chat[data-chat-index]:not([data-parlor-role])');
    if (!list.length) return;
    let chars;
    try { chars = globalThis.__pluginApis__?.getDatabase?.()?.characters; } catch {}
    if (!chars) return;
    let chat = null;
    for (const m of list) {
      const i = Number(m.dataset.chatIndex);
      const id = m.dataset.chatId;
      if (i < 0 || !id) { m.setAttribute('data-parlor-role', 'char'); continue; }
      const has = (c) => c?.message?.[i]?.chatId === id;
      if (!has(chat)) chat = chars.map((c) => c?.chats?.[c.chatPage]).find(has);
      if (chat) m.setAttribute('data-parlor-role', chat.message[i].role === 'user' ? 'user' : 'char');
    }
  }
  function flush() {
    try { markRoles(); } catch {}
    const recs = buf.concat(mo.takeRecords());
    clearTimeout(flushTimer);
    flushTimer = 0;
    if (!recs.length && !born.size) return;
    buf = [];
    flushed = performance.now();
    const ops = [];
    const seen = new Set(); // 한 번에 모인 같은 속성·글자 변화는 마지막 값만
    const dirty = new Set();
    const removed = new Set();
    const shown = []; // 새로 띄운 대화 상자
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
        if (dropAttr(t, r.attributeName) || skipped.has(t) || seen.has(ti + r.attributeName)) continue;
        seen.add(ti + r.attributeName);
        const v = t.getAttribute(r.attributeName);
        if (v === r.oldValue) continue; // 바뀌었다가 되돌아옴
        ops.push({ op: 'attr', i: ti, k: r.attributeName, v: v == null ? null : fix(v) });
        if (r.attributeName === 'open' && t.localName === 'dialog') { modals.delete(t); if (modalOf(t)) shown.push({ op: 'modal', i: ti, m: modals.get(t) }); }
      } else if (r.type === 'characterData') {
        if (seen.has(ti) || (t.parentNode && skipped.has(t.parentNode))) continue;
        seen.add(ti);
        if (t.parentNode?.nodeName === 'STYLE') ops.push({ op: 'text', i: ti, v: fix(t.data) });
        else if (r.oldValue && t.data.startsWith(r.oldValue)) { if (t.data !== r.oldValue) ops.push({ op: 'more', i: ti, v: t.data.slice(r.oldValue.length) }); }
        else ops.push({ op: 'text', i: ti, v: t.data });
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
        if (!ci && k < olds.length) ci = morph(olds[k++], ch, ops);
        c.push(ci ? { r: ci } : ser(ch));
      }
      const pi = ids.get(p);
      // 상자를 버리고 똑같이 다시 만든 것은 짝을 물려받아 폰에는 그대로 있다. 그러면 보낼 것이 없다
      const was = kidsOf.get(pi);
      if (was && was.length === c.length && c.every((x, k) => x.r === was[k])) continue;
      kidsOf.set(pi, c.map((x) => x.r || x.i));
      ops.push({ op: 'kids', p: pi, c });
    }
    // 이미 폰에 있는 요소에 나중에 붙은 그림자
    for (const n of born) if (known(n) && n.isConnected && !known(shadeOf(n))) ops.push({ op: 'shade', i: known(n), s: ser(shadeOf(n)) });
    born.clear();
    for (const n of removed) if (!n.isConnected) unsend(n);
    emit(ops.concat(shown));
  }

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
      const a = active(this);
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
  const shadows = () => { const l = []; for (const w of roots) { const r = w.deref(); if (!r) roots.delete(w); else if (r.isConnected) l.push(r); } return l; };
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
    for (const c of [document, ...shadows()].flatMap((r) => [...r.querySelectorAll('canvas')])) {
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

  // 리스가 0.3초 넘게 멈추면 무엇 때문이었는지 적어 둔다(/__parlor/stats). 대화 내용은 담지 않고 부른 것과 함수 이름만
  try {
    // 플러그인이 리스에 무엇을 달라고 했는지(부른 이름과 칸 이름만). 멈춘 때와 겹치면 함께 적는다
    const calls = [];
    if (window === top) window.addEventListener('message', (e) => {
      const d = e.data;
      if (d?.type !== 'CALL_ROOT' && d?.type !== 'CALL_INSTANCE') return;
      const a = d.args?.[0];
      calls.push({ t: performance.now(), w: e.source, m: String(d.method).slice(0, 40) + (/database/i.test(d.method) ? `(${Array.isArray(a) ? a.slice(0, 12).map((k) => (typeof k === 'string' ? k.slice(0, 24) : '…')).join() : typeof a === 'string' ? a.slice(0, 24) : ''})` : '') });
      if (calls.length > 30) calls.shift();
    }, true);
    const who = (w) => { for (const f of document.querySelectorAll('iframe')) if (f.contentWindow === w) return /@name\s+([^\\\r\n"<]{1,40})/.exec(f.srcdoc)?.[1].trim() || '이름 모름'; return '사라진 창'; };
    if (window === top) new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (e.duration >= 300) window.__parlorEmit(JSON.stringify({ stall: {
        calls: [...new Set(calls.filter((c) => c.t > e.startTime - 50 && c.t < e.startTime + e.duration).map((c) => `${who(c.w)}: ${c.m}`))].slice(0, 6),
        ms: Math.round(e.duration), at: Math.round(performance.timeOrigin + e.startTime),
        by: [...e.scripts].sort((a, b) => b.duration - a.duration).slice(0, 3).map((s) => `${Math.round(s.duration)}ms ${String(s.invoker).slice(0, 60)} ${s.sourceFunctionName} ${String(s.sourceURL).split(/[?#]/)[0].split('/').pop().slice(0, 40)}:${s.sourceCharPosition}`),
      } }));
    }).observe({ type: 'long-animation-frame' });
  } catch {}

  // 서버 화면은 아무도 보지 않으므로 그리지 않는다. 투명(opacity:0)이면 배치·누르기 판정은 그대로 되고
  // Chrome이 흐림·그림자·움직이는 배경 등을 실제로 칠하는 일만 건너뛴다.
  // 문서에 태그를 넣지 않는 방식(adoptedStyleSheets)이라 폰으로는 전해지지 않는다.
  let paintUntil = 0; // 이때까지는 그린다(reveal)
  const hide = new CSSStyleSheet();
  if (!window.__parlorPaint) {
    hide.replaceSync('html{opacity:0!important}');
    const noPaint = () => {
      if (performance.now() < paintUntil) return;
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
  heard.push(['input', onVal], ['change', onVal]);
  heard.push(['toggle', (e) => {
    const n = e.target;
    if (n.nodeType !== 1 || !n.hasAttribute('popover')) return;
    flush();
    if (known(n)) emit([{ op: 'pop', i: known(n), v: popped(n) }]);
  }]);

  // 스크롤(리수의 자동 맨아래 스크롤 등)
  const scrolls = new Map();
  const rolled = new WeakMap(); // 요소 → 폰이 마지막으로 시킨 스크롤 { q: 번호, x, y: 그 결과 자리 }
  let scrollQueued = false;

  // 채팅에서는 자리를 '맨 위에서 몇 픽셀'이 아니라 '어느 말의 어디'로 주고받는다. 폰과 서버는 말의 높이가 다를 수 있다.
  // spot: dy만큼 더 움직였을 때 맨 위에 걸리는 말(a)과 그 말이 위로 숨은 몫(f). aim: 그 자리가 되는 scrollTop. mirror.js에도 같은 것이 있다
  const spot = (t, dy = 0, end = false) => {
    if (!t.matches?.('.default-chat-screen')) return null;
    const R = t.getBoundingClientRect();
    let hit = null;
    for (const n of t.querySelectorAll('[data-chat-index]')) {
      const a = known(n), r = n.getBoundingClientRect(), top = r.top - R.top - dy;
      if (!a || !r.height) continue;
      if (end && Math.abs(r.bottom - R.bottom - dy) < 2) return { a, e: 1 };
      if (top < 2 && top + r.height > 2) hit = { a, f: Math.max(0, -top / r.height) };
    }
    return hit;
  };
  const aim = (t, m) => {
    const n = m.a && node(m.a);
    if (!n || !t.contains(n)) return NaN;
    const R = t.getBoundingClientRect(), r = n.getBoundingClientRect();
    return t.scrollTop + (m.e ? r.bottom - R.bottom : r.top - R.top + (m.f || 0) * r.height);
  };

  // 부드럽게 움직이라는 명령은 가는 길을 토막토막 보내지 않고 목적지만 보내, 폰이 스스로 부드럽게 움직이게 한다
  const gliding = new Map(); // 요소 → { x, y: 갈 자리(모르면 없음), t: 잊을 때 }
  const glide = (t, o) => {
    gliding.set(t, { ...o, t: performance.now() + 3000 });
    const r = rolled.get(t);
    if (r) r.x = r.y = NaN;
  };
  const glides = (t) => { const g = gliding.get(t); if (g && performance.now() > g.t) gliding.delete(t); return gliding.has(t); };
  for (const [k, by] of [['scrollTo', 0], ['scroll', 0], ['scrollBy', 1]]) {
    const was = Element.prototype[k];
    Element.prototype[k] = function (o, ...rest) {
      const i = known(this);
      if (i && o && typeof o === 'object') {
        if (o.behavior !== 'smooth') gliding.delete(this);
        else try {
          const mx = this.scrollWidth - this.clientWidth, my = this.scrollHeight - this.clientHeight, S = getComputedStyle(this);
          const back = S.flexDirection === 'column-reverse', side = S.direction === 'rtl' || S.flexDirection === 'row-reverse';
          const to = (v, now, max, neg) => { const q = Number.isFinite(+v) && v != null ? +v + (by ? now : 0) : now; return neg ? Math.min(0, Math.max(-max, q)) : Math.max(0, Math.min(max, q)); };
          const x = to(o.left, this.scrollLeft, mx, side), y = to(o.top, this.scrollTop, my, back);
          if (Math.abs(x - this.scrollLeft) > 1 || Math.abs(y - this.scrollTop) > 1) {
            flush();
            glide(this, { x, y });
            emit([{ op: 'scroll', g: 1, i, q: rolled.get(this)?.q, x, y, mx, my, ...spot(this, y - this.scrollTop, true) }]);
          }
        } catch {}
      }
      return was.call(this, o, ...rest);
    };
  }
  const into = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (o) {
    const i = o?.behavior === 'smooth' && known(this);
    if (i) try {
      flush();
      for (let p = up(this); p; p = up(p)) if (p.nodeType === 1 && known(p) && (p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth + 1)) glide(p, {});
      emit([{ op: 'into', i, b: o.block, l: o.inline }]);
    } catch {}
    return into.call(this, o);
  };
  heard.push(['scrollend', (e) => {
    const t = e.target === document ? document.scrollingElement : e.target, g = gliding.get(t);
    if (!g) return;
    gliding.delete(t);
    // 가다가 다른 데서 멈췄으면 그 자리를 알린다
    if (g.y != null && (Math.abs(t.scrollTop - g.y) > 1.5 || Math.abs(t.scrollLeft - g.x) > 1.5)) queueScroll(t);
  }], ['scroll', (e) => {
    const t = e.target === document ? document.scrollingElement : e.target;
    if (t && !glides(t)) queueScroll(t);
  }]);
  function queueScroll(t) {
    const i = known(t);
    if (!i) return;
    scrolls.set(i, t);
    if (scrollQueued) return;
    scrollQueued = true;
    setTimeout(() => {
      scrollQueued = false;
      const ops = [];
      flush(); // 새 내용보다 스크롤이 먼저 가면 폰에서 끝까지 못 내려간다
      // mx·my: 끝까지 내렸을 때의 값. 폰이 새 화면이라 높이가 다르면 비율로 맞춘다
      for (const [i, t] of scrolls) {
        const x = t.scrollLeft, y = t.scrollTop, r = rolled.get(t);
        // 폰이 시킨 그대로면 돌려보내지 않는다. 메아리가 되어 그 사이 더 민 화면을 도로 끌어당긴다
        if (r && Math.abs(r.x - x) < 1.5 && Math.abs(r.y - y) < 1.5) continue;
        if (glides(t)) continue;
        if (r) r.x = r.y = NaN; // 리스가 옮긴 뒤 다시 그 자리로 오는 것은 알려야 한다
        ops.push({ op: 'scroll', i, q: r?.q, x, y, mx: t.scrollWidth - t.clientWidth, my: t.scrollHeight - t.clientHeight, ...spot(t) });
      }
      scrolls.clear();
      emit(ops);
    }, 30);
  }

  function snap(soft) {
    mo.takeRecords();
    buf = [];
    sent = new Set();
    kidsOf = new Map();
    const root = document.documentElement;
    if (!root) return;
    try { markRoles(); } catch {}
    mo.takeRecords();
    const ops = [{ op: 'snap', ...(soft === 1 ? { soft: 1 } : {}), root: ser(root), title: document.title }];
    const se = document.scrollingElement;
    if (se && known(se)) ops.push({ op: 'scroll', i: known(se), x: se.scrollLeft, y: se.scrollTop });
    emit(ops);
  }

  watch(document);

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
    const t = deep(e);
    if (e.key !== 'Enter' || t?.tagName !== 'TEXTAREA' || e.ctrlKey || e.altKey || e.metaKey) return;
    setTimeout(() => { const i = known(t); if (i) emit([{ op: 'enter', i, h: e.shiftKey, p: e.defaultPrevented }]); });
  }, true);

  // 지어낸 Escape로는 브라우저가 대화 상자를 닫아 주지 않으므로 대신 닫는다
  function quitTop() {
    const d = topModal();
    if (d) { if (d.requestClose) d.requestClose(); else if (d.dispatchEvent(new Event('cancel', { cancelable: true }))) d.close(); return; }
    const p = [document, ...shadows()].flatMap((r) => [...r.querySelectorAll('[popover]:not([popover=manual])')]).filter(popped).pop();
    p?.hidePopover();
  }
  // 지금 보이는 모습: 화면 곳곳의 맨 위 요소들
  const looks = () => {
    const l = [];
    for (let a = 1; a < 8; a++) for (let b = 1; b < 6; b++) {
      const h = hitAt(innerWidth * b / 6, innerHeight * a / 8), r = h?.getBoundingClientRect();
      l.push(h ? [h.localName, h.id, h.getAttribute('class'), r.left | 0, r.top | 0, r.width | 0, r.height | 0].join() : '');
    }
    return l.join('|');
  };
  let focusTill = 0;
  document.addEventListener('focusin', () => {
    if (performance.now() > focusTill) return;
    setTimeout(() => { const a = active(); if (!a || !(isField(a) || a.isContentEditable)) return; flush(); if (known(a)) emit([{ op: 'focus', i: known(a) }]); });
  }, true);

  // ── 있던 자리로 돌아가기 ── 아무도 안 쓰는 동안 리스를 닫았다가 다시 열 때 쓴다(mirror-server의 '쉬는 화면 재우기').
  // 리스에는 봇을 바로 여는 주소가 없어서, 리스가 이미 불러 둔 제 코드 묶음에서 데이터(db)와 고른 봇의 번호(selId)를 찾는다.
  // 세 리스가 같은 이름을 쓴다. 이미 불러 둔 묶음은 import해도 다시 실행되지 않는다
  async function inside() {
    const r = { db: null, at: null, nums: [] };
    for (const u of new Set([...document.querySelectorAll('script[type=module][src],link[rel=modulepreload]')].map((n) => n.src || n.href))) {
      const m = await import(u).catch(() => null);
      for (const k in m) try {
        const v = m[k];
        if (!v || typeof v !== 'object') continue;
        if (Array.isArray(v.db?.characters)) r.db ||= v;
        else if (typeof v.selId === 'number') r.at ||= v;
        else if (typeof v.set === 'function' && typeof v.subscribe === 'function') { let x; v.subscribe((y) => { x = y; })(); if (x === -1) r.nums.push(v); }
      } catch {}
    }
    return r;
  }
  const zz = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const talk = () => { const s = document.querySelector('.default-chat-screen'), all = s ? [...s.querySelectorAll('textarea')] : [], t = all.find((n) => n.matches('.text-input-area')); return { s, t, more: all.some((n) => n !== t && n.id !== 'messageInputTranslate') }; };

  window.__parlor = {
    /** 지금 있는 자리. who: 고른 봇, text: 치던 글, plain: 다시 열어도 똑같이 나올 화면인지, edit: 말을 고쳐 쓰는 중인지 */
    async place() {
      const { db, at } = await inside(), { s, t, more } = talk(), r = t?.getBoundingClientRect();
      const seen = !!r && within(t, hitAt(r.left + r.width / 2, r.top + r.height / 2) || document);
      return { who: (at?.selId >= 0 && db?.db.characters[at.selId]?.chaId) || '', text: t?.value || '', plain: seen && Math.abs(s.scrollTop) < 60, edit: more };
    },
    /** 리스가 다 열리기를 기다렸다가 그 자리로 간다. 리스가 무엇을 묻고 있으면(약관 등) 거기서 끝낸다 */
    async arrive(place, most) {
      const till = performance.now() + most, loading = () => [...document.querySelectorAll('.animate-spin')].some((n) => n.closest('.w-full.h-full.justify-center'));
      let r = null, up = 0; // 단추가 보이기 시작한 때
      for (; performance.now() < till; await zz(60)) {
        if (!document.body || loading() || !document.querySelector('button,textarea,[role=button]')) { up = 0; continue; }
        up ||= performance.now();
        r = await inside();
        if (r.db) break;
        if (performance.now() - lastRec > 3000 || performance.now() - up > 10000) return 'asks'; // 여는 도중에 무엇을 묻거나, 알아볼 수 없는 리스다
      }
      const calm = async (ms, max) => { const t = performance.now() + max; while (performance.now() < t && performance.now() - lastRec < ms) await zz(20); };
      const list = r?.db?.db.characters, i = place.who && list ? list.findIndex((c) => c?.chaId === place.who) : -1;
      if (i >= 0 && r.at && r.at.selId !== i) {
        // 옆 막대의 봇 단추로 연다(가려져 있어도 된다). 대화 읽기와 넣어 둔 봇(coldstorage) 꺼내기까지 리스가 알아서 한다.
        // 닫힌 폴더 안의 봇은 단추가 없어서, 폴더를 잠깐 열었다가 도로 닫는다
        const seek = () => document.querySelector(`[data-char-id="${CSS.escape(place.who)}"]`);
        const folders = (r.db.db.characterOrder || []).filter((c) => c && typeof c === 'object'), k = seek() ? -1 : folders.findIndex((c) => c.data?.includes(place.who));
        const folder = () => { const l = document.querySelectorAll('.avatar[role=button]:not([data-char-id])'); return l.length === folders.length ? l[k] : null; };
        if (k >= 0) { folder()?.click(); for (let q = 0; q < 20 && !seek(); q++) await zz(30); }
        const b = seek();
        if (b) {
          b.click();
          if (r.at.selId !== i) b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); // RisuBard는 마우스로는 눌림(pointerdown)에서만 연다
          for (let q = 0; q < 50 && r.at.selId !== i; q++) await zz(50);
          if (k >= 0) folder()?.click();
        }
        const c = list[i];
        if (r.at.selId !== i && !c.coldstorage && !c.chats?.[c.chatPage]?._placeholder) for (const n of r.nums) { n.set(i); if (r.at.selId === i) break; n.set(-1); }
        for (let q = 0; q < 60 && !talk().t; q++) await zz(50);
        // 대화를 서버에서 읽어 오는 중이면 기다린다
        for (let q = 0; q < 100 && list[i].chats?.[list[i].chatPage]?._placeholder; q++) await zz(50);
      }
      await calm(250, 3000);
      // 치던 글. RisuBard와 PocketRisu는 스스로 되살린다
      const { t } = talk();
      if (place.text && t && !t.value && r?.at?.selId === i && i >= 0) { t.value = place.text; t.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })); await zz(50); }
      return i >= 0 && r.at?.selId === i ? 'there' : 'home';
    },
    /** 화면이 바뀐 지 몇 ms 지났는지 */
    still: () => performance.now() - lastRec,
    /** 이 화면을 곧 닫는다. 브라우저가 탭을 닫을 때처럼 알려서, 저장할 것이 있으면 저장하게 한다 */
    leave() {
      for (const [k, v] of [['visibilityState', 'hidden'], ['hidden', true]]) Object.defineProperty(document, k, { configurable: true, get: () => v });
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      window.dispatchEvent(new Event('pagehide'));
    },
    // 파일 칸을 붙들어 두어 오래 골라도 사라지지 않는다. 끝나면 놓고, 취소였으면 리스가 알게 신호를 보낸다
    pick(el) { picking.add(el); return el.accept || ''; },
    picked(el, cancel) {
      if (!picking.delete(el) || !cancel) return;
      el.dispatchEvent(new Event('cancel', { bubbles: true }));
      window.dispatchEvent(new Event('focus'));
    },
    snap,
    kept: () => byId.size, // 번호표 수(시험에서 쌓이지 않는지 본다)
    // 그리지 않으면 Chrome은 무엇이 플러그인 창(iframe)을 덮고 있는지 몰라서, 창 위에 뜬 확인 창을 눌러도
    // 뒤의 창에 누르기를 보낸다. 그렇게 겹친 자리를 누를 때만 잠깐 그린다.
    async reveal(x, y) {
      if (window.__parlorPaint || document.elementFromPoint(x, y)?.tagName === 'IFRAME') return;
      // elementsFromPoint로 찾지 않는다: 확인 창이 뜨면 body가 pointer-events:none이 되어 창이 목록에서 빠진다
      const under = [...document.getElementsByTagName('iframe')].some((f) => {
        const r = f.getBoundingClientRect();
        return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
      });
      if (!under) return;
      const on = performance.now() < paintUntil;
      paintUntil = performance.now() + 1500;
      if (on) return;
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== hide);
      await new Promise((ok) => { setTimeout(ok, 400); requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 50))); });
    },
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
        const h = hitAt(px, py);
        if (h && within(n, h)) return { x: px, y: py };
      }
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const hit = hitAt(x, y);
      // 플러그인 창(iframe)에 가려져 있으면 누르지 않는다. 폰에서 창 안을 누른 것이 잘못 와도
      // 아래 화면 버튼이 눌리지 않게(iPad 크롬에서 창이 겹겹이 열리던 문제).
      if (hit && hit.tagName === 'IFRAME' && !within(n, hit)) return { covered: true };
      if (!hit || !within(n, hit)) return null;
      return { x, y };
    },
    // 요소 안의 비율 자리를 화면 좌표로(끌기용: 가려졌는지 보지 않고 스크롤도 하지 않는다)
    spot(i, fx, fy) {
      const r = node(i)?.getBoundingClientRect?.();
      return r && r.width > 0 && r.height > 0 ? { x: r.left + fx * r.width, y: r.top + fy * r.height } : null;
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
      const n = (i && node(i)) || active() || document.body;
      // 폰에서 아무 칸에도 있지 않으면 여기서도 칸에서 나온다. 리스는 글을 치는 중인지를 그것으로 안다
      if (n === document.body || n === document.documentElement) active()?.blur?.(); else n.focus?.();
      caret(n, k.s, k.e);
      const init = { key: k.key, code: k.code || k.key, bubbles: true, cancelable: true, composed: true,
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
      if (go && k.key === 'Escape') quitTop();
      return !go;
    },
    // 단축키: 앱이 가져갔는지(p)를 폰에 알려, 폰의 브라우저가 스스로 하는 일(Ctrl+S는 페이지 저장)을 막을지 배우게 한다.
    // 단축키로 옮겨 간 칸(입력줄 등)도 알려 준다. 리스는 단축키의 주된 글쇠(맥은 ⌘, 그 밖은 Ctrl)를 이 Chrome이 도는 컴퓨터로 정하므로,
    // 누른 기기와 다르면 바꿔서도 눌러 본다
    hot(i, k) {
      focusTill = performance.now() + 700;
      let p = this.key(i, k);
      if (!p && k.ctrl !== k.meta && k.mac !== /mac/i.test(navigator.userAgentData?.platform || navigator.platform)) p = this.key(i, { ...k, ctrl: k.meta, meta: k.ctrl });
      emit([{ op: 'hot', h: String(k.h || ''), p }]);
    },
    // 뒤로 가기: 플러그인 창에 Escape를 주고, 눈에 보이는 것이 바뀌었는지(한 겹 닫혔는지)를 돌려준다
    async back() {
      flush();
      const was = looks();
      this.key(0, { key: 'Escape' });
      await new Promise((r) => setTimeout(r, 160));
      return looks() !== was;
    },
    /** 플러그인 창(iframe)을 숨긴다. 플러그인이 hideContainer를 부른 것과 같아서 다시 열면 그대로 열린다 */
    shut(i) { const f = node(i); if (f) f.style.setProperty('display', 'none', f.style.getPropertyPriority('display')); return !!f; },
    seen: (i) => !!node(i)?.getClientRects().length,
    // 떠 있는 메뉴만 닫는다. 진짜로 누르면 그 자리의 단추까지 눌리므로, 메뉴가 기다리는 '바깥 누름' 신호만 준다
    dismiss() {
      const at = document.querySelector('.default-chat-screen') || document.body;
      const o = { bubbles: true, cancelable: true, composed: true, button: 0, clientX: 1, clientY: 1, pointerType: 'mouse', isPrimary: true, pointerId: 1 };
      for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) at.dispatchEvent(new (t[0] === 'p' ? PointerEvent : MouseEvent)(t, o));
    },
    apply(ev) {
      const n = ev.i ? node(ev.i) : document.scrollingElement;
      if (!n) return;
      if (ev.type === 'scroll') {
        gliding.delete(n);
        const put = (y) => { n.scrollTo({ left: ev.x, top: y, behavior: 'instant' }); rolled.set(n, { q: ev.q, x: n.scrollLeft, y: n.scrollTop }); };
        const my = n.scrollHeight - n.clientHeight;
        const go = () => {
          const at = Math.abs(ev.y) < 1.5 ? 0 : ev.my && Math.abs(ev.y) > ev.my - 1.5 ? Math.sign(ev.y) * (n.scrollHeight - n.clientHeight) : aim(n, ev);
          put(Number.isFinite(at) ? at : Number.isFinite(ev.ry) ? ev.ry * (n.scrollHeight - n.clientHeight) : ev.y);
        };
        // 폰이 맨 위에 거의 왔다. 리스는 맨 위에 닿아야 옛 말을 더 그리므로, 잠깐 닿았다가 제자리로 온다
        if (ev.up && ev.y < 0 && my + n.scrollTop > 100) {
          put(-my);
          n.addEventListener('scroll', () => { if (rolled.get(n)?.q === ev.q) go(); }, { once: true });
        } else go();
        return;
      }
      if (ev.type === 'input' || ev.type === 'change') {
        if (n.type === 'checkbox' || n.type === 'radio') n.checked = !!ev.k;
        else n.value = ev.v;
        n.dispatchEvent(new Event(ev.type, { bubbles: true }));
      }
    },
    async blob(u) {
      // blob:이 아닌 주소는 서비스 워커가 만들어 주는 파일일 때만 여기서 받는다
      if (!u.startsWith('blob:') && !navigator.serviceWorker?.controller) return null;
      const had = blobs.get(u), r = had || await fetch(u).catch(() => null);
      if (!r || (!had && !r.ok)) {
        // 이 코드보다 먼저 만들고 이미 버린 그림. 화면에 떠 있으면 거기서 그대로 옮겨 그린다
        const g = u.startsWith('blob:') && [document, ...shadows()].flatMap((d) => [...d.querySelectorAll('img')]).find((n) => n.src === u && n.naturalWidth);
        if (!g) return null;
        const c = document.createElement('canvas');
        c.width = g.naturalWidth; c.height = g.naturalHeight;
        c.getContext('2d').drawImage(g, 0, 0);
        return { t: 'image/png', d: c.toDataURL('image/png').split(',')[1] };
      }
      const b = new Uint8Array(await r.arrayBuffer());
      let s = '';
      for (let k = 0; k < b.length; k += 0x8000) s += String.fromCharCode.apply(null, b.subarray(k, k + 0x8000));
      return { t: (had ? had.type : r.headers.get('content-type')) || 'application/octet-stream', d: btoa(s) };
    },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', snap, { once: true });
  else snap();
})();
