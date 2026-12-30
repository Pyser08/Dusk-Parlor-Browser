// 최소 CDP(Chrome DevTools Protocol) 클라이언트. Node 22 내장 WebSocket만 사용.
export class CDP {
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => {
      ws.onopen = res;
      ws.onerror = () => rej(new Error('CDP 연결 실패: ' + url));
    });
    return new CDP(ws);
  }

  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();
    this.handlers = new Set();
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) p.rej(new Error(`${p.method}: ${m.error.message}`));
        else p.res(m.result);
      } else if (m.method) {
        for (const h of this.handlers) h(m);
      }
    };
    this.gone = new Promise((r) => { // Chrome이 꺼지면 끝난다
      ws.onclose = () => { this.drop(null, 'CDP 연결이 닫힘'); r(); };
    });
  }

  send(method, params = {}, sessionId) {
    if (this.ws.readyState !== 1) return Promise.reject(new Error(method + ': Chrome이 꺼져 있음')); // 안 막으면 답을 끝없이 기다린다
    const id = ++this.seq;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    this.ws.send(JSON.stringify(msg));
    return new Promise((res, rej) => this.pending.set(id, { res, rej, method, sessionId }));
  }

  // 답이 올 수 없게 된 명령을 끝낸다. 화면이 죽으면 그 화면(sessionId)에 보낸 것에는 답이 오지 않는다
  drop(sessionId, why) {
    for (const [id, p] of this.pending) if (!sessionId || p.sessionId === sessionId) { this.pending.delete(id); p.rej(new Error(`${p.method}: ${why}`)); }
  }

  on(fn) {
    this.handlers.add(fn);
    return () => this.handlers.delete(fn);
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

// 탭 하나에 붙은 세션 핸들
export function session(cdp, sessionId) {
  return {
    id: sessionId,
    send: (method, params) => cdp.send(method, params, sessionId),
    on: (fn) => cdp.on((m) => { if (m.sessionId === sessionId) fn(m); }),
  };
}

export async function openPage(cdp, url = 'about:blank') {
  const { targetId } = await cdp.send('Target.createTarget', { url });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  return { ...session(cdp, sessionId), targetId };
}
