# 중계 (어디서든 연결)

집 밖의 폰과 컴퓨터의 미러를 이어 주는 작은 서버예요. 미러와 폰이 **둘 다 바깥으로 나와 여기서 만나서**, 쓰는 사람은 공유기 설정도 도메인도 필요 없어요. 설치하고 QR을 찍으면 끝이에요.

**이 서버는 프로젝트가 하나만 켜 두면 돼요.** 주소를 `server/relay.txt`에 적으면 서버와 앱이 함께 그 주소를 써요. 따로 두고 싶은 사람은 `PARLOR_RELAY=relay.example.com`으로 바꿔요.

## 켜기
```sh
PORT=8790 HOST=127.0.0.1 BEHIND_PROXY=1 node relay.mjs   # Node 22 이상, 외부 패키지 없음
```
앞단에서 https를 붙여요(인터넷에 내놓을 때는 꼭). nginx 예:
```nginx
location / {
  proxy_pass http://127.0.0.1:8790;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_read_timeout 120s;
}
```

## 중계가 아는 것과 모르는 것
- **모름:** 대화, 그림, 비밀번호, 기기 열쇠. 폰과 미러가 직접 맺은 TLS(인증서 지문 확인)만 지나가요.
- **앎:** 이어진 두 쪽의 IP 주소, 언제 얼마나 오갔는지, 인증서 지문. 적어 두지는 않아요.
- 방은 인증서 주인만 열 수 있어요(서명 확인). 방 이름은 QR에 든 인증서 지문이에요.
- 8자리 코드만 넣어 찾을 때, 중계에는 코드를 20만 번 돌려 만든 값만 맡겨요. 답도 코드로 잠겨 있어요. **QR은 지문을 직접 담고 있어서 이보다 더 튼튼해요.** 중계를 맡은 쪽이 작정하고 표를 미리 만들면 코드 방식은 뚫릴 수 있어요.

## 한계
- 중계가 꺼지면 집 밖에서는 못 들어와요. 같은 와이파이는 중계 없이 바로 이어져서 그대로 돼요.
- 오가는 양은 모두 중계를 지나가요. 재 둔 값은 `HandOff/STATE.md`에 있어요(메시지 하나에 약 4~10KB, 처음 열 때 그림을 빼고 50~220KB).
