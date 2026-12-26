# MRDash

마랜디 프로젝트 Discord 인증 Minecraft 서버 대시보드.  
GitHub 저장소: `https://github.com/DoubleDeltas/MRDash`

## 구조

```
Mrdash/
├── frontend/   # React + Vite SPA
├── backend/    # Node.js + Express + Prisma API 서버
├── discord-bot/ # discord.js 봇 ("마랜디" 서버 멤버 → MRDash 자동 가입·인증)
└── bridge/     # Java Swing 데스크톱 앱 (Minecraft 서버 ↔ 백엔드 브리지)
```

---

## Frontend / Backend 배포

### 흐름

`master` 브랜치에 push → GitHub Actions(`.github/workflows/docker-publish.yml`) 자동 실행 → GHCR에 이미지 push → 서버에서 pull & 재시작

### 코드 수정 후 배포

```bash
git add <파일>
git commit -m "..."
git push origin master
# CI 완료 후 서버에서:
docker compose pull && docker compose up -d
```

### 빌드 인자 (frontend)

워크플로우에 하드코딩돼 있음 (`.github/workflows/docker-publish.yml`):

| 인자 | 값 |
|---|----|
| `VITE_API_BASE_URL` | `https://dash.ddeltas.kro.kr/api` |
| `VITE_BASE_PATH` | `/` |

`VITE_URL_MZPEDIA`는 **런타임** 환경변수 — 서버 `docker-compose.yml`의 `environment`에서 주입, 이미지 재빌드 불필요.

### 런타임 환경변수 (frontend)

컨테이너 시작 시 `docker-entrypoint.sh`가 `envsubst`로 `/env.js`를 생성.  
`docker-compose.yml`의 `environment` 섹션에서 설정:

```yaml
frontend:
  environment:
    VITE_URL_MZPEDIA: "https://wiki.ddeltas.kro.kr/index.php/%EB%8C%80%EB%AC%B8"
```

### 환경변수 (backend)

서버의 `.env` 파일로 주입 (`env_file: .env`). `.env.example` 참고.  
로컬 개발도 저장소 루트의 `.env` 하나를 backend·discord-bot이 함께 읽는다 (`backend/src/config/env.js`, `discord-bot/src/env.js`). Prisma CLI는 `pnpm prisma:migrate` 등 `dotenv -e ../.env` 래핑 스크립트로 실행.  
주요 항목: `DATABASE_URL`, `SESSION_REDIS_URL`, `DISCORD_CLIENT_ID/SECRET/CALLBACK`, `FRONTEND_URL`, `SESSION_SECRET`, `PROMETHEUS_URL`(모니터링 화면용, 미설정·연결 실패 시 화면에 안내 카드 표시), `GRAFANA_URL`(모니터링 그래프·경보 엔진, 기본 `http://mrdash-grafana:3000` — `/api/grafana/*`를 MRDash 로그인 확인 후 프록시, 설정은 `grafana/README.md`), `GRAFANA_SERVICE_ACCOUNT_TOKEN`(Grafana 데이터 소스 `mrdash-server-<id>`와 경보 규칙·알림 대상·알림 경로를 자동 관리하는 Admin 서비스 계정 토큰), `GRAFANA_ALERT_WEBHOOK_SECRET`(Grafana 경보가 `/internal/grafana/alerts`를 부를 때 쓰는 시크릿 — 백엔드가 `DISCORD_BOT_TOKEN`으로 "테트라" 이름의 채널 메시지를 보낸다), `INTERNAL_API_SECRET`(`/internal` API 전체 권한 시크릿, 디스코드 봇용), `READONLY_API_SECRET`(`/internal` API 조회(GET) 전용 시크릿, 마랜디위키 등 다른 서비스용). 둘 다 미설정 시 내부 API 비활성

### 서버 인프라

- 도메인: `dash.ddeltas.kro.kr`
- 공용 nginx(외부)가 `mrdash-frontend:80`으로 직접 프록시
- 공용 nginx에 `/api/` → `mrdash-backend:3000/api/`, `/ws/` → `mrdash-backend:3000/ws/` 라우팅 필요
- DB: 외부 MySQL (`192.168.55.80`), 스키마 `mrd_prod`
- Redis: 외부 Redis (`192.168.55.80`), logical DB 1
- 컨테이너명: `mrdash-frontend`, `mrdash-backend` (공용 nginx가 이 이름으로 참조)

---

## Discord Bot

`discord-bot/`은 Node.js(ESM) + discord.js 봇. 이미지 `ghcr.io/doubledeltas/mrd-discord-bot`, 컨테이너 `mrdash-discord-bot` (`mrd-net`에서 backend와 통신).

