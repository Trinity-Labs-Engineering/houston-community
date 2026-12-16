#!/usr/bin/env bash

# Read the generated systemd EnvironmentFile without evaluating it as shell
# source. In particular, the root-owned IRQ matcher is an extended regular
# expression and may legitimately contain shell metacharacters such as `|` or
# `$`; those bytes must remain data when developer launch/cleanup scripts read
# the managed-audio flags.
load_artemis_audio_env() {
  local env_file="${ARTEMIS_AUDIO_ENV_FILE:-/etc/artemis/audio.env}"
  local line key value

  [ -r "$env_file" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in
      ''|'#'*|';'*) continue ;;
      *=*) ;;
      *) continue ;;
    esac
    key="${line%%=*}"
    value="${line#*=}"
    case "$key" in
      ARTEMIS_AUDIO_CODEC|ARTEMIS_PREEMPT_RT_EXPECTED|\
      ARTEMIS_JACK_SERVICE_MANAGED|ARTEMIS_GUITARIX_SERVICE_MANAGED|\
      ARTEMIS_AUDIO_IRQ_POLICY|ARTEMIS_AUDIO_IRQ_AUDIT_PATTERN|\
      JACK_REALTIME|JACK_REALTIME_PRIORITY|JACK_NO_START_SERVER|\
      JACK_SAMPLE_RATE|JACK_FRAMES_PER_PERIOD|JACK_PERIODS|\
      JACK_DEVICE|JACK_PLAYBACK_DEVICE|JACK_CAPTURE_DEVICE|\
      HOUSTON_JACK_LOG|HOUSTON_GUITARIX_PORT_A|HOUSTON_GUITARIX_PORT_B|\
      HOUSTON_GUITARIX_JACK_NAME_A|HOUSTON_GUITARIX_JACK_NAME_B|\
      GUITARIX_JACK_CLIENT_MODE)
        printf -v "$key" '%s' "$value"
        export "$key"
        ;;
    esac
  done < "$env_file"
}
