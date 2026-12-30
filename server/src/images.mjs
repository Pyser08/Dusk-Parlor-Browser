// 폰으로 가는 그림 줄이기.
// 외부 패키지 없이 하려고 서버 Chrome의 빈 탭에서 WebP로 바꾼다(리스 탭은 건드리지 않는다).
//  · PNG·BMP·손실 없는 WebP: 눈으로 구분하기 어려운 세기로 바꾼다. 보이는 자리에 맞춘 것은 0.8, 화면에 맞춘 것은 0.85.
//    (캐릭터 그림으로 잰 값, 원본과 닮은 정도 SSIM: 0.92 → 0.994, 0.85 → 0.988, 0.8 → 0.984. 용량은 0.8이 0.92의 60%.
//    크기를 자리보다 작게 하면 0.96 아래로 떨어져서 크기는 자리보다 줄이지 않는다)
//  · JPEG·손실 WebP: 이미 압축돼 있어 다시 줄이면 화질만 나빠지기 쉽다. 보이는 자리보다 훨씬 클 때 크기를 줄이거나,
//    JPEG가 크고 바꿔서 30% 넘게 줄 때만 바꾼다.
//  · 움직이는 그림(GIF·APNG·움직이는 WebP)은 40KB가 넘으면 움직임을 살린 채 자리에 맞춰 줄인다. SVG, AVIF: 그대로 보낸다.
//  · 폰이 보이는 자리의 크기를 알려 주면 거기에, 아니면 폰 화면을 가득 채우는 크기에 맞춰 줄인다.
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, rmSync, renameSync } from 'node:fs';
import path from 'node:path';
import { openPage } from './cdp.mjs';

const MIN = 30 * 1024;
const MIN_SPOT = 8 * 1024; // 자리에 맞춰 크기까지 줄일 때
const MIN_JPEG = 200 * 1024;
const MIN_ANIM = 40 * 1024;
const CACHE_MAX = 300 * 1024 * 1024;
const FILE = /^[0-9a-f]{40}-\d+x\d+(-q\d+)?\.(webp|keep)$/;

/** 그림의 [폭, 높이]. 모르면 null */
export function sizeOf(b) {
  try {
    if (b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
    if (b[0] === 0xff && b[1] === 0xd8) {
      for (let p = 2; p + 9 < b.length;) {
        if (b[p] !== 0xff) return null;
        const m = b[p + 1];
        if (m === 0xff) { p++; continue; }
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(p + 7), b.readUInt16BE(p + 5)];
        p += 2 + b.readUInt16BE(p + 2);
      }
    }
    if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
      const t = b.toString('latin1', 12, 16);
      if (t === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
      if (t === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    }
  } catch {}
  return null;
}

/** 바꿀 그림이면 { q, keepOver }, 그대로 보낼 그림이면 null */
export function plan(b, box) {
  const size = box && sizeOf(b);
  const smaller = !!size && Math.max(box.w / size[0], box.h / size[1]) < 0.8; // 크기를 꽤 줄일 수 있다
  if (b.length < (box?.spot && smaller ? MIN_SPOT : MIN)) return null;
  const q = box?.spot ? 0.8 : 0.85;
  const moves = (type) => (b.length < MIN_ANIM ? null : { q: 0.75, keepOver: 0.8, anim: type });
  if (b.toString('latin1', 0, 4) === 'GIF8') return moves('image/gif');
  if (b.readUInt32BE(0) === 0x89504e47) {
    // APNG는 그림 데이터(IDAT) 앞에 acTL이 있다
    for (let p = 8; p + 8 <= b.length;) {
      const type = b.toString('latin1', p + 4, p + 8);
      if (type === 'acTL') return moves('image/png');
      if (type === 'IDAT') return { q, keepOver: 0.9 };
      p += 12 + b.readUInt32BE(p);
    }
    return null;
  }
  if (b[0] === 0x42 && b[1] === 0x4d) return { q, keepOver: 0.9 };
  // JPEG라도 픽셀마다 쓴 용량이 넉넉하면(1.2비트 넘게) 다시 줄여도 티가 나지 않는다
  const rich = box?.spot && size && b.length * 8 > size[0] * size[1] * 1.2;
  if (b[0] === 0xff && b[1] === 0xd8) return rich && !smaller ? { q, keepOver: 0.7 } : smaller ? { q, keepOver: 0.8 } : b.length < MIN_JPEG ? null : { q: 0.9, keepOver: 0.7 };
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    for (let p = 12; p + 8 <= b.length;) {
      const type = b.toString('latin1', p, p + 4);
      if (type === 'VP8X' && b[p + 8] & 2) return moves('image/webp');
      if (type === 'VP8L') return { q, keepOver: 0.7 };
      if (type === 'VP8 ') return smaller ? { q, keepOver: 0.8 } : null; // 이미 압축됨
      const n = b.readUInt32LE(p + 4);
      p += 8 + n + (n & 1);
    }
  }
  return null;
}

