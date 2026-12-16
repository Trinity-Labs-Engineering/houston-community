#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$SCRIPT_DIR"

usage() {
  cat <<'EOF'
Usage: ./main.sh <command> [args...]

Commands:
  init     Install dependancies (bin/init.sh)
  run      Launch backend + kiosk UI (bin/run.sh)
  ui       Launch kiosk UI only (bin/ui.sh)
  audio    Launch dual headless Guitarix instances (bin/audio.sh)
  build    Build the React UI (bin/build.sh)
  kill     Terminate Houston processes (bin/kill.sh)
EOF
}

if [[ $# -lt 1 ]]; then
  usage
  exit 1
fi

command_name="$1"
shift

case "$command_name" in
  init)
    exec "$REPO_ROOT/bin/init.sh" "$@"
    ;;
  run)
    exec "$REPO_ROOT/bin/run.sh" "$@"
    ;;
  ui)
    exec "$REPO_ROOT/bin/ui.sh" "$@"
    ;;
  audio)
    exec "$REPO_ROOT/bin/audio.sh" "$@"
    ;;
  build)
    exec "$REPO_ROOT/bin/build.sh" "$@"
    ;;
  kill)
    exec "$REPO_ROOT/bin/kill.sh" "$@"
    ;;
  -h|--help|help)
    usage
    ;;
  *)
    echo "Unknown command: $command_name" >&2
    usage
    exit 1
    ;;
esac
