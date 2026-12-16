export type PedalDrawerGestureIntent = 'pending' | 'scroll' | 'drag' | 'cancel';

export const PEDAL_DRAWER_GESTURE_THRESHOLD_PX = 6;
export const PEDAL_DRAWER_HORIZONTAL_COMMIT_THRESHOLD_PX = 12;
export const PEDAL_DRAWER_DIAGONAL_DRAG_RATIO = 0.35;

/**
 * Resolve a drawer-card gesture without stealing horizontal scrolling.
 * Horizontal intent belongs to the drawer viewport, while an upward gesture
 * promotes the card into drag-and-drop. Downward movement is left inert; the
 * drawer handle remains the dedicated control for closing the drawer.
 */
export function pedalDrawerGestureIntent(
  startX: number,
  startY: number,
  clientX: number,
  clientY: number,
): PedalDrawerGestureIntent {
  const deltaX = clientX - startX;
  const deltaY = clientY - startY;
  const horizontalDistance = Math.abs(deltaX);
  const verticalDistance = Math.abs(deltaY);
  const clearsDiagonalDragAngle = verticalDistance >= (
    horizontalDistance * PEDAL_DRAWER_DIAGONAL_DRAG_RATIO
  );

  if (Math.max(horizontalDistance, verticalDistance) < PEDAL_DRAWER_GESTURE_THRESHOLD_PX) {
    return 'pending';
  }

  // The board spans well beyond the pedal's x-position, so a useful drag can
  // travel substantially sideways while it moves upward. Keep the first small,
  // ambiguous diagonal pending, then promote a clear upward component rather
  // than requiring the gesture to be vertically dominant.
  if (
    deltaY < 0
    && verticalDistance >= PEDAL_DRAWER_GESTURE_THRESHOLD_PX
    && clearsDiagonalDragAngle
  ) {
    return 'drag';
  }
  if (horizontalDistance >= PEDAL_DRAWER_HORIZONTAL_COMMIT_THRESHOLD_PX) {
    return 'scroll';
  }
  if (
    deltaY > 0
    && verticalDistance >= PEDAL_DRAWER_GESTURE_THRESHOLD_PX
    && clearsDiagonalDragAngle
  ) {
    return 'cancel';
  }
  return 'pending';
}
