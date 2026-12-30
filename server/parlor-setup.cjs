#!/usr/bin/env node
// Dusk Parlor 설치 마무리 (install.sh / install.command / install.bat가 부른다). 다시 실행해도 안전.
//   1. 리스 폴더 찾기 (이 폴더의 위 = 리스 폴더)
//   2. Chrome 찾기 → 없으면 Chrome for Testing 헤드리스 판을 이 폴더에 받기
//   3. parlor.json 만들기(있으면 그대로)
//   4. pm2가 있으면: 리스(또는 Dusk Cellar 실행기) pm2 항목은 그대로 두고 포트만 안쪽으로 옮긴 뒤, 미러를 별도 pm2 'dusk-parlor'로 등록
//      pm2가 없으면: 리스 폴더에 start_parlor(.command/.bat/.sh) 만들기
// 옵션: --no-pm2  pm2를 건드리지 않음 · --port 번호(보통은 리스가 쓰던 포트를 저절로 이어받음) · --risu-port 7778 · --host 127.0.0.1(nginx 같은 앞단으로만 쓸 때) · --web https://risu.example.com(바깥 주소를 바로 적을 때) · --no-dusk  Dusk Atelier 안내·설치 버튼 끄기(--dusk로 다시 켬)
//       --no-far  집 밖에서 들어오는 길 끄기, 같은 와이파이만 씀(--far로 다시 켬)
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const { choose } = require("./ports.cjs");
const { findChrome, downloadChrome, checkChrome, installLinuxLibs } = require("./chrome-get.cjs");

const say = (...a) => console.log("[parlor]", ...a);
const die = (m) => { console.error("[실패]", m); process.exit(1); };
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const WIN = process.platform === "win32";

