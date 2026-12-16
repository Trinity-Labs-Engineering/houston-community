#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=bin/audio_env.sh
. "$SCRIPT_DIR/audio_env.sh"
load_artemis_audio_env

REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
DIST_DIR="$REPO_ROOT/ui/dist"
UI_HOST="${HOUSTON_UI_HOST:-127.0.0.1}"
UI_PORT="${HOUSTON_UI_PORT:-5173}"
UI_URL="${HOUSTON_UI_URL:-http://${UI_HOST}:${UI_PORT}}"
HOUSTON_DATA_DIR="${HOUSTON_DATA_DIR:-/data/artemis/houston/data}"
CHROMIUM_PROFILE_DIR="${HOUSTON_CHROMIUM_PROFILE_DIR:-$HOUSTON_DATA_DIR/houston-chromium-profile}"
HOUSTON_JACK_PID_FILE="${HOUSTON_JACK_PID_FILE:-$HOUSTON_DATA_DIR/run/houston/developer-jack.pid}"
HOUSTON_PROC_ROOT="${HOUSTON_PROC_ROOT:-/proc}"

kill_if_running() {
  local signal="$1"
  local name="$2"
  if pgrep -x "$name" >/dev/null 2>&1; then
    pkill "-$signal" -x "$name" 2>/dev/null || true
  fi
}

kill_pattern() {
  local signal="$1"
  local pattern="$2"
  pkill "-$signal" -f -- "$pattern" 2>/dev/null || true
}

# Groovebox uses the same executable. Only signal the process group launched
# for Houston, after checking its start time and isolated xvfb-run leader.
stop_sample_pads() {
  local signal="$1" pid started extra stat_line comm
  local marker="$HOUSTON_DATA_DIR/run/sample-pads/sequencer8.pid"
  local -a fields
  [ -r "$marker" ] || return 0
  read -r pid started extra < "$marker" || return 0
  [[ "$pid" =~ ^[1-9][0-9]*$ && "$started" =~ ^[0-9]+$ && -z "$extra" ]] || return 0
  [ -r "$HOUSTON_PROC_ROOT/$pid/stat" ] && [ -r "$HOUSTON_PROC_ROOT/$pid/comm" ] || return 0
  IFS= read -r stat_line < "$HOUSTON_PROC_ROOT/$pid/stat" || return 0
  IFS= read -r comm < "$HOUSTON_PROC_ROOT/$pid/comm" || return 0
  read -r -a fields <<< "${stat_line##*) }"
  if [[ "$comm" == xvfb-run && "${fields[2]:-}" == "$pid" && "${fields[19]:-}" == "$started" ]]; then
    kill "-$signal" -- "-$pid" 2>/dev/null || true
  fi
}

owned_jack_identity() {
  local recorded_pid recorded_start extra stat_line stat_suffix comm
  local -a stat_fields
  [ -f "$HOUSTON_JACK_PID_FILE" ] || return 1
  read -r recorded_pid recorded_start extra < "$HOUSTON_JACK_PID_FILE" || return 1
  case "$recorded_pid" in ''|*[!0-9]*) return 1 ;; esac
  case "$recorded_start" in ''|*[!0-9]*) return 1 ;; esac
  [ -z "${extra:-}" ] || return 1
  [ -r "$HOUSTON_PROC_ROOT/$recorded_pid/stat" ] || return 1
  [ -r "$HOUSTON_PROC_ROOT/$recorded_pid/comm" ] || return 1
  IFS= read -r stat_line < "$HOUSTON_PROC_ROOT/$recorded_pid/stat" || return 1
  stat_suffix="${stat_line##*) }"
  read -r -a stat_fields <<< "$stat_suffix"
  [ "${#stat_fields[@]}" -ge 20 ] || return 1
  [ "${stat_fields[19]}" = "$recorded_start" ] || return 1
  IFS= read -r comm < "$HOUSTON_PROC_ROOT/$recorded_pid/comm" || return 1
  case "$comm" in
    jackd|jackdmp) ;;
    *) return 1 ;;
  esac
  OWNED_JACK_PID="$recorded_pid"
  OWNED_JACK_START="$recorded_start"
  return 0
}

stop_owned_jack() {
  local signal="$1"
  if [ "${ARTEMIS_JACK_SERVICE_MANAGED:-0}" = "1" ]; then
    return 0
  fi
  if owned_jack_identity; then
    kill "-$signal" "$OWNED_JACK_PID" 2>/dev/null || true
  fi
}

clear_owned_jack_file() {
  local recorded
  [ -f "$HOUSTON_JACK_PID_FILE" ] || return 0
  recorded="$(tr '\n' ' ' < "$HOUSTON_JACK_PID_FILE" 2>/dev/null || true)"
  if [ -n "${OWNED_JACK_PID:-}" ] && [ "$recorded" = "$OWNED_JACK_PID $OWNED_JACK_START " ]; then
    # Retain ownership metadata if signalling failed or the process has not
    # exited yet; a later cleanup can safely retry the same identity.
    owned_jack_identity && return 0
    rm -f -- "$HOUSTON_JACK_PID_FILE"
  elif ! owned_jack_identity; then
    # Invalid and dead identities are stale metadata, never a license to kill.
    rm -f -- "$HOUSTON_JACK_PID_FILE"
  fi
}

# Stop only Houston's kiosk browser so other kiosk shells can stay alive.
kill_pattern TERM "--user-data-dir=${CHROMIUM_PROFILE_DIR}"
kill_pattern TERM "chrom(e|ium|ium-browser).*${UI_URL}(/|\\?|$)"
kill_pattern TERM "google-chrome(-stable)?.*${UI_URL}(/|\\?|$)"

# Stop Houston backend/runtime helpers (scoped patterns).
kill_pattern TERM "python(3)? -m backend.server"
kill_pattern TERM "python(3)? -m http.server .* ${DIST_DIR}"
kill_pattern TERM "python(3)? .*bin/launch/audio_stack\\.py"
kill_pattern TERM "python(3)? .*bin/launch/loading_screen\\.py"
kill_if_running TERM houston_tuner_service
stop_sample_pads TERM
kill_if_running TERM recorder8
kill_pattern TERM "[h]ouston_meter_service --port"

# Stop Guitarix audio engines.
if [ "${ARTEMIS_GUITARIX_SERVICE_MANAGED:-0}" != "1" ]; then
  kill_if_running TERM guitarix
fi
stop_owned_jack TERM

sleep 0.25

# Hard-stop anything still alive after graceful termination.
kill_pattern KILL "--user-data-dir=${CHROMIUM_PROFILE_DIR}"
kill_pattern KILL "chrom(e|ium|ium-browser).*${UI_URL}(/|\\?|$)"
kill_pattern KILL "google-chrome(-stable)?.*${UI_URL}(/|\\?|$)"
kill_pattern KILL "python(3)? -m backend.server"
kill_pattern KILL "python(3)? -m http.server .* ${DIST_DIR}"
kill_pattern KILL "python(3)? .*bin/launch/audio_stack\\.py"
kill_pattern KILL "python(3)? .*bin/launch/loading_screen\\.py"
kill_if_running KILL houston_tuner_service
stop_sample_pads KILL
kill_if_running KILL recorder8
kill_pattern KILL "[h]ouston_meter_service --port"
if [ "${ARTEMIS_GUITARIX_SERVICE_MANAGED:-0}" != "1" ]; then
  kill_if_running KILL guitarix
fi
stop_owned_jack KILL
clear_owned_jack_file

echo "Houston processes terminated."
