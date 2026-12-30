// 켜져 있는 미러에서 새 연결 코드와 QR을 받아 터미널에 보여 준다: node src/pair-cli.mjs [--hours 3]  (코드를 오래 쓰고 싶을 때, 최대 24)
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { qrText } from './qr.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
// 설치해서 쓰면 데이터가 data/profile에 있고, 개발할 때는 .parlor-profile에 있다
const dir = process.env.PARLOR_PROFILE || [here('../data/profile'), here('../.parlor-profile')].find((d) => existsSync(path.join(d, 'parlor-local.json'))) || here('../.parlor-profile');
// 도커 안에서는 컴퓨터의 주소를 모른다. 앱은 같은 와이파이에서 찾아내니 그대로 되고, 브라우저로 쓸 사람에게만 알린다
const where = (url) => { const at = url.split('/')[2]; return process.env.PARLOR_LAN === '0' && at.startsWith('127.') ? `아직 몰라요. 앱은 같은 와이파이에서 저절로 찾아요\n        앱 없이 쓰려면 폰 브라우저로 http://<이 컴퓨터의 주소>:${at.split(':')[1]}/__parlor/pair 를 열어 주세요` : at; };
export function show({ code, url, ttl }) {
  console.log(`\n${qrText(url)}\n\n  폰의 Dusk Parlor 앱으로 비추거나 코드를 넣어 주세요.\n\n  코드  ${code.slice(0, 4)} ${code.slice(4)}   (${ttl >= 7200 ? Math.round(ttl / 3600) + '시간' : Math.round(ttl / 60) + '분'} 안에 한 번만 쓸 수 있어요)\n  주소  ${where(url)}\n`);
}
export async function pair({ wait = 0, hours = 0 } = {}) {
  const until = Date.now() + wait;
  for (;;) {
    try {
      const { port, key } = JSON.parse(readFileSync(path.join(dir, 'parlor-local.json'), 'utf8'));
      const r = await fetch(`http://127.0.0.1:${port}/__parlor/pair/new${hours > 0 ? `?ttl=${Math.round(hours * 3600)}` : ''}`, { method: 'POST', headers: { 'x-parlor-key': key }, signal: AbortSignal.timeout(5000) });
      if (r.ok) return show(await r.json());
    } catch {}
    if (Date.now() >= until) throw new Error('미러가 켜져 있지 않아요. 먼저 미러를 켠 뒤 다시 해 주세요');
    await new Promise((r) => setTimeout(r, 1000));
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const h = process.argv.indexOf('--hours');
  pair({ wait: Number(process.env.PARLOR_WAIT || 0) * 1000, hours: h > 0 ? Number(process.argv[h + 1]) || 0 : 0 }).catch((e) => { console.error(e.message); process.exit(1); });
}
