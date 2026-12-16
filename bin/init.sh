#!/usr/bin/env bash
if [[ -e /etc/artemis/build-profile || -e /etc/rauc/system.conf ]]; then
  /usr/local/sbin/artemis-source-policy || exit 1
fi
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
UI_DIR="$REPO_ROOT/ui"

skip_system_deps=0
case "${ARTEMIS_SKIP_SYSTEM_DEPS:-}" in
  1|true|TRUE|yes|YES|on|ON)
    skip_system_deps=1
    ;;
esac

skip_ui_build=0
case "${ARTEMIS_SKIP_UI_BUILD:-}" in
  1|true|TRUE|yes|YES|on|ON)
    skip_ui_build=1
    ;;
esac

if [[ ! -f "$UI_DIR/package.json" || ! -f "$UI_DIR/package-lock.json" ]]; then
  echo "Houston UI package files are missing from $UI_DIR." >&2
  exit 1
fi

if [[ "$skip_system_deps" -eq 1 ]]; then
  echo "Skipping Houston system dependencies (ARTEMIS_SKIP_SYSTEM_DEPS=1)."
elif command -v apt-get >/dev/null 2>&1 && command -v sudo >/dev/null 2>&1; then
  sudo apt-get update
  sudo apt-get install -y \
    jackd2 \
    gcc libc6-dev libjack-jackd2-dev libsndfile1-dev \
    nodejs \
    npm \
    python3 \
    python3-venv \
    python3-serial
  if ! sudo apt-get install -y chromium; then
    sudo apt-get install -y chromium-browser
  fi
fi

required_commands=(python3)
if [[ "$skip_ui_build" -eq 0 ]]; then
  required_commands+=(node npm)
fi
for command in "${required_commands[@]}"; do
  if ! command -v "$command" >/dev/null 2>&1; then
    echo "Houston dependency is unavailable: $command" >&2
    exit 1
  fi
done

if ! command -v chromium >/dev/null 2>&1 && ! command -v chromium-browser >/dev/null 2>&1; then
  echo "Houston dependency is unavailable: chromium or chromium-browser" >&2
  exit 1
fi

if [[ "$skip_ui_build" -eq 0 ]]; then
  node_major="$(node --version | sed -E 's/^v([0-9]+).*/\1/')"
  if [[ "$node_major" -lt 20 ]]; then
    echo "Houston requires Node.js 20 or newer; found $(node --version)." >&2
    exit 1
  fi
fi

# Build the realtime sweep transport for this machine, including prebuilt-UI images.
mkdir -p "$SCRIPT_DIR/build"
cc -std=c11 -O2 -Wall -Wextra "$SCRIPT_DIR/capture/sweep.c" -ljack -lsndfile -lm -o "$SCRIPT_DIR/build/houston-capture"

if [[ "$skip_ui_build" -eq 1 ]]; then
  if [[ ! -f "$UI_DIR/dist/index.html" ]]; then
    echo "Prebuilt Houston UI is missing: $UI_DIR/dist/index.html" >&2
    exit 1
  fi
  echo "Using prebuilt Houston UI assets."
else
  npm --prefix "$UI_DIR" ci
  "$REPO_ROOT/bin/build.sh"
fi

echo "Houston is ready. Start it with: $REPO_ROOT/start_houston"
