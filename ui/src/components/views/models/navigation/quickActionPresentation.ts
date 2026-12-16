/** Positional accents anchored at the right edge: the final action is always blue. */
export const NAVBAR_ACTION_COLORS = ['#E63946', '#EAB308', '#00C46E', '#3B82F6'] as const;

export function navbarActionColor(index: number, count: number) {
  return NAVBAR_ACTION_COLORS[Math.max(0, 4 - count + index) % 4];
}

export function navbarActionStyle(color: string, active = false) {
  return {
    backgroundColor: active ? color : 'transparent',
    color: active ? 'var(--app-surface)' : color,
    border: 'none',
    boxShadow: 'none',
  };
}

export const UTILITY_QUICK_ACTION_COLORS = {
  midi: NAVBAR_ACTION_COLORS[1],
  recorder: NAVBAR_ACTION_COLORS[1],
  mixer: NAVBAR_ACTION_COLORS[3],
  tuner: NAVBAR_ACTION_COLORS[2],
} as const;
