import {
  memo,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { ArrowLeft, SlidersHorizontal } from 'lucide-react';
import { ParallelBusRequiredDialog } from './models/preset-editor/ParallelBusRequiredDialog';
import {
  connectHoustonApi,
  type HoustonApi,
  type HoustonApiResponse,
} from '../../lib/houstonApi';
import {
  FootswitchHintOverlay,
  FootswitchSelectionOverlay,
  useFootswitchNavigation,
  type FootswitchNavItem,
} from '../../lib/footswitchNavigation';
import {
  MIXER_OBJECT_PATH,
  MIXER_STRIPS,
  clampMixerLevel,
  hasBusBPhaseInvert,
  levelToStripDb,
  mixerPayloadFromState,
  mixerStateFromPayload,
  normaliseMixerChannels,
  targetIndicesForMixerStrip,
  updateVirtualLoopMuteInMixerChannels,
  virtualLoopEnabledFromFirmwarePayload,
  virtualLoopEnabledFromMixerChannels,
  type MixerChannel as Channel,
  type MixerStateSnapshot,
  type MixerStripDefinition,
  type VirtualLoopId,
} from '../../lib/runtimeMixerState';
import { NavbarStatusSurface } from './models/navigation/NavbarStatusSurface';
import { UTILITY_QUICK_ACTION_COLORS } from './models/navigation/quickActionPresentation';
import {
  SignalMeter,
  type MeterChannel,
  type MeterSource,
} from './models/audio/SignalMeter';
import {
  LEVEL_METER_GRADIENT_VERTICAL,
  levelMeterClipPath,
} from './models/audio/levelMeterColors';
import {
  markBrowserInteractionEnd,
  markBrowserInteractionStart,
} from '../../lib/performanceTelemetry';
import { SaveChangesDialog } from './models/ui/SaveChangesDialog';
import { VIRTUAL_LOOP_COLORS } from '../../lib/themeColorChoices';
import {
  expressionAssignmentLabel,
  normaliseExpressionAssignments,
  type MixerExpressionAssignments,
  type PresetExpressionPedal,
} from '../../lib/presetExpressionAssignments';

export interface MixerCommitMeta {
  kind: 'level' | 'mute' | 'solo' | 'global-mute' | 'phase' | 'zero' | 'load' | 'expression';
  stripId?: string;
}

interface MixerPageProps {
  presetName?: string;
  primaryText?: string;
  secondaryText?: string;
  channels?: Channel[];
  globalMuteEnabled?: boolean;
  busBPhaseInvertEnabled?: boolean;
  /** Simple presets have no Bus B path. Keep its strip visibly and
   * operationally muted without replacing the preset's saved mute choice. */
  busBForcedMuted?: boolean;
  expressionAssignments?: MixerExpressionAssignments;
  virtualLoopAvailability?: Partial<Record<VirtualLoopId, boolean>>;
  loadPersistedState?: boolean;
  persistRuntimeState?: boolean;
  saveWithPreset?: boolean;
  onChange?: (channels: Channel[]) => void;
  onStateChange?: (state: MixerStateSnapshot) => void;
  onCommit?: (state: MixerStateSnapshot, change: MixerCommitMeta) => void;
  onSave?: (state: MixerStateSnapshot) => void | Promise<void>;
  onClose?: () => void;
  onOpenSpectrum?: () => void;
}

const ENGINE_LEVEL_SEND_DEBOUNCE_MS = 90;
const FIRMWARE_LEVEL_SEND_THROTTLE_MS = 40;
const MIXER_LEVEL_PREVIEW_INTERVAL_MS = 50;
const MIXER_SAVE_DEBOUNCE_MS = 250;
const MIXER_TOGGLE_SEND_DEBOUNCE_MS = 120;

interface PersistedMixerState {
  channels: Channel[];
  globalMuteEnabled: boolean;
  busBPhaseInvertEnabled: boolean;
  expressionAssignments: MixerExpressionAssignments;
}

interface PendingMuteSend {
  strip: MixerStripDefinition;
  muted: boolean;
  level: number;
}

interface PendingLevelSend {
  level: number;
  force: boolean;
  interactionId?: string;
  sequence?: number;
}

interface LevelGesture {
  pointerId: number;
  rect: DOMRect;
  initialLevel: number;
  latestClientY: number;
  interactionId: string;
  sequence: number;
  frameId: number | null;
}

interface MixerMeterBinding {
  source: MeterSource;
  channel: MeterChannel;
  label: string;
}

interface MixerLevelControlProps {
  strip: MixerStripDefinition;
  level: number;
  muted: boolean;
  disabled?: boolean;
  meter?: MixerMeterBinding;
  meterActive?: boolean;
  claimPointer: (pointerId: number) => boolean;
  releasePointer: (pointerId: number) => void;
  registerExpressionPreview: (stripId: string, handler: ((level: number) => void) | null) => void;
  onPreview: (strip: MixerStripDefinition, level: number, interactionId: string, sequence: number) => void;
  onFinish: (
    strip: MixerStripDefinition,
    level: number,
    cancelled: boolean,
    interactionId: string,
    sequence: number,
  ) => void;
}

// Rev-E V1 uses JACK channel 1/left and V2 uses channel 2/right.
// Input and Master controls use the corresponding pre/post-stack readings.
const MIXER_METERS: Record<string, MixerMeterBinding> = {
  'virtual-loop-in-1': { source: 'pre', channel: 'left', label: 'In' },
  'virtual-loop-in-2': { source: 'pre', channel: 'right', label: 'In' },
  'virtual-loop-out-1': { source: 'post', channel: 'left', label: 'Out' },
  'virtual-loop-out-2': { source: 'post', channel: 'right', label: 'Out' },
};

let mixerInteractionSequence = 0;

function nextMixerInteractionId(stripId: string): string {
  mixerInteractionSequence += 1;
  return `mixer-${stripId}-${Date.now()}-${mixerInteractionSequence}`;
}

const MixerLevelControl = memo(function MixerLevelControl({
  strip,
  level,
  muted,
  disabled = false,
  meter,
  meterActive = true,
  claimPointer,
  releasePointer,
  registerExpressionPreview,
  onPreview,
  onFinish,
}: MixerLevelControlProps) {
  const [previewLevel, setPreviewLevel] = useState(() => clampMixerLevel(level));
  const previewLevelRef = useRef(previewLevel);
  const gestureRef = useRef<LevelGesture | null>(null);

  useEffect(() => {
    if (gestureRef.current) {
      return;
    }
    const nextLevel = clampMixerLevel(level);
    previewLevelRef.current = nextLevel;
    setPreviewLevel(nextLevel);
  }, [level]);

  useEffect(() => {
    registerExpressionPreview(strip.id, (nextValue) => {
      const nextLevel = clampMixerLevel(nextValue);
      if (nextLevel === previewLevelRef.current) {
        return;
      }
      previewLevelRef.current = nextLevel;
      setPreviewLevel(nextLevel);
    });
    return () => registerExpressionPreview(strip.id, null);
  }, [registerExpressionPreview, strip.id]);

  const applyLatestPointer = useCallback((gesture: LevelGesture) => {
    const height = Math.max(1, gesture.rect.height);
    const y = gesture.latestClientY - gesture.rect.top;
    const nextLevel = clampMixerLevel(Math.round((1 - y / height) * 100));
    if (nextLevel === previewLevelRef.current) {
      return;
    }
    previewLevelRef.current = nextLevel;
    setPreviewLevel(nextLevel);
    gesture.sequence += 1;
    onPreview(strip, nextLevel, gesture.interactionId, gesture.sequence);
  }, [onPreview, strip]);

  const schedulePointerFrame = useCallback((gesture: LevelGesture) => {
    if (gesture.frameId !== null) {
      return;
    }
    gesture.frameId = window.requestAnimationFrame(() => {
      gesture.frameId = null;
      if (gestureRef.current === gesture) {
        applyLatestPointer(gesture);
      }
    });
  }, [applyLatestPointer]);

  const finishGesture = useCallback((event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    gesture.latestClientY = event.clientY;
    if (gesture.frameId !== null) {
      window.cancelAnimationFrame(gesture.frameId);
      gesture.frameId = null;
    }
    if (!cancelled) {
      applyLatestPointer(gesture);
    }
    gestureRef.current = null;
    releasePointer(gesture.pointerId);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Capture may already have been released by cancellation/navigation.
    }

    const finalLevel = cancelled ? gesture.initialLevel : previewLevelRef.current;
    if (cancelled) {
      previewLevelRef.current = finalLevel;
      setPreviewLevel(finalLevel);
    }
    onFinish(strip, finalLevel, cancelled, gesture.interactionId, gesture.sequence);
    markBrowserInteractionEnd(gesture.interactionId, cancelled ? 'cancel' : 'commit');
  }, [applyLatestPointer, onFinish, releasePointer, strip]);

  useEffect(() => () => {
    const gesture = gestureRef.current;
    if (!gesture) {
      return;
    }
    if (gesture.frameId !== null) {
      window.cancelAnimationFrame(gesture.frameId);
    }
    gestureRef.current = null;
    releasePointer(gesture.pointerId);
    onFinish(strip, gesture.initialLevel, true, gesture.interactionId, gesture.sequence);
    markBrowserInteractionEnd(gesture.interactionId, 'cancel');
  }, [onFinish, releasePointer, strip]);

  const currentDb = levelToStripDb(strip, previewLevel);
  const displayedDb = strip.kind === 'bus'
    ? Math.round(currentDb * 2) / 2
    : currentDb;
  const handleKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (disabled) {
      return;
    }
    let nextLevel: number | null = null;
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
      nextLevel = previewLevelRef.current + 1;
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
      nextLevel = previewLevelRef.current - 1;
    } else if (event.key === 'PageUp') {
      nextLevel = previewLevelRef.current + 10;
    } else if (event.key === 'PageDown') {
      nextLevel = previewLevelRef.current - 10;
    } else if (event.key === 'Home') {
      nextLevel = 0;
    } else if (event.key === 'End') {
      nextLevel = 100;
    }
    if (nextLevel === null) {
      return;
    }
    event.preventDefault();
    const finalLevel = clampMixerLevel(nextLevel);
    if (finalLevel === previewLevelRef.current) {
      return;
    }
    previewLevelRef.current = finalLevel;
    setPreviewLevel(finalLevel);
    const interactionId = nextMixerInteractionId(strip.id);
    markBrowserInteractionStart(interactionId, 'mixer-level-keyboard');
    onFinish(strip, finalLevel, false, interactionId, 0);
    markBrowserInteractionEnd(interactionId, 'commit');
  }, [disabled, onFinish, strip]);

  return (
    <div className="mb-4 flex min-h-0 flex-1 flex-col items-center justify-center gap-2">
      <div className="flex min-h-0 w-full flex-1 items-stretch justify-center gap-2">
        <div
          className={`relative h-full min-h-[260px] min-w-0 flex-1 ${disabled ? 'cursor-not-allowed' : 'cursor-ns-resize'} touch-none overflow-hidden rounded-lg border bg-black/60 ${meter ? 'max-w-28' : 'max-w-36'}`}
          style={{
            borderColor: 'var(--app-border)',
            opacity: muted ? 0.46 : 1,
          }}
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-disabled={disabled || undefined}
          aria-label={`${strip.name} level`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={previewLevel}
          onKeyDown={handleKeyDown}
          onPointerDown={(event) => {
            if (
              disabled ||
              !event.isPrimary
              || (event.pointerType === 'mouse' && event.button !== 0)
              || !claimPointer(event.pointerId)
            ) {
              return;
            }
            event.preventDefault();
            try {
              event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              releasePointer(event.pointerId);
              return;
            }
            const interactionId = nextMixerInteractionId(strip.id);
            const gesture: LevelGesture = {
              pointerId: event.pointerId,
              rect: event.currentTarget.getBoundingClientRect(),
              // Expression events may be painting a transient local preview.
              // Cancellation must restore the authoritative prop, not promote
              // that transient preview into a committed backend value.
              initialLevel: clampMixerLevel(level),
              latestClientY: event.clientY,
              interactionId,
              sequence: 0,
              frameId: null,
            };
            gestureRef.current = gesture;
            markBrowserInteractionStart(interactionId, 'mixer-level');
            applyLatestPointer(gesture);
          }}
          onPointerMove={(event) => {
            const gesture = gestureRef.current;
            if (!gesture || gesture.pointerId !== event.pointerId) {
              return;
            }
            event.preventDefault();
            gesture.latestClientY = event.clientY;
            schedulePointerFrame(gesture);
          }}
          onPointerUp={(event) => finishGesture(event, false)}
          onPointerCancel={(event) => finishGesture(event, true)}
          onLostPointerCapture={(event) => finishGesture(event, true)}
        >
          <div
            className="pointer-events-none absolute inset-1 opacity-25"
            style={{
              background: LEVEL_METER_GRADIENT_VERTICAL,
              WebkitMaskImage: 'repeating-linear-gradient(to top, #000 0 calc(5% - 2px), transparent calc(5% - 2px) 5%)',
              maskImage: 'repeating-linear-gradient(to top, #000 0 calc(5% - 2px), transparent calc(5% - 2px) 5%)',
            }}
          />
          <div
            className="pointer-events-none absolute inset-1"
            style={{
              background: LEVEL_METER_GRADIENT_VERTICAL,
              clipPath: levelMeterClipPath(previewLevel, 'vertical'),
              willChange: 'clip-path',
              WebkitMaskImage: 'repeating-linear-gradient(to top, #000 0 calc(5% - 2px), transparent calc(5% - 2px) 5%)',
              maskImage: 'repeating-linear-gradient(to top, #000 0 calc(5% - 2px), transparent calc(5% - 2px) 5%)',
            }}
          />
        </div>
        {meter && (
          <SignalMeter
            source={meter.source}
            channel={meter.channel}
            active={meterActive}
            orientation="vertical"
            label={meter.label}
            className="w-7 shrink-0"
          />
        )}
      </div>

      <div className="text-center">
        <div className={`text-lg font-bold tabular-nums ${muted ? 'text-gray-500' : 'text-orange-400'}`}>
          {formatDisplayedDb(displayedDb)}
        </div>
        <div className="text-[12px] text-gray-500">dB</div>
      </div>
    </div>
  );
});

