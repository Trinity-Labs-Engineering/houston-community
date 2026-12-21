import { SamplePadControls, useSamplePads } from './models/presets/SamplePads';
import { useSceneReadyForUpdates } from '../../lib/deviceUpdates';
import type { PreparedPresetReference } from '../../lib/preparedSceneRuntime';
import { normaliseJamFootswitchMode, type JamFootswitchMode, type JamFootswitchRelease } from '../../lib/jamFootswitchMode';
/**
 * Overview: This file defines part of the components/views/JamMode.tsx module used by the app UI/runtime.
 */

import { useSongTempo, type SongTempoSession } from '../../lib/useSongTempo';
import { SongTempoDialog } from './models/song-editor/SongTempoDialog';
import { useState, useEffect, useRef, useCallback, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowDownToLine,
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  ArrowUpFromLine,
  AudioWaveform,
  Check,
  Copy,
  Edit2,
  Music,
  Repeat,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  connectHoustonApi,
  type FirmwareRouteState,
  type HoustonApi,
  type PreparedAdjacentSongScene,
} from '../../lib/houstonApi';
import {
  DEFAULT_PRESET_NAME,
  controlOutputStatesFromPresetPayload,
  presetFirmwareSettingsFromPayload,
  completeRouteFromPresetPayload,
  firmwareRouteStateFromPresetPayload,
  virtualLoopAvailabilityFromPresetPayload,
  type InputChannel,
} from '../../lib/presetEditorState';
import {
  MIXER_STRIPS,
  createDefaultMixerChannels,
  mixerPayloadFromPreset,
  levelToStripDb,
  mixerPayloadFromState,
  mixerStateFromPayload,
  mixerStateFromPresetPayload,
  type MixerChannel as Channel,
  type MixerStateSnapshot,
} from '../../lib/runtimeMixerState';
import type { MixerExpressionAssignments } from '../../lib/presetExpressionAssignments';
import type { AppTheme } from '../../lib/appTheme';
import type { TunerModel } from '../../lib/tunerPreferences';
import {
  shouldShowSlotIndicators,
  type SlotIndicatorMode,
} from '../../lib/slotIndicatorPreferences';
import { FLAME_THEME_COLOR } from '../../lib/themeColorChoices';
import { StompboxIcon } from '../icons/StompboxIcon';
import { animatePressSpin } from '../../lib/pressAnimation';
import { BankManager } from './BankManager';
import { LibrarySelectionDialog } from './models/library/LibrarySelectionDialog';
import { LibrarySortChips } from './models/library/LibrarySortChips';
import { PresetLibraryCard } from './models/library/PresetLibraryCard';
import {
  PRESET_LIBRARY_SORT_OPTIONS,
  comparePresetLibraryEntries,
  defaultPresetLibrarySortDirection,
  presetLibrarySortDirectionLabel,
  type PresetLibrarySortBy,
  type PresetLibrarySortDirection,
} from './models/library/presetLibrarySort';
import { PresetSlotBoard } from './models/presets/PresetSlotBoard';
import { JamFootswitchMenu } from './models/presets/JamFootswitchMenu';
import { StandalonePresetSlotDialog } from './models/presets/StandalonePresetSlotDialog';
import {
  JAM_UTILITY_ACTIONS,
  isMidiJamUtilityAction,
  DEFAULT_PAD_VOLUME,
  isSamplePadsUtility,
  isSongNavigationUtility,
  normaliseJamUtilityAction,
  soundPresetSlot,
  type JamMidiUtilityAction,
  type JamUtilityAction,
} from '../../lib/jamUtilities';
import {
  emptyMidiMessage,
  normaliseMidiMessages,
  type MidiMessageRow,
} from '../../lib/midiMessages';
import { MIDI_EXPRESSION_EVENT } from '../../lib/footswitchNavigation';
import { jamSlotTapIntent } from './models/presets/jamShiftInteraction';
import {
  RECORDER_FOOTSWITCH_ASSIGNMENTS,
  jamShiftPresentation,
} from './models/presets/jamShiftPresentation';
import { TopEdgeLevelGlow } from './models/audio/TopEdgeLevelGlow';
import { SwipeNavigationSurface } from './models/navigation/SwipeNavigationSurface';
import { PaletteSettingsDialog } from './models/ui/PaletteSettingsDialog';
import { collectUniqueTags } from './models/manager/managerBrowser';
import { useLiveLevelMeter } from '../../lib/liveLevelMeter';
import {
  DEFAULT_INVERT_ASSIGNMENTS,
  defaultFootswitchConfig,
  footswitchAssignmentPaletteIndex,
  type FootswitchConfig,
} from '../../lib/footswitchConfig';
import { recorderEnabledFromPreset, recorderVirtualOnly } from '../../lib/recorderPresetReadiness';
import { JamInlineRecorderWidget } from '@plugins/recorder8/frontend/JamInlineRecorderWidget';
import { JamInlineTunerWidget } from '@plugins/tuner/frontend/JamInlineTunerWidget';
import {
  SONG_LIBRARY_SORT_OPTIONS,
  type SongLibrarySortBy,
  type SongLibrarySortDirection,
  compareSongLibraryEntries,
  defaultSongLibrarySortDirection,
  movePresetSlots,
  remapSongPresetSlotAfterMove,
  songLibrarySortDirectionLabel,
} from './models/song-editor/songModels';
import {
  EMPTY_COLOR,
  colorSurfaceStyle,
  presetDisplayColor,
  presetSurfaceStyle,
  normaliseHexColor,
  paletteColor,
  useColorPaletteConfig,
} from '../../lib/colorPalettes';
import { resolveJamSongChainPosition } from '../../lib/jamSongChain';
import {
  loadVirtualStackPool,
  virtualStacksFromPresetPayload,
  type VirtualStackPool,
} from '../../lib/virtualStackRuntime';
import {
  preparedJamSceneOwnerId,
  preparedJamSceneRevision,
} from '../../lib/preparedSceneRuntime';
import { MidiConnectorIcon } from './models/preset-editor/MidiConnectorIcon';
import { MidiUtilityEditor } from './models/midi/MidiUtilityEditor';
import { AutoFitText } from './models/ui/AutoFitText';
import {
  loadActiveMyPedalboardNumber,
  loadMyPedalboardState,
  loadMyPedalboardStateFromApi,
  type StoredPedal,
} from '../../lib/myPedalboardStorage';
import {
  DEFAULT_STOMPBOX_ORDER,
  stompboxPresetPayload,
  stompboxDisplayState,
  stompboxRoute,
  swapStompboxOrder,
  type StompboxDisplayState,
} from '../../lib/stompboxMode';
import {
  completeAppProgress,
  failAppProgress,
  hideAppProgress,
  showAppProgress,
  updateAppProgress,
  waitForAppProgressPaint,
} from '../../lib/appProgress';
import {
  averageGuitarixDspUsagePercent,
  jamPresetIndicatorFacts,
  type JamPresetIndicatorFacts,
  type JamPresetType,
} from '../../lib/jamPresetIndicators';
import {
  DEFAULT_JAM_MASTER_ROUTING,
  loadJamMasterRouting,
  saveJamMasterRouting,
  withJamMasterRouting,
  type JamMasterRoutingModes,
} from '../../lib/jamMasterRouting';

// The recorder captures before the physical Bus A/B attenuators.  Keep this
// below 1 so its waveform remains a useful indication of the captured signal
// while still reflecting the perceived output balance.
const ATTENUATOR_WAVEFORM_WEIGHT = 1.0;

// Type contract: describes structured data used by this module.
interface JamPreset {
  id: number;
  name: string;
  description: string;
  tag?: string;
  color: string;
  tempo: number;
  volume: number;
  mixerState: MixerStateSnapshot;
  mixerSettings: Channel[];
  mixerResolved?: boolean;
  path?: string;
  footswitchMode?: JamFootswitchMode;
  utilityAction?: JamUtilityAction;
  pedals?: number;
  createdAt?: string;
  looperEnabled?: boolean;
  routePayload?: Record<string, unknown>;
}

interface JamStompboxMode {
  pedals: (StoredPedal | null)[];
  enabled: boolean[];
  input: InputChannel;
  order: number[];
  previousRoute: FirmwareRouteState | null;
  previousSlotId: number | null;
  previousPath: string | null;
}

interface JamEditRequest {
  presetPath?: string;
  slotId?: number;
  preferredColor?: string;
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

interface JamPresetDeletionRequest {
  token: number;
  presetPath: string;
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
  progressLabel?: string;
  progressDetail?: string;
}

interface JamSongChainRuntimeSong {
  id: string;
  name: string;
  presets: JamSongLoadRequest['presets'];
  deletedSlots: Set<number>;
  defaultPresetSlot?: number;
  tempo?: number | null;
  tempoSource?: 'unset' | 'auto' | 'manual';
  timeSignatureNumerator?: number;
  timeSignatureDenominator?: number;
  countInBars?: number;
}

interface PreparedAdjacentSongTarget extends PreparedAdjacentSongScene {
  pathKey: string | null;
}

type PreparedSongNavigationActivator = (songId: string) => Promise<boolean>;

interface JamBlankSongRequest {
  token: number;
}

// Type contract: describes structured data used by this module.
interface ApiPresetListEntry {
  id?: string;
  name?: string;
  path?: string;
  pedals?: number;
  color?: string;
  tag?: string;
  createdAt?: string;
  creation_time?: string;
  metadata?: Record<string, unknown>;
}

// Type contract: describes structured data used by this module.
export interface JamTempoControl {
  bpm: number | null;
  onEdit: () => void;
}

interface JamModeProps {
  audioOwnedByEditor?: boolean;
  onTempoControlChange?: (control: JamTempoControl | null) => void;
  songLibraryReady?: boolean;
  onRestoreSong?: (songId: string, chain?: unknown) => NonNullable<JamModeProps['songLibrary']>[number] | void;
  globalMuteOverride?: boolean;
  onRestoreGlobalMute?: () => void;
  initialBlankSong?: boolean;
  initialSongSession?: (JamSongLoadRequest & { selectedPresetSlot?: number | null }) | null;
  initialExternalPreset?: JamExternalPresetLoadRequest | null;
  initialRuntimeSelection?: {
    songRoutingApplied?: boolean;
    slotId: number | null;
    path?: string;
  } | null;
  onInitialRuntimeSelectionConsumed?: () => void;
  onMixerOpen?: (context: {
    presetName: string;
    songId?: string | null;
    channels?: Channel[];
    mixerUnavailable?: boolean;
    globalMuteEnabled?: boolean;
    busBPhaseInvertEnabled?: boolean;
    busBForcedMuted?: boolean;
    virtualLoopAvailability?: Record<1 | 2, boolean>;
    expressionAssignments?: MixerExpressionAssignments;
    onStateChange?: (state: MixerStateSnapshot) => void;
    onSave?: (state: MixerStateSnapshot) => void | Promise<void>;
  }) => void;
  onPresetsChange?: (presets: JamPreset[], deletedSlots: Set<number>) => void;
  onActivePresetChange?: (preset: {
    name: string;
    tag: string;
    slotId: number | null;
    color: string;
    path?: string;
    source?: 'midi' | 'library';
    activationNonce: number;
    recorderEnabled?: boolean;
    recorderVirtualOnly?: boolean;
    recorderRoute: FirmwareRouteState | null;
    presetPayload?: Record<string, unknown>;
    preparedScene?: PreparedPresetReference;
  } | null) => void;
  onPresetRuntimePendingChange?: (pending: boolean) => void;
  onEditPreset?: (request?: JamEditRequest) => void;
  incomingPresetAssignment?: JamPresetAssignment | null;
  onPresetAssignmentApplied?: (token: number) => void;
  incomingExternalPresetLoad?: JamExternalPresetLoadRequest | null;
  onExternalPresetLoadApplied?: (token: number) => void;
  incomingPresetDeletion?: JamPresetDeletionRequest | null;
  onPresetDeletionApplied?: (token: number) => void;
  incomingPresetReload?: { token: number } | null;
  onPresetReloadApplied?: (token: number) => void;
  incomingSongLoad?: JamSongLoadRequest | null;
  onSongLoadApplied?: (token: number) => void;
  incomingBlankSongRequest?: JamBlankSongRequest | null;
  onBlankSongRequestApplied?: (token: number) => void;
  songLibrary?: {
    id: string;
    name: string;
    artist?: string;
    tag?: string;
    color?: string;
    createdAt?: string;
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
    presetCount: number;
    defaultPresetSlot?: number;
    tempo?: number | null;
    tempoSource?: 'unset' | 'auto' | 'manual';
    timeSignatureNumerator?: number;
    timeSignatureDenominator?: number;
    countInBars?: number;
  }[];
  onSongUpdate?: (update: {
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
  }) => void;
  onSetlistUpdate?: (update: {
    setlistId: string;
    name: string;
    tag: string;
    color: string;
  }) => void;
  songChain?: {
    source?: 'setlist' | 'song-manager';
    songs: JamSongChainRuntimeSong[];
    activeIndex: number;
    setlistId?: string;
    setlistName?: string;
    setlistTag?: string;
    setlistColor?: string;
  } | null;
  onNavigateSongChain?: (direction: 'previous' | 'next') => void;
  onPreparedSongNavigationChange?: (
    activator: PreparedSongNavigationActivator | null,
  ) => void;
  onCreateSong?: (settings: { name: string; tag: string; color: string }) => Promise<boolean>;
  onSaveSong?: () => Promise<boolean>;
  isSongDirty?: boolean;
  isSongSaving?: boolean;
  theme?: AppTheme;
  showInlineTuner?: boolean;
  tunerModel?: TunerModel;
  slotIndicatorMode?: SlotIndicatorMode;
  showInlineRecorder?: boolean;
  samplePadsOpen?: boolean;
  onSamplePadsOpenChange?: (open: boolean) => void;
  presetRuntimePending?: boolean;
  recorderPlaying?: boolean;
  looperActive?: boolean;
  recorderFootswitchLabels?: readonly string[];
  recorderAvailable?: boolean;
  onRecorderPlaybackChange?: (playing: boolean) => void;
  footswitchConfig?: FootswitchConfig;
  onShiftMenuOpen?: () => void;
  onShiftMenuAction?: (slotId: number) => void;
  onUtilityAction?: (action: JamUtilityAction) => void;
  activeUtilityActions?: readonly JamUtilityAction[];
  recorderTracksOpen?: boolean;
  recorderTrackPage?: number;
  onRecorderTrackPageToggle?: () => void;
  recorderUsesPresetSlots?: boolean;
  onMainPanelSwipeLeft?: () => void;
  onMainPanelSwipeRight?: () => void;
  onStompboxStateChange?: (state: StompboxDisplayState | null) => void;
  onStompboxPedalboardOpen?: () => void;
  stompboxPedalboardRefreshToken?: number;
}

const defaultMixerSettings = createDefaultMixerChannels();

const SLOT_ACTION_CONFIRM_TIMEOUT_MS = 3200;

const jamExpressionStyle = {
  '--jam-expression-value': 0,
} as CSSProperties;

function JamSlotIndicator({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span
      className="relative flex shrink-0 items-center justify-center text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.75)]"
      role="img"
      aria-label={label}
      title={label}
    >
      {children}
    </span>
  );
}

function DspLoadIndicator({ value }: { value: number | undefined }) {
  const percent = value === undefined ? null : Math.max(0, Math.round(value));
  const gaugePercent = Math.min(100, percent ?? 0);
  return (
    <JamSlotIndicator label={percent === null ? 'Virtual DSP Estimate Pending' : `Estimated Virtual DSP Load ${percent}%`}>
      <svg aria-hidden="true" viewBox="0 0 40 40" className="h-full w-full">
        <path d="M 7 25 A 13 13 0 0 1 33 25" fill="none" stroke="currentColor" strokeOpacity="0.82" strokeWidth="2.8" strokeLinecap="round" />
        <g transform={`rotate(${gaugePercent * 1.8} 20 25)`}>
          <path d="M 9 25 L 20 23.7 L 22 25 L 20 26.3 Z" fill="currentColor" />
        </g>
        <circle cx="20" cy="25" r="2" fill="currentColor" />
        <text x="20" y="36" textAnchor="middle" fill="currentColor" fontSize="8.5" fontWeight="800">
          {percent === null ? '--%' : `${percent}%`}
        </text>
      </svg>
    </JamSlotIndicator>
  );
}

function AmpStackIndicator({ index }: { index: number }) {
  return (
    <JamSlotIndicator label={`Amp Stack ${index}`}>
      <svg aria-hidden="true" viewBox="0 0 40 40" className="h-full w-full">
        <rect x="5.5" y="8" width="27" height="23" rx="3" fill="none" stroke="currentColor" strokeWidth="2.4" />
        <line x1="7" y1="15" x2="31" y2="15" stroke="currentColor" strokeWidth="2" />
        <circle cx="11" cy="11.5" r="1.2" fill="currentColor" />
        <circle cx="15.5" cy="11.5" r="1.2" fill="currentColor" />
        <circle cx="19.5" cy="23" r="5.8" fill="none" stroke="currentColor" strokeWidth="2" />
        <circle cx="19.5" cy="23" r="1.5" fill="currentColor" />
      </svg>
      <span className="absolute right-0 top-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-black/70 px-0.5 text-[0.65rem] font-black leading-none">
        {index}
      </span>
    </JamSlotIndicator>
  );
}

function RecorderReadyIndicator() {
  return (
    <JamSlotIndicator label="Recorder Ready">
      <Repeat aria-hidden="true" className="h-6 w-6" />
      <span className="absolute bottom-0 right-0 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-black">
        <Check aria-hidden="true" className="h-3 w-3 stroke-[3.5]" />
      </span>
    </JamSlotIndicator>
  );
}

function ExpressionValueIndicator({ pedal }: { pedal: 1 | 2 }) {
  return (
    <JamSlotIndicator label={`Expression ${pedal} Value`}>
      <svg
        data-jam-expression-pedal={pedal}
        role="meter"
        aria-label={`Expression ${pedal} value`}
        aria-valuemin={0}
        aria-valuemax={127}
        aria-valuenow={0}
        viewBox="0 0 40 40"
        className="h-full w-full"
        style={jamExpressionStyle}
      >
        <path d="M 7 27 A 13 13 0 0 1 33 27" fill="none" stroke="currentColor" strokeOpacity="0.82" strokeWidth="2.8" strokeLinecap="round" />
        <g
          style={{
            transform: 'rotate(calc(var(--jam-expression-value, 0) * 180deg))',
            transformOrigin: '20px 27px',
          }}
        >
          <path d="M 9 27 L 20 25.7 L 22 27 L 20 28.3 Z" fill="currentColor" />
        </g>
        <circle cx="20" cy="27" r="2" fill="currentColor" />
        <text x="20" y="37" textAnchor="middle" fill="currentColor" fontSize="7.5" fontWeight="800">EXP{pedal}</text>
      </svg>
    </JamSlotIndicator>
  );
}

function PresetTypeIndicator({ type }: { type: JamPresetType }) {
  const label = type === 'analog' ? 'Analog Preset' : type === 'virtual' ? 'Virtual-Only Preset' : 'Combined Analog and Virtual Preset';
  return (
    <JamSlotIndicator label={label}>
      {type === 'analog' ? (
        <StompboxIcon aria-hidden="true" className="h-6 w-6" />
      ) : type === 'virtual' ? (
        <AudioWaveform aria-hidden="true" className="h-7 w-7" />
      ) : (
        <span aria-hidden="true" className="relative h-8 w-8">
          <StompboxIcon className="absolute bottom-0 left-0 h-5 w-5" />
          <AudioWaveform className="absolute right-0 top-0 h-5 w-5" />
        </span>
      )}
    </JamSlotIndicator>
  );
}

function presetIndicatorElements(
  facts: JamPresetIndicatorFacts,
  dspEstimate: number | undefined,
  ampStackIndex: number | undefined,
): ReactNode[] {
  return [
    ...(facts.usesVirtualLoops ? [<DspLoadIndicator key="dsp" value={dspEstimate} />] : []),
    ...(facts.usesMidi ? [
      <JamSlotIndicator key="midi" label="Sends MIDI on Activation">
        <MidiConnectorIcon aria-hidden="true" className="h-6 w-6" />
      </JamSlotIndicator>,
    ] : []),
    ...(ampStackIndex === undefined ? [] : [<AmpStackIndicator key="amp" index={ampStackIndex} />]),
    ...(facts.recorderCapable ? [<RecorderReadyIndicator key="recorder" />] : []),
    ...facts.expressionPedals.map((pedal) => <ExpressionValueIndicator key={`expression-${pedal}`} pedal={pedal} />),
    <PresetTypeIndicator key="type" type={facts.presetType} />,
  ];
}

type JamSlotActionIntent = {
  kind: 'delete';
  slotId: number;
};

type JamCopyMode = {
  sourceSlotId: number;
  targetSlotIds: Set<number>;
};

interface PreparedSongScenesHandle {
  key: string;
  songId: string;
  revision: string;
  promise: Promise<Awaited<ReturnType<HoustonApi['prepareSongScenes']>> | null>;
  response?: Awaited<ReturnType<HoustonApi['prepareSongScenes']>> | null;
}

function preparedBankHasSlot(response: Awaited<ReturnType<HoustonApi['prepareSongScenes']>>, slotId: number): boolean {
  const readySlots = response.preparedSongScenes?.readySlots;
  return response.ok && Array.isArray(readySlots) && readySlots.includes(slotId);
}

function preparedBankHasAdjacentScene(
  response: Awaited<ReturnType<HoustonApi['prepareSongScenes']>>,
  target: PreparedAdjacentSongScene,
): boolean {
  const readyScenes = response.preparedSongScenes?.readyAdjacentScenes;
  return response.ok && Array.isArray(readyScenes) && readyScenes.some((entry) => (
    isRecord(entry)
    && entry.songId === target.songId
    && entry.revision === target.revision
    && entry.slot === target.slot
  ));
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

function waitForAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

async function waitForAnimationFrames(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await waitForAnimationFrame();
  }
}

/**
 * Handle colorForIndex behavior for this module.
 */
function colorForIndex(index: number): string {
  return paletteColor('preset', index);
}

function extractPresetTag(source: unknown): string | undefined {
  if (typeof source !== 'string') {
    return undefined;
  }

  const tag = source.trim();
  if (!tag) {
    return undefined;
  }

  if (tag === 'Custom preset' || tag === 'Library preset' || tag === 'Empty preset') {
    return undefined;
  }

  return tag;
}

function normaliseMixerState(source?: unknown): MixerStateSnapshot {
  return mixerStateFromPayload(source);
}

function mixerStatesMatch(left: MixerStateSnapshot, right: MixerStateSnapshot): boolean {
  const leftAssignments = left.expressionAssignments ?? {};
  const rightAssignments = right.expressionAssignments ?? {};
  return left.globalMuteEnabled === right.globalMuteEnabled
    && left.busBPhaseInvertEnabled === right.busBPhaseInvertEnabled
    && MIXER_STRIPS.every((strip) => (
      (leftAssignments[strip.id] ?? null)
        === (rightAssignments[strip.id] ?? null)
    ))
    && MIXER_STRIPS.every((_, index) => {
      const leftChannel = left.channels[index];
      const rightChannel = right.channels[index];
      return leftChannel?.level === rightChannel?.level
        && Boolean(leftChannel?.mute) === Boolean(rightChannel?.mute)
        && Boolean(leftChannel?.solo) === Boolean(rightChannel?.solo);
    });
}

function presetPayloadWithMixerState(
  payload: Record<string, unknown>,
  mixerState: MixerStateSnapshot,
  fallbackPresetName: string,
): Record<string, unknown> {
  const existingMixer = isRecord(payload.mixer) ? payload.mixer : {};
  const existingMixerMetadata = isRecord(existingMixer.metadata) ? existingMixer.metadata : {};
  const presetLabel =
    typeof payload.name === 'string' && payload.name.trim()
      ? payload.name.trim()
      : fallbackPresetName;
  const mixer = mixerPayloadFromState(mixerState, {
    name: `${presetLabel} Mixer`,
    metadata: existingMixerMetadata,
  });
  const mixerChannels = Array.isArray(mixer.channels) ? mixer.channels : mixerState.channels;

  return {
    ...payload,
    mixer,
    // Merged presets expose these compatibility projections alongside the
    // dependency-backed mixer. Keep every representation aligned while this
    // payload is retained in Jam Mode's activation cache.
    mixerSettings: mixerChannels,
    mixerChannels,
  };
}

function mixerStateFromJamSource(source: unknown): MixerStateSnapshot {
  return mixerStateFromPresetPayload(source, source);
}

function isSimplePresetPayload(source: unknown): boolean {
  if (!isRecord(source)) {
    return false;
  }
  const metadata = isRecord(source.metadata) ? source.metadata : {};
  const uiState = isRecord(metadata.ui_state) ? metadata.ui_state : {};
  return (uiState.path_b_mode ?? metadata.path_b_mode) === 'choose';
}

function mixerRouteTargetsFromState(mixerState: MixerStateSnapshot, busBForcedMuted = false): {
  bus: 'a' | 'b';
  attenuationDb: number;
  mute: boolean;
}[] {
  return MIXER_STRIPS
    .filter((strip) => strip.type === 'bus' && (strip.bus === 'BUSA' || strip.bus === 'BUSB'))
    .map((strip) => {
      const channel = mixerState.channels[strip.sourceIndex];
      const channelDb = Number(channel?.db);
      const db = Number.isFinite(channelDb) ? channelDb : levelToStripDb(strip, channel?.level ?? 0);
      return {
        bus: strip.bus === 'BUSA' ? 'a' : 'b',
        attenuationDb: Math.round(Math.max(0, -db) * 100) / 100,
        mute: Boolean(channel?.mute) || (busBForcedMuted && strip.bus === 'BUSB'),
      };
    });
}

function recorderWaveformGainsFromMixerState(mixerState: MixerStateSnapshot): { left: number; right: number } {
  const gainForBus = (bus: 'BUSA' | 'BUSB') => {
    const strip = MIXER_STRIPS.find((candidate) => candidate.type === 'bus' && candidate.bus === bus);
    if (!strip) return 1;
    const db = levelToStripDb(strip, mixerState.channels[strip.sourceIndex]?.level ?? 100);
    return Math.pow(10, (Math.min(0, db) * ATTENUATOR_WAVEFORM_WEIGHT) / 20);
  };

  return { left: gainForBus('BUSA'), right: gainForBus('BUSB') };
}

function virtualMixerLevelsFromState(mixerState: MixerStateSnapshot): {
  stripId: string;
  level: number;
}[] {
  return MIXER_STRIPS
    .filter((strip) => strip.type !== 'bus')
    .map((strip) => ({
      stripId: strip.id,
      level: mixerState.channels[strip.sourceIndex]?.level ?? 0,
    }));
}

async function applyMixerStateToRuntime(
  api: HoustonApi,
  mixerState: MixerStateSnapshot,
  options: { includeBusLevels: boolean; includeVirtualLevels: boolean; includeGlobalControls: boolean },
): Promise<void> {
  const stripIdsToApply = new Set(
    MIXER_STRIPS
      .filter((strip) => (
        (strip.type === 'bus' && options.includeBusLevels) ||
        (strip.type !== 'bus' && options.includeVirtualLevels)
      ))
      .map((strip) => strip.id),
  );

  for (const strip of MIXER_STRIPS) {
    if (!stripIdsToApply.has(strip.id)) {
      continue;
    }
    const channel = mixerState.channels[strip.sourceIndex];
    const response = await api.setMixerStripLevel(strip.id, channel?.level ?? 0);
    if (!response.ok) {
      console.warn('Jam mixer level apply failed', response.error ?? 'Unknown error');
    }
  }

  if (!options.includeGlobalControls) {
    return;
  }

  const muteResponse = await api.setMixerGlobalMute(mixerState.globalMuteEnabled);
  if (!muteResponse.ok) {
    console.warn('Jam mixer global mute apply failed', muteResponse.error ?? 'Unknown error');
  }
  const phaseResponse = await api.setMixerBusBPhaseInvert(mixerState.busBPhaseInvertEnabled);
  if (!phaseResponse.ok) {
    console.warn('Jam mixer phase apply failed', phaseResponse.error ?? 'Unknown error');
  }
}

/**
 * Build EmptySlot.
 */
function buildEmptySlot(slot: number): JamPreset {
  const mixerState = normaliseMixerState(defaultMixerSettings);
  return {
    id: slot,
    name: `Preset ${slot}`,
    description: 'Empty preset',
    tag: undefined,
    color: EMPTY_COLOR,
    tempo: 120,
    volume: 75,
    mixerState,
    mixerSettings: mixerState.channels,
  };
}

function utilityPresetDescription(action: JamUtilityAction): string {
  if (isMidiJamUtilityAction(action)) {
    const count = action.messages.filter((message) => (
      message.channel !== ''
      && message.programChange !== ''
      && (message.type === 'pc' || message.controlChange !== '')
    )).length;
    return `Send ${count} MIDI ${count === 1 ? 'command' : 'commands'}`;
  }
  switch (isSamplePadsUtility(action) ? 'Sample Pads' : action) {
    case 'Toggle Tuner':
      return 'Open or close the tuner';
    case 'Toggle Recorder':
      return 'Open or close the recorder';
    case 'Sample Pads':
      return 'Play kit samples with the footswitches';
    case 'Toggle Stompbox Mode':
      return 'Enter or leave Stompbox Mode';
    case 'Previous Song':
      return 'Load the previous song in the song chain';
    case 'Next Song':
      return 'Load the next song in the song chain';
    case 'Toggle Global Mute':
      return 'Mute or restore all output';
  }
}

function normaliseMidiUtilityObject(value: unknown): JamMidiUtilityAction | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  // MIDI utilities are stored as Houston Objects, whose document type is
  // `MidiUtility`. Convert that document shape back to the action shape used
  // by Jam slots at the UI boundary.
  const action = normaliseJamUtilityAction({
    ...(value as Record<string, unknown>),
    type: 'midi',
  });
  return action && isMidiJamUtilityAction(action) ? action : undefined;
}

