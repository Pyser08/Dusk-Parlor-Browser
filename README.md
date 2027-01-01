# Dusk Parlor

RisuAI, PocketRisu, RisuBard를 **내 서버에서 돌리고, 폰에는 화면만 보내는** 앱이에요.
폰이 리스를 직접 실행하지 않아서 가볍고, 앱을 나갔다 와도 처음부터 다시 불러오지 않아요.

> **아직 초기 버전이에요.** 쓰기 전에 리스 데이터를 꼭 백업해 주세요. 여러 기종의 진짜 폰에서는 아직 확인하지 못했어요.

[**안드로이드 앱 받기**](https://github.com/Pyser08/Dusk-Parlor-Browser/releases) · [문제 알리기](https://github.com/Pyser08/Dusk-Parlor-Browser/issues)

![설정의 UI 단추, 화면 고르는 창, Dusk UI를 입힌 채팅과 옆 칸](https://raw.githubusercontent.com/Pyser08/Dusk-Parlor-Browser/mirror/docs/screens.jpg)

## 무엇이 되나요
- **바로 열려요.** 리스가 서버에 늘 켜져 있어서, 앱을 열면 쓰던 화면이 그대로 있어요.
- **나갔다 와도 계속돼요.** 답변을 만드는 중에 앱을 닫아도 서버가 끝까지 만들어요.
- **폰 메모리를 적게 써요.** 채팅 기록과 플러그인은 서버에 있어요.
- **한 번만 연결하면 돼요.** QR을 비추거나 8자리 코드를 넣으면, 다음부터는 묻지 않아요.
- **화면을 바꿀 수 있어요.** 설정 오른쪽 위의 `UI`에서 리스 원래 화면, Dusk UI, 직접 만든 UI 파일 중에 골라요.

## 얼마나 빠른가요
같은 리스를 브라우저로 바로 열었을 때와 견준 값이에요.

| | RisuAI | PocketRisu | RisuBard |
|---|---|---|---|
| 다시 열기 | 7.5초 → **0.4초** | 1.1초 → **0.4초** | 1.4초 → **0.8초** |
| 처음 열기 | 9.3초 → **0.5초** | 1.9초 → **0.5초** | 3.0초 → **0.9초** |
| 봇 처음 들어가기 | 0.27초 → **0.15초** | 0.26초 → **0.14초** | 0.61초 → **0.34초** |
| 봇 다시 들어가기 | 0.22초 → **0.02초** | 0.07초 → **0.03초** | 0.23초 → **0.05초** |
| 폰이 쓰는 JS 메모리 | 43MB → **1.5MB** | 30MB → **1.4MB** | 36MB → **1.9MB** |

- 맥의 Chrome을 4배 느리게 하고, 왕복 55ms·24Mbps 인터넷을 흉내 내서 쟀어요. 봇 25개쯤, 데이터 20MB쯤인 시험용 리스예요. **진짜 폰에서 잰 값은 아니에요.**
- RisuAI는 열 때마다 데이터를 통째로 받아서 차이가 커요. 데이터가 적거나 인터넷이 빠르면 차이가 줄어요.
- 답변이 만들어지는 속도는 AI 모델이 정하는 것이라 그대로예요.
- **원본보다 느린 것도 있어요.**
  - 가벼운 단추는 처음 누를 때 0.02~0.04초쯤 느려요. 두 번째부터는 폰이 기억해 두었다가 바로 그려요.
  - 캐릭터 탭을 처음 열 때 PocketRisu는 0.6초(원본 0.04초), RisuAI는 0.13초(원본 0.04초)쯤 걸려요.
  - 말 고치기는 0.02~0.06초쯤 느려요.

## 시작하기

### 1. 서버에 설치
리스 폴더(`server/node/server.cjs`가 있는 곳)에서 해요. 도커로 쓰고 있다면 아래 **도커**만 보면 돼요. **Node 22 이상**이 필요하고, Chrome은 없으면 알아서 받아요.

**리눅스·맥**: 리스 폴더에서 아래 한 줄을 실행해요.
```sh
curl -fsSL https://raw.githubusercontent.com/Pyser08/Dusk-Parlor-Browser/mirror/server/install.sh | bash
```

**윈도우**: [받는 곳](https://github.com/Pyser08/Dusk-Parlor-Browser/releases)의 `install.bat`을 리스 폴더에 넣고 더블클릭해요. PocketRisu와 RisuBard로 확인했어요(집에서 쓰는 PC가 아니라 시험용 컴퓨터예요). RisuAI는 윈도우에서 아직 못 해 봤어요.

**도커**: 리스의 `docker-compose.yml`이 있는 폴더에 [이 파일](https://raw.githubusercontent.com/Pyser08/Dusk-Parlor-Browser/mirror/docker/docker-compose.override.yml)을 넣고(RisuBard는 [이 파일](https://raw.githubusercontent.com/Pyser08/Dusk-Parlor-Browser/mirror/docker/risubard/docker-compose.override.yml)) 다시 켜요. 이름은 `docker-compose.override.yml` 그대로 두세요. 처음에는 몇 분 걸려요.
```sh
docker compose up -d --build
docker compose exec parlor node src/pair-cli.mjs
```
둘째 줄은 QR과 코드를 보여 줘요. 떼어 내기, 포트 바꾸기, 터널은 [도커 설명](https://github.com/Pyser08/Dusk-Parlor-Browser/blob/mirror/docker/README.md)에 있어요.

도커가 아니라면:
- **pm2로 리스를 켜고 있었다면** 미러가 `dusk-parlor`라는 이름으로 따로 등록돼요. 설치가 끝나면 QR과 코드가 바로 나와요.
- **pm2가 없으면** 리스 폴더에 `start_parlor` 파일이 생겨요. 앞으로는 이 파일로 켜면 QR과 코드가 나와요.
- 리스 포트를 따로 바꿔 쓰고 있었다면 명령 끝의 `bash`를 `bash -s -- --port 번호`로 바꿔 주세요.
- 리스가 쓰던 주소와 포트는 그대로예요. PC에서는 하던 대로 쓰면 돼요.

### 2. 앱 깔기
[받는 곳](https://github.com/Pyser08/Dusk-Parlor-Browser/releases)에서 APK를 받아 깔아요(안드로이드 8 이상).
아이폰은 아직 앱이 없어요. 브라우저로 `<리스 주소>/__parlor/`를 열면 되지만, 진짜 아이폰에서는 시험해 보지 못했어요.

### 3. 연결
앱에서 QR을 비추거나 8자리 코드를 넣어요. 코드는 5분 동안 한 번만 쓸 수 있어요.
QR을 다시 보려면 `Dusk-Parlor` 폴더에서 `node src/pair-cli.mjs`를 실행하거나, 이미 연결한 폰의 `설정 → UI → 다른 기기 연결`을 눌러요.

## 집 밖에서 쓰기
리스를 도메인, 터널, 열어 둔 포트로 **이미 밖에서 쓰고 있었다면** 그대로 돼요. 늘 쓰던 그 주소로 리스에 한 번 들어가면 앱이 그 주소를 기억해요.
그런 주소가 없으면 아직은 **같은 와이파이에서만** 쓸 수 있어요.

## 알아 둘 것
- **PC와 폰을 같은 때에 쓰지 마세요.** 번갈아 쓰는 것은 괜찮아요. 특히 RisuAI는 PC 화면을 켜 둔 채 폰에서 쓰면, 나중에 PC 화면이 저장하면서 폰에서 쓴 것을 덮을 수 있어요. PC로 돌아오면 먼저 새로고침해 주세요.
- 폰은 한 번에 한 대만 써요. 다른 폰에서 열면 앞의 폰은 멈춰요.
- 서버 메모리를 써요. 데이터가 아주 많은 리스바드에서는 2~3GB를 썼어요. 바로 들어갈 수 있게 리스를 열어 두기 때문이에요. 메모리가 모자라면 `설정 → UI`의 `서버`에서 `쉴 때 메모리 비우기`를 켜 주세요. 10분 동안 아무도 쓰지 않으면 리스를 닫고, 다시 들어오면 새로 열어요. 데이터가 많으면 여는 데 20초 넘게 걸릴 수 있어요.
- 서버를 켠 직후에는 리스가 데이터를 읽느라 1분쯤 느릴 수 있어요.
- 폰의 브라우저로 쓸 때 주소가 `http://`면 비밀번호가 그대로 오가요. 밖에서는 `https://` 주소로 써 주세요. 앱은 스스로 암호화해요.

## 새 판으로 바꾸기, 지우기
- **바꾸기**: 새 버전이 나오면 쓰지 않을 때 스스로 바꿔요. 바로 바꾸거나 자동 업데이트를 끄려면 `설정 → UI`의 `서버`에서 해요. 연결해 둔 폰은 그대로예요.
- **0.1.0을 쓰고 있다면** 스스로 바꾸지 못하니, 설치할 때와 똑같이 한 번만 더 실행해 주세요.
- **지우기(pm2 없이)**: 리스를 원래 실행 파일로 켜고, `Dusk-Parlor` 폴더와 `start_parlor` 파일을 지워요.
- **지우기(pm2)**: 아래 두 줄을 실행하고 `Dusk-Parlor` 폴더를 지워요. `6001`에는 리스가 원래 쓰던 포트를, `risu`에는 pm2에 있는 리스 이름을 넣어요.
```sh
pm2 delete dusk-parlor
PORT=6001 pm2 restart risu --update-env && pm2 save
```
리스 데이터는 원래 자리에 그대로 있어요.

## 문제가 생기면
[여기](https://github.com/Pyser08/Dusk-Parlor-Browser/issues)에 리스 이름과 버전, 폰 기종, 무엇을 했을 때 그랬는지 적어 주세요. 비밀번호, 연결 코드, 서버 주소, 대화 내용은 적지 마세요.

## 더 알아보기
- [서버 설정과 동작 방식](https://github.com/Pyser08/Dusk-Parlor-Browser/blob/mirror/server/README.md)
- [UI 파일 만들기](https://github.com/Pyser08/Dusk-Parlor-Browser/blob/mirror/HandOff/SKIN.md)
- 개발은 [`mirror` 브랜치](https://github.com/Pyser08/Dusk-Parlor-Browser/tree/mirror)에서 해요. `ios/`와 `core-poc/`는 예전에 만들던 아이폰 앱의 뼈대로, 지금은 쓰지 않아요.

## 라이선스
AGPL-3.0이에요. 전문은 `LICENSE`에 있어요. 안드로이드 앱은 QR을 읽는 데 [ZXing](https://github.com/zxing/zxing)(Apache-2.0)을 써요.
RisuAI, PocketRisu, RisuBard를 만든 분들과는 관계없는 따로 만든 프로그램이에요.

Copyright (C) 2026 Pyser08
