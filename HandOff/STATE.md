# STATE — Dusk Parlor Browser

## 목표
> **지금 목표는 [GOALS.md](GOALS.md)를 보세요(2026-12-29).** 아래는 미러 방식으로 바꾸기 전의 처음 구상이에요.

RisuAI 호환 **혼합형 iOS/iPadOS 앱**. 화면 뼈대는 네이티브(Swift), 리수 로직(CBS·프롬프트·정규식)은 리수 원본 코드를 JavaScriptCore에서 실행, 메시지 꾸밈만 작은 웹뷰. 기존 플러그인은 지원 안 함. 목적: 웹뷰 OOM 회피. 라이선스 AGPL-3.0.

## 지금까지
- `ios/`: WKWebView 셸(허용 목록, 사이트별 저장소, OOM 복구·초안 복원, 크래시 기록, HUD, iPad). 빌드는 아직 한 번도 안 해 봄.
- `core-poc/`: 리수 CBS를 DOM 없이 실행 → 리수 자체 테스트 68건 중 67건 일치 (나머지 1건은 리수 원본 버그).
- `core-poc/prompt/`: 리수 원본 `sendChat`을 실행해 전송 직전 프롬프트를 가로챔 → 로어북·정규식·CBS·예시 대화·작가 노트까지 조립 확인. 샌드박스와 일반 Node 결과 동일.
- 시험 실행 환경: 리수 소스를 `/home/claude/risu-src`(kwaroran/RisuAI), CCardLib을 `/home/claude/ccardlib`에 클론해서 Bun으로 묶음. npm 저장소 접속 불가.

- `core-poc/compare/`: 실제 리수 요청 로그와 대조. 캐릭터에서 나온 메시지 17개가 글자 하나까지 일치했고, 남은 차이는 Lua(미구현), 외부 모듈, 첫 메시지를 로어북 검색에 넣는지 여부로 설명돼요. 프리셋은 사용자 개인정보가 있어 대조하지 않았어요.

## mirror 브랜치 (2026-11-13, 새 방향 시험)
- 서버 헤드리스 Chrome이 리수를 실행하고 폰엔 DOM 변화만 보내는 미러 방식. `server/` (설명은 server/README.md).
- 가짜 리수 페이지 기준 종단 시험 14건 통과(`cd server && CHROME_BIN=... npm test`).
- **실제 PocketRisu(리스바드, localhost:6001)에 붙여 봄.** 로그인, 메인, 사이드바, 캐릭터 관리, 설정, 채팅 열기, 한글 입력+Enter 전송이 맥 브라우저에서 동작함.
  - 고친 것: iframe 스냅샷이 화면을 덮어쓰던 문제(로그인 후 빈 화면), `/api/asset` 401(프록시가 HttpOnly 세션 쿠키를 안 붙임).
  - 플러그인 창(샌드박스 iframe = 별도 프로세스) 미러링 구현 → Dusk Atelier 실제 창 표시·메뉴 이동·닫기 확인. 설계: server/DESIGN-frames.md.
  - alert/confirm/prompt를 폰에 띄우고 답을 서버로 돌려줌.
- 알게 된 것:
  - 플러그인 켜짐 상태는 브라우저마다 저장됨 → 서버 Chrome 플러그인은 미러 화면에서 따로 켜고 꺼야 함.
  - 헤드리스 Chrome에서 OOPIF에 실제 키 이벤트를 보내면 이후 마우스가 iframe에 안 닿음 → iframe 안 키는 합성 KeyboardEvent(isTrusted=false).
  - 응답이 비던 건 미러 문제 아님: OpenRouter deepseek 추론 모델이 출력 토큰을 추론에 다 씀(finish_reason=length).
  - 플러그인 켠 상태에서 서버 페이지 새로고침이 멈춘 적 있음. 프레임 처리 구현 후에는 재현 안 됨(원인 미확정).
- 실제 iPad(크롬)·iPad 시뮬레이터(Safari, Xcode 27)에서 확인: 플러그인 창 조작, 한글 입력, 정규식 추가→채팅 반영, 선택 상자, 파일 가져오기·내보내기, 복사, 프리셋 드래그 정렬.
  - 고친 것(시험 먼저): WebKit에서 플러그인 클릭이 아래 화면으로 감, 아이콘(SVG) 버튼 안 눌림, 누른 자리 대신 가운데를 누름(배경 닫기 안 됨).
  - 시뮬레이터 탭은 1~2초 늦게 반영되고 첫 탭이 무시될 때가 있음 → 탭 뒤 기다렸다 확인할 것.
