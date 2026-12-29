// 화면들이 함께 쓰는 것: 스프링 움직임, 손가락 끌기, 대화 저장소, 글 나누기
{
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const live = new Map();
  let raf = 0; let last = 0;
  const rest = { x: 0, y: 0, z: 0, s: 1, sx: 1, sy: 1, r: 0, rx: 0, ry: 0, o: 1 };
  const put = (el, st) => {
    const g = (k) => st[k]?.v ?? rest[k];
    if (st.o) el.style.opacity = Math.max(0, Math.min(1, st.o.v));
    if (Object.keys(st).some((k) => k !== 'o')) {
      el.style.transform = `translate3d(${g('x').toFixed(2)}px,${g('y').toFixed(2)}px,${g('z').toFixed(1)}px)${st.rx || st.ry ? ` rotateX(${g('rx').toFixed(2)}deg) rotateY(${g('ry').toFixed(2)}deg)` : ''}${st.r ? ` rotate(${g('r').toFixed(2)}deg)` : ''}${st.s || st.sx || st.sy ? ` scale(${(g('s') * g('sx')).toFixed(4)},${(g('s') * g('sy')).toFixed(4)})` : ''}`;
    }
    st._f?.();
  };
  const tick = (t) => {
    const dt = Math.min(0.032, (t - last) / 1000 || 0.016); last = t;
    for (const [el, st] of live) {
      let busy = false;
      for (const k in st) {
        const p = st[k]; if (k[0] === '_' || !p.on) continue;
        if (p.wait > 0) { p.wait -= dt; busy = true; continue; }
        const w = (2 * Math.PI) / p.dur; const n = 6;
        for (let i = 0; i < n; i++) { const a = -w * w * (p.v - p.to) - 2 * p.damp * w * p.vel; p.vel += (a * dt) / n; p.v += (p.vel * dt) / n; }
        const eps = k === 'o' || k[0] === 's' ? 0.002 : 0.1;
        if (Math.abs(p.v - p.to) < eps && Math.abs(p.vel) < eps * 20) { p.v = p.to; p.vel = 0; p.on = false; } else busy = true;
      }
      put(el, st);
      if (!busy) { live.delete(el); st._done?.(); }
    }
    raf = live.size ? requestAnimationFrame(tick) : 0;
  };
  const state = new WeakMap();
  // to(요소, {x,y,s,r,ry,o…}, {dur 초, bounce 0~0.35, delay, vel 손을 뗄 때의 속도}) : 움직이는 중에 다시 불러도 지금 자리에서 이어진다
  const to = (el, props, { dur = 0.35, bounce = 0.15, delay = 0, vel = {} } = {}) => new Promise((ok) => {
    let st = state.get(el); if (!st) state.set(el, (st = {}));
    st._done?.(); st._done = ok;
    for (const k in props) {
      const p = (st[k] ??= { v: rest[k], vel: 0 });
      p.to = props[k]; p.dur = dur; p.damp = k === 'o' ? 1 : 1 - bounce; p.wait = delay; p.on = true;
      if (vel[k] != null) p.vel = vel[k];
      if (calm.matches) { p.v = p.to; p.vel = 0; p.on = false; }
    }
    if (calm.matches) { put(el, st); st._done = null; if ('o' in props || true) el.animate?.([{ opacity: 0.4 }, { opacity: el.style.opacity || 1 }], { duration: 160 }); return ok(); }
    live.set(el, st);
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); }
  });
  const set = (el, props) => { let st = state.get(el); if (!st) state.set(el, (st = {})); for (const k in props) st[k] = { v: props[k], vel: 0, to: props[k], on: false }; put(el, st); return el; };
  const at = (el, k) => state.get(el)?.[k]?.v ?? rest[k];
  const project = (v) => ((v / 1000) * 0.99) / 0.01; // 던졌을 때 멈출 자리
  const rubber = (over, dim) => (over * dim * 0.55) / (dim + 0.55 * Math.abs(over));

  // 끌기: 6px 넘게 움직인 방향이 맞을 때만 잡는다
  const drag = (el, { axis = 'xy', start, move, end, skip }) => {
    let p = null;
    el.addEventListener('pointerdown', (e) => { if (e.button || skip?.(e)) return; p = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, log: [[e.timeStamp, e.clientX, e.clientY]] }; });
    el.addEventListener('pointermove', (e) => {
      if (!p || e.pointerId !== p.id) return;
      const dx = e.clientX - p.x; const dy = e.clientY - p.y;
      if (!p.on) {
        if (Math.hypot(dx, dy) < 6) return;
        if (axis === 'y' && Math.abs(dx) > Math.abs(dy)) { p = null; return; }
        if (axis === 'x' && Math.abs(dy) > Math.abs(dx)) { p = null; return; }
        if (start?.(dx, dy, e) === false) { p = null; return; }
        p.on = true; p.x = e.clientX; p.y = e.clientY; el.setPointerCapture?.(p.id);
      }
      p.log.push([e.timeStamp, e.clientX, e.clientY]); if (p.log.length > 6) p.log.shift();
      move(e.clientX - p.x, e.clientY - p.y, e);
    });
    const up = (e) => {
      if (!p || e.pointerId !== p.id) return; const q = p; p = null; if (!q.on) return;
      const a = q.log[0]; const b = q.log.at(-1); const dt = Math.max(8, b[0] - a[0]) / 1000; const still = e.timeStamp - b[0] > 80;
      end(e.clientX - q.x, e.clientY - q.y, still ? 0 : (b[1] - a[1]) / dt, still ? 0 : (b[2] - a[2]) / dt);
      const no = (c) => { c.stopPropagation(); c.preventDefault(); }; el.addEventListener('click', no, true); setTimeout(() => el.removeEventListener('click', no, true), 60);
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  // 누르는 순간 눌리고, 떼면 통 튄다. 버튼마다 따로 붙이지 않고 한곳에서
  document.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    const s = +b.dataset.p || 0.94; b.style.transition = 'scale .09s ease-out'; b.style.scale = s;
    const off = () => { b.style.transition = calm.matches ? '' : 'scale .42s linear(0,.32 9%,.86 21%,1.1 33%,1.13 40%,1.03 57%,.985 70%,1)'; b.style.scale = ''; removeEventListener('pointerup', off, true); removeEventListener('pointercancel', off, true); };
    addEventListener('pointerup', off, true); addEventListener('pointercancel', off, true);
  });

  const esc = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  // 글을 묘사(n)와 대사(d)로 나눈다. 한 줄 안에 섞여 있어도 나뉜다
  const parts = (text) => text.split(/\n\n+/).flatMap((p) => p[0] === '[' && /^\[(그림|상태)\]/.test(p) ? [[p[1] === '그' ? 'i' : 's', p.slice(4)]] : p.split(/(\*[^*]*\*?)/).map((s) => s.trim()).filter(Boolean).map((s) => (s[0] === '*' ? ['n', s.replace(/\*/g, '')] : ['d', s])));
  const plain = (text) => text.replace(/\[그림\]|\[상태\].*/g, '').replace(/\*/g, '').replace(/\s+/g, ' ');
  const words = (s) => esc(s).replace(/\S+\s*/g, (w) => `<i class="w">${w}</i>`);

  // 대화 저장소: 두 견본이 같은 대화를 함께 본다
  const subs = new Set(); const tell = (type, chat, msg) => subs.forEach((f) => f(type, chat, msg));
  const chars = (id) => db.list.find((c) => c.chats.some((x) => x.id === id));
  const run = new Map();
  const stop = (chat) => { const r = run.get(chat.id); if (!r) return; clearTimeout(r.t); run.delete(chat.id); if (!r.msg.alts[r.msg.at]) r.msg.alts[r.msg.at] = '…'; tell('done', chat, r.msg); };
  const stream = (chat, msg) => {
    const c = chars(chat.id); chat.turn = (chat.turn ?? -1) + 1; const full = c.say[chat.turn % c.say.length]; const w = full.match(/\S+\s*/g); let i = 0;
    const r = { msg }; run.set(chat.id, r);
    const step = () => { if (i >= w.length) { run.delete(chat.id); return tell('done', chat, msg); } msg.alts[msg.at] += w[i++]; tell('grow', chat, msg); r.t = setTimeout(step, 55 + (/[.?!”]\s*$/.test(w[i - 1]) ? 170 : 0)); };
    r.t = setTimeout(step, 750);
  };
  const store = {
    on: (f) => subs.add(f), busy: (chat) => run.has(chat.id), stop,
    send(chat, text) { stop(chat); const u = { id: db.newId('m'), who: 'u', alts: [text], at: 0 }; chat.m.push(u); chat.n++; chat.when = '방금'; tell('add', chat, u); const a = { id: db.newId('m'), who: 'c', alts: [''], at: 0 }; chat.m.push(a); chat.n++; stream(chat, a); tell('add', chat, a); },
    again(chat) { const m = chat.m.at(-1); if (!m || m.who !== 'c') return; stop(chat); m.alts.push(''); m.at = m.alts.length - 1; stream(chat, m); tell('swap', chat, m); },
    // 응답 계속하기
    more(chat) { const m = chat.m.at(-1); if (!m || m.who !== 'c' || run.has(chat.id)) return; m.alts[m.at] += '\n\n'; stream(chat, m); tell('more', chat, m); },
    note(chat, m) { tell('note', chat, m); },
    // 저장해 둔 때로 불러오기
    restore(chat, m) { stop(chat); chat.m = m.map((x) => ({ ...x, alts: [...x.alts] })); chat.when = '방금'; tell('reset', chat, chat.m.at(-1)); },
    edit(chat, m, text) { m.alts[m.at] = text; tell('swap', chat, m); },
    pick(chat, m, d) { if (store.busy(chat)) return; const n = m.at + d; if (n < 0 || n >= m.alts.length) return; m.at = n; tell('swap', chat, m, d); },
    // 삭제, 분기점, 메시지 비활성화, Cut Messages for AI
    cut(chat, m) { stop(chat); chat.m = chat.m.filter((x) => x !== m); tell('drop', chat, m); },
    mark(chat, m, k) { m[k] = !m[k]; tell('mark', chat, m); },
    branch(c, chat, m) { const n = { id: db.newId('h'), t: chat.t + ' (분기)', when: '방금', m: chat.m.slice(0, chat.m.indexOf(m) + 1).map((x) => ({ ...x, id: db.newId('m'), alts: [...x.alts] })) }; n.n = n.m.length; c.chats.splice(c.chats.indexOf(chat) + 1, 0, n); tell('list', n); return n; },
    fresh(c) { const n = { id: db.newId('h'), t: 'New Chat ' + (c.chats.length + 1), n: 1, when: '방금', m: [{ id: db.newId('m'), who: 'c', alts: [c.chats.at(-1).m[0].alts[0]], at: 0 }] }; c.chats.unshift(n); tell('list', n); return n; },
    last: (chat) => (chat.m.length ? plain(chat.m.at(-1).alts[chat.m.at(-1).at]) || '…' : ''),
  };
  // 입력칸: 글이 늘면 최대 5줄까지 커지고, 답변 중에는 보내기가 멈춤으로 바뀐다
  const composer = (root, { get, sent, icon }) => {
    const ta = root.querySelector('textarea'); const b = root.querySelector('button.send');
    const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 132) + 'px'; root.classList.toggle('has', !!ta.value.trim()); };
    const paint = () => { const on = get() && store.busy(get()); if (root.classList.toggle('busy', !!on) !== b._on || !b.innerHTML) { b._on = !!on; b.replaceChildren(icon(on ? 'stop' : 'send')); b.setAttribute('aria-label', on ? '중지' : '전송'); } };
    const go = () => { const c = get(); const v = ta.value.trim(); if (store.busy(c) && !v) return stop(c); if (!v) return ta.focus(); ta.value = ''; fit(); store.send(c, v); sent?.(); };
    ta.addEventListener('input', fit); b.onclick = go;
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover:hover)').matches) { e.preventDefault(); go(); } });
    return { paint, reset() { ta.value = ''; fit(); paint(); }, put(v) { ta.value = v; fit(); ta.focus({ preventScroll: true }); } };
  };
  const toast = (phone, text) => { phone.querySelector('.toast')?.remove(); const t = h(`<div class="toast" role="status">${esc(text)}</div>`); phone.append(t); set(t, { y: -24, o: 0 }); to(t, { y: 0, o: 1 }, { dur: 0.3, bounce: 0.25 }); setTimeout(() => to(t, { y: -14, o: 0 }, { dur: 0.2, bounce: 0 }).then(() => t.remove()), 1600); };
  const copy = async (phone, text) => { try { await navigator.clipboard.writeText(text); toast(phone, '복사했어요'); } catch { toast(phone, '복사하지 못했어요. 글을 길게 눌러 골라 주세요'); } };
  const box = (el, phone) => { const a = el.getBoundingClientRect(); const b = phone.getBoundingClientRect(); return { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height }; };
  Object.assign(globalThis, { kit: { to, set, at, drag, project, rubber, esc, h, parts, plain, words, store, composer, toast, copy, box, calm } });
}
