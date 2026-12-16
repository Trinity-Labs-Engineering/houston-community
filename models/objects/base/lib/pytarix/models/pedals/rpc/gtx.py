'''models/pedals/rpc/gtx.py - Guitarix RPC bootstrap helpers'''
from __future__ import annotations
from contextlib import contextmanager
from copy import deepcopy
from os import environ
from socket import error
from subprocess import Popen
from threading import Event, RLock, local
from time import monotonic, sleep
from typing import Any
from .rpc import (
    PORT,
    RpcNotification,
    RpcProtocolError,
    RpcRemoteError,
    RpcSocket,
    RpcTransportError,
    debug_log,
)

SHOW_GTX_UI = environ.get("PYTARIX_SHOW_GUITARIX_UI", "1") != "0"           # Derived boolean, controls whether GTX runs headless or not
AUTO_START_GUITARIX = environ.get("PYTARIX_AUTOSTART_GUITARIX", "0") == "1" # Derived boolean, controls whether GTX runs or not
MNAM_PREPARE_TIMEOUT_SECONDS = min(
    30.0,
    max(1.0, float(environ.get("PYTARIX_MNAM_PREPARE_TIMEOUT_SECONDS", "15.0"))),
)

def _guitarix_command_for_port(port: int) -> list[str]:
    '''Builds the launch command for a target Guitarix RPC port'''
    run_cmd = ["guitarix", "-p", str(int(port))]
    if not SHOW_GTX_UI:
        run_cmd.insert(1, "-N")
    return run_cmd

class NullRpcSocket:
    '''Unavailable socket sentinel that never reports a control as applied.'''

    @staticmethod
    def _unavailable() -> None:
        raise ConnectionError("Guitarix RPC is unavailable")

    def call(self, method: str, params: list[Any] | None = None) -> None:
        '''Execute the call operation'''
        self._unavailable()

    def notify(self, method: str, params: list[Any] | None = None) -> None:
        '''Executes the notify operation for the no-op'''
        self._unavailable()

    def receive(self) -> None:
        '''Executes the receive operation for the no-op'''
        self._unavailable()

    def request(
        self,
        method: str,
        params: list[Any] | None = None,
        *,
        timeout_seconds: float | None = None,
    ) -> None:
        '''Execute a no-op request/response transaction.'''
        self._unavailable()

def _close_socket(sock: Any) -> None:
    '''Closes an RPC socket'''
    try:
        raw_socket = getattr(sock, "s", None)
        if raw_socket is not None:
            raw_socket.close()
    except Exception:
        return

def _is_live_socket(sock: Any) -> bool:
    '''Returns True when the provided object is a usable Guitarix RPC socket'''
    return (
        sock is not None
        and not isinstance(sock, NullRpcSocket)
        and hasattr(sock, "call")
        and hasattr(sock, "notify")
        and hasattr(sock, "receive")
    )

class Guitarix:
    '''Class for communicating with GTX'''
    def __init__(self, start_if_missing: bool = AUTO_START_GUITARIX, port: int = PORT):
        '''Initialises this instance with the provided configuration'''
        self.current_params = {}
        self.port = int(port)
        self.sock = self._connect(start_if_missing=start_if_missing, port=self.port)

    @staticmethod
    def _open_socket(port: int) -> RpcSocket | None:
        '''Opens the socket for comms'''
        try:
            return RpcSocket(address=("localhost", int(port)))
        except Exception as exc:
            if isinstance(exc, error) and getattr(exc, "errno", None) not in (None, 1, 111):
                raise
            return None

    def _connect(self, start_if_missing: bool = AUTO_START_GUITARIX, port: int = PORT) -> RpcSocket | NullRpcSocket:
        '''Connects to Guitarix'''
        sock = self._open_socket(port)
        if sock is not None:
            return sock

        if not start_if_missing:
            debug_log("GTX DEBUG: Guitarix socket unavailable; using NullRpcSocket")
            return NullRpcSocket()

        run_cmd = _guitarix_command_for_port(port)
        try:
            Popen(run_cmd)
        except OSError as exc:
            debug_log(f"GTX DEBUG: Could not start Guitarix: {exc}")
            return NullRpcSocket()
        for _ in range(10):
            sleep(1)
            sock = self._open_socket(port)
            if sock is not None:
                return sock

        # TODO - If this happens in production, we need to crash and restart with guitarix available
        debug_log("GTX DEBUG: Could not connect to Guitarix after startup; using NullRpcSocket")
        return NullRpcSocket()

