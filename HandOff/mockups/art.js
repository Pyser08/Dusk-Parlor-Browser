// 견본용 캐릭터 그림. 남의 그림을 쓰지 않으려고 코드로 그린다. 빛은 늘 왼쪽 위에서 온다.
{
  const mix = (a, b, t) => { const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); const [x, y] = [p(a), p(b)]; return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
  const dark = (c, t) => mix(c, '#0a1020', t);
  const light = (c, t) => mix(c, '#ffffff', t);
  let seed = 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');

  // ── 배경: 먼 것일수록 하늘색에 가깝게 ──
  const sky = (a, b) => `<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
  const scenes = {
    lighthouse: (c) => [sky('#0d2350', '#5f93d8'), `<rect width="400" height="560" fill="url(#sky)"/>
      ${many(46, () => `<circle cx="${rnd() * 400}" cy="${rnd() * 250}" r="${0.6 + rnd() * 1.3}" fill="#fff" opacity="${0.35 + rnd() * 0.6}"/>`)}
      <path d="M318 118 L-60 20 L-60 210Z" fill="#fff3c4" opacity=".22"/><path d="M318 118 L-60 66 L-60 160Z" fill="#fff3c4" opacity=".28"/>
      <path d="M0 330 C90 300 150 335 240 312 S360 300 400 318 V560 H0Z" fill="#3f6fb8"/>
      <path d="M300 330 L306 140 H332 L338 330Z" fill="#eef4ff"/><path d="M319 140 H332 L338 330 H319Z" fill="#b9cdf0"/><path d="M304 200 H334 L335.500 236 H302.500Z M301 280 H337 L338 310 H300Z" fill="#c8384a"/>
      <rect x="302" y="112" width="34" height="28" rx="3" fill="#152a55"/><rect x="308" y="106" width="20" height="26" rx="4" fill="#ffe9a3"/><path d="M299 108 L319 88 L339 108Z" fill="#152a55"/>
      <path d="M0 372 C70 350 130 384 210 362 S330 340 400 372 V560 H0Z" fill="#2c559c"/><path d="M0 420 C110 396 180 432 280 408 S370 402 400 412 V560 H0Z" fill="#e6efff"/><path d="M0 440 C110 424 200 452 400 430 V560 H0Z" fill="#c3d6f7"/>`],
    shop: () => [sky('#3a0f22', '#a43a4e'), `<rect width="400" height="560" fill="url(#sky)"/>
      ${[86, 196, 306].map((y) => `<rect x="0" y="${y}" width="400" height="9" fill="#2a0a18"/>`).join('')}
      ${many(26, (i) => { const y = [86, 196, 306][i % 3]; const h = 26 + rnd() * 50; const w = 12 + rnd() * 20; const x = (i / 26) * 420 - 10; const col = ['#d98a4b', '#6d2036', '#e7c08a', '#57304f', '#b04a3a'][i % 5]; return i % 4 === 0 ? `<circle cx="${x + 12}" cy="${y - 17}" r="17" fill="${col}"/><circle cx="${x + 7}" cy="${y - 23}" r="5" fill="#fff" opacity=".35"/>` : `<rect x="${x}" y="${y - h}" width="${w}" height="${h}" rx="3" fill="${col}"/><rect x="${x}" y="${y - h}" width="${w * 0.35}" height="${h}" rx="3" fill="#fff" opacity=".14"/>`; })}
      ${[60, 338].map((x) => `<path d="M${x} 0 V44" stroke="#2a0a18" stroke-width="3"/><circle cx="${x}" cy="62" r="22" fill="#ffdf9e"/><circle cx="${x}" cy="62" r="58" fill="#ffdf9e" opacity=".16"/>`).join('')}`],
    city: () => [sky('#1b1246', '#ff7a6b'), `<rect width="400" height="560" fill="url(#sky)"/><circle cx="92" cy="96" r="38" fill="#ffe7d1"/>
      ${many(9, (i) => { const x = i * 48 - 10; const h = 150 + rnd() * 170; return `<rect x="${x}" y="${470 - h}" width="50" height="${h + 90}" fill="#6a3b86"/>`; })}
      ${many(8, (i) => { const x = i * 56 - 22; const h = 90 + rnd() * 150; return `<g><rect x="${x}" y="${500 - h}" width="58" height="${h + 60}" fill="#2c1a5a"/>${many(14, () => `<rect x="${x + 7 + Math.floor(rnd() * 4) * 12}" y="${510 - h + Math.floor(rnd() * 9) * 15}" width="6" height="8" fill="#ffd9a0" opacity="${0.45 + rnd() * 0.55}"/>`)}</g>`; })}`],
    clouds: () => [sky('#1c6fc4', '#ffd3a1'), `<rect width="400" height="560" fill="url(#sky)"/><circle cx="318" cy="250" r="54" fill="#fff1cf"/><circle cx="318" cy="250" r="96" fill="#fff1cf" opacity=".25"/>
      <g transform="translate(66 84) rotate(-14)"><path d="M0 18 L92 8 Q112 14 92 24 L0 24Z" fill="#d8422c"/><path d="M34 12 L70 -26 H82 L64 12Z M34 24 L62 58 H74 L62 24Z" fill="#a92c1c"/><path d="M0 18 L-12 0 H0 L12 17Z" fill="#a92c1c"/></g>
      ${[[40, 330, 1.2, '#ffe9d3'], [260, 370, 1.5, '#fff5ea'], [90, 440, 1.9, '#fff']].map(([x, y, s, f]) => `<g transform="translate(${x} ${y}) scale(${s})" fill="${f}"><circle r="34"/><circle cx="40" cy="-14" r="42"/><circle cx="88" cy="2" r="34"/><circle cx="-34" cy="12" r="26"/><rect x="-60" y="4" width="180" height="90" rx="30"/></g>`).join('')}`],
    forest: () => [sky('#0f3b2c', '#cfe58a'), `<rect width="400" height="560" fill="url(#sky)"/><path d="M150 0 L250 0 L330 560 L60 560Z" fill="#f6ffc7" opacity=".28"/>
      ${many(8, (i) => `<rect x="${i * 54 + rnd() * 20 - 8}" y="0" width="${10 + rnd() * 10}" height="560" fill="#3f8255" opacity=".7"/>`)}${many(5, (i) => `<rect x="${i * 96 + rnd() * 26 - 20}" y="0" width="${22 + rnd() * 16}" height="560" fill="#1d5a3c"/>`)}
      ${many(26, () => { const x = rnd() * 400; const y = rnd() * 150 - 20; const r = 24 + rnd() * 34; return `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 0.62}" fill="${['#17492f', '#22663f', '#2f7d4c'][Math.floor(rnd() * 3)]}"/>`; })}
      ${many(16, () => { const x = rnd() * 400; const y = 420 + rnd() * 120; return `<path d="M${x} ${y} q-16 -34 -4 -62 q14 30 4 62Z" fill="#17492f"/>`; })}`],
    space: () => [sky('#04111f', '#0f5a70'), `<rect width="400" height="560" fill="url(#sky)"/>
      ${many(70, () => `<circle cx="${rnd() * 400}" cy="${rnd() * 420}" r="${0.5 + rnd() * 1.5}" fill="#fff" opacity="${0.3 + rnd() * 0.7}"/>`)}
      <circle cx="306" cy="150" r="82" fill="#f0a26b"/><path d="M306 68 a82 82 0 0 1 0 164 a106 106 0 0 0 0 -164Z" fill="#a4506a"/><path d="M196 178 C240 216 380 168 420 100" stroke="#ffe2c4" stroke-width="9" fill="none" opacity=".85"/>
      <circle cx="200" cy="270" r="292" fill="none" stroke="#d9f4f7" stroke-width="46"/><circle cx="200" cy="270" r="268" fill="none" stroke="#5fa9b5" stroke-width="7"/>`],
    hall: () => [sky('#241a12', '#c89a3c'), `<rect width="400" height="560" fill="url(#sky)"/>
      ${[20, 150, 280].map((x) => `<path d="M${x} 470 V150 a50 60 0 0 1 100 0 V470Z" fill="#fbe3a2"/><path d="M${x + 50} 90 V470 M${x} 230 H${x + 100} M${x} 340 H${x + 100}" stroke="#6d4a16" stroke-width="6"/><path d="M${x} 470 V150 a50 60 0 0 1 100 0 V470Z" fill="none" stroke="#4a3010" stroke-width="10"/>`).join('')}
      <rect y="466" width="400" height="94" fill="#4a3010"/><path d="M200 0 V38" stroke="#4a3010" stroke-width="4"/>${[-60, -30, 0, 30, 60].map((d) => `<path d="M200 38 Q${200 + d} 74 ${200 + d} 56" stroke="#4a3010" stroke-width="4" fill="none"/><circle cx="${200 + d}" cy="50" r="7" fill="#fffbe0"/>`).join('')}`],
  };

  // ── 머리 모양: [뒤, 앞] ──
  const hair = {
    long: ['M200 92 C104 88 92 190 104 280 C110 372 82 430 96 478 C140 500 160 420 168 380 H232 C240 420 262 500 306 478 C318 430 290 372 296 280 C308 190 296 88 200 92Z', 'M200 96 C126 96 118 168 128 246 C140 232 140 200 154 178 C176 190 222 188 250 156 C262 188 262 226 272 246 C284 168 274 96 200 96Z'],
    wave: ['M200 98 C124 90 112 156 122 214 C118 238 130 256 142 262 H258 C272 254 284 236 278 212 C290 154 274 92 200 98Z', 'M196 92 C150 84 116 122 126 176 C122 196 128 214 136 224 C136 200 146 184 158 172 C172 184 196 166 206 160 C222 178 248 168 256 176 C264 190 264 208 266 222 C280 206 278 186 276 170 C284 122 240 80 196 92Z'],
    bob: ['M200 90 C108 88 100 180 106 270 C108 314 128 330 150 326 H250 C272 330 292 314 294 270 C300 180 292 88 200 90Z', 'M200 92 C124 92 114 164 122 250 C128 286 144 298 150 294 C142 250 144 214 150 196 C182 206 224 206 250 196 C256 214 258 250 250 294 C256 298 272 286 278 250 C286 164 276 92 200 92Z'],
    swept: ['M200 104 C130 98 122 160 130 216 H270 C278 160 270 98 200 104Z', 'M130 214 C118 150 140 92 214 84 C268 78 292 122 274 214 C268 196 264 182 256 170 C226 182 186 172 172 148 C162 176 142 186 130 214Z'],
    hood: ['M200 60 C84 66 74 210 92 330 C96 400 120 420 200 420 C280 420 304 400 308 330 C326 210 316 66 200 60Z', 'M200 60 C84 66 74 210 92 330 C104 360 118 372 134 380 C122 300 124 200 146 164 C172 132 228 132 254 164 C276 200 278 300 266 380 C282 372 296 360 308 330 C326 210 316 66 200 60Z'],
    smooth: ['M200 96 C120 92 112 168 118 236 C120 270 134 284 148 288 H252 C266 284 280 270 282 236 C288 168 280 92 200 96Z', 'M200 92 C122 92 114 166 122 244 C132 238 138 214 142 186 C170 150 230 150 258 186 C262 214 268 238 278 244 C286 166 278 92 200 92Z'],
    crown: ['M200 98 C120 94 114 170 124 236 C124 252 136 262 146 266 H254 C264 262 276 252 276 236 C286 170 280 94 200 98Z', 'M200 96 C124 94 118 164 128 238 C138 220 142 200 146 186 C160 158 180 150 200 146 C220 150 240 158 254 186 C258 200 262 220 272 238 C282 164 276 94 200 96Z'],
  };
  const extras = {
    long: (c) => `<g transform="translate(0 -36)"><path d="M92 430 C120 396 168 392 200 398 C232 392 280 396 308 430 C318 452 300 470 280 462 C250 444 224 448 200 456 C176 448 150 444 120 462 C100 470 82 452 92 430Z" fill="#f3f7ff"/><path d="M200 398 C232 392 280 396 308 430 C318 452 300 470 280 462 C250 444 224 448 200 456Z" fill="#c6d5f0"/></g>`,
    wave: (c) => `<g fill="none" stroke="#e9c17a" stroke-width="4.500"><circle cx="171" cy="238" r="21"/><circle cx="229" cy="238" r="21"/><path d="M192 236 Q200 231 208 236"/></g><path d="M171 217 a21 21 0 0 0 -21 21" stroke="#fff6dd" stroke-width="4" fill="none" opacity=".8"/>`,
    bob: (c) => `<path d="M116 232 C104 60 296 60 284 232" fill="none" stroke="#f4f0ff" stroke-width="13"/><rect x="98" y="212" width="32" height="62" rx="15" fill="#ff5a5f"/><rect x="270" y="212" width="32" height="62" rx="15" fill="#b93347"/><path d="M118 268 Q122 312 168 306" stroke="#f4f0ff" stroke-width="5" fill="none"/><circle cx="172" cy="305" r="7" fill="#ff5a5f"/>`,
    swept: (c) => `<path d="M126 176 Q200 146 274 176 L273 194 Q200 164 127 194Z" fill="#3a2418"/><ellipse cx="170" cy="168" rx="30" ry="21" fill="#7ec9e8" stroke="#b9772f" stroke-width="8"/><ellipse cx="231" cy="168" rx="30" ry="21" fill="#4f9fc4" stroke="#b9772f" stroke-width="8"/><path d="M152 162 q10 -12 24 -10" stroke="#fff" stroke-width="5" fill="none" opacity=".8" stroke-linecap="round"/><g transform="translate(0 -36)"><path d="M120 372 C160 352 240 352 280 372 C296 392 280 414 250 412 L276 520 L236 528 L214 416 C170 420 122 416 118 396Z" fill="#f3efe6"/><path d="M214 416 L236 528 L276 520 L250 412Z" fill="#cfc6b4"/></g>`,
    hood: (c) => `${[[118, 120, -30], [150, 84, -10], [250, 82, 14], [284, 122, 34], [98, 190, -50]].map(([x, y, r]) => `<g transform="translate(${x} ${y}) rotate(${r})"><path d="M0 0 C-14 -14 -10 -36 0 -46 C10 -36 14 -14 0 0Z" fill="#cfe58a"/><path d="M0 0 C10 -14 10 -36 0 -46Z" fill="#8fb552"/></g>`).join('')}<g transform="translate(0 -36)"><circle cx="200" cy="392" r="15" fill="#f0c85a"/><circle cx="196" cy="387" r="5" fill="#fff" opacity=".7"/></g>`,
    smooth: (c) => `<ellipse cx="200" cy="82" rx="78" ry="17" fill="none" stroke="#9ff3ff" stroke-width="7"/><rect x="186" y="172" width="28" height="7" rx="3.500" fill="#9ff3ff"/><path d="M150 270 v20 M250 270 v20" stroke="#5fd7e6" stroke-width="5" stroke-linecap="round"/><g transform="translate(0 -36)"><path d="M142 372 Q200 398 258 372 L264 398 Q200 424 136 398Z" fill="#e8fbff"/><circle cx="200" cy="452" r="17" fill="#9ff3ff"/><circle cx="200" cy="452" r="30" fill="none" stroke="#9ff3ff" stroke-width="3" opacity=".6"/></g>`,
    crown: (c) => `${many(9, (i) => { const a = Math.PI * (1.08 + (i / 8) * 0.84); return `<ellipse cx="${200 + Math.cos(a) * 76}" cy="${176 + Math.sin(a) * 78}" rx="17" ry="12" transform="rotate(${(a * 180) / Math.PI + 90} ${200 + Math.cos(a) * 76} ${176 + Math.sin(a) * 78})" fill="${i % 2 ? light(c.hair, 0.25) : c.hair}"/>`; })}<g transform="translate(0 -36)"><path d="M156 366 C176 392 224 392 244 366" stroke="#e8c766" stroke-width="6" fill="none"/><path d="M200 384 l11 14 l-11 18 l-11 -18Z" fill="#7fd0c0"/></g>`,
  };

  const figure = (c) => {
    const [back, front] = hair[c.look]; const s2 = mix(c.skin, c.shade || '#4a2a55', 0.32);
    const face = 'M143 214 C141 146 259 146 257 214 C258 264 232 313 200 313 C168 313 142 264 143 214Z';
    const body = 'M26 640 C34 446 96 408 166 384 L172 330 H228 L234 384 C304 408 366 446 374 640Z';
    const coat = 'M26 640 C34 446 92 412 160 388 C172 420 228 420 240 388 C308 412 366 446 374 640Z';
    return `<defs><clipPath id="f"><path d="${face}"/></clipPath><clipPath id="b"><path d="${coat}"/></clipPath><clipPath id="h"><path d="${front}"/></clipPath><clipPath id="k"><path d="${back}"/></clipPath>
      <linearGradient id="hg" x1="0" y1="0" x2="1" y2=".4"><stop offset="0" stop-color="${light(c.hair, 0.3)}"/><stop offset=".55" stop-color="${c.hair}"/><stop offset="1" stop-color="${dark(c.hair, 0.4)}"/></linearGradient></defs>
      <path d="${back}" fill="${dark(c.hair, 0.3)}"/><path d="M200 60 H330 V520 H200Z" fill="${dark(c.hair, 0.5)}" clip-path="url(#k)"/>
      <g transform="translate(0 -36)"><path d="${body}" fill="${c.skin}"/><path d="M172 318 H228 L234 392 H166Z" fill="${s2}"/>
      <path d="${coat}" fill="${c.cloth}"/><path d="M226 380 H400 V640 H262Z" fill="${dark(c.cloth, 0.34)}" clip-path="url(#b)"/><path d="M26 640 C34 446 92 412 160 388" stroke="${light(c.cloth, 0.45)}" stroke-width="5" fill="none"/></g>
      <path d="${face}" fill="${c.skin}"/><path d="M214 140 C236 200 236 262 204 324 H270 V140Z" fill="${s2}" opacity=".62" clip-path="url(#f)"/><path d="M140 150 H260 V206 Q200 176 140 206Z" fill="${s2}" opacity=".55" clip-path="url(#f)"/>
      <ellipse cx="164" cy="264" rx="13" ry="7" fill="#ff7d7d" opacity=".32"/><ellipse cx="236" cy="264" rx="13" ry="7" fill="#e8596a" opacity=".3"/>
      ${c.open ? `<g><ellipse cx="171" cy="240" rx="10" ry="12.500" fill="${c.eye}"/><ellipse cx="229" cy="240" rx="10" ry="12.500" fill="${c.eye}"/><circle cx="168" cy="236" r="3.200" fill="#fff"/><circle cx="226" cy="236" r="3.200" fill="#fff"/><path d="M158 232 Q171 221 185 231 M215 231 Q229 221 242 232" stroke="${dark(c.hair, 0.6)}" stroke-width="4.500" fill="none" stroke-linecap="round"/></g>`
      : `<path d="M157 238 Q171 249 185 239 M215 239 Q229 249 243 238" stroke="${dark(c.hair, 0.62)}" stroke-width="4.500" fill="none" stroke-linecap="round"/>`}
      <path d="M156 214 Q170 206 184 212 M216 212 Q230 206 244 214" stroke="${dark(c.hair, 0.35)}" stroke-width="4" fill="none" stroke-linecap="round" opacity=".8"/>
      <path d="M201 250 q5 14 -3 18" stroke="${dark(s2, 0.2)}" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M186 290 Q200 ${c.open ? 301 : 297} 214 289" stroke="#a63d4c" stroke-width="4" fill="none" stroke-linecap="round"/>
      <path d="${front}" fill="url(#hg)"/><path d="M150 120 Q176 96 214 98" stroke="${light(c.hair, 0.62)}" stroke-width="7" fill="none" stroke-linecap="round" opacity=".7" clip-path="url(#h)"/>
      ${c.plain ? '' : extras[c.look](c)}`;
  };
  const url = (inner, box = '0 0 400 560', bg = '') => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="800" height="${Math.round((800 * box.split(' ')[3]) / box.split(' ')[2])}">${bg}${inner}</svg>`);
  // 화면마다 필요한 조각: 배경(bg), 사람(fig), 얼굴 동그라미(face)
  globalThis.draw = (c) => {
    seed = c.seed; const [defs, sc] = scenes[c.scene](c); const fig = figure(c);
    return { bg: url(`<defs>${defs}</defs>${sc}`), fig: url(fig), face: url(`<defs>${defs}</defs><g transform="translate(0 -40)">${sc}</g>${fig}`, '62 58 276 276') };
  };
}
