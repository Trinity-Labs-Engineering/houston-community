import ampLibrary from '@pytarix/pedals/lib/Amp.json';
import boostLibrary from '@pytarix/pedals/lib/Boost.json';
import compressionLibrary from '@pytarix/pedals/lib/Compression.json';
import delayLibrary from '@pytarix/pedals/lib/Delay.json';
import distortionLibrary from '@pytarix/pedals/lib/Distortion.json';
import driveLibrary from '@pytarix/pedals/lib/Drive.json';
import eqLibrary from '@pytarix/pedals/lib/EQ.json';
import fuzzLibrary from '@pytarix/pedals/lib/Fuzz.json';
import modulationLibrary from '@pytarix/pedals/lib/Modulation.json';
import neuralLibrary from '@pytarix/pedals/lib/Neural.json';
import reverbLibrary from '@pytarix/pedals/lib/Reverb.json';
import wahLibrary from '@pytarix/pedals/lib/Wah.json';
import type { Pedal, PedalParameterDefinition } from '../components/views/models/virtual-stack/types';
import {
  AMP_UTILITY_PEDAL_ID,
  AMP_UTILITY_PEDAL_LEGACY_IDS,
  AMP_UTILITY_PEDAL_LEGACY_NAMES,
  buildAmpUtilityMetadata,
  isAmpUtilityPedal,
} from './ampUtilityPedal';
import { paletteColor, virtualPedalCategoryIndex } from './colorPalettes';
import { isShippableVirtualPedalCategory } from './virtualPedalCategories';

type RawPotDefinition = {
  key?: string;
  display_name?: string;
  label?: string;
  gtx_name?: string;
  pot_type?: string;
  step?: number;
  min?: number;
  max?: number;
  min_val?: number;
  max_val?: number;
  default_val?: number;
  default_value?: number;
  hidden?: boolean;
};

type RawPedalDefinition = {
  id?: string;
  name?: string;
  pots?: RawPotDefinition[];
};

const SHAPE_OVERRIDES: Record<string, Pedal['shape']> = {
  'fuzzface': 'circle',
  'fuzzface-fm': 'circle',
  'fuzzface-rm': 'circle',
};

const SAMPLE_LOOP_PEDALS: Pedal[] = [
  {
    id: '1',
    name: 'Tube Screamer',
    type: 'overdrive',
    color: paletteColor('realPedal', 0),
    shape: 'rounded',
    loopId: 'L1',
  },
  {
    id: '2',
    name: 'RAT',
    type: 'distortion',
    color: paletteColor('realPedal', 1),
    shape: 'rounded',
    loopId: 'L2',
  },
  {
    id: '3',
    name: 'Space Echo',
    type: 'delay',
    color: paletteColor('realPedal', 2),
    shape: 'rounded',
    loopId: 'L3',
  },
  {
    id: '4',
    name: 'Spring Reverb',
    type: 'reverb',
    color: paletteColor('realPedal', 3),
    shape: 'rounded',
    loopId: 'L4',
  },
  {
    id: '5',
    name: 'CE-1 Chorus',
    type: 'chorus',
    color: paletteColor('realPedal', 4),
    shape: 'rounded',
    loopId: 'L5',
  },
  {
    id: '6',
    name: 'Analog Delay',
    type: 'delay',
    color: paletteColor('realPedal', 5),
    shape: 'rounded',
    loopId: 'L6',
  },
  {
    id: '7',
    name: 'Hall Reverb',
    type: 'reverb',
    color: paletteColor('realPedal', 6),
    shape: 'rounded',
    loopId: 'L7',
  },
];

const focusTitles: Record<string, [string, string]> = {
  audition_mouse: ['Mouse Drive', 'Cat Drive'],
  audition_ocd: ['OCD Drive', 'ADHD Drive'],
  audition_yen: ['Yen Drive', 'Clumble'],
  audition_flapjack: ['Flapjack', 'Hot Food'],
  klon_centaur: ['Klon Centaur', 'NotNotAKlon'],
  ts9sim: ['Tube Screamer', 'Trinity Screamer'],
  JCM800Pre: ['JCM800 Preamp', '800 Drive'],
  bmp: ['Big Muff Pi', 'Big Fuzz'],
  audition_bias_fuzz: ['Bias Fuzz', 'Fuzz Shop'],
};

