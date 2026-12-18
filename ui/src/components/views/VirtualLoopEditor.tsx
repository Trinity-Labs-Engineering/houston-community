import { DspRemovalBin } from './models/preset-editor/DspRemovalBin';
import { namCompatibility, NAM_PEDAL_BYPASS_MESSAGES, useAmpAssetCatalog, type AmpAssetCatalog, type NamPedalBypass } from '../../lib/namCompatibility';
import { NamBypassBadge } from './models/preset-editor/NamBypassBadge';
import { BankWarningDialog } from './models/library/BankWarningDialog';
import { useModifierPreviews } from '../../lib/useModifierPreviews';
import { isModifierAssignment } from '../../lib/parameterModifiers';
import type { CSSProperties } from 'react';
import { BYPASS_EDGE_CLEARANCE, PHYSICAL_BYPASS_LEAD, PhysicalPedalBypass } from './models/preset-editor/PrototypeBypassBadge';
import type { PresetVirtualPositions } from '../../lib/presetVirtualLayout';
import { VirtualInputBlend, type InputBlendControls } from './models/preset-editor/VirtualInputBlend';
import { useEffectsLoopBypass, type EffectsLoopBypassMemory } from '../../lib/useEffectsLoopBypass';
import { LibraryCategoryButton } from './models/library/LibraryCategoryButton';
import { CaptureRemovalDialog, type CaptureRemoval } from './models/library/CaptureRemovalDialog';
import { VirtualAmpStageContents } from './models/virtual-stack/VirtualAmpStageContents';
import { useEditorTap } from '../../lib/useEditorTap';
import { virtualLoopFocusChain, sameFocusTarget, type VirtualLoopFocusTarget } from '../../lib/virtualLoopFocus';
import type { FocusChainNavigation } from './models/navigation/FocusChainNavigation';
import { effectiveTempoSubdivision, tempoTapHistory } from '../../lib/tempoSubdivisions';
import { pedalPotValueFormatter, potValueFormatter } from '../../lib/potValueDisplay';
import { modulationControl, modulationControlIsLogarithmic } from '../../lib/modulationControls';
import { delayTimeKnobProps, delayTempoPanelControl, isDelayTime, nudgeDelayTime } from '../../lib/delayControls';
import { useHarmoniserStatus } from '../../lib/useHarmoniserStatus';
import {
  guitarixDspUsagePercent,
  guitarixPerformanceRows,
} from '../../lib/jamPresetIndicators';
export { guitarixDspUsagePercent } from '../../lib/jamPresetIndicators';
import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp, CirclePlus, CircleSlash, ChevronLeft, ChevronRight, Minus, Plus, Power, Search, SlidersHorizontal, Speaker, ZoomIn, ZoomOut, X, type LucideProps } from 'lucide-react';
import { motion, type PanInfo, useDragControls } from 'motion/react';
import * as Dialog from '@radix-ui/react-dialog';
import { dismissOnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type MutableRefObject,
  Fragment,
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  composeVirtualStack,
  isAmpUtilityPedal,
  splitVirtualStack,
} from '../../lib/ampUtilityPedal';
import {
  FootswitchHintOverlay,
  FootswitchSelectionOverlay,
  footswitchValueStep,
  useFootswitchNavigation,
  valueFromExpression,
  type ExpressionPedalId,
  type FootswitchDirection,
  type FootswitchNavItem,
} from '../../lib/footswitchNavigation';
import { AMP_PARAMETER_DEFS, organiseVirtualPedalLibrary, pedalFocusTitle } from '../../lib/presetPedalCatalog';
import { isInlineIr, withInlineIrFile, standaloneNamPedalPrefix, withStandaloneNamFileArtwork, withStandaloneNamVariant } from '../../lib/standaloneNamPedal';
export { standaloneNamPedalPrefix } from '../../lib/standaloneNamPedal';
import { WindowedPedalLibrary, type PedalLibraryCategoryNavigation } from './models/pedals/WindowedPedalLibrary';
import {
  MAX_MOVABLE_VIRTUAL_PEDALS,
  type BusId,
  type InputChannel,
  type OutputSource,
  type OutputSourceRouting,
} from '../../lib/presetEditorState';
import {
  colorSurfaceStyle,
  paletteColor,
  useColorPaletteConfig,
  virtualPedalCategoryIndex,
} from '../../lib/colorPalettes';
import type { AppTheme } from '../../lib/appTheme';
import { EditorNavigationAction, EditorNavigationBar, type EditorNavigationBarItem } from './models/navigation/EditorNavigationBar';
import { UTILITY_QUICK_ACTION_COLORS } from './models/navigation/quickActionPresentation';
import { FocusMode } from './FocusMode';
import './models/virtual-stack/focusControls.css';
import './models/pedals/pedalFocus.css';
import { SwipeScrollViewport } from './models/manager/managerBrowser';
import {
  VirtualPedalArtwork,
  virtualPedalBypassPlacement,
  virtualPedalControlPlacements,
  virtualPedalWahRocker,
} from './models/pedals/VirtualPedalArtwork';
import {
  SvgKnobControl,
  VIRTUAL_PEDAL_KNOB_LAYOUTS,
} from './models/pedals/SvgKnobControl';
import { AnimatedSignalConnector } from './models/signal/AnimatedSignalConnector';
import { KnobControl } from './models/virtual-stack/KnobControl';
import { ExpressionAssignmentPanel } from './models/virtual-stack/ExpressionAssignmentPanel';
import { FocusExpressionMenu } from './models/virtual-stack/FocusExpressionMenu';
import { FocusVariantBar } from './models/virtual-stack/FocusVariantBar';
import { FocusExpressionToggle } from './models/virtual-stack/FocusExpressionToggle';
import { useBoundedVerticalControl } from './models/virtual-stack/useBoundedVerticalControl';
import {
  normaliseStageConfig,
  virtualAmpStagePresent,
  type AmpStageId,
} from './models/virtual-stack/ampStageConfig';
import { DualCapture, withCapture } from './models/pedals/DualCapture';
import { CaptureGallery } from './models/capture/CaptureGallery';
import { useCaptureController } from '../../lib/useCaptureController';
import toneWordmark from '../../assets/tone3000-wordmark.svg';
import { toneOrigin } from './models/tone3000/ToneBlock';
import { Tone3000LoopBrowser } from './models/tone3000/Tone3000LoopBrowser';
import { cabCollections } from './models/virtual-stack/cabCollections';
import { AmpStackDrawer, AmpStackLibraryArtwork } from './models/virtual-stack/AmpStackDrawer';
import { CaptureTonePedal } from './models/virtual-stack/CaptureToneControls';
import { AmpStageFocusControls } from './models/virtual-stack/AmpStageFocusControls';
import { useAmpStackController } from './models/virtual-stack/useAmpStackController';
import { ampLibraryItemKey, ampLibraryItemUpdates, type AmpStackLibraryItem } from './models/virtual-stack/ampStackLibrary';
import { nearbyDropTarget } from '../../lib/nearbyDropTarget';
import { DEFAULT_STAGE_CONFIG, stageClearUpdates, withAmpParameterValue, withAmpStageUpdate } from './models/virtual-stack/ampStageConfig';
import { connectHoustonApi, type NamMode, type AmpAssetFile, type HoustonApiResponse } from '../../lib/houstonApi';
import { isVirtualPedalDrawerVisible, virtualPedalCategoryId, virtualPedalCategoryLabel } from '../../lib/virtualPedalCategories';
import { getPedalKnobTheme } from './models/virtual-stack/knobTheme';
import {
  markBrowserInteractionEnd,
  markBrowserInteractionStart,
} from '../../lib/performanceTelemetry';
import {
  getDefaultPotValue,
  isFaderPot,
  isSteppedPot,
  isTapPot,
  isTogglePot,
  normalisePotValue,
  pedalSwitchStep,
} from './models/virtual-stack/pedalParameterUtils';
import type { AmpStageConfig, Pedal } from './models/virtual-stack/types';
import { getGTXAmpModel } from './models/virtual-stack/gtxAmpModels';
import { pedalDrawerGestureIntent } from './models/pedals/pedalDrawerGesture';
import { PROTOTYPE_POSITIONS } from '../../lib/prototypePresetState';
import { PROTOTYPE_BOARD_WIDTH, PROTOTYPE_INSERT_DIAMETER } from './models/preset-editor/prototypeSignalLayout';
import { FLAME_THEME_COLOR, VIRTUAL_LOOP_COLORS } from '../../lib/themeColorChoices';
import {
  expressionAssignmentPedal,
  isMidiClockAssignment,
  parameterExpressionRange,
  parameterExpressionAssignments,
  withParameterExpressionAssignment,
  type ParameterAssignmentChange,
} from '../../lib/presetExpressionAssignments';
import { useMidiClockBpm } from '../../lib/useMidiClockBpm';
import {
  MIX_SIGNAL_COLOR,
  PATH_A_SIGNAL_COLOR,
  PATH_B_SIGNAL_COLOR,
  RoutingCircle,
  SquareSignalButton,
} from './models/preset-editor/PresetSignalCanvas';
import { namAmpFolders, selectedNamFolder } from './models/virtual-stack/namAmpFolders';
import { cabSelectionDisplayName } from './models/virtual-stack/gtxCabModels';
import { EqSpectrumEditor, isSpectrumEqPedal } from './EqSpectrumEditor';
import { CompressorPage, isCompressorPedal } from './CompressorPage';
import { StompboxIcon } from '../icons/StompboxIcon';
import { useCpuTemperature } from './models/CpuTemperatureWatchdog';

export type LoopId = 'loop1' | 'loop2';
type ToneTarget =
  | { loopId: LoopId; kind: 'amp'; stage: 'nam' | 'ir'; slot: 'fileA' | 'fileB' }
  | { loopId: LoopId; kind: 'pedal'; index: number; pedal: Pedal; slotOccupant: string | null; myCaptures?: boolean };

export interface VirtualLoopEditorNavigationContext {
  virtualLoadIndicator: ReactNode;
  selectedLoop: LoopId;
  selectedLoopEnabled: boolean;
  selectedLoopLabel: string;
  onBack: () => void;
  onSelectLoop: (loopId: LoopId) => void;
  onToggleLoopEnabled: () => void;
  onOpenAmp: () => void;
  soloNavigationItem?: EditorNavigationBarItem;
  mixerNavigationItem?: EditorNavigationBarItem;
  effectsBypassNavigationItem?: EditorNavigationBarItem;
}

const SoloSymbol = forwardRef<SVGSVGElement, LucideProps>(({ className, ...props }, ref) => (
  <svg ref={ref} {...props} className={className} viewBox="0 0 24 24" aria-hidden="true">
    <text x="12" y="12" dominantBaseline="central" textAnchor="middle" fill="currentColor" fontSize="18" fontWeight="900">S</text>
  </svg>
));
SoloSymbol.displayName = 'SoloSymbol';

function AmpLibraryIcon({ className }: { className?: string }) {
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M8 5V3h8v2M3 11h18M6 8h.01M10 8h.01M14 8h.01M18 8h.01M6 20v2m12-2v2" strokeLinecap="round" />
    <rect x="2" y="5" width="20" height="15" rx="2" /><path d="m6 14 4 3m0-3 4 3m0-3 4 3" />
  </svg>;
}

export type VirtualLoopControlTarget = VirtualLoopFocusTarget;

export interface BankEditWarning {
  message: string;
  removal?: { slot: import('../../lib/houstonApi').BankSlotBypass; apply: () => void | Promise<boolean> };
}

export interface VirtualLoopEditorProps {
  onChangeNamMode?: (mode: NamMode) => void;
  ampAssetCatalog?: AmpAssetCatalog | null;
  snapshotLocked?: boolean;
  bankUsage?: import('../../lib/houstonApi').BankEditorInfo['used'];
  bankStageUsage?: import('../../lib/houstonApi').BankEditorInfo['usedStages'];
  onBankEditBlocked?: (warning: BankEditWarning) => void;
  snapshotNavigation?: {
    previous?: string; next?: string; disabled: boolean; move: (direction: -1 | 1) => void;
    footswitchPaused?: boolean; moveBank?: (direction: -1 | 1) => void;
  };
  songAmpBypass?: boolean;
  loopPositions?: PresetVirtualPositions;
  splitControls?: InputBlendControls;
  virtualLoop1Stack: Pedal[];
  virtualLoop2Stack: Pedal[];
  virtualLoop1Enabled: boolean;
  virtualLoop2Enabled: boolean;
  virtualLoopBypassLocked?: boolean;
  onClose: () => void;
  initialLoop?: LoopId;
  /** Explicit shortcut from an individual preset preview to its controls. */
  initialControlTarget?: VirtualLoopControlTarget;
  /** Allow configuring a folder while its hardware route remains bypassed or unplaced. */
  editableWhenBypassed?: boolean;
  /** @deprecated The editor always opens on its neutral canvas. */
  initialAmpLoop?: LoopId;
  /** @deprecated The editor always opens on its neutral canvas. */
  initialPedalInstanceId?: string;
  onCommitToneStack?: (loop: LoopId, stack: Pedal[]) => Promise<void>;
  onUpdateLoop1Stack: (nextStack: Pedal[]) => void;
  onUpdateLoop2Stack: (nextStack: Pedal[]) => void;
  onLoop1EnabledChange: (enabled: boolean) => void;
  onLoop2EnabledChange: (enabled: boolean) => void;
  onLoop1ParameterChange: (instanceId: string, paramName: string, value: number) => void;
  onLoop2ParameterChange: (instanceId: string, paramName: string, value: number) => void;
  onLoop1ParameterPreview?: (
    instanceId: string,
    paramName: string,
    value: number,
    interactionId: string,
    sequence: number,
  ) => void;
  onLoop2ParameterPreview?: (
    instanceId: string,
    paramName: string,
    value: number,
    interactionId: string,
    sequence: number,
  ) => void;
  onLoop1ExpressionAssignmentChange?: (
    instanceId: string,
    ...change: Parameters<ParameterAssignmentChange>
  ) => void;
  onLoop2ExpressionAssignmentChange?: (
    instanceId: string,
    ...change: Parameters<ParameterAssignmentChange>
  ) => void;
  onEqSoloChange?: (loopId: LoopId, enabled: boolean) => void | Promise<void>;
  onLoop1NamFileChange: (instanceId: string, path: string) => Promise<HoustonApiResponse | null | undefined>;
  onLoop2NamFileChange: (instanceId: string, path: string) => Promise<HoustonApiResponse | null | undefined>;
  onLoop1AmpStageChange: (
    instanceId: string,
    stage: AmpStageId,
    updates: Record<string, unknown>,
  ) => Promise<HoustonApiResponse | null | undefined>;
  onLoop2AmpStageChange: (
    instanceId: string,
    stage: AmpStageId,
    updates: Record<string, unknown>,
  ) => Promise<HoustonApiResponse | null | undefined>;
  onLoop1AmpStageStatusRefresh: (instanceId: string) => Promise<HoustonApiResponse | null | undefined>;
  onLoop2AmpStageStatusRefresh: (instanceId: string) => Promise<HoustonApiResponse | null | undefined>;
  onLoop1TogglePedalEnabled: (instanceId: string, enabled: boolean) => void;
  onLoop2TogglePedalEnabled: (instanceId: string, enabled: boolean) => void;
  virtualLibrary: Pedal[];
  theme: AppTheme;
  /** Local UI previews do not subscribe to or command the device. */
  runtimeEnabled?: boolean;
  ampOnly?: boolean;
  contextKey?: string;
  effectsLoopBypassMemory?: MutableRefObject<EffectsLoopBypassMemory>;
  onEnsureAmpStage?: (loopId: LoopId, stage: AmpStageId, updates: Record<string, unknown>) => Promise<HoustonApiResponse | null | undefined>;
  previewNamFiles?: AmpAssetFile[];
  previewPedalNamFiles?: AmpAssetFile[];
  previewIrFiles?: AmpAssetFile[];
  pedalCapacity?: number;
  allowLoopSwitching?: boolean;
  simultaneousLoops?: boolean;
  inputRouting?: Record<BusId, InputChannel>;
  outputSources?: OutputSourceRouting;
  onCycleInput?: (bus: BusId) => void;
  onCycleOutput?: (output: InputChannel) => void;
  onOpenSignalMixer?: () => void;
  activeSoloLoop?: LoopId | null;
  renderNavigation?: (context: VirtualLoopEditorNavigationContext) => ReactNode;
}

type DrawerTarget =
  | { kind: 'pedal'; loopId: LoopId; slotIndex: number }
  | { kind: 'amp-stage'; loopId: LoopId; stage: AmpStageId; namSlot?: 'fileA' | 'fileB' };

interface EditingPedalTarget {
  loopId: LoopId;
  instanceId: string;
}

const DSP_USAGE_POLL_INTERVAL_MS = 1000;

/**
 * Guitarix exposes the low/high-pass block as a standalone effect, but its
 * legacy switch controls are not exposed by its catalog model. Keep this
 * standalone card out of the virtual-loop drawer; Artemis EQ is independent.
 */
function isStandaloneLowHighPassPedal(pedal: Pedal): boolean {
  return pedal.type === 'eq'
    && pedal.name.trim().toLowerCase() === 'low/high pass filter';
}

const NAM_PROFILES = {
  legacy: { label: 'Legacy', summary: '2 captures per loop, including up to 1 Lite Pedal' },
  single: { label: 'Single', summary: '1 Full Amp + 2 Lite Pedals per loop' },
  lite: { label: 'Lite', summary: '2 Lite Amps + 2 Lite Pedals per loop' },
} as const;