- 미러 코드에는 리수 전용 코드가 없음(웹 표준 수준에서 처리). 리수 UI가 바뀌거나 포크여도 같은 웹 기술을 쓰는 한 동작.
- RisuBard(github.com/rpaddict/RisuBard, ~/dev/RisuBard, 7777)에도 붙여 봄. 소스 조사로 PocketRisu에 없던 기술(서식 편집기, 우클릭 메뉴, 소리·TTS, 새 창, 알림, 캔버스)을 찾아 모두 구현 + 호버·클립보드 읽기. 시험 31건.
  - RisuBard 실기: 첫 화면·설정·탭 전환 정상, 길게 누르기가 서버 우클릭으로 전달됨(캐릭터 아바타엔 원래 메뉴 없음, 폴더만 있음).
  - 미확인(실기): 서식 편집기(CBS 강조 켠 상태), 소리·TTS, 새 창, 캔버스(3D 보기).
  - RisuBard 시험용 비밀번호: ~/dev/RisuBard/.parlor-test-password. 미러는 별도 프로필(server/.parlor-profile-risubard)로 붙임.
- RisuBard 실기 추가 확인(2026-11-13): 새 창 링크 ✅, TTS 전달 ✅, 오류 창 ✅. 서식 편집기는 RisuBard에서 켜는 경로가 없어 미사용. 안내 상자가 입력줄을 가려 위쪽으로 옮김.
  - 안 함(결정): Web Audio 소리(RisuBard 클릭·호버 효과음). 탭 소리 실시간 전송이 필요해 제외.
  - 남은 실기: 캔버스(3D 보기·이미지 놀이터, 그림/모델 필요). RisuBard에 시험 캐릭터 "미러시험"이 남아 있음(Character Vault에서 삭제).
- 캔버스 실기 ✅(2026-11-13): RisuBard에 Dusk Atelier(v2.1.8)를 미러의 파일 가져오기로 설치 → 장기기억·관계도 애드온 받기 → 가짜 인물 6명 데이터로 관계도 확인. 회전 애니메이션 갱신, 정면 보기, 캔버스 안 노드 클릭(선택·툴팁·옆 패널) 모두 정상. 플러그인 창 안 스크롤도 정상.
  - 남은 것: RisuBard "?"(Unnamed) 캐릭터 채팅에 가짜 관계도 데이터(pluginStorage `dusk.mem.v3.f.70a00cc0772e6ce2`)가 있음. 서버 Chrome(.parlor-profile-risubard)에 Dusk Atelier가 켜져 있음.
- 접속자 처리 결정·구현(2026-11-13): 접속자별 탭 분리는 안 함(리수 DB 통째 저장이라 덮어쓰기 위험). 탭 하나를 한 폰만 쓰고, 새로 연 폰이 이전 폰을 끊음(sid, `bye` 이벤트, 이전 폰 POST 409, "여기서 다시 열기"). 시험 33건, 실제 RisuBard에서도 확인.
- 주소·로그인(2026-11-13): 토큰 제거. `/__parlor/`만 미러, 나머지는 리수로 그대로 넘김(웹소켓 포함) → 리수를 안쪽 포트로 옮기고 미러를 7777에 두면 주소 하나로 PC·폰. 미러는 처음 한 번 리수 비밀번호를 리수 `/api/login`으로 확인. nginx 뒤 SSE 버퍼링 끔(X-Accel-Buffering). 시험 36건.
  - 사용자는 duckdns + nginx로 밖에서 접속 예정. 실기: RisuBard 대상 로그인 화면·틀린 비번 거절·리수 바로 넘기기 확인. `.parlor-test-password`는 지금 RisuBard 비번과 달라 맞는 비번 로그인은 미확인.
- 설치 자동화(2026-11-13): Dusk Cellar처럼 리스 폴더에 install.sh/.command/.bat을 넣으면 `리스/Dusk-Parlor/`에 설치(`parlor-setup.cjs`). Chrome은 설치된 것 → 없으면 Chrome for Testing 헤드리스 판 받기(`chrome-get.cjs`). pm2가 있으면 리스(Cellar) 항목은 포트만 7778로, 미러는 별도 pm2 `dusk-parlor`(사용자 요청). pm2가 없으면 start_parlor 실행 파일 + 함께 켜는 실행기(`parlor-start.cjs`).
  - 확인: 맥(가짜 리스+가짜 Cellar, pm2 없이, 시스템 Chrome), Debian ARM 컨테이너(pm2, apt chromium: 설치·재설치·pm2 resurrect). 미확인: 윈도우 전체, Chrome for Testing 받은 판으로 실행(이 맥에서 받은 실행 파일 실행이 권한 검사에 막힘), 실제 RisuBard, GitHub에서 받는 설치(푸시 전).
  - 푸시: mirror 브랜치, 태그 mirror-v0.1.0. 이 맥의 git 토큰엔 workflow 권한이 없어 릴리즈 워크플로는 못 올림(릴리즈는 웹에서 수동).
