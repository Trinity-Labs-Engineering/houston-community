"""Named Guitarix cabinet selections shared with the stack editor."""
from functools import lru_cache
import json
import math
from pathlib import Path


@lru_cache(maxsize=1)
def catalog():
    return json.loads(Path(__file__).with_suffix(".json").read_text())


def model_for_id(model_id):
    return next((model for model in catalog()["models"] if model["id"] == model_id), None)


def definitions():
    return [dict(control) for control in catalog()["controls"]]


def migrate_controls(controls):
    """Adopt calibration while retaining the old Level's relative adjustment.

    A new key distinguishes dB from the legacy 0.5–5 multiplier, including
    presets with only a parameter map or only stage metadata. Idempotent.
    """
    result = dict(controls) if isinstance(controls, dict) else {}
    if "cab_level_db" not in result and "cab_level" in result:
        try:
            level = float(result["cab_level"])
            level = min(5.0, max(0.5, level)) if math.isfinite(level) else 1.0
        except (TypeError, ValueError):
            level = 1.0
        # Native transfer: level * 10**(-0.1 * level); unity reference is 1.
        result["cab_level_db"] = round((20 * math.log10(level) - 2 * (level - 1)) * 2) / 2
    result.pop("cab_level", None)
    return result


def output_db(model_id, level_db):
    model = model_for_id(model_id)
    return float(level_db) + (model["outputTrimDb"] if model else 0.0)
