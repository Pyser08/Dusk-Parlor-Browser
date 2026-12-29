// QR 그림 만들기(바이트 방식, 오류 고침 M, 1~10번 크기). 외부 패키지를 쓰지 않으려고 직접 만든다.
const ECC = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26]; // 묶음 하나의 고침 코드 수
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

// GF(256) 셈
const EXP = new Uint8Array(512); const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function remainder(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) { const g = new Array(gen.length + 1).fill(0); gen.forEach((c, j) => { g[j] ^= c; g[j + 1] ^= mul(c, EXP[i]); }); gen = g; }
  const r = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = r[i]; if (f) for (let j = 1; j < gen.length; j++) r[i + j] ^= mul(gen[j], f); }
  return r.slice(data.length);
}

const aligns = (v) => { if (v === 1) return []; const n = Math.floor(v / 7) + 2; const step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2; const a = [6]; for (let p = v * 4 + 10; a.length < n; p -= step) a.splice(1, 0, p); return a; };
const rawBits = (v) => { let r = (16 * v + 128) * v + 64; if (v >= 2) { const n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; } return r; };

const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
  (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];

// 글을 넣으면 칸의 참/거짓 표(size × size)를 준다
export function qr(text) {
  const bytes = Buffer.from(text, 'utf8');
  let v = 1; let cap;
  for (; ; v++) {
    if (v > 10) throw new Error('QR에 넣기에는 글이 너무 길어요');
    cap = Math.floor(rawBits(v) / 8) - ECC[v - 1] * BLOCKS[v - 1];
    if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= cap * 8) break;
  }
  const bits = [];
  const put = (n, len) => { for (let i = len - 1; i >= 0; i--) bits.push((n >> i) & 1); };
  put(4, 4); put(bytes.length, v < 10 ? 8 : 16); for (const b of bytes) put(b, 8);
  put(0, Math.min(4, cap * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let p = 0xec; data.length < cap; p ^= 0xfd) data.push(p);

  // 묶음으로 나누어 고침 코드를 붙이고 섞는다
  const nb = BLOCKS[v - 1]; const raw = Math.floor(rawBits(v) / 8); const shorts = nb - (raw % nb); const len = Math.floor(raw / nb) - ECC[v - 1];
  const blocks = []; let at = 0;
  for (let i = 0; i < nb; i++) { const d = data.slice(at, (at += len + (i < shorts ? 0 : 1))); blocks.push({ d, e: remainder(d, ECC[v - 1]) }); }
  const all = [];
  for (let i = 0; i <= len; i++) for (const b of blocks) if (i < b.d.length) all.push(b.d[i]);
  for (let i = 0; i < ECC[v - 1]; i++) for (const b of blocks) all.push(b.e[i]);

  const n = v * 4 + 17;
  const m = Array.from({ length: n }, () => new Array(n).fill(false));
  const fixed = Array.from({ length: n }, () => new Array(n).fill(false));
  const set = (x, y, on) => { m[y][x] = !!on; fixed[y][x] = true; };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
    const x = cx + dx; const y = cy + dy; const d = Math.max(Math.abs(dx), Math.abs(dy));
    if (x >= 0 && x < n && y >= 0 && y < n) set(x, y, d !== 2 && d !== 4);
  }
  const al = aligns(v); const last = al.length - 1;
  al.forEach((cx, i) => al.forEach((cy, j) => { if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }));
  const format = (mask) => {
    let r = mask; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >> 9) * 0x537); // M 등급의 값은 0
    const b = ((mask << 10) | r) ^ 0x5412; const bit = (i) => (b >> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
    set(8, n - 8, true);
  };
  format(0);
  if (v >= 7) { let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >> 11) * 0x1f25); const b = (v << 12) | r; for (let i = 0; i < 18; i++) { const a = n - 11 + (i % 3); const c = Math.floor(i / 3); set(a, c, (b >> i) & 1); set(c, a, (b >> i) & 1); } }
  let k = 0;
  for (let right = n - 1; right >= 1; right -= 2) { if (right === 6) right = 5; for (let t = 0; t < n; t++) for (let j = 0; j < 2; j++) { const x = right - j; const y = ((right + 1) & 2) === 0 ? n - 1 - t : t; if (!fixed[y][x] && k < all.length * 8) { m[y][x] = !!((all[k >> 3] >> (7 - (k & 7))) & 1); k++; } } }

  const flip = (f) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y][x] && f(x, y) === 0) m[y][x] = !m[y][x]; };
  // 읽기 어려운 무늬가 가장 적은 가림을 고른다
  const cost = () => {
    let c = 0; let on = 0;
    for (const get of [(a, b) => m[a][b], (a, b) => m[b][a]]) for (let a = 0; a < n; a++) {
      let run = 0; let prev = null; let line = '';
      for (let b = 0; b < n; b++) { const q = get(a, b); line += q ? 1 : 0; if (q === prev) { run++; if (run === 5) c += 3; else if (run > 5) c++; } else { run = 1; prev = q; } }
      for (const p of ['10111010000', '00001011101']) for (let i = line.indexOf(p); i >= 0; i = line.indexOf(p, i + 1)) c += 40;
    }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { if (m[y][x]) on++; if (x && y && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x] && m[y][x] === m[y - 1][x - 1]) c += 3; }
    return c + Math.floor(Math.abs((on * 20) / (n * n) - 10)) * 10;
  };
  let best = 0; let low = Infinity;
  MASKS.forEach((f, i) => { flip(f); format(i); const c = cost(); if (c < low) { low = c; best = i; } flip(f); });
  flip(MASKS[best]); format(best);
  return m;
}

export function qrSvg(text) {
  const m = qr(text); const n = m.length;
  let d = '';
  m.forEach((row, y) => { for (let x = 0; x < n; x++) if (row[x]) { let w = 1; while (row[x + w]) w++; d += `M${x} ${y}h${w}v1h-${w}z`; x += w; } });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges"><path d="${d}"/></svg>`;
}

// 터미널용: 위아래 두 칸을 글자 하나로. 바탕색과 상관없이 읽히게 색을 직접 정한다
export function qrText(text) {
  const m = qr(text); const n = m.length; const at = (x, y) => !!m[y]?.[x];
  const out = [];
  for (let y = -2; y < n + 2; y += 2) { let s = '\x1b[30;107m'; for (let x = -2; x < n + 2; x++) s += [' ', '▄', '▀', '█'][(at(x, y) ? 2 : 0) + (at(x, y + 1) ? 1 : 0)]; out.push(s + '\x1b[0m'); }
  return out.join('\n');
}
