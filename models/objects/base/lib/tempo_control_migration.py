"""Convert saved pre-BPM controls once, identified by their old DSP IDs."""
from copy import deepcopy
import json
from pathlib import Path

_RULES = json.loads((Path(__file__).parent / "pytarix/models/pedals/tempo-control-migrations.json").read_text())


def migrate_tempo_controls(definitions, parameters, metadata):
    definitions, parameters, metadata = deepcopy(definitions), dict(parameters), deepcopy(metadata)
    assignments = metadata.get("expression_assignments", {})
    if not isinstance(assignments, dict):
        assignments = {}
    changed = False
    for definition in definitions:
        old_id = definition.get("gtx_name", "")
        rule = _RULES.get(old_id)
        if rule is None:
            legacy = next(((old, candidate) for old, candidate in _RULES.items()
                           if candidate["gtx_name"] == old_id
                           and (old in parameters or old.split(".")[-1] in parameters)), None)
            if legacy is None:
                continue
            old_id, rule = legacy
        changed = True

        def convert(value):
            value = float(value)
            if rule["conversion"] == "depth":
                return rule["default_value"]
            value = (60000 / value if value > 0 else rule["max"]) if rule["conversion"] == "ms" else value * 60
            return max(rule["min"], min(rule["max"], value))

        key = rule["gtx_name"].split(".")[-1]
        aliases = list(dict.fromkeys([old_id, old_id.split(".")[-1]] +
                                    ([definition["key"]] if definition["gtx_name"] == old_id else [])))
        value = next((parameters[alias] for alias in aliases if alias in parameters), None)
        assignment = next((assignments[alias] for alias in aliases if alias in assignments), None)
        for alias in aliases:
            parameters.pop(alias, None)
            assignments.pop(alias, None)
        parameters[key] = rule["default_value"] if value is None else convert(value)
        if assignment is not None:
            if isinstance(assignment, dict) and assignment.get("source") != "clock":
                a = convert(assignment.get("minimum", rule["legacy_min"]))
                b = convert(assignment.get("maximum", rule["legacy_max"]))
                assignment["minimum"] = 0 if rule["conversion"] == "depth" else min(a, b)
                assignment["maximum"] = 1 if rule["conversion"] == "depth" else max(a, b)
                if rule["conversion"] == "ms":
                    assignment["inverted"] = not assignment.get("inverted", False)
            assignments[key] = assignment
        definition.update({k: v for k, v in rule.items() if k not in ("conversion", "legacy_min", "legacy_max")})
        definition["key"] = key
        definition["display_name"] = rule["label"]
        definition["step"] = 1 if rule["label"] == "BPM" else 0.01
    if changed:
        metadata["parameter_defs"] = deepcopy(definitions)
    return definitions, parameters, metadata
