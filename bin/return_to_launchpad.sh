#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

default_artemis_home() {
  if [[ -n "${ARTEMIS_HOME:-}" ]]; then
    printf '%s\n' "$ARTEMIS_HOME"
  elif [[ -n "${HOME:-}" && "$HOME" != "/root" ]]; then
    printf '%s\n' "$HOME"
  elif getent passwd artemis >/dev/null 2>&1; then
    getent passwd artemis | cut -d: -f6
  else
    printf '%s\n' "${HOME:-.}"
  fi
}

export ARTEMIS_HOME="$(default_artemis_home)"
export LAUNCHPAD_DIR="${LAUNCHPAD_DIR:-$ARTEMIS_HOME/launchpad}"
LAUNCHPAD_START_SCRIPT="${LAUNCHPAD_START_SCRIPT:-$LAUNCHPAD_DIR/start_launchpad.sh}"
LAUNCHPAD_HOST="${LAUNCHPAD_HOST:-127.0.0.1}"
LAUNCHPAD_PORT="${LAUNCHPAD_PORT:-8764}"
LAUNCHPAD_TIMEOUT_SECONDS="${LAUNCHPAD_TIMEOUT_SECONDS:-10}"
LAUNCHPAD_BROWSER_TIMEOUT_SECONDS="${LAUNCHPAD_BROWSER_TIMEOUT_SECONDS:-10}"
LAUNCHPAD_UI_READY_TIMEOUT_SECONDS="${LAUNCHPAD_UI_READY_TIMEOUT_SECONDS:-12}"
LAUNCHPAD_BROWSER_SETTLE_SECONDS="${LAUNCHPAD_BROWSER_SETTLE_SECONDS:-0.5}"
ARTEMIS_HOUSTON_ROOT="${ARTEMIS_HOUSTON_ROOT:-/data/artemis/houston}"
HOUSTON_DATA_DIR="${HOUSTON_DATA_DIR:-$ARTEMIS_HOUSTON_ROOT/data}"
LAUNCHPAD_STATE_DIR="${LAUNCHPAD_STATE_DIR:-$HOUSTON_DATA_DIR/launchpad}"
LAUNCHPAD_CHROMIUM_PROFILE_DIR="${LAUNCHPAD_CHROMIUM_PROFILE_DIR:-$LAUNCHPAD_STATE_DIR/chromium-profile}"
TRANSITION_PYTHON_BIN="${TRANSITION_PYTHON_BIN:-${PYTHON_BIN:-python3}}"
TRANSITION_READY_SECONDS="${TRANSITION_READY_SECONDS:-0.25}"
TRANSITION_PID=""
RETURN_PAGE="${1:-}"

cleanup() {
  if [[ -n "$TRANSITION_PID" ]] && kill -0 "$TRANSITION_PID" 2>/dev/null; then
    kill "$TRANSITION_PID" 2>/dev/null || true
    wait "$TRANSITION_PID" 2>/dev/null || true
  fi
}

trap cleanup EXIT

wait_for_port() {
  local host="$1"
  local port="$2"
  local timeout_seconds="$3"
  local deadline=$((SECONDS + timeout_seconds))
  while (( SECONDS < deadline )); do
    if (echo >"/dev/tcp/$host/$port") >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.1
  done
  return 1
}

wait_for_browser() {
  local profile_dir="$1"
  local timeout_seconds="$2"
  local deadline=$((SECONDS + timeout_seconds))
  while (( SECONDS < deadline )); do
    if pgrep -f -- "--user-data-dir=${profile_dir}" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.1
  done
  return 1
}

wait_for_ui_ready() {
  local host="$1"
  local port="$2"
  local timeout_seconds="$3"
  "$TRANSITION_PYTHON_BIN" - "$host" "$port" "$timeout_seconds" <<'PY'
import json
import sys
import time
from urllib.error import URLError
from urllib.request import urlopen

host = sys.argv[1]
port = sys.argv[2]
timeout_seconds = float(sys.argv[3])
deadline = time.monotonic() + timeout_seconds
url = f"http://{host}:{port}/api/ui-ready"

while time.monotonic() < deadline:
    try:
        with urlopen(url, timeout=1.0) as response:
            payload = json.loads(response.read().decode("utf-8"))
            if isinstance(payload, dict) and payload.get("ready") is True:
                raise SystemExit(0)
    except (URLError, TimeoutError, ValueError, json.JSONDecodeError):
        pass
    time.sleep(0.1)

raise SystemExit(1)
PY
}

notify_launchpad_handoff_complete() {
  local host="$1"
  local port="$2"
  "$TRANSITION_PYTHON_BIN" - "$host" "$port" "${3:-}" <<'PY'
import json
import sys
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

host = sys.argv[1]
port = sys.argv[2]
url = f"http://{host}:{port}/api/footswitch/handoff/complete"
request = Request(
    url,
    data=json.dumps({"page": sys.argv[3]}).encode(),
    headers={"Content-Type": "application/json"},
    method="POST",
)

try:
    with urlopen(request, timeout=1.5) as response:
        if response.status >= 400:
            raise SystemExit(1)
except (HTTPError, URLError, TimeoutError, OSError):
    raise SystemExit(1)
PY
}

