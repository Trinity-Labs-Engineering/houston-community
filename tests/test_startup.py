from contextlib import ExitStack, redirect_stdout
from functools import partial
from http.server import ThreadingHTTPServer
from io import StringIO
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.request import urlopen

from backend.startup import read_status, span, write_status, publish_recovered_audio_readiness
from bin.launch import audio_stack
from bin.launch.ui_server import UIHandler


class StartupTests(unittest.TestCase):
    def test_recovered_resident_audio_clears_stale_startup_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'status.json'
            write_status(path=path, backendReady=True, engineReady=False,
                         detail='secondary: Guitarix RPC is unavailable', total=6,
                         completed=4, progress=4/6, bootAudioMuted=True)
            session = {'ready': True, 'outputReady': True, 'callbacksActive': True, 'lastError': ''}
            self.assertTrue(publish_recovered_audio_readiness(session, path=path))
            state = read_status(path)
            self.assertTrue(state['engineReady'])
            self.assertTrue(state['bootAudioMuted'])
            self.assertEqual(state['detail'], '')
            self.assertEqual(state['completed'], 6)
            self.assertEqual(state['progress'], 1.0)
            self.assertFalse(publish_recovered_audio_readiness(session, path=path))

    def test_incomplete_or_unverified_startup_is_not_marked_ready(self):
        good = {'ready': True, 'outputReady': True, 'callbacksActive': True, 'lastError': ''}
        cases = [
            ({**good, key: False}, True, False)
            for key in ('ready', 'outputReady', 'callbacksActive')
        ] + [
            ({**good, 'lastError': 'offline'}, True, False),
            ({**good, 'closed': True}, True, False),
            (good, False, False),
            (good, True, None),
        ]
        for session, backend_ready, engine_ready in cases:
            with self.subTest(session=session, engine_ready=engine_ready), tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / 'status.json'
                write_status(path=path, backendReady=backend_ready, engineReady=engine_ready)
                before = read_status(path)
                self.assertFalse(publish_recovered_audio_readiness(session, path=path))
                self.assertEqual(read_status(path), before)

    def test_atomic_status_preserves_readiness_and_reset_clears_stale_session(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'status.json'
            write_status(path=path, engineReady=True, backendReady=True)
            write_status(path=path, message='Next stage')
            self.assertTrue(read_status(path)['engineReady'])
            write_status(path=path, reset=True, engineReady=False, backendReady=False)
            self.assertFalse(read_status(path)['backendReady'])
            self.assertNotIn('message', read_status(path))

    def test_failed_span_records_timestamp_duration_and_error(self):
        output = StringIO()
        with redirect_stdout(output), self.assertRaisesRegex(RuntimeError, 'offline'):
            with span('test.backend'):
                raise RuntimeError('offline')
        records = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual([row['state'] for row in records], ['started', 'failed'])
        self.assertGreaterEqual(records[1]['durationMs'], 0)
        self.assertIn('timestamp', records[1])
        self.assertEqual(records[1]['error'], 'offline')

    def test_ui_serves_startup_without_backend(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {
            'HOUSTON_LOADING_SCREEN_STATUS_FILE': str(Path(directory) / 'status.json'),
            'HOUSTON_DATA_DIR': directory,
        }):
            write_status(engineReady=False, backendReady=False, message='Waiting for JACK')
            server = ThreadingHTTPServer(('127.0.0.1', 0), partial(UIHandler, directory=directory))
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                language_file = Path(directory) / 'state/device/language'
                language_file.parent.mkdir(parents=True, exist_ok=True)
                language_file.write_text('es\n')
                with urlopen(f'http://127.0.0.1:{server.server_port}/api/system/language', timeout=2) as response:
                    self.assertEqual(json.load(response), {'language': 'es'})
                with urlopen(f'http://127.0.0.1:{server.server_port}/startup', timeout=2) as response:
                    self.assertEqual(response.headers['Cache-Control'], 'no-store')
                    state = json.load(response)
                self.assertEqual(state['message'], 'Waiting for JACK')
                self.assertFalse(state['backendReady'])
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=2)

    def test_engine_ready_without_starting_meters(self):
        with tempfile.TemporaryDirectory() as directory, ExitStack() as stack:
            args = ['--no-loading-screen', '--defer-meters', '--status-file', f'{directory}/status.json',
                    '--log-dir', directory, '--loading-screen-pid-file', f'{directory}/loading.pid']
            stack.enter_context(patch.object(audio_stack, 'load_artemis_audio_env'))
            stack.enter_context(patch.object(audio_stack, 'artemis_audio_codec', return_value='test'))
            stack.enter_context(patch.object(audio_stack, 'cs4282p_card_line', return_value=''))
            events = []
            for name in ('ensure_uart_bootstrap', 'ensure_jack', 'ensure_guitarix', 'ensure_virtual_stack_restore', 'ensure_graph'):
                stack.enter_context(patch.object(audio_stack, name, side_effect=lambda *args, name=name: events.append(name) or True))
            meters = stack.enter_context(patch.object(audio_stack, 'ensure_meters'))
            self.assertEqual(audio_stack.main(args), 0)
            self.assertTrue(read_status(Path(directory) / 'status.json')['engineReady'])
            self.assertEqual(events[-1], 'ensure_graph')
            meters.assert_not_called()

    def test_guitarix_pair_waits_concurrently(self):
        barrier = threading.Barrier(2)
        def wait_for_peer(*args):
            barrier.wait(timeout=1)
            return True
        with tempfile.TemporaryDirectory() as directory, ExitStack() as stack:
            stack.enter_context(patch.object(audio_stack.jack_graph, 'jack_server_running', return_value=True))
            stack.enter_context(patch.object(audio_stack, 'verified_guitarix_launcher', return_value=(Path('/fake'), 'test')))
            stack.enter_context(patch.object(audio_stack, 'guitarix_service_managed', return_value=True))
            stack.enter_context(patch.object(audio_stack, 'wait_for_tcp_port', side_effect=wait_for_peer))
            self.assertTrue(audio_stack.ensure_guitarix(audio_stack.StepReporter(Path(directory) / 'status.json', 1), Path(directory)))

    def test_deferred_meters_only_attach_passive_taps(self):
        with tempfile.TemporaryDirectory() as directory, ExitStack() as stack:
            stack.enter_context(patch.object(audio_stack, 'load_artemis_audio_env'))
            stack.enter_context(patch.object(audio_stack, 'ensure_meters', return_value=True))
            stack.enter_context(patch.object(audio_stack.jack_graph, 'meter_tap_routes', return_value=(('capture', 'meter'),)))
            connect = stack.enter_context(patch.object(audio_stack.jack_graph, 'connect_if_needed'))
            graph = stack.enter_context(patch.object(audio_stack, 'ensure_graph'))
            self.assertEqual(audio_stack.main(['--meters-only', '--status-file', f'{directory}/status.json', '--log-dir', directory]), 0)
            connect.assert_called_once_with('capture', 'meter')
            graph.assert_not_called()

    def test_failed_backend_audio_session_does_not_publish_audio_readiness(self):
        from backend import server
        for engine_ready in (True, None):
            with self.subTest(engine_ready=engine_ready), tempfile.TemporaryDirectory() as directory, ExitStack() as stack:
                path = Path(directory) / 'status.json'
                stack.enter_context(patch.dict(os.environ, {'HOUSTON_LOADING_SCREEN_STATUS_FILE': str(path)}))
                write_status(path=path, engineReady=engine_ready, backendReady=False)
                for name in ('start_firmware_heartbeat', 'start_performance_system_sampler',
                             'start_guitarix_performance_sampler', 'start_managed_audio_recovery',
                             'make_server', 'flush_uart_history'):
                    stack.enter_context(patch.object(server, name))
                stack.enter_context(patch.object(server, 'boot_audio_guard_active', return_value=True))
                stack.enter_context(patch.object(server, 'restore_startup_firmware_route', return_value={}))
                stack.enter_context(patch.object(server, 'start_resident_audio_session', side_effect=RuntimeError('engine offline')))
                self.assertEqual(server.main(['--disable-ws', '--data-root', directory]), 0)
                state = read_status(path)
                self.assertTrue(state['backendReady'])
                self.assertIs(state['engineReady'], None if engine_ready is None else False)
                if engine_ready:
                    self.assertIn('engine offline', state['detail'])


