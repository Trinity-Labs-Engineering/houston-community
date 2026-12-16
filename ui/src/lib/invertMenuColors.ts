/** Shared screen and LED defaults for the five invert-menu actions. */
export const INVERT_MENU_COLORS = {
  'Previous Song': '#E63946',
  'Next Song': '#3B82F6',
  'Toggle Tuner': '#00C46E',
  'Toggle Recorder': '#EAB308',
  'Exit': '#121212',
} as const;

export const DEFAULT_INVERT_MENU_COLORS = Object.values(INVERT_MENU_COLORS);
