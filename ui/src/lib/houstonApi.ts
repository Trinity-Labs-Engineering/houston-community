import type { JamStageBypass, JamMasterRoutingModes } from './jamMasterRouting';
import type { Tone3000Client } from './tone3000';
import type { CaptureClient } from './capture';
import type { PreparedPresetReference } from './preparedSceneRuntime';
import type { VirtualSplits } from './virtualSplits';
import type { MidiLibraryDevice } from './midiLibrary';
import { completeAppProgress, failAppProgress, showAppProgress } from './appProgress';
import { loadLedConfig } from './ledConfig';

export interface RuntimeTempo {
  bpm: number | null;
  clickEnabled?: boolean;
  effectiveBpm: number;
  source: 'unset' | 'auto' | 'manual';
  songId: string | null;
}

export interface MidiClockOutputStatus {
  running: boolean;
  bpm: number;
  ticksSent: number;
  droppedTicks: number;
  sendErrors: number;
  lastError: string;
  startedAt?: number | null;
}

export interface HarmoniserStatus {
  available: boolean;
  active: boolean;
  locked: boolean;
  outOfKey: boolean;
  generation?: number;
}

export interface BankEditorInfo extends BankSummary {
  used: Record<'primary' | 'secondary', Record<string, string[]>>;
  usedStages: Record<'primary' | 'secondary', Record<string, Partial<Record<'head' | 'nam' | 'ir', string[]>>>>;
}

export interface BankMetadata {
  name: string;
  tag: string;
  color?: string;
}

export interface BankSummary extends BankMetadata {
  path: string;
  color: string;
  snapshots: { name: string; path: string; description?: string; tag: string; color: string }[];
}

export interface BankSlotBypass {
  lane: 'primary' | 'secondary';
  instanceId: string;
  stage?: 'head' | 'nam' | 'ir';
}

export interface BankDraftRequest {
  bankPath?: string;
  bankRevision?: string;
  bank: BankMetadata;
  routeIov: number;
  current: string;
  drafts: Record<string, Record<string, unknown>>;
  bypassRemoved: BankSlotBypass[];
}

export interface SamplePadsState {
  needsKitChoice?: boolean;
  kit: string;
  kits: { value: string; label: string }[];
  samples: string[];
  pads: { label: string; sample: string; note: number; missing?: string }[];
}

export interface AudioNotice {
  id: number;
  lane: 'primary' | 'secondary' | 'outputs';
  kind: 'bypass' | 'limited' | 'gate' | 'codec' | 'blocked' | 'recovered';
  retry: boolean;
}

export interface SupportExport {
  state: 'idle' | 'saving' | 'saved' | 'failed' | 'sending' | 'sent' | 'unconfirmed' | 'oversized' | 'conflict' | 'limited';
  retainedId?: string;
  retainedLibrary?: boolean;
  lastReportId?: string;
  retryAfter?: number;
  name?: string;
}

export interface HoustonApiResponse {
  audioNotice?: AudioNotice;
  supportExport?: SupportExport;
  uploadAvailable?: boolean;
  samplePads?: SamplePadsState;
  banks?: BankSummary[];
  bankEditor?: BankEditorInfo;
  bankPath?: string;
  playing?: boolean;
  modifiers?: {
    active: boolean; inputAvailable: boolean; inputError?: string; outputError?: string;
    targets?: { stackId: string; instanceId: string; parameter: string; kind: string; value: number | null; assignment: unknown }[];
  };
  harmoniserStatus?: HarmoniserStatus;
  ok: boolean;
  error?: string;
  action?: string;
  state?: string;
  message?: string;
  details?: string[];
  exitCode?: number;
  isRunning?: boolean;
  path?: string;
  relativePath?: string;
  exists?: boolean;
  deleted?: boolean;
  conflict?: boolean;
  restoredFiles?: number;
  preset?: Record<string, unknown>;
  presets?: unknown[];
  songs?: unknown[];
  setlists?: unknown[];
  boards?: unknown[];
  board?: Record<string, unknown>;
  effectSetting?: Record<string, unknown>;
  effectSettings?: unknown[];
  midiUtility?: Record<string, unknown>;
  midiUtilities?: unknown[];
  archives?: { name?: string; path?: string; sizeBytes?: number; modifiedAt?: string }[];
  jam?: Record<string, unknown>;
  virtualPedals?: unknown[];
  virtualStack?: unknown[];
  virtualStacks?: Record<string, unknown[]>;
  audioSession?: Record<string, unknown>;
  preparedSongScenes?: Record<string, unknown>;
  scene?: Record<string, unknown>;
  sceneActivation?: Record<string, unknown>;
  superseded?: boolean;
  namFiles?: AmpAssetFile[];
  ampNamFiles?: AmpAssetFile[];
  pedalNamFiles?: AmpAssetFile[];
  unassignedNamFiles?: AmpAssetFile[];
  irFiles?: AmpAssetFile[];
  asset?: AmpAssetFile;
  importedAssets?: AmpAssetFile[];
  updatedAssets?: AmpAssetFile[];
  pendingNamImports?: NamImportPack[];
  destination?: string;
  directories?: Record<string, string>;
  ampStageConfig?: Record<string, unknown>;
  ampStageNotice?: string;
  ampStageCulledNamPath?: string;
  culledNamPaths?: string[];
  namPath?: string;
  busState?: string;
  stackId?: string;
  instanceId?: string;
  paramName?: string;
  value?: number;
  brightness?: number;
  persisted?: boolean;
  whiteBalance?: number[];
  leds?: unknown[];
  rawBrightness?: number;
  enabled?: boolean;
  snapshot?: Record<string, unknown>;
  firmwareRouteState?: Record<string, unknown>;
  firmwareRouteCapabilities?: {
    independentVirtualRouting: boolean;
    guardedRouteActivation: boolean;
    warning: string | null;
  };
  inputBuffers?: { disabled: boolean | null; dryRun?: boolean };
  ctrlOutputs?: Record<string, unknown>;
  appTheme?: Record<string, unknown>;
  navigationState?: Record<string, unknown>;
  pedalboardState?: Record<string, unknown>;
  wifiNetworks?: { ssid: string; security?: string; signal?: number; connected?: boolean }[];
  midiClock?: MidiClockOutputStatus;
  tempo?: RuntimeTempo;
  versionInfo?: { current?: string; details?: string[] };
  firmware?: {
    command?: string;
    commands?: string[];
    commandText?: string;
    port?: string;
    baudrate?: number;
    bytesWritten?: number;
    interPacketDelay?: number;
    dryRun?: boolean;
    ledOp?: number;
    brightness?: number;
    leds?: unknown[];
    appliedOp?: number;
    bypassEnabled?: boolean;
    group?: string;
    routeIov?: number;
    routeSlots?: number;
    routeMisc?: number;
    virtualRoute?: { v1: number; v2: number };
    physicalOrder?: { A: number[]; B: number[] };
    effectiveVirtualRoute?: { v1: number; v2: number };
    routeHex?: string;
    routeApplyMode?: string;
    routeCommand?: string;
    stateCode?: string;
    left?: string;
    right?: string;
    outputBasePair?: string;
    normalization?: {
      v1BypassedWithoutL1?: boolean;
      v2BypassedWithoutL2?: boolean;
      l1PhysicalBypassedWithoutL1?: boolean;
      l2PhysicalBypassedWithoutL2?: boolean;
    };
    applied?: {
      routeIov?: number;
      routeSlots?: number;
      routeMisc?: number;
      virtualRoute?: { v1: number; v2: number };
      physicalOrder?: { A: number[]; B: number[] };
      effectiveVirtualRoute?: { v1: number; v2: number };
    };
  };
  mixer?: Record<string, unknown>;
  midiDevices?: MidiLibraryDevice[];
  midiDevice?: MidiLibraryDevice;
  midi?: Record<string, unknown>;
  midiIn?: Record<string, unknown>;
  midiMap?: MidiMapStatus;
  recorder8?: {
    running?: boolean;
    ok?: boolean;
    error?: string;
    recordingsDir?: string;
    stateFile?: string;
    health?: Record<string, unknown>;
    routing?: Record<string, unknown>;
    routingError?: string;
    state?: Record<string, unknown>;
    action?: string;
    result?: Record<string, unknown>;
  };
  tuner?: {
    apiUrl?: string;
    health?: Record<string, unknown>;
    routing?: Record<string, unknown>;
    routingError?: string;
    hardwareBypassEnabled?: boolean;
  };
  spectrum?: {
    apiUrl?: string;
    health?: Record<string, unknown>;
    routing?: Record<string, unknown>;
    routingError?: string;
  };
  compressor?: {
    apiUrl?: string;
    health?: Record<string, unknown>;
    routing?: Record<string, unknown>;
    routingError?: string;
  };
  lv2Host?: {
    apiUrl?: string;
    libraryDir?: string;
    health?: Record<string, unknown>;
  };
  controlStatus?: Record<string, unknown>;
  performance?: Record<string, unknown>;
}

export interface PreparedAdjacentSongScene {
  songId: string;
  revision: string | number;
  slot: number;
  presetPath: string;
  presetPaths?: Array<string | null>;
  deletedSlots?: number[];
}

export interface PresetFirmwareSettings {
  /** Omission preserves the current hardware setting for legacy presets. */
  inputBuffersDisabled?: boolean;
}

export interface FirmwareRouteState {
  /** Digital taps applied with the scene while the relay route is guarded. */
  virtualSplits?: VirtualSplits;
  /** Assigned rev-e insertion sites, retained while a loop is bypassed. */
  virtualRoute?: { v1: number; v2: number };
  physicalOrder?: { A: number[]; B: number[] };
  inputRouting: Record<'A' | 'B', 1 | 2>;
  outputRouting: Record<'A' | 'B', 1 | 2 | 'MIX'>;
  outputBasePair?: 'BUSA/BUSB' | 'BUSB/BUSA';
  routeApplyMode?: 'full' | 'iov' | 'state';
  stateCode?: string;
  routeIov?: number;
  routeSlots?: number;
  routeMisc?: number;
  virtualLoop1Enabled: boolean;
  virtualLoop2Enabled: boolean;
  busASlots: number[];
  busBSlots: number[];
  loopBypass?: Record<string, boolean>;
  globalMute?: boolean;
  busBPhaseInvert?: boolean;
  fixedLoop6Bypassed?: boolean;
  fixedLoop7Bypassed?: boolean;
  mixerTargets?: Array<{
    bus: 'a' | 'b' | 'both';
    attenuationDb?: number;
    mute?: boolean;
  }>;
}

export type SaveProgressIntent = 'manual' | 'background' | 'silent';

export interface SaveCallOptions {
  progressIntent?: SaveProgressIntent;
}

export interface FootswitchRuntimeEvent {
  sequence?: number;
  switchId: number;
  switch?: number;
  name?: string;
  action: 'PRESS' | 'RELEASE' | string;
  pressed: boolean;
  edge?: string;
  source?: string;
  line?: string;
  key?: string;
  timestamp?: number;
}

export interface CalibrationReading {
  raw: number;
  corrected: number;
  heel: number | null;
  toe: number | null;
  low: number;
  high: number;
  minimum: number;
}

export interface ExpressionRuntimeEvent {
  calibrationChanged?: boolean;
  sequence?: number;
  pedal: 1 | 2 | 'bt';
  expressionId?: string;
  name?: string;
  value: number;
  rawValue?: number;
  line?: string;
  timestamp?: number;
}

export interface ControlStatusEvent {
  key?: string;
  lane?: string;
  interactionId?: string;
  sequence?: number;
  state?: string;
  authoritative?: boolean;
  deliveryConfirmed?: boolean;
  error?: string;
  timings?: Record<string, unknown>;
  [key: string]: unknown;
}

export type MidiReceiveMode = 'off' | 'receive' | 'thru';

export interface MidiRuntimeEvent {
  sequence?: number;
  source?: string;
  kind: string;
  channel?: number;
  status?: number;
  fields: Record<string, unknown>;
  bytes: number[];
  line?: string;
  timestamp?: number;
}

export interface MidiMapEntry {
  type?: string;
  messageType?: 'pc' | 'cc' | string;
  address?: string;
  program?: number | null;
  controller?: number | null;
  value?: number | null;
  label?: string;
  action?: string;
  targetType?: string;
  targetName?: string;
  targetPath?: string;
  targetId?: string;
  targetIndex?: number | null;
}

export interface MidiMapStatus {
  path?: string;
  updated?: boolean;
  entryCount?: number;
  entries?: MidiMapEntry[];
}

export type NamMode = 'legacy' | 'single' | 'lite';

export interface AmpAssetFile {
  liteCompatible?: boolean;
  id: string;
  kind: 'nam' | 'ir' | string;
  name: string;
  path: string;
  relativePath?: string;
  extension?: string;
  assetSource?: 't3k' | 'other';
  importOrigin?: 'api' | 'plugin' | 'webkiosk' | 'usb';
  tone3000?: import('./tone3000').ToneAssetOrigin;
  source?: string;
  loadable?: boolean;
  namRole?: 'amps' | 'pedals' | 'unassigned' | string;
  collectionId?: string;
  collectionName?: string;
  sourceCollectionName?: string;
  sourceArchive?: string;
}

export interface NamImportPack {
  id: string;
  name: string;
  fileCount: number;
  files: { name: string; relativePath?: string; sizeBytes?: number }[];
  gearTypes?: string[];
  detectedDestination?: 'amps' | 'pedals' | '';
  classification?: 'metadata' | 'mixed' | 'partial' | 'unknown' | string;
}

export interface BrowserPerformanceSample {
  schemaVersion: 1;
  browserTimeOriginMs: number;
  browserNowMs: number;
  intervalMs: number;
  longTasks: {
    count: number;
    totalMs: number;
    maxMs: number;
  };
  frameGaps: {
    observedFrames: number;
    count: number;
    totalMs: number;
    maxMs: number;
  };
  reactCommits: {
    count: number;
    totalMs: number;
    maxMs: number;
  };
  interactions: {
    started: number;
    committed: number;
    cancelled: number;
    nextPaintCount: number;
    nextPaintTotalMs: number;
    nextPaintMaxMs: number;
    nextPaintP95Ms: number;
    startToNextPaint: {
      count: number;
      totalMs: number;
      maxMs: number;
      p95Ms: number;
    };
    endToNextPaint: {
      count: number;
      totalMs: number;
      maxMs: number;
      p95Ms: number;
    };
  };
  rpc: HoustonRpcTelemetrySnapshot;
}

