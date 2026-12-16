"""Measure built-in cab levels and voicing on a separate JACK/Guitarix instance.

Requires numpy and JACK-Client. --baseline measures the original native Level
control; otherwise exercises Houston's calibrated dB control on updated Guitarix.
Writes evidence only. See DOCS/GTX_AMP_MODELS.md for setup and interpretation.
"""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import time

import jack
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from models.objects.base.lib.pytarix.models import amp_models, cab_models
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard
from models.objects.base.lib.pytarix.models.pedals.rpc import gtx


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--server', required=True)
    parser.add_argument('--port', type=int, required=True)
    parser.add_argument('--engine-name', required=True)
    parser.add_argument('--engine-binary', type=Path, default=Path('/usr/bin/guitarix'))
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--baseline', action='store_true')
    args = parser.parse_args()
    if args.port in (7000, 7001) or args.server == 'default' or args.engine_name.startswith('houston_vl'):
        parser.error('Use a separate test JACK server and Guitarix instance, never a live Houston lane')

    client = jack.Client('cab_measurement', servername=args.server, no_start_server=True)
    sock = None
    try:
        output = client.outports.register('stimulus')
        capture_port = client.inports.register('capture')
        rate = client.samplerate
        if rate != 48000:
            raise ValueError('This cabinet calibration targets the 48 kHz Houston engine')
        frequency = np.fft.rfftfreq(rate, 1 / rate)
        rng = np.random.default_rng(20261110)
        spectrum = np.zeros(len(frequency), complex)
        mask = (frequency >= 60) & (frequency <= 12000)
        spectrum[mask] = np.exp(1j * rng.uniform(0, 2 * np.pi, mask.sum())) / np.sqrt(frequency[mask])
        signal = np.fft.irfft(spectrum, n=rate)
        signal = (signal * (.05 / np.sqrt(np.mean(signal ** 2)))).astype(np.float32)
        state = {'position': 0, 'chunks': None, 'xruns': 0}

        @client.set_process_callback
        def process(frames):
            position = state['position']
            output.get_array()[:] = signal[(np.arange(frames) + position) % rate]
            state['position'] = (position + frames) % rate
            chunks = state['chunks']
            if chunks is not None:
                chunks.append(capture_port.get_array().copy())

        @client.set_xrun_callback
        def xrun(delay):
            state['xruns'] += 1

        def capture():
            time.sleep(.35)
            start = state['xruns']
            chunks = []
            state['chunks'] = chunks
            time.sleep(1.05)
            state['chunks'] = None
            data = np.concatenate(chunks)[-rate:].astype(float) if chunks else np.array([])
            if len(data) != rate or state['xruns'] != start or not np.isfinite(data).all():
                raise RuntimeError('Invalid audio capture; rerun without host contention')
            return data, {'rms': float(np.sqrt(np.mean(data ** 2))), 'peak': float(np.max(np.abs(data)))}

        sock = gtx.open_connection(port=args.port)
        if not args.baseline and 'cab.output' not in sock.parameter_ids:
            raise ValueError('Rebuild Guitarix with cab.output before verification')
        client.activate()
        client.connect(output, f'{args.engine_name}_amp:in_0')
        client.connect(f'{args.engine_name}_amp:out_0', capture_port)
        board = Pedalboard()
        amp = board.ensure_amp_target('cab-measurement')
        board._sock, board._runtime_enabled = sock, True
        for parameter in sock.parameter_ids:
            if parameter.endswith('.on_off'):
                sock.notify('set', [parameter, 0])
        sock.notify('set', ['tube.select', 18])
        sock.notify('set', ['amp.out_master', 0])
        board.set_amp_stage(amp.instance_id, 'head', {'enabled': False, 'tubeIndex': 18})
        board._apply_virtual_loop_output_gain(force=True)
        raw, bypass = capture()
        bypass_spectrum = np.abs(np.fft.rfft(raw))
        result = {'sampleRate': rate, 'stimulusRms': .05, 'seed': 20261110,
                  'stimulus': 'periodic pink spectrum 60-12000 Hz', 'baseline': args.baseline,
                  'bypass': bypass, 'engineSha256': hashlib.sha256(args.engine_binary.read_bytes()).hexdigest(), 'models': []}
        responses = {'frequency': frequency}
        print('Bypass:', bypass, flush=True)
        for model in cab_models.catalog()['models']:
            if args.baseline:
                # Direct native path also works with the old engine. Explicit
                # neutral controls prevent one model's sweep leaking into next.
                pairs = ['ui.cab', 1, 'cab.pp', 0, 'cab.position', 20,
                         'cab.select', amp_models.selector_index(sock, 'cab.select', model['selectorId']),
                         'cab.Level', 1, 'cab.bass', 0, 'cab.treble', 0, 'cab.on_off', 1]
                if 'cab.output' in sock.parameter_ids:
                    pairs += ['cab.output', 0]
                sock.request('set_scene', pairs)
            else:
                board.set_amp_stage(amp.instance_id, 'ir', {'modelId': model['id'], 'enabled': True})
            data, reading = capture()
            magnitude = np.abs(np.fft.rfft(data)) / np.maximum(bypass_spectrum, 1e-12)
            responses[model['id']] = 20 * np.log10(np.maximum(magnitude, 1e-12))
            row = {'id': model['id'], 'selectable': model.get('selectable', True), 'default': reading,
                   'relativeDb': float(20 * np.log10(reading['rms'] / bypass['rms'])), 'bandsDb': {}, 'levels': []}
            for lo, hi in [(60,120), (120,250), (250,500), (500,1000), (1000,2000), (2000,4000), (4000,8000), (8000,12000)]:
                band = (frequency >= lo) & (frequency < hi)
                row['bandsDb'][f'{lo}-{hi}'] = float(10 * np.log10(np.average(magnitude[band] ** 2, weights=1 / frequency[band])))
            for level in ([.5, 2, 4, 5] if args.baseline else [-24, -12, 0, 12, 24]):
                if args.baseline:
                    sock.notify('set', ['cab.Level', level])
                else:
                    board.set_parameter(amp.instance_id, 'cab_level_db', level)
                _, reading = capture()
                reading.update(level=level, relativeDb=float(20 * np.log10(reading['rms'] / bypass['rms'])))
                row['levels'].append(reading)
            result['models'].append(row)
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(json.dumps(result, indent=2) + '\n')
            np.savez(args.output.with_suffix('.npz'), **responses)
            print(model['id'], 'default dB', round(row['relativeDb'], 3), flush=True)
            if not args.baseline and (abs(row['relativeDb']) > .05 or any(abs(r['relativeDb'] - r['level']) > .05 for r in row['levels'])):
                raise AssertionError(f'{model["id"]}: calibrated output differs from target')
    finally:
        client.close()
        if sock is not None:
            sock.s.close()


if __name__ == '__main__':
    main()
