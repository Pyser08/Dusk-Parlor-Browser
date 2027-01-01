// 쉬는 화면 재우기, 떠 있는 단추 끌기: 리스 셋이 함께 쓰는 이름(DBState, selId, data-char-id)만 흉내 낸 가짜 리스로 본다
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startMirror } from '../src/mirror-server.mjs';
import { launchChrome } from '../src/chrome.mjs';
import { CDP, openPage } from '../src/cdp.mjs';

const PAGE = `<!doctype html><html><head><title>Risu</title><script type="module" src="/app.js"></script></head><body><div class="w-full h-full justify-center"><i class="animate-spin">Loading...</i></div></body></html>`;
const APP = `
export const DBState = { db: { characters: [], characterOrder: [] } };
export const at = { selId: -1 };
const subs = new Set(); let cur = -1;
export const sel = { set(v) { cur = v; for (const f of subs) f(v); }, subscribe(f) { subs.add(f); f(cur); return () => subs.delete(f); } };
sel.subscribe((v) => { at.selId = v; });
const el = (h) => { const d = document.createElement('div'); d.innerHTML = h; return d.firstElementChild; };
const button = (i) => { const c = DBState.db.characters[i], b = el('<span class="avatar" role="button" data-char-id="' + c.chaId + '">' + c.name + '</span>'); b.onclick = () => { fetch('/hydrate').then(() => sel.set(i)); }; return b; };
const later = (ms) => new Promise((r) => setTimeout(r, ms));
await later(+(await (await fetch('/slow')).text()));
DBState.db = { characters: ['가', '나', '다'].map((n) => ({ chaId: 'id-' + n, name: n, chatPage: 0, chats: [{}] })), characterOrder: ['id-가', 'id-나', { id: 'f', data: ['id-다'] }] };
document.body.innerHTML = '<nav></nav><main></main><button id="set">설정</button><div id="page" hidden>설정 화면</div><button id="n">0</button><button id="ask">ask</button><div id="fab" role="button" style="position:fixed;left:200px;top:300px;width:50px;height:50px;background:#88f;touch-action:none;transition:left .05s linear,top .05s linear">단추</div><iframe id="fr" sandbox="allow-scripts" style="width:80px;height:80px"></iframe>';
const nav = document.querySelector('nav'), main = document.querySelector('main');
nav.append(button(0), button(1));
const folder = el('<span class="avatar" role="button">폴더</span>'); nav.append(folder);
let open = null; folder.onclick = () => { if (open) { open.remove(); open = null; } else nav.append(open = button(2)); };
sel.subscribe((v) => {
  if (v < 0) { main.textContent = '홈'; return; }
  main.innerHTML = '<div class="default-chat-screen" style="height:200px;overflow:auto"><div class="risu-chat" data-chat-index="0">' + DBState.db.characters[v].name + '의 말</div><textarea class="text-input-area"></textarea></div>';
});
document.querySelector('#set').onclick = () => { document.querySelector('#page').hidden = false; main.hidden = true; };
const n = document.querySelector('#n'); n.onclick = () => { n.textContent = +n.textContent + 1; };
document.querySelector('#ask').onclick = () => fetch('/api/llm', { method: 'POST', body: 'x' });
// 떠 있는 단추: 손가락 이벤트를 직접 받아 옮긴다
const fab = document.querySelector('#fab'); let from = null;
fab.onpointerdown = (e) => { from = [e.clientX - fab.offsetLeft, e.clientY - fab.offsetTop]; fab.setPointerCapture(e.pointerId); };
fab.onpointermove = (e) => { if (from) { fab.style.left = Math.min(300, e.clientX - from[0]) + 'px'; fab.style.top = e.clientY - from[1] + 'px'; } };
fab.onpointerup = () => { from = null; };
// 바깥으로 요청하지 못하게 막아 둔 플러그인 창이 스스로 만든 그림
document.querySelector('#fr').srcdoc = \`<meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';img-src blob: data:"><img id="p"><script>const c=document.createElement('canvas');c.width=c.height=20;c.getContext('2d').fillRect(0,0,20,20);c.toBlob((b)=>{const u=URL.createObjectURL(b);p.src=u;p.onload=()=>URL.revokeObjectURL(u)})<\\/script>\`;
document.addEventListener('visibilitychange', () => { if (document.hidden) fetch('/api/write', { method: 'POST', body: 'last' }); });
`;
let risu, mirror, phone, cdp, tab, loads = 0, slow = 0, llm = 0; const saved = [];
const z = (ms) => new Promise((r) => setTimeout(r, ms));
const evalOn = async (e) => { const r = await tab.send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const until = async (fn, what = String(fn), ms = 15000) => { const t = Date.now(); for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() - t > ms) throw new Error('기다리다 끝남: ' + what); await z(20); } };
const waitFor = (e, ms) => until(() => evalOn(e), e, ms);
const url = () => `http://127.0.0.1:${mirror.port}/__parlor/`;
const enter = () => tab.send('Page.navigate', { url: url() });
const leave = () => tab.send('Page.navigate', { url: 'about:blank' });
const input = `document.querySelector('.text-input-area')`;
const touch = (type, x, y) => tab.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
const spot = (q) => evalOn(`(() => { const r = document.querySelector(${JSON.stringify(q)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const tap = async (q) => { const p = await spot(q); await touch('touchStart', p.x, p.y); await touch('touchEnd'); };
const update = { found: null, got: 0, swapped: 0, find: async () => update.found, get: async () => { update.got++; }, swap: () => { update.swapped++; } };
const start = async (o = {}) => { mirror = await startMirror({ target: `http://127.0.0.1:${risu.address().port}/`, port: 0, host: '127.0.0.1', find: false, relay: '', sleep: 1200, version: '1.0.0', update, ...o }); };

before(async () => {
  risu = http.createServer((q, s) => {
    if (q.url === '/app.js') return s.writeHead(200, { 'content-type': 'text/javascript' }).end(APP);
    if (q.url === '/slow') return s.end(String(slow));
    if (q.url === '/hydrate') return s.end('ok');
    if (q.url === '/api/login') return s.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"success"}');
    if (q.url === '/api/write') { saved.push(Date.now()); return setTimeout(() => s.end('{}'), 200); }
    if (q.url === '/api/llm') { llm = Date.now(); s.writeHead(200); s.write('a'); const t = setTimeout(() => s.end('b'), 5000); q.on('close', () => clearTimeout(t)); return; }
    if (q.url !== '/') return s.writeHead(404).end();
    loads++;
    s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE);
  });
  await new Promise((r) => risu.listen(0, '127.0.0.1', r));
  await start();
  phone = await launchChrome(); cdp = await CDP.connect(phone.wsUrl); tab = await openPage(cdp);
  await tab.send('Runtime.enable'); await tab.send('Page.enable');
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await tab.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await enter();
  await waitFor(`!!document.querySelector('#code,#f')`);
  await evalOn(`fetch('/__parlor/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: ${JSON.stringify(mirror.newCode().code)} }) }).then((r) => r.status)`);
  await enter();
  await waitFor(`!!document.querySelector('nav')`);
});
after(async () => { cdp?.close(); await phone?.close(); await mirror?.close(); risu?.close(); risu?.closeAllConnections(); });

