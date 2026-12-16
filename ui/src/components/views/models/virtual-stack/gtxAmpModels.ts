import ampModelCatalog from '@pytarix/amp_models.json';
import type { AmpStageConfig, Pedal } from './types';

export interface GTXAmpControlTarget {
  parameter: string;
  points: [number, number][];
}

export interface GTXAmpControl {
  id: string;
  label: string;
  default: number;
  targets: GTXAmpControlTarget[];
}

export interface GTXAmpModel {
  id: string;
  selectable?: boolean;
  recipeId: string;
  name: string;
  outputTrimDb: number;
  // Measured trim applied by the backend's existing clean output stage.
  outputCompensation?: {
    controls: string[];
    positions: number[];
    trimDb: number[] | number[][];
  };
  accuracy: string;
  limitation: string;
  controls: GTXAmpControl[];
}

// This catalog is also loaded by Houston's runtime mapper. The UI and audio
// engine consequently share identities, control defaults and transfer curves.
const ALL_GTX_AMP_MODELS = ampModelCatalog.models as GTXAmpModel[];
// Drawer/step order is presentation only; stored model IDs and recipes stay fixed.
const DRAWER_PRIORITY: Record<string, number> = {
  'marshall-superlead': 0,
  'orange-dark-terror': 1,
  'sovtek-mig100': 2,
  'ampeg-vl501': 3,
  'peavey-5150-ii-lead': 4,
  'mesa-dual-rectifier-red': 5,
  'mesa-dc3-lead': 6,
  'marshall-jcm800': Number.MAX_SAFE_INTEGER,
};
export const GTX_AMP_MODELS = ALL_GTX_AMP_MODELS
  .filter(model => model.selectable !== false)
  .sort((left, right) => (DRAWER_PRIORITY[left.id] ?? 7) - (DRAWER_PRIORITY[right.id] ?? 7));

export function getGTXAmpModel(id: unknown): GTXAmpModel | undefined {
  return ALL_GTX_AMP_MODELS.find((model) => model.id === id);
}

export function nextGTXAmpModelId(id: unknown, direction: -1 | 1): string {
  const position = GTX_AMP_MODELS.findIndex((model) => model.id === id);
  if (position < 0) {
    return GTX_AMP_MODELS[direction === 1 ? 0 : GTX_AMP_MODELS.length - 1].id;
  }
  return GTX_AMP_MODELS[(position + direction + GTX_AMP_MODELS.length) % GTX_AMP_MODELS.length].id;
}

export function gtxAmpControlParameterKey(modelId: string, controlId: string): string {
  return `amp_model.${modelId}.${controlId}`;
}

export function gtxAmpStoredControlKey(modelId: string, controlId: string): string {
  return gtxAmpControlParameterKey(modelId, controlId).replace(/[^a-zA-Z0-9_]/g, '_');
}

export function gtxAmpControlValue(
  head: AmpStageConfig['head'],
  control: GTXAmpControl,
  amp?: Pedal,
): number {
  const modelId = head.modelId ?? '';
  const value = amp?.parameters?.[gtxAmpControlParameterKey(modelId, control.id)]
    ?? amp?.parameters?.[gtxAmpStoredControlKey(modelId, control.id)]
    ?? head.controls?.[control.id];
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : control.default;
}

export function gtxAmpControlTargetValue(target: GTXAmpControlTarget, value: number): number {
  const points = target.points;
  const x = Math.max(0, Math.min(1, value));
  for (let index = 1; index < points.length; index += 1) {
    const [lowX, lowY] = points[index - 1];
    const [highX, highY] = points[index];
    if (x <= highX) {
      return lowY + ((x - lowX) / (highX - lowX)) * (highY - lowY);
    }
  }
  return points.at(-1)?.[1] ?? x;
}

// Legacy tube metadata remains readable in existing presets and previews.
// New selections on HeadFocusControls exclusively use the curated catalog above.
export type GTXAmpModeId = 'preamp' | 'full' | 'power';

