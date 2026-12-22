import { namCompatibility, useAmpAssetCatalog, usesNamProfile } from '../../lib/namCompatibility';
import type { EffectsLoopBypassMemory } from '../../lib/useEffectsLoopBypass';
import type { PreparedPresetReference } from '../../lib/preparedSceneRuntime';
import { recorderEnabledFromPreset, recorderPresetWarnings, RECORDER_ROUTING_GUIDANCE, LOOPER_VIRTUAL_POSITIONS, LOOPER_INPUT_ROUTING, LOOPER_OUTPUT_ROUTING } from '../../lib/recorderPresetReadiness';
import type { NamMode, BankDraftRequest, BankEditorInfo, BankMetadata, BankSlotBypass } from '../../lib/houstonApi';
import { Library } from 'lucide-react';
import { bypassNotice, stageBypassed, DEFAULT_JAM_MASTER_ROUTING, loadJamMasterRouting, withJamMasterRouting } from '../../lib/jamMasterRouting';
import { trackEditorAudioWrites } from '../../lib/editorAudioWrites';
import { virtualStackSyncSignature } from '../../lib/virtualStackSyncSignature';
import { emptyMidiMessage, normaliseMidiMessages, compactMidiMessages, midiMessagesFromPreset } from '../../lib/midiMessages';
/**
 * Overview: This file defines part of the components/views/PresetEditor.tsx module used by the app UI/runtime.
 */
import { useState, useRef, useCallback, useEffect, useLayoutEffect, useMemo, useImperativeHandle, type CSSProperties, type Ref } from 'react';
import { ArrowLeft, Pencil, Power, Settings, SlidersHorizontal, Repeat } from 'lucide-react';
import { loadPresetVirtualPositions, type PresetVirtualPositions } from '../../lib/presetVirtualLayout';
import { loadVirtualSplits, storedVirtualSplits, type VirtualSplits } from '../../lib/virtualSplits';
import type { PrototypeFolderPage, PrototypeLoopId } from '../../lib/prototypePresetState';
import { PresetEditorSurface } from './models/preset-editor/PresetEditorSurface';
import { usePresetEditHistory } from './models/preset-editor/usePresetEditHistory';
import { PresetNavigationFrame } from './models/preset-editor/PresetNavigationFrame';
import type { PanInfo } from 'motion/react';
import { buildDefaultAmpInstance, VirtualLoopEditor, type BankEditWarning, type VirtualLoopControlTarget } from './VirtualLoopEditor';
import { BankWarningDialog } from './models/library/BankWarningDialog';
import { NameEntryModal } from './models/manager/managerBrowser';
import { VirtualOnlyEditor } from './VirtualOnlyEditor';
import { MidiEditor, type MidiMessageRow, type MidiSection } from './MidiEditor';
import { EditorNavigationBar } from './models/navigation/EditorNavigationBar';
import {
  displayedPhysicalDrawerItems,
  displayedVirtualDrawerPedals,
  presetPedalDrawerCategories,
  type PedalDrawerSortDirection,
  type PedalDrawerTab,
} from './models/preset-editor/LoopSlotDrawer';
import { ParallelLoopWarningDialog, PedalParametersDialog, PresetSettingsDialog } from './models/preset-editor/PresetEditorDialogs';
import type { PresetOnlyEditorChromeProps } from './models/preset-editor/PresetOnlyEditorNavigation';
import type { PathBMode } from './models/preset-editor/PresetSignalCanvas';
import { ParallelBusRequiredDialog } from './models/preset-editor/ParallelBusRequiredDialog';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogAction, AlertDialogCancel } from './models/ui/alert-dialog';
import { SaveChangesDialog, SaveChangesNameField } from './models/ui/SaveChangesDialog';
import {
  PresetTemplatePicker,
  type PresetTemplateId,
} from './models/preset-editor/PresetTemplatePicker';
import {
  physicalLoopIdForPresetDrag,
  usePresetPointerDrag,
  type PresetPointerDropLocation,
  type PresetPointerDragItem,
} from './models/preset-editor/usePresetPointerDrag';
import { MidiConnectorIcon } from './models/preset-editor/MidiConnectorIcon';
import { TuningForkIcon } from '../icons/TuningForkIcon';
import {
  AMP_STAGE_CONFIG_KEY,
  normaliseStageConfig,
  type AmpStageId,
} from './models/virtual-stack/ampStageConfig';
import { FLAT_CAB_TONE } from './models/virtual-stack/gtxCabModels';
import { previewJamAmp, withAmpStageUpdate, withAmpParameterValue, mergeRuntimeAmpStage, runtimeAmpFromResponse } from './models/virtual-stack/ampStageConfig';
import { connectHoustonApi, getHoustonApiDiagnostics, type FirmwareRouteState, type HoustonApi, type HoustonApiResponse, type MidiMapEntry, type MidiReceiveMode } from '../../lib/houstonApi';
import type { AppTheme } from '../../lib/appTheme';
import { VIRTUAL_PEDALS } from '../../lib/presetPedalCatalog';
import { composeVirtualStack, splitVirtualStack } from '../../lib/ampUtilityPedal';
import { loadMyPedalboardState, loadMyPedalboardStateFromApi } from '../../lib/myPedalboardStorage';
import { normaliseHexColor, normalisePresetColor } from '../../lib/colorPalettes';
import {
  DEFAULT_PRESET_NAME,
  MAX_MOVABLE_VIRTUAL_PEDALS,
  PRESET_COLOR_OPTIONS,
  ROUTE_IOV_VL1_BYPASS,
  ROUTE_IOV_VL2_BYPASS,
  ROUTE_MISC_L6_BYPASS,
  ROUTE_MISC_L7_BYPASS,
  clampParameterValue,
  clampPrimaryVirtualStack,
  canCommitPresetDrawerLoopPlacement,
  createDefaultMidiState,
  createDefaultMixerState,
  encodeRouteIov,
  hydrateBusSlots,
  physicalOrderFromPresetPayload,
  loadFixedLoopSlotsFromStorage,
  hydrateVirtualLibrary,
  hydrateVirtualStack,
  controlOutputStatesFromPresetPayload,
  inputBuffersDisabledFromPresetPayload,
  presetFirmwareSettingsFromPayload,
  firmwareRouteStateFromEditorState,
  firmwareRouteStateFromPresetPayload,
  virtualPositionsFromPresetPayload,
  routeIovFromPresetPayload,
  routeWithVirtualLoopOccupancy,
  routeMiscFromPresetPayload,
  routeStateCodeFromPresetPayload,
  routeSlotsFromStateCode,
  isDefaultPresetName,
  isPlaceholderPresetPath,
  isRecord,
  loadLoopDrawerItemsFromStorage,
  mergeLegacyVirtualStacks,
  nextPresetColor,
  nextOutputSourceRouting,
  normaliseControlOutputStates,
  normaliseBusOutputRouting,
  normaliseOutputBasePair,
  normaliseVirtualSlotPosition,
  outputBasePairForRouting,
  outputSourcesForRouting,
  pairedPhysicalBypassBitsFromSlots,
  placePresetDrawerLoop,
  routingFromOutputSources,
  serialiseHardwareSlots,
  serialiseVirtualStack,
  swapPresetSlots,
  swapOutputSourceRouting,
  type BusId,
  type ControlOutputId,
  type ControlOutputStates,
  type InputChannel,
  type LoopDrawerDragItem,
  type LoopDrawerItem,
  type OutputBasePair,
  type OutputChannel,
  type OutputSourceRouting,
  type SlotDragItem,
} from '../../lib/presetEditorState';
import {
  AMP_HEAD_MASTER_KEYS,
  MIXER_STRIPS,
  ampHeadMixerMasterDbFromParameters,
  isAmpHeadMasterParamKey,
  levelToStripDb,
  mixerPayloadFromState,
  mixerStateFromPayload,
  mixerStateFromPresetPayload,
  updateMixerChannelsFromAmpHead,
  updateVirtualLoopMuteInMixerChannels,
  virtualLoopEnabledFromFirmwarePayload,
  virtualLoopEnabledFromMixerChannels,
  type MixerChannel,
  type MixerStateSnapshot,
  type VirtualLoopId,
} from '../../lib/runtimeMixerState';
import type { Pedal } from './models/virtual-stack/types';
import { collectUniqueTags } from './models/manager/managerBrowser';
import {
  FootswitchHintOverlay,
  useFootswitchNavigation,
  type FootswitchNavItem,
} from '../../lib/footswitchNavigation';
import { FLAME_THEME_COLOR } from '../../lib/themeColorChoices';
import { UTILITY_QUICK_ACTION_COLORS } from './models/navigation/quickActionPresentation';
import { waitForAppProgressPaint } from '../../lib/appProgress';
import {
  withParameterExpressionAssignment,
  type ParameterExpressionAssignment,
} from '../../lib/presetExpressionAssignments';

type VirtualLoopEditorTarget = 'loop1' | 'loop2' | null;
type RuntimeStackId = 'primary' | 'secondary';
type FirmwareRouteGroup = 'iov' | 'loops' | 'firmware' | 'preset';
type PresetEditorVariant = 'standard' | 'virtual-only' | 'ampsim-only';
const DEFAULT_MIDI_FIELD_VALUE = 'None';
const DEFAULT_BANK_METADATA = { name: 'New Bank', tag: '', color: FLAME_THEME_COLOR };
const TARGETED_AMP_STAGE_SYNC_SUPPRESS_MS = 900;
const PRESET_EDITOR_JAM_THEME_STYLE = {
  ['--app-surface' as '--app-surface']: '#121212',
  ['--app-surface-rgb' as '--app-surface-rgb']: '18, 18, 18',
  ['--app-surface-raised' as '--app-surface-raised']: '#1B1B1B',
  ['--app-surface-panel' as '--app-surface-panel']: 'rgba(0, 0, 0, 0.4)',
  ['--app-surface-inset' as '--app-surface-inset']: '#0F0F0F',
  ['--app-surface-gradient-start' as '--app-surface-gradient-start']: '#121212',
  ['--app-surface-gradient-end' as '--app-surface-gradient-end']: '#121212',
  ['--app-emphasis' as '--app-emphasis']: FLAME_THEME_COLOR,
  ['--app-emphasis-rgb' as '--app-emphasis-rgb']: '241, 80, 37',
  ['--app-emphasis-soft' as '--app-emphasis-soft']: 'rgba(241, 80, 37, 0.16)',
  ['--app-emphasis-contrast' as '--app-emphasis-contrast']: '#FFFFFF',
  ['--app-highlight' as '--app-highlight']: FLAME_THEME_COLOR,
  ['--app-highlight-rgb' as '--app-highlight-rgb']: '241, 80, 37',
  ['--app-highlight-soft' as '--app-highlight-soft']: 'rgba(241, 80, 37, 0.14)',
  ['--app-highlight-strong' as '--app-highlight-strong']: '#FF6A43',
  ['--app-highlight-contrast' as '--app-highlight-contrast']: '#FFFFFF',
  ['--app-border' as '--app-border']: 'rgba(255, 255, 255, 0.1)',
  ['--app-border-strong' as '--app-border-strong']: 'rgba(241, 80, 37, 0.5)',
  ['--app-text-primary' as '--app-text-primary']: '#ECECEC',
  ['--app-text-secondary' as '--app-text-secondary']: 'rgba(236, 236, 236, 0.68)',
  ['--app-text-muted' as '--app-text-muted']: 'rgba(236, 236, 236, 0.45)',
  ['--preset-editor-drawer-background' as '--preset-editor-drawer-background']: '#111111',
  ['--preset-editor-drawer-border' as '--preset-editor-drawer-border']: 'rgba(255, 255, 255, 0.1)',
} as CSSProperties;

const PRESET_EDITOR_BACKGROUND = 'var(--app-surface)';

function firmwareRouteWithMixerState(
  route: FirmwareRouteState,
  mixerState: MixerStateSnapshot,
  busBForcedMuted = false,
): FirmwareRouteState {
  return {
    ...route,
    globalMute: mixerState.globalMuteEnabled,
    busBPhaseInvert: mixerState.busBPhaseInvertEnabled,
    mixerTargets: MIXER_STRIPS
      .filter((strip) => strip.type === 'bus' && (strip.bus === 'BUSA' || strip.bus === 'BUSB'))
      .map((strip) => {
        const channel = mixerState.channels[strip.sourceIndex];
        const channelDb = Number(channel?.db);
        const db = Number.isFinite(channelDb)
          ? channelDb
          : levelToStripDb(strip, channel?.level ?? 0);
        return {
          bus: strip.bus === 'BUSA' ? 'a' as const : 'b' as const,
          attenuationDb: Math.round(Math.max(0, -db) * 100) / 100,
          mute: Boolean(channel?.mute) || (busBForcedMuted && strip.bus === 'BUSB'),
        };
      }),
  };
}

function presetBusBForcedMuted(source: Record<string, unknown>): boolean {
  const metadata = isRecord(source.metadata) ? source.metadata : {};
  const uiState = isRecord(metadata.ui_state) ? metadata.ui_state : {};
  return (uiState.path_b_mode ?? metadata.path_b_mode) === 'choose';
}

function virtualMixerLevelsFromState(mixerState: MixerStateSnapshot): Array<{
  stripId: string;
  level: number;
}> {
  return MIXER_STRIPS
    .filter((strip) => strip.type !== 'bus')
    .map((strip) => ({
      stripId: strip.id,
      level: mixerState.channels[strip.sourceIndex]?.level ?? 0,
    }));
}

function buildVirtualRouteAnchor(loop: 1 | 2): Pedal {
  return {
    id: `virtual-route-anchor-${loop}`,
    name: `Virtual Loop ${loop} Route`,
    type: 'hardware-loop',
    color: '#52525B',
    shape: 'rounded',
    isVirtual: false,
    active: false,
    loopId: `L${loop}`,
    metadata: {
      routePlaceholder: true,
      virtualOnlyRouteAnchor: true,
    },
  };
}

function normalisePathBMode(value: unknown, fallback: PathBMode): PathBMode {
  return value === 'choose' || value === 'parallel' || value === 'dry' || value === 'metronome' || value === 'backing'
    ? value
    : fallback;
}

interface PresetEditorMixerOpenContext {
  presetName: string;
  channels: MixerChannel[];
  globalMuteEnabled: boolean;
  busBPhaseInvertEnabled: boolean;
  busBForcedMuted: boolean;
  expressionAssignments: MixerStateSnapshot['expressionAssignments'];
  virtualLoopAvailability?: Partial<Record<VirtualLoopId, boolean>>;
  onStateChange: (state: MixerStateSnapshot) => void;
  saveWithPreset: true;
}

function normaliseMidiFieldValue(value: unknown, min: number, max: number): string {
  if (typeof value !== 'string') {
    return DEFAULT_MIDI_FIELD_VALUE;
  }

  const trimmed = value.trim();
  if (!trimmed.length || trimmed.toLowerCase() === 'none') {
    return DEFAULT_MIDI_FIELD_VALUE;
  }

  if (!/^\d+$/.test(trimmed)) {
    return DEFAULT_MIDI_FIELD_VALUE;
  }
  const parsed = Number.parseInt(trimmed, 10);

  return String(Math.min(max, Math.max(min, parsed)));
}

function virtualStackStructureSignature(stack: Pedal[]): string {
  return JSON.stringify(
    stack.map((pedal, index) => ({
      id: pedal.id,
      type: pedal.type,
      instanceId: pedal.instanceId ?? `${pedal.id}-${index}`,
      enabled: pedal.enabled !== false,
      slotIndex: pedal.metadata?.virtual_slot_index ?? null,
    })),
  );
}

function logicalRuntimeResponseStack(stack: unknown[]): unknown[] {
  return stack.filter((entry) => (
    !isRecord(entry) || entry._runtime_resident_only !== true
  ));
}

const createEmptyMidiMessageRow = emptyMidiMessage;
const normaliseMidiMessageRows = normaliseMidiMessages;
const withMinimumMidiMessageRows = normaliseMidiMessages;
const compactMidiOut = compactMidiMessages;

function legacyMidiFieldsFromRows(messages: MidiMessageRow[]): Record<string, string> {
  const [firstMessage = createEmptyMidiMessageRow()] = withMinimumMidiMessageRows(messages);
  return {
    channel: normaliseMidiFieldValue(firstMessage.channel, 1, 16),
    control_change: normaliseMidiFieldValue(firstMessage.controlChange, 0, 127),
    program_change: normaliseMidiFieldValue(firstMessage.programChange, 0, 127),
  };
}

function isLoopAllowedInBus(loopId: string | null | undefined, bus: BusId): boolean {
  if (!loopId) {
    return false;
  }
  if (bus === 'A') {
    return ['L1', 'L2', 'L3', 'L4', 'L5'].includes(loopId);
  }
  return ['L1', 'L2', 'L3'].includes(loopId);
}

function readMixerChannelDb(channels: MixerChannel[], stripId: string): number | null {
  const channel = channels.find((entry) => entry.strip_id === stripId);
  const value = Number(channel?.db);
  return Number.isFinite(value) ? value : null;
}

function setParameterForKeys(
  parameters: Record<string, number>,
  keys: readonly string[],
  value: number | null | undefined,
): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return;
  }
  const targetKey = keys.find((key) => Object.prototype.hasOwnProperty.call(parameters, key)) ?? keys[0];
  parameters[targetKey] = value;
}

function applyAmpHeadValuesToStack(
  stack: Pedal[],
  values: { masterDb?: number | null },
): Pedal[] {
  const { pedalStack, ampInStack, ampUtilityPedal, inputGate } = splitVirtualStack(stack);
  if (!ampInStack) {
    return stack;
  }

  const currentMasterDb = ampHeadMixerMasterDbFromParameters(ampInStack.parameters);
  const masterUnchanged = values.masterDb == null || values.masterDb === currentMasterDb;
  if (masterUnchanged) {
    return stack;
  }

  const parameters: Record<string, number> = { ...(ampInStack.parameters ?? {}) };
  setParameterForKeys(parameters, AMP_HEAD_MASTER_KEYS, values.masterDb);

  return composeVirtualStack(
    pedalStack,
    {
      ...ampInStack,
      parameters,
    },
    ampUtilityPedal,
    inputGate,
  );
}

function applyMixerAmpHeadToStack(stack: Pedal[], loop: VirtualLoopId, channels: MixerChannel[]): Pedal[] {
  return applyAmpHeadValuesToStack(stack, {
    masterDb: readMixerChannelDb(channels, `virtual-loop-out-${loop}`),
  });
}

function ampHeadMixerValuesFromStack(stack: Pedal[]): { masterDb?: number | null } {
  const { ampInStack } = splitVirtualStack(stack);
  return {
    masterDb: ampHeadMixerMasterDbFromParameters(ampInStack?.parameters),
  };
}

function virtualStacksFromPresetPayload(source: Record<string, unknown>): {
  primary: unknown[];
  secondary: unknown[];
} {
  const metadata = isRecord(source.metadata) ? source.metadata : {};
  const uiState = isRecord(metadata.ui_state) ? metadata.ui_state : {};
  const storedVirtualStacks = isRecord(source.virtual_stacks) ? source.virtual_stacks : {};
  return {
    primary: mergeLegacyVirtualStacks(source.virtual_stack, source.virtual_stack_fixed),
    secondary: Array.isArray(storedVirtualStacks.secondary)
      ? storedVirtualStacks.secondary
      : Array.isArray(uiState.virtual_loop_2_stack)
        ? uiState.virtual_loop_2_stack
        : [],
  };
}

const MAX_PRESET_NAME_LENGTH = 18;

function presetEditorSignature(payload: Record<string, unknown>, variant: PresetEditorVariant): string {
  if (variant !== 'virtual-only') return JSON.stringify(payload);
  const snapshot = { ...payload };
  delete snapshot.route_iov;
  delete snapshot.is_dual_input;
  const metadata = isRecord(snapshot.metadata) ? snapshot.metadata : {};
  const uiState = isRecord(metadata.ui_state) ? { ...metadata.ui_state } : {};
  delete uiState.bus_input_routing;
  delete uiState.bus_output_routing;
  delete uiState.iov_output_base_pair;
  delete uiState.buses_swapped;
  return JSON.stringify({ ...snapshot, metadata: { ...metadata, ui_state: uiState } });
}

interface PresetEditorProps {
  jamSongId?: string;
  desktopPreview?: boolean;
  onBack: (options?: { restorePreviousRuntime?: boolean; namMode?: NamMode }) => void;
  presetPath?: string;
  startBlank?: boolean;
  openLooperSettings?: boolean;
  runtimeSceneAlreadyApplied?: boolean;
  initialPresetPayload?: Record<string, unknown>;
  preparedScene?: PreparedPresetReference;
  initialPresetColor?: string;
  onPresetSaved?: (preset: {
    path: string;
    name: string;
    color: string;
    tag?: string;
    mixerState: MixerStateSnapshot;
    runtimeAlreadyApplied?: boolean;
    presetPayload?: Record<string, unknown>;
  }) => void;
  onNavigateToPedalboard: () => void;
  onTunerToggle: () => void;
  onMixerToggle: () => void;
  onMixerOpen?: (context: PresetEditorMixerOpenContext) => void;
  openMixerRef?: Ref<() => void>;
  onMidiToggle: () => void;
  isMidiPageOpen: boolean;
  midiInChannel: number;
  midiInMode: MidiReceiveMode;
  onMidiInChannelChange: (channel: number) => void;
  onMidiInModeChange: (mode: MidiReceiveMode) => void;
  midiMapEntries: MidiMapEntry[];
  theme: AppTheme;
  virtualOnly?: boolean;
}

