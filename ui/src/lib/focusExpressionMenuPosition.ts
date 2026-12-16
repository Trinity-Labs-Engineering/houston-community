export interface ExpressionMenuPosition { x: number; y: number }
export interface ExpressionMenuSize { width: number; height: number }
export interface ExpressionMenuViewport extends ExpressionMenuPosition, ExpressionMenuSize {}

export const FOCUS_EXPRESSION_MENU_POSITION_KEY = 'houston.focus-expression-menu.position.v1';
let sessionPosition: ExpressionMenuPosition | null = null;
let unsavedSessionPosition = false;

function validPosition(value: unknown): value is ExpressionMenuPosition {
  if (!value || typeof value !== 'object') return false;
  const point = value as ExpressionMenuPosition;
  return typeof point.x === 'number' && Number.isFinite(point.x)
    && typeof point.y === 'number' && Number.isFinite(point.y);
}

export function loadExpressionMenuPosition(): ExpressionMenuPosition | null {
  if (unsavedSessionPosition) return sessionPosition;
  let stored: string | null;
  try {
    stored = window.localStorage.getItem(FOCUS_EXPRESSION_MENU_POSITION_KEY);
  } catch {
    // Keep navigation usable when storage is unavailable in this browser.
    return sessionPosition;
  }
  try {
    const value: unknown = stored === null ? null : JSON.parse(stored);
    sessionPosition = validPosition(value) ? { x: value.x, y: value.y } : null;
  } catch {
    sessionPosition = null;
  }
  return sessionPosition;
}

export function saveExpressionMenuPosition(position: ExpressionMenuPosition): void {
  if (!validPosition(position)) return;
  sessionPosition = { x: position.x, y: position.y };
  try {
    window.localStorage.setItem(FOCUS_EXPRESSION_MENU_POSITION_KEY, JSON.stringify(sessionPosition));
    unsavedSessionPosition = false;
  } catch {
    // Reads can still succeed with stale data when writes fail (for example,
    // a quota limit). Keep the latest deliberate position for this session.
    unsavedSessionPosition = true;
  }
}

export function expressionMenuViewport(): ExpressionMenuViewport {
  if (typeof window === 'undefined') return { x: 0, y: 0, width: 1560, height: 720 };
  const visual = window.visualViewport;
  const x = visual?.offsetLeft ?? 0;
  const y = visual?.offsetTop ?? 0;
  const keyboardHeight = Number.parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--osk-safe-area')) || 0;
  const bottom = Math.min(y + (visual?.height ?? window.innerHeight), window.innerHeight - Math.max(0, keyboardHeight));
  return { x, y, width: Math.max(1, Math.min(visual?.width ?? window.innerWidth, window.innerWidth - x)),
    height: Math.max(1, bottom - y) };
}

export function clampExpressionMenuPosition(position: ExpressionMenuPosition, size: ExpressionMenuSize, viewport: ExpressionMenuViewport): ExpressionMenuPosition {
  return {
    x: Math.max(viewport.x, Math.min(viewport.x + viewport.width - size.width, position.x)),
    y: Math.max(viewport.y, Math.min(viewport.y + viewport.height - size.height, position.y)),
  };
}
