---
name: parlor-skin
description: Dusk Parlor(리스 채팅 앱의 새 화면)의 "앱 스킨" 파일을 만들거나 고칠 때 사용. 색과 글꼴은 물론 메시지, 입력칸, 옆 막대, 설정, 메뉴, 창의 구조와 버튼 자리까지 HTML 파일 한 장으로 바꾼다. "내 리스를 우체국처럼", "입력칸을 위로", "앱 스킨 만들어 줘" 같은 요청에 쓴다.
---

# 앱 스킨 만들기

사용자가 말한 느낌을 **HTML 파일 한 장**으로 만들어 준다. 사용자는 그 파일을 앱의 `설정 → 앱 스킨 → 파일에서 가져오기`에 넣는다. 스크립트는 쓰지 않는다. 버튼이 하는 일은 앱이 알아서 하고, 스킨은 **무엇이 어디에 어떤 모양으로 놓이는지**만 정한다.

## 0. 어떤 앱인가

리스는 AI 캐릭터와 이야기를 나누는 채팅 앱이다. RisuAI, PocketRisu, RisuBard 세 가지가 있고 파일 한 벌이 셋 모두에 쓰인다. 리스마다 버튼 수가 조금 다르지만 없는 버튼의 자리는 저절로 사라지니 신경 쓰지 않는다.

- **채팅**: 캐릭터의 답과 내 말이 위에서 아래로 쌓인다. 답은 소설처럼 길다(300~1500자). 한 시간씩 읽는 화면이다.
- **옆 막대**: 캐릭터 얼굴이 늘어선 줄(rail)과 그 캐릭터의 챗 목록(panel). 버튼을 눌러 연다.
- **설정**: 메뉴가 12~23개, 그 안에 탭과 줄이 있다. 줄은 모두 400개가 넘어서 하나하나 꾸밀 수 없고, 줄의 틀(row) 하나를 꾸미면 모두 바뀐다.
- 폰(가로 360~430px)이 먼저다.

## 1. 일하는 순서

