"""Lifecycle bridge for the passive Artemis Compressor monitor."""

from __future__ import annotations

import os
import platform
import shutil
import time
from pathlib import Path
from typing import Any, Callable

from plugins.native_service import NativeServiceBridge


class CompressorServiceBridge(NativeServiceBridge):
    """Start the compressor telemetry side tap only while its editor is open."""

    expected_service_name = "artemis-compressor"
    binary_env_var = "HOUSTON_COMPRESSOR_BINARY"
    service_label = "Artemis Compressor service"

    def __init__(
        self,
        workspace_root: Path,
        plugin_logs_dir: Path,
        plugin_startup_timeout_seconds: float,
        *,
        jack_list_ports: Callable[[], list[str]],
        jack_connections: Callable[[str], list[str]],
        jack_connect_if_needed: Callable[[str, str], None],
        jack_disconnect_if_needed: Callable[[str, str], None],
        source_ports: Callable[[], tuple[list[str], str]],
    ) -> None:
        super().__init__(
            workspace_root,
            plugin_logs_dir,
            plugin_startup_timeout_seconds,
            host_env_var="HOUSTON_COMPRESSOR_HOST",
            port_env_var="HOUSTON_COMPRESSOR_PORT",
            default_port=7717,
            log_filename=".compressor-service.log",
        )
        self._jack_list_ports = jack_list_ports
        self._jack_connections = jack_connections
        self._jack_connect_if_needed = jack_connect_if_needed
        self._jack_disconnect_if_needed = jack_disconnect_if_needed
        self._source_ports = source_ports

    def _input_ports(self) -> list[str]:
        candidates: list[tuple[int, str]] = []
        for port in self._jack_list_ports():
            client, separator, short_name = port.rpartition(":")
            if not separator or "artemis compressor" not in client.lower():
                continue
            if short_name.startswith("in_") and short_name[3:].isdigit():
                candidates.append((int(short_name[3:]), port))
        return [port for _index, port in sorted(candidates)]

    def apply_routing(
        self,
        source_override: tuple[list[str], str] | None = None,
    ) -> dict[str, Any]:
        inputs = self._input_ports()
        if not inputs:
            raise RuntimeError("Artemis Compressor JACK input ports are not ready.")

        sources, topology = source_override if source_override is not None else self._source_ports()
        if not sources:
            raise RuntimeError("Could not find a source for Artemis Compressor metering.")

        routed_inputs = inputs[:len(sources)] if source_override is not None else inputs
        routes: dict[str, str] = {}
        for input_port in inputs[len(routed_inputs):]:
            for existing_source in self._jack_connections(input_port):
                self._jack_disconnect_if_needed(existing_source, input_port)
        for index, input_port in enumerate(routed_inputs):
            source_port = sources[min(index, len(sources) - 1)]
            for existing_source in self._jack_connections(input_port):
                if existing_source != source_port:
                    self._jack_disconnect_if_needed(existing_source, input_port)
            self._jack_connect_if_needed(source_port, input_port)
            routes[input_port] = source_port

        return {
            "topology": topology,
            "outputInCriticalPath": False,
            "routes": routes,
            "sourcePorts": list(routes.values()),
            "inputPorts": routed_inputs,
        }

    def configure_routing(
        self,
        timeout_seconds: float = 5.0,
        *,
        source_override: tuple[list[str], str] | None = None,
    ) -> dict[str, Any]:
        deadline = time.monotonic() + max(0.5, float(timeout_seconds))
        last_error = "Artemis Compressor routing could not be configured."
        while time.monotonic() < deadline:
            try:
                return self.apply_routing(source_override=source_override)
            except Exception as exc:
                last_error = str(exc)
                time.sleep(0.1)
        raise RuntimeError(last_error)

    def _binary_candidates(self) -> list[Path]:
        explicit = os.getenv(self.binary_env_var, "").strip()
        candidates: list[Path] = []
        if explicit:
            path = Path(explicit).expanduser()
            candidates.append(path.resolve() if path.is_absolute() else (self._workspace_root / path).resolve())
        candidates.append(
            (self._workspace_root.parent / "waveforms" / "compressor" / "bin" / "Artemis Compressor").resolve()
        )
        host_arch = NativeServiceBridge._normalised_machine_name(platform.machine())
        candidates.append(
            (
                self._workspace_root.parent
                / "waveforms"
                / "compressor"
                / f"build-{host_arch}"
                / "compressor_meter_artefacts"
                / "Release"
                / "Standalone"
                / "Artemis Compressor"
            ).resolve()
        )
        return candidates

    def _launch_command(self) -> list[str]:
        binary_path = self._resolve_binary_path()
        if binary_path is None:
            raise RuntimeError(
                "Could not find Artemis Compressor. Set HOUSTON_COMPRESSOR_BINARY or place the binary at "
                "waveforms/compressor/bin/Artemis Compressor."
            )
        environment = [
            "env",
            "ARTEMIS_COMPRESSOR_HEADLESS=1",
            f"COMPRESSOR_HTTP_HOST={self._host}",
            f"COMPRESSOR_HTTP_PORT={self._port}",
        ]
        xvfb_run = shutil.which("xvfb-run")
        if xvfb_run:
            return [*environment, xvfb_run, "-a", "-s", "-screen 0 1x1x24", str(binary_path)]
        return [*environment, str(binary_path)]
