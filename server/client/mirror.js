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
  let waiting = null;               // 줄 맨 끝에서 아직 떠나지 않은 스크롤이나 끌기. 그 사이 더 밀었으면 새로 줄 세우지 않고 이것만 고친다
  let pressed = 0;                  // 폰에서 마지막으로 누르거나 친 때(스크롤은 빼고)
  // 서버가 리스를 새로 여는 동안(오래 안 써서 닫아 두었거나 PC에서 쓴 것을 다시 읽을 때). 화면에는 마지막 모습이 그대로 있고,
  // 누르거나 친 것은 모아 두었다가 새 화면이 오면 같은 요소에 이어서 보낸다
  let doze = null; // { done, wake, typed: 그동안 친 칸 }
  const nod = () => { if (!doze) { let wake; const done = new Promise((r) => { wake = r; }); doze = { done, wake, typed: new Set() }; } };
  const awake = () => { const d = doze; doze = null; UI.opening(false); d?.wake(); };
  const post = (path, body) => {
    if (doze && path === 'event') {
      const d = docs.get(body.f) || top; // 번호는 새 화면에서 바뀌므로 요소로 적어 둔다
      for (const k of ['i', 'a']) if (typeof body[k] === 'number' && body[k]) { const n = d.nodes.get(body[k]); if (n) body[k] = n; }
      if (body.type === 'input' || body.type === 'change') doze.typed.add(body.i);
      else if (!/^(scroll|hover)$/.test(body.type) && body.phase !== 'move') UI.opening(true);
    }
    const roll = path === 'event' && (body.type === 'scroll' || (body.type === 'drag' && body.phase === 'move'));
    if (roll && waiting?.type === body.type && waiting.f === body.f && (body.type === 'drag' || waiting.i === body.i)) {
      for (const k of Object.keys(waiting)) delete waiting[k];
      Object.assign(waiting, body);
      return chain;
    }
    waiting = roll ? body : null;
    if (path === 'event' && !roll && body.type !== 'hover') pressed = performance.now();
    flying++;
    chain = chain.then(async () => {
      if (waiting === body) waiting = null;
      if (path === 'event') while (doze) await doze.done;
      if (body.a?.nodeType) body.a = body.a._i;
      if (body.i?.nodeType) { // 먼저 그려 둔 것을 눌렀다. 진짜가 와서 번호가 붙을 때까지 기다린다
        const n = body.i;
        if (n._g) { n._g.hurry(); await n._g.done; }
        if (!(body.i = n._i) || !n.isConnected) return;
      }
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
    const at = (e) => { hand = performance.now(); const t = deep(e); under = t?.nodeType === 1 ? t : null; };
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
  let roof = null; // 맨 위 화면에 떠 있는 대화 상자

  // ── 그림자 DOM ── 그림자 안에서 난 신호는 밖에서 받으면 e.target이 그림자의 주인으로 바뀌어 있다
  const deep = (e) => e.composedPath()[0] || e.target;
  const up = (n) => n.parentNode || n.host || null;
  const holds = (a, n) => { for (; n; n = up(n)) if (n === a) return true; return false; };
  const active = (d) => { let a = d.activeElement; for (let k; (k = a?.shadowRoot?.activeElement); ) a = k; return a; };
  const hitAt = (d, x, y) => { let h = d.elementFromPoint(x, y); for (let k; (k = h?.shadowRoot?.elementFromPoint(x, y)) && k !== h; ) h = k; return h; };

  // ── 단축키 ── 리스의 단축키(Ctrl+S 등)는 서버가 실행하는데, 폰의 브라우저도 같은 글쇠로 제 일(페이지 저장)을 한다.
  // 막을지는 누른 그 순간에 정해야 하므로, 앱이 가져가는 글쇠를 배워 둔다. 리스가 기본으로 쓰는 것은 처음부터 안다.
  // 수는 0~3: 앱이 가져가면 3, 안 가져가면 하나씩 줄고 0이면 브라우저에 맡긴다
  const Keys = (() => {
    const MINE = 'CAr CAf CAt CAd CAe CAc Cs Ch Cp Ce Cm C. C[ C] C` Cq Cl Cu Cg Co CAenter'.split(' ');
    const mac = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform || navigator.platform || '');
    let at = {};
    try { at = JSON.parse(localStorage.getItem('parlor-keys')) || {}; } catch {}
    // 이름은 주된 글쇠(맥은 ⌘, 그 밖은 Ctrl)를 C로, 다른 쪽을 M으로 적는다
    // 한글 자판이나 맥의 Option 때문에 다른 글자가 나와도 그 자리의 영문 글자로 본다
    const letter = (e) => ((e.ctrlKey || e.metaKey || e.altKey) && /^Key[A-Z]$/.test(e.code) && !/^[a-z]$/i.test(e.key) ? e.code.slice(-1).toLowerCase() : e.key);
    const name = (e) => { const [c, m] = mac ? [e.metaKey, e.ctrlKey] : [e.ctrlKey, e.metaKey]; return (c ? 'C' : '') + (m ? 'M' : '') + (e.altKey ? 'A' : '') + (e.shiftKey ? 'S' : '') + letter(e).toLowerCase(); };
    return {
      name, letter, mac,
      takes: (h) => (at[h] ?? (h === ' ' || MINE.includes(h) ? 3 : 0)) > 0,
      learn(h, p) {
        const v = p ? 3 : Math.max(0, (at[h] ?? (MINE.includes(h) ? 3 : 0)) - 1);
        if (h === ' ' || v === (at[h] ?? 0)) return;
        at[h] = v;
        try { localStorage.setItem('parlor-keys', JSON.stringify(at)); } catch {}
      },
      // 복사·붙여넣기·되돌리기·새로고침·찾기·크기 바꾸기는 이 기기의 브라우저가 하던 대로 둔다
      own: (e, h) => /^C?M?S?([cvxzyarf+=0-]|insert)$/.test(h) && (e.ctrlKey || e.metaKey) && !e.altKey,
    };
  })();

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
    // 대화 상자(showModal)가 떠 있으면 그 밖은 눌리지 않으므로, 그동안은 맨 위 대화 상자 안에 둔다
    const ensure = () => { const at = roof?.isConnected ? roof : document.documentElement; if (host.parentNode !== at) at.appendChild(host); };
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
        else if (el.hidden) offTimer = setTimeout(() => { ensure(); el.textContent = '다시 잇는 중'; el.hidden = false; }, 1500);
      },
      // 서버의 리스 화면이 죽어 다시 여는 동안. 새 화면이 오면 사라진다
      revive(on) {
        const el = root.getElementById('off');
        if (!on) { if (el.textContent === '리스를 다시 여는 중') el.hidden = true; return; }
        clearTimeout(offTimer); ensure(); el.textContent = '리스를 다시 여는 중'; el.hidden = false;
      },
      // 서버가 리스를 여는 동안 무엇을 눌렀을 때. 다 열리면 누른 것이 이어서 되고 사라진다
      opening(on) {
        const el = root.getElementById('off');
        if (!on) { if (el.textContent === '리스를 여는 중') el.hidden = true; return; }
        clearTimeout(offTimer); ensure(); el.textContent = '리스를 여는 중'; el.hidden = false;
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

  // ── 누르면 무엇이 바뀌는지의 기억(Doc의 '먼저 그리기')을 폰에 남긴다 ── 앱을 다시 켜도 첫 누름부터 바로 그리게.
  // 대화가 든 것은 남기지 않고, 글을 치는 칸의 값(비밀번호, 열쇠 등)은 지우고 남긴다. 연결이 풀리면 연결 화면(login.html)이 통째로 지운다.
  const Memo = (() => {
    const MOST = 220, HIDE = /^(text|password|search|url|email|tel|number|)$/;
    const at = (o, k) => { const q = o.a ? o.a.findIndex((x, i) => !(i % 2) && x === k) : -1; return q < 0 ? null : o.a[q + 1]; };
    function plain(o) {
      if (o.keep || o.x || at(o, 'data-chat-index') != null || /default-chat-screen/.test(at(o, 'class') || '')) throw 0;
      const r = { ...o };
      if (o.n === 'textarea' || (o.n === 'input' && HIDE.test(at(o, 'type') || ''))) { if ('v' in o) r.v = ''; if (o.a) r.a = o.a.flatMap((x, i) => (i % 2 || x === 'value' ? [] : [x, o.a[i + 1]])); if (o.n === 'textarea') delete r.c; }
      if (r.c) r.c = r.c.map(plain);
      return r;
    }
    const clean = (l) => l.flatMap((m) => { try { if (m.n > 2500) throw 0; return [{ ...m, t: m.t.map(({ at: _, ...r }) => { if (r.talk || r.face || r.v) throw 0; return r.add ? { ...r, add: r.add.map((g) => ({ ...g, c: g.c.map(plain) })) } : r; }) }]; } catch { return []; } });
    const db = new Promise((ok) => { try { const r = indexedDB.open('parlor', 1); r.onupgradeneeded = () => r.result.createObjectStore('taps'); r.onsuccess = () => ok(r.result); r.onerror = r.onblocked = () => ok(null); } catch { ok(null); } });
    const box = (d, how) => d.transaction('taps', how).objectStore('taps');
    const wait = new Map();
    let later = 0;
    const write = async () => { later = 0; const d = await db; if (!d) return; try { const b = box(d, 'readwrite'); for (const [k, l] of wait) { const c = clean(l); if (c.length) b.put({ k, l: c, t: Date.now() }, k); else b.delete(k); } } catch (e) { console.warn('[parlor]', e); } wait.clear(); };
    return {
      save(k, l) { wait.set(k, l); later ||= setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(write, { timeout: 3000 }) : write()), 1200); },
      async load(put) {
        const d = await db;
        if (!d) return;
        try {
          const g = box(d, 'readonly').getAll();
          g.onsuccess = () => {
            const all = g.result.sort((a, b) => b.t - a.t);
            for (const x of all.slice(0, MOST).reverse()) put(x.k, x.l);
            if (all.length > MOST) { const b = box(d, 'readwrite'); for (const x of all.slice(MOST)) b.delete(x.k); }
          };
        } catch {}
      },
    };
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

    const reg = (id, n) => { nodes.set(id, n); idOf.set(n, id); n._i = id; };
    // 요소마다 서버가 보낸 그대로(_o: 이름·속성·글·값)를 적어 둔다. 그림 주소나 이름표는 폰에서 달라지므로 화면만 봐서는 알 수 없다.
    // 한 번 적은 것은 고치지 않고 새로 바꿔 넣는다(기억해 둔 화면과 함께 쓴다)
    const attrOf = (o, k) => { const a = o?.a; if (a) for (let q = 0; q < a.length; q += 2) if (a[q] === k) return a[q + 1]; return null; };
    const jot = (n, k, v) => {
      const a = [], old = n._o?.a || [];
      for (let q = 0; q < old.length; q += 2) if (old[q] !== k) a.push(old[q], old[q + 1]);
      if (v != null) a.push(k, v);
      n._o = { ...n._o, a, c: null };
    };
    const putAttr = (n, k, v) => {
      jot(n, k, v);
      if (v == null) {
        Pics.off(n, k);
        if (k === 'open' && n.localName === 'dialog') try { n.close(); } catch {} // 속성만 떼면 뒤가 눌리지 않는 채로 남는다
        n.removeAttribute(k);
      } else if (k === 'popover') n.setAttribute(k, 'manual'); // 여닫는 것은 서버를 따른다
      else try { if (!Pics.put(n, k, v)) n.setAttribute(k, v); } catch {}
    };
    const putText = (n, v) => { n._o = { ...n._o, v, x: undefined }; n.data = v; };
    const textIn = (o) => (o.x ? Texts.get(o.x) : o.v);
    const putAttrs = (el, a) => {
      for (let q = 0; q < (a?.length || 0); q += 2) if (safeAttr(el, a[q])) try { if (!Pics.put(el, a[q], a[q + 1])) el.setAttribute(a[q], a[q] === 'popover' ? 'manual' : a[q + 1]); } catch {}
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
      if (n === active(document) && (composing || (posted.get(n) || []).includes(o.v))) return;
      n.value = o.v;
      n._o = { ...n._o, v: o.v, c: null };
    }

    // 서버의 pack이 보낸 글을 노드로 만든다. 번호(i)가 없으면 바로 앞 노드의 다음 번호다
    let last = 0, tmp = null; // tmp: 기억해 둔 것으로 먼저 그리는 중(번호 없이 만든다)
    const num = (o) => (last = o.i ?? last + 1);
    const build = (o) => { last = -1; return make(o); };
    function make(o) {
      const i = tmp ? 0 : num(o);
      let n;
      if (o.n) {
        try { n = o.ns ? document.createElementNS(o.ns === 1 ? 'http://www.w3.org/2000/svg' : o.ns, o.n) : document.createElement(o.n); } catch { n = document.createComment(''); }
        const el = n.nodeType === 1;
        if (el) {
          putAttrs(n, o.a);
          if (n.localName === 'iframe') prepFrame(n);
        }
        if (o.s) { shade(el ? n : null, o.s); o.s = 1; } // 1: 그림자가 있다는 표시만 남긴다
        if (el) lift(n, o);
        // 만들 수 없는 요소여도 자식은 훑어야 뒤의 번호가 맞는다
        if (o.c) for (const c of o.c) { const k = make(c); if (el) n.appendChild(k); }
        n._o = o;
        if (el && 'v' in o) setVal(n, o);
      } else n = o.t === 8 ? document.createComment('') : document.createTextNode(textIn(o));
      n._o ||= o;
      n._b = era;
      if (tmp) { n._g = tmp; tmp.made++; } else { reg(i, n); o.c = null; }
      return n;
    }

    /** 그림자를 만들어 채운다. el이 없어도 뒤의 번호가 맞게 훑는다 */
    function shade(el, o) {
      let s = el?.shadowRoot;
      if (el && !s) try { s = el.attachShadow({ mode: 'open' }); for (const [k, f] of inner) s.addEventListener(k, f, true); } catch {}
      const i = num(o), kids = (o.c || []).map(make);
      if (!s) return;
      s._o = { t: 11 };
      s._b = era;
      reg(i, s);
      s.replaceChildren(...kids);
    }
    const inner = []; // 그림자 안에서만 나는 신호(스크롤, change, submit)를 받을 듣개들. wire()가 채운다

    // 떠 있는 대화 상자(showModal)와 popover는 문서에 붙은 뒤에야 띄울 수 있고, 자리를 옮기면 풀린다 → 변화를 다 넣은 뒤 맞춘다
    const modals = new Map(), pops = new Set(); // 대화 상자 → 띄운 차례
    const lift = (n, o) => { if (o.m) modals.set(n, o.m); if (o.p) pops.add(n); };
    const isOn = (n, k) => { try { return n.matches(k); } catch { return true; } };
    function raise() {
      if (!modals.size && !pops.size && !(key === 'top' && roof)) return;
      let again = false;
      for (const n of modals.keys()) if (!n.isConnected || !n.hasAttribute('open')) modals.delete(n);
      const all = [...modals].sort((a, b) => a[1] - b[1]).map((x) => x[0]);
      for (const n of all) {
        if (!again && isOn(n, ':modal')) continue;
        again = true;
        try {
          if (isOn(n, ':modal')) n.close();
          n.removeAttribute('open');
          n.showModal();
          const a = active(document);
          if (a && editable(a) && matchMedia('(pointer:coarse)').matches) a.blur(); // 자판이 저절로 올라오지 않게
        } catch { n.setAttribute('open', ''); }
        if (!n._x) { n._x = 1; n.addEventListener('cancel', (e) => { if (e.target !== n) return; e.preventDefault(); escape(); }); } // 닫는 것은 서버가 정한다
      }
      for (const n of pops) { if (!n.isConnected) pops.delete(n); else if (!isOn(n, ':popover-open')) try { n.showPopover(); } catch {} }
      if (key === 'top') { roof = all.at(-1) || null; UI.ensure(); }
    }
    const escape = () => post('event', { f: key, type: 'key', i: 0, key: 'Escape' });

    function setKids(p, arr) {
      const want = new Set(arr);
      for (const ch of [...p.childNodes]) if (!want.has(ch)) { p.removeChild(ch); detached.add(ch); }
      let cur = p.firstChild;
      for (const n of arr) {
        if (n === cur) cur = cur.nextSibling;
        else p.insertBefore(n, cur);
      }
    }

    /** 새로 연 리스의 화면을 지금 화면에 맞춰 넣는다. 같은 요소는 그대로 두고 번호만 바꿔서, 깜빡이지 않고 보던 자리와 치던 글이 남는다 */
    function refit(op) {
      UI.revive(false);
      nodes.clear(); modals.clear(); pops.clear();
      quit();
      for (const k of [...docs.keys()]) if (k !== 'top') docs.delete(k); // 플러그인 창은 새것으로 다시 잇는다
      links.clear(); pendingOps.clear();
      const typed = doze?.typed, id = (o) => attrOf(o, 'id') || '', cls = (o) => attrOf(o, 'class') || '';
      const no = (o) => attrOf(o, 'data-chat-index') ?? attrOf(o, 'data-char-id');
      // 이름이 같고, id와 번호표가 다르지 않으면 같은 것으로 본다. 클래스까지 같은 것을 먼저 찾는다
      const like = (n, o, strict) => !n._g && !!n._o && !o.s && !n.shadowRoot && (o.n
        ? n._o.n === o.n && n._o.ns === o.ns && !NO.test(o.n) && !o.m && !o.p && !modalish(n) && id(n._o) === id(o) && no(n._o) === no(o) && (!strict || cls(n._o) === cls(o))
        : !n._o.n && !!n._o.t === !!o.t);
      const modalish = (n) => n.localName === 'dialog' || n.hasAttribute('popover');
      const fit = (n, o) => {
        reg(num(o), n);
        const old = n._o;
        n._o = o;
        if (!o.n) { if (o.t !== 8 && textIn(old) !== textIn(o)) n.data = textIn(o); return n; }
        const A = old.a || [], B = o.a || [];
        for (let q = 0; q < A.length; q += 2) if (attrOf(o, A[q]) == null) { Pics.off(n, A[q]); n.removeAttribute(A[q]); }
        for (let q = 0; q < B.length; q += 2) if (attrOf(old, B[q]) !== B[q + 1] && safeAttr(n, B[q])) try { if (!Pics.put(n, B[q], B[q + 1])) n.setAttribute(B[q], B[q + 1]); } catch {}
        fill(n, o);
        if ('v' in o && !typed?.has(n)) setVal(n, o);
        return n;
      };
      const fill = (n, o) => {
        const l = [...n.childNodes].filter((c) => c._o), want = o.c || [];
        let q = 0;
        const arr = want.map((c) => {
          let j = -1;
          for (const strict of c.n ? [true, false] : [false]) { for (let k = q; k < l.length && (c.n || k < q + 3); k++) if (like(l[k], c, strict)) { j = k; break; } if (j >= 0) break; }
          if (j < 0) return make(c);
          q = j + 1;
          return fit(l[j], c);
        });
        o.c = null;
        if (n === document.head) arr.unshift(BASE);
        if (arr.length !== n.childNodes.length || arr.some((c, k) => c !== n.childNodes[k])) setKids(n, arr);
      };
      last = -1;
      const html = document.documentElement;
      for (const [n, o] of [[html, op.root], [document.head, op.root.c?.find((c) => c.n === 'head')], [document.body, op.root.c?.find((c) => c.n === 'body')]]) if (n && o && !n._o) { setAttrs(n, []); n._o = { n: o.n, a: [] }; }
      fit(html, op.root);
      if (op.title) document.title = op.title;
      awake();
    }

    function applySnap(op) {
      if (op.soft && key === 'top' && document.documentElement._o) return refit(op);
      if (key === 'top') { UI.revive(false); awake(); }
      nodes.clear();
      modals.clear(); pops.clear();
      quit();
      const html = document.documentElement;
      last = -1;
      html._o = op.root;
      setAttrs(html, op.root.a);
      reg(num(op.root), html);
      const kids = (op.root.c || []).map((c) => {
        if (c.n !== 'head' && c.n !== 'body') return make(c);
        const el = document[c.n];
        reg(num(c), el);
        setAttrs(el, c.a);
        if (c.s) { shade(el, c.s); c.s = 1; }
        el._o = c;
        const arr = (c.c || []).map(make);
        c.c = null;
        if (el === document.head) arr.unshift(BASE);
        el.replaceChildren(...arr);
        return el;
      });
      html.replaceChildren(...kids);
      op.root.c = null;
      if (key === 'top') document.title = op.title || 'Dusk Parlor';
    }

    function apply(op) {
      if (op.op === 'snap') return applySnap(op);
      if (op.op === 'frame') { links.set(op.key, { parent: doc, owner: op.owner }); return; }
      if (op.op === 'doze') return nod();
      if (op.op === 'revive') return UI.revive(true); // 서버의 리스 화면이 죽어 다시 여는 중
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
        note(p, 'c');
        if (p === document.head) arr.unshift(BASE);
        setKids(p, arr);
        return;
      }
      if (op.op === 'hot') return Keys.learn(op.h, op.p);
      const n = nodes.get(op.i);
      if (!n) return;
      if (op.op === 'shade') { if (win) win.odd = true; last = -1; shade(n, op.s); n._o = { ...n._o, s: 1 }; return; }
      if (op.op === 'modal') { modals.set(n, op.m); return; }
      if (op.op === 'pop') { if (op.v) pops.add(n); else { pops.delete(n); try { n.hidePopover(); } catch {} } return; }
      if (op.op === 'focus') { if (n !== active(document)) n.focus(); return; }
      if ((op.op === 'text' || op.op === 'more' || op.op === 'attr') && inEditing(n)) { staleEdit = true; return; }
      if (op.op === 'attr') {
        if (n.nodeType !== 1 || !safeAttr(n, op.k)) return;
        note(n, 'a', op.k);
        putAttr(n, op.k, op.v);
      } else if (op.op === 'text') {
        note(n, 'x');
        if (n.nodeType === 3 || n.nodeType === 8) putText(n, op.v);
      } else if (op.op === 'more') {
        note(n, 'x');
        if (n.nodeType === 3) { n._o = { ...n._o, v: textIn(n._o) + op.v, x: undefined }; n.appendData(op.v); } // 뒤에 이어 붙은 글자만
      } else if (op.op === 'val') {
        note(n, 'v');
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
    // 그렇게 미뤄 그리는 말(content-visibility)은 스스로 하나의 틀이 되어, 안에 있는 position:fixed가 화면이 아니라 그 말에 붙고
    // 밖으로 나온 것은 잘린다. 봇이 띄우는 단추와 설정창이 그렇다 → 그런 것이 든 말은 미루지 않는다(data-free)
    const free = (n) => {
      let on = n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1;
      if (!on) for (const c of n.getElementsByTagName('*')) if (document.defaultView.getComputedStyle(c).position === 'fixed') { on = true; break; }
      if (on !== n.hasAttribute('data-free')) n.toggleAttribute('data-free', on);
    };
    // 상태창이 무거운 말은 살피는 데도 오래 걸린다(요소 3천 개면 느린 폰에서 60ms). 답변이 써지는 동안 버벅이지 않게 걸린 시간의 20배를 쉰다
    const rest = new WeakMap(), resting = new WeakSet();
    let eyeing = 0, eyes = null; // 다음 그림 전에 볼 말들. null이면 화면 가까이에 있는 말 모두
    const eye = (some) => {
      if (key !== 'top') return;
      if (!eyeing) { eyes = some || null; eyeing = requestAnimationFrame(look2); } else if (!some) eyes = null; else if (eyes) for (const n of some) eyes.add(n);
    };
    function look2() {
      eyeing = 0;
      const l = eyes || [...document.querySelectorAll('.default-chat-screen .chat-message-container')].filter((n) => { const r = n.getBoundingClientRect(); return n.hasAttribute('data-free') || (r.bottom > -innerHeight && r.top < innerHeight * 2); });
      eyes = null;
      for (const n of l) {
        if (!n.isConnected) continue;
        const t = performance.now(), wait = (rest.get(n) || 0) - t;
        if (wait > 0) { if (!resting.has(n)) { resting.add(n); setTimeout(() => { resting.delete(n); eye(new Set([n])); }, wait); } continue; }
        free(n);
        rest.set(n, performance.now() + (performance.now() - t) * 20);
      }
    }
    // 바뀐 데가 든 말만 다시 본다. 모양 글이 바뀌었으면 다 본다
    function peek(ops) {
      if (key !== 'top') return;
      const some = new Set();
      for (const o of ops) {
        if (o.op === 'snap') return eye();
        const n = /^(kids|attr|val|text|shade)$/.test(o.op) && nodes.get(o.op === 'kids' ? o.p : o.i), e = n && (n.nodeType === 1 ? n : n.parentElement);
        if (!e) continue;
        if (e.localName === 'style' || (o.c && e.querySelector('style')) || (o.op === 'attr' && !e.closest('.chat-message-container') && e.querySelector('.chat-message-container'))) return eye();
        const m = e.closest('.chat-message-container');
        if (m) { if (o.op !== 'text') some.add(m); } else if (o.op === 'kids' && (e.matches('.default-chat-screen') || e.querySelector('.chat-message-container'))) return eye();
      }
      if (some.size) eye(some);
    }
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
        for (const n of now) { free(n); n.removeAttribute('data-warm'); }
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
      const h = editHost(active(document));
      return !!h && (h === n || h.contains(n));
    };

    function forget(n) {
      if (n.isConnected) return;
      const i = idOf.get(n);
      if (i && nodes.get(i) === n) nodes.delete(i);
      if (n.shadowRoot) forget(n.shadowRoot);
      for (const c of n.childNodes) forget(c);
    }

    function run(ops) {
      if (win) { win.last = performance.now(); win.first ||= win.last; }
      if (guess && !ops.some((o) => o.op === 'snap')) return stay(ops);
      if (ops[0].op === 'did') return;
      detached = new Set();
      for (const op of ops) try { apply(op); } catch (err) { console.warn('[parlor]', err); }
      for (const n of detached) forget(n);
      raise();
      peek(ops);
      drag.glue?.();
      Pics.pump(); // 사라진 그림은 그만 받는다
      if (ops.some((o) => o.op === 'kids' || o.op === 'snap')) { refence(); warm(); }
      if (key === 'top') told(ops);
      if (here && !win && !renewing && ops.some((o) => o.op !== 'scroll')) renewing = setTimeout(renew, 1500);
    }

    // ── 먼저 그리기 ── 누를 때마다 서버까지 다녀오면 아무리 빨라도 오가는 시간만큼 늦다. 그래서 누른 뒤에 무엇이 바뀌었는지를 기억해 두고,
    // 같은 것을 다시 누르면 폰이 그것을 바로 그린다. 누른 것은 그대로 서버에 가고, 진짜가 오면 그 위에 맞춰 넣는다(같으면 번호만 붙고 화면은 그대로다).
    // 어긋나면 진짜를 따른다. 기억은 이 화면이 켜져 있는 동안만 한다.
    let era = 0;      // 누를 때마다 하나씩 는다. 요소의 _b가 이것과 같으면 이번에 누른 뒤에 생긴 것이다
    let win = null;   // 지금 지켜보는 누름 { key, T: 요소 → 바뀌기 전, up: 요소 → 바뀌기 전 부모, at, first, last }
    let guess = null; // 먼저 그려 놓고 진짜를 기다리는 것
    const book = new Map(); // 누른 것 → 기억들(새것부터)
    const LOTS = 6000, KEEP = 240, NEAR = 8;
    let stored = 0;
    const say = (t) => { Parlor.log.push(t); if (Parlor.log.length > 60) Parlor.log.shift(); }; // 잘 안 될 때 까닭을 보려고 적는다(내용은 안 적는다)

    const kin = (p) => { const r = []; for (let c = p.firstChild; c; c = c.nextSibling) if (c._o) r.push(c); return r; };
    // 요소의 모양: 이름, id, 클래스. 둘 다 없으면 첫 자식까지 본다(이름 없는 상자끼리 헷갈려 앱을 통째로 지우는 일이 없게)
    const sig = (n, o = n._o, cls = attrOf(o, 'class')) => {
      if (!o.n) return o.t ? '!' : '#';
      const id = (attrOf(o, 'id') || '').replace(/\d+/g, '');
      if (id || cls) return `${o.n}#${id}.${cls || ''}`;
      const c = n ? kin(n).find((x) => x._o.n)?._o : o.c?.find((x) => x.n);
      return `${o.n}>${c ? c.n + '.' + (attrOf(c, 'class') || '') : ''}`;
    };
    const tip = (c) => attrOf(c._o, 'data-tippy-root') != null; // 마우스를 올렸을 때 뜨는 이름표. 폰과 상관없다
    const talks = (n) => n.nodeType === 1 && (n.hasAttribute('data-chat-index') || !!n.querySelector('[data-chat-index]'));
    const talkOf = (n) => (n.nodeType === 1 ? n : n.parentElement)?.closest('[data-chat-index]');

    // 대화를 옮길 때 리스는 말 상자를 그대로 두고 속만 바꾸기도 해서, 무엇이 바뀌었는지가 아니라 옮긴 뒤의 모습(보이는 말 몇 개)을 기억한다.
    // 나머지 말은 진짜가 올 때 붙는다. boxes: 말들이 바로 들어 있는 상자
    const says = (r) => [...r.querySelectorAll('[data-chat-index]')];
    const talkBox = () => { const S = document.querySelector('.default-chat-screen'); return S?._o && says(S).length ? S : null; };
    const boxesOf = (S) => new Set(S ? says(S).map((m) => (m.closest('.chat-message-container') || m).parentElement) : []);
    const noOf = (n) => (n.nodeType !== 1 ? null : attrOf(n._o, 'data-chat-index') ?? attrOf(n.querySelector('[data-chat-index]')?._o, 'data-chat-index'));
    const noIn = (o, deep = 0) => { const v = attrOf(o, 'data-chat-index'); if (v != null || deep > 4 || !o.c) return v; for (const c of o.c) { const w = noIn(c, deep + 1); if (w != null) return w; } return null; };
    /** 지금 보이는 말들. 떠난 화면이면 자리를 알 수 없으니 전에 보이던 쪽 끝에서 고른다 */
    function near(kids, head) {
      const t = kids.filter(talks);
      if (head == null) {
        const seen = t.filter((c) => { const r = c.getBoundingClientRect(); return r.bottom > -innerHeight * 0.15 && r.top < innerHeight * 1.15; }); // 바로 보일 말만. 나머지는 진짜가 채운다
        if (seen.length) return new Set(seen.slice(0, NEAR));
        head = true;
      }
      return new Set(head ? t.slice(0, NEAR - 3) : t.slice(-(NEAR - 3)));
    }

    /** 바꾸기 전에 부른다. 이번 누름에서 처음 바뀌는 것이면 바뀌기 전을 적어 둔다 */
    function note(n, what, k) {
      if (!win || n._b === era) return;
      let e = win.T.get(n);
      if (!e) win.T.set(n, (e = {}));
      if (what === 'a') { e.a ||= {}; if (!(k in e.a)) e.a[k] = attrOf(n._o, k); }
      else if (what === 'x') e.x ??= textIn(n._o) ?? '';
      else if (what === 'v') e.v ??= { v: n.value, k: !!n.checked };
      else if (!e.c) { e.c = kin(n); for (const c of e.c) if (!win.up.has(c)) win.up.set(c, n); }
    }
    // 리스는 빈 글자와 주석을 자리 표시로 여기저기 넣고, 그 수가 때마다 다르다. 그래서 보이는 것끼리만 센다
    const solid = (c) => !!(c._o.n || (!c._o.t && textIn(c._o)?.trim()));
    // 형제들 가운데 어느 것인지: [모양, 같은 모양 가운데 몇째, 같은 모양의 수]
    const step = (c, all, s = sig(c), sigs = sig) => { const l = all.filter((x) => (x === c ? s : sigs(x)) === s); return [s, l.indexOf(c), l.length]; };
    // 상자의 겉모습(어느 탭이 켜져 있는지 등)
    const face = (n) => kin(n).filter((c) => c._o.n).flatMap((c) => [sig(c), ...kin(c).filter((x) => x._o.n).map((x) => sig(x))]).slice(0, 40).join('|');
    const pick = (all, [s, q, n]) => { const l = all.filter((c) => sig(c) === s); return l.length === n ? l[q] : l.length === 1 ? l[0] : null; };
    // 바뀌기 전의 자리: 뿌리부터 내려오는 길
    function where(n, w) {
      const r = [], was = (c) => { const a = w.T.get(c)?.a; return a && 'class' in a ? sig(c, c._o, a.class) : sig(c); };
      for (let c = n, p; c !== document.documentElement; c = p) {
        p = w.up.get(c) || c.parentNode;
        if (!p?._o) return null;
        r.unshift(step(c, w.T.get(p)?.c || kin(p), was(c), was));
      }
      return r;
    }
    function find(path) {
      let n = document.documentElement;
      for (const s of path) if (!(n = pick(kin(n), s))) return null;
      return n;
    }
    // 요소를 통째로 적는다. 다시 만들 수 없는 것(플러그인 창, 그림판, 소리)이 있으면 그만둔다
    const NO = /^(iframe|canvas|video|audio|object|embed)$/;
    let count = 0;
    function pack(n) {
      const { i, c, ...o } = n._o;
      if (o.s || o.m || o.p) throw say('안 기억함: 그림자나 떠 있는 창'), 0;
      if (++count > LOTS || NO.test(o.n)) throw say('안 기억함: ' + (count > LOTS ? '너무 많음' : o.n)), 0;
      if ('v' in o && o.n) { o.v = n.value; if ('checked' in n) o.k = n.checked; }
      let k = o.n ? kin(n) : [];
      if (boxes.has(n) && k.length > NEAR) { const s = near(k, side); k = k.filter((c) => s.has(c) || !talks(c)); }
      if (k.length) o.c = k.map(pack);
      return o;
    }
    let boxes = new Set(), side = null;

    // 지금 보이는 대화와 옆 칸을 통째로 기억한 것
    function talkNow(L, w) {
      const B = [...boxes][0], t = kin(B).filter(talks), my = L.scrollHeight - L.clientHeight;
      return { talk: 1, p: where(L, w), head: near(t).has(t[0]), y: Math.abs(L.scrollTop) < 2 ? 0 : Math.abs(L.scrollTop) > my - 3 ? 'end' : L.scrollTop, c: kin(L).filter(solid).map(keepIn), at: new WeakRef(L) };
    }
    const panelNow = (P, w) => ({ p: where(P, w), face: face(P), c: kin(P).filter(solid).map(pack), at: new WeakRef(P) });
    const keepIn = (c) => (c.querySelector?.('textarea') ? { keep: sig(c) } : pack(c)); // 입력줄은 그대로 둔다(치던 글이 있다)

    /** 누른 뒤 화면이 잠잠해지면, 무엇이 어떻게 바뀌었는지 기억한다 */
    function learn(w) {
      if (!w.first || w.odd) return;
      count = 0;
      const out = [], at = new Set(), L = talkBox();
      boxes = boxesOf(L);
      side = null;
      let was = 0, moved = false, born = false;
      try {
        // 말이 여럿 바뀌었으면 대화를 옮긴 것이다
        const all = L ? says(L) : [];
        for (const m of all) if (m._b === w.era) at.add(m);
        if (L) for (const n of w.T.keys()) { const t = n.isConnected && talkOf(n); if (t) at.add(t); }
        born = !!L && L._b === w.era;
        was = all.length;
        moved = !!L && !born && (w.talked || (at.size >= Math.min(3, was) && at.size >= was * 0.6 && !w.inBox));
        if (at.size && !moved && !born) return say(`안 기억함: 말 ${was}개 가운데 ${at.size}개만 바뀜`);
        if (moved) {
          const r = talkNow(L, w);
          if (!r.p) return say('안 기억함: 대화 자리를 모름');
          out.push(r);
        }
        // 옆 칸(그 봇의 대화 목록 등)도 같은 까닭으로 통째로 기억한다. 칸의 겉모습이 그대로일 때만
        const P = moved && document.querySelector('.setting-area'), was0 = P && w.T.get(P)?.c?.filter(solid), pk = P?._o ? kin(P).filter(solid) : [];
        const panel = pk.length && P._b !== w.era && (!was0 || (was0.length === pk.length && was0.every((c, q) => sig(c) === sig(pk[q])))) && (w.whole?.has(P) || [...w.T.keys()].some((n) => P.contains(n)));
        if (panel) { const r = panelNow(P, w); if (r.p) out.push(r); }
        const mine = moved && kin(L).filter((c) => !c.querySelector?.('textarea')); // 입력줄 말고 대화에 드는 것
        for (const [n, e] of w.T) {
          if (!n.isConnected || n.closest?.('[data-tippy-root]') || document.head.contains(n) || (moved && (n === L || mine.some((c) => c.contains(n)))) || (panel && P.contains(n))) continue;
          const r = {};
          if (e.a) for (const k in e.a) { const v = attrOf(n._o, k); if (v !== e.a[k] && k !== 'aria-describedby') (r.a ||= []).push([k, e.a[k], v]); }
          if (e.x != null && e.x !== textIn(n._o)) r.x = textIn(n._o);
          if (e.v && (e.v.v !== n.value || e.v.k !== !!n.checked)) r.v = [e.v, { v: n.value, k: !!n.checked }];
          if (e.c) {
            const firm = (c) => solid(c) && !tip(c), was = e.c.filter(firm), now = kin(n).filter(firm), kept = now.filter((c) => was.includes(c)), cut = was.filter((c) => !kept.includes(c));
            if (cut.length || now.length > kept.length) {
              // 대화의 말이 일부만 바뀐 것(보내기, 다시 받기, 지우기)은 다음에 같을 리 없다
              if (kept.some(talks) && [...now, ...cut].some((c) => !kept.includes(c) && talks(c))) return say('안 기억함: 말이 일부만 바뀜 ' + [sig(n).slice(0, 60), was.length, now.length, kept.length, L && sig(L).slice(0, 40)]);
              if (kept.some((c, q) => q && was.indexOf(c) < was.indexOf(kept[q - 1]))) return say('안 기억함: 차례가 바뀜');
              r.cut = cut.map((c) => step(c, was));
              // 새로 생긴 것: 어느 것 뒤에(after) 무엇이(c). same: 같은 모양이 전에 몇이나 있었는지(이미 떠 있는 것을 또 띄우지 않게)
              r.add = [];
              let last = null, g = null;
              for (const c of now) {
                if (was.includes(c)) { last = c; g = null; continue; }
                if (c._b !== w.era) throw say('안 기억함: 있던 것이 옮겨짐'), 0;
                if (!g) r.add.push((g = { after: last && step(last, was), c: [], same: was.filter((x) => sig(x) === sig(c)).length }));
                g.c.push(pack(c));
              }
              r.at = new WeakRef(n);
            }
          }
          if (!r.a && r.x == null && !r.v && !r.add) continue;
          r.p = where(n, w);
          if (!r.p) return say('안 기억함: 자리를 모름');
          out.push(r);
        }
      } catch (x) { if (x !== 0) console.warn('[parlor]', x); return; }
      if (moved || born) { const r = moved ? out[0] : out.find((x) => x.at?.deref()?.contains(L)); here = r ? { r, n: r.at, seen: marks(L), t: out } : null; }
      if (!out.length) return;
      // lag: 누른 뒤 처음 바뀔 때까지. 먼저 그린 것이면 앞의 기억에서 이어받는다
      const span = Math.max(0, w.last - w.first), lag = w.used ? w.used.lag || 0 : Math.max(0, w.first - w.at), memo = (t, n) => ({ t, n, span, lag, home: JSON.stringify(t.map((r) => r.p)) });
      const news = [memo(out, count)];
      // 대화 화면이 처음 생긴 것이면, 다음에는 다른 대화에서 옮겨 올 수 있다. 그때 쓸 것도 함께 적는다
      if (born && !w.inBox) try {
        const now = { T: new Map(), up: new Map() }, P = document.querySelector('.setting-area');
        count = 0;
        const t = [talkNow(L, now)];
        if (P?._o) t.push(panelNow(P, now));
        if (t.every((r) => r.p)) news.push(memo(t, count));
      } catch {}
      const old = book.get(w.key) || [];
      book.delete(w.key);
      const list = [...news, ...old.filter((r) => r !== w.used && !news.some((m) => r.home === m.home && same(r, m)))].slice(0, 5);
      book.set(w.key, list);
      say(`기억함: 바뀐 데 ${out.length}, 요소 ${news[0].n}, ${Math.round(span)}ms`);
      if (key === 'top') Memo.save(w.key, list);
      stored = 0;
      for (const l of book.values()) for (const r of l) stored += r.n + 20;
      for (const [k, l] of book) { if ((book.size <= KEEP && stored <= 80000) || k === w.key) break; book.delete(k); for (const r of l) stored -= r.n + 20; }
    }
    const pre = (r) => JSON.stringify([r.a?.map((x) => [x[0], x[1]]), r.was, r.cut, r.add?.map((g) => [g.after, g.same]), r.v?.[0]]);
    // 바뀌기 전의 모습이 같은 기억이면 새것 하나만 둔다
    const same = (a, b) => a.t.every((r, q) => { const z = b.t[q]; return z && pre(r) === pre(z); });
    /** 들어온 뒤에 말을 더 나눴으면, 이 대화를 여는 기억을 지금 모습으로 고쳐 둔다. 안 그러면 다음에 들어올 때 옛 모습이 먼저 보인다 */
    let here = null, renewing = 0; // here: 지금 보는 대화를 여는 기억 { r, n: 바뀌는 상자, seen: 말들의 표시 }
    const marks = (L) => { const a = says(L); return new Set([...a.slice(0, 40), ...a.slice(-40)].map((c) => c.textContent.slice(0, 160))); };
    function renew() {
      renewing = 0;
      const h = here, L = talkBox(), n = h?.n.deref();
      if (!h) return;
      if (win || guess) { renewing = setTimeout(renew, 800); return; }
      const now = L && marks(L);
      if (!L || !n?.isConnected || !(n === L || n.contains(L)) || ![...now].some((x) => h.seen.has(x))) { here = null; return; } // 다른 대화가 되었다
      h.seen = now;
      try {
        count = 0;
        boxes = boxesOf(L);
        side = h.r.head ?? true;
        if (h.r.talk) h.r.c = kin(L).filter(solid).map(keepIn);
        else for (const g of h.r.add) for (let q = 0; q < g.c.length; q++) { const c = kin(n).filter(solid).find((x) => x.contains(L) && x._o.n === g.c[q].n && noIn(g.c[q]) != null); if (c) g.c[q] = pack(c); }
        for (const r of h.t) { const P = r.face && r.at.deref(); if (P?.isConnected && face(P) === r.face) r.c = kin(P).filter(solid).map(pack); }
      } catch {}
    }

    // 기억한 때와 지금이 같은지 보고, 무엇을 어떻게 바꿀지 정한다. 다르면 null
    const STATE = /^(class|style|hidden|disabled|open|aria-|data-state)/;
    function plan(m) {
      const r = [], big = m.t.some((t) => t.talk);
      for (const t of m.t) {
        const x = one(t, r);
        // 대화를 옮길 때는 자잘한 것이 안 맞아도 대화는 먼저 그린다
        if (x) say('다름: ' + x);
        if (x && !(big && !t.talk)) return null;
      }
      return r;
    }
    function one(t, r) {
      const n = find(t.p), a = [];
      if (!n) return '자리 없음';
      if (t.talk || t.face) {
        if (t.face && face(n) !== t.face) return '옆 칸 모양';
        const c = t.c.map((x) => (x.keep ? kin(n).find((y) => sig(y) === x.keep && y.querySelector('textarea')) : x));
        if (c.includes(undefined) || (t.talk && !n.matches('.default-chat-screen'))) return '대화 상자';
        r.push({ n, whole: t, c });
        return;
      }
      for (const [k, old, now] of t.a || []) {
        const v = attrOf(n._o, k);
        if (v === now) {
          // 줄지어 있는 것 중 켜진 표시를 옮기는 것이면, 지금 켜져 있는 것을 끈다
          const s = k === 'class' && n.parentNode ? kin(n.parentNode).filter((c) => c !== n && attrOf(c._o, k) === old && c._o.n === n._o.n) : [];
          if (s.length === 1) r.push({ n: s[0], a: [[k, now]] });
          continue;
        }
        if (v !== old && k === 'style') continue;
        if (v !== old && STATE.test(k)) return k + ' ' + sig(n).slice(0, 40);
        a.push([k, now]);
      }
      if (t.v && (n.value !== t.v[0].v || !!n.checked !== t.v[0].k)) return '값';
      let c = null;
      if (t.add) {
        const all = kin(n), k = all.filter((c) => solid(c) && !tip(c)), cut = t.cut.map((x) => pick(k, x)), at = t.add.map((g) => (g.after ? pick(k, g.after) : 0));
        if (cut.includes(null) || at.includes(null)) return '자식 ' + sig(n).slice(0, 40);
        if (t.add.some((g) => k.filter((x) => sig(x) === sig(null, g.c[0])).length !== g.same)) return '이미 있음 ' + sig(null, t.add[0].c[0]).slice(0, 60);
        c = all.filter((x) => !cut.includes(x));
        t.add.forEach((g, q) => c.splice(at[q] ? c.indexOf(at[q]) + 1 : 0, 0, ...g.c));
      }
      r.push({ n, a, x: t.x, v: t.v?.[1], c });
    }

    /** 누른 것의 이름. 다시 켜도, 요소가 새로 만들어져도 같은 것이면 같다 */
    function named(n) {
      if (n.nodeType !== 1) n = n.parentElement;
      const b = n?.closest('button,a,label,li,[role=button],[role=menuitem],[role=tab],[role=listitem],[role=option],[data-char-id]');
      if (!b && talkOf(n || document.body)) return '#talk';
      const e = b || n;
      if (!e?._o || /^(input|textarea|select|canvas|iframe)$/.test(e.localName)) return null;
      // 자리는 이름과 차례만 본다. 켜지고 꺼지는 표시까지 넣으면 같은 단추를 다른 단추로 안다(그 상태가 같은지는 기억을 꺼낼 때 본다)
      let p = '';
      for (let c = e, q = 0; q < 6 && c.parentNode && c !== document.documentElement; c = c.parentNode, q++) p += c.localName + kin(c.parentNode).filter((x) => x.localName === c.localName).indexOf(c) + '/';
      const s = e.textContent.length > 300 ? '' : e.textContent.replace(/\d+\s*(초|분|시간|일|주|달|개월|년|s|m|h|d|sec|min|hour|day)\S*/gi, '').trim().slice(0, 80);
      return [p, s, attrOf(e._o, 'data-char-id') || attrOf(e._o, 'aria-label') || attrOf(e._o, 'title') || '', attrOf(e.querySelector('img')?._o, 'src') || ''].join('|');
    }

    let calm = 0;
    const close = () => { clearTimeout(calm); const w = win; win = null; return w; };
    function quit() { clearTimeout(calm); win = null; if (guess) { const g = guess; guess = null; clearTimeout(g.timer); g.free(); } }
    function settle() {
      clearTimeout(calm);
      const w = win;
      if (!w) return;
      const now = performance.now(), idleFor = now - (w.last || w.at);
      if (guess || (idleFor < 350 && now - w.at < 2500)) { calm = setTimeout(settle, 120); return; }
      if (!w.first && now - w.at < 1500) { calm = setTimeout(settle, 200); return; }
      win = null;
      if (w.first) learn(w);
    }

    // 입력줄 안의 단추(보내기 등)는 대화를 옮기지 않는다
    const inside = (n) => { for (let p = n.nodeType === 1 ? n : n.parentElement, q = 0; p && q < 5; p = p.parentElement, q++) if (p.querySelector(':scope textarea')) return !talks(p); return false; };

    /** 무엇을 누를 때 부른다. 기억이 있으면 바로 그리고, 없으면 지켜보기만 한다. 돌려준 번호를 누름과 함께 보낸다 */
    let clicks = 0;
    function act(name, inBox) {
      const w = close();
      if (guess || doze) return 0; // 앞의 것이 아직 안 끝났다. 이번 것은 서버를 따른다
      // 앞의 누름이 다 끝난 뒤였으면 그것도 기억해 둔다(많이 바뀐 것은 지금 적으면 늦어지므로 버린다)
      if (w?.first && performance.now() - w.last > 120 && w.T.size < 60) learn(w);
      if (!name) return 0;
      era++;
      win = { key: name, era, T: new Map(), up: new Map(), at: performance.now(), first: 0, last: 0, used: null, talked: false, whole: new Set(), inBox };
      calm = setTimeout(settle, 350);
      const list = book.get(name) || [];
      for (const m of list) {
        const p = plan(m);
        if (!p) continue;
        win.used = m;
        draw(p, m);
        return guess.id;
      }
      return 0;
    }
    function draw(p, m) {
      let free;
      const g = guess = { id: ++clicks, at: performance.now(), m, made: 0, whole: [], off: new Set(), need: new Map(), got: 0, q: [], did: 0, timer: 0, done: new Promise((r) => { free = r; }), free: () => free(), hurry: () => { g.fast = true; look(); } };
      detached = g.off;
      tmp = g;
      const ops = [];
      const due = (n, k) => { if (!g.need.has(n)) g.need.set(n, new Set()); g.need.get(n).add(k); };
      try {
        for (const { n, a, x, v, c, whole } of p) {
          for (const [k, to] of a || []) { note(n, 'a', k); due(n, 'a' + k); putAttr(n, k, to); ops.push({ op: 'attr', i: n._i, k }); }
          if (x != null) { note(n, 'x'); due(n, 'x'); putText(n, x); }
          if (v) { note(n, 'v'); due(n, 'v'); setVal(n, v); }
          if (c) { note(n, 'c'); if (!whole) due(n, 'c'); setKids(n, (n === document.head ? [BASE] : []).concat(c.map((o) => (o.nodeType ? o : make(o))))); ops.push({ op: 'kids', p: n._i }); }
          if (whole) { g.whole.push({ n, t: whole }); win.whole.add(n); if (whole.talk) { win.talked = true; roll(n, whole); } }
        }
      } catch (e) { console.warn('[parlor]', e); }
      tmp = null;
      g.todo = new Map([...g.need].map(([n, d]) => [n, new Set(d)]));
      g.T = win.T;
      refence(); eye();
      if (key === 'top') told(ops);
      g.timer = setTimeout(land, 10000); // 누른 것이 서버에 닿지 못했다
      Parlor.drawn++;
    }

    // 대화를 옮기면 처음 보이는 자리로 간다
    const roll = (n, t) => { n.scrollTo({ top: t.y === 'end' ? Math.sign(n.scrollTop || 1) * n.scrollHeight : t.y, behavior: 'instant' }); lastScroll.set(n, { x: n.scrollLeft, y: n.scrollTop }); };

    // 먼저 그린 뒤에 온 것은 모아 두었다가, 그린 것을 다 덮을 만큼 오면 한꺼번에 맞춘다. 하나씩 맞추면 반쯤 된 화면으로 돌아갔다 온다
    const nodesIn = (o) => { let n = 1; if (o.s?.c) n += nodesIn(o.s); if (o.c) for (const c of o.c) n += nodesIn(c); return n; };
    function stay(ops) {
      const g = guess;
      if (ops[0].op === 'did') { if (ops[0].c === g.id) { g.did = performance.now(); clearTimeout(g.timer); } look(); return; }
      g.q.push(ops);
      g.late = performance.now();
      for (const o of ops) {
        const n = nodes.get(o.op === 'kids' ? o.p : o.i), d = n && g.need.get(n);
        if (d) { d.delete(o.op === 'kids' ? 'c' : o.op === 'attr' ? 'a' + o.k : o.op === 'val' ? 'v' : 'x'); if (!d.size) g.need.delete(n); }
        if (o.op === 'kids') for (const c of o.c) if (!('r' in c)) g.got += nodesIn(c);
        if (g.whole.length && n && (!n.isConnected || (o.op === 'kids' && g.whole.some((x) => x.n === n)))) g.hit = true;
      }
      look();
    }
    function look() {
      const g = guess;
      if (!g?.did) return;
      const now = performance.now(), calm = now - g.late;
      // 대화를 옮긴 것은 조금씩 나눠 오고 얼마나 올지 모르므로, 오던 것이 잠깐 멎을 때까지 기다린다
      const all = g.whole.length ? g.hit && calm > 130 : !g.need.size && g.got >= g.m.n * 0.9;
      const till = g.did + (g.fast ? 60 : g.whole.length ? 2500 : Math.min(4000, g.m.span * 2 + (g.m.lag || 0) * 1.5 + g.m.n / 4 + (g.q.length ? 250 : 700))); // 크거나 늦게 뜨는 것은 더 기다린다. 일찍 되돌리면 깜빡인다
      if (all || now >= till) return land();
      clearTimeout(g.timer);
      g.timer = setTimeout(look, Math.min(till - now, g.whole.length && g.hit ? 135 - calm : 1e9) + 5);
    }
    /** 진짜와 맞춘다. 먼저 그린 요소를 그대로 물려받아 번호를 붙이고, 다른 데만 고친다. 안 온 것은 되돌린다 */
    function land() {
      const g = guess;
      if (!g) return;
      clearTimeout(g.timer);
      const vk = new Map(), later = [], pools = new Map();
      let miss = g.made; // 먼저 그린 것 가운데 진짜에 없던 것(과 글이 다른 것)의 수
      // 이미 맞춘 요소의 자식 목록은 마지막에 한 번만 화면에 넣는다. 도중에 떼면 움직임과 스크롤이 처음으로 돌아간다
      const pool = (p) => { let l = pools.get(p); if (!l) pools.set(p, (l = { a: kin(p).filter((c) => c._g === g), q: 0 })); return l; };
      const fits = (n, o) => !o.s && !o.m && !o.p && (o.n ? n._o.n === o.n && n._o.ns === o.ns && attrOf(n._o, 'class') === attrOf(o, 'class') : !n._o.n && !!n._o.t === !!o.t);
      // 차례대로 짝을 찾는다. 뒤에 없으면 앞에서 지나친 것도 본다. 목록이 빈 채로 먼저 오고 칸이 뒤따라오기도 하는데,
      // 그때 끝에 있는 빈 글자가 먼저 짝지어지면서 칸들을 지나치기 때문이다
      const seek = (a, from, o) => { for (let q = from; q < a.length; q++) if (a[q]._g === g && fits(a[q], o)) return q; for (let q = 0; q < from; q++) if (a[q]._g === g && fits(a[q], o)) return q; return -1; };
      const after = (a, from, q, o) => { if (q < from) return from; if (!o.n) for (let j = from; j < q; j++) if (a[j]._o.n) return from; return q + 1; }; // 글이 요소를 건너뛰어 짝지어졌으면 자리는 그대로 둔다
      const take = (l, o) => {
        const no = o.n && l.a.some((c) => c._g === g && talks(c)) ? noIn(o) : null;
        if (no != null) { const c = l.a.find((x) => x._g === g && noOf(x) === no); if (c && c._o.n === o.n && !o.s) return adopt(c, o); return make(o); }
        const q = seek(l.a, l.q, o);
        if (q < 0) return make(o);
        l.q = after(l.a, l.q, q, o);
        return adopt(l.a[q], o);
      };
      const wear = (n, old, o) => {
        const A = old.a || [], B = o.a || [];
        for (let q = 0; q < A.length; q += 2) if (attrOf(o, A[q]) == null) { Pics.off(n, A[q]); n.removeAttribute(A[q]); }
        for (let q = 0; q < B.length; q += 2) if (attrOf(old, B[q]) !== B[q + 1] && safeAttr(n, B[q])) try { if (!Pics.put(n, B[q], B[q + 1])) n.setAttribute(B[q], B[q + 1]); } catch {}
      };
      // 리스가 있던 말 상자(r)의 속만 바꿨으면, 이미 보이는 것(s)이 그 번호를 물려받는다. 통째로 바꿔 끼우면 다시 그리느라 멈칫한다
      function trade(r, s) {
        const o = r._o, old = s._o;
        reg(r._i, s);
        s._g = null;
        miss--;
        s._o = o;
        if (!o.n) { if (!o.t && textIn(old) !== textIn(o)) { s.data = textIn(o); miss++; } return s; }
        wear(s, old, o);
        if ('v' in o) setVal(s, { v: r.value, k: r.checked });
        const z = kin(s), rk = kin(r), many = rk.length > 2 && z.filter(talks).length > 1;
        let q = 0;
        const arr = rk.map((c) => {
          if (many) { const no = noOf(c), m = no != null && z.find((x) => x._g === g && noOf(x) === no); if (m && !c._o.s) return trade(c, m); return c; }
          const j = seek(z, q, c._o);
          if (j < 0) return c;
          q = after(z, q, j, c._o);
          return trade(c, z[j]);
        });
        if (arr.length !== z.length || arr.some((c, j) => c !== z[j])) setKids(s, arr);
        return s;
      }
      function adopt(n, o) {
        reg(num(o), n);
        n._g = null;
        miss--;
        const old = n._o;
        n._o = o;
        if (!o.n) { if (o.t !== 8 && textIn(old) !== textIn(o)) { n.data = textIn(o); miss++; } return n; }
        wear(n, old, o);
        const l = { a: kin(n), q: 0 }, arr = (o.c || []).map((c) => take(l, c));
        if (arr.length !== l.a.length || arr.some((c, q) => c !== l.a[q])) vk.set(n, arr);
        pools.set(n, l);
        o.c = null;
        if ('v' in o && !posted.get(n)?.length) later.push(() => setVal(n, o));
        return n;
      }
      const lost = g.todo.size && [...g.todo.values()].filter((d) => d.size).length;
      guess = null;
      const ops = g.q.flat(), due = (n, k) => !!g.todo.get(n)?.delete(k);
      detached = g.off;
      for (const op of ops) try {
        const n = nodes.get(op.op === 'kids' ? op.p : op.i);
        if (op.op === 'kids') {
          if (!n) continue;
          note(n, 'c');
          due(n, 'c');
          const l = pool(n), arr = [];
          for (const c of op.c) { let k; if ('r' in c) k = nodes.get(c.r); else { last = -1; k = take(l, c); } if (k) arr.push(k); }
          vk.set(n, arr);
        } else if (op.op === 'attr') {
          if (!n || n.nodeType !== 1 || !safeAttr(n, op.k)) continue;
          note(n, 'a', op.k);
          due(n, 'a' + op.k);
          if (attrOf(n._o, op.k) !== (op.v ?? null)) putAttr(n, op.k, op.v);
        } else if (op.op === 'text' || op.op === 'more') {
          if (!n || n.nodeType === 1) continue;
          note(n, 'x');
          const base = due(n, 'x') ? g.T.get(n)?.x ?? '' : textIn(n._o), v = op.op === 'more' ? base + op.v : op.v;
          if (v !== textIn(n._o)) putText(n, v);
        } else if (op.op === 'shade') apply(op); // 뒤의 변화가 이 안을 가리킨다
        else if (op.op === 'val') { if (n) { note(n, 'v'); due(n, 'v'); later.push(() => apply(op)); } }
        else later.push(() => apply(op));
      } catch (e) { console.warn('[parlor]', e); }
      // 진짜에서는 일어나지 않은 것을 되돌린다
      for (const [n, d] of g.todo) {
        const e = g.T.get(n);
        for (const k of d) {
          miss += 5;
          if (k === 'c') { if (!vk.has(n)) vk.set(n, e.c); } else if (k === 'x') putText(n, e.x); else if (k === 'v') setVal(n, e.v); else putAttr(n, k.slice(1), e.a[k.slice(1)]);
        }
      }
      for (const [p, arr] of vk) if (!g.whole.some((K) => K.n === p)) setKids(p, p === document.head ? [BASE, ...arr] : arr);
      for (const { n, t } of g.whole) {
        const drawn = kin(n).filter((c) => c._g === g), real = vk.get(n) || g.T.get(n).c;
        setKids(n, real.map((c) => {
          const l = c.isConnected ? [] : drawn.filter((x) => x._g === g && fits(x, c._o)), no = l.length > 1 && t.talk ? noOf(c) : null, m = l.find((x) => no == null || noOf(x) === no) || l[0];
          return m ? trade(c, m) : c;
        }));
        if (t.talk && t.y === 'end' && hand < g.at) roll(n, t);
      }
      for (const f of later) try { f(); } catch (e) { console.warn('[parlor]', e); }
      for (const n of g.off) forget(n);
      detached = new Set();
      raise();
      Pics.pump();
      refence(); warm(); eye();
      if (key === 'top') told(ops.filter((o) => o.op !== 'did'));
      say(`맞춤: 다른 것 ${miss}, 받은 것 ${ops.length}, 앞서 남은 것 ${lost}, 기다림 ${Math.round(performance.now() - g.at)}ms`);
      if (miss > Math.max(12, g.m.n * 0.15)) Parlor.missed++;
      g.free();
      attachFrames();
    }

    // ── 폰 → 서버 ──
    const mine = (n) => { while (n && !idOf.has(n)) n = up(n); return n; }; // 번호가 있는 가장 가까운 요소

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

    const own = (e) => e.composedPath().some((t) => UI.owns(t));

    // 이 방향으로 미는 것을 브라우저에 맡기지 않고 앱이 직접 다루겠다고 한 곳인가(CSS touch-action). 방향이 없으면 어느 쪽이든.
    // 브라우저처럼 스크롤되는 상자까지만 올라가며 본다
    function grips(n, dx = 0, dy = 0) {
      if (n?.nodeType !== 1) n = n?.parentElement;
      if (!n || /^(input|textarea|select)$/.test(n.localName)) return false; // 입력칸과 막대(range)는 폰이 스스로 다룬다
      const side = Math.abs(dx) > Math.abs(dy), any = !dx && !dy, W = document.defaultView;
      const stops = (v, x) => !/auto|manipulation/.test(v) && !(x ? /pan-(x|left|right)/ : /pan-(y|up|down)/).test(v);
      let x = false, y = false;
      for (; n; n = up(n)) {
        if (n.nodeType !== 1) continue;
        const c = W.getComputedStyle(n), v = c.touchAction || 'auto';
        x ||= stops(v, true); y ||= stops(v, false);
        if (any ? x && y : side ? x : y) return true;
        if ((/auto|scroll/.test(c.overflowY) && n.scrollHeight > n.clientHeight + 1) || (/auto|scroll/.test(c.overflowX) && n.scrollWidth > n.clientWidth + 1)) return false;
      }
      return false;
    }

    // 끌려 다니는 상자를 손가락에 붙인다. 서버가 옮긴 자리만 따라가면 오가는 시간만큼 손가락에 뒤처진다.
    // 서버가 손가락을 그대로 따라 옮기는 것(알린 만큼 정확히 움직임)을 보고 나서만, 그리고 그 방향으로만 붙인다. 게이지나 막힌 자리에는 안 붙는다
    const firm = new WeakSet(); // 전에 손가락을 그대로 따라온 상자. 다음부터는 기다리지 않고 붙인다
    function stick(n) {
      if (n?.nodeType !== 1) n = n?.parentElement;
      let el = null;
      for (let c = n; c?.nodeType === 1; c = up(c)) { const p = document.defaultView.getComputedStyle(c).position; if (p === 'fixed') { el = c; break; } if (p === 'absolute') el ||= c; }
      if (!el?.animate || !CSS.supports('translate', '1px')) return null;
      const at = () => { const r = el.getBoundingClientRect(); return { x: r.left - T.x, y: r.top - T.y }; };
      const T = { x: 0, y: 0 }, from = at(), told = [], on = { x: firm.has(el), y: firm.has(el) };
      let was = from, want = { x: 0, y: 0 }, A = null, late = 0;
      const paint = () => {
        const b = at(), t = { x: on.x ? from.x + want.x - b.x : 0, y: on.y ? from.y + want.y - b.y : 0 };
        if (Math.abs(t.x - T.x) < 0.5 && Math.abs(t.y - T.y) < 0.5) return;
        const k = { translate: `${t.x}px ${t.y}px` };
        if (A) A.effect.setKeyframes([k, k]); else { A = el.animate([k, k], { duration: 1, fill: 'both' }); A.pause(); }
        T.x = t.x; T.y = t.y;
      };
      // 서버가 상자를 옮겼다. 우리가 알린 자리 가운데 하나와 같으면 손가락을 따르는 것이다
      const glue = drag.glue = () => {
        if (!el.isConnected) return off();
        // 앱이 옮길 때마다 미끄러지게 해 둔 상자는, 미끄러지기 전의 자리를 재면 그만큼 두 번 움직인다. 다 간 자리로 놓고 잰다
        for (const a of el.getAnimations()) if (/^(transform|translate|left|top|right|bottom)$/.test(a.transitionProperty)) a.finish();
        const b = at();
        if (Math.abs(b.x - was.x) < 0.5 && Math.abs(b.y - was.y) < 0.5) return;
        was = b;
        for (const k of ['x', 'y']) {
          const d = b[k] - from[k], s = told.filter((p) => Math.abs(p[k] - d) < 2);
          if (s.some((p) => Math.abs(p[k]) >= 6)) { on[k] = true; firm.add(el); } else if (!s.length) on[k] = false;
        }
        paint();
        if (late && Math.hypot(T.x, T.y) < 2) off();
      };
      function off() {
        clearTimeout(late);
        if (drag.glue === glue) drag.glue = null;
        if (!A) return;
        const a = A, k = { translate: `${T.x}px ${T.y}px` };
        A = null;
        // 서버의 자리가 손을 뗀 자리와 다르면(가장자리에 막힘 등) 그리로 미끄러진다
        if (el.isConnected && Math.hypot(T.x, T.y) > 2) el.animate([k, { translate: '0px 0px' }], { duration: 160, easing: 'cubic-bezier(.2,.8,.3,1)' });
        T.x = T.y = 0;
        a.cancel();
      }
      return {
        sent: (p) => { told.push({ x: p.dx, y: p.dy }); if (told.length > 40) told.shift(); },
        to: (x, y) => { want = { x, y }; paint(); },
        drop: () => { late = setTimeout(off, 300); glue(); if (Math.hypot(T.x, T.y) < 2) off(); },
      };
    }

    function wire() {
      document.addEventListener('click', (e) => {
        if (own(e)) return; // 미러 안내 화면(파일 선택·받기)은 폰에서 그대로 동작
        if (drag.suppress) { e.preventDefault(); e.stopPropagation(); return; }
        // 링크 이동·체크 토글은 서버가 하고 결과만 받는다. 단 입력칸은 기본 동작(포커스·커서 이동)을 막지 않는다:
        // iOS WebKit은 click 단계에서 포커스를 옮기는데, 막으면 키보드가 열린 채 다른 칸을 눌러도
        // 이전 칸에 포커스가 남아 글자가 엉뚱한 칸에 들어간다(직접 focus()를 불러도 iOS가 되돌림).
        let n = deep(e);
        if (editable(n)) { if (active(document) !== n) n.focus(); }
        else e.preventDefault();
        while (n && !idOf.has(n) && !n._g) n = up(n);
        if (!n) return;
        // 누른 위치를 요소 안 비율로 보낸다(서버 화면에서 같은 자리를 누르도록).
        const ev = { f: key, type: 'click', i: idOf.get(n) || n };
        const r = n.getBoundingClientRect?.();
        if (r && r.width > 0 && r.height > 0 && (e.clientX || e.clientY)) {
          ev.fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
          ev.fy = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
        }
        ev.c = act(named(n), !!(n.nodeType === 1 ? n : n.parentElement)?.closest('[data-chat-index]') || inside(n));
        post('event', ev);
      }, true);
      inner.push(['submit', (e) => e.preventDefault()], ['change', (e) => { if (e.target.shadowRoot) return; sendVal(e.target, 'change'); }]);

      const sendEdit = (t) => {
        const h = editHost(t);
        const i = h && idOf.get(h);
        if (i) post('event', { f: key, type: 'edit', i, v: h.textContent });
        return !!h;
      };
      document.addEventListener('compositionstart', () => { composing = true; }, true);
      document.addEventListener('compositionend', (e) => { composing = false; if (!sendEdit(deep(e))) sendVal(deep(e)); }, true);
      document.addEventListener('input', (e) => {
        if (composing || e.isComposing) return;
        const t = deep(e);
        if (br && br.n === t && br.now === undefined) {
          // Enter 키로 생긴 줄바꿈은 서버도 같은 자리에서 스스로 하므로 보내지 않는다(보내면 '보내기'로 비운 칸이 다시 찬다)
          br.now = t.value;
          remember(t, br.now);
          return;
        }
        if (!sendEdit(t)) sendVal(t);
      }, true);
      // 편집을 마치면 그동안 미뤄 둔 서버 화면을 다시 받는다.
      document.addEventListener('focusout', (e) => {
        if (editHost(deep(e)) && staleEdit) { staleEdit = false; post('resnap', { f: key }); }
      }, true);

      // 우클릭(contextmenu)·길게 누르기 → 서버 우클릭
      const ctxEvent = (t, x, y) => {
        const n = mine(t);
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
        const n = mine(t);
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
        if (e.pointerType !== 'mouse' || e.buttons || drag.on || own(e)) return;
        hoverLast = { t: deep(e), x: e.clientX, y: e.clientY };
        if (performance.now() - hoverAt >= 80) sendHover();
        else if (!hoverTail) hoverTail = setTimeout(sendHover, 80);
      }, true);
      let lastLong = -Infinity;
      document.addEventListener('contextmenu', (e) => {
        if (own(e)) return;
        e.preventDefault();
        if (performance.now() - lastLong < 1500) return; // 길게 누르기로 이미 보냄
        ctxEvent(deep(e), e.clientX, e.clientY);
      }, true);
      let lp = null;
      document.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' || own(e)) return;
        const t = deep(e);
        const x = e.clientX;
        const y = e.clientY;
        clearTimeout(lp);
        if (grips(t)) return; // 앱이 손짓을 직접 다루는 곳은 손가락을 그대로 넘긴다(아래)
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

      document.addEventListener('keydown', (e) => {
        if (e.isComposing || composing || own(e)) return;
        const t = deep(e);
        const at = typeof t.selectionStart === 'number' ? { s: t.selectionStart, e: t.selectionEnd } : {};
        const mods = { shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey }, combo = e.ctrlKey || e.metaKey || e.altKey;
        if (!FWD.has(e.key) || combo) {
          // 단축키. 칸에 글을 치는 중이면 Ctrl·⌘·Alt와 함께 누른 것만, 아니면 글쇠 하나짜리(스페이스로 입력줄 가기 등)도 보낸다
          if (!(FWD.has(e.key) || e.key.length === 1 || /^(Delete|Backspace|Home|End|PageUp|PageDown|F\d+)$/.test(e.key)) || e.getModifierState('AltGraph') || (!combo && (editable(t) || t.closest?.('button,a,summary,label,input,[role=button],[tabindex]')))) return;
          const h = Keys.name(e);
          if (Keys.own(e, h)) return;
          if (Keys.takes(h) || /^(Enter|Tab|Escape)$/.test(e.key)) e.preventDefault();
          if (e.repeat) return;
          if (combo && 'value' in t) sendVal(t);
          post('event', { f: key, type: 'hot', h, i: idOf.get(t) || 0, key: Keys.letter(e), code: e.code, mac: Keys.mac, ...mods, ...at });
          return;
        }
        br = null;
        if (e.key === 'Tab' || e.key === 'Escape') e.preventDefault(); // 대화 상자를 닫는 것도 서버가 정한다
        else if (e.key === 'Enter') {
          const breaks = t.tagName === 'TEXTAREA' && !e.ctrlKey && !e.altKey && !e.metaKey && !enterTaken.get(t)?.[e.shiftKey];
          if (breaks) br = { n: t, was: t.value, ...at };
          else e.preventDefault();
        }
        if ('value' in t) { sendVal(t); posted.delete(t); }
        post('event', { f: key, type: 'key', i: idOf.get(t) || 0, key: e.key, ...mods, ...at });
      }, true);

      // 드래그: 마우스는 바로, 터치는 꾹 누른(300ms) 뒤 움직이면 드래그. 짧게 밀면 그냥 스크롤.
      // 앱이 손짓을 직접 다루겠다고 한 곳(touch-action. 떠 있는 단추, 게이지, 끌어 내리는 창)은 기다리지 않고 손가락을 그대로 넘긴다.
      // 그런 끌기는 처음 누른 자리에서 움직인 만큼(dx, dy)만 알린다. 손가락 밑의 요소로 자리를 정하면, 따라오는 단추가
      // 손가락 밑에 있을 때 폰과 서버의 단추 자리가 다른 만큼 어긋난다
      let start = null;
      let last = 0;
      let lastPt = null;
      let tail = null;
      const spotAt = (x, y) => {
        const n = mine(hitAt(document, x, y));
        const r = n?.getBoundingClientRect?.();
        if (!r || !(r.width > 0 && r.height > 0)) return { x, y };
        return { x, y, i: idOf.get(n), fx: (x - r.left) / r.width, fy: (y - r.top) / r.height };
      };
      const placeOf = (p) => (start.free ? { dx: Math.round(p.x - start.x), dy: Math.round(p.y - start.y) } : spotAt(p.x, p.y));
      const sendMove = () => {
        tail = null;
        if (!lastPt || !drag.on) return;
        last = performance.now();
        const p = placeOf(lastPt);
        start.stick?.sent(p);
        post('event', { f: key, type: 'drag', phase: 'move', ...p });
      };
      const begin = (free) => {
        drag.on = true;
        start.free = free;
        start.stick = free ? stick(start.n) : null;
        clearTimeout(start.hold);
        post('event', { f: key, type: 'drag', phase: 'start', ...(free ? { free: 1, touch: start.mouse ? 0 : 1 } : {}), ...spotAt(start.x, start.y) });
      };
      document.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || own(e) || drag.on || !e.isPrimary) return;
        const s = (start = { x: e.clientX, y: e.clientY, t: performance.now(), mouse: e.pointerType === 'mouse', n: deep(e) });
        lastPt = null;
        if (!s.mouse && grips(s.n)) s.hold = setTimeout(() => { if (start === s && !drag.on) begin(true); }, 250); // 누른 채 가만히 있는 것도 앱이 안다
      }, true);
      document.addEventListener('pointermove', (e) => {
        if (!start || !e.isPrimary) return;
        const pt = { x: e.clientX, y: e.clientY }, dx = pt.x - start.x, dy = pt.y - start.y;
        if (!drag.on) {
          if (Math.hypot(dx, dy) < 5) return;
          const free = grips(start.n, dx, dy);
          if (!free && Math.hypot(dx, dy) < 8) return;
          if (!start.mouse && !free && performance.now() - start.t < 300) { start = null; return; }
          if (drag.suppress && !free) { start = null; return; } // 길게 누르기 메뉴가 이미 열림
          begin(free);
        }
        lastPt = pt;
        start.stick?.to(dx, dy);
        if (performance.now() - last >= 40) sendMove();
        else if (!tail) tail = setTimeout(sendMove, 40);
      }, true);
      const end = (e) => {
        if (!e.isPrimary) return;
        clearTimeout(start?.hold);
        if (drag.on) {
          clearTimeout(tail);
          tail = null;
          sendMove();
          const p = lastPt ? placeOf(lastPt) : start.free ? { dx: 0, dy: 0 } : spotAt(e.clientX, e.clientY);
          const s = start.stick, sent = post('event', { f: key, type: 'drag', phase: 'end', ...p });
          if (s) sent.then(() => s.drop());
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
      inner.push(['scroll', (e) => {
        const t = e.target === document ? document.scrollingElement : e.target;
        const i = t && idOf.get(t);
        if (!i || timers.has(t) || gliding.has(t)) return;
        timers.set(t, setTimeout(() => {
          timers.delete(t);
          // 손으로 민 것(과 그 미끄러짐)만 보낸다. 화면이 새로 짜이며 저절로 밀린 것까지 보내면 서버를 엉뚱한 데로 옮긴다.
          // 민 뒤에 무엇을 눌렀으면 미끄러짐도 멈췄고, 같은 상자가 다른 채팅이 되었을 수도 있다
          const now = performance.now(), was = touched.get(t) || -1e4;
          if (gliding.has(t) || !((hand > pressed && now - hand < 3000 && under && holds(t, under)) || (was > pressed && now - was < 300))) return;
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
      }]);
      for (const [k, f] of inner) document.addEventListener(k, f, true);
      document.addEventListener('load', (e) => { if (e.target.localName === 'link') eye(); }, true); // 모양 파일이 늦게 왔다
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

    const doc = { key, document, nodes, idOf, run, wire, act, named, book };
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
    UI.ensure();
  }
  const told = (ops) => { try { hooks.after?.(ops); } catch (e) { console.warn('[parlor]', e); } };

  const top = Doc('top', document);
  docs.set('top', top);
  Memo.load((k, l) => { if (!top.book.has(k)) top.book.set(k, l); });
  top.wire();
  window.Parlor = { hooks, post, UI, node: (i) => top.nodes.get(i), drawn: 0, missed: 0, log: [], book: top.book,
    tap: (n) => { const i = top.idOf.get(n); if (i) post('event', { f: 'top', type: 'click', i, c: top.act(top.named(n)) }); return !!i; },
    dismiss: () => post('event', { f: 'top', type: 'dismiss', c: top.act('#dismiss') }), resnap: () => post('resnap', { f: 'top' }) };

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
    if (lost || (flying && !doze)) at = 0;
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
      if (msg && Array.isArray(msg.ops)) Texts.then(msg.x, () => { if (e !== es) return; if (msg.n) at = msg.n; heard(); onMessage(msg); });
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
  let asking = false, heard = () => {};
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
  // 보지 않는 화면이 연결을 잡고 있으면 서버가 리스를 쉬게 하지 못한다. 다른 주소로 가거나(뒤로 가기용으로 남는다),
  // 숨긴 채 5분 동안 바뀐 것도 없으면 끊고, 다시 보면 위에서처럼 바로 잇는다
  const leave = () => { if (gone || !es) return; es.close(); es = null; linked = false; clearTimeout(wait); clearTimeout(tell); tell = 0; };
  let quiet = Date.now();
  setInterval(() => { if (!document.hidden) quiet = Date.now(); else if (Date.now() - quiet > 300000) leave(); }, 10000);
  addEventListener('pagehide', leave);
  addEventListener('pageshow', (e) => { if (e.persisted) again(0); });
  heard = () => { quiet = Date.now(); };
  stale = check;
  connect();
})();