- Dusk Atelier 설치 돕기(2026-11-13): 리수엔 바깥에서 플러그인 넣는 기능이 없음(설정→플러그인→+ 파일 선택뿐) → 사용자 결정: 처음 접속 때 안내 + .js 파일 창에 '최신판 넣기' 버튼(GitHub releases/latest). RisuBard는 db.plugins(켜짐 포함)가 저장 데이터라 미러 설치 = PC에도 적용. 실제 RisuBard에서 안내→+→버튼→업데이트 확인→안내 사라짐 확인. 시험 39건.
- 사용자 서버(우분투 ARM, pm2 'risubard') 첫 설치: 받은 헤드리스 Chrome이 libatk 등 라이브러리가 없어 못 떠서 7777이 통째로 끊김. 고침: 설치 때 Chrome 실행 확인 + apt 라이브러리 자동 설치(t64 이름), 실패 시 포트 안 옮김. 미러가 Chrome을 못 띄우면 대체 서버(src/fallback.mjs)가 리스로 넘기며 1분마다 재시도. Ubuntu 24.04 ARM 컨테이너에서 확인.
  - 이어서: 라이브러리 설치 중 우분투 needrestart 창이 떠서 curl|bash에선 방향키가 안 먹음 → sudo env로 DEBIAN_FRONTEND·NEEDRESTART_MODE 넘김(needrestart 있는 우분투 컨테이너에서 창 없이 끝남 확인).
- 로그인: 리수는 비밀번호를 /api/crypto로 SHA-256 hex 해시해서 /api/login에 보냄 → 미러도 같게(없으면 직접 계산).
- 느림(사용자 서버, 데이터 많음, 누를 때 ~15초, PC 직접 리수는 빠름, 서버 load 0.29, Chrome 2.6GB): 원인 후보 고침 — 캔버스를 0.4초마다 전부 PNG 인코딩(바뀌지 않아도) → 그린 캔버스만·축소 webp·간격 조절. blob 그림을 누르기 줄과 분리. 상태 페이지 /__parlor/stats 추가. 로컬에선 누르기 처리 23ms. 사용자 서버에서 stats 확인 필요.
- 서버 부담 줄이기(2026-12-29, mirror-nopaint 브랜치):
  - 서버 Chrome이 아무도 안 보는 화면을 계속 그리고 있었음 → html을 투명(opacity:0, adoptedStyleSheets)으로 해서 칠하기를 건너뜀. 그리게 하려면 PARLOR_PAINT=1.
  - 답변이 올 때마다 메시지 전체를 다시 보내던 것 → 빠진 노드와 새 노드를 짝지어 달라진 곳만 보냄(agent.js morph, `more` op는 글자 이어 붙이기).
  - 가짜 채팅(흐림·움직이는 배경, 메시지 60개, 2코어) 측정: 가만히 있을 때 CPU 94%→8%, 답변 중 111%→27%, 300토막 답변 전송량 4714KB→156KB.
  - 무작위 변경 400회 비교 시험 추가. 시험 45건 중 44건 통과(파일 내보내기 이름 시험 1건은 이 변경 전에도 이 환경에서 실패).
  - 미확인: 실제 리스바드·사용자 서버, 실제 폰. 누를 때 15초 문제는 /__parlor/stats의 기다림·처리 값으로 확인 필요.
- 실제 리스 셋 확인(2026-12-29, mirror-nopaint, 맥). 결과표는 GOALS.md. 찾아서 고친 것:
  - 공식 RisuAI 로그인 실패: 맞는 비밀번호에도 `/api/login`이 500(`publicKey`가 없어서) → 이름표를 함께 보냄.
  - 공식 RisuAI 로딩 멈춤: 자동 연결이 서비스 워커를 멈춘 채 둠 → iframe만 연결.
  - Chrome이 스스로 연 `chrome://` 탭이 리스 탭을 밀어내 화면이 멈춤 → 포커스 흉내를 켜고 그 탭은 닫음. 사용자 서버의 15초 지연과 관련 있는지는 **확인 안 함**.
  - 폼 입력칸에서 Enter로 전송 안 됨, 여러 줄 칸에서 Enter로 줄바꿈 안 됨.
  - 공식 RisuAI 그림(`/sw/img/…`)이 깨짐.
  - 공식 RisuAI는 답변 하나에 2~4MB를 보냄(메시지 상자를 매번 새로 만들어서) → 약 50KB, 압축하면 약 7KB.
  - **플러그인 창 위에 뜬 확인 창을 누르면 뒤의 창이 눌림**: 그리기를 끈 뒤 생긴 문제. 겹친 자리를 누를 때만 잠깐 그림. PocketRisu 확인 창은 뜰 때 body를 pointer-events:none으로 바꿔서 `elementsFromPoint`로는 창을 못 찾음.
