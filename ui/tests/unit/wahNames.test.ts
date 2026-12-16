import { describe, expect, it } from 'vitest';
import { hydrateVirtualLibrary, hydrateVirtualStack, serialiseVirtualStack } from '../../src/lib/presetEditorState';
import { VIRTUAL_PEDALS, pedalFocusTitle } from '../../src/lib/presetPedalCatalog';

describe('wah catalogue names', () => {
  it.each([
    ['Crybaby', 'Tear Child', 'wah2', 'wah-crybaby', 'crybaby.wah'],
    ['Roland Wah', 'Wau', 'wah3', 'wah-roland-wah', 'rolandwah.Wah'],
  ])('restores %s presets and source IDs', (old, name, id, sourceId, sweepParameter) => {
    expect(VIRTUAL_PEDALS.find(p => p.id === id)?.name).toBe(name);
    expect(hydrateVirtualLibrary([{ id: sourceId, name: old }])[0].name).toBe(name);
    const expression = { wah: { pedal: 2, minimum: 0.2, maximum: 0.8 } };
    for (const [identity, expected] of [
      [{ name: old }, name],
      [{ name: old, type: 'virtual' }, name],
      [{ id, name: old }, name],
      [{ id: sourceId }, name],
      [{ metadata: { source_id: sourceId } }, name],
      [{ id: sourceId, name: 'My Sweep' }, 'My Sweep'],
      [{ id, name: 'My Sweep' }, 'My Sweep'],
    ] as const) {
      const raw = { ...identity, parameters: { wah: 0.65 }, instance_id: 'wah-on-board', enabled: false,
        metadata: { ...('metadata' in identity ? identity.metadata : {}), expression_assignments: expression } };
      const [pedal] = hydrateVirtualStack([raw]);
      const [restored] = hydrateVirtualStack(serialiseVirtualStack([pedal]));
      for (const model of [pedal, restored]) {
        expect(model.name).toBe(expected);
        expect(pedalFocusTitle(model)).toBe(expected);
        expect(model.type).toBe('wah');
        expect(model.instanceId).toBe('wah-on-board');
        expect(model.enabled).toBe(false);
        expect(model.parameterDefs?.find(def => def.key === 'wah')?.gtx_name).toBe(sweepParameter);
        expect(model.parameters?.wah).toBe(0.65);
        expect(model.metadata?.expression_assignments).toEqual(expression);
      }
    }
  });

  it('preserves a NAM capture named Crybaby', () => {
    const [pedal] = hydrateVirtualStack([{ id: 'neural-nam', name: 'Crybaby' }]);
    expect(pedal.name).toBe('Crybaby');
    expect(pedal.type).toBe('neural');
  });
});
