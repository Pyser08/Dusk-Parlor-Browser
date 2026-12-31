import { fileURLToPath } from 'node:url';
import { startMirror } from './mirror-server.mjs';
import { startFallback } from './fallback.mjs';
import { show } from './pair-cli.mjs';
import { newer } from './versions.mjs';

/** cli.mjs가 부른다. info: { v: 이 판의 번호, fresh: 막 받아서 처음 켜는 판인지, versions: 새 판을 받을 수 있으면 그것 } */
export async function run(info) {
  const target = process.env.PARLOR_TARGET;
  if (!target) {
    console.error('PARLOR_TARGET에 리수 주소를 넣어 주세요. 예) PARLOR_TARGET=http://127.0.0.1:6001 npm start');
    process.exit(1);
  }

  // pm2가 리스와 미러를 동시에 켜면(재부팅 등) 리스가 아직 안 떠 있을 수 있다 → 응답할 때까지 기다린다
  for (let i = 0; ; i++) {
    const ok = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(3000) }).then(() => true, () => false);
    if (ok) break;
    if (i === 0) console.log(`[parlor] 리스(${target}) 기다리는 중…`);
    await new Promise((r) => setTimeout(r, 1000));
  }

  const REPO = process.env.DUSK_PARLOR_REPO || 'https://github.com/Pyser08/Dusk-Parlor-Browser';
  let end; // 이 판을 끝낼 때 부른다
  const ended = new Promise((ok) => { end = ok; });
  const all = info.versions;
  const opts = {
    target,
    version: info.v,
    // 새 판이 나오면 바꾸기(versions.mjs)
    update: all && {
      find: async () => { const x = await all.latest(REPO); return newer(x.v, info.v) && !all.isBad(x.v) ? x : null; },
      get: (x) => all.get(REPO, x),
      swap: async () => { stopping = true; await m.close().catch(() => {}); end('again'); },
    },
    port: Number(process.env.PARLOR_PORT || 7300),
    host: process.env.PARLOR_HOST || '0.0.0.0',
    codeTtl: Number(process.env.PARLOR_CODE_TTL) || undefined, // 연결 코드가 살아 있는 시간(초). 기본 5분
    web: (process.env.PARLOR_WEB || '').split(',').map((v) => v.trim()).filter(Boolean), // 바깥 주소를 직접 정할 때. 보통은 저절로 알아낸다
    chromeBin: process.env.CHROME_BIN,
    // Dusk Atelier 안내·설치 버튼(PARLOR_DUSK=0이면 끔)
    dusk: process.env.PARLOR_DUSK === '0' ? null : { url: process.env.PARLOR_DUSK_URL || 'https://github.com/Pyser08/Dusk-Atelier/releases/latest/download/dusk_atelier.js' },
    // 아무도 안 쓴 지 몇 분이 지나면 리스 화면을 닫아 메모리를 돌려줄지. 0이면 닫지 않는다
    sleep: (process.env.PARLOR_SLEEP ? Math.max(0, Number(process.env.PARLOR_SLEEP)) || 0 : 10) * 60000,
    userDataDir: process.env.PARLOR_PROFILE || fileURLToPath(new URL('../.parlor-profile', import.meta.url)),
  };

  // 미러를 켜지 못하면(Chrome이 안 뜨는 등) 리스로 넘기기만 하는 대체 서버로 포트를 지키고 1분마다 다시 시도한다.
  // 이 포트가 원래 리스 포트이므로, 그냥 죽으면 리스까지 끊긴다.
  let m = null, fb = null, stopping = false, fails = 0;
  async function up() {
    for (;;) {
      try {
        if (fb) { await fb.close(); fb = null; }
        m = await startMirror(opts);
        break;
      } catch (e) {
        console.error('[parlor] 미러를 켜지 못했어요(리스는 그대로 넘겨요, 1분 뒤 다시 시도):', e?.message || e);
        if (info.fresh && ++fails > 1) { stopping = true; await fb?.close(); end('bad'); return; } // 막 받은 새 판이 못 켜지면 예전 판으로 돌아간다
        if (!fb) fb = await startFallback({ ...opts, reason: e?.message || e }).catch((e2) => { console.error('[parlor] 대체 서버도 못 켰어요:', e2.message); return null; });
        await new Promise((r) => setTimeout(r, info.fresh ? 5000 : 60000));
      }
    }
    // Chrome이 통째로 꺼지면(메모리 부족으로 컴퓨터가 끄는 일이 있다) 미러를 처음부터 다시 켠다
    const at = Date.now();
    m.gone.then(async () => {
      if (stopping) return;
      console.error('[parlor] Chrome이 꺼져서 다시 켜요');
      await m.close().catch(() => {});
      if (Date.now() - at < 60000) await new Promise((r) => setTimeout(r, 20000)); // 켜자마자 꺼지는 일이 이어지지 않게
      await up();
    });
  }
  await up();
  if (stopping) return ended;
  const fine = setTimeout(() => all?.good(info.v), 30000);
  for (const u of m.exits.web) console.log(`[parlor] 집 밖에서도 들어올 수 있어요(${u})`);
  if (m.far) console.log(`[parlor] 집 밖에서도 들어올 수 있어요(중계 ${m.far.url})`);
  console.log(`[parlor] ${target} 미러 중 → http://<서버>:${m.port}/__parlor/`);
  // 아직 연결한 기기가 없으면 바로 QR을 보여 준다. 나중에는 node src/pair-cli.mjs
  if (!m.devices) show(m.newCode());

  const stop = async () => { stopping = true; await m.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const how = await ended;
  clearTimeout(fine);
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
  return how;
}
