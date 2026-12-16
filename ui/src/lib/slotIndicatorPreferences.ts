export type SlotIndicatorMode = 'none' | 'current' | 'all';

export const SLOT_INDICATOR_MODE_STORAGE_KEY = 'houston.slot-indicator-mode.v1';
export const DEFAULT_SLOT_INDICATOR_MODE: SlotIndicatorMode = 'none';

export function sanitiseSlotIndicatorMode(value: unknown): SlotIndicatorMode {
  return value === 'current' || value === 'all' ? value : DEFAULT_SLOT_INDICATOR_MODE;
}

export function loadSlotIndicatorMode(): SlotIndicatorMode {
  if (typeof window === 'undefined') {
    return DEFAULT_SLOT_INDICATOR_MODE;
  }
  try {
    const storage = window.localStorage;
    return storage
      ? sanitiseSlotIndicatorMode(storage.getItem(SLOT_INDICATOR_MODE_STORAGE_KEY))
      : DEFAULT_SLOT_INDICATOR_MODE;
  } catch {
    return DEFAULT_SLOT_INDICATOR_MODE;
  }
}

export function saveSlotIndicatorMode(mode: SlotIndicatorMode): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage?.setItem(SLOT_INDICATOR_MODE_STORAGE_KEY, sanitiseSlotIndicatorMode(mode));
  } catch {
    // Settings remain usable when browser storage is unavailable.
  }
}

export function shouldShowSlotIndicators(
  mode: SlotIndicatorMode,
  slotId: number,
  activeSlotId: number | null,
): boolean {
  return mode === 'all' || (mode === 'current' && activeSlotId === slotId);
}