async function main() {
  if (Number(process.versions.node.split(".")[0]) < 22) die(`Node ${process.versions.node}예요. 22 이상이 필요해요.`);
  const risuRoot = path.dirname(__dirname);
  if (!fs.existsSync(path.join(risuRoot, "server", "node", "server.cjs"))) die(`리스 폴더가 아니에요: ${risuRoot} (server/node/server.cjs가 있는 폴더에서 설치해 주세요)`);
  say("리스 폴더:", risuRoot);
  if (fs.existsSync(path.join(risuRoot, "Dusk-Cellar", "cellar-start.cjs"))) say("Dusk Cellar가 있어요 → 그대로 함께 돌아요.");

  // Chrome
  let chrome = findChrome(__dirname);
  if (!chrome) {
    try { chrome = await downloadChrome(__dirname, say); } catch (e) { die("Chrome을 받지 못했어요: " + e.message + "\n  Chrome을 설치한 뒤 다시 실행하거나 CHROME_BIN에 경로를 넣어 주세요."); }
  }
  say("Chrome:", chrome);
  // 실제로 떠 보는지 확인한다. 안 뜨면 리스 포트를 옮기기 전에 멈춘다(리스가 끊기지 않게).
  let chk = checkChrome(chrome);
  if (!chk.ok && chk.missingLibs && installLinuxLibs(say)) chk = checkChrome(chrome);
  if (!chk.ok) die("Chrome이 실행되지 않아요. 리스는 그대로 두었어요.\n  " + chk.err + "\n  리눅스라면 'sudo apt install chromium'(또는 'sudo snap install chromium') 후 다시 설치해 주세요.");
  say("Chrome 실행 확인");

  // 설정
  const confFile = path.join(__dirname, "parlor.json");
  let conf = {};
  try { conf = JSON.parse(fs.readFileSync(confFile, "utf8")); } catch { /* 처음 */ }
  const pm2 = args.includes("--no-pm2") ? null : findPm2();
  const mine = pm2 ? findRisu(pm2, risuRoot) : null;
  // 리스가 쓰던 포트를 미러가 이어받는다 → 전에 쓰던 주소와 바깥 출구가 그대로 된다
  if (args.includes("--port")) conf.port = Number(opt("--port"));
  if (args.includes("--risu-port")) conf.risuPort = Number(opt("--risu-port"));
  Object.assign(conf, choose(risuRoot, conf, mine?.risu[0]?.pm2_env?.PORT ?? mine?.risu[0]?.pm2_env?.env?.PORT ?? process.env.PORT));
  if (args.includes("--host")) conf.host = opt("--host"); // 도메인 앞단(nginx 등)이 같은 컴퓨터에 있으면 127.0.0.1로 두어 바깥에 바로 열리지 않게 할 수 있다
  if (args.includes("--web")) conf.web = opt("--web", ""); // 바깥 주소. 안 적어도 그 주소로 리스에 로그인하면 저절로 알아낸다
  conf.chromeBin = chrome;
  if (args.includes("--no-dusk")) conf.dusk = false;
  else if (args.includes("--dusk")) conf.dusk = true;
  if (args.includes("--no-far")) conf.far = false;
  else if (args.includes("--far")) conf.far = true;
  fs.writeFileSync(confFile, JSON.stringify(conf, null, 2) + "\n");

  if (pm2) registerPm2(pm2, conf, chrome, mine);
  else makeStartFiles(risuRoot);

  say("끝났어요.");
  const at = conf.web ? conf.web.split(",")[0].replace(/\/+$/, "") : `http://<서버>:${conf.port}`;
  say(`  리스(PC): ${at}/ (다른 포트를 쓰고 있었다면 --port 번호를 붙여 다시 설치해 주세요)`);
  if (!conf.web) say("  도메인이나 터널로 밖에서 쓰고 있었다면 그 주소로 리스에 한 번 들어가 주세요. 앱이 그 주소를 알아 둬요.");
  say(`  폰: Dusk Parlor 앱으로 아래 QR을 비추거나, 브라우저로 ${at}/__parlor/pair 를 열어 코드를 넣어 주세요.`);
  if (!pm2) return say("  QR은 위의 실행 파일로 켜면 나와요. 나중에 기기를 더 연결할 때는 폰의 설정 오른쪽 위 'UI → 다른 기기 연결'에서도 만들 수 있어요.");
  // 방금 켠 미러가 뜨기를 기다렸다가 QR과 코드를 보여 준다
  const r = spawnSync(process.execPath, [path.join(__dirname, "src", "pair-cli.mjs")], { stdio: "inherit", env: { ...process.env, PARLOR_PROFILE: path.join(__dirname, "data", "profile"), PARLOR_WAIT: "90" } });
  if (r.status) say("아직 켜지는 중이에요. 잠시 뒤 Dusk-Parlor 폴더의 connect 파일을 실행하면 QR이 나와요.");
}

function findPm2() {
  try { execFileSync(WIN ? "pm2.cmd" : "pm2", ["-v"], { stdio: "ignore", shell: WIN }); return WIN ? "pm2.cmd" : "pm2"; } catch { return null; }
}
const run = (pm2, a) => execFileSync(pm2, a, { stdio: ["ignore", "pipe", "inherit"], shell: WIN, encoding: "utf8" });

