#!/bin/bash
# ==============================================================================
# publix 데모 컨테이너 진입 스크립트
#  1. PostgreSQL 초기화/기동
#  2. DB/사용자 생성
#  3. Prisma 스키마 push (테이블 생성)
#  4. api(Node) 백그라운드 실행
#  5. nginx 포그라운드 실행 (8070 cts/system / 8080 cts/layout / /api → 8090)
# ==============================================================================
set -euo pipefail

# emsdk 환경 로드 (potrace-wasm 빌드용 emcc 를 PATH 에 등록)
if [ -f /opt/emsdk/emsdk_env.sh ]; then
  # shellcheck disable=SC1091
  source /opt/emsdk/emsdk_env.sh >/dev/null 2>&1 || true
fi

PG_BIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | head -1)"
PG_DATA="/var/lib/postgresql/data"
PG_PORT="${PG_PORT:-5432}"

DB_USER="${DB_USER:-publix}"
DB_PASSWORD="${DB_PASSWORD:-publix}"
DB_NAME="${DB_NAME:-publix}"

export DATABASE_URL="${DATABASE_URL:-postgresql://${DB_USER}:${DB_PASSWORD}@127.0.0.1:${PG_PORT}/${DB_NAME}}"

log() { echo "[entrypoint] $*"; }

# ── 1. PostgreSQL 기동 ────────────────────────────────────────────────────────
start_postgres() {
  # 최초 실행 시 데이터 디렉터리 초기화
  if [ ! -s "${PG_DATA}/PG_VERSION" ]; then
    log "PostgreSQL 데이터 디렉터리 초기화 (${PG_DATA})"
    mkdir -p "${PG_DATA}"
    chown -R postgres:postgres "${PG_DATA}"
    su postgres -s /bin/bash -c \
      "${PG_BIN}/initdb -D ${PG_DATA} --auth=trust --auth-host=trust --auth-local=trust"
  fi

  chown -R postgres:postgres "${PG_DATA}"

  # 재시작 시 잔여 postmaster.pid 정리
  if [ -f "${PG_DATA}/postmaster.pid" ] && ! su postgres -s /bin/bash -c "${PG_BIN}/pg_ctl -D ${PG_DATA} status" >/dev/null 2>&1; then
    log "잔여 postmaster.pid 정리"
    rm -f "${PG_DATA}/postmaster.pid"
  fi

  log "PostgreSQL 기동 (127.0.0.1:${PG_PORT})"
  su postgres -s /bin/bash -c \
    "${PG_BIN}/pg_ctl -D ${PG_DATA} -l ${PG_DATA}/postgres.log \
       -o '-p ${PG_PORT} -c listen_addresses=127.0.0.1 -c unix_socket_directories=/var/run/postgresql' start"

  # 준비될 때까지 대기
  local retries=30
  until su postgres -s /bin/bash -c "${PG_BIN}/pg_isready -h 127.0.0.1 -p ${PG_PORT}" >/dev/null 2>&1; do
    retries=$((retries - 1))
    if [ "${retries}" -le 0 ]; then
      log "PostgreSQL 준비 시간 초과"
      exit 1
    fi
    sleep 1
  done
  log "PostgreSQL 준비 완료"
}

# ── 2. DB/사용자 생성 ────────────────────────────────────────────────────────
ensure_database() {
  local PSQL="${PG_BIN}/psql -h 127.0.0.1 -p ${PG_PORT} -v ON_ERROR_STOP=1"

  if ! su postgres -s /bin/bash -c "${PSQL} -tAc \"SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'\"" | grep -q 1; then
    log "DB 사용자 생성 (${DB_USER})"
    su postgres -s /bin/bash -c "${PSQL} -c \"CREATE USER ${DB_USER} WITH PASSWORD '${DB_PASSWORD}' SUPERUSER;\""
  fi

  if ! su postgres -s /bin/bash -c "${PSQL} -tAc \"SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'\"" | grep -q 1; then
    log "DB 생성 (${DB_NAME})"
    su postgres -s /bin/bash -c "${PSQL} -c \"CREATE DATABASE ${DB_NAME} OWNER ${DB_USER};\""
  fi
}

# ── 3. Prisma 스키마 push ────────────────────────────────────────────────────
push_schema() {
  log "Prisma 스키마 push"
  cd /app
  pnpm -F @publix/cts-db db:push
}

# ── 4. api 실행 ──────────────────────────────────────────────────────────────
start_api() {
  log "api 실행 (포트 ${PORT:-8090})"
  cd /app
  node apps/cts/api/dist/app.js &
  API_PID=$!
  log "api PID=${API_PID}"
}

# ── 5. nginx 실행 ────────────────────────────────────────────────────────────
start_nginx() {
  log "nginx 실행 (8070 cts/system / 8080 cts/layout)"
  nginx -g 'daemon off;' &
  NGINX_PID=$!
}

cleanup() {
  log "종료 신호 수신 — 정리 중"
  [ -n "${API_PID:-}" ] && kill "${API_PID}" 2>/dev/null || true
  [ -n "${NGINX_PID:-}" ] && kill "${NGINX_PID}" 2>/dev/null || true
  su postgres -s /bin/bash -c "${PG_BIN}/pg_ctl -D ${PG_DATA} stop -m fast" 2>/dev/null || true
  exit 0
}
trap cleanup SIGTERM SIGINT

start_postgres
ensure_database
push_schema
start_api
start_nginx

# nginx 또는 api 가 종료되면 자동 재시작 (데모용 감독 루프)
#  - 일시적 크래시에도 데모가 유지되도록 함
#  - 크래시 원인은 stdout(도커 로그)에 그대로 노출됨
log "기동 완료 — api:${PORT:-8090} / cts/system:8070 / cts/layout:8080"
while true; do
  if ! kill -0 "${API_PID}" 2>/dev/null; then
    log "api 프로세스 종료 감지 — 재시작"
    node apps/cts/api/dist/app.js &
    API_PID=$!
  fi
  if ! kill -0 "${NGINX_PID}" 2>/dev/null; then
    log "nginx 프로세스 종료 감지 — 재시작"
    nginx -g 'daemon off;' &
    NGINX_PID=$!
  fi
  sleep 2
done