function DspUsageIndicator({
  loopId,
  runtimeEnabled,
  mode, onChangeNamMode,
}: {
  loopId: LoopId;
  runtimeEnabled: boolean;
  mode: NamMode;
  onChangeNamMode?: (mode: NamMode) => void;
}) {
  const [usage, setUsage] = useState<number | null>(null);
  const temperature = useCpuTemperature();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<NamMode | null>(null);
  const displayedMode = choice ?? mode;

  useEffect(() => {
    setUsage(null);
    if (!runtimeEnabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const instanceName = loopId === 'loop1' ? 'VL1' : 'VL2';
    const poll = async () => {
      try {
        if (document.hidden) {
          if (!cancelled) setUsage(null);
        } else {
          const api = await connectHoustonApi();
          const response = await api?.getPerformanceStatus?.();
          if (!cancelled) {
            const sample = guitarixPerformanceRows(response).find((row) => (
              String(row.name ?? '').trim().toUpperCase() === instanceName
            ));
            setUsage(sample ? guitarixDspUsagePercent(sample) : null);
          }
        }
      } catch {
        if (!cancelled) setUsage(null);
      }
      // Schedule after completion so a slow status request can never overlap the next one.
      if (!cancelled) timer = setTimeout(poll, DSP_USAGE_POLL_INTERVAL_MS);
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [loopId, runtimeEnabled]);

  const displayedUsage = usage === null ? null : Math.round(usage);
  const gaugePercent = usage === null ? 0 : Math.min(100, usage);
  const tone = usage === null ? '#71717a' : usage >= 80 ? '#ef4444' : usage >= 60 ? '#f59e0b' : '#22c55e';
  const loopLabel = loopId === 'loop1' ? 'VL-1' : 'VL-2';
  const label = `${loopLabel} DSP Usage`;
  const valueText = displayedUsage === null ? 'Unavailable' : `${displayedUsage}%`;
  const gauge = (className: string) => (
    <svg aria-hidden="true" viewBox="0 0 100 64" className={className}>
      <path
        d="M 10 52 A 40 40 0 0 1 90 52"
        fill="none" stroke={tone} strokeWidth="9" strokeLinecap="round"
        className="transition-colors duration-300"
      />
      {[0, 20, 40, 60, 80, 100].map((tick) => (
        <line key={tick} x1="19" y1="52" x2="24" y2="52"
          stroke="currentColor" strokeOpacity="0.5" strokeWidth="2"
          transform={`rotate(${tick * 1.8} 50 52)`} />
      ))}
      {usage !== null && (
        <g style={{ transform: `rotate(${gaugePercent * 1.8}deg)`, transformOrigin: '50px 52px' }}
          className="transition-transform duration-300 motion-reduce:transition-none">
          <path d="M 17 52 L 50 49 L 54 52 L 50 55 Z" fill={tone} />
        </g>
      )}
      <circle cx="50" cy="52" r="5" fill={tone} />
    </svg>
  );

  return (
    <Dialog.Root open={open} onOpenChange={next => { setOpen(next); setChoice(null); }}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          className="flex h-full w-20 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#F15025]"
          data-dsp-usage-instance={loopId}
          aria-label={`Show ${loopLabel} virtual load`}
          aria-description={`${label}: ${valueText}`}
          title="About Virtual Load"
        >
          {gauge('h-11 w-[68px] shrink-0')}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[320] bg-black/60" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-[321] flex h-[90dvh] w-[90vw] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border shadow-2xl"
          style={{ backgroundColor: 'var(--app-surface)', color: 'var(--app-text-primary)', borderColor: 'var(--app-border)' }}
        >
          <div className="flex shrink-0 items-center justify-between gap-4 border-b px-5 py-3" style={{ borderColor: 'var(--app-border)' }}>
            <Dialog.Title className="text-4xl font-bold">Virtual Load · {loopLabel}</Dialog.Title>
            <div className="flex items-baseline gap-3 text-2xl font-semibold tabular-nums">
              <span>CPU Temperature</span>
              <output aria-label="CPU temperature" style={{ color: temperature === null ? 'var(--app-text-secondary)' : temperature >= 70 ? '#ef4444' : temperature >= 60 ? '#f59e0b' : '#22c55e' }}>
                {temperature === null ? 'Unavailable' : `${temperature.toFixed(1)}°C`}
              </output>
            </div>
            <Dialog.Close asChild>
              <button type="button" aria-label="Close virtual load" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#F15025] text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                <X className="h-7 w-7" />
              </button>
            </Dialog.Close>
          </div>
          <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto px-5 py-2 sm:grid-cols-[240px_minmax(0,1fr)]">
            <div className="flex flex-col items-center gap-1">
              <div
                role="meter"
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={displayedUsage === null ? undefined : Math.min(100, displayedUsage)}
                aria-valuetext={valueText}
                className="flex flex-col items-center"
              >
                {gauge('w-[180px] shrink-0')}
                <output className="text-7xl font-black tabular-nums" style={{ color: tone }}>
                  {displayedUsage === null ? '--%' : `${displayedUsage}%`}
                </output>
              </div>
              <p className="text-center text-[22px]" style={{ color: 'var(--app-text-secondary)' }}>
                {usage === null ? 'No live reading' : 'Leave room for peaks'}
              </p>
              <div className="text-[22px] leading-tight" style={{ color: 'var(--app-text-secondary)' }}>
                <div>Green: below 60%</div>
                <div>Amber: 60–79%</div>
                <div>Red: 80% and above</div>
              </div>
            </div>
            <div className="flex flex-col gap-3 text-2xl leading-tight">
              <Dialog.Description style={{ color: 'var(--app-text-secondary)' }}>
                Virtual load shows how much of {loopLabel}’s processing time is in use. Overloading the loop can cause clicks, crackles or dropouts.
              </Dialog.Description>
              <div>
                <h3 className="mb-2 font-bold">To Reduce Virtual Load</h3>
                <ul className="list-disc space-y-1 pl-5" style={{ color: 'var(--app-text-secondary)' }}>
                  <li>Use fewer pitch-shifting or harmony effects.</li>
                  <li>Reduce the number of NAM models running together.</li>
                  <li>Remove unused effects and aim for the green while playing.</li>
                </ul>
              </div>
              {choice && <div className="mt-auto grid grid-cols-3 gap-3" role="group" aria-label="NAM mode">
                {(Object.keys(NAM_PROFILES) as NamMode[]).map(key => <button type="button" key={key}
                  aria-pressed={choice === key} onClick={() => setChoice(key)}
                  className="min-h-16 rounded-lg border-2 border-neutral-600 px-4 text-2xl font-bold aria-pressed:border-[#F15025] aria-pressed:bg-[#F15025] aria-pressed:text-black">
                  {NAM_PROFILES[key].label}
                </button>)}
              </div>}
            </div>
          </div>
          <div className="flex shrink-0 items-center justify-between gap-4 border-t border-white/15 px-5 py-3 text-2xl">
            <p aria-live="polite"><strong className="text-[#F15025]">{NAM_PROFILES[displayedMode].label} Mode</strong> · {NAM_PROFILES[displayedMode].summary}{displayedMode !== 'legacy' && ' · 1 inline IR'}</p>
            {choice ? <div className="flex shrink-0 gap-3">
              <button type="button" className="min-h-14 rounded-xl border px-5" onClick={() => setChoice(null)}>Back</button>
              <button type="button" disabled={choice === mode} className="min-h-14 rounded-xl bg-[#F15025] px-5 font-bold text-black disabled:opacity-40"
                onClick={() => { setOpen(false); setChoice(null); onChangeNamMode?.(choice); }}>Continue</button>
            </div> : onChangeNamMode && <button type="button" className="min-h-14 shrink-0 rounded-xl bg-[#F15025] px-5 font-bold text-black" onClick={() => setChoice(mode)}>Change Mode</button>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type PointerDragPayload =
  | { kind: 'library'; pedal: Pedal }
  | { kind: 'amp-library'; item: AmpStackLibraryItem }
  | { kind: 'slot'; loopId: LoopId; index: number; pedal: Pedal; ampStage?: AmpStageId; onTap?: () => void; onDragStart?: () => void };

function drawerCaptureRemoval(payload: PointerDragPayload, namFiles: AmpAssetFile[], irFiles: AmpAssetFile[]): CaptureRemoval | undefined {
  if (payload.kind === 'slot') return;
  let kind: 'nam' | 'ir';
  let files: AmpAssetFile[];
  let path: unknown;
  if (payload.kind === 'amp-library') {
    const { item } = payload;
    if (item.kind === 'head') return;
    kind = item.kind;
    path = item.file.path;
    files = (item.kind === 'nam' ? item.folder?.files : item.collection?.files) ?? [item.file];
  } else {
    const { metadata } = payload.pedal;
    kind = isInlineIr(payload.pedal) ? 'ir' : 'nam';
    path = kind === 'ir' ? metadata?.ir_path : metadata?.nam_path;
    if (!path) return;
    const folders = kind === 'ir' ? cabCollections(irFiles) : namAmpFolders(namFiles);
    files = folders.find(folder => folder.files.some(file => file.path === path))?.files ?? [];
  }
  files = files.filter(file => file.relativePath && file.source !== 'guitarix');
  if (typeof path === 'string' && files.some(file => file.path === path)) return { kind, files, initialPath: path };
}

type NamDropLane = 'fileA' | 'fileB' | 'unavailable';
type RegisterAmpDropSlot = (loop: LoopId, index: number, node: HTMLElement | null, enabled: boolean, stage?: AmpStageId, lane?: NamDropLane) => void;

interface RegisteredPointerDropSlot {
  key: string;
  loopId: LoopId;
  index: number;
  node: HTMLElement;
  stage?: AmpStageId;
  lane?: NamDropLane;
  dropEnabled: boolean;
}

interface PointerDropTarget {
  stage?: AmpStageId;
  lane?: NamDropLane;
  key: string;
  loopId: LoopId;
  index: number;
  rect: DOMRect;
}

interface PointerDragGesture {
  interactionId: string;
  pointerId: number;
  payload: PointerDragPayload;
  handle: HTMLButtonElement;
  latestClientX: number;
  latestClientY: number;
  startClientX: number;
  startClientY: number;
  started: boolean;
  refreshTargetsOnNextFrame: boolean;
  frameId: number | null;
  targets: PointerDropTarget[];
  target: PointerDropTarget | null;
  removalBinRect: DOMRect | null;
  removal?: CaptureRemoval;
  isOverRemovalBin: boolean;
  ghostWidth: number;
  ghostHeight: number;
}

let virtualLoopPointerInteractionSequence = 0;

function nextVirtualLoopPointerInteractionId(): string {
  virtualLoopPointerInteractionSequence += 1;
  return `virtual-loop-dnd-${Date.now()}-${virtualLoopPointerInteractionSequence}`;
}

interface PointerDragVisual {
  removal?: CaptureRemoval;
  kind: PointerDragPayload['kind'];
  sourceKey: string;
  pedal?: Pedal;
  item?: AmpStackLibraryItem;
  ampStage?: AmpStageId;
  targetKey: string | null;
  isOverRemovalBin: boolean;
  clientX: number;
  clientY: number;
  width: number;
  height: number;
}

interface PointerDragHandleProps {
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => void;
}

interface ParameterEntry {
  gtx_name?: string;
  defaultValue?: number;
  key: string;
  label: string;
  min: number;
  max: number;
  value: number;
  pot_type?: string;
  step?: number;
}

export function isMidiClockParameter(parameter: Pick<ParameterEntry, 'key' | 'label' | 'pot_type' | 'gtx_name'>): boolean {
  if (isTapPot(parameter.pot_type) || isDelayTime(parameter.gtx_name)) {
    return true;
  }
  const label = parameter.label.trim().toLowerCase();
  const key = parameter.key.trim().toLowerCase().split('.').pop() ?? '';
  return label === 'bpm'
    || label === 'tempo'
    || label === 'rate'
    || key === 'bpm'
    || key === 'tempo'
    || key === 'rate'
    || key.endsWith('bpm');
}

export function midiClockParameterValue(
  parameter: Pick<ParameterEntry, 'min' | 'max' | 'step' | 'pot_type'>,
  bpm: number,
  subdivision: number,
): number | null {
  const low = Math.min(parameter.min, parameter.max);
  const high = Math.max(parameter.min, parameter.max);
  const effective = effectiveTempoSubdivision(bpm, subdivision, low, high);
  if (effective === null) return null;
  let value = bpm * effective;
  if (Number.isFinite(parameter.step) && Number(parameter.step) > 0) {
    const step = Number(parameter.step);
    value = clampValue(low + (Math.round((value - low) / step) * step), low, high);
  }
  return normalisePotValue(value, parameter.min, parameter.max, parameter.pot_type, parameter.step);
}

function namFileName(file: Pick<AmpAssetFile, 'name' | 'path'>): string {
  const explicitName = String(file.name || '').trim();
  if (explicitName) {
    return explicitName;
  }
  return String(file.path || '').split(/[\\/]/).pop()?.replace(/\.nam$/i, '') || 'NAM';
}

export function standaloneNamPedalDisplayName(pedal: Pedal, files: AmpAssetFile[]): string {
  if (!standaloneNamPedalPrefix(pedal)) {
    return pedal.name;
  }
  const selectedPath = typeof pedal.metadata?.nam_path === 'string' ? pedal.metadata.nam_path : '';
  if (!selectedPath) {
    return pedal.name;
  }
  const selectedFile = files.find((file) => file.path === selectedPath);
  return selectedFile
    ? namFileName(selectedFile)
    : selectedPath.split(/[\\/]/).pop()?.replace(/\.nam$/i, '') || pedal.name;
}

export function buildStandaloneNamPedalVariants(template: Pedal, files: AmpAssetFile[]): Pedal[] {
  if (standaloneNamPedalPrefix(template) !== 'nam') {
    return [];
  }
  const sourceId = typeof template.metadata?.source_id === 'string' && template.metadata.source_id.trim()
    ? template.metadata.source_id.trim()
    : template.id;
  return files
    .filter((file) => file.loadable !== false && typeof file.path === 'string' && Boolean(file.path.trim()))
    .map((file, index) => withStandaloneNamFileArtwork({
      ...template,
      id: `${sourceId}::${file.id || 'model'}::${index}`,
      name: namFileName(file),
      metadata: {
        ...(template.metadata ?? {}),
        source_id: sourceId,
        nam_path: file.path,
      },
    }, file));
}

export function buildStandaloneNamCollectionFolders(template: Pedal, files: AmpAssetFile[]): Pedal[] {
  if (standaloneNamPedalPrefix(template) !== 'nam') return [];
  return namAmpFolders(files.filter(file => file.loadable !== false)).map(folder => {
    const [variant] = buildStandaloneNamPedalVariants(template, [folder.files[0]]);
    return {
      ...variant,
      id: `${variant.metadata?.source_id}::collection::${folder.id}`,
      name: folder.name,
      metadata: { ...variant.metadata, nam_collection_id: folder.id, nam_collection_name: folder.name,
        nam_collection_count: folder.files.length, artwork_slug: 'tone3000' },
    };
  });
}

export function virtualPedalPlacementIdentity(pedal: Pedal): string {
  if (pedal.id === 'mod-ltvir-dual' || pedal.id === 'mod-ltvir' || pedal.metadata?.runtime_gtx_prefix === 'ltvir') return 'mod-ltvir';
  const namPrefix = standaloneNamPedalPrefix(pedal);
  return namPrefix ? `standalone-nam:${namPrefix}` : pedal.metadata?.runtime_gtx_prefix === 'inline_ir' ? 'neural-inline-ir' : pedal.id;
}

function pedalDrawerCategoryId(pedal: Pedal): string {
  if (isInlineIr(pedal)) return 'ir';
  if (standaloneNamPedalPrefix(pedal)) return 'nam';
  return virtualPedalCategoryId(pedal);
}

const SLOT_WIDTH_PX = 168;
const SLOT_HEIGHT_PX = 220;
const AMP_SLOT_WIDTH_PX = 264;
const AMP_STAGE_SLOT_HEIGHT_PX = 92;
const AMP_STAGE_SLOT_GAP_PX = 8;
const AMP_STAGE_STACK_HEIGHT_PX = AMP_STAGE_SLOT_HEIGHT_PX
  + AMP_STAGE_SLOT_GAP_PX
  + AMP_SLOT_WIDTH_PX;
const LOOP_SLOT_GAP = 40;
const LOOP_PEDAL_GAP = 64;
const LOOP_FRAME_PADDING = 20;
const LOOP_ROW_HEIGHT = SLOT_HEIGHT_PX + 2 * LOOP_FRAME_PADDING;
const LOOP_AMP_WIDTH = 520;
const LOOP_CAB_SIZE = 224;
const LOOP_INPUT_CARD_WIDTH = 360;
const LOOP_AMP_ROW_GAP = 40;
const LIBRARY_DRAWER_HEIGHT_VH = 52;
const LIBRARY_DRAWER_MAX_HEIGHT = 362;
const DRAWER_TOP_BAR_HEIGHT_PX = 56;
const DRAWER_PEDAL_WIDTH = SLOT_WIDTH_PX;
const DRAWER_PEDAL_HEIGHT = SLOT_HEIGHT_PX;
const DUAL_ROW_SCALE = 0.82;
const DUAL_SLOT_WIDTH_PX = Math.round(SLOT_WIDTH_PX * DUAL_ROW_SCALE);
const DUAL_SLOT_HEIGHT_PX = Math.round((SLOT_HEIGHT_PX + 88) * DUAL_ROW_SCALE);
const DUAL_AMP_WIDTH_PX = Math.round(AMP_SLOT_WIDTH_PX * DUAL_ROW_SCALE);
const DUAL_AMP_STACK_SCALE = DUAL_SLOT_HEIGHT_PX / AMP_STAGE_STACK_HEIGHT_PX;
const DUAL_AMP_STACK_LEFT_PX = Math.round(
  (DUAL_AMP_WIDTH_PX - (AMP_SLOT_WIDTH_PX * DUAL_AMP_STACK_SCALE)) / 2,
);
const DUAL_CONNECTOR_WIDTH_PX = 32;
const DUAL_MIXER_LANE_WIDTH_PX = 210;
const DUAL_ROUTE_CONTROL_SIZE_PX = 72;
const DUAL_ROW_GRID_TEMPLATE = [
  `${DUAL_ROUTE_CONTROL_SIZE_PX}px`,
  `${DUAL_CONNECTOR_WIDTH_PX}px`,
  ...Array.from(
    { length: MAX_MOVABLE_VIRTUAL_PEDALS },
    () => [`${DUAL_SLOT_WIDTH_PX}px`, `${DUAL_CONNECTOR_WIDTH_PX}px`],
  ).flat(),
  `${DUAL_AMP_WIDTH_PX}px`,
  `${DUAL_MIXER_LANE_WIDTH_PX}px`,
  `${DUAL_ROUTE_CONTROL_SIZE_PX}px`,
].join(' ');
const DUAL_BOARD_WIDTH_PX = DUAL_ROUTE_CONTROL_SIZE_PX
  + DUAL_CONNECTOR_WIDTH_PX
  + (MAX_MOVABLE_VIRTUAL_PEDALS * (DUAL_SLOT_WIDTH_PX + DUAL_CONNECTOR_WIDTH_PX))
  + DUAL_AMP_WIDTH_PX
  + DUAL_MIXER_LANE_WIDTH_PX
  + DUAL_ROUTE_CONTROL_SIZE_PX;
const DUAL_ROW_GAP_PX = 20;
// Align every signal control with the centre of the complete amp/cab stack.
const DUAL_SIGNAL_Y_PX = DUAL_SLOT_HEIGHT_PX / 2;
const DUAL_PEDAL_TOP_PX = (DUAL_SLOT_HEIGHT_PX - (SLOT_HEIGHT_PX * DUAL_ROW_SCALE)) / 2;
const DUAL_MIXER_Y_PX = DUAL_SLOT_HEIGHT_PX + (DUAL_ROW_GAP_PX / 2);
const DUAL_MIXER_PORT_OFFSET_PX = 12;
const DUAL_WIRE_BEND_OFFSET_PX = 38;
const DUAL_MIXER_LEFT_PX = DUAL_BOARD_WIDTH_PX
  - DUAL_ROUTE_CONTROL_SIZE_PX
  - DUAL_MIXER_LANE_WIDTH_PX
  + Math.round((DUAL_MIXER_LANE_WIDTH_PX - DUAL_ROUTE_CONTROL_SIZE_PX) / 2);
const DETAIL_PAGE_COLUMN_COUNT = 4;
function virtualOutputSourceLabel(value: OutputSource): string {
  return value === 'MIX' ? 'MIX' : value === 'BUSA' ? 'L' : 'R';
}

function virtualOutputSourceColor(value: OutputSource): string {
  return value === 'MIX'
    ? MIX_SIGNAL_COLOR
    : value === 'BUSA'
      ? PATH_A_SIGNAL_COLOR
      : PATH_B_SIGNAL_COLOR;
}

function normaliseShape(shape: unknown): Pedal['shape'] {
  if (shape === 'square' || shape === 'circle' || shape === 'rectangle' || shape === 'rounded') {
    return shape;
  }
  return 'rounded';
}

function buildParameterEntries(pedal: Pedal): ParameterEntry[] {
  return pedal.parameterDefs && pedal.parameterDefs.length > 0
    ? pedal.parameterDefs.filter((definition) => !definition.hidden && !definition.gtx_name?.includes('.tone_')).map((definition) => {
        const min = Number.isFinite(Number(definition.min)) ? Number(definition.min) : 0;
        const max = Number.isFinite(Number(definition.max)) ? Number(definition.max) : 1;
        const fallbackValue = getDefaultPotValue(min, max, definition.pot_type, definition.step);
        const value = pedal.parameters?.[definition.key];

        return {
          key: definition.key,
          gtx_name: definition.gtx_name,
          label: definition.display_name || definition.label || definition.key,
          min,
          max,
          value: normalisePotValue(
            typeof value === 'number' ? value : fallbackValue,
            min,
            max,
            definition.pot_type,
            definition.step,
          ),
          defaultValue: normalisePotValue(
            definition.default_value != null && Number.isFinite(Number(definition.default_value))
              ? Number(definition.default_value) : fallbackValue,
            min, max, definition.pot_type, definition.step,
          ),
          pot_type: definition.pot_type,
          step: modulationControl(definition.gtx_name)?.step ?? definition.step,
        };
      })
    : Object.entries(pedal.parameters ?? {}).filter(([key]) => !key.startsWith('tone_')).map(([key, value]) => ({
        key,
        label: key,
        min: 0,
        max: 1,
        value: Number(value),
      }));
}

export function buildDefaultAmpInstance(loopId: LoopId): Pedal {
  const parameters = Object.fromEntries(
    (AMP_PARAMETER_DEFS ?? []).map((definition) => {
      const min = Number.isFinite(Number(definition.min)) ? Number(definition.min) : 0;
      const max = Number.isFinite(Number(definition.max)) ? Number(definition.max) : 1;
      const value = normalisePotValue(
        Number.isFinite(Number(definition.default_value))
          ? Number(definition.default_value)
          : getDefaultPotValue(min, max, definition.pot_type, definition.step),
        min,
        max,
        definition.pot_type,
        definition.step,
      );
      return [definition.key, value];
    }),
  );

  return {
    id: 'virtual-amp-stack',
    name: 'Virtual Amp',
    type: 'amp',
    color: paletteColor('virtualPedal', virtualPedalCategoryIndex('amp')),
    shape: 'rectangle',
    loopId,
    enabled: true,
    isVirtual: true,
    instanceId: `virtual-amp-stack-${loopId}`,
    parameters,
    parameterDefs: AMP_PARAMETER_DEFS?.map((definition) => ({ ...definition })) ?? [],
    metadata: {
      source_id: 'virtual-amp-stack',
      model_name: 'Virtual Amp',
      family: 'Houston',
      amp_stage_config: {
        head: { ...DEFAULT_STAGE_CONFIG.head },
        nam: { ...DEFAULT_STAGE_CONFIG.nam },
        ir: { ...DEFAULT_STAGE_CONFIG.ir },
      },
    },
  };
}

function Fader({
  value,
  onChange,
  onPreview,
  registerExternalPreview,
  min = 0,
  max = 1,
  step,
  label,
  height = 180,
  width = 56,
}: {
  value: number;
  onChange: (value: number) => void;
  onPreview?: (value: number, interactionId: string, sequence: number) => void;
  registerExternalPreview?: (handler: ((value: number) => void) | null) => void;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  height?: number;
  width?: number;
}) {
  const { renderedValue, pointerProps, keyboardProps } = useBoundedVerticalControl({
    value,
    min,
    max,
    step,
    interactionPrefix: 'virtual-pedal-fader',
    onCommit: onChange,
    onPreview,
    registerExternalPreview,
  });

  const shellWidth = Math.max(36, Math.round(width));
  const thumbWidth = Math.max(shellWidth + 10, Math.round(shellWidth * 1.16));
  const thumbHeight = Math.max(26, Math.round(shellWidth * 0.54));
  const trackWidth = Math.max(4, Math.round(shellWidth * 0.14));
  const containerWidth = Math.max(shellWidth + 20, Math.round(shellWidth * 1.42));
  const normalisedValue = (renderedValue - min) / (max - min);
  const clamped = Number.isFinite(normalisedValue) ? Math.max(0, Math.min(1, normalisedValue)) : 0;
  const handleOffset = (1 - clamped) * (height - thumbHeight - 8);

  return (
    <div className="flex flex-col items-center gap-2" style={{ width: containerWidth }}>
      <div
        className="relative cursor-ns-resize select-none"
        style={{ height, width: shellWidth, touchAction: 'none' }}
        role="slider"
        aria-label={label}
        aria-valuemin={Math.min(min, max)}
        aria-valuemax={Math.max(min, max)}
        aria-valuenow={renderedValue}
        aria-valuetext={potValueFormatter({ label, min, max })(renderedValue)}
        {...keyboardProps}
        {...pointerProps}
      >
        <div
          className="absolute inset-0 rounded-full"
          style={{
            background: 'radial-gradient(circle at 38% 20%, rgba(255,255,255,0.12) 0%, rgba(255,255,255,0.04) 16%, rgba(7,9,14,0.94) 56%, rgba(0,0,0,0.98) 100%)',
            boxShadow: `0 ${Math.max(8, shellWidth * 0.22)}px ${Math.max(16, shellWidth * 0.42)}px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.06)`,
          }}
        />
        <div
          className="absolute rounded-full"
          style={{
            inset: Math.max(2, shellWidth * 0.08),
            border: `${Math.max(2, shellWidth * 0.08)}px solid rgba(183,183,183,0.95)`,
            boxShadow: '0 0 0 1px rgba(255,255,255,0.06), inset 0 1px 2px rgba(255,255,255,0.12)',
          }}
        />
        <div
          className="absolute rounded-full"
          style={{
            inset: Math.max(7, shellWidth * 0.2),
            background: 'linear-gradient(180deg, rgba(12,12,12,0.98) 0%, rgba(0,0,0,0.96) 100%)',
            border: '1px solid rgba(255,255,255,0.04)',
            boxShadow: 'inset 0 1px 1px rgba(255,255,255,0.04), inset 0 -6px 12px rgba(0,0,0,0.38)',
          }}
        />
        <div
          className="absolute left-1/2 top-3 bottom-3 -translate-x-1/2 rounded-full"
          style={{
            width: trackWidth,
            background: 'linear-gradient(180deg, rgba(188,188,188,0.7) 0%, rgba(120,120,120,0.82) 45%, rgba(228,228,228,0.72) 100%)',
            boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.28), 0 0 0 1px rgba(255,255,255,0.05)',
          }}
        />
        <div
          className="absolute left-1/2 -translate-x-1/2 rounded-full"
          style={{
            top: handleOffset + 4,
            width: thumbWidth,
            height: thumbHeight,
            background: 'linear-gradient(180deg, rgba(235,235,235,0.98) 0%, rgba(192,192,192,0.96) 28%, rgba(138,138,138,0.98) 52%, rgba(222,222,222,0.94) 100%)',
            border: '1px solid rgba(0,0,0,0.52)',
            boxShadow: '0 8px 16px rgba(0,0,0,0.32), inset 0 1px 1px rgba(255,255,255,0.55), inset 0 -2px 4px rgba(0,0,0,0.18)',
          }}
        >
          <div
            className="absolute inset-[14%] rounded-full"
            style={{
              background: 'linear-gradient(180deg, rgba(22,22,22,0.92) 0%, rgba(6,6,6,0.98) 100%)',
              border: '1px solid rgba(255,255,255,0.08)',
              boxShadow: 'inset 0 1px 1px rgba(255,255,255,0.05), inset 0 -3px 6px rgba(0,0,0,0.35)',
            }}
          />
          <div
            className="absolute left-1/2 top-[22%] -translate-x-1/2 rounded-full"
            style={{
              width: Math.max(4, Math.round(thumbWidth * 0.08)),
              height: Math.max(9, Math.round(thumbHeight * 0.36)),
              background: 'linear-gradient(180deg, rgba(255,255,255,0.95) 0%, rgba(214,214,214,0.88) 100%)',
              boxShadow: '0 0 0 1px rgba(0,0,0,0.24)',
            }}
          />
        </div>
      </div>

      <div className="text-center">
        <div className="text-[12px] font-semibold uppercase tracking-[0.16em] text-white/86">
          {label}
        </div>
        <div className="text-[12px] text-white/58">
          {potValueFormatter({ label, min, max })(renderedValue)}
        </div>
      </div>
    </div>
  );
}

function ToggleControl({
  value,
  onChange,
  min = 0,
  max = 1,
  label,
  size = 88,
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  label: string;
  size?: number;
}) {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  const boundedValue = normalisePotValue(
    Number.isFinite(value) ? value : getDefaultPotValue(min, max, 'toggle'),
    min,
    max,
    'toggle',
  );
  const isActive = boundedValue >= (low + ((high - low) / 2));
  const nextValue = isActive ? low : high;
  const controlWidth = Math.max(108, Math.min(164, Math.round(size * 1.28)));
  const controlHeight = Math.max(70, Math.min(104, Math.round(size * 0.86)));
  const switchWidth = Math.max(84, Math.min(128, Math.round(controlWidth * 0.8)));
  const switchHeight = Math.max(44, Math.min(64, Math.round(controlHeight * 0.7)));
  const thumbSize = Math.max(30, Math.min(46, Math.round(switchHeight - 12)));
  const thumbInset = 6;
  const thumbLeft = isActive ? switchWidth - thumbSize - thumbInset : thumbInset;

  return (
    <button
      type="button"
      onClick={() => onChange(nextValue)}
      className="flex flex-col items-center gap-3 text-center"
      style={{ width: controlWidth }}
    >
      <div
        className={`relative overflow-hidden rounded-[1.8rem] border transition-all duration-150 ${
          isActive
            ? 'border-[#ffd7a4]/55 bg-[radial-gradient(circle_at_50%_20%,rgba(255,214,163,0.28),rgba(0,0,0,0)_70%)] shadow-[0_0_28px_rgba(255,175,74,0.18)]'
            : 'border-white/15 bg-black/35 shadow-[0_10px_24px_rgba(0,0,0,0.24)]'
        }`}
        style={{ width: switchWidth, height: switchHeight }}
      >
        <div className="absolute inset-[7px] rounded-[1.35rem] border border-white/10 bg-gradient-to-b from-white/8 via-transparent to-black/28" />
        <div
          className={`absolute top-1/2 -translate-y-1/2 rounded-full border transition-all duration-150 ${
            isActive
              ? 'border-[#ffe2ba]/45 bg-[linear-gradient(180deg,rgba(255,225,188,0.92),rgba(255,170,82,0.62))] shadow-[0_10px_20px_rgba(255,165,76,0.16)]'
              : 'border-black/45 bg-[linear-gradient(180deg,rgba(255,255,255,0.92),rgba(194,194,194,0.52))]'
          }`}
          style={{
            left: thumbLeft,
            width: thumbSize,
            height: thumbSize,
          }}
        />
        <div className={`absolute left-4 top-1/2 -translate-y-1/2 text-[10px] font-black uppercase tracking-[0.24em] ${isActive ? 'text-[#ffe5c0]' : 'text-white/32'}`}>On</div>
        <div className={`absolute right-4 top-1/2 -translate-y-1/2 text-[10px] font-black uppercase tracking-[0.24em] ${isActive ? 'text-white/32' : 'text-white/70'}`}>Off</div>
      </div>

      <div>
        <div className="text-[12px] font-semibold uppercase tracking-[0.16em] text-white/86">
          {label}
        </div>
        <div className="text-[12px] text-white/58">
          {isActive ? 'ON' : 'OFF'}
        </div>
      </div>
    </button>
  );
}

function bpmFromRelTimes(times: number[]): number | null {
  if (times.length < 2) {
    return null;
  }

  const deltas = [];
  for (let index = 1; index < times.length; index += 1) {
    const delta = times[index] - times[index - 1];
    if (delta > 0) {
      deltas.push(delta);
    }
  }

  if (deltas.length === 0) {
    return null;
  }

  const averageDelta = deltas.reduce((sum, delta) => sum + delta, 0) / deltas.length;
  return averageDelta > 0 ? 60000 / averageDelta : null;
}

function clampValue(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function TapTempoControl({
  value,
  onChange,
  onTap,
  min = 24,
  max = 360,
  size = 118,
}: {
  value: number;
  onChange: (value: number) => void;
  onTap: () => void;
  min?: number;
  max?: number;
  size?: number;
}) {
  const boundedValue = clampValue(Number.isFinite(value) ? value : min, min, max);
  const beatIntervalMs = boundedValue > 0 ? 60000 / boundedValue : 0;
  const pulseTimeoutRef = useRef<number | null>(null);
  const [isPulseActive, setIsPulseActive] = useState(false);

  useEffect(() => {
    if (!Number.isFinite(boundedValue) || boundedValue <= 0) {
      setIsPulseActive(false);
      return;
    }

    const triggerPulse = () => {
      setIsPulseActive(true);
      if (pulseTimeoutRef.current !== null) {
        window.clearTimeout(pulseTimeoutRef.current);
      }
      pulseTimeoutRef.current = window.setTimeout(() => {
        setIsPulseActive(false);
      }, Math.max(80, Math.min(180, beatIntervalMs * 0.32)));
    };

    triggerPulse();
    const intervalId = window.setInterval(triggerPulse, beatIntervalMs);
    return () => {
      window.clearInterval(intervalId);
      if (pulseTimeoutRef.current !== null) {
        window.clearTimeout(pulseTimeoutRef.current);
      }
    };
  }, [beatIntervalMs, boundedValue]);

  const adjust = (delta: number) => {
    onChange(clampValue(Math.round(boundedValue + delta), min, max));
  };

  return (
    <div className="flex flex-col items-center gap-2" style={{ width: size }}>
      <div
        className="grid overflow-hidden rounded-[1.05rem] border border-white/16 bg-black/28 shadow-[0_14px_28px_rgba(0,0,0,0.28)]"
        style={{ width: size, height: size, gridTemplateRows: '1fr 1.32fr 1fr' }}
      >
        <button
          type="button"
          onClick={() => adjust(1)}
          className="flex items-center justify-center border-b border-white/10 bg-white/8 text-white/84 transition-all hover:bg-white/14 active:bg-white/18"
          aria-label="Increase tempo"
        >
          <Plus className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={onTap}
          className={`flex items-center justify-center text-[1.34rem] font-black tracking-[0.08em] text-white/94 transition-all ${
            isPulseActive
              ? 'bg-[rgba(255,184,76,0.2)] shadow-[inset_0_0_26px_rgba(255,184,76,0.18)]'
              : 'bg-white/5'
          }`}
          aria-label="Tap Tempo"
        >
          {Math.round(boundedValue)}
        </button>
        <button
          type="button"
          onClick={() => adjust(-1)}
          className="flex items-center justify-center border-t border-white/10 bg-white/8 text-white/84 transition-all hover:bg-white/14 active:bg-white/18"
          aria-label="Decrease tempo"
        >
          <Minus className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}

type DetailControlKind = 'fader' | 'knob' | 'toggle' | 'tap';

interface DetailControl {
  parameter: ParameterEntry;
  kind: DetailControlKind;
}

interface DetailControlColumn {
  fader: ParameterEntry;
  knob?: ParameterEntry;
}

type DetailControlPage =
  | { kind: 'columns'; columns: DetailControlColumn[]; controls: DetailControl[] }
  | { kind: 'controls'; controls: DetailControl[] };

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function detailParameterId(parameter: ParameterEntry): string {
  return `vl-detail-param-${parameter.key}`;
}

function detailControlKind(parameter: ParameterEntry): DetailControlKind {
  if (isTapPot(parameter.pot_type)) {
    return 'tap';
  }
  if (isFaderPot(parameter.pot_type)) {
    return 'fader';
  }
  if (isTogglePot(parameter.pot_type)) {
    return 'toggle';
  }
  return 'knob';
}

function detailTopRowCount(controlCount: number): number {
  if (controlCount <= 2) {
    return controlCount;
  }
  if (controlCount % 2 === 1) {
    return Math.ceil(controlCount / 2);
  }
  if (controlCount > DETAIL_PAGE_COLUMN_COUNT) {
    return Math.ceil(controlCount / 2);
  }
  return controlCount;
}

const PEDAL_BYPASS_DROP_PX = SLOT_HEIGHT_PX / 2 + BYPASS_EDGE_CLEARANCE;

function LoopConnector({ leftBypassed, rightBypassed, tileHeight = SLOT_HEIGHT_PX, width }: {
  leftBypassed: boolean;
  rightBypassed: boolean;
  tileHeight?: number;
  width?: number;
}) {
  const joined = leftBypassed && rightBypassed;
  // Meet each bypass at its outer lead, before the turn around the enclosure.
  return <div aria-hidden="true" className="flex min-w-0 shrink-0 items-center" style={{
    width,
    paddingLeft: !joined && leftBypassed ? PHYSICAL_BYPASS_LEAD : 0,
    paddingRight: !joined && rightBypassed ? PHYSICAL_BYPASS_LEAD : 0,
    transform: joined ? `translateY(${tileHeight / 2 + BYPASS_EDGE_CLEARANCE}px)` : undefined,
  }}>
    <span data-signal-connector-color="var(--bypass-signal-color)" className="h-[9px] w-full" style={{ backgroundColor: 'var(--bypass-signal-color)' }} />
  </div>;
}

function showsDualNam(nam: AmpStageConfig['nam'], mode: NamMode) {
  return mode !== 'single' && nam.dualMode && Boolean(nam.fileA?.trim() && nam.fileB?.trim());
}

function BlockBypassIndicator() {
  return <CircleSlash aria-hidden="true" strokeWidth={3} data-block-bypass-indicator
    className="pointer-events-none absolute right-2 top-2 z-[39] size-6 rounded-full bg-[var(--app-surface)] text-red-500" />;
}

function LoopRouteMarker({ label, value, end = false, color = 'var(--bypass-signal-color)' }: { label: string; value: string; end?: boolean; color?: string }) {
  return <span role="img" aria-label={`${label} ${value}`} className={`absolute top-1/2 flex size-[var(--route-marker-size)] -translate-y-1/2 flex-col items-center justify-center rounded-full border-[3px] bg-[var(--app-surface)] text-center text-lg font-bold leading-none ${end ? 'right-0' : 'left-0'}`}
    style={{ borderColor: color, color }}>{label}<span>{value}</span></span>;
}

function EffectsLoopBoard({ slotCount, loop, bus, status, children, renderAmp, blend, lastSlotBypassed, firstSlotBypassed, ampInputBypassed, cabBypassed }: {
  slotCount: number;
  loop: LoopId;
  bus?: BusId;
  status: ReactNode;
  children: ReactNode;
  renderAmp: (cabGap: number) => ReactNode;
  blend: ReactNode;
  lastSlotBypassed: boolean;
  firstSlotBypassed: boolean;
  ampInputBypassed: boolean;
  cabBypassed: boolean;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0, pedalHeight: 0 });
  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const measure = () => {
      // Reserve room for the open drawer so drop targets stay in place.
      const drawerHeight = Math.min(LIBRARY_DRAWER_MAX_HEIGHT, window.innerHeight * LIBRARY_DRAWER_HEIGHT_VH / 100);
      setViewport({ width: element.clientWidth, height: element.clientHeight,
        pedalHeight: window.innerHeight - drawerHeight - element.getBoundingClientRect().top });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Fit five movable pedals. Extra playground slots retain their size and scroll.
  const extraSlots = Math.max(0, slotCount - MAX_MOVABLE_VIRTUAL_PEDALS);
  const visibleSlots = slotCount - extraSlots;
  const pedalTilesWidth = visibleSlots * SLOT_WIDTH_PX;
  const ampTilesWidth = LOOP_AMP_WIDTH + LOOP_CAB_SIZE + LOOP_INPUT_CARD_WIDTH;
  const minRowWidth = Math.max(pedalTilesWidth + (visibleSlots - 1) * LOOP_PEDAL_GAP, ampTilesWidth + 2 * LOOP_SLOT_GAP);
  // Match the preset board's displayed routing-chip diameter before scaling this board.
  const markerSize = PROTOTYPE_INSERT_DIAMETER * Math.max(0, viewport.width - 24) / PROTOTYPE_BOARD_WIDTH;
  const margin = markerSize + 16;
  const fitHeight = LOOP_ROW_HEIGHT + LOOP_AMP_ROW_GAP + LOOP_CAB_SIZE + 2 * LOOP_FRAME_PADDING;
  const scale = viewport.width && viewport.height
    ? Math.max(0.1, Math.min(1, (viewport.width - 2 * margin) / minRowWidth, (viewport.height - 12 - markerSize / 2) / fitHeight,
      (viewport.pedalHeight - markerSize / 2 - 4) / (LOOP_ROW_HEIGHT / 2 + PEDAL_BYPASS_DROP_PX)))
    : 1;
  const visibleWidth = Math.max(minRowWidth + 2 * margin / scale, viewport.width / scale);
  const sidePadding = margin / scale;
  const rowWidth = visibleWidth - 2 * sidePadding;
  const pedalGap = (rowWidth - pedalTilesWidth) / Math.max(1, visibleSlots - 1);
  const ampGap = (rowWidth - ampTilesWidth) / 2;
  const slotPitch = SLOT_WIDTH_PX + pedalGap;
  const boardWidth = visibleWidth + extraSlots * slotPitch;
  return (
    <div className="flex h-full flex-col">
      <div ref={viewportRef} className="min-h-0 flex-1">
        <div className="relative mx-auto overflow-clip" style={{ width: boardWidth * scale, height: fitHeight * scale + markerSize / 2 }}>
          <div className="absolute left-0 top-0 origin-top-left" style={{ width: boardWidth, transform: `scale(${scale})`, '--route-marker-size': `${markerSize / scale}px` } as CSSProperties}>
            <section data-virtual-effects-loop={loop} aria-label="Effects Loop"
              className="relative grid items-center"
              style={{ height: LOOP_ROW_HEIGHT, paddingLeft: sidePadding,
                gridTemplateColumns: Array(slotCount).fill(`${SLOT_WIDTH_PX}px`).join(` ${pedalGap}px `) }}>
              <span data-loop-signal-lead="input"
                className="pointer-events-none absolute left-[4px] h-[9px] -translate-y-1/2"
                style={{ width: sidePadding - 4, top: LOOP_ROW_HEIGHT / 2 + (firstSlotBypassed ? PEDAL_BYPASS_DROP_PX : 0),
                  backgroundColor: 'var(--bypass-signal-color)' }}>
                <LoopRouteMarker label={bus ? 'Bus' : 'No'} value={bus ?? 'Bus'}
                  color={bus === 'A' ? PATH_A_SIGNAL_COLOR : bus === 'B' ? PATH_B_SIGNAL_COLOR : FLAME_THEME_COLOR} />
              </span>
              <span data-loop-signal-lead="output"
                className="pointer-events-none absolute right-[4px] h-[9px] -translate-y-1/2"
                style={{
                  left: sidePadding + (slotCount - 1) * slotPitch + SLOT_WIDTH_PX,
                  top: LOOP_ROW_HEIGHT / 2 + (lastSlotBypassed ? PEDAL_BYPASS_DROP_PX : 0),
                  backgroundColor: 'var(--bypass-signal-color)',
                }}><LoopRouteMarker label="Row" value="2" end /></span>
              {children}
            </section>
            <section aria-label="Amp Stack" className="relative grid items-center" style={{
              marginTop: LOOP_AMP_ROW_GAP, paddingBlock: LOOP_FRAME_PADDING,
              paddingLeft: sidePadding,
              gridTemplateColumns: `${LOOP_AMP_WIDTH + ampGap + LOOP_CAB_SIZE}px ${ampGap + LOOP_INPUT_CARD_WIDTH}px`,
            }}>
              <span data-loop-signal-lead="amp-input"
                className="pointer-events-none absolute left-[4px] h-[9px] -translate-y-1/2"
                style={{
                  width: sidePadding - 4,
                  top: LOOP_FRAME_PADDING + LOOP_CAB_SIZE / 2
                    + (ampInputBypassed ? LOOP_CAB_SIZE / 2 + BYPASS_EDGE_CLEARANCE : 0),
                  backgroundColor: 'var(--bypass-signal-color)',
                }}><LoopRouteMarker label="Row" value="1" /></span>
              {renderAmp(ampGap)}
              <div className="flex min-w-0 items-center" style={{ height: LOOP_CAB_SIZE }}>
                <LoopConnector width={ampGap} tileHeight={LOOP_CAB_SIZE} leftBypassed={cabBypassed} rightBypassed={false} />
                <div className="h-full min-w-0 flex-1">{blend}</div>
              </div>
            </section>
          </div>
        </div>
      </div>
      {status}
    </div>
  );
}

const DraggableLibraryCard = memo(function DraggableLibraryCard({
  pedal,
  disabled = false,
  replacesNam = false,
  onClick,
  isDragging = false,
  onDragPointerDown,
  dragHandleProps,
  footswitchId,
  footswitchSelected = false,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
}: {
  pedal: Pedal;
  disabled?: boolean;
  replacesNam?: boolean;
  onClick?: (pedal: Pedal) => void;
  isDragging?: boolean;
  onDragPointerDown?: (pedal: Pedal, event: ReactPointerEvent<HTMLButtonElement>) => void;
  dragHandleProps?: PointerDragHandleProps;
  footswitchId?: string;
  footswitchSelected?: boolean;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
}) {
  const canDrag = !disabled && pedal.type !== 'amp' && Boolean(onDragPointerDown);
  return (
    <div
      data-footswitch-nav-id={footswitchId}
      data-footswitch-selected={footswitchSelected || undefined}
      data-footswitch-fine={footswitchSelected && footswitchFineMode ? true : undefined}
      className={`relative select-none transition-all ${disabled ? 'opacity-45' : 'hover:scale-[1.01]'}`}
      style={{
        width: `${DRAWER_PEDAL_WIDTH}px`,
        height: `${DRAWER_PEDAL_HEIGHT}px`,
        opacity: isDragging ? 0.42 : undefined,
      }}
    >
      <button
        type="button"
        aria-label={`${replacesNam ? 'Replace NAM with' : canDrag ? 'Add or drag' : 'Add'} ${pedal.name}`}
        onClick={() => onClick?.(pedal)}
        disabled={disabled}
        onPointerDown={
          canDrag && onDragPointerDown
            ? (event) => onDragPointerDown(pedal, event)
            : undefined
        }
        {...dragHandleProps}
        className={`h-full w-full ${disabled ? 'cursor-not-allowed' : canDrag ? 'touch-none cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
      >
        <VirtualPedalArtwork loopPreview pedal={pedal} showName className="h-full w-full rounded-xl" />
      </button>
      <FootswitchSelectionOverlay
        selected={footswitchSelected}
        fineMode={footswitchFineMode}
        expressionPedal={footswitchExpressionPedal}
        radius="0.85rem"
      />
    </div>
  );
});

function PedalDetailPanel({
  pedal,
  onClose,
  onParameterChange,
  onParameterPreview,
}: {
  pedal: Pedal;
  onClose: () => void;
  onParameterChange: (paramName: string, value: number) => void;
  onParameterPreview?: (paramName: string, value: number, interactionId: string, sequence: number) => void;
}) {
  const pedalIdentity = pedal.instanceId ?? pedal.id;
  const baseParameterEntries = useMemo(() => buildParameterEntries(pedal), [pedal]);
  const parameterEntries = baseParameterEntries;
  const expressionPreviewHandlersRef = useRef(new Map<string, (value: number) => void>());
  const registerExpressionPreview = useCallback((key: string, handler: ((value: number) => void) | null) => {
    if (handler) {
      expressionPreviewHandlersRef.current.set(key, handler);
    } else {
      expressionPreviewHandlersRef.current.delete(key);
    }
  }, []);
  const tapTimesRef = useRef<Record<string, number[]>>({});
  const [detailPageIndex, setDetailPageIndex] = useState(0);
  const [detailPageInitialId, setDetailPageInitialId] = useState<string | null>(null);
  const knobTheme = getPedalKnobTheme(pedal);
  const isEnabled = pedal.enabled !== false;

  const faders = useMemo(
    () => parameterEntries.filter((parameter) => isFaderPot(parameter.pot_type)),
    [parameterEntries],
  );
  const toggles = useMemo(
    () => parameterEntries.filter((parameter) => isTogglePot(parameter.pot_type)),
    [parameterEntries],
  );
  const knobs = useMemo(
    () => parameterEntries.filter((parameter) => (
      !isTapPot(parameter.pot_type) &&
      !isFaderPot(parameter.pot_type) &&
      !isTogglePot(parameter.pot_type)
    )),
    [parameterEntries],
  );

  const detailPages = useMemo<DetailControlPage[]>(() => {
    const tapControls = parameterEntries
      .filter((parameter) => isTapPot(parameter.pot_type))
      .map((parameter): DetailControl => ({ parameter, kind: 'tap' }));

    const shouldPairFaders = (
      faders.length > 0 &&
      knobs.length >= faders.length &&
      toggles.length === 0 &&
      tapControls.length === 0
    );

    if (shouldPairFaders) {
      return chunkArray(
        faders.map((fader, index): DetailControlColumn => ({
          fader,
          knob: knobs[index],
        })),
        DETAIL_PAGE_COLUMN_COUNT,
      ).map((columns): DetailControlPage => ({
        kind: 'columns',
        columns,
        controls: columns.flatMap((column) => (
          column.knob
            ? [
                { parameter: column.fader, kind: 'fader' as const },
                { parameter: column.knob, kind: 'knob' as const },
              ]
            : [{ parameter: column.fader, kind: 'fader' as const }]
        )),
      }));
    }

    const shouldPageFadersOnly = (
      faders.length > 0 &&
      knobs.length === 0 &&
      toggles.length === 0 &&
      tapControls.length === 0
    );

    if (shouldPageFadersOnly) {
      return chunkArray(
        faders.map((parameter): DetailControl => ({ parameter, kind: 'fader' })),
        DETAIL_PAGE_COLUMN_COUNT,
      ).map((controls): DetailControlPage => ({ kind: 'controls', controls }));
    }

    return chunkArray(
      parameterEntries.map((parameter): DetailControl => ({
        parameter,
        kind: detailControlKind(parameter),
      })),
      DETAIL_PAGE_COLUMN_COUNT * 2,
    ).map((controls): DetailControlPage => ({ kind: 'controls', controls }));
  }, [faders, knobs, parameterEntries, toggles.length]);

  const pageCount = Math.max(1, detailPages.length);
  const activePage = detailPages[Math.min(detailPageIndex, pageCount - 1)] ?? null;
  const visibleControls = activePage?.controls ?? [];
  const visibleControlPositions = useMemo(() => {
    const positions = new Map<string, { row: number; col: number }>();
    if (!activePage) {
      return positions;
    }

    if (activePage.kind === 'columns') {
      activePage.columns.forEach((column, columnIndex) => {
        positions.set(detailParameterId(column.fader), { row: 0, col: columnIndex });
        if (column.knob) {
          positions.set(detailParameterId(column.knob), { row: 1, col: columnIndex });
        }
      });
      return positions;
    }

    const topCount = detailTopRowCount(activePage.controls.length);
    const bottomCount = Math.max(0, activePage.controls.length - topCount);
    const bottomOffset = bottomCount > 0 ? (topCount - bottomCount) / 2 : 0;
    activePage.controls.forEach((control, index) => {
      if (index < topCount) {
        positions.set(detailParameterId(control.parameter), { row: 0, col: index });
        return;
      }
      positions.set(detailParameterId(control.parameter), {
        row: 1,
        col: (index - topCount) + bottomOffset,
      });
    });
    return positions;
  }, [activePage]);

  const selectedInitialId = (
    detailPageInitialId &&
    visibleControls.some((control) => detailParameterId(control.parameter) === detailPageInitialId)
  )
    ? detailPageInitialId
    : visibleControls[0]
      ? detailParameterId(visibleControls[0].parameter)
      : null;

  const knobSize = parameterEntries.length >= 8 ? 98 : 118;
  const tapSize = knobSize;
  const toggleSize = Math.max(90, knobSize - 8);
  const hasColumnLayout = activePage?.kind === 'columns';
  const faderHeight = hasColumnLayout
    ? 218
    : faders.length > 0
      ? 306
      : Math.max(220, Math.round(knobSize * 2));
  const faderWidth = Math.max(56, Math.round(knobSize * 0.52));

  useEffect(() => {
    setDetailPageIndex(0);
    setDetailPageInitialId(null);
    tapTimesRef.current = {};
  }, [pedalIdentity]);

  useEffect(() => {
    setDetailPageIndex((current) => Math.min(current, Math.max(0, detailPages.length - 1)));
  }, [detailPages.length]);

  const changeParameterBy = useCallback((parameter: ParameterEntry, direction: 1 | -1) => {
    const low = Math.min(parameter.min, parameter.max);
    const high = Math.max(parameter.min, parameter.max);
    if (isDelayTime(parameter.gtx_name)) {
      onParameterChange(parameter.key, nudgeDelayTime(parameter.value, low, high, direction));
      return;
    }
    if (isTogglePot(parameter.pot_type)) {
      onParameterChange(parameter.key, direction > 0 ? high : low);
      return;
    }
    const step = footswitchValueStep(parameter.min, parameter.max, parameter.step);
    const nextValue = normalisePotValue(
      parameter.value + (direction * step),
      parameter.min,
      parameter.max,
      parameter.pot_type,
      parameter.step,
    );
    onParameterChange(parameter.key, nextValue);
  }, [onParameterChange]);
  const setParameterValue = useCallback((parameter: ParameterEntry, value: number) => {
    onParameterChange(
      parameter.key,
      normalisePotValue(value, parameter.min, parameter.max, parameter.pot_type, parameter.step),
    );
  }, [onParameterChange]);
  const registerTapTempo = useCallback((parameter: ParameterEntry) => {
    const now = Date.now();
    const nextTimes = tempoTapHistory(tapTimesRef.current[parameter.key] ?? [], now, Math.min(parameter.min, parameter.max));
    tapTimesRef.current = {
      ...tapTimesRef.current,
      [parameter.key]: nextTimes,
    };

    const nextBpm = bpmFromRelTimes(nextTimes);
    if (nextBpm === null) {
      return;
    }
    const low = Math.min(parameter.min, parameter.max);
    const high = Math.max(parameter.min, parameter.max);
    setParameterValue(parameter, clampValue(nextBpm, low, high));
  }, [setParameterValue]);
  const expressionParameterValue = useCallback((parameter: ParameterEntry, value: number) => (
    normalisePotValue(
      valueFromExpression(value, parameter.min, parameter.max, parameter.step),
      parameter.min,
      parameter.max,
      parameter.pot_type,
      parameter.step,
    )
  ), []);
  const handleDetailNavigate = useCallback((direction: FootswitchDirection, currentItem: FootswitchNavItem | null) => {
    if (direction !== 'left' && direction !== 'right') {
      return false;
    }
    if (visibleControls.length === 0) {
      return true;
    }

    const currentIndex = Math.max(
      0,
      visibleControls.findIndex((control) => detailParameterId(control.parameter) === currentItem?.id),
    );
    const delta = direction === 'right' ? 1 : -1;
    const nextIndex = currentIndex + delta;
    if (nextIndex >= 0 && nextIndex < visibleControls.length) {
      return detailParameterId(visibleControls[nextIndex].parameter);
    }

    if (pageCount <= 1) {
      const wrappedIndex = delta > 0 ? 0 : visibleControls.length - 1;
      return detailParameterId(visibleControls[wrappedIndex].parameter);
    }

    const nextPageIndex = delta > 0
      ? (detailPageIndex + 1) % pageCount
      : (detailPageIndex - 1 + pageCount) % pageCount;
    const nextPage = detailPages[nextPageIndex];
    const nextPageControls = nextPage?.controls ?? [];
    const nextControl = delta > 0
      ? nextPageControls[0]
      : nextPageControls[nextPageControls.length - 1];
    setDetailPageInitialId(nextControl ? detailParameterId(nextControl.parameter) : null);
    setDetailPageIndex(nextPageIndex);
    return true;
  }, [detailPageIndex, detailPages, pageCount, visibleControls]);
  const footswitchParameterItems = useMemo<FootswitchNavItem[]>(() => (
    visibleControls.map(({ parameter, kind }, index) => {
      const id = detailParameterId(parameter);
      const position = visibleControlPositions.get(id) ?? { row: 0, col: index };
      const isTapControl = kind === 'tap';
      return {
        id,
        row: position.row,
        col: position.col,
        label: parameter.label,
        selectEntersFineMode: true,
        incrementLabel: 'Value +',
        decrementLabel: 'Value -',
        fineLeftLabel: 'Prev',
        fineRightLabel: isTapControl ? 'Tap' : 'Next',
        onIncrement: () => changeParameterBy(parameter, 1),
        onDecrement: () => changeParameterBy(parameter, -1),
        onFineRight: isTapControl ? () => registerTapTempo(parameter) : undefined,
        onExpressionPreview: (value) => {
          expressionPreviewHandlersRef.current.get(parameter.key)?.(
            expressionParameterValue(parameter, value),
          );
        },
        onExpressionAudiblePreview: (value, _event, interaction) => {
          onParameterPreview?.(
            parameter.key,
            expressionParameterValue(parameter, value),
            interaction.interactionId,
            interaction.sequence,
          );
        },
        onExpressionCommit: (value) => {
          onParameterChange(parameter.key, expressionParameterValue(parameter, value));
        },
      };
    })
  ), [
    changeParameterBy,
    expressionParameterValue,
    onParameterChange,
    onParameterPreview,
    registerTapTempo,
    visibleControlPositions,
    visibleControls,
  ]);
  const footswitchNav = useFootswitchNavigation({
    active: true,
    items: footswitchParameterItems,
    initialSelectedId: selectedInitialId,
    selectionScope: `vl-detail-${pedalIdentity}-${detailPageIndex}`,
    onHoldSelect: onClose,
    onNavigate: handleDetailNavigate,
    preserveFineModeOnSelectionScopeChange: true,
  });
  const renderFootswitchParameter = (parameter: ParameterEntry, node: ReactNode) => {
    const footswitchId = detailParameterId(parameter);
    return (
      <div
        key={parameter.key}
        {...footswitchNav.selectableProps(footswitchId)}
        className="relative flex flex-col items-center"
      >
        {node}
        <FootswitchSelectionOverlay
          selected={footswitchNav.isSelected(footswitchId)}
          fineMode={footswitchNav.fineMode}
          expressionPedal={footswitchNav.expressionPedal}
          radius="1rem"
        />
      </div>
    );
  };
  const renderParameterControl = (parameter: ParameterEntry, kind: DetailControlKind) => (
    renderFootswitchParameter(parameter, kind === 'fader' ? (
      <Fader
        value={parameter.value}
        onChange={(newValue) => onParameterChange(parameter.key, newValue)}
        onPreview={onParameterPreview
          ? (newValue, interactionId, sequence) => (
              onParameterPreview(parameter.key, newValue, interactionId, sequence)
            )
          : undefined}
        registerExternalPreview={(handler) => registerExpressionPreview(parameter.key, handler)}
        min={parameter.min}
        max={parameter.max}
        step={parameter.step}
        label={parameter.label}
        height={faderHeight}
        width={faderWidth}
      />
    ) : kind === 'toggle' ? (
      <ToggleControl
        value={parameter.value}
        onChange={(newValue) => onParameterChange(parameter.key, newValue)}
        min={parameter.min}
        max={parameter.max}
        label={parameter.label}
        size={toggleSize}
      />
    ) : kind === 'tap' ? (
      <TapTempoControl
        value={parameter.value}
        onChange={(newValue) => setParameterValue(parameter, newValue)}
        onTap={() => registerTapTempo(parameter)}
        min={Math.min(parameter.min, parameter.max)}
        max={Math.max(parameter.min, parameter.max)}
        size={tapSize}
      />
    ) : (
      <KnobControl
        {...delayTimeKnobProps(parameter.gtx_name, {
          logarithmic: modulationControlIsLogarithmic(parameter.gtx_name),
          defaultValue: parameter.defaultValue, value: parameter.value,
          min: parameter.min, max: parameter.max, step: parameter.step,
          onChange: (value) => onParameterChange(parameter.key, value),
          onPreview: onParameterPreview ? (value, interactionId, sequence) => onParameterPreview(parameter.key, value, interactionId, sequence) : undefined,
          registerExternalPreview: (handler) => registerExpressionPreview(parameter.key, handler),
          valueFormatter: pedalPotValueFormatter(pedal, parameter),
        })}
        label={parameter.label}
        color={knobTheme.accentColor}
        labelColor={knobTheme.labelColor}
        markerColor={knobTheme.markerColor}
        size={knobSize}
        showValue={isSteppedPot(parameter.pot_type)}
        resetOnDoubleClick
      />
    ))
  );
  const renderControlPage = () => {
    if (!activePage) {
      return (
        <div className="flex h-full min-h-[18rem] items-center justify-center rounded-[1.5rem] border border-white/12 bg-black/24 text-center">
          <div>
            <div className="text-[1.1rem] font-semibold text-white/86">No Editable Parameters</div>
            <div className="mt-2 text-[0.95rem] text-white/46">This pedal is loaded, but it doesn&apos;t expose tweakable controls here yet.</div>
          </div>
        </div>
      );
    }

    if (activePage.kind === 'columns') {
      return (
        <div className="flex h-full flex-col justify-start gap-4">
          <div
            className="grid items-start justify-items-center gap-5"
            style={{ gridTemplateColumns: `repeat(${Math.max(1, activePage.columns.length)}, minmax(0, 1fr))` }}
          >
            {activePage.columns.map((column) => (
              <div key={column.fader.key} className="flex min-w-0 flex-col items-center gap-5">
                {renderParameterControl(column.fader, 'fader')}
                {column.knob ? renderParameterControl(column.knob, 'knob') : null}
              </div>
            ))}
          </div>
        </div>
      );
    }

    const topCount = detailTopRowCount(activePage.controls.length);
    const topControls = activePage.controls.slice(0, topCount);
    const bottomControls = activePage.controls.slice(topCount);
    const controlWidth = Math.max(108, knobSize + 16);

    return (
      <div className="flex h-full min-h-[18rem] flex-col justify-start gap-8">
        <div className="flex w-full items-start justify-center gap-8">
          {topControls.map((control) => (
            <div key={control.parameter.key} className="flex justify-center" style={{ width: controlWidth }}>
              {renderParameterControl(control.parameter, control.kind)}
            </div>
          ))}
        </div>
        {bottomControls.length > 0 ? (
          <div className="flex w-full items-start justify-center gap-8">
            {bottomControls.map((control) => (
              <div key={control.parameter.key} className="flex justify-center" style={{ width: controlWidth }}>
                {renderParameterControl(control.parameter, control.kind)}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <motion.aside
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16, ease: 'easeOut' }}
      className="absolute bottom-0 right-0 top-20 z-30 w-full overflow-hidden border-l shadow-2xl md:w-[min(46vw,48rem)]"
      style={{
        borderColor: 'var(--app-topbar-border)',
        background: 'var(--app-surface)',
      }}
      onClick={onClose}
    >
      <div className="flex h-full flex-col p-4 md:p-5">
        <div className="relative min-h-0 flex-1 overflow-y-auto" onClick={(event) => event.stopPropagation()}>
          <div className="relative h-full">
            <div className="absolute inset-0 rounded-[2rem] opacity-35 blur-3xl" style={colorSurfaceStyle(pedal.color)} />
            <div className="absolute inset-0 translate-y-2 rounded-[2rem] bg-black/35 blur-[6px]" />

            <div
              className={`relative flex h-full min-h-full flex-col overflow-hidden rounded-[2rem] border-4 border-white/28 shadow-2xl ${isEnabled ? '' : 'brightness-[0.82] saturate-[0.45]'}`}
              style={colorSurfaceStyle(pedal.color)}
            >
              <div className="absolute inset-0 bg-black/18" />

              <div className="relative z-10 grid h-20 grid-cols-[5rem_minmax(0,1fr)_5rem] border-b border-black/35">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex h-full w-full items-center justify-center rounded-tl-[1.65rem] border-r border-white/14 bg-black/24 text-white/78 transition-all hover:bg-white/10 hover:text-white"
                  data-page-back
                  aria-label="Close pedal controls"
                  title="Back"
                >
                  <ArrowLeft className="h-8 w-8" />
                </button>
                <div className="flex min-w-0 items-center justify-center px-4 text-center">
                  <div className="truncate text-[1.45rem] font-black uppercase tracking-[0.18em] text-white/95">
                    {pedal.name}
                  </div>
                </div>
                <div aria-hidden="true" />
              </div>

              <div className="relative z-10 min-h-0 flex-1 px-5 py-6">
                {renderControlPage()}
                {pageCount > 1 ? (
                  <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-white/14 bg-black/32 px-3 py-1 text-[0.68rem] font-black uppercase tracking-[0.18em] text-white/68">
                    Page {Math.min(detailPageIndex + 1, pageCount)} / {pageCount}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>
      <FootswitchHintOverlay fineMode={footswitchNav.fineMode} expressionPedal={footswitchNav.expressionPedal} labels={footswitchNav.labels} visible={footswitchNav.labelsVisible} />
    </motion.aside>
  );
}

function SvgPedalDetailPanel({
  pedal,
  loopId,
  loopEnabled,
  runtimeEnabled = true,
  onClose,
  onToggleEnabled,
  onParameterChange,
  onParameterPreview,
  onExpressionAssignmentChange,
  namFiles = [],
  onBrowseTones,
  onNamFileChange,
  onNamError,
}: {
  pedal: Pedal;
  loopId: LoopId;
  loopEnabled: boolean;
  runtimeEnabled?: boolean;
  onClose: () => void;
  onToggleEnabled: () => void;
  onParameterChange: (paramName: string, value: number) => void;
  onParameterPreview?: (paramName: string, value: number, interactionId: string, sequence: number) => void;
  onExpressionAssignmentChange: ParameterAssignmentChange;
  namFiles?: AmpAssetFile[];
  onBrowseTones?: () => void;
  onNamFileChange?: (file: AmpAssetFile) => Promise<void>;
  onNamError?: (message: string) => void;
}) {
  const trackingStatus = useHarmoniserStatus(pedal, loopId, runtimeEnabled && loopEnabled);
  const bypassPlacement = virtualPedalBypassPlacement(pedal);
  const wah = useMemo(() => virtualPedalWahRocker(pedal), [pedal]);
  const parameters = useMemo(() => buildParameterEntries(pedal), [pedal]);
  const modulationHz = pedal.id === 'mod-ltvir' ? Number(pedal.metadata?.ltvir_hz) : 0;
  const bassMode = parameters.find(parameter => parameter.key === 'bass_mode' && isTogglePot(parameter.pot_type));
  const freeze = pedal.id === 'mod-ltvir' ? parameters.find(parameter => parameter.key === 'freeze') : undefined;
  const frozen = !!freeze && freeze.value >= 0.5;
  const modeSwitch = freeze ?? bassMode;
  const artworkParameters = useMemo(() => parameters.filter(parameter =>
    parameter !== modeSwitch && (!freeze || parameter.key !== (frozen ? 'rate' : 'phase_position'))),
    [parameters, modeSwitch, freeze, frozen]);
  const artworkControlPlacements = useMemo(() => new Map(
    virtualPedalControlPlacements(pedal).map((placement) => [placement.parameterKey, placement]),
  ), [pedal]);
  // Exact artwork exposes all of its controls at once, so every visible pot or
  // fader must remain interactive. Only the generated fallback uses pages.
  const pages = useMemo(() => artworkControlPlacements.size > 0
    ? [artworkParameters]
    : chunkArray(artworkParameters, 6), [artworkControlPlacements.size, artworkParameters]);
  const [pageIndex, setPageIndex] = useState(0);
  const [expressionOpen, setExpressionOpen] = useState(false);
  const [assignmentMode, setAssignmentMode] = useState<'expression' | 'modifiers'>('expression');
  const [zoomRequested, setZoomRequested] = useState(true);
  const [filePickerOpen, setFilePickerOpen] = useState(false);
  const activePage = pages[Math.min(pageIndex, Math.max(0, pages.length - 1))] ?? [];
  const zoomed = zoomRequested && activePage.length > 0;
  const knobPositions = VIRTUAL_PEDAL_KNOB_LAYOUTS[Math.max(1, activePage.length)] ?? [];
  const [previewParameters, setPreviewParameters] = useState<Record<string, number>>({});
  const expressionPreviewHandlersRef = useRef(new Map<string, (value: number) => void>());
  const tapTimesRef = useRef<Record<string, number[]>>({});
  const pedalIdentity = pedal.instanceId ?? pedal.id;
  const isIr = isInlineIr(pedal);
  const captureType = isIr ? 'IR' : 'NAM';
  const capturePedal = isIr || Boolean(standaloneNamPedalPrefix(pedal));
  const filePath = isIr ? pedal.metadata?.ir_path : pedal.metadata?.nam_path;
  const namFolder = useMemo(() => isIr
    ? cabCollections(namFiles).find(folder => folder.files.some(file => file.path === filePath))
    : standaloneNamPedalPrefix(pedal)
    ? namAmpFolders(namFiles.filter(file => file.loadable !== false))
      .find(folder => folder.files.some(file => file.path === pedal.metadata?.nam_path))
    : undefined, [namFiles, pedal, isIr, filePath]);
  const namVariantIndex = namFolder?.files.findIndex(file => file.path === filePath) ?? -1;
  const captureOrigin = namFolder?.files[namVariantIndex]?.tone3000 ?? toneOrigin(pedal.metadata?.tone3000);
  const [namBusy, setNamBusy] = useState(false);
  const [namError, setNamError] = useState('');
  const namPending = useRef(false);
  const loadNamFile = useCallback(async (file?: AmpAssetFile) => {
    if (!file || file.loadable === false || !onNamFileChange || namPending.current) return;
    namPending.current = true;
    setNamBusy(true);
    setNamError('');
    try {
      await onNamFileChange(file);
      setFilePickerOpen(false);
    } catch (error) {
      (onNamError ?? setNamError)(error instanceof Error ? error.message : `Unable to load ${captureType} variant`);
    } finally {
      namPending.current = false;
      setNamBusy(false);
    }
  }, [onNamFileChange, onNamError, captureType]);
  const openNamFiles = () => {
    setExpressionOpen(false);
    setFilePickerOpen(true);
  };
  const pickerFiles = filePickerOpen ? namFiles : [];
  const browseTones = () => {
    setFilePickerOpen(false);
    onBrowseTones?.();
  };
  const fileNav = useFootswitchNavigation({
    active: runtimeEnabled && filePickerOpen,
    selectionScope: `nam-files-${pedalIdentity}`,
    onHoldSelect: () => setFilePickerOpen(false),
    items: [
      { id: 'close-files', label: `Close ${captureType} Files`, row: 0, col: 0, onSelect: () => setFilePickerOpen(false) },
      ...(onBrowseTones ? [{ id: 'browse-tones', label: 'TONE3000', row: 0, col: 1, onSelect: browseTones }] : []),
      ...pickerFiles.map((file, index) => ({
        id: file.path, label: file.name, row: 1 + Math.floor(index / 3), col: index % 3, disabled: namBusy || file.loadable === false,
        selectEntersFineMode: false, onSelect: () => void loadNamFile(file),
      })),
    ],
  });
  const namVariantItems = useMemo<FootswitchNavItem[]>(() => capturePedal
    ? [-1, 1].map(direction => ({
      id: `nam-pedal-variant-${direction}`, row: -1, col: direction === -1 ? 0 : 1,
      label: `${direction === -1 ? 'Previous' : 'Next'} ${captureType} Pedal Variant`,
      disabled: namBusy || !loopEnabled || !onNamFileChange || namVariantIndex < 0 || !namFolder?.files[namVariantIndex + direction],
      selectEntersFineMode: false,
      onSelect: () => { void loadNamFile(namFolder?.files[namVariantIndex + direction]); },
    })) : [], [pedal, namBusy, loopEnabled, onNamFileChange, namVariantIndex, namFolder, loadNamFile]);

  useEffect(() => {
    setPageIndex(0);
    setExpressionOpen(false);
    setPreviewParameters({});
    tapTimesRef.current = {};
  }, [pedalIdentity]);

  const togglePedalEnabled = useCallback(() => {
    onToggleEnabled();
  }, [onToggleEnabled]);

  const setParameterValue = useCallback((parameter: ParameterEntry, value: number) => {
    onParameterChange(
      parameter.key,
      normalisePotValue(value, parameter.min, parameter.max, parameter.pot_type, parameter.step),
    );
  }, [onParameterChange]);
  const registerTapTempo = useCallback((parameter: ParameterEntry) => {
    const now = Date.now();
    const nextTimes = tempoTapHistory(tapTimesRef.current[parameter.key] ?? [], now, Math.min(parameter.min, parameter.max));
    tapTimesRef.current = { ...tapTimesRef.current, [parameter.key]: nextTimes };
    const tempo = bpmFromRelTimes(nextTimes);
    if (tempo !== null) {
      setParameterValue(parameter, clampValue(tempo, parameter.min, parameter.max));
    }
  }, [setParameterValue]);
  const changeParameterBy = useCallback((parameter: ParameterEntry, direction: 1 | -1) => {
    const low = Math.min(parameter.min, parameter.max);
    const high = Math.max(parameter.min, parameter.max);
    if (isDelayTime(parameter.gtx_name)) {
      setParameterValue(parameter, nudgeDelayTime(parameter.value, low, high, direction));
      return;
    }
    if (isTogglePot(parameter.pot_type)) {
      setParameterValue(parameter, direction > 0 ? high : low);
      return;
    }
    const step = footswitchValueStep(parameter.min, parameter.max, parameter.step);
    setParameterValue(parameter, parameter.value + (direction * step));
  }, [setParameterValue]);
  const expressionAssignments = useMemo(
    () => parameterExpressionAssignments(pedal.metadata),
    [pedal.metadata],
  );
  useModifierPreviews(pedal, loopId, parameters,
    (key, value) => expressionPreviewHandlersRef.current.get(key)?.(value), runtimeEnabled);
  const hasMidiClockAssignment = useMemo(
    () => parameters.some((parameter) => (
      isMidiClockParameter(parameter)
      && isMidiClockAssignment(expressionAssignments[parameter.key])
    )),
    [expressionAssignments, parameters],
  );
  const midiClockBpm = useMidiClockBpm(runtimeEnabled && hasMidiClockAssignment);
  const clockPreviewParameters = useMemo(() => {
    if (midiClockBpm === null) {
      return {};
    }
    return parameters.reduce<Record<string, number>>((values, parameter) => {
      const assignment = expressionAssignments[parameter.key];
      if (isMidiClockParameter(parameter) && isMidiClockAssignment(assignment)) {
        const value = midiClockParameterValue(
          parameter,
          midiClockBpm,
          assignment.subdivision,
        );
        if (value !== null) values[parameter.key] = value;
      }
      return values;
    }, {});
  }, [expressionAssignments, midiClockBpm, parameters]);
  const displayedPreviewParameters = useMemo(
    () => ({ ...previewParameters, ...clockPreviewParameters }),
    [clockPreviewParameters, previewParameters],
  );
  const expressionParameterValue = useCallback((parameter: ParameterEntry, value: number) => {
    const assignment = expressionAssignments[parameter.key];
    const range = parameterExpressionRange(assignment, parameter.min, parameter.max);
    const expressionValue = assignment && !isMidiClockAssignment(assignment) && assignment.inverted
      ? 127 - value
      : value;
    return normalisePotValue(
      valueFromExpression(expressionValue, range.minimum, range.maximum, parameter.step),
      parameter.min,
      parameter.max,
      parameter.pot_type,
      parameter.step,
    );
  }, [expressionAssignments]);
  const rockerKey = wah?.parameter.key;
  const panelControls = rockerKey ? activePage.filter(parameter => parameter.key !== rockerKey) : activePage;
  const firstPotRow = rockerKey && panelControls.length
    ? Math.min(...panelControls.map(parameter => Math.round((artworkControlPlacements.get(parameter.key)?.y ?? 0) * 1000)))
    : 0;
  const footswitchItems = useMemo<FootswitchNavItem[]>(() => (modeSwitch ? [...activePage, modeSwitch] : activePage).map((parameter, index) => {
    const placement = artworkControlPlacements.get(parameter.key);
    return {
      id: `vl-svg-param-${parameter.key}`,
      row: parameter.key === rockerKey ? firstPotRow : parameter === modeSwitch ? 1000 : placement ? Math.round(placement.y * 1000) : Math.floor(index / 3),
      col: parameter.key === rockerKey ? -1 : placement ? Math.round(placement.x * 1000) : index % 3,
      label: parameter.label,
      selectEntersFineMode: true,
      incrementLabel: 'Value +',
      decrementLabel: 'Value -',
      fineLeftLabel: 'Prev',
      fineRightLabel: isTapPot(parameter.pot_type) ? 'Tap' : 'Next',
      onIncrement: () => changeParameterBy(parameter, 1),
      onDecrement: () => changeParameterBy(parameter, -1),
      onFineRight: isTapPot(parameter.pot_type) ? () => registerTapTempo(parameter) : undefined,
      onExpressionPreview: (value) => {
        expressionPreviewHandlersRef.current.get(parameter.key)?.(expressionParameterValue(parameter, value));
      },
      onExpressionAudiblePreview: (value, _event, interaction) => {
        onParameterPreview?.(
          parameter.key,
          expressionParameterValue(parameter, value),
          interaction.interactionId,
          interaction.sequence,
        );
      },
      onExpressionCommit: (value) => setParameterValue(parameter, expressionParameterValue(parameter, value)),
      assignedExpressionPedal: expressionAssignmentPedal(expressionAssignments[parameter.key]),
      onExpressionPedalChange: (pedal) => {
        const previous = expressionAssignments[parameter.key];
        onExpressionAssignmentChange(parameter.key, pedal === null ? null : {
          ...(previous && 'pedal' in previous ? previous : {}), pedal,
        });
      },
    };
  }), [
    activePage,
    modeSwitch,
    rockerKey,
    firstPotRow,
    artworkControlPlacements,
    changeParameterBy,
    expressionParameterValue,
    expressionAssignments,
    onExpressionAssignmentChange,
    onParameterPreview,
    registerTapTempo,
    setParameterValue,
  ]);
  const footswitchNav = useFootswitchNavigation({
    active: runtimeEnabled && !filePickerOpen,
    items: [...namVariantItems,
      ...(capturePedal ? [{ id: 'nam-pedal-browse', row: -1, col: 2, label: `Choose ${captureType} File`,
        disabled: namBusy, selectEntersFineMode: false, onSelect: openNamFiles }] : []),
      ...footswitchItems],
    initialSelectedId: rockerKey ? `vl-svg-param-${rockerKey}` : footswitchItems[0]?.id,
    selectionScope: `vl-svg-detail-${pedalIdentity}-${pageIndex}`,
    onHoldSelect: onClose,
  });
  const selectedParameter = parameters.find(
    (parameter) => `vl-svg-param-${parameter.key}` === footswitchNav.selectedId,
  ) ?? activePage[0] ?? null;
  const selectedExpressionAssignment = selectedParameter
    ? expressionAssignments[selectedParameter.key] ?? null
    : null;
  // NAM capture navigation lives in its own bottom bar, leaving the artwork centered.
  const loadedNamFileName = capturePedal ? (isIr ? String(filePath ?? "").split("/").pop() || "Inline IR" : pedal.name) : null;
  const selectParameterControl = useCallback((parameter: ParameterEntry) => {
    const footswitchId = `vl-svg-param-${parameter.key}`;
    footswitchNav.selectId(footswitchId, true);
    footswitchNav.setExpressionPedal(expressionAssignmentPedal(expressionAssignments[parameter.key]));
  }, [expressionAssignments, footswitchNav]);
  const controlBottom = Math.min(1, Math.max(.4, ...panelControls.map((parameter, index) => {
    const placement = artworkControlPlacements.get(parameter.key);
    const fallback = knobPositions[index];
    return placement ? placement.y + placement.height / 2 + .07 : fallback ? fallback.y + fallback.size / 2 + .07 : 0;
  })));
  const renderArtworkControl = (parameter: ParameterEntry, index: number) => {
    const artworkPosition = artworkControlPlacements.get(parameter.key);
    const fallbackPosition = knobPositions[index];
    const position = parameter.key === rockerKey
      ? { x: .5, y: .5, width: .58, height: .92, kind: 'fader' as const }
      : artworkPosition ?? (fallbackPosition ? {
        x: fallbackPosition.x, y: fallbackPosition.y, width: fallbackPosition.size,
        height: fallbackPosition.size, kind: 'knob' as const,
      } : null);
    if (!position) return null;
    const footswitchId = `vl-svg-param-${parameter.key}`;
    const clockControlled = isMidiClockAssignment(expressionAssignments[parameter.key]);
    const switchStep = pedalSwitchStep(parameter.min, parameter.max, parameter.pot_type, parameter.step);
    return (
      <div key={parameter.key} {...footswitchNav.selectableProps(footswitchId)}
        onPointerDownCapture={() => selectParameterControl(parameter)}
        onFocusCapture={() => selectParameterControl(parameter)}
        className="pedal-art-focus-control" data-no-swipe="true"
        data-parameter-control={parameter.key} data-control-kind={position.kind}
        style={{ left: `${position.x * 100}%`, top: `${position.y * 100}%`,
          width: `${position.width * 100}%`, height: `${position.height * 100}%`,
          minWidth: switchStep ? 48 : undefined, minHeight: switchStep ? 48 : undefined }}>
        <SvgKnobControl labelColor={modulationHz ? '#ffffff' : undefined} orientation={artworkPosition?.orientation} switchStep={switchStep}
          {...delayTimeKnobProps(parameter.gtx_name, {
            defaultValue: parameter.defaultValue,
            logarithmic: modulationControlIsLogarithmic(parameter.gtx_name),
            valueFormatter: pedalPotValueFormatter(pedal, parameter, true),
            value: clockPreviewParameters[parameter.key] ?? parameter.value,
            min: parameter.min, max: parameter.max, step: parameter.step,
            onChange: (value) => { selectParameterControl(parameter); setParameterValue(parameter, value); },
            onPreview: onParameterPreview ? (value, interactionId, sequence) => onParameterPreview(
              parameter.key, normalisePotValue(value, parameter.min, parameter.max, parameter.pot_type, parameter.step), interactionId, sequence,
            ) : undefined,
            registerExternalPreview: (handler) => {
              if (handler) expressionPreviewHandlersRef.current.set(parameter.key, handler);
              else expressionPreviewHandlersRef.current.delete(parameter.key);
            },
            onRenderedValueChange: (value) => {
              if (clockControlled) return;
              setPreviewParameters((current) => current[parameter.key] === value ? current : { ...current, [parameter.key]: value });
            },
          })}
          label={parameter.label}
          onTap={isTapPot(parameter.pot_type) ? () => registerTapTempo(parameter) : undefined}
          renderArtwork={!artworkPosition} />
        <FootswitchSelectionOverlay selected={parameter.key !== rockerKey && footswitchNav.isSelected(footswitchId)} fineMode={footswitchNav.fineMode}
          persistExpressionBadge
          expressionPedal={footswitchNav.isSelected(footswitchId) && footswitchNav.expressionPedal !== null
            ? footswitchNav.expressionPedal : expressionAssignmentPedal(expressionAssignments[parameter.key])}
          inset={position.kind === 'knob' ? '50% auto auto 50%' : undefined}
          radius={position.kind === 'fader' ? '0.65rem' : '999px'} />
      </div>
    );
  };
  function toggleFreeze() {
    if (!freeze) return;
    selectParameterControl(freeze);
    tapTimesRef.current.ltvir = [];
    setParameterValue(freeze, frozen ? 0 : 1);
  }
  const rockerParameter = rockerKey ? activePage.find(parameter => parameter.key === rockerKey) : undefined;
  return (
    <motion.aside
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      data-expanded-virtual-pedal={pedalIdentity}
      data-pedal-focus-has-variants={Boolean(loadedNamFileName || modeSwitch)} data-zoomed={zoomed}
      data-focus-dismiss-area
      className="absolute inset-0 z-[120] pedal-art-focus"
    >
      <div className="pedal-art-focus-stage" data-focus-dismiss-area data-has-assignment={Boolean(expressionOpen && selectedParameter)}>
        {expressionOpen && selectedParameter ? (
          <FocusExpressionMenu mode={assignmentMode} id="pedal-expression-assignment" aria-label="Pedal expression controls" className="pedal-art-focus-assignment">
            <ExpressionAssignmentPanel mode={assignmentMode}
              runtimeEnabled={runtimeEnabled}
              key={`${pedalIdentity}:${selectedParameter.key}`}
              className="expression-assignment-inline"
              control={delayTempoPanelControl({ ...selectedParameter, valueFormatter: pedalPotValueFormatter(pedal, selectedParameter), value: displayedPreviewParameters[selectedParameter.key] ?? selectedParameter.value })}
              assignment={selectedExpressionAssignment}
              onValuePreview={value => expressionPreviewHandlersRef.current.get(selectedParameter.key)?.(value)}
              clockEligible={isMidiClockParameter(selectedParameter)}
              clockBpm={midiClockBpm}
              onManualTempoChange={(bpm, subdivision) => {
                const value = midiClockParameterValue(selectedParameter, bpm, subdivision);
                if (value !== null) setParameterValue(selectedParameter, value);
              }}
              onAssignmentChange={(assignment) => {
                selectParameterControl(selectedParameter);
                footswitchNav.setExpressionPedal(expressionAssignmentPedal(assignment));
                onExpressionAssignmentChange(selectedParameter.key, assignment);
              }}
            />
            {assignmentMode === 'expression' ? <p className="pedal-art-focus-hint">Tap a control to assign expression. Double-tap a knob to reset it.</p> : null}
          </FocusExpressionMenu>
        ) : null}
        {activePage.length > 0 && <button type="button" className="pedal-focus-zoom" aria-label="Zoom controls" aria-pressed={zoomed}
          onClick={() => setZoomRequested(current => !current)}>{zoomed ? <ZoomOut /> : <ZoomIn />}</button>}
        <div className="pedal-focus-viewport" data-capture-pair={capturePedal || undefined} data-wah-pair={rockerParameter ? true : undefined} data-focus-dismiss-area>
        {rockerParameter && <div className="wah-focus-rocker" data-wah-surface="rocker">
          <VirtualPedalArtwork pedal={pedal} bypassed={pedal.enabled === false} interactive showToneBlock={false}
            previewParameters={displayedPreviewParameters} className="absolute inset-0 h-full w-full" />
          {renderArtworkControl(rockerParameter, 0)}
          {wah?.outline && <svg viewBox="0 0 168 220" className="wah-focus-outline" aria-hidden="true"
            data-assigned={Boolean(expressionAssignments[rockerParameter.key])}>
            <path data-wah-outline d={wah.outline} fill="none" vectorEffect="non-scaling-stroke" />
          </svg>}
        </div>}
        <div className="pedal-focus-crop" data-wah-surface={rockerParameter ? 'controls' : undefined}
          style={{ '--control-bottom': freeze ? 0.545 : controlBottom } as CSSProperties}>
        <div className="pedal-art-focus-artwork" data-pedal-focus-artwork="true">
          <VirtualPedalArtwork pedal={pedal} bypassed={pedal.enabled === false} interactive wahControls={Boolean(rockerParameter)} showToneBlock={false}
            trackingStatus={trackingStatus} previewParameters={displayedPreviewParameters}
            className="absolute inset-0 h-full w-full rounded-[2rem]" />
          {!zoomed && <button type="button" data-no-swipe="true" onClick={togglePedalEnabled}
            className="absolute bottom-[10%] left-1/2 z-40 h-[19%] w-[30%] -translate-x-1/2 rounded-full bg-white/[0.001] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/80"
            style={bypassPlacement ? {
              left: `${bypassPlacement.x * 100}%`, top: `${bypassPlacement.y * 100}%`, bottom: 'auto',
              width: `${bypassPlacement.width * 100}%`, height: `${bypassPlacement.height * 100}%`, translate: '-50% -50%',
            } : undefined}
            aria-label={`${pedal.enabled === false ? 'Enable' : 'Bypass'} ${pedalFocusTitle(pedal)}`}
            aria-pressed={pedal.enabled !== false} title={pedal.enabled === false ? 'Enable Effect' : 'Bypass Effect'} />}
          {panelControls.map(renderArtworkControl)}
          {freeze && <button type="button" className="ltvir-freeze" role="switch" aria-label="Manual"
            aria-checked={frozen} data-no-swipe="true" {...footswitchNav.selectableProps('vl-svg-param-freeze')}
            onFocus={() => selectParameterControl(freeze)}
            onPointerUp={event => {
              // Chromium can suppress the first compatibility click after a pot drag.
              if (event.pointerType !== 'touch' || !event.isPrimary) return;
              const box = event.currentTarget.getBoundingClientRect();
              if (event.clientX >= box.left && event.clientX <= box.right &&
                  event.clientY >= box.top && event.clientY <= box.bottom) toggleFreeze();
            }}
            onClick={event => { if ((event.nativeEvent as PointerEvent).pointerType !== 'touch') toggleFreeze(); }} />}
          {activePage.length === 0 ? <div className="pedal-art-focus-empty">No Editable Parameters</div> : null}
        </div>
        </div>
        {capturePedal && <CaptureTonePedal pedal={pedal} name={captureOrigin?.title || pedal.name}
          photo={captureOrigin?.image} onChange={onParameterChange} onPreview={runtimeEnabled ? onParameterPreview : undefined} />}
        </div>
        {pages.length > 1 ? (
          <nav className="pedal-art-focus-pages" aria-label="Control pages" data-no-swipe="true">
            {pages.map((_, index) => <button key={index} type="button" onClick={() => setPageIndex(index)}
              aria-label={`Show control page ${index + 1}`} aria-pressed={index === pageIndex}>{index + 1}</button>)}
          </nav>
        ) : null}
      </div>
        <footer className="pedal-art-focus-variants" data-pedal-focus-footer="true" data-pedal-focus-variants={loadedNamFileName ? 'true' : undefined} data-no-swipe="true"
          aria-label={loadedNamFileName ? `Loaded ${captureType} file: ${loadedNamFileName}` : 'Pedal Controls'} aria-busy={namBusy}>
          <FocusVariantBar label={loadedNamFileName ? `${captureType} Pedal Variants` : 'Pedal Controls'}>
          {frozen && <span className="focus-variant-name text-2xl">
            Manual · Position {((displayedPreviewParameters.phase_position ?? pedal.parameters?.phase_position ?? 0) * 100).toFixed(1)}%
          </span>}
          {modulationHz > 0 && !frozen && <button type="button" className="focus-variant-button flex-1 px-4"
            onClick={() => {
              const now = Date.now();
              const previous = tapTimesRef.current.ltvir?.[0];
              tapTimesRef.current.ltvir = [now];
              if (previous && now - previous >= 120 && now - previous <= 5000)
                onParameterChange('rate', Math.min(4, Math.round(100000 / ((now - previous) * modulationHz)) / 100));
            }}>Tap Tempo · {(modulationHz * (pedal.parameters?.rate ?? 1)).toFixed(2)} Hz</button>}
          {bassMode ? (
            <div className="focus-variant-group">
              <button type="button" role="switch" aria-label="Bass mode"
                aria-checked={bassMode.value >= 0.5}
                title="Guitar: lower delay. Bass: supports low notes with extra delay."
                className="focus-variant-button w-full"
                {...footswitchNav.selectableProps(`vl-svg-param-${bassMode.key}`)}
                onFocus={() => selectParameterControl(bassMode)}
                onClick={() => { selectParameterControl(bassMode); setParameterValue(bassMode, bassMode.value >= 0.5 ? 0 : 1); }}>
                {bassMode.value >= 0.5 ? 'Bass' : 'Guitar'}
              </button>
            </div>
          ) : null}
          {loadedNamFileName && onBrowseTones && <button type="button" className="focus-variant-button px-3"
            aria-label="Browse TONE3000" disabled={namBusy} onClick={browseTones}><img src={toneWordmark} alt="TONE3000" width="82" /></button>}
          {loadedNamFileName ? (
          <div className="focus-variant-group">
          {namVariantItems[0] ? <button type="button" aria-label={namVariantItems[0].label} disabled={namVariantItems[0].disabled}
            className="focus-variant-button" {...footswitchNav.selectableProps(namVariantItems[0].id)} onClick={namVariantItems[0].onSelect}><ChevronLeft /></button> : null}
          <button type="button" className="focus-variant-name pedal-art-focus-variant-name" aria-label={`Choose ${captureType} file`}
            {...footswitchNav.selectableProps('nam-pedal-browse')} disabled={namBusy || !loopEnabled} onClick={openNamFiles}>
            <p>{namFolder?.name || `Loaded ${captureType}`}
              {namVariantIndex >= 0 && <> · <span>Variant {namVariantIndex + 1} / {namFolder!.files.length}</span></>}</p>
            <p title={loadedNamFileName}>{loadedNamFileName}</p>
            {namError ? <span role="alert">{namError}</span> : null}
          </button>
          {namVariantItems[1] ? <button type="button" aria-label={namVariantItems[1].label} disabled={namVariantItems[1].disabled}
            className="focus-variant-button" {...footswitchNav.selectableProps(namVariantItems[1].id)} onClick={namVariantItems[1].onSelect}><ChevronRight /></button> : null}
          </div>
          ) : null}
          <FocusExpressionToggle metadata={pedal.metadata} onChange={onExpressionAssignmentChange}
            mode={assignmentMode} onModeChange={setAssignmentMode} open={expressionOpen} onToggle={() => setExpressionOpen((open) => !open)}
            disabled={!selectedParameter} controlsId="pedal-expression-assignment" />
          </FocusVariantBar>
        </footer>
      <Dialog.Root open={filePickerOpen} onOpenChange={setFilePickerOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[480] bg-black/65" />
          <Dialog.Content aria-describedby={undefined} className="nam-pedal-file-picker">
            <header><Dialog.Title>Choose {captureType} File</Dialog.Title>
              {onBrowseTones && <button type="button" disabled={namBusy} {...fileNav.selectableProps('browse-tones')} onClick={browseTones}><img src={toneWordmark} alt="TONE3000" width="82" /></button>}
              <Dialog.Close aria-label={`Close ${captureType} files`} {...fileNav.selectableProps('close-files')}><X /></Dialog.Close>
            </header>
            {namError && <p role="alert">{namError}</p>}
            <div className="nam-pedal-files">{pickerFiles.map(file =>
              <button {...fileNav.selectableProps(file.path)} type="button" key={file.path} disabled={namBusy || file.loadable === false} aria-pressed={file.path === filePath}
                onClick={() => void loadNamFile(file)}>{file.name || file.path}</button>)}
              {!pickerFiles.length && <p>No local {captureType} files available.</p>}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <FootswitchHintOverlay fineMode={footswitchNav.fineMode} expressionPedal={footswitchNav.expressionPedal}
        labels={footswitchNav.labels} visible={footswitchNav.labelsVisible} />
    </motion.aside>
  );
}

function LiveVirtualPedalArtwork({ pedal, loopId, runtimeEnabled, soloDimmed, bypassed }: {
  pedal: Pedal; loopId: LoopId; runtimeEnabled: boolean; soloDimmed: boolean; bypassed: boolean;
}) {
  const controls = useMemo(() => buildParameterEntries(pedal), [pedal]);
  const [values, setValues] = useState<Record<string, number>>({});
  useModifierPreviews(pedal, loopId, controls, (key, value) => {
    setValues(current => current[key] === value ? current : { ...current, [key]: value });
  }, runtimeEnabled);
  const activeControls = useMemo(() => {
    const assignments = parameterExpressionAssignments(pedal.metadata);
    return controls.filter(({ key }) => {
      const assignment = assignments[key];
      return isModifierAssignment(assignment) && assignment.enabled;
    });
  }, [controls, pedal.metadata]);
  const live = runtimeEnabled && activeControls.length > 0;
  const activeValues = live ? Object.fromEntries(activeControls
    .filter(({ key }) => values[key] !== undefined).map(({ key }) => [key, values[key]])) : undefined;
  return <VirtualPedalArtwork loopPreview pedal={pedal} bypassed={bypassed || soloDimmed} interactive={controls.length > 0}
    bypassedOpacity={bypassed ? 0.78 : undefined} bypassedFilter={bypassed ? 'grayscale(0.9)' : undefined}
    previewParameters={activeValues} className="absolute inset-0 h-full w-full rounded-[1.25rem]" />;
}

function VirtualPedalSlot({
  loopId,
  loopEnabled,
  runtimeEnabled,
  slotLabel,
  pedal,
  index,
  addEnabled,
  selected,
  activeTargeted,
  footswitchId,
  footswitchSelected = false,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
  isDragging = false,
  isDropTarget = false,
  soloDimmed = false,
  namBypass,
  bypassJoinsPrevious = false,
  bypassJoinsNext = false,
  bypassStrokeWidth = 9,
  registerDropSlot,
  onDragPointerDown,
  dragHandleProps,
  onOpenDrawer,
  onEdit,
  onToggleEnabled,
  onMoveByKeyboard,
}: {
  loopId: LoopId;
  loopEnabled: boolean;
  runtimeEnabled: boolean;
  slotLabel: string;
  pedal: Pedal | null;
  index: number;
  addEnabled: boolean;
  selected: boolean;
  activeTargeted: boolean;
  footswitchId?: string;
  footswitchSelected?: boolean;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
  isDragging?: boolean;
  isDropTarget?: boolean;
  soloDimmed?: boolean;
  namBypass?: NamPedalBypass;
  bypassJoinsPrevious?: boolean;
  bypassJoinsNext?: boolean;
  bypassStrokeWidth?: number;
  registerDropSlot: (
    loopId: LoopId,
    index: number,
    node: HTMLDivElement | null,
    dropEnabled: boolean,
  ) => void;
  onDragPointerDown: (
    payload: Extract<PointerDragPayload, { kind: 'slot' }>,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => void;
  dragHandleProps: PointerDragHandleProps;
  onOpenDrawer: (loopId: LoopId, slotIndex: number) => void;
  onEdit: () => void;
  onToggleEnabled: () => void;
  onMoveByKeyboard: (direction: -1 | 1) => void;
}) {
  const { tap, cancel } = useEditorTap(onEdit, onToggleEnabled);
  const isPedalActive = pedal?.enabled !== false && !namBypass;
  const dropEnabled = loopEnabled && (pedal !== null || addEnabled);

  return (
    <div
      className={`relative transition-all ${
        isDragging ? 'scale-95 opacity-35' : isDropTarget ? 'scale-[1.03]' : ''
      }`}
      style={{
        width: `${SLOT_WIDTH_PX}px`,
        height: `${SLOT_HEIGHT_PX + 88}px`,
      }}
    >
      <div
        ref={(node) => registerDropSlot(loopId, index, node, dropEnabled)}
        data-solo-dimmed={soloDimmed || undefined}
        data-footswitch-nav-id={footswitchId}
        data-footswitch-selected={footswitchSelected || undefined}
        data-footswitch-fine={footswitchSelected && footswitchFineMode ? true : undefined}
        className="absolute inset-x-0 top-0 h-[220px] rounded-[1.4rem] border-2 border-dashed"
        style={{
          borderColor: loopEnabled && (selected || activeTargeted || isDropTarget)
            ? 'rgba(var(--app-highlight-rgb), 0.85)'
            : 'rgba(255, 255, 255, 0.15)',
          backgroundColor: loopEnabled && isDropTarget
            ? 'var(--app-highlight-soft)'
            : loopEnabled && selected
              ? 'rgba(var(--app-highlight-rgb), 0.12)'
              : 'rgba(255, 255, 255, 0.04)',
        }}
      >
        {pedal ? (
          <>
          <LiveVirtualPedalArtwork
            pedal={pedal}
            loopId={loopId}
            runtimeEnabled={runtimeEnabled}
            soloDimmed={soloDimmed}
            bypassed={!isPedalActive}
          />
          {!isPedalActive && (
            <span className="pointer-events-none absolute -inset-[2px]">
              {namBypass ? <NamBypassBadge name={pedal.name} reason={namBypass} /> : <BlockBypassIndicator />}
              <PhysicalPedalBypass label={`${pedal.name} Bypassed`} color="var(--bypass-signal-color, #F15025)"
                width={SLOT_WIDTH_PX} height={SLOT_HEIGHT_PX} joinsPrevious={bypassJoinsPrevious}
                joinsNext={bypassJoinsNext} strokeWidth={bypassStrokeWidth} />
            </span>
          )}
          <button
            type="button"
            disabled={!loopEnabled}
            className="absolute inset-0 z-30 touch-none cursor-grab rounded-[1.25rem] disabled:cursor-not-allowed"
            title="Tap to open; double tap to toggle bypass; drag to reorder or remove"
            aria-label={`Expand ${pedal.name}; drag to reorder or remove; use left and right arrow keys to move`}
            onClick={(event) => { if (event.detail === 0) onEdit(); }}
            onPointerDown={loopEnabled ? (event) => onDragPointerDown({
              kind: 'slot',
              onTap: tap,
              onDragStart: cancel,
              loopId,
              index,
              pedal,
            }, event) : undefined}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
                return;
              }
              event.preventDefault();
              event.stopPropagation();
              onMoveByKeyboard(event.key === 'ArrowLeft' ? -1 : 1);
            }}
            {...dragHandleProps}
          />
          </>
        ) : (
          <button
            type="button"
            onClick={() => {
              if (addEnabled) {
                onOpenDrawer(loopId, index);
              }
            }}
            disabled={!loopEnabled || !addEnabled}
            aria-label={slotLabel}
            className="flex h-full w-full flex-col items-center justify-center gap-2.5 rounded-[1.4rem] px-4 text-center transition-colors hover:bg-white/5 disabled:cursor-not-allowed"
          >
            <CirclePlus
              className="h-12 w-12 fill-[var(--app-surface)]"
              style={{ color: '#9c9c9c' }}
              aria-hidden="true"
            />

          </button>
        )}
        <FootswitchSelectionOverlay
          selected={footswitchSelected}
          fineMode={footswitchFineMode}
          expressionPedal={footswitchExpressionPedal}
        />
      </div>
    </div>
  );
}

function VirtualAmpStageDragPreview({ amp, stage, namMode }: { amp: Pedal; stage: AmpStageId; namMode: NamMode }) {
  const stageConfig = normaliseStageConfig(amp.metadata);
  return (
    <div
      data-virtual-amp-stage-drag-preview={stage}
      className="group relative h-full w-full"
    >
      <VirtualAmpStageContents
        amp={amp}
        stage={stage}
        showDualNam={showsDualNam(stageConfig.nam, namMode)}
        present={virtualAmpStagePresent(stage, stageConfig)}
        enabled={amp.enabled !== false && stageConfig[stage].enabled}
        loopEnabled
        graphicOnly
      />
    </div>
  );
}

type AmpStackBypassPort = { y: number; extension?: number; strokeWidth?: number };

function VirtualAmpStageSlot({
  registerAmpDropSlot,
  busyStage,
  dragTarget,
  loopId,
  loopEnabled,
  runtimeEnabled,
  dualNam = false,
  namMode, onAddNam,
  amp,
  stage,
  present,
  enabled,
  onOpen,
  onToggleEnabled,
  onDragPointerDown,
  dragHandleProps,
  width = AMP_SLOT_WIDTH_PX,
  bypassPort,
  bypassAbove = false,
  joinsPrevious = false,
  joinsNext = false,
  height,
  footswitchSelected = false,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
}: {
  registerAmpDropSlot: RegisterAmpDropSlot;
  busyStage: (loop: LoopId, stage: AmpStageId) => boolean;
  dragTarget?: string | null;
  loopId: LoopId;
  loopEnabled: boolean;
  runtimeEnabled: boolean;
  dualNam?: boolean;
  namMode?: NamMode;
  onAddNam?: (slot: 'fileA' | 'fileB') => void;
  amp: Pedal;
  stage: AmpStageId;
  present: boolean;
  enabled: boolean;
  onOpen: () => void;
  onToggleEnabled: () => void;
  onDragPointerDown: (payload: Extract<PointerDragPayload, { kind: 'slot' }>, event: ReactPointerEvent<HTMLButtonElement>) => void;
  dragHandleProps: PointerDragHandleProps;
  width?: number;
  height?: number;
  bypassPort?: AmpStackBypassPort;
  bypassAbove?: boolean;
  joinsPrevious?: boolean;
  joinsNext?: boolean;
  footswitchSelected?: boolean;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
}) {
  const { tap, cancel } = useEditorTap(onOpen, onToggleEnabled);
  const loopNumber = loopId === 'loop1' ? 1 : 2;
  const footswitchId = stage === 'head' ? `vl-amp-${loopId}` : `vl-${stage}-${loopId}`;
  const isCab = stage === 'ir';
  const tileHeight = height ?? (isCab ? AMP_SLOT_WIDTH_PX : AMP_STAGE_SLOT_HEIGHT_PX);
  const bypassed = present && !enabled;
  const stageLabel = stage === 'head' ? 'Amp' : stage === 'nam' ? 'NAM' : 'Cab';
  const ariaLabel = present
    ? `Edit ${stageLabel} for Virtual Loop ${loopNumber}`
    : `Open ${stage === 'ir' ? 'IR' : stageLabel} drawer for Virtual Loop ${loopNumber}`;

  const nam = normaliseStageConfig(amp.metadata).nam;
  const split = stage === 'nam' && present && !dualNam;
  const loadedSlot = nam.fileA ? 'fileA' : 'fileB';
  const lowerSlot = namMode === 'single' ? 'unavailable' : loadedSlot === 'fileA' ? 'fileB' : 'fileA';
  const upperKey = `${loopId}:amp:${stage}${split ? ':' + loadedSlot : ''}`;
  const available = loopEnabled && !busyStage(loopId, stage);
  return (
    <div className="relative shrink-0" style={{ width, height: tileHeight }}>
      <button
        type="button"
        ref={node => registerAmpDropSlot(loopId, -1, node, available, stage, split ? loadedSlot : undefined)}
        disabled={!loopEnabled || busyStage(loopId, stage)}
        aria-busy={busyStage(loopId, stage) || undefined}
        data-amp-drop-target={dragTarget === upperKey || undefined}
        data-virtual-amp-stage-slot={stage}
        data-footswitch-nav-id={footswitchId}
        data-footswitch-selected={footswitchSelected || undefined}
        data-footswitch-fine={footswitchSelected && footswitchFineMode ? true : undefined}
        onClick={(event) => { if (event.detail === 0) onOpen(); }}
        onPointerDown={(event) => onDragPointerDown({ kind: 'slot', loopId, index: -1, pedal: amp, ampStage: stage, onTap: tap, onDragStart: cancel }, event)}
        {...dragHandleProps}
        className={`touch-none cursor-grab group relative flex shrink-0 items-center justify-center rounded-[1.4rem] border-2 border-dashed transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:cursor-not-allowed disabled:hover:scale-100 ${bypassed ? '' : 'hover:scale-[1.025] active:scale-[0.985]'}`}
        style={{
          width: `${width}px`,
          height: split ? tileHeight / 2 : tileHeight,
          borderRadius: split ? '1.4rem 1.4rem 0 0' : undefined,
          borderColor: loopEnabled && (dragTarget === upperKey || footswitchSelected)
            ? 'rgba(var(--app-highlight-rgb), 0.85)'
            : 'rgba(255, 255, 255, 0.15)',
          backgroundColor: loopEnabled && dragTarget === upperKey
            ? 'var(--app-highlight-soft)'
            : loopEnabled && footswitchSelected
              ? 'rgba(var(--app-highlight-rgb), 0.12)'
              : 'rgba(255, 255, 255, 0.04)',
        }}
        title={present ? 'Tap to edit; double tap to toggle bypass; drag to remove' : 'Tap to Choose'}
        aria-label={ariaLabel}
        aria-pressed={enabled}
      >
        <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
          <VirtualAmpStageContents
            showDualNam={dualNam}
            amp={amp}
            stage={stage}
            present={present}
            enabled={enabled}
            loopEnabled={loopEnabled}
            loopId={loopId}
            runtimeEnabled={runtimeEnabled}
            bypassedClassName="grayscale-[.9] opacity-[.78]"
          />
        </div>
        {bypassed && (
          <span className="pointer-events-none absolute -inset-[2px]">
            <BlockBypassIndicator />
            <PhysicalPedalBypass label={`${stageLabel} Bypassed`} color="var(--bypass-signal-color, #F15025)"
              above={bypassAbove} width={width} height={tileHeight}
              joinsPrevious={joinsPrevious} joinsNext={joinsNext}
              portY={bypassPort?.y} portExtension={bypassPort?.extension} strokeWidth={bypassPort?.strokeWidth} />
          </span>
        )}
        <FootswitchSelectionOverlay
          selected={footswitchSelected}
          fineMode={footswitchFineMode}
          expressionPedal={footswitchExpressionPedal}
          radius="1.2rem"
        />
      </button>
      {split && <button type="button" disabled={!available || lowerSlot === 'unavailable'}
        ref={node => registerAmpDropSlot(loopId, -1, node, available, stage, lowerSlot)}
        data-nam-drop-lane={lowerSlot} onClick={() => { if (lowerSlot !== 'unavailable') onAddNam?.(lowerSlot); }}
        className={`absolute inset-x-0 bottom-0 flex h-1/2 items-center justify-center gap-2 rounded-b-[1.3rem] border-2 border-t-0 border-dashed px-1 text-center font-bold leading-tight focus-visible:outline focus-visible:outline-white
          ${dragTarget === `${loopId}:amp:nam:${lowerSlot}` && lowerSlot !== 'unavailable' ? 'border-[#F15025] bg-[#F15025] text-black' : 'border-white/40 text-white/80'}`}>
        {lowerSlot === 'unavailable' ? 'Dual Mode Not Available' : <><CirclePlus aria-hidden="true" className="size-6 shrink-0" />Add Second NAM Amp</>}
      </button>}
    </div>
  );
}

function ampStackSlots(amp: Pedal, isPresent: boolean) {
  const config = normaliseStageConfig(amp.metadata);
  const stages: AmpStageId[] = ['head', 'nam', 'ir'];
  return stages.map(stage => {
    const present = virtualAmpStagePresent(stage, config, isPresent);
    const enabled = present && amp.enabled !== false && config[stage].enabled;
    return { stage, present, enabled, bypassed: present && !enabled };
  }).filter(({ stage, present }) => stage === 'ir' || present || (stage === 'head' && !virtualAmpStagePresent('nam', config, isPresent)));
}

function VirtualAmpSlot({
  registerAmpDropSlot,
  busyStage,
  dragTarget,
  loopId,
  loopEnabled,
  runtimeEnabled,
  dualNam = false,
  namMode, onAddNam,
  amp,
  slots,
  bypassPort,
  sideBySide = false,
  cabGap = LOOP_SLOT_GAP,
  onOpenStage,
  onToggleStageEnabled,
  onDragPointerDown,
  dragHandleProps,
  selectedFootswitchId,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
}: {
  registerAmpDropSlot: RegisterAmpDropSlot;
  busyStage: (loop: LoopId, stage: AmpStageId) => boolean;
  dragTarget?: string | null;
  loopId: LoopId;
  loopEnabled: boolean;
  runtimeEnabled: boolean;
  dualNam?: boolean;
  namMode: NamMode;
  onAddNam: (slot: 'fileA' | 'fileB') => void;
  amp: Pedal;
  slots: ReturnType<typeof ampStackSlots>;
  bypassPort?: AmpStackBypassPort;
  sideBySide?: boolean;
  cabGap?: number;
  onOpenStage: (stage: AmpStageId) => void;
  onToggleStageEnabled: (stage: AmpStageId) => void;
  onDragPointerDown: (payload: Extract<PointerDragPayload, { kind: 'slot' }>, event: ReactPointerEvent<HTMLButtonElement>) => void;
  dragHandleProps: PointerDragHandleProps;
  selectedFootswitchId?: string | null;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
}) {
  const ampStages = slots.slice(0, -1);
  const cab = slots[slots.length - 1];
  const ampWidth = sideBySide ? LOOP_AMP_WIDTH : AMP_SLOT_WIDTH_PX;
  const stageGap = sideBySide ? LOOP_SLOT_GAP : AMP_STAGE_SLOT_GAP_PX;
  const headWidth = (ampWidth - stageGap) / 2;
  const lastAmp = ampStages[ampStages.length - 1];
  const cabBypassPort = bypassPort && {
    ...bypassPort,
    y: bypassPort.y - AMP_STAGE_SLOT_HEIGHT_PX - AMP_STAGE_SLOT_GAP_PX,
  };
  const shared = { registerAmpDropSlot, busyStage, dragTarget, loopId, loopEnabled, runtimeEnabled, amp, onDragPointerDown, dragHandleProps, footswitchFineMode, footswitchExpressionPedal };

  return (
    <div
      data-virtual-amp-slot={loopId}
      className={`relative flex items-center justify-center ${sideBySide ? '' : 'flex-col'}`}
      style={{
        width: sideBySide ? undefined : AMP_SLOT_WIDTH_PX,
        height: sideBySide ? LOOP_CAB_SIZE : AMP_STAGE_STACK_HEIGHT_PX,
        gap: sideBySide ? 0 : AMP_STAGE_SLOT_GAP_PX,
      }}
    >
      <div className="flex items-center" style={{
        gap: sideBySide ? 0 : stageGap,
        backgroundColor: sideBySide && ampStages[0].present ? 'var(--app-surface)' : undefined,
      }}>
        {ampStages.map(({ stage, present, enabled, bypassed }, index) => (
          <Fragment key={stage}>
            {sideBySide && index > 0 && <LoopConnector width={stageGap} tileHeight={LOOP_CAB_SIZE}
              leftBypassed={ampStages[index - 1].bypassed} rightBypassed={bypassed} />}
            <VirtualAmpStageSlot {...shared} stage={stage}
              width={ampStages.length === 1 ? ampWidth : stage === 'head' ? headWidth : ampWidth - headWidth - stageGap}
              namMode={namMode} onAddNam={onAddNam} dualNam={dualNam} height={sideBySide ? LOOP_CAB_SIZE : undefined}
              bypassAbove={!sideBySide} bypassPort={bypassPort}
              joinsPrevious={sideBySide && (index === 0 || ampStages[index - 1].bypassed)}
              joinsNext={sideBySide && (slots[index + 1].bypassed)}
              present={present} enabled={enabled}
              onOpen={() => onOpenStage(stage)} onToggleEnabled={() => onToggleStageEnabled(stage)}
              footswitchSelected={selectedFootswitchId === (stage === 'head' ? `vl-amp-${loopId}` : `vl-nam-${loopId}`)} />
          </Fragment>
        ))}
      </div>
      {sideBySide && <LoopConnector width={cabGap} tileHeight={LOOP_CAB_SIZE} leftBypassed={lastAmp.bypassed} rightBypassed={cab.bypassed} />}
      <VirtualAmpStageSlot
        {...shared}
        width={sideBySide ? LOOP_CAB_SIZE : undefined}
        height={sideBySide ? LOOP_CAB_SIZE : undefined}
        stage="ir"
        joinsPrevious={sideBySide && lastAmp.bypassed}
        joinsNext={false}
        bypassPort={cabBypassPort}
        present={cab.present}
        enabled={cab.enabled}
        onOpen={() => onOpenStage('ir')}
        onToggleEnabled={() => onToggleStageEnabled('ir')}
        footswitchSelected={selectedFootswitchId === `vl-ir-${loopId}`}
      />
    </div>
  );
}

// Keep gaps in editor metadata while the DSP stack stays in signal order.
function virtualPedalSlots(pedals: Pedal[], slotCount: number): (Pedal | null)[] {
  const slots = Array<Pedal | null>(slotCount).fill(null);
  const visible = pedals.slice(0, slotCount);
  let nextSlot = 0;
  visible.forEach((pedal, index) => {
    const savedSlot = pedal.metadata?.virtual_slot_index;
    const lastAvailable = slotCount - (visible.length - index);
    const slot = typeof savedSlot === 'number' && Number.isInteger(savedSlot)
      ? Math.max(nextSlot, Math.min(savedSlot, lastAvailable))
      : nextSlot;
    slots[slot] = pedal;
    nextSlot = slot + 1;
  });
  return slots;
}

function virtualPedalsFromSlots(slots: (Pedal | null)[]): Pedal[] {
  const pedals: Pedal[] = [];
  slots.forEach((pedal, index) => {
    if (!pedal) return;
    const metadata = { ...pedal.metadata };
    if (index === pedals.length) delete metadata.virtual_slot_index;
    else metadata.virtual_slot_index = index;
    pedals.push({ ...pedal, metadata });
  });
  return pedals;
}

export function VirtualLoopEditor({
  ampAssetCatalog,
  onChangeNamMode,
  songAmpBypass = false,
  splitControls, loopPositions,
  virtualLoop1Stack,
  virtualLoop2Stack,
  virtualLoop1Enabled,
  virtualLoop2Enabled,
  virtualLoopBypassLocked = false,
  onClose,
  initialLoop,
  initialControlTarget,
  editableWhenBypassed = false,
  onCommitToneStack,
  onUpdateLoop1Stack,
  onUpdateLoop2Stack,
  onLoop1EnabledChange,
  onLoop2EnabledChange,
  onLoop1ParameterChange,
  onLoop2ParameterChange,
  onLoop1ParameterPreview,
  onLoop2ParameterPreview,
  onLoop1ExpressionAssignmentChange,
  onLoop2ExpressionAssignmentChange,
  onEqSoloChange,
  onLoop1NamFileChange,
  onLoop2NamFileChange,
  onLoop1AmpStageChange,
  onLoop2AmpStageChange,
  onLoop1AmpStageStatusRefresh,
  onLoop2AmpStageStatusRefresh,
  onLoop1TogglePedalEnabled,
  onLoop2TogglePedalEnabled,
  virtualLibrary,
  theme: _theme,
  runtimeEnabled = true,
  ampOnly = false,
  contextKey,
  effectsLoopBypassMemory,
  onEnsureAmpStage,
  previewNamFiles,
  previewPedalNamFiles,
  previewIrFiles,
  pedalCapacity,
  allowLoopSwitching = false,
  simultaneousLoops = false,
  snapshotLocked = false, bankUsage, bankStageUsage, onBankEditBlocked, snapshotNavigation,
  inputRouting = { A: 1, B: 2 },
  outputSources = { 1: 'BUSA', 2: 'BUSB' },
  onCycleInput,
  onCycleOutput,
  onOpenSignalMixer,
  activeSoloLoop,
  renderNavigation,
}: VirtualLoopEditorProps) {
  const isBankEditor = Boolean(snapshotNavigation);
  const LOOP_1_PEDAL_SLOT_COUNT = ampOnly ? 0 : Math.max(MAX_MOVABLE_VIRTUAL_PEDALS, pedalCapacity ?? MAX_MOVABLE_VIRTUAL_PEDALS);
  const LOOP_2_PEDAL_SLOT_COUNT = LOOP_1_PEDAL_SLOT_COUNT;
  const LOOP_1_SLOT_INDICES = useMemo(() => Array.from({ length: LOOP_1_PEDAL_SLOT_COUNT }, (_, index) => index), [LOOP_1_PEDAL_SLOT_COUNT]);
  const LOOP_2_SLOT_INDICES = LOOP_1_SLOT_INDICES;
  const [ampOnlyScale, setAmpOnlyScale] = useState(() => Math.min(1, Math.max(0.4, (window.innerHeight - 184) / AMP_STAGE_STACK_HEIGHT_PX)));
  useEffect(() => {
    if (!ampOnly) return;
    const resize = () => setAmpOnlyScale(Math.min(1, Math.max(0.4, (window.innerHeight - 184) / AMP_STAGE_STACK_HEIGHT_PX)));
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [ampOnly]);
  const colorPalettes = useColorPaletteConfig();
  const capture = useCaptureController();
  const [captureBusy, setCaptureBusy] = useState(false);
  const [toneTarget, setToneTarget] = useState<ToneTarget | null>(null);
  const [drawerHeight, setDrawerHeight] = useState(0);
  const [librarySearch, setLibrarySearch] = useState('');
  const [ampLibraryCounts, setAmpLibraryCounts] = useState({ modelled: 0, imported: 0 });
  const [drawerTarget, setDrawerTarget] = useState<DrawerTarget | null>(null);
  const [lastDrawerType, setLastDrawerType] = useState<'pedal' | AmpStageId>(ampOnly ? 'head' : 'pedal');
  const [libraryCategory, setLibraryCategory] = useState('');
  const [libraryCategoryNavigation, setLibraryCategoryNavigation] = useState<PedalLibraryCategoryNavigation | null>(null);
  const libraryCategoryViewportRef = useRef<HTMLDivElement | null>(null);
  const [entrySession, setEntrySession] = useState(0);
  const clearFootswitchSelectionRef = useRef<() => void>(() => undefined);
  // Folder entry starts on the canvas; only an explicit preview shortcut opens controls.
  const [editingPedalTarget, setEditingPedalTarget] = useState<EditingPedalTarget | null>(null);
  const [focusedAmp, setFocusedAmp] = useState<{ loopId: LoopId; stage: AmpStageId; namSlot?: 'fileA' | 'fileB' } | null>(null);
  const focusedAmpLoop = focusedAmp?.loopId ?? null;
  const drawerTargetRef = useRef(drawerTarget);
  drawerTargetRef.current = drawerTarget;

  useLayoutEffect(() => {
    // Fast Refresh can retain hook state across a rebuild. Treat every editor
    // initialization as a fresh visit so an expanded pedal, amp page, drawer,
    // or footswitch selection/fine mode cannot leak into the newly opened
    // editor. This runs before paint: a retained selection must never flash.
    setDrawerHeight(0);
    setDrawerTarget(null);
    setLibrarySearch('');
    setToneTarget(null);
    const loopId = initialLoop ?? 'loop1';
    setEditingPedalTarget(initialControlTarget?.kind === 'pedal'
      ? { loopId, instanceId: initialControlTarget.instanceId } : null);
    const stage = initialControlTarget?.kind === 'amp-stage' ? initialControlTarget.stage : null;
    const amp = splitVirtualStack(loopId === 'loop1' ? virtualLoop1Stack : virtualLoop2Stack).ampInStack;
    const present = stage && virtualAmpStagePresent(stage, normaliseStageConfig(amp?.metadata), Boolean(amp));
    setFocusedAmp(stage && present ? { loopId, stage } : null);
    if (stage) {
      setLastDrawerType(stage);
      if (!present && !snapshotLocked) {
        setDrawerTarget({ kind: 'amp-stage', loopId, stage });
        setDrawerHeight(1);
      }
    }
    setEntrySession((session) => session + 1);
  }, [contextKey, initialLoop, initialControlTarget, snapshotLocked]);
  // A double tap can dispatch a second click before React has committed the
  // drawer closing. Keep this outside React state so the second click cannot
  // reuse the drawer target captured by the first click.
  const libraryPlacementInProgressRef = useRef(false);
  const drawerDragControls = useDragControls();
  const registeredDropSlotsRef = useRef(new Map<string, RegisteredPointerDropSlot>());
  const pointerDragGestureRef = useRef<PointerDragGesture | null>(null);
  const pointerDragGhostRef = useRef<HTMLDivElement | null>(null);
  const suppressLibraryClickUntilRef = useRef(0);
  const [captureRemoval, setCaptureRemoval] = useState<CaptureRemoval | null>(null);
  const removalBinRef = useRef<HTMLDivElement | null>(null);
  const [pointerDragVisual, setPointerDragVisual] = useState<PointerDragVisual | null>(null);
  const dualLoopViewportRef = useRef<HTMLDivElement | null>(null);

  const loop1Parts = useMemo(() => splitVirtualStack(virtualLoop1Stack), [virtualLoop1Stack]);
  const loop2Parts = useMemo(() => splitVirtualStack(virtualLoop2Stack), [virtualLoop2Stack]);

  const localCatalog = useAmpAssetCatalog(runtimeEnabled && ampAssetCatalog === undefined);
  const catalog = ampAssetCatalog === undefined ? localCatalog : ampAssetCatalog;
  const namMode = catalog?.namMode ?? 'legacy';
  const inlineIrFiles = useMemo(() => catalog
    ? (catalog.irFiles ?? []).filter(file => file.loadable !== false)
    : previewIrFiles ?? [], [catalog, previewIrFiles]);
  const standaloneNamFiles = useMemo(() => catalog
    ? (catalog.pedalNamFiles ?? catalog.namFiles ?? []).filter(file => (
        file.loadable !== false && typeof file.path === 'string' && Boolean(file.path.trim())
      )).map(file => file.liteCompatible === false
        ? { ...file, name: `${file.name} (no Lite variant)`, loadable: false } : file)
    : previewPedalNamFiles ?? [], [catalog, previewPedalNamFiles]);
  const primaryCompatibility = useMemo(
    () => namCompatibility(catalog, loop1Parts.pedalStack, loop1Parts.ampInStack, songAmpBypass),
    [catalog, loop1Parts, songAmpBypass],
  );
  const secondaryCompatibility = useMemo(
    () => namCompatibility(catalog, loop2Parts.pedalStack, loop2Parts.ampInStack, songAmpBypass),
    [catalog, loop2Parts, songAmpBypass],
  );
  const namBypassFor = useCallback((loop: LoopId, pedal?: Pedal | null) => pedal
    ? (loop === 'loop1' ? primaryCompatibility : secondaryCompatibility).bypasses.get(pedal.instanceId ?? pedal.id)
    : undefined, [primaryCompatibility, secondaryCompatibility]);
  const isPedalBypassed = (loop: LoopId, pedal?: Pedal | null) => pedal?.enabled === false || Boolean(namBypassFor(loop, pedal));
  const [namRemoval, setNamRemoval] = useState<{ message: string; apply: () => void } | null>(null);

  useEffect(() => {
    if (!simultaneousLoops) {
      return;
    }
    const centreDualLoopBoard = () => {
      const viewport = dualLoopViewportRef.current;
      if (viewport) {
        viewport.scrollLeft = Math.max(0, (viewport.scrollWidth - viewport.clientWidth) / 2);
      }
    };
    const frameId = window.requestAnimationFrame(centreDualLoopBoard);
    window.addEventListener('resize', centreDualLoopBoard);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener('resize', centreDualLoopBoard);
    };
  }, [simultaneousLoops]);

  const applyGlobalPedalColor = useCallback((pedal: Pedal): Pedal => {
    const ir = isInlineIr(pedal) && inlineIrFiles.find(file => file.path === pedal.metadata?.ir_path);
    const preview = ir ? withInlineIrFile(pedal, ir)
      : withStandaloneNamFileArtwork(pedal, standaloneNamFiles.find(file => file.path === pedal.metadata?.nam_path));
    return {
      ...preview,
      name: standaloneNamPedalDisplayName(pedal, standaloneNamFiles),
      color: paletteColor('virtualPedal', virtualPedalCategoryIndex(pedal.type), colorPalettes),
    };
  }, [colorPalettes, inlineIrFiles, standaloneNamFiles]);
  const loop1VisiblePedals = useMemo(
    () => virtualPedalSlots(loop1Parts.pedalStack, LOOP_1_PEDAL_SLOT_COUNT).map(pedal => pedal && applyGlobalPedalColor(pedal)),
    [applyGlobalPedalColor, loop1Parts.pedalStack, LOOP_1_PEDAL_SLOT_COUNT],
  );
  const loop2VisiblePedals = useMemo(
    () => virtualPedalSlots(loop2Parts.pedalStack, LOOP_2_PEDAL_SLOT_COUNT).map(pedal => pedal && applyGlobalPedalColor(pedal)),
    [applyGlobalPedalColor, loop2Parts.pedalStack, LOOP_2_PEDAL_SLOT_COUNT],
  );
  const effectsLoopBypass = useEffectsLoopBypass(contextKey, effectsLoopBypassMemory,
    { loop1: virtualLoop1Stack, loop2: virtualLoop2Stack },
    { loop1: onLoop1TogglePedalEnabled, loop2: onLoop2TogglePedalEnabled });
  const [selectedLoop, setSelectedLoop] = useState<LoopId>(initialLoop ?? 'loop1');
  const [soloedLoop, setSoloedLoop] = useState<LoopId | null>(null);
  const [soloChanging, setSoloChanging] = useState(false);
  const soloLoopRef = useRef<LoopId | null>(null);
  useEffect(() => {
    if (activeSoloLoop === undefined) return;
    soloLoopRef.current = activeSoloLoop;
    setSoloedLoop(activeSoloLoop);
  }, [activeSoloLoop]);
  const onEqSoloChangeRef = useRef(onEqSoloChange);

  useEffect(() => {
    onEqSoloChangeRef.current = onEqSoloChange;
  }, [onEqSoloChange]);

  useEffect(() => () => {
    const soloLoop = soloLoopRef.current;
    if (soloLoop) {
      soloLoopRef.current = null;
      void onEqSoloChangeRef.current?.(soloLoop, false);
    }
  }, []);

  useEffect(() => {
    if (initialLoop) {
      setSelectedLoop(initialLoop);
    }
  }, [initialLoop]);

  const selectedLoopVisiblePedals = selectedLoop === 'loop1' ? loop1VisiblePedals : loop2VisiblePedals;
  const selectedLoopSlotIndices = selectedLoop === 'loop1' ? LOOP_1_SLOT_INDICES : LOOP_2_SLOT_INDICES;
  const selectedLoopSlotCount = selectedLoop === 'loop1' ? LOOP_1_PEDAL_SLOT_COUNT : LOOP_2_PEDAL_SLOT_COUNT;
  const selectedLoopNumber = selectedLoop === 'loop1' ? 1 : 2;
  const selectedBus = PROTOTYPE_POSITIONS.find(site => site.id === loopPositions?.[selectedLoopNumber])?.bus;
  const selectedLoopColor = VIRTUAL_LOOP_COLORS[selectedLoopNumber];
  const selectedLoopLabel = `VL-${selectedLoopNumber}`;
  const selectedLoopEnabled = selectedLoop === 'loop1' ? virtualLoop1Enabled : virtualLoop2Enabled;
  const selectedLoopEditable = editableWhenBypassed || selectedLoopEnabled;
  const toggleLoopSolo = useCallback(async (loopId: LoopId) => {
    if (!onEqSoloChange || soloChanging) return;
    const previousLoop = soloLoopRef.current;
    const nextLoop = previousLoop === loopId ? null : loopId;
    soloLoopRef.current = nextLoop;
    setSoloedLoop(nextLoop);
    setSoloChanging(true);
    try {
      if (previousLoop && previousLoop !== nextLoop) {
        await onEqSoloChange(previousLoop, false);
      }
      if (nextLoop && nextLoop !== previousLoop) {
        await onEqSoloChange(nextLoop, true);
      }
    } catch (error) {
      soloLoopRef.current = previousLoop;
      setSoloedLoop(previousLoop);
      if (previousLoop && previousLoop !== nextLoop) {
        void Promise.resolve(onEqSoloChange(previousLoop, true)).catch(() => undefined);
      }
      console.warn('Virtual Loop solo update failed', error);
    } finally {
      setSoloChanging(false);
    }
  }, [onEqSoloChange, soloChanging]);
  const soloNavigationItemForLoop = useCallback((loopId: LoopId): EditorNavigationBarItem | undefined => {
    if (!onEqSoloChange) return undefined;
    const label = loopId === 'loop1' ? 'VL-1' : 'VL-2';
    const active = soloedLoop === loopId;
    return {
      key: `solo-virtual-loop-bus-${loopId}`,
      icon: SoloSymbol,
      label: active ? `Stop Soloing ${label}` : `Solo ${label}`,
      title: active ? `Stop Soloing ${label}` : `Solo ${label} While Editing`,
      quickActionColor: '#F15025',
      quickActionInvertWhenActive: true,
      quickActionOutline: true,
      active,
      disabled: soloChanging,
      onClick: () => { void toggleLoopSolo(loopId); },
    };
  }, [onEqSoloChange, soloChanging, soloedLoop, toggleLoopSolo]);
  const mixerNavigationItem: EditorNavigationBarItem | undefined = onOpenSignalMixer ? {
    key: 'mixer', icon: SlidersHorizontal, label: 'Mixer',
    quickActionColor: UTILITY_QUICK_ACTION_COLORS.mixer,
    onClick: onOpenSignalMixer, title: 'Mixer',
  } : undefined;
  const soloNavigationItem = useMemo(
    () => soloNavigationItemForLoop(selectedLoop),
    [selectedLoop, soloNavigationItemForLoop],
  );
  const canEditLoop = useCallback((loopId: LoopId) => (
    editableWhenBypassed || (loopId === 'loop1' ? virtualLoop1Enabled : virtualLoop2Enabled)
  ), [editableWhenBypassed, virtualLoop1Enabled, virtualLoop2Enabled]);
  const toggleSelectedLoopEnabled = useCallback(() => {
    if (virtualLoopBypassLocked) return;
    if (selectedLoop === 'loop1') {
      onLoop1EnabledChange(!virtualLoop1Enabled);
      return;
    }
    onLoop2EnabledChange(!virtualLoop2Enabled);
  }, [
    virtualLoopBypassLocked,
    onLoop1EnabledChange,
    onLoop2EnabledChange,
    selectedLoop,
    virtualLoop1Enabled,
    virtualLoop2Enabled,
  ]);

  const editingPedal = useMemo(() => {
    if (!editingPedalTarget) {
      return null;
    }

    const source = editingPedalTarget.loopId === 'loop1' ? loop1VisiblePedals : loop2VisiblePedals;
    return source.find(pedal => pedal && (pedal.instanceId ?? pedal.id) === editingPedalTarget.instanceId) ?? null;
  }, [editingPedalTarget, loop1VisiblePedals, loop2VisiblePedals]);
  useEffect(() => {
    if (editingPedalTarget && !editingPedal) {
      setEditingPedalTarget(null);
    }
  }, [editingPedal, editingPedalTarget]);

  const [dualPick, setDualPick] = useState(false);
  const dualTemplate = virtualLibrary.find(pedal => pedal.id === 'mod-ltvir-dual');
  const modulationTemplate = virtualLibrary.find(pedal => pedal.id === 'mod-ltvir');
  const contextualVirtualLibrary = useMemo(
    () => organiseVirtualPedalLibrary(virtualLibrary)
      .filter((pedal) => isVirtualPedalDrawerVisible(pedal) && !isStandaloneLowHighPassPedal(pedal))
      .flatMap((pedal) => {
        let entries = [pedal];
        // Local modulation banks are selected from My Captures.
        if (pedal.id === 'mod-ltvir' || pedal.id === 'mod-ltvir-dual') return [];
        if (pedal.id === 'neural-inline-ir') {
          const base = { ...pedal, metadata: { ...pedal.metadata, source_id: 'neural-inline-ir', runtime_gtx_prefix: 'inline_ir' } };
          entries = namMode === 'legacy' ? [] : [
            { ...base, name: 'TONE3000 IR', metadata: { ...base.metadata, tone3000_browser: true } },
            ...cabCollections(inlineIrFiles).map(folder => ({
              ...withInlineIrFile(base, folder.files[0]), id: `neural-inline-ir::${folder.id}`, name: folder.name,
            })),
          ];
        }
        if (standaloneNamPedalPrefix(pedal) === 'nam') {
          const source = String(pedal.metadata?.source_id || pedal.id);
          entries = [
            { ...pedal, id: `${source}::tone3000`, name: 'TONE3000',
              metadata: { ...pedal.metadata, source_id: source, tone3000_browser: true, artwork_slug: 'tone3000' } },
            ...buildStandaloneNamCollectionFolders(pedal, standaloneNamFiles),
          ];
        }
        return entries.map((entry) => ({
          ...entry,
          color: paletteColor('virtualPedal', virtualPedalCategoryIndex(entry.type), colorPalettes),
        }));
      }),
    [colorPalettes, namMode, standaloneNamFiles, inlineIrFiles, virtualLibrary],
  );
  const pedalLibrary = useMemo(
    () => contextualVirtualLibrary.filter((pedal) => (
      pedal.type !== 'amp'
      && !isAmpUtilityPedal(pedal)
      && standaloneNamPedalPrefix(pedal) !== 'snam'
    )),
    [contextualVirtualLibrary],
  );
  const drawerPedalStack = (drawerTarget?.loopId ?? selectedLoop) === 'loop1'
    ? loop1Parts.pedalStack
    : loop2Parts.pedalStack;
  const drawerActivePedalIds = useMemo(
    () => new Set(drawerPedalStack.map(virtualPedalPlacementIdentity)),
    [drawerPedalStack],
  );
  const namLimit = namMode === 'legacy' ? 1 : 2;
  const namAtLimit = new Set(drawerPedalStack.map(standaloneNamPedalPrefix).filter(Boolean)).size >= namLimit;
  const drawerOccupant = drawerTarget?.kind === 'pedal'
    ? (drawerTarget.loopId === 'loop1' ? loop1VisiblePedals : loop2VisiblePedals)[drawerTarget.slotIndex]
    : undefined;
  const targetingNam = Boolean(drawerOccupant && standaloneNamPedalPrefix(drawerOccupant));
  const hideNam = namAtLimit && !targetingNam;
  const toneBrowserPedal = pedalLibrary.find(pedal => standaloneNamPedalPrefix(pedal) && pedal.metadata?.tone3000_browser === true);
  const captureNamTemplate = !hideNam || namMode === 'legacy' ? toneBrowserPedal : undefined;
  const availablePedalLibrary = useMemo(
    () => pedalLibrary.filter((pedal) => (
      standaloneNamPedalPrefix(pedal) === 'nam' ? !hideNam
        : !drawerActivePedalIds.has(virtualPedalPlacementIdentity(pedal))
          || Boolean(isInlineIr(pedal) && drawerOccupant && isInlineIr(drawerOccupant))
    )),
    [drawerActivePedalIds, pedalLibrary, hideNam, drawerOccupant],
  );
  const pedalSearchQuery = drawerTarget?.kind === 'pedal' ? librarySearch.trim().toLowerCase() : '';
  const matchingPedalLibrary = useMemo(() => (
    pedalSearchQuery
      ? availablePedalLibrary.filter(pedal => pedal.name.toLowerCase().includes(pedalSearchQuery))
      : availablePedalLibrary
  ), [availablePedalLibrary, pedalSearchQuery]);
  const libraryCategories = useMemo(() => {
    const availableCategories = new Set(matchingPedalLibrary.map(pedalDrawerCategoryId));
    // Keep other catalog sections visible when their effects are already placed.
    const catalogCategories = pedalSearchQuery ? availableCategories : new Set(pedalLibrary.map(pedalDrawerCategoryId));
    return [
      ...['nam', 'ir'].filter(id => availableCategories.has(id)),
      ...[...catalogCategories].filter(id => id !== 'nam' && id !== 'ir'),
    ];
  }, [matchingPedalLibrary, pedalLibrary, pedalSearchQuery]);
  const groupedLibrary = useMemo(() => {
    const pedals: Pedal[] = [];
    const categories = libraryCategories.map((id) => {
      const entries = matchingPedalLibrary.filter((pedal) => pedalDrawerCategoryId(pedal) === id);
      const category = { id, label: virtualPedalCategoryLabel(id), startIndex: pedals.length, count: entries.length };
      pedals.push(...entries);
      return category;
    });
    return { pedals, categories };
  }, [matchingPedalLibrary, libraryCategories]);
  const visibleLibrary = groupedLibrary.pedals;
  const navigateLibraryCategory = useCallback((id: string) => {
    setLibraryCategory(id);
    setLibraryCategoryNavigation((current) => ({ id, request: (current?.request ?? 0) + 1 }));
  }, []);
  useEffect(() => {
    if (!libraryCategories.includes(libraryCategory)) {
      setLibraryCategory(libraryCategories[0] ?? '');
    }
  }, [libraryCategories, libraryCategory]);
  useLayoutEffect(() => {
    const viewport = libraryCategoryViewportRef.current;
    const selected = viewport?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!viewport || !selected) return;
    const viewportBounds = viewport.getBoundingClientRect();
    const selectedBounds = selected.getBoundingClientRect();
    if (selectedBounds.left < viewportBounds.left) viewport.scrollLeft -= viewportBounds.left - selectedBounds.left;
    else if (selectedBounds.right > viewportBounds.right) viewport.scrollLeft += selectedBounds.right - viewportBounds.right;
  }, [drawerHeight, libraryCategory]);

  const createStackInstance = useCallback((pedal: Pedal): Pedal => {
    const sourceId = (standaloneNamPedalPrefix(pedal) || pedal.metadata?.runtime_gtx_prefix === 'inline_ir' || pedal.metadata?.runtime_gtx_prefix === 'ltvir') && typeof pedal.metadata?.source_id === 'string'
      ? pedal.metadata.source_id
      : pedal.id;
    return {
      ...pedal,
      // Drawer variants need unique ids for rendering, but the placed pedal
      // keeps the catalog id expected by existing presets and the runtime.
      id: sourceId,
      color: paletteColor('virtualPedal', virtualPedalCategoryIndex(pedal.type), colorPalettes),
      enabled: pedal.enabled !== false,
      instanceId: pedal.instanceId && pedal.instanceId.trim()
        ? pedal.instanceId
        : `${sourceId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      parameters: { ...(pedal.parameters ?? {}) },
      parameterDefs: pedal.parameterDefs ? pedal.parameterDefs.map((definition) => ({ ...definition })) : undefined,
      metadata: pedal.metadata && typeof pedal.metadata === 'object' ? { ...pedal.metadata } : undefined,
      shape: normaliseShape(pedal.shape),
    };
  }, [colorPalettes]);

  const updateLoopVisiblePedals = useCallback((loopId: LoopId, nextVisiblePedals: (Pedal | null)[]) => {
    if (!canEditLoop(loopId)) {
      return;
    }
    const parts = loopId === 'loop1' ? loop1Parts : loop2Parts;
    const slotCount = loopId === 'loop1' ? LOOP_1_PEDAL_SLOT_COUNT : LOOP_2_PEDAL_SLOT_COUNT;
    const nextStack = composeVirtualStack(
      virtualPedalsFromSlots(nextVisiblePedals.slice(0, slotCount)),
      parts.ampInStack,
      parts.ampUtilityPedal,
      parts.inputGate,
    );

    if (loopId === 'loop1') {
      onUpdateLoop1Stack(nextStack);
      return;
    }

    onUpdateLoop2Stack(nextStack);
  }, [
    loop1Parts,
    loop2Parts,
    LOOP_1_PEDAL_SLOT_COUNT,
    LOOP_2_PEDAL_SLOT_COUNT,
    canEditLoop,
    onUpdateLoop1Stack,
    onUpdateLoop2Stack,
  ]);

  const openLibraryDrawer = useCallback((target: DrawerTarget) => {
    if (snapshotLocked || !canEditLoop(target.loopId) || (target.kind === 'pedal' && effectsLoopBypass.bypassed[target.loopId])) {
      return;
    }
    libraryPlacementInProgressRef.current = false;
    setSelectedLoop(target.loopId);
    setFocusedAmp(null);
    setEditingPedalTarget(null);
    dismissOnScreenKeyboard();
    setLibrarySearch('');
    setLastDrawerType(target.kind === 'pedal' ? 'pedal' : target.stage);
    setDrawerTarget(target);
    setDrawerHeight(1);
  }, [snapshotLocked, canEditLoop, effectsLoopBypass.bypassed.loop1, effectsLoopBypass.bypassed.loop2]);

  const openPedalDrawer = useCallback((loopId: LoopId, slotIndex: number) => {
    openLibraryDrawer({ loopId, slotIndex, kind: 'pedal' });
  }, [openLibraryDrawer]);

  const selectDrawerType = useCallback((type: 'pedal' | AmpStageId) => {
    const emptySlot = selectedLoopVisiblePedals.indexOf(null);
    openLibraryDrawer(type === 'pedal'
      ? { kind: 'pedal', loopId: selectedLoop, slotIndex: drawerTarget?.kind === 'pedal'
        ? drawerTarget.slotIndex : emptySlot >= 0 ? emptySlot : selectedLoopSlotCount - 1 }
      : { kind: 'amp-stage', loopId: selectedLoop, stage: type });
  }, [drawerTarget, openLibraryDrawer, selectedLoop, selectedLoopVisiblePedals, selectedLoopSlotCount]);

  const openSelectedLoopDrawer = useCallback(() => {
    selectDrawerType(lastDrawerType);
  }, [lastDrawerType, selectDrawerType]);

  const closeDrawer = useCallback(() => {
    dismissOnScreenKeyboard();
    setLibrarySearch('');
    setDrawerHeight(0);
    setDrawerTarget(null);
  }, []);

  const handleDrawerDragEnd = useCallback((_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (editingPedal) {
      closeDrawer();
      return;
    }

    const velocity = info.velocity.y;
    const offset = info.offset.y;

    if (drawerHeight === 0) {
      if (offset < -100 || velocity < -500) {
        openSelectedLoopDrawer();
      } else {
        setDrawerHeight(0);
      }
      return;
    }

    if (offset > 100 || velocity > 500) {
      closeDrawer();
    } else {
      setDrawerHeight(1);
    }
  }, [closeDrawer, drawerHeight, editingPedal, openSelectedLoopDrawer]);

  useEffect(() => {
    if (editingPedal && drawerHeight > 0) {
      closeDrawer();
    }
  }, [closeDrawer, drawerHeight, editingPedal]);

  const canReplaceBankSlot = useCallback((loop: LoopId, pedal?: Pedal | null, remove?: NonNullable<BankEditWarning['removal']>['apply'], stage?: AmpStageId) => {
    if (snapshotLocked) return false;
    if (!pedal) return true;
    const lane = loop === 'loop1' ? 'primary' : 'secondary';
    const instanceId = pedal.instanceId ?? pedal.id;
    const users = stage ? bankStageUsage?.[lane]?.[instanceId]?.[stage] : bankUsage?.[lane]?.[instanceId];
    const namBypass = remove && namBypassFor(loop, pedal);
    const namNotice = !namBypass ? '' : namBypass === 'no-lite-variant'
      ? `${pedal.name} needs a compatible Lite variant to work in Lite NAM mode.`
      : `${pedal.name} will work as expected in Lite NAM mode.`;
    if (!users?.length) {
      if (!remove || !namNotice) return true;
      setNamRemoval({ message: `${namNotice} Remove this effect?`, apply: () => { void remove(); } });
      return false;
    }
    const name = stage === 'head' ? 'The amp head' : stage ? `The ${stage.toUpperCase()} stage` : pedal.name;
    onBankEditBlocked?.({
      message: `${name} is enabled in ${users.join(', ')}. ${remove
        ? 'Bypass it in those snapshots and remove it from the bank when you save.'
        : 'Bypass it in those snapshots before replacing it.'}${namNotice ? ` ${namNotice}` : ''}`,
      removal: remove ? { slot: { lane, instanceId, stage }, apply: remove } : undefined,
    });
    return false;
  }, [snapshotLocked, bankUsage, bankStageUsage, onBankEditBlocked, namBypassFor]);

  const replaceOrInsertPedal = useCallback((loopId: LoopId, targetIndex: number, pedal: Pedal, myCaptures = false) => {
    if (!canEditLoop(loopId) || pedal.type === 'amp' || standaloneNamPedalPrefix(pedal) === 'snam') {
      return false;
    }

    const nextPedals = loopId === 'loop1' ? [...loop1VisiblePedals] : [...loop2VisiblePedals];
    if (targetIndex < 0 || targetIndex >= nextPedals.length) return false;
    // Guitarix permits one instance of each virtual effect in a loop. All
    // file-specific NAM cards resolve to the same NAM plugin identity.
    if (namMode !== 'legacy' && standaloneNamPedalPrefix(pedal) === 'nam') {
      const occupant = nextPedals[targetIndex];
      const targetPrefix = occupant && standaloneNamPedalPrefix(occupant);
      const firstUsed = nextPedals.some(item => item && standaloneNamPedalPrefix(item) === 'nam');
      if (!targetPrefix && firstUsed && nextPedals.some(item => item && standaloneNamPedalPrefix(item) === 'snam')) return false;
      if (targetPrefix === 'snam' || (!targetPrefix && firstUsed && !nextPedals.some(item => item && standaloneNamPedalPrefix(item) === 'snam'))) {
        pedal = { ...pedal, id: 'neural-snam',
          metadata: { ...pedal.metadata, source_id: 'neural-snam', runtime_gtx_prefix: 'snam' },
          parameterDefs: pedal.parameterDefs?.map(def => ({ ...def, gtx_name: def.gtx_name?.replace(/^nam\./, 'snam.') })),
        };
      }
    }
    const placementIdentity = virtualPedalPlacementIdentity(pedal);
    const instance = createStackInstance(isBankEditor ? { ...pedal, enabled: true } : pedal);
    const existingIndex = nextPedals.findIndex(
      existingPedal => existingPedal && virtualPedalPlacementIdentity(existingPedal) === placementIdentity,
    );
    const browseTones = pedal.metadata?.tone3000_browser === true;
    const target = nextPedals[targetIndex];
    const targetMatches = browseTones && target && virtualPedalPlacementIdentity(target) === placementIdentity;
    const index = existingIndex < 0 || targetMatches ? targetIndex : existingIndex;
    const occupant = nextPedals[index];
    // My Captures can also select a modulation processor in a different slot.
    // Validate the actual destination when the player chooses the model.
    if (!myCaptures && !canReplaceBankSlot(loopId, occupant)) return false;
    if (browseTones) {
      // Selecting the cloud block opens its focus browser. A processor is
      // placed only after the guitarist picks a model and confirms Add.
      dismissOnScreenKeyboard();
      setToneTarget({ loopId, kind: 'pedal', index, myCaptures, pedal: existingIndex >= 0 && occupant ? occupant : instance,
        slotOccupant: occupant?.instanceId ?? occupant?.id ?? null });
      return true;
    }
    let placed = instance;
    if (existingIndex >= 0 && occupant && (instance.id === 'mod-ltvir-dual' || occupant.id === 'mod-ltvir-dual')) {
      setEditingPedalTarget({ loopId, instanceId: occupant.instanceId ?? occupant.id });
      closeDrawer();
      return false;
    }
    if (existingIndex >= 0 && occupant && instance.id === 'mod-ltvir') {
      placed = { ...occupant, name: instance.name, enabled: isBankEditor || occupant.enabled, metadata: { ...occupant.metadata, ...instance.metadata } };
    } else if (existingIndex >= 0 && occupant) {
      // NAM captures are alternate files for one processor. Selecting a new
      // capture from its drawer folder replaces the existing NAM in place.
      if (!standaloneNamPedalPrefix(pedal) && pedal.metadata?.runtime_gtx_prefix !== 'inline_ir') {
        return false;
      }
      const previous = occupant;
      const metadata = { ...previous.metadata };
      // Replace the capture identity while keeping per-instance assignments.
      for (const key of ['nam_path', 'nam_collection_id', 'nam_collection_name', 'nam_collection_count',
        'nam_source', 'nam_import_origin', 'ir_path', 'ir_collection_id', 'ir_collection_name',
        'ir_source', 'ir_import_origin', 'tone3000', 'tone3000_browser', 'artwork_slug']) {
        delete metadata[key];
        if (instance.metadata?.[key] !== undefined) metadata[key] = instance.metadata[key];
      }
      placed = { ...previous, id: instance.id, name: instance.name,
        enabled: isBankEditor ? true : previous.enabled,
        parameterDefs: instance.parameterDefs ?? previous.parameterDefs,
        metadata: { ...metadata, source_id: instance.id, runtime_gtx_prefix: isInlineIr(instance) ? 'inline_ir' : standaloneNamPedalPrefix(instance) } };
    }

    nextPedals[index] = placed;
    closeDrawer();
    setFocusedAmp(null);
    setEditingPedalTarget({ loopId, instanceId: placed.instanceId ?? placed.id });
    updateLoopVisiblePedals(loopId, nextPedals);
    return true;
  }, [canReplaceBankSlot, namMode, closeDrawer, createStackInstance, canEditLoop, loop1VisiblePedals, loop2VisiblePedals, updateLoopVisiblePedals, isBankEditor]);

  const updateLoopAmp = useCallback((loopId: LoopId, amp: Pedal | null, utilityPedal: Pedal | null) => {
    if (!canEditLoop(loopId)) {
      return;
    }
    const parts = loopId === 'loop1' ? loop1Parts : loop2Parts;
    const slotCount = loopId === 'loop1' ? LOOP_1_PEDAL_SLOT_COUNT : LOOP_2_PEDAL_SLOT_COUNT;
    const nextStack = composeVirtualStack(
      parts.pedalStack.slice(0, slotCount),
      amp,
      amp ? utilityPedal : null,
      parts.inputGate,
    );

    if (loopId === 'loop1') {
      onUpdateLoop1Stack(nextStack);
      return;
    }

    onUpdateLoop2Stack(nextStack);
  }, [canEditLoop, loop1Parts, loop2Parts, onUpdateLoop1Stack, onUpdateLoop2Stack, LOOP_1_PEDAL_SLOT_COUNT, LOOP_2_PEDAL_SLOT_COUNT]);

  const ampController = useAmpStackController({
    amps: { loop1: loop1Parts.ampInStack, loop2: loop2Parts.ampInStack }, runtimeEnabled, contextKey,
    catalogNeeded: drawerTarget?.kind === 'amp-stage' || focusedAmp?.stage === 'nam' || focusedAmp?.stage === 'ir', previewNamFiles, previewIrFiles, createAmp: buildDefaultAmpInstance,
    onLocalUpdate: (loopId, amp) => updateLoopAmp(loopId, amp, (loopId === 'loop1' ? loop1Parts : loop2Parts).ampUtilityPedal),
    canChange: (loopId, stage, updates) => !Object.keys(updates).some(key => key !== 'enabled' && key !== 'controls')
      || canReplaceBankSlot(loopId, (loopId === 'loop1' ? loop1Parts : loop2Parts).ampInStack, undefined, stage),
    onChange: (loopId, instanceId, stage, updates) =>
      (loopId === 'loop1' ? onLoop1AmpStageChange : onLoop2AmpStageChange)(instanceId, stage, updates),
    onEnsure: onEnsureAmpStage,
    onRefresh: (loopId, instanceId) => (loopId === 'loop1' ? onLoop1AmpStageStatusRefresh : onLoop2AmpStageStatusRefresh)(instanceId),
  });
  const toggleLoopAmpStageEnabled = useCallback(async (loopId: LoopId, stage: AmpStageId) => {
    const amp = (loopId === 'loop1' ? loop1Parts : loop2Parts).ampInStack;
    if (songAmpBypass || !canEditLoop(loopId) || !amp) return;
    const config = normaliseStageConfig(amp.metadata);
    if (!virtualAmpStagePresent(stage, config)) return;
    const enableAmp = Boolean(isBankEditor && amp.enabled === false && amp.instanceId);
    if (await ampController.change(loopId, stage, { enabled: enableAmp || !config[stage].enabled }) && enableAmp && amp.instanceId) {
      (loopId === 'loop1' ? onLoop1TogglePedalEnabled : onLoop2TogglePedalEnabled)(amp.instanceId, true);
    }
  }, [songAmpBypass, canEditLoop, loop1Parts, loop2Parts, ampController.change, isBankEditor, onLoop1TogglePedalEnabled, onLoop2TogglePedalEnabled]);
  const removeLoopAmpStage = useCallback((loopId: LoopId, stage: AmpStageId) => {
    const amp = (loopId === 'loop1' ? loop1Parts : loop2Parts).ampInStack;
    if (!canEditLoop(loopId) || !amp) return;
    const remove = () => ampController.change(loopId, stage, stageClearUpdates(stage), '', true);
    if (canReplaceBankSlot(loopId, amp, remove, stage)) void remove();
  }, [canEditLoop, canReplaceBankSlot, loop1Parts, loop2Parts, ampController.change]);
  const openAmpLoop = useCallback((loopId: LoopId, stage: AmpStageId = 'head', namSlot: 'fileA' | 'fileB' = 'fileA') => {
    openLibraryDrawer({ kind: 'amp-stage', loopId, stage, namSlot });
  }, [openLibraryDrawer]);
  const focusAmpStage = useCallback((loopId: LoopId, stage: AmpStageId, namSlot: 'fileA' | 'fileB' = 'fileA') => {
    if (!canEditLoop(loopId)) return;
    setSelectedLoop(loopId);
    setLastDrawerType(stage);
    closeDrawer();
    setEditingPedalTarget(null);
    setFocusedAmp({ loopId, stage, namSlot });
  }, [canEditLoop, closeDrawer]);
  const activateAmpStage = useCallback((loopId: LoopId, stage: AmpStageId) => {
    const amp = (loopId === 'loop1' ? loop1Parts : loop2Parts).ampInStack;
    const config = normaliseStageConfig(amp?.metadata);
    if (virtualAmpStagePresent(stage, config, Boolean(amp))) {
      focusAmpStage(loopId, stage);
      return;
    }
    openAmpLoop(loopId, stage);
  }, [focusAmpStage, loop1Parts, loop2Parts, openAmpLoop]);
  const placeAmpItem = useCallback(async (item: AmpStackLibraryItem, loopId?: LoopId) => {
    const target = drawerTargetRef.current;
    const destinationLoop = loopId ?? (target?.kind === 'amp-stage' ? target.loopId : undefined);
    if (target?.kind !== 'amp-stage' || !destinationLoop || !canEditLoop(destinationLoop)
      || (!loopId && (target.stage === 'ir') !== (item.kind === 'ir')) || (item.kind !== 'head' && item.file.loadable === false)) return;
    const destinationAmp = (destinationLoop === 'loop1' ? loop1Parts : loop2Parts).ampInStack;
    const updates = ampLibraryItemUpdates(item, namMode === 'single', normaliseStageConfig(destinationAmp?.metadata).nam);
    if (await ampController.change(destinationLoop, item.kind, updates, ampLibraryItemKey(item))) {
      // Older presets can carry a bypassed amp wrapper as well as a bypassed
      // stage. A fresh placement is always an activation, just like dropping
      // any other effect into a slot.
      if (destinationAmp?.enabled === false && destinationAmp.instanceId) {
        (destinationLoop === 'loop1' ? onLoop1TogglePedalEnabled : onLoop2TogglePedalEnabled)(
          destinationAmp.instanceId,
          true,
        );
      }
      if (drawerTargetRef.current === target) focusAmpStage(destinationLoop, item.kind, item.kind === 'nam' ? item.namSlot : undefined);
    }
  }, [namMode, canEditLoop, ampController.change, focusAmpStage, loop1Parts, loop2Parts, onLoop1TogglePedalEnabled, onLoop2TogglePedalEnabled]);
  const selectEditorLoop = useCallback((loopId: LoopId) => {
    if (!allowLoopSwitching || loopId === selectedLoop) return;
    if (soloLoopRef.current) {
      void toggleLoopSolo(loopId);
    }
    setSelectedLoop(loopId);
    setEditingPedalTarget(null);
    setFocusedAmp(null);
    closeDrawer();
  }, [allowLoopSwitching, closeDrawer, selectedLoop, toggleLoopSolo]);

  const browseAmpTones = (loopId: LoopId, stage: AmpStageId, slot: 'fileA' | 'fileB' = 'fileA') =>
    setToneTarget({ kind: 'amp', loopId, stage: stage === 'ir' ? 'ir' : 'nam', slot });

  const handleLibraryPlacement = useCallback((pedal: Pedal, explicitTarget?: DrawerTarget | null) => {
    const target = explicitTarget ?? drawerTarget;
    if (!target || libraryPlacementInProgressRef.current) {
      return;
    }

    if (target.kind !== 'pedal') return;

    if (pedal.type === 'amp') {
      return;
    }

    libraryPlacementInProgressRef.current = true;
    if (!replaceOrInsertPedal(target.loopId, target.slotIndex, pedal)) {
      libraryPlacementInProgressRef.current = false;
    }
  }, [drawerTarget, replaceOrInsertPedal]);

  const moveLoopPedal = useCallback((loopId: LoopId, fromIndex: number, toIndex: number) => {
    if (snapshotLocked || !canEditLoop(loopId)) {
      return;
    }
    const visiblePedals = loopId === 'loop1' ? [...loop1VisiblePedals] : [...loop2VisiblePedals];
    const moved = visiblePedals[fromIndex];
    if (!moved || toIndex < 0 || toIndex >= visiblePedals.length || fromIndex === toIndex) return;
    if (visiblePedals[toIndex]) {
      visiblePedals.splice(fromIndex, 1);
      visiblePedals.splice(toIndex, 0, moved);
    } else {
      visiblePedals[fromIndex] = null;
      visiblePedals[toIndex] = moved;
    }
    updateLoopVisiblePedals(loopId, visiblePedals);
  }, [snapshotLocked, canEditLoop, loop1VisiblePedals, loop2VisiblePedals, updateLoopVisiblePedals]);

  const removeLoopPedal = useCallback((loopId: LoopId, index: number) => {
    if (!canEditLoop(loopId)) {
      return;
    }
    const visiblePedals = loopId === 'loop1' ? loop1VisiblePedals : loop2VisiblePedals;
    const pedal = visiblePedals[index];
    if (!pedal) return;
    const remove = () => {
      updateLoopVisiblePedals(loopId, visiblePedals.map((item, pedalIndex) => pedalIndex === index ? null : item));
      setEditingPedalTarget(current => current?.loopId === loopId && current.instanceId === pedal.instanceId ? null : current);
    };
    if (canReplaceBankSlot(loopId, pedal, remove)) remove();
  }, [canReplaceBankSlot, canEditLoop, loop1VisiblePedals, loop2VisiblePedals, updateLoopVisiblePedals]);

  const registerPointerDropSlot = useCallback((
    loopId: LoopId,
    index: number,
    node: HTMLElement | null,
    dropEnabled: boolean,
    stage?: AmpStageId, lane?: NamDropLane,
  ) => {
    const key = stage ? `${loopId}:amp:${stage}${lane ? ':' + lane : ''}` : `${loopId}:${index}`;
    if (!node) {
      registeredDropSlotsRef.current.delete(key);
      return;
    }
    registeredDropSlotsRef.current.set(key, {
      key,
      loopId,
      index,
      node,
      stage, lane,
      dropEnabled,
    });
  }, []);

  const readPointerDropTargets = useCallback((payload: PointerDragPayload): PointerDropTarget[] => (
    [...registeredDropSlotsRef.current.values()]
      .filter((slot) => {
        if (!slot.dropEnabled) {
          return false;
        }
        if (payload.kind === 'amp-library') return slot.stage && (slot.stage === 'ir'
          ? payload.item.kind === 'ir' : payload.item.kind !== 'ir');
        if (slot.stage) return false;
        if (payload.kind === 'library') {
          return payload.pedal.type !== 'amp';
        }
        if (payload.pedal.type === 'amp') return false;
        return slot.loopId === payload.loopId && slot.index !== payload.index;
      })
      .map((slot) => ({
        key: slot.key,
        loopId: slot.loopId,
        index: slot.index,
        stage: slot.stage,
        lane: payload.kind === 'amp-library' && payload.item.kind === 'head' && slot.node.hasAttribute('data-nam-drop-lane')
          ? 'unavailable' as const : slot.lane,
        rect: slot.node.getBoundingClientRect(),
      }))
  ), []);

  const applyPointerDragFrame = useCallback(() => {
    const gesture = pointerDragGestureRef.current;
    if (!gesture) {
      return;
    }
    const previousTargetKey = gesture.target?.key;
    if (gesture.refreshTargetsOnNextFrame) {
      gesture.targets = readPointerDropTargets(gesture.payload);
      gesture.target = gesture.targets.find((target) => target.key === previousTargetKey) ?? null;
      gesture.removalBinRect = gesture.payload.kind === 'slot' || gesture.removal
        ? removalBinRef.current?.getBoundingClientRect() ?? null
        : null;
      gesture.refreshTargetsOnNextFrame = false;
    }
    const binRect = gesture.removalBinRect;
    const isOverRemovalBin = Boolean(
      binRect && binRect.width > 0
      && gesture.latestClientX >= binRect.left && gesture.latestClientX <= binRect.right
      && gesture.latestClientY >= binRect.top && gesture.latestClientY <= binRect.bottom,
    );
    const candidate = isOverRemovalBin
      ? null
      : nearbyDropTarget(gesture.targets, gesture.target?.key, gesture.latestClientX, gesture.latestClientY);
    const nextTarget = candidate?.lane === 'unavailable' ? null : candidate;
    // Use the same target for the visible preview and the eventual drop.
    if (pointerDragGhostRef.current) {
      const rect = nextTarget?.rect;
      Object.assign(pointerDragGhostRef.current.style, {
        opacity: isOverRemovalBin ? '0' : '1',
        width: `${rect?.width ?? gesture.ghostWidth}px`,
        height: `${rect?.height ?? gesture.ghostHeight}px`,
        transform: `translate3d(${rect?.left ?? gesture.latestClientX - gesture.ghostWidth / 2}px, ${rect?.top ?? gesture.latestClientY - gesture.ghostHeight / 2}px, 0)`,
      });
    }
    if (
      nextTarget?.key === previousTargetKey
      && isOverRemovalBin === gesture.isOverRemovalBin
    ) {
      return;
    }
    gesture.target = nextTarget;
    gesture.isOverRemovalBin = isOverRemovalBin;
    setPointerDragVisual((current) => current ? {
      ...current,
      targetKey: nextTarget?.key ?? null,
      isOverRemovalBin,
    } : current);
  }, [readPointerDropTargets]);

  const schedulePointerDragFrame = useCallback(() => {
    const gesture = pointerDragGestureRef.current;
    if (!gesture || gesture.frameId !== null) {
      return;
    }
    gesture.frameId = window.requestAnimationFrame(() => {
      gesture.frameId = null;
      applyPointerDragFrame();
    });
  }, [applyPointerDragFrame]);

  const clearPointerDrag = useCallback((outcome: 'commit' | 'cancel' = 'cancel', releaseCapture = true) => {
    const gesture = pointerDragGestureRef.current;
    if (!gesture) {
      return;
    }
    pointerDragGestureRef.current = null;
    if (gesture.frameId !== null) {
      window.cancelAnimationFrame(gesture.frameId);
    }
    if (gesture.started) {
      suppressLibraryClickUntilRef.current = performance.now() + 250;
      setPointerDragVisual(null);
    }
    try {
      if (releaseCapture && gesture.handle.hasPointerCapture(gesture.pointerId)) {
        gesture.handle.releasePointerCapture(gesture.pointerId);
      }
    } catch {
      // Capture may already have been released by navigation or the browser.
    }
    if (gesture.started) {
      markBrowserInteractionEnd(gesture.interactionId, outcome);
    }
  }, []);

  const beginPointerDrag = useCallback((
    payload: PointerDragPayload,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    if (
      snapshotLocked || pointerDragGestureRef.current
      || (payload.kind === 'slot' && !canEditLoop(payload.loopId))
      || (payload.kind !== 'slot' && (!drawerTarget || !canEditLoop(drawerTarget.loopId)))
      || !event.isPrimary
      || (event.pointerType === 'mouse' && event.button !== 0)
    ) {
      return;
    }
    const isSlot = payload.kind === 'slot';
    if (isSlot) {
      event.preventDefault();
      event.stopPropagation();
    }
    // Capture library touches before QtWebEngine can assign the stream to
    // native horizontal scrolling. A confirmed sideways gesture transfers
    // capture to the JavaScript viewport during the same pointer move.
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    pointerDragGestureRef.current = {
      interactionId: nextVirtualLoopPointerInteractionId(),
      pointerId: event.pointerId,
      payload,
      handle: event.currentTarget,
      latestClientX: event.clientX,
      latestClientY: event.clientY,
      startClientX: event.clientX,
      startClientY: event.clientY,
      started: false,
      refreshTargetsOnNextFrame: false,
      frameId: null,
      targets: [],
      target: null,
      removalBinRect: null,
      isOverRemovalBin: false,
      ghostWidth: DRAWER_PEDAL_WIDTH,
      ghostHeight: DRAWER_PEDAL_HEIGHT,
    };
  }, [snapshotLocked, drawerTarget, canEditLoop]);

  const handlePointerDragMove = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const gesture = pointerDragGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    gesture.latestClientX = event.clientX;
    gesture.latestClientY = event.clientY;
    if (!gesture.started) {
      const intent = gesture.payload.kind === 'slot'
        ? (Math.hypot(gesture.latestClientX - gesture.startClientX, gesture.latestClientY - gesture.startClientY) >= 6 ? 'drag' : 'pending')
        : pedalDrawerGestureIntent(gesture.startClientX, gesture.startClientY, gesture.latestClientX, gesture.latestClientY);
      if (intent === 'pending') {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (intent !== 'drag') {
        suppressLibraryClickUntilRef.current = performance.now() + 250;
        // Leave capture in place until this move bubbles to the drawer
        // viewport, which takes ownership of the horizontal swipe.
        clearPointerDrag('cancel', false);
        return;
      }
      try {
        gesture.handle.setPointerCapture(gesture.pointerId);
      } catch {
        clearPointerDrag('cancel');
        return;
      }
      gesture.started = true;
      if (gesture.payload.kind !== 'slot') dismissOnScreenKeyboard();
      if (gesture.payload.kind === 'slot') gesture.payload.onDragStart?.();
      const sourceGraphic = gesture.payload.kind === 'amp-library'
        ? gesture.handle.querySelector('[data-amp-library-graphic]') : null;
      const sourceRect = (sourceGraphic ?? gesture.handle).getBoundingClientRect();
      const ampStage = gesture.payload.kind === 'amp-library' ? gesture.payload.item.kind
        : gesture.payload.kind === 'slot' ? gesture.payload.ampStage : undefined;
      const fallbackWidth = ampStage
        ? AMP_SLOT_WIDTH_PX
        : DRAWER_PEDAL_WIDTH;
      const fallbackHeight = ampStage
        ? ampStage === 'ir' ? AMP_SLOT_WIDTH_PX : AMP_STAGE_SLOT_HEIGHT_PX
        : DRAWER_PEDAL_HEIGHT;
      gesture.ghostWidth = sourceRect.width || fallbackWidth;
      gesture.ghostHeight = sourceRect.height || fallbackHeight;
      gesture.targets = readPointerDropTargets(gesture.payload);
      gesture.removal = drawerCaptureRemoval(gesture.payload, standaloneNamFiles, inlineIrFiles);
      gesture.removalBinRect = gesture.payload.kind === 'slot' || gesture.removal ? removalBinRef.current?.getBoundingClientRect() ?? null : null;
      markBrowserInteractionStart(gesture.interactionId, 'virtual-loop-dnd');
      const sourceKey = gesture.payload.kind === 'amp-library' ? `amp-library:${ampLibraryItemKey(gesture.payload.item)}` : gesture.payload.kind === 'library'
        ? `library:${gesture.payload.pedal.id}`
        : gesture.payload.ampStage
          ? `${gesture.payload.loopId}:amp:${gesture.payload.ampStage}`
          : `${gesture.payload.loopId}:${gesture.payload.index}`;
      setPointerDragVisual({
        kind: gesture.payload.kind,
        removal: gesture.removal,
        sourceKey,
        pedal: gesture.payload.kind === 'amp-library' ? undefined : gesture.payload.pedal,
        item: gesture.payload.kind === 'amp-library' ? gesture.payload.item : undefined,
        ampStage: gesture.payload.kind === 'slot' ? gesture.payload.ampStage : undefined,
        targetKey: null,
        isOverRemovalBin: false,
        clientX: event.clientX,
        clientY: event.clientY,
        width: gesture.ghostWidth,
        height: gesture.ghostHeight,
      });
    }
    event.preventDefault();
    event.stopPropagation();
    schedulePointerDragFrame();
  }, [clearPointerDrag, inlineIrFiles, standaloneNamFiles, readPointerDropTargets, schedulePointerDragFrame]);

  const finishPointerDrag = useCallback((
    event: ReactPointerEvent<HTMLElement>,
    cancelled: boolean,
  ) => {
    const gesture = pointerDragGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    if (!gesture.started) {
      if (cancelled) suppressLibraryClickUntilRef.current = performance.now() + 250;
      clearPointerDrag('cancel');
      if (!cancelled && gesture.payload.kind === 'slot') gesture.payload.onTap?.();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    gesture.latestClientX = event.clientX;
    gesture.latestClientY = event.clientY;
    if (gesture.frameId !== null) {
      window.cancelAnimationFrame(gesture.frameId);
      gesture.frameId = null;
    }
    applyPointerDragFrame();
    const target = gesture.target;
    if (cancelled) {
      clearPointerDrag('cancel');
      return;
    }
    if (gesture.isOverRemovalBin && gesture.removal) {
      setCaptureRemoval(gesture.removal);
      clearPointerDrag('commit');
      return;
    }
    if (gesture.payload.kind === 'slot' && gesture.isOverRemovalBin) {
      if (gesture.payload.ampStage) removeLoopAmpStage(gesture.payload.loopId, gesture.payload.ampStage);
      else if (gesture.payload.pedal.type === 'amp') {
        const { loopId, pedal } = gesture.payload;
        const remove = () => updateLoopAmp(loopId, null, null);
        if (canReplaceBankSlot(loopId, pedal, remove)) remove();
      }
      else removeLoopPedal(gesture.payload.loopId, gesture.payload.index);
      clearPointerDrag('commit');
      return;
    }
    if (!target) {
      clearPointerDrag('cancel');
      return;
    }
    if (gesture.payload.kind === 'amp-library') {
      const item = gesture.payload.item;
      if (target.stage && target.lane !== 'unavailable') {
        void placeAmpItem(item.kind === 'nam' && target.lane ? { ...item, namSlot: target.lane } : item, target.loopId);
      }
      clearPointerDrag('commit');
      return;
    }
    if (gesture.payload.kind === 'library') {
      replaceOrInsertPedal(target.loopId, target.index, gesture.payload.pedal);
      clearPointerDrag('commit');
      return;
    }
    moveLoopPedal(gesture.payload.loopId, gesture.payload.index, target.index);
    clearPointerDrag('commit');
  }, [canReplaceBankSlot, applyPointerDragFrame, clearPointerDrag, placeAmpItem, moveLoopPedal, removeLoopAmpStage, removeLoopPedal, replaceOrInsertPedal, updateLoopAmp]);

  const handlePointerDragLostCapture = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const gesture = pointerDragGestureRef.current;
    // Touch starts on SVG artwork inside the button, so transferring implicit
    // capture from that descendant to the drag handle emits a bubbling loss.
    // Only loss from the handle itself means the active drag was interrupted.
    if (
      !gesture
      || gesture.pointerId !== event.pointerId
      || event.target !== gesture.handle
    ) {
      return;
    }
    finishPointerDrag(event, true);
  }, [finishPointerDrag]);

  const pointerDragHandleProps = useMemo(() => ({
    onPointerMove: handlePointerDragMove,
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => finishPointerDrag(event, false),
    onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => finishPointerDrag(event, true),
    onLostPointerCapture: handlePointerDragLostCapture,
  }), [finishPointerDrag, handlePointerDragLostCapture, handlePointerDragMove]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        clearPointerDrag();
      }
    };
    const handleBlur = () => clearPointerDrag('cancel');
    window.addEventListener('blur', handleBlur);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('keydown', handleKeyDown);
      clearPointerDrag();
    };
  }, [clearPointerDrag]);

  useEffect(() => {
    const disabledAmpLoop = focusedAmpLoop;
    if (disabledAmpLoop && !canEditLoop(disabledAmpLoop)) {
      setFocusedAmp(null);
    }
    if (drawerTarget && !canEditLoop(drawerTarget.loopId)) {
      closeDrawer();
    }
    if (editingPedalTarget && !canEditLoop(editingPedalTarget.loopId)) {
      setEditingPedalTarget(null);
    }
    if (pointerDragGestureRef.current) {
      const payload = pointerDragGestureRef.current.payload;
      const payloadLoop = payload.kind === 'slot' ? payload.loopId : drawerTarget?.loopId;
      if (!payloadLoop || !canEditLoop(payloadLoop)) {
        clearPointerDrag('cancel');
      }
    }
  }, [
    clearPointerDrag,
    closeDrawer,
    drawerTarget,
    editingPedalTarget,
    canEditLoop,
    focusedAmpLoop,
  ]);

  useEffect(() => {
    const invalidateTargets = () => {
      if (pointerDragGestureRef.current?.started) {
        pointerDragGestureRef.current.refreshTargetsOnNextFrame = true;
        schedulePointerDragFrame();
      }
    };
    window.addEventListener('resize', invalidateTargets);
    window.addEventListener('scroll', invalidateTargets, true);
    return () => {
      window.removeEventListener('resize', invalidateTargets);
      window.removeEventListener('scroll', invalidateTargets, true);
    };
  }, [schedulePointerDragFrame]);

  const toggleEditingPedal = useCallback((loopId: LoopId, instanceId: string) => {
    if (!canEditLoop(loopId)) {
      return;
    }
    setSelectedLoop(loopId);
    setLastDrawerType('pedal');
    setEditingPedalTarget((current) => (
      current?.loopId === loopId && current.instanceId === instanceId
        ? null
        : { loopId, instanceId }
    ));
  }, [canEditLoop]);

  const loop1EditingHandler = useCallback((paramName: string, value: number) => {
    if (!canEditLoop('loop1') || editingPedalTarget?.loopId !== 'loop1' || !editingPedal?.instanceId) {
      return;
    }
    onLoop1ParameterChange(editingPedal.instanceId, paramName, value);
  }, [canEditLoop, editingPedal, editingPedalTarget?.loopId, onLoop1ParameterChange]);

  const loop2EditingHandler = useCallback((paramName: string, value: number) => {
    if (!canEditLoop('loop2') || editingPedalTarget?.loopId !== 'loop2' || !editingPedal?.instanceId) {
      return;
    }
    onLoop2ParameterChange(editingPedal.instanceId, paramName, value);
  }, [canEditLoop, editingPedal, editingPedalTarget?.loopId, onLoop2ParameterChange]);

  const toggleEditingPedalEnabled = useCallback(() => {
    if (!editingPedal?.instanceId || !editingPedalTarget || !canEditLoop(editingPedalTarget.loopId)) {
      return;
    }
    const enabled = editingPedal.enabled === false;
    if (editingPedalTarget.loopId === 'loop1') {
      onLoop1TogglePedalEnabled(editingPedal.instanceId, enabled);
      return;
    }
    onLoop2TogglePedalEnabled(editingPedal.instanceId, enabled);
  }, [
    editingPedal,
    editingPedalTarget,
    canEditLoop,
    onLoop1TogglePedalEnabled,
    onLoop2TogglePedalEnabled,
  ]);

  const editingPreviewHandler = useCallback((
    paramName: string,
    value: number,
    interactionId: string,
    sequence: number,
  ) => {
    if (!editingPedal?.instanceId || !editingPedalTarget || !canEditLoop(editingPedalTarget.loopId)) {
      return;
    }
    const handler = editingPedalTarget.loopId === 'loop1'
      ? onLoop1ParameterPreview
      : onLoop2ParameterPreview;
    handler?.(editingPedal.instanceId, paramName, value, interactionId, sequence);
  }, [editingPedal, editingPedalTarget, canEditLoop, onLoop1ParameterPreview, onLoop2ParameterPreview]);

  const handleAmpParameterChange = useCallback((loopId: LoopId, paramName: string, value: number) => {
    if (!canEditLoop(loopId)) {
      return;
    }
    const parts = loopId === 'loop1' ? loop1Parts : loop2Parts;
    const amp = parts.ampInStack;
    if (!amp?.instanceId) return;
    if (!runtimeEnabled) {
      updateLoopAmp(loopId, withAmpParameterValue(amp, paramName, value), parts.ampUtilityPedal);
      return;
    }

    if (loopId === 'loop1') {
      onLoop1ParameterChange(amp.instanceId, paramName, value);
      return;
    }

    onLoop2ParameterChange(amp.instanceId, paramName, value);
  }, [runtimeEnabled, canEditLoop, loop1Parts, loop2Parts, onLoop1ParameterChange, onLoop2ParameterChange, updateLoopAmp]);

  const handleAmpParameterPreview = useCallback((
    loopId: LoopId,
    paramName: string,
    value: number,
    interactionId: string,
    sequence: number,
  ) => {
    if (!canEditLoop(loopId)) {
      return;
    }
    const amp = loopId === 'loop1' ? loop1Parts.ampInStack : loop2Parts.ampInStack;
    if (!amp?.instanceId) {
      return;
    }
    const handler = loopId === 'loop1' ? onLoop1ParameterPreview : onLoop2ParameterPreview;
    handler?.(amp.instanceId, paramName, value, interactionId, sequence);
  }, [canEditLoop, loop1Parts.ampInStack, loop2Parts.ampInStack, onLoop1ParameterPreview, onLoop2ParameterPreview]);

  const handleEditorBack = useCallback(() => {
    closeDrawer();
    if (focusedAmpLoop !== null && !initialControlTarget) {
      setFocusedAmp(null);
      return;
    }
    // Some hosts hide the editor instead of unmounting it. Reset before the
    // close callback so reopening that retained instance is still neutral.
    clearFootswitchSelectionRef.current();
    setFocusedAmp(null);
    setEditingPedalTarget(null);
    const soloLoop = soloLoopRef.current;
    if (soloLoop) {
      soloLoopRef.current = null;
      setSoloedLoop(null);
      void onEqSoloChangeRef.current?.(soloLoop, false);
    }
    onClose();
  }, [closeDrawer, focusedAmpLoop, initialControlTarget, onClose]);

  const handlePedalDetailBack = useCallback(() => {
    if (initialControlTarget) { handleEditorBack(); return; }
    closeDrawer();
    setEditingPedalTarget(null);
  }, [closeDrawer, handleEditorBack, initialControlTarget]);

  const focusLoop = focusedAmp?.loopId ?? editingPedalTarget?.loopId ?? selectedLoop;
  const focusChain = useMemo(() => virtualLoopFocusChain(focusLoop === 'loop1' ? virtualLoop1Stack : virtualLoop2Stack,
    focusLoop === 'loop1' ? LOOP_1_PEDAL_SLOT_COUNT : LOOP_2_PEDAL_SLOT_COUNT),
  [focusLoop, virtualLoop1Stack, virtualLoop2Stack, LOOP_1_PEDAL_SLOT_COUNT, LOOP_2_PEDAL_SLOT_COUNT]);
  const focusTarget: VirtualLoopFocusTarget | null = focusedAmp
    ? { kind: 'amp-stage', stage: focusedAmp.stage }
    : editingPedalTarget ? { kind: 'pedal', instanceId: editingPedalTarget.instanceId } : null;
  const focusIndex = focusTarget ? focusChain.findIndex((entry) => sameFocusTarget(entry.target, focusTarget)) : -1;
  const focusBusy = Boolean(focusedAmp && ampController.busy(focusLoop, focusedAmp.stage));
  const moveFocus = useCallback((direction: -1 | 1) => {
    if (focusIndex < 0 || focusBusy || !canEditLoop(focusLoop)) return;
    const next = focusChain[focusIndex + direction]?.target;
    if (!next) return;
    if (next.kind === 'amp-stage') {
      focusAmpStage(focusLoop, next.stage);
    } else {
      closeDrawer();
      setSelectedLoop(focusLoop);
      setFocusedAmp(null);
      setEditingPedalTarget({ loopId: focusLoop, instanceId: next.instanceId });
    }
  }, [focusIndex, focusBusy, canEditLoop, focusLoop, focusChain, focusAmpStage, closeDrawer]);
  const chainNavigation: FocusChainNavigation | undefined = focusIndex >= 0 && focusChain.length > 1 ? {
    previous: focusBusy ? undefined : focusChain[focusIndex - 1]?.label,
    next: focusBusy ? undefined : focusChain[focusIndex + 1]?.label,
    position: focusIndex + 1,
    total: focusChain.length,
    onNavigate: moveFocus,
  } : undefined;

  const moveLibraryCategory = useCallback((direction: 1 | -1) => {
    if (libraryCategories.length <= 1) return;
    const currentIndex = libraryCategories.indexOf(libraryCategory);
    const nextIndex = (currentIndex + direction + libraryCategories.length) % libraryCategories.length;
    navigateLibraryCategory(libraryCategories[nextIndex]);
  }, [libraryCategories, libraryCategory, navigateLibraryCategory]);

  const isPedalDetailOpen = focusedAmpLoop === null && editingPedal !== null;

  const footswitchItems = useMemo<FootswitchNavItem[]>(() => {
    if (drawerHeight > 0 && !isPedalDetailOpen) {
      return visibleLibrary.map((pedal, index) => ({
        id: `vl-drawer-${index}-${pedal.id}`,
        row: 0,
        col: index,
        label: pedal.name,
        disabled: !selectedLoopEditable,
        onSelect: () => {
          handleLibraryPlacement(pedal);
        },
        selectEntersFineMode: false,
      }));
    }

    const items: FootswitchNavItem[] = [];
    const addSlot = (loopId: LoopId, index: number, pedal: Pedal | null, addEnabled: boolean) => {
      items.push({
        id: `vl-slot-${loopId}-${index}`,
        row: 0,
        col: index,
        label: pedal ? `${loopId === 'loop1' ? 'V1' : 'V2'}-${index + 1} ${pedal.name}` : `${loopId === 'loop1' ? 'V1' : 'V2'}-${index + 1}`,
        disabled: !canEditLoop(loopId) || effectsLoopBypass.bypassed[loopId] || (!pedal && !addEnabled),
        selectEntersFineMode: Boolean(pedal),
        fineLeftLabel: pedal ? 'Configure' : 'Drawer',
        fineRightLabel: pedal ? 'Bypass' : 'Add',
        onSelect: () => {
          if (!pedal && addEnabled) {
            openPedalDrawer(loopId, index);
          }
        },
        onFineLeft: pedal?.instanceId ? () => toggleEditingPedal(loopId, pedal.instanceId as string) : undefined,
        onFineRight: pedal?.instanceId
          ? () => {
              if (loopId === 'loop1') {
                onLoop1TogglePedalEnabled(pedal.instanceId as string, pedal.enabled === false);
              } else {
                onLoop2TogglePedalEnabled(pedal.instanceId as string, pedal.enabled === false);
              }
            }
          : undefined,
      });
    };

    const visibleRows = simultaneousLoops
      ? ([
          { loopId: 'loop1' as const, pedals: loop1VisiblePedals, enabled: canEditLoop('loop1') },
          { loopId: 'loop2' as const, pedals: loop2VisiblePedals, enabled: canEditLoop('loop2') },
        ])
      : ([{
          loopId: selectedLoop,
          pedals: selectedLoopVisiblePedals,
          enabled: selectedLoopEditable,
        }]);

    visibleRows.forEach(({ loopId, pedals, enabled }, row) => {
      const slotIndices = loopId === 'loop1' ? LOOP_1_SLOT_INDICES : LOOP_2_SLOT_INDICES;
      const slotCount = loopId === 'loop1' ? LOOP_1_PEDAL_SLOT_COUNT : LOOP_2_PEDAL_SLOT_COUNT;
      if (simultaneousLoops) {
        const bus: BusId = loopId === 'loop1' ? 'A' : 'B';
        items.push({
          id: `virtual-only-input-${bus}`,
          row,
          col: -1,
          label: `${loopId === 'loop1' ? 'VL-1' : 'VL-2'} Input ${inputRouting[bus]}`,
          onSelect: () => onCycleInput?.(bus),
          selectEntersFineMode: false,
        });
      }
      slotIndices.forEach((index) => {
        const itemStart = items.length;
        addSlot(
          loopId,
          index,
          pedals[index] ?? null,
          !snapshotLocked,
        );
        items[itemStart] = { ...items[itemStart], row, col: index };
      });
      const amp = (loopId === 'loop1' ? loop1Parts : loop2Parts).ampInStack;
      const config = normaliseStageConfig(amp?.metadata);
      const hasNam = virtualAmpStagePresent('nam', config, Boolean(amp));
      const stages: AmpStageId[] = hasNam && virtualAmpStagePresent('head', config, Boolean(amp)) ? ['head', 'nam', 'ir'] : [hasNam ? 'nam' : 'head', 'ir'];
      stages.forEach((stage, stageIndex) => {
        items.push({
          id: stage === 'head' ? `vl-amp-${loopId}` : `vl-${stage}-${loopId}`,
          row,
          col: slotCount + stageIndex,
          label: `Open ${stage === 'head' ? 'Amp' : stage === 'nam' ? 'NAM Amp' : 'Cab'} Page for ${loopId === 'loop1' ? 'VL-1' : 'VL-2'}`,
          disabled: !enabled,
          onSelect: () => activateAmpStage(loopId, stage),
          selectEntersFineMode: false,
        });
      });
      if (simultaneousLoops) {
        const output: InputChannel = loopId === 'loop1' ? 1 : 2;
        if (loopId === 'loop1') {
          items.push({
            id: 'virtual-only-mixer',
            row,
            col: slotCount + 3,
            label: 'Open Mixer',
            onSelect: onOpenSignalMixer,
            selectEntersFineMode: false,
          });
        }
        items.push({
          id: `virtual-only-output-${output === 1 ? 'L' : 'R'}`,
          row,
          col: slotCount + 4,
          label: `${output === 1 ? 'Left' : 'Right'} Output Source ${outputSources[output]}`,
          onSelect: () => onCycleOutput?.(output),
          selectEntersFineMode: false,
        });
      }
    });

    return items;
  }, [
    drawerHeight,
    handleLibraryPlacement,
    isPedalDetailOpen,
    onLoop1TogglePedalEnabled,
    onLoop2TogglePedalEnabled,
    activateAmpStage,
    openPedalDrawer,
    canEditLoop,
    effectsLoopBypass.bypassed.loop1,
    effectsLoopBypass.bypassed.loop2,
    selectedLoop,
    selectedLoopEditable,
    selectedLoopSlotCount,
    selectedLoopSlotIndices,
    selectedLoopVisiblePedals,
    snapshotLocked,
    simultaneousLoops,
    inputRouting,
    outputSources,
    onCycleInput,
    onCycleOutput,
    onOpenSignalMixer,
    toggleEditingPedal,
    loop1VisiblePedals,
    loop2VisiblePedals,
    loop1Parts,
    loop2Parts,
    visibleLibrary,
    virtualLoop1Enabled,
    virtualLoop2Enabled,
  ]);
  const footswitchNav = useFootswitchNavigation({
    active: runtimeEnabled && !toneTarget && focusedAmpLoop === null && !editingPedal && drawerTarget?.kind !== 'amp-stage',
    items: footswitchItems,
    // Unlike drawers and detail pages, entering the loop canvas must not
    // imply a pedal selection. A pedal becomes focused only after a direct
    // user action (touch, keyboard, or footswitch navigation).
    defaultToFirstItem: false,
    initialSelectedId: drawerHeight > 0 && !isPedalDetailOpen
      ? (() => {
          const category = groupedLibrary.categories.find((section) => section.id === libraryCategory);
          if (category?.count === 0) return undefined;
          const index = category?.startIndex ?? 0;
          return visibleLibrary[index] ? `vl-drawer-${index}-${visibleLibrary[index].id}` : undefined;
        })()
      : undefined,
    // Touch scrolling updates the folder tab without resetting footswitch selection.
    // Explicit folder navigation still selects the first pedal in that section.
    selectionScope: drawerHeight > 0 && !isPedalDetailOpen
      ? `vl-drawer-${entrySession}-${drawerTarget?.kind ?? 'none'}-${drawerTarget?.loopId ?? 'none'}-${libraryCategoryNavigation?.request ?? 0}`
      : `vl-program-${entrySession}-${simultaneousLoops ? 'both' : selectedLoop}`,
    onNavigate: (direction) => {
      if (drawerHeight <= 0 || isPedalDetailOpen) {
        return false;
      }
      if (direction === 'up') {
        moveLibraryCategory(1);
        return true;
      }
      if (direction === 'down') {
        moveLibraryCategory(-1);
        return true;
      }
      return false;
    },
  });
  clearFootswitchSelectionRef.current = footswitchNav.clearSelection;

  const handleLibraryCardClick = useCallback((pedal: Pedal) => {
    if (performance.now() >= suppressLibraryClickUntilRef.current) handleLibraryPlacement(pedal);
  }, [handleLibraryPlacement]);
  const handleLibraryCardDrag = useCallback((pedal: Pedal, event: ReactPointerEvent<HTMLButtonElement>) => {
    beginPointerDrag({ kind: 'library', pedal }, event);
  }, [beginPointerDrag]);
  const libraryDragSourceKey = pointerDragVisual?.kind === 'library' ? pointerDragVisual.sourceKey : null;
  const renderLibraryPedal = useCallback((pedal: Pedal, index: number) => {
    const footswitchId = `vl-drawer-${index}-${pedal.id}`;
    return (
      <DraggableLibraryCard
        pedal={pedal}
        replacesNam={namAtLimit && Boolean(standaloneNamPedalPrefix(pedal))}
        disabled={!selectedLoopEditable}
        onClick={handleLibraryCardClick}
        isDragging={libraryDragSourceKey === `library:${pedal.id}`}
        onDragPointerDown={handleLibraryCardDrag}
        dragHandleProps={pointerDragHandleProps}
        footswitchId={footswitchId}
        footswitchSelected={footswitchNav.selectedId === footswitchId}
        footswitchFineMode={footswitchNav.fineMode}
        footswitchExpressionPedal={footswitchNav.expressionPedal}
      />
    );
  }, [namAtLimit, selectedLoopEditable, handleLibraryCardClick, libraryDragSourceKey, handleLibraryCardDrag, pointerDragHandleProps, footswitchNav.selectedId, footswitchNav.fineMode, footswitchNav.expressionPedal]);

  const binActive = pointerDragVisual?.kind === 'slot' || Boolean(pointerDragVisual?.removal);
  const binObject = pointerDragVisual?.ampStage ? { head: 'Amp', nam: 'NAM Amp', ir: 'Cab' }[pointerDragVisual.ampStage] : 'Pedal';
  const binLabel = pointerDragVisual?.removal
    ? `Delete ${pointerDragVisual.removal.kind.toUpperCase()} File`
    : `Remove ${binObject}`;
  const removalBin = <DspRemovalBin variant="virtual" binRef={removalBinRef} label={binLabel}
    active={binActive} highlighted={Boolean(pointerDragVisual?.isOverRemovalBin)} />;
  const renderDualSignalRow = (loopId: LoopId) => {
    const isLoop1 = loopId === 'loop1';
    const bus: BusId = isLoop1 ? 'A' : 'B';
    const output: InputChannel = isLoop1 ? 1 : 2;
    const loopEnabled = canEditLoop(loopId);
    const pedals = isLoop1 ? loop1VisiblePedals : loop2VisiblePedals;
    const parts = isLoop1 ? loop1Parts : loop2Parts;
    const slotIndices = isLoop1 ? LOOP_1_SLOT_INDICES : LOOP_2_SLOT_INDICES;
    const slotCount = isLoop1 ? LOOP_1_PEDAL_SLOT_COUNT : LOOP_2_PEDAL_SLOT_COUNT;
    const routeColor = VIRTUAL_LOOP_COLORS[isLoop1 ? 1 : 2];
    const outputSource = outputSources[output];
    const amp = parts.ampInStack ?? buildDefaultAmpInstance(loopId);
    const ampPreview = songAmpBypass ? { ...amp, enabled: false } : amp;
    const rowLabel = isLoop1 ? 'VL-1' : 'VL-2';
    const soloDimmed = soloedLoop !== null && soloedLoop !== loopId;

    return (
      <div
        key={loopId}
        data-virtual-only-signal-row={loopId}
        className="grid w-full items-center"
        style={{ height: `${DUAL_SLOT_HEIGHT_PX}px`, gridTemplateColumns: DUAL_ROW_GRID_TEMPLATE, '--bypass-signal-color': routeColor } as CSSProperties}
      >
        <div className="relative flex h-full items-center justify-center" style={{ gridColumn: 1 }}>
          <RoutingCircle
            value={String(inputRouting[bus])}
            ariaLabel={`${rowLabel} input ${inputRouting[bus]}. Select next input`}
            controlLabel="IN"
            detailLabel={rowLabel}
            detailLabelColor={routeColor}
            outlineColor={isLoop1 ? PATH_A_SIGNAL_COLOR : PATH_B_SIGNAL_COLOR}
            onClick={onCycleInput ? () => onCycleInput(bus) : undefined}
            footswitchId={`virtual-only-input-${bus}`}
            footswitchSelected={footswitchNav.selectedId === `virtual-only-input-${bus}`}
            footswitchFineMode={footswitchNav.fineMode}
            footswitchExpressionPedal={footswitchNav.expressionPedal}
          />
        </div>
        <div className="flex items-center" style={{ gridColumn: 2 }}>
          <AnimatedSignalConnector showArrow={false} thickness={9} color={routeColor} className="w-full" widthClass="w-full" />
        </div>

        {slotIndices.map((index) => {
          const bypassed = isPedalBypassed(loopId, pedals[index]);
          const joinsNext = bypassed && isPedalBypassed(loopId, pedals[index + 1]);
          return (
            <div key={`${loopId}-dual-slot-${index}`} className="contents">
              <div
                className="relative"
                style={{
                  gridColumn: 3 + (index * 2),
                  width: `${DUAL_SLOT_WIDTH_PX}px`,
                  height: `${DUAL_SLOT_HEIGHT_PX}px`,
                }}
              >
                <div className="absolute left-0 origin-top-left" style={{ top: DUAL_PEDAL_TOP_PX, transform: `scale(${DUAL_ROW_SCALE})` }}>
                  <VirtualPedalSlot runtimeEnabled={runtimeEnabled}
                    loopId={loopId}
                    loopEnabled={loopEnabled}
                    slotLabel={`V${isLoop1 ? '1' : '2'}-${index + 1}`}
                    pedal={pedals[index] ?? null}
                    index={index}
                    addEnabled={!snapshotLocked}
                    selected={editingPedalTarget?.loopId === loopId && editingPedalTarget.instanceId === pedals[index]?.instanceId}
                    activeTargeted={drawerTarget?.kind === 'pedal' && drawerTarget.loopId === loopId && drawerTarget.slotIndex === index}
                    footswitchId={`vl-slot-${loopId}-${index}`}
                    footswitchSelected={footswitchNav.selectedId === `vl-slot-${loopId}-${index}`}
                    footswitchFineMode={footswitchNav.fineMode}
                    footswitchExpressionPedal={footswitchNav.expressionPedal}
                    isDragging={pointerDragVisual?.sourceKey === `${loopId}:${index}`}
                    isDropTarget={pointerDragVisual?.targetKey === `${loopId}:${index}`}
                    soloDimmed={soloDimmed}
                    namBypass={namBypassFor(loopId, pedals[index])}
                    bypassJoinsPrevious={bypassed && isPedalBypassed(loopId, pedals[index - 1])}
                    bypassJoinsNext={joinsNext}
                    bypassStrokeWidth={9 / DUAL_ROW_SCALE}
                    registerDropSlot={registerPointerDropSlot}
                    onDragPointerDown={beginPointerDrag}
                    dragHandleProps={pointerDragHandleProps}
                    onOpenDrawer={openPedalDrawer}
                    onToggleEnabled={() => {
                      const pedal = pedals[index];
                      if (pedal?.instanceId) (loopId === 'loop1' ? onLoop1TogglePedalEnabled : onLoop2TogglePedalEnabled)(pedal.instanceId, pedal.enabled === false);
                    }}
                    onEdit={() => {
                      if (performance.now() < suppressLibraryClickUntilRef.current) return;
                      const pedal = pedals[index];
                      if (pedal?.instanceId) toggleEditingPedal(loopId, pedal.instanceId);
                    }}
                    onMoveByKeyboard={(direction) => {
                      const targetIndex = index + direction;
                      if (targetIndex >= 0 && targetIndex < pedals.length) {
                        moveLoopPedal(loopId, index, targetIndex);
                      }
                    }}
                  />
                </div>
              </div>
              <div className={`flex items-center ${joinsNext ? '' : 'px-1'}`} style={{
                gridColumn: 4 + (index * 2),
                transform: joinsNext ? `translateY(${PEDAL_BYPASS_DROP_PX * DUAL_ROW_SCALE}px)` : undefined,
              }}>
                <AnimatedSignalConnector showArrow={false} thickness={9} color={routeColor} className="w-full" widthClass="w-full" />
              </div>
            </div>
          );
        })}

        <div
          className="relative"
          style={{
            gridColumn: 3 + (slotCount * 2),
            width: `${DUAL_AMP_WIDTH_PX}px`,
            height: `${DUAL_SLOT_HEIGHT_PX}px`,
          }}
        >
          <div
            className="absolute top-0 origin-top-left"
            style={{
              left: `${DUAL_AMP_STACK_LEFT_PX}px`,
              transform: `scale(${DUAL_AMP_STACK_SCALE})`,
            }}
          >
            <VirtualAmpSlot
              namMode={namMode} onAddNam={slot => openAmpLoop(loopId, 'nam', slot)}
              dualNam={showsDualNam(normaliseStageConfig(parts.ampInStack?.metadata).nam, namMode)}
              runtimeEnabled={runtimeEnabled}
              registerAmpDropSlot={registerPointerDropSlot} busyStage={ampController.busy} dragTarget={pointerDragVisual?.targetKey}
              onDragPointerDown={beginPointerDrag}
              dragHandleProps={pointerDragHandleProps}
              loopId={loopId}
              loopEnabled={loopEnabled}
              slots={ampStackSlots(ampPreview, Boolean(parts.ampInStack))}
              bypassPort={{
                y: DUAL_SIGNAL_Y_PX / DUAL_AMP_STACK_SCALE,
                // Overlap the connector's rounded end through the grid padding and slot border.
                extension: (DUAL_AMP_STACK_LEFT_PX + 9) / DUAL_AMP_STACK_SCALE - PHYSICAL_BYPASS_LEAD,
                strokeWidth: 9 / DUAL_AMP_STACK_SCALE,
              }}
              amp={ampPreview}
              onOpenStage={(stage) => activateAmpStage(loopId, stage)}
              onToggleStageEnabled={(stage) => toggleLoopAmpStageEnabled(loopId, stage)}
              selectedFootswitchId={footswitchNav.selectedId}
              footswitchFineMode={footswitchNav.fineMode}
              footswitchExpressionPedal={footswitchNav.expressionPedal}
            />
          </div>
        </div>
        <div className="flex items-center justify-center" style={{ gridColumn: 5 + (slotCount * 2) }}>
          <RoutingCircle
            value={virtualOutputSourceLabel(outputSource)}
            ariaLabel={`${output === 1 ? 'Left' : 'Right'} output source ${outputSource}. Select next source`}
            controlLabel="OUT"
            detailLabel={output === 1 ? 'LEFT' : 'RIGHT'}
            outlineColor={virtualOutputSourceColor(outputSource)}
            pressed={outputSource === 'MIX'}
            onClick={onCycleOutput ? () => onCycleOutput(output) : undefined}
            footswitchId={`virtual-only-output-${output === 1 ? 'L' : 'R'}`}
            footswitchSelected={footswitchNav.selectedId === `virtual-only-output-${output === 1 ? 'L' : 'R'}`}
            footswitchFineMode={footswitchNav.fineMode}
            footswitchExpressionPedal={footswitchNav.expressionPedal}
          />
        </div>
      </div>
    );
  };

  const selectedAmp = (selectedLoop === 'loop1' ? loop1Parts : loop2Parts).ampInStack ?? buildDefaultAmpInstance(selectedLoop);
  const selectedAmpPreview = songAmpBypass ? { ...selectedAmp, enabled: false } : selectedAmp;
  const isDrawerOpen = focusedAmpLoop === null && !isPedalDetailOpen && drawerHeight === 1;
  const isLibraryPointerDragActive = pointerDragVisual?.kind === 'library' || pointerDragVisual?.kind === 'amp-library';
  const isDrawerVisible = isDrawerOpen && !isLibraryPointerDragActive;
  useEffect(() => {
    if (isBankEditor && ampController.notice) onBankEditBlocked?.({ message: ampController.notice });
  }, [isBankEditor, ampController.notice, onBankEditBlocked]);
  // Keep both rows above the closed library drawer's compact top bar.
  const contentBottom = ampOnly ? '1.5rem' : `${DRAWER_TOP_BAR_HEIGHT_PX}px`;
  const drawerNoun = drawerTarget?.kind === 'amp-stage' ? drawerTarget.stage === 'ir' ? 'Cab' : 'Amp' : 'Pedal';
  const drawerBottom = isDrawerOpen && !toneTarget
    ? 'var(--osk-visible-height, 0px)' : '0px';
  const drawerHeightCss = `min(${LIBRARY_DRAWER_HEIGHT_VH}vh, ${LIBRARY_DRAWER_MAX_HEIGHT}px, calc(100dvh - ${drawerBottom}))`;
  const loadedCapturePaths = new Set<string>();
  if (captureRemoval) {
    for (const parts of [loop1Parts, loop2Parts]) {
      const { nam, ir } = normaliseStageConfig(parts.ampInStack?.metadata);
      for (const path of [nam.fileA, nam.fileB, ir.cabFile, ir.micFile,
        ...parts.pedalStack.flatMap(pedal => [pedal.metadata?.nam_path, pedal.metadata?.ir_path])]) {
        if (typeof path === 'string' && path) loadedCapturePaths.add(path);
      }
    }
  }
  const removalDialog = captureRemoval && <CaptureRemovalDialog selection={captureRemoval} loadedPaths={loadedCapturePaths}
    onClose={() => setCaptureRemoval(null)} />;
  const toneDialog = (() => {
    if (!toneTarget) return null;
    const { loopId } = toneTarget;
    const parts = loopId === 'loop1' ? loop1Parts : loop2Parts;
    const loopOn = loopId === 'loop1' ? virtualLoop1Enabled : virtualLoop2Enabled;
    const visiblePedals = loopId === 'loop1' ? loop1VisiblePedals : loop2VisiblePedals;
    const makeStack = (file: AmpAssetFile) => {
      const originalSlot = toneTarget.kind === 'amp' ? parts.ampInStack : visiblePedals[toneTarget.index];
      if (!canReplaceBankSlot(loopId, originalSlot, undefined, toneTarget.kind === 'amp' ? toneTarget.stage : undefined)) {
        throw new Error('This slot is used by a Snapshot.');
      }
      if (!canEditLoop(loopId)) throw new Error('Enable the virtual loop to change its chain.');
      if (toneTarget.kind === 'amp') {
        const item: AmpStackLibraryItem = toneTarget.stage === 'ir'
          ? { kind: 'ir', file, collection: cabCollections([file])[0] }
          : { kind: 'nam', file, folder: namAmpFolders([file])[0], namSlot: toneTarget.slot };
        const destination = parts.ampInStack ?? buildDefaultAmpInstance(loopId);
        const updates = ampLibraryItemUpdates(item, namMode === 'single', normaliseStageConfig(destination.metadata).nam);
        const amp = withAmpStageUpdate(destination, item.kind, updates);
        return composeVirtualStack(parts.pedalStack, { ...amp, enabled: true }, parts.ampUtilityPedal, parts.inputGate);
      }
      const instanceId = toneTarget.pedal.instanceId ?? toneTarget.pedal.id;
      const replacingNam = toneTarget.slotOccupant === instanceId;
      const index = replacingNam
        ? visiblePedals.findIndex(pedal => pedal && (pedal.instanceId ?? pedal.id) === instanceId && virtualPedalPlacementIdentity(pedal) === virtualPedalPlacementIdentity(toneTarget.pedal))
        : toneTarget.index;
      const occupant = visiblePedals[index];
      if (index < 0 || index >= visiblePedals.length || (!replacingNam && (
        (occupant?.instanceId ?? occupant?.id ?? null) !== toneTarget.slotOccupant
        || parts.pedalStack.some(pedal => virtualPedalPlacementIdentity(pedal) === virtualPedalPlacementIdentity(toneTarget.pedal))
      ))) throw new Error('The chain has changed. Open the pedal slot again.');
      // Legacy presets can have multiple logical slots sharing one native NAM.
      // Match Guitarix's enable behavior: only the chosen slot owns playback.
      const pedals = visiblePedals.map((pedal, i) => pedal && i !== index && virtualPedalPlacementIdentity(pedal) === virtualPedalPlacementIdentity(toneTarget.pedal)
        ? { ...pedal, enabled: false } : pedal);
      const target = replacingNam ? occupant : toneTarget.pedal;
      if (!target) throw new Error('The chain has changed. Open the pedal slot again.');
      if (isInlineIr(target)) {
        pedals[index] = { ...withInlineIrFile(target, file), enabled: true };
        return composeVirtualStack(virtualPedalsFromSlots(pedals), parts.ampInStack, parts.ampUtilityPedal, parts.inputGate);
      }
      const updated = withStandaloneNamVariant(target, file);
      const metadata: Record<string, unknown> = { ...updated.metadata, tone3000_browser: true,
        nam_collection_id: file.collectionId, nam_collection_name: file.collectionName };
      delete metadata.nam_collection_count;
      pedals[index] = { ...updated, enabled: true, metadata };
      return composeVirtualStack(virtualPedalsFromSlots(pedals), parts.ampInStack, parts.ampUtilityPedal, parts.inputGate);
    };
    const commit = async (stack: Pedal[]) => {
      if (runtimeEnabled) {
        if (!onCommitToneStack) throw new Error('The Houston audio engine is unavailable.');
        await onCommitToneStack(loopId, stack);
      } else {
        (loopId === 'loop1' ? onUpdateLoop1Stack : onUpdateLoop2Stack)(stack);
      }
      setCaptureBusy(false);
      setToneTarget(null);
      if (toneTarget.kind === 'amp') {
        focusAmpStage(loopId, toneTarget.stage, toneTarget.slot);
      } else {
        closeDrawer();
        setFocusedAmp(null);
        setSelectedLoop(loopId);
        setEditingPedalTarget({ loopId, instanceId: toneTarget.pedal.instanceId ?? toneTarget.pedal.id });
      }
    };
    if (toneTarget.kind === 'pedal' && toneTarget.myCaptures && capture && drawerTarget?.kind === 'pedal') {
      const dual = dualTemplate && capture.state?.dualLoops?.includes(loopId) ? dualTemplate : undefined;
      const occupied = (loopId === 'loop1' ? loop1VisiblePedals : loop2VisiblePedals)
        .find(p => p && virtualPedalPlacementIdentity(p) === 'mod-ltvir');
      const close = () => { if (!captureBusy) { setDualPick(false); setToneTarget(null); } };
      return <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="capture-overlay" />
          <Dialog.Content className="capture-dialog capture-picker" aria-describedby={undefined} data-no-swipe="true">
            <header><Dialog.Title>My Captures</Dialog.Title>
              {dual && !occupied && <button className="capture-button" aria-pressed={dualPick} onClick={() => setDualPick(v => !v)}>
                {dualPick ? 'Dual · Choose A' : 'Dual Capture'}</button>}
              {occupied?.id === 'mod-ltvir-dual' && <button className="capture-button" onClick={() => {
                close(); closeDrawer(); setEditingPedalTarget({ loopId, instanceId: occupied.instanceId ?? occupied.id });
              }}>Edit Dual Capture</button>}
              <Dialog.Close className="capture-button capture-icon" disabled={captureBusy} aria-label="Close My Captures"><X /></Dialog.Close>
            </header>
            <CaptureGallery completedOnly state={capture.state} error={capture.error} onRefresh={capture.refresh}
              onBusyChange={setCaptureBusy}
              onSelect={captureNamTemplate && !dualPick ? file => commit(makeStack(file)) : undefined}
              onSelectModulation={modulationTemplate && occupied?.id !== 'mod-ltvir-dual' ? job => {
                if (dualPick && dual && !occupied && job.bankPath) {
                  close();
                  replaceOrInsertPedal(loopId, drawerTarget.slotIndex, withCapture(dual, 'a', job));
                  return;
                }
                if (!job.bankPath) return;
                const pedal = { ...modulationTemplate, name: job.name,
                  metadata: { ...modulationTemplate.metadata, source_id: 'mod-ltvir', runtime_gtx_prefix: 'ltvir',
                    ltvir_path: job.bankPath, ltvir_hz: job.hz } };
                setToneTarget(null);
                replaceOrInsertPedal(loopId, drawerTarget.slotIndex, pedal);
              } : undefined} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>;
    }
    return <Tone3000LoopBrowser songAmpBypass={songAmpBypass} loop={loopId} kind={toneTarget.kind === 'amp' ? toneTarget.stage : isInlineIr(toneTarget.pedal) ? 'ir' : 'nam'}
      destination={toneTarget.kind} canAudition={runtimeEnabled && loopOn && (toneTarget.kind === 'amp' ? !songAmpBypass : !effectsLoopBypass.bypassed[loopId])}
      makeStack={makeStack} onClose={() => { setToneTarget(null); libraryPlacementInProgressRef.current = false; }}
      onCommit={commit} />;
  })();
  const parts = selectedLoop === 'loop1' ? loop1Parts : loop2Parts;
  const selectedNam = normaliseStageConfig(parts.ampInStack?.metadata).nam;
  const dualNam = showsDualNam(selectedNam, namMode);
  const profileWarnings = ampAssetCatalog === undefined
    ? [...(selectedLoop === 'loop1' ? primaryCompatibility : secondaryCompatibility).warnings] : [];
  const profileWarning = profileWarnings.join(' ');
  useEffect(() => {
    if (isBankEditor && profileWarning) onBankEditBlocked?.({ message: profileWarning });
  }, [isBankEditor, onBankEditBlocked, profileWarning]);
  const profileSummary = NAM_PROFILES[namMode].summary;
  const singleLoopBoard = !ampOnly && !simultaneousLoops;
  const virtualLoadIndicator = (
    <DspUsageIndicator mode={namMode} onChangeNamMode={onChangeNamMode} loopId={selectedLoop} runtimeEnabled={runtimeEnabled} />
  );
  const profileStatus = (songAmpBypass || (!isBankEditor && profileWarnings.length > 0)) && (
    <div data-virtual-mode-hint className={`pointer-events-none text-center leading-tight text-[#ececec] ${singleLoopBoard
      ? 'shrink-0 px-4 pb-2 text-[clamp(22px,1.85vw,32px)]' : 'absolute inset-x-4 bottom-16 z-10 text-lg'}`} role="status">
      {songAmpBypass && <div>Amp stacks bypassed for this song</div>}
      {!isBankEditor && profileWarnings.map(message => <div key={message}>{message}</div>)}
    </div>
  );
  if (focusedAmp) {
    const { loopId, stage } = focusedAmp;
    const amp = (loopId === 'loop1' ? loop1Parts : loop2Parts).ampInStack;
    const config = normaliseStageConfig(amp?.metadata);
    const namSlot = namMode !== 'single' && config.nam.dualMode ? focusedAmp.namSlot ?? 'fileA'
      : !config.nam.fileA && config.nam.fileB ? 'fileB' : 'fileA';
    const namLibraryOpen = stage === 'nam' && drawerTarget?.kind === 'amp-stage' && drawerHeight === 1;
    const summary = stage === 'head' ? getGTXAmpModel(config.head.modelId)?.name
      : stage === 'nam' ? selectedNamFolder(config.nam, namSlot)?.name || config.nam[namSlot]?.split('/').pop() : cabSelectionDisplayName(config.ir);
    return <><FocusMode channel={loopId === 'loop1' ? 'left' : 'right'} metersEnabled={runtimeEnabled} chainNavigation={chainNavigation}
      title={summary || (stage === 'nam' ? 'NAM Amp' : stage === 'head' ? 'Amp' : 'Cab')}
      summary={`Virtual Loop ${loopId === 'loop1' ? '1' : '2'} · ${stage === 'ir' ? 'cab' : 'amp'} controls`}
      enabled={!songAmpBypass && config[stage].enabled} busy={ampController.busy(loopId, stage)}
      soloAction={soloNavigationItem}
      mixerAction={mixerNavigationItem}
      onToggleEnabled={songAmpBypass ? undefined : () => toggleLoopAmpStageEnabled(loopId, stage)} onBack={handleEditorBack}>
      {stage === 'nam' && namMode === 'single' && <p className="sr-only">{profileSummary}</p>}
      {songAmpBypass && <p role="status" className="text-center">Amp stacks bypassed for this song</p>}
      <AmpStageFocusControls singleNam={namMode === 'single'} loopId={loopId} namSlot={namLibraryOpen ? drawerTarget.namSlot : namSlot}
        registerNamDropTarget={node => registerPointerDropSlot(loopId, -1, node, namLibraryOpen && !ampController.busy(loopId, stage), 'nam')}
        namDropTargetActive={pointerDragVisual?.targetKey === `${loopId}:amp:nam`} onNamSlotChange={namSlot => setFocusedAmp(current => current ? { ...current, namSlot } : current)} namFiles={ampController.namFiles} irFiles={ampController.irFiles} amp={amp} stage={stage} runtimeEnabled={runtimeEnabled && !namLibraryOpen} busy={ampController.busy(loopId, stage)}
        onBack={handleEditorBack} onChoose={slot => {
          if (snapshotLocked) return;
          if (stage !== 'nam') { openAmpLoop(loopId, stage, slot); return; }
          setDrawerTarget({ kind: 'amp-stage', loopId, stage, namSlot: slot ?? 'fileA' });
          setDrawerHeight(1);
        }}
        onStageChange={updates => { if (!snapshotLocked) void ampController.change(loopId, stage, updates); }}
        onParameterChange={(key, value) => handleAmpParameterChange(loopId, key, value)}
        onParameterPreview={runtimeEnabled ? (key, value, interactionId, sequence) => handleAmpParameterPreview(loopId, key, value, interactionId, sequence) : undefined}
        onExpressionAssignmentChange={amp?.instanceId ? (...change) => {
          if (runtimeEnabled) (loopId === 'loop1' ? onLoop1ExpressionAssignmentChange : onLoop2ExpressionAssignmentChange)?.(amp.instanceId!, ...change);
          else updateLoopAmp(loopId, { ...amp, metadata: withParameterExpressionAssignment(amp.metadata, ...change) }, (loopId === 'loop1' ? loop1Parts : loop2Parts).ampUtilityPedal);
        } : undefined} />
      {namLibraryOpen ? <div className={`absolute inset-x-0 bottom-0 z-50 flex h-[70%] flex-col rounded-t-2xl border-t border-white/20 bg-zinc-950 ${isLibraryPointerDragActive ? 'invisible pointer-events-none' : ''}`} data-nam-library-drawer>
        <button type="button" className="h-11 shrink-0 self-end px-6 text-sm" onClick={closeDrawer} aria-label="Close NAM library">Close</button>
        <div className="min-h-0 flex-1">
          <AmpStackDrawer stage="nam" namSlot={drawerTarget.namSlot} config={config}
            onBrowseTones={() => browseAmpTones(loopId, 'nam', drawerTarget.namSlot)}
            namFiles={ampController.namFiles} irFiles={[]} loading={ampController.loading}
            busy={ampController.busy(loopId, 'nam')} pendingKey={ampController.pendingKey(loopId, 'nam')}
            notice={isBankEditor ? undefined : ampController.notice} runtimeEnabled={runtimeEnabled && !isLibraryPointerDragActive}
            onPlace={item => { if (performance.now() >= suppressLibraryClickUntilRef.current) void placeAmpItem(item); }}
            onEdit={closeDrawer} onRename={ampController.rename}
            onPointerDown={(item, event) => beginPointerDrag({ kind: 'amp-library', item }, event)}
            dragHandleProps={pointerDragHandleProps} />
        </div>
      </div> : null}
      {pointerDragVisual?.item ? <div ref={pointerDragGhostRef} data-virtual-drag-ghost
        className="pointer-events-none fixed left-0 top-0 z-[320]"
        style={{ width: pointerDragVisual.width, height: pointerDragVisual.height,
          transform: `translate3d(${pointerDragVisual.clientX - pointerDragVisual.width / 2}px, ${pointerDragVisual.clientY - pointerDragVisual.height / 2}px, 0)` }}>
        <AmpStackLibraryArtwork item={pointerDragVisual.item} graphicOnly />
      </div> : null}
      {!isBankEditor && ampController.notice ? <p role="alert" className="absolute bottom-2 left-16 text-amber-200">{ampController.notice}</p> : null}
    {namLibraryOpen && removalBin}</FocusMode>{toneDialog}{removalDialog}</>;
  }

  if (editingPedal && editingPedalTarget && focusedAmpLoop === null) {
    const namBypass = namBypassFor(editingPedalTarget.loopId, editingPedal);
    const focusedLoopEnabled = editingPedalTarget.loopId === 'loop1'
      ? virtualLoop1Enabled
      : virtualLoop2Enabled;
    const changeFocusedExpressionAssignment: ParameterAssignmentChange = (...change) => {
      const changeAssignment = editingPedalTarget.loopId === 'loop1'
        ? onLoop1ExpressionAssignmentChange
        : onLoop2ExpressionAssignmentChange;
      changeAssignment?.(editingPedal.instanceId ?? editingPedal.id, ...change);
    };
    const focusedContent = editingPedal.id === 'mod-ltvir-dual' ? (
      <DualCapture key={editingPedal.instanceId} pedal={editingPedal} loop={editingPedalTarget.loopId}
        preview={editingPreviewHandler} runtimeEnabled={runtimeEnabled} assign={changeFocusedExpressionAssignment}
        change={editingPedalTarget.loopId === 'loop1' ? loop1EditingHandler : loop2EditingHandler}
        locked={!!snapshotLocked} replace={async next => {
          const { loopId, instanceId } = editingPedalTarget;
          if (!canEditLoop(loopId) || !canReplaceBankSlot(loopId, editingPedal)) return;
          const slots = (loopId === 'loop1' ? loop1VisiblePedals : loop2VisiblePedals)
            .map(item => item && (item.instanceId ?? item.id) === instanceId ? next : item);
          const parts = loopId === 'loop1' ? loop1Parts : loop2Parts;
          if (runtimeEnabled && onCommitToneStack) {
            await onCommitToneStack(loopId, composeVirtualStack(virtualPedalsFromSlots(slots), parts.ampInStack, parts.ampUtilityPedal, parts.inputGate));
          } else updateLoopVisiblePedals(loopId, slots);
        }} />
    ) : isSpectrumEqPedal(editingPedal) ? (
      <div className="absolute inset-0 z-[210]" data-eq-spectrum-loop={editingPedalTarget.loopId}>
        <EqSpectrumEditor
          key={editingPedal.instanceId ?? editingPedal.id}
          chainNavigation={chainNavigation}
          runtimeEnabled={runtimeEnabled}
          pedal={editingPedal}
          loopId={editingPedalTarget.loopId}
          onBack={handlePedalDetailBack}
          backLabel={initialControlTarget ? 'Back to Preset Editor' : 'Back to Virtual Loop Editor'}
          onParameterChange={editingPedalTarget.loopId === 'loop1' ? loop1EditingHandler : loop2EditingHandler}
          onParameterPreview={editingPreviewHandler}
          onExpressionAssignmentChange={changeFocusedExpressionAssignment}
          onToggleEnabled={toggleEditingPedalEnabled}
          soloAction={soloNavigationItem}
          mixerAction={mixerNavigationItem}
        />
      </div>
    ) : isCompressorPedal(editingPedal) ? (
      <div className="absolute inset-0 z-[210]" data-compressor-loop={editingPedalTarget.loopId}>
        <CompressorPage
          loopEnabled={focusedLoopEnabled}
          key={editingPedal.instanceId ?? editingPedal.id}
          chainNavigation={chainNavigation}
          runtimeEnabled={runtimeEnabled}
          pedal={editingPedal}
          loopId={editingPedalTarget.loopId}
          onBack={handlePedalDetailBack}
          backLabel={initialControlTarget ? 'Back to Preset Editor' : 'Back to Virtual Loop Editor'}
          soloAction={soloNavigationItem}
          mixerAction={mixerNavigationItem}
          onParameterChange={editingPedalTarget.loopId === 'loop1' ? loop1EditingHandler : loop2EditingHandler}
          onParameterPreview={editingPreviewHandler}
          onExpressionAssignmentChange={changeFocusedExpressionAssignment}
          onToggleEnabled={toggleEditingPedalEnabled}
        />
      </div>
    ) : (
      <SvgPedalDetailPanel
        key={editingPedal.instanceId ?? editingPedal.id}
        runtimeEnabled={runtimeEnabled}
        pedal={editingPedal}
        namFiles={isInlineIr(editingPedal) ? inlineIrFiles : standaloneNamFiles}
        onNamError={isBankEditor ? message => onBankEditBlocked?.({ message }) : undefined}
        onBrowseTones={!snapshotLocked && (standaloneNamPedalPrefix(editingPedal) || isInlineIr(editingPedal)) ? () => {
          const { loopId, instanceId } = editingPedalTarget;
          const pedals = loopId === 'loop1' ? loop1VisiblePedals : loop2VisiblePedals;
          const index = pedals.findIndex(pedal => pedal && (pedal.instanceId ?? pedal.id) === instanceId);
          if (index >= 0) setToneTarget({ loopId, kind: 'pedal', index, pedal: editingPedal, slotOccupant: instanceId });
        } : undefined}
        onNamFileChange={snapshotLocked ? undefined : async (file) => {
          const { loopId, instanceId } = editingPedalTarget;
          if (!canEditLoop(loopId) || !canReplaceBankSlot(loopId, editingPedal)) return;
          const visiblePedals = loopId === 'loop1' ? loop1VisiblePedals : loop2VisiblePedals;
          if (isInlineIr(editingPedal)) {
            const parts = loopId === 'loop1' ? loop1Parts : loop2Parts;
            const pedals = visiblePedals.map(p => p && (p.instanceId ?? p.id) === instanceId ? withInlineIrFile(p, file) : p);
            if (runtimeEnabled && onCommitToneStack) {
              await onCommitToneStack(loopId, composeVirtualStack(virtualPedalsFromSlots(pedals), parts.ampInStack, parts.ampUtilityPedal, parts.inputGate));
            } else updateLoopVisiblePedals(loopId, pedals);
          } else if (runtimeEnabled) {
            const response = await (loopId === 'loop1' ? onLoop1NamFileChange : onLoop2NamFileChange)(instanceId, file.path);
            if (!response?.ok) throw new Error(response?.error || 'Unable to load NAM variant');
          } else {
            updateLoopVisiblePedals(loopId, visiblePedals.map(pedal => pedal && (pedal.instanceId ?? pedal.id) === instanceId
              ? withStandaloneNamVariant(pedal, file) : pedal));
          }
        }}
        loopId={editingPedalTarget.loopId}
        loopEnabled={canEditLoop(editingPedalTarget.loopId)}
        onClose={handlePedalDetailBack}
        onToggleEnabled={toggleEditingPedalEnabled}
        onParameterChange={editingPedalTarget.loopId === 'loop1' ? loop1EditingHandler : loop2EditingHandler}
        onParameterPreview={editingPreviewHandler}
        onExpressionAssignmentChange={changeFocusedExpressionAssignment}
      />
    );

    return (<>
      <FocusMode
        chainNavigation={chainNavigation}
        dismissOnBackgroundTap
        swipeBody={!isSpectrumEqPedal(editingPedal) && !isCompressorPedal(editingPedal)}
        title={isSpectrumEqPedal(editingPedal) || isCompressorPedal(editingPedal) ? undefined : pedalFocusTitle(editingPedal)}
        summary={`${editingPedalTarget.loopId === 'loop1' ? 'VL-1' : 'VL-2'} · effect controls`}
        onBack={handlePedalDetailBack}
        soloAction={soloNavigationItem}
        mixerAction={mixerNavigationItem}
        enabled={editingPedal.enabled !== false}
        onToggleEnabled={toggleEditingPedalEnabled}
        channel={editingPedalTarget.loopId === 'loop1' ? 'left' : 'right'}
        active={focusedLoopEnabled}
        metersEnabled={runtimeEnabled && !isSpectrumEqPedal(editingPedal) && !isCompressorPedal(editingPedal)}
      >
        {focusedContent}
        {namBypass && <p role="status" className="pointer-events-none absolute inset-x-0 top-2 z-10 text-center text-[#F15025]">
          {NAM_PEDAL_BYPASS_MESSAGES[namBypass]}
        </p>}
      </FocusMode>
      {toneDialog}
    </>);
  }

  const slots = ampStackSlots(selectedAmpPreview, Boolean(parts.ampInStack));
  const effectsBypassNavigationItem: EditorNavigationBarItem | undefined = singleLoopBoard ? {
    key: 'effects-bypass',
    icon: CircleSlash,
    label: effectsLoopBypass.bypassed[selectedLoop] ? 'Restore Effects Loop' : 'Bypass Effects Loop',
    active: effectsLoopBypass.bypassed[selectedLoop],
    disabled: !selectedLoopEditable || (!selectedLoopVisiblePedals.some(Boolean) && !(selectedLoop === 'loop1' ? loop1Parts : loop2Parts).inputGate),
    onClick: () => {
      closeDrawer();
      effectsLoopBypass.toggle(selectedLoop);
    },
  } : undefined;
  const renderSelectedAmpSlot = (cabGap?: number) => (
    <VirtualAmpSlot
      runtimeEnabled={runtimeEnabled}
      registerAmpDropSlot={registerPointerDropSlot} busyStage={ampController.busy} dragTarget={pointerDragVisual?.targetKey}
      onDragPointerDown={beginPointerDrag}
      dragHandleProps={pointerDragHandleProps}
      loopId={selectedLoop}
      loopEnabled={selectedLoopEditable}
      slots={slots}
      amp={selectedAmpPreview}
      namMode={namMode} onAddNam={slot => openAmpLoop(selectedLoop, 'nam', slot)}
      dualNam={dualNam}
      sideBySide={singleLoopBoard}
      cabGap={cabGap}
      onOpenStage={(stage) => activateAmpStage(selectedLoop, stage)}
      onToggleStageEnabled={(stage) => toggleLoopAmpStageEnabled(selectedLoop, stage)}
      selectedFootswitchId={footswitchNav.selectedId}
      footswitchFineMode={footswitchNav.fineMode}
      footswitchExpressionPedal={footswitchNav.expressionPedal}
    />
  );

  return (<>
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onPointerMoveCapture={handlePointerDragMove}
      onPointerUp={(event) => finishPointerDrag(event, false)}
      onPointerCancel={(event) => finishPointerDrag(event, true)}
      onLostPointerCapture={handlePointerDragLostCapture}
      data-virtual-library-drag-active={isLibraryPointerDragActive || undefined}
      data-virtual-pointer-drag-target={pointerDragVisual?.targetKey ?? undefined}
      data-virtual-loop-enabled={selectedLoopEnabled}
      className="relative h-full min-h-0 w-full overflow-hidden"
      data-virtual-loop-editor-page="true"
      style={{
        background: 'var(--app-surface)',
        color: 'var(--app-text-primary)',
      }}
    >
      {renderNavigation ? renderNavigation({
        virtualLoadIndicator,
        selectedLoop,
        selectedLoopEnabled,
        selectedLoopLabel,
        onBack: handleEditorBack,
        onSelectLoop: selectEditorLoop,
        onToggleLoopEnabled: toggleSelectedLoopEnabled,
        onOpenAmp: () => openAmpLoop(selectedLoop),
        soloNavigationItem,
        mixerNavigationItem,
        effectsBypassNavigationItem,
      }) : (
        <EditorNavigationBar
          leftItems={[
            {
              key: 'back',
              icon: ArrowLeft,
              label: 'Back',
              onClick: handleEditorBack,
              title: focusedAmpLoop === null ? 'Back to Preset' : `Back to ${selectedLoopLabel}`,
            },
            ...(soloNavigationItem ? [soloNavigationItem] : []),
          ]}
          title={ampOnly ? 'AmpSim' : `Virtual Loop ${selectedLoopNumber}`}
          titleColor={ampOnly ? undefined : selectedLoopColor}
          leftAccessoryAfterItems
          leftAccessory={virtualLoadIndicator}
          rightItems={[
            ...(mixerNavigationItem ? [mixerNavigationItem] : []),
            ...(effectsBypassNavigationItem ? [effectsBypassNavigationItem] : []),
            ...(ampOnly ? [] : [
            {
              key: `power-${selectedLoop}`,
              icon: Power,
              label: `Turn ${selectedLoopLabel} ${selectedLoopEnabled ? 'Off' : 'On'}`,
              onClick: toggleSelectedLoopEnabled,
              disabled: virtualLoopBypassLocked,
              virtualLoopEnabled: selectedLoopEnabled,
              quickActionColor: '#34d399',
              quickActionInvertWhenActive: true,
              active: selectedLoopEnabled,
              title: virtualLoopBypassLocked ? 'Looper mode keeps both virtual loops enabled' : `${selectedLoopLabel}: ${selectedLoopEnabled ? 'On' : 'Bypassed'}`,
            },
            ]),
          ]}
        />
      )}

        {!singleLoopBoard && (!isBankEditor || songAmpBypass) && profileStatus}
        {snapshotNavigation && !isDrawerOpen && <div
          className="pointer-events-none fixed inset-x-0 bottom-0 z-[55] flex justify-between gap-24">
          {([-1, 1] as const).map(direction => {
            const Icon = direction < 0 ? ArrowLeft : ArrowRight;
            const destination = direction < 0 ? snapshotNavigation.previous : snapshotNavigation.next;
            if (!destination) return null;
            const action = direction < 0 ? 'Previous Snapshot' : 'Next Snapshot';
            return <button key={direction} type="button"
              aria-label={`${action}, ${destination}`} title={destination}
              disabled={snapshotNavigation.disabled} onClick={() => snapshotNavigation.move(direction)}
              className={`pointer-events-auto flex min-h-14 min-w-0 max-w-[calc(50%-3.25rem)] items-center gap-3 rounded-t-xl border border-[#F15025] bg-neutral-950 px-4 py-2 text-2xl font-semibold text-white hover:bg-neutral-900 active:bg-neutral-800 focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50 ${direction < 0 ? '' : 'ml-auto flex-row-reverse'}`}>
              <Icon aria-hidden="true" className="size-6 shrink-0" />
              <span className="truncate">{destination}</span>
            </button>;
          })}
        </div>}
        <SwipeScrollViewport
          direction="horizontal"
          nativeTouchScroll
          viewportRef={simultaneousLoops ? dualLoopViewportRef : undefined}
          aria-disabled={simultaneousLoops ? false : !selectedLoopEditable}
          className={`absolute inset-x-0 top-20 transition-[opacity,filter] duration-200 ${
            simultaneousLoops || selectedLoopEditable ? '' : 'pointer-events-none opacity-40 grayscale'
          }`}
          style={{ bottom: contentBottom }}
        >
          <div className={singleLoopBoard ? 'h-full w-full' : `flex min-h-full min-w-full items-center px-4 ${simultaneousLoops ? 'py-3' : 'py-6'}`}>
            <div
              data-virtual-only-board-frame={simultaneousLoops ? 'true' : undefined}
              className={`relative mx-auto w-full shrink-0 ${simultaneousLoops ? 'min-w-[1520px] max-w-[1720px]' : singleLoopBoard ? 'h-full' : ''}`}
              style={{ '--bypass-signal-color': selectedLoopColor,
                ...(ampOnly && { width: AMP_SLOT_WIDTH_PX * ampOnlyScale, height: AMP_STAGE_STACK_HEIGHT_PX * ampOnlyScale }) } as CSSProperties}
            >
              {simultaneousLoops ? (
                <div
                  className="relative mx-auto flex flex-col"
                  data-virtual-only-dual-editor="true"
                  style={{
                    width: `${DUAL_BOARD_WIDTH_PX}px`,
                    gap: `${DUAL_ROW_GAP_PX}px`,
                  }}
                >
                  <svg
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 z-0 h-full w-full overflow-visible"
                    viewBox={`0 0 ${DUAL_BOARD_WIDTH_PX} ${(DUAL_SLOT_HEIGHT_PX * 2) + DUAL_ROW_GAP_PX}`}
                    preserveAspectRatio="none"
                  >
                    {(() => {
                      const laneStart = DUAL_BOARD_WIDTH_PX - DUAL_ROUTE_CONTROL_SIZE_PX - DUAL_MIXER_LANE_WIDTH_PX;
                      const mixerRight = DUAL_MIXER_LEFT_PX + DUAL_ROUTE_CONTROL_SIZE_PX;
                      const outputLeft = DUAL_BOARD_WIDTH_PX - DUAL_ROUTE_CONTROL_SIZE_PX;
                      const lowerSignalY = DUAL_SLOT_HEIGHT_PX + DUAL_ROW_GAP_PX + DUAL_SIGNAL_Y_PX;
                      const upperMixerY = DUAL_MIXER_Y_PX - DUAL_MIXER_PORT_OFFSET_PX;
                      const lowerMixerY = DUAL_MIXER_Y_PX + DUAL_MIXER_PORT_OFFSET_PX;
                      return (
                        <g fill="none" strokeWidth="9" strokeLinejoin="round" vectorEffect="non-scaling-stroke">
                          <path
                            data-signal-wire-bus="A"
                            data-signal-wire-kind="orthogonal"
                            d={`M ${laneStart} ${DUAL_SIGNAL_Y_PX} H ${laneStart + DUAL_WIRE_BEND_OFFSET_PX} V ${upperMixerY} H ${DUAL_MIXER_LEFT_PX}`}
                            stroke={VIRTUAL_LOOP_COLORS[1]}
                          />
                          <path
                            data-signal-wire-bus="B"
                            data-signal-wire-kind="orthogonal"
                            d={`M ${laneStart} ${lowerSignalY} H ${laneStart + DUAL_WIRE_BEND_OFFSET_PX} V ${lowerMixerY} H ${DUAL_MIXER_LEFT_PX}`}
                            stroke={VIRTUAL_LOOP_COLORS[2]}
                          />
                          <path
                            data-signal-wire-kind="mixer-output"
                            data-signal-wire-output="L"
                            d={`M ${mixerRight} ${upperMixerY} H ${outputLeft - DUAL_WIRE_BEND_OFFSET_PX} V ${DUAL_SIGNAL_Y_PX} H ${outputLeft}`}
                            stroke={VIRTUAL_LOOP_COLORS[1]}
                          />
                          <path
                            data-signal-wire-kind="mixer-output"
                            data-signal-wire-output="R"
                            d={`M ${mixerRight} ${lowerMixerY} H ${outputLeft - DUAL_WIRE_BEND_OFFSET_PX} V ${lowerSignalY} H ${outputLeft}`}
                            stroke={VIRTUAL_LOOP_COLORS[2]}
                          />
                        </g>
                      );
                    })()}
                  </svg>
                  {renderDualSignalRow('loop1')}
                  {renderDualSignalRow('loop2')}
                  {(['loop1', 'loop2'] as const).map((loopId, index) => {
                    const action = soloNavigationItemForLoop(loopId);
                    if (!action) return null;
                    return (
                      <div
                        key={`virtual-only-solo-${loopId}`}
                        data-virtual-only-solo={loopId}
                        className="absolute z-40"
                        style={{
                          left: `${DUAL_MIXER_LEFT_PX + (DUAL_ROUTE_CONTROL_SIZE_PX / 2)}px`,
                          top: `${(index * (DUAL_SLOT_HEIGHT_PX + DUAL_ROW_GAP_PX)) + DUAL_SIGNAL_Y_PX - 28}px`,
                          transform: 'translateX(-50%)',
                        }}
                      >
                        <EditorNavigationAction item={action} />
                      </div>
                    );
                  })}
                  <div
                    className="absolute z-30"
                    style={{
                      left: `${DUAL_MIXER_LEFT_PX}px`,
                      top: `${DUAL_MIXER_Y_PX - (DUAL_ROUTE_CONTROL_SIZE_PX / 2)}px`,
                    }}
                  >
                    <SquareSignalButton
                      ariaLabel="Open Mixer"
                      onClick={onOpenSignalMixer}
                      footswitchId="virtual-only-mixer"
                      footswitchSelected={footswitchNav.selectedId === 'virtual-only-mixer'}
                      footswitchFineMode={footswitchNav.fineMode}
                      footswitchExpressionPedal={footswitchNav.expressionPedal}
                    >
                      <SlidersHorizontal className="h-9 w-9" />
                    </SquareSignalButton>
                  </div>
                </div>
              ) : ampOnly ? (
                <div style={{ transform: `scale(${ampOnlyScale})`, transformOrigin: 'top left' }}>{renderSelectedAmpSlot()}</div>
              ) : (
                <EffectsLoopBoard slotCount={selectedLoopSlotCount} loop={selectedLoop} bus={selectedBus}
                  status={profileStatus}
                  renderAmp={renderSelectedAmpSlot}
                  lastSlotBypassed={isPedalBypassed(selectedLoop, selectedLoopVisiblePedals[selectedLoopSlotCount - 1])}
                  firstSlotBypassed={isPedalBypassed(selectedLoop, selectedLoopVisiblePedals[0])}
                  ampInputBypassed={slots[0].bypassed}
                  cabBypassed={slots[slots.length - 1].bypassed}
                  blend={<VirtualInputBlend loop={selectedLoopNumber} controls={splitControls} positions={loopPositions} />}>
                  {selectedLoopSlotIndices.map((index) => (
                    <div key={`${selectedLoop}-slot-${index}`} className="contents">
                      {index > 0 &&
                        <LoopConnector leftBypassed={isPedalBypassed(selectedLoop, selectedLoopVisiblePedals[index - 1])}
                          rightBypassed={isPedalBypassed(selectedLoop, selectedLoopVisiblePedals[index])} />}
                      <div style={{ height: SLOT_HEIGHT_PX }}>
                        <VirtualPedalSlot runtimeEnabled={runtimeEnabled}
                          loopId={selectedLoop}
                          loopEnabled={selectedLoopEditable && !effectsLoopBypass.bypassed[selectedLoop]}
                          slotLabel={`V${selectedLoop === 'loop1' ? '1' : '2'}-${index + 1}`}
                          pedal={selectedLoopVisiblePedals[index] ?? null}
                          index={index}
                          addEnabled={!snapshotLocked}
                          selected={editingPedalTarget?.loopId === selectedLoop && editingPedalTarget.instanceId === selectedLoopVisiblePedals[index]?.instanceId}
                          activeTargeted={drawerTarget?.kind === 'pedal' && drawerTarget.loopId === selectedLoop && drawerTarget.slotIndex === index}
                          footswitchId={`vl-slot-${selectedLoop}-${index}`}
                          footswitchSelected={footswitchNav.selectedId === `vl-slot-${selectedLoop}-${index}`}
                          footswitchFineMode={footswitchNav.fineMode}
                          footswitchExpressionPedal={footswitchNav.expressionPedal}
                          isDragging={pointerDragVisual?.sourceKey === `${selectedLoop}:${index}`}
                          isDropTarget={pointerDragVisual?.targetKey === `${selectedLoop}:${index}`}
                          namBypass={namBypassFor(selectedLoop, selectedLoopVisiblePedals[index])}
                          bypassJoinsPrevious={index === 0 || isPedalBypassed(selectedLoop, selectedLoopVisiblePedals[index - 1])}
                          bypassJoinsNext={index === selectedLoopSlotCount - 1 || isPedalBypassed(selectedLoop, selectedLoopVisiblePedals[index + 1])}
                          registerDropSlot={registerPointerDropSlot}
                          onDragPointerDown={beginPointerDrag}
                          dragHandleProps={pointerDragHandleProps}
                          onOpenDrawer={openPedalDrawer}
                          onToggleEnabled={() => {
                            const pedal = selectedLoopVisiblePedals[index];
                            if (pedal?.instanceId) (selectedLoop === 'loop1' ? onLoop1TogglePedalEnabled : onLoop2TogglePedalEnabled)(pedal.instanceId, pedal.enabled === false);
                          }}
                          onEdit={() => {
                            if (performance.now() < suppressLibraryClickUntilRef.current) return;
                            const pedal = selectedLoopVisiblePedals[index];
                            if (!pedal?.instanceId) {
                              return;
                            }
                            toggleEditingPedal(selectedLoop, pedal.instanceId);
                          }}
                          onMoveByKeyboard={(direction) => {
                            const targetIndex = index + direction;
                            if (targetIndex >= 0 && targetIndex < selectedLoopVisiblePedals.length) {
                              moveLoopPedal(selectedLoop, index, targetIndex);
                            }
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </EffectsLoopBoard>
              )}
            </div>
          </div>
        </SwipeScrollViewport>

      {focusedAmpLoop === null && isDrawerVisible ? (
        <button
          type="button"
          onClick={closeDrawer}
          data-osk-dismiss="true"
          className="fixed left-0 right-0 top-20 z-40"
          style={{ bottom: `calc(${drawerHeightCss} + ${drawerBottom})` }}
          aria-label="Dismiss virtual loop drawer"
        />
      ) : null}

      {focusedAmpLoop === null && !isPedalDetailOpen ? (
        <motion.div
          drag="y"
          dragControls={drawerDragControls}
          dragListener={false}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={0.1}
          onDragEnd={handleDrawerDragEnd}
          initial={false}
          animate={{ y: drawerHeight === 0 || isLibraryPointerDragActive
            ? `calc(100% - ${DRAWER_TOP_BAR_HEIGHT_PX}px)`
            : 0 }}
          transition={{ type: 'spring', damping: 30, stiffness: 300 }}
          data-virtual-loop-library-drawer="true"
          data-osk-layout="overlay"
          data-osk-persistent="true"
          data-osk-keep-controls="true"
          className="fixed bottom-0 left-0 right-0 z-50 flex flex-col overflow-hidden rounded-t-2xl border-t shadow-2xl backdrop-blur-xl"
          style={{
            height: drawerHeightCss,
            bottom: drawerBottom,
            backgroundColor: 'var(--preset-editor-drawer-background, var(--app-topbar-soft))',
            borderColor: 'var(--preset-editor-drawer-border, var(--app-topbar-border))',
          }}
        >
          <div
            data-virtual-loop-drawer-top-bar="true"
            className={`grid shrink-0 grid-cols-[minmax(0,1fr)_6rem_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] border-b border-white/10 ${selectedLoopEditable ? 'cursor-grab active:cursor-grabbing' : 'cursor-not-allowed'}`}
            style={{ height: `${DRAWER_TOP_BAR_HEIGHT_PX}px` }}
            onPointerDown={selectedLoopEditable ? (event) => drawerDragControls.start(event) : undefined}
          >
            {isDrawerOpen ? (
              <div className="col-start-1 row-start-1 mx-1 flex h-12 min-w-0 items-center self-center"
                onPointerDown={event => event.stopPropagation()}>
                <Search aria-hidden="true" className="ml-3 h-5 w-5 shrink-0 text-[var(--app-text-secondary)]" />
                <input
                  type="search"
                  aria-label={`Search ${drawerNoun}s`}
                  placeholder={`Search ${drawerNoun}s`}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  value={librarySearch}
                  onChange={event => setLibrarySearch(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === 'Escape') {
                      event.preventDefault();
                      event.stopPropagation();
                      dismissOnScreenKeyboard();
                    }
                  }}
                  className="h-full min-w-0 flex-1 rounded-xl bg-transparent px-2 text-base outline-none focus-visible:underline focus-visible:underline-offset-4 [&::-webkit-search-cancel-button]:hidden"
                  style={{ fontFamily: 'inherit' }}
                />
                {librarySearch && <button type="button" aria-label={`Clear ${drawerNoun} Search`}
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
                  onClick={() => setLibrarySearch('')}>
                  <X aria-hidden="true" className="h-5 w-5" />
                </button>}
              </div>
            ) : null}

            <button
              type="button"
              disabled={!selectedLoopEditable}
              onClick={() => { if (drawerHeight === 0) openSelectedLoopDrawer(); else closeDrawer(); }}
              onPointerDown={(event) => event.stopPropagation()}
              className="col-start-2 row-start-1 flex h-full w-full touch-none select-none items-center justify-center justify-self-center rounded-xl border text-white shadow-lg transition-transform hover:scale-105 active:scale-95 disabled:cursor-not-allowed disabled:hover:scale-100"
              style={{
                backgroundColor: selectedLoopEditable ? '#F15025' : 'rgb(82, 82, 91)',
                borderColor: 'rgba(255, 255, 255, 0.22)',
                boxShadow: selectedLoopEditable ? '0 5px 15px rgba(241, 80, 37, 0.28)' : 'none',
              }}
              aria-label={lastDrawerType !== 'pedal' ? (isDrawerOpen ? 'Close amp drawer' : 'Open amp drawer') : (isDrawerOpen ? 'Close pedal drawer' : 'Open pedal drawer')}
              aria-expanded={isDrawerOpen}
            >
              {isDrawerOpen ? <ChevronDown className="h-7 w-7" strokeWidth={3} /> : <ChevronUp className="h-7 w-7" strokeWidth={3} />}
            </button>
            {isDrawerOpen ? (
              <div className="col-start-3 row-start-1 flex min-w-0 items-baseline justify-end gap-3 self-center px-5">
                <span className="whitespace-nowrap text-[1.1rem] font-semibold text-white/80">{drawerNoun} Library</span>
                <output className="whitespace-nowrap text-base text-white/65" aria-live="polite">
                  {drawerTarget?.kind === 'amp-stage'
                    ? `${drawerNoun}s ${ampLibraryCounts.modelled} · ${drawerTarget.stage === 'ir' ? 'IR' : 'NAM'} ${ampLibraryCounts.imported}`
                    : `${visibleLibrary.length} Pedal${visibleLibrary.length === 1 ? '' : 's'}`}
                </output>
              </div>
            ) : null}
          </div>

          {isDrawerOpen ? (
            <div className="flex min-h-0 flex-1 [--library-rail-width:6rem]">
              <div role="group" aria-label="Library type" className="flex w-[var(--library-rail-width)] shrink-0 flex-col gap-2 overflow-y-auto border-r border-white/10 px-2 pb-2">
                {([
                  { type: 'pedal', label: 'Pedals', icon: StompboxIcon },
                  { type: 'head', label: 'Amps', icon: AmpLibraryIcon },
                  { type: 'ir', label: 'Cabs', icon: Speaker },
                ] as const).filter(({ type }) => !ampOnly || type !== 'pedal').map(({ type, label, icon: Icon }) => {
                  const selected = lastDrawerType === type || (type === 'head' && lastDrawerType === 'nam');
                  return <button key={type} type="button" aria-pressed={selected}
                    onClick={() => selectDrawerType(type)}
                    aria-label={label} title={label}
                    className="flex min-h-11 flex-1 flex-col items-center justify-center gap-1 rounded-xl border border-[var(--app-border)] bg-white/5 text-[var(--app-text-secondary)] aria-pressed:border-4 aria-pressed:border-[#F15025] aria-pressed:text-[var(--app-text-primary)]">
                    <Icon className="h-8 w-8" />
                    <span className="text-sm font-semibold [@media(max-height:600px)]:hidden">{label}</span>
                  </button>;
                })}
              </div>
              {drawerTarget?.kind === 'amp-stage' ? (
                <div className="min-w-0 flex-1">
                  <AmpStackDrawer key={`${drawerTarget.loopId}-${drawerTarget.stage}-${drawerTarget.namSlot ?? 'fileA'}`} stage={drawerTarget.stage} namSlot={drawerTarget.namSlot}
                    onBrowseTones={() => browseAmpTones(drawerTarget.loopId, drawerTarget.stage, drawerTarget.namSlot)}
                    search={librarySearch} onClearSearch={() => { dismissOnScreenKeyboard(); setLibrarySearch(''); }} onCountChange={setAmpLibraryCounts}
                    onSelectStage={stage => openAmpLoop(drawerTarget.loopId, stage, drawerTarget.namSlot)}
                    config={normaliseStageConfig((drawerTarget.loopId === 'loop1' ? loop1Parts : loop2Parts).ampInStack?.metadata)}
                    namFiles={ampController.namFiles} irFiles={ampController.irFiles} loading={ampController.loading}
                    busy={ampController.busy(drawerTarget.loopId, drawerTarget.stage)} pendingKey={ampController.pendingKey(drawerTarget.loopId, drawerTarget.stage)}
                    notice={isBankEditor ? undefined : ampController.notice} runtimeEnabled={runtimeEnabled && !isLibraryPointerDragActive}
                    onPlace={item => { if (performance.now() >= suppressLibraryClickUntilRef.current) void placeAmpItem(item); }}
                    onEdit={() => { setFocusedAmp({ loopId: drawerTarget.loopId, stage: drawerTarget.stage, namSlot: drawerTarget.namSlot }); closeDrawer(); }}
                    onRename={ampController.rename} onPointerDown={(item, event) => beginPointerDrag({ kind: 'amp-library', item }, event)}
                    dragHandleProps={pointerDragHandleProps} />
                </div>
              ) : (
                <div className="flex min-w-0 flex-1 flex-col">
                  <div
                    data-virtual-loop-category-selector="true"
                    className="h-14 min-w-0 w-full shrink-0 border-b border-white/10 bg-[var(--app-surface)]"
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <SwipeScrollViewport
                      direction="horizontal"
                      nativeTouchScroll
                      viewportRef={libraryCategoryViewportRef}
                      className="flex h-full w-full"
                      style={{ border: 0, borderRadius: 0, padding: 0 }}
                    >
                      {capture && (captureNamTemplate || modulationTemplate) && drawerTarget?.kind === 'pedal' && (
                        <button type="button" className="h-full min-w-24 flex-[1_0_auto] border-b-2 border-transparent px-5 text-base font-semibold whitespace-nowrap"
                          disabled={!canEditLoop(drawerTarget.loopId)}
                          onClick={() => {
                            if (captureNamTemplate) {
                              replaceOrInsertPedal(drawerTarget.loopId, drawerTarget.slotIndex, captureNamTemplate, true);
                            } else if (modulationTemplate) {
                              dismissOnScreenKeyboard();
                              setToneTarget({ kind: 'pedal', loopId: drawerTarget.loopId, index: drawerTarget.slotIndex,
                                myCaptures: true, pedal: modulationTemplate, slotOccupant: null });
                            }
                            void capture.refresh();
                          }}>
                          My Captures
                        </button>
                      )}
                      {libraryCategories.map((category) => {
                        const selected = libraryCategory === category;
                        return (
                          <LibraryCategoryButton
                            key={category}
                            data-pedal-library-category-tab={category}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => navigateLibraryCategory(category)}
                          >
                            {virtualPedalCategoryLabel(category)}
                          </LibraryCategoryButton>
                        );
                      })}
                    </SwipeScrollViewport>
                  </div>
                  <div className="relative min-h-0 flex-1">
                    {groupedLibrary.categories.length > 0 ? (
                      <WindowedPedalLibrary
                        key={`${drawerTarget?.loopId}:${drawerTarget?.kind}`}
                        pedals={visibleLibrary}
                        categories={groupedLibrary.categories}
                        initialCategoryId={libraryCategory}
                        categoryNavigation={libraryCategoryNavigation}
                        onCategoryChange={setLibraryCategory}
                        renderPedal={renderLibraryPedal}
                        draggedPedalId={pointerDragVisual?.kind === 'library' ? pointerDragVisual.pedal?.id : null}
                        selectedPedalId={visibleLibrary.find((pedal, index) => footswitchNav.selectedId === `vl-drawer-${index}-${pedal.id}`)?.id}
                        nativeTouchScroll={false}
                        fitHeight
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center rounded-2xl border border-dashed border-white/12 text-center">
                        <div>
                          <div className="text-[1.1rem] font-semibold text-white/82">
                            {pedalSearchQuery ? 'No Matching Pedals' : 'No Pedals Available'}
                          </div>
                          <div className="mt-2 text-[0.95rem] text-white/46">
                            {pedalSearchQuery ? 'Try a different pedal name.' : 'Your pedal library will appear here.'}
                          </div>
                        </div>
                      </div>
                    )}

                  </div>
                </div>
              )}
            </div>
          ) : null}
        </motion.div>
      ) : null}
      {pointerDragVisual ? (
        <div
          ref={pointerDragGhostRef}
          data-virtual-drag-ghost="true"
          className={`pointer-events-none fixed left-0 top-0 z-[320] ${pointerDragVisual.item || pointerDragVisual.ampStage ? '' : 'overflow-hidden rounded-[1.25rem] border-2 border-white/45 shadow-[0_18px_38px_rgba(0,0,0,0.48)]'}`}
          style={{
            width: `${pointerDragVisual.width}px`,
            height: `${pointerDragVisual.height}px`,
            transform: `translate3d(${pointerDragVisual.clientX - (pointerDragVisual.width / 2)}px, ${pointerDragVisual.clientY - (pointerDragVisual.height / 2)}px, 0)`,
          }}
        >
          {pointerDragVisual.item ? <AmpStackLibraryArtwork item={pointerDragVisual.item} graphicOnly /> : pointerDragVisual.ampStage && pointerDragVisual.pedal ? (
            <VirtualAmpStageDragPreview namMode={namMode} amp={pointerDragVisual.pedal} stage={pointerDragVisual.ampStage} />
          ) : (
            <VirtualPedalArtwork loopPreview
              pedal={pointerDragVisual.pedal!}
              bypassed={pointerDragVisual.pedal?.enabled === false}
              className="h-full w-full"
            />
          )}
        </div>
      ) : null}
      <FootswitchHintOverlay fineMode={footswitchNav.fineMode} expressionPedal={footswitchNav.expressionPedal} labels={footswitchNav.labels} visible={footswitchNav.labelsVisible} />
    </motion.div>
    {removalBin}
    {toneDialog}
    {removalDialog}
    <BankWarningDialog title="Remove NAM-Bypassed Effect" message={namRemoval?.message ?? ''}
      removeLabel="Remove" onRemove={namRemoval?.apply} onClose={() => setNamRemoval(null)} />
  </>);
}
