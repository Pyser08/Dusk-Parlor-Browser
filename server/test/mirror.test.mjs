// 종단 시험: 가짜 "리수" 페이지 → 미러 서버(Chrome #1) → 폰 역할 클라이언트(Chrome #2)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { qr } from '../src/qr.mjs';
import zlib from 'node:zlib';
import net from 'node:net';
import { createHash, verify, X509Certificate } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { startMirror } from '../src/mirror-server.mjs';
import { startRelay } from '../../relay/relay.mjs';
import { ask, farPhone } from './phone.mjs';
import { launchChrome } from '../src/chrome.mjs';
import { CDP, openPage } from '../src/cdp.mjs';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
// 아주 짧은 무음 WAV(8kHz, 8bit, 10샘플)
const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.from([46, 0, 0, 0]), Buffer.from('WAVEfmt '), Buffer.from([16, 0, 0, 0, 1, 0, 1, 0, 0x40, 0x1f, 0, 0, 0x40, 0x1f, 0, 0, 1, 0, 8, 0]), Buffer.from('data'), Buffer.from([10, 0, 0, 0]), Buffer.alloc(10, 128)]);

// 리수 플러그인 v3처럼 샌드박스 srcdoc iframe으로 화면 전체를 덮는 플러그인 창
const PLUGIN = `<html><head><style>body{margin:0;background:#fff}</style></head><body>
<button id="pb">p:0</button><input id="pi"><ul id="pl"></ul><button id="pc">ask</button><button id="px">close</button><textarea id="pta"></textarea>
<script>
window.__pluginRan = 1;
let k = 0;
pb.onclick = () => { pb.textContent = 'p:' + (++k); };
pi.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { const li = document.createElement('li'); li.textContent = 'pm:' + pi.value; pl.appendChild(li); pi.value = ''; }
});
pc.onclick = () => { pc.textContent = confirm('계속?') ? 'yes' : 'no'; };
px.onclick = () => parent.postMessage('close', '*');
</script></body></html>`;

const FIXTURE = `<!doctype html><html class="dark"><head>
<link rel="stylesheet" href="/a.css">
<script>window.__fixtureRan = 1</script>
</head><body>
<div id="io" style="display:flex;flex-wrap:wrap;gap:4px;align-items:flex-start">
<button id="pick">pick</button><span id="picked">-</span><button id="pickjs">pickjs</button><button id="pickf">초점 파일</button>
<button id="save">save</button>
<button id="copy">copy</button>
<ul id="dl" style="list-style:none;padding:0;margin:0;width:200px">
<li id="d1" draggable="true" style="height:40px;background:#ddd">A</li>
<li id="d2" draggable="true" style="height:40px;background:#bbb">B</li>
</ul><span id="dorder">AB</span>
<div id="pad" style="position:relative;width:300px;height:60px;background:#eef">
  <div id="cover" style="position:absolute;left:0;top:0;width:200px;height:60px;background:#fcc"></div>
</div><span id="padcount">pad:0</span>
<div id="ce" contenteditable="true" style="min-height:20px;width:200px;border:1px solid #999"></div><span id="ceout">-</span>
<div id="ctx" style="width:120px;height:30px;background:#cfc">ctx</div><span id="ctxout">ctx:0</span>
<button id="win">win</button><button id="noti">noti</button><button id="snd">snd</button>
<canvas id="cv" width="40" height="20" style="border:1px solid #000"></canvas><button id="draw">draw</button>
<div id="hov" style="width:80px;height:24px;background:#ccf">hov</div><span id="hovout">hov:0</span>
<button id="paste">paste</button><span id="pasted">-</span>
</div>
<button id="b">count:0</button>
<ul id="list"></ul>
<textarea id="t"></textarea>
<textarea id="plain"></textarea>
<form id="fm"><input id="fi"></form><button type="submit" form="fm">확인</button><span id="fo">-</span>
<button id="sw">sw</button><span id="swout">-</span>
<img id="img">
<img id="secure" src="/secure.png">
<button id="frame">frame</button>
<button id="plugin">plugin</button>
<button id="icon" style="padding:8px"><svg width="24" height="24" viewBox="0 0 24 24" stroke="black"><path id="iconline" d="M12 5v14"/><path d="M5 12h14"/></svg></button>
<span id="iconcount">icon:0</span>
<script>
plugin.onclick = async () => {
  const f = document.createElement('iframe');
  f.id = 'plug';
  f.setAttribute('sandbox', 'allow-scripts allow-modals allow-downloads');
  f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;z-index:1000;background:#fff';
  f.srcdoc = await (await fetch('/plugin.html')).text();
  document.body.appendChild(f);
};
addEventListener('message', (e) => { if (e.data === 'close') document.getElementById('plug')?.remove(); });
frame.onclick = () => {
  const f = document.createElement('iframe');
  f.srcdoc = '<html><head><style>p{}</style><script>1<\\/script></head><body></body></html>';
  document.body.appendChild(f);
};
// 파일 가져오기: 리수처럼 문서에 붙이지 않은 input[type=file]을 만들어 연다
pick.onclick = () => {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.txt';
  inp.onchange = async () => { const f = inp.files[0]; picked.textContent = f.name + ':' + (await f.text()); };
  inp.click();
};
// 리스처럼 창이 초점을 받으면 취소로 치는 파일 칸
pickf.onclick = () => {
  const inp = document.createElement('input');
  inp.type = 'file';
  let end = false;
  const fin = (t) => { if (end) return; end = true; removeEventListener('focus', back); inp.remove(); picked.textContent = t; };
  const back = () => setTimeout(() => { if (!inp.files.length) fin('취소됨'); }, 50);
  inp.onchange = () => fin('받음:' + inp.files[0].name);
  document.body.append(inp);
  addEventListener('focus', back, { once: true });
  inp.click();
};
// 리수 플러그인 가져오기처럼 .js 파일 창
pickjs.onclick = () => {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.js';
  inp.onchange = async () => { const f = inp.files[0]; picked.textContent = f.name + ':' + (await f.text()); };
  inp.click();
};
// 파일 내보내기: blob 링크 다운로드
save.onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['다운로드 내용'], { type: 'text/plain' }));
  a.download = '결과.txt';
  a.click();
};
copy.onclick = () => navigator.clipboard.writeText('복사-123').catch(() => {});
// 드래그로 순서 바꾸기(네이티브 드래그 앤 드롭)
const order = () => { dorder.textContent = [...dl.children].map((li) => li.textContent).join(''); };
let dragged = null;
for (const li of dl.children) {
  li.addEventListener('dragstart', (e) => { dragged = li; e.dataTransfer.setData('text/plain', li.id); });
  li.addEventListener('dragover', (e) => e.preventDefault());
  li.addEventListener('drop', (e) => { e.preventDefault(); if (dragged && dragged !== li) { li.after(dragged); order(); } });
}
let hv = 0;
hov.addEventListener('mouseenter', () => { hovout.textContent = 'hov:' + (++hv); });
paste.onclick = () => navigator.clipboard.readText().then((t) => { pasted.textContent = t; }, (e) => { pasted.textContent = 'err:' + e.message; });
ce.addEventListener('input', () => { ceout.textContent = ce.textContent; });
let cx = 0;
ctx.addEventListener('contextmenu', (e) => { e.preventDefault(); ctxout.textContent = 'ctx:' + (++cx); });
win.onclick = () => window.open('/newpage');
noti.onclick = () => new Notification('완료', { body: '응답 도착' });
snd.onclick = () => {
  new Audio('/beep.wav').play().catch(() => {});
  speechSynthesis.speak(new SpeechSynthesisUtterance('안녕하세요'));
};
draw.onclick = () => { const g = cv.getContext('2d'); g.fillStyle = '#f00'; g.fillRect(0, 0, 40, 20); };
// 리수의 배경 닫기처럼 pointerdown으로만 반응하고, 가운데는 다른 요소에 가려진 큰 요소
let pc = 0;
pad.addEventListener('pointerdown', (e) => { if (e.target === pad) padcount.textContent = 'pad:' + (++pc); });
let ic = 0;
icon.onclick = () => { iconcount.textContent = 'icon:' + (++ic); };
// RisuBard 입력 창처럼 폼으로 받는 입력칸(확인 버튼은 폼 밖에 있음)
fm.onsubmit = (e) => { e.preventDefault(); fo.textContent = 'sent:' + fi.value; };
// 공식 RisuAI는 시작할 때 서비스 워커가 등록돼야 넘어간다
sw.onclick = async () => {
  const r = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  while (!r.active || !navigator.serviceWorker.controller) await new Promise((ok) => setTimeout(ok, 50));
  swout.textContent = 'active';
};
let n = 0;
b.onclick = () => { b.textContent = 'count:' + (++n); };
t.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const li = document.createElement('li');
    li.textContent = 'msg:' + t.value;
    list.appendChild(li);
    t.value = '';
  }
});
const bytes = Uint8Array.from(atob('${PNG}'), (ch) => ch.charCodeAt(0));
img.src = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
</script></body></html>`;

// 시험용 PNG: 부드러운 색 변화에 잡티를 조금 섞은 그림. extra는 IHDR 바로 뒤에 넣을 조각
const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
const makePng = (w, h, ...extra) => {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  let r = 7;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { r = (r * 1103515245 + 12345) & 0x7fffffff; const p = y * (w * 3 + 1) + 1 + x * 3; const n = r >> 28; raw[p] = x * 200 / w + n; raw[p + 1] = y * 200 / h + n; raw[p + 2] = 120 + n; }
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), ...extra, chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};
const PICS = { '/pic.png': makePng(400, 600), '/anim.png': makePng(400, 600, chunk('acTL', Buffer.alloc(8))), '/huge.png': makePng(1200, 1800) };
// 진짜 움직이는 PNG: 장면마다 네모 하나가 옮겨 다닌다(장면 4개, 0.1·0.2·0.3·0.4초)
const makeApng = (w, h) => {
  const frame = (i) => { const raw = Buffer.alloc((w * 3 + 1) * h); let r = 7; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { r = (r * 1103515245 + 12345) & 0x7fffffff; const p = y * (w * 3 + 1) + 1 + x * 3; const on = x >= i * 80 && x < i * 80 + 80 && y < 80; raw[p] = on ? 250 : 40 + (r >> 28); raw[p + 1] = on ? 20 : 60 + (r >> 27); raw[p + 2] = on ? 20 : 90; } return zlib.deflateSync(raw); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const actl = Buffer.alloc(8); actl.writeUInt32BE(4); let seq = 0; const parts = [];
  for (let i = 0; i < 4; i++) { const c = Buffer.alloc(26); c.writeUInt32BE(seq++); c.writeUInt32BE(w, 4); c.writeUInt32BE(h, 8); c.writeUInt16BE((i + 1) * 100, 20); c.writeUInt16BE(1000, 22); parts.push(chunk('fcTL', c)); const d = frame(i); if (!i) parts.push(chunk('IDAT', d)); else { const n = Buffer.alloc(4); n.writeUInt32BE(seq++); parts.push(chunk('fdAT', Buffer.concat([n, d]))); } }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('acTL', actl), ...parts, chunk('IEND', Buffer.alloc(0))]);
};
PICS['/moving.png'] = makeApng(400, 600);
PICS['/cut.png'] = PICS['/huge.png'].subarray(0, PICS['/huge.png'].length * 0.7 | 0); // 끝이 잘린 그림
const BIG_CSS = '.a{color:red}\n'.repeat(2000);
let fixture, relay, mirror, phone, phoneCdp, tab;
const desk = { open: 0, closed: 0 };
const saved = []; // 리스 서버에 닿은 저장

const evalOn = async (expr) => {
  const r = await tab.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  return r.result.value;
};
const waitFor = async (expr, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await evalOn(expr)) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('시간 초과: ' + expr);
};
const tap = async (sel) => {
  // 화면 밖이면 보이는 곳까지 내린다
  if (await evalOn(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const r = e.getBoundingClientRect(); if (r.top >= 0 && r.bottom <= innerHeight) return false; e.scrollIntoView({ block: 'center' }); return true; })()`)) await new Promise((r) => setTimeout(r, 200));
  const p = await evalOn(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await tab.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
  }
};

const loginCookie = async () => {
  const r = await fetch(`http://127.0.0.1:${mirror.port}/__parlor/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) });
  return r.headers.get('set-cookie').split(';')[0];
};

// 폰 화면의 플러그인 iframe 안 요소
const inPlug = (sel) => `document.querySelector('#plug')?.contentDocument?.querySelector(${JSON.stringify(sel)})`;
const tapInPlug = async (sel) => {
  const p = await evalOn(`(() => { const f = document.querySelector('#plug').getBoundingClientRect(); const r = ${inPlug(sel)}.getBoundingClientRect(); return { x: f.left + r.left + r.width / 2, y: f.top + r.top + r.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await tab.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
  }
};

before(async () => {
  fixture = http.createServer((req, res) => {
    if (req.url === '/api/login' && req.method === 'POST') {
      let b = '';
      req.on('data', (c) => { b += c; });
      req.on('end', () => {
        // 리수처럼 해시(SHA-256 hex)한 비밀번호만 받는다
        const d = JSON.parse(b || '{}');
        const ok = d.password === createHash('sha256').update('pw').digest('hex');
        // 공식 RisuAI는 비밀번호가 맞아도 기기 열쇠(publicKey)가 없으면 500으로 죽는다
        if (ok && d.publicKey === undefined) { res.writeHead(500).end(); return; }
        res.writeHead(ok ? 200 : 400, { 'content-type': 'application/json' }).end(JSON.stringify(ok ? { status: 'success' } : { error: 'Password incorrect' }));
      });
      return;
    }
    if (req.url === '/api/read') { res.writeHead(req.headers['risu-auth'] === 'good' ? 200 : 400).end(); return; } // 리스처럼 로그인 표가 맞아야 준다
    if (req.url === '/api/write') {
      let b = '';
      req.on('data', (c) => { b += c; });
      req.on('end', () => { saved.push(b); res.writeHead(200, { 'content-type': 'application/json' }).end('{"success":true}'); });
      return;
    }
    if (req.url === '/api/live-files/events') { // 리스바드의 PC 화면이 열려 있는 동안 이어 두는 연결
      desk.open++;
      res.writeHead(200, { 'content-type': 'text/event-stream' }).write('data: 1\n\n');
      res.on('close', () => { desk.closed++; });
      return;
    }
    if (req.url === '/echo') {
      // 리수로 그대로 넘어왔는지 확인용: 방법·본문·쿠키를 돌려줌
      let b = '';
      req.on('data', (c) => { b += c; });
      req.on('end', () => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ m: req.method, b, cookie: req.headers.cookie || '' })));
      return;
    }
    if (req.url === '/secure.png') {
      // 리스바드처럼 HttpOnly 세션 쿠키가 있어야만 주는 파일
      if (/(?:^|;\s*)sess=ok(?:;|$)/.test(req.headers.cookie || '')) res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from(PNG, 'base64'));
      else res.writeHead(401).end();
    } else if (req.url === '/dusk.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' }).end('//@name dusk_atelier');
    } else if (req.url.startsWith('/slow/')) {
      // 1.2초에 걸쳐 천천히 오는 그림(움직이는 그림이라 줄이지 않고 그대로 보낸다)
      const b = PICS['/anim.png'], n = Math.ceil(b.length / 6);
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': b.length });
      let i = 0;
      const t = setInterval(() => { res.write(b.subarray(i * n, (i + 1) * n)); if (++i === 6) { clearInterval(t); res.end(); } }, 200);
      res.on('close', () => clearInterval(t));
    } else if (PICS[req.url]) {
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=31536000, immutable', etag: '"orig"' }).end(PICS[req.url]);
    } else if (req.url === '/big.css') {
      res.writeHead(200, { 'content-type': 'text/css', 'content-length': BIG_CSS.length }).end(BIG_CSS);
    } else if (req.url === '/sw.js') {
      res.writeHead(200, { 'content-type': 'text/javascript', 'service-worker-allowed': '/' }).end(`self.addEventListener('install', () => self.skipWaiting());
        self.addEventListener('activate', (e) => e.waitUntil(clients.claim()));
        self.addEventListener('fetch', (e) => { if (e.request.url.endsWith('/swimg.png')) e.respondWith(new Response(Uint8Array.from(atob('${PNG}'), (c) => c.charCodeAt(0)), { headers: { 'content-type': 'image/png' } })); });`);
    } else if (req.url === '/swimg.png' || req.url === '/none.png') {
      res.writeHead(404).end(); // 서비스 워커만 만들 수 있는 그림(공식 RisuAI의 /sw/img/…)
    } else if (req.url === '/beep.wav') {
      res.writeHead(200, { 'content-type': 'audio/wav' }).end(WAV);
    } else if (req.url === '/newpage') {
      res.writeHead(200, { 'content-type': 'text/html' }).end('<p>new</p>');
    } else if (req.url === '/plugin.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PLUGIN);
    } else if (req.url === '/a.css') res.writeHead(200, { 'content-type': 'text/css' }).end('#b{width:200px}');
    else res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'sess=ok; Path=/; HttpOnly; SameSite=Strict' }).end(FIXTURE);
  });
  // 웹소켓 대신: Upgrade를 받으면 101 뒤 받은 바이트를 그대로 돌려줌
  fixture.on('upgrade', (req, sock) => {
    sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    sock.pipe(sock);
  });
  await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
  relay = await startRelay({ port: 0, host: '127.0.0.1' });
  mirror = await startMirror({ target: `http://127.0.0.1:${fixture.address().port}/`, port: 0, host: '127.0.0.1', find: false, deskWait: 600, saveGrace: 200, relay: `ws://127.0.0.1:${relay.port}`, dusk: { url: `http://127.0.0.1:${fixture.address().port}/dusk.js` } });
  phone = await launchChrome();
  phoneCdp = await CDP.connect(phone.wsUrl);
  tab = await openPage(phoneCdp);
  await tab.send('Runtime.enable');
  if (process.env.PHONE_LOG) tab.on((m) => { if (m.method === 'Runtime.exceptionThrown' || (m.method === 'Runtime.consoleAPICalled' && m.params.type !== 'log')) console.error('[폰]', JSON.stringify(m.params).slice(0, 300)); });
  await tab.send('Page.enable');
  // 폰에서 뜬 confirm()은 '확인'으로 답한다
  tab.on((m) => { if (m.method === 'Page.javascriptDialogOpening') tab.send('Page.handleJavaScriptDialog', { accept: true }); });
  await tab.send('Page.navigate', { url: `http://127.0.0.1:${mirror.port}/__parlor/` });
  // 처음엔 리수 비밀번호를 묻는다
  await waitFor(`!!document.querySelector('#pw')`);
  await evalOn(`document.querySelector('#pw').value = 'pw'; document.querySelector('#f2').requestSubmit()`);
  // 로그인이 안 되면 여기서 바로 멈춘다(뒤 시험이 하나씩 시간 초과될 때까지 기다리지 않게)
  await waitFor(`!!document.querySelector('#b')`, 15000);
});

