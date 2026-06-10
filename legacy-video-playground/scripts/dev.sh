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
    fail "Commande manquante: ${cmd}. ${hint}"
  fi
}

port_busy() {
  local port="$1"
  lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1
}

# PIDs en écoute sur le port (plusieurs formes lsof pour macOS / IPv4 / IPv6).
pids_listening_on_port() {
  local port="$1"
  {
    lsof -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null
    lsof -nP -iTCP:"127.0.0.1:$port" -sTCP:LISTEN -t 2>/dev/null
    lsof -nP -iTCP:"[::1]:$port" -sTCP:LISTEN -t 2>/dev/null
    # Secours : parser la sortie complète (certaines configs ne remontent pas -t comme prévu)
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

# Secours : uvicorn --reload (parent + enfant) ou autre processus qui ne disparaît pas au premier kill.
pkill_port_fallback() {
  local port="$1"
  local label="$2"
  case "$label" in
    backend)
      # [u]vicorn évite que pkill ne matche la ligne de commande pkill elle-même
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

# Libère un port en arrêtant les processus en écoute (SIGTERM puis SIGKILL, retries, pkill secours).
free_port() {
  local port="$1"
  local label="$2"

  if ! port_busy "$port"; then
    return 0
  fi

  warn "Le port ${port} est occupé (${label}). Arrêt des processus en écoute pour pouvoir relancer…"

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
      ok "Port ${port} libéré (${label}). Relance du service…"
      return 0
    fi

    if [[ "$round" -lt 3 ]]; then
      warn "Toujours occupé (tentative ${round}/3), nouvel essai…"
    fi
  done

  if wait_port_free "$port" 20; then
    ok "Port ${port} libéré (${label}). Relance du service…"
    return 0
  fi

  printf '\n' >&2
  warn "Diagnostic (processus sur le port ${port}) :" >&2
  lsof -nP -iTCP:"$port" 2>/dev/null | head -n 20 >&2 || true
  printf '\n' >&2
  fail "Impossible de libérer le port ${port}. Si un autre utilisateur ou root tient le port, ferme l’app ou lance : sudo lsof -nP -iTCP:${port} -sTCP:LISTEN puis sudo kill -9 <PID>"
}

wait_for_url() {
  local url="$1"
  local label="$2"
  local attempts=60
  local i

  for ((i = 1; i <= attempts; i++)); do
    if curl -fsS "$url" >/dev/null 2>&1; then
      ok "${label} prêt sur ${url}"
      return 0
    fi
    sleep 1
  done

  warn "${label} n'a pas répondu à temps. Vérifie ${RUN_DIR}."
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

require_command python3 "Installe Python 3 puis relance le script."
require_command npm "Installe Node.js / npm puis relance le script."
require_command curl "curl est requis pour vérifier les services."
require_command lsof "lsof est requis pour vérifier les ports."

if ! command -v ffmpeg >/dev/null 2>&1; then
  warn "ffmpeg n'est pas installé. Le pipeline ne pourra pas extraire l'audio ni exporter les clips."
fi

if ! command -v codex >/dev/null 2>&1; then
  warn "codex n'est pas installé. Le provider highlights 'codex_cli' sera indisponible."
fi

# Par défaut : libère 8000 / 5173 (arrêt des processus en écoute) puis relance.
# Mode strict (ex. CI) : AUTO_SHORT_STRICT_PORTS=1 → erreur si occupé, sans tuer de processus.
if [[ "${AUTO_SHORT_STRICT_PORTS:-0}" == "1" ]]; then
  if port_busy "$BACKEND_PORT"; then
    fail "Le port ${BACKEND_PORT} est déjà utilisé (mode strict). Libère-le ou relance sans AUTO_SHORT_STRICT_PORTS=1."
  fi
  if port_busy "$FRONTEND_PORT"; then
    fail "Le port ${FRONTEND_PORT} est déjà utilisé (mode strict). Libère-le ou relance sans AUTO_SHORT_STRICT_PORTS=1."
  fi
else
  free_port "$BACKEND_PORT" "backend"
  free_port "$FRONTEND_PORT" "frontend"
fi

mkdir -p "$RUN_DIR"

if [[ ! -f "$BACKEND_DIR/.env" && -f "$BACKEND_DIR/.env.example" ]]; then
  cp "$BACKEND_DIR/.env.example" "$BACKEND_DIR/.env"
  ok "backend/.env créé depuis .env.example"
fi

if [[ ! -f "$FRONTEND_DIR/.env.local" && -f "$FRONTEND_DIR/.env.example" ]]; then
  cp "$FRONTEND_DIR/.env.example" "$FRONTEND_DIR/.env.local"
  ok "frontend/.env.local créé depuis .env.example"
fi

if [[ ! -x "$BACKEND_DIR/.venv/bin/python" ]]; then
  info "Création de l'environnement virtuel backend"
  python3 -m venv "$BACKEND_DIR/.venv"
fi

if [[ ! -f "$BACKEND_DIR/.venv/.requirements-installed" || "$BACKEND_DIR/requirements.txt" -nt "$BACKEND_DIR/.venv/.requirements-installed" ]]; then
  info "Installation des dépendances Python"
  "$BACKEND_DIR/.venv/bin/python" -m pip install --upgrade pip >/dev/null
  "$BACKEND_DIR/.venv/bin/python" -m pip install -r "$BACKEND_DIR/requirements.txt"
  touch "$BACKEND_DIR/.venv/.requirements-installed"
fi

if [[ ! -d "$FRONTEND_DIR/node_modules" || ! -f "$FRONTEND_DIR/node_modules/.deps-installed" || "$FRONTEND_DIR/package-lock.json" -nt "$FRONTEND_DIR/node_modules/.deps-installed" || "$FRONTEND_DIR/package.json" -nt "$FRONTEND_DIR/node_modules/.deps-installed" ]]; then
  info "Installation des dépendances frontend"
  (cd "$FRONTEND_DIR" && npm install)
  touch "$FRONTEND_DIR/node_modules/.deps-installed"
fi

: > "$BACKEND_LOG"
: > "$FRONTEND_LOG"

info "Démarrage du backend"
(
  cd "$BACKEND_DIR"
  exec "$BACKEND_DIR/.venv/bin/python" -m uvicorn app.main:app --reload --host 127.0.0.1 --port "$BACKEND_PORT"
) >>"$BACKEND_LOG" 2>&1 &
BACKEND_PID=$!

info "Démarrage du frontend"
(
  cd "$FRONTEND_DIR"
  exec npm run dev -- --host 127.0.0.1 --port "$FRONTEND_PORT"
) >>"$FRONTEND_LOG" 2>&1 &
FRONTEND_PID=$!

sleep 2

if ! kill -0 "$BACKEND_PID" >/dev/null 2>&1; then
  fail "Le backend s'est arrêté immédiatement. Consulte ${BACKEND_LOG}."
fi

if ! kill -0 "$FRONTEND_PID" >/dev/null 2>&1; then
  fail "Le frontend s'est arrêté immédiatement. Consulte ${FRONTEND_LOG}."
fi

wait_for_url "$BACKEND_URL/health" "Backend"
wait_for_url "$FRONTEND_URL" "Frontend"

printf '\n'
ok "Application lancée"
printf '   Frontend: %s\n' "$FRONTEND_URL"
printf '   Backend : %s\n' "$BACKEND_URL"
printf '   Swagger : %s/docs\n' "$BACKEND_URL"
printf '   Logs    : %s\n' "$RUN_DIR"
printf '\n'
printf 'Appuie sur Ctrl+C pour arrêter le backend et le frontend.\n\n'

if [[ "${AUTO_SHORT_SKIP_OPEN:-0}" != "1" ]]; then
  open "$FRONTEND_URL" >/dev/null 2>&1 || true
fi

tail -n 20 -f "$BACKEND_LOG" "$FRONTEND_LOG" &
TAIL_PID=$!
wait "$TAIL_PID"
