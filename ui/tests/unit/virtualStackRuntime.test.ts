import { describe, expect, it, vi } from 'vitest';

import {
  loadVirtualStackPool,
  virtualStackPoolFromPresetPayloads,
  virtualStacksFromPresetPayload,
} from '../../src/lib/virtualStackRuntime';

describe('virtual stack runtime grouping', () => {
  it('keeps schema-2 and legacy VL payloads preset-scoped while building a runtime pool', () => {
    const first = {
      virtual_stack: [{ id: 'drive' }],
      virtual_stack_fixed: [{ id: 'amp' }],
      virtual_stacks: { secondary: [{ id: 'delay' }] },
    };
    const second = {
      virtual_stack: [{ id: 'chorus' }],
      metadata: { ui_state: { virtual_loop_2_stack: [{ id: 'reverb' }] } },
    };

    expect(virtualStacksFromPresetPayload(first)).toEqual({
      primary: [{ id: 'drive' }, { id: 'amp' }],
      secondary: [{ id: 'delay' }],
    });
    expect(virtualStackPoolFromPresetPayloads([first, second])).toEqual({
      primary: [
        [{ id: 'drive' }, { id: 'amp' }],
        [{ id: 'chorus' }],
      ],
      secondary: [
        [{ id: 'delay' }],
        [{ id: 'reverb' }],
      ],
    });
  });

  it('reports every loaded payload so Jam Mode can reuse it on later switches', async () => {
    const known = { virtual_stack: [{ id: 'known-drive' }] };
    const loaded = { virtual_stack: [{ id: 'loaded-delay' }] };
    const loadPreset = vi.fn(async () => ({ ok: true, preset: loaded }));
    const onPresetLoaded = vi.fn();

    const pool = await loadVirtualStackPool(
      { loadPreset } as unknown as Parameters<typeof loadVirtualStackPool>[0],
      ['/presets/known.json', '/presets/loaded.json'],
      { path: '/presets/known.json', payload: known },
      onPresetLoaded,
    );

    expect(loadPreset).toHaveBeenCalledOnce();
    expect(loadPreset).toHaveBeenCalledWith('/presets/loaded.json');
    expect(onPresetLoaded).toHaveBeenCalledTimes(2);
    expect(onPresetLoaded).toHaveBeenNthCalledWith(1, '/presets/known.json', known);
    expect(onPresetLoaded).toHaveBeenNthCalledWith(2, '/presets/loaded.json', loaded);
    expect(pool.primary).toEqual([
      [{ id: 'known-drive' }],
      [{ id: 'loaded-delay' }],
    ]);
  });
});