// ── 아래 두 함수는 서버 Chrome의 빈 탭에서 돈다(글자로 바꿔 넣는다) ──
/** 멈춘 그림 → WebP */
async function still(u, { w: bw, h: bh, q }) {
  const f = new Blob([u]);
  let m = await createImageBitmap(f).catch(() => null);
  if (!m) {
    // 끝이 잘린 그림은 createImageBitmap이 거절하지만 <img>는 있는 데까지 보여 준다
    m = new Image();
    m.src = URL.createObjectURL(f);
    await new Promise((ok, no) => { m.onload = ok; m.onerror = () => no(new Error('그림이 아님')); });
  }
  const mw = m.naturalWidth || m.width, mh = m.naturalHeight || m.height;
  const k = Math.min(1, Math.max(bw / mw, bh / mh));
  const w = Math.max(1, Math.round(mw * k)), h = Math.max(1, Math.round(mh * k));
  if (w > 16383 || h > 16383) return null;
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(m, 0, 0, w, h);
  if (m.close) m.close(); else URL.revokeObjectURL(m.src);
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: q })).arrayBuffer());
}
/** 움직이는 그림 → 움직이는 WebP. 앞 장면과 달라진 네모만 담고, 1초에 20장까지만 둔다 */
async function moving(u, { w: bw, h: bh, q, type }) {
  if (!window.ImageDecoder) return null;
  const d = new ImageDecoder({ data: u, type });
  await d.tracks.ready;
  await d.completed;
  const n = d.tracks.selectedTrack.frameCount, rep = d.tracks.selectedTrack.repetitionCount;
  if (n < 2 || n > 1200) return null;
  let c, g, w, h, prev = null, wait = 0, alpha = false;
  const out = [];
  for (let i = 0; i < n; i++) {
    const { image: v } = await d.decode({ frameIndex: i });
    const ms = Math.max(10, Math.round((v.duration || 100000) / 1000));
    if (!c) {
      const vw = v.displayWidth, vh = v.displayHeight;
      // 움직이는 그림은 한 장면씩 눈에 덜 들어오고 만드는 데 오래 걸려서 조금 작게 묶는다
      const k = Math.min(1, Math.max(bw / vw, bh / vh), Math.sqrt(720 * 1080 / (vw * vh)));
      w = Math.max(2, Math.round(vw * k)); h = Math.max(2, Math.round(vh * k));
      c = new OffscreenCanvas(w, h); g = c.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingQuality = 'high';
    }
    // 너무 촘촘한 장면은 건너뛰고 그 시간은 앞 장면에 보탠다
    if (out.length && wait + out[out.length - 1].ms < 50 && i < n - 1) { out[out.length - 1].ms += ms; v.close(); continue; }
    g.clearRect(0, 0, w, h);
    g.drawImage(v, 0, 0, w, h);
    v.close();
    const now = new Uint32Array(g.getImageData(0, 0, w, h).data.buffer);
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    if (!prev) { x0 = 0; y0 = 0; x1 = w - 1; y1 = h - 1; for (let p = 0; p < now.length; p++) if (now[p] >>> 24 < 255) { alpha = true; break; } }
    else for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) if (now[p] !== prev[p]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; if (now[p] >>> 24 < 255) alpha = true; }
    prev = now;
    if (x1 < 0) { out[out.length - 1].ms += ms; continue; }
    x0 &= ~1; y0 &= ~1; // WebP는 짝수 자리에만 놓을 수 있다
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1, s = new OffscreenCanvas(cw, ch);
    s.getContext('2d').drawImage(c, x0, y0, cw, ch, 0, 0, cw, ch);
    const b = new Uint8Array(await (await s.convertToBlob({ type: 'image/webp', quality: q })).arrayBuffer());
    // 그림 조각(ALPH, VP8, VP8L)만 꺼낸다
    const dv = new DataView(b.buffer), parts = [];
    for (let p = 12; p + 8 <= b.length;) {
      const t = String.fromCharCode(...b.subarray(p, p + 4)), l = dv.getUint32(p + 4, true), e = p + 8 + l + (l & 1);
      if (t === 'ALPH' || t === 'VP8 ' || t === 'VP8L') parts.push(b.subarray(p, e));
      p = e;
    }
    out.push({ x0, y0, cw, ch, ms, parts });
  }
  if (out.length < 2) return null;
  const buf = [];
  const chunk = (t, len, fill) => { const a = new Uint8Array(8 + len + (len & 1)), v = new DataView(a.buffer); for (let i = 0; i < 4; i++) a[i] = t.charCodeAt(i); v.setUint32(4, len, true); fill(a.subarray(8), (o, x) => { a[8 + o] = x & 255; a[9 + o] = x >> 8 & 255; a[10 + o] = x >> 16 & 255; }); buf.push(a); };
  chunk('VP8X', 10, (a, i24) => { a[0] = 2 | (alpha ? 16 : 0); i24(4, w - 1); i24(7, h - 1); });
  chunk('ANIM', 6, (a) => { const r = Number.isFinite(rep) ? Math.min(rep + 1, 65535) : 0; a[4] = r & 255; a[5] = r >> 8; });
  for (const f of out) {
    const body = f.parts.reduce((s, x) => s + x.length, 0);
    chunk('ANMF', 16 + body, (a, i24) => { i24(0, f.x0 / 2); i24(3, f.y0 / 2); i24(6, f.cw - 1); i24(9, f.ch - 1); i24(12, f.ms); a[15] = 2; let o = 16; for (const x of f.parts) { a.set(x, o); o += x.length; } });
  }
  const total = buf.reduce((s, x) => s + x.length, 12), r = new Uint8Array(total);
  r.set([82, 73, 70, 70]); new DataView(r.buffer).setUint32(4, total - 8, true); r.set([87, 69, 66, 80], 8);
  let o = 12; for (const x of buf) { r.set(x, o); o += x.length; }
  return r;
}

