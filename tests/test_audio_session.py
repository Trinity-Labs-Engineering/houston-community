from __future__ import annotations

from contextlib import ExitStack
from types import SimpleNamespace
import gc
import threading
import tempfile
import unittest
from unittest import mock

from models.objects.base.lib.pytarix.models import nam_profile
from backend.audio_session import (
    ResidentAudioSession,
    _defer_cyclic_collection,
    _runtime_pedal_identity,
    _song_mnam_descriptors,
    _song_ir_paths,
    build_resident_virtual_stack,
    bypass_resident_virtual_effects,
)
from backend.firmware_route_state import FirmwareRouteCoordinator
from backend.uart_history import _history_entry, transition_history_context
from models.objects.base.lib.pytarix.models._board_engine import (
    DEFAULT_NAM_SLIMMABLE_SIZE,
    Pedalboard,
    RUNTIME_RESIDENT_ONLY_KEY,
    RUNTIME_PREPARED_AMP_MODULES_KEY,
)
from models.objects.base.lib.pytarix.models.pedals.rpc.rpc import RpcRemoteError
from models.objects.base.route_contract import normalise_full_route


MANAGED_ROUTES = (
    ("system:capture_1", "houston_vl2_amp:in_0"),
    ("houston_vl2_amp:out_0", "houston_vl2_fx:in_0"),
    ("houston_vl2_fx:out_0", "system:playback_1"),
    ("system:capture_2", "houston_vl1_amp:in_0"),
    ("houston_vl1_amp:out_0", "houston_vl1_fx:in_0"),
    ("houston_vl1_fx:out_0", "system:playback_2"),
)


class FakeRoutes:
    def __init__(self, events: list[tuple[object, ...]]) -> None:
        self.events = events
        self.applied = {"routeIov": 0x0A, "routeSlots": 0, "routeMisc": 0}
        self.fail_route_iov: int | None = None
        self.fail_source: str | None = None
        self.guarded_supported = False
        self.prepared: dict[str, object] | None = None
        self.next_guard = 0
        self.fail_prepare = False
        self.fail_commit = False

    def canonicalise(self, route):
        return SimpleNamespace(
            route_iov=int(route["routeIov"]),
            route_slots=int(route.get("routeSlots", 0)),
            route_misc=int(route.get("routeMisc", 0)),
        )

    def apply_structured(
        self,
        route,
        *,
        group,
        source,
        skip_if_unchanged=False,
    ):
        if self.prepared is not None:
            raise RuntimeError(
                "A guarded firmware route is pending; refusing an unguarded route write."
            )
        route_iov = int(route["routeIov"])
        route_misc = int(route.get("routeMisc", 0))
        self.events.append(
            (
                "route",
                route_iov,
                group,
                source,
                route_misc,
                bool(skip_if_unchanged),
            )
        )
        if self.fail_route_iov == route_iov or self.fail_source == source:
            raise RuntimeError("target route rejected")
        self.applied = {
            "routeIov": route_iov,
            "routeSlots": int(route.get("routeSlots", 0)),
            "routeMisc": int(route.get("routeMisc", 0)),
        }
        return {
            "applied": dict(self.applied),
            "unchanged": bool(skip_if_unchanged),
        }

    def supports_prepared_route(self):
        return self.guarded_supported

    def prepare_structured(self, route, *, group, source):
        route_iov = int(route["routeIov"])
        route_slots = int(route.get("routeSlots", 0))
        route_misc = int(route.get("routeMisc", 0))
        if route_misc & 0x01:
            raise ValueError("Prepared scene route must describe an unmuted target.")
        self.events.append(
            ("route_prepare", route_iov, group, source, route_misc)
        )
        if self.fail_prepare:
            raise RuntimeError("guarded prepare acknowledgement lost")
        self.next_guard = (self.next_guard % 0xFF) + 1
        target = {
            "routeIov": route_iov,
            "routeSlots": route_slots,
            "routeMisc": route_misc,
        }
        self.applied = {**target, "routeMisc": route_misc | 0x01}
        self.prepared = {
            "guard": self.next_guard,
            "target": target,
        }
        return {
            "guard": self.next_guard,
            "target": target,
            "prepared": dict(self.prepared),
            "applied": dict(self.applied),
        }

    def commit_prepared(self, prepared, *, group, source):
        guard_payload = prepared.get("prepared", prepared)
        guard = int(guard_payload["guard"])
        self.events.append(("route_commit", guard, group, source))
        if self.fail_commit:
            raise RuntimeError("guarded commit acknowledgement lost")
        if self.prepared is None or guard != int(self.prepared["guard"]):
            raise RuntimeError("stale prepared route")
        self.applied = dict(self.prepared["target"])
        self.prepared = None
        return {
            "guard": guard,
            "applied": dict(self.applied),
        }

    def update_virtual_loops(self, **kwargs):
        self.events.append(
            (
                "bypass",
                kwargs["virtual_loop_1_enabled"],
                kwargs["virtual_loop_2_enabled"],
            )
        )
        self.applied["routeIov"] |= 0x0A
        return {"applied": dict(self.applied)}

    def status(self):
        if self.prepared is not None:
            return {
                "status": "pending",
                "desired": dict(self.prepared["target"]),
                "applied": dict(self.applied),
                "prepared": dict(self.prepared),
                "recoverySuppressed": True,
            }
        return {
            "status": "known",
            "desired": dict(self.applied),
            "applied": dict(self.applied),
            "prepared": None,
        }


class FakeGraph:
    def __init__(
        self,
        events: list[tuple[object, ...]],
        routes: tuple[tuple[str, str], ...] = MANAGED_ROUTES,
    ) -> None:
        self.events = events
        self.routes = tuple(routes)
        self.restore_error: Exception | None = None
        self.closed = False

    def snapshot_managed_guitarix_routes(self):
        self.events.append(("graph_snapshot", self.routes))
        return self.routes

    def set_split_taps(self, taps, *, parallel_buses=False):
        self.events.append(("split_taps", taps))
        return {1, 2}

    def default_houston_routes(self):
        self.events.append(("graph_default", self.routes))
        return self.routes

    def restore_routes_fast(self, routes, *, timeout_seconds):
        exact_routes = tuple(routes)
        self.events.append(
            ("graph_restore", exact_routes, float(timeout_seconds))
        )
        if self.restore_error is not None:
            raise self.restore_error
        return {
            "requested": len(exact_routes),
            "connected": len(exact_routes),
            "added": len(exact_routes),
            "alreadyConnected": 0,
            "missing": (),
            "elapsedMs": 4.25,
        }

    def verify_routes_exact(self, routes, *, timeout_seconds):
        exact_routes = tuple(routes)
        self.events.append(
            ("graph_verify", exact_routes, float(timeout_seconds))
        )
        if self.restore_error is not None:
            raise self.restore_error
        return {
            "requested": len(exact_routes),
            "connected": len(exact_routes),
            "missing": (),
            "unexpected": (),
            "elapsedMs": 1.25,
        }

    def close(self):
        self.closed = True
        self.events.append(("graph_close",))


class FakeSocket:
    def __init__(self, stack_id: str, events: list[tuple[object, ...]]) -> None:
        self.stack_id = stack_id
        self.events = events
        self.state = "running"
        self.active = True
        self.engine_ready = True
        self.generation = 0
        self.amp_callbacks = 100
        self.fx_callbacks = 100
        self.freeze_callbacks = False
        self.fail_method: str | None = None
        self.fail_method_count: int | None = None
        self.fail_exception: Exception | None = None
        self.scene_ack_override: dict[str, object] | None = None

    def _status(self, *, changed: bool = False):
        if self.active and not self.freeze_callbacks:
            self.amp_callbacks += 1
            self.fx_callbacks += 1
        return {
            "ok": 1,
            "changed": int(changed),
            "active": int(self.active),
            "allActive": int(self.active),
            "anyActive": int(self.active),
            "inactive": int(not self.active),
            "ampActive": int(self.active),
            "fxActive": int(self.active),
            "ampPresent": 1,
            "fxPresent": 1,
            "singleClient": 0,
            "generation": self.generation,
            "transitionUsecs": 50,
            "ampCallbackCount": self.amp_callbacks,
            "fxCallbackCount": self.fx_callbacks,
            "ampCallbacksSinceActivate": self.amp_callbacks,
            "fxCallbacksSinceActivate": self.fx_callbacks,
            "ampRampMode": 4,
            "fxRampMode": 4,
            "engineReady": int(self.engine_ready and self.state == "running"),
            "ampRc": 0,
            "fxRc": 0,
            "rollbackAmpRc": 0,
            "rollbackFxRc": 0,
            "rollbackIncomplete": 0,
            "lastError": "",
        }

    def notify(self, method, params):
        self.events.append(("notify", self.stack_id, method, tuple(params)))
        if method == "setstate":
            self.state = str(params[0])

    def request(self, method, params, *, timeout_seconds=None):
        self.events.append(("request", self.stack_id, method, tuple(params)))
        if method == self.fail_method and (
            self.fail_method_count is None or self.fail_method_count > 0
        ):
            if self.fail_method_count is not None:
                self.fail_method_count -= 1
            if self.fail_exception is not None:
                raise self.fail_exception
            raise RuntimeError(f"{self.stack_id} {method} failed")
        if method == "getstate":
            return SimpleNamespace(result=self.state)
        if method == "set_split_blend":
            return SimpleNamespace(result=params[0])
        if method == "jack_status":
            return SimpleNamespace(result=self._status())
        if method == "jack_deactivate":
            changed = self.active
            self.active = False
            self.generation += int(changed)
            return SimpleNamespace(result=self._status(changed=changed))
        if method == "jack_activate":
            changed = not self.active
            self.active = True
            self.generation += int(changed)
            return SimpleNamespace(result=self._status(changed=changed))
        if method in {"set_scene", "set_scene_muted"}:
            topology_changed = any(
                str(parameter_name).endswith(".on_off")
                for parameter_name in params[::2]
            )
            acknowledgement: dict[str, object] = {
                "applied": len(params) // 2,
                "topologyChanged": topology_changed,
                "chainCommitted": topology_changed,
                "chainSettled": True,
                "rampSuppressed": method == "set_scene_muted" and topology_changed,
                "audioReady": True,
            }
            if self.scene_ack_override is not None:
                acknowledgement.update(self.scene_ack_override)
            return SimpleNamespace(
                result=acknowledgement
            )
        if method in {"prepare_mnam_models", "prepare_nam_models", "prepare_ir_configs", "prepare_inline_ir_configs"}:
            requested = len(params) - 1 if method in {"prepare_ir_configs", "prepare_inline_ir_configs"} else (len(params) - 1) // 3
            return SimpleNamespace(
                result={
                    "requested": requested,
                    "activeHits": 0,
                    "cacheHits": 0,
                    "loaded": requested,
                    "capacity": 8,
                    "hostSampleRate": 48000,
                    "rapidSwitchReady": True,
                }
            )
        raise AssertionError(f"unexpected RPC method {method!r}")


class FakeClock:
    def __init__(self) -> None:
        self._value = 10.0
        self._lock = threading.Lock()

    def monotonic(self) -> float:
        with self._lock:
            return self._value

    def sleep(self, seconds: float) -> None:
        with self._lock:
            self._value += max(float(seconds), 0.001)


class ResidentAudioSessionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.events: list[tuple[object, ...]] = []
        self.routes = FakeRoutes(self.events)
        self.graph = FakeGraph(self.events)
        self.clock = FakeClock()
        self.context = SimpleNamespace(
            firmware_routes=self.routes,
            runtime_services={},
            runtime_services_lock=threading.RLock(),
            runtime_virtual_configs={},
        )
        self.sockets = {
            7000: FakeSocket("primary", self.events),
            7001: FakeSocket("secondary", self.events),
        }

        def timing_reporter(event, **fields):
            self.events.append(("timing", event, dict(fields)))

        self.session = ResidentAudioSession(
            self.context,
            socket_factory=lambda port, **_kwargs: self.sockets[int(port)],
            sleep=self.clock.sleep,
            monotonic=self.clock.monotonic,
            state_timeout=0.05,
            ready_timeout=0.05,
            graph_client_factory=lambda: self.graph,
            timing_reporter=timing_reporter,
        )

    def tearDown(self) -> None:
        self.session.shutdown_service()

    def _event_index(self, predicate) -> int:
        return next(
            index
            for index, event in enumerate(self.events)
            if predicate(event)
        )

    def _request_indexes(self, method: str) -> list[int]:
        return [
            index
            for index, event in enumerate(self.events)
            if event[0] == "request" and event[2] == method
        ]

    def _go_analogue(self) -> dict[str, object]:
        return self.session.activate(
            {"routeIov": 0x0A, "routeSlots": 3, "routeMisc": 4},
            primary=[],
            secondary=[],
        )

    def test_guarded_virtual_scene_restores_collection_after_failed_prepare(self):
        self.routes.guarded_supported = True
        enabled = gc.isenabled()
        self.addCleanup(gc.enable if enabled else gc.disable)
        gc.enable()

        def fail_under_guard(*args, **kwargs):
            self.assertFalse(gc.isenabled())
            raise RuntimeError("prepare failed")

        with mock.patch.object(self.routes, "prepare_structured", side_effect=fail_under_guard):
            with self.assertRaisesRegex(RuntimeError, "prepare failed"):
                self.session.activate(
                    {"routeIov": 0x50, "routeSlots": 0, "routeMisc": 0,
                     "virtualRoute": {"v1": 1, "v2": 6}}, primary=[], secondary=[],
                )
        self.assertTrue(gc.isenabled())

    def test_overlapping_collection_guards_preserve_the_callers_state(self):
        enabled = gc.isenabled()
        self.addCleanup(gc.enable if enabled else gc.disable)
        for initially_enabled in (True, False):
            (gc.enable if initially_enabled else gc.disable)()
            with ExitStack() as first, ExitStack() as second:
                first.enter_context(_defer_cyclic_collection())
                second.enter_context(_defer_cyclic_collection())
                first.close()
                self.assertFalse(gc.isenabled())
            self.assertEqual(gc.isenabled(), initially_enabled)

    def test_split_scene_sets_both_taps_before_unmute_and_clears_on_legacy_recall(self):
        route = {"routeIov": 0x50, "routeSlots": 0, "routeMisc": 0, "virtualRoute": {"v1": 1, "v2": 6}}
        split = {"2": {"taps": ["pre", "post"], "blend": 37}}
        self.session.activate({**route, "virtualSplits": split}, primary=[], secondary=[])
        cable = self.events.index(("split_taps", {2: ("pre", "post")}))
        blend = self.events.index(("request", "secondary", "set_split_blend", (37,)))
        unmute = self._event_index(lambda e: e[0] == "route" and e[3] == "Resident Scene Unmute Route")
        self.assertLess(cable, blend)
        self.assertLess(blend, unmute)
        self.events.clear()
        self.session.activate(route, primary=[], secondary=[])
        self.assertIn(("split_taps", {}), self.events)
        self.assertIn(("request", "secondary", "set_split_blend", (0,)), self.events)

    def test_precompiled_scene_warms_exact_payload_and_skips_hot_pool_rebuild(self) -> None:
        self.routes.guarded_supported = True
        stacks = {
            "primary": [{"id": "drive", "enabled": True, "metadata": {"enabled": True}}],
            "secondary": [{"id": "delay", "enabled": True}],
        }
        pool = {
            "primary": [stacks["primary"], [{"id": "chorus", "enabled": True}]],
            "secondary": [stacks["secondary"]],
        }
        configs = {lane: mock.Mock() for lane in ("primary", "secondary")}
        with mock.patch.object(self.session, "_config_for_stack",
                               side_effect=lambda lane, _socket: configs[lane]):
            compiled = self.session.compile_scene_stacks(stacks, pool)
        self.assertEqual(self.events, [])
        for lane in configs:
            configs[lane].prepare_sync_source.assert_called_once_with(compiled["virtualStacks"][lane])

        with (
            mock.patch("backend.audio_session.build_resident_virtual_stack",
                       side_effect=AssertionError("must compile before activation")),
            mock.patch.object(self.session, "_sync_stacks", return_value=compiled["virtualStacks"]) as sync,
            mock.patch.object(self.session, "stage_stacks", wraps=self.session.stage_stacks) as stage,
        ):
            activated = self.session.activate(
                {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
                primary=compiled["virtualStacks"]["primary"],
                secondary=compiled["virtualStacks"]["secondary"],
                stack_pool={}, resident_stacks_prepared=True,
                resident_pool_ordering=compiled["poolOrdering"],
                reassert_resident_state=True,
            )
        self.assertEqual(activated["poolOrdering"], compiled["poolOrdering"])
        self.assertTrue(sync.call_args.kwargs["retain_bypassed_plugins"])
        self.assertTrue(sync.call_args.kwargs["reassert_bypassed_plugins"])
        self.assertTrue(sync.call_args.kwargs["externally_muted"])
        self.assertEqual(stage.call_count, 1)
        compiled["virtualStacks"]["primary"][0]["metadata"]["enabled"] = False
        self.assertTrue(self.session._staged_stack_payloads["primary"][0]["metadata"]["enabled"])

    def test_resident_merge_owns_nested_payloads_without_mutating_source(self) -> None:
        source = [{"id": "drive", "enabled": True,
                   "metadata": {"enabled": True, "nested": {"value": 3}}}]
        resident = build_resident_virtual_stack([], [source])
        self.assertFalse(resident[0]["metadata"]["enabled"])
        resident[0]["metadata"]["nested"]["value"] = 7
        self.assertTrue(source[0]["metadata"]["enabled"])
        self.assertEqual(source[0]["metadata"]["nested"]["value"], 3)

    def test_every_compact_catalog_effect_resolves_to_its_physical_pool_identity(
        self,
    ) -> None:
        effects = [
            entry
            for entry in Pedalboard().get_virtual_pedal_library()
            if str(entry.get("type") or "").strip().lower() != "amp"
        ]

        self.assertTrue(effects)
        for entry in effects:
            # Old compact presets contain only the stable catalog id/category;
            # definitions and derived metadata are restored later by the board.
            compact = {"id": entry["id"], "type": entry["type"]}
            identity = _runtime_pedal_identity(compact)
            expected_prefix = str(
                entry["metadata"]["runtime_gtx_prefix"]
            ).strip().lower()
            self.assertEqual(identity, ("effect", expected_prefix))

        # Compact Percolator voicings occupy one physical slot in the song pool.
        voices = [[{"id": entry["id"], "type": entry["type"]}] for entry in effects
                  if entry["metadata"]["runtime_gtx_prefix"] == "audition_percolator"]
        self.assertEqual(len(voices), 2)
        self.assertEqual(len(build_resident_virtual_stack(voices[0], voices)), 1)

        low_high_pass = next(
            entry for entry in effects if entry["name"] == "Low/High Pass Filter"
        )
        resident = build_resident_virtual_stack(
            [low_high_pass],
            [[{"id": low_high_pass["id"], "type": low_high_pass["type"]}]],
        )
        self.assertEqual(len(resident), 1)

    def test_analogue_bypass_keeps_pool_members_but_disables_non_amp_effects(self) -> None:
        stacks, resident_count, newly_bypassed_count = bypass_resident_virtual_effects(
            {
                "primary": [
                    {"id": "echo", "type": "delay", "enabled": True},
                    {"id": "amp", "type": "amp", "enabled": True},
                ],
                "secondary": [
                    {"id": "reverb", "type": "reverb", "enabled": False},
                ],
            }
        )

        self.assertEqual(resident_count, 2)
        self.assertEqual(newly_bypassed_count, 1)
        self.assertFalse(stacks["primary"][0]["enabled"])
        self.assertTrue(stacks["primary"][1]["enabled"])
        self.assertFalse(stacks["secondary"][0]["enabled"])

        metadata_amp, resident_count, _newly_bypassed_count = (
            bypass_resident_virtual_effects(
                {
                    "primary": [
                        {
                            "id": "legacy-amp",
                            "effect_type": "HoustonObject",
                            "metadata": {"type": "amp", "enabled": True},
                        }
                    ],
                    "secondary": [],
                }
            )
        )
        self.assertEqual(resident_count, 0)
        self.assertTrue(metadata_amp["primary"][0]["metadata"]["enabled"])

    def test_song_pool_keeps_unique_plugins_resident_and_overlays_active_scene(self) -> None:
        pool = [
            [
                {
                    "id": "drive",
                    "instance_id": "drive-song-instance",
                    "enabled": True,
                    "parameters": {"gain": 0.2},
                    "metadata": {"gtx_name": "gxdrive.gain"},
                },
                {
                    "id": "song-amp-a",
                    "type": "amp",
                    "instance_id": "amp-song-instance",
                    "metadata": {"nam_path": "/models/clean.nam"},
                },
            ],
            [
                {
                    "id": "drive-alias",
                    "instance_id": "drive-preset-two",
                    "parameters": {"gain": 0.9},
                    "metadata": {"gtx_name": "gxdrive.gain"},
                },
                {
                    "id": "delay",
                    "instance_id": "delay-song-instance",
                    "parameters": {"time": 0.4},
                },
            ],
        ]
        active = [
            {
                "id": "delay",
                "instance_id": "delay-preset-local",
                "parameters": {"time": 0.8},
            },
            {
                "id": "song-amp-b",
                "type": "amp",
                "instance_id": "amp-preset-local",
                "metadata": {
                    "nam_path": "/models/lead.nam",
                    "ir_path": "/irs/lead.wav",
                },
            },
        ]

        resident = build_resident_virtual_stack(active, pool)

        self.assertEqual([pedal["id"] for pedal in resident], ["delay", "song-amp-b", "drive"])
        self.assertFalse(resident[2]["enabled"])
        self.assertEqual(resident[0]["instance_id"], "delay-song-instance")
        self.assertEqual(resident[0]["parameters"]["time"], 0.8)
        self.assertEqual(resident[1]["instance_id"], "amp-song-instance")
        self.assertEqual(resident[1]["metadata"]["nam_path"], "/models/lead.nam")
        self.assertEqual(resident[1]["metadata"]["ir_path"], "/irs/lead.wav")
        self.assertFalse(resident[2]["metadata"]["enabled"])
        self.assertTrue(resident[2][RUNTIME_RESIDENT_ONLY_KEY])
        self.assertNotIn(RUNTIME_RESIDENT_ONLY_KEY, resident[1])
        self.assertNotIn(RUNTIME_RESIDENT_ONLY_KEY, resident[0])

    def test_resident_amp_metadata_cannot_become_blank_preset_state(self) -> None:
        pooled_amp = {
            "id": "ampeg-amp",
            "name": "AMPEG B15R",
            "type": "amp",
            "instance_id": "song-amp-instance",
            "metadata": {
                "amp_stage_config": {
                    "head": {"tubeIndex": 18},
                    "nam": {"enabled": True, "fileA": "/models/ampeg.nam"},
                    "ir": {"enabled": True, "cabFile": "/irs/ampeg.wav"},
                }
            },
        }
        resident_only = build_resident_virtual_stack([], [[pooled_amp]])
        board = Pedalboard.from_list(resident_only)

        self.assertTrue(resident_only[0][RUNTIME_RESIDENT_ONLY_KEY])
        self.assertEqual(board.to_logical_list(), [])
        self.assertIsNone(board.get_amp_stage_state())

        blank_amp = {
            "id": "virtual-amp-stack",
            "name": "Virtual Amp",
            "type": "amp",
            "instance_id": "virtual-amp-stack-loop1",
            "metadata": {
                "amp_stage_config": {
                    "head": {"tubeIndex": 18},
                    "nam": {"enabled": True, "fileA": "", "fileB": ""},
                    "ir": {"enabled": False, "cabFile": ""},
                }
            },
        }
        active = build_resident_virtual_stack([blank_amp], [[pooled_amp]])
        active_board = Pedalboard.from_list(active)
        logical = active_board.to_logical_list()

        self.assertEqual(len(logical), 1)
        self.assertNotIn(RUNTIME_RESIDENT_ONLY_KEY, logical[0])
        self.assertEqual(
            active_board.get_amp_stage_state()["nam"]["fileA"],
            "",
        )
        self.assertEqual(
            active_board.get_amp_stage_state()["ir"]["cabFile"],
            "",
        )

    def test_song_pool_derives_one_compatible_topological_resident_order(self) -> None:
        drive = {"id": "drive"}
        fuzz = {"id": "fuzz"}
        amp = {"id": "amp", "type": "amp"}
        ordering: dict[str, object] = {}

        resident = build_resident_virtual_stack(
            [fuzz, amp],
            [[drive, amp], [fuzz, amp]],
            ordering_metadata=ordering,
        )

        self.assertEqual([pedal["id"] for pedal in resident], ["drive", "fuzz", "amp"])
        self.assertFalse(resident[0]["enabled"])
        self.assertTrue(resident[1]["enabled"])
        self.assertTrue(resident[2]["enabled"])
        self.assertEqual(ordering["strategy"], "pool-topological")
        self.assertFalse(ordering["fallback"])
        self.assertEqual(
            ordering["residentOrder"],
            ["effect:drive", "effect:fuzz", "amp:fixed-chain"],
        )

    def test_song_pool_preserves_active_order_when_presets_disagree(self) -> None:
        drive = {"id": "drive"}
        amp = {"id": "amp", "type": "amp"}
        ordering: dict[str, object] = {}

        resident = build_resident_virtual_stack(
            [amp, drive],
            [[drive, amp], [amp, drive]],
            ordering_metadata=ordering,
        )

        self.assertEqual([pedal["id"] for pedal in resident], ["amp", "drive"])
        self.assertEqual(ordering["strategy"], "active-order-fallback")
        self.assertTrue(ordering["fallback"])
        self.assertEqual(ordering["fallbackReason"], "active-order-conflicts-with-song-pool")
        self.assertEqual(ordering["normalizedConstraintCount"], 1)

    def test_saved_nam_before_eq_survives_an_older_prepared_pool(self) -> None:
        nam = {"id": "neural-nam", "instance_id": "saved-nam", "parameters": {"input": 5.7, "output": 9.3}}
        eq = {"id": "eq"}
        amp = {"id": "amp", "type": "amp"}
        resident = build_resident_virtual_stack(
            [nam, eq, amp],
            [[eq, {**nam, "instance_id": "pooled-nam"}, amp, {"id": "delay"}]],
        )
        self.assertEqual([pedal["id"] for pedal in resident], ["neural-nam", "eq", "amp", "delay"])
        self.assertEqual(resident[0]["instance_id"], "pooled-nam")
        self.assertEqual(resident[0]["parameters"], nam["parameters"])
        self.assertFalse(resident[3]["enabled"])

    def test_prepare_song_pool_extends_live_rack_without_forced_reconciliation(self) -> None:
        self.session.stage_stacks(primary=[{"id": "drive", "enabled": True}], secondary=[])
        pool = {
            "primary": [[{"id": "drive"}, {"id": "delay"}]],
            "secondary": [[]],
        }
        known: set[tuple[str, str]] = set()
        newly_materialized: list[set[tuple[str, str]]] = []

        def sync(primary, secondary, **_kwargs):
            requested = {
                (stack_id, str(pedal["id"]))
                for stack_id, stack in (("primary", primary), ("secondary", secondary))
                for pedal in stack
            }
            newly_materialized.append(requested - known)
            known.update(requested)
            return {"primary": list(primary), "secondary": list(secondary)}

        with mock.patch.object(
            self.session,
            "_sync_stacks",
            side_effect=sync,
        ) as sync_stacks:
            prepared = self.session.prepare_song_pool(stack_pool=pool)
            route_events_after_prepare = [
                event for event in self.events if event[0].startswith("route")
            ]
            activated = self.session.activate(
                {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
                primary=[{"id": "delay", "enabled": True}],
                secondary=[],
                stack_pool=pool,
            )

        self.assertTrue(prepared["poolReady"])
        self.assertTrue(prepared["rapidSwitchReady"])
        self.assertEqual(
            newly_materialized[0],
            {("primary", "drive"), ("primary", "delay")},
        )
        self.assertEqual(newly_materialized[1], set())
        self.assertFalse(
            sync_stacks.call_args_list[0].kwargs["reconcile_runtime_inventory"]
        )
        self.assertNotIn(
            "reconcile_runtime_inventory",
            sync_stacks.call_args_list[1].kwargs,
        )
        self.assertEqual(route_events_after_prepare, [])
        self.assertTrue(
            prepared["poolOrdering"]["primary"]["seededFromCurrentOrder"]
        )
        self.assertEqual(activated["poolOrdering"]["primary"]["strategy"], "pool-topological")

    def test_preparing_a_song_keeps_the_audible_graph_until_activation(self):
        drive = {"id": "drive", "enabled": True}
        delay = {"id": "delay", "enabled": True}
        self.session.activate({"routeIov": 0x02}, primary=[drive], secondary=[])
        before = self.session._current_stacks()
        with mock.patch.object(self.session, "_sync_stacks", wraps=self.session._sync_stacks) as sync:
            prepared = self.session.prepare_song_pool(stack_pool={"primary": [[drive], [delay]]})
            sync.assert_not_called()
            self.assertEqual(self.session._current_stacks(), before)
            self.assertTrue(prepared["poolReady"])
            self.assertEqual([p["id"] for p in prepared["virtualStacks"]["primary"]], ["drive", "delay"])
            self.session.activate({"routeIov": 0x02}, primary=[delay], secondary=[])
            sync.assert_called_once()

    def test_inventory_reconciliation_is_applied_independently_to_both_lanes(self) -> None:
        configs = {
            stack_id: mock.Mock(
                sync=mock.Mock(return_value=[{"id": f"{stack_id}-effect"}]),
                last_scene_ack={
                    "applied": 1,
                    "topologyChanged": True,
                    "chainCommitted": True,
                    "chainSettled": True,
                    "rampSuppressed": False,
                    "batchCount": 2,
                },
            )
            for stack_id in ("primary", "secondary")
        }
        primary = [{"id": "primary-effect"}]
        secondary = [{"id": "secondary-effect"}]

        with mock.patch.object(
            self.session,
            "_config_for_stack",
            side_effect=lambda stack_id, _sock: configs[stack_id],
        ):
            synced = self.session._sync_stacks(
                primary,
                secondary,
                retain_bypassed_plugins=True,
                reconcile_runtime_inventory=True,
            )

        self.assertEqual(synced["primary"], primary)
        self.assertEqual(synced["secondary"], secondary)
        for stack_id, payload in (
            ("primary", primary),
            ("secondary", secondary),
        ):
            configs[stack_id].sync.assert_called_once_with(
                payload,
                retain_bypassed_plugins=True,
                reassert_bypassed_plugins=False,
                reconcile_runtime_inventory=True,
                externally_muted=False,
            )

    def test_song_pool_prepares_slot_affine_mnam_models_before_stack_sync(self) -> None:
        amp_a = {
            "id": "amp-a",
            "type": "amp",
            "metadata": {
                "amp_stage_config": {
                    "nam": {
                        "dualMode": True,
                        "fileA": "/models/shared.nam",
                        "fileB": "/models/shared.nam",
                    }
                }
            },
        }
        amp_b = {
            "id": "amp-b",
            "type": "amp",
            "metadata": {
                "amp_stage_config": {
                    "nam": {
                        "dualMode": False,
                        "fileA": "/models/lead.nam",
                    }
                }
            },
        }
        pool = {"primary": [[amp_a], [amp_b]], "secondary": [[]]}
        descriptors = _song_mnam_descriptors(pool["primary"])

        self.assertEqual(
            [(item["slot"], item["path"]) for item in descriptors],
            [
                ("A", "/models/shared.nam"),
                ("B", "/models/shared.nam"),
                ("A", "/models/lead.nam"),
            ],
        )
        self.assertEqual(
            {item["size"] for item in descriptors},
            {DEFAULT_NAM_SLIMMABLE_SIZE},
        )

        with mock.patch.object(
            self.session,
            "_sync_stacks",
            return_value={"primary": [], "secondary": []},
        ):
            prepared = self.session.prepare_song_pool(stack_pool=pool)

        prepare_requests = [
            event
            for event in self.events
            if event[:3] == ("request", "primary", "prepare_mnam_models")
        ]
        self.assertEqual(len(prepare_requests), 1)
        params = prepare_requests[0][3]
        self.assertTrue(str(params[0]).startswith("song-"))
        self.assertEqual(params[1::3], ("A", "B", "A"))
        self.assertEqual(set(params[3::3]), {DEFAULT_NAM_SLIMMABLE_SIZE})
        self.assertTrue(prepared["rapidSwitchReady"])
        self.assertEqual(prepared["mnamPreparation"]["primary"]["requested"], 3)

    def test_worst_case_song_pair_prepares_all_four_nam_slots_and_irs_per_lane(self) -> None:
        self.enterContext(mock.patch.object(nam_profile, "has_lite", return_value=True))
        self.enterContext(mock.patch.object(nam_profile, "MODE", "lite"))
        pool = {}
        for lane in ("primary", "secondary"):
            pool[lane] = []
            for scene in range(6):
                pedals = [
                    {"id": f"neural-{prefix}", "type": "neural", "metadata": {
                        "runtime_gtx_prefix": prefix,
                        "nam_path": f"/models/{lane}-{scene}-{prefix}.nam",
                    }} for prefix in ("nam", "snam")
                ]
                pedals.extend({"id": f"fx-{scene}-{slot}"} for slot in range(3))
                pedals.append({"id": "amp", "type": "amp", "metadata": {"amp_stage_config": {
                    "nam": {"enabled": True, "dualMode": True,
                            "fileA": f"/models/{lane}-{scene}-a.nam",
                            "fileB": f"/models/{lane}-{scene}-b.nam"},
                    "ir": {"enabled": True, "cabFile": f"/irs/{lane}-{scene}.wav"},
                }}})
                pool[lane].append(pedals)
        with mock.patch.object(self.session, "_sync_stacks", return_value={"primary": [], "secondary": []}):
            prepared = self.session.prepare_song_pool(stack_pool=pool)
        for lane in ("primary", "secondary"):
            self.assertEqual(prepared["mnamPreparation"][lane]["requested"], 24)
            self.assertEqual(prepared["irPreparation"][lane]["requested"], 6)
            slots = [model["slot"] for model in _song_mnam_descriptors(pool[lane])]
            self.assertEqual({slot: slots.count(slot) for slot in set(slots)},
                             {"NAM": 6, "SNAM": 6, "A": 6, "B": 6})
        self.assertTrue(prepared["rapidSwitchReady"])

    def test_song_pool_retains_modules_from_each_builtin_amp_recipe(self) -> None:
        def amp(model):
            return {"id": "amp", "type": "amp", "metadata": {"amp_stage_config": {
                "head": {"enabled": True, "modelId": model},
                "nam": {"enabled": False},
                "ir": {"modelId": "cabinet", "enabled": True},
            }}}
        first = amp("marshall-jcm800")
        second = amp("fender-princeton-aa1164")
        resident = build_resident_virtual_stack([second], [[first], [second]])
        self.assertIn("JCM800Pre", resident[0][RUNTIME_PREPARED_AMP_MODULES_KEY])
        self.assertIn("poweramp", resident[0][RUNTIME_PREPARED_AMP_MODULES_KEY])
        self.assertIn("cab", resident[0][RUNTIME_PREPARED_AMP_MODULES_KEY])
        logical = Pedalboard.from_list(resident).to_logical_list()
        self.assertNotIn(RUNTIME_PREPARED_AMP_MODULES_KEY, logical[0])
        from models.objects.base.lib.virtual_config import VirtualConfig
        config = VirtualConfig.from_source(resident)
        self.assertIn(RUNTIME_PREPARED_AMP_MODULES_KEY, config.to_list()[0])
        self.assertNotIn(RUNTIME_PREPARED_AMP_MODULES_KEY, config.to_dict()["pedals"][0])
        self.assertNotIn(RUNTIME_PREPARED_AMP_MODULES_KEY,
                         Pedalboard.from_list(resident).pedals[0].to_storage_dict())
        board = Pedalboard.from_list(resident)
        with mock.patch.object(board, "_write_json") as write:
            board.save("/tmp/prepared-amp-storage-test.json")
        self.assertNotIn(RUNTIME_PREPARED_AMP_MODULES_KEY, write.call_args.args[1][0])
        first["metadata"]["amp_stage_config"]["ir"]["cabFile"] = "/irs/hidden-editor-selection.wav"
        self.assertEqual(_song_ir_paths([[first]]), [])

    def test_song_pool_includes_pedal_nam_and_distinct_enabled_irs(self) -> None:
        self.enterContext(mock.patch.object(nam_profile, "has_lite", return_value=True))
        def pedal(path, enabled=True):
            return {"id": "neural-nam", "type": "neural", "enabled": enabled,
                    "metadata": {"runtime_gtx_prefix": "nam", "nam_path": path}}

        def amp(path, enabled=True):
            return {"id": "amp", "type": "amp", "metadata": {"amp_stage_config": {
                "nam": {"enabled": False}, "ir": {"enabled": enabled, "cabFile": path}}}}

        pool = {"primary": [
            [pedal("/models/drive.nam"), amp("/irs/clean.wav")],
            [pedal("/models/drive.nam"), amp("/irs/lead.wav")],
            [pedal("/models/unused.nam", False), amp("/irs/unused.wav", False)],
        ], "secondary": [[pedal("/models/fuzz.nam"), amp("/irs/clean.wav")]]}
        with mock.patch.object(self.session, "_sync_stacks", return_value={"primary": [], "secondary": []}):
            prepared = self.session.prepare_song_pool(stack_pool=pool)
        requests = {(e[1], e[2]): e[3] for e in self.events if e[0] == "request"}
        self.assertEqual(requests[("primary", "prepare_nam_models")][1:3], ("NAM", "/models/drive.nam"))
        self.assertEqual(requests[("secondary", "prepare_nam_models")][1:3], ("NAM", "/models/fuzz.nam"))
        irs = requests[("primary", "prepare_ir_configs")][1:]
        self.assertEqual([v["jconv.IRFile"] for v in irs], ["clean.wav", "lead.wav"])
        self.assertTrue(all(v["jconv.Normalize"] == 1 for v in irs))
        self.assertTrue(prepared["rapidSwitchReady"])
        self.assertEqual(prepared["irPreparation"]["primary"]["requested"], 2)
        self.assertEqual(prepared["irPreparation"]["secondary"]["requested"], 1)

    def test_ir_prepare_failure_does_not_claim_rapid_switch_readiness(self) -> None:
        amp = {"id": "amp", "type": "amp", "metadata": {"amp_stage_config": {
            "nam": {"enabled": False}, "ir": {"enabled": True, "cabFile": "/irs/clean.wav"}}}}
        self.sockets[7000].fail_method = "prepare_ir_configs"
        self.sockets[7000].fail_exception = RuntimeError("IR cache full")
        with mock.patch.object(self.session, "_sync_stacks", return_value={"primary": [], "secondary": []}):
            prepared = self.session.prepare_song_pool(stack_pool={"primary": [[amp]], "secondary": [[]]})
        self.assertFalse(prepared["poolReady"])
        self.assertFalse(prepared["rapidSwitchReady"])
        self.assertIn("IR cache full", prepared["irPreparation"]["primary"]["error"])

    def test_song_mnam_plan_contains_only_audible_amp_resources(self) -> None:
        def amp(
            name: str,
            *,
            amp_enabled: bool = True,
            nam_enabled: bool = True,
            dual_mode: bool = True,
        ) -> dict[str, object]:
            return {
                "id": name,
                "type": "amp",
                "enabled": amp_enabled,
                "metadata": {
                    "amp_stage_config": {
                        "nam": {
                            "enabled": nam_enabled,
                            "dualMode": dual_mode,
                            "fileA": f"/models/{name}-a.nam",
                            "fileB": f"/models/{name}-b.nam",
                        }
                    }
                },
            }

        descriptors = _song_mnam_descriptors(
            [
                [amp("active")],
                [amp("amp-off", amp_enabled=False)],
                [amp("stage-off", nam_enabled=False)],
                [amp("single", dual_mode=False)],
            ]
        )

        self.assertEqual(
            [(item["slot"], item["path"]) for item in descriptors],
            [
                ("A", "/models/active-a.nam"),
                ("B", "/models/active-b.nam"),
                ("A", "/models/single-a.nam"),
            ],
        )

    def test_scene_activation_syncs_resident_pool_instead_of_preset_structure(self) -> None:
        active = [{"id": "delay", "instance_id": "delay-local"}]
        pool = {
            "primary": [[{"id": "drive", "instance_id": "drive-song"}], active],
            "secondary": [[]],
        }
        with mock.patch.object(
            self.session,
            "_sync_stacks",
            side_effect=lambda primary, secondary, **_kwargs: {
                "primary": list(primary),
                "secondary": list(secondary),
            },
        ) as sync_stacks:
            self.session.activate(
                {"routeIov": 0x02, "routeSlots": 0, "routeMisc": 0},
                primary=active,
                secondary=[],
                stack_pool=pool,
            )

        synced_primary = sync_stacks.call_args.args[0]
        self.assertEqual([pedal["id"] for pedal in synced_primary], ["drive", "delay"])
        self.assertFalse(synced_primary[0]["enabled"])
        self.assertEqual(synced_primary[1]["instance_id"], "delay-local")
        self.assertTrue(sync_stacks.call_args.kwargs["retain_bypassed_plugins"])
        self.assertTrue(sync_stacks.call_args.kwargs["reassert_bypassed_plugins"])

    def test_scene_status_exposes_each_lane_set_scene_acknowledgement(self) -> None:
        primary = [
            {
                "id": "delay-test",
                "name": "Test Delay",
                "type": "delay",
                "instance_id": "delay-1",
                "enabled": True,
                "parameter_defs": [
                    {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
                ],
                "parameters": {"time": 0.5},
            }
        ]

        result = self.session.activate(
            {"routeIov": 0x02, "routeSlots": 0, "routeMisc": 0},
            primary=primary,
            secondary=[],
        )

        timings = result["latestTimings"]
        for stack_id in ("primary", "secondary"):
            prefix = f"{stack_id}SetScene"
            self.assertIn(f"{prefix}Applied", timings)
            self.assertIn(f"{prefix}TopologyChanged", timings)
            self.assertIn(f"{prefix}ChainCommitted", timings)
            self.assertEqual(timings[f"{prefix}ChainSettled"], 1.0)
            self.assertEqual(timings[f"{prefix}AudioReady"], 1.0)
            self.assertEqual(
                timings[f"{prefix}AudioReadyCompatibilityHold"],
                0.0,
            )
            self.assertEqual(timings[f"{prefix}LegacyFallback"], 0.0)
            self.assertEqual(timings[f"{prefix}BatchCount"], 1.0)

    def test_lane_workers_preserve_transition_and_detailed_engine_acknowledgements(self) -> None:
        engine_details = {
            "processingTopologyChanged": False,
            "rtStateChanged": True,
            "steadyReady": None,
            "readinessBoundary": "callback-entry",
            "sceneControlBarrierFinished": True,
            "stereoAudioCycleFinished": False,
            "phaseTimingsMs": {"smootherBarrier": 1.25, "audioCycleWait": 2.5},
        }
        for sock in self.sockets.values():
            sock.scene_ack_override = dict(engine_details)
        records = []
        self.session._timing_reporter = lambda event, **fields: records.append(
            _history_entry(event, fields)
        )
        with transition_history_context(transitionId="switch-42", slot=2):
            self.session.activate(
                {"routeIov": 0x02, "routeSlots": 0, "routeMisc": 0},
                primary=[], secondary=[],
            )
        lanes = [r for r in records if r["event"] == "audio_session.guitarix_scene_timing"]
        self.assertEqual({r["lane"] for r in lanes}, {"primary", "secondary"})
        for record in lanes:
            self.assertEqual(record["transitionId"], "switch-42")
            self.assertEqual(record["slot"], 2)
            acknowledgements = record["acknowledgement"]["engineAcknowledgements"]
            self.assertTrue(acknowledgements)
            for ack in acknowledgements:
                for key, value in engine_details.items():
                    self.assertEqual(ack[key], value)

    def test_analogue_scene_keeps_both_jack_chains_active(self) -> None:
        result = self._go_analogue()

        route_events = [event for event in self.events if event[0] == "route"]
        self.assertEqual(
            [event[3] for event in route_events],
            ["Resident Scene Muted Route", "Resident Scene Unmute Route"],
        )
        self.assertEqual(self._request_indexes("jack_deactivate"), [])
        self.assertEqual(result["state"], "running")
        self.assertEqual(result["clientActivity"], "active")
        self.assertTrue(result["callbacksActive"])
        self.assertTrue(result["outputReady"])
        self.assertEqual(result["standbyStrategy"], "resident-active-relay-gate")
        self.assertEqual(result["retainedConnectionCount"], 6)
        self.assertEqual(result["latestTimings"]["stackPreserved"], 1.0)
        self.assertNotIn("stackSyncMs", result["latestTimings"])
        self.assertFalse(result["virtualLoop1Enabled"])
        self.assertFalse(result["virtualLoop2Enabled"])
        self.assertTrue(result["analogueStandby"])
        self.assertTrue(result["standbyEffectsQuiet"])

    def test_analogue_scene_keeps_pool_resident_but_bypasses_loaded_effects(self) -> None:
        loaded = {
            "primary": [
                {
                    "id": "resident-amp",
                    "type": "amp",
                    "enabled": True,
                }
            ],
            "secondary": [{"id": "resident-delay", "enabled": True}],
        }
        with mock.patch.object(
            self.session,
            "_sync_stacks",
            return_value=loaded,
        ):
            self.session.activate(
                {"routeIov": 0x02, "routeSlots": 0, "routeMisc": 0},
                primary=loaded["primary"],
                secondary=loaded["secondary"],
            )

        self.events.clear()
        dry_pool = {
            "primary": [[{"id": "resident-amp", "type": "amp"}]],
            "secondary": [[{"id": "resident-delay"}]],
        }
        with mock.patch.object(
            self.session,
            "_sync_stacks",
            side_effect=lambda primary, secondary, **_kwargs: {
                "primary": list(primary),
                "secondary": list(secondary),
            },
        ) as sync_stacks:
            result = self.session.activate(
                {"routeIov": 0x0A, "routeSlots": 3, "routeMisc": 4},
                primary=[],
                secondary=[],
                stack_pool=dry_pool,
            )

        sync_stacks.assert_called_once()
        bypassed_primary, bypassed_secondary = sync_stacks.call_args.args
        self.assertTrue(bypassed_primary[0]["enabled"])
        self.assertFalse(bypassed_secondary[0]["enabled"])
        self.assertTrue(sync_stacks.call_args.kwargs["retain_bypassed_plugins"])
        self.assertTrue(sync_stacks.call_args.kwargs["reassert_bypassed_plugins"])
        self.assertEqual(result["virtualStacks"]["primary"], loaded["primary"])
        self.assertFalse(result["virtualStacks"]["secondary"][0]["enabled"])
        self.assertEqual(result["stagedStackSizes"], {"primary": 1, "secondary": 1})
        self.assertEqual(result["latestTimings"]["stackPreserved"], 1.0)
        self.assertEqual(result["latestTimings"]["residentEffectCount"], 1.0)
        self.assertEqual(
            result["latestTimings"]["residentEffectsNewlyBypassed"],
            1.0,
        )

        with mock.patch.object(
            self.session,
            "_sync_stacks",
            return_value=loaded,
        ) as sync_stacks:
            warm_result = self.session.activate(
                {"routeIov": 0x02, "routeSlots": 0, "routeMisc": 0},
                primary=loaded["primary"],
                secondary=loaded["secondary"],
            )
        sync_stacks.assert_called_once_with(
            loaded["primary"],
            loaded["secondary"],
            externally_muted=True,
        )
        self.assertNotIn("engineBarrierMs", warm_result["latestTimings"])
        self.assertNotIn("freshCallbacksMs", warm_result["latestTimings"])
        self.assertNotIn("dspSettleMs", warm_result["latestTimings"])

    def test_virtual_activation_reuses_resident_graph_before_relay(self) -> None:
        self._go_analogue()
        self.events.clear()

        def sync(primary, secondary, **_kwargs):
            self.events.append(("sync", tuple(primary), tuple(secondary)))
            return {"primary": list(primary), "secondary": list(secondary)}

        def prepare_output(**_kwargs):
            self.events.append(("prepare_output",))

        with mock.patch.object(self.session, "_sync_stacks", side_effect=sync):
            result = self.session.activate(
                {"routeIov": 0x02, "routeSlots": 7, "routeMisc": 8},
                primary=[{"id": "drive"}],
                secondary=[{"id": "delay"}],
                prepare_output=prepare_output,
            )

        route_events = [
            (index, event)
            for index, event in enumerate(self.events)
            if event[0] == "route"
        ]
        self.assertEqual([event[1] for _, event in route_events], [0x02, 0x02])
        self.assertEqual([event[4] for _, event in route_events], [0x09, 0x08])
        sync_index = self._event_index(lambda event: event[0] == "sync")
        prepare_index = self._event_index(lambda event: event[0] == "prepare_output")
        final_route_index = route_events[-1][0]

        self.assertLess(route_events[0][0], sync_index)
        self.assertLess(sync_index, prepare_index)
        self.assertLess(prepare_index, final_route_index)
        self.assertEqual(self._request_indexes("jack_activate"), [])
        self.assertEqual(self._request_indexes("jack_deactivate"), [])
        self.assertFalse(any(event[0] == "graph_restore" for event in self.events))
        self.assertEqual(result["state"], "running")
        self.assertEqual(result["clientActivity"], "active")
        self.assertTrue(result["callbacksActive"])
        self.assertTrue(result["virtualLoop1Enabled"])
        self.assertFalse(result["virtualLoop2Enabled"])
        self.assertEqual(result["latestTimings"]["residentGraphReused"], 1.0)

    def test_preset_ramp_mutes_before_stack_sync_and_unmutes_afterward(self) -> None:
        self._go_analogue()
        self.events.clear()

        def sync(primary, secondary, **_kwargs):
            self.events.append(("sync", tuple(primary), tuple(secondary)))
            return {"primary": list(primary), "secondary": list(secondary)}

        with mock.patch.object(self.session, "_sync_stacks", side_effect=sync):
            result = self.session.activate(
                {
                    "routeIov": 0x02,
                    "routeSlots": 7,
                    "routeMisc": 8,
                    "mixerTargets": [
                        {"bus": "a", "attenuationDb": 3.0, "mute": False},
                        {"bus": "b", "attenuationDb": 6.0, "mute": False},
                    ],
                },
                primary=[{"id": "nam"}],
                secondary=[],
            )

        sync_index = self._event_index(lambda event: event[0] == "sync")
        route_events = [
            (index, event)
            for index, event in enumerate(self.events)
            if event[0] == "route"
        ]
        self.assertEqual(len(route_events), 2)
        self.assertEqual(route_events[0][1][1], 0x02)
        self.assertEqual(route_events[0][1][4], 0x09)
        self.assertEqual(route_events[1][1][1], 0x02)
        self.assertEqual(route_events[1][1][4], 0x08)
        self.assertLess(route_events[0][0], sync_index)
        self.assertLess(sync_index, route_events[1][0])
        self.assertIn("mutedRouteMs", result["latestTimings"])
        self.assertIn("unmuteRouteMs", result["latestTimings"])
        timing_event = next(event for event in self.events if event[0] == "timing")
        self.assertEqual(timing_event[1], "audio_session.scene_timing")
        self.assertEqual(
            timing_event[2]["guardStrategy"],
            "firmware-attenuator-ramp",
        )
        self.assertEqual(timing_event[2]["timings"], result["latestTimings"])

    def test_guarded_activation_prepares_then_commits_without_second_route(self) -> None:
        self.routes.guarded_supported = True

        def sync(primary, secondary, **_kwargs):
            self.events.append(("sync", tuple(primary), tuple(secondary)))
            return {"primary": list(primary), "secondary": list(secondary)}

        with mock.patch.object(self.session, "_sync_stacks", side_effect=sync):
            result = self.session.activate(
                {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
                primary=[{"id": "drive"}],
                secondary=[],
            )

        prepare_index = self._event_index(lambda event: event[0] == "route_prepare")
        sync_index = self._event_index(lambda event: event[0] == "sync")
        commit_index = self._event_index(lambda event: event[0] == "route_commit")
        self.assertLess(prepare_index, sync_index)
        self.assertLess(sync_index, commit_index)
        self.assertFalse(any(event[0] == "route" for event in self.events))
        self.assertIsNone(self.routes.prepared)
        self.assertEqual(self.routes.applied["routeMisc"] & 0x01, 0)
        self.assertIn("routePrepareMs", result["latestTimings"])
        self.assertIn("routeCommitMs", result["latestTimings"])
        timing_event = next(event for event in self.events if event[0] == "timing")
        self.assertEqual(
            timing_event[2]["guardStrategy"],
            "firmware-guarded-prepare-commit",
        )

    def test_identical_hardware_route_guards_virtual_scene_and_output(self) -> None:
        connection = mock.patch("backend.firmware_route_state.firmware_connection", return_value=object())
        connection.start()
        self.addCleanup(connection.stop)
        self._go_analogue()
        route = {"routeIov": 21, "routeSlots": 242, "routeMisc": 192}
        with tempfile.TemporaryDirectory() as root:
            coordinator = FirmwareRouteCoordinator(root)
            self.context.firmware_routes = coordinator
            with mock.patch("backend.firmware_route_state.apply_route_bytes", return_value={"applied": route}):
                coordinator.apply_structured(route)
            events = []
            def sync_scene(*args, **kwargs):
                self.assertTrue(kwargs["externally_muted"])
                events.append("scene")
                return {"primary": [], "secondary": []}
            def output(**kwargs):
                self.assertTrue(kwargs["externally_muted"])
                events.append("output")
            def prepare(*args, **kwargs):
                events.append("prepare")
                return {"guard": 1, "applied": {**route, "routeMisc": route["routeMisc"] | 1}}
            def commit(*args, **kwargs):
                events.append("commit")
                return {"applied": route}
            with (
                mock.patch.object(coordinator, "supports_prepared_route", return_value=True),
                mock.patch("backend.firmware_route_state.apply_route_bytes") as route_set,
                mock.patch("backend.firmware_route_state.prepare_route_bytes", side_effect=prepare),
                mock.patch("backend.firmware_route_state.commit_route_guard", side_effect=commit),
                mock.patch.object(self.session, "_sync_stacks", side_effect=sync_scene),
            ):
                for _ in range(3):
                    events.clear()
                    result = self.session.activate(route, primary=[], secondary=[], prepare_output=output)
                    self.assertEqual(result["latestTimings"]["routeUnchanged"], 0.0)
                    self.assertEqual(events, ["prepare", "scene", "output", "commit"])
                route_set.assert_not_called()

    def test_changed_hardware_fields_still_prepare_and_commit(self) -> None:
        connection = mock.patch("backend.firmware_route_state.firmware_connection", return_value=object())
        connection.start()
        self.addCleanup(connection.stop)
        self._go_analogue()
        route = {"routeIov": 21, "routeSlots": 242, "routeMisc": 192}
        for field, value in (("routeIov", 29), ("routeSlots", 241), ("routeMisc", 194)):
            with self.subTest(field=field), tempfile.TemporaryDirectory() as root:
                coordinator = FirmwareRouteCoordinator(root)
                self.context.firmware_routes = coordinator
                with mock.patch("backend.firmware_route_state.apply_route_bytes", return_value={"applied": route}):
                    coordinator.apply_structured(route)
                changed = {**route, field: value}
                canonical = coordinator.canonicalise(changed)
                target = {"routeIov": canonical.route_iov, "routeSlots": canonical.route_slots, "routeMisc": canonical.route_misc}
                with (
                    mock.patch.object(coordinator, "supports_prepared_route", return_value=True),
                    mock.patch("backend.firmware_route_state.prepare_route_bytes", return_value={"guard": 1, "applied": {**target, "routeMisc": target["routeMisc"] | 1}}) as prepare,
                    mock.patch("backend.firmware_route_state.commit_route_guard", return_value={"applied": target}) as commit,
                    mock.patch.object(self.session, "_sync_stacks", return_value={"primary": [], "secondary": []}) as sync,
                ):
                    result = self.session.activate(changed, primary=[], secondary=[])
                    prepare.assert_called_once()
                    commit.assert_called_once()
                    self.assertTrue(sync.call_args.kwargs["externally_muted"])
                    self.assertEqual(result["latestTimings"]["routeUnchanged"], 0.0)

    def test_guarded_activation_rejects_numeric_scene_ack_then_recovers(self) -> None:
        self.routes.guarded_supported = True
        self.sockets[7000].scene_ack_override = {
            "topologyChanged": 1,
            "chainCommitted": 1,
            "chainSettled": 1,
        }

        with self.assertRaisesRegex(
            RuntimeError,
            "topologyChanged acknowledgement must be boolean",
        ):
            self.session.activate(
                {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
                primary=[{"id": "drive"}],
                secondary=[],
            )

        first_guard = int(self.routes.prepared["guard"])
        self.assertEqual(
            [event[0] for event in self.events if event[0].startswith("route_")],
            ["route_prepare"],
        )
        self.assertEqual(self.routes.applied["routeMisc"] & 0x01, 0x01)
        self.assertFalse(self.session.status()["outputReady"])

        self.sockets[7000].scene_ack_override = None
        self.events.clear()
        result = self.session.activate(
            {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
            primary=[{"id": "drive"}],
            secondary=[],
        )

        route_events = [
            event for event in self.events if event[0].startswith("route_")
        ]
        self.assertEqual(
            [event[0] for event in route_events],
            ["route_prepare", "route_commit"],
        )
        self.assertGreater(int(route_events[1][1]), first_guard)
        self.assertIsNone(self.routes.prepared)
        self.assertEqual(self.routes.applied["routeMisc"] & 0x01, 0)
        self.assertTrue(result["outputReady"])

    def test_guarded_activation_keeps_mute_on_remote_scene_rejection(self) -> None:
        self.routes.guarded_supported = True
        self.sockets[7000].fail_method = "set_scene_muted"
        self.sockets[7000].fail_exception = RpcRemoteError(
            {"code": -32602, "message": "unknown parameter ui.gxdistortion"},
            42,
        )

        with self.assertRaisesRegex(RuntimeError, "unknown parameter ui.gxdistortion"):
            self.session.activate(
                {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
                primary=[{"id": "drive"}],
                secondary=[],
            )

        self.assertEqual(
            [event[0] for event in self.events if event[0].startswith("route_")],
            ["route_prepare"],
        )
        self.assertIsNotNone(self.routes.prepared)
        self.assertEqual(self.routes.applied["routeMisc"] & 0x01, 0x01)
        status = self.session.status()
        self.assertFalse(status["outputReady"])
        self.assertIn("guarded firmware route left protected and muted", status["lastError"])

    def test_guarded_activation_retries_one_transient_scene_commit_failure(self) -> None:
        self.routes.guarded_supported = True
        self.sockets[7000].fail_method = "set_scene_muted"
        self.sockets[7000].fail_method_count = 1
        self.sockets[7000].fail_exception = RpcRemoteError(
            {
                "code": -32001,
                "message": (
                    "Scene transaction incomplete: gain smoother audio-cycle "
                    "acknowledgement timed out"
                ),
            },
            43,
        )

        result = self.session.activate(
            {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
            primary=[{"id": "drive"}],
            secondary=[],
        )

        route_events = [
            event for event in self.events if event[0].startswith("route_")
        ]
        self.assertEqual(
            [event[0] for event in route_events],
            ["route_prepare", "route_commit"],
        )
        self.assertEqual(route_events[1][1], 1)
        self.assertIsNone(self.routes.prepared)
        self.assertTrue(result["outputReady"])
        self.assertEqual(result["latestTimings"]["stackSyncAttempts"], 2.0)
        self.assertEqual(
            result["latestTimings"]["stackSyncTransientFailures"],
            1.0,
        )
        self.assertIn("stackSyncFirstAttemptMs", result["latestTimings"])
        self.assertIn("stackSyncRetryMs", result["latestTimings"])
        primary_scene_requests = [
            event
            for event in self.events
            if event[:3] == ("request", "primary", "set_scene_muted")
        ]
        self.assertGreaterEqual(len(primary_scene_requests), 2)

    def test_failed_guarded_scene_keeps_bank_recoverable_for_next_command(self) -> None:
        self.routes.guarded_supported = True
        self.sockets[7000].fail_method = "set_scene_muted"
        # One bounded Houston retry consumes the second failure. There must be
        # no third attempt inside this activation.
        self.sockets[7000].fail_method_count = 2
        self.sockets[7000].fail_exception = RpcRemoteError(
            {
                "code": -32001,
                "message": "Scene processing chain did not commit",
            },
            44,
        )

        with self.assertRaisesRegex(RuntimeError, "did not commit"):
            self.session.activate(
                {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
                primary=[{"id": "drive"}],
                secondary=[],
            )

        self.assertEqual(
            [
                event[0]
                for event in self.events
                if event[0].startswith("route_")
            ],
            ["route_prepare"],
        )
        first_guard = int(self.routes.prepared["guard"])
        failed = self.session.status()
        self.assertFalse(failed["outputReady"])
        self.assertTrue(failed["pendingSceneRecovery"])
        self.assertEqual(failed["latestTimings"]["stackSyncAttempts"], 2.0)
        self.assertEqual(failed["lastSceneFailure"]["phase"], "stack-sync-retry")
        self.assertEqual(failed["lastSceneFailure"]["guitarixErrorCode"], -32001)
        failure_event = next(
            event
            for event in self.events
            if event[:2] == ("timing", "audio_session.scene_failure_timing")
        )
        self.assertEqual(failure_event[2]["failure"]["phase"], "stack-sync-retry")

        self.clock.sleep(1.0)
        self.sockets[7000].fail_method = None
        self.sockets[7000].fail_exception = None
        self.events.clear()
        recovered = self.session.activate(
            {"routeIov": 0x02, "routeSlots": 2, "routeMisc": 0},
            primary=[{"id": "fuzz"}],
            secondary=[],
        )

        route_events = [
            event for event in self.events if event[0].startswith("route_")
        ]
        self.assertEqual(
            [event[0] for event in route_events],
            ["route_prepare", "route_commit"],
        )
        self.assertGreater(int(route_events[1][1]), first_guard)
        self.assertIsNone(self.routes.prepared)
        self.assertTrue(recovered["outputReady"])
        self.assertFalse(recovered["pendingSceneRecovery"])
        self.assertGreaterEqual(
            recovered["latestTimings"]["recoveryFromFailureMs"],
            1000.0,
        )
        self.assertEqual(
            recovered["lastSceneFailure"]["recoveredByGeneration"],
            recovered["generation"],
        )

    def test_intentionally_muted_scene_stays_muted_and_does_not_prepare(self) -> None:
        self.routes.guarded_supported = True
        with mock.patch.object(
            self.session,
            "_sync_stacks",
            return_value={"primary": [], "secondary": []},
        ):
            result = self.session.activate(
                {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0x01},
                primary=[],
                secondary=[],
            )

        route_events = [event for event in self.events if event[0] == "route"]
        self.assertEqual(len(route_events), 1)
        self.assertEqual(route_events[0][3], "Resident Scene Intentionally Muted Route")
        self.assertEqual(route_events[0][4] & 0x01, 0x01)
        self.assertFalse(any(event[0] == "route_prepare" for event in self.events))
        self.assertFalse(any(event[0] == "route_commit" for event in self.events))
        self.assertEqual(self.routes.applied["routeMisc"] & 0x01, 0x01)
        self.assertEqual(result["latestTimings"]["intentionalGlobalMute"], 1.0)

    def test_preset_ramp_forces_final_route_to_release_outputs(self) -> None:
        route = {
            "routeIov": 0x02,
            "routeSlots": 7,
            "routeMisc": 8,
            "mixerTargets": [
                {"bus": "a", "attenuationDb": 3.0, "mute": False},
                {"bus": "b", "attenuationDb": 6.0, "mute": False},
            ],
        }

        with mock.patch.object(
            self.session,
            "_sync_stacks",
            return_value={"primary": [], "secondary": []},
        ):
            self.session.activate(route, primary=[], secondary=[])
            self.events.clear()
            self.session.activate(route, primary=[], secondary=[])

        route_events = [
            (index, event)
            for index, event in enumerate(self.events)
            if event[0] == "route"
        ]
        self.assertEqual(len(route_events), 2)
        self.assertEqual(route_events[0][1][3], "Resident Scene Muted Route")
        self.assertEqual(route_events[1][1][3], "Resident Scene Unmute Route")
        self.assertFalse(route_events[1][1][5])

    def test_preset_ramp_final_route_failure_restores_bypassed_route(self) -> None:
        self._go_analogue()
        self.events.clear()
        self.routes.fail_source = "Resident Scene Unmute Route"

        with (
            mock.patch.object(
                self.session,
                "_sync_stacks",
                return_value={"primary": [], "secondary": []},
            ),
            self.assertRaisesRegex(RuntimeError, "target route rejected"),
        ):
            self.session.activate(
                {
                    "routeIov": 0x02,
                    "routeSlots": 7,
                    "routeMisc": 8,
                    "mixerTargets": [
                        {"bus": "a", "attenuationDb": 3.0, "mute": False},
                        {"bus": "b", "attenuationDb": 6.0, "mute": False},
                    ],
                },
                primary=[],
                secondary=[],
            )

        route_events = [event for event in self.events if event[0] == "route"]
        self.assertEqual(
            [event[3] for event in route_events],
            [
                "Resident Scene Muted Route",
                "Resident Scene Unmute Route",
                "Resident Audio Failure Bypass",
            ],
        )
        self.assertEqual([event[1] for event in route_events], [0x02, 0x02, 0x0A])
        self.assertEqual(self.routes.applied["routeIov"], 0x0A)

    def test_boot_guard_failure_does_not_fall_back_to_audible_passthrough(self) -> None:
        self._go_analogue()
        self.events.clear()
        self.routes.fail_source = "Resident Scene Unmute Route"

        with (
            mock.patch("backend.audio_session.boot_audio_guard_active", return_value=True),
            mock.patch.object(
                self.session,
                "_sync_stacks",
                return_value={"primary": [], "secondary": []},
            ),
            mock.patch.object(self.context, "root", create=True, new="/tmp/houston-test"),
            self.assertRaisesRegex(RuntimeError, "boot audio guard retained"),
        ):
            self.session.activate(
                {"routeIov": 0x02, "routeSlots": 7, "routeMisc": 8},
                primary=[],
                secondary=[],
            )

        route_sources = [event[3] for event in self.events if event[0] == "route"]
        self.assertEqual(
            route_sources,
            ["Resident Scene Muted Route", "Resident Scene Unmute Route"],
        )
        self.assertNotIn("Resident Audio Failure Bypass", route_sources)
        self.assertFalse(self.session.status()["outputReady"])
        self.assertTrue(all(sock.active for sock in self.sockets.values()))

    def test_scene_activation_promotes_partial_editor_route_to_full_route(self) -> None:
        self._go_analogue()
        self.events.clear()
        applied_routes: list[dict[str, object]] = []
        original_apply = self.routes.apply_structured

        def capture_route(route, **kwargs):
            applied_routes.append(dict(route))
            return original_apply(route, **kwargs)

        with (
            mock.patch.object(self.routes, "apply_structured", side_effect=capture_route),
            mock.patch.object(
                self.session,
                "_sync_stacks",
                return_value={"primary": [], "secondary": []},
            ),
        ):
            result = self.session.activate(
                {
                    "routeIov": 0x02,
                    "routeSlots": 7,
                    "routeMisc": 8,
                    "routeApplyMode": "iov",
                },
                primary=[],
                secondary=[],
            )

        self.assertTrue(result["virtualLoop1Enabled"])
        self.assertEqual([route["routeIov"] for route in applied_routes], [0x02, 0x02])
        self.assertTrue(all(route["routeSlots"] == 7 for route in applied_routes))
        self.assertEqual([route["routeMisc"] for route in applied_routes], [9, 8])
        self.assertTrue(all("routeApplyMode" not in route for route in applied_routes))

    def test_deactivate_bypasses_relays_without_deactivating_clients(self) -> None:
        result = self.session.deactivate()

        bypass_index = self._event_index(
            lambda event: event[:2] == ("route", 0x0A)
        )
        self.assertGreaterEqual(bypass_index, 0)
        self.assertEqual(self._request_indexes("jack_deactivate"), [])
        self.assertEqual(result["state"], "running")
        self.assertTrue(result["callbacksActive"])
        self.assertEqual(result["retainedConnectionCount"], len(MANAGED_ROUTES))

    def test_guarded_deactivate_replaces_a_pending_failed_scene(self) -> None:
        self.routes.guarded_supported = True
        with (
            mock.patch.object(
                self.session,
                "_sync_stacks",
                side_effect=RuntimeError("scene materialization failed"),
            ),
            self.assertRaisesRegex(RuntimeError, "scene materialization failed"),
        ):
            self.session.activate(
                {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
                primary=[{"id": "drive"}],
                secondary=[],
            )

        self.assertIsNotNone(self.routes.prepared)
        self.assertEqual(self.routes.applied["routeMisc"] & 0x01, 0x01)
        self.events.clear()

        result = self.session.deactivate()

        self.assertEqual(
            [event[0] for event in self.events if event[0].startswith("route_")],
            ["route_prepare", "route_commit"],
        )
        self.assertIsNone(self.routes.prepared)
        self.assertEqual(self.routes.applied["routeIov"], 0x0A)
        self.assertEqual(self.routes.applied["routeMisc"] & 0x01, 0)
        self.assertEqual(result["latestTimings"]["replacingPendingGuard"], 1.0)

    def test_intentionally_muted_scene_safely_replaces_pending_guard(self) -> None:
        self.routes.guarded_supported = True
        pending = self.routes.prepare_structured(
            {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
            group="preset",
            source="Superseded Scene Prepare",
        )
        self.events.clear()

        result = self.session.activate(
            {"routeIov": 0x08, "routeSlots": 1, "routeMisc": 0x01},
            primary=[],
            secondary=[{"id": "delay"}],
        )

        self.assertEqual(
            [event[0] for event in self.events if event[0].startswith("route_")],
            ["route_prepare"],
        )
        self.assertIsNotNone(self.routes.prepared)
        self.assertGreater(self.routes.next_guard, pending["guard"])
        self.assertEqual(self.routes.prepared["target"]["routeIov"], 0x08)
        self.assertEqual(self.routes.prepared["target"]["routeMisc"] & 0x01, 0)
        self.assertEqual(self.routes.applied["routeMisc"] & 0x01, 0x01)
        self.assertEqual(result["latestTimings"]["routeRetainedMuted"], 1.0)
        self.assertEqual(result["latestTimings"]["routeGuardRetained"], 1.0)
        self.assertEqual(
            [event[3] for event in self.events if event[0] == "route_prepare"],
            ["Resident Muted Scene Route Prepare"],
        )

    def test_virtual_to_virtual_reuses_active_graph_without_rpc_gate(self) -> None:
        with mock.patch.object(
            self.session,
            "_sync_stacks",
            return_value={"primary": [], "secondary": []},
        ):
            self.session.activate(
                {"routeIov": 0x02, "routeSlots": 0, "routeMisc": 0},
                primary=[],
                secondary=[],
            )
            self.events.clear()
            result = self.session.activate(
                {"routeIov": 0x08, "routeSlots": 0, "routeMisc": 0},
                primary=[],
                secondary=[],
            )

        self.assertEqual(self._request_indexes("jack_activate"), [])
        self.assertFalse(
            any(event[0] == "graph_restore" for event in self.events)
        )
        self.assertFalse(any(event[0] == "graph_verify" for event in self.events))
        self.assertEqual(result["latestTimings"]["residentGraphReused"], 1.0)
        self.assertEqual(self._request_indexes("jack_status"), [])
        self.assertTrue(result["outputReady"])

    def test_final_route_failure_keeps_safe_route_and_active_clients(self) -> None:
        self._go_analogue()
        self.events.clear()
        self.routes.fail_source = "Resident Scene Unmute Route"

        with (
            mock.patch.object(
                self.session,
                "_sync_stacks",
                return_value={"primary": [], "secondary": []},
            ),
            self.assertRaisesRegex(RuntimeError, "target route rejected"),
        ):
            self.session.activate(
                {"routeIov": 0x02, "routeSlots": 0, "routeMisc": 0},
                primary=[],
                secondary=[],
            )

        attempted_routes = [
            event[1] for event in self.events if event[0] == "route"
        ]
        self.assertEqual(attempted_routes, [0x02, 0x02, 0x0A])
        self.assertEqual(self.routes.applied["routeIov"], 0x0A)
        self.assertTrue(all(sock.active for sock in self.sockets.values()))
        self.assertEqual(self._request_indexes("jack_deactivate"), [])
        status = self.session.status()
        self.assertEqual(status["state"], "running")
        self.assertEqual(status["clientActivity"], "active")
        self.assertIn("target route rejected", status["lastError"])

    def test_graph_restore_failure_never_engages_virtual_relay(self) -> None:
        self.graph.restore_error = RuntimeError("graph unavailable")

        with (
            mock.patch.object(
                self.session,
                "_sync_stacks",
                return_value={"primary": [], "secondary": []},
            ),
            self.assertRaisesRegex(RuntimeError, "graph unavailable"),
        ):
            self.session.activate(
                {"routeIov": 0x02, "routeSlots": 0, "routeMisc": 0},
                primary=[],
                secondary=[],
            )

        route_iovs = [event[1] for event in self.events if event[0] == "route"]
        self.assertEqual(route_iovs, [0x02, 0x0A])
        virtual_events = [event for event in self.events if event[0] == "route" and event[1] == 0x02]
        self.assertTrue(all(event[4] & 0x01 for event in virtual_events))
        self.assertTrue(all(sock.active for sock in self.sockets.values()))
        self.assertEqual(self._request_indexes("jack_deactivate"), [])

    def test_callback_readiness_timeout_never_engages_virtual_relay(self) -> None:
        for sock in self.sockets.values():
            sock.freeze_callbacks = True

        with (
            mock.patch.object(
                self.session,
                "_sync_stacks",
                return_value={"primary": [], "secondary": []},
            ),
            self.assertRaisesRegex(
                RuntimeError,
                "callbacks did not become ready",
            ),
        ):
            self.session.activate(
                {"routeIov": 0x02, "routeSlots": 0, "routeMisc": 0},
                primary=[],
                secondary=[],
            )

        route_iovs = [event[1] for event in self.events if event[0] == "route"]
        self.assertEqual(route_iovs, [0x02, 0x0A])
        virtual_events = [event for event in self.events if event[0] == "route" and event[1] == 0x02]
        self.assertTrue(all(event[4] & 0x01 for event in virtual_events))
        self.assertTrue(all(sock.active for sock in self.sockets.values()))
        self.assertEqual(self._request_indexes("jack_deactivate"), [])

    def test_second_analogue_activation_reuses_resident_graph(self) -> None:
        first = self._go_analogue()
        self.events.clear()

        second = self._go_analogue()

        self.assertEqual(self._request_indexes("jack_activate"), [])
        self.assertEqual(self._request_indexes("jack_deactivate"), [])
        self.assertFalse(any(event[0].startswith("graph_") for event in self.events))
        self.assertEqual(
            second["retainedConnectionCount"],
            first["retainedConnectionCount"],
        )
        self.assertEqual(second["clientActivity"], "active")
        self.assertEqual(second["latestTimings"]["residentGraphReused"], 1.0)

    def test_relay_deactivate_bypasses_resident_effect_without_unloading_it(self) -> None:
        self.session.stage_stacks(
            primary=[
                {"id": "amp", "type": "amp", "enabled": True},
                {"id": "echo", "type": "delay", "enabled": True},
            ],
            secondary=[],
        )

        with mock.patch.object(
            self.session,
            "_sync_stacks",
            side_effect=lambda primary, secondary, **_kwargs: {
                "primary": list(primary),
                "secondary": list(secondary),
            },
        ) as sync_stacks:
            result = self.session.deactivate()

        sync_stacks.assert_called_once()
        primary = sync_stacks.call_args.args[0]
        self.assertTrue(primary[0]["enabled"])
        self.assertFalse(primary[1]["enabled"])
        self.assertTrue(sync_stacks.call_args.kwargs["retain_bypassed_plugins"])
        self.assertTrue(sync_stacks.call_args.kwargs["reassert_bypassed_plugins"])
        self.assertEqual([pedal["id"] for pedal in result["virtualStacks"]["primary"]], ["amp", "echo"])
        self.assertFalse(result["virtualStacks"]["primary"][1]["enabled"])
        self.assertEqual(result["latestTimings"]["residentEffectCount"], 1.0)
        self.assertEqual(result["latestTimings"]["residentEffectsNewlyBypassed"], 1.0)

    def test_virtual_relay_update_does_not_reload_staged_scene(self) -> None:
        self._go_analogue()
        self.events.clear()

        with mock.patch.object(self.session, "_sync_stacks") as sync_stacks:
            result = self.session.update_virtual_loops(
                virtual_loop_1_enabled=True,
            )

        sync_stacks.assert_not_called()
        self.assertEqual(
            [event[1] for event in self.events if event[0] == "route"],
            [0x02],
        )
        self.assertEqual(self._request_indexes("jack_activate"), [])
        self.assertEqual(self._request_indexes("jack_deactivate"), [])
        self.assertTrue(result["virtualLoop1Enabled"])
        self.assertFalse(result["virtualLoop2Enabled"])
        self.assertFalse(result["analogueStandby"])

    def test_stale_tuner_restore_cannot_reserve_a_new_generation_or_move_relays(self) -> None:
        self._go_analogue()
        generation = self.session.status()["generation"]
        self.session.update_virtual_loops(virtual_loop_1_enabled=True)
        newer = dict(self.routes.applied)
        self.events.clear()
        result = self.session.update_virtual_loops(
            route_override={"routeIov": 0x5A, "routeSlots": 233, "routeMisc": 0},
            group="tuner",
            expected_generation=generation,
        )
        self.assertTrue(result["superseded"])
        self.assertEqual(result["generation"], generation + 1)
        self.assertEqual(self.routes.applied, newer)
        self.assertEqual(self.events, [])

    def test_tuner_route_override_engages_capture_without_reloading_resident_stacks(self) -> None:
        self._go_analogue()
        self.routes.applied = {"routeIov": 0x5A, "routeSlots": 233, "routeMisc": 0xC0}
        self.events.clear()
        capture = {"routeIov": 0x50, "routeSlots": 242, "routeMisc": 0xC0}
        with (
            mock.patch.object(self.routes, "canonicalise", side_effect=lambda route: normalise_full_route(
                route["routeIov"], route["routeSlots"], route["routeMisc"],
            )),
            mock.patch.object(self.session, "_sync_stacks") as sync_stacks,
        ):
            result = self.session.update_virtual_loops(route_override=capture, group="tuner")

        sync_stacks.assert_not_called()
        self.assertEqual(self.routes.applied, capture)
        self.assertTrue(result["virtualLoop1Enabled"])
        self.assertTrue(result["virtualLoop2Enabled"])
        self.assertEqual(self._request_indexes("jack_deactivate"), [])

    def test_virtual_relay_enable_reasserts_quiet_standby_before_route(self) -> None:
        resident = {
            "primary": [
                {"id": "amp", "type": "amp", "enabled": True},
                {"id": "echo", "type": "delay", "enabled": False},
            ],
            "secondary": [],
        }
        self.session.stage_stacks(**resident)
        self.session._analogue_standby = True
        self.session._standby_effects_quiet = True
        self.events.clear()

        def sync(primary, secondary, **kwargs):
            self.events.append(("sync", list(primary), list(secondary), kwargs))
            return {"primary": list(primary), "secondary": list(secondary)}

        with mock.patch.object(
            self.session,
            "_sync_stacks",
            side_effect=sync,
        ) as sync_stacks:
            result = self.session.update_virtual_loops(
                virtual_loop_1_enabled=True,
            )

        sync_stacks.assert_called_once()
        self.assertFalse(sync_stacks.call_args.args[0][1]["enabled"])
        self.assertTrue(sync_stacks.call_args.kwargs["retain_bypassed_plugins"])
        self.assertTrue(sync_stacks.call_args.kwargs["reassert_bypassed_plugins"])
        sync_index = self._event_index(lambda event: event[0] == "sync")
        route_index = self._event_index(
            lambda event: event[:2] == ("route", 0x02)
        )
        self.assertLess(sync_index, route_index)
        self.assertFalse(result["analogueStandby"])
        self.assertFalse(result["standbyEffectsQuiet"])
        self.assertEqual(result["latestTimings"]["residentEffectCount"], 1.0)

    def test_virtual_relay_stays_bypassed_when_standby_reassertion_fails(self) -> None:
        self.session.stage_stacks(
            primary=[{"id": "echo", "type": "delay", "enabled": False}],
            secondary=[],
        )
        self.session._analogue_standby = True
        self.session._standby_effects_quiet = True
        self.events.clear()

        with (
            mock.patch.object(
                self.session,
                "_sync_stacks",
                side_effect=RuntimeError("quiet projection failed"),
            ),
            self.assertRaisesRegex(RuntimeError, "quiet projection failed"),
        ):
            self.session.update_virtual_loops(
                virtual_loop_1_enabled=True,
            )

        self.assertFalse(
            any(event[:2] == ("route", 0x02) for event in self.events)
        )
        self.assertEqual(self.routes.applied["routeIov"], 0x0A)
        status = self.session.status()
        self.assertTrue(status["analogueStandby"])
        self.assertFalse(status["standbyEffectsQuiet"])

    def test_restart_with_inactive_clients_immediately_restores_resident_graph(self) -> None:
        for sock in self.sockets.values():
            sock.active = False

        reconciled = self.session.reconcile_applied_route()

        self.assertEqual(reconciled["clientActivity"], "active")
        self.assertTrue(reconciled["callbacksActive"])
        self.assertIn(("graph_default", MANAGED_ROUTES), self.events)
        restored = next(
            event for event in self.events if event[0] == "graph_restore"
        )
        self.assertEqual(restored[1], MANAGED_ROUTES)
        self.assertEqual(
            reconciled["retainedConnectionCount"],
            len(MANAGED_ROUTES),
        )

        self.events.clear()
        with mock.patch.object(
            self.session,
            "_sync_stacks",
            return_value={"primary": [], "secondary": []},
        ):
            activated = self.session.activate(
                {"routeIov": 0x02, "routeSlots": 0, "routeMisc": 0},
                primary=[],
                secondary=[],
            )

        self.assertEqual(activated["clientActivity"], "active")
        self.assertFalse(any(event[0] == "graph_restore" for event in self.events))

    def test_restart_replaces_persisted_guard_with_audible_bypass(self) -> None:
        self.routes.guarded_supported = True
        self.routes.prepare_structured(
            {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
            group="preset",
            source="Interrupted Scene Prepare",
        )
        self.events.clear()

        result = self.session.reconcile_applied_route()

        self.assertEqual(
            [event[0] for event in self.events if event[0].startswith("route_")],
            ["route_prepare", "route_commit"],
        )
        self.assertIsNone(self.routes.prepared)
        self.assertEqual(self.routes.applied["routeIov"], 0x0A)
        self.assertEqual(self.routes.applied["routeMisc"] & 0x01, 0)
        self.assertIn("guardedRecoveryMs", result["latestTimings"])

    def test_restart_preserves_boot_guard_even_with_stale_prepared_metadata(self) -> None:
        self.routes.guarded_supported = True
        self.routes.prepare_structured(
            {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
            group="preset",
            source="Interrupted Scene Prepare",
        )
        self.events.clear()
        guard = {
            "applied": {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 1},
        }

        with (
            mock.patch.object(self.context, "root", create=True, new="/tmp/houston-test"),
            mock.patch("backend.audio_session.load_boot_audio_guard", return_value=guard),
        ):
            result = self.session.reconcile_applied_route()

        self.assertEqual(
            [event[0] for event in self.events if event[0].startswith("route_")],
            [],
        )
        self.assertIsNotNone(self.routes.prepared)
        self.assertEqual(result["latestTimings"]["bootAudioGuardHeld"], 1.0)

    def test_newer_request_supersedes_before_virtual_relay_engagement(self) -> None:
        self._go_analogue()
        self.events.clear()
        sync_started = threading.Event()
        release_sync = threading.Event()
        results: dict[str, dict[str, object]] = {}
        failures: list[BaseException] = []

        def blocked_sync(primary, secondary, **_kwargs):
            sync_started.set()
            if not release_sync.wait(1.0):
                raise RuntimeError("test did not release stack sync")
            return {"primary": list(primary), "secondary": list(secondary)}

        def run(name, route_iov):
            try:
                results[name] = self.session.activate(
                    {"routeIov": route_iov, "routeSlots": 0, "routeMisc": 0},
                    primary=[{"id": name}],
                    secondary=[],
                )
            except BaseException as exc:
                failures.append(exc)

        with mock.patch.object(
            self.session,
            "_sync_stacks",
            side_effect=blocked_sync,
        ):
            first = threading.Thread(target=run, args=("virtual", 0x02))
            second = threading.Thread(target=run, args=("analogue", 0x0A))
            first.start()
            self.assertTrue(sync_started.wait(1.0))
            second.start()
            release_sync.set()
            first.join(1.0)
            second.join(1.0)

        self.assertFalse(first.is_alive())
        self.assertFalse(second.is_alive())
        self.assertEqual(failures, [])
        self.assertTrue(results["virtual"]["superseded"])
        self.assertFalse(results["analogue"]["superseded"])
        stale_virtual_routes = [
            event for event in self.events
            if event[0] == "route" and event[1] == 0x02
        ]
        self.assertTrue(all(event[4] & 0x01 for event in stale_virtual_routes))
        self.assertEqual(self.routes.applied["routeIov"], 0x0A)
        self.assertEqual(self.session.status()["clientActivity"], "active")

    def test_guarded_virtual_activation_superseded_by_deactivate_replaces_stale_guard(self) -> None:
        self.routes.guarded_supported = True
        sync_started = threading.Event()
        release_sync = threading.Event()
        results: dict[str, dict[str, object]] = {}
        failures: list[BaseException] = []

        def blocked_sync(primary, secondary, **_kwargs):
            sync_started.set()
            if not release_sync.wait(1.0):
                raise RuntimeError("test did not release stack sync")
            return {"primary": list(primary), "secondary": list(secondary)}

        def activate_virtual():
            try:
                results["virtual"] = self.session.activate(
                    {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
                    primary=[{"id": "drive"}],
                    secondary=[],
                )
            except BaseException as exc:
                failures.append(exc)

        def deactivate_virtuals():
            try:
                results["dry"] = self.session.deactivate()
            except BaseException as exc:
                failures.append(exc)

        with mock.patch.object(
            self.session,
            "_sync_stacks",
            side_effect=blocked_sync,
        ):
            first = threading.Thread(target=activate_virtual)
            second = threading.Thread(target=deactivate_virtuals)
            first.start()
            self.assertTrue(sync_started.wait(1.0))
            second.start()
            release_sync.set()
            first.join(1.0)
            second.join(1.0)

        self.assertFalse(first.is_alive())
        self.assertFalse(second.is_alive())
        self.assertEqual(failures, [])
        self.assertTrue(results["virtual"]["superseded"])
        self.assertFalse(results["virtual"]["outputReady"])
        self.assertFalse(results["dry"]["superseded"])
        self.assertEqual(
            [event[0] for event in self.events if event[0].startswith("route_")],
            ["route_prepare", "route_prepare", "route_commit"],
        )
        self.assertEqual(
            [event[1] for event in self.events if event[0] == "route_commit"],
            [2],
        )
        self.assertIsNone(self.routes.prepared)
        self.assertEqual(self.routes.applied["routeIov"], 0x0A)

    def test_guarded_activation_superseded_by_activation_commits_only_latest_guard(self) -> None:
        self.routes.guarded_supported = True
        sync_started = threading.Event()
        release_sync = threading.Event()
        results: dict[str, dict[str, object]] = {}
        failures: list[BaseException] = []

        def blocked_sync(primary, secondary, **_kwargs):
            sync_started.set()
            if not release_sync.wait(1.0):
                raise RuntimeError("test did not release stack sync")
            return {"primary": list(primary), "secondary": list(secondary)}

        def activate(name, route_iov):
            try:
                results[name] = self.session.activate(
                    {"routeIov": route_iov, "routeSlots": 1, "routeMisc": 0},
                    primary=[{"id": name}],
                    secondary=[],
                )
            except BaseException as exc:
                failures.append(exc)

        with mock.patch.object(
            self.session,
            "_sync_stacks",
            side_effect=blocked_sync,
        ):
            first = threading.Thread(target=activate, args=("first", 0x02))
            second = threading.Thread(target=activate, args=("latest", 0x08))
            first.start()
            self.assertTrue(sync_started.wait(1.0))
            second.start()
            release_sync.set()
            first.join(1.0)
            second.join(1.0)

        self.assertFalse(first.is_alive())
        self.assertFalse(second.is_alive())
        self.assertEqual(failures, [])
        self.assertTrue(results["first"]["superseded"])
        self.assertFalse(results["first"]["outputReady"])
        self.assertFalse(results["latest"]["superseded"])
        self.assertEqual(
            [event[0] for event in self.events if event[0].startswith("route_")],
            ["route_prepare", "route_prepare", "route_commit"],
        )
        self.assertEqual(
            [event[1] for event in self.events if event[0] == "route_commit"],
            [2],
        )
        self.assertIsNone(self.routes.prepared)
        self.assertEqual(self.routes.applied["routeIov"], 0x08)


if __name__ == "__main__":
    unittest.main()
