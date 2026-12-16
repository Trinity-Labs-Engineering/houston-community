import os
import fcntl
from pathlib import Path
import socket
import subprocess
import shutil
import tempfile
import unittest

from bin.launch.chromium_profile import _chromium_process_matches

ROOT = Path(__file__).resolve().parents[1]


class LaunchGuardTests(unittest.TestCase):
    def test_ui_launch_does_not_install_dependencies_at_runtime(self):
        source = (ROOT / "bin/ui.sh").read_text()
        self.assertNotIn('"$REPO_ROOT/bin/build.sh"', source)
        self.assertIn("Prebuilt Houston UI is missing", source)

    def test_normal_close_stops_houston_watchdog_before_process_teardown(self):
        source = (ROOT / "bin/return_to_launchpad.sh").read_text()
        handoff_start = source.index("\nstart_transition_screen\n")
        notify = source.index(
            'notify_launchpad_handoff_complete "$LAUNCHPAD_HOST" "$LAUNCHPAD_PORT"',
            handoff_start,
        )
        teardown = source.index('\n"$SCRIPT_DIR/kill.sh"', handoff_start)
        self.assertLess(notify, teardown)

    def test_chromium_rewritten_and_normal_argv(self):
        profile = Path("/data/profile with spaces")
        for separator in ("\0", " "):
            with self.subTest(separator=separator):
                args = ["/usr/lib/chromium/chromium", "--kiosk", f"--user-data-dir={profile}"]
                self.assertTrue(_chromium_process_matches((separator.join(args) + "\0").encode(), profile, browser_only=True))
                self.assertFalse(_chromium_process_matches((separator.join(args) + "-other\0").encode(), profile))
                args.append("--type=renderer")
                self.assertFalse(_chromium_process_matches((separator.join(args) + "\0").encode(), profile, browser_only=True))
                self.assertTrue(_chromium_process_matches((separator.join(args) + "\0").encode(), profile))

    def test_build_through_symlink_resolves_sibling_packages_physically(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            repo = base / "checkout/src/houston"
            (repo / "bin").mkdir(parents=True)
            (repo / "ui").mkdir()
            (repo / "ui/package.json").write_text("{}")
            # A node_modules directory can survive cleanup even when its
            # development tools (including Vite) do not.
            (repo / "ui/node_modules").mkdir()
            for name in ("main.sh", "bin/build.sh"):
                shutil.copy2(ROOT / name, repo / name)
            midi = repo.parent / "midi-library/data"
            midi.mkdir(parents=True)
            for name in ("mapping.json", "all.json"):
                (midi / name).write_text("{}")
            link = base / "houston"
            link.symlink_to(repo, target_is_directory=True)
            fake_bin = base / "bin"
            fake_bin.mkdir()
            npm = fake_bin / "npm"
            npm.write_text('#!/bin/sh\n[ "$1" = "--prefix" ] && [ "$2" = "$EXPECTED_UI" ] || exit 91\nprintf "%s\\n" "$3" >> "$CALLS"\n')
            npm.chmod(0o755)
            for entry in ([str(link / "main.sh"), "build"], [str(link / "bin/build.sh")]):
                calls = base / "calls"
                calls.write_text("")
                env = dict(os.environ, PATH=f"{fake_bin}:{os.environ['PATH']}", EXPECTED_UI=str(repo / "ui"), CALLS=str(calls), HOUSTON_MIDI_LIBRARY_ROOT=str(midi.parent))
                result = subprocess.run(entry, env=env, capture_output=True, text=True, timeout=5)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertEqual(calls.read_text().splitlines(), ["ci", "run"])

    def test_concurrent_launch_rejected_before_audio(self):
        with tempfile.TemporaryDirectory() as temporary:
            runtime = Path(temporary) / "run"
            runtime.mkdir()
            with (runtime / "session.lock").open("w") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                env = dict(os.environ, HOUSTON_DATA_DIR=temporary,
                           HOUSTON_RECORDINGS_DIR=temporary,
                           HOUSTON_LOADING_SCREEN_PID_FILE=str(runtime / "loading.pid"))
                result = subprocess.run(["bash", str(ROOT / "bin/run.sh")], env=env, capture_output=True, text=True, timeout=5)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("session lock held", result.stderr)

    def test_existing_backend_rejected_before_audio_or_log_overwrite(self):
        with tempfile.TemporaryDirectory() as temporary, socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            listener.listen()
            log = Path(temporary) / "backend.log"
            log.write_text("existing session evidence")
            env = dict(os.environ, HOUSTON_DATA_DIR=temporary,
                       HOUSTON_RECORDINGS_DIR=temporary,
                       HOUSTON_BACKEND_LOG=str(log),
                       HOUSTON_API_HOST="127.0.0.1",
                       HOUSTON_API_PORT=str(listener.getsockname()[1]),
                       HOUSTON_LOADING_SCREEN_PID_FILE=str(Path(temporary) / "run/loading.pid"))
            result = subprocess.run(["bash", str(ROOT / "bin/run.sh")], env=env, capture_output=True, text=True, timeout=5)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("endpoint already in use", result.stderr)
            self.assertEqual(log.read_text(), "existing session evidence")


if __name__ == "__main__":
    unittest.main()
