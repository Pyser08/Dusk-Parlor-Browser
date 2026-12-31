// 판 고르기와 새 판 받기.
// 새 릴리스는 데이터 폴더의 app/<판 번호>에 풀어 두고 거기서 켠다. 설치한 파일을 덮지 않으므로 받다가 꺼져도 멀쩡하고,
// 새 판이 켜지지 않으면 예전 판으로 돌아간다(이 서버가 리스 앞에 서 있어서, 못 켜지면 리스까지 막힌다).
// 도커처럼 설치한 파일을 고칠 수 없는 곳에서도 된다. 설치 파일을 다시 돌려 설치한 판이 더 새로우면 그것을 쓴다.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const NUM = /^\d+\.\d+\.\d+$/;
const read = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
export const versionOf = (dir) => read(path.join(dir, 'package.json'), {}).version || '0.0.0';
/** a가 b보다 새 판인지 */
export function newer(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** 묶음(tar.gz) 안의 server/ 아래 파일들을 dir에 푼다. 깃허브가 만든 묶음은 맨 위에 폴더가 하나 있다 */
export function unpack(tgz, dir) {
  const b = gunzipSync(tgz, { maxOutputLength: 200e6 });
  let n = 0, long = '';
  for (let p = 0; p + 512 <= b.length && b[p];) {
    const text = (at, len) => { const s = b.toString('utf8', p + at, p + at + len), z = s.indexOf('\0'); return z < 0 ? s : s.slice(0, z); };
    const size = parseInt(text(124, 12).trim() || '0', 8), type = String.fromCharCode(b[p + 156] || 48);
    if (!(size >= 0)) throw new Error('받은 파일이 깨졌어요');
    const pre = text(257, 5) === 'ustar' ? text(345, 155) : '';
    const name = long || (pre ? pre + '/' : '') + text(0, 100);
    const body = b.subarray(p + 512, p + 512 + size);
    p += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') { long = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(body.toString('utf8'))?.[1] || ''; continue; } // 긴 이름
    if (type === 'g') continue;
    long = '';
    const parts = name.split('/').slice(1);
    if (type !== '0' || parts.shift() !== 'server' || !parts.length || /^(test|bench)$/.test(parts[0])) continue;
    if (parts.some((x) => !x || x === '.' || x === '..' || /[\\:]/.test(x))) throw new Error('받은 파일이 올바르지 않아요');
    const to = path.join(dir, ...parts);
    mkdirSync(path.dirname(to), { recursive: true });
    writeFileSync(to, body);
    n++;
  }
  return n;
}

/** base: 설치한 폴더, app: 새 판을 두는 폴더(없으면 새 판을 받지 않는다) */
export function versions(base, app) {
  const file = app && path.join(app, 'versions.json');
  let st = { tries: {}, bad: [], ...(file ? read(file, {}) : {}) };
  const save = () => { try { mkdirSync(app, { recursive: true }); writeFileSync(file, JSON.stringify(st)); } catch {} };
  const own = versionOf(base);
  const got = () => { try { return readdirSync(app).filter((v) => NUM.test(v)); } catch { return []; } };
  const spoil = (v) => { if (!st.bad.includes(v)) st.bad = [...st.bad, v].slice(-20); delete st.tries[v]; save(); };
  return {
    base, app, spoil,
    isBad: (v) => st.bad.includes(v),
    /** 켤 판. 새로 받은 판을 두 번 켰는데도 자리를 못 잡았으면(good이 안 불렸으면) 버린다 */
    pick() {
      if (app) st = { tries: {}, bad: [], ...read(file, {}) };
      for (const v of got().sort((a, b) => (newer(a, b) ? -1 : 1))) {
        if (!newer(v, own) || st.bad.includes(v)) continue;
        const dir = path.join(app, v);
        if (st.good === v) return { v, dir, fresh: false };
        if (st.tries[v] >= 2) { spoil(v); continue; }
        st.tries[v] = (st.tries[v] || 0) + 1;
        save();
        return { v, dir, fresh: true };
      }
      return { v: own, dir: base, fresh: false };
    },
    /** 이 판이 잘 돈다. 다른 판은 지운다 */
    good(v) {
      if (!app) return;
      if (st.good !== v) { st.good = v; st.tries = {}; if (got().length) save(); }
      for (const x of got()) if (x !== v) try { rmSync(path.join(app, x), { recursive: true, force: true }); } catch {}
    },
    /** 깃허브의 최신 릴리스. 시험판은 들어가지 않는다. { v, tag } */
    async latest(repo) {
      const r = await fetch(repo + '/releases/latest', { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'dusk-parlor' } });
      const tag = decodeURIComponent(/\/releases\/tag\/([^/?#]+)/.exec(r.headers.get('location') || '')?.[1] || '');
      const v = /(\d+\.\d+\.\d+)$/.exec(tag)?.[1];
      if (!v) throw new Error('새 판을 확인하지 못했어요');
      return { v, tag };
    },
    /** 받아서 바로 켤 수 있게 풀어 둔다 */
    async get(repo, { v, tag }) {
      const dir = path.join(app, v);
      if (existsSync(dir)) return dir;
      const r = await fetch(`${repo}/archive/refs/tags/${encodeURIComponent(tag)}.tar.gz`, { signal: AbortSignal.timeout(300000), headers: { 'user-agent': 'dusk-parlor' } });
      if (!r.ok) throw new Error('새 판을 내려받지 못했어요');
      const part = dir + '.part';
      rmSync(part, { recursive: true, force: true });
      unpack(Buffer.from(await r.arrayBuffer()), part);
      // 릴리스와 코드의 판 번호가 다르면 켜고 나서도 계속 새 판이 있는 줄 안다
      if (versionOf(part) !== v || !existsSync(path.join(part, 'src', 'main.mjs'))) {
        rmSync(part, { recursive: true, force: true });
        spoil(v);
        throw new Error('받은 새 판이 올바르지 않아요');
      }
      renameSync(part, dir);
      return dir;
    },
  };
}
