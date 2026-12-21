"""Runtime helpers for Wi-Fi, display brightness, and target firmware controls."""

from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from threading import RLock
from typing import Any, Callable

from models.objects.base.mixer import Mixer
from models.objects.base.route_contract import (
    LOOP_1_PHYSICAL_BYPASS_MASK,
    LOOP_2_PHYSICAL_BYPASS_MASK,
    SAFE_ROUTE_MISC,
)
from .artemis_acp_runtime import (
    apply_route_state as apply_native_route_state,
    execute_text_commands,
    preset_firmware_settings,
    publish_midi_event,
    get_ctrl_outputs as get_native_ctrl_outputs,
    run_led_operation as run_native_led_operation,
    mixer_set as apply_native_mixer_set,
    route_apply_mode,
    send_preset_midi as send_native_preset_midi,
    send_midi_realtime as send_native_midi_realtime,
    set_led_brightness as set_native_led_brightness,
    set_led_colors as set_native_led_colors,
    set_led_white_balance as set_native_led_white_balance,
    set_ctrl_outputs as set_native_ctrl_outputs,
    set_midi_receive_mode as set_native_midi_receive_mode,
)
from .firmware_route_state import FirmwareRouteCoordinator
from .midi_clock_output import MidiClockOutput

MIN_BRIGHTNESS_PERCENT = 10
DEFAULT_LED_BRIGHTNESS = 179
LED_BRIGHTNESS_STATE_FILENAME = "led-brightness.json"
LED_BRIGHTNESS_STATE_SCHEMA_VERSION = 1
_LED_BRIGHTNESS_STATE_LOCK = RLock()
MIXER_VIRTUAL_LOOP_STRIP_IDS = {
    "virtual-loop-in-1",
    "virtual-loop-in-2",
    "virtual-loop-out-1",
    "virtual-loop-out-2",
}
MIXER_VIRTUAL_LOOP_LINKED_STRIPS = {
    1: ["virtual-loop-in-1", "virtual-loop-out-1"],
    2: ["virtual-loop-in-2", "virtual-loop-out-2"],
}
MIXER_BUS_ALIASES = {
    "BUSA": "BUSA",
    "BUS_A": "BUSA",
    "A": "BUSA",
    "BUS-A": "BUSA",
    "BUS A": "BUSA",
    "BUSB": "BUSB",
    "BUS_B": "BUSB",
    "B": "BUSB",
    "BUS-B": "BUSB",
    "BUS B": "BUSB",
}
VirtualConfigGetter = Callable[[str], Any]
VirtualLoopTransition = Callable[
    [bool | None, bool | None, str],
    dict[str, Any],
]
MIXER_UART_TIMEOUT_SECONDS = 0.25
MIXER_UART_RETRIES = 2
VIRTUAL_LOOP_UART_TIMEOUT_SECONDS = 0.75
VIRTUAL_LOOP_UART_RETRIES = 0
ALSA_CODEC_TIMEOUT_SECONDS = 2.0
ALSA_CODEC_RAW_MIN = 0
ALSA_CODEC_RAW_MAX = 255
ALSA_CODEC_DB_MIN = -127.5
ALSA_CODEC_DB_STEP = 0.5
_ALSA_CODEC_LEVEL_CACHE_LOCK = RLock()
_ALSA_CODEC_APPLIED_RAW_LEVELS: dict[str, int] = {}
_MIDI_CLOCK_OUTPUT = MidiClockOutput(send_native_midi_realtime, publish_midi_event)


def set_midi_clock_tempo(bpm: Any) -> dict[str, Any]:
    return _MIDI_CLOCK_OUTPUT.set_tempo(bpm)


def start_midi_clock_output(bpm: Any) -> dict[str, Any]:
    return _MIDI_CLOCK_OUTPUT.start(bpm)


def stop_midi_clock_output() -> dict[str, Any]:
    return _MIDI_CLOCK_OUTPUT.stop()


def midi_clock_output_status() -> dict[str, Any]:
    return _MIDI_CLOCK_OUTPUT.status()


