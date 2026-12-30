# 이어서 시작하기

마지막 작업: 2026-12-30, 브랜치 `mirror-nopaint` (`mirror`에서 갈라짐, 아직 합치지 않음).

## 읽는 순서
1. 이 문서
2. [GOALS.md](GOALS.md) — 목표. '구현 제안' 아래는 사용자가 확정한 내용이 아니에요.
3. [STATE.md](STATE.md) — 'mirror 브랜치' 부분. 지금까지 알게 된 것과 겪은 함정
4. `server/README.md` — 동작 방식·설정

## 준비
```sh
git clone https://github.com/Pyser08/Dusk-Parlor-Browser   # 이미 있으면 git fetch origin
cd Dusk-Parlor-Browser
git switch mirror-nopaint && git pull
cd server
npm test
```
설치할 패키지는 없고 Node 22 이상과 Chrome만 있으면 돼요.

실제 리스에 붙이기:
```sh
PARLOR_TARGET=http://127.0.0.1:7777 PARLOR_PROFILE=.parlor-profile-risubard npm start
# 폰·브라우저에서 http://<컴퓨터 주소>:7300/__parlor/
```
리스를 PC와 미러에서 같은 때에 쓰면 저장이 서로 덮어쓸 수 있으니 시험용 데이터로 해요(번갈아 쓰는 것은 돼요).

## 코드 위치
| 파일 | 하는 일 |
|---|---|
| `server/src/agent.js` | 서버 Chrome의 리스 안에서 화면 변화를 잡아 보냄. 그리기 끄기(`noPaint`), 달라진 곳만 보내기(`morph`) |
| `server/src/mirror-server.mjs` | Chrome 조작, 폰과의 통신, 로그인, 리스로 넘기기, `/__parlor/stats` |
| `server/client/mirror.js` | 폰에서 화면을 다시 그리고 입력을 보냄. 끊기면 다시 잇기 |
| `server/client/view.js`, `view.css`, `sheet.css` | 새 화면. 리스 요소에 이름표를 붙이고 모양을 입힘([SKIN.md](SKIN.md)). 앱 화면 창(밝기, 글꼴, 화면 고르기, 스킨, 기기 연결) |
| `server/src/pair.mjs`, `qr.mjs`, `pair-cli.mjs` | 8자리 코드, 연결된 기기, 인증서, 같은 와이파이에서 찾기, QR |
| `server/src/exits.mjs`, `server/ports.cjs` | 이미 있는 출구 쓰기: 바깥 주소 배우기, 리스 포트 이어받기, 밖에서 온 요청 막기 |
| `relay/relay.mjs`, `server/src/far.mjs` | 어디서든 연결: 중계, 중계에 나가서 기다리는 미러 쪽 |
| `server/connect.command`, `connect.bat` | 켜져 있는 미러에서 새 QR과 코드 보기 |
| `android/` | 안드로이드 앱. `bash build.sh`로 만들고, `PARLOR_DEBUG=1`이면 개발자 도구로 들여다볼 수 있는 판 |
| `server/test/mirror.test.mjs` | 전체 시험. 마지막 시험이 무작위로 바꿔 폰과 서버 화면을 비교함 |
| `server/src/images.mjs` | 폰으로 가는 그림 줄이기(움직이는 그림도). 받는 순서와 크기 정하기는 `client/mirror.js`의 `Pics` |
| `HandOff/mockups/app.js`, `skin.js` | 새 화면 견본과 견본용 스킨 엔진(실제 앱과 다름) |
| `server/bench/chat.mjs` | 성능 재기 `npm run bench` (리눅스 전용) |

## 다음 할 일
새 화면, 연결(QR·8자리 코드), 안드로이드 앱까지 만들어서 사용자가 폰으로 시험하는 중이에요(2026-12-29).
1. [ ] **사용자가 실제 폰으로 써 본 결과 듣고 고치기.** 진짜 폰에서는 아직 아무도 안 써 봤어요(가상 폰으로만 확인).
2. [ ] **사용자 서버에서 써 본 결과 듣고 고치기.** 12-30에 리스바드 앞에 넣었어요(되돌리는 명령과 백업 자리는 [STATE.md](STATE.md)). 진짜 도메인으로 연결되는 것까지 봤고, 실제 대화가 든 채로 쓰는 것은 아직 못 봤어요. nginx 말고 Cloudflare 터널 같은 다른 출구도 아직이에요. **중계는 이 서버에 올리지 않아요**(12-30 사용자 결정).
   - 출구가 없는 사람은 아직 같은 와이파이에서만 돼요. 이 사람들을 위한 중계는 만들어 뒀지만([relay/README.md](../relay/README.md)) 켜 두지 않았어요. 켜려면 둘 곳을 정해 `server/relay.txt`에 적고 앱을 다시 만들어요. 쓰는 사람은 수천 명으로 봐요.
