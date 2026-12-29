// 폰으로 가는 그림 줄이기.
// 외부 패키지 없이 하려고 서버 Chrome의 빈 탭에서 WebP로 바꾼다(리스 탭은 건드리지 않는다).
//  · PNG·BMP·손실 없는 WebP: 눈으로 구분하기 어려운 세기(0.92)로 바꾼다. 보통 1/6 아래로 준다.
//  · JPEG: 이미 압축돼 있어 다시 줄이면 화질만 나빠지기 쉽다. 크고, 바꿔서 30% 넘게 줄 때만 바꾼다.
//  · 움직이는 그림(GIF·APNG·움직이는 WebP), SVG, AVIF: 그대로 보낸다.
//  · 폰 화면을 가득 채우고도 남는 크기는 화면에 맞춰 줄인다.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, rmSync, renameSync } from 'node:fs';
import path from 'node:path';
import { openPage } from './cdp.mjs';

const MIN = 30 * 1024;
const MIN_JPEG = 200 * 1024;
const CACHE_MAX = 300 * 1024 * 1024;
const FILE = /^[0-9a-f]{40}-\d+x\d+\.(webp|keep)$/;

/** 바꿀 그림이면 { q, keepOver }, 그대로 보낼 그림이면 null */
export function plan(b) {
  if (b.length < MIN) return null;
  if (b.readUInt32BE(0) === 0x89504e47) {
    // APNG는 그림 데이터(IDAT) 앞에 acTL이 있다
    for (let p = 8; p + 8 <= b.length;) {
      const type = b.toString('latin1', p + 4, p + 8);
      if (type === 'acTL') return null;
      if (type === 'IDAT') return { q: 0.92, keepOver: 0.9 };
      p += 12 + b.readUInt32BE(p);
    }
    return null;
  }
  if (b[0] === 0x42 && b[1] === 0x4d) return { q: 0.92, keepOver: 0.9 };
  if (b[0] === 0xff && b[1] === 0xd8) return b.length < MIN_JPEG ? null : { q: 0.9, keepOver: 0.7 };
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    for (let p = 12; p + 8 <= b.length;) {
      const type = b.toString('latin1', p, p + 4);
      if (type === 'VP8X' && b[p + 8] & 2) return null; // 움직임
      if (type === 'VP8L') return { q: 0.92, keepOver: 0.7 };
      if (type === 'VP8 ') return null; // 이미 압축됨
      const n = b.readUInt32LE(p + 4);
      p += 8 + n + (n & 1);
    }
  }
  return null;
}

export function createShrinker({ cdp, dir }) {
  mkdirSync(dir, { recursive: true });
  const stats = { from: 0, to: 0, count: 0 };
  let tab = null;
  let idle = 0;
  let active = 0;
  const wait = [];
  const inflight = new Map();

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
  async function encode(b, p, box) {
    clearTimeout(idle);
    tab ||= openPage(cdp, 'about:blank');
    let timer;
    try {
      const t = await tab;
      const run = t.send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async () => {
        const u = Uint8Array.from(atob(${JSON.stringify(b.toString('base64'))}), (c) => c.charCodeAt(0));
        const m = await createImageBitmap(new Blob([u]));
        const k = Math.min(1, Math.max(${box.w} / m.width, ${box.h} / m.height));
        const w = Math.max(1, Math.round(m.width * k)), h = Math.max(1, Math.round(m.height * k));
        if (w > 16383 || h > 16383) return '';
        const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(m, 0, 0, w, h);
        m.close();
        const a = new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: ${p.q} })).arrayBuffer());
        let s = '';
        for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode(...a.subarray(i, i + 32768));
        return btoa(s);
      })()` });
      const r = await Promise.race([run, new Promise((_, no) => { timer = setTimeout(() => no(new Error('시간 초과')), 15000); })]);
      return r.result?.value ? Buffer.from(r.result.value, 'base64') : null;
    } catch (e) {
      closeTab(); // 탭이 죽었거나 멈췄으면 다음에 새로 연다
      throw e;
    } finally {
      clearTimeout(timer);
      idle = setTimeout(() => { if (!active) closeTab(); }, 60000); // 안 쓰면 닫아 메모리를 돌려준다
      idle.unref?.();
    }
  }

  /**
   * @param {Buffer} b 원본
   * @param {{w:number,h:number}} box 폰 화면 크기(실제 픽셀)
   * @returns {Promise<Buffer|null>} WebP. 원본 그대로 보낼 그림이면 null
   */
  async function shrink(b, box, sha = createHash('sha1').update(b).digest('hex')) {
    const p = plan(b);
    if (!p) return null;
    const key = `${sha}-${box.w}x${box.h}`;
    const count = (out) => { stats.count++; stats.from += b.length; stats.to += out ? out.length : b.length; return out; };
    try { return count(readFileSync(path.join(dir, key + '.webp'))); } catch {}
    try { statSync(path.join(dir, key + '.keep')); return count(null); } catch {}
    if (inflight.has(key)) return inflight.get(key);
    const job = (async () => {
      if (active >= 2) await new Promise((r) => wait.push(r));
      active++;
      try {
        const out = await encode(b, p, box);
        if (out && out.length < b.length * p.keepOver) { save(key + '.webp', out); return count(out); }
        save(key + '.keep', '');
        return count(null);
      } catch { return null; } finally { active--; wait.shift()?.(); inflight.delete(key); }
    })();
    inflight.set(key, job);
    return job;
  }
  return { shrink, stats, close: () => { clearTimeout(idle); } };
}