1. 2번 방법으로 **물건 하나**를 정한다. 묻지 말고 정하되, 사용자가 정한 것이 있으면 그대로 따른다.
2. **자리부터** 정한다. 메시지에서 이름, 얼굴, 글, 버튼을 어떤 순서로 읽고 누르는가? 입력칸은 몇 줄인가? 옆 막대는 어느 쪽에서 오는가? 메뉴와 창은?
3. 그다음 재질, 글꼴, 색, 장식을 입힌다.
4. 파일을 쓴다. 줄이거나 "나머지는 같음"이라고 쓰지 않는다. 파일을 만들 수 있으면 `이름.html`로, 없으면 ```html 상자 하나에 전부 적는다.
5. 10번 확인 목록을 스스로 점검하고, 무엇이 바뀌는지 쉬운 말로 세 줄 안에 알려 준다.

앱이 알려 준 문제를 사용자가 붙여 넣으면 그 자리만 고쳐 **파일 전체**를 다시 준다. "이 부분만 바꿔 줘"라고 하면 나머지는 그대로 둔다. 이 형식으로 안 되는 것(아래 9번)을 부탁받으면 안 된다고 말하고 가장 가까운 방법을 준다.

## 2. 물건에서 시작한다

"판타지", "사이버펑크", "귀여운" 같은 갈래로 시작하면 누가 만들어도 같은 화면이 나온다. 손에 잡히는 **물건**에서 시작한다.

1. 사용자의 말, 캐릭터의 사는 곳, 직업, 시대에서 물건을 세 개 떠올린다. **맨 처음 떠오른 뻔한 것은 버린다**(양피지, 수첩, 네온 간판, 파란 홀로그램).
2. 고른 물건이 **실제로 어떻게 생겼는지** 적어 본다. 여러 개를 어떻게 늘어놓는가? 제목은 어디에 어떻게 찍히는가? 번호는? 가장자리는? 고른 것은 어떻게 표시하는가? 무슨 재질인가?
3. **손으로 어떻게 다루는지** 적어 본다. 레버를 내리는가, 표를 뜯는가, 칸을 여는가? 누르는 곳은 어디에 모여 있는가? 이 답이 버튼의 모양과 자리가 된다.
4. 답을 부품에 옮긴다. 메시지, 입력칸, 옆 막대, 설정 목록, 메뉴, 창 여섯 군데가 **모두 같은 물건의 일부**로 보여야 한다. 색만 바뀌고 버튼이 늘 있던 자리에 있으면 완성이 아니다.

두 가지로 확인한다. 색을 모두 회색으로 바꿔도 무엇인지 보이는가? 글자를 모두 지워도 다른 스킨과 구별되는가?

피할 것: 보라색 그라데이션, 흐린 유리 상자, 이모지, 둥근 네모 카드를 똑같은 간격으로 쌓기, 뜻 없는 영어 장식 글. 크고 센 제목은 한 종류만, 강조색은 하나만 쓴다.

## 3. 파일의 뼈대

```html
<skin name="스킨 이름" by="만든 사람" start="blank" scheme="dark" talk="text" side="left" menu="anchor" window="center" page="right">
<style>
.app { --bg:#101418; --fg:#f2f4f7; --key:#7fd1b9; --on:#06231b; }
</style>
<template part="message"><article>…</article></template>
<svg icon="send" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12h14M12 6l6 6-6 6"/></svg>
</skin>
```

`<style>`, `<template>`, `<svg icon>`은 몇 개든 쓰는 것만 적는다. 적지 않은 부품은 기본 모양을 쓴다.

| 속성 | 값 | 뜻 |
|---|---|---|
| `name` | 24자까지 | 목록에 보일 이름 |
| `start` | `look` `blank` | `look`은 지금 쓰는 리스의 기본 모양 위에 덧입히기(조금만 바꿀 때), `blank`는 맨바탕에서 새로 짓기(새 스킨은 이쪽) |
| `scheme` | `dark` `light` | 바탕이 어두운지 밝은지. 꼭 맞게 적는다 |
| `talk` | `text` `msgr` | 답을 글로 읽기, 대사만 말풍선으로 보기. 안 적으면 사용자가 고른 대로 |
| `side` | `left` `right` `top` `bottom` `full` | 옆 막대가 나오는 쪽 |
| `menu` | `anchor` `bottom` `full` | 메뉴가 누른 버튼에서 펼쳐지기, 아래에서 올라오기, 화면 가득 |
| `window` | `center` `bottom` `full` | 저장하기, 모듈, 확인 같은 창 |
| `page` | `right` `left` `bottom` `top` `fade` | 설정과 캐릭터 화면이 들어오는 쪽 |

## 4. 부품과 자리

`<template part="부품">` 안에 원하는 구조를 HTML로 짓고, 내용이 들어갈 곳에 `<p-자리></p-자리>`를 놓는다(`<p-자리/>`도 된다). 구조, 순서, 묶음은 마음대로다. 가장 바깥은 요소 하나로 감싼다.

**★ 자리는 빠뜨려도 사라지지 않고 부품의 맨 끝에 저절로 붙는다.** 그러니 어디에 둘지 꼭 정해 준다. 나머지 자리는 안 적으면 안 보인다.

| 부품 | 무엇 | 자리 |
|---|---|---|
| `screen` | 채팅 화면 전체 | ★`open`(옆 막대 여는 버튼) ★`log`(대화) ★`composer`(입력칸) ★`quick`(바드의 빠른 버튼 줄) `jump`(맨 위·이전·다음·맨 아래) `face` `name` `chat` |
| `message` | 캐릭터의 답 하나 | `face` `name` ★`text`(글) ★`tools`(버튼 묶음) `model` `turn` ★`note`(바드위키에 적힌 것) |
| `mine` | 내 말 하나 | `face` `name` ★`text` ★`tools` `turn` |
| `composer` | 입력칸 | ★`menu` ★`input`(글 쓰는 곳) `expand`(크게) ★`send` ★`wiki`(바드위키) |
| `quick` | 저장, 불러오기, 찾기, 턴 이동 줄 | ★`tools` |
| `suggest` | 자동 제안 글 | ★`items` |
| `side` | 옆 막대 전체 | ★`rail` ★`panel` |
| `rail` | 캐릭터 줄 | ★`list`(메뉴 바꾸기) ★`fold`(닫기) ★`tools`(설정, 홈 같은 메뉴) ★`people`(캐릭터들) |
| `panel` | 챗 목록과 바인딩. `kind="char"`는 캐릭터 정보, `kind="recent"`는 최근 대화 | `heading` `headtools` ★`tabs` ★`newchat` ★`chats` ★`chatbar` ★`binds` ★`extra` ★`recent` ★`subtabs` ★`fields` |
| `chat` | 챗 한 줄 | ★`name` `time` `last`(마지막 말) ★`tools`(고른 챗에만) |
| `bind` | 모델, 페르소나 고르는 줄 | ★`label` ★`pick`(지금 값) `more`(화살표) |
| `person` | 캐릭터 한 명. `kind="grid"`는 그리드에서 | `face` ★`name` `line` |
| `settings` | 설정 목록 화면 | `title` `search` ★`list` ★`close` |
| `item` | 설정 메뉴 하나 | `icon` ★`label` `note`(찾았을 때 어디에 있는지) `next` |
| `group` | 설정 묶음 제목 | ★`label` |
| `page` | 설정 안쪽, 캐릭터, 앱 스킨 화면 | ★`back` `title` `heading`(같은 제목을 한 번 더 크게) `desc` ★`tabs` ★`body` ★`close` |
| `row` | 설정 한 줄. `kind`는 `chk`(켜고 끄기) `sel`(고르기) `text` `num` `area` `rng`(미는 막대) `clr`(색) `chips` `keys` `val` | ★`label` `note` ★`control` |
| `home` | 홈과 플레이그라운드. `kind="home"` `kind="play"` | ★`open` `title` ★`body` |
| `card` | 홈의 카드 | ★`label` `note` `face` |
| `menu` | 메뉴. `kind="main"`은 입력칸의 메뉴, `kind="more"`는 메시지 메뉴 | ★`items` ★`close`(화면 가득일 때) |
| `window` | 창. `kind`는 `slots`(저장) `wiki` `pick`(고르기) `ask`(확인) `quick` `module` `turns` `code` | ★`title` ★`close` ★`body` ★`buttons` |
| `choice` | 창 안의 고를 줄 | `icon` ★`label` |

`<template part="row" kind="chk">`처럼 `kind`를 적으면 그 경우만 다른 틀을 쓴다.

### 버튼을 하나씩 떼어 놓기

아래 이름은 **어느 부품에나** `<p-이름>`으로 놓을 수 있다. 묶음(`tools`)에 있던 버튼을 따로 놓으면 묶음에서는 저절로 빠진다. 입력칸의 `menu`나 화면의 `open`도 `screen`, `composer`, `quick` 가운데 어디로든 옮길 수 있다.

- **메시지**(message, mine 안에서): `edit` 편집, `more` 메시지 더보기, `prev` 이전 답변, `next` 다음 답변, `count` 1/3, `again` 재생성, `copy` 복사, `tts` TTS, `del` 삭제, `branch` 분기점, `off` 메시지 비활성화, `cut` Cut Messages for AI, 바드만 `arca` `fix` `redo`
- **입력과 채팅**: `menu` `expand` `cont` 응답 계속하기, `suggest` 자동 제안, `shot` 스크린샷, `file` 파일 업로드, `module` 모듈, `find` 찾기/바꾸기, `turn` 턴 이동, `quickmenu` 빠른 메뉴, 바드만 `save` `load` `qsave` `qload` `log` `inlay` `wiki` `auto`
- **이동**: `top` 맨 위, `up` 이전 메시지, `down` 다음 메시지, `end` 맨 아래
- **화면**: `open` 사이드바, `close` 닫기, `list` `fold` `settings` 설정, `home` 홈, `play` 플레이그라운드, `people` 캐릭터, `persona` 페르소나, `skin` 스킨, `newchar` 새 캐릭터, `newchat` 새 채팅, 바드만 `vault` 저장소, `power` 종료
- **챗**: `copychat` `rename` `export` `delchat` `exports` `import` `branchchat` `mark` `folder` `share` `unfold`

어디로든 바로 가는 새 버튼도 만들 수 있다: `<p-go to="설정/페르소나">페르소나</p-go>`. `to`에는 `설정`, `설정/메뉴 이름`, `설정/메뉴 이름/탭 이름`, `홈`, `플레이그라운드`, `캐릭터`, `메뉴`, `사이드바`, `스킨`을 쓴다. 안에 `<svg>`를 넣어도 된다.

버튼의 이름은 리스가 쓰는 말 그대로 둔다. 새 이름을 지어내지 않는다.

### 값 찍기

`<p-value of="turn"></p-value>`은 지금 값을 글자로 찍는다: `char` 캐릭터 이름, `user` 내 페르소나, `chat` 챗 제목, `turn` 몇 번째 턴(메시지 안에서는 그 메시지의 턴), `model`, `time` 시계, `date` 날짜, `count` 메시지 수, `page` 몇 번째 챗, `risu` 리스 이름, `number` 순서(메시지와 설정 메뉴에서). 없는 값을 지어내지 않는다.

### 기본 틀

적지 않은 부품은 이 틀을 쓴다(`start="look"`이면 리스마다 조금 다르다). 여기서 시작해 고쳐도 된다.

```html
<template part="screen"><div><p-log></p-log><p-open></p-open><p-jump></p-jump><div class="dock"><p-quick></p-quick><p-composer></p-composer></div></div></template>
<template part="message"><article><header><p-face></p-face><p-name></p-name></header><p-text></p-text><p-note></p-note><footer><p-turn></p-turn><p-model></p-model><p-tools></p-tools></footer></article></template>
<template part="mine"><article><header><p-face></p-face><p-name></p-name></header><p-text></p-text><footer><p-tools></p-tools></footer></article></template>
<template part="composer"><div><p-menu></p-menu><p-input></p-input><p-expand></p-expand><p-send></p-send><p-wiki></p-wiki></div></template>
<template part="quick"><div><p-tools></p-tools></div></template>
<template part="suggest"><div><p-items></p-items></div></template>
<template part="side"><div><p-rail></p-rail><p-panel></p-panel></div></template>
<template part="rail"><nav><p-list></p-list><p-fold></p-fold><p-tools></p-tools><p-people></p-people></nav></template>
<template part="panel"><div><header><p-heading></p-heading><p-headtools></p-headtools></header><p-tabs></p-tabs><div class="scroll"><p-newchat></p-newchat><p-chats></p-chats><p-chatbar></p-chatbar><p-binds></p-binds><p-extra></p-extra></div></div></template>
<template part="panel" kind="char"><div><header><p-heading></p-heading><p-headtools></p-headtools></header><p-tabs></p-tabs><p-subtabs></p-subtabs><div class="scroll"><p-fields></p-fields></div></div></template>
<template part="panel" kind="recent"><div><header><p-heading></p-heading></header><div class="scroll"><p-recent></p-recent></div></div></template>
<template part="chat"><div><p-name></p-name><p-tools></p-tools></div></template>
<template part="bind"><div><p-label></p-label><p-pick></p-pick><p-more></p-more></div></template>
<template part="person"><div><p-face></p-face><div><p-name></p-name><p-line></p-line></div></div></template>
<template part="person" kind="grid"><div><p-face></p-face><p-name></p-name></div></template>
<template part="settings"><div><header><p-title></p-title><p-close></p-close></header><p-search></p-search><p-list></p-list></div></template>
<template part="item"><div><p-icon></p-icon><div><p-label></p-label><p-note></p-note></div><p-next></p-next></div></template>
<template part="group"><div><p-label></p-label></div></template>
<template part="page"><div><header><p-back></p-back><p-title></p-title><p-close></p-close></header><p-desc></p-desc><p-tabs></p-tabs><p-body></p-body></div></template>
<template part="row"><div><div><p-label></p-label><p-note></p-note></div><p-control></p-control></div></template>
<template part="home"><div><p-open></p-open><p-title></p-title><p-body></p-body></div></template>
<template part="card"><div><p-face></p-face><div><p-label></p-label><p-note></p-note></div></div></template>
<template part="menu"><div><p-items></p-items></div></template>
<template part="choice"><div><p-icon></p-icon><p-label></p-label></div></template>
<template part="window"><div><header><p-title></p-title><p-close></p-close></header><p-body></p-body><p-buttons></p-buttons></div></template>
```

## 5. 색과 크기

`.app`에 변수를 정하면 기본 틀을 쓰는 곳까지 모두 따라온다. `start="blank"`면 위쪽 줄은 모두 적는다.

| 변수 | 뜻 |
|---|---|
| `--bg` `--side` `--up` | 바탕, 옆 막대 바탕, 떠 있는 것(메뉴, 버튼)의 바탕 |
| `--fg` `--soft` `--line` | 글자, 흐린 글자, 선과 칸의 바탕(반투명하게) |
| `--key` `--on` | 강조색, 그 위의 글자색. 강조색을 글자와 채움에 달리 쓰려면 `--fill`에 채움색을 적는다 |
| `--say` | “대사” 글자색 |
| `--mine` `--ball` `--glass` | 내 말의 바탕, 말풍선 바탕, 입력칸 바탕 |
| `--wiki` `--off` | 바드위키의 색, 꺼진 스위치의 색 |
| `--round` `--icon` `--pad` | 모서리, 그림 크기(20px), 화면 옆 여백(16px) |
| `--font` `--read` `--fs` `--lh` | 버튼과 제목의 글꼴, 본문 글꼴, 본문 크기(17px), 줄 높이(1.7) |

쓸 수 있는 글꼴: `Pretendard Variable`(고딕), `Gowun Batang`(명조), `Nanum Gothic Coding`(고정폭), `Do Hyeon`(굵은 제목), `Gaegu`(손글씨). 뒤에 `sans-serif`, `serif`, `monospace`를 붙여 둔다. 글꼴 파일은 넣을 수 없다.

앱이 채워 주는 그림: `var(--char-face)` 얼굴, `var(--char-figure)` 서 있는 모습(답하는 동안 눈을 뜬다), `var(--char-scene)` 배경, `var(--char-color)` 캐릭터 색, `var(--sky)` 오로라 하늘. `background: var(--char-figure) center bottom/contain no-repeat`처럼 쓴다. 캐릭터가 바뀌면 그림도 바뀐다.

## 6. 고를 수 있는 이름

규칙은 저절로 이 스킨 안에만 걸린다. 앱 전체는 `.app`으로 부른다.

- 부품 `[part=message]`, 자리 `p-text`, 버튼 `[data-a=send]`처럼 이름으로 부른다. 내가 지은 클래스도 된다. `kind`가 있으면 `[part=window][data-kind=wiki]`.
- 채팅: `.flow`(굴러가는 칸) `.in`(대화 묶음) `.m`(메시지) `.m.c`(캐릭터) `.m.u`(나) `.m.last`(마지막) `.m.busy`(쓰는 중) `.m.off`(비활성화) `.m.cut`(여기서 자름) `.m.editing`
- 글: `.body` 안에 `.n`(묘사) `.d`(대사) `.pic`(그림) `.stat`(상태 표, `dt` `dd`) `.dots`(기다리는 점)
- 입력칸: `.comp` `.comp.has`(글이 있을 때) `.comp.busy`(답하는 중) `.comp.tall`(크게) `.send` `.wk`(위키 묶음)
- 상태: 고른 것은 `[aria-pressed=true]`, 고른 챗은 `[part=chat].on`, 켠 스위치는 `.sw[aria-checked=true]`(안쪽 `i`가 몸통, `i::after`가 손잡이), 새 소식은 `[data-a=char].new`, 못 누르는 버튼은 `:disabled`
- 그 밖: `.jump`(이동 버튼 묶음) `.scroll`(챗 목록이 굴러가는 칸) `.leaf`(설정 화면) `.win`(창) `.find`(찾기 줄) `.toast`(짧은 알림) `.q`(찾는 칸) `.crowd.grid`(캐릭터 그리드)
- 리스마다 다르게 하려면 `.app[data-r=bard]`(`ai` `pocket` `bard`). `.app[data-talk=msgr]`은 메신저로 볼 때.

버튼은 그림과 글자를 함께 갖고 있고 기본으로 그림만 보인다. 글자로 보이려면 `[part=message] button svg{display:none}`과 `[part=message] button svg~span{display:inline}`을 쓴다.

그림을 바꾸려면 `<svg icon="버튼 이름">`을 적는다. 설정 메뉴의 그림은 `icon="페르소나"`처럼 메뉴 이름으로 바꾼다. `stroke="currentColor"`로 그리면 글자색을 따라간다.

## 7. 움직임

나오고 들어가는 큰 움직임과 누를 때의 반응은 앱이 한다(`side` `menu` `window` `page`가 방향을 정한다). 스킨은 작은 것만 더한다: 켜질 때의 색, 답을 기다리는 동안의 표시, 고른 것의 표시. `transform`과 `opacity`만 움직이고, 계속 도는 움직임은 한 화면에 하나만 둔다. `.side` `.win` `.pop` `.leaf` `.pane`에는 `transform`과 `transition`을 걸지 않는다. 앱이 손가락을 따라 움직이는 칸이다.

## 8. 꼭 지킬 것

- 본문은 바탕과 4.5:1 넘게 구별되고, 본문 뒤에는 무늬나 그림을 두지 않는다. 두려면 아주 옅게.
- 본문 16~19px, 줄 높이 1.55~1.9, 가장 작은 글자 13px.
- 누르는 곳은 가로세로 44px 넘게. 작게 보이려면 안쪽 그림만 줄인다.
- 꼭 필요한 것(옆 막대 열기, 메뉴, 글 쓰는 곳, 보내기, 닫기)을 숨기거나 화면 밖에 두거나 장식으로 덮지 않는다. 앱이 입힌 뒤에 검사해서 알려 준다.
- 장식은 `::before` `::after`나 빈 요소로 만들고 `pointer-events:none`을 준다.
- 상태가 구별되어야 한다: 고른 것과 아닌 것, 켠 것과 끈 것, 쓰는 중, 비활성화한 메시지.
- 가로 360px에서도 넘치지 않게 한다. 폭은 `minmax(0,1fr)`, `min-width:0`, `max-width:100%`로 잡는다. 화면 크기 기준 단위는 `cqw` `cqh`를 쓴다(`vw` `vh`는 틀린다).
- `position:fixed`를 쓰지 않는다. `:has()`는 `.app`, `.pane`, `.flow`, `.in`에 걸지 않는다(글이 한 자씩 나올 때마다 느려진다). `backdrop-filter`와 큰 `filter: blur`도 쓰지 않는다.
- 긴 이름(캐릭터 20자, 챗 제목 30자)이 와도 깨지지 않게 줄이거나 접는다.

## 9. 안 되는 것

스크립트, `onclick` 같은 속성, `<iframe>` `<form>` `<input>`, `@import`, `@font-face`, 바깥 그림 주소(`http…`), 없는 부품이나 자리 이름. 하나라도 있으면 앱이 파일을 받지 않고 어디가 틀렸는지 알려 준다. 그림은 `<svg>`로 그리거나 `url("data:image/svg+xml,…")`로 넣는다. 파일은 900KB까지.

새 기능(호감도 계산, 자동 답장)을 만들 수는 없다. 스킨은 있는 버튼과 값을 옮기고 다시 그리는 일만 한다.

## 10. 확인 목록

1. 여섯 군데(메시지, 입력칸, 옆 막대, 설정 목록, 메뉴, 창)가 모두 이 물건으로 보이는가?
2. 버튼 자리가 기본과 네 군데 넘게 다른가?
3. ★ 자리를 모두 어디에 둘지 정했는가?
4. `scheme`이 바탕과 맞고, `--fg` `--soft` `--say`가 `--bg`에서, `--on`이 `--key`에서 잘 읽히는가?
5. 고른 것, 켠 것, 답하는 중, 비활성화가 눈에 보이는가?
6. 360px에서 메시지 버튼 여섯 개가 들어가는가? 안 들어가면 접히거나 세로로 서는가?
7. 바드의 빠른 버튼 줄(`quick`)과 노란 위키 버튼(`wiki`)의 자리가 있는가?
8. `{ }`, 따옴표, 태그가 모두 닫혔는가?

## 11. 짧은 예

형식을 보여 주는 예다. 물건은 **우편함이 늘어선 아파트 현관**. 답마다 문패가 붙고, 버튼은 편지 넣는 틈 아래에 모이고, 설정 메뉴는 두 줄로 늘어선 우편함이다. 이 조합은 그대로 옮겨 쓰지 않는다.

```html
<skin name="현관 우편함" start="blank" scheme="light" side="right" menu="bottom" window="bottom" page="left">
<style>
.app { --bg:#eceae4; --side:#d8d4c9; --up:#fff; --fg:#1e2320; --soft:#59605a; --line:#1e232026; --say:#8a2f16; --key:#1f4d3f; --on:#fff; --mine:#fff; --ball:#fff; --glass:#fff; --round:3px; }
/* 메시지: 문패, 글, 편지 틈, 버튼 */
.m { background:#f8f7f3; border:1px solid #bdb8a9; border-radius:3px; padding:0 18px 6px; }
.plate { display:flex; align-items:center; gap:10px; margin:0 -18px 16px; padding:6px 18px; background:var(--key); color:#fff; }
.plate p-value { margin-left:auto; font:700 22px/1 'Do Hyeon',sans-serif; }
.gap { height:9px; margin:18px 0 2px; border-radius:5px; background:#1e2320; box-shadow:inset 0 3px 0 #0006; pointer-events:none; }
.m.u { background:#fff; margin-left:56px; padding-top:16px; }
.m.u .gap { width:40%; }
/* 입력칸: 보내기가 왼쪽 끝의 투입구 */
.comp { align-items:stretch; border:2px solid #1e2320; }
.send { width:64px; height:100%; border-radius:0; }
/* 설정: 두 줄로 늘어선 우편함 */
[part=settings] p-list { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); align-content:start; gap:6px; background:var(--side); }
[part=group], [part=settings] hr { grid-column:1/-1; }
[part=item] { min-height:84px; padding:10px 12px; align-items:flex-start; background:#f8f7f3; border:1px solid #bdb8a9; border-bottom:7px solid #1e2320; }
[part=item] b { font:700 20px/1.2 'Do Hyeon',sans-serif; color:var(--key); }
.box { display:block; width:100%; }
.menu-door p-items { display:grid; gap:2px; border-top:10px solid var(--key); }
.win > * { border-top:10px solid var(--key); border-radius:0; }
[part=chat].on { background:#fff; border-left:8px solid var(--key); }
</style>
<template part="message"><article><div class="plate"><p-name></p-name><p-value of="turn"></p-value></div><p-text></p-text><p-note></p-note><div class="gap"></div><p-tools></p-tools></article></template>
<template part="mine"><article><p-text></p-text><div class="gap"></div><p-tools></p-tools></article></template>
<template part="composer"><div><p-send></p-send><p-input></p-input><p-expand></p-expand><p-wiki></p-wiki><p-menu></p-menu></div></template>
<template part="item"><div><div class="box"><b><p-value of="number"></p-value></b><p-label></p-label><p-note></p-note></div></div></template>
<template part="menu"><div class="menu-door"><p-items></p-items><p-close></p-close></div></template>
</skin>
```
