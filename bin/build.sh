#!/usr/bin/env bash
if [[ -e /etc/artemis/build-profile || -e /etc/rauc/system.conf ]]; then
  /usr/local/sbin/artemis-source-policy || exit 1
fi
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
UI_DIR="$REPO_ROOT/ui"

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is required to build the Houston UI." >&2
  exit 1
fi

if [[ ! -f "$UI_DIR/package.json" ]]; then
  echo "Houston UI package.json not found at $UI_DIR/package.json" >&2
  exit 1
fi

VITE_BIN="$UI_DIR/node_modules/.bin/vite"
if [[ ! -x "$VITE_BIN" ]] || ! npm --prefix "$UI_DIR" ls --depth=0 --include=dev >/dev/null 2>&1; then
  echo "Installing UI dependencies with npm ci (installed dependencies are incomplete or out of date)..."
  # Vite is a dev dependency. Explicitly include dev dependencies so builds
  # also recover after production-only installs or cleanup leaves behind a
  # partial node_modules directory.
  # npm audit is not required to compile the UI and adds a second registry
  # request that can fail independently on slow/intermittent connections.
  # Give package downloads a few bounded retries instead.
  npm --prefix "$UI_DIR" ci --include=dev --no-audit --no-fund \
    --fetch-retries=5 --fetch-retry-mintimeout=2000 --fetch-retry-maxtimeout=60000
fi

MIDI_LIBRARY_ROOT="${HOUSTON_MIDI_LIBRARY_ROOT:-$REPO_ROOT/../midi-library}"
if [[ ! -f "$MIDI_LIBRARY_ROOT/data/mapping.json" || ! -f "$MIDI_LIBRARY_ROOT/data/all.json" ]]; then
  echo "OpenMIDI catalogue missing. Run git submodule sync && git submodule update --init src/midi-library from artemis-os, or set HOUSTON_MIDI_LIBRARY_ROOT." >&2
  exit 1
fi

npm --prefix "$UI_DIR" run build
