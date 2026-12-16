"""A shared virtual rig and its per-slot performance values."""
from copy import deepcopy
from dataclasses import dataclass, field
from hashlib import sha256
import json
from math import isfinite
from pathlib import Path

from .base.mixer import Mixer
from .base.lib.pytarix.models.nasa import HoustonObject


LANES = ("primary", "secondary")
STAGES = ("head", "nam", "ir")
FLAME = "#F15025"
DEFAULT_BANK_ROUTE_IOV = 0x50


def numbers(values):
    if not isinstance(values, dict) or not all(
        type(value) in (float, int) and isfinite(value) for value in values.values()
    ):
        raise ValueError("Effect controls require finite numeric values.")
    return dict(values)


def identity_key(slot):
    """Keep controls with the same effect instance, including across a Bank reorder."""
    return sha256(json.dumps(slot, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:32]


def amp_stage_identities(slot):
    config = slot.get("metadata", {}).get("amp_stage_config")
    if not config:
        return {}
    head, nam, ir = (config.get(stage, {}) for stage in STAGES)
    present = {"head": bool(head.get("modelId") or head.get("tubeIndex", 18) != 18),
               "nam": bool(nam.get("fileA") or nam.get("fileB")),
               "ir": bool(ir.get("modelId") or ir.get("cabFile") or ir.get("micFile"))}
    return {stage: config[stage] for stage in STAGES if present[stage]}


def amp_stage_in_use(slot, state, stage):
    return (state.get("enabled", True) and stage in amp_stage_identities(slot)
            and state.get("stages", {}).get(stage, {}).get("enabled", True))


def slot_in_use(slot, state):
    if slot.get("metadata", {}).get("amp_stage_config"):
        return any(amp_stage_in_use(slot, state, stage) for stage in STAGES)
    return state.get("enabled", True)


def changed_amp_stages(original, replacement):
    if not replacement or original.get("type") != "amp" or replacement.get("type") != "amp":
        return None
    for key in ("id", "instance_id"):
        if original.get(key) != replacement.get(key):
            return None
    for slot in (original, replacement):
        if not slot.get("metadata", {}).get("amp_stage_config"):
            return None
    old, new = amp_stage_identities(original), amp_stage_identities(replacement)
    return {stage for stage in STAGES if old.get(stage) != new.get(stage)}


def split_stacks(payload):
    """Partition editor slots by position. Files and model IDs stay on the bank."""
    slots, values = {}, {}
    secondary = payload.get("virtual_stacks", {}).get("secondary", [])
    for lane, stack in zip(LANES, (payload.get("virtual_stack", []), secondary)):
        slots[lane], values[lane] = [], {}
        for pedal in stack:
            slot = {key: pedal[key] for key in ("id", "name", "type", "instance_id", "color") if key in pedal}
            if not slot.get("id"):
                raise ValueError("Bank slot requires an effect identity.")
            state = {"enabled": pedal.get("enabled", True)}
            if pedal.get("parameters"):
                state["parameters"] = numbers(pedal["parameters"])
            metadata = pedal.get("metadata", {})
            if metadata.get("expression_assignments"):
                state["expression_assignments"] = deepcopy(metadata["expression_assignments"])
            identity = {k: deepcopy(v) for k, v in metadata.items() if k in (
                "source_id", "runtime_gtx_prefix", "nam_path", "ir_path", "artwork_slug",
                "nam_collection_id", "nam_collection_name", "ir_collection_id", "ir_collection_name",
                "tone3000_browser", "nam_source", "amp_stage_config",
            )}
            stages = identity.get("amp_stage_config", {})
            for stage in STAGES:
                if stage not in stages:
                    continue
                config = stages[stage]
                config.pop("recipe", None)  # Reconstructed from the versioned amp catalogue.
                controls = {}
                if "enabled" in config:
                    controls["enabled"] = config.pop("enabled")
                if "controls" in config:
                    controls["controls"] = numbers(config.pop("controls"))
                if controls:
                    state.setdefault("stages", {})[stage] = controls
            if identity:
                slot["metadata"] = identity
            slots[lane].append(slot)
            key = identity_key(slot)
            if key in values[lane]:
                raise ValueError("Bank slots require distinct effect instances.")
            values[lane][key] = state
    return slots, values


@dataclass
class Bank(HoustonObject):
    type: str = "Bank"
    slots: dict = field(default_factory=dict)
    tag: str = ""
    color: str = FLAME
    route_iov: int = DEFAULT_BANK_ROUTE_IOV

    @property
    def revision(self):
        if self.route_iov == DEFAULT_BANK_ROUTE_IOV:
            return identity_key(self.slots)
        return identity_key({"slots": self.slots, "route_iov": self.route_iov})

    def snapshot_paths(self):
        return sorted(Path(self.path).parent.glob("*/preset.json"))

    def summary(self):
        return {"path": str(self.path), "name": self.name, "tag": self.tag, "color": self.color}

    def editor_info(self, exclude_path=None, snapshots=None):
        if snapshots is None:
            snapshots = {path: Snapshot.load(path) for path in self.snapshot_paths()}
        keys = {lane: {} for lane in LANES}
        used_stages = {lane: {} for lane in LANES}
        summaries = []
        by_key = {lane: {identity_key(slot): slot for slot in self.slots[lane]} for lane in LANES}
        for path, snapshot in snapshots.items():
            # The collection key is also the navigation ID for unsaved snapshots.
            summaries.append({**snapshot.to_summary_dict(self), "path": str(path)})
            if path == exclude_path:
                continue
            for lane in LANES:
                for key, state in snapshot.values[lane].items():
                    slot = by_key[lane].get(key)
                    if slot and slot_in_use(slot, state):
                        keys[lane].setdefault(key, []).append(snapshot.name)
                        for stage in STAGES:
                            if amp_stage_in_use(slot, state, stage):
                                instance_id = slot.get("instance_id", slot["id"])
                                used_stages[lane].setdefault(instance_id, {}).setdefault(stage, []).append(snapshot.name)
        used = {lane: {
            slot.get("instance_id", slot["id"]): keys[lane][identity_key(slot)]
            for slot in self.slots[lane] if identity_key(slot) in keys[lane]
        } for lane in LANES}
        return {**self.summary(), "snapshots": summaries, "used": used, "usedStages": used_stages}

    def to_library_dict(self):
        return {**self.to_dict(), "path": str(self.path)}

    def to_dict(self):
        return {"type": self.type, "name": self.name, "tag": self.tag, "color": self.color,
                "route_iov": self.route_iov, "slots": self.slots}


def snapshot_mixer(payload=None):
    """Keep the playable mixer state inline with the snapshot's performance values."""
    mixer = Mixer.from_dict(payload) if payload else Mixer()
    compact = mixer.to_dict()
    return {key: compact[key] for key in ("schema_version", "data", "metadata", "config") if key in compact}


@dataclass
class Snapshot(HoustonObject):
    type: str = "Snapshot"
    values: dict = field(default_factory=dict)
    mixer: dict = field(default_factory=snapshot_mixer)
    tag: str | None = None
    color: str = FLAME

    @property
    def bank_path(self):
        return Path(self.path).parent.parent / "bank.json"

    def to_dict(self):
        return {"type": self.type, "name": self.name, "tag": self.tag, "color": self.color, "values": self.values, "mixer": self.mixer}

    def to_library_dict(self):
        return {**self.to_dict(), **self.to_summary_dict()}

    def to_summary_dict(self, bank=None):
        bank = bank if bank is not None else Bank.load(self.bank_path)
        return {"path": str(self.path), "name": self.name, "description": bank.name,
                "tag": bank.name if self.tag is None else self.tag, "color": self.color}

    def merge(self, include_missing=True, max_depth=20):
        return self.merge_for_bank(Bank.load(self.bank_path))

    def merge_for_bank(self, bank):
        stacks = deepcopy(bank.slots)
        for lane in LANES:
            for slot in stacks[lane]:
                state = self.values[lane].get(identity_key(slot))
                if state is None:
                    state = {"enabled": False, "stages": {
                        stage: {"enabled": False} for stage in amp_stage_identities(slot)
                    }}
                slot["enabled"] = bool(state["enabled"])
                slot["parameters"] = numbers(state.get("parameters", {}))
                if state.get("expression_assignments"):
                    slot.setdefault("metadata", {})["expression_assignments"] = deepcopy(state["expression_assignments"])
                for stage, controls in state.get("stages", {}).items():
                    config = slot["metadata"]["amp_stage_config"][stage]
                    if "enabled" in controls:
                        config["enabled"] = bool(controls["enabled"])
                    if "controls" in controls:
                        config["controls"] = numbers(controls["controls"])
        route = {"route_iov": bank.route_iov, "route_slots": 1, "route_misc": 0xc0,
                 "virtual_route": {"v1": 3, "v2": 6}}
        summary = self.to_summary_dict(bank)
        return {**summary, "type": "Snapshot", "bank_path": str(bank.path), "bank_revision": bank.revision,
                "mixer": deepcopy(self.mixer), "bank_name": bank.name, "bank_tag": bank.tag, "bank_color": bank.color,
                "metadata": {"recorder_enabled": True, "tag": summary["tag"],
                             "ui_state": {"editor_variant": "virtual-only", "path_b_mode": "parallel"}},
                "virtual_stack": stacks["primary"], "virtual_stacks": stacks,
                "route_state": route, **route}