// pm2에서 이 리스를 켜는 항목 찾기
function findRisu(pm2, risuRoot) {
  let list = [];
  try { const out = run(pm2, ["jlist"]); list = JSON.parse(out.slice(out.indexOf("["))); } catch { /* 비어 있음 */ }
  const norm = (p) => path.resolve(String(p || "")).toLowerCase();
  const risuFiles = new Set([norm(path.join(risuRoot, "server", "node", "server.cjs")), norm(path.join(risuRoot, "Dusk-Cellar", "cellar-start.cjs"))]);
  const risu = list.filter((p) => risuFiles.has(norm(p.pm2_env?.pm_exec_path)));
  if (!risu.length) die("pm2에서 이 리스를 켜는 항목을 못 찾았어요. 리스를 pm2로 켜 둔 뒤 다시 실행하거나, --no-pm2로 설치해 주세요.");
  return { list, risu };
}
// pm2: 리스(또는 Dusk Cellar 실행기) 항목은 그대로 두고 포트만 안쪽(risuPort)으로 옮긴 뒤, 미러는 따로 'dusk-parlor'로 등록
function registerPm2(pm2, conf, chrome, { list, risu }) {
  for (const p of risu) {
    say(`pm2 '${p.name}'의 리스 포트를 ${conf.risuPort}로 옮겨요`);
    execFileSync(pm2, ["restart", String(p.pm_id), "--update-env"], { stdio: "ignore", shell: WIN, env: { ...process.env, PORT: String(conf.risuPort) } });
  }
  // 미러 pm2 설정(값은 JSON으로 넣어 경로에 어떤 글자가 있어도 안전)
  const eco = path.join(__dirname, "data", "pm2.config.cjs");
  fs.mkdirSync(path.dirname(eco), { recursive: true });
  const app = {
    // 경로에 빈칸이 있으면 pm2가 파일이 아니라 명령어로 여긴다 → 이 폴더에서 본 짧은 이름으로 적는다
    name: "dusk-parlor", script: "src/cli.mjs", cwd: __dirname, interpreter: process.execPath,
    autorestart: true, restart_delay: 3000, max_memory_restart: "3G",
    env: { PARLOR_TARGET: `http://127.0.0.1:${conf.risuPort}`, PARLOR_PORT: String(conf.port), PARLOR_HOST: conf.host || "0.0.0.0", CHROME_BIN: chrome, PARLOR_PROFILE: path.join(__dirname, "data", "profile"), PARLOR_DUSK: conf.dusk === false ? "0" : "1", PARLOR_RELAY: conf.far === false ? "0" : "", PARLOR_WEB: conf.web || "" },
  };
  fs.writeFileSync(eco, "// parlor-setup.cjs가 만든 파일. 다시 설치하면 덮어써요.\nmodule.exports = " + JSON.stringify({ apps: [app] }, null, 2) + ";\n");
  if (list.some((p) => p.name === "dusk-parlor")) run(pm2, ["delete", "dusk-parlor"]);
  run(pm2, ["start", eco]);
  run(pm2, ["save"]);
  say("미러를 pm2 'dusk-parlor'로 등록했어요. 로그: pm2 logs dusk-parlor");
  say("재부팅 뒤 자동 실행이 아직이면 'pm2 startup'이 알려 주는 명령을 한 번 실행해 주세요.");
}

function makeStartFiles(risuRoot) {
  const portable = fs.existsSync(path.join(risuRoot, "bin", WIN ? "node.exe" : "node"));
  if (WIN) {
    const node = portable ? '"%~dp0bin\\node.exe"' : "node";
    fs.writeFileSync(path.join(risuRoot, "start_parlor.bat"), `@echo off\r\nchcp 65001 >nul\r\ncd /d "%~dp0"\r\n${node} Dusk-Parlor\\parlor-start.cjs %*\r\npause\r\n`);
    say("리스 폴더에 실행 파일을 만들었어요: start_parlor.bat — 앞으로는 이걸 더블클릭해서 켜세요(리스 원래 실행 파일 대신).");
  } else {
    const node = portable ? '"$(dirname "$0")/bin/node"' : "node";
    const body = `#!/usr/bin/env bash\ncd "$(dirname "$0")" || exit 1\nexec ${node} Dusk-Parlor/parlor-start.cjs "$@"\n`;
    const file = path.join(risuRoot, process.platform === "darwin" ? "start_parlor.command" : "start_parlor.sh");
    fs.writeFileSync(file, body, { mode: 0o755 });
    say(`리스 폴더에 실행 파일을 만들었어요: ${path.basename(file)} — 앞으로는 이걸로 켜세요(리스 원래 실행 파일 대신).`);
  }
}

main().catch((e) => die(e?.stack || String(e)));