def _run_command(args: list[str], timeout: float = 10.0) -> tuple[int, str, str]:
    try:
        completed = subprocess.run(
            args,
            check=False,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        return completed.returncode, completed.stdout.strip(), completed.stderr.strip()
    except Exception as exc:
        return 1, "", str(exc)


def _clean_text(value: Any) -> str:
    return str(value or "").strip()


def led_brightness_state_path() -> Path:
    """Return the device-wide LED brightness state shared with Launchpad."""

    configured = _clean_text(os.environ.get("HOUSTON_LED_BRIGHTNESS_STATE_FILE"))
    if configured:
        return Path(configured).expanduser().resolve()
    configured_data_dir = _clean_text(os.environ.get("HOUSTON_DATA_DIR"))
    data_dir = (
        Path(configured_data_dir).expanduser().resolve()
        if configured_data_dir
        else Path(__file__).resolve().parents[1] / "data"
    )
    return data_dir / "state" / "device" / LED_BRIGHTNESS_STATE_FILENAME


def read_led_brightness() -> int | None:
    """Read valid durable LED state, or return ``None`` when none is usable."""

    try:
        payload = json.loads(led_brightness_state_path().read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            return None
        brightness = int(payload.get("brightness"))
    except (OSError, TypeError, ValueError, json.JSONDecodeError):
        return None
    return brightness if 0 <= brightness <= 255 else None


def load_led_brightness(default: int = DEFAULT_LED_BRIGHTNESS) -> int:
    """Load the durable device LED limit, tolerating absent/corrupt state."""

    fallback = max(0, min(255, int(default)))
    brightness = read_led_brightness()
    return fallback if brightness is None else brightness


def save_led_brightness(brightness: int) -> Path:
    """Atomically persist the global LED limit for boot and other runtimes."""

    value = int(brightness)
    if value < 0 or value > 255:
        raise ValueError("brightness must be in the range 0..255.")
    path = led_brightness_state_path()
    payload = {
        "schemaVersion": LED_BRIGHTNESS_STATE_SCHEMA_VERSION,
        "brightness": value,
    }
    with _LED_BRIGHTNESS_STATE_LOCK:
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
        try:
            temporary.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
            temporary.chmod(0o600)
            os.replace(temporary, path)
        finally:
            try:
                temporary.unlink()
            except FileNotFoundError:
                pass
    return path


def _normalise_bus_token(value: Any) -> str:
    token = _clean_text(value).upper()
    if token in MIXER_BUS_ALIASES:
        return MIXER_BUS_ALIASES[token]
    raise ValueError(f"Unsupported mixer bus: {value!r}")


def _attenuation_db_for_display_db(value: Any) -> float:
    try:
        display_db = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("Mixer dB value must be numeric.") from exc
    return max(0.0, -display_db)


def _clamp_percent(value: Any) -> int:
    try:
        percent = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("Mixer level must be a number from 0 to 100.") from exc
    bounded = max(0.0, min(100.0, percent))
    return int(round(bounded))


def _native_mixer_bus(bus: str) -> str:
    if bus == "BUSA":
        return "a"
    if bus == "BUSB":
        return "b"
    if bus == "BOTH":
        return "both"
    raise ValueError(f"Unsupported mixer bus: {bus!r}")


def _apply_mixer_bus_control(
    bus: str,
    *,
    attenuation_db: float | None = None,
    mute: bool | None = None,
    source: str,
    preview: bool = False,
) -> dict[str, Any]:
    return apply_native_mixer_set(
        _native_mixer_bus(bus),
        attenuation_db=attenuation_db,
        mute=mute,
        source=source,
        timeout=MIXER_UART_TIMEOUT_SECONDS,
        retries=0 if preview else MIXER_UART_RETRIES,
        preview=preview,
        history=not preview,
    )


def _bus_attenuation_db(display_db: float) -> float:
    return _attenuation_db_for_display_db(display_db)


def _virtual_loop_id_for_strip(strip: dict[str, Any]) -> int:
    try:
        loop_id = int(strip.get("virtual_loop"))
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Mixer strip has no virtual loop binding: {strip.get('strip_id')!r}") from exc
    if loop_id not in MIXER_VIRTUAL_LOOP_LINKED_STRIPS:
        raise ValueError(f"Unsupported virtual loop id: {loop_id}")
    return loop_id


def _linked_virtual_loop_strips(loop_id: int) -> list[str]:
    return list(MIXER_VIRTUAL_LOOP_LINKED_STRIPS.get(loop_id, []))


def _require_virtual_config(virtual_config_getter: VirtualConfigGetter | None, stack_id: Any) -> Any:
    if virtual_config_getter is None:
        raise RuntimeError("Virtual-loop mixer control requires a runtime Guitarix stack.")
    config = virtual_config_getter(str(stack_id or "primary"))
    if config is None:
        raise RuntimeError(f"Runtime Guitarix stack is unavailable: {stack_id}")
    return config


def _set_guitarix_strip_level(
    strip: dict[str, Any],
    level: Any,
    *,
    virtual_config_getter: VirtualConfigGetter | None,
    preview: bool = False,
    externally_muted: bool = False,
) -> dict[str, Any]:
    percent = _clamp_percent(level)
    stack_id = str(strip.get("stack_id") or "primary")
    params = [str(param) for param in strip.get("params", []) if str(param).strip()]
    if not params:
        raise RuntimeError(f"Mixer strip has no Guitarix parameters: {strip.get('strip_id')!r}")
    db_value = Mixer.runtime_level_to_display_db(strip.get("strip_id"), percent)
    config = _require_virtual_config(virtual_config_getter, stack_id)
    values = {param: db_value for param in params}
    if preview:
        preview_setter = getattr(config, "preview_amp_head_parameters", None)
        if not callable(preview_setter):
            raise RuntimeError("Runtime Guitarix stack does not support bounded previews.")
        applied = preview_setter(values)
    elif externally_muted:
        applied = config.set_amp_head_parameters(
            values,
            externally_muted=True,
        )
    else:
        applied = config.set_amp_head_parameters(values)
    return {
        "stripId": strip["strip_id"],
        "level": percent,
        "db": db_value,
        "control": "guitarix",
        "stackId": stack_id,
        "virtualLoop": _virtual_loop_id_for_strip(strip),
        "parameters": applied,
    }


def _read_guitarix_strip_level(
    strip: dict[str, Any],
    *,
    virtual_config_getter: VirtualConfigGetter | None,
) -> dict[str, Any] | None:
    if virtual_config_getter is None:
        return None
    stack_id = str(strip.get("stack_id") or "primary")
    params = [str(param) for param in strip.get("params", []) if str(param).strip()]
    if not params:
        return None
    try:
        config = _require_virtual_config(virtual_config_getter, stack_id)
        cached_getter = getattr(config, "cached_amp_head_parameters", None)
        values = (
            cached_getter(params)
            if callable(cached_getter)
            else config.get_amp_head_parameters(params)
        )
    except Exception:
        return None
    numeric_values = [float(value) for value in values.values() if isinstance(value, (int, float))]
    if not numeric_values:
        return None
    db_value = round((sum(numeric_values) / len(numeric_values)) * 100.0) / 100.0
    level = Mixer.runtime_display_db_to_level(strip.get("strip_id"), db_value)
    return {
        "stripId": strip["strip_id"],
        "level": level,
        "db": db_value,
        "control": "guitarix",
        "stackId": stack_id,
        "virtualLoop": _virtual_loop_id_for_strip(strip),
        "parameters": values,
    }


def _alsa_codec_card() -> str:
    return (
        _clean_text(os.getenv("ARTEMIS_CS4282P_CARD"))
        or _clean_text(os.getenv("HOUSTON_CS4282P_CARD"))
        or "CS4282P"
    )


def _alsa_codec_command() -> str:
    command = shutil.which("amixer")
    if not command:
        raise RuntimeError("amixer is unavailable; cannot control the CS4282P input levels.")
    return command


def _parse_alsa_codec_control(
    strip: dict[str, Any],
    output: str,
    *,
    fallback_raw: int | None = None,
) -> dict[str, Any]:
    range_match = re.search(r"\bmin=(-?\d+),max=(-?\d+)", output)
    value_match = re.search(r"^\s*:\s*values=(-?\d+)\s*$", output, flags=re.MULTILINE)
    db_scale_match = re.search(
        r"dBscale-min=(-?\d+(?:\.\d+)?)dB,step=(-?\d+(?:\.\d+)?)dB",
        output,
    )
    raw_min = int(range_match.group(1)) if range_match else ALSA_CODEC_RAW_MIN
    raw_max = int(range_match.group(2)) if range_match else ALSA_CODEC_RAW_MAX
    if value_match:
        raw_value = int(value_match.group(1))
    elif fallback_raw is not None:
        raw_value = int(fallback_raw)
    else:
        raise RuntimeError(f"amixer returned no value for {strip.get('alsa_control')!r}.")
    raw_value = max(raw_min, min(raw_max, raw_value))
    db_min = float(db_scale_match.group(1)) if db_scale_match else ALSA_CODEC_DB_MIN
    db_step = float(db_scale_match.group(2)) if db_scale_match else ALSA_CODEC_DB_STEP
    db_value = round((db_min + ((raw_value - raw_min) * db_step)) * 100.0) / 100.0
    level = Mixer.runtime_display_db_to_level(strip["strip_id"], db_value)
    return {
        "stripId": strip["strip_id"],
        "level": level,
        "db": db_value,
        "control": "alsa_codec",
        "alsaCard": _alsa_codec_card(),
        "alsaControl": str(strip.get("alsa_control") or ""),
        "rawValue": raw_value,
        "rawMin": raw_min,
        "rawMax": raw_max,
    }


def _set_alsa_codec_strip_level(
    strip: dict[str, Any],
    level: Any,
    *,
    preview: bool = False,
    skip_if_unchanged: bool = False,
) -> dict[str, Any]:
    percent = _clamp_percent(level)
    control_name = _clean_text(strip.get("alsa_control"))
    if not control_name:
        raise RuntimeError(f"Mixer strip has no ALSA control: {strip.get('strip_id')!r}")
    db_value = Mixer.runtime_level_to_display_db(strip["strip_id"], percent)
    raw_value = int(round((db_value - ALSA_CODEC_DB_MIN) / ALSA_CODEC_DB_STEP))
    raw_value = max(ALSA_CODEC_RAW_MIN, min(ALSA_CODEC_RAW_MAX, raw_value))
    card = _alsa_codec_card()
    cache_key = f"{card}:{control_name}"
    with _ALSA_CODEC_LEVEL_CACHE_LOCK:
        already_applied = _ALSA_CODEC_APPLIED_RAW_LEVELS.get(cache_key) == raw_value
    if skip_if_unchanged and already_applied:
        return {
            **_parse_alsa_codec_control(strip, "", fallback_raw=raw_value),
            "requestedLevel": percent,
            "preview": bool(preview),
            "skipped": True,
            "skipReason": "ALSA codec level already applied",
        }
    return_code, stdout, stderr = _run_command(
        [
            _alsa_codec_command(),
            "-c",
            card,
            "cset",
            f"name={control_name}",
            str(raw_value),
        ],
        timeout=ALSA_CODEC_TIMEOUT_SECONDS,
    )
    if return_code != 0:
        detail = stderr or stdout or f"exit status {return_code}"
        raise RuntimeError(f"Unable to set CS4282P {control_name}: {detail}")
    with _ALSA_CODEC_LEVEL_CACHE_LOCK:
        _ALSA_CODEC_APPLIED_RAW_LEVELS[cache_key] = raw_value
    return {
        **_parse_alsa_codec_control(strip, stdout, fallback_raw=raw_value),
        "requestedLevel": percent,
        "preview": bool(preview),
        "skipped": False,
    }


def _read_alsa_codec_strip_level(strip: dict[str, Any]) -> dict[str, Any] | None:
    control_name = _clean_text(strip.get("alsa_control"))
    if not control_name:
        return None
    try:
        return_code, stdout, _stderr = _run_command(
            [
                _alsa_codec_command(),
                "-c",
                _alsa_codec_card(),
                "cget",
                f"name={control_name}",
            ],
            timeout=ALSA_CODEC_TIMEOUT_SECONDS,
        )
        if return_code != 0:
            return None
        return _parse_alsa_codec_control(strip, stdout)
    except Exception:
        return None


def input_buffer_state(disabled: bool | None = None) -> dict[str, Any]:
    """Compatibility facade over the general preset-settings message."""
    result = preset_firmware_settings(None if disabled is None else {"inputBuffersDisabled": disabled})
    return {"disabled": result["inputBuffersDisabled"], "dryRun": result["dryRun"]}


def send_preset_firmware_commands(
    commands: list[str],
    *,
    group: str = "firmware",
    coordinator: FirmwareRouteCoordinator | None = None,
    unsafe_route_mutation: bool = False,
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float = 0.25,
) -> dict[str, Any]:
    """Send an explicit diagnostic text command after marking route state unsafe."""
    if not unsafe_route_mutation:
        raise ValueError(
            "Raw firmware text is an unsafe diagnostic operation. Set unsafe_route_mutation=True and restore the full route afterwards."
        )
    route_state = coordinator.mark_unsafe(reason="Unsafe firmware text command requested.") if coordinator else None
    group_name = _clean_text(group).lower() or "firmware"
    result = execute_text_commands(
        commands,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        source=f"Preset {group_name.upper()} Firmware Text",
        group=group_name,
    )
    return {
        **result,
        "group": group_name,
        "routeState": route_state,
        "unsafeRouteMutation": True,
    }


def send_preset_midi(
    preset: dict[str, Any],
    *,
    group: str = "preset",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float = 0.25,
) -> dict[str, Any]:
    """Send the preset MIDI instruction through native ACP text execution."""
    group_name = _clean_text(group).lower() or "preset"
    result = send_native_preset_midi(
        preset,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        source=f"Preset {group_name.upper()} MIDI Send",
        group=group_name,
    )
    return {
        **result,
        "group": group_name,
    }


def set_led_colors(
    leds: list[dict[str, Any]],
    *,
    group: str = "led",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float = 0.1,
) -> dict[str, Any]:
    """Apply logical LED RGB values through native ACP."""
    from .led_calibration import correct_colors, read_calibration
    leds = correct_colors(leds, read_calibration())
    group_name = _clean_text(group).lower() or "led"
    result = set_native_led_colors(
        leds,
        group=group_name,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        retries=0,
        source="Runtime LED Colors",
    )
    return {
        **result,
        "group": group_name,
    }


def set_led_brightness(
    brightness: Any,
    *,
    group: str = "led",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float = 0.25,
) -> dict[str, Any]:
    """Persist and apply the global LED PWM brightness through native ACP."""
    group_name = _clean_text(group).lower() or "led"
    try:
        brightness_value = int(str(brightness), 0) if isinstance(brightness, str) else int(brightness)
    except (TypeError, ValueError) as exc:
        raise ValueError("brightness must be an integer byte.") from exc
    if brightness_value < 0 or brightness_value > 255:
        raise ValueError("brightness must be in the range 0..255.")

    # The durable Houston preference is authoritative even if the live UART is
    # temporarily unavailable. Launchpad will apply it on its next boot or
    # firmware recovery pass.
    state_path = save_led_brightness(brightness_value)
    result = set_native_led_brightness(
        brightness_value,
        group=group_name,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        source="Runtime LED Brightness",
    )
    return {
        **result,
        "group": group_name,
        "statePath": str(state_path),
    }


def set_led_white_balance(
    red: Any,
    green: Any,
    blue: Any,
    *,
    group: str = "led",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float = 0.25,
) -> dict[str, Any]:
    """Apply the global LED RGB current limits through native ACP."""
    # Launchpad owns system calibration. Never let a browser's stale/default
    # white balance override a saved device calibration when Houston starts.
    from .led_calibration import read_calibration, rgb_values
    values = rgb_values(read_calibration().get("whiteBalance"))
    if values is not None:
        red, green, blue = values
    group_name = _clean_text(group).lower() or "led"
    result = set_native_led_white_balance(
        red,
        green,
        blue,
        group=group_name,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        source="Runtime LED White Balance",
    )
    return {
        **result,
        "group": group_name,
    }


def run_led_operation(
    operation: Any,
    *,
    group: str = "led",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float = 0.25,
) -> dict[str, Any]:
    """Run a shared LED operation such as save animation or off."""
    group_name = _clean_text(group).lower() or "led"
    result = run_native_led_operation(
        operation,
        group=group_name,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        source="Runtime LED Operation",
    )
    return {
        **result,
        "group": group_name,
    }


def set_ctrl_outputs(
    ctrl1_closed: bool,
    ctrl2_closed: bool,
    *,
    group: str = "ctrl",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float = 0.25,
) -> dict[str, Any]:
    """Atomically apply both external CTRL relay states through native ACP."""
    group_name = _clean_text(group).lower() or "ctrl"
    result = set_native_ctrl_outputs(
        ctrl1_closed,
        ctrl2_closed,
        group=group_name,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        source="Runtime CTRL Outputs",
    )
    return {**result, "group": group_name}


def get_ctrl_outputs(
    *,
    group: str = "ctrl",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float = 0.25,
) -> dict[str, Any]:
    """Read both external CTRL relay states through native ACP."""
    group_name = _clean_text(group).lower() or "ctrl"
    result = get_native_ctrl_outputs(
        group=group_name,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        source="Runtime CTRL Outputs",
    )
    return {**result, "group": group_name}


def apply_firmware_route(
    route: dict[str, Any],
    *,
    group: str = "firmware",
    coordinator: FirmwareRouteCoordinator | None = None,
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float = 0.25,
) -> dict[str, Any]:
    """Apply a structured preset-editor route through native ACP."""
    group_name = _clean_text(group).lower() or "firmware"
    apply_mode = route_apply_mode(route)
    if route.get("virtualRoute", route.get("virtual_route")) is not None:
        # Rev-E editor I/O and loop edits carry complete position state too.
        # Persist it through the coordinator, including order-only changes.
        apply_mode = "full"
    if coordinator is not None and apply_mode == "full":
        result = coordinator.apply_structured(
            route,
            group=group_name,
            source=f"Preset {group_name.upper()} Firmware Route",
            port=port,
            baudrate=baudrate,
            timeout=timeout,
            # Editor state is applied optimistically as controls are changed.
            # Saving, closing an overlay, or replaying an availability effect
            # must not make an identical full route cycle the attenuators and
            # relays again. Recovery and guarded scene transitions use their
            # own explicit force semantics and do not pass through this path.
            skip_if_unchanged=True,
        )
        return {**result, "group": group_name}
    result = apply_native_route_state(
        route,
        group=group_name,
        source=f"Preset {group_name.upper()} Firmware Route",
        port=port,
        baudrate=baudrate,
        timeout=timeout,
    )
    route_state = None
    if coordinator is not None and apply_mode in {"iov", "state"}:
        applied = result.get("applied", {}) if isinstance(result, dict) else {}
        result_record = result if isinstance(result, dict) else {}
        route_state = coordinator.record_applied_route_fragment(
            route_iov=applied.get("routeIov", result_record.get("routeIov")),
            route_slots=(
                applied.get("routeSlots", result_record.get("routeSlots"))
                if apply_mode == "state"
                else None
            ),
            route_misc=applied.get("routeMisc", result_record.get("routeMisc")),
        )
    return {
        **result,
        "group": group_name,
        "routeState": route_state,
        "unsafeRouteMutation": False,
    }


def set_midi_receive_mode(
    mode: Any,
    *,
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float = 0.25,
) -> dict[str, Any]:
    """Set global MIDI input mode through native ACP."""

    return set_native_midi_receive_mode(
        mode,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        source="Global MIDI Receive Mode",
    )


def set_tuner_hardware_bypass(
    bypass_enabled: bool,
    *,
    coordinator: FirmwareRouteCoordinator | None = None,
) -> dict[str, Any]:
    """Map the tuner bypass switch to the hardware global mute route bit."""

    enabled = bool(bypass_enabled)
    if coordinator is None:
        raise RuntimeError("Tuner hardware bypass requires the deterministic firmware route coordinator.")
    result = coordinator.update_misc(
        global_mute=not enabled,
        source="Tuner Hardware Bypass",
        timeout=MIXER_UART_TIMEOUT_SECONDS,
        retries=MIXER_UART_RETRIES,
        suppress_recovery_on_error=True,
    )
    return {
        **result,
        "bypassEnabled": enabled,
    }


def _mixer_strip_definition(strip_id: Any) -> dict[str, Any]:
    strip = Mixer.runtime_strip(strip_id)
    if strip is None:
        raise ValueError(f"Unknown mixer strip: {strip_id!r}")
    return strip


def mixer_strip_dispatch_target(strip_id: Any) -> tuple[str, str]:
    """Return the bounded-control lane and stable key for one mixer strip."""
    strip = _mixer_strip_definition(strip_id)
    safe_strip_id = str(strip["strip_id"])
    if strip.get("control") == "guitarix":
        return f"guitarix-{str(strip.get('stack_id') or 'primary')}", f"mixer:{safe_strip_id}"
    if strip.get("control") == "alsa_codec":
        return "alsa-codec", f"mixer:{safe_strip_id}"
    return "firmware-mixer", f"mixer:{safe_strip_id}"


def set_mixer_strip_level(
    strip_id: Any,
    level: Any,
    *,
    virtual_config_getter: VirtualConfigGetter | None = None,
    preview: bool = False,
    skip_if_unchanged: bool = False,
    externally_muted: bool = False,
) -> dict[str, Any]:
    """Apply one runtime mixer strip level to ALSA, Guitarix, or firmware controls."""
    strip = _mixer_strip_definition(strip_id)
    percent = _clamp_percent(level)
    if strip.get("control") == "alsa_codec":
        return _set_alsa_codec_strip_level(
            strip,
            percent,
            preview=preview,
            skip_if_unchanged=skip_if_unchanged,
        )
    if strip.get("control") == "guitarix":
        return _set_guitarix_strip_level(
            strip,
            percent,
            virtual_config_getter=virtual_config_getter,
            preview=preview,
            externally_muted=externally_muted,
        )

    bus = _normalise_bus_token(strip.get("bus"))
    db_value = Mixer.runtime_level_to_display_db(strip["strip_id"], percent)
    firmware_result = _apply_mixer_bus_control(
        bus,
        attenuation_db=_bus_attenuation_db(db_value),
        source="Mixer Bus Volume",
        preview=preview,
    )
    return {
        "stripId": strip["strip_id"],
        "level": percent,
        "db": db_value,
        "bus": bus,
        "firmware": firmware_result,
    }


def set_mixer_strip_mute(strip_id: Any, muted: bool, *, level: Any | None = None) -> dict[str, Any]:
    """Apply one runtime mixer strip mute state."""
    strip = _mixer_strip_definition(strip_id)
    enabled = bool(muted)
    if strip.get("control") == "guitarix":
        raise RuntimeError("Virtual-loop mute requires a firmware route coordinator.")

    bus = _normalise_bus_token(strip.get("bus"))
    firmware_result = _apply_mixer_bus_control(bus, mute=enabled, source="Mixer Bus Mute")
    return {
        "stripId": strip["strip_id"],
        "muted": enabled,
        "bus": bus,
        "firmware": firmware_result,
    }


def set_mixer_virtual_loop_mute(
    strip_id: Any,
    muted: bool,
    *,
    coordinator: FirmwareRouteCoordinator | None = None,
    virtual_loop_transition: VirtualLoopTransition | None = None,
) -> dict[str, Any]:
    """Apply one virtual-loop mute by toggling the corresponding bypass relay."""
    strip = _mixer_strip_definition(strip_id)
    if not strip.get("virtual_loop"):
        return set_mixer_strip_mute(strip_id, muted)
    if coordinator is None:
        raise RuntimeError("Virtual-loop mute requires the deterministic firmware route coordinator.")
    loop_id = _virtual_loop_id_for_strip(strip)
    enabled = not bool(muted)
    route_kwargs = {
        "virtual_loop_1_enabled": enabled if loop_id == 1 else None,
        "virtual_loop_2_enabled": enabled if loop_id == 2 else None,
        "timeout": VIRTUAL_LOOP_UART_TIMEOUT_SECONDS,
        "retries": VIRTUAL_LOOP_UART_RETRIES,
        "suppress_recovery_on_error": True,
    }
    if virtual_loop_transition is not None:
        firmware_result = virtual_loop_transition(
            route_kwargs["virtual_loop_1_enabled"],
            route_kwargs["virtual_loop_2_enabled"],
            "Mixer Virtual Loop Mute",
        )
    else:
        firmware_result = coordinator.update_virtual_loops(
            **route_kwargs,
            source="Mixer Virtual Loop Mute",
        )
    return {
        "stripId": strip["strip_id"],
        "muted": bool(muted),
        "virtualLoop": loop_id,
        "linkedStripIds": _linked_virtual_loop_strips(loop_id),
        "firmware": firmware_result,
    }


def set_mixer_strip_solo(
    strip_id: Any,
    enabled: bool,
    *,
    level: Any | None = None,
    coordinator: FirmwareRouteCoordinator | None = None,
    virtual_loop_transition: VirtualLoopTransition | None = None,
) -> dict[str, Any]:
    """Apply Rev-E bus solo as an inverse mute on the opposite bus."""
    strip = _mixer_strip_definition(strip_id)
    solo_enabled = bool(enabled)

    if strip.get("virtual_loop"):
        raise ValueError("Solo is only available for Bus A and Bus B.")

    bus = _normalise_bus_token(strip.get("bus"))
    other_bus = "BUSB" if bus == "BUSA" else "BUSA"
    source = "Mixer Solo" if solo_enabled else "Mixer Solo Release"
    firmware_result = _apply_mixer_bus_control(other_bus, mute=solo_enabled, source=source)

    return {
        "stripId": strip["strip_id"],
        "solo": solo_enabled,
        "bus": bus,
        "inverseMuteBus": other_bus,
        "firmware": firmware_result,
    }


def set_mixer_global_mute(
    muted: bool,
    *,
    coordinator: FirmwareRouteCoordinator | None = None,
) -> dict[str, Any]:
    """Apply the mixer global mute toggle."""
    enabled = bool(muted)
    if coordinator is None:
        raise RuntimeError("Mixer global mute requires the deterministic firmware route coordinator.")
    firmware_result = coordinator.update_misc(
        global_mute=enabled,
        source="Mixer Global Mute",
        timeout=MIXER_UART_TIMEOUT_SECONDS,
        retries=MIXER_UART_RETRIES,
        suppress_recovery_on_error=True,
    )
    return {
        "globalMute": enabled,
        "firmware": firmware_result,
        "routeState": firmware_result.get("routeState"),
    }


def set_mixer_bus_b_phase_invert(
    enabled: bool,
    *,
    coordinator: FirmwareRouteCoordinator | None = None,
) -> dict[str, Any]:
    """Apply the Bus B phase-invert toggle."""
    phase_enabled = bool(enabled)
    if coordinator is None:
        raise RuntimeError("Mixer Bus B phase invert requires the deterministic firmware route coordinator.")
    firmware_result = coordinator.update_misc(
        bus_b_phase_invert=phase_enabled,
        source="Mixer Phase",
        timeout=MIXER_UART_TIMEOUT_SECONDS,
        retries=MIXER_UART_RETRIES,
        suppress_recovery_on_error=True,
    )
    return {
        "busBPhaseInvert": phase_enabled,
        "firmware": firmware_result,
        "routeState": firmware_result.get("routeState"),
    }


def apply_mixer_zero(
    *,
    virtual_config_getter: VirtualConfigGetter | None = None,
    coordinator: FirmwareRouteCoordinator | None = None,
    virtual_loop_transition: VirtualLoopTransition | None = None,
) -> dict[str, Any]:
    """Apply the hard-coded runtime mixer zero/baseline levels."""
    channels = Mixer.zero_baseline_channels()
    baselines = Mixer.zero_baseline_levels()
    alsa_codec_results: list[dict[str, Any]] = []
    guitarix_results: list[dict[str, Any]] = []
    firmware_results: list[dict[str, Any]] = []
    for baseline in baselines:
        strip = Mixer.runtime_strip(baseline.get("strip_id"))
        if not strip:
            continue
        if strip.get("control") == "alsa_codec":
            alsa_codec_results.append(
                _set_alsa_codec_strip_level(strip, baseline.get("level", 100.0))
            )
            continue
        if strip.get("control") == "guitarix":
            guitarix_results.append(
                _set_guitarix_strip_level(
                    strip,
                    baseline.get("level", 100.0),
                    virtual_config_getter=virtual_config_getter,
                )
            )
            continue
        bus = _normalise_bus_token(strip.get("bus"))
        db_value = float(
            baseline.get(
                "db",
                Mixer.runtime_level_to_display_db(strip["strip_id"], baseline.get("level", 100.0)),
            )
        )
        firmware_results.append(
            _apply_mixer_bus_control(
                bus,
                attenuation_db=_bus_attenuation_db(db_value),
                source="Mixer Zero",
            )
        )

    route_result = None
    if virtual_loop_transition is not None:
        route_result = virtual_loop_transition(True, True, "Mixer Zero")
        if coordinator is not None:
            coordinator.update_route_controls(
                global_mute=False,
                bus_b_phase_invert=False,
                source="Mixer Zero",
                timeout=MIXER_UART_TIMEOUT_SECONDS,
                retries=MIXER_UART_RETRIES,
                suppress_recovery_on_error=True,
            )
    elif coordinator is not None:
        route_result = coordinator.update_route_controls(
            virtual_loop_1_enabled=True,
            virtual_loop_2_enabled=True,
            global_mute=False,
            bus_b_phase_invert=False,
            source="Mixer Zero",
            timeout=MIXER_UART_TIMEOUT_SECONDS,
            retries=MIXER_UART_RETRIES,
            suppress_recovery_on_error=True,
        )
    firmware_results.append(_apply_mixer_bus_control("BOTH", mute=False, source="Mixer Zero"))

    return {
        "channels": channels,
        "baselines": baselines,
        "alsaCodec": alsa_codec_results,
        "guitarix": guitarix_results,
        "firmware": firmware_results,
        "route": route_result,
        "routeState": route_result.get("routeState") if isinstance(route_result, dict) else None,
        "globalMute": False,
        "busBPhaseInvert": False,
    }


def mixer_runtime_status(
    *,
    virtual_config_getter: VirtualConfigGetter | None = None,
    coordinator: FirmwareRouteCoordinator | None = None,
) -> dict[str, Any]:
    """Return live mixer-facing ALSA/Guitarix values and route-owned mute flags."""
    channels = Mixer.zero_baseline_channels()
    strip_status: list[dict[str, Any]] = []
    for index, strip in enumerate(Mixer.runtime_strip(channel.get("strip_id")) for channel in channels):
        if not strip:
            continue
        if strip.get("control") == "alsa_codec":
            status = _read_alsa_codec_strip_level(strip)
        elif strip.get("control") == "guitarix":
            status = _read_guitarix_strip_level(strip, virtual_config_getter=virtual_config_getter)
        else:
            continue
        if status is None:
            continue
        strip_status.append(status)
        channels[index]["level"] = status["level"]
        channels[index]["db"] = status["db"]

    route_status = coordinator.status() if coordinator is not None else {}
    desired = route_status.get("desired") if isinstance(route_status, dict) else {}
    route_iov = int(desired.get("routeIov", 0x5A)) if isinstance(desired, dict) else 0x5A
    route_misc = (
        int(desired.get("routeMisc", SAFE_ROUTE_MISC))
        if isinstance(desired, dict)
        else SAFE_ROUTE_MISC
    )
    virtual_loop_1_enabled = not bool(route_iov & 0x08)
    virtual_loop_2_enabled = not bool(route_iov & 0x02)

    for channel in channels:
        strip = Mixer.runtime_strip(channel.get("strip_id"))
        if not strip or not strip.get("virtual_loop"):
            continue
        loop_id = _virtual_loop_id_for_strip(strip)
        channel["mute"] = not (virtual_loop_1_enabled if loop_id == 1 else virtual_loop_2_enabled)

    return {
        "channels": channels,
        "stripStatus": strip_status,
        "routeState": route_status,
        "virtualLoop1Enabled": virtual_loop_1_enabled,
        "virtualLoop2Enabled": virtual_loop_2_enabled,
        "physicalLoop1Enabled": not bool(route_misc & LOOP_1_PHYSICAL_BYPASS_MASK),
        "physicalLoop2Enabled": not bool(route_misc & LOOP_2_PHYSICAL_BYPASS_MASK),
        "globalMute": bool(route_misc & 0x01),
        "busBPhaseInvert": bool(route_misc & 0x02),
    }


def detect_wifi_interface() -> str | None:
    if shutil.which("nmcli"):
        code, stdout, _ = _run_command(["nmcli", "-t", "-f", "DEVICE,TYPE,STATE", "dev"])
        if code == 0:
            for line in stdout.splitlines():
                parts = line.split(":")
                if len(parts) >= 3 and parts[1] == "wifi":
                    return parts[0]

    if shutil.which("iw"):
        code, stdout, _ = _run_command(["iw", "dev"])
        if code == 0:
            for line in stdout.splitlines():
                stripped = line.strip()
                if stripped.startswith("Interface "):
                    return stripped.split("Interface", 1)[-1].strip()

    return "wlan0"


def split_nmcli_fields(line: str) -> list[str]:
    parts: list[str] = []
    current = ""
    escape = False
    for char in line:
        if escape:
            current += char
            escape = False
        elif char == "\\":
            escape = True
        elif char == ":":
            parts.append(current)
            current = ""
        else:
            current += char
    parts.append(current)
    return parts


def list_wifi_network_records() -> tuple[list[dict[str, Any]], str | None]:
    if not shutil.which("nmcli"):
        return [], "nmcli is not available on this system."

    code, stdout, stderr = _run_command(
        ["nmcli", "-t", "--escape", "yes", "-f", "SSID,SECURITY,SIGNAL,IN-USE", "dev", "wifi", "list"],
        timeout=12.0,
    )
    if code != 0:
        return [], stderr or "Unable to scan Wi-Fi networks."

    by_ssid: dict[str, dict[str, Any]] = {}
    for line in stdout.splitlines():
        if not line.strip():
            continue
        parts = split_nmcli_fields(line)
        if len(parts) < 4:
            continue

        ssid = parts[0].strip()
        security = parts[1].strip()
        signal_text = parts[2].strip()
        in_use = parts[3].strip() == "*"
        signal = int(signal_text) if signal_text.isdigit() else -1
        existing = by_ssid.get(ssid)
        if existing and not in_use and signal <= int(existing.get("signal", -1)):
            continue

        network: dict[str, Any] = {
            "ssid": ssid,
            "security": security,
            "connected": in_use,
        }
        if signal >= 0:
            network["signal"] = signal
        by_ssid[ssid] = network

    networks = list(by_ssid.values())
    networks.sort(
        key=lambda network: (
            0 if network.get("connected") else 1,
            -int(network.get("signal", -1)),
            str(network.get("ssid", "")).lower(),
        )
    )
    return networks, None


def find_wifi_network_record(ssid: str) -> dict[str, Any] | None:
    if not shutil.which("nmcli"):
        return None
    networks, _ = list_wifi_network_records()
    for network in networks:
        if str(network.get("ssid", "")).strip() == ssid:
            return network
    return None


def remove_nmcli_connection(connection_name: str) -> None:
    _run_command(["nmcli", "connection", "delete", "id", connection_name], timeout=10.0)


def should_retry_wifi_with_clean_profile(error_text: str) -> bool:
    lowered = error_text.lower()
    return (
        "802-11-wireless-security.key-mgmt" in lowered
        or "property is missing" in lowered
        or "secrets were required" in lowered
    )


def connect_wifi(ssid: str, password: str) -> None:
    if not ssid or not ssid.strip():
        raise ValueError("SSID is required.")

    ssid = ssid.strip()
    password = password or ""
    iface = detect_wifi_interface()
    target_network = find_wifi_network_record(ssid)
    security = str(target_network.get("security", "")).strip() if target_network else ""
    is_open_network = not security or security == "--"

    if shutil.which("nmcli"):
        args = ["nmcli", "dev", "wifi", "connect", ssid]
        if password.strip():
            args.extend(["password", password])
        if iface:
            args.extend(["ifname", iface])
        code, stdout, stderr = _run_command(args, timeout=20.0)
        if code != 0:
            error_text = stderr or stdout or "Failed to connect to Wi-Fi."
            if should_retry_wifi_with_clean_profile(error_text):
                remove_nmcli_connection(ssid)
                retry_args = ["nmcli", "dev", "wifi", "connect", ssid]
                if password.strip():
                    retry_args.extend(["password", password])
                elif is_open_network:
                    retry_args.extend(["hidden", "no"])
                if iface:
                    retry_args.extend(["ifname", iface])
                retry_code, retry_stdout, retry_stderr = _run_command(retry_args, timeout=20.0)
                if retry_code == 0:
                    return
                error_text = retry_stderr or retry_stdout or error_text
            raise RuntimeError(error_text)
        return

    if shutil.which("wpa_cli") and iface:
        def _wpa_cmd(*parts: str) -> tuple[int, str, str]:
            return _run_command(["wpa_cli", "-i", iface, *parts], timeout=10.0)

        code, stdout, stderr = _wpa_cmd("add_network")
        if code != 0 or not stdout.strip().isdigit():
            raise RuntimeError(stderr or "Failed to create network profile.")
        net_id = stdout.strip()

        code, _, stderr = _wpa_cmd("set_network", net_id, "ssid", f"\"{ssid}\"")
        if code != 0:
            raise RuntimeError(stderr or "Failed to set SSID.")

        if password.strip():
            code, _, stderr = _wpa_cmd("set_network", net_id, "psk", f"\"{password}\"")
        else:
            code, _, stderr = _wpa_cmd("set_network", net_id, "key_mgmt", "NONE")
        if code != 0:
            raise RuntimeError(stderr or "Failed to configure network security.")

        _wpa_cmd("enable_network", net_id)
        _wpa_cmd("save_config")
        _wpa_cmd("reconfigure")
        return

    raise RuntimeError("Wi-Fi tools not available. Install NetworkManager (nmcli) or wpa_cli.")


def _backlight_nodes() -> tuple[Path, Path]:
    entries = sorted(Path("/sys/class/backlight").glob("*/brightness"))
    if not entries:
        raise FileNotFoundError("No backlight brightness node found under /sys/class/backlight.")
    brightness_path = entries[0]
    max_brightness_path = brightness_path.parent / "max_brightness"
    if not max_brightness_path.exists():
        raise FileNotFoundError(f"Missing max_brightness node for {brightness_path.parent}.")
    return brightness_path, max_brightness_path


def _clamp_brightness_percent(brightness_percent: int) -> int:
    return max(MIN_BRIGHTNESS_PERCENT, min(100, int(brightness_percent)))


def get_brightness() -> dict[str, Any]:
    brightness_path, max_brightness_path = _backlight_nodes()
    try:
        max_value = int(max_brightness_path.read_text(encoding="utf-8").strip())
        current_value = int(brightness_path.read_text(encoding="utf-8").strip())
    except Exception as exc:
        raise RuntimeError(f"Brightness query failed: {exc}") from exc
    if max_value <= 0:
        raise RuntimeError(f"Brightness query failed: invalid max brightness {max_value}.")
    raw_brightness = max(0.0, min(1.0, current_value / max_value))
    brightness_percent = _clamp_brightness_percent(int(round(raw_brightness * 100.0)))
    return {
        "brightness": brightness_percent,
        "rawBrightness": raw_brightness,
        "brightnessPath": str(brightness_path),
        "maxBrightnessPath": str(max_brightness_path),
        "rawValue": current_value,
        "maxValue": max_value,
    }


def set_brightness(brightness_percent: int) -> dict[str, Any]:
    brightness_path, max_brightness_path = _backlight_nodes()
    try:
        max_value = int(max_brightness_path.read_text(encoding="utf-8").strip())
    except Exception as exc:
        raise RuntimeError(f"Brightness update failed: {exc}") from exc
    if max_value <= 0:
        raise RuntimeError(f"Brightness update failed: invalid max brightness {max_value}.")
    bounded = _clamp_brightness_percent(brightness_percent)
    raw_value = max(0, min(max_value, int(round((bounded / 100.0) * max_value))))
    try:
        brightness_path.write_text(f"{raw_value}\n", encoding="utf-8")
    except Exception as exc:
        raise RuntimeError(f"Brightness update failed: {exc}") from exc
    data_dir = Path(os.environ.get("HOUSTON_DATA_DIR") or Path(__file__).resolve().parents[1] / "data").expanduser()
    state_path = data_dir / "state" / "device" / "screen-brightness.json"
    try:
        state_path.parent.mkdir(parents=True, exist_ok=True)
        temporary = state_path.with_name(f".{state_path.name}.{os.getpid()}.tmp")
        try:
            temporary.write_text(json.dumps({"brightness": bounded}) + "\n", encoding="utf-8")
            os.replace(temporary, state_path)
        finally:
            temporary.unlink(missing_ok=True)
    except OSError as exc:
        raise RuntimeError(f"Brightness applied but could not be saved: {exc}") from exc
    return {
        "brightness": bounded,
        "rawBrightness": round(raw_value / max_value, 4),
        "brightnessPath": str(brightness_path),
        "maxBrightnessPath": str(max_brightness_path),
        "rawValue": raw_value,
        "maxValue": max_value,
    }