- 리스 직접 열기와 비교(2026-12-29, 내려받기 20Mbps·지연 60ms로 흉내, 데이터가 거의 없는 시험용 설치, 짧은 채팅):
  | | 직접 열기 | 미러 |
  |---|---|---|
  | 메시지 하나(두 번째부터) RisuAI | 받기 17KB + 올리기 98KB | 7KB + 1KB |
  | 메시지 하나 PocketRisu | 17KB + 53KB | 4KB + 1KB |
  | 메시지 하나 RisuBard | 22KB + 311KB | 10KB + 1KB |
  | 다시 열기 RisuAI | 0.63초 | 0.07~0.27초 |
  | 다시 열기 PocketRisu | 0.56초 | 0.24~0.27초 |
  | 다시 열기 RisuBard | 0.31초 | 0.15~0.38초 |
  - 직접 열기의 올리기에는 프롬프트와 저장, 요청 기록이 들어 있어서 채팅이 길수록 커짐. 긴 채팅으로는 안 재 봄.
  - 처음 열 때 직접 열기는 코드만 약 1.8MB(PocketRisu)~4.8MB(RisuBard, RisuAI)를 받음. 미러는 그림을 빼면 50~220KB.
  - RisuBard의 '보조 모델' 시도(열쇠 없어 실패)도 직접 열기 값에 들어 있음.
  - 폰의 CPU·메모리·배터리는 **안 재 봄**.
- 그림 줄이기: 리스 허브 그림 14장으로 재서 정함. PNG 956KB → 155KB(0.92), 확대해 봐도 차이 안 보임. JPEG는 다시 줄여도 이득이 적어 200KB 아래는 그대로. RisuBard 첫 화면에서 그림 17장 39.5MB → 2.8MB.
  - 남은 것: 작은 아바타에도 큰 그림을 보냄. 보이는 크기에 맞추면 더 줄일 수 있음. `data:` 주소로 박힌 그림은 안 줄임.
- 압축한 스트림이 Safari 엔진에서 바로 도착하는지: 맥 WKWebView로 확인(늦어진 시간 최대 6ms). iPhone·iPad 실기는 미확인.
- 폰이 끊겨도 이어지는지(2026-12-29, 세 리스 모두 같은 결과, 가짜 모델):
  - 답변 도중 폰 브라우저를 완전히 끔(연결 0개) → 서버에서 답변이 끝까지 이어짐(484자 → 3662자). 쓰다 만 글도 서버 입력칸에 남음.
  - 답변이 끝나고 약 1초 뒤 서버 Chrome을 강제로 꺼도 저장돼 있음.
  - **답변 도중 서버 Chrome이 죽으면 그 턴이 통째로 사라짐(보낸 말까지)**. 그 전 대화는 남음. 리스가 답변이 끝나야 저장하는 것으로 보임. 고칠 방법: 폰에서 보낸 말을 미러가 따로 적어 두었다가 다시 켜질 때 돌려주기.
