# Dusk Parlor Browser

- 작업을 시작할 때 `HandOff/NEXT.md`를 먼저 읽고, 목표는 `HandOff/GOALS.md`를 따른다.
- 작업을 마치면 `HandOff/NEXT.md`(할 일)와 `HandOff/STATE.md`(알게 된 것)를 고친다.
- 문서·주석·커밋 메시지는 쉬운 한국어로 쓴다.
- `main`에는 사용자가 시킬 때만 합치거나 푸시한다.
- `server/`를 고치면 `cd server && npm test`로 확인한다.
- 서버는 맥·리눅스·윈도우에서, 디스플레이는 맥·리눅스·윈도우·iOS·안드로이드에서 돌아야 한다. 한 환경에서만 되는 코드를 넣지 않는다.
- `server/`에는 외부 패키지를 넣지 않는다(Node 22 이상 + Chrome만).