export function createShrinker({ cdp, dir }) {
  mkdirSync(dir, { recursive: true });
  const stats = { from: 0, to: 0, count: 0 };
  let tab = null;
  let idle = 0;
  let active = 0;
  const wait = [];
  const inflight = new Map();
  const made = new Map(); // 원본 해시와 크기 → 파일 이름

  let writes = 0;
  function prune() {
    try {
      const all = readdirSync(dir).filter((f) => FILE.test(f)).map((f) => { const s = statSync(path.join(dir, f)); return { f, size: s.size, at: s.mtimeMs }; }).sort((a, b) => a.at - b.at);
      let sum = all.reduce((n, x) => n + x.size, 0);
      for (const x of all) { if (sum <= CACHE_MAX) break; rmSync(path.join(dir, x.f), { force: true }); sum -= x.size; }
    } catch {}
  }
  prune();
  const save = (name, body) => {
    const f = path.join(dir, name);
    try { writeFileSync(f + '.tmp', body); renameSync(f + '.tmp', f); } catch {}
    if (++writes % 200 === 0) prune();
  };

  const closeTab = () => { const t = tab; tab = null; t?.then((x) => cdp.send('Target.closeTarget', { targetId: x.targetId })).catch(() => {}); };
  // 그림은 이 컴퓨터 안에서만 열리는 작은 문(127.0.0.1, 아무도 모르는 이름)으로 주고받는다.
  // 글자(base64)로 바꿔 넣으면 옮기는 시간이 줄이는 시간의 두 배가 넘었다. localhost 주소라 ImageDecoder도 켜진다.
  const secret = randomBytes(18).toString('base64url');
  const bins = new Map(); // 번호 → { b, out }
  let door = null, seq = 0;
  const openDoor = () => (door ||= new Promise((ok, no) => {
    const s = http.createServer((req, res) => {
      const [, k, way, id] = req.url.split('/');
      const job = bins.get(id);
      if (k !== secret) { res.writeHead(404).end(); return; }
      if (!way) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html>'); return; }
      if (!job) { res.writeHead(404).end(); return; }
      if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': job.b.length, 'cache-control': 'no-store' }).end(job.b); return; }
      const parts = [];
      req.on('data', (d) => parts.push(d));
      req.on('end', () => { job.out = Buffer.concat(parts); res.writeHead(204).end(); });
    });
    s.on('error', (e) => { door = null; no(e); });
    s.listen(0, '127.0.0.1', () => { s.unref(); ok(s); });
  }));
  async function openTab() {
    const s = await openDoor();
    const t = await openPage(cdp, 'about:blank');
    await t.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {}); // 리스 화면이 앞에 와도 이 탭이 느려지지 않게
    await t.send('Page.navigate', { url: `http://127.0.0.1:${s.address().port}/${secret}/` });
    await t.send('Runtime.evaluate', { expression: `window.still = ${still}; window.moving = ${moving}; 1` });
    return t;
  }
  async function encode(b, p, box) {
    clearTimeout(idle);
    const mine = (tab ||= openTab());
    const id = String(++seq), job = { b, out: null };
    bins.set(id, job);
    let timer;
    try {
      const t = await mine;
      const run = t.send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async () => {
        const r = await fetch('/${secret}/in/${id}');
        const a = await ${p.anim ? 'moving' : 'still'}(new Uint8Array(await r.arrayBuffer()), ${JSON.stringify({ w: box.w, h: box.h, q: p.q, type: p.anim })});
        if (!a) return false;
        return (await fetch('/${secret}/out/${id}', { method: 'POST', body: a })).ok;
      })()` });
      const r = await Promise.race([run, new Promise((_, no) => { timer = setTimeout(() => no(new Error('시간 초과')), (p.anim ? 60000 : 20000) + b.length / 500); })]);
      return r.result?.value === true ? job.out : null;
    } catch (e) {
      if (tab === mine) closeTab(); // 탭이 죽었거나 멈췄으면 다음에 새로 연다
      throw e;
    } finally {
      bins.delete(id);
      clearTimeout(timer);
      idle = setTimeout(() => { if (!active) closeTab(); }, 60000); // 안 쓰면 닫아 메모리를 돌려준다
      idle.unref?.();
    }
  }

  /**
   * @param {Buffer} b 원본
   * @param {{w:number,h:number,spot?:boolean}} box 보이는 자리(spot)나 폰 화면의 크기(실제 픽셀). 0이면 그쪽은 따지지 않는다
   * @returns {Promise<Buffer|null>} WebP. 원본 그대로 보낼 그림이면 null
   */
  async function shrink(b, box, sha = createHash('sha1').update(b).digest('hex')) {
    const p = plan(b, box);
    if (!p) return null;
    const key = `${sha}-${box.w}x${box.h}-q${Math.round(p.q * 100)}`;
    const count = (out) => {
      if (out) made.set(`${sha}-${box.w}x${box.h}-${!!box.spot}`, key + '.webp'); stats.count++; stats.from += b.length; stats.to += out ? out.length : b.length; return out; };
    try { return count(readFileSync(path.join(dir, key + '.webp'))); } catch {}
    try { statSync(path.join(dir, key + '.keep')); return count(null); } catch {}
    if (inflight.has(key)) return inflight.get(key);
    const job = (async () => {
      if (active >= 2) await new Promise((r) => wait.push(r));
      active++;
      try {
        // 옆 그림이 멈춰 탭이 닫히면 이것도 함께 실패한다. 원본은 아주 클 수 있으니 한 번 더 해 본다
        const out = await encode(b, p, box).catch(() => encode(b, p, box));
        if (out && out.length < b.length * p.keepOver) { save(key + '.webp', out); return count(out); }
        save(key + '.keep', '');
        return count(null);
      } catch { return null; } finally { active--; wait.shift()?.(); inflight.delete(key); }
    })();
    inflight.set(key, job);
    return job;
  }
  /** 이미 만들어 둔 그림. 원본을 다시 읽지 않고 바로 내줄 때 쓴다 */
  const ready = (sha, box) => {
    const f = made.get(`${sha}-${box.w}x${box.h}-${!!box.spot}`);
    try { return f ? readFileSync(path.join(dir, f)) : null; } catch { return null; }
  };
  return { shrink, ready, busy: () => active, stats, close: () => { clearTimeout(idle); door?.then((s) => { s.close(); s.closeAllConnections(); }).catch(() => {}); } };
}