export function pedalFocusTitle(pedal: Pedal): string {
  const prefix = String(pedal.metadata?.runtime_gtx_prefix ?? pedal.parameterDefs?.[0]?.gtx_name?.split('.')[0] ?? '');
  const entry = focusTitles[prefix];
  return entry && pedal.name === entry[0] ? entry[1] : pedal.name;
}

function buildParameterKey(label: string, index: number): string {
  const trimmed = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return trimmed || `param_${index + 1}`;
}

function isTogglePotType(potType?: string): boolean {
  return String(potType || '').trim().toLowerCase() === 'toggle';
}

function defaultStepValue(potType?: string, step?: number): number | undefined {
  if (!['stepped pot', 'integer pot'].includes(String(potType || '').trim().toLowerCase())) {
    return undefined;
  }
  const parsed = Math.abs(Number(step));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function defaultParameterValue(min: number, max: number, potType?: string, step?: number): number {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  const fallback = isTogglePotType(potType) ? low : min + ((max - min) / 2);
  const stepSize = defaultStepValue(potType, step);
  if (!stepSize) {
    return Math.max(low, Math.min(high, fallback));
  }
  const steppedIndex = Math.round((Math.max(low, Math.min(high, fallback)) - low) / stepSize);
  return Math.max(low, Math.min(high, low + (steppedIndex * stepSize)));
}

function buildParameterDefinitions(pots: RawPotDefinition[] | undefined): PedalParameterDefinition[] | undefined {
  if (!Array.isArray(pots) || pots.length === 0) {
    return undefined;
  }

  const usedKeys = new Set<string>();
  const parameterDefs = pots.map((pot, index) => {
    const label =
      typeof pot.display_name === 'string' && pot.display_name.trim()
        ? pot.display_name.trim()
        : `Param ${index + 1}`;
    const explicitKey = typeof pot.key === 'string' && pot.key.trim() ? pot.key.trim() : '';
    const rawKey = explicitKey || buildParameterKey(label, index);
    let key = rawKey;
    let suffix = 2;
    while (usedKeys.has(key)) {
      key = `${rawKey}_${suffix}`;
      suffix += 1;
    }
    usedKeys.add(key);

    const min = Number.isFinite(Number(pot.min ?? pot.min_val)) ? Number(pot.min ?? pot.min_val) : 0;
    const max = Number.isFinite(Number(pot.max ?? pot.max_val)) ? Number(pot.max ?? pot.max_val) : 1;
    const rawDefault = pot.default_value ?? pot.default_val;
    const defaultValue = typeof rawDefault === 'number' && Number.isFinite(rawDefault)
      ? Math.max(Math.min(min, max), Math.min(Math.max(min, max), rawDefault))
      : undefined;

    return {
      key,
      label,
      display_name: label,
      gtx_name: typeof pot.gtx_name === 'string' ? pot.gtx_name : undefined,
      min,
      max,
      default_value: defaultValue,
      pot_type: typeof pot.pot_type === 'string' ? pot.pot_type : undefined,
      step: defaultStepValue(pot.pot_type, pot.step),
      ...(pot.hidden === true ? { hidden: true } : {}),
    };
  });

  return parameterDefs.length > 0 ? parameterDefs : undefined;
}

function buildParameters(definitions: PedalParameterDefinition[] | undefined): Pedal['parameters'] | undefined {
  if (!definitions || definitions.length === 0) {
    return undefined;
  }

  return Object.fromEntries(
    definitions.map((definition) => [
      definition.key,
      definition.default_value ?? defaultParameterValue(definition.min, definition.max, definition.pot_type, definition.step),
    ]),
  );
}

function resolveColor(type: string): string {
  return paletteColor('virtualPedal', virtualPedalCategoryIndex(type));
}

function resolveShape(name: string): Pedal['shape'] {
  const normalised = name.trim().toLowerCase();
  return SHAPE_OVERRIDES[normalised] ?? 'rounded';
}

function buildVirtualPedalCatalog(type: string, source: unknown): Pedal[] {
  if (!Array.isArray(source)) {
    return [];
  }

  return source.flatMap((entry, index) => {
    if (!entry || typeof entry !== 'object') {
      return [];
    }

    const pedal = entry as RawPedalDefinition;
    const explicitId = typeof pedal.id === 'string' && pedal.id.trim() ? pedal.id.trim() : '';
    const name = typeof pedal.name === 'string' && pedal.name.trim() ? pedal.name.trim() : `${type} ${index + 1}`;
    const parameterDefs = buildParameterDefinitions(pedal.pots);
    const nextPedal: Pedal = {
      id: explicitId || `${type}${index + 1}`,
      name,
      type,
      color: resolveColor(type),
      shape: resolveShape(name),
      isVirtual: true,
      parameters: buildParameters(parameterDefs),
      parameterDefs,
      metadata: {
        source_category: type,
        source_index: index,
      },
    };

    if (nextPedal.id === AMP_UTILITY_PEDAL_ID) {
      nextPedal.metadata = buildAmpUtilityMetadata(nextPedal.metadata);
    }

    return [nextPedal];
  });
}

function namedPots(source: unknown, name: string): RawPotDefinition[] {
  if (!Array.isArray(source)) {
    return [];
  }
  const entry = source.find((item) => (
    item && typeof item === 'object' && String((item as RawPedalDefinition).name || '').trim().toLowerCase() === name.trim().toLowerCase()
  )) as RawPedalDefinition | undefined;
  return Array.isArray(entry?.pots) ? entry.pots : [];
}

function prefixedPots(source: RawPotDefinition[], prefix: string): RawPotDefinition[] {
  return source.map((pot, index) => {
    const label = typeof pot.display_name === 'string' && pot.display_name.trim()
      ? pot.display_name.trim()
      : `Param ${index + 1}`;
    return {
      ...pot,
      key: `${prefix}_${buildParameterKey(label, index)}`,
    };
  });
}

export const SAMPLE_PEDALS = SAMPLE_LOOP_PEDALS;

const PITCH_EFFECT_NAMES = new Set([
  'Pitch Shift',
  'Dual Pitch',
  'Harmoniser',
  'Dual Harmoniser',
  'Virtual Capo',
]);

function categoriseModulationPedal(pedal: Pedal): Pedal {
  if (!PITCH_EFFECT_NAMES.has(pedal.name)) {
    return pedal;
  }
  return {
    ...pedal,
    type: 'pitch',
    metadata: {
      ...pedal.metadata,
      source_category: 'pitch',
    },
  };
}

function moveNamedPedalsToEnd(pedals: Pedal[], names: readonly string[]): Pedal[] {
  const rankByName = new Map(names.map((name, index) => [name.toLowerCase(), index]));
  return pedals
    .map((pedal, index) => ({ pedal, index, rank: rankByName.get(pedal.name.toLowerCase()) }))
    .sort((left, right) => {
      if (left.rank === undefined && right.rank === undefined) return left.index - right.index;
      if (left.rank === undefined) return -1;
      if (right.rank === undefined) return 1;
      return left.rank - right.rank || left.index - right.index;
    })
    .map(({ pedal }) => pedal);
}

function fuzzDrawerOrder(pedals: Pedal[]): Pedal[] {
  const namedTail = [
    'Foxey Lady',
    'Fuzzface',
    'Fuzzface-FM',
    'Fuzzface-RM',
    'Fuzz Drive',
    'Ruiner',
    'Sustainer',
  ];
  const rankByName = new Map(namedTail.map((name, index) => [name.toLowerCase(), index]));
  const muffLaboratoryRank = namedTail.length;

  return pedals
    .map((pedal, index) => ({
      pedal,
      index,
      rank: rankByName.get(pedal.name.toLowerCase())
        ?? (pedal.name.toLowerCase().startsWith('muff laboratory') ? muffLaboratoryRank : undefined),
    }))
    .sort((left, right) => {
      if (left.rank === undefined && right.rank === undefined) return left.index - right.index;
      if (left.rank === undefined) return -1;
      if (right.rank === undefined) return 1;
      return left.rank - right.rank || left.index - right.index;
    })
    .map(({ pedal }) => pedal);
}

function modulationDrawerOrder(pedals: Pedal[]): Pedal[] {
  const groupRank = (name: string): number => {
    const normalised = name.toLowerCase();
    if (normalised.includes('univibe') || normalised === 'rotary') return 0;
    if (normalised.includes('ring mod')) return 1;
    if (normalised.includes('trem')) return 2;
    if (normalised.includes('chorus')) return 3;
    if (normalised.includes('phaser') || normalised.startsWith('phase ')) return 4;
    if (normalised.includes('flanger')) return 5;
    return 6;
  };

  return pedals
    .map((pedal, index) => ({ pedal, index, rank: groupRank(pedal.name) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(({ pedal }) => pedal);
}

function rehomeAsDistortion(pedal: Pedal): Pedal {
  return {
    ...pedal,
    type: 'dist',
    color: resolveColor('dist'),
  };
}

const boostPedals = moveNamedPedalsToEnd(
  buildVirtualPedalCatalog('boost', boostLibrary),
  ['Gain'],
);
const sourceDrivePedals = buildVirtualPedalCatalog('drive', driveLibrary);
const distortionNames = new Set(['astrofuzz', 'mouse drive']);
const rehomedDistortionPedals = sourceDrivePedals
  .filter((pedal) => distortionNames.has(pedal.name.toLowerCase()))
  .map(rehomeAsDistortion);
const drivePedals = sourceDrivePedals
  .filter((pedal) => !distortionNames.has(pedal.name.toLowerCase()))
  .reverse();
const categorisedModulationPedals = buildVirtualPedalCatalog('mod', modulationLibrary)
  .map(categoriseModulationPedal);

const ALL_VIRTUAL_PEDALS: Pedal[] = [
  ...boostPedals,
  ...buildVirtualPedalCatalog('comp', compressionLibrary),
  ...buildVirtualPedalCatalog('delay', delayLibrary),
  ...buildVirtualPedalCatalog('dist', distortionLibrary),
  ...rehomedDistortionPedals,
  ...drivePedals,
  ...buildVirtualPedalCatalog('eq', eqLibrary),
  ...fuzzDrawerOrder(buildVirtualPedalCatalog('fuzz', fuzzLibrary)),
  ...categorisedModulationPedals.filter((pedal) => pedal.type === 'pitch'),
  ...modulationDrawerOrder(categorisedModulationPedals.filter((pedal) => pedal.type === 'mod')),
  ...buildVirtualPedalCatalog('neural', neuralLibrary),
  ...buildVirtualPedalCatalog('reverb', reverbLibrary),
  ...buildVirtualPedalCatalog('wah', wahLibrary),
];

export const AMP_UTILITY_PEDAL_TEMPLATE = ALL_VIRTUAL_PEDALS.find((pedal) => isAmpUtilityPedal(pedal)) ?? null;

export const VIRTUAL_PEDALS: Pedal[] = ALL_VIRTUAL_PEDALS.filter((pedal) => (
  !isAmpUtilityPedal(pedal) && isShippableVirtualPedalCategory(pedal.type)
));

const VIRTUAL_PEDAL_ORDER_BY_ID = new Map(VIRTUAL_PEDALS.map((pedal, index) => [pedal.id, index]));
const VIRTUAL_PEDAL_ORDER_BY_NAME = new Map(VIRTUAL_PEDALS.map((pedal, index) => [pedal.name.toLowerCase(), index]));
const VIRTUAL_PEDAL_TEMPLATE_BY_ID = new Map(VIRTUAL_PEDALS.map((pedal) => [pedal.id, pedal]));
const VIRTUAL_PEDAL_TEMPLATE_BY_NAME = new Map(VIRTUAL_PEDALS.map((pedal) => [pedal.name.toLowerCase(), pedal]));
const VIRTUAL_PEDAL_CATEGORY_ORDER = new Map<string, number>();
VIRTUAL_PEDALS.forEach((pedal) => {
  if (!VIRTUAL_PEDAL_CATEGORY_ORDER.has(pedal.type)) {
    VIRTUAL_PEDAL_CATEGORY_ORDER.set(pedal.type, VIRTUAL_PEDAL_CATEGORY_ORDER.size);
  }
});

/** Apply the shipped category and display order to any runtime copy of the virtual library. */
export function organiseVirtualPedalLibrary(pedals: Pedal[]): Pedal[] {
  return pedals
    .map((pedal, sourceIndex) => {
      const template = VIRTUAL_PEDAL_TEMPLATE_BY_ID.get(pedal.id)
        ?? VIRTUAL_PEDAL_TEMPLATE_BY_NAME.get(pedal.name.toLowerCase());
      return {
        pedal: template
          ? { ...pedal, type: template.type, color: template.color }
          : pedal,
        sourceIndex,
      };
    })
    .sort((left, right) => {
      const leftCategory = VIRTUAL_PEDAL_CATEGORY_ORDER.get(left.pedal.type) ?? Number.MAX_SAFE_INTEGER;
      const rightCategory = VIRTUAL_PEDAL_CATEGORY_ORDER.get(right.pedal.type) ?? Number.MAX_SAFE_INTEGER;
      if (leftCategory !== rightCategory) return leftCategory - rightCategory;

      const leftRank = VIRTUAL_PEDAL_ORDER_BY_ID.get(left.pedal.id)
        ?? VIRTUAL_PEDAL_ORDER_BY_NAME.get(left.pedal.name.toLowerCase())
        ?? Number.MAX_SAFE_INTEGER;
      const rightRank = VIRTUAL_PEDAL_ORDER_BY_ID.get(right.pedal.id)
        ?? VIRTUAL_PEDAL_ORDER_BY_NAME.get(right.pedal.name.toLowerCase())
        ?? Number.MAX_SAFE_INTEGER;
      return leftRank - rightRank || left.sourceIndex - right.sourceIndex;
    })
    .map(({ pedal }) => pedal);
}

export const AMP_PARAMETER_DEFS = buildParameterDefinitions(
  [
    ...(typeof ampLibrary === 'object' && ampLibrary && 'pots' in ampLibrary
      ? (ampLibrary.pots as RawPotDefinition[] | undefined) ?? []
      : []),
    ...prefixedPots(namedPots(neuralLibrary, 'Multi NAM'), 'mnam'),
    ...prefixedPots(namedPots(reverbLibrary, 'Mono J-Conv'), 'ir'),
  ],
);

const PEDAL_TEMPLATE_LIBRARY = [...SAMPLE_PEDALS, ...ALL_VIRTUAL_PEDALS];

export const PEDAL_LIBRARY = [...SAMPLE_PEDALS, ...VIRTUAL_PEDALS];

export const PEDAL_BY_ID = new Map<string, Pedal>(PEDAL_TEMPLATE_LIBRARY.map((pedal) => [pedal.id, pedal]));
export const PEDAL_BY_NAME = new Map<string, Pedal>(PEDAL_TEMPLATE_LIBRARY.map((pedal) => [pedal.name.toLowerCase(), pedal]));

const legacyWahNames = new Map<string, string>();
for (const effect of wahLibrary) {
  if (!effect.id || !effect.source_id || !effect.legacy_name) continue;
  const template = PEDAL_BY_ID.get(effect.id)!;
  PEDAL_BY_ID.set(effect.source_id, template);
  PEDAL_BY_NAME.set(effect.legacy_name.toLowerCase(), template);
  legacyWahNames.set(template.id, effect.legacy_name.toLowerCase());
}

export function virtualPedalDisplayName(template: Pedal | undefined, savedName: string | undefined) {
  if (!savedName) return template?.name;
  if (template && legacyWahNames.get(template.id) === savedName.toLowerCase()) return template.name;
  return savedName;
}

// The backend saves NAM as neural-nam; the bundled catalog also supports its
// older positional ID (neural2). Capture names cannot identify the processor.
const namPedalTemplate = PEDAL_BY_NAME.get('nam');
if (namPedalTemplate) {
  PEDAL_BY_ID.set('neural-nam', namPedalTemplate);
}

if (AMP_UTILITY_PEDAL_TEMPLATE) {
  AMP_UTILITY_PEDAL_LEGACY_IDS.forEach((legacyId) => {
    PEDAL_BY_ID.set(legacyId, AMP_UTILITY_PEDAL_TEMPLATE);
  });
  AMP_UTILITY_PEDAL_LEGACY_NAMES.forEach((legacyName) => {
    PEDAL_BY_NAME.set(legacyName, AMP_UTILITY_PEDAL_TEMPLATE);
  });
}
