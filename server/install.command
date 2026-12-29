#!/usr/bin/env bash
# 맥: 이 파일(또는 Dusk-Parlor 폴더째)을 리스 폴더에 넣고 더블클릭(처음 한 번은 우클릭 → 열기). 터미널이 열리고 설치가 진행돼요.
cd "$(dirname "$0")" || exit 1
# 폴더째 넣었으면(리스 폴더/Dusk-Parlor/) 받지 않고 바로 설치
if [ -f parlor-setup.cjs ] && [ -f ../server/node/server.cjs ]; then bash install.sh; rc=$?; read -r -p "끝났어요. 엔터를 누르면 닫혀요" _; exit $rc; fi
curl -fsSL https://raw.githubusercontent.com/Pyser08/Dusk-Parlor-Browser/mirror/server/install.sh -o .parlor-install.sh || { echo "내려받기에 실패했어요"; read -r -p "엔터를 누르면 닫혀요" _; exit 1; }
bash .parlor-install.sh "$PWD"
rc=$?; rm -f .parlor-install.sh
read -r -p "끝났어요. 엔터를 누르면 닫혀요" _
exit $rc