export interface HoustonRpcTelemetrySnapshot {
  requestsSent: number;
  notificationsSent: number;
  inFlightCurrent: number;
  inFlightMax: number;
  timeouts: number;
  errors: number;
}

export interface HoustonApi {
  bankEditor: (bankPath: string, path?: string) => Promise<HoustonApiResponse>;
  listBanks: () => Promise<HoustonApiResponse>;
  saveSnapshot: (payload: Record<string, unknown>, options: {
    bankPath?: string; path?: string; bankRevision?: string; bank?: BankMetadata; bypassRemoved?: BankSlotBypass[];
  }) => Promise<HoustonApiResponse>;
  duplicateSnapshot: (bankPath: string, path: string) => Promise<HoustonApiResponse>;
  previewBankDraft: (draft: BankDraftRequest, target?: string, appendName?: string) => Promise<HoustonApiResponse>;
  saveSnapshotMixer: (bankPath: string, path: string, mixer: Record<string, unknown>) => Promise<HoustonApiResponse>;
  saveBankDraft: (draft: BankDraftRequest) => Promise<HoustonApiResponse>;
  updateBankMetadata: (bankPath: string, metadata: BankMetadata, path?: string) => Promise<HoustonApiResponse>;
  tone3000: Tone3000Client;
  capture: CaptureClient;
  savePreset: (payload: Record<string, unknown>, path: string, options?: SaveCallOptions) => Promise<HoustonApiResponse>;
  loadPreparedPreset: (reference: PreparedPresetReference) => Promise<HoustonApiResponse>;
  loadPreset: (path: string) => Promise<HoustonApiResponse>;
  getDefaultPresetPath: () => Promise<string | null>;
  getDefaultSongLibraryPath: () => Promise<string | null>;
  getDefaultSetlistLibraryPath: () => Promise<string | null>;
  getDefaultJamStatePath: () => Promise<string | null>;
  reportTestEvent: (eventName: string, payload?: Record<string, unknown>) => Promise<HoustonApiResponse>;
  reportBrowserPerformanceSample: (sample: BrowserPerformanceSample) => void;
  getControlStatus: () => Promise<HoustonApiResponse>;
  getHarmoniserStatus: (stackId: 'loop1' | 'loop2', pluginId: 'harmoniser' | 'dual_harmoniser') => Promise<HoustonApiResponse>;
  getPerformanceStatus: () => Promise<HoustonApiResponse>;
  requestLoadingScreenDismiss: (payload?: Record<string, unknown>) => Promise<HoustonApiResponse>;
  samplePads: (action: 'prepare' | 'assign' | 'hit' | 'stop', params?: { kit?: string; pad?: number; sample?: string; volume?: number }) => Promise<HoustonApiResponse>;
  ensureRecorder8Service: (options?: { configureRouting?: boolean }) => Promise<HoustonApiResponse>;
  getRecorder8State: (options?: { ifRunning?: boolean }) => Promise<HoustonApiResponse>;
  runRecorder8Action: (action: string, params?: Record<string, unknown>) => Promise<HoustonApiResponse>;
  releaseRecorder8Routing: () => Promise<HoustonApiResponse>;
  ensureTunerService: (bypassEnabled?: boolean) => Promise<HoustonApiResponse>;
  stopTunerService: (keepAlive?: boolean) => Promise<HoustonApiResponse>;
  guitarixSpectrum: (targetLoop: 'loop1' | 'loop2') => Promise<HoustonApiResponse>;
  ensureSpectrumService: (targetLoop?: 'loop1' | 'loop2') => Promise<HoustonApiResponse>;
  stopSpectrumService: () => Promise<HoustonApiResponse>;
  ensureCompressorService: (targetLoop: 'loop1' | 'loop2') => Promise<HoustonApiResponse>;
  stopCompressorService: () => Promise<HoustonApiResponse>;
  setTunerHardwareBypass: (enabled: boolean) => Promise<HoustonApiResponse>;
  setMidiReceiveMode: (mode: MidiReceiveMode) => Promise<HoustonApiResponse>;
  getRuntimeTempo: () => Promise<HoustonApiResponse>;
  setRuntimeTempo: (bpm: number | null, source: RuntimeTempo['source'], songId?: string | null, clickEnabled?: boolean) => Promise<HoustonApiResponse>;
  getMidiClockOutputStatus: () => Promise<HoustonApiResponse>;
  startMidiClockOutput: (bpm: number) => Promise<HoustonApiResponse>;
  stopMidiClockOutput: () => Promise<HoustonApiResponse>;
  getInputBuffers: () => Promise<HoustonApiResponse>;
  setInputBuffers: (disabled: boolean) => Promise<HoustonApiResponse>;
  sendFirmwareCommands: (commands: string[], group?: string, unsafeRouteMutation?: boolean) => Promise<HoustonApiResponse>;
  applyFirmwareRoute: (route: FirmwareRouteState, group?: string) => Promise<HoustonApiResponse>;
  setVirtualSplits: (inputs: VirtualSplits) => Promise<HoustonApiResponse>;
  activatePresetScene: (
    route: FirmwareRouteState,
    virtualStacks: { primary: unknown[]; secondary: unknown[] },
    group?: string,
    virtualStackPool?: { primary: unknown[][]; secondary: unknown[][] },
    mixerLevels?: { stripId: string; level: number }[],
    expressionAssignments?: { mixer?: Record<string, 1 | 2> },
    presetSettings?: PresetFirmwareSettings,
    bypassAmpStacks?: JamStageBypass,
  ) => Promise<HoustonApiResponse>;
  setRuntimeExpressionAssignments: (
    virtualStacks?: { primary: unknown[]; secondary: unknown[] },
    mixerAssignments?: Record<string, 1 | 2>,
  ) => Promise<HoustonApiResponse>;
  getRuntimeModifierStatus: () => Promise<HoustonApiResponse>;
  prepareSongScenes: (
    songId: string,
    revision: string | number,
    presetPaths: Array<string | null>,
    deletedSlots?: number[],
    adjacentScenes?: PreparedAdjacentSongScene[],
  ) => Promise<HoustonApiResponse>;
  getPreparedSongScenesStatus: (
    songId?: string,
    revision?: string | number,
  ) => Promise<HoustonApiResponse>;
  activatePreparedSongScene: (
    songId: string,
    revision: string | number,
    slot: number,
    group?: string,
    masterRouting?: JamMasterRoutingModes,
  ) => Promise<HoustonApiResponse>;
  clearPreparedSongScenes: (
    songId?: string,
    revision?: string | number,
  ) => Promise<HoustonApiResponse>;
  deactivatePresetScene: (group?: string) => Promise<HoustonApiResponse>;
  getAudioHealth: () => Promise<HoustonApiResponse>;
  retryAudio: () => Promise<HoustonApiResponse>;
  saveSupportFile: (includeLibrary: boolean, send: boolean, copyId?: string) => Promise<HoustonApiResponse>;
  getAudioSessionStatus: () => Promise<HoustonApiResponse>;
  getFirmwareRouteStatus: () => Promise<HoustonApiResponse>;
  getFirmwareRouteCapabilities: () => Promise<HoustonApiResponse>;
  restoreFirmwareRoute: () => Promise<HoustonApiResponse>;
  setControlOutputs: (ctrl1Closed: boolean, ctrl2Closed: boolean, group?: string) => Promise<HoustonApiResponse>;
  getControlOutputs: (group?: string) => Promise<HoustonApiResponse>;
  listMidiLibrary: () => Promise<HoustonApiResponse>;
  getMidiLibraryDevice: (id: string) => Promise<HoustonApiResponse>;
  saveMidiLibraryDevice: (device: MidiLibraryDevice) => Promise<HoustonApiResponse>;
  favouriteMidiLibraryDevice: (id: string, favourite: boolean) => Promise<HoustonApiResponse>;
  sendPresetMidi: (preset: Record<string, unknown>, group?: string) => Promise<HoustonApiResponse>;
  previewMixerStripLevel: (
    stripId: string,
    level: number,
    interactionId: string,
    sequence: number,
  ) => void;
  setMixerStripLevel: (
    stripId: string,
    level: number,
    interactionId?: string,
    sequence?: number,
  ) => Promise<HoustonApiResponse>;
  setMixerStripMute: (stripId: string, muted: boolean, level?: number) => Promise<HoustonApiResponse>;
  setMixerStripSolo: (stripId: string, enabled: boolean, level?: number) => Promise<HoustonApiResponse>;
  setMixerGlobalMute: (muted: boolean) => Promise<HoustonApiResponse>;
  setMixerBusBPhaseInvert: (enabled: boolean) => Promise<HoustonApiResponse>;
  applyMixerZero: () => Promise<HoustonApiResponse>;
  getMixerRuntimeStatus: () => Promise<HoustonApiResponse>;
  loadMixer: (path?: string) => Promise<HoustonApiResponse>;
  saveMixer: (payload: Record<string, unknown>, path?: string, options?: SaveCallOptions) => Promise<HoustonApiResponse>;
  ensureLV2HostService: () => Promise<HoustonApiResponse>;
  configureRecorder8Routing: (source: string) => Promise<HoustonApiResponse>;
  listPresets: () => Promise<HoustonApiResponse>;
  createPreset: (name: string) => Promise<HoustonApiResponse>;
  createPresetAt: (name: string, directory: string) => Promise<HoustonApiResponse>;
  deletePreset: (path: string) => Promise<HoustonApiResponse>;
  listEffectSettings: () => Promise<HoustonApiResponse>;
  listEffectSettingsFor: (context: Record<string, unknown>) => Promise<HoustonApiResponse>;
  saveEffectSetting: (payload: Record<string, unknown>, overwrite?: boolean) => Promise<HoustonApiResponse>;
  loadEffectSetting: (path: string) => Promise<HoustonApiResponse>;
  loadDefaultEffectSetting: (context: Record<string, unknown>) => Promise<HoustonApiResponse>;
  deleteEffectSetting: (path: string) => Promise<HoustonApiResponse>;
  listMidiUtilities: () => Promise<HoustonApiResponse>;
  saveMidiUtility: (utility: Record<string, unknown>, options?: SaveCallOptions) => Promise<HoustonApiResponse>;
  deleteMidiUtility: (id: string) => Promise<HoustonApiResponse>;
  saveSongLibrary: (songs: unknown[], options?: SaveCallOptions) => Promise<HoustonApiResponse>;
  loadSongLibrary: () => Promise<HoustonApiResponse>;
  saveMyPedalboardState: (state: Record<string, unknown>, options?: SaveCallOptions) => Promise<HoustonApiResponse>;
  loadMyPedalboardState: () => Promise<HoustonApiResponse>;
  saveBoardLibrary: (boards: unknown[], options?: SaveCallOptions) => Promise<HoustonApiResponse>;
  loadBoardLibrary: () => Promise<HoustonApiResponse>;
  saveSetlistLibrary: (setlists: unknown[], options?: SaveCallOptions) => Promise<HoustonApiResponse>;
  loadSetlistLibrary: () => Promise<HoustonApiResponse>;
  createDataArchive: (name: string) => Promise<HoustonApiResponse>;
  listDataArchives: () => Promise<HoustonApiResponse>;
  restoreDataArchive: (path: string) => Promise<HoustonApiResponse>;
  saveJamState: (jam: Record<string, unknown>, options?: SaveCallOptions) => Promise<HoustonApiResponse>;
  loadJamState: () => Promise<HoustonApiResponse>;
  shutdownApplication: () => Promise<HoustonApiResponse>;
  runSystemAction: (action: string, namMode?: NamMode, page?: 'system') => Promise<HoustonApiResponse>;
  getSystemActionStatus: () => Promise<HoustonApiResponse>;
  getVirtualPedalLibrary: () => Promise<HoustonApiResponse>;
  getAmpAssetCatalog: () => Promise<HoustonApiResponse & {
    namMode?: NamMode;
    namFiles?: AmpAssetFile[];
    ampNamFiles?: AmpAssetFile[];
    pedalNamFiles?: AmpAssetFile[];
    unassignedNamFiles?: AmpAssetFile[];
    irFiles?: AmpAssetFile[];
    directories?: Record<string, string>;
    culledNamPaths?: string[];
    pendingNamImports?: NamImportPack[];
  }>;
  getNamImports: () => Promise<HoustonApiResponse & {
    importedAssets?: AmpAssetFile[];
    pendingNamImports?: NamImportPack[];
  }>;
  commitNamImport: (
    importId: string,
    destination: 'amps' | 'pedals',
  ) => Promise<HoustonApiResponse & {
    importedAssets?: AmpAssetFile[];
    pendingNamImports?: NamImportPack[];
  }>;
  renameAmpAsset: (kind: 'nam' | 'ir', path: string, name: string) => Promise<HoustonApiResponse & {
    asset?: AmpAssetFile;
  }>;
  setToneCollection: (kind: 'nam' | 'ir', relativePaths: string[], collectionName: string | null) => Promise<HoustonApiResponse>;
  auditionVirtualStack: (stackId: string, session: string, action: 'start' | 'stop' | 'keepalive', virtualStack?: unknown[], bypassAmpStacks?: JamStageBypass) => Promise<HoustonApiResponse & { playing?: boolean }>;
  syncVirtualStack: (virtualStack: unknown[], bypassAmpStacks?: JamStageBypass) => Promise<HoustonApiResponse>;
  syncVirtualStackFor: (virtualStack: unknown[], stackId: string, bypassAmpStacks?: JamStageBypass) => Promise<HoustonApiResponse>;
  previewVirtualPedalParameter: (
    virtualLoop: 1 | 2,
    pedalId: string,
    parameter: string,
    value: number,
    interactionId: string,
    sequence: number,
  ) => void;
  setVirtualPedalParameter: (
    instanceId: string,
    paramName: string,
    value: number,
    interactionId?: string,
    sequence?: number,
  ) => Promise<HoustonApiResponse>;
  setVirtualPedalEnabled: (
    instanceId: string,
    enabled: boolean,
  ) => Promise<HoustonApiResponse>;
  setVirtualPedalEnabledFor: (
    instanceId: string,
    enabled: boolean,
    stackId: string,
  ) => Promise<HoustonApiResponse>;
  setVirtualPedalNamFileFor: (
    instanceId: string,
    path: string,
    stackId: string,
  ) => Promise<HoustonApiResponse>;
  setVirtualPedalParameterFor: (
    instanceId: string,
    paramName: string,
    value: number,
    stackId: string,
    interactionId?: string,
    sequence?: number,
  ) => Promise<HoustonApiResponse>;
  setVirtualAmpStageFor: (
    instanceId: string,
    stage: 'head' | 'nam' | 'ir',
    values: Record<string, unknown>,
    stackId: string,
  ) => Promise<HoustonApiResponse>;
  getVirtualAmpStageStatusFor: (
    instanceId: string,
    stackId: string,
  ) => Promise<HoustonApiResponse>;
  saveSessionSnapshot: (snapshot: Record<string, unknown>, options?: SaveCallOptions) => Promise<HoustonApiResponse>;
  loadSessionSnapshot: () => Promise<HoustonApiResponse>;
  saveAppTheme: (theme: Record<string, unknown>, options?: SaveCallOptions) => Promise<HoustonApiResponse>;
  loadAppTheme: () => Promise<HoustonApiResponse>;
  saveNavigationState: (state: Record<string, unknown>, options?: SaveCallOptions) => Promise<HoustonApiResponse>;
  loadNavigationState: () => Promise<HoustonApiResponse>;
  saveMidiInState: (state: Record<string, unknown>) => Promise<HoustonApiResponse>;
  loadMidiInState: () => Promise<HoustonApiResponse>;
  loadMidiMap: () => Promise<HoustonApiResponse>;
  listWifiNetworks: () => Promise<HoustonApiResponse>;
  getBrightness: () => Promise<HoustonApiResponse>;
  setBrightness: (brightnessPercent: number) => Promise<HoustonApiResponse>;
  setLedColors: (leds: Array<{ led: number; rgb: [number, number, number]; intensity?: number }>) => Promise<HoustonApiResponse>;
  getLedBrightness: () => Promise<HoustonApiResponse>;
  setLedBrightness: (brightness: number) => Promise<HoustonApiResponse>;
  setLedWhiteBalance: (whiteBalance: { red: number; green: number; blue: number }) => Promise<HoustonApiResponse>;
  runLedSaveAnimation: () => Promise<HoustonApiResponse>;
  subscribeFootswitchEvents: (handler: (event: FootswitchRuntimeEvent) => void) => () => void;
  expressionCalibration: (pedal: 1 | 2, action: 'begin' | 'read' | 'save' | 'reset' | 'cancel') => Promise<Partial<CalibrationReading>>;
  subscribeExpressionEvents: (handler: (event: ExpressionRuntimeEvent) => void, options?: { replayLatest?: boolean }) => () => void;
  subscribeControlStatus: (handler: (event: ControlStatusEvent) => void) => () => void;
  subscribeMidiEvents: (handler: (event: MidiRuntimeEvent) => void) => () => void;
  connectWifi: (ssid: string, password: string) => Promise<HoustonApiResponse>;
  getVersionInfo: () => Promise<HoustonApiResponse>;
}