after(async () => {
  phoneCdp?.close();
  await phone?.close();
  await mirror?.close();
  await relay?.close();
  fixture?.close();
});

test('첫 화면이 미러되고 리수 스크립트는 폰에서 실행되지 않음', async () => {
  await waitFor(`document.querySelector('#b')?.textContent === 'count:0'`);
  assert.equal(await evalOn(`document.documentElement.className`), 'dark');
  assert.equal(await evalOn(`typeof window.__fixtureRan`), 'undefined');
  assert.equal(await evalOn(`document.querySelectorAll('script:not([src^="/__parlor/mirror.js"])').length`), 0);
});

test('서버 경유로 CSS를 받아 적용', async () => {
  await waitFor(`getComputedStyle(document.querySelector('#b')).width === '200px'`);
});

test('blob 이미지가 서버 경유 주소로 보임', async () => {
  await waitFor(`document.querySelector('#img')?.naturalWidth === 1`);
  assert.match(await evalOn(`document.querySelector('#img').getAttribute('src')`), /^\/__parlor\/blob\?u=blob%3A/);
});

test('로그인 쿠키가 필요한 파일도 서버 Chrome의 쿠키로 받아 옴', async () => {
  await waitFor(`document.querySelector('#secure')?.naturalWidth === 1`);
});

test('폰에서 누르면 서버에서 클릭되고 결과가 돌아옴', async () => {
  await tap('#b');
  await waitFor(`document.querySelector('#b').textContent === 'count:1'`);
  await tap('#b');
  await waitFor(`document.querySelector('#b').textContent === 'count:2'`);
});

test('한글 입력 후 Enter → 서버에서 전송되고 입력칸이 비워짐', async () => {
  await tap('#t');
  await tab.send('Input.insertText', { text: '안녕하세요' });
  await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await waitFor(`document.querySelector('#list li')?.textContent === 'msg:안녕하세요'`);
  await waitFor(`document.querySelector('#t').value === ''`);
  assert.equal(await mirror.evaluate(`document.querySelector('#list').children.length`), 1);
});

test('아이콘 버튼의 선(폭 0인 SVG path)을 눌러도 서버 버튼이 눌림', async () => {
  // 터치는 아이콘 안의 path가 눌린 요소로 잡힌다. 리수의 +·X·연필 같은 아이콘 버튼이 안 눌리던 문제.
  await waitFor(`document.querySelector('#iconline') !== null`);
  await evalOn(`document.querySelector('#iconline').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`);
  await waitFor(`document.querySelector('#iconcount').textContent === 'icon:1'`);
});

test('iOS처럼 click만 와도 누른 입력칸으로 폰 포커스가 옮겨짐', async () => {
  // iOS WebKit은 터치의 click 단계에서 포커스를 준다. 미러가 click 기본 동작을 막으면
  // 키보드가 열린 채 다른 칸을 눌러도 포커스가 안 옮겨져 글자가 엉뚱한 칸에 들어갔다.
  await evalOn(`document.querySelector('#b').focus()`);
  await evalOn(`document.querySelector('#t').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`);
  assert.equal(await evalOn(`document.activeElement?.id`), 't');
});

test('iframe이 생겨도 폰 화면이 iframe 문서로 바뀌지 않음', async () => {
  await tap('#frame');
  await waitFor(`document.querySelector('iframe') !== null`);
  // iframe 쪽 스냅샷이 오면 화면이 통째로 바뀌므로 잠깐 기다린 뒤 확인
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await evalOn(`document.querySelector('#b')?.textContent`), 'count:2');
  assert.equal(await evalOn(`document.body?.parentNode === document.documentElement`), true);
});

test('플러그인 iframe 내용이 폰에 보이고, 플러그인 스크립트는 폰에서 실행되지 않음', async () => {
  await tap('#plugin');
  await waitFor(`${inPlug('#pb')}?.textContent === 'p:0'`);
  assert.equal(await evalOn(`typeof document.querySelector('#plug').contentWindow.__pluginRan`), 'undefined');
  // WebKit(iPad·iPhone)은 sandbox iframe 안에서 부모가 단 이벤트 처리기를 실행하지 않으므로 sandbox를 걸지 않는다.
  // 스크립트는 서버 에이전트가 애초에 보내지 않는다(위 __pluginRan 검사).
  assert.equal(await evalOn(`document.querySelector('#plug').hasAttribute('sandbox')`), false);
});

test('플러그인 iframe 안을 누르면 서버 iframe에서 클릭되고 결과가 돌아옴', async () => {
  await tapInPlug('#pb');
  await waitFor(`${inPlug('#pb')}.textContent === 'p:1'`);
});

test('플러그인 iframe 안에서 한글 입력 후 Enter', async () => {
  await tapInPlug('#pi');
  await tab.send('Input.insertText', { text: '플러그인' });
  await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await waitFor(`${inPlug('#pl li')}?.textContent === 'pm:플러그인'`);
});

test('플러그인의 confirm()이 폰에 뜨고, 폰의 답이 서버로 돌아감', async () => {
  await tapInPlug('#pc');
  await waitFor(`${inPlug('#pc')}.textContent === 'yes'`);
});

test('폰을 새로 열어도 플러그인 iframe 내용이 복원됨', async () => {
  await tab.send('Page.reload');
  await waitFor(`${inPlug('#pb')}?.textContent === 'p:1'`);
});

test('플러그인 창에 가려진 아래 화면 요소는 클릭 요청이 와도 누르지 않음', async () => {
  // iPad 크롬에서 플러그인 안을 누른 것이 최상위 클릭으로 와서, 가려진 리수 버튼이 눌리던 문제
  const i = await mirror.evaluate(`__parlor.idOf(document.querySelector('#b'))`);
  const r = await fetch(`http://127.0.0.1:${mirror.port}/__parlor/event`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-parlor-sid': mirror.sid, cookie: await loginCookie() }, body: JSON.stringify({ f: 'top', type: 'click', i }),
  });
  assert.equal(r.status, 204);
  await new Promise((res) => setTimeout(res, 300));
  assert.equal(await mirror.evaluate(`document.querySelector('#b').textContent`), 'count:2');
});

test('플러그인 창을 닫으면 폰에서도 사라지고 아래 화면을 다시 누를 수 있음', async () => {
  await tapInPlug('#px');
  await waitFor(`document.querySelector('#plug') === null`);
  await tap('#b');
  await waitFor(`document.querySelector('#b').textContent === 'count:3'`);
});

// 폰 미러의 안내 화면(파일 선택·받기·복사 알림)
const ui = (sel) => `document.querySelector('#__parlor-ui')?.shadowRoot?.querySelector(${JSON.stringify(sel)})`;

test('누른 위치 그대로 서버에서 누름(요소 가운데가 아니라)', async () => {
  const p = await evalOn(`(() => { const r = document.querySelector('#pad').getBoundingClientRect(); return { x: r.left + 260, y: r.top + 30 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await tab.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
  }
  await waitFor(`document.querySelector('#padcount').textContent === 'pad:1'`);
});

test('파일 가져오기: 서버의 파일 창 대신 폰에서 고른 파일이 들어감', async () => {
  await tap('#pick');
  await waitFor(`!!${ui('input[type=file]')}`);
  const file = path.join(os.tmpdir(), 'parlor-a.txt');
  writeFileSync(file, '안녕 파일');
  const { result } = await tab.send('Runtime.evaluate', { expression: ui('input[type=file]') });
  await tab.send('DOM.getDocument');
  await tab.send('DOM.setFileInputFiles', { files: [file], objectId: result.objectId });
  await waitFor(`document.querySelector('#picked').textContent === 'parlor-a.txt:안녕 파일'`);
});

test('파일을 고르는 사이 창이 초점을 받아도 취소되지 않고, 정말 취소하면 리스가 앎', async () => {
  const boxInput = ui('input[type=file]');
  await tap('#pickf');
  await waitFor(`!!${boxInput}`);
  await mirror.evaluate(`window.dispatchEvent(new Event('focus'))`);
  await new Promise((r) => setTimeout(r, 200));
  const file = path.join(os.tmpdir(), 'parlor-a.txt');
  writeFileSync(file, '안녕 파일');
  const { result } = await tab.send('Runtime.evaluate', { expression: boxInput });
  await tab.send('DOM.getDocument');
  await tab.send('DOM.setFileInputFiles', { files: [file], objectId: result.objectId });
  await waitFor(`document.querySelector('#picked').textContent === '받음:parlor-a.txt'`);
  await waitFor(`!${boxInput}`);
  await tap('#pickf');
  await waitFor(`!!${boxInput}`);
  await evalOn(`${ui('#file .x')}.click()`);
  await waitFor(`document.querySelector('#picked').textContent === '취소됨'`);
});

test('처음 접속하면 Dusk Atelier 설치 안내가 뜨고, 닫으면 다시 안 뜸', async () => {
  await waitFor(`!!${ui('#duskhint')}`);
  await evalOn(`${ui('#duskhint .x')}.click()`);
  await waitFor(`!${ui('#duskhint')}`);
  await new Promise((r) => setTimeout(r, 300));
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#b')`);
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(await evalOn(`!!${ui('#duskhint')}`), false);
});

test('플러그인(.js) 파일 창에서 "Dusk Atelier 최신판 넣기"를 누르면 서버가 받아 넣음', async () => {
  await tap('#pickjs');
  await waitFor(`!!${ui('#dusk')}`);
  await evalOn(`${ui('#dusk')}.click()`);
  await waitFor(`document.querySelector('#picked').textContent === 'dusk_atelier.js://@name dusk_atelier'`);
  await waitFor(`!${ui('#dusk')}`);
  assert.equal(await evalOn(`!!${ui('#duskhint')}`), false); // 설치했으면 안내도 닫힘
});

test('.js가 아닌 파일 창에는 Dusk 버튼이 없음', async () => {
  await tap('#pick');
  await waitFor(`!!${ui('input[type=file]')}`);
  assert.equal(await evalOn(`!!${ui('#dusk')}`), false);
  await evalOn(`${ui('#file .x')}.click()`);
});

test('파일 내보내기: 서버에서 받은 파일을 폰에서 받을 수 있음', async () => {
  await tap('#save');
  await waitFor(`!!${ui('a[download]')}`);
  const got = await evalOn(`(async () => { const a = ${ui('a[download]')}; const r = await fetch(a.href); return { text: await r.text(), cd: r.headers.get('content-disposition'), name: a.getAttribute('download') }; })()`);
  assert.equal(got.text, '다운로드 내용');
  assert.equal(got.name, '결과.txt');
  assert.match(got.cd, /attachment/);
});

test('복사: 서버에서 복사한 글이 폰으로 옴', async () => {
  await evalOn(`${ui('#list')}.replaceChildren()`); // 앞 시험이 띄운 '파일 받기' 상자가 단추를 가리지 않게
  await tap('#copy');
  await waitFor(`(${ui('#clip')}?.textContent || '').includes('복사-123')`);
});

test('드래그로 순서 바꾸기: 폰에서 끌면 서버에서 실제 드래그 앤 드롭', async () => {
  // 앞 시험이 띄운 안내 상자(파일 받기 등)를 닫는다
  await evalOn(`document.querySelector('#__parlor-ui')?.shadowRoot?.getElementById('list')?.replaceChildren()`);
  const c = async (sel) => evalOn(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const a = await c('#d1');
  const b = await c('#d2');
  await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x, y: a.y });
  await tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a.x, y: a.y, button: 'left', buttons: 1, clickCount: 1 });
  for (let k = 1; k <= 6; k++) {
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x, y: a.y + ((b.y + 8 - a.y) * k) / 6, button: 'left', buttons: 1 });
    await new Promise((r) => setTimeout(r, 30));
  }
  await tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y + 8, button: 'left', buttons: 0, clickCount: 1 });
  await waitFor(`document.querySelector('#dorder').textContent === 'BA'`);
});

test('서식 편집기(contenteditable)에 친 글자가 서버로 감', async () => {
  await evalOn(`document.querySelector('#ce').focus()`);
  await tab.send('Input.insertText', { text: '편집됨' });
  await waitFor(`document.querySelector('#ceout').textContent === '편집됨'`);
  await evalOn(`document.querySelector('#ce').blur()`);
});

