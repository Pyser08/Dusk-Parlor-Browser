import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome } from '../chrome-get.cjs';

// 헤드리스 Chrome을 띄우고 DevTools 주소를 돌려준다.
export async function launchChrome({ bin, userDataDir, extraArgs = [] } = {}) {
  const dir = userDataDir || mkdtempSync(path.join(os.tmpdir(), 'parlor-chrome-'));
  const exe = bin || findChrome(fileURLToPath(new URL('..', import.meta.url))) || 'google-chrome';
  const args = [
    // Chrome for Testing의 헤드리스 전용 판(chrome-headless-shell)은 원래 헤드리스라 '=new'를 쓰지 않는다
    /headless-shell/i.test(path.basename(exe)) ? '--headless' : '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${dir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--mute-audio',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    // 자동 업데이트·안내를 끈다. 켜 두면 업데이트 안내 탭이 리스 탭을 뒤로 밀고, 업데이트 프로그램이 따로 돈다.
    '--disable-background-networking',
    '--disable-component-update',
    '--simulate-outdated-no-au=Tue, 31 Dec 2099 23:59:59 GMT',
    ...(process.getuid?.() === 0 || process.env.PARLOR_SANDBOX === '0' ? ['--no-sandbox'] : []),
    ...extraArgs,
    'about:blank',
  ];
  const proc = spawn(exe, args, {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const wsUrl = await new Promise((res, rej) => {
    let buf = '';
    const t = setTimeout(() => rej(new Error('Chrome 시작 시간 초과: ' + buf.slice(-400))), 45000); // 느린 컴퓨터에서 처음 켤 때는 20초를 넘기도 한다
    proc.stderr.on('data', (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(t); res(m[1]); buf = ''; }
    });
    proc.on('error', (e) => { clearTimeout(t); rej(e); });
    proc.on('exit', (c) => { clearTimeout(t); rej(new Error(`Chrome 종료(${c}): ${buf.slice(-400)}`)); });
  });
  // Chrome이 띄운 다른 프로그램(업데이트 등)이 이 통로를 물려받아 Chrome이 꺼진 뒤에도 붙잡을 수 있다 → 기다리지 않는다
  proc.stderr.unref?.();
  return {
    proc,
    wsUrl,
    close() {
      if (proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
      return new Promise((res) => { proc.once('exit', res); proc.kill('SIGTERM'); });
    },
  };
}
