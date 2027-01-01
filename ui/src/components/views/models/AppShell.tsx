import { translate } from '../../../../../../i18n';
import { routeReleaseNotesFootswitch } from '../../../../../../launchpad/ui/src/ReleaseNotesDialog';
import { loadJamMasterRouting, withJamMasterRouting } from '../../../lib/jamMasterRouting';
import { LAUNCHPAD_FOOTSWITCH_LEDS } from '../../../lib/launchpadFootswitchColors';
import { FootswitchHintsContext } from '../../../lib/footswitchHints';
import type { PreparedPresetReference } from '../../../lib/preparedSceneRuntime';
import { normaliseJamFootswitchMode, type JamFootswitchMode, type JamFootswitchRelease } from '../../../lib/jamFootswitchMode';
import { activePresetPulseLed, activePresetPulseFrame } from '../../../lib/activePresetPulse';
import { homeLedGlowFrame } from '../../../lib/homeLedGlow';
/**
 * Overview: This file defines part of the components/MainInterface.tsx module used by the app UI/runtime.
 */
import {
  isMidiJamUtilityAction,
  isSamplePadsUtility,
  normaliseJamUtilityAction,
  soundPresetSlot,
  type JamUtilityAction,
} from '../../../lib/jamUtilities';
import { compactMidiMessages } from '../../../lib/midiMessages';
import { useState, useRef, useCallback, useEffect, useMemo, lazy, Suspense } from 'react';
import { AudioSupport } from './help/AudioSupport';
import { JamHelp } from './help/JamHelp';
import { HomePowerControls } from './manager/HomePowerControls';
import { HomePopup, HOME_POPUP_DISMISS_EVENT, type HomeDestination } from './HomePopup';
import { useJamHelpLeds } from '../../../lib/jamHelpLeds';
import { TopNavigationBar, type TopNavigationQuickControlTarget } from './navigation/TopNavigationBar';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog';
import { PedalboardEditor } from '../PedalboardEditor';
import { MidiDevices } from '../MidiDevices';
import { RemovePedalboardDialog } from './pedalboard/PedalboardDialogs';
import { PresetManager } from '../PresetManager';
import type { SongManagerSetlistPlayRequest } from '../SongManager';
import { useCaptureController } from '../../../lib/useCaptureController';
const CaptureScreen = lazy(() => import('../CaptureScreen').then(module => ({ default: module.CaptureScreen })));
const PresetEditor = lazy(() => import('../PresetEditor').then(module => ({ default: module.PresetEditor })));
import { MixerPage, type MixerCommitMeta } from '../MixerPage';
import { MixerErrorBoundary } from './MixerErrorBoundary';
import { FirmwareRoutingWarning } from './FirmwareRoutingWarning';
import {
  MixerPendingSurface,
  resolveMixerSurfaceState,
} from './MixerSurfaceGuard';
import { SpectrumPage } from '../SpectrumPage';
import { SettingsScreen } from './manager/SettingsScreen';
import { WifiDialog } from './WifiDialog';
import { SETTINGS_HOME_PRESENTATION, type SettingsNavPanel } from './manager/settingsHomePresentation';
import { MidiEditor, type MidiSection } from '../MidiEditor';
import { FullScreenTunerView } from '@plugins/tuner/frontend/FullScreenTunerView';
import {
  SetlistManager,
  type SetlistJamPlayRequest,
  type SetlistSongActivationRequest,
} from '../SetlistManager';
import { JamMode, type JamTempoControl } from '../JamMode';
import type { StompboxDisplayState } from '../../../lib/stompboxMode';
import {
  connectHoustonApi, type NamMode,
  publishLocalFootswitchRuntimeEvent,
  type FootswitchRuntimeEvent,
  type FirmwareRouteState,
  type HoustonApi,
  type MidiMapEntry,
  type MidiReceiveMode,
  type MidiRuntimeEvent,
} from '../../../lib/houstonApi';
import {
  RECORDER_ROUTING_GUIDANCE,
  recorderAccessWarnings, recorderPresetWarnings, recorderEnabledFromPreset, recorderVirtualOnly,
  type RecorderPresetWarning,
} from '../../../lib/recorderPresetReadiness';
import {
  controlOutputStatesFromPresetPayload,
  presetFirmwareSettingsFromPayload,
  firmwareRouteStateFromPresetPayload,
} from '../../../lib/presetEditorState';
import {
  loadVirtualStackPool,
  virtualStacksFromPresetPayload,
  type VirtualStackPool,
} from '../../../lib/virtualStackRuntime';
import { scheduleMemorySweep } from '../../../lib/runtimeMemory';
import { moveJamSongChain } from '../../../lib/jamSongChain';
import { findPluginById } from '../../../lib/pluginRegistry';
import { hideAppProgress, showAppProgress, waitForAppProgressPaint } from '../../../lib/appProgress';
import {
  applyAppTheme,
  loadAppTheme,
  sanitiseAppTheme,
  saveAppTheme,
  type AppTheme,
} from '../../../lib/appTheme';
import {
  loadTunerPreferences,
  saveTunerPreferences,
  stepTunerModel,
  tunerModelLabel,
  type TunerPreferences,
} from '../../../lib/tunerPreferences';
import {
  loadSlotIndicatorMode,
  saveSlotIndicatorMode,
  type SlotIndicatorMode,
} from '../../../lib/slotIndicatorPreferences';
import {
  applySongTapeAttachment,
  collectSongPluginOverwriteSummary,
  normaliseSongTapeAttachment,
  saveCurrentTapeSessionForSong,
  type SongPluginOverwriteSummary,
  type SongTapeAttachment,
} from '../../../lib/songPluginState';
import {
  DEFAULT_INVERT_ASSIGNMENTS,
  FOOTSWITCH_HOLD_KEYS,
  FOOTSWITCH_NUMBER_KEYS,
  loadFootswitchConfig,
  saveFootswitchConfig,
  type FootswitchConfig,
  type FootswitchKeyId,
} from '../../../lib/footswitchConfig';
import {
  MIDI_EXPRESSION_EVENT,
  FOOTSWITCH_UI_MODE_EVENT,
  type FootswitchUiModeDetail,
} from '../../../lib/footswitchNavigation';
import {
  defaultLedConfig,
  hexToRgb,
  ledColorHex,
  loadLedConfig,
  resolveMenuLedHex,
  resolveStandardLedHex,
  saveLedConfig,
  type LedConfig,
} from '../../../lib/ledConfig';
import {
  deviceLedColor,
  EMPTY_COLOR,
  normaliseHexColor,
  normalisePresetColor,
  paletteColor,
  useColorPaletteConfig,
} from '../../../lib/colorPalettes';
import { relativeDirectoryForPath, slugifyName } from './manager/managerBrowser';
import { RECORDER_TRACKS_PER_PAGE, runRecorderTrackCommand } from '@plugins/recorder8/frontend/trackControls';
import { fetchRecorder8State, runRecorder8Action } from '@plugins/recorder8/frontend/api';
import {
  mixerStateFromPresetPayload,
  type MixerChannel as Channel,
  type MixerStateSnapshot,
  type VirtualLoopId,
} from '../../../lib/runtimeMixerState';
import type { MixerExpressionAssignments } from '../../../lib/presetExpressionAssignments';
import {
  addMyPedalboardTab,
  loadActiveMyPedalboardNumber,
  loadMyPedalboardNames,
  loadMyPedalboardNumbers,
  loadMyPedalboardState,
  loadMyPedalboardStateFromApi,
  isPedalboardConfigured,
  MY_PEDALBOARD_TABS_CHANGED_EVENT,
  removeMyPedalboardTab,
  renameMyPedalboardTab,
  setActiveMyPedalboardNumber,
  type MyPedalboardNumber,
} from '../../../lib/myPedalboardStorage';

interface MixerContext {
  presetName?: string;
  songId?: string | null;
  mixerUnavailable?: boolean;
  primaryText?: string;
  secondaryText?: string;
  channels?: Channel[];
  globalMuteEnabled?: boolean;
  busBPhaseInvertEnabled?: boolean;
  busBForcedMuted?: boolean;
  expressionAssignments?: MixerExpressionAssignments;
  virtualLoopAvailability?: Partial<Record<VirtualLoopId, boolean>>;
  loadPersistedState?: boolean;
  persistRuntimeState?: boolean;
  saveWithPreset?: boolean;
  onChange?: (channels: Channel[]) => void;
  onStateChange?: (state: MixerStateSnapshot) => void;
  onSave?: (state: MixerStateSnapshot) => void | Promise<void>;
}

// Type contract: describes structured data used by this module.
interface JamPreset {
  id: number;
  name: string;
  description: string;
  tag?: string;
  color: string;
  tempo: number;
  volume: number;
  path?: string;
  footswitchMode?: JamFootswitchMode;
  utilityAction?: JamUtilityAction;
}

interface JamEditRequest {
  presetPath?: string;
  slotId?: number;
  preferredColor?: string;
}

interface PresetEditorSavedPreset {
  path: string;
  name: string;
  color: string;
  tag?: string;
  mixerState: MixerStateSnapshot;
  runtimeAlreadyApplied?: boolean;
  presetPayload?: Record<string, unknown>;
}

interface JamPresetAssignment {
  token: number;
  slotId: number;
  presetPath: string;
  presetName: string;
  color: string;
  presetTag?: string;
  mixerState: MixerStateSnapshot;
  runtimeAlreadyApplied?: boolean;
  presetPayload?: Record<string, unknown>;
}

interface JamExternalPresetLoadRequest {
  livePresetPayload?: Record<string, unknown>;
  token: number;
  source: 'midi' | 'library';
  presetPath: string;
  presetName: string;
  color?: string;
  presetTag?: string;
}

// Type contract: describes structured data used by this module.
interface SavedSong {
  id: string;
  name: string;
  artist: string;
  notes: string;
  color?: string;
  presets: { id: number; name: string; description: string; color: string; path?: string; footswitchMode?: JamFootswitchMode; utilityAction?: JamUtilityAction }[];
  deletedSlots: Set<number>;
  createdAt: string;
  tag?: string;
  path?: string;
  relativePath?: string;
  defaultPresetSlot?: number;
  midiIndex?: number;
  tape?: SongTapeAttachment;
  tempo?: number | null;
  tempoSource?: 'unset' | 'auto' | 'manual';
  timeSignatureNumerator?: number;
  timeSignatureDenominator?: number;
  countInBars?: number;
  presetCount: number;
}

// Type contract: describes structured data used by this module.
interface PersistedSavedSong {
  id: string;
  name: string;
  artist?: string;
  notes?: string;
  color?: string;
  presets: { id: number; name: string; description: string; color: string; path?: string; footswitchMode?: JamFootswitchMode; utilityAction?: JamUtilityAction }[];
  deletedSlots?: number[];
  createdAt?: string;
  tag?: string;
  path?: string;
  relativePath?: string;
  defaultPresetSlot?: number;
  midiIndex?: number;
  tape?: SongTapeAttachment;
  tempo?: number | null;
  tempoSource?: 'unset' | 'auto' | 'manual';
  timeSignatureNumerator?: number;
  timeSignatureDenominator?: number;
  countInBars?: number;
  presetCount?: number;
}

interface PendingSongOverwriteDialog {
  request: SetlistSongActivationRequest;
  summary: SongPluginOverwriteSummary;
  signature: string;
  pluginSignature: string;
}

interface JamSongLoadRequest {
  adoptCurrentLayout?: boolean;
  token: number;
  songId: string;
  songName: string;
  songTag?: string;
  songColor?: string;
  presets: {
    id: number;
    name: string;
    description: string;
    color: string;
    path?: string;
    footswitchMode?: JamFootswitchMode;
    utilityAction?: JamUtilityAction;
  }[];
  deletedSlots: Set<number>;
  defaultPresetSlot?: number;
  tempo?: number | null;
  tempoSource?: 'unset' | 'auto' | 'manual';
  timeSignatureNumerator?: number;
  timeSignatureDenominator?: number;
  countInBars?: number;
}

interface JamBlankSongRequest {
  token: number;
}

interface JamChainSong {
  id: string;
  name: string;
  artist?: string;
  tag?: string;
  presets: {
    id: number;
    name: string;
    description: string;
    color: string;
    path?: string;
    footswitchMode?: JamFootswitchMode;
    utilityAction?: JamUtilityAction;
  }[];
  deletedSlots: Set<number>;
  defaultPresetSlot?: number;
  color?: string;
  tape?: SongTapeAttachment;
  tempo?: number | null;
  tempoSource?: 'unset' | 'auto' | 'manual';
  timeSignatureNumerator?: number;
  timeSignatureDenominator?: number;
  countInBars?: number;
}

interface JamSongChainState {
  source: 'song-manager' | 'setlist';
  songs: JamChainSong[];
  activeIndex: number;
  setlistId?: string;
  setlistName?: string;
  setlistTag?: string;
  setlistColor?: string;
}

type PreparedJamSongNavigationActivator = (songId: string) => Promise<boolean>;

interface JamSongUpdateRequest {
  songId: string;
  name?: string;
  tag?: string;
  color?: string;
  presets?: {
    id: number;
    name: string;
    description: string;
    color: string;
    path?: string;
    footswitchMode?: JamFootswitchMode;
    utilityAction?: JamUtilityAction;
  }[];
  deletedSlots?: Set<number>;
  presetCount?: number;
  defaultPresetSlot?: number;
  tempo?: number | null;
  tempoSource?: 'unset' | 'auto' | 'manual';
  timeSignatureNumerator?: number;
  timeSignatureDenominator?: number;
  countInBars?: number;
}

interface JamSetlistUpdateRequest {
  setlistId: string;
  name: string;
  tag: string;
  color: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function resolveDefaultSongSlot(deletedSlots: Set<number>, preferredSlot?: number): number {
  if (
    typeof preferredSlot === 'number' &&
    preferredSlot >= 1 &&
    preferredSlot <= 5 &&
    !deletedSlots.has(preferredSlot)
  ) {
    return preferredSlot;
  }

  for (let slot = 1; slot <= 5; slot += 1) {
    if (!deletedSlots.has(slot)) {
      return slot;
    }
  }

  return 1;
}

function normaliseMidiInputChannel(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) {
    return 1;
  }
  return Math.min(16, Math.max(1, parsed));
}

function normaliseMidiInputMode(value: unknown): MidiReceiveMode {
  const text = String(value ?? '').trim().toLowerCase();
  if (text === 'off') {
    return 'off';
  }
  if (text === 'receive' || text === 'recieve') {
    return 'receive';
  }
  return 'thru';
}

function midiFieldNumber(event: MidiRuntimeEvent, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = event.fields[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      return Math.trunc(value);
    }
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return Math.trunc(parsed);
      }
    }
  }
  return null;
}

function midiStatusByte(event: MidiRuntimeEvent): number | null {
  if (typeof event.status === 'number' && Number.isInteger(event.status)) {
    return event.status & 0xFF;
  }
  const firstByte = event.bytes[0];
  return Number.isInteger(firstByte) ? firstByte & 0xFF : null;
}

function midiEventChannel(event: MidiRuntimeEvent): number | null {
  if (typeof event.channel === 'number' && Number.isInteger(event.channel)) {
    return event.channel;
  }
  const status = midiStatusByte(event);
  if (status !== null && status >= 0x80 && status <= 0xEF) {
    return (status & 0x0F) + 1;
  }
  return null;
}

function midiProgramChangeValue(event: MidiRuntimeEvent): number | null {
  const status = midiStatusByte(event);
  const isProgramChange = event.kind === 'ProgramChange' || (status !== null && (status & 0xF0) === 0xC0);
  if (!isProgramChange) {
    return null;
  }
  const fieldValue = midiFieldNumber(event, 'program', 'pc');
  if (fieldValue !== null) {
    return fieldValue;
  }
  const dataValue = event.bytes.length >= 2 ? event.bytes[1] : undefined;
  return Number.isInteger(dataValue) ? dataValue : null;
}

function midiControlChangeValue(event: MidiRuntimeEvent): { controller: number; value: number } | null {
  const status = midiStatusByte(event);
  const isControlChange = event.kind === 'CC' || event.kind === 'ControlChange' || (status !== null && (status & 0xF0) === 0xB0);
  if (!isControlChange) {
    return null;
  }

  const controller = midiFieldNumber(event, 'cc', 'controller', 'control');
  const value = midiFieldNumber(event, 'value', 'val');
  if (controller !== null && value !== null) {
    return { controller, value };
  }
  if (event.bytes.length >= 3 && Number.isInteger(event.bytes[1]) && Number.isInteger(event.bytes[2])) {
    return { controller: event.bytes[1], value: event.bytes[2] };
  }
  return null;
}

function midiMapEntryForProgram(entries: MidiMapEntry[], program: number): MidiMapEntry | null {
  return entries.find((entry) => (
    entry.messageType === 'pc' &&
    typeof entry.program === 'number' &&
    entry.program === program
  )) ?? null;
}

function midiMapEntryForControlChange(entries: MidiMapEntry[], controller: number, value: number): MidiMapEntry | null {
  return entries.find((entry) => (
    entry.messageType === 'cc' &&
    typeof entry.controller === 'number' &&
    typeof entry.value === 'number' &&
    entry.controller === controller &&
    entry.value === value
  )) ?? null;
}

function midiEntryTargetIndex(entry: MidiMapEntry, fallback: number): number {
  return typeof entry.targetIndex === 'number' && Number.isInteger(entry.targetIndex)
    ? entry.targetIndex
    : fallback;
}

function normalisePathMatch(value: unknown): string {
  return typeof value === 'string'
    ? value.trim().replace(/\\/g, '/').toLowerCase()
    : '';
}

const EMPTY_SONG_PRESET_COLOR = EMPTY_COLOR;
const EMPTY_SONG_PRESET_DESCRIPTION = 'Empty preset';

type SongPresetSlot = {
  id: number;
  name: string;
  description: string;
  color: string;
  path?: string;
};

function cloneSavedSong(song: SavedSong): SavedSong {
  return {
    ...song,
    presets: song.presets.map((preset) => ({ ...preset })),
    deletedSlots: new Set(song.deletedSlots),
    tape: normaliseSongTapeAttachment(song.tape),
  };
}

function normaliseSavedSong(source: unknown, fallbackIndex = 0): SavedSong | null {
  if (!isRecord(source)) {
    return null;
  }

  const raw = source as Partial<PersistedSavedSong>;
  if (typeof raw.id !== 'string' || typeof raw.name !== 'string' || !Array.isArray(raw.presets)) {
    return null;
  }

  const presets: SavedSong['presets'] = raw.presets
    .map((preset, index) => ({
      id: index + 1,
      name: typeof preset.name === 'string' ? preset.name : `Preset ${index + 1}`,
      description: typeof preset.description === 'string' ? preset.description : '',
      color: normalisePresetColor(preset.color, EMPTY_SONG_PRESET_COLOR),
      path: normaliseJamUtilityAction(preset.utilityAction) ? undefined : typeof preset.path === 'string' && preset.path.trim() ? preset.path : undefined,
      footswitchMode: normaliseJamFootswitchMode(preset.footswitchMode),
      utilityAction: normaliseJamUtilityAction(preset.utilityAction),
    }))
    .slice(0, 5);

  const deletedSlots = new Set(
    Array.isArray(raw.deletedSlots)
      ? raw.deletedSlots
        .map((value) => Number(value))
        .filter((value) => Number.isInteger(value) && value >= 1 && value <= 5)
      : [],
  );
  while (presets.length < 5) {
    const slotId = presets.length + 1;
    presets.push({
      id: slotId,
      name: `Preset ${slotId}`,
      description: EMPTY_SONG_PRESET_DESCRIPTION,
      color: EMPTY_SONG_PRESET_COLOR,
    });
    deletedSlots.add(slotId);
  }

  return {
    id: raw.id,
    name: raw.name,
    artist: typeof raw.artist === 'string' ? raw.artist : '',
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    color: normaliseHexColor(raw.color, paletteColor('song', raw.midiIndex ?? fallbackIndex)),
    presets,
    deletedSlots,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    tag: typeof raw.tag === 'string' ? raw.tag : undefined,
    path: typeof raw.path === 'string' && raw.path.trim() ? raw.path : undefined,
    relativePath: typeof raw.relativePath === 'string' && raw.relativePath.trim()
      ? raw.relativePath
      : undefined,
    defaultPresetSlot: resolveDefaultSongSlot(deletedSlots, raw.defaultPresetSlot),
    midiIndex: typeof raw.midiIndex === 'number' && Number.isInteger(raw.midiIndex) && raw.midiIndex >= 0
      ? raw.midiIndex
      : undefined,
    tape: normaliseSongTapeAttachment(raw.tape),
    tempo: typeof raw.tempo === 'number' && Number.isFinite(raw.tempo)
      ? Math.max(20, Math.min(360, raw.tempo))
      : null,
    tempoSource: raw.tempoSource === 'auto' || raw.tempoSource === 'manual'
      ? raw.tempoSource
      : 'unset',
    timeSignatureNumerator: typeof raw.timeSignatureNumerator === 'number'
      ? Math.max(2, Math.min(128, Math.trunc(raw.timeSignatureNumerator))) : 4,
    timeSignatureDenominator: [2, 4, 8, 16, 32, 64, 128].includes(raw.timeSignatureDenominator ?? 0)
      ? raw.timeSignatureDenominator : 4,
    countInBars: typeof raw.countInBars === 'number'
      ? Math.max(1, Math.min(4, Math.trunc(raw.countInBars))) : 1,
    presetCount: Math.max(0, 5 - deletedSlots.size),
  };
}

function savedSongPayload(song: SavedSong): PersistedSavedSong {
  return {
    id: song.id,
    name: song.name,
    artist: song.artist,
    notes: song.notes,
    color: song.color,
    presets: song.presets.map((preset, index) => ({ ...preset, id: index + 1 })),
    deletedSlots: Array.from(song.deletedSlots).sort((left, right) => left - right),
    createdAt: song.createdAt,
    tag: song.tag,
    path: song.path,
    relativePath: song.relativePath,
    defaultPresetSlot: resolveDefaultSongSlot(song.deletedSlots, song.defaultPresetSlot),
    midiIndex: song.midiIndex,
    tape: song.tape,
    tempo: song.tempo,
    tempoSource: song.tempoSource,
    timeSignatureNumerator: song.timeSignatureNumerator ?? 4,
    timeSignatureDenominator: song.timeSignatureDenominator ?? 4,
    countInBars: song.countInBars ?? 1,
    presetCount: Math.max(0, 5 - song.deletedSlots.size),
  };
}

function savedSongEditableSignature(song: SavedSong | null): string {
  if (!song) {
    return '';
  }
  return JSON.stringify({
    name: song.name.trim(),
    tag: song.tag?.trim() ?? '',
    color: normaliseHexColor(song.color),
    presets: Array.from({ length: 5 }, (_, index) => {
      if (song.deletedSlots.has(index + 1)) return null;
      const preset = song.presets[index];
      return {
        id: index + 1,
        path: preset?.path ?? '',
        footswitchMode: normaliseJamFootswitchMode(preset?.footswitchMode),
        utilityAction: preset?.utilityAction,
      };
    }),
    deletedSlots: Array.from(song.deletedSlots).sort((left, right) => left - right),
    defaultPresetSlot: resolveDefaultSongSlot(song.deletedSlots, song.defaultPresetSlot),
    tempo: song.tempo ?? null,
    tempoSource: song.tempoSource ?? 'unset',
    timeSignatureNumerator: song.timeSignatureNumerator ?? 4,
    timeSignatureDenominator: song.timeSignatureDenominator ?? 4,
    countInBars: song.countInBars ?? 1,
  });
}

function savedSongLibrarySignature(songs: SavedSong[]): string {
  return JSON.stringify(songs.map(savedSongPayload));
}

function songWithUpdatedName(song: SavedSong, name: string): SavedSong {
  const trimmedName = name.trim() || song.name.trim() || 'Untitled Song';
  if (trimmedName === song.name) {
    return song;
  }
  const currentDirectory = song.relativePath
    ? relativeDirectoryForPath(song.relativePath)
    : '';
  return {
    ...song,
    name: trimmedName,
    path: undefined,
    relativePath: `${currentDirectory ? `${currentDirectory}/` : ''}${slugifyName(trimmedName)}.json`,
  };
}

function songWithMatchingLibraryName(
  songs: SavedSong[],
  name: string,
  excludedSongId?: string,
): SavedSong | undefined {
  const normalisedName = name.trim().toLocaleLowerCase();
  if (!normalisedName) {
    return undefined;
  }
  return songs.find((song) => (
    song.id !== excludedSongId
    && song.name.trim().toLocaleLowerCase() === normalisedName
  ));
}

function normalisePresetPathKey(path: unknown): string | null {
  if (typeof path !== 'string' || !path.trim()) {
    return null;
  }
  const normalised = path.trim().replace(/\\/g, '/').toLowerCase();
  return normalised
    .replace(/\/preset\.json$/i, '')
    .replace(/\.json$/i, '');
}

