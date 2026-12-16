export type JamSlotTapIntent = 'activate-preset' | 'open-shift-menu' | 'run-shift-action';

export function jamSlotTapIntent(
  activeSlotId: number | null,
  tappedSlotId: number,
  shiftMenuActive: boolean,
): JamSlotTapIntent {
  if (shiftMenuActive) {
    return 'run-shift-action';
  }
  if (activeSlotId === tappedSlotId) {
    return 'open-shift-menu';
  }
  return 'activate-preset';
}