restore_launchpad_audio() {
  local host="$1"
  local port="$2"
  "$TRANSITION_PYTHON_BIN" - "$host" "$port" <<'PY'
import json
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

url = f"http://{sys.argv[1]}:{sys.argv[2]}/api/audio/restore-launchpad"
for attempt in range(3):
    try:
        request = Request(url, data=b"{}", headers={"Content-Type": "application/json"}, method="POST")
        with urlopen(request, timeout=5.0) as response:
            payload = json.loads(response.read().decode("utf-8"))
            if payload.get("ok") is True:
                raise SystemExit(0)
            print(f"Launchpad audio restore incomplete: {payload}", file=sys.stderr)
    except (HTTPError, URLError, TimeoutError, OSError, ValueError) as exc:
        print(f"Launchpad audio restore failed: {exc}", file=sys.stderr)
    if attempt < 2:
        time.sleep(0.3)
raise SystemExit(1)
PY
}

start_transition_screen() {
  if [[ ! -n "${DISPLAY:-}" && ! -n "${WAYLAND_DISPLAY:-}" ]]; then
    return 0
  fi
  if ! command -v "$TRANSITION_PYTHON_BIN" >/dev/null 2>&1; then
    return 0
  fi
  "$TRANSITION_PYTHON_BIN" "$SCRIPT_DIR/launch/loading_screen.py" \
    --title "Launchpad" \
    --message "Returning to Launchpad" >/dev/null 2>&1 &
  TRANSITION_PID="$!"
  sleep "$TRANSITION_READY_SECONDS"
}

if [[ ! -x "$LAUNCHPAD_START_SCRIPT" ]]; then
  echo "Launchpad start script is missing: $LAUNCHPAD_START_SCRIPT" >&2
  exit 1
fi

start_transition_screen

# Stop watching Houston before its browser and backend are terminated. Audio
# restoration can take longer than Launchpad's heartbeat timeout, so waiting
# until the end of the handoff makes an intentional close look like a crash.
if notify_launchpad_handoff_complete "$LAUNCHPAD_HOST" "$LAUNCHPAD_PORT" "$RETURN_PAGE" >/dev/null 2>&1; then
  RETURN_PAGE=""
fi

"$SCRIPT_DIR/kill.sh" >/dev/null 2>&1 || true

if ! wait_for_port "$LAUNCHPAD_HOST" "$LAUNCHPAD_PORT" 1; then
  LAUNCHPAD_HOST="$LAUNCHPAD_HOST" \
  LAUNCHPAD_PORT="$LAUNCHPAD_PORT" \
  LAUNCHPAD_CHROMIUM_PROFILE_DIR="$LAUNCHPAD_CHROMIUM_PROFILE_DIR" \
  "$LAUNCHPAD_START_SCRIPT" >/dev/null 2>&1 &
fi

if ! wait_for_port "$LAUNCHPAD_HOST" "$LAUNCHPAD_PORT" "$LAUNCHPAD_TIMEOUT_SECONDS"; then
  echo "Launchpad failed to start on ${LAUNCHPAD_HOST}:${LAUNCHPAD_PORT}." >&2
  exit 1
fi

if ! restore_launchpad_audio "$LAUNCHPAD_HOST" "$LAUNCHPAD_PORT"; then
  echo "Launchpad audio could not be restored." >&2
  exit 1
fi

notify_launchpad_handoff_complete "$LAUNCHPAD_HOST" "$LAUNCHPAD_PORT" "$RETURN_PAGE" >/dev/null 2>&1 || true

# A recovery request from the embedded updater can stage a one-boot profile
# after Houston inherited its environment. Wait for the browser it selected.
repair_profile="${XDG_RUNTIME_DIR:-/run/user/$UID}/artemis-repair/browser"
if [[ -d "$repair_profile" ]]; then
  LAUNCHPAD_CHROMIUM_PROFILE_DIR="$(readlink -f "$repair_profile")"
fi

if wait_for_browser "$LAUNCHPAD_CHROMIUM_PROFILE_DIR" "$LAUNCHPAD_BROWSER_TIMEOUT_SECONDS" \
  && wait_for_ui_ready "$LAUNCHPAD_HOST" "$LAUNCHPAD_PORT" "$LAUNCHPAD_UI_READY_TIMEOUT_SECONDS"; then
  sleep "$LAUNCHPAD_BROWSER_SETTLE_SECONDS"
else
  # Keep the transition up longer if Launchpad never confirms its first live paint.
  sleep 4.5
fi
cleanup
trap - EXIT
