'''virtual_config.py - HoustonObject-native virtual stack configuration.'''

from __future__ import annotations

import json
from copy import deepcopy
from dataclasses import dataclass, field
from pathlib import Path
from threading import RLock, Timer
from typing import Any, Callable, Iterable

from .pytarix.models._board_engine import Pedalboard as _BoardEngine
from .pytarix.models._board_engine import RUNTIME_RESIDENT_ONLY_KEY, RUNTIME_SCENE_INSTANCE_KEY
from .pytarix.models._board_engine import preset_load_candidates, preset_save_targets
from .pytarix.models.nasa import HoustonObject
from .pytarix.models.pedals.rpc.gtx import gtx_sock
from .virtual_amp import VirtualAmp
from .virtual_pedal import VirtualPedal


CURRENT_SCHEMA_VERSION = "2.0"


@dataclass
class VirtualConfig(HoustonObject):
    '''HoustonObject-backed container for an ordered virtual effect stack.'''

    type: str = "VirtualConfig"
    schema_version: str = CURRENT_SCHEMA_VERSION
    stack_id: str = "primary"
    pedals: list[Any] = field(default_factory=list)
    runtime_enabled: bool = False
    catalog_snapshot: list[dict[str, Any]] = field(default_factory=list)
    apply_policy: dict[str, Any] = field(default_factory=dict)
    migration_metadata: dict[str, Any] = field(default_factory=dict)
    extra: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        super().__post_init__()
        self.type = "VirtualConfig"
        self.schema_version = CURRENT_SCHEMA_VERSION
        self.stack_id = str(self.stack_id or "primary").strip().lower() or "primary"
        self.runtime_enabled = bool(self.runtime_enabled)
        self.catalog_snapshot = list(self.catalog_snapshot) if isinstance(self.catalog_snapshot, list) else []
        self.apply_policy = dict(self.apply_policy) if isinstance(self.apply_policy, dict) else {}
        self.migration_metadata = dict(self.migration_metadata) if isinstance(self.migration_metadata, dict) else {}
        self.extra = dict(self.extra) if isinstance(self.extra, dict) else {}
        self._runtime_lock = RLock()
        self._audition_session = ""
        self._audition_pedals: list[Any] | None = None
        self._audition_timer: Timer | None = None
        self._sock = gtx_sock
        board_source = self.pedals or self._load_referenced_pedals()
        self._board = _BoardEngine.from_source(
            board_source,
            enable_runtime=self.runtime_enabled,
            sock=self._sock,
        )
        self._sync_from_board()

    def _load_referenced_pedals(self) -> list[dict[str, Any]]:
        '''Load pedal payloads from referenced HoustonObject files when available.'''
        payloads: list[dict[str, Any]] = []
        for reference in self.data:
            try:
                resolved = self._canonical_json_path(reference)
            except Exception:
                continue
            if not resolved.exists():
                continue
            try:
                with open(resolved, "r", encoding="utf-8") as stream:
                    payload = json.load(stream)
            except Exception:
                continue
            if isinstance(payload, dict):
                payloads.append(payload)
        return payloads

    def _sync_data_references(self) -> None:
        '''Refresh `data` using any child pedal paths that are already known.'''
        references: list[str] = []
        for pedal in self._board.pedals:
            pedal_path = str(getattr(pedal, "path", "") or "").strip()
            if pedal_path:
                references.append(pedal_path)
        if references:
            self.data = self._normalise_data_references(references)

    def _sync_from_board(self) -> None:
        '''Mirror board-engine runtime state back onto the HoustonObject fields.'''
        self.pedals = list(self._board.pedals)
        self.runtime_enabled = bool(getattr(self._board, "_runtime_enabled", self.runtime_enabled))
        self._sync_data_references()

    def attach_socket(self, sock: Any = None) -> "VirtualConfig":
        '''Attach one runtime socket to the underlying board engine.'''
        with self._runtime_lock:
            self._stop_audition()
            self._sock = gtx_sock if sock is None else sock
            self._board = _BoardEngine.from_source(
                self.to_list(),
                enable_runtime=self.runtime_enabled,
                sock=self._sock,
            )
            self._sync_from_board()
        return self

    @classmethod
    def from_list(
        cls,
        source: Iterable[Any] | None,
        *,
        name: str = "Virtual Stack",
        stack_id: str = "primary",
        enable_runtime: bool = False,
        sock: Any = None,
    ) -> "VirtualConfig":
        '''Build one config from a pedal list payload.'''
        instance = cls(
            name=name,
            stack_id=stack_id,
            pedals=list(source or []),
            runtime_enabled=enable_runtime,
        )
        if sock is not None:
            instance.attach_socket(sock)
        return instance

    @classmethod
    def from_dict(cls, source: dict[str, Any], *, sock: Any = None) -> "VirtualConfig":
        '''Build one config from HoustonObject or legacy board-shaped data.'''
        payload = source if isinstance(source, dict) else {}
        pedals = payload.get("pedals", payload.get("virtual_stack", []))
        if not isinstance(pedals, list):
            pedals = []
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
            "schema_version",
            "stack_id",
            "stackId",
            "pedals",
            "virtual_stack",
            "runtime_enabled",
            "enable_runtime",
            "catalog_snapshot",
            "apply_policy",
            "migration_metadata",
            "extra",
        }
        extra = {key: value for key, value in payload.items() if key not in known_keys}
        if isinstance(payload.get("extra"), dict):
            extra.update(payload["extra"])

        instance = cls(
            name=str(payload.get("name") or "Virtual Stack"),
            creation_time=payload.get("creation_time"),
            last_save_time=payload.get("last_save_time"),
            type=str(payload.get("type") or "VirtualConfig"),
            path=payload.get("path", ""),
            c1=payload.get("c1", 0),
            c2=payload.get("c2", 0),
            data=payload.get("data", []),
            firm_data=payload.get("firm_data"),
            schema_version=str(payload.get("schema_version") or CURRENT_SCHEMA_VERSION),
            stack_id=str(payload.get("stack_id", payload.get("stackId", "primary"))),
            pedals=pedals,
            runtime_enabled=bool(payload.get("runtime_enabled", payload.get("enable_runtime", False))),
            catalog_snapshot=payload.get("catalog_snapshot", []),
            apply_policy=payload.get("apply_policy", {}),
            migration_metadata=payload.get("migration_metadata", {}),
            extra=extra,
        )
        if sock is not None:
            instance.attach_socket(sock)
        return instance

    @classmethod
    def from_source(
        cls,
        source: Any,
        *,
        name: str = "Virtual Stack",
        stack_id: str = "primary",
        enable_runtime: bool = False,
        sock: Any = None,
    ) -> "VirtualConfig":
        '''Build one config from another config, list, or mapping payload.'''
        if isinstance(source, cls):
            payload = source.to_dict()
            if isinstance(payload, dict):
                instance = cls.from_dict(payload, sock=sock)
            else:
                instance = cls.from_list(
                    source.to_list(),
                    name=source.name,
                    stack_id=source.stack_id,
                    enable_runtime=source.runtime_enabled,
                    sock=sock,
                )
            if sock is None:
                instance.runtime_enabled = enable_runtime or source.runtime_enabled
            return instance
        if isinstance(source, list):
            return cls.from_list(
                source,
                name=name,
                stack_id=stack_id,
                enable_runtime=enable_runtime,
                sock=sock,
            )
        if isinstance(source, dict):
            return cls.from_dict(source, sock=sock)
        return cls(name=name, stack_id=stack_id, runtime_enabled=enable_runtime)

    def __iter__(self):
        return iter(self.pedals)

    def __len__(self) -> int:
        return len(self.pedals)

    def __getitem__(self, index: int):
        return self.pedals[index]

    def to_list(self) -> list[dict[str, Any]]:
        '''Serialise the current stack in the original runtime list shape.'''
        with self._runtime_lock:
            return self._board.to_list()

    def to_logical_list(self) -> list[dict[str, Any]]:
        '''Return only pedals owned by the active preset/editor stack.'''
        with self._runtime_lock:
            return self._board.to_logical_list()

    @property
    def last_scene_ack(self) -> dict[str, Any] | None:
        '''Expose the latest acknowledged Guitarix transaction for this lane.'''
        with self._runtime_lock:
            acknowledgement = getattr(self._board, "last_scene_ack", None)
            return deepcopy(acknowledgement) if acknowledgement is not None else None

    def to_dict(self) -> dict[str, Any]:
        '''Serialise this stack as a compact schema 2.0 document.'''
        with self._runtime_lock:
            self._sync_from_board()
            pedals: list[dict[str, Any]] = []
            for pedal in self._board.pedals:
                if hasattr(pedal, "to_storage_dict") and callable(pedal.to_storage_dict):
                    pedals.append(pedal.to_storage_dict())
                else:
                    pedals.append(VirtualPedal.from_dict(pedal.to_dict(), len(pedals)).to_storage_dict())
        payload: dict[str, Any] = {
            "name": self.name,
            "type": "VirtualConfig",
            "path": self.path,
            "schema_version": CURRENT_SCHEMA_VERSION,
            "stack_id": self.stack_id,
            "pedals": pedals,
        }
        if self.runtime_enabled:
            payload["runtime_enabled"] = True
        if self.apply_policy:
            payload["apply_policy"] = deepcopy(self.apply_policy)
        if self.migration_metadata:
            payload["migration_metadata"] = deepcopy(self.migration_metadata)
        if self.extra:
            payload["extra"] = deepcopy(self.extra)
        return payload

    def to_legacy_dict(self) -> dict[str, Any]:
        '''Serialise this config in a board-like payload shape.'''
        return {
            "stack_id": self.stack_id,
            "pedals": self.to_list(),
        }

    def merge(self, include_missing: bool = True, max_depth: int = 20) -> dict[str, Any]:
        '''Flatten this config together with any referenced pedal objects.'''
        merged = super().merge(include_missing=include_missing, max_depth=max_depth)
        merged["stack_id"] = self.stack_id
        merged["virtual_stack"] = self.to_list()
        merged["pedals"] = list(merged["virtual_stack"])
        return merged

    def add(self, pedal: Any) -> VirtualPedal:
        with self._runtime_lock:
            self._stop_audition()
            added = self._board.add(pedal)
            self._sync_from_board()
            return added

    def remove(self, pedal_or_id: VirtualPedal | str) -> bool:
        with self._runtime_lock:
            self._stop_audition()
            removed = self._board.remove(pedal_or_id)
            self._sync_from_board()
            return removed

    def clear(self) -> None:
        with self._runtime_lock:
            self._stop_audition()
            self._board.clear()
            self._sync_from_board()

    def get_virtual_pedal_library(self) -> list[dict[str, Any]]:
        return self._board.get_virtual_pedal_library()

    def prepare_sync_source(self, source: Any) -> None:
        '''Compile scene metadata without changing the current board or engine.'''
        with self._runtime_lock:
            self._board.prepare_sync_source(source)

    def _renew_audition(self) -> None:
        # A closed browser or lost connection must give the live rig back.
        if self._audition_timer is not None:
            self._audition_timer.cancel()

        def expire() -> None:
            with self._runtime_lock:
                if self._audition_timer is timer:
                    self._stop_audition()

        timer = Timer(35.0, expire)
        timer.daemon = True
        self._audition_timer = timer
        timer.start()

    def _stop_audition(self) -> None:
        if self._audition_pedals is None:
            return
        canonical = self._board.pedals
        self._board.pedals = self._audition_pedals
        try:
            self._board.sync(canonical)
        except Exception:
            # Keep the snapshot available for a retry after engine recovery.
            self._renew_audition()
            raise
        finally:
            self._board.pedals = canonical
        self._clear_audition()

    def _clear_audition(self) -> None:
        self._audition_pedals = None
        self._audition_session = ""
        if self._audition_timer is not None:
            self._audition_timer.cancel()
            self._audition_timer = None

    def close_audition(self) -> None:
        """Restore the rig and retire its lease during backend shutdown."""
        with self._runtime_lock:
            try:
                self._stop_audition()
            finally:
                self._clear_audition()

    def audition_stack(self, session: str, action: str, source: list[Any] | None = None) -> bool:
        """Play a temporary native scene while all editor/preset reads remain canonical."""
        with self._runtime_lock:
            if action == "stop":
                if self._audition_session == session:
                    self._stop_audition()
                return False
            if action == "keepalive":
                if self._audition_session != session:
                    return False
                self._renew_audition()
                return True
            if action != "start" or source is None:
                raise ValueError("An audition requires a virtual stack.")
            if self._audition_session and self._audition_session != session:
                raise ValueError("Another editor is auditioning this loop.")
            canonical = self._board.pedals
            if self._audition_pedals is not None:
                self._board.pedals = self._audition_pedals
            self._audition_session = session
            try:
                self._board.sync(source)
            except Exception:
                self._audition_pedals = self._board.pedals
                self._board.pedals = canonical
                self._stop_audition()
                raise
            self._audition_pedals = self._board.pedals
            self._board.pedals = canonical
            self._renew_audition()
            return True

    def sync(
        self,
        source: Any,
        *,
        retain_bypassed_plugins: bool = False,
        reassert_bypassed_plugins: bool = False,
        reconcile_runtime_inventory: bool = False,
        externally_muted: bool = False,
        before_scene_commit: Callable[[], None] | None = None,
    ) -> list[dict[str, Any]]:
        with self._runtime_lock:
            # A commit or a song switch can go directly from the audible
            # preview to the new scene under its normal transaction guard.
            canonical = self._board.pedals
            if self._audition_pedals is not None:
                self._board.pedals = self._audition_pedals
            try:
                payload = self._board.sync(
                    source,
                    retain_bypassed_plugins=retain_bypassed_plugins,
                    reassert_bypassed_plugins=reassert_bypassed_plugins,
                    reconcile_runtime_inventory=reconcile_runtime_inventory,
                    externally_muted=externally_muted,
                    **({"before_scene_commit": before_scene_commit} if before_scene_commit is not None else {}),
                )
            except Exception:
                self._board.pedals = canonical
                raise
            self._clear_audition()
            self._sync_from_board()
            return payload

    def reset_runtime_state(self) -> None:
        with self._runtime_lock:
            self._stop_audition()
            self._board.reset_runtime_state()
            self._sync_from_board()

    def recover_runtime_state(self, cancel_event: Any = None) -> list[dict[str, Any]]:
        """Cold-replay the authoritative stack after its RPC process restarts."""

        acquired = False
        if cancel_event is None:
            self._runtime_lock.acquire()
            acquired = True
        else:
            while not cancel_event.is_set():
                acquired = self._runtime_lock.acquire(timeout=0.05)
                if acquired:
                    break
            if not acquired:
                raise InterruptedError("managed Guitarix recovery was cancelled")
        try:
            if cancel_event is not None and cancel_event.is_set():
                raise InterruptedError("managed Guitarix recovery was cancelled")
            self._stop_audition()
            # Preserve resolved parameter definitions held by the board. The
            # legacy list serialisation deliberately omits some catalog-only
            # metadata needed to rebuild custom plugins after a reconnect.
            payload = self._board.sync(
                deepcopy(self._board.pedals),
                retain_bypassed_plugins=getattr(
                    self._board,
                    "_retain_bypassed_plugins",
                    False,
                ),
                reconcile_runtime_inventory=True,
            )
            self._sync_from_board()
            return payload
        finally:
            self._runtime_lock.release()

    def prime_default_amp_view(self, nam_path: str, position: int = 1) -> None:
        with self._runtime_lock:
            self._stop_audition()
            self._board.prime_default_amp_view(nam_path, position=position)
            self._sync_from_board()

    def ensure_amp_target(self, instance_id: str = "") -> bool:
        with self._runtime_lock:
            self._stop_audition()
            result = self._board.ensure_amp_target(self._runtime_instance_id(instance_id))
            self._sync_from_board()
            return result is not None

    def is_amp_parameter(self, parameter_name: str) -> bool:
        return self._board.is_amp_parameter(parameter_name)

    def _runtime_instance_id(self, instance_id: str) -> str:
        # Prepared scenes share processor IDs across presets. The editor still
        # addresses the saved preset's IDs, recorded on each active processor.
        # Resolve only the current scene's alias, never an inactive pool entry.
        if instance_id:
            for pedal in self._board.pedals:
                if (
                    not pedal.extra.get(RUNTIME_RESIDENT_ONLY_KEY, False)
                    and pedal.extra.get(RUNTIME_SCENE_INSTANCE_KEY) == instance_id
                ):
                    return pedal.instance_id
        return instance_id

    def set_parameter(self, instance_id: str, parameter_name: str, value: float) -> float | None:
        with self._runtime_lock:
            result = self._board.set_parameter(self._runtime_instance_id(instance_id), parameter_name, value)
            self._sync_from_board()
            return result

    def preview_parameter(self, instance_id: str, parameter_name: str, value: float) -> float | None:
        with self._runtime_lock:
            return self._board.preview_parameter(self._runtime_instance_id(instance_id), parameter_name, value)

    def set_enabled(self, instance_id: str, enabled: bool) -> bool | None:
        with self._runtime_lock:
            self._stop_audition()
            result = self._board.set_enabled(self._runtime_instance_id(instance_id), enabled)
            self._sync_from_board()
            return result

    def set_nam_file(
        self, instance_id: str, path: str, *, asset_source: str = "other", import_origin: str = "",
        tone: dict[str, Any] | None = None,
    ) -> str | None:
        with self._runtime_lock:
            self._stop_audition()
            instance_id = self._runtime_instance_id(instance_id)
            result = self._board.set_nam_file(instance_id, path)
            if result is not None:
                target = next((pedal for pedal in self._board.pedals
                               if pedal.instance_id == instance_id or pedal.id == instance_id), None)
                if target is not None:
                    source = "t3k" if result and asset_source == "t3k" else "other"
                    target.metadata["nam_source"] = source
                    target.metadata["artwork_slug"] = "tone3000" if source == "t3k" else "nam"
                    target.metadata.pop("nam_import_origin", None)
                    target.metadata.pop("tone3000", None)
                    if result and source == "t3k" and isinstance(tone, dict):
                        target.metadata["tone3000"] = deepcopy(tone)
                    if result and import_origin in {"plugin", "webkiosk", "usb", "api"}:
                        target.metadata["nam_import_origin"] = import_origin
            self._sync_from_board()
            return result

    def set_amp_stage(self, instance_id: str, stage: str, values: dict[str, Any]) -> dict[str, Any] | None:
        with self._runtime_lock:
            self._stop_audition()
            result = self._board.set_amp_stage(self._runtime_instance_id(instance_id), stage, values)
            self._sync_from_board()
            return result

    def refresh_amp_stage_state(self, instance_id: str = "") -> dict[str, Any] | None:
        with self._runtime_lock:
            self._stop_audition()
            result = self._board.refresh_amp_stage_state(self._runtime_instance_id(instance_id))
            self._sync_from_board()
            return result

    def get_amp_stage_state(self, instance_id: str = "") -> dict[str, Any] | None:
        """Return cached amp-stage state without querying or changing Guitarix."""
        with self._runtime_lock:
            return self._board.get_amp_stage_state(self._runtime_instance_id(instance_id))

    def cached_nam_model_metadata(self, instance_id: str = "") -> dict[str, Any] | None:
        """Return NAM metadata captured during the last structural load."""
        with self._runtime_lock:
            return self._board.cached_nam_model_metadata(self._runtime_instance_id(instance_id))

    def cached_nam_models_metadata(self) -> list[dict[str, Any]]:
        """Return cached metadata for every standalone and amp-stage NAM slot."""
        with self._runtime_lock:
            return self._board.cached_nam_models_metadata()

    def invalidate_missing_nam_assets(self) -> list[str]:
        """Cull deleted NAM files from the authoritative runtime stack."""
        with self._runtime_lock:
            missing = self._board.invalidate_missing_nam_assets()
            self._sync_from_board()
            return missing

    def pop_amp_stage_notice(self) -> dict[str, str]:
        return self._board.pop_amp_stage_notice()

    def set_amp_head_parameters(
        self,
        values: dict[str, Any],
        *,
        externally_muted: bool = False,
    ) -> dict[str, float]:
        with self._runtime_lock:
            result = self._board.set_amp_head_parameters(
                values,
                externally_muted=externally_muted,
            )
            self._sync_from_board()
            return result

    def prepare_mnam_models(
        self,
        generation: str,
        descriptors: list[dict[str, Any]],
    ) -> dict[str, Any]:
        with self._runtime_lock:
            return self._board.prepare_mnam_models(generation, descriptors)

    def prepare_ir_configs(self, generation: str, paths: list[str], *, inline: bool = False) -> dict[str, Any]:
        with self._runtime_lock:
            return self._board.prepare_ir_configs(generation, paths, inline=True) if inline else self._board.prepare_ir_configs(generation, paths)

    def prime_prepared_mnam_selectors(self, *, allow_directory_changes: bool = True) -> dict[str, Any]:
        """Verify song-scoped mNAM selector indexes after materialisation."""
        with self._runtime_lock:
            return self._board.prime_prepared_mnam_selectors(allow_directory_changes=allow_directory_changes)

    def preview_amp_head_parameters(self, values: dict[str, Any]) -> dict[str, float]:
        with self._runtime_lock:
            return self._board.preview_amp_head_parameters(values)

    def get_amp_head_parameters(self, parameter_names: Iterable[str]) -> dict[str, float]:
        with self._runtime_lock:
            return self._board.get_amp_head_parameters(parameter_names)

    def cached_amp_head_parameters(self, parameter_names: Iterable[str]) -> dict[str, float]:
        """Return authoritative mixer values without synchronous engine reads."""
        with self._runtime_lock:
            return self._board.cached_amp_head_parameters(parameter_names)