def open_connection(start_if_missing: bool = AUTO_START_GUITARIX, port: int = PORT):
    '''Returns a working socket when available, else a no-op socket'''
    sock = Guitarix(start_if_missing=start_if_missing, port=port).sock
    if isinstance(sock, NullRpcSocket):
        return sock

    # This cache belongs to the socket generation.  It is used to reject a
    # scene containing unknown controls before any legacy, non-atomic writes
    # can reach Guitarix.  ``None`` deliberately means that the handshake was
    # unavailable or malformed; an empty frozenset is a valid (known-empty)
    # catalogue.
    sock.parameter_ids = None
    sock.parameter_enums = {}
    result = sock.request("parameterlist", [])
    if result is None:
        return sock

    try:
        raw = result.result
        if not isinstance(raw, (list, tuple)) or len(raw) % 2:
            raise ValueError("parameterlist must contain type/descriptor pairs")
        parameter_ids: set[str] = set()
        parameter_enums: dict[str, list] = {}
        for tp, data in zip(raw[::2], raw[1::2]):
            if not isinstance(data, dict):
                raise ValueError("parameter descriptor must be an object")
            descriptor = data
            if tp == "Enum":
                data = data["IntParameter"]
            elif tp == "FloatEnum":
                data = data["FloatParameter"]
            data = data["Parameter"]
            pid = data["id"]
            if not isinstance(pid, str) or not pid:
                raise ValueError("parameter id must be a non-empty string")
            # Keep non-preset and UI controls too: scene topology writes use
            # them and therefore need exactly the same contract validation.
            parameter_ids.add(pid)
            names = descriptor.get("value_names")
            if isinstance(names, list):
                parameter_enums[pid] = names if names and isinstance(names[0], list) else list(zip(names[::2], names[1::2]))
        sock.parameter_ids = frozenset(parameter_ids)
        sock.parameter_enums = parameter_enums
    except Exception as exc:
        debug_log(f"GTX DEBUG: Could not cache Guitarix parameter ids: {exc}")

    return sock

def open_connection_for_port(port: int, start_if_missing: bool = AUTO_START_GUITARIX):
    '''Returns a working socket for a specific Guitarix RPC port'''
    return open_connection(start_if_missing=start_if_missing, port=port)

_shared_sockets: dict[int, RpcSocket | NullRpcSocket] = {}
_shared_socket_checked_at: dict[int, float] = {}
_shared_socket_generations: dict[int, int] = {}
_shared_sockets_lock = RLock()
_shared_port_locks: dict[int, RLock] = {}
_rpc_cancel_state = local()
NULL_SOCKET_RETRY_SECONDS = max(0.1, float(environ.get("PYTARIX_NULL_SOCKET_RETRY_SECONDS", "1.0")))
SET_SCENE_METHOD = "set_scene"
SET_SCENE_MUTED_METHOD = "set_scene_muted"
PREPARE_MNAM_MODELS_METHOD = "prepare_mnam_models"
JSON_RPC_METHOD_NOT_FOUND = -32601
SCENE_POST_COMMIT_SETTLE_FAILED = -32002
LEGACY_SCENE_SETTLE_SECONDS = min(
    0.5,
    max(0.025, float(environ.get("PYTARIX_LEGACY_SCENE_SETTLE_SECONDS", "0.075"))),
)