function mergeMidiUtilities(...collections: readonly JamMidiUtilityAction[][]): JamMidiUtilityAction[] {
  const utilities = new Map<string, JamMidiUtilityAction>();
  collections.flat().forEach((utility) => utilities.set(utility.id, utility));
  return Array.from(utilities.values());
}

function utilityPresentation(action: JamUtilityAction) {
  if (isMidiJamUtilityAction(action)) {
    return {
      label: action.name,
      icon: <MidiConnectorIcon aria-hidden="true" />,
      accentColor: FLAME_THEME_COLOR,
    };
  }
  return jamShiftPresentation(isSamplePadsUtility(action) ? 'Sample Pads' : action);
}

/**
 * Normalise ApiPreset.
 */
function normaliseApiPreset(entry: unknown, index: number): JamPreset | null {
  if (!entry || typeof entry !== 'object') {
    return null;
  }

  const raw = entry as ApiPresetListEntry;
  if (typeof raw.name !== 'string' || typeof raw.path !== 'string') {
    return null;
  }

  const metadata = raw.metadata && typeof raw.metadata === 'object' ? raw.metadata : {};
  const mixerState = normaliseMixerState(defaultMixerSettings);
  const color = normaliseHexColor(
    raw.color ?? (metadata as Record<string, unknown>).color,
    colorForIndex(index),
  );
  const tag = raw.tag ?? (metadata as Record<string, unknown>).tag;
  const createdAt = typeof raw.createdAt === 'string'
    ? raw.createdAt
    : typeof (metadata as Record<string, unknown>).created_at === 'string'
      ? String((metadata as Record<string, unknown>).created_at)
      : typeof (metadata as Record<string, unknown>).createdAt === 'string'
        ? String((metadata as Record<string, unknown>).createdAt)
        : typeof raw.creation_time === 'string'
          ? raw.creation_time
          : undefined;

  return {
    id: index + 1,
    name: raw.name,
    description:
      typeof tag === 'string'
        ? String(tag)
        : 'Library preset',
    tag: extractPresetTag(tag),
    color,
    tempo:
      typeof (metadata as Record<string, unknown>).tempo === 'number'
        ? Number((metadata as Record<string, unknown>).tempo)
        : 120,
    volume:
      typeof (metadata as Record<string, unknown>).volume === 'number'
        ? Number((metadata as Record<string, unknown>).volume)
        : 75,
    mixerState,
    mixerSettings: mixerState.channels,
    path: raw.path,
    pedals: Number.isFinite(raw.pedals) ? Number(raw.pedals) : undefined,
    createdAt,
    looperEnabled: recorderEnabledFromPreset(entry as Record<string, unknown>),
  };
}

/**
 * Handle hydrateSlot behavior for this module.
 */
