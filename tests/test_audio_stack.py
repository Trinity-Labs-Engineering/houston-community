from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock

from bin.launch import audio_stack
from backend.boot_audio_guard import load_boot_audio_guard


class AudioStackTests(unittest.TestCase):
    def test_boot_buffer_overrides_image_profile_and_ignores_pending_choice(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            base, boot, pending = root / "audio.env", root / "boot.env", root / "preference"
            base.write_text("JACK_FRAMES_PER_PERIOD=32\nJACK_PERIODS=2\n")
            boot.write_text("JACK_FRAMES_PER_PERIOD=64\nJACK_PERIODS=2\nUNRELATED=1\n")
            pending.write_text("32\n")
            with mock.patch.dict(os.environ, {"ARTEMIS_AUDIO_ENV_FILE": str(base),
                    "ARTEMIS_JACK_BOOT_ENV_FILE": str(boot), "ARTEMIS_JACK_BUFFER_FILE": str(pending)}, clear=True):
                audio_stack.load_artemis_audio_env()
                self.assertEqual(os.environ["JACK_FRAMES_PER_PERIOD"], "64")
                self.assertEqual(os.environ["JACK_PERIODS"], "2")
                self.assertNotIn("UNRELATED", os.environ)
                pending.write_text("64\n")
                audio_stack.load_artemis_audio_env()
                self.assertEqual(os.environ["JACK_FRAMES_PER_PERIOD"], "64")
                boot.write_text("JACK_FRAMES_PER_PERIOD=1024\nJACK_PERIODS=2\n")
                audio_stack.load_artemis_audio_env()
                self.assertEqual(os.environ["JACK_FRAMES_PER_PERIOD"], "32")

    def test_managed_profile_accepts_verified_live_resize_both_ways(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            base, boot, saved = root / "audio.env", root / "buffer.env", root / "saved"
            base.write_text("ARTEMIS_JACK_SERVICE_MANAGED=1\n")
            with mock.patch.dict(os.environ, {"ARTEMIS_AUDIO_ENV_FILE": str(base),
                    "ARTEMIS_JACK_BOOT_ENV_FILE": str(boot), "ARTEMIS_JACK_BUFFER_FILE": str(saved)}, clear=True):
                for previous, target in ((32, 64), (64, 32)):
                    boot.write_text(f"JACK_FRAMES_PER_PERIOD={previous}\nJACK_PERIODS=2\n")
                    saved.write_text(str(target))
                    for live in (previous, target):
                        with mock.patch.object(audio_stack, "jack_runtime_value", return_value=live):
                            audio_stack.load_artemis_audio_env()
                            self.assertEqual(os.environ["JACK_FRAMES_PER_PERIOD"], str(live))

    def test_incomplete_firmware_venv_is_repaired_without_pip_upgrade(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            fw_root = root / "artemis-fw"
            venv_python = fw_root / "venv" / "bin" / "python"
            venv_python.parent.mkdir(parents=True)
            venv_python.write_text("", encoding="utf-8")
            (fw_root / "tools").mkdir()
            (fw_root / "tools" / "init.sh").write_text("#!/usr/bin/env bash\n", encoding="utf-8")

            incomplete = subprocess.CompletedProcess([], 1)
            initialised = subprocess.CompletedProcess([], 0)
            ready = subprocess.CompletedProcess([], 0)
            with (
                mock.patch.dict(os.environ, {}, clear=True),
                mock.patch(
                    "bin.launch.audio_stack.subprocess.run",
                    side_effect=[incomplete, initialised, ready],
                ) as run,
            ):
                ok = audio_stack.ensure_artemis_fw_tools(fw_root, root / "logs")

        self.assertTrue(ok)
        init_call = run.call_args_list[1]
        self.assertEqual(init_call.args[0], ["bash", "./tools/init.sh"])
        self.assertEqual(init_call.kwargs["env"]["ARTEMIS_SKIP_PIP_UPGRADE"], "1")

    def test_meter_launcher_starts_distinct_pre_and_post_instances(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            service = root / "houston_meter_service"
            service.write_bytes(b"meter")
            service.chmod(0o755)
            reporter = audio_stack.StepReporter(root / "status.json", total_steps=1)

            with (
                mock.patch.dict(os.environ, {}, clear=True),
                mock.patch("bin.launch.audio_stack.jack_graph.jack_server_running", return_value=True),
                mock.patch("bin.launch.audio_stack.meter_service_path", return_value=service),
                mock.patch("bin.launch.audio_stack.meter_instance_ready", return_value=False),
                mock.patch("bin.launch.audio_stack.stop_existing_meters") as stop_existing,
                mock.patch("bin.launch.audio_stack.launch_meter_instance") as launch,
                mock.patch("bin.launch.audio_stack.wait_for_meter_instance", side_effect=[True, True]),
            ):
                ok = audio_stack.ensure_meters(reporter, root / "logs")

        self.assertTrue(ok)
        stop_existing.assert_called_once_with(service)
        self.assertEqual(
            [(call.args[1], call.args[2]) for call in launch.call_args_list],
            [(7712, "houston_meter_pre"), (7713, "houston_meter_post")],
        )

    def test_python_audio_stack_loads_generated_profile_without_shell_evaluation(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            audio_env = Path(temp_dir) / "audio.env"
            audio_env.write_text(
                "JACK_FRAMES_PER_PERIOD=128\n"
                "JACK_PERIODS=2\n"
                "IGNORED_VALUE=64\n",
                encoding="utf-8",
            )
            with mock.patch.dict(
                os.environ,
                {"ARTEMIS_AUDIO_ENV_FILE": str(audio_env), "ARTEMIS_JACK_BOOT_ENV_FILE": str(audio_env) + ".missing"},
                clear=True,
            ):
                audio_stack.load_artemis_audio_env()
                self.assertEqual(os.environ["JACK_FRAMES_PER_PERIOD"], "128")
                self.assertEqual(os.environ["JACK_PERIODS"], "2")
                self.assertNotIn("IGNORED_VALUE", os.environ)

    def test_audio_environment_is_parsed_without_shell_evaluation(self) -> None:
        repo_root = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as temp_dir:
            marker = Path(temp_dir) / "evaluated"
            audio_env = Path(temp_dir) / "audio.env"
            audio_env.write_text(
                "ARTEMIS_AUDIO_IRQ_AUDIT_PATTERN=$(:>" + str(marker) + ")\n"
                "ARTEMIS_GUITARIX_SERVICE_MANAGED=1\n",
                encoding="utf-8",
            )
            env = os.environ.copy()
            env["ARTEMIS_AUDIO_ENV_FILE"] = str(audio_env)
            completed = subprocess.run(
                ["bash", str(repo_root / "bin" / "audio.sh")],
                cwd=repo_root,
                env=env,
                check=False,
                capture_output=True,
                text=True,
                timeout=5.0,
            )

            self.assertEqual(completed.returncode, 2)
            self.assertIn("owned by artemis-guitarix", completed.stderr)
            self.assertFalse(marker.exists(), "audio.env value was evaluated as shell source")

        kill_script = (repo_root / "bin" / "kill.sh").read_text(encoding="utf-8")
        self.assertIn("load_artemis_audio_env", kill_script)
        self.assertNotIn(". /etc/artemis/audio.env", kill_script)

    def test_guitarix_launch_keeps_process_under_normal_scheduler(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            log_path = Path(temp_dir) / "guitarix.log"
            launcher = Path("/usr/bin/guitarix")
            with mock.patch.dict("os.environ", {"HOUSTON_GUITARIX_HEADLESS": "1"}, clear=False):
                with mock.patch("bin.launch.audio_stack.tcp_port_ready", return_value=False):
                    with mock.patch("bin.launch.audio_stack.subprocess.Popen") as popen:
                        launched = audio_stack.launch_guitarix_instance(7000, log_path, "houston_vl1", launcher)

        self.assertTrue(launched)
        command = popen.call_args.args[0]
        self.assertEqual(command, ["/usr/bin/guitarix", "-N", "-K", "-p", "7000", "-n", "houston_vl1"])
        self.assertNotIn("chrt", command)

    def test_managed_guitarix_services_are_validated_without_process_launch_or_kill(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            reporter = audio_stack.StepReporter(status_file=Path(temp_dir) / "status.json", total_steps=1)
            with mock.patch.dict(
                "os.environ",
                {
                    "ARTEMIS_GUITARIX_SERVICE_MANAGED": "1",
                    "HOUSTON_GUITARIX_WAIT_SECONDS": "0",
                },
                clear=False,
            ):
                with mock.patch("bin.launch.audio_stack.jack_graph.jack_server_running", return_value=True):
                    with mock.patch(
                        "bin.launch.audio_stack.verified_guitarix_launcher",
                        return_value=(Path("/usr/bin/guitarix"), "Guitarix 0.47.1"),
                    ):
                        with mock.patch("bin.launch.audio_stack.wait_for_tcp_port", return_value=True):
                            with mock.patch("bin.launch.audio_stack.stop_existing_guitarix") as stop:
                                with mock.patch("bin.launch.audio_stack.clear_guitarix_state") as clear:
                                    with mock.patch("bin.launch.audio_stack.launch_guitarix_instance") as launch:
                                        ok = audio_stack.ensure_guitarix(reporter, Path(temp_dir) / "logs")

        self.assertTrue(ok)
        stop.assert_not_called()
        clear.assert_not_called()
        launch.assert_not_called()

    def test_managed_guitarix_version_check_targets_the_service_executable(self) -> None:
        with mock.patch.dict(
            "os.environ",
            {
                "ARTEMIS_GUITARIX_SERVICE_MANAGED": "1",
                "ARTEMIS_GUITARIX_EXECUTABLE": "/opt/artemis/guitarix",
                "HOUSTON_GUITARIX_LAUNCHER": "/tmp/developer-guitarix",
            },
            clear=False,
        ):
            candidates = audio_stack.guitarix_launcher_candidates()

        self.assertEqual(candidates, (Path("/opt/artemis/guitarix"),))

    def test_jack_realtime_defaults_to_fifo_80(self) -> None:
        with mock.patch.dict("os.environ", {}, clear=True):
            with mock.patch("bin.launch.audio_stack.artemis_audio_codec", return_value="pcm3060"):
                with mock.patch("bin.launch.audio_stack.pcm3060_card_index", return_value="3"):
                    with mock.patch("bin.launch.audio_stack.tascam_us_1x2_card_index", return_value=""):
                        args = audio_stack.jack_profile_args()

        self.assertEqual(args[:4], ["jackd", "-R", "-P", "80"])
        self.assertEqual(args[-6:], ["-r", "48000", "-p", "32", "-n", "2"])

    def test_managed_jack_device_audit_accepts_duplex_and_split_profiles(self) -> None:
        duplex = ["jackd", "-R", "-P", "80", "-d", "alsa", "-d", "hw:CS4282P,0", "-n", "2"]
        with mock.patch.dict(
            "os.environ",
            {"JACK_PLAYBACK_DEVICE": "hw:CS4282P,0", "JACK_CAPTURE_DEVICE": "hw:CS4282P,0"},
            clear=True,
        ):
            self.assertEqual(
                audio_stack.jack_alsa_device_status(duplex),
                (True, "duplex:hw:CS4282P,0", "duplex:hw:CS4282P,0"),
            )

        split = [
            "jackd", "-R", "-P", "80", "-d", "alsa",
            "-P", "hw:PCM3060,0", "-C", "hw:PCM3060,1", "-n", "2",
        ]
        with mock.patch.dict(
            "os.environ",
            {"JACK_PLAYBACK_DEVICE": "hw:PCM3060,0", "JACK_CAPTURE_DEVICE": "hw:PCM3060,1"},
            clear=True,
        ):
            self.assertEqual(
                audio_stack.jack_alsa_device_status(split),
                (
                    True,
                    "playback:hw:PCM3060,0,capture:hw:PCM3060,1",
                    "playback:hw:PCM3060,0,capture:hw:PCM3060,1",
                ),
            )
            wrong = list(split)
            wrong[wrong.index("hw:PCM3060,1")] = "hw:PCM3060,9"
            self.assertFalse(audio_stack.jack_alsa_device_status(wrong)[0])

    def test_developer_jack_owner_records_pid_and_start_time_atomically(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            pid_file = Path(temp_dir) / "run" / "developer-jack.pid"
            identity = audio_stack.write_developer_jack_owner(os.getpid(), pid_file=pid_file)

            self.assertEqual(identity[0], os.getpid())
            self.assertGreater(identity[1], 0)
            self.assertEqual(pid_file.read_text(encoding="utf-8"), f"{identity[0]} {identity[1]}\n")
            self.assertEqual(pid_file.stat().st_mode & 0o777, 0o600)

            audio_stack.clear_developer_jack_owner((identity[0], identity[1] + 1), pid_file=pid_file)
            self.assertTrue(pid_file.exists(), "a stale cleanup must not remove a newer owner")
            audio_stack.clear_developer_jack_owner(identity, pid_file=pid_file)
            self.assertFalse(pid_file.exists())

    def test_developer_jack_cleanup_is_pid_scoped(self) -> None:
        repo_root = Path(__file__).resolve().parents[1]
        kill_script = (repo_root / "bin" / "kill.sh").read_text(encoding="utf-8")

        self.assertIn("developer-jack.pid", kill_script)
        self.assertIn("stat_fields[19]", kill_script)
        self.assertIn('kill "-$signal" "$OWNED_JACK_PID"', kill_script)
        self.assertNotIn("kill_if_running TERM jackd", kill_script)
        self.assertNotIn("kill_if_running KILL jackd", kill_script)
        self.assertNotIn("HOUSTON_MANAGE_JACK_PROCESS", kill_script)

    def test_developer_jack_autostart_records_the_spawned_process_identity(self) -> None:
        process = mock.Mock(pid=4321)
        process.poll.return_value = None
        with tempfile.TemporaryDirectory() as temp_dir:
            reporter = audio_stack.StepReporter(
                status_file=Path(temp_dir) / "status.json",
                total_steps=1,
            )
            with (
                mock.patch.dict(
                    os.environ,
                    {
                        "ARTEMIS_JACK_SERVICE_MANAGED": "0",
                        "HOUSTON_ALLOW_JACK_AUTOSTART": "1",
                    },
                    clear=False,
                ),
                mock.patch(
                    "bin.launch.audio_stack.jack_graph.jack_server_running",
                    side_effect=[False, True],
                ),
                mock.patch("bin.launch.audio_stack.shutil.which", return_value="/usr/bin/jackd"),
                mock.patch("bin.launch.audio_stack.wait_for_audio_devices", return_value=True),
                mock.patch("bin.launch.audio_stack.subprocess.Popen", return_value=process),
                mock.patch(
                    "bin.launch.audio_stack.write_developer_jack_owner",
                    return_value=(4321, 9876),
                ) as record,
            ):
                started = audio_stack.ensure_jack(reporter, Path(temp_dir) / "logs")

        self.assertTrue(started)
        record.assert_called_once_with(4321)

    def test_managed_jack_profile_mismatch_is_not_resized(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            reporter = audio_stack.StepReporter(status_file=Path(temp_dir) / "status.json", total_steps=1)
            with mock.patch.dict("os.environ", {"ARTEMIS_JACK_SERVICE_MANAGED": "1"}, clear=False):
                with mock.patch("bin.launch.audio_stack.jack_graph.jack_server_running", return_value=True):
                    with mock.patch(
                        "bin.launch.audio_stack.managed_jack_profile_status",
                        return_value=(False, "rate=48000/48000, frames=128/32"),
                    ):
                        with mock.patch("bin.launch.audio_stack.jack_graph.request_buffer_size") as resize:
                            ok = audio_stack.ensure_jack(reporter, Path(temp_dir) / "logs")

        self.assertFalse(ok)
        resize.assert_not_called()

    def test_managed_profile_reads_live_buffer_size_not_startup_argv(self) -> None:
        with mock.patch.dict("os.environ", {}, clear=True):
            with mock.patch(
                "bin.launch.audio_stack.jack_runtime_value",
                side_effect=lambda tool: {"jack_samplerate": 48000, "jack_bufsize": 128}[tool],
            ):
                with mock.patch(
                    "bin.launch.audio_stack.jack_process_arguments",
                    return_value=["jackd", "-R", "-P", "80", "-d", "alsa", "-p", "32", "-n", "2"],
                ):
                    ok, detail = audio_stack.managed_jack_profile_status()

        self.assertFalse(ok)
        self.assertIn("frames=128/32", detail)

    def test_managed_jack_absence_does_not_start_replacement(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            reporter = audio_stack.StepReporter(status_file=Path(temp_dir) / "status.json", total_steps=1)
            with mock.patch.dict("os.environ", {"ARTEMIS_JACK_SERVICE_MANAGED": "1"}, clear=False):
                with mock.patch("bin.launch.audio_stack.jack_graph.jack_server_running", return_value=False):
                    with mock.patch("bin.launch.audio_stack.subprocess.Popen") as popen:
                        ok = audio_stack.ensure_jack(reporter, Path(temp_dir) / "logs")

        self.assertFalse(ok)
        popen.assert_not_called()

    def test_main_does_not_launch_guitarix_when_jack_is_unhealthy(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            args = [
                "--no-loading-screen",
                "--status-file",
                str(Path(temp_dir) / "status.json"),
                "--loading-screen-pid-file",
                str(Path(temp_dir) / "loading.pid"),
                "--log-dir",
                str(Path(temp_dir) / "logs"),
            ]
            with mock.patch("bin.launch.audio_stack.ensure_uart_bootstrap", return_value=True):
                with mock.patch("bin.launch.audio_stack.artemis_audio_codec", return_value="cs4282p"):
                    with mock.patch("bin.launch.audio_stack.cs4282p_card_line", return_value=""):
                        with mock.patch("bin.launch.audio_stack.configure_cs4282p_mixer", return_value=True):
                            with mock.patch("bin.launch.audio_stack.ensure_jack", return_value=False):
                                with mock.patch("bin.launch.audio_stack.ensure_guitarix") as guitarix:
                                    result = audio_stack.main(args)

        self.assertEqual(result, 1)
        guitarix.assert_not_called()

    def test_guitarix_launcher_uses_explicit_versioned_binary(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            launcher = root / "guitarix"
            launcher.write_bytes(b"GUITARIX II 0.47.1\n")
            launcher.chmod(0o755)

            with mock.patch.dict(
                "os.environ",
                {
                    "HOUSTON_GUITARIX_LAUNCHER": str(launcher),
                    "HOUSTON_GUITARIX_VERSION_FILE": str(root / "missing-version"),
                },
                clear=False,
            ):
                resolved = audio_stack.guitarix_launcher()
                ok, detail = audio_stack.guitarix_version_status(resolved)

        self.assertEqual(resolved, launcher.resolve())
        self.assertTrue(ok)
        self.assertIn("0.47.1", detail)

    def test_guitarix_version_check_rejects_old_binary(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            launcher = root / "guitarix"
            launcher.write_bytes(b"GUITARIX II 0.46.0\n")
            launcher.chmod(0o755)

            with mock.patch.dict(
                "os.environ",
                {
                    "HOUSTON_GUITARIX_LAUNCHER": str(launcher),
                    "HOUSTON_GUITARIX_VERSION_FILE": str(root / "missing-version"),
                    "HOUSTON_GUITARIX_SOURCE": str(root / "missing-source"),
                    "HOUSTON_GUITARIX_REQUIRE_VERSION": "1",
                },
                clear=False,
            ):
                ok, detail = audio_stack.guitarix_version_status(launcher)

        self.assertFalse(ok)
        self.assertIn("0.47.1", detail)

    def test_uart_bootstrap_holds_persisted_route_muted_until_preset_activation(self) -> None:
        completed = audio_stack.subprocess.CompletedProcess(["./tools/reset.sh"], 0)
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            fw_root = root / "artemis-fw-1"
            fw_root.mkdir()
            (fw_root / "tools").mkdir()
            (fw_root / "tools/reset.sh").write_text("#!/usr/bin/env bash\n", encoding="utf-8")
            status_file = root / "status.json"
            log_dir = root / "logs"
            reporter = audio_stack.StepReporter(status_file=status_file, total_steps=1)

            with mock.patch.dict(
                "os.environ",
                {
                    "HOUSTON_ARTEMIS_FW_ROOT": str(fw_root),
                    "HOUSTON_SERIAL_PORT": "/dev/test-uart",
                    "HOUSTON_SERIAL_BAUDRATE": "57600",
                    "HOUSTON_ARTEMIS_UART_SETTLE_SECONDS": "0",
                    "HOUSTON_ARTEMIS_UART_TIMEOUT_SECONDS": "0.4",
                    "HOUSTON_ARTEMIS_UART_RETRIES": "3",
                    "HOUSTON_ARTEMIS_BASELINE_TIMEOUT_SECONDS": "0.6",
                    "HOUSTON_ARTEMIS_BASELINE_RETRIES": "4",
                    "HOUSTON_DATA_DIR": str(root / "data"),
                },
                clear=False,
            ):
                with mock.patch("bin.launch.audio_stack.subprocess.run", return_value=completed) as run:
                    with mock.patch("bin.launch.audio_stack.ping_firmware", return_value={"dryRun": True}) as ping:
                        with mock.patch(
                            "bin.launch.audio_stack.apply_route_bytes",
                            return_value={
                                "applied": {
                                    "routeIov": 0x5A,
                                    "routeSlots": 1,
                                    "routeMisc": 0xC1,
                                }
                            },
                        ) as apply_route:
                            ok = audio_stack.ensure_uart_bootstrap(reporter, log_dir)

            history_text = (log_dir / "uart-command-history.jsonl").read_text(encoding="utf-8")
            guard = json.loads(
                (root / "data" / "run" / "houston" / "boot-audio-guard.json").read_text(encoding="utf-8")
            )

        self.assertTrue(ok)
        ping.assert_called_once_with(port="/dev/test-uart", baudrate=57600, timeout=0.4, retries=3, fw_root=fw_root.resolve())
        self.assertEqual(run.call_args.args[0], ["bash", "./tools/reset.sh"])
        self.assertEqual(Path(run.call_args.kwargs["cwd"]), fw_root.resolve())
        self.assertIn("uart_bootstrap.reset.success", history_text)
        self.assertIn("uart_bootstrap.ping.success", history_text)
        self.assertIn("uart_bootstrap.boot_guard.engaged", history_text)
        apply_route.assert_called_once_with(
            0x5A,
            1,
            0xC1,
            group="bootstrap",
            source="Houston Boot Audio Guard",
            port="/dev/test-uart",
            baudrate=57600,
            timeout=0.6,
            retries=4,
            fw_root=fw_root.resolve(),
        )
        self.assertTrue(guard["active"])
        self.assertEqual(guard["target"]["routeMisc"], 0xC0)
        self.assertEqual(guard["applied"]["routeMisc"], 0xC1)

    def test_boot_audio_guard_uses_persisted_desired_topology(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            state_path = root / "data" / "objects" / "firmware-route-state.json"
            state_path.parent.mkdir(parents=True)
            state_path.write_text(json.dumps({
                "payload": {
                    "desired": {"routeIov": 0xAA, "routeSlots": 14, "routeMisc": 0x82},
                },
            }), encoding="utf-8")
            applied = {
                "routeIov": 0xAA,
                "routeSlots": 14,
                "routeMisc": 0x83,
            }
            with (
                mock.patch.dict(os.environ, {"HOUSTON_DATA_DIR": str(root / "data")}, clear=False),
                mock.patch("bin.launch.audio_stack.apply_route_bytes", return_value={"applied": applied}) as apply_route,
            ):
                ok = audio_stack.apply_artemis_uart_baseline(
                    root / "fw",
                    root / "logs",
                    port="/dev/test-uart",
                    baudrate=57600,
                )

        self.assertTrue(ok)
        self.assertEqual(apply_route.call_args.args, (0xAA, 14, 0x83))

    def test_boot_audio_guard_preserves_independent_virtual_positions(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            state_path = root / "data" / "objects" / "firmware-route-state.json"
            state_path.parent.mkdir(parents=True)
            desired = {"routeIov": 23, "routeSlots": 11, "routeMisc": 128, "virtualRoute": {"v1": 2, "v2": 0},
                       "physicalOrder": {"A": [5, 3, 1, 4, 2], "B": [1, 2, 3]}}
            state_text = json.dumps({"payload": {"desired": desired}})
            state_path.write_text(state_text, encoding="utf-8")
            applied = {**desired, "routeMisc": 129}
            with (
                mock.patch.dict(os.environ, {"HOUSTON_DATA_DIR": str(root / "data")}, clear=False),
                mock.patch("bin.launch.audio_stack.apply_route_bytes", return_value={"applied": applied}) as apply_route,
            ):
                self.assertTrue(audio_stack.apply_artemis_uart_baseline(root / "fw", root / "logs"))
            self.assertEqual(apply_route.call_args.args, (23, 11, 129))
            self.assertEqual(apply_route.call_args.kwargs["virtual_route"], (2, 0))
            self.assertEqual(apply_route.call_args.kwargs["physical_order"], desired["physicalOrder"])
            guard = load_boot_audio_guard(root / "data")
            self.assertEqual(guard["target"], desired)
            self.assertEqual(guard["applied"], applied)
            self.assertEqual(state_path.read_text(encoding="utf-8"), state_text)

            # A persisted guard is valid only for the confirmed virtual sites.
            guard["applied"]["virtualRoute"] = {"v1": 3, "v2": 0}
            (root / "data" / "run" / "houston" / "boot-audio-guard.json").write_text(json.dumps(guard))
            self.assertIsNone(load_boot_audio_guard(root / "data"))

    def test_boot_audio_guard_rejects_missing_virtual_acknowledgement(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            state_path = root / "data" / "objects" / "firmware-route-state.json"
            state_path.parent.mkdir(parents=True)
            state_path.write_text(json.dumps({"payload": {"desired": {
                "routeIov": 23, "routeSlots": 11, "routeMisc": 128, "virtualRoute": {"v1": 2, "v2": 0},
            }}}), encoding="utf-8")
            with (
                mock.patch.dict(os.environ, {"HOUSTON_DATA_DIR": str(root / "data")}, clear=False),
                mock.patch("bin.launch.audio_stack.apply_route_bytes", return_value={"applied": {
                    "routeIov": 23, "routeSlots": 11, "routeMisc": 129,
                }}),
            ):
                self.assertFalse(audio_stack.apply_artemis_uart_baseline(root / "fw", root / "logs"))
            self.assertIsNone(load_boot_audio_guard(root / "data"))

    def test_boot_audio_guard_bypasses_rejected_legacy_virtual_cache_without_changing_saved_state(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            state_path = root / "data" / "objects" / "firmware-route-state.json"
            state_path.parent.mkdir(parents=True)
            state_text = json.dumps({"payload": {"desired": {"routeIov": 0x50, "routeSlots": 242, "routeMisc": 0xC0}}})
            state_path.write_text(state_text, encoding="utf-8")
            with (
                mock.patch.dict(os.environ, {"HOUSTON_DATA_DIR": str(root / "data")}, clear=False),
                mock.patch("bin.launch.audio_stack.apply_route_bytes", side_effect=[
                    audio_stack.VirtualRoutingNotSupported("Legacy paired virtual loops cannot be replayed on rev-e"),
                    {"applied": {"routeIov": 0x5A, "routeSlots": 242, "routeMisc": 0xC1}},
                ]) as apply_route,
            ):
                self.assertTrue(audio_stack.apply_artemis_uart_baseline(root / "fw", root / "logs"))
            self.assertEqual([call.args for call in apply_route.call_args_list], [(0x50, 242, 0xC1), (0x5A, 242, 0xC1)])
            self.assertEqual(load_boot_audio_guard(root / "data")["target"]["routeIov"], 0x5A)
            self.assertEqual(state_path.read_text(encoding="utf-8"), state_text)

    def test_uart_bootstrap_fails_when_acp_ping_fails(self) -> None:
        completed = audio_stack.subprocess.CompletedProcess(["./tools/reset.sh"], 0)
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            fw_root = root / "artemis-fw-1"
            fw_root.mkdir()
            (fw_root / "tools").mkdir()
            (fw_root / "tools/reset.sh").write_text("#!/usr/bin/env bash\n", encoding="utf-8")
            reporter = audio_stack.StepReporter(status_file=root / "status.json", total_steps=1)

            with mock.patch.dict(
                "os.environ",
                {
                    "HOUSTON_ARTEMIS_FW_ROOT": str(fw_root),
                    "HOUSTON_ARTEMIS_UART_SETTLE_SECONDS": "0",
                },
                clear=False,
            ):
                with mock.patch("bin.launch.audio_stack.subprocess.run", return_value=completed):
                    with mock.patch("bin.launch.audio_stack.ping_firmware", side_effect=RuntimeError("no response")):
                        ok = audio_stack.ensure_uart_bootstrap(reporter, root / "logs")

            status = (root / "status.json").read_text(encoding="utf-8")

        self.assertFalse(ok)
        self.assertIn("Motherboard Firmware Unavailable", status)

    def test_uart_baseline_rejects_unsafe_text_commands(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            fw_root = root / "artemis-fw-1"
            fw_root.mkdir()
            with mock.patch.dict(
                "os.environ",
                {
                    "HOUSTON_ARTEMIS_BASELINE_COMMANDS": "ALLOFF,GUNMUTE",
                    "HOUSTON_ARTEMIS_BASELINE_TIMEOUT_SECONDS": "0.6",
                    "HOUSTON_ARTEMIS_BASELINE_RETRIES": "4",
                },
                clear=False,
            ):
                ok = audio_stack.apply_artemis_uart_baseline(fw_root, root / "logs", port="/dev/test-uart", baudrate=57600)

        self.assertFalse(ok)

    def test_configure_pcm3060_mixer_keeps_legacy_profile_behavior(self) -> None:
        with mock.patch("bin.launch.audio_stack.shutil.which", return_value="/usr/bin/amixer"):
            with mock.patch("bin.launch.audio_stack.pcm3060_card_index", return_value="4"):
                with mock.patch("bin.launch.audio_stack.subprocess.run") as run:
                    audio_stack.configure_pcm3060_mixer()

        run.assert_called_once_with(
            ["amixer", "-c", "4", "sset", "Master", "88%"],
            check=False,
            capture_output=True,
            text=True,
            timeout=2.0,
        )

    def test_configure_cs4282p_mixer_ignores_legacy_gain_overrides_and_sets_full_scale(self) -> None:
        with mock.patch.dict(
            "os.environ",
            {
                "ARTEMIS_CS4282P_PLAYBACK_VOLUME": "0",
                "ARTEMIS_CS4282P_CAPTURE_VOLUME": "0",
            },
            clear=False,
        ):
            with mock.patch("bin.launch.audio_stack.shutil.which", return_value="/usr/bin/amixer"):
                with mock.patch("bin.launch.audio_stack.cs4282p_card_index", return_value="4"):
                    completed = audio_stack.subprocess.CompletedProcess([], 0, stdout="", stderr="")
                    with mock.patch("bin.launch.audio_stack.subprocess.run", return_value=completed) as run:
                        configured = audio_stack.configure_cs4282p_mixer()

        self.assertTrue(configured)
        commands = [call.args[0] for call in run.call_args_list]
        self.assertEqual(
            commands,
            [
                ["amixer", "-c", "4", "cset", "name=ADC12 Enable Switch", "on"],
                ["amixer", "-c", "4", "cset", "name=IN HPF Switch", "on"],
                ["amixer", "-c", "4", "cset", "name=DAC12 Enable Switch", "on"],
                ["amixer", "-c", "4", "cset", "name=Output Ramp Up", "4ms/6dB"],
                ["amixer", "-c", "4", "cset", "name=Output Ramp Down", "4ms/6dB"],
                ["amixer", "-c", "4", "cset", "name=OUT1 Volume", "100%"],
                ["amixer", "-c", "4", "cset", "name=OUT2 Volume", "100%"],
                ["amixer", "-c", "4", "cset", "name=IN1 Volume", "100%"],
                ["amixer", "-c", "4", "cset", "name=IN2 Volume", "100%"],
            ],
        )

    def test_configure_cs4282p_mixer_is_non_fatal_and_logs_result(self) -> None:
        completed = audio_stack.subprocess.CompletedProcess(
            ["amixer", "-c", "CS4282P", "cset", "name=IN1 Volume", "100%"],
            1,
            stdout="",
            stderr="Mixer attach default error\n",
        )
        with tempfile.TemporaryDirectory() as temp_dir:
            log_dir = Path(temp_dir)
            with mock.patch("bin.launch.audio_stack.shutil.which", return_value="/usr/bin/amixer"):
                with mock.patch("bin.launch.audio_stack.cs4282p_card_index", return_value=""):
                    with mock.patch("bin.launch.audio_stack.subprocess.run", return_value=completed):
                        with mock.patch.dict(
                            "os.environ",
                            {
                                "ARTEMIS_CS4282P_CARD": "CS4282P",
                                "ARTEMIS_CS4282P_PLAYBACK_VOLUME": "0",
                                "ARTEMIS_CS4282P_CAPTURE_VOLUME": "0",
                            },
                            clear=False,
                        ):
                            configured = audio_stack.configure_cs4282p_mixer(log_dir)

            log_text = (log_dir / "cs4282p-mixer.log").read_text(encoding="utf-8")

        self.assertFalse(configured)
        self.assertIn("amixer -c CS4282P cset 'name=OUT1 Volume' 100% exited 1", log_text)
        self.assertIn("amixer -c CS4282P cset 'name=IN2 Volume' 100% exited 1", log_text)
        self.assertIn("Mixer attach default error", log_text)

    def test_main_sets_cs4282p_full_scale_before_attempting_jack(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            args = mock.Mock(
                status_file=str(root / "status.json"),
                loading_screen_pid_file=str(root / "loading.pid"),
                log_dir=str(root / "logs"),
                no_loading_screen=True,
                strict=False,
            )
            events: list[str] = []
            with (
                mock.patch("bin.launch.audio_stack.parse_args", return_value=args),
                mock.patch("bin.launch.audio_stack.start_loading_screen"),
                mock.patch("bin.launch.audio_stack.ensure_uart_bootstrap", return_value=True),
                mock.patch("bin.launch.audio_stack.artemis_audio_codec", return_value="cs4282p"),
                mock.patch(
                    "bin.launch.audio_stack.configure_cs4282p_mixer",
                    side_effect=lambda _log_dir: events.append("codec-full-scale") or True,
                ),
                mock.patch(
                    "bin.launch.audio_stack.ensure_jack",
                    side_effect=lambda _reporter, _log_dir: events.append("jack") or False,
                ),
                mock.patch("bin.launch.audio_stack.ensure_guitarix", return_value=True),
                mock.patch("bin.launch.audio_stack.ensure_virtual_stack_restore", return_value=True),
                mock.patch("bin.launch.audio_stack.ensure_meters", return_value=True),
                mock.patch("bin.launch.audio_stack.ensure_graph", return_value=True),
            ):
                result = audio_stack.main([])

        self.assertEqual(result, 1)
        self.assertEqual(events, ["codec-full-scale", "jack"])

    def test_main_configures_detected_cs4282p_even_with_stale_codec_profile(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            args = mock.Mock(
                status_file=str(root / "status.json"),
                loading_screen_pid_file=str(root / "loading.pid"),
                log_dir=str(root / "logs"),
                no_loading_screen=True,
                strict=False,
            )
            with (
                mock.patch("bin.launch.audio_stack.parse_args", return_value=args),
                mock.patch("bin.launch.audio_stack.start_loading_screen"),
                mock.patch("bin.launch.audio_stack.ensure_uart_bootstrap", return_value=True),
                mock.patch("bin.launch.audio_stack.artemis_audio_codec", return_value="pcm3060"),
                mock.patch("bin.launch.audio_stack.cs4282p_card_line", return_value="0 [CS4282P]"),
                mock.patch("bin.launch.audio_stack.configure_cs4282p_mixer", return_value=True) as configure,
                mock.patch("bin.launch.audio_stack.ensure_jack", return_value=True),
                mock.patch("bin.launch.audio_stack.configure_pcm3060_mixer"),
                mock.patch("bin.launch.audio_stack.ensure_guitarix", return_value=True),
                mock.patch("bin.launch.audio_stack.ensure_virtual_stack_restore", return_value=True),
                mock.patch("bin.launch.audio_stack.ensure_meters", return_value=True),
                mock.patch("bin.launch.audio_stack.ensure_graph", return_value=True),
            ):
                result = audio_stack.main([])

        self.assertEqual(result, 0)
        configure.assert_called_once()

    def test_cs4282p_jack_profile_uses_shared_duplex_pcm_device(self) -> None:
        with mock.patch.dict(
            "os.environ",
            {
                "ARTEMIS_AUDIO_CODEC": "cs4282p",
                "JACK_REALTIME": "1",
                "JACK_REALTIME_PRIORITY": "70",
            },
            clear=True,
        ):
            with mock.patch("bin.launch.audio_stack.cs4282p_card_index", return_value="3"):
                with mock.patch("bin.launch.audio_stack.tascam_us_1x2_card_index", return_value=""):
                    args = audio_stack.jack_profile_args()

        self.assertEqual(
            args,
            [
                "jackd",
                "-R",
                "-P",
                "70",
                "-d",
                "alsa",
                "-d",
                "hw:3,0",
                "-i",
                "2",
                "-o",
                "2",
                "-r",
                "48000",
                "-p",
                "32",
                "-n",
                "2",
            ],
        )

    def test_boot_virtual_stack_restore_uses_session_snapshot(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            objects_dir = root / "objects"
            objects_dir.mkdir(parents=True)
            (objects_dir / "session-snapshot.json").write_text(
                json.dumps(
                    {
                        "payload": {
                            "preset": {
                                "virtual_stack": [{"id": "amp-1", "type": "amp"}],
                                "virtual_stacks": {
                                    "secondary": [{"id": "amp-2", "type": "amp"}],
                                },
                            },
                        },
                    }
                ),
                encoding="utf-8",
            )
            calls: list[tuple[str, list[object]]] = []

            def fake_apply(stack_id: str, stack: list[object]) -> int:
                calls.append((stack_id, list(stack)))
                return len(stack)

            reporter = audio_stack.StepReporter(status_file=root / "status.json", total_steps=1)
            with mock.patch.dict(
                "os.environ",
                {"HOUSTON_DATA_DIR": str(root), "HOUSTON_GUITARIX_RESTORE_SETTLE_SECONDS": "0"},
                clear=False,
            ):
                with mock.patch("bin.launch.audio_stack._apply_runtime_virtual_stack", side_effect=fake_apply):
                    ok = audio_stack.ensure_virtual_stack_restore(reporter, root / "logs")

            status = json.loads((root / "status.json").read_text(encoding="utf-8"))

        self.assertTrue(ok)
        self.assertEqual([call[0] for call in calls], ["primary", "secondary"])
        self.assertEqual(status["message"], "Virtual Stack Restored")

    def test_boot_virtual_stack_restore_loads_bypassed_base_chains_without_snapshot(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            calls: list[tuple[str, list[object]]] = []

            def fake_apply(stack_id: str, stack: list[object]) -> int:
                calls.append((stack_id, list(stack)))
                return len(stack)

            reporter = audio_stack.StepReporter(status_file=root / "status.json", total_steps=1)
            with mock.patch.dict(
                "os.environ",
                {"HOUSTON_DATA_DIR": str(root), "HOUSTON_GUITARIX_RESTORE_SETTLE_SECONDS": "0"},
                clear=False,
            ):
                with mock.patch("bin.launch.audio_stack._apply_runtime_virtual_stack", side_effect=fake_apply):
                    ok = audio_stack.ensure_virtual_stack_restore(reporter, root / "logs")

            status = json.loads((root / "status.json").read_text(encoding="utf-8"))

        self.assertTrue(ok)
        self.assertEqual(calls, [("primary", []), ("secondary", [])])
        self.assertEqual(status["message"], "Virtual Stack Restored")

    def test_boot_virtual_stack_restore_accepts_merged_virtual_configs(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            objects_dir = root / "objects"
            objects_dir.mkdir(parents=True)
            (objects_dir / "session-snapshot.json").write_text(
                json.dumps(
                    {
                        "preset": {
                            "virtual_configs": {
                                "primary": {"virtual_stack": [{"id": "amp-1", "type": "amp"}]},
                                "secondary": {"virtual_stack": [{"id": "amp-2", "type": "amp"}]},
                            },
                        },
                    }
                ),
                encoding="utf-8",
            )
            calls: list[tuple[str, list[object]]] = []

            def fake_apply(stack_id: str, stack: list[object]) -> int:
                calls.append((stack_id, list(stack)))
                return len(stack)

            reporter = audio_stack.StepReporter(status_file=root / "status.json", total_steps=1)
            with mock.patch.dict(
                "os.environ",
                {"HOUSTON_DATA_DIR": str(root), "HOUSTON_GUITARIX_RESTORE_SETTLE_SECONDS": "0"},
                clear=False,
            ):
                with mock.patch("bin.launch.audio_stack._apply_runtime_virtual_stack", side_effect=fake_apply):
                    ok = audio_stack.ensure_virtual_stack_restore(reporter, root / "logs")

        self.assertTrue(ok)
        self.assertEqual([call[0] for call in calls], ["primary", "secondary"])
        self.assertEqual(calls[0][1][0]["id"], "amp-1")
        self.assertEqual(calls[1][1][0]["id"], "amp-2")

    def test_boot_virtual_stack_restore_loads_schema_2_config_references(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            objects_dir = root / "objects"
            configs_dir = root / "presets" / "test" / "objects"
            objects_dir.mkdir(parents=True)
            configs_dir.mkdir(parents=True)
            primary_path = configs_dir / "virtual-primary.json"
            secondary_path = configs_dir / "virtual-secondary.json"
            primary_path.write_text(
                json.dumps({"stack_id": "primary", "pedals": [{"id": "amp-1", "type": "amp"}]}),
                encoding="utf-8",
            )
            secondary_path.write_text(
                json.dumps({"stack_id": "secondary", "pedals": [{"id": "delay-1", "type": "delay"}]}),
                encoding="utf-8",
            )
            (objects_dir / "session-snapshot.json").write_text(
                json.dumps(
                    {
                        "preset": {
                            "virtual_config_paths": [
                                str(primary_path),
                                str(secondary_path),
                            ],
                        },
                    }
                ),
                encoding="utf-8",
            )
            calls: list[tuple[str, list[object]]] = []

            def fake_apply(stack_id: str, stack: list[object]) -> int:
                calls.append((stack_id, list(stack)))
                return len(stack)

            reporter = audio_stack.StepReporter(status_file=root / "status.json", total_steps=1)
            with mock.patch.dict(
                "os.environ",
                {"HOUSTON_DATA_DIR": str(root), "HOUSTON_GUITARIX_RESTORE_SETTLE_SECONDS": "0"},
                clear=False,
            ):
                with mock.patch("bin.launch.audio_stack._apply_runtime_virtual_stack", side_effect=fake_apply):
                    ok = audio_stack.ensure_virtual_stack_restore(reporter, root / "logs")

        self.assertTrue(ok)
        self.assertEqual(calls, [
            ("primary", [{"id": "amp-1", "type": "amp"}]),
            ("secondary", [{"id": "delay-1", "type": "delay"}]),
        ])

    def test_schema_2_virtual_stack_restore_rejects_external_references(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            objects_dir = root / "objects"
            objects_dir.mkdir()
            (objects_dir / "session-snapshot.json").write_text(
                json.dumps({"preset": {"virtual_config_paths": ["/tmp/not-houston.json"]}}),
                encoding="utf-8",
            )

            self.assertEqual(
                audio_stack._session_virtual_stacks(root),
                {"primary": [], "secondary": []},
            )

if __name__ == "__main__":
    unittest.main()