def _is_method_not_found(exc: RpcRemoteError) -> bool:
    '''Return True only for an explicit JSON-RPC method-not-found response.'''
    error_payload = getattr(exc, "error", None)
    return (
        isinstance(error_payload, dict)
        and error_payload.get("code") == JSON_RPC_METHOD_NOT_FOUND
    )


def _is_post_commit_settle_failure(exc: RpcRemoteError) -> bool:
    '''Return True only when Guitarix applied and committed the scene delta.'''
    error_payload = getattr(exc, "error", None)
    return (
        isinstance(error_payload, dict)
        and error_payload.get("code") == SCENE_POST_COMMIT_SETTLE_FAILED
    )


def _known_parameter_ids(sock: Any) -> frozenset[str] | None:
    '''Return this connection generation's validated parameter catalogue.'''
    parameter_ids = getattr(sock, "parameter_ids", None)
    if not isinstance(parameter_ids, (set, frozenset)):
        return None
    # The handshake installs an immutable catalogue on the raw connection.
    # Resident scene planning asks about individual controls many times; do
    # not scan every control in Guitarix on each membership query. Identity
    # fences replacement catalogues and reconnects naturally. Mutable sets
    # from older/test transports still require validation on every access.
    if isinstance(parameter_ids, frozenset):
        cached = getattr(sock, "_validated_parameter_catalogue", None)
        if isinstance(cached, tuple) and len(cached) == 2 and cached[0] is parameter_ids:
            return cached[1]
    validated = (
        frozenset(parameter_ids)
        if all(isinstance(parameter_id, str) for parameter_id in parameter_ids)
        else None
    )
    if isinstance(parameter_ids, frozenset):
        try:
            sock._validated_parameter_catalogue = (parameter_ids, validated)
        except (AttributeError, TypeError):
            pass
    return validated


