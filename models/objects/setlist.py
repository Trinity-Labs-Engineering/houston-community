"""HoustonObject type for ordered setlist documents."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .base._acp_common import _clean_text
from .base.color import normalise_hex_color
from .base.lib.pytarix.models.nasa import HoustonObject
from .song import Song


DEFAULT_COLOR = "#52525B"
CURRENT_SCHEMA_VERSION = "3.0"


def _normalise_midi_address(value: Any) -> str:
    """Normalise one channel-less MIDI Control Change address."""
    text = _clean_text(value).replace(".", ",")
    left, separator, right = text.partition(",")
    if not separator:
        return ""
    try:
        controller = int(left.strip())
        midi_value = int(right.strip())
    except (TypeError, ValueError):
        return ""
    if not (0 <= controller <= 127 and 0 <= midi_value <= 127):
        return ""
    return f"{controller},{midi_value}"


def _normalise_midi_addresses(source: Any) -> list[str]:
    """Normalise one legacy ordered list of MIDI addresses, if complete."""
    if isinstance(source, str):
        source = [source]
    if not isinstance(source, (list, tuple)):
        return []
    addresses: list[str] = []
    for value in source:
        address = _normalise_midi_address(value)
        if not address:
            return []
        addresses.append(address)
    return addresses


def _setlist_data_root(owner: HoustonObject) -> Path | None:
    """Resolve the Houston data root from a setlist document path."""
    if not owner.path:
        return None
    path = owner._canonical_json_path(owner.path)
    for parent in path.parents:
        if parent.name.lower() == "setlists":
            return parent.parent
    return None


def _song_midi_entries(owner: HoustonObject) -> list[Any]:
    """Load enriched song rows from the always-current Houston MIDI map."""
    data_root = _setlist_data_root(owner)
    if data_root is None:
        return []
    try:
        from backend.midi_map import generate_midi_map_entries

        return [
            entry
            for entry in generate_midi_map_entries(data_root)
            if entry.message_type == "cc" and entry.target_type == "song"
        ]
    except Exception:
        return []


def _resolve_midi_song_paths(owner: HoustonObject, addresses: list[str]) -> list[str]:
    """Resolve schema-2 MIDI addresses back to current song document paths."""
    entries_by_address = {entry.address: entry for entry in _song_midi_entries(owner)}
    return [
        _setlist_path(owner, getattr(entries_by_address.get(address), "target_path", ""))
        if address in entries_by_address
        else ""
        for address in addresses
    ]


def _resolve_song_paths_from_summaries(owner: HoustonObject, summaries: Any) -> list[str]:
    """Resolve new setlist entries to stable song document paths.

    This lookup is only used while accepting a manager payload that contains a
    song id but not its path.  The resulting path is persisted, so subsequent
    reads never depend on the MIDI-map allocation.
    """
    entries = _song_midi_entries(owner)
    raw_summaries = summaries if isinstance(summaries, list) else []
    resolved: list[str] = []
    for summary in raw_summaries:
        entry = summary if isinstance(summary, dict) else {}
        song_id = _clean_text(entry.get("songId", entry.get("song_id", "")))
        name = _clean_text(entry.get("name", ""))
        matches = [candidate for candidate in entries if song_id and candidate.target_id == song_id]
        if not matches and not song_id and name:
            matches = [candidate for candidate in entries if candidate.target_name == name]
        resolved.append(_setlist_path(owner, matches[0].target_path) if len(matches) == 1 else "")
    return resolved


def _normalise_metadata(source: Any) -> dict[str, Any]:
    """Normalise one metadata mapping."""
    return deepcopy(source) if isinstance(source, dict) else {}


def _setlist_path(owner: HoustonObject, value: Any) -> str:
    """Resolve one song reference relative to the owning setlist document."""
    text = _clean_text(value)
    if not text:
        return ""
    base_dir = owner._canonical_json_path(owner.path).parent if owner.path else None
    return str(owner._canonical_json_path(text, base=base_dir))


def _normalise_song_paths(owner: HoustonObject, source: Any) -> list[str]:
    """Normalise one ordered song-path list while preserving holes."""
    if source is None:
        return []
    if isinstance(source, (str, Path)):
        source = [source]
    if not isinstance(source, (list, tuple)):
        return []

    song_paths: list[str] = []
    for entry in source:
        if isinstance(entry, HoustonObject):
            song_paths.append(_setlist_path(owner, entry.path))
        elif isinstance(entry, dict):
            song_paths.append(_setlist_path(owner, entry.get("path", "")))
        else:
            song_paths.append(_setlist_path(owner, entry))
    return song_paths


def _normalise_song_documents(source: Any) -> list[dict[str, Any]]:
    """Normalise one embedded song-document list."""
    if not isinstance(source, list):
        return []

    documents: list[dict[str, Any]] = []
    for entry in source:
        if isinstance(entry, Song):
            documents.append(entry.to_dict())
        elif isinstance(entry, dict):
            documents.append(deepcopy(entry))
        elif hasattr(entry, "to_dict") and callable(entry.to_dict):
            try:
                payload = entry.to_dict()
            except Exception:
                continue
            if isinstance(payload, dict):
                documents.append(deepcopy(payload))
    return documents


def _trim_trailing_empty_paths(paths: list[str]) -> list[str]:
    """Drop trailing empty placeholders from one song-path list."""
    trimmed = list(paths)
    while trimmed and not _clean_text(trimmed[-1]):
        trimmed.pop()
    return trimmed


def _fill_song_paths(
    owner: HoustonObject,
    song_paths: list[str],
    current_setlist_songs: Any,
    song_documents: list[dict[str, Any]],
) -> list[str]:
    """Backfill ordered song paths from summaries and embedded documents."""
    resolved = list(song_paths)

    for source in (current_setlist_songs, song_documents):
        entries = source if isinstance(source, list) else []
        for index, entry in enumerate(entries):
            if not isinstance(entry, dict):
                continue
            if index >= len(resolved):
                resolved.extend("" for _ in range(index + 1 - len(resolved)))
            if resolved[index]:
                continue
            resolved[index] = _setlist_path(owner, entry.get("path", ""))

    return _trim_trailing_empty_paths(resolved)


def _coerce_preset_slot(value: Any, *, fallback: int = 1) -> int:
    """Clamp one preset-slot identifier into the supported `1..5` range."""
    try:
        resolved = int(value)
    except (TypeError, ValueError):
        resolved = fallback
    if 1 <= resolved <= Song.MAX_PRESETS:
        return resolved
    return fallback


def _normalise_deleted_slots(source: Any) -> list[int]:
    """Normalise one deleted-slot payload from a song summary or document."""
    if isinstance(source, (int, float)):
        source = [source]
    if not isinstance(source, (list, tuple, set)):
        return []

    deleted: list[int] = []
    seen: set[int] = set()
    for value in source:
        try:
            slot = int(value)
        except (TypeError, ValueError):
            continue
        if slot < 1 or slot > Song.MAX_PRESETS or slot in seen:
            continue
        seen.add(slot)
        deleted.append(slot)
    return deleted


def _resolve_song_preset_slot(
    song_payload: dict[str, Any] | None,
    summary_payload: dict[str, Any] | None,
    *,
    override: Any = None,
) -> int:
    """Resolve the preferred preset slot for one setlist song entry."""
    deleted_slots = _normalise_deleted_slots(
        (song_payload or {}).get("deletedSlots", (song_payload or {}).get("deleted_slots", []))
    )
    candidates = [
        override,
        (summary_payload or {}).get("defaultPresetSlot"),
        (summary_payload or {}).get("default_preset_slot"),
        (song_payload or {}).get("defaultPresetSlot"),
        (song_payload or {}).get("default_preset_slot"),
        1,
    ]

    for candidate in candidates:
        if candidate is None:
            continue
        if isinstance(candidate, str) and not candidate.strip():
            continue
        slot = _coerce_preset_slot(candidate, fallback=1)
        if slot not in deleted_slots:
            return slot

    for slot in range(1, Song.MAX_PRESETS + 1):
        if slot not in deleted_slots:
            return slot
    return 1


def _normalise_active_song_index(value: Any, song_count: int) -> int:
    """Clamp one active-song index into the current song-count bounds."""
    try:
        resolved = int(value)
    except (TypeError, ValueError):
        resolved = 0
    if song_count <= 0:
        return 0
    return max(0, min(song_count - 1, resolved))


def _setlist_id(name: str, path: str, metadata: dict[str, Any]) -> str:
    """Resolve one stable setlist identifier."""
    explicit_id = _clean_text(metadata.get("id"))
    if explicit_id:
        return explicit_id
    if path:
        return Path(path).stem
    compact = "-".join(segment for segment in name.lower().split() if segment)
    return compact or "setlist"


def _created_at(creation_time: str, metadata: dict[str, Any]) -> str:
    """Resolve one preferred created-at timestamp."""
    return (
        _clean_text(metadata.get("created_at"))
        or _clean_text(metadata.get("createdAt"))
        or creation_time
    )


def _normalise_current_setlist_songs(
    source: Any,
    song_paths: list[str],
    *,
    song_documents: list[dict[str, Any]] | None = None,
    song_payloads: list[dict[str, Any] | None] | None = None,
) -> list[dict[str, Any]]:
    """Normalise one ordered setlist summary list."""
    raw_entries = source if isinstance(source, list) else []
    documents = song_documents or []
    payloads = song_payloads or []
    total_entries = max(len(raw_entries), len(song_paths), len(documents), len(payloads))
    if total_entries <= 0:
        return []

    summaries: list[dict[str, Any]] = []
    for index in range(total_entries):
        raw_entry = raw_entries[index] if index < len(raw_entries) and isinstance(raw_entries[index], dict) else {}
        song_document = documents[index] if index < len(documents) else None
        song_payload = payloads[index] if index < len(payloads) else None

        path_value = ""
        if index < len(song_paths):
            path_value = _clean_text(song_paths[index])
        if not path_value and isinstance(raw_entry, dict):
            path_value = _clean_text(raw_entry.get("path", ""))
        if not path_value and isinstance(song_document, dict):
            path_value = _clean_text(song_document.get("path", ""))
        if not path_value and isinstance(song_payload, dict):
            path_value = _clean_text(song_payload.get("path", ""))

        song_id = _clean_text((song_payload or {}).get("id", ""))
        if not song_id:
            song_id = _clean_text(raw_entry.get("songId", raw_entry.get("song_id", "")))
        if not song_id and isinstance(song_document, dict):
            song_id = _clean_text(song_document.get("id", ""))
        if not song_id and isinstance(song_payload, dict):
            song_id = _clean_text(song_payload.get("id", ""))
        if not song_id and path_value:
            song_id = Path(path_value).stem
        if not song_id:
            song_id = f"song-{index + 1}"

        entry_id = _clean_text(raw_entry.get("id", ""))
        if not entry_id and isinstance(song_document, dict):
            metadata = song_document.get("metadata", {})
            if isinstance(metadata, dict):
                entry_id = _clean_text(metadata.get("setlist_song_id", ""))
        if not entry_id:
            entry_id = song_id

        name = _clean_text((song_payload or {}).get("name", ""))
        if not name:
            name = _clean_text(raw_entry.get("name", ""))
        if not name and isinstance(song_document, dict):
            name = _clean_text(song_document.get("name", ""))
        if not name and isinstance(song_payload, dict):
            name = _clean_text(song_payload.get("name", ""))
        if not name:
            name = f"Song {index + 1}"

        default_preset_slot = _resolve_song_preset_slot(song_payload, raw_entry)
        if isinstance(song_document, dict) and not raw_entry.get("defaultPresetSlot") and not raw_entry.get("default_preset_slot"):
            default_preset_slot = _resolve_song_preset_slot(song_document, raw_entry)

        summary: dict[str, Any] = {
            "id": entry_id,
            "songId": song_id,
            "name": name,
            "defaultPresetSlot": default_preset_slot,
        }
        if path_value:
            summary["path"] = path_value
        summaries.append(summary)

    seen_ids: set[str] = set()
    for index, summary in enumerate(summaries):
        base_id = _clean_text(summary.get("id", "")) or _clean_text(summary.get("songId", "")) or f"song-{index + 1}"
        resolved_id = base_id
        if resolved_id in seen_ids:
            resolved_id = f"{base_id}-{index + 1}"
        seen_ids.add(resolved_id)
        summary["id"] = resolved_id

    return summaries


@dataclass
class Setlist(HoustonObject):
    """Schema-3 setlist backed by ordered, stable song-file references."""

    type: str = "Setlist"
    notes: str = ""
    tag: str = ""
    color: str = DEFAULT_COLOR
    schema_version: str = CURRENT_SCHEMA_VERSION
    metadata: dict[str, Any] = field(default_factory=dict)
    song_paths: list[str] = field(default_factory=list)
    current_setlist_songs: list[dict[str, Any]] = field(default_factory=list)
    active_song_index: int = 0
    songs: list[Any] = field(default_factory=list)
    extra: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        raw_data = deepcopy(self.data)
        super().__post_init__()
        self.type = "Setlist"
        self.notes = str(self.notes or "").strip()
        self.tag = str(self.tag or "").strip()
        self.color = normalise_hex_color(self.color, DEFAULT_COLOR)
        self.schema_version = CURRENT_SCHEMA_VERSION
        self.metadata = _normalise_metadata(self.metadata)
        self._summary_source = deepcopy(self.current_setlist_songs) if isinstance(self.current_setlist_songs, list) else []
        self.songs = _normalise_song_documents(self.songs)
        self._legacy_midi_addresses = _normalise_midi_addresses(raw_data)
        legacy_data_paths = [] if self._legacy_midi_addresses else raw_data
        song_path_source = self.song_paths if self.song_paths else legacy_data_paths
        if not song_path_source and self.songs:
            song_path_source = self.songs
        self.song_paths = _fill_song_paths(
            self,
            _normalise_song_paths(self, song_path_source),
            self._summary_source,
            self.songs,
        )
        if self._legacy_midi_addresses and not any(_clean_text(path) for path in self.song_paths):
            self.song_paths = _resolve_midi_song_paths(self, self._legacy_midi_addresses)
        if not any(_clean_text(path) for path in self.song_paths) and self._summary_source:
            self.song_paths = _resolve_song_paths_from_summaries(self, self._summary_source)
        self.current_setlist_songs = _normalise_current_setlist_songs(
            self._summary_source,
            self.song_paths,
            song_documents=self.songs,
        )
        self.active_song_index = _normalise_active_song_index(self.active_song_index, self.song_count)
        self.extra = deepcopy(self.extra) if isinstance(self.extra, dict) else {}
        self._sync_song_references()

    def _sync_song_references(self) -> None:
        """Keep schema-3 `data` aligned with ordered song-file references."""
        self.data = self._normalise_data_references(self.song_paths)

    @property
    def needs_reference_migration(self) -> bool:
        """Whether this object was loaded from legacy MIDI-address storage."""
        return bool(getattr(self, "_legacy_midi_addresses", []))

    @property
    def setlist_id(self) -> str:
        """Expose the setlist identifier used by manager/library payloads."""
        return _setlist_id(self.name, str(self.path or ""), self.metadata)

    @property
    def created_at(self) -> str:
        """Expose the preferred created-at timestamp."""
        return _created_at(self.creation_time, self.metadata)

    @property
    def song_count(self) -> int:
        """Return the logical song-entry count for this setlist."""
        return max(
            len(self.current_setlist_songs),
            len(self.song_paths),
            len(self.songs),
        )

    def add_song(self, song: Any, *, default_preset_slot: Any | None = None) -> None:
        """Append one song entry to the end of this setlist."""
        song_document = _normalise_song_documents([song])
        path_value = ""
        if song_document:
            path_value = _setlist_path(self, song_document[0].get("path", ""))
            self.songs.append(song_document[0])
        else:
            path_value = _setlist_path(self, song)

        next_paths = list(self.song_paths)
        next_paths.append(path_value)
        next_summaries = list(getattr(self, "_summary_source", self.current_setlist_songs))
        if not next_summaries and self.current_setlist_songs:
            next_summaries = list(self.current_setlist_songs)
        next_summaries.append(
            {
                "defaultPresetSlot": _coerce_preset_slot(default_preset_slot, fallback=1),
            }
        )
        self._summary_source = deepcopy(next_summaries)
        self.song_paths = _fill_song_paths(self, next_paths, next_summaries, self.songs)
        self.current_setlist_songs = _normalise_current_setlist_songs(
            next_summaries,
            self.song_paths,
            song_documents=self.songs,
        )
        self._sync_song_references()
        self.active_song_index = _normalise_active_song_index(self.active_song_index, self.song_count)

    def remove_song(self, index: int) -> bool:
        """Remove one song entry from the ordered setlist."""
        if index < 0 or index >= self.song_count:
            return False

        if index < len(self.song_paths):
            del self.song_paths[index]
        if index < len(self.current_setlist_songs):
            del self.current_setlist_songs[index]
        if index < len(getattr(self, "_summary_source", [])):
            del self._summary_source[index]
        if index < len(self.songs):
            del self.songs[index]
        self.song_paths = _trim_trailing_empty_paths(self.song_paths)
        self.current_setlist_songs = _normalise_current_setlist_songs(
            getattr(self, "_summary_source", self.current_setlist_songs),
            self.song_paths,
            song_documents=self.songs,
        )
        self.active_song_index = _normalise_active_song_index(self.active_song_index, self.song_count)
        self._sync_song_references()
        return True

    @staticmethod
    def _load_song_entry(
        path: str,
        embedded_song: dict[str, Any] | None,
        *,
        include_missing: bool,
        max_depth: int,
        cache: dict[str, dict[str, Any] | None],
    ) -> dict[str, Any] | None:
        """Load and optionally fully merge one song referenced by the setlist."""
        if _clean_text(path):
            if path in cache:
                cached = cache[path]
                return deepcopy(cached) if isinstance(cached, dict) else None
            try:
                song = Song.load(path)
                payload = song.merge(include_missing=include_missing, max_depth=max_depth - 1) if max_depth > 1 else song.to_dict()
                cache[path] = deepcopy(payload)
                return deepcopy(payload)
            except Exception:
                cache[path] = None

        if isinstance(embedded_song, dict):
            try:
                song = Song.from_dict(embedded_song)
                payload = song.merge(include_missing=include_missing, max_depth=max_depth - 1) if max_depth > 1 else song.to_dict()
                return deepcopy(payload)
            except Exception:
                return deepcopy(embedded_song)
        return None

    @staticmethod
    def _entry_apply_firm_data(entry: dict[str, Any], *, max_depth: int) -> list[Any]:
        """Build the apply-ready firmware sequence for one resolved song entry."""
        if not isinstance(entry, dict):
            return []
        song_payload = entry.get("song")
        path_value = _clean_text(entry.get("path", ""))
        preferred_slot = _coerce_preset_slot(entry.get("preferredPresetSlot"), fallback=1)

        if _clean_text(path_value):
            try:
                song_object = Song.load(path_value)
                return song_object.build_apply_firm_data(slot=preferred_slot, max_depth=max_depth)
            except Exception:
                pass

        if isinstance(song_payload, dict):
            try:
                song_object = Song.from_dict(song_payload)
                return song_object.build_apply_firm_data(slot=preferred_slot, max_depth=max_depth)
            except Exception:
                return list(song_payload.get("firm_data") or [])
        return []

    def build_apply_firm_data(
        self,
        *,
        song_index: int | None = None,
        preset_slot: int | None = None,
        max_depth: int = 20,
    ) -> list[Any]:
        """Build the apply-ready firmware sequence for one selected song entry."""
        merged = self.merge(max_depth=max_depth)
        song_entries = merged.get("song_entries", [])
        if not isinstance(song_entries, list) or not song_entries:
            return []

        target_index = merged["active_song_index"]
        if isinstance(song_index, int):
            target_index = _normalise_active_song_index(song_index, len(song_entries))
        entry = deepcopy(song_entries[target_index])
        entry["preferredPresetSlot"] = _resolve_song_preset_slot(
            entry.get("song") if isinstance(entry.get("song"), dict) else None,
            entry.get("summary") if isinstance(entry.get("summary"), dict) else None,
            override=preset_slot if preset_slot is not None else entry.get("preferredPresetSlot"),
        )
        return self._entry_apply_firm_data(entry, max_depth=max_depth)

    def packets(
        self,
        *,
        song_index: int | None = None,
        preset_slot: int | None = None,
        max_depth: int = 20,
    ) -> list[bytes]:
        """Encode the selected song entry's apply-ready packets into bytes."""
        return [
            self._packet_to_bytes(packet)
            for packet in self.build_apply_firm_data(song_index=song_index, preset_slot=preset_slot, max_depth=max_depth)
        ]

    def firm(
        self,
        port: str | None = None,
        *,
        song_index: int | None = None,
        preset_slot: int | None = None,
        max_depth: int = 20,
        baudrate: int = HoustonObject.DEFAULT_BAUDRATE,
        timeout: float = 0.25,
        inter_packet_delay: float = 0.0,
        line_ending: bytes = b"",
        writer: Any | None = None,
    ) -> list[bytes]:
        """Send the selected song entry's apply-ready packet sequence."""
        apply_firm_data = self.build_apply_firm_data(
            song_index=song_index,
            preset_slot=preset_slot,
            max_depth=max_depth,
        )
        previous_firm_data = self.firm_data
        try:
            self.firm_data = apply_firm_data or None
            return super().firm(
                port=port,
                baudrate=baudrate,
                timeout=timeout,
                inter_packet_delay=inter_packet_delay,
                line_ending=line_ending,
                writer=writer,
            )
        finally:
            self.firm_data = previous_firm_data

    @classmethod
    def from_dict(cls, source: dict[str, Any]) -> "Setlist":
        """Build one Setlist from HoustonObject or legacy/UI payload data."""
        payload = source if isinstance(source, dict) else {}

        metadata = _normalise_metadata(payload.get("metadata"))
        if _clean_text(payload.get("id")) and "id" not in metadata:
            metadata["id"] = str(payload.get("id"))
        created_at = payload.get("createdAt", payload.get("created_at"))
        if _clean_text(created_at) and "created_at" not in metadata:
            metadata["created_at"] = str(created_at)
        relative_path = payload.get("relativePath", payload.get("relative_path"))
        if _clean_text(relative_path) and "relative_path" not in metadata:
            metadata["relative_path"] = str(relative_path)

        # Manager payloads include both the stored schema and editable summaries.
        # The edited list owns membership/order, including an explicitly empty list.
        manager_entries = (
            "currentSetlistSongs" in payload
            and not payload.get("songs")
            and not _normalise_midi_addresses(payload.get("data", []))
        )
        current_setlist_songs = payload.get(
            "currentSetlistSongs",
            payload.get("current_setlist_songs", metadata.get("current_setlist_songs", [])),
        )
        if manager_entries and not isinstance(current_setlist_songs, list):
            raise ValueError("currentSetlistSongs must be an array.")
        songs = payload.get("songs", [])
        raw_data = payload.get("data", [])
        if manager_entries:
            songs = []
            raw_data = []
        midi_addresses = _normalise_midi_addresses(raw_data)
        song_paths = [] if manager_entries else payload.get("song_paths", [])
        if not song_paths and not midi_addresses:
            song_paths = raw_data
        path_owner = HoustonObject(path=payload.get("path", ""))
        song_paths = _fill_song_paths(
            path_owner,
            _normalise_song_paths(path_owner, song_paths),
            current_setlist_songs,
            _normalise_song_documents(songs),
        )
        if manager_entries:
            resolved = _resolve_song_paths_from_summaries(path_owner, current_setlist_songs)
            song_paths = [
                path or (song_paths[index] if index < len(song_paths) else "")
                for index, path in enumerate(resolved)
            ]

        known_keys = {
            "name",
            "creation_time",
            "last_save_time",
            "type",
            "path",
            "c1",
            "c2",
            "data",
            "firm_data",
            "notes",
            "tag",
            "setlistName",
            "color",
            "schema_version",
            "metadata",
            "song_paths",
            "current_setlist_songs",
            "currentSetlistSongs",
            "active_song_index",
            "activeSongIndex",
            "songs",
            "createdAt",
            "created_at",
            "relativePath",
            "relative_path",
            "id",
            "songCount",
            "extra",
        }
        extra = {key: deepcopy(value) for key, value in payload.items() if key not in known_keys}
        if isinstance(payload.get("extra"), dict):
            extra.update(deepcopy(payload["extra"]))

        return cls(
            name=str(payload.get("name") or payload.get("setlistName") or "New Setlist"),
            creation_time=payload.get("creation_time"),
            last_save_time=payload.get("last_save_time"),
            type=str(payload.get("type") or "Setlist"),
            path=payload.get("path", ""),
            c1=payload.get("c1", 0),
            c2=payload.get("c2", 0),
            data=raw_data,
            firm_data=payload.get("firm_data"),
            notes=str(payload.get("notes") or ""),
            tag=str(payload.get("tag", metadata.get("tag", ""))),
            color=str(payload.get("color") or metadata.get("color", DEFAULT_COLOR)),
            schema_version=str(payload.get("schema_version") or CURRENT_SCHEMA_VERSION),
            metadata=metadata,
            song_paths=song_paths,
            current_setlist_songs=current_setlist_songs,
            active_song_index=payload.get("active_song_index", payload.get("activeSongIndex", metadata.get("active_song_index", 0))),
            songs=songs,
            extra=extra,
        )

    def to_dict(self) -> dict[str, Any]:
        """Serialise the compact schema-3 setlist document."""
        self._sync_song_references()
        relative_path = _clean_text(self.metadata.get("relative_path"))
        if not relative_path and self.path:
            relative_path = self._canonical_json_path(self.path).name
        song_payloads: list[dict[str, Any] | None] = []
        for path_value in self.song_paths:
            if not _clean_text(path_value):
                song_payloads.append(None)
                continue
            try:
                song_payloads.append(Song.load(path_value).to_dict())
            except Exception:
                song_payloads.append(None)
        summaries = _normalise_current_setlist_songs(
            getattr(self, "_summary_source", self.current_setlist_songs),
            self.song_paths,
            song_documents=self.songs,
            song_payloads=song_payloads,
        )
        return {
            "name": self.name,
            "id": self.setlist_id,
            "created_at": self.created_at,
            "creation_time": self.creation_time,
            "last_save_time": self.last_save_time,
            "type": "Setlist",
            "path": str(self.path or ""),
            "relative_path": relative_path,
            "color": self.color,
            "schema_version": CURRENT_SCHEMA_VERSION,
            "tag": self.tag,
            "data": list(self.data),
            "current_setlist_songs": [
                {
                    "id": summary["id"],
                    "songId": summary["songId"],
                    "name": summary["name"],
                    "defaultPresetSlot": summary["defaultPresetSlot"],
                }
                for summary in summaries
            ],
        }

    def save(self, path: str | Path | None = None) -> Path:
        """Atomically save stable song-file references as schema 3."""
        target = self._ensure_target_path(path)
        self.path = str(target)
        self._sync_song_references()
        if self.song_count and (len(self.song_paths) != self.song_count or not all(_clean_text(item) for item in self.song_paths)):
            raise ValueError("Setlist cannot be saved until every song has a file reference.")
        return super().save(target)

    def to_library_dict(self) -> dict[str, Any]:
        """Build the manager-facing view without embedding full song documents."""
        payload = self.to_dict()
        song_paths = list(self.song_paths)
        song_payloads: list[dict[str, Any] | None] = []
        for path_value in song_paths:
            if not _clean_text(path_value):
                song_payloads.append(None)
                continue
            try:
                song_payloads.append(Song.load(path_value).to_dict())
            except Exception:
                song_payloads.append(None)
        summaries = _normalise_current_setlist_songs(
            getattr(self, "_summary_source", self.current_setlist_songs),
            song_paths,
            song_documents=self.songs,
            song_payloads=song_payloads,
        )
        payload["currentSetlistSongs"] = deepcopy(summaries)
        payload["songCount"] = len(summaries)
        payload["createdAt"] = self.created_at
        payload["relativePath"] = payload["relative_path"]
        return payload

    def merge(self, include_missing: bool = True, max_depth: int = 20) -> dict[str, Any]:
        """Flatten this setlist and resolve ordered merged song payloads."""
        self._sync_song_references()
        merged = self.to_dict()
        flattened_firm_data: list[Any] = []

        song_paths = list(self.song_paths)
        song_documents = _normalise_song_documents(self.songs)
        current_summaries = list(getattr(self, "_summary_source", self.current_setlist_songs))
        entry_count = max(
            len(song_paths),
            len(song_documents),
            len(current_summaries),
        )

        cache: dict[str, dict[str, Any] | None] = {}
        song_payloads: list[dict[str, Any] | None] = []
        missing_song_entries: list[int] = []
        for index in range(entry_count):
            path_value = _clean_text(song_paths[index]) if index < len(song_paths) else ""
            song_document = song_documents[index] if index < len(song_documents) else None
            song_payload = self._load_song_entry(
                path_value,
                song_document if isinstance(song_document, dict) else None,
                include_missing=include_missing,
                max_depth=max_depth,
                cache=cache,
            )
            song_payloads.append(song_payload)
            if path_value and song_payload is None:
                missing_song_entries.append(index)

        current_summaries = _normalise_current_setlist_songs(
            current_summaries,
            song_paths,
            song_documents=song_documents,
            song_payloads=song_payloads,
        )

        song_entries: list[dict[str, Any]] = []
        for index in range(entry_count):
            summary = deepcopy(current_summaries[index])
            song_payload = deepcopy(song_payloads[index]) if index < len(song_payloads) and isinstance(song_payloads[index], dict) else None
            path_value = _clean_text(song_paths[index]) if index < len(song_paths) else _clean_text(summary.get("path", ""))
            preferred_slot = _resolve_song_preset_slot(song_payload, summary)
            entry: dict[str, Any] = {
                "id": summary["id"],
                "songId": summary["songId"],
                "name": summary["name"],
                "defaultPresetSlot": summary["defaultPresetSlot"],
                "preferredPresetSlot": preferred_slot,
                "summary": summary,
                "song": song_payload,
            }
            if path_value:
                entry["path"] = path_value
            song_entries.append(entry)

        active_index = _normalise_active_song_index(self.active_song_index, len(song_entries))
        active_entry = deepcopy(song_entries[active_index]) if song_entries else None
        active_song = deepcopy(active_entry.get("song")) if isinstance(active_entry, dict) and isinstance(active_entry.get("song"), dict) else None

        merged["notes"] = self.notes
        merged["tag"] = self.tag
        merged["color"] = self.color
        merged["schema_version"] = self.schema_version
        merged["metadata"] = deepcopy(self.metadata)
        merged["song_paths"] = list(song_paths)
        merged["current_setlist_songs"] = deepcopy(current_summaries)
        merged["currentSetlistSongs"] = deepcopy(current_summaries)
        merged["song_entries"] = song_entries
        merged["songs"] = [deepcopy(entry.get("song")) if isinstance(entry, dict) else None for entry in song_entries]
        merged["active_song_index"] = active_index
        merged["activeSongIndex"] = active_index
        merged["active_song_entry"] = active_entry
        merged["active_song"] = active_song
        merged["songCount"] = len(song_entries)
        merged["id"] = self.setlist_id
        merged["createdAt"] = self.created_at
        merged["firm_data_fragments"] = deepcopy(flattened_firm_data)
        if include_missing:
            merged["missing_song_entries"] = missing_song_entries
            merged["missing_data"] = []

        active_firm_data = self._entry_apply_firm_data(active_entry, max_depth=max_depth) if isinstance(active_entry, dict) else []
        merged["firm_data"] = active_firm_data or None
        return merged
