#!/usr/bin/env bash
set -euo pipefail

ACTION="${1:-}"

usage() {
  echo "Usage: $0 <shutdown|restart|restart-kiosk>" >&2
}

run_candidate() {
  local -a command=("$@")
  if "${command[@]}" >/dev/null 2>&1; then
    return 0
  fi
  return 1
}

if [[ "$ACTION" != "shutdown" && "$ACTION" != "restart" && "$ACTION" != "restart-kiosk" ]]; then
  usage
  exit 64
fi

if [[ "$ACTION" == "restart-kiosk" ]]; then
  CANDIDATES=(
    "sudo -n /usr/bin/systemctl restart artemis-kiosk.service"
  )
elif [[ "$ACTION" == "shutdown" ]]; then
  CANDIDATES=(
    "systemctl poweroff"
    "loginctl poweroff"
    "shutdown -h now"
    "poweroff"
    "sudo -n systemctl poweroff"
    "sudo -n shutdown -h now"
    "sudo -n poweroff"
  )
else
  CANDIDATES=(
    "systemctl reboot"
    "loginctl reboot"
    "shutdown -r now"
    "reboot"
    "sudo -n systemctl reboot"
    "sudo -n shutdown -r now"
    "sudo -n reboot"
  )
fi

for candidate in "${CANDIDATES[@]}"; do
  read -r -a command <<<"$candidate"
  if run_candidate "${command[@]}"; then
    exit 0
  fi
done

echo "Unable to ${ACTION} Artemis without an interactive password prompt." >&2
exit 1