def apply_scene_parameters(
    sock: Any,
    flat_pairs: list[Any],
    *,
    externally_muted: bool = False,
) -> dict[str, Any]:
    '''Apply one ordered scene delta and validate Guitarix's commit acknowledgement.'''
    pairs = list(flat_pairs)
    if len(pairs) % 2:
        raise ValueError("Guitarix scene parameters must be alternating name/value pairs")
    if not pairs:
        return {
            "applied": 0,
            "topologyChanged": False,
            "chainCommitted": False,
            "chainSettled": True,
            "rampSuppressed": False,
            "gainSmoothersSnapped": False,
            "gainSmoothersSettled": True,
            "gainSmootherCompatibilityHold": False,
            "audioReady": True,
            "audioReadyCompatibilityHold": False,
            "legacyFallback": False,
            "sceneSettleReplays": 0,
        }

    parameter_names = pairs[::2]
    if not all(isinstance(parameter_name, str) for parameter_name in parameter_names):
        raise ValueError("Guitarix scene parameter names must be strings")
    known_parameter_ids = _known_parameter_ids(sock)
    if known_parameter_ids is not None:
        unknown_parameter_ids = sorted(set(parameter_names) - known_parameter_ids)
        if unknown_parameter_ids:
            raise RpcProtocolError(
                "Guitarix scene contains unknown parameter ids: "
                + ", ".join(unknown_parameter_ids)
            )

    scene_settle_replays = 0
    try:
        response = sock.request(
            SET_SCENE_MUTED_METHOD if externally_muted else SET_SCENE_METHOD,
            pairs,
        )
    except RpcRemoteError as exc:
        if externally_muted and _is_post_commit_settle_failure(exc):
            # Guitarix distinguishes a completed apply/commit whose bounded
            # audio observation missed from a true, uncertain chain commit.
            # Replay this exact idempotent delta once; never turn that narrow
            # recovery into a resident-graph clear and hundreds of parameters.
            scene_settle_replays = 1
            debug_log(
                "GTX DEBUG: retrying exact muted scene delta after "
                "post-commit settle timeout"
            )
            response = sock.request(SET_SCENE_MUTED_METHOD, pairs)
        elif externally_muted and _is_method_not_found(exc):
            # A mixed Houston/Guitarix deployment remains safe: use the older
            # acknowledged ramping transaction before considering the legacy
            # notification fallback.
            return apply_scene_parameters(sock, pairs, externally_muted=False)
        elif not _is_method_not_found(exc):
            raise
        else:
            # Compatibility is deliberately restricted to a positive -32601
            # from an older Guitarix. Revalidate the socket generation before
            # permitting any non-atomic compatibility writes.
            legacy_parameter_ids = _known_parameter_ids(sock)
            if legacy_parameter_ids is None:
                raise RpcProtocolError(
                    "Legacy Guitarix scene fallback requires a validated parameter list"
                ) from exc
            unknown_parameter_ids = sorted(set(parameter_names) - legacy_parameter_ids)
            if unknown_parameter_ids:
                raise RpcProtocolError(
                    "Guitarix scene contains unknown parameter ids: "
                    + ", ".join(unknown_parameter_ids)
                ) from exc
            for parameter_name, value in zip(pairs[::2], pairs[1::2]):
                sock.notify("set", [parameter_name, value])
            # A request on the same ordered socket proves Guitarix consumed
            # every preceding notification. Older builds expose no ramp ack.
            barrier = sock.request("get", [str(pairs[-2])])
            if not isinstance(getattr(barrier, "result", None), dict):
                raise RpcProtocolError(
                    "Legacy Guitarix scene barrier returned an invalid result"
                )
            sleep(LEGACY_SCENE_SETTLE_SECONDS)
            fallback = {
                "applied": len(pairs) // 2,
                "topologyChanged": False,
                "chainCommitted": False,
                "chainSettled": True,
                "rampSuppressed": False,
                "gainSmoothersSnapped": False,
                "gainSmoothersSettled": True,
                "gainSmootherCompatibilityHold": True,
                "audioReady": True,
                "audioReadyCompatibilityHold": True,
                "legacyFallback": True,
                "sceneSettleReplays": 0,
            }
            debug_log(
                "GTX DEBUG: set_scene unavailable; applied "
                f"{fallback['applied']} legacy set notifications with a "
                f"{LEGACY_SCENE_SETTLE_SECONDS * 1000.0:.1f} ms compatibility hold"
            )
            return fallback

    result = getattr(response, "result", None)
    if not isinstance(result, dict):
        raise RpcProtocolError("Guitarix set_scene result must be an object")

    applied = result.get("applied")
    topology_changed = result.get("topologyChanged")
    chain_committed = result.get("chainCommitted")
    chain_settled = result.get("chainSettled")
    ramp_suppressed = result.get("rampSuppressed", False)
    gain_smoothers_snapped = result.get("gainSmoothersSnapped", False)
    gain_smoothers_preset = result.get("gainSmoothersPreset", False)
    gain_smoothers_settled = result.get("gainSmoothersSettled")
    audio_ready = result.get("audioReady")
    has_gain_smoother_contract = (
        "gainSmoothersSnapped" in result
        or "gainSmoothersPreset" in result
        or "gainSmoothersSettled" in result
    )
    gain_compatibility_hold = False
    audio_ready_compatibility_hold = False
    if isinstance(applied, bool) or not isinstance(applied, int):
        raise RpcProtocolError("Guitarix set_scene applied count must be an integer")
    if applied != len(pairs) // 2:
        raise RpcProtocolError(
            "Guitarix set_scene acknowledgement did not cover every parameter"
        )
    for field_name, field_value in (
        ("topologyChanged", topology_changed),
        ("chainCommitted", chain_committed),
        ("chainSettled", chain_settled),
        ("rampSuppressed", ramp_suppressed),
        ("gainSmoothersSnapped", gain_smoothers_snapped),
        ("gainSmoothersPreset", gain_smoothers_preset),
    ):
        if not isinstance(field_value, bool):
            raise RpcProtocolError(
                f"Guitarix set_scene {field_name} acknowledgement must be boolean"
            )
    if topology_changed != chain_committed:
        raise RpcProtocolError(
            "Guitarix set_scene topology and chain-commit acknowledgements disagree"
        )
    if not chain_settled:
        raise RpcProtocolError(
            "Guitarix set_scene processing-chain ramp did not settle"
        )
    if gain_smoothers_settled is None and externally_muted:
        # Earlier set_scene_muted implementations acknowledged only topology.
        # Keep mixed deployments safe and behaviorally compatible without
        # penalising engines that explicitly settle the scene gain whitelist.
        gain_smoothers_settled = True
        gain_compatibility_hold = True
    elif gain_smoothers_settled is None:
        gain_smoothers_settled = True
    if not isinstance(gain_smoothers_settled, bool):
        raise RpcProtocolError(
            "Guitarix set_scene gainSmoothersSettled acknowledgement must be boolean"
        )
    if not gain_smoothers_settled:
        raise RpcProtocolError(
            "Guitarix set_scene gain smoothers did not settle"
        )
    if audio_ready is None and externally_muted:
        # The previous transaction contract could report publication and gain
        # settlement but could not prove that an audio callback had consumed
        # the new resident state. Retain the bounded mixed-version hold until
        # Guitarix advertises the generation-qualified callback acknowledgement.
        audio_ready = True
        audio_ready_compatibility_hold = True
    elif audio_ready is None:
        audio_ready = True
    if not isinstance(audio_ready, bool):
        raise RpcProtocolError(
            "Guitarix set_scene audioReady acknowledgement must be boolean"
        )
    if not audio_ready:
        raise RpcProtocolError(
            "Guitarix set_scene did not reach an audio callback"
        )
    if gain_compatibility_hold or audio_ready_compatibility_hold:
        # One hold covers any combination of missing legacy fields.
        sleep(LEGACY_SCENE_SETTLE_SECONDS)

    acknowledgement = {
        "applied": applied,
        "topologyChanged": topology_changed,
        "chainCommitted": chain_committed,
        "chainSettled": chain_settled,
        "rampSuppressed": ramp_suppressed,
        "audioReady": audio_ready,
        "audioReadyCompatibilityHold": audio_ready_compatibility_hold,
        "legacyFallback": False,
        "sceneSettleReplays": scene_settle_replays,
        # Keep the complete per-batch engine diagnostics. Callback entry is
        # sufficient for the control contract, but is not steady audio; the
        # separate phase/smoother/bypass fields explain that gap in captures.
        "engineAcknowledgements": [deepcopy(result)],
    }
    if has_gain_smoother_contract or externally_muted:
        acknowledgement.update(
            gainSmoothersSnapped=gain_smoothers_snapped,
            gainSmoothersPreset=gain_smoothers_preset,
            gainSmoothersSettled=gain_smoothers_settled,
            gainSmootherCompatibilityHold=gain_compatibility_hold,
        )
    debug_log(
        "GTX DEBUG: set_scene acknowledged "
        f"applied={applied} topologyChanged={topology_changed} "
        f"chainCommitted={chain_committed} chainSettled={chain_settled}"
        f" rampSuppressed={ramp_suppressed}"
        f" gainSmoothersSnapped={gain_smoothers_snapped}"
        f" gainSmoothersPreset={gain_smoothers_preset}"
        f" gainSmoothersSettled={gain_smoothers_settled}"
        f" audioReady={audio_ready}"
        f" sceneSettleReplays={scene_settle_replays}"
    )
    return acknowledgement


