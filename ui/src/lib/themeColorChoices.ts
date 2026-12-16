export interface ThemeColorChoice {
  id: string;
  label: string;
  value: string;
}

export const FLAME_THEME_COLOR = '#F15025';

export const VIRTUAL_LOOP_COLORS = { 1: FLAME_THEME_COLOR, 2: '#B789F4' } as const;

export const THEME_COLOR_CHOICES: ThemeColorChoice[] = [
  { id: 'black', label: 'Black', value: '#000000' },
  { id: 'carbon', label: 'Carbon', value: '#1F1F1F' },
  { id: 'stone', label: 'Stone', value: '#4C4743' },
  { id: 'platinum', label: 'Platinum', value: '#ECECEC' },
  { id: 'crimson', label: 'Crimson', value: '#E63946' }, // red — warm, not clashing with flame
  { id: 'flame', label: 'Flame', value: FLAME_THEME_COLOR }, // orange
  { id: 'emerald', label: 'Emerald', value: '#00C46E' }, // green
  { id: 'sky', label: 'Sky', value: '#0EA5E9' },
  { id: 'blue', label: 'Blue', value: '#826AED' }, // purple/violet
];

const PRESET_GRADIENT_COLOR_IDS = ['crimson', 'flame', 'emerald', 'sky', 'blue'] as const;

export const PRESET_GRADIENT_BASE_CHOICES: ThemeColorChoice[] = PRESET_GRADIENT_COLOR_IDS
  .map((id) => THEME_COLOR_CHOICES.find((choice) => choice.id === id))
  .filter((choice): choice is ThemeColorChoice => Boolean(choice));

export const PRESET_GRADIENT_CLASS_OPTIONS = [
  'from-[#E63946] to-[#E63946]',
  'from-[#E63946] to-[#F15025]',
  'from-[#E63946] to-[#00C46E]',
  'from-[#E63946] to-[#0EA5E9]',
  'from-[#E63946] to-[#826AED]',
  'from-[#F15025] to-[#E63946]',
  'from-[#F15025] to-[#F15025]',
  'from-[#F15025] to-[#00C46E]',
  'from-[#F15025] to-[#0EA5E9]',
  'from-[#F15025] to-[#826AED]',
  'from-[#00C46E] to-[#E63946]',
  'from-[#00C46E] to-[#F15025]',
  'from-[#00C46E] to-[#00C46E]',
  'from-[#00C46E] to-[#0EA5E9]',
  'from-[#00C46E] to-[#826AED]',
  'from-[#0EA5E9] to-[#E63946]',
  'from-[#0EA5E9] to-[#F15025]',
  'from-[#0EA5E9] to-[#00C46E]',
  'from-[#0EA5E9] to-[#0EA5E9]',
  'from-[#0EA5E9] to-[#826AED]',
  'from-[#826AED] to-[#E63946]',
  'from-[#826AED] to-[#F15025]',
  'from-[#826AED] to-[#00C46E]',
  'from-[#826AED] to-[#0EA5E9]',
  'from-[#826AED] to-[#826AED]',
] as const;

const PRESET_GRADIENT_CLASS_SET = new Set<string>(PRESET_GRADIENT_CLASS_OPTIONS);
const PRESET_GRADIENT_PARSE_PATTERN = /from-\[(#[0-9A-Fa-f]{6})\]\s+to-\[(#[0-9A-Fa-f]{6})\]/;

function resolvePresetGradientHex(value: string | null | undefined): string {
  if (!value) {
    return PRESET_GRADIENT_BASE_CHOICES[0]?.value ?? '#E63946';
  }
  const match = PRESET_GRADIENT_BASE_CHOICES.find((choice) => choice.value.toLowerCase() === value.toLowerCase());
  return match?.value ?? (PRESET_GRADIENT_BASE_CHOICES[0]?.value ?? '#E63946');
}

export function buildPresetGradientClass(primaryHex: string, secondaryHex: string): string {
  const primary = resolvePresetGradientHex(primaryHex);
  const secondary = resolvePresetGradientHex(secondaryHex);
  const built = `from-[${primary}] to-[${secondary}]`;
  if (PRESET_GRADIENT_CLASS_SET.has(built)) {
    return built;
  }
  return PRESET_GRADIENT_CLASS_OPTIONS[0];
}

export function parsePresetGradientClass(value: string): { primaryHex: string; secondaryHex: string } | null {
  const match = value.match(PRESET_GRADIENT_PARSE_PATTERN);
  if (!match) {
    return null;
  }

  const primaryHex = resolvePresetGradientHex(match[1]);
  const secondaryHex = resolvePresetGradientHex(match[2]);
  const normalised = buildPresetGradientClass(primaryHex, secondaryHex);
  if (!PRESET_GRADIENT_CLASS_SET.has(normalised)) {
    return null;
  }
  return { primaryHex, secondaryHex };
}
