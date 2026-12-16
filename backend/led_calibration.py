"""Read Launchpad's device calibration without changing raw ACP semantics."""
from __future__ import annotations
import json
import os
import re
from pathlib import Path


def default_calibration() -> dict:
    bundled = Path(__file__).with_name("led-calibration-defaults.json")
    for path in (Path("/usr/share/artemis/led-calibration-defaults.json"), bundled):
        try:
            source = json.loads(path.read_text())
            if rgb_values(source.get("whiteBalance")) is None or not isinstance(source.get("colors"), dict):
                raise ValueError("Invalid default LED calibration")
            if not all(rgb_values(value) is not None for value in source["colors"].values()):
                raise ValueError("Invalid default colour mix")
            return source
        except (OSError, ValueError, TypeError, AttributeError):
            if path == bundled:
                raise


def read_calibration() -> dict:
    configured = os.environ.get("HOUSTON_LED_CALIBRATION_STATE_FILE", "").strip()
    data_dir = Path(os.environ.get("HOUSTON_DATA_DIR") or Path(__file__).resolve().parents[1] / "data")
    path = Path(configured).expanduser() if configured else data_dir.expanduser() / "state/device/led-calibration.json"
    try:
        value = json.loads(path.read_text())
        defaults = default_calibration()
        if not isinstance(value, dict):
            return defaults
        if rgb_values(value.get("whiteBalance")) is not None:
            defaults["whiteBalance"] = value["whiteBalance"]
        colors = value.get("colors")
        if isinstance(colors, dict):
            colors = dict(colors)
            if "#826AED" in colors and "#FF00FF" not in colors:
                colors["#FF00FF"] = colors["#826AED"]
            defaults["colors"].update({key: mix for key, mix in colors.items() if rgb_values(mix) is not None})
        defaults["paletteMode"] = value.get("paletteMode", "direct")
        palette = value.get("palette")
        if isinstance(palette, list) and len(palette) == 5 and all(
            isinstance(color, str) and re.fullmatch(r"#[a-fA-F0-9]{6}", color) for color in palette
        ):
            defaults["palette"] = [color.upper() for color in palette]
        return defaults
    except (OSError, ValueError):
        return default_calibration()


def rgb_values(value: object) -> tuple[int, int, int] | None:
    if not isinstance(value, dict):
        return None
    values = tuple(value.get(channel) for channel in ("red", "green", "blue"))
    return values if all(type(channel) is int and 0 <= channel <= 255 for channel in values) else None


def correct_colors(leds: list[dict], calibration: dict) -> list[dict]:
    corrections = calibration.get("colors")
    if not isinstance(corrections, dict):
        corrections = {}
    result = []
    for entry in leds:
        rgb = entry.get("rgb")
        corrected = None
        if isinstance(rgb, (list, tuple)) and len(rgb) == 3 and all(type(channel) is int and 0 <= channel <= 255 for channel in rgb):
            key = "#" + "".join(f"{channel:02X}" for channel in rgb)
            if calibration.get("paletteMode") == "greyscale" and len(set(rgb)) > 1:
                corrected = (255, 255, 255)
            elif key not in {"#FFFFFF", "#000000"}:
                corrected = rgb_values(corrections.get(key))
                if corrected is None and key in {"#FF00FF", "#826AED"}:
                    alias = "#826AED" if key == "#FF00FF" else "#FF00FF"
                    corrected = rgb_values(corrections.get(alias))
        intensity = entry.get("intensity", 255)
        if type(intensity) is not int or not 0 <= intensity <= 255:
            raise ValueError("LED intensity must be an integer byte.")
        output = {key: value for key, value in entry.items() if key != "intensity"}
        if corrected is not None:
            output["rgb"] = list(corrected)
        if (intensity != 255 and isinstance(output.get("rgb"), (list, tuple)) and len(output["rgb"]) == 3
                and all(type(channel) is int and 0 <= channel <= 255 for channel in output["rgb"])):
            output["rgb"] = [(channel * intensity + 127) // 255 for channel in output["rgb"]]
        result.append(output)
    return result