export interface HoustonApiDiagnostics {
  apiUrl: string;
  hasHttpBackend: boolean;
}

interface RpcEnvelope<Result = Record<string, unknown>> {
  ok: boolean;
  id?: string | number;
  method?: string;
  params?: unknown;
  result?: Result;
  error?: string;
}

interface RpcPendingRequest<Result = Record<string, unknown>> {
  resolve: (result: Result) => void;
  reject: (error: Error) => void;
  timeoutId: ReturnType<typeof setTimeout>;
}

interface ObjectRpcResult {
  type?: string;
  path?: string;
  object?: Record<string, unknown>;
  objects?: Record<string, unknown>[];
  midiMap?: unknown;
  merged?: Record<string, unknown>;
  deleted?: boolean;
}

interface StateRpcResult {
  key?: string;
  path?: string;
  payload?: unknown;
  exists?: boolean;
  pedalboardState?: unknown;
  boards?: unknown;
  jam?: unknown;
  appTheme?: unknown;
  snapshot?: unknown;
  navigationState?: unknown;
  midiIn?: unknown;
}

declare global {
  interface Window {
    __houstonApiState?: {
      apiPromise: Promise<HoustonApi | null> | null;
    };
  }
}

const DEFAULT_WS_URL = 'ws://127.0.0.1:8766/ws';
const RPC_REQUEST_TIMEOUT_MS = 30000;
const RPC_CONNECT_TIMEOUT_MS = 3000;
const LOCAL_STORAGE_PREFIX = 'houston:0.9:';
const LV2_HOST_UNSUPPORTED_ERRORS = new Set([
  'LV2 host service is not available in the 0.9 model API yet.',
]);
const COLLECTION_SAVE_QUEUES: Record<'Song' | 'Setlist', Promise<void>> = {
  Song: Promise.resolve(),
  Setlist: Promise.resolve(),
};

export const LV2_HOST_API_RESTART_MESSAGE =
  'LV2 Host is not available in the 0.9 model API yet.';

