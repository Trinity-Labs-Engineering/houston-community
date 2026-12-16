"""Bounded recovery for systemd-managed Guitarix restarts.

The worker is intentionally outside the request dispatch path.  It watches the
Linux process start identity for the two configured RPC ports, then restores
the JACK graph and replays Houston's authoritative stacks once a new pair is
stable.  Work is bounded by a finite attempt budget and exponential backoff.
"""

from __future__ import annotations

import json
import os
import threading
import time
from contextlib import nullcontext
from copy import deepcopy
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Mapping

from .startup import publish_recovered_audio_readiness


STACK_PORT_ENV = {
    "primary": ("HOUSTON_GUITARIX_PORT_A", 7000),
    "secondary": ("HOUSTON_GUITARIX_PORT_B", 7001),
}


def _env_bool(name: str, default: bool) -> bool:
    value = os.environ.get(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on", "enabled"}


def _env_int(name: str, fallback: int) -> int:
    try:
        return int(os.environ.get(name, str(fallback)))
    except (TypeError, ValueError):
        return fallback


def _env_float(name: str, fallback: float, minimum: float, maximum: float) -> float:
    try:
        value = float(os.environ.get(name, str(fallback)))
    except (TypeError, ValueError):
        value = fallback
    return max(minimum, min(maximum, value))


def _configured_stack_ports() -> dict[str, int]:
    return {
        "primary": _env_int(
            "HOUSTON_GUITARIX_PORT_A",
            _env_int("HOUSTON_GUITARIX_RPC_PORT", 7000),
        ),
        "secondary": _env_int("HOUSTON_GUITARIX_PORT_B", 7001),
    }


@dataclass(frozen=True, order=True)
class ProcessIdentity:
    pid: int
    start_ticks: int


def _process_start_ticks(stat: str) -> int | None:
    closing_paren = stat.rfind(")")
    if closing_paren < 0:
        return None
    fields = stat[closing_paren + 1 :].split()
    try:
        return int(fields[19])
    except (IndexError, ValueError):
        return None


def _argument_after(arguments: list[str], option: str) -> str:
    try:
        return arguments[arguments.index(option) + 1]
    except (ValueError, IndexError):
        return ""


def probe_guitarix_processes(
    *,
    proc_root: Path | str = "/proc",
    ports: Mapping[str, int] | None = None,
) -> dict[str, ProcessIdentity]:
    """Find exact Guitarix process identities by their configured RPC port."""

    root = Path(proc_root)
    wanted = dict(ports or _configured_stack_ports())
    by_port = {int(port): stack_id for stack_id, port in wanted.items()}
    found: dict[str, ProcessIdentity] = {}
    try:
        candidates = list(root.iterdir())
    except OSError:
        return found
    for process_path in candidates:
        if not process_path.name.isdigit():
            continue
        try:
            comm = (process_path / "comm").read_text(encoding="utf-8", errors="replace").strip()
            if comm != "guitarix":
                continue
            raw_command = (process_path / "cmdline").read_bytes()
            stat = (process_path / "stat").read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        arguments = [part.decode("utf-8", errors="replace") for part in raw_command.split(b"\0") if part]
        try:
            port = int(_argument_after(arguments, "-p"))
        except ValueError:
            continue
        stack_id = by_port.get(port)
        start_ticks = _process_start_ticks(stat)
        if stack_id is None or start_ticks is None:
            continue
        identity = ProcessIdentity(pid=int(process_path.name), start_ticks=start_ticks)
        previous = found.get(stack_id)
        if previous is None or identity.start_ticks > previous.start_ticks:
            found[stack_id] = identity
    return found


class ManagedGuitarixRecovery:
    """One low-frequency, bounded restart recovery worker."""

    def __init__(
        self,
        recover: Callable[[Mapping[str, ProcessIdentity], threading.Event], bool],
        *,
        probe: Callable[[], Mapping[str, ProcessIdentity]] = probe_guitarix_processes,
        cancel_active: Callable[[], None] | None = None,
        poll_interval: float = 1.0,
        stable_samples: int = 2,
        max_attempts: int = 5,
        initial_backoff: float = 0.5,
        maximum_backoff: float = 8.0,
        shutdown_timeout: float = 3.0,
    ) -> None:
        self._recover = recover
        self._probe = probe
        self._cancel_active = cancel_active
        self._poll_interval = max(0.1, float(poll_interval))
        self._stable_samples = max(1, int(stable_samples))
        self._max_attempts = max(1, int(max_attempts))
        self._initial_backoff = max(0.1, float(initial_backoff))
        self._maximum_backoff = max(self._initial_backoff, float(maximum_backoff))
        self._shutdown_timeout = max(0.1, min(10.0, float(shutdown_timeout)))
        self._lock = threading.RLock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._closed = False
        self._baseline: dict[str, ProcessIdentity] | None = None
        self._candidate: dict[str, ProcessIdentity] | None = None
        self._candidate_samples = 0
        self._attempts = 0
        self._next_attempt_at = 0.0
        self._initially_incomplete = False
        self._state = "starting"
        self._last_error = ""
        self._last_success_at: float | None = None

    @staticmethod
    def _complete(identities: Mapping[str, ProcessIdentity]) -> dict[str, ProcessIdentity] | None:
        if set(identities) != set(STACK_PORT_ENV):
            return None
        result = {key: identities[key] for key in STACK_PORT_ENV}
        if any(identity.pid <= 0 or identity.start_ticks <= 0 for identity in result.values()):
            return None
        return result

    def poll_once(self, *, now: float | None = None) -> bool:
        """Advance the state machine once; return True after a recovery."""

        sampled_at = time.monotonic() if now is None else float(now)
        if self._stop.is_set():
            with self._lock:
                self._state = "stopped"
            return False
        current = self._complete(self._probe())
        with self._lock:
            if self._stop.is_set():
                self._state = "stopped"
                return False
            if current is None:
                if self._baseline is None:
                    self._initially_incomplete = True
                self._candidate = None
                self._candidate_samples = 0
                self._state = "waiting-for-both-instances"
                return False

            if self._baseline is None and not self._initially_incomplete:
                self._baseline = current
                self._state = "monitoring"
                return False

            if self._baseline == current:
                self._candidate = None
                self._candidate_samples = 0
                self._attempts = 0
                self._state = "monitoring"
                return False

            if self._candidate != current:
                self._candidate = current
                self._candidate_samples = 1
                self._attempts = 0
                self._next_attempt_at = sampled_at
                self._state = "debouncing-restart"
                return False

            self._candidate_samples += 1
            if self._candidate_samples < self._stable_samples:
                self._state = "debouncing-restart"
                return False
            if self._attempts >= self._max_attempts:
                self._state = "recovery-exhausted"
                return False
            if sampled_at < self._next_attempt_at:
                self._state = "recovery-backoff"
                return False
            candidate = dict(current)
            self._state = "recovering"

        try:
            recovered = bool(self._recover(candidate, self._stop))
            if not recovered:
                raise RuntimeError("recovery transaction returned false")
        except Exception as exc:
            with self._lock:
                if self._stop.is_set():
                    self._state = "stopped"
                    return False
                # A newer process pair gets a fresh budget on the next poll.
                if self._candidate == candidate:
                    self._attempts += 1
                    delay = min(
                        self._maximum_backoff,
                        self._initial_backoff * (2 ** max(0, self._attempts - 1)),
                    )
                    self._next_attempt_at = sampled_at + delay
                    self._state = (
                        "recovery-exhausted"
                        if self._attempts >= self._max_attempts
                        else "recovery-backoff"
                    )
                    self._last_error = str(exc)[:512]
            return False

        with self._lock:
            if self._stop.is_set():
                self._state = "stopped"
                return False
            if self._candidate == candidate:
                self._baseline = candidate
                self._candidate = None
                self._candidate_samples = 0
                self._attempts = 0
                self._initially_incomplete = False
                self._state = "monitoring"
                self._last_error = ""
                self._last_success_at = sampled_at
        return True

    def start(self) -> None:
        with self._lock:
            if self._closed:
                return
            if self._thread is not None and self._thread.is_alive():
                return
            self._stop.clear()
            self._thread = threading.Thread(
                target=self._run,
                daemon=True,
                name="houston-guitarix-recovery",
            )
            self._thread.start()

    def _run(self) -> None:
        try:
            while not self._stop.is_set():
                self.poll_once()
                self._stop.wait(self._poll_interval)
        finally:
            with self._lock:
                if self._stop.is_set():
                    self._state = "stopped"

    def shutdown_service(self) -> bool:
        """Cancel active recovery and stop its owned thread within a fixed bound.

        The production recovery callback observes ``_stop`` between all graph,
        socket, lock, and stack phases. ``cancel_active`` also closes any shared
        RPC sockets so a bounded socket receive wakes immediately instead of
        consuming the whole shutdown allowance.
        """

        with self._lock:
            self._closed = True
        self._stop.set()
        if self._cancel_active is not None:
            try:
                self._cancel_active()
            except Exception:
                pass
        thread = self._thread
        if thread is not None and thread is not threading.current_thread():
            thread.join(timeout=self._shutdown_timeout)
        stopped = thread is None or not thread.is_alive()
        with self._lock:
            if stopped:
                self._thread = None
                self._state = "stopped"
            else:
                self._state = "shutdown-timeout"
                self._last_error = (
                    f"recovery callback did not stop within {self._shutdown_timeout:.3f} seconds"
                )
        return stopped

    def status(self) -> dict[str, Any]:
        with self._lock:
            def serialise(items: Mapping[str, ProcessIdentity] | None) -> dict[str, Any]:
                return {
                    key: {"pid": value.pid, "startTicks": value.start_ticks}
                    for key, value in (items or {}).items()
                }

            return {
                "state": self._state,
                "attempts": self._attempts,
                "maxAttempts": self._max_attempts,
                "baseline": serialise(self._baseline),
                "candidate": serialise(self._candidate),
                "lastError": self._last_error,
                "lastSuccessMonotonicSeconds": self._last_success_at,
            }


def _load_state_payload(path: Path) -> dict[str, Any]:
    try:
        if path.stat().st_size > 8 * 1024 * 1024:
            return {}
        source = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, json.JSONDecodeError):
        return {}
    if not isinstance(source, dict):
        return {}
    payload = source.get("payload")
    return payload if isinstance(payload, dict) else source


