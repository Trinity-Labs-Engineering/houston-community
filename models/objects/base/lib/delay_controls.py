"""Delay presentation/range refresh. Saved transport values remain BPM."""
import json
from pathlib import Path

_CATALOG = json.loads((Path(__file__).parent / "pytarix/models/pedals/lib/Delay.json").read_text())
_TIMES = {pot["gtx_name"]: pot for pedal in _CATALOG for pot in pedal["pots"]
          if pot["gtx_name"].endswith(".bpm")}


def refresh_delay_definitions(definitions):
    result = []
    for definition in definitions:
        updated = dict(definition)
        pot = _TIMES.get(definition.get("gtx_name"))
        if pot:
            updated.update(min=pot["min_val"], max=pot["max_val"], step=pot["step"],
                           default_value=pot["default_val"], label=pot["display_name"],
                           display_name=pot["display_name"], pot_type=pot["pot_type"])
        result.append(updated)
    return result
