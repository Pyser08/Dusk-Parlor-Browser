// 새 판으로 바꾸기: 가짜 릴리스를 내려받아 켜고, 고장 난 판이면 예전 판으로 돌아간다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { newer, unpack, versions } from '../src/versions.mjs';

const SERVER = fileURLToPath(new URL('..', import.meta.url));
const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'parlor-update-'));
// 깃허브가 주는 것과 같은 모양의 묶음
function pack(files) {
  const out = [];
  const add = (name, body, type = '0') => {
    const h = Buffer.alloc(512);
    h.write(name, 0, 100); h.write('0000644\0', 100); h.write(body.length.toString(8).padStart(11, '0') + '\0', 124);
    h.write('        ', 148); h.write(type, 156); h.write('ustar\x0000', 257);
    h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
    out.push(h, body, Buffer.alloc((512 - body.length % 512) % 512));
  };
  add('pax_global_header', Buffer.from('52 comment=0000000000000000000000000000000000000000\n'), 'g');
  for (const [name, body] of Object.entries(files)) {
    const full = 'Repo-app/' + name, b = Buffer.from(body);
    if (Buffer.byteLength(full) > 100) { const l = ` path=${full}\n`; let n = Buffer.byteLength(l) + 2; while (String(n).length + Buffer.byteLength(l) > n) n++; add('long', Buffer.from(n + l), 'x'); add(full.slice(0, 60), b); } else add(full, b);
  }
  return gzipSync(Buffer.concat([...out, Buffer.alloc(1024)]));
}
const take = (dir, at = 'server') => Object.fromEntries(readdirSync(dir, { recursive: true }).map(String).filter((f) => !/^(\.parlor|node_modules|data|test|bench|chrome[\\/])/.test(f) && statSync(path.join(dir, f)).isFile()).map((f) => [at + '/' + f.replaceAll('\\', '/'), readFileSync(path.join(dir, f))]));

test('묶음 풀기: server 아래만, 긴 이름도, 밖으로 나가는 이름은 거절', () => {
  const dir = tmp(), long = 'server/' + 'a'.repeat(60) + '/' + 'b'.repeat(60) + '.txt';
  assert.equal(unpack(pack({ 'README.md': 'x', 'server/src/a.mjs': '가나다', 'server/test/t.mjs': 'x', [long]: 'long', 'server/empty': '' }), dir), 3);
  assert.equal(readFileSync(path.join(dir, 'src', 'a.mjs'), 'utf8'), '가나다');
  assert.equal(readFileSync(path.join(dir, long.slice(7)), 'utf8'), 'long');
  assert.ok(!existsSync(path.join(dir, 'README.md')) && !existsSync(path.join(dir, 'test')));
  assert.throws(() => unpack(pack({ 'server/../../evil': 'x' }), dir), /올바르지/);
  assert.throws(() => unpack(pack({ 'server/a\\..\\evil': 'x' }), dir), /올바르지/);
  assert.ok(newer('0.10.0', '0.9.9') && !newer('0.1.0', '0.1.0') && !newer('0.1.0', '0.1.1'));
});

test('판 고르기: 새 판은 두 번까지 켜 보고, 자리를 잡으면 나머지를 지운다', () => {
  const base = tmp(), app = path.join(tmp(), 'app');
  writeFileSync(path.join(base, 'package.json'), '{"version":"0.1.0"}');
  const put = (v) => mkdirSync(path.join(app, v), { recursive: true });
  const pick = () => { const { v, fresh } = versions(base, app).pick(); return [v, fresh]; };
  assert.deepEqual(pick(), ['0.1.0', false]);
  put('0.0.9'); put('0.1.2'); put('0.1.10'); put('0.1.11.part');
  assert.deepEqual([pick(), pick(), pick()], [['0.1.10', true], ['0.1.10', true], ['0.1.2', true]]); // 두 번 죽은 판은 버린다
  versions(base, app).good('0.1.2');
  assert.deepEqual(pick(), ['0.1.2', false]);
  assert.deepEqual(readdirSync(app).sort(), ['0.1.11.part', '0.1.2', 'versions.json']);
  writeFileSync(path.join(base, 'package.json'), '{"version":"0.2.0"}'); // 설치 파일을 다시 돌렸다
  assert.deepEqual(pick(), ['0.2.0', false]);
});

