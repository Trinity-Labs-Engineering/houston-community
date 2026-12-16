import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hydrateVirtualStack, serialiseVirtualStack } from '../../src/lib/presetEditorState';
import { VIRTUAL_PEDALS } from '../../src/lib/presetPedalCatalog';
import { buildDefaultAmpInstance } from '../../src/components/views/VirtualLoopEditor';
import { withAmpStageUpdate } from '../../src/components/views/models/virtual-stack/ampStageConfig';
import { AmpStackTestHarness, ampStackCallbacks } from './ampStackTestHarness';
import { installRafController } from './rafController';

function savedStack(name = 'PLUMES_02_M1_Mid_Crunch', id = 'neural-nam') {
  const template = VIRTUAL_PEDALS.find(pedal => pedal.name === 'NAM')!;
  return serialiseVirtualStack([
    {
      ...template,
      id,
      name,
      instanceId: 'nam-pedal',
      parameters: { input: -12, output: 6 },
      metadata: { source_id: id, nam_path: '/models/plumes.nam' },
    },
    withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'nam', {
      enabled: true, fileA: '/models/amp.nam',
    }),
  ]);
}

describe('saved NAM pedal controls beside a NAM amp', () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(['PLUMES_02_M1_Mid_Crunch', 'Big Muff Pi'].flatMap(name => (
    ['neural-nam', 'neural2'].map(id => ({ name, id }))
  )))('restores $name by $id through repeated runtime round trips', ({ name, id }) => {
    let saved = savedStack(name, id);
    expect(saved[0].metadata).not.toHaveProperty('source_id');
    for (let roundTrip = 0; roundTrip < 3; roundTrip += 1) {
      const stack = hydrateVirtualStack(saved);
      const pedal = stack.find(pedal => pedal.instanceId === 'nam-pedal')!;
      expect(pedal.name).toBe(name);
      expect(pedal.parameters).toEqual({ input: -12, output: 6, tone_bass: 0, tone_middle: 0, tone_treble: 0 });
      expect(pedal.parameterDefs).toEqual(expect.arrayContaining([
        expect.objectContaining({ key: 'input', gtx_name: 'nam.input', min: -40, max: 20 }),
        expect.objectContaining({ key: 'output', gtx_name: 'nam.output', min: -40, max: 20 }),
      ]));
      saved = serialiseVirtualStack(stack);
    }
  });

  it.each(['loop1', 'loop2'] as const)('previews and commits the full pedal gain range on %s without changing the amp', (loop) => {
    const stack = hydrateVirtualStack(savedStack());
    const callbacks = ampStackCallbacks();
    const raf = installRafController();
    render(<AmpStackTestHarness callbacks={callbacks} runtimeEnabled={false}
      initialLoop={loop} initialControlTarget={{ kind: 'pedal', instanceId: 'nam-pedal' }}
      {...(loop === 'loop1' ? { initial: stack } : { second: stack })} />);

    for (const key of ['input', 'output']) {
      const knob = screen.getByRole('slider', { name: new RegExp(`^${key}$`, 'i') });
      expect(knob.getAttribute('aria-valuemin')).toBe('-40');
      expect(knob.getAttribute('aria-valuemax')).toBe('20');
      const pointer = { pointerId: 91, pointerType: 'touch', isPrimary: true, button: 0, clientY: 250 };
      fireEvent.pointerDown(knob, pointer);
      fireEvent.pointerMove(knob, { ...pointer, clientY: 210 });
      raf.flush();
      const value = Number(knob.getAttribute('aria-valuenow'));
      expect(callbacks.preview).toHaveBeenLastCalledWith('nam-pedal', key, value, expect.any(String), expect.any(Number));
      fireEvent.pointerUp(knob, { ...pointer, clientY: 210 });
      expect(callbacks.parameter).toHaveBeenLastCalledWith('nam-pedal', key, value);
      fireEvent.keyDown(knob, { key: 'Home' });
      expect(callbacks.parameter).toHaveBeenLastCalledWith('nam-pedal', key, -40);
      fireEvent.keyDown(knob, { key: 'End' });
      expect(callbacks.parameter).toHaveBeenLastCalledWith('nam-pedal', key, 20);
    }
    expect(callbacks.parameter.mock.calls.every(([id]) => id === 'nam-pedal')).toBe(true);
    expect(callbacks.stage).not.toHaveBeenCalled();
  });
});
