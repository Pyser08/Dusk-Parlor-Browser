// 도커에서 켜기. RISU=risuai:6001처럼 리스 컨테이너의 이름과 포트를 받아, 이 컨테이너의 127.0.0.1로 이어 준다.
// Chrome은 https나 127.0.0.1로 연 곳에서만 암호화, 클립보드 같은 기능을 열어 주므로 컨테이너 이름으로 바로 열면 리스가 제대로 돌지 않는다.
// 이름을 연결할 때마다 다시 찾으니 리스 컨테이너가 다시 켜지거나 새로 만들어져도 저절로 이어진다.
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const [, host, port] = /^([\w.-]+):(\d+)$/.exec(process.env.RISU || '') || [];
if (!port) { console.error('RISU에 리스 컨테이너의 이름과 포트를 넣어 주세요. 예) RISU=risuai:6001'); process.exit(1); }
const near = Number(port) === 7778 ? 7779 : 7778;
await new Promise((ok) => net.createServer((a) => {
  const b = net.connect(Number(port), host);
  a.pipe(b); b.pipe(a);
  for (const [x, y] of [[a, b], [b, a]]) { x.setNoDelay(true); x.on('error', () => y.destroy()); x.on('close', () => y.destroy()); }
}).listen(near, '127.0.0.1', ok));

// 컨테이너가 갑자기 꺼지면 Chrome의 잠금 파일이 남아 새 컨테이너에서 못 켠다. 이 폴더는 여기서만 쓰니 지워도 된다
const dir = process.env.PARLOR_PROFILE;
mkdirSync(dir, { recursive: true });
for (const f of readdirSync(dir)) if (f.startsWith('Singleton')) rmSync(path.join(dir, f), { force: true });

process.env.PARLOR_TARGET = `http://127.0.0.1:${near}`;
process.env.PARLOR_PORT ||= port;
await import('../src/cli.mjs');
