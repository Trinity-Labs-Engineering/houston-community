from __future__ import annotations

from pathlib import Path
import unittest


HOUSTON_ROOT = Path(__file__).resolve().parents[1]
PRESET_EDITOR = (
    HOUSTON_ROOT / "ui" / "src" / "components" / "views" / "PresetEditor.tsx"
)
JAM_MODE = HOUSTON_ROOT / "ui" / "src" / "components" / "views" / "JamMode.tsx"
APP_SHELL = (
    HOUSTON_ROOT / "ui" / "src" / "components" / "views" / "models" / "AppShell.tsx"
)


class UiAudioRoutingContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.editor = PRESET_EDITOR.read_text(encoding="utf-8")
        cls.jam = JAM_MODE.read_text(encoding="utf-8")
        cls.shell = APP_SHELL.read_text(encoding="utf-8")

    def test_virtual_loop_availability_and_manual_bypass_use_their_owned_routes(self) -> None:
        apply_route = self.editor[
            self.editor.index("const applyFirmwareRouteState"):
            self.editor.index("const sendIovFirmware")
        ]
        self.assertIn("api.applyFirmwareRoute(route, group)", apply_route)
        self.assertNotIn("api.activatePresetScene", apply_route)

        self.assertIn("const virtualLoop1Available = hasL1Anchor &&", self.editor)
        availability_effect = self.editor[
            self.editor.index(
                "useEffect(() => {\n    const previousAvailability = virtualLoopAvailabilityRef.current;"
            ):
            self.editor.index("const handleVirtualLoopEnabledChange")
        ]
        self.assertIn(
            "sendFullFirmwareRoute(nextVirtualLoop1Enabled, nextVirtualLoop2Enabled)",
            availability_effect,
        )
        self.assertIn("if (enablesVirtualRelay)", availability_effect)
        self.assertIn("void activateFullPresetScene(", availability_effect)
        self.assertNotIn("setMixerStripMute", availability_effect)

        guarded_activation = self.editor[
            self.editor.index("const activateFullPresetScene"):
            self.editor.index("const buildPresetPayload")
        ]
        self.assertIn("api.activatePresetScene(", guarded_activation)
        self.assertIn("firmwareRouteWithMixerState(route, mixerState, pathBMode === 'choose')", guarded_activation)
        self.assertIn("virtualMixerLevelsFromState(mixerState)", guarded_activation)

        manual_bypass = self.editor[
            self.editor.index("const handleVirtualLoopEnabledChange"):
            self.editor.index("const syncMixerFromAmpStack")
        ]
        self.assertIn("api.setMixerStripMute", manual_bypass)
        self.assertIn(
            "virtualLoopEnabledFromFirmwarePayload(response.firmware, loop)",
            manual_bypass,
        )
        self.assertIn("api.getMixerRuntimeStatus()", manual_bypass)

    def test_bypassed_virtual_stacks_still_sync_to_guitarix(self) -> None:
        primary_effect = self.editor[
            self.editor.index("virtualStackRuntimeSignature = useMemo"):
            self.editor.index("const handleDragEnd")
        ]
        self.assertNotIn("!virtualLoop1Enabled", primary_effect)
        self.assertNotIn("!virtualLoop2Enabled", primary_effect)

    def test_prepared_scene_does_not_immediately_reload_both_stacks(self) -> None:
        self.assertIn(
            "lastPrimaryRuntimeSyncSignatureRef.current === virtualStackRuntimeSignature",
            self.editor,
        )
        self.assertIn(
            "lastSecondaryRuntimeSyncSignatureRef.current === virtualLoop2RuntimeSignature",
            self.editor,
        )
        self.assertIn("if (runtimeSceneAlreadyApplied)", self.editor)

    def test_unchanged_editor_return_reuses_jam_runtime_selection(self) -> None:
        self.assertIn("initialRuntimeSelection={jamRuntimeResumeSelection}", self.shell)
        self.assertIn("options?.restorePreviousRuntime !== true", self.shell)
        reusable = self.jam[
            self.jam.index("const reusableRuntimeSelection"):
            self.jam.index("if (!normalisedActivePresetPath)")
        ]
        self.assertIn("await reportRuntimeReady(false)", reusable)
        self.assertIn("return;", reusable)
        self.assertNotIn("activatePresetScene", reusable)
        self.assertNotIn("deactivatePresetScene", reusable)

        discard_exit = self.editor[
            self.editor.index("const handleDiscardAndExit"):
            self.editor.index("const handleSaveAndExit")
        ]
        saved_exit = self.editor[
            self.editor.index("const handleSaveAndExit"):
            self.editor.index("const canSaveFromExitPrompt")
        ]
        self.assertIn("onBack({ restorePreviousRuntime: true })", discard_exit)
        self.assertIn("onBack({ restorePreviousRuntime: false })", saved_exit)

    def test_audio_neutral_page_return_reuses_the_live_jam_scene(self) -> None:
        self.assertIn("const JAM_RUNTIME_PRESERVING_VIEWS", self.shell)
        self.assertIn("previousView !== 'jam'", self.shell)
        self.assertIn("JAM_RUNTIME_PRESERVING_VIEWS.has(currentView)", self.shell)
        self.assertIn("setJamRuntimeResumeSelection({", self.shell)
        preserving_views = self.shell[
            self.shell.index("const JAM_RUNTIME_PRESERVING_VIEWS"):
            self.shell.index("type SettingsNavPanel")
        ]
        self.assertNotIn("'preset-editor'", preserving_views)
        self.assertNotIn("'plugin'", preserving_views)
        self.assertNotIn("'setlist'", preserving_views)


if __name__ == "__main__":
    unittest.main()