- **멤버 인증**: "마랜디" 서버 멤버면 `User.isMrdAuthorized = true`(계정 없으면 생성), 나가면 `false`. 입장/퇴장 이벤트 즉시 반영 + 주기적 전체 동기화.
- backend의 `/internal` API(`PUT /internal/members`, `GET|PUT|DELETE /internal/members/:discordId`)를 `Authorization: Bearer <INTERNAL_API_SECRET>`으로 호출. `/internal`은 `/api` 밖이라 공용 nginx로 노출되지 않음.
- **알림 채널 목록** (`modules/channels`): 봇이 볼 수 있고 메시지를 보낼 수 있는 텍스트 채널 목록을 시작 시·채널/역할 변경 시·10분마다 `PUT /internal/discord-channels`로 보낸다. backend는 Redis(`mrdash:discord-channels`)에 보관하고, 서버별 모니터링 알림 설정(`/settings/alert/:serverId`)의 "마랜디 채널" 목록으로 쓴다.
- MRDash Prometheus는 `READONLY_API_SECRET`으로 `GET /internal/prometheus/targets`(http_sd, 서버 설정에서 "수집 대상 자동 등록"을 켠 서버 목록)를 읽는다 — 설정은 `grafana/README.md` 5절.
- 마랜디위키는 `READONLY_API_SECRET`으로 `GET /internal/members/:discordId`(인증 여부 조회)만 호출한다 (`ddeltas-net`에서 `mrdash-backend:3000`에 직접 접근). 읽기 전용 시크릿으로 쓰기 요청 시 403.
- **도구 모음** (`modules/tools`): 명령 하나가 도구 하나 (슬래시 명령·메시지 우클릭 명령 모두, 종류+이름으로 구분). 시작 시 전역 명령으로 등록(`client.application.commands.set` — 목록 통째로 덮어씀)해 봇이 들어간 모든 서버와 봇 DM에서 쓸 수 있다. 예전 방식으로 "마랜디" 길드에 남은 길드 명령은 시작 시 지운다(중복 표시 방지). 새 도구는 `{ data: SlashCommandBuilder | ContextMenuCommandBuilder, execute(interaction) }`로 만들어 `tools/index.js`의 `tools`에 추가.
  - "명령 수정하기" (메시지 우클릭 → 앱, `edit-command.js`): 수정할 수 있는 명령(`/수식`, `/주사위` — 도구에 `edit` 항목이 있는 것)의 응답을 요청한 사람이 고친다. 이전 입력값을 채운 입력 폼을 띄우고, 제출하면 같은 메시지를 REST로 수정한다(삭제 후 재전송이 아니라 "(수정됨)" 표시가 남음). 명령 종류는 바꿀 수 없다. 디스코드 메시지에 명령 이름·입력값이 남지 않아서 각 도구의 `edit.read`가 응답에서 이전 입력값을 읽는다 — `/수식`은 이미지 대체 텍스트, `/주사위`는 머리말 `🎲 @사람: \`식\``. 비밀 굴림 알림은 식이 없어 수정 불가, 비밀 굴림(`S…`)으로 바꾸는 것도 막음.
  - "응답 제거하기" (메시지 우클릭 → 앱): 테트라가 보낸 메시지를 그 메시지를 요청한 사람(`message.interactionMetadata.user` — 슬래시 명령을 입력한 사람)만 지울 수 있다. 테트라 메시지가 아니거나, 명령 없이 보낸 메시지(모니터링 경보 등)이거나, 다른 사람이 요청한 메시지면 요청자에게만 보이는 안내를 보낸다(수정하기도 같은 확인, `bot-message.js`). 채널 캐시에 의존하지 않도록 REST(`Routes.channelMessage`)로 지운다.
  - `/수식 <katex>`: TeX → MathJax SVG → resvg PNG. 흰 글씨 + 디스코드 다크 배경(`#313338`). 색을 바꾸는 `\color`·`\bbox`·`\style` 등과 `\require`는 막아 둠. `\text{}` 한글은 이미지에 설치한 `fonts-nanum`으로 그린다. 본문 글자 크기 20px(`FONT_SIZE_PX`), 여백 12px(`PADDING_PX`).
  - `/주사위 <dice_expr>`: `bcdice` npm 패키지의 `Cthulhu7th:Korean`(크툴루의 부름 7판 한국어판) → `DoubleCross:Korean`(더블크로스 2nd·3rd 한국어판) 순으로 시도하고, 둘 다 인식하지 못하면 범용 `DiceBot`으로 굴림. 범용 식은 앞 시스템이 먼저 가져가므로 새 시스템은 CoC 뒤에 붙여 기존 결과를 유지. 단 DX 전용 명령(`xDX`·`ET`·`HC`·`PCP`·`PCN`, 반복·시크릿 접두어 포함)은 `DOUBLE_CROSS_COMMAND`로 골라 DX3 엔진부터 시도 — CoC 엔진이 `x3 2DX7`의 반복 접두어를 먼저 잡고 안쪽 명령을 몰라 오류 결과를 내기 때문. CoC 7판은 `CC`, `CC(보너스/페널티)<=기능치`, `CC<=기능치h/e/r/c`, `CBR`, `FAR`, `BMR`/`BMS`/`PH`/`MA`/`FCL`/`FCM` 지원. DX3rd는 `xDX+y@c`·`xDXc+y`(예: `2DX7`, `10dx+5@8`), 감정표 `ET`, 해프닝차트 `HC`, `PCP`/`PCN` 지원. 범용 문법은 https://docs.bcdice.org/command/ 전부(`BCDiceVersion` 포함). 범용 명령 결과 문구는 일본어뿐이라 `dice-engine.js`에서 한국어로 치환하고, BCDice 원본이 일본어인 CoC 표 결과에는 안내를 붙임. `S`로 시작하는 시크릿 롤은 결과를 본인에게만 비공개로 보여주고 채널엔 굴렸다는 사실만 알림. 1700자 넘는 결과는 `dice.txt` 첨부. `bcdice`가 Node 22+를 요구해 이미지가 `node:22-slim`.
  - `/서버 [이름]`: MRDash에 등록된 서버를 서버마다 embed 하나(이름·설명·접속자 수·닉네임·주소·버전·로고·서버 색상)로 보여준다. 온라인 서버가 위. `이름`(자동 완성, 도구의 `autocomplete`로 처리)을 고르면 그 서버만 보여준다. embed 너비가 내용에 따라 달라지지 않도록 모든 카드에 투명 400×1 이미지(`spacer.png`)를 넣는다. 메시지당 첨부 파일 10개 제한(로고 9 + spacer 1) 때문에 9개씩 나누고, 넘으면 쪽 넘기기 버튼을 단다(명령을 입력한 사람만 사용, 넘길 때마다 상태를 새로 확인). 닉네임은 서버가 알려주는 일부(ping sample)뿐이라 나머지는 "외 N명". 버튼은 도구의 `buttonPrefix`·`pressButton`으로 처리한다. backend 공개 API(`/api/servers`, `/status`, `/image`)를 시크릿 없이 부르며, 주소는 `BACKEND_INTERNAL_URL`의 `/internal`을 `/api`로 바꿔 쓴다(`config.backendApiUrl`). 로고는 디스코드 URL 캐시를 피하려고 첨부 파일로 넣는다. `edit` 항목이 없어 "명령 수정하기" 대상이 아니다.
  - `/스퀀열림`, `/썬릿밸리열림`: 각각 `/서버 스킬풀 컨퀘스트`, `/서버 썬릿밸리`의 단축 명령 (`createServerShortcut(명령 이름, 서버 이름)`). 등록된 서버 이름으로 찾으므로 MRDash에서 서버 이름을 바꾸면 `tools/index.js`의 이름도 바꿔야 한다.
