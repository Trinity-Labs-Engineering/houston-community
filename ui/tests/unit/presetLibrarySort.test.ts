import { describe, expect, it } from 'vitest';
import {
  PRESET_LIBRARY_SORT_OPTIONS,
  comparePresetLibraryEntries,
  defaultPresetLibrarySortDirection,
  presetLibrarySortDirectionLabel,
} from '../../src/components/views/models/library/presetLibrarySort';

const presets = [
  { name: 'Beta', tag: 'Clean', pedals: 2, createdAt: '2026-01-01T00:00:00Z' },
  { name: 'Alpha', tag: 'Drive', pedals: 5, createdAt: '2026-02-01T00:00:00Z' },
];

describe('preset library sorting', () => {
  it('uses useful defaults and human-readable direction labels', () => {
    expect(defaultPresetLibrarySortDirection('createdAt')).toBe('desc');
    expect(defaultPresetLibrarySortDirection('name')).toBe('asc');
    expect(presetLibrarySortDirectionLabel('tag', 'asc')).toBe('A-Z');
    expect(PRESET_LIBRARY_SORT_OPTIONS.map((option) => option.value)).toEqual(['createdAt', 'name', 'tag']);
  });

  it('sorts preset entries by every picker chip', () => {
    expect([...presets].sort((a, b) => comparePresetLibraryEntries(a, b, 'name', 'asc'))[0].name).toBe('Alpha');
    expect([...presets].sort((a, b) => comparePresetLibraryEntries(a, b, 'tag', 'asc'))[0].tag).toBe('Clean');
    expect([...presets].sort((a, b) => comparePresetLibraryEntries(a, b, 'createdAt', 'desc'))[0].name).toBe('Alpha');
  });
});
