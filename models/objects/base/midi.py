"""HoustonObject collector for linked MIDI devices and ordered typed messages."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
from typing import Any

from .lib.pytarix.models.nasa import HoustonObject


def normalise_devices(source: Any) -> list[dict[str, Any]]:
    if not isinstance(source, list):
        return []
    devices: list[dict[str, Any]] = []
    ids: set[str] = set()
    channels: set[tuple[str, int]] = set()
    for entry in source:
        if not isinstance(entry, dict):
            continue
        device_id = str(entry.get("id") or "").strip()
        name = str(entry.get("name") or "").strip()
        try:
            channel = int(str(entry.get("channel", "")))
        except (ValueError, TypeError) as exc:
            raise ValueError("Linked MIDI devices require a channel from 1 to 16.") from exc
        port = str(entry.get("port") or "din").strip().lower()
        if not device_id or not name or not 1 <= channel <= 16 or port not in {"din", "bluetooth"}:
            raise ValueError("Linked MIDI devices require an id, name, valid port and channel from 1 to 16.")
        if device_id in ids or (port, channel) in channels:
            raise ValueError("Linked MIDI devices must have unique ids and one device per port/channel.")
        ids.add(device_id)
        channels.add((port, channel))
        device = {"id": device_id, "name": name, "channel": channel, "port": port}
        for key in ("libraryId", "pedalId"):
            value = str(entry.get(key) or "").strip()
            if value:
                device[key] = value
        devices.append(device)
    return devices


def normalise_messages(source: Any) -> list[dict[str, Any]]:
    """Retain incomplete editor rows without reinterpreting an explicit type."""
    if not isinstance(source, list):
        return []
    messages = []
    for entry in source:
        if not isinstance(entry, dict):
            continue
        controller = entry.get("controlChange", entry.get("control_change", entry.get("cc", "")))
        controller = "" if controller is None or str(controller).lower() == "none" else str(controller).strip()
        kind = str(entry.get("type") or ("cc" if controller else "pc")).lower()
        if kind not in {"cc", "pc"}:
            raise ValueError("MIDI messages must explicitly use CC or PC.")
        message = {"type": kind, "channel": str(entry.get("channel", entry.get("ch", "")) or ""), "controlChange": controller if kind == "cc" else "", "programChange": str(entry.get("programChange", entry.get("program_change", entry.get("pc", ""))))}
        for key in ("id", "deviceId", "functionId"):
            if entry.get(key):
                message[key] = str(entry[key])
        messages.append(message)
    return messages


@dataclass
class MidiMessages(HoustonObject):
    type: str = "MidiMessages"
    devices: list[dict[str, Any]] = field(default_factory=list)
    messages: list[dict[str, Any]] = field(default_factory=list)
    schema_version: str = "1.0"

    def __post_init__(self) -> None:
        super().__post_init__()
        self.type = "MidiMessages"
        self.devices = normalise_devices(self.devices)
        self.messages = normalise_messages(self.messages)

    @classmethod
    def from_dict(cls, source: dict[str, Any]) -> "MidiMessages":
        core = {key: deepcopy(source[key]) for key in HoustonObject._CORE_FIELDS if key in source and key != "type"}
        return cls(**core, devices=source.get("devices", source.get("midiDevices", [])), messages=source.get("messages", []))

    def to_dict(self) -> dict[str, Any]:
        payload = super().to_dict()
        payload.update({"schema_version": self.schema_version, "devices": normalise_devices(self.devices), "messages": normalise_messages(self.messages)})
        return payload