- **HTTP API** (`modules/http-api`): 다른 내부 서비스가 테트라가 볼 수 있는 디스코드 데이터를 조회한다. `READONLY_API_SECRET`(또는 `INTERNAL_API_SECRET`)을 Bearer로 받는 GET 전용, 시크릿이 없으면 열지 않음. `mrdash-discord-bot:3100`(`BOT_HTTP_API_PORT`)으로 `ddeltas-net`·`mrd-net`에서만 접근, 공용 nginx에는 연결하지 않음.
  - `GET /health`(인증 없음), `GET /members/:discordId`(아니면 404), `GET /members`(전체 멤버 배열, 봇 계정 포함·입장 순), `GET /members?ids=a,b`(최대 100명, 멤버가 아니면 null). "마랜디" 서버 기준 `id`, `username`, `globalName`, `nickname`, `displayName`, `displayHexColor`(색 있는 역할이 없으면 null), `avatarUrl`(서버 프로필 아바타 우선), `roles`(높은 순, @everyone 제외), `joinedAt`, `bot`. 멤버 캐시(GuildMembers intent)에서 읽고 없으면 디스코드에 조회한다. 전체 목록은 캐시가 덜 찼을 때만 최대 1분에 한 번 디스코드에 요청하고, 실패하면 503.
  - `POST /graphql`(`graphql` 패키지, `http-api/graphql.js`): 같은 데이터를 `member(id)`, `members(ids)`, `allMembers` 쿼리로. Query만 있어 읽기 전용 시크릿으로도 부를 수 있다(이 경로만 POST 허용). 본문 `{ query, variables, operationName }`, 응답 `{ data, errors }` — 문법·검증 오류는 400, 실행 중 오류는 200에 `errors`.
