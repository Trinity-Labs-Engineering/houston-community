'''amp_layouts.py - centralises image knob placement and sizing for amp UI overlays'''
from __future__ import annotations

from pathlib import Path
from typing import Dict, List

STANDARD_AMP_IMAGE_ASPECT_RATIO = 1408 / 768

SILVER = "#d6dde4"
GOLD = "#d8bc82"
DARK = "#2a3439"

# Easy tweak points for the common single-row amp layouts.
SINGLE_ROW_LAYOUTS: Dict[str, Dict[str, float]] = {
    "default": {"x_min": 0.160, "x_max": 0.840, "y": 0.715, "knob_size": 0.117, "trim_color": SILVER},
    "b-15.jpg": {"x_min": 0.235, "x_max": 0.745, "y": 0.615, "knob_size": 0.117, "trim_color": SILVER},
    "fender.jpg": {"x_min": 0.150, "x_max": 0.850, "y": 0.255, "knob_size": 0.117, "trim_color": SILVER},
    "hiwatt.png": {"x_min": 0.160, "x_max": 0.840, "y": 0.715, "knob_size": 0.117, "trim_color": SILVER},
    "jtm-45.jpg": {"x_min": 0.285, "x_max": 0.710, "y": 0.735, "knob_size": 0.11, "trim_color": DARK},
    "markbass.jpg": {"x_min": 0.210, "x_max": 0.790, "y": 0.630, "knob_size": 0.14, "trim_color": "#f0c400"},
    "matamp.png": {"x_min": 0.220, "x_max": 0.780, "y": 0.735, "knob_size": 0.128, "trim_color": SILVER},
    "orange.jpg": {"x_min": 0.300, "x_max": 0.700, "y": 0.720, "knob_size": 0.108, "trim_color": DARK},
    "peavey.png": {"x_min": 0.150, "x_max": 0.850, "y": 0.685, "knob_size": 0.15, "trim_color": SILVER},
    "silver jubilee.jpg": {"x_min": 0.225, "x_max": 0.775, "y": 0.255, "knob_size": 0.125, "trim_color": SILVER},
    "svt.png": {"x_min": 0.220, "x_max": 0.780, "y": 0.735, "knob_size": 0.12, "trim_color": SILVER},
}

NINE_KNOB_LAYOUTS: Dict[str, Dict[str, float]] = {
    "vox.png": {"BS": 0.255, "TH": 0.560, "LH": 0.730, "knob_size": 0.128, "trim_color": GOLD},
    "matamp.png": {"BS": 0.175, "TH": 0.560, "LH": 0.730, "knob_size": 0.128, "trim_color": SILVER},
    "blackstar.png": {"BS": 0.155, "TH": 0.600, "LH": 0.730, "knob_size": 0.128, "trim_color": SILVER},
}

NINE_KNOB_IMAGES = set(NINE_KNOB_LAYOUTS.keys())
def row_positions(size: int, x_min: float, x_max: float, y: float) -> List[Dict[str, float]]:
    if size <= 0:
        return []
    if size == 1:
        return [{"x": (x_min + x_max) / 2.0, "y": y}]
    step = (x_max - x_min) / float(size - 1)
    return [
        {"x": x_min + (step * index), "y": y}
        for index in range(size)
    ]


def build_nine_knob_layout(bs: float, th: float, lh: float) -> List[Dict[str, float]]:
    '''Build the 9-knob amp layout from just BS, TH, and LH'''
    return [
        {"x": bs, "y": th},          # Pre Gain
        {"x": bs, "y": lh},          # Post Gain
        {"x": 1 - bs, "y": th},      # Master
        {"x": 0.580, "y": th},       # Treble
        {"x": 0.500, "y": th},       # Middle
        {"x": 0.420, "y": th},       # Bass
        {"x": 0.460, "y": lh},       # Drive Mix
        {"x": 0.540, "y": lh},       # Drive
        {"x": 1 - bs, "y": lh},      # Presence
    ]


def amp_image_knob_positions(brand: str, image_path: str, count: int) -> List[Dict[str, float]]:
    '''Resolves image overlay knob positions for supported amp pictures'''
    normalised_brand = str(brand or "").strip().lower()
    image_name = Path(image_path).name.strip().lower()
    if count <= 0:
        return []

    layout_9 = NINE_KNOB_LAYOUTS.get(image_name)
    if layout_9 is not None and count >= 9:
        return build_nine_knob_layout(layout_9["BS"], layout_9["TH"], layout_9["LH"])[:count]

    layout = SINGLE_ROW_LAYOUTS.get(image_name)
    if layout is not None:
        return row_positions(count, layout["x_min"], layout["x_max"], layout["y"])

    if "hiwatt" in normalised_brand:
        layout = SINGLE_ROW_LAYOUTS["hiwatt.png"]
    elif "orange" in normalised_brand:
        layout = SINGLE_ROW_LAYOUTS["Orange.jpg"]
    elif "fender" in normalised_brand:
        layout = SINGLE_ROW_LAYOUTS["fender.png"]
    elif "vox" in normalised_brand:
        if count >= 9:
            layout_9 = NINE_KNOB_LAYOUTS["vox.png"]
            return build_nine_knob_layout(layout_9["BS"], layout_9["TH"], layout_9["LH"])[:count]
        layout = SINGLE_ROW_LAYOUTS["default"]
    elif "matamp" in normalised_brand:
        if count >= 9:
            layout_9 = NINE_KNOB_LAYOUTS["matamp.png"]
            return build_nine_knob_layout(layout_9["BS"], layout_9["TH"], layout_9["LH"])[:count]
        layout = SINGLE_ROW_LAYOUTS["default"]
    elif "blackstar" in normalised_brand:
        if count >= 9:
            layout_9 = NINE_KNOB_LAYOUTS["blackstar.png"]
            return build_nine_knob_layout(layout_9["BS"], layout_9["TH"], layout_9["LH"])[:count]
        layout = SINGLE_ROW_LAYOUTS["default"]
    else:
        layout = SINGLE_ROW_LAYOUTS["default"]

    return row_positions(count, layout["x_min"], layout["x_max"], layout["y"])


def amp_image_knob_size(brand: str, image_path: str, default_size: float = 0.12) -> float:
    '''Returns the overlay knob size for an amp image'''
    normalised_brand = str(brand or "").strip().lower()
    image_name = Path(image_path).name.strip().lower()

    layout_9 = NINE_KNOB_LAYOUTS.get(image_name)
    if layout_9 is not None:
        return layout_9["knob_size"]

    if "vox" in normalised_brand:
        return NINE_KNOB_LAYOUTS["vox.png"]["knob_size"]

    layout = SINGLE_ROW_LAYOUTS.get(image_name)
    if layout is not None:
        return layout["knob_size"]

    return default_size


def amp_trim_color(brand: str, image_path: str, default_color: str = "#cfd5df") -> str:
    '''Returns the trim/text color for amp knobs and labels'''
    normalised_brand = str(brand or "").strip().lower()
    image_name = Path(image_path).name.strip().lower()

    layout_9 = NINE_KNOB_LAYOUTS.get(image_name)
    if layout_9 is not None:
        return str(layout_9["trim_color"])

    layout = SINGLE_ROW_LAYOUTS.get(image_name)
    if layout is not None:
        return str(layout["trim_color"])

    if "vox" in normalised_brand:
        return str(NINE_KNOB_LAYOUTS["vox.png"]["trim_color"])

    return default_color
