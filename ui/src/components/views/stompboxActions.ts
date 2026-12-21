import type { PrototypePosition } from '../../lib/prototypePresetState';
import { loadPresetVirtualPositions } from '../../lib/presetVirtualLayout';
import { virtualMixerLevelsFromState } from '../../lib/runtimeMixerState';
import type { HoustonApi, HoustonApiResponse } from '../../lib/houstonApi';
import { isRecord, hydrateVirtualLibrary, serialiseVirtualStack } from '../../lib/presetEditorState';
import { stompboxRoute, swapStompboxOrder, type LoopNumber, type StompboxMode, type StompboxSettings } from '../../lib/stompboxMode';
import { createVirtualInstance, playableEffects, virtualPedalPlacementIdentity, virtualPedalsFromSlots, virtualPedalSlots } from './VirtualLoopEditor';
import type { Pedal } from './models/virtual-stack/types';

type Editor = { kind: 'editor'; loop: LoopNumber; selected: number; parent: 'a' | 'b' };
type Picker = { kind: 'picker'; editor: Editor; target: number; index: number; choices: Pedal[]; candidate: Pedal };
type Page = { kind: 'a' } | { kind: 'b' } | { kind: 'assign'; target: number } | Editor | Picker;
export type LiveBoard = StompboxMode & { page: Page };
export type Action =
  | { slot: number; hold?: boolean }
  | { toggle: LoopNumber }
  | { edit: LoopNumber }
  | { move: LoopNumber; position: PrototypePosition }
  | { from: number; to: number }
  | { settings: Partial<StompboxSettings> }
  | { instance: string; key: string; value: number };

export function settingsForSession({ enabled, input, order, busB, loops, positions, stacks, outputs, inputB }: LiveBoard) {
  return { enabled, input, order, busB, loops, positions, stacks, outputs, inputB };
}

function check(response: HoustonApiResponse) {
  if (!response.ok) throw new Error(response.error || 'Could not update Stompbox Mode');
}

async function sync(api: HoustonApi, loop: LoopNumber, stack: Pedal[]) {
  const data = serialiseVirtualStack(stack);
  check(await (loop === 1 ? api.syncVirtualStack(data) : api.syncVirtualStackFor(data, 'secondary')));
}

// As in PresetEditor, prepare both Guitarix lanes and levels under the scene
// guard before exposing digital audio. Physical changes only need firmware.
async function activateBoard(api: HoustonApi, mode: LiveBoard) {
  check(await api.activatePresetScene(stompboxRoute(mode), {
    primary: serialiseVirtualStack(mode.stacks?.[1] ?? []),
    secondary: serialiseVirtualStack(mode.stacks?.[2] ?? []),
  }, 'stompbox', undefined, mode.mixer && virtualMixerLevelsFromState(mode.mixer)));
}

export async function startBoard(api: HoustonApi, mode: LiveBoard) {
  if (mode.stacks || mode.loops) return activateBoard(api, mode);
  check(await api.applyFirmwareRoute(stompboxRoute(mode), 'stompbox'));
}

// Unplaced loops have visible starting points without changing the live route.
export function previewPositions(mode: LiveBoard): Record<LoopNumber, PrototypePosition> {
  const first = mode.positions?.[1];
  const second = mode.positions?.[2];
  return {
    1: first ?? (second === 'A-pre' ? 'A-post' : 'A-pre'),
    2: second ?? (first === 'A-post' ? 'A-pre' : 'A-post'),
  };
}

function placed(mode: LiveBoard, loop: LoopNumber) {
  const positions = { ...(mode.positions ?? { 1: null, 2: null }) };
  positions[loop] = previewPositions(mode)[loop];
  return positions;
}