def prepare_mnam_models(
    sock: Any,
    generation: str,
    descriptors: list[dict[str, Any]],
) -> dict[str, Any]:
    '''Prewarm amp A/B and standalone NAM/SNAM models without selecting them.'''
    safe_generation = str(generation or "").strip()
    if not safe_generation:
        raise ValueError("Prepared mNAM generation must not be empty")
    flat_params: list[Any] = [safe_generation]
    for descriptor in descriptors:
        slot = str(descriptor.get("slot") or "").upper()
        path = str(descriptor.get("path") or "").strip()
        try:
            size = float(descriptor.get("size", 0.49))
        except (TypeError, ValueError) as exc:
            raise ValueError("Prepared mNAM size must be numeric") from exc
        if slot not in {"A", "B", "NAM", "SNAM"} or not path or not 0.0 <= size <= 1.0:
            raise ValueError("Invalid prepared mNAM descriptor")
        flat_params.extend((slot, path, size))

    method = (
        "prepare_nam_models"
        if any(str(d.get("slot", "")).strip().upper() in {"NAM", "SNAM"} for d in descriptors)
        else PREPARE_MNAM_MODELS_METHOD
    )
    return _prepare_resource_request(sock, method, flat_params, len(descriptors))


def prepare_ir_configs(sock: Any, generation: str, configs: list[dict[str, Any]], *, inline: bool = False) -> dict[str, Any]:
    """Build stopped convolution engines for the song, without changing live audio."""
    if not str(generation or "").strip():
        raise ValueError("Prepared IR generation must not be empty")
    return _prepare_resource_request(
        sock, "prepare_inline_ir_configs" if inline else "prepare_ir_configs", [generation, *configs], len(configs)
    )


