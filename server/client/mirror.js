// 폰 쪽 미러 클라이언트. 서버가 보낸 DOM을 그리기만 하고, 리수 스크립트는 실행하지 않는다.
// 프레임(플러그인 iframe)마다 Doc 하나. 최상위는 키 'top'. (DESIGN-frames.md)
(() => {
  // 입력은 순서가 중요하니 한 줄로 세워 보낸다.
  // 서버는 지금 탭을 쓰는 폰(sid)의 입력만 받는다. sid는 스트림 첫 메시지(hello)로 받으므로 그 전 입력은 기다린다.
  let sid = '';
  let gotSid;
  const ready = new Promise((r) => { gotSid = r; });
  const H = (extra) => ({ 'x-parlor-sid': sid, ...extra });
  let chain = ready;
  let line = new AbortController(); // 연결을 새로 이을 때, 죽은 연결에 걸려 있던 요청을 놓아준다
  let stale = () => {};             // 답이 없거나 거절되면 연결이 살아 있는지 확인한다(맨 아래)
  let flying = 0, lost = false;     // 보내는 중인 입력 수, 서버에 닿았는지 모르는 입력이 있는지
  let waiting = null;               // 줄 맨 끝에서 아직 떠나지 않은 스크롤. 그 사이 더 밀었으면 새로 줄 세우지 않고 이것만 고친다
  let pressed = 0;                  // 폰에서 마지막으로 누르거나 친 때(스크롤은 빼고)
  const post = (path, body) => {
    const roll = path === 'event' && body.type === 'scroll';
    if (roll && waiting?.i === body.i && waiting.f === body.f) {
      for (const k of Object.keys(waiting)) delete waiting[k];
      Object.assign(waiting, body);
      return chain;
    }
    waiting = roll ? body : null;
    if (path === 'event' && !roll && body.type !== 'hover') pressed = performance.now();
    flying++;
    chain = chain.then(async () => {
      if (waiting === body) waiting = null;
      const t = setTimeout(() => stale(), 5000);
      try {
        const r = await fetch('/__parlor/' + path, { method: 'POST', headers: H({ 'content-type': 'application/json' }), body: JSON.stringify(body), signal: line.signal });
        if (!r.ok) lost = true;
        if (r.status === 409) stale();
      } finally { clearTimeout(t); }
    }).catch((e) => { if (e?.name !== 'AbortError') lost = true; }).then(() => { flying--; }); // 다시 이을 때 놓은 것은 connect가 flying으로 안다
    return chain;
  };

  // 지금 입력 중인 칸은 내가 보낸 값의 메아리라면 덮어쓰지 않는다.
  const posted = new WeakMap();
  const remember = (n, v) => {
    let s = posted.get(n);
    if (!s) posted.set(n, (s = []));
    s.push(v);
    if (s.length > 30) s.shift();
  };
  let composing = false;
  const lastScroll = new WeakMap();
  const touched = new WeakMap(); // 요소 → 폰에서 마지막으로 민 때
  const rolled = new WeakMap();  // 요소 → 폰이 마지막으로 보낸 스크롤의 번호
  let rolls = 0;
  let hand = -1e4, under = null; // 마지막으로 손으로 민 때(손가락, 휠, 글쇠, 마우스로 잡은 막대)와 그 밑의 요소. 그냥 누른 것은 아니다
  const gliding = new Map();     // 폰이 부드럽게 움직이는 중인 요소 → 그 명령
  const pushed = (win) => {
    const on = (k, f) => win.addEventListener(k, f, { capture: true, passive: true });
    const at = (e) => { hand = performance.now(); under = e.target?.nodeType === 1 ? e.target : null; };
    const push = (e) => { at(e); gliding.clear(); };
    on('touchmove', push);
    on('wheel', push);
    on('keydown', at);
    on('pointerdown', (e) => { if (e.pointerType === 'mouse') at(e); });
    on('touchend', () => { if (performance.now() - hand < 500) hand = performance.now(); }); // 손을 떼도 한동안 미끄러진다
  };
  // 새 화면(view.js)이 끼어드는 자리. after: 화면이 바뀐 뒤, scaled: 서버와 배치가 다름
  const hooks = { scaled: false, after: null, paged: false };

  const drag = { on: false, suppress: false };

  // ── 미러 안내 화면: 서버에서만 일어나는 일(파일 창·다운로드·복사)을 폰에서 이어 받는다 ──
  // 미러된 DOM이 통째로 바뀌어도 살아남도록 Shadow DOM 호스트를 매번 다시 붙인다.
  const UI = (() => {
    const host = document.createElement('div');
    host.id = '__parlor-ui';
    // 채팅 앱은 입력줄이 아래에 있으므로 위쪽에 띄운다.
    host.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:2147483647;pointer-events:none';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      :host{--bg:#32343f;--fg:#f8f8f2;--soft:#b9bfd0;--line:#f8f8f21c;--key:#b9a8ff;--on:#1d1640}
      :host([data-light]){--bg:#fff;--fg:#0f172a;--soft:#586174;--line:#0f172a14;--key:#6d4aff;--on:#fff}
      *{box-sizing:border-box}
      .box{pointer-events:none;margin:8px auto 0;width:calc(100% - 20px);max-width:480px;padding:8px 8px 8px 20px;border-radius:28px;background:var(--bg);color:var(--fg);
        font:16px/1.45 'Pretendard Variable',Pretendard,'Apple SD Gothic Neo','Noto Sans KR',system-ui,sans-serif;word-break:keep-all;box-shadow:0 10px 34px #0006;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
      .box b{flex:1 1 auto;font-weight:600;padding:8px 0;min-width:0}
      a,button,label.go{font:inherit;font-weight:700;font-size:15px;color:var(--on);background:var(--key);border:0;border-radius:22px;min-height:44px;padding:0 18px;display:inline-flex;align-items:center;text-decoration:none;cursor:pointer;overflow-wrap:anywhere}
      button.x{background:var(--line);color:var(--fg)}
      a:active,button:active,label.go:active{opacity:.6}
      input[type=file]{position:absolute;width:1px;height:1px;opacity:0}
      textarea{background:var(--line);color:var(--fg);border:0;border-radius:18px;padding:12px 16px}
      /* 상자의 빈 곳은 터치가 아래 앱으로 통과하고, 버튼·링크·입력칸만 눌린다 */
      .box a,.box button,.box input,.box textarea,.box label{pointer-events:auto}
      #clip{white-space:pre-wrap;overflow-wrap:anywhere;max-height:30vh;overflow:auto;flex-basis:100%;font-size:14px;color:var(--soft);padding:0 12px 8px 0}
      #kicked{position:fixed;inset:0;pointer-events:auto;background:rgba(20,21,30,.92);color:#f8f8f2;display:flex;flex-direction:column;
        align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center;font:16px/1.5 -apple-system,system-ui,sans-serif}
      #off{position:fixed;left:50%;top:calc(10px + env(safe-area-inset-top,0px));transform:translateX(-50%);padding:9px 18px;border-radius:20px;background:#32343f;color:#f8f8f2;font:600 14px/1.4 -apple-system,system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.35);white-space:nowrap}
      #off[hidden]{display:none}
      #list{max-height:35vh;overflow:auto;display:flex;flex-direction:column;padding-top:env(safe-area-inset-top)}
    </style><div id="list"></div><div id="off" role="status" hidden>다시 잇는 중</div>`;
    const list = root.getElementById('list');
    const ensure = () => { if (!host.isConnected) document.documentElement.appendChild(host); };
    const box = (html, id) => {
      ensure();
      if (id) root.getElementById(id)?.remove();
      const el = document.createElement('div');
      el.className = 'box';
      if (id) el.id = id;
      el.innerHTML = html;
      const x = document.createElement('button');
      x.className = 'x';
      x.textContent = '닫기';
      x.onclick = () => el.remove();
      el.append(x);
      list.append(el);
      // 화면을 덮지 않게 최근 3개만 남긴다.
      while (list.children.length > 3) list.firstElementChild.remove();
      return el;
    };
    const autoClose = (el, ms) => setTimeout(() => el.remove(), ms);
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    let offTimer = 0;
    return {
      ensure,
      // 끊긴 채 1.5초가 지나면 알린다(잠깐 끊긴 것은 조용히 잇는다)
      offline(on) {
        clearTimeout(offTimer);
        const el = root.getElementById('off');
        if (!on) el.hidden = true;
        else if (el.hidden) offTimer = setTimeout(() => { ensure(); el.hidden = false; }, 1500);
      },
      // 다른 폰이 이 탭을 가져갔을 때: 화면을 덮어 누르지 못하게 하고, 원하면 여기서 다시 연다.
      // 처음 접속 때 한 번: Dusk Atelier 설치 안내. 닫으면 다시 띄우지 않는다
      duskHint() {
        const el = box('<b>Dusk Atelier를 설치하려면: 설정 → 플러그인 → +를 누르고 \'Dusk Atelier 최신판 넣기\'를 누르세요.</b>', 'duskhint');
        el.querySelector('.x').onclick = () => { el.remove(); post('dusk-hint-done', {}); };
      },
      kicked() {
        ensure();
        if (root.getElementById('kicked')) return;
        const el = document.createElement('div');
        el.id = 'kicked';
        el.innerHTML = '<div>다른 기기에서 접속해서 이 화면은 멈췄어요.</div><button>여기서 다시 열기</button>';
        el.querySelector('button').onclick = () => location.reload();
        root.append(el);
      },
      host,
      owns: (t) => t === host,
      file(op) {
        const el = box(`<b>파일을 골라 주세요</b><label class="go">파일 고르기<input type="file" ${op.multiple ? 'multiple' : ''} accept="${esc(op.accept || '')}"></label>${op.dusk ? '<button id="dusk">Dusk Atelier 최신판 넣기</button>' : ''}`, 'file');
        if (op.dusk) {
          el.querySelector('#dusk').onclick = async () => {
            sent = true;
            el.querySelector('b').textContent = 'Dusk Atelier 받는 중…';
            const r = await fetch('/__parlor/dusk', { method: 'POST', headers: H({ 'content-type': 'application/json' }), body: JSON.stringify({ id: op.id }) }).catch(() => null);
            if (r && r.ok) { el.remove(); root.getElementById('duskhint')?.remove(); }
            else el.querySelector('b').textContent = '받지 못했어요. 잠시 뒤 다시 해 주세요.';
          };
        }
        const inp = el.querySelector('input');
        let sent = false;
        el.querySelector('.x').onclick = () => { el.remove(); if (!sent) post('upload-done', { id: op.id, cancel: true }); };
        inp.onchange = async () => {
          sent = true;
          const files = [...inp.files];
          el.querySelector('b').textContent = '올리는 중…';
          for (let i = 0; i < files.length; i++) {
            const q = new URLSearchParams({ id: op.id, i, name: files[i].name });
            await fetch('/__parlor/upload?' + q, { method: 'POST', headers: H(), body: files[i] });
          }
          await post('upload-done', { id: op.id, n: files.length });
          el.remove();
        };
        // 방금 누른 것이 살아 있으면 바로 폰의 파일 고르기를 띄운다. 막히면 상자의 단추를 누르면 된다
        if (!op.dusk && navigator.userActivation?.isActive) try { inp.click(); } catch {}
      },
      download(op) {
        const href = `/__parlor/download/${encodeURIComponent(op.id)}`;
        if (window.ParlorApp) { const a = document.createElement('a'); a.href = href; a.download = op.name; root.append(a); a.click(); a.remove(); return; } // 앱은 바로 받아서 알려 준다
        autoClose(box(`<b>파일 받기</b><a href="/__parlor/download/${encodeURIComponent(op.id)}" download="${esc(op.name)}">${esc(op.name)}</a>`, 'dl-' + op.id), 60000);
      },
      clipRead(op, f) {
        const el = box(`<b>붙여넣을 내용</b><button class="read">폰 클립보드에서</button><textarea rows="2" style="flex-basis:100%;font:inherit"></textarea><button class="send">보내기</button>`, 'clipread');
        const ta = el.querySelector('textarea');
        const answer = (text) => {
          fetch('/__parlor/clip', { method: 'POST', headers: H({ 'content-type': 'application/json' }), body: JSON.stringify({ id: op.id, f, text }) }).catch(() => {});
          el.remove();
        };
        el.querySelector('.read').onclick = () => window.ParlorApp?.paste ? answer(window.ParlorApp.paste()) : navigator.clipboard?.readText().then(answer, () => { ta.placeholder = '여기에 붙여넣어 주세요'; ta.focus(); });
        el.querySelector('.send').onclick = () => answer(ta.value);
        el.querySelector('.x').onclick = () => answer(null);
      },
      notify(op) {
        const el = box(`<b>${esc(op.title)}</b><div id="clip">${esc(op.body || '')}</div>`, null);
        setTimeout(() => el.remove(), 8000);
      },
      open(url) {
        autoClose(box(`<b>새 창</b><a href="${esc(url)}" target="_blank" rel="noopener">열기</a><div id="clip">${esc(url)}</div>`, 'open'), 60000);
      },
      sound(onUnlock) {
        const el = box(`<b>소리가 있어요</b><button>소리 켜기</button>`, 'sound');
        el.querySelector('button:not(.x)').onclick = () => { onUnlock(); el.remove(); };
      },
      clip(text) {
        if (window.ParlorApp?.copy) { window.ParlorApp.copy(text); return; }
        const el = box(`<b>복사됨</b><div id="clip">${esc(text)}</div>`, 'clipbox');
        // 폰 클립보드에 바로 넣어 본다. 사용자 동작 없이 막히면 버튼으로 다시 시도.
        navigator.clipboard?.writeText(text).catch(() => {
          const b = document.createElement('button');
          b.textContent = '폰에 복사';
          b.onclick = () => navigator.clipboard?.writeText(text).then(() => { el.querySelector('b').textContent = '폰에 복사됨'; b.remove(); });
          el.insertBefore(b, el.querySelector('.x'));
        });
        setTimeout(() => el.remove(), 8000);
      },
    };
  })();

  // ── 소리: 서버의 재생·정지를 폰의 Web Audio로. iOS는 첫 터치 전에는 소리를 못 내므로
  // 첫 터치에 잠금을 풀고, 그 전에 온 재생은 "소리 켜기" 버튼으로 받는다. ──
  window.__parlorLog = [];
  const Sound = (() => {
    let ctx = null;
    const playing = new Map(); // 서버 media id → { src, gain }
    const buffers = new Map(); // src → Promise<AudioBuffer>
    let pending = [];
    const audio = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());
    // 사파리(아이폰·아이패드의 모든 브라우저)는 누르는 순간에만 잠금을 풀 수 있어 미리 만든다.
    // 다른 브라우저는 한 번이라도 눌렀으면 나중에 만들어도 되고, 만드는 동안 화면이 멈추므로 소리가 처음 날 때 만든다.
    const strict = !/Chrome|Firefox/.test(navigator.userAgent);
    const unlock = () => {
      if (!strict && !ctx && !pending.length) return;
      try { audio().resume(); } catch {}
      try { if (window.speechSynthesis && !unlock.spoke) { unlock.spoke = true; speechSynthesis.speak(new SpeechSynthesisUtterance('')); } } catch {}
      const p = pending;
      pending = [];
      for (const op of p) handle(op);
    };
    addEventListener('pointerdown', unlock, true);
    const load = (src) => {
      if (!buffers.has(src)) {
        buffers.set(src, fetch(src).then((r) => r.arrayBuffer()).then((b) => new Promise((ok, no) => audio().decodeAudioData(b, ok, no))));
      }
      return buffers.get(src);
    };
    const stop = (m) => { const p = playing.get(m); playing.delete(m); try { p?.node?.stop(); } catch {} };
    async function play(op) {
      stop(op.m);
      const rec = { src: op.src };
      playing.set(op.m, rec);
      const buf = await load(op.src).catch(() => null);
      if (!buf || playing.get(op.m) !== rec) return;
      const node = audio().createBufferSource();
      node.buffer = buf;
      node.loop = !!op.loop;
      const gain = audio().createGain();
      gain.gain.value = Number.isFinite(op.volume) ? op.volume : 1;
      node.connect(gain).connect(audio().destination);
      node.onended = () => { if (playing.get(op.m) === rec) playing.delete(op.m); };
      node.start(0, Math.min(op.t || 0, buf.duration));
      rec.node = node;
    }
    function speak(op) {
      if (!window.speechSynthesis) return;
      const u = new SpeechSynthesisUtterance(op.text);
      if (op.lang) u.lang = op.lang;
      u.rate = op.rate;
      u.pitch = op.pitch;
      u.volume = op.volume;
      const v = op.voice && speechSynthesis.getVoices().find((x) => x.name === op.voice);
      if (v) u.voice = v;
      speechSynthesis.speak(u);
    }
    function handle(op, el) {
      window.__parlorLog.push(op);
      if (window.__parlorLog.length > 50) window.__parlorLog.shift();
      // 화면에 있는 동영상은 미러된 요소를 그대로 재생
      if (op.op === 'media' && op.video && el && el.play) return op.action === 'play' ? el.play().catch(() => {}) : el.pause();
      if (op.op === 'media' && op.action === 'pause') return stop(op.m);
      if (op.op === 'speak-cancel') return window.speechSynthesis?.cancel();
      const locked = !ctx || ctx.state !== 'running';
      if (locked && op.op === 'media') {
        pending.push(op);
        try { audio().resume().then(() => { if (ctx.state === 'running') unlock(); }); } catch {}
        setTimeout(() => { if (pending.length) UI.sound(unlock); }, strict ? 0 : 500);
        return;
      }
      if (op.op === 'media' && op.src) play(op);
      else if (op.op === 'speak') speak(op);
    }
    return { handle };
  })();

  // 캔버스: 서버가 보낸 그림을 같은 크기로 그린다.
  function drawCanvas(c, data) {
    if (!c || c.tagName !== 'CANVAS') return;
    const img = new Image();
    img.onload = () => {
      const g = c.getContext('2d');
      if (!g) return;
      g.clearRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
    };
    img.src = data;
  }

  // ── 그림 받기 ──
  // 웹 화면은 한 서버에 연결을 6개까지만 연다. 하나는 화면 흐름이 쓰므로, 큰 그림 몇 장이 나머지를 차지하면
  // 누른 것이 그 뒤에서 기다리고 '다시 잇는 중'까지 뜬다. 그래서 그림은 보이는 것부터 한 번에 3장씩만 받아 길을 비워 둔다.
  // 보이는 크기도 함께 알려(__p=폭x높이) 서버가 그만큼만 보내게 한다. 한 번 받은 그림은 화면을 다시 그려도 새로 받지 않는다.
  const Pics = (() => {
    const CALM = 3, HARD = 4, SLOW = 15000;
    const pics = new WeakMap(), backs = new WeakMap(); // 요소 → 걸어 둘 그림(src / 배경)
    const best = new Map();                            // 주소 → 이미 받은 것 { src, w, h, full }
    const want = new Set(), live = new Set();          // 보이는데 아직 못 받은 것, 받는 중인 것
    const URLS = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/g;
    const ours = (u) => { try { const a = new URL(u, location.origin + '/'); return u && a.origin === location.origin && /^http/.test(a.protocol) ? a.pathname + a.search : null; } catch { return null; } };
    // 꼭 맞는 크기로 받되, 1~2픽셀 차이로 다른 그림이 되지 않게 12% 간격으로 맞춘다
    const step = (x) => (x < 8 ? 0 : x > 2400 ? 1e5 : Math.round(2 ** (Math.ceil(Math.log2(x * 0.98) * 6) / 6)));
    // 1인치에 360픽셀(2.25배)이면 폰을 보는 거리에서 눈이 더 구분하지 못한다. 크게 보는 그림만 3배까지 받는다
    const px = (w) => Math.min(devicePixelRatio || 1, w > innerWidth * 0.6 ? 3 : 2.25);
    const box = (el) => { const r = el.getBoundingClientRect(); return [Math.max(el.offsetWidth || 0, r.width), Math.max(el.offsetHeight || 0, r.height)]; };
    // 이 요소에 필요한 크기. 그림 크기대로 놓이는 것은 줄이면 배치가 달라지므로 정하지 않는다
    function need(j) {
      const c = j.el.ownerDocument.defaultView?.getComputedStyle(j.el);
      if (!c || /pixelated|crisp/.test(c.imageRendering)) return null;
      if (j.back ? !/^(cover|contain|100%( 100%| auto)?)$/.test(c.backgroundSize) : c.objectFit === 'none') return null;
      const at = box(j.el), [w, h] = j.wide ? [0, 0] : at.map((x) => step(x * px(at[0])));
      if ((w || h) && w < 1e5 && h < 1e5) return { w, h };
      // 받아 봐야 자리가 정해지는 그림은 화면 폭이면 넉넉하다
      const all = step(innerWidth * px(innerWidth));
      return j.back || all >= 1e5 ? null : { w: all, h: 0 };
    }
    const poor = (el, b) => { if (b.full) return false; const [w, h] = box(el); return b.w < w * px(w) * 0.7 && b.h < h * px(w) * 0.7; };
    // 한 화면 앞까지 미리 받는다. 휙 밀어도 빈 그림이 보이지 않게
    const AHEAD = Math.max(600, Math.min(1400, innerHeight || 0)) + 'px';
    const seen = new IntersectionObserver((es) => {
      for (const e of es) for (const j of [pics.get(e.target), backs.get(e.target)]) {
        if (!j || j.done) continue;
        if (e.isIntersecting) want.add(j); else want.delete(j);
      }
      pump();
    }, { rootMargin: AHEAD, scrollMargin: AHEAD });
    // 작게 받은 그림을 크게 펼치면 큰 것으로 다시 받는다
    const grown = new ResizeObserver((es) => {
      for (const e of es) for (const j of [pics.get(e.target), backs.get(e.target)]) {
        if (j?.done && e.target.isConnected && j.urls.some((u) => best.has(u) && poor(j.el, best.get(u)))) { j.done = false; j.more = true; want.add(j); }
      }
      pump();
    });
    function show(j) {
      if (j.back) j.el.setAttribute('style', j.v.replace(URLS, (m, a, b, c) => { const u = ours(a ?? b ?? c); return !u ? m : best.has(u) ? `url("${best.get(u).src}")` : 'none'; }));
      else {
        const src = best.get(j.urls[0])?.src;
        if (src && j.el.getAttribute('src') !== src) j.el.setAttribute('src', src);
        if (src && j.alt != null) { j.el.setAttribute('alt', j.alt); j.alt = null; }
      }
    }
    const end = (l) => { live.delete(l); clearTimeout(l.t); l.im.onload = l.im.onerror = null; };
    const valid = (j) => (j.back ? backs : pics).get(j.el) === j;
    const sized = (u, n) => (n ? `${u}${u.includes('?') ? '&' : '?'}__p=${n.w}x${n.h}` : u);
    function start(j) {
      const u = j.urls.find((x) => !best.has(x) || (j.more && poor(j.el, best.get(x))));
      if (!u) { j.done = true; j.more = false; want.delete(j); show(j); return; }
      const n = need(j), src = sized(u, n), was = box(j.el);
      const l = { j, im: new Image(), slow: false };
      l.t = setTimeout(() => { l.slow = true; pump(); }, SLOW);
      const fin = (ok) => {
        end(l);
        const w = l.im.naturalWidth, h = l.im.naturalHeight;
        // 서버가 줄였으면 폭이나 높이가 부탁한 것과 같다. 아니면 원래 그 크기인 그림이다
        if (best.size > 3000) best.delete(best.keys().next().value);
        best.set(u, { src, w, h, full: !ok || !n || !(Math.abs(w - n.w) < 2 || Math.abs(h - n.h) < 2) });
        if (valid(j)) {
          show(j);
          // 그림 크기대로 늘어나는 자리였으면 화면 폭에 맞춘 것으로 다시 받는다
          if (n && !j.back && !j.wide && !best.get(u).full && was[0] >= 8 && box(j.el)[0] > was[0] + 2) { j.wide = true; best.delete(u); }
          if (j.urls.every((x) => best.has(x))) { j.done = true; j.more = false; want.delete(j); grown.observe(j.el); }
        }
        pump();
      };
      l.im.onload = () => fin(true);
      l.im.onerror = () => fin(false);
      live.add(l);
      l.im.src = src;
    }
    // 모양 파일이 아직 안 왔으면 자리의 크기를 잘못 잰다. 올 때까지(길어도 4초) 기다린다
    const waited = new WeakMap();
    let later = 0;
    function dressed(doc) {
      const now = Date.now(), t = waited.get(doc) || now;
      const bare = [...doc.querySelectorAll('link[rel~="stylesheet" i][href]')].some((l) => !l.sheet && !l.disabled && (!l.media || matchMedia(l.media).matches));
      if (!bare) { waited.delete(doc); return true; }
      waited.set(doc, t);
      if (now - t > 4000) return true;
      clearTimeout(later); later = setTimeout(pump, 60);
      return false;
    }
    function pump() {
      for (const l of live) if (!l.j.el.isConnected || !valid(l.j)) { end(l); l.im.src = ''; }
      const at = new Set([...live].map((l) => l.j));
      for (const j of want) {
        if (live.size >= HARD || [...live].filter((l) => !l.slow).length >= CALM) break;
        if (!j.el.isConnected || !valid(j) || j.done) { want.delete(j); continue; }
        if (!at.has(j) && dressed(j.el.ownerDocument)) start(j);
      }
      clearTimeout(rest);
      if (!live.size && !want.size && far.size) rest = setTimeout(hint, 250);
    }
    // 보이는 것을 다 받고 한가해지면, 아직 화면 밖인 그림을 미리 줄여 두라고 서버에 알린다(받지는 않는다)
    const far = new Set(), told = new Set();
    let rest = 0;
    function hint() {
      const list = [];
      for (const j of far) {
        if (!j.el.isConnected || !valid(j) || j.done) { far.delete(j); continue; }
        const [w, h] = box(j.el);
        if (w < 8 || h < 8 || list.length >= 300) continue;
        far.delete(j);
        const n = need(j);
        for (const u of j.urls) { const s = n && !best.has(u) && sized(u, n); if (s && !told.has(s)) { told.add(s); list.push(s); } }
      }
      if (told.size > 5000) told.clear();
      if (list.length) fetch('/__parlor/warm', { method: 'POST', headers: H({ 'content-type': 'application/json' }), body: JSON.stringify({ list }) }).catch(() => {});
    }
    function hang(el, v, urls, back) {
      const map = back ? backs : pics, old = map.get(el);
      if (old && old.urls.join('\n') === urls.join('\n')) { old.v = v; if (back || old.done) show(old); return; }
      const j = { el, v, urls, back, done: false, wide: false, more: false, alt: null };
      map.set(el, j);
      if (urls.every((u) => best.has(u))) { j.done = true; show(j); grown.observe(el); return; }
      if (back) show(j);
      // 주소가 없는 그림은 설명 글이 보이므로, 받을 때까지 떼어 둔다
      else if (!el.hasAttribute('src') && el.hasAttribute('alt')) { j.alt = el.getAttribute('alt'); el.removeAttribute('alt'); }
      seen.unobserve(el); seen.observe(el);
      far.add(j);
    }
    /** 요소에 속성을 넣기 전에 묻는다. 그림이라 여기서 맡았으면 true */
    function put(el, k, v) {
      const n = el.localName;
      if (n === 'img' && k === 'src') { const u = ours(v); if (u) { hang(el, v, [u], false); return true; } pics.delete(el); return false; }
      if (n === 'img' && k === 'alt') { const j = pics.get(el); if (j && !j.done && !el.hasAttribute('src')) { j.alt = v; return true; } return false; }
      if ((n === 'img' || n === 'source') && k === 'srcset') return v.split(/,\s+/).every((x) => ours(x.trim().split(/\s+/)[0])); // src 하나면 된다
      if (k === 'style') {
        const urls = v.includes('url(') ? [...v.matchAll(URLS)].map((m) => ours(m[1] ?? m[2] ?? m[3])).filter(Boolean) : [];
        if (urls.length) { hang(el, v, urls, true); return true; }
        backs.delete(el);
      }
      return false;
    }
    const off = (el, k) => { if (k === 'src') pics.delete(el); if (k === 'style') backs.delete(el); };
    return { put, off, pump, busy: () => live.size };
  })();

  // ── 긴 모양 글 ── 서버는 이름만 보내고, 폰은 처음 한 번만 받아 둔다(브라우저 저장소에 남아 다음에 켤 때도 쓴다).
  // 받는 동안 온 화면 변화는 차례를 지켜 기다린다(모양 없이 먼저 그리면 화면이 번쩍인다).
  const Texts = (() => {
    const have = new Map(), going = new Map();
    let line = Promise.resolve(), n = 0;
    const load = (h) => {
      if (have.has(h)) return null;
      if (!going.has(h)) going.set(h, (async () => {
        for (let i = 0; i < 3; i++) {
          const r = await fetch('/__parlor/text?h=' + h, { signal: AbortSignal.timeout(15000) }).catch(() => null);
          const v = r?.ok ? await r.text().catch(() => null) : null;
          if (v != null) { if (have.size > 80) have.delete(have.keys().next().value); have.set(h, v); break; }
          await new Promise((k) => setTimeout(k, 400));
        }
        going.delete(h);
      })());
      return going.get(h);
    };
    /** 필요한 글을 갖춘 뒤 fn을 부른다. 앞에 기다리는 것이 없고 다 있으면 바로 부른다 */
    const then = (hs, fn) => {
      const need = (hs || []).map(load).filter(Boolean);
      if (!n && !need.length) return fn();
      n++;
      line = line.then(() => Promise.all(need)).then(() => { n--; fn(); }).catch((e) => console.warn('[parlor]', e));
    };
    return { get: (h) => have.get(h) ?? '', then };
  })();

  const docs = new Map(); // 프레임 키 → Doc
  const pendingOps = new Map(); // 아직 iframe과 연결 안 된 프레임의 메시지
  const links = new Map(); // 프레임 키 → { parent: 부모 Doc, owner: 부모 문서의 iframe 노드 id }

  function Doc(key, document) {
    const nodes = new Map(); // 서버 id → 노드
    const idOf = new WeakMap(); // 노드 → 서버 id
    let detached = new Set();
    const BASE = document.createElement('base');
    BASE.href = location.origin + '/';

    const reg = (id, n) => { nodes.set(id, n); idOf.set(n, id); };
    const putAttrs = (el, a) => {
      for (let q = 0; q < (a?.length || 0); q += 2) if (safeAttr(el, a[q])) try { if (!Pics.put(el, a[q], a[q + 1])) el.setAttribute(a[q], a[q + 1]); } catch {}
    };
    const setAttrs = (el, a) => {
      for (const k of el.getAttributeNames()) el.removeAttribute(k);
      putAttrs(el, a);
    };

    // iframe은 폰에서 같은 출처 빈 문서로 만들고, 내용은 프레임 메시지로 채운다.
    // sandbox는 걸지 않는다: WebKit(iPad·iPhone)은 스크립트 금지 iframe 안에서 부모가 단 이벤트 처리기도
    // 실행하지 않아 입력이 전달되지 않는다. 스크립트·on* 속성은 서버 에이전트가 애초에 보내지 않는다.
    const FRAME_ATTR = /^(src|srcdoc|sandbox)$/i;
    // draggable도 빼서 폰 브라우저 자체 드래그가 끼어들지 않게 한다(드래그는 서버에서 실제로 일어남).
    const safeAttr = (el, k) => !(el.localName === 'iframe' && FRAME_ATTR.test(k)) && k !== 'draggable';
    function prepFrame(el) {
      // 다른 곳으로 옮겨지면 iframe 문서가 새로 만들어지므로, 그때 서버에 다시 그려 달라고 한다.
      el.addEventListener('load', () => relink(el));
    }

    function setVal(n, o) {
      if (n.type === 'file') return; // 파일 칸의 값은 브라우저가 못 바꾸게 막는다
      if (n.type === 'checkbox' || n.type === 'radio') { n.checked = !!o.k; return; }
      if (n.value === o.v) return;
      if (n === document.activeElement && (composing || (posted.get(n) || []).includes(o.v))) return;
      n.value = o.v;
    }

    // 서버의 pack이 보낸 글을 노드로 만든다. 번호(i)가 없으면 바로 앞 노드의 다음 번호다
    let last = 0;
    const num = (o) => (last = o.i ?? last + 1);
    const build = (o) => { last = -1; return make(o); };
    function make(o) {
      const i = num(o);
      let n;
      if (o.n) {
        try { n = o.ns ? document.createElementNS(o.ns === 1 ? 'http://www.w3.org/2000/svg' : o.ns, o.n) : document.createElement(o.n); } catch { n = document.createComment(''); }
        const el = n.nodeType === 1;
        if (el) {
          putAttrs(n, o.a);
          if (n.localName === 'iframe') prepFrame(n);
        }
        // 만들 수 없는 요소여도 자식은 훑어야 뒤의 번호가 맞는다
        if (o.c) for (const c of o.c) { const k = make(c); if (el) n.appendChild(k); }
        if (el && 'v' in o) setVal(n, o);
      } else n = o.t === 8 ? document.createComment('') : document.createTextNode(o.x ? Texts.get(o.x) : o.v);
      reg(i, n);
      return n;
    }

    function setKids(p, arr) {
      const want = new Set(arr);
      for (const ch of [...p.childNodes]) if (!want.has(ch)) { p.removeChild(ch); detached.add(ch); }
      let cur = p.firstChild;
      for (const n of arr) {
        if (n === cur) cur = cur.nextSibling;
        else p.insertBefore(n, cur);
      }
    }

    function applySnap(op) {
      nodes.clear();
      const html = document.documentElement;
      last = -1;
      setAttrs(html, op.root.a);
      reg(num(op.root), html);
      const kids = (op.root.c || []).map((c) => {
        if (c.n !== 'head' && c.n !== 'body') return make(c);
        const el = document[c.n];
        reg(num(c), el);
        setAttrs(el, c.a);
        const arr = (c.c || []).map(make);
        if (el === document.head) arr.unshift(BASE);
        el.replaceChildren(...arr);
        return el;
      });
      html.replaceChildren(...kids);
      if (key === 'top') document.title = op.title || 'Dusk Parlor';
    }

    function apply(op) {
      if (op.op === 'snap') return applySnap(op);
      if (op.op === 'frame') { links.set(op.key, { parent: doc, owner: op.owner }); return; }
      if (op.op === 'dialog') return showDialog(op);
      if (op.op === 'file') return UI.file(op);
      if (op.op === 'duskhint') return UI.duskHint();
      if (op.op === 'download') return UI.download(op);
      if (op.op === 'clip') return UI.clip(op.text);
      if (op.op === 'notify') return UI.notify(op);
      if (op.op === 'clipread') return UI.clipRead(op, key);
      if (op.op === 'open') return UI.open(op.url);
      if (op.op === 'media' || op.op === 'speak' || op.op === 'speak-cancel') return Sound.handle(op, nodes.get(op.i));
      if (op.op === 'canvas') return drawCanvas(nodes.get(op.i), op.d);
      if (op.op === 'kids') {
        const p = nodes.get(op.p);
        if (!p) return;
        if (inEditing(p)) { staleEdit = true; return; }
        const arr = [];
        for (const c of op.c) {
          const n = 'r' in c ? nodes.get(c.r) : build(c);
          if (n) arr.push(n);
        }
        if (p === document.head) arr.unshift(BASE);
        setKids(p, arr);
        return;
      }
      const n = nodes.get(op.i);
      if (!n) return;
      if ((op.op === 'text' || op.op === 'more' || op.op === 'attr') && inEditing(n)) { staleEdit = true; return; }
      if (op.op === 'attr') {
        if (n.nodeType !== 1 || !safeAttr(n, op.k)) return;
        if (op.v == null) { Pics.off(n, op.k); n.removeAttribute(op.k); }
        else try { if (!Pics.put(n, op.k, op.v)) n.setAttribute(op.k, op.v); } catch {}
      } else if (op.op === 'text') {
        if (n.nodeType === 3 || n.nodeType === 8) n.data = op.v;
      } else if (op.op === 'more') {
        if (n.nodeType === 3) n.appendData(op.v); // 뒤에 이어 붙은 글자만
      } else if (op.op === 'val') {
        if ('value' in n) setVal(n, op);
      } else if (op.op === 'enter') {
        entered(n, op);
      } else if (op.op === 'scroll') {
        // 폰이 민 것을 서버가 아직 다 보지 못했을 때 정한 자리면 버린다. 따르면 화면이 손가락과 거꾸로 끌려간다.
        // 서버가 몇 초 멈췄다 풀려도 번호로 가리므로 옛 자리로 돌아가지 않는다
        if ((op.q || 0) < (rolled.get(n) || 0)) return;
        // 다 봤더라도 지금 미는 중이면 폰이 먼저다. 민 뒤에 단추를 눌렀으면(맨 아래로 등) 서버를 따른다
        const t = touched.get(n);
        if (t && t > pressed && performance.now() - t < (hooks.scaled ? 1200 : 300)) return;
        if (op.g) glide(n, op); else place(n, op);
      } else if (op.op === 'into') {
        n.scrollIntoView({ behavior: 'smooth', block: op.b || 'start', inline: op.l || 'nearest' });
      }
    }

    // 채팅의 자리는 '어느 말의 어디'로 주고받는다(agent.js의 spot·aim과 같은 것)
    const chatty = (t) => t.matches?.('.default-chat-screen');
    const mark = (t) => {
      const R = t.getBoundingClientRect();
      let hit = null;
      for (const n of t.querySelectorAll('[data-chat-index]')) {
        const a = idOf.get(n), r = n.getBoundingClientRect(), top = r.top - R.top;
        if (a && top < 2 && top + r.height > 2) hit = { a, f1: Math.max(0, -top / r.height) };
      }
      return hit;
    };
    // 서버가 정한 자리가 폰에서는 어디인지. 끝은 끝으로, 채팅은 같은 말로, 새 화면은 높이가 달라서 비율로 맞춘다
    function spot(n, op) {
      const my = n.scrollHeight - n.clientHeight;
      if (Math.abs(op.y) < 1.5) return 0;
      if (op.my > 0 && Math.abs(op.y) > op.my - 1.5) return Math.sign(op.y) * my;
      const m = op.a && nodes.get(op.a);
      if (m && n.contains(m)) {
        const R = n.getBoundingClientRect(), r = m.getBoundingClientRect();
        return n.scrollTop + (op.e ? r.bottom - R.bottom : r.top - R.top + (op.f || 0) * r.height);
      }
      return hooks.scaled && op.my > 0 ? (op.y / op.my) * my : op.y;
    }
    function place(n, op) {
      gliding.delete(n);
      n.scrollTo({ left: op.x, top: spot(n, op), behavior: 'instant' });
      lastScroll.set(n, { x: n.scrollLeft, y: n.scrollTop });
    }
    // 가는 동안 안 그려 둔 말이 나타나 높이가 바뀔 수 있으니, 다 가면 남은 만큼 이어서 더 간다
    function glide(n, op) {
      gliding.set(n, op);
      let y = NaN, more = 2;
      const go = () => n.scrollTo({ left: op.x, top: spot(n, op), behavior: 'smooth' });
      const rest = () => {
        if (gliding.get(n) !== op) return n.removeEventListener('scrollend', rest);
        if (Math.abs(spot(n, op) - n.scrollTop) > 1.5) { if (more-- > 0) return go(); place(n, op); }
        n.removeEventListener('scrollend', rest);
        gliding.delete(n);
        lastScroll.set(n, { x: n.scrollLeft, y: n.scrollTop });
      };
      // scrollend를 모르거나 움직일 것이 없던 때에도 끝나게 지켜본다
      const look = () => {
        if (gliding.get(n) !== op) return;
        if (n.scrollTop === y) rest(); else y = n.scrollTop;
        if (gliding.get(n) === op) setTimeout(look, 150);
      };
      n.addEventListener('scrollend', rest);
      go();
      setTimeout(look, 150);
    }

    // 화면 밖 말은 그리지 않고 두었다가(view.css) 한가할 때 가까운 것부터 하나씩 그려 높이를 알아 둔다.
    // 그러면 밀 때 그 자리에서 그리느라 멈칫하지 않고, 스크롤 막대와 자리도 맞는다
    const warmed = new WeakSet();
    const idle = (f) => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: 1500 }) : setTimeout(f, 60));
    let warming = false, many = 1; // many: 한 번에 그릴 수. 폰이 빠르면 늘린다
    const warm = () => { if (!warming && key === 'top' && document.querySelector('.chat-message-container')) { warming = true; idle(warmOne); } };
    function warmOne() {
      if (performance.now() - hand < 250 || gliding.size) { setTimeout(() => idle(warmOne), 200); return; }
      const left = [];
      for (const n of document.querySelectorAll('.default-chat-screen .chat-message-container')) {
        if (warmed.has(n)) continue;
        const r = n.getBoundingClientRect(), d = Math.max(r.top - innerHeight, -r.bottom, 0);
        if (d) left.push([d, n]); else warmed.add(n); // 보이는 것은 이미 그려져 있다
      }
      if (!left.length) { warming = false; return; }
      const now = left.sort((a, b) => a[0] - b[0]).slice(0, many).map((x) => x[1]);
      for (const n of now) { warmed.add(n); n.setAttribute('data-warm', ''); }
      requestAnimationFrame((t) => requestAnimationFrame((u) => {
        for (const n of now) n.removeAttribute('data-warm');
        many = u - t < 20 ? Math.min(4, many + 1) : 1;
        idle(warmOne);
      }));
    }

    // 지금 폰에서 편집 중인 서식 편집기(contenteditable)의 루트
    let staleEdit = false;
    const editHost = (n) => {
      if (!n || !n.isContentEditable) return null;
      let h = n.nodeType === 1 ? n : n.parentElement;
      while (h.parentElement && h.parentElement.isContentEditable) h = h.parentElement;
      return h;
    };
    const inEditing = (n) => {
      const h = editHost(document.activeElement);
      return !!h && (h === n || h.contains(n));
    };

    function forget(n) {
      if (n.isConnected) return;
      const i = idOf.get(n);
      if (i && nodes.get(i) === n) nodes.delete(i);
      for (const c of n.childNodes) forget(c);
    }

    function run(ops) {
      detached = new Set();
      for (const op of ops) try { apply(op); } catch (err) { console.warn('[parlor]', err); }
      for (const n of detached) forget(n);
      Pics.pump(); // 사라진 그림은 그만 받는다
      if (ops.some((o) => o.op === 'kids' || o.op === 'snap')) { refence(); warm(); }
    }

    // ── 폰 → 서버 ──
    const idFor = (n) => { while (n && !idOf.has(n)) n = n.parentNode; return n ? idOf.get(n) : 0; };

    function sendVal(n, type = 'input') {
      const i = idOf.get(n);
      if (!i || !('value' in n)) return;
      remember(n, n.value);
      post('event', { f: key, type, i, v: n.value, k: !!n.checked });
    }

    // 여러 줄 칸의 Enter: 앱이 가져가는 칸(채팅 보내기 등)인지 서버가 알려 주기 전에는 줄을 먼저 바꿔 보여 준다.
    const enterTaken = new WeakMap(); // 칸 → { false: 앱이 Enter를 가져감, true: Shift+Enter를 가져감 }
    let br = null; // 방금 폰에서 먼저 바꾼 줄 { n, was, now, s, e }
    function entered(n, op) {
      enterTaken.set(n, { ...enterTaken.get(n), [!!op.h]: op.p });
      if (op.p && br?.n === n && n.value === br.now) { n.value = br.was; try { n.setSelectionRange(br.s, br.e); } catch {} }
      br = null;
    }

    const FWD = new Set(['Enter', 'Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
    const NOT_TEXT = /^(checkbox|radio|button|submit|reset|image|file|range|color|hidden)$/i;
    const editable = (t) => t instanceof document.defaultView.Element &&
      ((t.tagName === 'INPUT' && !NOT_TEXT.test(t.type)) || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

    function wire() {
      document.addEventListener('click', (e) => {
        if (UI.owns(e.target)) return; // 미러 안내 화면(파일 선택·받기)은 폰에서 그대로 동작
        if (drag.suppress) { e.preventDefault(); e.stopPropagation(); return; }
        // 링크 이동·체크 토글은 서버가 하고 결과만 받는다. 단 입력칸은 기본 동작(포커스·커서 이동)을 막지 않는다:
        // iOS WebKit은 click 단계에서 포커스를 옮기는데, 막으면 키보드가 열린 채 다른 칸을 눌러도
        // 이전 칸에 포커스가 남아 글자가 엉뚱한 칸에 들어간다(직접 focus()를 불러도 iOS가 되돌림).
        if (editable(e.target)) { if (document.activeElement !== e.target) e.target.focus(); }
        else e.preventDefault();
        let n = e.target;
        while (n && !idOf.has(n)) n = n.parentNode;
        if (!n) return;
        // 누른 위치를 요소 안 비율로 보낸다(서버 화면에서 같은 자리를 누르도록).
        const ev = { f: key, type: 'click', i: idOf.get(n) };
        const r = n.getBoundingClientRect?.();
        if (r && r.width > 0 && r.height > 0 && (e.clientX || e.clientY)) {
          ev.fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
          ev.fy = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
        }
        post('event', ev);
      }, true);
      document.addEventListener('submit', (e) => e.preventDefault(), true);

      const sendEdit = (t) => {
        const h = editHost(t);
        const i = h && idOf.get(h);
        if (i) post('event', { f: key, type: 'edit', i, v: h.textContent });
        return !!h;
      };
      document.addEventListener('compositionstart', () => { composing = true; }, true);
      document.addEventListener('compositionend', (e) => { composing = false; if (!sendEdit(e.target)) sendVal(e.target); }, true);
      document.addEventListener('input', (e) => {
        if (composing || e.isComposing) return;
        if (br && br.n === e.target && br.now === undefined) {
          // Enter 키로 생긴 줄바꿈은 서버도 같은 자리에서 스스로 하므로 보내지 않는다(보내면 '보내기'로 비운 칸이 다시 찬다)
          br.now = e.target.value;
          remember(e.target, br.now);
          return;
        }
        if (!sendEdit(e.target)) sendVal(e.target);
      }, true);
      // 편집을 마치면 그동안 미뤄 둔 서버 화면을 다시 받는다.
      document.addEventListener('focusout', (e) => {
        if (editHost(e.target) && staleEdit) { staleEdit = false; post('resnap', { f: key }); }
      }, true);

      // 우클릭(contextmenu)·길게 누르기 → 서버 우클릭
      const ctxEvent = (t, x, y) => {
        let n = t;
        while (n && !idOf.has(n)) n = n.parentNode;
        if (!n) return;
        const ev = { f: key, type: 'context', i: idOf.get(n) };
        const r = n.getBoundingClientRect?.();
        if (r && r.width > 0 && r.height > 0) {
          ev.fx = Math.min(1, Math.max(0, (x - r.left) / r.width));
          ev.fy = Math.min(1, Math.max(0, (y - r.top) / r.height));
        }
        post('event', ev);
      };
      // 호버: 마우스가 있는 기기에서 버튼을 누르지 않고 움직이면 서버 마우스도 옮긴다(터치는 탭할 때 옮겨짐).
      let hoverAt = 0;
      let hoverTail = null;
      let hoverLast = null;
      const sendHover = () => {
        hoverTail = null;
        if (!hoverLast) return;
        hoverAt = performance.now();
        const { t, x, y } = hoverLast;
        hoverLast = null;
        let n = t;
        while (n && !idOf.has(n)) n = n.parentNode;
        if (!n) return;
        const ev = { f: key, type: 'hover', i: idOf.get(n) };
        const r = n.getBoundingClientRect?.();
        if (r && r.width > 0 && r.height > 0) {
          ev.fx = Math.min(1, Math.max(0, (x - r.left) / r.width));
          ev.fy = Math.min(1, Math.max(0, (y - r.top) / r.height));
        }
        post('event', ev);
      };
      document.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse' || e.buttons || drag.on || UI.owns(e.target)) return;
        hoverLast = { t: e.target, x: e.clientX, y: e.clientY };
        if (performance.now() - hoverAt >= 80) sendHover();
        else if (!hoverTail) hoverTail = setTimeout(sendHover, 80);
      }, true);
      let lastLong = -Infinity;
      document.addEventListener('contextmenu', (e) => {
        if (UI.owns(e.target)) return;
        e.preventDefault();
        if (performance.now() - lastLong < 1500) return; // 길게 누르기로 이미 보냄
        ctxEvent(e.target, e.clientX, e.clientY);
      }, true);
      let lp = null;
      document.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' || UI.owns(e.target)) return;
        const t = e.target;
        const x = e.clientX;
        const y = e.clientY;
        clearTimeout(lp);
        let fired = false;
        lp = setTimeout(() => {
          lp = null;
          if (drag.on) return;
          fired = true;
          lastLong = performance.now();
          drag.suppress = true; // 손을 뗄 때 생기는 클릭 한 번만 버림
          ctxEvent(t, x, y);
        }, 550);
        const cancel = (ev) => {
          if (ev.type === 'pointermove' && (fired || Math.hypot(ev.clientX - x, ev.clientY - y) < 8)) return;
          if (fired) setTimeout(() => { drag.suppress = false; }, 350);
          clearTimeout(lp);
          lp = null;
          document.removeEventListener('pointermove', cancel, true);
          document.removeEventListener('pointerup', cancel, true);
          document.removeEventListener('pointercancel', cancel, true);
        };
        document.addEventListener('pointermove', cancel, true);
        document.addEventListener('pointerup', cancel, true);
        document.addEventListener('pointercancel', cancel, true);
      }, true);
      document.addEventListener('change', (e) => sendVal(e.target, 'change'), true);

      document.addEventListener('keydown', (e) => {
        if (!FWD.has(e.key) || e.isComposing || composing) return;
        const t = e.target;
        const at = typeof t.selectionStart === 'number' ? { s: t.selectionStart, e: t.selectionEnd } : {};
        br = null;
        if (e.key === 'Tab') e.preventDefault();
        else if (e.key === 'Enter') {
          const breaks = t.tagName === 'TEXTAREA' && !e.ctrlKey && !e.altKey && !e.metaKey && !enterTaken.get(t)?.[e.shiftKey];
          if (breaks) br = { n: t, was: t.value, ...at };
          else e.preventDefault();
        }
        if ('value' in t) { sendVal(t); posted.delete(t); }
        post('event', { f: key, type: 'key', i: idOf.get(t) || 0, key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey, ...at });
      }, true);

      // 드래그: 마우스는 바로, 터치는 꾹 누른(300ms) 뒤 움직이면 드래그. 짧게 밀면 그냥 스크롤.
      let start = null;
      let last = 0;
      let lastPt = null;
      let tail = null;
      const spotAt = (x, y) => {
        let n = document.elementFromPoint(x, y);
        while (n && !idOf.has(n)) n = n.parentNode;
        const r = n?.getBoundingClientRect?.();
        if (!r || !(r.width > 0 && r.height > 0)) return { x, y };
        return { x, y, i: idOf.get(n), fx: (x - r.left) / r.width, fy: (y - r.top) / r.height };
      };
      const sendMove = () => {
        tail = null;
        if (!lastPt || !drag.on) return;
        last = performance.now();
        post('event', { f: key, type: 'drag', phase: 'move', ...spotAt(lastPt.x, lastPt.y) });
      };
      document.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || UI.owns(e.target)) return;
        start = { x: e.clientX, y: e.clientY, t: performance.now(), mouse: e.pointerType === 'mouse' };
      }, true);
      document.addEventListener('pointermove', (e) => {
        if (!start) return;
        const pt = { x: e.clientX, y: e.clientY };
        if (!drag.on) {
          if (Math.hypot(pt.x - start.x, pt.y - start.y) < 8) return;
          if (!start.mouse && performance.now() - start.t < 300) { start = null; return; }
          if (drag.suppress) { start = null; return; } // 길게 누르기 메뉴가 이미 열림
          drag.on = true;
          post('event', { f: key, type: 'drag', phase: 'start', ...spotAt(start.x, start.y) });
        }
        lastPt = pt;
        if (performance.now() - last >= 40) sendMove();
        else if (!tail) tail = setTimeout(sendMove, 40);
      }, true);
      const end = (e) => {
        if (drag.on) {
          clearTimeout(tail);
          sendMove();
          post('event', { f: key, type: 'drag', phase: 'end', ...spotAt(e.clientX, e.clientY) });
          drag.suppress = true;
          setTimeout(() => { drag.suppress = false; }, 400);
        }
        drag.on = false;
        start = null;
      };
      document.addEventListener('pointerup', end, true);
      document.addEventListener('pointercancel', end, true);
      pushed(document.defaultView);
      // 드래그 중에는 폰 화면이 스크롤되지 않게 막는다. 막을 수 있는 듣개가 걸린 자리는 브라우저가 스크롤을 시작하기 전에
      // 이 코드의 답을 기다리므로(화면이 바쁘면 그만큼 멈칫한다), 채팅에는 걸지 않는다
      fence();
      document.addEventListener('dragstart', (e) => e.preventDefault(), true);

      const timers = new WeakMap();
      const early = new WeakMap(); // 요소 → 옛 말을 미리 불러 달라고 한 때와 그때의 높이
      document.addEventListener('scroll', (e) => {
        const t = e.target === document ? document.scrollingElement : e.target;
        const i = t && idOf.get(t);
        if (!i || timers.has(t) || gliding.has(t)) return;
        timers.set(t, setTimeout(() => {
          timers.delete(t);
          // 손으로 민 것(과 그 미끄러짐)만 보낸다. 화면이 새로 짜이며 저절로 밀린 것까지 보내면 서버를 엉뚱한 데로 옮긴다.
          // 민 뒤에 무엇을 눌렀으면 미끄러짐도 멈췄고, 같은 상자가 다른 채팅이 되었을 수도 있다
          const now = performance.now(), was = touched.get(t) || -1e4;
          if (gliding.has(t) || !((hand > pressed && now - hand < 3000 && under && t.contains(under)) || (was > pressed && now - was < 300))) return;
          const l = lastScroll.get(t);
          if (l && Math.abs(l.x - t.scrollLeft) < 1.5 && Math.abs(l.y - t.scrollTop) < 1.5) return;
          lastScroll.set(t, { x: t.scrollLeft, y: t.scrollTop });
          touched.set(t, now);
          const my = t.scrollHeight - t.clientHeight, chat = chatty(t);
          rolled.set(t, ++rolls);
          // 거의 맨 위면 옛 말을 미리 불러 달라고 한다. 원래는 맨 위에 닿아야 불러오는데, 오가는 시간만큼 기다리게 된다
          let up;
          if (chat && !hooks.paged && t.scrollTop < 0 && my + t.scrollTop < t.clientHeight * 2) {
            const w = early.get(t);
            if (!w || w.h !== t.scrollHeight || performance.now() - w.t > 1500) { up = 1; early.set(t, { h: t.scrollHeight, t: performance.now() }); }
          }
          post('event', { f: key, type: 'scroll', i, q: rolls, x: t.scrollLeft, y: t.scrollTop, my, up, ...(chat && mark(t)), ...(hooks.scaled && my > 0 ? { ry: t.scrollTop / my } : {}) });
        }, 60));
      }, true);
    }

    // 채팅에서 뿌리까지 올라가는 길을 뺀 모든 가지에 건다. 채팅이 없으면 문서 전체에
    const hold = (e) => { if (drag.on) e.preventDefault(); };
    const HOW = { capture: true, passive: false };
    let held = new Set();
    function fence() {
      const chat = document.querySelector('.default-chat-screen'), next = new Set();
      if (!chat) next.add(document);
      else {
        for (let n = chat; n.parentElement; n = n.parentElement) for (const s of n.parentElement.children) if (s !== n) next.add(s);
        for (const n of chat.querySelectorAll('[draggable=true]')) next.add(n);
      }
      for (const n of held) if (!next.has(n)) n.removeEventListener('touchmove', hold, HOW);
      for (const n of next) if (!held.has(n)) n.addEventListener('touchmove', hold, HOW);
      held = next;
    }
    let fencing = 0;
    const refence = () => { fencing ||= setTimeout(() => { fencing = 0; fence(); }, 250); };

    const doc = { key, document, nodes, idOf, run, wire };
    return doc;
  }

  // 플러그인 칸의 내용을 다시 달라고 한다. 다시 이을 때 여러 곳에서 한꺼번에 부르므로 칸마다 한 번으로 묶는다
  const asked = new Set();
  const resnap = (f) => { if (asked.has(f)) return; asked.add(f); setTimeout(() => { asked.delete(f); post('resnap', { f }); }, 40); };

  // 연결 정보(frame op)와 iframe 요소가 모두 준비된 프레임을 붙인다.
  function attachFrames() {
    for (const [key, l] of links) {
      const el = l.parent.nodes.get(l.owner);
      if (!el || el.localName !== 'iframe' || !el.isConnected || !el.contentDocument) continue;
      const cur = docs.get(key);
      if (cur && cur.document === el.contentDocument) continue;
      const d = Doc(key, el.contentDocument);
      el.__parlorKey = key;
      d.wire();
      docs.set(key, d);
      const q = pendingOps.get(key);
      pendingOps.delete(key);
      if (q) for (const ops of q) d.run(ops);
      else if (cur) resnap(key); // 문서가 바뀌었는데 쌓인 내용이 없으면 다시 받는다
    }
  }

  function relink(el) {
    const key = el.__parlorKey;
    if (!key) return attachFrames();
    const cur = docs.get(key);
    if (cur && cur.document !== el.contentDocument) {
      docs.delete(key);
      attachFrames();
      resnap(key);
    }
  }

  function showDialog(op) {
    // 메시지 처리 중에 막지 않도록 다음 틱에 띄운다.
    setTimeout(() => {
      let accept = true;
      let text = '';
      if (op.type === 'confirm') accept = confirm(op.message);
      else if (op.type === 'prompt') { const v = prompt(op.message, op.value); accept = v !== null; text = v ?? ''; }
      else alert(op.message);
      fetch('/__parlor/dialog', { method: 'POST', headers: H({ 'content-type': 'application/json' }), body: JSON.stringify({ accept, text }) }).catch(() => {});
    });
  }

  function onMessage(msg) {
    const d = docs.get(msg.f);
    if (d) d.run(msg.ops);
    else {
      let q = pendingOps.get(msg.f);
      if (!q) pendingOps.set(msg.f, (q = []));
      if (msg.ops.some((op) => op.op === 'snap')) q.length = 0; // 새 스냅샷이면 이전 것은 필요 없음
      q.push(msg.ops);
    }
    attachFrames();
    if (msg.f === 'top') try { hooks.after?.(msg.ops); } catch (e) { console.warn('[parlor]', e); }
    UI.ensure();
  }

  const top = Doc('top', document);
  docs.set('top', top);
  top.wire();
  window.Parlor = { hooks, post, UI, node: (i) => top.nodes.get(i), tap: (n) => { const i = top.idOf.get(n); if (i) post('event', { f: 'top', type: 'click', i }); return !!i; }, resnap: () => post('resnap', { f: 'top' }) };

  let rz;
  const sendViewport = () => post('viewport', { w: innerWidth, h: innerHeight, sw: screen.width, sh: screen.height, d: devicePixelRatio });
  addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(sendViewport, 150); });
  sendViewport();

  // 끊기면 같은 sid로 다시 붙고, 어디까지 받았는지(at) 알려 놓친 것만 받는다. 서버에 그 기록이 없거나,
  // 끊길 때 보내던 입력이 있어 서버와 어긋났을 수 있으면 전체 화면을 다시 받는다.
  // 그 사이 다른 폰이 탭을 가져갔으면 서버가 bye를 보내고, 그때는 다시 붙지 않는다.
  let es = null, seen = Date.now(), gone = false, wait = 0;
  let at = 0; // 마지막으로 그린 변화의 차례 번호
  let tell = 0, fails = 0, linked = false; // linked: 지금 줄기로 서버의 답을 받았는지
  const ver = /[?&]v=([\w-]+)/.exec(document.currentScript?.src || '')?.[1]; // 이 화면 코드의 판
  const again = (ms) => {
    es?.close(); es = null; linked = false; line.abort(); line = new AbortController();
    if (gone) return;
    // 금방 다시 이어지면 알리지 않는다
    tell ||= setTimeout(() => UI.offline(true), 900);
    clearTimeout(wait);
    if (ms) wait = setTimeout(connect, ms); else connect();
  };
  const back = () => { clearTimeout(tell); tell = 0; fails = 0; linked = true; UI.offline(false); };
  const connect = () => {
    seen = Date.now();
    if (lost || flying) at = 0;
    lost = false;
    const e = (es = new EventSource('/__parlor/stream?v=2' + (sid ? '&sid=' + encodeURIComponent(sid) + (at ? '&at=' + at : '') : '')));
    e.addEventListener('hello', (m) => {
      seen = Date.now();
      try {
        const d = JSON.parse(m.data);
        // 잇는 사이에 서버가 새로워졌으면 화면도 새것으로 연다
        // (같은 판으로 두 번은 다시 열지 않는다: 중간에서 옛 파일을 주는 곳이 있어도 맴돌지 않게)
        if (ver && d.v && d.v !== `"${ver}"` && sessionStorage.getItem('parlor-v') !== d.v) { sessionStorage.setItem('parlor-v', d.v); gone = true; e.close(); location.reload(); return; }
        sid = d.sid; gotSid();
      } catch {}
      back();
    });
    e.addEventListener('ping', () => { seen = Date.now(); });
    e.addEventListener('bye', () => { gone = true; e.close(); back(); UI.kicked(); });
    e.onmessage = (m) => {
      seen = Date.now();
      let msg;
      try { msg = JSON.parse(m.data); } catch { return; }
      if (msg && Array.isArray(msg.ops)) Texts.then(msg.x, () => { if (e !== es) return; if (msg.n) at = msg.n; onMessage(msg); });
    };
    e.onerror = () => {
      if (e !== es) return;
      // 화면 코드는 폰에 둔 것이라, 이 기기의 연결이 끊겼는지는 여기서 안다 → 새로 열면 연결 화면이 나온다
      if (fails === 1) fetch('/__parlor/alive', { method: 'POST', headers: H() }).then((r) => { if (r.status === 401) location.reload(); }).catch(() => {});
      again([0, 250, 500][fails++] ?? 1000);
    };
  };
  // 폰이나 서버가 잠들었다 깨면 끊긴 줄도 모르고 옛 화면에 머문다. 화면을 다시 켰을 때 신호(15초마다)를 놓쳤으면 묻지 않고 바로 새로 잇고,
  // 방금까지 신호가 왔으면 물어보고 답이 없을 때만 새로 잇는다. 안드로이드는 앱이 뒤로 가면 5초 뒤에 인터넷을 끊어서, 그사이 잇기에 실패해
  // 쉬는 중일 수 있다(linked가 거짓). 그때도 기다리지 않고 바로 잇는다.
  let asking = false;
  const check = async () => {
    if (gone || !es || !sid || asking) return;
    asking = true;
    const e = es;
    const ask = () => fetch('/__parlor/alive', { method: 'POST', headers: H(), signal: AbortSignal.timeout(2500) }).catch(() => null);
    let r = await ask();
    // 방금까지 화면이 오고 있었으면 끊긴 것이 아니라 길이 막힌 것일 수 있다. 한 번 더 물어보고 정한다
    if (!r && e === es && Date.now() - seen < 17000) r = await ask();
    asking = false;
    if (e === es && r?.status !== 204) again(0);
  };
  setInterval(() => { if (!document.hidden && Date.now() - seen > 35000) again(0); }, 5000);
  // 다른 기기가 가져간 화면도, 이 기기를 다시 켜면 묻지 않고 이어받는다
  document.addEventListener('visibilitychange', () => { if (document.hidden) return; if (gone) location.reload(); else if (!linked || Date.now() - seen > 17000) { fails = 0; again(0); } else check(); });
  addEventListener('online', check);
  stale = check;
  connect();
})();
