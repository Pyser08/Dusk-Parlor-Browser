# UI 파일 만들기 (실제 앱용)

파일 하나를 `설정 → 오른쪽 위 UI 단추 → 파일 넣기`로 넣으면 화면이 바뀌어요. 바로 입혀 보고, 아래에 뜨는 막대에서 `이대로 쓰기`나 `되돌리기`를 골라요. 정하지 않고 앱을 다시 켜면 쓰던 UI로 돌아가요. 여러 개 넣어 두고 골라 쓸 수 있고, 이름이 같은 파일을 다시 넣으면 새것으로 바뀌어요.

파일은 **Dusk UI 위에 덧입혀져요.** 세 리스 모두에 먹지만 RisuBard는 화면 짜임이 달라요(아래 'RisuBard에서는').
`docs/parlor-skin/SKILL.md`와 `HandOff/mockups/skins/`는 **견본 엔진용**이라 이 문서와 부품 이름이 달라요. 그 파일은 실제 앱에 넣어도 맞지 않아요.

## 파일 모양 (3MB까지)
| 종류 | 내용 |
|---|---|
| `.css` | 그대로 입혀요. 첫머리에 `/* @name 이름 */`을 쓰면 이름이 돼요 |
| `.json` | `{ "name": "이름", "vars": { "--key": "#ffb454" }, "css": "…" }` |
| `.html` | `<title>`이 이름, `<style>` 안의 것만 써요. 스크립트는 버려요 |

`@import`와 바깥 주소 그림은 지워요. 그림과 글꼴은 `data:`로 파일 안에 넣어요.

## 어떻게 되어 있나
리스 화면을 새로 만들지 않고, 리스의 요소에 **이름표**(`part`, `data-s`)를 붙인 뒤 `client/view.css`로 모양을 입혀요. 그래서 리스의 단추는 하나도 빠지지 않아요. 스킨은 그 뒤에 덧입혀져요. CSS로 되는 것(크기, 자리, 순서, 숨기기, 모양)은 모두 바꿀 수 있고, 요소를 다른 부모로 옮기는 것은 아직 안 돼요.

이름표는 UI가 '기본'이 아니고, 'UI 창의 화면마다 고르기'에서 그 화면이 '새 화면'일 때만 붙어요. 선택자 앞에 `html[data-view]`를 붙이면 우리 모양보다 확실히 앞서요. 안 먹으면 `!important`를 써요(리스가 요소에 직접 쓴 모양이 많아요).

## 색과 글꼴 (`html[data-view]`의 변수)
`--bg` 바탕 · `--side` 옆 막대 바탕 · `--up` 떠 있는 면 · `--fg` 글자 · `--soft` 흐린 글자 · `--line` 선 · `--say` 대사 · `--key` 강조색 · `--on` 강조색 위의 글자 · `--mine` 내 말풍선 · `--ball` 둥근 단추 · `--glass` 메뉴와 창 · `--red` 경고 · `--dim` 뒤 어둡게 · `--r` 큰 둥글기 · `--read` 본문 글꼴 · `--ui` 화면 글꼴 · `--sky` 하늘 그림(`none`이면 없음)

상태: `data-tone`(`dark`/`light`/`risu`), `data-talk`(`text`/`msgr`), `data-font`(`read`/`ui`/`risu`)이 `html`에 붙어요. 밝을 때만 바꾸려면 `html[data-view][data-tone=light]`.

## 부품
| 이름표 | 무엇 | 안에 있는 `data-s` |
|---|---|---|
| `[part=screen]` | 채팅 화면 | |
| `[part=message]` | 메시지 하나. 내 말은 `data-parlor-role=user` | `face` 얼굴, `name` 이름, `model` 모델, `tools` 단추 줄, `text` 본문, `edit` 고치는 칸 |
| `[part=composer]` | 입력칸 | `input`, `send`, `menu`, `expand` |
| `[part=dock]` | 입력칸을 감싼 아래 자리(PocketRisu) | |
| `[part=jump]` | 위아래로 가기 단추 묶음 | |
| `[part=side]` | 옆 막대 전체. 여는 단추는 `[data-s=open]` | |
| `[part=rail]` | 캐릭터 얼굴 줄 | `char`(고른 것은 `data-on`), `pin`, `gap`, `add`, `list`, `fold`, `tools` |
| `[part=panel]` | 챗과 캐릭터 설정 | `tabs`, `new`, `chatbar`, `icons` |
| `[part=chat]` | 챗 목록의 한 줄. 고른 것은 `data-on` | |
| `[part=settings]` | 설정 전체 | `close` |
| `[part=list]` / `[part=page]` | 설정 메뉴 / 고른 설정 | `button`, `icon`, `switch`, `tabs`, `tab`(고른 것은 `data-on`) |
| `[part=menu]` | 떠 있는 메뉴 | |
| `[part=veil]` / `[part=window]` | 뒤 어둡게 / 확인 창 | 설정과 같음 |
| `[part=home]` | 처음 화면 | |

`data-s=wrap`은 부품 사이에 낀 껍데기예요. `display:contents`라서 안의 부품을 부모에서 바로 배치할 수 있어요.

## RisuBard에서는
리스바드는 자리를 원래 화면 그대로 두고 색과 모양만 입혀요(`client/bard.css`). 그래서 `wrap`이 없고, 색과 글꼴 변수, 아래 이름표만 같아요.
- 같은 이름: `screen` `message` `composer` `dock` `jump` `side` `rail` `panel` `settings` `list` `page` `home`, 메시지 안의 `face` `name` `text` `edit` `model` `tools`
- 리스바드에만: 메시지의 `head`(얼굴·이름 줄) `foot`(턴·모델·단추 줄) `turn`(턴 표시)
- 메뉴와 창은 `[part=menu]` 대신 리스바드의 `[data-skin-part=menu]`, `[data-skin-part=modal]`을 써요. 단추·입력칸·탭도 `data-skin-part`로 겨눌 수 있어요(목록은 리스바드의 `README-스킨제작.md`).
- 리스바드만 바꾸려면 `html[data-view=bard]`, 나머지만 바꾸려면 `html[data-view]:not([data-view=bard])`를 앞에 붙여요.

## 예
```json
{
  "name": "나무 책상",
  "vars": { "--bg": "#1b1512", "--key": "#ffb454", "--on": "#2b1700", "--sky": "none" },
  "css": "html[data-view] [part=message]{display:grid;grid-template-columns:1fr} html[data-view] [data-s=face]{border-radius:8px!important} html[data-view] [data-s=model]{display:none!important}"
}
```

## 지킬 것
- 누르는 것은 44px보다 작게 만들지 않고, 글자는 13px 아래로 내리지 않아요.
- UI 창과 써 보기 막대는 따로 그려져서 파일이 닿지 않아요. 닫기(X)를 감추는 파일이어도 UI 단추는 설정의 오른쪽 위에 나와요.
- 고르는 그림의 색은 파일의 `--bg`와 `--key`에서 가져와요.
