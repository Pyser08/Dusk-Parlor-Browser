// 스킨 파일: 화면을 이름 붙은 부품으로 나누고, 파일 한 장이 부품의 생김새와 자리를 통째로 바꾼다.
// 세 리스의 기본 모양도 같은 형식(skins/ai.html, pocket.html, bard.html)이라, 기본 모양이 할 수 있는 것은 스킨도 다 할 수 있다.
{
  // 부품마다 쓸 수 있는 자리(slot)와, 스킨이 빠뜨리면 저절로 덧붙이는 자리(*)
  const PARTS = {
    screen: 'open* log* composer* quick* jump face name chat', message: 'face name text* tools* model turn note*', mine: 'face name text* tools* turn',
    composer: 'menu* input* expand send* wiki*', quick: 'tools*', suggest: 'items*',
    side: 'rail* panel*', rail: 'list* fold* tools* people*', panel: 'heading headtools tabs* newchat* chats* chatbar* binds* extra* recent* subtabs* fields*',
    chat: 'name* time last tools*', bind: 'label* pick* more', person: 'face name* line',
    settings: 'title search list* close*', item: 'icon label* note next', group: 'label',
    page: 'back* title heading desc tabs* body* close*', row: 'label* note control*', home: 'open* title body*', card: 'label* note face',
    menu: 'items* close*', choice: 'icon label*', window: 'title* close* body* buttons*',
  };
  const OK = new Set('div span p b i em strong small u s hr br ul ol li dl dt dd h1 h2 h3 h4 h5 section header footer nav aside main article figure figcaption table tbody tr td th svg g defs path circle ellipse rect line polyline polygon text tspan lineargradient radialgradient stop clippath mask pattern symbol use filter fegaussianblur feoffset feturbulence fedisplacementmap fecolormatrix feblend femerge femergenode fecomposite img'.split(' '));
  const VALUES = 'char user chat turn model time date count page risu number'.split(' ');
  const FRAME = { talk: ['text', 'msgr'], side: ['left', 'right', 'top', 'bottom', 'full'], menu: ['anchor', 'bottom', 'full'], window: ['center', 'bottom', 'full'], page: ['right', 'left', 'bottom', 'top', 'fade'], start: ['look', 'blank'], scheme: ['dark', 'light'] };
  const safeUrl = (s) => !/url\(\s*(?!['"]?(#|data:image\/))/i.test(s);

  // 파일의 규칙이 우리 화면 안에만 닿도록 앞에 이름을 붙인다. 브라우저가 고쳐 쓴 글이 아니라 적힌 글 그대로 옮긴다
  const scope = (src, at) => {
    const css = src.replace(/\/\*[\s\S]*?\*\//g, ' ');
    // 따옴표와 괄호 안은 건너뛴다. 열린 채 끝나면 -1
    const skip = (s, i) => { const q = s[i]; if (q === '(') { for (i++; i < s.length && s[i] !== ')'; i++) if ('("\''.includes(s[i]) && (i = skip(s, i)) < 0) return -1; return i < s.length ? i : -1; } for (i++; i < s.length && s[i] !== q; i++) if (s[i] === '\\') i++; return i < s.length ? i : -1; };
    const end = (s, i) => { for (let d = 1, k = i + 1; k < s.length; k++) { if ('("\''.includes(s[k])) { if ((k = skip(s, k)) < 0) return -1; } else if (s[k] === '{') d++; else if (s[k] === '}' && !--d) return k; } return -1; };
    const split = (s) => { const out = []; let d = 0; let b = ''; for (const c of s) { if (c === '(' || c === '[') d++; if (c === ')' || c === ']') d--; if (c === ',' && !d) { out.push(b); b = ''; } else b += c; } return [...out, b]; };
    const sel = (s) => split(s).map((x) => { const t = x.trim(); const r = t.replace(/^(:root|:scope|html|body|\.app)(?![\w-])/, ''); return r !== t ? at + r : `${at} ${t}`; }).join(',');
    const walk = (s) => {
      let out = ''; let from = 0;
      for (let i = 0; i < s.length; i++) {
        const c = s[i]; if ('("\''.includes(c)) { if ((i = skip(s, i)) < 0) throw s.slice(from, from + 40); continue; } if (c === ';') { from = i + 1; continue; } if (c === '}') throw s.slice(Math.max(0, i - 40), i + 1); if (c !== '{') continue;
        const e = end(s, i); const pre = s.slice(from, i).trim(); if (e < 0) throw pre; const body = s.slice(i + 1, e); if (/^@(media|supports|container|layer)\b/i.test(pre)) out += `${pre}{${walk(body)}}\n`; else if (/^@(-webkit-)?(keyframes|property)\b/i.test(pre)) out += `${pre}{${body}}\n`; else if (pre[0] !== '@') out += `${sel(pre)}{${body}}\n`; i = e; from = e + 1;
      }
      if (s.slice(from).trim()) throw s.slice(from).trim().slice(0, 40); return out;
    };
    return walk(css);
  };

  const list = new Map(); let n = 0;
  // 글에서 스킨을 읽는다. 스크립트, 바깥 주소, 모르는 이름은 받지 않고 무엇이 틀렸는지 말해 준다
  const read = (src, id, layer = 'skin') => {
    const bad = []; const m = String(src).match(/<skin[\s>][\s\S]*<\/skin>/i); if (!m) return { bad: ['<skin …>으로 시작해 </skin>으로 끝나는 글이 없어요.'] };
    if (m[0].length > 900000) return { bad: ['파일이 너무 커요. 900KB까지 넣을 수 있어요.'] };
    const doc = new DOMParser().parseFromString(m[0].replace(/<(p-[\w-]+)((?:"[^"]*"|[^">])*?)\/>/g, '<$1$2></$1>'), 'text/html'); const root = doc.querySelector('skin'); const S = { id: id ?? 's' + ++n + Date.now().toString(36), part: {}, icon: {}, src: m[0], frame: {}, on: new Set() };
    S.name = (root.getAttribute('name') || '이름 없는 스킨').slice(0, 24); S.by = (root.getAttribute('by') || '').slice(0, 24);
    for (const k in FRAME) { const v = root.getAttribute(k); if (v == null) continue; FRAME[k].includes(v) ? (S.frame[k] = v) : bad.push(`<skin>의 ${k}에는 ${FRAME[k].join(', ')} 가운데 하나를 적어요. 지금은 "${v}"예요.`); }
    const clean = (el, where) => {
      for (const x of [...el.querySelectorAll('*')]) {
        const t = x.localName.toLowerCase(); const slot = t.startsWith('p-');
        if (!slot && !OK.has(t)) { bad.push(`${where}: <${t}>는 쓸 수 없어요.`); x.remove(); continue; }
        for (const a of [...x.attributes]) { const k = a.name.toLowerCase(); const v = a.value; if (k.startsWith('on') || (/^(href|xlink:href|src|srcset)$/.test(k) && !/^(#|data:image\/)/.test(v)) || !safeUrl(v)) { bad.push(`${where}: ${k}="${v.slice(0, 30)}"은 쓸 수 없어요.`); x.removeAttribute(a.name); } }
        if (t === 'p-value' && !VALUES.includes(x.getAttribute('of'))) bad.push(`${where}: <p-value of="${x.getAttribute('of') ?? ''}">는 없는 값이에요.`);
      }
      return el;
    };
    for (const t of root.querySelectorAll('template')) {
      const p = t.getAttribute('part'); if (!PARTS[p]) { bad.push(`<template part="${p}">는 없는 부품이에요.`); continue; }
      const c = clean(t.content, p); for (const x of c.querySelectorAll('*')) if (x.localName.startsWith('p-') && x.localName !== 'p-value' && x.localName !== 'p-go') { const k = x.localName.slice(2); if (!PARTS[p].split(' ').some((s) => s.replace('*', '') === k) && !Skin.acts.has(k)) bad.push(`${p}: <p-${k}>는 이 부품에 없는 자리예요.`); if (/^(screen|composer|quick)$/.test(p) && Skin.acts.has(k)) S.on.add(k); }
      const kids = [...c.children]; let el = kids[0]; if (kids.length !== 1) { el = doc.createElement('div'); el.append(...c.childNodes); } S.part[p + (t.getAttribute('kind') ? ':' + t.getAttribute('kind') : '')] = el;
    }
    for (const s of root.querySelectorAll('svg[icon]')) { const b = doc.createElement('div'); b.append(s); clean(b, '그림 ' + s.getAttribute('icon')); s.setAttribute('aria-hidden', 'true'); if (!s.getAttribute('viewBox')) bad.push(`그림 ${s.getAttribute('icon')}: viewBox가 없어요.`); S.icon[s.getAttribute('icon')] = s; }
    const css = [...root.querySelectorAll('style')].map((s) => s.textContent).join('\n');
    if (/@import|@font-face/i.test(css)) bad.push('style: @import와 @font-face는 쓸 수 없어요.'); if (!safeUrl(css)) bad.push('style: 바깥 그림 주소는 쓸 수 없어요. data:image/… 로 넣어요.');
    try { S.css = `@layer ${layer}{${scope(css, `[data-${layer}="${S.id}"]`)}}`; } catch (e) { bad.push(`style: "${String(e).trim()}" 근처에서 괄호나 따옴표가 맞지 않아요.`); }
    const v = (k) => css.match(new RegExp(`--${k}\\s*:\\s*([^;}]+)`))?.[1]?.trim(); S.chip = [v('bg'), v('fg'), v('key')];
    return bad.length && layer !== 'look' ? { bad, name: S.name } : { skin: S };
  };
  const add = (S, own) => { if (!document.getElementById('css-' + S.id)) { const s = document.createElement('style'); s.id = 'css-' + S.id; s.textContent = S.css; document.head.append(s); } S.own = own; list.set(S.id, S); return S; };
  const drop = (id) => { document.getElementById('css-' + id)?.remove(); list.delete(id); };

  // 부품 하나를 만든다. data: 자리에 들어갈 것, act: 이름으로 단추를 만들어 주는 함수, val: 값
  const make = (view, part, data, { kind, act, val } = {}) => {
    const chain = [view.skin, view.skin?.frame.start === 'blank' ? null : view.look]; let t;
    for (const s of chain) { t = s && ((kind && s.part[part + ':' + kind]) || s.part[part]); if (t) break; }
    t ??= (kind && list.get('bare').part[part + ':' + kind]) || list.get('bare').part[part];
    const el = document.importNode(t, true); el.setAttribute('part', part); if (kind) el.dataset.kind = kind;
    const all = [el, ...el.querySelectorAll('*')].filter((x) => x.localName.startsWith('p-')); const used = new Set(); const group = [];
    const fill = (x, v) => { if (v == null || v === '' || (Array.isArray(v) && !v.length)) return x.remove(); typeof v === 'string' ? (x.textContent = v) : x.append(...[].concat(v)); };
    for (const x of all) {
      const k = x.localName.slice(2);
      if (k === 'value') { x.dataset.of = x.getAttribute('of'); x.textContent = val?.(x.dataset.of) ?? ''; continue; }
      if (k === 'go') { const b = act?.('go', x); b ? x.replaceWith(b) : x.remove(); continue; }
      if (k in data) { used.add(k); if (Array.isArray(data[k])) { group.push([x, k]); continue; } fill(x, data[k]); continue; }
      const b = act?.(k); if (b) { used.add('@' + k); x.append(b); } else x.remove();
    }
    // 따로 자리를 준 단추는 묶음에서 빠지고, 자리를 못 받은 단추는 묶음에 남는다. 그래서 어떤 단추도 사라지지 않는다
    const rest = (a) => a.filter((b) => !(b.dataset?.a && used.has('@' + b.dataset.a)));
    for (const [x, k] of group) fill(x, rest(data[k]));
    for (const s of PARTS[part].split(' ')) { if (!s.endsWith('*')) continue; const k = s.slice(0, -1); if (used.has(k) || used.has('@' + k) || data[k] == null || (view.skin?.on.has(k) && t !== list.get('bare').part[part])) continue; const v = Array.isArray(data[k]) ? rest(data[k]) : data[k]; if (Array.isArray(v) && !v.length) continue; const x = document.createElement('p-' + k); x.className = 'added'; el.append(x); fill(x, v); }
    return el;
  };
  const Skin = (globalThis.Skin = { PARTS, FRAME, VALUES, acts: new Set(), list, read, add, drop, make });
}