test('우클릭 메뉴(contextmenu)가 서버로 감', async () => {
  const p = await evalOn(`(() => { const r = document.querySelector('#ctx').getBoundingClientRect(); return { x: r.left + 20, y: r.top + 10 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await tab.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'right', clickCount: 1 });
  }
  await waitFor(`document.querySelector('#ctxout').textContent === 'ctx:1'`);
});

test('길게 누르기는 서버에서 우클릭(contextmenu)', async () => {
  const p = await evalOn(`(() => { const r = document.querySelector('#ctx').getBoundingClientRect(); return { x: r.left + 20, y: r.top + 10 }; })()`);
  await tab.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  try {
    await tab.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
    await new Promise((r) => setTimeout(r, 800));
    await tab.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await waitFor(`document.querySelector('#ctxout').textContent === 'ctx:2'`);
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(await evalOn(`document.querySelector('#ctxout').textContent`), 'ctx:2'); // 한 번만
  } finally {
    await tab.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  }
});

test('새 창(window.open)은 폰에서 열 수 있는 링크로 옴', async () => {
  await tap('#win');
  await waitFor(`(${ui('a[target=_blank]')}?.href || '').endsWith('/newpage')`);
});

test('알림(Notification)이 폰 안내 화면에 뜸', async () => {
  await tap('#noti');
  await waitFor(`(document.querySelector('#__parlor-ui')?.shadowRoot?.textContent || '').includes('응답 도착')`);
});

test('안내 상자는 화면 아래(채팅 입력줄 자리)를 가리지 않음', async () => {
  // 알림 시험에서 띄운 상자가 남아 있는 상태
  await waitFor(`(document.querySelector('#__parlor-ui')?.shadowRoot?.getElementById('list')?.children.length || 0) > 0`);
  assert.notEqual(await evalOn(`document.elementFromPoint(innerWidth / 2, innerHeight - 20)?.id`), '__parlor-ui');
});

test('소리와 TTS는 폰에서 재생하도록 전달됨', async () => {
  await tap('#snd');
  await waitFor(`(window.__parlorLog || []).some((o) => o.op === 'media' && o.action === 'play' && o.src.endsWith('/beep.wav'))`);
  await waitFor(`(window.__parlorLog || []).some((o) => o.op === 'speak' && o.text === '안녕하세요')`);
});

test('캔버스에 그린 그림이 폰에 보임', async () => {
  await tap('#draw');
  await waitFor(`(() => { const c = document.querySelector('#cv'); const d = c.getContext('2d').getImageData(20, 10, 1, 1).data; return d[0] > 200 && d[1] < 60 && d[3] > 200; })()`);
});

// 서버 페이지가 ms 동안 얼마나 길게 멈추는지(가장 긴 틈)
const maxStall = (ms) => mirror.evaluate(`new Promise((ok) => { let last = performance.now(), max = 0; const t = setInterval(() => { const n = performance.now(); max = Math.max(max, n - last); last = n; }, 20); setTimeout(() => { clearInterval(t); ok(Math.round(max)); }, ${ms}); })`);

test('그대로 있는 큰 캔버스는 다시 이미지로 만들지 않음(서버 화면이 멈추지 않음)', async () => {
  // 리수·플러그인 화면처럼 큰 캔버스 여러 개를 한 번만 그려 둔다
  await mirror.evaluate(`(() => { const box = document.createElement('div'); box.id = 'bigbox'; for (let k = 0; k < 4; k++) { const c = document.createElement('canvas'); c.width = c.height = 1600; c.style.cssText = 'width:40px;height:40px'; const g = c.getContext('2d'); const im = g.createImageData(1600, 1600); for (let j = 0; j < im.data.length; j++) im.data[j] = (j * 2654435761) >>> 24; g.putImageData(im, 0, 0); box.appendChild(c); } document.body.appendChild(box); })()`);
  await new Promise((r) => setTimeout(r, 1500)); // 처음 한 번은 보내도 된다
  const stall = await maxStall(3000);
  assert.ok(stall < 250, `서버 화면이 ${stall}ms 멈춤`);
});

test('큰 캔버스가 계속 움직여도 누르기가 빨리 반영됨', async () => {
  await mirror.evaluate(`(() => { document.getElementById('bigbox')?.remove(); const c = document.createElement('canvas'); c.id = 'anim'; c.width = c.height = 1600; c.style.cssText = 'width:40px;height:40px'; document.body.appendChild(c); const g = c.getContext('2d'); let k = 0; window.__anim = setInterval(() => { g.fillStyle = 'hsl(' + (k++ % 360) + ',80%,50%)'; g.fillRect(0, 0, 1600, 1600); for (let j = 0; j < 400; j++) g.fillRect((j * 37 + k) % 1600, (j * 91) % 1600, 30, 30); }, 30); })()`);
  await new Promise((r) => setTimeout(r, 1000));
  const times = [];
  for (let n = 0; n < 4; n++) {
    const before = await mirror.evaluate(`document.querySelector('#b').textContent`);
    const t0 = Date.now();
    await tap('#b');
    await waitFor(`document.querySelector('#b').textContent !== ${JSON.stringify(before)}`);
    times.push(Date.now() - t0);
  }
  await mirror.evaluate(`clearInterval(window.__anim); document.getElementById('anim').remove()`);
  const avg = times.reduce((a, b) => a + b) / times.length;
  assert.ok(avg < 800, `누르기 평균 ${Math.round(avg)}ms (${times.join(', ')})`);
});

test('상태 페이지: 보낸 양·입력 처리 시간·메모리를 보여 줌', async () => {
  const st = await evalOn(`fetch('/__parlor/stats').then((r) => r.json())`);
  assert.ok(st['최근 입력(기다림·처리 ms)'].length > 0);
  assert.match(st['서버 리수 JS 메모리'], /MB$/);
  assert.equal(typeof st['종류별'], 'object');
});

test('호버: 폰에서 마우스를 올리면 서버에서도 올라감', async () => {
  const p = await evalOn(`(() => { const r = document.querySelector('#hov').getBoundingClientRect(); return { x: r.left + 20, y: r.top + 10 }; })()`);
  await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x - 200, y: p.y + 300 });
  await new Promise((r) => setTimeout(r, 100));
  await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
  await waitFor(`document.querySelector('#hovout').textContent === 'hov:1'`);
});

test('클립보드 읽기: 서버 앱의 readText()에 폰에서 붙여넣은 내용이 감', async () => {
  await tap('#paste');
  await waitFor(`!!${ui('textarea')}`);
  await evalOn(`(() => { const t = ${ui('textarea')}; t.value = '붙임-1'; ${ui('button.send')}.click(); })()`);
  await waitFor(`document.querySelector('#pasted').textContent === '붙임-1'`);
});


test('미러는 리수 비밀번호를 물어보고, 맞으면 기억함', async () => {
  const base = `http://127.0.0.1:${mirror.port}`;
  // 로그인 전: 미러 화면 대신 비밀번호 화면, 미러 기능은 401
  assert.match(await (await fetch(base + '/__parlor/')).text(), /id="pw"/);
  assert.equal((await fetch(base + '/__parlor/stream')).status, 401);
  // 틀린 비밀번호
  const bad = await fetch(base + '/__parlor/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'nope' }) });
  assert.equal(bad.status, 401);
  assert.equal(bad.headers.get('set-cookie'), null);
  await new Promise((r) => setTimeout(r, 1100));
  // 맞는 비밀번호 → 쿠키로 기억
  const cookie = await loginCookie();
  assert.match(await (await fetch(base + '/__parlor/', { headers: { cookie } })).text(), /mirror\.js/);
});

test('8자리 코드로 한 번만 연결되고, 틀리면 잠깐 막히고, 연결을 끊을 수 있음', async () => {
  const base = `http://127.0.0.1:${mirror.port}`;
  const send = (path, body, h) => fetch(base + '/__parlor/' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) });
  assert.equal((await send('pair/new', {})).status, 401); // 연결 안 된 기기는 코드를 못 만든다
  const c = await loginCookie();
  const made = await (await send('pair/new', {}, { cookie: c })).json();
  assert.match(made.code, /^[2-9A-HJ-NP-Z]{8}$/);
  assert.match(made.url, new RegExp(`/__parlor/pair#${made.code}\\.[\\w-]{22}\\.ws:127\\.0\\.0\\.1:\\d+$`));
  assert.match(made.svg, /^<svg/);
  assert.equal((await send('pair', { code: 'ZZZZZZZZ' })).status, 401);
  assert.equal((await send('pair', { code: made.code })).status, 429);
  await new Promise((r) => setTimeout(r, 1100));
  // 소문자와 띄어쓰기도 받는다
  const r = await send('pair', { code: made.code.toLowerCase().replace(/^(.{4})/, '$1 '), app: 1, name: '시험 폰' });
  assert.equal(r.status, 200);
  const got = await r.json();
  assert.ok(got.key && got.id && got.pin && got.lan);
  const mine = { cookie: `parlor_session=${got.key}` };
  assert.match(await (await fetch(base + '/__parlor/', { headers: mine })).text(), /mirror\.js/);
  assert.equal((await send('pair', { code: made.code })).status, 401); // 두 번은 안 된다
  const { list } = await (await fetch(base + '/__parlor/devices', { headers: mine })).json();
  const me = list.find((d) => d.me);
  assert.equal(me.name, '시험 폰');
  assert.ok(!JSON.stringify(list).includes(got.key)); // 목록에 열쇠가 새지 않는다
  assert.equal((await send('devices/cut', { id: me.id }, mine)).status, 204);
  assert.equal((await fetch(base + '/__parlor/stream', { headers: mine })).status, 401);
});

