#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=bin/audio_env.sh
. "$SCRIPT_DIR/audio_env.sh"
load_artemis_audio_env

if [[ "${ARTEMIS_GUITARIX_SERVICE_MANAGED:-0}" == "1" ]]; then
  echo "Guitarix is owned by artemis-guitarix@vl1/vl2.service; refusing an unmanaged duplicate." >&2
  exit 2
fi

PORT_A="${HOUSTON_GUITARIX_PORT_A:-7000}"
PORT_B="${HOUSTON_GUITARIX_PORT_B:-7001}"
JACK_NAME_A="${HOUSTON_GUITARIX_JACK_NAME_A:-houston_vl1}"
JACK_NAME_B="${HOUSTON_GUITARIX_JACK_NAME_B:-houston_vl2}"

if ! command -v guitarix >/dev/null 2>&1; then
  echo "guitarix is required but was not found in PATH." >&2
  exit 1
fi

clear_guitarix_state() {
  local config_root gx_config_dir

  config_root="${XDG_CONFIG_HOME:-$HOME/.config}"
  gx_config_dir="$config_root/guitarix"
  [[ -d "$gx_config_dir" ]] || return 0

  find "$gx_config_dir" -maxdepth 1 -type f -name '*_rc' -delete 2>/dev/null || true
  rm -f "$gx_config_dir/banks/scratchpad.gx" 2>/dev/null || true
}

stop_existing_guitarix() {
  [[ "${HOUSTON_RESTART_GUITARIX:-1}" != "0" ]] || return 0

  pkill -TERM -x guitarix 2>/dev/null || true
  for _ in {1..20}; do
    pgrep -x guitarix >/dev/null 2>&1 || return 0
    sleep 0.1
  done
  [[ "${HOUSTON_GUITARIX_STOP_FORCE:-1}" == "0" ]] || pkill -KILL -x guitarix 2>/dev/null || true
}

cleanup() {
  local pid
  for pid in "${GX_PID_A:-}" "${GX_PID_B:-}"; do
    [[ -n "$pid" ]] || continue
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
}

trap cleanup EXIT INT TERM

stop_existing_guitarix
if [[ "${HOUSTON_RESTART_GUITARIX:-1}" != "0" ]]; then
  clear_guitarix_state
fi

guitarix -p "$PORT_A" -n "$JACK_NAME_A" -N -K >/dev/null 2>&1 &
GX_PID_A="$!"
guitarix -p "$PORT_B" -n "$JACK_NAME_B" -N -K >/dev/null 2>&1 &
GX_PID_B="$!"

echo "Guitarix A running on port $PORT_A as $JACK_NAME_A (pid: $GX_PID_A)"
echo "Guitarix B running on port $PORT_B as $JACK_NAME_B (pid: $GX_PID_B)"

wait "$GX_PID_A" "$GX_PID_B"
