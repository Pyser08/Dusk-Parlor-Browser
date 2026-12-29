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
| `server/src/images.mjs` | 폰으로 가는 그림 줄이기 |
| `HandOff/mockups/app.js`, `skin.js` | 새 화면 견본과 스킨 엔진. 제품에 옮길 바탕 |
| `server/bench/chat.mjs` | 성능 재기 `npm run bench` (리눅스 전용) |

## 다음 할 일
순서와 이유는 GOALS.md의 '두 벌 화면'과 '전망'에 있어요.
1. [ ] 새 화면 고르기. 두 번째 견본을 만들었어요([mockups/index.html](mockups/index.html)). 원래 리스의 배치와 용어를 따르고, 설정 화면과 앱 스킨(파일로 형태까지 바꾸기)이 들어 있어요. 사용자 답을 듣고 고친 뒤 실제로 넣어요.
   - 견본 스킨은 `mockups/skins/`에 있어요. 스킨이나 `docs/parlor-skin/SKILL.md`를 고치면 `node HandOff/mockups/skins/build.mjs`를 꼭 돌려요.
   - 설명서만 보고 다른 AI가 스킨을 잘 만드는지는 아직 시험 안 했어요.
2. [ ] 바탕 만들기: 자리 나누기(새 것 / 기존 / 숨김), 데이터 읽는 통로, 고른 것 저장, 세 리스 어댑터, 설정 화면 읽어 그리기(GOALS.md '설정 화면을 그리는 방법')
3. [ ] 새 화면 한 벌, 이어서 요소 고르기 화면과 세부 설정
4. [ ] 앱과 자동 연결(아이폰부터). 등록은 QR 또는 8자리 코드(숫자, 대문자)로 한 번(GOALS.md '우리 연결')
5. [ ] 처리할 곳(서버/기기) 고르기, 리스 본체 간섭
- Dusk Atelier 기본 장착은 나중에 해요.

할 수 있을 때 바로:
- [ ] 사용자 서버(우분투 ARM, 2코어)에서 느린 원인 찾기. 이 브랜치로 올린 뒤 여러 번 누르고 바로 `/__parlor/stats`를 열기
  - '기다림'이 길면 앞선 입력에 밀린 것, '처리'가 길면 서버의 리스가 멈칫한 것
  - 예전 기록은 누를 때 약 15초, 서버 부하 0.29라서 그리기만으로는 설명이 안 돼요. 이번에 고친 '다른 탭에 밀려 화면이 멈추는 문제'가 원인이었을 수도 있어요(확인 안 함).
- [ ] 답변 도중 서버 Chrome이 죽어도 보낸 말은 잃지 않게 하기(지금은 그 턴이 통째로 사라짐, STATE.md)
- [ ] 실제 기기 확인: 아이폰, 안드로이드, 윈도우(서버·디스플레이). 진짜 AI 모델로 메시지 보내기
- [ ] 폰의 CPU·메모리를 직접 열기와 비교(데이터 양과 여는 시간은 쟀음, STATE.md)

끝난 것(2026-12-29): 세 리스 호환표, 직접 열기와 데이터·시간 비교, 압축, 그림 줄이기.

## 알아 둘 것
- 시험은 59건이고 맥에서 모두 통과해요. '파일 내보내기' 1건은 작업했던 리눅스 환경에서 파일 이름이 `download`로 나와 실패했어요(맥에서는 통과).
- 최신 PocketRisu·RisuAI 서버는 Node 22.6.0에서 뜨지 않았어요. 22.23.3에서는 떴어요.
- 맥에서는 `CHROME_BIN`을 꼭 정해 줘야 해요(기본값이 `google-chrome`).
- 새 시험을 맨 뒤에 추가할 땐 폰이 접속돼 있는지 봐야 해요. 스트림을 새로 여는 시험이 앞에 있으면 폰이 끊겨요(`Page.reload`로 다시 접속).
- 설치 파일은 기본으로 `mirror` 브랜치를 받아요. 이 브랜치를 설치하려면 `DUSK_PARLOR_REF=mirror-nopaint`가 필요해요. `mirror`에 합치면 필요 없어요.
- 서버 화면을 캡처하면 빈 화면이 나와요. 일부러 안 그리는 것이라, 봐야 할 땐 `PARLOR_PAINT=1`로 켜요.
