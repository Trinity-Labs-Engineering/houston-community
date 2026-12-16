import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SLOT_INDICATOR_MODE,
  SLOT_INDICATOR_MODE_STORAGE_KEY,
  loadSlotIndicatorMode,
  sanitiseSlotIndicatorMode,
  saveSlotIndicatorMode,
  shouldShowSlotIndicators,
} from '../../src/lib/slotIndicatorPreferences';

describe('slot indicator preferences', () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    storage.clear();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: vi.fn((key: string) => storage.get(key) ?? null),
        setItem: vi.fn((key: string, value: string) => storage.set(key, value)),
      },
    });
  });

  it('defaults to hiding indicators and sanitises unknown values', () => {
    expect(DEFAULT_SLOT_INDICATOR_MODE).toBe('none');
    expect(sanitiseSlotIndicatorMode(undefined)).toBe('none');
    expect(sanitiseSlotIndicatorMode('current')).toBe('current');
    expect(sanitiseSlotIndicatorMode('all')).toBe('all');
    expect(sanitiseSlotIndicatorMode('unexpected')).toBe('none');
  });

  it('persists and restores the selected mode', () => {
    saveSlotIndicatorMode('current');
    expect(window.localStorage.getItem(SLOT_INDICATOR_MODE_STORAGE_KEY)).toBe('current');
    expect(loadSlotIndicatorMode()).toBe('current');
  });

  it('shows the correct slots for each mode', () => {
    expect(shouldShowSlotIndicators('none', 2, 2)).toBe(false);
    expect(shouldShowSlotIndicators('current', 2, 2)).toBe(true);
    expect(shouldShowSlotIndicators('current', 1, 2)).toBe(false);
    expect(shouldShowSlotIndicators('current', 2, null)).toBe(false);
    expect(shouldShowSlotIndicators('all', 1, null)).toBe(true);
  });
});
