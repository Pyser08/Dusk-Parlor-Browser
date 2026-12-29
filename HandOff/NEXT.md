# 이어서 시작하기

마지막 작업: 2026-12-29, 브랜치 `mirror-nopaint` (`mirror`에서 갈라짐, 아직 합치지 않음).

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
# 맥이면: export CHROME_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
npm test
```
설치할 패키지는 없고 Node 22 이상과 Chrome만 있으면 돼요.

실제 리스에 붙이기:
```sh
PARLOR_TARGET=http://127.0.0.1:7777 PARLOR_PROFILE=.parlor-profile-risubard npm start
# 폰·브라우저에서 http://<컴퓨터 주소>:7300/__parlor/
```
리스를 PC와 미러에서 동시에 쓰면 저장이 서로 덮어쓸 수 있으니 시험용 데이터로 해요.

## 코드 위치
| 파일 | 하는 일 |
|---|---|
| `server/src/agent.js` | 서버 Chrome의 리스 안에서 화면 변화를 잡아 보냄. 그리기 끄기(`noPaint`), 달라진 곳만 보내기(`morph`) |
| `server/src/mirror-server.mjs` | Chrome 조작, 폰과의 통신, 로그인, 리스로 넘기기, `/__parlor/stats` |
| `server/client/mirror.js` | 폰에서 화면을 다시 그리고 입력을 보냄. **화면 설정 기능이 들어갈 곳** |
| `server/test/mirror.test.mjs` | 전체 시험. 마지막 시험이 무작위로 바꿔 폰과 서버 화면을 비교함 |
| `server/bench/chat.mjs` | 성능 재기 `npm run bench` (리눅스 전용) |

## 다음 할 일
1. [ ] 실제 RisuBard에 이 브랜치를 붙여 확인: 메시지 보내기, 답변이 이어지는 화면, 플러그인 창, 그림
2. [ ] PocketRisu, RisuAI(서버판)도 같은 항목으로 확인하고 호환표 만들기
   - 서버는 맥·리눅스·윈도우, 디스플레이는 맥·리눅스·윈도우·iOS·안드로이드를 지원해야 해요. 비어 있는 곳은 GOALS.md의 확인 상태 표를 보세요. 윈도우(서버·디스플레이)와 안드로이드부터 확인해요.
3. [ ] 사용자 서버(우분투 ARM, 2코어)에서 느린 원인 찾기. 여러 번 누른 직후 `/__parlor/stats`를 열기
   - '기다림'이 길면 앞선 입력에 밀린 것, '처리'가 길면 서버의 리스가 멈칫한 것
   - 예전 기록은 누를 때 약 15초, 서버 부하 0.29라서 그리기만으로는 설명이 안 돼요. 다른 원인이 있을 수 있어요.
4. [ ] 폰 부하를 리스 직접 열기와 비교해서 재기
5. [ ] 화면 설정(가장 중요한 목표): 요소 고르기 → 바꾸기 → 저장
6. [ ] 처리할 곳(서버/기기) 고르기, 이어서 리스 본체 간섭
- Dusk Atelier 기본 장착은 나중에 해요.

## 사용자에게 물어볼 것 (아직 답 없음)
- 디스플레이는 브라우저로 열면 되는지, 기기별 설치 앱도 원하는지
- 서버 없이 쓰는 웹판 RisuAI도 지원할지, 우선 서버에 설치한 리스만 지원할지

## 알아 둘 것
- 시험 45건 중 '파일 내보내기' 1건은 작업한 리눅스 환경에서 파일 이름이 `download`로 나와 실패해요. 이번 변경 전에도 같았어요. 맥에서는 통과하는지 확인해 주세요.
- 새 시험을 맨 뒤에 추가할 땐 폰이 접속돼 있는지 봐야 해요. 스트림을 새로 여는 시험이 앞에 있으면 폰이 끊겨요(`Page.reload`로 다시 접속).
- 설치 파일은 기본으로 `mirror` 브랜치를 받아요. 이 브랜치를 설치하려면 `DUSK_PARLOR_REF=mirror-nopaint`가 필요해요. `mirror`에 합치면 필요 없어요.
- 서버 화면을 캡처하면 빈 화면이 나와요. 일부러 안 그리는 것이라, 봐야 할 땐 `PARLOR_PAINT=1`로 켜요.
