// 리스가 원래 쓰던 포트 알아내기. 미러가 그 포트를 이어받아야 전에 쓰던 주소와 바깥 출구(도메인, 터널, 열어 둔 포트)가 그대로 된다.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

/** 리스 서버 파일에 적힌 기본 포트(RisuAI·PocketRisu 6001, RisuBard 7777) */
function risuPortOf(risuRoot) {
  let s = "";
  try { s = fs.readFileSync(path.join(risuRoot, "server", "node", "server.cjs"), "utf8"); } catch { /* 없으면 6001 */ }
  return Number((/\bDEFAULT_PORT\s*=\s*(\d{2,5})\b/.exec(s) || /process\.env\.PORT\s*(?:\|\||\?\?)\s*(\d{2,5})\b/.exec(s) || [])[1]) || 6001;
}
/** conf: 전에 정한 것, used: pm2 등이 리스에 준 포트 */
function choose(risuRoot, conf = {}, used) {
  const inner = Number(conf.risuPort) || 7778, now = Number(used) || 0;
  // 전에 안쪽으로 옮겨 둔 포트를 원래 포트로 착각하지 않는다
  const port = Number(conf.port) || (now && now !== inner ? now : risuPortOf(risuRoot));
  return { port, risuPort: inner === port ? port + 1 : inner };
}
module.exports = { risuPortOf, choose };