class LauncherOrderingTests(unittest.TestCase):
    def run_launcher(self, timeout_seconds='10'):
        import shutil
        import socket
        import subprocess
        import sys
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        (root / 'bin').mkdir()
        shutil.copy2(Path(__file__).resolve().parents[1] / 'bin/run.sh', root / 'bin/run.sh')
        fake_python = root / 'fake-python'
        fake_python.write_text(f'#!{sys.executable}\n' + '''
import os, sys, time
from pathlib import Path
root = Path(os.environ['TEST_ROOT'])
if sys.argv[1:3] == ['-m', 'backend.startup']:
    pass
elif '--meters-only' in sys.argv:
    (root / 'meters').touch()
elif any(arg.endswith('audio_stack.py') for arg in sys.argv):
    (root / 'audio.pid').write_text(str(os.getpid()))
    while True: time.sleep(0.05)
else:
    (root / 'unexpected-backend').touch()
''')
        fake_python.chmod(0o755)
        ui = root / 'bin/ui.sh'
        ui.write_text(f'#!{sys.executable}\n' + '''
import os, time
from pathlib import Path
Path(os.environ['TEST_ROOT'], 'ui.pid').write_text(str(os.getpid()))
while True: time.sleep(0.05)
''')
        ui.chmod(0o755)
        with socket.socket() as first, socket.socket() as second:
            first.bind(('127.0.0.1', 0))
            second.bind(('127.0.0.1', 0))
            ports = first.getsockname()[1], second.getsockname()[1]
        env = dict(os.environ, TEST_ROOT=str(root), PYTHON_BIN=str(fake_python),
                   ARTEMIS_AUDIO_ENV_FILE=str(root / 'audio.env'),
                   HOUSTON_DATA_DIR=str(root / 'data'), HOUSTON_RECORDINGS_DIR=str(root / 'recordings'),
                   HOUSTON_API_HOST='127.0.0.1', HOUSTON_WS_HOST='127.0.0.1',
                   HOUSTON_API_PORT=str(ports[0]), HOUSTON_WS_PORT=str(ports[1]),
                   HOUSTON_AUDIO_TIMEOUT_SECONDS=timeout_seconds, HOUSTON_UART_STRICT='1', HOUSTON_SKIP_AUDIO_STACK='0')
        process = subprocess.Popen(['bash', str(root / 'bin/run.sh')], env=env,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        def stop():
            if process.poll() is None:
                process.terminate()
            process.communicate(timeout=4)
        self.addCleanup(stop)
        return root, process

    def test_ui_starts_while_audio_is_pending_and_shutdown_stops_both(self):
        import time
        root, process = self.run_launcher()
        deadline = time.monotonic() + 3
        while not all((root / f'{name}.pid').exists() for name in ('ui', 'audio')):
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.02)
        self.assertFalse((root / 'unexpected-backend').exists())
        process.terminate()
        process.communicate(timeout=4)
        for name in ('ui', 'audio'):
            pid = int((root / f'{name}.pid').read_text())
            with self.assertRaises(ProcessLookupError):
                os.kill(pid, 0)

    def test_hung_audio_hits_deadline_without_starting_backend(self):
        root, process = self.run_launcher('0.4')
        _, error = process.communicate(timeout=4)
        self.assertNotEqual(process.returncode, 0)
        self.assertIn('exceeded HOUSTON_AUDIO_TIMEOUT_SECONDS', error)
        self.assertFalse((root / 'unexpected-backend').exists())
        self.assertIn('failed(exit=124)', (root / 'data/logs/houston/startup.log').read_text())
