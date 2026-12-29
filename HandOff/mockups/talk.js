// 세 리스 × 두 방식(글, 메신저). 버튼 자리와 고유 기능은 리스를 따르고, 글을 보여 주는 방식만 바뀐다
{
  const { to, set, at, drag, project, rubber, esc, h, parts, plain, words, store, icon, composer, toast, copy, box, calm } = kit;
  // tools: 메시지 단추가 이름 옆(head)인지 글 아래(under)인지 · menu: 입력칸 메뉴 자리 · binds: 채팅마다 따로 정하는 것
  const RISU = {
    ai: { name: 'RisuAI', tools: 'head', menu: 'right', binds: [] },
    pocket: { name: 'PocketRisu', tools: 'under', menu: 'left', binds: ['model', 'sub', 'prompt', 'persona', 'memory'], grid: true },
    bard: { name: 'RisuBard', tools: 'under', menu: 'left', binds: ['model', 'sub', 'persona', 'prompt'], grid: true, persona: true, turn: true, slots: true, wiki: true },
  };
  const LIST = { model: ['모델', ['긴 글 모델', '빠른 모델', '꼼꼼한 모델']], sub: ['보조 모델', ['빠른 모델', '꼼꼼한 모델', '긴 글 모델']], prompt: ['프롬프트', ['소설체', '짧은 대화체', '기본값']], persona: ['페르소나', ['여행자', '등대 손님', '견습 기사']], memory: ['장기기억', ['HypaMemory V3', '사용 안 함']] };
  const now = { r: 'ai', c: db.list[0], chat: db.list[0].chats[0] }; const eyes = new Set(); const tell = (why, by) => eyes.forEach((f) => f(why, by));
  const see = (c, chat, by) => { now.c = c; now.chat = chat; chat.fresh = 0; tell('chat', by); };
  const own = new Map(); // 채팅마다 갖는 것: 바인딩, 토글, 저장 칸, 위키, 이번 턴에 고친 문서
  const turnOf = (chat, m) => chat.m.slice(0, chat.m.indexOf(m) + 1).filter((x) => x.who === 'c').length;
  const turns = (chat) => chat.m.filter((x) => x.who === 'c').length;
  const snap = (chat, n = chat.m.length) => ({ t: chat.t, turn: chat.m.slice(0, n).filter((x) => x.who === 'c').length, when: '방금', m: chat.m.slice(0, n).map((x) => ({ ...x, alts: [...x.alts] })) });
  const my = (chat = now.chat) => {
    let o = own.get(chat.id); if (o) return o; const c = db.list.find((x) => x.chats.includes(chat)) ?? now.c;
    o = { stat: true, pic: true, quick: null, saves: [], notes: new Map() }; for (const k in LIST) o[k] = LIST[k][1][0];
    if (chat.m.length > 3) o.saves.push({ ...snap(chat, 1), when: '어제 오후 11:52' }, { ...snap(chat, 3), when: '오늘 오전 1:07' });
    o.wiki = c.id === 'seori' && chat === c.chats[0]
      ? [['인물', '서리', '북쪽 끝 등대를 혼자 지킨다. 이번이 세 번째 겨울이다.', '날짜 대신 들어온 배를 센다.', '손님에게 침대를 내주고 자신은 의자에서 자기로 했다.'], ['인물', '여행자', '폭풍 속에 배를 타고 등대에 왔다.', '서리와 차를 나눠 마셨다.'], ['장소', '등대 3층', '난로 하나, 침대 하나, 의자 둘.', '벽에는 배 이름이 적힌 쪽지와 짧은 선들이 있다.'], ['사건', '폭풍이 지나간 밤', '밤 11시 40분, 폭풍 때문에 사흘은 나갈 수 없다.', '서리가 벽의 마지막 선에 여행자의 이름을 붙이자고 했다.']]
      : [['인물', c.name, c.line + '.'], ['사건', chat.t, plain(chat.m.at(-1).alts[0]).slice(0, 60)]];
    o.wiki = o.wiki.map(([g, t, ...b]) => ({ g, t, b })); own.set(chat.id, o); return o;
  };
  const auto = { on: true, busy: null };
  // BardWiki: 답변이 끝나면 고친 문서를 적고, 이번 턴 기록을 메시지에 붙인다
  store.on((type, chat, m) => {
    if (type !== 'done' || now.r !== 'bard' || !auto.on || !m) return; auto.busy = chat.id; tell('wiki');
    setTimeout(() => {
      auto.busy = null; const o = my(chat); const k = m.id + ':' + m.at; const line = plain(m.alts[m.at]).split(/(?<=[.?!”])\s/)[0].slice(0, 70); if (!line || !chat.m.includes(m)) return tell('wiki');
      const ev = o.wiki.find((w) => w.g === '사건'); ev.b.push(line); o.notes.set(k, [['갱신', ev]]); store.note(chat, m); tell('wiki');
    }, 1300);
  });
  const ago = (w) => (w === '방금' ? -2 : /오[전후]/.test(w) ? -1 : w === '어제' ? 0 : 400 - (+w.match(/(\d+)일/)?.[1] || 0));
  const all = () => db.list.flatMap((c) => c.chats.map((x) => [c, x])).map((p, i) => [p, ago(p[1].when), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((x) => x[0]);
  const pic = (c, tag = 'div', more = '') => `<${tag} class="pic" ${more}><img src="${c.bg}" alt=""><img src="${c.fig}" alt=""></${tag}>`;
  const ro = (w) => { const k = (w.charCodeAt(w.length - 1) - 0xac00) % 28; return w + (k === 0 || k === 8 ? '로' : '으로'); };
  const sw = (k, on, t) => `<button class="sw" data-sw="${k}" role="switch" aria-checked="${on}"><span>${t}</span><i></i></button>`;
  let skies; const skyOf = (light) => (skies ??= {})[light] ?? (skies[light] = sky(!light));

  globalThis.Talk = (phone, mode) => {
    const view = { fs: 17, lead: 1, serif: mode === 'text', light: false, stand: false };
    phone.classList.add('talk', mode);
    phone.innerHTML = `<div class="pane"><div class="sky"></div><div class="stand"><img alt=""><img alt=""><img alt=""></div><div class="flow"><div class="in"></div></div>
        <header class="bar"><button class="ib open" data-p=".88" aria-label="캐릭터와 대화 목록">${icon.list}</button><div><b></b><span></span></div><button class="ib aa" data-p=".88" aria-label="글자와 바탕 바꾸기">${icon.type}</button>
          <form class="find"><input aria-label="이 대화에서 찾기" placeholder="이 대화에서 찾기" id="${mode}-find"><span></span><button type="button" class="ib" data-f="-1" data-p=".88" aria-label="앞의 결과">${icon.prev1}</button><button class="ib" data-f="1" data-p=".88" aria-label="다음 결과">${icon.next1}</button><button type="button" class="ib" data-f="0" data-p=".88" aria-label="찾기 닫기">${icon.x}</button></form></header>
        <div class="jump" role="group" aria-label="메시지 사이 옮겨 다니기"><button data-j="top" data-p=".86" aria-label="맨 위">${icon.top}</button><button data-j="prev" data-p=".86" aria-label="앞 메시지">${icon.prev1}</button><button data-j="next" data-p=".86" aria-label="다음 메시지">${icon.next1}</button><button data-j="end" data-p=".86" aria-label="맨 아래">${icon.end}</button></div>
        <div class="cover"></div><div class="menu" role="menu"></div>
        <div class="dock"><div class="quick"><button data-q="save" data-p=".86" aria-label="저장하기">${icon.save}</button><button data-q="load" data-p=".86" aria-label="불러오기">${icon.load}</button><u></u><button data-q="qsave" data-p=".86" aria-label="퀵세이브">${icon.save}${icon.bolt}</button><button data-q="qload" data-p=".86" aria-label="퀵로드">${icon.load}${icon.bolt}</button><button data-q="find" data-p=".86" aria-label="찾기">${icon.find}</button><u></u><button data-q="turn" class="t" data-p=".9"></button><span class="wk"><button data-q="wiki" data-p=".88" aria-label="BardWiki 열기">${icon.book}</button><button data-q="auto" role="switch" data-p=".94" aria-label="답변 뒤에 위키 자동 기록">자동<i></i></button></span></div>
          <div class="comp"><button class="ib burger" data-p=".86" aria-label="메뉴" aria-expanded="false">${icon.menu}</button><textarea rows="1" id="${mode}-in" aria-label="메시지"></textarea><button class="ib big-in" data-p=".86" aria-label="크게 쓰기" aria-pressed="false">${icon.wide}</button><button class="send" data-p=".84"></button></div></div></div>
      <div class="dim"></div>
      <aside class="side" aria-label="캐릭터와 대화"><div class="strip"></div><div class="panel"></div></aside>
      <section class="sheet"><div class="grip"><i></i></div><div class="sc"></div></section>
      <section class="zoom" aria-label="그림 크게 보기"><i></i><button class="big" aria-label="닫기"></button></section>`;
    const $ = (s) => phone.querySelector(s);
    const pane = $('.pane'); const flow = $('.flow'); const inn = $('.in'); const side = $('.side'); const dim = $('.dim'); const bar = $('.bar'); const menu = $('.menu'); const sheet = $('.sheet'); const sc = $('.sc'); const jump = $('.jump'); const compEl = $('.comp'); const quick = $('.quick'); const stand = $('.stand');
    const R = () => RISU[now.r]; let near = true; let tab = 0; let recent = false; let open = false; let up = false; let kind = '';
    const comp = composer(compEl, { get: () => now.chat, sent: () => { near = true; tall(false); } });
    const soft = () => (calm.matches ? 'auto' : 'smooth');

    // ── 메시지 ──
    const quote = (s) => (mode === 'msgr' ? s.replace(/^[“"]|[”"]$/g, '') : s);
    const piece = ([k, s]) => (k === 'i' ? pic(now.c, 'button', 'data-a="zoom" data-p=".98" aria-label="그림 크게 보기"') : k === 's' ? `<dl class="stat">${s.split('|').map((x) => x.split('=')).map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b ?? '')}</dd></div>`).join('')}</dl>` : `<p class="${k}">${esc(quote(s))}</p>`);
    const body = (m) => (m.alts[m.at].trim() ? parts(m.alts[m.at]).map(piece).join('') : `<p class="dots ${mode === 'msgr' ? 'd' : ''}" aria-label="답변 쓰는 중"><i></i><i></i><i></i></p>`);
    const last = (m) => m === now.chat.m.at(-1) && m.who === 'c';
    const tools = (m) => { const l = last(m); const b = (a, i, t, off) => `<button data-a="${a}" data-p=".84" aria-label="${t}" ${off ? 'disabled' : ''}>${i}</button>`; return `<span class="tl">${b('edit', icon.edit, '고치기')}${b('copy', icon.copy, '복사')}${l || m.alts.length > 1 ? b('prev', icon.back, '이전 답변', !m.at) + `<span>${m.at + 1}/${m.alts.length}</span>` + b('next', icon.next, m.at < m.alts.length - 1 ? '다음 답변' : '새 답변 받기', !l && m.at === m.alts.length - 1) : ''}${l ? b('again', icon.again, '다시 쓰게 하기') : ''}</span>`; };
    const foot = (m) => { const r = R(); const bot = m.who === 'c'; if (r.tools === 'head' && bot) return ''; return `<div class="foot">${bot ? `<small>${r.turn ? `턴 ${turnOf(now.chat, m)}` : icon.bot}<em>${esc(my().model)}</em></small>` : ''}${tools(m)}</div>`; };
    const note = (m) => { const n = R().wiki && my().notes.get(m.id + ':' + m.at); return n ? `<div class="note">${icon.book}<b>이번 턴에 고친 문서</b><button class="undo" data-a="undo" data-p=".95">되돌리기</button><hr>${n.map(([k, w]) => `<button data-a="doc" data-t="${esc(w.t)}" data-p=".95"><i>${k}</i>${esc(w.t)}</button>`).join('')}</div>` : ''; };
    const shown = (m) => last(m) && !store.busy(now.chat);
    const node = (m) => h(`<article class="m ${m.who} ${shown(m) ? 'open' : ''}" data-id="${m.id}">${m.who === 'c' ? `<div class="name"><button data-a="zoom" data-p=".9" aria-label="${esc(now.c.name)} 그림 크게 보기"><img src="${now.c.face}" alt=""></button>${R().turn ? `<u>턴 ${turnOf(now.chat, m)}</u>` : ''}<b>${esc(now.c.name)}</b>${R().tools === 'head' ? tools(m) : ''}</div>` : ''}<div class="body">${body(m)}</div>${note(m)}${shown(m) ? foot(m) : ''}</article>`);
    // 여러 줄로 접힌 말풍선은 글 폭에 딱 맞춘다
    const hug = (root) => { if (!phone.clientWidth) return; const sel = mode === 'msgr' ? '.d:not(.dots)' : now.r === 'ai' ? '.u .body' : ''; if (!sel) return; const list = root.matches?.('.u') && mode === 'text' ? root.querySelectorAll('.body') : root.querySelectorAll(sel); list.forEach((p) => { p.style.width = ''; if (p.querySelector('textarea')) return; const r = document.createRange(); r.selectNodeContents(p); const b = [...r.getClientRects()].filter((q) => q.width > 1); const k = p.getBoundingClientRect().width / (p.offsetWidth || 1); if (!b.length || !k || mode === 'text') return; p.style.width = Math.ceil((Math.max(...b.map((q) => q.right)) - Math.min(...b.map((q) => q.left))) / k + 33) + 'px'; }); };
    const down = (s) => flow.scrollTo({ top: flow.scrollHeight, behavior: s ? soft() : 'auto' });
    const paint = () => { inn.replaceChildren(...now.chat.m.map(node)); hug(inn); };
    const put = (el, m) => { const n = node(m); el.replaceWith(n); hug(n); return n; };
    const pop = (n, b = 0.25) => { set(n, { y: 18, s: mode === 'msgr' ? 0.8 : 1, o: 0 }); to(n, { y: 0, s: 1, o: 1 }, { dur: 0.36, bounce: b }); };
    const grow = (b, text) => { b.querySelector('.dots')?.remove(); parts(text).forEach(([k, s], i) => { let p = b.children[i]; const v = quote(s); if (!p) { p = h(k === 'n' || k === 'd' ? `<p class="${k}"></p>` : piece([k, s])); p._s = ''; b.append(p); if (mode === 'msgr' || k === 'i') pop(p); } if (k !== 'n' && k !== 'd') return; const had = p._s ?? p.textContent; if (v.length > had.length) { p.style.width = ''; p.insertAdjacentHTML('beforeend', words(v.slice(had.length))); } p._s = v; }); };
    const quiet = () => inn.querySelectorAll('.m').forEach((x) => { x.classList.remove('open'); x.querySelector('.foot')?.remove(); });
    store.on((type, x, m) => {
      if (x !== now.chat || !m) return; const el = inn.querySelector(`[data-id="${m.id}"]`);
      if (type === 'reset') { paint(); near = true; down(); set(inn, { y: -30, o: 0 }); to(inn, { y: 0, o: 1 }, { dur: 0.4, bounce: 0.2 }); count(); }
      if (type === 'add') { quiet(); const n = node(m); inn.append(n); hug(n); mode === 'msgr' ? [...n.querySelector('.body').children].forEach((p) => pop(p, 0.3)) : pop(n); if (near) down(true); face(true); count(); }
      if (type === 'more') { quiet(); if (near) down(true); }
      if (type === 'swap' && el) { const n = put(el, m); const b = n.querySelector('.body'); set(b, { x: 28, o: 0 }); to(b, { x: 0, o: 1 }, { dur: 0.34, bounce: 0.18 }); if (store.busy(x)) face(true); if (near) down(); }
      if (type === 'grow' && el) { grow(el.querySelector('.body'), m.alts[m.at]); if (near) down(); }
      if (type === 'done' && el) { const n = put(el, m); const f = n.querySelector('.foot,.tl'); if (f) pop(f); face(false); if (near) down(true); }
      if (type === 'note' && el) { const s = near; el.querySelector('.note')?.remove(); const n = h(note(m) || '<i></i>'); if (n.matches('.note')) { el.querySelector('.body').after(n); pop(n); } if (s) down(true); }
    });
    const edit = (el, m) => {
      const b = el.querySelector('.body'); el.classList.remove('open'); el.querySelector('.foot')?.remove(); b.style.width = ''; b.innerHTML = `<textarea class="ed" aria-label="메시지 고치기"></textarea><div class="ok"><button class="no" data-p=".94">취소</button><button class="yes" data-p=".94">저장</button></div>`; const t = b.firstChild; const fit = () => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };
      t.value = m.alts[m.at]; t.addEventListener('input', fit); fit(); t.focus({ preventScroll: true }); t.setSelectionRange(t.value.length, t.value.length); el.scrollIntoView({ block: 'nearest', behavior: soft() });
      b.querySelector('.no').onclick = () => put(el, m); b.querySelector('.yes').onclick = () => { if (!t.value.trim()) return toast(phone, '글을 써 주세요'); store.edit(now.chat, m, t.value.trim()); };
    };
    inn.addEventListener('click', (e) => {
      const el = e.target.closest('.m'); if (!el || e.target.closest('.ed,.ok')) return; const m = now.chat.m.find((x) => x.id === el.dataset.id); const b = e.target.closest('[data-a]');
      if (!b) { if (getSelection()?.toString() || store.busy(now.chat) || last(m) || el.querySelector('.ed')) return; const was = el.classList.contains('open'); inn.querySelectorAll('.m.open').forEach((x) => { if (x !== inn.lastElementChild) { x.classList.remove('open'); x.querySelector('.foot')?.remove(); } }); if (!was) { el.classList.add('open'); const f = foot(m); if (f) { const n = h(f); el.append(n); pop(n); } } return; }
      const a = b.dataset.a; if (a === 'zoom') return zoom(b); if (a === 'doc') return show('wiki', b.dataset.t); if (store.busy(now.chat)) return;
      if (a === 'undo') { const k = m.id + ':' + m.at; my().notes.get(k)?.forEach(([, w]) => w.b.pop()); my().notes.delete(k); store.note(now.chat, m); return toast(phone, '위키를 이번 턴 전으로 되돌렸어요'); }
      if (a === 'edit') edit(el, m); if (a === 'copy') copy(phone, plain(m.alts[m.at])); if (a === 'prev') store.pick(now.chat, m, -1);
      if (a === 'again' || (a === 'next' && m.at === m.alts.length - 1)) { near = true; store.again(now.chat); } else if (a === 'next') store.pick(now.chat, m, 1);
    });
    // RisuAI의 표정 그림: 답변을 쓰는 동안 눈을 뜬다
    const face = (on) => stand.classList.toggle('awake', on);

    // ── 글을 올리거나 내리는 동안 옮겨 다니는 단추가 나오고, 멈춰서 읽으면 비켜 준다 ──
    let jt = 0; let jOn = false; const showJump = (v) => { if (v === jOn) return; jOn = v; if (v && jump.style.visibility !== 'visible') { jump.style.visibility = 'visible'; set(jump, { x: 30, o: 0 }); } to(jump, { x: v ? 0 : 30, o: v ? 1 : 0 }, { dur: 0.3, bounce: v ? 0.25 : 0 }).then(() => { if (!jOn) jump.style.visibility = 'hidden'; }); };
    flow.addEventListener('scroll', () => { const rest = flow.scrollHeight - flow.scrollTop - flow.clientHeight; near = rest < 90; showJump(rest > 260); clearTimeout(jt); jt = setTimeout(() => showJump(false), 1800); }, { passive: true });
    const head = () => parseFloat(getComputedStyle(flow).scrollPaddingTop) || 72;
    const goto = (el) => { flow.scrollTo({ top: el.offsetTop + inn.offsetTop - head(), behavior: soft() }); el.animate?.([{ backgroundColor: 'transparent' }, { backgroundColor: 'color-mix(in oklab,var(--key) 26%,transparent)', offset: 0.3 }, { backgroundColor: 'transparent' }], { duration: 1100, delay: 200 }); };
    jump.addEventListener('click', (e) => { const j = e.target.closest('button')?.dataset.j; if (!j) return; if (j === 'top') return flow.scrollTo({ top: 0, behavior: soft() }); if (j === 'end') return down(true); const y = flow.scrollTop + head(); const l = [...inn.children].map((n) => n.offsetTop + inn.offsetTop); const t = j === 'prev' ? l.findLast((v) => v < y - 8) : l.find((v) => v > y + 8); if (t == null) return j === 'prev' ? flow.scrollTo({ top: 0, behavior: soft() }) : down(true); flow.scrollTo({ top: t - head(), behavior: soft() }); });

    // ── 옆 막대 ──
    const W = () => side.offsetWidth;
    const follow = (x) => { const t = Math.max(0, Math.min(1, 1 + x / W())); set(side, { x }); set(pane, { x: t * W() * 0.3 }); set(dim, { o: t * 0.55 }); };
    const drawer = (v, vx = 0) => {
      if (v && !open) { showMenu(false); document.activeElement?.blur?.(); if (side.style.visibility !== 'visible') { fill(); follow(-W()); side.style.visibility = 'visible'; } }
      open = v; dim.style.pointerEvents = v ? 'auto' : 'none'; const o = { dur: 0.36, bounce: v ? 0.14 : 0 };
      to(pane, { x: v ? W() * 0.3 : 0 }, o); to(dim, { o: v ? 0.55 : 0 }, o); return to(side, { x: v ? 0 : -W() }, { ...o, vel: { x: vx } }).then(() => { if (!open) side.style.visibility = 'hidden'; });
    };
    $('.open').addEventListener('click', () => drawer(true)); dim.addEventListener('click', () => (up ? hide() : drawer(false)));
    drag(pane, { axis: 'x', skip: (e) => e.target.closest('textarea,input') || up, start: (dx) => { if (dx < 0 || open) return false; showMenu(false); fill(); side.style.visibility = 'visible'; follow(-W()); }, move: (dx) => follow(dx > W() ? rubber(dx - W(), 200) : -W() + Math.max(0, dx)), end: (dx, dy, vx) => drawer(dx + project(vx) > W() * 0.45, vx) });
    let sx = 0; for (const el of [side, dim]) drag(el, { axis: 'x', skip: () => up, start: () => { sx = at(side, 'x'); return open; }, move: (dx) => { const x = sx + dx; follow(x > 0 ? rubber(x, 200) : x); }, end: (dx, dy, vx) => drawer(!(sx + dx + project(vx) < -W() * 0.45), vx) });

    const seg = (el, i, still) => { const n = el.querySelectorAll('button'); const p = el.querySelector('i'); p.style.width = 100 / n.length + '%'; n.forEach((b, k) => b.setAttribute('aria-pressed', k === i)); const x = (el.clientWidth / n.length) * i; still ? set(p, { x }) : to(p, { x }, { dur: 0.32, bounce: 0.22 }); };
    const strip = () => { const st = $('.strip'); const top = st.scrollTop; const r = R(); st.innerHTML = `<button class="rec ${recent ? 'on' : ''}" data-k="rec" data-p=".9" aria-label="최근 대화">${icon.list}</button>${r.grid ? `<button class="rec sub" data-k="grid" data-p=".9" aria-label="${r.wiki ? '저장소' : '캐릭터 관리'}">${icon.grid}</button>` : ''}${r.persona ? `<button class="who" data-k="persona" data-p=".9" aria-label="이 채팅의 페르소나 ${esc(my().persona)}">${icon.user}<em>${esc(my().persona)}</em></button>` : ''}<hr>` + db.list.map((c, i) => `<button data-i="${i}" data-p=".88" class="ch ${c === now.c && !recent ? 'on' : ''} ${c.chats.some((x) => x.fresh) ? 'new' : ''}" aria-label="${esc(c.name)}" aria-pressed="${c === now.c && !recent}"><img src="${c.face}" alt="" loading="lazy"></button>`).join(''); st.scrollTop = top; };
    const row = (c, x, r) => `<button class="${r ? 'r' : ''} ${x === now.chat ? 'on' : ''}" data-c="${c.id}" data-id="${x.id}" data-p=".975">${r ? `<img src="${c.face}" alt="" loading="lazy">` : ''}<b>${esc(r ? c.name : x.t)}</b><time>${x.when}</time><em>${esc(store.last(x))}</em></button>`;
    const binds = () => { const o = my(); const r = R(); return (r.binds.length ? `<h4>이 채팅에만 쓰는 설정</h4><div class="binds">${r.binds.map((k) => `<button data-b="${k}" data-p=".98"><span>${LIST[k][0]}</span><b>${esc(o[k])}</b>${icon.next}</button>`).join('')}</div>` : '') + `<h4>토글</h4><div class="binds">${sw('stat', o.stat, '상태창 보이기')}${sw('pic', o.pic, '글 속 그림 보이기')}</div>`; };
    const panel = (move) => {
      const p = $('.panel'); const c = now.c;
      if (recent) p.innerHTML = `<h3>최근 대화</h3><div class="rows">${all().map(([k, x]) => row(k, x, true)).join('')}</div>`;
      else { p.innerHTML = `<h3>${esc(c.name)}</h3><div class="seg"><i></i><button>챗</button><button>캐릭터</button></div>` + (tab ? `<div class="rows about">${pic(c, 'button', 'data-a="zoom" data-p=".98" aria-label="그림 크게 보기"')}<p>${esc(c.line)}</p></div>` : `<button class="fresh" data-p=".96">${icon.plus}새 채팅</button><div class="rows">${c.chats.map((x) => row(c, x)).join('')}${binds()}</div>`); seg(p.querySelector('.seg'), tab, true); }
      if (move) [...p.children].forEach((n) => { if (n.matches('.seg') && move === 'tab') return; set(n, { x: move === 'tab' ? (tab ? 24 : -24) : 0, y: move === 'tab' ? 0 : 14, o: 0 }); to(n, { x: 0, y: 0, o: 1 }, { dur: 0.32, bounce: 0.15 }); });
    };
    const fill = () => { strip(); panel(); };
    $('.strip').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; const k = b.dataset.k; if (k === 'grid') return show('vault'); if (k === 'persona') return show('pick', 'persona'); if (k === 'rec') { recent = true; strip(); return panel('new'); } const c = db.list[+b.dataset.i]; recent = false; if (c !== now.c) see(c, c.chats[0], phone); strip(); panel('new'); });
    const flip = (b) => { const k = b.dataset.sw; const o = my(); o[k] = !o[k]; tell('bind'); };
    $('.panel').addEventListener('click', (e) => {
      const z = e.target.closest('[data-a=zoom]'); if (z) return zoom(z); const s = e.target.closest('.seg button'); if (s) { const i = [...s.parentNode.querySelectorAll('button')].indexOf(s); if (i === tab) return; const was = tab; tab = i; panel('tab'); const g = $('.panel .seg'); seg(g, was, true); return seg(g, i); }
      const k = e.target.closest('[data-b]'); if (k) return show('pick', k.dataset.b); const t = e.target.closest('[data-sw]'); if (t) return flip(t);
      if (e.target.closest('.fresh')) { see(now.c, store.fresh(now.c), phone); return drawer(false); }
      const b = e.target.closest('[data-id]'); if (b) { const c = db.list.find((x) => x.id === b.dataset.c); see(c, c.chats.find((x) => x.id === b.dataset.id), phone); drawer(false); }
    });

    // ── 입력칸 메뉴, 크게 쓰기 ──
    const item = (m, i, t) => `<button role="menuitem" data-m="${m}">${i}${t}</button>`;
    let menuOn = false; const showMenu = (v) => { if (v === menuOn) return; menuOn = v; $('.burger').setAttribute('aria-expanded', v); $('.cover').style.visibility = v ? 'visible' : 'hidden'; if (v) { const l = now.chat.m.at(-1).who === 'c' && !store.busy(now.chat); menu.innerHTML = (l ? item('more', icon.more, '이어서 쓰게 하기') : '') + item('list', icon.list, '대화 목록') + (R().wiki ? item('wiki', icon.book, 'BardWiki') : '') + (now.r === 'ai' ? item('stand', icon.user, view.stand ? '캐릭터 그림 끄기' : '캐릭터 그림 켜기') : '') + item('look', icon.type, '글자와 바탕') + (l ? item('again', icon.again, '다시 쓰게 하기') : ''); if (menu.style.visibility !== 'visible') set(menu, { s: 0.4, y: 20, o: 0 }); menu.style.visibility = 'visible'; } to(menu, v ? { s: 1, y: 0, o: 1 } : { s: 0.6, y: 14, o: 0 }, { dur: v ? 0.32 : 0.2, bounce: v ? 0.25 : 0 }).then(() => { if (!menuOn) menu.style.visibility = 'hidden'; }); };
    $('.burger').addEventListener('click', () => showMenu(!menuOn)); $('.cover').addEventListener('click', () => showMenu(false));
    menu.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; showMenu(false); ({ more: () => { near = true; store.more(now.chat); }, again: () => { near = true; store.again(now.chat); }, list: () => drawer(true), look: () => show('look'), wiki: () => show('wiki'), stand: () => { view.stand = !view.stand; dress(); if (view.stand) { set(stand, { y: 60, o: 0 }); to(stand, { y: 0, o: 1 }, { dur: 0.5, bounce: 0.18 }); } } })[b.dataset.m](); });
    const tall = (v) => { compEl.classList.toggle('tall', v); const b = $('.big-in'); b.setAttribute('aria-pressed', v); b.innerHTML = v ? icon.next1 : icon.wide; b.setAttribute('aria-label', v ? '작게 쓰기' : '크게 쓰기'); };
    $('.big-in').addEventListener('click', () => { tall(!compEl.classList.contains('tall')); $('.comp textarea').focus({ preventScroll: true }); });

    // ── RisuBard: 저장, 찾기, 턴 이동, 위키 ──
    const count = () => { quick.querySelector('.t').textContent = 'T' + turns(now.chat); quick.querySelector('.t').setAttribute('aria-label', `턴 이동, 지금 ${turns(now.chat)}턴`); };
    const wikiLook = () => { const a = quick.querySelector('[data-q=auto]'); a.setAttribute('aria-checked', auto.on); quick.querySelector('.wk').classList.toggle('busy', auto.busy === now.chat.id); };
    quick.addEventListener('click', (e) => {
      const q = e.target.closest('button')?.dataset.q; if (!q) return; const o = my(); if (q === 'auto') { auto.on = !auto.on; tell('wiki'); return toast(phone, auto.on ? '답변이 끝나면 위키를 자동으로 적어요' : '위키 자동 기록을 껐어요'); } if (q === 'wiki') return show('wiki'); if (q === 'turn') return show('turns'); if (q === 'find') return find(true);
      if (store.busy(now.chat)) return toast(phone, '답변이 끝나면 할 수 있어요');
      if (q === 'save' || q === 'load') return show('slots', q); if (q === 'qsave') { o.quick = snap(now.chat); toast(phone, `턴 ${o.quick.turn}에서 빠르게 저장했어요`); }
      if (q === 'qload') { if (!o.quick) return toast(phone, '아직 빠르게 저장한 곳이 없어요'); store.restore(now.chat, o.quick.m); toast(phone, `턴 ${o.quick.turn}으로 돌아왔어요`); }
    });
    // 찾은 글자는 본문을 건드리지 않고 칠한다
    let hits = []; let hit = -1; const paintHits = () => { if (!globalThis.Highlight) return; CSS.highlights.set('hit-' + mode, new Highlight(...hits)); CSS.highlights.set('now-' + mode, new Highlight(...(hits[hit] ? [hits[hit]] : []))); };
    const seek = () => { const q = $('.find input').value.trim(); hits = []; if (q) { const w = document.createTreeWalker(inn, 4, (n) => (n.parentElement.closest('.body') ? 1 : 2)); for (let n = w.nextNode(); n; n = w.nextNode()) for (let i = n.data.indexOf(q); i >= 0; i = n.data.indexOf(q, i + q.length)) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + q.length); hits.push(r); } } hit = hits.length - 1; step(0); };
    const step = (d) => { if (hits.length) { hit = (hit + d + hits.length) % hits.length; const r = hits[hit].getBoundingClientRect(); const f = flow.getBoundingClientRect(); flow.scrollBy({ top: r.top - f.top - f.height * 0.4, behavior: soft() }); } $('.find span').textContent = $('.find input').value.trim() ? (hits.length ? `${hit + 1}/${hits.length}` : '없음') : ''; paintHits(); };
    const find = (v) => { bar.classList.toggle('seek', v); if (v) { const f = $('.find'); set(f, { x: 30, o: 0 }); to(f, { x: 0, o: 1 }, { dur: 0.3, bounce: 0.15 }); $('.find input').focus({ preventScroll: true }); seek(); } else { hits = []; hit = -1; paintHits(); } };
    $('.find input').addEventListener('input', seek); $('.find').addEventListener('submit', (e) => { e.preventDefault(); step(1); }); $('.find').addEventListener('click', (e) => { const b = e.target.closest('[type=button]'); if (b) b.dataset.f === '0' ? find(false) : step(+b.dataset.f); });

    // ── 아래에서 올라오는 창 하나로 다 보여 준다 ──
    const opt = (k, v, t) => `<div class="row"><span>${k}</span><div class="seg" data-v="${v}"><i></i>${t.map((x, i) => `<button data-o="${i}">${x}</button>`).join('')}</div></div>`;
    const doc = (w) => `<button class="up" data-w="" data-p=".95">${icon.back}문서 목록</button><h3>${esc(w.t)}</h3><ul class="doc">${w.b.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    const PAGE = {
      look: () => `<div class="row"><span>글자 크기</span><div class="step"><button data-s="-1" data-p=".9" aria-label="작게">가</button><b></b><button data-s="1" data-p=".9" aria-label="크게">가</button></div></div>${opt('줄 간격', 'lead', ['좁게', '보통', '넓게'])}${opt('글꼴', 'serif', ['고딕', '명조'])}${opt('바탕', 'light', ['어둡게', '밝게'])}${now.r === 'ai' ? opt('그림', 'stand', ['글만', '함께 보기']) : ''}`,
      pick: (k) => `<h3>${LIST[k][0]}</h3><p>이 채팅에만 적용돼요.</p><div class="opts">${LIST[k][1].map((v) => `<button data-pick="${k}" data-val="${esc(v)}" data-p=".98" aria-pressed="${my()[k] === v}">${esc(v)}${icon.check}</button>`).join('')}</div>`,
      slots: (q) => `<h3>${q === 'save' ? '저장하기' : '불러오기'}</h3>${q === 'save' ? `<button class="main" data-slot="new" data-p=".97">턴 ${turns(now.chat)}에서 저장하기</button>` : ''}<div class="slots">${my().saves.map((s, i) => `<button ${q === 'save' ? 'disabled' : ''} data-slot="${i}" data-p=".98"><b>${String(i + 1).padStart(2, '0')}</b><span><strong>${esc(s.t)} <i>턴 ${s.turn}</i></strong><small>${s.when}</small><em>${esc(plain(s.m.at(-1).alts[s.m.at(-1).at]))}</em></span>${q === 'save' ? '' : icon.load}</button>`).join('') || '<p>아직 저장한 곳이 없어요.</p>'}</div>`,
      turns: () => `<h3>턴 이동</h3><div class="opts two">${now.chat.m.filter((m) => m.who === 'c').map((m, i) => `<button data-turn="${m.id}" data-p=".98"><b>${i + 1}</b><em>${esc(plain(m.alts[m.at]) || '쓰는 중…')}</em></button>`).join('')}</div>`,
      wiki: (t) => { const w = my().wiki; const d = t && w.find((x) => x.t === t); if (d) return doc(d); const g = [...new Set(w.map((x) => x.g))]; return `<h3>BardWiki</h3>${sw('auto', auto.on, '답변이 끝나면 자동으로 적기')}${g.map((k) => `<h4>${k}</h4><div class="opts">${w.filter((x) => x.g === k).map((x) => `<button data-w="${esc(x.t)}" data-p=".98">${icon.doc}<span>${esc(x.t)}<em>${esc(x.b.at(-1))}</em></span></button>`).join('')}</div>`).join('')}`; },
      vault: () => `<h3>${R().wiki ? '저장소' : '캐릭터 관리'}</h3><input class="q" id="${mode}-vault" placeholder="이름이나 소개로 찾기" aria-label="캐릭터 찾기"><div class="vault">${grid('')}</div>`,
    };
    const grid = (q) => db.list.filter((c) => (c.name + c.line).includes(q)).map((c) => `<button data-char="${c.id}" data-p=".94"><img src="${c.face}" alt="" loading="lazy"><span>${esc(c.name)}</span></button>`).join('') || '<p>찾는 캐릭터가 없어요.</p>';
    const H = () => sheet.offsetHeight - 40; let arg;
    const show = (k, a) => { showMenu(false); kind = k; arg = a; sc.innerHTML = PAGE[k](a); sheet.className = 'sheet ' + k; sc.scrollTop = 0; if (sheet.style.visibility !== 'visible') { set(sheet, { y: H() + 40 }); sheet.style.visibility = 'visible'; } if (k === 'look') dress(true); up = true; dim.style.pointerEvents = 'auto'; dim.style.zIndex = 10; to(dim, { o: k === 'look' ? 0.12 : 0.55 }, { dur: 0.25 }); to(sheet, { y: 0 }, { dur: 0.38, bounce: 0.14 }); };
    const hide = (vy = 0) => { up = false; document.activeElement?.blur?.(); dim.style.pointerEvents = 'none'; to(dim, { o: open ? 0.55 : 0 }, { dur: 0.25 }); to(sheet, { y: H() + 40 }, { dur: 0.34, bounce: 0, vel: { y: vy } }).then(() => { if (!up) { sheet.style.visibility = 'hidden'; dim.style.zIndex = ''; dim.style.pointerEvents = open ? 'auto' : 'none'; } }); };
    $('.aa').addEventListener('click', () => show('look'));
    drag(sheet, { axis: 'y', skip: (e) => e.target.closest('input') || (e.target.closest('.sc') && sc.scrollTop > 0), start: (dx, dy, e) => !(e.target.closest('.sc') && dy < 0 && sc.scrollHeight > sc.clientHeight), move: (dx, dy) => set(sheet, { y: dy < 0 ? -rubber(-dy, 60) : dy }), end: (dx, dy, vx, vy) => (dy + project(vy) > H() * 0.4 ? hide(vy) : to(sheet, { y: 0 }, { dur: 0.36, bounce: 0.18, vel: { y: vy } })) });
    sc.addEventListener('input', (e) => { if (e.target.matches('.q')) sc.querySelector('.vault').innerHTML = grid(e.target.value.trim()); });
    sc.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
      if (d.s) { view.fs += +d.s; return dress(); } if (d.o) { const v = b.parentNode.dataset.v; view[v] = v === 'lead' ? +d.o : d.o === '1'; return dress(); }
      if (d.pick) { my()[d.pick] = d.val; tell('bind'); sc.querySelectorAll('[data-pick]').forEach((x) => x.setAttribute('aria-pressed', x === b)); return setTimeout(hide, 180); }
      if (d.slot) { const o = my(); if (d.slot === 'new') { o.saves.unshift(snap(now.chat)); show('slots', 'save'); const n = sc.querySelector('.slots button'); set(n, { y: -20, o: 0 }); to(n, { y: 0, o: 1 }, { dur: 0.4, bounce: 0.28 }); return toast(phone, '저장했어요'); } const s = o.saves[+d.slot]; hide(); store.restore(now.chat, s.m); return toast(phone, `턴 ${s.turn}으로 돌아왔어요`); }
      if (d.turn) { hide(); return goto(inn.querySelector(`[data-id="${d.turn}"]`)); }
      if (d.w != null) { sc.innerHTML = PAGE.wiki(d.w); sc.scrollTop = 0; const x = d.w ? 40 : -40; [...sc.children].forEach((n) => { set(n, { x, o: 0 }); to(n, { x: 0, o: 1 }, { dur: 0.32, bounce: 0.12 }); }); return; }
      if (d.sw === 'auto') { auto.on = !auto.on; b.setAttribute('aria-checked', auto.on); return tell('wiki'); }
      if (d.char) { const c = db.list.find((x) => x.id === d.char); recent = false; hide(); see(c, c.chats[0], phone); if (open) fill(); }
    });

    // ── 글자와 바탕: 바꾸는 즉시 뒤의 글에 보인다 ──
    const dress = (still) => {
      const keep = near; phone.style.setProperty('--fs', view.fs + 'px'); phone.style.setProperty('--lh', [1.55, 1.75, 2][view.lead]); phone.classList.toggle('serif', view.serif); phone.classList.toggle('light', view.light); const st = now.r === 'ai' && view.stand; phone.classList.toggle('standing', st); $('.sky').style.backgroundImage = now.r === 'ai' && !st ? `url(${skyOf(view.light)})` : '';
      if (kind === 'look' && up) { const b = sc.querySelector('.step b'); if (b) { b.textContent = view.fs; sc.querySelectorAll('.step button').forEach((x) => { x.disabled = view.fs + +x.dataset.s < 14 || view.fs + +x.dataset.s > 24; }); sc.querySelectorAll('.seg').forEach((s) => seg(s, +view[s.dataset.v], still)); } }
      hug(inn); if (keep) down();
    };

    // ── 그림: 누른 자리에서 커지고, 그 자리로 돌아간다 ──
    let from = null; const zoom = (el) => { const z = $('.zoom'); const b = z.querySelector('.big'); from = el; b.innerHTML = `<img src="${now.c.bg}" alt=""><img src="${now.c.fig}" alt="">`; z.style.visibility = 'visible'; set(b, { x: 0, y: 0, s: 1 }); const A = box(el, phone); const B = box(b, phone); set(b, { x: A.x + A.w / 2 - B.x - B.w / 2, y: A.y + A.h / 2 - B.y - B.h / 2, s: A.w / B.w }); el.style.opacity = 0; to(b, { x: 0, y: 0, s: 1 }, { dur: 0.42, bounce: 0.18 }); to(z.querySelector('i'), { o: 1 }, { dur: 0.3 }); b.focus({ preventScroll: true }); };
    const unzoom = () => { if (!from) return; const z = $('.zoom'); const b = z.querySelector('.big'); const f = from; from = null; const A = box(f, phone); const B = box(b, phone); const x0 = at(b, 'x'); const y1 = at(b, 'y'); const w = B.w / at(b, 's'); to(z.querySelector('i'), { o: 0 }, { dur: 0.25 }); to(b, { x: x0 + A.x + A.w / 2 - B.x - B.w / 2, y: y1 + A.y + A.h / 2 - B.y - B.h / 2, s: A.w / w }, { dur: 0.32, bounce: 0.05 }).then(() => { f.style.opacity = ''; if (!from) z.style.visibility = 'hidden'; }); };
    $('.zoom').addEventListener('click', unzoom); drag($('.zoom'), { move: (dx, dy) => { const k = 1 - Math.min(0.35, Math.hypot(dx, dy) / 900); set($('.big'), { x: dx, y: dy, s: k }); set($('.zoom>i'), { o: k * k }); }, end: (dx, dy, vx, vy) => (Math.hypot(dx + project(vx) * 0.4, dy + project(vy) * 0.4) > 110 ? unzoom() : (to($('.big'), { x: 0, y: 0, s: 1 }, { dur: 0.4, bounce: 0.28, vel: { x: vx, y: vy } }), to($('.zoom>i'), { o: 1 }, { dur: 0.2 }))) });
    phone.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; if (from) unzoom(); else if (menuOn) showMenu(false); else if (up) hide(); else if (bar.classList.contains('seek')) find(false); else if (open) drawer(false); });

    // ── 바깥에서 바뀐 것 받기 ──
    const say = () => { $('.comp textarea').placeholder = now.r === 'ai' ? '메시지 보내기' : `${ro(my().persona)} 메시지 보내기`; phone.classList.toggle('nostat', !my().stat); phone.classList.toggle('nopic', !my().pic); };
    const load = () => { $('.bar b').textContent = now.c.name; $('.bar span').textContent = now.chat.t; const i = stand.querySelectorAll('img'); i[0].src = now.c.bg; i[1].src = now.c.fig; i[2].src = now.c.fig2 ??= draw({ ...now.c, open: !now.c.open }).fig; face(false); near = true; paint(); down(); comp.reset(); showJump(false); say(); count(); wikiLook(); find(false); };
    eyes.add((why, by) => {
      if (why === 'chat') { load(); set(inn, { y: 28, o: 0 }); to(inn, { y: 0, o: 1 }, { dur: 0.4, bounce: 0.14 }); if (by !== phone && open) fill(); }
      if (why === 'risu') { const s = api.spot(); phone.dataset.r = now.r; if (up) hide(); showMenu(false); load(); dress(); if (open) { recent = false; fill(); } api.spot(s); for (const [n, y] of [[inn, 24], [$('.dock'), 50], [$('.sky'), -30]]) { set(n, { y, o: 0 }); to(n, { y: 0, o: 1 }, { dur: 0.42, bounce: 0.16 }); } }
      if (why === 'bind') { say(); if (open) { const t = $('.rows')?.scrollTop; strip(); if (!tab && !recent) { o2(); $('.rows').scrollTop = t; } } inn.querySelectorAll('.foot small em').forEach((x) => { x.textContent = my().model; }); if (near) down(); }
      if (why === 'wiki') { wikiLook(); if (up && kind === 'wiki' && !sc.querySelector('.up')) { const t = sc.scrollTop; sc.innerHTML = PAGE.wiki(); sc.scrollTop = t; } }
    });
    const o2 = () => { const o = my(); $('.panel').querySelectorAll('[data-b]').forEach((b) => { b.querySelector('b').textContent = o[b.dataset.b]; }); $('.panel').querySelectorAll('[data-sw]').forEach((b) => b.setAttribute('aria-checked', o[b.dataset.sw])); };
    phone.dataset.r = now.r;
    const api = {
      end: () => { hug(inn); down(); },
      // 읽던 자리: 화면 위쪽에 걸린 메시지와 그 안에서의 비율
      spot(s) { if (s) { if (s.near) return down(); const el = inn.querySelector(`[data-id="${s.id}"]`); if (el) { flow.scrollTop = el.offsetTop + inn.offsetTop + s.k * el.offsetHeight - 80; } return; } const y = flow.scrollTop + 80; const el = [...inn.children].find((n) => n.offsetTop + inn.offsetTop + n.offsetHeight > y) ?? inn.lastElementChild; return { near, id: el.dataset.id, k: (y - el.offsetTop - inn.offsetTop) / (el.offsetHeight || 1) }; },
    };
    load(); dress(true); new ResizeObserver(() => { if (!phone.clientWidth) return; const k = near; hug(inn); if (k) down(); }).observe(phone);
    return api;
  };
  globalThis.Talk.now = now; globalThis.Talk.pick = (r) => { now.r = r; tell('risu'); };
}
