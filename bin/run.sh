#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
cd "$REPO_ROOT"

PYTHON_BIN="${PYTHON_BIN:-python3}"
API_HOST="${HOUSTON_API_HOST:-127.0.0.1}"
API_PORT="${HOUSTON_API_PORT:-8765}"
WS_HOST="${HOUSTON_WS_HOST:-127.0.0.1}"
WS_PORT="${HOUSTON_WS_PORT:-8766}"
WS_PATH="${HOUSTON_WS_PATH:-/ws}"
ARTEMIS_HOUSTON_ROOT="${ARTEMIS_HOUSTON_ROOT:-/data/artemis/houston}"
DATA_ROOT="${HOUSTON_DATA_DIR:-$ARTEMIS_HOUSTON_ROOT/data}"
RECORDINGS_ROOT="${HOUSTON_RECORDINGS_DIR:-$ARTEMIS_HOUSTON_ROOT/recordings}"
BACKEND_START_TIMEOUT_SECONDS="${HOUSTON_BACKEND_TIMEOUT_SECONDS:-12}"
STARTUP_LOG="${HOUSTON_STARTUP_LOG:-$DATA_ROOT/logs/houston/startup.log}"
BACKEND_LOG="${HOUSTON_BACKEND_LOG:-$DATA_ROOT/logs/houston/backend.log}"
AUDIO_LOG_DIR="${HOUSTON_AUDIO_LOG_DIR:-$DATA_ROOT/logs/houston/audio}"
LOADING_SCREEN_STATUS_FILE="${HOUSTON_LOADING_SCREEN_STATUS_FILE:-$DATA_ROOT/state/houston/loading_screen_status.json}"
LOADING_SCREEN_PID_FILE="${HOUSTON_LOADING_SCREEN_PID_FILE:-$DATA_ROOT/run/houston/loading_screen.pid}"
HOUSTON_UART_STRICT_VALUE="${HOUSTON_UART_STRICT:-1}"

if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  echo "Python interpreter not found: $PYTHON_BIN" >&2
  exit 1
fi

mkdir -p \
  "$DATA_ROOT/NAM" \
  "$DATA_ROOT/IR" \
  "$DATA_ROOT/Downloads" \
  "$DATA_ROOT/logs/houston" \
  "$AUDIO_LOG_DIR" \
  "$RECORDINGS_ROOT" \
  "$(dirname "$BACKEND_LOG")" \
  "$(dirname "$LOADING_SCREEN_STATUS_FILE")" \
  "$(dirname "$LOADING_SCREEN_PID_FILE")"

# Serialize the whole launch before touching firmware, logs, or audio state.
exec 9>"$(dirname "$LOADING_SCREEN_PID_FILE")/session.lock"
if ! flock -n 9; then
  echo "Houston is already running (session lock held)." >&2
  exit 1
fi
# Also protect sessions started by an older launcher without the lock.
for endpoint in "$API_HOST:$API_PORT" "$WS_HOST:$WS_PORT"; do
  if timeout 1 bash -c 'echo >"/dev/tcp/$1/$2"' -- "${endpoint%:*}" "${endpoint##*:}" >/dev/null 2>&1; then
    echo "Houston endpoint already in use: $endpoint; refusing a second launch." >&2
    exit 1
  fi
done


wait_for_port() {
  local host="$1"
  local port="$2"
  local deadline="$3"
  while (( SECONDS < deadline )); do
    if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
      return 1
    fi
    if timeout 1 bash -c 'echo >"/dev/tcp/$1/$2"' -- "$host" "$port" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.1
  done
  return 1
}

cleanup() {
  for child in "${UI_PID:-}" "${AUDIO_PID:-}" "${METERS_PID:-}"; do
    if [[ -n "$child" ]] && kill -0 "$child" 2>/dev/null; then
      kill "$child" 2>/dev/null || true
      wait "$child" 2>/dev/null || true
    fi
  done
  if [[ -n "${BACKEND_PID:-}" ]] && kill -0 "$BACKEND_PID" 2>/dev/null; then
    kill "$BACKEND_PID" 2>/dev/null || true
    wait "$BACKEND_PID" 2>/dev/null || true
  fi

}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

export HOUSTON_LOADING_SCREEN_STATUS_FILE="$LOADING_SCREEN_STATUS_FILE"
export HOUSTON_LOADING_SCREEN_PID_FILE="$LOADING_SCREEN_PID_FILE"
export HOUSTON_DATA_DIR="$DATA_ROOT"
export HOUSTON_MANAGED_STARTUP=1
export HOUSTON_RECORDINGS_DIR="$RECORDINGS_ROOT"
export HOUSTON_SERIAL_PORT="${HOUSTON_SERIAL_PORT:-${HOUSTON_ARTEMIS_UART:-/dev/ttyAMA0}}"
export HOUSTON_SERIAL_BAUDRATE="${HOUSTON_SERIAL_BAUDRATE:-${HOUSTON_ARTEMIS_BAUDRATE:-460800}}"

