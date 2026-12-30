# 도커로 쓰는 리스 옆에 세우는 미러. 쓰는 방법은 docker/README.md
FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-noto-cjk fonts-noto-color-emoji && rm -rf /var/lib/apt/lists/*
WORKDIR /parlor
COPY . .
RUN mkdir /data && chown node:node /data
USER node
# 켜자마자 연결 코드를 물어도 미러가 켜질 때까지 기다렸다 보여 준다(PARLOR_WAIT, 초).
# 연결한 기기와 로그인은 /data에 남는다. 컨테이너 안의 주소는 폰이 닿을 수 없으니 알리지 않는다.
# 도커는 Chrome의 샌드박스를 막는다. 대신 관리자가 아닌 사용자로 컨테이너 안에서만 돈다
ENV PARLOR_PROFILE=/data/profile PARLOR_LAN=0 PARLOR_SANDBOX=0 PARLOR_WAIT=120
VOLUME /data
CMD ["node", "docker/start.mjs"]