def _prepare_resource_request(
    sock: Any, method: str, params: list[Any], requested: int,
) -> dict[str, Any]:
    if requested > 32:
        raise ValueError("At most 32 prepared resources are supported per request")
    try:
        response = sock.request(method, params, timeout_seconds=MNAM_PREPARE_TIMEOUT_SECONDS)
    except RpcRemoteError as exc:
        if _is_method_not_found(exc):
            return {
                "supported": False, "requested": requested, "activeHits": 0,
                "cacheHits": 0, "loaded": 0, "capacity": 0, "hostSampleRate": 0,
                "rapidSwitchReady": requested == 0,
            }
        raise
    result = getattr(response, "result", None)
    if not isinstance(result, dict):
        raise RpcProtocolError(f"Guitarix {method} result must be an object")
    for field in ("requested", "activeHits", "cacheHits", "loaded", "capacity", "hostSampleRate"):
        value = result.get(field)
        if isinstance(value, bool) or not isinstance(value, int) or value < 0:
            raise RpcProtocolError(f"Guitarix {method} {field} must be a non-negative integer")
    if not isinstance(result.get("rapidSwitchReady"), bool):
        raise RpcProtocolError(f"Guitarix {method} rapidSwitchReady must be boolean")
    if result["requested"] != requested:
        raise RpcProtocolError(f"Guitarix {method} acknowledgement count disagrees")
    ready_count = result["activeHits"] + result["cacheHits"] + result["loaded"]
    if ready_count > requested or (result["rapidSwitchReady"] and ready_count != requested):
        raise RpcProtocolError(f"Guitarix {method} readiness disagrees with resource counts")
    return {"supported": True, **result}


def _raise_if_rpc_cancelled(cancel_event: Event | None = None) -> None:
    event = cancel_event or getattr(_rpc_cancel_state, "event", None)
    if event is not None and event.is_set():
        raise RpcTransportError("Guitarix RPC operation was cancelled")


@contextmanager
def rpc_cancellation_scope(cancel_event: Event | None):
    """Make shared-socket retries cooperative for the current worker thread."""

    previous = getattr(_rpc_cancel_state, "event", None)
    _rpc_cancel_state.event = cancel_event
    try:
        yield
    finally:
        _rpc_cancel_state.event = previous

