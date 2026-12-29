// 중계: 집 밖의 폰과 컴퓨터의 미러를 이어 준다. 둘 다 바깥으로 나와 여기서 만나므로 공유기를 만질 필요가 없다.
//   미러  → /v1/home       인증서 주인임을 증명하고 방을 연다(방 이름 = 인증서 지문)
//   폰    → /v1/go/<방>    그 방으로 들어간다. 오가는 것은 폰과 미러가 직접 맺은 암호화 연결이라 여기서는 내용을 볼 수 없다
//   폰    → /v1/code/<값>  8자리 코드로 방 찾기. 답도 코드로 잠겨 있다
// 외부 패키지 없음. 적어 두는 것(주소, 방, 내용)도 없음. 앞단(nginx 등)에서 https를 붙여 쓴다.
import http from 'node:http';
import { createHash, randomBytes, verify, X509Certificate } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const FULL = 1 << 20; // 받는 쪽에 이만큼 밀리면 보내는 쪽을 쉬게 한다

// ── 웹소켓(서버 쪽) ──
function talk(sock, head, { max, onText, onData, onClose }) {
  let buf = Buffer.alloc(0), parts = [], size = 0, kind = 0, hold = 0, dead = false, seen = Date.now();
  const frame = (op, b) => {
    const n = b.length;
    const h = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : (() => { const x = Buffer.alloc(10); x[0] = 0x80 | op; x[1] = 127; x.writeBigUInt64BE(BigInt(n), 2); return x; })();
    if (dead) return true;
    sock.cork(); sock.write(h); const ok = sock.write(b); sock.uncork();
    return ok && sock.writableLength < FULL;
  };
  const me = {
    get seen() { return seen; }, get dead() { return dead; }, sock,
    text: (v) => frame(1, Buffer.from(typeof v === 'string' ? v : JSON.stringify(v))),
    ping: () => frame(9, Buffer.alloc(0)),
    // 받는 쪽이 밀리면 from을 멈췄다가 다 나가면 다시 읽는다
    data(b, from) { if (!frame(2, b) && !dead && sock.writableLength >= FULL) { from.pause(); const go = () => { sock.off('drain', go); sock.off('close', go); from.resume(); }; sock.on('drain', go); sock.on('close', go); } },
    pause() { if (!hold++) sock.pause(); },
    resume() { if (hold && !--hold && !dead) sock.resume(); },
    close(code = 1000) { if (dead) return; frame(8, Buffer.from([code >> 8, code & 255])); end(); },
  };
  function end() { if (dead) return; dead = true; sock.end(); setTimeout(() => sock.destroy(), 1000).unref(); onClose(); }
  function eat(d) {
    seen = Date.now();
    buf = buf.length ? Buffer.concat([buf, d]) : d;
    while (!dead && buf.length >= 2) {
      const op = buf[0] & 15, fin = buf[0] & 128; let n = buf[1] & 127, at = 2;
      if (!(buf[1] & 128)) return me.close(1002); // 손님의 말은 늘 가려져 있어야 한다
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; } else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
      if (n + size > max) return me.close(1009);
      if (buf.length < at + 4 + n) return;
      const b = Buffer.from(buf.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) b[i] ^= buf[at + (i & 3)];
      buf = buf.subarray(at + 4 + n);
      if (op === 8) return me.close();
      if (op === 9) { frame(10, b); continue; }
      if (op === 10) continue;
      if (op) kind = op;
      parts.push(b); size += n;
      if (!fin) continue;
      const all = parts.length === 1 ? parts[0] : Buffer.concat(parts); parts = []; size = 0;
      if (kind === 1) onText?.(all.toString()); else onData?.(all);
    }
  }
  sock.setNoDelay(true); sock.setTimeout(0);
  sock.on('data', eat); sock.on('end', end); sock.on('close', end); sock.on('error', end);
  if (head?.length) eat(head);
  return me;
}