export async function changeBoard(api: HoustonApi, mode: LiveBoard, action: Action,
  palettes: Parameters<typeof createVirtualInstance>[1]): Promise<LiveBoard | null> {
  const { page } = mode;
  const stacks = mode.stacks ?? { 1: [], 2: [] };
  const busB = [...(mode.busB ?? [null, null, null])];
  const navigate = (page: Page): LiveBoard => ({ ...mode, page });
  async function route(settings: Partial<StompboxSettings>, nextPage: Page = page) {
    const next = { ...mode, ...settings, page: nextPage };
    check(await api.applyFirmwareRoute(stompboxRoute(next), 'stompbox'));
    return next;
  }
  if ('settings' in action) return route(action.settings);
  if ('move' in action) {
    const { move, position } = action;
    const other = move === 1 ? 2 : 1;
    const current = previewPositions(mode);
    if (current[move] === position) return mode;
    const positions = placed(mode, move);
    if (current[other] === position) positions[other] = current[move];
    positions[move] = position;
    return route({ positions });
  }
  if ('edit' in action || ('slot' in action && action.hold)) {
    if ('slot' in action && action.slot === 5) {
      if (page.kind === 'picker') {
        await sync(api, page.editor.loop, stacks[page.editor.loop]);
        return navigate(page.editor);
      }
      if (page.kind === 'editor') return navigate({ kind: page.parent });
      return navigate({ kind: page.kind === 'b' ? 'a' : 'b' });
    }
    if ('slot' in action && (page.kind !== 'b' || action.slot > 2)) return null;
    const loop = 'edit' in action ? action.edit : action.slot as LoopNumber;
    return navigate({ kind: 'editor', loop, parent: page.kind === 'a' ? 'a' : 'b',
      selected: virtualPedalSlots(stacks[loop], 5).findIndex(Boolean) });
  }
  if ('toggle' in action || ('slot' in action && page.kind === 'b' && action.slot <= 2)) {
    const loop = 'toggle' in action ? action.toggle : action.slot as LoopNumber;
    const loops = { ...(mode.loops ?? { 1: false, 2: false }) };
    loops[loop] = !loops[loop];
    const positions = placed(mode, loop);
    if (!loops[loop]) return route({ loops, positions });
    const next = { ...mode, loops, positions };
    await activateBoard(api, next);
    return next;
  }
  if (page.kind === 'editor' || page.kind === 'picker') {
    const editor = page.kind === 'picker' ? page.editor : page;
    const { loop } = editor;
    const slots = virtualPedalSlots(stacks[loop], 5);
    const commit = (selected: number): LiveBoard => ({
      ...mode, page: { ...editor, selected }, stacks: { ...stacks, [loop]: virtualPedalsFromSlots(slots) },
    });
    if ('instance' in action) {
      const pedal = slots[editor.selected];
      if (!pedal || pedal.instanceId !== action.instance || page.kind === 'picker') return mode;
      const { instance, key, value } = action;
      const result = loop === 1 ? await api.setVirtualPedalParameter(instance, key, value)
        : await api.setVirtualPedalParameterFor(instance, key, value, 'secondary');
      check(result);
      slots[editor.selected] = { ...pedal, parameters: { ...pedal.parameters, [key]: typeof result.value === 'number' ? result.value : value } };
      return commit(editor.selected);
    }
    if ('from' in action) {
      if (page.kind === 'picker') return mode;
      const a = action.from - 1, b = action.to - 1;
      [slots[a], slots[b]] = [slots[b], slots[a]];
      await sync(api, loop, virtualPedalsFromSlots(slots));
      return commit(slots[b] ? b : a);
    }
    const index = action.slot - 1;
    const pedal = slots[index];
    if (page.kind === 'editor' && pedal?.instanceId) {
      const enabled = pedal.enabled === false;
      const result = loop === 1 ? await api.setVirtualPedalEnabled(pedal.instanceId, enabled)
        : await api.setVirtualPedalEnabledFor(pedal.instanceId, enabled, 'secondary');
      check(result);
      slots[index] = { ...pedal, enabled: result.enabled ?? enabled };
      return commit(index);
    }

    // Preview is live in Guitarix, but only Confirm changes the saved stack.
    let choices: Pedal[], cursor: number;
    if (page.kind === 'picker') {
      if (action.slot === 1) {
        await sync(api, loop, stacks[loop]);
        return navigate(editor);
      }
      if (action.slot === 4) {
        slots[page.target] = page.candidate;
        const next = commit(page.target);
        if (!mode.positions?.[loop]) return route({ positions: placed(mode, loop), stacks: next.stacks }, next.page);
        return next;
      }
      if (action.slot === 2) return mode;
      choices = page.choices;
      cursor = (page.index + (action.slot === 3 ? -1 : 1) + choices.length) % choices.length;
    } else {
      const library = await api.getVirtualPedalLibrary();
      check(library);
      const used = new Set(stacks[loop].map(virtualPedalPlacementIdentity));
      choices = playableEffects(hydrateVirtualLibrary(library.virtualPedals))
        .filter(item => !used.has(virtualPedalPlacementIdentity(item)));
      if (!choices.length) throw new Error('No More Effects Available');
      cursor = 0;
    }
    const candidate = createVirtualInstance({ ...choices[cursor], enabled: true }, palettes);
    const target = page.kind === 'picker' ? page.target : index;
    slots[target] = candidate;
    await sync(api, loop, virtualPedalsFromSlots(slots));
    return navigate({ kind: 'picker', editor, target, choices, candidate, index: cursor });
  }
  if ('instance' in action) return mode;
  if ('from' in action) {
    if (page.kind === 'a') return route({ order: swapStompboxOrder(mode.order, action.from, action.to) });
    if (page.kind !== 'b' || Math.min(action.from, action.to) < 3) return mode;
    const a = action.from - 3, b = action.to - 3;
    [busB[a], busB[b]] = [busB[b], busB[a]];
    return route({ busB });
  }
  const { slot } = action;
  const enabled = [...mode.enabled];
  if (page.kind === 'assign') {
    if (slot === 1) return navigate({ kind: 'b' });
    if (slot === 2) return mode;
    const loop = slot - 2;
    const old = busB.indexOf(loop);
    if (old >= 0) busB[old] = null;
    busB[page.target] = loop;
    enabled[loop - 1] = true;
    return route({ busB, enabled }, { kind: 'b' });
  }
  const loop = page.kind === 'a' ? mode.order[slot - 1] : busB[slot - 3];
  if (!loop) return navigate({ kind: 'assign', target: slot - 3 });
  if (page.kind === 'a' && busB.includes(loop)) {
    busB[busB.indexOf(loop)] = null;
    return route({ busB });
  }
  enabled[loop - 1] = !enabled[loop - 1];
  return route({ enabled });
}

