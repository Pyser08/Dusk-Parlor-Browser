// 기기 연결: 한 번만 쓰는 8자리 코드(숫자와 영어 대문자)를 만들고, 맞게 넣은 기기를 기억한다.
// 코드는 QR 안에도 들어 있어 비추기만 하면 된다. 리스 비밀번호는 어디에도 넣지 않는다.
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, randomInt, sign, timingSafeEqual } from 'node:crypto';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import dgram from 'node:dgram';
import os from 'node:os';

const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // 헷갈리는 0·O·1·I는 뺀다
export const FIND_PORT = 47777; // 같은 와이파이에서 서버 찾기

export const load = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
export const store = (f, v) => { if (f) try { writeFileSync(f, JSON.stringify(v), { mode: 0o600 }); chmodSync(f, 0o600); } catch {} };

export function createDevices(file) {
  const map = new Map(); // 열쇠 → { id, name, at }
  for (const t of load(file) || []) {
    if (typeof t === 'string') map.set(t, { id: createHash('sha256').update(t).digest('hex').slice(0, 12), name: '예전에 연결한 기기', at: Date.now() });
    else if (t?.key) map.set(t.key, { id: t.id, name: t.name, at: t.at });
  }
  const save = () => store(file, [...map].map(([key, d]) => ({ key, ...d })));
  return {
    has: (k) => map.has(k),
    get size() { return map.size; },
    add(name) { const key = randomBytes(24).toString('base64url'); map.set(key, { id: randomBytes(6).toString('hex'), name: String(name || '이름 없는 기기').replace(/[\x00-\x1f]/g, '').slice(0, 40), at: Date.now() }); save(); return key; },
    list: (me) => [...map].map(([key, d]) => ({ ...d, me: key === me })),
    cut(id) { for (const [key, d] of map) if (d.id === id) { map.delete(key); save(); return key; } return null; },
  };
}

export function createCodes({ ttl = 300, tries = 10 } = {}) {
  let cur = null; let wait = 0;
  return {
    make(life = ttl) { let code = ''; for (let i = 0; i < 8; i++) code += LETTERS[randomInt(LETTERS.length)]; cur = { code, until: Date.now() + life * 1000, left: tries }; return { code, ttl: life }; },
    // 'ok' | 'wrong' | 'wait'. 틀리면 1초 쉬고, 여러 번 틀리면 그 코드는 버린다
    use(typed) {
      if (Date.now() < wait) return 'wait';
      const t = String(typed ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
      const ok = cur && Date.now() < cur.until && t.length === 8 && timingSafeEqual(Buffer.from(t), Buffer.from(cur.code));
      if (ok) { cur = null; return 'ok'; }
      wait = Date.now() + 1000;
      if (cur && --cur.left <= 0) cur = null;
      return 'wrong';
    },
  };
}

// ── 암호화 연결에 쓸 인증서. 앱은 QR에 든 지문과 같은지 확인하므로 다른 컴퓨터가 끼어들 수 없다 ──
const der = (tag, ...parts) => {
  const b = Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p))));
  const len = b.length < 128 ? [b.length] : b.length < 256 ? [0x81, b.length] : [0x82, b.length >> 8, b.length & 255];
  return Buffer.concat([Buffer.from([tag, ...len]), b]);
};
function makeCert() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const alg = der(0x30, der(0x06, [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02])); // ecdsa-with-SHA256
  const name = der(0x30, der(0x31, der(0x30, der(0x06, [0x55, 0x04, 0x03]), der(0x0c, Buffer.from('Dusk Parlor')))));
  const serial = randomBytes(16); serial[0] = (serial[0] & 0x7f) | 0x40;
  const tbs = der(0x30, der(0xa0, der(0x02, [2])), der(0x02, serial), alg, name,
    der(0x30, der(0x17, Buffer.from('200101000000Z')), der(0x18, Buffer.from('20991231235959Z'))), name,
    publicKey.export({ type: 'spki', format: 'der' }));
  const cert = der(0x30, tbs, alg, der(0x03, [0], sign('sha256', tbs, privateKey)));
  const pem = (t, b) => `-----BEGIN ${t}-----\n${b.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${t}-----\n`;
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: pem('CERTIFICATE', cert) };
}
export function identity(file) {
  let me = load(file);
  try { createPrivateKey(me.key); if (!me.id || !me.cert) throw 0; } catch { me = { id: randomBytes(9).toString('base64url'), ...makeCert() }; store(file, me); }
  const raw = Buffer.from(me.cert.replace(/-----[^-]+-----|\s/g, ''), 'base64');
  return { ...me, pin: createHash('sha256').update(raw).digest().subarray(0, 16).toString('base64url') };
}

// 이 컴퓨터의 주소들. 집 안 공유기 주소를 먼저 쓴다
export function lanAddresses() {
  if (process.env.PARLOR_LAN === '0') return []; // 컨테이너 안의 주소는 밖에서 닿을 수 없다
  const rank = (a) => (a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a) ? 2 : a.startsWith('169.254.') ? 9 : 3);
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push({ a: a.address, r: rank(a.address) + (/^(docker|br-|veth|vmnet|vEthernet|virbr|utun|bridge)/i.test(name) ? 5 : 0) });
  return out.sort((x, y) => x.r - y.r).map((x) => x.a);
}

// 같은 와이파이의 앱이 "거기 있나요?"를 외치면 이름과 포트를 알려 준다. 코드 없이는 연결되지 않는다
export function answerFinders(info) {
  const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  s.on('error', () => { try { s.close(); } catch {} });
  s.on('message', (m, from) => { if (m.toString().startsWith('DUSK-PARLOR?')) s.send(JSON.stringify({ parlor: 1, ...info() }), from.port, from.address); });
  s.bind(FIND_PORT);
  s.unref();
  return () => { try { s.close(); } catch {} };
}
