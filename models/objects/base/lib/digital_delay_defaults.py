"""Repair the old Digital Delay catalog's identical 10,010 Hz filter defaults."""


def repair_digital_delay_defaults(definitions, parameters):
    keys = {definition.get("gtx_name"): definition.get("key") for definition in definitions}
    high = keys.get("dide.highpass")
    low = keys.get("dide.howpass")
    if not high or not low:
        return parameters
    high_aliases = ("dide.highpass", high, "highpass")
    low_aliases = ("dide.howpass", low, "howpass", "lowpass")
    high_value = next((parameters[key] for key in high_aliases if key in parameters), None)
    low_value = next((parameters[key] for key in low_aliases if key in parameters), None)
    if high_value != 10010 or low_value != 10010:
        return parameters
    result = dict(parameters)
    for aliases, canonical, value in ((high_aliases, high, 120), (low_aliases, low, 12000)):
        for alias in aliases:
            if alias in result:
                result[alias] = value
        result[canonical] = value
    return result
