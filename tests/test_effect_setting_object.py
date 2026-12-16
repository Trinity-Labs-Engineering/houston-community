from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

from backend.rpc import BackendContext, dispatch


class EffectSettingObjectTests(unittest.TestCase):
    def test_effect_settings_persist_beneath_the_effect_library(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            context = BackendContext(data_root=root)
            saved = dispatch(
                "object.save",
                {
                    "type": "EffectSetting",
                    "path": "eq/4-band-eq/bass-clean.json",
                    "payload": {
                        "type": "EffectSetting",
                        "name": "Bass Clean",
                        "tag": "legacy tag",
                        "color": "legacy colour",
                        "context": {
                            "kind": "pedal",
                            "category": "eq",
                            "effectId": "eq4",
                            "effectName": "4-Band EQ",
                            "effectFolder": "4-band-eq",
                        },
                        "pedal": {"parameters": {"level_1": 3.5}},
                    },
                },
                context,
            )

            saved_path = Path(saved["path"])
            self.assertEqual(saved_path, root / "effects" / "eq" / "4-band-eq" / "bass-clean.json")
            self.assertTrue(saved_path.exists())

            listed = dispatch("object.list", {"type": "EffectSetting"}, context)
            self.assertEqual(len(listed["objects"]), 1)
            self.assertEqual(listed["objects"][0]["context"]["effectId"], "eq4")
            self.assertEqual(listed["objects"][0]["pedal"]["parameters"]["level_1"], 3.5)
            self.assertNotIn("tag", listed["objects"][0])
            self.assertNotIn("color", listed["objects"][0])


if __name__ == "__main__":
    unittest.main()
