import http from 'node:http';
import https from 'node:https';
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, createWriteStream, createReadStream, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { randomBytes, createHash, sign } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CDP, openPage, session } from './cdp.mjs';
import { launchChrome } from './chrome.mjs';
import { createShrinker } from './images.mjs';
import { relayAddress, startFar } from './far.mjs';
import { createExits, createGuard, LOCKED, mark } from './exits.mjs';
import { answerFinders, createCodes, createDevices, identity, lanAddresses } from './pair.mjs';
import { qrSvg } from './qr.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
// PARLOR_PAINT=1이면 서버 화면도 그린다(서버 화면을 캡처해 문제를 찾을 때)
const AGENT = (process.env.PARLOR_PAINT ? 'window.__parlorPaint = 1;\n' : '') + readFileSync(here('./agent.js'), 'utf8');
const CLIENT_HTML = readFileSync(here('../client/index.html'), 'utf8');
// 폰이 받는 코드 한 벌: 미러 + 새 화면(view.js 안에 view.css를 넣음). 파일이 바뀌면 다시 묶는다.
const PARTS = ['../client/mirror.js', '../client/view.js', '../client/view.css', '../client/sheet.css', '../client/bard.css'].map(here);
let bundle = null;
function clientJs() {
  const at = PARTS.map((f) => statSync(f).mtimeMs).join();
  if (bundle?.at === at) return bundle;
  const [mirror, view, css, sheet, bard] = PARTS.map((f) => readFileSync(f, 'utf8'));
  const small = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '\n').trim();
  const js = Buffer.from(mirror + '\n' + view.replace("'__VIEW_CSS__'", () => JSON.stringify([...css.split('/* ── 채팅 ── */'), bard].map(small))).replace('__SHEET_CSS__', () => small(sheet)));
  return (bundle = { at, js, gz: zlib.gzipSync(js, { level: 9 }), tag: `"${createHash('sha256').update(js).digest('base64url').slice(0, 16)}"` });
}
const LOGIN_HTML = readFileSync(here('../client/login.html'));
// 폰 데이터를 아끼려고 글로 된 것은 압축해 보낸다
const TEXTY = /^(text\/|application\/(json|javascript|xml|manifest\+json)|image\/svg)/i;
const canGzip = (req) => /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));

const KEYS = {
  Enter: 13, Escape: 27, Tab: 9, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
};
const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-encoding', 'content-length', 'upgrade']);

/**
 * 서버 Chrome에서 target(리수 주소)을 열고, 폰에는 DOM 변화만 보내는 미러 서버.
 * @param {{target:string, port?:number, host?:string, chromeBin?:string, userDataDir?:string}} o
 */