def get_shared_socket(
    *,
    start_if_missing: bool = AUTO_START_GUITARIX,
    port: int = PORT,
    refresh: bool = False,
) -> RpcSocket | NullRpcSocket:
    '''Return a cached live socket for one Guitarix RPC port.'''
    safe_port = int(port)
    with _shared_sockets_lock:
        previous_socket = _shared_sockets.get(safe_port)
        last_checked_at = _shared_socket_checked_at.get(safe_port, 0.0)
        null_retry_due = (
            isinstance(previous_socket, NullRpcSocket)
            and (monotonic() - last_checked_at) >= NULL_SOCKET_RETRY_SECONDS
        )

        if not (refresh or previous_socket is None or null_retry_due):
            return previous_socket or NullRpcSocket()

    # Connect and perform the parameter-list handshake while holding only this
    # port's lock. A stalled VL1 must never block healthy VL2 control traffic.
    with _shared_port_lock(safe_port):
        with _shared_sockets_lock:
            previous_socket = _shared_sockets.get(safe_port)
            last_checked_at = _shared_socket_checked_at.get(safe_port, 0.0)
            null_retry_due = (
                isinstance(previous_socket, NullRpcSocket)
                and (monotonic() - last_checked_at) >= NULL_SOCKET_RETRY_SECONDS
            )
            if not (refresh or previous_socket is None or null_retry_due):
                return previous_socket or NullRpcSocket()

        next_socket = open_connection(start_if_missing=start_if_missing, port=safe_port)
        with _shared_sockets_lock:
            current_socket = _shared_sockets.get(safe_port)
            if current_socket is not previous_socket:
                _close_socket(next_socket)
                return current_socket or NullRpcSocket()
            if previous_socket is not None and previous_socket is not next_socket:
                _close_socket(previous_socket)
            _shared_sockets[safe_port] = next_socket
            _shared_socket_checked_at[safe_port] = monotonic()
            _shared_socket_generations[safe_port] = _shared_socket_generations.get(safe_port, 0) + 1
            return next_socket

def _shared_port_lock(port: int) -> RLock:
    safe_port = int(port)
    with _shared_sockets_lock:
        return _shared_port_locks.setdefault(safe_port, RLock())

def wait_for_shared_socket(
    *,
    timeout_seconds: float = 8.0,
    interval_seconds: float = 0.2,
    start_if_missing: bool = AUTO_START_GUITARIX,
    port: int = PORT,
    cancel_event: Event | None = None,
) -> RpcSocket | NullRpcSocket:
    '''Waits briefly for Guitarix RPC to accept connections'''
    deadline = monotonic() + max(0.0, float(timeout_seconds))
    while monotonic() < deadline:
        _raise_if_rpc_cancelled(cancel_event)
        sock = get_shared_socket(
            start_if_missing=start_if_missing,
            port=port,
            refresh=True,
        )
        if _is_live_socket(sock):
            return sock
        delay = max(0.05, float(interval_seconds))
        if cancel_event is not None:
            if cancel_event.wait(delay):
                _raise_if_rpc_cancelled(cancel_event)
        else:
            sleep(delay)
    _raise_if_rpc_cancelled(cancel_event)
    return get_shared_socket(start_if_missing=start_if_missing, port=port, refresh=True)

def clear_shared_socket() -> None:
    '''Drops all cached shared Guitarix sockets.'''
    with _shared_sockets_lock:
        for cached_socket in list(_shared_sockets.values()):
            _close_socket(cached_socket)
        for port in tuple(_shared_sockets):
            _shared_socket_generations[port] = _shared_socket_generations.get(port, 0) + 1
        _shared_sockets.clear()
        _shared_socket_checked_at.clear()