- 기능은 `src/modules/<이름>/`에 `{ name, register(client) }` 형태로 만들고 `src/index.js`의 `modules`에 추가.
- 환경변수: backend와 같은 서버의 `.env` 하나를 공유 (`.env.example`의 discord-bot 항목 참고). `BACKEND_INTERNAL_URL`은 기본값이 운영(`NODE_ENV=production`)이면 `http://mrdash-backend:3000/internal`, 로컬이면 `http://localhost:$PORT/internal`이라 보통 생략. Developer Portal에서 **Server Members Intent** 활성화 필요.

---

## Bridge 빌드

`bridge/`는 독립적인 Java 17 Gradle 프로젝트.

### 요구사항

- Java 17+
- 인터넷 연결 (첫 빌드 시 Gradle 8.8 및 의존성 자동 다운로드)

### 빌드 명령

```bat
cd bridge

# fat JAR만
gradlew shadowJar
# 출력: build/libs/mrd-bridge.jar

# Windows EXE (두 종류)
gradlew createExe      # GUI 더블클릭용 → build/launch4j/MRDash-Bridge.exe
gradlew createCliExe   # CLI 터미널용  → build/launch4j/mrd-bridge.exe
```

### CLI 모드

JAR 또는 `mrd-bridge.exe`(콘솔 헤더)에서 사용:

```bat
mrd-bridge help
mrd-bridge run                              # 헤드리스 (활성 서버 모두 연결)
mrd-bridge config url <url>                 # 백엔드 URL 변경
mrd-bridge server list
mrd-bridge server add local <포트> <key>
mrd-bridge server add docker <id> <key>
mrd-bridge server remove/enable/disable <번호>
mrd-bridge server log-path <번호> [경로]
```

### Bridge Docker 실행

Linux 서버에서 `run` 명령을 Docker 컨테이너로 실행할 수 있다 (DOCKER 타입 서버만 지원).  
설정은 `mrd-bridge.dat` 파일을 볼륨 마운트로 주입한다 — GUI나 CLI로 미리 구성한 파일을 그대로 재사용.

#### 1. .dat 파일 준비

Windows GUI 또는 CLI로 서버를 추가·저장하면 `mrd-bridge.dat`이 생성된다.  
CLI로 준비하는 경우:

```bat
mrd-bridge server add docker mc-server-1 <api-key-1>
mrd-bridge server add docker mc-server-2 <api-key-2>
mrd-bridge server list   # 확인
```

#### 2. 실행

`docker-compose.yml`에 `bridge` 서비스(이미지 `ghcr.io/doubledeltas/mrd-bridge`, 컨테이너 `mrdash-bridge`)로 포함돼 있다.  
`mrd-bridge.dat`을 `docker-compose.yml` 옆에 두고 `docker compose up -d` — **파일이 없으면 Docker가 같은 이름의 디렉터리를 만들어 버리므로** 먼저 준비할 것.  
`mrd-net`에 붙어 있으므로 `.dat`의 `backend.wsUrl`을 `ws://mrdash-backend:3000`으로 두면 공용 nginx를 거치지 않는다 (기본값 `wss://dash.ddeltas.kro.kr`도 동작).

compose 없이 단독 실행할 경우:

```bash
docker run -d \
  -v /host/path/mrd-bridge.dat:/app/mrd-bridge.dat:ro \
  -v /var/run/docker.sock:/var/run/docker.sock \
  --restart unless-stopped \
  ghcr.io/doubledeltas/mrd-bridge:latest
```

`.dat`의 모든 enabled 서버에 동시 연결한다. 서버를 추가/변경하려면 `.dat`을 수정 후 컨테이너를 재시작.

### 설정 파일

브리지 실행 시 `mrd-bridge.dat` (JAR/EXE와 같은 폴더)를 자동 생성.  
`backend.wsUrl` 등 설정값 저장. GUI의 [설정] 버튼 또는 CLI `config`/`server` 명령으로 수정 가능.
