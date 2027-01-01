"""Resident Guitarix scenes and JACK graph ownership for Houston.

JACK, ALSA, the codec, both Guitarix processes, their RPC sockets, loaded
scenes, and both Guitarix JACK chains remain active for Houston's lifetime.
Firmware relays alone decide whether either virtual lane enters the board.
"""

from __future__ import annotations

from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import contextmanager, ExitStack
from contextvars import copy_context
from copy import deepcopy
import gc
import hashlib
import json
import os
import threading
import time
from typing import Any, Callable, Mapping

from bin.launch.jack_graph import FastJackGraphClient
from models.objects.base.lib.pytarix.models.pedals.rpc.gtx import (
    shared_socket_for_port,
)
from models.objects.base.lib.pytarix.models._board_engine import (
    DEFAULT_NAM_SLIMMABLE_SIZE,
    STANDALONE_NAM_SLIMMABLE_SIZE,
    Pedalboard,
    RUNTIME_RESIDENT_ONLY_KEY,
    RUNTIME_SCENE_INSTANCE_KEY,
    RUNTIME_PREPARED_AMP_MODULES_KEY,
    RUNTIME_PLUGIN_PREFIX_OVERRIDES,
)
from models.objects.base.lib.pytarix.models import amp_models, nam_profile
from models.objects.base.lib.virtual_config import VirtualConfig

from .codec_output import attenuate_outputs, output_card
from .boot_audio_guard import boot_audio_guard_active, load_boot_audio_guard
from .uart_history import append_uart_history_async
from .virtual_splits import VirtualSplitMixer, available_inputs, split_inputs


ENGINE_RUNNING = "running"
SESSION_RUNNING = "running"
SESSION_STOPPED = "stopped"
_VIRTUAL_BYPASS_MASK = 0x0A
_STACK_IDS = ("primary", "secondary")
_GUITARIX_SCENE_COMMIT_FAILED = -32001
_ROUTE_APPLY_MODE_KEYS = (
    "routeApplyMode",
    "route_apply_mode",
    "applyMode",
    "apply_mode",
)
_CATALOG_RUNTIME_PREFIXES_LOCK = threading.Lock()
_CATALOG_RUNTIME_PREFIXES: dict[str, str] | None = None


# Cyclic collection is process-wide, even though audio sessions serialize
# their own route changes. Multiple guards must restore the prior state once.
_GC_GUARD_LOCK = threading.Lock()
_GC_GUARDS = 0
_GC_WAS_ENABLED = False


@contextmanager
def _defer_cyclic_collection():
    global _GC_GUARDS, _GC_WAS_ENABLED
    with _GC_GUARD_LOCK:
        if _GC_GUARDS == 0:
            _GC_WAS_ENABLED = gc.isenabled()
            if _GC_WAS_ENABLED:
                gc.disable()
        _GC_GUARDS += 1
    try:
        yield
    finally:
        with _GC_GUARD_LOCK:
            _GC_GUARDS -= 1
            if _GC_GUARDS == 0 and _GC_WAS_ENABLED:
                gc.enable()


def route_input_gate_lanes(previous: Mapping[str, Any] | None,
                           target: Mapping[str, Any]) -> tuple[str, ...]:
    """Protect changed Rev-E input paths without touching same-route scenes."""
    if not isinstance(previous, Mapping):
        return ()  # Startup owns hardware isolation and graph readiness.
    before = previous.get("virtualRoute")
    after = target.get("virtualRoute")
    if not isinstance(before, Mapping) or not isinstance(after, Mapping):
        return ()
    keys = ("routeIov", "routeSlots", "physicalOrder", "virtualRoute")
    changed = any(previous.get(key) != target.get(key) for key in keys)
    changed |= (int(previous.get("routeMisc", 0)) & 0xF0) != (int(target.get("routeMisc", 0)) & 0xF0)
    if not changed:
        return ()
    return tuple(lane for lane, key in zip(_STACK_IDS, ("v1", "v2"))
                 if before.get(key, 0) or after.get(key, 0))


class _StackSyncError(RuntimeError):
    """Preserve structured per-lane failures across the parallel join."""

    def __init__(self, failures: Mapping[str, BaseException]) -> None:
        self.failures = dict(failures)
        super().__init__(
            "; ".join(
                f"{stack_id} stack: {failure}"
                for stack_id, failure in self.failures.items()
            )
        )


def _is_retryable_scene_commit_failure(exc: BaseException) -> bool:
    """Recognise only Guitarix's structured transient scene-barrier error."""

    if not isinstance(exc, _StackSyncError) or not exc.failures:
        return False
    for failure in exc.failures.values():
        payload = getattr(failure, "error", None)
        if not isinstance(payload, Mapping):
            return False
        try:
            code = int(payload.get("code"))
        except (TypeError, ValueError):
            return False
        if code != _GUITARIX_SCENE_COMMIT_FAILED:
            return False
    return True


def _clean_runtime_token(value: Any) -> str:
    return str(value or "").strip().lower()


def _runtime_bool(value: Any, default: bool = False) -> bool:
    if value is None:
        return default
    if isinstance(value, str):
        return value.strip().lower() not in {"", "0", "false", "no", "off"}
    return bool(value)


def _catalog_runtime_prefix(pedal_id: str) -> str:
    """Resolve compact/legacy catalog ids to one physical Guitarix plugin."""

    global _CATALOG_RUNTIME_PREFIXES
    if _CATALOG_RUNTIME_PREFIXES is None:
        with _CATALOG_RUNTIME_PREFIXES_LOCK:
            if _CATALOG_RUNTIME_PREFIXES is None:
                board = Pedalboard()
                prefixes: dict[str, str] = {}
                for entry in board.get_virtual_pedal_library():
                    if _clean_runtime_token(entry.get("type")) == "amp":
                        continue
                    metadata = (
                        entry.get("metadata")
                        if isinstance(entry.get("metadata"), Mapping)
                        else {}
                    )
                    prefix = str(metadata.get("runtime_gtx_prefix") or "").strip()
                    if prefix:
                        prefixes[_clean_runtime_token(entry.get("id"))] = prefix
                _CATALOG_RUNTIME_PREFIXES = prefixes
    return (_CATALOG_RUNTIME_PREFIXES or {}).get(
        _clean_runtime_token(pedal_id),
        "",
    )


def _song_mnam_descriptors(lane_pool: list[list[Any]]) -> list[dict[str, Any]]:
    '''Extract amp and pedal NAM models before fixed-chain pool merging.'''
    descriptors: list[dict[str, Any]] = []
    seen: set[tuple[str, str, float]] = set()
    for stack in lane_pool:
        if not isinstance(stack, list):
            continue
        scene = []
        for index, source in enumerate(stack):
            if not isinstance(source, Mapping):
                continue
            identity = _runtime_pedal_identity(source, index)
            metadata = source.get("metadata") if isinstance(source.get("metadata"), Mapping) else {}
            extra = source.get("extra") if isinstance(source.get("extra"), Mapping) else {}
            if not _runtime_bool(source.get("enabled", metadata.get("enabled", True)), True):
                continue
            if identity[0] != "amp":
                if identity[1] not in {"nam", "snam"}:
                    continue
                raw_path = str(metadata.get("nam_path") or extra.get("nam_path") or source.get("nam_path") or "").strip()
                if raw_path:
                    path = os.path.realpath(os.path.expanduser(raw_path))
                    key = (identity[1].upper(), path, STANDALONE_NAM_SLIMMABLE_SIZE)
                    scene.append(key)
                continue
            raw_stage = (
                metadata.get("amp_stage_config")
                or source.get("amp_stage_config")
                or extra.get("amp_stage_config")
                or {}
            )
            stage = raw_stage if isinstance(raw_stage, Mapping) else {}
            raw_nam = stage.get("nam")
            nam = raw_nam if isinstance(raw_nam, Mapping) else {}
            if not _runtime_bool(nam.get("enabled"), True):
                # A populated editor field is not an active runtime resource.
                # Pinning it can evict models that an audible song scene needs.
                continue
            legacy_path = str(
                metadata.get("nam_path")
                or extra.get("nam_path")
                or source.get("nam_path")
                or ""
            ).strip()
            effective = nam_profile.amp_selection({**nam, "fileA": nam.get("fileA", legacy_path)})
            candidates = [("A", effective.get("fileA"))]
            if _runtime_bool(effective.get("dualMode")):
                candidates.append(("B", effective.get("fileB")))
            for slot, raw_path in candidates:
                if raw_path:
                    path = os.path.realpath(os.path.expanduser(raw_path))
                    scene.append((slot, path, DEFAULT_NAM_SLIMMABLE_SIZE))
        for key in scene:
            slot, path, size = key
            if key in seen or (slot in ("NAM", "SNAM") and nam_profile.block_reason(slot.lower(), path)):
                continue
            seen.add(key)
            descriptors.append({"slot": slot, "path": path, "size": size})
    return descriptors


def _song_inline_ir_paths(lane_pool: list[list[Any]]) -> list[str]:
    paths = set()
    for stack in lane_pool:
        if not isinstance(stack, list):
            continue
        for pedal in stack:
            if not isinstance(pedal, Mapping) or _runtime_pedal_identity(pedal)[1] != "inline_ir":
                continue
            metadata = pedal.get("metadata") if isinstance(pedal.get("metadata"), Mapping) else {}
            path = str(metadata.get("ir_path") or "").strip()
            if path and _runtime_bool(pedal.get("enabled", metadata.get("enabled")), True):
                paths.add(os.path.realpath(os.path.expanduser(path)))
    return sorted(paths)


def _song_ir_paths(lane_pool: list[list[Any]]) -> list[str]:
    """Prepare only audible IRs; hidden editor filenames must not consume capacity."""
    paths: set[str] = set()
    for stack in lane_pool:
        if not isinstance(stack, list):
            continue
        for index, source in enumerate(stack):
            if not isinstance(source, Mapping) or _runtime_pedal_identity(source, index)[0] != "amp":
                continue
            metadata = source.get("metadata") if isinstance(source.get("metadata"), Mapping) else {}
            extra = source.get("extra") if isinstance(source.get("extra"), Mapping) else {}
            if not _runtime_bool(source.get("enabled", metadata.get("enabled", True)), True):
                continue
            stage = metadata.get("amp_stage_config") or source.get("amp_stage_config") or extra.get("amp_stage_config") or {}
            ir = stage.get("ir", {}) if isinstance(stage, Mapping) else {}
            if (not isinstance(ir, Mapping) or ir.get("modelId")
                    or not _runtime_bool(ir.get("enabled"), False)):
                continue
            path = str(ir.get("cabFile") or ir.get("micFile") or "").strip()
            if path:
                paths.add(os.path.realpath(os.path.expanduser(path)))
    return sorted(paths)


def _runtime_pedal_identity(source: Any, index: int = 0) -> tuple[str, str]:
    """Identify the one Guitarix plugin represented by a stored pedal."""

    if not isinstance(source, Mapping):
        return ("invalid", str(index))
    metadata = source.get("metadata") if isinstance(source.get("metadata"), Mapping) else {}
    extra = source.get("extra") if isinstance(source.get("extra"), Mapping) else {}
    pedal_type = _clean_runtime_token(
        source.get("effect_type", source.get("type", metadata.get("type", "virtual")))
    )
    if pedal_type in {"houstonobject", "virtualpedal"}:
        pedal_type = _clean_runtime_token(metadata.get("type", "virtual"))
    amp_ids = ("virtual-amp-stack", "amp-virtual-amp")
    if pedal_type == "amp" or source.get("id") in amp_ids or metadata.get("source_id") in amp_ids:
        # Guitarix has one fixed Head/NAM/IR amp chain per process. Different
        # amp entries are scenes for that same chain, not separate plugins.
        return ("amp", "fixed-chain")

    explicit_prefix = str(
        metadata.get("runtime_gtx_prefix")
        or extra.get("runtime_gtx_prefix")
        or source.get("runtime_gtx_prefix")
        or ""
    ).strip()
    if explicit_prefix:
        return (
            "effect",
            _clean_runtime_token(
                RUNTIME_PLUGIN_PREFIX_OVERRIDES.get(
                    explicit_prefix,
                    explicit_prefix,
                )
            ),
        )

    gtx_names: list[Any] = [
        source.get("gtx_name"),
        metadata.get("gtx_name"),
        extra.get("gtx_name"),
    ]
    definitions = source.get("parameter_defs", metadata.get("parameter_defs", []))
    if isinstance(definitions, list):
        gtx_names.extend(
            definition.get("gtx_name")
            for definition in definitions
            if isinstance(definition, Mapping)
        )
    parameters = source.get("parameters", source.get("params", {}))
    if isinstance(parameters, Mapping):
        gtx_names.extend(parameters.keys())
    for raw_name in gtx_names:
        name = str(raw_name or "").strip()
        if "." in name:
            parameter_prefix = name.split(".", maxsplit=1)[0].strip()
            prefix = _clean_runtime_token(
                RUNTIME_PLUGIN_PREFIX_OVERRIDES.get(
                    parameter_prefix,
                    parameter_prefix,
                )
            )
            if prefix:
                return ("effect", prefix)

    pedal_id = _clean_runtime_token(
        source.get("id") or source.get("pedal_id") or metadata.get("source_id")
    )
    catalog_prefix = _catalog_runtime_prefix(pedal_id)
    if catalog_prefix:
        return ("effect", _clean_runtime_token(catalog_prefix))
    return ("effect", pedal_id or f"unknown-{index}")