function formatDisplayedDb(dbValue: number): string {
  if (!Number.isFinite(dbValue)) {
    return '0.0';
  }
  const rounded = Math.round(dbValue * 10) / 10;
  return rounded > 0 ? `+${rounded.toFixed(1)}` : rounded.toFixed(1);
}

/** Runtime preset metadata is user-editable JSON, so do not trust its type at
 * the rendering boundary. A non-string label must never unmount the mixer. */
export function mixerDisplayText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function logMixerHardwareError(action: string, response?: { ok?: boolean; error?: string } | null): void {
  if (response?.ok) {
    return;
  }
  console.warn(`Mixer hardware ${action} failed${response?.error ? `: ${response.error}` : '.'}`);
}

function logMixerPersistenceError(action: string, response?: { ok?: boolean; error?: string } | null): void {
  if (response?.ok) {
    return;
  }
  console.warn(`Mixer ${action} failed${response?.error ? `: ${response.error}` : '.'}`);
}

function muteSendKey(strip: MixerStripDefinition): string {
  return strip.virtualLoop ? `virtual-loop-${strip.virtualLoop}` : strip.id;
}

function applyRuntimeStatusToChannels(channels: Channel[], runtimeMixer: unknown): Channel[] {
  if (!isRecord(runtimeMixer) || !Array.isArray(runtimeMixer.channels)) {
    return channels;
  }
  const runtimeByStripId = new Map<string, Record<string, unknown>>();
  runtimeMixer.channels.forEach((entry) => {
    if (isRecord(entry) && typeof entry.strip_id === 'string') {
      runtimeByStripId.set(entry.strip_id, entry);
    }
  });

  return channels.map((channel, index) => {
    const strip = MIXER_STRIPS[index];
    const runtime = runtimeByStripId.get(strip.id);
    if (!runtime || !strip.virtualLoop) {
      return channel;
    }
    const nextLevel = Number(runtime.level);
    const nextDb = Number(runtime.db);
    return {
      ...channel,
      level: Number.isFinite(nextLevel) ? clampMixerLevel(nextLevel) : channel.level,
      db: Number.isFinite(nextDb) ? nextDb : channel.db,
      mute: typeof runtime.mute === 'boolean' ? runtime.mute : channel.mute,
    };
  });
}