export function PresetEditor({
  jamSongId,
  desktopPreview = false,
  onBack,
  presetPath: entryPresetPath,
  startBlank = false,
  openLooperSettings = false,
  runtimeSceneAlreadyApplied: entryRuntimeAlreadyApplied = false,
  initialPresetPayload,
  preparedScene,
  initialPresetColor,
  onPresetSaved,
  onNavigateToPedalboard,
  onTunerToggle,
  onMixerToggle,
  onMixerOpen,
  openMixerRef,
  onMidiToggle,
  isMidiPageOpen,
  midiInChannel,
  midiInMode,
  onMidiInChannelChange,
  onMidiInModeChange,
  midiMapEntries,
  theme: _theme,
  virtualOnly = false,
}: PresetEditorProps) {
  const [bankNavigationPath, setBankNavigationPath] = useState<string>();
  const [pendingBankNavigationPath, setPendingBankNavigationPath] = useState<string>();
  const presetPath = bankNavigationPath ?? entryPresetPath;
  const runtimeSceneAlreadyApplied = !bankNavigationPath && entryRuntimeAlreadyApplied;
  // Local state drives reactive UI updates when values change.
  const [presetName, setPresetName] = useState(DEFAULT_PRESET_NAME);
  const updatePresetName = useCallback((value: string) => {
    setPresetName(value.slice(0, MAX_PRESET_NAME_LENGTH));
  }, []);
  // Local state drives reactive UI updates when values change.
  const [presetTag, setPresetTag] = useState('');
  // Local state drives reactive UI updates when values change.
  const [presetColor, setPresetColor] = useState(
    normalisePresetColor(initialPresetColor, PRESET_COLOR_OPTIONS[0]),
  );
  // Local state drives reactive UI updates when values change.
  const [isEditingName, setIsEditingName] = useState(false);
  // Local state drives reactive UI updates when values change.
  const [showPresetSettings, setShowPresetSettings] = useState(false);
  const [showParallelLoopWarning, setShowParallelLoopWarning] = useState(false);
  const [showRemoveParallelBus, setShowRemoveParallelBus] = useState(false);
  const [showOutputRoutingExplanation, setShowOutputRoutingExplanation] = useState(false);
  // Local state drives reactive UI updates when values change.
  const [presetFilePath, setPresetFilePath] = useState('');
  // Local state drives reactive UI updates when values change.
  const [recorderEnabled, setRecorderEnabled] = useState(false);
  const [showRecorderSettings, setShowRecorderSettings] = useState(openLooperSettings);
  const [isSettingUpLooper, setIsSettingUpLooper] = useState(false);
  const [looperSetupError, setLooperSetupError] = useState('');
  const [presetIoStatus, setPresetIoStatus] = useState('Preset sync unavailable');
  const [firmwareRouteWarning, setFirmwareRouteWarning] = useState('');
  // Local state drives reactive UI updates when values change.
  const [isApiConnected, setIsApiConnected] = useState(false);
  const [isSavingPreset, setIsSavingPreset] = useState(false);
  const [isPresetLoading, setIsPresetLoading] = useState(true);
  const [isPresetHydrated, setIsPresetHydrated] = useState(startBlank);
  const [pendingNamMode, setPendingNamMode] = useState<NamMode>();
  const [showExitPrompt, setShowExitPrompt] = useState(false);
  const [exitPromptError, setExitPromptError] = useState('');
  const [editorVariant, setEditorVariant] = useState<PresetEditorVariant>(
    virtualOnly ? 'virtual-only' : 'standard',
  );
  const [showTemplatePicker, setShowTemplatePicker] = useState(startBlank && !virtualOnly && !desktopPreview);
  // Local state drives reactive UI updates when values change.
  const [drawerHeight, setDrawerHeight] = useState(0); // 0 = closed, 1 = half
  const [pedalDrawerTab, setPedalDrawerTab] = useState<PedalDrawerTab>('physical');
  const [pedalDrawerCategory, setPedalDrawerCategory] = useState('all');
  const [isPedalDrawerSorted, setIsPedalDrawerSorted] = useState(false);
  const [pedalDrawerSortDirection, setPedalDrawerSortDirection] = useState<PedalDrawerSortDirection>('asc');
  const [loopDrawerItems, setLoopDrawerItems] = useState<LoopDrawerItem[]>(() => loadLoopDrawerItemsFromStorage());
  const [selectedLoopId, setSelectedLoopId] = useState<string | null>(null);
  const [selectedSlotSource, setSelectedSlotSource] = useState<{ bus: BusId; index: number } | null>(null);
  const [drawerPlacementTarget, setDrawerPlacementTarget] = useState<{ bus: BusId; index: number } | null>(null);
  const [fixedSlots, setFixedSlots] = useState<(Pedal | null)[]>(() => loadFixedLoopSlotsFromStorage());
  const [fixedLoopActive, setFixedLoopActive] = useState<[boolean, boolean]>(() => [
    Boolean(fixedSlots[0] && fixedSlots[0].active !== false),
    Boolean(fixedSlots[1] && fixedSlots[1].active !== false),
  ]);
  const [slotsA, setSlotsA] = useState<(Pedal | null)[]>([null, null, null, null, null]); // Bus A - 5 loops
  const [slotsB, setSlotsB] = useState<(Pedal | null)[]>([null, null, null]); // Bus B - 3 loops
  const [parkedBusB, setParkedBusB] = useState<{
    slots: (Pedal | null)[];
    loop1Enabled: boolean;
    loop2Enabled: boolean;
  } | null>(null);
  const [virtualStack, setVirtualStack] = useState<Pedal[]>([]); // Virtual pedals stacked on Loop 1
  const [virtualLoop2Stack, setVirtualLoop2Stack] = useState<Pedal[]>([]);
  // Structure sync is deliberately keyed independently from ordinary knob
  // changes. Keep refs current on every render so a pending structure sync
  // sends the latest parameters instead of the render that scheduled it.
  const effectsLoopBypassMemory = useRef<EffectsLoopBypassMemory>({});
  const ampRuntimeEpochRef = useRef(0);
  const ampRuntimeContextRef = useRef(presetPath);
  if (ampRuntimeContextRef.current !== presetPath) {
    ampRuntimeContextRef.current = presetPath;
    ampRuntimeEpochRef.current += 1;
  }
  const ampStageRequestsRef = useRef(new Map<string, symbol>());
  const pedalBypassRequestsRef = useRef(new Map<string, symbol>());
  const ampInsertionsRef = useRef(new Set<string>());
  const virtualStackRef = useRef(virtualStack);
  const virtualLoop2StackRef = useRef(virtualLoop2Stack);
  virtualStackRef.current = virtualStack;
  virtualLoop2StackRef.current = virtualLoop2Stack;
  const [virtualLoop1Enabled, setVirtualLoop1Enabled] = useState(false);
  const [virtualLoop2Enabled, setVirtualLoop2Enabled] = useState(false);
  const [virtualLibrary, setVirtualLibrary] = useState<Pedal[]>(VIRTUAL_PEDALS);
  // Local state drives reactive UI updates when values change.
  const [virtualPreviewPages, setVirtualPreviewPages] = useState<Record<PrototypeLoopId, PrototypeFolderPage>>({ 1: 'pedals', 2: 'pedals' });
  const [virtualControlTarget, setVirtualControlTarget] = useState<VirtualLoopControlTarget | undefined>();
  const [activeVirtualEditor, setActiveVirtualEditor] = useState<VirtualLoopEditorTarget>(null);
  const [virtualPositions, setVirtualPositions] = useState(loadPresetVirtualPositions);
  const [virtualSplits, setVirtualSplits] = useState(loadVirtualSplits);
  const [isWritingSplits, setIsWritingSplits] = useState(false);
  const splitWrites = useRef({ version: 0, tail: Promise.resolve() });
  const [isRemovingVirtualLoop, setIsRemovingVirtualLoop] = useState(false);
  const virtualPlacementSequenceRef = useRef(0);
  const [virtualSlotPos, setVirtualSlotPos] = useState<{ bus: BusId; index: number }>({ bus: 'A', index: 4 }); // Where the virtual processor slot lives
  const [busInputRouting, setBusInputRouting] = useState<Record<BusId, InputChannel>>({
    A: 1,
    B: 2,
  });
  const [busOutputRouting, setBusOutputRouting] = useState<Record<BusId, OutputChannel>>({
    A: 1,
    B: 2,
  });
  const [pathBMode, setPathBMode] = useState<PathBMode>(startBlank ? 'choose' : 'parallel');
  const [iovOutputBasePair, setIovOutputBasePair] = useState<OutputBasePair>('BUSA/BUSB');
  const [busesSwapped, setBusesSwapped] = useState(false);
  const [controlOutputs, setControlOutputs] = useState<ControlOutputStates>({ 1: false, 2: false });
  const [inputBuffersDisabled, setInputBuffersDisabled] = useState<boolean | null>(null);
  const [editingPedalLocation, setEditingPedalLocation] = useState<{ bus: BusId; index: number } | null>(null);
  const [persistedMixer, setPersistedMixer] = useState<Record<string, unknown>>(createDefaultMixerState);
  const [midiSection, setMidiSection] = useState<MidiSection>('main');
  const [midiLibraryMode, setMidiLibraryMode] = useState(false);
  const [midiResetToken, setMidiResetToken] = useState(0);
  const [persistedMidi, setPersistedMidi] = useState<Record<string, unknown>>(createDefaultMidiState);
  const [persistedMidiSendPage, setPersistedMidiSendPage] = useState<Record<string, unknown>>({
    channel: DEFAULT_MIDI_FIELD_VALUE,
    control_change: DEFAULT_MIDI_FIELD_VALUE,
    program_change: DEFAULT_MIDI_FIELD_VALUE,
    messages: normaliseMidiMessageRows([]),
  });
  const [persistedMetadata, setPersistedMetadata] = useState<Record<string, unknown>>({});
  const [availablePresetTags, setAvailablePresetTags] = useState<string[]>([]);
  const apiClientRef = useRef<HoustonApi | null>(null);
  const audioWritesRef = useRef<ReturnType<typeof trackEditorAudioWrites> | null>(null);
  const stackSyncTimersRef = useRef<Partial<Record<RuntimeStackId, number>>>({});
  const flushEditorAudioRef = useRef<(() => Promise<void>) | null>(null);
  const editorExitPendingRef = useRef(false);
  const presetLoadingStartedAtRef = useRef(Date.now());
  const hasLoadedPresetRef = useRef(false);
  const targetedAmpStageSyncSuppressionRef = useRef<Record<RuntimeStackId, { until: number; structureSignature: string }>>({
    primary: { until: 0, structureSignature: '' },
    secondary: { until: 0, structureSignature: '' },
  });
  const runtimeStacksPreparedRef = useRef(false);
  const lastPrimaryRuntimeSyncSignatureRef = useRef<string | null>(null);
  const lastSecondaryRuntimeSyncSignatureRef = useRef<string | null>(null);
  const initialPresetSignatureRef = useRef<string | null>(null);
  const inheritedInputBuffersDisabledRef = useRef<boolean | null>(null);
  const sourcePresetPathRef = useRef<string | null>(null);
  const [bankPath, setBankPath] = useState<string>();
  const [bankMetadata, setBankMetadata] = useState<BankMetadata>(DEFAULT_BANK_METADATA);
  const savedBankMetadata = useRef<BankMetadata>(DEFAULT_BANK_METADATA);
  const savedBankRouteIov = useRef<number | null>(null);
  const [showBankSettings, setShowBankSettings] = useState(false);
  const [bankWarning, setBankWarning] = useState<BankEditWarning>();
  const bypassRemoved = useRef<BankSlotBypass[]>([]);
  const [bankRevision, setBankRevision] = useState<string>();
  const [bankInfo, setBankInfo] = useState<BankEditorInfo>();
  const [bankDrafts, setBankDrafts] = useState<BankDraftRequest['drafts']>({});
  const [newSnapshotId, setNewSnapshotId] = useState<string>();
  const firstBankSnapshotId = useRef<string>();
  const savedSnapshotSignatures = useRef(new Map<string, string>());
  const activeBankId = newSnapshotId ?? (bankPath ? presetFilePath : 'draft:1');
  const switchingSnapshot = useRef(false);
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const markSnapshotEdited = useCallback(() => {
    if (editorVariant === 'virtual-only' && !bankPath) {
      setPresetName(current => isDefaultPresetName(current) ? 'Snapshot 1' : current);
    }
  }, [bankPath, editorVariant]);
  const bankSaving = useRef(false);
  const sourcePresetNameRef = useRef<string | null>(null);
  const sourcePresetColorRef = useRef<string | null>(null);
  const hasForkedFromSourceRef = useRef(false);
  const persistedMixerRef = useRef<Record<string, unknown>>(persistedMixer);
  const fixedLoopActiveRef = useRef<[boolean, boolean]>(fixedLoopActive);
  const controlOutputsRef = useRef<ControlOutputStates>(controlOutputs);
  const controlOutputSyncRef = useRef<Promise<void>>(Promise.resolve());
  const virtualLoopEnabledRef = useRef<Record<VirtualLoopId, boolean>>({ 1: false, 2: false });
  const virtualLoopToggleSequenceRef = useRef<Record<VirtualLoopId, number>>({ 1: 0, 2: 0 });
  const virtualLoopAvailabilityRef = useRef<Record<VirtualLoopId, boolean>>({ 1: false, 2: false });
  const virtualParameterInteractionsRef = useRef<Record<string, { interactionId: string; sequence: number }>>({});
  const virtualParameterResponseVersionsRef = useRef<Record<string, number>>({});
  const virtualParameterResponseSequenceRef = useRef(0);
  const eqSoloRestoreRef = useRef<Array<{ stripId: string; muted: boolean }> | null>(null);
  const eqSoloSyncRef = useRef<Promise<void>>(Promise.resolve());
  const [eqSoloLoop, setEqSoloLoop] = useState<'loop1' | 'loop2' | null>(null);
  const eqSoloLoopRef = useRef<'loop1' | 'loop2' | null>(null);
  const lastMainFootswitchSelectedIdRef = useRef<string | null>(null);
  const drawerPlacementTargetRef = useRef<{ bus: BusId; index: number } | null>(null);
  
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    drawerPlacementTargetRef.current = drawerPlacementTarget;
  }, [drawerPlacementTarget]);

  const rememberMainFootswitchSelection = useCallback((id: string | null | undefined) => {
    if (id) {
      lastMainFootswitchSelectedIdRef.current = id;
    }
  }, []);

  const commitFixedLoopActive = useCallback((next: [boolean, boolean]) => {
    fixedLoopActiveRef.current = next;
    setFixedLoopActive(next);
    setFixedSlots((current) => current.map((pedal, index) => (
      pedal ? { ...pedal, active: next[index] === true } : pedal
    )));
  }, []);

  const commitControlOutputs = useCallback((next: ControlOutputStates) => {
    controlOutputsRef.current = next;
    setControlOutputs(next);
  }, []);

  const handleInputBufferDisabledChange = useCallback((nextDisabled: boolean, source: 'read' | 'apply') => {
    // Legacy presets inherit this setting from hardware. A late status read
    // establishes that one baseline field; it is not an edit or a recall.
    // Preserve every other baseline field so intervening user edits stay dirty.
    if (source === 'read' && initialPresetSignatureRef.current !== null) {
      const baseline = JSON.parse(initialPresetSignatureRef.current);
      baseline.metadata ??= {};
      baseline.metadata.ui_state ??= {};
      if (typeof baseline.metadata.ui_state.input_buffers_disabled !== 'boolean') {
        inheritedInputBuffersDisabledRef.current = nextDisabled;
        baseline.metadata.ui_state.input_buffers_disabled = nextDisabled;
        initialPresetSignatureRef.current = JSON.stringify(baseline);
      }
    }
    setInputBuffersDisabled(nextDisabled);
  }, []);

  const footswitchSlotId = useCallback((bus: BusId, index: number) => `preset-slot-${bus}-${index}`, []);

  const commitPersistedMixer = useCallback((producer: (current: Record<string, unknown>) => Record<string, unknown>) => {
    setPersistedMixer((current) => {
      const next = producer(isRecord(current) ? current : createDefaultMixerState());
      persistedMixerRef.current = next;
      return next;
    });
  }, []);

  useEffect(() => {
    persistedMixerRef.current = persistedMixer;
  }, [persistedMixer]);

  useEffect(() => {
    virtualLoopEnabledRef.current = {
      1: virtualLoop1Enabled,
      2: virtualLoop2Enabled,
    };
  }, [virtualLoop1Enabled, virtualLoop2Enabled]);

  const virtualStackRuntimeSignature = useMemo(
    () => virtualStackSyncSignature(virtualStack),
    [virtualStack],
  );
  const virtualLoop2RuntimeSignature = useMemo(
    () => virtualStackSyncSignature(virtualLoop2Stack),
    [virtualLoop2Stack],
  );

  const markTargetedAmpStageUpdate = useCallback((stackId: RuntimeStackId) => {
    const stack = stackId === 'secondary' ? virtualLoop2Stack : virtualStack;
    targetedAmpStageSyncSuppressionRef.current[stackId] = {
      until: Date.now() + TARGETED_AMP_STAGE_SYNC_SUPPRESS_MS,
      structureSignature: virtualStackStructureSignature(stack),
    };
  }, [virtualLoop2Stack, virtualStack]);

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    let cancelled = false;

    const refreshFromStorage = () => {
      setLoopDrawerItems(loadLoopDrawerItemsFromStorage());
      const refreshedSlots = loadFixedLoopSlotsFromStorage();
      setFixedSlots(() => refreshedSlots.map((pedal, index) => {
        if (!pedal) {
          return null;
        }
        return { ...pedal, active: fixedLoopActiveRef.current[index] === true };
      }));
    };

    refreshFromStorage();
    void (async () => {
      await loadMyPedalboardStateFromApi();
      if (cancelled) {
        return;
      }
      refreshFromStorage();
    })();
    window.addEventListener('focus', refreshFromStorage);
    window.addEventListener('storage', refreshFromStorage);
    // Render the UI tree for the current state and props.
    return () => {
      cancelled = true;
      window.removeEventListener('focus', refreshFromStorage);
      window.removeEventListener('storage', refreshFromStorage);
    };
  }, []);

  useEffect(() => {
    if (!selectedLoopId) {
      return;
    }
    if (loopDrawerItems.some((item) => item.loopId === selectedLoopId)) {
      return;
    }
    setSelectedLoopId(null);
  }, [loopDrawerItems, selectedLoopId]);

  const virtualLoop1Available = Boolean(virtualPositions[1]
    && (pathBMode === 'parallel' || virtualPositions[1]?.startsWith('A-')));
  const virtualLoop2Available = Boolean(virtualPositions[2]
    && (pathBMode === 'parallel' || virtualPositions[2]?.startsWith('A-')));
  const loopDrawerDisplayItems = loopDrawerItems;
  const compatibleParallelPedals = loopDrawerDisplayItems.flatMap(({ loopId, pedal }) => (
    pedal && isLoopAllowedInBus(loopId, 'B') ? [{ loopId, pedal }] : []
  ));
  const pedalDrawerCategories = useMemo(() => presetPedalDrawerCategories(
    pedalDrawerTab,
    loopDrawerDisplayItems,
    virtualLibrary,
  ), [loopDrawerDisplayItems, pedalDrawerTab, virtualLibrary]);
  const displayedPhysicalPedalDrawerItems = useMemo(() => displayedPhysicalDrawerItems(
    loopDrawerDisplayItems,
    pedalDrawerCategory,
    isPedalDrawerSorted,
    pedalDrawerSortDirection,
  ), [isPedalDrawerSorted, loopDrawerDisplayItems, pedalDrawerCategory, pedalDrawerSortDirection]);
  const displayedVirtualPedalDrawerItems = useMemo(() => displayedVirtualDrawerPedals(
    virtualLibrary,
    pedalDrawerCategory,
    isPedalDrawerSorted,
    pedalDrawerSortDirection,
  ), [isPedalDrawerSorted, pedalDrawerCategory, pedalDrawerSortDirection, virtualLibrary]);

  useEffect(() => {
    if (!pedalDrawerCategories.includes(pedalDrawerCategory)) {
      setPedalDrawerCategory('all');
    }
  }, [pedalDrawerCategories, pedalDrawerCategory]);

  const handlePedalDrawerTabChange = useCallback((tab: PedalDrawerTab) => {
    setPedalDrawerTab(tab);
    setPedalDrawerCategory('all');
  }, []);

  const openVirtualEditor = useCallback((loop: VirtualLoopId, target?: VirtualLoopControlTarget) => {
    setVirtualControlTarget(target);
    setActiveVirtualEditor(loop === 1 ? 'loop1' : 'loop2');
  }, []);

  const songRouting = useMemo(() => jamSongId ? loadJamMasterRouting() : DEFAULT_JAM_MASTER_ROUTING, [jamSongId]);
  const bypassAmps = songRouting.bypassAmpStacks;
  const previewRouting = useRef(songRouting);
  previewRouting.current = songRouting;
  const getApiClient = useCallback(async (): Promise<HoustonApi | null> => {
    if (apiClientRef.current) {
      return apiClientRef.current;
    }

    const api = await connectHoustonApi();
    if (api && !audioWritesRef.current) {
      // Audition the song’s effective I/O while keeping preset-owned routing in
      // the editor state used for saving, undo and library export.
      const previewApi: HoustonApi = {
        ...api,
        applyFirmwareRoute: (route, ...args) => api.applyFirmwareRoute(withJamMasterRouting(route, previewRouting.current), ...args),
        activatePresetScene: (route, stacks, ...args) => {
          const routing = previewRouting.current;
          const effectiveRoute = withJamMasterRouting(route, routing);
          if (!routing.bypassAmpStacks) return api.activatePresetScene(effectiveRoute, stacks, ...args);
          const [group, pool, levels, assignments, settings] = args;
          return api.activatePresetScene(effectiveRoute, stacks, group, pool, levels, assignments, settings, routing.bypassAmpStacks);
        },
        syncVirtualStack: stack => previewRouting.current.bypassAmpStacks
          ? api.syncVirtualStack(stack, previewRouting.current.bypassAmpStacks) : api.syncVirtualStack(stack),
        syncVirtualStackFor: (stack, lane) => previewRouting.current.bypassAmpStacks
          ? api.syncVirtualStackFor(stack, lane, previewRouting.current.bypassAmpStacks) : api.syncVirtualStackFor(stack, lane),
      };
      audioWritesRef.current = trackEditorAudioWrites(previewApi);
    }
    apiClientRef.current = audioWritesRef.current?.api ?? null;
    setIsApiConnected(Boolean(api));
    return apiClientRef.current;
  }, []);

  // Subscribe on the existing physical editor connection. A remote commit updates
  // the open editor through its normal state path without issuing a second RPC.
  useEffect(() => {
    const api = apiClientRef.current;
    if (!api || !isApiConnected) return;
    return api.subscribeControlStatus(event => {
      if (event.kind !== 'shuttle.parameter' || typeof event.paramName !== 'string' || typeof event.value !== 'number') return;
      const key = event.paramName, value = event.value;
      const setStack = event.stackId === 'secondary' ? setVirtualLoop2Stack : setVirtualStack;
      setStack(stack => stack.map(pedal => pedal.instanceId !== event.instanceId ? pedal :
        pedal.type === 'amp' ? withAmpParameterValue(pedal, key, value) :
        { ...pedal, parameters: { ...pedal.parameters, [key]: value } }));
    });
  }, [isApiConnected]);

  const applyControlOutputsState = useCallback(async (
    next: ControlOutputStates,
    group = 'ctrl',
  ): Promise<ControlOutputStates | null> => {
    try {
      const api = await getApiClient();
      if (!api) {
        return null;
      }
      const response = await api.setControlOutputs(next[1], next[2], group);
      if (!response.ok) {
        console.warn(`${group} CTRL output sync failed`, response.error ?? 'Unknown error');
        return null;
      }
      const ctrlOutputResult = response.ctrlOutputs;
      const appliedStates = isRecord(ctrlOutputResult) && isRecord(ctrlOutputResult.states)
        ? ctrlOutputResult.states
        : null;
      return appliedStates ? normaliseControlOutputStates(appliedStates) : next;
    } catch (error) {
      console.warn(`${group} CTRL output sync failed`, error);
      return null;
    }
  }, [getApiClient]);

  const queueControlOutputsState = useCallback((
    next: ControlOutputStates,
    group = 'ctrl',
  ): Promise<ControlOutputStates | null> => {
    const queued = controlOutputSyncRef.current
      .catch(() => undefined)
      .then(() => applyControlOutputsState(next, group));
    controlOutputSyncRef.current = queued.then(() => undefined, () => undefined);
    return queued;
  }, [applyControlOutputsState]);

  const applyFirmwareRouteState = useCallback(async (
    route: ReturnType<typeof firmwareRouteStateFromEditorState>,
    group: FirmwareRouteGroup,
  ) => {
    if (!hasLoadedPresetRef.current) {
      return;
    }
    try {
      const api = await getApiClient();
      if (!api) {
        return;
      }
      const response = await api.applyFirmwareRoute(route, group);
      if (!response.ok) {
        setFirmwareRouteWarning(`Firmware routing unavailable: ${response.error ?? 'Unknown error'}`);
        console.warn(`${group} firmware route sync failed`, response.error ?? 'Unknown error');
      } else {
        setFirmwareRouteWarning('');
        if (response.firmware?.normalization?.v1BypassedWithoutL1) {
          setVirtualLoop1Enabled(false);
        }
        if (response.firmware?.normalization?.v2BypassedWithoutL2) {
          setVirtualLoop2Enabled(false);
        }
      }
    } catch (error) {
      setFirmwareRouteWarning(`Firmware routing unavailable: ${error instanceof Error ? error.message : String(error)}`);
      console.warn(`${group} firmware route sync failed`, error);
    }
  }, [getApiClient]);

  const sendIovFirmware = useCallback((
    inputRouting: Record<BusId, InputChannel>,
    outputRouting: Record<BusId, OutputChannel>,
    outputBasePair: OutputBasePair,
    nextVirtualLoop1Enabled: boolean,
    nextVirtualLoop2Enabled: boolean,
  ) => {
    const mixerState = mixerStateFromPayload(persistedMixerRef.current);
    void applyFirmwareRouteState(
      firmwareRouteWithMixerState({
        ...firmwareRouteStateFromEditorState({
          virtualPositions,
          inputRouting,
          outputRouting,
          outputBasePair,
          virtualLoop1Enabled: nextVirtualLoop1Enabled,
          virtualLoop2Enabled: nextVirtualLoop2Enabled,
          slotsA,
          slotsB,
          fixedSlots,
          fixedLoopActive: fixedLoopActiveRef.current,
          globalMute: mixerState.globalMuteEnabled,
          busBPhaseInvert: mixerState.busBPhaseInvertEnabled,
        }),
        routeApplyMode: 'iov',
      }, mixerState, pathBMode === 'choose'),
      'firmware',
    );
  }, [applyFirmwareRouteState, fixedSlots, pathBMode, slotsA, slotsB, virtualPositions]);

  const sendLoopsFirmware = useCallback((
    nextSlotsA: (Pedal | null)[],
    nextSlotsB: (Pedal | null)[],
    nextFixedSlots: (Pedal | null)[] = fixedSlots,
    nextFixedLoopActive: [boolean, boolean] = fixedLoopActiveRef.current,
  ) => {
    const mixerState = mixerStateFromPayload(persistedMixerRef.current);
    void applyFirmwareRouteState(
      firmwareRouteWithMixerState({
        ...firmwareRouteStateFromEditorState({
          virtualPositions,
          inputRouting: busInputRouting,
          outputRouting: busOutputRouting,
          outputBasePair: iovOutputBasePair,
          virtualLoop1Enabled,
          virtualLoop2Enabled,
          slotsA: nextSlotsA,
          slotsB: nextSlotsB,
          fixedSlots: nextFixedSlots,
          fixedLoopActive: nextFixedLoopActive,
          globalMute: mixerState.globalMuteEnabled,
          busBPhaseInvert: mixerState.busBPhaseInvertEnabled,
        }),
        routeApplyMode: 'state',
      }, mixerState, pathBMode === 'choose'),
      'firmware',
    );
  }, [
    applyFirmwareRouteState,
    busInputRouting,
    busOutputRouting,
    fixedSlots,
    iovOutputBasePair,
    pathBMode,
    virtualPositions,
    virtualLoop1Enabled,
    virtualLoop2Enabled,
  ]);

  const sendFullFirmwareRoute = useCallback((
    nextVirtualLoop1Enabled: boolean,
    nextVirtualLoop2Enabled: boolean,
    nextSlotsA: (Pedal | null)[] = slotsA,
    nextSlotsB: (Pedal | null)[] = slotsB,
    nextFixedSlots: (Pedal | null)[] = fixedSlots,
    nextFixedLoopActive: [boolean, boolean] = fixedLoopActiveRef.current,
    nextPathBMode: PathBMode = pathBMode,
    nextInputRouting: Record<BusId, InputChannel> = busInputRouting,
    nextOutputRouting: Record<BusId, OutputChannel> = busOutputRouting,
  ) => {
    const mixerState = mixerStateFromPayload(persistedMixerRef.current);
    void applyFirmwareRouteState(
      firmwareRouteWithMixerState(firmwareRouteStateFromEditorState({
        virtualPositions,
        inputRouting: nextInputRouting,
        outputRouting: nextOutputRouting,
        outputBasePair: iovOutputBasePair,
        virtualLoop1Enabled: nextVirtualLoop1Enabled,
        virtualLoop2Enabled: nextVirtualLoop2Enabled,
        slotsA: nextSlotsA,
        slotsB: nextSlotsB,
        fixedSlots: nextFixedSlots,
        fixedLoopActive: nextFixedLoopActive,
        globalMute: mixerState.globalMuteEnabled,
        busBPhaseInvert: mixerState.busBPhaseInvertEnabled,
      }), mixerState, nextPathBMode === 'choose'),
      'firmware',
    );
  }, [
    applyFirmwareRouteState,
    busInputRouting,
    busOutputRouting,
    fixedSlots,
    iovOutputBasePair,
    pathBMode,
    virtualPositions,
    slotsA,
    slotsB,
  ]);

  const activateFullPresetScene = useCallback(async (
    nextVirtualLoop1Enabled: boolean,
    nextVirtualLoop2Enabled: boolean,
    mixerState: MixerStateSnapshot,
    nextPositions: PresetVirtualPositions = virtualPositions,
    nextStacks = { primary: virtualStack, secondary: virtualLoop2Stack },
  ) => {
    const epoch = ampRuntimeEpochRef.current;
    try {
      const api = await getApiClient();
      if (epoch !== ampRuntimeEpochRef.current) return;
      if (!api) {
        setFirmwareRouteWarning('Virtual routing unavailable: Houston is disconnected.');
        return false;
      }
      const route = firmwareRouteStateFromEditorState({
        virtualPositions: nextPositions,
        inputRouting: busInputRouting,
        outputRouting: busOutputRouting,
        outputBasePair: iovOutputBasePair,
        virtualLoop1Enabled: nextVirtualLoop1Enabled,
        virtualLoop2Enabled: nextVirtualLoop2Enabled,
        slotsA,
        slotsB,
        fixedSlots,
        fixedLoopActive: fixedLoopActiveRef.current,
        globalMute: mixerState.globalMuteEnabled,
        busBPhaseInvert: mixerState.busBPhaseInvertEnabled,
      });
      const response = await api.activatePresetScene(
        firmwareRouteWithMixerState({ ...route, virtualSplits: storedVirtualSplits(loadVirtualSplits(virtualSplits, nextPositions)) }, mixerState, pathBMode === 'choose'),
        {
          primary: serialiseVirtualStack(nextStacks.primary),
          secondary: serialiseVirtualStack(nextStacks.secondary),
        },
        'preset',
        undefined,
        virtualMixerLevelsFromState(mixerState),
        { mixer: mixerState.expressionAssignments },
      );
      if (epoch !== ampRuntimeEpochRef.current) return;
      if (!response.ok) {
        setFirmwareRouteWarning(`Virtual routing unavailable: ${response.error ?? 'Unknown error'}`);
        console.warn('Virtual loop scene activation failed', response.error ?? 'Unknown error');
        return false;
      }
      if (response.superseded) {
        return;
      }
      setFirmwareRouteWarning('');
      runtimeStacksPreparedRef.current = true;
      lastPrimaryRuntimeSyncSignatureRef.current = virtualStackSyncSignature(nextStacks.primary);
      lastSecondaryRuntimeSyncSignatureRef.current = virtualStackSyncSignature(nextStacks.secondary);
      return true;
    } catch (error) {
      if (epoch !== ampRuntimeEpochRef.current) return;
      setFirmwareRouteWarning(`Virtual routing unavailable: ${error instanceof Error ? error.message : String(error)}`);
      console.warn('Virtual loop scene activation failed', error);
      return false;
    }
  }, [
    busInputRouting,
    busOutputRouting,
    fixedSlots,
    getApiClient,
    iovOutputBasePair,
    pathBMode,
    virtualPositions,
    virtualSplits,
    slotsA,
    slotsB,
    virtualLoop2Stack,
    virtualStack,
  ]);

  useEffect(() => {
    if (isPresetLoading) return;
    let cancelled = false;

    void (async () => {
      const api = await getApiClient();
      if (!api) {
        return;
      }

      const response = await api.listPresets();
      if (!response.ok || !Array.isArray(response.presets) || cancelled) {
        return;
      }

      const tags = collectUniqueTags(
        response.presets.map((entry) => {
          if (!entry || typeof entry !== 'object') {
            return undefined;
          }
          const metadata = (entry as { metadata?: Record<string, unknown> }).metadata;
          return typeof metadata?.tag === 'string' ? metadata.tag : undefined;
        }),
      );

      if (!cancelled) {
        setAvailablePresetTags(tags);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [getApiClient, isPresetLoading]);

  const buildPresetPayload = useCallback((): Record<string, unknown> => {
    const metadata = isRecord(persistedMetadata) ? { ...persistedMetadata } : {};
    const mixerState = mixerStateFromPayload(persistedMixer);
    const storedVirtualLoop1Enabled = recorderEnabled || (virtualLoop1Available && virtualLoop1Enabled);
    const storedVirtualLoop2Enabled = recorderEnabled || (virtualLoop2Available && virtualLoop2Enabled);
    const storedFirmwareRoute = firmwareRouteStateFromEditorState({
      virtualPositions,
      inputRouting: busInputRouting,
      outputRouting: busOutputRouting,
      outputBasePair: iovOutputBasePair,
      virtualLoop1Enabled: storedVirtualLoop1Enabled,
      virtualLoop2Enabled: storedVirtualLoop2Enabled,
      slotsA,
      slotsB,
      fixedSlots,
      fixedLoopActive,
      globalMute: mixerState.globalMuteEnabled,
      busBPhaseInvert: mixerState.busBPhaseInvertEnabled,
    });
    const mixerChannelsWithBypass = editorVariant === 'virtual-only' ? mixerState.channels : updateVirtualLoopMuteInMixerChannels(
      updateVirtualLoopMuteInMixerChannels(mixerState.channels, 1, storedVirtualLoop1Enabled),
      2,
      storedVirtualLoop2Enabled,
    );
    const pedalboardState = loadMyPedalboardState();
    const tag = presetTag.trim();
    const isDualInput = pathBMode === 'parallel' && busInputRouting.A !== busInputRouting.B;
    const midiMessages = normaliseMidiMessageRows(persistedMidiSendPage);
    const nextMetadata: Record<string, unknown> = {
      ...metadata,
      recorder_enabled: recorderEnabled,
    };
    delete nextMetadata.color;
    if (storedVirtualSplits(virtualSplits)) nextMetadata.virtual_splits = virtualSplits;
    else delete nextMetadata.virtual_splits;
    if (tag) {
      nextMetadata.tag = tag;
    } else {
      delete nextMetadata.tag;
    }

    const boardReference = editorVariant !== 'standard'
      ? null
      : (
          pedalboardState &&
          typeof pedalboardState.activeBoardId === 'string' &&
          pedalboardState.activeBoardId.trim()
        )
        ? {
            id: pedalboardState.activeBoardId.trim(),
            name:
              typeof pedalboardState.activeBoardName === 'string' && pedalboardState.activeBoardName.trim()
                ? pedalboardState.activeBoardName.trim()
                : undefined,
            relative_path:
              typeof pedalboardState.activeBoardRelativePath === 'string' && pedalboardState.activeBoardRelativePath.trim()
                ? pedalboardState.activeBoardRelativePath.trim()
                : undefined,
          }
        : isRecord(metadata.board_reference)
          ? metadata.board_reference
          : null;

    if (boardReference) {
      nextMetadata.board_reference = boardReference;
    } else {
      delete nextMetadata.board_reference;
    }

    return {
      name: presetName.trim() || DEFAULT_PRESET_NAME,
      color: presetColor,
      tag,
      schema_version: '2.0',
      is_dual_input: isDualInput,
      virtual_stack: serialiseVirtualStack(clampPrimaryVirtualStack(virtualStack)),
      virtual_stacks: {
        secondary: serialiseVirtualStack(clampPrimaryVirtualStack(virtualLoop2Stack)),
      },
      virtual_stack_fixed: [],
      ...(editorVariant === 'standard'
        ? {
            bus_a: serialiseHardwareSlots(slotsA, 'A'),
            bus_b: serialiseHardwareSlots(slotsB, 'B'),
          }
        : {}),
      // Persist route inputs for every editor variant, including exports that
      // have not yet passed through backend dependency materialisation.
      bus_state: storedFirmwareRoute.stateCode,
      virtual_route: storedFirmwareRoute.virtualRoute,
      physical_order: storedFirmwareRoute.physicalOrder,
      route_iov: storedFirmwareRoute.routeIov,
      route_slots: routeSlotsFromStateCode(storedFirmwareRoute.stateCode),
      route_misc:
        (mixerState.globalMuteEnabled ? 0x01 : 0)
        | (mixerState.busBPhaseInvertEnabled ? 0x02 : 0)
        | (fixedLoopActive[0] ? ROUTE_MISC_L6_BYPASS : 0)
        | (fixedLoopActive[1] ? ROUTE_MISC_L7_BYPASS : 0)
        | pairedPhysicalBypassBitsFromSlots(slotsA, slotsB),
      mixer: mixerPayloadFromState({
        ...mixerState,
        channels: mixerChannelsWithBypass,
      }, {
        name: `${presetName.trim() || DEFAULT_PRESET_NAME} Mixer`,
        metadata: isRecord(persistedMixer.metadata) ? persistedMixer.metadata : {},
      }),
      midi: {
        midi_address:
          isRecord(persistedMidi) && typeof persistedMidi.midi_address === 'string'
            ? persistedMidi.midi_address
            : '',
        midi_out: compactMidiOut(midiMessages),
      },
      metadata: {
        ...nextMetadata,
        ui_state: {
          editor_variant: editorVariant,
          path_b_mode: pathBMode,
          ...(pathBMode === 'dry' && parkedBusB ? {
            parked_bus_b: {
              slots: serialiseHardwareSlots(parkedBusB.slots, 'B'),
              loop1_enabled: parkedBusB.loop1Enabled,
              loop2_enabled: parkedBusB.loop2Enabled,
            },
          } : {}),
          buses_swapped: busesSwapped,
          bus_input_routing: {
            A: busInputRouting.A,
            B: busInputRouting.B,
          },
          bus_output_routing: {
            A: busOutputRouting.A,
            B: busOutputRouting.B,
          },
          iov_output_base_pair: iovOutputBasePair,
          bus_inputs_enabled: {
            A: true,
            B: pathBMode === 'parallel' || pathBMode === 'dry',
          },
          l1_hardware_enabled: [...slotsA, ...slotsB].some(
            (pedal) => pedal?.loopId === 'L1' && pedal.active !== false,
          ),
          fixed_loops_stereo: false,
          virtual_slot_pos: virtualSlotPos,
          virtual_loop_positions: virtualPositions,
          virtual_loop_1_enabled: storedVirtualLoop1Enabled,
          virtual_loop_2_enabled: storedVirtualLoop2Enabled,
          control_outputs: {
            1: controlOutputs[1],
            2: controlOutputs[2],
          },
          ...(inputBuffersDisabled === null ? {} : { input_buffers_disabled: inputBuffersDisabled }),
        },
      },
    };
  }, [
    recorderEnabled,
    presetName,
    editorVariant,
    parkedBusB,
    busInputRouting,
    busOutputRouting,
    pathBMode,
    iovOutputBasePair,
    virtualStack,
    slotsA,
    slotsB,
    fixedSlots,
    fixedLoopActive,
    virtualLoop1Available,
    virtualLoop2Available,
    presetTag,
    presetColor,
    persistedMixer,
    persistedMidi,
    persistedMetadata,
    virtualSlotPos,
    virtualPositions,
    virtualSplits,
    busesSwapped,
    virtualLoop1Enabled,
    virtualLoop2Enabled,
    controlOutputs,
    inputBuffersDisabled,
    virtualLoop2Stack,
    persistedMidiSendPage,
  ]);

  const presetPayload = useMemo(() => buildPresetPayload(), [buildPresetPayload]);
  const presetRuntimeSignature = useMemo(() => presetEditorSignature(presetPayload, editorVariant), [editorVariant, presetPayload]);
  const bankRouteIov = encodeRouteIov({
    inputRouting: busInputRouting, outputRouting: busOutputRouting, outputBasePair: iovOutputBasePair,
    virtualLoop1Enabled: true, virtualLoop2Enabled: true,
  });
  const hasBankChanges = useCallback(() => {
    const savedActiveSignature = savedSnapshotSignatures.current.get(activeBankId);
    return Object.keys(bankDrafts).some(id => id !== activeBankId || savedActiveSignature !== presetRuntimeSignature) ||
      (initialPresetSignatureRef.current !== presetRuntimeSignature && savedActiveSignature !== presetRuntimeSignature) ||
      (savedBankRouteIov.current !== null && bankRouteIov !== savedBankRouteIov.current) ||
      (['name', 'tag', 'color'] as const).some(key => bankMetadata[key] !== savedBankMetadata.current[key]);
  }, [activeBankId, bankDrafts, bankMetadata, bankRouteIov, presetRuntimeSignature]);
  const buildBankDraft = useCallback((): BankDraftRequest => ({
    bankPath, bankRevision, bank: bankMetadata, routeIov: bankRouteIov, current: activeBankId,
    drafts: { ...bankDrafts, [activeBankId]: {
      ...presetPayload, name: isDefaultPresetName(presetName) ? 'Snapshot 1' : presetName.trim(),
    } },
    bypassRemoved: bypassRemoved.current,
  }), [activeBankId, bankDrafts, bankMetadata, bankPath, bankRevision, bankRouteIov, presetName, presetPayload]);
  const inheritedInputBuffersDisabled = inheritedInputBuffersDisabledRef.current;
  const historySignature = useMemo(() => {
    // A legacy preset starts with the buffer setting inherited from hardware.
    if (inheritedInputBuffersDisabled === null || inputBuffersDisabled !== inheritedInputBuffersDisabled) {
      return presetRuntimeSignature;
    }
    const metadata = presetPayload.metadata as { ui_state: Record<string, unknown> };
    const uiState = { ...metadata.ui_state };
    delete uiState.input_buffers_disabled;
    return JSON.stringify({ ...presetPayload, metadata: { ...metadata, ui_state: uiState } });
  }, [inheritedInputBuffersDisabled, inputBuffersDisabled, presetPayload, presetRuntimeSignature]);
  const historyDraft = {
    presetName, presetTag, presetColor, editorVariant, recorderEnabled,
    slotsA, slotsB, parkedBusB, fixedLoopActive, loopDrawerItems,
    virtualStack, virtualLoop2Stack, virtualLoop1Enabled, virtualLoop2Enabled, virtualPositions, virtualSplits, virtualSlotPos,
    busInputRouting, busOutputRouting, pathBMode, iovOutputBasePair, busesSwapped,
    controlOutputs, inputBuffersDisabled, persistedMixer, persistedMidiSendPage,
  };
  const editHistory = usePresetEditHistory(historyDraft, historySignature, isPresetHydrated && !isPresetLoading && !showTemplatePicker);
  const isApplyingPresetChange = editHistory.restoring || isRemovingVirtualLoop || isWritingSplits;

  // Keep one mix write in flight. A new mix value replaces unsent
  // previews, and the release always follows the last audible preview.
  const writeVirtualSplits = (next: VirtualSplits, epoch: number) => {
    const queue = splitWrites.current;
    const version = ++queue.version;
    const current = () => epoch === ampRuntimeEpochRef.current && version === queue.version;
    const request = queue.tail.then(async () => {
      if (desktopPreview || !current()) return;
      const api = apiClientRef.current ?? await getApiClient();
      if (!current()) return;
      const response = await api?.setVirtualSplits(next);
      if (!response?.ok) throw new Error(response?.error ?? 'Houston is disconnected.');
    });
    queue.tail = request.catch(() => undefined);
    return request;
  };
  const changeVirtualSplits = async (next: VirtualSplits, restorePreview = false) => {
    if (isApplyingPresetChange || isSavingPreset) return;
    const epoch = ampRuntimeEpochRef.current;
    setIsWritingSplits(true);
    try {
      await writeVirtualSplits(next, epoch);
      if (epoch === ampRuntimeEpochRef.current) {
        setVirtualSplits(next);
        setFirmwareRouteWarning('');
      }
    } catch (error) {
      if (epoch === ampRuntimeEpochRef.current) {
        if (restorePreview) await writeVirtualSplits(virtualSplits, epoch).catch(() => undefined);
        setFirmwareRouteWarning(`Couldn’t apply the input split. ${error instanceof Error ? error.message : String(error)}`);
      }
    } finally {
      setIsWritingSplits(false);
    }
  };

  const restoreHistoryDraft = async (target: typeof historyDraft, previous: typeof historyDraft) => {
    const inputBufferSetting = (draft: typeof historyDraft) => draft.inputBuffersDisabled ?? inheritedInputBuffersDisabled;
    const sceneFor = (draft: typeof historyDraft) => {
      const mixer = mixerStateFromPayload(draft.persistedMixer);
      const route = firmwareRouteStateFromEditorState({
        virtualPositions: draft.virtualPositions,
        inputRouting: draft.busInputRouting,
        outputRouting: draft.busOutputRouting,
        outputBasePair: draft.iovOutputBasePair,
        virtualLoop1Enabled: draft.virtualLoop1Enabled,
        virtualLoop2Enabled: draft.virtualLoop2Enabled,
        slotsA: draft.slotsA,
        slotsB: draft.slotsB,
        fixedSlots,
        fixedLoopActive: draft.fixedLoopActive,
      });
      return {
        route: firmwareRouteWithMixerState({ ...route, virtualSplits: storedVirtualSplits(draft.virtualSplits) }, mixer, draft.pathBMode === 'choose'),
        stacks: {
          primary: serialiseVirtualStack(draft.virtualStack),
          secondary: serialiseVirtualStack(draft.virtualLoop2Stack),
        },
        mixerLevels: virtualMixerLevelsFromState(mixer),
        expressionAssignments: { mixer: mixer.expressionAssignments },
        settings: { inputBuffersDisabled: inputBufferSetting(draft) ?? undefined },
      };
    };
    const scene = sceneFor(target);
    const sceneChanged = JSON.stringify(scene) !== JSON.stringify(sceneFor(previous));
    const outputsChanged = target.controlOutputs[1] !== previous.controlOutputs[1]
      || target.controlOutputs[2] !== previous.controlOutputs[2];
    const epoch = ampRuntimeEpochRef.current;
    let outputsApplied = false;
    try {
      if (sceneChanged || outputsChanged) {
        const api = await getApiClient();
        // Finish older audio writes before applying the selected revision.
        await controlOutputSyncRef.current;
        await eqSoloSyncRef.current;
        await splitWrites.current.tail;
        await audioWritesRef.current?.drain();
        if (epoch !== ampRuntimeEpochRef.current) return false;
        if (api && outputsChanged) {
          const applied = await queueControlOutputsState(target.controlOutputs);
          if (epoch !== ampRuntimeEpochRef.current) return false;
          outputsApplied = applied !== null;
          if (applied?.[1] !== target.controlOutputs[1] || applied?.[2] !== target.controlOutputs[2]) {
            throw new Error('CTRL output sync failed.');
          }
        }
        if (api && sceneChanged) {
          const response = await api.activatePresetScene(
            scene.route, scene.stacks, 'preset', undefined, scene.mixerLevels, scene.expressionAssignments, scene.settings,
          );
          if (!response.ok || response.superseded) throw new Error(response.error ?? 'The scene was not applied.');
          if (epoch !== ampRuntimeEpochRef.current) return false;
          runtimeStacksPreparedRef.current = true;
          lastPrimaryRuntimeSyncSignatureRef.current = virtualStackSyncSignature(target.virtualStack);
          lastSecondaryRuntimeSyncSignatureRef.current = virtualStackSyncSignature(target.virtualLoop2Stack);
        }
      }
      if (epoch !== ampRuntimeEpochRef.current) return false;
    } catch (error) {
      if (epoch !== ampRuntimeEpochRef.current) return false;
      if (outputsApplied) await queueControlOutputsState(previous.controlOutputs);
      if (epoch === ampRuntimeEpochRef.current) {
        setFirmwareRouteWarning(`Couldn't restore preset edit: ${error instanceof Error ? error.message : String(error)}`);
      }
      return false;
    }

    ampRuntimeEpochRef.current += 1;
    virtualLoopToggleSequenceRef.current[1] += 1;
    virtualLoopToggleSequenceRef.current[2] += 1;
    virtualLoopAvailabilityRef.current = {
      1: Boolean(target.virtualPositions[1] && (target.pathBMode === 'parallel' || target.virtualPositions[1].startsWith('A-'))),
      2: Boolean(target.virtualPositions[2] && (target.pathBMode === 'parallel' || target.virtualPositions[2].startsWith('A-'))),
    };
    virtualLoopEnabledRef.current = { 1: target.virtualLoop1Enabled, 2: target.virtualLoop2Enabled };
    setPresetName(target.presetName);
    setPresetTag(target.presetTag);
    setPresetColor(target.presetColor);
    setEditorVariant(target.editorVariant);
    setRecorderEnabled(target.recorderEnabled);
    setSlotsA(target.slotsA);
    setSlotsB(target.slotsB);
    setParkedBusB(target.parkedBusB);
    commitFixedLoopActive(target.fixedLoopActive);
    if (target.loopDrawerItems !== previous.loopDrawerItems) {
      const bypassByLoop = new Map(target.loopDrawerItems.map(({ loopId, pedal }) => [loopId, pedal?.active]));
      setLoopDrawerItems((items) => items.map((item) => item.pedal && bypassByLoop.has(item.loopId)
        ? { ...item, pedal: { ...item.pedal, active: bypassByLoop.get(item.loopId) } } : item));
    }
    setVirtualStack(target.virtualStack);
    setVirtualLoop2Stack(target.virtualLoop2Stack);
    setVirtualLoop1Enabled(target.virtualLoop1Enabled);
    setVirtualLoop2Enabled(target.virtualLoop2Enabled);
    setVirtualPositions(target.virtualPositions);
    setVirtualSplits(target.virtualSplits);
    setVirtualSlotPos(target.virtualSlotPos);
    setBusInputRouting(target.busInputRouting);
    setBusOutputRouting(target.busOutputRouting);
    setPathBMode(target.pathBMode);
    setIovOutputBasePair(target.iovOutputBasePair);
    setBusesSwapped(target.busesSwapped);
    commitControlOutputs(target.controlOutputs);
    setInputBuffersDisabled(inputBufferSetting(target));
    persistedMixerRef.current = target.persistedMixer;
    setPersistedMixer(target.persistedMixer);
    setPersistedMidiSendPage(target.persistedMidiSendPage);
    setSelectedLoopId(null);
    setSelectedSlotSource(null);
    drawerPlacementTargetRef.current = null;
    setDrawerPlacementTarget(null);
    setFirmwareRouteWarning('');
    return true;
  };

  const savePresetNow = useCallback(async (
    options?: {
      successStatus?: string;
      showBusy?: boolean;
      requireCustomName?: boolean;
      notifyPresetSaved?: boolean;
    },
  ): Promise<{ ok: boolean; path?: string; bankPath?: string; error?: string }> => {
    if (isApplyingPresetChange) return { ok: false, error: 'Wait for the preset edit to finish.' };
    const successStatus = options?.successStatus ?? 'Preset saved';
    const showBusy = options?.showBusy ?? true;
    const requireCustomName = options?.requireCustomName ?? false;
    const trimmedName = (editorVariant === 'virtual-only' && isDefaultPresetName(presetName) ? 'Snapshot 1' : presetName).trim();

    if (!trimmedName) {
      const error = 'Preset name is required.';
      setPresetIoStatus(`Preset sync failed: ${error}`);
      return { ok: false, error };
    }

    if (trimmedName.length > MAX_PRESET_NAME_LENGTH) {
      const error = `Preset names are limited to ${MAX_PRESET_NAME_LENGTH} characters. Shorten the name before saving.`;
      setPresetIoStatus(`Preset sync failed: ${error}`);
      return { ok: false, error };
    }

    if ((requireCustomName || !presetFilePath) && isDefaultPresetName(trimmedName)) {
      const error = `Please rename preset before saving. "${DEFAULT_PRESET_NAME}" cannot be saved from this prompt.`;
      setPresetIoStatus(`Preset sync failed: ${error}`);
      return { ok: false, error };
    }

    const savingBank = editorVariant === 'virtual-only';
    if (savingBank && (bankSaving.current || switchingSnapshot.current)) {
      return { ok: false, error: 'Wait for the bank operation to finish.' };
    }
    if (savingBank && (ampStageRequestsRef.current.size || ampInsertionsRef.current.size)) {
      return { ok: false, error: 'Wait for the effect edit to finish.' };
    }
    if (savingBank) bankSaving.current = true;

    if (showBusy) {
      setIsSavingPreset(true);
    }

    try {
      const api = await getApiClient();
      if (!api) {
        const diagnostics = getHoustonApiDiagnostics();
        setPresetIoStatus(`Preset sync unavailable (API:${diagnostics.apiUrl})`);
        if (savingBank) setBankWarning({ message: 'Houston is unavailable.' });
        return { ok: false, error: 'Preset sync unavailable.' };
      }

      let targetPath = presetFilePath;
      let payload = buildPresetPayload();
      let savedColor = presetColor;
      const sourcePath = sourcePresetPathRef.current;
      const sourceName = sourcePresetNameRef.current;
      const hasNameChangeFromSource =
        sourceName !== null &&
        trimmedName !== sourceName;
      const shouldForkFromSource = Boolean(
        sourcePath &&
        targetPath === sourcePath &&
        !isPlaceholderPresetPath(sourcePath) &&
        !hasForkedFromSourceRef.current &&
        hasNameChangeFromSource,
      );

      if (savingBank) {
        await flushEditorAudioRef.current?.();
        const saved = await api.saveBankDraft(buildBankDraft());
        if (!saved.ok || !saved.path || !saved.bankPath || !saved.preset) {
          throw new Error(saved.error ?? 'Unable to save Bank.');
        }
        setBankPath(saved.bankPath);
        setNewSnapshotId(undefined);
        setPresetFilePath(saved.path);
        const savedName = String(saved.preset.name);
        setPresetName(savedName);
        setPresetTag(String(saved.preset.tag));
        setPresetColor(String(saved.preset.color));
        setBankMetadata({ name: String(saved.preset.bank_name), tag: String(saved.preset.bank_tag), color: String(saved.preset.bank_color) });
        setBankRevision(String(saved.preset.bank_revision));
        setBankDrafts({});
        bypassRemoved.current = [];
        setPresetIoStatus('Bank saved');
        savedBankRouteIov.current = routeIovFromPresetPayload(saved.preset);
        initialPresetSignatureRef.current = presetEditorSignature({ ...payload, name: savedName, color: saved.preset.color,
          tag: saved.preset.tag, metadata: { ...(payload.metadata as object), tag: saved.preset.tag } }, editorVariant);
        void api.saveSessionSnapshot({ preset: saved.preset, preset_path: saved.path, saved_at: new Date().toISOString() })
          .catch(error => console.warn('Session snapshot save failed', error));
        if (options?.notifyPresetSaved !== false) {
          onPresetSaved?.({ path: saved.path, name: savedName, mixerState: mixerStateFromPayload(saved.preset.mixer), tag: String(saved.preset.tag),
            color: String(saved.preset.color), presetPayload: saved.preset, runtimeAlreadyApplied: false });
        }
        return { ok: true, path: saved.path, bankPath: saved.bankPath };
      }
      if (!targetPath) {
        const created = await api.createPreset(trimmedName);
        if (!created.ok || typeof created.path !== 'string' || !created.path.trim()) {
          const error = created.error ?? 'Unable to create preset file.';
          setPresetIoStatus(`Preset sync failed: ${error}`);
          return { ok: false, error };
        }
        targetPath = created.path;
        setPresetFilePath(created.path);
      } else if (shouldForkFromSource) {
        const created = await api.createPreset(trimmedName);
        if (!created.ok || typeof created.path !== 'string' || !created.path.trim()) {
          const error = created.error ?? 'Unable to create preset copy.';
          setPresetIoStatus(`Preset sync failed: ${error}`);
          return { ok: false, error };
        }

        targetPath = created.path;
        setPresetFilePath(created.path);
        hasForkedFromSourceRef.current = true;

        if (sourcePresetColorRef.current && presetColor === sourcePresetColorRef.current) {
          const colorForCopy = nextPresetColor(presetColor);
          const metadata = isRecord(payload.metadata) ? payload.metadata : {};
          payload = {
            ...payload,
            color: colorForCopy,
            metadata,
          };
          savedColor = colorForCopy;
          setPresetColor(colorForCopy);
        }
      }

      const response = await api.savePreset(payload, targetPath);
      if (!response.ok) {
        const error = response.error ?? 'Unknown error';
        setPresetIoStatus(`Preset sync failed: ${error}`);
        return { ok: false, error };
      }

      const resolvedPath = typeof response.path === 'string' ? response.path : targetPath;
      if (resolvedPath !== presetFilePath) {
        setPresetFilePath(resolvedPath);
      }

      setPresetIoStatus(successStatus);
      // Finish edits already requested by the player before Jam takes over.
      // This flushes pending debounced stacks; it does not activate the scene.
      await flushEditorAudioRef.current?.();
      // A later Back must compare against the acknowledged save, including a
      // manual save made while the editor stays open. Newer edits stay dirty.
      initialPresetSignatureRef.current = JSON.stringify(payload);
      onPresetSaved?.({
        path: resolvedPath,
        name: trimmedName,
        color: savedColor,
        tag: presetTag.trim() || undefined,
        // This is the exact mixer snapshot included in the acknowledged save.
        // Returning it with the preset prevents Jam Mode from briefly reviving
        // its older per-slot cache while the saved preset is being selected.
        mixerState: mixerStateFromPayload(payload.mixer),
        runtimeAlreadyApplied: audioWritesRef.current?.confirmed === true,
        presetPayload: { ...payload, path: resolvedPath, route_state: {
          route_iov: payload.route_iov, route_slots: payload.route_slots, route_misc: payload.route_misc,
          virtual_route: payload.virtual_route, physical_order: payload.physical_order,
        } },
      });
      return { ok: true, path: resolvedPath };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setPresetIoStatus(`Preset sync failed: ${message}`);
      return { ok: false, error: message };
    } finally {
      if (savingBank) bankSaving.current = false;
      if (showBusy) {
        setIsSavingPreset(false);
      }
    }
  }, [buildBankDraft, editorVariant, buildPresetPayload, isApplyingPresetChange, getApiClient, onPresetSaved, presetColor, presetFilePath, presetName]);

  useEffect(() => {
    if (editorVariant === 'virtual-only') return;
    (window as any).__presetEditorSaveHandler = () => {
      void savePresetNow({ successStatus: 'Preset saved', showBusy: true });
    };

    return () => {
      delete (window as any).__presetEditorSaveHandler;
    };
  }, [editorVariant, savePresetNow]);

  const buildSessionSnapshotPayload = useCallback((): Record<string, unknown> => ({
    preset: { ...buildPresetPayload(), ...(bankPath ? {
      type: 'Snapshot', bank_path: bankPath, bank_revision: bankRevision,
      bank_name: bankMetadata.name, bank_tag: bankMetadata.tag, bank_color: bankMetadata.color,
    } : {}) },
    preset_path: presetFilePath,
    saved_at: new Date().toISOString(),
  }), [bankPath, bankRevision, bankMetadata, buildPresetPayload, presetFilePath]);

  const persistSessionSnapshot = useCallback(async () => {
    if (editorVariant === 'virtual-only') return;
    try {
      const api = await getApiClient();
      if (!api || !hasLoadedPresetRef.current) {
        return;
      }
      await api.saveSessionSnapshot(buildSessionSnapshotPayload(), { progressIntent: 'background' });
    } catch (error) {
      console.warn('Session snapshot save failed', error);
    }
  }, [buildSessionSnapshotPayload, editorVariant, getApiClient]);

  const applyLoadedPreset = useCallback((source: Record<string, unknown>, preserveBank = false) => {
    if (!preserveBank) {
      const metadata = {
        name: typeof source.bank_name === 'string' ? source.bank_name : 'New Bank',
        tag: typeof source.bank_tag === 'string' ? source.bank_tag : '',
        color: normalisePresetColor(source.bank_color, FLAME_THEME_COLOR),
      };
      setBankMetadata(metadata);
      savedBankMetadata.current = metadata;
      setBankRevision(typeof source.bank_revision === 'string' ? source.bank_revision : undefined);
      setBankPath(typeof source.bank_path === 'string' ? source.bank_path : undefined);
    }
    setPresetName(typeof source.name === 'string' && source.name.trim() ? source.name : DEFAULT_PRESET_NAME);

    const extra = isRecord(source.extra) ? source.extra : {};
    const readPresetValue = (key: string): unknown => (
      source[key] !== undefined ? source[key] : extra[key]
    );

    const storedRouteMisc = routeMiscFromPresetPayload(source);
    const storedStateCode = routeStateCodeFromPresetPayload(source);
    const physicalOrder = physicalOrderFromPresetPayload(source);
    const nextSlotsA = hydrateBusSlots(readPresetValue('bus_a'), 'A', 5, storedRouteMisc, storedStateCode, physicalOrder?.A);
    const nextSlotsB = hydrateBusSlots(readPresetValue('bus_b'), 'B', 3, storedRouteMisc, storedStateCode, physicalOrder?.B);
    const nextVirtualStack = mergeLegacyVirtualStacks(source.virtual_stack, source.virtual_stack_fixed);

    setSlotsA(nextSlotsA);
    setSlotsB(nextSlotsB);

    const metadata = isRecord(source.metadata) ? { ...source.metadata } : {};
    setPresetTag(
      typeof source.tag === 'string'
        ? source.tag
        : typeof metadata.tag === 'string'
          ? metadata.tag
          : '',
    );
    setPresetColor(normalisePresetColor(source.color ?? metadata.color, PRESET_COLOR_OPTIONS[0]));
    const uiState = isRecord(metadata.ui_state) ? metadata.ui_state : {};
    const storedEditorVariant = uiState.editor_variant ?? metadata.editor_variant;
    const nextVirtualPositions = virtualPositionsFromPresetPayload(source);
    const storedRouteState = isRecord(source.route_state) ? source.route_state : {};
    if (uiState.virtual_loop_positions === undefined && source.virtual_route === undefined
      && source.virtualRoute === undefined && storedRouteState.virtualRoute === undefined
      && storedRouteState.virtual_route === undefined) {
      if (storedEditorVariant === 'virtual-only' || storedEditorVariant === 'ampsim-only') nextVirtualPositions[1] = 'A-pre';
      if (storedEditorVariant === 'virtual-only') nextVirtualPositions[2] = 'B-pre';
    }
    setVirtualPositions(nextVirtualPositions);
    setVirtualSplits(loadVirtualSplits(metadata.virtual_splits, nextVirtualPositions));
    setFirmwareRouteWarning(nextVirtualPositions[1] !== null && nextVirtualPositions[1] === nextVirtualPositions[2]
      ? `Both virtual loops use Bus ${nextVirtualPositions[1].replace('-', ' ')}. Move one from the library to another insertion point to see both folders.`
      : '');
    setEditorVariant(
      storedEditorVariant === 'virtual-only' || storedEditorVariant === 'ampsim-only'
        ? storedEditorVariant
        : 'standard',
    );
    const loadedPathBMode = normalisePathBMode(uiState.path_b_mode ?? metadata.path_b_mode, 'parallel');
    setPathBMode(loadedPathBMode);
    const parked = isRecord(uiState.parked_bus_b) ? uiState.parked_bus_b : null;
    setParkedBusB(parked ? {
      slots: hydrateBusSlots(parked.slots, 'B', 3),
      loop1Enabled: parked.loop1_enabled === true,
      loop2Enabled: parked.loop2_enabled === true,
    } : null);
    commitControlOutputs(controlOutputStatesFromPresetPayload(source));
    setInputBuffersDisabled(inputBuffersDisabledFromPresetPayload(source));
    const decodedFirmwareRoute = firmwareRouteStateFromPresetPayload(source);
    const hasEncodedRouteIov = routeIovFromPresetPayload(source) !== null;
    const hasEncodedRouteMisc = routeMiscFromPresetPayload(source) !== null;
    const nextFixedLoopActive: [boolean, boolean] = decodedFirmwareRoute
      ? [
          Boolean(decodedFirmwareRoute.fixedLoop6Bypassed),
          Boolean(decodedFirmwareRoute.fixedLoop7Bypassed),
        ]
      : fixedLoopActiveRef.current;
    commitFixedLoopActive(nextFixedLoopActive);
    setFixedSlots((current) => {
      return current.map((pedal, index) => (
        pedal ? { ...pedal, active: nextFixedLoopActive[index] === true } : pedal
      ));
    });
    const midiSendPage = midiMessagesFromPreset(source);
    const storedVirtualStacks = isRecord(source.virtual_stacks) ? source.virtual_stacks : {};
    const nextVirtualLoop2Stack = Array.isArray(storedVirtualStacks.secondary)
      ? clampPrimaryVirtualStack(hydrateVirtualStack(storedVirtualStacks.secondary))
      : Array.isArray(uiState.virtual_loop_2_stack)
        ? clampPrimaryVirtualStack(hydrateVirtualStack(uiState.virtual_loop_2_stack))
        : [];
    const virtualLoop1AvailableForPreset = Boolean(nextVirtualPositions[1]
      && (loadedPathBMode === 'parallel' || nextVirtualPositions[1]?.startsWith('A-')));
    const virtualLoop2AvailableForPreset = Boolean(nextVirtualPositions[2]
      && (loadedPathBMode === 'parallel' || nextVirtualPositions[2]?.startsWith('A-')));
    const savedVirtualLoop1Enabled = storedEditorVariant === 'virtual-only'
      ? true
      : hasEncodedRouteIov
        ? decodedFirmwareRoute?.virtualLoop1Enabled !== false
        : typeof uiState.virtual_loop_1_enabled === 'boolean'
          ? uiState.virtual_loop_1_enabled
          : true;
    const savedVirtualLoop2Enabled = storedEditorVariant === 'virtual-only'
      ? true
      : hasEncodedRouteIov
        ? decodedFirmwareRoute?.virtualLoop2Enabled !== false
        : typeof uiState.virtual_loop_2_enabled === 'boolean'
          ? uiState.virtual_loop_2_enabled
          : true;
    const nextVirtualLoop1Enabled = virtualLoop1AvailableForPreset && savedVirtualLoop1Enabled;
    const nextVirtualLoop2Enabled = virtualLoop2AvailableForPreset && savedVirtualLoop2Enabled;
    // Schema-2 merges include a compact `mixer` dependency before the
    // hydrated compatibility channels. Resolve an actual mixer snapshot
    // instead of treating any object at `source.mixer` as channel state.
    const storedMixerState = mixerStateFromPresetPayload(source, createDefaultMixerState());
    const hasSnapshotMixer = source.type === 'Snapshot' && isRecord(source.mixer) && Object.keys(source.mixer).length > 0;
    const loadedMixerState = !hasSnapshotMixer && hasEncodedRouteMisc && decodedFirmwareRoute
      ? {
          ...storedMixerState,
          globalMuteEnabled: Boolean(decodedFirmwareRoute.globalMute),
          busBPhaseInvertEnabled: Boolean(decodedFirmwareRoute.busBPhaseInvert),
        }
      : storedMixerState;
    if (source.type === 'Snapshot' && !hasSnapshotMixer) {
      loadedMixerState.channels = updateMixerChannelsFromAmpHead(
        updateMixerChannelsFromAmpHead(loadedMixerState.channels, 1, ampHeadMixerValuesFromStack(nextVirtualStack)),
        2, ampHeadMixerValuesFromStack(nextVirtualLoop2Stack));
    }
    const loadedMixerChannels = hasSnapshotMixer ? loadedMixerState.channels : updateVirtualLoopMuteInMixerChannels(
      updateVirtualLoopMuteInMixerChannels(loadedMixerState.channels, 1, nextVirtualLoop1Enabled),
      2,
      nextVirtualLoop2Enabled,
    );
    const loadedMixerPayload = mixerPayloadFromState({
      ...loadedMixerState,
      channels: loadedMixerChannels,
    }, {
      name: `${typeof source.name === 'string' && source.name.trim() ? source.name.trim() : DEFAULT_PRESET_NAME} Mixer`,
      metadata: isRecord(source.mixer) && isRecord(source.mixer.metadata) ? source.mixer.metadata : {},
    });
    setVirtualStack(applyMixerAmpHeadToStack(nextVirtualStack, 1, loadedMixerChannels));
    setVirtualLoop2Stack(applyMixerAmpHeadToStack(nextVirtualLoop2Stack, 2, loadedMixerChannels));
    virtualLoopAvailabilityRef.current = {
      1: virtualLoop1AvailableForPreset,
      2: virtualLoop2AvailableForPreset,
    };
    virtualLoopEnabledRef.current = {
      1: nextVirtualLoop1Enabled,
      2: nextVirtualLoop2Enabled,
    };
    setVirtualLoop1Enabled(nextVirtualLoop1Enabled);
    setVirtualLoop2Enabled(nextVirtualLoop2Enabled);
    const parseInputChannel = (value: unknown): InputChannel | null => {
      const parsed = Number(value);
      if (parsed === 1 || parsed === 2) {
        return parsed;
      }
      return null;
    };
    const parseOutputChannel = (value: unknown): OutputChannel | null => {
      if (typeof value === 'string' && value.trim().toUpperCase() === 'MIX') {
        return 'MIX';
      }
      return parseInputChannel(value);
    };
    const storedRouting = isRecord(uiState.bus_input_routing)
      ? uiState.bus_input_routing
      : isRecord(uiState.bus_input_assignments)
        ? uiState.bus_input_assignments
        : isRecord(metadata.bus_input_routing)
          ? metadata.bus_input_routing
          : isRecord(metadata.bus_input_assignments)
            ? metadata.bus_input_assignments
            : null;
    const routingA = storedRouting ? parseInputChannel(storedRouting.A) : null;
    const routingB = storedRouting ? parseInputChannel(storedRouting.B) : null;
    const storedOutputRouting = isRecord(uiState.bus_output_routing)
      ? uiState.bus_output_routing
      : isRecord(metadata.bus_output_routing)
        ? metadata.bus_output_routing
        : null;
    const outputRoutingA = storedOutputRouting ? parseOutputChannel(storedOutputRouting.A) : null;
    const outputRoutingB = storedOutputRouting ? parseOutputChannel(storedOutputRouting.B) : null;

    let nextBusInputRouting: Record<BusId, InputChannel>;
    if (hasEncodedRouteIov && decodedFirmwareRoute) {
      nextBusInputRouting = {
        A: decodedFirmwareRoute.inputRouting.A,
        B: decodedFirmwareRoute.inputRouting.B,
      };
    } else if (routingA && routingB) {
      nextBusInputRouting = { A: routingA, B: routingB };
    } else if (decodedFirmwareRoute) {
      nextBusInputRouting = {
        A: decodedFirmwareRoute.inputRouting.A,
        B: decodedFirmwareRoute.inputRouting.B,
      };
    } else {
      const dualInputLegacy = readPresetValue('is_dual_input') === true;
      const busesSwappedLegacy =
        uiState.buses_swapped === true ||
        metadata.buses_swapped === true;

      if (dualInputLegacy) {
        nextBusInputRouting = busesSwappedLegacy ? { A: 2, B: 1 } : { A: 1, B: 2 };
      } else {
        const storedBusInputs = isRecord(uiState.bus_inputs_enabled)
          ? uiState.bus_inputs_enabled
          : isRecord(metadata.bus_inputs_enabled)
            ? metadata.bus_inputs_enabled
            : {};
        const aEnabled = typeof storedBusInputs.A === 'boolean' ? storedBusInputs.A : true;
        const bEnabled = typeof storedBusInputs.B === 'boolean' ? storedBusInputs.B : true;
        if (aEnabled && !bEnabled) {
          nextBusInputRouting = { A: 1, B: 1 };
        } else if (!aEnabled && bEnabled) {
          nextBusInputRouting = { A: 2, B: 2 };
        } else if (aEnabled && bEnabled) {
          nextBusInputRouting = busesSwappedLegacy ? { A: 2, B: 1 } : { A: 1, B: 2 };
        } else {
          nextBusInputRouting = { A: 1, B: 2 };
        }
      }
    }
    setBusInputRouting(nextBusInputRouting);
    const nextBusOutputRouting: Record<BusId, OutputChannel> = loadedPathBMode === 'choose' ? { A: 'MIX', B: 'MIX' } : hasEncodedRouteIov && decodedFirmwareRoute
      ? normaliseBusOutputRouting(decodedFirmwareRoute.outputRouting)
      : normaliseBusOutputRouting({
          A: outputRoutingA ?? decodedFirmwareRoute?.outputRouting.A ?? 1,
          B: outputRoutingB ?? decodedFirmwareRoute?.outputRouting.B ?? 2,
        });
    const nextIovOutputBasePair = hasEncodedRouteIov && decodedFirmwareRoute
      ? decodedFirmwareRoute.outputBasePair
      : outputBasePairForRouting(
          nextBusOutputRouting,
          normaliseOutputBasePair(
            uiState.iov_output_base_pair ??
              uiState.output_base_pair ??
              metadata.iov_output_base_pair ??
              metadata.output_base_pair,
            decodedFirmwareRoute?.outputBasePair ?? 'BUSA/BUSB',
          ),
        );
    setBusOutputRouting(nextBusOutputRouting);
    setIovOutputBasePair(nextIovOutputBasePair);
    setBusesSwapped(uiState.buses_swapped === true || metadata.buses_swapped === true);

    const loadedVirtualSlot =
      normaliseVirtualSlotPosition(uiState.virtual_slot_pos) ??
      normaliseVirtualSlotPosition(metadata.virtual_slot_pos);

    if (nextVirtualStack.length > 0) {
      setVirtualSlotPos(loadedVirtualSlot ?? { bus: 'A', index: 4 });
    } else {
      setVirtualSlotPos({ bus: 'A', index: 4 });
    }

    persistedMixerRef.current = loadedMixerPayload;
    setPersistedMixer(loadedMixerPayload);
    setPersistedMidi(isRecord(source.midi) ? source.midi : createDefaultMidiState());
    setPersistedMidiSendPage({
      ...legacyMidiFieldsFromRows(normaliseMidiMessageRows(midiSendPage)),
      messages: normaliseMidiMessageRows(midiSendPage),
    });
    setPersistedMetadata(metadata);
    // Older recorder presets may use mono, swapped or borrowed virtual loops.
    // Offer conversion before treating these as a compatible stereo looper.
    setRecorderEnabled(recorderEnabledFromPreset(source)
      && recorderPresetWarnings('', decodedFirmwareRoute, storedEditorVariant === 'virtual-only').length === 0
      && loadedPathBMode === 'parallel');
  }, [commitControlOutputs, commitFixedLoopActive]);

  const resetToBlankPreset = useCallback(() => {
    const startingColor = normalisePresetColor(initialPresetColor, PRESET_COLOR_OPTIONS[0]);

    setRecorderEnabled(virtualOnly);
    setEditorVariant(virtualOnly ? 'virtual-only' : 'standard');
    setPresetName(DEFAULT_PRESET_NAME);
    setPresetTag('');
    setPresetColor(startingColor);
    setPresetFilePath('');
    setSlotsA([null, null, null, null, null]);
    setSlotsB([null, null, null]);
    setParkedBusB(null);
    commitFixedLoopActive([false, false]);
    setVirtualStack([]);
    setVirtualLoop2Stack([]);
    setVirtualLoop1Enabled(virtualOnly);
    setVirtualLoop2Enabled(virtualOnly);
    setVirtualSlotPos({ bus: 'A', index: 4 });
    setVirtualPositions(virtualOnly ? { ...LOOPER_VIRTUAL_POSITIONS } : loadPresetVirtualPositions());
    setVirtualSplits(loadVirtualSplits());
    setBusInputRouting({ A: 1, B: 2 });
    setBusOutputRouting(virtualOnly ? { ...LOOPER_OUTPUT_ROUTING } : { A: 'MIX', B: 'MIX' });
    setPathBMode(virtualOnly ? 'parallel' : 'choose');
    setIovOutputBasePair('BUSA/BUSB');
    setBusesSwapped(false);
    commitControlOutputs({ 1: false, 2: false });
    setInputBuffersDisabled(false);
    const blankMixerState = mixerStateFromPayload(createDefaultMixerState());
    const blankMixerChannels = updateVirtualLoopMuteInMixerChannels(
      updateVirtualLoopMuteInMixerChannels(blankMixerState.channels, 1, virtualOnly),
      2,
      virtualOnly,
    );
    const blankMixerPayload = mixerPayloadFromState({
      ...blankMixerState,
      channels: blankMixerChannels,
    }, { name: `${DEFAULT_PRESET_NAME} Mixer` });
    persistedMixerRef.current = blankMixerPayload;
    setPersistedMixer(blankMixerPayload);
    setPersistedMidi(createDefaultMidiState());
    setPersistedMidiSendPage({
      channel: DEFAULT_MIDI_FIELD_VALUE,
      control_change: DEFAULT_MIDI_FIELD_VALUE,
      program_change: DEFAULT_MIDI_FIELD_VALUE,
      messages: normaliseMidiMessageRows([]),
    });
    setPersistedMetadata({});
  }, [commitControlOutputs, commitFixedLoopActive, initialPresetColor, virtualOnly]);

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    let cancelled = false;
    ampRuntimeEpochRef.current += 1;
    setVirtualPreviewPages({ 1: 'pedals', 2: 'pedals' });
    presetLoadingStartedAtRef.current = Date.now();
    setIsPresetLoading(true);
    setIsPresetHydrated(startBlank && !presetPath);
    hasLoadedPresetRef.current = false;
    editorExitPendingRef.current = false;
    initialPresetSignatureRef.current = null;
    inheritedInputBuffersDisabledRef.current = null;
    setBankPath(undefined);
    setBankMetadata(DEFAULT_BANK_METADATA);
    savedBankMetadata.current = DEFAULT_BANK_METADATA;
    savedBankRouteIov.current = null;
    setBankDrafts({});
    setNewSnapshotId(undefined);
    firstBankSnapshotId.current = undefined;
    savedSnapshotSignatures.current.clear();
    setBankWarning(undefined);
    bypassRemoved.current = [];
    sourcePresetPathRef.current = null;
    sourcePresetNameRef.current = null;
    sourcePresetColorRef.current = null;
    hasForkedFromSourceRef.current = false;
    runtimeStacksPreparedRef.current = false;
    lastPrimaryRuntimeSyncSignatureRef.current = null;
    lastSecondaryRuntimeSyncSignatureRef.current = null;

    (async () => {
      const api = await getApiClient();
      if (cancelled) {
        return;
      }

      if (!api) {
        const diagnostics = getHoustonApiDiagnostics();
        setPresetIoStatus(`Preset sync unavailable (API:${diagnostics.apiUrl})`);
        setIsPresetHydrated(true);
        return;
      }

      // Explicit and blank presets do not use the previous editor session.
      const sessionSnapshotResponse = !presetPath && !startBlank
        ? await api.loadSessionSnapshot()
        : null;
      if (cancelled) {
        return;
      }
      const sessionSnapshot =
        sessionSnapshotResponse?.ok && isRecord(sessionSnapshotResponse.snapshot)
          ? sessionSnapshotResponse.snapshot
          : null;

      if (!presetPath && !startBlank && sessionSnapshot) {
        const snapshotPreset = isRecord(sessionSnapshot.preset) ? sessionSnapshot.preset : null;
        if (snapshotPreset) {
          const midiResponse = await api.sendPresetMidi(snapshotPreset, 'preset');
          if (!midiResponse.ok) {
            console.warn('Restored preset MIDI send failed', midiResponse.error ?? 'Unknown error');
          }
          if (cancelled) {
            return;
          }
          applyLoadedPreset(snapshotPreset);
          setIsPresetHydrated(true);
          if (cancelled) {
            return;
          }
          const snapshotVirtualStacks = virtualStacksFromPresetPayload(snapshotPreset);
          const decodedFirmwareRoute = firmwareRouteStateFromPresetPayload(snapshotPreset);
          const firmwareRoute = decodedFirmwareRoute
            ? routeWithVirtualLoopOccupancy(decodedFirmwareRoute, snapshotVirtualStacks, snapshotPreset)
            : null;
          if (firmwareRoute) {
            const mixerState = mixerStateFromPayload(persistedMixerRef.current);
            const activationResponse = await api.activatePresetScene(
              firmwareRouteWithMixerState(firmwareRoute, mixerState, presetBusBForcedMuted(snapshotPreset)),
              snapshotVirtualStacks,
              'preset',
              undefined,
              virtualMixerLevelsFromState(mixerState),
              { mixer: mixerState.expressionAssignments },
              presetFirmwareSettingsFromPayload(snapshotPreset),
            );
            if (!activationResponse.ok) {
              throw new Error(activationResponse.error ?? 'Restored preset activation failed');
            }
            if (cancelled || activationResponse.superseded) {
              return;
            }
            runtimeStacksPreparedRef.current = true;
          }
          const snapshotControlOutputs = controlOutputStatesFromPresetPayload(snapshotPreset);
          const appliedControlOutputs = await queueControlOutputsState(snapshotControlOutputs, 'preset');
          if (cancelled) {
            return;
          }
          if (appliedControlOutputs) {
            commitControlOutputs(appliedControlOutputs);
          }
          const snapshotPath =
            typeof sessionSnapshot.preset_path === 'string' && sessionSnapshot.preset_path.trim()
              ? sessionSnapshot.preset_path
              : null;
          if (snapshotPath) {
            setPresetFilePath(snapshotPath);
          } else {
            const defaultPath = await api.getDefaultPresetPath();
            if (cancelled) {
              return;
            }
            if (defaultPath) {
              setPresetFilePath(defaultPath);
            }
          }
          hasLoadedPresetRef.current = true;
          setPresetIoStatus('Session restored');
          return;
        }
      }

      if (presetPath) {
        sourcePresetPathRef.current = presetPath;
        setPresetFilePath(presetPath);
        // Jam can hand over the confirmed active scene, including its current
        // mixer. Manager loads and unmatched snapshots still read from disk.
        let response: HoustonApiResponse | null = runtimeSceneAlreadyApplied && initialPresetPayload?.path === presetPath
          ? { ok: true, preset: initialPresetPayload } : null;
        if (!response && runtimeSceneAlreadyApplied && preparedScene?.path === presetPath && api.loadPreparedPreset) {
          response = await api.loadPreparedPreset(preparedScene);
        }
        if (!response?.ok || !isRecord(response.preset)) response = await api.loadPreset(presetPath);
        if (cancelled) {
          return;
        }

        if (!response.ok || !isRecord(response.preset)) {
          setPresetIoStatus(`Preset sync failed: ${response.error ?? 'Unable to load preset.'}`);
          hasLoadedPresetRef.current = true;
          setIsPresetHydrated(true);
          return;
        }
        if (typeof response.preset.bank_path === 'string' && typeof response.preset.path === 'string') {
          setPresetFilePath(response.preset.path);
        }

        if (!runtimeSceneAlreadyApplied) {
          const midiResponse = await api.sendPresetMidi(response.preset, 'preset');
          if (!midiResponse.ok) {
            console.warn('Preset MIDI send failed', midiResponse.error ?? 'Unknown error');
          }
          if (cancelled) {
            return;
          }
        }
        applyLoadedPreset(response.preset);
        setIsPresetHydrated(true);
        if (cancelled) {
          return;
        }
        sourcePresetNameRef.current =
          typeof response.preset.name === 'string' && response.preset.name.trim()
            ? response.preset.name.trim()
            : DEFAULT_PRESET_NAME;
        const metadata = isRecord(response.preset.metadata) ? response.preset.metadata : {};
        sourcePresetColorRef.current = normalisePresetColor(
          response.preset.color ?? metadata.color,
          PRESET_COLOR_OPTIONS[0],
        );
        const presetVirtualStacks = virtualStacksFromPresetPayload(response.preset);
        const decodedFirmwareRoute = firmwareRouteStateFromPresetPayload(response.preset);
        const firmwareRoute = decodedFirmwareRoute
          ? routeWithVirtualLoopOccupancy(decodedFirmwareRoute, presetVirtualStacks, response.preset)
          : null;
        if (firmwareRoute) {
          if (runtimeSceneAlreadyApplied) {
            runtimeStacksPreparedRef.current = true;
          } else {
            // Apply saved gains with the route while the scene is muted, before
            // the editor becomes ready or the mixer is opened.
            const mixerState = mixerStateFromPayload(persistedMixerRef.current);
            const activationResponse = await api.activatePresetScene(
              firmwareRouteWithMixerState(firmwareRoute, mixerState, presetBusBForcedMuted(response.preset)),
              presetVirtualStacks,
              'preset',
              undefined,
              virtualMixerLevelsFromState(mixerState),
              { mixer: mixerState.expressionAssignments },
              presetFirmwareSettingsFromPayload(response.preset),
            );
            if (!activationResponse.ok) {
              throw new Error(activationResponse.error ?? 'Preset activation failed');
            }
            if (cancelled || activationResponse.superseded) {
              return;
            }
            runtimeStacksPreparedRef.current = true;
          }
        }
        const presetControlOutputs = controlOutputStatesFromPresetPayload(response.preset);
        const appliedControlOutputs = runtimeSceneAlreadyApplied
          ? presetControlOutputs
          : await queueControlOutputsState(presetControlOutputs, 'preset');
        if (cancelled) {
          return;
        }
        if (appliedControlOutputs) {
          commitControlOutputs(appliedControlOutputs);
        }
        hasLoadedPresetRef.current = true;
        setPresetIoStatus('Preset loaded');
        return;
      }

      resetToBlankPreset();
      setIsPresetHydrated(true);
      const blankMixerState = mixerStateFromPayload(persistedMixerRef.current);
      const blankRoute = firmwareRouteStateFromEditorState({
        virtualPositions: virtualOnly ? { ...LOOPER_VIRTUAL_POSITIONS } : loadPresetVirtualPositions(),
        inputRouting: { A: 1, B: 2 },
        outputRouting: virtualOnly ? { ...LOOPER_OUTPUT_ROUTING } : { A: 'MIX', B: 'MIX' },
        outputBasePair: 'BUSA/BUSB',
        virtualLoop1Enabled: virtualOnly,
        virtualLoop2Enabled: virtualOnly,
        slotsA: [null, null, null, null, null],
        slotsB: [null, null, null],
        fixedLoopActive: [false, false],
      });
      // Apply the blank route and its default mixer as one muted scene change.
      // Resetting the mixer before navigation would run the previous preset at
      // 0 dB briefly, which produces an audible level spike.
      const editorReadyResponse = await api.activatePresetScene(
        firmwareRouteWithMixerState(blankRoute, blankMixerState, !virtualOnly),
        { primary: [], secondary: [] },
        'preset',
        undefined,
        virtualMixerLevelsFromState(blankMixerState),
        { mixer: blankMixerState.expressionAssignments },
        { inputBuffersDisabled: false },
      );
      if (!editorReadyResponse.ok) {
        console.warn('New preset editor audio preparation failed', editorReadyResponse.error ?? 'Unknown error');
      } else {
        runtimeStacksPreparedRef.current = true;
      }
      const appliedControlOutputs = await queueControlOutputsState({ 1: false, 2: false }, 'preset');
      if (cancelled) {
        return;
      }
      if (appliedControlOutputs) {
        commitControlOutputs(appliedControlOutputs);
      }
      hasLoadedPresetRef.current = true;
      setPresetIoStatus('New preset (unsaved)');
    })().catch((error) => {
      if (!cancelled) {
        setPresetIoStatus(`Preset sync failed: ${error instanceof Error ? error.message : String(error)}`);
        hasLoadedPresetRef.current = true;
        setIsPresetHydrated(true);
      }
    }).finally(async () => {
      await waitForAppProgressPaint();
      if (!cancelled) {
        setIsPresetLoading(false);
      }
    });

    // Render the UI tree for the current state and props.
    return () => {
      cancelled = true;
      ampRuntimeEpochRef.current += 1;
    };
  }, [
    applyLoadedPreset,
    commitControlOutputs,
    getApiClient,
    initialPresetPayload,
    preparedScene,
    presetPath,
    queueControlOutputsState,
    resetToBlankPreset,
    runtimeSceneAlreadyApplied,
    startBlank,
    virtualOnly,
  ]);

  useEffect(() => {
    if (isPresetLoading) return;
    let cancelled = false;
    // Saved stacks hydrate from the built-in catalog. Refresh the drawer only
    // after activation so catalog I/O cannot hold up the sound or ready state.
    void (async () => {
      const api = await getApiClient();
      if (!api || cancelled) return;
      const response = await api.getVirtualPedalLibrary();
      if (!cancelled && response.ok && Array.isArray(response.virtualPedals)) {
        const library = hydrateVirtualLibrary(response.virtualPedals);
        if (library.length > 0) setVirtualLibrary(library);
      }
    })().catch((error) => console.warn('Virtual pedal library refresh failed', error));
    return () => { cancelled = true; };
  }, [getApiClient, isPresetLoading]);

  useLayoutEffect(() => {
    // Establish the baseline only after the complete load has painted. A
    // layout effect prevents an interaction immediately after loading from
    // being mistaken for part of that baseline.
    if (!hasLoadedPresetRef.current || isPresetLoading) {
      return;
    }
    if (editorVariant === 'virtual-only') savedBankRouteIov.current ??= bankRouteIov;
    if (initialPresetSignatureRef.current !== null) {
      return;
    }

    initialPresetSignatureRef.current = presetRuntimeSignature;
    if (editorVariant === 'virtual-only' && !savedSnapshotSignatures.current.has(activeBankId) && !bankDrafts[activeBankId]) {
      savedSnapshotSignatures.current.set(activeBankId, presetRuntimeSignature);
      firstBankSnapshotId.current ??= activeBankId;
    }
    if (runtimeStacksPreparedRef.current) {
      lastPrimaryRuntimeSyncSignatureRef.current = virtualStackRuntimeSignature;
      lastSecondaryRuntimeSyncSignatureRef.current = virtualLoop2RuntimeSignature;
    }
  }, [activeBankId, bankDrafts, bankRouteIov, editorVariant, isPresetLoading, presetRuntimeSignature, virtualLoop2RuntimeSignature, virtualStackRuntimeSignature]);

  useEffect(() => {
    if (!isApiConnected || !hasLoadedPresetRef.current) {
      return;
    }

    const timer = window.setTimeout(() => {
      void persistSessionSnapshot();
    }, 250);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isApiConnected, persistSessionSnapshot]);

  useEffect(() => {
    const flushSnapshot = () => {
      void persistSessionSnapshot();
    };

    window.addEventListener('pagehide', flushSnapshot);
    window.addEventListener('beforeunload', flushSnapshot);
    return () => {
      window.removeEventListener('pagehide', flushSnapshot);
      window.removeEventListener('beforeunload', flushSnapshot);
    };
  }, [persistSessionSnapshot]);

  const syncVirtualStackRuntime = useCallback(async (stack: Pedal[], stackId: RuntimeStackId = 'primary') => {
    const epoch = ampRuntimeEpochRef.current;
    if (ampInsertionsRef.current.has(`${epoch}:${stackId}`)) return;
    try {
      const suppression = targetedAmpStageSyncSuppressionRef.current[stackId];
      if (
        Date.now() < suppression.until &&
        virtualStackStructureSignature(stack) === suppression.structureSignature
      ) {
        return;
      }

      const api = await getApiClient();
      if (!api || !hasLoadedPresetRef.current || epoch !== ampRuntimeEpochRef.current) {
        return;
      }

      const loopId: VirtualLoopId = stackId === 'secondary' ? 2 : 1;
      const mixerChannels = mixerStateFromPayload(persistedMixerRef.current).channels;
      const stackWithMixerValues = applyMixerAmpHeadToStack(stack, loopId, mixerChannels);
      const serialisedStack = serialiseVirtualStack(clampPrimaryVirtualStack(stackWithMixerValues));
      const requestSignature = JSON.stringify(serialisedStack);
      const response = stackId === 'secondary'
        ? await api.syncVirtualStackFor(serialisedStack, 'secondary')
        : await api.syncVirtualStack(serialisedStack);
      if (epoch !== ampRuntimeEpochRef.current) return;
      if (!response.ok) {
        console.warn(`${stackId} virtual stack sync failed`, response.error ?? 'Unknown error');
        return;
      }

      if (Array.isArray(response.virtualStack)) {
        const runtimeStack = applyMixerAmpHeadToStack(
          clampPrimaryVirtualStack(hydrateVirtualStack(logicalRuntimeResponseStack(response.virtualStack))),
          loopId,
          mixerChannels,
        );
        const runtimeSignature = JSON.stringify(serialiseVirtualStack(runtimeStack));
        const setTargetStack = stackId === 'secondary' ? setVirtualLoop2Stack : setVirtualStack;
        setTargetStack((prev) => {
          const previousSignature = JSON.stringify(serialiseVirtualStack(clampPrimaryVirtualStack(prev)));
          // A knob may have committed while this full-stack request was in
          // flight. Its targeted RPC is authoritative; never let an older
          // structure acknowledgement roll the editor back visually.
          if (previousSignature !== requestSignature) {
            return prev;
          }
          return previousSignature === runtimeSignature ? prev : runtimeStack;
        });
      }
    } catch (error) {
      console.warn(`${stackId} virtual stack sync failed`, error);
    }
  }, [getApiClient]);

  flushEditorAudioRef.current = async () => {
    for (const timer of Object.values(stackSyncTimersRef.current)) window.clearTimeout(timer);
    stackSyncTimersRef.current = {};
    await controlOutputSyncRef.current;
    await eqSoloSyncRef.current;
    await splitWrites.current.tail;
    await audioWritesRef.current?.drain();
    for (const stackId of ['primary', 'secondary'] as const) {
      const stack = stackId === 'primary' ? virtualStackRef.current : virtualLoop2StackRef.current;
      const signature = virtualStackSyncSignature(stack);
      const last = stackId === 'primary' ? lastPrimaryRuntimeSyncSignatureRef : lastSecondaryRuntimeSyncSignatureRef;
      if (hasLoadedPresetRef.current && signature !== last.current) {
        last.current = signature;
        await syncVirtualStackRuntime(stack, stackId);
      }
    }
    await audioWritesRef.current?.drain();
  };

  const applyVirtualStackRuntimeResponse = useCallback((
    response: HoustonApiResponse | null | undefined,
    stackId: 'primary' | 'secondary',
  ) => {
    if (!response?.ok || !Array.isArray(response.virtualStack)) {
      return;
    }

    const loopId: VirtualLoopId = stackId === 'secondary' ? 2 : 1;
    const mixerChannels = mixerStateFromPayload(persistedMixerRef.current).channels;
    const runtimeStack = applyMixerAmpHeadToStack(
      clampPrimaryVirtualStack(hydrateVirtualStack(logicalRuntimeResponseStack(response.virtualStack))),
      loopId,
      mixerChannels,
    );
    const runtimeSignature = JSON.stringify(serialiseVirtualStack(runtimeStack));
    const setTargetStack = stackId === 'secondary' ? setVirtualLoop2Stack : setVirtualStack;
    setTargetStack((prev) => {
      const previousSignature = JSON.stringify(serialiseVirtualStack(clampPrimaryVirtualStack(prev)));
      return previousSignature === runtimeSignature ? prev : runtimeStack;
    });
  }, []);

  const applyAmpStageResponse = useCallback((response: HoustonApiResponse, stackId: RuntimeStackId, instanceId: string, stage: AmpStageId) => {
    const targetRef = stackId === 'secondary' ? virtualLoop2StackRef : virtualStackRef;
    const setTarget = stackId === 'secondary' ? setVirtualLoop2Stack : setVirtualStack;
    const epoch = ampRuntimeEpochRef.current;
    setTarget(current => {
      if (epoch !== ampRuntimeEpochRef.current) return current;
      const next = current.map(amp => {
        if (amp.instanceId !== instanceId) return amp;
        const canonical = runtimeAmpFromResponse(response, amp);
        return canonical ? mergeRuntimeAmpStage(amp, canonical, stage) : amp;
      });
      // Mark the canonical state synchronized before React schedules background sync.
      const signatureRef = stackId === 'secondary' ? lastSecondaryRuntimeSyncSignatureRef : lastPrimaryRuntimeSyncSignatureRef;
      const acknowledged = JSON.parse(virtualStackSyncSignature(next)).find((entry: { instanceId: string }) => entry.instanceId === instanceId);
      if (signatureRef.current && acknowledged) {
        const synchronized = JSON.parse(signatureRef.current);
        signatureRef.current = JSON.stringify(synchronized.map((entry: { instanceId: string; ampStageConfig?: Record<string, unknown> }) =>
          entry.instanceId === instanceId ? { ...entry, ampStageConfig: {
            ...entry.ampStageConfig, ...(stage === 'ir'
              ? { ir: acknowledged.ampStageConfig.ir }
              : { head: acknowledged.ampStageConfig.head, nam: acknowledged.ampStageConfig.nam }),
          } } : entry));
      }
      targetRef.current = next;
      return next;
    });
  }, []);

  const updateVirtualAmpStage = useCallback(async (
    instanceId: string, stage: AmpStageId, updates: Record<string, unknown>, stackId: RuntimeStackId = 'primary',
  ): Promise<HoustonApiResponse | null> => {
    const epoch = ampRuntimeEpochRef.current;
    const key = `${epoch}:${stackId}:${instanceId}:${stage === 'ir' ? 'ir' : 'amp'}`;
    if (ampStageRequestsRef.current.has(key)) return null;
    const token = Symbol(key);
    ampStageRequestsRef.current.set(key, token);
    markTargetedAmpStageUpdate(stackId);
    try {
      const api = await getApiClient();
      if (!api || epoch !== ampRuntimeEpochRef.current) return null;
      const response = await api.setVirtualAmpStageFor(instanceId, stage, updates, stackId);
      if (epoch !== ampRuntimeEpochRef.current || ampStageRequestsRef.current.get(key) !== token) return null;
      if (!response.ok) return response;
      applyAmpStageResponse(response, stackId, instanceId, stage);
      if (stage === 'ir' && updates.modelId) {
        const stack = stackId === 'secondary' ? virtualLoop2StackRef.current : virtualStackRef.current;
        const amp = stack.find(pedal => pedal.instanceId === instanceId);
        const parameters = amp && (runtimeAmpFromResponse(response, amp)?.parameters ?? amp.parameters);
        for (const [key, flat] of Object.entries(FLAT_CAB_TONE)) {
          if (!parameters?.[key]) continue;
          const reset = await api.setVirtualPedalParameterFor(instanceId, key, flat, stackId);
          if (epoch !== ampRuntimeEpochRef.current) return null;
          if (!reset.ok) return reset;
        }
      }
      return response;
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      if (ampStageRequestsRef.current.get(key) === token) ampStageRequestsRef.current.delete(key);
    }
  }, [applyAmpStageResponse, getApiClient, markTargetedAmpStageUpdate]);

  const ensureAmpStage = useCallback(async (loopId: 'loop1' | 'loop2', stage: AmpStageId, updates: Record<string, unknown>): Promise<HoustonApiResponse | null> => {
    const stackId = loopId === 'loop1' ? 'primary' : 'secondary';
    const targetRef = stackId === 'primary' ? virtualStackRef : virtualLoop2StackRef;
    const existing = splitVirtualStack(targetRef.current).ampInStack;
    if (existing?.instanceId) return updateVirtualAmpStage(existing.instanceId, stage, updates, stackId);
    const epoch = ampRuntimeEpochRef.current;
    const key = `${epoch}:${stackId}`;
    if (ampInsertionsRef.current.has(key)) return null;
    ampInsertionsRef.current.add(key);
    const original = targetRef.current;
    try {
      const api = await getApiClient();
      if (!api || epoch !== ampRuntimeEpochRef.current) return null;
      const parts = splitVirtualStack(original);
      const amp = withAmpStageUpdate(buildDefaultAmpInstance(loopId), stage, updates);
      const stack = composeVirtualStack(parts.pedalStack, amp, parts.ampUtilityPedal, parts.inputGate);
      const response = stackId === 'secondary'
        ? await api.syncVirtualStackFor(serialiseVirtualStack(stack), 'secondary')
        : await api.syncVirtualStack(serialiseVirtualStack(stack));
      if (epoch !== ampRuntimeEpochRef.current) return null;
      if (!response.ok) return response;
      if (!Array.isArray(response.virtualStack)) return { ok: false, error: 'Houston did not return the inserted amp stack.' };
      const canonical = clampPrimaryVirtualStack(hydrateVirtualStack(logicalRuntimeResponseStack(response.virtualStack)));
      // Preserve unrelated pedal edits made during insertion.
      let next = canonical;
      if (targetRef.current !== original) {
        const current = splitVirtualStack(targetRef.current);
        const applied = splitVirtualStack(canonical);
        next = composeVirtualStack(current.pedalStack, applied.ampInStack, applied.ampUtilityPedal, current.inputGate);
      }
      const signatureRef = stackId === 'primary' ? lastPrimaryRuntimeSyncSignatureRef : lastSecondaryRuntimeSyncSignatureRef;
      signatureRef.current = virtualStackSyncSignature(canonical);
      targetRef.current = next;
      (stackId === 'primary' ? setVirtualStack : setVirtualLoop2Stack)(next);
      return response;
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
    finally { ampInsertionsRef.current.delete(key); }
  }, [getApiClient, updateVirtualAmpStage]);

  const updateVirtualPedalNamFile = useCallback(async (
    instanceId: string,
    path: string,
    stackId: RuntimeStackId = 'primary',
  ): Promise<HoustonApiResponse | null> => {
    markTargetedAmpStageUpdate(stackId);
    try {
      const api = await getApiClient();
      if (!api) {
        return null;
      }
      const response = await api.setVirtualPedalNamFileFor(instanceId, path, stackId);
      if (!response.ok) {
        console.warn(`${stackId} virtual NAM pedal file sync failed`, response.error ?? 'Unknown error');
        return response;
      }
      applyVirtualStackRuntimeResponse(response, stackId);
      return response;
    } catch (error) {
      console.warn(`${stackId} virtual NAM pedal file sync failed`, error);
      return null;
    }
  }, [applyVirtualStackRuntimeResponse, getApiClient, markTargetedAmpStageUpdate]);

  const refreshVirtualAmpStageStatus = useCallback(async (instanceId: string, stackId: RuntimeStackId = 'primary'): Promise<HoustonApiResponse | null> => {
    const epoch = ampRuntimeEpochRef.current;
    const targetRef = stackId === 'secondary' ? virtualLoop2StackRef : virtualStackRef;
    const original = targetRef.current;
    const parameterSequence = virtualParameterResponseSequenceRef.current;
    try {
      const api = await getApiClient();
      if (!api || epoch !== ampRuntimeEpochRef.current) return null;
      const response = await api.getVirtualAmpStageStatusFor(instanceId, stackId);
      if (epoch !== ampRuntimeEpochRef.current || targetRef.current !== original
        || parameterSequence !== virtualParameterResponseSequenceRef.current
        || [...ampStageRequestsRef.current.keys()].some(key => key.startsWith(`${epoch}:${stackId}:${instanceId}:`))) return null;
      if (response.ok) {
        applyAmpStageResponse(response, stackId, instanceId, 'nam');
        applyAmpStageResponse(response, stackId, instanceId, 'ir');
      }
      return response;
    } catch { return null; }
  }, [applyAmpStageResponse, getApiClient]);

  useEffect(() => {
    if (isApplyingPresetChange || isPresetLoading || !isApiConnected || !hasLoadedPresetRef.current) {
      return;
    }
    if (lastPrimaryRuntimeSyncSignatureRef.current === virtualStackRuntimeSignature) {
      return;
    }

    const timer = window.setTimeout(() => {
      const latestStack = virtualStackRef.current;
      const signature = virtualStackSyncSignature(latestStack);
      if (lastPrimaryRuntimeSyncSignatureRef.current === signature) return;
      lastPrimaryRuntimeSyncSignatureRef.current = signature;
      void syncVirtualStackRuntime(latestStack);
    }, 120);
    stackSyncTimersRef.current.primary = timer;

    return () => {
      window.clearTimeout(timer);
    };
  }, [isApplyingPresetChange, isApiConnected, isPresetLoading, syncVirtualStackRuntime, virtualStackRuntimeSignature]);

  useEffect(() => {
    if (isApplyingPresetChange || isPresetLoading || !isApiConnected || !hasLoadedPresetRef.current) {
      return;
    }
    if (lastSecondaryRuntimeSyncSignatureRef.current === virtualLoop2RuntimeSignature) {
      return;
    }

    const timer = window.setTimeout(() => {
      const latestStack = virtualLoop2StackRef.current;
      const signature = virtualStackSyncSignature(latestStack);
      if (lastSecondaryRuntimeSyncSignatureRef.current === signature) return;
      lastSecondaryRuntimeSyncSignatureRef.current = signature;
      void syncVirtualStackRuntime(latestStack, 'secondary');
    }, 120);
    stackSyncTimersRef.current.secondary = timer;

    return () => {
      window.clearTimeout(timer);
    };
  }, [isApplyingPresetChange, isApiConnected, isPresetLoading, syncVirtualStackRuntime, virtualLoop2RuntimeSignature]);

  const handleDragEnd = (event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    const velocity = info.velocity.y;
    const offset = info.offset.y;
    
    // Determine which state to snap to based on drag distance and velocity
    if (drawerHeight === 0) {
      // From closed - swipe up to open
      if (offset < -45 || velocity < -400) {
        setDrawerHeight(1); // Open to half
      } else {
        drawerPlacementTargetRef.current = null;
        setDrawerPlacementTarget(null);
        setDrawerHeight(0); // Stay closed
      }
    } else {
      // From half - swipe down to close
      if (offset > 45 || velocity > 400) {
        drawerPlacementTargetRef.current = null;
        setDrawerPlacementTarget(null);
        setDrawerHeight(0); // Close
      } else {
        setDrawerHeight(1); // Stay at half
      }
    }
  };

  const createVirtualPedalInstance = useCallback((pedal: Pedal): Pedal => ({
    ...pedal,
    instanceId: `${pedal.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    parameters: { ...(pedal.parameters ?? {}) },
    parameterDefs: pedal.parameterDefs ? pedal.parameterDefs.map((definition) => ({ ...definition })) : undefined,
    metadata: isRecord(pedal.metadata) ? { ...pedal.metadata } : undefined,
  }), []);

  const appendPedalToVirtualStack = useCallback((prev: Pedal[], pedal: Pedal): Pedal[] => {
    if (pedal.type === 'amp') {
      return prev;
    }
    const { ampInStack, ampUtilityPedal, pedalStack, inputGate } = splitVirtualStack(prev);
    if (
      pedalStack.length >= MAX_MOVABLE_VIRTUAL_PEDALS
      || pedalStack.some((existingPedal) => existingPedal.id === pedal.id)
    ) {
      return prev;
    }
    const nextInstance = createVirtualPedalInstance(pedal);
    return clampPrimaryVirtualStack(
      composeVirtualStack([...pedalStack, nextInstance], ampInStack, ampUtilityPedal, inputGate),
    );
  }, [createVirtualPedalInstance]);

  const appendVirtualPedalToLoop = useCallback((loop: VirtualLoopId, pedal: Pedal) => {
    const updateStack = (current: Pedal[]) => appendPedalToVirtualStack(current, pedal);
    if (loop === 1) {
      setVirtualStack(updateStack);
    } else {
      setVirtualLoop2Stack(updateStack);
    }
  }, [appendPedalToVirtualStack]);

  const handleLoopDrawerDrop = useCallback((item: LoopDrawerDragItem, targetBus: BusId, targetIndex: number) => {
    if (!item.pedal || !isLoopAllowedInBus(item.loopId, targetBus)) {
      return;
    }

    const placedPedal = {
      ...item.pedal,
      active: item.pedal.active !== false,
      loopId: item.loopId,
    };
    const placement = placePresetDrawerLoop(
      slotsA,
      slotsB,
      item.loopId,
      placedPedal,
      targetBus,
      targetIndex,
    );
    if (!canCommitPresetDrawerLoopPlacement(
      placement,
      item.loopId,
      targetBus,
      targetIndex,
      isLoopAllowedInBus,
    )) {
      return;
    }

    rememberMainFootswitchSelection(footswitchSlotId(targetBus, targetIndex));
    setDrawerHeight(0);
    setSelectedLoopId(null);
    setSelectedSlotSource(null);
    drawerPlacementTargetRef.current = null;
    setDrawerPlacementTarget(null);

    const { slotsA: nextA, slotsB: nextB } = placement;

    setSlotsA(nextA);
    setSlotsB(nextB);
    sendLoopsFirmware(nextA, nextB);

    if (item.loopId === 'L1') {
      setVirtualSlotPos({ bus: targetBus, index: targetIndex });
    } else if (placement.displaced?.loopId === 'L1' && placement.source) {
      setVirtualSlotPos(placement.source);
    }
  }, [footswitchSlotId, rememberMainFootswitchSelection, sendLoopsFirmware, slotsA, slotsB]);

  const handlePedalRemove = useCallback((index: number) => {
    const nextSlots = [...slotsA];
    nextSlots[index] = null;
    setSlotsA(nextSlots);
    sendLoopsFirmware(nextSlots, slotsB);
  }, [sendLoopsFirmware, slotsA, slotsB]);

  const handlePedalRemoveB = useCallback((index: number) => {
    const nextSlots = [...slotsB];
    nextSlots[index] = null;
    setSlotsB(nextSlots);
    sendLoopsFirmware(slotsA, nextSlots);
  }, [sendLoopsFirmware, slotsA, slotsB]);

  const handleAddParallelBus = useCallback(() => {
    setPathBMode('parallel');
    sendFullFirmwareRoute(virtualLoop1Enabled, virtualLoop2Enabled, slotsA, slotsB, fixedSlots, fixedLoopActiveRef.current, 'parallel');
    rememberMainFootswitchSelection('preset-slot-B-0');
  }, [busInputRouting, fixedSlots, rememberMainFootswitchSelection, sendFullFirmwareRoute, slotsA, slotsB, virtualLoop1Enabled, virtualLoop2Enabled, virtualPositions]);

  const handlePathBModeChange = useCallback((mode: 'dry' | 'parallel') => {
    if (recorderEnabled) return;
    if (mode === pathBMode) return;
    const isDry = mode === 'dry';
    // Loops moved onto A while B was dry must not be restored twice.
    const restoredSlots = (parkedBusB?.slots ?? [null, null, null]).map((pedal) => (
      pedal && slotsA.some((active) => active?.loopId === pedal.loopId) ? null : pedal
    ));
    const nextSlots = isDry ? [null, null, null] : restoredSlots;
    const nextLoop1 = isDry
      ? virtualLoop1Enabled && !virtualPositions[1]?.startsWith('B-')
      : virtualLoop1Enabled || Boolean(parkedBusB?.loop1Enabled && virtualPositions[1]?.startsWith('B-'));
    const nextLoop2 = isDry
      ? virtualLoop2Enabled && !virtualPositions[2]?.startsWith('B-')
      : virtualLoop2Enabled || Boolean(parkedBusB?.loop2Enabled && virtualPositions[2]?.startsWith('B-'));
    const nextInputs = isDry ? { ...busInputRouting, B: busInputRouting.A } : busInputRouting;
    const nextOutputs: Record<BusId, OutputChannel> = isDry ? { A: 'MIX', B: 'MIX' } : busOutputRouting;
    setParkedBusB(isDry ? { slots: slotsB, loop1Enabled: virtualLoop1Enabled, loop2Enabled: virtualLoop2Enabled } : null);
    setSlotsB(nextSlots);
    setPathBMode(mode);
    setVirtualLoop1Enabled(nextLoop1);
    setVirtualLoop2Enabled(nextLoop2);
    setBusInputRouting(nextInputs);
    setBusOutputRouting(nextOutputs);
    setBusesSwapped(nextOutputs.A === 2 && nextOutputs.B === 1);
    setSelectedLoopId(null);
    setSelectedSlotSource(null);
    drawerPlacementTargetRef.current = null;
    setDrawerPlacementTarget(null);
    setDrawerHeight(0);
    sendFullFirmwareRoute(nextLoop1, nextLoop2, slotsA, nextSlots, fixedSlots, fixedLoopActiveRef.current, mode, nextInputs, nextOutputs);
    rememberMainFootswitchSelection(`preset-bus-b-${mode}`);
  }, [recorderEnabled, busInputRouting, busOutputRouting, fixedSlots, parkedBusB, pathBMode, rememberMainFootswitchSelection, sendFullFirmwareRoute, slotsA, slotsB, virtualLoop1Enabled, virtualLoop2Enabled, virtualPositions]);

  const handleRemoveParallelBus = useCallback(() => {
    if (recorderEnabled) return;
    const nextSlotsB = [null, null, null];
    const nextLoop1Enabled = virtualLoop1Enabled && !virtualPositions[1]?.startsWith('B-');
    const nextLoop2Enabled = virtualLoop2Enabled && !virtualPositions[2]?.startsWith('B-');
    setSlotsB(nextSlotsB);
    setParkedBusB(null);
    setPathBMode('choose');
    const nextOutputs: Record<BusId, OutputChannel> = { A: 'MIX', B: 'MIX' };
    const nextFixedActive = fixedLoopActiveRef.current;
    setBusOutputRouting(nextOutputs);
    setBusesSwapped(false);
    commitFixedLoopActive(nextFixedActive);
    setVirtualLoop1Enabled(nextLoop1Enabled);
    setVirtualLoop2Enabled(nextLoop2Enabled);
    setShowRemoveParallelBus(false);
    setSelectedLoopId(null);
    setSelectedSlotSource(null);
    drawerPlacementTargetRef.current = null;
    setDrawerPlacementTarget(null);
    setDrawerHeight(0);
    sendFullFirmwareRoute(nextLoop1Enabled, nextLoop2Enabled, slotsA, nextSlotsB, fixedSlots, nextFixedActive, 'choose', busInputRouting, nextOutputs);
    rememberMainFootswitchSelection('preset-add-parallel-bus');
  }, [recorderEnabled, busInputRouting, commitFixedLoopActive, fixedSlots, rememberMainFootswitchSelection, sendFullFirmwareRoute, slotsA, slotsB, virtualLoop1Enabled, virtualLoop2Enabled, virtualPositions]);

  const requestRemoveParallelBus = useCallback(() => {
    if (recorderEnabled) return;
    if (slotsB.some(Boolean) || parkedBusB?.slots.some(Boolean)) {
      setShowRemoveParallelBus(true);
    } else {
      handleRemoveParallelBus();
    }
  }, [handleRemoveParallelBus, parkedBusB, recorderEnabled, slotsB]);

  const handleToggleBypassBusA = useCallback((index: number) => {
    const target = slotsA[index];
    if (!target) {
      return;
    }
    const nextActive = target.active === false;
    const nextSlots = [...slotsA];
    nextSlots[index] = {
      ...target,
      active: nextActive,
    };
    setSlotsA(nextSlots);
    setLoopDrawerItems((current) => current.map((item) => (
      item.loopId === target.loopId && item.pedal
        ? { ...item, pedal: { ...item.pedal, active: nextActive } }
        : item
    )));
    sendLoopsFirmware(nextSlots, slotsB);
  }, [sendLoopsFirmware, slotsA, slotsB]);

  const handleToggleBypassBusB = useCallback((index: number) => {
    const target = slotsB[index];
    if (!target) {
      return;
    }
    const nextActive = target.active === false;
    const nextSlots = [...slotsB];
    nextSlots[index] = {
      ...target,
      active: nextActive,
    };
    setSlotsB(nextSlots);
    setLoopDrawerItems((current) => current.map((item) => (
      item.loopId === target.loopId && item.pedal
        ? { ...item, pedal: { ...item.pedal, active: nextActive } }
        : item
    )));
    sendLoopsFirmware(slotsA, nextSlots);
  }, [sendLoopsFirmware, slotsA, slotsB]);

  const handleToggleBypassFixed = useCallback((index: number) => {
    const target = fixedSlots[index];
    if (!target) {
      return;
    }
    const nextFixedLoopActive: [boolean, boolean] = [...fixedLoopActiveRef.current];
    nextFixedLoopActive[index] = !nextFixedLoopActive[index];
    const nextFixedSlots = [...fixedSlots];
    nextFixedSlots[index] = {
      ...target,
      active: nextFixedLoopActive[index],
    };
    commitFixedLoopActive(nextFixedLoopActive);
    sendLoopsFirmware(slotsA, slotsB, nextFixedSlots, nextFixedLoopActive);
  }, [commitFixedLoopActive, fixedSlots, sendLoopsFirmware, slotsA, slotsB]);

  // Slot-to-slot drop handler for Bus A
  const handleSlotDropA = useCallback((item: SlotDragItem, targetIndex: number) => {
    const { sourceBus, sourceIndex, ...pedalData } = item;
    const pedal = pedalData as Pedal;

    if (!isLoopAllowedInBus(pedal.loopId, 'A')) {
      return;
    }

    if (sourceBus === 'A') {
      // Same bus placement mirrors My Pedalboard's slot swap.
      const nextA = swapPresetSlots(slotsA, sourceIndex, targetIndex);
      setSlotsA(nextA);
      sendLoopsFirmware(nextA, slotsB);
    } else {
      // Cross-bus: swap the two slots between buses
      const targetPedal = slotsA[targetIndex];
      const nextA = [...slotsA];
      const nextB = [...slotsB];
      nextA[targetIndex] = pedal;
      nextB[sourceIndex] = targetPedal;
      setSlotsA(nextA);
      setSlotsB(nextB);
      sendLoopsFirmware(nextA, nextB);
    }
  }, [sendLoopsFirmware, slotsA, slotsB]);

  // Slot-to-slot drop handler for Bus B
  const handleSlotDropB = useCallback((item: SlotDragItem, targetIndex: number) => {
    const { sourceBus, sourceIndex, ...pedalData } = item;
    const pedal = pedalData as Pedal;

    if (!isLoopAllowedInBus(pedal.loopId, 'B')) {
      return;
    }

    if (sourceBus === 'B') {
      // Same bus placement mirrors My Pedalboard's slot swap.
      const nextB = swapPresetSlots(slotsB, sourceIndex, targetIndex);
      setSlotsB(nextB);
      sendLoopsFirmware(slotsA, nextB);
    } else {
      // Cross-bus: swap the two slots between buses
      const targetPedal = slotsB[targetIndex];
      const nextA = [...slotsA];
      const nextB = [...slotsB];
      nextB[targetIndex] = pedal;
      nextA[sourceIndex] = targetPedal;
      setSlotsB(nextB);
      setSlotsA(nextA);
      sendLoopsFirmware(nextA, nextB);
    }
  }, [sendLoopsFirmware, slotsA, slotsB]);

  const handleSlotActivation = useCallback((targetBus: BusId, targetIndex: number) => {
    const targetPedal = targetBus === 'A' ? slotsA[targetIndex] : slotsB[targetIndex];
    if (selectedSlotSource) {
      if (selectedSlotSource.bus === targetBus && selectedSlotSource.index === targetIndex) {
        setSelectedSlotSource(null);
        return;
      }
      const sourcePedal = selectedSlotSource.bus === 'A'
        ? slotsA[selectedSlotSource.index]
        : slotsB[selectedSlotSource.index];
      if (!sourcePedal) {
        setSelectedSlotSource(null);
        return;
      }
      if (
        selectedSlotSource.bus !== targetBus
        && targetPedal
        && !isLoopAllowedInBus(targetPedal.loopId, selectedSlotSource.bus)
      ) {
        return;
      }
      const item: SlotDragItem = {
        ...sourcePedal,
        sourceBus: selectedSlotSource.bus,
        sourceIndex: selectedSlotSource.index,
      };
      if (targetBus === 'A') {
        handleSlotDropA(item, targetIndex);
      } else {
        handleSlotDropB(item, targetIndex);
      }
      setSelectedSlotSource(null);
      rememberMainFootswitchSelection(footswitchSlotId(targetBus, targetIndex));
      return;
    }

    if (!selectedLoopId) {
      if (targetPedal) {
        setSelectedSlotSource({ bus: targetBus, index: targetIndex });
        setDrawerPlacementTarget(null);
        setDrawerHeight(0);
        rememberMainFootswitchSelection(footswitchSlotId(targetBus, targetIndex));
      } else {
        rememberMainFootswitchSelection(footswitchSlotId(targetBus, targetIndex));
        const placementTarget = { bus: targetBus, index: targetIndex };
        drawerPlacementTargetRef.current = placementTarget;
        setDrawerPlacementTarget(placementTarget);
        setPedalDrawerTab('physical');
        setPedalDrawerCategory('all');
        setDrawerHeight(1);
      }
      return;
    }

    const selectedLoop = loopDrawerDisplayItems.find((item) => item.loopId === selectedLoopId);
    if (!selectedLoop) {
      setSelectedLoopId(null);
      return;
    }

    if (!isLoopAllowedInBus(selectedLoop.loopId, targetBus)) {
      return;
    }

    handleLoopDrawerDrop(
      {
        loopId: selectedLoop.loopId,
        pedal: selectedLoop.pedal ? { ...selectedLoop.pedal, loopId: selectedLoop.loopId } : null,
      },
      targetBus,
      targetIndex,
    );
  }, [
    footswitchSlotId,
    handleLoopDrawerDrop,
    handleSlotDropA,
    handleSlotDropB,
    loopDrawerDisplayItems,
    rememberMainFootswitchSelection,
    selectedLoopId,
    selectedSlotSource,
    slotsA,
    slotsB,
  ]);

  const canDropPresetPointerItem = useCallback((
    drag: PresetPointerDragItem,
    target: PresetPointerDropLocation,
  ) => {
    if (target.kind === 'remove') return drag.kind === 'slot';
    if (drag.kind === 'virtual-loop') {
      const loopId = `L${drag.loop}`;
      drag = {
        kind: 'drawer',
        sourceKey: drag.sourceKey,
        label: drag.label,
        item: {
          loopId,
          pedal: [...slotsA, ...slotsB].find((pedal) => pedal?.loopId === loopId)
            ?? buildVirtualRouteAnchor(drag.loop),
        },
      };
    }
    if (drag.kind === 'virtual-library') {
      if (target.kind !== 'virtual-loop') {
        return false;
      }
      const hasInsertion = target.loop === 1 ? virtualLoop1Available : virtualLoop2Available;
      const targetStack = target.loop === 1 ? virtualStack : virtualLoop2Stack;
      const { pedalStack } = splitVirtualStack(targetStack);
      return hasInsertion
        && pedalStack.length < MAX_MOVABLE_VIRTUAL_PEDALS
        && !pedalStack.some((pedal) => pedal.id === drag.pedal.id);
    }
    if (target.kind !== 'hardware') {
      return false;
    }
    const draggedLoopId = physicalLoopIdForPresetDrag(drag);
    if (!draggedLoopId || !isLoopAllowedInBus(draggedLoopId, target.bus)) {
      return false;
    }
    if (
      drag.kind === 'slot' &&
      drag.item.sourceBus === target.bus &&
      drag.item.sourceIndex === target.index
    ) {
      return false;
    }
    if (drag.kind === 'slot' && drag.item.sourceBus !== target.bus) {
      const displacedPedal = target.bus === 'A' ? slotsA[target.index] : slotsB[target.index];
      if (displacedPedal && !isLoopAllowedInBus(displacedPedal.loopId, drag.item.sourceBus)) {
        return false;
      }
    }
    if (drag.kind === 'drawer') {
      const placement = placePresetDrawerLoop(
        slotsA,
        slotsB,
        drag.item.loopId,
        drag.item.pedal,
        target.bus,
        target.index,
      );
      if (!canCommitPresetDrawerLoopPlacement(
        placement,
        drag.item.loopId,
        target.bus,
        target.index,
        isLoopAllowedInBus,
      )) {
        return false;
      }
    }
    return true;
  }, [virtualLoop1Available, virtualLoop2Available, slotsA, slotsB, virtualLoop2Stack, virtualStack]);

  const handlePresetPointerDrop = useCallback((
    drag: PresetPointerDragItem,
    target: PresetPointerDropLocation,
  ) => {
    if (target.kind === 'remove') {
      if (drag.kind === 'slot') (drag.item.sourceBus === 'A' ? handlePedalRemove : handlePedalRemoveB)(drag.item.sourceIndex);
      return;
    }
    if (drag.kind === 'virtual-loop') {
      const loopId = `L${drag.loop}`;
      drag = {
        kind: 'drawer',
        sourceKey: drag.sourceKey,
        label: drag.label,
        item: {
          loopId,
          pedal: [...slotsA, ...slotsB].find((pedal) => pedal?.loopId === loopId)
            ?? buildVirtualRouteAnchor(drag.loop),
        },
      };
    }
    if (drag.kind === 'virtual-library') {
      if (target.kind === 'virtual-loop') {
        appendVirtualPedalToLoop(target.loop, drag.pedal);
      }
      return;
    }
    if (target.kind !== 'hardware') {
      return;
    }
    if (drag.kind === 'drawer') {
      handleLoopDrawerDrop(drag.item, target.bus, target.index);
      return;
    }
    if (target.bus === 'A') {
      handleSlotDropA(drag.item, target.index);
    } else {
      handleSlotDropB(drag.item, target.index);
    }
  }, [appendVirtualPedalToLoop, handleLoopDrawerDrop, handleSlotDropA, handleSlotDropB, handlePedalRemove, handlePedalRemoveB, slotsA, slotsB]);

  const { activeDrag: activePresetPointerDrag, beginDrag: beginPresetPointerDrag } = usePresetPointerDrag({
    canDrop: canDropPresetPointerItem,
    onDrop: handlePresetPointerDrop,
    onRejectedDrop: (drag, target) => {
      const loopId = physicalLoopIdForPresetDrag(drag);
      if (target.kind === 'hardware' && target.bus === 'B' && loopId && !isLoopAllowedInBus(loopId, 'B')) {
        setShowParallelLoopWarning(true);
      }
    },
    onDragStart: () => {
      setSelectedLoopId(null);
      setSelectedSlotSource(null);
      drawerPlacementTargetRef.current = null;
      setDrawerPlacementTarget(null);
      setDrawerHeight(0);
    },
  });

  const loopLocations = new Map<string, string>();
  slotsA.forEach((pedal, index) => {
    if (pedal?.loopId) {
      loopLocations.set(pedal.loopId, `A${index + 1}`);
    }
  });
  slotsB.forEach((pedal, index) => {
    if (pedal?.loopId) {
      loopLocations.set(pedal.loopId, `B${index + 1}`);
    }
  });

  const handleNameEdit = () => {
    setIsEditingName(false);
  };

  const handleBackClick = useCallback(async () => {
    if (editorExitPendingRef.current || isApplyingPresetChange || switchingSnapshot.current || bankSaving.current) return;
    if (!isPresetHydrated) {
      editorExitPendingRef.current = true;
      await audioWritesRef.current?.drain();
      onBack({ restorePreviousRuntime: true });
      return;
    }

    // Loading establishes the baseline signature. Until it is available, err
    // on the side of preserving a possible edit made while loading.
    const hasUnsavedChanges = editorVariant === 'virtual-only'
      ? hasBankChanges()
      : initialPresetSignatureRef.current !== presetRuntimeSignature;
    if (!hasUnsavedChanges) {
      editorExitPendingRef.current = true;
      await flushEditorAudioRef.current?.();
      const switchedSnapshot = editorVariant === 'virtual-only' &&
        (Boolean(bankNavigationPath) || firstBankSnapshotId.current !== activeBankId);
      onBack({ restorePreviousRuntime: switchedSnapshot || audioWritesRef.current?.confirmed === false });
      return;
    }

    setExitPromptError('');
    setShowExitPrompt(true);
  }, [activeBankId, bankNavigationPath, editorVariant, hasBankChanges, isApplyingPresetChange, isPresetHydrated, onBack, presetRuntimeSignature]);

  const openBankSnapshot = useCallback((path: string) => {
    setPendingBankNavigationPath(undefined);
    setIsPresetLoading(true);
    setBankNavigationPath(path);
  }, []);

  const handleDiscardAndExit = useCallback(async () => {
    if (editorExitPendingRef.current) return;
    editorExitPendingRef.current = true;
    setShowExitPrompt(false);
    setPendingNamMode(undefined);
    setExitPromptError('');
    for (const timer of Object.values(stackSyncTimersRef.current)) window.clearTimeout(timer);
    stackSyncTimersRef.current = {};
    await controlOutputSyncRef.current;
    await eqSoloSyncRef.current;
    await splitWrites.current.tail;
    await audioWritesRef.current?.drain();
    if (pendingBankNavigationPath) openBankSnapshot(pendingBankNavigationPath);
    else onBack({ restorePreviousRuntime: true, ...(pendingNamMode && { namMode: pendingNamMode }) });
  }, [onBack, openBankSnapshot, pendingNamMode, pendingBankNavigationPath]);

  const handleSaveAndExit = useCallback(async () => {
    if (editorExitPendingRef.current) return;
    const trimmedName = presetName.trim();
    if (editorVariant !== 'virtual-only' && !trimmedName) {
      setExitPromptError('Please enter a preset name before saving.');
      return;
    }
    if (trimmedName.length > MAX_PRESET_NAME_LENGTH) {
      setExitPromptError(`Preset names are limited to ${MAX_PRESET_NAME_LENGTH} characters. Shorten the name before saving.`);
      return;
    }
    if (editorVariant !== 'virtual-only' && isDefaultPresetName(trimmedName)) {
      setExitPromptError(`Please rename this preset before saving. "${DEFAULT_PRESET_NAME}" is reserved.`);
      return;
    }

    editorExitPendingRef.current = true;
    setExitPromptError('');
    const result = await savePresetNow({
      successStatus: 'Preset saved',
      showBusy: true,
      requireCustomName: true,
      notifyPresetSaved: !pendingBankNavigationPath,
    });
    if (!result.ok) {
      editorExitPendingRef.current = false;
      setExitPromptError(result.error ?? 'Unable to save preset. Please try again.');
      return;
    }

    setShowExitPrompt(false);
    setPendingNamMode(undefined);
    if (pendingBankNavigationPath) openBankSnapshot(pendingBankNavigationPath);
    else onBack({ restorePreviousRuntime: false, ...(pendingNamMode && { namMode: pendingNamMode }) });
  }, [editorVariant, onBack, openBankSnapshot, pendingNamMode, pendingBankNavigationPath, presetName, savePresetNow]);

  const canSaveFromExitPrompt = Boolean(presetName.trim()) && !isDefaultPresetName(presetName);

  const activePedalForEditing = editingPedalLocation
    ? (editingPedalLocation.bus === 'A' ? slotsA[editingPedalLocation.index] : slotsB[editingPedalLocation.index])
    : null;

  const updateActivePedalParameter = useCallback((paramName: string, value: number) => {
    if (!editingPedalLocation) {
      return;
    }

    const nextValue = Math.max(0, Math.min(1, value));
    if (editingPedalLocation.bus === 'A') {
      setSlotsA((prev) => prev.map((pedal, index) => {
        if (index !== editingPedalLocation.index || !pedal) {
          return pedal;
        }
        return {
          ...pedal,
          parameters: {
            ...(pedal.parameters ?? {}),
            [paramName]: nextValue,
          },
        };
      }));
      return;
    }

    setSlotsB((prev) => prev.map((pedal, index) => {
      if (index !== editingPedalLocation.index || !pedal) {
        return pedal;
      }
      return {
        ...pedal,
        parameters: {
          ...(pedal.parameters ?? {}),
          [paramName]: nextValue,
        },
      };
    }));
  }, [editingPedalLocation]);

  const updateVirtualPedalParameter = useCallback(async (
    instanceId: string,
    paramName: string,
    value: number,
    stackId: 'primary' | 'secondary' = 'primary',
    interaction?: { interactionId: string; sequence: number },
  ) => {
    const epoch = ampRuntimeEpochRef.current;
    const responseKey = `${stackId}:${instanceId}:${paramName}`;
    virtualParameterResponseSequenceRef.current += 1;
    const responseVersion = virtualParameterResponseSequenceRef.current;
    virtualParameterResponseVersionsRef.current[responseKey] = responseVersion;
    try {
      const api = await getApiClient();
      if (!api || epoch !== ampRuntimeEpochRef.current) {
        return;
      }
      const response = stackId === 'secondary'
        ? await api.setVirtualPedalParameterFor(
            instanceId,
            paramName,
            value,
            'secondary',
            interaction?.interactionId,
            interaction?.sequence,
          )
        : await api.setVirtualPedalParameter(
            instanceId,
            paramName,
            value,
            interaction?.interactionId,
            interaction?.sequence,
          );
      if (epoch !== ampRuntimeEpochRef.current || virtualParameterResponseVersionsRef.current[responseKey] !== responseVersion) {
        return;
      }
      if (!response.ok) {
        console.warn(`${stackId} virtual parameter sync failed`, response.error ?? 'Unknown error');
        return;
      }

      const setTargetStack = stackId === 'secondary' ? setVirtualLoop2Stack : setVirtualStack;
      if (Array.isArray(response.virtualStack)) {
        setTargetStack(prev => prev.map(pedal => {
          if (pedal.instanceId !== instanceId) return pedal;
          if (paramName.startsWith('amp_model.') && !paramName.startsWith(`amp_model.${normaliseStageConfig(pedal.metadata).head.modelId}.`)) return pedal;
          const canonical = runtimeAmpFromResponse(response, pedal);
          const acknowledged = canonical?.parameters?.[paramName] ?? value;
          return pedal.type === 'amp' ? withAmpParameterValue(pedal, paramName, acknowledged)
            : { ...pedal, parameters: { ...pedal.parameters, [paramName]: acknowledged } };
        }));
        return;
      }

      if (typeof response.value === 'number') {
        const updateStack = (prev: Pedal[]) => {
          let changed = false;
          const next = prev.map((pedal) => {
            if (pedal.instanceId !== instanceId || pedal.parameters?.[paramName] === response.value) {
              return pedal;
            }
            changed = true;
            if (pedal.type === 'amp') return withAmpParameterValue(pedal, paramName, response.value as number);
            return {
              ...pedal,
              parameters: {
                ...(pedal.parameters ?? {}),
                [paramName]: response.value as number,
              },
            };
          });
          return changed ? next : prev;
        };
        setTargetStack(updateStack);
      }
    } catch (error) {
      console.warn(`${stackId} virtual parameter sync failed`, error);
    }
  }, [getApiClient]);

  const previewVirtualPedalParameter = useCallback((
    virtualLoop: VirtualLoopId,
    instanceId: string,
    paramName: string,
    value: number,
    interactionId: string,
    sequence: number,
  ) => {
    const epoch = ampRuntimeEpochRef.current;
    const stackId = virtualLoop === 2 ? 'secondary' : 'primary';
    const responseKey = `${stackId}:${instanceId}:${paramName}`;
    virtualParameterInteractionsRef.current[responseKey] = {
      interactionId,
      sequence,
    };
    // Invalidate any older acknowledged commit before its response can
    // overwrite the local preview for this control.
    virtualParameterResponseSequenceRef.current += 1;
    virtualParameterResponseVersionsRef.current[responseKey] = virtualParameterResponseSequenceRef.current;
    const dispatch = (api: HoustonApi | null) => {
      if (epoch !== ampRuntimeEpochRef.current) return;
      api?.previewVirtualPedalParameter(
        virtualLoop,
        instanceId,
        paramName,
        value,
        interactionId,
        sequence,
      );
    };
    if (apiClientRef.current) {
      dispatch(apiClientRef.current);
      return;
    }
    void getApiClient().then(dispatch).catch(() => undefined);
  }, [getApiClient]);

  const updateVirtualExpressionAssignment = useCallback((
    stackId: RuntimeStackId,
    instanceId: string,
    paramName: string,
    expressionAssignment: ParameterExpressionAssignment | null,
    additional?: Parameters<typeof withParameterExpressionAssignment>[3],
  ) => {
    const updateStack = (stack: Pedal[]) => stack.map((pedal) => (
      pedal.instanceId === instanceId
        ? {
            ...pedal,
            metadata: withParameterExpressionAssignment(
              pedal.metadata,
              paramName,
              expressionAssignment,
              additional,
            ),
          }
        : pedal
    ));
    const nextPrimary = stackId === 'primary' ? updateStack(virtualStack) : virtualStack;
    const nextSecondary = stackId === 'secondary' ? updateStack(virtualLoop2Stack) : virtualLoop2Stack;
    if (stackId === 'primary') {
      setVirtualStack(nextPrimary);
    } else {
      setVirtualLoop2Stack(nextSecondary);
    }

    const mixerAssignments = mixerStateFromPayload(
      persistedMixerRef.current,
    ).expressionAssignments;
    void getApiClient()
      .then((api) => api?.setRuntimeExpressionAssignments({
        primary: serialiseVirtualStack(nextPrimary),
        secondary: serialiseVirtualStack(nextSecondary),
      }, mixerAssignments))
      .catch((error) => console.warn('Expression assignment sync failed', error));
  }, [getApiClient, virtualLoop2Stack, virtualStack]);

  const setEqBusSolo = useCallback((loopId: 'loop1' | 'loop2', enabled: boolean): Promise<void> => {
    const run = async () => {
      const api = await getApiClient();
      if (!api) throw new Error('Houston backend is unavailable.');

      const targetStripId = loopId === 'loop1' ? 'bus-a-gain' : 'bus-b-gain';
      const otherStripId = loopId === 'loop1' ? 'bus-b-gain' : 'bus-a-gain';

      if (enabled) {
        const mixer = mixerStateFromPayload(persistedMixerRef.current);
        const otherStrip = MIXER_STRIPS.find((candidate) => candidate.id === otherStripId);
        eqSoloRestoreRef.current = [{
          stripId: otherStripId,
          muted: Boolean(otherStrip && mixer.channels[otherStrip.sourceIndex]?.mute),
        }];
      }

      const response = await api.setMixerStripSolo(targetStripId, enabled);
      if (!response.ok) {
        if (enabled) eqSoloRestoreRef.current = null;
        throw new Error(response.error || `Could not ${enabled ? 'solo' : 'release'} ${targetStripId}.`);
      }

      if (!enabled) {
        const restore = eqSoloRestoreRef.current;
        eqSoloRestoreRef.current = null;
        const originallyMuted = restore?.find((state) => state.stripId === otherStripId)?.muted;
        if (originallyMuted) {
          const restoreResponse = await api.setMixerStripMute(otherStripId, true);
          if (!restoreResponse.ok) {
            throw new Error(restoreResponse.error || `Could not restore ${otherStripId}.`);
          }
        }
        // Solo can also have been selected in the shared mixer. Releasing it
        // from the VLE must update that snapshot as well as the hardware.
        commitPersistedMixer(current => {
          const mixer = mixerStateFromPayload(current);
          const target = MIXER_STRIPS.find(strip => strip.id === targetStripId);
          if (!target || !mixer.channels[target.sourceIndex]?.solo) return current;
          const other = MIXER_STRIPS.find(strip => strip.id === otherStripId);
          return mixerPayloadFromState({ ...mixer, channels: mixer.channels.map((channel, index) => ({
            ...channel, solo: false,
            mute: index === other?.sourceIndex ? Boolean(originallyMuted) : channel.mute,
          })) }, {
            name: typeof current.name === 'string' ? current.name : 'Preset Mixer',
            metadata: isRecord(current.metadata) ? current.metadata : {},
          });
        });
      }
      eqSoloLoopRef.current = enabled ? loopId : null;
      setEqSoloLoop(eqSoloLoopRef.current);
    };

    const operation = eqSoloSyncRef.current.catch(() => undefined).then(run);
    eqSoloSyncRef.current = operation.catch(() => undefined);
    return operation;
  }, [commitPersistedMixer, getApiClient]);

  const updateVirtualPedalEnabled = useCallback(async (
    instanceId: string,
    enabled: boolean,
    stackId: 'primary' | 'secondary' = 'primary',
  ) => {
    const epoch = ampRuntimeEpochRef.current;
    const key = `${epoch}:${stackId}:${instanceId}`;
    const token = Symbol(key);
    pedalBypassRequestsRef.current.set(key, token);
    const isCurrent = () => epoch === ampRuntimeEpochRef.current && pedalBypassRequestsRef.current.get(key) === token;
    const signatureRef = stackId === 'secondary'
      ? lastSecondaryRuntimeSyncSignatureRef : lastPrimaryRuntimeSyncSignatureRef;
    const targetRef = stackId === 'secondary' ? virtualLoop2StackRef : virtualStackRef;
    const setTarget = stackId === 'secondary' ? setVirtualLoop2Stack : setVirtualStack;
    const previousEnabled = targetRef.current.find(pedal => pedal.instanceId === instanceId)?.enabled !== false;
    const markEnabled = (value: boolean) => {
      if (!signatureRef.current) return;
      const baseline = JSON.parse(signatureRef.current) as Array<{ instanceId: string; enabled: boolean }>;
      signatureRef.current = JSON.stringify(baseline.map(entry => entry.instanceId === instanceId ? { ...entry, enabled: value } : entry));
    };
    // Bypass uses targeted writes, including while a slow response is pending.
    // Advance only this field so the 120ms structure timer cannot reload the chain.
    markEnabled(enabled);
    const rollback = () => {
      if (!isCurrent()) return;
      markEnabled(previousEnabled);
      setTarget(current => current.map(pedal => pedal.instanceId === instanceId ? { ...pedal, enabled: previousEnabled } : pedal));
    };
    try {
      const api = await getApiClient();
      if (!isCurrent()) return;
      if (!api) { rollback(); return; }
      const response = stackId === 'secondary'
        ? await api.setVirtualPedalEnabledFor(instanceId, enabled, 'secondary')
        : await api.setVirtualPedalEnabled(instanceId, enabled);
      if (!isCurrent()) return;
      if (!response.ok) {
        rollback();
        console.warn(`${stackId} virtual pedal toggle sync failed`, response.error ?? 'Unknown error');
        return;
      }

      if (typeof response.enabled === 'boolean') {
        // The targeted toggle already changed this pedal. Advance just that
        // acknowledged field, keeping any unrelated pending structure dirty.
        markEnabled(response.enabled);
        const updateStack = (prev: Pedal[]) => prev.map((pedal) => (
          pedal.instanceId !== instanceId
            ? pedal
            : { ...pedal, enabled: response.enabled as boolean }
        ));
        if (stackId === 'secondary') {
          setVirtualLoop2Stack(updateStack);
        } else {
          setVirtualStack(updateStack);
        }
        return;
      }

      // Compatibility fallback for older servers which did not return the
      // targeted enabled delta. A modern toggle response must never replace
      // unrelated pedals with a full (and potentially older) stack snapshot.
      if (Array.isArray(response.virtualStack)) {
        applyVirtualStackRuntimeResponse(response, stackId);
      }
    } catch (error) {
      rollback();
      console.warn(`${stackId} virtual pedal toggle sync failed`, error);
    } finally {
      if (pedalBypassRequestsRef.current.get(key) === token) pedalBypassRequestsRef.current.delete(key);
    }
  }, [applyVirtualStackRuntimeResponse, getApiClient]);

  const handleLoop1VirtualPedalEnabled = useCallback((instanceId: string, enabled: boolean) => {
    setVirtualStack((prev) => prev.map((pedal) => (
      pedal.instanceId !== instanceId
        ? pedal
        : { ...pedal, enabled }
    )));
    void updateVirtualPedalEnabled(instanceId, enabled);
  }, [updateVirtualPedalEnabled]);

  const handleLoop2VirtualPedalEnabled = useCallback((instanceId: string, enabled: boolean) => {
    setVirtualLoop2Stack((prev) => prev.map((pedal) => (
      pedal.instanceId !== instanceId
        ? pedal
        : { ...pedal, enabled }
    )));
    void updateVirtualPedalEnabled(instanceId, enabled, 'secondary');
  }, [updateVirtualPedalEnabled]);

  // Audition solo is temporary. Mixer edits may change other controls while
  // it is active; saving those edits must not bake its inverse mute into a preset.
  const withoutEditorSolo = useCallback((state: MixerStateSnapshot): MixerStateSnapshot => {
    const restore = eqSoloRestoreRef.current;
    if (!restore || !eqSoloLoopRef.current) return state;
    return { ...state, channels: state.channels.map((channel, index) => {
      if (!channel.bus) return channel;
      const original = restore.find(entry => entry.stripId === MIXER_STRIPS[index].id);
      return { ...channel, solo: false, mute: original?.muted ?? channel.mute };
    }) };
  }, []);

  const commitMixerSnapshot = useCallback((state: MixerStateSnapshot) => {
    const soloBus = state.channels.find(channel => channel.solo && channel.bus);
    const nextSoloLoop = soloBus?.bus === 'BUSA' ? 'loop1' : soloBus?.bus === 'BUSB' ? 'loop2' : null;
    if (nextSoloLoop !== eqSoloLoopRef.current) eqSoloRestoreRef.current = null;
    eqSoloLoopRef.current = nextSoloLoop;
    setEqSoloLoop(nextSoloLoop);
    state = withoutEditorSolo(state);
    const nextVirtualLoop1Enabled = virtualLoop1Available
      && (recorderEnabled || virtualLoopEnabledFromMixerChannels(state.channels, 1));
    const nextVirtualLoop2Enabled = virtualLoop2Available
      && (recorderEnabled || virtualLoopEnabledFromMixerChannels(state.channels, 2));
    const channels = updateVirtualLoopMuteInMixerChannels(
      updateVirtualLoopMuteInMixerChannels(state.channels, 1, nextVirtualLoop1Enabled),
      2,
      nextVirtualLoop2Enabled,
    );
    virtualLoopEnabledRef.current = {
      1: nextVirtualLoop1Enabled,
      2: nextVirtualLoop2Enabled,
    };
    setVirtualLoop1Enabled(nextVirtualLoop1Enabled);
    setVirtualLoop2Enabled(nextVirtualLoop2Enabled);
    setVirtualStack((current) => applyMixerAmpHeadToStack(current, 1, channels));
    setVirtualLoop2Stack((current) => applyMixerAmpHeadToStack(current, 2, channels));
    commitPersistedMixer((current) => mixerPayloadFromState({ ...state, channels }, {
      name: `${presetName.trim() || DEFAULT_PRESET_NAME} Mixer`,
      metadata: isRecord(current.metadata) ? current.metadata : {},
    }));
  }, [
    withoutEditorSolo,
    recorderEnabled,
    commitPersistedMixer,
    presetName,
    virtualLoop1Available,
    virtualLoop2Available,
  ]);

  const commitVirtualLoopEnabled = useCallback((loop: VirtualLoopId, enabled: boolean) => {
    const resolvedEnabled = enabled && (loop === 1 ? virtualLoop1Available : virtualLoop2Available);
    virtualLoopEnabledRef.current[loop] = resolvedEnabled;
    if (loop === 1) {
      setVirtualLoop1Enabled(resolvedEnabled);
    } else {
      setVirtualLoop2Enabled(resolvedEnabled);
    }

    commitPersistedMixer((current) => {
      const state = mixerStateFromPayload(current);
      return mixerPayloadFromState({
        ...state,
        channels: updateVirtualLoopMuteInMixerChannels(state.channels, loop, resolvedEnabled),
      }, {
        name: `${presetName.trim() || DEFAULT_PRESET_NAME} Mixer`,
        metadata: isRecord(current.metadata) ? current.metadata : {},
      });
    });
  }, [commitPersistedMixer, virtualLoop1Available, virtualLoop2Available, presetName]);

  const handleVirtualPositionsChange = useCallback((nextPositions: PresetVirtualPositions) => {
    if (recorderEnabled || isApplyingPresetChange) return;
    const sequence = ++virtualPlacementSequenceRef.current;
    const epoch = ampRuntimeEpochRef.current;
    const previousPositions = virtualPositions;
    const previousAvailability = { ...virtualLoopAvailabilityRef.current };
    const previousEnabled = { ...virtualLoopEnabledRef.current };
    const available = (loop: 1 | 2) => nextPositions[loop] !== null
      && (pathBMode === 'parallel' || nextPositions[loop]?.startsWith('A-'));
    const nextEnabled = (loop: 1 | 2) => Boolean(available(loop)
      && (virtualPositions[loop] === null || virtualLoopEnabledRef.current[loop]));
    const nextLoop1Enabled = nextEnabled(1);
    const nextLoop2Enabled = nextEnabled(2);
    const removeLoop1 = previousPositions[1] !== null && nextPositions[1] === null;
    const removeLoop2 = previousPositions[2] !== null && nextPositions[2] === null;
    const nextMixerState = () => {
      const current = mixerStateFromPayload(persistedMixerRef.current);
      return {
        ...current,
        channels: updateVirtualLoopMuteInMixerChannels(
          updateVirtualLoopMuteInMixerChannels(current.channels, 1, nextLoop1Enabled),
          2,
          nextLoop2Enabled,
        ),
      };
    };
    const commitPositions = (mixerState: MixerStateSnapshot) => {
      virtualLoopAvailabilityRef.current = { 1: Boolean(available(1)), 2: Boolean(available(2)) };
      virtualLoopEnabledRef.current = { 1: nextLoop1Enabled, 2: nextLoop2Enabled };
      setVirtualLoop1Enabled(nextLoop1Enabled);
      setVirtualLoop2Enabled(nextLoop2Enabled);
      setVirtualPositions(nextPositions);
      setVirtualSplits(loadVirtualSplits(virtualSplits, nextPositions));
      commitPersistedMixer((current) => mixerPayloadFromState(mixerState, {
        name: `${presetName.trim() || DEFAULT_PRESET_NAME} Mixer`,
        metadata: isRecord(current.metadata) ? current.metadata : {},
      }));
    };
    const isCurrent = () => sequence === virtualPlacementSequenceRef.current && epoch === ampRuntimeEpochRef.current;
    if (removeLoop1 || removeLoop2) {
      setIsRemovingVirtualLoop(true);
      for (const timer of Object.values(stackSyncTimersRef.current)) window.clearTimeout(timer);
      stackSyncTimersRef.current = {};
      void (async () => {
        await controlOutputSyncRef.current;
        await eqSoloSyncRef.current;
        await audioWritesRef.current?.drain();
        if (!isCurrent()) return;
        const mixerState = nextMixerState();
        const nextStacks = {
          primary: removeLoop1 ? [] : virtualStackRef.current,
          secondary: removeLoop2 ? [] : virtualLoop2StackRef.current,
        };
        // Commit the new route and cleared stack together after Houston confirms the scene.
        const applied = await activateFullPresetScene(nextLoop1Enabled, nextLoop2Enabled, mixerState, nextPositions, nextStacks);
        if (applied !== true || !isCurrent()) return;
        if (removeLoop1) setVirtualStack(nextStacks.primary);
        if (removeLoop2) setVirtualLoop2Stack(nextStacks.secondary);
        const bypassedLoops = effectsLoopBypassMemory.current.loops;
        if (removeLoop1 && bypassedLoops) delete bypassedLoops.loop1;
        if (removeLoop2 && bypassedLoops) delete bypassedLoops.loop2;
        setVirtualPreviewPages((current) => ({
          1: removeLoop1 ? 'pedals' : current[1],
          2: removeLoop2 ? 'pedals' : current[2],
        }));
        commitPositions(mixerState);
      })().finally(() => setIsRemovingVirtualLoop(false));
      return;
    }

    const mixerState = nextMixerState();
    commitPositions(mixerState);
    void activateFullPresetScene(nextLoop1Enabled, nextLoop2Enabled, mixerState, nextPositions).then((applied) => {
      if (applied !== false || !isCurrent()) return;
      virtualLoopAvailabilityRef.current = previousAvailability;
      virtualLoopEnabledRef.current = previousEnabled;
      setVirtualLoop1Enabled(previousEnabled[1]);
      setVirtualLoop2Enabled(previousEnabled[2]);
      setVirtualPositions(previousPositions);
      setVirtualSplits(virtualSplits);
      commitPersistedMixer((current) => {
        const state = mixerStateFromPayload(current);
        return mixerPayloadFromState({
          ...state,
          channels: updateVirtualLoopMuteInMixerChannels(
            updateVirtualLoopMuteInMixerChannels(state.channels, 1, previousEnabled[1]),
            2,
            previousEnabled[2],
          ),
        }, {
          name: `${presetName.trim() || DEFAULT_PRESET_NAME} Mixer`,
          metadata: isRecord(current.metadata) ? current.metadata : {},
        });
      });
    });
  }, [recorderEnabled, isApplyingPresetChange, activateFullPresetScene, commitPersistedMixer, pathBMode, presetName, virtualPositions, virtualSplits]);

  useEffect(() => {
    if (isPresetLoading || !hasLoadedPresetRef.current) return;
    const previousAvailability = virtualLoopAvailabilityRef.current;
    virtualLoopAvailabilityRef.current = {
      1: virtualLoop1Available,
      2: virtualLoop2Available,
    };
    const nextVirtualLoop1Enabled = virtualLoop1Available
      ? previousAvailability[1] ? virtualLoop1Enabled : true
      : false;
    const nextVirtualLoop2Enabled = virtualLoop2Available
      ? previousAvailability[2] ? virtualLoop2Enabled : true
      : false;
    if (
      nextVirtualLoop1Enabled === virtualLoop1Enabled &&
      nextVirtualLoop2Enabled === virtualLoop2Enabled
    ) {
      return;
    }

    if (nextVirtualLoop1Enabled !== virtualLoop1Enabled) {
      commitVirtualLoopEnabled(1, nextVirtualLoop1Enabled);
    }
    if (nextVirtualLoop2Enabled !== virtualLoop2Enabled) {
      commitVirtualLoopEnabled(2, nextVirtualLoop2Enabled);
    }
    const currentMixerState = mixerStateFromPayload(persistedMixerRef.current);
    const nextMixerState = {
      ...currentMixerState,
      channels: updateVirtualLoopMuteInMixerChannels(
        updateVirtualLoopMuteInMixerChannels(
          currentMixerState.channels,
          1,
          nextVirtualLoop1Enabled,
        ),
        2,
        nextVirtualLoop2Enabled,
      ),
    };
    const enablesVirtualPath = (
      nextVirtualLoop1Enabled && !virtualLoop1Enabled
    ) || (
      nextVirtualLoop2Enabled && !virtualLoop2Enabled
    );
    if (enablesVirtualPath) {
      // Inserting a virtual path exposes digital audio. Prepare its stack and
      // mixer levels behind the scene guard before the firmware unmutes it.
      void activateFullPresetScene(
        nextVirtualLoop1Enabled,
        nextVirtualLoop2Enabled,
        nextMixerState,
      );
    } else {
      // Bypassing a disappearing/empty loop only removes a signal path and is
      // safe as a direct firmware update.
      sendFullFirmwareRoute(nextVirtualLoop1Enabled, nextVirtualLoop2Enabled);
    }
    // Availability owns only inserted/removed transitions. Explicit loop
    // bypasses remain untouched while an available loop is edited.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    virtualLoop1Available,
    virtualLoop2Available,
    isPresetLoading,
  ]);

  const handleVirtualLoopEnabledChange = useCallback(async (
    loop: VirtualLoopId,
    enabled: boolean,
  ) => {
    if (recorderEnabled && !enabled) return;
    const available = loop === 1 ? virtualLoop1Available : virtualLoop2Available;
    const resolvedEnabled = enabled && available;
    const previousEnabled = virtualLoopEnabledRef.current[loop];
    const sequence = virtualLoopToggleSequenceRef.current[loop] + 1;
    virtualLoopToggleSequenceRef.current[loop] = sequence;
    commitVirtualLoopEnabled(loop, resolvedEnabled);

    let api: HoustonApi | null = null;
    try {
      api = await getApiClient();
      if (!api) {
        throw new Error('Houston API is unavailable.');
      }
      // Either linked mixer strip controls this virtual insertion while
      // preserving its configured position and the rest of the route.
      const response = await api.setMixerStripMute(
        `virtual-loop-in-${loop}`,
        !resolvedEnabled,
      );
      if (!response.ok) {
        throw new Error(response.error ?? 'The firmware rejected the virtual-loop bypass.');
      }
      if (virtualLoopToggleSequenceRef.current[loop] !== sequence) {
        return;
      }

      const confirmedEnabled = virtualLoopEnabledFromFirmwarePayload(response.firmware, loop)
        ?? resolvedEnabled;
      commitVirtualLoopEnabled(loop, confirmedEnabled);
    } catch (error) {
      if (virtualLoopToggleSequenceRef.current[loop] !== sequence) {
        return;
      }
      let reconciled = false;
      if (api) {
        try {
          const status = await api.getMixerRuntimeStatus();
          const runtimeMixer = isRecord(status.mixer) ? status.mixer : null;
          if (status.ok && runtimeMixer) {
            const loop1Enabled = runtimeMixer.virtualLoop1Enabled;
            const loop2Enabled = runtimeMixer.virtualLoop2Enabled;
            if (typeof loop1Enabled === 'boolean' && typeof loop2Enabled === 'boolean') {
              commitVirtualLoopEnabled(1, loop1Enabled);
              commitVirtualLoopEnabled(2, loop2Enabled);
              reconciled = true;
            }
          }
        } catch {
          // Keep the last confirmed local state if runtime status is also unavailable.
        }
      }
      if (!reconciled) {
        commitVirtualLoopEnabled(loop, previousEnabled);
      }
      console.warn(
        `Virtual Loop ${loop} bypass sync failed`,
        error instanceof Error ? error.message : error,
      );
    }
  }, [
    recorderEnabled,
    commitVirtualLoopEnabled,
    getApiClient,
    virtualLoop1Available,
    virtualLoop2Available,
  ]);

  const syncMixerFromAmpStack = useCallback((loop: VirtualLoopId, stack: Pedal[]) => {
    const values = ampHeadMixerValuesFromStack(stack);
    if (values.masterDb == null) {
      return;
    }

    commitPersistedMixer((current) => {
      const state = mixerStateFromPayload(current);
      const channels = updateMixerChannelsFromAmpHead(state.channels, loop, values);
      return mixerPayloadFromState({
        ...state,
        channels,
      }, {
        name: `${presetName.trim() || DEFAULT_PRESET_NAME} Mixer`,
        metadata: isRecord(current.metadata) ? current.metadata : {},
      });
    });
  }, [commitPersistedMixer, presetName]);

  const openPresetMixer = useCallback(async () => {
    await eqSoloSyncRef.current;
    if (!onMixerOpen) {
      onMixerToggle();
      return;
    }

    const state = mixerStateFromPayload(persistedMixerRef.current);
    const channels = updateVirtualLoopMuteInMixerChannels(
      updateVirtualLoopMuteInMixerChannels(
        state.channels,
        1,
        virtualLoop1Available && virtualLoop1Enabled,
      ),
      2,
      virtualLoop2Available && virtualLoop2Enabled,
    );
    onMixerOpen({
      presetName: presetName.trim() || DEFAULT_PRESET_NAME,
      channels: channels.map(channel => {
        const soloLoop = eqSoloLoopRef.current;
        if (!soloLoop || !channel.bus) return channel;
        const soloBus = soloLoop === 'loop1' ? 'BUSA' : 'BUSB';
        return { ...channel, solo: channel.bus === soloBus,
          mute: channel.bus !== soloBus ? true : channel.mute };
      }),
      globalMuteEnabled: state.globalMuteEnabled,
      busBPhaseInvertEnabled: state.busBPhaseInvertEnabled,
      busBForcedMuted: pathBMode === 'choose',
      expressionAssignments: state.expressionAssignments,
      virtualLoopAvailability: {
        1: virtualLoop1Available,
        2: virtualLoop2Available,
      },
      onStateChange: commitMixerSnapshot,
      saveWithPreset: true,
    });
  }, [
    commitMixerSnapshot,
    onMixerOpen,
    onMixerToggle,
    presetName,
    pathBMode,
    virtualLoop1Enabled,
    virtualLoop2Enabled,
    virtualLoop1Available,
    virtualLoop2Available,
  ]);

  useImperativeHandle(openMixerRef, () => () => {
    if (!isPresetLoading) void openPresetMixer();
  }, [isPresetLoading, openPresetMixer]);

  const handleSelectBusInput = useCallback((bus: BusId, channel: InputChannel) => {
    if (pathBMode === 'dry' && bus === 'B') return;
    if (busInputRouting[bus] === channel) {
      return;
    }
    const nextRouting = {
      ...busInputRouting,
      [bus]: channel,
      ...(pathBMode === 'dry' ? { B: channel } : {}),
    };
    setBusInputRouting(nextRouting);
    sendIovFirmware(nextRouting, busOutputRouting, iovOutputBasePair, virtualLoop1Enabled, virtualLoop2Enabled);
  }, [busInputRouting, busOutputRouting, iovOutputBasePair, pathBMode, sendIovFirmware, virtualLoop1Enabled, virtualLoop2Enabled]);

  const handleCycleBusInput = useCallback((bus: BusId) => {
    handleSelectBusInput(bus, busInputRouting[bus] === 1 ? 2 : 1);
  }, [busInputRouting, handleSelectBusInput]);

  // The IOV MIX flags select physical jacks, while presets persist the inverse
  // mapping (which jack each bus feeds). Keep the controls in jack space and
  // translate only when committing so an asymmetric MIX cannot change sides.
  const outputSources = useMemo(
    () => outputSourcesForRouting(busOutputRouting, iovOutputBasePair),
    [busOutputRouting, iovOutputBasePair],
  );

  const commitOutputSources = useCallback((nextSources: OutputSourceRouting) => {
    if (pathBMode === 'choose') {
      setShowOutputRoutingExplanation(true);
      return;
    }
    const { outputRouting: nextRouting, outputBasePair: nextOutputBasePair } = routingFromOutputSources(
      nextSources,
      iovOutputBasePair,
    );
    setBusOutputRouting(nextRouting);
    setIovOutputBasePair(nextOutputBasePair);
    setBusesSwapped(nextRouting.A === 2 && nextRouting.B === 1);
    sendIovFirmware(
      busInputRouting,
      nextRouting,
      nextOutputBasePair,
      virtualLoop1Enabled,
      virtualLoop2Enabled,
    );
  }, [busInputRouting, iovOutputBasePair, pathBMode, sendIovFirmware, virtualLoop1Enabled, virtualLoop2Enabled]);

  const handleCycleOutput = useCallback((output: InputChannel) => {
    commitOutputSources(nextOutputSourceRouting(outputSources, output));
  }, [commitOutputSources, outputSources]);

  const handleSwapOutputs = useCallback(() => {
    commitOutputSources(swapOutputSourceRouting(outputSources));
  }, [commitOutputSources, outputSources]);

  const handleEnableLooper = useCallback(async () => {
    if (isSettingUpLooper || isPresetLoading) return;
    setIsSettingUpLooper(true);
    setLooperSetupError('');
    const epoch = ampRuntimeEpochRef.current;
    try {
      const api = await getApiClient();
      if (!api) throw new Error('Houston is disconnected.');
      const state = mixerStateFromPayload(persistedMixerRef.current);
      const nextSlotsB = pathBMode === 'dry' && parkedBusB
        ? parkedBusB.slots.map((pedal) => pedal && slotsA.some((active) => active?.loopId === pedal.loopId) ? null : pedal)
        : slotsB;
      const mixerState = {
        ...state,
        channels: updateVirtualLoopMuteInMixerChannels(
          updateVirtualLoopMuteInMixerChannels(state.channels, 1, true), 2, true,
        ),
      };
      const route = firmwareRouteStateFromEditorState({
        virtualPositions: LOOPER_VIRTUAL_POSITIONS,
        inputRouting: LOOPER_INPUT_ROUTING,
        outputRouting: LOOPER_OUTPUT_ROUTING,
        outputBasePair: 'BUSA/BUSB',
        virtualLoop1Enabled: true,
        virtualLoop2Enabled: true,
        slotsA, slotsB: nextSlotsB, fixedSlots, fixedLoopActive: fixedLoopActiveRef.current,
      });
      // Prepare both existing chains under the same muted route transition.
      // Do not enable a previously unused processor with a stale resident chain.
      const response = await api.activatePresetScene(
        firmwareRouteWithMixerState({ ...route, virtualSplits: storedVirtualSplits(virtualSplits) }, mixerState),
        { primary: serialiseVirtualStack(virtualStack), secondary: serialiseVirtualStack(virtualLoop2Stack) },
        'preset', undefined, virtualMixerLevelsFromState(mixerState),
        { mixer: mixerState.expressionAssignments },
      );
      if (epoch !== ampRuntimeEpochRef.current) return;
      if (!response.ok || response.superseded) throw new Error(response.error ?? 'The audio setup was superseded. Try again.');
      virtualPlacementSequenceRef.current += 1;
      virtualLoopToggleSequenceRef.current[1] += 1;
      virtualLoopToggleSequenceRef.current[2] += 1;
      runtimeStacksPreparedRef.current = true;
      lastPrimaryRuntimeSyncSignatureRef.current = virtualStackSyncSignature(virtualStack);
      lastSecondaryRuntimeSyncSignatureRef.current = virtualStackSyncSignature(virtualLoop2Stack);
      virtualLoopAvailabilityRef.current = { 1: true, 2: true };
      virtualLoopEnabledRef.current = { 1: true, 2: true };
      setVirtualPositions({ ...LOOPER_VIRTUAL_POSITIONS });
      setVirtualLoop1Enabled(true);
      setVirtualLoop2Enabled(true);
      setPathBMode('parallel');
      setSlotsB(nextSlotsB);
      setParkedBusB(null);
      setBusInputRouting({ ...LOOPER_INPUT_ROUTING });
      setBusOutputRouting({ ...LOOPER_OUTPUT_ROUTING });
      setIovOutputBasePair('BUSA/BUSB');
      setBusesSwapped(false);
      // The single-amp editor cannot expose both loops; virtual-only can.
      setEditorVariant((current) => current === 'virtual-only' ? current : 'standard');
      commitPersistedMixer((current) => mixerPayloadFromState(mixerState, {
        name: `${presetName.trim() || DEFAULT_PRESET_NAME} Mixer`,
        metadata: isRecord(current.metadata) ? current.metadata : {},
      }));
      setRecorderEnabled(true);
      setFirmwareRouteWarning('');
      setShowRecorderSettings(false);
      setPresetIoStatus('Looper enabled · save the preset to keep this setup');
    } catch (error) {
      if (epoch === ampRuntimeEpochRef.current) {
        setLooperSetupError(`Looper setup failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    } finally {
      setIsSettingUpLooper(false);
    }
  }, [commitPersistedMixer, fixedSlots, getApiClient, isPresetLoading, isSettingUpLooper, parkedBusB, pathBMode, presetName, slotsA, slotsB, virtualLoop2Stack, virtualStack, virtualSplits]);

  const handleSelectPresetTemplate = useCallback((template: PresetTemplateId) => {
    const isLooper = template === 'looper';
    const isVirtualOnly = template === 'virtual-only';
    const isAmpSimOnly = template === 'ampsim-only';
    const isSpecialEditor = isVirtualOnly || isAmpSimOnly;
    const emptySlotsA: (Pedal | null)[] = [null, null, null, null, null];
    const emptySlotsB: (Pedal | null)[] = [null, null, null];
    const nextSlotsA = emptySlotsA;
    const nextSlotsB = emptySlotsB;
    const nextInputs: Record<BusId, InputChannel> = template === 'stereo'
      || isSpecialEditor || isLooper
      ? { A: 1, B: 2 }
      : { A: 1, B: 1 };
    const nextOutputs: Record<BusId, OutputChannel> = template === 'backing' || template === 'parallel' || template === 'mono'
      ? { A: 'MIX', B: 'MIX' }
      : { A: 1, B: 2 };
    // Standard presets start with one path; Bus B can be added on the canvas.
    const nextMode: PathBMode = template === 'stereo' || isVirtualOnly || isLooper
      ? 'parallel'
      : template === 'backing'
        ? 'backing'
        : 'choose';
    const nextOutputBasePair = outputBasePairForRouting(nextOutputs, 'BUSA/BUSB');

    const epoch = ++ampRuntimeEpochRef.current;
    const nextVirtualStack = isAmpSimOnly ? [buildDefaultAmpInstance('loop1')] : [];
    const nextVirtualLoop1Enabled = isSpecialEditor || isLooper;
    const nextVirtualLoop2Enabled = isVirtualOnly || isLooper;
    const nextPositions: PresetVirtualPositions = isLooper || isVirtualOnly ? { ...LOOPER_VIRTUAL_POSITIONS } : {
      1: isSpecialEditor ? 'A-pre' : null,
      2: isVirtualOnly ? 'B-pre' : null,
    };
    setVirtualPositions(nextPositions);
    setRecorderEnabled(isLooper || isVirtualOnly);
    setVirtualSplits(loadVirtualSplits());
    virtualLoopAvailabilityRef.current = { 1: nextVirtualLoop1Enabled, 2: nextVirtualLoop2Enabled };
    virtualLoopEnabledRef.current = { 1: nextVirtualLoop1Enabled, 2: nextVirtualLoop2Enabled };

    setEditorVariant(isVirtualOnly ? 'virtual-only' : isAmpSimOnly ? 'ampsim-only' : 'standard');
    setActiveVirtualEditor(null);
    setVirtualControlTarget(undefined);
    setVirtualPreviewPages({ 1: 'pedals', 2: 'pedals' });
    setSlotsA(nextSlotsA);
    setSlotsB(nextSlotsB);
    setParkedBusB(null);
    setVirtualStack(nextVirtualStack);
    setVirtualLoop2Stack([]);
    setVirtualLoop1Enabled(nextVirtualLoop1Enabled);
    setVirtualLoop2Enabled(nextVirtualLoop2Enabled);
    setBusInputRouting(nextInputs);
    setBusOutputRouting(nextOutputs);
    setIovOutputBasePair(nextOutputBasePair);
    setBusesSwapped(false);
    setPathBMode(nextMode);
    commitFixedLoopActive([false, false]);
    if (isSpecialEditor || isLooper) {
      const currentMixerState = mixerStateFromPayload(persistedMixerRef.current);
      const templateMixerState = {
        ...currentMixerState,
        channels: updateVirtualLoopMuteInMixerChannels(
          updateVirtualLoopMuteInMixerChannels(currentMixerState.channels, 1, nextVirtualLoop1Enabled),
          2, nextVirtualLoop2Enabled,
        ),
      };
      commitPersistedMixer((current) => {
        const state = mixerStateFromPayload(current);
        const channels = updateVirtualLoopMuteInMixerChannels(
          updateVirtualLoopMuteInMixerChannels(state.channels, 1, nextVirtualLoop1Enabled),
          2,
          nextVirtualLoop2Enabled,
        );
        return mixerPayloadFromState({ ...state, channels }, {
          name: `${presetName.trim() || DEFAULT_PRESET_NAME} Mixer`,
          metadata: isRecord(current.metadata) ? current.metadata : {},
        });
      });
      const route = firmwareRouteStateFromEditorState({
        virtualPositions: nextPositions,
        inputRouting: nextInputs,
        outputRouting: nextOutputs,
        outputBasePair: nextOutputBasePair,
        virtualLoop1Enabled: nextVirtualLoop1Enabled,
        virtualLoop2Enabled: nextVirtualLoop2Enabled,
        slotsA: nextSlotsA,
        slotsB: nextSlotsB,
        fixedLoopActive: [false, false],
      });
      // The scene activation below owns the initial stack sync. Mark those
      // exact structures now so the normal debounced stack effects do not
      // race the firmware's muted-route transition.
      lastPrimaryRuntimeSyncSignatureRef.current = virtualStackSyncSignature(nextVirtualStack);
      lastSecondaryRuntimeSyncSignatureRef.current = virtualStackSyncSignature([]);
      void getApiClient()
        .then((api) => api?.activatePresetScene(
          firmwareRouteWithMixerState(route, templateMixerState, nextMode === 'choose'),
          {
            primary: serialiseVirtualStack(nextVirtualStack),
            secondary: [],
          },
          'preset',
          undefined,
          virtualMixerLevelsFromState(templateMixerState),
          { mixer: templateMixerState.expressionAssignments },
        ))
        .then((response) => {
          if (epoch !== ampRuntimeEpochRef.current) return;
          if (!response?.ok || response.superseded) {
            if (isLooper || isVirtualOnly) setRecorderEnabled(false);
            setFirmwareRouteWarning(`Preset audio preparation failed: ${response?.error ?? 'Houston is disconnected or the setup was superseded.'}`);
          } else {
            runtimeStacksPreparedRef.current = true;
          }
        })
        .catch((error) => {
          if (epoch !== ampRuntimeEpochRef.current) return;
          if (isLooper || isVirtualOnly) setRecorderEnabled(false);
          setFirmwareRouteWarning(`Preset audio preparation failed: ${error instanceof Error ? error.message : String(error)}`);
        });
    } else {
      sendIovFirmware(nextInputs, nextOutputs, nextOutputBasePair, false, false);
    }
    setShowTemplatePicker(false);
  }, [
    commitFixedLoopActive,
    commitPersistedMixer,
    getApiClient,
    presetName,
    sendIovFirmware,
  ]);

  const handleToggleControlOutput = useCallback((output: ControlOutputId) => {
    const previous = controlOutputsRef.current;
    const next: ControlOutputStates = {
      ...previous,
      [output]: !previous[output],
    };
    commitControlOutputs(next);

    void queueControlOutputsState(next).then((applied) => {
      const current = controlOutputsRef.current;
      if (current[1] !== next[1] || current[2] !== next[2]) {
        return;
      }
      commitControlOutputs(applied ?? previous);
    });
  }, [commitControlOutputs, queueControlOutputsState]);


  const handleToggleGlobalLoopBypass = useCallback(() => {
    const hasActiveLoop = (
      slotsA.some((pedal) => Boolean(pedal && pedal.active !== false)) ||
      slotsB.some((pedal) => Boolean(pedal && pedal.active !== false)) ||
      fixedLoopActiveRef.current.some(Boolean) ||
      (!recorderEnabled && (virtualLoop1Enabled || virtualLoop2Enabled))
    );
    const nextActive = !hasActiveLoop;
    const nextFixedLoopActive: [boolean, boolean] = [nextActive, nextActive];
    const nextVirtualLoop1Enabled = recorderEnabled || (nextActive && virtualLoop1Available);
    const nextVirtualLoop2Enabled = recorderEnabled || (nextActive && virtualLoop2Available);
    const nextSlotsA = slotsA.map((pedal) => (pedal ? { ...pedal, active: nextActive } : pedal));
    const nextSlotsB = slotsB.map((pedal) => (pedal ? { ...pedal, active: nextActive } : pedal));
    const nextFixedSlots = fixedSlots.map((pedal) => (pedal ? { ...pedal, active: nextActive } : pedal));

    setSlotsA(nextSlotsA);
    setSlotsB(nextSlotsB);
    commitFixedLoopActive(nextFixedLoopActive);
    setLoopDrawerItems((current) => current.map((item) => (
      item.pedal ? { ...item, pedal: { ...item.pedal, active: nextActive } } : item
    )));
    commitVirtualLoopEnabled(1, nextVirtualLoop1Enabled);
    commitVirtualLoopEnabled(2, nextVirtualLoop2Enabled);
    sendFullFirmwareRoute(
      nextVirtualLoop1Enabled,
      nextVirtualLoop2Enabled,
      nextSlotsA,
      nextSlotsB,
      nextFixedSlots,
      nextFixedLoopActive,
    );
  }, [
    recorderEnabled,
    commitFixedLoopActive,
    commitVirtualLoopEnabled,
    fixedSlots,
    virtualLoop1Available,
    virtualLoop2Available,
    sendFullFirmwareRoute,
    pathBMode,
    slotsA,
    slotsB,
    virtualLoop1Enabled,
    virtualLoop2Enabled,
    virtualLoop2Stack.length,
    virtualStack.length,
  ]);

  const toggleHardwareLoopByNumber = useCallback((loopNumber: number) => {
    const loopId = `L${loopNumber}`;
    const busAIndex = slotsA.findIndex((pedal) => pedal?.loopId === loopId);
    if (busAIndex >= 0) {
      handleToggleBypassBusA(busAIndex);
      return;
    }
    const busBIndex = slotsB.findIndex((pedal) => pedal?.loopId === loopId);
    if (busBIndex >= 0) {
      handleToggleBypassBusB(busBIndex);
    }
  }, [handleToggleBypassBusA, handleToggleBypassBusB, slotsA, slotsB]);

  const toggleVirtualAmpStage = useCallback((loop: VirtualLoopId, stage: AmpStageId) => {
    if (stageBypassed(bypassAmps, stage)) return;
    const stackId: 'primary' | 'secondary' = loop === 2 ? 'secondary' : 'primary';
    const updateStack = (stack: Pedal[]) => {
      const parts = splitVirtualStack(stack);
      const amp = parts.ampInStack;
      if (!amp?.instanceId) {
        return stack;
      }
      const currentStageConfig = normaliseStageConfig(amp.metadata);
      const stageConfig = currentStageConfig[stage];
      if (!stageConfig || typeof stageConfig !== 'object') {
        return stack;
      }
      const nextEnabled = stageConfig.enabled === false;
      const nextStageConfig = normaliseStageConfig({
        ...(amp.metadata ?? {}),
        [AMP_STAGE_CONFIG_KEY]: {
          ...currentStageConfig,
          [stage]: {
            ...stageConfig,
            enabled: nextEnabled,
          },
        },
      });
      const nextAmp: Pedal = {
        ...amp,
        metadata: {
          ...(amp.metadata ?? {}),
          [AMP_STAGE_CONFIG_KEY]: nextStageConfig,
        },
      };

      void updateVirtualAmpStage(amp.instanceId as string, stage, { enabled: nextEnabled }, stackId);

      return stack.map((pedal) => (
        pedal.instanceId === amp.instanceId ? nextAmp : pedal
      ));
    };

    if (loop === 2) {
      setVirtualLoop2Stack(updateStack);
    } else {
      setVirtualStack(updateStack);
    }
  }, [bypassAmps, updateVirtualAmpStage]);

  const handleMidiBypassRequest = useCallback((request: { value?: number }) => {
    if (isApplyingPresetChange) return;
    const value = Number(request.value);
    if (!Number.isInteger(value)) {
      return;
    }
    if (value === 0) {
      handleToggleGlobalLoopBypass();
      return;
    }
    if (value >= 1 && value <= 5) {
      toggleHardwareLoopByNumber(value);
      return;
    }
    if (value === 6 || value === 7) {
      handleToggleBypassFixed(value - 6);
      return;
    }
    const ampStageMap: Record<number, { loop: VirtualLoopId; stage: AmpStageId }> = {
      11: { loop: 1, stage: 'nam' },
      12: { loop: 1, stage: 'ir' },
      14: { loop: 2, stage: 'nam' },
      15: { loop: 2, stage: 'ir' },
    };
    const target = ampStageMap[value];
    if (target) {
      toggleVirtualAmpStage(target.loop, target.stage);
    }
  }, [
    isApplyingPresetChange,
    handleToggleBypassFixed,
    handleToggleGlobalLoopBypass,
    toggleHardwareLoopByNumber,
    toggleVirtualAmpStage,
  ]);

  useEffect(() => {
    (window as any).__presetEditorMidiBypassHandler = handleMidiBypassRequest;
    return () => {
      delete (window as any).__presetEditorMidiBypassHandler;
    };
  }, [handleMidiBypassRequest]);

  const closePresetPedalDrawer = useCallback(() => {
    drawerPlacementTargetRef.current = null;
    setDrawerPlacementTarget(null);
    setDrawerHeight(0);
  }, []);

  const movePresetPedalDrawerCategory = useCallback((direction: 1 | -1) => {
    if (pedalDrawerCategories.length <= 1) {
      return;
    }
    setPedalDrawerCategory((current) => {
      const currentIndex = pedalDrawerCategories.indexOf(current);
      const nextIndex = (currentIndex + direction + pedalDrawerCategories.length)
        % pedalDrawerCategories.length;
      return pedalDrawerCategories[nextIndex] ?? 'all';
    });
  }, [pedalDrawerCategories]);

  const footswitchItems = useMemo<FootswitchNavItem[]>(() => {
    const selectedLoopPending = Boolean(selectedLoopId || selectedSlotSource);
    const items: FootswitchNavItem[] = [];

    if (drawerHeight > 0) {
      if (pedalDrawerTab === 'virtual') {
        return displayedVirtualPedalDrawerItems.map((pedal, index) => ({
          id: `preset-drawer-virtual-${pedal.id}`,
          row: 0,
          col: index,
          label: pedal.name,
          selectEntersFineMode: false,
        }));
      }
      return displayedPhysicalPedalDrawerItems.map((item, index) => ({
          id: `preset-drawer-${item.loopId}`,
          row: 0,
          col: index,
          label: item.pedal?.name ?? item.loopId,
          onSelect: () => {
            const placementTarget = drawerPlacementTargetRef.current ?? drawerPlacementTarget;
            if (placementTarget) {
              handleLoopDrawerDrop({
                loopId: item.loopId,
                pedal: item.pedal ? { ...item.pedal, loopId: item.loopId } : null,
              }, placementTarget.bus, placementTarget.index);
              return;
            }
            drawerPlacementTargetRef.current = null;
            setDrawerPlacementTarget(null);
            setSelectedSlotSource(null);
            setSelectedLoopId((current) => (current === item.loopId ? null : item.loopId));
            setDrawerHeight(0);
          },
          selectEntersFineMode: false,
        }));
    }

    (pathBMode === 'parallel' ? (['A', 'B'] as BusId[]) : (['A'] as BusId[])).forEach((bus) => {
      items.push({
        id: `preset-input-${bus}`,
        row: bus === 'A' ? 0 : 1,
        col: 0,
        label: `Path ${bus} Input ${busInputRouting[bus]}`,
        onSelect: () => handleCycleBusInput(bus),
        selectEntersFineMode: false,
      });
    });

    const addHardwareSlot = (bus: BusId, pedal: Pedal | null, hardwareIndex: number) => {
      items.push({
        id: `preset-slot-${bus}-${hardwareIndex}`,
        row: bus === 'A' ? 0 : 1,
        col: 2 + (hardwareIndex * 2),
        label: pedal ? `${bus}${hardwareIndex + 1} ${pedal.name}` : `${bus}${hardwareIndex + 1}`,
        selectEntersFineMode: Boolean(pedal && !selectedLoopPending),
        fineLeftLabel: pedal ? 'Remove' : 'Drawer',
        fineSelectLabel: pedal ? 'Done' : undefined,
        fineRightLabel: pedal ? 'Bypass' : 'Place',
        onSelect: () => handleSlotActivation(bus, hardwareIndex),
        onFineLeft: pedal ? () => (bus === 'A' ? handlePedalRemove(hardwareIndex) : handlePedalRemoveB(hardwareIndex)) : undefined,
        onFineSelect: pedal ? () => {} : undefined,
        onFineRight: pedal ? () => (bus === 'A' ? handleToggleBypassBusA(hardwareIndex) : handleToggleBypassBusB(hardwareIndex)) : undefined,
      });
    };

    slotsA.forEach((pedal, index) => addHardwareSlot('A', pedal, index));
    if (pathBMode === 'parallel') {
      slotsB.forEach((pedal, index) => addHardwareSlot('B', pedal, index));
    }

    for (const loop of [1, 2] as const) {
      const position = virtualPositions[loop];
      if (!position || (position.startsWith('B-') && pathBMode !== 'parallel')) continue;
      items.push({
        id: `preset-virtual-loop-${loop}`,
        row: position.startsWith('A-') ? 0 : 1,
        col: position.endsWith('pre') ? 1 : position.endsWith('mid') ? 5 : 12,
        label: `Open VL-${loop}, ${splitVirtualStack(loop === 1 ? virtualStack : virtualLoop2Stack).pedalStack.length} Pedals`,
        onSelect: () => openVirtualEditor(loop),
        selectEntersFineMode: false,
      });
    }

    items.push({
      id: 'preset-mixer',
      row: 0,
      col: 13,
      label: 'Mixer',
      onSelect: openPresetMixer,
      selectEntersFineMode: false,
    });

    if (pathBMode === 'choose' || pathBMode === 'parallel' || pathBMode === 'dry') {
      items.push({
        id: pathBMode === 'choose' ? 'preset-add-parallel-bus' : 'preset-remove-parallel-bus',
        row: 1,
        col: pathBMode === 'choose' ? 6 : 10,
        label: pathBMode === 'choose' ? 'Add Parallel Bus B' : 'Remove Parallel Bus B',
        onSelect: pathBMode === 'choose' ? handleAddParallelBus : requestRemoveParallelBus,
        selectEntersFineMode: false,
      });
    }
    if (pathBMode === 'parallel' || pathBMode === 'dry') {
      (['dry', 'parallel'] as const).forEach((mode, index) => items.push({
        id: `preset-bus-b-${mode}`,
        row: 1,
        col: 8 + index,
        label: mode === 'dry' ? 'Dry Bus B' : 'Effects Bus B',
        onSelect: () => handlePathBModeChange(mode),
        selectEntersFineMode: false,
      }));
    }
    const fixedLoopIndices = iovOutputBasePair === 'BUSB/BUSA'
      ? ([1, 0] as const)
      : ([0, 1] as const);
    fixedLoopIndices.forEach((index, row) => {
      items.push({
        id: `preset-fixed-${index === 0 ? 'l6' : 'l7'}`,
        row,
        col: 15,
        label: index === 0 ? 'L6' : 'L7',
        onSelect: () => {},
        selectEntersFineMode: true,
        fineSelectLabel: 'Done',
        fineRightLabel: 'Bypass',
        onFineSelect: () => {},
        onFineRight: () => handleToggleBypassFixed(index),
      });
    });

    ([1, 2] as InputChannel[]).forEach((output, index) => {
      const side = output === 1 ? 'left' : 'right';
      items.push({
        id: `preset-output-${output === 1 ? 'L' : 'R'}`,
        row: index,
        col: 17,
        label: `${side} Output Source ${outputSources[output]}`,
        onSelect: () => handleCycleOutput(output),
        selectEntersFineMode: false,
      });
    });
    if (pathBMode !== 'choose') {
      items.push({
        id: 'preset-output-swap',
        row: 0,
        col: 17,
        label: 'Swap Left and Right Output Sources',
        onSelect: handleSwapOutputs,
        selectEntersFineMode: false,
      });
    }

    ([1, 2] as ControlOutputId[]).forEach((output, index) => {
      items.push({
        id: `preset-control-output-${output}`,
        row: 1,
        col: 8 + (index * 2),
        label: `CTRL Output ${output} ${controlOutputs[output] ? 'On' : 'Off'}`,
        onSelect: () => handleToggleControlOutput(output),
        selectEntersFineMode: false,
      });
    });

    return items;
  }, [
    busInputRouting,
    drawerPlacementTarget,
    drawerHeight,
    displayedPhysicalPedalDrawerItems,
    displayedVirtualPedalDrawerItems,
    handleCycleBusInput,
    handleCycleOutput,
    handleAddParallelBus,
    handlePathBModeChange,
    requestRemoveParallelBus,
    handleLoopDrawerDrop,
    handlePedalRemove,
    handlePedalRemoveB,
    handleSlotActivation,
    handleSwapOutputs,
    handleToggleControlOutput,
    handleToggleBypassBusA,
    handleToggleBypassBusB,
    handleToggleBypassFixed,
    iovOutputBasePair,
    virtualPositions,
    loopDrawerDisplayItems,
    openPresetMixer,
    openVirtualEditor,
    pathBMode,
    pedalDrawerTab,
    selectedLoopId,
    selectedSlotSource,
    slotsA,
    slotsB,
    virtualLoop2Stack,
    virtualStack,
    outputSources,
    controlOutputs,
  ]);
  const footswitchNav = useFootswitchNavigation({
    active: editorVariant !== 'virtual-only' &&
      activeVirtualEditor === null &&
      !isApplyingPresetChange &&
      !isMidiPageOpen &&
      !showExitPrompt &&
      !showPresetSettings &&
      !showRemoveParallelBus &&
      !showOutputRoutingExplanation &&
      !editingPedalLocation,
    items: footswitchItems,
    initialSelectedId: drawerHeight > 0
        ? pedalDrawerTab === 'virtual'
          ? `preset-drawer-virtual-${displayedVirtualPedalDrawerItems[0]?.id ?? ''}`
          : `preset-drawer-${displayedPhysicalPedalDrawerItems[0]?.loopId ?? ''}`
        : lastMainFootswitchSelectedIdRef.current ?? undefined,
    selectionScope: drawerHeight > 0
      ? `preset-drawer-${pedalDrawerTab}-${pedalDrawerCategory}-${pedalDrawerSortDirection}-${isPedalDrawerSorted ? 'sorted' : 'board'}-${drawerPlacementTarget?.bus ?? 'free'}-${drawerPlacementTarget?.index ?? 'free'}`
      : 'preset-main',
    navigationLabels: drawerHeight > 0
      ? ['Cat +', 'Cat -', 'Left', '-', 'Right']
      : undefined,
    onNavigate: (direction) => {
      if (drawerHeight <= 0) {
        return false;
      }
      if (direction === 'up') {
        movePresetPedalDrawerCategory(1);
        return true;
      }
      if (direction === 'down') {
        movePresetPedalDrawerCategory(-1);
        return true;
      }
      return false;
    },
    onTapSelect: (currentItem) => {
      if (!selectedLoopId && !selectedSlotSource) {
        return false;
      }
      if (currentItem?.id.startsWith('preset-slot-')) {
        return false;
      }
      setSelectedLoopId(null);
      setSelectedSlotSource(null);
      setDrawerPlacementTarget(null);
      return true;
    },
    tapSelectTogglesSelection: false,
    onHoldSelect: closePresetPedalDrawer,
  });

  useEffect(() => {
    if (drawerHeight > 0 || !footswitchNav.selectedId) {
      return;
    }
    rememberMainFootswitchSelection(footswitchNav.selectedId);
  }, [drawerHeight, footswitchNav.selectedId, rememberMainFootswitchSelection]);

  const presetLoadingStatus = isPresetLoading
    ? {
        label: 'Loading Preset',
        detail: 'Preparing the preset editor and device...',
        tone: 'loading' as const,
        startedAt: presetLoadingStartedAtRef.current,
      }
    : null;

  const recorderSettingsItem = {
    key: 'recorder-settings', icon: Repeat, label: 'Looper Settings',
    onClick: () => { setLooperSetupError(''); setShowRecorderSettings(true); }, active: recorderEnabled,
    title: 'Looper Settings',
  };
  const recorderSettingsDialog = (
    <AlertDialog open={showRecorderSettings} onOpenChange={(open) => { if (!isSettingUpLooper) setShowRecorderSettings(open); }}>
      <AlertDialogContent className="h-[80dvh] w-[80vw] max-w-[80vw] sm:max-w-[80vw] p-[clamp(1.5rem,4vw,3rem)] text-[clamp(1.125rem,2.5vw,1.5rem)]" style={{ backgroundColor: 'var(--app-surface)', color: 'var(--app-text-primary)', borderColor: 'var(--app-border)' }}>
        <AlertDialogHeader>
          <AlertDialogTitle className="text-[clamp(1.75rem,4vw,2.25rem)]">{recorderEnabled ? 'Looper Enabled' : 'Set Up Stereo Looper'}</AlertDialogTitle>
          <AlertDialogDescription className="text-[clamp(1.125rem,2.5vw,1.5rem)]">{recorderEnabled
            ? 'Both virtual loops stay enabled at their post positions for compatible stereo playback across looper presets.'
            : 'Convert this preset to a stereo looper with one action. Save the preset to keep the setup.'}</AlertDialogDescription>
        </AlertDialogHeader>
        <p>{RECORDER_ROUTING_GUIDANCE}</p>
        {looperSetupError ? <p role="alert">{looperSetupError}</p> : null}
        <AlertDialogFooter className="w-full flex-row justify-end self-end gap-4">
          <AlertDialogCancel className="h-[4.5rem] min-w-0 flex-1 whitespace-normal px-4 text-center text-[clamp(1.125rem,2.5vw,1.5rem)] sm:max-w-[16rem] sm:flex-none sm:min-w-[12rem]" style={{ backgroundColor: '#f15025', color: '#fff' }} disabled={isSettingUpLooper}>{recorderEnabled ? 'Done' : 'Cancel'}</AlertDialogCancel>
          {editorVariant !== 'virtual-only' || !recorderEnabled ? <AlertDialogAction className="h-[4.5rem] min-w-0 flex-1 whitespace-normal px-4 text-center text-[clamp(1.125rem,2.5vw,1.5rem)] sm:max-w-[16rem] sm:flex-none sm:min-w-[12rem]" disabled={isSettingUpLooper || isPresetLoading} onClick={(event) => {
            event.preventDefault();
            if (recorderEnabled) { setRecorderEnabled(false); setShowRecorderSettings(false); }
            else void handleEnableLooper();
          }}>{isSettingUpLooper ? 'Setting Up…' : recorderEnabled ? 'Disable Looper' : 'Enable Looper'}</AlertDialogAction> : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  const presetOnlyNavigation: PresetOnlyEditorChromeProps = {
    title: editorVariant === 'virtual-only' ? bankMetadata.name || 'New Bank' : presetName,
    titleColor: editorVariant === 'virtual-only' ? '#FFFFFF' : undefined,
    exitItemName: editorVariant === 'virtual-only' ? 'This Bank' : undefined,
    exitSaveLabel: editorVariant === 'virtual-only' ? 'Save Bank' : undefined,
    exitNameLabel: editorVariant === 'virtual-only' ? 'Bank name' : undefined,
    exitNameValue: editorVariant === 'virtual-only' ? bankMetadata.name : undefined,
    showExitNameField: editorVariant !== 'virtual-only' || !bankPath,
    recorderSettingsItem,
    onOpenSettings: () => setShowPresetSettings(true),
    onSave: () => {
      if (editorVariant === 'virtual-only') {
        void handleBackClick();
        return;
      }
      void savePresetNow({ successStatus: 'Preset saved', showBusy: true });
    },
    onOpenMixer: openPresetMixer,
    inputRouting: busInputRouting,
    outputSources,
    onCycleInput: handleCycleBusInput,
    onCycleOutput: handleCycleOutput,
    inputBufferDisabled: inputBuffersDisabled,
    onInputBufferDisabledChange: handleInputBufferDisabledChange,
    isEditingTitle: isEditingName,
    onTitleClick: () => editorVariant === 'virtual-only' ? setShowBankSettings(true) : setIsEditingName(true),
    onTitleInputChange: (value) => {
      if (editorVariant === 'virtual-only') setBankMetadata(current => ({ ...current, name: value }));
      else updatePresetName(value);
      if (showExitPrompt) {
        setExitPromptError('');
      }
    },
    onTitleInputBlur: handleNameEdit,
    onTitleInputKeyDown: (event) => {
      if (showExitPrompt && event.key === 'Enter') {
        event.stopPropagation();
        void handleSaveAndExit();
        return;
      }
      if (showExitPrompt && event.key === 'Escape') {
        event.stopPropagation();
        setPendingBankNavigationPath(undefined);
        setShowExitPrompt(false);
        setPendingNamMode(undefined);
        setExitPromptError('');
        return;
      }
      if (event.key === 'Enter') {
        handleNameEdit();
      }
    },
    showExitPrompt,
    exitPromptError,
    onExitPromptBack: () => {
      setPendingBankNavigationPath(undefined);
      setShowExitPrompt(false);
      setPendingNamMode(undefined);
      setExitPromptError('');
    },
    onDiscardAndExit: handleDiscardAndExit,
    onSaveAndExit: () => {
      void handleSaveAndExit();
    },
    canSaveAndExit: editorVariant === 'virtual-only' ? Boolean(bankMetadata.name.trim()) : canSaveFromExitPrompt,
    isSaving: isSavingPreset,
    statusOverride: presetLoadingStatus,
  };

  const controlOutputMenuItem = {
    key: 'control-outputs',
    icon: Power,
    label: 'CTRL Outputs',
    onClick: () => undefined,
    active: controlOutputs[1] || controlOutputs[2],
    title: 'CTRL Outputs',
    quickActionColor: '#F15025',
    controlOutputMenu: ([1, 2] as ControlOutputId[]).map((output) => ({
      number: output,
      enabled: controlOutputs[output],
      onToggle: () => handleToggleControlOutput(output),
    })),
  };

  useEffect(() => {
    let cancelled = false;
    setBankInfo(undefined);
    const path = presetFilePath;
    if (bankPath) void (async () => {
      const api = await getApiClient();
      const response = await api?.bankEditor(bankPath, path || undefined);
      if (cancelled) return;
      if (!response?.bankEditor) throw new Error(response?.error ?? 'Cannot read Bank.');
      setBankInfo(response.bankEditor);
    })().catch(error => {
      if (!cancelled) setBankWarning({ message: error instanceof Error ? error.message : String(error) });
    });
    return () => { cancelled = true; };
    // Snapshot navigation refreshes the Bank's usage from the local drafts.
  }, [bankPath, getApiClient]);

  const currentSnapshotName = isDefaultPresetName(presetName) ? 'Snapshot 1' : presetName;
  const bankSnapshots = (bankInfo?.snapshots ?? (bankPath ? [] : [{ path: 'draft:1', name: currentSnapshotName }]))
    .filter(item => !item.path.startsWith('draft:') || item.path === activeBankId || Object.hasOwn(bankDrafts, item.path));
  const snapshotIndex = bankSnapshots.findIndex(item => item.path === activeBankId);
  const previousSnapshot = snapshotIndex > 0 ? bankSnapshots[snapshotIndex - 1] : undefined;
  const nextSnapshot = snapshotIndex >= 0 ? bankSnapshots[snapshotIndex + 1] : undefined;
  const snapshotNames = new Set(bankSnapshots.map(item => (
    item.path === activeBankId ? currentSnapshotName : item.name
  ).trim().toLowerCase()));
  let nextSnapshotNumber = bankSnapshots.length + 1;
  while (snapshotNames.has(`snapshot ${nextSnapshotNumber}`)) nextSnapshotNumber += 1;
  const canNavigateSnapshots = isPresetHydrated && !isPresetLoading && !isApplyingPresetChange && snapshotIndex >= 0;

  const navigateSnapshot = async (direction: -1 | 1) => {
    const target = direction < 0 ? previousSnapshot : nextSnapshot;
    if ((!target && direction < 0) || !canNavigateSnapshots || switchingSnapshot.current || bankSaving.current ||
      ampStageRequestsRef.current.size || ampInsertionsRef.current.size) return;
    const epoch = ampRuntimeEpochRef.current;
    const draft = buildBankDraft();
    const appendName = target ? undefined : `Snapshot ${nextSnapshotNumber}`;
    switchingSnapshot.current = true;
    setSnapshotBusy(true);
    try {
      await flushEditorAudioRef.current?.();
      const api = await getApiClient();
      if (!api) throw new Error('Houston is unavailable.');
      const preview = await api.previewBankDraft(draft, target?.path, appendName);
      if (epoch !== ampRuntimeEpochRef.current) return;
      if (!preview.ok || !preview.preset || !preview.bankEditor) {
        throw new Error(preview.error ?? 'Cannot open this Snapshot.');
      }
      const preset = preview.preset;
      const targetId = target?.path ?? preview.path;
      if (!targetId) throw new Error('Cannot create a Snapshot.');
      if (target) {
        const route = firmwareRouteStateFromPresetPayload(preset);
        if (!route) throw new Error('Snapshot has no audio route.');
        const stacks = virtualStacksFromPresetPayload(preset);
        const activated = await api.activatePresetScene(route, stacks, 'preset');
        if (epoch !== ampRuntimeEpochRef.current) return;
        if (!activated.ok || activated.superseded) throw new Error(activated.error ?? 'Snapshot recall interrupted.');
        ampRuntimeEpochRef.current += 1;
        runtimeStacksPreparedRef.current = true;
        applyLoadedPreset(preset, true);
      } else {
        setPresetName(String(preset.name));
      }

      const drafts = { ...bankDrafts };
      const savedSignature = savedSnapshotSignatures.current.get(activeBankId);
      if (activeBankId.startsWith('draft:') ||
        (presetRuntimeSignature !== savedSignature &&
          (presetRuntimeSignature !== initialPresetSignatureRef.current || drafts[activeBankId]))) {
        drafts[activeBankId] = draft.drafts[activeBankId];
      } else {
        delete drafts[activeBankId];
      }
      if (!target) drafts[targetId] = preset;
      setBankDrafts(drafts);
      setBankInfo(preview.bankEditor);
      setNewSnapshotId(targetId.startsWith('draft:') ? targetId : undefined);
      setPresetFilePath(targetId.startsWith('draft:') ? '' : targetId);
      initialPresetSignatureRef.current = null;
      setPresetIoStatus(target ? 'Snapshot loaded' : 'Snapshot created');
    } catch (error) {
      setBankWarning({ message: error instanceof Error ? error.message : String(error) });
    } finally {
      switchingSnapshot.current = false;
      setSnapshotBusy(false);
    }
  };

  const navigateBank = async (direction: -1 | 1) => {
    if (!isPresetHydrated || isPresetLoading || isApplyingPresetChange || showExitPrompt || switchingSnapshot.current ||
      bankSaving.current || editorExitPendingRef.current || ampStageRequestsRef.current.size || ampInsertionsRef.current.size) return;
    const epoch = ampRuntimeEpochRef.current;
    switchingSnapshot.current = true;
    setSnapshotBusy(true);
    try {
      const api = await getApiClient();
      const result = await api?.listBanks();
      if (epoch !== ampRuntimeEpochRef.current) return;
      if (!result?.ok) throw new Error(result?.error ?? 'Cannot load the Bank library.');
      const banks = (result.banks ?? []).filter(bank => bank.snapshots.length > 0);
      if (!banks.length) return;
      const index = banks.findIndex(bank => bank.path === bankPath);
      const target = banks[index < 0 ? (direction < 0 ? banks.length - 1 : 0)
        : (index + direction + banks.length) % banks.length];
      if (target.path === bankPath) return;
      const snapshotPath = target.snapshots[0].path;
      if (hasBankChanges()) {
        setPendingBankNavigationPath(snapshotPath);
        setExitPromptError('');
        setShowExitPrompt(true);
      } else {
        await flushEditorAudioRef.current?.();
        if (epoch === ampRuntimeEpochRef.current) openBankSnapshot(snapshotPath);
      }
    } catch (error) {
      setBankWarning({ message: error instanceof Error ? error.message : String(error) });
    } finally {
      switchingSnapshot.current = false;
      setSnapshotBusy(false);
    }
  };

  const virtualOnlyNavigationRightItems = [
    controlOutputMenuItem,
    {
      key: 'midi',
      icon: MidiConnectorIcon,
      iconClassName: 'h-9 w-9',
      label: 'Midi',
      quickActionColor: UTILITY_QUICK_ACTION_COLORS.midi,
      onClick: onMidiToggle,
      active: isMidiPageOpen,
      title: 'Midi',
    },
    {
      key: 'mixer',
      icon: SlidersHorizontal,
      label: 'Mixer',
      quickActionColor: UTILITY_QUICK_ACTION_COLORS.mixer,
      onClick: openPresetMixer,
      title: 'Mixer',
    },
    {
      key: 'tuner',
      icon: TuningForkIcon,
      label: 'Tuner',
      quickActionColor: UTILITY_QUICK_ACTION_COLORS.tuner,
      onClick: onTunerToggle,
      title: 'Tuner',
    },
  ];

  const presetOnlySettingsDialog = (
    <div className="relative z-[260]">
      <PresetSettingsDialog
        open={showPresetSettings}
        presetName={presetName}
        presetTag={presetTag}
        presetColor={presetColor}
        tagSuggestions={availablePresetTags}
        onClose={() => setShowPresetSettings(false)}
        onPresetNameChange={updatePresetName}
        onPresetTagChange={setPresetTag}
        onPresetColorChange={setPresetColor}
      />
    </div>
  );

  const ampCatalogNeeded = isPresetHydrated && !desktopPreview && (
    activeVirtualEditor !== null || editorVariant !== 'standard' ||
    virtualStack.some(usesNamProfile) || virtualLoop2Stack.some(usesNamProfile)
  );
  const ampAssetCatalog = useAmpAssetCatalog(ampCatalogNeeded);
  const namCompatibilityByLoop = useMemo(() => {
    const primary = splitVirtualStack(virtualStack);
    const secondary = splitVirtualStack(virtualLoop2Stack);
    return {
      1: namCompatibility(ampAssetCatalog, primary.pedalStack, primary.ampInStack, stageBypassed(bypassAmps, 'nam')),
      2: namCompatibility(ampAssetCatalog, secondary.pedalStack, secondary.ampInStack, stageBypassed(bypassAmps, 'nam')),
    };
  }, [ampAssetCatalog, virtualStack, virtualLoop2Stack, bypassAmps]);
  const namWarning = [...new Set([
    ...namCompatibilityByLoop[1].warnings, ...namCompatibilityByLoop[2].warnings,
  ])].join(' ');
  const namWarningKey = JSON.stringify([presetPath, activeBankId, namWarning]);
  const [dismissedNamWarning, setDismissedNamWarning] = useState('');
  const bankWarningMessage = bankWarning?.message || (presetIoStatus.startsWith('Preset sync failed: ')
    ? presetIoStatus.slice('Preset sync failed: '.length) : firmwareRouteWarning);
  const showNamWarning = Boolean(namWarning && dismissedNamWarning !== namWarningKey &&
    isPresetHydrated && !isPresetLoading && !snapshotBusy && !showExitPrompt &&
    !(editorVariant === 'virtual-only' && bankWarningMessage));
  const namWarningDialog = <BankWarningDialog
    title={bankPath ? 'Bank Warning' : 'Preset Warning'}
    message={showNamWarning ? namWarning : ''}
    onClose={() => setDismissedNamWarning(namWarningKey)}
  />;

  if (!isPresetHydrated) {
    return (
      <div
        data-preset-editor-loading="true"
        data-preset-editor-theme="jam"
        className="fixed inset-0 overflow-hidden"
        style={{
          ...PRESET_EDITOR_JAM_THEME_STYLE,
          background: PRESET_EDITOR_BACKGROUND,
          color: 'var(--app-text-primary)',
        }}
      >
        <EditorNavigationBar
          showInputBufferControl
          inputBufferOnLeft
          inputBufferDisabled={inputBuffersDisabled}
          onInputBufferDisabledChange={handleInputBufferDisabledChange}
          leftItems={[
            {
              key: 'back',
              icon: ArrowLeft,
              label: 'Back',
              onClick: handleBackClick,
            },
            {
              key: 'preset-settings',
              icon: Settings,
              label: 'Preset Settings',
              onClick: () => undefined,
              title: 'Preset settings are available when loading finishes',
            },
          ]}
          rightItems={[
            {
              ...controlOutputMenuItem,
              disabled: true,
              title: 'CTRL outputs are available when loading finishes',
            },
            {
              key: 'midi',
              icon: MidiConnectorIcon,
              iconClassName: 'h-9 w-9',
              label: 'Midi',
              quickActionColor: UTILITY_QUICK_ACTION_COLORS.midi,
              onClick: () => undefined,
              title: 'Midi is available when loading finishes',
            },
            {
              key: 'mixer',
              icon: SlidersHorizontal,
              label: 'Mixer',
              quickActionColor: UTILITY_QUICK_ACTION_COLORS.mixer,
              onClick: () => undefined,
              title: 'Mixer is available when loading finishes',
            },
            {
              key: 'tuner',
              icon: TuningForkIcon,
              label: 'Tuner',
              quickActionColor: UTILITY_QUICK_ACTION_COLORS.tuner,
              onClick: () => undefined,
              title: 'Tuner is available when loading finishes',
            },
          ]}
          title="Preset Editor"
          statusOverride={presetLoadingStatus}
        />
      </div>
    );
  }

  const presetExitDialog = (
    <SaveChangesDialog
      open={showExitPrompt}
      itemName="This Preset"
      busy={isSavingPreset}
      canSave={canSaveFromExitPrompt}
      error={exitPromptError}
      onBack={() => {
        setShowExitPrompt(false);
        setPendingNamMode(undefined);
        setExitPromptError('');
      }}
      onDontSave={handleDiscardAndExit}
      onSave={() => {
        void handleSaveAndExit();
      }}
    >
      <SaveChangesNameField
        label="Preset Name"
        value={presetName}
        maxLength={MAX_PRESET_NAME_LENGTH}
        onChange={(value) => {
          updatePresetName(value);
          setExitPromptError('');
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.stopPropagation();
            void handleSaveAndExit();
          } else if (event.key === 'Escape') {
            event.stopPropagation();
            setShowExitPrompt(false);
            setPendingNamMode(undefined);
            setExitPromptError('');
          }
        }}
      />
    </SaveChangesDialog>
  );

  if ((activeVirtualEditor !== null || editorVariant === 'virtual-only' || editorVariant === 'ampsim-only') && !isMidiPageOpen) {
    const virtualEditorEpoch = ampRuntimeEpochRef.current;
    const VirtualEditorComponent = editorVariant === 'virtual-only' || editorVariant === 'ampsim-only'
      ? VirtualOnlyEditor
      : VirtualLoopEditor;
    return (
      <section
        className="relative isolate h-full min-h-0 overflow-hidden"
        style={PRESET_EDITOR_JAM_THEME_STYLE}
        data-preset-editor-theme="jam"
        data-virtual-editor-page="true"
      >
        {snapshotBusy && <div className="absolute inset-0 z-[290]" aria-label="Switching Snapshot" aria-busy="true" />}
        {editorVariant === 'standard' && presetExitDialog}
        {namWarningDialog}
        <VirtualEditorComponent
        ampAssetCatalog={ampAssetCatalog}
        onChangeNamMode={isSavingPreset || isApplyingPresetChange || snapshotBusy ? undefined : mode => {
          setPendingNamMode(mode);
          setExitPromptError('');
          setShowExitPrompt(true);
        }}
        onOpenSignalMixer={openPresetMixer}
        songAmpBypass={bypassAmps}
        snapshotLocked={Boolean(bankPath && snapshotIndex < 0)}
        bankUsage={snapshotIndex >= 0 ? bankInfo?.used : undefined}
        bankStageUsage={snapshotIndex >= 0 ? bankInfo?.usedStages : undefined}
        onBankEditBlocked={setBankWarning}
        snapshotNavigation={editorVariant === 'virtual-only' ? {
          disabled: snapshotBusy || isSavingPreset || !canNavigateSnapshots,
          footswitchPaused: showExitPrompt || showPresetSettings || showBankSettings || showRecorderSettings ||
            Boolean(showNamWarning || bankWarningMessage),
          previous: previousSnapshot?.name,
          next: nextSnapshot?.name ?? `Snapshot ${nextSnapshotNumber}`,
          move: navigateSnapshot,
          moveBank: navigateBank,
        } : undefined}
        ampOnly={editorVariant === 'ampsim-only'}
        contextKey={`${presetPath ?? 'new'}:${ampRuntimeEpochRef.current}`}
        effectsLoopBypassMemory={effectsLoopBypassMemory}
        onEnsureAmpStage={ensureAmpStage}
        onCommitToneStack={async (loop, stack) => {
          const stackId = loop === 'loop1' ? 'primary' : 'secondary';
          const api = await getApiClient();
          if (!api || virtualEditorEpoch !== ampRuntimeEpochRef.current) throw new Error('The loop editor session has ended.');
          const updated = applyMixerAmpHeadToStack(stack, loop === 'loop1' ? 1 : 2, mixerStateFromPayload(persistedMixerRef.current).channels);
          const response = await api.syncVirtualStackFor(serialiseVirtualStack(updated), stackId);
          if (!response.ok || !Array.isArray(response.virtualStack)) throw new Error(response.error || 'Guitarix could not apply the tone.');
          if (virtualEditorEpoch !== ampRuntimeEpochRef.current) throw new Error('The loop editor session has changed.');
          const canonical = clampPrimaryVirtualStack(hydrateVirtualStack(logicalRuntimeResponseStack(response.virtualStack)));
          const signature = stackId === 'primary' ? lastPrimaryRuntimeSyncSignatureRef : lastSecondaryRuntimeSyncSignatureRef;
          signature.current = virtualStackSyncSignature(canonical);
          applyVirtualStackRuntimeResponse(response, stackId);
        }}
        virtualLoop1Stack={virtualStack}
        virtualLoop2Stack={virtualLoop2Stack}
        virtualLoop1Enabled={virtualLoop1Enabled}
        virtualLoop2Enabled={virtualLoop2Enabled}
        virtualLoopBypassLocked={recorderEnabled}
        loopPositions={virtualPositions}
        splitControls={editorVariant === 'standard' ? {
          inputs: virtualSplits,
          onPreview: inputs => { void writeVirtualSplits(inputs, virtualEditorEpoch).catch(() => undefined); },
          onChange: inputs => changeVirtualSplits(inputs, true),
          busy: isApplyingPresetChange || isSavingPreset,
          warning: firmwareRouteWarning,
        } : undefined}
        onClose={() => {
          if (editorVariant === 'virtual-only' || editorVariant === 'ampsim-only') {
            handleBackClick();
            return;
          }
          setActiveVirtualEditor(null);
          setVirtualControlTarget(undefined);
        }}
        initialLoop={activeVirtualEditor ?? 'loop1'}
        initialControlTarget={virtualControlTarget}
        editableWhenBypassed={editorVariant === 'standard' || editorVariant === 'ampsim-only'}
        navigation={presetOnlyNavigation}
        navigationRightItems={virtualOnlyNavigationRightItems}
        onUpdateLoop1Stack={(nextStack) => {
          targetedAmpStageSyncSuppressionRef.current.primary.until = 0;
          setVirtualStack(clampPrimaryVirtualStack(
            applyMixerAmpHeadToStack(nextStack, 1, mixerStateFromPayload(persistedMixerRef.current).channels),
          ));
        }}
        onUpdateLoop2Stack={(nextStack) => {
          targetedAmpStageSyncSuppressionRef.current.secondary.until = 0;
          setVirtualLoop2Stack(clampPrimaryVirtualStack(
            applyMixerAmpHeadToStack(nextStack, 2, mixerStateFromPayload(persistedMixerRef.current).channels),
          ));
        }}
        onLoop1EnabledChange={(enabled) => {
          void handleVirtualLoopEnabledChange(1, enabled);
        }}
        onLoop2EnabledChange={(enabled) => {
          void handleVirtualLoopEnabledChange(2, enabled);
        }}
        onLoop1ParameterChange={(instanceId, paramName, value) => {
          if (virtualEditorEpoch !== ampRuntimeEpochRef.current) return;
          markSnapshotEdited();
          setVirtualStack((prev) => {
            let changed = false;
            const next = prev.map((pedal) => {
              if (pedal.instanceId !== instanceId) {
                return pedal;
              }
              const definition = pedal.parameterDefs?.find((candidate) => candidate.key === paramName);
              const nextValue = definition
                ? clampParameterValue(value, definition.min, definition.max)
                : value;
              if (pedal.parameters?.[paramName] === nextValue) {
                return pedal;
              }
              changed = true;
              return pedal.type === 'amp' ? withAmpParameterValue(pedal, paramName, nextValue) : {
                ...pedal, parameters: { ...pedal.parameters, [paramName]: nextValue },
              };
            });
            if (!changed) {
              return prev;
            }
            if (isAmpHeadMasterParamKey(paramName)) {
              syncMixerFromAmpStack(1, next);
            }
            return next;
          });
          const interactionKey = `primary:${instanceId}:${paramName}`;
          const previewInteraction = virtualParameterInteractionsRef.current[interactionKey];
          delete virtualParameterInteractionsRef.current[interactionKey];
          const interaction = previewInteraction
            ? { ...previewInteraction, sequence: previewInteraction.sequence + 1 }
            : undefined;
          void updateVirtualPedalParameter(instanceId, paramName, value, 'primary', interaction);
        }}
        onLoop2ParameterChange={(instanceId, paramName, value) => {
          if (virtualEditorEpoch !== ampRuntimeEpochRef.current) return;
          markSnapshotEdited();
          setVirtualLoop2Stack((prev) => {
            let changed = false;
            const next = prev.map((pedal) => {
              if (pedal.instanceId !== instanceId) {
                return pedal;
              }
              const definition = pedal.parameterDefs?.find((candidate) => candidate.key === paramName);
              const nextValue = definition
                ? clampParameterValue(value, definition.min, definition.max)
                : value;
              if (pedal.parameters?.[paramName] === nextValue) {
                return pedal;
              }
              changed = true;
              return pedal.type === 'amp' ? withAmpParameterValue(pedal, paramName, nextValue) : {
                ...pedal, parameters: { ...pedal.parameters, [paramName]: nextValue },
              };
            });
            if (!changed) {
              return prev;
            }
            if (isAmpHeadMasterParamKey(paramName)) {
              syncMixerFromAmpStack(2, next);
            }
            return next;
          });
          const interactionKey = `secondary:${instanceId}:${paramName}`;
          const previewInteraction = virtualParameterInteractionsRef.current[interactionKey];
          delete virtualParameterInteractionsRef.current[interactionKey];
          const interaction = previewInteraction
            ? { ...previewInteraction, sequence: previewInteraction.sequence + 1 }
            : undefined;
          void updateVirtualPedalParameter(instanceId, paramName, value, 'secondary', interaction);
        }}
        onLoop1ParameterPreview={(instanceId, paramName, value, interactionId, sequence) => {
          if (virtualEditorEpoch !== ampRuntimeEpochRef.current) return;
          markSnapshotEdited();
          previewVirtualPedalParameter(1, instanceId, paramName, value, interactionId, sequence);
        }}
        onLoop2ParameterPreview={(instanceId, paramName, value, interactionId, sequence) => {
          if (virtualEditorEpoch !== ampRuntimeEpochRef.current) return;
          markSnapshotEdited();
          previewVirtualPedalParameter(2, instanceId, paramName, value, interactionId, sequence);
        }}
        onLoop1ExpressionAssignmentChange={(instanceId, ...change) => {
          updateVirtualExpressionAssignment('primary', instanceId, ...change);
        }}
        onLoop2ExpressionAssignmentChange={(instanceId, ...change) => {
          updateVirtualExpressionAssignment('secondary', instanceId, ...change);
        }}
        onEqSoloChange={setEqBusSolo}
        activeSoloLoop={eqSoloLoop}
        onLoop1NamFileChange={(instanceId, path) => (
          updateVirtualPedalNamFile(instanceId, path, 'primary')
        )}
        onLoop2NamFileChange={(instanceId, path) => (
          updateVirtualPedalNamFile(instanceId, path, 'secondary')
        )}
        onLoop1AmpStageChange={(instanceId, stage, updates) => {
          if ('enabled' in updates || 'controls' in updates || 'dualMode' in updates) markSnapshotEdited();
          return updateVirtualAmpStage(instanceId, stage, updates);
        }}
        onLoop2AmpStageChange={(instanceId, stage, updates) => {
          if ('enabled' in updates || 'controls' in updates || 'dualMode' in updates) markSnapshotEdited();
          return updateVirtualAmpStage(instanceId, stage, updates, 'secondary');
        }}
        onLoop1AmpStageStatusRefresh={(instanceId) => refreshVirtualAmpStageStatus(instanceId)}
        onLoop2AmpStageStatusRefresh={(instanceId) => refreshVirtualAmpStageStatus(instanceId, 'secondary')}
        onLoop1TogglePedalEnabled={(instanceId, enabled) => {
          markSnapshotEdited();
          handleLoop1VirtualPedalEnabled(instanceId, enabled);
        }}
        onLoop2TogglePedalEnabled={(instanceId, enabled) => {
          markSnapshotEdited();
          handleLoop2VirtualPedalEnabled(instanceId, enabled);
        }}
        virtualLibrary={virtualLibrary}
        theme={_theme}
        />
        {recorderSettingsDialog}
        {editorVariant === 'virtual-only' && <BankWarningDialog
          message={bankWarningMessage}
          onClose={() => {
            if (bankWarning) setBankWarning(undefined);
            else if (presetIoStatus.startsWith('Preset sync failed: ')) setPresetIoStatus('');
            else setFirmwareRouteWarning('');
          }}
          onRemove={bankWarning?.removal ? async () => {
            const removal = bankWarning.removal;
            if (!removal) return;
            setSnapshotBusy(true);
            try {
              if (await removal.apply() !== false) bypassRemoved.current = [...bypassRemoved.current, removal.slot];
            } finally {
              setSnapshotBusy(false);
            }
          } : undefined}
        />}
        {editorVariant === 'virtual-only' && showBankSettings && <NameEntryModal open title="Bank Settings"
          nameLabel="Bank name" initialName={bankMetadata.name} tagLabel="Tag" initialTag={bankMetadata.tag}
          initialColor={bankMetadata.color} showColorPicker confirmLabel="Done"
          onClose={() => setShowBankSettings(false)} onConfirm={metadata => {
            setBankMetadata(metadata);
            setShowBankSettings(false);
          }} />}
        {editorVariant === 'virtual-only' && showPresetSettings && <NameEntryModal open
          title="Snapshot Settings" nameLabel="Snapshot name" initialName={currentSnapshotName}
          tagLabel="Tag" initialTag={presetTag} initialColor={presetColor} showColorPicker
          confirmLabel="Done" onClose={() => setShowPresetSettings(false)}
          onConfirm={({ name, tag, color }) => {
            updatePresetName(name);
            setPresetTag(tag);
            if (color) setPresetColor(color);
            setShowPresetSettings(false);
          }} />}
      </section>
    );
  }

  // Render the UI tree for the current state and props.
  return (
    <>
      {namWarningDialog}
      <div
        data-preset-pointer-surface
        data-preset-editor-theme="jam"
        className="prototype-preset-editor"
        data-prototype-editor="live"
        aria-busy={isApplyingPresetChange || undefined}
        onKeyDownCapture={isApplyingPresetChange ? (event) => { event.preventDefault(); event.stopPropagation(); } : undefined}
        style={{
          ...PRESET_EDITOR_JAM_THEME_STYLE,
          background: PRESET_EDITOR_BACKGROUND,
          color: 'var(--app-text-primary)',
        }}
      >
        
        {bypassAmps && <div role="status" className="pointer-events-none absolute bottom-2 left-1/2 z-30 -translate-x-1/2 rounded bg-neutral-900 px-3 py-1 text-white">{bypassNotice(bypassAmps)}</div>}
        <PresetNavigationFrame>
        <EditorNavigationBar
          showInputBufferControl
          inputBufferOnLeft
          inputBufferDisabled={inputBuffersDisabled}
          onInputBufferDisabledChange={handleInputBufferDisabledChange}
          statusOverride={presetLoadingStatus}
          leftItems={[
                {
                  key: 'back',
                  icon: ArrowLeft,
                  label: 'Back',
                  onClick: isMidiPageOpen ? () => { if (midiSection !== 'main') setMidiResetToken((n) => n + 1); else onMidiToggle(); } : handleBackClick,
                  title: isMidiPageOpen ? (midiSection === 'main' ? 'Back to Preset Editor' : 'Back to MIDI') : undefined,
                },
                {
                  key: 'preset-settings',
                  icon: Settings,
                  label: 'Preset Settings',
                  onClick: () => setShowPresetSettings(true),
                  title: 'Preset Settings',
                },
                recorderSettingsItem,
              ]}
          title={presetName}
          titleIcon={Pencil}
          titleIconColor={FLAME_THEME_COLOR}
          isEditingTitle={isEditingName}
          onTitleClick={() => setIsEditingName(true)}
          titleInputValue={presetName}
          titleInputMaxLength={MAX_PRESET_NAME_LENGTH}
          onTitleInputChange={(value) => {
            updatePresetName(value);
            if (showExitPrompt) {
              setExitPromptError('');
            }
          }}
          onTitleInputBlur={handleNameEdit}
          onTitleInputKeyDown={(event) => {
            if (showExitPrompt && event.key === 'Enter') {
              void handleSaveAndExit();
              return;
            }
            if (showExitPrompt && event.key === 'Escape') {
              setShowExitPrompt(false);
              setPendingNamMode(undefined);
              setExitPromptError('');
              return;
            }
            if (event.key === 'Enter') {
              handleNameEdit();
            }
          }}
          rightItems={[
                ...(isMidiPageOpen && midiSection === 'send' ? [{
                  key: 'midi-library', icon: Library, label: 'MIDI Library Mode', quickActionColor: '#ef4444',
                  active: midiLibraryMode, onClick: () => setMidiLibraryMode((value) => !value), title: 'Choose MIDI Functions by Name',
                }] : []),
                controlOutputMenuItem,
                {
                  key: 'midi',
                  icon: MidiConnectorIcon,
                  iconClassName: 'h-9 w-9',
                  label: 'Midi',
                  quickActionColor: UTILITY_QUICK_ACTION_COLORS.midi,
                  onClick: onMidiToggle,
                  active: isMidiPageOpen,
                  title: 'Midi',
                },
                {
                  key: 'mixer',
                  icon: SlidersHorizontal,
                  label: 'Mixer',
                  quickActionColor: UTILITY_QUICK_ACTION_COLORS.mixer,
                  onClick: openPresetMixer,
                  title: 'Mixer',
                },
                {
                  key: 'tuner',
                  icon: TuningForkIcon,
                  label: 'Tuner',
                  quickActionColor: UTILITY_QUICK_ACTION_COLORS.tuner,
                  onClick: onTunerToggle,
                  title: 'Tuner',
                },
              ]}
        />
        </PresetNavigationFrame>

        {presetExitDialog}

        {showTemplatePicker ? (
          <PresetTemplatePicker
            ready={hasLoadedPresetRef.current}
            status={presetIoStatus}
            onBack={() => onBack({ restorePreviousRuntime: true })}
            onSelect={handleSelectPresetTemplate}
          />
        ) : null}
        
        {isMidiPageOpen ? (
          <div className="absolute top-20 bottom-0 left-0 right-0">
            <MidiEditor
              libraryMode={midiLibraryMode}
              onActiveSectionChange={setMidiSection}
              resetToMainToken={midiResetToken}
              messages={normaliseMidiMessageRows(persistedMidiSendPage)}
              midiInChannel={midiInChannel}
              midiInMode={midiInMode}
              onMidiInChannelChange={onMidiInChannelChange}
              onMidiInModeChange={onMidiInModeChange}
              midiMapEntries={midiMapEntries}
              onMessagesChange={(messages) => {
                const normalisedMessages = normaliseMidiMessageRows(messages);
                setPersistedMidiSendPage((current) => ({
                  ...current,
                  ...legacyMidiFieldsFromRows(normalisedMessages),
                  messages: normalisedMessages,
                }));
              }}
            />
          </div>
        ) : (
          <>
        <PresetEditorSurface
          history={{
            canUndo: editHistory.canUndo,
            canRedo: editHistory.canRedo,
            busy: isApplyingPresetChange || isSavingPreset,
            onUndo: () => { void editHistory.step('undo', restoreHistoryDraft); },
            onRedo: () => { void editHistory.step('redo', restoreHistoryDraft); },
          }}
          folderPages={virtualPreviewPages}
          onFolderPageChange={(id, page) => setVirtualPreviewPages((current) => ({ ...current, [id]: page }))}
          looperEnabled={recorderEnabled}
          warning={desktopPreview ? '' : firmwareRouteWarning}
          namBypasses={{ 1: namCompatibilityByLoop[1].bypasses, 2: namCompatibilityByLoop[2].bypasses }}
          positions={virtualPositions} onPositionsChange={handleVirtualPositionsChange}
          splitControls={{ inputs: virtualSplits, onChange: changeVirtualSplits, busy: isApplyingPresetChange || isSavingPreset }}
          signal={{
            containerRef,
            slotsA,
            slotsB,
            fixedSlots,
            activePointerDrag: activePresetPointerDrag,
            onPointerDragStart: beginPresetPointerDrag,
            onToggleVirtualLoopBypass: (loop) => { void handleVirtualLoopEnabledChange(loop, !(loop === 1 ? virtualLoop1Enabled : virtualLoop2Enabled)); },
            onToggleVirtualObjectBypass: (loop, target) => {
              if (target.kind === 'amp-stage') { toggleVirtualAmpStage(loop, target.stage); return; }
              const stack = loop === 1 ? virtualStack : virtualLoop2Stack;
              const pedal = splitVirtualStack(stack).pedalStack.find(item => (item.instanceId ?? item.id) === target.instanceId);
              if (pedal?.instanceId) (loop === 1 ? handleLoop1VirtualPedalEnabled : handleLoop2VirtualPedalEnabled)(pedal.instanceId, pedal.enabled === false);
            },
            onRemoveBusASlot: handlePedalRemove,
            onRemoveBusBSlot: handlePedalRemoveB,
            onToggleBypassBusASlot: handleToggleBypassBusA,
            onToggleBypassBusBSlot: handleToggleBypassBusB,
            onToggleBypassFixedSlot: handleToggleBypassFixed,
            onOpenDrawer: () => {
              setSelectedLoopId(null);
              drawerPlacementTargetRef.current = null;
              setDrawerPlacementTarget(null);
              setSelectedSlotSource(null);
              setPedalDrawerTab('physical');
              setPedalDrawerCategory('all');
              setDrawerHeight(1);
            },
            onSlotActivate: handleSlotActivation,
            hasSelectedLoop: Boolean(selectedLoopId || selectedSlotSource),
            busInputRouting,
            busOutputRouting,
            outputBasePair: iovOutputBasePair,
            onCycleBusInput: handleCycleBusInput,
            onCycleOutput: handleCycleOutput,
            onSwapOutputs: handleSwapOutputs,
            pathBMode,
            onAddParallelBus: handleAddParallelBus,
            onRemoveParallelBus: requestRemoveParallelBus,
            onPathBModeChange: handlePathBModeChange,
            onOpenMixer: openPresetMixer,
            virtualLoop1Enabled,
            virtualLoop2Enabled,
            virtualLoop1Stack: bypassAmps ? virtualStack.map(p => previewJamAmp(p, bypassAmps)) : virtualStack,
            virtualLoop2Stack: bypassAmps ? virtualLoop2Stack.map(p => previewJamAmp(p, bypassAmps)) : virtualLoop2Stack,
            onOpenVirtualLoop1: (target) => openVirtualEditor(1, target),
            onOpenVirtualLoop2: (target) => openVirtualEditor(2, target),
            footswitchSelectedId: footswitchNav.selectedId,
            footswitchFineMode: footswitchNav.fineMode,
            footswitchExpressionPedal: footswitchNav.expressionPedal,
          }}
          drawer={{
            drawerHeight,
            isDndActive: Boolean(activePresetPointerDrag),
            onDragEnd: handleDragEnd,
            onRequestOpen: () => setDrawerHeight(1),
            onRequestClose: closePresetPedalDrawer,
            loopDrawerItems: loopDrawerDisplayItems,
            loopLocations,
            selectedLoopId,
            onLoopSelect: (loopId) => {
              const selectedLoop = loopDrawerDisplayItems.find((item) => item.loopId === loopId);
              const placementTarget = drawerPlacementTargetRef.current ?? drawerPlacementTarget;
              if (placementTarget && selectedLoop) {
                handleLoopDrawerDrop({
                  loopId: selectedLoop.loopId,
                  pedal: selectedLoop.pedal ? { ...selectedLoop.pedal, loopId: selectedLoop.loopId } : null,
                }, placementTarget.bus, placementTarget.index);
                return;
              }
              drawerPlacementTargetRef.current = null;
              setDrawerPlacementTarget(null);
              setSelectedSlotSource(null);
              setSelectedLoopId((current) => (current === loopId ? null : loopId));
              setDrawerHeight(0);
            },
            onOpenPedalboard: onNavigateToPedalboard,
            virtualLibrary,
            virtualLoop1Stack: virtualStack,
            virtualLoop2Stack,
            activePointerDrag: activePresetPointerDrag,
            onPointerDragStart: beginPresetPointerDrag,
            activeTab: pedalDrawerTab,
            onActiveTabChange: handlePedalDrawerTabChange,
            categoryFilter: pedalDrawerCategory,
            onCategoryFilterChange: setPedalDrawerCategory,
            isSortedAlphabetically: isPedalDrawerSorted,
            onSortedAlphabeticallyChange: setIsPedalDrawerSorted,
            sortDirection: pedalDrawerSortDirection,
            onSortDirectionChange: setPedalDrawerSortDirection,
            footswitchSelectedId: footswitchNav.selectedId,
            footswitchFineMode: footswitchNav.fineMode,
            footswitchExpressionPedal: footswitchNav.expressionPedal,
          }}
        />

          </>
        )}

        <PresetSettingsDialog
          open={showPresetSettings}
          presetName={presetName}
          presetTag={presetTag}
          presetColor={presetColor}
          tagSuggestions={availablePresetTags}
          onClose={() => setShowPresetSettings(false)}
          onPresetNameChange={updatePresetName}
          onPresetTagChange={setPresetTag}
          onPresetColorChange={setPresetColor}
        />

        {recorderSettingsDialog}
        <AlertDialog open={showRemoveParallelBus} onOpenChange={setShowRemoveParallelBus}>
          <AlertDialogContent className="sm:max-w-2xl" style={{ backgroundColor: 'var(--app-surface)', color: 'var(--app-text-primary)', borderColor: 'var(--app-border)' }}>
            <AlertDialogHeader>
              <AlertDialogTitle className="text-2xl leading-snug">Remove Parallel Bus B?</AlertDialogTitle>
              <AlertDialogDescription className="text-xl leading-relaxed" style={{ color: 'var(--app-text-muted)' }}>
                Bus B will be muted and its loop placements removed. Your pedals and virtual effect settings will remain available in the drawer.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogAction
                className="min-h-14 border bg-transparent px-6 text-lg hover:bg-white/10"
                style={{ borderColor: 'var(--app-border)', color: 'var(--app-text-primary)' }}
                onClick={handleRemoveParallelBus}
              >
                Remove Bus B
              </AlertDialogAction>
              <AlertDialogCancel
                className="min-h-14 border-transparent px-6 text-lg hover:brightness-110 focus-visible:ring-2 focus-visible:ring-[#F15025]"
                style={{ backgroundColor: FLAME_THEME_COLOR, color: '#FFFFFF' }}
              >
                Cancel
              </AlertDialogCancel>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <ParallelBusRequiredDialog open={showOutputRoutingExplanation} onClose={() => setShowOutputRoutingExplanation(false)} reason="outputs" />
        <ParallelLoopWarningDialog
          open={showParallelLoopWarning}
          compatiblePedals={compatibleParallelPedals}
          onClose={() => setShowParallelLoopWarning(false)}
          onOpenPedalboard={onNavigateToPedalboard}
        />

        <PedalParametersDialog
          open={Boolean(editingPedalLocation && activePedalForEditing)}
          editingLocation={editingPedalLocation}
          pedal={activePedalForEditing}
          onClose={() => setEditingPedalLocation(null)}
          onParameterChange={updateActivePedalParameter}
        />
        {isApplyingPresetChange && <div className="fixed inset-0 z-[500]" aria-hidden="true" />}

      </div>
      <FootswitchHintOverlay fineMode={footswitchNav.fineMode} expressionPedal={footswitchNav.expressionPedal} labels={footswitchNav.labels} visible={footswitchNav.labelsVisible} />
    </>
  );
}
