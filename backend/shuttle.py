"""Read the active logical racks and guard remote edits against scene changes."""
import math


def active_rack(context, params):
    with context.runtime_services_lock:
        configs = list(context.runtime_virtual_configs.items())
    return {"rack": [
        {"stackId": stack, "id": pedal["id"], "instanceId": pedal["instance_id"],
         "name": pedal["name"], "enabled": pedal.get("enabled", True),
         "parameters": pedal.get("parameters", {})}
        for stack, config in sorted(configs)
        for pedal in config.to_logical_list()
    ]}


def apply_parameter(config, instance, key, value, expected, *, preview=False):
    # The same lock guards recall, local edits and the preview worker. Check at
    # execution time because the scene may have changed while a preview queued.
    with config._runtime_lock:
        for pedal in config.to_logical_list():
            if pedal.get("instance_id") == instance:
                baseline = pedal.get("parameters", {}).get(key)
                if baseline is not None and baseline == expected and math.isfinite(value):
                    setter = config.preview_parameter if preview else config.set_parameter
                    return setter(instance, key, value)
        raise ValueError("The pedal or its value changed on Artemis. Try the control again.")
