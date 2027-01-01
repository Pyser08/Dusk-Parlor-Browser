// 새 화면: 미러가 그린 리스 화면에 부품 이름표(part, data-s)를 붙이고 우리 모양(view.css)을 입힌다.
// 리스의 요소를 옮기거나 새로 만들지 않으므로 리스에 있는 단추와 기능은 모두 그대로 작동한다.
// 자리(data-s) 사이의 껍데기는 wrap으로 표시해 배치에서 빼고(display:contents), 부품 하나를 통째로 다시 짤 수 있게 한다.
(() => {
  const P = window.Parlor;
  if (!P) return;
  const [BOTH, RISU, BARD] = '__VIEW_CSS__'; // 함께 쓰는 색, RisuAI·PocketRisu의 모양(view.css), RisuBard의 모양(bard.css)
  const html = document.documentElement;
  const q = (s, r = document) => r.querySelector(s);
  const qa = (s, r = document) => r.querySelectorAll(s);

  // ── 고른 것 저장(이 기기에만) ──
  const KEY = 'parlor-view';
  // ui: 'base' 리스 원래 화면, 'dusk' 우리 새 화면, 그 밖은 넣은 파일의 번호. 비어 있으면 리스에 맞춰 정한다
  // files: 넣은 UI 파일들 [{ id, name, bg, key }]. 모양은 크므로 파일마다 따로 둔다. trial: 써 보는 중이면 그 전에 쓰던 ui
  const BASE = { ui: '', files: [], trial: null, on: { talk: 1, side: 1, set: 1, home: 1 }, tone: 'dark', talk: 'text', font: 'read', size: 100 };
  let opt = { ...BASE };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(opt)); } catch {} };
  const looks = new Map(); // 파일 번호 → 모양
  const lookOf = (id) => { if (!looks.has(id)) { let c = ''; try { c = localStorage.getItem(KEY + ':' + id) || ''; } catch {} looks.set(id, c); } return looks.get(id); };
  const drop = (id) => { looks.delete(id); try { localStorage.removeItem(KEY + ':' + id); } catch {} };
  try {
    const { skin, ...o } = JSON.parse(localStorage.getItem(KEY) || '{}');
    opt = { ...BASE, ...o, on: { ...BASE.on, ...o.on } };
    if (skin?.css) { localStorage.setItem(KEY + ':old', skin.css); opt.files = [{ id: 'old', name: skin.name || 'UI' }]; opt.ui = 'old'; } // 하나만 넣을 수 있던 때의 파일
    if (!Object.values(opt.on).some(Boolean)) { opt.ui = 'base'; opt.on = { ...BASE.on }; }
    if (opt.trial != null) { opt.ui = opt.trial; opt.trial = null; } // 써 보다가 정하지 않고 껐으면 쓰던 것으로 돌아간다
    save();
  } catch {}

  // ── 모양 입히기 ──
  let sheet; let skinSheet;
  try {
    sheet = new CSSStyleSheet(); sheet.replaceSync(BOTH + RISU);
    skinSheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet, skinSheet];
  } catch { sheet = null; }
  const tags = sheet ? [] : [BOTH + RISU, ''].map((t) => { const s = document.createElement('style'); s.textContent = t; return s; });
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (opt.tone === 'auto' ? dark.matches : opt.tone !== 'light');
  dark.addEventListener?.('change', () => paint());

  // RisuBard는 화면 구조와 스킨이 따로 있으므로, 고르기 전에는 원래 화면 그대로 둔다
  let kind = '';
  const findKind = () => {
    if (/bard/i.test(document.title) || q('[data-skin-part=app-shell]')) return 'bard';
    if (/pocket/i.test(document.title)) return 'pocket';
    return q('#app main') ? 'ai' : '';
  };
  const ui = () => (opt.ui === 'base' || opt.ui === 'dusk' || opt.files.some((f) => f.id === opt.ui) ? opt.ui : kind === 'bard' ? 'base' : 'dusk');
  const any = () => !!kind && ui() !== 'base' && Object.values(opt.on).some(Boolean);

  // 하늘: 점으로 찍은 오로라. 한 번만 그려 그림으로 쓴다(움직이지 않음)
  const skies = {};
  const sky = (d) => (skies[d] ??= (() => {
    const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
    const W = 440; const H = 340; const S = 2; const n = 5;
    const cv = document.createElement('canvas'); cv.width = W * S; cv.height = H * S;
    const g = cv.getContext('2d'); g.scale(S, S);
    let r = 7; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
    const [top, low, glow, glow2] = d ? [[30, 38, 104], [74, 52, 138], [118, 236, 200], [185, 168, 255]] : [[112, 143, 240], [240, 196, 226], [255, 255, 255], [255, 214, 232]];
    for (let y = 0; y < H; y += n) for (let x = 0; x < W; x += n) {
      const v = y / H; let c = mix(top, low, Math.min(1, v * 1.5));
      for (const [k, f, col] of [[0.24, 1.1, glow], [0.42, 1.7, glow2]]) {
        const mid = H * (k + 0.09 * Math.sin(x * 0.011 * f + k * 9) + 0.035 * Math.sin(x * 0.034 * f));
        const e = (mid - y) / H; const s = e > 0 ? Math.exp(-e * 9) : Math.exp(e * 46);
        c = mix(c, col, s * (0.5 + 0.3 * Math.sin(x * 0.09 * f + k * 20)));
      }
      if (rnd() > 0.992 && v < 0.6) c = [255, 255, 255];
      const fade = Math.max(0, 1 - v * 1.02);
      if (rnd() > fade * 1.5) continue;
      g.fillStyle = `rgba(${c.map(Math.round)},${fade})`; g.beginPath(); g.arc(x + n / 2, y + n / 2, n * (0.2 + 0.36 * fade), 0, 7); g.fill();
    }
    return cv.toDataURL();
  })());

  // ── 이름표 ──
  const part = (el, v) => { if (el && el.getAttribute('part') !== v) el.setAttribute('part', v); return el; };
  const slot = (el, v) => { if (el && el.getAttribute('data-s') !== v) el.setAttribute('data-s', v); return el; };
  const btn = (r, icon) => q(icon.split(' ').map((i) => `.lucide-${i}`).join(','), r)?.closest('button,[role=button]');
  // 자리들과 부품 사이에 낀 껍데기
  const wrap = (root, slots) => {
    for (const s of slots) for (let e = s?.parentElement; e && e !== root; e = e.parentElement) if (!e.dataset.s) slot(e, 'wrap');
  };

  function message(m) {
    part(m, 'message');
    const text = q('.chattext', m);
    const edit = text ? null : q('textarea', m);
    const tool = q('.button-icon-edit, .button-icon-menu, .button-icon-remove', m)?.parentElement;
    const tools = tool && (tool.previousElementSibling || tool.parentElement.childElementCount > 1 ? tool.parentElement : tool);
    const model = q('.lucide-bot', m)?.closest('button')?.parentElement;
    const name = [...qa('span', m)].find((s) => !s.closest('.chattext, button') && s.childElementCount === 0 && s.textContent.trim() && !tools?.contains(s) && !model?.contains(s));
    const face = [...qa('.shadow-lg, .avatar, img', m)].find((e) => !e.closest('.chattext, button') || e.closest('button')?.childElementCount === 1 && !e.closest('.chattext'));
    const old = m._s || [];
    const now = [slot(text || edit, text ? 'text' : 'edit'), slot(tools, 'tools'), slot(model, 'model'), slot(name, 'name'), slot(face, 'face')];
    for (const e of old) if (e && !now.includes(e)) e.removeAttribute('data-s');
    m._s = now;
    wrap(m, now);
  }

  // RisuBard: 자리는 원래대로 두므로 껍데기(wrap)는 표시하지 않고, 모양을 줄 것에만 이름표를 붙인다
  function words(m) {
    part(m, 'message');
    const card = q('[data-skin-part=message-card]', m) || m, head = card.firstElementChild, foot = card.lastElementChild;
    const top = head !== foot && !q('.chattext, textarea', head);
    if (top) slot(head, 'head');
    if (head !== foot && !q('.chattext, textarea', foot)) slot(foot, 'foot');
    for (const t of qa('[data-chat-turn-reference]', m)) slot(t, 'turn');
    if (top) { slot(q('.shadow-lg', head), 'face'); slot([...qa('span', head)].findLast((e) => !e.hasAttribute('data-chat-turn-reference')), 'name'); }
    slot(q('.chattext', m), 'text');
    slot([...qa('textarea', m)].find((e) => !e.closest('.chattext')), 'edit');
    slot(q('.lucide-bot', foot)?.closest('button'), 'model');
    slot(q('.mobile-message-actions, .button-icon-menu', foot), 'tools');
  }
  const S = (n) => `[data-skin-part=${n}]`;
  function bard() {
    const on = opt.on;
    if (on.talk && part(q(S('chat-screen')), 'screen')) {
      const c = part(q(S('composer-field')), 'composer');
      part(q(S('composer')), 'dock');
      if (c) { slot(q('textarea', c), 'input'); slot(q('button[aria-label=menu], .lucide-menu', c)?.closest('button'), 'menu'); slot(btn(c, 'maximize-2 minimize-2'), 'expand'); slot([...c.querySelectorAll(':scope>button')].at(-1), 'send'); }
      for (const m of qa('.risu-chat[data-chat-index]')) words(m);
      part(q('[data-chat-scroll-navigator]'), 'jump');
    }
    if (on.side) {
      slot(q('[data-chat-pane]>button>.lucide-arrow-right')?.parentElement, 'open');
      part(q('[data-responsive-sidebar-host]'), 'side'); part(q(S('sidebar-rail')), 'rail'); part(q(S('sidebar-panel')), 'panel');
    }
    const set = on.set && part(q('.settings-workspace'), 'settings');
    if (set) { part(q('[data-settings-navigation]', set), 'list'); part(q('main', set), 'page'); }
    if (on.home && !set) part(q('[data-home-brand]')?.parentElement, 'home');
  }
  const say = (m) => (kind === 'bard' ? words(m) : message(m));

  function talk() {
    const screen = part(q('.default-chat-screen'), 'screen');
    if (!screen) return;
    const ta = [...qa('textarea', screen)].find((t) => !t.closest('[data-chat-index]') && t.closest('div')?.querySelector('svg'));
    const comp = part(ta?.parentElement, 'composer');
    if (comp) {
      slot(ta, 'input');
      for (const b of comp.children) {
        if (b === ta || b.localName === 'input') continue;
        if (q('.lucide-menu', b) && b.localName === 'button') slot(b, 'menu');
        else if (q('.lucide-maximize-2', b)) slot(b, 'expand');
        else if (b.matches('.button-icon-send') || (b.localName !== 'textarea' && b.getAttribute('role') !== 'menu' && !b.matches('.absolute, .risu-chat-menu') && q('svg, .loadmove, [class*=load]', b))) slot(b, 'send');
      }
      const dock = comp.parentElement === screen ? null : [...(function* up(e) { while (e && e !== screen) { yield e; e = e.parentElement; } })(comp.parentElement)].pop();
      part(dock, 'dock');
    }
    for (const m of qa('.risu-chat[data-chat-index]', screen)) message(m);
    part(btn(q('#app main'), 'chevrons-up')?.parentElement, 'jump');
  }

  function side() {
    const arrow = [...qa('#app main .lucide-arrow-right')].map((e) => e.closest('button')).find((b) => b?.matches('.absolute, .risu-aurora-tab'));
    slot(arrow, 'open');
    const rail = part(q('.rs-sidebar'), 'rail');
    const panel = part(q('.setting-area'), 'panel');
    if (!rail) return;
    const host = q('.risu-sidebar-overlay') || q('.risu-sidebar-slot')?.parentElement;
    if (host && host.localName !== 'main') part(host, 'side');
    slot(btn(rail, 'list'), 'list');
    slot(btn(rail, 'chevrons-left'), 'fold');
    slot(btn(rail, 'settings')?.parentElement, 'tools');
    for (const c of qa('[role=listitem]', rail)) {
      if (!c.childElementCount) { slot(c, 'gap'); continue; }
      slot(c, 'char');
      const pin = q(':scope > .absolute', c) || c.firstElementChild;
      const on = pin && !q('[data-char-id]', pin) && /(?:^|\s)(?:bg-(?:white|textcolor)|opacity-100)(?:\s|$)|h-\[20px\]/.test(pin.className);
      c.toggleAttribute('data-on', !!on);
      slot(pin && !q('[data-char-id]', pin) ? pin : null, 'pin');
    }
    const add = [...rail.children].at(-1)?.querySelector(':scope > div:last-child > button');
    slot(add, 'add');
    if (!panel) return;
    const tabs = [...qa('button', panel)].find((b) => b.textContent.trim() === '챗' || b.textContent.trim() === 'Chat')?.parentElement;
    if (tabs && tabs.childElementCount === 2) {
      slot(tabs, 'tabs');
      const lit = [...tabs.children].find((b) => !/text-textcolor2|text-gray/.test(b.className));
      for (const b of tabs.children) b.toggleAttribute('data-on', b === lit);
    }
    slot(btn(panel, 'folder-plus')?.parentElement, 'chatbar');
    const first = q('[data-risu-chat-idx]', panel);
    const fresh = first && [...qa('button', panel)].find((b) => !b.closest('[data-s=tabs]') && b.textContent.trim());
    slot(fresh && fresh.compareDocumentPosition(first) & 4 ? fresh : null, 'new');
    const icons = first ? null : btn(panel, 'smile')?.parentElement;
    slot(icons, 'icons');
    for (const r of qa('[data-risu-chat-idx]', panel)) {
      part(r, 'chat');
      r.toggleAttribute('data-on', /\bbg-selected\b/.test(r.className));
    }
  }

  function settings() {
    const c = q('.rs-setting-cont');
    if (!c) return;
    part(c, 'settings');
    part(q('.rs-setting-cont-3', c), 'list');
    const pg = part(q('.rs-setting-cont-4', c), 'page');
    slot(btn(c, 'circle-x'), 'close');
    if (pg) forms(pg);
  }

  // 설정과 캐릭터 화면 안의 칸들. 종류별로 한 가지 모양만 준다
  function forms(r) {
    for (const b of qa('button:not([data-s])', r)) {
      if (b.matches('[role=switch], [role=checkbox]')) { slot(b, 'switch'); continue; }
      const icon = q('svg, img', b); const text = b.textContent.trim();
      slot(b, icon && !text ? 'icon' : text ? 'button' : 'plain');
    }
    for (const t of qa('.risu-seg, [role=tablist], .segmented-control-container', r)) tabs(t);
  }
  function tabs(t) {
    if (t.childElementCount < 2) return;
    slot(t, 'tabs');
    for (const b of t.children) {
      if (b.localName !== 'button') { slot(b, 'mark'); continue; }
      slot(b, 'tab');
      b.toggleAttribute('data-on', b.getAttribute('aria-selected') === 'true' || b.getAttribute('aria-pressed') === 'true' || /(^|\s)(bg-darkbutton|bg-selected|segmented-btn-active)(\s|$)/.test(b.className));
    }
  }

  const VEIL = '[class*="bg-black/50"], [class*="bg-black/80"], [class*="bg-overlay/"]';
  function floats() {
    for (const m of qa('.risu-chat-menu, [role=menu]')) beside(part(m, 'menu'));
    const mm = q('body .fixed.z-50.flex-col > .button-icon-tts, body .fixed.z-50.flex-col > .button-icon-remove, body .fixed.z-50.flex-col > .button-icon-copy')?.parentElement;
    beside(part(mm, 'menu'));
    for (const v of qa(VEIL)) {
      const pos = v.classList;
      if (!(pos.contains('absolute') || pos.contains('fixed')) || !v.childElementCount || v.closest('[data-chat-index]')) continue;
      part(v, 'veil');
      const box = [...v.children].find((c) => c.localName !== 'button' || q('*', c));
      if (box && !box.getAttribute('part')) part(box, 'window');
      forms(v);
    }
  }

  function home() {
    if (q('.default-chat-screen, .rs-setting-cont')) return;
    const h = q('.risu-home') || q('#app main h2')?.closest('.overflow-y-auto, main > div');
    part(h, 'home');
  }

  const clear = () => { for (const e of qa('[part]')) e.removeAttribute('part'); for (const e of qa('[data-s]')) e.removeAttribute('data-s'); for (const m of qa('[data-chat-index]')) m._s = null; };

  function tag() {
    if (!any()) return;
    if (kind === 'bard') return bard();
    if (opt.on.talk) talk();
    if (opt.on.side) side();
    if (opt.on.set) settings();
    if (opt.on.home) home();
    floats();
  }

  // html에 붙인 표시는 리스가 화면을 통째로 다시 보내면 지워지므로 매번 확인한다
  function dress() {
    P.hooks.scaled = any();
    P.hooks.paged = kind === 'bard'; // 옛 말을 쪽으로 나눠 보는 리스
    for (const h of [host, P.UI.host]) h.toggleAttribute('data-light', any() && !isDark());
    const want = any() ? { 'data-view': kind, 'data-tone': opt.tone === 'risu' ? 'risu' : isDark() ? 'dark' : 'light', 'data-talk': opt.talk, 'data-font': opt.font, ...(/Android/.test(navigator.userAgent) ? { 'data-android': '' } : {}) } : {};
    for (const k of ['data-view', 'data-tone', 'data-talk', 'data-font', 'data-android']) want[k] == null ? html.removeAttribute(k) : html.getAttribute(k) !== want[k] && html.setAttribute(k, want[k]);
    bars();
    if (!any()) return;
    const set = (k, v) => { if (html.style.getPropertyValue(k) !== v) html.style.setProperty(k, v); };
    set('--zoom', String(opt.size / 100));
    set('--t-set', /[가-힣]/.test(q('.rs-setting-cont-3')?.textContent || '가') ? "'설정'" : "'Settings'");
    if (!html.style.getPropertyValue('--sky') || html._sky !== isDark()) { html._sky = isDark(); html.style.setProperty('--sky', `url(${sky(isDark())})`); }
    for (const t of tags) if (!t.isConnected) html.append(t);
    if (tags[1]) tags[1].textContent = skinCss();
  }
  // 앱 위아래 막대의 색을 화면에 맞춘다
  let barAt = '';
  function bars() {
    if (!window.ParlorApp) return;
    const [, r, g, b] = /(\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(any() ? html : q('#app main') || html).backgroundColor) || [0, 33, 34, 45];
    const c = '#' + [r, g, b].map((v) => (+v).toString(16).padStart(2, '0')).join('');
    if (c !== barAt) { barAt = c; window.ParlorApp.bars(c, (+r * 3 + +g * 6 + +b) / 10 > 140); }
  }
  const paint = () => { kind = findKind(); clear(); dress(); tag(); gear(); };

  // 메뉴는 누른 자리 옆에 뜬다. 서버가 정한 자리는 서버 화면 기준이라 쓰지 않는다.
  // html에 적으면 누를 때마다 화면 전체의 모양을 다시 계산하므로, 기억만 해 두고 메뉴가 떴을 때 메뉴에 적는다
  let press = null;
  addEventListener('pointerdown', (e) => {
    if (any()) press = { b: e.target.closest?.('button,[role=button]'), x: e.clientX, y: e.clientY, at: null };
    // 메뉴가 뜰 때는 누른 단추가 없어졌을 수 있어 자리를 미리 잰다
    if (press?.b) { const r = press.b.getBoundingClientRect(); press.at = [r.left + r.width / 2, r.top, r.bottom]; }
  }, true);
  let eye = null, eyed = null;
  const again = () => { if (press) { eye?.disconnect(); eyed = null; } else beside(q('[part=menu]')); };
  document.addEventListener('load', (e) => { if (!press && e.target.localName === 'link') again(); }, true);
  function beside(m) {
    if (!m) return;
    // 메뉴가 열린 채로 들어왔으면 누른 자리를 모른다. 메뉴 단추가 있는 입력줄의 오른쪽 끝 위에 둔다.
    // 막 들어왔을 때는 모양 파일이 덜 와서 입력줄이 엉뚱한 데 있을 수 있어, 모양이 오거나 크기가 바뀌면 다시 잰다
    const c = !press && q('[part=composer]'), r = c && c.getBoundingClientRect();
    if (c && c !== eyed) { eye?.disconnect(); eye = new ResizeObserver(again); eye.observe(eyed = c); }
    const p = press || (r?.height ? { x: r.right - 28, y: innerHeight, at: [r.right - 28, r.top, r.bottom] } : { x: innerWidth, y: innerHeight, at: null });
    const [x, top, bottom] = p.at || [p.x, p.y, p.y];
    for (const [k, v] of [['--tx', x], ['--ty', bottom], ['--tb', innerHeight - top]]) {
      const px = Math.round(v) + 'px';
      if (m.style.getPropertyValue(k) !== px) m.style.setProperty(k, px);
    }
    m.toggleAttribute('data-low', p.y > innerHeight * 0.5);
  }

  // 메뉴가 떠 있을 때 바깥을 누르면 메뉴만 닫는다. 뒤에 있던 단추가 같이 눌리지 않게 한다
  addEventListener('click', (e) => {
    const m = q('[part=menu]');
    if (!m || !e.target.closest || e.target.closest('[part=menu]') || !m.getBoundingClientRect().width) return;
    e.preventDefault(); e.stopImmediatePropagation();
    m.style.setProperty('display', 'none', 'important');
    P.dismiss();
    setTimeout(() => m.style.removeProperty('display'), 900); // 서버에서 안 닫혔으면 다시 보여 준다
  }, true);

  // ── UI 파일: 파일 하나로 부품의 색과 모양을 바꾼다(HandOff/SKIN.md). Dusk UI 위에 덧입힌다 ──
  // 바깥 주소는 불러오지 않는다. 파일이 누가 언제 앱을 쓰는지 알아낼 수 없게 한다
  const skinCss = () => String(ui() === 'base' || ui() === 'dusk' ? '' : lookOf(ui())).replace(/@import[^;]*;?/gi, '').replace(/url\(\s*(['"]?)(?!data:|#)[^)]*\)/gi, 'none');
  let suit = RISU;
  const wear = () => {
    // 리스바드의 모양은 리스바드가 붙여 둔 이름표(data-skin-part)에 바로 걸리는 것이 있어, 원래 화면을 쓸 때는 아예 뺀다
    const now = kind !== 'bard' ? RISU : any() ? BARD : '';
    if (now !== suit) { suit = now; if (sheet) sheet.replaceSync(BOTH + now); else tags[0].textContent = BOTH + now; }
    try { skinSheet?.replaceSync(any() ? skinCss() : ''); } catch {}
  };
  function readSkin(name, text) {
    let css = text; let title = name.replace(/\.[^.]+$/, '');
    if (/^\s*\{/.test(text)) {
      const j = JSON.parse(text);
      title = j.name || title;
      css = (j.vars ? `html[data-view]{${Object.entries(j.vars).map(([k, v]) => `${k}:${v}!important`).join(';')}}` : '') + (j.css || '');
    } else if (/<style/i.test(text)) {
      title = /<title>([^<]+)/i.exec(text)?.[1] || title;
      css = [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');
    } else title = /@name\s+([^\n*]+)/.exec(text)?.[1].trim() || title;
    if (!/\{[^}]*\}/.test(css)) throw new Error('모양이 들어 있지 않은 파일이에요');
    const pick = (k) => (new RegExp(`--${k}\\s*:\\s*(#[0-9a-f]{3,8}|(?:rgb|hsl|oklch)a?\\([^)]*\\))`, 'i').exec(css) || [])[1]; // 고르는 그림에 쓸 색
    return { name: String(title).slice(0, 60), css, bg: pick('bg'), key: pick('key') };
  }
  // 넣은 파일을 목록에 두고 바로 입혀 본다. 이름이 같으면 새것으로 바꾼다
  function add({ css, ...f }) {
    const same = opt.files.find((x) => x.name === f.name), id = same?.id || 'f' + Date.now().toString(36);
    try { localStorage.setItem(KEY + ':' + id, css); } catch { throw new Error('둘 자리가 모자라요. 안 쓰는 UI를 먼저 빼 주세요'); }
    looks.set(id, css);
    const files = same ? opt.files.map((x) => (x === same ? { ...f, id } : x)) : [...opt.files, { ...f, id }];
    const was = opt.trial ?? ui();
    api.set({ files, ui: id, trial: was === id ? null : was });
  }

  // ── UI 창 ──
  const host = document.createElement('div');
  host.id = '__parlor-view';
  const root = host.attachShadow({ mode: 'open' });
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483600!important;pointer-events:none!important;display:block!important';
  root.innerHTML = `<style>__SHEET_CSS__</style><button id="gear" hidden aria-label="UI 바꾸기"><svg viewBox="0 0 24 24"><path d="M4 7h9m5 0h2M4 17h2m5 0h9"/><circle cx="15.5" cy="7" r="2.5"/><circle cx="8.500" cy="17" r="2.500"/></svg><span>UI</span></button><div id="veil" hidden><section role="dialog" aria-label="UI"></section></div><div id="try" role="status" hidden><span></span><button data-try="0">되돌리기</button><button data-try="1">이대로 쓰기</button></div>`;
  const $ = (id) => root.getElementById(id);
  const box = root.querySelector('section');
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const put = () => { if (!host.isConnected) html.append(host); };
  const old = P.UI.owns; P.UI.owns = (t) => t === host || old(t);

  // 화면을 덮고 있는 플러그인 창
  const lid = () => { const f = document.elementFromPoint(innerWidth / 2, innerHeight / 2); if (f?.localName !== 'iframe') return null; const r = f.getBoundingClientRect(); return r.width > innerWidth * 0.8 && r.height > innerHeight * 0.8 ? f : null; };
  // 설정 화면에서만 오른쪽 위에 나온다. 닫기(X)가 있으면 그 왼쪽, 없으면(리스바드의 설정 목록) 맨 윗줄 오른쪽 끝
  function gear() {
    put();
    const c = q('.rs-setting-cont, .settings-workspace');
    const list = c && q('.rs-setting-cont-3, [data-settings-navigation]', c)?.getBoundingClientRect().width; // 설정 하나를 열어 목록이 안 보일 때는 감춘다
    const end = c && q('.lucide-circle-x, .lucide-x', c)?.closest('button')?.getBoundingClientRect();
    const x = end?.width ? end : c && q('[data-settings-navigation] [data-settings-close]', c)?.getBoundingClientRect();
    // 닫기 단추를 감춘 UI 파일을 써도 이 단추는 나와야 한다
    const lost = c && !x?.width && ui() !== 'base' && ui() !== 'dusk';
    const show = !!(x?.width || lost) && !!(list || lost && !q('.rs-setting-cont-4', c)) && $('veil').hidden && !lid();
    const g = $('gear');
    if (g.hidden === show) g.hidden = !show;
    if (!show) return;
    g.style.top = lost ? 'calc(10px + env(safe-area-inset-top,0px))' : Math.max(0, x.top + x.height / 2 - 22) + 'px';
    g.style.right = lost || x !== end ? '10px' : innerWidth - x.left + 8 + 'px';
  }

  const PART = [['talk', '채팅'], ['side', '옆 막대'], ['set', '설정'], ['home', '처음 화면']];
  const seg = (key, cur, list) => `<div class="seg" role="radiogroup">${list.map(([v, t]) => `<button role="radio" aria-checked="${v === cur}" data-set="${key}" data-v="${v}">${t}</button>`).join('')}</div>`;
  const call = async (path, body) => { const r = await fetch('/__parlor/' + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); if (!r.ok) throw new Error(r.status); return r.json(); };

  // 고르는 그림: 채팅 화면을 줄여 놓은 모양
  const color = (v, d) => (/^[#\w(),.%/ -]+$/.test(v || '') ? v : d);
  const card = (id, name, cls, f = {}) => `<button class="card" role="radio" aria-checked="${ui() === id}" data-ui="${esc(id)}"><span class="mini ${cls}"${cls === 'file' ? ` style="--b:${color(f.bg, '#21222d')};--k:${color(f.key, '#b9a8ff')}"` : ''}><i></i><i></i><i></i><i></i></span><span>${esc(name)}</span></button>`;
  function main() {
    const mine = opt.files.find((f) => f.id === ui());
    box.innerHTML = `<header><h2>UI</h2><button class="x" data-do="close" aria-label="닫기"><svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header>
      <div class="cards" role="radiogroup" aria-label="UI 고르기">${card('base', '기본', 'base')}${card('dusk', 'Dusk UI', 'dusk')}${opt.files.map((f) => card(f.id, f.name, 'file', f)).join('')}<label class="card add"><span class="mini"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></span><span>파일 넣기</span><input type="file" accept=".css,.json,.html,.txt,text/*,application/json"></label></div><p class="err" role="alert" hidden></p>
      ${mine ? `<div class="row"><span>${esc(mine.name)}</span><button class="pill" data-do="bare">빼기</button></div>` : ''}
      ${ui() === 'base' ? '' : `<h3>밝기</h3>${seg('tone', opt.tone, [['dark', '어둡게'], ['light', '밝게'], ['auto', '기기 설정'], ['risu', '리스 색']])}
      <h3>채팅</h3>${seg('talk', opt.talk, [['text', '글'], ['msgr', '메신저']])}
      <h3>글꼴</h3>${seg('font', opt.font, [['read', '바탕'], ['ui', '고딕'], ['risu', '리스 글꼴']])}
      <div class="row"><span>글자 크기</span><button class="step" data-size="-5" aria-label="작게">−</button><output>${opt.size}%</output><button class="step" data-size="5" aria-label="크게">+</button></div>
      <h3>화면마다 고르기</h3>${PART.map(([k, t]) => `<div class="row"><span>${t}</span>${seg('on.' + k, opt.on[k] ? '1' : '0', [['1', '새 화면'], ['0', '기본']])}</div>`).join('')}`}
      <h3>기기</h3><button class="line" data-do="pair">다른 기기 연결</button><button class="line" data-do="devices">연결된 기기</button>${window.ParlorApp ? '<button class="line" data-do="servers">서버 바꾸기</button>' : ''}
      <h3>서버</h3><div id="ver">${ver()}</div>`;
    if (!news) check();
  }
  // 서버의 새 버전. 서버가 한 시간마다 보고 아무도 안 쓸 때 스스로 바꾸고, 여기서는 바로 바꿀 수 있다
  let news = null, note = '', busy = false;
  const ver = () => {
    if (!news) return `<div class="row"><span>${note || '버전을 확인하는 중'}</span></div>`;
    const { now, next, can, auto, rest, min } = news;
    return `<div class="row"><span>${esc(now)}<small${note ? ' role="status"' : ''}>${note || (next ? `새 버전이 나왔어요 (${esc(next)})` : can ? '최신 버전이에요' : '이 서버는 스스로 업데이트하지 않아요')}</small></span>${can ? `<button class="pill${next ? ' go' : ''}" data-do="${next ? 'update' : 'check'}"${busy ? ' disabled' : ''}>${next ? '업데이트' : '새 버전 확인'}</button>` : ''}</div>
      ${can ? `<div class="row"><span>자동 업데이트<small>새 버전이 나오면 쓰지 않을 때 바꿔요</small></span>${seg('auto', auto ? '1' : '0', [['1', '켜기'], ['0', '끄기']])}</div>` : ''}
      <div class="row"><span>쉴 때 메모리 비우기<small>${min}분 동안 안 쓰면 리스를 닫아요. 데이터가 많으면 다시 열 때 오래 걸려요</small></span>${seg('rest', rest ? '1' : '0', [['1', '켜기'], ['0', '끄기']])}</div>`;
  };
  const tell = (t) => { note = t; const e = $('ver'); if (e) e.innerHTML = ver(); };
  async function check() {
    try { news = await call('update'); tell(''); } catch { tell('버전을 확인하지 못했어요'); }
  }
  async function update() {
    const was = news.now;
    busy = true; tell('업데이트하는 중이에요. 1분쯤 걸려요');
    try {
      if ((await call('update', { go: 1 })).wait) { busy = false; tell('답변이 끝난 뒤에 눌러 주세요'); return; }
    } catch { busy = false; tell('업데이트하지 못했어요. 잠시 뒤에 다시 눌러 주세요'); return; }
    // 서버가 새로 켜지면 다시 이어진다. 화면 코드가 바뀌었으면 화면도 저절로 새로 열린다
    for (let q = 0; q < 90; q++) {
      await new Promise((r) => setTimeout(r, 1000));
      const x = await call('update').catch(() => null);
      if (x && x.now !== was) { news = x; busy = false; tell(''); return; }
    }
    busy = false; tell('업데이트하지 못했어요. 잠시 뒤에 다시 눌러 주세요');
  }
  // 넣은 파일을 써 보는 동안 아래에 뜬다. 정하기 전에는 리스를 이리저리 눌러 볼 수 있다
  function trying() {
    const t = $('try'), f = opt.trial != null && opt.files.find((x) => x.id === opt.ui);
    t.hidden = !f;
    if (f) t.firstElementChild.textContent = f.name;
  }
  $('try').onclick = (e) => {
    const v = e.target.closest('button')?.dataset.try; if (!v) return;
    api.set(v === '1' ? { trial: null } : { ui: opt.trial, trial: null });
  };
  const back = (t) => `<header><button class="x" data-do="main" aria-label="뒤로"><svg viewBox="0 0 24 24"><path d="m14 6-6 6 6 6"/></svg></button><h2>${t}</h2></header>`;
  let tick = 0;
  async function pair() {
    clearInterval(tick);
    box.innerHTML = back('다른 기기 연결') + '<p>잠시만요</p>';
    try {
      const p = await call('pair/new', {});
      const until = Date.now() + p.ttl * 1000;
      box.innerHTML = `${back('다른 기기 연결')}<div class="qr">${p.svg}</div><p class="code" aria-label="연결 코드">${p.code.slice(0, 4)} ${p.code.slice(4)}</p><p class="sub">${esc(p.url.split('/')[2])}</p><p class="sub" id="left"></p>`;
      const left = () => { const s = Math.max(0, Math.round((until - Date.now()) / 1000)); const e = $('left'); if (!e) return clearInterval(tick); if (!s) return pair(); e.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} 뒤에 새 코드로 바뀌어요`; };
      left(); tick = setInterval(left, 1000);
    } catch { box.innerHTML = back('다른 기기 연결') + '<p class="err">코드를 만들지 못했어요. 서버와 연결됐는지 확인해 주세요</p>'; }
  }
  async function devices() {
    box.innerHTML = back('연결된 기기') + '<p>잠시만요</p>';
    try {
      const { list } = await call('devices');
      box.innerHTML = back('연결된 기기') + list.map((d) => `<div class="row"><span>${esc(d.name)}${d.me ? ' <small>이 기기</small>' : ''}<small>${esc(new Date(d.at).toLocaleDateString('ko', { month: 'long', day: 'numeric' }))} 연결</small></span><button class="pill" data-cut="${d.id}">연결 끊기</button></div>`).join('');
    } catch { box.innerHTML = back('연결된 기기') + '<p class="err">목록을 받지 못했어요</p>'; }
  }
  const open = () => { if (!busy) { news = null; note = ''; } put(); main(); $('veil').hidden = false; $('gear').hidden = true; box.scrollTop = 0; };
  const close = () => { clearInterval(tick); $('veil').hidden = true; gear(); };
  $('gear').onclick = open;
  $('veil').onclick = (e) => { if (e.target.id === 'veil') close(); };
  box.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (d.ui) {
      if (d.ui === ui()) return;
      const y = box.scrollTop; api.set({ ui: d.ui, trial: null }); main(); box.scrollTop = y;
      box.querySelector('.card[aria-checked=true]')?.focus({ preventScroll: true });
    } else if (d.set === 'auto' || d.set === 'rest') { try { news = await call('update', { [d.set]: d.v === '1' }); tell(''); } catch { tell('바꾸지 못했어요. 서버와 연결됐는지 확인해 주세요'); }
    } else if (d.set) {
      const [a, k] = d.set.split('.');
      api.set(k ? { on: { [k]: +d.v } } : { [a]: d.v });
      for (const s of b.parentElement.children) s.setAttribute('aria-checked', s === b);
    } else if (d.size) {
      api.set({ size: Math.min(150, Math.max(80, opt.size + +d.size)) });
      root.querySelector('output').textContent = opt.size + '%';
    } else if (d.cut) { await call('devices/cut', { id: d.cut }).catch(() => {}); if (b.parentElement.querySelector('small')?.textContent === '이 기기') location.reload(); else devices(); }
    else if (d.do === 'close') close();
    else if (d.do === 'main') { clearInterval(tick); main(); }
    else if (d.do === 'pair') pair();
    else if (d.do === 'devices') devices();
    else if (d.do === 'check') { tell('확인하는 중'); check(); }
    else if (d.do === 'update') update();
    else if (d.do === 'servers') window.ParlorApp.home();
    else if (d.do === 'bare') { const id = ui(); api.set({ ui: 'dusk', trial: null, files: opt.files.filter((f) => f.id !== id) }); drop(id); main(); }
  };
  box.onchange = async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    try { if (f.size > 3e6) throw new Error('3MB보다 작은 파일만 넣을 수 있어요'); add(readSkin(f.name, await f.text())); if (opt.trial != null) close(); else main(); }
    catch (x) { const p = root.querySelector('.err'); p.textContent = x instanceof SyntaxError ? '파일을 읽지 못했어요. 내용이 깨져 있어요' : x.message; p.hidden = false; }
    e.target.value = ''; // 같은 파일을 고쳐서 다시 넣을 수 있게
  };

  // 글이 써지는 동안에는 이미 이름표가 붙은 본문 안만 바뀐다. 그때는 다시 붙이지 않는다
  const inText = (o) => { const n = P.node(o.op === 'kids' ? o.p : o.i); const e = n?.nodeType === 1 ? n : n?.parentElement; return !!e?.closest?.('[data-s=text]'); };
  // 이름표와 상관없는 속성. style은 우리가 자리를 적어 두는 html과 메뉴에서만 본다
  const plain = (o) => { if (/^x-/.test(o.k)) return true; if (o.k !== 'style') return false; const n = P.node(o.i); return n !== html && !n?.matches?.('[part=menu]'); };
  P.hooks.after = (ops) => {
    const snap = ops.some((o) => o.op === 'snap');
    if (snap || !kind) { const k = findKind(); if (k !== kind) { kind = k; wear(); } }
    if (!snap) {
      const big = ops.filter((o) => (o.op === 'kids' || (o.op === 'attr' && !plain(o))) && !inText(o));
      if (!big.length) { if (ops.some((o) => o.k === 'style' && P.node(o.i)?.localName === 'iframe')) gear(); return; } // 플러그인 창이 열리거나 닫혔다
      // 메시지 안만 바뀌었으면 그 메시지에만 이름표를 다시 붙인다
      const at = new Set(big.map((o) => { const n = P.node(o.op === 'kids' ? o.p : o.i); return n?.nodeType === 1 ? n.closest('.risu-chat[data-chat-index]') : null; }));
      if (any() && !at.has(null) && ![...at].some((m) => q('.risu-chat-menu, [role=menu]', m) || !m.hasAttribute('part'))) { for (const m of at) say(m); return; }
    }
    tag(); dress(); gear();
  };
  const api = { get opt() { return opt; }, set(o) { opt = { ...opt, ...o, on: { ...opt.on, ...o.on } }; save(); wear(); paint(); trying(); }, paint, open, close, kind: () => kind };
  P.view = api;
  addEventListener('resize', gear);
  // 안드로이드의 뒤로 가기: 맨 위에 떠 있는 것부터 하나씩 닫는다. 닫을 것이 없으면 false(앱이 뒤로 간다)
  let last = { n: null, at: 0, times: 0 };
  P.back = () => {
    if (!$('veil').hidden) { const up = box.querySelector('[data-do=main]'); up ? up.click() : close(); return true; }
    // 플러그인 창: 창이 스스로 한 겹 닫게 하고, 안 닫히면 서버가 숨긴다. 잇달아 세 번 누르면 묻지 않고 숨긴다
    const f = lid(), now = performance.now();
    if (f?._i) {
      last = { n: f, at: now, times: last.n === f && now - last.at < 1500 ? last.times + 1 : 1 };
      P.post('event', { f: 'top', type: 'back', i: f._i, force: last.times > 2 });
      return true;
    }
    const m = q('[part=menu]'); if (m) { P.dismiss(); return true; }
    // 떠 있는 대화 상자는 Escape로 닫는다(.z-1100은 RisuAI와 PocketRisu의 알림 창). 그래도 남아 있는 것은 다시 묻지 않는다
    const d = [...qa('[role=dialog],[role=alertdialog],dialog[open],.z-1100')].filter((n) => n !== last.n && n.getClientRects().length).pop();
    const esc = () => { P.post('event', { f: 'top', type: 'key', i: 0, key: 'Escape' }); return true; };
    if (d) { last = { n: d, at: now, times: 1 }; return esc(); }
    if (q('.settings-workspace')?.getClientRects().length) return esc(); // 리스바드의 설정은 Escape로 한 단계씩 물러난다
    const w = q('.sidebar-dismiss-area, [data-responsive-sidebar-host] .sidebar-dark-animation[role=button]'); if (w?.getBoundingClientRect().width) return P.tap(w);
    const x = q('.rs-setting-cont .lucide-circle-x')?.closest('button'); return x ? P.tap(x) : false;
  };
})();