export async function startMirror(o) {
  const target = new URL(o.target);
  const chrome = await launchChrome({ bin: o.chromeBin, userDataDir: o.userDataDir });
  const cdp = await CDP.connect(chrome.wsUrl);
  const page = await openPage(cdp);
  await page.send('Performance.enable').catch(() => {}); // 상태 페이지의 메모리·노드 수
  const clients = new Set();
  let current = null; // 지금 탭을 쓰는 폰 { sid, res }
  let owner = '';     // 마지막으로 탭을 쓴 폰의 sid. 화면 연결이 잠깐 끊겨도(앱이 뒤로 감·와이파이 바뀜) 이 폰의 입력은 받는다
  const bye = (c) => { clients.delete(c.res); c.res.end('event: bye\ndata: {}\n\n'); };

  // 서버 → 폰 메시지: { f: 프레임 키, ops: [...] }. 최상위 프레임 키는 'top'.
  const dbg = process.env.PARLOR_DEBUG ? (...a) => console.error('[dbg]', ...a) : () => {};
  // 상태(/__parlor/stats): 최근 1분 동안 폰으로 보낸 양과 종류, 최근 입력 처리 시간
  const stats = { sent: [], wire: [], events: [], stalls: [], crashes: [], held: 0 };
  const statSent = (bytes, kind) => {
    const now = Date.now();
    stats.sent.push([now, bytes, kind]);
    while (stats.sent.length && stats.sent[0][0] < now - 60000) stats.sent.shift();
  };
  const statWire = (bytes) => {
    const now = Date.now();
    stats.wire.push([now, bytes]);
    while (stats.wire.length && stats.wire[0][0] < now - 60000) stats.wire.shift();
  };
  // 폰으로 가는 줄기. 같은 모양이 되풀이되는 내용이라 압축하면 크게 준다.
  // 한 줄을 쓸 때마다 바로 내보내야(FLUSH) 답변이 끊기지 않고 이어진다.
  // brotli는 앞서 보낸 4MB를 기억해서, 같은 화면을 다시 보낼 때 거의 들지 않는다(진짜 리스 화면 4.5KB → 0.1KB. gzip은 32KB만 기억).
  const openStream = (req, res, headers) => {
    const br = /\bbr\b/i.test(String(req.headers['accept-encoding'] || ''));
    if (!br && !canGzip(req)) {
      res.writeHead(200, headers);
      return { write: (s) => { statWire(Buffer.byteLength(s)); res.write(s); }, end: (s) => res.end(s) };
    }
    res.writeHead(200, { ...headers, 'content-encoding': br ? 'br' : 'gzip', vary: 'accept-encoding' });
    const Z = zlib.constants;
    const gz = br
      ? zlib.createBrotliCompress({ flush: Z.BROTLI_OPERATION_FLUSH, params: { [Z.BROTLI_PARAM_MODE]: Z.BROTLI_MODE_TEXT, [Z.BROTLI_PARAM_QUALITY]: 5, [Z.BROTLI_PARAM_LGWIN]: 22 } })
      : zlib.createGzip({ flush: Z.Z_SYNC_FLUSH });
    gz.on('data', (b) => { statWire(b.length); res.write(b); });
    gz.on('end', () => res.end());
    gz.on('error', () => res.end());
    res.on('close', () => gz.destroy());
    return { write: (s) => { if (!gz.destroyed) gz.write(s); }, end: (s) => { if (!gz.destroyed) gz.end(s); } };
  };
  // 플러그인의 모양 글(<style>)은 수백 KB인데 거의 바뀌지 않는다. 긴 것은 이름(해시)만 보내고,
  // 폰은 그 이름으로 한 번만 받아 저장해 두고 다시 쓴다(/__parlor/text).
  const LONG = 4096;
  const texts = new Map(); // 해시 → { raw, br }
  let textSize = 0;
  const keepText = (v) => {
    const h = createHash('sha1').update(v).digest('hex');
    const had = texts.get(h);
    if (had) { texts.delete(h); texts.set(h, had); return h; }
    const raw = Buffer.from(v);
    texts.set(h, { raw, br: null });
    textSize += raw.length;
    for (const [k, t] of texts) { if (textSize <= 32e6 || k === h) break; texts.delete(k); textSize -= t.raw.length; }
    return h;
  };
  const lighten = (opsJson) => {
    if (opsJson.length < LONG || !opsJson.includes('"n":"style"')) return null;
    const x = new Set();
    const walk = (n) => {
      if (!n) return;
      if (n.s) walk(n.s); // 그림자 DOM 안
      for (const c of n.c || []) {
        if (n.n === 'style' && c.v?.length > LONG) { c.x = keepText(c.v); delete c.v; x.add(c.x); } else walk(c);
      }
    };
    const ops = JSON.parse(opsJson);
    for (const op of ops) { if (op.root) walk(op.root); else if (op.c || op.s) walk(op); }
    return x.size ? `"x":${JSON.stringify([...x])},"ops":${JSON.stringify(ops)}` : null;
  };
  // 화면이 바뀐 기록. 차례 번호(n)를 붙여 최근 것을 들고 있다가, 잠깐 나갔다 온 폰에는 놓친 것만 보낸다.
  // 소리·알림·파일처럼 그때 한 번으로 끝나는 것은 넣지 않는다(예전처럼 폰이 없으면 버린다).
  const SCREEN = /^(snap|kids|attr|text|more|val|scroll|canvas|frame|shade|modal|pop)$/;
  const LOG_MAX = 1e6;
  let seq = 0, logSize = 0, log = []; // { n, f, ops, all: 화면 전체인지 }
  let whole = false; // 기록을 줄이지 않는다(재우기 전에 화면 전체를 남겨 둘 때)
  let hush = false; // 리스를 새로 여는 동안의 화면은 보내지 않는다. 다 열린 뒤의 화면(soft)부터 다시 보낸다
  const ANYTIME = /^(doze|dialog|file|download|open|notify|clip|clipread|speak|speak-cancel)$/;
  const lineOf = (res, e, kind) => {
    const body = (res.light && (e.light ??= lighten(e.ops))) || `"ops":${e.ops}`;
    statSent(body.length, kind);
    return `data: {"f":${JSON.stringify(e.f)},${e.n ? `"n":${e.n},` : ''}${body}}\n\n`;
  };
  const broadcast = (f, opsJson) => {
    dbg('보냄', f, opsJson.slice(0, 80));
    const kind = opsJson.slice(0, 40).match(/"op":"([\w-]+)"/)?.[1] || '?';
    if (hush) {
      if (kind === 'snap' && f === 'top' && opsJson.startsWith('[{"op":"snap","soft":1')) hush = false;
      else if (!ANYTIME.test(kind)) return;
    }
    const e = { n: 0, f, ops: opsJson };
    if (SCREEN.test(kind)) {
      e.n = ++seq;
      e.all = kind === 'snap' && f === 'top';
      if (e.all) { log = []; logSize = 0; } // 전체가 새로 가면 그 앞은 필요 없다
      log.push(e);
      logSize += opsJson.length;
      while (logSize > LOG_MAX && !whole) logSize -= log.shift().ops.length;
    }
    for (const res of clients) res.write(lineOf(res, e, kind));
  };
  /** 폰이 at번까지 받았다면 그 뒤만 보낸다. 기록이 모자라면 false */
  const resume = (res, at) => {
    if (!(at > 0) || at > seq) return false;
    if (at < seq) {
      if (!log.length || (log[0].n > at + 1 && !log[0].all)) return false;
      for (const e of log) if (e.n > at) res.write(lineOf(res, e, 'resume'));
    }
    return true;
  };

  // ── 프레임 표 (DESIGN-frames.md) ──
  // key → { key, frameId, sess(세션 핸들), contextId, parentSess, owner(부모 문서의 iframe 노드 id), parentKey }
  const frames = new Map();
  const keyByFrameId = new Map();
  const keyByContext = new Map(); // `${sessionId}:${contextId}` → key
  const early = new Map(); // 맥락 등록 전에 온 메시지
  let nextFrame = 1;
  let topFrameId = null;

  const frameKeyFor = (frameId) => {
    if (frameId === topFrameId) return 'top';
    let k = keyByFrameId.get(frameId);
    if (!k) { k = 'f' + nextFrame++; keyByFrameId.set(frameId, k); }
    return k;
  };

  async function evalIn(rec, expression) {
    if (nap && !going && !opening) throw new Error('리스 화면이 쉬는 중'); // 닫힌 화면에 물으면 답이 영영 오지 않는다
    const params = { expression, returnByValue: true, awaitPromise: true };
    if (rec.contextId) params.contextId = rec.contextId;
    const r = await rec.sess.send('Runtime.evaluate', params);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  const evaluate = (expression, key = 'top') => {
    const rec = frames.get(key);
    if (!rec) return Promise.reject(new Error('프레임 없음: ' + key));
    return evalIn(rec, expression);
  };

  // iframe 요소(부모 문서)와 프레임을 짝지어 폰에 알린다.
  async function linkOwner(rec) {
    try {
      const { backendNodeId } = await rec.parentSess.send('DOM.getFrameOwner', { frameId: rec.frameId });
      const { object } = await rec.parentSess.send('DOM.resolveNode', { backendNodeId });
      const r = await rec.parentSess.send('Runtime.callFunctionOn', {
        objectId: object.objectId,
        // 이 함수는 iframe 요소가 속한(부모) 문서에서 실행된다.
        functionDeclaration: 'function () { return window.__parlor ? [__parlor.idOf(this), window.__parlorKey || "top"] : [0, "top"]; }',
        returnByValue: true,
      });
      rec.parentSess.send('Runtime.releaseObject', { objectId: object.objectId }).catch(() => {});
      dbg('linkOwner', rec.key, JSON.stringify(r.result.value ?? r.exceptionDetails?.text));
      [rec.owner, rec.parentKey] = r.result.value || [0, 'top'];
      if (rec.owner) broadcast(rec.parentKey, JSON.stringify([{ op: 'frame', owner: rec.owner, key: rec.key }]));
    } catch (e) {
      dbg('linkOwner 실패', rec.key, e.message);
      // 이미 사라진 프레임 등
    }
  }

  function onContext(sess, parentSess, m) {
    const c = m.params.context;
    const frameId = c.auxData?.frameId;
    if (!frameId || !c.auxData?.isDefault) return;
    const key = frameKeyFor(frameId);
    dbg('맥락', key, frameId.slice(0, 8), c.id, sess.id?.slice(0, 8));
    const ck = `${sess.id}:${c.id}`;
    keyByContext.set(ck, key);
    const q = early.get(ck);
    if (q) { early.delete(ck); for (const payload of q) broadcast(key, payload); }
    let rec = frames.get(key);
    if (!rec) {
      rec = { key, frameId, sess, parentSess: key === 'top' ? null : parentSess, owner: 0, parentKey: null };
      frames.set(key, rec);
    }
    rec.sess = sess;
    rec.contextId = c.id;
    if (key === 'top') { outside = 0; unguard(); } // 방금 새로 연 화면은 최신이다
    // 자식 iframe의 부모가 어느 프레임인지 알아낼 수 있도록 문서에 자기 키를 적어 둔다.
    sess.send('Runtime.evaluate', { expression: `window.__parlorKey = ${JSON.stringify(key)}`, contextId: c.id }).catch(() => {});
    if (key !== 'top') linkOwner(rec);
  }

  function dropFrame(frameId) {
    const key = keyByFrameId.get(frameId);
    if (!key) return;
    frames.delete(key);
    keyByFrameId.delete(frameId);
    for (const [ck, k] of keyByContext) if (k === key) keyByContext.delete(ck);
  }

  let loose = false, locked = false, guarding = false, due = false, working = 0, asked = null; // 'PC에서 쓴 것 지키기'에서 쓴다
  let outside = 0, touched = 0, leftAt = Date.now(); // PC에서 마지막으로 저장한 때, 폰이 마지막으로 만진 때, 폰이 마지막으로 나간 때
  // '쉬는 화면 재우기'에서 쓴다
  let nap = null;     // 재웠으면 { place, at }
  let opening = null; // 리스를 새로 여는 중이면 그 약속
  let going = null;   // 재우는 중이면 그 약속
  let openedAt = Date.now(), busyAt = 0, buried = null, stopped = false, awake = false; // awake: 재울 수 없는 Chrome
  let pcCalls = 0, pcAt = 0; // PC에서 이 서버를 거쳐 가는 중인 요청 수, 마지막으로 저장하거나 답변을 받은 때
  const calls = new Map(); // 폰이 없는 동안 리스가 보낸 요청. 번호 → { t, save }

  // 대화상자(alert/confirm/prompt). 폰이 답할 때까지 열어 두고, 폰이 없으면 바로 닫는다.
  let dialog = null; // { sess, type }
  function onDialog(sess, p) {
    dbg('대화상자', sess.id?.slice(0, 8), p.type, p.message, '폰', clients.size);
    if (p.type === 'beforeunload' || !clients.size) {
      sess.send('Page.handleJavaScriptDialog', { accept: p.type !== 'confirm' }).catch(() => {});
      return;
    }
    dialog = { sess, type: p.type };
    broadcast('top', JSON.stringify([{ op: 'dialog', type: p.type, message: p.message, value: p.defaultPrompt || '' }]));
  }

  // 한 세션(최상위 탭 또는 OOPIF)을 미러용으로 준비한다.
  async function setupSession(sess, parentSess) {
    sess.on((m) => {
      if (m.method === 'Runtime.bindingCalled' && m.params.name === '__parlorEmit') {
        if (m.params.payload.startsWith('{"stall":')) {
          try { const { ms, at, by, calls } = JSON.parse(m.params.payload).stall; stats.stalls.push({ at: new Date(at).toISOString().slice(11, 19), ms, by, ...(calls?.length ? { '플러그인이 부른 것': calls } : {}) }); if (stats.stalls.length > 40) stats.stalls.shift(); } catch {}
          return;
        }
        const ck = `${sess.id}:${m.params.executionContextId}`;
        const key = keyByContext.get(ck);
        if (key) broadcast(key, m.params.payload);
        else {
          // 실행 맥락 등록보다 먼저 온 메시지는 등록될 때까지 보관한다.
          let q = early.get(ck);
          if (!q) early.set(ck, (q = []));
          q.push(m.params.payload);
        }
      } else if (m.method === 'Runtime.executionContextCreated') {
        onContext(sess, parentSess || sess, m);
      } else if (m.method === 'Page.frameDetached' && m.params.reason !== 'swap') {
        dropFrame(m.params.frameId);
      } else if (m.method === 'Page.javascriptDialogOpening') {
        onDialog(sess, m.params);
      } else if (m.method === 'Page.fileChooserOpened') {
        onFileChooser(sess, m.params);
      } else if (m.method === 'Input.dragIntercepted') {
        drag.data = m.params.data;
      } else if (m.method === 'Target.attachedToTarget') {
        const info = m.params.targetInfo;
        dbg('연결', info.type, info.url, info.targetId.slice(0, 8));
        const child = session(cdp, m.params.sessionId);
        if (info.type === 'iframe') {
          setupSession(child, sess).catch((e) => console.error('[parlor] 프레임 연결 실패', e.message));
        } else {
          // 워커 등은 미러 대상이 아님: 멈춘 채로 두지 않도록 실행만 시키고 뗀다.
          child.send('Runtime.runIfWaitingForDebugger').catch(() => {});
          sess.send('Target.detachFromTarget', { sessionId: m.params.sessionId }).catch(() => {});
        }
      } else if (m.method === 'Target.detachedFromTarget') {
        if (m.params.targetId) dropFrame(m.params.targetId);
      }
    });
    await sess.send('Page.enable');
    if (!parentSess) topFrameId = (await sess.send('Page.getFrameTree')).frameTree.frame.id;
    await sess.send('Runtime.enable');
    await sess.send('Runtime.addBinding', { name: '__parlorEmit' });
    await sess.send('Page.addScriptToEvaluateOnNewDocument', { source: AGENT, runImmediately: true });
    // 파일 창은 서버 화면에 뜨면 아무도 못 고르므로 가로채서 폰에서 고르게 한다.
    await sess.send('Page.setInterceptFileChooserDialog', { enabled: true }).catch(() => {});
    // 플러그인 iframe은 별도 프로세스(OOPIF)라 자동 연결로 받는다. 에이전트를 심기 전까지 멈춰 둔다.
    // iframe만 받는다. 서비스 워커까지 받으면 멈춘 채 풀리지 않아 공식 RisuAI가 로딩에서 넘어가지 못한다.
    await sess.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'iframe' }, { exclude: true }] });
    if (parentSess) await sess.send('Runtime.runIfWaitingForDebugger');
  }

  // ── 파일 가져오기·내보내기 ──
  const work = mkdtempSync(path.join(os.tmpdir(), 'parlor-files-'));
  const downloadDir = path.join(work, 'down');
  const uploadDir = path.join(work, 'up');
  mkdirSync(downloadDir);
  mkdirSync(uploadDir);
  const choosers = new Map(); // id → { sess, backendNodeId, multiple, accept }
  let nextChooser = 1;
  async function onFileChooser(sess, p) {
    let accept = '';
    let done = async () => {};
    try {
      const { object } = await sess.send('DOM.resolveNode', { backendNodeId: p.backendNodeId });
      const call = (fn, ...args) => sess.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: fn, arguments: args.map((value) => ({ value })), returnByValue: true });
      const r = await call('function () { return (this.ownerDocument.defaultView.__parlor?.pick(this) ?? this.accept) || ""; }');
      accept = r.result.value || '';
      done = (cancel) => call('function (c) { this.ownerDocument.defaultView?.__parlor?.picked(this, c); }', cancel).catch(() => {});
    } catch {}
    const id = String(nextChooser++);
    choosers.set(id, { sess, backendNodeId: p.backendNodeId, multiple: p.mode === 'selectMultiple', accept, done });
    dbg('파일 창', id, p.mode, accept);
    // 플러그인 가져오기(.js)라면 폰에 'Dusk Atelier 최신판 넣기' 버튼도 준다
    const dusk = !!o.dusk && /\.js\b|javascript/i.test(accept);
    broadcast('top', JSON.stringify([{ op: 'file', id, multiple: p.mode === 'selectMultiple', accept, dusk }]));
  }

  // ── Dusk Atelier 안내·설치 (o.dusk = { url }) ──
  // 처음 접속한 폰에 안내를 한 번 띄우고, 플러그인 파일 창에서 버튼을 누르면 최신 릴리즈를 받아 넣는다.
  const stateFile = o.userDataDir ? path.join(o.userDataDir, 'parlor-state.json') : null;
  let state = {};
  try { state = JSON.parse(readFileSync(stateFile, 'utf8')); } catch {}
  const saveState = () => { if (stateFile) try { writeFileSync(stateFile, JSON.stringify(state)); } catch {} };
  async function putDusk(id) {
    const c = choosers.get(id);
    if (!c || !o.dusk) return false;
    const r = await fetch(o.dusk.url, { redirect: 'follow' });
    if (!r.ok) throw new Error('Dusk Atelier를 받지 못했어요(' + r.status + ')');
    const dir = path.join(uploadDir, id, 'dusk');
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'dusk_atelier.js');
    writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    choosers.delete(id);
    await enqueue(() => c.sess.send('DOM.setFileInputFiles', { files: [file], backendNodeId: c.backendNodeId }));
    await c.done(false);
    state.duskHintDone = true;
    saveState();
    return true;
  }
  const downloads = new Map(); // guid → { name, done }
  cdp.on((m) => {
    if (m.sessionId) return;
    if (m.method === 'Browser.downloadWillBegin') {
      downloads.set(m.params.guid, { name: m.params.suggestedFilename || 'download', done: false });
    } else if (m.method === 'Browser.downloadProgress' && m.params.state === 'completed') {
      const d = downloads.get(m.params.guid);
      if (!d) return;
      d.done = true;
      dbg('다운로드', d.name);
      broadcast('top', JSON.stringify([{ op: 'download', id: m.params.guid, name: d.name }]));
    }
  });
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: downloadDir, eventsEnabled: true });

  // ── 새 창: 서버에서 열린 새 탭(window.open, target=_blank)은 닫고 폰에서 열 링크로 보낸다 ──
  const openedTabs = new Set();
  const phoneUrl = (u) => {
    try {
      const x = new URL(u);
      return x.origin === target.origin ? x.pathname + x.search + x.hash : x.href;
    } catch { return u; }
  };
  cdp.on((m) => {
    if (m.sessionId || (m.method !== 'Target.targetCreated' && m.method !== 'Target.targetInfoChanged')) return;
    const info = m.params.targetInfo;
    if (info.type !== 'page' || info.targetId === page.targetId || openedTabs.has(info.targetId)) return;
    if (!info.openerId && info.url.startsWith('chrome://')) { // Chrome이 스스로 연 안내 탭은 필요 없다
      openedTabs.add(info.targetId);
      cdp.send('Target.closeTarget', { targetId: info.targetId }).catch(() => {});
      return;
    }
    if (info.openerId !== page.targetId) return;
    if (!info.url || info.url === 'about:blank') return; // 주소가 정해지면 다시 온다
    openedTabs.add(info.targetId);
    dbg('새 창', info.url);
    broadcast('top', JSON.stringify([{ op: 'open', url: phoneUrl(info.url) }]));
    cdp.send('Target.closeTarget', { targetId: info.targetId }).catch(() => {});
  });
  await cdp.send('Target.setDiscoverTargets', { discover: true });

  // ── 드래그(네이티브 드래그 앤 드롭은 가로채서 드래그 이벤트로 이어 간다) ──
  const drag = { data: null, from: null, touch: false }; // from: 움직인 만큼으로 자리를 정하는 끌기의 처음 자리, touch: 손가락으로 끄는 중

  await setupSession(page, null);
  // 다른 탭이 앞에 와도(Chrome이 스스로 여는 업데이트 안내, 새 창 링크) 리스 탭은 늘 보이는 것으로 둔다.
  // 뒤로 밀리면 화면 프레임이 멈춰서 창 닫기 같은 전환 효과가 끝나지 않는다.
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.send('Input.setInterceptDrags', { enabled: true }).catch(() => {});
  frames.set('top', frames.get('top') || { key: 'top', frameId: topFrameId, sess: page, owner: 0 });
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await page.send('Page.navigate', { url: target.href });

  // 리스 화면이 죽으면(대개 메모리 부족) 다시 연다. 그대로 두면 폰은 멈춘 화면만 보고, 누른 것은 끝나지 않는 명령 뒤에 쌓인다.
  // 열자마자 또 죽는 일이 이어지면 1분씩 쉬었다가 연다
  cdp.on((m) => {
    if (m.method !== 'Target.targetCrashed') return;
    const id = m.params.targetId;
    if (id !== page.targetId) { // 플러그인 창만 죽었다. 기다리던 것만 풀어 준다
      const rec = frames.get(keyByFrameId.get(id));
      if (rec) { cdp.drop(rec.sess.id, '플러그인 창이 죽음'); dropFrame(id); }
      return;
    }
    const now = Date.now();
    cdp.drop(page.id, '리스 화면이 죽음');
    for (const rec of [...frames.values()]) if (rec.key !== 'top') { cdp.drop(rec.sess.id, '리스 화면이 죽음'); dropFrame(rec.frameId); }
    for (const ck of keyByContext.keys()) if (ck.startsWith(page.id + ':')) keyByContext.delete(ck);
    dialog = null;
    calls.clear();
    if (nap && !opening) { buried?.(); return; } // 우리가 재웠다
    stats.crashes = [...stats.crashes, now].slice(-10);
    const again = stats.crashes.filter((t) => now - t < 600000).length > 2;
    console.error(`[parlor] 리스 화면이 죽어서 ${again ? '1분 뒤 ' : ''}다시 열어요 (${m.params.status || '까닭 모름'})`);
    broadcast('top', '[{"op":"revive"}]');
    setTimeout(() => page.send('Page.navigate', { url: target.href }).catch((e) => console.error('[parlor] 다시 열지 못함', e.message)), again ? 60000 : 300);
  });

  // PC에서 저장하면 서버 Chrome의 리스는 옛 내용을 들고 있게 된다. 그대로 쓰면 저장이 거절되거나(RisuBard·PocketRisu)
  // PC에서 쓴 것을 덮을 수 있어서(RisuAI), 폰이 들어올 때 리스를 새로 연다. PC의 저장은 모두 이 서버를 지나가서 알 수 있다.
  async function freshen() {
    if (nap || !outside || (!due && touched > outside)) return; // 폰에서도 그 뒤에 만졌으면 리스가 알아서 묻게 둔다
    if (!due && (Date.now() < working || await making())) return; // 답변을 만드는 중
    const place = await evaluate('__parlor.place()').catch(() => ({}));
    await openRisu(place);
  }
  // 리스를 새로 열면 데이터를 읽느라 10초쯤, 그 뒤 2분쯤은 저장할 때마다 멈칫한다(데이터가 큰 RisuBard). 폰을 켠 순간에 그것을
  // 겪지 않도록, PC 화면이 닫히고 3분이 지나면 미리 새로 열어 둔다. PC 화면이 아직 열려 있으면 하지 않는다: 새로 연 화면이
  // 쓰기 잠금을 가져가 PC에서 쓰던 것이 멈춘다. 열려 있는지는 RisuBard가 늘 이어 두는 연결로 안다(없는 리스는 예전대로).
  // RisuAI는 PC 화면이 열려 있는지 알 수 없는 대신 잠금도 없으니, PC의 저장이 3분 동안 없으면 새로 연다.
  const DESK = /^\/api\/live-files\/events/;
  const deskWait = o.deskWait ?? 180000;
  let desks = 0, deskLeft = 0; // 열려 있는 PC 화면 수, 마지막 PC 화면이 닫힌 때
  const deskTimer = setInterval(() => {
    if (nap || opening || going) return;
    if (Date.now() < working) making().then((on) => { if (on) working = Date.now() + 60000; });
    if (!outside || clients.size || desks || !(deskLeft || loose) || Date.now() - Math.max(deskLeft, outside) < deskWait) return;
    enqueue(() => (clients.size || desks ? null : freshen()));
  }, Math.min(30000, deskWait));
  deskTimer.unref();

  // ── PC에서 쓴 것 지키기 ──
  // 서버 Chrome의 리스는 폰을 닫아도 열려 있어서, 그 사이 플러그인이 스스로 저장하면 옛 내용으로 PC에서 쓴 것을 덮는다.
  // RisuBard·PocketRisu는 옛 화면의 저장을 스스로 거절하지만 RisuAI에는 그런 장치가 없다. 그런 리스에서는 PC가 저장하면
  // 서버 화면의 저장을 붙들어 두고(저장된 척 답한다), 폰이 쓰기 전에 반드시 새로 연다. 새로 열면 그 화면이 들고 있던 것은 버려진다.
  const SAVES = ['write', 'patch', 'remove'].map((x) => ({ urlPattern: `*/api/${x}*` }));
  // 리스 화면이 막 바뀌는 사이에는 물을 수 없다. 잠깐씩 기다렸다 다시 묻고, 5초가 지나도 모르면 만드는 중으로 친다
  const making = async () => {
    for (let q = 0; !nap; q++) {
      try { return await evaluate("!!document.querySelector('.loadmove')"); } catch { if (q >= 25) return true; await new Promise((r) => setTimeout(r, 200)); }
    }
    return false;
  };
  const saveGrace = o.saveGrace ?? 10000; // 폰에서 방금 만진 것은 아직 저장 전일 수 있다
  const sending = new Set(); // PC가 지금 보내고 있는 저장
  async function guardSaves() {
    if (guarding || nap) return; // 닫아 둔 화면은 저장할 것이 없다
    guarding = true;
    // PC를 켜기 전에 폰에서 시킨 답변은 끝까지 저장하게 둔다(끝나고 1분까지)
    working = Infinity;
    asked = making().then((on) => { working = on ? Date.now() + 60000 : 0; });
    // 서버 화면이 답을 못 해도 PC의 저장까지 늦추지는 않는다
    await Promise.race([page.send('Fetch.enable', { patterns: SAVES }).catch(() => { guarding = false; }), new Promise((ok) => setTimeout(ok, 1000))]);
  }
  function unguard() {
    due = false;
    if (!guarding) return;
    guarding = false; working = 0;
    page.send('Fetch.disable').catch(() => {});
  }
  async function onSave({ requestId }) {
    if (sending.size) await Promise.race([Promise.all(sending), new Promise((ok) => setTimeout(ok, 5000))]);
    await asked;
    if (Date.now() < working && await making()) working = Date.now() + 60000;
    const now = Date.now();
    const pass = !outside || (!due && (clients.size || touched > outside || now - touched < saveGrace || now < working));
    if (pass) return page.send('Fetch.continueRequest', { requestId });
    stats.held++;
    return page.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from('{"success":true}').toString('base64') });
  }
  page.on((m) => { if (m.method === 'Fetch.requestPaused') onSave(m.params).catch(() => {}); });

  // ── 쉬는 화면 재우기 ──
  // 리스 화면은 폰을 닫아도 서버 Chrome에 열려 있어서 메모리를 계속 쓴다(데이터가 큰 리스는 2GB). 그런 리스는 다시 여는 데도
  // 20초 넘게 걸리므로 그냥 열어 두고, UI 창에서 '쉴 때 메모리 비우기'를 켠 사람만(state.rest) 아무도 안 쓴 지 10분이 지나면
  // 화면을 닫아 돌려주고, 폰이 다시 오면 닫기 전의 마지막 화면을 바로 보여 준 뒤 리스를 열어 있던 봇으로 돌아가 이어 붙인다.
  // 빈 주소로 옮기는 것으로는 안 된다: Chrome이 '뒤로 가기'용으로 옛 화면을 들고 있다. 화면 프로세스를 없애야 돌아온다.
  // 답변을 만드는 중이거나 플러그인이 일하는 중(기억 정리 등)이면 재우지 않는다
  const REST = o.sleep || 600000;
  const CALM = Math.min(120000, REST / 5); // 긴 요청이 끝나고 이만큼 더 기다린다(플러그인은 요청을 이어서 보낸다)
  // 폰이 없는 동안 리스가 보내는 요청을 본다. 늘 이어 두는 연결과 그림은 빼고, 진행 중인 것과 오래 걸린 것이 있으면 일하는 중이다
  page.on((m) => {
    if (!m.method.startsWith('Network.')) return;
    const { requestId: id, request: q, type } = m.params;
    if (m.method === 'Network.requestWillBeSent') { if ((type === 'Fetch' || type === 'XHR' || q.method !== 'GET') && !DESK.test(new URL(q.url).pathname)) calls.set(id, { t: Date.now(), save: q.method !== 'GET' }); }
    else if (m.method === 'Network.loadingFinished' || m.method === 'Network.loadingFailed') {
      const c = calls.get(id);
      calls.delete(id);
      if (!c || Date.now() - c.t > 3000) busyAt = Date.now(); // 모르는 요청은 보기 전에 시작한 것이다
    }
  });
  const watchCalls = (on) => { calls.clear(); busyAt = 0; page.send(on ? 'Network.enable' : 'Network.disable', on ? { maxTotalBufferSize: 0, maxResourceBufferSize: 0, maxPostDataSize: 0 } : {}).catch(() => {}); };
  const toiling = () => Date.now() - busyAt < CALM || [...calls.values()].some((c) => Date.now() - c.t < 1800000);

  /** 리스를 새로 열고 있던 자리로 돌아간다. 그동안 폰에는 마지막 화면이 그대로 있고, 누른 것은 다 열릴 때까지 기다린다 */
  function openRisu(place, loading) {
    return (opening ||= (async () => {
      const t0 = Date.now();
      hush = true;
      if (clients.size) broadcast('top', '[{"op":"doze"}]');
      if (!loading) await (nap ? page.send('Page.navigate', { url: target.href }) : page.send('Page.reload')).catch(() => {});
      let how = '';
      // 여는 도중에 리스가 스스로 새로 고치면(서비스 워커를 처음 넣을 때 등) 물어본 것이 끊기므로 다시 묻는다
      while (!how && Date.now() - t0 < 90000 && !stopped) how = await evaluate(`window.__parlor ? __parlor.arrive(${JSON.stringify(place || {})}, ${90000 - (Date.now() - t0)}) : ''`).catch(() => '') || (await new Promise((r) => setTimeout(r, 50)), '');
      dbg('리스 엶', how, Date.now() - t0, 'ms');
      stats.opened = [Date.now() - t0, how];
      nap = null;
      openedAt = Date.now(); // 여는 사이에 PC가 또 저장했으면 outside가 남아 있어 한 번 더 연다
      await snapAll(1);
      hush = false; // 화면을 못 받았어도 여기서는 풀린다
    })().finally(() => { opening = null; }));
  }
  /** 재웠으면 깨운다. 다 깰 때까지 기다릴 수 있다 */
  const rouse = async () => {
    if (going) await going;
    if (nap) { leftAt = Date.now(); await openRisu(nap.place); } else if (opening) await opening;
  };
  // 화면을 닫기 전에, 저장할 것이 있으면 저장하게 하고(RisuAI는 0.5초마다 본다) 보내던 것이 끝나기를 기다린다
  async function settle() {
    for (const rec of [...frames.values()]) evalIn(rec, 'window.__parlor?.leave()').catch(() => {});
    for (let q = 0; q < 100; q++) { await new Promise((r) => setTimeout(r, 100)); if (q > 15 && ![...calls.values()].some((c) => c.save)) break; }
  }
  async function doze() {
    if (nap || clients.size || !state.rest) return;
    const place = await evaluate('__parlor.place()').catch(() => null);
    if (!place || place.edit || clients.size) return;
    // 설정이나 플러그인 창을 열어 두었거나 옛 말까지 올려 보던 채면, 다시 열었을 때와 화면이 다르다. 폰이 먼저 볼 마지막 화면이
    // 깬 뒤와 같도록 한 번 새로 열어 둔다. PC에서 쓰는 중이면 쓰기 잠금을 빼앗으므로 하지 않는다(그때는 깰 때 여는 화면이 보인다)
    // 연 뒤로 만진 적이 없으면 그대로다
    let same = place.plain || touched < openedAt;
    whole = true;
    if (!same && !desks) {
      await openRisu(place);
      same = true;
      // 플러그인이 켜지면서 잠깐 띄웠다 접는 창까지 담기지 않게, 화면이 잠잠해지기를 기다린다
      for (let q = 0; q < 60 && !clients.size && (await evaluate('__parlor.still()').catch(() => 0)) < 3000; q++) await new Promise((r) => setTimeout(r, 300));
    }
    if (same && !log[0]?.all && !clients.size) await snapAll(1);
    whole = false;
    if (clients.size) return;
    if (!same) { log = []; logSize = 0; }
    nap = { place, at: Date.now() };
    hush = true;
    await settle();
    // 충돌을 일으켜(Page.crash) 없애면 안 된다. 우분투의 apport 같은 도구가 그 메모리를 통째로 받아 적느라 몇 분 동안 끝나지 않고,
    // 그사이에는 다시 열 수도 없다. chrome://kill은 덤프를 남기지 않고 바로 끝낸다
    const dead = await new Promise((ok) => { buried = () => ok(true); setTimeout(ok, 5000); page.send('Page.navigate', { url: 'chrome://kill' }).catch(() => {}); });
    if (!dead) { // 이 Chrome에서는 닫히지 않는다. 도로 열고 다시는 재우지 않는다
      console.error('[parlor] 쉬는 화면을 닫지 못했어요. 그대로 열어 둘게요');
      awake = true; // nap을 둔 채로 불러야 새로 고침이 아니라 리스 주소로 간다
      return void await openRisu(place);
    }
    dbg('재움', JSON.stringify({ ...place, text: place.text?.length }));
  }
  const napTimer = setInterval(async () => {
    if (opening || going || clients.size || swapping || !(found || state.rest)) return;
    if (!nap) {
      if (dialog || choosers.size || Date.now() - leftAt < REST || toiling()) return;
      if (await making()) { busyAt = Date.now(); return; }
    }
    // PC에서 이 서버를 거쳐 리스를 쓰고 있으면 끊기지 않게 미룬다
    if (found && state.update !== false && !pcCalls && Date.now() - pcAt > REST) return swap().catch((e) => console.error('[parlor]', e.message));
    if (!nap && state.rest && !awake) enqueue(() => (going = doze().finally(() => { going = null; })));
  }, Math.min(30000, Math.max(100, REST / 4)));
  napTimer.unref();
  watchCalls(true);

  // ── 새 판으로 바꾸기 ── (versions.mjs)
  // 한 시간마다 새 릴리스가 있는지 보고, 아무도 안 쓸 때 바꾼다. 폰의 UI 창에서 바로 바꾸거나 저절로 바꾸는 것을 끌 수 있다
  let found = null, lookedAt = 0, swapping = false;
  async function look() {
    if (!o.update || Date.now() - lookedAt < 20000) return;
    lookedAt = Date.now();
    found = await o.update.find();
  }
  const lookTimer = o.update && setInterval(() => { if (Date.now() - lookedAt > 3600000) look().catch(() => {}); }, 60000 + Math.random() * 60000);
  if (lookTimer) lookTimer.unref();
  /** 받아 둔 뒤에 끈다. 있던 봇과 치던 글은 새 판이 이어받는다 */
  async function swap() {
    if (swapping || !found) return;
    swapping = true;
    try { await o.update.get(found); } catch (e) { swapping = false; found = null; throw e; }
    console.log(`[parlor] 새 판으로 바꿔요(${found.v})`);
    if (opening) await opening;
    const place = nap ? nap.place : await evaluate('__parlor.place()').catch(() => null);
    if (!nap) { watchCalls(true); await settle(); }
    state.place = place; saveState();
    setTimeout(o.update.swap, 300); // 바꾸라고 누른 폰에 답할 틈
  }
  if (state.place) { const p = state.place; delete state.place; saveState(); if (p.who) enqueue(() => openRisu(p, true)); }

  // 폰이 붙으면 최상위 → 각 프레임 순서로 전체 화면을 다시 보낸다.
  async function snapAll(soft = '') {
    await evaluate(`window.__parlor && __parlor.snap(${soft})`).catch(() => {});
    for (const rec of [...frames.values()]) {
      if (rec.key === 'top') continue;
      if (rec.owner) broadcast(rec.parentKey || 'top', JSON.stringify([{ op: 'frame', owner: rec.owner, key: rec.key }]));
      await evalIn(rec, 'window.__parlor && __parlor.snap()').catch(() => {});
    }
  }

  // 프레임 안 좌표 → 최상위 화면 좌표
  async function toTop(key, p) {
    let rec = frames.get(key);
    while (rec && rec.key !== 'top') {
      const parent = frames.get(rec.parentKey || 'top');
      if (!parent || !rec.owner) return null;
      const off = await evalIn(parent, `__parlor.frameOffset(${rec.owner})`);
      if (!off) return null;
      p = { x: p.x + off.x, y: p.y + off.y };
      rec = parent;
    }
    if (frames.size > 1) await evaluate(`__parlor.reveal(${p.x}, ${p.y})`).catch(() => {});
    return p;
  }

  // 폰에서 온 입력은 받은 순서대로 하나씩 처리한다.
  let queue = Promise.resolve();
  const enqueue = (fn) => (queue = queue.then(() => (nap || opening ? rouse() : null)).then(() => fn()).catch((e) => console.error('[parlor]', e.message)));

  async function handleEvent(ev) {
    const i = Number(ev.i) | 0;
    const key = typeof ev.f === 'string' && frames.has(ev.f) ? ev.f : 'top';
    if (ev.type === 'dismiss') {
      await evaluate('__parlor.dismiss()', key);
    } else if (ev.type === 'click') {
      const fx = Number.isFinite(+ev.fx) ? +ev.fx : 'undefined';
      const fy = Number.isFinite(+ev.fy) ? +ev.fy : 'undefined';
      const local = await evaluate(`__parlor.point(${i}, ${fx}, ${fy})`, key);
      if (local?.covered) return;
      const p = local && await toTop(key, local);
      dbg('클릭', key, i, JSON.stringify(local), JSON.stringify(p));
      if (!p) return evaluate(`__parlor.click(${i})`, key);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
      for (const type of ['mousePressed', 'mouseReleased']) {
        // 클릭이 대화상자를 띄우면 응답이 대화상자가 닫힐 때까지 안 오므로 기다리지 않는다.
        const sent = page.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
        if (type === 'mousePressed') await sent;
        else await Promise.race([sent, new Promise((r) => setTimeout(r, 300))]);
      }
    } else if (ev.type === 'back') {
      // 안드로이드의 뒤로 가기: 화면을 덮은 플러그인 창(i)이 스스로 한 겹 닫게 해 보고, 그대로면 창을 숨긴다.
      // 이렇게 해야 닫기 단추가 안 보이는 플러그인에서도 갇히지 않는다
      const rec = [...frames.values()].find((x) => x.owner === i && (x.parentKey || 'top') === key);
      const soon = (p, ms) => Promise.race([p.catch(() => false), new Promise((ok) => setTimeout(ok, ms, true))]); // 확인 창이 뜨면 답할 때까지 안 돌아온다
      if (rec && !ev.force && await soon(evalIn(rec, '__parlor.back()'), 1500)) return;
      if (await evaluate(`__parlor.seen(${i})`, key)) await evaluate(`__parlor.shut(${i})`, key);
    } else if (ev.type === 'hot') {
      const on = { key: String(ev.key), code: String(ev.code || ''), h: ev.h, mac: !!ev.mac, shift: !!ev.shift, ctrl: !!ev.ctrl, alt: !!ev.alt, meta: !!ev.meta };
      for (const x of ['s', 'e']) if (Number.isInteger(ev[x]) && ev[x] >= 0) on[x] = ev[x];
      await evaluate(`__parlor.hot(${i}, ${JSON.stringify(on)})`, key);
    } else if (ev.type === 'key') {
      const code = KEYS[ev.key];
      if (!code) return;
      // 폰의 커서 자리(선택 범위). 서버 칸은 값을 넣을 때마다 커서가 끝으로 가므로 키를 누르기 전에 맞춘다.
      const [s, e] = [ev.s, ev.e].map((x) => (Number.isInteger(x) && x >= 0 ? x : null));
      if (key !== 'top') {
        return evaluate(`__parlor.key(${i}, ${JSON.stringify({ key: ev.key, shift: !!ev.shift, ctrl: !!ev.ctrl, alt: !!ev.alt, meta: !!ev.meta, s, e })})`, key);
      }
      const native = i && await evaluate(`__parlor.focus(${i}, ${s}, ${e})`, key);
      const modifiers = (ev.alt ? 1 : 0) | (ev.ctrl ? 2 : 0) | (ev.meta ? 4 : 0) | (ev.shift ? 8 : 0);
      const base = { key: ev.key, code: ev.key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers };
      // rawKeyDown: 문자 입력 없이 키 처리기만 실행(값은 따로 동기화됨).
      // Enter만은 글자까지 보내야 폼 전송·줄바꿈·버튼 누르기가 일어난다(앱이 막으면 안 일어나는 것도 원래대로).
      const enter = ev.key === 'Enter' && native && !(modifiers & 7);
      await page.send('Input.dispatchKeyEvent', { type: enter ? 'keyDown' : 'rawKeyDown', ...base, ...(enter ? { text: '\r', unmodifiedText: '\r' } : {}) });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    } else if (ev.type === 'hover') {
      const fx = Number.isFinite(+ev.fx) ? +ev.fx : 'undefined';
      const fy = Number.isFinite(+ev.fy) ? +ev.fy : 'undefined';
      const local = await evaluate(`__parlor.point(${i}, ${fx}, ${fy}, true)`, key);
      if (!local || local.covered) return;
      const p = await toTop(key, local);
      if (p) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
    } else if (ev.type === 'edit') {
      await evaluate(`__parlor.edit(${i}, ${JSON.stringify(String(ev.v ?? ''))})`, key);
    } else if (ev.type === 'context') {
      dbg('우클릭', key, i, ev.fx, ev.fy);
      const fx = Number.isFinite(+ev.fx) ? +ev.fx : 'undefined';
      const fy = Number.isFinite(+ev.fy) ? +ev.fy : 'undefined';
      const local = await evaluate(`__parlor.point(${i}, ${fx}, ${fy})`, key);
      if (local?.covered) return;
      const p = local && await toTop(key, local);
      if (!p) return evaluate(`__parlor.context(${i})`, key);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'right', buttons: 2, clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'right', buttons: 0, clickCount: 1 });
    } else if (ev.type === 'drag') {
      // 폰과 서버의 배치가 다를 수 있으니, 손가락 밑의 요소(i)와 그 안의 자리로 서버 좌표를 찾는다.
      // 앱이 손짓을 직접 다루는 곳(free)은 처음 자리만 그렇게 찾고, 그 뒤로는 거기서 움직인 만큼(dx, dy)으로 정한다
      if (ev.phase === 'start') { if (drag.touch) await page.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }).catch(() => {}); drag.from = null; drag.touch = false; }
      const moved = drag.from && ev.phase !== 'start';
      const at = !moved && i && await evaluate(`__parlor.spot(${i}, ${+ev.fx || 0}, ${+ev.fy || 0})`, key);
      const p = moved ? { x: drag.from.x + (+ev.dx || 0), y: drag.from.y + (+ev.dy || 0) } : await toTop(key, at || { x: +ev.x || 0, y: +ev.y || 0 });
      if (!p) return;
      if (ev.free && ev.phase === 'start') { drag.from = p; drag.touch = !!ev.touch; }
      if (drag.touch) {
        const sent = page.send('Input.dispatchTouchEvent', { type: { start: 'touchStart', move: 'touchMove', end: 'touchEnd' }[ev.phase], touchPoints: ev.phase === 'end' ? [] : [{ x: p.x, y: p.y }] });
        if (ev.phase === 'end') drag.touch = false;
        await Promise.race([sent, new Promise((r) => setTimeout(r, 300))]); // 확인 창이 뜨면 답이 늦게 온다
        return;
      }
      const send = (type, extra = {}) => page.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', ...extra });
      const dragEvent = (type) => page.send('Input.dispatchDragEvent', { type, x: p.x, y: p.y, data: drag.data });
      if (ev.phase === 'start') {
        drag.data = null;
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
        await send('mousePressed', { buttons: 1, clickCount: 1 });
      } else if (ev.phase === 'move') {
        if (drag.data) await dragEvent('dragOver');
        else {
          await send('mouseMoved', { buttons: 1 });
          // 움직임으로 네이티브 드래그가 시작되면 dragIntercepted가 온다 → 바로 dragEnter
          await new Promise((r) => setTimeout(r, 20));
          if (drag.data) await dragEvent('dragEnter');
        }
      } else if (ev.phase === 'end') {
        if (drag.data) {
          await dragEvent('dragOver');
          await dragEvent('drop');
          drag.data = null;
        }
        await send('mouseReleased', { buttons: 0, clickCount: 1 });
      }
    } else if (ev.type === 'input' || ev.type === 'change' || ev.type === 'scroll') {
      await evaluate(`__parlor.apply(${JSON.stringify({ type: ev.type, i, v: String(ev.v ?? ''), k: !!ev.k, x: +ev.x || 0, y: +ev.y || 0, q: +ev.q || 0, my: +ev.my || 0, a: +ev.a || 0, f: +ev.f1 || 0, up: ev.up ? 1 : 0, ry: Number.isFinite(ev.ry) ? ev.ry : undefined })})`, key);
    }
  }

  // 그림 줄이기. 끄려면 PARLOR_IMAGES=original
  const imagesOff = (o.images ?? process.env.PARLOR_IMAGES) === 'original';
  const shrinker = imagesOff ? null : createShrinker({ cdp, dir: o.userDataDir ? path.join(o.userDataDir, 'parlor-images') : mkdtempSync(path.join(os.tmpdir(), 'parlor-images-')) });
  let phoneBox = { w: 1290, h: 2796 }; // 폰 화면의 실제 픽셀 수. 폰이 붙으면 그 폰 값으로 바뀐다
  // 화면에 그림으로 넣으려고 받는 요청만 줄인다. 주소를 새 탭에서 열거나 파일로 받으면 원본이 간다.
  const wantsSmall = (req) => !!shrinker && req.method === 'GET' && !req.headers.range
    && /image\/webp/.test(String(req.headers.accept || '')) && (req.headers['sec-fetch-dest'] ? req.headers['sec-fetch-dest'] === 'image' : /^image\//.test(req.headers.accept));
  const CAN_SHRINK = /^(image\/(png|apng|gif|jpe?g|webp|bmp|x-ms-bmp)|application\/octet-stream|binary\/octet-stream|)$/i;
  // 폰은 그림이 보이는 자리의 크기를 주소 끝에 붙여 보낸다(__p=폭x높이). 리스에는 떼고 넘긴다.
  const SPOT = /[?&]__p=(\d{1,5})x(\d{1,5})$/;
  const spotOf = (u) => { const m = SPOT.exec(u); return m && (+m[1] || +m[2]) ? { w: +m[1], h: +m[2] } : null; };
  // 그림 하나를 보낸다. 폰이 이미 가진 것이면 304로 끝낸다.
  const boxOf = (spot) => (spot ? { w: Math.min(spot.w, phoneBox.w), h: Math.min(spot.h, phoneBox.h), spot: true } : phoneBox);
  // 바뀌지 않는다고 적힌(immutable) 그림의 주소 → { sha, headers }. 다음부터는 몇 MB짜리 원본을 다시 읽지 않는다
  const known = new Map();
  async function sendImage(req, res, headers, body, spot, done) {
    const sha = done?.sha || createHash('sha1').update(body).digest('hex');
    const box = boxOf(spot);
    const small = done?.small || await shrinker.shrink(body, box, sha).catch(() => null);
    if (!done && small && /immutable/.test(String(headers['cache-control'] || ''))) {
      if (known.size > 5000) known.delete(known.keys().next().value);
      known.set(req.url, { sha, headers });
    }
    const out = { ...headers, etag: `"p2-${sha}${small ? `-${box.w}x${box.h}` : ''}"`, vary: [headers.vary, 'Accept, Sec-Fetch-Dest'].filter(Boolean).join(', ') };
    for (const k of ['content-length', 'last-modified', 'accept-ranges', 'content-md5']) delete out[k];
    if (String(req.headers['if-none-match'] || '').includes(out.etag)) { res.writeHead(304, out).end(); return; }
    if (small) out['content-type'] = 'image/webp';
    out['content-length'] = (small || body).length;
    res.writeHead(200, out).end(small || body);
  }

  const blobCache = new Map();
  let blobSize = 0;
  // blob 그림 가져오기: 한 번에 2개까지, 같은 그림은 한 번만
  const blobInflight = new Map();
  let blobActive = 0;
  const blobWait = [];
  async function blobLimited(u) {
    if (blobCache.has(u)) return blobCache.get(u);
    if (blobInflight.has(u)) return blobInflight.get(u);
    const p = (async () => {
      if (blobActive >= 2) await new Promise((r) => blobWait.push(r));
      blobActive++;
      try { return await getBlob(u); } finally { blobActive--; blobWait.shift()?.(); blobInflight.delete(u); }
    })();
    blobInflight.set(u, p);
    return p;
  }
  async function getBlob(u) {
    if (blobCache.has(u)) return blobCache.get(u);
    if (nap || opening) await rouse();
    // blob: 주소는 만든 프레임에서만 읽힌다(샌드박스 프레임은 origin이 null). 최상위부터 차례로 시도.
    let b = null;
    for (const rec of [...frames.values()]) {
      b = await evalIn(rec, `__parlor.blob(${JSON.stringify(u)})`).catch(() => null);
      if (b) break;
    }
    if (!b) return null;
    const v = { type: b.t, body: Buffer.from(b.d, 'base64') };
    blobCache.set(u, v);
    blobSize += v.body.length;
    // 큰 그림이 많아도 64MB까지만 들고 있는다
    for (const [k, x] of blobCache) { if ((blobSize <= 64e6 && blobCache.size <= 300) || k === u) break; blobCache.delete(k); blobSize -= x.body.length; }
    return v;
  }

  const readJson = (req) => new Promise((res, rej) => {
    let s = '';
    req.on('data', (d) => { s += d; if (s.length > 4e6) req.destroy(); });
    req.on('end', () => { try { res(JSON.parse(s || '{}')); } catch (e) { rej(e); } });
    req.on('error', rej);
  });

  // ── 미러 로그인: 리수 비밀번호를 리수 서버(/api/login)에 물어 확인하고, 맞으면 이 기기를 기억한다 ──
  // 서버 Chrome은 리수에 로그인된 채 남으므로, 미러에 들어오는 사람은 따로 확인해야 한다.
  const sessionFile = o.sessionFile ?? (o.userDataDir ? path.join(o.userDataDir, 'parlor-sessions.json') : null);
  const devices = createDevices(sessionFile);
  const codes = createCodes({ ttl: o.codeTtl });
  const me = identity(o.userDataDir ? path.join(o.userDataDir, 'parlor-id.json') : null);
  const sessionOf = (req) => (req.headers.cookie || '').match(/(?:^|;\s*)parlor_session=([A-Za-z0-9_-]+)/)?.[1];
  const loggedIn = (req) => devices.has(sessionOf(req));
  const cookieOf = (key, req) => `parlor_session=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;
  const deviceName = (req) => { const u = String(req.headers['user-agent'] || ''); return (/iPhone|iPad/.exec(u)?.[0] || (/Android/.test(u) ? 'Android' : /Mac OS/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : /Linux/.test(u) ? 'Linux' : '이름 없는')) + ' 브라우저'; };
  let risuName = '리스';
  const serverInfo = () => ({ id: me.id, name: `${risuName} · ${os.hostname().replace(/\.(local|lan|home)$/i, '')}`, port: server.address()?.port, pin: me.pin });
  // 이미 쓰고 있는 바깥 주소(도메인, 터널, 포트 열기). 리스나 미러에 로그인한 요청이 온 주소를 적어 둔다
  const exits = createExits(o.userDataDir ? path.join(o.userDataDir, 'parlor-exits.json') : null, o.web);
  const guard = createGuard(target);
  // 앱이 함께 두드려 볼 주소들
  const routes = () => {
    const e = exits.get(), port = server.address().port;
    const near = /^(127\.|localhost$|::1$)/.test(o.host ?? '') ? [] : lanAddresses(); // 이 컴퓨터 안에서만 들으면 집 안 길은 없다
    return { web: e.web, lan: [...new Set([...near.map((a) => `${a}:${port}`), ...e.raw])], far: far?.url || '' };
  };
  // 새 코드. QR 하나로 어디서든 이어지게 아는 길을 함께 넣는다: 앞의 주소#코드.지문.<다른 길들>
  // 다른 길은 쉼표로 잇는다: a:집 안이나 열어 둔 포트, 나머지는 중계. 도메인이 있으면 앞에 두어 앱 없이 카메라로 비춰도 열린다
  let far = null;
  const newCode = (life) => {
    const c = codes.make(life), r = routes(), e = exits.get(), web = r.web[0];
    far?.code(c.code, c.ttl);
    const raw = [...new Set([r.lan[0], e.raw[0]].filter(Boolean))], base = web || `http://${raw.shift() || `127.0.0.1:${server.address().port}`}`;
    const more = [...raw.map((a) => 'a:' + a), ...(far ? [far.url.replace(/^wss:\/\//, '').replace(/^ws:\/\//, 'ws:')] : [])];
    return { ...c, url: `${base}/__parlor/pair#${c.code}.${me.pin}${more.length ? '.' + more.join(',') : ''}` };
  };
  // 이 컴퓨터에서 코드를 만들 때 쓰는 열쇠(node src/pair-cli.mjs). 파일을 읽을 수 있는 사람만 만들 수 있다
  const localKey = randomBytes(24).toString('base64url');
  const localFile = o.userDataDir ? path.join(o.userDataDir, 'parlor-local.json') : null;
  let lastFail = 0;
  async function checkPassword(typed) {
    // 반환: 'ok' | 'wrong' | 'unset'(리스에 비밀번호가 없음) | 'error'
    // 리수 화면은 친 비밀번호를 그대로 보내지 않고 리수 서버의 /api/crypto로 해시(SHA-256 hex)한 값을 보낸다 → 똑같이 한다.
    // /api/crypto가 없는 호스트면 여기서 SHA-256을 계산한다.
    let password = '';
    const h = await fetch(new URL('/api/crypto', target), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: typed }) }).catch(() => null);
    if (h && h.ok) password = (await h.text()).trim();
    if (!/^[0-9a-f]{64}$/i.test(password)) password = createHash('sha256').update(typed, 'utf8').digest('hex');
    // 공식 RisuAI는 로그인한 기기의 공개 열쇠(publicKey)를 받아 적어 두며, 없으면 500을 낸다. 미러는 비밀번호만
    // 확인하면 되므로 열쇠로 쓸 수 없는 이름표를 보낸다(이걸로는 리스에 들어갈 수 없다). 다른 두 리스는 무시한다.
    const r = await fetch(new URL('/api/login', target), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password, publicKey: { kty: 'dusk-parlor' } }) }).catch(() => null);
    if (!r) return 'error';
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.status === 'success') return 'ok';
    if (/not set/i.test(j.error || '')) return 'unset'; // 비밀번호가 없는 리스에는 코드로만 연결한다
    if (r.status === 400 || r.status === 401 || r.status === 403) return 'wrong';
    return 'error';
  }

  // ── 그림 미리 줄이기 ── 폰이 부탁한 것과 똑같이 우리 문을 두드려 만들어 둔다. 폰이 기다리는 그림이 있으면 양보한다.
  const ahead = new Set();
  let warming = false;
  async function warm(cookie) {
    if (warming || !shrinker) return;
    warming = true;
    const { port, address } = server.address();
    const host = address === '0.0.0.0' || address === '::' ? '127.0.0.1' : address;
    for (const u of ahead) {
      while (shrinker.busy()) await new Promise((r) => setTimeout(r, 40));
      await new Promise((ok) => {
        const q = http.get({ host, port, path: u, headers: { cookie, accept: 'image/webp,*/*', 'sec-fetch-dest': 'image' }, timeout: 60000 }, (r) => { r.resume(); r.on('end', ok); r.on('error', ok); });
        q.on('error', ok);
        q.on('timeout', () => q.destroy());
      });
      ahead.delete(u);
    }
    warming = false;
  }

  // ── /__parlor/ 밖의 요청은 리수로 그대로 넘긴다(PC에서 리수를 바로 쓰는 길) ──
  // 리스에 저장하는 요청(세 리스 공통)
  const WRITES = /^\/api\/(write|patch|remove|chat-content|characters|assets|backup|db|inlays|external-changes|migrate|risu-account)\b/;
  // 미러에 로그인한 기기에만 서버 Chrome의 쿠키(리스바드 HttpOnly 세션 등)를 붙인다. 미러 화면의 그림·CSS가 이 길로 온다.
  const HOP_REQ = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'host', 'proxy-connection']);
  async function proxy(req, res) {
    const spot = loggedIn(req) ? spotOf(req.url) : null;
    if (spot) req.url = req.url.replace(SPOT, '');
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (!HOP_REQ.has(k)) headers[k] = v;
    headers.host = target.host;
    if (loggedIn(req)) {
      const { cookies } = await page.send('Network.getCookies', { urls: [new URL(req.url, target).href] });
      const own = String(headers.cookie || '').split(/;\s*/).filter((c) => c && !c.startsWith('parlor_session='));
      headers.cookie = [...own, ...cookies.map((c) => `${c.name}=${c.value}`)].join('; ');
    }
    if (!headers.cookie) delete headers.cookie;
    if (!loggedIn(req)) {
      if (await guard(req)) { res.writeHead(403, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(LOCKED); return; }
      mark(req, headers);
    }
    const small = loggedIn(req) && wantsSmall(req);
    // 폰이 가진 것은 줄인 그림이라 리스 서버에 물어도 소용없다 → sendImage가 직접 비교한다
    if (small) { delete headers['if-none-match']; delete headers['if-modified-since']; }
    // 공식 RisuAI의 그림(/sw/img/…)은 리스 서버에 없고 브라우저 안 서비스 워커가 만들어 준다.
    // 리스 서버가 404를 주면 서버 Chrome의 리스 화면에서 받아 본다.
    const viaPage = req.method === 'GET' && loggedIn(req);
    const sendBlob = (b) => {
      const h = { 'content-type': b.type, 'cache-control': 'private, max-age=31536000' };
      return small ? sendImage(req, res, h, b.body, spot) : res.writeHead(200, h).end(b.body);
    };
    const had = small && known.get(req.url);
    const made = had && shrinker.ready(had.sha, boxOf(spot));
    if (made) return sendImage(req, res, had.headers, null, spot, { sha: had.sha, small: made });
    if (viaPage && blobCache.has(req.url)) return sendBlob(blobCache.get(req.url));
    const mod = target.protocol === 'https:' ? await import('node:https') : http;
    // 잠금 번호 없이 저장하는 리스(RisuAI)면, 이 저장이 끝난 뒤에 서버 화면이 옛 내용으로 덮지 못하게 미리 막아 둔다
    const saves = WRITES.test(req.url) && (req.method !== 'GET' || req.url.startsWith('/api/remove'));
    if (!DESK.test(req.url)) {
      const t = Date.now();
      pcCalls++;
      res.on('close', () => { pcCalls--; if (saves || Date.now() - t > 3000) pcAt = Date.now(); });
    }
    let sent = null;
    if (saves && !locked && !req.headers['x-session-id']) {
      const p = new Promise((ok) => { sent = () => { sending.delete(p); ok(); }; });
      sending.add(p); res.on('close', sent);
      await guardSaves();
    }
    await new Promise((done) => {
      const up = mod.request({ host: target.hostname, port: target.port || (target.protocol === 'https:' ? 443 : 80), method: req.method, path: req.url, headers }, async (r) => {
        // 리스가 로그인을 확인하고 답한 요청이면, 이 사람이 들어온 주소는 진짜 우리 바깥 주소다
        if (r.statusCode < 300 && saves) { outside = Date.now(); if (req.headers['x-session-id']) locked = true; loose = !locked; }
        sent?.();
        if (r.statusCode === 200 && req.headers['risu-auth'] && /^\/api\/(read|list|write|patch)\b/.test(req.url)) exits.learn(req);
        if (r.statusCode === 200 && DESK.test(req.url)) { desks++; res.on('close', () => { desks--; deskLeft = Date.now(); }); }
        if (r.statusCode === 404 && viaPage) {
          const b = await blobLimited(req.url).catch(() => null);
          if (b) { r.resume(); sendBlob(b); done(); return; }
        }
        const out = {};
        for (const [k, v] of Object.entries(r.headers)) if (k !== 'connection' && k !== 'keep-alive' && k !== 'transfer-encoding') out[k] = v;
        if (small && r.statusCode === 200 && !r.headers['content-encoding'] && CAN_SHRINK.test(String(r.headers['content-type'] || '').split(';')[0].trim())
          && !(Number(r.headers['content-length']) > 30e6)) {
          const parts = [];
          let n = 0;
          try { for await (const d of r) { parts.push(d); n += d.length; if (n > 60e6) throw new Error('너무 큼'); } } catch { res.destroy(); done(); return; }
          await sendImage(req, res, out, Buffer.concat(parts), spot);
          done();
          return;
        }
        // 공식 RisuAI 서버처럼 압축하지 않고 주는 글 파일(CSS 등)은 여기서 압축한다. 조금씩 오는 답변(event-stream)은 그대로 둔다.
        const type = String(r.headers['content-type'] || '');
        if (r.statusCode === 200 && req.method === 'GET' && !r.headers['content-encoding'] && Number(r.headers['content-length']) > 1024
          && TEXTY.test(type) && !/event-stream/i.test(type) && canGzip(req)) {
          delete out['content-length'];
          delete out['accept-ranges'];
          if (out.etag && !out.etag.startsWith('W/')) out.etag = 'W/' + out.etag;
          out['content-encoding'] = 'gzip';
          out.vary = [out.vary, 'accept-encoding'].filter(Boolean).join(', ');
          res.writeHead(200, out);
          r.pipe(zlib.createGzip()).pipe(res);
        } else {
          res.writeHead(r.statusCode, out);
          r.pipe(res);
        }
        r.on('end', done);
        r.on('error', done);
      });
      // 받던 사람이 나가면 리스 쪽 연결도 끊는다. 안 그러면 연결이 쌓이고, PC에서 멈춘 답변도 계속 받는다
      if (!small) res.on('close', () => { if (!res.writableFinished) up.destroy(); });
      up.on('error', (e) => { if (!res.headersSent) res.writeHead(502).end(String(e.message)); else res.end(); done(); });
      req.pipe(up);
    });
  }
  // 웹소켓 등 Upgrade 요청은 TCP를 그대로 이어 준다
  async function tunnel(req, sock, head) {
    sock.on('error', () => sock.destroy());
    if (req.url.startsWith('/__parlor') || (!loggedIn(req) && await guard(req))) { sock.destroy(); return; }
    const port = Number(target.port) || (target.protocol === 'https:' ? 443 : 80);
    const up = target.protocol === 'https:' ? tls.connect(port, target.hostname, { servername: target.hostname }) : net.connect(port, target.hostname);
    up.once(target.protocol === 'https:' ? 'secureConnect' : 'connect', () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const k = req.rawHeaders[i];
        if (k.toLowerCase() !== 'x-forwarded-for') lines.push(`${k}: ${k.toLowerCase() === 'host' ? target.host : req.rawHeaders[i + 1]}`);
      }
      const via = mark(req, { 'x-forwarded-for': req.headers['x-forwarded-for'] })['x-forwarded-for'];
      if (via) lines.push(`x-forwarded-for: ${via}`);
      up.write(lines.join('\r\n') + '\r\n\r\n');
      if (head?.length) up.write(head);
      up.pipe(sock); sock.pipe(up);
    });
    const end = () => { up.destroy(); sock.destroy(); };
    up.on('error', end); sock.on('error', end);
  }

  const handler = async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      const p = url.pathname;
      if (!p.startsWith('/__parlor')) { await proxy(req, res); return; }
      if (p === '/__parlor/login' && req.method === 'POST') {
        const d = await readJson(req).catch(() => ({}));
        // 마구 대입 막기: 틀린 뒤 1초 동안은 다시 확인하지 않음
        if (Date.now() - lastFail < 1000) { res.writeHead(429).end(); return; }
        const v = await checkPassword(String(d.password ?? ''));
        if (v !== 'ok') { if (v === 'wrong') lastFail = Date.now(); res.writeHead(v === 'wrong' ? 401 : v === 'unset' ? 403 : 502).end(); return; }
        res.writeHead(204, { 'Set-Cookie': cookieOf(devices.add(deviceName(req)), req) }).end();
        return;
      }
      const json = (v, h) => res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h }).end(JSON.stringify(v));
      if (p === '/__parlor/hello') {
        // 앱이 도메인으로 들어올 때, 그 뒤에 있는 것이 정말 이 서버인지 확인한다(인증서 지문과 서명)
        const n = String(url.searchParams.get('n'));
        if (!/^[\w-]{16,64}$/.test(n)) { res.writeHead(400).end(); return; }
        json({ cert: me.cert.replace(/-----[^-]+-----|\s/g, ''), sig: sign('sha256', Buffer.from('dusk-parlor hello ' + n), me.key).toString('base64') });
        return;
      }
      if (p === '/__parlor/pair') {
        if (req.method !== 'POST') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(LOGIN_HTML); return; }
        const d = await readJson(req).catch(() => ({}));
        const v = codes.use(d.code);
        if (v !== 'ok') { res.writeHead(v === 'wait' ? 429 : 401).end(); return; }
        far?.used();
        if (!d.app) exits.learn(req);
        const key = devices.add(d.name || deviceName(req));
        // 앱은 열쇠를 스스로 간직하고, 브라우저는 쿠키로만 받는다
        json(d.app ? { ...serverInfo(), key, ...routes() } : { ok: 1 }, { 'Set-Cookie': cookieOf(key, req) });
        return;
      }
      if (p === '/__parlor/pair/new' && req.method === 'POST' && (loggedIn(req) || req.headers['x-parlor-key'] === localKey)) {
        if (loggedIn(req)) exits.learn(req);
        // 이 컴퓨터에서 만들 때만 코드가 살아 있는 시간을 늘릴 수 있다(최대 하루)
        const life = req.headers['x-parlor-key'] === localKey ? Math.min(86400, Number(url.searchParams.get('ttl')) || 0) : 0;
        const c = newCode(life > 0 ? life : undefined);
        json({ ...c, svg: qrSvg(c.url), name: serverInfo().name });
        return;
      }
      if (!loggedIn(req)) {
        if (req.method === 'GET' && (p === '/__parlor/' || p === '/__parlor')) res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(LOGIN_HTML);
        else res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' }).end('로그인이 필요해요');
        return;
      }
      // 앱이 처음 닿은 때부터 깨우기 시작한다. 화면을 이을 때쯤이면 많이 열려 있다
      if (nap && /^\/__parlor(\/(where|stream|alive|event|viewport)?)?$/.test(p)) rouse().catch(() => {});
      if (p === '/__parlor/where') { json({ ...serverInfo(), ...routes() }); return; } // 앱이 다음에 쓸 주소를 새로 적어 둔다
      if (p === '/__parlor/update') {
        if (req.method === 'POST') {
          const d = await readJson(req);
          if (typeof d.auto === 'boolean') { state.update = d.auto; saveState(); }
          else if (typeof d.rest === 'boolean') { state.rest = d.rest; saveState(); }
          else if (o.update && found) {
            if (await making()) { json({ wait: true }); return; } // 답변을 만드는 중
            await swap();
          }
        } else await look().catch(() => {});
        json({ now: o.version || '', next: found?.v || '', can: !!o.update, auto: state.update !== false, rest: !!state.rest, min: REST / 60000 });
        return;
      }
      if (p === '/__parlor/devices') { json({ list: devices.list(sessionOf(req)) }); return; }
      if (p === '/__parlor/devices/cut' && req.method === 'POST') {
        const key = devices.cut(String((await readJson(req)).id));
        if (key && current?.key === key) { owner = ''; current.res.end(); }
        res.writeHead(key ? 204 : 404).end();
        return;
      }
      if (p === '/__parlor/' || p === '/__parlor') {
        exits.learn(req);
        // 앱을 열 때마다 묻지 않고 폰에 둔 것으로 바로 연다. 서버가 새로워졌으면 이은 뒤에(hello의 v) 알고 새로 연다
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, max-age=2592000', vary: 'cookie' }).end(CLIENT_HTML.replace('mirror.js', 'mirror.js?v=' + clientJs().tag.slice(1, -1)));
      } else if (p === '/__parlor/mirror.js') {
        // 바뀌지 않았으면 다시 받지 않게 한다(앱을 열 때마다 확인만 함)
        const b = clientJs();
        const gz = canGzip(req);
        const h = { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': url.searchParams.get('v') === b.tag.slice(1, -1) ? 'private, max-age=31536000, immutable' : 'private, no-cache', etag: b.tag, vary: 'accept-encoding' };
        if (req.headers['if-none-match'] === b.tag) res.writeHead(304, h).end();
        else res.writeHead(200, { ...h, ...(gz ? { 'content-encoding': 'gzip' } : {}) }).end(gz ? b.gz : b.js);
      } else if (p === '/__parlor/stream') {
        // nginx 등 앞단 서버 뒤에 있어도 바로바로 가도록: 버퍼링 끄기(X-Accel-Buffering)·앞단에서 다시 압축하지 않기(no-transform).
        // 앞단 서버가 없으면 그냥 무시되는 헤더라 늘 붙인다.
        const out = openStream(req, res, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
        out.light = url.searchParams.get('v') === '2'; // 긴 모양 글을 따로 받을 줄 아는 화면인지
        // 탭 하나를 한 번에 한 폰만 쓴다. 새로 연 폰(sid 없음)이 이전 폰을 끊고, 끊긴 폰이 자동 재연결(sid 있음)로
        // 다시 빼앗지는 않는다. 끊긴 폰은 '여기서 다시 열기'로 새로 열어야 되찾는다.
        const old = url.searchParams.get('sid');
        if (old && current && current.sid !== old) { out.end('event: bye\ndata: {}\n\n'); return; }
        if (current && current.sid !== old) bye(current);
        const mine = { sid: old || randomBytes(9).toString('base64url'), res: out, key: sessionOf(req) };
        current = mine;
        const same = old && old === owner; // 마지막으로 쓰던 폰이 돌아왔다
        owner = mine.sid;
        out.write(`event: hello\ndata: ${JSON.stringify({ sid: mine.sid, v: clientJs().tag })}\n\n`);
        // 서버가 새로워졌는데 폰이 옛 화면 코드로 다시 이었으면 화면을 새로 열게 한다. 앱을 껐다 켜지 않아도 되게.
        // 지금 코드는 위의 v를 보고 스스로 열고, 그것을 모르는 옛 코드에는 '새로 고침' 표를 화면에 넣어 준다.
        if (!out.light && /\/__parlor\/?(\?|$)/.test(String(req.headers.referer || ''))) {
          const el = (i, n, a, c) => ({ i, t: 1, n, a, c });
          out.write(`data: ${JSON.stringify({ f: 'top', ops: [{ op: 'snap', title: '', root: el(1, 'html', [], [el(2, 'head', [], [el(3, 'meta', [['http-equiv', 'refresh'], ['content', '0']], [])]), el(4, 'body', [], [])]) }] })}\n\n`);
        }
        if (o.dusk && !state.duskHintDone) out.write(`data: ${JSON.stringify({ f: 'top', ops: [{ op: 'duskhint' }] })}\n\n`);
        let kept = same && resume(out, Number(url.searchParams.get('at')));
        if (nap || hush) {
          if (!kept && log[0]?.all) { for (const e of log) out.write(lineOf(out, e, 'resume')); kept = true; } // 닫기 전의 마지막 화면
          if (kept) out.write('data: {"f":"top","ops":[{"op":"doze"}]}\n\n'); else { hush = false; kept = true; evaluate('window.__parlor && __parlor.snap()').catch(() => {}); } // 보여 줄 것이 없으면 여는 모습이라도 보여 준다
        }
        watchCalls(false);
        clients.add(out);
        // 새로 연 화면에는 전에 띄운 '파일을 골라 주세요'가 없으니, 기다리던 것은 취소로 끝낸다
        if (!old) for (const [id, c] of choosers) { choosers.delete(id); c.done(true); }
        // 폰이 이 신호로 연결이 살아 있는지 안다(잠들거나 와이파이가 바뀌면 끊긴 줄 모르고 옛 화면에 머문다)
        const ping = setInterval(() => out.write('event: ping\ndata: 1\n\n'), 15000);
        req.on('close', () => { clients.delete(out); clearInterval(ping); if (current === mine) { current = null; leftAt = Date.now(); watchCalls(true); } });
        if (!nap && loose && outside > touched && Date.now() >= working) due = true; // 옛 내용으로 쓰기 시작하면 PC에서 쓴 것을 덮는다
        if (due || !old || Date.now() - leftAt > 60000) enqueue(freshen); // 잠깐 끊긴 것이면 쓰던 글이 날아가지 않게 그대로 둔다
        if (!kept) enqueue(snapAll);
      } else if (req.method === 'POST' && p.startsWith('/__parlor/') && (!owner || req.headers['x-parlor-sid'] !== owner)) {
        // 끊긴 폰(또는 아직 연결 전)의 입력은 받지 않는다
        res.writeHead(409).end();
      } else if (p === '/__parlor/alive' && req.method === 'POST') {
        res.writeHead(current?.sid === owner ? 204 : 409).end(); // 화면 연결까지 살아 있는지
      } else if (p === '/__parlor/event' && req.method === 'POST') {
        const ev = await readJson(req);
        const t0 = Date.now();
        if (ev.type !== 'scroll' && ev.type !== 'hover') touched = t0;
        let t1 = 0;
        await enqueue(() => { t1 = Date.now(); return handleEvent(ev); });
        // 폰이 먼저 그려 놓고 기다린다: 이 누름을 다 했다고 화면 줄기로 알린다(그 전에 온 변화는 이 누름 앞의 것일 수 있다)
        if (ev.c) broadcast(typeof ev.f === 'string' && frames.has(ev.f) ? ev.f : 'top', `[{"op":"did","c":${Number(ev.c) | 0}}]`);
        stats.events.push({ type: ev.type, wait: t1 - t0, run: Date.now() - t1, at: new Date(t0).toISOString().slice(11, 19) });
        if (stats.events.length > 20) stats.events.shift();
        res.writeHead(204).end();
      } else if (p === '/__parlor/clip' && req.method === 'POST') {
        const d = await readJson(req);
        const key = typeof d.f === 'string' && frames.has(d.f) ? d.f : 'top';
        await enqueue(() => evaluate(`__parlor.clipAnswer(${Number(d.id) | 0}, ${d.text == null ? 'null' : JSON.stringify(String(d.text))})`, key));
        res.writeHead(204).end();
      } else if (p === '/__parlor/upload' && req.method === 'POST') {
        // 폰에서 고른 파일 하나를 받아 서버 임시 폴더에 원래 이름 그대로 저장
        const id = String(url.searchParams.get('id'));
        const n = Number(url.searchParams.get('i')) | 0;
        const name = path.basename(String(url.searchParams.get('name') || 'file')).replace(/[\x00-\x1f]/g, '') || 'file';
        if (!choosers.has(id)) { res.writeHead(404).end(); return; }
        const dir = path.join(uploadDir, id, String(n));
        mkdirSync(dir, { recursive: true });
        await pipeline(req, createWriteStream(path.join(dir, name)));
        res.writeHead(204).end();
      } else if (p === '/__parlor/dusk' && req.method === 'POST') {
        const d = await readJson(req);
        try { res.writeHead((await putDusk(String(d.id))) ? 204 : 404).end(); } catch (e) { res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }).end(String(e.message)); }
      } else if (p === '/__parlor/dusk-hint-done' && req.method === 'POST') {
        state.duskHintDone = true;
        saveState();
        res.writeHead(204).end();
      } else if (p === '/__parlor/upload-done' && req.method === 'POST') {
        const d = await readJson(req);
        const c = choosers.get(String(d.id));
        choosers.delete(String(d.id));
        if (c && !d.cancel) {
          const files = [];
          for (let n = 0; n < (Number(d.n) | 0); n++) {
            const dir = path.join(uploadDir, String(d.id), String(n));
            for (const f of readdirSync(dir)) files.push(path.join(dir, f));
          }
          await enqueue(() => c.sess.send('DOM.setFileInputFiles', { files: c.multiple ? files : files.slice(0, 1), backendNodeId: c.backendNodeId }));
        }
        if (c) await c.done(!!d.cancel);
        res.writeHead(204).end();
      } else if (p.startsWith('/__parlor/download/')) {
        const guid = decodeURIComponent(p.slice('/__parlor/download/'.length));
        const d = downloads.get(guid);
        const file = path.join(downloadDir, path.basename(guid));
        if (!d || !d.done) { res.writeHead(404).end(); return; }
        const ascii = d.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': statSync(file).size,
          'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(d.name)}`,
          'cache-control': 'no-store',
        });
        createReadStream(file).pipe(res);
      } else if (p === '/__parlor/dialog' && req.method === 'POST') {
        // 대화상자가 열려 있는 동안 입력 줄이 막혀 있으므로 줄을 거치지 않고 바로 답한다.
        const d = await readJson(req);
        const cur = dialog;
        dbg('대화상자 답', JSON.stringify(d), !!cur);
        dialog = null;
        if (cur) await cur.sess.send('Page.handleJavaScriptDialog', { accept: !!d.accept, promptText: String(d.text ?? '') }).catch(() => {});
        res.writeHead(204).end();
      } else if (p === '/__parlor/resnap' && req.method === 'POST') {
        // 폰의 iframe이 다시 로드돼 내용이 날아갔을 때
        const d = await readJson(req);
        const rec = frames.get(String(d.f));
        if (rec) enqueue(() => evalIn(rec, 'window.__parlor && __parlor.snap()'));
        res.writeHead(204).end();
      } else if (p === '/__parlor/viewport' && req.method === 'POST') {
        const v = await readJson(req);
        const width = Math.min(Math.max(v.w | 0, 200), 3000);
        const height = Math.min(Math.max(v.h | 0, 200), 3000);
        const d = Math.min(Math.max(Number(v.d) || 3, 1), 3);
        // 화면 전체 크기로 정한다. 보이는 높이로 하면 자판이 올라올 때마다 값이 바뀌어 그림을 다시 만들게 된다.
        const [a, b] = [Number(v.sw) || width, Number(v.sh) || height].map((x) => Math.min(Math.max(x, 200), 4000));
        phoneBox = { w: Math.round(Math.min(a, b) * d), h: Math.round(Math.max(a, b) * d) };
        // 윈도우의 Chrome은 다른 탭(그림 줄이는 탭)이 앞에 있을 때 크기를 다시 정하면 이 화면의 프레임이 멈춘다 → 앞으로 부르면 다시 돈다
        await enqueue(async () => { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true }); await page.send('Page.bringToFront').catch(() => {}); });
        res.writeHead(204).end();
      } else if (p === '/__parlor/stats') {
        const byKind = {};
        let total = 0;
        for (const [, b, k] of stats.sent) { total += b; byKind[k] = (byKind[k] || 0) + b; }
        const m = nap ? {} : await page.send('Performance.getMetrics').then((r) => Object.fromEntries(r.metrics.map((x) => [x.name, x.value])), () => ({}));
        const kb = (n) => Math.round(n / 1024) + 'KB';
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify({
          '최근 1분 폰으로 보낸 양': kb(stats.wire.reduce((n, [, b]) => n + b, 0)),
          '압축하기 전': kb(total),
          '종류별': Object.fromEntries(Object.entries(byKind).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, kb(v)])),
          '그림(켠 뒤로)': shrinker ? `${shrinker.stats.count}장, 원본 ${kb(shrinker.stats.from)} → ${kb(shrinker.stats.to)}` : '줄이지 않음',
          '최근 입력(기다림·처리 ms)': stats.events.slice().reverse(),
          '리스가 멈춘 때': stats.stalls.slice().reverse(),
          '리스 화면이 죽어서 다시 연 때': stats.crashes.map((t) => new Date(t).toISOString().slice(0, 19)).reverse(),
          'PC에서 쓴 것을 지키려고 붙들어 둔 저장': stats.held,
          '서버 리수 JS 메모리': m.JSHeapUsedSize ? Math.round(m.JSHeapUsedSize / 1048576) + 'MB' : '?',
          '서버 리수 DOM 노드 수': m.Nodes ?? '?',
          '연결된 폰': clients.size,
          '리스 화면': nap ? `쉬는 중(${new Date(nap.at).toISOString().slice(0, 19)}부터, 폰이 오면 다시 열어요)` : '열려 있음',
          '마지막으로 다시 연 시간(ms)': stats.opened || '없음',
        }, null, 2));
      } else if (p === '/__parlor/warm' && req.method === 'POST') {
        // 폰이 곧 볼 그림들(아직 화면 밖). 한가할 때 하나씩 미리 줄여 둔다
        const { list } = await readJson(req);
        for (const u of (Array.isArray(list) ? list : []).slice(0, 300)) if (typeof u === 'string' && /^\/(?!\/|__parlor\/(?!blob\?))/.test(u) && SPOT.test(u) && ahead.size < 600) ahead.add(u);
        warm(req.headers.cookie);
        res.writeHead(204).end();
      } else if (p === '/__parlor/text') {
        const t = texts.get(url.searchParams.get('h') || '');
        if (!t) { res.writeHead(404, { 'cache-control': 'no-store' }).end(); return; }
        const h = { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=31536000, immutable', vary: 'accept-encoding' };
        if (/\bbr\b/i.test(String(req.headers['accept-encoding'] || ''))) {
          t.br ||= new Promise((ok, no) => zlib.brotliCompress(t.raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 7, [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT } }, (e, b) => (e ? no(e) : ok(b))));
          const b = await t.br;
          res.writeHead(200, { ...h, 'content-encoding': 'br', 'content-length': b.length }).end(b);
        } else if (canGzip(req)) {
          const b = zlib.gzipSync(t.raw);
          res.writeHead(200, { ...h, 'content-encoding': 'gzip', 'content-length': b.length }).end(b);
        } else res.writeHead(200, { ...h, 'content-length': t.raw.length }).end(t.raw);
      } else if (p === '/__parlor/blob') {
        // 읽기만 하므로 누르기 줄(enqueue)과 따로 처리한다. 그림이 많아도 누르기가 밀리지 않게.
        const b = await blobLimited(url.searchParams.get('u') || '');
        if (!b) { res.writeHead(404).end(); return; }
        const h = { 'content-type': b.type, 'cache-control': 'private, max-age=31536000, immutable' };
        if (wantsSmall(req)) await sendImage(req, res, h, b.body, spotOf(req.url));
        else res.writeHead(200, h).end(b.body);
      } else {
        res.writeHead(404).end();
      }
    } catch (e) {
      if (!res.headersSent) res.writeHead(502).end(String(e.message));
      else res.end();
    }
  };

  // 같은 포트에서 http와 암호화 연결(앱)을 함께 받는다. 첫 글자가 0x16이면 암호화 연결이다
  const plain = http.createServer(handler);
  const secure = https.createServer({ key: me.key, cert: me.cert, minVersion: 'TLSv1.2' }, handler);
  for (const s of [plain, secure]) s.on('upgrade', tunnel);
  secure.on('tlsClientError', () => {});
  const socks = new Set();
  const server = net.createServer((sock) => {
    socks.add(sock);
    sock.on('close', () => socks.delete(sock));
    sock.on('error', () => sock.destroy());
    const idle = setTimeout(() => sock.destroy(), 30000);
    sock.once('data', (b) => {
      clearTimeout(idle);
      sock.pause();
      sock.unshift(b);
      (b[0] === 0x16 ? secure : plain).emit('connection', sock);
      process.nextTick(() => sock.resume());
    });
    sock.once('close', () => clearTimeout(idle));
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(o.port ?? 7300, o.host ?? '0.0.0.0', ok); });
  if (localFile) try { writeFileSync(localFile, JSON.stringify({ port: server.address().port, key: localKey }), { mode: 0o600 }); } catch {}
  const relay = relayAddress(o.relay);
  if (relay) far = startFar({ url: relay, me, name: () => serverInfo().name, connect: () => net.connect(server.address().port, /^(0\.0\.0\.0|::)?$/.test(o.host ?? '') ? '127.0.0.1' : o.host) });
  const stopFinders = o.find === false ? () => {} : answerFinders(serverInfo);
  fetch(target).then((r) => r.text()).then((t) => { const k = /<title>([^<]*)/i.exec(t)?.[1] || ''; risuName = /bard/i.test(k) ? 'RisuBard' : /pocket/i.test(k) ? 'PocketRisu' : /risu/i.test(k) ? 'RisuAI' : '리스'; }).catch(() => {});

  return {
    port: server.address().port,
    get devices() { return devices.size; },
    newCode: () => newCode(),
    get exits() { return exits.get(); },
    get far() { return far; }, // 중계에 나가 있는 연결(시험용)
    page,
    gone: cdp.gone, // Chrome이 통째로 꺼지면 끝난다
    get sid() { return current?.sid ?? ''; }, // 지금 탭을 쓰는 폰(시험용)
    evaluate: (expr) => evaluate(expr),
    get napping() { return !!nap && !going; }, // 리스 화면을 닫아 두었는지(시험용)
    get opening() { return !!opening; }, // 리스를 새로 여는 중인지(시험용)
    async close() {
      for (const res of clients) res.end();
      stopped = true;
      clearInterval(deskTimer); clearInterval(napTimer); clearInterval(lookTimer);
      stopFinders();
      far?.close();
      shrinker?.close();
      const closed = new Promise((r) => server.close(r));
      for (const s of socks) s.destroy();
      await closed;
      cdp.close();
      await chrome.close();
    },
  };
}
