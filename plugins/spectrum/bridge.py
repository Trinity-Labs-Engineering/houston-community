"""Lifecycle bridge for the passive Artemis Spectrum analyser."""

from __future__ import annotations

import os
import shutil
import time
from pathlib import Path
from typing import Any, Callable

from plugins.native_service import NativeServiceBridge


class SpectrumServiceBridge(NativeServiceBridge):
    """Start Spectrum only while its Houston surface is open."""

    expected_service_name = "artemis-spectrum"
    binary_env_var = "HOUSTON_SPECTRUM_BINARY"
    service_label = "Artemis Spectrum service"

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
            workspace_root, plugin_logs_dir, plugin_startup_timeout_seconds,
            host_env_var="HOUSTON_SPECTRUM_HOST", port_env_var="HOUSTON_SPECTRUM_PORT",
            default_port=7716, log_filename=".spectrum-service.log",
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
            if not separator or "artemis spectrum" not in client.lower():
                continue
            if short_name.startswith("in_") and short_name[3:].isdigit():
                candidates.append((int(short_name[3:]), port))
        return [port for _index, port in sorted(candidates)]

    def _output_ports(self) -> list[str]:
        candidates: list[tuple[int, str]] = []
        for port in self._jack_list_ports():
            client, separator, short_name = port.rpartition(":")
            if not separator or "artemis spectrum" not in client.lower():
                continue
            if short_name.startswith("out_") and short_name[4:].isdigit():
                candidates.append((int(short_name[4:]), port))
        return [port for _index, port in sorted(candidates)]

    def _disconnect_outputs(self) -> list[tuple[str, str]]:
        """Keep legacy 2-out standalone builds from creating a parallel mix path."""
        disconnected: list[tuple[str, str]] = []
        for output_port in self._output_ports():
            for destination in self._jack_connections(output_port):
                self._jack_disconnect_if_needed(output_port, destination)
                disconnected.append((output_port, destination))
        return disconnected

    def apply_routing(
        self,
        source_override: tuple[list[str], str] | None = None,
    ) -> dict[str, Any]:
        inputs = self._input_ports()
        if not inputs:
            raise RuntimeError("Artemis Spectrum JACK input ports are not ready.")

        # Older deployed Spectrum standalones expose transparent output ports.
        # JACK/JUCE may auto-connect those ports to playback when the process
        # appears, duplicating the tapped signal and audibly raising a bus.
        # The analyser is a sink, so no output connection is ever valid.
        disconnected_outputs = self._disconnect_outputs()

        sources, topology = source_override if source_override is not None else self._source_ports()
        if not sources:
            raise RuntimeError("Could not find a source for Artemis Spectrum analysis.")

        routes: dict[str, str] = {}
        routed_inputs = inputs[:len(sources)] if source_override is not None else inputs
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
            "disconnectedOutputRoutes": [list(route) for route in disconnected_outputs],
        }

    def configure_routing(
        self,
        timeout_seconds: float = 5.0,
        *,
        source_override: tuple[list[str], str] | None = None,
    ) -> dict[str, Any]:
        deadline = time.monotonic() + max(0.5, float(timeout_seconds))
        last_error = "Artemis Spectrum routing could not be configured."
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
        candidates.append((self._workspace_root.parent / "waveforms" / "spectrum" / "bin" / "Artemis Spectrum").resolve())
        return candidates

    def _launch_command(self) -> list[str]:
        binary_path = self._resolve_binary_path()
        if binary_path is None:
            raise RuntimeError(
                "Could not find Artemis Spectrum. Set HOUSTON_SPECTRUM_BINARY or place the binary at "
                "waveforms/spectrum/bin/Artemis Spectrum."
            )
        environment = [
            "env",
            "ARTEMIS_SPECTRUM_HEADLESS=1",
            f"SPECTRUM_HTTP_HOST={self._host}",
            f"SPECTRUM_HTTP_PORT={self._port}",
        ]
        # Keep older checked-in standalones (which predate the headless flag)
        # off the operator display as well. The updated binary also remains
        # hidden without Xvfb via ARTEMIS_SPECTRUM_HEADLESS.
        xvfb_run = shutil.which("xvfb-run")
        if xvfb_run:
            return [*environment, xvfb_run, "-a", "-s", "-screen 0 1x1x24", str(binary_path)]
        return [*environment, str(binary_path)]
