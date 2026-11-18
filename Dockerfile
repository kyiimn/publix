# syntax=docker/dockerfile:1
# ==============================================================================
# publix — 데모시연용 단일 이미지 (DB + api + system-ui + layout-ui + emscripten)
#
# 포트:
#   system-ui  8070  (nginx 정적 서빙 + /api → api)
#   layout-ui  8080  (nginx 정적 서빙 + /api → api)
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
COPY apps/api/package.json        apps/api/package.json
COPY apps/system-ui/package.json  apps/system-ui/package.json
COPY apps/layout-ui/package.json  apps/layout-ui/package.json
COPY apps/pdf-gen/package.json    apps/pdf-gen/package.json
COPY packages/db/package.json     packages/db/package.json
COPY packages/core/package.json   packages/core/package.json
COPY packages/dto/package.json    packages/dto/package.json
COPY packages/ui/package.json     packages/ui/package.json
COPY packages/storage/package.json packages/storage/package.json
COPY packages/imaging/package.json packages/imaging/package.json
COPY packages/layout-element/package.json packages/layout-element/package.json
COPY packages/potrace-wasm/package.json  packages/potrace-wasm/package.json

RUN pnpm install --frozen-lockfile

# 전체 소스 복사 (서브모듈 layout-element / potrace-wasm 는 사전 초기화 필요)
COPY . .

# Prisma 클라이언트 생성 + 앱 빌드
#  - layout-element / potrace-wasm 은 dist 가 커밋되어 있어 재빌드 불필요
#  - pdf-gen 은 데모에서 실행하지 않으므로 빌드 생략
RUN pnpm -F @publix/db db:generate \
  && pnpm -F @publix/api build \
  && pnpm -F @publix/system-ui build \
  && pnpm -F @publix/layout-ui build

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
