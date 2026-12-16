"""Preset-scoped firmware settings independent of the audio route bytes."""

from typing import Any


def normalise_preset_settings(settings: Any) -> dict[str, bool]:
    if not isinstance(settings, dict):
        raise ValueError("presetSettings must be an object.")
    unknown = settings.keys() - {"inputBuffersDisabled"}
    if unknown:
        raise ValueError(f"Unknown preset firmware setting: {sorted(unknown)[0]}")
    if any(not isinstance(value, bool) for value in settings.values()):
        raise ValueError("inputBuffersDisabled must be a boolean.")
    return dict(settings)


def preset_settings_from_payload(preset: dict[str, Any]) -> dict[str, bool]:
    """Preserve the absent legacy value: it means leave hardware unchanged."""
    metadata = preset.get("metadata")
    metadata = metadata if isinstance(metadata, dict) else {}
    ui_state = metadata.get("ui_state")
    ui_state = ui_state if isinstance(ui_state, dict) else {}
    value = ui_state.get("input_buffers_disabled")
    if value is None:
        value = metadata.get("input_buffers_disabled")
    return {"inputBuffersDisabled": value} if isinstance(value, bool) else {}
