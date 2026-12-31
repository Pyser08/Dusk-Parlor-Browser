# 도커로 쓰는 리스에 붙이기

리스를 도커로 켜고 있었다면 파일 하나만 옆에 두면 돼요. 리스의 파일과 데이터는 건드리지 않고, 쓰던 주소도 그대로예요.
**Docker Compose 2.20 이상**이 필요해요(`docker compose version`으로 볼 수 있어요).

## 붙이기
1. 리스의 `docker-compose.yml`이 있는 폴더에 아래 파일을 받아 넣어요. 이름은 `docker-compose.override.yml` 그대로 두세요.
   - RisuAI, PocketRisu: [docker-compose.override.yml](https://raw.githubusercontent.com/Pyser08/Dusk-Parlor-Browser/mirror/docker/docker-compose.override.yml)
   - RisuBard: [docker-compose.override.yml](https://raw.githubusercontent.com/Pyser08/Dusk-Parlor-Browser/mirror/docker/risubard/docker-compose.override.yml)
2. 그 폴더에서 켜요. 처음에는 Chromium까지 받아 만드느라 몇 분 걸리고, 자리를 1.5GB쯤 써요.
   ```sh
   docker compose up -d --build
   ```
3. QR과 코드를 봐요. 코드는 5분 동안 한 번만 쓸 수 있어요. 나중에 다시 볼 때도 같아요.
   ```sh
   docker compose exec parlor node src/pair-cli.mjs
   ```

앱으로 처음 연결할 때는 폰이 서버와 같은 와이파이에 있어야 해요. 앱이 서버를 저절로 찾아요.
앱 없이 브라우저로 쓰려면 폰에서 `http://<서버 주소>:6001/__parlor/pair`를 열고 코드를 넣어요(RisuBard는 `7777`).

## 밖에서 쓰기
- 도메인이나 터널로 이미 밖에서 쓰고 있었다면, 늘 쓰던 그 주소로 리스에 한 번 들어가면 앱이 그 주소를 기억해요.
- **터널도 도커 컨테이너로 돌리고 있다면** 터널이 가리키는 곳을 `http://risuai:6001`에서 `http://parlor:6001`로 바꿔 주세요(RisuBard는 `7777`). 그대로 두면 Dusk Parlor를 거치지 않고 리스로 바로 가요.
- 주소를 직접 정하려면 같은 폴더의 `.env` 파일에 `PARLOR_WEB=https://내.주소`를 적고 다시 켜요.

## 바꾸기, 떼어 내기
- **새 판으로**: 새 버전이 나오면 쓰지 않을 때 스스로 바꿔요. `설정 → UI`의 `서버`에서 바로 바꾸거나 끌 수도 있어요. 0.1.0을 쓰고 있다면 켤 때와 같은 `docker compose up -d --build`를 한 번만 해 주세요. 연결해 둔 폰은 그대로예요. Chromium까지 새로 받으려면 먼저 `docker compose build --pull --no-cache parlor`를 해요.
- **떼어 내기**: `docker-compose.override.yml`을 지우고 아래를 실행하면 리스만 남아요.
  ```sh
  docker compose up -d --remove-orphans
  ```

## 잘 안 될 때
- **RisuAI에 "법적 문서가 구성되지 않음"이 나와요.** Dusk Parlor와 상관없이 RisuAI 도커 이미지에서 나오는 안내예요. 내용을 읽고 해당하면 `docker-compose.yml`의 `risuai:` 아래에 직접 적어 주세요. 대신 켜 드리지는 않아요.
  ```yaml
      environment:
        VITE_RISU_LEGAL_CONFIGURED: "TRUE"
  ```
- **RisuAI를 파일 없이 한 줄(`curl … | docker compose -f - up -d`)로 켰어요.** 빈 폴더에 [RisuAI의 docker-compose.yml](https://raw.githubusercontent.com/kwaroran/Risuai/main/docker-compose.yml)을 받아 두고 붙이면 돼요. 쓰던 데이터가 그대로 이어져요.
- **`47777` 포트를 이미 쓰고 있다고 나와요.** 한 컴퓨터에서 Dusk Parlor를 둘 이상 켤 때 그래요. 한쪽 파일에서 `47777:47777/udp` 줄을 지워 주세요. 그쪽은 앱이 저절로 못 찾으니 앱에 서버 주소를 직접 넣어요.
- **`6001`(RisuBard는 `7777`)이 아닌 포트로 쓰고 있었어요.** `parlor`의 `ports`를 `"8080:8080"`처럼 양쪽 다 그 번호로 바꾸고, `environment`에 `PARLOR_PORT: 8080`을 더해 주세요. `RISU` 줄은 그대로 둬요.
- **포트가 이미 쓰인다고 나오고 리스가 두 번 열려요.** Docker Compose가 2.20보다 옛것이에요. 새 판으로 올려 주세요.
- 켠 기록은 `docker compose logs parlor`로 봐요.

## 확인한 것
RisuAI, PocketRisu, RisuBard의 공식 이미지로 리스를 먼저 쓰다가 붙이기, 폰 화면 연결, 둘 다 갑자기 꺼졌다 켜지기, 떼어 내기를 봤어요. 맥의 도커(ARM)와 깃허브의 리눅스(인텔·AMD)에서 했어요.
윈도우의 도커와 NAS, 포드맨은 아직 못 해 봤어요.
