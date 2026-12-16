// Utilities that have runtime actions in the Jam invert menu. Menu navigation
// and unimplemented footswitch assignments are not preset utilities.
import {
  compactMidiMessages,
  normaliseMidiMessages,
  type MidiMessageRow,
} from './midiMessages';

export const JAM_UTILITY_ACTIONS = [
  'Toggle Tuner',
  'Toggle Recorder',
  'Sample Pads',
  'Toggle Stompbox Mode',
  'Previous Song',
  'Next Song',
  'Toggle Global Mute',
] as const;

export type BuiltInJamUtilityAction = typeof JAM_UTILITY_ACTIONS[number];

export interface JamMidiUtilityAction {
  type: 'midi';
  id: string;
  name: string;
  messages: MidiMessageRow[];
}

export const DEFAULT_PAD_VOLUME = 25;

export interface SamplePadsUtility {
  type: 'sample-pads';
  kit: string;
  volume?: number;
}

export type JamUtilityAction = BuiltInJamUtilityAction | JamMidiUtilityAction | SamplePadsUtility;

export function isSamplePadsUtility(value: unknown): value is SamplePadsUtility {
  if (!value || typeof value !== 'object') return false;
  const slot = value as Partial<SamplePadsUtility>;
  return slot.type === 'sample-pads' && typeof slot.kit === 'string'
    && (slot.kit === '' || slot.kit.endsWith('.json')) && !/[\/\\]/.test(slot.kit);
}

export function isMidiJamUtilityAction(value: JamUtilityAction | unknown): value is JamMidiUtilityAction {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
    && (value as Record<string, unknown>).type === 'midi';
}

export function normaliseJamUtilityAction(value: unknown): JamUtilityAction | undefined {
  const builtIn = JAM_UTILITY_ACTIONS.find((action) => action === value);
  if (builtIn) {
    return builtIn;
  }
  if (isSamplePadsUtility(value)) {
    const { kit, volume } = value;
    const action: SamplePadsUtility = { type: 'sample-pads', kit };
    if (typeof volume === 'number' && Number.isInteger(volume) && volume >= 0 && volume <= 100) {
      action.volume = volume;
    }
    return action;
  }
  if (!isMidiJamUtilityAction(value)) {
    return undefined;
  }
  const source = value as unknown as Record<string, unknown>;
  const id = typeof source.id === 'string' ? source.id.trim() : '';
  const name = typeof source.name === 'string' ? source.name.trim() : '';
  const messages = normaliseMidiMessages(source.messages);
  if (!id || !name || compactMidiMessages(messages).length === 0) {
    return undefined;
  }
  return {
    type: 'midi',
    id: id.slice(0, 96),
    name: name.slice(0, 64),
    messages,
  };
}

export function isSongNavigationUtility(action: JamUtilityAction): boolean {
  return !isMidiJamUtilityAction(action) && (action === 'Previous Song' || action === 'Next Song');
}

export function soundPresetSlot(
  presets: readonly { utilityAction?: JamUtilityAction }[],
  deletedSlots: Set<number>,
  preferredSlot?: number | null,
): number | null {
  const available = (slot: number) => Number.isInteger(slot) && slot >= 1 && slot <= presets.length
    && !deletedSlots.has(slot) && !presets[slot - 1]?.utilityAction;
  if (preferredSlot != null && available(preferredSlot)) return preferredSlot;
  const index = presets.findIndex((_, index) => available(index + 1));
  return index < 0 ? null : index + 1;
}
