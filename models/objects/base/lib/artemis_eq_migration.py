"""One-way 11-band EQ migration, retaining original settings for recovery.

The old filterbank and new biquads have different responses. Map control intent,
not a claim of sample-identical sound. Called on hydration, never the audio path.
"""
from __future__ import annotations
from copy import deepcopy
from functools import lru_cache
import json
import math
import re
from pathlib import Path

_ROOT = Path(__file__).parent / "pytarix/models/pedals"

@lru_cache(maxsize=1)
def _catalog():
    legacy = json.loads((_ROOT / "legacy-eq.json").read_text())
    current = next(p for p in json.loads((_ROOT / "lib/EQ.json").read_text()) if p["name"] == "Artemis EQ")
    return legacy, current


def migrate_artemis_eq(source: dict) -> dict:
    metadata = source.get("metadata") if isinstance(source.get("metadata"), dict) else {}
    if source.get("type") == "amp" or source.get("effect_type") == "amp" or "amp_stage_config" in metadata:
        return source
    raw_definitions = source.get("parameter_defs") or metadata.get("parameter_defs") or []
    definitions = [d for d in raw_definitions if isinstance(d, dict)] if isinstance(raw_definitions, list) else []
    name = str(source.get("name", "")).lower()
    ids = {str(d.get("gtx_name", "")).lower() for d in definitions}
    # Expand old Artemis shape bounds before parameter values are clamped.
    # This runs on hydration only and preserves all existing keys and settings.
    if name == "artemis eq" or "artemis_eq.b1_frequency" in ids:
        changed = False
        def upgrade(raw):
            nonlocal changed
            if not isinstance(raw, list):
                return raw
            result = []
            for definition in raw:
                if (isinstance(definition, dict)
                        and re.fullmatch(r"artemis_eq\.b(?:[1-9]|1[0-6])_shape", str(definition.get("gtx_name", "")))
                        and (definition.get("max", definition.get("max_val")) != 7
                             or definition.get("max_val", definition.get("max")) != 7)):
                    definition = {**definition, "min": 0, "min_val": 0, "max": 7, "max_val": 7}
                    changed = True
                result.append(definition)
            return result
        upgraded = {key: upgrade(source[key]) for key in ("parameter_defs", "parameterDefs") if key in source}
        upgraded_metadata = {**metadata}
        if "parameter_defs" in metadata:
            upgraded_metadata["parameter_defs"] = upgrade(metadata["parameter_defs"])
        return {**source, **upgraded, "metadata": upgraded_metadata} if changed else source
    # Fast exit for the vast majority of pedals; no catalog reads on this path.
    if not (name in {"11-band graphic eq", "11-band parametric eq"}
            or {"graphiceq.g1", "graphiceq.g2"}.issubset(ids)
            or {"eqs.fs31_25", "eqs.fs1k"}.issubset(ids)):
        return source
    graphic = name == "11-band graphic eq" or any(i.startswith("graphiceq.") for i in ids)
    legacy, current = _catalog()
    old = legacy[0 if graphic else 1]
    if not definitions:
        definitions = [{**d, "key": re.sub(r"[^a-z0-9]+", "_", d["display_name"].lower()).strip("_")} for d in old["pots"]]
    raw_values = source.get("parameters", source.get("params", {}))
    values = raw_values if isinstance(raw_values, dict) else {}
    def value(gtx, fallback):
        d = next((d for d in definitions if str(d.get("gtx_name", "")).lower() == gtx.lower()), {})
        for key in (d.get("key"), gtx, gtx.split(".")[-1]):
            v = values.get(key)
            if isinstance(v, (int, float)) and math.isfinite(v):
                return v
        return fallback
    new_defs = [{**d, "label": d["display_name"], "min": d["min_val"], "max": d["max_val"]} for d in current["pots"]]
    new_values = {d["key"]: d["default_value"] for d in new_defs}
    suffixes = ["31_25", "62_5", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"]
    frequencies = [31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] + ([18000] if graphic else [])
    raw_assignments = metadata.get("expression_assignments", {})
    assignments = raw_assignments if isinstance(raw_assignments, dict) else {}
    new_assignments = {}
    for i, frequency in enumerate(frequencies):
        old_id = f"graphiceq.g{i+1}" if graphic else f"eqs.fs{suffixes[i]}"
        gain = max(-24, min(24, value(old_id, 0)))
        q = 1 if graphic else max(.1, min(18, value(f"eqs.Qs{suffixes[i]}", 1)))
        prefix = f"b{i+1}_"
        new_values.update({prefix+"enabled": int(gain != 0), prefix+"frequency": frequency,
                           prefix+"gain": gain, prefix+"q": q,
                           prefix+"shape": 1 if i == 0 else 2 if i == len(frequencies)-1 else 0})
        definition = next((d for d in definitions if str(d.get("gtx_name", "")).lower() == old_id.lower()), {})
        for alias in (definition.get("key"), old_id, old_id.split(".")[-1]):
            if alias in assignments:
                assignment = deepcopy(assignments[alias])
                if isinstance(assignment, dict):
                    for bound in ("minimum", "maximum"):
                        if isinstance(assignment.get(bound), (int, float)):
                            assignment[bound] = max(-24, min(24, assignment[bound]))
                new_assignments[prefix+"gain"] = assignment
                new_values[prefix+"enabled"] = 1
                break
    new_metadata = {**metadata, "source_id": current["id"], "runtime_gtx_prefix": "artemis_eq", "parameter_defs": new_defs,
                    "expression_assignments": new_assignments,
                    "artemis_eq_migration": {"name": source.get("name"), "parameters": deepcopy(values),
                        "parameter_defs": deepcopy(definitions), "expression_assignments": deepcopy(assignments),
                        "response_changed": True}}
    return {**source, "id": current["id"], "name": current["name"], "parameters": new_values,
            "parameter_defs": new_defs, "metadata": new_metadata}