export async function startRelay({ port = 8790, host = '0.0.0.0', behind = false, beat = 15000, limit = {} } = {}) {
  const L = { rooms: 20000, phones: 16, hits: 600, looks: 40, ...limit };
  const rooms = new Map(); // 방 → { ws, phones: Map(번호 → 폰) }
  const codes = new Map(); // 코드로 만든 값 → { box, until, room }
  const all = new Set();
  let hits = new Map();
  const ipOf = (req) => (behind && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress;
  // 통신사는 여러 사람이 주소 하나를 함께 쓰므로 넉넉하게 둔다(1분에)
  const over = (req, what, n) => { const k = what + ipOf(req); const c = (hits.get(k) || 0) + 1; hits.set(k, c); return c > n; };

  const server = http.createServer((req, res) => {
    const say = (s, v) => res.writeHead(s, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(v));
    const m = /^\/v1\/code\/([\w-]{22})$/.exec(req.url);
    if (!m) { say(req.url === '/' ? 200 : 404, { relay: 'dusk-parlor', v: 1 }); return; }
    if (over(req, 'c', L.looks)) { say(429, {}); return; }
    const c = codes.get(m[1]);
    if (c && c.until > Date.now() && rooms.has(c.room)) say(200, { box: c.box }); else say(404, {});
  });

  server.on('upgrade', (req, sock, head) => {
    sock.on('error', () => sock.destroy());
    const no = (s) => sock.end(`HTTP/1.1 ${s} no\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
    const key = req.headers['sec-websocket-key'];
    const go = /^\/v1\/go\/([\w-]{22})$/.exec(req.url);
    if (!key || (!go && req.url !== '/v1/home')) return no(404);
    if (over(req, 'w', L.hits)) return no(429);
    const room = go && rooms.get(go[1]);
    if (go && !room) return no(404); // 미러가 꺼져 있다
    if (go ? room.phones.size >= L.phones : rooms.size >= L.rooms) return no(503);
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
    if (go) phone(sock, head, room); else home(sock, head);
  });

  function home(sock, head) {
    const nonce = randomBytes(24).toString('base64url');
    let mine = null, name = '';
    const late = setTimeout(() => { if (!mine) ws.close(4003); }, 10000);
    const ws = talk(sock, head, {
      max: 1 << 18,
      onText(t) {
        if (t === 'p') return;
        let j; try { j = JSON.parse(t); } catch { return ws.close(1002); }
        if (!mine) {
          try {
            const raw = Buffer.from(String(j.cert), 'base64');
            if (!verify('sha256', Buffer.from('dusk-parlor home ' + nonce), new X509Certificate(raw).publicKey, Buffer.from(String(j.sig), 'base64'))) throw 0;
            name = createHash('sha256').update(raw).digest().subarray(0, 16).toString('base64url');
          } catch { return ws.close(4003); }
          clearTimeout(late);
          mine = { ws, phones: new Map(), next: 0 };
          const old = rooms.get(name); rooms.set(name, mine); old?.ws.close(4001); // 같은 미러가 다시 왔다. 새 것을 쓴다
          ws.text({ ok: 1 });
        } else if ('code' in j) {
          for (const [k, c] of codes) if (c.room === name) codes.delete(k); // 미러마다 코드는 하나
          if (/^[\w-]{22}$/.test(j.code) && String(j.box).length < 1000) codes.set(j.code, { box: String(j.box), room: name, until: Date.now() + Math.min(Number(j.ttl) || 0, 86400) * 1000 });
        }
      },
      onData(b) { if (!mine || b.length < 4) return ws.close(1002); const p = mine.phones.get(b.readUInt32BE(0)); if (b.length === 4) p?.close(4000); else p?.data(b.subarray(4), ws); },
      onClose() { clearTimeout(late); all.delete(ws); if (!mine) return; if (rooms.get(name) === mine) { rooms.delete(name); for (const [k, c] of codes) if (c.room === name) codes.delete(k); } for (const p of mine.phones.values()) p.close(4002); },
    });
    all.add(ws);
    ws.text({ n: nonce });
  }

  function phone(sock, head, room) {
    const id = (room.next = (room.next + 1) >>> 0), tag = Buffer.alloc(4); tag.writeUInt32BE(id);
    const ws = talk(sock, null, {
      max: 1 << 17,
      onData: (b) => room.ws.data(Buffer.concat([tag, b]), ws),
      onClose() { all.delete(ws); room.phones.delete(id); room.ws.data(Buffer.concat([tag, Buffer.from([255])]), ws); },
    });
    room.phones.set(id, ws); all.add(ws);
    if (head?.length) sock.unshift(head);
  }

  // 살아 있는지 확인. 미러에는 글로도 보낸다(Node의 웹소켓은 ping이 왔는지 알려 주지 않는다)
  const tick = setInterval(() => {
    const now = Date.now();
    for (const w of all) { if (now - w.seen > beat * 3) w.close(1001); else w.ping(); }
    for (const r of rooms.values()) r.ws.text('p');
    for (const [k, c] of codes) if (c.until < now) codes.delete(k);
  }, beat);
  const wipe = setInterval(() => { hits = new Map(); }, 60000);
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, host, ok); });
  return { port: server.address().port, get rooms() { return rooms.size; }, async close() { clearInterval(tick); clearInterval(wipe); for (const w of all) { w.close(1001); w.sock.destroy(); } server.closeAllConnections(); await new Promise((r) => server.close(r)); } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await startRelay({ port: Number(process.env.PORT || 8790), host: process.env.HOST || '0.0.0.0', behind: process.env.BEHIND_PROXY === '1' });
  console.log(`[relay] ${r.port} 포트에서 기다리는 중`);
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { await r.close(); process.exit(0); });
}
