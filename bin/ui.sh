#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
cd "$REPO_ROOT"
UI_DIR="$REPO_ROOT/ui"
DIST_DIR="$UI_DIR/dist"

PYTHON_BIN="${PYTHON_BIN:-python3}"
UI_HOST="${HOUSTON_UI_HOST:-127.0.0.1}"
UI_PORT="${HOUSTON_UI_PORT:-5173}"
UI_URL="${HOUSTON_UI_URL:-http://${UI_HOST}:${UI_PORT}}"
SERVER_START_TIMEOUT_SECONDS="${HOUSTON_UI_SERVER_TIMEOUT_SECONDS:-10}"
SERVER_LOG="${HOUSTON_UI_SERVER_LOG:-$REPO_ROOT/data/logs/ui-http.log}"
HOUSTON_DATA_DIR="${HOUSTON_DATA_DIR:-/data/artemis/houston/data}"
CHROMIUM_PROFILE_DIR="${HOUSTON_CHROMIUM_PROFILE_DIR:-$HOUSTON_DATA_DIR/houston-chromium-profile}"

find_chromium() {
  local candidate

  if [[ -n "${CHROMIUM_BIN:-}" ]] && command -v "$CHROMIUM_BIN" >/dev/null 2>&1; then
    printf '%s\n' "$CHROMIUM_BIN"
    return 0
  fi

  for candidate in chromium chromium-browser google-chrome google-chrome-stable; do
    if command -v "$candidate" >/dev/null 2>&1; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done

  return 1
}

wait_for_server() {
  local deadline=$((SECONDS + SERVER_START_TIMEOUT_SECONDS))
  while (( SECONDS < deadline )); do
    if [[ -n "${UI_SERVER_PID:-}" ]] && ! kill -0 "$UI_SERVER_PID" 2>/dev/null; then
      return 1
    fi
    if timeout 1 bash -c 'echo >"/dev/tcp/$1/$2"' -- "$UI_HOST" "$UI_PORT" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.1
  done
  return 1
}

process_uses_chromium_profile() {
  "$PYTHON_BIN" "$SCRIPT_DIR/launch/chromium_profile.py" "$CHROMIUM_PROFILE_DIR"
}

remove_stale_chromium_singletons() {
  local singleton

  # Chromium leaves these behind after a crash, power loss, or hostname
  # change. Never remove them while this profile is owned by a live process.
  if process_uses_chromium_profile; then
    return 0
  fi

  for singleton in SingletonCookie SingletonLock SingletonSocket; do
    rm -f -- "$CHROMIUM_PROFILE_DIR/$singleton"
  done
}

if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  echo "Python interpreter not found: $PYTHON_BIN" >&2
  exit 1
fi

CHROMIUM_CMD="$(find_chromium || true)"
if [[ -z "$CHROMIUM_CMD" ]]; then
  echo "No Chromium binary found. Set CHROMIUM_BIN to override." >&2
  exit 1
fi

if [[ ! -f "$DIST_DIR/index.html" ]]; then
  echo "Prebuilt Houston UI is missing: $DIST_DIR/index.html" >&2
  echo "Run $REPO_ROOT/main.sh build before launching Houston." >&2
  exit 1
fi

UI_CACHE_BUST="$(stat -c %Y "$DIST_DIR/index.html")"
UI_LAUNCH_URL="${UI_URL%/}/?v=${UI_CACHE_BUST}"
if [[ "${HOUSTON_MANAGED_STARTUP:-0}" == "1" ]]; then
  UI_LAUNCH_URL="${UI_LAUNCH_URL}&startup=1"
  if [[ "${HOUSTON_BOOT_RELEASE:-0}" == "1" ]]; then
    UI_LAUNCH_URL="${UI_LAUNCH_URL}&releaseNotes=1"
  fi
fi

mkdir -p "$(dirname "$SERVER_LOG")"
mkdir -p "$CHROMIUM_PROFILE_DIR"
exec 8>"$CHROMIUM_PROFILE_DIR/houston-ui.lock"
if ! flock -n 8; then
  echo "Houston UI is already running (profile launch lock held)." >&2
  exit 1
fi
if process_uses_chromium_profile; then
  echo "Houston Chromium profile is already in use; refusing a second UI." >&2
  exit 1
fi
if timeout 1 bash -c 'echo >"/dev/tcp/$1/$2"' -- "$UI_HOST" "$UI_PORT" >/dev/null 2>&1; then
  echo "Houston UI endpoint already in use: $UI_HOST:$UI_PORT." >&2
  exit 1
fi
remove_stale_chromium_singletons

cleanup() {
  if [[ -n "${CHROMIUM_PID:-}" ]] && kill -0 "$CHROMIUM_PID" 2>/dev/null; then
    kill "$CHROMIUM_PID" 2>/dev/null || true
    wait "$CHROMIUM_PID" 2>/dev/null || true
  fi
  if [[ -n "${UI_SERVER_PID:-}" ]] && kill -0 "$UI_SERVER_PID" 2>/dev/null; then
    kill "$UI_SERVER_PID" 2>/dev/null || true
    wait "$UI_SERVER_PID" 2>/dev/null || true
  fi
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"$PYTHON_BIN" -m bin.launch.ui_server "$UI_PORT" --bind "$UI_HOST" --directory "$DIST_DIR" >"$SERVER_LOG" 2>&1 &
UI_SERVER_PID="$!"

if ! wait_for_server; then
  echo "UI HTTP server failed to start on $UI_HOST:$UI_PORT. Check $SERVER_LOG" >&2
  exit 1
fi

CHROMIUM_FLAGS=(
  --kiosk
  --start-fullscreen
  --no-first-run
  --disable-translate
  --disable-features=Translate,MediaRouter,OptimizationHints
  --disk-cache-size=1
  --media-cache-size=1
  --overscroll-history-navigation=0
  --password-store=basic
  "--user-data-dir=$CHROMIUM_PROFILE_DIR"
)

if [[ "${HOUSTON_SMOKE_TRACE:-0}" == "1" ]]; then
  CHROMIUM_FLAGS+=(--remote-debugging-address=127.0.0.1 --remote-debugging-port=9222)
fi

if [[ -n "${WAYLAND_DISPLAY:-}" ]]; then
  CHROMIUM_FLAGS+=(--ozone-platform=wayland --enable-features=UseOzonePlatform)
fi

BROWSER=("$CHROMIUM_CMD")
SHUTTLE_SOCKET="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/artemis-shuttle-display.sock"
if [[ -S "$SHUTTLE_SOCKET" ]]; then
  BROWSER=(node "$SCRIPT_DIR/launch/shuttle-browser.mjs" "$SHUTTLE_SOCKET" "$CHROMIUM_CMD")
fi
"${BROWSER[@]}" "${CHROMIUM_FLAGS[@]}" "$UI_LAUNCH_URL" "$@" &
CHROMIUM_PID="$!"
wait "$CHROMIUM_PID"