def _list(value: Any) -> list[Any]:
    return deepcopy(value) if isinstance(value, list) else []


def _config_stack(configs: Any, stack_id: str) -> list[Any]:
    if not isinstance(configs, dict) or not isinstance(configs.get(stack_id), dict):
        return []
    config = configs[stack_id]
    return _list(config.get("virtual_stack")) or _list(config.get("pedals"))


def load_saved_virtual_stacks(data_root: Path | str) -> dict[str, list[Any]]:
    """Read the same persisted stack shapes accepted by boot restoration."""

    root = Path(data_root)
    snapshot = _load_state_payload(root / "objects" / "session-snapshot.json")
    preset = snapshot.get("preset") if isinstance(snapshot.get("preset"), dict) else snapshot
    if not isinstance(preset, dict):
        return {"primary": [], "secondary": []}
    virtual_stacks = preset.get("virtual_stacks")
    virtual_configs = preset.get("virtual_configs")
    primary = [*_list(preset.get("virtual_stack")), *_list(preset.get("virtual_stack_fixed"))]
    if not primary and isinstance(virtual_stacks, dict):
        primary = [*_list(virtual_stacks.get("primary")), *_list(virtual_stacks.get("fixed"))]
    if not primary:
        primary = [*_config_stack(virtual_configs, "primary"), *_config_stack(virtual_configs, "fixed")]
    secondary = _list(virtual_stacks.get("secondary")) if isinstance(virtual_stacks, dict) else []
    if not secondary:
        secondary = _config_stack(virtual_configs, "secondary")
    return {"primary": primary, "secondary": secondary}


