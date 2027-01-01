"""Persisted, deterministic ownership of Artemis's complete route state."""

from __future__ import annotations

from copy import deepcopy
from contextlib import contextmanager, nullcontext
import json
from pathlib import Path
import threading
from time import time
from typing import Any

from models.objects.base.route_contract import CanonicalRoute, normalise_full_route, physical_order_fields, safe_route

from .boot_audio_guard import load_boot_audio_guard
from .artemis_acp_runtime import (
    GuardedRouteNotSupported,
    VirtualRoutingNotSupported,
    apply_route_bytes,
    apply_route_state,
    commit_route_guard,
    firmware_connection,
    get_mixer_targets,
    mixer_set,
    normalise_route_mixer_targets,
    prepare_route_bytes,
    prepare_retained_route_mixer,
    route_state_from_ui,
    supports_guarded_route_activation,
)


ROUTE_STATE_KEY = "firmwareRouteState"
ROUTE_STATE_FILENAME = "firmware-route-state.json"
ROUTE_STATE_SCHEMA_VERSION = 1
RECOVERY_RETRY_SECONDS = 5.0


def _camel_route(route: CanonicalRoute) -> dict[str, Any]:
    return {
        "routeIov": route.route_iov,
        "routeSlots": route.route_slots,
        "routeMisc": route.route_misc,
        **physical_order_fields(route.physical_order, camel_case=True),
        **({"virtualRoute": {"v1": route.virtual_route[0], "v2": route.virtual_route[1]}} if route.virtual_route is not None else {}),
    }


def _normalization(route: CanonicalRoute) -> dict[str, bool]:
    """Describe safety changes made for absent paired-loop anchors."""
    return {
        "v1BypassedWithoutL1": route.v1_normalized,
        "v2BypassedWithoutL2": route.v2_normalized,
        "l1PhysicalBypassedWithoutL1": route.l1_physical_normalized,
        "l2PhysicalBypassedWithoutL2": route.l2_physical_normalized,
    }


def _route_from_payload(payload: dict[str, Any]) -> CanonicalRoute:
    """Parse a stored canonical route without accepting incomplete state."""
    return normalise_full_route(
        payload.get("routeIov", payload.get("route_iov")),
        payload.get("routeSlots", payload.get("route_slots")),
        payload.get("routeMisc", payload.get("route_misc")),
        virtual_route=payload.get("virtualRoute", payload.get("virtual_route")),
        physical_order=payload.get("physicalOrder", payload.get("physical_order")),
    )


