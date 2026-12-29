#!/usr/bin/env bash
# 폰을 연결할 QR과 코드를 새로 보여 준다(맥은 더블클릭, 리눅스는 bash connect.command)
cd "$(dirname "$0")" || exit 1
NODE=node; [ -x ../bin/node ] && NODE=../bin/node
"$NODE" src/pair-cli.mjs
if [ -t 0 ]; then read -r -p "엔터를 누르면 닫혀요" _; fi
