export type FootswitchLedColor = 'red' | 'green' | 'orange' | 'blue' | 'purple' | 'cyan';
export type FootswitchKeyId = '1' | '2' | '3' | '4' | '5' | 'q' | 'w' | 'e' | 'r' | 't';

export interface FootswitchSwitchConfig {
  assignment: string;
  invertAssignment: string;
  holdAssignment: string;
  ledColor: FootswitchLedColor;
}

export interface FootswitchConfig {
  holdDurationSeconds: number;
  inverted: boolean;
  switches: FootswitchSwitchConfig[];
}

export const FOOTSWITCH_ASSIGNMENT_OPTIONS = [
  'Select Preset 1',
  'Select Preset 2',
  'Select Preset 3',
  'Select Preset 4',
  'Select Preset 5',
  'Previous Song',
  'Next Song',
  'Toggle Recorder',
  'Toggle Global Mute',
  'Toggle Tuner',
  'Exit',
  'No Action',
  'Looper Control',
  'Tap Tempo',
  'Tuner',
  'Path A/B Toggle',
] as const;

export function footswitchAssignmentPaletteIndex(assignment: string): number {
  const index = FOOTSWITCH_ASSIGNMENT_OPTIONS.findIndex((option) => option === assignment);
  return index >= 0 ? index : 0;
}

export const FOOTSWITCH_LED_OPTIONS: Array<{ id: FootswitchLedColor; label: string; swatchClass: string }> = [
  { id: 'red', label: 'Red', swatchClass: 'bg-red-500' },
  { id: 'green', label: 'Green', swatchClass: 'bg-green-500' },
  { id: 'orange', label: 'Orange', swatchClass: 'bg-orange-500' },
  { id: 'blue', label: 'Blue', swatchClass: 'bg-blue-500' },
  { id: 'purple', label: 'Purple', swatchClass: 'bg-purple-500' },
  { id: 'cyan', label: 'Cyan', swatchClass: 'bg-cyan-500' },
];

export const FOOTSWITCH_STORAGE_KEY = 'houston.footswitch.config.v1';
export const FOOTSWITCH_NUMBER_KEYS = ['1', '2', '3', '4', '5'] as const;
export const FOOTSWITCH_HOLD_KEYS = ['q', 'w', 'e', 'r', 't'] as const;

export const DEFAULT_INVERT_ASSIGNMENTS = [
  'Previous Song',
  'Next Song',
  'Toggle Tuner',
  'Toggle Recorder',
  'Exit',
] as const;

export const INVERT_MENU_EXIT_FOOTSWITCH_INDEX = 4;
export const INVERT_MENU_EXIT_ASSIGNMENT = 'Exit';

const DEFAULT_HOLD_ASSIGNMENTS = DEFAULT_INVERT_ASSIGNMENTS;

const LEGACY_ASSIGNMENT_ALIASES: Record<string, string> = {
  'Preset 1': 'Select Preset 1',
  'Preset 2': 'Select Preset 2',
  'Preset 3': 'Select Preset 3',
  'Preset 4': 'Select Preset 4',
  'Preset 5': 'Select Preset 5',
  Tuner: 'Toggle Tuner',
};

function normaliseAssignment(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    return fallback;
  }
  const trimmed = value.trim();
  return LEGACY_ASSIGNMENT_ALIASES[trimmed] ?? trimmed;
}

export function defaultFootswitchConfig(): FootswitchConfig {
  return {
    holdDurationSeconds: 1,
    inverted: false,
    switches: [
      { assignment: 'Select Preset 1', invertAssignment: DEFAULT_INVERT_ASSIGNMENTS[0], holdAssignment: DEFAULT_HOLD_ASSIGNMENTS[0], ledColor: 'red' },
      { assignment: 'Select Preset 2', invertAssignment: DEFAULT_INVERT_ASSIGNMENTS[1], holdAssignment: DEFAULT_HOLD_ASSIGNMENTS[1], ledColor: 'green' },
      { assignment: 'Select Preset 3', invertAssignment: DEFAULT_INVERT_ASSIGNMENTS[2], holdAssignment: DEFAULT_HOLD_ASSIGNMENTS[2], ledColor: 'orange' },
      { assignment: 'Select Preset 4', invertAssignment: DEFAULT_INVERT_ASSIGNMENTS[3], holdAssignment: DEFAULT_HOLD_ASSIGNMENTS[3], ledColor: 'blue' },
      { assignment: 'Select Preset 5', invertAssignment: DEFAULT_INVERT_ASSIGNMENTS[4], holdAssignment: DEFAULT_HOLD_ASSIGNMENTS[4], ledColor: 'purple' },
    ],
  };
}

export function footswitchLedColorHex(color: FootswitchLedColor): string {
  switch (color) {
    case 'red':
      return '#ef4444';
    case 'green':
      return '#22c55e';
    case 'orange':
      return '#f97316';
    case 'blue':
      return '#3b82f6';
    case 'purple':
      return '#a855f7';
    case 'cyan':
      return '#06b6d4';
    default:
      return '#f97316';
  }
}

function sanitiseSwitchConfig(raw: unknown, fallback: FootswitchSwitchConfig, index: number): FootswitchSwitchConfig {
  if (!raw || typeof raw !== 'object') {
    return fallback;
  }

  const source = raw as Partial<FootswitchSwitchConfig>;
  const assignment = normaliseAssignment(source.assignment, fallback.assignment);
  const invertAssignment = index === INVERT_MENU_EXIT_FOOTSWITCH_INDEX
    ? INVERT_MENU_EXIT_ASSIGNMENT
    : normaliseAssignment(source.invertAssignment, fallback.invertAssignment);
  const holdAssignment = invertAssignment;
  const ledColor = FOOTSWITCH_LED_OPTIONS.some((option) => option.id === source.ledColor)
    ? (source.ledColor as FootswitchLedColor)
    : fallback.ledColor;

  return {
    assignment,
    invertAssignment,
    holdAssignment,
    ledColor,
  };
}

export function sanitiseFootswitchConfig(raw: unknown): FootswitchConfig {
  const fallback = defaultFootswitchConfig();
  if (!raw || typeof raw !== 'object') {
    return fallback;
  }

  const source = raw as Partial<FootswitchConfig>;
  const holdDurationSeconds = 1;
  const inverted = typeof source.inverted === 'boolean' ? source.inverted : fallback.inverted;
  const switches = Array.from({ length: 5 }, (_, index) => {
    const sourceSwitch = Array.isArray(source.switches) ? source.switches[index] : undefined;
    return sanitiseSwitchConfig(sourceSwitch, fallback.switches[index], index);
  });

  return {
    holdDurationSeconds,
    inverted,
    switches,
  };
}

export function loadFootswitchConfig(): FootswitchConfig {
  if (typeof window === 'undefined') {
    return defaultFootswitchConfig();
  }

  try {
    const raw = window.localStorage.getItem(FOOTSWITCH_STORAGE_KEY);
    if (!raw) {
      return defaultFootswitchConfig();
    }
    return sanitiseFootswitchConfig(JSON.parse(raw));
  } catch {
    return defaultFootswitchConfig();
  }
}

export function saveFootswitchConfig(config: FootswitchConfig): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(FOOTSWITCH_STORAGE_KEY, JSON.stringify(sanitiseFootswitchConfig(config)));
  } catch {
    // Ignore write failures (private mode, quota, etc).
  }
}