test('집 밖에서도 QR 하나로 연결하고 화면을 받음', async () => {
  await new Promise((r) => setTimeout(r, 1100)); // 앞 시험에서 코드를 틀려 잠깐 막혀 있다
  const c = await loginCookie();
  const made = await (await fetch(`http://127.0.0.1:${mirror.port}/__parlor/pair/new`, { method: 'POST', headers: { cookie: c } })).json();
  const [, code, pin, at] = made.url.match(/#(.{8})\.([\w-]{22})\.(.+)$/);
  const p = await farPhone(at.replace('ws:', 'ws://'), pin); // 폰은 QR에 든 것만 안다
  try {
    const body = JSON.stringify({ code, app: 1, name: '밖의 폰' });
    const r = await ask(await p.secure(), `POST /__parlor/pair HTTP/1.0\r\ncontent-type: application/json\r\ncontent-length: ${body.length + 6}\r\n\r\n${body}`);
    assert.equal(r.status, 200);
    const got = JSON.parse(r.body);
    assert.equal(got.pin, pin); assert.equal(got.far, `ws://127.0.0.1:${relay.port}`);
    const w = await ask(await p.secure(), `GET /__parlor/where HTTP/1.0\r\ncookie: parlor_session=${got.key}\r\n\r\n`);
    assert.equal(JSON.parse(w.body).id, got.id);
    assert.equal((await ask(await p.secure(), 'GET /__parlor/where HTTP/1.0\r\n\r\n')).status, 401); // 연결하지 않은 기기
    const s = await p.secure(); let seen = '';
    s.on('data', (d) => { seen += d; }); s.write(`GET /__parlor/stream HTTP/1.1\r\nhost: x\r\ncookie: parlor_session=${got.key}\r\n\r\n`);
    for (let i = 0; i < 100 && !seen.includes('"op":"snap"'); i++) await new Promise((r2) => setTimeout(r2, 50));
    assert.match(seen, /"op":"snap"/);
  } finally { p.close(); }
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#b')`);
});

test('같은 포트에서 암호화 연결을 받고, 인증서 지문이 QR의 것과 같음', async () => {
  const c = await loginCookie();
  const { url } = await (await fetch(`http://127.0.0.1:${mirror.port}/__parlor/pair/new`, { method: 'POST', headers: { cookie: c } })).json();
  const got = await new Promise((ok, no) => {
    const rq = https.get({ host: '127.0.0.1', port: mirror.port, path: '/__parlor/', headers: { cookie: c }, rejectUnauthorized: false, agent: false }, (r) => {
      const raw = r.socket.getPeerCertificate().raw; let b = '';
      r.on('data', (d) => { b += d; }).on('end', () => ok({ b, pin: createHash('sha256').update(raw).digest().subarray(0, 16).toString('base64url') }));
    });
    rq.on('error', no);
  });
  assert.match(got.b, /mirror\.js/);
  assert.equal(got.pin, url.match(/#.{8}\.([\w-]{22})/)[1]);
});

test('QR 그림: 크기와 찾기 무늬가 맞고, 너무 긴 글은 거절', () => {
  const m = qr('http://192.168.0.13:7777/__parlor/pair#K7P2M9XQ.abcdefghijklmnopqrstuv');
  assert.equal(m.length, 37);
  for (const [x, y] of [[0, 0], [30, 0], [0, 30]]) assert.equal(m[y].slice(x, x + 7).map(Number).join(''), '1111111');
  // ZXing으로 읽어 확인한 그림과 같아야 한다
  assert.equal(createHash('sha1').update(m.flat().map(Number).join('')).digest('hex'), '74515750d474fa030ed1284c5b1515f72fb0ce46');
  assert.throws(() => qr('x'.repeat(300)));
});

test('/__parlor 밖의 주소는 리수로 그대로 넘어감(POST 본문 포함), 로그인 안 한 사람에겐 서버 쿠키를 안 붙임', async () => {
  const base = `http://127.0.0.1:${mirror.port}`;
  const r = await (await fetch(base + '/echo', { method: 'POST', body: 'hello', headers: { cookie: 'mine=1' } })).json();
  assert.deepEqual(r, { m: 'POST', b: 'hello', cookie: 'mine=1' });
  // 리스바드 HttpOnly 세션 쿠키로 지킨 파일: 그냥 들어오면 막히고, 미러 로그인한 기기는 서버 Chrome 쿠키로 받음
  assert.equal((await fetch(base + '/secure.png')).status, 401);
  assert.equal((await fetch(base + '/secure.png', { headers: { cookie: await loginCookie() } })).status, 200);
});

test('웹소켓(Upgrade) 요청도 리수로 이어 줌', async () => {
  const sock = net.connect(mirror.port, '127.0.0.1');
  await new Promise((r) => sock.once('connect', r));
  sock.write('GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
  let got = '';
  sock.on('data', (d) => { got += d; if (got.includes('\r\n\r\n') && !got.includes('ping')) sock.write('ping'); });
  const end = Date.now() + 5000;
  while (!got.endsWith('ping') && Date.now() < end) await new Promise((r) => setTimeout(r, 30));
  sock.destroy();
  assert.match(got, /^HTTP\/1\.1 101/);
  assert.ok(got.endsWith('ping'));
});

test('다른 폰이 접속하면 이전 폰은 멈추고, "여기서 다시 열기"나 앱 다시 켜기로 되찾음', async () => {
  // 두 번째 폰(같은 Chrome의 새 탭)
  const tab2 = await openPage(phoneCdp);
  const { targetId } = tab2;
  const ev2 = async (expr) => (await tab2.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
  const wait2 = async (expr, ms = 8000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (await ev2(expr)) return; await new Promise((r) => setTimeout(r, 50)); }
    throw new Error('시간 초과(폰2): ' + expr);
  };
  const kicked = `!!document.querySelector('#__parlor-ui')?.shadowRoot?.querySelector('#kicked')`;
  try {
    await tab2.send('Page.navigate', { url: `http://127.0.0.1:${mirror.port}/__parlor/` });
    await wait2(`!!document.querySelector('#b')`);
    // 이전 폰은 멈춤 안내가 뜨고, 자동 재연결로 다시 빼앗지 않음
    await waitFor(kicked);
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(await ev2(kicked), false);
    // 이전 폰의 입력은 서버가 받지 않음
    const before = await mirror.evaluate(`document.querySelector('#b').textContent`);
    const st = await evalOn(`fetch('/__parlor/event', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t: 'click', id: 1 }) }).then((r) => r.status)`);
    assert.equal(st, 409);
    // 새 폰은 정상 동작
    const n = Number(before.split(':')[1]);
    const p = await ev2(`(() => { const r = document.querySelector('#b').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await tab2.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await wait2(`document.querySelector('#b').textContent === 'count:${n + 1}'`);
    // 이전 폰에서 "여기서 다시 열기" → 되찾고, 새 폰이 멈춤
    await evalOn(`document.querySelector('#__parlor-ui').shadowRoot.querySelector('#kicked button').click()`);
    await waitFor(`!!document.querySelector('#b') && !(${kicked})`);
    await wait2(kicked);
    await tap('#b');
    await waitFor(`document.querySelector('#b').textContent === 'count:${n + 2}'`);
    // 멈춘 폰도 앱을 다시 켜면(화면이 다시 보이면) 누르지 않아도 이어받는다
    await ev2(`document.dispatchEvent(new Event('visibilitychange'))`);
    await wait2(`!!document.querySelector('#b') && !(${kicked})`);
    await waitFor(kicked);
    await tab.send('Page.reload');
    await waitFor(`!!document.querySelector('#b') && !(${kicked})`);
  } finally {
    await phoneCdp.send('Target.closeTarget', { targetId }).catch(() => {});
  }
});

test('화면 연결이 잠깐 끊긴 폰의 입력은 받고, 모르는 폰의 입력은 받지 않음', async () => {
  const cookie = await loginCookie();
  const at = async (p, sid) => (await fetch(`http://127.0.0.1:${mirror.port}/__parlor/${p}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-parlor-sid': sid }, body: '{}' })).status;
  const ac = new AbortController();
  const r = await fetch(`http://127.0.0.1:${mirror.port}/__parlor/stream`, { headers: { cookie }, signal: ac.signal });
  const sid = JSON.parse(new TextDecoder().decode((await r.body.getReader().read()).value).match(/data: (.+)/)[1]).sid;
  assert.equal(await at('alive', sid), 204);
  ac.abort(); // 앱이 뒤로 가거나 와이파이가 바뀐 것처럼 끊는다
  for (let i = 0; i < 40 && (await at('alive', sid)) === 204; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(await at('alive', sid), 409);
  assert.equal(await at('resnap', sid), 204);
  assert.equal(await at('resnap', 'x'), 409);
  await tab.send('Page.reload').catch(() => {}); // 폰 화면이 스스로 새로 여는 중이면 거절된다
  await waitFor(`!!document.querySelector('#b')`);
});

test('nginx 같은 앞단 서버가 화면 스트림을 모아 두지 않도록 알림', async () => {
  // nginx는 X-Accel-Buffering: no를 보면 그 응답만 버퍼링을 끈다(설정 파일을 안 고쳐도 됨).
  // no-transform은 앞단 서버가 압축하느라 스트림을 붙잡지 않게 한다.
  const ac = new AbortController();
  const r = await fetch(`http://127.0.0.1:${mirror.port}/__parlor/stream`, { signal: ac.signal, headers: { 'x-forwarded-for': '1.2.3.4', cookie: await loginCookie() } });
  try {
    assert.equal(r.headers.get('x-accel-buffering'), 'no');
    assert.match(r.headers.get('cache-control') || '', /no-transform/);
  } finally {
    ac.abort();
  }
});

test('긴 모양 글은 이름만 보내고, 폰은 한 번만 받아 다시 씀', async () => {
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#b')`);
  const css = (c) => `#lg{color:${c}}` + '/* 긴 모양 글 */'.repeat(1500);
  await mirror.evaluate(`(() => { const s = document.createElement('style'); s.id = 'ls'; s.textContent = ${JSON.stringify(css('rgb(1, 2, 3)'))}; document.head.append(s); const d = document.createElement('div'); d.id = 'lg'; d.textContent = '글'; document.body.append(d); })()`);
  await waitFor(`!!document.querySelector('#lg')`);
  // 글보다 모양이 늦게 오지 않는다
  assert.equal(await evalOn(`getComputedStyle(document.querySelector('#lg')).color`), 'rgb(1, 2, 3)');
  assert.equal(await evalOn(`document.querySelector('#ls').textContent.length`), css('rgb(1, 2, 3)').length);
  const got = `performance.getEntriesByType('resource').filter((e) => e.name.includes('__parlor/text')).map((e) => e.transferSize)`;
  assert.ok((await evalOn(got)).length >= 1);
  // 다시 열면 저장해 둔 것을 쓴다(인터넷으로 받은 양 0)
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#lg') && getComputedStyle(document.querySelector('#lg')).color === 'rgb(1, 2, 3)'`);
  const again = await evalOn(got);
  assert.ok(again.length >= 1 && again.every((n) => n === 0), JSON.stringify(again));
  // 바뀌면 새 것이 온다. 바로 뒤에 온 변화도 순서대로 보인다
  await mirror.evaluate(`document.querySelector('#ls').textContent = ${JSON.stringify(css('rgb(4, 5, 6)'))}; 1`);
  await mirror.evaluate(`document.querySelector('#lg').textContent = '다음'; 1`);
  await waitFor(`document.querySelector('#lg').textContent === '다음'`);
  assert.equal(await evalOn(`getComputedStyle(document.querySelector('#lg')).color`), 'rgb(4, 5, 6)');
  await mirror.evaluate(`document.querySelector('#ls').remove(); document.querySelector('#lg').remove()`);
  // 로그인하지 않으면 못 받고, 이 방식을 모르는 옛 화면에는 글을 그대로 보낸다
  assert.equal((await fetch(`http://127.0.0.1:${mirror.port}/__parlor/text?h=x`)).status, 401);
});

test('화면 밖 그림은 받지 않고 서버가 미리 줄여 두며, 다음에는 원본을 다시 읽지 않음', async () => {
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#b')`);
  PICS['/w1.png'] = makePng(401, 601); PICS['/w2.png'] = makePng(402, 602);
  await mirror.evaluate(`(() => { const d = document.createElement('div'); d.id = 'wm'; d.innerHTML = '<div style="height:6000px"></div><img src="/w1.png" style="width:60px;height:90px"><img src="/w2.png" style="width:60px;height:90px">'; document.body.append(d); })()`);
  await waitFor(`document.querySelectorAll('#wm img').length === 2`);
  const cookie = await loginCookie();
  const made = async () => Number(/(\d+)장/.exec((await (await fetch(`http://127.0.0.1:${mirror.port}/__parlor/stats`, { headers: { cookie } })).json())['그림(켠 뒤로)'])[1]);
  const was = await made();
  for (let i = 0; i < 60 && await made() < was + 2; i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(await made() >= was + 2, '미리 줄임');
  const got = `performance.getEntriesByType('resource').filter((e) => /\\/w[12]\\.png/.test(e.name)).length`;
  assert.equal(await evalOn(got), 0); // 폰은 아직 받지 않았다
  // 원본이 없어져도 만들어 둔 것으로 바로 답한다
  delete PICS['/w1.png']; delete PICS['/w2.png'];
  await evalOn(`document.querySelector('#wm img').scrollIntoView(); 1`);
  await waitFor(`[...document.querySelectorAll('#wm img')].every((i) => i.naturalWidth > 0 && i.naturalWidth < 300)`);
  await mirror.evaluate(`document.querySelector('#wm').remove()`);
});

test('뒤에 있는 동안 잇기에 실패했어도 돌아오면 쉬지 않고 바로 이음', async () => {
  // 안드로이드는 앱이 뒤로 가면 인터넷을 끊는다. CUT이면 새로 잇는 것이 모두 실패한다
  const { identifier } = await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const E = EventSource; window.ES = []; window.EventSource = class extends E {
    constructor(u) { super(window.CUT ? '/__parlor/none' : u); ES.push(this); this.addEventListener('hello', () => { ES.ok = performance.now(); }); } }; })()` });
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#b') && ES.ok > 0`);
  await evalOn(`window.CUT = true; ES.ok = 0; ES.at(-1).dispatchEvent(new Event('error')); 1`);
  await waitFor('ES.length >= 6'); // 여러 번 실패해 1초씩 쉬는 중
  const took = await evalOn(`(async () => { window.CUT = false; const t = performance.now(); document.dispatchEvent(new Event('visibilitychange')); while (!ES.ok && performance.now() - t < 3000) await new Promise((r) => setTimeout(r, 5)); return ES.ok ? ES.ok - t : -1; })()`);
  assert.ok(took >= 0 && took < 300, `돌아온 뒤 ${Math.round(took)}ms`);
  await tab.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#b')`);
});

test('서버가 새로워지면 떠 있던 화면도 저절로 새로 열림', async () => {
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#b')`);
  // 옛 화면 코드가 이으면 '새로 고침' 표를 받는다. 지금 코드에는 가지 않는다
  const first = (u) => evalOn(`(async () => { const c = new AbortController(); const r = await fetch('${u}', { signal: c.signal }); const d = r.body.getReader(), t = new TextDecoder(); let s = ''; while (!s.includes('"snap"')) s += t.decode((await d.read()).value, { stream: true }); c.abort(); return s; })()`);
  assert.match(await first('/__parlor/stream'), /"refresh"/);
  assert.doesNotMatch(await first('/__parlor/stream?v=2'), /"refresh"/);
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#b')`);
});

test('폰으로 가는 화면 내용과 글 파일을 압축해 보내되 바로바로 도착함', async () => {
  const cookie = await loginCookie();
  const get = (path, enc) => new Promise((ok, no) => {
    http.get({ host: '127.0.0.1', port: mirror.port, path, headers: { cookie, ...(enc ? { 'accept-encoding': enc } : {}) } }, ok).on('error', no);
  });
  for (const [enc, name, open] of [['gzip, br', 'br', zlib.createBrotliDecompress], ['gzip', 'gzip', zlib.createGunzip]]) {
  const r = await get('/__parlor/stream', enc);
  try {
    assert.equal(r.headers['content-encoding'], name);
    const un = r.pipe(open());
    un.on('error', () => {});
    let got = '';
    un.on('data', (d) => { got += d; });
    const seen = async (s) => { const t0 = Date.now(); while (!got.includes(s)) { if (Date.now() - t0 > 5000) throw new Error('시간 초과: ' + s); await new Promise((k) => setTimeout(k, 5)); } return Date.now() - t0; };
    await seen('"op":"snap"');
    for (let i = 0; i < 5; i++) {
      await mirror.evaluate(`document.body.setAttribute('data-gz', 'gz-${i}')`);
      assert.ok(await seen(`gz-${i}`) < 1000, '모아 두지 않고 바로 나옴');
    }
    await mirror.evaluate(`document.body.removeAttribute('data-gz')`);
  } finally { r.destroy(); }
  }
  // 압축을 모르는 쪽에는 그대로 보낸다
  const plain = await get('/__parlor/stream');
  assert.equal(plain.headers['content-encoding'], undefined);
  plain.destroy();
  const css = await get('/big.css', 'gzip');
  assert.equal(css.headers['content-encoding'], 'gzip');
  let n = 0; let text = '';
  css.on('data', (d) => { n += d.length; });
  for await (const d of css.pipe(zlib.createGunzip())) text += d;
  assert.equal(text, BIG_CSS);
  assert.ok(n < BIG_CSS.length / 5);
  const raw = await get('/big.css');
  assert.equal(raw.headers['content-encoding'], undefined);
  assert.equal(raw.headers['content-length'], String(BIG_CSS.length));
  raw.destroy();
});

test('그림은 WebP로 줄여 보내고, 움직이는 그림과 원본을 받는 요청은 그대로 둠', async () => {
  const cookie = await loginCookie();
  const get = async (path, headers) => {
    const r = await new Promise((ok, no) => { http.get({ host: '127.0.0.1', port: mirror.port, path, headers: { cookie, ...headers } }, ok).on('error', no); });
    const parts = []; for await (const d of r) parts.push(d);
    return { status: r.statusCode, h: r.headers, body: Buffer.concat(parts) };
  };
  const img = { accept: 'image/webp,image/*,*/*;q=0.5', 'sec-fetch-dest': 'image' };
  const a = await get('/pic.png', img);
  assert.equal(a.h['content-type'], 'image/webp');
  assert.ok(a.body.length < PICS['/pic.png'].length / 4, `${PICS['/pic.png'].length} → ${a.body.length}`);
  assert.equal(a.h['content-length'], String(a.body.length));
  // 같은 그림을 이미 가진 폰에는 다시 보내지 않는다
  const again = await get('/pic.png', { ...img, 'if-none-match': a.h.etag });
  assert.equal(again.status, 304);
  assert.equal(again.body.length, 0);
  // 보이는 자리의 크기를 알려 주면 거기에 맞춘다. 폭과 높이 중 하나는 꼭 그 크기가 된다
  const { sizeOf } = await import('../src/images.mjs');
  const [w, h] = sizeOf((await get('/huge.png?__p=160x96', img)).body);
  assert.ok(w === 160 && h === 240, `${w}x${h}`);
  assert.deepEqual(sizeOf((await get('/huge.png?__p=0x96', img)).body), [64, 96]);
  // 원본 그대로: 움직이는 PNG, 새 탭에서 연 그림, WebP를 모르는 브라우저, 로그인 안 한 요청
  assert.ok((await get('/anim.png', img)).body.equals(PICS['/anim.png']));
  assert.ok((await get('/pic.png', { ...img, 'sec-fetch-dest': 'document' })).body.equals(PICS['/pic.png']));
  assert.ok((await get('/pic.png', { ...img, accept: 'image/png' })).body.equals(PICS['/pic.png']));
  assert.ok((await get('/pic.png', { ...img, cookie: '' })).body.equals(PICS['/pic.png']));
});

test('움직이는 그림은 움직임과 시간을 살린 채 줄이고, 끝이 잘린 그림도 줄임', async () => {
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#b')`);
  const got = await evalOn(`(async () => {
    const b = await new Promise((ok) => { const i = new Image(); i.onload = i.onerror = () => ok(i); i.src = '/cut.png?__p=120x180'; });
    const m = await new Promise((ok) => { const i = new Image(); i.onload = i.onerror = () => ok(i); i.src = '/moving.png?__p=200x300'; });
    const size = (n) => performance.getEntriesByType('resource').filter((e) => e.name.includes(n)).at(-1)?.encodedBodySize;
    return { cut: [b.naturalWidth, size('/cut.png')], moving: [m.naturalWidth, size('/moving.png')] };
  })()`);
  assert.equal(got.cut[0], 120);
  assert.ok(got.cut[1] < PICS['/cut.png'].length / 10, `${PICS['/cut.png'].length} → ${got.cut[1]}`);
  assert.equal(got.moving[0], 200);
  assert.ok(got.moving[1] < PICS['/moving.png'].length / 10, `${PICS['/moving.png'].length} → ${got.moving[1]}`);
  // 장면 수와 시간, 달라진 곳
  const cookie = await loginCookie();
  const r = await new Promise((ok, no) => { http.get({ host: '127.0.0.1', port: mirror.port, path: '/moving.png?__p=200x300', headers: { cookie, accept: 'image/webp,*/*', 'sec-fetch-dest': 'image' } }, ok).on('error', no); });
  const parts = []; for await (const d of r) parts.push(d);
  const w = Buffer.concat(parts), ms = [], spots = [];
  for (let p = 12; p + 8 <= w.length;) { const n = w.readUInt32LE(p + 4); if (w.toString('latin1', p, p + 4) === 'ANMF') { ms.push(w.readUIntLE(p + 20, 3)); spots.push([w.readUIntLE(p + 14, 3) + 1, w.readUIntLE(p + 17, 3) + 1]); } p += 8 + n + (n & 1); }
  assert.deepEqual(ms, [100, 200, 300, 400]);
  assert.deepEqual(spots[0], [200, 300]);
  assert.ok(spots.slice(1).every(([x, y]) => x <= 90 && y <= 45), JSON.stringify(spots));
});

test('폰 화면보다 큰 그림은 화면에 맞춰 줄이고, 그림 만드는 탭이 리스 화면을 가리지 않음', async () => {
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#b')`);
  // 크기가 정해지지 않은 자리: 화면을 가득 덮어도 모자라지 않는 크기까지만 줄인다
  await mirror.evaluate(`(() => { const i = new Image(); i.id = 'hg'; i.src = '/huge.png'; i.style.objectFit = 'none'; document.body.prepend(i); })()`);
  await waitFor(`document.querySelector('#hg')?.naturalWidth > 0`);
  const [w, need] = await evalOn(`(() => { const d = Math.min(Math.max(devicePixelRatio, 1), 3), s = Math.min(screen.width, screen.height), l = Math.max(screen.width, screen.height); return [document.querySelector('#hg').naturalWidth, Math.round(1200 * Math.min(1, Math.max(s * d / 1200, l * d / 1800)))]; })()`);
  assert.equal(w, need);
  assert.ok(w < 1200, `줄어야 시험이 됨: ${w}`);
  assert.equal(await mirror.evaluate('document.visibilityState'), 'visible');
  assert.ok(await mirror.evaluate(`new Promise((ok) => { let n = 0; const t = performance.now(); const f = () => { if (++n > 20) ok(performance.now() - t < 2000); else requestAnimationFrame(f); }; f(); })`));
  await mirror.evaluate(`document.querySelector('#hg').remove()`);
});

test('작은 자리에는 작은 그림을 받고, 펼치면 큰 것으로 바꾸고, 다시 그려도 새로 받지 않음', async () => {
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#b')`);
  const put = (html) => mirror.evaluate(`(() => { let d = document.querySelector('#pc'); if (!d) { d = document.createElement('div'); d.id = 'pc'; document.body.prepend(d); } d.innerHTML = ${JSON.stringify(html)}; })()`);
  const html = '<img id="p1" src="/huge.png" alt="설명" style="width:40px;height:60px"><div id="p2" style="width:50px;height:50px;background:url(&quot;/pic.png&quot;) center / cover"></div>';
  await put(html);
  await waitFor(`document.querySelector('#p1')?.naturalWidth > 0 && /__p=/.test(document.querySelector('#p2')?.style.backgroundImage)`);
  const d = await evalOn('Math.min(devicePixelRatio, 3)');
  assert.ok(await evalOn(`document.querySelector('#p1').naturalWidth`) <= 40 * d * 2.5);
  assert.equal(await evalOn(`document.querySelector('#p1').alt`), '설명');
  // 화면을 통째로 다시 그려도 인터넷으로 다시 받지 않는다
  const sent = `performance.getEntriesByType('resource').filter((e) => /huge|pic\\.png/.test(e.name) && e.transferSize > 300).length`;
  const was = await evalOn(sent);
  await put(html.replace('id="p1"', 'id="p1" class="again"'));
  await waitFor(`document.querySelector('#p1.again')?.naturalWidth > 0`);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await evalOn(sent), was);
  // 펼치면 큰 그림
  await mirror.evaluate(`(() => { const i = document.querySelector('#p1'); i.style.cssText = 'width:300px;height:450px'; })()`);
  await waitFor(`document.querySelector('#p1').naturalWidth >= ${Math.min(1200, 300) * 0.9}`);
  // 그림을 다른 것으로 바꾸거나 떼어도 따라간다
  await mirror.evaluate(`document.querySelector('#p1').src = '/pic.png'; document.querySelector('#p2').style.background = 'red'; 1`);
  await waitFor(`/pic/.test(document.querySelector('#p1').currentSrc) && !document.querySelector('#p2').style.backgroundImage.includes('url')`);
  await mirror.evaluate(`document.querySelector('#pc').remove()`);
});

test('큰 그림을 여럿 받는 동안에도 누르면 바로 답하고 다시 잇지 않음', async () => {
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#b')`);
  await mirror.evaluate(`(() => { const d = document.createElement('div'); d.id = 'sl'; d.style.cssText = 'position:fixed;left:0;top:0;z-index:99;background:#fff'; d.innerHTML = '<button id="slb" style="width:120px;height:50px">0</button>' + Array.from({ length: 9 }, (_, i) => '<img src="/slow/' + i + '.png" style="width:30px;height:40px">').join(''); document.body.append(d); d.firstChild.onclick = (e) => { e.target.textContent = +e.target.textContent + 1; }; })()`);
  await waitFor(`document.querySelectorAll('#sl img').length === 9`);
  await evalOn(`window.offs = 0; window.offT = setInterval(() => { const o = document.querySelector('#__parlor-ui')?.shadowRoot?.querySelector('#off'); if (o && !o.hidden) window.offs++; }, 20); 1`);
  await new Promise((r) => setTimeout(r, 300));
  for (let i = 1; i <= 4; i++) {
    await tap('#slb');
    await waitFor(`document.querySelector('#slb').textContent === '${i}'`, 1000);
    await new Promise((r) => setTimeout(r, 150));
  }
  await waitFor(`[...document.querySelectorAll('#sl img')].every((i) => i.naturalWidth > 0)`, 12000);
  // 한 번에 받는 수
  const most = await evalOn(`(() => { const l = performance.getEntriesByType('resource').filter((e) => /slow/.test(e.name) && e.transferSize > 0); return Math.max(...l.map((a) => l.filter((b) => b.startTime <= a.startTime && b.responseEnd > a.startTime + 1).length)); })()`);
  assert.ok(most <= 3, `한 번에 ${most}장`);
  assert.equal(await evalOn(`clearInterval(window.offT), window.offs`), 0);
  await mirror.evaluate(`document.querySelector('#sl').remove()`);
});

test('서버 화면은 그리지 않되(투명) 폰에는 그 스타일이 가지 않음', async () => {
  // 바로 앞 시험이 스트림을 가져가 폰이 끊겨 있으므로 새로 연다
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#b')`);
  assert.equal(await mirror.evaluate('getComputedStyle(document.documentElement).opacity'), '0');
  assert.equal(await evalOn('getComputedStyle(document.documentElement).opacity'), '1');
  // 앱이 스타일 목록을 통째로 바꿔도 다시 투명해진다
  await mirror.evaluate('document.adoptedStyleSheets = []');
  await new Promise((r) => setTimeout(r, 1300));
  assert.equal(await mirror.evaluate('getComputedStyle(document.documentElement).opacity'), '0');
});

test('답변이 이어질 때 메시지를 통째로 갈아 끼워도 폰은 같은 노드를 두고 글자만 이어 붙임', async () => {
  await mirror.evaluate(`(() => { const d = document.createElement('div'); d.id = 'st'; d.innerHTML = '<p class="a">안녕</p>'; document.body.append(d); })()`);
  await waitFor(`document.querySelector('#st p')?.textContent === '안녕'`);
  await evalOn(`window.keepP = document.querySelector('#st p'); 1`);
  await mirror.evaluate(`document.querySelector('#st').innerHTML = '<p class="b">안녕하세요</p><p>둘째</p>'`);
  await waitFor(`document.querySelector('#st').innerHTML === '<p class="b">안녕하세요</p><p>둘째</p>'`);
  assert.equal(await evalOn(`document.querySelector('#st p') === window.keepP`), true);
  // 물려받은 노드를 눌러도 서버의 새 노드가 눌린다
  await mirror.evaluate(`(() => { const st = document.querySelector('#st'); st.style.cssText = 'position:fixed;left:0;top:0;z-index:99;background:#fff'; st.innerHTML = '<p class="b">누르기</p>'; st.firstChild.onclick = () => { st.firstChild.textContent = '눌림'; }; })()`);
  await waitFor(`document.querySelector('#st p').textContent === '누르기'`);
  await tap('#st p');
  await waitFor(`document.querySelector('#st p').textContent === '눌림'`);
  await mirror.evaluate(`document.querySelector('#st').remove()`);
});

test('메시지 상자를 통째로 버리고 몇 번에 나눠 다시 만들어도(공식 RisuAI) 달라진 글자만 보냄', async () => {
  // Svelte가 하는 순서 그대로: 새 상자 추가 → 옛 상자의 자식을 하나씩 떼고 상자 제거 → 잠시 뒤 틀 → 잠시 뒤 글
  await mirror.evaluate(`(() => {
    const d = document.createElement('div'); d.id = 'rm'; document.body.append(d);
    const later = () => new Promise((r) => setTimeout(r, 2));
    window.remount = async (text) => {
      const old = d.firstChild;
      const box = document.createElement('div'); box.className = 'chat-message-container';
      d.append(box);
      if (old) { while (old.firstChild) old.firstChild.remove(); old.remove(); }
      box.append(document.createComment(''), document.createTextNode(' '));
      await later();
      const body = document.createElement('div'); body.innerHTML = '<b>이름</b><span class="chattext"></span>'; box.append(body);
      await later();
      body.lastChild.innerHTML = text.split('|').map((t) => '<p>' + t + '</p>').join('');
    };
  })()`);
  await mirror.evaluate(`remount('첫 문단입니다|시작')`);
  await waitFor(`document.querySelector('#rm .chattext')?.innerHTML === '<p>첫 문단입니다</p><p>시작</p>'`);
  await evalOn(`window.__keep = document.querySelector('#rm .chattext p'); window.__blank = 0; new MutationObserver(() => { if (!document.querySelector('#rm .chattext p')) window.__blank++; }).observe(document.querySelector('#rm'), { subtree: true, childList: true }); 1`);
  let s = '시작';
  for (let i = 0; i < 20; i++) { s += ' 토막' + i; await mirror.evaluate(`remount(${JSON.stringify('첫 문단입니다|' + s)})`); await new Promise((r) => setTimeout(r, 40)); }
  await waitFor(`document.querySelector('#rm .chattext')?.innerHTML === ${JSON.stringify('<p>첫 문단입니다</p><p>' + s + '</p>')}`);
  assert.equal(await evalOn(`document.querySelector('#rm .chattext p') === window.__keep`), true, '같은 노드를 계속 씀');
  assert.equal(await evalOn('window.__blank'), 0, '중간에 비지 않음');
  assert.equal(await evalOn(`document.querySelector('#rm').innerHTML`), await mirror.evaluate(`document.querySelector('#rm').innerHTML`));
  await mirror.evaluate(`document.querySelector('#rm').remove()`);
});

test('토막마다 똑같이 다시 만든 상자는 폰의 목록을 건드리지 않음', async () => {
  await mirror.evaluate(`(() => { const d = document.createElement('div'); d.id = 'same'; document.body.append(d); window.again = (t) => { const b = document.createElement('section'); b.innerHTML = '<p>' + t + '</p>'; d.replaceChildren(b); }; again('가'); })()`);
  await waitFor(`document.querySelector('#same p')?.textContent === '가'`);
  await evalOn(`window.sameN = 0; { const old = window.Parlor.hooks.after; window.Parlor.hooks.after = (ops) => { window.sameN += ops.filter((o) => o.op === 'kids').length; old?.(ops); }; window.sameOff = () => { window.Parlor.hooks.after = old; }; } 1`);
  for (const t of ['가나', '가나다', '가나다라']) { await mirror.evaluate(`again('${t}')`); await waitFor(`document.querySelector('#same p').textContent === '${t}'`); }
  assert.equal(await evalOn('window.sameOff(), window.sameN'), 0);
  await mirror.evaluate(`document.querySelector('#same').remove()`);
});

test('같은 창을 여닫아도 번호표가 쌓이지 않고, 다시 열 때는 거의 보내지 않음', async () => {
  await mirror.evaluate(`window.openBox = (n) => { const d = document.createElement('div'); d.id = 'box'; d.innerHTML = Array.from({ length: 400 }, (_, i) => '<div class="flex items-center gap-2 rounded-md p-2"><button type="button" aria-label="' + i + '"><svg viewBox="0 0 24 24"><path d="M' + (i * 7919 % 1009) + ' 3h2"/></svg></button><span>이름 ' + (i * 104729 % 9973) + '</span></div>').join(''); document.body.append(d); }`);
  const cookie = await loginCookie();
  const wire = async () => parseInt((await (await fetch(`http://127.0.0.1:${mirror.port}/__parlor/stats`, { headers: { cookie } })).json())['최근 1분 폰으로 보낸 양']);
  const once = async () => { await mirror.evaluate('openBox()'); await waitFor(`document.querySelectorAll('#box span').length === 400`); await mirror.evaluate(`document.querySelector('#box').remove()`); await waitFor(`!document.querySelector('#box')`); };
  await once();
  const first = await mirror.evaluate('__parlor.kept()'), kb = await wire();
  for (let q = 0; q < 4; q++) await once();
  const later = await mirror.evaluate('__parlor.kept()');
  assert.ok(later - first < 100, `번호표 ${first} → ${later}`);
  assert.ok(await wire() - kb < 8, `네 번 다시 여는 데 ${await wire() - kb}KB`); // 압축 전으로는 네 번에 약 400KB
});

test('떼었다가 나중에 다시 붙인 요소도 폰에 보이고 눌림', async () => {
  await mirror.evaluate(`(() => { const d = document.createElement('div'); d.id = 'off'; d.style.cssText = 'position:fixed;left:0;top:0;z-index:99;background:#fff'; d.innerHTML = '<button id="offb">0</button><i>끝</i>'; document.body.append(d); window.offd = d; let n = 0; d.firstChild.onclick = () => { d.firstChild.textContent = ++n; }; })()`);
  await waitFor(`!!document.querySelector('#offb')`);
  await mirror.evaluate('offd.remove()');
  await waitFor(`!document.querySelector('#offb')`);
  await mirror.evaluate('document.body.append(offd)');
  await waitFor(`document.querySelector('#off')?.textContent === '0끝'`);
  await tap('#offb');
  await waitFor(`document.querySelector('#offb').textContent === '1'`);
  await mirror.evaluate('offd.remove()');
});

test('폰이 만들 수 없는 이름의 요소가 섞여도 뒤의 단추가 제대로 눌림', async () => {
  await mirror.evaluate(`(() => { const d = document.createElement('div'); d.id = 'odd'; d.style.cssText = 'position:fixed;left:0;top:0;z-index:99;background:#fff'; d.innerHTML = '<x"y><b>안</b><i>쪽</i></x"y><button id="oddb">0</button>'; document.body.append(d); d.querySelector('#oddb').onclick = (e) => { e.target.textContent = '눌림'; }; })()`);
  await waitFor(`!!document.querySelector('#oddb')`);
  await tap('#oddb');
  await waitFor(`document.querySelector('#oddb').textContent === '눌림'`);
  await mirror.evaluate(`document.querySelector('#odd').remove()`);
});

test('무작위로 바꾸고 옮기고 되돌려도 폰 화면이 서버와 똑같음', async () => {
  await mirror.evaluate(`(() => {
    const d = document.createElement('div'); d.id = 'fz'; document.body.append(d);
    let s = 7; const R = (n) => (s = (s * 1103515245 + 12345) & 0x7fffffff) % n;
    const T = ['p', 'div', 'span', 'b', 'svg', 'input', 'ul'];
    const mk = (z) => { const t = T[R(T.length)]; if (t === 'input') return '<input value="' + R(9) + '">';
      if (t === 'svg') return '<svg><g><path d="M' + R(9) + ' 0"></path></g></svg>';
      let h = '<' + t + (R(2) ? ' class="c' + R(4) + '"' : '') + (R(3) ? '' : ' title="t' + R(3) + '"') + '>';
      for (let k = R(4); k--;) h += z && R(2) ? mk(z - 1) : 'w' + R(20) + ' '; return h + '</' + t + '>'; };
    const kept = [];
    const all = () => [d, ...d.querySelectorAll('div,p,ul,span,b')];
    const pick = () => { const a = all(); return a[R(a.length)]; };
    window.fz = () => { for (let k = 1 + R(5); k--;) { const n = pick(); switch (R(9)) {
      case 0: case 1: { let h = ''; for (let j = 1 + R(4); j--;) h += mk(3); (R(2) ? d : n).innerHTML = h; break; }
      case 2: n.innerHTML = n.innerHTML + 'x'; break;
      case 3: if (n !== d) { kept.push(n); n.remove(); } break;
      case 4: if (kept.length) { const x = kept.splice(R(kept.length), 1)[0]; if (!x.contains(n)) n.append(x); } break;
      case 5: { const m = pick(); if (m !== d && !m.contains(n)) n.prepend(m); break; }
      case 6: n.setAttribute('class', 'z' + R(5)); break;
      case 7: { const c = n.cloneNode(true); if (n !== d) { c.setAttribute('title', 'q' + R(5)); n.replaceWith(c); } break; }
      case 8: { const x = n.firstChild; if (x?.nodeType === 3) x.data += 'y'; const h = n.innerHTML; if (n !== d) n.outerHTML = '<div>' + h + '</div>'; break; }
    } } };
  })()`);
  for (let i = 0; i < 400; i++) {
    const want = await mirror.evaluate(`(fz(), document.querySelector('#fz').innerHTML)`);
    await waitFor(`document.querySelector('#fz')?.innerHTML === ${JSON.stringify(want)}`, 3000).catch(async () => {
      const got = await evalOn(`document.querySelector('#fz')?.innerHTML`);
      await new Promise((r) => setTimeout(r, 5000));
      throw new Error(`${i}번째에서 어긋남. 5초 뒤에는 ${await evalOn(`document.querySelector('#fz')?.innerHTML`) === want ? '맞음(늦은 것)' : '그대로(진짜 어긋남)'}\n서버 ${want}\n폰   ${got}`);
    });
  }
  await mirror.evaluate(`document.querySelector('#fz').remove()`);
});

test('서비스 워커가 멈추지 않고 등록됨(공식 RisuAI는 등록돼야 시작함)', async () => {
  await tap('#sw');
  await waitFor(`document.querySelector('#swout').textContent === 'active'`);
});

test('서비스 워커가 만들어 주는 그림도 폰에 보임', async () => {
  await mirror.evaluate(`(() => { for (const k of ['swimg', 'none']) { const i = document.createElement('img'); i.id = k; i.src = '/' + k + '.png'; document.body.append(i); } })()`);
  await waitFor(`document.querySelector('#swimg')?.naturalWidth === 1`);
  // 정말 없는 그림은 그대로 404
  const r = await fetch(`http://127.0.0.1:${mirror.port}/none.png`, { headers: { cookie: await loginCookie() } });
  assert.equal(r.status, 404);
  await mirror.evaluate(`document.querySelector('#swimg').remove(); document.querySelector('#none').remove()`);
});

test('파일 칸이 화면에 붙어 있어도 폰에서 사라지지 않음', async () => {
  await mirror.evaluate(`(() => { const d = document.createElement('div'); d.id = 'fw'; d.innerHTML = '<input type="file" id="ff">'; document.body.append(d); const t = new DataTransfer(); t.items.add(new File(['x'], 'a.txt')); ff.files = t.files; })()`);
  await mirror.evaluate(`fw.append(Object.assign(document.createElement('b'), { textContent: '뒤' }))`);
  await waitFor(`document.querySelector('#fw b')?.textContent === '뒤'`);
  await tab.send('Page.reload');
  await waitFor(`!!document.querySelector('#fw b')`);
  assert.equal(await evalOn(`document.querySelector('#fw input')?.type`), 'file');
  await mirror.evaluate(`fw.remove()`);
});

test('서버 Chrome에서 다른 탭이 앞에 와도 리스 화면은 멈추지 않음', async () => {
  // Chrome이 업데이트 안내 탭을 스스로 열거나 새 창이 열리면 리스 탭이 뒤로 가 프레임이 멈추고,
  // 창 닫기 같은 전환 효과가 끝나지 않는다.
  await mirror.page.send('Runtime.evaluate', { expression: `window.__w = window.open('about:blank'); 1`, userGesture: true });
  await new Promise((r) => setTimeout(r, 500));
  try {
    const n = await mirror.evaluate(`new Promise((ok) => { let n = 0, go = true; const f = () => { n++; if (go) requestAnimationFrame(f); }; requestAnimationFrame(f); setTimeout(() => { go = false; ok(n); }, 500); })`);
    assert.ok(n > 5, '프레임 ' + n);
    assert.equal(await mirror.evaluate('document.visibilityState'), 'visible');
  } finally {
    await mirror.evaluate('window.__w?.close(); 1');
  }
});

const press = async (key, code, modifiers = 0) => {
  const base = { key, code: key, windowsVirtualKeyCode: code, modifiers };
  await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', ...(key === 'Enter' ? { text: '\r' } : {}), ...base });
  await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
};

test('폼 입력칸에서 Enter를 누르면 전송됨', async () => {
  await tap('#fi');
  await tab.send('Input.insertText', { text: '암호' });
  await press('Enter', 13);
  await waitFor(`document.querySelector('#fo').textContent === 'sent:암호'`);
});

test('여러 줄 입력칸에서 Enter는 커서 자리에 줄을 바꾸고, 이어서 친 글자도 남음', async () => {
  await tap('#plain');
  await tab.send('Input.insertText', { text: '가나' });
  await evalOn(`document.querySelector('#plain').setSelectionRange(1, 1)`);
  await press('Enter', 13);
  await tab.send('Input.insertText', { text: '다' });
  await press('Enter', 13, 8); // Shift+Enter
  const want = '가\n다\n나';
  await waitFor(`document.querySelector('#plain').value === ${JSON.stringify(want)}`);
  const end = Date.now() + 3000;
  while (Date.now() < end && await mirror.evaluate('plain.value') !== want) await new Promise((r) => setTimeout(r, 30));
  assert.equal(await mirror.evaluate('plain.value'), want);
  assert.equal(await evalOn(`document.querySelector('#plain').selectionStart`), 4);
});

test('Enter로 보내는 입력칸은 보낸 뒤 줄바꿈이 남지 않음', async () => {
  for (const word of ['하나', '둘']) {
    await tap('#t');
    await tab.send('Input.insertText', { text: word });
    await press('Enter', 13);
    await waitFor(`[...document.querySelectorAll('#list li')].at(-1)?.textContent === 'msg:${word}'`);
    await waitFor(`document.querySelector('#t').value === ''`);
  }
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await evalOn(`document.querySelector('#t').value`), '');
  assert.equal(await mirror.evaluate('t.value'), '');
});

// PocketRisu·RisuBard의 확인 창은 뜰 때 body를 pointer-events:none으로 바꾼다. RisuAI는 바꾸지 않는다.
for (const lock of [false, true]) test(`플러그인 창 위에 뜬 확인 창(리스의 권한 묻기)이 있으면 뒤의 창 버튼이 눌리지 않음${lock ? ' (화면 잠금)' : ''}`, async () => {
  await tap('#plugin');
  await waitFor(`!!${inPlug('#px')}`);
  await mirror.evaluate(`(() => {
    const o = document.createElement('div'); o.id = 'ov'; o.style.cssText = 'position:absolute;inset:0;width:100vw;height:100vh;z-index:1100;background:rgba(0,0,0,.5);pointer-events:auto';
    if (${lock}) document.body.style.pointerEvents = 'none';
    o.innerHTML = '<div style="position:absolute;top:60%;left:30%;background:#234;padding:10px"><button id="ovy">YES</button></div>';
    window.ovn = 0; o.onclick = () => { window.ovn++; }; o.querySelector('button').onclick = (e) => { e.stopPropagation(); o.remove(); document.body.style.pointerEvents = ''; };
    scrollTo(0, 0); document.body.append(o);
  })()`);
  await waitFor(`!!document.querySelector('#ovy')`);
  // 앞서 잠깐 그린 것이 남아 있으면 문제가 안 드러난다 → 다시 안 그릴 때까지 기다린다
  if (!process.env.PARLOR_PAINT) while (await mirror.evaluate('getComputedStyle(document.documentElement).opacity') !== '0') await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 300));
  await tapInPlug('#px');
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(await mirror.evaluate('window.ovn'), 1, '확인 창 배경이 눌림');
  assert.equal(await evalOn(`!!document.querySelector('#plug')`), true, '뒤의 창은 그대로');
  await tap('#ovy');
  await waitFor(`!document.querySelector('#ov')`);
  await tapInPlug('#px');
  await waitFor(`!document.querySelector('#plug')`);
});

test('플러그인 창의 여러 줄 입력칸에서도 Enter로 줄이 바뀜', async () => {
  await tap('#plugin');
  await waitFor(`!!${inPlug('#pta')}`);
  await tapInPlug('#pta');
  await tab.send('Input.insertText', { text: '위' });
  await press('Enter', 13);
  await tab.send('Input.insertText', { text: '아래' });
  await waitFor(`${inPlug('#pta')}.value === '위\\n아래'`);
  await tapInPlug('#px');
  await waitFor(`!document.querySelector('#plug')`);
});

test('이미 쓰는 바깥 주소를 배워 QR과 앱에 넣고, 도메인 뒤에 있는 것이 이 서버인지 서명으로 확인해 줌', async () => {
  const get = (p, headers) => new Promise((ok, no) => http.get({ host: '127.0.0.1', port: mirror.port, path: p, headers, agent: false }, (r) => { let b = ''; r.on('data', (d) => { b += d; }).on('end', () => ok({ status: r.statusCode, b })); }).on('error', no));
  // 로그인하지 못한 사람이 보낸 주소는 믿지 않는다
  await get('/api/read', { referer: 'https://evil.example/', 'risu-auth': 'bad' });
  await get('/', { host: 'evil.example', 'x-forwarded-proto': 'https' });
  assert.deepEqual(mirror.exits, { web: [], raw: [] });
  // 늘 쓰던 도메인으로 리스를 연 것만으로 배운다
  assert.equal((await get('/api/read', { referer: 'https://risu.example.com/', 'x-forwarded-for': '1.2.3.4', 'risu-auth': 'good' })).status, 200);
  await get('/__parlor/', { host: 'my.example:7777', cookie: await loginCookie() });
  assert.deepEqual(mirror.exits, { web: ['https://risu.example.com'], raw: ['my.example:7777'] });
  const { url } = mirror.newCode();
  const m = /^https:\/\/risu\.example\.com\/__parlor\/pair#[0-9A-Z]{8}\.([\w-]{22})\.(.+)$/.exec(url);
  assert.ok(m, url);
  assert.ok(m[2].split(',').includes('a:my.example:7777') && m[2].endsWith(`ws:127.0.0.1:${relay.port}`), url);
  const w = JSON.parse((await get('/__parlor/where', { cookie: await loginCookie() })).b);
  assert.deepEqual(w.web, ['https://risu.example.com']); assert.ok(w.lan.includes('my.example:7777'));
  const n = 'abcdefghijklmnop0123', h = JSON.parse((await get('/__parlor/hello?n=' + n, {})).b), raw = Buffer.from(h.cert, 'base64');
  assert.equal(createHash('sha256').update(raw).digest().subarray(0, 16).toString('base64url'), m[1]);
  assert.ok(verify('sha256', Buffer.from('dusk-parlor hello ' + n), new X509Certificate(raw).publicKey, Buffer.from(h.sig, 'base64')));
  assert.equal((await get('/__parlor/hello?n=x', {})).status, 400);
});

test('잠깐 끊겼다 이으면 놓친 것만 받고, 보내던 입력이 끊겼으면 전체를 다시 받음', async () => {
  await tab.send('Page.navigate', { url: `http://127.0.0.1:${mirror.port}/__parlor/` });
  await waitFor(`/^count:/.test(document.querySelector('#b')?.textContent)`, 15000);
  await mirror.evaluate(`(() => { const d = document.createElement('div'); d.id = 'gap'; d.innerHTML = '<p>가</p><canvas id="gapc" width="20" height="20"></canvas>'; document.body.append(d); const g = d.lastChild.getContext('2d'); g.fillStyle = '#f00'; g.fillRect(0, 0, 20, 20); })()`);
  const red = `(() => { const c = document.querySelector('#gapc'); const d = c?.getContext('2d').getImageData(10, 10, 1, 1).data; return !!d && d[0] > 200 && d[1] < 60; })()`;
  await waitFor(`document.querySelector('#gap p')?.textContent === '가'`); await waitFor(red);
  await new Promise((r) => setTimeout(r, 400));
  // 끊긴 동안에는 어디에도 못 잇게 한다
  await evalOn(`(() => { const E = window.realES ||= EventSource; window.urls = []; window.hold = false; window.EventSource = class extends E { constructor(u) { urls.push(u); super(hold ? 'http://127.0.0.1:1/' : u); window.nowES = this; } }; })()`);
  const cut = () => evalOn(`(() => { hold = true; const e = new Event('online'); window.nowES?.dispatchEvent(new Event('error')); return 1; })()`);
  // 첫 줄기는 감싸기 전 것이라 끊을 손잡이가 없다 → 다른 폰이 가져갔다 놓는 대신, 오래 잠든 것처럼 다시 잇게 한다
  await evalOn(`(() => { const now = Date.now; Date.now = () => now() + 60000; document.dispatchEvent(new Event('visibilitychange')); Date.now = now; return 1; })()`);
  await waitFor('!!window.nowES && nowES.readyState === 1');
  await new Promise((r) => setTimeout(r, 500));
  await evalOn(`window.keep = document.querySelector('#gap p'); 1`);
  await cut(); await new Promise((r) => setTimeout(r, 200));
  for (const t of ['나', '다', '라']) { await mirror.evaluate(`document.querySelector('#gap p').firstChild.data += '${t}'`); await new Promise((r) => setTimeout(r, 80)); }
  assert.equal(await evalOn(`document.querySelector('#gap p').textContent`), '가');
  await evalOn('hold = false');
  await waitFor(`document.querySelector('#gap p')?.textContent === '가나다라'`);
  assert.equal(await evalOn(`document.querySelector('#gap p') === keep`), true, '화면을 통째로 다시 그림');
  assert.match(await evalOn('urls.at(-1)'), /&at=\d+/);
  await tap('#b'); // 이은 뒤에도 눌린다
  const n = await mirror.evaluate(`document.querySelector('#b').textContent`); await waitFor(`document.querySelector('#b').textContent === '${n}'`);
  // 보내던 입력이 닿지 못했으면 전체를 다시 받는다. 캔버스 그림도 다시 온다
  await evalOn(`(() => { const f = window.fetch; window.fetch = (u, o) => (/parlor\\/event/.test(u) ? Promise.reject(new TypeError('끊김')) : f(u, o)); window.fetchBack = () => { window.fetch = f; }; })()`);
  await tap('#b'); await new Promise((r) => setTimeout(r, 100));
  await cut(); await new Promise((r) => setTimeout(r, 200));
  await evalOn('fetchBack(), hold = false');
  await waitFor(`document.querySelector('#gap p')?.textContent === '가나다라' && document.querySelector('#gap p') !== keep`);
  await waitFor(red);
  await evalOn('window.EventSource = window.realES; 1');
  await mirror.evaluate(`document.querySelector('#gap').remove()`);
});

test('폰에서 민 스크롤은 메아리로 돌아오지 않고, 리스가 스스로 옮긴 것만 따름', async () => {
  await mirror.evaluate(`(() => { const d = document.createElement('div'); d.id = 'roll'; d.style.cssText = 'height:200px;overflow-y:auto;scroll-behavior:smooth'; d.innerHTML = '<div style="height:9000px"></div>'; document.body.prepend(d); window.ROLLS = []; d.addEventListener('scroll', () => ROLLS.push(d.scrollTop)); })()`);
  await waitFor(`!!document.querySelector('#roll')`);
  const zz = (ms) => new Promise((r) => setTimeout(r, ms));
  // 미는 동안 서버의 자리가 폰을 뒤로 끌지 않는다
  const back = await evalOn(`new Promise((done) => { const d = document.querySelector('#roll'); let at = 0, n = 0, bad = 0; const go = setInterval(() => { d.dispatchEvent(new WheelEvent('wheel', { bubbles: true })); if (d.scrollTop < at - 1) bad++; at += 40; d.scrollTo({ top: at, behavior: 'instant' }); if (++n === 50) { clearInterval(go); setTimeout(() => done(bad + (d.scrollTop < at - 1 ? 100 : 0)), 600); } }, 16); })`);
  assert.equal(back, 0);
  assert.equal(await mirror.evaluate(`document.querySelector('#roll').scrollTop`), 2000);
  // 서버가 한참 멈췄다 풀려도 옛 자리로 돌아가지 않고, 밀린 신호는 합쳐져서 몇 번만 간다
  await mirror.evaluate(`ROLLS.length = 0; setTimeout(() => { const e = performance.now() + 1500; while (performance.now() < e); }, 0); 1`);
  await evalOn(`new Promise((done) => { const d = document.querySelector('#roll'); let n = 0; const go = setInterval(() => { d.dispatchEvent(new WheelEvent('wheel', { bubbles: true })); d.scrollTo({ top: 2000 + ++n * 50, behavior: 'instant' }); if (n === 40) { clearInterval(go); done(1); } }, 20); })`);
  await zz(1500);
  assert.equal(await evalOn(`document.querySelector('#roll').scrollTop`), 4000);
  assert.equal(await mirror.evaluate(`document.querySelector('#roll').scrollTop`), 4000);
  const sent = await mirror.evaluate(`ROLLS.length`);
  assert.ok(sent <= 5, '서버에 닿은 스크롤 ' + sent);
  // 리스가 스스로 옮긴 것은 따른다. 폰이 두었던 자리로 되돌아오는 것도
  await mirror.evaluate(`document.querySelector('#roll').scrollTo({ top: 100, behavior: 'instant' })`);
  await waitFor(`document.querySelector('#roll').scrollTop === 100`);
  await mirror.evaluate(`document.querySelector('#roll').scrollTo({ top: 4000, behavior: 'instant' })`);
  await waitFor(`document.querySelector('#roll').scrollTop === 4000`);
  await mirror.evaluate(`document.querySelector('#roll').remove()`);
});

test('부드러운 스크롤은 목적지만 받아 폰이 스스로 움직이고, 채팅은 높이가 달라도 같은 말에 맞춤', async () => {
  const zz = (ms) => new Promise((r) => setTimeout(r, ms));
  await mirror.evaluate(`(() => { const d = document.createElement('div'); d.id = 'talk'; d.className = 'default-chat-screen'; d.style.cssText = 'height:300px;overflow-y:auto;display:flex;flex-direction:column-reverse';
    d.innerHTML = '<div style="display:flex;flex-direction:column-reverse">' + Array.from({ length: 30 }, (_, i) => '<div data-chat-index="' + (29 - i) + '" class="talkline" style="flex:none">' + (29 - i) + '</div>').join('') + '</div>';
    const s = document.createElement('style'); s.id = 'talkcss'; s.textContent = '.talkline{height:200px}'; document.head.append(s); document.body.prepend(d); })()`);
  await waitFor(`document.querySelectorAll('#talk .talkline').length === 30`);
  // 앞에서 밀던 상자를 폰이 다시 쓰기도 한다. 그 뒤에 무엇을 눌렀으면 저절로 생긴 스크롤은 보내지 않는다
  await evalOn(`Parlor.post('event', { f: 'top', type: 'key', i: 0, key: 'F13' }); 1`);
  // 폰에서만 말이 더 길다
  await evalOn(`(() => { const s = document.createElement('style'); s.id = 'mine'; s.textContent = '.talkline{height:260px!important}'; document.documentElement.append(s); return 1; })()`);
  const top = (n) => `(() => { const c = document.querySelector('#talk'), m = document.querySelector('[data-chat-index="${n}"]'); return Math.round(m.getBoundingClientRect().top - c.getBoundingClientRect().top); })()`;
  // 리스가 10번 말의 처음으로 부드럽게 옮기면 폰도 10번 말의 처음에 선다. 가는 길은 폰이 촘촘히 그린다
  await evalOn(`window.STEP = 0; document.querySelector('#talk').addEventListener('scroll', () => STEP++); 1`);
  await mirror.evaluate(`(() => { const c = document.querySelector('#talk'), m = document.querySelector('[data-chat-index="10"]'); c.scrollTo({ top: c.scrollTop + m.getBoundingClientRect().top - c.getBoundingClientRect().top, behavior: 'smooth' }); })()`);
  await waitFor(`Math.abs(${top(10)}) <= 2`);
  await zz(500);
  assert.ok(Math.abs(await evalOn(top(10))) <= 2, '폰 ' + await evalOn(top(10)));
  assert.ok(Math.abs(await mirror.evaluate(top(10))) <= 2, '서버 ' + await mirror.evaluate(top(10)));
  // 컴퓨터에서 애니메이션을 꺼 두었으면(윈도우 서버는 처음부터 꺼져 있다) 한 번에 옮기는 것이 맞다
  if (!await evalOn(`matchMedia('(prefers-reduced-motion: reduce)').matches`)) assert.ok(await evalOn('STEP') > 12, '걸음 ' + await evalOn('STEP'));
  // 폰에서 5번 말 한가운데로 밀면 서버도 5번 말 한가운데로 간다
  await evalOn(`(() => { const c = document.querySelector('#talk'), m = document.querySelector('[data-chat-index="5"]'); c.dispatchEvent(new WheelEvent('wheel', { bubbles: true })); c.scrollTo({ top: c.scrollTop + m.getBoundingClientRect().top - c.getBoundingClientRect().top + 130, behavior: 'instant' }); return 1; })()`);
  await zz(500);
  assert.ok(Math.abs(await mirror.evaluate(top(5)) + 100) <= 3, '서버 ' + await mirror.evaluate(top(5)));
  // 맨 위에 거의 오면 리스가 옛 말을 더 그리게 맨 위에 잠깐 닿았다가 제자리로 돌아온다
  await mirror.evaluate(`window.UP = 0; { const c = document.querySelector('#talk'); c.addEventListener('scroll', () => { if (c.scrollHeight - c.clientHeight + c.scrollTop < 100) UP++; }); }`);
  await evalOn(`(() => { const c = document.querySelector('#talk'), m = document.querySelector('[data-chat-index="2"]'); c.scrollTo({ top: c.scrollTop + m.getBoundingClientRect().top - c.getBoundingClientRect().top, behavior: 'instant' }); return 1; })()`);
  await zz(600);
  assert.ok(await mirror.evaluate('UP') >= 1);
  assert.ok(Math.abs(await mirror.evaluate(top(2))) <= 3, '서버 ' + await mirror.evaluate(top(2)));
  assert.ok(Math.abs(await evalOn(top(2))) <= 3, '폰 ' + await evalOn(top(2)));
  await mirror.evaluate(`document.querySelector('#talk').remove(); document.querySelector('#talkcss').remove()`);
  await evalOn(`document.querySelector('#mine')?.remove(); 1`);
});

test('리스가 오래 멈추면 무엇 때문이었는지 상태에 적힘', async () => {
  await mirror.evaluate(`new Promise((done) => requestAnimationFrame(function slowSave() { const e = performance.now() + 450; while (performance.now() < e); setTimeout(done, 200); }))`);
  const cookie = await loginCookie();
  const get = async () => (await (await fetch(`http://127.0.0.1:${mirror.port}/__parlor/stats`, { headers: { cookie } })).json())['리스가 멈춘 때'];
  for (let i = 0; i < 30 && !(await get()).length; i++) await new Promise((r) => setTimeout(r, 100));
  const [last] = await get();
  assert.ok(last.ms >= 400 && /slowSave|FrameRequestCallback/.test(last.by[0]), JSON.stringify(last));
  // 플러그인이 전체 데이터를 달라고 해서 멈춘 것이면 누가 무엇을 달라고 했는지도 적힌다
  await mirror.evaluate(`new Promise((done) => {
    const f = document.createElement('iframe'); f.srcdoc = '<script>//@name slow-plugin\\nparent.postMessage({ type: "CALL_ROOT", method: "getDatabase", args: [["characters"]] }, "*")<\/script>';
    addEventListener('message', function on(e) { if (e.data?.type !== 'CALL_ROOT') return; removeEventListener('message', on); const t = performance.now() + 450; while (performance.now() < t); setTimeout(() => { f.remove(); done(); }, 300); });
    document.body.append(f);
  })`);
  for (let i = 0; i < 30 && !(await get()).some((x) => x['플러그인이 부른 것']); i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual((await get()).find((x) => x['플러그인이 부른 것'])?.['플러그인이 부른 것'], ['slow-plugin: getDatabase(characters)']);
});

test('PC에서 저장한 뒤 폰이 들어오면 리스를 새로 열어 최신을 보여 주고, 아니면 쓰던 화면 그대로 둠', async () => {
  const count = (n) => waitFor(`document.querySelector('#b')?.textContent === 'count:${n}'`, 15000);
  const open = async () => { await tab.send('Page.navigate', { url: `http://127.0.0.1:${mirror.port}/__parlor/` }); await waitFor(`/^count:/.test(document.querySelector('#b')?.textContent)`, 15000); };
  const save = () => fetch(`http://127.0.0.1:${mirror.port}/api/write`, { method: 'POST', body: 'x' }).then((r) => r.arrayBuffer());
  const now = () => evalOn(`Number(document.querySelector('#b').textContent.slice(6))`);
  await open();
  const n = await now() + 1;
  await tap('#b'); await count(n);
  // 저장한 것이 없으면 그대로
  await open(); await new Promise((r) => setTimeout(r, 800));
  assert.equal(await now(), n);
  // PC에서 저장했으면 새로 연다
  await save(); await open(); await count(0);
  // 그 뒤 폰에서도 만졌으면 쓰던 것을 버리지 않는다
  await tap('#b'); await count(1); await save(); await new Promise((r) => setTimeout(r, 50));
  await tap('#b'); await count(2); await open(); await new Promise((r) => setTimeout(r, 800));
  assert.equal(await now(), 2);
});

test('PC 화면이 닫히면 리스 쪽 연결도 끊고, 폰이 들어오기 전에 미리 새로 열어 둠', async () => {
  const count = () => mirror.evaluate(`Number(document.querySelector('#b')?.textContent.slice(6))`).catch(() => NaN);
  const until = async (f, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };
  // 폰은 나가 있다. 빈 페이지로 보내기만 하면 Chrome이 앞 페이지를 잠깐 살려 두므로, 다른 폰으로 연결을 가져온 뒤 끊는다
  const last = new AbortController();
  const st = await fetch(`http://127.0.0.1:${mirror.port}/__parlor/stream?v=2`, { headers: { cookie: await loginCookie() }, signal: last.signal });
  await st.body.getReader().read(); last.abort();
  await new Promise((r) => setTimeout(r, 300));
  await mirror.evaluate(`document.querySelector('#b').click()`);
  const n = await count(); assert.ok(n > 0);
  const pc = new AbortController();
  const live = await fetch(`http://127.0.0.1:${mirror.port}/api/live-files/events`, { signal: pc.signal });
  await live.body.getReader().read();
  await fetch(`http://127.0.0.1:${mirror.port}/api/write`, { method: 'POST', body: 'x' }).then((r) => r.arrayBuffer());
  // PC 화면이 열려 있는 동안은 그대로 둔다
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(await count(), n);
  pc.abort();
  assert.ok(await until(() => desk.closed === desk.open, 2000), '리스 쪽 연결이 남음');
  assert.ok(await until(async () => await count() === 0, 6000), '미리 새로 열지 않음');
});

test('폰을 닫아 둔 사이 서버의 리스가 스스로 저장해도 PC에서 쓴 것을 덮지 않음(RisuAI)', async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const pcSave = (body, headers = {}) => fetch(`http://127.0.0.1:${mirror.port}/api/write`, { method: 'POST', body, headers }).then((r) => r.arrayBuffer());
  const inside = (body) => mirror.evaluate(`fetch('/api/write', { method: 'POST', body: ${JSON.stringify(body)} }).then((r) => r.json()).then((j) => j.success)`);
  const stat = async () => (await (await fetch(`http://127.0.0.1:${mirror.port}/__parlor/stats`, { headers: { cookie: await loginCookie() } })).json())['PC에서 쓴 것을 지키려고 붙들어 둔 저장'];
  const leave = async () => { const c = new AbortController(); const st = await fetch(`http://127.0.0.1:${mirror.port}/__parlor/stream?v=2`, { headers: { cookie: await loginCookie() }, signal: c.signal }); await st.body.getReader().read(); c.abort(); await wait(300); };
  await leave(); await wait(400); saved.length = 0;
  // PC가 쓰지 않았으면 그대로 저장한다
  assert.equal(await inside('서버 1'), true); assert.deepEqual(saved, ['서버 1']);
  // PC가 저장한 뒤에는 서버 화면의 옛 내용이 리스에 닿지 않는다
  const held = await stat();
  await pcSave('PC 1'); assert.equal(await inside('옛 내용'), true);
  assert.deepEqual(saved, ['서버 1', 'PC 1']); assert.equal(await stat(), held + 1);
  // 폰이 들어오면 새로 열고, 새로 연 화면은 다시 저장한다
  await mirror.evaluate('window.OLD = 1');
  await tab.send('Page.navigate', { url: `http://127.0.0.1:${mirror.port}/__parlor/` });
  for (let i = 0; i < 100 && await mirror.evaluate('window.OLD || document.readyState !== "complete"').catch(() => 1); i++) await wait(50);
  assert.equal(await mirror.evaluate('window.OLD || 0'), 0, '옛 화면 그대로임'); await wait(200);
  assert.equal(await inside('서버 2'), true); assert.deepEqual(saved, ['서버 1', 'PC 1', '서버 2']);
  // 폰에서 시켜 둔 답변을 만드는 중이면, 그사이 PC를 켜도 답변은 저장된다
  await leave(); await wait(400);
  await mirror.evaluate(`document.body.insertAdjacentHTML('beforeend', '<i class="loadmove"></i>')`);
  await pcSave('PC 2'); await mirror.evaluate(`document.querySelector('.loadmove').remove()`);
  assert.equal(await inside('답변'), true); assert.deepEqual(saved.slice(3), ['PC 2', '답변']);
  // 스스로 막는 리스(RisuBard·PocketRisu)는 건드리지 않는다
  await tab.send('Page.navigate', { url: `http://127.0.0.1:${mirror.port}/__parlor/` }); await wait(600); await mirror.evaluate('location.reload()').catch(() => {}); await wait(1200);
  await leave(); await wait(400); await pcSave('PC 3', { 'x-session-id': 'pc' });
  assert.equal(await inside('서버 3'), true); assert.deepEqual(saved.slice(5), ['PC 3', '서버 3']);
});

// ── 먼저 그리기: 한 번 눌러 본 것은 서버 답을 기다리지 않고 기억대로 그린다 ──
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
/** 서버의 리스를 ms 동안 멈춰 둔다. 그동안 폰에 그려진 것은 폰이 먼저 그린 것이다 */
const stall = async (ms) => { await mirror.evaluate(`setTimeout(() => { const e = performance.now() + ${ms}; while (performance.now() < e); }, 0); 1`); await nap(30); };
const guessBox = `(() => {
  document.querySelector('#gx')?.remove();
  const d = document.createElement('div'); d.id = 'gx'; d.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:260px;background:#fff;z-index:50';
  d.innerHTML = '<button id="gm" style="width:120px;height:40px">차림표</button><div id="gs"></div>';
  document.body.append(d); window.INNER = 0; window.HOW = 'same';
  gm.onclick = () => {
    if (HOW === 'none') return;
    if (HOW === 'late' && !document.querySelector('#gs .panel')) return void setTimeout(show, 1000);
    show();
  };
  const show = () => {
    const old = document.querySelector('#gs .panel');
    if (old) return old.remove();
    const p = document.createElement('div'); p.className = 'panel';
    p.innerHTML = '<button class="inner" style="width:120px;height:40px">안쪽</button><input class="key" type="password" value="비밀-열쇠"><p class="word">' + (HOW !== 'other' ? '첫 글' : '다른 글') + '</p>' + (HOW !== 'other' ? '' : '<p class="more">더 있음</p>');
    p.querySelector('.inner').onclick = () => { INNER++; };
    if (HOW === 'two') { const u = document.createElement('ul'); u.className = 'rows'; u.textContent = ' '; p.append(u); setTimeout(() => u.prepend(...[1, 2, 3, 4, 5].map((i) => { const li = document.createElement('li'); li.className = 'cell'; li.textContent = '칸 ' + i; return li; })), 80); }
    document.querySelector('#gs').append(p);
  };
})()`;
/** 열고 닫기를 한 번씩 눌러 기억하게 한다 */
const teach = async () => {
  await mirror.evaluate(guessBox);
  await waitFor(`!!document.querySelector('#gm') && !document.querySelector('.panel')`);
  await tap('#gm'); await waitFor(`!!document.querySelector('.panel')`); await nap(600);
  await tap('#gm'); await waitFor(`!document.querySelector('.panel')`); await nap(600);
};

test('한 번 눌러 본 것은 서버가 답하기 전에 그려지고, 그 안을 바로 눌러도 한 번만 정확히 닿음', async () => {
  await tab.send('Page.navigate', { url: `http://127.0.0.1:${mirror.port}/__parlor/` }); // 앞 시험에서 폰이 나가 있었다
  await waitFor(`!!window.Parlor && !!document.querySelector('#b')`, 15000);
  await nap(500); for (let i = 0; i < 250 && mirror.opening; i++) await nap(100); // PC에서 쓴 뒤라 리스를 새로 연다. 그동안에는 마지막 화면이 보인다
  await teach();
  await stall(1200);
  await tap('#gm');
  await nap(150);
  assert.equal(await evalOn(`document.querySelector('.panel .word')?.textContent`), '첫 글', '답을 기다리지 않고 그려야 함');
  await evalOn(`window.EARLY = document.querySelector('.panel'); 1`);
  await tap('.panel .inner'); // 아직 서버의 번호가 없는 단추
  await nap(200);
  await nap(1500);
  assert.equal(await mirror.evaluate('INNER'), 1);
  assert.equal(await evalOn(`document.querySelectorAll('.panel').length`), 1);
  assert.ok(await evalOn(`document.querySelector('.panel') === EARLY && !EARLY._g`), '먼저 그린 요소를 버리지 않고 이어 써야 함');
});

test('기억과 진짜가 다르면 진짜대로 고치고, 아무 일도 없었으면 되돌림', async () => {
  await teach();
  await mirror.evaluate(`HOW = 'other'; 1`);
  await tap('#gm');
  await waitFor(`!!document.querySelector('.panel .more')`);
  await nap(300);
  assert.equal(await evalOn(`document.querySelector('.panel .word').textContent`), '다른 글');
  assert.equal(await evalOn(`document.querySelectorAll('.panel').length`), 1);
  await teach();
  await mirror.evaluate(`HOW = 'none'; 1`);
  await stall(500);
  await tap('#gm');
  await nap(150);
  assert.ok(await evalOn(`!!document.querySelector('.panel')`));
  await waitFor(`!document.querySelector('.panel')`, 4000);
});

test('원래 늦게 뜨는 것은 진짜가 올 때까지 기다리고, 도중에 되돌려 깜빡이지 않음', async () => {
  await mirror.evaluate(guessBox); await mirror.evaluate(`HOW = 'late'; 1`);
  await waitFor(`!!document.querySelector('#gm') && !document.querySelector('.panel')`);
  await evalOn(`Parlor.book.clear(); 1`); // 앞 시험의 기억(바로 뜨던 때)은 잊는다
  await tap('#gm'); await waitFor(`!!document.querySelector('.panel')`); await nap(600);
  await tap('#gm'); await waitFor(`!document.querySelector('.panel')`); await nap(600);
  await tap('#gm');
  await waitFor(`!!document.querySelector('.panel')`, 300);
  const gone = await evalOn(`new Promise((ok) => { let n = 0; const go = setInterval(() => { if (!document.querySelector('.panel')) n++; }, 16); setTimeout(() => { clearInterval(go); ok(n); }, 1800); })`);
  assert.equal(gone, 0);
  assert.equal(await evalOn(`[...document.querySelectorAll('*')].filter((n) => n._g).length`), 0, '진짜가 이어받아야 함');
});

test('빈 목록이 먼저 오고 칸이 뒤따라와도 먼저 그린 칸을 버리지 않음', async () => {
  await mirror.evaluate(guessBox); await mirror.evaluate(`HOW = 'two'; 1`);
  await waitFor(`!!document.querySelector('#gm') && !document.querySelector('.panel')`);
  await evalOn(`Parlor.book.clear(); 1`);
  await tap('#gm'); await waitFor(`document.querySelectorAll('.rows .cell').length === 5`); await nap(600);
  await tap('#gm'); await waitFor(`!document.querySelector('.panel')`); await nap(600);
  await tap('#gm');
  await waitFor(`document.querySelectorAll('.rows .cell').length === 5`, 300);
  await evalOn(`window.CELLS = [...document.querySelectorAll('.rows .cell')]; 1`);
  await waitFor(`![...document.querySelectorAll('*')].some((n) => n._g)`, 5000);
  await nap(300);
  assert.deepEqual(await evalOn(`[...document.querySelectorAll('.rows .cell')].map((n) => [n.textContent, CELLS.includes(n)])`), [1, 2, 3, 4, 5].map((i) => ['칸 ' + i, true]));
});

test('보내기처럼 말이 늘어나는 것은 먼저 그리지 않음', async () => {
  await mirror.evaluate(`(() => {
    document.querySelector('#gx')?.remove();
    const d = document.createElement('div'); d.id = 'gx'; d.className = 'default-chat-screen'; d.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:300px;overflow-y:auto;background:#fff;z-index:50';
    d.innerHTML = '<div class="row"><textarea></textarea><button id="send" style="width:80px;height:40px">보내기</button></div><div id="says">' + [3, 2, 1, 0].map((i) => '<div data-chat-index="' + i + '">말 ' + i + '</div>').join('') + '</div>';
    document.body.append(d);
    send.onclick = () => { const n = says.children.length, m = document.createElement('div'); m.dataset.chatIndex = n; m.textContent = '말 ' + n; says.prepend(m); };
  })()`);
  const says = `document.querySelectorAll('#says [data-chat-index]').length`;
  await waitFor(`${says} === 4`);
  for (let n = 5; n < 7; n++) { await tap('#send'); await waitFor(`${says} === ${n}`); await nap(600); }
  await stall(700);
  await tap('#send');
  await nap(200);
  assert.equal(await evalOn(says), 6, '보내기를 미리 그리면 안 됨');
  await waitFor(`${says} === 7`);
  await nap(600);
  await mirror.evaluate(`document.querySelector('#gx').remove()`);
});

test('기억은 앱을 다시 켜도 남되, 입력칸의 값과 대화는 남기지 않음', async () => {
  await teach();
  await nap(2600); // 잠깐 모았다가 쓴다
  const kept = `new Promise((ok) => { const r = indexedDB.open('parlor', 1); r.onsuccess = () => { const g = r.result.transaction('taps').objectStore('taps').getAll(); g.onsuccess = () => { r.result.close(); ok(JSON.stringify(g.result)); }; }; })`;
  const text = await evalOn(kept);
  assert.ok(text.includes('첫 글'), '남아 있어야 함');
  assert.ok(!text.includes('비밀-열쇠'), '비밀번호 칸의 값이 남으면 안 됨');
  assert.ok(!/data-chat-index|default-chat-screen/.test(text), '대화가 남으면 안 됨');
  await tab.send('Page.reload');
  await waitFor(`window.Parlor?.book?.size > 0 && !!document.querySelector('#gm')`, 15000);
  await nap(500);
  await stall(1000);
  await tap('#gm');
  await nap(200);
  assert.equal(await evalOn(`document.querySelector('.panel .word')?.textContent`), '첫 글');
  await waitFor(`document.querySelector('.panel .key')?.value === '비밀-열쇠'`);
  await mirror.evaluate(`document.querySelector('#gx').remove()`);
});

test('서버의 리스 화면이 메모리 부족 등으로 죽으면 스스로 다시 열고, 기다리던 입력이 뒤를 막지 않음', async () => {
  const pill = `(() => { const e = document.querySelector('#__parlor-ui')?.shadowRoot.getElementById('off'); return e && !e.hidden ? e.textContent : ''; })()`;
  await waitFor(`/^count:/.test(document.querySelector('#b')?.textContent)`);
  await tap('#b');
  await waitFor(`document.querySelector('#b').textContent !== 'count:0'`);
  await evalOn(`window.PILL = ''; window.PT = setInterval(() => { PILL = ${pill} || PILL; }, 20); 1`);
  const hang = mirror.evaluate('new Promise(() => {})').then(() => '끝남', () => '실패로 끝남'); // 죽을 때 답을 기다리던 명령
  mirror.page.send('Page.crash').catch(() => {});
  assert.equal(await Promise.race([hang, nap(5000).then(() => '안 끝남')]), '실패로 끝남');
  await waitFor(`document.querySelector('#b')?.textContent === 'count:0'`, 15000); // 새로 열린 화면
  assert.equal(await evalOn('clearInterval(PT); PILL'), '리스를 다시 여는 중');
  assert.equal(await evalOn(pill), '');
  await tap('#b');
  await waitFor(`document.querySelector('#b').textContent === 'count:1'`);
});

test('UI 창: 기본과 Dusk UI를 고르고, 파일을 넣으면 써 본 뒤 정하며, 정하지 않고 다시 켜면 쓰던 것으로 돌아감', async () => {
  const sh = `document.getElementById('__parlor-view').shadowRoot`;
  const look = `(document.documentElement.dataset.view || '원래') + ' ' + getComputedStyle(document.documentElement).getPropertyValue('--key').trim()`;
  const hit = (sel) => evalOn(`${sh}.querySelector(${JSON.stringify(sel)}).click(); 1`);
  const put = (name, text) => evalOn(`(() => { const i = ${sh}.querySelector('input[type=file]'); const d = new DataTransfer(); d.items.add(new File([${JSON.stringify(text)}], ${JSON.stringify(name)})); i.files = d.files; i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
  // 리스의 설정 화면을 흉내 낸다. title이 리스 종류를, 닫기 단추가 UI 단추의 자리를 정한다
  const act = (title, inner) => mirror.evaluate(`document.title = ${JSON.stringify(title)}; document.getElementById('ui-fx')?.remove(); document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(`<div id="ui-fx" style="position:fixed;inset:0">${inner}</div>`)}); 1`);
  await act('RisuAI', '<div id="app"><main><div class="rs-setting-cont"><div class="rs-setting-cont-3" style="width:300px;height:300px">설정</div><button style="position:absolute;right:10px;top:10px;width:44px;height:44px"><svg class="lucide-circle-x" width="20" height="20"></svg></button></div></main></div>');
  await waitFor(`!!document.querySelector('#ui-fx .lucide-circle-x')`);
  await evalOn(`localStorage.removeItem('parlor-view'); location.reload(); 1`).catch(() => {});
  await waitFor(`!!window.Parlor?.view && !${sh}.getElementById('gear').hidden`, 15000);
  assert.equal(await evalOn(look), 'ai #b9a8ff'); // RisuAI는 처음부터 Dusk UI
  await hit('#gear');
  await hit('[data-ui=base]');
  assert.equal(await evalOn(look), '원래 ');
  assert.equal(await evalOn(`!!${sh}.querySelector('[data-set=tone]')`), false); // 기본에서는 Dusk UI의 고르기를 안 보인다
  await hit('[data-ui=dusk]');
  await put('나무.json', JSON.stringify({ name: '나무 <b>', vars: { '--key': '#ffb454' }, css: '@import url(https://x.test/a.css); .q{background:url(https://x.test/p.png)}' }));
  await waitFor(`${look} === 'ai #ffb454'`);
  assert.equal(await evalOn(`!${sh}.getElementById('try').hidden && ${sh}.querySelector('#try span').textContent`), '나무 <b>');
  assert.equal(await evalOn(`[...document.adoptedStyleSheets].some((x) => [...x.cssRules].some((r) => /x\\.test/.test(r.cssText)))`), false); // 바깥 주소는 부르지 않는다
  await evalOn('location.reload(); 1').catch(() => {});
  await waitFor(`!!window.Parlor?.view && ${look} === 'ai #b9a8ff'`, 15000); // 정하지 않았으니 되돌아간다
  await waitFor(`!${sh}.getElementById('gear').hidden`);
  await hit('#gear');
  const id = await evalOn(`Parlor.view.opt.files[0].id`);
  await put('나무.json', JSON.stringify({ name: '나무 <b>', vars: { '--key': '#ff0000' }, css: '.q{color:red}' })); // 고쳐서 다시 넣으면 같은 것을 바꾼다
  await waitFor(`${look} === 'ai #ff0000'`);
  assert.deepEqual(await evalOn(`Parlor.view.opt.files.map((f) => f.id)`), [id]);
  await hit('[data-try="1"]');
  await evalOn('location.reload(); 1').catch(() => {});
  await waitFor(`!!window.Parlor?.view && ${look} === 'ai #ff0000' && !${sh}.getElementById('gear').hidden`, 15000);
  await hit('#gear');
  await put('빈.css', '아무것도 아님');
  await waitFor(`!${sh}.querySelector('.err').hidden`);
  assert.equal(await evalOn(`Parlor.view.opt.files.length`), 1);
  await hit('[data-do=bare]');
  assert.deepEqual(await evalOn(`[Parlor.view.opt.files.length, Object.keys(localStorage).filter((k) => k.startsWith('parlor-view:')).length]`), [0, 0]);
  // RisuBard: 처음에는 원래 화면, 닫기(X)가 없는 설정 목록에서도 단추가 나오고 Dusk UI를 고를 수 있다
  await act('RisuBard', '<div id="app"><main data-skin-part="app-shell"><div class="settings-workspace"><nav data-settings-navigation style="width:300px;height:300px"><button data-settings-close style="height:44px">앱으로 돌아가기</button></nav></div></main></div>');
  await evalOn(`localStorage.removeItem('parlor-view'); location.reload(); 1`).catch(() => {});
  await waitFor(`!!window.Parlor?.view && !${sh}.getElementById('gear').hidden`, 15000);
  assert.equal(await evalOn(look), '원래 ');
  await hit('#gear');
  await hit('[data-ui=dusk]');
  assert.equal(await evalOn(look), 'bard #b9a8ff');
  assert.equal(await evalOn(`document.querySelector('.settings-workspace').getAttribute('part')`), 'settings');
  await hit('[data-ui=base]');
  assert.equal(await evalOn(`document.querySelectorAll('[part]').length`), 0);
  assert.equal(await evalOn(`Parlor.back()`), true); // 뒤로 가기는 우리 창부터 닫는다
  assert.equal(await evalOn(`${sh}.getElementById('veil').hidden`), true);
  await mirror.evaluate(`document.getElementById('ui-fx').remove(); document.title = 'x'; 1`);
});


// ── 그림자 DOM으로 만든 플러그인 창(옴니넥서스처럼) ──
const SHADE = `<!doctype html><html><head><style>body{margin:0;background:#123}</style></head><body><p id="boot">업데이트를 마치는 중</p><div id="host"></div><script>
const s = host.attachShadow({ mode: 'open' }), $ = (q) => s.querySelector(q);
s.innerHTML = '<style>.box{position:fixed;inset:0;background:rgb(1,2,3);color:#fff}</style><div class="box"><button id="x">닫기</button><button id="go"><svg width="20" height="20" viewBox="0 0 24 24" stroke="red"><path d="M12 5v14"/></svg></button><b id="n">0</b><input id="in"><p id="out"></p><div id="sc" style="height:80px;overflow:auto"><div style="height:900px">긴 글</div></div><span id="top">-</span><canvas id="cv" width="20" height="10"></canvas><button id="dlg">창</button><button id="pop">쪽지</button><div id="late"></div></div><dialog id="d"><button id="dx">안</button><i id="dn">0</i></dialog><div id="p" popover="manual">쪽지 글</div>';
let n = 0, m = 0;
$('#x').onclick = () => parent.postMessage('close', '*');
$('#go').onclick = () => { $('#n').textContent = ++n; };
$('#in').oninput = (e) => { $('#out').textContent = '받음:' + e.target.value; };
$('#sc').onscroll = (e) => { $('#top').textContent = e.target.scrollTop > 150 ? '내려감' : '위'; };
$('#dlg').onclick = () => $('#d').showModal();
$('#dx').onclick = () => { $('#dn').textContent = ++m; };
$('#pop').onclick = () => $('#p').togglePopover();
$('#cv').getContext('2d').fillRect(0, 0, 20, 10);
boot.remove();
addEventListener('message', (e) => { if (e.data !== 'late') return; const l = $('#late').attachShadow({ mode: 'closed' }); l.innerHTML = '<button id="lb">나중</button>'; const b = l.firstChild; b.onclick = () => { b.textContent = '눌림'; }; });
</script></body></html>`;
const root = `document.querySelector('#plug')?.contentDocument?.querySelector('#host')?.shadowRoot`;
const inRoot = (sel) => `${root}?.querySelector(${JSON.stringify(sel)})`;
const pushAt = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); };
const tapAt = async (expr) => { const p = await evalOn(`(() => { const r = ${expr}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`); await pushAt(p.x, p.y); };
const openShade = () => mirror.evaluate(`(() => { document.getElementById('plug')?.remove(); const f = document.createElement('iframe'); f.id = 'plug'; f.setAttribute('sandbox', 'allow-scripts allow-modals'); f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;z-index:1000'; f.srcdoc = ${JSON.stringify(SHADE)}; document.body.append(f); return 1; })()`);

test('그림자 DOM으로 만든 플러그인 창도 폰에 보이고, 누르기·글 넣기·스크롤이 닿음', async () => {
  await openShade();
  await waitFor(`${inRoot('#n')}?.textContent === '0'`);
  assert.equal(await evalOn(`getComputedStyle(${inRoot('.box')}).backgroundColor`), 'rgb(1, 2, 3)'); // 그림자 안의 모양도 먹는다
  await waitFor(`!document.querySelector('#plug').contentDocument.querySelector('#boot')`); // 처음 화면만 남아 있지 않는다
  await tapAt(inRoot('#go path')); // 폭이 0인 아이콘 선
  await waitFor(`${inRoot('#n')}.textContent === '1'`);
  await tapAt(inRoot('#in'));
  await tab.send('Input.insertText', { text: '음악' });
  await waitFor(`${inRoot('#out')}.textContent === '받음:음악'`);
  assert.equal(await evalOn(`${inRoot('#in')}.value`), '음악');
  await evalOn(`(() => { const s = ${inRoot('#sc')}; s.dispatchEvent(new Event('touchmove', { bubbles: true, composed: true })); s.scrollTop = 200; return 1; })()`);
  await waitFor(`${inRoot('#top')}.textContent === '내려감'`);
  await waitFor(`(() => { const c = ${inRoot('#cv')}; const g = c?.getContext?.('2d'); return !!g && g.getImageData(5, 5, 1, 1).data[3] > 0; })()`); // 그림자 안의 캔버스
});

test('나중에 붙인 그림자(closed)도 보이고 눌리며, 폰을 새로 열어도 그대로임', async () => {
  await mirror.evaluate(`document.getElementById('plug').contentWindow.postMessage('late', '*'); 1`);
  const lb = `${inRoot('#late')}?.shadowRoot?.querySelector('#lb')`;
  await waitFor(`${lb}?.textContent === '나중'`);
  await tapAt(lb);
  await waitFor(`${lb}.textContent === '눌림'`);
  await tab.send('Page.reload');
  await waitFor(`${lb}?.textContent === '눌림'`);
  assert.equal(await evalOn(`${inRoot('#n')}.textContent`), '1');
});

test('showModal 대화 상자와 popover가 폰에서도 맨 위에 뜸', async () => {
  await tapAt(inRoot('#dlg'));
  await waitFor(`${inRoot('#d')}.matches(':modal')`);
  await tapAt(inRoot('#dx'));
  await waitFor(`${inRoot('#dn')}.textContent === '1'`);
  await tab.send('Page.reload');
  await waitFor(`${inRoot('#d')}?.matches(':modal') === true`); // 새로 열어도 떠 있다
  await evalOn(`Parlor.back()`);
  await waitFor(`!${inRoot('#d')}.open`);
  await tapAt(inRoot('#pop'));
  await waitFor(`${inRoot('#p')}.matches(':popover-open')`);
  await tapAt(inRoot('#pop'));
  await waitFor(`!${inRoot('#p')}.matches(':popover-open')`);
});

test('뒤로 가기: 플러그인 창을 한 겹씩 닫고, 스스로 닫지 않는 창은 숨기며, 다시 열 수 있음', async () => {
  const seen = `document.querySelector('#plug').getClientRects().length > 0`;
  await tapAt(inRoot('#dlg'));
  await waitFor(`${inRoot('#d')}.matches(':modal')`);
  assert.equal(await evalOn(`Parlor.back()`), true); // 앱이 뒤로 가지 않는다
  await waitFor(`!${inRoot('#d')}.open`);
  await nap(300);
  assert.equal(await evalOn(seen), true); // 대화 상자만 닫히고 창은 남는다
  assert.equal(await evalOn(`Parlor.back()`), true);
  await waitFor(`!(${seen})`);
  await mirror.evaluate(`document.getElementById('plug').style.display = 'block'; 1`); // 리스의 showContainer처럼
  await waitFor(seen);
  await tapAt(inRoot('#go'));
  await waitFor(`${inRoot('#n')}.textContent === '2'`);
  // 멈춘 플러그인도 잇달아 누르면 묻지 않고 숨긴다
  await mirror.evaluate(`document.getElementById('plug').srcdoc = '<body><button>멈춤</button><script>addEventListener("keydown", () => { const t = Date.now() + 2500; while (Date.now() < t); })<\\/script>'; 1`);
  await waitFor(`document.querySelector('#plug').contentDocument?.querySelector('button')?.textContent === '멈춤'`);
  for (let i = 0; i < 3; i++) await evalOn(`Parlor.back()`);
  await waitFor(`!(${seen})`, 1900);
  await mirror.evaluate(`document.getElementById('plug').remove(); 1`);
  await waitFor(`!document.querySelector('#plug')`);
});

test('뒤로 가기: 리스의 대화 상자는 Escape로 닫고, 닫히지 않으면 붙들지 않음', async () => {
  const put = (attr) => mirror.evaluate(`document.body.insertAdjacentHTML('beforeend', '<div id="al" ${attr} style="position:fixed;inset:0;z-index:50">알림</div>'); 1`);
  await mirror.evaluate(`window.escs = 0; addEventListener('keydown', window.onEsc = (e) => { if (e.key !== 'Escape') return; escs++; if (window.quits) document.getElementById('al')?.remove(); }); window.quits = true; 1`);
  for (const attr of ['role="dialog"', 'class="z-1100"']) {
    await put(attr);
    await waitFor(`!!document.querySelector('#al')`);
    assert.equal(await evalOn(`Parlor.back()`), true);
    await waitFor(`!document.querySelector('#al')`);
  }
  await mirror.evaluate(`window.quits = false; 1`);
  await put('role="dialog"');
  await waitFor(`!!document.querySelector('#al')`);
  assert.equal(await evalOn(`Parlor.back()`), true);
  assert.equal(await evalOn(`Parlor.back()`), false); // 두 번째에는 앱이 뒤로 간다
  await mirror.evaluate(`document.getElementById('al').remove(); removeEventListener('keydown', onEsc); 1`);
  await waitFor(`!document.querySelector('#al')`);
});

test('말 안에 떠 있는 단추와 창은 말풍선이 아니라 화면을 기준으로 자리를 잡음', async () => {
  const long = '<p style="margin:0;height:1500px">긴 말</p>';
  await mirror.evaluate(`document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(`<div id="scr" class="default-chat-screen" style="position:fixed;left:0;top:0;width:360px;height:500px;overflow:auto;background:#fff"><div class="chat-message-container" id="m1">${long}</div><div class="chat-message-container" id="m2">${long}<details><summary id="fb" style="position:fixed;right:10px;bottom:20px;width:50px;height:50px">설정</summary><div id="fw" style="position:fixed;top:10px;left:20px;width:200px;height:100px">설정창</div></details></div></div>`)}); 1`);
  await waitFor(`!!document.querySelector('#fb')`);
  const at = (sel) => evalOn(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.left, r.top].map(Math.round).join(); })()`);
  const want = await evalOn(`[document.documentElement.clientWidth - 60, innerHeight - 70].join()`);
  await waitFor(`document.querySelector('#m2').hasAttribute('data-free')`);
  assert.equal(await at('#fb'), want);
  await evalOn(`document.querySelector('#scr').scrollTop = 1600; 1`);
  await nap(200);
  assert.equal(await at('#fb'), want); // 스크롤해도 화면에 붙어 있다
  await tap('#fb');
  await waitFor(`document.querySelector('#fb').parentNode.open`);
  assert.equal(await at('#fw'), '20,10');
  assert.equal(await evalOn(`document.querySelector('#m1').hasAttribute('data-free')`), false); // 보통 말은 그대로 미뤄 그린다
  // 답변 중에 나중에 생긴 것도
  await mirror.evaluate(`document.getElementById('m1').insertAdjacentHTML('beforeend', '<b id="fl" style="position:fixed;left:7px;top:9px">새</b>'); 1`);
  await waitFor(`document.querySelector('#m1').hasAttribute('data-free')`);
  assert.equal(await at('#fl'), '7,9');
  await mirror.evaluate(`document.getElementById('scr').remove(); 1`);
  await waitFor(`!document.querySelector('#scr')`);
});

test('PC 단축키: 리스가 쓰는 것은 리스로 가고 브라우저의 원래 동작을 막으며, 안 쓰는 것은 그대로 둠', async () => {
  const key = async (key, code, vk, modifiers = 0) => {
    await evalOn(`window.KP = null; addEventListener('keydown', (e) => { KP = e.defaultPrevented; }, { once: true }); 1`);
    await tab.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
    return evalOn('KP');
  };
  // 리스처럼: 주된 글쇠는 이 화면이 도는 컴퓨터로 정한다
  await mirror.evaluate(`window.hot = []; addEventListener('keydown', window.onHot = (e) => { const mac = /mac/i.test(navigator.userAgentData?.platform || navigator.platform);
    if (e.key === ' ' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) { document.getElementById('t').focus(); e.preventDefault(); }
    if ((mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && 'sk'.includes(e.key)) { hot.push(e.key); e.preventDefault(); } }); 1`);
  const hot = () => mirror.evaluate('hot.join("")');
  const until = async (v) => { for (let i = 0; i < 60 && await hot() !== v; i++) await nap(50); assert.equal(await hot(), v); };
  const other = process.platform === 'darwin' ? { platform: 'Windows', nav: 'Win32', mod: 2 } : { platform: 'macOS', nav: 'MacIntel', mod: 4 };
  const mine = process.platform === 'darwin' ? 4 : 2;
  const ua = await evalOn('navigator.userAgent');
  for (const mod of [mine, other.mod]) { // 서버와 같은 운영체제의 PC, 그리고 다른 운영체제의 PC
    if (mod !== mine) await tab.send('Emulation.setUserAgentOverride', { userAgent: ua, platform: other.nav, userAgentMetadata: { platform: other.platform, platformVersion: '10', architecture: 'x86', model: '', mobile: false } });
    await evalOn(`localStorage.removeItem('parlor-keys')`);
    await tab.send('Page.reload');
    await waitFor(`!!document.querySelector('#t') && !!window.Parlor?.back`);
    await waitFor(`document.readyState === 'complete'`);
    await mirror.evaluate('hot.length = 0; document.activeElement?.blur?.(); 1');
    assert.equal(await key('s', 'KeyS', 83, mod), true, '처음부터 페이지 저장이 뜨지 않는다');
    await until('s');
    await key('k', 'KeyK', 75, mod); // 사용자가 리스에서 정한 단축키: 한 번 눌러 보고 배운다
    await until('sk');
    await waitFor(`/k/.test(localStorage.getItem('parlor-keys'))`);
    assert.equal(await key('k', 'KeyK', 75, mod), true);
    await until('skk');
    assert.equal(await key('ㄴ', 'KeyS', 83, mod), true); // 한글 자판
    await until('skks');
    for (let i = 0; i < 2; i++) { assert.equal(await key('j', 'KeyJ', 74, mod), false); await nap(150); } // 리스가 안 쓰는 것
    assert.equal(await key('c', 'KeyC', 67, mod), false); // 복사는 이 기기 것
    assert.equal(await hot(), 'skks');
  }
  assert.equal(await key(' ', 'Space', 32), true); // 스페이스: 입력줄로
  await waitFor(`document.activeElement?.id === 't'`);
  assert.equal(await key(' ', 'Space', 32), false); // 글을 치는 중에는 띄어쓰기
  await tab.send('Emulation.setUserAgentOverride', { userAgent: '' });
  await mirror.evaluate(`removeEventListener('keydown', onHot); 1`);
});
