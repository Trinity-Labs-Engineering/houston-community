from __future__ import annotations

from pathlib import Path
import unittest


HOUSTON_ROOT = Path(__file__).resolve().parents[1]
UI_SOURCE = HOUSTON_ROOT / "ui" / "src"


def source(relative_path: str) -> str:
    return (UI_SOURCE / relative_path).read_text(encoding="utf-8")


class UiExpressionPerformanceContractTests(unittest.TestCase):
    def test_expression_scheduler_is_bounded_latest_wins_and_commits(self) -> None:
        scheduler = source("lib/boundedExpressionControl.ts")

        self.assertIn("EXPRESSION_AUDIBLE_INTERVAL_MS = 50", scheduler)
        self.assertIn("EXPRESSION_IDLE_COMMIT_MS = 140", scheduler)
        self.assertIn("latestRef.current = { target, value, event }", scheduler)
        self.assertIn("window.requestAnimationFrame(applyLatestFrame)", scheduler)
        self.assertIn("active.pendingAudible = sample", scheduler)
        self.assertIn("active.target.onCommit(active.lastValue", scheduler)

    def test_raw_expression_events_enter_the_shared_scheduler(self) -> None:
        navigation = source("lib/footswitchNavigation.tsx")

        self.assertEqual(navigation.count("queueExpressionValue(processedValue"), 2)
        self.assertNotIn("loadExpressionControlConfig().pedals[", navigation)
        self.assertIn("onPreview: item.onExpressionPreview", navigation)
        self.assertIn("onAudiblePreview: item.onExpressionAudiblePreview", navigation)
        self.assertIn("current.onExpressionCommit(finalValue", navigation)

    def test_all_continuous_expression_surfaces_use_preview_and_idle_commit(self) -> None:
        surfaces = (
            "components/views/MixerPage.tsx",
            "components/views/VirtualLoopEditor.tsx",
            "components/views/models/virtual-stack/HeadFocusControls.tsx",
            "components/views/models/virtual-stack/NamFocusControls.tsx",
            "components/views/models/virtual-stack/AmpStageFocusControls.tsx",
        )
        for relative_path in surfaces:
            with self.subTest(relative_path=relative_path):
                contents = source(relative_path)
                self.assertIn("onExpressionPreview:", contents)
                self.assertIn("onExpressionAudiblePreview:", contents)
                self.assertIn("onExpressionCommit:", contents)
                self.assertNotIn("onExpressionChange:", contents)

    def test_mixer_expression_preview_does_not_enter_authoritative_state(self) -> None:
        mixer = source("components/views/MixerPage.tsx")
        expression_items = mixer[mixer.index("const footswitchItems"):mixer.index("const footswitchNav")]
        expression_callbacks = expression_items[expression_items.index("onExpressionPreview:"):]

        self.assertIn("expressionLevelPreviewHandlersRef.current", expression_items)
        self.assertIn("sendMixerLevelPreview(", expression_items)
        self.assertIn("finishLevelGesture(", expression_items)
        self.assertNotIn("updateLevelAtIndex(strip.sourceIndex", expression_callbacks)
        self.assertNotIn("commitChannels(", expression_callbacks)

    def test_virtual_amp_expression_preview_reaches_idless_preview_api(self) -> None:
        editor = source("components/views/VirtualLoopEditor.tsx")
        stages = source("components/views/models/virtual-stack/AmpStageFocusControls.tsx")

        self.assertIn("handleAmpParameterPreview", editor)
        self.assertIn("handleAmpParameterPreview(loopId, key, value, interactionId, sequence)", editor)
        self.assertGreaterEqual(stages.count("onParameterPreview={runtimeEnabled ? onParameterPreview : undefined}"), 3)


if __name__ == "__main__":
    unittest.main()
