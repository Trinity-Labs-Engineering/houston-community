'''nasa.py - base HoustonObject implementation for Houston 0.9.

HoustonObject is a JSON-backed parent model that provides common persistence and
lifecycle behavior for every concrete Houston model type.
'''

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
import json
import os
from pathlib import Path
import tempfile
from typing import Any, Callable, ClassVar, Iterable

from .middleware import Firmware, normalise_firm_data


def _timestamp_now() -> str:
    '''Return a human-readable timestamp in Houston's storage format.'''
    return datetime.now().strftime(HoustonObject.TIME_FORMAT)


def _json_safe(value: Any) -> Any:
    '''Recursively coerce runtime values into JSON-serialisable data.'''
    if isinstance(value, Path):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return list(bytes(value))
    if isinstance(value, tuple):
        return [_json_safe(item) for item in value]
    if isinstance(value, list):
        return [_json_safe(item) for item in value]
    if isinstance(value, dict):
        return {str(key): _json_safe(item) for key, item in value.items()}
    return value


def _clean_text(value: Any) -> str:
    '''Normalise one string-like value.'''
    return str(value or "").strip()


@dataclass
class HoustonObject:
    '''Generic parent class for Houston models.

    Fields:
        name: Human-readable display name.
        creation_time: Creation timestamp (`HH:MM_DD-MM-YYYY`).
        last_save_time: Last successful save timestamp (`HH:MM_DD-MM-YYYY`).
        type: Logical model type (`Preset`, `Song`, `Setlist`, etc).
        path: Target JSON file path for save/load.
        c1/c2: Two colour-index integers in the inclusive range `0..4`.
        data: Dependency references to other HoustonObject JSON documents.
        firm_data: Firmware packets (or packet definitions) used by `firm`.
    '''

    name: str = "New HoustonObject"
    type: str = "Generic"
    path: str | Path = ""
    c1: int = 0
    c2: int = 0
    data: list[Any] = field(default_factory=list)
    firm_data: list[Any] | None = None
    creation_time: str = field(default_factory=_timestamp_now)
    last_save_time: str = field(default_factory=_timestamp_now)

    TIME_FORMAT: ClassVar[str] = "%H:%M_%d-%m-%Y"
    FILE_SUFFIX: ClassVar[str] = ".json"
    COLOUR_MIN: ClassVar[int] = 0
    COLOUR_MAX: ClassVar[int] = 4
    DEFAULT_BAUDRATE: ClassVar[int] = 460800
    JSON_INDENT: ClassVar[int | None] = 4
    JSON_SEPARATORS: ClassVar[tuple[str, str] | None] = None
    KNOWN_TYPES: ClassVar[frozenset[str]] = frozenset(
        {
            "Preset",
            "Song",
            "Setlist",
            "Preferences",
            "State",
            "Generic",
        }
    )
    _DELETE_SENTINEL: ClassVar[object] = object()
    _CORE_FIELDS: ClassVar[set[str]] = {
        "name",
        "type",
        "path",
        "c1",
        "c2",
        "data",
        "firm_data",
        "creation_time",
        "last_save_time",
    }

    def __post_init__(self) -> None:
        '''Normalise values after construction.'''
        self._firmware = Firmware(self)
        self.name = _clean_text(self.name) or "New HoustonObject"
        self.type = self._normalise_type(self.type)
        self.path = self._normalise_path_value(self.path)
        self.c1 = self._clamp_colour(self.c1)
        self.c2 = self._clamp_colour(self.c2)
        self.data = self._normalise_data_references(self.data)
        self.firm_data = self._normalise_firm_data(self.firm_data)
        self.creation_time = self._normalise_timestamp(self.creation_time)
        self.last_save_time = self._normalise_timestamp(self.last_save_time)

    @classmethod
    def _normalise_type(cls, value: Any) -> str:
        '''Normalise one type token to title case.'''
        text = _clean_text(value)
        if not text:
            return "Generic"
        lowered = text.lower()
        for known in cls.KNOWN_TYPES:
            if known.lower() == lowered:
                return known
        return text

    @classmethod
    def _clamp_colour(cls, value: Any) -> int:
        '''Clamp colour indices to the supported `0..4` range.'''
        try:
            parsed = int(value)
        except (TypeError, ValueError):
            parsed = cls.COLOUR_MIN
        return max(cls.COLOUR_MIN, min(cls.COLOUR_MAX, parsed))

    @classmethod
    def _normalise_timestamp(cls, value: Any) -> str:
        '''Ensure timestamp strings use `TIME_FORMAT`.'''
        if isinstance(value, str):
            text = value.strip()
            if text:
                try:
                    datetime.strptime(text, cls.TIME_FORMAT)
                    return text
                except ValueError:
                    pass
        return _timestamp_now()

    @classmethod
    def _canonical_json_path(cls, source: str | Path, base: Path | None = None) -> Path:
        '''Resolve one possibly-relative JSON path.'''
        candidate = Path(str(source)).expanduser()
        if not candidate.is_absolute():
            anchor = base.resolve() if base is not None else Path.cwd()
            candidate = (anchor / candidate).resolve()
        else:
            candidate = candidate.resolve()

        if candidate.suffix.lower() != cls.FILE_SUFFIX:
            candidate = candidate.with_suffix(cls.FILE_SUFFIX)
        return candidate

    @classmethod
    def _normalise_path_value(cls, value: str | Path) -> str:
        '''Normalise one persisted path field.'''
        if not _clean_text(value):
            return ""
        return str(cls._canonical_json_path(value))

    def _normalise_data_references(self, source: Any) -> list[str]:
        '''Normalise one dependency list into canonical file references.'''
        if source is None:
            return []
        if isinstance(source, dict):
            source = [source]
        if isinstance(source, (bytes, bytearray, memoryview)):
            return []
        if isinstance(source, (str, Path)):
            source = [source]
        if not isinstance(source, Iterable):
            return []

        base_dir = None
        if self.path:
            base_dir = self._canonical_json_path(self.path).parent

        references: list[str] = []
        for entry in source:
            reference = ""
            if isinstance(entry, HoustonObject):
                reference = _clean_text(entry.path)
            elif isinstance(entry, Path):
                reference = str(entry)
            elif isinstance(entry, dict) and isinstance(entry.get("path"), str):
                reference = str(entry["path"])
            elif isinstance(entry, str):
                reference = entry

            reference = _clean_text(reference)
            if not reference:
                continue
            references.append(str(self._canonical_json_path(reference, base=base_dir)))
        return references

    @staticmethod
    def _normalise_firm_data(source: Any) -> list[Any] | None:
        '''Normalise firmware packet collection shape.'''
        return normalise_firm_data(source)

    @property
    def firmware(self) -> Firmware:
        '''Expose the per-object firmware helper.'''
        return self._firmware

    def _ensure_target_path(self, override: str | Path | None = None) -> Path:
        '''Resolve a target path for storage operations.'''
        target = override if override is not None else self.path
        if not _clean_text(target):
            raise ValueError("HoustonObject path is required for this operation.")
        return self._canonical_json_path(target)

    def to_dict(self) -> dict[str, Any]:
        '''Serialise this object to a JSON-safe dictionary.'''
        payload: dict[str, Any] = {
            "name": self.name,
            "creation_time": self.creation_time,
            "last_save_time": self.last_save_time,
            "type": self.type,
            "path": self.path,
            "c1": self.c1,
            "c2": self.c2,
            "data": list(self.data),
            "firm_data": _json_safe(self.firm_data) if self.firm_data is not None else None,
        }

        for key, value in self.__dict__.items():
            if key.startswith("_") or key in self._CORE_FIELDS:
                continue
            payload[key] = _json_safe(value)
        return payload

    @classmethod
    def from_dict(cls, source: dict[str, Any]) -> "HoustonObject":
        '''Build one HoustonObject instance from dictionary data.'''
        payload = source if isinstance(source, dict) else {}
        instance = cls(
            name=payload.get("name", "New HoustonObject"),
            creation_time=payload.get("creation_time", _timestamp_now()),
            last_save_time=payload.get("last_save_time", _timestamp_now()),
            type=payload.get("type", "Generic"),
            path=payload.get("path", ""),
            c1=payload.get("c1", 0),
            c2=payload.get("c2", 0),
            data=payload.get("data", []),
            firm_data=payload.get("firm_data"),
        )

        for key, value in payload.items():
            if key in cls._CORE_FIELDS or key.startswith("_"):
                continue
            setattr(instance, key, value)
        return instance

    @classmethod
    def load(cls, path: str | Path) -> "HoustonObject":
        '''Load one HoustonObject document from disk.'''
        resolved = cls._canonical_json_path(path)
        if not resolved.exists():
            raise FileNotFoundError(f"HoustonObject file does not exist: {resolved}")

        with open(resolved, "r", encoding="utf-8") as stream:
            payload = json.load(stream)

        if not isinstance(payload, dict):
            raise ValueError(f"HoustonObject file must contain a JSON object: {resolved}")
        payload.setdefault("path", str(resolved))
        return cls.from_dict(payload)

    def save(self, path: str | Path | None = None) -> Path:
        '''Save this object to disk as JSON using an atomic replace.'''
        target = self._ensure_target_path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        self.path = str(target)
        self.last_save_time = _timestamp_now()

        temp_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(
                "w",
                encoding="utf-8",
                dir=target.parent,
                prefix=f".{target.name}.",
                suffix=".tmp",
                delete=False,
            ) as stream:
                temp_path = Path(stream.name)
                json.dump(
                    self.to_dict(),
                    stream,
                    indent=self.JSON_INDENT,
                    separators=self.JSON_SEPARATORS,
                )
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temp_path, target)
        finally:
            if temp_path is not None and temp_path.exists():
                temp_path.unlink(missing_ok=True)
        return target

    def merge(self, include_missing: bool = True, max_depth: int = 20) -> dict[str, Any]:
        '''Build a temporary flattened payload of this object and its dependencies.'''
        merged = self.to_dict()
        merged_dependencies: list[dict[str, Any]] = []
        merged_paths: list[str] = []
        missing_paths: list[str] = []
        visited_paths: set[str] = set()

        if max_depth < 1:
            max_depth = 1

        if self.path:
            root_dir = self._canonical_json_path(self.path).parent
        else:
            root_dir = Path.cwd()

        def collect(reference: Any, parent_dir: Path, depth: int) -> None:
            if depth > max_depth:
                return
            ref_text = _clean_text(reference)
            if not ref_text:
                return

            dep_path = self._canonical_json_path(ref_text, base=parent_dir)
            dep_key = str(dep_path)
            if dep_key in visited_paths:
                return
            visited_paths.add(dep_key)

            if not dep_path.exists():
                missing_paths.append(dep_key)
                return

            try:
                with open(dep_path, "r", encoding="utf-8") as stream:
                    payload = json.load(stream)
            except Exception:
                missing_paths.append(dep_key)
                return

            if not isinstance(payload, dict):
                return

            payload.setdefault("path", dep_key)
            merged_dependencies.append(payload)
            merged_paths.append(dep_key)

            nested = payload.get("data", [])
            if isinstance(nested, list):
                for nested_ref in nested:
                    # HoustonObject dependency data is persisted as path
                    # strings. Schema-specific models may also use `data`
                    # for compact numeric encodings, which must not be
                    # interpreted as nested filesystem references.
                    if isinstance(nested_ref, (str, Path)):
                        collect(nested_ref, dep_path.parent, depth + 1)

        for ref in self.data:
            collect(ref, root_dir, 1)

        flattened_firm_data: list[Any] = list(merged.get("firm_data") or [])
        for dependency in merged_dependencies:
            dependency_firm_data = dependency.get("firm_data")
            if isinstance(dependency_firm_data, list):
                flattened_firm_data.extend(dependency_firm_data)

        merged["merged_data"] = merged_dependencies
        merged["merged_paths"] = merged_paths
        merged["firm_data"] = flattened_firm_data or None
        if include_missing:
            merged["missing_data"] = missing_paths
        return merged

    def _next_copy_path(self, source_path: Path) -> Path:
        '''Generate the next available copy path.'''
        base = source_path.with_suffix("")
        first_candidate = base.parent / f"{base.name}-copy{self.FILE_SUFFIX}"
        if not first_candidate.exists():
            return first_candidate

        index = 2
        while True:
            candidate = base.parent / f"{base.name}-copy-{index}{self.FILE_SUFFIX}"
            if not candidate.exists():
                return candidate
            index += 1

    @staticmethod
    def _copy_name(name: str) -> str:
        '''Return a display name for copied objects.'''
        text = _clean_text(name) or "HoustonObject"
        return f"{text} copy"

    def copy(self, destination: str | Path | None = None) -> "HoustonObject":
        '''Duplicate this object in storage, appending "copy" to its name.'''
        source_path: Path | None = None
        if _clean_text(self.path):
            source_path = self._canonical_json_path(self.path)

        if destination is not None:
            target_path = self._canonical_json_path(destination)
        elif source_path is not None:
            target_path = self._next_copy_path(source_path)
        else:
            raise ValueError("Copy requires either an existing object path or an explicit destination.")

        cloned_payload = self.to_dict()
        cloned_payload["name"] = self._copy_name(self.name)
        cloned_payload["creation_time"] = _timestamp_now()
        cloned_payload["last_save_time"] = cloned_payload["creation_time"]
        cloned_payload["path"] = str(target_path)

        cloned_object = self.__class__.from_dict(cloned_payload)
        cloned_object.save(target_path)
        return cloned_object

    @staticmethod
    def _normalise_reference_token(value: str) -> str:
        '''Normalise one path-reference token for comparison.'''
        token = _clean_text(value).replace("\\", "/")
        while "//" in token:
            token = token.replace("//", "/")
        return token.lower()

    def _reference_tokens(self, root: Path | None = None) -> set[str]:
        '''Build known string variants for this object's own file reference.'''
        if not self.path:
            return set()

        resolved = self._canonical_json_path(self.path)
        tokens = {
            self._normalise_reference_token(str(resolved)),
            self._normalise_reference_token(resolved.as_posix()),
            self._normalise_reference_token(resolved.name),
        }
        for anchor in (root, Path.cwd()):
            if anchor is None:
                continue
            try:
                relative = resolved.relative_to(anchor.resolve())
                tokens.add(self._normalise_reference_token(relative.as_posix()))
            except Exception:
                continue
        return {token for token in tokens if token}

    @classmethod
    def _purge_reference_from_payload(
        cls,
        payload: Any,
        reference_tokens: set[str],
    ) -> tuple[Any, int]:
        '''Remove references from one JSON payload recursively.'''
        if isinstance(payload, str):
            token = cls._normalise_reference_token(payload)
            if token in reference_tokens:
                return cls._DELETE_SENTINEL, 1
            return payload, 0

        if isinstance(payload, list):
            changed = 0
            cleaned_list: list[Any] = []
            for item in payload:
                cleaned_item, delta = cls._purge_reference_from_payload(item, reference_tokens)
                changed += delta
                if cleaned_item is cls._DELETE_SENTINEL:
                    continue
                cleaned_list.append(cleaned_item)
            return cleaned_list, changed

        if isinstance(payload, dict):
            changed = 0
            cleaned_dict: dict[str, Any] = {}
            for key, value in payload.items():
                cleaned_value, delta = cls._purge_reference_from_payload(value, reference_tokens)
                changed += delta
                if cleaned_value is cls._DELETE_SENTINEL:
                    key_text = _clean_text(key).lower()
                    if key_text == "path" or key_text.endswith("_path"):
                        cleaned_dict[str(key)] = ""
                    continue
                cleaned_dict[str(key)] = cleaned_value
            return cleaned_dict, changed

        return payload, 0

    def _guess_data_root(self) -> Path:
        '''Guess the default root used for purge scans.'''
        if self.path:
            resolved = self._canonical_json_path(self.path)
            for parent in resolved.parents:
                if parent.name.lower() == "data":
                    return parent
        candidate = (Path.cwd() / "data").resolve()
        if candidate.exists():
            return candidate
        return Path.cwd().resolve()

    def purge(self, search_root: str | Path | None = None) -> dict[str, Any]:
        '''Remove references to this object from other Houston JSON files.'''
        root = Path(search_root).expanduser().resolve() if search_root is not None else self._guess_data_root()
        if not root.exists():
            return {
                "search_root": str(root),
                "scanned_files": 0,
                "updated_files": 0,
                "removed_references": 0,
                "updated_paths": [],
            }

        reference_tokens = self._reference_tokens(root)
        if not reference_tokens:
            raise ValueError("Purge requires a valid object path.")

        self_path = self._canonical_json_path(self.path)
        scanned_files = 0
        updated_files = 0
        removed_references = 0
        updated_paths: list[str] = []

        for json_path in sorted(root.rglob("*.json")):
            if not json_path.is_file():
                continue

            candidate = json_path.resolve()
            if candidate == self_path:
                continue

            scanned_files += 1
            try:
                with open(candidate, "r", encoding="utf-8") as stream:
                    payload = json.load(stream)
            except Exception:
                continue

            cleaned_payload, removed = self._purge_reference_from_payload(payload, reference_tokens)
            if removed <= 0:
                continue

            with open(candidate, "w", encoding="utf-8") as stream:
                json.dump(cleaned_payload, stream, indent=4)
            updated_files += 1
            removed_references += removed
            updated_paths.append(str(candidate))

        return {
            "search_root": str(root),
            "scanned_files": scanned_files,
            "updated_files": updated_files,
            "removed_references": removed_references,
            "updated_paths": updated_paths,
        }

    def delete(self, remove_empty_parents: bool = True) -> bool:
        '''Delete this object's stored JSON file.'''
        target = self._ensure_target_path()
        if not target.exists():
            return False

        target.unlink(missing_ok=True)
        if not remove_empty_parents:
            return True

        stop_root = self._guess_data_root()
        parent = target.parent
        while parent != parent.parent:
            if parent == stop_root:
                break
            try:
                parent.rmdir()
            except OSError:
                break
            parent = parent.parent
        return True

    @staticmethod
    def _coerce_byte(value: Any) -> int:
        '''Compatibility shim for byte coercion helpers.'''
        return Firmware.coerce_byte(value)

    @classmethod
    def _hex_string_to_bytes(cls, raw: str) -> bytes | None:
        '''Compatibility shim for hex packet parsing helpers.'''
        return Firmware.hex_string_to_bytes(raw)

    @classmethod
    def _packet_to_bytes(cls, packet: Any) -> bytes:
        '''Compatibility shim for packet normalisation helpers.'''
        return Firmware.packet_to_bytes(packet)

    def _packets_from_firm_data(self) -> list[bytes]:
        '''Compatibility shim for firmware packet expansion.'''
        return self.firmware.packets()

    def firm(
        self,
        port: str | None = None,
        *,
        baudrate: int = DEFAULT_BAUDRATE,
        timeout: float = 0.25,
        inter_packet_delay: float = 0.0,
        line_ending: bytes = b"",
        writer: Callable[[bytes], Any] | None = None,
    ) -> list[bytes]:
        '''Send `firm_data` commands to firmware through native ACP (or a custom writer).'''
        return self.firmware.send(
            port=port,
            baudrate=baudrate,
            timeout=timeout,
            inter_packet_delay=inter_packet_delay,
            line_ending=line_ending,
            writer=writer,
        )
        
    def Firm(
        self,
        port: str | None = None,
        *,
        baudrate: int = DEFAULT_BAUDRATE,
        timeout: float = 0.25,
        inter_packet_delay: float = 0.0,
        line_ending: bytes = b"",
        writer: Callable[[bytes], Any] | None = None,
    ) -> list[bytes]:
        '''Compatibility wrapper for `firm`.'''
        return self.firm(
            port=port,
            baudrate=baudrate,
            timeout=timeout,
            inter_packet_delay=inter_packet_delay,
            line_ending=line_ending,
            writer=writer,
        )