class SharedRpcSocket:
    '''Proxy socket that reconnects transparently when Guitarix starts after Python imports'''
    def __init__(self, *, start_if_missing: bool = AUTO_START_GUITARIX, port: int = PORT) -> None:
        self._start_if_missing = bool(start_if_missing)
        self._port = int(port)

    def _socket(self, *, refresh: bool = False) -> RpcSocket | NullRpcSocket:
        return get_shared_socket(
            start_if_missing=self._start_if_missing,
            port=self._port,
            refresh=refresh,
        )

    @property
    def connection_generation(self) -> int:
        with _shared_sockets_lock:
            return _shared_socket_generations.get(self._port, 0)

    @property
    def parameter_enums(self) -> dict:
        return getattr(self._socket(), "parameter_enums", {})

    @property
    def parameter_ids(self) -> frozenset[str] | None:
        '''Expose only the catalogue cached by the current raw socket.'''
        return _known_parameter_ids(self._socket())

    def ensure_connected(self) -> int:
        '''Materialise this port's lazy socket and return its stable generation.'''
        with _shared_port_lock(self._port):
            self._socket()
            return self.connection_generation

    @staticmethod
    def _is_reconnectable(exc: Exception) -> bool:
        '''Only transport/protocol loss warrants replacing the socket.'''
        return isinstance(exc, (RpcTransportError, RpcProtocolError, ConnectionError, OSError))

    def _retry_after_reconnect(self, operation: Any) -> Any:
        _raise_if_rpc_cancelled()
        try:
            return operation(self._socket())
        except RpcRemoteError:
            # A valid remote failure is not repaired by reconnecting and may
            # represent an unsafe/invalid command that must reach the caller.
            raise
        except Exception as exc:
            if not self._is_reconnectable(exc):
                raise
            _raise_if_rpc_cancelled()
            return operation(self._socket(refresh=True))

    def call(self, method: str, params: list[Any] | None = None) -> None:
        '''Calls a Guitarix RPC method, retrying once after reconnect'''
        with _shared_port_lock(self._port):
            return self._retry_after_reconnect(lambda sock: sock.call(method, params))

    def notify(self, method: str, params: list[Any] | None = None) -> None:
        '''Sends a Guitarix RPC notification, retrying once after reconnect'''
        with _shared_port_lock(self._port):
            return self._retry_after_reconnect(lambda sock: sock.notify(method, params))

    def receive(self) -> Any:
        '''Receives a Guitarix RPC response from the shared socket'''
        with _shared_port_lock(self._port):
            return self._retry_after_reconnect(lambda sock: sock.receive())

    def request(
        self,
        method: str,
        params: list[Any] | None = None,
        *,
        timeout_seconds: float | None = None,
    ) -> Any:
        '''Perform an atomic request/response transaction on this Guitarix port.'''
        with _shared_port_lock(self._port):
            return self._retry_after_reconnect(
                lambda sock: sock.request(
                    method,
                    params,
                    timeout_seconds=timeout_seconds,
                )
            )

def listen():
    '''Listens for Guitarix parameter changes TODO - Remove for production'''
    sock = open_connection(start_if_missing=True, port=PORT)
    if isinstance(sock, NullRpcSocket):
        debug_log("GTX DEBUG: listen skipped; Guitarix socket unavailable")
        return

    sock.notify("listen", ["all"])
    print("Listening for Guitarix parameter changes...")
    result = ""
    while result is not None:
        result = sock.receive()
        try:
            if isinstance(result, RpcNotification) and result.params[0].split(".")[0] != "hardlim":
                print(f"{result.params}")
            elif result.params[0].split(".")[0] != "hardlim":
                debug_log(f"Received result: {result.params}")
        except Exception:
            pass

def run_and_listen():
    '''Starts Guitarix and begin listening TODO - Remove for production'''
    listen()

def shared_socket_for_port(port: int, *, start_if_missing: bool = AUTO_START_GUITARIX) -> SharedRpcSocket:
    '''Build a reconnecting shared socket proxy for one Guitarix RPC port.'''
    return SharedRpcSocket(start_if_missing=start_if_missing, port=int(port))

gtx_sock = SharedRpcSocket(start_if_missing=AUTO_START_GUITARIX, port=PORT)
