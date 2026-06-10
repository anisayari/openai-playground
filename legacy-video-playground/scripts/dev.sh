#!/bin/zsh

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
RUN_DIR="$ROOT_DIR/.run"
BACKEND_LOG="$RUN_DIR/backend.log"
FRONTEND_LOG="$RUN_DIR/frontend.log"
BACKEND_PORT=8000
FRONTEND_PORT=5173
BACKEND_URL="http://127.0.0.1:${BACKEND_PORT}"
FRONTEND_URL="http://127.0.0.1:${FRONTEND_PORT}"

info() {
  printf '▶ %s\n' "$1"
}

ok() {
  printf '✔ %s\n' "$1"
}

warn() {
  printf '⚠ %s\n' "$1"
}

fail() {
  printf '✖ %s\n' "$1" >&2
  exit 1
}

require_command() {
  local cmd="$1"
  local hint="$2"
  if ! command -v "$cmd" >/dev/null 2>&1; then
    fail "Missing command: ${cmd}. ${hint}"
  fi
}

port_busy() {
  local port="$1"
  lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1
}

# PIDs listening on the port (multiple lsof forms for macOS / IPv4 / IPv6).
pids_listening_on_port() {
  local port="$1"
  {
    lsof -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null
    lsof -nP -iTCP:"127.0.0.1:$port" -sTCP:LISTEN -t 2>/dev/null
    lsof -nP -iTCP:"[::1]:$port" -sTCP:LISTEN -t 2>/dev/null
    # Fallback: parse the full output because some setups do not return -t as expected.
    lsof -nP -iTCP:"$port" 2>/dev/null | command awk 'NR>1 && /LISTEN/ { print $2 }'
  } | command sort -u | command grep -E '^[0-9]+$' || true
}

kill_pids_soft_then_hard() {
  local pids="$1"
  local pid
  for pid in $pids; do
    [[ -n "$pid" ]] || continue
    if kill -0 "$pid" >/dev/null 2>&1; then
      kill -15 "$pid" 2>/dev/null || true
    fi
  done
  sleep 2
  for pid in $pids; do
    [[ -n "$pid" ]] || continue
    if kill -0 "$pid" >/dev/null 2>&1; then
      kill -9 "$pid" 2>/dev/null || true
    fi
  done
}

# Fallback for uvicorn --reload (parent + child) or another process that survives the first kill.
pkill_port_fallback() {
  local port="$1"
  local label="$2"
  case "$label" in
    backend)
      # [u]vicorn prevents pkill from matching its own command line.
      pkill -f "[u]vicorn.*--port[[:space:]]*${port}" 2>/dev/null || true
      pkill -f "[u]vicorn.*:${port}" 2>/dev/null || true
      pkill -f "[u]vicorn.*app\.main:app" 2>/dev/null || true
      ;;
    frontend)
      pkill -f "[v]ite.*--port[[:space:]]*${port}" 2>/dev/null || true
      pkill -f "[n]ode.*vite.*${port}" 2>/dev/null || true
      ;;
  esac
}

wait_port_free() {
  local port="$1"
  local max_attempts="${2:-40}"
  local i
  for ((i = 1; i <= max_attempts; i++)); do
    if ! port_busy "$port"; then
      return 0
    fi
    sleep 0.25
  done
  return 1
}

# Free a port by stopping listeners (SIGTERM, then SIGKILL, retries, and pkill fallback).
free_port() {
  local port="$1"
  local label="$2"

  if ! port_busy "$port"; then
    return 0
  fi

  warn "Port ${port} is in use (${label}). Stopping listeners before restarting…"

  local round
  for round in 1 2 3; do
    local pids
    pids=$(pids_listening_on_port "$port" | tr '\n' ' ')

    if [[ -n "$pids" ]]; then
      kill_pids_soft_then_hard "$pids"
    fi

    pkill_port_fallback "$port" "$label"
    sleep 1

    if ! port_busy "$port"; then
      ok "Port ${port} is free (${label}). Restarting the service…"
      return 0
    fi

    if [[ "$round" -lt 3 ]]; then
      warn "Still in use (attempt ${round}/3), retrying…"
    fi
  done

  if wait_port_free "$port" 20; then
    ok "Port ${port} is free (${label}). Restarting the service…"
    return 0
  fi

  printf '\n' >&2
  warn "Diagnostics (processes on port ${port}):" >&2
  lsof -nP -iTCP:"$port" 2>/dev/null | head -n 20 >&2 || true
  printf '\n' >&2
  fail "Unable to free port ${port}. If another user or root owns it, close the app or run: sudo lsof -nP -iTCP:${port} -sTCP:LISTEN then sudo kill -9 <PID>"
}

wait_for_url() {
  local url="$1"
  local label="$2"
  local attempts=60
  local i

  for ((i = 1; i <= attempts; i++)); do
    if curl -fsS "$url" >/dev/null 2>&1; then
      ok "${label} ready at ${url}"
      return 0
    fi
    sleep 1
  done

  warn "${label} did not respond in time. Check ${RUN_DIR}."
  return 1
}

cleanup() {
  local code=$?
  trap - EXIT INT TERM

  if [[ -n "${TAIL_PID:-}" ]] && kill -0 "${TAIL_PID}" >/dev/null 2>&1; then
    kill "${TAIL_PID}" >/dev/null 2>&1 || true
  fi

  if [[ -n "${BACKEND_PID:-}" ]] && kill -0 "${BACKEND_PID}" >/dev/null 2>&1; then
    kill "${BACKEND_PID}" >/dev/null 2>&1 || true
  fi

  if [[ -n "${FRONTEND_PID:-}" ]] && kill -0 "${FRONTEND_PID}" >/dev/null 2>&1; then
    kill "${FRONTEND_PID}" >/dev/null 2>&1 || true
  fi

  wait >/dev/null 2>&1 || true
  exit "$code"
}

