const VIRTUAL_PEDAL_CATEGORY_LABELS: Record<string, string> = {
  all: 'All',
  amp: 'Amplifier',
  boost: 'Boost',
  comp: 'Compression',
  compression: 'Compression',
  compressor: 'Compression',
  delay: 'Delay',
  dist: 'Distortion',
  distortion: 'Distortion',
  drive: 'Drive',
  overdrive: 'Overdrive',
  eq: 'EQ',
  fuzz: 'Fuzz',
  gate: 'Gate',
  ir: 'IR',
  mod: 'Modulation',
  modulation: 'Modulation',
  pitch: 'Pitch',
  chorus: 'Chorus',
  nam: 'NAM',
  neural: 'Neural',
  reverb: 'Reverb',
  wah: 'Wah',
  virtual: 'Virtual',
};

/** Drawer organisation only; leave each pedal's runtime type untouched. */
export function virtualPedalCategoryId(pedal: { name: string; type: string }): string {
  if (pedal.name.toLowerCase().replace(/[\s_-]+/g, '') === 'noisegate') return 'gate';
  return String(pedal.type || '').trim().toLowerCase() || 'virtual';
}

export function virtualPedalCategoryLabel(category: string): string {
  const normalised = String(category || '').trim().toLowerCase();
  if (Object.hasOwn(VIRTUAL_PEDAL_CATEGORY_LABELS, normalised)) {
    return VIRTUAL_PEDAL_CATEGORY_LABELS[normalised];
  }
  return normalised
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ') || 'Other';
}

export function isShippableVirtualPedalCategory(category: string): boolean {
  return String(category || '').trim().toLowerCase() !== 'rig';
}

const HIDDEN_DRAWER_EFFECTS = new Set([
  'multinam',
  'multirtnam',
  'srtnam',
  'rtnam',
  'monojconv',
  'bufferbooster',
  'ds1',
  'overdrive',
  'muff',
  'buzz',
  'hornet',
  'scream',
]);

// The local catalogue uses explicit IDs and the device catalogue uses slugs.
const HIDDEN_DRAWER_IDS = new Set([
  'mod-ltvir-dual', // Only My Captures can create a pair on a capable loop.
  'virtual_capo', 'mod-virtual-capo',
  'audition_percolator_alternate', 'fuzz-harmonic-percolator-alternate',
  ...[1, 2, 3, 4].flatMap(n => [`audition_muff_${n}`, `fuzz-muff-laboratory-${n}-stage${n === 1 ? '' : 's'}`]),
]);

export function isVirtualPedalDrawerVisible(pedal: { name: string; id?: string }): boolean {
  if (pedal.id && HIDDEN_DRAWER_IDS.has(pedal.id)) return false;
  return !HIDDEN_DRAWER_EFFECTS.has(pedal.name.toLowerCase().replace(/[\s_-]+/g, ''));
}