class FirmwareRouteCoordinator:
    """The sole normal-runtime authority for Artemis route application.

    Route state is written before transmit so a process crash or link failure
    leaves a recoverable desired state. Firmware's route-get cache is not used
    to adopt state because direct legacy commands can make it stale.
    """

    def __init__(self, data_root: str | Path) -> None:
        self.data_root = Path(data_root).expanduser().resolve()
        self.path = self.data_root / "objects" / ROUTE_STATE_FILENAME
        self._lock = threading.RLock()
        self._recovery_stop = threading.Event()
        self._recovery_thread: threading.Thread | None = None
        self._applied_connection: Any | None = None
        self.input_guard = None
        self._temporary_state: dict[str, Any] | None = None

    def _protect_inputs(self, state, route):
        return (self.input_guard(state.get("applied"), _camel_route(route))
                if self.input_guard is not None else nullcontext())

    @staticmethod
    def _default_state() -> dict[str, Any]:
        return {
            "schemaVersion": ROUTE_STATE_SCHEMA_VERSION,
            "desired": _camel_route(safe_route()),
            "applied": None,
            "status": "unknown",
            "recoverySuppressed": False,
            "prepared": None,
            "lastError": "",
            "updatedAt": 0.0,
        }

    def _load(self) -> dict[str, Any]:
        if self._temporary_state is not None:
            return deepcopy(self._temporary_state)
        if not self.path.exists():
            return self._default_state()
        try:
            document = json.loads(self.path.read_text(encoding="utf-8"))
            payload = document.get("payload", document)
            if not isinstance(payload, dict):
                raise ValueError("route-state payload must be an object")
            state = self._default_state()
            state.update(deepcopy(payload))
            # Do not trust malformed persisted bytes; fall back to a safe route.
            state["desired"] = _camel_route(_route_from_payload(state.get("desired", {})))
            applied = state.get("applied")
            state["applied"] = _camel_route(_route_from_payload(applied)) if isinstance(applied, dict) else None
            if state.get("status") not in {"known", "pending", "unknown"}:
                state["status"] = "unknown"
            state["recoverySuppressed"] = bool(state.get("recoverySuppressed", False))
            prepared = state.get("prepared")
            state["prepared"] = deepcopy(prepared) if isinstance(prepared, dict) else None
            state["lastError"] = str(state.get("lastError", ""))
            return state
        except Exception as exc:
            state = self._default_state()
            state["lastError"] = f"Ignoring invalid persisted route state: {exc}"
            return state

    def _save(self, state: dict[str, Any]) -> None:
        if self._temporary_state is not None:
            self._temporary_state = deepcopy(state)
            return
        state["schemaVersion"] = ROUTE_STATE_SCHEMA_VERSION
        state["updatedAt"] = time()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        document = {
            "name": "Firmware Route State",
            "type": "Generic",
            "path": str(self.path),
            "state_key": ROUTE_STATE_KEY,
            "schema_version": "1.0-route-state",
            "payload": state,
        }
        temporary = self.path.with_suffix(self.path.suffix + ".tmp")
        temporary.write_text(json.dumps(document, indent=2) + "\n", encoding="utf-8")
        temporary.replace(self.path)

    @staticmethod
    def _public_state(state: dict[str, Any]) -> dict[str, Any]:
        return deepcopy(state)

    @staticmethod
    def _route_matches_payload(payload: Any, route: CanonicalRoute) -> bool:
        if not isinstance(payload, dict):
            return False
        try:
            current = _route_from_payload(payload)
        except Exception:
            return False
        return current.identity == route.identity

    @classmethod
    def _known_route_is_applied(cls, state: dict[str, Any], route: CanonicalRoute) -> bool:
        return (
            state.get("status") == "known"
            and cls._route_matches_payload(state.get("desired"), route)
            and cls._route_matches_payload(state.get("applied"), route)
        )

    def status(self) -> dict[str, Any]:
        # A sweep leases the routing lock for three minutes. Its immutable
        # snapshots can still be read by diagnostics and the recovery worker.
        while not self._lock.acquire(timeout=0.05):
            temporary = self._temporary_state
            if temporary is not None:
                return self._public_state(temporary)
        try:
            return self._public_state(self._load())
        finally:
            self._lock.release()

    def diagnostic_route(self):
        """Sample the coordinator without waiting for a relay write or sweep."""
        if not self._lock.acquire(blocking=False):
            return {"status": "busy"}
        try:
            state = self._load()
            applied = state.get("applied") or {}
            return {"status": state["status"], "suppressed": state["recoverySuppressed"],
                    "phase": (state.get("prepared") or {}).get("phase"),
                    "temporary": self._temporary_state is not None,
                    **{key: applied.get(key) for key in ("routeIov", "routeSlots", "routeMisc", "virtualRoute")}}
        finally:
            self._lock.release()

    @contextmanager
    def recovery_route(self):
        """Borrow only a settled, audible route on the current UART connection."""
        if not self._lock.acquire(blocking=False):
            yield None
            return
        try:
            state = self._load()
            route = state.get("applied")
            if (self._temporary_state is not None or not route or state.get("prepared")
                    or state.get("recoverySuppressed") or route.get("routeMisc", 1) & 1
                    or self._applied_connection is None
                    or self._applied_connection is not firmware_connection()
                    or not self._known_route_is_applied(state, _route_from_payload(route))):
                yield None
            else:
                yield route
        finally:
            self._lock.release()

    @contextmanager
    def locked_applied_route(self):
        """Keep the analogue topology fixed during a live digital split edit."""
        with self._lock:
            state = self._load()
            # An intentionally muted scene can retain an acknowledged PREPARE.
            # Its applied route describes the physical topology under the mute.
            prepared = state.get("prepared") or {}
            confirmed = state.get("status") == "known" or (
                state.get("status") == "pending" and prepared.get("phase") == "prepared"
            )
            if not confirmed or not state.get("applied"):
                raise RuntimeError("Virtual split edit requires a confirmed audio route")
            yield state["applied"]

    @contextmanager
    def temporary_capture_route(self, target: dict[str, Any]):
        """Borrow the live route and mixer while retaining the saved scene."""
        with self._lock:
            state = self._load()
            guard = load_boot_audio_guard(self.data_root)
            if guard:
                # Before the first preset, the launcher's acknowledged muted
                # topology owns the relays, even on a brand new device.
                original = _camel_route(_route_from_payload(guard["applied"]))
            elif state["status"] == "known" and not state["prepared"] and state["applied"]:
                original = deepcopy(state["applied"])
            else:
                raise RuntimeError("Apply a preset to confirm the hardware route before recording.")
            original_mixer = get_mixer_targets() if normalise_route_mixer_targets(target) else []
            # A process or power failure can interrupt the sweep. Keep the
            # user's desired scene on disk and borrow only the live route.
            self._save({**state, "status": "pending"})
            self._temporary_state = {**state, "applied": original, "desired": original,
                                     "prepared": None, "status": "known"}
            try:
                self.apply_structured(target, group="capture", source="Capture sweep")
                yield
            finally:
                try:
                    restore_route = {**original, "mixerTargets": original_mixer} if original_mixer else original
                    self.apply_structured(restore_route, group="capture", source="Restore after capture")
                finally:
                    restored = self._temporary_state
                    self._temporary_state = None
                    self._save({**restored, "desired": state["desired"]})

    @contextmanager
    def retain_applied_route(self, route: dict[str, Any]):
        """Lease an identical route with identical acknowledged mixer targets.

        Release before yielding False: the normal guarded path prepares on a
        worker thread and must remain free to acquire the coordinator lock.
        """
        canonical = self.canonicalise(route)
        self._lock.acquire()
        locked = True
        try:
            state = self._load()
            retained = (
                self._known_route_is_applied(state, canonical)
                and not state.get("prepared")
                and not state.get("recoverySuppressed")
                and self._applied_connection is not None
                and self._applied_connection is firmware_connection()
                # Gain-only changes still require the firmware envelope;
                # neither lower nor higher targets may step an audible bus.
                and prepare_retained_route_mixer(
                    route, connection=self._applied_connection,
                )
            )
            if not retained:
                self._lock.release()
                locked = False
            yield retained
        finally:
            if locked:
                self._lock.release()

    @staticmethod
    def _explicit_route(route: dict[str, Any]) -> CanonicalRoute | None:
        fields = (
            ("routeIov", "route_iov"),
            ("routeSlots", "route_slots"),
            ("routeMisc", "route_misc"),
        )
        values: list[Any] = []
        present = 0
        for camel, snake in fields:
            value = route.get(camel, route.get(snake))
            if value is not None:
                present += 1
            values.append(value)
        # A structured editor route commonly carries only `routeIov` as a
        # preview/consistency value; it still needs backend slot encoding. Only
        # the presence of slots or misc opts into explicit three-byte mode.
        has_slots_or_misc = values[1] is not None or values[2] is not None
        if present == 0 or not has_slots_or_misc:
            return None
        if present != 3:
            raise ValueError("Runtime route updates must supply all of routeIov, routeSlots, and routeMisc.")
        return normalise_full_route(
            values[0], values[1], values[2],
            virtual_route=route.get("virtualRoute", route.get("virtual_route")),
            physical_order=route.get("physicalOrder", route.get("physical_order")),
        )

    def canonicalise(self, route: dict[str, Any], *, fw_root: str | Path | None = None) -> CanonicalRoute:
        if not isinstance(route, dict):
            raise ValueError("route must be an object.")
        explicit = self._explicit_route(route)
        if explicit is not None:
            return explicit
        resolved = route_state_from_ui(route, fw_root=fw_root)
        canonical = normalise_full_route(
            resolved["route_iov"],
            resolved["route_slots"],
            resolved["route_misc"],
            virtual_route=resolved.get("virtual_route"),
            physical_order=resolved.get("physical_order"),
        )
        normalization = resolved.get("normalization", {})
        if not isinstance(normalization, dict):
            return canonical
        return CanonicalRoute(
            canonical.route_iov,
            canonical.route_slots,
            canonical.route_misc,
            virtual_route=canonical.virtual_route, physical_order=canonical.physical_order,
            v1_normalized=canonical.v1_normalized
            or bool(normalization.get("v1_bypassed_without_l1", False)),
            v2_normalized=canonical.v2_normalized
            or bool(normalization.get("v2_bypassed_without_l2", False)),
            l1_physical_normalized=canonical.l1_physical_normalized
            or bool(normalization.get("l1_physical_bypassed_without_l1", False)),
            l2_physical_normalized=canonical.l2_physical_normalized
            or bool(normalization.get("l2_physical_bypassed_without_l2", False)),
        )

    def _apply(
        self,
        route: CanonicalRoute,
        *,
        structured_route: dict[str, Any] | None = None,
        group: str,
        source: str,
        port: str | None,
        baudrate: int | None,
        timeout: float | None,
        retries: int | None,
        fw_root: str | Path | None,
        dry_run: bool | None,
        clear_recovery_suppression: bool,
        suppress_recovery_on_error: bool = False,
        skip_if_unchanged: bool = False,
        mixer_targets: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        state = self._load()
        if isinstance(state.get("prepared"), dict):
            raise RuntimeError(
                "A guarded firmware route is pending; refusing an unguarded route write."
            )
        if skip_if_unchanged and self._known_route_is_applied(state, route):
            # Bus gain/mute is independent of relay topology. Apply any changed
            # mixer fields without re-sending the full route; the UART owner
            # deduplicates against acknowledged state on this connection.
            for target in mixer_targets or []:
                mixer_set(
                    target["bus"],
                    attenuation_db=target.get("attenuationDb"),
                    mute=target.get("mute"),
                    source=source, port=port, baudrate=baudrate,
                    timeout=timeout, retries=retries, fw_root=fw_root,
                    dry_run=dry_run, skip_if_unchanged=True,
                )
            return {
                "group": group,
                **_camel_route(route),
                "applied": _camel_route(route),
                "routeState": self._public_state(state),
                "normalization": _normalization(route),
                "skipped": True,
                "skipReason": "route already applied",
            }
        state["desired"] = _camel_route(route)
        state["status"] = "pending"
        state["prepared"] = None
        state["lastError"] = ""
        if clear_recovery_suppression:
            state["recoverySuppressed"] = False
        # Crash-safe ordering: desired state reaches disk before any relay moves.
        self._save(state)
        try:
            with nullcontext() if dry_run else self._protect_inputs(state, route):
                if structured_route is None:
                    result = apply_route_bytes(
                        route.route_iov,
                        route.route_slots,
                        route.route_misc,
                        **({"virtual_route": route.virtual_route} if route.virtual_route is not None else {}),
                        **physical_order_fields(route.physical_order),
                        group=group,
                        source=source,
                        port=port,
                        baudrate=baudrate,
                        timeout=timeout,
                        retries=retries,
                        fw_root=fw_root,
                        dry_run=dry_run,
                        mixer_targets=mixer_targets,
                    )
                else:
                    result = apply_route_state(
                        structured_route,
                        group=group,
                        source=source,
                        port=port,
                        baudrate=baudrate,
                        timeout=timeout,
                        retries=retries,
                        fw_root=fw_root,
                        dry_run=dry_run,
                    )
                applied = result.get("applied", {}) if isinstance(result, dict) else {}
                echoed = normalise_full_route(
                    applied.get("routeIov"),
                    applied.get("routeSlots"),
                    applied.get("routeMisc"),
                    virtual_route=applied.get("virtualRoute"),
                    physical_order=applied.get("physicalOrder"),
                )
                if echoed.identity != route.identity:
                    raise RuntimeError("Firmware acknowledged a route different from Houston's desired full route.")
        except Exception as exc:
            state = self._load()
            state["status"] = "unknown"
            state["lastError"] = str(exc)
            if (suppress_recovery_on_error or route.virtual_route is not None
                    or getattr(exc, "_houston_guarded_route_uncertain", False)):
                state["recoverySuppressed"] = True
            self._save(state)
            raise

        state = self._load()
        state["desired"] = _camel_route(route)
        state["applied"] = _camel_route(route)
        state["status"] = "known"
        state["lastError"] = ""
        self._save(state)
        self._applied_connection = firmware_connection()
        return {
            **result,
            "routeState": self._public_state(state),
            "normalization": _normalization(route),
        }

    @staticmethod
    def _structured_route_for_transmit(route: dict[str, Any]) -> dict[str, Any] | None:
        structured_keys = {
            "stateCode",
            "state_code",
            "busASlots",
            "bus_a_slots",
            "busBSlots",
            "bus_b_slots",
            "loopBypass",
            "loop_bypass",
        }
        return deepcopy(route) if any(key in route for key in structured_keys) else None

    def apply_structured(
        self,
        route: dict[str, Any],
        *,
        group: str = "firmware",
        source: str = "Runtime Firmware Route",
        port: str | None = None,
        baudrate: int | None = None,
        timeout: float | None = None,
        retries: int | None = None,
        fw_root: str | Path | None = None,
        dry_run: bool | None = None,
        skip_if_unchanged: bool = False,
    ) -> dict[str, Any]:
        canonical = self.canonicalise(route, fw_root=fw_root)
        structured_route = self._structured_route_for_transmit(route)
        mixer_targets = normalise_route_mixer_targets(route)
        with self._lock:
            return self._apply(
                canonical,
                structured_route=structured_route,
                group=group,
                source=source,
                port=port,
                baudrate=baudrate,
                timeout=timeout,
                retries=retries,
                fw_root=fw_root,
                dry_run=dry_run,
                clear_recovery_suppression=True,
                skip_if_unchanged=skip_if_unchanged,
                mixer_targets=mixer_targets,
            )

    def supports_prepared_route(
        self,
        *,
        port: str | None = None,
        baudrate: int | None = None,
        timeout: float | None = None,
        retries: int | None = None,
        fw_root: str | Path | None = None,
    ) -> bool:
        """Return the cached firmware capability for guarded scene routes."""

        return supports_guarded_route_activation(
            port=port,
            baudrate=baudrate,
            timeout=timeout,
            retries=retries,
            fw_root=fw_root,
        )

    def prepare_structured(
        self,
        route: dict[str, Any],
        *,
        group: str = "firmware",
        source: str = "Runtime Firmware Route Prepare",
        port: str | None = None,
        baudrate: int | None = None,
        timeout: float | None = None,
        retries: int | None = None,
        fw_root: str | Path | None = None,
        dry_run: bool | None = None,
    ) -> dict[str, Any]:
        """Persist and apply a full route while retaining firmware mute.

        Any error after the PREPARE call begins is recorded as uncertain and
        recovery-suppressed. The firmware may already be muted, so this method
        never attempts an unguarded fallback.
        """

        canonical = self.canonicalise(route, fw_root=fw_root)
        if canonical.route_misc & 0x01:
            raise ValueError("Prepared scene route must describe an unmuted target.")
        mixer_targets = normalise_route_mixer_targets(route)
        desired_payload = _camel_route(canonical)

        with self._lock:
            state = self._load()
            state["desired"] = desired_payload
            state["status"] = "pending"
            state["recoverySuppressed"] = True
            state["prepared"] = {
                "phase": "transmitting",
                "guard": None,
                "target": desired_payload,
                "group": group,
                "source": source,
            }
            state["lastError"] = ""
            # Crash-safe ordering: the final desired route and the ambiguous
            # PREPARE phase reach disk before firmware can move a relay.
            self._save(state)

            try:
                with nullcontext() if dry_run else self._protect_inputs(state, canonical):
                    result = prepare_route_bytes(
                        canonical.route_iov,
                        canonical.route_slots,
                        canonical.route_misc,
                        **({"virtual_route": canonical.virtual_route} if canonical.virtual_route is not None else {}),
                        **physical_order_fields(canonical.physical_order),
                        group=group,
                        source=source,
                        port=port,
                        baudrate=baudrate,
                        timeout=timeout,
                        retries=retries,
                        fw_root=fw_root,
                        dry_run=dry_run,
                        mixer_targets=mixer_targets,
                    )
                    applied = result.get("applied", {}) if isinstance(result, dict) else {}
                    echoed = normalise_full_route(
                        applied.get("routeIov"),
                        applied.get("routeSlots"),
                        applied.get("routeMisc"),
                        virtual_route=applied.get("virtualRoute"),
                        physical_order=applied.get("physicalOrder"),
                    )
                    expected_prepared = normalise_full_route(
                        canonical.route_iov,
                        canonical.route_slots,
                        canonical.route_misc | 0x01,
                        virtual_route=canonical.virtual_route, physical_order=canonical.physical_order,
                    )
                    if echoed.identity != expected_prepared.identity:
                        raise RuntimeError(
                            "Firmware acknowledged a prepared route different from Houston's target."
                        )
                    guard = int(result.get("guard", 0))
                    if guard <= 0 or guard > 0xFF:
                        raise RuntimeError("Firmware acknowledged an invalid prepared-route guard.")
            except Exception as exc:
                state = self._load()
                state["desired"] = desired_payload
                state["status"] = "unknown"
                state["recoverySuppressed"] = True
                state["prepared"] = {
                    "phase": "prepare-uncertain",
                    "guard": None,
                    "target": desired_payload,
                    "group": group,
                    "source": source,
                }
                if isinstance(exc, (GuardedRouteNotSupported, VirtualRoutingNotSupported)):
                    # Capability rejection happens before any PREPARE. Keep
                    # the preset retryable after firmware/tools are updated.
                    state["prepared"] = None
                state["lastError"] = str(exc)
                self._save(state)
                raise

            state = self._load()
            prepared_payload = {
                "phase": "prepared",
                "guard": guard,
                "target": desired_payload,
                "group": group,
                "source": source,
            }
            state["desired"] = desired_payload
            state["applied"] = _camel_route(expected_prepared)
            state["status"] = "pending"
            state["recoverySuppressed"] = True
            state["prepared"] = prepared_payload
            state["lastError"] = ""
            self._save(state)
            return {
                **result,
                "target": desired_payload,
                "prepared": deepcopy(prepared_payload),
                "routeState": self._public_state(state),
                "normalization": _normalization(canonical),
            }

    def commit_prepared(
        self,
        prepared: dict[str, Any],
        *,
        group: str = "firmware",
        source: str = "Runtime Firmware Route Commit",
        port: str | None = None,
        baudrate: int | None = None,
        timeout: float | None = None,
        retries: int | None = None,
        fw_root: str | Path | None = None,
        dry_run: bool | None = None,
    ) -> dict[str, Any]:
        """Commit exactly the currently persisted prepared-route generation."""

        if not isinstance(prepared, dict):
            raise ValueError("Prepared route transaction must be an object.")
        prepared_metadata = prepared.get("prepared", prepared)
        if not isinstance(prepared_metadata, dict):
            raise ValueError("Prepared route transaction has no guard metadata.")
        try:
            guard = int(prepared_metadata.get("guard", 0))
        except (TypeError, ValueError) as exc:
            raise ValueError("Prepared route transaction has an invalid guard.") from exc

        with self._lock:
            state = self._load()
            persisted = state.get("prepared")
            if not isinstance(persisted, dict) or persisted.get("phase") not in {
                "prepared",
                "commit-uncertain",
            }:
                raise RuntimeError("No committable guarded firmware route is pending.")
            try:
                persisted_guard = int(persisted.get("guard", 0))
            except (TypeError, ValueError) as exc:
                raise RuntimeError("Persisted prepared-route guard is invalid.") from exc
            if guard <= 0 or guard != persisted_guard:
                raise RuntimeError("Prepared-route guard is stale; firmware remains muted.")

            desired = _route_from_payload(state.get("desired", {}))
            transaction_target = prepared.get("target", prepared_metadata.get("target"))
            if not self._route_matches_payload(transaction_target, desired):
                raise RuntimeError("Prepared-route target is stale; firmware remains muted.")

            persisted["phase"] = "committing"
            state["prepared"] = persisted
            state["status"] = "pending"
            state["recoverySuppressed"] = True
            state["lastError"] = ""
            self._save(state)

            try:
                result = commit_route_guard(
                    guard,
                    route_iov=desired.route_iov,
                    route_slots=desired.route_slots,
                    route_misc=desired.route_misc,
                    **({"virtual_route": desired.virtual_route} if desired.virtual_route is not None else {}),
                    **physical_order_fields(desired.physical_order),
                    group=group,
                    source=source,
                    port=port,
                    baudrate=baudrate,
                    timeout=timeout,
                    retries=retries,
                    fw_root=fw_root,
                    dry_run=dry_run,
                )
                applied = result.get("applied", {}) if isinstance(result, dict) else {}
                echoed = normalise_full_route(
                    applied.get("routeIov"),
                    applied.get("routeSlots"),
                    applied.get("routeMisc"),
                    virtual_route=applied.get("virtualRoute"),
                    physical_order=applied.get("physicalOrder"),
                )
                if echoed.identity != desired.identity:
                    raise RuntimeError(
                        "Firmware committed a route different from Houston's prepared target."
                    )
            except Exception as exc:
                state = self._load()
                state["status"] = "unknown"
                state["recoverySuppressed"] = True
                state["prepared"] = {
                    **persisted,
                    "phase": "commit-uncertain",
                    "guard": guard,
                }
                state["lastError"] = str(exc)
                self._save(state)
                raise

            state = self._load()
            state["desired"] = _camel_route(desired)
            state["applied"] = _camel_route(desired)
            state["status"] = "known"
            state["recoverySuppressed"] = False
            state["prepared"] = None
            state["lastError"] = ""
            self._save(state)
            self._applied_connection = firmware_connection()
            return {
                **result,
                "routeState": self._public_state(state),
                "normalization": _normalization(desired),
            }

    def update_route_controls(
        self,
        *,
        virtual_loop_1_enabled: bool | None = None,
        virtual_loop_2_enabled: bool | None = None,
        global_mute: bool | None = None,
        bus_b_phase_invert: bool | None = None,
        group: str = "firmware",
        source: str = "Runtime Route Controls",
        port: str | None = None,
        baudrate: int | None = None,
        timeout: float | None = None,
        retries: int | None = None,
        fw_root: str | Path | None = None,
        dry_run: bool | None = None,
        suppress_recovery_on_error: bool = False,
    ) -> dict[str, Any]:
        """Update route-owned mute/phase/virtual-loop bits with one full route write."""
        with self._lock:
            state = self._load()
            desired = _route_from_payload(state["desired"])
            iov = desired.route_iov
            misc = desired.route_misc
            if virtual_loop_1_enabled is not None:
                iov = (iov & ~0x08) if bool(virtual_loop_1_enabled) else (iov | 0x08)
            if virtual_loop_2_enabled is not None:
                iov = (iov & ~0x02) if bool(virtual_loop_2_enabled) else (iov | 0x02)
            if global_mute is not None:
                misc = (misc | 0x01) if bool(global_mute) else (misc & ~0x01)
            if bus_b_phase_invert is not None:
                misc = (misc | 0x02) if bool(bus_b_phase_invert) else (misc & ~0x02)
            return self._apply(
                normalise_full_route(iov, desired.route_slots, misc, virtual_route=desired.virtual_route, physical_order=desired.physical_order),
                group=group,
                source=source,
                port=port,
                baudrate=baudrate,
                timeout=timeout,
                retries=retries,
                fw_root=fw_root,
                dry_run=dry_run,
                clear_recovery_suppression=True,
                suppress_recovery_on_error=suppress_recovery_on_error,
                skip_if_unchanged=True,
            )

    def update_misc(
        self,
        *,
        global_mute: bool | None = None,
        bus_b_phase_invert: bool | None = None,
        group: str = "firmware",
        source: str = "Runtime Route Misc",
        port: str | None = None,
        baudrate: int | None = None,
        timeout: float | None = None,
        retries: int | None = None,
        fw_root: str | Path | None = None,
        dry_run: bool | None = None,
        suppress_recovery_on_error: bool = False,
    ) -> dict[str, Any]:
        return self.update_route_controls(
            global_mute=global_mute,
            bus_b_phase_invert=bus_b_phase_invert,
            group=group,
            source=source,
            port=port,
            baudrate=baudrate,
            timeout=timeout,
            retries=retries,
            fw_root=fw_root,
            dry_run=dry_run,
            suppress_recovery_on_error=suppress_recovery_on_error,
        )

    def record_misc_applied(
        self,
        *,
        global_mute: bool | None = None,
        bus_b_phase_invert: bool | None = None,
    ) -> dict[str, Any]:
        """Mirror successful safe text misc commands into persisted route state."""
        with self._lock:
            state = self._load()
            desired = _route_from_payload(state["desired"])
            misc = desired.route_misc
            if global_mute is not None:
                misc = (misc | 0x01) if bool(global_mute) else (misc & ~0x01)
            if bus_b_phase_invert is not None:
                misc = (misc | 0x02) if bool(bus_b_phase_invert) else (misc & ~0x02)

            route = normalise_full_route(desired.route_iov, desired.route_slots, misc, virtual_route=desired.virtual_route, physical_order=desired.physical_order)
            state["desired"] = _camel_route(route)
            if isinstance(state.get("applied"), dict):
                state["applied"] = _camel_route(route)
            if state.get("status") == "pending":
                state["status"] = "known"
            state["recoverySuppressed"] = False
            state["lastError"] = ""
            self._save(state)
            return self._public_state(state)

    def record_applied_route_fragment(
        self,
        *,
        route_iov: int | None = None,
        route_slots: int | None = None,
        route_misc: int | None = None,
    ) -> dict[str, Any]:
        """Mirror a successful partial route write into persisted desired state."""
        with self._lock:
            state = self._load()
            desired = _route_from_payload(state["desired"])
            next_iov = desired.route_iov if route_iov is None else int(route_iov)
            # Firmware uses slot 0 as "no slot-state change" for IOV-only route
            # writes. Preserve Houston's current full route in that case so the
            # next full route command does not resurrect stale loop topology.
            next_slots = (
                desired.route_slots
                if route_slots is None or int(route_slots) == 0
                else int(route_slots)
            )
            next_misc = desired.route_misc if route_misc is None else int(route_misc)
            route = normalise_full_route(next_iov, next_slots, next_misc, virtual_route=desired.virtual_route, physical_order=desired.physical_order)
            state["desired"] = _camel_route(route)
            state["applied"] = _camel_route(route)
            state["status"] = "known"
            state["recoverySuppressed"] = False
            state["lastError"] = ""
            self._save(state)
            return self._public_state(state)

    def update_virtual_loops(
        self,
        *,
        virtual_loop_1_enabled: bool | None = None,
        virtual_loop_2_enabled: bool | None = None,
        group: str = "firmware",
        source: str = "Runtime Virtual Loop Bypass",
        port: str | None = None,
        baudrate: int | None = None,
        timeout: float | None = None,
        retries: int | None = None,
        fw_root: str | Path | None = None,
        dry_run: bool | None = None,
        suppress_recovery_on_error: bool = False,
    ) -> dict[str, Any]:
        """Update only the two virtual-loop bypass bits while preserving route topology."""
        with self._lock:
            state = self._load()
            desired = _route_from_payload(state["desired"])
            iov = desired.route_iov
            if virtual_loop_1_enabled is not None:
                iov = (iov & ~0x08) if bool(virtual_loop_1_enabled) else (iov | 0x08)
            if virtual_loop_2_enabled is not None:
                iov = (iov & ~0x02) if bool(virtual_loop_2_enabled) else (iov | 0x02)
            return self._apply(
                normalise_full_route(iov, desired.route_slots, desired.route_misc, virtual_route=desired.virtual_route, physical_order=desired.physical_order),
                group=group,
                source=source,
                port=port,
                baudrate=baudrate,
                timeout=timeout,
                retries=retries,
                fw_root=fw_root,
                dry_run=dry_run,
                clear_recovery_suppression=True,
                suppress_recovery_on_error=suppress_recovery_on_error,
            )

    def mark_unsafe(self, *, reason: str) -> dict[str, Any]:
        with self._lock:
            state = self._load()
            state["status"] = "unknown"
            state["recoverySuppressed"] = True
            state["lastError"] = reason
            self._save(state)
            return self._public_state(state)

    def restore(
        self,
        *,
        force: bool = True,
        group: str = "recovery",
        source: str = "Firmware Route Recovery",
        port: str | None = None,
        baudrate: int | None = None,
        timeout: float | None = None,
        retries: int | None = None,
        fw_root: str | Path | None = None,
        dry_run: bool | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            state = self._load()
            if state["recoverySuppressed"] and not force:
                return {"skipped": True, "routeState": self._public_state(state)}
            desired = _route_from_payload(state["desired"])
            return self._apply(
                desired,
                group=group,
                source=source,
                port=port,
                baudrate=baudrate,
                timeout=timeout,
                retries=retries,
                fw_root=fw_root,
                dry_run=dry_run,
                clear_recovery_suppression=force,
            )

    def start_recovery_worker(self) -> None:
        if self._recovery_thread is not None and self._recovery_thread.is_alive():
            return
        self._recovery_stop.clear()

        def recover() -> None:
            while not self._recovery_stop.wait(RECOVERY_RETRY_SECONDS):
                state = self.status()
                if state.get("status") == "known" or state.get("recoverySuppressed"):
                    continue
                try:
                    self.restore(force=False)
                except Exception:
                    pass

        self._recovery_thread = threading.Thread(target=recover, daemon=True, name="houston-route-recovery")
        self._recovery_thread.start()

    def stop_recovery_worker(self) -> None:
        self._recovery_stop.set()
        if self._recovery_thread is not None:
            self._recovery_thread.join(timeout=1.0)
            self._recovery_thread = None
