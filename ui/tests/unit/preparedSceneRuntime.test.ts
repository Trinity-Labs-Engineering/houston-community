import { describe, expect, it } from 'vitest';

import {
  preparedJamSceneOwnerId,
  preparedJamSceneRevision,
} from '../../src/lib/preparedSceneRuntime';

describe('prepared Jam scene identity', () => {
  const currentLayout = JSON.stringify({
    presetPaths: ['/presets/clean.json', null, '/presets/lead.json', null, null],
    deletedSlots: [2, 4, 5],
  });

  it('gives an unsaved Current Jam layout a stable backend owner', () => {
    const first = preparedJamSceneOwnerId(null, currentLayout);
    const second = preparedJamSceneOwnerId(undefined, currentLayout);

    expect(first).toMatch(/^current-jam-layout:[0-9a-f]{8}$/);
    expect(second).toBe(first);
  });

  it('keeps saved song identity authoritative', () => {
    expect(preparedJamSceneOwnerId(' song-42 ', currentLayout)).toBe('song-42');
  });

  it('separates different unsaved layouts and same-path edit epochs', () => {
    const changedLayout = JSON.stringify({
      presetPaths: ['/presets/clean.json', '/presets/crunch.json', '/presets/lead.json', null, null],
      deletedSlots: [4, 5],
    });
    const owner = preparedJamSceneOwnerId(null, currentLayout);
    const changedOwner = preparedJamSceneOwnerId(null, changedLayout);

    expect(changedOwner).not.toBe(owner);
    expect(preparedJamSceneRevision(owner, currentLayout, 0)).toMatch(/^0-[0-9a-f]{8}$/);
    expect(preparedJamSceneRevision(owner, currentLayout, 1)).not.toBe(
      preparedJamSceneRevision(owner, currentLayout, 0),
    );
  });
});
