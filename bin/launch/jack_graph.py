#!/usr/bin/env python3
"""JACK graph helpers for Houston's dual Guitarix audio path."""

from __future__ import annotations

import argparse
import ctypes
import ctypes.util
from contextlib import contextmanager, ExitStack
import os
import re
import shutil
import subprocess
import threading
import time
from dataclasses import dataclass
from typing import Any, Iterable


DEFAULT_CAPTURE_CANDIDATES = ("system:capture_1", "system:capture_2")
DEFAULT_PLAYBACK_CANDIDATES = ("system:playback_1", "system:playback_2")
DEFAULT_GUITARIX_INSTANCE_NAMES = ("houston_vl1", "houston_vl2")
DEFAULT_METER_INSTANCE_NAMES = ("houston_meter_pre", "houston_meter_post")


class JackGraphError(RuntimeError):
    """Raised when a JACK graph operation cannot be completed."""


JACK_NO_START_SERVER = 0x01
JACK_PORT_IS_INPUT = 0x01
JACK_PORT_IS_OUTPUT = 0x02


class _LibJackBindings:
    """Small ctypes surface for graph-only JACK operations.

    The control client is deliberately never activated and owns no ports, so
    it does not add another audio callback to the realtime process graph.
    """

    def __init__(self, library: Any | None = None) -> None:
        if library is None:
            library_name = ctypes.util.find_library("jack") or "libjack.so.0"
            try:
                library = ctypes.CDLL(library_name, use_errno=True)
            except OSError as exc:
                raise JackGraphError(f"Could not load JACK client library: {exc}") from exc
        self._library = library
        self._configure_signatures()

    def _configure_signatures(self) -> None:
        library = self._library
        # jack_client_open is variadic. Declaring its three fixed arguments is
        # required for the correct ABI on aarch64; JackNoStartServer consumes
        # no optional arguments.
        library.jack_client_open.argtypes = [
            ctypes.c_char_p,
            ctypes.c_uint,
            ctypes.POINTER(ctypes.c_uint),
        ]
        library.jack_client_open.restype = ctypes.c_void_p
        library.jack_get_buffer_size.argtypes = [ctypes.c_void_p]
        library.jack_get_buffer_size.restype = ctypes.c_uint
        library.jack_set_buffer_size.argtypes = [ctypes.c_void_p, ctypes.c_uint]
        library.jack_set_buffer_size.restype = ctypes.c_int
        library.jack_client_close.argtypes = [ctypes.c_void_p]
        library.jack_client_close.restype = ctypes.c_int
        library.jack_get_ports.argtypes = [
            ctypes.c_void_p,
            ctypes.c_char_p,
            ctypes.c_char_p,
            ctypes.c_ulong,
        ]
        library.jack_get_ports.restype = ctypes.POINTER(ctypes.c_char_p)
        library.jack_port_by_name.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
        library.jack_port_by_name.restype = ctypes.c_void_p
        library.jack_port_flags.argtypes = [ctypes.c_void_p]
        library.jack_port_flags.restype = ctypes.c_int
        library.jack_port_get_all_connections.argtypes = [
            ctypes.c_void_p,
            ctypes.c_void_p,
        ]
        library.jack_port_get_all_connections.restype = ctypes.POINTER(ctypes.c_char_p)
        library.jack_port_connected_to.argtypes = [
            ctypes.c_void_p,
            ctypes.c_char_p,
        ]
        library.jack_port_connected_to.restype = ctypes.c_int
        library.jack_connect.argtypes = [
            ctypes.c_void_p,
            ctypes.c_char_p,
            ctypes.c_char_p,
        ]
        library.jack_connect.restype = ctypes.c_int
        library.jack_disconnect.argtypes = library.jack_connect.argtypes
        library.jack_disconnect.restype = ctypes.c_int
        library.jack_free.argtypes = [ctypes.c_void_p]
        library.jack_free.restype = None

    @staticmethod
    def _encode(value: str) -> bytes:
        text = str(value or "").strip()
        if not text or "\0" in text:
            raise JackGraphError(f"Invalid JACK port or client name: {value!r}")
        return text.encode("utf-8")

    def _decode_array(self, values: Any) -> tuple[str, ...]:
        if not values:
            return ()
        decoded: list[str] = []
        try:
            index = 0
            while values[index]:
                decoded.append(values[index].decode("utf-8", errors="strict"))
                index += 1
        finally:
            self._library.jack_free(ctypes.cast(values, ctypes.c_void_p))
        return tuple(decoded)

    def open_client(self, name: str) -> Any:
        status = ctypes.c_uint(0)
        client = self._library.jack_client_open(
            self._encode(name),
            JACK_NO_START_SERVER,
            ctypes.byref(status),
        )
        if not client:
            raise JackGraphError(
                "Could not open JACK graph control client "
                f"(status=0x{status.value:x})."
            )
        return client

    def buffer_size(self, client: Any) -> int:
        return int(self._library.jack_get_buffer_size(client))

    def set_buffer_size(self, client: Any, frames: int) -> int:
        return int(self._library.jack_set_buffer_size(client, frames))

    def close_client(self, client: Any) -> int:
        return int(self._library.jack_client_close(client))

    def port_names(self, client: Any) -> tuple[str, ...]:
        values = self._library.jack_get_ports(client, None, None, 0)
        return self._decode_array(values)

    def port(self, client: Any, port_name: str) -> Any:
        return self._library.jack_port_by_name(client, self._encode(port_name))

    def port_flags(self, client: Any, port_name: str) -> int | None:
        port = self.port(client, port_name)
        return int(self._library.jack_port_flags(port)) if port else None

    def connections(self, client: Any, port_name: str) -> tuple[str, ...]:
        port = self.port(client, port_name)
        if not port:
            raise JackGraphError(f"JACK port disappeared while reading graph: {port_name}")
        values = self._library.jack_port_get_all_connections(client, port)
        return self._decode_array(values)

    def connected_to(self, client: Any, source_port: str, target_port: str) -> bool:
        source = self.port(client, source_port)
        if not source:
            return False
        return bool(
            self._library.jack_port_connected_to(
                source,
                self._encode(target_port),
            )
        )

    def connect(self, client: Any, source_port: str, target_port: str) -> int:
        return int(
            self._library.jack_connect(
                client,
                self._encode(source_port),
                self._encode(target_port),
            )
        )

    def disconnect(self, client: Any, source_port: str, target_port: str) -> int:
        return int(self._library.jack_disconnect(client, self._encode(source_port), self._encode(target_port)))


