"""Model registry for the Houston 0.9 RPC backend."""

from __future__ import annotations

from dataclasses import dataclass
from re import sub
from typing import Any

from models.objects.base.firmware import Firmware
from models.objects.base.footswitch import Footswitch
from models.objects.base.iov import IOV
from models.objects.base.lib.real_config import RealConfig
from models.objects.base.lib.real_pedal import RealPedal
from models.objects.base.lib.pytarix.models.nasa import HoustonObject
from models.objects.base.lib.virtual_amp import VirtualAmp
from models.objects.base.lib.virtual_config import VirtualConfig
from models.objects.base.lib.virtual_pedal import VirtualPedal
from models.objects.base.loops import Loops
from models.objects.base.mixer import Mixer
from models.objects.base.midi import MidiMessages
from models.objects.bank import Bank, Snapshot
from models.objects.preset import Preset
from models.objects.setlist import Setlist
from models.objects.song import Song


@dataclass(frozen=True)
class ModelRegistration:
    """One registered Houston model type."""

    name: str
    cls: type
    default_payload_type: str
    storage_folder: str


def _token(value: Any) -> str:
    return sub(r"[^a-z0-9]+", "", str(value or "").strip().lower())


MODEL_REGISTRY: dict[str, ModelRegistration] = {
    "generic": ModelRegistration("HoustonObject", HoustonObject, "Generic", "objects/generic"),
    "houstonobject": ModelRegistration("HoustonObject", HoustonObject, "Generic", "objects/generic"),
    "object": ModelRegistration("HoustonObject", HoustonObject, "Generic", "objects/generic"),
    "effectsetting": ModelRegistration("EffectSetting", HoustonObject, "EffectSetting", "effects"),
    "midiutility": ModelRegistration("MidiUtility", HoustonObject, "MidiUtility", "objects/midi-utilities"),
    "bank": ModelRegistration("Bank", Bank, "Bank", "banks"),
    "snapshot": ModelRegistration("Snapshot", Snapshot, "Snapshot", "banks"),
    "preset": ModelRegistration("Preset", Preset, "Preset", "presets"),
    "song": ModelRegistration("Song", Song, "Song", "songs"),
    "setlist": ModelRegistration("Setlist", Setlist, "Setlist", "setlists"),
    "firmware": ModelRegistration("Firmware", Firmware, "Firmware", "objects/firmware"),
    "iov": ModelRegistration("IOV", IOV, "IOV", "objects/iov"),
    "loops": ModelRegistration("Loops", Loops, "Loops", "objects/loops"),
    "mixer": ModelRegistration("Mixer", Mixer, "Mixer", "objects/mixer"),
    "midimessages": ModelRegistration("MidiMessages", MidiMessages, "MidiMessages", "objects/midi"),
    "footswitch": ModelRegistration("Footswitch", Footswitch, "Footswitch", "objects/footswitch"),
    "realconfig": ModelRegistration("RealConfig", RealConfig, "RealConfig", "objects/realconfig"),
    "realpedal": ModelRegistration("RealPedal", RealPedal, "RealPedal", "real-pedals"),
    "virtualconfig": ModelRegistration("VirtualConfig", VirtualConfig, "VirtualConfig", "objects/virtualconfig"),
    "virtualpedal": ModelRegistration("VirtualPedal", VirtualPedal, "virtual", "objects/virtualpedal"),
    "virtualamp": ModelRegistration("VirtualAmp", VirtualAmp, "amp", "objects/virtualamp"),
}


TYPE_ALIASES: dict[str, str] = {
    "presets": "preset",
    "banks": "bank",
    "snapshots": "snapshot",
    "songs": "song",
    "setlists": "setlist",
    "virtualconfigs": "virtualconfig",
    "virtualconfigurations": "virtualconfig",
    "virtualpedals": "virtualpedal",
    "virtualamps": "virtualamp",
    "realconfigs": "realconfig",
    "realpedals": "realpedal",
    "effectsettings": "effectsetting",
}


def registered_types() -> list[str]:
    """Return canonical registered model names."""

    seen: set[str] = set()
    names: list[str] = []
    for registration in MODEL_REGISTRY.values():
        if registration.name in seen:
            continue
        seen.add(registration.name)
        names.append(registration.name)
    return names


def get_registration(type_name: Any) -> ModelRegistration:
    """Resolve one user supplied type token into a model registration."""

    key = _token(type_name)
    key = TYPE_ALIASES.get(key, key)
    registration = MODEL_REGISTRY.get(key)
    if registration is None:
        raise KeyError(str(type_name or ""))
    return registration
