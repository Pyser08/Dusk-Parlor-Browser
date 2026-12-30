// 설치가 끝나고 켜진 리스에 폰처럼 연결해 본다: node test/install-check.mjs <리스 폴더> [사진 이름]
// 도커는 리스 이름 대신 포트를 적고 compose 파일이 있는 폴더에서: node <이 파일> docker:6001 [사진 이름]
// 코드 넣기 → 리스 화면이 뜨는지 → 다시 열기 → PC 주소도 되는지. 하나라도 안 되면 1로 끝난다.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launchChrome } from '../src/chrome.mjs';
import { CDP, openPage } from '../src/cdp.mjs';

const [, , root, shotTo] = process.argv, dir = path.join(root, 'Dusk-Parlor'), zz = (ms) => new Promise((r) => setTimeout(r, ms));
const dock = /^docker:(\d+)$/.exec(root)?.[1], { port } = dock ? { port: dock } : JSON.parse(readFileSync(path.join(dir, 'parlor.json'), 'utf8')), keyFile = path.join(dir, 'data', 'profile', 'parlor-local.json');
const until = async (what, f, ms) => { const t = Date.now(); for (;;) { const v = await Promise.resolve().then(f).catch(() => null); if (v) { console.log(`됨  ${what} (${((Date.now() - t) / 1000).toFixed(1)}초)`); return v; } if (Date.now() - t > ms) throw new Error(`안 됨  ${what}`); await zz(300); } };
let chrome, bad = 0;
try {
  await until('미러가 켜짐', () => (dock || existsSync(keyFile)) && fetch(`http://127.0.0.1:${port}/__parlor/`).then((r) => r.status < 500), 150000);
  const local = dock ? null : JSON.parse(readFileSync(keyFile, 'utf8'));
  const { code } = await until('연결 코드 만들기', async () => { if (dock) return { code: /코드 +(\w{4}) (\w{4})/.exec(execFileSync('docker', ['compose', 'exec', '-T', 'parlor', 'node', 'src/pair-cli.mjs'], { encoding: 'utf8' }))?.slice(1).join('') }; const r = await fetch(`http://127.0.0.1:${local.port}/__parlor/pair/new`, { method: 'POST', headers: { 'x-parlor-key': local.key } }); return r.ok && r.json(); }, 60000);
  chrome = await launchChrome(); const t = await openPage(await CDP.connect(chrome.wsUrl));
  await t.send('Runtime.enable'); await t.send('Page.enable');
  await t.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 860, deviceScaleFactor: 1, mobile: true });
  const ev = async (e) => (await t.send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result.value;
  await t.send('Page.navigate', { url: `http://127.0.0.1:${port}/__parlor/` });
  await until('코드 넣는 화면', () => ev(`!!document.querySelector('input')`), 15000);
  await ev(`document.querySelector('input').focus()`); await t.send('Input.insertText', { text: code }); await zz(300);
  await ev(`(() => { const i = document.querySelector('input'); if (i?.form && location.pathname.includes('__parlor')) i.form.requestSubmit(); })()`);
  const seen = `!!window.Parlor && document.querySelectorAll('button').length > 0 && document.body.innerText.trim().length > 10`;
  await until('폰에 리스 화면', () => ev(seen), 60000);
  await t.send('Page.reload'); await zz(200); await until('다시 열기(코드 없이)', () => ev(seen), 20000); await zz(1500);
  console.log('화면 글자:', JSON.stringify((await ev('document.body.innerText')).trim().slice(0, 160)));
  if (shotTo) writeFileSync(shotTo, Buffer.from((await t.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await until('PC 주소', () => fetch(`http://127.0.0.1:${port}/`).then((r) => r.status === 200), 10000);
} catch (e) { bad = 1; console.log(e.message); }
await Promise.race([chrome?.close(), zz(3000)]); process.exit(bad);