class FastJackGraphClient:
    """Persistent, inactive libjack client for low-overhead graph restoration."""

    def __init__(
        self,
        *,
        bindings: Any | None = None,
        client_name: str = "houston_graph_ctl",
        monotonic: Any = time.perf_counter,
    ) -> None:
        self._bindings = bindings if bindings is not None else _LibJackBindings()
        self._monotonic = monotonic
        self._lock = threading.RLock()
        self._client = self._bindings.open_client(client_name)

    def close(self) -> None:
        with self._lock:
            client, self._client = self._client, None
            if client is not None:
                self._bindings.close_client(client)

    def __enter__(self) -> FastJackGraphClient:
        return self

    def __exit__(self, *_args: Any) -> None:
        self.close()

    def _require_client(self) -> Any:
        if self._client is None:
            raise JackGraphError("JACK graph control client is closed.")
        return self._client

    def connection_map(self) -> dict[str, list[str]]:
        """Read live peers, including unconnected ports, using this client."""
        with self._lock:
            client = self._require_client()
            peers = {}
            for port in self._bindings.port_names(client):
                try:
                    peers[port] = list(self._bindings.connections(client, port))
                except JackGraphError:
                    if port in self._bindings.port_names(client):
                        raise
                    # A utility or another JACK client removed this port
                    # after enumeration. It is absent from the live graph.
            return peers

    @staticmethod
    def _normalise_routes(
        routes: Iterable[tuple[str, str]],
    ) -> tuple[tuple[str, str], ...]:
        normalised: set[tuple[str, str]] = set()
        for raw_source, raw_target in routes:
            source = str(raw_source or "").strip()
            target = str(raw_target or "").strip()
            if not source or not target or source == target:
                raise JackGraphError(
                    f"Invalid JACK connection route: {raw_source!r} -> {raw_target!r}"
                )
            normalised.add((source, target))
        return tuple(sorted(normalised))

    def _managed_routes(
        self,
        client: Any,
        ports: tuple[str, ...],
    ) -> tuple[tuple[str, str], ...]:
        chains = discover_guitarix_chains(ports)[:2]
        managed_clients = {
            chain_client
            for chain in chains
            for chain_client in (chain.amp_client, chain.fx_client)
        }
        passive_meter_clients = set(meter_instance_names())
        split_inputs = {port for chain in chains for port in (chain.split_in, chain.post_return)}
        if len(chains) < 2:
            raise JackGraphError("Could not find both managed Guitarix JACK chains.")

        flags: dict[str, int] = {}

        def flags_for(port_name: str) -> int:
            if port_name not in flags:
                value = self._bindings.port_flags(client, port_name)
                if value is None:
                    raise JackGraphError(
                        f"JACK port disappeared while reading graph: {port_name}"
                    )
                flags[port_name] = int(value)
            return flags[port_name]

        routes: set[tuple[str, str]] = set()
        for port_name in ports:
            if _client_name(port_name) not in managed_clients or port_name in split_inputs:
                continue
            port_flags = flags_for(port_name)
            for peer_name in self._bindings.connections(client, port_name):
                # Houston's level meters are passive, parallel taps rather
                # than part of the restorable Guitarix signal path. They must
                # remain connected while preset activation verifies that the
                # six managed audio routes are exact.
                if _client_name(peer_name) in passive_meter_clients or peer_name in split_inputs:
                    continue
                peer_flags = flags_for(peer_name)
                if (
                    port_flags & JACK_PORT_IS_OUTPUT
                    and peer_flags & JACK_PORT_IS_INPUT
                ):
                    routes.add((port_name, peer_name))
                elif (
                    peer_flags & JACK_PORT_IS_OUTPUT
                    and port_flags & JACK_PORT_IS_INPUT
                ):
                    routes.add((peer_name, port_name))
                else:
                    raise JackGraphError(
                        "Could not determine JACK route direction: "
                        f"{port_name} <-> {peer_name}"
                    )
        return tuple(sorted(routes))

    def set_split_taps(self, taps: dict[int, tuple[str, ...]], *, parallel_buses=False) -> set[int]:
        """Reconcile only the dedicated split ports. Remove old edges before reversing a cable."""
        with self._lock:
            client = self._require_client()
            ports = set(self._bindings.port_names(client))
            chains = {i + 1: chain for i, chain in _routed_guitarix_chains(ports)}
            captures = _capture_ports(ports)
            receivers = {i for i, chain in chains.items() if chain.split_in in ports}
            inputs = {port for chain in chains.values() for port in (chain.split_in, chain.post_return) if port in ports}
            pipeline = (len(chains) == 2 and
                        all(chain.post_return in ports and chain.post_send in ports for chain in chains.values()) and
                        self._bindings.buffer_size(client) == 32)
            desired = set()
            for target, points in taps.items():
                source = 3 - target
                if target not in receivers or source not in chains:
                    raise JackGraphError(f"VL{target} split input unavailable. Install the matching Guitarix build.")
                buffered = pipeline and "post" in points
                destination = chains[target].post_return if buffered else chains[target].split_in
                if "pre" in points:
                    desired.add((captures[min(source - 1, len(captures) - 1)], destination))
                if "post" in points:
                    # On separate analogue buses, delay the source DAC as well so
                    # the two returns stay aligned. In series it feeds the next ADC.
                    output = chains[source].post_send if buffered and parallel_buses else chains[source].fx_out_l
                    desired.add((output, destination))

            def connections():
                return {(peer, port) for port in inputs for peer in self._bindings.connections(client, port)}

            current = connections()
            for source, target in sorted(current - desired):
                if self._bindings.disconnect(client, source, target) and self._bindings.connected_to(client, source, target):
                    raise JackGraphError(f"Could not disconnect {source} from {target}")
            for source, target in sorted(desired - current):
                if self._bindings.connect(client, source, target) and not self._bindings.connected_to(client, source, target):
                    raise JackGraphError(f"Could not connect {source} to {target}")
            # JACK2 can publish the new graph a cycle after connect/disconnect
            # returns. The usual successful read has no sleep on the switch path.
            deadline = self._monotonic() + 0.020
            while connections() != desired:
                if self._monotonic() >= deadline:
                    raise JackGraphError("Virtual split connections did not match the preset")
                time.sleep(0.001)
            return receivers

    @contextmanager
    def _recording_period(self, client: Any):
        """Borrow a larger period while the DACs are isolated. Never persist it."""
        original = self._bindings.buffer_size(client)
        if original <= 0:
            raise JackGraphError("Could not read the current JACK buffer size.")
        if original >= 256:
            yield
            return
        # This lease owns the graph and the caller serializes audio recovery.
        # The synchronous call can fail after changing the server. Check the
        # live period on both paths, including partial setup and cancellation.
        try:
            result = self._bindings.set_buffer_size(client, 256)
            if result or self._bindings.buffer_size(client) != 256:
                raise JackGraphError("Could not switch JACK to 256 frames for recording.")
            yield
        finally:
            for attempt in range(3):
                if self._bindings.buffer_size(client) == original:
                    break
                if attempt:
                    time.sleep(0.05)
                self._bindings.set_buffer_size(client, original)
            if self._bindings.buffer_size(client) != original:
                raise JackGraphError(f"Could not restore JACK to {original} frames after recording.")

    @contextmanager
    def capture_codec_ports(self, *, include_input=False, model_return=False, recording=False):
        """Lease the V1 DAC and V2 ADC, silencing both normal DAC returns."""
        with self._lock, ExitStack() as restore:
            client = self._require_client()
            ports = set(self._bindings.port_names(client))
            playbacks = _playback_ports(ports)
            captures = _capture_ports(ports)
            if (len(set(playbacks)) != 2 or len(set(captures)) != 2
                    or not set(playbacks + captures) <= ports):
                raise JackGraphError("Capture requires two distinct codec inputs and outputs.")

            def reconnect(source, target):
                if self._bindings.connect(client, source, target) and not self._bindings.connected_to(client, source, target):
                    raise JackGraphError(f"Could not restore {source} to {target} after capture.")

            for target in playbacks:
                for source in self._bindings.connections(client, target):
                    restore.callback(reconnect, source, target)
                    if self._bindings.disconnect(client, source, target) and self._bindings.connected_to(client, source, target):
                        raise JackGraphError(f"Could not isolate {target} for capture.")
            if recording:
                # LIFO restores the period before reconnecting either speaker.
                restore.enter_context(self._recording_period(client))
            source = captures[1]
            if model_return:
                primary = dict(_routed_guitarix_chains(ports)).get(0)
                if not primary or not self._bindings.connected_to(client, captures[0], primary.amp_in):
                    raise JackGraphError("The VL1 guitar input is unavailable for comparison.")
                model_output = primary.fx_out_l
            routes = (playbacks[0], source, playbacks[1])
            if include_input:
                routes += (captures[0],)
            yield routes + (model_output,) if model_return else routes

    def snapshot_managed_guitarix_routes(self) -> tuple[tuple[str, str], ...]:
        """Capture every managed edge after proving both signal paths complete."""

        with self._lock:
            client = self._require_client()
            ports = self._bindings.port_names(client)
            routes = self._managed_routes(client, ports)
            required = set(self._normalise_routes(dual_guitarix_routes(ports)))
            if len(required) < 6:
                raise JackGraphError(
                    "Could not derive all six mandatory Guitarix JACK routes."
                )
            missing = tuple(sorted(required.difference(routes)))
            if missing:
                details = ", ".join(
                    f"{source} -> {target}" for source, target in missing
                )
                raise JackGraphError(
                    f"Guitarix JACK graph is missing mandatory routes: {details}"
                )
            return routes

    def default_houston_routes(self) -> tuple[tuple[str, str], ...]:
        """Derive Houston's canonical routes when an inactive graph is empty.

        This is used after Houston itself restarts while Guitarix's JACK clients
        remain intentionally inactive. Their ports still exist, but JACK has
        discarded the prior connections so there is nothing left to snapshot.
        """

        with self._lock:
            ports = self._bindings.port_names(self._require_client())
            # Meter inputs are connected independently by the audio launcher
            # and are deliberately outside the retained/restored Guitarix
            # graph. Keeping them here would make exact managed-route
            # verification impossible whenever the meter clients are live.
            routes = dual_guitarix_routes(ports)
            if len(discover_guitarix_chains(ports)) < 2 or len(routes) < 6:
                raise JackGraphError(
                    "Could not derive both canonical Guitarix JACK chains."
                )
            return self._normalise_routes(routes)

    def restore_routes_fast(
        self,
        routes: Iterable[tuple[str, str]],
        *,
        timeout_seconds: float = 0.25,
    ) -> dict[str, Any]:
        """Restore routes directly through libjack and verify every edge once."""

        requested = self._normalise_routes(routes)
        timeout = max(0.02, min(2.0, float(timeout_seconds)))
        with self._lock:
            client = self._require_client()
            started_at = self._monotonic()
            deadline = started_at + timeout

            # Validate all endpoints and direction before changing any graph
            # state, avoiding a partial route caused by an obvious stale port.
            for source_port, target_port in requested:
                source_flags = self._bindings.port_flags(client, source_port)
                target_flags = self._bindings.port_flags(client, target_port)
                if source_flags is None or target_flags is None:
                    missing = source_port if source_flags is None else target_port
                    raise JackGraphError(f"Required JACK port is unavailable: {missing}")
                if not source_flags & JACK_PORT_IS_OUTPUT:
                    raise JackGraphError(f"JACK source port is not an output: {source_port}")
                if not target_flags & JACK_PORT_IS_INPUT:
                    raise JackGraphError(f"JACK target port is not an input: {target_port}")

            return_codes: dict[tuple[str, str], int] = {}
            for source_port, target_port in requested:
                if self._monotonic() >= deadline:
                    raise JackGraphError(
                        f"JACK graph restore exceeded {timeout:.3f} seconds."
                    )
                return_codes[(source_port, target_port)] = self._bindings.connect(
                    client,
                    source_port,
                    target_port,
                )

            actual = set(
                self._managed_routes(
                    client,
                    self._bindings.port_names(client),
                )
            )
            missing = tuple(sorted(set(requested).difference(actual)))
            unexpected = tuple(sorted(actual.difference(requested)))
            elapsed_ms = round((self._monotonic() - started_at) * 1000.0, 3)
            if missing or unexpected:
                details = "; ".join(
                    [
                        *(
                            f"missing {source} -> {target} "
                            f"(rc={return_codes[(source, target)]})"
                            for source, target in missing
                        ),
                        *(
                            f"unexpected {source} -> {target}"
                            for source, target in unexpected
                        ),
                    ]
                )
                raise JackGraphError(
                    f"JACK graph restore was not exact: {details}"
                )
            if self._monotonic() >= deadline:
                raise JackGraphError(
                    f"JACK graph verification exceeded {timeout:.3f} seconds."
                )
            return {
                "requested": len(requested),
                "connected": len(requested),
                "added": sum(1 for result in return_codes.values() if result == 0),
                "alreadyConnected": sum(
                    1 for result in return_codes.values() if result != 0
                ),
                "missing": (),
                "unexpected": (),
                "elapsedMs": elapsed_ms,
            }

    def verify_routes_exact(
        self,
        routes: Iterable[tuple[str, str]],
        *,
        timeout_seconds: float = 0.25,
    ) -> dict[str, Any]:
        """Verify a retained managed graph without issuing connect calls."""

        requested = self._normalise_routes(routes)
        timeout = max(0.02, min(2.0, float(timeout_seconds)))
        with self._lock:
            client = self._require_client()
            started_at = self._monotonic()
            actual = set(
                self._managed_routes(
                    client,
                    self._bindings.port_names(client),
                )
            )
            missing = tuple(sorted(set(requested).difference(actual)))
            unexpected = tuple(sorted(actual.difference(requested)))
            elapsed_ms = round((self._monotonic() - started_at) * 1000.0, 3)
            if missing or unexpected:
                details = "; ".join(
                    [
                        *(
                            f"missing {source} -> {target}"
                            for source, target in missing
                        ),
                        *(
                            f"unexpected {source} -> {target}"
                            for source, target in unexpected
                        ),
                    ]
                )
                raise JackGraphError(
                    f"JACK graph verification was not exact: {details}"
                )
            if self._monotonic() >= started_at + timeout:
                raise JackGraphError(
                    f"JACK graph verification exceeded {timeout:.3f} seconds."
                )
            return {
                "requested": len(requested),
                "connected": len(requested),
                "missing": (),
                "unexpected": (),
                "elapsedMs": elapsed_ms,
            }