export function MixerPage({
  presetName,
  primaryText,
  secondaryText,
  channels: externalChannels,
  globalMuteEnabled: externalGlobalMuteEnabled,
  busBPhaseInvertEnabled: externalBusBPhaseInvertEnabled,
  busBForcedMuted = false,
  expressionAssignments: externalExpressionAssignments,
  virtualLoopAvailability,
  loadPersistedState,
  persistRuntimeState,
  saveWithPreset = false,
  onChange,
  onStateChange,
  onCommit,
  onSave,
  onClose,
}: MixerPageProps) {
  const [channels, setChannels] = useState<Channel[]>(() => normaliseMixerChannels(externalChannels));
  const [globalMuteEnabled, setGlobalMuteEnabled] = useState(Boolean(externalGlobalMuteEnabled));
  const [showBusBExplanation, setShowBusBExplanation] = useState(false);
  const [busBPhaseInvertEnabled, setBusBPhaseInvertEnabled] = useState(Boolean(externalBusBPhaseInvertEnabled));
  const [expressionAssignments, setExpressionAssignments] = useState<MixerExpressionAssignments>(() => (
    normaliseExpressionAssignments(
      externalExpressionAssignments,
      new Set(MIXER_STRIPS.map((strip) => strip.id)),
    )
  ));
  const [expressionDialogStripId, setExpressionDialogStripId] = useState<string | null>(null);
  const [virtualRelayStateKnown, setVirtualRelayStateKnown] = useState<Record<VirtualLoopId, boolean>>({
    1: externalChannels !== undefined,
    2: externalChannels !== undefined,
  });
  const [isClosing, setIsClosing] = useState(false);
  const [showExitPrompt, setShowExitPrompt] = useState(false);
  const closingRef = useRef(false);
  const apiClientRef = useRef<HoustonApi | null>(null);
  const levelSendTimersRef = useRef<Record<string, number>>({});
  const scheduledLevelSendRef = useRef<Record<string, number | undefined>>({});
  const lastLevelSendAtRef = useRef<Record<string, number>>({});
  const levelSendInFlightRef = useRef<Record<string, boolean>>({});
  const pendingLevelSendRef = useRef<Record<string, PendingLevelSend | undefined>>({});
  const levelPreviewTimersRef = useRef<Record<string, number>>({});
  const pendingLevelPreviewRef = useRef<Record<string, {
    level: number;
    interactionId: string;
    sequence: number;
  } | undefined>>({});
  const lastLevelPreviewAtRef = useRef<Record<string, number>>({});
  const activeLevelPointerRef = useRef<number | null>(null);
  const expressionLevelPreviewHandlersRef = useRef<Record<string, ((level: number) => void) | undefined>>({});
  const muteSendInFlightRef = useRef<Record<string, boolean>>({});
  const pendingMuteSendRef = useRef<Record<string, PendingMuteSend | undefined>>({});
  const virtualLoopToggleSequenceRef = useRef<Record<VirtualLoopId, number>>({ 1: 0, 2: 0 });
  const toggleSendTimersRef = useRef<Record<string, number>>({});
  const authoritativeSendCountRef = useRef(0);
  const mixerSaveTimerRef = useRef<number | null>(null);
  const pendingMixerSaveRef = useRef<{
    version: number;
    state: PersistedMixerState;
  } | null>(null);
  const mixerDirtyVersionRef = useRef(0);
  const mixerSavedVersionRef = useRef(0);
  const mixerSaveInFlightRef = useRef(false);
  const channelsRef = useRef<Channel[]>(channels);
  const initialStateRef = useRef<PersistedMixerState>({
    channels,
    globalMuteEnabled: Boolean(externalGlobalMuteEnabled),
    busBPhaseInvertEnabled: Boolean(externalBusBPhaseInvertEnabled),
    expressionAssignments,
  });
  const initialExternalChannelsRef = useRef<Channel[] | undefined>(externalChannels);
  const onChangeRef = useRef<typeof onChange>(onChange);
  const onStateChangeRef = useRef<typeof onStateChange>(onStateChange);
  const onCommitRef = useRef<typeof onCommit>(onCommit);
  const onSaveRef = useRef<typeof onSave>(onSave);
  const globalMuteEnabledRef = useRef(globalMuteEnabled);
  const busBPhaseInvertEnabledRef = useRef(busBPhaseInvertEnabled);
  const expressionAssignmentsRef = useRef(expressionAssignments);
  const shouldLoadPersistedState = loadPersistedState ?? externalChannels === undefined;
  const shouldPersistRuntimeState = persistRuntimeState ?? externalChannels === undefined;
  const shouldLoadRuntimeStatus = externalChannels === undefined;
  const isVirtualLoopAvailable = useCallback(
    (loop: VirtualLoopId) => virtualLoopAvailability?.[loop] !== false,
    [virtualLoopAvailability],
  );
  const enforceVirtualLoopAvailability = useCallback((source: Channel[]): Channel[] => {
    let next = source;
    if (!isVirtualLoopAvailable(1)) {
      next = updateVirtualLoopMuteInMixerChannels(next, 1, false);
    }
    if (!isVirtualLoopAvailable(2)) {
      next = updateVirtualLoopMuteInMixerChannels(next, 2, false);
    }
    return next;
  }, [isVirtualLoopAvailable]);

  const getApiClient = useCallback(async (): Promise<HoustonApi | null> => {
    if (apiClientRef.current) {
      return apiClientRef.current;
    }

    const api = await connectHoustonApi();
    apiClientRef.current = api;
    return api;
  }, []);

  const persistMixerState = useCallback(async (state: PersistedMixerState): Promise<boolean> => {
    if (!shouldPersistRuntimeState) {
      return true;
    }
    const api = await getApiClient();
    if (!api) {
      return false;
    }

    const response = await api.saveMixer(
      mixerPayloadFromState(state, { metadata: { runtime_mixer: true } }),
      MIXER_OBJECT_PATH,
      { progressIntent: 'silent' },
    );
    logMixerPersistenceError('save', response);
    return response.ok;
  }, [getApiClient, shouldPersistRuntimeState]);

  const areMixerControlQueuesIdle = useCallback(() => (
    activeLevelPointerRef.current === null
    && authoritativeSendCountRef.current === 0
    && Object.keys(levelSendTimersRef.current).length === 0
    && Object.keys(levelPreviewTimersRef.current).length === 0
    && !Object.values(levelSendInFlightRef.current).some(Boolean)
    && !Object.values(muteSendInFlightRef.current).some(Boolean)
    && !Object.values(scheduledLevelSendRef.current).some((value) => value !== undefined)
    && !Object.values(pendingLevelSendRef.current).some((value) => value !== undefined)
    && !Object.values(pendingLevelPreviewRef.current).some((value) => value !== undefined)
    && !Object.values(pendingMuteSendRef.current).some((value) => value !== undefined)
    && Object.keys(toggleSendTimersRef.current).length === 0
  ), []);

  const waitForMixerControlQueues = useCallback(async (): Promise<void> => {
    const deadline = Date.now() + 3000;
    while (!areMixerControlQueuesIdle()) {
      if (Date.now() >= deadline) {
        throw new Error('Mixer controls did not settle before save.');
      }
      await new Promise<void>((resolve) => window.setTimeout(resolve, 20));
    }
  }, [areMixerControlQueuesIdle]);

  const drainMixerPersist = useCallback(async function drainMixerPersistImpl(): Promise<void> {
    if (mixerSaveTimerRef.current !== null) {
      window.clearTimeout(mixerSaveTimerRef.current);
      mixerSaveTimerRef.current = null;
    }
    const pending = pendingMixerSaveRef.current;
    if (!pending || pending.version <= mixerSavedVersionRef.current || mixerSaveInFlightRef.current) {
      return;
    }
    if (!areMixerControlQueuesIdle()) {
      mixerSaveTimerRef.current = window.setTimeout(() => {
        mixerSaveTimerRef.current = null;
        void drainMixerPersistImpl();
      }, 50);
      return;
    }

    pendingMixerSaveRef.current = null;
    mixerSaveInFlightRef.current = true;
    let saved = false;
    try {
      saved = await persistMixerState(pending.state);
      if (saved) {
        mixerSavedVersionRef.current = Math.max(mixerSavedVersionRef.current, pending.version);
      } else {
        const newerPending = pendingMixerSaveRef.current;
        if (!newerPending || newerPending.version <= pending.version) {
          pendingMixerSaveRef.current = pending;
        }
      }
    } catch (error) {
      const newerPending = pendingMixerSaveRef.current;
      if (!newerPending || newerPending.version <= pending.version) {
        pendingMixerSaveRef.current = pending;
      }
      console.warn('Mixer persistence drain failed', error);
    } finally {
      mixerSaveInFlightRef.current = false;
      const nextPending = pendingMixerSaveRef.current;
      // A failed version remains dirty for the next commit/manual flush, but
      // is not retried forever in the background. A genuinely newer version
      // still gets one serialized attempt.
      if (nextPending && (saved || nextPending.version > pending.version)) {
        if (mixerSaveTimerRef.current !== null) {
          window.clearTimeout(mixerSaveTimerRef.current);
        }
        mixerSaveTimerRef.current = window.setTimeout(() => {
          mixerSaveTimerRef.current = null;
          void drainMixerPersistImpl();
        }, 0);
      }
    }
  }, [areMixerControlQueuesIdle, persistMixerState]);

  const scheduleMixerPersist = useCallback((state: PersistedMixerState) => {
    if (!shouldPersistRuntimeState) {
      return;
    }
    mixerDirtyVersionRef.current += 1;
    pendingMixerSaveRef.current = {
      version: mixerDirtyVersionRef.current,
      state,
    };
    if (mixerSaveTimerRef.current !== null) {
      window.clearTimeout(mixerSaveTimerRef.current);
    }

    mixerSaveTimerRef.current = window.setTimeout(() => {
      mixerSaveTimerRef.current = null;
      void drainMixerPersist();
    }, MIXER_SAVE_DEBOUNCE_MS);
  }, [drainMixerPersist, shouldPersistRuntimeState]);

  const emitStateChange = useCallback((state: PersistedMixerState, change: MixerCommitMeta) => {
    if (onCommitRef.current) {
      onCommitRef.current(state, change);
      return;
    }
    onChangeRef.current?.(state.channels);
    onStateChangeRef.current?.(state);
  }, []);

  const commitChannels = useCallback((
    producer: (previous: Channel[]) => Channel[],
    change: MixerCommitMeta,
  ) => {
    const previous = channelsRef.current;
    const next = producer(previous);
    if (next === previous) {
      return;
    }
    channelsRef.current = next;
    setChannels(next);
    const nextState = {
      channels: next,
      globalMuteEnabled: globalMuteEnabledRef.current,
      busBPhaseInvertEnabled: busBPhaseInvertEnabledRef.current,
      expressionAssignments: expressionAssignmentsRef.current,
    };
    emitStateChange(nextState, change);
    scheduleMixerPersist(nextState);
  }, [emitStateChange, scheduleMixerPersist]);

  const assignExpressionPedal = useCallback((
    stripId: string,
    pedal: PresetExpressionPedal | null,
  ) => {
    const nextAssignments = { ...expressionAssignmentsRef.current };
    if (pedal === null) {
      delete nextAssignments[stripId];
    } else {
      nextAssignments[stripId] = pedal;
    }
    expressionAssignmentsRef.current = nextAssignments;
    setExpressionAssignments(nextAssignments);
    const nextState: PersistedMixerState = {
      channels: channelsRef.current,
      globalMuteEnabled: globalMuteEnabledRef.current,
      busBPhaseInvertEnabled: busBPhaseInvertEnabledRef.current,
      expressionAssignments: nextAssignments,
    };
    emitStateChange(nextState, { kind: 'expression', stripId });
    scheduleMixerPersist(nextState);
    void getApiClient()
      .then((api) => api?.setRuntimeExpressionAssignments(undefined, nextAssignments))
      .catch((error) => console.warn('Mixer expression assignment sync failed', error));
  }, [emitStateChange, getApiClient, scheduleMixerPersist]);

  const sendMixerLevel = useCallback(async function sendMixerLevelImpl(
    strip: MixerStripDefinition,
    level: number,
    force = false,
    interactionId?: string,
    sequence?: number,
  ) {
    const timerKey = strip.id;
    if (levelSendInFlightRef.current[timerKey]) {
      const pending = pendingLevelSendRef.current[timerKey];
      pendingLevelSendRef.current[timerKey] = {
        level: clampMixerLevel(level),
        force: force || Boolean(pending?.force),
        interactionId,
        sequence,
      };
      return;
    }

    levelSendInFlightRef.current[timerKey] = true;
    authoritativeSendCountRef.current += 1;
    try {
      const api = await getApiClient();
      if (!api) {
        return;
      }

      const sentLevel = clampMixerLevel(level);
      const response = await api.setMixerStripLevel(strip.id, sentLevel, interactionId, sequence);
      logMixerHardwareError('level update', response);
    } finally {
      authoritativeSendCountRef.current = Math.max(0, authoritativeSendCountRef.current - 1);
      levelSendInFlightRef.current[timerKey] = false;
      const pendingLevel = pendingLevelSendRef.current[timerKey];
      delete pendingLevelSendRef.current[timerKey];
      if (
        pendingLevel !== undefined
        && (pendingLevel.force || pendingLevel.level !== clampMixerLevel(level))
      ) {
        void sendMixerLevelImpl(
          strip,
          pendingLevel.level,
          pendingLevel.force,
          pendingLevel.interactionId,
          pendingLevel.sequence,
        );
      }
    }
  }, [getApiClient]);

  const sendMixerLevelPreview = useCallback((
    strip: MixerStripDefinition,
    level: number,
    interactionId: string,
    sequence: number,
  ) => {
    const dispatch = (api: HoustonApi | null) => {
      api?.previewMixerStripLevel(strip.id, clampMixerLevel(level), interactionId, sequence);
    };
    if (apiClientRef.current) {
      dispatch(apiClientRef.current);
      return;
    }
    // Only the cold first preview waits for client construction; steady-state
    // previews use the synchronous id-less notification path above.
    void getApiClient().then(dispatch).catch(() => undefined);
  }, [getApiClient]);

  const scheduleMixerLevelPreview = useCallback((
    strip: MixerStripDefinition,
    level: number,
    interactionId: string,
    sequence: number,
  ) => {
    const key = strip.id;
    const pending = { level: clampMixerLevel(level), interactionId, sequence };
    pendingLevelPreviewRef.current[key] = pending;
    const now = window.performance.now();
    const elapsed = now - (lastLevelPreviewAtRef.current[key] ?? Number.NEGATIVE_INFINITY);

    const dispatchPending = () => {
      const next = pendingLevelPreviewRef.current[key];
      delete pendingLevelPreviewRef.current[key];
      delete levelPreviewTimersRef.current[key];
      if (!next) {
        return;
      }
      lastLevelPreviewAtRef.current[key] = window.performance.now();
      void sendMixerLevelPreview(strip, next.level, next.interactionId, next.sequence);
    };

    if (elapsed >= MIXER_LEVEL_PREVIEW_INTERVAL_MS) {
      const timer = levelPreviewTimersRef.current[key];
      if (timer) {
        window.clearTimeout(timer);
      }
      dispatchPending();
      return;
    }
    if (!levelPreviewTimersRef.current[key]) {
      levelPreviewTimersRef.current[key] = window.setTimeout(
        dispatchPending,
        Math.max(0, MIXER_LEVEL_PREVIEW_INTERVAL_MS - elapsed),
      );
    }
  }, [sendMixerLevelPreview]);

  const clearMixerLevelPreview = useCallback((stripId: string) => {
    const timer = levelPreviewTimersRef.current[stripId];
    if (timer) {
      window.clearTimeout(timer);
      delete levelPreviewTimersRef.current[stripId];
    }
    delete pendingLevelPreviewRef.current[stripId];
  }, []);

  const scheduleMixerLevelSend = useCallback((strip: MixerStripDefinition, level: number, immediate = false) => {
    const timerKey = strip.id;
    const existingTimer = levelSendTimersRef.current[timerKey];
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      delete levelSendTimersRef.current[timerKey];
    }

    const nextLevel = clampMixerLevel(level);
    if (strip.type === 'bus') {
      const now = window.performance.now();
      const lastSentAt = lastLevelSendAtRef.current[timerKey];
      const elapsed = lastSentAt === undefined ? Number.POSITIVE_INFINITY : now - lastSentAt;
      if (immediate || elapsed >= FIRMWARE_LEVEL_SEND_THROTTLE_MS) {
        scheduledLevelSendRef.current[timerKey] = undefined;
        lastLevelSendAtRef.current[timerKey] = now;
        void sendMixerLevel(strip, nextLevel);
        return;
      }

      scheduledLevelSendRef.current[timerKey] = nextLevel;
      levelSendTimersRef.current[timerKey] = window.setTimeout(() => {
        delete levelSendTimersRef.current[timerKey];
        const scheduledLevel = scheduledLevelSendRef.current[timerKey];
        scheduledLevelSendRef.current[timerKey] = undefined;
        lastLevelSendAtRef.current[timerKey] = window.performance.now();
        void sendMixerLevel(strip, scheduledLevel ?? nextLevel);
      }, Math.max(0, FIRMWARE_LEVEL_SEND_THROTTLE_MS - elapsed));
      return;
    }

    const delay = ENGINE_LEVEL_SEND_DEBOUNCE_MS;
    levelSendTimersRef.current[timerKey] = window.setTimeout(() => {
      delete levelSendTimersRef.current[timerKey];
      void sendMixerLevel(strip, nextLevel, true);
    }, immediate ? 0 : delay);
  }, [sendMixerLevel]);

  const scheduleFirmwareToggle = useCallback((key: string, work: () => Promise<void>) => {
    const existingTimer = toggleSendTimersRef.current[key];
    if (existingTimer) {
      window.clearTimeout(existingTimer);
    }

    toggleSendTimersRef.current[key] = window.setTimeout(() => {
      delete toggleSendTimersRef.current[key];
      authoritativeSendCountRef.current += 1;
      void work().finally(() => {
        authoritativeSendCountRef.current = Math.max(0, authoritativeSendCountRef.current - 1);
      });
    }, MIXER_TOGGLE_SEND_DEBOUNCE_MS);
  }, []);

  const sendMixerMute = useCallback(async function sendMixerMuteImpl(
    strip: MixerStripDefinition,
    muted: boolean,
    level: number,
  ): Promise<HoustonApiResponse | null> {
    if (strip.virtualLoop) {
      authoritativeSendCountRef.current += 1;
      let response: HoustonApiResponse | null = null;
      try {
        const api = await getApiClient();
        if (!api) {
          return null;
        }

        response = await api.setMixerStripMute(strip.id, muted, level);
        logMixerHardwareError('mute update', response);
      } finally {
        authoritativeSendCountRef.current = Math.max(0, authoritativeSendCountRef.current - 1);
      }
      return response;
    }

    const timerKey = muteSendKey(strip);
    const sentMuted = Boolean(muted);
    const sentLevel = clampMixerLevel(level);
    if (muteSendInFlightRef.current[timerKey]) {
      pendingMuteSendRef.current[timerKey] = { strip, muted: sentMuted, level: sentLevel };
      return null;
    }

    muteSendInFlightRef.current[timerKey] = true;
    authoritativeSendCountRef.current += 1;
    let responseOk = false;
    let response: HoustonApiResponse | null = null;
    try {
      const api = await getApiClient();
      if (!api) {
        return null;
      }

      response = await api.setMixerStripMute(strip.id, sentMuted, sentLevel);
      responseOk = Boolean(response.ok);
      logMixerHardwareError('mute update', response);
    } finally {
      authoritativeSendCountRef.current = Math.max(0, authoritativeSendCountRef.current - 1);
      muteSendInFlightRef.current[timerKey] = false;
      const pendingMute = pendingMuteSendRef.current[timerKey];
      delete pendingMuteSendRef.current[timerKey];
      if (
        pendingMute &&
        (!responseOk ||
          pendingMute.muted !== sentMuted ||
          pendingMute.level !== sentLevel ||
          pendingMute.strip.id !== strip.id)
      ) {
        void sendMixerMuteImpl(pendingMute.strip, pendingMute.muted, pendingMute.level);
      }
    }
    return response;
  }, [getApiClient]);

  const sendMixerSolo = useCallback(async (strip: MixerStripDefinition, enabled: boolean, level: number) => {
    authoritativeSendCountRef.current += 1;
    try {
      const api = await getApiClient();
      if (!api) {
        return;
      }

      const response = await api.setMixerStripSolo(strip.id, enabled, level);
      logMixerHardwareError('solo update', response);
    } finally {
      authoritativeSendCountRef.current = Math.max(0, authoritativeSendCountRef.current - 1);
    }
  }, [getApiClient]);

  useEffect(() => {
    channelsRef.current = channels;
  }, [channels]);

  useEffect(() => {
    if (externalChannels === undefined) {
      return;
    }
    // AppShell echoes the exact committed array back as its authoritative
    // context. The mixer already owns that snapshot, so do not normalise and
    // render it a second time after every pointer-up.
    if (externalChannels === channelsRef.current) {
      return;
    }
    const nextChannels = enforceVirtualLoopAvailability(normaliseMixerChannels(externalChannels));
    channelsRef.current = nextChannels;
    setChannels(nextChannels);
    setVirtualRelayStateKnown({ 1: true, 2: true });
  }, [enforceVirtualLoopAvailability, externalChannels]);

  useEffect(() => {
    if (typeof externalGlobalMuteEnabled !== 'boolean') {
      return;
    }
    globalMuteEnabledRef.current = externalGlobalMuteEnabled;
    setGlobalMuteEnabled(externalGlobalMuteEnabled);
  }, [externalGlobalMuteEnabled]);

  useEffect(() => {
    if (typeof externalBusBPhaseInvertEnabled !== 'boolean') {
      return;
    }
    busBPhaseInvertEnabledRef.current = externalBusBPhaseInvertEnabled;
    setBusBPhaseInvertEnabled(externalBusBPhaseInvertEnabled);
  }, [externalBusBPhaseInvertEnabled]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onStateChangeRef.current = onStateChange;
  }, [onStateChange]);

  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  useEffect(() => {
    globalMuteEnabledRef.current = globalMuteEnabled;
  }, [globalMuteEnabled]);

  useEffect(() => {
    busBPhaseInvertEnabledRef.current = busBPhaseInvertEnabled;
  }, [busBPhaseInvertEnabled]);

  useEffect(() => {
    if (externalExpressionAssignments === undefined) {
      return;
    }
    const nextAssignments = normaliseExpressionAssignments(
      externalExpressionAssignments,
      new Set(MIXER_STRIPS.map((strip) => strip.id)),
    );
    expressionAssignmentsRef.current = nextAssignments;
    setExpressionAssignments(nextAssignments);
  }, [externalExpressionAssignments]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const api = await getApiClient();
      if (!api || cancelled) {
        return;
      }

      let nextChannels = channelsRef.current;
      if (shouldLoadPersistedState) {
        const response = await api.loadMixer(MIXER_OBJECT_PATH);
        if (!cancelled && response.ok) {
          const mixer = isRecord(response.mixer) ? response.mixer : {};
          const loadedMixerState = mixerStateFromPayload(mixer);
          const mixerChannels = Array.isArray(mixer.channels) ? normaliseMixerChannels(mixer.channels) : null;
          if (mixerChannels && initialExternalChannelsRef.current === undefined) {
            nextChannels = mixerChannels;
          }

          const nextGlobalMute = typeof mixer.global_mute === 'boolean' ? mixer.global_mute : false;
          const metadata = isRecord(mixer.metadata) ? mixer.metadata : {};
          const nextPhaseState =
            typeof metadata.bus_b_phase_invert === 'boolean'
              ? metadata.bus_b_phase_invert
              : mixerChannels
                ? hasBusBPhaseInvert(initialExternalChannelsRef.current === undefined ? mixerChannels : channelsRef.current)
                : hasBusBPhaseInvert(channelsRef.current);

          globalMuteEnabledRef.current = nextGlobalMute;
          busBPhaseInvertEnabledRef.current = nextPhaseState;
          setGlobalMuteEnabled(nextGlobalMute);
          setBusBPhaseInvertEnabled(nextPhaseState);
          expressionAssignmentsRef.current = loadedMixerState.expressionAssignments;
          setExpressionAssignments(loadedMixerState.expressionAssignments);
        }
      }

      if (shouldLoadRuntimeStatus) {
        const runtimeStatus = await api.getMixerRuntimeStatus();
        if (cancelled) {
          return;
        }
        if (runtimeStatus.ok) {
          nextChannels = applyRuntimeStatusToChannels(nextChannels, runtimeStatus.mixer);
          const mixer = isRecord(runtimeStatus.mixer) ? runtimeStatus.mixer : {};
          if (
            typeof mixer.virtualLoop1Enabled === 'boolean'
            && typeof mixer.virtualLoop2Enabled === 'boolean'
          ) {
            setVirtualRelayStateKnown({ 1: true, 2: true });
          }
          if (typeof mixer.globalMute === 'boolean') {
            globalMuteEnabledRef.current = mixer.globalMute;
            setGlobalMuteEnabled(mixer.globalMute);
          }
          if (typeof mixer.busBPhaseInvert === 'boolean') {
            busBPhaseInvertEnabledRef.current = mixer.busBPhaseInvert;
            setBusBPhaseInvertEnabled(mixer.busBPhaseInvert);
          }
        }
      }

      channelsRef.current = nextChannels;
      setChannels(nextChannels);
      if (initialExternalChannelsRef.current === undefined) {
        initialStateRef.current = {
          channels: nextChannels,
          globalMuteEnabled: globalMuteEnabledRef.current,
          busBPhaseInvertEnabled: busBPhaseInvertEnabledRef.current,
          expressionAssignments: expressionAssignmentsRef.current,
        };
      }
      emitStateChange({
        channels: nextChannels,
        globalMuteEnabled: globalMuteEnabledRef.current,
        busBPhaseInvertEnabled: busBPhaseInvertEnabledRef.current,
        expressionAssignments: expressionAssignmentsRef.current,
      }, { kind: 'load' });
    })();

    return () => {
      cancelled = true;
    };
  }, [emitStateChange, getApiClient, shouldLoadPersistedState, shouldLoadRuntimeStatus]);

  useEffect(() => (
    () => {
      for (const timer of Object.values(levelSendTimersRef.current)) {
        window.clearTimeout(timer);
      }
      for (const timer of Object.values(levelPreviewTimersRef.current)) {
        window.clearTimeout(timer);
      }
      for (const timer of Object.values(toggleSendTimersRef.current)) {
        window.clearTimeout(timer);
      }
      levelSendTimersRef.current = {};
      scheduledLevelSendRef.current = {};
      levelPreviewTimersRef.current = {};
      pendingLevelPreviewRef.current = {};
      toggleSendTimersRef.current = {};
      pendingMuteSendRef.current = {};
    }
  ), []);

  useEffect(() => (
    () => {
      if (mixerSaveTimerRef.current !== null) {
        window.clearTimeout(mixerSaveTimerRef.current);
        mixerSaveTimerRef.current = null;
      }
      const pendingState = pendingMixerSaveRef.current;
      pendingMixerSaveRef.current = null;
      if (pendingState) {
        // Give acknowledged controls a bounded window to drain after the view
        // closes. If the backend remains stuck, audio/control work wins and
        // this best-effort persistence flush is dropped.
        let attemptsRemaining = 40;
        const flushWhenIdle = () => {
          if (!mixerSaveInFlightRef.current && areMixerControlQueuesIdle()) {
            void persistMixerState(pendingState.state).then((saved) => {
              if (saved) {
                mixerSavedVersionRef.current = Math.max(
                  mixerSavedVersionRef.current,
                  pendingState.version,
                );
              }
            });
            return;
          }
          attemptsRemaining -= 1;
          if (attemptsRemaining > 0) {
            window.setTimeout(flushWhenIdle, 50);
          }
        };
        flushWhenIdle();
      }
    }
  ), [areMixerControlQueuesIdle, persistMixerState]);

  const updateLevelAtIndex = useCallback((index: number, level: number) => {
    const strip = MIXER_STRIPS[index];
    if (!strip || (busBForcedMuted && strip.bus === 'BUSB')) {
      return;
    }

    const nextLevel = clampMixerLevel(level);
    const nextDb = levelToStripDb(strip, nextLevel);
    const current = channelsRef.current[index];
    if (current?.level === nextLevel && current?.db === nextDb) {
      return;
    }
    commitChannels((prev) => prev.map((channel, channelIndex) => (
      channelIndex === index ? { ...channel, level: nextLevel, db: nextDb } : channel
    )), { kind: 'level', stripId: strip.id });
    scheduleMixerLevelSend(strip, nextLevel);
  }, [busBForcedMuted, commitChannels, scheduleMixerLevelSend]);

  const registerExpressionLevelPreview = useCallback((
    stripId: string,
    handler: ((level: number) => void) | null,
  ) => {
    if (handler) {
      expressionLevelPreviewHandlersRef.current[stripId] = handler;
      return;
    }
    delete expressionLevelPreviewHandlersRef.current[stripId];
  }, []);

  const claimLevelPointer = useCallback((pointerId: number): boolean => {
    if (activeLevelPointerRef.current !== null) {
      return false;
    }
    activeLevelPointerRef.current = pointerId;
    return true;
  }, []);

  const releaseLevelPointer = useCallback((pointerId: number) => {
    if (activeLevelPointerRef.current === pointerId) {
      activeLevelPointerRef.current = null;
    }
  }, []);

  const previewLevel = useCallback((
    strip: MixerStripDefinition,
    level: number,
    interactionId: string,
    sequence: number,
  ) => {
    scheduleMixerLevelPreview(strip, level, interactionId, sequence);
  }, [scheduleMixerLevelPreview]);

  const finishLevelGesture = useCallback((
    strip: MixerStripDefinition,
    level: number,
    cancelled: boolean,
    interactionId: string,
    sequence: number,
  ) => {
    clearMixerLevelPreview(strip.id);
    const scheduledCommit = levelSendTimersRef.current[strip.id];
    if (scheduledCommit) {
      window.clearTimeout(scheduledCommit);
      delete levelSendTimersRef.current[strip.id];
    }
    scheduledLevelSendRef.current[strip.id] = undefined;
    const nextLevel = clampMixerLevel(level);
    if (cancelled) {
      // A best-effort preview may already be audible. Restore the authoritative
      // value without publishing or persisting a cancelled UI gesture.
      void sendMixerLevel(strip, nextLevel, true, interactionId, sequence);
      return;
    }

    const nextDb = levelToStripDb(strip, nextLevel);
    const current = channelsRef.current[strip.sourceIndex];
    if (current?.level !== nextLevel || current?.db !== nextDb) {
      commitChannels((previous) => previous.map((channel, channelIndex) => (
        channelIndex === strip.sourceIndex
          ? { ...channel, level: nextLevel, db: nextDb }
          : channel
      )), { kind: 'level', stripId: strip.id });
    }
    void sendMixerLevel(strip, nextLevel, true, interactionId, sequence);
  }, [clearMixerLevelPreview, commitChannels, sendMixerLevel]);

  const toggleGlobalMute = useCallback(() => {
    const nextMuteState = !globalMuteEnabled;
    globalMuteEnabledRef.current = nextMuteState;
    setGlobalMuteEnabled(nextMuteState);
    const nextState = {
      channels: channelsRef.current,
      globalMuteEnabled: nextMuteState,
      busBPhaseInvertEnabled: busBPhaseInvertEnabledRef.current,
      expressionAssignments: expressionAssignmentsRef.current,
    };
    emitStateChange(nextState, { kind: 'global-mute' });
    scheduleMixerPersist(nextState);
    scheduleFirmwareToggle('global-mute', async () => {
      const api = await getApiClient();
      const response = await api?.setMixerGlobalMute(nextMuteState);
      logMixerHardwareError('global mute update', response);
    });
  }, [emitStateChange, globalMuteEnabled, getApiClient, scheduleFirmwareToggle, scheduleMixerPersist]);

  const toggleBusBPhaseInvert = useCallback(() => {
    if (busBForcedMuted) {
      return;
    }
    const nextPhaseState = !busBPhaseInvertEnabled;
    busBPhaseInvertEnabledRef.current = nextPhaseState;
    setBusBPhaseInvertEnabled(nextPhaseState);
    commitChannels((prev) => prev.map((channel) => (
      channel.bus === 'BUSB' ? { ...channel, phase: nextPhaseState } : channel
    )), { kind: 'phase' });
    scheduleFirmwareToggle('bus-b-phase', async () => {
      const api = await getApiClient();
      const response = await api?.setMixerBusBPhaseInvert(nextPhaseState);
      logMixerHardwareError('phase update', response);
    });
  }, [busBForcedMuted, busBPhaseInvertEnabled, commitChannels, getApiClient, scheduleFirmwareToggle]);

  const toggleChannelMute = useCallback((strip: MixerStripDefinition, index: number) => {
    if (busBForcedMuted && strip.bus === 'BUSB') {
      setShowBusBExplanation(true);
      return;
    }
    const targetIndices = targetIndicesForMixerStrip(strip);
    const current = channels[index];
    const nextMuted = !current?.mute;
    const nextLevel = current?.level ?? 0;
    const loop = strip.virtualLoop;
    const previousEnabled = loop
      ? virtualLoopEnabledFromMixerChannels(channelsRef.current, loop)
      : null;
    if (strip.virtualLoop && !isVirtualLoopAvailable(strip.virtualLoop) && !nextMuted) {
      return;
    }

    commitChannels((prev) => (
      prev.map((channel, channelIndex) => (
        targetIndices.includes(channelIndex) ? { ...channel, mute: nextMuted, solo: false } : channel
      ))
    ), { kind: 'mute', stripId: strip.id });
    if (!strip.virtualLoop) {
      void sendMixerMute(strip, nextMuted, nextLevel);
      return;
    }

    const requestedEnabled = !nextMuted;
    const sequence = virtualLoopToggleSequenceRef.current[loop] + 1;
    virtualLoopToggleSequenceRef.current[loop] = sequence;

    const commitRelayState = (enabled: boolean) => {
      commitChannels((previous) => {
        const alreadyMatches = MIXER_STRIPS
          .filter((candidate) => candidate.virtualLoop === loop)
          .every((candidate) => Boolean(previous[candidate.sourceIndex]?.mute) === !enabled);
        return alreadyMatches
          ? previous
          : updateVirtualLoopMuteInMixerChannels(previous, loop, enabled);
      }, { kind: 'mute', stripId: strip.id });
    };

    void (async () => {
      let confirmedEnabled: boolean | null = null;
      try {
        const response = await sendMixerMute(strip, nextMuted, nextLevel);
        if (response?.ok) {
          // A successful runtime mute response contains a firmware-coordinator
          // acknowledgement, not a software-mixer mute acknowledgement.
          confirmedEnabled = virtualLoopEnabledFromFirmwarePayload(response.firmware, loop)
            ?? requestedEnabled;
          setVirtualRelayStateKnown((current) => ({ ...current, [loop]: true }));
        }
      } catch (error) {
        console.warn(
          `Virtual Loop ${loop} mixer bypass sync failed`,
          error instanceof Error ? error.message : error,
        );
      }

      if (virtualLoopToggleSequenceRef.current[loop] !== sequence) {
        return;
      }
      if (confirmedEnabled === null) {
        try {
          const api = await getApiClient();
          const status = await api?.getMixerRuntimeStatus();
          const runtimeMixer = status?.ok && isRecord(status.mixer) ? status.mixer : null;
          const runtimeEnabled = runtimeMixer?.[`virtualLoop${loop}Enabled`];
          if (typeof runtimeEnabled === 'boolean') {
            confirmedEnabled = runtimeEnabled;
            setVirtualRelayStateKnown((current) => ({ ...current, [loop]: true }));
          }
        } catch {
          // Roll back below when neither the command nor runtime status can
          // establish what the relay actually acknowledged.
        }
      }
      if (virtualLoopToggleSequenceRef.current[loop] === sequence) {
        commitRelayState(confirmedEnabled ?? previousEnabled ?? false);
      }
    })();
  }, [busBForcedMuted, channels, commitChannels, getApiClient, isVirtualLoopAvailable, sendMixerMute]);

  const toggleChannelSolo = useCallback((strip: MixerStripDefinition, index: number) => {
    if (busBForcedMuted && strip.bus === 'BUSB') {
      return;
    }
    if (!strip.bus) {
      return;
    }
    const current = channels[index];
    const nextSolo = !current?.solo;
    const nextLevel = current?.level ?? 0;
    const otherBus = strip.bus === 'BUSA' ? 'BUSB' : 'BUSA';

    commitChannels((prev) => prev.map((channel) => ({
      ...channel,
      mute: channel.bus === otherBus ? nextSolo : channel.mute,
      solo: channel.bus === strip.bus ? nextSolo : false,
    })), { kind: 'solo', stripId: strip.id });
    void sendMixerSolo(strip, nextSolo, nextLevel);
  }, [busBForcedMuted, channels, commitChannels, sendMixerSolo]);

  const finishMixerClose = useCallback(async () => {
    if (closingRef.current) {
      return;
    }
    closingRef.current = true;
    setIsClosing(true);
    if (mixerSaveTimerRef.current !== null) {
      window.clearTimeout(mixerSaveTimerRef.current);
      mixerSaveTimerRef.current = null;
    }
    try {
      if (!areMixerControlQueuesIdle()) {
        await waitForMixerControlQueues();
      }
      // Editor commits already live in the preset draft. Let pending hardware
      // updates finish before unmounting the controls that scheduled them.
      if (saveWithPreset) {
        onClose?.();
        return;
      }
      const state = pendingMixerSaveRef.current?.state ?? {
        channels: channelsRef.current,
        globalMuteEnabled: globalMuteEnabledRef.current,
        busBPhaseInvertEnabled: busBPhaseInvertEnabledRef.current,
        expressionAssignments: expressionAssignmentsRef.current,
      };
      pendingMixerSaveRef.current = null;
      const saveHandler = onSaveRef.current;
      if (saveHandler) {
        await saveHandler(state);
      } else if (!await persistMixerState(state)) {
        throw new Error('Unable to persist mixer state.');
      }
      onClose?.();
    } catch (error) {
      console.warn('Mixer save failed', error);
      closingRef.current = false;
      setIsClosing(false);
    }
  }, [areMixerControlQueuesIdle, onClose, persistMixerState, saveWithPreset, waitForMixerControlQueues]);

  const requestMixerClose = useCallback(() => {
    if (saveWithPreset) {
      void finishMixerClose();
      return;
    }
    const opening = initialStateRef.current;
    const changed = opening.globalMuteEnabled !== globalMuteEnabledRef.current
      || opening.busBPhaseInvertEnabled !== busBPhaseInvertEnabledRef.current
      || MIXER_STRIPS.some((strip) => {
        const before = opening.channels[strip.sourceIndex];
        const current = channelsRef.current[strip.sourceIndex];
        return before?.level !== current?.level
          || Boolean(before?.mute) !== Boolean(current?.mute)
          || Boolean(before?.solo) !== Boolean(current?.solo)
          || (opening.expressionAssignments?.[strip.id] ?? null)
            !== (expressionAssignmentsRef.current?.[strip.id] ?? null);
      });
    if (changed) setShowExitPrompt(true);
    else onClose?.();
  }, [finishMixerClose, onClose, saveWithPreset]);

  const discardMixerAndClose = useCallback(async () => {
    if (closingRef.current) {
      return;
    }
    closingRef.current = true;
    setIsClosing(true);

    if (mixerSaveTimerRef.current !== null) {
      window.clearTimeout(mixerSaveTimerRef.current);
      mixerSaveTimerRef.current = null;
    }
    pendingMixerSaveRef.current = null;
    for (const timer of Object.values(levelSendTimersRef.current)) {
      window.clearTimeout(timer);
    }
    for (const timer of Object.values(levelPreviewTimersRef.current)) {
      window.clearTimeout(timer);
    }
    for (const timer of Object.values(toggleSendTimersRef.current)) {
      window.clearTimeout(timer);
    }
    levelSendTimersRef.current = {};
    scheduledLevelSendRef.current = {};
    levelPreviewTimersRef.current = {};
    pendingLevelPreviewRef.current = {};
    toggleSendTimersRef.current = {};

    const openingState = initialStateRef.current;
    const currentState = {
      channels: channelsRef.current,
      globalMuteEnabled: globalMuteEnabledRef.current,
      busBPhaseInvertEnabled: busBPhaseInvertEnabledRef.current,
      expressionAssignments: expressionAssignmentsRef.current,
    };

    try {
      // Let an already-issued control command settle before restoring the
      // opening snapshot, otherwise its late acknowledgement can win the race.
      for (let attempts = 0; attempts < 40 && authoritativeSendCountRef.current > 0; attempts += 1) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 25));
      }

      const api = await getApiClient();
      if (api) {
        if (JSON.stringify(currentState.expressionAssignments) !== JSON.stringify(openingState.expressionAssignments)) {
          await api.setRuntimeExpressionAssignments(undefined, openingState.expressionAssignments);
        }
        for (const strip of MIXER_STRIPS) {
          const before = currentState.channels[strip.sourceIndex];
          const opening = openingState.channels[strip.sourceIndex];
          if (!opening) {
            continue;
          }
          if (before?.level !== opening.level || before?.db !== opening.db) {
            await api.setMixerStripLevel(strip.id, opening.level);
          }
        }

        const restoredVirtualLoops = new Set<VirtualLoopId>();
        for (const strip of MIXER_STRIPS) {
          if (strip.virtualLoop && restoredVirtualLoops.has(strip.virtualLoop)) {
            continue;
          }
          const before = currentState.channels[strip.sourceIndex];
          const opening = openingState.channels[strip.sourceIndex];
          if (opening && before?.mute !== opening.mute) {
            await api.setMixerStripMute(strip.id, opening.mute, opening.level);
          }
          if (strip.virtualLoop) {
            restoredVirtualLoops.add(strip.virtualLoop);
          }
        }

        const currentSolo = MIXER_STRIPS.find((strip) => currentState.channels[strip.sourceIndex]?.solo);
        const openingSolo = MIXER_STRIPS.find((strip) => openingState.channels[strip.sourceIndex]?.solo);
        if (currentSolo?.id !== openingSolo?.id) {
          if (currentSolo) {
            const channel = currentState.channels[currentSolo.sourceIndex];
            await api.setMixerStripSolo(currentSolo.id, false, channel?.level ?? 0);
          }
          if (openingSolo) {
            const channel = openingState.channels[openingSolo.sourceIndex];
            await api.setMixerStripSolo(openingSolo.id, true, channel?.level ?? 0);
          }
        }
        if (currentState.globalMuteEnabled !== openingState.globalMuteEnabled) {
          await api.setMixerGlobalMute(openingState.globalMuteEnabled);
        }
        if (currentState.busBPhaseInvertEnabled !== openingState.busBPhaseInvertEnabled) {
          await api.setMixerBusBPhaseInvert(openingState.busBPhaseInvertEnabled);
        }
      }

      if (shouldPersistRuntimeState) {
        await persistMixerState(openingState);
      }
      channelsRef.current = openingState.channels;
      globalMuteEnabledRef.current = openingState.globalMuteEnabled;
      busBPhaseInvertEnabledRef.current = openingState.busBPhaseInvertEnabled;
      expressionAssignmentsRef.current = openingState.expressionAssignments;
      setExpressionAssignments(openingState.expressionAssignments);
      emitStateChange(openingState, { kind: 'load' });
      onClose?.();
    } catch (error) {
      console.warn('Mixer discard failed', error);
      closingRef.current = false;
      setIsClosing(false);
    }
  }, [emitStateChange, getApiClient, onClose, persistMixerState, shouldPersistRuntimeState]);

  // A mixer is always scoped to its preset, so keep that name as the
  // prominent label even when the surrounding view also supplies a tag.
  const centerPrimaryText = mixerDisplayText(presetName) || mixerDisplayText(primaryText) || 'Mixer';
  const centerSecondaryText = mixerDisplayText(secondaryText) || 'Runtime controls';
  const footswitchItems = useMemo<FootswitchNavItem[]>(() => (
    MIXER_STRIPS.map((strip, index) => ({
      id: `mixer-strip-${strip.id}`,
      row: 0,
      col: index,
      label: strip.title,
      selectEntersFineMode: true,
      incrementLabel: 'Level +',
      decrementLabel: 'Level -',
      fineLeftLabel: 'Prev',
      fineRightLabel: 'Next',
      onIncrement: () => updateLevelAtIndex(strip.sourceIndex, (channelsRef.current[strip.sourceIndex]?.level ?? 0) + 1),
      onDecrement: () => updateLevelAtIndex(strip.sourceIndex, (channelsRef.current[strip.sourceIndex]?.level ?? 0) - 1),
      onExpressionPreview: (value) => {
        if (busBForcedMuted && strip.bus === 'BUSB') {
          return;
        }
        expressionLevelPreviewHandlersRef.current[strip.id]?.(Math.round((value / 127) * 100));
      },
      onExpressionAudiblePreview: (value, _event, interaction) => {
        if (busBForcedMuted && strip.bus === 'BUSB') {
          return;
        }
        sendMixerLevelPreview(
          strip,
          Math.round((value / 127) * 100),
          interaction.interactionId,
          interaction.sequence,
        );
      },
      onExpressionCommit: (value, _event, interaction) => {
        if (busBForcedMuted && strip.bus === 'BUSB') {
          return;
        }
        finishLevelGesture(
          strip,
          Math.round((value / 127) * 100),
          false,
          interaction.interactionId,
          interaction.sequence,
        );
      },
    }))
  ), [busBForcedMuted, finishLevelGesture, sendMixerLevelPreview, updateLevelAtIndex]);
  const footswitchNav = useFootswitchNavigation({
    active: !showBusBExplanation,
    items: footswitchItems,
  });
  const expressionDialogStrip = MIXER_STRIPS.find(
    (strip) => strip.id === expressionDialogStripId,
  ) ?? null;

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden bg-[#09090b] text-white"
      style={{
        background:
          'var(--app-surface)',
        color: 'var(--app-text-primary, #ffffff)',
      }}
    >
      <header data-houston-navbar
        className="relative h-20 shrink-0 border-b backdrop-blur-xl"
        style={{
          backgroundColor: 'var(--app-surface)',
          borderColor: 'var(--app-topbar-border)',
          color: 'var(--app-topbar-text)',
        }}
      >
        <nav className="flex h-full min-w-0 items-stretch pr-3">
          <button
            type="button"
            data-page-back onClick={requestMixerClose}
            disabled={isClosing}
            aria-label="Close Mixer"
            title="Close Mixer"
            className="h-full w-20 min-w-0 flex items-center justify-center transition-colors hover:bg-white/5 border-r disabled:cursor-wait disabled:opacity-60"
            style={{ borderColor: 'var(--app-topbar-border)', color: '#FFFFFF' }}
          >
            <ArrowLeft className="h-8 w-8" />
          </button>

          <NavbarStatusSurface className="min-w-0 h-full flex-1 flex items-center justify-center px-4" style={{ borderColor: 'var(--app-topbar-border)' }}>
            <div className="flex h-full w-full flex-col items-center justify-center px-4 text-center">
              <span className="max-w-full truncate text-[1.5rem] font-semibold leading-tight">{centerPrimaryText}</span>
              <span className="max-w-full truncate text-[0.95rem] font-medium leading-tight text-white/55">{centerSecondaryText}</span>
            </div>
          </NavbarStatusSurface>

          <div className="relative flex h-full w-20 min-w-0 items-center justify-center">
            <button
              type="button"
              onClick={toggleGlobalMute}
              aria-label="Global Mute"
              aria-pressed={globalMuteEnabled}
              title="Global Mute"
              className="relative navbar-action flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-[1.5rem] font-black transition-[filter,transform,box-shadow] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              style={{
                backgroundColor: globalMuteEnabled ? '#00C46E' : 'transparent',
                border: 'none',
                color: globalMuteEnabled ? 'var(--app-surface)' : '#00C46E',
                boxShadow: globalMuteEnabled
                  ? '0 0 0 2px #E6394652, 0 0 20px #E6394666'
                  : '0 4px 12px rgba(0, 0, 0, 0.28)',
              }}
            >
              M
            </button>
          </div>

          <div className="relative flex h-full w-20 min-w-0 items-center justify-center">
            <button
              type="button"
              onClick={requestMixerClose}
              disabled={isClosing}
              aria-label="Close Mixer"
              aria-pressed="true"
              title="Close Mixer"
              className="relative navbar-action flex h-14 w-14 shrink-0 items-center justify-center rounded-full transition-[filter,transform,box-shadow] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:cursor-wait disabled:opacity-60"
              style={{
                backgroundColor: UTILITY_QUICK_ACTION_COLORS.mixer,
                border: 'none',
                color: 'var(--app-surface)',
                boxShadow: '0 4px 12px rgba(0, 0, 0, 0.28)',
              }}
            >
              <SlidersHorizontal className="h-8 w-8" />
            </button>
          </div>

        </nav>
      </header>

      <SaveChangesDialog
        open={showExitPrompt}
        itemName="Your Mixer Changes"
        busy={isClosing}
        onBack={() => setShowExitPrompt(false)}
        onDontSave={() => {
          void discardMixerAndClose();
        }}
        onSave={() => {
          void finishMixerClose();
        }}
      />

      <main className="min-h-0 flex-1 overflow-hidden px-4 py-4">
        <div className="grid h-full grid-cols-6 gap-3">
          {MIXER_STRIPS.map((strip) => {
            const channel = channels[strip.sourceIndex];
            const currentLevel = channel?.level ?? 0;
            const isBusBForcedMuted = busBForcedMuted && strip.bus === 'BUSB';
            const isMuted = globalMuteEnabled || isBusBForcedMuted || Boolean(channel?.mute);
            const isChannelMuted = globalMuteEnabled || isBusBForcedMuted || Boolean(channel?.mute);
            const isSolo = Boolean(channel?.solo);
            const isVirtualLoopUnavailable = Boolean(
              strip.virtualLoop && !isVirtualLoopAvailable(strip.virtualLoop),
            );
            // The meter services are passive JACK taps on the ADC capture and
            // resident Guitarix graph. Those digital taps legitimately keep
            // seeing signal while the analogue IOV relay bypasses a virtual
            // loop, so relay state must explicitly gate their presentation.
            const isVirtualLoopRelayEnabled = !strip.virtualLoop || (
              virtualRelayStateKnown[strip.virtualLoop]
              && !isVirtualLoopUnavailable
              && virtualLoopEnabledFromMixerChannels(channels, strip.virtualLoop)
            );
            const footswitchId = `mixer-strip-${strip.id}`;
            const selectedByFootswitch = footswitchNav.isSelected(footswitchId);

            return (
              <section
                key={strip.id}
                {...footswitchNav.selectableProps(footswitchId)}
                onPointerDownCapture={() => footswitchNav.selectId(footswitchId)}
                onFocusCapture={() => footswitchNav.selectId(footswitchId)}
                className="relative flex min-h-0 flex-col rounded-lg border p-4 backdrop-blur-xl"
                style={{
                  borderColor: 'var(--app-border)',
                  backgroundColor: 'rgba(0, 0, 0, 0.34)',
                }}
              >
                <div className="mb-4 text-center">
                  <div className="truncate text-[1.05rem] font-bold leading-tight"
                    style={{ color: strip.virtualLoop ? VIRTUAL_LOOP_COLORS[strip.virtualLoop] : undefined }}>{strip.title}</div>
                  <button
                    type="button"
                    onClick={() => {
                      footswitchNav.selectId(footswitchId);
                      setExpressionDialogStripId(strip.id);
                    }}
                    disabled={isBusBForcedMuted}
                    className="mt-2 rounded-full border border-white/14 bg-white/5 px-3 py-1 text-[0.66rem] font-black uppercase tracking-[0.12em] text-white/62 transition-colors hover:bg-white/12 hover:text-white"
                    aria-label={`Assign expression pedal to ${strip.title}`}
                  >
                    {expressionAssignmentLabel(expressionAssignments[strip.id] ?? null)}
                  </button>
                </div>

                <MixerLevelControl
                  strip={strip}
                  level={currentLevel}
                  muted={isMuted}
                  disabled={isBusBForcedMuted}
                  meter={strip.virtualLoop ? MIXER_METERS[strip.id] : undefined}
                  meterActive={isVirtualLoopRelayEnabled}
                  claimPointer={claimLevelPointer}
                  releasePointer={releaseLevelPointer}
                  registerExpressionPreview={registerExpressionLevelPreview}
                  onPreview={previewLevel}
                  onFinish={finishLevelGesture}
                />

                {!strip.virtualLoop ? <div className="mt-auto flex gap-2">
                  <button
                    type="button"
                    onClick={() => toggleChannelMute(strip, strip.sourceIndex)}
                    disabled={isVirtualLoopUnavailable}
                    aria-pressed={isChannelMuted}
                    title={isBusBForcedMuted
                      ? 'Add parallel Bus B to unmute it'
                      : isVirtualLoopUnavailable ? 'Place this virtual loop at a Pre, Mid, or Post insertion point to enable it' : undefined}
                    className={`h-11 flex-1 rounded-full border text-[1.12rem] font-bold transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg active:scale-90 ${isChannelMuted ? 'shadow-[0_0_18px_rgba(249,115,22,.35)]' : ''} disabled:cursor-not-allowed disabled:opacity-55`}
                    style={{
                      borderColor: isChannelMuted ? 'rgb(249 115 22)' : 'var(--app-border)',
                      backgroundColor: isChannelMuted ? 'rgb(249 115 22)' : 'rgba(255, 255, 255, 0.05)',
                      color: isChannelMuted ? 'white' : 'var(--app-text-secondary)',
                    }}
                  >
                    M
                  </button>

                  {strip.id === 'bus-b-gain' && (
                    <button
                      type="button"
                      onClick={toggleBusBPhaseInvert}
                      disabled={isBusBForcedMuted}
                      aria-label="Bus B Phase Invert"
                      title={isBusBForcedMuted ? 'Add parallel Bus B to change its phase' : 'Bus B Phase Invert'}
                      className={`h-11 flex-1 rounded-full border text-[1.12rem] font-bold transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg active:scale-90 ${busBPhaseInvertEnabled ? 'animate-pulse shadow-[0_0_18px_rgba(56,189,248,.35)]' : ''}`}
                      style={{
                        borderColor: busBPhaseInvertEnabled ? 'var(--app-emphasis)' : 'var(--app-border)',
                        backgroundColor: busBPhaseInvertEnabled ? 'var(--app-emphasis)' : 'rgba(255, 255, 255, 0.05)',
                        color: busBPhaseInvertEnabled ? 'var(--app-emphasis-contrast)' : 'var(--app-text-secondary)',
                      }}
                    >
                      P
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => toggleChannelSolo(strip, strip.sourceIndex)}
                    disabled={isVirtualLoopUnavailable || isBusBForcedMuted}
                    title={isBusBForcedMuted
                      ? 'Add parallel Bus B to solo it'
                      : isVirtualLoopUnavailable ? 'Place this virtual loop at a Pre, Mid, or Post insertion point to enable it' : undefined}
                    className={`h-11 flex-1 rounded-full border text-[1.12rem] font-bold transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg active:scale-90 ${isSolo ? 'shadow-[0_0_18px_rgba(234,179,8,.35)]' : ''} disabled:cursor-not-allowed disabled:opacity-55`}
                    style={{
                      borderColor: isSolo ? 'rgb(234 179 8)' : 'var(--app-border)',
                      backgroundColor: isSolo ? 'rgb(234 179 8)' : 'rgba(255, 255, 255, 0.05)',
                      color: isSolo ? 'black' : 'var(--app-text-secondary)',
                    }}
                  >
                    S
                  </button>
                </div> : null}
                <FootswitchSelectionOverlay
                  selected={selectedByFootswitch}
                  fineMode={footswitchNav.fineMode}
                  expressionPedal={selectedByFootswitch && footswitchNav.expressionPedal !== null
                    ? footswitchNav.expressionPedal
                    : expressionAssignments[strip.id] ?? null}
                  radius="0.75rem"
                />
              </section>
            );
          })}
        </div>
      </main>
      {expressionDialogStrip ? (
        <div
          className="fixed inset-0 z-[280] flex items-center justify-center bg-black/72 p-6 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label={`${expressionDialogStrip.title} Expression Assignment`}
          onClick={() => setExpressionDialogStripId(null)}
        >
          <section
            className="w-full max-w-md rounded-3xl border border-white/16 bg-zinc-950 p-6 text-white shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="text-xs font-black uppercase tracking-[0.2em] text-white/44">Expression Assignment</div>
            <h2 className="mt-3 text-2xl font-black"
              style={{ color: expressionDialogStrip.virtualLoop ? VIRTUAL_LOOP_COLORS[expressionDialogStrip.virtualLoop] : undefined }}>{expressionDialogStrip.title}</h2>
            <div className="mt-1 text-sm tabular-nums text-white/58">
              {levelToStripDb(
                expressionDialogStrip,
                channels[expressionDialogStrip.sourceIndex]?.level ?? 0,
              ).toFixed(1)} dB
            </div>
            <div className="mt-6 grid grid-cols-3 gap-3">
              {([null, 1, 2] as const).map((option) => {
                const active = (expressionAssignments[expressionDialogStrip.id] ?? null) === option;
                return (
                  <button
                    key={option ?? 'none'}
                    type="button"
                    onClick={() => {
                      footswitchNav.setExpressionPedal(option);
                      assignExpressionPedal(expressionDialogStrip.id, option);
                    }}
                    aria-pressed={active}
                    className={`h-14 rounded-xl border text-sm font-black ${active ? 'border-white bg-white text-black' : 'border-white/16 bg-white/5 text-white/68'}`}
                  >
                    {expressionAssignmentLabel(option)}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setExpressionDialogStripId(null)}
              className="mt-6 h-12 w-full rounded-xl border border-white/16 bg-white/6 font-bold text-white/76"
            >
              Done
            </button>
          </section>
        </div>
      ) : null}
      <ParallelBusRequiredDialog open={showBusBExplanation} onClose={() => setShowBusBExplanation(false)} reason="unmute" />
      <FootswitchHintOverlay fineMode={footswitchNav.fineMode} expressionPedal={footswitchNav.expressionPedal} labels={footswitchNav.labels} visible={footswitchNav.labelsVisible} />
    </div>
  );
}