test('떠 있는 단추: 바로 끌어도 손가락을 따라오고, 짧게 누르면 눌린다', async () => {
  const p = await spot('#fab');
  await touch('touchStart', p.x, p.y);
  // 서버가 따라 옮기는 것을 본 뒤부터 손가락에 붙는다. 느린 컴퓨터에서는 그때까지 오래 걸리니, 붙을 때까지 왔다 갔다 한다
  let near = 0;
  const go = async (q) => { await touch('touchMove', p.x - q * 6, p.y + q * 5); await z(16); const a = await spot('#fab'); return Math.hypot(a.x - (p.x - q * 6), a.y - (p.y + q * 5)) < 12; };
  for (let k = 1; k <= 400 && near < 8; k++) near = await go(20 - Math.abs(20 - k % 40)) && k > 4 ? near + 1 : 0;
  await go(20);
  await touch('touchEnd');
  assert.equal(near, 8, '손가락에 붙지 않음');
  await z(700);
  const a = await spot('#fab'), real = await mirror.evaluate(`fab.offsetLeft + ',' + fab.offsetTop`);
  assert.deepEqual([Math.round(a.x), Math.round(a.y)], [Math.round(p.x - 120), Math.round(p.y + 100)]);
  assert.equal(real, `${Math.round(p.x - 145)},${Math.round(p.y + 75)}`);
});

test('바깥 요청을 막아 둔 창이 만들고 바로 버린 그림도 폰에 보인다', async () => {
  await waitFor(`document.querySelector('#fr')?.contentDocument?.querySelector('#p')?.naturalWidth === 20`);
});

const ask = (body) => evalOn(`fetch('/__parlor/update', ${body ? `{ method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }` : '{}'}).then((r) => r.json())`);

test('재우기: 켜기 전에는 아무도 안 써도 리스를 열어 둔다', async () => {
  assert.equal((await ask()).rest, false);
  await leave();
  await until(() => !mirror.sid);
  const was = loads;
  await z(3600); // 쉬는 시간의 세 배
  assert.equal(mirror.napping, false);
  await enter();
  await waitFor(`!!document.querySelector('nav')`);
  assert.equal(loads, was);
  assert.equal((await ask({ rest: true })).rest, true);
});

