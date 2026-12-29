// 어디서든 연결: 중계(relay/)와 서버 쪽(src/far.mjs)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import net from 'node:net';
import { createDecipheriv, createHash, randomBytes, sign } from 'node:crypto';
import { startRelay } from '../../relay/relay.mjs';
import { relayAddress, startFar, stretch } from '../src/far.mjs';
import { identity } from '../src/pair.mjs';
import { ask, farPhone } from './phone.mjs';

const until = async (f, ms = 5000) => { const end = Date.now() + ms; while (!(await f())) { if (Date.now() > end) throw new Error('시간 초과: ' + f); await new Promise((r) => setTimeout(r, 20)); } };
const BIG = randomBytes(3_000_000), hash = (b) => createHash('sha256').update(b).digest('hex');
let relay, url, me, home, far, held;
before(async () => {
  relay = await startRelay({ port: 0, host: '127.0.0.1', beat: 200 }); url = `ws://127.0.0.1:${relay.port}`;
  me = identity(null);
  home = https.createServer({ key: me.key, cert: me.cert }, (q, s) => {
    if (q.url === '/big') return s.end(BIG);
    if (q.url === '/hold') { s.write('비밀 이야기'); held = s; return; }
    const h = createHash('sha256'); q.on('data', (d) => h.update(d)); q.on('end', () => s.end(h.digest('hex')));
  });
  await new Promise((r) => home.listen(0, '127.0.0.1', r));
  far = startFar({ url, me, name: () => '시험 미러', connect: () => net.connect(home.address().port, '127.0.0.1'), beat: 200 });
  await until(() => far.ready);
});
after(async () => { far.close(); home.closeAllConnections(); home.close(); await relay.close(); });

test('밖에서 온 폰이 중계를 거쳐 들어오고, 큰 것도 양쪽으로 온전히 오감', async () => {
  const p = await farPhone(url, me.pin);
  const s = await p.secure();
  assert.equal(createHash('sha256').update(s.getPeerCertificate().raw).digest().subarray(0, 16).toString('base64url'), me.pin);
  const [down, up] = await Promise.all([
    ask(s, 'GET /big HTTP/1.0\r\n\r\n'),
    p.secure().then((u) => ask(u, Buffer.concat([Buffer.from(`POST /up HTTP/1.0\r\ncontent-length: ${BIG.length}\r\n\r\n`), BIG]))),
  ]);
  assert.equal(hash(down.body), hash(BIG));
  assert.equal(up.body.toString(), hash(BIG));
  p.close();
});

test('한 줄을 읽지 않고 두어도 다른 줄은 막히지 않고, 중계에는 암호문만 지나감', async () => {
  const p = await farPhone(url, me.pin);
  const slow = await p.secure(); slow.pause(); slow.write('GET /big HTTP/1.0\r\n\r\n');
  await new Promise((r) => setTimeout(r, 200));
  const s = await p.secure(); s.write('GET /hold HTTP/1.0\r\n\r\n');
  let got = ''; s.on('data', (d) => { got += d; });
  await until(() => got.includes('비밀 이야기'));
  const all = Buffer.concat(p.raw);
  assert.ok(all.length > 1000 && !all.includes(Buffer.from('비밀 이야기')) && !all.includes(Buffer.from('HTTP/1')));
  assert.ok(all.length < 1_000_000, '읽지 않는 줄은 정한 양에서 멈춘다: ' + all.length);
  p.close(); held.end();
});

test('암호화하지 않은 연결은 서버까지 닿지 않음', async () => {
  const p = await farPhone(url, me.pin);
  const l = p.line(); l.write(Buffer.from('GET / HTTP/1.0\r\n\r\n'));
  let got = 0; l.on('data', (d) => { got += d.length; });
  await new Promise((r) => l.on('end', r)); assert.equal(got, 0);
  p.close();
});

test('인증서 주인이 아니면 방을 열 수 없고, 없는 방에는 들어갈 수 없음', async () => {
  const other = identity(null);
  const ws = new WebSocket(url + '/v1/home');
  const code = await new Promise((r) => {
    ws.onmessage = ({ data }) => { const j = JSON.parse(data); if (j.n) ws.send(JSON.stringify({ cert: me.cert.replace(/-----[^-]+-----|\s/g, ''), sig: sign('sha256', Buffer.from('dusk-parlor home ' + j.n), other.key).toString('base64') })); };
    ws.onclose = (e) => r(e.code);
  });
  assert.equal(code, 4003);
  assert.ok(far.ready);
  await assert.rejects(farPhone(url, other.pin));
});

test('8자리 코드만으로 미러를 찾고, 답은 코드로 잠겨 있고, 쓰고 나면 없어짐', async () => {
  far.code('ABCD2345', 60);
  const { id, key } = await stretch('ABCD2345');
  const get = async (v) => fetch(`${url.replace('ws', 'http')}/v1/code/${v}`);
  await until(async () => (await get(id)).status === 200);
  const box = Buffer.from((await (await get(id)).json()).box, 'base64url');
  const x = createDecipheriv('aes-256-gcm', key, box.subarray(0, 12)); x.setAuthTag(box.subarray(-16));
  assert.deepEqual(JSON.parse(x.update(box.subarray(12, -16)) + x.final()), { pin: me.pin, name: '시험 미러' });
  assert.equal((await get((await stretch('ABCD2346')).id)).status, 404);
  far.used();
  await until(async () => (await get(id)).status === 404);
});

test('코드를 마구 넣어 보면 막음', async () => {
  const r = await startRelay({ port: 0, host: '127.0.0.1', limit: { looks: 3 } });
  const s = []; for (let i = 0; i < 5; i++) s.push((await fetch(`http://127.0.0.1:${r.port}/v1/code/${'a'.repeat(22)}`)).status);
  assert.deepEqual(s, [404, 404, 404, 429, 429]);
  await r.close();
});

test('중계가 꺼졌다 켜지면 저절로 다시 나가서 기다림', async () => {
  const p = await farPhone(url, me.pin); const { port } = relay;
  await relay.close(); await p.closed;
  await until(() => !far.ready);
  relay = await startRelay({ port, host: '127.0.0.1', beat: 200 });
  await until(() => far.ready, 8000);
  const q = await farPhone(url, me.pin);
  assert.equal((await ask(await q.secure(), 'GET / HTTP/1.0\r\n\r\n')).status, 200); q.close();
});

test('중계 주소 읽기', () => {
  assert.equal(relayAddress('0'), '');
  assert.equal(relayAddress('relay.example.com/'), 'wss://relay.example.com');
  assert.equal(relayAddress('ws://127.0.0.1:1'), 'ws://127.0.0.1:1');
});