test('릴리스가 나오면 바꾸고, 켜지지 않는 판이면 돌아온다', { timeout: 120000 }, async (t) => {
  const root = tmp(), base = path.join(root, 'Dusk-Parlor');
  const files = take(SERVER), pkg = JSON.parse(files['server/package.json']);
  for (const f of ['src', 'client', 'package.json', 'chrome-get.cjs', 'ports.cjs', 'relay.txt']) cpSync(path.join(SERVER, f), path.join(base, f), { recursive: true });
  const v1 = pkg.version, [v2, v3, v4] = ['98.0.0', '98.0.1', '98.0.2'];
  const made = (v, extra) => pack({ ...files, 'server/package.json': JSON.stringify({ ...pkg, version: v }), ...extra });
  const tgz = { [v2]: made(v2), [v3]: made(v3, { 'server/src/main.mjs': 'export async function run() { throw new Error("고장"); }' }), [v4]: made(v2) };
  let now = v2; const asked = [];
  // 가짜 깃허브와 가짜 리스
  const web = http.createServer((q, s) => {
    asked.push(q.url);
    if (q.url === '/repo/releases/latest') return s.writeHead(302, { location: '/repo/releases/tag/app-' + now }).end();
    const m = /^\/repo\/archive\/refs\/tags\/app-(.+)\.tar\.gz$/.exec(q.url);
    if (m) return s.writeHead(200).end(tgz[m[1]]);
    s.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Risu</title><button>x</button>');
  });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  const at = 'http://127.0.0.1:' + web.address().port;
  const probe = http.createServer(); await new Promise((r) => probe.listen(0, '127.0.0.1', r)); const port = probe.address().port; await new Promise((r) => probe.close(r));
  let out = '';
  const p = spawn(process.execPath, ['src/cli.mjs'], { cwd: base, env: { ...process.env, PARLOR_TARGET: at, PARLOR_PORT: String(port), PARLOR_HOST: '127.0.0.1', PARLOR_PROFILE: path.join(base, 'data', 'profile'), PARLOR_RELAY: '0', PARLOR_LAN: '0', PARLOR_DUSK: '0', PARLOR_UPDATE: '', DUSK_PARLOR_REPO: at + '/repo' } });
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  t.after(async () => { p.kill(); await new Promise((r) => (p.exitCode != null || p.signalCode ? r() : p.on('exit', r))); web.close(); web.closeAllConnections(); try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} });
  const until = async (fn, what) => { for (let q = 0; q < 600; q++) { const r = await fn().catch(() => null); if (r) return r; await new Promise((z) => setTimeout(z, 100)); } throw new Error(what + '\n' + out); };
  const { key } = await until(async () => JSON.parse(readFileSync(path.join(base, 'data', 'profile', 'parlor-local.json'), 'utf8')), '안 켜짐');
  const url = `http://127.0.0.1:${port}/__parlor/`;
  const code = await until(async () => (await (await fetch(url + 'pair/new', { method: 'POST', headers: { 'x-parlor-key': key } })).json()).code, '코드 없음');
  const cookie = (await fetch(url + 'pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })).headers.get('set-cookie').split(';')[0];
  const ask = async (body) => { const r = await fetch(url + 'update', { method: body ? 'POST' : 'GET', headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); if (!r.ok) throw new Error(r.status); return r.json(); };
  assert.equal((await fetch(url + 'update', { headers: { accept: 'application/json' }, redirect: 'manual' })).status === 200, false); // 연결한 기기만
  assert.deepEqual(await ask(), { now: v1, next: v2, can: true, auto: true, rest: false, min: 10 });
  assert.equal((await ask({ rest: true })).rest, true);
  assert.equal((await ask({ auto: false })).auto, false);
  await ask({ go: 1 });
  const b = await until(async () => { const x = await ask(); return x.now === v2 && x; }, '새 판이 안 켜짐');
  assert.deepEqual(b, { now: v2, next: '', can: true, auto: false, rest: true, min: 10 }); // 연결한 기기와 고른 것이 그대로
  assert.equal(JSON.parse(readFileSync(path.join(base, 'package.json'))).version, v1); // 설치한 파일은 그대로
  assert.ok(existsSync(path.join(base, 'data', 'app', v2, 'src', 'main.mjs')) && !existsSync(path.join(base, 'data', 'app', v2, 'test')));
  // 켜지지 않는 판 → 쓰던 판으로 돌아오고 다시 받지 않는다
  now = v3;
  const again = () => until(async () => { const x = await ask(); return x.next && x; }, '새 판을 못 찾음');
  assert.equal((await again()).next, v3);
  const n = out.length;
  await ask({ go: 1 });
  await until(async () => out.slice(n).includes('예전 판으로 돌아가요') && (await ask()).now === v2, '안 돌아옴');
  assert.equal((await ask()).next, '');
  assert.equal(asked.filter((u) => u.includes('app-' + v3 + '.tar')).length, 1);
});