export interface GTXAmpMode {
  id: GTXAmpModeId;
  label: string;
}

export interface GTXValveOption {
  id: string;
  label: string;
  standardIndex: number;
  alternateIndex?: number;
  alternateLabel?: 'Feedback' | 'Push-Pull';
  legacyIndices?: number[];
}

export interface GTXAmpFamily {
  id: string;
  mode: GTXAmpModeId;
  label: string;
  shortLabel: string;
  valves: GTXValveOption[];
}

export interface GTXAmpSelection {
  family: GTXAmpFamily;
  valve: GTXValveOption;
  alternateEnabled: boolean;
  legacyIndex: boolean;
}

export const GTX_AMP_MODES: GTXAmpMode[] = [
  { id: 'preamp', label: 'Pre Amp' },
  { id: 'full', label: 'Full Amp' },
  { id: 'power', label: 'Power Amp' },
];

export const GTX_AMP_FAMILIES: GTXAmpFamily[] = [
  {
    id: 'british-head',
    mode: 'preamp',
    label: 'British Head',
    shortLabel: 'British Head',
    valves: [
      {
        id: '12ax7',
        label: '12AX7',
        standardIndex: 0,
        alternateIndex: 6,
        alternateLabel: 'Feedback',
      },
      {
        id: '12au7',
        label: '12AU7',
        standardIndex: 1,
        alternateIndex: 7,
        alternateLabel: 'Feedback',
      },
      {
        id: '12at7',
        label: '12AT7',
        standardIndex: 2,
        // Guitarix still exposes index 8. The supplied UI specification omits
        // feedback for this valve, so old presets remain readable without
        // offering that legacy combination for new selections.
        legacyIndices: [8],
      },
    ],
  },
  {
    id: 'studio-preamp',
    mode: 'preamp',
    label: 'Boutique / Studio Preamp',
    shortLabel: 'Studio Preamp',
    valves: [
      {
        id: '6dj8',
        label: '6DJ8',
        standardIndex: 3,
        alternateIndex: 9,
        alternateLabel: 'Feedback',
      },
    ],
  },
  {
    id: 'vintage-preamp',
    mode: 'preamp',
    label: 'Boutique / Vintage Preamp',
    shortLabel: 'Vintage Preamp',
    valves: [
      {
        id: '6c16',
        label: '6C16',
        standardIndex: 4,
      },
    ],
  },
  {
    id: 'american-combo',
    mode: 'full',
    label: 'American Combo',
    shortLabel: 'American Combo',
    valves: [
      {
        id: '12ax7-6v6',
        label: '12AX7 + 6V6',
        standardIndex: 10,
        alternateIndex: 14,
        alternateLabel: 'Push-Pull',
      },
      {
        id: '12au7-6v6',
        label: '12AU7 + 6V6',
        standardIndex: 11,
        alternateIndex: 15,
        alternateLabel: 'Push-Pull',
      },
      {
        id: '12at7-6v6',
        label: '12AT7 + 6V6',
        standardIndex: 12,
        alternateIndex: 16,
        alternateLabel: 'Push-Pull',
      },
      {
        id: '6dj8-6v6',
        label: '6DJ8 + 6V6',
        standardIndex: 13,
        alternateIndex: 17,
        alternateLabel: 'Push-Pull',
      },
    ],
  },
  {
    id: 'tweed-combo',
    mode: 'power',
    label: 'Small American / Tweed Combo',
    shortLabel: 'Tweed Combo',
    valves: [
      {
        id: '6v6',
        label: '6V6',
        standardIndex: 5,
      },
    ],
  },
];

export const GTX_NO_VALVE_INDEX = 18;

// Ordered for the retained navbar step controls. Alternate topologies sit
// beside their standard configuration, and the intentionally hidden legacy
// 12AT7-feedback index is not offered as a new selection.
export const GTX_SELECTABLE_TUBE_INDICES = [
  0, 6,
  1, 7,
  2,
  3, 9,
  4,
  10, 14,
  11, 15,
  12, 16,
  13, 17,
  5,
  GTX_NO_VALVE_INDEX,
];