3. [ ] 아이폰 앱. 안드로이드 앱과 같은 방식(앱 안 통로 + 인증서 지문)으로
4. [ ] 스킨으로 요소의 자리까지 옮기기. 지금은 CSS로 되는 것만 돼요. 설명서만 보고 다른 AI가 스킨을 잘 만드는지도 시험 안 했어요.
5. [ ] 처리할 곳(서버/기기) 고르기, 리스 본체 간섭
- Dusk Atelier 기본 장착은 나중에 해요.
- `mirror`에 합치기 전에는 설치 파일이 이 브랜치를 받지 않아요(아래 '알아 둘 것').

할 수 있을 때 바로:
- [ ] 사용자 서버에서 누른 것이 늦던 문제, 다시 들어갈 때와 저장소를 열 때 느리던 문제는 12-30에 고쳐서 올렸어요(까닭과 잰 값은 STATE.md). 같은 날 전체 최적화도 해서 올렸어요(STATE.md의 '전체 최적화'). 앱에 돌아올 때 가끔 4초쯤 걸리던 것은 앱도 새로 깔아야 나아져요. **사용자가 진짜 폰으로 다시 써 보고 나아졌는지 듣기.** 또 늦으면 바로 `/__parlor/stats`를 보고, '기다림'·'처리'가 짧으면 서버가 아니라 연결 쪽이에요.
- [ ] 스크롤이 거꾸로 끌려가던 것, 단추로 옮길 때 뚝뚝 끊기던 것, 그림이 늦게 뜨던 것도 12-30에 고쳐서 올렸어요(STATE.md의 '스크롤과 봇 들어가기'). **진짜 폰에서 원본과 같은 느낌인지 듣기.** 또 버벅이면 그때 `/__parlor/stats`의 '리스가 멈춘 때'부터 봐요.
- [ ] 처음 한 번 받는 글꼴 1.2MB 줄이기(앱에 넣어 두기 등). 두 번째부터는 받지 않아요.
- [ ] 답변 도중 서버 Chrome이 죽어도 보낸 말은 잃지 않게 하기(지금은 그 턴이 통째로 사라짐, STATE.md)
- [ ] 실제 기기 확인: 아이폰, 안드로이드, 윈도우(서버·디스플레이). 진짜 AI 모델로 메시지 보내기
- [ ] **Dusk Atelier 쪽에서 고칠 일**: 켜지고 약 95초 뒤에 `getDatabase(['modules'])`와 `getCharacterFromIndex`로 큰 데이터를 받아 사용자 서버를 2.3~2.4초 멈추게 해요. RisuBard는 필요한 칸만 받는 `getDatabase(keys, { include })`가 있어요. 켜진 뒤 한 번뿐이라 급하지는 않아요.
- [ ] 중계로 이을 때(`Far.java`)도 도메인 이름을 기다리지 않게 하기. 지금은 바로 잇는 길(`Net.reach`)만 고쳤어요.
- [ ] 폰의 CPU·메모리를 직접 열기와 비교(데이터 양과 여는 시간은 쟀음, STATE.md)

끝난 것(2026-12-29): 새 화면(RisuAI·PocketRisu), QR·코드 연결, 안드로이드 앱, 폴더째 넣고 설치, 세 리스 호환표, 직접 열기와 데이터·시간 비교, 압축, 그림 줄이기.

## 알아 둘 것
- 시험은 95건(미러 83, 중계 8, 출구 4)이고 맥에서 모두 통과해요. '파일 내보내기' 1건은 작업했던 리눅스 환경에서 파일 이름이 `download`로 나와 실패했어요(맥에서는 통과).
- 최신 PocketRisu·RisuAI 서버는 Node 22.6.0에서 뜨지 않았어요. 22.23.3에서는 떴어요.
- Chrome은 스스로 찾아요. 다른 것을 쓰려면 `CHROME_BIN`을 정해요.
- 앱 서명 열쇠는 저장소 밖 `~/.dusk-parlor/`(android.keystore, .pass)에 있어요. **잃어버리면 이미 깐 앱 위에 새 판을 덮어 깔 수 없으니** 따로 보관해야 해요. 저장소에 넣거나 내용을 보여 주지 않아요.
- 코드를 덜어 내는 단계(`android/keep.pro`)를 고치면 **QR 읽기를 꼭 다시 시험해요.** 한 번 여기서 조용히 망가졌어요(STATE.md).
- 새 시험을 맨 뒤에 추가할 땐 폰이 접속돼 있는지 봐야 해요. 스트림을 새로 여는 시험이 앞에 있으면 폰이 끊겨요(`Page.reload`로 다시 접속).
- 설치 파일은 기본으로 `mirror` 브랜치를 받아요. 이 브랜치를 설치하려면 `DUSK_PARLOR_REF=mirror-nopaint`가 필요해요. `mirror`에 합치면 필요 없어요.
- 서버 화면을 캡처하면 빈 화면이 나와요. 일부러 안 그리는 것이라, 봐야 할 땐 `PARLOR_PAINT=1`로 켜요.