test('재우기: 저장을 마치고 닫으며, 돌아오면 닫기 전 화면이 바로 보이고, 누른 것과 친 글이 이어진다', async () => {
  saved.length = 0; // 폰이 이어지기 전에 한 번 쉬었을 수 있다
  // 폴더 안의 봇을 연다
  await tap('nav .avatar:nth-child(3)');
  await waitFor(`!!document.querySelector('[data-char-id="id-다"]')`);
  await tap('[data-char-id="id-다"]');
  await waitFor(`document.querySelector('.risu-chat')?.textContent === '다의 말'`);
  await tap('.text-input-area');
  await tab.send('Input.insertText', { text: '치던 글' });
  await until(() => mirror.evaluate(`${input}.value === '치던 글'`));
  await evalOn(`window.__keep = document.querySelector('.risu-chat'); dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))`);
  await until(() => mirror.napping, '안 잠');
  assert.equal(saved.length, 1);
  const was = loads;
  slow = 1200; // 리스가 열리는 데 걸리는 시간
  await z(700);
  assert.equal(loads, was); // 아무도 안 오면 열지 않는다
  await evalOn(`dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))`);
  await z(300);
  assert.equal(await evalOn(`document.querySelector('.risu-chat')?.textContent`), '다의 말'); // 여는 동안에도 그대로
  await tap('#n');
  await evalOn(`${input}.focus()`);
  await tab.send('Input.insertText', { text: ' 이어서' });
  await waitFor(`document.querySelector('#n').textContent === '1'`);
  assert.equal(loads, was + 1);
  assert.equal(await evalOn(`window.__keep.isConnected && ${input}.value === '치던 글 이어서' && document.activeElement === ${input}`), true);
  await until(() => mirror.evaluate(`${input}?.value === '치던 글 이어서'`));
  assert.equal(await mirror.evaluate(`document.querySelectorAll('[data-char-id]').length`), 2); // 봇을 열려고 연 폴더는 도로 닫는다
  assert.equal(await mirror.evaluate(`document.querySelectorAll('.risu-chat').length`), 1);
});

test('재우기: 새로 연 폰에도 마지막 화면이 먼저 보인다. 설정을 열어 두었으면 채팅으로 돌아간 화면이다', async () => {
  slow = 0;
  await enter(); // 앞 시험이 중간에 멈췄어도 여기서 새로 잇는다
  await waitFor(`document.querySelector('.risu-chat')?.textContent === '다의 말' && !!document.querySelector('#set')`);
  await until(() => !mirror.opening);
  await tap('#set');
  await waitFor(`!document.querySelector('#page').hidden`);
  const was = loads;
  await leave();
  await until(() => mirror.napping, '안 잠');
  assert.equal(loads, was + 1); // 자기 전에 한 번 새로 열어 둔다
  slow = 6000;
  const t = Date.now();
  await enter();
  await waitFor(`document.querySelector('.risu-chat')?.textContent === '다의 말' && document.querySelector('#page').hidden`);
  assert.ok(Date.now() - t < 5500, '리스가 열리기를 기다리지 않는다: ' + (Date.now() - t));
  await tap('#n');
  await waitFor(`document.querySelector('#n').textContent === '1'`);
  slow = 0;
});

test('답변을 받는 중이면 재우지 않는다', async () => {
  await leave();
  await until(() => !mirror.sid); // 서버가 폰이 나간 것을 안 뒤부터 요청을 지켜본다
  await z(200);
  await mirror.evaluate(`document.querySelector('#ask').click()`);
  await until(() => llm);
  while (Date.now() - llm < 4500) { assert.equal(mirror.napping, false); await z(100); }
  await until(() => mirror.napping, '안 잠');
  assert.ok(Date.now() - llm > 5000);
});

test('새 판: 폰이 이어져 있으면 두고, 아무도 안 쓰면 스스로 바꾸며, 있던 봇을 이어받는다', async () => {
  await enter();
  await waitFor(`!!document.querySelector('.risu-chat')`);
  update.found = { v: '1.0.1' };
  assert.deepEqual(await ask(), { now: '1.0.0', next: '1.0.1', can: true, auto: true, rest: true, min: 0.02 });
  await z(2000);
  assert.equal(update.got, 0);
  assert.equal((await ask({ auto: false })).auto, false);
  await leave();
  await until(() => mirror.napping, '안 잠');
  await z(1000);
  assert.equal(update.got, 0); // 꺼 두면 바꾸지 않는다
  await enter();
  await waitFor(`!!document.querySelector('.risu-chat')`);
  await ask({ auto: true });
  await ask({ rest: false }); // 리스를 열어 두는 사람(기본)도 새 판을 받는다
  await leave();
  await until(() => update.swapped, '안 바뀜');
  assert.deepEqual([update.got, update.swapped], [1, 1]);
});
