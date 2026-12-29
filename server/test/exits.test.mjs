// 이미 있는 출구 쓰기: 바깥 주소 배우기, 밖에서 온 요청 표시, 비밀번호 없는 리스 지키기, 리스 포트 이어받기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { createExits, outside } from '../src/exits.mjs';
import { startFallback } from '../src/fallback.mjs';

const { risuPortOf, choose } = createRequire(import.meta.url)('../ports.cjs');
const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'parlor-exits-'));
const req = (headers, from = '127.0.0.1', encrypted = false) => ({ headers, socket: { remoteAddress: from, encrypted } });

test('바깥 주소 배우기: 도메인과 열어 둔 포트를 나눠 적고, 이 컴퓨터 주소는 적지 않고, 다시 켜도 기억함', () => {
  const file = path.join(tmp(), 'e.json'), e = createExits(file);
  e.learn(req({ host: '127.0.0.1:7777', origin: 'http://localhost:7777' }));
  e.learn(req({ host: '127.0.0.1:7777' }));
  assert.deepEqual(e.get(), { web: [], raw: [] });
  e.learn(req({ host: '127.0.0.1:7777', referer: 'https://risu.example.com/' })); // 앞단 서버가 Host를 바꿔 놓은 경우
  e.learn(req({ host: 'risu.example.com', 'x-forwarded-proto': 'https' })); // 같은 주소는 한 번만
  e.learn(req({ host: 'my.ddns.example:7777' }, '203.0.113.5'));
  e.learn(req({ host: 'x', origin: 'https://a.example:8443' }));
  assert.deepEqual(e.get(), { web: ['https://a.example:8443', 'https://risu.example.com'], raw: ['my.ddns.example:7777'] });
  assert.deepEqual(createExits(file).get(), e.get());
  // 임시 터널 주소는 하루, 나머지는 두 달이면 잊는다
  const old = (d) => Date.now() - d * 86400000;
  writeFileSync(file, JSON.stringify([{ url: 'https://a.trycloudflare.com', at: old(2) }, { url: 'https://b.example', at: old(2) }, { url: 'https://c.example', at: old(70) }, { url: '엉터리', at: 1 }, null]));
  assert.deepEqual(createExits(file).get().web, ['https://b.example']);
  assert.deepEqual(createExits(null, ['set.example.com', 'http://1.2.3.4:9000']).get(), { web: ['https://set.example.com'], raw: ['1.2.3.4:9000'] });
});

test('밖에서 온 요청 알아보기', () => {
  assert.equal(outside(req({ host: 'localhost:7777' })), false);
  assert.equal(outside(req({ host: '127.0.0.1:7777', origin: 'http://127.0.0.1:7777' }, '::ffff:127.0.0.1')), false);
  assert.equal(outside(req({ host: '192.168.0.4:7777' }, '192.168.0.9')), true);
  assert.equal(outside(req({ host: '127.0.0.1:7777', 'x-forwarded-for': '1.2.3.4' })), true);
  assert.equal(outside(req({ host: 'risu.example.com' })), true); // 앞단 서버가 표시를 안 남겨도
  assert.equal(outside(req({ host: '127.0.0.1:7777', referer: 'https://risu.example.com/' })), true);
  assert.equal(outside(req({ host: 'localhost' }, '127.0.0.1', true)), true); // 앱은 늘 다른 기기다
});

test('비밀번호 없는 리스는 밖에서 온 사람에게 넘기지 않고, 넘길 때는 어디서 왔는지 적음', async () => {
  let password = false; const seen = [];
  const risu = http.createServer((q, s) => {
    if (q.url === '/api/test_auth') return void s.end(JSON.stringify(password ? { status: 'incorrect' } : { status: 'success', token: 't', passwordSet: false }));
    seen.push(q.headers['x-forwarded-for']); s.end('리스');
  });
  await new Promise((r) => risu.listen(0, '127.0.0.1', r));
  const port = await new Promise((r) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const f = await startFallback({ target: `http://127.0.0.1:${risu.address().port}`, port, host: '127.0.0.1', reason: '시험' });
  const get = (headers = {}) => new Promise((ok, no) => http.get({ host: '127.0.0.1', port, path: '/', headers, agent: false }, (r) => { let b = ''; r.on('data', (d) => { b += d; }).on('end', () => ok({ status: r.statusCode, b })); }).on('error', no));
  try {
    assert.deepEqual(await get(), { status: 200, b: '리스' }); // 이 컴퓨터
    const no = await get({ 'x-forwarded-for': '1.2.3.4' });
    assert.equal(no.status, 403); assert.match(no.b, /비밀번호가 없어서/);
    assert.equal((await get({ host: 'risu.example.com' })).status, 403);
    password = true; await new Promise((r) => setTimeout(r, 1100));
    assert.equal((await get({ 'x-forwarded-for': '1.2.3.4' })).status, 200);
    assert.deepEqual(seen, [undefined, '1.2.3.4, 127.0.0.1']);
  } finally { await f.close(); risu.closeAllConnections(); risu.close(); }
});

test('리스가 쓰던 포트를 읽어 이어받음', () => {
  const risu = (line) => { const d = tmp(); mkdirSync(path.join(d, 'server', 'node'), { recursive: true }); writeFileSync(path.join(d, 'server', 'node', 'server.cjs'), line); return d; };
  const bard = risu("const DEFAULT_PORT = 7777;\nconst port = process.env.PORT || DEFAULT_PORT;"), ai = risu("        const port = process.env.PORT || 6001;");
  assert.equal(risuPortOf(bard), 7777); assert.equal(risuPortOf(ai), 6001); assert.equal(risuPortOf(risu('')), 6001);
  assert.deepEqual(choose(ai), { port: 6001, risuPort: 7778 });
  assert.deepEqual(choose(ai, {}, '8080'), { port: 8080, risuPort: 7778 }); // pm2에 적어 둔 포트가 먼저다
  assert.deepEqual(choose(ai, { port: 6001, risuPort: 7778 }, '7778'), { port: 6001, risuPort: 7778 }); // 다시 설치: 이미 옮긴 포트를 원래 포트로 착각하지 않는다
  assert.deepEqual(choose(bard, {}, '7778'), { port: 7777, risuPort: 7778 }); // 설정 파일만 지워졌을 때
  assert.deepEqual(choose(risu('process.env.PORT || 7778')), { port: 7778, risuPort: 7779 });
});
