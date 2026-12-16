"""Refresh modulation ranges/defaults without changing saved native values or keys."""
import json
from pathlib import Path

_CATALOG = json.loads((Path(__file__).parent / "pytarix/models/pedals/lib/Modulation.json").read_text())
_CONTROLS = {pot["gtx_name"]: pot for pedal in _CATALOG for pot in pedal["pots"]
             if "default_val" in pot and "step" in pot}
_BASS_MODES = {source.split(".")[0]: pot for source, pot in _CONTROLS.items()
               if source.endswith(".bass_mode")}


def refresh_modulation_definitions(definitions):
    result = []
    for definition in definitions:
        updated = dict(definition)
        pot = _CONTROLS.get(definition.get("gtx_name"))
        if pot:
            updated.update(min=pot["min_val"], max=pot["max_val"],
                           default_value=pot["default_val"], step=pot["step"])
        result.append(updated)
    # Expanded presets carry their old control list. Add the new instrument
    # switch once, using the same Guitar default as a new pedal.
    sources = {definition.get("gtx_name", "") for definition in result}
    prefixes = {source.split(".")[0] for source in sources if source}
    for prefix, pot in _BASS_MODES.items():
        if prefix in prefixes and pot["gtx_name"] not in sources:
            result.append(dict(key=pot["key"], gtx_name=pot["gtx_name"],
                               label=pot["display_name"], display_name=pot["display_name"],
                               pot_type=pot["pot_type"], min=pot["min_val"], max=pot["max_val"],
                               default_value=pot["default_val"], step=pot["step"]))
    return result