export function resumeSettings(raw: Record<string, unknown>): Partial<StompboxSettings> {
  const { busB, inputB, outputs, stacks, loops } = raw;
  const settings: Partial<StompboxSettings> = {};
  if (Array.isArray(busB) && busB.length === 3
    && busB.every((id, i) => id === null || ([1, 2, 3].includes(id) && busB.indexOf(id) === i))) settings.busB = busB;
  if (inputB === 1 || inputB === 2) settings.inputB = inputB;
  if (isRecord(outputs) && [1, 2].every(id => ['BUSA', 'BUSB', 'MIX'].includes(String(outputs[id])))
    && (outputs[1] === 'MIX' || outputs[1] !== outputs[2])) settings.outputs = outputs as StompboxSettings['outputs'];
  if (isRecord(stacks)) {
    const read = (value: unknown) => Array.isArray(value) ? value.slice(0, 5).filter(p =>
      isRecord(p) && ['name','id','instanceId','type','color'].every(key => typeof p[key] === 'string')) : [];
    settings.stacks = { 1: read(stacks[1]), 2: read(stacks[2]) };
  }
  if (isRecord(loops) || isRecord(raw.positions)) {
    const positions = loadPresetVirtualPositions(raw.positions);
    settings.positions = positions;
    settings.loops = {
      1: !!positions[1] && isRecord(loops) && loops[1] === true,
      2: !!positions[2] && isRecord(loops) && loops[2] === true,
    };
  }
  return settings;
}
