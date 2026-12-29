// 시험용 폰: 안드로이드 앱(Far.java)과 같은 방식으로 중계를 거쳐 미러에 닿는다
import tls from 'node:tls';
import { Duplex } from 'node:stream';

const WINDOW = 1 << 18, PIECE = 1 << 14;
export async function farPhone(url, room) {
  const ws = new WebSocket(`${url}/v1/go/${room}`); ws.binaryType = 'arraybuffer';
  const lines = new Map(); let next = 1; const raw = [];
  const closed = new Promise((r) => { ws.addEventListener('close', (e) => { for (const l of lines.values()) l.destroy(); r(e.code); }); });
  await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', () => no(new Error('방이 없어요')), { once: true }); });
  const put = (type, id, body) => { if (ws.readyState !== 1) return; const b = Buffer.alloc(5 + (body?.length || 0)); b[0] = type; b.writeUInt32BE(id, 1); body?.copy(b, 5); ws.send(b); };
  ws.addEventListener('message', ({ data }) => {
    const b = Buffer.from(data), l = lines.get(b.readUInt32BE(1)); raw.push(b); if (!l) return;
    if (b[0] === 2) { l.waiting += b.length - 5; l.push(b.subarray(5)); } else if (b[0] === 3) { lines.delete(l.id); l.push(null); l.gone = true; } else if (b[0] === 4) { l.room += b.readUInt32BE(5); l.go?.(); }
  });
  const line = () => {
    const id = next++; put(1, id);
    const l = new Duplex({
      read() { if (l.waiting) { const c = Buffer.alloc(4); c.writeUInt32BE(l.waiting); l.waiting = 0; put(4, id, c); } },
      write(d, _, done) { const step = () => { while (d.length && l.room > 0) { const n = Math.min(PIECE, l.room, d.length); put(2, id, d.subarray(0, n)); l.room -= n; d = d.subarray(n); } if (d.length) l.go = step; else { l.go = null; done(); } }; step(); },
      final(done) { put(3, id); lines.delete(id); done(); },
      destroy(e, done) { if (lines.delete(id)) put(3, id); done(e); },
    });
    Object.assign(l, { id, room: WINDOW, waiting: 0 }); lines.set(id, l); return l;
  };
  return { ws, raw, line, closed, close: () => ws.close(), secure: () => new Promise((ok, no) => { const s = tls.connect({ socket: line(), rejectUnauthorized: false }, () => ok(s)); s.on('error', no); }) };
}
/** 암호화 연결 위에서 요청 하나 */
export async function ask(sock, text) {
  sock.write(text); const parts = []; for await (const d of sock) parts.push(d);
  const b = Buffer.concat(parts), i = b.indexOf('\r\n\r\n');
  return { status: Number(b.subarray(9, 12)), head: b.subarray(0, i).toString(), body: b.subarray(i + 4) };
}