def _set_runtime_enabled(source: Mapping[str, Any], enabled: bool) -> dict[str, Any]:
    payload = deepcopy(dict(source))
    payload["enabled"] = bool(enabled)
    metadata = payload.get("metadata")
    if isinstance(metadata, Mapping):
        payload["metadata"] = {**dict(metadata), "enabled": bool(enabled)}
    return payload


def bypass_song_amp_stacks(stack: list[Any], mode: bool | str = True) -> list[Any]:
    """Project the song override onto the native amp bypass while retaining preset state."""
    if mode is not True and mode not in ("amp", "cab"):
        return stack
    projected = []
    for pedal in stack:
        if _runtime_pedal_identity(pedal)[0] == "amp":
            metadata = pedal.get("metadata") if isinstance(pedal.get("metadata"), Mapping) else {}
            if mode in ("amp", "cab"):
                pedal = deepcopy(dict(pedal))
                raw_config = metadata.get("amp_stage_config")
                config = dict(raw_config) if isinstance(raw_config, Mapping) else {}
                originals = {}
                for stage in (("head", "nam") if mode == "amp" else ("ir",)):
                    raw_settings = config.get(stage)
                    settings = dict(raw_settings) if isinstance(raw_settings, Mapping) else {}
                    default = stage != "ir" or bool(settings.get("cabFile") or settings.get("micFile") or settings.get("modelId"))
                    originals[stage] = pedal.get("_runtime_song_stage_enabled", {}).get(stage, settings.get("enabled", default))
                    config[stage] = {**settings, "enabled": False}
                pedal["metadata"] = {**metadata, "amp_stage_config": config}
                pedal["_runtime_song_stage_enabled"] = originals
                projected.append(pedal)
                continue
            original = pedal.get("_runtime_song_amp_enabled", pedal.get("enabled", metadata.get("enabled", True)))
            pedal = _set_runtime_enabled(pedal, False)
            pedal["_runtime_song_amp_enabled"] = original
        projected.append(pedal)
    return projected


def bypass_resident_virtual_effects(
    stacks: Mapping[str, list[Any]],
) -> tuple[dict[str, list[dict[str, Any]]], int, int]:
    """Bypass resident non-amp plugins without removing their pool entries.

    Analogue routes do not need Guitarix DSP, but the resident pool must stay
    materialised so the next virtual scene remains a parameter/on-off delta.
    Return both the number of resident effects and the subset which changed
    from enabled to bypassed so callers can expose useful diagnostics.
    """

    output: dict[str, list[dict[str, Any]]] = {
        "primary": [],
        "secondary": [],
    }
    resident_effect_count = 0
    newly_bypassed_count = 0
    for stack_id in _STACK_IDS:
        lane = stacks.get(stack_id, [])
        if not isinstance(lane, list):
            continue
        for raw_pedal in lane:
            if not isinstance(raw_pedal, Mapping):
                continue
            payload = deepcopy(dict(raw_pedal))
            if _runtime_pedal_identity(payload)[0] != "amp":
                resident_effect_count += 1
                metadata = (
                    payload.get("metadata")
                    if isinstance(payload.get("metadata"), Mapping)
                    else {}
                )
                if bool(payload.get("enabled", metadata.get("enabled", True))):
                    newly_bypassed_count += 1
                payload = _set_runtime_enabled(payload, False)
            output[stack_id].append(payload)
    return output, resident_effect_count, newly_bypassed_count