# This launcher uses the browser loading surface and owns no Tk loading PID.
# Clear the legacy marker only after the session/endpoint guards above pass.
rm -f -- "$LOADING_SCREEN_PID_FILE"
mkdir -p "$(dirname "$STARTUP_LOG")"
"$PYTHON_BIN" -m backend.startup >"$STARTUP_LOG"
startup_event() {
  printf '[startup] timestamp=%s elapsedSeconds=%s stage=%s state=%s\n' "$EPOCHREALTIME" "$SECONDS" "$1" "$2" >>"$STARTUP_LOG"
}

# Chromium and the loading surface do not own UART or JACK. Start them while
# the audio loader retains exclusive ownership of the hardware boot sequence.
startup_event ui started
"$REPO_ROOT/bin/ui.sh" "$@" &
UI_PID="$!"

if [[ "${HOUSTON_SKIP_AUDIO_STACK:-0}" != "1" ]]; then
  startup_event audio started
  timeout --kill-after=2 "${HOUSTON_AUDIO_TIMEOUT_SECONDS:-60}" "$PYTHON_BIN" "$REPO_ROOT/bin/launch/audio_stack.py" --no-loading-screen --defer-meters \
    --status-file "$LOADING_SCREEN_STATUS_FILE" \
    --loading-screen-pid-file "$LOADING_SCREEN_PID_FILE" \
    --log-dir "$AUDIO_LOG_DIR" >>"$STARTUP_LOG" 2>&1 &
  AUDIO_PID="$!"
  audio_result=0
  wait "$AUDIO_PID" || audio_result=$?
  if (( audio_result != 0 )); then
    startup_event audio "failed(exit=$audio_result)"
    if (( audio_result == 124 || audio_result == 137 )); then
      echo "Audio startup exceeded HOUSTON_AUDIO_TIMEOUT_SECONDS. Check $STARTUP_LOG for the unfinished stage." >&2
    fi
    if [[ "${HOUSTON_AUDIO_STRICT:-0}" == "1" || ! "$HOUSTON_UART_STRICT_VALUE" =~ ^(0|false|False|FALSE|no|No|NO|off|Off|OFF)$ ]]; then
      echo "Houston audio startup failed. Check $AUDIO_LOG_DIR/uart-bootstrap.log and $AUDIO_LOG_DIR/uart-command-history.jsonl." >&2
      exit 1
    fi
    echo "Audio stack started with warnings; continuing to backend diagnostics." >&2
  fi
  AUDIO_PID=""
  startup_event audio finished
else
  "$PYTHON_BIN" -c 'from backend.startup import write_status; write_status(engineReady=None, detail="Audio startup was skipped; readiness is unverified.")'
fi

startup_event backend started
"$PYTHON_BIN" -m backend.server \
  --host "$API_HOST" \
  --port "$API_PORT" \
  --ws-host "$WS_HOST" \
  --ws-port "$WS_PORT" \
  --ws-path "$WS_PATH" \
  --data-root "$DATA_ROOT" >"$BACKEND_LOG" 2>&1 &
BACKEND_PID="$!"

deadline=$((SECONDS + BACKEND_START_TIMEOUT_SECONDS))
if ! wait_for_port "$API_HOST" "$API_PORT" "$deadline"; then
  echo "Backend HTTP endpoint failed to start on ${API_HOST}:${API_PORT}. Check $BACKEND_LOG" >&2
  exit 1
fi
if ! wait_for_port "$WS_HOST" "$WS_PORT" "$deadline"; then
  echo "Backend WebSocket endpoint failed to start on ${WS_HOST}:${WS_PORT}. Check $BACKEND_LOG" >&2
  exit 1
fi

startup_event backend ready
echo "Backend ready: http://${API_HOST}:${API_PORT} + ws://${WS_HOST}:${WS_PORT}${WS_PATH}"

if [[ "${HOUSTON_SKIP_AUDIO_STACK:-0}" != "1" ]]; then
  "$PYTHON_BIN" "$REPO_ROOT/bin/launch/audio_stack.py" --meters-only --no-loading-screen \
    --status-file "$AUDIO_LOG_DIR/meter-status.json" --log-dir "$AUDIO_LOG_DIR" >>"$STARTUP_LOG" 2>&1 &
  METERS_PID="$!"
fi
wait "$UI_PID"