def recover_context_audio(
    context: Any,
    identities: Mapping[str, ProcessIdentity],
    cancel_event: threading.Event | None = None,
) -> bool:
    """Restore graph and both authoritative stacks from a background thread."""

    del identities
    from bin.launch import jack_graph
    from models.objects.base.lib.pytarix.models.pedals.rpc.gtx import (
        NullRpcSocket,
        rpc_cancellation_scope,
        shared_socket_for_port,
        wait_for_shared_socket,
    )
    from models.objects.base.lib.virtual_config import VirtualConfig

    def checkpoint() -> None:
        if cancel_event is not None and cancel_event.is_set():
            raise InterruptedError("managed Guitarix recovery was cancelled")

    session = getattr(context, "audio_session", None)
    recovery_guard = getattr(session, "serialized_recovery", None)
    guard = recovery_guard() if callable(recovery_guard) else nullcontext(None)

    with guard as recovery_generation, rpc_cancellation_scope(cancel_event):
        # A JACK restart invalidates Houston's native graph-control handle even
        # when a newer preset request is already queued behind this recovery.
        # Reset it before the generation check so that queued request can never
        # inherit a pointer belonging to the previous JACK server.
        reset_graph_client = getattr(session, "reset_graph_client", None)
        if callable(reset_graph_client):
            reset_graph_client(clear_retained_graph=True)
        checkpoint()
        graph_timeout = _env_float("HOUSTON_RECOVERY_GRAPH_TIMEOUT_SECONDS", 2.0, 0.2, 5.0)
        if not jack_graph.restore_dual_guitarix_graph(
            timeout_seconds=graph_timeout,
            cancel_event=cancel_event,
        ):
            checkpoint()
            raise RuntimeError("dual Guitarix JACK graph did not become ready")

        checkpoint()
        saved = load_saved_virtual_stacks(context.root)
        rpc_timeout = _env_float("HOUSTON_RECOVERY_RPC_TIMEOUT_SECONDS", 2.0, 0.2, 5.0)
        for stack_id, port in _configured_stack_ports().items():
            checkpoint()
            live = wait_for_shared_socket(
                timeout_seconds=rpc_timeout,
                interval_seconds=0.15,
                start_if_missing=False,
                port=port,
                cancel_event=cancel_event,
            )
            checkpoint()
            if isinstance(live, NullRpcSocket):
                raise RuntimeError(f"Guitarix RPC port {port} is unavailable")
            sock = shared_socket_for_port(port, start_if_missing=False)
            with context.runtime_services_lock:
                config = context.runtime_virtual_configs.get(stack_id)
            if config is None:
                candidate = VirtualConfig(
                    name=f"Recovered {stack_id.title()} Virtual Stack",
                    stack_id=stack_id,
                    runtime_enabled=True,
                )
                candidate.attach_socket(sock)
                # Do not publish a half-applied empty config if the first replay
                # loses its transport. A later bounded attempt must retry the
                # persisted authoritative payload, not an empty partial snapshot.
                candidate.sync(
                    saved.get(stack_id, []),
                    reconcile_runtime_inventory=True,
                )
                checkpoint()
                with context.runtime_services_lock:
                    checkpoint()
                    config = context.runtime_virtual_configs.setdefault(stack_id, candidate)
                if config is candidate:
                    continue
            # wait_for_shared_socket(refresh=True) advanced the shared proxy's
            # generation. This public method preserves resolved pedal definitions
            # while forcing a cold, authoritative replay into the new process.
            config.recover_runtime_state(cancel_event=cancel_event)
            checkpoint()
        # A restarted Guitarix process must rejoin the resident active graph
        # regardless of the acknowledged relay route. Relays alone own whether
        # either processed lane enters the physical board.
        reconcile = getattr(session, "reconcile_applied_route", None)
        if callable(reconcile):
            checkpoint()
            status = getattr(session, "status", None)
            if (
                recovery_generation is not None
                and callable(status)
                and status().get("generation") != recovery_generation
            ):
                # A newer user transition is queued behind this recovery lock.
                # It owns the final relay/client state, so do not supersede it
                # with a stale recovery reconciliation.
                return True
            reconcile(
                refresh_graph_client=False,
                expected_generation=recovery_generation,
            )
            checkpoint()
            if callable(status):
                publish_recovered_audio_readiness(status())
    return True