- 우리 화면을 만들 때 알아 둘 것(플러그인 API v3, 세 리스 최신판):
  - **새 입력창 실험(2026-12-29, 세 리스 모두 됨)**: 폰에서 기존 입력창을 숨기고 우리 입력창의 글을 기존 칸에 넣은 뒤 기존 보내기 단추를 `click()` → 실제 대화에 들어가고 답변도 옴. 서버 코드는 안 고침. 기존 것은 `visibility:hidden`으로 숨겼음(자리는 비어 보임, `display:none`은 안 해 봄).
  - 우리 입력창을 body 안에 넣었더니 화면이 갱신될 때 지워짐 → 미러 바깥에 둬야 함.
  - 데이터 읽기: 서버 리스 화면에서 `globalThis.__pluginApis__.getDatabase()`로 캐릭터·대화·메시지를 바로 읽음(세 리스 모두, 플러그인·권한 없이, 메시지 20개쯤에서 0.1~0.5ms). 리스 안쪽 기능이라 판이 바뀌면 없어질 수 있음. 큰 데이터에서는 안 재 봄. 읽기만 하고 쓰지 말 것.
  - RisuBard는 대화를 열기 전엔 내용이 비어 있음(`_placeholder`) → 연 뒤에 읽어야 함.
  - 세 리스에 다 있는 이름표: `[data-char-id]`(캐릭터), `.default-chat-screen`, `[data-chat-index]`, `.risu-chat`, `.chattext`, `.button-icon-send`, `.button-icon-edit`, `textarea`. `.button-icon-reroll`은 RisuBard에서, `.button-icon-remove`는 PocketRisu·RisuBard에서 화면에 안 나왔음(다른 메뉴 안에 있는지 확인 필요).
  - 앱 자동 연결에 Tailscale 같은 시스템은 안 씀(2026-12-29 사용자 결정).
  - 헤드리스 Chrome 둘을 WebRTC로 직접 이어 보려 했으나 맥에서 실패(보내기만 되고 하나도 못 받음, 맥의 권한 창이나 방화벽 때문으로 보이나 확인 안 함). 우분투에서는 안 해 봄.
  - 됨: 플러그인에서 지금 캐릭터·대화 읽기(`getCharacterFromIndex`, `getChatFromIndex`) — 세 리스에서 실제로 읽힘.
  - 막힘: `sendChat`은 모델이 플러그인 모델이면 세 리스 모두 "Sending chat with plugin-based model is currently blocked"로 거절. 우리 화면에서 보내려면 리스 입력창에 넣고 보내기를 눌러야 함.
  - PocketRisu는 데이터 쓰기에 `dbWrite` 권한이 필요하고, 권한을 새로 받은 그 한 번은 쓰기를 거절함.
  - 채팅 DOM에는 세 리스 모두 `data-chat-index`가 있음.
- 다음(다음 대화): iOS 셸(`ios/`)이 미러 주소를 열도록 연결(Xcode·iPad 시뮬레이터 준비됨).

### 새 화면 견본 (2026-12-29)
- 파일은 `HandOff/mockups/`예요. 외부 패키지 없이 HTML·CSS·JS만 쓰고, `index.html`을 브라우저로 바로 열면 돼요. `#ai-text`, `#pocket-msgr`, `#bard-text`처럼 주소 끝으로 바로 열 수 있어요.
- 캐릭터 그림과 오로라 하늘은 코드로 직접 그렸어요. 리스의 코드나 그림은 가져오지 않았어요. 답변도 지어낸 예시예요.
- 세 리스의 폰 화면은 배치가 거의 같아요. 왼쪽 위 단추로 옆 막대(왼쪽에 캐릭터 줄, 오른쪽에 `챗 | 캐릭터`)를 열고, 메시지마다 고치기·이전/다음 답변·다시 단추가 있어요. 다른 점은 이래요.
  | | RisuAI 2026.12.242 | PocketRisu 1.20.1 | RisuBard 1.2.5 |
  |---|---|---|---|
  | 메시지 단추 | 이름 줄 오른쪽(오로라 테마) | 글 아래, 왼쪽에 모델 이름 | 글 아래, 턴 번호 |
  | 입력칸 메뉴 | 오른쪽 | 왼쪽 | 왼쪽 |
  | 고유 기능 | 오로라 테마, 캐릭터 그림과 함께 보기 | 채팅마다 묶는 설정, 캐릭터 관리 | 저장 칸, BardWiki, 저장소 |
- 견본에 넣지 않은 기능: RisuAI의 쉬운 패널·자동 모드, 입력 번역, 스크린샷, 파일 첨부, 자동 추천, 모듈, 로어북, 설정 화면.
- 390·360px, 1440px 두 폰 나란히, 동작 줄이기에서 눌러 봤어요(맥의 헤드리스 Chrome). **실제 폰에서는 아직 안 봤어요.** 360px에서 RisuBard 저장 줄의 단추 폭은 36px로 기준(44px)보다 좁아요.

## 다음 할 일 (순서대로)
1. 맥에서 `ios/` 첫 빌드 → 컴파일 오류 수정
2. JSContext 안에서 코어 번들 실행 (Swift 쪽 `__risu` 주입, AbortController 폴리필)
3. 네이티브 토크나이저, Lua 엔진 연결
4. 네이티브 채팅 화면 + 메시지용 작은 웹뷰

## 미확인
- 실제 iOS 기기·JavaScriptCore에서의 실행
- 프리셋(프롬프트 템플릿) 배치의 대조
- 응답 수신 후 후처리 단계 (가짜 응답 형식이라 오류)
