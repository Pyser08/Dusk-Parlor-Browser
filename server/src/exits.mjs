// 이미 있는 출구(도메인, 터널, 포트 열기) 쓰기. 미러는 리스가 쓰던 포트를 이어받으므로, 그 포트를 가리키던 바깥 주소로 저절로 나간다.
// 여기서는 그 주소가 무엇인지 알아내 QR과 앱에 넣고, 밖에서 온 요청을 리스가 '이 컴퓨터의 요청'으로 착각하지 않게 한다.
import net from 'node:net';
import { lanAddresses, load, store } from './pair.mjs';

const DAY = 86400000;
const isHere = (h) => /^(localhost|.*\.localhost|127\.[\d.]+|0\.0\.0\.0|::1|)$/.test(String(h).toLowerCase().replace(/^\[|\]$/g, ''));
const parse = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x : null; } catch { return null; } };
const first = (v) => String(v || '').split(',')[0].trim();

/** 이 컴퓨터가 아닌 곳에서 왔는지. 앞단 서버나 터널은 이 컴퓨터에서 이어 오므로 남긴 표시까지 본다 */
export function outside(req) {
  const h = req.headers, from = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (!isHere(from) || req.socket.encrypted) return true; // 암호화 연결은 앱(폰)만 쓴다
  if (h['x-forwarded-for'] || h['x-real-ip'] || h['cf-connecting-ip'] || h.forwarded) return true;
  return [`http://${h.host || ''}`, h.origin, h.referer].some((u) => { const x = u && parse(u); return x && !isHere(x.hostname); });
}
/** 리스로 넘길 때 어디서 왔는지 적는다. 앞단 서버가 이미 적었으면 그 뒤에 잇는다 */
export function mark(req, headers) {
  const from = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (outside(req)) headers['x-forwarded-for'] = [headers['x-forwarded-for'], from].filter(Boolean).join(', ');
  return headers;
}

/** 비밀번호 없는 RisuBard는 이 컴퓨터의 요청을 로그인 없이 받는다. 그럴 때는 밖에서 온 요청을 넘기지 않는다 */
export function createGuard(target) {
  let until = 0, open = false, asking = null;
  const ask = async () => {
    const r = await fetch(new URL('/api/test_auth', target), { signal: AbortSignal.timeout(5000) }).catch(() => null);
    const j = r && await r.json().catch(() => null);
    open = !r || (j?.status === 'success' && !!j.token); // 답이 없으면 알 수 없으니 넘기지 않는다
    until = Date.now() + (open ? 1000 : 60000);
    asking = null;
  };
  return async (req) => { if (!outside(req)) return false; if (Date.now() > until) await (asking ||= ask()); return open; };
}
export const LOCKED = '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>리스</title>'
  + '<body style="font:17px/1.6 system-ui,sans-serif;background:#21222d;color:#f8f8f2;padding:24px;word-break:keep-all"><p>리스에 비밀번호가 없어서 다른 기기에서는 열 수 없어요.</p>'
  + '<p>리스가 있는 컴퓨터에서 비밀번호를 정하거나, <a href="/__parlor/" style="color:#b9a8ff">연결 코드로 들어와 주세요.</a></p>';

/** 바깥 주소 배우기. 반드시 로그인이 확인된 요청만 넣는다(아무나 엉뚱한 주소를 심지 못하게) */
export function createExits(file, fixed = []) {
  let list = (Array.isArray(load(file)) ? load(file) : []).filter((e) => e && parse(e.url) && Number(e.at));
  const set = [fixed].flat().filter(Boolean).map((u) => parse(/^https?:/.test(u) ? u : 'https://' + u)).filter(Boolean).map((u) => u.origin);
  // 임시 터널 주소는 켤 때마다 바뀌므로 금방 잊는다
  const fresh = (e) => Date.now() - e.at < (/\.trycloudflare\.com$/.test(new URL(e.url).hostname) ? 1 : 60) * DAY;
  return {
    learn(req) {
      const h = req.headers, https = first(h['x-forwarded-proto']) === 'https' || req.socket.encrypted;
      // 브라우저가 적는 주소가 가장 정확하다. 앞단 서버가 Host를 바꿔 놓는 일이 많다
      const u = [h.origin, h.referer, `${https ? 'https' : 'http'}://${first(h['x-forwarded-host']) || h.host || ''}`].map((x) => x && parse(x)).find((x) => x && !isHere(x.hostname));
      if (!u || req.socket.encrypted || u.hostname === 'dusk-parlor' || lanAddresses().includes(u.hostname)) return; // 집 안 주소는 늘 새로 알아낸다
      const old = list.find((e) => e.url === u.origin);
      if (old && Date.now() - old.at < DAY / 4) return;
      list = [{ url: u.origin, at: Date.now() }, ...list.filter((e) => e.url !== u.origin && fresh(e))].slice(0, 6);
      store(file, list);
    },
    /** web: 도메인 주소, raw: 공유기에서 이 포트를 열어 둔 주소 */
    get() {
      const all = [...new Set([...set, ...list.filter(fresh).map((e) => e.url)])].map((x) => new URL(x));
      return { web: all.filter((x) => x.protocol === 'https:').map((x) => x.origin), raw: all.filter((x) => x.protocol === 'http:' && net.isIPv6(x.hostname.replace(/^\[|\]$/g, '')) === false).map((x) => `${x.hostname}:${x.port || 80}`) };
    },
  };
}