trap cleanup EXIT INT TERM

require_command python3 "Install Python 3, then run the script again."
require_command npm "Install Node.js / npm, then run the script again."
require_command curl "curl is required to check services."
require_command lsof "lsof is required to check ports."

if ! command -v ffmpeg >/dev/null 2>&1; then
  warn "ffmpeg is not installed. The pipeline cannot extract audio or export clips."
fi

if ! command -v codex >/dev/null 2>&1; then
  warn "codex is not installed. The 'codex_cli' highlight provider will be unavailable."
fi

# Default: free ports 8000 / 5173 by stopping listeners, then restart.
# Strict mode (for example CI): AUTO_SHORT_STRICT_PORTS=1 fails if occupied without killing processes.
if [[ "${AUTO_SHORT_STRICT_PORTS:-0}" == "1" ]]; then
  if port_busy "$BACKEND_PORT"; then
    fail "Port ${BACKEND_PORT} is already in use (strict mode). Free it or restart without AUTO_SHORT_STRICT_PORTS=1."
  fi
  if port_busy "$FRONTEND_PORT"; then
    fail "Port ${FRONTEND_PORT} is already in use (strict mode). Free it or restart without AUTO_SHORT_STRICT_PORTS=1."
  fi
else
  free_port "$BACKEND_PORT" "backend"
  free_port "$FRONTEND_PORT" "frontend"
fi

mkdir -p "$RUN_DIR"

if [[ ! -f "$BACKEND_DIR/.env" && -f "$BACKEND_DIR/.env.example" ]]; then
  cp "$BACKEND_DIR/.env.example" "$BACKEND_DIR/.env"
  ok "Created backend/.env from .env.example"
fi

if [[ ! -f "$FRONTEND_DIR/.env.local" && -f "$FRONTEND_DIR/.env.example" ]]; then
  cp "$FRONTEND_DIR/.env.example" "$FRONTEND_DIR/.env.local"
  ok "Created frontend/.env.local from .env.example"
fi

if [[ ! -x "$BACKEND_DIR/.venv/bin/python" ]]; then
  info "Creating the backend virtual environment"
  python3 -m venv "$BACKEND_DIR/.venv"
fi

if [[ ! -f "$BACKEND_DIR/.venv/.requirements-installed" || "$BACKEND_DIR/requirements.txt" -nt "$BACKEND_DIR/.venv/.requirements-installed" ]]; then
  info "Installing Python dependencies"
  "$BACKEND_DIR/.venv/bin/python" -m pip install --upgrade pip >/dev/null
  "$BACKEND_DIR/.venv/bin/python" -m pip install -r "$BACKEND_DIR/requirements.txt"
  touch "$BACKEND_DIR/.venv/.requirements-installed"
fi

if [[ ! -d "$FRONTEND_DIR/node_modules" || ! -f "$FRONTEND_DIR/node_modules/.deps-installed" || "$FRONTEND_DIR/package-lock.json" -nt "$FRONTEND_DIR/node_modules/.deps-installed" || "$FRONTEND_DIR/package.json" -nt "$FRONTEND_DIR/node_modules/.deps-installed" ]]; then
  info "Installing frontend dependencies"
  (cd "$FRONTEND_DIR" && npm install)
  touch "$FRONTEND_DIR/node_modules/.deps-installed"
fi

: > "$BACKEND_LOG"
: > "$FRONTEND_LOG"

info "Starting the backend"
(
  cd "$BACKEND_DIR"
  exec "$BACKEND_DIR/.venv/bin/python" -m uvicorn app.main:app --reload --host 127.0.0.1 --port "$BACKEND_PORT"
) >>"$BACKEND_LOG" 2>&1 &
BACKEND_PID=$!

info "Starting the frontend"
(
  cd "$FRONTEND_DIR"
  exec npm run dev -- --host 127.0.0.1 --port "$FRONTEND_PORT"
) >>"$FRONTEND_LOG" 2>&1 &
FRONTEND_PID=$!

sleep 2

if ! kill -0 "$BACKEND_PID" >/dev/null 2>&1; then
  fail "The backend stopped immediately. Check ${BACKEND_LOG}."
fi

if ! kill -0 "$FRONTEND_PID" >/dev/null 2>&1; then
  fail "The frontend stopped immediately. Check ${FRONTEND_LOG}."
fi

wait_for_url "$BACKEND_URL/health" "Backend"
wait_for_url "$FRONTEND_URL" "Frontend"

printf '\n'
ok "Application started"
printf '   Frontend: %s\n' "$FRONTEND_URL"
printf '   Backend : %s\n' "$BACKEND_URL"
printf '   Swagger : %s/docs\n' "$BACKEND_URL"
printf '   Logs    : %s\n' "$RUN_DIR"
printf '\n'
printf 'Press Ctrl+C to stop the backend and frontend.\n\n'

if [[ "${AUTO_SHORT_SKIP_OPEN:-0}" != "1" ]]; then
  open "$FRONTEND_URL" >/dev/null 2>&1 || true
fi

tail -n 20 -f "$BACKEND_LOG" "$FRONTEND_LOG" &
TAIL_PID=$!
wait "$TAIL_PID"
