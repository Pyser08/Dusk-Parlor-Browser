// 어디서든 연결: 중계(relay/relay.mjs)에 나가서 기다리다가, 밖에서 온 폰을 이 컴퓨터의 미러로 이어 준다.
// 공유기 설정이나 도메인이 필요 없다. 폰과 미러가 맺은 암호화 연결만 통과시키므로 중계는 내용을 볼 수 없다.
import { createCipheriv, createHash, pbkdf2, randomBytes, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const WINDOW = 1 << 18, PIECE = 1 << 14, LINES = 64; // 한 줄에 확인 없이 보낼 수 있는 양, 한 번에 보내는 양, 폰 하나의 줄 수
const OPEN = 1, DATA = 2, END = 3, CREDIT = 4, GONE = 255;

/** 쓸 중계 주소. PARLOR_RELAY=0이면 끈다. 정하지 않으면 relay.txt에 적힌 것 */
export function relayAddress(v = process.env.PARLOR_RELAY) {
  let s = v;
  if (s === undefined || s === '') try { s = readFileSync(new URL('../relay.txt', import.meta.url), 'utf8').split('\n').find((l) => l.trim() && !l.startsWith('#')) || ''; } catch { s = ''; }
  s = s.trim().replace(/\/+$/, '');
  if (!s || s === '0') return '';
  return /^wss?:\/\//.test(s) ? s : 'wss://' + s;
}

/** 8자리 코드에서 찾을 이름과 잠글 열쇠를 만든다. 일부러 오래 걸리게 해서 코드를 하나씩 맞혀 보기 어렵게 한다 */
export const stretch = (code) => new Promise((ok, no) => pbkdf2(code, 'dusk-parlor code 1', 200000, 32, 'sha256', (e, k) => {
  if (e) return no(e);
  const h = (t) => createHash('sha256').update(t).update(k).digest();
  ok({ id: h('id').subarray(0, 16).toString('base64url'), key: h('key') });
}));

export function startFar({ url, me, name, connect, beat = 15000, log = () => {} }) {
  let ws = null, stopped = false, wait = 1000, timer = null, seen = 0, ready = false, told = null;
  const lines = new Map(); // '폰:줄' → 줄
  const put = (phone, type, id, body) => {
    if (ws?.readyState !== 1) return;
    const b = Buffer.allocUnsafe(9 + (body?.length || 0));
    b.writeUInt32BE(phone, 0); b[4] = type; b.writeUInt32BE(id, 5); body?.copy(b, 9);
    ws.send(b);
  };

  function open(phone, id) {
    const key = phone + ':' + id;
    let n = 0; for (const k of lines.keys()) if (k.startsWith(phone + ':')) n++;
    if (lines.has(key) || n >= LINES) return put(phone, END, id);
    const sock = connect();
    const l = { sock, room: WINDOW, queue: [], ate: 0, fresh: true, ended: false };
    lines.set(key, l);
    l.end = (tell) => { if (!lines.delete(key)) return; sock.destroy(); if (tell) put(phone, END, id); };
    l.flush = () => {
      while (l.queue.length && l.room > 0) {
        const d = l.queue[0], n = Math.min(PIECE, l.room, d.length);
        put(phone, DATA, id, d.subarray(0, n)); l.room -= n;
        if (n === d.length) l.queue.shift(); else l.queue[0] = d.subarray(n);
      }
      if (l.queue.length) sock.pause(); else if (l.ended) l.end(true); else sock.resume();
    };
    l.eat = (b) => {
      if (l.fresh) { l.fresh = false; if (b[0] !== 0x16) return l.end(true); } // 암호화 연결만 받는다
      sock.write(b, () => { l.ate += b.length; if (l.ate >= WINDOW / 4 && lines.has(key)) { const c = Buffer.alloc(4); c.writeUInt32BE(l.ate); l.ate = 0; put(phone, CREDIT, id, c); } });
    };
    sock.on('data', (d) => { l.queue.push(d); l.flush(); });
    sock.on('end', () => { l.ended = true; l.flush(); });
    sock.on('error', () => l.end(true));
    sock.on('close', () => { if (!l.queue.length) l.end(true); else l.ended = true; });
  }
  function got(b) {
    if (b.length < 5) return;
    const phone = b.readUInt32BE(0), type = b[4];
    if (type === GONE) { for (const [k, l] of [...lines]) if (k.startsWith(phone + ':')) l.end(false); return; }
    if (b.length < 9) return;
    const id = b.readUInt32BE(5), l = lines.get(phone + ':' + id);
    if (type === OPEN) open(phone, id);
    else if (type === DATA) { if (l) l.eat(b.subarray(9)); else put(phone, END, id); }
    else if (type === END) l?.end(false);
    else if (type === CREDIT && l && b.length >= 13) { l.room += b.readUInt32BE(9); l.flush(); }
  }

  async function tell() {
    const c = told; if (!c || !ready || c.until < Date.now()) return;
    if (!c.sealed) {
      const { id, key } = await stretch(c.code), iv = randomBytes(12), x = createCipheriv('aes-256-gcm', key, iv);
      c.sealed = { code: id, box: Buffer.concat([iv, x.update(JSON.stringify({ pin: me.pin, name: name() })), x.final(), x.getAuthTag()]).toString('base64url') };
    }
    if (told === c && ready) ws.send(JSON.stringify({ ...c.sealed, ttl: Math.ceil((c.until - Date.now()) / 1000) }));
  }

  function join() {
    if (stopped) return;
    let w; try { w = new WebSocket(url + '/v1/home'); } catch (e) { log(e.message); return; }
    ws = w; w.binaryType = 'arraybuffer'; seen = Date.now();
    let over = false;
    const lost = (code) => {
      if (over) return; over = true;
      if (ws === w) { ready = false; ws = null; for (const l of [...lines.values()]) l.end(false); }
      if (stopped) return;
      // 같은 인증서를 쓰는 미러가 하나 더 있으면 서로 밀어내기만 하니 한참 쉰다
      timer = setTimeout(join, code === 4001 ? 60000 : wait * (0.7 + Math.random() * 0.6)); wait = Math.min(wait * 2, 30000);
    };
    w.lost = lost;
    w.onmessage = ({ data }) => {
      seen = Date.now();
      if (typeof data !== 'string') return got(Buffer.from(data));
      if (data === 'p') return w.send('p');
      const j = JSON.parse(data);
      if (j.n) w.send(JSON.stringify({ cert: me.cert.replace(/-----[^-]+-----|\s/g, ''), sig: sign('sha256', Buffer.from('dusk-parlor home ' + j.n), me.key).toString('base64') }));
      if (j.ok) { ready = true; wait = 1000; tell(); }
    };
    w.onclose = (e) => lost(e.code);
    w.onerror = () => lost(0);
  }
  join();
  // 컴퓨터가 잠들었다 깨면 끊긴 줄 모른 채 남는다. 조용하면 새로 잇는다
  const watch = setInterval(() => { const w = ws; if (w && Date.now() - seen > beat * 2.5) { try { w.close(); } catch {} w.lost(0); } }, Math.min(5000, beat));
  watch.unref();

  return {
    url, get ready() { return ready; },
    /** 8자리 코드만 넣어도 밖에서 이 미러를 찾게 한다 */
    code(code, ttl) { told = { code, until: Date.now() + ttl * 1000 }; tell().catch(() => {}); },
    used() { told = null; if (ready) ws.send(JSON.stringify({ code: null })); },
    close() { stopped = true; clearInterval(watch); clearTimeout(timer); const w = ws; ws = null; ready = false; for (const l of [...lines.values()]) l.end(false); try { w?.close(); } catch {} },
  };
}
