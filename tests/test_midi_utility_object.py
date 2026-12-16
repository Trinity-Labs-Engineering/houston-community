from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

from backend.rpc import BackendContext, dispatch


class MidiUtilityObjectTests(unittest.TestCase):
    def test_midi_utilities_are_independent_houston_objects(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            context = BackendContext(data_root=root)
            saved = dispatch(
                "object.save",
                {
                    "type": "MidiUtility",
                    "path": "hx-tune.json",
                    "payload": {
                        "type": "MidiUtility",
                        "id": "hx-tune",
                        "name": "HX Tune",
                        "messages": [
                            {
                                "type": "pc",
                                "channel": "1",
                                "controlChange": "",
                                "programChange": "12",
                            },
                        ],
                    },
                },
                context,
            )

            saved_path = Path(saved["path"])
            self.assertEqual(saved_path, root / "objects" / "midi-utilities" / "hx-tune.json")
            self.assertTrue(saved_path.exists())

            listed = dispatch("object.list", {"type": "MidiUtility"}, context)
            self.assertEqual(len(listed["objects"]), 1)
            self.assertEqual(listed["objects"][0]["id"], "hx-tune")
            self.assertEqual(listed["objects"][0]["messages"][0]["programChange"], "12")


if __name__ == "__main__":
    unittest.main()