def snapshot_managed_guitarix_routes(
    graph_client: FastJackGraphClient | None = None,
) -> tuple[tuple[str, str], ...]:
    """Capture managed routes with a supplied persistent or temporary client."""

    if graph_client is not None:
        return graph_client.snapshot_managed_guitarix_routes()
    with FastJackGraphClient() as temporary:
        return temporary.snapshot_managed_guitarix_routes()


def restore_routes_fast(
    routes: Iterable[tuple[str, str]],
    *,
    graph_client: FastJackGraphClient | None = None,
    timeout_seconds: float = 0.25,
) -> dict[str, Any]:
    """Restore routes with a supplied persistent or temporary libjack client."""

    if graph_client is not None:
        return graph_client.restore_routes_fast(
            routes,
            timeout_seconds=timeout_seconds,
        )
    with FastJackGraphClient() as temporary:
        return temporary.restore_routes_fast(
            routes,
            timeout_seconds=timeout_seconds,
        )


@dataclass(frozen=True)
class GuitarixChain:
    """A paired Guitarix amp/fx JACK client."""

    suffix: str
    amp_client: str
    fx_client: str

    @property
    def amp_in(self) -> str:
        return f"{self.amp_client}:in_0"

    @property
    def amp_out(self) -> str:
        return f"{self.amp_client}:out_0"

    @property
    def split_in(self) -> str:
        return f"{self.amp_client}:split_in"

    @property
    def post_return(self) -> str:
        return f"{self.fx_client}:post_return"

    @property
    def post_send(self) -> str:
        return f"{self.fx_client}:post_send"

    @property
    def fx_in(self) -> str:
        return f"{self.fx_client}:in_0"

    @property
    def fx_out_l(self) -> str:
        return f"{self.fx_client}:out_0"

    @property
    def fx_out_r(self) -> str:
        return f"{self.fx_client}:out_1"