const INDEX_TO_SELECTION = new Map<number, GTXAmpSelection>();

GTX_AMP_FAMILIES.forEach((family) => {
  family.valves.forEach((valve) => {
    INDEX_TO_SELECTION.set(valve.standardIndex, {
      family,
      valve,
      alternateEnabled: false,
      legacyIndex: false,
    });
    if (valve.alternateIndex !== undefined) {
      INDEX_TO_SELECTION.set(valve.alternateIndex, {
        family,
        valve,
        alternateEnabled: true,
        legacyIndex: false,
      });
    }
    valve.legacyIndices?.forEach((legacyIndex) => {
      INDEX_TO_SELECTION.set(legacyIndex, {
        family,
        valve,
        alternateEnabled: false,
        legacyIndex: true,
      });
    });
  });
});

export function normaliseGTXTubeIndex(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return GTX_NO_VALVE_INDEX;
  }
  return Math.max(0, Math.min(GTX_NO_VALVE_INDEX, Math.round(parsed)));
}

export function gtxAmpSelectionFromTubeIndex(value: unknown): GTXAmpSelection | null {
  return INDEX_TO_SELECTION.get(normaliseGTXTubeIndex(value)) ?? null;
}

export function gtxAmpFamiliesForMode(mode: GTXAmpModeId): GTXAmpFamily[] {
  return GTX_AMP_FAMILIES.filter((family) => family.mode === mode);
}

export function gtxTubeIndexForValve(
  valve: GTXValveOption,
  alternateEnabled: boolean,
): number {
  return alternateEnabled && valve.alternateIndex !== undefined
    ? valve.alternateIndex
    : valve.standardIndex;
}

export function gtxDefaultTubeIndexForMode(
  mode: GTXAmpModeId,
  currentSelection: GTXAmpSelection | null,
): number {
  const families = gtxAmpFamiliesForMode(mode);
  const matchingValve = currentSelection
    ? families.flatMap((family) => family.valves).find((valve) => (
      valve.label.split(' + ')[0] === currentSelection.valve.label.split(' + ')[0]
    ))
    : undefined;
  const valve = matchingValve ?? families[0]?.valves[0];
  if (!valve) {
    return GTX_NO_VALVE_INDEX;
  }
  return gtxTubeIndexForValve(valve, Boolean(
    currentSelection?.family.mode === mode
      && currentSelection.alternateEnabled
      && valve.alternateIndex !== undefined,
  ));
}

export function nextGTXTubeIndex(value: unknown, direction: -1 | 1): number {
  const currentIndex = normaliseGTXTubeIndex(value);
  const selection = gtxAmpSelectionFromTubeIndex(currentIndex);
  const selectableCurrentIndex = GTX_SELECTABLE_TUBE_INDICES.includes(currentIndex)
    ? currentIndex
    : selection?.valve.standardIndex ?? GTX_NO_VALVE_INDEX;
  const position = GTX_SELECTABLE_TUBE_INDICES.indexOf(selectableCurrentIndex);
  const nextPosition = Math.max(
    0,
    Math.min(GTX_SELECTABLE_TUBE_INDICES.length - 1, position + direction),
  );
  return GTX_SELECTABLE_TUBE_INDICES[nextPosition] ?? GTX_NO_VALVE_INDEX;
}

export function gtxTubeIndexLabel(value: unknown): string {
  const selection = gtxAmpSelectionFromTubeIndex(value);
  if (!selection) {
    return 'No Valve';
  }
  const topology = selection.alternateEnabled && selection.valve.alternateLabel
    ? ` · ${selection.valve.alternateLabel}`
    : '';
  return `${selection.family.shortLabel} · ${selection.valve.label}${topology}`;
}