function hydrateSlot(slot: number, preset: JamPreset): JamPreset {
  const mixerState = mixerStateFromJamSource(preset);
  return {
    ...preset,
    id: slot,
    mixerState,
    mixerSettings: mixerState.channels,
    tag: extractPresetTag(preset.tag ?? preset.description),
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function routePayloadFromJamSlotSource(source: unknown): Record<string, unknown> | undefined {
  if (!isPlainRecord(source)) {
    return undefined;
  }
  const metadata = isPlainRecord(source.metadata) ? source.metadata : {};
  const uiState = isPlainRecord(metadata.ui_state) ? metadata.ui_state : {};
  const hasRoutePayload =
    source.route_iov !== undefined ||
    source.routeIov !== undefined ||
    source.route_state !== undefined ||
    source.route_bytes !== undefined ||
    source.bus_a !== undefined ||
    source.bus_b !== undefined ||
    uiState.bus_input_routing !== undefined ||
    uiState.bus_output_routing !== undefined ||
    uiState.iov_output_base_pair !== undefined ||
    uiState.virtual_loop_1_enabled !== undefined ||
    uiState.virtual_loop_2_enabled !== undefined;
  return hasRoutePayload ? { ...source } : undefined;
}

function routeSourceForJamPreset(
  loadedPreset: Record<string, unknown>,
  slotPreset?: JamPreset | null,
): Record<string, unknown> {
  // A complete disk preset owns its splits and virtual positions. Absence of
  // a split is meaningful even when an older slot snapshot still has taps.
  if (!slotPreset?.routePayload || completeRouteFromPresetPayload(loadedPreset)) {
    return loadedPreset;
  }
  const baseMetadata = isPlainRecord(loadedPreset.metadata) ? loadedPreset.metadata : {};
  const slotMetadata = isPlainRecord(slotPreset.routePayload.metadata) ? slotPreset.routePayload.metadata : {};
  const baseUiState = isPlainRecord(baseMetadata.ui_state) ? baseMetadata.ui_state : {};
  const slotUiState = isPlainRecord(slotMetadata.ui_state) ? slotMetadata.ui_state : {};
  return {
    ...slotPreset.routePayload,
    ...loadedPreset,
    metadata: {
      ...slotMetadata,
      ...baseMetadata,
      ui_state: {
        ...slotUiState,
        ...baseUiState,
      },
    },
  };
}

/**
 * Normalise JamSlot.
 */
function normaliseJamSlot(source: unknown, slot: number): JamPreset | null {
  if (!source || typeof source !== 'object') {
    return null;
  }

  const raw = source as Partial<JamPreset>;
  if (typeof raw.name !== 'string') {
    return null;
  }
  const mixerState = mixerStateFromJamSource(source);

  return {
    id: slot,
    name: raw.name,
    description: typeof raw.description === 'string' ? raw.description : 'Library preset',
    tag: extractPresetTag(typeof raw.tag === 'string' ? raw.tag : raw.description),
    color: normaliseHexColor(raw.color, colorForIndex(slot - 1)),
    tempo: typeof raw.tempo === 'number' ? raw.tempo : 120,
    volume: typeof raw.volume === 'number' ? raw.volume : 75,
    mixerState,
    mixerSettings: mixerState.channels,
    path: normaliseJamUtilityAction(raw.utilityAction) ? undefined : typeof raw.path === 'string' ? raw.path : undefined,
    footswitchMode: normaliseJamFootswitchMode(raw.footswitchMode),
    utilityAction: normaliseJamUtilityAction(raw.utilityAction),
    pedals: typeof raw.pedals === 'number' ? raw.pedals : undefined,
    routePayload: routePayloadFromJamSlotSource(source),
  };
}

function findFirstAvailableSlot(deletedSlots: Set<number>): number | null {
  for (let slot = 1; slot <= 5; slot += 1) {
    if (!deletedSlots.has(slot)) {
      return slot;
    }
  }

  return null;
}

function resolveDefaultSlot(
  deletedSlots: Set<number>,
  preferredSlot?: number | null,
): number {
  if (
    typeof preferredSlot === 'number' &&
    preferredSlot >= 1 &&
    preferredSlot <= 5 &&
    !deletedSlots.has(preferredSlot)
  ) {
    return preferredSlot;
  }
  return findFirstAvailableSlot(deletedSlots) ?? 1;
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

function adjacentPreparedSongTarget(
  song: JamSongChainRuntimeSong | null | undefined,
): PreparedAdjacentSongTarget | null {
  if (!song) {
    return null;
  }
  const deletedSlots = new Set(song.deletedSlots);
  const slot = (
    typeof song.defaultPresetSlot === 'number'
    && song.defaultPresetSlot >= 1
    && song.defaultPresetSlot <= 5
    && !deletedSlots.has(song.defaultPresetSlot)
    && !song.presets[song.defaultPresetSlot - 1]?.utilityAction
  )
    ? song.defaultPresetSlot
    : soundPresetSlot(song.presets, deletedSlots);
  if (slot === null) {
    return null;
  }
  const presetPath = song.presets[slot - 1]?.path;
  if (typeof presetPath !== 'string' || !presetPath.trim()) {
    return null;
  }
  const presetPaths = Array.from({ length: 5 }, (_, index) => {
    const path = song.presets[index]?.path;
    return !deletedSlots.has(index + 1) && typeof path === 'string' && path.trim()
      ? path
      : null;
  });
  const layoutSignature = JSON.stringify({
    presetPaths,
    deletedSlots: Array.from(deletedSlots).sort((left, right) => left - right),
  });
  return {
    songId: song.id,
    revision: preparedJamSceneRevision(song.id, layoutSignature, 0),
    slot,
    presetPath,
    presetPaths,
    deletedSlots: Array.from(deletedSlots).sort((left, right) => left - right),
    pathKey: normalisePresetPathKey(presetPath),
  };
}

function buildPresetLibraryMap(presets: JamPreset[]): Map<string, JamPreset> {
  const entries = presets
    .map((preset) => {
      const key = normalisePresetPathKey(preset.path);
      return key ? [key, preset] as const : null;
    })
    .filter((entry): entry is readonly [string, JamPreset] => entry !== null);
  return new Map(entries);
}

function mergePresetWithLibraryMetadata(preset: JamPreset, presetLibrary: Map<string, JamPreset>): JamPreset {
  const presetKey = normalisePresetPathKey(preset.path);
  if (!presetKey) {
    return preset;
  }

  const libraryPreset = presetLibrary.get(presetKey);
  if (!libraryPreset) {
    return preset;
  }

  const nextTag = extractPresetTag(libraryPreset.tag ?? libraryPreset.description ?? preset.tag ?? preset.description);
  const nextDescription = nextTag ?? preset.description;
  if (nextTag === preset.tag && nextDescription === preset.description) {
    return preset;
  }

  return {
    ...preset,
    tag: nextTag,
    description: nextDescription,
  };
}

/**
 * Narrow unknown payloads to object records.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Handle JamMode behavior for this module.
 */
export function JamMode({
  audioOwnedByEditor = false,
  onTempoControlChange,
  globalMuteOverride = false,
  onRestoreGlobalMute,
  initialBlankSong = false,
  initialSongSession = null,
  songLibraryReady = true,
  onRestoreSong,
  initialExternalPreset = null,
  initialRuntimeSelection = null,
  onInitialRuntimeSelectionConsumed,
  onMixerOpen,
  onPresetsChange,
  onActivePresetChange,
  onPresetRuntimePendingChange,
  onEditPreset,
  incomingPresetAssignment,
  onPresetAssignmentApplied,
  incomingExternalPresetLoad,
  onExternalPresetLoadApplied,
  incomingPresetDeletion,
  onPresetDeletionApplied,
  incomingPresetReload,
  onPresetReloadApplied,
  incomingSongLoad,
  onSongLoadApplied,
  incomingBlankSongRequest,
  onBlankSongRequestApplied,
  songLibrary = [],
  onSongUpdate,
  onSetlistUpdate,
  songChain = null,
  onNavigateSongChain,
  onPreparedSongNavigationChange,
  onCreateSong,
  onSaveSong,
  isSongDirty = false,
  isSongSaving = false,
  theme,
  showInlineTuner = false,
  tunerModel = 'classic',
  slotIndicatorMode = 'none',
  showInlineRecorder = false,
  samplePadsOpen = false, onSamplePadsOpenChange, presetRuntimePending = false,
  recorderPlaying = false,
  looperActive = false,
  recorderFootswitchLabels,
  recorderAvailable = false,
  onRecorderPlaybackChange,
  footswitchConfig = defaultFootswitchConfig(),
  onShiftMenuOpen,
  onShiftMenuAction,
  onUtilityAction,
  activeUtilityActions = [],
  recorderTracksOpen = false,
  recorderTrackPage = 0,
  onRecorderTrackPageToggle,
  recorderUsesPresetSlots = false,
  onMainPanelSwipeLeft,
  onMainPanelSwipeRight,
  onStompboxStateChange,
  onStompboxPedalboardOpen,
  stompboxPedalboardRefreshToken = 0,
}: JamModeProps) {
  const recorderControlsActive = !samplePadsOpen && showInlineRecorder && !recorderUsesPresetSlots && !footswitchConfig.inverted;
  const restrictLooperPresets = looperActive || showInlineRecorder || recorderPlaying;
  const restrictLooperPresetsRef = useRef(restrictLooperPresets);
  restrictLooperPresetsRef.current = restrictLooperPresets;
  const [presetPickerTab, setPresetPickerTab] = useState<'presets' | 'snapshots' | 'utilities'>('presets');
  const [padSlotId, setPadSlotId] = useState<number | null>(null);
  const [utilityPulse, setUtilityPulse] = useState<JamUtilityAction | null>(null);
  useEffect(() => {
    if (!utilityPulse) return;
    const timer = window.setTimeout(() => setUtilityPulse(null), 220);
    return () => window.clearTimeout(timer);
  }, [utilityPulse]);
  const colorPalettes = useColorPaletteConfig();
  const liveMeter = useLiveLevelMeter();
  const [audiblePresetPath, setAudiblePresetPath] = useState<string | null>(null);
  const resumeAudioPathRef = useRef<string | null>(null);
  const [selectedPreset, setSelectedPreset] = useState<number | null>(null);
  const [stompboxMode, setStompboxMode] = useState<JamStompboxMode | null>(null);
  const resumeStompboxRef = useRef<Pick<JamStompboxMode, 'enabled' | 'input' | 'order'> | null>(null);
  const stompboxModeRef = useRef<JamStompboxMode | null>(null);
  const queuedStompboxLoopsRef = useRef<number[]>([]);
  const stompboxBusyRef = useRef(false);
  const stompboxExitRequestedRef = useRef(false);
  const [presetDraft, setPresetDraft] = useState<{
    mode: JamStompboxMode; name: string; color: string; tag: string;
  } | null>(null);
  const [savingStompboxPreset, setSavingStompboxPreset] = useState(false);
  const [stompboxSaveError, setStompboxSaveError] = useState('');
  const [presetLibraryRevision, setPresetLibraryRevision] = useState(0);
  const [stompboxBusy, setStompboxBusy] = useState(false);
  const onStompboxStateChangeRef = useRef(onStompboxStateChange);
  onStompboxStateChangeRef.current = onStompboxStateChange;
  useEffect(() => () => {
    onStompboxStateChangeRef.current?.(null);
  }, []);
  const [standaloneActivePreset, setStandaloneActivePreset] = useState<(
    JamPreset & { source: 'midi' | 'library' }
  ) | null>(null);
  const [standaloneTargetSlot, setStandaloneTargetSlot] = useState<number | null>(null);
  const [presetActivationNonce, setPresetActivationNonce] = useState(0);
  const [presetActivationError, setPresetActivationError] = useState<string | null>(null);
  const [presets, setPresets] = useState<JamPreset[]>([
    buildEmptySlot(1),
    buildEmptySlot(2),
    buildEmptySlot(3),
    buildEmptySlot(4),
    buildEmptySlot(5),
  ]);
  const [availablePresets, setAvailablePresets] = useState<JamPreset[]>([]);
  const presetPickerSelectionTokenRef = useRef(0);
  const presetsRef = useRef(presets);
  presetsRef.current = presets;
  const [deletedSlots, setDeletedSlots] = useState<Set<number>>(new Set([1, 2, 3, 4, 5]));
  // Local state drives reactive UI updates when values change.
  const [isAddingPreset, setIsAddingPreset] = useState(false);
  const [slotToFill, setSlotToFill] = useState<number | null>(null);
  const [customMidiUtilities, setCustomMidiUtilities] = useState<JamMidiUtilityAction[]>([]);
  const [midiUtilityDraft, setMidiUtilityDraft] = useState<{
    id: string;
    name: string;
    messages: MidiMessageRow[];
  } | null>(null);
  // Local state drives reactive UI updates when values change.
  const [presetSearchQuery, setPresetSearchQuery] = useState('');
  const [presetSortBy, setPresetSortBy] = useState<PresetLibrarySortBy>('createdAt');
  const [presetSortDirection, setPresetSortDirection] = useState<PresetLibrarySortDirection>(
    defaultPresetLibrarySortDirection('createdAt'),
  );
  const [activeSongId, setActiveSongId] = useState<string | null>(null);
  const [activeSongName, setActiveSongName] = useState('');
  const [activeSongTag, setActiveSongTag] = useState('');
  const [activeSongDefaultPresetSlot, setActiveSongDefaultPresetSlot] = useState<number | null>(null);
  const [tempoSession, setTempoSession] = useState<SongTempoSession | null>(null);
  const [showTempoDialog, setShowTempoDialog] = useState(false);
  const [masterRouting, setMasterRouting] = useState(loadJamMasterRouting);
  const playbackRouting = standaloneActivePreset ? DEFAULT_JAM_MASTER_ROUTING : masterRouting;
  const [activeSongTempo, setActiveSongTempo] = useState<number | null>(null);
  const [activeSongTempoSource, setActiveSongTempoSource] = useState<'unset' | 'auto' | 'manual'>('unset');
  const [activeSongTimeSignatureNumerator, setActiveSongTimeSignatureNumerator] = useState(4);
  const [activeSongTimeSignatureDenominator, setActiveSongTimeSignatureDenominator] = useState(4);
  const [activeSongCountInBars, setActiveSongCountInBars] = useState(1);
  const [showSongSettings, setShowSongSettings] = useState(false);
  const [isCreatingSong, setIsCreatingSong] = useState(false);
  const [showEmptySongSaveDialog, setShowEmptySongSaveDialog] = useState(false);
  const [showSetlistSettings, setShowSetlistSettings] = useState(false);
  const [showSongCopyPicker, setShowSongCopyPicker] = useState(false);
  const [songCopyQuery, setSongCopyQuery] = useState('');
  const [songCopySortBy, setSongCopySortBy] = useState<SongLibrarySortBy>('createdAt');
  const [songCopySortDirection, setSongCopySortDirection] = useState<SongLibrarySortDirection>(
    defaultSongLibrarySortDirection('createdAt'),
  );
  const [activeSongColor, setActiveSongColor] = useState<string>(() => paletteColor('song', 0));
  const [songSettingsDraft, setSongSettingsDraft] = useState<{ name: string; tag: string; color: string }>({
    name: '',
    tag: '',
    color: paletteColor('song', 0),
  });
  const [setlistSettingsDraft, setSetlistSettingsDraft] = useState<{ name: string; tag: string; color: string }>({
    name: '',
    tag: '',
    color: paletteColor('setlist', 0),
  });
  const [showPresetLabelInPanel, setShowPresetLabelInPanel] = useState(false);
  const apiClientRef = useRef<HoustonApi | null>(null);
  const hasHydratedRef = useRef(false);
  const [isHydrated, setIsHydrated] = useState(false);
  // Capture the shell's active song once per mount. Later changes arrive
  // through explicit load requests, rather than the saved Jam UI snapshot.
  const initialSongSessionRef = useRef(initialSongSession);
  const resumeEmptySlotRef = useRef(false);
  // Read the latest library without restarting boot on each shell render.
  const songLibraryRef = useRef(songLibrary);
  songLibraryRef.current = songLibrary;
  const initialExternalPresetRef = useRef(initialExternalPreset);
  const initialBlankSongRef = useRef(initialBlankSong);
  const [isRestoringSong, setIsRestoringSong] = useState(Boolean(initialSongSession || incomingSongLoad));
  const [isRuntimeReady, setIsRuntimeReady] = useState(false);
  useSceneReadyForUpdates(isHydrated && isRuntimeReady);
  const [dspEstimates, setDspEstimates] = useState<Record<string, number | undefined>>({});
  const sampledDspPresetKeysRef = useRef(new Set<string>());
  const expressionValuesRef = useRef<Record<1 | 2, number>>({ 1: 0, 2: 0 });
  const runtimeApplyTokenRef = useRef(0);
  const directActivationTokenRef = useRef(0);
  const directAppliedSelectionRef = useRef<{
    songId: string | null;
    slotId: number | null;
    path: string | null;
  } | null>(null);
  const [preparedSongEpoch, setPreparedSongEpoch] = useState(0);
  const preparedSongScenesRef = useRef<PreparedSongScenesHandle | null>(null);
  const deferPoolPreparationRef = useRef(false);
  const confirmedPreparedSceneRef = useRef<PreparedPresetReference | undefined>();
  const virtualStackPoolRef = useRef<{
    signature: string;
    promise: Promise<VirtualStackPool>;
    presetPayloads: Map<string, Record<string, unknown>>;
  } | null>(null);
  const lastAppliedSelectionRef = useRef<string | null>(null);
  const initialRuntimeSelectionRef = useRef(initialRuntimeSelection);
  const lastExternalAssignmentTokenRef = useRef<number | null>(null);
  const lastExternalPresetLoadTokenRef = useRef<number | null>(null);
  const lastPresetDeletionTokenRef = useRef<number | null>(null);
  const lastPresetReloadTokenRef = useRef<number | null>(null);
  const hasPendingPresetReload = Boolean(incomingPresetReload
    && incomingPresetReload.token !== lastPresetReloadTokenRef.current);
  const lastSongLoadTokenRef = useRef<number | null>(null);
  const hasPendingIncomingSongLoad = Boolean(
    incomingSongLoad
    && incomingSongLoad.token !== lastSongLoadTokenRef.current,
  );
  useEffect(() => () => {
    lastSongLoadTokenRef.current = null;
    runtimeApplyTokenRef.current += 1;
    directActivationTokenRef.current += 1;
    stompboxModeRef.current = null;
  }, []);
  const lastBlankSongTokenRef = useRef<number | null>(null);
  const runtimeReadyReportedRef = useRef(false);
  const visualReadyReportedRef = useRef(false);
  const previousSelectedPresetRef = useRef<number | null>(null);
  const suppressNextPresetLabelRef = useRef(false);
  const presetLabelTimerRef = useRef<number | null>(null);
  const [armedSlotAction, setArmedSlotAction] = useState<JamSlotActionIntent | null>(null);
  const [copyMode, setCopyMode] = useState<JamCopyMode | null>(null);
  const [footswitchMenuSlot, setFootswitchMenuSlot] = useState<number | null>(null);
  const footswitchMenuTriggerRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const footswitchMenuPreset = footswitchMenuSlot !== null
    && !deletedSlots.has(footswitchMenuSlot)
    && !stompboxMode && !recorderControlsActive && !footswitchConfig.inverted && !copyMode
    ? presets.find((preset) => preset.id === footswitchMenuSlot && !preset.utilityAction) ?? null
    : null;
  const closeFootswitchMenu = useCallback(() => {
    setFootswitchMenuSlot(null);
    if (footswitchMenuSlot !== null) {
      footswitchMenuTriggerRefs.current[footswitchMenuSlot]?.focus({ preventScroll: true });
    }
  }, [footswitchMenuSlot]);
  useEffect(() => {
    setFootswitchMenuSlot((slot) => slot === null ? null : selectedPreset);
  }, [selectedPreset]);
  useEffect(() => {
    if (!footswitchMenuPreset) setFootswitchMenuSlot(null);
  }, [footswitchMenuPreset]);
  useEffect(() => {
    setFootswitchMenuSlot(null);
  }, [activeSongId, incomingSongLoad?.token, incomingBlankSongRequest?.token]);
  const activePreset = standaloneActivePreset ?? (
    selectedPreset !== null && !deletedSlots.has(selectedPreset) && !presets[selectedPreset - 1]?.utilityAction
      ? presets[selectedPreset - 1]
      : null
  );
  const selectedUtilityAction = selectedPreset !== null && !deletedSlots.has(selectedPreset)
    ? presets[selectedPreset - 1]?.utilityAction
    : undefined;
  const activePresetSource: 'standalone' | 'slot' | 'none' = standaloneActivePreset
    ? 'standalone'
    : activePreset
      ? 'slot'
      : 'none';
  const presetIndicatorFacts = presets.map((preset) => (
    jamPresetIndicatorFacts(preset.name, preset.routePayload)
  ));
  const canActivateLooperPreset = useCallback((preset: JamPreset | null | undefined) => (
    !restrictLooperPresetsRef.current || Boolean(preset?.utilityAction)
      || Boolean(preset && jamPresetIndicatorFacts(preset.name, preset.routePayload).recorderCapable)
  ), []);
  const expressionIndicatorSignature = presetIndicatorFacts
    .map((facts) => facts.expressionPedals.join(','))
    .join('|');
  const activePresetPath = activePreset?.path;
  const preparedSongPresetPaths = Array.from({ length: 5 }, (_, index) => {
    const slotId = index + 1;
    const path = presets[index]?.path;
    return !deletedSlots.has(slotId) && typeof path === 'string' && path.trim() ? path : null;
  });
  const preparedSongLayoutSignature = JSON.stringify({
    presetPaths: preparedSongPresetPaths,
    deletedSlots: Array.from(deletedSlots).sort((left, right) => left - right),
  });
  const preparedSceneOwnerId = preparedJamSceneOwnerId(
    activeSongId,
    preparedSongLayoutSignature,
  );
  const preparedSongRevision = preparedJamSceneRevision(
    preparedSceneOwnerId,
    preparedSongLayoutSignature,
    preparedSongEpoch,
  );
  const activeSongMatchesSongChain = Boolean(
    activeSongId
    && songChain?.source === 'setlist'
    && songChain.songs[songChain.activeIndex]?.id === activeSongId,
  );
  const adjacentPreparedSongScenes = activeSongMatchesSongChain
    ? songChain.songs
      .filter((_song, index) => Math.abs(index - songChain.activeIndex) === 1)
      .map(adjacentPreparedSongTarget)
      .filter((target): target is PreparedAdjacentSongTarget => target !== null)
    : [];
  const adjacentPreparedSongScenesSignature = JSON.stringify(
    adjacentPreparedSongScenes.map(({ pathKey: _pathKey, ...target }) => target),
  );
  const preparedSongScenesKey = `${preparedSceneOwnerId}::${preparedSongRevision}::${adjacentPreparedSongScenesSignature}`;
  const availablePresetTags = collectUniqueTags(availablePresets.map((preset) => preset.tag));
  const availableSongTags = collectUniqueTags(songLibrary.map((song) => song.tag));

  const getApiClient = useCallback(async (): Promise<HoustonApi | null> => {
    if (apiClientRef.current) {
      return apiClientRef.current;
    }

    const api = await connectHoustonApi();
    apiClientRef.current = api;
    return api;
  }, []);

  // Sample the two VLE lane meters only once after a virtual preset becomes
  // live. The result then stays static for the rest of this Jam session.
  useEffect(() => {
    if (activePresetSource !== 'slot' || selectedPreset === null || !activePreset?.routePayload) {
      return;
    }
    const facts = jamPresetIndicatorFacts(activePreset.name, activePreset.routePayload);
    if (!facts.usesVirtualLoops) return;
    const presetKey = normalisePresetPathKey(activePreset.path) ?? `slot-${selectedPreset}`;
    if (sampledDspPresetKeysRef.current.has(presetKey)) return;
    sampledDspPresetKeysRef.current.add(presetKey);

    let cancelled = false;
    let completed = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const api = await getApiClient();
        const response = await api?.getPerformanceStatus?.();
        if (cancelled) return;
        completed = true;
        const estimate = averageGuitarixDspUsagePercent(response);
        if (estimate !== null) {
          setDspEstimates((current) => ({ ...current, [presetKey]: estimate }));
        }
      })().catch(() => {
        completed = true;
      });
    }, 900);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (!completed) sampledDspPresetKeysRef.current.delete(presetKey);
    };
  }, [
    activePreset?.name,
    activePreset?.path,
    activePreset?.routePayload,
    activePresetSource,
    getApiClient,
    presetActivationNonce,
    selectedPreset,
  ]);

  // Houston already multiplexes expression events over one socket. Update all
  // visible needles on one animation frame so pedal motion never re-renders
  // Jam Mode or creates a subscription per preset slot.
  useEffect(() => {
    if (!expressionIndicatorSignature.replace(/\|/g, '')) return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    let animationFrame = 0;

    const paintExpressionValues = () => {
      animationFrame = 0;
      const root = document.querySelector('[data-jam-help="page"]');
      if (!root) return;
      ([1, 2] as const).forEach((pedal) => {
        const value = expressionValuesRef.current[pedal];
        root.querySelectorAll<SVGElement>(`[data-jam-expression-pedal="${pedal}"]`).forEach((indicator) => {
          indicator.style.setProperty('--jam-expression-value', String(value / 127));
          indicator.setAttribute('aria-valuenow', String(value));
        });
      });
    };
    const handleExpressionEvent = (event: { pedal: 1 | 2; value: number }) => {
      expressionValuesRef.current[event.pedal] = Math.max(0, Math.min(127, Math.round(event.value)));
      if (!animationFrame) animationFrame = window.requestAnimationFrame(paintExpressionValues);
    };
    const handleMidiExpression = (event: Event) => {
      const detail = (event as CustomEvent<{ pedal: 1 | 2; value: number }>).detail;
      if (detail) handleExpressionEvent(detail);
    };

    window.addEventListener(MIDI_EXPRESSION_EVENT, handleMidiExpression);
    animationFrame = window.requestAnimationFrame(paintExpressionValues);
    void getApiClient().then((api) => {
      if (!cancelled && api) unsubscribe = api.subscribeExpressionEvents(handleExpressionEvent, { replayLatest: true });
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
      if (animationFrame) window.cancelAnimationFrame(animationFrame);
      window.removeEventListener(MIDI_EXPRESSION_EVENT, handleMidiExpression);
    };
  }, [expressionIndicatorSignature, getApiClient]);

  const persistMidiUtility = useCallback(async (utility: JamMidiUtilityAction) => {
    const api = await getApiClient();
    // Older Houston backends can still run Jam mode; their utilities remain
    // embedded in the Jam snapshot until the backend is updated.
    if (!api || typeof api.saveMidiUtility !== 'function') {
      return;
    }
    const result = await api.saveMidiUtility(utility, { progressIntent: 'background' });
    if (!result.ok) {
      console.warn('MIDI utility persistence failed', result.error ?? 'Unknown error');
    }
  }, [getApiClient]);

  const invalidatePreparedSongScenes = useCallback(() => {
    preparedSongScenesRef.current = null;
    setPreparedSongEpoch((current) => current + 1);
  }, []);

  const ensurePreparedSongScenes = useCallback(() => {
    if (audioOwnedByEditor) return Promise.resolve(null);
    deferPoolPreparationRef.current = false;
    const key = preparedSongScenesKey;
    const existing = preparedSongScenesRef.current;
    if (existing?.key === key) {
      return existing.promise;
    }

    const songId = preparedSceneOwnerId;
    const revision = preparedSongRevision;
    const presetPaths = [...preparedSongPresetPaths];
    const deleted = Array.from(deletedSlots).sort((left, right) => left - right);
    const adjacentScenes = adjacentPreparedSongScenes.map(({ pathKey: _pathKey, ...target }) => target);
    const promise = (async () => {
      const api = await getApiClient();
      if (!api) {
        return null;
      }
      return api.prepareSongScenes(songId, revision, presetPaths, deleted, adjacentScenes);
    })();
    const handle: PreparedSongScenesHandle = { key, songId, revision, promise };
    preparedSongScenesRef.current = handle;
    void promise.then((response) => {
      handle.response = response;
      // A successful RPC can report a superseded or uninstalled bank.
      // Let the next recall retry preparation after the other request finishes.
      if (preparedSongScenesRef.current === handle
        && (!response?.ok || response.preparedSongScenes?.matchesRequest === false)) {
        preparedSongScenesRef.current = null;
      }
    });
    return promise;
  }, [
    audioOwnedByEditor,
    adjacentPreparedSongScenesSignature,
    deletedSlots,
    getApiClient,
    preparedSceneOwnerId,
    preparedSongLayoutSignature,
    preparedSongRevision,
    preparedSongScenesKey,
  ]);

  const rememberPreparedScene = useCallback((response: Awaited<ReturnType<HoustonApi['activatePreparedSongScene']>>) => {
    const scene = response.scene;
    confirmedPreparedSceneRef.current = scene && typeof scene.path === 'string'
      && typeof scene.songId === 'string' && typeof scene.revision === 'string'
      && typeof scene.generation === 'number' && typeof scene.slot === 'number'
      ? { songId: scene.songId, revision: scene.revision, generation: scene.generation, slot: scene.slot, path: scene.path }
      : undefined;
  }, []);

  const activatePreparedAdjacentSong = useCallback<PreparedSongNavigationActivator>(async (songId) => {
    if (audioOwnedByEditor) return false;
    directAppliedSelectionRef.current = null;
    const target = adjacentPreparedSongScenes.find((candidate) => candidate.songId === songId);
    if (!target) {
      return false;
    }
    selectionIntentRef.current += 1;
    const requestToken = directActivationTokenRef.current + 1;
    directActivationTokenRef.current = requestToken;
    runtimeApplyTokenRef.current += 1;
    let pendingNotified = false;
    const notifyPending = () => {
      if (!pendingNotified) {
        pendingNotified = true;
        onPresetRuntimePendingChange?.(true);
      }
    };
    try {
      if (restrictLooperPresetsRef.current) {
        const api = await getApiClient();
        const loaded = api && target.pathKey ? await api.loadPreset(target.pathKey).catch(() => null) : null;
        if (requestToken !== directActivationTokenRef.current || !loaded?.ok || !isRecord(loaded.preset)
          || !jamPresetIndicatorFacts('', loaded.preset).recorderCapable) return false;
      }
      const cached = preparedSongScenesRef.current;
      let prepared = cached?.key === preparedSongScenesKey ? cached.response : null;
      let api = apiClientRef.current;
      if (!prepared || !preparedBankHasAdjacentScene(prepared, target) || !api) {
        // Preparation may touch the resident graph. Preserve the pending
        // boundary throughout cold preparation and its failure paths.
        notifyPending();
        prepared = await ensurePreparedSongScenes();
        if (requestToken !== directActivationTokenRef.current) {
          return false;
        }
        if (!prepared || !preparedBankHasAdjacentScene(prepared, target)) {
          return false;
        }
        api = await getApiClient();
      }
      if (!api || requestToken !== directActivationTokenRef.current) {
        return false;
      }
      const activation = api.activatePreparedSongScene(
        target.songId,
        target.revision,
        target.slot,
        'preset',
        masterRouting,
      );
      // A physical/MIDI footswitch arrives as a discrete key event. Start the
      // ready scene request before publishing React pending state so its
      // synchronous render cannot delay the audible handoff.
      notifyPending();
      let response = await activation;
      if (requestToken !== directActivationTokenRef.current) {
        return false;
      }
      if (preparedActivationNeedsRefresh(response)) {
        preparedSongScenesRef.current = null;
        prepared = await ensurePreparedSongScenes();
        if (
          requestToken !== directActivationTokenRef.current
          || !prepared
          || !preparedBankHasAdjacentScene(prepared, target)
        ) {
          return false;
        }
        response = await api.activatePreparedSongScene(
          target.songId,
          target.revision,
          target.slot,
          'preset',
          masterRouting,
        );
      }
      if (
        requestToken !== directActivationTokenRef.current
        || !response.ok
        || response.superseded
      ) {
        if (!response.ok) {
          console.warn('Prepared adjacent-song activation failed', response.error ?? 'Unknown error');
        }
        return false;
      }

      rememberPreparedScene(response);
      // The destination song can now hydrate its remaining slots without
      // replaying the already-audible default scene.
      directAppliedSelectionRef.current = {
        songId: target.songId,
        slotId: target.slot,
        path: target.pathKey,
      };

      // Only this destination's default was warmed. Hydration prepares its
      // full five-slot bank and new neighbours after the audible handoff;
      // never advertise the remaining slots as ready before that completes.
      preparedSongScenesRef.current = null;
      return true;
    } finally {
      if (requestToken === directActivationTokenRef.current) {
        onPresetRuntimePendingChange?.(false);
      }
    }
  }, [
    audioOwnedByEditor,
    adjacentPreparedSongScenesSignature,
    ensurePreparedSongScenes,
    getApiClient,
    onPresetRuntimePendingChange,
    preparedSongScenesKey,
    songChain,
    masterRouting,
    rememberPreparedScene,
  ]);

  useEffect(() => {
    if (!onPreparedSongNavigationChange) {
      return;
    }
    if (songChain?.source !== 'setlist') {
      onPreparedSongNavigationChange(null);
      return;
    }
    onPreparedSongNavigationChange(activatePreparedAdjacentSong);
    return () => onPreparedSongNavigationChange(null);
  }, [
    activatePreparedAdjacentSong,
    onPreparedSongNavigationChange,
    songChain?.source,
  ]);

  useEffect(() => {
    if (
      !isHydrated
      || hasPendingIncomingSongLoad
      || !activeSongMatchesSongChain
      || activePresetSource !== 'slot'
      || selectedPreset === null
    ) {
      return;
    }
    // An adjacent scene becomes audible before the destination song finishes
    // hydrating. Rebuild that song's normal five-slot bank immediately after
    // hydration so subsequent within-song preset changes retain their usual
    // prepared switching path.
    void ensurePreparedSongScenes();
  }, [
    activePresetSource,
    activeSongMatchesSongChain,
    ensurePreparedSongScenes,
    hasPendingIncomingSongLoad,
    isHydrated,
    selectedPreset,
  ]);

  const flashPresetLabel = useCallback(() => {
    if (presetLabelTimerRef.current !== null) {
      window.clearTimeout(presetLabelTimerRef.current);
      presetLabelTimerRef.current = null;
    }
    setShowPresetLabelInPanel(true);
    presetLabelTimerRef.current = window.setTimeout(() => {
      setShowPresetLabelInPanel(false);
      presetLabelTimerRef.current = null;
    }, 2400);
  }, []);

  const resetArmedSlotAction = useCallback(() => {
    setArmedSlotAction(null);
    setCopyMode(null);
    setStandaloneTargetSlot(null);
  }, []);

  const resetToBlankSong = useCallback(() => {
    initialSongSessionRef.current = null;
    lastSongLoadTokenRef.current = null;
    setIsRestoringSong(false);
    runtimeApplyTokenRef.current += 1;
    directActivationTokenRef.current += 1;
    directAppliedSelectionRef.current = null;
    preparedSongScenesRef.current = null;
    virtualStackPoolRef.current = null;
    lastAppliedSelectionRef.current = null;
    resetArmedSlotAction();
    setStandaloneActivePreset(null);
    setSelectedPreset(null);
    setPresetActivationNonce((current) => current + 1);
    setPresets(Array.from({ length: 5 }, (_, index) => buildEmptySlot(index + 1)));
    setDeletedSlots(new Set([1, 2, 3, 4, 5]));
    deferPoolPreparationRef.current = false;
    setActiveSongId(null);
    setActiveSongName('');
    setActiveSongTag('');
    setActiveSongColor(paletteColor('song', 0, colorPalettes));
    setActiveSongDefaultPresetSlot(null);
    setTempoSession({ songId: null, bpm: null, source: 'unset', resume: false });
    setShowTempoDialog(false);
    setActiveSongTempo(null);
    setActiveSongTempoSource('unset');
    setActiveSongTimeSignatureNumerator(4);
    setActiveSongTimeSignatureDenominator(4);
    setActiveSongCountInBars(1);
    setIsAddingPreset(false);
    setSlotToFill(null);
    setPresetSearchQuery('');
    setPresetSortBy('createdAt');
    setPresetSortDirection(defaultPresetLibrarySortDirection('createdAt'));
    setShowSongCopyPicker(false);
    setSongCopyQuery('');
    setShowSongSettings(false);
    setIsCreatingSong(false);
    setShowSetlistSettings(false);
    setShowPresetLabelInPanel(false);
    suppressNextPresetLabelRef.current = true;
    onPresetRuntimePendingChange?.(false);
  }, [colorPalettes, onPresetRuntimePendingChange, resetArmedSlotAction]);

  const requestPresetActivation = useCallback((slotId: number | null, candidate?: JamPreset) => {
    if (!canActivateLooperPreset(candidate ?? (slotId === null ? null : presetsRef.current[slotId - 1]))) {
      setPresetActivationError('While the looper is active, choose a looper-enabled preset.');
      return;
    }
    setStandaloneActivePreset(null);
    setStandaloneTargetSlot(null);
    setSelectedPreset(slotId);
    setPresetActivationNonce((current) => current + 1);
  }, [canActivateLooperPreset]);

  const isSlotActionArmed = useCallback((kind: JamSlotActionIntent['kind'], slotId: number) => (
    armedSlotAction?.kind === kind && armedSlotAction.slotId === slotId
  ), [armedSlotAction]);

  const armOrConfirmSlotAction = useCallback((
    kind: JamSlotActionIntent['kind'],
    slotId: number,
    onConfirm: () => void,
  ) => {
    if (armedSlotAction?.kind === kind && armedSlotAction.slotId === slotId) {
      setArmedSlotAction(null);
      onConfirm();
      return;
    }
    setArmedSlotAction({ kind, slotId });
  }, [armedSlotAction]);

  useEffect(() => {
    if (!armedSlotAction) {
      return;
    }
    const timerId = window.setTimeout(() => {
      setArmedSlotAction(null);
    }, SLOT_ACTION_CONFIRM_TIMEOUT_MS);
    return () => window.clearTimeout(timerId);
  }, [armedSlotAction]);

  useEffect(() => {
    if (!armedSlotAction) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-jam-confirm-action="true"]')) {
        return;
      }
      setArmedSlotAction(null);
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [armedSlotAction]);

  const updateActiveSong = useCallback((patch: {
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
  }) => {
    if (!activeSongId) {
      return;
    }
    onSongUpdate?.({
      songId: activeSongId,
      ...patch,
    });
  }, [activeSongId, onSongUpdate]);

  const songTempo = useSongTempo(tempoSession, (tempo) => {
    if (activeSongTempo === tempo.bpm && activeSongTempoSource === tempo.source) return;
    setActiveSongTempo(tempo.bpm);
    setActiveSongTempoSource(tempo.source);
    updateActiveSong({ tempo: tempo.bpm, tempoSource: tempo.source });
  });
  const saveTempoAndMasterRouting = useCallback(async (
    bpm: number | undefined,
    nextMasterRouting: JamMasterRoutingModes,
    click?: boolean,
  ) => {
    if (!activeSongId) return false;
    if ((bpm !== undefined || click !== undefined) && !(await songTempo.setTempo(bpm, click))) return false;
    if (JSON.stringify(nextMasterRouting) !== JSON.stringify(masterRouting)) {
      saveJamMasterRouting(nextMasterRouting);
      setMasterRouting(nextMasterRouting);
      // Stompbox Mode has its own I/O and restores the scene on exit.
      if (!stompboxModeRef.current) {
        if (selectedUtilityAction && audiblePresetPath) resumeAudioPathRef.current = audiblePresetPath;
        lastAppliedSelectionRef.current = null;
        setPresetActivationNonce((current) => current + 1);
      }
    }
    return true;
  }, [activeSongId, audiblePresetPath, masterRouting, selectedUtilityAction, songTempo]);
  const openTempoDialog = useCallback(() => setShowTempoDialog(true), []);
  useEffect(() => {
    onTempoControlChange?.(activeSongId && !standaloneActivePreset
      ? { bpm: activeSongTempo, onEdit: openTempoDialog }
      : null);
    return () => onTempoControlChange?.(null);
  }, [activeSongId, activeSongTempo, onTempoControlChange, openTempoDialog, standaloneActivePreset]);

  const openSongCopyPicker = useCallback(() => {
    resetArmedSlotAction();
    setShowSongCopyPicker(true);
  }, [resetArmedSlotAction]);

  const openSongSettingsDialog = useCallback(() => {
    if (!activeSongId) {
      return;
    }
    resetArmedSlotAction();
    setIsCreatingSong(false);
    setSongSettingsDraft({
      name: activeSongName,
      tag: activeSongTag,
      color: activeSongColor,
    });
    setShowSetlistSettings(false);
    setShowSongSettings(true);
  }, [activeSongColor, activeSongId, activeSongName, activeSongTag, resetArmedSlotAction]);

  const openCreateSongSettingsDialog = useCallback(() => {
    resetArmedSlotAction();
    const firstActivePreset = presets.find((preset) => !deletedSlots.has(preset.id));
    setIsCreatingSong(true);
    setSongSettingsDraft({
      name: 'New Song',
      tag: '',
      color: normaliseHexColor(
        firstActivePreset?.color,
        paletteColor('song', songLibrary.length, colorPalettes),
      ),
    });
    setShowSetlistSettings(false);
    setShowSongSettings(true);
  }, [colorPalettes, deletedSlots, presets, resetArmedSlotAction, songLibrary.length]);

  const openSetlistSettingsDialog = useCallback(() => {
    if (songChain?.source !== 'setlist' || !songChain.setlistId) {
      return;
    }
    resetArmedSlotAction();
    setSetlistSettingsDraft({
      name: songChain.setlistName?.trim() || 'Untitled Setlist',
      tag: songChain.setlistTag?.trim() || '',
      color: songChain.setlistColor || paletteColor('setlist', 0, colorPalettes),
    });
    setShowSongSettings(false);
    setShowSetlistSettings(true);
  }, [colorPalettes, resetArmedSlotAction, songChain]);

  const applySongSettings = useCallback(() => {
    resetArmedSlotAction();
    const nextName = songSettingsDraft.name.trim() || activeSongName || 'Untitled Song';
    const nextTag = songSettingsDraft.tag.trim();
    const nextColor = songSettingsDraft.color;
    setActiveSongName(nextName);
    setActiveSongTag(nextTag);
    setActiveSongColor(nextColor);
    updateActiveSong({
      name: nextName,
      tag: nextTag,
      color: nextColor,
    });
    setShowSongSettings(false);
  }, [
    activeSongName,
    resetArmedSlotAction,
    songSettingsDraft.color,
    songSettingsDraft.name,
    songSettingsDraft.tag,
    updateActiveSong,
  ]);

  const createSongFromSettings = useCallback(async () => {
    if (!onCreateSong || !songSettingsDraft.name.trim() || isSongSaving) {
      return;
    }
    setShowSongSettings(false);
    const created = await onCreateSong({
      name: songSettingsDraft.name.trim(),
      tag: songSettingsDraft.tag.trim(),
      color: songSettingsDraft.color,
    });
    if (created) {
      setIsCreatingSong(false);
      return;
    }
    setShowSongSettings(true);
  }, [isSongSaving, onCreateSong, songSettingsDraft]);

  const handleSongSaveClick = useCallback(() => {
    const unresolved = presets.find(p => !deletedSlots.has(p.id) && p.utilityAction === 'Sample Pads');
    if (unresolved) {
      setPadSlotId(unresolved.id);
      onSamplePadsOpenChange?.(true);
      return;
    }
    if (activeSongId) {
      if (!isSongSaving) {
        void onSaveSong?.();
      }
      return;
    }
    if (deletedSlots.size >= 5) {
      setShowEmptySongSaveDialog(true);
      return;
    }
    openCreateSongSettingsDialog();
  }, [activeSongId, deletedSlots, isSongSaving, onSaveSong, openCreateSongSettingsDialog, presets, onSamplePadsOpenChange]);

  const applySetlistSettings = useCallback(() => {
    if (songChain?.source !== 'setlist' || !songChain.setlistId) {
      setShowSetlistSettings(false);
      return;
    }
    resetArmedSlotAction();
    const nextName = setlistSettingsDraft.name.trim() || songChain.setlistName || 'Untitled Setlist';
    const nextTag = setlistSettingsDraft.tag.trim();
    const nextColor = setlistSettingsDraft.color;
    onSetlistUpdate?.({
      setlistId: songChain.setlistId,
      name: nextName,
      tag: nextTag,
      color: nextColor,
    });
    setShowSetlistSettings(false);
  }, [onSetlistUpdate, resetArmedSlotAction, setlistSettingsDraft, songChain]);

  const setCurrentSlotAsSongDefault = useCallback(() => {
    if (selectedPreset === null || deletedSlots.has(selectedPreset)) {
      return;
    }
    resetArmedSlotAction();
    setActiveSongDefaultPresetSlot(selectedPreset);
    updateActiveSong({
      defaultPresetSlot: selectedPreset,
    });
  }, [deletedSlots, resetArmedSlotAction, selectedPreset, updateActiveSong]);

  const filteredSongCopyCandidates = songLibrary
    .filter((song) => song.id !== activeSongId)
    .filter((song) => {
      const query = songCopyQuery.toLowerCase();
      return (
        song.name.toLowerCase().includes(query) ||
        (song.artist ?? '').toLowerCase().includes(query) ||
        (song.tag ?? '').toLowerCase().includes(query)
      );
    })
    .sort((left, right) => compareSongLibraryEntries(left, right, songCopySortBy, songCopySortDirection));

  const handleCopyLayoutFromSong = useCallback((sourceSong: {
    id: string;
    name: string;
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
  }) => {
    resetArmedSlotAction();
    const nextDeletedSlots = new Set(sourceSong.deletedSlots);
    const presetLibraryByPath = buildPresetLibraryMap(availablePresets);
    const nextPresets = Array.from({ length: 5 }, (_, index) => {
      const slotId = index + 1;
      const sourcePreset = sourceSong.presets[index];
      return sourcePreset
        ? mergePresetWithLibraryMetadata(hydrateSlot(slotId, {
          ...buildEmptySlot(slotId),
          ...sourcePreset,
          id: slotId,
        }), presetLibraryByPath)
        : buildEmptySlot(slotId);
    });
    const resolvedDefaultSlot = resolveDefaultSlot(nextDeletedSlots, sourceSong.defaultPresetSlot);
    const selectedSlot = resolvedDefaultSlot;
    setPresets(nextPresets);
    setDeletedSlots(nextDeletedSlots);
    setActiveSongDefaultPresetSlot(resolvedDefaultSlot);
    requestPresetActivation(selectedSlot);
    setShowSongCopyPicker(false);
    setSongCopyQuery('');
    suppressNextPresetLabelRef.current = true;
  }, [availablePresets, requestPresetActivation, resetArmedSlotAction]);

  // The full browser library must not precede the active song's reads in the
  // shared storage lane. Runtime readiness stays true after the first scene.
  useEffect(() => {
    if (!isRuntimeReady) return;
    let cancelled = false;

    (async () => {
      const api = await getApiClient();
      if (!api) {
        return;
      }

      const response = await api.listPresets();
      if (!response.ok || !Array.isArray(response.presets) || cancelled) {
        return;
      }

      const normalised = response.presets
        .map((entry, index) => normaliseApiPreset(entry, index))
        .filter((entry): entry is JamPreset => entry !== null);

      if (cancelled) {
        return;
      }

      setAvailablePresets(normalised);
    })().catch(() => {
      // Keep existing local state if backend is unavailable.
    });

    // Render the UI tree for the current state and props.
    return () => {
      cancelled = true;
    };
  }, [getApiClient, isRuntimeReady, presetLibraryRevision]);

  // MIDI utilities are a shared library, not part of a song or setlist.
  // Merge rather than replace so a legacy Jam snapshot can be migrated while
  // this request is in flight.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const api = await getApiClient();
      if (!api || typeof api.listMidiUtilities !== 'function') {
        return;
      }
      const response = await api.listMidiUtilities();
      if (!response.ok || !Array.isArray(response.midiUtilities) || cancelled) {
        return;
      }
      const utilities = response.midiUtilities
        .map(normaliseMidiUtilityObject)
        .filter((utility): utility is JamMidiUtilityAction => Boolean(utility));
      if (!cancelled) {
        setCustomMidiUtilities((current) => mergeMidiUtilities(current, utilities));
      }
    })().catch(() => {
      // The embedded Jam snapshot remains a backwards-compatible fallback.
    });
    return () => {
      cancelled = true;
    };
  }, [getApiClient]);

  useEffect(() => () => {
    if (presetLabelTimerRef.current !== null) {
      window.clearTimeout(presetLabelTimerRef.current);
      presetLabelTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!isHydrated) {
      return;
    }

    const previousSelection = previousSelectedPresetRef.current;
    const changedSelection =
      typeof previousSelection === 'number' &&
      typeof selectedPreset === 'number' &&
      previousSelection !== selectedPreset;
    if (changedSelection && !suppressNextPresetLabelRef.current) {
      flashPresetLabel();
    }

    previousSelectedPresetRef.current = selectedPreset;
    suppressNextPresetLabelRef.current = false;
  }, [flashPresetLabel, isHydrated, selectedPreset]);

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    if (hasHydratedRef.current || !songLibraryReady) {
      return;
    }
    let cancelled = false;
    const progressToken = showAppProgress({
      label: 'Loading Jam',
      detail: 'Restoring your performance session…',
      progress: 6,
      tone: 'loading',
      mode: 'system',
      minVisibleMs: 800,
    });

    const finishBoot = (detail: string) => {
      if (!cancelled) {
        completeAppProgress(progressToken, {
          label: 'Jam Ready',
          detail,
          minVisibleMs: 550,
        });
      }
    };

    (async () => {
      await waitForAppProgressPaint();
      if (cancelled) return;
      if (
        incomingBlankSongRequest
        && incomingBlankSongRequest.token !== lastBlankSongTokenRef.current
      ) {
        lastBlankSongTokenRef.current = incomingBlankSongRequest.token;
        initialExternalPresetRef.current = null;
        resetToBlankSong();
        hasHydratedRef.current = true;
        setIsHydrated(true);
        onBlankSongRequestApplied?.(incomingBlankSongRequest.token);
        finishBoot('Blank session ready');
        return;
      }

      if (initialBlankSongRef.current) {
        initialBlankSongRef.current = false;
        resetToBlankSong();
        hasHydratedRef.current = true;
        setIsHydrated(true);
        finishBoot('Blank session ready');
        return;
      }

      if (initialSongSessionRef.current || incomingSongLoad) {
        hasHydratedRef.current = true;
        setIsHydrated(true);
        finishBoot('Restoring active song');
        return;
      }

      updateAppProgress(progressToken, {
        detail: 'Reading the saved Jam session…',
        progress: 16,
      });
      const api = await getApiClient();
      if (!api) {
        hasHydratedRef.current = true;
        setIsHydrated(true);
        finishBoot('Blank session ready');
        return;
      }

      const response = await api.loadJamState();
      if (cancelled) {
        return;
      }

      if (!response.ok || !response.jam || typeof response.jam !== 'object') {
        hasHydratedRef.current = true;
        setIsHydrated(true);
        finishBoot('Blank session ready');
        return;
      }

      const jam = response.jam as Record<string, unknown>;
      resumeAudioPathRef.current = typeof jam.audiblePresetPath === 'string' && jam.audiblePresetPath.trim()
        ? jam.audiblePresetPath : null;
      if (jam.globalMuteOverride === true) onRestoreGlobalMute?.();
      resumeEmptySlotRef.current = jam.selectedEmptySlot === true;
      const stompbox = jam.stompbox;
      if (isRecord(stompbox) && (stompbox.input === 1 || stompbox.input === 2)
        && Array.isArray(stompbox.enabled) && stompbox.enabled.length === 5 && stompbox.enabled.every(v => typeof v === 'boolean')
        && Array.isArray(stompbox.order) && stompbox.order.length === 5 && new Set(stompbox.order).size === 5
        && stompbox.order.every(v => Number.isInteger(v) && v >= 1 && v <= 5)) {
        resumeStompboxRef.current = { enabled: stompbox.enabled, input: stompbox.input, order: stompbox.order };
      }
      const external = jam.externalPreset;
      if (isRecord(external) && (external.source === 'midi' || external.source === 'library')
        && typeof external.presetPath === 'string' && external.presetPath.trim()) {
        initialExternalPresetRef.current ??= {
          token: 0, source: external.source, presetPath: external.presetPath,
          presetName: typeof external.presetName === 'string' ? external.presetName : '',
          color: typeof external.color === 'string' ? external.color : undefined,
          presetTag: typeof external.presetTag === 'string' ? external.presetTag : undefined,
        };
      }
      const rawSlots = Array.isArray(jam.slots) ? jam.slots : [];
      // Migrate utilities created before the shared library existed. Their
      // embedded slot actions continue to work, and opening Jam once writes
      // a durable MIDI Utility Houston Object for each one.
      const savedMidiUtilities = Array.isArray(jam.midiUtilities)
        ? jam.midiUtilities
          .map(normaliseJamUtilityAction)
          .filter((action): action is JamMidiUtilityAction => Boolean(action) && isMidiJamUtilityAction(action))
        : [];
      if (savedMidiUtilities.length > 0) {
        setCustomMidiUtilities((current) => mergeMidiUtilities(current, savedMidiUtilities));
        void Promise.all(savedMidiUtilities.map(persistMidiUtility));
      }
      // Identity must be explicit: matching slots do not establish ownership.
      // Legacy snapshots without a chain resume the canonical song definition.
      const restoredSong = typeof jam.songId === 'string'
        ? songLibraryRef.current.find((song) => song.id === jam.songId)
        : undefined;
      if (restoredSong && onRestoreSong) {
        setIsRestoringSong(true);
        const song = onRestoreSong(restoredSong.id, jam.songChain) || restoredSong;
        initialSongSessionRef.current = {
          ...song,
          token: 0,
          songId: song.id,
          songName: song.name,
          songTag: song.tag,
          songColor: song.color,
          selectedPresetSlot: Number(jam.selectedPreset) || null,
        };
        hasHydratedRef.current = true;
        setIsHydrated(true);
        finishBoot('Restoring active song');
        return;
      }

      const nextSlots: JamPreset[] = [
        buildEmptySlot(1),
        buildEmptySlot(2),
        buildEmptySlot(3),
        buildEmptySlot(4),
        buildEmptySlot(5),
      ];

      for (let slot = 1; slot <= 5; slot += 1) {
        const parsed = normaliseJamSlot(rawSlots[slot - 1], slot);
        if (parsed) {
          nextSlots[slot - 1] = parsed;
        }
      }

      // Jam state is a UI snapshot and may predate a save made in a setlist
      // or the preset editor. Resolve each referenced dependency before the
      // boot selection and mixer context become visible.
      let resolvedPresetCount = 0;
      const canonicalPresets = await Promise.all(nextSlots.map(async (slot) => {
        if (!slot.path) {
          resolvedPresetCount += 1;
          updateAppProgress(progressToken, {
            detail: 'Preparing Jam presets…',
            progress: 20 + Math.round((resolvedPresetCount / nextSlots.length) * 70),
          });
          return null;
        }
        try {
          const loaded = await api.loadPreset(slot.path);
          return loaded.ok && isRecord(loaded.preset) ? loaded.preset : null;
        } catch {
          return null;
        } finally {
          resolvedPresetCount += 1;
          updateAppProgress(progressToken, {
            detail: `Preparing Jam presets (${resolvedPresetCount}/${nextSlots.length})…`,
            progress: 20 + Math.round((resolvedPresetCount / nextSlots.length) * 70),
          });
        }
      }));
      if (cancelled) return;
      canonicalPresets.forEach((loaded, index) => {
        const slot = nextSlots[index];
        if (!slot.path) return;
        if (!loaded || mixerPayloadFromPreset(loaded) === undefined) {
          nextSlots[index] = { ...slot, mixerResolved: false, routePayload: loaded ?? slot.routePayload };
          return;
        }
        const mixerState = mixerStateFromPresetPayload(loaded);
        nextSlots[index] = {
          ...slot,
          mixerState,
          mixerSettings: mixerState.channels,
          mixerResolved: true,
          routePayload: loaded,
        };
      });

      const deleted = Array.isArray(jam.deletedSlots)
        ? new Set(
          jam.deletedSlots
            .map((value) => Number(value))
            .filter((value) => Number.isInteger(value) && value >= 1 && value <= 5),
        )
        : new Set([1, 2, 3, 4, 5]);

      const savedSelectedPreset = Number(jam.selectedPreset);
      const nextSelectedPreset =
        Number.isInteger(savedSelectedPreset) &&
          savedSelectedPreset >= 1 &&
          savedSelectedPreset <= 5 &&
          (!deleted.has(savedSelectedPreset) || resumeEmptySlotRef.current)
          ? savedSelectedPreset
          : findFirstAvailableSlot(deleted);

      resetArmedSlotAction();
      setPresets(nextSlots);
      setDeletedSlots(deleted);
      setSelectedPreset(nextSelectedPreset);
      setCustomMidiUtilities((current) => mergeMidiUtilities(current, savedMidiUtilities));
      hasHydratedRef.current = true;
      setIsHydrated(true);
      updateAppProgress(progressToken, {
        detail: 'Finalising controls…',
        progress: 96,
      });
      finishBoot('Your performance is ready');
    })().catch(() => {
      if (cancelled) {
        return;
      }
      hasHydratedRef.current = true;
      setIsHydrated(true);
      finishBoot('Blank session ready');
    });

    // Render the UI tree for the current state and props.
    return () => {
      cancelled = true;
      hideAppProgress(progressToken);
    };
  }, [
    songLibraryReady,
    onRestoreGlobalMute,
    onRestoreSong,
    getApiClient,
    persistMidiUtility,
    incomingBlankSongRequest,
    incomingSongLoad,
    onBlankSongRequestApplied,
    resetArmedSlotAction,
    resetToBlankSong,
  ]);

  useEffect(() => {
    if (!isHydrated || !incomingBlankSongRequest) {
      return;
    }
    if (incomingBlankSongRequest.token === lastBlankSongTokenRef.current) {
      return;
    }

    lastBlankSongTokenRef.current = incomingBlankSongRequest.token;
    initialExternalPresetRef.current = null;
    resetToBlankSong();
    onBlankSongRequestApplied?.(incomingBlankSongRequest.token);
  }, [
    incomingBlankSongRequest,
    isHydrated,
    onBlankSongRequestApplied,
    resetToBlankSong,
  ]);

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    if (!isHydrated || isRestoringSong) return;
    onPresetsChange?.(presets, deletedSlots);
  }, [isHydrated, isRestoringSong, presets, deletedSlots, onPresetsChange]);

  useEffect(() => {
    if (!availablePresets.length) {
      return;
    }

    const presetLibraryByPath = buildPresetLibraryMap(availablePresets);
    setPresets((current) => {
      let changed = false;
      const nextPresets = current.map((preset, index) => {
        if (deletedSlots.has(index + 1)) {
          return preset;
        }
        const mergedPreset = mergePresetWithLibraryMetadata(preset, presetLibraryByPath);
        if (mergedPreset !== preset) {
          changed = true;
        }
        return mergedPreset;
      });
      return changed ? nextPresets : current;
    });
  }, [availablePresets, deletedSlots]);

  useEffect(() => {
    if (!isHydrated || isRestoringSong || initialExternalPresetRef.current || (
      incomingExternalPresetLoad
      && incomingExternalPresetLoad.token !== lastExternalPresetLoadTokenRef.current
    )) return;
    if (stompboxMode) {
      onActivePresetChange?.({
        name: 'Stompbox Mode',
        tag: '',
        slotId: null,
        color: FLAME_THEME_COLOR,
        activationNonce: presetActivationNonce,
        recorderRoute: stompboxRoute(stompboxMode),
      });
      return;
    }
    if (!activePreset) {
      onActivePresetChange?.(null);
      return;
    }

    onActivePresetChange?.({
      name: activePreset.name,
      tag: activePreset.tag ?? '',
      slotId: activePresetSource === 'slot' ? selectedPreset ?? activePreset.id : null,
      color: activePreset.color,
      path: activePreset.path,
      ...(standaloneActivePreset ? { source: standaloneActivePreset.source } : {}),
      activationNonce: presetActivationNonce,
      recorderEnabled: recorderEnabledFromPreset(activePreset.routePayload),
      recorderVirtualOnly: recorderVirtualOnly(activePreset.routePayload),
      recorderRoute: activePreset.routePayload
        ? (() => {
          const route = firmwareRouteStateFromPresetPayload(activePreset.routePayload);
          return route ? withJamMasterRouting(route, playbackRouting) : null;
        })()
        : null,
      preparedScene: confirmedPreparedSceneRef.current?.path === activePreset.path
        && confirmedPreparedSceneRef.current?.slot === selectedPreset
        ? confirmedPreparedSceneRef.current : undefined,
      // Older Jam snapshots can carry route hints alone. Only a fully merged
      // preset may bypass the editor's disk read; never hand it partial stacks.
      presetPayload: activePreset.routePayload
        && Array.isArray(activePreset.routePayload.virtual_stack)
        && isRecord(activePreset.routePayload.route_state)
        ? presetPayloadWithMixerState({
          ...activePreset.routePayload,
          path: activePreset.path,
          name: activePreset.name,
          color: activePreset.color,
          tag: activePreset.tag ?? '',
        }, mixerStateFromJamSource(activePreset), activePreset.name)
        : undefined,
    });
  }, [activePreset, activePresetSource, incomingExternalPresetLoad, isHydrated, isRestoringSong, playbackRouting, onActivePresetChange, presetActivationNonce, selectedPreset, standaloneActivePreset, stompboxMode]);

  useEffect(() => {
    (window as any).__jamOpenSetlistSettings = () => {
      openSetlistSettingsDialog();
    };

    return () => {
      delete (window as any).__jamOpenSetlistSettings;
    };
  }, [openSetlistSettingsDialog]);

  useEffect(() => {
    (window as any).__jamSaveSongHandler = handleSongSaveClick;
    return () => {
      if ((window as any).__jamSaveSongHandler === handleSongSaveClick) {
        delete (window as any).__jamSaveSongHandler;
      }
    };
  }, [handleSongSaveClick]);

  useEffect(() => {
    if (!audioOwnedByEditor) return;
    runtimeApplyTokenRef.current += 1;
    directActivationTokenRef.current += 1;
    onPresetRuntimePendingChange?.(false);
  }, [audioOwnedByEditor, onPresetRuntimePendingChange]);

  useEffect(() => {
    // Jam stays mounted behind Preset Editor, so a handoff can arrive after
    // mount without changing the selected slot or its activation signature.
    if (!initialRuntimeSelection) return;
    initialRuntimeSelectionRef.current = initialRuntimeSelection;
    directAppliedSelectionRef.current = null;
    lastAppliedSelectionRef.current = null;
  }, [initialRuntimeSelection]);

  // Scene preparation deliberately runs independently of slot activation. A
  // saved song or unsaved Current Jam layout may pay the merge and asset-pool
  // cost here; subsequent footswitches address an immutable backend scene by
  // owner + revision + slot.
  useEffect(() => {
    // Preparing a cold bank can rebuild both live Guitarix chains. After a
    // confirmed editor handoff, let the next actual recall do that work.
    if (deferPoolPreparationRef.current || initialRuntimeSelectionRef.current || incomingExternalPresetLoad?.livePresetPayload
      || (incomingPresetAssignment?.runtimeAlreadyApplied && incomingPresetAssignment.token !== lastExternalAssignmentTokenRef.current)
      || audioOwnedByEditor || !isHydrated || isRestoringSong || hasPendingIncomingSongLoad) {
      return;
    }
    void ensurePreparedSongScenes().then((response) => {
      if (response && !response.ok) {
        console.warn('Jam song scene preparation failed; using legacy activation', response.error ?? 'Unknown error');
      }
    });
  }, [audioOwnedByEditor, ensurePreparedSongScenes, hasPendingIncomingSongLoad, incomingExternalPresetLoad?.livePresetPayload, incomingPresetAssignment, isHydrated, isRestoringSong]);

  useEffect(() => {
    if (audioOwnedByEditor || !isHydrated || !incomingPresetReload || incomingPresetReload.token === lastPresetReloadTokenRef.current) return;
    lastPresetReloadTokenRef.current = incomingPresetReload.token;
    runtimeApplyTokenRef.current += 1;
    directActivationTokenRef.current += 1;
    directAppliedSelectionRef.current = null;
    lastAppliedSelectionRef.current = null;
    initialRuntimeSelectionRef.current = null;
    virtualStackPoolRef.current = null;
    invalidatePreparedSongScenes();
    // Discard restores saved mixer/route state too, rather than retaining a
    // live mixer snapshot or an editor handoff from before the recall.
    setPresets((current) => current.map((preset) => preset.id === selectedPreset
      ? { ...preset, mixerResolved: false, routePayload: undefined } : preset));
    setStandaloneActivePreset((current) => current
      ? { ...current, mixerResolved: false, routePayload: undefined } : current);
    setPresetActivationNonce((current) => current + 1);
    onPresetReloadApplied?.(incomingPresetReload.token);
  }, [audioOwnedByEditor, incomingPresetReload, invalidatePreparedSongScenes, isHydrated, onPresetReloadApplied, selectedPreset]);

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    if (audioOwnedByEditor || !hasHydratedRef.current || isRestoringSong || hasPendingIncomingSongLoad || hasPendingPresetReload) {
      return;
    }

    if (stompboxMode) {
      return;
    }

    if (incomingBlankSongRequest) {
      return;
    }

    // Restore the standalone selection before a surrounding song or saved Jam
    // snapshot can briefly activate its default slot on a page remount.
    if (initialExternalPresetRef.current || (
      incomingExternalPresetLoad
      && incomingExternalPresetLoad.token !== lastExternalPresetLoadTokenRef.current
    )) {
      return;
    }

    // Preset Editor has already left the newly saved scene live. Let its
    // assignment update the selected Jam slot before considering activation;
    // otherwise the older hydrated slot can overwrite the saved mixer and
    // relay state during the page transition.
    if (
      incomingPresetAssignment
      && incomingPresetAssignment.token !== lastExternalAssignmentTokenRef.current
    ) {
      return;
    }

    const resumeUtilityPath = selectedUtilityAction ? resumeAudioPathRef.current : null;
    const normalisedActivePresetPath =
      typeof activePresetPath === 'string' && activePresetPath.trim() ? activePresetPath : resumeUtilityPath;
    const selectionSignature = `${selectedPreset ?? 'none'}::${normalisedActivePresetPath ?? ''}::${presetActivationNonce}`;
    const directlyAppliedSelection = directAppliedSelectionRef.current;
    if (
      directlyAppliedSelection
      && directlyAppliedSelection.songId === activeSongId
      && directlyAppliedSelection.slotId === selectedPreset
      && directlyAppliedSelection.path === normalisePresetPathKey(normalisedActivePresetPath)
    ) {
      directAppliedSelectionRef.current = null;
      setAudiblePresetPath(normalisedActivePresetPath);
      lastAppliedSelectionRef.current = selectionSignature;
      if (!runtimeReadyReportedRef.current) {
        runtimeReadyReportedRef.current = true;
        setIsRuntimeReady(true);
        void getApiClient().then((api) => api?.reportTestEvent('jam_runtime_ready', {
          selectedPreset,
          activePresetPath: normalisedActivePresetPath,
          activePresetSource,
          runtimeSyncAttempted: true,
          preparedSongScene: true,
        }));
      }
      return;
    }
    if (selectionSignature === lastAppliedSelectionRef.current) {
      return;
    }

    directActivationTokenRef.current += 1;
    lastAppliedSelectionRef.current = selectionSignature;
    setPresetActivationError(null);

    const requestToken = runtimeApplyTokenRef.current + 1;
    runtimeApplyTokenRef.current = requestToken;
    // AppShell uses this boundary to keep best-effort LED traffic off the
    // shared firmware UART until routing, MIDI and control updates settle.
    onPresetRuntimePendingChange?.(true);

    const applySelection = async () => {
      const api = await getApiClient();
      if (!api || requestToken !== runtimeApplyTokenRef.current) {
        return;
      }
      if (!selectedUtilityAction && !canActivateLooperPreset(activePreset)) {
        // Boot/resume snapshots can contain only a path. Check the saved
        // preset before preparing or applying any audio for that selection.
        const loaded = normalisedActivePresetPath ? await api.loadPreset(normalisedActivePresetPath) : null;
        if (requestToken !== runtimeApplyTokenRef.current) return;
        if (!loaded?.ok || !isRecord(loaded.preset)
          || !jamPresetIndicatorFacts('', loaded.preset).recorderCapable) {
          setPresetActivationError('While the looper is active, choose a looper-enabled preset.');
          return;
        }
      }

      const reportRuntimeReady = async (runtimeSyncAttempted: boolean) => {
        if (!selectedUtilityAction || resumeUtilityPath) {
          setAudiblePresetPath(normalisedActivePresetPath);
          resumeAudioPathRef.current = null;
        }
        if (runtimeReadyReportedRef.current) {
          return;
        }
        runtimeReadyReportedRef.current = true;
        setIsRuntimeReady(true);
        await api.reportTestEvent('jam_runtime_ready', {
          selectedPreset,
          activePresetPath: normalisedActivePresetPath,
          activePresetSource,
          runtimeSyncAttempted,
          deletedSlotCount: deletedSlots.size,
          activePresetName: activePreset?.name ?? null,
        });
      };

      const reusableRuntimeSelection = initialRuntimeSelectionRef.current;
      if (reusableRuntimeSelection) {
        initialRuntimeSelectionRef.current = null;
        onInitialRuntimeSelectionConsumed?.();
        if (
          (!playbackRouting.bypassAmpStacks || reusableRuntimeSelection.songRoutingApplied) &&
          reusableRuntimeSelection.slotId === selectedPreset
          && normalisePresetPathKey(reusableRuntimeSelection.path) === normalisePresetPathKey(normalisedActivePresetPath)
        ) {
          // The editor has already applied this scene. Only enforce Jam's
          // master I/O override; replaying a scene can replace live effects,
          // mixer levels and MIDI state during a page transition.
          deferPoolPreparationRef.current = true;
          if (!playbackRouting.enabled || reusableRuntimeSelection.songRoutingApplied) {
            await reportRuntimeReady(false);
            return;
          }
          let payload = activePreset?.routePayload;
          if (!payload && normalisedActivePresetPath) {
            const loaded = await api.loadPreset(normalisedActivePresetPath);
            if (requestToken !== runtimeApplyTokenRef.current) return;
            if (!loaded.ok || !isRecord(loaded.preset)) {
              throw new Error(loaded.error ?? 'Unable to read the preset routing');
            }
            payload = loaded.preset;
          }
          const route = payload ? firmwareRouteStateFromPresetPayload(payload) : null;
          if (route) {
            const response = await api.applyFirmwareRoute(withJamMasterRouting(route, playbackRouting), 'preset');
            if (requestToken !== runtimeApplyTokenRef.current) return;
            if (!response.ok) throw new Error(response.error ?? 'Unable to apply Jam master routing');
          }
          await reportRuntimeReady(false);
          return;
        }
      }

      // Utility slots participate in normal UI/default selection without
      // replacing or deactivating the sound scene already running underneath.
      if (selectedUtilityAction && !resumeUtilityPath) {
        await reportRuntimeReady(false);
        return;
      }

      if (
        activePresetSource === 'slot'
        && selectedPreset !== null
        && !deletedSlots.has(selectedPreset)
      ) {
        const prepared = await ensurePreparedSongScenes();
        if (requestToken !== runtimeApplyTokenRef.current) {
          return;
        }
        if (prepared && preparedBankHasSlot(prepared, selectedPreset)) {
          let activationResponse = await api.activatePreparedSongScene(
            preparedSceneOwnerId,
            preparedSongRevision,
            selectedPreset,
            'preset',
            masterRouting,
          );
          if (requestToken !== runtimeApplyTokenRef.current) {
            return;
          }
          if (preparedActivationNeedsRefresh(activationResponse)) {
            const staleHandle = preparedSongScenesRef.current;
            if (
              staleHandle?.songId === preparedSceneOwnerId
              && staleHandle.revision === preparedSongRevision
            ) {
              preparedSongScenesRef.current = null;
            }
            const refreshed = await ensurePreparedSongScenes();
            if (requestToken !== runtimeApplyTokenRef.current) {
              return;
            }
            if (refreshed && preparedBankHasSlot(refreshed, selectedPreset)) {
              activationResponse = await api.activatePreparedSongScene(
                preparedSceneOwnerId,
                preparedSongRevision,
                selectedPreset,
                'preset',
                masterRouting,
              );
              if (requestToken !== runtimeApplyTokenRef.current) {
                return;
              }
            }
          }
          if (!activationResponse.ok) {
            // The compiled song bank remains valid when Guitarix rejects a
            // scene transaction. Retain it so the next screen/footswitch event
            // can replace the firmware guard immediately instead of blocking
            // behind full pool and mNAM re-materialisation.
            console.warn('Prepared Jam scene activation failed', activationResponse.error ?? 'Unknown error');
            setPresetActivationError(`Unable to load ${activePreset?.name ?? 'preset'}: ${activationResponse.error ?? 'Please try again.'}`);
            return;
          }
          if (activationResponse.superseded) {
            return;
          }

          // Audio is ready now. Refresh editor-facing mixer state separately;
          // object merging is intentionally not part of the audible hot path.
          rememberPreparedScene(activationResponse);
          if (normalisedActivePresetPath && activePreset?.mixerResolved !== true) {
            void api.loadPreset(normalisedActivePresetPath).then((loadedPreset) => {
              if (requestToken !== runtimeApplyTokenRef.current || !loadedPreset.ok || !isRecord(loadedPreset.preset)) {
                return;
              }
              const loadedMixerState = normaliseMixerState(mixerPayloadFromPreset(loadedPreset.preset));
              const mixerResolved = mixerPayloadFromPreset(loadedPreset.preset) !== undefined;
              const loadedRoutePayload = routeSourceForJamPreset(loadedPreset.preset, activePreset);
              const activeKey = normalisePresetPathKey(normalisedActivePresetPath);
              if (activeKey) {
                virtualStackPoolRef.current?.presetPayloads.set(activeKey, loadedPreset.preset);
              }
              setPresets((current) => current.map((preset, index) => (
                index + 1 === selectedPreset
                  && normalisePresetPathKey(preset.path) === activeKey
                  ? {
                    ...preset,
                    mixerState: loadedMixerState,
                    mixerSettings: loadedMixerState.channels,
                    ...(preset.mixerResolved === false && mixerResolved ? { mixerResolved: true } : {}),
                    routePayload: loadedRoutePayload,
                  }
                  : preset
              )));
            });
          }
          await reportRuntimeReady(true);
          return;
        }
      }

      if (!normalisedActivePresetPath) {
        const deactivateResponse = await api.deactivatePresetScene('preset');
        if (requestToken !== runtimeApplyTokenRef.current) {
          return;
        }
        if (!deactivateResponse.ok) {
          console.warn('Jam analogue mode failed', deactivateResponse.error ?? 'Unknown error');
          return;
        }
        const clearCtrlResponse = await api.setControlOutputs(false, false, 'preset');
        if (requestToken !== runtimeApplyTokenRef.current) {
          return;
        }
        if (!clearCtrlResponse.ok) {
          console.warn('Jam CTRL output clear failed', clearCtrlResponse.error ?? 'Unknown error');
        }
        await reportRuntimeReady(false);
        return;
      }

      const activePresetKey = normalisePresetPathKey(normalisedActivePresetPath);
      const cachedPresetPayload = activePresetKey
        ? virtualStackPoolRef.current?.presetPayloads.get(activePresetKey)
        : undefined;
      const loadedPreset = cachedPresetPayload
        ? { ok: true as const, preset: cachedPresetPayload }
        : await api.loadPreset(normalisedActivePresetPath);
      if (requestToken !== runtimeApplyTokenRef.current) {
        return;
      }
      if (!loadedPreset.ok || !isRecord(loadedPreset.preset)) {
        console.warn('Jam preset load failed', loadedPreset.error ?? 'Unknown error');
        return;
      }

      // Send external-program changes as soon as the selected preset is available.
      // Scene activation can take appreciably longer than the MIDI command, and
      // external devices must begin changing before the rest of this preset loads.
      const midiResponse = await api.sendPresetMidi(loadedPreset.preset, 'preset');
      if (!midiResponse.ok) {
        console.warn('Jam preset MIDI send failed', midiResponse.error ?? 'Unknown error');
      }
      if (requestToken !== runtimeApplyTokenRef.current) {
        return;
      }

      const loadedMixerSource = mixerPayloadFromPreset(loadedPreset.preset);
      const loadedMixerState = normaliseMixerState(loadedMixerSource);
      const hasLoadedMixerState = loadedMixerSource !== undefined;
      const loadedRoutePayload = routeSourceForJamPreset(loadedPreset.preset, activePreset);
      if (activePresetKey !== null || (activePresetSource === 'slot' && selectedPreset !== null)) {
        setPresets((current) => current.map((preset, index) => (
          (activePresetSource === 'slot' && index + 1 === selectedPreset) || (
            activePresetKey !== null &&
            normalisePresetPathKey(preset.path) === activePresetKey
          )
            ? {
              ...preset,
              mixerState: loadedMixerState,
              mixerSettings: loadedMixerState.channels,
              ...(preset.mixerResolved === false && hasLoadedMixerState ? { mixerResolved: true } : {}),
              routePayload: loadedRoutePayload,
            }
            : preset
        )));
      }
      if (activePresetSource === 'standalone') {
        setStandaloneActivePreset((current) => (
          current && normalisePresetPathKey(current.path) === normalisePresetPathKey(normalisedActivePresetPath)
            ? {
              ...current,
              mixerState: loadedMixerState,
              mixerSettings: loadedMixerState.channels,
              ...(current.mixerResolved === false && hasLoadedMixerState ? { mixerResolved: true } : {}),
              routePayload: loadedRoutePayload,
            }
            : current
        ));
      }

      const firmwareRoute = firmwareRouteStateFromPresetPayload(
        loadedRoutePayload,
      );
      const busBForcedMuted = isSimplePresetPayload(loadedRoutePayload);
      const masterFirmwareRoute = firmwareRoute ? withJamMasterRouting(firmwareRoute, playbackRouting) : null;
      const mixerAwareFirmwareRoute = masterFirmwareRoute && (hasLoadedMixerState || busBForcedMuted)
        ? {
          ...masterFirmwareRoute,
          ...(hasLoadedMixerState ? {
            globalMute: loadedMixerState.globalMuteEnabled,
            busBPhaseInvert: loadedMixerState.busBPhaseInvertEnabled,
            mixerTargets: mixerRouteTargetsFromState(loadedMixerState, busBForcedMuted),
          } : {
            mixerTargets: [{ bus: 'b' as const, mute: true }],
          }),
        }
        : masterFirmwareRoute;
      const virtualStacks = virtualStacksFromPresetPayload(loadedPreset.preset);
      const scopedPresetPaths = presets
        .filter((_preset, index) => !deletedSlots.has(index + 1))
        .map((preset) => preset.path)
        .filter((path): path is string => typeof path === 'string' && Boolean(path.trim()));
      if (
        (activePresetSource === 'standalone' || resumeUtilityPath) &&
        normalisedActivePresetPath &&
        !scopedPresetPaths.some((path) => normalisePresetPathKey(path) === normalisePresetPathKey(normalisedActivePresetPath))
      ) {
        scopedPresetPaths.push(normalisedActivePresetPath);
      }
      const poolSignature = JSON.stringify(scopedPresetPaths.map(normalisePresetPathKey));
      if (!virtualStackPoolRef.current || virtualStackPoolRef.current.signature !== poolSignature) {
        const presetPayloads = new Map<string, Record<string, unknown>>();
        if (activePresetKey) {
          presetPayloads.set(activePresetKey, loadedPreset.preset);
        }
        virtualStackPoolRef.current = {
          signature: poolSignature,
          presetPayloads,
          promise: loadVirtualStackPool(api, scopedPresetPaths, {
            path: normalisedActivePresetPath,
            payload: loadedPreset.preset,
          }, (path, payload) => {
            const key = normalisePresetPathKey(path);
            if (key) {
              presetPayloads.set(key, payload);
            }
          }),
        };
      }
      const virtualStackPool = await virtualStackPoolRef.current.promise;
      if (requestToken !== runtimeApplyTokenRef.current) {
        return;
      }
      if (mixerAwareFirmwareRoute) {
        const activationResponse = await api.activatePresetScene(
          mixerAwareFirmwareRoute,
          virtualStacks,
          'preset',
          virtualStackPool,
          hasLoadedMixerState ? virtualMixerLevelsFromState(loadedMixerState) : undefined,
          { mixer: loadedMixerState.expressionAssignments },
          presetFirmwareSettingsFromPayload(loadedPreset.preset),
          ...(playbackRouting.bypassAmpStacks ? [true] as const : []),
        );
        if (!activationResponse.ok) {
          console.warn('Jam preset activation failed', activationResponse.error ?? 'Unknown error');
          return;
        }
        if (activationResponse.superseded) {
          return;
        }
      }
      if (requestToken !== runtimeApplyTokenRef.current) {
        return;
      }

      const controlOutputs = controlOutputStatesFromPresetPayload(loadedPreset.preset);
      const ctrlResponse = await api.setControlOutputs(controlOutputs[1], controlOutputs[2], 'preset');
      if (!ctrlResponse.ok) {
        console.warn('Jam preset CTRL output apply failed', ctrlResponse.error ?? 'Unknown error');
      }
      if (requestToken !== runtimeApplyTokenRef.current) {
        return;
      }

      if (!mixerAwareFirmwareRoute && hasLoadedMixerState) {
        await applyMixerStateToRuntime(api, loadedMixerState, {
          includeBusLevels: true,
          includeVirtualLevels: false,
          includeGlobalControls: true,
        });
        if (requestToken !== runtimeApplyTokenRef.current) {
          return;
        }
      }

      // Virtual levels were committed inside presetScene.activate while the
      // destination route was globally muted.  Do not follow the final unmute
      // with four sequential WebSocket writes that change the audible result.
      await reportRuntimeReady(true);
    };

    // Houston owns serialization and generation cancellation. Dispatch
    // immediately so a footswitch does not pay a fixed UI debounce penalty.
    void applySelection()
      .catch((error) => {
        if (requestToken !== runtimeApplyTokenRef.current) {
          return;
        }
        console.warn('Jam preset apply failed', error);
        setPresetActivationError(`Unable to load ${activePreset?.name ?? 'preset'}: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        if (requestToken === runtimeApplyTokenRef.current) {
          onPresetRuntimePendingChange?.(false);
        }
      });
  }, [
    activePreset,
    canActivateLooperPreset,
    audioOwnedByEditor,
    activePresetPath,
    activePresetSource,
    rememberPreparedScene,
    activeSongId,
    deletedSlots,
    ensurePreparedSongScenes,
    getApiClient,
    hasPendingIncomingSongLoad,
    hasPendingPresetReload,
    incomingBlankSongRequest,
    incomingExternalPresetLoad,
    incomingPresetAssignment,
    initialRuntimeSelection,
    isRestoringSong,
    masterRouting,
    playbackRouting,
    onInitialRuntimeSelectionConsumed,
    onPresetRuntimePendingChange,
    presetActivationNonce,
    preparedSceneOwnerId,
    preparedSongRevision,
    presets,
    selectedPreset,
    selectedUtilityAction,
    stompboxMode,
  ]);

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    if (visualReadyReportedRef.current) {
      return;
    }
    if (!isHydrated || !isRuntimeReady) {
      return;
    }

    const selectionResolved =
      selectedPreset === null || Boolean(selectedUtilityAction) || deletedSlots.has(selectedPreset) || activePreset !== null;
    if (!selectionResolved) {
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        await waitForAnimationFrames(2);
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 350);
        });
        if (cancelled) {
          return;
        }

        const api = await getApiClient();
        if (!api || cancelled) {
          return;
        }

        const payload = {
          selectedPreset,
          activePresetPath: activePresetPath ?? null,
          activePresetName: activePreset?.name ?? null,
          deletedSlotCount: deletedSlots.size,
          hydrated: isHydrated,
          runtimeReady: isRuntimeReady,
          paintSettledMs: 350,
        };

        visualReadyReportedRef.current = true;

        const reportResult = await api.reportTestEvent('jam_visual_ready', payload);
        if (!reportResult.ok) {
          console.warn('Jam visual ready event failed', reportResult.error ?? 'Unknown error');
        }

      } catch (error) {
        if (cancelled) {
          return;
        }
        console.warn('Jam visual ready event failed', error);
      }
    })();

    // Render the UI tree for the current state and props.
    return () => {
      cancelled = true;
    };
  }, [activePreset?.name, activePresetPath, deletedSlots, getApiClient, isHydrated, isRuntimeReady, selectedPreset, selectedUtilityAction]);

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    if (!isHydrated || isRestoringSong || hasPendingIncomingSongLoad || initialExternalPresetRef.current
      || (songChain && songChain.songs[songChain.activeIndex]?.id !== activeSongId)) {
      return;
    }

    void (async () => {
      const api = await getApiClient();
      if (!api) {
        return;
      }

      await api.saveJamState({
        appTheme: theme,
        songId: activeSongId,
        songChain: songChain && {
          ...songChain,
          songs: songChain.songs.map(song => ({ ...song, deletedSlots: [...song.deletedSlots] })),
        },
        audiblePresetPath: audiblePresetPath ?? resumeAudioPathRef.current,
        globalMuteOverride,
        stompbox: stompboxMode
          ? { enabled: stompboxMode.enabled, input: stompboxMode.input, order: stompboxMode.order }
          : resumeStompboxRef.current,
        externalPreset: standaloneActivePreset ? {
          source: standaloneActivePreset.source, presetName: standaloneActivePreset.name,
          presetPath: standaloneActivePreset.path, color: standaloneActivePreset.color, presetTag: standaloneActivePreset.tag,
        } : null,
        selectedPreset,
        selectedEmptySlot: selectedPreset !== null && deletedSlots.has(selectedPreset),
        deletedSlots: Array.from(deletedSlots).sort((a, b) => a - b),
        midiUtilities: customMidiUtilities,
        slots: presets.map((preset) => ({
          name: preset.name,
          description: preset.description,
          tag: preset.tag,
          color: preset.color,
          tempo: preset.tempo,
          volume: preset.volume,
          mixerState: preset.mixerState,
          mixerSettings: preset.mixerSettings,
          path: preset.path,
          footswitchMode: normaliseJamFootswitchMode(preset.footswitchMode),
          utilityAction: preset.utilityAction,
          pedals: preset.pedals,
        })),
      }, { progressIntent: 'background' });
    })().catch(error => console.warn('Could not save Jam session', error));
  }, [activeSongId, customMidiUtilities, deletedSlots, getApiClient, hasPendingIncomingSongLoad, isHydrated,
    isRestoringSong, audiblePresetPath, presets, selectedPreset, songChain, standaloneActivePreset, stompboxMode, globalMuteOverride, theme]);

  const updateMixerState = useCallback((mixerState: MixerStateSnapshot) => {
    if (activePresetSource === 'none') {
      return;
    }

    const normalisedState = normaliseMixerState(mixerState);
    const activePresetKey = normalisePresetPathKey(activePreset?.path);
    const cachedPayload = activePresetKey
      ? virtualStackPoolRef.current?.presetPayloads.get(activePresetKey)
      : undefined;
    if (activePresetKey && cachedPayload) {
      // Jam Mode activates from this retained payload pool. Keep it aligned
      // with mixer edits as well as the React slot state, otherwise returning
      // to a preset replays the original mixer values from the cache.
      virtualStackPoolRef.current?.presetPayloads.set(
        activePresetKey,
        presetPayloadWithMixerState(cachedPayload, normalisedState, activePreset?.name ?? DEFAULT_PRESET_NAME),
      );
    }

    if (activePresetKey !== null) {
      setPresets((prev) => prev.map((preset) => (
        normalisePresetPathKey(preset.path) === activePresetKey
          ? { ...preset, mixerState: normalisedState, mixerSettings: normalisedState.channels }
          : preset
      )));
    }

    if (activePresetSource === 'standalone') {
      setStandaloneActivePreset((current) => current
        ? { ...current, mixerState: normalisedState, mixerSettings: normalisedState.channels }
        : current);
      return;
    }
    if (selectedPreset === null) {
      return;
    }
    if (activePresetKey === null) {
      setPresets((prev) => prev.map((preset, index) => (
        index + 1 === selectedPreset
          ? { ...preset, mixerState: normalisedState, mixerSettings: normalisedState.channels }
          : preset
      )));
    }
  }, [activePreset?.name, activePreset?.path, activePresetSource, selectedPreset]);

  const saveMixerStateToActivePreset = useCallback(async (mixerState: MixerStateSnapshot) => {
    const presetPath = activePreset?.path;
    if (!presetPath || activePresetSource === 'none') {
      throw new Error('No active preset is available for the mixer save.');
    }

    const normalisedState = normaliseMixerState(mixerState);
    updateMixerState(normalisedState);

    const api = await getApiClient();
    if (!api) {
      throw new Error('Houston is unavailable for the mixer save.');
    }

    const loadedPreset = await api.loadPreset(presetPath);
    if (!loadedPreset.ok || !isRecord(loadedPreset.preset)) {
      throw new Error(`Mixer preset load failed: ${loadedPreset.error ?? 'Unknown error'}`);
    }

    const savePayload = presetPayloadWithMixerState(
      loadedPreset.preset,
      normalisedState,
      activePreset.name,
    );
    const response = loadedPreset.preset.type === 'Snapshot' && typeof loadedPreset.preset.bank_path === 'string' && isRecord(savePayload.mixer)
      ? await api.saveSnapshotMixer(loadedPreset.preset.bank_path, presetPath, savePayload.mixer)
      : await api.savePreset(savePayload, presetPath);

    if (!response.ok) {
      throw new Error(`Mixer preset save failed: ${response.error ?? 'Unknown error'}`);
    }

    const resolvedPath = typeof response.path === 'string' && response.path.trim() ? response.path : presetPath;
    const verifiedPreset = await api.loadPreset(resolvedPath);
    if (!verifiedPreset.ok || !isRecord(verifiedPreset.preset)) {
      throw new Error(`Mixer preset verification failed: ${verifiedPreset.error ?? 'Unable to reload saved preset'}`);
    }
    const verifiedState = mixerStateFromPresetPayload(verifiedPreset.preset);
    if (!mixerStatesMatch(normalisedState, verifiedState)) {
      throw new Error('Mixer preset verification failed: the reloaded six-channel state differs from the saved state.');
    }

    invalidatePreparedSongScenes();
    const savedPresetKey = normalisePresetPathKey(resolvedPath);
    if (savedPresetKey) {
      virtualStackPoolRef.current?.presetPayloads.set(savedPresetKey, verifiedPreset.preset);
    }
    const originalPresetKey = normalisePresetPathKey(presetPath);
    if (originalPresetKey !== null || selectedPreset !== null) {
      setPresets((prev) => prev.map((preset, index) => (
        (activePresetSource === 'slot' && index + 1 === selectedPreset) || (
          originalPresetKey !== null &&
          normalisePresetPathKey(preset.path) === originalPresetKey
        )
          ? { ...preset, path: resolvedPath, mixerState: verifiedState, mixerSettings: verifiedState.channels }
          : preset
      )));
    }

    if (activePresetSource === 'standalone') {
      setStandaloneActivePreset((current) => current
        ? { ...current, path: resolvedPath, mixerState: verifiedState, mixerSettings: verifiedState.channels }
        : current);
      return;
    }
  }, [
    activePreset?.name,
    activePreset?.path,
    activePresetSource,
    getApiClient,
    invalidatePreparedSongScenes,
    selectedPreset,
    updateMixerState,
  ]);

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    if (!activePreset || activePresetSource === 'none') {
      return;
    }
    if (activePreset.mixerResolved === false) {
      onMixerOpen?.({ presetName: activePreset.name, songId: activeSongId, mixerUnavailable: true });
      return;
    }

    const mixerState = normaliseMixerState(activePreset.mixerState);
    onMixerOpen?.({
      presetName: activePreset.name,
      songId: activeSongId,
      channels: mixerState.channels,
      globalMuteEnabled: mixerState.globalMuteEnabled,
      busBPhaseInvertEnabled: mixerState.busBPhaseInvertEnabled,
      busBForcedMuted: isSimplePresetPayload(activePreset.routePayload),
      virtualLoopAvailability: virtualLoopAvailabilityFromPresetPayload(activePreset.routePayload),
      expressionAssignments: mixerState.expressionAssignments,
      onStateChange: updateMixerState,
      onSave: saveMixerStateToActivePreset,
    });
  }, [activePreset, activePresetSource, activeSongId, onMixerOpen, saveMixerStateToActivePreset, updateMixerState]);

  const handleDeleteSlot = (id: number) => {
    if (restrictLooperPresetsRef.current && selectedPreset === id) return;
    resetArmedSlotAction();
    setDeletedSlots((prev) => {
      const next = new Set(prev);
      next.add(id);
      const nextDefaultSlot = resolveDefaultSlot(next, activeSongDefaultPresetSlot);
      if (activeSongDefaultPresetSlot !== nextDefaultSlot) {
        setActiveSongDefaultPresetSlot(nextDefaultSlot);
      }
      if (selectedPreset === id) {
        setSelectedPreset(soundPresetSlot(presets, next));
      }
      return next;
    });
    setPresets((prev) => prev.map((preset, index) => (
      index + 1 === id ? buildEmptySlot(id) : preset
    )));
  };

  const requestStandaloneSlotChoice = useCallback((slotId: number): boolean => {
    if (!standaloneActivePreset || !Number.isInteger(slotId) || slotId < 1 || slotId > 5) {
      return false;
    }
    resetArmedSlotAction();
    setStandaloneTargetSlot(slotId);
    return true;
  }, [resetArmedSlotAction, standaloneActivePreset]);

  const openPresetPickerForSlot = (slotId: number) => {
    presetPickerSelectionTokenRef.current += 1;
    resetArmedSlotAction();
    setSlotToFill(slotId);
    setPresetPickerTab('presets');
    setIsAddingPreset(true);
  };

  const handleAddPresetClick = (slotId: number) => {
    if (!requestStandaloneSlotChoice(slotId)) openPresetPickerForSlot(slotId);
  };

  const handleSelectPreset = async (preset: JamPreset) => {
    const requestToken = ++presetPickerSelectionTokenRef.current;
    if (slotToFill === null) {
      return;
    }
    if (restrictLooperPresetsRef.current && !preset.utilityAction) {
      // Library summaries omit routing. Resolve the saved preset before it
      // replaces a slot or reaches the audio activation path.
      if (!preset.looperEnabled || !preset.path) return;
      try {
        const api = await getApiClient();
        const loaded = await api?.loadPreset(preset.path);
        if (requestToken !== presetPickerSelectionTokenRef.current) return;
        if (!loaded?.ok || !isRecord(loaded.preset)
          || !jamPresetIndicatorFacts(preset.name, loaded.preset).recorderCapable) {
          setPresetActivationError('This preset needs stereo looper setup before you can switch to it.');
          return;
        }
        preset = { ...preset, routePayload: loaded.preset };
      } catch {
        if (requestToken === presetPickerSelectionTokenRef.current) {
          setPresetActivationError('Unable to check this looper preset. Please try again.');
        }
        return;
      }
    }
    if (!canActivateLooperPreset(preset)) return;

    resetArmedSlotAction();
    const newPreset = mergePresetWithLibraryMetadata(hydrateSlot(slotToFill, preset), buildPresetLibraryMap(availablePresets));
    setPresets((prev) => prev.map((existing, index) => (
      index + 1 === slotToFill ? newPreset : existing
    )));

    setDeletedSlots((prev) => {
      const next = new Set(prev);
      next.delete(slotToFill);
      return next;
    });

    if (!preset.utilityAction) {
      requestPresetActivation(slotToFill, newPreset);
      flashPresetLabel();
    }
    setIsAddingPreset(false);
    setPresetSearchQuery('');
    setSlotToFill(null);
  };

  const handleCreateFromScratch = () => {
    presetPickerSelectionTokenRef.current += 1;
    resetArmedSlotAction();
    const targetSlot = slotToFill;
    const preferredColor = paletteColor('preset', Math.max(0, (targetSlot ?? 1) - 1), colorPalettes);

    setIsAddingPreset(false);
    setPresetSearchQuery('');
    setSlotToFill(null);

    onEditPreset?.({ slotId: targetSlot ?? undefined, preferredColor });
  };

  const handleCreateMidiUtility = () => {
    presetPickerSelectionTokenRef.current += 1;
    resetArmedSlotAction();
    setMidiUtilityDraft({
      id: `midi-utility-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: '',
      messages: normaliseMidiMessages([emptyMidiMessage()]),
    });
  };

  const handleEditMidiUtility = (utility: JamMidiUtilityAction, assignedSlotId?: number) => {
    resetArmedSlotAction();
    if (assignedSlotId !== undefined) {
      setSlotToFill(assignedSlotId);
    }
    setMidiUtilityDraft({
      id: utility.id,
      name: utility.name,
      messages: normaliseMidiMessages(utility.messages),
    });
  };

  const handleDeleteMidiUtility = (utilityId: string) => {
    resetArmedSlotAction();
    setCustomMidiUtilities((current) => current.filter((utility) => utility.id !== utilityId));
    void (async () => {
      const api = await getApiClient();
      if (!api || typeof api.deleteMidiUtility !== 'function') {
        return;
      }
      const result = await api.deleteMidiUtility(utilityId);
      if (!result.ok) {
        console.warn('MIDI utility deletion failed', result.error ?? 'Unknown error');
      }
    })();
  };

  const handleSaveMidiUtility = () => {
    if (!midiUtilityDraft || slotToFill === null) {
      return;
    }
    const action = normaliseJamUtilityAction({
      type: 'midi',
      id: midiUtilityDraft.id,
      name: midiUtilityDraft.name,
      messages: midiUtilityDraft.messages,
    });
    if (!action || !isMidiJamUtilityAction(action)) {
      return;
    }
    setCustomMidiUtilities((current) => [
      ...current.filter((utility) => utility.id !== action.id),
      action,
    ]);
    void persistMidiUtility(action);
    handleSelectPreset({
      ...buildEmptySlot(slotToFill),
      name: action.name,
      description: utilityPresetDescription(action),
      color: FLAME_THEME_COLOR,
      utilityAction: action,
    });
    setMidiUtilityDraft(null);
  };

  const handleMovePresetSlot = useCallback((sourceSlotId: number, targetSlotId: number) => {
    resetArmedSlotAction();
    const moved = movePresetSlots(
      presets,
      deletedSlots,
      activeSongDefaultPresetSlot ?? selectedPreset ?? undefined,
      sourceSlotId,
      targetSlotId,
      buildEmptySlot,
    );
    if (!moved.didMove) {
      return;
    }

    const nextSelectedPreset = selectedPreset === null
      ? null
      : remapSongPresetSlotAfterMove(
        deletedSlots,
        sourceSlotId,
        targetSlotId,
        selectedPreset,
      );
    if (activePresetSource === 'slot' && selectedPreset !== null) {
      const normalisedActivePresetPath = typeof activePresetPath === 'string' && activePresetPath.trim()
        ? activePresetPath
        : null;
      // Reordering changes only slot ownership. Mark the remapped selection as
      // already live so the runtime effect does not re-fire relays or MIDI.
      lastAppliedSelectionRef.current = `${nextSelectedPreset ?? 'none'}::${normalisedActivePresetPath ?? ''}::${presetActivationNonce}`;
    }

    setPresets(moved.slots);
    setDeletedSlots(moved.deletedSlots);
    setActiveSongDefaultPresetSlot(moved.defaultSlotId);
    setSelectedPreset(nextSelectedPreset);
    if (activePresetSource === 'slot' && selectedPreset !== null) {
      flashPresetLabel();
    }
  }, [
    activePresetSource,
    activePresetPath,
    activeSongDefaultPresetSlot,
    deletedSlots,
    flashPresetLabel,
    presets,
    presetActivationNonce,
    resetArmedSlotAction,
    selectedPreset,
  ]);

  const selectionIntentRef = useRef(0);
  const footswitchContextRef = useRef('');
  footswitchContextRef.current = `${activeSongId}::${preparedSongLayoutSignature}`;
  useEffect(() => () => { footswitchContextRef.current = ''; }, []);

  const activatePreparedSlotFromRuntimeEvent = useCallback((slotId: number) => {
    if (audioOwnedByEditor) return;
    if (!Number.isInteger(slotId) || slotId < 1 || slotId > 5) {
      return;
    }
    if (!canActivateLooperPreset(deletedSlots.has(slotId) ? null : presets[slotId - 1])) return;

    resetArmedSlotAction();
    if (deletedSlots.has(slotId)) {
      requestPresetActivation(slotId);
      return;
    }

    selectionIntentRef.current += 1;
    const requestToken = directActivationTokenRef.current + 1;
    directActivationTokenRef.current = requestToken;
    runtimeApplyTokenRef.current += 1;
    const targetPath = normalisePresetPathKey(presets[slotId - 1]?.path);
    setPresetActivationError(null);
    onPresetRuntimePendingChange?.(true);

    void (async () => {
      const prepared = await ensurePreparedSongScenes();
      if (requestToken !== directActivationTokenRef.current) {
        return;
      }
      if (!prepared || !preparedBankHasSlot(prepared, slotId)) {
        requestPresetActivation(slotId);
        return;
      }

      const api = await getApiClient();
      if (!api || requestToken !== directActivationTokenRef.current) {
        return;
      }
      if (!canActivateLooperPreset(presets[slotId - 1])) return;
      let response = await api.activatePreparedSongScene(
        preparedSceneOwnerId,
        preparedSongRevision,
        slotId,
        'preset',
        masterRouting,
      );
      if (requestToken !== directActivationTokenRef.current) {
        return;
      }
      if (preparedActivationNeedsRefresh(response)) {
        const staleHandle = preparedSongScenesRef.current;
        if (
          staleHandle?.songId === preparedSceneOwnerId
          && staleHandle.revision === preparedSongRevision
        ) {
          preparedSongScenesRef.current = null;
        }
        const refreshed = await ensurePreparedSongScenes();
        if (requestToken !== directActivationTokenRef.current) {
          return;
        }
        if (refreshed && preparedBankHasSlot(refreshed, slotId)) {
          if (!canActivateLooperPreset(presets[slotId - 1])) return;
          response = await api.activatePreparedSongScene(
            preparedSceneOwnerId,
            preparedSongRevision,
            slotId,
            'preset',
            masterRouting,
          );
        }
      }
      if (requestToken !== directActivationTokenRef.current || response.superseded) {
        return;
      }
      if (!response.ok) {
        // Activation failure does not invalidate the song-scoped pool. The
        // backend kept the prepared bank and firmware guard recoverable.
        console.warn('Direct prepared Jam activation failed', response.error ?? 'Unknown error');
        setPresetActivationError(`Unable to load ${presets[slotId - 1]?.name ?? 'preset'}: ${response.error ?? 'Please try again.'}`);
        return;
      }

      // Reflect the generation accepted by Houston. The regular React effect
      // sees this marker and does not activate the same scene a second time.
      directAppliedSelectionRef.current = {
        songId: activeSongId,
        slotId,
        path: targetPath,
      };
      rememberPreparedScene(response);
      requestPresetActivation(slotId);
    })().catch((error) => {
      if (requestToken === directActivationTokenRef.current) {
        console.warn('Direct prepared Jam activation failed', error);
        setPresetActivationError(`Unable to load ${presets[slotId - 1]?.name ?? 'preset'}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }).finally(() => {
      if (requestToken === directActivationTokenRef.current) {
        onPresetRuntimePendingChange?.(false);
      }
    });
  }, [
    activeSongId,
    canActivateLooperPreset,
    audioOwnedByEditor,
    rememberPreparedScene,
    deletedSlots,
    ensurePreparedSongScenes,
    getApiClient,
    masterRouting,
    onPresetRuntimePendingChange,
    preparedSceneOwnerId,
    preparedSongRevision,
    presets,
    requestPresetActivation,
    resetArmedSlotAction,
  ]);

  const leaveStompboxMode = useCallback(() => {
    if (!stompboxModeRef.current) {
      return;
    }
    if (stompboxBusyRef.current) {
      stompboxExitRequestedRef.current = true;
      return;
    }
    stompboxExitRequestedRef.current = false;
    stompboxModeRef.current = null;
    queuedStompboxLoopsRef.current = [];
    setStompboxMode(null);
    onStompboxStateChange?.(null);
    onPresetRuntimePendingChange?.(true);
    // The selection did not change while the loop route was live. Force its
    // normal scene activation so firmware, virtual stacks, mixer, CTRL and MIDI
    // all return through the existing preset transaction.
    lastAppliedSelectionRef.current = null;
    setPresetActivationNonce((current) => current + 1);
  }, [onPresetRuntimePendingChange, onStompboxStateChange]);

  const enterStompboxMode = useCallback(() => {
    if (stompboxModeRef.current || stompboxBusyRef.current) {
      return;
    }
    const boardNumber = loadActiveMyPedalboardNumber();
    const localBoard = loadMyPedalboardState(boardNumber);
    const previousRoute = activePreset?.routePayload
      ? firmwareRouteStateFromPresetPayload(activePreset.routePayload)
      : null;
    stompboxExitRequestedRef.current = false;
    const mode: JamStompboxMode = {
      pedals: Array.from({ length: 5 }, (_, index) => localBoard?.slots[index] ?? null),
      enabled: [false, false, false, false, false],
      input: 1,
      order: [...DEFAULT_STOMPBOX_ORDER],
      ...resumeStompboxRef.current,
      previousRoute: previousRoute ? {
        ...previousRoute,
        globalMute: activePreset?.mixerState.globalMuteEnabled ?? previousRoute.globalMute,
        busBPhaseInvert: activePreset?.mixerState.busBPhaseInvertEnabled ?? previousRoute.busBPhaseInvert,
      } : null,
      previousSlotId: selectedPreset,
      previousPath: normalisePresetPathKey(activePresetPath),
    };
    resumeStompboxRef.current = null;
    stompboxBusyRef.current = true;
    setStompboxBusy(true);
    runtimeApplyTokenRef.current += 1;
    directActivationTokenRef.current += 1;
    stompboxModeRef.current = mode;
    setStompboxMode(mode);
    onStompboxStateChange?.(stompboxDisplayState(mode.pedals, mode.enabled, mode.order));
    onPresetRuntimePendingChange?.(true);

    void (async () => {
      try {
        const remoteBoard = await loadMyPedalboardStateFromApi(boardNumber);
        const currentMode = stompboxModeRef.current;
        if (currentMode !== mode) {
          return;
        }
        if (remoteBoard) {
          mode.pedals = Array.from({ length: 5 }, (_, index) => remoteBoard.slots[index] ?? null);
          setStompboxMode({ ...mode });
          onStompboxStateChange?.(stompboxDisplayState(mode.pedals, mode.enabled, mode.order));
        }
        const api = await getApiClient();
        if (!api) {
          throw new Error('Houston is unavailable');
        }
        try {
          const routeStatus = await api.getFirmwareRouteStatus();
          const routeState = routeStatus.firmwareRouteState;
          const appliedRoute = isRecord(routeState?.applied) ? routeState.applied : null;
          const misc = Number(appliedRoute?.routeMisc);
          if (routeStatus.ok && appliedRoute && Number.isInteger(misc) && misc >= 0 && misc <= 255) {
            mode.previousRoute = {
              ...(mode.previousRoute ?? stompboxRoute(mode)),
              globalMute: Boolean(misc & 0x01),
              busBPhaseInvert: Boolean(misc & 0x02),
              fixedLoop6Bypassed: Boolean(misc & 0x10),
              fixedLoop7Bypassed: Boolean(misc & 0x20),
            };
          }
        } catch (error) {
          console.warn('Could not read the current firmware route before Stompbox Mode', error);
        }
        const response = await api.applyFirmwareRoute(stompboxRoute(mode), 'stompbox');
        if (!response.ok) {
          throw new Error(response.error ?? 'Firmware rejected the Stompbox route');
        }
        setStompboxMode({ ...mode });
      } catch (error) {
        console.warn('Stompbox Mode could not start', error);
        if (stompboxModeRef.current === mode) {
          stompboxModeRef.current = null;
          queuedStompboxLoopsRef.current = [];
          setStompboxMode(null);
          onStompboxStateChange?.(null);
          lastAppliedSelectionRef.current = null;
          setPresetActivationNonce((current) => current + 1);
        }
      } finally {
        stompboxBusyRef.current = false;
        setStompboxBusy(false);
        if (stompboxModeRef.current) {
          onPresetRuntimePendingChange?.(false);
        }
      }
    })();
  }, [activePreset, activePresetPath, getApiClient, onPresetRuntimePendingChange, onStompboxStateChange, selectedPreset]);

  useEffect(() => {
    if (isRuntimeReady && !isRestoringSong && resumeStompboxRef.current) enterStompboxMode();
  }, [enterStompboxMode, isRestoringSong, isRuntimeReady]);

  const applyStompboxChange = useCallback((changes: Partial<Pick<JamStompboxMode, 'enabled' | 'input' | 'order'>>) => {
    const mode = stompboxModeRef.current;
    if (!mode || stompboxBusyRef.current) {
      return;
    }
    stompboxBusyRef.current = true;
    setStompboxBusy(true);
    onPresetRuntimePendingChange?.(true);
    void (async () => {
      try {
        const api = await getApiClient();
        if (!api) {
          throw new Error('Houston is unavailable');
        }
        const response = await api.applyFirmwareRoute(stompboxRoute({ ...mode, ...changes }), 'stompbox');
        if (!response.ok) {
          throw new Error(response.error ?? 'Firmware rejected the Stompbox route change');
        }
        const currentMode = stompboxModeRef.current;
        if (currentMode) {
          const nextMode = { ...currentMode, ...changes };
          stompboxModeRef.current = nextMode;
          setStompboxMode(nextMode);
          onStompboxStateChange?.(stompboxDisplayState(nextMode.pedals, nextMode.enabled, nextMode.order));
        }
      } catch (error) {
        console.warn('Stompbox route change failed', error);
        if (stompboxModeRef.current) {
          stompboxModeRef.current = null;
          queuedStompboxLoopsRef.current = [];
          setStompboxMode(null);
          onStompboxStateChange?.(null);
          lastAppliedSelectionRef.current = null;
          setPresetActivationNonce((current) => current + 1);
        }
      } finally {
        stompboxBusyRef.current = false;
        setStompboxBusy(false);
        if (stompboxModeRef.current) {
          onPresetRuntimePendingChange?.(false);
        }
      }
    })();
  }, [getApiClient, onPresetRuntimePendingChange, onStompboxStateChange]);

  const toggleStompboxLoop = useCallback((slotId: number) => {
    const mode = stompboxModeRef.current;
    if (!mode || !Number.isInteger(slotId) || slotId < 1 || slotId > 5) {
      return;
    }
    if (stompboxBusyRef.current) {
      queuedStompboxLoopsRef.current.push(slotId);
      return;
    }
    const loopId = mode.order[slotId - 1];
    if (!loopId) {
      return;
    }
    const nextEnabled = [...mode.enabled];
    nextEnabled[loopId - 1] = !nextEnabled[loopId - 1];
    applyStompboxChange({ enabled: nextEnabled });
  }, [applyStompboxChange]);

  const handleMoveStompboxSlot = useCallback((sourceSlotId: number, targetSlotId: number) => {
    const mode = stompboxModeRef.current;
    if (!mode || stompboxBusyRef.current) {
      return;
    }
    const nextOrder = swapStompboxOrder(mode.order, sourceSlotId, targetSlotId);
    if (nextOrder.every((loopId, index) => loopId === mode.order[index])) {
      return;
    }

    applyStompboxChange({ order: nextOrder });
  }, [applyStompboxChange]);

  async function saveStompboxPreset() {
    if (!presetDraft || savingStompboxPreset) return;
    const name = presetDraft.name.trim();
    if (!name) {
      setStompboxSaveError('Enter a preset name.');
      return;
    }
    setSavingStompboxPreset(true);
    setStompboxSaveError('');
    try {
      const api = await getApiClient();
      if (!api) throw new Error('Houston is unavailable.');
      const payload = stompboxPresetPayload(presetDraft.mode, {
        name, color: presetDraft.color, tag: presetDraft.tag.trim(),
      }, activePreset?.mixerState);
      const result = await api.savePreset(payload, '');
      if (!result.ok) throw new Error(result.error || 'Unable to save preset.');
      setPresetLibraryRevision(current => current + 1);
      setPresetDraft(null);
    } catch (error) {
      setStompboxSaveError(error instanceof Error ? error.message : 'Unable to save preset.');
    } finally {
      setSavingStompboxPreset(false);
    }
  }

  const selectStompboxInput = (input: InputChannel) => {
    if (stompboxModeRef.current?.input !== input) {
      applyStompboxChange({ input });
    }
  };

  const lastStompboxPedalboardRefreshTokenRef = useRef(stompboxPedalboardRefreshToken);
  useEffect(() => {
    if (lastStompboxPedalboardRefreshTokenRef.current === stompboxPedalboardRefreshToken) {
      return;
    }
    lastStompboxPedalboardRefreshTokenRef.current = stompboxPedalboardRefreshToken;
    const mode = stompboxModeRef.current;
    if (!mode) {
      return;
    }

    const boardNumber = loadActiveMyPedalboardNumber();
    const localBoard = loadMyPedalboardState(boardNumber);
    const nextMode = {
      ...mode,
      pedals: Array.from({ length: 5 }, (_, index) => localBoard?.slots[index] ?? null),
    };
    stompboxModeRef.current = nextMode;
    setStompboxMode(nextMode);
    onStompboxStateChange?.(
      stompboxDisplayState(nextMode.pedals, nextMode.enabled, nextMode.order),
    );

    void loadMyPedalboardStateFromApi(boardNumber).then((remoteBoard) => {
      if (!remoteBoard || stompboxModeRef.current !== nextMode) {
        return;
      }
      const refreshedMode = {
        ...nextMode,
        pedals: Array.from({ length: 5 }, (_, index) => remoteBoard.slots[index] ?? null),
      };
      stompboxModeRef.current = refreshedMode;
      setStompboxMode(refreshedMode);
      onStompboxStateChange?.(
        stompboxDisplayState(refreshedMode.pedals, refreshedMode.enabled, refreshedMode.order),
      );
    }).catch((error) => {
      console.warn('Could not refresh Stompbox pedal labels', error);
    });
  }, [onStompboxStateChange, stompboxPedalboardRefreshToken]);

  useEffect(() => {
    if (!stompboxBusy && stompboxMode && stompboxExitRequestedRef.current) {
      leaveStompboxMode();
      return;
    }
    if (!stompboxBusy && stompboxMode
      && selectedPreset === stompboxMode.previousSlotId
      && normalisePresetPathKey(activePresetPath) === stompboxMode.previousPath
      && queuedStompboxLoopsRef.current.length > 0) {
      const nextSlotId = queuedStompboxLoopsRef.current.shift();
      if (nextSlotId) {
        toggleStompboxLoop(nextSlotId);
      }
    }
  }, [activePresetPath, leaveStompboxMode, selectedPreset, stompboxBusy, stompboxMode, toggleStompboxLoop]);

  useEffect(() => {
    if (!stompboxBusy && stompboxMode && (
      selectedPreset !== stompboxMode.previousSlotId
      || normalisePresetPathKey(activePresetPath) !== stompboxMode.previousPath
    )) {
      leaveStompboxMode();
    }
  }, [activePresetPath, leaveStompboxMode, selectedPreset, stompboxBusy, stompboxMode]);

  const activateUtilitySlot = useCallback((slotId: number): boolean => {
    const action = !deletedSlots.has(slotId) ? presets[slotId - 1]?.utilityAction : undefined;
    if (!action) return false;
    if (action === 'Sample Pads' || isSamplePadsUtility(action)) setPadSlotId(slotId);
    if (action === 'Toggle Stompbox Mode') {
      if (!restrictLooperPresetsRef.current) {
        if (stompboxModeRef.current) {
          leaveStompboxMode();
        } else {
          enterStompboxMode();
        }
      }
      return true;
    }
    if (isSongNavigationUtility(action) || isMidiJamUtilityAction(action)) setUtilityPulse(action);
    onUtilityAction?.(action);
    return true;
  }, [deletedSlots, enterStompboxMode, leaveStompboxMode, onUtilityAction, presets]);

  const handlePresetClick = (id: number) => {
    resetArmedSlotAction();
    if (!footswitchConfig.inverted && activateUtilitySlot(id)) {
      return;
    }
    if (!footswitchConfig.inverted && requestStandaloneSlotChoice(id)) {
      return;
    }
    const intent = jamSlotTapIntent(selectedPreset, id, footswitchConfig.inverted);
    if (intent === 'open-shift-menu') {
      onShiftMenuOpen?.();
      return;
    }
    if (intent === 'run-shift-action') {
      onShiftMenuAction?.(id);
      return;
    }
    // Use the same compact prepared activation path as MIDI and configured
    // footswitch actions. It updates React selection only after Houston has
    // accepted the scene generation, avoiding a second browser-side apply.
    activatePreparedSlotFromRuntimeEvent(id);
  };

  useEffect(() => {
    (window as any).__jamActivatePresetHandler = (slotId: number) => {
      if (activateUtilitySlot(slotId)) {
        return;
      }
      if (stompboxModeRef.current) {
        if (!stompboxBusyRef.current) {
          leaveStompboxMode();
          requestPresetActivation(slotId);
        }
        return;
      }
      if (requestStandaloneSlotChoice(slotId)) {
        return;
      }
      activatePreparedSlotFromRuntimeEvent(slotId);
    };
    (window as any).__jamToggleStompboxLoopHandler = toggleStompboxLoop;
    (window as any).__jamLeaveStompboxModeHandler = leaveStompboxMode;

    return () => {
      delete (window as any).__jamActivatePresetHandler;
      delete (window as any).__jamToggleStompboxLoopHandler;
      delete (window as any).__jamLeaveStompboxModeHandler;
    };
  }, [activatePreparedSlotFromRuntimeEvent, activateUtilitySlot, leaveStompboxMode, requestPresetActivation, requestStandaloneSlotChoice, toggleStompboxLoop]);

  useEffect(() => {
    (window as any).__jamBeginFootswitchGesture = (slotId: number): JamFootswitchRelease | null => {
      const preset = presets[slotId - 1];
      if (!preset || deletedSlots.has(slotId) || preset.utilityAction) return null;
      const mode = normaliseJamFootswitchMode(preset.footswitchMode);
      if (mode === 'press') return null;
      const context = footswitchContextRef.current;
      const previousSlot = selectedPreset;
      const previousStandalone = standaloneActivePreset;
      if (mode === 'momentary') activatePreparedSlotFromRuntimeEvent(slotId);
      const token = selectionIntentRef.current;
      let finished = false;
      return (held) => {
        if (finished) return;
        finished = true;
        if (context !== footswitchContextRef.current || token !== selectionIntentRef.current) return;
        if (mode === 'release') {
          if (!held) activatePreparedSlotFromRuntimeEvent(slotId);
        } else if (previousStandalone && canActivateLooperPreset(previousStandalone)) {
          directActivationTokenRef.current += 1;
          runtimeApplyTokenRef.current += 1;
          setStandaloneActivePreset(previousStandalone);
          setSelectedPreset(null);
          setPresetActivationNonce(current => current + 1);
        } else if (previousSlot !== null) {
          activatePreparedSlotFromRuntimeEvent(previousSlot);
        }
      };
    };
    return () => { delete (window as any).__jamBeginFootswitchGesture; };
  }, [activatePreparedSlotFromRuntimeEvent, canActivateLooperPreset, deletedSlots, presets, selectedPreset, standaloneActivePreset]);

  const assignActivePresetToSlot = useCallback((slotId: number) => {
    if (!Number.isInteger(slotId) || slotId < 1 || slotId > 5 || !activePreset?.path) {
      return;
    }

    const mixerState = normaliseMixerState(activePreset.mixerState);
    resetArmedSlotAction();
    setPresets((current) => current.map((preset, index) => (
      index + 1 === slotId
        ? {
          ...preset,
          id: slotId,
          name: activePreset.name,
          description: activePreset.tag?.trim() || activePreset.description || 'Library preset',
          tag: activePreset.tag,
          color: activePreset.color,
          tempo: activePreset.tempo,
          volume: activePreset.volume,
          mixerState,
          mixerSettings: mixerState.channels,
          mixerResolved: activePreset.mixerResolved,
          path: activePreset.path,
          utilityAction: undefined,
          pedals: activePreset.pedals,
          routePayload: activePreset.routePayload,
        }
        : preset
    )));
    setDeletedSlots((current) => {
      const next = new Set(current);
      next.delete(slotId);
      return next;
    });
    setStandaloneActivePreset(null);
    setSelectedPreset(slotId);
    setPresetActivationNonce((current) => current + 1);
    flashPresetLabel();
  }, [activePreset, flashPresetLabel, resetArmedSlotAction]);

  useEffect(() => {
    (window as any).__jamAssignActivePresetToSlotHandler = assignActivePresetToSlot;
    return () => {
      delete (window as any).__jamAssignActivePresetToSlotHandler;
    };
  }, [assignActivePresetToSlot]);

  const handleCopyToSelectedSlots = (sourcePreset: JamPreset, targetSlotIds: Set<number>) => {
    resetArmedSlotAction();
    if (targetSlotIds.size === 0) {
      return;
    }

    const mixerState = normaliseMixerState(sourcePreset.mixerState);
    setPresets((current) => current.map((preset, index) => (
      targetSlotIds.has(index + 1)
        ? {
          ...sourcePreset,
          footswitchMode: preset.footswitchMode,
          id: index + 1,
          mixerState,
          mixerSettings: mixerState.channels,
        }
        : preset
    )));
    setDeletedSlots((current) => {
      const next = new Set(current);
      targetSlotIds.forEach((slotId) => next.delete(slotId));
      return next;
    });
  };

  const handleDeleteSlotActionTap = (slotId: number) => {
    armOrConfirmSlotAction('delete', slotId, () => {
      handleDeleteSlot(slotId);
    });
  };

  const handleCopyActionTap = (sourcePreset: JamPreset, sourceSlotId: number) => {
    if (copyMode?.sourceSlotId === sourceSlotId) {
      handleCopyToSelectedSlots(sourcePreset, copyMode.targetSlotIds);
      return;
    }

    setArmedSlotAction(null);
    setCopyMode({ sourceSlotId, targetSlotIds: new Set() });
  };

  const handleCopyTargetSlotClick = (slotId: number) => {
    setCopyMode((current) => {
      if (!current || current.sourceSlotId === slotId) {
        return current;
      }

      const targetSlotIds = new Set(current.targetSlotIds);
      if (targetSlotIds.has(slotId)) {
        targetSlotIds.delete(slotId);
      } else {
        targetSlotIds.add(slotId);
      }
      return { ...current, targetSlotIds };
    });
  };

  const normalisedPresetQuery = presetSearchQuery.trim().toLowerCase();
  const filteredPresets = availablePresets
    .filter((preset) => (
      `${preset.name} ${preset.tag ?? ''} ${preset.description}`
        .toLowerCase()
        .includes(normalisedPresetQuery)
    ))
    .sort((left, right) => comparePresetLibraryEntries(
      left,
      right,
      presetSortBy,
      presetSortDirection,
    ));
  const utilityActions: JamUtilityAction[] = [...JAM_UTILITY_ACTIONS, ...customMidiUtilities];
  const utilityPresets: JamPreset[] = utilityActions.map((action, index) => {
    const presentation = utilityPresentation(action);
    return {
      ...buildEmptySlot(index + 1),
      name: presentation.label,
      description: utilityPresetDescription(action),
      color: presentation.accentColor ?? paletteColor(
        'footswitch',
        isMidiJamUtilityAction(action) ? 0 : footswitchAssignmentPaletteIndex(action),
        colorPalettes,
      ),
      utilityAction: action === 'Sample Pads' ? { type: 'sample-pads' as const, kit: '' } : action,
    };
  }).filter((preset) => (
    `${preset.name} ${preset.description}`.toLowerCase().includes(normalisedPresetQuery)
  ));
  const copySourcePreset = copyMode ? presets[copyMode.sourceSlotId - 1] : null;
  const ampStackIndices = new Map<string, number>();
  presetIndicatorFacts.forEach((facts) => {
    if (facts.ampStackSignature && !ampStackIndices.has(facts.ampStackSignature)) {
      ampStackIndices.set(facts.ampStackSignature, ampStackIndices.size + 1);
    }
  });
  const padSlots = presets.filter(preset => !deletedSlots.has(preset.id)
    && (preset.utilityAction === 'Sample Pads' || isSamplePadsUtility(preset.utilityAction)));
  const padSlot = padSlots.find(preset => preset.id === padSlotId) ?? padSlots[0];
  const hasSamplePads = Boolean(padSlot);
  const padSettings = isSamplePadsUtility(padSlot?.utilityAction) ? padSlot.utilityAction : undefined;
  const kit = padSettings?.kit;
  const volume = padSettings?.volume ?? DEFAULT_PAD_VOLUME;
  const pads = useSamplePads(hasSamplePads, isHydrated && isRuntimeReady && !isRestoringSong && !presetRuntimePending,
    samplePadsOpen, activeSongId, kit, volume, audiblePresetPath, playbackRouting, padSlot?.id,
    resolved => changePadSettings({ kit: resolved }));
  function changePadSettings(change: { kit?: string; volume?: number }) {
    if (!padSlot) return;
    setPresets(current => current.map(preset => preset.id === padSlot.id
      ? { ...preset, utilityAction: { type: 'sample-pads', kit: '', ...padSettings, ...change } } : preset));
  }
  useEffect(() => {
    if (!hasSamplePads || isRestoringSong) onSamplePadsOpenChange?.(false);
  }, [hasSamplePads, isRestoringSong, onSamplePadsOpenChange]);
  const performanceControls = recorderControlsActive || samplePadsOpen;
  const jamSlotItems = samplePadsOpen
    ? Array.from({ length: 5 }, (_, id) => {
      const lane = pads.state?.pads[pads.bank + id - 1];
      const label = id === 0 ? 'Back' : lane?.missing ? 'Missing' : lane?.sample ? lane.label : 'Empty';
      return { id: id + 1, name: label, displayName: label, description: '', color: id === 0 ? '#edb800' : FLAME_THEME_COLOR,
        displayIcon: jamShiftPresentation(id === 0 ? 'Back' : 'Sample Pads').icon, disabled: id > 0 && (!lane?.sample || pads.busy),
        utilityActive: id === 0 ? undefined : pads.lastHit === pads.bank + id - 1 };
    })
    : stompboxMode
    ? stompboxDisplayState(stompboxMode.pedals, stompboxMode.enabled, stompboxMode.order).slots.map((pedal, index) => ({
      id: index + 1,
      name: pedal.name,
      description: `Physical loop ${pedal.loopId}`,
      tag: `L${pedal.loopId}`,
      color: pedal.color,
      stompboxActive: pedal.active,
      stompboxLoopId: pedal.loopId,
    }))
    : presets.map((preset) => {
      const isCopyTarget = Boolean(copyMode?.targetSlotIds.has(preset.id));
      const displayPreset = isCopyTarget && copySourcePreset ? copySourcePreset : preset;
      const displayPresetFacts = isCopyTarget && copyMode
        ? presetIndicatorFacts[copyMode.sourceSlotId - 1]
        : presetIndicatorFacts[preset.id - 1];
      const displayPresetKey = normalisePresetPathKey(displayPreset.path) ?? `slot-${displayPreset.id}`;
      const recorderAssignment = recorderFootswitchLabels?.[preset.id - 1]
        ?? (preset.id === 1 && recorderPlaying
          ? 'Back'
          : RECORDER_FOOTSWITCH_ASSIGNMENTS[preset.id - 1] ?? 'Unmapped');
      const invertAssignment = recorderControlsActive
        ? recorderAssignment
        : footswitchConfig.switches[preset.id - 1]?.invertAssignment
        ?? DEFAULT_INVERT_ASSIGNMENTS[preset.id - 1]
        ?? preset.name;
      const utilityAction = displayPreset.utilityAction;
      const displayedAssignment = !recorderControlsActive && !footswitchConfig.inverted && utilityAction
        ? utilityAction
        : invertAssignment;
      const shiftPresentation = typeof displayedAssignment === 'string'
        ? jamShiftPresentation(displayedAssignment)
        : utilityPresentation(displayedAssignment);
      const showFunctionChip = recorderControlsActive || footswitchConfig.inverted || Boolean(utilityAction);
      const looperBlocked = restrictLooperPresets && !showFunctionChip && !displayPresetFacts?.recorderCapable;
      const muteSlot = recorderControlsActive && recorderTracksOpen && preset.id > 1;
      return {
        id: preset.id,
        disabled: looperBlocked || (recorderControlsActive && !recorderAssignment),
        unavailable: looperBlocked || (showFunctionChip && displayedAssignment === 'Toggle Recorder' && !recorderAvailable),
        utilityActive: muteSlot ? recorderAssignment.endsWith('Muted') : utilityAction && !recorderControlsActive && !footswitchConfig.inverted
          ? activeUtilityActions.includes(utilityAction) || utilityPulse === utilityAction
          : undefined,
        name: muteSlot ? recorderAssignment : displayPreset.name,
        displayName: showFunctionChip ? shiftPresentation.label : undefined,
        displayIcon: showFunctionChip ? shiftPresentation.icon : undefined,
        description: displayPreset.description,
        tag: displayPreset.tag,
        displayTag: recorderControlsActive && recorderAssignment === 'Tracks'
          ? 'Hold for Next Empty Track'
          : recorderControlsActive && recorderTracksOpen && preset.id === 1 && recorderAssignment === 'Back'
            ? `Hold for Tracks ${recorderTrackPage === 0 ? '5–8' : '1–4'}`
            : showFunctionChip ? '' : undefined,
        color: showFunctionChip
          ? shiftPresentation.accentColor
          ?? paletteColor(
            'footswitch',
            typeof displayedAssignment === 'string'
              ? footswitchAssignmentPaletteIndex(displayedAssignment)
              : 0,
            colorPalettes,
          )
          : displayPreset.color,
        footerIndicators: showFunctionChip || !shouldShowSlotIndicators(
          slotIndicatorMode,
          preset.id,
          activePresetSource === 'slot' ? selectedPreset : null,
        )
          ? undefined
          : presetIndicatorElements(
            displayPresetFacts,
            dspEstimates[displayPresetKey],
            displayPresetFacts.ampStackSignature
              ? ampStackIndices.get(displayPresetFacts.ampStackSignature)
              : undefined,
          ),
      };
    });
  const stompboxToggle = !restrictLooperPresets ? (
    <div className="absolute bottom-0 right-0 z-20">
      <button
        type="button"
        onClick={stompboxMode ? leaveStompboxMode : enterStompboxMode}
        disabled={stompboxBusy}
        aria-label={stompboxMode ? 'Leave Stompbox Mode' : 'Enter Stompbox Mode'}
        aria-pressed={Boolean(stompboxMode)}
        title={stompboxMode ? 'Return to the Previous Preset' : 'Stompbox Mode'}
        className={`flex items-center justify-center rounded-tl-2xl border-l border-t border-white/15 transition-all hover:bg-white/10 disabled:cursor-wait disabled:opacity-60 ${stompboxMode ? 'h-12 w-16 lg:h-16 lg:w-20' : 'h-20 w-20'}`}
        style={{ backgroundColor: stompboxMode ? FLAME_THEME_COLOR : 'rgba(255, 255, 255, 0.05)' }}
      >
        <StompboxIcon
          className={stompboxMode ? 'h-7 w-7 lg:h-10 lg:w-10' : 'h-10 w-10'}
          style={{ color: stompboxMode ? theme?.surfaceColor ?? '#1a1a1a' : FLAME_THEME_COLOR }}
        />
      </button>
    </div>
  ) : null;
  const {
    activeSong: activeChainSong,
    previousSong,
    nextSong,
  } = resolveJamSongChainPosition(songChain);

  useEffect(() => {
    if (!isHydrated) {
      return;
    }
    if (!incomingPresetAssignment) {
      return;
    }
    if (incomingPresetAssignment.token === lastExternalAssignmentTokenRef.current) {
      return;
    }

    lastExternalAssignmentTokenRef.current = incomingPresetAssignment.token;
    selectionIntentRef.current += 1;
    invalidatePreparedSongScenes();
    virtualStackPoolRef.current = null;
    const { slotId, presetPath, presetName, color } = incomingPresetAssignment;
    const presetTag = incomingPresetAssignment.presetTag;
    const libraryMatch = buildPresetLibraryMap(availablePresets).get(normalisePresetPathKey(presetPath) ?? '');
    const mixerState = normaliseMixerState(incomingPresetAssignment.mixerState);
    const assignedPresetKey = normalisePresetPathKey(presetPath);
    const savedSound = {
      mixerState,
      mixerSettings: mixerState.channels,
      mixerResolved: Boolean(incomingPresetAssignment.presetPayload),
      routePayload: incomingPresetAssignment.presetPayload,
    };
    confirmedPreparedSceneRef.current = undefined;

    resetArmedSlotAction();
    setPresets((prev) => prev.map((preset, index) => {
      if (index + 1 === slotId) {
        return {
          ...preset,
          id: slotId,
          name: presetName,
          description: presetTag?.trim() || libraryMatch?.tag || 'Library preset',
          tag: presetTag?.trim() || libraryMatch?.tag,
          color,
          path: presetPath,
          utilityAction: undefined,
          ...savedSound,
        };
      }
      return assignedPresetKey !== null && normalisePresetPathKey(preset.path) === assignedPresetKey
        ? { ...preset, ...savedSound }
        : preset;
    }));

    setDeletedSlots((prev) => {
      const next = new Set(prev);
      next.delete(slotId);
      return next;
    });
    directAppliedSelectionRef.current = null;
    deferPoolPreparationRef.current = incomingPresetAssignment.runtimeAlreadyApplied === true;
    initialRuntimeSelectionRef.current = incomingPresetAssignment.runtimeAlreadyApplied
      ? { slotId, path: assignedPresetKey ?? undefined, songRoutingApplied: true }
      : null;
    requestPresetActivation(slotId, { ...presetsRef.current[slotId - 1], name: presetName,
      routePayload: incomingPresetAssignment.presetPayload });
    flashPresetLabel();
    onPresetAssignmentApplied?.(incomingPresetAssignment.token);
  }, [
    activeSongId,
    availablePresets,
    flashPresetLabel,
    incomingPresetAssignment,
    invalidatePreparedSongScenes,
    isHydrated,
    onPresetAssignmentApplied,
    requestPresetActivation,
    resetArmedSlotAction,
  ]);

  useEffect(() => {
    const externalPresetLoad = incomingExternalPresetLoad ?? initialExternalPresetRef.current;
    if (!isHydrated || isRestoringSong || !externalPresetLoad || incomingBlankSongRequest) {
      return;
    }
    if (externalPresetLoad.token === lastExternalPresetLoadTokenRef.current) {
      return;
    }

    initialExternalPresetRef.current = null;
    lastExternalPresetLoadTokenRef.current = externalPresetLoad.token;
    selectionIntentRef.current += 1;
    const presetPath = externalPresetLoad.presetPath;
    const libraryMatch = buildPresetLibraryMap(availablePresets).get(normalisePresetPathKey(presetPath) ?? '');
    const presetTag = externalPresetLoad.presetTag?.trim() || libraryMatch?.tag || '';
    const livePayload = externalPresetLoad.livePresetPayload;
    const mixerState = livePayload ? mixerStateFromPresetPayload(livePayload) : normaliseMixerState(defaultMixerSettings);

    const applyExternalPreset = (routePayload: Record<string, unknown> | null | undefined = livePayload ?? libraryMatch?.routePayload) => {
      if (lastExternalPresetLoadTokenRef.current !== externalPresetLoad.token) return;
      if (restrictLooperPresetsRef.current && !jamPresetIndicatorFacts('', routePayload).recorderCapable) {
        setPresetActivationError('While the looper is active, choose a looper-enabled preset.');
        if (incomingExternalPresetLoad) onExternalPresetLoadApplied?.(externalPresetLoad.token);
        return;
      }
      if (livePayload) {
        deferPoolPreparationRef.current = true;
        initialRuntimeSelectionRef.current = { slotId: null, path: presetPath };
        confirmedPreparedSceneRef.current = undefined;
        invalidatePreparedSongScenes();
        virtualStackPoolRef.current = null;
      }
      resetArmedSlotAction();
      setStandaloneActivePreset({
        id: 0,
        source: externalPresetLoad.source,
        name:
          externalPresetLoad.presetName ||
          libraryMatch?.name ||
          (externalPresetLoad.source === 'midi' ? 'MIDI Preset' : 'Library Preset'),
        description:
          presetTag ||
          (externalPresetLoad.source === 'midi' ? 'MIDI preset' : 'Library preset'),
        tag: presetTag || undefined,
        color: normaliseHexColor(
          externalPresetLoad.color || libraryMatch?.color,
          paletteColor('preset', 0, colorPalettes),
        ),
        tempo: 120,
        volume: 100,
        mixerState,
        mixerResolved: Boolean(livePayload),
        mixerSettings: mixerState.channels,
        path: presetPath,
        pedals: libraryMatch?.pedals,
        routePayload: routePayload ?? undefined,
      });
      setSelectedPreset(null);
      setPresetActivationNonce((current) => current + 1);
      if (incomingExternalPresetLoad) onExternalPresetLoadApplied?.(externalPresetLoad.token);
    };
    if (restrictLooperPresetsRef.current && !livePayload) {
      void getApiClient().then(api => api?.loadPreset(presetPath)).then(response => {
        applyExternalPreset(response?.ok && isRecord(response.preset) ? response.preset : null);
      }).catch(() => {
        setPresetActivationError('Unable to check this preset for looper compatibility.');
        if (incomingExternalPresetLoad) onExternalPresetLoadApplied?.(externalPresetLoad.token);
      });
    } else {
      applyExternalPreset();
    }

  }, [
    availablePresets,
    colorPalettes,
    getApiClient,
    incomingBlankSongRequest,
    incomingExternalPresetLoad,
    invalidatePreparedSongScenes,
    isHydrated,
    isRestoringSong,
    onExternalPresetLoadApplied,
    resetArmedSlotAction,
  ]);

  useEffect(() => {
    if (!isHydrated || !incomingPresetDeletion) {
      return;
    }
    if (incomingPresetDeletion.token === lastPresetDeletionTokenRef.current) {
      return;
    }

    lastPresetDeletionTokenRef.current = incomingPresetDeletion.token;
    virtualStackPoolRef.current = null;
    const deletedPresetKey = normalisePresetPathKey(incomingPresetDeletion.presetPath);
    if (!deletedPresetKey) {
      onPresetDeletionApplied?.(incomingPresetDeletion.token);
      return;
    }

    setStandaloneActivePreset((current) => {
      const currentKey = normalisePresetPathKey(current?.path);
      return currentKey && currentKey === deletedPresetKey ? null : current;
    });

    let removedAny = false;
    const nextDeletedSlots = new Set(deletedSlots);
    const nextPresets = presets.map((preset, index) => {
      const slotId = index + 1;
      const presetKey = normalisePresetPathKey(preset.path);
      if (!presetKey || presetKey !== deletedPresetKey) {
        return preset;
      }

      removedAny = true;
      nextDeletedSlots.add(slotId);
      return buildEmptySlot(slotId);
    });

    if (removedAny) {
      resetArmedSlotAction();
      setPresets(nextPresets);
      setDeletedSlots(nextDeletedSlots);
      setSelectedPreset((current) => {
        if (current !== null && !nextDeletedSlots.has(current)) {
          return current;
        }
        return soundPresetSlot(nextPresets, nextDeletedSlots);
      });
      setActiveSongDefaultPresetSlot(resolveDefaultSlot(nextDeletedSlots, activeSongDefaultPresetSlot));
    }

    onPresetDeletionApplied?.(incomingPresetDeletion.token);
  }, [
    activeSongDefaultPresetSlot,
    deletedSlots,
    incomingPresetDeletion,
    isHydrated,
    onPresetDeletionApplied,
    presets,
    resetArmedSlotAction,
  ]);

  useEffect(() => {
    const songLoad = incomingSongLoad ?? initialSongSessionRef.current;
    if (!isHydrated || !songLoad || incomingBlankSongRequest) {
      return;
    }
    if (songLoad.token === lastSongLoadTokenRef.current) {
      return;
    }

    const isResuming = songLoad === initialSongSessionRef.current && !incomingSongLoad;
    if (!isResuming) initialExternalPresetRef.current = null;
    setIsRestoringSong(true);
    lastSongLoadTokenRef.current = songLoad.token;
    virtualStackPoolRef.current = null;

    const finishSongLoad = (defaultSlot: number) => {
      setActiveSongId(songLoad.songId);
      setActiveSongName(songLoad.songName);
      setActiveSongTag(songLoad.songTag ?? '');
      setActiveSongColor(normaliseHexColor(songLoad.songColor, paletteColor('song', 0, colorPalettes)));
      setActiveSongDefaultPresetSlot(defaultSlot);
      setShowTempoDialog(false);
      setTempoSession({
        songId: songLoad.songId,
        bpm: songLoad.tempo ?? null,
        source: songLoad.tempoSource ?? (songLoad.tempo == null ? 'unset' : 'manual'),
        resume: isResuming,
      });
      setActiveSongTempo(songLoad.tempo ?? null);
      setActiveSongTempoSource(songLoad.tempoSource ?? (songLoad.tempo == null ? 'unset' : 'manual'));
      setActiveSongTimeSignatureNumerator(songLoad.timeSignatureNumerator ?? 4);
      setActiveSongTimeSignatureDenominator(songLoad.timeSignatureDenominator ?? 4);
      setActiveSongCountInBars(songLoad.countInBars ?? 1);
      setIsCreatingSong(false);
      setShowPresetLabelInPanel(false);
      suppressNextPresetLabelRef.current = true;
      initialSongSessionRef.current = null;
      setIsRestoringSong(false);
    };

    // Saving the layout gives the already playing Jam a song identity. Its
    // default slot and tape are for future loads, not a playback command.
    if (songLoad.adoptCurrentLayout && !isRestoringSong && deletedSlots.size < 5) {
      deferPoolPreparationRef.current = true;
      finishSongLoad(resolveDefaultSlot(songLoad.deletedSlots, songLoad.defaultPresetSlot));
      onSongLoadApplied?.(songLoad.token);
      return;
    }
    deferPoolPreparationRef.current = false;

    // Song library entries contain slot labels and paths, not the dependency-
    // backed mixer. Resolve those snapshots before publishing the new song:
    // otherwise the mixer briefly presents six default/full-scale faders and
    // can overwrite a saved preset if the player edits it during that window.
    let progressToken: number | null = null;
    void (async () => {
      progressToken = showAppProgress({
        label: songLoad.progressLabel ?? 'Loading Song',
        detail: songLoad.progressDetail ?? `Preparing ${songLoad.songName}…`,
        progress: 8,
        tone: 'loading',
        minVisibleMs: 700,
      });
      await waitForAppProgressPaint();
      const api = await getApiClient();
      let resolvedPresetCount = 0;
      const payloads = await Promise.all(songLoad.presets.map(async (preset) => {
        if (!api || !preset?.path) {
          resolvedPresetCount += 1;
          updateAppProgress(progressToken, {
            detail: `Preparing ${songLoad.songName} (${resolvedPresetCount}/${songLoad.presets.length})…`,
            progress: 12 + Math.round((resolvedPresetCount / Math.max(1, songLoad.presets.length)) * 78),
          });
          return null;
        }
        try {
          const loaded = await api.loadPreset(preset.path);
          return loaded.ok && isRecord(loaded.preset) ? loaded.preset : null;
        } catch {
          return null;
        } finally {
          resolvedPresetCount += 1;
          updateAppProgress(progressToken, {
            detail: `Preparing ${songLoad.songName} (${resolvedPresetCount}/${songLoad.presets.length})…`,
            progress: 12 + Math.round((resolvedPresetCount / Math.max(1, songLoad.presets.length)) * 78),
          });
        }
      }));
      if (lastSongLoadTokenRef.current !== songLoad.token) {
        hideAppProgress(progressToken);
        return;
      }

      const presetLibraryByPath = buildPresetLibraryMap(availablePresets);
      const nextPresets = Array.from({ length: 5 }, (_, index) => {
        const slotId = index + 1;
        const preset = songLoad.presets[index];
        if (!preset) return buildEmptySlot(slotId);
        const loaded = payloads[index];
        const mixerState = loaded && mixerPayloadFromPreset(loaded) !== undefined
          ? mixerStateFromPresetPayload(loaded)
          : undefined;
        return mergePresetWithLibraryMetadata(hydrateSlot(slotId, {
          ...buildEmptySlot(slotId),
          ...preset,
          id: slotId,
          mixerResolved: mixerState !== undefined,
          ...(mixerState ? { mixerState, mixerSettings: mixerState.channels } : {}),
          ...(loaded ? { routePayload: loaded } : {}),
        }), presetLibraryByPath);
      });

      const nextDeletedSlots = new Set<number>();
      for (let slot = 1; slot <= 5; slot += 1) {
        if (songLoad.deletedSlots.has(slot) || slot > songLoad.presets.length) {
          nextDeletedSlots.add(slot);
        }
      }
      let defaultSlot = resolveDefaultSlot(nextDeletedSlots, songLoad.defaultPresetSlot);
      if (!canActivateLooperPreset(nextPresets[defaultSlot - 1])) {
        const compatible = nextPresets.find(preset => !nextDeletedSlots.has(preset.id)
          && !preset.utilityAction && canActivateLooperPreset(preset));
        if (!compatible) {
          setPresetActivationError('This song has no looper-enabled presets. Close and stop the looper to switch to it.');
          setIsRestoringSong(false);
          if (!isResuming) onSongLoadApplied?.(songLoad.token);
          hideAppProgress(progressToken);
          return;
        }
        defaultSlot = compatible.id;
      }
      const defaultUtilityAction = nextPresets[defaultSlot - 1]?.utilityAction;
      setPadSlotId(defaultUtilityAction === 'Sample Pads' || isSamplePadsUtility(defaultUtilityAction) ? defaultSlot : null);

      resetArmedSlotAction();
      setStandaloneActivePreset(null);
      setPresets(nextPresets);
      setDeletedSlots(nextDeletedSlots);
      const resumeSlot = isResuming || songLoad.adoptCurrentLayout
        ? initialSongSessionRef.current?.selectedPresetSlot : undefined;
      const nextSlot = resumeSlot != null && Number.isInteger(resumeSlot) && resumeSlot >= 1 && resumeSlot <= 5
        && (!nextDeletedSlots.has(resumeSlot) || resumeEmptySlotRef.current)
        && canActivateLooperPreset(nextPresets[resumeSlot - 1]) ? resumeSlot : defaultSlot;
      requestPresetActivation(nextSlot, nextPresets[nextSlot - 1]);
      finishSongLoad(defaultSlot);
      if (!isResuming) onSongLoadApplied?.(songLoad.token);
      // Navigation utilities cannot safely be automatic defaults: loading the
      // adjacent song would immediately recurse into another navigation.
      if (!isResuming && !songLoad.adoptCurrentLayout && defaultUtilityAction && !isSongNavigationUtility(defaultUtilityAction)) {
        onUtilityAction?.(defaultUtilityAction);
      }
      completeAppProgress(progressToken, {
        label: songLoad.progressLabel ? 'Setlist Ready' : 'Song Ready',
        detail: songLoad.songName,
        minVisibleMs: 450,
      });
    })().catch((error) => {
      if (progressToken !== null) {
        failAppProgress(progressToken, {
          label: songLoad.progressLabel ? 'Setlist Load Failed' : 'Song Load Failed',
          detail: error instanceof Error ? error.message : 'Please try again.',
        });
      }
      console.warn('Jam song load failed', error);
    });
  }, [availablePresets, canActivateLooperPreset, deletedSlots.size, getApiClient, incomingBlankSongRequest, incomingSongLoad, isHydrated, isRestoringSong, onSongLoadApplied, onUtilityAction, requestPresetActivation, resetArmedSlotAction]);

  useEffect(() => {
    if (!activeSongId) {
      return;
    }
    if (!hasHydratedRef.current || isRestoringSong) {
      return;
    }

    const resolvedDefaultSlot = resolveDefaultSlot(deletedSlots, activeSongDefaultPresetSlot);
    updateActiveSong({
      presets: presets.map((preset) => ({
        id: preset.id,
        name: preset.name,
        description: preset.description,
        color: preset.color,
        path: preset.path,
        footswitchMode: normaliseJamFootswitchMode(preset.footswitchMode),
          utilityAction: preset.utilityAction,
      })),
      deletedSlots: new Set(deletedSlots),
      presetCount: Math.max(0, 5 - deletedSlots.size),
      defaultPresetSlot: resolvedDefaultSlot,
    });
  }, [activeSongDefaultPresetSlot, activeSongId, deletedSlots, isRestoringSong, presets, updateActiveSong]);

  // Render the UI tree for the current state and props.
  const presetPickerTabs = (
<div role="group" aria-label="Preset type" className="grid grid-cols-3 gap-2 rounded-[1.25rem] border border-white/10 bg-black/40 p-1.5">
            {([
              { value: 'presets', label: 'Presets' },
              { value: 'snapshots', label: 'Snapshots' },
              { value: 'utilities', label: 'Utilities' },
            ] as const).map(({ value, label }) => (
              <button
                key={value}
                type="button"
                aria-pressed={presetPickerTab === value}
                onClick={() => {
                  if (presetPickerTab === value) return;
                  setPresetPickerTab(value);
                  setPresetSearchQuery('');
                }}
                className="app-dialog-control app-dialog-control--nav touch-manipulation border-white/10 bg-white/5 text-white/80 hover:bg-white/10 aria-pressed:border-[#F15025] aria-pressed:bg-[#F15025]/25 aria-pressed:text-white focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
              >
                {label}
              </button>
            ))}
          </div>
  );

  return (
    <div data-jam-help="page" className="h-full flex flex-col gap-2.5 overflow-hidden p-3">
      {showTempoDialog && activeSongId ? <SongTempoDialog bpm={activeSongTempo}
        clickEnabled={songTempo.clickEnabled} error={songTempo.error} masterRouting={masterRouting} onSave={saveTempoAndMasterRouting}
        onClose={() => setShowTempoDialog(false)} /> : null}
      {showEmptySongSaveDialog ? (
        <div
          className="fixed inset-0 z-[400] flex items-center justify-center bg-black/70 p-3"
          data-osk-overlay="true"
          data-osk-persistent="true"
          onClick={() => setShowEmptySongSaveDialog(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add Presets Before Saving"
            data-osk-modal="true"
            data-osk-persistent="true"
            data-osk-keep-controls="true"
            className="w-full max-w-md rounded-2xl border border-white/20 bg-[#171717] p-5 text-white shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 className="text-2xl font-bold">Add a Preset First</h2>
            <p className="mt-2 text-lg text-white/70">Add at least one preset to the song before saving it.</p>
            <button
              type="button"
              className="mt-5 h-14 w-full rounded-xl bg-orange-500/25 text-lg font-bold text-orange-100"
              onClick={() => setShowEmptySongSaveDialog(false)}
            >
              Okay
            </button>
          </div>
        </div>
      ) : null}
      {presetActivationError ? (
        <div role="alert" className="shrink-0 rounded-xl border border-orange-400/40 bg-orange-950/80 px-4 py-3 text-base text-orange-100">
          {presetActivationError}
        </div>
      ) : null}
      <PresetSlotBoard
        slots={jamSlotItems}
        holdAction={recorderControlsActive && recorderTracksOpen && recorderFootswitchLabels?.[0] === 'Back' && onRecorderTrackPageToggle
          ? { slotId: 1, durationMs: Math.max(500, footswitchConfig.holdDurationSeconds * 1000), run: onRecorderTrackPageToggle } : undefined}
        deletedSlots={stompboxMode ? new Set() : deletedSlots}
        activeSlotId={performanceControls || stompboxMode ? null : selectedPreset}
        onSelectSlot={
          stompboxMode
            ? toggleStompboxLoop
            : performanceControls
            ? onShiftMenuAction
            : copyMode && !footswitchConfig.inverted
              ? handleCopyTargetSlotClick
              : handlePresetClick
        }
        onAddSlot={stompboxMode || performanceControls || footswitchConfig.inverted || copyMode ? undefined : handleAddPresetClick}
        onMoveSlot={
          stompboxMode
            ? stompboxBusy ? undefined : handleMoveStompboxSlot
            : performanceControls || footswitchConfig.inverted
              ? undefined
              : handleMovePresetSlot
        }
        renderDeletedSlotsAsFilled={Boolean(stompboxMode) || performanceControls || footswitchConfig.inverted}
        inactiveSlotAppearance={stompboxMode || !footswitchConfig.inverted ? 'outline' : 'filled'}
        isCopyMode={Boolean(copyMode) && !stompboxMode}
        copySourceSlotId={copyMode?.sourceSlotId}
        copyTargetSlotIds={copyMode?.targetSlotIds}
        renderDeleteAction={stompboxMode || performanceControls || footswitchConfig.inverted ? undefined : (slot) => {
          if (copyMode) {
            return copyMode.targetSlotIds.has(slot.id) ? (
              <button
                type="button"
                onClick={() => handleCopyTargetSlotClick(slot.id)}
                className="flex h-full w-full items-center justify-center rounded-tr-xl bg-black/40 transition-all hover:bg-black/60"
                title={`Remove Slot ${slot.id} From Copy`}
                aria-label={`Remove Slot ${slot.id} From Copy`}
              >
                <X className="h-[2.1rem] w-[2.1rem]" aria-hidden="true" />
              </button>
            ) : null;
          }
          const isDeleteArmed = isSlotActionArmed('delete', slot.id);
          return (
            <button
              type="button"
              data-jam-confirm-action="true"
              onClick={() => handleDeleteSlotActionTap(slot.id)}
              className="flex h-full w-full items-center justify-center rounded-tr-xl transition-all hover:brightness-110"
              style={{ backgroundColor: 'rgba(0, 0, 0, 0.4)' }}
              title={isDeleteArmed ? `Confirm Delete Preset ${slot.id}` : `Delete Preset ${slot.id}`}
              aria-label={isDeleteArmed ? `Confirm Delete Preset ${slot.id}` : `Delete Preset ${slot.id}`}
            >
              {isDeleteArmed ? (
                <Check className="h-[2.1rem] w-[2.1rem]" />
              ) : (
                <X className="h-[2.1rem] w-[2.1rem]" />
              )}
            </button>
          );
        }}
        renderSlotModeAction={stompboxMode || performanceControls || footswitchConfig.inverted || copyMode ? undefined : (slot) => {
          const preset = presets[slot.id - 1];
          if (preset.utilityAction) return null;
          const mode = normaliseJamFootswitchMode(preset.footswitchMode);
          const ModeIcon = mode === 'press' ? ArrowDownToLine : mode === 'release' ? ArrowUpFromLine : ArrowDownUp;
          const label = `Preset ${slot.id} Footswitch Options: ${mode[0].toUpperCase()}${mode.slice(1)}`;
          const isOpen = footswitchMenuPreset?.id === slot.id;
          return (
            <button type="button" title={label} aria-label={label}
              ref={(element) => { footswitchMenuTriggerRefs.current[slot.id] = element; }}
              aria-haspopup="dialog" aria-expanded={isOpen} aria-controls={isOpen ? 'jam-footswitch-menu' : undefined}
              className="flex h-full w-full items-center justify-center rounded-tl-xl bg-black/40 transition-all hover:bg-black/60"
              style={isOpen ? { color: FLAME_THEME_COLOR, boxShadow: `inset 0 0 0 2px ${FLAME_THEME_COLOR}` } : undefined}
              onClick={() => {
                setFootswitchMenuSlot(isOpen ? null : slot.id);
              }}>
              <ModeIcon aria-hidden="true" className="h-[2.1rem] w-[2.1rem]" />
            </button>
          );
        }}
        renderSlotAction={stompboxMode || performanceControls || footswitchConfig.inverted ? undefined : (slot) => {
          const sourcePreset = presets[slot.id - 1];
          const midiUtility = isMidiJamUtilityAction(sourcePreset.utilityAction)
            ? sourcePreset.utilityAction
            : null;
          const isCopySource = copyMode?.sourceSlotId === slot.id;
          const isCopyTarget = Boolean(copyMode?.targetSlotIds.has(slot.id));
          if (copyMode && !isCopySource && !isCopyTarget) {
            return null;
          }
          if (midiUtility && !copyMode) {
            return (
              <button
                type="button"
                onClick={() => handleEditMidiUtility(midiUtility, slot.id)}
                className="flex h-full w-full items-center justify-center rounded-br-xl bg-black/40 transition-all hover:bg-black/60"
                title={`Edit MIDI Utility ${midiUtility.name}`}
                aria-label={`Edit MIDI Utility ${midiUtility.name}`}
              >
                <Edit2 className="h-[2.1rem] w-[2.1rem]" aria-hidden="true" />
              </button>
            );
          }
          return (
            <button
              type="button"
              data-jam-confirm-action="true"
              onClick={() => isCopyTarget && copySourcePreset && copyMode
                ? handleCopyToSelectedSlots(copySourcePreset, copyMode.targetSlotIds)
                : handleCopyActionTap(sourcePreset, slot.id)}
              className="flex h-full w-full items-center justify-center rounded-br-xl bg-black/40 transition-all hover:bg-black/60"
              title={
                copyMode
                  ? `Copy Preset ${copyMode.sourceSlotId} to ${copyMode.targetSlotIds.size} Selected Slot${copyMode.targetSlotIds.size === 1 ? '' : 's'}`
                  : 'Choose Slots to Receive This Preset'
              }
              aria-label={copyMode
                ? `Copy Preset ${copyMode.sourceSlotId} to ${copyMode.targetSlotIds.size} Selected Slot${copyMode.targetSlotIds.size === 1 ? '' : 's'}`
                : `Choose slots to receive preset ${slot.id}`}
            >
              {copyMode ? (
                <Check className="h-[2.1rem] w-[2.1rem]" />
              ) : (
                <Copy className="h-[2.1rem] w-[2.1rem]" />
              )}
            </button>
          );
        }}
        renderActivePanel={(slot) => {
          if (footswitchMenuPreset) {
            return <JamFootswitchMenu key={footswitchMenuPreset.id}
              slotId={footswitchMenuPreset.id} presetName={footswitchMenuPreset.name} presetColor={footswitchMenuPreset.color}
              mode={normaliseJamFootswitchMode(footswitchMenuPreset.footswitchMode)}
              holdAssignment={footswitchConfig.switches[footswitchMenuPreset.id - 1]?.holdAssignment ?? 'No Action'}
              holdDurationSeconds={footswitchConfig.holdDurationSeconds}
              onModeChange={(mode) => setPresets((current) => current.map((entry) => entry.id === footswitchMenuPreset.id
                ? { ...entry, footswitchMode: mode } : entry))}
              onClose={closeFootswitchMenu}
            />;
          }
          const standalonePresetSource = standaloneActivePreset?.source;
          const isStandalonePresetActive = Boolean(standaloneActivePreset);
          const currentPreset = standaloneActivePreset ?? (slot ? presets[slot.id - 1] : null);
          if (samplePadsOpen && !showInlineRecorder) return <div className="relative h-full"><SamplePadControls pads={pads} onChooseKit={kit => changePadSettings({ kit })} onVolume={volume => changePadSettings({ volume })} /></div>;
          if (!currentPreset && !samplePadsOpen && !stompboxMode && !showInlineTuner && !showInlineRecorder) {
            return (
              <SwipeNavigationSurface
                className="h-full"
                onSwipeLeft={onMainPanelSwipeLeft}
                onSwipeRight={onMainPanelSwipeRight}
              >
                <div className="bg-black/40 backdrop-blur-xl rounded-2xl border border-white/10 h-full relative overflow-hidden">
                  <TopEdgeLevelGlow reading={liveMeter} />
                  {stompboxToggle}

                  <div className="absolute top-0 left-0 z-10">
                    <button
                      type="button"
                      onPointerDown={(event) => {
                        animatePressSpin(event.currentTarget.querySelector('svg'), 'y');
                      }}
                      onClick={handleSongSaveClick}
                      disabled={isSongSaving}
                      className="flex h-20 w-48 items-center justify-center gap-3 rounded-br-2xl border-b border-r border-white/15 bg-white/5 px-5 text-white transition-all hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                      aria-label={activeSongId ? 'Save Song' : 'Save as Song'}
                      title={activeSongId ? (isSongDirty ? 'Save Song Changes' : 'Save Song') : 'Save as Song'}
                    >
                      <Save
                        className="h-7 w-7 shrink-0"
                        style={{
                          color: !activeSongId || isSongDirty ? FLAME_THEME_COLOR : 'rgba(255, 255, 255, 0.68)',
                          transformOrigin: 'center',
                        }}
                      />
                      <span className="whitespace-nowrap text-lg font-semibold">{activeSongId ? 'Save Song' : 'Save as Song'}</span>
                    </button>
                  </div>

                  <div className="h-full flex flex-col items-center justify-center text-center px-8 gap-3">
                    <div className="text-[clamp(3rem,5vw,4.25rem)] leading-tight text-white/55">
                      Select or Add a Preset
                    </div>
                    <div className="text-lg text-white/35">
                      Jam mode is ready for song editing and setlist flow.
                    </div>
                  </div>
                </div>
              </SwipeNavigationSurface>
            );
          }

          const songName = activeChainSong?.name?.trim() || activeSongName.trim();
          const showingPresetLabel = isStandalonePresetActive || showPresetLabelInPanel || !songName;
          const panelTitle = stompboxMode ? 'Stompbox Mode' : showingPresetLabel
            ? currentPreset?.name ?? 'Preset'
            : songName;
          const isCurrentPresetSongDefault =
            currentPreset !== null &&
            activeSongDefaultPresetSlot !== null &&
            activeSongDefaultPresetSlot === currentPreset.id;

          return (
            <SwipeNavigationSurface
              className="h-full"
              onSwipeLeft={onMainPanelSwipeLeft}
              onSwipeRight={onMainPanelSwipeRight}
            >
              <div className="bg-black/40 backdrop-blur-xl rounded-2xl border border-white/10 h-full relative overflow-hidden">
                {samplePadsOpen && <SamplePadControls pads={pads} onChooseKit={kit => changePadSettings({ kit })} onVolume={volume => changePadSettings({ volume })} />}
                <TopEdgeLevelGlow reading={liveMeter} />
                {stompboxToggle}

                {!showInlineRecorder && !stompboxMode ? <div className="absolute top-0 left-0 z-10">
                  <button
                    type="button"
                    onPointerDown={(event) => {
                      animatePressSpin(event.currentTarget.querySelector('svg'), 'y');
                    }}
                    onClick={handleSongSaveClick}
                    disabled={isSongSaving}
                    className="flex h-20 w-48 items-center justify-center gap-3 rounded-br-2xl border-b border-r border-white/15 bg-white/5 px-5 text-white transition-all hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label={activeSongId ? 'Save Song' : 'Save as Song'}
                    title={activeSongId ? (isSongDirty ? 'Save Song Changes' : 'Save Song') : 'Save as Song'}
                  >
                    <Save
                      className="h-7 w-7 shrink-0"
                      style={{
                        color: !activeSongId || isSongDirty ? FLAME_THEME_COLOR : 'rgba(255, 255, 255, 0.68)',
                        transformOrigin: 'center',
                      }}
                    />
                    <span className="whitespace-nowrap text-lg font-semibold">{activeSongId ? 'Save Song' : 'Save as Song'}</span>
                  </button>
                </div> : null}

                {currentPreset && !showInlineRecorder && !stompboxMode ? (
                  <div className="absolute top-0 right-0 z-10">
                    <button
                      type="button"
                      onClick={() =>
                        onEditPreset?.({
                          presetPath: currentPreset.path,
                          slotId: isStandalonePresetActive ? undefined : currentPreset.id,
                        })
                      }
                      aria-label="Edit Preset"
                      className="flex h-20 w-48 items-center justify-center gap-3 rounded-bl-2xl border-b border-l border-white/15 bg-white/5 px-5 text-white transition-all hover:bg-white/10"
                      title="Edit Preset"
                    >
                      <Edit2
                        className="h-7 w-7 shrink-0"
                        style={{ color: FLAME_THEME_COLOR }}
                        aria-hidden="true"
                      />
                      <span className="whitespace-nowrap text-lg font-semibold">Edit Preset</span>
                    </button>
                  </div>
                ) : null}

                {showInlineRecorder ? (
                  <JamInlineRecorderWidget
                    switchesActive={recorderControlsActive}
                    tracksOpen={recorderTracksOpen}
                    trackPage={recorderTrackPage}
                    songName={activeSongName}
                    waveformGains={activePreset ? recorderWaveformGainsFromMixerState(activePreset.mixerState) : undefined}
                    onPlaybackChange={onRecorderPlaybackChange}
                    songTempo={activeSongTempo}
                    songTempoSource={activeSongTempoSource}
                    songTimeSignatureNumerator={activeSongTimeSignatureNumerator}
                    songTimeSignatureDenominator={activeSongTimeSignatureDenominator}
                    songCountInBars={activeSongCountInBars}
                    onSongTempoChange={(tempo, source) => {
                      setActiveSongTempo(tempo);
                      setActiveSongTempoSource(source);
                      updateActiveSong({ tempo, tempoSource: source });
                    }}
                    onSongTimingChange={(numerator, denominator, countInBars) => {
                      setActiveSongTimeSignatureNumerator(numerator);
                      setActiveSongTimeSignatureDenominator(denominator);
                      setActiveSongCountInBars(countInBars);
                      updateActiveSong({
                        timeSignatureNumerator: numerator,
                        timeSignatureDenominator: denominator,
                        countInBars,
                      });
                    }}
                  />
                ) : showInlineTuner ? (
                  <JamInlineTunerWidget anchorBetweenPresetChips={Boolean(currentPreset)} model={tunerModel} />
                ) : stompboxMode ? (
                  <div className="grid h-full grid-rows-[auto_minmax(0,1fr)_3rem] lg:grid-rows-[auto_minmax(0,1fr)_4rem]">
                    <div className="flex items-start justify-between">
                      <button type="button" disabled={stompboxBusy}
                        className="z-10 flex h-20 w-48 items-center justify-center gap-3 rounded-br-2xl border-b border-r border-white/15 bg-white/5 px-2 text-lg font-semibold whitespace-nowrap text-white hover:bg-white/10 disabled:opacity-40"
                        onClick={() => {
                          setStompboxSaveError('');
                          setPresetDraft({ mode: stompboxMode, name: DEFAULT_PRESET_NAME, tag: '', color: colorPalettes.preset[0] });
                        }}>
                        <Save className="h-7 w-7" color={FLAME_THEME_COLOR} />Save as Preset
                      </button>
                      <div
                        role="group"
                        aria-label="Stompbox input"
                        className="z-10 flex h-20 w-48 items-center justify-center gap-1 rounded-bl-2xl border-b border-l border-white/15 bg-white/5 px-2 py-1"
                      >
                        <span className="text-sm font-semibold tracking-wide text-white/80">INPUT</span>
                        {([1, 2] as const).map((input) => (
                          <button
                            key={input}
                            type="button"
                            aria-label={`Input ${input}`}
                            aria-pressed={stompboxMode.input === input}
                            disabled={stompboxBusy}
                            onClick={() => selectStompboxInput(input)}
                            className="h-10 min-h-[48px] w-12 min-w-[52px] rounded-xl border border-white/15 bg-white/5 text-2xl font-bold text-white/80 transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-wait disabled:opacity-60 aria-pressed:text-black lg:h-12"
                            style={stompboxMode.input === input ? colorSurfaceStyle(FLAME_THEME_COLOR) : undefined}
                          >
                            {input}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex flex-col items-center justify-center gap-1 px-4 text-center lg:gap-2">
                      <div className="text-[clamp(1.5rem,4.5vw,6rem)] font-bold leading-none">Stompbox Mode</div>
                      <div className="text-[clamp(0.75rem,1.8vw,1.125rem)] leading-tight text-white/65">Tap to bypass or enable. Drag pedals to reorder Bus A.</div>
                    </div>
                  </div>
                ) : currentPreset ? (
                  <div className="h-full w-full flex flex-col items-center justify-center text-center px-8 gap-2">
                    <AutoFitText
                      text={panelTitle}
                      className="text-[clamp(4.25rem,7vw,8rem)] leading-tight"
                      containerClassName="max-w-[calc(100%-10rem)]"
                      data-testid="jam-panel-title"
                    />
                    {activeSongId && !isStandalonePresetActive ? (
                      <button
                        type="button"
                        onClick={openSongSettingsDialog}
                        className="flex items-center justify-center gap-2 rounded-md px-2 py-1 text-xl text-gray-400 transition-colors hover:text-white"
                        aria-label="Edit Song Name"
                        title="Edit Song Name"
                      >
                        <Edit2
                          className="h-5 w-5 shrink-0"
                          style={{ color: FLAME_THEME_COLOR }}
                          aria-hidden="true"
                        />
                        Edit Song Name
                      </button>
                    ) : null}
                  </div>
                ) : null}

                {currentPreset && !showInlineRecorder && !stompboxMode ? (
                  <div className="absolute bottom-0 left-0 z-10">
                    <button
                      type="button"
                      onClick={isStandalonePresetActive ? undefined : setCurrentSlotAsSongDefault}
                      className={`relative h-20 w-20 rounded-tr-2xl text-white font-bold text-3xl flex items-center justify-center transition-all ${isCurrentPresetSongDefault ? 'ring-2 ring-emerald-300/75 ring-offset-0' : 'hover:brightness-110'}`}
                      style={presetSurfaceStyle(currentPreset.color)}
                      title={isStandalonePresetActive
                        ? (standalonePresetSource === 'midi'
                          ? 'Preset Loaded from MIDI'
                          : 'Preset Loaded from the Preset Library')
                        : isCurrentPresetSongDefault
                          ? 'Default Song Preset'
                          : 'Set This Preset as the Song Default'}
                      disabled={isStandalonePresetActive || !activeSongId}
                    >
                      {isStandalonePresetActive ? (
                        <MidiConnectorIcon className="h-8 w-8" />
                      ) : currentPreset.id}
                      {!isStandalonePresetActive && isCurrentPresetSongDefault ? (
                        <span className="absolute right-1.5 top-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/90">
                          <Check className="h-3.5 w-3.5 text-black" />
                        </span>
                      ) : null}
                    </button>
                  </div>
                ) : null}

                {stompboxMode && onStompboxPedalboardOpen ? (
                  <div className="absolute bottom-0 left-0 z-20">
                    <button
                      type="button"
                      onClick={onStompboxPedalboardOpen}
                      disabled={stompboxBusy}
                      className="flex h-12 items-center justify-center gap-2 rounded-tr-2xl border-r border-t border-white/15 bg-white/5 px-4 text-white transition-all hover:bg-white/10 disabled:cursor-wait disabled:opacity-50 lg:h-16 lg:gap-3 lg:px-5"
                      aria-label="Edit Pedalboard Configuration"
                      title="Edit Pedalboard Configuration"
                    >
                      <Edit2 className="h-5 w-5 shrink-0 lg:h-7 lg:w-7" style={{ color: FLAME_THEME_COLOR }} aria-hidden="true" />
                      <span className="whitespace-nowrap text-base font-semibold lg:text-lg">Edit Pedalboard</span>
                    </button>
                  </div>
                ) : null}

                {previousSong && !stompboxMode ? (
                  <div className="absolute left-0 top-1/2 -translate-y-1/2 z-10">
                    <button
                      type="button"
                      onClick={() => onNavigateSongChain?.('previous')}
                      className="h-16 w-16 rounded-r-2xl border border-white/15 border-l-0 bg-white/8 text-white transition-all hover:bg-white/15 flex items-center justify-center"
                      title={`Previous Song: ${previousSong.name}`}
                    >
                      <ArrowLeft className="h-6 w-6" />
                    </button>
                  </div>
                ) : null}

                {nextSong && !stompboxMode ? (
                  <div className="absolute right-0 top-1/2 -translate-y-1/2 z-10">
                    <button
                      type="button"
                      onClick={() => onNavigateSongChain?.('next')}
                      className="h-16 w-16 rounded-l-2xl border border-white/15 border-r-0 bg-white/8 text-white transition-all hover:bg-white/15 flex items-center justify-center"
                      title={`Next Song: ${nextSong.name}`}
                    >
                      <ArrowRight className="h-6 w-6" />
                    </button>
                  </div>
                ) : null}

                {nextSong && !showInlineTuner && !stompboxMode ? (
                  <div className={`absolute left-1/2 z-10 w-[58%] -translate-x-1/2 text-center ${showInlineTuner ? 'bottom-24' : 'bottom-5'}`}>
                    <div className="text-[clamp(1.15rem,2.2vw,1.7rem)] font-semibold leading-tight text-white/90 break-words">
                      {nextSong.name}
                    </div>
                  </div>
                ) : null}
              </div>
            </SwipeNavigationSurface>
          );
        }}
      />

      {standaloneActivePreset && standaloneTargetSlot !== null ? (
        <StandalonePresetSlotDialog
          presetName={standaloneActivePreset.name}
          slotId={standaloneTargetSlot}
          slotName={deletedSlots.has(standaloneTargetSlot) ? null : presets[standaloneTargetSlot - 1]?.name ?? null}
          onClose={() => setStandaloneTargetSlot(null)}
          onSwitch={() => {
            const slotId = standaloneTargetSlot;
            setStandaloneTargetSlot(null);
            if (deletedSlots.has(slotId)) {
              openPresetPickerForSlot(slotId);
            } else {
              activatePreparedSlotFromRuntimeEvent(slotId);
            }
          }}
          onCopy={() => assignActivePresetToSlot(standaloneTargetSlot)}
        />
      ) : null}

      {isAddingPreset && presetPickerTab === 'snapshots' &&
        <BankManager tabs={presetPickerTabs} onClose={() => {
          presetPickerSelectionTokenRef.current += 1;
          setIsAddingPreset(false); setSlotToFill(null);
        }} onSelect={snapshot => {
          const preset = normaliseApiPreset({ ...snapshot, metadata: { recorder_enabled: true } }, 0);
          if (preset) void handleSelectPreset(preset);
        }} />}
      <LibrarySelectionDialog
        open={isAddingPreset && presetPickerTab !== 'snapshots'}
        title="Add a Preset"
        tabs={presetPickerTabs}
        prominentTitle
        equalHeaderActions
        showSearch
        accentColor={FLAME_THEME_COLOR}
        jamTheme
        items={presetPickerTab === 'utilities' ? utilityPresets : filteredPresets}
        searchValue={presetSearchQuery}
        onSearchChange={setPresetSearchQuery}
        searchPlaceholder={presetPickerTab === 'utilities' ? 'Search utilities...' : 'Search presets...'}
        searchSuggestions={presetPickerTab === 'presets' ? availablePresetTags : []}
        onClose={() => {
          presetPickerSelectionTokenRef.current += 1;
          setIsAddingPreset(false);
          setPresetSearchQuery('');
          setSlotToFill(null);
        }}
        onSelect={handleSelectPreset}
        isItemDisabled={(preset) => restrictLooperPresets && !preset.utilityAction && !preset.looperEnabled}
        getItemKey={(preset) => `${preset.path ?? preset.id}-${preset.id}`}
        renderCard={(preset) => preset.utilityAction ? (
          <div
            className="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,2fr)_minmax(0,1fr)] overflow-hidden rounded-3xl border border-white/10 bg-black/40 backdrop-blur-xl transition-all hover:border-[#F15025]/55 hover:bg-white/[0.035]"
            style={{ color: presetDisplayColor(preset.color) }}
          >
            <div className="relative min-h-0 p-6 text-left flex items-center">
              <div className="min-w-0 pr-12">
                <h3 className="line-clamp-2 text-[1.75rem] font-semibold leading-tight text-white/90">
                  {preset.name}
                </h3>
              </div>
              <div className="absolute right-6 top-1/2 flex -translate-y-1/2 [&>svg]:h-9 [&>svg]:w-9">
                {utilityPresentation(preset.utilityAction).icon}
              </div>
            </div>
            <div className="min-h-0 border-t border-b border-white/15 px-4 text-[1.35rem] font-semibold text-white/70">
              <div className="flex h-full min-w-0 items-center">
                <div className="truncate">{preset.description}</div>
              </div>
            </div>
          </div>
        ) : <PresetLibraryCard preset={preset} />}
        renderItemActions={(preset) => isMidiJamUtilityAction(preset.utilityAction) ? (
          <div className="absolute inset-x-0 top-0 z-10 grid h-14 grid-cols-2 overflow-hidden rounded-t-3xl border-b border-white/10">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                handleEditMidiUtility(preset.utilityAction);
              }}
              className="flex items-center justify-center gap-2 rounded-tl-3xl border-r border-white/10 bg-black/55 text-xl font-bold text-white/85 transition-colors hover:bg-white/15"
              aria-label={`Edit MIDI Utility ${preset.utilityAction.name}`}
            >
              <Edit2 className="h-4 w-4" aria-hidden="true" />
              Edit
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                handleDeleteMidiUtility(preset.utilityAction.id);
              }}
              className="flex items-center justify-center gap-2 rounded-tr-3xl bg-black/55 text-xl font-bold text-red-200 transition-colors hover:bg-red-500/25 hover:text-red-100"
              aria-label={`Delete MIDI utility ${preset.utilityAction.name}`}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Delete
            </button>
          </div>
        ) : null}
        emptyTitle={presetPickerTab === 'utilities' ? 'No Utilities Found' : 'No Presets Found'}
        emptySubtitle={presetPickerTab === 'utilities'
          ? 'Try a different utility name.'
          : 'Try a different preset name or tag.'}
        emptyIcon={<Music className="w-16 h-16 text-gray-600 mb-4" />}
        controls={presetPickerTab === 'presets' ? (
          <div>
            <LibrarySortChips
              value={presetSortBy}
              options={PRESET_LIBRARY_SORT_OPTIONS}
              onChange={(nextSortBy) => {
                setPresetSortBy(nextSortBy);
                setPresetSortDirection(defaultPresetLibrarySortDirection(nextSortBy));
              }}
              directionLabel={presetLibrarySortDirectionLabel(presetSortBy, presetSortDirection)}
              onToggleDirection={() => setPresetSortDirection((current) => (
                current === 'asc' ? 'desc' : 'asc'
              ))}
            />
          </div>
        ) : undefined}
        headerActions={(
          <button
            onClick={presetPickerTab === 'presets' ? handleCreateFromScratch : handleCreateMidiUtility}
            className="app-dialog-control app-dialog-control--nav app-dialog-control--primary flex items-center justify-center gap-2"
          >
            {presetPickerTab === 'presets'
              ? <Edit2 className="w-5 h-5" style={{ color: FLAME_THEME_COLOR }} />
              : <MidiConnectorIcon className="h-5 w-5" style={{ color: FLAME_THEME_COLOR }} />}
            {presetPickerTab === 'presets' ? 'Create New Preset' : 'Create MIDI Utility'}
          </button>
        )}
      />

      {midiUtilityDraft ? (
        <MidiUtilityEditor
          name={midiUtilityDraft.name}
          messages={midiUtilityDraft.messages}
          onNameChange={(name) => setMidiUtilityDraft((current) => current ? { ...current, name } : current)}
          onMessagesChange={(messages) => setMidiUtilityDraft((current) => current ? { ...current, messages } : current)}
          onBack={() => setMidiUtilityDraft(null)}
          onSave={handleSaveMidiUtility}
        />
      ) : null}

      <LibrarySelectionDialog
        open={showSongCopyPicker}
        title="Copy Song Layout"
        subtitle={activeSongName ? `Copy into ${activeSongName}` : 'Copy layout from another song'}
        items={filteredSongCopyCandidates}
        searchValue={songCopyQuery}
        onSearchChange={setSongCopyQuery}
        searchPlaceholder="Search songs by name, artist, or tag..."
        searchSuggestions={availableSongTags}
        onClose={() => {
          setShowSongCopyPicker(false);
          setSongCopyQuery('');
          setSongCopySortBy('createdAt');
          setSongCopySortDirection(defaultSongLibrarySortDirection('createdAt'));
        }}
        onSelect={handleCopyLayoutFromSong}
        getItemKey={(song) => song.id}
        renderCard={(song) => (
          <div className="bg-black/40 backdrop-blur-xl rounded-2xl border border-white/10 hover:border-[#ff9500]/50 transition-all group text-left p-6 h-full">
            <div className="flex items-start justify-between mb-3 gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="text-xl font-bold mb-1 group-hover:text-[#ff9500] transition-colors break-words">{song.name}</h3>
                <p className="text-mm text-gray-400">{song.artist || 'Unknown artist'}</p>
              </div>
              <div className="w-12 h-12 rounded-2xl border border-[#ff9500]/25 bg-[#ff9500]/20 flex items-center justify-center shrink-0 group-hover:bg-[#ff9500]/30 transition-all">
                <Copy className="w-5 h-5 text-[#ff9500]" />
              </div>
            </div>
            <div className="flex items-center gap-2 text-m text-gray-500">
              <div className="px-2 py-1 rounded bg-white/5 border border-white/10">
                {song.presetCount} presets
              </div>
              {song.tag ? (
                <div className="px-2 py-1 rounded bg-white/5 border border-white/10 truncate max-w-[12rem]">
                  {song.tag}
                </div>
              ) : null}
            </div>
          </div>
        )}
        emptyTitle="No Songs Found"
        emptySubtitle="Try a different search term."
        emptyIcon={<Search className="w-16 h-16 text-gray-600 mb-4" />}
        controls={(
          <LibrarySortChips
            value={songCopySortBy}
            options={SONG_LIBRARY_SORT_OPTIONS}
            onChange={(nextSortBy) => {
              setSongCopySortBy(nextSortBy);
              setSongCopySortDirection(defaultSongLibrarySortDirection(nextSortBy));
            }}
            directionLabel={songLibrarySortDirectionLabel(songCopySortBy, songCopySortDirection)}
            onToggleDirection={() => setSongCopySortDirection((current) => (
              current === 'asc' ? 'desc' : 'asc'
            ))}
          />
        )}
      />

      {presetDraft && <PaletteSettingsDialog open itemLabel="Preset" nameMaxLength={18}
        name={presetDraft.name} color={presetDraft.color} tag={presetDraft.tag} colors={colorPalettes.preset}
        busy={savingStompboxPreset} error={stompboxSaveError}
        onClose={() => { if (!savingStompboxPreset) setPresetDraft(null); }}
        onDone={saveStompboxPreset}
        onNameChange={name => setPresetDraft({ ...presetDraft, name })}
        onColorChange={color => setPresetDraft({ ...presetDraft, color })}
        onTagChange={tag => setPresetDraft({ ...presetDraft, tag })}
      />}
      <PaletteSettingsDialog
        open={showSongSettings || showSetlistSettings}
        itemLabel={showSetlistSettings ? 'Setlist' : 'Song'}
        name={showSetlistSettings ? setlistSettingsDraft.name : songSettingsDraft.name}
        tag={showSetlistSettings ? setlistSettingsDraft.tag : songSettingsDraft.tag}
        color={showSetlistSettings ? setlistSettingsDraft.color : songSettingsDraft.color}
        colors={showSetlistSettings ? colorPalettes.setlist : colorPalettes.song}
        onClose={() => {
          setShowSongSettings(false);
          setShowSetlistSettings(false);
          setIsCreatingSong(false);
        }}
        onDone={showSetlistSettings
          ? applySetlistSettings
          : isCreatingSong
            ? () => {
              void createSongFromSettings();
            }
            : applySongSettings}
        onNameChange={(name) => {
          if (showSetlistSettings) {
            setSetlistSettingsDraft((current) => ({ ...current, name }));
          } else {
            setSongSettingsDraft((current) => ({ ...current, name }));
          }
        }}
        onTagChange={(tag) => {
          if (showSetlistSettings) {
            setSetlistSettingsDraft((current) => ({ ...current, tag }));
          } else {
            setSongSettingsDraft((current) => ({ ...current, tag }));
          }
        }}
        onColorChange={(color) => {
          if (showSetlistSettings) {
            setSetlistSettingsDraft((current) => ({ ...current, color }));
          } else {
            setSongSettingsDraft((current) => ({ ...current, color }));
          }
        }}
      />
    </div>
  );
}