def start_managed_audio_recovery(context: Any) -> ManagedGuitarixRecovery | None:
    """Register one recovery service in a BackendContext lifecycle."""

    if not _env_bool("ARTEMIS_GUITARIX_SERVICE_MANAGED", False):
        return None
    if not _env_bool("HOUSTON_MANAGED_AUDIO_RECOVERY", True):
        return None
    service_key = "managed-guitarix-recovery"
    with context.runtime_services_lock:
        existing = context.runtime_services.get(service_key)
        if isinstance(existing, ManagedGuitarixRecovery):
            return existing
        from models.objects.base.lib.pytarix.models.pedals.rpc.gtx import clear_shared_socket

        worker = ManagedGuitarixRecovery(
            lambda identities, cancel_event: recover_context_audio(
                context,
                identities,
                cancel_event,
            ),
            cancel_active=clear_shared_socket,
            poll_interval=_env_float("HOUSTON_RECOVERY_POLL_SECONDS", 1.0, 0.25, 10.0),
            stable_samples=max(1, min(10, _env_int("HOUSTON_RECOVERY_STABLE_SAMPLES", 2))),
            max_attempts=max(1, min(10, _env_int("HOUSTON_RECOVERY_MAX_ATTEMPTS", 5))),
            initial_backoff=_env_float("HOUSTON_RECOVERY_INITIAL_BACKOFF_SECONDS", 0.5, 0.1, 10.0),
            maximum_backoff=_env_float("HOUSTON_RECOVERY_MAX_BACKOFF_SECONDS", 8.0, 0.1, 60.0),
            shutdown_timeout=_env_float(
                "HOUSTON_RECOVERY_SHUTDOWN_TIMEOUT_SECONDS",
                3.0,
                0.25,
                10.0,
            ),
        )
        context.runtime_services[service_key] = worker
    worker.start()
    return worker
