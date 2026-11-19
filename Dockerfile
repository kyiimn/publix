# syntax=docker/dockerfile:1
# ==============================================================================
# publix — 데모시연용 단일 이미지 (DB + api + cts/system + cts/layout + emscripten)
#
# 포트:
#   cts/system 8070  (nginx 정적 서빙 + /api → api)
#   cts/layout 8080  (nginx 정적 서빙 + /api → api)
#   api        8090  (Node.js Express)
#   postgres   5432  (내부 전용)
#
# 빌드 전 준비 (서브모듈 필수):
#   git submodule update --init --recursive
#   docker build -t publix-demo .
#
# 실행:
#   docker run -d --name publix -p 8070:8070 -p 8080:8080 -p 8090:8090 publix-demo
#
# 프론트엔드 빌드 타임 변수 (Vite가 번들에 인라인하므로 --build-arg 로만 변경 가능):
#   docker build \
#     --build-arg VITE_API_ORIGIN=/api \
#     --build-arg VITE_BASE_PATH=/publix \
#     -t publix-demo .
#   - VITE_API_ORIGIN: API 요청 prefix/오리진 (기본 /api, same-origin)
#   - VITE_BASE_PATH: 서브패스 배포 경로 (기본 빈 값 = 루트 /)
#   서브패스를 쓰려면 함께 포함된 nginx 설정(docker/nginx.conf)도 동일한 경로로
#   서빙하도록 수정하거나, 외부 리버스 프록시에서 해당 경로를 매핑해야 한다.
#
# potrace-wasm 빌드(컨테이너 내부 emscripten 사용):
#   docker exec -it publix bash -c "cd /app/packages/potrace-wasm && source /opt/emsdk/emsdk_env.sh && npm run build:wasm"
# ==============================================================================

# ──────────────────────────────────────────────────────────────────────────────
# Stage 1: build — 의존성 설치 + 각 앱 빌드
# ──────────────────────────────────────────────────────────────────────────────
FROM node:22-trixie AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH

RUN npm install -g pnpm@12.21.0

WORKDIR /app

# 의존성 설치(캐시 활용을 위해 매니페스트 먼저 복사)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/cts/api/package.json    apps/cts/api/package.json
COPY apps/cts/system/package.json apps/cts/system/package.json
COPY apps/cts/layout/package.json apps/cts/layout/package.json
COPY apps/pdf-gen/package.json    apps/pdf-gen/package.json
COPY packages/cts/db/package.json      packages/cts/db/package.json
COPY packages/core/package.json        packages/core/package.json
COPY packages/cts/dto/package.json     packages/cts/dto/package.json
COPY packages/ui/package.json          packages/ui/package.json
COPY packages/cts/storage/package.json packages/cts/storage/package.json
COPY packages/imaging/package.json     packages/imaging/package.json
COPY packages/layout-editor/package.json packages/layout-editor/package.json
COPY packages/dto/package.json packages/dto/package.json
COPY packages/layout-element/package.json packages/layout-element/package.json
COPY packages/potrace-wasm/package.json  packages/potrace-wasm/package.json

RUN pnpm install --frozen-lockfile

# 전체 소스 복사 (서브모듈 layout-element / potrace-wasm 는 사전 초기화 필요)
COPY . .

# ── 프론트엔드 빌드 타임 환경변수 ─────────────────────────────────────────────
# Vite는 import.meta.env.* 를 빌드 시점에 번들에 인라인하므로, 이 값들은
# 컨테이너 실행 시(-e)가 아니라 이미지 빌드 시(--build-arg)에만 바꿀 수 있다.
#   docker build \
#     --build-arg VITE_API_ORIGIN=/api \
#     --build-arg VITE_BASE_PATH=/publix \
#     -t publix-demo .
# .dockerignore 는 루트 .env 만 제외하므로 apps/cts/*/.env 는 빌드 컨텍스트에 포함될 수
# 있지만, build-arg(process.env)가 .env 보다 우선한다. 즉 build-arg 를 생략하면
# 로컬 apps/cts/*/.env 값과 무관하게 아래 기본값(루트 배포 + same-origin /api)이 쓰인다.
# cts/system / cts/layout 두 앱 빌드에 동일하게 적용된다.
ARG VITE_API_ORIGIN=/api
ARG VITE_BASE_PATH=
ENV VITE_API_ORIGIN=${VITE_API_ORIGIN}
ENV VITE_BASE_PATH=${VITE_BASE_PATH}

# Prisma 클라이언트 생성 + 앱 빌드
#  - layout-element / potrace-wasm 은 dist 가 커밋되어 있어 재빌드 불필요
#  - pdf-gen 은 데모에서 실행하지 않으므로 빌드 생략
RUN pnpm -F @publix/cts-db db:generate \
  && pnpm -F @publix/cts-api build \
  && pnpm -F @publix/cts-system build \
  && pnpm -F @publix/cts-layout build

# ──────────────────────────────────────────────────────────────────────────────
# Stage 2: runtime — postgres + nginx + emsdk + 빌드 산출물
# ──────────────────────────────────────────────────────────────────────────────
FROM node:22-trixie

ENV DEBIAN_FRONTEND=noninteractive
ENV NODE_ENV=production

# postgresql(17), nginx, ghostscript, ImageMagick 7, emsdk 빌드 도구, pnpm(스키마 push용) 설치
#  - Debian trixie 는 ImageMagick 7(`magick`)을 apt 로 제공하므로 별도 소스 빌드가 불필요
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
       postgresql postgresql-contrib \
       nginx \
       ghostscript imagemagick \
       curl ca-certificates \
       git cmake make build-essential python3 python3-pip \
       procps tini \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@12.21.0

# Emscripten 설치 (potrace-wasm WASM 빌드용)
RUN git clone --depth 1 https://github.com/emscripten-core/emsdk.git /opt/emsdk \
  && /opt/emsdk/emsdk install latest \
  && /opt/emsdk/emsdk activate latest \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 빌드 스테이지의 전체 워크스페이스 복사
#  - node_modules(.pnpm 심링크 구조 보존) + 각 앱 dist + 모든 패키지 소스 포함
#  - potrace-wasm 소스/vendor 도 포함되어 컨테이너 내부에서 WASM 빌드 가능
COPY --from=build /app /app

# nginx 설정
COPY docker/nginx.conf /etc/nginx/conf.d/publix.conf
RUN rm -f /etc/nginx/sites-enabled/default

# 진입 스크립트
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

# postgres 데이터/로그 디렉터리 준비
RUN mkdir -p /var/lib/postgresql/data /var/log/publix \
  && chown -R postgres:postgres /var/lib/postgresql/data

# 데모용 기본 환경변수 (docker run -e 로 오버라이드 가능)
ENV PORT=8090 \
    DATABASE_URL="postgresql://publix:publix@127.0.0.1:5432/publix" \
    JWT_ACCESS_SECRET="demo-access-secret-change-me-32chars" \
    JWT_REFRESH_SECRET="demo-refresh-secret-change-me-32chars" \
    JWT_ACCESS_EXPIRE="3600" \
    JWT_REFRESH_EXPIRE="1209600" \
    JWT_HASH_SALT="10" \
    PASSWORD_HASH_SALT="10" \
    ADMIN_ALLOWED_IPS="0.0.0.0/0,::/0" \
    OAUTH_ISSUER="http://localhost:8090" \
    OAUTH_CONSENT_HMAC_SECRET="demo-consent-hmac-secret-change-me-32chars" \
    POTRACE_BACKEND="wasm"

EXPOSE 8070 8080 8090

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
