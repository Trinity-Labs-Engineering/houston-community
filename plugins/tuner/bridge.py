"""Host-side lifecycle and JACK routing for the Houston tuner service."""

from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Any, Callable

from plugins.native_service import NativeServiceBridge

DEFAULT_JACK_CLIENT_NAME = "houston_tuner"


class TunerServiceBridge(NativeServiceBridge):
    """Launch the native tuner service as a side tap of the clean input."""

    binary_env_var = "HOUSTON_TUNER_BINARY"
    default_jack_client_name = DEFAULT_JACK_CLIENT_NAME
    service_label = "tuner service"

    def __init__(
        self,
        workspace_root: Path,
        plugin_logs_dir: Path,
        plugin_startup_timeout_seconds: float,
        *,
        jack_port_exists: Callable[[str], bool],
        jack_connections: Callable[[str], list[str]],
        jack_connect_if_needed: Callable[[str, str], None],
        jack_disconnect_if_needed: Callable[[str, str], None],
        pre_guitarix_entry_ports: Callable[[], list[str]],
        preferred_pre_guitarix_input_sources: Callable[[tuple[str, ...]], list[str]],
    ) -> None:
        super().__init__(
            workspace_root,
            plugin_logs_dir,
            plugin_startup_timeout_seconds,
            host_env_var="HOUSTON_TUNER_HOST",
            port_env_var="HOUSTON_TUNER_PORT",
            default_port=7714,
            log_filename=".tuner-service.log",
        )
        self._jack_port_exists = jack_port_exists
        self._jack_connections = jack_connections
        self._jack_connect_if_needed = jack_connect_if_needed
        self._jack_disconnect_if_needed = jack_disconnect_if_needed
        self._pre_guitarix_entry_ports = pre_guitarix_entry_ports
        self._preferred_pre_guitarix_input_sources = preferred_pre_guitarix_input_sources
        self._capture_routing: dict[str, Any] | None = None

    def apply_routing(self) -> dict[str, Any]:
        tuner_client_name = self.jack_client_name()
        tuner_input = f"{tuner_client_name}:signal_in"
        entry_ports = self._pre_guitarix_entry_ports()
        required_ports = [tuner_input, *entry_ports]
        missing_ports = [port for port in required_ports if not self._jack_port_exists(port)]
        if missing_ports:
            raise RuntimeError(f"Tuner routing is waiting for JACK ports: {', '.join(missing_ports)}")

        clean_input_sources = self._preferred_pre_guitarix_input_sources((f"{tuner_client_name}:",))
        if not clean_input_sources:
            raise RuntimeError("Could not find the clean input feeding the head of the guitar chain for tuner routing.")

        desired_sources = clean_input_sources
        for existing_source in self._jack_connections(tuner_input):
            if existing_source not in desired_sources:
                self._jack_disconnect_if_needed(existing_source, tuner_input)
        for desired_source in desired_sources:
            self._jack_connect_if_needed(desired_source, tuner_input)

        direct_targets: dict[str, str] = {}
        for index, entry_port in enumerate(entry_ports):
            desired_source = desired_sources[index] if index < len(desired_sources) else desired_sources[0]
            existing_sources = self._jack_connections(entry_port)
            # Only migrate the legacy inline tuner. Modern analysis is a side
            # tap and must not rewrite a preset/recorder's live chain inputs.
            legacy_sources = [source for source in existing_sources if source.startswith(f"{tuner_client_name}:")]
            for existing_source in legacy_sources:
                self._jack_disconnect_if_needed(existing_source, entry_port)
            if legacy_sources:
                self._jack_connect_if_needed(desired_source, entry_port)
            direct_targets[entry_port] = desired_source

        return {
            "clientName": tuner_client_name,
            "topology": "side-tap",
            "outputInCriticalPath": False,
            "inputPort": tuner_input,
            "entryPorts": entry_ports,
            "directEntrySources": direct_targets,
            "sourcePort": desired_sources[0],
            "sourcePorts": desired_sources,
        }

    def configure_routing(self, timeout_seconds: float = 5.0) -> dict[str, Any]:
        cached = self._capture_routing
        if cached and all(source.startswith("system:capture_") for source in cached["sourcePorts"]):
            # These physical capture taps survive preset and recorder changes.
            # Validate the live connection, avoiding repeated JACK CLI probes
            # and native process startup on every foreground tuner visit.
            if set(self._jack_connections(cached["inputPort"])) == set(cached["sourcePorts"]):
                return dict(cached)
        deadline = time.monotonic() + max(0.5, float(timeout_seconds))
        last_error = "Tuner routing could not be configured."
        while time.monotonic() < deadline:
            try:
                routing = self.apply_routing()
                self._capture_routing = routing
                return routing
            except Exception as exc:
                last_error = str(exc)
                time.sleep(0.1)
        raise RuntimeError(last_error)

    def restore_direct_routing(self) -> dict[str, Any]:
        tuner_client_name = self.jack_client_name()
        entry_ports = self._pre_guitarix_entry_ports()
        clean_input_sources = self._preferred_pre_guitarix_input_sources((f"{tuner_client_name}:",))
        if not clean_input_sources:
            raise RuntimeError("Could not find the clean input needed to restore tuner routing.")

        restored_targets: dict[str, str] = {}
        for index, entry_port in enumerate(entry_ports):
            desired_source = clean_input_sources[index] if index < len(clean_input_sources) else clean_input_sources[0]
            for existing_source in self._jack_connections(entry_port):
                if existing_source != desired_source:
                    self._jack_disconnect_if_needed(existing_source, entry_port)
            self._jack_connect_if_needed(desired_source, entry_port)
            restored_targets[entry_port] = desired_source

        return {
            "clientName": tuner_client_name,
            "entryPorts": restored_targets,
        }

    def _before_shutdown(self) -> None:
        # JACK removes the analyser's input connections when it exits. Touching
        # Guitarix here can overwrite a scene selected during tuner shutdown.
        self._capture_routing = None

    def _binary_candidates(self) -> list[Path]:
        explicit = os.getenv(self.binary_env_var, "").strip()
        candidates: list[Path] = []
        if explicit:
            explicit_path = Path(explicit).expanduser()
            if not explicit_path.is_absolute():
                explicit_path = (self._workspace_root / explicit_path).resolve()
            candidates.append(explicit_path)

        candidates.extend(
            [
                (self._workspace_root / "yin-tuner" / "build" / "bin" / "houston_tuner_service").resolve(),
                (self._workspace_root / "yin-tuner" / "build" / "Debug" / "bin" / "houston_tuner_service").resolve(),
                (self._workspace_root / "yin-tuner" / "build" / "Release" / "bin" / "houston_tuner_service").resolve(),
                (self._workspace_root / "plugins" / "tuner" / "bin" / "houston_tuner_service").resolve(),
            ]
        )
        return candidates

    def _launch_command(self) -> list[str]:
        binary_path = self._resolve_binary_path()
        if binary_path is None:
            raise RuntimeError(
                "Could not find the Houston tuner service executable. "
                "Set HOUSTON_TUNER_BINARY or place houston_tuner_service in plugins/tuner/bin."
            )
        return [
            str(binary_path),
            "--host",
            self._host,
            "--port",
            str(self._port),
            "--jack-name",
            DEFAULT_JACK_CLIENT_NAME,
        ]