function setlistSceneRevision(signature: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < signature.length; index += 1) {
    hash ^= signature.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `setlist-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function preparedActivationNeedsRefresh(
  response: Awaited<ReturnType<HoustonApi['activatePreparedSongScene']>>,
): boolean {
  const error = response.error?.toLowerCase() ?? '';
  return !response.ok && (
    error.includes('no song scene bank is prepared')
    || error.includes('prepared song mismatch')
    || error.includes('prepared revision mismatch')
  );
}

function removePresetFromSongSlots(
  presets: SongPresetSlot[],
  deletedSlots: Set<number>,
  deletedPresetKey: string,
): { presets: SongPresetSlot[]; deletedSlots: Set<number>; changed: boolean } {
  let changed = false;
  const nextDeletedSlots = new Set(deletedSlots);
  const nextPresets = presets.map((preset, index) => {
    const presetKey = normalisePresetPathKey(preset.path);
    if (!presetKey || presetKey !== deletedPresetKey) {
      return preset;
    }

    changed = true;
    const slotId = Number.isInteger(preset.id) ? preset.id : index + 1;
    nextDeletedSlots.add(slotId);
    return {
      id: slotId,
      name: `Preset ${slotId}`,
      description: EMPTY_SONG_PRESET_DESCRIPTION,
      color: EMPTY_SONG_PRESET_COLOR,
    };
  });

  return {
    presets: changed ? nextPresets : presets,
    deletedSlots: changed ? nextDeletedSlots : deletedSlots,
    changed,
  };
}

function isUnsupportedThemeApiError(error: string | undefined): boolean {
  return typeof error === 'string' && error.toLowerCase().includes('app theme persistence is not supported by this api');
}

type FootswitchContext = 'jam' | 'jam-pads' | 'jam-recorder' | 'manager' | 'settings' | 'other';
type FootswitchLevel = 0 | 1 | 2 | 3;
type ManagerSlot = 3 | 4 | 5;

type FootswitchActionId =
  | 'none'
  | 'open_footswitch_settings'
  | 'open_settings_theme'
  | 'open_settings_setup'
  | 'open_settings_home'
  | 'enable_footswitch_invert'
  | 'disable_footswitch_invert'
  | 'toggle_recorder_overlay'
  | 'open_preset_manager'
  | 'open_song_manager'
  | 'open_setlist_manager'
  | 'return_to_jam'
  | 'toggle_tuner_overlay'
  | 'previous_song'
  | 'next_song'
  | 'toggle_global_mute'
  | 'toggle_loop_mode'
  | 'clear_recording_track'
  | 'sample_pad'
  | 'recorder_back'
  | 'recorder_tracks'
  | 'recorder_track_page'
  | 'recorder_next_empty'
  | 'recorder_select_and_mute'
  | 'toggle_play_pause'
  | 'toggle_record'
  | 'manager_scroll_back'
  | 'manager_scroll_forward'
  | 'manager_select_left'
  | 'manager_select_middle'
  | 'manager_select_right'
  | 'hold_stompbox'
  | `toggle_stompbox_loop_${1 | 2 | 3 | 4 | 5}`
  | `activate_preset_${1 | 2 | 3 | 4 | 5}`;

const FOOTSWITCH_BASE_KEYS = FOOTSWITCH_NUMBER_KEYS;
const FOOTSWITCH_LEVEL_KEYS = [
  FOOTSWITCH_BASE_KEYS,
  FOOTSWITCH_HOLD_KEYS,
  ['a', 's', 'd', 'f', 'g'] as const,
  ['z', 'x', 'c', 'v', 'b'] as const,
] as const;
const MANAGER_SLOT_TO_ACTION: Record<ManagerSlot, FootswitchActionId> = {
  3: 'manager_select_left',
  4: 'manager_select_middle',
  5: 'manager_select_right',
};
const FOOTSWITCH_LED_SLOT_ORDER: ManagerSlot[] = [3, 4, 5];

function normaliseKey(value: string): string {
  return String(value || '').trim().toLowerCase();
}

function dispatchSyntheticFootswitchKey(key: FootswitchKeyId): void {
  const eventInit: KeyboardEventInit = {
    key,
    bubbles: true,
    cancelable: true,
  };
  window.dispatchEvent(new KeyboardEvent('keydown', eventInit));
  window.dispatchEvent(new KeyboardEvent('keyup', eventInit));
}

function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  if (target.isContentEditable) {
    return true;
  }

  const tagName = target.tagName.toLowerCase();
  return tagName === 'input' || tagName === 'textarea' || tagName === 'select';
}

function presetActionForSlot(slot: number): FootswitchActionId {
  if (slot < 1 || slot > 5) {
    return 'none';
  }
  return `activate_preset_${slot as 1 | 2 | 3 | 4 | 5}`;
}

function actionForAssignment(assignment: string, fallbackSlot: number): FootswitchActionId {
  const trimmed = String(assignment || '').trim();
  if (trimmed === 'No Action') {
    return 'none';
  }
  if (trimmed === 'Preset 1' || trimmed === 'Select Preset 1') {
    return 'activate_preset_1';
  }
  if (trimmed === 'Preset 2' || trimmed === 'Select Preset 2') {
    return 'activate_preset_2';
  }
  if (trimmed === 'Preset 3' || trimmed === 'Select Preset 3') {
    return 'activate_preset_3';
  }
  if (trimmed === 'Preset 4' || trimmed === 'Select Preset 4') {
    return 'activate_preset_4';
  }
  if (trimmed === 'Preset 5' || trimmed === 'Select Preset 5') {
    return 'activate_preset_5';
  }
  if (trimmed === 'Previous Song') {
    return 'previous_song';
  }
  if (trimmed === 'Next Song') {
    return 'next_song';
  }
  if (trimmed === 'Toggle Recorder' || trimmed === 'Looper Control') {
    return 'toggle_recorder_overlay';
  }
  if (trimmed === 'Toggle Global Mute') {
    return 'toggle_global_mute';
  }
  if (trimmed === 'Toggle Tuner' || trimmed === 'Tuner') {
    return 'toggle_tuner_overlay';
  }
  if (trimmed === 'Exit') {
    return 'disable_footswitch_invert';
  }
  return presetActionForSlot(fallbackSlot);
}

function managerScopeSelector(view: ViewMode, inSetlistSongDetail: boolean): string | null {
  if (view === 'presets') {
    return '[data-footswitch-manager-scope=\"manager\"]';
  }
  if (view === 'setlist' && !inSetlistSongDetail) {
    return '[data-footswitch-manager-scope=\"setlist\"]';
  }
  if (view === 'pedalboard') {
    return '[data-footswitch-manager-scope=\"board\"]';
  }
  return null;
}

function findManagerScope(view: ViewMode, inSetlistSongDetail: boolean): HTMLElement | null {
  const selector = managerScopeSelector(view, inSetlistSongDetail);
  if (!selector) {
    return null;
  }
  const scope = document.querySelector(selector);
  return scope instanceof HTMLElement ? scope : null;
}

function managerViewportFromScope(scope: HTMLElement): HTMLElement | null {
  const viewport = scope.querySelector('.swipe-scroll-viewport');
  return viewport instanceof HTMLElement ? viewport : null;
}

function managerTilesFromScope(scope: HTMLElement): HTMLElement[] {
  return Array.from(scope.querySelectorAll('[data-footswitch-tile=\"true\"]')).filter(
    (entry): entry is HTMLElement => entry instanceof HTMLElement,
  );
}

function visibleManagerTiles(viewport: HTMLElement, tiles: HTMLElement[]): HTMLElement[] {
  const viewportRect = viewport.getBoundingClientRect();
  if (viewportRect.width <= 0 || viewportRect.height <= 0) {
    return [];
  }

  return tiles
    .filter((tile) => {
      const rect = tile.getBoundingClientRect();
      const overlap = Math.min(viewportRect.right, rect.right) - Math.max(viewportRect.left, rect.left);
      return overlap > Math.min(rect.width * 0.35, 36);
    })
    .sort((left, right) => left.getBoundingClientRect().left - right.getBoundingClientRect().left);
}

function tileCenterX(tile: HTMLElement): number {
  const rect = tile.getBoundingClientRect();
  return rect.left + (rect.width / 2);
}

function nearestTile(tiles: HTMLElement[], targetX: number, used: Set<HTMLElement>): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const tile of tiles) {
    if (used.has(tile)) {
      continue;
    }
    const distance = Math.abs(tileCenterX(tile) - targetX);
    if (distance < bestDistance) {
      best = tile;
      bestDistance = distance;
    }
  }
  return best;
}

function managerTargetTiles(scope: HTMLElement): Record<ManagerSlot, HTMLElement | null> {
  const viewport = managerViewportFromScope(scope);
  if (!viewport) {
    return { 3: null, 4: null, 5: null };
  }

  const visibleTiles = visibleManagerTiles(viewport, managerTilesFromScope(scope));
  if (visibleTiles.length === 0) {
    return { 3: null, 4: null, 5: null };
  }

  const rect = viewport.getBoundingClientRect();
  const targetsX = [
    rect.left + (rect.width * (1 / 6)),
    rect.left + (rect.width * (1 / 2)),
    rect.left + (rect.width * (5 / 6)),
  ];
  const used = new Set<HTMLElement>();
  const left = nearestTile(visibleTiles, targetsX[0], used);
  if (left) {
    used.add(left);
  }
  const middle = nearestTile(visibleTiles, targetsX[1], used);
  if (middle) {
    used.add(middle);
  }
  const right = nearestTile(visibleTiles, targetsX[2], used);
  return { 3: left, 4: middle, 5: right };
}

function managerScrollStep(scope: HTMLElement): number {
  const viewport = managerViewportFromScope(scope);
  if (!viewport) {
    return 0;
  }
  const tiles = visibleManagerTiles(viewport, managerTilesFromScope(scope));
  if (tiles.length >= 2) {
    return Math.abs(tileCenterX(tiles[1]) - tileCenterX(tiles[0]));
  }

  const tile = tiles[0] ?? managerTilesFromScope(scope)[0];
  if (!tile) {
    return 0;
  }
  return Math.max(0, tile.getBoundingClientRect().width + 16);
}

function clearManagerTargetAttributes(scope: HTMLElement): void {
  managerTilesFromScope(scope).forEach((tile) => {
    tile.removeAttribute('data-footswitch-target-slot');
  });
}

function updateManagerTargetAttributes(scope: HTMLElement): void {
  clearManagerTargetAttributes(scope);
  const targets = managerTargetTiles(scope);
  FOOTSWITCH_LED_SLOT_ORDER.forEach((slot) => {
    const tile = targets[slot];
    if (!tile) {
      return;
    }
    tile.setAttribute('data-footswitch-target-slot', String(slot));
  });
}

function clickManagerPrimaryAction(tile: HTMLElement): void {
  if (tile.getAttribute('data-footswitch-primary-action') === 'true') {
    tile.click();
    return;
  }
  const primary = tile.querySelector('[data-footswitch-primary-action=\"true\"]');
  if (primary instanceof HTMLElement) {
    primary.click();
  }
}

// Type contract: describes structured data used by this module.
export type ViewMode = 
  | 'pedalboard' 
  | 'presets' 
  | 'preset-editor'
  | 'capture'
  | 'settings'
  | 'midi'
  | 'setlist'
  | 'jam'
  | 'plugin'
  | 'tuner-fullscreen';

// These views do not own the live audio scene. When Jam is remounted after
// visiting one of them, its previously selected preset is still resident and
// must not be activated again merely to rebuild the page's React state.
const JAM_RUNTIME_PRESERVING_VIEWS = new Set<ViewMode>([
  'capture',
  'midi',
  'pedalboard',
  'presets',
  'settings',
  'tuner-fullscreen',
]);

type PresetManagerPage = 'home' | 'preset' | 'song' | 'effect' | 'nam';
const managerPageTitles: Record<PresetManagerPage, string> = {
  home: 'Home', preset: 'Preset', song: 'Song', effect: 'Effects', nam: 'Tone Library',
};

interface PluginReturnState {
  view: ViewMode;
  isSettingsModeActive: boolean;
  activeSettingsPanel: SettingsNavPanel;
  presetManagerPage: PresetManagerPage;
  isManageModeActive: boolean;
  activeManagePage: 'preset' | 'song' | 'setlist';
}

const DEFAULT_BOOT_VIEW: ViewMode = 'presets';

function normaliseRestoredPluginId(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  return findPluginById(value) ? value : null;
}

function normaliseRestoredManagePage(value: unknown): 'preset' | 'song' | 'setlist' | null {
  return value === 'preset' || value === 'song' || value === 'setlist' ? value : null;
}

/**
 * Handle MainInterface behavior for this module.
 */
export function AppShell() {
  const colorPalettes = useColorPaletteConfig();
  const [desktopPreview] = useState(() => new URLSearchParams(window.location.search).get('desktop-preview') === '1');
  // Returning from the isolated prototype reopens the source preset, without
  // applying any of the experimental draft's contents to the normal editor.
  const [prototypeReturn] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('mode') === 'preset-editor' ? { presetPath: params.get('preset') } : null;
  });
  const capture = useCaptureController();
  const [selectedView, setCurrentView] = useState<ViewMode>(prototypeReturn || desktopPreview ? 'preset-editor' : DEFAULT_BOOT_VIEW);
  const [bootingOnHome, setBootingOnHome] = useState(!prototypeReturn && !desktopPreview);
  const currentView = capture?.locked ? 'capture' : selectedView;
  const [captureTab, setCaptureTab] = useState<'gallery' | 'chain'>('chain');
  useEffect(() => {
    if (capture?.locked) setCurrentView('capture');
  }, [capture?.locked]);
  useEffect(() => {
    if (!prototypeReturn) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('mode');
    url.searchParams.delete('preset');
    window.history.replaceState(window.history.state, '', url.toString());
  }, [prototypeReturn]);
  const [supportOpen, setSupportOpen] = useState(false);
  const [jamHelpOpen, setJamHelpOpen] = useState(false);
  const [homePopupOpen, setHomePopupOpen] = useState(false);
  const [jamHelpLedSlots, setJamHelpLedSlots] = useState<number[]>([]);
  const closeJamHelp = useCallback(() => setJamHelpOpen(false), []);
  const [activePluginId, setActivePluginId] = useState<string | null>(null);
  const [appTheme, setAppTheme] = useState<AppTheme>(() => loadAppTheme());
  const [isSongLibraryReady, setIsSongLibraryReady] = useState(false);
  const [isThemePersistenceReady, setIsThemePersistenceReady] = useState(false);
  const [isNavigationPersistenceReady, setIsNavigationPersistenceReady] = useState(false);
  // Local state drives reactive UI updates when values change.
  const [isMixerOpen, setIsMixerOpen] = useState(false);
  const [isSpectrumOpen, setIsSpectrumOpen] = useState(false);
  // Local state drives reactive UI updates when values change.
  const [isMidiPageOpen, setIsMidiPageOpen] = useState(false);
  // Local state drives reactive UI updates when values change.
  const [isInSetlistSongDetail, setIsInSetlistSongDetail] = useState(false);
  // Local state drives reactive UI updates when values change.
  const [isInSongManagerDetail, setIsInSongManagerDetail] = useState(false);
  // Local state drives reactive UI updates when values change.
  const [isInPresetManagerMode, setIsInPresetManagerMode] = useState(false);
  const [presetManagerPage, setPresetManagerPage] = useState<PresetManagerPage>('home');
  const [isManageModeActive, setIsManageModeActive] = useState(false);
  const [activeManagePage, setActiveManagePage] = useState<'preset' | 'song' | 'setlist'>('preset');
  const [pedalboardNumbers, setPedalboardNumbers] = useState<MyPedalboardNumber[]>(
    () => loadMyPedalboardNumbers(),
  );
  const [pedalboardNames, setPedalboardNames] = useState(() => loadMyPedalboardNames());
  const [activePedalboardNumber, setActivePedalboardNumber] = useState<MyPedalboardNumber>(() => {
    const storedNumber = loadActiveMyPedalboardNumber();
    return pedalboardNumbers.includes(storedNumber) ? storedNumber : pedalboardNumbers[0] ?? 1;
  });
  const [pedalboardLanding, setPedalboardLanding] = useState<{
    boardNumber: MyPedalboardNumber;
    visible: boolean;
  } | null>(null);
  const handlePedalboardLandingVisibilityChange = useCallback((visible: boolean) => {
    setPedalboardLanding({ boardNumber: activePedalboardNumber, visible });
  }, [activePedalboardNumber]);
  const isPedalboardLandingVisible = currentView === 'pedalboard' && (
    pedalboardLanding?.boardNumber === activePedalboardNumber
      ? pedalboardLanding.visible
      : !isPedalboardConfigured(loadMyPedalboardState(activePedalboardNumber))
  );
  const checkFirstBoot = useRef(!prototypeReturn && !desktopPreview);
  useEffect(() => {
    let cancelled = false;
    void loadMyPedalboardStateFromApi(activePedalboardNumber).then(state => {
      if (!cancelled && state) {
        const needsSetup = !isPedalboardConfigured(state);
        setPedalboardLanding({ boardNumber: activePedalboardNumber, visible: needsSetup });
        if (checkFirstBoot.current && needsSetup) setCurrentView('pedalboard');
        checkFirstBoot.current = false;
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [activePedalboardNumber]);
  const [pedalboardReturnView, setPedalboardReturnView] = useState<ViewMode | null>(null);
  const onBootHome = bootingOnHome && ((currentView === 'presets' && presetManagerPage === 'home')
    || (currentView === 'pedalboard' && pedalboardReturnView === null));
  useEffect(() => {
    if (!onBootHome) setBootingOnHome(false);
  }, [onBootHome]);
  const [midiDevicesOpen, setMidiDevicesOpen] = useState(false);
  const [midiLibrarianInitiallyOpen, setMidiLibrarianInitiallyOpen] = useState(false);
  const [pendingPedalboardRemoval, setPendingPedalboardRemoval] = useState<MyPedalboardNumber | null>(null);
  const [openQuickControl, setOpenQuickControl] = useState<TopNavigationQuickControlTarget | null>(null);
  const [samplePadsOpen, setSamplePadsOpen] = useState(false);
  useEffect(() => { if (currentView !== 'jam') setSamplePadsOpen(false); }, [currentView]);
  const [recorderPlaying, setRecorderPlaying] = useState(false);
  const [recorderRoutingWarnings, setRecorderRoutingWarnings] = useState<RecorderPresetWarning[]>([]);
  const recorderRoutingWarningOpenRef = useRef(false);
  const [footswitchConfig, setFootswitchConfig] = useState<FootswitchConfig>(() => loadFootswitchConfig());
  const [ledConfig, setLedConfig] = useState<LedConfig>(() => loadLedConfig());
  const jamHelpActive = jamHelpOpen && currentView === 'jam' && !openQuickControl && !isMixerOpen && !isSpectrumOpen;
  const jamHelpLeds = useJamHelpLeds(jamHelpActive, jamHelpLedSlots, ledConfig.animationsEnabled);
  useEffect(() => {
    if (!jamHelpActive) setJamHelpOpen(false);
  }, [jamHelpActive]);
  const [tunerPreferences, setTunerPreferences] = useState<TunerPreferences>(() => loadTunerPreferences());
  const [slotIndicatorMode, setSlotIndicatorMode] = useState<SlotIndicatorMode>(() => loadSlotIndicatorMode());
  const [fullScreenTunerReturnState, setFullScreenTunerReturnState] = useState<PluginReturnState | null>(null);
  const [isLedBrightnessReady, setIsLedBrightnessReady] = useState(false);
  const [footswitchUiMode, setFootswitchUiMode] = useState<FootswitchUiModeDetail>({ active: false });
  const [stompboxState, setStompboxState] = useState<StompboxDisplayState | null>(null);
  const showExitPulse = currentView === 'jam' && footswitchConfig.inverted && openQuickControl !== 'tuner'
    && !jamHelpActive && !footswitchUiMode.active && !stompboxState && !isMixerOpen && !isSpectrumOpen;
  const [jamLedRuntimeState, setJamLedRuntimeState] = useState<{
    presets: JamPreset[];
    deletedSlots: Set<number>;
  }>({
    presets: [],
    deletedSlots: new Set(),
  });
  const [isSettingsModeActive, setIsSettingsModeActive] = useState(false);
  const updatesFrame = useRef<HTMLIFrameElement>(null);
  const [activeSettingsPanel, setActiveSettingsPanel] = useState<SettingsNavPanel>('home');
  const [wifiOpen, setWifiOpen] = useState(false);
  const wifiKeyboardOpen = useRef(false);
  const setWifiKeyboardOpen = useCallback((open: boolean) => { wifiKeyboardOpen.current = open; }, []);
  const closeWifi = useCallback(() => { if (!wifiKeyboardOpen.current) setWifiOpen(false); }, []);
  const [homePowerTarget, setHomePowerTarget] = useState<HTMLDivElement | null>(null);
  const [pluginReturnState, setPluginReturnState] = useState<PluginReturnState>({
    view: DEFAULT_BOOT_VIEW,
    isSettingsModeActive: false,
    activeSettingsPanel: 'home',
    presetManagerPage: 'home',
    isManageModeActive: false,
    activeManagePage: 'preset',
  });
  const [setlistCreateRequestToken, setSetlistCreateRequestToken] = useState(0);
  
  const [mixerContext, setMixerContext] = useState<MixerContext>({});
  const mixerContextRef = useRef<MixerContext>({});
  const openPresetMixerRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    mixerContextRef.current = mixerContext;
  }, [mixerContext]);

  useEffect(() => {
    const syncPedalboardTabs = () => {
      setPedalboardNumbers(loadMyPedalboardNumbers());
      setPedalboardNames(loadMyPedalboardNames());
    };
    window.addEventListener(MY_PEDALBOARD_TABS_CHANGED_EVENT, syncPedalboardTabs);
    return () => window.removeEventListener(MY_PEDALBOARD_TABS_CHANGED_EVENT, syncPedalboardTabs);
  }, []);
  // Local state drives reactive UI updates when values change.
  const [savedSongs, setSavedSongs] = useState<SavedSong[]>([]);
  const [midiInChannel, setMidiInChannel] = useState(1);
  const [midiInMode, setMidiInMode] = useState<MidiReceiveMode>('thru');
  const [midiMapEntries, setMidiMapEntries] = useState<MidiMapEntry[]>([]);
  const [jamTempoControl, setJamTempoControl] = useState<JamTempoControl | null>(null);
  const [midiEditorSection, setMidiEditorSection] = useState<MidiSection>('receive');
  const [midiEditorResetToken, setMidiEditorResetToken] = useState(0);
  const [isMidiInStateReady, setIsMidiInStateReady] = useState(false);
  const [isSavingSong, setIsSavingSong] = useState(false);
  const [isJamSongDirty, setIsJamSongDirty] = useState(false);
  const [pendingJamExitTarget, setPendingJamExitTarget] = useState<'home' | 'settings' | { namMode: NamMode } | null>(null);
  const [modeExit, setModeExit] = useState<{ mode: NamMode; error?: string } | null>(null);
  const modeExitRunning = useRef(false);
  const [jamExitSongName, setJamExitSongName] = useState('');
  const [jamExitPromptError, setJamExitPromptError] = useState('');
  const [activePresetPath, setActivePresetPath] = useState<string | null>(prototypeReturn?.presetPath ?? null);
  const [openPresetEditorAsBlank, setOpenPresetEditorAsBlank] = useState(desktopPreview);
  const [presetEditorOpenLooperSettings, setPresetEditorOpenLooperSettings] = useState(false);
  const [presetEditorRuntimeAlreadyApplied, setPresetEditorRuntimeAlreadyApplied] = useState(false);
  const [presetEditorPreparedScene, setPresetEditorPreparedScene] = useState<PreparedPresetReference | undefined>();
  const [presetEditorInitialPayload, setPresetEditorInitialPayload] = useState<Record<string, unknown> | undefined>();
  const [presetEditorReturnView, setPresetEditorReturnView] = useState<ViewMode>('presets');
  // A saved library preset is deliberately loaded as an external preset when
  // leaving the editor. It must never be treated as a Jam slot assignment.
  const presetEditorSavedLibraryPresetRef = useRef<PresetEditorSavedPreset | null>(null);
  const [jamEditSlotId, setJamEditSlotId] = useState<number | null>(null);
  const [presetEditorInitialColor, setPresetEditorInitialColor] = useState<string | null>(null);
  const [stompboxPedalboardRefreshToken, setStompboxPedalboardRefreshToken] = useState(0);
  const [jamPresetAssignment, setJamPresetAssignment] = useState<JamPresetAssignment | null>(null);
  const [jamExternalPresetLoadRequest, setJamExternalPresetLoadRequest] = useState<JamExternalPresetLoadRequest | null>(null);
  const [jamPresetDeletionRequest, setJamPresetDeletionRequest] = useState<{
    token: number;
    presetPath: string;
  } | null>(null);
  const [jamSongLoadRequest, setJamSongLoadRequest] = useState<JamSongLoadRequest | null>(null);
  const [jamPresetReloadRequest, setJamPresetReloadRequest] = useState<{ token: number } | null>(null);
  const [jamBlankSongRequest, setJamBlankSongRequest] = useState<JamBlankSongRequest | null>(null);
  const [isBlankJamSession, setIsBlankJamSession] = useState(false);
  const [jamSongChain, setJamSongChain] = useState<JamSongChainState | null>(null);
  const jamSongChainRef = useRef<JamSongChainState | null>(null);
  const [activeJamPresetNavbarState, setActiveJamPresetNavbarState] = useState<{
    source?: 'midi' | 'library';
    name: string;
    tag: string;
    slotId: number | null;
    color: string;
    path?: string;
    activationNonce: number;
    recorderEnabled?: boolean;
    recorderVirtualOnly?: boolean;
    recorderRoute: FirmwareRouteState | null;
    presetPayload?: Record<string, unknown>;
    preparedScene?: PreparedPresetReference;
  } | null>(null);
  const [jamPresetRuntimePending, setJamPresetRuntimePending] = useState(false);
  const [jamRuntimeResumeSelection, setJamRuntimeResumeSelection] = useState<{
    songRoutingApplied?: boolean;
    slotId: number | null;
    path?: string;
  } | null>(null);
  const [presetManagerModeRequest, setPresetManagerModeRequest] = useState<{
    token: number;
    mode: 'preset' | 'song' | 'effect';
  } | null>(null);
  const [setlistSongActivation, setSetlistSongActivation] = useState<SetlistSongActivationRequest | null>(null);
  const [pendingSongOverwriteDialog, setPendingSongOverwriteDialog] = useState<PendingSongOverwriteDialog | null>(null);
  const apiClientRef = useRef<HoustonApi | null>(null);
  const hasHydratedSongsRef = useRef(false);
  const appShellReadyReportedRef = useRef(false);
  const jamPresetAssignmentTokenRef = useRef(0);
  const jamPresetAssignmentRef = useRef<JamPresetAssignment | null>(null);
  const jamExternalPresetLoadTokenRef = useRef(0);
  const jamPresetDeletionTokenRef = useRef(0);
  const jamSongLoadTokenRef = useRef(0);
  const jamPresetReloadTokenRef = useRef(0);
  const jamSongNavigationTokenRef = useRef(0);
  const preparedJamSongNavigationRef = useRef<PreparedJamSongNavigationActivator | null>(null);
  const jamBlankSongTokenRef = useRef(0);
  const setlistRuntimeApplyTokenRef = useRef(0);
  const setlistVirtualStackPoolRef = useRef<{
    signature: string;
    promise: Promise<VirtualStackPool>;
  } | null>(null);
  const setlistPreparedScenesRef = useRef<{
    signature: string;
    revision: string;
    promise: Promise<Awaited<ReturnType<HoustonApi['prepareSongScenes']>>>;
  } | null>(null);
  const lastAppliedSetlistSelectionRef = useRef<string>('');
  const lastSetlistPluginDecisionRef = useRef<{
    signature: string;
    preserveTape: boolean;
  }>({
    signature: '',
    preserveTape: false,
  });
  const footswitchGlobalMuteEnabledRef = useRef(false);
  const [utilityGlobalMuteEnabled, setUtilityGlobalMuteEnabled] = useState(false);
  const restoreJamGlobalMute = useCallback(() => {
    footswitchGlobalMuteEnabledRef.current = true;
    setUtilityGlobalMuteEnabled(true);
  }, []);
  const activeUtilityActions = useMemo<JamUtilityAction[]>(() => [
    ...(openQuickControl === 'tuner' || currentView === 'tuner-fullscreen'
      || (currentView === 'plugin' && activePluginId === 'tuner') ? ['Toggle Tuner' as const] : []),
    ...(openQuickControl === 'recorder8'
      || (currentView === 'plugin' && activePluginId === 'recorder8') ? ['Toggle Recorder' as const] : []),
    ...(utilityGlobalMuteEnabled ? ['Toggle Global Mute' as const] : []),
  ], [openQuickControl, currentView, activePluginId, utilityGlobalMuteEnabled]);
  const [recorderTrackPage, setRecorderTrackPage] = useState<number | null>(null);
  const recorderTracksOpen = recorderTrackPage !== null;
  const toggleRecorderTrackPage = useCallback(() => setRecorderTrackPage(page => page === 0 ? 1 : 0), []);
  const [recorderUsesPresetSlots, setRecorderUsesPresetSlots] = useState(false);
  useEffect(() => {
    if (openQuickControl !== 'recorder8') setRecorderUsesPresetSlots(false);
  }, [openQuickControl]);
  const currentViewRef = useRef<ViewMode>(currentView);
  const previousViewRef = useRef<ViewMode>(currentView);
  const savedSongsRef = useRef<SavedSong[]>([]);
  const jamSongDraftRef = useRef<SavedSong | null>(null);
  const jamSongBaselineRef = useRef<SavedSong | null>(null);
  const jamLayoutBaselineRef = useRef<string | null>(null);
  const lastPersistedSongLibrarySignatureRef = useRef('');
  const midiInChannelRef = useRef(1);
  const midiInModeRef = useRef<MidiReceiveMode>('thru');
  const midiMapEntriesRef = useRef<MidiMapEntry[]>([]);
  const activeLedPulseRef = useRef<{ leds: number[]; startedAt: number; kind: 'home' | 'active' } | null>(null);
  const ledRuntimeSignatureRef = useRef('');
  const appliedLedColorsRef = useRef<Map<number, string>>(new Map());
  const desiredLedColorsRef = useRef<Array<{ led: number; rgb: [number, number, number] }>>([]);
  const ledRuntimeGenerationRef = useRef(0);
  const ledRuntimeFlushTimerRef = useRef<number | null>(null);
  const ledRuntimeFlushInFlightRef = useRef(false);
  const ledRuntimeMountedRef = useRef(true);
  const jamPresetRuntimePendingRef = useRef(false);

  // Track current jam presets
  const jamPresetsRef = useRef<JamPreset[]>([]);
  const jamDeletedSlotsRef = useRef<Set<number>>(new Set());

  const getApiClient = useCallback(async (): Promise<HoustonApi | null> => {
    if (apiClientRef.current) {
      return apiClientRef.current;
    }

    const api = await connectHoustonApi();
    apiClientRef.current = api;
    return api;
  }, []);

  useEffect(() => {
    if (desktopPreview || prototypeReturn) return;
    let cancelled = false;
    void waitForAppProgressPaint().then(async () => {
      const api = await getApiClient();
      if (!api || cancelled) return;
      const response = await api.requestLoadingScreenDismiss({ reason: 'home_visual_ready' });
      if (!response.ok) console.warn('Could not dismiss the startup screen', response.error);
    }).catch(error => console.warn('Could not dismiss the startup screen', error));
    return () => { cancelled = true; };
  }, [desktopPreview, getApiClient, prototypeReturn]);

  const recorderAvailable = activeJamPresetNavbarState?.recorderEnabled === true && recorderPresetWarnings(activeJamPresetNavbarState.name, activeJamPresetNavbarState.recorderRoute, activeJamPresetNavbarState.recorderVirtualOnly === true).length === 0;
  const looperActive = recorderPlaying || openQuickControl === 'recorder8'
    || (currentView === 'plugin' && activePluginId === 'recorder8');
  const looperActiveRef = useRef(looperActive);
  looperActiveRef.current = looperActive;
  const recorderPresetRef = useRef(activeJamPresetNavbarState);
  recorderPresetRef.current = activeJamPresetNavbarState;

  const dismissRecorderRoutingWarning = useCallback(() => {
    recorderRoutingWarningOpenRef.current = false;
    setRecorderRoutingWarnings([]);
  }, []);

  const showRecorderRoutingWarning = useCallback(async (): Promise<boolean> => {
    const activePreset = activeJamPresetNavbarState;
    let route = activePreset?.recorderRoute ?? null;
    let enabled = activePreset?.recorderEnabled === true;
    let virtualOnly = activePreset?.recorderVirtualOnly === true;

    // Prepared-scene activation can finish before Jam's background UI
    // hydration. Resolve the merged preset at the moment Recorder is pressed
    // so a valid route is never rejected merely because that snapshot is late.
    if (activePreset?.path) {
      const api = await getApiClient();
      if (api) {
        const response = await api.loadPreset(activePreset.path);
        if (response.ok && isRecord(response.preset)) {
          route = firmwareRouteStateFromPresetPayload(response.preset);
          enabled = recorderEnabledFromPreset(response.preset);
          virtualOnly = recorderVirtualOnly(response.preset);
          setActiveJamPresetNavbarState((current) => (
            current?.path === activePreset.path && current.activationNonce === activePreset.activationNonce
              ? { ...current, recorderRoute: route, recorderEnabled: enabled, recorderVirtualOnly: virtualOnly }
              : current
          ));
        }
      }
    }

    // A preset changed while its saved configuration was loading.
    if (recorderPresetRef.current?.path !== activePreset?.path || recorderPresetRef.current?.activationNonce !== activePreset?.activationNonce) return true;
    const warnings = recorderAccessWarnings(activePreset?.name ?? 'current', route, enabled, virtualOnly);
    if (warnings.length === 0) {
      return false;
    }
    recorderRoutingWarningOpenRef.current = true;
    setRecorderRoutingWarnings(warnings);
    return true;
  }, [activeJamPresetNavbarState, getApiClient]);

  const handleSongLibraryChange = useCallback((songs: SavedSong[]) => {
    savedSongsRef.current = songs;
    setSavedSongs(songs);
  }, []);

  const persistSongLibraryNow = useCallback(async (
    songs: SavedSong[],
    progressIntent: 'manual' | 'background' = 'manual',
  ): Promise<SavedSong[] | null> => {
    const librarySignatureAtStart = savedSongLibrarySignature(savedSongsRef.current);
    const api = await getApiClient();
    if (!api) {
      return null;
    }

    const response = await api.saveSongLibrary(
      songs.map(savedSongPayload),
      { progressIntent },
    );
    if (!response.ok) {
      return null;
    }
    if (Array.isArray(response.midiMap?.entries)) {
      setMidiMapEntries(response.midiMap.entries);
    }

    const canonicalSongs = Array.isArray(response.songs)
      ? response.songs
        .map((entry, index) => normaliseSavedSong(entry, index))
        .filter((entry): entry is SavedSong => entry !== null)
      : [];
    const persistedSongs = canonicalSongs.length === songs.length
      ? canonicalSongs
      : songs.map(cloneSavedSong);
    lastPersistedSongLibrarySignatureRef.current = savedSongLibrarySignature(persistedSongs);
    if (savedSongLibrarySignature(savedSongsRef.current) !== librarySignatureAtStart) {
      return persistedSongs;
    }
    savedSongsRef.current = persistedSongs;
    setSavedSongs(persistedSongs);
    return persistedSongs;
  }, [getApiClient]);

  useEffect(() => {
    currentViewRef.current = currentView;
  }, [currentView]);

  useEffect(() => {
    const previousView = previousViewRef.current;
    previousViewRef.current = currentView;
    if (previousView !== 'jam' || currentView === 'jam') {
      return;
    }

    if (
      JAM_RUNTIME_PRESERVING_VIEWS.has(currentView)
      && typeof activeJamPresetNavbarState?.slotId === 'number'
      && typeof activeJamPresetNavbarState.path === 'string'
      && activeJamPresetNavbarState.path.trim()
    ) {
      setJamRuntimeResumeSelection({
        slotId: activeJamPresetNavbarState.slotId,
        path: activeJamPresetNavbarState.path,
      });
      return;
    }

    // Preset Editor, tuner/plugin and setlist flows may intentionally replace
    // the live scene. They establish their own handoff (or require Jam to
    // restore one), so a runtime-preservation token from an older page visit
    // is unsafe here.
    setJamRuntimeResumeSelection(null);
  }, [
    activeJamPresetNavbarState?.path,
    activeJamPresetNavbarState?.slotId,
    currentView,
  ]);

  useEffect(() => {
    savedSongsRef.current = savedSongs;
  }, [savedSongs]);

  const setlistSongLibrary = useMemo(() => savedSongs.map((song) => ({
    id: song.id,
    path: song.path,
    name: song.name,
    artist: song.artist,
    tag: song.tag,
    color: song.color,
    createdAt: song.createdAt,
    presets: song.presets.map((preset) => ({ ...preset })),
    deletedSlots: new Set(song.deletedSlots),
    defaultPresetSlot: song.defaultPresetSlot,
    tape: song.tape,
    tempo: song.tempo,
    tempoSource: song.tempoSource,
    timeSignatureNumerator: song.timeSignatureNumerator,
    timeSignatureDenominator: song.timeSignatureDenominator,
    countInBars: song.countInBars,
  })), [savedSongs]);

  useEffect(() => {
    midiInChannelRef.current = midiInChannel;
  }, [midiInChannel]);

  useEffect(() => {
    midiInModeRef.current = midiInMode;
  }, [midiInMode]);

  useEffect(() => {
    midiMapEntriesRef.current = midiMapEntries;
  }, [midiMapEntries]);

  const loadThemeFromApi = useCallback(async (): Promise<AppTheme | null> => {
    const api = await getApiClient();
    if (!api) {
      return null;
    }

    const directResult = await api.loadAppTheme();
    if (
      directResult.ok &&
      directResult.appTheme &&
      typeof directResult.appTheme === 'object' &&
      (
        directResult.exists ||
        Object.keys(directResult.appTheme).length > 0
      )
    ) {
      return sanitiseAppTheme(directResult.appTheme as Partial<AppTheme>);
    }

    if (!directResult.ok && !isUnsupportedThemeApiError(directResult.error)) {
      return null;
    }

    const jamResult = await api.loadJamState();
    if (!jamResult.ok || !isRecord(jamResult.jam) || !isRecord(jamResult.jam.appTheme)) {
      return null;
    }

    return sanitiseAppTheme(jamResult.jam.appTheme as Partial<AppTheme>);
  }, [getApiClient]);

  const persistThemeToApi = useCallback(async (theme: AppTheme): Promise<void> => {
    const api = await getApiClient();
    if (!api) {
      return;
    }

    const directResult = await api.saveAppTheme(theme, { progressIntent: 'background' });
    if (directResult.ok) {
      return;
    }

    if (!isUnsupportedThemeApiError(directResult.error)) {
      console.warn('App theme persistence failed', directResult.error ?? 'Unknown error');
      return;
    }

    const jamResult = await api.loadJamState();
    const currentJam = jamResult.ok && isRecord(jamResult.jam) ? jamResult.jam : {};
    const mergedJam = {
      ...currentJam,
      appTheme: theme,
    };
    const fallbackResult = await api.saveJamState(mergedJam, { progressIntent: 'background' });
    if (!fallbackResult.ok) {
      console.warn('App theme persistence fallback failed', fallbackResult.error ?? 'Unknown error');
    }
  }, [getApiClient]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const api = await getApiClient();
      if (!api) {
        if (!cancelled) {
          setIsNavigationPersistenceReady(true);
        }
        return;
      }

      const response = await api.loadNavigationState();
      if (cancelled) {
        return;
      }

      if (response.ok && isRecord(response.navigationState)) {
        const restoredPluginId = normaliseRestoredPluginId(response.navigationState.activePluginId);
        const restoredManagePage = normaliseRestoredManagePage(response.navigationState.activeManagePage);

        // Home owns the startup route. Restore secondary navigation preferences here.
        if (restoredPluginId) {
          setActivePluginId(restoredPluginId);
        }
        if (restoredManagePage) {
          setActiveManagePage(restoredManagePage);
        }
      }

      setIsNavigationPersistenceReady(true);
    })().catch(() => {
      if (!cancelled) {
        setIsNavigationPersistenceReady(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [getApiClient]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const api = await getApiClient();
      if (!api) {
        return;
      }

      const response = await api.loadMidiMap();
      if (cancelled) {
        return;
      }

      if (response.ok && Array.isArray(response.midiMap?.entries)) {
        setMidiMapEntries(response.midiMap.entries);
      }
    })().catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [getApiClient]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const api = await getApiClient();
      if (!api) {
        hasHydratedSongsRef.current = true;
        if (!cancelled) {
          setIsSongLibraryReady(true);
        }
        return;
      }

      const response = await api.loadSongLibrary();
      if (cancelled) {
        return;
      }

      if (!response.ok || !Array.isArray(response.songs)) {
        hasHydratedSongsRef.current = true;
        if (!cancelled) {
          setIsSongLibraryReady(true);
        }
        return;
      }

      const loadedSongs = response.songs
        .map((entry, index) => normaliseSavedSong(entry, index))
        .filter((entry): entry is SavedSong => entry !== null);

      savedSongsRef.current = loadedSongs;
      lastPersistedSongLibrarySignatureRef.current = savedSongLibrarySignature(loadedSongs);
      setSavedSongs(loadedSongs);

      hasHydratedSongsRef.current = true;
      if (!cancelled) {
        setIsSongLibraryReady(true);
      }
    })().catch(() => {
      hasHydratedSongsRef.current = true;
      if (!cancelled) {
        setIsSongLibraryReady(true);
      }
    });

    // Render the UI tree for the current state and props.
    return () => {
      cancelled = true;
    };
  }, [getApiClient]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const api = await getApiClient();
      if (!api) {
        if (!cancelled) {
          setIsMidiInStateReady(true);
        }
        return;
      }

      const response = await api.loadMidiInState();
      if (cancelled) {
        return;
      }

      if (response.ok && isRecord(response.midiIn)) {
        setMidiInChannel(normaliseMidiInputChannel(response.midiIn.channel));
        setMidiInMode(normaliseMidiInputMode(response.midiIn.mode));
      }

      setIsMidiInStateReady(true);
    })().catch(() => {
      if (!cancelled) {
        setIsMidiInStateReady(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [getApiClient]);

  useEffect(() => {
    scheduleMemorySweep();
  }, [currentView, isMidiPageOpen, isMixerOpen, activePluginId]);

  useEffect(() => {
    applyAppTheme(appTheme);
    saveAppTheme(appTheme);
  }, [appTheme]);

  useEffect(() => {
    saveFootswitchConfig(footswitchConfig);
  }, [footswitchConfig]);

  useEffect(() => {
    saveLedConfig(ledConfig);
  }, [ledConfig]);

  useEffect(() => {
    saveTunerPreferences(tunerPreferences);
  }, [tunerPreferences]);

  useEffect(() => {
    saveSlotIndicatorMode(slotIndicatorMode);
  }, [slotIndicatorMode]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const api = await getApiClient();
      if (!api) {
        if (!cancelled) {
          setIsLedBrightnessReady(true);
        }
        return;
      }
      const response = await api.getLedBrightness();
      if (
        !cancelled
        && response.ok
        && response.persisted === true
        && typeof response.brightness === 'number'
      ) {
        setLedConfig((current) => ({
          ...current,
          brightness: Math.max(0, Math.min(255, Math.round(response.brightness as number))),
        }));
      }
      if (!cancelled) {
        setIsLedBrightnessReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [getApiClient]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const api = await getApiClient();
      if (!api) {
        if (!cancelled) {
          setIsThemePersistenceReady(true);
        }
        return;
      }

      const loadedTheme = await loadThemeFromApi();
      if (!cancelled && loadedTheme) {
        setAppTheme(loadedTheme);
      }

      if (!cancelled) {
        setIsThemePersistenceReady(true);
      }
    })().catch(() => {
      if (!cancelled) {
        setIsThemePersistenceReady(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [loadThemeFromApi]);

  useEffect(() => {
    if (!isThemePersistenceReady) {
      return;
    }

    void (async () => {
      await persistThemeToApi(appTheme);
    })();
  }, [appTheme, isThemePersistenceReady, persistThemeToApi]);

  useEffect(() => {
    if (!isNavigationPersistenceReady) {
      return;
    }

    const timer = window.setTimeout(async () => {
      const api = await getApiClient();
      if (!api) {
        return;
      }

      await api.saveNavigationState({
        currentView,
        activePluginId,
        activeManagePage,
        isManageModeActive,
        activeSettingsPanel,
        isSettingsModeActive,
      }, { progressIntent: 'background' });
    }, 250);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    activeManagePage,
    activePluginId,
    activeSettingsPanel,
    currentView,
    getApiClient,
    isManageModeActive,
    isNavigationPersistenceReady,
    isSettingsModeActive,
  ]);

  useEffect(() => {
    if (!isMidiInStateReady) {
      return;
    }

    const timer = window.setTimeout(async () => {
      const api = await getApiClient();
      if (!api) {
        return;
      }

      await api.saveMidiInState({
        channel: midiInChannel,
        mode: midiInMode,
      });
    }, 250);

    return () => {
      window.clearTimeout(timer);
    };
  }, [getApiClient, isMidiInStateReady, midiInChannel, midiInMode]);

  useEffect(() => {
    if (!isMidiInStateReady) {
      return;
    }

    let cancelled = false;
    void (async () => {
      const api = await getApiClient();
      if (!api || cancelled) {
        return;
      }
      const response = await api.setMidiReceiveMode(midiInMode);
      if (!response.ok && !cancelled) {
        console.warn('MIDI receive mode update failed', response.error ?? 'Unknown error');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [getApiClient, isMidiInStateReady, midiInMode]);

  useEffect(() => {
    if (jamPresetRuntimePending || !isLedBrightnessReady) {
      return;
    }

    const timer = window.setTimeout(async () => {
      const api = await getApiClient();
      if (!api) {
        return;
      }

      const response = await api.setLedBrightness(ledConfig.brightness);
      if (!response.ok) {
        console.warn('LED brightness update failed', response.error ?? 'Unknown error');
      }
    }, 150);

    return () => {
      window.clearTimeout(timer);
    };
  }, [getApiClient, isLedBrightnessReady, jamPresetRuntimePending, ledConfig.brightness]);

  useEffect(() => {
    if (jamPresetRuntimePending) {
      return;
    }

    const timer = window.setTimeout(async () => {
      const api = await getApiClient();
      if (!api) {
        return;
      }

      const response = await api.setLedWhiteBalance(ledConfig.whiteBalance);
      if (!response.ok) {
        console.warn('LED white balance update failed', response.error ?? 'Unknown error');
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
    };
  }, [getApiClient, jamPresetRuntimePending, ledConfig.whiteBalance]);

  useEffect(() => {
    jamPresetRuntimePendingRef.current = jamPresetRuntimePending;
  }, [jamPresetRuntimePending]);

  useEffect(() => {
    ledRuntimeMountedRef.current = true;
    return () => {
      ledRuntimeMountedRef.current = false;
      if (ledRuntimeFlushTimerRef.current !== null) {
        window.clearTimeout(ledRuntimeFlushTimerRef.current);
        ledRuntimeFlushTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const handleFootswitchUiMode = (event: Event) => {
      const detail = (event as CustomEvent<FootswitchUiModeDetail>).detail;
      setFootswitchUiMode(detail?.active ? detail : { active: false });
    };

    window.addEventListener(FOOTSWITCH_UI_MODE_EVENT, handleFootswitchUiMode);
    return () => {
      window.removeEventListener(FOOTSWITCH_UI_MODE_EVENT, handleFootswitchUiMode);
    };
  }, []);

  useEffect(() => {
    const fallbackConfig = defaultLedConfig();
    const activeSlotId = activeJamPresetNavbarState?.slotId ?? null;
    const activePresetColor = activeJamPresetNavbarState?.color;
    const activationNonce = activeJamPresetNavbarState?.activationNonce ?? 0;
    const deletedSlots = jamLedRuntimeState.deletedSlots;
    const uiModeLeds = footswitchUiMode.active && Array.isArray(footswitchUiMode.leds) && footswitchUiMode.leds.length === 5
      ? footswitchUiMode.leds.map((entry, index) => ({
          led: Number.isInteger(entry.led) ? entry.led : index + 1,
          rgb: entry.rgb,
        }))
      : null;
    const stompboxLeds = currentView === 'jam' && openQuickControl !== 'recorder8' && stompboxState
      ? stompboxState.slots.map((slot, index) => ({
          led: index + 1,
          rgb: slot.active ? hexToRgb(deviceLedColor(slot.color)) : [0, 0, 0] as [number, number, number],
        }))
      : null;
    const activeUtilityLeds = new Set(Array.from({ length: 5 }, (_, index) => {
      const led = index + 1;
      const preset = jamLedRuntimeState.presets.find(entry => entry.id === led);
      const assignment = footswitchConfig.inverted
        ? footswitchConfig.switches[index]?.invertAssignment ?? DEFAULT_INVERT_ASSIGNMENTS[index]
        : !deletedSlots.has(led) ? preset?.utilityAction : undefined;
      return assignment && activeUtilityActions.includes(assignment as JamUtilityAction) ? led : null;
    }).filter((led): led is number => led !== null));
    const homeLeds = homePopupOpen ? (ledConfig.animationsEnabled ? Array.from({ length: 5 }, (_, index) => ({
      led: index + 1, rgb: [255, 255, 255] as [number, number, number],
    })) : LAUNCHPAD_FOOTSWITCH_LEDS) : null;
    const defaultLeds = currentView !== 'jam' || isMixerOpen || isSpectrumOpen ? LAUNCHPAD_FOOTSWITCH_LEDS : null;
    const leds = homeLeds ?? defaultLeds ?? jamHelpLeds ?? stompboxLeds ?? uiModeLeds ?? Array.from({ length: 5 }, (_, index) => {
      const led = index + 1;
      const switchConfig = ledConfig.switches[index] ?? fallbackConfig.switches[index];
      const preset = jamLedRuntimeState.presets.find((entry) => entry.id === led);
      const shouldShowMenuColor = footswitchConfig.inverted;
      const occupied = Boolean(preset) && !deletedSlots.has(led);
      const shouldLight = shouldShowMenuColor || activeUtilityLeds.has(led) || (occupied && (ledConfig.behaviorMode === 'all' || activeSlotId === led));
      const shouldShowActiveWhite = !shouldShowMenuColor && !preset?.utilityAction
        && ledConfig.behaviorMode === 'all' && activeSlotId === led;
      const presetColor = activeSlotId === led && activePresetColor
        ? activePresetColor
        : preset && !deletedSlots.has(led)
          ? preset.color
          : undefined;
      const standardHex = resolveStandardLedHex(switchConfig, presetColor);
      const hex = shouldShowMenuColor
        ? resolveMenuLedHex(switchConfig, standardHex)
        : standardHex;
      return {
        led,
        rgb: shouldLight
          ? shouldShowActiveWhite
            ? [255, 255, 255] as [number, number, number]
            : hexToRgb(deviceLedColor(hex))
          : [0, 0, 0] as [number, number, number],
      };
    });
    const occupiedActiveSlot = activeSlotId !== null && !deletedSlots.has(activeSlotId)
      && jamLedRuntimeState.presets.some(preset => preset.id === activeSlotId && !preset.utilityAction) ? activeSlotId : null;
    const pulseLed = activePresetPulseLed(occupiedActiveSlot, ledConfig.behaviorMode === 'all', footswitchConfig.inverted,
      Boolean(jamHelpLeds || stompboxLeds || uiModeLeds), ledConfig.animationsEnabled);
    const exitPulseLeds = showExitPulse ? footswitchConfig.switches.flatMap((entry, index) =>
      entry.invertAssignment === 'Exit' ? [index + 1] : []) : [];
    const pulseLeds = homePopupOpen
      ? ledConfig.animationsEnabled ? [1, 2, 3, 4, 5] : []
      : currentView === 'jam' && !isMixerOpen && !isSpectrumOpen && ledConfig.animationsEnabled && !jamHelpLeds && !stompboxLeds && !uiModeLeds
      ? [...new Set([...activeUtilityLeds, ...exitPulseLeds, ...(pulseLed === null ? [] : [pulseLed])])].sort() : [];
    const pulseKind = homePopupOpen ? 'home' : 'active';
    activeLedPulseRef.current = pulseLeds.length
      ? { leds: pulseLeds, kind: pulseKind, startedAt: activeLedPulseRef.current?.kind === pulseKind
        ? activeLedPulseRef.current.startedAt : performance.now() } : null;
    const signature = JSON.stringify({
      homePopupOpen,
      pulseLeds,
      behaviorMode: ledConfig.behaviorMode,
      inverted: footswitchConfig.inverted,
      activeSlotId,
      activePresetColor,
      activationNonce,
      footswitchUiMode,
      stompboxState,
      jamPresetRuntimePending,
      leds,
    });
    if (signature === ledRuntimeSignatureRef.current) {
      return;
    }
    ledRuntimeSignatureRef.current = signature;
    desiredLedColorsRef.current = leds;
    ledRuntimeGenerationRef.current += 1;

    if (ledRuntimeFlushTimerRef.current !== null) {
      window.clearTimeout(ledRuntimeFlushTimerRef.current);
      ledRuntimeFlushTimerRef.current = null;
    }

    // Preset scene routing, MIDI and control outputs have priority on the
    // shared UART. Keep only the latest desired LED state while they run.
    if (jamPresetRuntimePending) {
      return;
    }

    const flushLatestLedColors = async () => {
      ledRuntimeFlushTimerRef.current = null;
      if (!ledRuntimeMountedRef.current || ledRuntimeFlushInFlightRef.current) {
        return;
      }
      if (jamPresetRuntimePendingRef.current) {
        return;
      }

      const flushGeneration = ledRuntimeGenerationRef.current;
      const pulse = activeLedPulseRef.current;
      const pulseFrame = (pulse?.kind === 'home' ? homeLedGlowFrame : activePresetPulseFrame)(performance.now(), pulse?.startedAt ?? 0);
      const frame: Array<{ led: number; rgb: [number, number, number]; intensity?: number }> = desiredLedColorsRef.current.map(entry => {
        if (!pulse?.leds.includes(entry.led)) return entry;
        // Animate calibrated colour intensity; never write global brightness.
        if (pulse.kind === 'home') return { ...entry, intensity: pulseFrame.rgb[0] };
        // Keep the reference colour intact so calibration runs before dimming.
        return entry.rgb.every(channel => channel === 255)
          ? { ...entry, rgb: pulseFrame.rgb }
          : { ...entry, intensity: pulseFrame.rgb[0] };
      });
      const colorSignature = ({ rgb, intensity = 255 }: typeof frame[number]) => `${rgb.join(',')}:${intensity}`;
      const changedLeds = frame.filter(entry => appliedLedColorsRef.current.get(entry.led) !== colorSignature(entry));
      if (changedLeds.length === 0) {
        if (pulse) ledRuntimeFlushTimerRef.current = window.setTimeout(() => void flushLatestLedColors(), pulseFrame.intervalMs);
        return;
      }

      ledRuntimeFlushInFlightRef.current = true;
      let retryDelay = 0;
      try {
        const api = await getApiClient();
        if (!api) {
          retryDelay = 500;
          return;
        }
        const response = await api.setLedColors(changedLeds);
        if (!response.ok) {
          console.warn('LED color update failed', response.error ?? 'Unknown error');
          retryDelay = 500;
          return;
        }
        changedLeds.forEach(entry => {
          appliedLedColorsRef.current.set(entry.led, colorSignature(entry));
        });
      } catch (error) {
        console.warn('LED color update failed', error);
        retryDelay = 500;
      } finally {
        ledRuntimeFlushInFlightRef.current = false;
        if (!ledRuntimeMountedRef.current || jamPresetRuntimePendingRef.current) {
          return;
        }
        if (ledRuntimeFlushTimerRef.current === null
          && (retryDelay > 0 || flushGeneration !== ledRuntimeGenerationRef.current || activeLedPulseRef.current)) {
          ledRuntimeFlushTimerRef.current = window.setTimeout(
            () => void flushLatestLedColors(),
            retryDelay || (activeLedPulseRef.current ? pulseFrame.intervalMs : 80),
          );
        }
      }
    };

    // Temporary UI modes should feel immediate. Jam colours wait for a short
    // idle window so a new preset request can supersede them before UART I/O.
    ledRuntimeFlushTimerRef.current = window.setTimeout(
      () => void flushLatestLedColors(),
      homePopupOpen || footswitchUiMode.active ? 0 : 120,
    );

    // The queue belongs to AppShell, not this effect invocation. A page or
    // equivalent scene update must not cancel it: the signature guard above
    // may keep the existing scene. Changed scenes replace the timer above;
    // the mount effect cancels it when AppShell itself unmounts.
  }, [
    homePopupOpen,
    activeUtilityActions,
    showExitPulse,
    footswitchConfig.switches,
    activeJamPresetNavbarState?.activationNonce,
    activeJamPresetNavbarState?.color,
    activeJamPresetNavbarState?.slotId,
    footswitchUiMode,
    jamHelpLeds,
    stompboxState,
    currentView,
    isMixerOpen,
    isSpectrumOpen,
    openQuickControl,
    footswitchConfig.inverted,
    getApiClient,
    jamLedRuntimeState,
    jamPresetRuntimePending,
    ledConfig.behaviorMode,
    ledConfig.animationsEnabled,
    ledConfig.switches,
  ]);

  useEffect(() => {
    if (appShellReadyReportedRef.current) {
      return;
    }
    if (!isSongLibraryReady || !isThemePersistenceReady) {
      return;
    }

    appShellReadyReportedRef.current = true;
    void (async () => {
      const api = await getApiClient();
      if (!api) {
        return;
      }

      await api.reportTestEvent('app_shell_ready', {
        currentView,
        songLibraryReady: isSongLibraryReady,
        themePersistenceReady: isThemePersistenceReady,
        savedSongCount: savedSongs.length,
      });
    })();
  }, [currentView, getApiClient, isSongLibraryReady, isThemePersistenceReady, savedSongs.length]);

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    if (!hasHydratedSongsRef.current) {
      return;
    }

    const requestedSignature = savedSongLibrarySignature(savedSongs);
    if (requestedSignature === lastPersistedSongLibrarySignatureRef.current) {
      return;
    }

    const timer = window.setTimeout(async () => {
      await persistSongLibraryNow(savedSongs, 'background');
      const api = await getApiClient();
      if (!api) {
        return;
      }
      const midiMapResponse = await api.loadMidiMap();
      if (midiMapResponse.ok && Array.isArray(midiMapResponse.midiMap?.entries)) {
        setMidiMapEntries(midiMapResponse.midiMap.entries);
      }
    }, 350);

    // Render the UI tree for the current state and props.
    return () => {
      window.clearTimeout(timer);
    };
  }, [getApiClient, persistSongLibraryNow, savedSongs]);

  const handleViewChange = useCallback((view: ViewMode) => {
    setCurrentView(view);
    setIsSettingsModeActive(view === 'settings');
    if (view === 'settings') setActiveSettingsPanel('home');
  }, []);

  const snapshotPluginReturnState = useCallback((): PluginReturnState => currentView === 'plugin' ? pluginReturnState : ({
    view: currentView,
    isSettingsModeActive,
    activeSettingsPanel,
    presetManagerPage,
    isManageModeActive,
    activeManagePage,
  }), [
    activeManagePage,
    activeSettingsPanel,
    currentView,
    pluginReturnState,
    isManageModeActive,
    isSettingsModeActive,
    presetManagerPage,
  ]);

  const restorePluginReturnState = useCallback((target: PluginReturnState) => {
    setOpenQuickControl(null);
    setIsSettingsModeActive(target.isSettingsModeActive);
    setActiveSettingsPanel(target.activeSettingsPanel);
    setPresetManagerPage(target.presetManagerPage);
    setIsManageModeActive(target.isManageModeActive);
    setActiveManagePage(target.activeManagePage);
    setCurrentView(target.view);
  }, []);

  const openRecorderOverlay = useCallback((usePresetSlots = false) => {
    setSamplePadsOpen(false);
    // Leave invert on entry, without preventing it from being opened again.
    setFootswitchConfig((current) => current.inverted ? { ...current, inverted: false } : current);
    setRecorderTrackPage(null);
    setRecorderUsesPresetSlots(usePresetSlots);
    setOpenQuickControl('recorder8');
  }, []);

  const closeRecorderOverlay = useCallback(() => {
    setFootswitchConfig((current) => current.inverted ? { ...current, inverted: false } : current);
    setRecorderUsesPresetSlots(false);
    setOpenQuickControl((current) => current === 'recorder8' ? null : current);
  }, []);

  const handleJamRecorderOpen = useCallback(async () => {
    if (await showRecorderRoutingWarning()) {
      return;
    }
    setCurrentView('jam');
    openRecorderOverlay();
  }, [openRecorderOverlay, showRecorderRoutingWarning]);

  const handleOpenPlugin = useCallback(async (pluginId: string) => {
    if (pluginId === 'recorder8' && await showRecorderRoutingWarning()) {
      return;
    }
    const plugin = findPluginById(pluginId);
    let progressToken: number | null = null;
    if (plugin && pluginId !== 'tuner') {
      progressToken = showAppProgress({
        label: `${plugin.title} Loading`,
        detail: 'Starting the plugin service and preparing the interface...',
        minVisibleMs: 1200,
      });
      await waitForAppProgressPaint();
    }
    setPluginReturnState(snapshotPluginReturnState());
    setActivePluginId(pluginId);
    setCurrentView('plugin');
    if (progressToken !== null) {
      hideAppProgress(progressToken);
    }
  }, [showRecorderRoutingWarning, snapshotPluginReturnState]);

  const handleTunerToggle = useCallback(() => {
    if (tunerPreferences.mode === 'fullscreen') {
      setFullScreenTunerReturnState(snapshotPluginReturnState());
      setCurrentView('tuner-fullscreen');
      setOpenQuickControl(null);
      return;
    }
    if (currentView === 'preset-editor') {
      setOpenQuickControl((prev) => (prev === 'tuner' ? null : 'tuner'));
      return;
    }

    if (currentView === 'plugin' && activePluginId === 'tuner') {
      restorePluginReturnState(pluginReturnState);
      return;
    }

    const tunerPlugin = findPluginById('tuner');
    if (!tunerPlugin) {
      setCurrentView('presets');
      return;
    }

    setPluginReturnState(snapshotPluginReturnState());
    setActivePluginId(tunerPlugin.id);
    setCurrentView('plugin');
    setOpenQuickControl(null);
  }, [activePluginId, currentView, pluginReturnState, restorePluginReturnState, snapshotPluginReturnState, tunerPreferences.mode]);

  const handleTunerOpen = useCallback(() => {
    if (tunerPreferences.mode === 'fullscreen') {
      setFullScreenTunerReturnState(snapshotPluginReturnState());
      setCurrentView('tuner-fullscreen');
      setOpenQuickControl(null);
      return;
    }
    const tunerPlugin = findPluginById('tuner');
    if (!tunerPlugin) {
      setCurrentView('presets');
      return;
    }

    setPluginReturnState(snapshotPluginReturnState());
    setActivePluginId(tunerPlugin.id);
    setCurrentView('plugin');
    setOpenQuickControl(null);
  }, [snapshotPluginReturnState, tunerPreferences.mode]);

  const handleFullScreenTunerBack = useCallback(() => {
    if (fullScreenTunerReturnState) {
      restorePluginReturnState(fullScreenTunerReturnState);
    } else {
      setCurrentView('jam');
    }
    setFullScreenTunerReturnState(null);
  }, [fullScreenTunerReturnState, restorePluginReturnState]);

  const handleMixerToggle = useCallback(() => {
    setIsMixerOpen((prev) => {
      const nextOpen = !prev;
      if (nextOpen && currentView !== 'jam' && currentView !== 'preset-editor') {
        mixerContextRef.current = {};
        setMixerContext({});
      }
      return nextOpen;
    });
  }, [currentView]);

  const handleMidiToggle = useCallback(() => {
    setIsMidiPageOpen((prev) => !prev);
  }, []);

  const activePlugin = activePluginId ? findPluginById(activePluginId) ?? null : null;
  const ActivePluginView = activePlugin?.View ?? null;
  const isTunerOpen = currentView === 'plugin' && activePluginId === 'tuner';
  const isRecorderOpen = currentView === 'plugin' && activePluginId === 'recorder8';
  const recorderSurfaceVisible = (currentView === 'jam' && openQuickControl === 'recorder8') || isRecorderOpen;
  useEffect(() => {
    if (!recorderSurfaceVisible || activeJamPresetNavbarState?.recorderEnabled === undefined || recorderAvailable) return;
    setOpenQuickControl(null);
    if (isRecorderOpen) setCurrentView('jam');
  }, [activeJamPresetNavbarState, isRecorderOpen, recorderAvailable, recorderSurfaceVisible]);
  const recorderSurfaceWasVisibleRef = useRef(false);
  const recorderSurfaceVisibleRef = useRef(recorderSurfaceVisible);
  recorderSurfaceVisibleRef.current = recorderSurfaceVisible;

  useEffect(() => {
    const wasVisible = recorderSurfaceWasVisibleRef.current;
    recorderSurfaceWasVisibleRef.current = recorderSurfaceVisible;
    if (!wasVisible || recorderSurfaceVisible) {
      return;
    }
    void (async () => {
      if (recorderSurfaceVisibleRef.current) {
        return;
      }
      try {
        const api = await connectHoustonApi();
        if (recorderSurfaceVisibleRef.current) {
          return;
        }
        const response = await api?.releaseRecorder8Routing();
        if (response && !response.ok) {
          console.warn('Recorder routing release failed', response.error);
        }
      } catch (error) {
        console.warn('Recorder routing release failed', error);
      }
    })();
  }, [recorderSurfaceVisible]);

  const handleActivePluginBack = useCallback(() => {
    restorePluginReturnState(pluginReturnState);
  }, [pluginReturnState, restorePluginReturnState]);

  const handleSetlistBack = useCallback(() => {
    setIsInSetlistSongDetail(false);
  }, []);

  const handleSongManagerBack = useCallback(() => {
    setIsInSongManagerDetail(false);
  }, []);

  const handlePresetManagerBack = useCallback(() => {
    setIsInPresetManagerMode(false);
  }, []);

  const handleMidiEditorBack = useCallback(() => {
    if (isSettingsModeActive && activeSettingsPanel === 'preferences') {
      if (midiEditorSection === 'clock') {
        setMidiEditorSection('receive');
        setMidiEditorResetToken((current) => current + 1);
        return;
      }
      setMidiEditorSection('main');
      setCurrentView('settings');
      return;
    }
    setMidiEditorResetToken((current) => current + 1);
  }, [activeSettingsPanel, isSettingsModeActive, midiEditorSection]);

  const openManagerHome = useCallback(() => {
    setOpenQuickControl(null);
    setPresetManagerModeRequest(null);
    setPresetManagerPage('home');
    setIsManageModeActive(false);
    setIsSettingsModeActive(false);
    setCurrentView('presets');
  }, []);

  const openSettingsPanel = useCallback((panel: SettingsNavPanel) => {
    setOpenQuickControl(null);
    setPresetManagerModeRequest(null);
    setPresetManagerPage('home');
    setIsManageModeActive(false);
    setIsSettingsModeActive(true);
    setActiveSettingsPanel(panel);
    setCurrentView('settings');
  }, []);

  const openSettingsHome = useCallback(() => openSettingsPanel('home'), [openSettingsPanel]);

  const handleJamInlineTunerOpen = useCallback(() => {
    if (tunerPreferences.mode === 'fullscreen') {
      handleTunerOpen();
      return;
    }
    setOpenQuickControl('tuner');
  }, [handleTunerOpen, tunerPreferences.mode]);

  const handleJamInlineTunerClose = useCallback(() => {
    setOpenQuickControl((current) => (current === 'tuner' ? null : current));
  }, []);

  const handleJamShiftMenuOpen = useCallback(() => {
    setFootswitchConfig((current) => (
      current.inverted ? current : { ...current, inverted: true }
    ));
  }, []);

  const handleJamShiftMenuAction = useCallback((slotId: number) => {
    const key = FOOTSWITCH_NUMBER_KEYS[slotId - 1];
    if (key) {
      dispatchSyntheticFootswitchKey(key);
    }
  }, []);

  const handleManagerHomeBack = useCallback(() => {
    if (currentView === 'settings') {
      openSettingsHome();
      return;
    }

    setOpenQuickControl(null);
    setPresetManagerModeRequest(null);

    if (currentView === 'setlist') {
      setIsInSetlistSongDetail(false);
      setCurrentView('presets');
      setPresetManagerPage('home');
      setActiveManagePage('preset');
      return;
    }

    if (typeof (window as any).__presetManagerBackHandler === 'function') {
      (window as any).__presetManagerBackHandler();
    }
    setIsInPresetManagerMode(false);
    setPresetManagerPage('home');
    setActiveManagePage('preset');
  }, [currentView, openSettingsHome]);

  useEffect(() => {
    if (currentView !== 'setlist') {
      setSetlistSongActivation(null);
      setIsInSetlistSongDetail(false);
    }
  }, [currentView]);

  const resolvePresetEditorJamSlot = useCallback((requestedSlotId?: number | null): number => {
    if (
      typeof requestedSlotId === 'number'
      && Number.isInteger(requestedSlotId)
      && requestedSlotId >= 1
      && requestedSlotId <= 5
    ) {
      return requestedSlotId;
    }
    for (let slotId = 1; slotId <= 5; slotId += 1) {
      if (jamDeletedSlotsRef.current.has(slotId)) {
        return slotId;
      }
    }
    return 1;
  }, []);

  const handlePresetManagerCreate = useCallback((
    presetPath?: string,
    options?: { chooseTemplate?: boolean },
  ) => {
    setPresetEditorOpenLooperSettings(false);
    setPresetEditorRuntimeAlreadyApplied(false);
    setPresetEditorInitialPayload(undefined);
    setPresetEditorPreparedScene(undefined);
    setActivePresetPath(presetPath ?? null);
    setOpenPresetEditorAsBlank(!presetPath || options?.chooseTemplate === true);
    // Opening an item from the manager is a library-editing workflow. Back
    // therefore returns to the manager, not to Jam Mode.
    setPresetEditorReturnView('presets');
    if (presetManagerPage === 'preset') {
      // PresetManager is unmounted while the full-screen editor is open. Ask
      // its fresh mount to restore the same manager page on return.
      setPresetManagerModeRequest((current) => ({
        token: (current?.token ?? 0) + 1,
        mode: 'preset',
      }));
    }
    presetEditorSavedLibraryPresetRef.current = null;
    setJamEditSlotId(null);
    setPresetEditorInitialColor(null);
    jamPresetAssignmentRef.current = null;
    setJamPresetAssignment(null);
    setJamRuntimeResumeSelection(null);
    setCurrentView('preset-editor');
  }, [presetManagerPage]);

  const handleJamEditPreset = useCallback((request?: JamEditRequest) => {
    setPresetEditorOpenLooperSettings(false);
    const presetPath = request?.presetPath;
    // Capture the handoff once. Later hidden Jam updates must not restart an
    // editor load or change whether its opening transaction replays audio.
    const reuseRuntime = Boolean(presetPath) && !jamPresetRuntimePending && !activeJamPresetNavbarState?.source
      && normalisePresetPathKey(presetPath) === normalisePresetPathKey(activeJamPresetNavbarState?.path);
    setPresetEditorRuntimeAlreadyApplied(reuseRuntime);
    setPresetEditorPreparedScene(reuseRuntime ? activeJamPresetNavbarState?.preparedScene : undefined);
    setPresetEditorInitialPayload(reuseRuntime ? activeJamPresetNavbarState?.presetPayload : undefined);
    const slotId = resolvePresetEditorJamSlot(request?.slotId);
    setActivePresetPath(presetPath ?? null);
    setOpenPresetEditorAsBlank(!presetPath);
    setPresetEditorReturnView('jam');
    presetEditorSavedLibraryPresetRef.current = null;
    setJamEditSlotId(slotId);
    setPresetEditorInitialColor(
      typeof request?.preferredColor === 'string'
        ? request.preferredColor
        : paletteColor('preset', slotId - 1),
    );
    jamPresetAssignmentRef.current = null;
    setJamPresetAssignment(null);
    setJamRuntimeResumeSelection(null);
    setCurrentView('preset-editor');
  }, [activeJamPresetNavbarState, jamPresetRuntimePending, resolvePresetEditorJamSlot]);

  const handlePresetEditorSaved = useCallback((savedPreset: PresetEditorSavedPreset) => {
    if (presetEditorReturnView === 'presets') {
      presetEditorSavedLibraryPresetRef.current = savedPreset;
      return;
    }

    if (presetEditorReturnView !== 'jam' || jamEditSlotId === null) {
      return;
    }

    const nextToken = jamPresetAssignmentTokenRef.current + 1;
    jamPresetAssignmentTokenRef.current = nextToken;
    const assignment: JamPresetAssignment = {
      token: nextToken,
      slotId: jamEditSlotId,
      presetPath: savedPreset.path,
      presetName: savedPreset.name,
      color: savedPreset.color,
      presetTag: savedPreset.tag,
      mixerState: savedPreset.mixerState,
      runtimeAlreadyApplied: savedPreset.runtimeAlreadyApplied,
      presetPayload: savedPreset.presetPayload,
    };
    jamPresetAssignmentRef.current = assignment;
    setJamPresetAssignment(assignment);
  }, [jamEditSlotId, presetEditorReturnView]);

  const handleJamPresetAssignmentApplied = useCallback((token: number) => {
    setJamPresetAssignment((prev) => {
      if (!prev || prev.token !== token) {
        return prev;
      }
      if (jamPresetAssignmentRef.current?.token === token) {
        jamPresetAssignmentRef.current = null;
      }
      return null;
    });
  }, []);

  const handleJamExternalPresetLoadApplied = useCallback((token: number) => {
    setJamExternalPresetLoadRequest((prev) => {
      if (!prev || prev.token !== token) {
        return prev;
      }
      return null;
    });
  }, []);

  const handlePresetManagerActivate = useCallback(async (preset: {
    path: string;
    name: string;
    color: string;
    tag?: string;
  }, source: 'midi' | 'library' = 'library', livePresetPayload?: Record<string, unknown>) => {
    const nextToken = ++jamExternalPresetLoadTokenRef.current;
    if (looperActiveRef.current) {
      const api = await getApiClient();
      const response = await api?.loadPreset(preset.path).catch(() => null);
      if (nextToken !== jamExternalPresetLoadTokenRef.current) return;
      if (!response?.ok || !isRecord(response.preset)
        || !recorderEnabledFromPreset(response.preset)
        || recorderPresetWarnings('', firmwareRouteStateFromPresetPayload(response.preset), recorderVirtualOnly(response.preset)).length > 0) return;
    }
    setJamExternalPresetLoadRequest({
      token: nextToken,
      source,
      presetPath: preset.path,
      presetName: preset.name,
      color: preset.color,
      presetTag: preset.tag,
      livePresetPayload,
    });
    setIsInPresetManagerMode(false);
    setIsManageModeActive(false);
    setIsSettingsModeActive(false);
    if (!looperActiveRef.current) setOpenQuickControl(null);
    setCurrentView('jam');
  }, [getApiClient]);

  const handleJamPresetDeletionApplied = useCallback((token: number) => {
    setJamPresetDeletionRequest((prev) => {
      if (!prev || prev.token !== token) {
        return prev;
      }
      return null;
    });
  }, []);

  const pendingSongTape = useRef<{ token: number; tape: SongTapeAttachment | null } | null>(null);
  useEffect(() => {
    const pending = pendingSongTape.current;
    if (!pending || jamSongLoadRequest || jamPresetRuntimePending) return;
    const timer = window.setTimeout(() => {
      if (pendingSongTape.current !== pending || pending.token !== jamSongLoadTokenRef.current) return;
      pendingSongTape.current = null;
      void applySongTapeAttachment(pending.tape).catch(error => console.warn('Song tape restore failed', error));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [jamSongLoadRequest, jamPresetRuntimePending]);
  const handleJamSongLoadApplied = useCallback((token: number) => {
    setJamSongLoadRequest((prev) => {
      if (!prev || prev.token !== token) {
        return prev;
      }
      return null;
    });
  }, []);

  const handleJamBlankSongApplied = useCallback((token: number) => {
    setJamBlankSongRequest((current) => (
      current?.token === token ? null : current
    ));
  }, []);

  const requestJamSongLoad = useCallback((
    song: JamChainSong,
    progress?: { label?: string; detail?: string },
    adoptCurrentLayout = false,
  ) => {
    setIsBlankJamSession(false);
    const savedSong = savedSongsRef.current.find((candidate) => candidate.id === song.id);
    const baseline = savedSong
      ? cloneSavedSong(savedSong)
      : normaliseSavedSong({
          ...song,
          artist: song.artist ?? '',
          notes: '',
          createdAt: new Date().toISOString(),
          presetCount: Math.max(0, 5 - song.deletedSlots.size),
          deletedSlots: Array.from(song.deletedSlots),
        });
    jamSongBaselineRef.current = baseline ? cloneSavedSong(baseline) : null;
    jamSongDraftRef.current = baseline ? cloneSavedSong(baseline) : null;
    setIsJamSongDirty(false);
    setPendingJamExitTarget(null);
    jamSongLoadTokenRef.current += 1;
    setJamSongLoadRequest({
      token: jamSongLoadTokenRef.current,
      adoptCurrentLayout,
      songId: song.id,
      songName: song.name,
      songTag: song.tag,
      songColor: song.color,
      presets: song.presets.map((preset) => ({ ...preset })),
      deletedSlots: new Set(song.deletedSlots),
      defaultPresetSlot: resolveDefaultSongSlot(song.deletedSlots, song.defaultPresetSlot),
      tempo: song.tempo ?? null,
      tempoSource: song.tempoSource ?? 'unset',
      timeSignatureNumerator: song.timeSignatureNumerator ?? 4,
      timeSignatureDenominator: song.timeSignatureDenominator ?? 4,
      countInBars: song.countInBars ?? 1,
      progressLabel: progress?.label,
      progressDetail: progress?.detail,
    });
  }, []);

  const handleRestoreJamSong = useCallback((songId: string, snapshot?: unknown) => {
    const song = savedSongsRef.current.find((candidate) => candidate.id === songId);
    if (!song) return;
    let chain: JamSongChainState = { source: 'song-manager', songs: [cloneSavedSong(song)], activeIndex: 0 };
    let activeSong = song;
    if (isRecord(snapshot) && (snapshot.source === 'setlist' || snapshot.source === 'song-manager')
      && Array.isArray(snapshot.songs) && typeof snapshot.activeIndex === 'number' && Number.isInteger(snapshot.activeIndex)) {
      const songs = snapshot.songs.map((entry, index) =>
        isRecord(entry) && Array.isArray(entry.presets) && entry.presets.every(isRecord)
          ? normaliseSavedSong(entry, index) : null);
      const active = songs[snapshot.activeIndex];
      if (active?.id === songId && songs.every((entry): entry is SavedSong => entry !== null)) {
        activeSong = active;
        chain = {
          source: snapshot.source, songs, activeIndex: snapshot.activeIndex,
          setlistId: typeof snapshot.setlistId === 'string' ? snapshot.setlistId : undefined,
          setlistName: typeof snapshot.setlistName === 'string' ? snapshot.setlistName : undefined,
          setlistTag: typeof snapshot.setlistTag === 'string' ? snapshot.setlistTag : undefined,
          setlistColor: typeof snapshot.setlistColor === 'string' ? snapshot.setlistColor : undefined,
        };
      }
    }
    jamSongChainRef.current = chain;
    setJamSongChain(chain);
    jamSongBaselineRef.current = cloneSavedSong(song);
    const draft = cloneSavedSong(activeSong);
    if (chain.source === 'setlist') draft.defaultPresetSlot = song.defaultPresetSlot;
    jamSongDraftRef.current = draft;
    setIsJamSongDirty(savedSongEditableSignature(draft) !== savedSongEditableSignature(song));
    return activeSong;
  }, []);

  const startJamSongChain = useCallback((input: {
    source: 'song-manager' | 'setlist';
    adoptCurrentLayout?: boolean;
    songs: JamChainSong[];
    startIndex: number;
    setlistId?: string;
    setlistName?: string;
    setlistTag?: string;
    setlistColor?: string;
    progress?: { label?: string; detail?: string };
  }) => {
    if (input.songs.length === 0) {
      return;
    }

    const normalisedSongs = input.songs.map((song) => ({
      ...song,
      presets: song.presets.map((preset) => ({ ...preset })),
      deletedSlots: new Set(song.deletedSlots),
      defaultPresetSlot: resolveDefaultSongSlot(new Set(song.deletedSlots), song.defaultPresetSlot),
    }));
    const clampedStartIndex = Math.max(0, Math.min(input.startIndex, normalisedSongs.length - 1));
    const nextChain: JamSongChainState = {
      source: input.source,
      songs: normalisedSongs,
      activeIndex: clampedStartIndex,
      setlistId: input.setlistId,
      setlistName: input.setlistName,
      setlistTag: input.setlistTag,
      setlistColor: input.setlistColor,
    };
    jamSongNavigationTokenRef.current += 1;
    jamSongChainRef.current = nextChain;
    setJamSongChain(nextChain);
    setSetlistSongActivation(null);
    setIsInSetlistSongDetail(false);
    setIsInSongManagerDetail(false);
    setIsInPresetManagerMode(false);
    setIsManageModeActive(false);
    if (!looperActiveRef.current) setOpenQuickControl(null);
    requestJamSongLoad(normalisedSongs[clampedStartIndex], input.progress, input.adoptCurrentLayout);
    pendingSongTape.current = input.source === 'song-manager' && !input.adoptCurrentLayout
      ? { token: jamSongLoadTokenRef.current, tape: normalisedSongs[clampedStartIndex].tape ?? null } : null;
    setCurrentView('jam');
  }, [requestJamSongLoad]);

  const handlePreparedJamSongNavigationChange = useCallback((
    activator: PreparedJamSongNavigationActivator | null,
  ) => {
    preparedJamSongNavigationRef.current = activator;
  }, []);

  const handleNavigateJamSongChain = useCallback((direction: 'previous' | 'next') => {
    const moved = moveJamSongChain(jamSongChainRef.current, direction);
    if (!moved) {
      return;
    }
    const navigationToken = jamSongNavigationTokenRef.current + 1;
    jamSongNavigationTokenRef.current = navigationToken;
    void (async () => {
      try {
        await preparedJamSongNavigationRef.current?.(moved.activeSong.id);
      } catch (error) {
        console.warn('Prepared setlist song switch failed', error);
      }
      if (navigationToken !== jamSongNavigationTokenRef.current) {
        return;
      }
      jamSongChainRef.current = moved.chain;
      setJamSongChain(moved.chain);
      requestJamSongLoad(moved.activeSong);
    })();
  }, [requestJamSongLoad]);

  useEffect(() => {
    jamSongChainRef.current = jamSongChain;
  }, [jamSongChain]);

  const handleJamSongUpdate = useCallback((update: JamSongUpdateRequest) => {
    const currentDraft = jamSongDraftRef.current
      ?? savedSongsRef.current.find((song) => song.id === update.songId)
      ?? null;
    if (currentDraft && currentDraft.id === update.songId) {
      const renamedDraft = typeof update.name === 'string'
        ? songWithUpdatedName(currentDraft, update.name)
        : currentDraft;
      const nextDeletedSlots = update.deletedSlots
        ? new Set(update.deletedSlots)
        : new Set(renamedDraft.deletedSlots);
      const nextDraft: SavedSong = {
        ...renamedDraft,
        tag: typeof update.tag === 'string' ? update.tag : renamedDraft.tag,
        color: typeof update.color === 'string' ? update.color : renamedDraft.color,
        tempo: update.tempo !== undefined ? update.tempo : renamedDraft.tempo,
        tempoSource: update.tempoSource ?? renamedDraft.tempoSource,
        timeSignatureNumerator: update.timeSignatureNumerator ?? renamedDraft.timeSignatureNumerator ?? 4,
        timeSignatureDenominator: update.timeSignatureDenominator ?? renamedDraft.timeSignatureDenominator ?? 4,
        countInBars: update.countInBars ?? renamedDraft.countInBars ?? 1,
        presets: update.presets
          ? update.presets.map((preset, index) => ({ ...preset, id: index + 1 }))
          : renamedDraft.presets.map((preset) => ({ ...preset })),
        deletedSlots: nextDeletedSlots,
        presetCount: typeof update.presetCount === 'number'
          ? update.presetCount
          : Math.max(0, 5 - nextDeletedSlots.size),
        defaultPresetSlot: resolveDefaultSongSlot(
          nextDeletedSlots,
          typeof update.defaultPresetSlot === 'number'
            ? update.defaultPresetSlot
            : renamedDraft.defaultPresetSlot,
        ),
      };
      jamSongDraftRef.current = nextDraft;
      setIsJamSongDirty(
        savedSongEditableSignature(nextDraft)
          !== savedSongEditableSignature(jamSongBaselineRef.current),
      );
    }

    setJamSongChain((current) => {
      if (!current) {
        return current;
      }
      return {
        ...current,
        songs: current.songs.map((song) => {
          if (song.id !== update.songId) {
            return song;
          }
          const nextDeletedSlots = update.deletedSlots
            ? new Set(update.deletedSlots)
            : new Set(song.deletedSlots);
          return {
            ...song,
            name: typeof update.name === 'string' ? update.name : song.name,
            tag: typeof update.tag === 'string' ? update.tag : song.tag,
            color: typeof update.color === 'string' ? update.color : song.color,
            tempo: update.tempo !== undefined ? update.tempo : song.tempo,
            tempoSource: update.tempoSource ?? song.tempoSource,
            timeSignatureNumerator: update.timeSignatureNumerator ?? song.timeSignatureNumerator ?? 4,
            timeSignatureDenominator: update.timeSignatureDenominator ?? song.timeSignatureDenominator ?? 4,
            countInBars: update.countInBars ?? song.countInBars ?? 1,
            presets: update.presets ? update.presets.map((preset) => ({ ...preset })) : song.presets,
            deletedSlots: nextDeletedSlots,
            defaultPresetSlot: resolveDefaultSongSlot(
              nextDeletedSlots,
              current.source === 'setlist' ? song.defaultPresetSlot
                : typeof update.defaultPresetSlot === 'number' ? update.defaultPresetSlot : song.defaultPresetSlot,
            ),
          };
        }),
      };
    });
  }, []);

  const handleJamSetlistUpdate = useCallback(async (update: JamSetlistUpdateRequest) => {
    setJamSongChain((current) => {
      if (!current || current.source !== 'setlist' || current.setlistId !== update.setlistId) {
        return current;
      }
      return {
        ...current,
        setlistName: update.name,
        setlistTag: update.tag,
        setlistColor: update.color,
      };
    });

    const api = await getApiClient();
    if (!api) {
      return;
    }
    const response = await api.loadSetlistLibrary();
    if (!response.ok || !Array.isArray(response.setlists)) {
      return;
    }
    const nextSetlists = response.setlists.map((entry) => {
      if (!isRecord(entry) || entry.id !== update.setlistId) {
        return entry;
      }
      return {
        ...entry,
        name: update.name,
        tag: update.tag || undefined,
        color: update.color,
      };
    });
    await api.saveSetlistLibrary(nextSetlists, { progressIntent: 'background' });
  }, [getApiClient]);

  const handlePresetDeletionCascade = useCallback((deletedPresetPath: string) => {
    const deletedPresetKey = normalisePresetPathKey(deletedPresetPath);
    if (!deletedPresetKey) {
      return;
    }

    setSavedSongs((current) => {
      let changed = false;
      const nextSongs = current.map((song) => {
        const cleaned = removePresetFromSongSlots(
          song.presets,
          new Set(song.deletedSlots),
          deletedPresetKey,
        );
        if (!cleaned.changed) {
          return song;
        }

        changed = true;
        return {
          ...song,
          presets: cleaned.presets,
          deletedSlots: cleaned.deletedSlots,
          presetCount: Math.max(0, 5 - cleaned.deletedSlots.size),
          defaultPresetSlot: resolveDefaultSongSlot(cleaned.deletedSlots, song.defaultPresetSlot),
        };
      });

      return changed ? nextSongs : current;
    });

    let activeSongToReload: JamChainSong | null = null;
    setJamSongChain((current) => {
      if (!current) {
        return current;
      }

      let changed = false;
      const nextSongs = current.songs.map((song) => {
        const cleaned = removePresetFromSongSlots(
          song.presets,
          new Set(song.deletedSlots),
          deletedPresetKey,
        );
        if (!cleaned.changed) {
          return song;
        }

        changed = true;
        return {
          ...song,
          presets: cleaned.presets,
          deletedSlots: cleaned.deletedSlots,
          defaultPresetSlot: resolveDefaultSongSlot(cleaned.deletedSlots, song.defaultPresetSlot),
        };
      });

      if (!changed) {
        return current;
      }

      const activeSong = nextSongs[current.activeIndex];
      if (activeSong) {
        activeSongToReload = {
          ...activeSong,
          presets: activeSong.presets.map((preset) => ({ ...preset })),
          deletedSlots: new Set(activeSong.deletedSlots),
          defaultPresetSlot: resolveDefaultSongSlot(activeSong.deletedSlots, activeSong.defaultPresetSlot),
        };
      }

      return {
        ...current,
        songs: nextSongs,
      };
    });

    if (activeSongToReload) {
      requestJamSongLoad(activeSongToReload);
    }

    const hasActiveJamSlotMatch = jamPresetsRef.current.some((preset) => {
      const presetKey = normalisePresetPathKey(preset.path);
      return Boolean(presetKey && presetKey === deletedPresetKey);
    });
    if (hasActiveJamSlotMatch) {
      const token = jamPresetDeletionTokenRef.current + 1;
      jamPresetDeletionTokenRef.current = token;
      setJamPresetDeletionRequest({
        token,
        presetPath: deletedPresetPath,
      });
    }
  }, [requestJamSongLoad]);

  const handleSongManagerActivate = useCallback((song: {
    id: string;
    name: string;
    artist?: string;
    tag?: string;
    color?: string;
    presets: { id: number; name: string; description: string; color: string; path?: string; footswitchMode?: JamFootswitchMode; utilityAction?: JamUtilityAction }[];
    deletedSlots: Set<number>;
    defaultPresetSlot?: number;
    tape?: SongTapeAttachment;
    tempo?: number | null;
    tempoSource?: 'unset' | 'auto' | 'manual';
    timeSignatureNumerator?: number;
    timeSignatureDenominator?: number;
    countInBars?: number;
  }) => {
    startJamSongChain({
      source: 'song-manager',
      songs: [{
        id: song.id,
        name: song.name,
        artist: song.artist,
        tag: song.tag,
        color: song.color,
        presets: song.presets,
        deletedSlots: new Set(song.deletedSlots),
        defaultPresetSlot: song.defaultPresetSlot,
        tape: song.tape,
        tempo: song.tempo,
        tempoSource: song.tempoSource,
        timeSignatureNumerator: song.timeSignatureNumerator,
        timeSignatureDenominator: song.timeSignatureDenominator,
        countInBars: song.countInBars,
      }],
      startIndex: 0,
    });
  }, [startJamSongChain]);

  const handlePlaySetlistInJam = useCallback((request: SetlistJamPlayRequest) => {
    startJamSongChain({
      source: 'setlist',
      setlistId: request.setlistId,
      setlistName: request.setlistName,
      setlistTag: request.setlistTag,
      setlistColor: request.setlistColor,
      progress: {
        label: 'Loading Setlist',
        detail: request.setlistName
          ? `Preparing ${request.setlistName}…`
          : 'Preparing your setlist…',
      },
      songs: request.songs.map((song) => ({
        id: song.id,
        name: song.name,
        artist: song.artist,
        tag: song.tag,
        color: song.color,
        presets: song.presets,
        deletedSlots: new Set(song.deletedSlots),
        defaultPresetSlot: song.defaultPresetSlot,
        tape: song.tape,
        tempo: song.tempo,
        tempoSource: song.tempoSource,
        timeSignatureNumerator: song.timeSignatureNumerator,
        timeSignatureDenominator: song.timeSignatureDenominator,
        countInBars: song.countInBars,
      })),
      startIndex: request.startIndex,
    });
  }, [startJamSongChain]);

  const handleSongManagerSetlistPlay = useCallback((request: SongManagerSetlistPlayRequest) => {
    handlePlaySetlistInJam({
      source: 'setlist',
      setlistId: request.setlistId,
      setlistName: request.setlistName,
      startIndex: request.startIndex,
      songs: request.songs.map((song) => ({
        id: song.id,
        name: song.name,
        artist: song.artist,
        tag: song.tag,
        color: song.color,
        presets: song.presets.map((preset) => ({ ...preset })),
        deletedSlots: new Set(song.deletedSlots),
        defaultPresetSlot: song.defaultPresetSlot,
        tape: song.tape,
        tempo: song.tempo,
        tempoSource: song.tempoSource,
        timeSignatureNumerator: song.timeSignatureNumerator,
        timeSignatureDenominator: song.timeSignatureDenominator,
        countInBars: song.countInBars,
      })),
    });
  }, [handlePlaySetlistInJam]);

  const activateJamPresetFromMidi = useCallback((slotId: number) => {
    const activate = () => {
      const handler = (window as any).__jamActivatePresetHandler;
      if (typeof handler === 'function') {
        handler(slotId);
      }
    };

    if (currentViewRef.current !== 'jam') {
      setCurrentView('jam');
      window.setTimeout(activate, 80);
      return;
    }

    activate();
  }, []);

  const handleCreateJamSong = useCallback(async (settings: {
    name: string;
    tag: string;
    color: string;
  }): Promise<boolean> => {
    const name = settings.name.trim();
    if (!name || jamDeletedSlotsRef.current.size >= 5 || isSavingSong) {
      return false;
    }

    setIsSavingSong(true);
    try {
      const songId = `song-${Date.now()}`;
      const tape = await saveCurrentTapeSessionForSong(songId, name).catch((error) => {
        console.warn('Song save tape capture failed', error);
        return null;
      });
      const newSong = normaliseSavedSong({
        id: songId,
        name,
        artist: '',
        notes: '',
        color: settings.color,
        tag: settings.tag.trim() || undefined,
        presets: jamPresetsRef.current.map((preset, index) => ({
          id: index + 1,
          name: preset.name,
          description: preset.description,
          color: preset.color,
          path: preset.path,
          footswitchMode: normaliseJamFootswitchMode(preset.footswitchMode),
          utilityAction: preset.utilityAction,
        })),
        deletedSlots: Array.from(jamDeletedSlotsRef.current),
        createdAt: new Date().toISOString(),
        relativePath: `${slugifyName(name)}.json`,
        defaultPresetSlot: resolveDefaultSongSlot(jamDeletedSlotsRef.current),
        tape: tape ?? undefined,
        tempo: null,
        tempoSource: 'unset',
        timeSignatureNumerator: 4,
        timeSignatureDenominator: 4,
        countInBars: 1,
      }, savedSongsRef.current.length);
      if (!newSong) {
        return false;
      }

      const persistedSongs = await persistSongLibraryNow(
        [...savedSongsRef.current, newSong],
        'manual',
      );
      if (!persistedSongs) {
        return false;
      }
      const persistedSong = persistedSongs.find((song) => song.id === newSong.id) ?? newSong;
      startJamSongChain({
        source: 'song-manager',
        songs: [cloneSavedSong(persistedSong)],
        adoptCurrentLayout: true,
        startIndex: 0,
      });
      return true;
    } finally {
      setIsSavingSong(false);
    }
  }, [isSavingSong, persistSongLibraryNow, startJamSongChain]);

  const handleSaveActiveJamSong = useCallback(async (nameOverride?: string): Promise<boolean> => {
    const currentDraft = jamSongDraftRef.current;
    if (!currentDraft || isSavingSong) {
      return false;
    }

    setIsSavingSong(true);
    try {
      const nextDraft = typeof nameOverride === 'string'
        ? songWithUpdatedName(currentDraft, nameOverride)
        : cloneSavedSong(currentDraft);
      const tape = await saveCurrentTapeSessionForSong(nextDraft.id, nextDraft.name).catch((error) => {
        console.warn('Song save tape capture failed', error);
        return undefined;
      });
      const songToSave: SavedSong = {
        ...nextDraft,
        tape: tape === undefined ? nextDraft.tape : tape ?? undefined,
        presetCount: Math.max(0, 5 - nextDraft.deletedSlots.size),
      };
      const nextSongs = savedSongsRef.current.some((song) => song.id === songToSave.id)
        ? savedSongsRef.current.map((song) => (
            song.id === songToSave.id ? songToSave : song
          ))
        : [...savedSongsRef.current, songToSave];
      const persistedSongs = await persistSongLibraryNow(nextSongs, 'manual');
      if (!persistedSongs) {
        return false;
      }

      const persistedSong = persistedSongs.find((song) => song.id === songToSave.id) ?? songToSave;
      jamSongBaselineRef.current = cloneSavedSong(persistedSong);
      jamSongDraftRef.current = cloneSavedSong(persistedSong);
      setIsJamSongDirty(false);
      setJamSongChain((current) => current
        ? {
            ...current,
            songs: current.songs.map((song) => song.id === persistedSong.id
              ? {
                  ...song,
                  name: persistedSong.name,
                  tag: persistedSong.tag,
                  color: persistedSong.color,
                  presets: persistedSong.presets.map((preset) => ({ ...preset })),
                  deletedSlots: new Set(persistedSong.deletedSlots),
                  defaultPresetSlot: resolveDefaultSongSlot(
                    persistedSong.deletedSlots,
                    current.source === 'setlist' ? song.defaultPresetSlot : persistedSong.defaultPresetSlot,
                  ),
                  tape: persistedSong.tape,
                  tempo: persistedSong.tempo,
                  tempoSource: persistedSong.tempoSource,
                  timeSignatureNumerator: persistedSong.timeSignatureNumerator,
                  timeSignatureDenominator: persistedSong.timeSignatureDenominator,
                  countInBars: persistedSong.countInBars,
                }
              : song),
          }
        : current);
      return true;
    } finally {
      setIsSavingSong(false);
    }
  }, [isSavingSong, persistSongLibraryNow]);

  const resetJamSongSession = useCallback(() => {
    setIsBlankJamSession(true);
    jamSongNavigationTokenRef.current += 1;
    jamSongChainRef.current = null;
    setJamSongChain(null);
    jamSongBaselineRef.current = null;
    jamSongDraftRef.current = null;
    jamLayoutBaselineRef.current = null;
    jamPresetsRef.current = [];
    jamDeletedSlotsRef.current = new Set([1, 2, 3, 4, 5]);
    setJamSongLoadRequest(null);
    setJamPresetAssignment(null);
    jamPresetAssignmentRef.current = null;
    setJamExternalPresetLoadRequest(null);
    setJamRuntimeResumeSelection(null);
    setActiveJamPresetNavbarState(null);
    setJamLedRuntimeState({ presets: [], deletedSlots: new Set([1, 2, 3, 4, 5]) });
    setIsJamSongDirty(false);
    setPendingJamExitTarget(null);
    setJamExitPromptError('');
    jamBlankSongTokenRef.current += 1;
    setJamBlankSongRequest({ token: jamBlankSongTokenRef.current });
    void applySongTapeAttachment(null).catch((error) => {
      console.warn('Blank song tape reset failed', error);
    });
  }, []);

  const closeForNamMode = useCallback(async (mode: NamMode) => {
    if (modeExitRunning.current) return;
    modeExitRunning.current = true;
    setModeExit({ mode });
    try {
      const api = await getApiClient();
      const response = await api?.runSystemAction('close', mode);
      if (!response?.ok || !response.isRunning) throw new Error(response?.error || response?.message || 'Houston could not return to Launchpad.');
    } catch (reason) {
      modeExitRunning.current = false;
      setModeExit({ mode, error: reason instanceof Error ? reason.message : 'Houston could not return to Launchpad.' });
    }
  }, [getApiClient]);

  const completeJamExit = useCallback((target: NonNullable<typeof pendingJamExitTarget>) => {
    setPendingJamExitTarget(null);
    setJamExitPromptError('');
    setOpenQuickControl(null);
    setIsManageModeActive(false);
    if (typeof target === 'object') {
      void closeForNamMode(target.namMode);
      return;
    }
    if (target === 'settings') {
      openSettingsHome();
      return;
    }
    openManagerHome();
  }, [closeForNamMode, openManagerHome, openSettingsHome]);

  const requestJamExit = useCallback((target: 'home' | 'settings') => {
    if (currentViewRef.current === 'jam' && isJamSongDirty) {
      setJamExitSongName(jamSongDraftRef.current?.name ?? 'New Song');
      setJamExitPromptError('');
      setPendingJamExitTarget(target);
      setOpenQuickControl(null);
      return;
    }
    completeJamExit(target);
  }, [completeJamExit, isJamSongDirty]);

  const handleDiscardJamSongAndExit = useCallback(() => {
    if (!pendingJamExitTarget) {
      return;
    }
    const target = pendingJamExitTarget;
    const baseline = jamSongBaselineRef.current;
    if (baseline) {
      setJamSongChain((current) => current ? {
        ...current,
        songs: current.songs.map((song) => song.id === baseline.id ? {
          ...song,
          ...cloneSavedSong(baseline),
          defaultPresetSlot: current.source === 'setlist' ? song.defaultPresetSlot : baseline.defaultPresetSlot,
        } : song),
      } : current);
      requestJamSongLoad({
        ...baseline,
        presets: baseline.presets.map((preset) => ({ ...preset })),
        deletedSlots: new Set(baseline.deletedSlots),
      });
    } else {
      resetJamSongSession();
    }
    completeJamExit(target);
  }, [completeJamExit, pendingJamExitTarget, requestJamSongLoad, resetJamSongSession]);

  const handleSaveJamSongAndExit = useCallback(async () => {
    if (!pendingJamExitTarget || !jamExitSongName.trim() || isSavingSong) {
      return;
    }
    const target = pendingJamExitTarget;
    setJamExitPromptError('');
    try {
      const existingSong = songWithMatchingLibraryName(
        savedSongsRef.current,
        jamExitSongName,
        jamSongDraftRef.current?.id,
      );
      if (existingSong) {
        setJamExitPromptError(`A song named “${existingSong.name}” already exists in your library. Choose a different name.`);
        return;
      }
      const firstActivePreset = jamPresetsRef.current.find((preset) => !jamDeletedSlotsRef.current.has(preset.id));
      const saved = jamSongDraftRef.current
        ? await handleSaveActiveJamSong(jamExitSongName)
        : await handleCreateJamSong({
            name: jamExitSongName,
            tag: '',
            color: normaliseHexColor(firstActivePreset?.color, paletteColor('song', savedSongsRef.current.length)),
          });
      if (saved) {
        completeJamExit(target);
      } else {
        setJamExitPromptError('Unable to save song. Please try again.');
      }
    } catch (error) {
      setJamExitPromptError(error instanceof Error ? error.message : 'Unable to save song. Please try again.');
    }
  }, [completeJamExit, handleCreateJamSong, handleSaveActiveJamSong, isSavingSong, jamExitSongName, pendingJamExitTarget]);

  const invokeCurrentPageSave = useCallback(() => {
    const view = currentViewRef.current;
    if (view === 'jam') {
      const handler = (window as any).__jamSaveSongHandler;
      if (typeof handler === 'function') {
        handler();
      }
      return;
    }
    if (view === 'preset-editor' && typeof (window as any).__presetEditorSaveHandler === 'function') {
      (window as any).__presetEditorSaveHandler();
      return;
    }
    const mixerSaveHandler = mixerContextRef.current.onSave;
    if (isMixerOpen && typeof mixerSaveHandler === 'function') {
      const mixerState = {
        channels: mixerContextRef.current.channels ?? [],
        globalMuteEnabled: mixerContextRef.current.globalMuteEnabled ?? false,
        busBPhaseInvertEnabled: mixerContextRef.current.busBPhaseInvertEnabled ?? false,
        expressionAssignments: mixerContextRef.current.expressionAssignments ?? {},
      };
      void mixerSaveHandler(mixerState);
    }
  }, [isMixerOpen]);

  const publishMidiExpressionValue = useCallback((value: number) => {
    const value127 = Math.max(0, Math.min(127, Math.round(value)));
    window.dispatchEvent(new CustomEvent(MIDI_EXPRESSION_EVENT, {
      detail: {
        pedal: 'bt',
        expressionId: 'EXPBT',
        name: 'MIDI',
        value: value127,
        rawValue: value127,
        line: `BT MIDI CC0 ${value127}`,
        timestamp: Date.now(),
      },
    }));
  }, []);

  const publishMidiFootswitchEvent = useCallback((switchIndex: number, pressed: boolean) => {
    const switchId = switchIndex + 1;
    const key = FOOTSWITCH_NUMBER_KEYS[switchIndex];
    if (!key || switchId < 1 || switchId > 5) {
      return;
    }
    const action = pressed ? 'PRESS' : 'RELEASE';
    publishLocalFootswitchRuntimeEvent({
      switchId,
      switch: switchId,
      name: `FSW${switchId}`,
      action,
      pressed,
      edge: action,
      source: 'midi',
      line: `MIDI Footswitch ${switchId} ${action}`,
      key,
      timestamp: Date.now(),
    });
  }, []);

  const playSetlistLibraryEntry = useCallback((targetSetlist: Record<string, unknown>) => {
    const rawSongs = Array.isArray(targetSetlist.currentSetlistSongs)
      ? targetSetlist.currentSetlistSongs
      : [];
    const songs = rawSongs
      .map((rawSong): JamChainSong | null => {
        if (!isRecord(rawSong)) {
          return null;
        }
        const songId = typeof rawSong.songId === 'string' && rawSong.songId.trim()
          ? rawSong.songId.trim()
          : typeof rawSong.id === 'string'
            ? rawSong.id
            : '';
        const songName = typeof rawSong.name === 'string' ? rawSong.name : '';
        const savedSong = savedSongsRef.current.find((song) => (
          songId ? song.id === songId : songName && song.name === songName
        ));
        if (!savedSong) {
          return null;
        }
        const requestedDefaultSlot = typeof rawSong.defaultPresetSlot === 'number'
          ? rawSong.defaultPresetSlot
          : savedSong.defaultPresetSlot;
        const deletedSlots = new Set(savedSong.deletedSlots);
        return {
          id: savedSong.id,
          name: savedSong.name,
          artist: savedSong.artist,
          tag: savedSong.tag,
          color: savedSong.color,
          presets: savedSong.presets.map((preset) => ({ ...preset })),
          deletedSlots,
          defaultPresetSlot: resolveDefaultSongSlot(deletedSlots, requestedDefaultSlot),
          tape: savedSong.tape,
          tempo: savedSong.tempo,
          tempoSource: savedSong.tempoSource,
          timeSignatureNumerator: savedSong.timeSignatureNumerator,
          timeSignatureDenominator: savedSong.timeSignatureDenominator,
          countInBars: savedSong.countInBars,
        };
      })
      .filter((song): song is JamChainSong => song !== null);

    if (songs.length === 0 || songs.length !== rawSongs.length) {
      return false;
    }

    startJamSongChain({
      source: 'setlist',
      setlistId: typeof targetSetlist.id === 'string' ? targetSetlist.id : undefined,
      setlistName: typeof targetSetlist.name === 'string' ? targetSetlist.name : undefined,
      setlistTag: typeof targetSetlist.tag === 'string' ? targetSetlist.tag : undefined,
      setlistColor: typeof targetSetlist.color === 'string' ? targetSetlist.color : undefined,
      progress: {
        label: 'Loading Setlist',
        detail: typeof targetSetlist.name === 'string' && targetSetlist.name.trim()
          ? `Preparing ${targetSetlist.name}…`
          : 'Preparing your setlist…',
      },
      songs,
      startIndex: 0,
    });
    return true;
  }, [startJamSongChain]);

  const handleHomeSetlistOpen = useCallback(async (setlistId: string) => {
    const progressToken = showAppProgress({
      label: 'Preparing Setlist',
      detail: 'Finding your setlist…',
      progress: null,
      tone: 'loading',
    });
    await waitForAppProgressPaint();

    try {
      const api = await getApiClient();
      if (!api) {
        hideAppProgress(progressToken);
        return;
      }

      const response = await api.loadSetlistLibrary();
      if (!response.ok || !Array.isArray(response.setlists)) {
        hideAppProgress(progressToken);
        return;
      }

      const targetSetlist = response.setlists.find((candidate) => (
        isRecord(candidate) && candidate.id === setlistId
      ));
      if (!isRecord(targetSetlist) || !playSetlistLibraryEntry(targetSetlist)) {
        hideAppProgress(progressToken);
      }
    } catch {
      hideAppProgress(progressToken);
    }
  }, [getApiClient, playSetlistLibraryEntry]);

  const loadSetlistFromMidi = useCallback(async (entry: MidiMapEntry) => {
    const api = await getApiClient();
    if (!api) {
      return;
    }

    const response = await api.loadSetlistLibrary();
    if (!response.ok || !Array.isArray(response.setlists)) {
      return;
    }

    const targetPath = normalisePathMatch(entry.targetPath);
    const targetSetlist = response.setlists.find((candidate) => {
      if (!isRecord(candidate)) {
        return false;
      }
      const candidatePath = normalisePathMatch(candidate.path ?? candidate.relativePath);
      const candidateId = typeof candidate.id === 'string' ? candidate.id : '';
      const candidateName = typeof candidate.name === 'string' ? candidate.name : '';
      return (
        (targetPath && candidatePath === targetPath) ||
        (entry.targetId && candidateId === entry.targetId) ||
        (entry.targetName && candidateName === entry.targetName)
      );
    });
    if (isRecord(targetSetlist)) playSetlistLibraryEntry(targetSetlist);
  }, [getApiClient, playSetlistLibraryEntry]);

  const handleMidiRuntimeEvent = useCallback((event: MidiRuntimeEvent) => {
    if (currentViewRef.current === 'capture' || midiInModeRef.current === 'off') {
      return;
    }

    const channel = midiEventChannel(event);
    if (channel !== midiInChannelRef.current) {
      return;
    }

    const program = midiProgramChangeValue(event);
    if (program !== null) {
      const entry = midiMapEntryForProgram(midiMapEntriesRef.current, program);
      if (!entry) {
        return;
      }

      switch (entry.action) {
        case 'toggle_tuner':
          if (currentViewRef.current === 'tuner-fullscreen') {
            if (fullScreenTunerReturnState) {
              restorePluginReturnState(fullScreenTunerReturnState);
            } else {
              setCurrentView('jam');
            }
            setFullScreenTunerReturnState(null);
            return;
          }
          // Route MIDI through the same preference-aware entry point used by
          // on-screen tuner controls. In fullscreen mode this also snapshots
          // the current view, so Back returns to (for example) Preset Editor.
          handleTunerToggle();
          return;
        case 'activate_jam_preset':
          {
            const slotId = midiEntryTargetIndex(entry, program);
            if (slotId >= 1 && slotId <= 5) {
              activateJamPresetFromMidi(slotId);
            }
          }
          return;
        case 'footswitch_press':
          publishMidiFootswitchEvent(midiEntryTargetIndex(entry, program - 6), true);
          return;
        case 'footswitch_release':
          publishMidiFootswitchEvent(midiEntryTargetIndex(entry, program - 11), false);
          return;
        case 'footswitch': {
          const switchIndex = midiEntryTargetIndex(entry, program - 6);
          const key = FOOTSWITCH_NUMBER_KEYS[switchIndex];
          if (key) {
            dispatchSyntheticFootswitchKey(key);
          }
          return;
        }
        case 'toggle_recorder':
          if (currentViewRef.current !== 'jam') {
            setCurrentView('jam');
          }
          if (openQuickControl === 'recorder8') {
            if (recorderUsesPresetSlots) openRecorderOverlay();
            else closeRecorderOverlay();
          } else {
            void showRecorderRoutingWarning().then((blocked) => {
              if (!blocked) {
                openRecorderOverlay();
              }
            });
          }
          return;
        case 'remove_jam_preset': {
          const slotId = midiEntryTargetIndex(entry, program - 16);
          if (slotId < 1 || slotId > 5) {
            return;
          }
          const presetPath = jamPresetsRef.current[slotId - 1]?.path;
          if (!presetPath) {
            return;
          }
          const nextToken = jamPresetDeletionTokenRef.current + 1;
          jamPresetDeletionTokenRef.current = nextToken;
          setCurrentView('jam');
          setJamPresetDeletionRequest({
            token: nextToken,
            presetPath,
          });
          return;
        }
        case 'assign_active_preset_to_slot': {
          const slotId = midiEntryTargetIndex(entry, program - 21);
          if (slotId < 1 || slotId > 5) {
            return;
          }
          const assign = () => {
            const handler = (window as any).__jamAssignActivePresetToSlotHandler;
            if (typeof handler === 'function') {
              handler(slotId);
            }
          };
          if (currentViewRef.current !== 'jam') {
            setCurrentView('jam');
            window.setTimeout(assign, 80);
          } else {
            assign();
          }
          return;
        }
        case 'toggle_global_loop_bypass':
        case 'toggle_loop_bypass':
        case 'toggle_virtual_loop_bypass':
        case 'toggle_virtual_amp_stage': {
          const presetEditorHandler = (window as any).__presetEditorMidiBypassHandler;
          const virtualLoopHandler = (window as any).__virtualLoopMidiBypassHandler;
          const handler = typeof virtualLoopHandler === 'function'
            ? virtualLoopHandler
            : typeof presetEditorHandler === 'function'
              ? presetEditorHandler
              : null;
          if (handler) {
            handler({ action: entry.action, value: midiEntryTargetIndex(entry, 0) });
          }
          return;
        }
        case 'go_to_jam':
          setCurrentView('jam');
          setOpenQuickControl(null);
          return;
        case 'go_to_active_preset_editor': {
          const slotId = activeJamPresetNavbarState?.slotId;
          const preset = typeof slotId === 'number'
            ? jamPresetsRef.current.find((candidate) => candidate.id === slotId)
            : null;
          handleJamEditPreset({
            slotId: slotId ?? undefined,
            presetPath: preset?.path ?? activeJamPresetNavbarState?.path,
            preferredColor: preset?.color ?? activeJamPresetNavbarState?.color,
          });
          return;
        }
        case 'go_to_carousel':
          setPresetManagerPage('home');
          setIsManageModeActive(false);
          setOpenQuickControl(null);
          setCurrentView('presets');
          return;
        case 'go_to_mixer':
          setOpenQuickControl(null);
          if (currentViewRef.current === 'preset-editor') {
            if (!isMixerOpen) openPresetMixerRef.current?.();
            return;
          }
          if (currentViewRef.current !== 'jam') {
            setCurrentView('jam');
          }
          setIsMixerOpen(true);
          return;
        case 'save_current_page':
          invokeCurrentPageSave();
          return;
        default:
          return;
      }
    }

    const controlChange = midiControlChangeValue(event);
    if (!controlChange) {
      return;
    }

    const entry = midiMapEntryForControlChange(midiMapEntriesRef.current, controlChange.controller, controlChange.value);
    if (!entry) {
      return;
    }

    switch (entry.action) {
      case 'load_song': {
        const targetPath = normalisePathMatch(entry.targetPath);
        const targetSong = savedSongsRef.current.find((song) => (
          (targetPath && normalisePathMatch(song.path) === targetPath) ||
          (entry.targetId && song.id === entry.targetId) ||
          (entry.targetName && song.name === entry.targetName)
        ));
        if (!targetSong) {
          return;
        }

        startJamSongChain({
          source: 'song-manager',
          songs: [{
            id: targetSong.id,
            name: targetSong.name,
            artist: targetSong.artist,
            tag: targetSong.tag,
            color: targetSong.color,
            presets: targetSong.presets.map((preset) => ({ ...preset })),
            deletedSlots: new Set(targetSong.deletedSlots),
            defaultPresetSlot: targetSong.defaultPresetSlot,
            tape: targetSong.tape,
            tempo: targetSong.tempo,
            tempoSource: targetSong.tempoSource,
            timeSignatureNumerator: targetSong.timeSignatureNumerator,
            timeSignatureDenominator: targetSong.timeSignatureDenominator,
            countInBars: targetSong.countInBars,
          }],
          startIndex: 0,
        });
        return;
      }
      case 'load_preset': {
        if (!entry.targetPath) {
          return;
        }
        handlePresetManagerActivate({
          path: entry.targetPath,
          name: entry.targetName || entry.label || `Preset ${entry.targetIndex ?? ''}`.trim(),
          color: paletteColor('preset', Math.max(0, (entry.targetIndex ?? 1) - 1)),
          tag: '',
        }, 'midi');
        return;
      }
      case 'load_setlist':
        void loadSetlistFromMidi(entry);
        return;
      case 'set_selected_parameter':
        publishMidiExpressionValue(midiEntryTargetIndex(entry, controlChange.value));
        return;
      case 'go_to_jam':
        setCurrentView('jam');
        setOpenQuickControl(null);
        return;
      default:
        return;
    }
  }, [
    activateJamPresetFromMidi,
    activeJamPresetNavbarState,
    handlePresetManagerActivate,
    fullScreenTunerReturnState,
    handleJamEditPreset,
    handleTunerToggle,
    invokeCurrentPageSave,
    isMixerOpen,
    loadSetlistFromMidi,
    publishMidiExpressionValue,
    publishMidiFootswitchEvent,
    restorePluginReturnState,
    closeRecorderOverlay,
    recorderUsesPresetSlots,
    openRecorderOverlay,
    openQuickControl,
    showRecorderRoutingWarning,
    startJamSongChain,
  ]);

  const handlePresetEditorBack = useCallback((options?: { restorePreviousRuntime?: boolean; namMode?: NamMode }) => {
    setIsMidiPageOpen(false);
    if (presetEditorReturnView === 'jam' && options?.restorePreviousRuntime === true) {
      // Jam remains mounted behind the editor. A null resume selection cannot
      // invalidate its last-applied marker; request an explicit saved recall.
      jamPresetReloadTokenRef.current += 1;
      setJamPresetReloadRequest({ token: jamPresetReloadTokenRef.current });
    }
    const savedAssignment = jamPresetAssignmentRef.current;
    const savedLibraryPreset = (
      presetEditorReturnView === 'presets' && options?.restorePreviousRuntime !== true
    )
      ? presetEditorSavedLibraryPresetRef.current
      : null;
    const shouldReuseEditorRuntime = (
      savedAssignment?.runtimeAlreadyApplied !== false
      && presetEditorReturnView === 'jam'
      && options?.restorePreviousRuntime !== true
    );
    const runtimeSelection = shouldReuseEditorRuntime && savedAssignment
      ? {
          songRoutingApplied: true,
          slotId: savedAssignment.slotId,
          path: savedAssignment.presetPath,
        }
      : shouldReuseEditorRuntime && activeJamPresetNavbarState?.path
        ? {
            songRoutingApplied: true,
            slotId: activeJamPresetNavbarState.slotId,
            path: activeJamPresetNavbarState.path,
          }
        : null;
    setJamRuntimeResumeSelection(runtimeSelection);
    setCurrentView(presetEditorReturnView);
    setActivePresetPath(null);
    setOpenPresetEditorAsBlank(false);
    setJamEditSlotId(null);
    setPresetEditorInitialColor(null);
    presetEditorSavedLibraryPresetRef.current = null;

    if (options?.namMode) {
      if (isJamSongDirty || savedAssignment) {
        setCurrentView('jam');
        setJamExitSongName(jamSongDraftRef.current?.name ?? 'New Song');
        setJamExitPromptError('');
        setPendingJamExitTarget({ namMode: options.namMode });
      } else {
        void closeForNamMode(options.namMode);
      }
      return;
    }
    if (savedLibraryPreset) {
      // A manager edit is equivalent to loading a library preset (for example
      // via MIDI). Jam handles this request without replacing any of its five
      // saved slots.
      void handlePresetManagerActivate(savedLibraryPreset, 'library',
        savedLibraryPreset.runtimeAlreadyApplied ? savedLibraryPreset.presetPayload : undefined);
    }
  }, [activeJamPresetNavbarState, closeForNamMode, handlePresetManagerActivate, isJamSongDirty, presetEditorReturnView]);

  const handleJamRuntimeResumeConsumed = useCallback(() => {
    setJamRuntimeResumeSelection(null);
  }, []);

  const handleJamPresetReloadApplied = useCallback((token: number) => {
    setJamPresetReloadRequest((current) => current?.token === token ? null : current);
  }, []);

  const handleNavigateToPedalboard = useCallback(() => {
    // Preserve the caller so Back can restore Home, Jam or the preset editor.
    setPedalboardReturnView(
      currentView === 'preset-editor'
        ? 'preset-editor'
        : currentView === 'jam'
          ? 'jam'
          : 'presets',
    );
    setPresetManagerModeRequest(null);
    setPresetManagerPage('home');
    setIsManageModeActive(false);
    setIsSettingsModeActive(false);
    setOpenQuickControl(null);
    setCurrentView('pedalboard');
  }, [currentView]);

  const handlePedalboardBack = useCallback(() => {
    const returnView = pedalboardReturnView ?? 'presets';
    if (returnView === 'jam') {
      setStompboxPedalboardRefreshToken((current) => current + 1);
    }
    setPedalboardReturnView(null);
    setCurrentView(returnView);
  }, [pedalboardReturnView]);

  const handlePedalboardNumberChange = useCallback((number: MyPedalboardNumber) => {
    setActiveMyPedalboardNumber(number);
    setActivePedalboardNumber(number);
  }, []);

  const handlePedalboardAdd = useCallback(() => {
    const number = addMyPedalboardTab();
    if (!number) {
      return;
    }
    setPedalboardNumbers(loadMyPedalboardNumbers());
    setActivePedalboardNumber(number);
  }, []);

  const handlePedalboardRename = useCallback((number: MyPedalboardNumber, name: string) => {
    if (renameMyPedalboardTab(number, name)) {
      setPedalboardNames(loadMyPedalboardNames());
    }
  }, []);

  const handlePedalboardRemoveRequest = useCallback(() => {
    if (pedalboardNumbers.length <= 1) {
      return;
    }
    setPendingPedalboardRemoval(activePedalboardNumber);
  }, [activePedalboardNumber, pedalboardNumbers.length]);

  const handlePedalboardRemoveConfirm = useCallback(() => {
    if (pendingPedalboardRemoval === null) {
      return;
    }
    const nextActiveNumber = removeMyPedalboardTab(pendingPedalboardRemoval);
    setPendingPedalboardRemoval(null);
    if (!nextActiveNumber) {
      return;
    }
    setPedalboardNumbers(loadMyPedalboardNumbers());
    setActivePedalboardNumber(nextActiveNumber);
  }, [pendingPedalboardRemoval]);

  const handleJamMixerOpen = useCallback((context: MixerContext) => {
    // A mixer context is a complete preset snapshot. Do not merge it with the
    // previous page's context: doing so retained editor-only availability and
    // callbacks when Jam Mode became active again.
    const nextContext = {
      ...context,
      loadPersistedState: false,
      persistRuntimeState: false,
    };
    mixerContextRef.current = nextContext;
    setMixerContext(nextContext);
  }, []);

  const handlePresetEditorMixerOpen = useCallback((context: MixerContext) => {
    const nextContext = {
      ...context,
      loadPersistedState: false,
      persistRuntimeState: false,
    };
    mixerContextRef.current = nextContext;
    setMixerContext(nextContext);
    setIsMixerOpen(true);
  }, []);

  const handleMixerCommit = useCallback((state: MixerStateSnapshot, _change: MixerCommitMeta) => {
    const current = mixerContextRef.current;
    if (current.onStateChange) {
      current.onStateChange(state);
    } else {
      current.onChange?.(state.channels);
    }
    const nextContext = {
      ...current,
      channels: state.channels,
      globalMuteEnabled: state.globalMuteEnabled,
      busBPhaseInvertEnabled: state.busBPhaseInvertEnabled,
      expressionAssignments: state.expressionAssignments,
    };
    mixerContextRef.current = nextContext;
    // Pointer previews never reach AppShell. Updating the authoritative
    // context here is therefore one bounded render per completed gesture and
    // keeps a subsequently reopened mixer from receiving stale channels.
    setMixerContext(nextContext);
  }, []);

  const handleJamPresetsChange = useCallback((presets: JamPreset[], deletedSlots: Set<number>) => {
    if (!jamSongDraftRef.current) {
      const signature = JSON.stringify(Array.from({ length: 5 }, (_, index) => {
        const slotId = index + 1;
        if (deletedSlots.has(slotId)) return null;
        const preset = presets.find((candidate) => candidate.id === slotId);
        return { path: preset?.path ?? '', footswitchMode: normaliseJamFootswitchMode(preset?.footswitchMode), utilityAction: preset?.utilityAction ?? null };
      }));
      // The first hydrated layout establishes the opening state. Subsequent
      // edits to an unnamed Jam need the same protection as named-song edits.
      jamLayoutBaselineRef.current ??= signature;
      setIsJamSongDirty(signature !== jamLayoutBaselineRef.current);
    }
    jamPresetsRef.current = presets;
    jamDeletedSlotsRef.current = deletedSlots;
    setJamLedRuntimeState({
      presets: presets.map((preset) => ({ ...preset })),
      deletedSlots: new Set(deletedSlots),
    });
  }, []);

  const openPresetManagerMode = useCallback((mode: 'preset' | 'song' | 'effect') => {
    setPresetManagerModeRequest((current) => ({
      token: (current?.token ?? 0) + 1,
      mode,
    }));
    setActiveManagePage(mode === 'song' ? 'song' : 'preset');
    setPresetManagerPage(mode);
    setCurrentView('presets');
  }, []);

  const handleManageSetlistOpen = useCallback(() => {
    setActiveManagePage('setlist');
    setPresetManagerPage('home');
    setCurrentView('setlist');
    if (typeof (window as any).__setlistOpenManagerHandler === 'function') {
      (window as any).__setlistOpenManagerHandler();
    }
  }, []);

  const openFootswitchSettingsPanel = useCallback(() => {
    openSettingsPanel('footswitch');
  }, [openSettingsPanel]);

  const handleManagerHomeCreateSong = useCallback(() => {
    resetJamSongSession();
    setOpenQuickControl(null);
    setIsManageModeActive(false);
    setPresetManagerPage('home');
    setCurrentView('jam');
  }, [resetJamSongSession]);

  const handleManagerHomeCreateSetlist = useCallback(() => {
    setOpenQuickControl(null);
    setIsManageModeActive(true);
    setActiveManagePage('setlist');
    setPresetManagerPage('home');
    setCurrentView('setlist');
    setSetlistCreateRequestToken((current) => current + 1);
  }, []);

  const openCapture = () => {
    setCaptureTab(capture?.state?.unread ? 'gallery' : 'chain');
    setHomePopupOpen(false);
    setCurrentView('capture');
    void capture?.refresh();
  };

  const navigateFromHomePopup = (destination: HomeDestination) => {
    // The popup confirms leaving an editor before this callback can unmount it.
    if (currentView === 'preset-editor') handlePresetEditorBack({ restorePreviousRuntime: true });
    setOpenQuickControl(null);
    setIsMixerOpen(false);
    setIsSpectrumOpen(false);
    setMidiDevicesOpen(false);
    setJamHelpOpen(false);
    setIsSettingsModeActive(false);
    setIsManageModeActive(false);
    switch (destination) {
      case 'capture':
        openCapture();
        break;
      case 'pedalboard':
        handleNavigateToPedalboard();
        if (currentView === 'preset-editor') setPedalboardReturnView('presets');
        break;
      case 'song':
      case 'preset':
        setIsInSongManagerDetail(false);
        openPresetManagerMode(destination);
        break;
      case 'setlist':
        handleManageSetlistOpen();
        break;
      case 'tuner':
        handleTunerOpen();
        if (currentView === 'preset-editor') {
          const target = { ...snapshotPluginReturnState(), view: 'presets' as const, presetManagerPage: 'home' as const };
          setFullScreenTunerReturnState(target);
          setPluginReturnState(target);
        }
        break;
      case 'settings':
        openSettingsHome();
        break;
    }
  };

  const buildSetlistSelectionSignature = useCallback((request: SetlistSongActivationRequest | null): string => {
    if (!request) {
      return '';
    }

    return JSON.stringify({
      songId: request.songId,
      presetPath: request.presetPath,
      tapeSignature: request.tape?.signature ?? null,
    });
  }, []);

  const buildSetlistPluginSignature = useCallback((request: SetlistSongActivationRequest | null): string => {
    if (!request) {
      return '';
    }

    return JSON.stringify({
      songId: request.songId,
      tapeSignature: request.tape?.signature ?? null,
    });
  }, []);

  const applySetlistSongSelection = useCallback(async (
    request: SetlistSongActivationRequest,
    options: {
      signature: string;
      pluginSignature: string;
      summary: SongPluginOverwriteSummary;
      preserveTape?: boolean;
    },
  ) => {
    const preserveTape = options.preserveTape === true;
    const requestToken = setlistRuntimeApplyTokenRef.current + 1;
    setlistRuntimeApplyTokenRef.current = requestToken;
    setPendingSongOverwriteDialog(null);

    const api = await getApiClient();
    if (!api || requestToken !== setlistRuntimeApplyTokenRef.current) {
      return;
    }
    if (looperActiveRef.current) {
      const loaded = request.presetPath ? await api.loadPreset(request.presetPath) : null;
      if (requestToken !== setlistRuntimeApplyTokenRef.current) return;
      if (!loaded?.ok || !isRecord(loaded.preset)
        || !recorderEnabledFromPreset(loaded.preset)
        || recorderPresetWarnings('', firmwareRouteStateFromPresetPayload(loaded.preset), recorderVirtualOnly(loaded.preset)).length > 0) return;
    }

    if (!request.presetPath) {
      const deactivateResponse = await api.deactivatePresetScene('preset');
      if (requestToken !== setlistRuntimeApplyTokenRef.current) {
        return;
      }
      if (!deactivateResponse.ok) {
        console.warn('Setlist analogue mode failed', deactivateResponse.error ?? 'Unknown error');
        return;
      }
      const clearCtrlResponse = await api.setControlOutputs(false, false, 'preset');
      if (requestToken !== setlistRuntimeApplyTokenRef.current) {
        return;
      }
      if (!clearCtrlResponse.ok) {
        console.warn('Setlist CTRL output clear failed', clearCtrlResponse.error ?? 'Unknown error');
      }
    } else {
      const masterRouting = loadJamMasterRouting();
      const routingArgs = masterRouting.enabled || masterRouting.bypassAmpStacks ? [masterRouting] as const : [];
      let preparedSceneActivated = false;
      if (request.presetSlot !== null) {
        const preparedSignature = JSON.stringify({
          songId: request.songId,
          presetPaths: request.presetPaths,
          deletedSlots: request.deletedSlots,
        });
        if (
          !setlistPreparedScenesRef.current
          || setlistPreparedScenesRef.current.signature !== preparedSignature
        ) {
          const revision = setlistSceneRevision(preparedSignature);
          setlistPreparedScenesRef.current = {
            signature: preparedSignature,
            revision,
            promise: api.prepareSongScenes(
              request.songId,
              revision,
              request.presetPaths,
              request.deletedSlots,
            ),
          };
        }
        let preparedHandle = setlistPreparedScenesRef.current;
        const prepared = await preparedHandle.promise;
        if (requestToken !== setlistRuntimeApplyTokenRef.current) {
          return;
        }
        const readySlots = prepared.preparedSongScenes?.readySlots;
        if (prepared.ok && Array.isArray(readySlots) && readySlots.includes(request.presetSlot)) {
          let activationResponse = await api.activatePreparedSongScene(
            request.songId,
            preparedHandle.revision,
            request.presetSlot,
            'preset',
            ...routingArgs,
          );
          if (requestToken !== setlistRuntimeApplyTokenRef.current) {
            return;
          }
          if (preparedActivationNeedsRefresh(activationResponse)) {
            if (setlistPreparedScenesRef.current === preparedHandle) {
              setlistPreparedScenesRef.current = null;
            }
            const retryRevision = setlistSceneRevision(preparedSignature);
            const retryHandle = {
              signature: preparedSignature,
              revision: retryRevision,
              promise: api.prepareSongScenes(
                request.songId,
                retryRevision,
                request.presetPaths,
                request.deletedSlots,
              ),
            };
            setlistPreparedScenesRef.current = retryHandle;
            preparedHandle = retryHandle;
            const retryPrepared = await retryHandle.promise;
            if (requestToken !== setlistRuntimeApplyTokenRef.current) {
              return;
            }
            const retryReadySlots = retryPrepared.preparedSongScenes?.readySlots;
            if (
              retryPrepared.ok
              && Array.isArray(retryReadySlots)
              && retryReadySlots.includes(request.presetSlot)
            ) {
              activationResponse = await api.activatePreparedSongScene(
                request.songId,
                retryHandle.revision,
                request.presetSlot,
                'preset',
                ...routingArgs,
              );
              if (requestToken !== setlistRuntimeApplyTokenRef.current) {
                return;
              }
            }
          }
          if (!activationResponse.ok) {
            // A failed scene transaction leaves this compiled bank valid and
            // its pool resident. Keep it available so the next setlist action
            // can recover the guarded route without rewarming the whole song.
            console.warn('Prepared setlist scene activation failed', activationResponse.error ?? 'Unknown error');
            return;
          }
          if (activationResponse.superseded) {
            return;
          }
          preparedSceneActivated = true;
        }
      }

      if (!preparedSceneActivated) {
        const loadedPreset = await api.loadPreset(request.presetPath);
        if (requestToken !== setlistRuntimeApplyTokenRef.current) {
          return;
        }
        if (!loadedPreset.ok || !isRecord(loadedPreset.preset)) {
          console.warn('Setlist preset load failed', loadedPreset.error ?? 'Unknown error');
        } else {
        // Start external devices changing before the full preset scene is applied.
        const midiResponse = await api.sendPresetMidi(loadedPreset.preset, 'preset');
        if (!midiResponse.ok) {
          console.warn('Setlist preset MIDI send failed', midiResponse.error ?? 'Unknown error');
        }
        if (requestToken !== setlistRuntimeApplyTokenRef.current) {
          return;
        }

        const firmwareRoute = firmwareRouteStateFromPresetPayload(loadedPreset.preset);
        const virtualStacks = virtualStacksFromPresetPayload(loadedPreset.preset);
        const loadedMixerState = mixerStateFromPresetPayload(loadedPreset.preset);
        const poolSignature = JSON.stringify({
          songId: request.songId,
          presetPaths: request.presetPaths,
        });
        if (
          !setlistVirtualStackPoolRef.current ||
          setlistVirtualStackPoolRef.current.signature !== poolSignature
        ) {
          setlistVirtualStackPoolRef.current = {
            signature: poolSignature,
            promise: loadVirtualStackPool(api, request.presetPaths.filter(
              (path): path is string => typeof path === 'string' && Boolean(path.trim()),
            ), {
              path: request.presetPath,
              payload: loadedPreset.preset,
            }),
          };
        }
        const virtualStackPool = await setlistVirtualStackPoolRef.current.promise;
        if (requestToken !== setlistRuntimeApplyTokenRef.current) {
          return;
        }
        if (firmwareRoute) {
          const activationResponse = await api.activatePresetScene(
            withJamMasterRouting(firmwareRoute, masterRouting),
            virtualStacks,
            'preset',
            virtualStackPool,
            undefined,
            { mixer: loadedMixerState.expressionAssignments },
            presetFirmwareSettingsFromPayload(loadedPreset.preset),
            ...(masterRouting.bypassAmpStacks ? [masterRouting.bypassAmpStacks] as const : []),
          );
          if (!activationResponse.ok) {
            console.warn('Setlist preset activation failed', activationResponse.error ?? 'Unknown error');
            return;
          }
          if (activationResponse.superseded) {
            return;
          }
        }
        const controlOutputs = controlOutputStatesFromPresetPayload(loadedPreset.preset);
        const ctrlResponse = await api.setControlOutputs(controlOutputs[1], controlOutputs[2], 'preset');
        if (!ctrlResponse.ok) {
          console.warn('Setlist preset CTRL output apply failed', ctrlResponse.error ?? 'Unknown error');
        }
        }
      }
    }

    if (requestToken !== setlistRuntimeApplyTokenRef.current) {
      return;
    }

    if (!preserveTape) {
      try {
        if (request.tape) {
          await applySongTapeAttachment(request.tape);
        } else if (options.summary.tape) {
          await applySongTapeAttachment(null);
        }
      } catch (error) {
        if (requestToken === setlistRuntimeApplyTokenRef.current) {
          console.warn('Setlist tape restore failed', error);
        }
      }
    }

    if (requestToken !== setlistRuntimeApplyTokenRef.current) {
      return;
    }

    lastAppliedSetlistSelectionRef.current = options.signature;
    lastSetlistPluginDecisionRef.current = {
      signature: options.pluginSignature,
      preserveTape,
    };
  }, [getApiClient]);

  useEffect(() => {
    if (!setlistSongActivation) {
      lastAppliedSetlistSelectionRef.current = '';
      lastSetlistPluginDecisionRef.current = {
        signature: '',
        preserveTape: false,
        preserveSequencer: false,
      };
      setPendingSongOverwriteDialog(null);
      return;
    }

    const signature = buildSetlistSelectionSignature(setlistSongActivation);
    const pluginSignature = buildSetlistPluginSignature(setlistSongActivation);
    if (signature === lastAppliedSetlistSelectionRef.current) {
      return;
    }

    let cancelled = false;
    setPendingSongOverwriteDialog(null);

    (async () => {
      const rawSummary = await collectSongPluginOverwriteSummary({
        tape: setlistSongActivation.tape,
      });
      if (cancelled) {
        return;
      }

      const reusingPluginDecision = pluginSignature === lastSetlistPluginDecisionRef.current.signature;
      const preserveTape = reusingPluginDecision ? lastSetlistPluginDecisionRef.current.preserveTape : false;
      const summary = {
        tape: preserveTape ? false : rawSummary.tape,
      };

      if (summary.tape) {
        setPendingSongOverwriteDialog({
          request: setlistSongActivation,
          summary,
          signature,
          pluginSignature,
        });
        return;
      }

      await applySetlistSongSelection(setlistSongActivation, {
        signature,
        pluginSignature,
        summary,
        preserveTape,
      });
    })().catch((error) => {
      if (!cancelled) {
        console.warn('Setlist preset apply failed', error);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [applySetlistSongSelection, buildSetlistPluginSignature, buildSetlistSelectionSignature, setlistSongActivation]);

  const resolveFootswitchContext = useCallback((): FootswitchContext => {
    if (currentView === 'settings') {
      return 'settings';
    }

    if (currentView === 'jam') {
      if (samplePadsOpen) return 'jam-pads';
      if ((openQuickControl === 'recorder8' || isRecorderOpen) && !recorderUsesPresetSlots && !footswitchConfig.inverted) {
        return 'jam-recorder';
      }
      return 'jam';
    }

    if (currentView === 'presets') {
      return 'manager';
    }

    if (currentView === 'setlist' && !isInSetlistSongDetail) {
      return 'manager';
    }

    return 'other';
  }, [currentView, footswitchConfig.inverted, isInSetlistSongDetail, isRecorderOpen, openQuickControl, recorderUsesPresetSlots, samplePadsOpen]);

  const resolveFootswitchAction = useCallback((switchIndex: number, level: FootswitchLevel): FootswitchActionId => {
    if (switchIndex < 0 || switchIndex > 4) {
      return 'none';
    }

    const context = resolveFootswitchContext();

    if (context === 'jam-pads') return level === 0 ? 'sample_pad' : 'none';

    if ((context === 'jam' || context === 'jam-recorder') && stompboxState) {
      if (level === 1) return 'hold_stompbox';
      if (level === 0) return `toggle_stompbox_loop_${switchIndex + 1}` as FootswitchActionId;
      return 'none';
    }

    if (context === 'jam-recorder') {
      if (recorderTracksOpen) {
        if (switchIndex === 0 && level === 1) return 'recorder_track_page';
        if (level !== 0) return 'none';
        return switchIndex === 0 ? 'recorder_back' : 'recorder_select_and_mute';
      }
      if (switchIndex === 4 && level === 1) return 'recorder_next_empty';
      if (level !== 0) return 'none';
      const actions: FootswitchActionId[] = [
        'recorder_back', 'toggle_record', 'clear_recording_track', 'toggle_play_pause', 'recorder_tracks',
      ];
      return actions[switchIndex];
    }

    if (context === 'jam') {
      if (level === 0) {
        if (footswitchConfig.inverted) {
          const assignment = footswitchConfig.switches[switchIndex]?.invertAssignment
            ?? DEFAULT_INVERT_ASSIGNMENTS[switchIndex]
            ?? 'No Action';
          return actionForAssignment(assignment, switchIndex + 1);
        }
        if (jamPresetsRef.current[switchIndex]?.utilityAction && !jamDeletedSlotsRef.current.has(switchIndex + 1)) {
          return presetActionForSlot(switchIndex + 1);
        }
        if (activeJamPresetNavbarState?.slotId === switchIndex + 1) {
          return 'enable_footswitch_invert';
        }
        const assignment = footswitchConfig.switches[switchIndex]?.assignment ?? `Select Preset ${switchIndex + 1}`;
        return actionForAssignment(assignment, switchIndex + 1);
      }
      if (level === 1) {
        const assignment = footswitchConfig.switches[switchIndex]?.invertAssignment ?? 'No Action';
        return actionForAssignment(assignment, switchIndex + 1);
      }
      return 'none';
    }

    if (context === 'manager') {
      if (level === 0) {
        const managerTapActions: FootswitchActionId[] = [
          'manager_scroll_back',
          'manager_scroll_forward',
          'manager_select_left',
          'manager_select_middle',
          'manager_select_right',
        ];
        return managerTapActions[switchIndex] ?? 'none';
      }

      if (level === 1) {
        const managerReturnActions: FootswitchActionId[] = [
          'none',
          'return_to_jam',
          'return_to_jam',
          'return_to_jam',
          'none',
        ];
        return managerReturnActions[switchIndex] ?? 'none';
      }
    }

    if (context === 'settings' && activeSettingsPanel !== 'home') {
      if (switchIndex === 4 && level === 0) {
        return 'open_settings_home';
      }
      if (level !== 1) {
        return 'none';
      }

      const settingsHoldActions: FootswitchActionId[] = [
        'open_settings_setup',
        'open_settings_theme',
        'open_settings_setup',
        'none',
        'open_settings_home',
      ];
      return settingsHoldActions[switchIndex] ?? 'none';
    }

    return 'none';
  }, [
    activeJamPresetNavbarState?.slotId,
    activeSettingsPanel,
    footswitchConfig.inverted,
    footswitchConfig.switches,
    stompboxState,
    recorderTracksOpen,
    resolveFootswitchContext,
  ]);

  const logFootswitchEvent = useCallback((eventName: string, payload: Record<string, unknown> = {}) => {
    const context = resolveFootswitchContext();
    const enrichedPayload = {
      ...payload,
      context,
      view: currentView,
      quickControl: openQuickControl ?? null,
      holdDurationSeconds: footswitchConfig.holdDurationSeconds,
    };

    console.info('[footswitch]', eventName, enrichedPayload);
    void (async () => {
      const api = await getApiClient();
      if (!api) {
        return;
      }
      await api.reportTestEvent('footswitch_event', {
        eventName,
        ...enrichedPayload,
      });
    })();
  }, [
    currentView,
    footswitchConfig.holdDurationSeconds,
    getApiClient,
    openQuickControl,
    resolveFootswitchContext,
  ]);

  const runManagerAction = useCallback((action: FootswitchActionId): boolean => {
    const scope = findManagerScope(currentView, isInSetlistSongDetail);
    if (!scope) {
      return false;
    }

    // The Home cards handle their own footswitch navigation.
    if (scope.querySelector('[data-manager-footswitch-owner="true"]')) {
      return false;
    }

    const viewport = managerViewportFromScope(scope);
    if (!viewport) {
      return false;
    }

    if (action === 'manager_scroll_back' || action === 'manager_scroll_forward') {
      const direction = action === 'manager_scroll_back' ? -1 : 1;
      const step = managerScrollStep(scope);
      if (step <= 0) {
        return false;
      }
      viewport.scrollBy({
        left: direction * step * 3,
        behavior: 'smooth',
      });
      window.setTimeout(() => {
        updateManagerTargetAttributes(scope);
      }, 220);
      return true;
    }

    if (action === 'manager_select_left' || action === 'manager_select_middle' || action === 'manager_select_right') {
      const slot = action === 'manager_select_left' ? 3 : action === 'manager_select_middle' ? 4 : 5;
      const targets = managerTargetTiles(scope);
      const tile = targets[slot as ManagerSlot];
      if (!tile) {
        return false;
      }
      clickManagerPrimaryAction(tile);
      return true;
    }

    return false;
  }, [currentView, isInSetlistSongDetail]);

  const executeFootswitchAction = useCallback(async (
    action: FootswitchActionId,
    payload: {
      switchIndex: number;
      level: FootswitchLevel;
      sourceKey: string;
      source: 'press' | 'hold-threshold' | 'direct-key' | 'combo' | 'utility';
    },
  ) => {
    // Full-screen tuner follows the pedal convention: any footswitch exits it,
    // instead of requiring the assigned tuner hold action or invert menu.
    if (currentView === 'capture' || document.querySelector('[data-home-popup]')) return;
    const clearDialog = document.querySelector('[data-recorder-clear-dialog]');
    if (clearDialog) {
      if (payload.level === 0 && payload.source !== 'combo') {
        if (payload.switchIndex === 0) clearDialog.querySelector<HTMLButtonElement>('[data-recorder-cancel]')?.click();
        if (payload.switchIndex === 2) clearDialog.querySelector<HTMLButtonElement>('[data-recorder-confirm]')?.click();
      }
      return;
    }
    if (currentView === 'tuner-fullscreen') {
      handleFullScreenTunerBack();
      return;
    }
    if (action === 'none') {
      logFootswitchEvent('action_skipped', {
        ...payload,
        action,
      });
      return;
    }

    logFootswitchEvent('action_invoked', {
      ...payload,
      action,
    });

    try {
      if (action.startsWith('toggle_stompbox_loop_')) {
        const slot = Number(action.split('_').pop());
        const handler = (window as any).__jamToggleStompboxLoopHandler;
        if (typeof handler === 'function' && Number.isInteger(slot)) {
          handler(slot);
        }
        return;
      }
      if (action.startsWith('activate_preset_')) {
        const slot = Number(action.split('_').pop());
        const handler = (window as any).__jamActivatePresetHandler;
        if (typeof handler === 'function' && Number.isFinite(slot)) {
          handler(slot);
        }
        return;
      }

      switch (action) {
        case 'hold_stompbox':
          (window as any).__jamHoldStompboxHandler?.(payload.switchIndex + 1);
          return;
        case 'enable_footswitch_invert':
          setFootswitchConfig((current) => (
            current.inverted ? current : { ...current, inverted: true }
          ));
          return;
        case 'disable_footswitch_invert':
          setFootswitchConfig((current) => (
            current.inverted ? { ...current, inverted: false } : current
          ));
          return;
        case 'open_footswitch_settings':
          openFootswitchSettingsPanel();
          return;
        case 'open_settings_theme':
          openSettingsPanel('preferences');
          return;
        case 'open_settings_setup':
          openSettingsHome();
          return;
        case 'open_settings_home':
          openSettingsHome();
          return;
        case 'toggle_recorder_overlay':
          if (currentView !== 'jam') {
            setCurrentView('jam');
          }
          if (openQuickControl === 'recorder8') {
            if (recorderUsesPresetSlots) openRecorderOverlay();
            else closeRecorderOverlay();
          } else if (!await showRecorderRoutingWarning()) {
            // A recorder utility preset is another entry point to the
            // recorder, not a request to retain the song's preset mapping.
            // Keep its controls identical to the recorder button so the
            // recorder footswitch assignments replace the Jam preset slots.
            openRecorderOverlay();
          }
          return;
        case 'open_preset_manager':
          openPresetManagerMode('preset');
          return;
        case 'open_song_manager':
          openPresetManagerMode('song');
          return;
        case 'open_setlist_manager':
          setCurrentView('setlist');
          if (typeof (window as any).__setlistOpenManagerHandler === 'function') {
            (window as any).__setlistOpenManagerHandler();
          }
          return;
        case 'return_to_jam':
          setCurrentView('jam');
          setOpenQuickControl(null);
          return;
        case 'toggle_tuner_overlay':
          if (tunerPreferences.mode === 'fullscreen') {
            setFullScreenTunerReturnState(snapshotPluginReturnState());
            setCurrentView('tuner-fullscreen');
            setOpenQuickControl(null);
            return;
          }
          if (currentView !== 'jam') {
            setCurrentView('jam');
          }
          setOpenQuickControl((current) => (current === 'tuner' ? null : 'tuner'));
          return;
        case 'previous_song':
          if (jamSongChain) {
            handleNavigateJamSongChain('previous');
          }
          return;
        case 'next_song':
          if (jamSongChain) {
            handleNavigateJamSongChain('next');
          }
          return;
        case 'toggle_global_mute': {
          const nextMuted = !footswitchGlobalMuteEnabledRef.current;
          footswitchGlobalMuteEnabledRef.current = nextMuted;
          setUtilityGlobalMuteEnabled(nextMuted);
          if (openQuickControl === 'tuner') {
            setOpenQuickControl(null);
          }
          const api = await getApiClient();
          const response = await api?.setMixerGlobalMute(nextMuted).catch((error) => ({
            ok: false, error: error instanceof Error ? error.message : String(error),
          }));
          if (!response?.ok) {
            footswitchGlobalMuteEnabledRef.current = !nextMuted;
            setUtilityGlobalMuteEnabled(!nextMuted);
            logFootswitchEvent('global_mute_failed', {
              ...payload,
              error: response?.error ?? 'Backend unavailable',
            });
          }
          return;
        }
        case 'toggle_loop_mode': {
          const state = await fetchRecorder8State();
          await runRecorder8Action('loop.set', {
            enabled: !state.transport.loop_enabled,
          });
          return;
        }
        case 'clear_recording_track':
          await runRecorderTrackCommand('clear-request');
          return;
        case 'sample_pad':
          if (payload.switchIndex === 0) {
            setSamplePadsOpen(false);
            if (openQuickControl === 'recorder8') setRecorderUsesPresetSlots(false);
          } else window.dispatchEvent(new CustomEvent('houston:pad-hit', { detail: payload.switchIndex - 1 }));
          return;
        case 'recorder_back': {
          if (!recorderTracksOpen) setRecorderUsesPresetSlots(true);
          else setRecorderTrackPage(null);
          return;
        }
        case 'toggle_play_pause': {
          await runRecorder8Action('transport.toggle');
          return;
        }
        case 'toggle_record':
          await runRecorderTrackCommand('record');
          return;
        case 'recorder_tracks':
          setRecorderTrackPage(0);
          return;
        case 'recorder_track_page':
          toggleRecorderTrackPage();
          return;
        case 'recorder_next_empty':
          await runRecorderTrackCommand('next-empty');
          return;
        case 'recorder_select_and_mute':
          if (recorderTracksOpen)
            await runRecorderTrackCommand({ selectAndMute: (recorderTrackPage ?? 0) * RECORDER_TRACKS_PER_PAGE + payload.switchIndex - 1 });
          return;
        case 'manager_scroll_back':
        case 'manager_scroll_forward':
        case 'manager_select_left':
        case 'manager_select_middle':
        case 'manager_select_right':
          runManagerAction(action);
          return;
        default:
          return;
      }
    } catch (error) {
      logFootswitchEvent('action_failed', {
        ...payload,
        action,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }, [
    currentView,
    handleFullScreenTunerBack,
    logFootswitchEvent,
    getApiClient,
    handleNavigateJamSongChain,
    jamSongChain,
    openFootswitchSettingsPanel,
    openPresetManagerMode,
    openSettingsPanel,
    closeRecorderOverlay,
    recorderUsesPresetSlots,
    openRecorderOverlay,
    openQuickControl,
    openSettingsHome,
    runManagerAction,
    recorderTracksOpen, recorderTrackPage, toggleRecorderTrackPage,
    showRecorderRoutingWarning,
    snapshotPluginReturnState,
    tunerPreferences.mode,
  ]);

  useEffect(() => {
    if (jamPresetRuntimePending || !utilityGlobalMuteEnabled) return;
    void getApiClient().then(async (api) => {
      if (!footswitchGlobalMuteEnabledRef.current) return;
      const response = await api?.setMixerGlobalMute(true);
      if (!response?.ok) {
        footswitchGlobalMuteEnabledRef.current = false;
        setUtilityGlobalMuteEnabled(false);
      }
    }).catch(() => {
      footswitchGlobalMuteEnabledRef.current = false;
      setUtilityGlobalMuteEnabled(false);
    });
  }, [getApiClient, jamPresetRuntimePending]);

  const handleJamUtilityAction = useCallback((action: JamUtilityAction) => {
    if (action === 'Sample Pads' || isSamplePadsUtility(action)) {
      setSamplePadsOpen(true);
      return;
    }
    if (isMidiJamUtilityAction(action)) {
      void getApiClient().then(async (api) => {
        if (!api) {
          return;
        }
        const response = await api.sendPresetMidi({
          midi: { midi_out: compactMidiMessages(action.messages) },
        }, `utility-${action.id}`);
        if (!response.ok || response.midi?.skipped) {
          console.warn('MIDI utility send failed', response.error ?? response.midi?.reason ?? 'Message was not sent');
        }
      }).catch((error) => {
        console.warn('MIDI utility send failed', error);
      });
      return;
    }
    void executeFootswitchAction(actionForAssignment(action, 1), {
      switchIndex: -1,
      level: 0,
      sourceKey: action,
      source: 'utility',
    });
  }, [executeFootswitchAction, getApiClient]);

  const isUtilityFootswitch = useCallback((switchIndex: number) => (
    resolveFootswitchContext() === 'jam' && !footswitchConfig.inverted && !stompboxState
    && !jamDeletedSlotsRef.current.has(switchIndex + 1)
    && Boolean(jamPresetsRef.current[switchIndex]?.utilityAction)
  ), [resolveFootswitchContext, footswitchConfig.inverted, stompboxState]);

  useEffect(() => {
    const scope = findManagerScope(currentView, isInSetlistSongDetail);
    if (!scope) {
      const staleScopes = document.querySelectorAll('[data-footswitch-manager-scope]');
      staleScopes.forEach((entry) => {
        if (!(entry instanceof HTMLElement)) {
          return;
        }
        clearManagerTargetAttributes(entry);
      });
      return;
    }

    const fallbackConfig = defaultLedConfig();
    const slot3Config = ledConfig.switches[2] ?? fallbackConfig.switches[2];
    const slot4Config = ledConfig.switches[3] ?? fallbackConfig.switches[3];
    const slot5Config = ledConfig.switches[4] ?? fallbackConfig.switches[4];
    const slot3Color = resolveMenuLedHex(slot3Config, resolveStandardLedHex(slot3Config, undefined));
    const slot4Color = resolveMenuLedHex(slot4Config, resolveStandardLedHex(slot4Config, undefined));
    const slot5Color = resolveMenuLedHex(slot5Config, resolveStandardLedHex(slot5Config, undefined));
    scope.style.setProperty('--footswitch-slot-3-color', slot3Color);
    scope.style.setProperty('--footswitch-slot-4-color', slot4Color);
    scope.style.setProperty('--footswitch-slot-5-color', slot5Color);

    const updateTargets = () => {
      updateManagerTargetAttributes(scope);
    };

    updateTargets();
    const viewport = managerViewportFromScope(scope);
    if (!viewport) {
      return;
    }

    viewport.addEventListener('scroll', updateTargets, { passive: true });
    window.addEventListener('resize', updateTargets);

    const resizeObserver = typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => updateTargets())
      : null;
    if (resizeObserver) {
      resizeObserver.observe(viewport);
    }

    return () => {
      viewport.removeEventListener('scroll', updateTargets);
      window.removeEventListener('resize', updateTargets);
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      clearManagerTargetAttributes(scope);
    };
  }, [currentView, isInSetlistSongDetail, ledConfig.switches]);

  // Stompbox taps wait for release so a hold can exit without toggling a loop.
  // Jam presets in Press mode keep their synchronous activation path.
  const beginJamFootswitchGesture = useCallback((switchIndex: number): JamFootswitchRelease | null => {
    if (document.querySelector('[data-recorder-clear-dialog]')) return null;
    if (resolveFootswitchAction(switchIndex, 1) === 'recorder_next_empty') {
      return held => { if (!held) setRecorderTrackPage(0); };
    }
    if (resolveFootswitchAction(switchIndex, 1) === 'hold_stompbox') {
      return (held) => {
        if (!held) {
          (window as any).__jamToggleStompboxLoopHandler?.(switchIndex + 1);
        }
      };
    }
    if (resolveFootswitchAction(switchIndex, 0) === 'recorder_back') {
      return held => {
        if (held && recorderTracksOpen) return;
        if (recorderTracksOpen) setRecorderTrackPage(null);
        else setRecorderUsesPresetSlots(true);
      };
    }
    if (resolveFootswitchContext() !== 'jam' || footswitchConfig.inverted) return null;
    const assignment = footswitchConfig.switches[switchIndex]?.assignment ?? `Select Preset ${switchIndex + 1}`;
    const action = actionForAssignment(assignment, switchIndex + 1);
    if (!action.startsWith('activate_preset_')) return null;
    const slot = Number(action.split('_').pop());
    const preset = jamPresetsRef.current[slot - 1];
    if (!preset || preset.utilityAction || jamDeletedSlotsRef.current.has(slot)
      || normaliseJamFootswitchMode(preset.footswitchMode) === 'press') return null;
    return (window as any).__jamBeginFootswitchGesture?.(slot) ?? null;
  }, [resolveFootswitchContext, footswitchConfig.inverted, footswitchConfig.switches, resolveFootswitchAction, recorderTracksOpen]);

  // Selection changes during a held momentary switch must not tear down the
  // listener and lose its release. Event callbacks still read current actions.
  const footswitchRuntimeRef = useRef({ beginJamFootswitchGesture, isUtilityFootswitch,
    resolveFootswitchAction, executeFootswitchAction, logFootswitchEvent });
  footswitchRuntimeRef.current = { beginJamFootswitchGesture, isUtilityFootswitch,
    resolveFootswitchAction, executeFootswitchAction, logFootswitchEvent };
  const footswitchScope = `${currentView}:${resolveFootswitchContext()}`;

  useEffect(() => {
    if (jamHelpActive) return;
    const keyToSwitchLevel = new Map<string, { switchIndex: number; level: FootswitchLevel }>();
    FOOTSWITCH_LEVEL_KEYS.forEach((row, levelIndex) => {
      row.forEach((key, switchIndex) => {
        keyToSwitchLevel.set(normaliseKey(key), {
          switchIndex,
          level: levelIndex as FootswitchLevel,
        });
      });
    });

    const activeHolds = new Map<number, {
      timers: number[];
      triggeredLevels: Set<FootswitchLevel>;
      release: JamFootswitchRelease | null;
    }>();
    const downBaseSwitches = new Set<number>();
    let comboTriggered = false;

    const clearHold = (switchIndex: number) => {
      const hold = activeHolds.get(switchIndex);
      if (!hold) {
        return;
      }
      hold.timers.forEach((timerId) => window.clearTimeout(timerId));
      activeHolds.delete(switchIndex);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (currentViewRef.current === 'capture') return;
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (isTextInputTarget(event.target)) {
        return;
      }

      const mapped = keyToSwitchLevel.get(normaliseKey(event.key));
      if (!mapped) {
        return;
      }

      event.preventDefault();

      if (document.querySelector('[data-home-popup]')) {
        return;
      }

      if (recorderRoutingWarningOpenRef.current) {
        // Acknowledging the warning must not also invoke the invert-menu
        // action, a delayed hold, or the release half of this same press.
        event.stopImmediatePropagation();
        Array.from(activeHolds.keys()).forEach(clearHold);
        downBaseSwitches.clear();
        comboTriggered = false;
        if (!event.repeat) dismissRecorderRoutingWarning();
        return;
      }

      if (mapped.level === 0) {
        if (event.repeat || activeHolds.has(mapped.switchIndex)) {
          return;
        }

        downBaseSwitches.add(mapped.switchIndex);
        const utilityPress = footswitchRuntimeRef.current.isUtilityFootswitch(mapped.switchIndex);
        if (downBaseSwitches.size >= 2 && !comboTriggered && footswitchRuntimeRef.current.resolveFootswitchAction(mapped.switchIndex, 0) !== 'sample_pad') {
          comboTriggered = true;
          void footswitchRuntimeRef.current.executeFootswitchAction('open_footswitch_settings', {
            switchIndex: mapped.switchIndex,
            level: 0,
            sourceKey: event.key,
            source: 'combo',
          });
        }

        const stompboxHold = footswitchRuntimeRef.current.resolveFootswitchAction(mapped.switchIndex, 1) === 'hold_stompbox';
        const release = footswitchRuntimeRef.current.beginJamFootswitchGesture(mapped.switchIndex);
        const tapAction = footswitchRuntimeRef.current.resolveFootswitchAction(mapped.switchIndex, 0);
        if (!release) void footswitchRuntimeRef.current.executeFootswitchAction(tapAction, {
          switchIndex: mapped.switchIndex,
          level: 0,
          sourceKey: event.key,
          source: 'press',
        });

        const hold = {
          timers: [] as number[],
          release,
          triggeredLevels: new Set<FootswitchLevel>(),
        };
        const thresholdMs = Math.max(500, footswitchConfig.holdDurationSeconds * 1000);
        (utilityPress ? [] : [1]).forEach((level) => {
          const timerId = window.setTimeout(() => {
            if (!activeHolds.has(mapped.switchIndex)) {
              return;
            }
            const currentAction = footswitchRuntimeRef.current.resolveFootswitchAction(mapped.switchIndex, level as FootswitchLevel);
            hold.triggeredLevels.add(level as FootswitchLevel);
            if (!stompboxHold && currentAction === 'hold_stompbox') return;
            const holdAction = stompboxHold ? 'hold_stompbox' : currentAction;
            void footswitchRuntimeRef.current.executeFootswitchAction(holdAction, {
              switchIndex: mapped.switchIndex,
              level: level as FootswitchLevel,
              sourceKey: event.key,
              source: 'hold-threshold',
            });
          }, thresholdMs * level);
          hold.timers.push(timerId);
        });
        activeHolds.set(mapped.switchIndex, hold);
        return;
      }

      if (event.repeat) {
        return;
      }
      const action = footswitchRuntimeRef.current.resolveFootswitchAction(mapped.switchIndex, mapped.level);
      void footswitchRuntimeRef.current.executeFootswitchAction(action, {
        switchIndex: mapped.switchIndex,
        level: mapped.level,
        sourceKey: event.key,
        source: 'direct-key',
      });
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      const mapped = keyToSwitchLevel.get(normaliseKey(event.key));
      if (!mapped || mapped.level !== 0) {
        return;
      }

      const hold = activeHolds.get(mapped.switchIndex);
      hold?.release?.(hold.triggeredLevels.size > 0 || comboTriggered);
      clearHold(mapped.switchIndex);
      downBaseSwitches.delete(mapped.switchIndex);
      if (downBaseSwitches.size < 2) {
        comboTriggered = false;
      }
    };

    const handleBlur = () => {
      Array.from(activeHolds.keys()).forEach(clearHold);
      downBaseSwitches.clear();
      comboTriggered = false;
    };

    const handleDialogFootswitchMode = () => {
      if (typeof (window as any).__jamPresetSlotDialogFootswitchHandler === 'function') {
        handleBlur();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    window.addEventListener(FOOTSWITCH_UI_MODE_EVENT, handleDialogFootswitchMode);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener(FOOTSWITCH_UI_MODE_EVENT, handleDialogFootswitchMode);
      handleBlur();
    };
  }, [
    jamHelpActive,
    footswitchScope,
    dismissRecorderRoutingWarning,
    footswitchConfig.holdDurationSeconds,
  ]);

  useEffect(() => {
    const activePhysicalHolds = new Map<number, {
      fallbackTimer: number;
      pressTimeMs: number;
      triggered: boolean;
      stompboxHold: boolean;
      release: JamFootswitchRelease | null;
    }>();

    const thresholdMs = Math.max(500, footswitchConfig.holdDurationSeconds * 1000);
    const fallbackMs = Math.max(1000, thresholdMs);

    const clearPhysicalHold = (switchIndex: number) => {
      const hold = activePhysicalHolds.get(switchIndex);
      if (!hold) {
        return;
      }
      window.clearTimeout(hold.fallbackTimer);
      activePhysicalHolds.delete(switchIndex);
    };

    const triggerHoldKey = (switchIndex: number, source: 'release' | 'fallback') => {
      if (typeof (window as any).__jamPresetSlotDialogFootswitchHandler === 'function') {
        clearPhysicalHold(switchIndex);
        return;
      }
      const holdKey = FOOTSWITCH_HOLD_KEYS[switchIndex];
      if (!holdKey) {
        return;
      }
      const hold = activePhysicalHolds.get(switchIndex);
      if (hold) {
        hold.triggered = true;
      }
      if (hold?.stompboxHold) {
        void footswitchRuntimeRef.current.executeFootswitchAction('hold_stompbox', {
          switchIndex,
          level: 1,
          sourceKey: holdKey,
          source: 'hold-threshold',
        });
      } else if (footswitchRuntimeRef.current.resolveFootswitchAction(switchIndex, 1) !== 'hold_stompbox') {
        dispatchSyntheticFootswitchKey(holdKey);
      }
      footswitchRuntimeRef.current.logFootswitchEvent('hardware_hold_key', {
        switchIndex,
        level: 1,
        sourceKey: holdKey,
        source,
      });
    };

    const handleRuntimeEvent = (event: FootswitchRuntimeEvent) => {
      const switchId = Number(event.switchId ?? event.switch);
      if (!Number.isInteger(switchId) || switchId < 1 || switchId > 5) {
        return;
      }
      const switchIndex = switchId - 1;
      const pressKey = FOOTSWITCH_NUMBER_KEYS[switchIndex];
      if (!pressKey) {
        return;
      }

      if (routeReleaseNotesFootswitch(switchId, event.pressed)) {
        Array.from(activePhysicalHolds.keys()).forEach(clearPhysicalHold);
        return;
      }

      if (document.querySelector('[data-home-popup]')) {
        Array.from(activePhysicalHolds.keys()).forEach(clearPhysicalHold);
        // Consume this entire gesture: no preset activation or delayed hold
        // may escape into the screen revealed by dismissing Home.
        if (event.pressed) window.dispatchEvent(new Event(HOME_POPUP_DISMISS_EVENT));
        return;
      }

      if (currentViewRef.current === 'capture') {
        if (event.pressed) window.dispatchEvent(new Event('houston-capture-footswitch'));
        return;
      }
      const presetSlotDialogHandler = (window as any).__jamPresetSlotDialogFootswitchHandler;
      if (typeof presetSlotDialogHandler === 'function') {
        // The initiating press may still be held when the dialog appears.
        // Only a new press chooses an action; releases and delayed holds do not.
        Array.from(activePhysicalHolds.keys()).forEach(clearPhysicalHold);
        if (event.pressed) presetSlotDialogHandler(switchId);
        return;
      }

      if (jamHelpActive) {
        if (event.pressed) dispatchSyntheticFootswitchKey(pressKey);
        return;
      }

      if (recorderRoutingWarningOpenRef.current) {
        Array.from(activePhysicalHolds.keys()).forEach(clearPhysicalHold);
        // No hold is registered, so its later release cannot reach the menu.
        if (event.pressed) dismissRecorderRoutingWarning();
        return;
      }

      if (event.pressed) {
        if (activePhysicalHolds.has(switchIndex)) return;
        if (footswitchRuntimeRef.current.isUtilityFootswitch(switchIndex)) {
          dispatchSyntheticFootswitchKey(pressKey);
          return;
        }
        const release = footswitchRuntimeRef.current.beginJamFootswitchGesture(switchIndex);
        if (!release) dispatchSyntheticFootswitchKey(pressKey);
        const stompboxHold = footswitchRuntimeRef.current.resolveFootswitchAction(switchIndex, 1) === 'hold_stompbox';
        const hold = {
          release,
          stompboxHold,
          pressTimeMs: Date.now(),
          triggered: false,
          fallbackTimer: window.setTimeout(() => {
            const current = activePhysicalHolds.get(switchIndex);
            if (!current || current.triggered) {
              return;
            }
            triggerHoldKey(switchIndex, 'fallback');
          }, stompboxHold ? thresholdMs : fallbackMs),
        };
        activePhysicalHolds.set(switchIndex, hold);
        footswitchRuntimeRef.current.logFootswitchEvent('hardware_press_key', {
          switchIndex,
          level: 0,
          sourceKey: pressKey,
          source: 'press',
        });
        return;
      }

      const hold = activePhysicalHolds.get(switchIndex);
      if (!hold) {
        return;
      }
      window.clearTimeout(hold.fallbackTimer);
      const elapsedMs = Date.now() - hold.pressTimeMs;
      if (!hold.triggered && elapsedMs >= thresholdMs) {
        triggerHoldKey(switchIndex, 'release');
      }
      activePhysicalHolds.delete(switchIndex);
      hold.release?.(hold.triggered);
    };

    const handleDialogFootswitchMode = () => {
      if (typeof (window as any).__jamPresetSlotDialogFootswitchHandler === 'function') {
        Array.from(activePhysicalHolds.keys()).forEach(clearPhysicalHold);
      }
    };
    window.addEventListener(FOOTSWITCH_UI_MODE_EVENT, handleDialogFootswitchMode);

    let unsubscribe: (() => void) | null = null;
    let cancelled = false;
    void (async () => {
      const api = await getApiClient();
      if (!api || cancelled) {
        return;
      }
      unsubscribe = api.subscribeFootswitchEvents(handleRuntimeEvent);
    })();

    return () => {
      cancelled = true;
      unsubscribe?.();
      window.removeEventListener(FOOTSWITCH_UI_MODE_EVENT, handleDialogFootswitchMode);
      Array.from(activePhysicalHolds.keys()).forEach(clearPhysicalHold);
    };
  }, [
    jamHelpActive,
    footswitchScope,
    dismissRecorderRoutingWarning,
    footswitchConfig.holdDurationSeconds,
    getApiClient,
  ]);

  useEffect(() => {
    let unsubscribe: (() => void) | null = null;
    let cancelled = false;
    void (async () => {
      const api = await getApiClient();
      if (!api || cancelled) {
        return;
      }
      unsubscribe = api.subscribeMidiEvents(handleMidiRuntimeEvent);
    })();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [getApiClient, handleMidiRuntimeEvent]);

  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
      active.blur();
    }
  }, [currentView]);

  const overwriteDetailLines = pendingSongOverwriteDialog
    ? [
        pendingSongOverwriteDialog.summary.tape
          ? pendingSongOverwriteDialog.request.tape
            ? 'The current tape session will be replaced by the backing track saved with this song.'
            : 'This song does not have a saved backing track, so the current tape session would be cleared.'
          : null,
      ].filter((line): line is string => Boolean(line))
    : [];
  const TunerWidgetControls = findPluginById('tuner')?.WidgetControls ?? null;
  const activeJamSong = jamSongChain?.songs[jamSongChain.activeIndex] ?? null;
  const mixerSurfaceState = resolveMixerSurfaceState({
    isOpen: isMixerOpen,
    isJamView: currentView === 'jam',
    channels: mixerContext.channels,
    contextSongId: mixerContext.songId,
    activeSongId: activeJamSong?.id,
  });
  const activeJamSetlist = jamSongChain?.source === 'setlist' ? jamSongChain : null;
  const isJamStandalonePresetActive = Boolean(activeJamPresetNavbarState?.source);
  const jamNavbarPrimaryText = isJamStandalonePresetActive
    ? activeJamPresetNavbarState?.name?.trim() || 'Untitled Preset'
    : activeJamSetlist
    ? activeJamSetlist.setlistName?.trim() || 'Untitled Setlist'
    : activeJamSong?.name?.trim()
      || activeJamPresetNavbarState?.name?.trim()
      || 'New Song';
  const initialJamExternalPreset = activeJamPresetNavbarState?.source
    && activeJamPresetNavbarState.path
    && !jamSongLoadRequest
    && !jamBlankSongRequest
    && !jamPresetAssignment
    ? {
        token: 0,
        source: activeJamPresetNavbarState.source,
        presetPath: activeJamPresetNavbarState.path,
        presetName: activeJamPresetNavbarState.name,
        color: activeJamPresetNavbarState.color,
        presetTag: activeJamPresetNavbarState.tag,
      }
    : null;
  const initialJamSongSession = activeJamSong ? {
    token: 0,
    songId: activeJamSong.id,
    songName: activeJamSong.name,
    songTag: activeJamSong.tag,
    songColor: activeJamSong.color,
    presets: activeJamSong.presets,
    deletedSlots: new Set(activeJamSong.deletedSlots),
    defaultPresetSlot: activeJamSong.defaultPresetSlot,
    selectedPresetSlot: activeJamPresetNavbarState?.slotId,
    tempo: activeJamSong.tempo,
    tempoSource: activeJamSong.tempoSource,
    timeSignatureNumerator: activeJamSong.timeSignatureNumerator,
    timeSignatureDenominator: activeJamSong.timeSignatureDenominator,
    countInBars: activeJamSong.countInBars,
  } : null;
  const jamNavbarSecondaryText = activeJamPresetNavbarState?.tag?.trim() || 'Add preset tag';
  const footswitchSettingsLedHexes = useMemo(() => {
    const fallbackConfig = defaultLedConfig();
    return Array.from({ length: 5 }, (_, index) => {
      const led = index + 1;
      const switchConfig = ledConfig.switches[index] ?? fallbackConfig.switches[index];
      const preset = jamLedRuntimeState.presets.find((entry) => entry.id === led);
      const presetColor = activeJamPresetNavbarState?.slotId === led && activeJamPresetNavbarState?.color
        ? activeJamPresetNavbarState.color
        : preset && !jamLedRuntimeState.deletedSlots.has(led)
          ? preset.color
          : undefined;
      return resolveStandardLedHex(switchConfig, presetColor);
    });
  }, [
    activeJamPresetNavbarState?.color,
    activeJamPresetNavbarState?.slotId,
    jamLedRuntimeState,
    ledConfig.switches,
  ]);
  const isPresetManagerDetailPage = currentView === 'presets' && presetManagerPage !== 'home';
  const isSettingsDetailPage = currentView === 'settings' && activeSettingsPanel !== 'home';
  const isManagerHomeVisible = currentView === 'presets' && presetManagerPage === 'home';
  const wifiAvailable = isManagerHomeVisible || (currentView === 'settings' && activeSettingsPanel === 'home');
  useEffect(() => {
    if (!wifiAvailable) closeWifi();
  }, [wifiAvailable, closeWifi]);
  const showManagerHomeBackButton = currentView === 'setlist' || isPresetManagerDetailPage ||
    isSettingsDetailPage;
  const managerCenterLabel = currentView === 'settings'
    ? activeSettingsPanel === 'home' ? 'Settings' : SETTINGS_HOME_PRESENTATION[activeSettingsPanel].title
    : currentView === 'setlist'
      ? 'Setlist'
      : currentView === 'pedalboard'
        ? pedalboardNames[activePedalboardNumber] ?? `My Pedalboard ${activePedalboardNumber}`
        : currentView === 'presets'
          ? translate(managerPageTitles[presetManagerPage])
          : '';
  if (currentView === 'capture' && capture) {
    return <main data-houston-screen={JSON.stringify({ view: 'capture' })} className="h-screen w-screen overflow-hidden">
      {!capture.locked && <HomePopup unreadCaptures={capture.state?.unread} onOpenChange={setHomePopupOpen}
        onNavigate={navigateFromHomePopup} onOpenSetlist={handleHomeSetlistOpen} />}
      <Suspense fallback={<div role="status">Opening Capture…</div>}>
        <CaptureScreen state={capture.state} error={capture.error} locked={capture.locked}
          initialTab={captureTab} onStart={capture.start} onRefresh={capture.refresh}
          onBack={() => { if (!capture.locked) openManagerHome(); }} />
      </Suspense>
    </main>;
  }
  // Render the UI tree for the current state and props.
  return (
    <FootswitchHintsContext.Provider value={{ enabled: slotIndicatorMode !== 'none', alwaysOn: slotIndicatorMode === 'all', useLaunchpadColors: currentView !== 'jam' || isMixerOpen || isSpectrumOpen }}>
    <div
      data-houston-screen={JSON.stringify({
        view: currentView,
        plugin: currentView === 'plugin' ? activePluginId : null,
        manager: currentView === 'presets' ? presetManagerPage : null,
        settings: isSettingsModeActive ? activeSettingsPanel : null,
        midi: currentView === 'midi' ? midiEditorSection : null,
        quickControl: openQuickControl,
        home: homePopupOpen,
        mixer: isMixerOpen,
        spectrum: isSpectrumOpen,
      })}
      className="h-screen w-screen flex flex-col overflow-hidden"
      style={{
        background:
          'var(--app-surface)',
        color: 'var(--app-text-primary)',
      }}
    >
      {!desktopPreview && <FirmwareRoutingWarning />}
      {/* Only show top bar when NOT in preset-editor view */}
      <HomePowerControls navbarActionsTarget={homePowerTarget} />
      <HomePopup
        unreadCaptures={capture?.state?.unread}
        onNavigate={navigateFromHomePopup}
        onOpenSetlist={handleHomeSetlistOpen}
        onOpenChange={setHomePopupOpen}
        confirmNavigation={currentView === 'preset-editor' || (currentView === 'jam' && isJamSongDirty)}
      />
      {currentView !== 'preset-editor' && !isPedalboardLandingVisible && (
        <TopNavigationBar 
          currentView={currentView} 
          jamTempoControl={jamTempoControl}
          jamHelpOpen={jamHelpActive}
          onJamHelpToggle={() => {
            setOpenQuickControl(null);
            setIsMixerOpen(false);
            setJamHelpOpen(value => !value);
          }}
          openQuickControl={openQuickControl}
          onQuickControlChange={(target) => {
            if (target === null && openQuickControl === 'recorder8') {
              if (recorderUsesPresetSlots) openRecorderOverlay();
              else closeRecorderOverlay();
              return;
            }
            if (target !== 'recorder8') {
              setOpenQuickControl(target);
              return;
            }
            void showRecorderRoutingWarning().then((blocked) => {
              if (!blocked) {
                openRecorderOverlay();
              }
            });
          }}
          isManageModeActive={isManageModeActive}
          onManageModeChange={(active) => {
            setIsManageModeActive(active);
            if (active) {
              setIsSettingsModeActive(false);
              setOpenQuickControl(null);
              if (currentView === 'jam') {
                openPresetManagerMode('song');
              }
              return;
            }
            setPresetManagerPage('home');
            setCurrentView('jam');
            setOpenQuickControl(null);
          }}
          onViewChange={(view) => {
            if (currentView === 'tuner-fullscreen' && view === 'presets') {
              handleFullScreenTunerBack();
              return;
            }
            handleViewChange(view);
          }}
          onPedalboardBack={handlePedalboardBack}
          onHomeOpen={() => requestJamExit('home')}
          onPluginBack={handleActivePluginBack}
          hideAudioShortcuts={currentView === 'presets' && presetManagerPage === 'nam'}
          onTunerOpen={handleTunerOpen}
          isTunerOpen={isTunerOpen || currentView === 'tuner-fullscreen'}
          tunerFullScreenMode={tunerPreferences.mode === 'fullscreen'}
          tunerModel={tunerModelLabel(tunerPreferences.model)}
          onTunerModelStep={(direction) => setTunerPreferences((current) => ({ ...current, model: stepTunerModel(current.model, direction) }))}
          onTunerFullScreenBack={handleFullScreenTunerBack}
          recorderAvailable={recorderAvailable}
          isRecorderOpen={isRecorderOpen}
          onMixerToggle={handleMixerToggle}
          isMixerOpen={isMixerOpen}
          showSetlistBackButton={currentView === 'setlist' && isInSetlistSongDetail}
          onSetlistBack={handleSetlistBack}
          showSongManagerBackButton={isInSongManagerDetail}
          onSongManagerBack={handleSongManagerBack}
          showPresetManagerBackButton={isInPresetManagerMode}
          onPresetManagerBack={handlePresetManagerBack}
          showMidiBackButton={currentView === 'midi' && midiEditorSection !== 'main'}
          onMidiBack={handleMidiEditorBack}
          onMidiClockOpen={() => {
            setMidiEditorSection('clock');
            setMidiEditorResetToken((current) => current + 1);
          }}
          showManagerHomeBackButton={showManagerHomeBackButton}
          managerHomeBackLabel={isSettingsDetailPage ? 'Back to Settings' : 'Back to Home'}
          onManagerHomeBack={handleManagerHomeBack}
          updatesFrame={currentView === 'settings' && activeSettingsPanel === 'updates' ? updatesFrame : undefined}
          onOpenSettingsDevice={wifiAvailable ? openSettingsPanel : undefined}
          onOpenWifi={wifiAvailable ? () => setWifiOpen(open => open && wifiKeyboardOpen.current ? open : !open) : undefined}
          wifiOpen={wifiOpen}
          managerCenterLabel={currentView === 'plugin' ? activePlugin?.title ?? 'Plugin' : managerCenterLabel}
          onJamRecorderOpen={handleJamRecorderOpen}
          onOpenPlugin={handleOpenPlugin}
          activeManagePage={activeManagePage}
          isSettingsModeActive={isSettingsModeActive}
          homePowerRef={isManagerHomeVisible ? setHomePowerTarget : undefined}
          pedalboardNumbers={pedalboardNumbers}
          activePedalboardNumber={activePedalboardNumber}
          pedalboardNames={pedalboardNames}
          onPedalboardNumberChange={handlePedalboardNumberChange}
          onPedalboardRename={handlePedalboardRename}
          onPedalboardAdd={handlePedalboardAdd}
          onMidiDevicesOpen={() => { setMidiLibrarianInitiallyOpen(false); setMidiDevicesOpen(true); }}
          onPedalboardRemoveRequest={handlePedalboardRemoveRequest}
          isHomeNavigationActive={
            currentView === 'pedalboard' ||
            isManagerHomeVisible
          }
          onSettingsModeOpen={() => requestJamExit('settings')}
          jamNavbarPrimaryText={jamNavbarPrimaryText}
          isJamStandalonePresetActive={isJamStandalonePresetActive}
          isJamSetlistActive={Boolean(activeJamSetlist)}
          canEditJamSetlistName={Boolean(activeJamSetlist?.setlistId)}
          jamExitPromptTarget={typeof pendingJamExitTarget === 'object' && pendingJamExitTarget ? 'nam-mode' : pendingJamExitTarget}
          jamExitSongName={jamExitSongName}
          jamExitPromptError={jamExitPromptError}
          isJamSongSaving={isSavingSong || Boolean(jamPresetAssignment && pendingJamExitTarget)}
          onJamExitSongNameChange={setJamExitSongName}
          onJamExitCancel={() => setPendingJamExitTarget(null)}
          onJamExitDiscard={handleDiscardJamSongAndExit}
          onJamExitSave={() => {
            void handleSaveJamSongAndExit();
          }}
        />
      )}
      
      {wifiAvailable && wifiOpen && <WifiDialog onClose={closeWifi} onKeyboardOpenChange={setWifiKeyboardOpen} />}

      <main
        className="flex-1 relative overflow-hidden"
        aria-hidden={isMixerOpen || isSpectrumOpen || undefined}
        style={{
          paddingBottom: 'var(--osk-safe-area, 0px)',
          pointerEvents: isMixerOpen || isSpectrumOpen ? 'none' : 'auto',
        }}
      >
        {currentView === 'preset-editor' && (
          <div className="h-full overflow-auto">
            <Suspense fallback={<div role="status">Loading preset editor and model browser…</div>}>
              <PresetEditor
                desktopPreview={desktopPreview}
                jamSongId={presetEditorReturnView === 'jam' && !activeJamPresetNavbarState?.source ? activeJamSong?.id : undefined}
                onBack={handlePresetEditorBack}
                presetPath={activePresetPath ?? undefined}
                startBlank={openPresetEditorAsBlank}
                openLooperSettings={presetEditorOpenLooperSettings}
                runtimeSceneAlreadyApplied={presetEditorRuntimeAlreadyApplied}
                initialPresetPayload={presetEditorInitialPayload}
                preparedScene={presetEditorPreparedScene}
                initialPresetColor={presetEditorInitialColor ?? undefined}
                onPresetSaved={handlePresetEditorSaved}
                onNavigateToPedalboard={handleNavigateToPedalboard}
                onTunerToggle={handleTunerToggle}
                onMixerToggle={handleMixerToggle}
                onMixerOpen={handlePresetEditorMixerOpen}
                openMixerRef={openPresetMixerRef}
                onMidiToggle={handleMidiToggle}
                isMidiPageOpen={isMidiPageOpen}
                midiInChannel={midiInChannel}
                midiInMode={midiInMode}
                onMidiInChannelChange={setMidiInChannel}
                onMidiInModeChange={setMidiInMode}
                midiMapEntries={midiMapEntries}
                theme={appTheme}
              />
            </Suspense>
          </div>
        )}
        {(currentView !== 'preset-editor' || presetEditorReturnView === 'jam') && (
          <>
            {midiDevicesOpen && <MidiDevices boardNumber={activePedalboardNumber} initialLibraryOpen={midiLibrarianInitiallyOpen}
              onBack={() => setMidiDevicesOpen(false)}
              onSettings={() => { setMidiDevicesOpen(false); openSettingsHome(); }}
              onJam={() => { setMidiDevicesOpen(false); handleViewChange('jam'); }} />}
            {currentView === 'pedalboard' && (
              <section className="h-full overflow-auto">
                <PedalboardEditor
                  key={`my-pedalboard-${activePedalboardNumber}`}
                  boardNumber={activePedalboardNumber}
                  onLandingVisibilityChange={handlePedalboardLandingVisibilityChange}
                  midiInChannel={midiInChannel}
                  midiInReady={isMidiInStateReady}
                  onMidiInChannelChange={setMidiInChannel}
                  onOpenMidiLibrarian={() => { setMidiLibrarianInitiallyOpen(true); setMidiDevicesOpen(true); }}
                />
              </section>
            )}

            {currentView === 'presets' && (
              <section className="h-full overflow-auto">
                <PresetManager 
                  looperActive={looperActive}
                  onCreatePreset={handlePresetManagerCreate}
                  onPresetActivate={handlePresetManagerActivate}
                  onCreateSong={handleManagerHomeCreateSong}
                  onCreateSetlist={handleManagerHomeCreateSetlist}
                  unreadCaptures={capture?.state?.unread}
                  onOpenCapture={openCapture}
                  onOpenSetlistManager={handleManageSetlistOpen}
                  onOpenPedalboard={handleNavigateToPedalboard}
                  onSongDetailChange={setIsInSongManagerDetail}
                  onModeChange={setIsInPresetManagerMode}
                  onManagerPageChange={(page) => {
                    setPresetManagerPage(page);
                    if (page === 'preset' || page === 'song') {
                      setActiveManagePage(page);
                    }
                  }}
                  onSongActivate={handleSongManagerActivate}
                  onSongManagerSetlistPlay={handleSongManagerSetlistPlay}
                  onSongLibraryChange={handleSongLibraryChange}
                  onPersistSongLibrary={persistSongLibraryNow}
                  onPresetDeleted={handlePresetDeletionCascade}
                  savedSongs={savedSongs}
                  modeRequest={presetManagerModeRequest}
                />
              </section>
            )}

            {currentView === 'settings' && (
              <SettingsScreen
                updatesFrame={updatesFrame}
                activePanel={activeSettingsPanel}
                onSelectPanel={openSettingsPanel}
                footswitchConfig={footswitchConfig}
                onFootswitchConfigChange={setFootswitchConfig}
                ledConfig={ledConfig}
                onLedConfigChange={setLedConfig}
                footswitchLedHexes={footswitchSettingsLedHexes}
                tunerPreferences={tunerPreferences}
                onTunerPreferencesChange={setTunerPreferences}
                onOpenMidiSettings={() => {
                  setMidiEditorSection('receive');
                  setCurrentView('midi');
                  setMidiEditorResetToken((current) => current + 1);
                }}
              />
            )}

            {currentView === 'midi' && (
              <section className="h-full overflow-auto">
                <MidiEditor
                  midiInChannel={midiInChannel}
                  midiInMode={midiInMode}
                  onMidiInChannelChange={setMidiInChannel}
                  onMidiInModeChange={setMidiInMode}
                  midiMapEntries={midiMapEntries}
                  initialSection={midiEditorSection}
                  onActiveSectionChange={setMidiEditorSection}
                  resetToMainToken={midiEditorResetToken}
                />
              </section>
            )}

            {currentView === 'tuner-fullscreen' && (
              <section className="h-full overflow-hidden">
                <FullScreenTunerView model={tunerPreferences.model} />
              </section>
            )}

            {currentView === 'setlist' && (
              <section className="h-full overflow-auto">
                <SetlistManager
                  isActive
                  createRequestToken={setlistCreateRequestToken}
                  songLibrary={setlistSongLibrary}
                  onSongDetailChange={setIsInSetlistSongDetail}
                  onSongActivationChange={setSetlistSongActivation}
                  onPlayInJam={handlePlaySetlistInJam}
                />
              </section>
            )}

            {(
              onBootHome || currentView === 'jam'
              || (currentView === 'pedalboard' && pedalboardReturnView === 'jam')
              || (currentView === 'preset-editor' && presetEditorReturnView === 'jam')
              || (currentView === 'tuner-fullscreen' && fullScreenTunerReturnState?.view === 'jam')
              || (currentView === 'plugin' && activePluginId === 'tuner' && pluginReturnState?.view === 'jam')
            ) && (
              <section
                className={`h-full overflow-auto ${currentView === 'jam' ? '' : 'hidden'}`}
                {...(jamHelpActive ? { inert: '' } : {})}
                aria-hidden={currentView === 'jam' && !jamHelpActive ? undefined : true}
              >
                <JamMode
                  audioOwnedByEditor={currentView === 'preset-editor' && presetEditorReturnView === 'jam'}
                  onTempoControlChange={setJamTempoControl}
                  songLibraryReady={isSongLibraryReady}
                  onRestoreSong={handleRestoreJamSong}
                  globalMuteOverride={utilityGlobalMuteEnabled}
                  onRestoreGlobalMute={restoreJamGlobalMute}
                  initialSongSession={initialJamSongSession}
                  initialExternalPreset={initialJamExternalPreset}
                  initialBlankSong={isBlankJamSession}
                  initialRuntimeSelection={jamRuntimeResumeSelection}
                  onInitialRuntimeSelectionConsumed={handleJamRuntimeResumeConsumed}
                  onMixerOpen={currentView === 'jam' ? handleJamMixerOpen : undefined}
                  onPresetsChange={handleJamPresetsChange}
                  onActivePresetChange={setActiveJamPresetNavbarState}
                  onPresetRuntimePendingChange={setJamPresetRuntimePending}
                  onEditPreset={handleJamEditPreset}
                  incomingPresetAssignment={jamPresetAssignment}
                  onPresetAssignmentApplied={handleJamPresetAssignmentApplied}
                  incomingExternalPresetLoad={jamExternalPresetLoadRequest}
                  onExternalPresetLoadApplied={handleJamExternalPresetLoadApplied}
                  incomingPresetDeletion={jamPresetDeletionRequest}
                  onPresetDeletionApplied={handleJamPresetDeletionApplied}
                  incomingPresetReload={jamPresetReloadRequest}
                  onPresetReloadApplied={handleJamPresetReloadApplied}
                  incomingSongLoad={jamSongLoadRequest}
                  onSongLoadApplied={handleJamSongLoadApplied}
                  incomingBlankSongRequest={jamBlankSongRequest}
                  onBlankSongRequestApplied={handleJamBlankSongApplied}
                  songLibrary={savedSongs.map((song) => ({
                    id: song.id,
                    name: song.name,
                    artist: song.artist,
                    tag: song.tag,
                    color: song.color,
                    createdAt: song.createdAt,
                    presets: song.presets,
                    deletedSlots: new Set(song.deletedSlots),
                    presetCount: song.presetCount,
                    defaultPresetSlot: song.defaultPresetSlot,
                    tempo: song.tempo,
                    tempoSource: song.tempoSource,
                    timeSignatureNumerator: song.timeSignatureNumerator,
                    timeSignatureDenominator: song.timeSignatureDenominator,
                    countInBars: song.countInBars,
                  }))}
                  onSongUpdate={handleJamSongUpdate}
                  songChain={jamSongChain}
                  onSetlistUpdate={handleJamSetlistUpdate}
                  onNavigateSongChain={handleNavigateJamSongChain}
                  onPreparedSongNavigationChange={handlePreparedJamSongNavigationChange}
                  onCreateSong={handleCreateJamSong}
                  onSaveSong={handleSaveActiveJamSong}
                  isSongDirty={isJamSongDirty}
                  isSongSaving={isSavingSong}
                  theme={appTheme}
                  showInlineTuner={currentView === 'jam' && openQuickControl === 'tuner'}
                  tunerModel={tunerPreferences.model}
                  slotIndicatorMode={slotIndicatorMode}
                  recorderAvailable={recorderAvailable}
                  showInlineRecorder={openQuickControl === 'recorder8'}
                  recorderPlaying={recorderPlaying}
                  looperActive={looperActive}
                  recorderFootswitchLabels={footswitchUiMode.active ? footswitchUiMode.labels : undefined}
                  samplePadsOpen={samplePadsOpen}
                  onSamplePadsOpenChange={setSamplePadsOpen}
                  presetRuntimePending={jamPresetRuntimePending}
                  onRecorderPlaybackChange={setRecorderPlaying}
                  footswitchConfig={footswitchConfig}
                  onStompboxStateChange={setStompboxState}
                  onStompboxPedalboardOpen={handleNavigateToPedalboard}
                  stompboxPedalboardRefreshToken={stompboxPedalboardRefreshToken}
                  onShiftMenuOpen={handleJamShiftMenuOpen}
                  onShiftMenuAction={handleJamShiftMenuAction}
                  onUtilityAction={handleJamUtilityAction}
                  recorderTracksOpen={recorderTracksOpen}
                  recorderTrackPage={recorderTrackPage ?? 0}
                  onRecorderTrackPageToggle={toggleRecorderTrackPage}
                  recorderUsesPresetSlots={recorderUsesPresetSlots}
                  activeUtilityActions={activeUtilityActions}
                  onMainPanelSwipeLeft={openQuickControl === 'tuner' ? undefined : handleJamInlineTunerOpen}
                  onMainPanelSwipeRight={openQuickControl === 'tuner' ? handleJamInlineTunerClose : openManagerHome}
                />
              </section>
            )}

            {currentView === 'plugin' && ActivePluginView && (
              <section className="h-full overflow-auto">
                <Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center px-6">
                      <div
                        className="rounded-3xl border px-6 py-5 text-center"
                        style={{
                          borderColor: 'rgba(255,255,255,0.08)',
                          backgroundColor: 'rgba(0,0,0,0.28)',
                          color: 'var(--app-text-primary)',
                        }}
                      >
                        Loading plugin interface...
                      </div>
                    </div>
                  }
                >
                  <ActivePluginView
                    onBack={handleActivePluginBack}
                    backLabel={
                      pluginReturnState.view === 'jam'
                        ? 'Back to Jam'
                        : pluginReturnState.view === 'preset-editor'
                          ? 'Back to Preset'
                          : pluginReturnState.view === 'presets'
                            ? 'Back to Home'
                            : pluginReturnState.view === 'settings'
                              ? 'Back to Settings'
                              : pluginReturnState.view === 'setlist'
                                ? 'Back to Setlist'
                                : pluginReturnState.view === 'pedalboard'
                                  ? 'Back to Pedalboard'
                                  : pluginReturnState.view === 'midi'
                                    ? 'Back to MIDI'
                                    : 'Back to Plugins'
                    }
                  />
                </Suspense>
              </section>
            )}

            {currentView === 'plugin' && !ActivePluginView && (
              <section className="h-full overflow-auto">
                <div className="flex h-full items-center justify-center px-6">
                  <div
                    className="rounded-3xl border px-6 py-5 text-center"
                    style={{
                      borderColor: 'rgba(255,255,255,0.08)',
                      backgroundColor: 'rgba(0,0,0,0.28)',
                      color: 'var(--app-text-primary)',
                    }}
                  >
                    The selected plugin could not be found.
                  </div>
                </div>
              </section>
            )}
          </>
        )}
      </main>

      <AudioSupport open={supportOpen} setOpen={setSupportOpen} />
      {jamHelpActive && (
        <JamHelp
          onSupport={() => setSupportOpen(true)}
          config={footswitchConfig}
          activeSlotId={activeJamPresetNavbarState?.slotId ?? null}
          onClose={closeJamHelp}
          onLedSlotsChange={setJamHelpLedSlots}
        />
      )}

      <AlertDialog open={Boolean(modeExit)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{modeExit?.error ? 'Unable to Close Houston' : 'Returning to Launchpad'}</AlertDialogTitle>
            <AlertDialogDescription>{modeExit?.error || 'Start Houston again from Launchpad to use the selected NAM mode.'}</AlertDialogDescription>
          </AlertDialogHeader>
          {modeExit?.error && <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setModeExit(null)}>Back</AlertDialogCancel>
            <AlertDialogAction onClick={() => void closeForNamMode(modeExit.mode)}>Try Again</AlertDialogAction>
          </AlertDialogFooter>}
        </AlertDialogContent>
      </AlertDialog>
      <RemovePedalboardDialog
        open={pendingPedalboardRemoval !== null}
        boardNumber={pendingPedalboardRemoval ?? activePedalboardNumber}
        boardName={pedalboardNames[pendingPedalboardRemoval ?? activePedalboardNumber]}
        onClose={() => setPendingPedalboardRemoval(null)}
        onConfirm={handlePedalboardRemoveConfirm}
      />

      {currentView === 'preset-editor' && openQuickControl === 'tuner' && TunerWidgetControls ? (
        <div className="fixed inset-0 z-[300]" onClick={() => setOpenQuickControl(null)}>
          <div
            className="absolute inset-0"
            style={{
              backdropFilter: 'blur(44px)',
              WebkitBackdropFilter: 'blur(44px)',
              background: 'rgba(0, 0, 0, 0.38)',
            }}
          />
          <div
            className="absolute inset-0 flex items-center justify-center px-4"
            style={{ paddingBottom: 'var(--osk-safe-area, 0px)' }}
          >
            <div className="flex h-full w-full max-w-5xl items-center justify-center">
              <div
                className="flex h-full w-full items-center justify-center"
                onClick={(event) => {
                  event.stopPropagation();
                }}
              >
                <TunerWidgetControls
                  onOpenPlugin={handleTunerOpen}
                  onRequestClose={() => setOpenQuickControl(null)}
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <AlertDialog open={recorderRoutingWarnings.length > 0}>
        <AlertDialogContent
          className="h-[80dvh] max-h-[80dvh] w-[80vw] max-w-[80vw] border-2 p-[clamp(1.5rem,4vw,3rem)] sm:max-w-[80vw]"
          style={{
            background: 'linear-gradient(180deg, var(--app-topbar) 0%, var(--app-surface) 100%)',
            borderColor: 'var(--app-highlight)',
            color: 'var(--app-text-primary)',
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[clamp(1.75rem,4vw,2.25rem)]" style={{ color: 'var(--app-text-primary)' }}>
              Set Up Stereo Looper
            </AlertDialogTitle>
            <AlertDialogDescription className="text-[clamp(1.125rem,2.5vw,1.5rem)]" style={{ color: 'var(--app-text-muted)' }}>
              Convert this preset to a looper with compatible stereo routing.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="space-y-3 text-[clamp(1.125rem,2.5vw,1.5rem)] leading-relaxed" style={{ color: 'var(--app-text-primary)' }}>
            {recorderRoutingWarnings.map((warning) => (
              <p key={warning.kind}>{warning.message}</p>
            ))}
            <p className="font-semibold">{RECORDER_ROUTING_GUIDANCE}</p>
          </div>

          <AlertDialogFooter className="w-full flex-row justify-end self-end gap-4">
            <AlertDialogCancel className="h-[4.5rem] min-w-0 flex-1 whitespace-normal px-4 text-center text-[clamp(1.125rem,2.5vw,1.5rem)] sm:max-w-[16rem] sm:flex-none sm:min-w-[12rem]" style={{ backgroundColor: '#f15025', color: '#fff' }} onClick={dismissRecorderRoutingWarning}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="h-[4.5rem] min-w-0 flex-1 whitespace-normal px-4 text-center text-[clamp(1.125rem,2.5vw,1.5rem)] sm:max-w-[16rem] sm:flex-none sm:min-w-[12rem]"
              disabled={!activeJamPresetNavbarState?.path || jamPresetRuntimePending}
              onClick={() => {
                dismissRecorderRoutingWarning();
                handleJamEditPreset({ presetPath: activeJamPresetNavbarState?.path });
                setPresetEditorOpenLooperSettings(true);
              }}
            >
              Set Up Looper
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={Boolean(pendingSongOverwriteDialog)}>
        <AlertDialogContent
          style={{
            background: 'linear-gradient(180deg, var(--app-topbar) 0%, var(--app-surface) 100%)',
            borderColor: 'var(--app-border)',
            color: 'var(--app-text-primary)',
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingSongOverwriteDialog
                ? `Overwrite ${pendingSongOverwriteDialog.request.songName}'s recordings?`
                : 'Overwrite Song State?'}
            </AlertDialogTitle>
            <AlertDialogDescription style={{ color: 'var(--app-text-muted)' }}>
              Loading this song can replace the current tape state.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="space-y-2 text-sm" style={{ color: 'var(--app-text-primary)' }}>
            {overwriteDetailLines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => {
                if (!pendingSongOverwriteDialog) {
                  return;
                }

                void applySetlistSongSelection(pendingSongOverwriteDialog.request, {
                  signature: pendingSongOverwriteDialog.signature,
                  pluginSignature: pendingSongOverwriteDialog.pluginSignature,
                  summary: pendingSongOverwriteDialog.summary,
                  preserveTape: pendingSongOverwriteDialog.summary.tape,
                });
              }}
            >
              Keep Current
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!pendingSongOverwriteDialog) {
                  return;
                }

                void applySetlistSongSelection(pendingSongOverwriteDialog.request, {
                  signature: pendingSongOverwriteDialog.signature,
                  pluginSignature: pendingSongOverwriteDialog.pluginSignature,
                  summary: pendingSongOverwriteDialog.summary,
                });
              }}
            >
              Overwrite
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {mixerSurfaceState === 'pending' && (
        <MixerPendingSurface
          unavailable={Boolean(
            mixerContext.mixerUnavailable
            && (activeJamSong === null || mixerContext.songId === activeJamSong.id)
          )}
          onClose={() => setIsMixerOpen(false)}
        />
      )}
      {mixerSurfaceState === 'ready' && (
        <div className="fixed inset-0 z-50">
          <MixerErrorBoundary onClose={() => setIsMixerOpen(false)}>
            <MixerPage
              presetName={mixerContext.presetName}
              primaryText={mixerContext.primaryText ?? jamNavbarPrimaryText}
              secondaryText={mixerContext.secondaryText ?? jamNavbarSecondaryText}
              channels={mixerContext.channels}
              globalMuteEnabled={mixerContext.globalMuteEnabled}
              busBPhaseInvertEnabled={mixerContext.busBPhaseInvertEnabled}
              busBForcedMuted={mixerContext.busBForcedMuted}
              expressionAssignments={mixerContext.expressionAssignments}
              virtualLoopAvailability={mixerContext.virtualLoopAvailability}
              loadPersistedState={mixerContext.loadPersistedState}
              persistRuntimeState={mixerContext.persistRuntimeState}
              saveWithPreset={mixerContext.saveWithPreset}
              onCommit={handleMixerCommit}
              onSave={mixerContext.onSave}
              onClose={() => setIsMixerOpen(false)}
              onOpenSpectrum={() => {
                setIsMixerOpen(false);
                setIsSpectrumOpen(true);
              }}
            />
          </MixerErrorBoundary>
        </div>
      )}

      {isSpectrumOpen && (
        <div className="fixed inset-0 z-50">
          <SpectrumPage
            onBack={() => {
              setIsSpectrumOpen(false);
              setIsMixerOpen(true);
            }}
          />
        </div>
      )}

    </div>
    </FootswitchHintsContext.Provider>
  );
}
