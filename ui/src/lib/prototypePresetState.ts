import type { Pedal } from '../components/views/models/virtual-stack/types';
import type { BusId } from './presetEditorState';

export type PrototypeLoopId = 1 | 2;
export type PrototypeFolderPage = 'pedals' | `pedal:${string}` | 'amp' | 'cab';
export type PrototypeBusBMode = 'choose' | 'parallel' | 'dry';
export interface PrototypeCab {
  modelId?: string;
  name: string;
  path: string;
  enabled: boolean;
  parameters?: Record<string, number>;
}
export type PrototypePosition = `${BusId}-${'pre' | 'mid' | 'post'}`;

export const PROTOTYPE_POSITIONS: { id: PrototypePosition; bus: BusId; label: string; column: number }[] = [
  { id: 'A-pre', bus: 'A', label: 'Pre', column: 2 },
  { id: 'A-mid', bus: 'A', label: 'Mid', column: 6 },
  { id: 'A-post', bus: 'A', label: 'Post', column: 12 },
  { id: 'B-pre', bus: 'B', label: 'Pre', column: 2 },
  { id: 'B-mid', bus: 'B', label: 'Mid', column: 6 },
  { id: 'B-post', bus: 'B', label: 'Post', column: 12 },
];

export interface PrototypeLoop {
  id: PrototypeLoopId;
  position: PrototypePosition | null;
  enabled: boolean;
  pedals: Pedal[];
  cab?: PrototypeCab | null;
}

export interface PrototypePreset {
  name: string;
  slotsA: (Pedal | null)[];
  slotsB: (Pedal | null)[];
  fixedSlots: (Pedal | null)[];
  fixedLoopsStereo: boolean;
  pathBMode?: PrototypeBusBMode;
  loops: [PrototypeLoop, PrototypeLoop];
}

export const PROTOTYPE_STORAGE_KEY = 'artemis.preset-editor-prototype.v1';

export function movePrototypeLoop(state: PrototypePreset, id: PrototypeLoopId, position: PrototypePosition | null): PrototypePreset {
  if (state.loops[id - 1].position === position) return state;
  if (position !== null && (!PROTOTYPE_POSITIONS.some((candidate) => candidate.id === position)
    || state.loops.some((loop) => loop.id !== id && loop.position === position))) return state;

  const loop = state.loops[id - 1];
  const loops: PrototypePreset['loops'] = [...state.loops];
  loops[id - 1] = position === null
    ? { id, position, enabled: false, pedals: [], cab: null }
    : { ...loop, position, enabled: loop.position === null || loop.enabled };
  return { ...state, loops };
}

/** Remove the live editor's invisible relay anchors; physical L1/L2 remain ordinary pedals. */
export function prototypePhysicalSlots(slots: (Pedal | null)[]): (Pedal | null)[] {
  return slots.map((pedal) => pedal?.metadata?.virtualOnlyRouteAnchor ? null : pedal);
}

/** Refresh local appearance without changing draft placement, bypass or virtual chains. */
export function applyPrototypePedalboardAppearance(state: PrototypePreset, pedals: readonly Pedal[]): PrototypePreset {
  const refresh = (slots: (Pedal | null)[]) => slots.map((pedal) => {
    if (!pedal) return null;
    const configured = pedals.find((candidate) => pedal.loopId ? candidate.loopId === pedal.loopId : candidate.id === pedal.id);
    return configured ? { ...pedal, name: configured.name, color: configured.color, type: configured.type } : pedal;
  });
  return { ...state, slotsA: refresh(state.slotsA), slotsB: refresh(state.slotsB), fixedSlots: refresh(state.fixedSlots) };
}

export function savePrototypePreset(state: PrototypePreset): boolean {
  try {
    sessionStorage.setItem(PROTOTYPE_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function loadPrototypePreset(fallback: () => PrototypePreset): PrototypePreset {
  try {
    const state = JSON.parse(sessionStorage.getItem(PROTOTYPE_STORAGE_KEY) ?? 'null');
    const isPedal = (value: unknown): value is Pedal => Boolean(value && typeof value === 'object'
      && typeof (value as Pedal).id === 'string' && typeof (value as Pedal).name === 'string');
    const isSlots = (value: unknown) => Array.isArray(value) && value.every((pedal) => pedal === null || isPedal(pedal));
    const isCab = (value: unknown) => value == null || typeof value === 'object'
      && typeof (value as PrototypeCab).name === 'string' && typeof (value as PrototypeCab).path === 'string'
      && typeof (value as PrototypeCab).enabled === 'boolean'
      && ((value as PrototypeCab).parameters === undefined || Boolean((value as PrototypeCab).parameters
        && typeof (value as PrototypeCab).parameters === 'object'
        && Object.values((value as PrototypeCab).parameters!).every((parameter) => typeof parameter === 'number' && Number.isFinite(parameter))));
    if (state && typeof state.name === 'string' && isSlots(state.slotsA) && isSlots(state.slotsB)
      && isSlots(state.fixedSlots) && Array.isArray(state.loops) && state.loops.length === 2
      && state.loops.every((loop: PrototypeLoop, index: number) => loop?.id === index + 1
        && (loop.position === null || PROTOTYPE_POSITIONS.some((position) => position.id === loop.position))
        && Array.isArray(loop.pedals) && loop.pedals.every(isPedal) && isCab(loop.cab))
      && (state.loops[0].position === null || state.loops[0].position !== state.loops[1].position)) return {
        ...state, pathBMode: state.pathBMode === 'choose' || state.pathBMode === 'dry' ? state.pathBMode : 'parallel',
      };
  } catch {
    // A stale browser-only draft should never prevent the playground opening.
  }
  return fallback();
}

export function openPresetPrototype(state: PrototypePreset, presetPath?: string) {
  if (!savePrototypePreset(state)) return false;
  const url = new URL(window.location.href);
  url.searchParams.set('mode', 'prototype');
  if (presetPath) url.searchParams.set('preset', presetPath);
  else url.searchParams.delete('preset');
  window.location.assign(url.toString());
  return true;
}

export function closePresetPrototype() {
  const url = new URL(window.location.href);
  url.searchParams.set('mode', 'preset-editor');
  window.location.assign(url.toString());
}
