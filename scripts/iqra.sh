#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Iqra Academy portal — local operations CLI.
#
#   ./scripts/iqra.sh <command> [args]
#
#   install            install locked dependencies including the certificate renderer
#   start              start the server in the background (PID file + log file)
#   stop               stop the background server (graceful SIGTERM)
#   restart            stop (if running) then start
#   status             show PID / health / readiness
#   health             hit /api/health and /api/ready
#   logs               tail the server log file
#   backup             create a consistent DB backup -> data/backups/
#   restore <file.db>  restore the DB from a backup (server must be stopped)
#   prune              apply backup retention (keep newest N)
#   migrate            apply schema + additive migrations
#   import <file.json> import an official export (idempotent)
#   test               run unit tests + DB integrity verification
#   package            build the versioned deployment archive + checksums
#
# Loads app/.env when present. Never prints secret values.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

# ── Load the env file (default app/.env) without echoing secrets ─────────────
# Set ENV_FILE to point at another env file (e.g. data-acceptance/acceptance.env
# for the client acceptance environment). An explicit environment override on the
# command line WINS, so a demo or one-off migration can redirect DATA_DIR/PORT.
ENV_FILE="${ENV_FILE:-.env}"
_PRE_DATA_DIR="${DATA_DIR:-}"; _PRE_PORT="${PORT:-}"; _PRE_HOST="${HOST:-}"
if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1091
  . "./$ENV_FILE"
  set +a
fi
[ -n "$_PRE_DATA_DIR" ] && DATA_DIR="$_PRE_DATA_DIR"
[ -n "$_PRE_PORT" ] && PORT="$_PRE_PORT"
[ -n "$_PRE_HOST" ] && HOST="$_PRE_HOST"

PORT="${PORT:-3000}"
HOST="${HOST:-127.0.0.1}"
DATA_DIR_ABS="${DATA_DIR:-$APP_DIR/data}"
case "$DATA_DIR_ABS" in /*) : ;; *) DATA_DIR_ABS="$APP_DIR/${DATA_DIR_ABS#./}" ;; esac
PID_FILE="$DATA_DIR_ABS/iqra.pid"
LOG_FILE="$DATA_DIR_ABS/iqra.log"
BASE="http://$HOST:$PORT"
KEEP="${BACKUP_KEEP:-14}"

mkdir -p "$DATA_DIR_ABS"

is_running() { [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; }

cmd_start() {
  if is_running; then echo "… التطبيق يعمل بالفعل (PID $(cat "$PID_FILE"))."; return 0; fi
  : > "$LOG_FILE"
  echo "… بدء التشغيل على $BASE (السجل: $LOG_FILE)"
  nohup node server/index.js >>"$LOG_FILE" 2>&1 &
  echo $! > "$PID_FILE"
  for _ in $(seq 1 50); do
    if curl -sf "$BASE/api/health" >/dev/null 2>&1; then echo "✓ يعمل (PID $(cat "$PID_FILE"))."; return 0; fi
    sleep 0.2
  done
  echo "✗ لم يستجب الخادم. راجع السجل:"; tail -n 20 "$LOG_FILE"; return 1
}

cmd_stop() {
  if ! is_running; then echo "… لا يوجد تطبيق يعمل."; return 0; fi
  local pid; pid="$(cat "$PID_FILE")"
  kill -TERM "$pid" 2>/dev/null || true
  for _ in $(seq 1 50); do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done
  if kill -0 "$pid" 2>/dev/null; then echo "… مهلة الإيقاف انتهت، إنهاء قسري."; kill -KILL "$pid" 2>/dev/null || true; fi
  rm -f "$PID_FILE"
  echo "✓ أُوقف التطبيق."
}

cmd_health() {
  echo "— /api/health —"; curl -s -o /dev/null -w "HTTP %{http_code}\n" "$BASE/api/health" || true
  curl -s "$BASE/api/health" || true; echo
  echo "— /api/ready —"; curl -s "$BASE/api/ready" || true; echo
}

cmd_status() {
  if is_running; then echo "الحالة: يعمل (PID $(cat "$PID_FILE")) على $BASE"; cmd_health
  else echo "الحالة: متوقف."; fi
}

cmd_test() { npm run verify && npm test; }

cmd_package() { node ../recovery/scripts/local-release.mjs; }

cmd_demo() { node scripts/demo.mjs; }

case "${1:-}" in
  install)  shift || true; npm ci --include=dev ;;
  start)    cmd_start ;;
  stop)     cmd_stop ;;
  restart)  cmd_stop || true; cmd_start ;;
  status)   cmd_status ;;
  health)   cmd_health ;;
  logs)     tail -n "${2:-40}" "$LOG_FILE" ;;
  backup)   node scripts/backup.mjs "${2:-}" ;;
  restore)  node scripts/restore.mjs "${2:?مسار النسخة الاحتياطية مطلوب}" ;;
  prune)    node scripts/prune-backups.mjs --keep "$KEEP" ;;
  migrate)  node scripts/migrate.mjs ;;
  import)   node scripts/import-backup.mjs "${2:?مسار ملف التصدير مطلوب}" ;;
  backfill) node scripts/backfill-presnapshot.mjs "${2:-}" ;;
  test)     cmd_test ;;
  package)  cmd_package ;;
  demo)     cmd_demo ;;
  help)     echo "الاستخدام: ./scripts/iqra.sh {install|start|stop|restart|status|health|logs|backup|restore <db>|prune|migrate|import <json>|backfill <json>|test|package|demo}" ;;
  *) echo "الاستخدام: ./scripts/iqra.sh {install|start|stop|restart|status|health|logs|backup|restore <db>|prune|migrate|import <json>|backfill <json>|test|package|demo}"; exit 2 ;;
esac
