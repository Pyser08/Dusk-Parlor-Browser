#!/bin/bash
# 안드로이드 앱 만들기. Gradle 없이 SDK 도구만 쓴다.
#   필요한 것: JDK 17 이상, Android SDK(build-tools 34 이상, platforms/android-34 이상)
#   서명 열쇠: PARLOR_KEYSTORE(없으면 ~/.dusk-parlor/android.keystore). 처음이면 만든다.
#   이 열쇠를 잃으면 이미 깐 앱 위에 새 판을 덮어 깔 수 없으니 따로 보관해 둔다. 저장소에는 넣지 않는다.
# 시험용(개발자 도구로 들여다보기)은 PARLOR_DEBUG=1 ./build.sh
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
for d in "$SDK" "$HOME/Library/Android/sdk" "$HOME/Android/Sdk" /opt/homebrew/share/android-commandlinetools; do [ -n "$d" ] && [ -d "$d/build-tools" ] && SDK="$d" && break; done
BT="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)"; JAR="$(ls "$SDK"/platforms/android-*/android.jar | sort -V | tail -1)"
NAME="$(node -p "require('../server/package.json').version" 2>/dev/null || echo 0.1.0)"; CODE="${PARLOR_BUILD:-$(git rev-list --count HEAD 2>/dev/null || echo 1)}"
OUT=build; rm -rf "$OUT"; mkdir -p "$OUT/cls" "$OUT/gen"
"$BT/aapt2" compile --dir res -o "$OUT/res.zip"
"$BT/aapt2" link -o "$OUT/base.apk" -I "$JAR" --manifest AndroidManifest.xml --java "$OUT/gen" --min-sdk-version 26 --target-sdk-version 34 --version-code "$CODE" --version-name "$NAME" ${PARLOR_DEBUG:+--debug-mode} "$OUT/res.zip"
# 중계 주소는 서버와 같은 파일(server/relay.txt)에서 읽는다
RELAY="${PARLOR_RELAY-$(grep -v '^#' ../server/relay.txt | tr -d ' \r' | grep -m1 . || true)}"; RELAY="${RELAY%/}"; case "$RELAY" in ""|ws://*|wss://*) ;; *) RELAY="wss://$RELAY" ;; esac
[[ "$RELAY" =~ ^[A-Za-z0-9.:/_-]*$ ]] || { echo "중계 주소가 이상해요: $RELAY"; exit 1; }
printf 'package app.dusk.parlor;\nfinal class Where { static final String RELAY = "%s"; }\n' "$RELAY" > "$OUT/gen/Where.java"
javac -nowarn -encoding UTF-8 -source 8 -target 8 -bootclasspath "$JAR:$BT/core-lambda-stubs.jar" -cp libs/zxing-core-3.5.3.jar -d "$OUT/cls" $(find src "$OUT/gen" -name '*.java') 2>&1 | grep -v "^warning:\|^Note:\|warnings\?$" || true
[ -f "$OUT/cls/app/dusk/parlor/Main.class" ]
(cd "$OUT/cls" && jar cf ../app.jar .)
# 쓰지 않는 코드를 덜어 내고 dex로 바꾼다
java -cp "$BT/lib/d8.jar" com.android.tools.r8.R8 --release --min-api 26 --lib "$JAR" --pg-conf keep.pro --output "$OUT" "$OUT/app.jar" libs/zxing-core-3.5.3.jar
(cd "$OUT" && zip -q -j base.apk classes.dex && mkdir -p assets && cp ../NOTICE.txt assets/ && zip -q base.apk assets/NOTICE.txt)
"$BT/zipalign" -f -p 4 "$OUT/base.apk" "$OUT/aligned.apk"
KS="${PARLOR_KEYSTORE:-$HOME/.dusk-parlor/android.keystore}"; PW="$KS.pass"
if [ ! -f "$KS" ]; then
  mkdir -p "$(dirname "$KS")"; chmod 700 "$(dirname "$KS")"
  (umask 077; node -e "process.stdout.write(require('crypto').randomBytes(24).toString('base64url'))" > "$PW")
  keytool -genkeypair -keystore "$KS" -storepass:file "$PW" -alias parlor -keyalg RSA -keysize 3072 -validity 20000 -dname "CN=Dusk Parlor" >/dev/null 2>&1
  chmod 600 "$KS"; echo "서명 열쇠를 새로 만들었어요: $KS"
fi
"$BT/apksigner" sign --ks "$KS" --ks-pass "file:$PW" --ks-key-alias parlor --out "$OUT/dusk-parlor-$NAME${PARLOR_DEBUG:+-debug}.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify "$OUT/dusk-parlor-$NAME${PARLOR_DEBUG:+-debug}.apk"
ls -l "$OUT/dusk-parlor-$NAME${PARLOR_DEBUG:+-debug}.apk" | awk '{print $NF, int($5/1024) "KB"}'
