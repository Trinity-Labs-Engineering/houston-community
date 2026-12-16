"""Measure stock amp drive/output on an isolated JACK/Guitarix instance.

Requires numpy and JACK-Client. See DOCS/GTX_AMP_MODELS.md for setup. This writes
measurement evidence only; it never edits the catalog or saved presets.
"""
import argparse
from contextlib import nullcontext
import hashlib
import itertools
import json
from pathlib import Path
import sys
import time
from unittest.mock import patch

import jack
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from models.objects.base.lib.pytarix.models import amp_models
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard
from models.objects.base.lib.pytarix.models.pedals.rpc import gtx


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--server', required=True)
    parser.add_argument('--port', type=int, required=True)
    parser.add_argument('--engine-name', required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--engine-binary', type=Path, default=Path('/usr/bin/guitarix'),
                        help='Guitarix executable used by this isolated engine')
    parser.add_argument('--baseline', action='store_true', help='Measure archived v3 at old noon-to-max positions')
    parser.add_argument('--uncompensated', action='store_true', help='Measure the current heads before their output compensation')
    parser.add_argument('--rms', type=float, default=.08485)
    parser.add_argument('--verify', action='store_true', help='Include points between calibration nodes')
    parser.add_argument('--quick', action='store_true', help='Measure endpoints, noon, and off-grid points only')
    parser.add_argument('--model', action='append', help='Limit to these model IDs; may be repeated')
    args = parser.parse_args()
    if args.port in (7000, 7001) or args.server == 'default' or args.engine_name.startswith('houston_vl'):
        parser.error('Use a separate test JACK server and Guitarix instance, never a live Houston lane')
    if not 0 < args.rms <= .25:
        parser.error('Stimulus RMS must be between 0 and .25')

    client = jack.Client('amp_measurement', servername=args.server, no_start_server=True)
    try:
        output = client.outports.register('stimulus')
        capture_port = client.inports.register('capture')
        rate = client.samplerate
        frequencies = np.array([83, 127, 191, 283, 419, 631, 947, 1423, 2137])
        phases = np.random.default_rng(20261110).uniform(0, 2 * np.pi, len(frequencies))
        seconds = np.arange(rate) / rate
        signal = (np.sin(2 * np.pi * seconds[:, None] * frequencies + phases) / np.sqrt(frequencies)).sum(axis=1)
        signal = (signal * (args.rms / np.sqrt(np.mean(signal ** 2)))).astype(np.float32)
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
            time.sleep(.25)
            initial_xruns = state['xruns']
            chunks = []
            state['chunks'] = chunks
            time.sleep(1.05)
            state['chunks'] = None
            samples = np.concatenate(chunks)[-rate:] if chunks else np.array([])
            if len(samples) != rate or state['xruns'] != initial_xruns or not np.isfinite(samples).all():
                raise RuntimeError('Invalid audio capture; rerun without host contention')
            return {'rms': float(np.sqrt(np.mean(samples.astype(float) ** 2))),
                    'peak': float(np.max(np.abs(samples)))}

        sock = gtx.open_connection(port=args.port)
        try:
            client.activate()
            client.connect(output, f'{args.engine_name}_amp:in_0')
            client.connect(f'{args.engine_name}_amp:out_0', capture_port)
            board = Pedalboard()
            amp = board.ensure_amp_target('amp-calibration')
            board._sock = sock
            board._runtime_enabled = True
            board._amp_controller = None
            # Reset only this isolated test engine, then retain the lane trim.
            for parameter in sock.parameter_ids:
                if parameter.endswith('.on_off'):
                    sock.notify('set', [parameter, 0])
            sock.notify('set', ['amp.out_master', 0])
            sock.notify('set', ['tube.select', 18])
            board._apply_virtual_loop_output_gain(force=True)
            bypass = capture()
            evidence = {'sampleRate': rate, 'stimulusRms': args.rms, 'frequencies': frequencies.tolist(),
                        'phaseSeed': 20261110, 'bypass': bypass, 'models': [],
                        'engineSha256': hashlib.sha256(args.engine_binary.read_bytes()).hexdigest()}
            print('Bypass:', bypass, flush=True)
            scope = patch.object(amp_models, 'catalog', return_value=amp_models.v3_catalog()) if args.baseline else nullcontext()
            trim_scope = patch.object(amp_models, 'output_compensation_db', return_value=0.) if args.uncompensated else nullcontext()
            with scope, trim_scope:
                for model in amp_models.catalog()['models']:
                    if args.model and model['id'] not in args.model:
                        continue
                    board.set_amp_stage(amp.instance_id, 'head', {'modelId': model['id']})
                    defaults = capture()
                    drive = [c['id'] for c in model['controls'] if c['id'] in ('gain', 'volume', 'master')]
                    row = {'id': model['id'], 'defaults': defaults, 'controls': drive, 'samples': []}
                    nodes = model.get('outputCompensation', {}).get('positions', [0, .25, .5, .75, 1])
                    positions = [0, .5, 1] if args.quick else nodes
                    grid = list(itertools.product(positions, repeat=len(drive)))
                    if args.verify:
                        midpoints = [(a+b)/2 for a, b in zip(nodes, nodes[1:])]
                        grid += [tuple([x] * len(drive)) for x in midpoints]
                        if len(drive) == 2:
                            grid += [(x, 1 - x) for x in (.125, .375, .625, .875)]
                    for positions in grid:
                        for control, position in zip(drive, positions):
                            value = .5 + .5 * position if args.baseline else position
                            board.set_parameter(amp.instance_id, amp_models.parameter_name(model['id'], control), value)
                        reading = capture()
                        reading['positions'] = list(positions)
                        reading['relativeDb'] = float(20 * np.log10(reading['rms'] / bypass['rms']))
                        row['samples'].append(reading)
                    evidence['models'].append(row)
                    args.output.parent.mkdir(parents=True, exist_ok=True)
                    args.output.write_text(json.dumps(evidence, indent=2) + '\n')
                    noon = 20 * np.log10(defaults['rms'] / bypass['rms'])
                    print(model['id'], 'noon dB', round(noon, 3), flush=True)
        finally:
            sock.s.close()
    finally:
        client.deactivate()
        client.close()


if __name__ == '__main__':
    main()