def _run(command: list[str], *, timeout: float = 2.0) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env["JACK_NO_START_SERVER"] = "1"
    return subprocess.run(
        command,
        check=False,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        timeout=max(0.1, float(timeout)),
        env=env,
    )


def _require_tool(name: str) -> str:
    resolved = shutil.which(name)
    if not resolved:
        raise JackGraphError(f"Required JACK tool is unavailable: {name}")
    return resolved


def jack_server_running() -> bool:
    try:
        _require_tool("jack_lsp")
        result = _run(["jack_lsp"], timeout=0.8)
    except (JackGraphError, OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0


def request_buffer_size(nframes: int) -> bool:
    if os.getenv("ARTEMIS_JACK_SERVICE_MANAGED", "").strip().lower() in {"1", "true", "yes", "on"}:
        return False
    try:
        _require_tool("jack_bufsize")
        result = _run(["jack_bufsize", str(max(1, int(nframes)))], timeout=2.0)
    except (JackGraphError, OSError, subprocess.TimeoutExpired, ValueError):
        return False
    return result.returncode == 0


def list_ports() -> list[str]:
    _require_tool("jack_lsp")
    try:
        result = _run(["jack_lsp"], timeout=2.0)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise JackGraphError(f"Could not list JACK ports: {exc}") from exc
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip()
        raise JackGraphError(detail or "Could not list JACK ports.")
    return [line.strip() for line in result.stdout.splitlines() if line.strip()]


def connection_map() -> dict[str, list[str]]:
    _require_tool("jack_lsp")
    try:
        result = _run(["jack_lsp", "-c"], timeout=2.0)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise JackGraphError(f"Could not list JACK connections: {exc}") from exc
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip()
        raise JackGraphError(detail or "Could not list JACK connections.")

    mapping: dict[str, list[str]] = {}
    current_port = ""
    for raw_line in result.stdout.splitlines():
        if not raw_line.strip():
            continue
        if raw_line[:1].isspace():
            if current_port:
                mapping.setdefault(current_port, []).append(raw_line.strip())
            continue
        current_port = raw_line.strip()
        mapping.setdefault(current_port, [])
    return mapping


def port_exists(port_name: str, ports: Iterable[str] | None = None) -> bool:
    available = set(ports if ports is not None else list_ports())
    return str(port_name or "").strip() in available


def connection_exists(source_port: str, target_port: str) -> bool:
    mapping = connection_map()
    return (
        target_port in mapping.get(source_port, [])
        or source_port in mapping.get(target_port, [])
    )


def connect_if_needed(source_port: str, target_port: str) -> None:
    if connection_exists(source_port, target_port):
        return
    _require_tool("jack_connect")
    try:
        result = _run(["jack_connect", source_port, target_port], timeout=2.0)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise JackGraphError(f"Could not connect {source_port} -> {target_port}: {exc}") from exc
    if result.returncode != 0 and not connection_exists(source_port, target_port):
        detail = (result.stderr or result.stdout or "").strip()
        raise JackGraphError(detail or f"Could not connect {source_port} -> {target_port}.")


def disconnect_if_needed(source_port: str, target_port: str) -> None:
    if not connection_exists(source_port, target_port):
        return
    _require_tool("jack_disconnect")
    errors: list[str] = []
    for command in (
        ["jack_disconnect", source_port, target_port],
        ["jack_disconnect", target_port, source_port],
    ):
        try:
            result = _run(command, timeout=2.0)
        except (OSError, subprocess.TimeoutExpired) as exc:
            errors.append(str(exc))
            continue
        if result.returncode == 0 or not connection_exists(source_port, target_port):
            return
        errors.append((result.stderr or result.stdout or "").strip())
    detail = "; ".join(error for error in errors if error).strip()
    raise JackGraphError(detail or f"Could not disconnect {source_port} -> {target_port}.")


def _client_name(port_name: str) -> str:
    return str(port_name).split(":", 1)[0]


def guitarix_instance_names() -> tuple[str, str]:
    """Return the JACK instance names Houston assigns to VL1 and VL2."""
    primary = os.getenv("HOUSTON_GUITARIX_JACK_NAME_A", DEFAULT_GUITARIX_INSTANCE_NAMES[0]).strip()
    secondary = os.getenv("HOUSTON_GUITARIX_JACK_NAME_B", DEFAULT_GUITARIX_INSTANCE_NAMES[1]).strip()
    return (
        primary or DEFAULT_GUITARIX_INSTANCE_NAMES[0],
        secondary or DEFAULT_GUITARIX_INSTANCE_NAMES[1],
    )


def meter_instance_names() -> tuple[str, str]:
    """Return the exact JACK client names for the pre/post passive meters."""
    pre = os.getenv("HOUSTON_METER_JACK_NAME_PRE", DEFAULT_METER_INSTANCE_NAMES[0]).strip()
    post = os.getenv("HOUSTON_METER_JACK_NAME_POST", DEFAULT_METER_INSTANCE_NAMES[1]).strip()
    return (
        pre or DEFAULT_METER_INSTANCE_NAMES[0],
        post or DEFAULT_METER_INSTANCE_NAMES[1],
    )


def _chain_for_instance_name(instance_name: str, available: set[str]) -> GuitarixChain | None:
    base_name = str(instance_name or "").strip()
    if not base_name:
        return None
    amp_client = f"{base_name}_amp"
    fx_client = f"{base_name}_fx"
    if f"{amp_client}:in_0" not in available or f"{fx_client}:in_0" not in available:
        return None
    return GuitarixChain(suffix=base_name, amp_client=amp_client, fx_client=fx_client)


def _suffix_for_client(client_name: str, base_name: str) -> str | None:
    if client_name == base_name:
        return ""
    for separator in ("-", "_"):
        prefix = f"{base_name}{separator}"
        if client_name.startswith(prefix):
            return client_name[len(prefix) :]
    return None


def discover_guitarix_chains(ports: Iterable[str] | None = None) -> list[GuitarixChain]:
    available = sorted(set(ports if ports is not None else list_ports()))
    available_set = set(available)
    chains: list[GuitarixChain] = []
    seen_clients: set[tuple[str, str]] = set()

    for instance_name in guitarix_instance_names():
        chain = _chain_for_instance_name(instance_name, available_set)
        if chain is None:
            continue
        key = (chain.amp_client, chain.fx_client)
        if key in seen_clients:
            continue
        seen_clients.add(key)
        chains.append(chain)

    amp_clients: dict[str, str] = {}
    fx_clients: dict[str, str] = {}

    for port_name in available:
        client = _client_name(port_name)
        amp_suffix = _suffix_for_client(client, "gx_head_amp")
        if amp_suffix is not None and port_name == f"{client}:in_0":
            amp_clients.setdefault(amp_suffix, client)
            continue
        fx_suffix = _suffix_for_client(client, "gx_head_fx")
        if fx_suffix is not None and port_name == f"{client}:in_0":
            fx_clients.setdefault(fx_suffix, client)

    legacy_chains = [
        GuitarixChain(suffix=suffix, amp_client=amp_client, fx_client=fx_clients[suffix])
        for suffix, amp_client in amp_clients.items()
        if suffix in fx_clients
    ]
    for chain in sorted(legacy_chains, key=lambda chain: (chain.suffix != "", chain.suffix)):
        key = (chain.amp_client, chain.fx_client)
        if key in seen_clients:
            continue
        seen_clients.add(key)
        chains.append(chain)
    return chains


def _first_existing_port(candidates: Iterable[str], available: set[str], fallback: str) -> str:
    for candidate in candidates:
        if candidate in available:
            return candidate
    return fallback


def _env_enabled(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on", "enabled"}


def _stereo_port_sort_key(port_name: str) -> tuple[int, str]:
    lowered = port_name.lower()
    if lowered.endswith("_fl") or lowered.endswith("_1"):
        return (0, port_name)
    if lowered.endswith("_fr") or lowered.endswith("_2"):
        return (1, port_name)
    return (2, port_name)


def _device_ports(available: set[str], direction: str, tokens: tuple[str, ...]) -> list[str]:
    token = f":{direction}_"
    return sorted(
        [
            port
            for port in available
            if token in port.lower() and all(search_token in port.lower() for search_token in tokens)
        ],
        key=_stereo_port_sort_key,
    )


def _tascam_ports(available: set[str], direction: str) -> list[str]:
    return _device_ports(available, direction, ("us-1x2",))


def _fiio_btr5_ports(available: set[str], direction: str) -> list[str]:
    return _device_ports(available, direction, ("fiio btr5", "analog stereo"))


def _single_capture_port(available: set[str]) -> str | None:
    configured = os.getenv("HOUSTON_JACK_SINGLE_CAPTURE_PORT", "").strip()
    if configured:
        return configured
    detected_tascam_ports = _tascam_ports(available, "capture")
    for port in detected_tascam_ports:
        lowered = port.lower()
        if lowered.endswith("_fr") or lowered.endswith("_2"):
            return port
    return detected_tascam_ports[0] if detected_tascam_ports else None


def _capture_ports(available: set[str]) -> list[str]:
    requested = [
        value.strip()
        for value in os.getenv("HOUSTON_JACK_CAPTURE_PORTS", "").split(",")
        if value.strip()
    ]
    explicit_port_envs = [
        os.getenv(f"HOUSTON_JACK_CAPTURE_PORT_{index + 1}", "").strip()
        for index in range(len(DEFAULT_CAPTURE_CANDIDATES))
    ]
    explicit_capture_routing = bool(requested or any(explicit_port_envs))
    detected_tascam_ports = _tascam_ports(available, "capture")
    single_capture_port = (
        _single_capture_port(available)
        if not explicit_capture_routing and _env_enabled("HOUSTON_JACK_SINGLE_INPUT", True)
        else None
    )
    captures: list[str] = []
    for index, fallback in enumerate(DEFAULT_CAPTURE_CANDIDATES):
        env_name = f"HOUSTON_JACK_CAPTURE_PORT_{index + 1}"
        candidates = []
        if index < len(requested):
            candidates.append(requested[index])
        if os.getenv(env_name, "").strip():
            candidates.append(os.getenv(env_name, "").strip())
        if single_capture_port:
            candidates.append(single_capture_port)
        elif index < len(detected_tascam_ports):
            candidates.append(detected_tascam_ports[index])
        candidates.append(fallback)
        captures.append(_first_existing_port(candidates, available, fallback))
    return captures


def _playback_ports(available: set[str]) -> list[str]:
    requested = [
        value.strip()
        for value in os.getenv("HOUSTON_JACK_PLAYBACK_PORTS", "").split(",")
        if value.strip()
    ]
    detected_playback_ports = _fiio_btr5_ports(available, "playback") or _tascam_ports(available, "playback")
    playbacks: list[str] = []
    for index, fallback in enumerate(DEFAULT_PLAYBACK_CANDIDATES):
        env_name = f"HOUSTON_JACK_PLAYBACK_PORT_{index + 1}"
        candidates = []
        if index < len(requested):
            candidates.append(requested[index])
        if os.getenv(env_name, "").strip():
            candidates.append(os.getenv(env_name, "").strip())
        if index < len(detected_playback_ports):
            candidates.append(detected_playback_ports[index])
        candidates.append(fallback)
        playbacks.append(_first_existing_port(candidates, available, fallback))
    return playbacks


def _routed_guitarix_chains(available: set[str]) -> list[tuple[int, GuitarixChain]]:
    # Rev-E V1 is codec channel 0 (JACK 1), V2 is codec channel 1 (JACK 2).
    # Retain that identity even while only one named chain is visible at startup.
    chains = discover_guitarix_chains(available)[:2]
    vl1_name, vl2_name = guitarix_instance_names()
    channel_by_clients = {
        (f"{vl1_name}_amp", f"{vl1_name}_fx"): 0,
        (f"{vl2_name}_amp", f"{vl2_name}_fx"): 1,
    }
    routed: list[tuple[int, GuitarixChain]] = []
    remaining: list[GuitarixChain] = []
    for chain in chains:
        channel_index = channel_by_clients.get((chain.amp_client, chain.fx_client))
        if channel_index is None:
            remaining.append(chain)
        else:
            routed.append((channel_index, chain))

    used_indices = {index for index, _chain in routed}
    free_indices = [index for index in range(2) if index not in used_indices]
    routed.extend(zip(free_indices, remaining))
    return sorted(routed, key=lambda item: item[0])


def dual_guitarix_routes(ports: Iterable[str] | None = None) -> tuple[tuple[str, str], ...]:
    available = set(ports if ports is not None else list_ports())
    chains = _routed_guitarix_chains(available)
    captures = _capture_ports(available)
    playbacks = _playback_ports(available)

    routes: list[tuple[str, str]] = []
    for index, chain in chains:
        capture = captures[min(index, len(captures) - 1)]
        playback = playbacks[min(index, len(playbacks) - 1)]
        routes.extend(
            [
                (capture, chain.amp_in),
                (chain.amp_out, chain.fx_in),
                (chain.fx_out_l, playback),
            ]
        )
    return tuple(routes)


def meter_tap_routes(ports: Iterable[str] | None = None) -> tuple[tuple[str, str], ...]:
    """Build parallel pre/post meter taps without inserting a meter in the signal path."""
    available = set(ports if ports is not None else list_ports())
    captures = _capture_ports(available)
    routed_chains = _routed_guitarix_chains(available)
    pre_name, post_name = meter_instance_names()
    pre_inputs = (f"{pre_name}:post_in_l", f"{pre_name}:post_in_r")
    post_inputs = (f"{post_name}:post_in_l", f"{post_name}:post_in_r")

    routes: list[tuple[str, str]] = []
    for index, meter_input in enumerate(pre_inputs):
        if meter_input in available and captures:
            routes.append((captures[min(index, len(captures) - 1)], meter_input))

    for index, chain in routed_chains:
        if index < len(post_inputs) and post_inputs[index] in available:
            routes.append((chain.fx_out_l, post_inputs[index]))
    return tuple(routes)


def houston_audio_routes(ports: Iterable[str] | None = None) -> tuple[tuple[str, str], ...]:
    available = tuple(ports if ports is not None else list_ports())
    return (*dual_guitarix_routes(available), *meter_tap_routes(available))


def _connection_key(source_port: str, target_port: str) -> tuple[str, str]:
    return tuple(sorted((source_port, target_port)))


def _managed_guitarix_ports(ports: Iterable[str]) -> set[str]:
    available = set(ports)
    chains = _routed_guitarix_chains(available)
    managed: set[str] = set()
    for _index, chain in chains:
        managed.update(
            {
                chain.amp_in,
                chain.split_in,
                chain.post_return,
                chain.post_send,
                chain.amp_out,
                chain.fx_in,
                chain.fx_out_l,
                chain.fx_out_r,
            }
        )
    return managed


def prune_dual_guitarix_graph(routes: Iterable[tuple[str, str]], ports: Iterable[str] | None = None) -> None:
    available = set(ports if ports is not None else list_ports())
    managed_ports = _managed_guitarix_ports(available)
    desired = {_connection_key(source, target) for source, target in routes}
    seen: set[tuple[str, str]] = set()

    for source_port, targets in connection_map().items():
        for target_port in targets:
            if source_port not in managed_ports and target_port not in managed_ports:
                continue
            key = _connection_key(source_port, target_port)
            if key in seen or key in desired:
                continue
            seen.add(key)
            disconnect_if_needed(source_port, target_port)


def restore_dual_guitarix_graph(timeout_seconds: float = 5.0, cancel_event: object | None = None) -> bool:
    deadline = time.monotonic() + max(0.2, float(timeout_seconds))
    last_error = ""
    while time.monotonic() < deadline:
        if cancel_event is not None and getattr(cancel_event, "is_set")():
            return False
        try:
            ports = list_ports()
            if cancel_event is not None and getattr(cancel_event, "is_set")():
                return False
            routes = houston_audio_routes(ports)
            if len(discover_guitarix_chains(ports)) < 2:
                last_error = "waiting for two Guitarix JACK chains"
                if cancel_event is not None:
                    if getattr(cancel_event, "wait")(0.1):
                        return False
                else:
                    time.sleep(0.1)
                continue
            required = {name for route in routes for name in route}
            if not all(port_exists(port_name, ports) for port_name in required):
                last_error = "waiting for required JACK ports"
                if cancel_event is not None:
                    if getattr(cancel_event, "wait")(0.1):
                        return False
                else:
                    time.sleep(0.1)
                continue
            prune_dual_guitarix_graph(routes, ports)
            for source_port, target_port in routes:
                if cancel_event is not None and getattr(cancel_event, "is_set")():
                    return False
                connect_if_needed(source_port, target_port)
            if all(connection_exists(source, target) for source, target in routes):
                return True
        except JackGraphError as exc:
            last_error = str(exc)
        if cancel_event is not None:
            if getattr(cancel_event, "wait")(0.1):
                return False
        else:
            time.sleep(0.1)
    if last_error:
        print(last_error)
    return False


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Houston JACK graph helper")
    parser.add_argument("command", nargs="?", default="")
    parser.add_argument("command_value", nargs="?", default="")
    parser.add_argument("--request-buffer-size", type=int, default=0)
    parser.add_argument("--restore-startup-graph", action="store_true")
    parser.add_argument("--timeout-seconds", type=float, default=5.0)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    request_buffer_size_value = args.request_buffer_size
    if request_buffer_size_value <= 0 and args.command in {"request-buffer-size", "set-buffer-size"}:
        try:
            request_buffer_size_value = int(str(args.command_value).strip() or "0")
        except ValueError:
            request_buffer_size_value = 0
    if request_buffer_size_value > 0:
        return 0 if request_buffer_size(request_buffer_size_value) else 1
    if args.command == "server-running":
        return 0 if jack_server_running() else 1
    if args.restore_startup_graph or args.command == "restore-startup-graph":
        return 0 if restore_dual_guitarix_graph(args.timeout_seconds) else 1
    if args.command == "list-routes":
        for source_port, target_port in houston_audio_routes():
            print(f"{source_port} -> {target_port}")
        return 0
    return 0 if jack_server_running() else 1


if __name__ == "__main__":
    raise SystemExit(main())