function importMetaEnv(): Record<string, string | undefined> {
  return ((import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {});
}

let rpcSocket: WebSocket | null = null;
let rpcSocketConnectPromise: Promise<WebSocket> | null = null;
let rpcRequestCounter = 0;
const rpcPending = new Map<string, RpcPendingRequest>();
let rpcTelemetryRequestsSent = 0;
let rpcTelemetryNotificationsSent = 0;
let rpcTelemetryInFlightMax = 0;
let rpcTelemetryTimeouts = 0;
let rpcTelemetryErrors = 0;
const footswitchEventHandlers = new Set<(event: FootswitchRuntimeEvent) => void>();
let footswitchSubscriptionPromise: Promise<void> | null = null;
let footswitchSubscriptionActive = false;
const expressionEventHandlers = new Map<(event: ExpressionRuntimeEvent) => void, boolean>();
let calibrationGeneration = 0;
const expressionPositions = new Map<ExpressionRuntimeEvent['pedal'], ExpressionRuntimeEvent>();
let expressionSubscriptionPromise: Promise<void> | null = null;
let expressionUnsubscriptionPromise: Promise<void> | null = null;
let expressionSubscriptionActive = false;
const controlStatusEventHandlers = new Set<(event: ControlStatusEvent) => void>();
const midiEventHandlers = new Set<(event: MidiRuntimeEvent) => void>();
let midiSubscriptionPromise: Promise<void> | null = null;
let midiSubscriptionActive = false;

function websocketUrl(): string {
  const env = importMetaEnv();
  const configured = env.VITE_HOUSTON_WS_URL;
  if (typeof configured === 'string' && configured.trim()) {
    return configured.trim();
  }

  const configuredApiUrl = env.VITE_HOUSTON_API_URL;
  if (typeof configuredApiUrl === 'string' && configuredApiUrl.trim()) {
    try {
      const parsed = new URL(configuredApiUrl.trim());
      parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      parsed.pathname = '/ws';
      parsed.search = '';
      parsed.hash = '';
      return parsed.toString();
    } catch {
      return DEFAULT_WS_URL;
    }
  }

  return DEFAULT_WS_URL;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function okResponse(extra: Omit<HoustonApiResponse, 'ok'> = {}): HoustonApiResponse {
  return { ok: true, ...extra };
}

function failResponse(error: string, extra: Omit<HoustonApiResponse, 'ok' | 'error'> = {}): HoustonApiResponse {
  return { ok: false, error, ...extra };
}

function unsupported(feature: string, extra: Omit<HoustonApiResponse, 'ok' | 'error'> = {}): HoustonApiResponse {
  return failResponse(`${feature} is not available in the 0.9 model API yet.`, extra);
}

function localKey(name: string): string {
  return `${LOCAL_STORAGE_PREFIX}${name}`;
}

function readLocalRecord(name: string): Record<string, unknown> | null {
  try {
    const payload = window.localStorage.getItem(localKey(name));
    if (!payload) {
      return null;
    }
    const parsed = JSON.parse(payload);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeLocalRecord(name: string, value: Record<string, unknown>): void {
  try {
    window.localStorage.setItem(localKey(name), JSON.stringify(value));
  } catch {
    // Local persistence is best-effort. Core model saves still go through the backend.
  }
}

function readLocalArray(name: string): unknown[] {
  try {
    const payload = window.localStorage.getItem(localKey(name));
    if (!payload) {
      return [];
    }
    const parsed = JSON.parse(payload);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalArray(name: string, value: unknown[]): void {
  try {
    window.localStorage.setItem(localKey(name), JSON.stringify(value));
  } catch {
    // Local persistence is best-effort. Core model saves still go through the backend.
  }
}

function rejectPendingRequests(error: Error): void {
  rpcTelemetryErrors += rpcPending.size;
  for (const pending of rpcPending.values()) {
    clearTimeout(pending.timeoutId);
    pending.reject(error);
  }
  rpcPending.clear();
}

/**
 * Return and reset the bounded interval counters used by browser performance
 * telemetry. The live pending count is retained as the next interval's
 * high-water baseline so a long-running request is never reported as zero.
 */
export function takeHoustonRpcTelemetrySnapshot(): HoustonRpcTelemetrySnapshot {
  const inFlightCurrent = rpcPending.size;
  const snapshot: HoustonRpcTelemetrySnapshot = {
    requestsSent: rpcTelemetryRequestsSent,
    notificationsSent: rpcTelemetryNotificationsSent,
    inFlightCurrent,
    inFlightMax: Math.max(inFlightCurrent, rpcTelemetryInFlightMax),
    timeouts: rpcTelemetryTimeouts,
    errors: rpcTelemetryErrors,
  };
  rpcTelemetryRequestsSent = 0;
  rpcTelemetryNotificationsSent = 0;
  rpcTelemetryInFlightMax = inFlightCurrent;
  rpcTelemetryTimeouts = 0;
  rpcTelemetryErrors = 0;
  return snapshot;
}

function releaseRpcSocket(socket: WebSocket): void {
  if (rpcSocket === socket) {
    rpcSocket = null;
  }
  if (rpcSocketConnectPromise) {
    rpcSocketConnectPromise = null;
  }
}

function closeRpcSocket(reason = 'Houston API connection reset.'): void {
  footswitchSubscriptionActive = false;
  footswitchSubscriptionPromise = null;
  expressionSubscriptionActive = false;
  expressionSubscriptionPromise = null;
  expressionUnsubscriptionPromise = null;
  midiSubscriptionActive = false;
  midiSubscriptionPromise = null;
  if (rpcSocket) {
    try {
      rpcSocket.close(1000, 'reset');
    } catch {
      // Socket close is best-effort on reset.
    }
    rpcSocket = null;
  }
  rpcSocketConnectPromise = null;
  rejectPendingRequests(new Error(reason));
}

function normaliseFootswitchRuntimeEvent(value: unknown): FootswitchRuntimeEvent | null {
  if (!isRecord(value)) {
    return null;
  }
  const switchId = typeof value.switchId === 'number'
    ? value.switchId
    : typeof value.switch === 'number'
      ? value.switch
      : Number(value.switchId ?? value.switch);
  if (!Number.isFinite(switchId) || switchId < 1 || switchId > 5) {
    return null;
  }
  const pressed = typeof value.pressed === 'boolean'
    ? value.pressed
    : String(value.action ?? value.edge ?? '').toUpperCase() === 'PRESS';
  const action = typeof value.action === 'string'
    ? value.action
    : pressed
      ? 'PRESS'
      : 'RELEASE';
  return {
    sequence: typeof value.sequence === 'number' ? value.sequence : undefined,
    switchId,
    switch: switchId,
    name: typeof value.name === 'string' ? value.name : `FSW${switchId}`,
    action,
    pressed,
    edge: typeof value.edge === 'string' ? value.edge : action,
    source: typeof value.source === 'string' ? value.source : undefined,
    line: typeof value.line === 'string' ? value.line : `FSW${switchId} ${action}`,
    key: typeof value.key === 'string' ? value.key : undefined,
    timestamp: typeof value.timestamp === 'number' ? value.timestamp : undefined,
  };
}

function notifyFootswitchRuntimeEvent(params: unknown): void {
  const event = normaliseFootswitchRuntimeEvent(params);
  if (!event) {
    return;
  }
  for (const handler of Array.from(footswitchEventHandlers)) {
    try {
      handler(event);
    } catch {
      // Event subscribers should not be able to break the API socket.
    }
  }
}

export function publishLocalFootswitchRuntimeEvent(event: FootswitchRuntimeEvent | Record<string, unknown>): void {
  notifyFootswitchRuntimeEvent(event);
}

function normaliseExpressionRuntimeEvent(value: unknown): ExpressionRuntimeEvent | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawPedal = typeof value.pedal === 'number'
    ? value.pedal
    : typeof value.expressionId === 'string'
      ? Number(value.expressionId.replace(/\D+/g, ''))
      : typeof value.name === 'string'
        ? Number(value.name.replace(/\D+/g, ''))
        : Number(value.pedal);
  if (!Number.isInteger(rawPedal) || rawPedal < 1 || rawPedal > 2) {
    return null;
  }

  const rawValue = typeof value.rawValue === 'number' ? value.rawValue : Number(value.rawValue ?? value.value);
  const parsedValue = typeof value.value === 'number' ? value.value : Number(value.value);
  if (!Number.isFinite(parsedValue)) {
    return null;
  }
  const value127 = Math.max(0, Math.min(127, Math.round(parsedValue)));
  const rawValue127 = Number.isFinite(rawValue)
    ? Math.max(0, Math.min(127, Math.round(rawValue)))
    : value127;
  const pedal = rawPedal as 1 | 2;

  return {
    sequence: typeof value.sequence === 'number' ? value.sequence : undefined,
    pedal,
    expressionId: typeof value.expressionId === 'string' ? value.expressionId : `EXP${pedal}`,
    name: typeof value.name === 'string' ? value.name : `EXP${pedal}`,
    value: value127,
    rawValue: rawValue127,
    ...(value.calibrationChanged === true ? { calibrationChanged: true } : {}),
    line: typeof value.line === 'string' ? value.line : `EXP${pedal} ${value127}`,
    timestamp: typeof value.timestamp === 'number' ? value.timestamp : undefined,
  };
}

function notifyExpressionRuntimeEvent(params: unknown, snapshot = false): void {
  const event = normaliseExpressionRuntimeEvent(params);
  if (!event) {
    return;
  }
  const previous = expressionPositions.get(event.pedal);
  if (previous?.sequence !== undefined && event.sequence !== undefined) {
    if (previous.sequence > event.sequence || (snapshot && previous.sequence === event.sequence)) return;
  }
  expressionPositions.set(event.pedal, event);
  for (const [handler, replayLatest] of Array.from(expressionEventHandlers)) {
    if (snapshot && !replayLatest) continue;
    try {
      handler(event);
    } catch {
      // Event subscribers should not be able to break the API socket.
    }
  }
}

function notifyControlStatusEvent(params: unknown): void {
  if (!isRecord(params)) {
    return;
  }
  const event = params as ControlStatusEvent;
  for (const handler of Array.from(controlStatusEventHandlers)) {
    try {
      handler(event);
    } catch {
      // Event subscribers should not be able to break the API socket.
    }
  }
}

function normaliseMidiRuntimeEvent(value: unknown): MidiRuntimeEvent | null {
  if (!isRecord(value)) {
    return null;
  }

  const rawChannel = typeof value.channel === 'number'
    ? value.channel
    : isRecord(value.fields) && typeof value.fields.ch === 'number'
      ? value.fields.ch
      : Number(value.channel ?? (isRecord(value.fields) ? value.fields.ch : undefined));
  const channel = Number.isFinite(rawChannel) && rawChannel >= 1 && rawChannel <= 16
    ? Math.trunc(rawChannel)
    : undefined;

  const rawStatus = typeof value.status === 'number' ? value.status : Number(value.status);
  const bytes = Array.isArray(value.bytes)
    ? value.bytes
        .map((entry) => Number(entry))
        .filter((entry) => Number.isInteger(entry) && entry >= 0 && entry <= 0xFF)
    : [];

  return {
    sequence: typeof value.sequence === 'number' ? value.sequence : undefined,
    source: typeof value.source === 'string'
      ? value.source
      : isRecord(value.fields) && typeof value.fields.source === 'string'
        ? value.fields.source
        : undefined,
    kind: typeof value.kind === 'string' ? value.kind : '',
    channel,
    status: Number.isFinite(rawStatus) ? Math.trunc(rawStatus) : undefined,
    fields: isRecord(value.fields) ? value.fields : {},
    bytes,
    line: typeof value.line === 'string' ? value.line : undefined,
    timestamp: typeof value.timestamp === 'number' ? value.timestamp : undefined,
  };
}

function notifyMidiRuntimeEvent(params: unknown): void {
  const event = normaliseMidiRuntimeEvent(params);
  if (!event) {
    return;
  }
  for (const handler of Array.from(midiEventHandlers)) {
    try {
      handler(event);
    } catch {
      // Event subscribers should not be able to break the API socket.
    }
  }
}

function normaliseMidiMapStatus(value: unknown): MidiMapStatus {
  if (!isRecord(value)) {
    return {};
  }
  const entries = Array.isArray(value.entries)
    ? value.entries
        .filter(isRecord)
        .map((entry): MidiMapEntry => ({
          type: typeof entry.type === 'string' ? entry.type : undefined,
          messageType: typeof entry.messageType === 'string' ? entry.messageType : undefined,
          address: typeof entry.address === 'string' ? entry.address : undefined,
          program: typeof entry.program === 'number' ? entry.program : null,
          controller: typeof entry.controller === 'number' ? entry.controller : null,
          value: typeof entry.value === 'number' ? entry.value : null,
          label: typeof entry.label === 'string' ? entry.label : undefined,
          action: typeof entry.action === 'string' ? entry.action : undefined,
          targetType: typeof entry.targetType === 'string' ? entry.targetType : undefined,
          targetName: typeof entry.targetName === 'string' ? entry.targetName : undefined,
          targetPath: typeof entry.targetPath === 'string' ? entry.targetPath : undefined,
          targetId: typeof entry.targetId === 'string' ? entry.targetId : undefined,
          targetIndex: typeof entry.targetIndex === 'number' ? entry.targetIndex : null,
        }))
    : undefined;

  return {
    path: typeof value.path === 'string' ? value.path : undefined,
    updated: typeof value.updated === 'boolean' ? value.updated : undefined,
    entryCount: typeof value.entryCount === 'number' ? value.entryCount : undefined,
    entries,
  };
}

function ensureFootswitchSubscription(): void {
  if (footswitchSubscriptionActive || footswitchSubscriptionPromise || footswitchEventHandlers.size === 0) {
    return;
  }
  footswitchSubscriptionPromise = rpc<Record<string, unknown>>('runtime.footswitchEvents.subscribe')
    .then(() => {
      footswitchSubscriptionActive = true;
    })
    .catch((error) => {
      console.warn('Footswitch event subscription failed', error);
    })
    .finally(() => {
      footswitchSubscriptionPromise = null;
    });
}

function ensureExpressionSubscription(): void {
  if (
    expressionSubscriptionActive
    || expressionSubscriptionPromise
    || expressionUnsubscriptionPromise
    || expressionEventHandlers.size === 0
  ) {
    return;
  }
  expressionPositions.clear();
  expressionSubscriptionPromise = rpc<Record<string, unknown>>('runtime.expressionEvents.subscribe')
    .then(result => {
      expressionSubscriptionActive = true;
      if (Array.isArray(result.positions)) {
        for (const position of result.positions) notifyExpressionRuntimeEvent(position, true);
      }
      if (expressionEventHandlers.size === 0) {
        releaseExpressionSubscription();
      }
    })
    .catch((error) => {
      console.warn('Expression event subscription failed', error);
    })
    .finally(() => {
      expressionSubscriptionPromise = null;
    });
}

function releaseExpressionSubscription(): void {
  if (expressionEventHandlers.size > 0 || expressionUnsubscriptionPromise) {
    return;
  }
  const pendingSubscription = expressionSubscriptionPromise ?? Promise.resolve();
  expressionUnsubscriptionPromise = pendingSubscription
    .catch(() => undefined)
    .then(async () => {
      if (expressionEventHandlers.size > 0 || !expressionSubscriptionActive) {
        return;
      }
      await rpc<Record<string, unknown>>('runtime.expressionEvents.unsubscribe');
      expressionSubscriptionActive = false;
    })
    .catch((error) => {
      expressionSubscriptionActive = false;
      console.warn('Expression event unsubscription failed', error);
    })
    .finally(() => {
      expressionUnsubscriptionPromise = null;
      if (expressionEventHandlers.size > 0) {
        ensureExpressionSubscription();
      }
    });
}

function ensureMidiSubscription(): void {
  if (midiSubscriptionActive || midiSubscriptionPromise || midiEventHandlers.size === 0) {
    return;
  }
  midiSubscriptionPromise = rpc<Record<string, unknown>>('runtime.midiEvents.subscribe')
    .then(() => {
      midiSubscriptionActive = true;
    })
    .catch((error) => {
      console.warn('MIDI event subscription failed', error);
    })
    .finally(() => {
      midiSubscriptionPromise = null;
    });
}

async function openRpcSocket(): Promise<WebSocket> {
  if (rpcSocket && rpcSocket.readyState === WebSocket.OPEN) {
    return rpcSocket;
  }
  if (rpcSocketConnectPromise) {
    return rpcSocketConnectPromise;
  }

  const targetUrl = websocketUrl();
  rpcSocketConnectPromise = new Promise<WebSocket>((resolve, reject) => {
    const socket = new WebSocket(targetUrl);
    let settled = false;

    const handshakeTimeout = window.setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      try {
        socket.close();
      } catch {
        // Ignore close errors during connection timeout.
      }
      rpcSocketConnectPromise = null;
      reject(new Error(`Houston API WebSocket handshake timed out for ${targetUrl}.`));
    }, RPC_CONNECT_TIMEOUT_MS);

    socket.onopen = () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(handshakeTimeout);
      rpcSocket = socket;
      console.info('[startup]', new Date().toISOString(), 'backend WebSocket connected', performance.now());
      resolve(socket);
    };

    socket.onmessage = (event) => {
      let payload: RpcEnvelope;
      try {
        payload = JSON.parse(String(event.data)) as RpcEnvelope;
      } catch {
        return;
      }

      const requestId = payload.id;
      const key = requestId === undefined || requestId === null ? '' : String(requestId);
      if (!key) {
        if (payload.method === 'system.home.event') {
          window.dispatchEvent(new Event('houston:home-button'));
        }
        if (payload.method === 'runtime.footswitchEvents.event') {
          notifyFootswitchRuntimeEvent(payload.params);
        }
        if (payload.method === 'runtime.expressionEvents.event') {
          notifyExpressionRuntimeEvent(payload.params);
        }
        if (payload.method === 'runtime.control.status') {
          notifyControlStatusEvent(payload.params);
        }
        if (payload.method === 'runtime.midiEvents.event') {
          notifyMidiRuntimeEvent(payload.params);
        }
        return;
      }

      const pending = rpcPending.get(key);
      if (!pending) {
        return;
      }
      rpcPending.delete(key);
      clearTimeout(pending.timeoutId);

      if (!payload.ok) {
        rpcTelemetryErrors += 1;
        pending.reject(new Error(payload.error ?? 'Houston API request failed.'));
        return;
      }

      if (!isRecord(payload.result)) {
        pending.resolve({} as Record<string, unknown>);
        return;
      }
      pending.resolve(payload.result);
    };

    socket.onerror = () => {
      if (!settled) {
        settled = true;
        clearTimeout(handshakeTimeout);
        rpcSocketConnectPromise = null;
        reject(new Error(`Houston API WebSocket failed to connect: ${targetUrl}`));
      }
    };

    socket.onclose = () => {
      footswitchSubscriptionActive = false;
      footswitchSubscriptionPromise = null;
      expressionSubscriptionActive = false;
      expressionSubscriptionPromise = null;
      expressionUnsubscriptionPromise = null;
      midiSubscriptionActive = false;
      midiSubscriptionPromise = null;
      if (!settled) {
        settled = true;
        clearTimeout(handshakeTimeout);
        releaseRpcSocket(socket);
        reject(new Error(`Houston API WebSocket closed during connect: ${targetUrl}`));
        return;
      }
      releaseRpcSocket(socket);
      rejectPendingRequests(new Error('Houston API WebSocket connection closed.'));
      if (footswitchEventHandlers.size > 0) {
        window.setTimeout(() => ensureFootswitchSubscription(), 250);
      }
      if (expressionEventHandlers.size > 0) {
        window.setTimeout(() => ensureExpressionSubscription(), 250);
      }
      if (midiEventHandlers.size > 0) {
        window.setTimeout(() => ensureMidiSubscription(), 250);
      }
    };
  });

  return rpcSocketConnectPromise;
}

async function rpc<Result = Record<string, unknown>>(
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs = RPC_REQUEST_TIMEOUT_MS,
): Promise<Result> {
  let socket: WebSocket;
  try {
    // A connected runtime already has everything needed to enqueue a
    // request. Yielding here lets a discrete footswitch event flush React
    // rendering before the scene command reaches the backend.
    socket = rpcSocket && rpcSocket.readyState === WebSocket.OPEN
      ? rpcSocket
      : await openRpcSocket();
  } catch (error) {
    rpcTelemetryErrors += 1;
    throw error;
  }
  const id = `${Date.now()}-${++rpcRequestCounter}`;
  const request = JSON.stringify({ id, method, params });

  return new Promise<Result>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      rpcPending.delete(id);
      rpcTelemetryTimeouts += 1;
      reject(new Error(`Houston API request timed out for method '${method}'.`));
    }, timeoutMs);

    rpcPending.set(id, {
      resolve: (result) => resolve(result as Result),
      reject,
      timeoutId,
    });
    rpcTelemetryInFlightMax = Math.max(rpcTelemetryInFlightMax, rpcPending.size);

    try {
      socket.send(request);
      rpcTelemetryRequestsSent += 1;
    } catch (error) {
      clearTimeout(timeoutId);
      rpcPending.delete(id);
      rpcTelemetryErrors += 1;
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/**
 * Send a best-effort JSON-RPC notification without allocating a request id,
 * response promise, or pending-map entry. If the socket is unavailable the
 * notification is dropped and one shared reconnect is started; stale preview
 * values are never replayed as a burst after reconnection.
 */
function notify(
  method: string,
  params: Record<string, unknown> = {},
): void {
  const socket = rpcSocket;
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    if (!rpcSocketConnectPromise) {
      void openRpcSocket().catch(() => {
        rpcTelemetryErrors += 1;
      });
    }
    return;
  }
  try {
    socket.send(JSON.stringify({ method, params }));
    rpcTelemetryNotificationsSent += 1;
  } catch {
    rpcTelemetryErrors += 1;
  }
}

async function apiCall(
  work: () => Promise<Omit<HoustonApiResponse, 'ok'> | HoustonApiResponse>,
): Promise<HoustonApiResponse> {
  try {
    const response = await work();
    return 'ok' in response ? response : okResponse(response);
  } catch (error) {
    return failResponse(error instanceof Error ? error.message : String(error));
  }
}

function triggerLedSaveAnimation(progressIntent: SaveProgressIntent): void {
  if (progressIntent !== 'manual') {
    return;
  }
  if (!loadLedConfig().animationsEnabled) {
    return;
  }

  void rpc<Record<string, unknown>>('runtime.led.operation.run', {
    operation: 'save',
    group: 'save',
  }).catch(() => undefined);
}

async function saveApiCall(
  work: () => Promise<Omit<HoustonApiResponse, 'ok'> | HoustonApiResponse>,
  options: {
    savingDetail: string;
    savedDetail: string;
    progressIntent?: SaveProgressIntent;
  },
): Promise<HoustonApiResponse> {
  const progressIntent = options.progressIntent ?? 'manual';
  // Background persistence keeps navigation, layout and preference state
  // durable without interrupting the user. Only an explicit Save action owns
  // the global Saving/Saved progress surface.
  const shouldShowProgress = progressIntent === 'manual';
  const token = shouldShowProgress
    ? showAppProgress({
      label: 'Saving',
      detail: options.savingDetail,
      progress: 18,
      tone: 'working',
      mode: 'save',
      minVisibleMs: 350,
    })
    : null;
  triggerLedSaveAnimation(progressIntent);
  const response = await apiCall(work);
  if (token === null) {
    return response;
  }
  if (response.ok) {
    completeAppProgress(token, {
      label: 'Saved',
      detail: options.savedDetail,
    });
  } else {
    failAppProgress(token, {
      label: 'Save Failed',
      detail: response.error ?? 'Houston could not save that change.',
    });
  }
  return response;
}

function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function withoutJsonSuffix(value: string): string {
  return value.replace(/\.json$/i, '');
}

function slugifyName(value: unknown, fallback = 'object'): string {
  const text = String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return text || fallback;
}

function effectSettingContextMatches(
  source: Record<string, unknown>,
  target: Record<string, unknown>,
): boolean {
  const context = isRecord(source.context) ? source.context : {};
  const kind = String(context.kind || '').trim().toLowerCase();
  const targetKind = String(target.kind || '').trim().toLowerCase();
  if (kind !== targetKind) return false;
  if (kind === 'amp') return true;
  const category = String(context.category || '').trim().toLowerCase();
  const targetCategory = String(target.category || '').trim().toLowerCase();
  if (category !== targetCategory) return false;
  const effectId = String(context.effectId || '').trim().toLowerCase();
  const targetEffectId = String(target.effectId || '').trim().toLowerCase();
  if (effectId && targetEffectId) return effectId === targetEffectId;
  return String(context.effectName || '').trim().toLowerCase()
    === String(target.effectName || '').trim().toLowerCase();
}

function decorateEffectSetting(source: unknown): Record<string, unknown> {
  const decorated = decoratedObject(source);
  const path = typeof decorated.path === 'string' ? decorated.path.replace(/\\/g, '/') : '';
  const marker = '/effects/';
  const markerIndex = path.toLowerCase().lastIndexOf(marker);
  return {
    ...decorated,
    relativePath: markerIndex >= 0 ? path.slice(markerIndex + marker.length) : decorated.relativePath,
  };
}

function effectSettingStoragePath(payload: Record<string, unknown>): string {
  if (typeof payload.path === 'string' && payload.path.trim()) return payload.path;
  const context = isRecord(payload.context) ? payload.context : {};
  const category = slugifyName(context.category, 'eq');
  const effectFolder = slugifyName(context.effectFolder || context.effectName || context.effectId, 'effect');
  return `${category}/${effectFolder}/${slugifyName(payload.name, 'default')}.json`;
}

function decoratedObject(source: unknown): Record<string, unknown> {
  const base = isRecord(source) ? { ...source } : {};
  const metadata = isRecord(base.metadata) ? { ...base.metadata } : {};
  const path = typeof base.path === 'string' ? base.path : '';
  const relativePath =
    typeof base.relativePath === 'string'
      ? base.relativePath
      : typeof base.relative_path === 'string'
        ? base.relative_path
        : typeof metadata.relative_path === 'string'
          ? metadata.relative_path
          : path
            ? basename(path)
            : '';
  const id =
    typeof base.id === 'string' && base.id.trim()
      ? base.id
      : typeof metadata.id === 'string' && metadata.id.trim()
        ? metadata.id
        : relativePath
          ? withoutJsonSuffix(basename(relativePath))
          : slugifyName(base.name);

  if (typeof base.tag === 'string' && base.tag.trim() && typeof metadata.tag !== 'string') {
    metadata.tag = base.tag;
  }
  if (typeof base.color === 'string' && base.color.trim() && typeof metadata.color !== 'string') {
    metadata.color = base.color;
  }

  return {
    ...base,
    id,
    relativePath,
    metadata,
  };
}

function objectFromResult(result: ObjectRpcResult): Record<string, unknown> {
  return decoratedObject(result.object ?? {});
}

function presetFromMergeResult(result: ObjectRpcResult): Record<string, unknown> {
  const base = objectFromResult(result);
  const merged = isRecord(result.merged) ? result.merged : null;
  if (!merged) {
    return base;
  }

  const preset: Record<string, unknown> = {
    ...base,
  };
  const passthroughKeys = [
    'description',
    'tag',
    'tags',
    'tempo',
    'volume',
    'color',
    'schema_version',
    'snapshot_info',
    'metadata',
    'midi',
    'firm_data',
    'route_state',
    'route_packet',
    'route_command_defaults',
    'firmware_path',
    'iov_path',
    'loops_path',
    'mixer_path',
    'mixerSettings',
    'mixerChannels',
    'real_config_path',
    'virtual_config_paths',
    'footswitch_paths',
    'bus_state',
    'route_iov',
    'route_slots',
    'route_misc',
    'extra',
  ];

  passthroughKeys.forEach((key) => {
    if (merged[key] !== undefined) {
      preset[key] = merged[key];
    }
  });

  preset.virtual_stack = Array.isArray(merged.virtual_stack) ? merged.virtual_stack : [];

  const mergedVirtualConfigs = isRecord(merged.virtual_configs) ? merged.virtual_configs : null;
  if (mergedVirtualConfigs) {
    const virtualStacks = Object.entries(mergedVirtualConfigs).reduce<Record<string, unknown[]>>((acc, [key, value]) => {
      if (isRecord(value) && Array.isArray(value.virtual_stack)) {
        acc[key] = value.virtual_stack;
      }
      return acc;
    }, {});
    if (Object.keys(virtualStacks).length > 0) {
      preset.virtual_stacks = virtualStacks;
    }
  }
  const fixedConfig =
    mergedVirtualConfigs && isRecord(mergedVirtualConfigs.fixed)
      ? mergedVirtualConfigs.fixed
      : null;
  preset.virtual_stack_fixed = fixedConfig && Array.isArray(fixedConfig.virtual_stack)
    ? fixedConfig.virtual_stack
    : [];

  preset.mixer = isRecord(merged.mixer) ? merged.mixer : {};

  const mergedRealConfig = isRecord(merged.real_config) ? merged.real_config : null;
  const mergedBusA = Array.isArray(merged.bus_a)
    ? merged.bus_a
    : mergedRealConfig && Array.isArray(mergedRealConfig.bus_a)
      ? mergedRealConfig.bus_a
      : [];
  const mergedBusB = Array.isArray(merged.bus_b)
    ? merged.bus_b
    : mergedRealConfig && Array.isArray(mergedRealConfig.bus_b)
      ? mergedRealConfig.bus_b
      : [];
  preset.bus_a = mergedBusA;
  preset.bus_b = mergedBusB;

  return decoratedObject(preset);
}

function pathFromObject(object: Record<string, unknown>, fallback = ''): string {
  return typeof object.path === 'string' && object.path.trim() ? object.path : fallback;
}

async function defaultPaths(): Promise<Record<string, string>> {
  const result = await rpc<{ paths?: Record<string, string> }>('paths.defaults');
  return isRecord(result.paths) ? result.paths as Record<string, string> : {};
}

function recordOrFallback(value: unknown, fallback: Record<string, unknown> = {}): Record<string, unknown> {
  return isRecord(value) ? value : fallback;
}

function arrayOrFallback(value: unknown, fallback: unknown[] = []): unknown[] {
  return Array.isArray(value) ? value : fallback;
}

async function saveState(key: string, payload: unknown): Promise<StateRpcResult> {
  return rpc<StateRpcResult>('state.save', { key, payload });
}

async function loadState(key: string): Promise<StateRpcResult> {
  return rpc<StateRpcResult>('state.load', { key });
}

async function saveCollection(type: 'Song' | 'Setlist', entries: unknown[]): Promise<Record<string, unknown>[]> {
  const result = await rpc<ObjectRpcResult>('object.collection.sync', { type, entries });
  return Array.isArray(result.objects) ? result.objects.map(decoratedObject) : [];
}

async function saveSongCollection(entries: unknown[]): Promise<{
  songs: Record<string, unknown>[];
  midiMap?: MidiMapStatus;
}> {
  const result = await rpc<ObjectRpcResult>('object.collection.sync', { type: 'Song', entries });
  return {
    songs: Array.isArray(result.objects) ? result.objects.map(decoratedObject) : [],
    midiMap: result.midiMap === undefined ? undefined : normaliseMidiMapStatus(result.midiMap),
  };
}

function saveCollectionSerial(type: 'Song' | 'Setlist', entries: unknown[]): Promise<Record<string, unknown>[]> {
  const next = COLLECTION_SAVE_QUEUES[type]
    .catch(() => undefined)
    .then(() => saveCollection(type, entries));
  COLLECTION_SAVE_QUEUES[type] = next.then(() => undefined, () => undefined);
  return next;
}

export function resetHoustonApiConnection(): void {
  const singletonState = getApiSingletonState();
  singletonState.apiPromise = null;
  closeRpcSocket();
}

export function isLV2HostApiUnsupportedError(error?: string): boolean {
  return typeof error === 'string' && LV2_HOST_UNSUPPORTED_ERRORS.has(error);
}

function getApiSingletonState() {
  if (!window.__houstonApiState) {
    window.__houstonApiState = {
      apiPromise: null,
    };
  }

  return window.__houstonApiState;
}

export function getHoustonApiDiagnostics(): HoustonApiDiagnostics {
  return {
    apiUrl: websocketUrl(),
    hasHttpBackend: false,
  };
}

function createHoustonApiClient(): HoustonApi {
  return {
    capture: {
      status: () => rpc('capture.status'),
      retry: id => rpc('capture.retry', { id }),
      remove: id => rpc('capture.remove', { id }),
      train: (id, name, pack) => rpc('capture.train', { id, name, ...pack }),
      start: (name, loops, pack) => rpc('capture.start', { name, loops, ...pack }),
      cancel: id => rpc('capture.cancel', { id }),
      preview: (loops, input, levels) => rpc('capture.preview', { loops, input, ...levels }),
      compare: (id, compare, input, levels) => rpc('capture.preview', { id, compare, input, ...levels }),
      previewTick: (id, levels) => rpc('capture.previewTick', { id, ...levels }),
      endPreview: id => rpc('capture.endPreview', { id }),
      seen: ids => rpc('capture.seen', { ids }),
      download: async id => {
        const result = await rpc<{ asset: AmpAssetFile; newlyInstalled: boolean }>('capture.download', { id }, 120_000);
        if (result.newlyInstalled) window.dispatchEvent(new Event('houston:amp-assets-changed'));
        return result;
      },
    },
    tone3000: {
      auth: (action, clientId) => rpc(`tone3000.auth.${action}`, clientId ? { clientId } : {}),
      search: params => rpc('tone3000.search', params),
      models: params => rpc('tone3000.models', params),
      download: async (toneId, modelId) => {
        const result = await rpc<{ asset: AmpAssetFile; newlyInstalled: boolean }>('tone3000.download', { toneId, modelId }, 120_000);
        if (result.newlyInstalled) window.dispatchEvent(new Event('houston:amp-assets-changed'));
        return result;
      },
    },
    bankEditor: (bankPath, path) => apiCall(() => rpc<{ bankEditor: BankEditorInfo }>('bank.editor', { bankPath, path })),
    listBanks: () => apiCall(() => rpc<{ banks: BankSummary[] }>('bank.list')),
    saveSnapshot: (payload, { bank, ...options }) => apiCall(() =>
      rpc<{ path: string; bankPath: string; preset: Record<string, unknown> }>('bank.saveSnapshot', {
        ...options, payload, bankName: bank?.name, bankTag: bank?.tag, bankColor: bank?.color,
      })),
    duplicateSnapshot: (bankPath, path) => apiCall(() =>
      rpc<{ path: string; bankPath: string; preset: Record<string, unknown> }>('bank.duplicateSnapshot', { bankPath, path })),
    previewBankDraft: (draft, target, appendName) => apiCall(() =>
      rpc<{ path: string; preset: Record<string, unknown>; bankEditor: BankEditorInfo }>('bank.previewDraft', { ...draft, target, appendName })),
    saveSnapshotMixer: (bankPath, path, mixer) => apiCall(() =>
      rpc<{ path: string }>('bank.saveMixer', { bankPath, path, mixer })),
    saveBankDraft: draft => apiCall(() =>
      rpc<{ path: string; bankPath: string; preset: Record<string, unknown> }>('bank.saveDraft', draft)),
    updateBankMetadata: (bankPath, metadata, path) => apiCall(() =>
      rpc<{ bankEditor: BankEditorInfo }>('bank.updateMetadata', { bankPath, path, ...metadata })),
    savePreset: async (payload, path, options = {}) =>
      saveApiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.save', {
          type: 'Preset',
          path,
          payload: {
            ...payload,
            type: 'Preset',
          },
        });
        const preset = objectFromResult(result);
        return { path: pathFromObject(preset, result.path ?? path), preset };
      }, {
        savingDetail: 'Saving preset changes...',
        savedDetail: 'Preset saved.',
        progressIntent: options.progressIntent,
      }),

    loadPreparedPreset: async (reference) =>
      apiCall(async () => {
        const result = await rpc<{ preset?: Record<string, unknown>; exists: boolean }>('runtime.songScenes.preset', { ...reference });
        return { exists: result.exists, preset: result.preset
          ? presetFromMergeResult({ object: result.preset, merged: result.preset }) : undefined };
      }),

    loadPreset: async (path) =>
      apiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.merge', {
          type: 'Preset',
          path,
          include_missing: true,
          max_depth: 20,
        });
        const preset = presetFromMergeResult(result);
        return { path: pathFromObject(preset, result.path ?? path), preset, exists: true };
      }),

    getDefaultPresetPath: async () => {
      try {
        const paths = await defaultPaths();
        return typeof paths.preset === 'string' ? paths.preset : null;
      } catch {
        return null;
      }
    },

    getDefaultSongLibraryPath: async () => {
      try {
        const paths = await defaultPaths();
        return typeof paths.songLibrary === 'string' ? paths.songLibrary : null;
      } catch {
        return null;
      }
    },

    getDefaultSetlistLibraryPath: async () => {
      try {
        const paths = await defaultPaths();
        return typeof paths.setlistLibrary === 'string' ? paths.setlistLibrary : null;
      } catch {
        return null;
      }
    },

    getDefaultJamStatePath: async () => {
      try {
        const paths = await defaultPaths();
        return typeof paths.jamState === 'string' ? paths.jamState : null;
      } catch {
        return null;
      }
    },

    reportTestEvent: async (eventName, payload = {}) => okResponse({ action: eventName, message: 'Event noted by the browser runtime.', snapshot: payload }),
    reportBrowserPerformanceSample: (sample) => {
      notify('runtime.performance.browser.sample', sample as unknown as Record<string, unknown>);
    },
    getControlStatus: async () => apiCall(async () => ({
      controlStatus: await rpc<Record<string, unknown>>('runtime.control.status'),
    })),
    getHarmoniserStatus: async (stackId, pluginId) => apiCall(async () =>
      rpc<{ harmoniserStatus: HarmoniserStatus }>('runtime.harmoniser.status', { stackId, pluginId })),
    getPerformanceStatus: async () => apiCall(async () => ({
      performance: await rpc<Record<string, unknown>>('runtime.performance.status'),
    })),
    requestLoadingScreenDismiss: async (payload = {}) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('loading.dismiss', payload);
        return {
          action: typeof result.action === 'string' ? result.action : 'loading.dismiss',
          snapshot: isRecord(result.snapshot) ? result.snapshot : payload,
        };
      }),

    samplePads: (action, params = {}) => apiCall(async () => {
      const result = await rpc<{ samplePads: SamplePadsState }>('plugins.samplePads', { action, ...params });
      return { samplePads: result.samplePads };
    }),
    ensureRecorder8Service: async (options = {}) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('plugins.recorder8.ensure', options);
        return { recorder8: isRecord(result.recorder8) ? result.recorder8 : undefined };
      }),
    getRecorder8State: async (options = {}) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('plugins.recorder8.state', options);
        return { recorder8: isRecord(result.recorder8) ? result.recorder8 : undefined };
      }),
    runRecorder8Action: async (action, params = {}) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('plugins.recorder8.action', { action, params },
          action === 'recordings.export' ? 240_000 : RPC_REQUEST_TIMEOUT_MS);
        return { recorder8: isRecord(result.recorder8) ? result.recorder8 : undefined };
      }),
    releaseRecorder8Routing: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('plugins.recorder8.routing.release');
        return { recorder8: isRecord(result.recorder8) ? result.recorder8 : undefined };
      }),
    ensureTunerService: async (bypassEnabled) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('plugins.tuner.ensure',
          bypassEnabled === undefined ? undefined : { bypassEnabled });
        return { tuner: isRecord(result.tuner) ? result.tuner : undefined };
      }),
    stopTunerService: async (keepAlive = false) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('plugins.tuner.stop', { keepAlive });
        return { tuner: isRecord(result.tuner) ? result.tuner : undefined };
      }),
    guitarixSpectrum: async (targetLoop) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('plugins.spectrum.guitarix', { stackId: targetLoop });
        return { spectrum: isRecord(result.spectrum) ? result.spectrum : undefined };
      }),
    ensureSpectrumService: async (targetLoop) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>(
          'plugins.spectrum.ensure',
          targetLoop ? { stackId: targetLoop } : undefined,
        );
        return { spectrum: isRecord(result.spectrum) ? result.spectrum : undefined };
      }),
    stopSpectrumService: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('plugins.spectrum.stop');
        return { spectrum: isRecord(result.spectrum) ? result.spectrum : undefined };
      }),
    ensureCompressorService: async (targetLoop) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('plugins.compressor.ensure', { stackId: targetLoop });
        return { compressor: isRecord(result.compressor) ? result.compressor : undefined };
      }),
    stopCompressorService: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('plugins.compressor.stop');
        return { compressor: isRecord(result.compressor) ? result.compressor : undefined };
      }),
    setTunerHardwareBypass: async (enabled) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.tunerHardwareBypass.set', {
          bypassEnabled: enabled,
        });
        return {
          enabled: typeof result.enabled === 'boolean' ? result.enabled : enabled,
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
          tuner: isRecord(result.tuner) ? result.tuner : undefined,
        };
      }),
    setMidiReceiveMode: async (mode) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.midiReceiveMode.set', {
          mode,
        });
        return {
          midi: isRecord(result.midi) ? result.midi : undefined,
          midiIn: isRecord(result.midiIn) ? result.midiIn : { mode },
        };
      }),
    getRuntimeTempo: async () => apiCall(async () => {
      const result = await rpc<{ tempo: RuntimeTempo }>('runtime.tempo.status');
      return { tempo: result.tempo };
    }),
    setRuntimeTempo: async (bpm, source, songId, clickEnabled) => apiCall(async () => {
      const result = await rpc<{ tempo: RuntimeTempo }>('runtime.tempo.set', { bpm, source, ...(songId === undefined ? {} : { songId }), ...(clickEnabled === undefined ? {} : { clickEnabled }) });
      return { tempo: result.tempo };
    }),
    getMidiClockOutputStatus: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.midiClockOutput.status');
        return { midiClock: isRecord(result.midiClock) ? result.midiClock as unknown as MidiClockOutputStatus : undefined };
      }),
    startMidiClockOutput: async (bpm) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.midiClockOutput.start', { bpm });
        return { midiClock: isRecord(result.midiClock) ? result.midiClock as unknown as MidiClockOutputStatus : undefined };
      }),
    stopMidiClockOutput: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.midiClockOutput.stop');
        return { midiClock: isRecord(result.midiClock) ? result.midiClock as unknown as MidiClockOutputStatus : undefined };
      }),
    getInputBuffers: async () => apiCall(async () => {
      const result = await rpc<Record<string, unknown>>('runtime.inputBuffers.get', {});
      return { inputBuffers: result.inputBuffers as HoustonApiResponse['inputBuffers'] };
    }),
    setInputBuffers: async (disabled) => apiCall(async () => {
      const result = await rpc<Record<string, unknown>>('runtime.inputBuffers.set', { disabled });
      return { inputBuffers: result.inputBuffers as HoustonApiResponse['inputBuffers'] };
    }),
    sendFirmwareCommands: async (commands, group = 'firmware', unsafeRouteMutation = false) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.firmwareCommands.send', {
          commands,
          group,
          unsafeRouteMutation,
        });
        return {
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
        };
      }),
    setVirtualSplits: (inputs) => apiCall(() => rpc('runtime.virtualSplits.set', { inputs })),
    applyFirmwareRoute: async (route, group = 'firmware') =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.firmwareRoute.apply', {
          route,
          group,
        });
        return {
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
        };
      }),
    activatePresetScene: async (route, virtualStacks, group = 'preset', virtualStackPool, mixerLevels, expressionAssignments, presetSettings, bypassAmpStacks) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.presetScene.activate', {
          route,
          virtualStacks,
          group,
          ...(virtualStackPool ? { virtualStackPool } : {}),
          ...(mixerLevels?.length ? { mixerLevels } : {}),
          ...(expressionAssignments ? { expressionAssignments } : {}),
          ...(presetSettings ? { presetSettings } : {}),
          bypassAmpStacks,
        });
        return {
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
          audioSession: isRecord(result.audioSession) ? result.audioSession : undefined,
          virtualStacks: isRecord(result.virtualStacks)
            ? result.virtualStacks as Record<string, unknown[]>
            : undefined,
          superseded: result.superseded === true,
        };
      }),
    setRuntimeExpressionAssignments: async (virtualStacks, mixerAssignments) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.expressionAssignments.set', {
          ...(virtualStacks ? { virtualStacks } : {}),
          ...(mixerAssignments !== undefined ? { mixer: mixerAssignments } : {}),
        });
        return {
          expressionAssignments: isRecord(result.expressionAssignments)
            ? result.expressionAssignments
            : undefined,
        };
      }),
    getRuntimeModifierStatus: async () => apiCall(async () => rpc<Pick<HoustonApiResponse, 'modifiers'>>('runtime.modifiers.status', {})),
    prepareSongScenes: async (
      songId,
      revision,
      presetPaths,
      deletedSlots = [],
      adjacentScenes = [],
    ) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.songScenes.prepare', {
          songId,
          revision,
          presetPaths,
          deletedSlots,
          ...(adjacentScenes.length ? { adjacentScenes } : {}),
        });
        return {
          preparedSongScenes: isRecord(result.preparedSongScenes)
            ? result.preparedSongScenes
            : undefined,
        };
      }),
    getPreparedSongScenesStatus: async (songId, revision) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.songScenes.status', {
          ...(songId ? { songId } : {}),
          ...(revision !== undefined ? { revision } : {}),
        });
        return {
          preparedSongScenes: isRecord(result.preparedSongScenes)
            ? result.preparedSongScenes
            : undefined,
        };
      }),
    activatePreparedSongScene: async (songId, revision, slot, group = 'preset', masterRouting) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.songScenes.activate', {
          songId,
          revision,
          slot,
          group,
          ...(masterRouting?.enabled || masterRouting?.bypassAmpStacks ? { masterRouting } : {}),
        });
        return {
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
          audioSession: isRecord(result.audioSession) ? result.audioSession : undefined,
          virtualStacks: isRecord(result.virtualStacks)
            ? result.virtualStacks as Record<string, unknown[]>
            : undefined,
          preparedSongScenes: isRecord(result.preparedSongScenes)
            ? result.preparedSongScenes
            : undefined,
          scene: isRecord(result.scene) ? result.scene : undefined,
          sceneActivation: isRecord(result.sceneActivation) ? result.sceneActivation : undefined,
          midi: isRecord(result.midi) ? result.midi : undefined,
          ctrlOutputs: isRecord(result.ctrlOutputs) ? result.ctrlOutputs : undefined,
          superseded: result.superseded === true,
        };
      }),
    clearPreparedSongScenes: async (songId, revision) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.songScenes.clear', {
          ...(songId ? { songId } : {}),
          ...(revision !== undefined ? { revision } : {}),
        });
        return {
          preparedSongScenes: isRecord(result.preparedSongScenes)
            ? result.preparedSongScenes
            : undefined,
        };
      }),
    deactivatePresetScene: async (group = 'preset') =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.presetScene.deactivate', {
          group,
        });
        return {
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
          audioSession: isRecord(result.audioSession) ? result.audioSession : undefined,
          superseded: result.superseded === true,
        };
      }),
    getAudioHealth: () => apiCall(() => rpc<Omit<HoustonApiResponse, 'ok'>>('runtime.audioHealth.status')),
    retryAudio: () => apiCall(() => rpc<Omit<HoustonApiResponse, 'ok'>>('runtime.audioHealth.retry')),
    saveSupportFile: (includeLibrary, send, copyId) => apiCall(() => rpc<Omit<HoustonApiResponse, 'ok'>>(
      'runtime.support.export', { confirmed: true, includeLibrary, send, copyId },
    )),
    getAudioSessionStatus: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.audioSession.status');
        return {
          audioSession: isRecord(result.audioSession) ? result.audioSession : undefined,
        };
      }),
    getFirmwareRouteCapabilities: async () =>
      apiCall(async () => {
        const result = await rpc<Pick<HoustonApiResponse, 'firmwareRouteCapabilities'>>('runtime.firmwareRoute.capabilities');
        return { firmwareRouteCapabilities: result.firmwareRouteCapabilities };
      }),
    getFirmwareRouteStatus: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.firmwareRoute.status');
        return { firmwareRouteState: isRecord(result.firmwareRouteState) ? result.firmwareRouteState : undefined };
      }),
    restoreFirmwareRoute: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.firmwareRoute.restore');
        return { firmware: isRecord(result.firmware) ? result.firmware : undefined };
      }),
    setControlOutputs: async (ctrl1Closed, ctrl2Closed, group = 'ctrl') =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.ctrlOutputs.set', {
          ctrl1Closed,
          ctrl2Closed,
          group,
        });
        return {
          ctrlOutputs: isRecord(result.ctrlOutputs) ? result.ctrlOutputs : undefined,
        };
      }),
    getControlOutputs: async (group = 'ctrl') =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.ctrlOutputs.get', { group });
        return {
          ctrlOutputs: isRecord(result.ctrlOutputs) ? result.ctrlOutputs : undefined,
        };
      }),
    listMidiLibrary: async () => apiCall(async () => rpc<{ midiDevices: MidiLibraryDevice[] }>('midi.library.list')),
    getMidiLibraryDevice: async (id) => apiCall(async () => rpc<{ midiDevice: MidiLibraryDevice }>('midi.library.get', { id })),
    saveMidiLibraryDevice: async (device) => apiCall(async () => rpc<{ midiDevice: MidiLibraryDevice }>('midi.library.save', { device })),
    favouriteMidiLibraryDevice: async (id, favourite) => apiCall(async () => rpc<{ midiDevice: MidiLibraryDevice }>('midi.library.favourite', { id, favourite })),
    sendPresetMidi: async (preset, group = 'preset') =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.presetMidi.send', {
          preset,
          group,
        });
        return {
          midi: isRecord(result.midi) ? result.midi : undefined,
        };
      }),
    previewMixerStripLevel: (stripId, level, interactionId, sequence) => {
      notify('runtime.mixer.level.preview', {
        stripId,
        level,
        interactionId,
        sequence,
      });
    },
    setMixerStripLevel: async (stripId, level, interactionId, sequence) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.mixer.control', {
          action: 'level',
          stripId,
          level,
          interactionId,
          sequence,
        });
        return {
          mixer: result,
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
        };
      }),
    setMixerStripMute: async (stripId, muted, level) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.mixer.control', {
          action: 'mute',
          stripId,
          muted,
          level,
        });
        return {
          mixer: result,
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
        };
      }),
    setMixerStripSolo: async (stripId, enabled, level) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.mixer.control', {
          action: 'solo',
          stripId,
          enabled,
          level,
        });
        return {
          mixer: result,
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
        };
      }),
    setMixerGlobalMute: async (muted) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.mixer.control', {
          action: 'global_mute',
          muted,
        });
        return {
          mixer: result,
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
        };
      }),
    setMixerBusBPhaseInvert: async (enabled) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.mixer.control', {
          action: 'phase',
          enabled,
        });
        return {
          mixer: result,
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
        };
      }),
    applyMixerZero: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.mixer.control', {
          action: 'zero',
        });
        return {
          mixer: result,
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
        };
      }),
    getMixerRuntimeStatus: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.mixer.control', {
          action: 'status',
        });
        return {
          mixer: result,
          firmwareRouteState: isRecord(result.routeState) ? result.routeState : undefined,
        };
      }),
    loadMixer: async (path = 'runtime-mixer.json') =>
      apiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.load', {
          type: 'Mixer',
          path,
        });
        const mixer = objectFromResult(result);
        return { path: pathFromObject(mixer, result.path ?? path), mixer, exists: true };
      }),
    saveMixer: async (payload, path = 'runtime-mixer.json', options = {}) =>
      saveApiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.save', {
          type: 'Mixer',
          path,
          payload: {
            ...payload,
            type: 'Mixer',
          },
        });
        const mixer = objectFromResult(result);
        return { path: pathFromObject(mixer, result.path ?? path), mixer };
      }, {
        savingDetail: 'Saving mixer settings...',
        savedDetail: 'Mixer saved.',
        progressIntent: options.progressIntent,
      }),
    ensureLV2HostService: async () => unsupported('LV2 host service'),
    configureRecorder8Routing: async (source) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('plugins.recorder8.routing.configure', { source });
        return { recorder8: isRecord(result.recorder8) ? result.recorder8 : undefined };
      }),

    listPresets: async () =>
      apiCall(async () => {
        // Browsers consume labels/resources. Activation always merges the
        // selected preset; do not resolve every saved firmware route here.
        const result = await rpc<ObjectRpcResult>('object.list', { type: 'Preset', summaryOnly: true });
        const presets = Array.isArray(result.objects) ? result.objects.map(decoratedObject) : [];
        return { presets };
      }),

    createPreset: async (name) =>
      apiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.create', {
          type: 'Preset',
          name,
          payload: {
            type: 'Preset',
            name,
          },
        });
        const preset = objectFromResult(result);
        return { path: pathFromObject(preset, result.path ?? ''), preset };
      }),

    createPresetAt: async (name, directory) =>
      apiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.create', {
          type: 'Preset',
          name,
          directory,
          payload: {
            type: 'Preset',
            name,
          },
        });
        const preset = objectFromResult(result);
        return { path: pathFromObject(preset, result.path ?? ''), preset };
      }),

    deletePreset: async (path) =>
      apiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.delete', { type: 'Preset', path });
        return { path: result.path, deleted: result.deleted === true };
      }),

    listEffectSettings: async () =>
      apiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.list', { type: 'EffectSetting' });
        const effectSettings = Array.isArray(result.objects)
          ? result.objects.map(decorateEffectSetting)
          : [];
        return { effectSettings };
      }),
    listEffectSettingsFor: async (context) =>
      apiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.list', { type: 'EffectSetting' });
        const effectSettings = Array.isArray(result.objects)
          ? result.objects
            .map(decorateEffectSetting)
            .filter((setting) => effectSettingContextMatches(setting, context))
          : [];
        return { effectSettings };
      }),
    saveEffectSetting: async (payload, overwrite = false) =>
      apiCall(async () => {
        const context = isRecord(payload.context) ? payload.context : {};
        const desiredName = String(payload.name || '').trim().toLowerCase();
        const listResult = await rpc<ObjectRpcResult>('object.list', { type: 'EffectSetting' });
        const existing = (Array.isArray(listResult.objects) ? listResult.objects : [])
          .map(decorateEffectSetting)
          .find((setting) => (
            effectSettingContextMatches(setting, context)
            && String(setting.name || '').trim().toLowerCase() === desiredName
          ));
        const requestedPath = typeof payload.path === 'string' ? payload.path.trim() : '';
        const existingPath = typeof existing?.path === 'string' ? existing.path : '';
        const isSameDocument = Boolean(requestedPath && existingPath && requestedPath === existingPath);
        if (existing && !overwrite && !isSameDocument) {
          return { ok: false, conflict: true, error: 'A setting with this name already exists.' };
        }

        const now = new Date().toISOString();
        const targetPath = overwrite && existingPath ? existingPath : effectSettingStoragePath(payload);
        const source = {
          ...payload,
          type: 'EffectSetting',
          createdAt: typeof existing?.createdAt === 'string' && existing.createdAt ? existing.createdAt : now,
          updatedAt: now,
        };
        delete source.tag;
        delete source.color;
        const result = await rpc<ObjectRpcResult>('object.save', {
          type: 'EffectSetting',
          path: targetPath,
          payload: source,
        });
        const effectSetting = decorateEffectSetting(result.object ?? source);
        return { path: result.path ?? targetPath, effectSetting };
      }),
    loadEffectSetting: async (path) =>
      apiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.load', { type: 'EffectSetting', path });
        return {
          path: result.path ?? path,
          effectSetting: decorateEffectSetting(result.object ?? {}),
          exists: true,
        };
      }),
    loadDefaultEffectSetting: async (context) =>
      apiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.list', { type: 'EffectSetting' });
        const effectSetting = (Array.isArray(result.objects) ? result.objects : [])
          .map(decorateEffectSetting)
          .find((setting) => (
            effectSettingContextMatches(setting, context)
            && String(setting.name || '').trim().toLowerCase() === 'default'
          ));
        if (!effectSetting) return { ok: false, error: 'No default setting exists for this effect.' };
        return { effectSetting, path: typeof effectSetting.path === 'string' ? effectSetting.path : '' };
      }),
    deleteEffectSetting: async (path) =>
      apiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.delete', { type: 'EffectSetting', path });
        return { path: result.path ?? path, deleted: result.deleted === true };
      }),

    listMidiUtilities: async () =>
      apiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.list', { type: 'MidiUtility' });
        const midiUtilities = Array.isArray(result.objects) ? result.objects.map(decoratedObject) : [];
        return { midiUtilities };
      }),

    saveMidiUtility: async (utility, options = {}) =>
      saveApiCall(async () => {
        const id = typeof utility.id === 'string' ? utility.id.trim() : '';
        if (!id) {
          throw new Error('MIDI utility id is required.');
        }
        const result = await rpc<ObjectRpcResult>('object.save', {
          type: 'MidiUtility',
          // The id is immutable, so renaming a utility updates the same
          // Houston Object rather than leaving a duplicate on disk.
          path: `${id}.json`,
          payload: {
            ...utility,
            type: 'MidiUtility',
            schema_version: '1.0',
          },
        });
        return { midiUtility: objectFromResult(result) };
      }, {
        savingDetail: 'Saving MIDI utility...',
        savedDetail: 'MIDI utility saved.',
        progressIntent: options.progressIntent,
      }),

    deleteMidiUtility: async (id) =>
      apiCall(async () => {
        const utilityId = id.trim();
        if (!utilityId) {
          throw new Error('MIDI utility id is required.');
        }
        const result = await rpc<ObjectRpcResult>('object.delete', {
          type: 'MidiUtility',
          path: `${utilityId}.json`,
        });
        return { path: result.path ?? `${utilityId}.json`, deleted: result.deleted === true };
      }),

    saveSongLibrary: async (songs, options = {}) =>
      saveApiCall(async () => {
        const next = COLLECTION_SAVE_QUEUES.Song
          .catch(() => undefined)
          .then(() => saveSongCollection(songs));
        COLLECTION_SAVE_QUEUES.Song = next.then(() => undefined, () => undefined);
        const saved = await next;
        return saved;
      }, {
        savingDetail: 'Saving song changes...',
        savedDetail: 'Song changes saved.',
        progressIntent: options.progressIntent,
      }),

    loadSongLibrary: async () =>
      apiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.list', { type: 'Song' });
        const songs = Array.isArray(result.objects) ? result.objects.map(decoratedObject) : [];
        return { songs };
      }),

    saveMyPedalboardState: async (state, options = {}) =>
      saveApiCall(async () => {
        writeLocalRecord('pedalboard-state', state);
        await saveState('pedalboardState', state);
        return { pedalboardState: state };
      }, {
        savingDetail: 'Saving pedalboard layout...',
        savedDetail: 'Pedalboard saved.',
        progressIntent: options.progressIntent,
      }),

    loadMyPedalboardState: async () => {
      const fallback = readLocalRecord('pedalboard-state') ?? {};
      try {
        const result = await loadState('pedalboardState');
        const state = result.exists === false
          ? {}
          : recordOrFallback(result.pedalboardState ?? result.payload, fallback);
        writeLocalRecord('pedalboard-state', state);
        return okResponse({
          pedalboardState: state,
          exists: result.exists === true || (result.exists !== false && Object.keys(state).length > 0),
        });
      } catch {
        return okResponse({ pedalboardState: fallback, exists: Object.keys(fallback).length > 0 });
      }
    },

    saveBoardLibrary: async (boards, options = {}) =>
      saveApiCall(async () => {
        writeLocalArray('board-library', boards);
        await saveState('boardLibrary', boards);
        return { boards };
      }, {
        savingDetail: 'Saving board library...',
        savedDetail: 'Board library saved.',
        progressIntent: options.progressIntent,
      }),

    loadBoardLibrary: async () => {
      const fallback = readLocalArray('board-library');
      try {
        const result = await loadState('boardLibrary');
        const boards = result.exists === false
          ? []
          : arrayOrFallback(result.boards ?? result.payload, fallback);
        writeLocalArray('board-library', boards);
        return okResponse({
          boards,
          exists: result.exists === true || (result.exists !== false && boards.length > 0),
        });
      } catch {
        return okResponse({ boards: fallback, exists: fallback.length > 0 });
      }
    },

    saveSetlistLibrary: async (setlists, options = {}) =>
      saveApiCall(async () => {
        const saved = await saveCollectionSerial('Setlist', setlists);
        return { setlists: saved };
      }, {
        savingDetail: 'Saving setlist library...',
        savedDetail: 'Setlists saved.',
        progressIntent: options.progressIntent,
      }),

    loadSetlistLibrary: async () =>
      apiCall(async () => {
        const result = await rpc<ObjectRpcResult>('object.list', { type: 'Setlist' });
        const setlists = Array.isArray(result.objects) ? result.objects.map(decoratedObject) : [];
        return { setlists };
      }),

    createDataArchive: async () => unsupported('Data archives'),
    listDataArchives: async () => unsupported('Archive browsing', { archives: [] }),
    restoreDataArchive: async () => unsupported('Archive restore'),

    saveJamState: async (jam, options = {}) =>
      saveApiCall(async () => {
        writeLocalRecord('jam-state', jam);
        await saveState('jamState', jam);
        return { jam };
      }, {
        savingDetail: 'Saving jam state...',
        savedDetail: 'Jam state saved.',
        progressIntent: options.progressIntent,
      }),

    loadJamState: async () => {
      const fallback = readLocalRecord('jam-state') ?? {};
      try {
        const result = await loadState('jamState');
        const jam = recordOrFallback(result.jam ?? result.payload, fallback);
        writeLocalRecord('jam-state', jam);
        return okResponse({ jam, exists: result.exists === true || Object.keys(jam).length > 0 });
      } catch {
        return okResponse({ jam: fallback, exists: Object.keys(fallback).length > 0 });
      }
    },

    shutdownApplication: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('system.shutdown');
        return {
          action: typeof result.action === 'string' ? result.action : 'close',
          state: typeof result.state === 'string' ? result.state : 'running',
          message: typeof result.message === 'string' ? result.message : 'Closing Houston...',
          details: Array.isArray(result.details) ? result.details as string[] : [],
          isRunning: Boolean(result.isRunning ?? true),
        };
      }),

    runSystemAction: async (action, namMode, page) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('system.action', { action, ...(namMode && { namMode }), ...(page && { page }) });
        return {
          action: typeof result.action === 'string' ? result.action : action,
          state: typeof result.state === 'string' ? result.state : 'running',
          message: typeof result.message === 'string' ? result.message : '',
          details: Array.isArray(result.details) ? result.details as string[] : [],
          isRunning: Boolean(result.isRunning),
        };
      }),

    getSystemActionStatus: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('system.status');
        return {
          action: typeof result.action === 'string' ? result.action : '',
          state: typeof result.state === 'string' ? result.state : 'idle',
          message: typeof result.message === 'string' ? result.message : '',
          details: Array.isArray(result.details) ? result.details as string[] : [],
          isRunning: Boolean(result.isRunning),
        };
      }),

    getVirtualPedalLibrary: async () =>
      apiCall(async () => {
        const result = await rpc<{ virtualPedals?: unknown[] }>('catalog.virtualPedals');
        return { virtualPedals: Array.isArray(result.virtualPedals) ? result.virtualPedals : [] };
      }),

    getAmpAssetCatalog: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('catalog.ampAssets');
        return {
          namMode: result.namMode === 'single' || result.namMode === 'lite' ? result.namMode : 'legacy' as const,
          namFiles: Array.isArray(result.namFiles) ? result.namFiles as AmpAssetFile[] : [],
          ampNamFiles: Array.isArray(result.ampNamFiles) ? result.ampNamFiles as AmpAssetFile[] : [],
          pedalNamFiles: Array.isArray(result.pedalNamFiles) ? result.pedalNamFiles as AmpAssetFile[] : [],
          unassignedNamFiles: Array.isArray(result.unassignedNamFiles) ? result.unassignedNamFiles as AmpAssetFile[] : [],
          irFiles: Array.isArray(result.irFiles) ? result.irFiles as AmpAssetFile[] : [],
          pendingNamImports: Array.isArray(result.pendingNamImports) ? result.pendingNamImports as NamImportPack[] : [],
          culledNamPaths: Array.isArray(result.culledNamPaths)
            ? result.culledNamPaths.filter((path): path is string => typeof path === 'string')
            : [],
          directories: isRecord(result.directories) ? result.directories as Record<string, string> : {},
        };
      }),

    getNamImports: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('catalog.namImports');
        return {
          importedAssets: Array.isArray(result.importedAssets) ? result.importedAssets as AmpAssetFile[] : [],
          pendingNamImports: Array.isArray(result.pendingNamImports) ? result.pendingNamImports as NamImportPack[] : [],
        };
      }),

    commitNamImport: async (importId, destination) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('catalog.namImport.commit', { importId, destination });
        return {
          destination: typeof result.destination === 'string' ? result.destination : destination,
          importedAssets: Array.isArray(result.importedAssets) ? result.importedAssets as AmpAssetFile[] : [],
          pendingNamImports: Array.isArray(result.pendingNamImports) ? result.pendingNamImports as NamImportPack[] : [],
        };
      }),

    setToneCollection: (kind, relativePaths, collectionName) =>
      apiCall(() => rpc<Pick<HoustonApiResponse, 'updatedAssets'>>(
        'catalog.toneCollection.set', { kind, relativePaths, collectionName },
      )),

    renameAmpAsset: async (kind, path, name) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('catalog.ampAsset.rename', { kind, path, name });
        return {
          asset: isRecord(result.asset) ? result.asset as unknown as AmpAssetFile : undefined,
        };
      }),

    auditionVirtualStack: (stackId, session, action, virtualStack, bypassAmpStacks) =>
      apiCall(() => rpc<{ playing: boolean }>('runtime.virtualStack.audition', { stackId, session, action, virtualStack, bypassAmpStacks })),

    syncVirtualStack: async (virtualStack, bypassAmpStacks) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.virtualStack.sync', { virtualStack, stackId: 'primary', bypassAmpStacks });
        return {
          stackId: typeof result.stackId === 'string' ? result.stackId : 'primary',
          virtualStack: Array.isArray(result.virtualStack) ? result.virtualStack : virtualStack,
        };
      }),

    syncVirtualStackFor: async (virtualStack, stackId, bypassAmpStacks) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.virtualStack.sync', { virtualStack, stackId, bypassAmpStacks });
        return {
          stackId: typeof result.stackId === 'string' ? result.stackId : stackId,
          virtualStack: Array.isArray(result.virtualStack) ? result.virtualStack : virtualStack,
        };
      }),

    previewVirtualPedalParameter: (
      virtualLoop,
      pedalId,
      parameter,
      value,
      interactionId,
      sequence,
    ) => {
      notify('runtime.virtualPedal.parameter.preview', {
        virtualLoop,
        pedalId,
        parameter,
        value,
        interactionId,
        sequence,
      });
    },

    setVirtualPedalParameter: async (instanceId, paramName, value, interactionId, sequence) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.virtualPedal.parameter.set', {
          instanceId,
          paramName,
          value,
          stackId: 'primary',
          responseMode: 'delta',
          interactionId,
          sequence,
        });
        return {
          stackId: typeof result.stackId === 'string' ? result.stackId : 'primary',
          instanceId: typeof result.instanceId === 'string' ? result.instanceId : instanceId,
          paramName: typeof result.paramName === 'string' ? result.paramName : paramName,
          value: typeof result.value === 'number' ? result.value : value,
          virtualStack: Array.isArray(result.virtualStack) ? result.virtualStack : undefined,
        };
      }),

    setVirtualPedalEnabled: async (instanceId, enabled) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.virtualPedal.enabled.set', {
          instanceId,
          enabled,
          stackId: 'primary',
        });
        return {
          stackId: typeof result.stackId === 'string' ? result.stackId : 'primary',
          instanceId: typeof result.instanceId === 'string' ? result.instanceId : instanceId,
          enabled: typeof result.enabled === 'boolean' ? result.enabled : enabled,
          virtualStack: Array.isArray(result.virtualStack) ? result.virtualStack : undefined,
        };
      }),

    setVirtualPedalEnabledFor: async (instanceId, enabled, stackId) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.virtualPedal.enabled.set', {
          instanceId,
          enabled,
          stackId,
        });
        return {
          stackId: typeof result.stackId === 'string' ? result.stackId : stackId,
          instanceId: typeof result.instanceId === 'string' ? result.instanceId : instanceId,
          enabled: typeof result.enabled === 'boolean' ? result.enabled : enabled,
          virtualStack: Array.isArray(result.virtualStack) ? result.virtualStack : undefined,
        };
      }),

    setVirtualPedalNamFileFor: async (instanceId, path, stackId) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.virtualPedal.namFile.set', {
          instanceId,
          path,
          stackId,
        });
        return {
          stackId: typeof result.stackId === 'string' ? result.stackId : stackId,
          instanceId: typeof result.instanceId === 'string' ? result.instanceId : instanceId,
          namPath: typeof result.namPath === 'string' ? result.namPath : path,
          virtualStack: Array.isArray(result.virtualStack) ? result.virtualStack : undefined,
        };
      }),

    setVirtualPedalParameterFor: async (instanceId, paramName, value, stackId, interactionId, sequence) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.virtualPedal.parameter.set', {
          instanceId,
          paramName,
          value,
          stackId,
          responseMode: 'delta',
          interactionId,
          sequence,
        });
        return {
          stackId: typeof result.stackId === 'string' ? result.stackId : stackId,
          instanceId: typeof result.instanceId === 'string' ? result.instanceId : instanceId,
          paramName: typeof result.paramName === 'string' ? result.paramName : paramName,
          value: typeof result.value === 'number' ? result.value : value,
          virtualStack: Array.isArray(result.virtualStack) ? result.virtualStack : undefined,
        };
      }),

    setVirtualAmpStageFor: async (instanceId, stage, values, stackId) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.virtualAmp.stage.set', {
          instanceId,
          stage,
          values,
          stackId,
        });
        return {
          stackId: typeof result.stackId === 'string' ? result.stackId : stackId,
          instanceId: typeof result.instanceId === 'string' ? result.instanceId : instanceId,
          ampStageConfig: isRecord(result.ampStageConfig) ? result.ampStageConfig : undefined,
          ampStageNotice: typeof result.ampStageNotice === 'string' ? result.ampStageNotice : undefined,
          ampStageCulledNamPath: typeof result.ampStageCulledNamPath === 'string' ? result.ampStageCulledNamPath : undefined,
          virtualStack: Array.isArray(result.virtualStack) ? result.virtualStack : undefined,
        };
      }),

    getVirtualAmpStageStatusFor: async (instanceId, stackId) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.virtualAmp.stage.status', {
          instanceId,
          stackId,
        });
        return {
          stackId: typeof result.stackId === 'string' ? result.stackId : stackId,
          instanceId: typeof result.instanceId === 'string' ? result.instanceId : instanceId,
          ampStageConfig: isRecord(result.ampStageConfig) ? result.ampStageConfig : undefined,
          ampStageNotice: typeof result.ampStageNotice === 'string' ? result.ampStageNotice : undefined,
          ampStageCulledNamPath: typeof result.ampStageCulledNamPath === 'string' ? result.ampStageCulledNamPath : undefined,
          virtualStack: Array.isArray(result.virtualStack) ? result.virtualStack : undefined,
        };
      }),

    saveSessionSnapshot: async (snapshot, options = {}) =>
      saveApiCall(async () => {
        writeLocalRecord('session-snapshot', snapshot);
        await saveState('sessionSnapshot', snapshot);
        return { snapshot };
      }, {
        savingDetail: 'Saving current editor state...',
        savedDetail: 'Editor state saved.',
        progressIntent: options.progressIntent,
      }),

    loadSessionSnapshot: async () => {
      const fallback = readLocalRecord('session-snapshot') ?? {};
      try {
        const result = await loadState('sessionSnapshot');
        const snapshot = recordOrFallback(result.snapshot ?? result.payload, fallback);
        writeLocalRecord('session-snapshot', snapshot);
        return okResponse({ snapshot, exists: result.exists === true || Object.keys(snapshot).length > 0 });
      } catch {
        return okResponse({ snapshot: fallback, exists: Object.keys(fallback).length > 0 });
      }
    },

    saveAppTheme: async (theme, options = {}) =>
      saveApiCall(async () => {
        writeLocalRecord('app-theme', theme);
        await saveState('appTheme', theme);
        return { appTheme: theme };
      }, {
        savingDetail: 'Saving app theme...',
        savedDetail: 'Theme saved.',
        progressIntent: options.progressIntent,
      }),

    loadAppTheme: async () => {
      const fallback = readLocalRecord('app-theme') ?? {};
      try {
        const result = await loadState('appTheme');
        const appTheme = recordOrFallback(result.appTheme ?? result.payload, fallback);
        writeLocalRecord('app-theme', appTheme);
        return okResponse({ appTheme, exists: result.exists === true || Object.keys(appTheme).length > 0 });
      } catch {
        return okResponse({ appTheme: fallback, exists: Object.keys(fallback).length > 0 });
      }
    },

    saveNavigationState: async (navigationState, options = {}) =>
      saveApiCall(async () => {
        writeLocalRecord('navigation-state', navigationState);
        await saveState('navigationState', navigationState);
        return { navigationState };
      }, {
        savingDetail: 'Saving navigation state...',
        savedDetail: 'Navigation saved.',
        progressIntent: options.progressIntent,
      }),

    loadNavigationState: async () => {
      const fallback = readLocalRecord('navigation-state') ?? {};
      try {
        const result = await loadState('navigationState');
        const navigationState = recordOrFallback(result.navigationState ?? result.payload, fallback);
        writeLocalRecord('navigation-state', navigationState);
        return okResponse({
          navigationState,
          exists: result.exists === true || Object.keys(navigationState).length > 0,
        });
      } catch {
        return okResponse({
          navigationState: fallback,
          exists: Object.keys(fallback).length > 0,
        });
      }
    },

    saveMidiInState: async (state) =>
      apiCall(async () => {
        writeLocalRecord('midi-in-state', state);
        await saveState('midiInState', state);
        return { midiIn: state };
      }),

    loadMidiInState: async () => {
      const fallback = readLocalRecord('midi-in-state') ?? { channel: 1, mode: 'thru' };
      try {
        const result = await loadState('midiInState');
        const midiIn = recordOrFallback(result.midiIn ?? result.payload, fallback);
        writeLocalRecord('midi-in-state', midiIn);
        return okResponse({ midiIn, exists: result.exists === true || Object.keys(midiIn).length > 0 });
      } catch {
        return okResponse({ midiIn: fallback, exists: Object.keys(fallback).length > 0 });
      }
    },

    loadMidiMap: async () =>
      apiCall(async () => {
        const result = await rpc<{ midiMap?: unknown }>('midi.map.get');
        return { midiMap: normaliseMidiMapStatus(result.midiMap) };
      }),

    listWifiNetworks: async () =>
      apiCall(async () => {
        const result = await rpc<{ wifiNetworks?: HoustonApiResponse['wifiNetworks'] }>('wifi.list');
        return {
          wifiNetworks: Array.isArray(result.wifiNetworks) ? result.wifiNetworks : [],
        };
      }),

    getBrightness: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('display.brightness.get');
        return {
          brightness: typeof result.brightness === 'number' ? result.brightness : undefined,
          rawBrightness: typeof result.rawBrightness === 'number' ? result.rawBrightness : undefined,
        };
      }),

    setBrightness: async (brightnessPercent) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('display.brightness.set', { brightnessPercent });
        return {
          brightness: typeof result.brightness === 'number' ? result.brightness : brightnessPercent,
          rawBrightness: typeof result.rawBrightness === 'number' ? result.rawBrightness : undefined,
        };
      }),

    setLedColors: async (leds) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.led.colors.set', { leds });
        return {
          leds: Array.isArray(result.leds) ? result.leds : leds,
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
        };
      }),

    getLedBrightness: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.led.brightness.get');
        return {
          brightness: typeof result.brightness === 'number' ? result.brightness : undefined,
          persisted: result.persisted === true,
        };
      }),

    setLedBrightness: async (brightness) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.led.brightness.set', { brightness });
        return {
          brightness: typeof result.brightness === 'number' ? result.brightness : brightness,
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
        };
      }),

    setLedWhiteBalance: async (whiteBalance) =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.led.whiteBalance.set', { whiteBalance });
        return {
          whiteBalance: Array.isArray(result.whiteBalance) ? result.whiteBalance : [
            whiteBalance.red,
            whiteBalance.green,
            whiteBalance.blue,
          ],
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
        };
      }),

    runLedSaveAnimation: async () =>
      apiCall(async () => {
        const result = await rpc<Record<string, unknown>>('runtime.led.operation.run', {
          operation: 'save',
          group: 'save',
        });
        return {
          firmware: isRecord(result.firmware) ? result.firmware : undefined,
        };
      }),

    subscribeFootswitchEvents: (handler) => {
      footswitchEventHandlers.add(handler);
      ensureFootswitchSubscription();
      return () => {
        footswitchEventHandlers.delete(handler);
      };
    },

    expressionCalibration: async (pedal, action) => {
      const generation = action === 'begin' || action === 'cancel' ? ++calibrationGeneration : calibrationGeneration;
      if (action === 'begin') {
        await expressionSubscriptionPromise;
        if (generation !== calibrationGeneration) return {};
        expressionPositions.delete(pedal);
      }
      const result = await rpc<Partial<CalibrationReading> & { position?: unknown }>(
        'runtime.expressionCalibration', { pedal, action }, 4000,
      );
      // Cancel refreshes the next preset's cache without sending a sweep to current assignments.
      const held = normaliseExpressionRuntimeEvent(result.position);
      if (held && generation === calibrationGeneration && (held.sequence ?? 0) > (expressionPositions.get(held.pedal)?.sequence ?? -1)) {
        expressionPositions.set(held.pedal, held);
      }
      return result;
    },
    subscribeExpressionEvents: (handler, { replayLatest = false } = {}) => {
      expressionEventHandlers.set(handler, replayLatest);
      if (replayLatest && (expressionSubscriptionActive || expressionSubscriptionPromise)) {
        for (const event of expressionPositions.values()) handler(event);
      }
      ensureExpressionSubscription();
      return () => {
        expressionEventHandlers.delete(handler);
        if (expressionEventHandlers.size === 0) {
          releaseExpressionSubscription();
        }
      };
    },

    subscribeControlStatus: (handler) => {
      controlStatusEventHandlers.add(handler);
      return () => {
        controlStatusEventHandlers.delete(handler);
      };
    },

    subscribeMidiEvents: (handler) => {
      midiEventHandlers.add(handler);
      ensureMidiSubscription();
      return () => {
        midiEventHandlers.delete(handler);
      };
    },

    connectWifi: async (ssid, password) =>
      apiCall(async () => {
        await rpc<Record<string, unknown>>('wifi.connect', { ssid, password });
        return {};
      }),

    getVersionInfo: async () =>
      apiCall(async () => {
        const result = await rpc<{ apiVersion?: string; service?: string }>('system.health');
        return {
          versionInfo: {
            current: typeof result.apiVersion === 'string' ? result.apiVersion : '0.9-sockets-v1',
            details: [`API: ${websocketUrl()}`, typeof result.service === 'string' ? result.service : 'houston-backend'],
          },
        };
      }),
  };
}

export async function connectHoustonApi(): Promise<HoustonApi | null> {
  const singletonState = getApiSingletonState();
  if (singletonState.apiPromise) {
    return singletonState.apiPromise;
  }

  singletonState.apiPromise = Promise.resolve(createHoustonApiClient());
  return singletonState.apiPromise;
}