def build_resident_virtual_stack(
    active_stack: list[Any],
    stack_pool: list[list[Any]],
    *,
    ordering_metadata: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Overlay one preset onto a stable, song-scoped Guitarix plugin pool.

    The first occurrence of a plugin in the pool owns its runtime instance id.
    This prevents preset-local instance ids from turning an enable/parameter
    delta into a remove/add transaction. Compatible scenes share the pool's
    order, but the active preset's signal chain takes precedence when its
    order conflicts with that topology. Reordering effects changes the sound.
    """

    resident_by_key: dict[tuple[str, str], dict[str, Any]] = {}
    resident_order: list[tuple[str, str]] = []
    prepared_amp_modules: set[str] = set()
    for stack in stack_pool:
        if not isinstance(stack, list):
            continue
        for source in stack:
            if not isinstance(source, Mapping) or _runtime_pedal_identity(source)[0] != "amp":
                continue
            metadata = source.get("metadata") if isinstance(source.get("metadata"), Mapping) else {}
            extra = source.get("extra") if isinstance(source.get("extra"), Mapping) else {}
            if not _runtime_bool(source.get("enabled", metadata.get("enabled", True)), True):
                continue
            stage = metadata.get("amp_stage_config") or source.get("amp_stage_config") or extra.get("amp_stage_config") or {}
            if not isinstance(stage, Mapping):
                continue
            head = stage.get("head") if isinstance(stage.get("head"), Mapping) else {}
            model = amp_models.model_for_id(head.get("modelId"))
            if model and _runtime_bool(head.get("enabled"), True):
                prepared_amp_modules.update(model["modules"])
            cabinet = stage.get("ir") if isinstance(stage.get("ir"), Mapping) else {}
            if cabinet.get("modelId") and _runtime_bool(cabinet.get("enabled"), False):
                prepared_amp_modules.add("cab")
    # Constraints are accepted in pool order.  A later preset is allowed to
    # disagree with an earlier one, but it must not make the resident rack
    # cyclic. The active order is checked below before using this shared order.
    constraints: dict[tuple[str, str], set[tuple[str, str]]] = {}
    normalised_constraints: list[dict[str, str]] = []

    def reaches(
        start: tuple[str, str],
        target: tuple[str, str],
    ) -> bool:
        pending = [start]
        visited: set[tuple[str, str]] = set()
        while pending:
            current = pending.pop()
            if current == target:
                return True
            if current in visited:
                continue
            visited.add(current)
            pending.extend(constraints.get(current, ()))
        return False
    for candidate_stack in stack_pool:
        if not isinstance(candidate_stack, list):
            continue
        scene_order: list[tuple[str, str]] = []
        for index, raw_pedal in enumerate(candidate_stack):
            if not isinstance(raw_pedal, Mapping):
                continue
            key = _runtime_pedal_identity(raw_pedal, index)
            if key in scene_order:
                continue
            scene_order.append(key)
            if key in resident_by_key:
                continue
            resident_by_key[key] = raw_pedal
            resident_order.append(key)
        for before, after in zip(scene_order, scene_order[1:]):
            if before == after or after in constraints.get(before, set()):
                continue
            if reaches(after, before):
                normalised_constraints.append(
                    {
                        "before": f"{before[0]}:{before[1]}",
                        "after": f"{after[0]}:{after[1]}",
                    }
                )
                continue
            constraints.setdefault(before, set()).add(after)

    pool_keys = set(resident_order)
    active_by_key: dict[tuple[str, str], dict[str, Any]] = {}
    active_order: list[tuple[str, str]] = []
    for index, raw_pedal in enumerate(active_stack):
        if not isinstance(raw_pedal, Mapping):
            continue
        key = _runtime_pedal_identity(raw_pedal, index)
        if key in active_by_key:
            if (
                not _runtime_bool(active_by_key[key].get("enabled"), True)
                and _runtime_bool(raw_pedal.get("enabled"), True)
            ):
                # One Guitarix plugin can be represented by several editor
                # slots. The audible slot owns the resident scene.
                active_by_key[key] = raw_pedal
            continue
        active_by_key[key] = raw_pedal
        active_order.append(key)
        if key not in resident_by_key:
            resident_by_key[key] = raw_pedal
            resident_order.append(key)

    first_seen = {key: index for index, key in enumerate(resident_order)}
    indegree = {key: 0 for key in resident_order}
    for before, after_keys in constraints.items():
        if before not in indegree:
            continue
        for after in after_keys:
            if after in indegree:
                indegree[after] += 1

    ready = sorted(
        (key for key, degree in indegree.items() if degree == 0),
        key=first_seen.__getitem__,
    )
    fixed_order: list[tuple[str, str]] = []
    while ready:
        key = ready.pop(0)
        fixed_order.append(key)
        for after in sorted(constraints.get(key, ()), key=first_seen.__getitem__):
            if after not in indegree:
                continue
            indegree[after] -= 1
            if indegree[after] == 0:
                ready.append(after)
                ready.sort(key=first_seen.__getitem__)

    fallback_reason = ""
    if any(key not in pool_keys for key in active_order):
        fallback_reason = "active-plugin-not-in-song-pool"
    elif [key for key in fixed_order if key in active_by_key] != active_order:
        fallback_reason = "active-order-conflicts-with-song-pool"

    if fallback_reason:
        output_order = [
            *active_order,
            *(key for key in resident_order if key not in active_by_key),
        ]
        strategy = "active-order-fallback"
    else:
        output_order = fixed_order
        strategy = (
            "pool-topological-normalized"
            if normalised_constraints
            else "pool-topological"
        )

    output: list[dict[str, Any]] = []
    for key in output_order:
        resident = resident_by_key[key]
        stable_instance_id = str(
            resident.get("instance_id", resident.get("instanceId", "")) or ""
        ).strip()
        if key in active_by_key:
            payload = _set_runtime_enabled(
                active_by_key[key], bool(active_by_key[key].get("enabled", True))
            )
            payload.pop(RUNTIME_RESIDENT_ONLY_KEY, None)
        else:
            payload = _set_runtime_enabled(resident, False)
            payload[RUNTIME_RESIDENT_ONLY_KEY] = True
        if stable_instance_id:
            payload[RUNTIME_SCENE_INSTANCE_KEY] = str(
                payload.get(RUNTIME_SCENE_INSTANCE_KEY)
                or payload.get("instance_id", payload.get("instanceId", ""))
                or stable_instance_id
            )
            payload["instance_id"] = stable_instance_id
            payload.pop("instanceId", None)
        if key[0] == "amp":
            payload[RUNTIME_PREPARED_AMP_MODULES_KEY] = sorted(prepared_amp_modules)
        output.append(payload)

    if ordering_metadata is not None:
        ordering_metadata.update(
            strategy=strategy,
            fallback=bool(fallback_reason),
            fallbackReason=fallback_reason or None,
            normalizedConstraintCount=len(normalised_constraints),
            normalizedConstraints=normalised_constraints,
            residentOrder=[f"{kind}:{name}" for kind, name in output_order],
        )
    return output


def _env_float(name: str, default: float, minimum: float, maximum: float) -> float:
    try:
        value = float(os.environ.get(name, str(default)))
    except (TypeError, ValueError):
        value = default
    return max(minimum, min(maximum, value))


class ResidentAudioSession:
    """Serialize retained scenes, JACK activity, graph, and relay transitions."""

    def __init__(
        self,
        context: Any,
        *,
        socket_factory: Callable[..., Any] = shared_socket_for_port,
        sleep: Callable[[float], None] = time.sleep,
        monotonic: Callable[[], float] = time.monotonic,
        state_timeout: float | None = None,
        ready_timeout: float | None = None,
        graph_client_factory: Callable[[], Any] = FastJackGraphClient,
        timing_reporter: Callable[..., None] = append_uart_history_async,
    ) -> None:
        self._context = context
        self._socket_factory = socket_factory
        self._sleep = sleep
        self._monotonic = monotonic
        self._state_timeout = (
            _env_float(
                "HOUSTON_GUITARIX_STATE_TIMEOUT_SECONDS",
                0.20,
                0.05,
                1.0,
            )
            if state_timeout is None
            else max(0.01, float(state_timeout))
        )
        self._ready_timeout = (
            _env_float(
                "HOUSTON_GUITARIX_JACK_READY_TIMEOUT_SECONDS",
                0.50,
                0.05,
                2.0,
            )
            if ready_timeout is None
            else max(0.01, float(ready_timeout))
        )
        self._output_card = output_card()
        self._pending_gains: dict[bytes, int] = {}
        self._gate_release_retries = 0
        self._graph_client_factory = graph_client_factory
        self._timing_reporter = timing_reporter
        self._graph_client: Any | None = None
        # Each Guitarix RPC port has its own lock. Keeping four resident workers
        # lets both lane RPCs, both scene deltas, and graph work overlap without
        # paying thread-creation latency on every footswitch press.
        self._executor = ThreadPoolExecutor(
            max_workers=4,
            thread_name_prefix="houston-audio-gate",
        )
        self._transition_lock = threading.RLock()
        self._state_lock = threading.RLock()
        self._requested_generation = 0
        self._applied_generation = 0
        self._transition = "initializing"
        self._engine_states: dict[str, str] = {}
        self._client_statuses: dict[str, dict[str, Any]] = {}
        self._retained_routes: tuple[tuple[str, str], ...] = ()
        self._staged_stack_payloads: dict[str, list[Any]] = {}
        self._latest_stack_sync_timings: dict[str, float] = {}
        self._output_ready = False
        self._virtual_loop_1_enabled = False
        self._virtual_loop_2_enabled = False
        # Relay state alone cannot distinguish an analogue preset from a
        # temporarily muted virtual preset. Track explicit standby ownership
        # so a mixer-only relay update never exposes an uncleared DSP chain.
        self._analogue_standby = False
        self._standby_effects_quiet = False
        self._last_error = ""
        self._last_transition_elapsed_ms: float | None = None
        self._latest_timings: dict[str, float] = {}
        self._last_scene_failure: dict[str, Any] = {}
        self._pending_scene_failure: dict[str, Any] | None = None
        self._closed = False
        self._route_input_held: set[str] = set()
        self._splits = VirtualSplitMixer(self._graph, self._set_split_blend)
        # The route coordinator serializes this callback across Jam, editor,
        # mixer and recovery writes, including overlapped scene preparation.
        self._context.firmware_routes.input_guard = self.guard_route_inputs

    @contextmanager
    def guard_route_inputs(self, previous, target):
        lanes = set(route_input_gate_lanes(previous, target)) | self._route_input_held
        if not lanes:
            # Legacy relay routes expose no insertion sites. Clear any active
            # digital return before moving to that topology.
            if previous and previous.get("virtualRoute") and not target.get("virtualRoute"):
                self._splits.apply(target)
            yield
            if previous and not previous.get("virtualRoute") and target.get("virtualRoute"):
                self._splits.apply(target)
            return
        if not self._can_reuse_active_graph():
            yield
            return
        sockets = self._sockets()

        first, *remaining = sorted(lanes)

        def request(hold):
            def gate(lane):
                return sockets[lane].request("route_input_hold", [int(hold)])

            # PREPARE may already own a pool worker while both stack planners
            # wait for the relay. Use its calling thread for one gate.
            pending = {lane: self._executor.submit(gate, lane) for lane in remaining}
            failures = []
            for lane in (first, *remaining):
                try:
                    reply = gate(first) if lane == first else pending[lane].result()
                    result = self._response_result(reply)
                    if not isinstance(result, Mapping) or result.get("held") is not hold:
                        raise RuntimeError("input gate did not acknowledge its endpoint")
                except Exception as exc:
                    # Only the release following a verified relay echo and
                    # split update is idempotent here. Never retry PREPARE.
                    if not hold:
                        self._gate_release_retries += 1
                        try:
                            result = self._response_result(gate(lane))
                            if isinstance(result, Mapping) and result.get("held") is False:
                                continue
                        except Exception as retry_error:
                            exc = retry_error
                    failures.append(f"{lane}: {exc}")
            if failures:
                raise RuntimeError("Guitarix route input guard: " + "; ".join(failures))

        self._route_input_held.update(lanes)
        request(True)
        # A failed/uncertain relay write must not admit its transient. A later
        # successful recovery reuses these held lanes and releases them here.
        yield
        self._splits.apply(target)
        request(False)
        self._route_input_held.difference_update(lanes)

    def recover_watchdog(self, lane, generation, recover):
        """Try a live rack repair without queuing behind a scene or capture."""
        if not self._transition_lock.acquire(blocking=False):
            return None
        try:
            with self._context.firmware_routes.recovery_route() as route:
                if not route or self._route_input_held or self._pending_gains:
                    return None
                loops = self._canonical_virtual_state(route)
                with self._state_lock:
                    if (self._closed or not self._can_reuse_active_graph()
                            or self._pending_scene_failure is not None
                            or self._requested_generation != generation
                            or self._applied_generation != generation
                            or self._analogue_standby or not loops[_STACK_IDS.index(lane)]
                            or loops != (self._virtual_loop_1_enabled, self._virtual_loop_2_enabled)):
                        return None
                return recover()
        finally:
            self._transition_lock.release()

    def _set_split_blend(self, loop: int, percent: int) -> None:
        socket = self._sockets()[_STACK_IDS[loop - 1]]
        result = self._response_result(socket.request("set_split_blend", [percent]))
        if result != percent:
            raise RuntimeError(f"VL{loop} did not acknowledge its input blend")

    def set_virtual_splits(self, value: Any) -> None:
        inputs = split_inputs(value)
        with self._transition_lock, self._context.firmware_routes.locked_applied_route() as route:
            if available_inputs(inputs, route) != inputs:
                raise ValueError("Split cables need placed loops and must run downstream on the same bus")
            self._splits.apply(route, inputs)

    @staticmethod
    def _ports() -> dict[str, int]:
        try:
            primary = int(
                os.environ.get(
                    "HOUSTON_GUITARIX_PORT_A",
                    os.environ.get("HOUSTON_GUITARIX_RPC_PORT", "7000"),
                )
            )
        except (TypeError, ValueError):
            primary = 7000
        try:
            secondary = int(os.environ.get("HOUSTON_GUITARIX_PORT_B", "7001"))
        except (TypeError, ValueError):
            secondary = 7001
        return {"primary": primary, "secondary": secondary}

    def _sockets(self) -> dict[str, Any]:
        return {
            stack_id: self._socket_factory(port, start_if_missing=False)
            for stack_id, port in self._ports().items()
        }

    @staticmethod
    def _client_activity(statuses: Mapping[str, Mapping[str, Any]]) -> str:
        if set(statuses) != set(_STACK_IDS):
            return "unknown"
        if all(
            bool(status.get("allActive"))
            and bool(status.get("anyActive"))
            and not bool(status.get("inactive"))
            for status in statuses.values()
        ):
            return "active"
        if all(
            bool(status.get("inactive"))
            and not bool(status.get("anyActive"))
            and not bool(status.get("allActive"))
            for status in statuses.values()
        ):
            return "inactive"
        return "partial"

    def _status_locked(self) -> dict[str, Any]:
        engine_states = dict(self._engine_states)
        client_statuses = deepcopy(self._client_statuses)
        activity = self._client_activity(client_statuses)
        confirmed = activity in {"active", "inactive"}
        return {
            "state": (
                SESSION_RUNNING
                if activity == "active"
                else SESSION_STOPPED
                if activity == "inactive"
                else "failed"
                if self._last_error
                else "unknown"
            ),
            "ready": (
                confirmed
                and (activity == "inactive" or self._output_ready)
                and not self._closed
            ),
            "resident": True,
            "standbyStrategy": "resident-active-relay-gate",
            "clientActivity": activity,
            "callbacksActive": activity == "active",
            "outputReady": self._output_ready,
            "jackClients": client_statuses,
            "engineStates": engine_states,
            "retainedGraph": bool(self._retained_routes),
            "retainedConnectionCount": len(self._retained_routes),
            "stagedStackSizes": {
                stack_id: len(payload)
                for stack_id, payload in self._staged_stack_payloads.items()
            },
            "virtualLoop1Enabled": self._virtual_loop_1_enabled,
            "virtualLoop2Enabled": self._virtual_loop_2_enabled,
            "analogueStandby": self._analogue_standby,
            "standbyEffectsQuiet": self._standby_effects_quiet,
            "generation": self._requested_generation,
            "appliedGeneration": self._applied_generation,
            "transition": self._transition,
            "lastError": self._last_error,
            "lastTransitionElapsedMs": self._last_transition_elapsed_ms,
            "latestTimings": dict(self._latest_timings),
            "gateReleaseRetries": self._gate_release_retries,
            "codecRestorePending": bool(self._pending_gains),
            "lastSceneFailure": deepcopy(self._last_scene_failure),
            "pendingSceneRecovery": self._pending_scene_failure is not None,
            "closed": self._closed,
        }

    def status(self) -> dict[str, Any]:
        with self._state_lock:
            return self._status_locked()

    @contextmanager
    def serialized_recovery(self):
        """Prevent process-recovery graph replay from racing preset changes."""

        with self._transition_lock:
            with self._state_lock:
                generation = self._requested_generation
            yield generation

    @staticmethod
    def _response_result(response: Any) -> Any:
        if response is None:
            return None
        return getattr(response, "result", response)

    def _read_engine_state(self, sock: Any) -> str:
        result = self._response_result(sock.request("getstate", []))
        return str(result or "").strip().lower()

    def _parallel(
        self,
        operation: Callable[[str, Any], Any],
    ) -> dict[str, Any]:
        sockets = self._sockets()
        futures: dict[str, Future[Any]] = {
            stack_id: self._executor.submit(operation, stack_id, sock)
            for stack_id, sock in sockets.items()
        }
        results: dict[str, Any] = {}
        errors: list[str] = []
        for stack_id, future in futures.items():
            try:
                results[stack_id] = future.result()
            except Exception as exc:
                errors.append(f"{stack_id}: {exc}")
        if errors:
            raise RuntimeError("; ".join(errors))
        return results

    def _parallel_request(self, method: str) -> dict[str, Any]:
        responses = self._parallel(
            lambda _stack_id, sock: sock.request(method, [])
        )
        results: dict[str, Any] = {}
        for stack_id, response in responses.items():
            result = self._response_result(response)
            if not isinstance(result, Mapping):
                raise RuntimeError(
                    f"Guitarix {stack_id} {method} returned no status object"
                )
            results[stack_id] = dict(result)
        return results

    def _read_engine_states(self) -> dict[str, str]:
        states = self._parallel(
            lambda _stack_id, sock: self._read_engine_state(sock)
        )
        normalised = {
            stack_id: str(state or "").strip().lower()
            for stack_id, state in states.items()
        }
        with self._state_lock:
            self._engine_states = normalised
        return normalised

    def _ensure_engines_running(self) -> dict[str, str]:
        with self._state_lock:
            cached = dict(self._engine_states)
        if (
            set(cached) == set(_STACK_IDS)
            and all(state == ENGINE_RUNNING for state in cached.values())
        ):
            return cached

        states = self._read_engine_states()
        if all(state == ENGINE_RUNNING for state in states.values()):
            return states

        self._parallel(
            lambda _stack_id, sock: sock.notify(
                "setstate", [ENGINE_RUNNING]
            )
        )

        deadline = self._monotonic() + self._state_timeout
        while True:
            states = self._read_engine_states()
            if all(state == ENGINE_RUNNING for state in states.values()):
                return states
            if self._monotonic() >= deadline:
                detail = ", ".join(
                    f"{stack_id}={state or 'unknown'}"
                    for stack_id, state in states.items()
                )
                raise RuntimeError(
                    f"Guitarix engines did not confirm running: {detail}"
                )
            self._sleep(0.002)

    @staticmethod
    def _validate_client_status(
        stack_id: str,
        status: Mapping[str, Any],
        *,
        active: bool,
        require_ready: bool = False,
    ) -> None:
        detail = str(status.get("lastError", "") or "").strip()
        common_ok = (
            bool(status.get("ok"))
            and bool(status.get("ampPresent"))
            and bool(status.get("fxPresent"))
            and not bool(status.get("singleClient"))
            and not bool(status.get("rollbackIncomplete"))
            and not detail
        )
        target_ok = (
            bool(status.get("allActive"))
            and bool(status.get("anyActive"))
            and not bool(status.get("inactive"))
            if active
            else bool(status.get("inactive"))
            and not bool(status.get("anyActive"))
            and not bool(status.get("allActive"))
        )
        if require_ready:
            target_ok = target_ok and bool(status.get("engineReady"))
        if common_ok and target_ok:
            return
        state = "active and ready" if require_ready else (
            "active" if active else "inactive"
        )
        raise RuntimeError(
            f"Guitarix {stack_id} did not confirm {state}: "
            f"{detail or dict(status)}"
        )

    def _record_client_statuses(
        self,
        statuses: Mapping[str, Mapping[str, Any]],
    ) -> dict[str, dict[str, Any]]:
        copied = {
            stack_id: dict(status)
            for stack_id, status in statuses.items()
        }
        with self._state_lock:
            self._client_statuses = copied
        return copied

    def _jack_status(self) -> dict[str, dict[str, Any]]:
        return self._record_client_statuses(
            self._parallel_request("jack_status")
        )

    def _graph(self) -> Any:
        with self._state_lock:
            if self._graph_client is None:
                self._graph_client = self._graph_client_factory()
            return self._graph_client

    def jack_connection_map(self) -> dict[str, list[str]]:
        return self._graph().connection_map()

    def reset_graph_client(self, *, clear_retained_graph: bool = False) -> None:
        with self._state_lock:
            graph_client, self._graph_client = self._graph_client, None
            if clear_retained_graph:
                self._retained_routes = ()
        close = getattr(graph_client, "close", None)
        if callable(close):
            close()

    def _snapshot_graph(self) -> tuple[tuple[str, str], ...]:
        routes = tuple(self._graph().snapshot_managed_guitarix_routes())
        if not routes:
            raise RuntimeError(
                "could not capture the resident Guitarix JACK graph"
            )
        with self._state_lock:
            self._retained_routes = routes
        return routes

    def _derive_default_graph(self) -> tuple[tuple[str, str], ...]:
        routes = tuple(self._graph().default_houston_routes())
        if not routes:
            raise RuntimeError("could not derive a restorable Guitarix JACK graph")
        with self._state_lock:
            self._retained_routes = routes
        return routes

    def _restore_graph(self) -> dict[str, Any]:
        with self._state_lock:
            routes = tuple(self._retained_routes)
        if not routes:
            raise RuntimeError("no retained Guitarix JACK graph is available")
        result = self._graph().restore_routes_fast(
            routes,
            timeout_seconds=min(0.25, self._ready_timeout),
        )
        if not isinstance(result, Mapping):
            raise RuntimeError("fast JACK graph restore returned no result")
        return dict(result)

    def _can_reuse_active_graph(self) -> bool:
        with self._state_lock:
            return (
                self._output_ready
                and bool(self._retained_routes)
                and self._client_activity(self._client_statuses) == "active"
            )

    def _config_for_stack(self, stack_id: str, sock: Any) -> VirtualConfig:
        return runtime_virtual_config_for_stack(self._context, stack_id, sock)

    def _sync_stacks(
        self,
        primary: list[Any],
        secondary: list[Any],
        *,
        retain_bypassed_plugins: bool = False,
        reassert_bypassed_plugins: bool = False,
        reconcile_runtime_inventory: bool = False,
        externally_muted: bool = False,
        before_scene_commit: Callable[[], Any] | None = None,
    ) -> dict[str, list[dict[str, Any]]]:
        sockets = self._sockets()
        configs = {
            stack_id: self._config_for_stack(stack_id, sockets[stack_id])
            for stack_id in _STACK_IDS
        }
        payloads = {
            # VirtualConfig/board.sync takes its own defensive snapshot of
            # inputs. The selected prepared scene is already private to this
            # activation; another full copy on the dispatcher adds no safety.
            "primary": primary,
            "secondary": secondary,
        }

        def sync_one(
            stack_id: str,
        ) -> tuple[list[dict[str, Any]], float, dict[str, Any] | None]:
            started_at = self._monotonic()
            synced_payload = configs[stack_id].sync(
                payloads[stack_id],
                retain_bypassed_plugins=retain_bypassed_plugins,
                reassert_bypassed_plugins=reassert_bypassed_plugins,
                reconcile_runtime_inventory=reconcile_runtime_inventory,
                externally_muted=externally_muted,
                **({"before_scene_commit": before_scene_commit} if before_scene_commit is not None else {}),
            )
            acknowledgement = configs[stack_id].last_scene_ack
            try:
                self._timing_reporter(
                    "audio_session.guitarix_scene_timing",
                    lane=stack_id,
                    acknowledgement=deepcopy(acknowledgement),
                )
            except Exception:
                pass
            return synced_payload, self._phase_elapsed(started_at), acknowledgement

        futures = {
            stack_id: self._executor.submit(
                copy_context().run,
                sync_one,
                stack_id,
            )
            for stack_id in _STACK_IDS
        }
        synced: dict[str, list[dict[str, Any]]] = {}
        lane_timings: dict[str, float] = {}
        failures: dict[str, BaseException] = {}
        for stack_id, future in futures.items():
            try:
                synced[stack_id], elapsed_ms, acknowledgement = future.result()
                lane_timings[f"{stack_id}StackSyncMs"] = elapsed_ms
                if isinstance(acknowledgement, Mapping):
                    prefix = f"{stack_id}SetScene"
                    lane_timings[f"{prefix}Applied"] = float(
                        acknowledgement.get("applied", 0)
                    )
                    lane_timings[f"{prefix}TopologyChanged"] = float(
                        bool(acknowledgement.get("topologyChanged", False))
                    )
                    lane_timings[f"{prefix}ChainCommitted"] = float(
                        bool(acknowledgement.get("chainCommitted", False))
                    )
                    lane_timings[f"{prefix}ChainSettled"] = float(
                        bool(acknowledgement.get("chainSettled", False))
                    )
                    lane_timings[f"{prefix}RampSuppressed"] = float(
                        bool(acknowledgement.get("rampSuppressed", False))
                    )
                    lane_timings[f"{prefix}AudioReady"] = float(
                        bool(acknowledgement.get("audioReady", True))
                    )
                    lane_timings[f"{prefix}AudioReadyCompatibilityHold"] = float(
                        bool(
                            acknowledgement.get(
                                "audioReadyCompatibilityHold",
                                False,
                            )
                        )
                    )
                    lane_timings[f"{prefix}GainSmoothersSnapped"] = float(
                        bool(acknowledgement.get("gainSmoothersSnapped", False))
                    )
                    lane_timings[f"{prefix}GainSmoothersPreset"] = float(
                        bool(acknowledgement.get("gainSmoothersPreset", False))
                    )
                    lane_timings[f"{prefix}GainSmoothersSettled"] = float(
                        bool(acknowledgement.get("gainSmoothersSettled", True))
                    )
                    lane_timings[f"{prefix}GainCompatibilityHold"] = float(
                        bool(
                            acknowledgement.get(
                                "gainSmootherCompatibilityHold",
                                False,
                            )
                        )
                    )
                    lane_timings[f"{prefix}LegacyFallback"] = float(
                        bool(acknowledgement.get("legacyFallback", False))
                    )
                    lane_timings[f"{prefix}BatchCount"] = float(
                        acknowledgement.get("batchCount", 0)
                    )
                    lane_timings[f"{prefix}SettleReplays"] = float(
                        acknowledgement.get("sceneSettleReplays", 0)
                    )
                    lane_timings[f"{prefix}PreparedNamSelectorHits"] = float(
                        acknowledgement.get("preparedNamSelectorHits", 0)
                    )
            except Exception as exc:
                failures[stack_id] = exc
        if failures:
            raise _StackSyncError(failures)
        with self._state_lock:
            self._latest_stack_sync_timings = lane_timings
        return synced

    def compile_scene_stacks(
        self,
        stacks: Mapping[str, list[Any]],
        stack_pool: Mapping[str, list[list[Any]]],
    ) -> dict[str, Any]:
        """Prepare immutable scene inputs without changing the audible rack."""
        ordering = {stack_id: {} for stack_id in _STACK_IDS}
        resident = {
            stack_id: build_resident_virtual_stack(
                stacks.get(stack_id, []),
                stack_pool.get(stack_id, []),
                ordering_metadata=ordering[stack_id],
            )
            for stack_id in _STACK_IDS
        }
        sockets = self._sockets()
        for stack_id in _STACK_IDS:
            config = self._config_for_stack(stack_id, sockets[stack_id])
            prepare = getattr(config, "prepare_sync_source", None)
            if callable(prepare):
                prepare(resident[stack_id])
        return {"virtualStacks": resident, "poolOrdering": ordering}

    def prepare_song_pool(
        self,
        *,
        stack_pool: dict[str, list[list[Any]]],
        group: str = "song",
    ) -> dict[str, Any]:
        """Prepare song resources and compile the shared lane layout.

        When a virtual loop is audible, leave its live graph and model
        selections in place until the next guarded activation. Behind bypass
        we can install the graph now and verify all selector directories.
        """

        if not isinstance(stack_pool, dict):
            raise ValueError("stack_pool must be an object")
        pools: dict[str, list[list[Any]]] = {}
        for stack_id in _STACK_IDS:
            lane_pool = stack_pool.get(stack_id, [])
            if not isinstance(lane_pool, list):
                raise ValueError(f"stack_pool.{stack_id} must be an array")
            pools[stack_id] = lane_pool

        started_at = self._monotonic()
        with self._transition_lock:
            with self._state_lock:
                if self._closed:
                    raise RuntimeError("resident audio session is shut down")

            current = self._current_stacks()
            active = {
                stack_id: [
                    deepcopy(dict(pedal))
                    for pedal in current.get(stack_id, [])
                    if isinstance(pedal, Mapping) and bool(pedal.get("enabled", True))
                ]
                for stack_id in _STACK_IDS
            }
            ordered_pools: dict[str, list[list[Any]]] = {}
            seeded_from_current: dict[str, bool] = {}
            for stack_id in _STACK_IDS:
                requested_keys = {
                    _runtime_pedal_identity(pedal, index)
                    for candidate in pools[stack_id]
                    if isinstance(candidate, list)
                    for index, pedal in enumerate(candidate)
                    if isinstance(pedal, Mapping)
                }
                current_seed = [
                    deepcopy(dict(pedal))
                    for index, pedal in enumerate(current.get(stack_id, []))
                    if isinstance(pedal, Mapping)
                    and _runtime_pedal_identity(pedal, index) in requested_keys
                ]
                ordered_pools[stack_id] = [
                    *([current_seed] if current_seed else []),
                    *pools[stack_id],
                ]
                seeded_from_current[stack_id] = bool(current_seed)
            ordering: dict[str, dict[str, Any]] = {
                "primary": {},
                "secondary": {},
            }
            resident = {
                stack_id: build_resident_virtual_stack(
                    active[stack_id],
                    ordered_pools[stack_id],
                    ordering_metadata=ordering[stack_id],
                )
                for stack_id in _STACK_IDS
            }
            for stack_id in _STACK_IDS:
                ordering[stack_id]["seededFromCurrentOrder"] = (
                    seeded_from_current[stack_id]
                )

            phase = self._monotonic()
            mnam_plans = {
                stack_id: _song_mnam_descriptors(pools[stack_id])
                for stack_id in _STACK_IDS
            }
            ir_plans = {stack_id: _song_ir_paths(pools[stack_id]) for stack_id in _STACK_IDS}
            inline_plans = {key: _song_inline_ir_paths(pools[key]) for key in _STACK_IDS} if nam_profile.MODE != "legacy" else {}
            generation_payload = json.dumps(
                {"nam": mnam_plans, "ir": ir_plans, "inline": inline_plans},
                sort_keys=True,
                separators=(",", ":"),
            ).encode("utf-8")
            mnam_generation = "song-" + hashlib.sha256(
                generation_payload
            ).hexdigest()[:20]
            sockets = self._sockets()
            configs = {
                stack_id: self._config_for_stack(stack_id, sockets[stack_id])
                for stack_id in _STACK_IDS
            }
            mnam_preparation: dict[str, dict[str, Any]] = {}
            # Model construction is off the switch path, but preparing both
            # processes concurrently can still starve an audible JACK graph.
            for stack_id in _STACK_IDS:
                try:
                    mnam_preparation[stack_id] = configs[
                        stack_id
                    ].prepare_mnam_models(
                        mnam_generation,
                        deepcopy(mnam_plans[stack_id]),
                    )
                except Exception as exc:
                    mnam_preparation[stack_id] = {
                        "supported": True,
                        "requested": len(mnam_plans[stack_id]),
                        "activeHits": 0,
                        "cacheHits": 0,
                        "loaded": 0,
                        "capacity": 0,
                        "hostSampleRate": 0,
                        "rapidSwitchReady": False,
                        "error": str(exc),
                    }
            mnam_prepare_ms = self._phase_elapsed(phase)

            phase = self._monotonic()
            ir_preparation: dict[str, dict[str, Any]] = {}
            for inline, plans in ((False, ir_plans), (True, inline_plans)):
                for stack_id, paths in plans.items():
                    key = stack_id + "Inline" if inline else stack_id
                    try:
                        ir_preparation[key] = configs[stack_id].prepare_ir_configs(
                            mnam_generation, paths, inline=inline,
                        )
                    except Exception as exc:
                        ir_preparation[key] = {
                            "supported": False, "requested": len(paths),
                            "activeHits": 0, "cacheHits": 0, "loaded": 0, "capacity": 0,
                            "rapidSwitchReady": not paths, "error": str(exc),
                        }
            ir_prepare_ms = self._phase_elapsed(phase)

            phase = self._monotonic()
            with self._state_lock:
                self._latest_stack_sync_timings = {}
                audible = self._virtual_loop_1_enabled or self._virtual_loop_2_enabled
            if audible:
                # Changing even a bypassed module can make Guitarix ramp down
                # the live chain again after the player's switch has finished.
                prepared_stacks = resident
            else:
                prepared_stacks = self._sync_stacks(
                    resident["primary"],
                    resident["secondary"],
                    retain_bypassed_plugins=True,
                    reconcile_runtime_inventory=False,
                )
                self.stage_stacks(**prepared_stacks)
            stack_sync_ms = self._phase_elapsed(phase)

            # A live lane permits reads of its current selector table only.
            phase = self._monotonic()
            for stack_id in _STACK_IDS:
                try:
                    selector_status = configs[
                        stack_id
                    ].prime_prepared_mnam_selectors(allow_directory_changes=not audible)
                    mnam_preparation[stack_id].update(
                        selectorVerificationDeferred=bool(
                            audible and selector_status.get("rapidSwitchReady")
                            and not selector_status.get("selectorFastPathReady")
                        ),
                        preparedSelectorCount=int(
                            selector_status.get("selectorCount", 0)
                        ),
                        preparedSelectorTargetCount=int(
                            selector_status.get("selectorTargetCount", 0)
                        ),
                        selectorFastPathReady=bool(
                            selector_status.get("selectorFastPathReady", False)
                        ),
                    )
                except Exception as exc:
                    mnam_preparation[stack_id].update(
                        selectorFastPathReady=False,
                        selectorError=str(exc),
                    )
            selector_prime_ms = self._phase_elapsed(phase)
            timings = {
                "stackSyncDeferred": float(audible),
                "mnamPrepareMs": mnam_prepare_ms,
                "irPrepareMs": ir_prepare_ms,
                "stackSyncMs": stack_sync_ms,
                "mnamSelectorPrimeMs": selector_prime_ms,
            }
            with self._state_lock:
                timings.update(self._latest_stack_sync_timings)
            timings["totalMs"] = self._phase_elapsed(started_at)

        try:
            self._timing_reporter(
                "audio_session.song_pool_timing",
                group=group,
                poolOrdering=deepcopy(ordering),
                timings=deepcopy(timings),
            )
        except Exception:
            pass
        resources_ready = all(result.get("rapidSwitchReady") for result in (
            *mnam_preparation.values(), *ir_preparation.values()))
        selectors_ready = all(result.get("selectorFastPathReady") for result in mnam_preparation.values())
        return {
            # Missing indexes on a live lane are resolved by the normal scene
            # transaction under mute. A failed selector query is still an error.
            "poolReady": resources_ready and (
                all(result.get("selectorFastPathReady") or result.get("selectorVerificationDeferred")
                    for result in mnam_preparation.values())
            ),
            "rapidSwitchReady": resources_ready,
            "selectorFastPathReady": selectors_ready,
            "mnamPreparation": mnam_preparation,
            "irPreparation": ir_preparation,
            "virtualStacks": prepared_stacks,
            "poolOrdering": ordering,
            "timings": timings,
        }

    def _canonical_virtual_state(
        self,
        route: Mapping[str, Any],
    ) -> tuple[bool, bool]:
        canonical = self._context.firmware_routes.canonicalise(dict(route))
        return (
            not bool(canonical.route_iov & 0x08),
            not bool(canonical.route_iov & 0x02),
        )

    def _full_scene_route(self, route: Mapping[str, Any]) -> dict[str, Any]:
        """Promote editor route fragments to one concrete scene route.

        IOV/state apply modes use firmware sentinel values for fields that must
        remain unchanged.  Those acknowledgements cannot prove the complete
        route required by the resident scene transition, so scene activation
        always resolves and transmits all three canonical route fields.
        """

        full_route = deepcopy(dict(route))
        canonical = self._context.firmware_routes.canonicalise(full_route)
        for key in _ROUTE_APPLY_MODE_KEYS:
            full_route.pop(key, None)
        full_route.update(
            routeIov=int(canonical.route_iov),
            routeSlots=int(canonical.route_slots),
            routeMisc=int(canonical.route_misc),
        )
        return full_route

    def _bypassed_route(self, route: Mapping[str, Any]) -> dict[str, Any]:
        safe = deepcopy(dict(route))
        canonical = self._context.firmware_routes.canonicalise(safe)
        safe["routeIov"] = canonical.route_iov | _VIRTUAL_BYPASS_MASK
        safe["virtualLoop1Enabled"] = False
        safe["virtualLoop2Enabled"] = False
        return safe

    def _muted_route(self, route: Mapping[str, Any]) -> dict[str, Any]:
        """Mute one complete route without moving either virtual relay."""

        safe = deepcopy(dict(route))
        canonical = self._context.firmware_routes.canonicalise(safe)
        safe.update(
            routeIov=int(canonical.route_iov),
            routeSlots=int(canonical.route_slots),
            routeMisc=int(canonical.route_misc) | 0x01,
            globalMute=True,
        )
        return safe

    def _apply_route(
        self,
        route: Mapping[str, Any],
        *,
        group: str,
        source: str,
        force: bool = False,
    ) -> dict[str, Any]:
        return self._context.firmware_routes.apply_structured(
            dict(route),
            group=group,
            source=source,
            skip_if_unchanged=not force,
        )

    def _confirmed_applied_route(self) -> dict[str, Any]:
        route_state = self._context.firmware_routes.status()
        applied = route_state.get("applied")
        if route_state.get("status") != "known" or not isinstance(applied, Mapping):
            raise RuntimeError(
                "firmware route is not confirmed; refusing an inferred "
                "audio-session transition"
            )
        return dict(applied)

    def _route_for_guarded_replacement(self) -> dict[str, Any] | None:
        """Return the persisted target when firmware may hold a live guard.

        A PREPARE acknowledgement can be lost, and Houston can restart while a
        known guard is prepared or while COMMIT's acknowledgement is
        uncertain.  In every such state the firmware is treated as muted.  A
        replacement PREPARE is the only safe way to move it to a new route;
        ordinary ROUTE_SET must remain blocked.
        """

        route_state = self._context.firmware_routes.status()
        if not isinstance(route_state.get("prepared"), Mapping):
            return None
        desired = route_state.get("desired")
        if not isinstance(desired, Mapping):
            raise RuntimeError(
                "guarded firmware route has no recoverable desired target"
            )
        return dict(desired)

    def _replace_guard_with_bypass(
        self,
        route: Mapping[str, Any],
        *,
        group: str,
        source_prefix: str,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        """Replace any pending guard with a bypass target and close it.

        This path is also used for an ordinary guarded deactivation.  PREPARE
        replacement is explicitly supported by firmware, including after an
        acknowledgement was lost, so there is never an unsafe legacy fallback
        once this method has started transmitting.
        """

        target = self._bypassed_route(route)
        canonical = self._context.firmware_routes.canonicalise(target)
        if canonical.route_misc & 0x01:
            raise ValueError(
                "a permanently muted route cannot be released with guarded COMMIT"
            )
        transaction = self._context.firmware_routes.prepare_structured(
            target,
            group=group,
            source=f"{source_prefix} Prepare",
        )
        committed = self._context.firmware_routes.commit_prepared(
            transaction,
            group=group,
            source=f"{source_prefix} Commit",
        )
        return committed, target

    def stage_stack(self, stack_id: str, payload: list[Any]) -> None:
        normalised = str(stack_id or "").strip().lower()
        if normalised not in _STACK_IDS:
            raise ValueError(f"unknown virtual stack: {stack_id}")
        if not isinstance(payload, list):
            raise ValueError("virtual stack payload must be an array")
        with self._state_lock:
            self._staged_stack_payloads[normalised] = deepcopy(payload)

    def stage_stacks(
        self,
        *,
        primary: list[Any],
        secondary: list[Any],
    ) -> None:
        if not isinstance(primary, list) or not isinstance(secondary, list):
            raise ValueError("virtual stack payloads must be arrays")
        snapshot = deepcopy({"primary": primary, "secondary": secondary})
        with self._state_lock:
            self._staged_stack_payloads.update(snapshot)

    def _current_stacks(self) -> dict[str, list[dict[str, Any]]]:
        """Return the authoritative resident stacks without changing them."""

        with self._context.runtime_services_lock:
            configs = {
                stack_id: self._context.runtime_virtual_configs.get(stack_id)
                for stack_id in _STACK_IDS
            }
        with self._state_lock:
            staged = deepcopy(self._staged_stack_payloads)

        current: dict[str, list[dict[str, Any]]] = {}
        for stack_id in _STACK_IDS:
            config = configs.get(stack_id)
            if isinstance(config, VirtualConfig):
                current[stack_id] = config.to_list()
            else:
                current[stack_id] = deepcopy(staged.get(stack_id, []))
        return current

    def _bypass_current_resident_effects(
        self,
    ) -> tuple[dict[str, list[dict[str, Any]]], dict[str, float]]:
        """Bypass pooled effects after an analogue route is already audible.

        The relay transition is deliberately completed first.  Guitarix can
        then commit its internal chain change behind the hardware bypass, so
        clearing a delay/reverb cannot extend the audible preset transition.
        Retained amp stages and loaded model assets remain warm.
        """

        current = self._current_stacks()
        bypassed, resident_count, newly_bypassed_count = (
            bypass_resident_virtual_effects(current)
        )
        timings: dict[str, float] = {
            "residentEffectCount": float(resident_count),
            "residentEffectsNewlyBypassed": float(newly_bypassed_count),
        }
        if resident_count == 0:
            return current, timings

        phase = self._monotonic()
        with self._state_lock:
            self._latest_stack_sync_timings = {}
        synced = self._sync_stacks(
            bypassed["primary"],
            bypassed["secondary"],
            retain_bypassed_plugins=True,
            reassert_bypassed_plugins=True,
            externally_muted=True,
        )
        # Alternate synchronisers and tests are not required to stage their
        # return value; keep the session snapshot authoritative here too.
        self.stage_stacks(
            primary=synced["primary"],
            secondary=synced["secondary"],
        )
        timings["residentEffectBypassMs"] = self._phase_elapsed(phase)
        with self._state_lock:
            timings.update(self._latest_stack_sync_timings)
        return synced, timings

    def update_virtual_loops(
        self,
        *,
        virtual_loop_1_enabled: bool | None = None,
        virtual_loop_2_enabled: bool | None = None,
        group: str = "mixer",
        route_override: Mapping[str, Any] | None = None,
        expected_generation: int | None = None,
    ) -> dict[str, Any]:
        """Update the relay route while retaining the resident active stacks."""

        route = self._confirmed_applied_route()
        if route_override is not None:
            route = self._full_scene_route(route_override)
        route_iov = int(route["routeIov"])
        if virtual_loop_1_enabled is not None:
            route_iov = (
                route_iov & ~0x08
                if bool(virtual_loop_1_enabled)
                else route_iov | 0x08
            )
        if virtual_loop_2_enabled is not None:
            route_iov = (
                route_iov & ~0x02
                if bool(virtual_loop_2_enabled)
                else route_iov | 0x02
            )
        route["routeIov"] = route_iov
        target_v1, target_v2 = self._canonical_virtual_state(route)
        with self._state_lock:
            # Tuner release owns only its temporary capture generation. Check
            # and reserve atomically so a newer preset cannot be overwritten
            # between the RPC's ownership check and this relay transaction.
            if expected_generation is not None and not self._is_current(expected_generation):
                return {**self._status_locked(), "superseded": True}
            generation = self._begin_request("updating-relays")
        started_at = self._monotonic()
        with self._transition_lock:
            if not self._is_current(generation):
                with self._state_lock:
                    return {**self._status_locked(), "superseded": True}
            try:
                with self._state_lock:
                    leaving_analogue_standby = bool(
                        self._analogue_standby and (target_v1 or target_v2)
                    )
                timings: dict[str, float] = {}
                phase = self._monotonic()
                if not self._can_reuse_active_graph():
                    self._activate_clients()
                timings["graphReadyMs"] = self._phase_elapsed(phase)
                if leaving_analogue_standby:
                    # Mixer relay controls can engage a virtual path without
                    # applying a scene. Reassert the quiet resident projection
                    # immediately before that path can become audible, closing
                    # the window for an out-of-band Guitarix on/off change.
                    phase = self._monotonic()
                    _stacks, quiet_timings = (
                        self._bypass_current_resident_effects()
                    )
                    timings.update(quiet_timings)
                    timings["standbyEffectReassertMs"] = self._phase_elapsed(phase)
                    with self._state_lock:
                        if self._is_current(generation):
                            self._standby_effects_quiet = True
                if not self._is_current(generation):
                    return self._superseded_status()
                phase = self._monotonic()
                firmware = self._apply_route(
                    route,
                    group=group,
                    source="Resident Virtual Relay Update",
                )
                self._splits.apply(route)
                timings["relayRouteMs"] = self._phase_elapsed(phase)
                status = self._complete(
                    generation=generation,
                    transition="resident-running",
                    target_v1=target_v1,
                    target_v2=target_v2,
                    started_at=started_at,
                    timings=timings,
                )
                if leaving_analogue_standby:
                    with self._state_lock:
                        if self._is_current(generation):
                            self._analogue_standby = False
                            self._standby_effects_quiet = False
                            status = self._status_locked()
                return {
                    **status,
                    "firmware": firmware,
                    "superseded": False,
                }
            except Exception as exc:
                if "leaving_analogue_standby" in locals() and leaving_analogue_standby:
                    with self._state_lock:
                        self._standby_effects_quiet = False
                rollback_errors = (
                    self._rollback_to_bypassed_active(route)
                    if self._is_current(generation)
                    else []
                )
                detail = str(exc)
                if rollback_errors:
                    detail += "; " + "; ".join(rollback_errors)
                with self._state_lock:
                    self._transition = "failed"
                    self._last_error = detail[:512]
                    self._last_transition_elapsed_ms = round(
                        (self._monotonic() - started_at) * 1000.0,
                        3,
                    )
                raise RuntimeError(detail) from exc

    def _begin_request(self, transition: str) -> int:
        with self._state_lock:
            if self._closed:
                raise RuntimeError("resident audio session is shut down")
            self._requested_generation += 1
            generation = self._requested_generation
            self._transition = transition
            self._last_error = ""
            return generation

    def _superseded_status(self, *, guarded_pending: bool = False) -> dict[str, Any]:
        with self._state_lock:
            self._transition = "superseded"
            if guarded_pending:
                # PREPARE has moved the route but retained both mute layers.
                # Do not advertise output readiness until the queued request
                # replaces that guard and commits its own target.
                self._output_ready = False
            return {**self._status_locked(), "superseded": True}

    def _is_current(self, generation: int) -> bool:
        with self._state_lock:
            return not self._closed and generation == self._requested_generation

    @staticmethod
    def _counter(status: Mapping[str, Any], name: str) -> int:
        try:
            return int(float(status.get(name, 0)))
        except (TypeError, ValueError):
            return 0

    def _wait_for_ready_callbacks(
        self,
        baseline: Mapping[str, Mapping[str, Any]],
    ) -> dict[str, dict[str, Any]]:
        deadline = self._monotonic() + self._ready_timeout
        latest: dict[str, dict[str, Any]] = {}
        while True:
            latest = self._jack_status()
            ready = True
            for stack_id, status in latest.items():
                try:
                    self._validate_client_status(
                        stack_id,
                        status,
                        active=True,
                        require_ready=True,
                    )
                except RuntimeError:
                    ready = False
                    continue
                prior = baseline.get(stack_id, {})
                if (
                    self._counter(status, "ampCallbackCount")
                    <= self._counter(prior, "ampCallbackCount")
                    or self._counter(status, "fxCallbackCount")
                    <= self._counter(prior, "fxCallbackCount")
                ):
                    ready = False
            if ready:
                return latest
            if self._monotonic() >= deadline:
                detail = ", ".join(
                    f"{stack_id}=ready:{bool(status.get('engineReady'))},"
                    f"amp:{self._counter(status, 'ampCallbackCount')},"
                    f"fx:{self._counter(status, 'fxCallbackCount')}"
                    for stack_id, status in latest.items()
                )
                raise RuntimeError(
                    "Guitarix callbacks did not become ready after graph "
                    f"restore: {detail}"
                )
            self._sleep(0.002)

    def _activate_clients(
        self,
    ) -> tuple[dict[str, dict[str, Any]], dict[str, Any]]:
        self._ensure_engines_running()
        with self._state_lock:
            cached = deepcopy(self._client_statuses)
            has_retained_routes = bool(self._retained_routes)
        # A managed process restart may leave cached inactive state while the
        # relay route remains valid. Reuse that status while restoring both
        # resident chains instead of opening another preliminary RPC round trip.
        before = (
            cached
            if has_retained_routes
            and self._client_activity(cached) == "inactive"
            else self._jack_status()
        )
        if self._client_activity(before) == "active" and not self._retained_routes:
            self._snapshot_graph()
        elif not self._retained_routes:
            self._derive_default_graph()

        activated = self._parallel_request("jack_activate")
        for stack_id, status in activated.items():
            self._validate_client_status(stack_id, status, active=True)
        self._record_client_statuses(activated)

        graph = self._restore_graph()
        # A surviving engine may still carry the previous Houston process's blend.
        # Restore the base graph dry before the caller enables its scene's taps.
        self._splits.apply({}, refresh=True)
        # engineReady can become true while ports are disconnected. Take the
        # callback baseline only after exact graph restoration, then require a
        # fresh callback on both amp/fx clients before engaging a relay.
        baseline = self._jack_status()
        ready = self._wait_for_ready_callbacks(baseline)
        with self._state_lock:
            self._output_ready = True
        return ready, graph

    def _rollback_to_bypassed_active(
        self,
        route: Mapping[str, Any] | None,
    ) -> list[str]:
        errors: list[str] = []
        bypass_confirmed = False
        clients_active = False
        try:
            if route is not None:
                self._apply_route(
                    self._bypassed_route(route),
                    group="recovery",
                    source="Resident Audio Failure Bypass",
                )
            else:
                self._context.firmware_routes.update_virtual_loops(
                    virtual_loop_1_enabled=False,
                    virtual_loop_2_enabled=False,
                    group="recovery",
                    source="Resident Audio Failure Bypass",
                    suppress_recovery_on_error=True,
                )
            bypass_confirmed = True
        except Exception as exc:
            errors.append(f"virtual-relay bypass failed: {exc}")
        try:
            self._ensure_engines_running()
            if not self._can_reuse_active_graph():
                self._activate_clients()
            clients_active = True
        except Exception as exc:
            errors.append(f"resident JACK graph restore failed: {exc}")
        with self._state_lock:
            if bypass_confirmed:
                self._virtual_loop_1_enabled = False
                self._virtual_loop_2_enabled = False
                self._analogue_standby = True
                self._standby_effects_quiet = False
            self._output_ready = clients_active
        return errors

    def _complete(
        self,
        *,
        generation: int,
        transition: str,
        target_v1: bool,
        target_v2: bool,
        started_at: float,
        timings: Mapping[str, float],
    ) -> dict[str, Any]:
        completed_at = self._monotonic()
        elapsed_ms = round(
            (completed_at - started_at) * 1000.0,
            3,
        )
        with self._state_lock:
            completed_timings = {
                str(key): round(float(value), 3)
                for key, value in timings.items()
            }
            if self._pending_scene_failure is not None:
                failure = self._pending_scene_failure
                failed_at = failure.get("failedAtMonotonic")
                public_failure = {
                    key: value
                    for key, value in failure.items()
                    if key != "failedAtMonotonic"
                }
                if isinstance(failed_at, (int, float)):
                    recovery_ms = round(
                        max(0.0, completed_at - float(failed_at)) * 1000.0,
                        3,
                    )
                    completed_timings["recoveryFromFailureMs"] = recovery_ms
                    self._last_scene_failure = {
                        **public_failure,
                        "recoveredByGeneration": generation,
                        "recoveryElapsedMs": recovery_ms,
                    }
                completed_timings["recoveredFailureGeneration"] = float(
                    failure.get("generation", 0)
                )
                self._pending_scene_failure = None
            self._virtual_loop_1_enabled = target_v1
            self._virtual_loop_2_enabled = target_v2
            self._output_ready = True
            self._applied_generation = generation
            self._transition = transition
            self._last_transition_elapsed_ms = elapsed_ms
            self._latest_timings = {**completed_timings, "totalMs": elapsed_ms}
            self._last_error = ""
            return self._status_locked()

    def _phase_elapsed(self, started_at: float) -> float:
        return (self._monotonic() - started_at) * 1000.0

    def activate(
        self,
        route: Mapping[str, Any],
        *,
        primary: list[Any],
        secondary: list[Any],
        stack_pool: Mapping[str, list[list[Any]]] | None = None,
        prepare_output: Callable[..., Any] | None = None,
        reassert_resident_state: bool = True,
        resident_stacks_prepared: bool = False,
        resident_pool_ordering: Mapping[str, Any] | None = None,
        group: str = "preset",
    ) -> dict[str, Any]:
        """Apply one scene while both resident JACK chains remain active."""

        if not isinstance(route, Mapping):
            raise ValueError("route must be an object")
        if not isinstance(primary, list) or not isinstance(secondary, list):
            raise ValueError("primary and secondary virtual stacks must be arrays")

        target_route = self._full_scene_route(route)
        splits = split_inputs(target_route.pop("virtualSplits", None))
        target_canonical = self._context.firmware_routes.canonicalise(target_route)
        intentionally_muted = bool(target_canonical.route_misc & 0x01)
        target_v1, target_v2 = self._canonical_virtual_state(target_route)
        virtual_active = target_v1 or target_v2
        runtime_primary: list[Any] = []
        runtime_secondary: list[Any] = []
        pool_ordering: dict[str, dict[str, Any]] = {}
        if virtual_active:
            if resident_stacks_prepared:
                if stack_pool is None:
                    raise ValueError("prepared resident stacks require a resident pool")
                # PreparedSongSceneBank owns and isolates this selected-scene
                # snapshot. The board synchronizer copies its inputs once;
                # rebuilding the whole song pool here is redundant.
                runtime_primary = primary
                runtime_secondary = secondary
                pool_ordering = dict(resident_pool_ordering or {})
            elif stack_pool is None:
                runtime_primary = deepcopy(primary)
                runtime_secondary = deepcopy(secondary)
            else:
                pool_ordering = {"primary": {}, "secondary": {}}
                runtime_primary = build_resident_virtual_stack(
                    primary,
                    stack_pool.get("primary", []),
                    ordering_metadata=pool_ordering["primary"],
                )
                runtime_secondary = build_resident_virtual_stack(
                    secondary,
                    stack_pool.get("secondary", []),
                    ordering_metadata=pool_ordering["secondary"],
                )
        generation = self._begin_request("activating-scene")
        context_root = getattr(self._context, "root", None)
        boot_guard_held = (
            boot_audio_guard_active(context_root)
            if context_root is not None
            else False
        )
        started_at = self._monotonic()
        guarded_attempted = False
        guarded_transition: dict[str, Any] | None = None
        route_prepare_future: Future[Any] | None = None
        route_guard_strategy = "firmware-attenuator-ramp"
        route_unchanged = False
        timings: dict[str, float] = {}
        phase = started_at
        failure_phase = "guard-discovery"

        with self._transition_lock, ExitStack() as route_lease:
            if not self._is_current(generation):
                return self._superseded_status()
            try:
                # A prior superseded/failed PREPARE may already own the
                # firmware guard. Treat this request as guarded immediately so
                # an incompatible operation can only fail muted; an audible
                # target below will safely replace it with a new PREPARE.
                guarded_attempted = (
                    self._route_for_guarded_replacement() is not None
                )
                # Snapshot only after serialization. A preceding, superseded
                # request may still have changed the hidden resident stack
                # while this request was waiting for the transition lock.
                current_stacks = self._current_stacks() if not virtual_active else {}
                # Identical hardware routing does not imply an unchanged DSP.
                # Keep both lanes and output controls behind the firmware guard
                # until the complete virtual scene has acknowledged its commit.
                retain_route = getattr(self._context.firmware_routes, "retain_applied_route", None)
                if (
                    not virtual_active
                    and not boot_guard_held
                    and not guarded_attempted
                    and not self._pending_gains
                    and self._can_reuse_active_graph()
                    and callable(retain_route)
                ):
                    route_unchanged = route_lease.enter_context(retain_route(target_route))
                timings["routeUnchanged"] = float(route_unchanged)
                failure_phase = "route-capability"
                phase = self._monotonic()
                supports_prepared = getattr(
                    self._context.firmware_routes,
                    "supports_prepared_route",
                    None,
                )
                guarded_supported = (
                    bool(supports_prepared())
                    if not route_unchanged and not intentionally_muted and callable(supports_prepared)
                    else False
                )
                timings["routeCapabilityMs"] = self._phase_elapsed(phase)
                timings["guardedRouteSupported"] = 1.0 if guarded_supported else 0.0
                timings["intentionalGlobalMute"] = 1.0 if intentionally_muted else 0.0
                if not self._is_current(generation):
                    return self._superseded_status(
                        guarded_pending=guarded_attempted,
                    )

                failure_phase = "route-prepare"
                phase = self._monotonic()
                if route_unchanged:
                    route_guard_strategy = "guitarix-ramp-route-unchanged"
                elif intentionally_muted:
                    if guarded_attempted:
                        # ACP PREPARE requires an unmuted *eventual* target, but
                        # its protected state is physically muted. Replace the
                        # stale guard with the desired topology after clearing
                        # only that eventual GLOBAL_MUTE bit, then deliberately
                        # retain the new guard. A later audible activation or
                        # deactivation can safely replace/commit it; a crash
                        # cannot expose this intentionally muted scene.
                        prepared_muted_target = deepcopy(dict(target_route))
                        prepared_muted_target.update(
                            routeIov=int(target_canonical.route_iov),
                            routeSlots=int(target_canonical.route_slots),
                            routeMisc=int(target_canonical.route_misc) & ~0x01,
                            globalMute=False,
                        )
                        guarded_transition = self._context.firmware_routes.prepare_structured(
                            prepared_muted_target,
                            group=group,
                            source="Resident Muted Scene Route Prepare",
                        )
                        firmware = guarded_transition
                        timings["routePrepareMs"] = self._phase_elapsed(phase)
                        route_guard_strategy = (
                            "firmware-intentional-global-mute-guarded-replacement"
                        )
                    else:
                        firmware = self._apply_route(
                            target_route,
                            group=group,
                            source="Resident Scene Intentionally Muted Route",
                        )
                        timings["mutedRouteMs"] = self._phase_elapsed(phase)
                        route_guard_strategy = "firmware-intentional-global-mute"
                elif guarded_supported:
                    # From this point onward PREPARE may have reached firmware,
                    # even if Houston receives an error. Never issue a legacy
                    # route as fallback: leaving both mute layers engaged is
                    # the only safe uncertain outcome.
                    if virtual_active:
                        # A full collection can hold the GIL across a firmware
                        # round trip. Resume after codec and firmware cleanup,
                        # including failed and superseded requests.
                        route_lease.enter_context(_defer_cyclic_collection())
                    wait_for_attenuation = None
                    if self._output_card and self._can_reuse_active_graph() and (
                        self._pending_gains or virtual_active or self._virtual_loop_1_enabled
                        or self._virtual_loop_2_enabled
                    ):
                        wait_for_attenuation = route_lease.enter_context(
                            attenuate_outputs(self._output_card, self._pending_gains)
                        )
                    guarded_attempted = True
                    def prepare_guard() -> tuple[dict[str, Any], float]:
                        prepare_started = self._monotonic()
                        if wait_for_attenuation is not None:
                            wait_for_attenuation()
                        prepared = self._context.firmware_routes.prepare_structured(
                            target_route,
                            group=group,
                            source="Resident Scene Route Prepare",
                        )
                        prepare_ms = self._phase_elapsed(prepare_started)
                        if (resident_stacks_prepared and self._can_reuse_active_graph()
                                and self._is_current(generation)):
                            # Both lane planners wait on this future before their
                            # first live write. Apply the target inputs under the
                            # firmware guard before either engine publishes a rack.
                            split_started = self._monotonic()
                            self._splits.apply(target_route, splits, guarded=True)
                            timings["splitRoutingMs"] = self._phase_elapsed(split_started)
                        return prepared, prepare_ms

                    if virtual_active and resident_stacks_prepared:
                        # The existing four-worker pool has room for UART
                        # preparation and both lane planners. Planning changes
                        # only private Python state; the per-batch board gate
                        # waits for this acknowledged guard before engine writes.
                        route_prepare_future = self._executor.submit(
                            copy_context().run, prepare_guard,
                        )
                        timings["routePrepareOverlapped"] = 1.0
                    else:
                        guarded_transition, timings["routePrepareMs"] = prepare_guard()
                        firmware = guarded_transition
                    route_guard_strategy = "firmware-guarded-prepare-commit"
                else:
                    # Legacy firmware retains the original two-full-route
                    # sequence: first apply the target under global mute, then
                    # force the same target again to release its ramp window.
                    firmware = self._apply_route(
                        self._muted_route(target_route),
                        group=group,
                        source="Resident Scene Muted Route",
                    )
                    timings["mutedRouteMs"] = self._phase_elapsed(phase)
                if not self._is_current(generation):
                    if route_prepare_future is not None:
                        guarded_transition, timings["routePrepareMs"] = route_prepare_future.result()
                    return self._superseded_status(
                        guarded_pending=guarded_attempted,
                    )
                if virtual_active:
                    with self._state_lock:
                        self._latest_stack_sync_timings = {}
                    failure_phase = "stack-sync"
                    phase = self._monotonic()
                    stack_sync_started = phase
                    if stack_pool is not None:
                        timings["residentStateReasserted"] = (
                            1.0 if reassert_resident_state else 0.0
                        )

                    def sync_runtime_stacks() -> dict[str, list[dict[str, Any]]]:
                        if stack_pool is not None:
                            return self._sync_stacks(
                                runtime_primary,
                                runtime_secondary,
                                retain_bypassed_plugins=True,
                                reassert_bypassed_plugins=reassert_resident_state,
                                externally_muted=not route_unchanged or intentionally_muted,
                                **({"before_scene_commit": route_prepare_future.result}
                                   if route_prepare_future is not None else {}),
                            )
                        return self._sync_stacks(
                            runtime_primary,
                            runtime_secondary,
                            externally_muted=not route_unchanged or intentionally_muted,
                            **({"before_scene_commit": route_prepare_future.result}
                               if route_prepare_future is not None else {}),
                        )

                    try:
                        stacks = sync_runtime_stacks()
                        timings["stackSyncAttempts"] = 1.0
                    except Exception as first_sync_exc:
                        timings["stackSyncFirstAttemptMs"] = self._phase_elapsed(phase)
                        if not (
                            guarded_attempted
                            and self._is_current(generation)
                            and _is_retryable_scene_commit_failure(first_sync_exc)
                        ):
                            raise
                        # -32001 means Guitarix could not prove its RT scene
                        # barrier.  Its failed transaction marks the lane dirty,
                        # so one exact replay performs the authoritative cleanup
                        # while the original firmware PREPARE still owns both
                        # mute layers.  Never loop and never replace/commit the
                        # guard until both lanes acknowledge this replay.
                        timings["stackSyncTransientFailures"] = 1.0
                        timings["stackSyncRetryErrorCode"] = float(
                            _GUITARIX_SCENE_COMMIT_FAILED
                        )
                        timings["stackSyncAttempts"] = 2.0
                        retry_started = self._monotonic()
                        phase = retry_started
                        failure_phase = "stack-sync-retry"
                        try:
                            stacks = sync_runtime_stacks()
                        finally:
                            timings["stackSyncRetryMs"] = self._phase_elapsed(
                                retry_started
                            )
                    # Keep staging authoritative even when a test or alternate
                    # synchronizer supplies the resulting payload.
                    self.stage_stacks(
                        primary=stacks["primary"],
                        secondary=stacks["secondary"],
                    )
                    timings["stackSyncMs"] = self._phase_elapsed(
                        stack_sync_started
                    )
                    with self._state_lock:
                        timings.update(self._latest_stack_sync_timings)
                else:
                    # Keep the resident structure intact until the analogue
                    # route is audible. Its non-amp effects are bypassed after
                    # the relay commit below, without unloading pooled plugins
                    # or extending the audible transition.
                    stacks = current_stacks
                    timings["stackPreserved"] = 1.0
                if route_prepare_future is not None:
                    guarded_transition, timings["routePrepareMs"] = route_prepare_future.result()
                    firmware = guarded_transition
                if not self._is_current(generation):
                    return self._superseded_status(
                        guarded_pending=guarded_attempted,
                    )

                if prepare_output is not None:
                    failure_phase = "output-prepare"
                    phase = self._monotonic()
                    prepare_output(externally_muted=not route_unchanged or intentionally_muted)
                    timings["outputPrepareMs"] = self._phase_elapsed(phase)
                    if not self._is_current(generation):
                        return self._superseded_status(
                            guarded_pending=guarded_attempted,
                        )

                failure_phase = "graph-ready"
                phase = self._monotonic()
                if self._can_reuse_active_graph():
                    timings["residentGraphReused"] = 1.0
                else:
                    _statuses, graph = self._activate_clients()
                    timings["residentGraphReused"] = 0.0
                    if isinstance(graph.get("elapsedMs"), (int, float)):
                        timings["graphMs"] = float(graph["elapsedMs"])
                timings["graphReadyMs"] = self._phase_elapsed(phase)
                if not self._is_current(generation):
                    return self._superseded_status(
                        guarded_pending=guarded_attempted,
                    )

                failure_phase = "virtual-splits"
                self._splits.apply(target_route, splits, guarded=guarded_transition is not None)
                failure_phase = "route-commit"
                phase = self._monotonic()
                with self._state_lock:
                    if not self._is_current(generation):
                        return self._superseded_status(
                            guarded_pending=guarded_attempted,
                        )
                    if route_unchanged:
                        firmware = self._apply_route(
                            target_route,
                            group=group,
                            source="Resident Scene Retained Route",
                        )
                        timings["retainedRouteMs"] = self._phase_elapsed(phase)
                    elif intentionally_muted:
                        if guarded_transition is not None:
                            firmware = guarded_transition
                            timings["routeGuardRetained"] = 1.0
                        timings["routeRetainedMuted"] = 1.0
                    elif guarded_attempted:
                        if guarded_transition is None:
                            raise RuntimeError("Guarded firmware route has no commit transaction.")
                        firmware = self._context.firmware_routes.commit_prepared(
                            guarded_transition,
                            group=group,
                            source="Resident Scene Route Commit",
                        )
                        timings["routeCommitMs"] = self._phase_elapsed(phase)
                        # A codec error after COMMIT must not be reported as
                        # a pending, fail-muted firmware guard.
                        failure_phase = "codec-output-restore"
                        guarded_attempted = False
                        route_lease.close()
                    else:
                        firmware = self._apply_route(
                            target_route,
                            group=group,
                            source="Resident Scene Unmute Route",
                            # The first, muted route has the same topology.
                            # Force the final route so it always releases the
                            # legacy firmware ramp window.
                            force=True,
                        )
                        timings["unmuteRouteMs"] = self._phase_elapsed(phase)
                    self._analogue_standby = not virtual_active
                    self._standby_effects_quiet = False
                    status = self._complete(
                        generation=generation,
                        transition="resident-running",
                        target_v1=target_v1,
                        target_v2=target_v2,
                        started_at=started_at,
                        timings=timings,
                    )
                if not virtual_active and self._is_current(generation):
                    try:
                        stacks, cleanup_timings = (
                            self._bypass_current_resident_effects()
                        )
                    except Exception as cleanup_exc:
                        cleanup_timings = {
                            "postRouteEffectBypassFailed": 1.0,
                        }
                        cleanup_error = (
                            "analogue route is active, but resident effect "
                            f"bypass failed: {cleanup_exc}"
                        )
                    else:
                        cleanup_error = ""
                    with self._state_lock:
                        if self._is_current(generation):
                            self._latest_timings.update(
                                {
                                    str(key): round(float(value), 3)
                                    for key, value in cleanup_timings.items()
                                }
                            )
                            if cleanup_error:
                                self._last_error = cleanup_error[:512]
                            self._standby_effects_quiet = not bool(cleanup_error)
                            status = self._status_locked()
                try:
                    self._timing_reporter(
                        "audio_session.scene_timing",
                        group=group,
                        generation=generation,
                        guardStrategy=(
                            route_guard_strategy
                            if virtual_active
                            else f"{route_guard_strategy}+resident-effects-bypassed"
                        ),
                        virtualLoop1Enabled=target_v1,
                        virtualLoop2Enabled=target_v2,
                        timings=status.get("latestTimings", {}),
                    )
                except Exception:
                    # Diagnostics must never turn a completed audio transition
                    # into an RPC failure.
                    pass
                return {
                    **status,
                    "firmware": firmware,
                    "virtualStacks": stacks,
                    "poolOrdering": deepcopy(pool_ordering),
                    "superseded": not self._is_current(generation),
                }
            except Exception as exc:
                if route_prepare_future is not None:
                    # Even a planning failure must join an in-flight PREPARE
                    # before the transition lock is released. Otherwise its
                    # late guard could mute a later successfully committed scene.
                    try:
                        guarded_transition, timings["routePrepareMs"] = route_prepare_future.result()
                    except Exception as prepare_exc:
                        exc = prepare_exc
                        failure_phase = "route-prepare"
                rollback_errors = (
                    self._rollback_to_bypassed_active(target_route)
                    if (
                        self._is_current(generation)
                        and not guarded_attempted
                        and not boot_guard_held
                    )
                    else []
                )
                detail = str(exc)
                if guarded_attempted:
                    detail += "; guarded firmware route left protected and muted"
                elif boot_guard_held:
                    detail += "; boot audio guard retained"
                if rollback_errors:
                    detail += "; " + "; ".join(rollback_errors)
                failed_at = self._monotonic()
                failure_elapsed_ms = round(
                    max(0.0, failed_at - started_at) * 1000.0,
                    3,
                )
                timings["failurePhaseElapsedMs"] = round(
                    max(0.0, failed_at - phase) * 1000.0,
                    3,
                )
                timings["totalMs"] = failure_elapsed_ms
                retryable_commit_failure = _is_retryable_scene_commit_failure(exc)
                failure_record = {
                    "generation": generation,
                    "phase": failure_phase,
                    "elapsedMs": failure_elapsed_ms,
                    "guardProtected": bool(guarded_attempted or boot_guard_held),
                    "guitarixErrorCode": (
                        _GUITARIX_SCENE_COMMIT_FAILED
                        if retryable_commit_failure
                        else None
                    ),
                    "error": detail[:512],
                }
                with self._state_lock:
                    self._transition = "failed"
                    if guarded_attempted or boot_guard_held:
                        self._output_ready = False
                    self._last_error = detail[:512]
                    self._last_transition_elapsed_ms = failure_elapsed_ms
                    self._latest_timings = dict(timings)
                    self._last_scene_failure = deepcopy(failure_record)
                    self._pending_scene_failure = {
                        **failure_record,
                        "failedAtMonotonic": failed_at,
                    }
                try:
                    self._timing_reporter(
                        "audio_session.scene_failure_timing",
                        group=group,
                        generation=generation,
                        failure=deepcopy(failure_record),
                        timings=deepcopy(timings),
                    )
                except Exception:
                    pass
                raise RuntimeError(detail) from exc

    def deactivate(self, *, group: str = "preset") -> dict[str, Any]:
        """Bypass both virtual relays while keeping both JACK chains active."""

        generation = self._begin_request("deactivating")
        started_at = self._monotonic()
        guarded_attempted = False
        with self._transition_lock:
            if not self._is_current(generation):
                with self._state_lock:
                    return {**self._status_locked(), "superseded": True}
            try:
                timings: dict[str, float] = {}
                phase = self._monotonic()
                pending_route = self._route_for_guarded_replacement()
                # Persisted guard metadata means an earlier PREPARE may have
                # succeeded even when Houston never received its ACK. From
                # here on, recovery may only use another PREPARE/COMMIT pair.
                guarded_attempted = pending_route is not None
                base_route = pending_route or self._confirmed_applied_route()
                bypass_route = self._bypassed_route(base_route)
                canonical = self._context.firmware_routes.canonicalise(bypass_route)
                supports_prepared = getattr(
                    self._context.firmware_routes,
                    "supports_prepared_route",
                    None,
                )
                guarded_supported = (
                    not bool(canonical.route_misc & 0x01)
                    and callable(supports_prepared)
                    and bool(supports_prepared())
                )
                timings["guardedRouteSupported"] = 1.0 if guarded_supported else 0.0
                timings["replacingPendingGuard"] = 1.0 if pending_route is not None else 0.0
                if pending_route is not None and not guarded_supported:
                    raise RuntimeError(
                        "guarded firmware route is pending and cannot be safely replaced"
                    )
                if guarded_supported:
                    # Set this before PREPARE: a timeout can mean firmware did
                    # accept it, and no unguarded rollback is then permissible.
                    guarded_attempted = True
                    firmware, _target = self._replace_guard_with_bypass(
                        base_route,
                        group=group,
                        source_prefix="Resident Relay Bypass",
                    )
                    timings["guardedBypassMs"] = self._phase_elapsed(phase)
                else:
                    firmware = self._apply_route(
                        bypass_route,
                        group=group,
                        source="Resident Relay Bypass",
                    )
                timings["routeMs"] = self._phase_elapsed(phase)
                phase = self._monotonic()
                if not self._can_reuse_active_graph():
                    self._activate_clients()
                timings["graphReadyMs"] = self._phase_elapsed(phase)
                self._splits.apply(bypass_route, {})
                with self._state_lock:
                    self._analogue_standby = True
                    self._standby_effects_quiet = False
                status = self._complete(
                    generation=generation,
                    transition="resident-running",
                    target_v1=False,
                    target_v2=False,
                    started_at=started_at,
                    timings=timings,
                )
                stacks = self._current_stacks()
                if self._is_current(generation):
                    try:
                        stacks, cleanup_timings = (
                            self._bypass_current_resident_effects()
                        )
                    except Exception as cleanup_exc:
                        cleanup_timings = {
                            "postRouteEffectBypassFailed": 1.0,
                        }
                        cleanup_error = (
                            "virtual relays are bypassed, but resident effect "
                            f"bypass failed: {cleanup_exc}"
                        )
                    else:
                        cleanup_error = ""
                    with self._state_lock:
                        if self._is_current(generation):
                            self._latest_timings.update(
                                {
                                    str(key): round(float(value), 3)
                                    for key, value in cleanup_timings.items()
                                }
                            )
                            if cleanup_error:
                                self._last_error = cleanup_error[:512]
                            self._standby_effects_quiet = not bool(cleanup_error)
                            status = self._status_locked()
                return {
                    **status,
                    "firmware": firmware,
                    "virtualStacks": stacks,
                    "superseded": not self._is_current(generation),
                }
            except Exception as exc:
                rollback_errors = (
                    self._rollback_to_bypassed_active(None)
                    if self._is_current(generation) and not guarded_attempted
                    else []
                )
                detail = str(exc)
                if guarded_attempted:
                    detail += "; guarded firmware route left protected and muted"
                if rollback_errors:
                    detail += "; " + "; ".join(rollback_errors)
                with self._state_lock:
                    self._transition = "failed"
                    if guarded_attempted:
                        self._output_ready = False
                    self._last_error = detail[:512]
                raise RuntimeError(detail) from exc

    def reconcile_applied_route(
        self,
        *,
        refresh_graph_client: bool = False,
        expected_generation: int | None = None,
    ) -> dict[str, Any]:
        """Restore both active JACK chains after startup or process recovery."""

        transition = "reconciling-running"
        if expected_generation is None:
            generation = self._begin_request(transition)
        else:
            generation = int(expected_generation)
            with self._state_lock:
                if not self._is_current(generation):
                    return {**self._status_locked(), "superseded": True}
                self._transition = transition
                self._last_error = ""
        started_at = self._monotonic()
        with self._transition_lock:
            if not self._is_current(generation):
                with self._state_lock:
                    return {**self._status_locked(), "superseded": True}
            try:
                timings: dict[str, float] = {}
                context_root = getattr(self._context, "root", None)
                boot_guard = (
                    load_boot_audio_guard(context_root)
                    if context_root is not None
                    else None
                )
                pending_route = self._route_for_guarded_replacement()
                if boot_guard is not None:
                    # audio_stack has already applied and verified this exact
                    # topology with GLOBAL_MUTE set. Reconcile only the JACK
                    # clients here; even stale prepared-route metadata from a
                    # previous process must not create an audible bypass.
                    applied = dict(boot_guard["applied"])
                    timings["bootAudioGuardHeld"] = 1.0
                elif pending_route is not None:
                    phase = self._monotonic()
                    supports_prepared = getattr(
                        self._context.firmware_routes,
                        "supports_prepared_route",
                        None,
                    )
                    if not callable(supports_prepared) or not supports_prepared():
                        raise RuntimeError(
                            "guarded firmware route recovery is unavailable; "
                            "firmware remains protected and muted"
                        )
                    _firmware, applied = self._replace_guard_with_bypass(
                        pending_route,
                        group="recovery",
                        source_prefix="Resident Startup Guard Recovery",
                    )
                    timings["guardedRecoveryMs"] = self._phase_elapsed(phase)
                else:
                    applied = self._confirmed_applied_route()
                target_v1, target_v2 = self._canonical_virtual_state(applied)
                if refresh_graph_client:
                    self.reset_graph_client(clear_retained_graph=True)
                phase = self._monotonic()
                self._ensure_engines_running()
                if not self._can_reuse_active_graph():
                    self._activate_clients()
                self._splits.apply(applied)
                timings["reconcileMs"] = self._phase_elapsed(phase)
                if not self._is_current(generation):
                    with self._state_lock:
                        self._transition = "superseded"
                        return {
                            **self._status_locked(),
                            "superseded": True,
                        }
                return self._complete(
                    generation=generation,
                    transition="resident-running",
                    target_v1=target_v1,
                    target_v2=target_v2,
                    started_at=started_at,
                    timings=timings,
                )
            except Exception as exc:
                with self._state_lock:
                    self._transition = "failed"
                    self._last_error = str(exc)[:512]
                    self._last_transition_elapsed_ms = round(
                        (self._monotonic() - started_at) * 1000.0,
                        3,
                    )
                raise

    def clear_stacks_for_launchpad(self) -> None:
        """Remove both live Guitarix scenes before handing audio to Launchpad."""

        with self._transition_lock:
            synced = self._sync_stacks(
                [],
                [],
                reconcile_runtime_inventory=True,
                externally_muted=True,
            )
            self.stage_stacks(primary=synced["primary"], secondary=synced["secondary"])

    def shutdown_service(self) -> None:
        with self._state_lock:
            self._closed = True
            self._requested_generation += 1
            self._transition = "shutdown"
        # A request that has successfully PREPAREd must close its guard before
        # sockets/workers disappear. Marking the session closed supersedes the
        # request; taking this lock then waits for its guarded COMMIT (or a
        # fail-muted uncertain result) to finish deterministically.
        with self._transition_lock:
            self.reset_graph_client()
            self._executor.shutdown(wait=False, cancel_futures=True)


def runtime_virtual_config_for_stack(context: Any, stack_id: str, sock: Any) -> VirtualConfig:
    """Attach a resident stack without blocking the shared service registry."""
    with context.runtime_services_lock:
        config = context.runtime_virtual_configs.get(stack_id)
    if config is None:
        # Build an offline candidate: construction must not do Guitarix I/O
        # under the registry lock. Concurrent callers share the winner.
        candidate = VirtualConfig(
            name=f"Runtime {stack_id.title()} Virtual Stack",
            stack_id=stack_id,
            runtime_enabled=False,
        )
        with context.runtime_services_lock:
            config = context.runtime_virtual_configs.setdefault(stack_id, candidate)
    # A scene sync may own this lock for its entire DSP transaction. Keep that
    # wait outside runtime_services_lock so health, saves and control events
    # can still access the backend while it completes.
    with config._runtime_lock:
        config.runtime_enabled = True
        config._sock = sock
        if hasattr(config, "_board"):
            config._board._runtime_enabled = True
            config._board._sock = sock
    return config


def resident_audio_session(context: Any) -> ResidentAudioSession:
    """Return the BackendContext-owned resident audio coordinator."""

    service_key = "resident-audio-session"
    with context.runtime_services_lock:
        existing = context.runtime_services.get(service_key)
        if isinstance(existing, ResidentAudioSession):
            context.audio_session = existing
            return existing
        session = ResidentAudioSession(context)
        context.runtime_services[service_key] = session
        context.audio_session = session
        return session


def start_resident_audio_session(context: Any) -> ResidentAudioSession:
    """Start resident engine ownership and reconcile the restored relay route."""

    session = resident_audio_session(context)
    session.reconcile_applied_route()
    return session
