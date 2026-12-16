import { MIDI_DEVICES_CHANGED, useMidiLibrary, type LinkedMidiDevice, type MidiLibraryDevice } from '../../lib/midiLibrary';
/**
 * Overview: This file defines part of the components/views/PedalboardEditor.tsx module used by the app UI/runtime.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Library, Square, Circle, RectangleHorizontal, Plus, CirclePlus, ArrowUpDown, Trash2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { motion, type PanInfo, useDragControls } from 'motion/react';
import { Button } from './models/ui/button';
import { AddPedalDialog, CustomisePedalDialog } from './models/pedalboard/PedalboardDialogs';
import { initialiseLanguage } from '../../../../../i18n';
import { connectHoustonApi } from '../../lib/houstonApi';
import { ArtemisSetupLandingPage } from './ArtemisSetupLandingPage';
import { HardwarePedalTile } from './models/pedals/HardwarePedalTile';
import { SwipeScrollViewport } from './models/manager/managerBrowser';
import { FLAME_THEME_COLOR } from '../../lib/themeColorChoices';
import { virtualPedalCategoryLabel } from '../../lib/virtualPedalCategories';
import { initialiseDevicePalette, normaliseHexColor, paletteColor } from '../../lib/colorPalettes';
import {
  loadMyPedalboardState,
  loadMyPedalboardStateFromApi,
  saveMyPedalboardState,
  saveMyPedalboardStateToApi,
  isPedalboardConfigured,
  type MyPedalboardNumber,
} from '../../lib/myPedalboardStorage';
import {
  FootswitchHintOverlay,
  FootswitchSelectionOverlay,
  useFootswitchNavigation,
  type ExpressionPedalId,
  type FootswitchDirection,
  type FootswitchNavItem,
} from '../../lib/footswitchNavigation';
import {
  markBrowserInteractionEnd,
  markBrowserInteractionStart,
} from '../../lib/performanceTelemetry';
import {
  swapPedalboardPlacement,
  type PedalboardPlacement,
} from '../../lib/pedalboardPointerState';
import { pedalDrawerGestureIntent } from './models/pedals/pedalDrawerGesture';
import { HOME_CAROUSEL_SLIDE_STYLE } from './models/manager/homeCarouselTheme';
import {
  PHYSICAL_LOOP_CAPABILITY_PRESENTATION,
  REORDERABLE_LOOP_CAPABILITIES,
} from '../../lib/physicalLoopCapabilities';

// Type contract: describes structured data used by this module.
interface Pedal {
  id: string;
  name: string;
  type: string;
  color: string;
  active: boolean;
  midiCapable?: boolean;
  midiLibraryId?: string;
  shape?: 'rectangle' | 'square' | 'rounded' | 'circle';
  knobs?: { label: string; value: number }[];
}

// Shared constants keep reusable configuration in one place.
export const INITIAL_PEDAL_LIBRARY = [
  {
    type: 'overdrive',
    name: 'Tube Screamer',
    color: paletteColor('realPedal', 0),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Drive', value: 50 },
      { label: 'Tone', value: 60 },
      { label: 'Level', value: 70 }
    ]
  },
  {
    type: 'distortion',
    name: 'RAT',
    color: paletteColor('realPedal', 1),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Distortion', value: 65 },
      { label: 'Filter', value: 55 },
      { label: 'Volume', value: 60 }
    ]
  },
  {
    type: 'delay',
    name: 'Space Echo',
    color: paletteColor('realPedal', 2),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Time', value: 45 },
      { label: 'Feedback', value: 40 },
      { label: 'Mix', value: 50 }
    ]
  },
  {
    type: 'reverb',
    name: 'Spring Reverb',
    color: paletteColor('realPedal', 3),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Decay', value: 55 },
      { label: 'Tone', value: 50 },
      { label: 'Mix', value: 45 }
    ]
  },
  {
    type: 'chorus',
    name: 'CE-1 Chorus',
    color: paletteColor('realPedal', 4),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Rate', value: 40 },
      { label: 'Depth', value: 50 },
      { label: 'Mix', value: 60 }
    ]
  },
  {
    type: 'compressor',
    name: 'Dynacomp',
    color: paletteColor('realPedal', 5),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Sustain', value: 50 },
      { label: 'Level', value: 65 }
    ]
  },
  {
    type: 'fuzz',
    name: 'Big Muff',
    color: paletteColor('realPedal', 6),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Sustain', value: 70 },
      { label: 'Tone', value: 50 },
      { label: 'Volume', value: 60 }
    ]
  },
  {
    type: 'wah',
    name: 'Cry Baby',
    color: paletteColor('realPedal', 7),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Wah', value: 50 }
    ]
  },
  {
    type: 'delay',
    name: 'Carbon Copy',
    color: paletteColor('realPedal', 8),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Delay', value: 40 },
      { label: 'Regen', value: 35 },
      { label: 'Mix', value: 45 }
    ]
  },
  {
    type: 'overdrive',
    name: 'Klon Centaur',
    color: paletteColor('realPedal', 9),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Gain', value: 45 },
      { label: 'Treble', value: 50 },
      { label: 'Output', value: 65 }
    ]
  },
  {
    type: 'phaser',
    name: 'Phase 90',
    color: paletteColor('realPedal', 10),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Speed', value: 40 }
    ]
  },
  {
    type: 'flanger',
    name: 'Electric Mistress',
    color: paletteColor('realPedal', 11),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Rate', value: 45 },
      { label: 'Depth', value: 50 },
      { label: 'Feedback', value: 40 }
    ]
  },
  {
    type: 'tremolo',
    name: 'Tremolo',
    color: paletteColor('realPedal', 12),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Speed', value: 50 },
      { label: 'Depth', value: 55 }
    ]
  },
  {
    type: 'boost',
    name: 'EP Booster',
    color: paletteColor('realPedal', 13),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Boost', value: 60 }
    ]
  },
  {
    type: 'eq',
    name: 'Graphic EQ',
    color: paletteColor('realPedal', 14),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Low', value: 50 },
      { label: 'Mid', value: 50 },
      { label: 'High', value: 50 }
    ]
  },
  {
    type: 'octave',
    name: 'POG',
    color: paletteColor('realPedal', 15),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Sub', value: 30 },
      { label: 'Dry', value: 60 },
      { label: 'Oct', value: 40 }
    ]
  },
  {
    type: 'reverb',
    name: 'Hall Reverb',
    color: paletteColor('realPedal', 0),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Size', value: 60 },
      { label: 'Dwell', value: 50 },
      { label: 'Mix', value: 40 }
    ]
  },
  {
    type: 'distortion',
    name: 'ProCo Rat',
    color: paletteColor('realPedal', 1),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Gain', value: 70 },
      { label: 'Filter', value: 50 },
      { label: 'Volume', value: 55 }
    ]
  },
  {
    type: 'fuzz',
    name: 'Fuzz Face',
    color: paletteColor('realPedal', 2),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Fuzz', value: 75 },
      { label: 'Volume', value: 55 }
    ]
  },
  {
    type: 'chorus',
    name: 'Julia Chorus',
    color: paletteColor('realPedal', 3),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Rate', value: 45 },
      { label: 'Depth', value: 55 },
      { label: 'Mix', value: 50 }
    ]
  },
  {
    type: 'delay',
    name: 'Timeline',
    color: paletteColor('realPedal', 4),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Time', value: 50 },
      { label: 'Repeats', value: 45 },
      { label: 'Mix', value: 40 }
    ]
  },
  {
    type: 'overdrive',
    name: 'Blues Driver',
    color: paletteColor('realPedal', 5),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Drive', value: 55 },
      { label: 'Tone', value: 50 },
      { label: 'Level', value: 60 }
    ]
  },
  {
    type: 'compressor',
    name: 'Cali76',
    color: paletteColor('realPedal', 6),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Ratio', value: 50 },
      { label: 'Attack', value: 45 },
      { label: 'Release', value: 50 }
    ]
  },
  {
    type: 'boost',
    name: 'Spark Boost',
    color: paletteColor('realPedal', 7),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Gain', value: 55 },
      { label: 'Tone', value: 50 }
    ]
  },
  {
    type: 'wah',
    name: 'Vox Wah',
    color: paletteColor('realPedal', 8),
    shape: 'rounded' as const,
    knobs: [
      { label: 'Wah', value: 45 }
    ]
  },
];

// Shared constants keep reusable configuration in one place.
const SHAPE_OPTIONS = [
  { name: 'Rounded', value: 'rounded' as const, icon: RectangleHorizontal },
  { name: 'Square', value: 'square' as const, icon: Square },
  { name: 'Rectangle', value: 'rectangle' as const, icon: RectangleHorizontal },
  { name: 'Circle', value: 'circle' as const, icon: Circle },
];

// Shared constants keep reusable configuration in one place.
const CATEGORY_OPTIONS = [
  'drive',
  'dist',
  'delay',
  'reverb',
  'chorus',
  'comp',
  'fuzz',
  'wah',
  'phaser',
  'flanger',
  'tremolo',
  'boost',
  'eq',
  'octave',
];

// Fit the handle, toolbar and square blocks without leaving unused space below.
const PEDAL_LIBRARY_DRAWER_HEIGHT = 'min(328px, calc(100dvh - 120px))';
const PEDAL_LIBRARY_DRAWER_HANDLE_HEIGHT_PX = 52;
// Board slots follow the square pedal artwork. Main-board slots can
// contract with their grid column, while wider layouts retain the 168px cap.
// The footswitch highlight stays anchored to the same shell as the pedal.
const PEDALBOARD_SLOT_TILE_CLASS = 'aspect-square h-full max-h-[168px] w-auto max-w-full shrink-0';

type DrawerTarget = PedalboardPlacement;

type PedalboardDragSource = {
  kind: 'library' | 'slot' | 'fixed';
  index: number;
  pedal: Pedal;
};

type CachedPedalboardTarget = DrawerTarget & {
  rect: DOMRect;
};

type PedalboardPointerSession = {
  interactionId: string;
  pointerId: number;
  captureElement: HTMLButtonElement;
  source: PedalboardDragSource;
  targets: CachedPedalboardTarget[];
  latestX: number;
  latestY: number;
  startX: number;
  startY: number;
  ghostOffsetX: number;
  ghostOffsetY: number;
  started: boolean;
  target: DrawerTarget | null;
  frame: number | null;
};

type PedalboardDragVisual = {
  source: PedalboardDragSource;
  target: DrawerTarget | null;
};

const PEDALBOARD_TARGET_HYSTERESIS_PX = 12;
let pedalboardPointerInteractionSequence = 0;

function nextPedalboardPointerInteractionId(): string {
  pedalboardPointerInteractionSequence += 1;
  return `pedalboard-dnd-${Date.now()}-${pedalboardPointerInteractionSequence}`;
}

function sameDrawerTarget(left: DrawerTarget | null, right: DrawerTarget | null): boolean {
  return left?.kind === right?.kind && left?.index === right?.index;
}

function targetAtPoint(
  targets: CachedPedalboardTarget[],
  current: DrawerTarget | null,
  x: number,
  y: number,
): DrawerTarget | null {
  if (current) {
    const retained = targets.find((target) => sameDrawerTarget(target, current));
    if (
      retained
      && x >= retained.rect.left - PEDALBOARD_TARGET_HYSTERESIS_PX
      && x <= retained.rect.right + PEDALBOARD_TARGET_HYSTERESIS_PX
      && y >= retained.rect.top - PEDALBOARD_TARGET_HYSTERESIS_PX
      && y <= retained.rect.bottom + PEDALBOARD_TARGET_HYSTERESIS_PX
    ) {
      return current;
    }
  }

  const hit = targets.find((target) => (
    x >= target.rect.left
    && x <= target.rect.right
    && y >= target.rect.top
    && y <= target.rect.bottom
  ));
  return hit ? { kind: hit.kind, index: hit.index } : null;
}

function readPedalboardTargets(root: HTMLElement): CachedPedalboardTarget[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>('[data-pedalboard-drop-kind][data-pedalboard-drop-index]'),
  ).flatMap((element): CachedPedalboardTarget[] => {
    const kind = element.dataset.pedalboardDropKind;
    const index = Number(element.dataset.pedalboardDropIndex);
    if ((kind !== 'slot' && kind !== 'fixed') || !Number.isInteger(index)) {
      return [];
    }
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return [];
    }
    return [{ kind, index, rect }];
  });
}

/**
 * Normalise Pedal.
 */
function normalisePedal(source: Partial<Pedal> | null | undefined, fallbackId: string): Pedal {
  const shape = source?.shape;
  const normalisedShape =
    shape === 'rectangle' || shape === 'square' || shape === 'rounded' || shape === 'circle'
      ? shape
      : 'rounded';

  const knobs = Array.isArray(source?.knobs)
    ? source.knobs
      .filter((entry): entry is { label: string; value: number } => (
        Boolean(entry) &&
        typeof entry.label === 'string' &&
        Number.isFinite(Number(entry.value))
      ))
      .map((entry) => ({
        label: entry.label,
        value: Number(entry.value),
      }))
    : [];

  return {
    id: typeof source?.id === 'string' && source.id.trim() ? source.id : fallbackId,
    name: typeof source?.name === 'string' && source.name.trim() ? source.name : 'Unnamed Pedal',
    type: typeof source?.type === 'string' && source.type.trim() ? source.type : 'effect',
    color: normaliseHexColor(source?.color, '#2563EB'),
    active: source?.active === true,
    midiCapable: source?.midiCapable === true,
    midiLibraryId: source?.midiLibraryId,
    shape: normalisedShape,
    knobs,
  };
}

/**
 * Build DefaultLibrary.
 */
export function buildDefaultLibrary(): Pedal[] {
  return INITIAL_PEDAL_LIBRARY.map((pedal, index) =>
    normalisePedal(pedal as Partial<Pedal>, `library-${index + 1}`),
  );
}

/**
 * Normalise Slots.
 */
function normaliseSlots(source: unknown, slotCount: number, idPrefix: string): (Pedal | null)[] {
  if (!Array.isArray(source)) {
    return Array.from({ length: slotCount }, () => null as Pedal | null);
  }

  const slots = Array.from({ length: slotCount }, () => null as Pedal | null);
  for (let index = 0; index < slotCount; index += 1) {
    const entry = source[index];
    if (entry && typeof entry === 'object') {
      slots[index] = normalisePedal(entry as Partial<Pedal>, `${idPrefix}-${index + 1}`);
    }
  }
  return slots;
}

/**
 * Handle PedalComponent behavior for this module.
 */
function PedalComponent({
  pedal,
  onRemove,
  onCustomise,
  dragSource,
  isDragging,
  onPointerDragStart,
  onKeyboardMove,
}: {
  pedal: Pedal;
  onRemove: () => void;
  onCustomise?: () => void;
  dragSource: PedalboardDragSource;
  isDragging: boolean;
  onPointerDragStart: (
    event: React.PointerEvent<HTMLButtonElement>,
    source: PedalboardDragSource,
  ) => void;
  onKeyboardMove?: (direction: -1 | 1) => void;
}) {
  // Render the UI tree for the current state and props.
  return (
    <div
      className={`
        relative h-full group select-none
        ${isDragging ? 'opacity-30 scale-95' : 'opacity-100 scale-100'}
        transition-all duration-200
      `}
    >
      <div className="relative h-full">
        <HardwarePedalTile
          name={pedal.name}
          category={pedal.type} colorClass={pedal.color}
          ledOn={Boolean(pedal.active)}
          className="physical-pedal--board !h-full !w-full"
        />
        <button
          type="button"
          className="absolute inset-x-0 top-0 bottom-12 z-30 touch-none cursor-grab rounded-t-xl active:cursor-grabbing"
          onPointerDown={(event) => onPointerDragStart(event, dragSource)}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (!onKeyboardMove) {
              return;
            }
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault();
              event.stopPropagation();
              onKeyboardMove(event.key === 'ArrowLeft' ? -1 : 1);
            }
          }}
          aria-label={
            onKeyboardMove
              ? `Drag ${pedal.name}; use left and right arrow keys to move`
              : `Drag ${pedal.name}`
          }
        />
        <div
          className="absolute inset-x-0 bottom-0 z-20 flex h-12 overflow-hidden rounded-b-xl border-t bg-black/24 backdrop-blur-sm"
          style={{ borderColor: 'var(--app-border)' }}
        >
          <button
            type="button"
            disabled={!onCustomise}
            onMouseDown={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onCustomise?.();
            }}
            className="flex h-full w-1/2 items-center justify-center text-white/88 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:text-white/24"
            aria-label={`Edit ${pedal.name}`}
          >
            <Pencil className="h-7 w-7" />
          </button>
          <button
            type="button"
            onMouseDown={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onRemove();
            }}
            className="flex h-full w-1/2 items-center justify-center border-l text-red-100/90 transition-colors hover:bg-red-500/18"
            style={{ borderColor: 'var(--app-border)' }}
            aria-label={`Delete ${pedal.name}`}
          >
            <Trash2 className="h-7 w-7" />
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Handle EmptySlot behavior for this module.
 */
function EmptySlot({
  slotNumber,
  dropKind,
  dropIndex,
  isDragTarget,
  onActivate,
  footswitchId,
  footswitchSelected = false,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
}: {
  slotNumber: number;
  dropKind: DrawerTarget['kind'];
  dropIndex: number;
  isDragTarget: boolean;
  onActivate?: () => void;
  footswitchId?: string;
  footswitchSelected?: boolean;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
}) {
  // Render the UI tree for the current state and props.
  return (
    <div
      data-pedalboard-drop-kind={dropKind}
      data-pedalboard-drop-index={dropIndex}
      data-footswitch-nav-id={footswitchId}
      data-footswitch-selected={footswitchSelected || undefined}
      data-footswitch-fine={footswitchSelected && footswitchFineMode ? true : undefined}
      className={`${PEDALBOARD_SLOT_TILE_CLASS} relative`}
    >
      {isDragTarget ? (
        <div
          className="pointer-events-none absolute -top-2 left-1/2 z-30 h-1.5 w-16 -translate-x-1/2 rounded-full shadow-lg"
          style={{ backgroundColor: FLAME_THEME_COLOR }}
          aria-hidden="true"
        />
      ) : null}
      {/* Empty Slot Container */}
      <div
        className={`relative flex h-full w-full flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed backdrop-blur-sm transition-all duration-300 ${isDragTarget ? 'scale-[1.015] ring-4 ring-white/80 shadow-[0_0_28px_rgba(255,255,255,0.3)]' : ''}`}
        style={{
          borderColor: isDragTarget ? FLAME_THEME_COLOR : 'rgba(255, 255, 255, 0.2)',
          backgroundColor: isDragTarget ? 'rgba(241, 80, 37, 0.16)' : 'rgba(0, 0, 0, 0.12)',
        }}
      >
        <button
          type="button"
          data-pedalboard-empty-slot-primary="true"
          onClick={onActivate}
          className="absolute inset-0 z-0 rounded-xl transition-colors hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70"
          title={`Add a Pedal to Loop L${slotNumber}`}
          aria-label={`Add a Pedal to Loop L${slotNumber}`}
        />
        <div className="pointer-events-none relative z-10 flex flex-col items-center justify-center gap-2.5 px-4 text-center">
          <CirclePlus
            className="h-12 w-12"
            style={{ color: FLAME_THEME_COLOR, transformOrigin: 'center' }}
            aria-hidden="true"
          />
          <div
            className="text-xl font-semibold leading-tight transition-colors"
            style={{ color: isDragTarget ? FLAME_THEME_COLOR : 'rgba(255, 255, 255, 0.78)' }}
          >
            L{slotNumber}
          </div>
          {isDragTarget && (
            <motion.div
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-m"
              style={{ color: FLAME_THEME_COLOR }}
            >
              Drop Here
            </motion.div>
          )}
        </div>
      </div>
      <FootswitchSelectionOverlay
        selected={footswitchSelected}
        fineMode={footswitchFineMode}
        expressionPedal={footswitchExpressionPedal}
        radius="0.95rem"
      />
    </div>
  );
}

/**
 * Handle FilledSlot behavior for this module.
 */
function FilledSlot({
  pedal,
  slotNumber,
  onRemove,
  onCustomise,
  dropKind,
  dropIndex,
  isDragTarget,
  dragSource,
  isDragging,
  onPointerDragStart,
  onKeyboardMove,
  onActivate,
  footswitchId,
  footswitchSelected = false,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
}: {
  pedal: Pedal;
  slotNumber: number;
  onRemove: () => void;
  onCustomise?: () => void;
  dropKind: DrawerTarget['kind'];
  dropIndex: number;
  isDragTarget: boolean;
  dragSource: PedalboardDragSource;
  isDragging: boolean;
  onPointerDragStart: (
    event: React.PointerEvent<HTMLButtonElement>,
    source: PedalboardDragSource,
  ) => void;
  onKeyboardMove?: (direction: -1 | 1) => void;
  onActivate?: () => void;
  footswitchId?: string;
  footswitchSelected?: boolean;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
}) {
  // Render the UI tree for the current state and props.
  return (
    <div
      data-pedalboard-drag-preview="true"
      data-pedalboard-drop-kind={dropKind}
      data-pedalboard-drop-index={dropIndex}
      data-footswitch-nav-id={footswitchId}
      data-footswitch-selected={footswitchSelected || undefined}
      data-footswitch-fine={footswitchSelected && footswitchFineMode ? true : undefined}
      className={`${PEDALBOARD_SLOT_TILE_CLASS} relative`}
      onClick={onActivate}
    >
      {/* Hover overlay for dropping */}
      {isDragTarget && (
        <>
          <div
            className="absolute inset-0 rounded-xl border-2 z-10 pointer-events-none"
            style={{
              borderColor: FLAME_THEME_COLOR,
              backgroundColor: 'rgba(241, 80, 37, 0.16)',
            }}
          />
          <div
            className="pointer-events-none absolute -top-2 left-1/2 z-30 h-1.5 w-16 -translate-x-1/2 rounded-full shadow-lg"
            style={{ backgroundColor: FLAME_THEME_COLOR }}
            aria-hidden="true"
          />
        </>
      )}

      <PedalComponent
        pedal={pedal}
        onRemove={onRemove}
        onCustomise={onCustomise}
        dragSource={dragSource}
        isDragging={isDragging}
        onPointerDragStart={onPointerDragStart}
        onKeyboardMove={onKeyboardMove}
      />
      <FootswitchSelectionOverlay
        selected={footswitchSelected}
        fineMode={footswitchFineMode}
        expressionPedal={footswitchExpressionPedal}
        radius="0.95rem"
      />
    </div>
  );
}

/**
 * Handle LibraryPedal behavior for this module.
 */
function LibraryPedal({
  pedal,
  dragSource,
  isDragging,
  footswitchId,
  footswitchSelected = false,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
  onPointerDragStart,
  onRemove,
  onCustomise,
}: {
  pedal: Pedal;
  dragSource: PedalboardDragSource;
  isDragging: boolean;
  footswitchId?: string;
  footswitchSelected?: boolean;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
  onPointerDragStart: (
    event: React.PointerEvent<HTMLButtonElement>,
    source: PedalboardDragSource,
  ) => void;
  onRemove: () => void;
  onCustomise: () => void;
}) {
  // Render the UI tree for the current state and props.
  return (
    <div
      data-pedalboard-drag-preview="true"
      data-footswitch-nav-id={footswitchId}
      data-footswitch-selected={footswitchSelected || undefined}
      data-footswitch-fine={footswitchSelected && footswitchFineMode ? true : undefined}
      onClick={(e) => e.stopPropagation()}
      className={`relative cursor-grab select-none transition-all ${isDragging ? 'scale-95 opacity-30' : 'opacity-100 hover:scale-[1.02]'}`}
    >
      <div className="relative">
        <HardwarePedalTile
          name={pedal.name}
          category={pedal.type} colorClass={pedal.color}
          ledOn={Boolean(pedal.active)}
          className="transition-all hover:brightness-105"
        />
        <button
          type="button"
          className="absolute inset-0 z-30 touch-none cursor-grab rounded-xl active:cursor-grabbing"
          onPointerDown={(event) => onPointerDragStart(event, dragSource)}
          onClick={(event) => event.stopPropagation()}
          aria-label={`Drag ${pedal.name} into a loop slot`}
          title={`Drag ${pedal.name} into L1-L7`}
        />
        <button
          type="button"
          data-pedal-library-delete="true"
          className="absolute -right-2 -top-2 z-[110] flex h-11 w-11 touch-manipulation items-center justify-center rounded-xl border border-red-100/30 bg-black/55 text-red-100 shadow-lg backdrop-blur-sm transition-colors hover:bg-red-500/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-100"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
          aria-label={`Remove ${pedal.name} from Library`}
          title={`Remove ${pedal.name} from Library`}
        >
          <Trash2 className="h-6 w-6" aria-hidden="true" />
        </button>
        <button
          type="button"
          data-pedal-library-edit="true"
          className="absolute -bottom-2 -left-2 z-[110] flex h-11 w-11 touch-manipulation items-center justify-center rounded-xl border border-white/30 bg-black/55 text-white shadow-lg backdrop-blur-sm transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onCustomise();
          }}
          aria-label={`Edit ${pedal.name} in library`}
        >
          <Pencil className="h-6 w-6" aria-hidden="true" />
        </button>
        <FootswitchSelectionOverlay
          selected={footswitchSelected}
          fineMode={footswitchFineMode}
          expressionPedal={footswitchExpressionPedal}
          radius="0.95rem"
        />
      </div>
    </div>
  );
}

function MidiChannelAssignment({ device, assignment, disabled, onCommit }: {
  device: MidiLibraryDevice;
  assignment?: LinkedMidiDevice;
  disabled: boolean;
  onCommit: (device: MidiLibraryDevice, value: string, assignment?: LinkedMidiDevice) => boolean;
}) {
  const [value, setValue] = useState(assignment ? String(assignment.channel) : '');
  useEffect(() => setValue(assignment ? String(assignment.channel) : ''), [assignment?.channel]);

  return (
    <>
      <div data-midi-assignment-name={device.name} className="flex min-h-0 min-w-0 items-center justify-center border-r border-white/10 bg-white/[0.03] px-2 text-center text-[clamp(16px,1.8vw,28px)] font-semibold leading-tight text-white/85" title={`${device.manufacturer} ${device.name}`}>
        <span className="line-clamp-2 break-words">{device.name}</span>
      </div>
      <input
        type="text" inputMode="numeric" pattern="[0-9]*" data-osk-mode="numpad" maxLength={2}
        aria-label={`MIDI channel for ${device.name}`} placeholder="Not Assigned" disabled={disabled}
        value={value}
        onChange={(event) => setValue(event.target.value.replace(/\D/g, '').slice(0, 2))}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        onBlur={() => {
          const next = value === '' ? '' : String(Math.max(1, Math.min(16, Number(value))));
          if (onCommit(device, next, assignment)) setValue(next);
          else setValue(assignment ? String(assignment.channel) : '');
        }}
        className="h-full min-h-0 min-w-0 w-full border-r border-white/10 bg-black/20 px-1 text-center text-[clamp(16px,1.8vw,28px)] font-semibold tabular-nums text-white placeholder:text-[clamp(12px,1.15vw,18px)] placeholder:text-white/45 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#F15025] disabled:opacity-50"
      />
    </>
  );
}

function ArtemisMidiChannel({ channel, disabled, onChange }: { channel: number; disabled: boolean; onChange?: (channel: number) => void }) {
  const [value, setValue] = useState(String(channel));
  useEffect(() => setValue(String(channel)), [channel]);
  return <>
    <div className="flex min-h-0 min-w-0 items-center justify-center border-r border-white/25 px-2 text-center text-[clamp(16px,1.8vw,28px)] font-semibold text-white" style={{ backgroundColor: FLAME_THEME_COLOR }}>Artemis</div>
    <input aria-label="Artemis MIDI receive channel" type="text" inputMode="numeric" pattern="[0-9]*" data-osk-mode="numpad" maxLength={2} disabled={disabled} value={value}
      onChange={(event) => setValue(event.target.value.replace(/\D/g, '').slice(0, 2))}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
      onBlur={() => { const next = value === '' ? channel : Math.max(1, Math.min(16, Number(value))); setValue(String(next)); onChange?.(next); }}
      className="h-full min-h-0 min-w-0 w-full border-r border-white/25 px-1 text-center text-[clamp(16px,1.8vw,28px)] font-semibold tabular-nums text-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-white disabled:opacity-50"
      style={{ backgroundColor: FLAME_THEME_COLOR }} />
  </>;
}

/**
 * Handle PedalboardEditor behavior for this module.
 */
export function PedalboardEditor({ boardNumber = 1, onLandingVisibilityChange, midiInChannel = 1, midiInReady = true, onMidiInChannelChange, onOpenMidiLibrarian }: {
  boardNumber?: MyPedalboardNumber;
  onLandingVisibilityChange?: (visible: boolean) => void;
  midiInChannel?: number;
  midiInReady?: boolean;
  onMidiInChannelChange?: (channel: number) => void;
  onOpenMidiLibrarian?: () => void;
}) {
  const storedState = loadMyPedalboardState(boardNumber);

  const [slots, setSlots] = useState<(Pedal | null)[]>(
    () => normaliseSlots(storedState?.slots, 5, 'slot') ?? [null, null, null, null, null],
  );
  const [fixedSlots, setFixedSlots] = useState<(Pedal | null)[]>(
    () => normaliseSlots(storedState?.fixedSlots, 2, 'fixed') ?? [null, null],
  );
  const [midiDevices, setMidiDevices] = useState<LinkedMidiDevice[]>(storedState?.midiDevices ?? []);
  const { devices: midiLibrary, loading: midiLibraryLoading, error: midiLibraryError } = useMidiLibrary();
  const hasFavouriteMidiDevices = midiLibrary.some((device) => device.favourite);
  const displayedMidiDevices = useMemo(() => {
    const assigned = midiDevices.filter((entry) => entry.port === 'din').map((assignment) => ({
      assignment,
      device: {
        ...(midiLibrary.find((device) => device.id === assignment.libraryId) ?? {
          id: assignment.libraryId ?? `linked:${assignment.id}`, manufacturer: '', favourite: false,
        }),
        name: assignment.name,
      },
    }));
    const unassigned = midiLibrary.filter((device) => device.favourite && !assigned.some((entry) => entry.assignment.libraryId === device.id))
      .map((device) => ({ device, assignment: undefined }));
    return [...assigned, ...unassigned].sort((a, b) => (a.assignment?.channel ?? Infinity) - (b.assignment?.channel ?? Infinity)
      || a.device.name.localeCompare(b.device.name) || a.device.id.localeCompare(b.device.id));
  }, [midiLibrary, midiDevices]);
  const showLibrarianButton = !midiLibraryLoading && !midiLibraryError && !hasFavouriteMidiDevices;
  const midiPageCount = Math.max(1, Math.ceil((displayedMidiDevices.length + (showLibrarianButton ? 1 : 0)) / 2));
  const [midiPage, setMidiPage] = useState(0);
  const midiPagesRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    setMidiPage((page) => Math.min(page, midiPageCount - 1));
  }, [midiPageCount]);
  const [midiAssignmentError, setMidiAssignmentError] = useState('');
  const isMidiLinked = (pedal: Pedal | null) => Boolean(pedal && midiDevices.some((device) => device.pedalId === pedal.id));
  const slotsRef = useRef(slots);
  const fixedSlotsRef = useRef(fixedSlots);
  slotsRef.current = slots;
  fixedSlotsRef.current = fixedSlots;
  const [pedalLibrary, setPedalLibrary] = useState<Pedal[]>(
    () => {
      if (storedState && Array.isArray(storedState.library)) {
        return storedState.library.map((pedal, index) =>
          normalisePedal(pedal as Partial<Pedal>, `library-${index + 1}`),
        );
      }
      return [];
    },
  );
  // Local state drives reactive UI updates when values change.
  const [customisedialogOpen, setCustomisedialogOpen] = useState(false);
  const [selectedPedalIndex, setSelectedPedalIndex] = useState<number | null>(null);
  // Local state drives reactive UI updates when values change.
  const [addPedalDialogOpen, setAddPedalDialogOpen] = useState(false);
  const [boardConfigured, setBoardConfigured] = useState(() => isPedalboardConfigured(storedState));
  useEffect(() => {
    onLandingVisibilityChange?.(!boardConfigured);
  }, [boardConfigured, onLandingVisibilityChange]);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [drawerHeight, setDrawerHeight] = useState(0);
  // Local state drives reactive UI updates when values change.
  const [isSortedAlphabetically, setIsSortedAlphabetically] = useState(false);
  const [pedalSortDirection, setPedalSortDirection] = useState<'asc' | 'desc'>('asc');
  const [customCategories, setCustomCategories] = useState<string[]>([]);
  const [hasLoadedInitialState, setHasLoadedInitialState] = useState(false);
  const editorRootRef = useRef<HTMLDivElement | null>(null);
  const dragGhostRef = useRef<HTMLDivElement | null>(null);
  const pointerDragSessionRef = useRef<PedalboardPointerSession | null>(null);
  const drawerDragControls = useDragControls();
  const [pointerDragVisual, setPointerDragVisual] = useState<PedalboardDragVisual | null>(null);

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    if (!hasLoadedInitialState) {
      return;
    }
    saveMyPedalboardState({
      library: pedalLibrary,
      slots,
      fixedSlots,
      midiDevices,
      setupComplete: boardConfigured,
    }, { progressIntent: 'background' }, boardNumber);
  }, [boardConfigured, boardNumber, fixedSlots, hasLoadedInitialState, pedalLibrary, slots, midiDevices]);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const loaded = await loadMyPedalboardStateFromApi(boardNumber);
      if (!loaded || cancelled) {
        if (!cancelled) {
          setHasLoadedInitialState(true);
        }
        return;
      }
      setPedalLibrary(loaded.library.map((pedal, index) =>
        normalisePedal(pedal as Partial<Pedal>, `library-${index + 1}`),
      ));
      setSlots(normaliseSlots(loaded.slots, 5, 'slot'));
      setFixedSlots(normaliseSlots(loaded.fixedSlots, 2, 'fixed'));
      setMidiDevices(loaded.midiDevices ?? []);
      setBoardConfigured(isPedalboardConfigured(loaded));
      setHasLoadedInitialState(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [boardNumber]);

  useEffect(() => {
    const refresh = (event: Event) => {
      const detail = (event as CustomEvent<{ boardNumber?: number; source?: string }>).detail;
      if (detail?.source === 'pedalboard-assignment' || (detail?.boardNumber && detail.boardNumber !== boardNumber)) return;
      const loaded = loadMyPedalboardState(boardNumber);
      if (!loaded) return;
      setMidiDevices(loaded.midiDevices ?? []);
      setPedalLibrary(loaded.library.map((pedal, index) => normalisePedal(pedal as Partial<Pedal>, `library-${index + 1}`)));
      setSlots(normaliseSlots(loaded.slots, 5, 'slot'));
      setFixedSlots(normaliseSlots(loaded.fixedSlots, 2, 'fixed'));
      setBoardConfigured(isPedalboardConfigured(loaded));
    };
    window.addEventListener(MIDI_DEVICES_CHANGED, refresh);
    return () => window.removeEventListener(MIDI_DEVICES_CHANGED, refresh);
  }, [boardNumber]);

  const assignMidiChannel = (device: MidiLibraryDevice, value: string, existing?: LinkedMidiDevice): boolean => {
    const channel = value === '' ? null : Number(value);
    if (channel !== null && midiDevices.some((entry) => entry.port === 'din' && entry.channel === channel && entry.id !== existing?.id)) {
      setMidiAssignmentError(`Channel ${channel} is already assigned to another device.`);
      return false;
    }
    setMidiAssignmentError('');
    if ((existing?.channel ?? null) === channel) return true;
    const next = channel === null
      ? midiDevices.filter((entry) => entry.id !== existing?.id)
      : existing
        ? midiDevices.map((entry) => entry.id === existing.id ? { ...entry, channel, name: device.name } : entry)
        : [...midiDevices, { id: crypto.randomUUID(), name: device.name, libraryId: device.id, channel, port: 'din' as const }];
    // Persist before a navigation click can unmount the editor immediately after blur.
    saveMyPedalboardState({ library: pedalLibrary, slots, fixedSlots, midiDevices: next, setupComplete: boardConfigured }, { progressIntent: 'background' }, boardNumber);
    setMidiDevices(next);
    window.dispatchEvent(new CustomEvent(MIDI_DEVICES_CHANGED, { detail: { boardNumber, source: 'pedalboard-assignment' } }));
    return true;
  };

  // Get unique categories
  const categories = ['all', ...Array.from(new Set(pedalLibrary.map(p => p.type)))];

  // Filter and sort pedals
  const filteredPedals = categoryFilter === 'all'
    ? pedalLibrary
    : pedalLibrary.filter(p => p.type === categoryFilter);

  const displayedPedals = isSortedAlphabetically
    ? [...filteredPedals].sort((a, b) => (
      pedalSortDirection === 'asc'
        ? a.name.localeCompare(b.name)
        : b.name.localeCompare(a.name)
    ))
    : filteredPedals;
  const displayedPedalEntries = displayedPedals
    .map((pedal) => ({
      pedal,
      sourceIndex: pedalLibrary.findIndex((entry) => entry.id === pedal.id),
    }))
    .filter((entry) => entry.sourceIndex >= 0);
  const commitPointerDrop = useCallback((
    source: PedalboardDragSource,
    target: DrawerTarget,
  ) => {
    if (source.kind === target.kind && source.index === target.index) {
      return;
    }

    if (source.kind !== 'library') {
      const next = swapPedalboardPlacement(
        slotsRef.current,
        fixedSlotsRef.current,
        source,
        target,
      );
      if (!next.changed) {
        return;
      }
      slotsRef.current = next.slots;
      fixedSlotsRef.current = next.fixedSlots;
      setSlots(next.slots);
      setFixedSlots(next.fixedSlots);
      return;
    }

    const placedPedal: Pedal = {
      ...source.pedal,
      id: source.pedal.id || `${target.kind}-${Date.now()}-${target.index}`,
      active: source.pedal.active !== undefined ? source.pedal.active : false,
    };
    if (target.kind === 'slot') {
      const next = [...slotsRef.current];
      next[target.index] = placedPedal;
      slotsRef.current = next;
      setSlots(next);
    } else {
      const next = [...fixedSlotsRef.current];
      next[target.index] = placedPedal;
      fixedSlotsRef.current = next;
      setFixedSlots(next);
    }
  }, []);

  const runPointerDragFrame = useCallback(() => {
    const session = pointerDragSessionRef.current;
    if (!session) {
      return;
    }
    session.frame = null;

    if (dragGhostRef.current) {
      dragGhostRef.current.style.transform = `translate3d(${session.latestX - session.ghostOffsetX}px, ${session.latestY - session.ghostOffsetY}px, 0)`;
    }

    if (editorRootRef.current) {
      session.targets = readPedalboardTargets(editorRootRef.current);
    }
    const nextTarget = targetAtPoint(
      session.targets,
      session.target,
      session.latestX,
      session.latestY,
    );
    if (!sameDrawerTarget(nextTarget, session.target)) {
      session.target = nextTarget;
      setPointerDragVisual((current) => (
        current?.source === session.source
          ? { source: session.source, target: nextTarget }
          : current
      ));
    }
  }, []);

  const schedulePointerDragFrame = useCallback(() => {
    const session = pointerDragSessionRef.current;
    if (!session || session.frame !== null) {
      return;
    }
    session.frame = window.requestAnimationFrame(runPointerDragFrame);
  }, [runPointerDragFrame]);

  const clearPointerDrag = useCallback((
    releaseCapture: boolean,
    outcome: 'commit' | 'cancel' = 'cancel',
  ) => {
    const session = pointerDragSessionRef.current;
    if (!session) {
      return;
    }
    pointerDragSessionRef.current = null;
    if (session.frame !== null) {
      window.cancelAnimationFrame(session.frame);
    }
    if (session.started) {
      setPointerDragVisual(null);
    }
    try {
      if (releaseCapture && session.captureElement.hasPointerCapture(session.pointerId)) {
        session.captureElement.releasePointerCapture(session.pointerId);
      }
    } catch {
      // Capture may already have been released by the browser.
    }
    if (session.started) {
      markBrowserInteractionEnd(session.interactionId, outcome);
    }
  }, []);

  const handlePointerDragStart = useCallback((
    event: React.PointerEvent<HTMLButtonElement>,
    source: PedalboardDragSource,
  ) => {
    if (!event.isPrimary || pointerDragSessionRef.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.button !== 0) {
      return;
    }
    const root = editorRootRef.current;
    if (!root) {
      return;
    }

    const startsImmediately = source.kind !== 'library';
    // Let library pointer-down events reach the drawer viewport so a gesture
    // that resolves to horizontal scrolling can retain its existing momentum.
    // The editor resolves pending movement during capture before the viewport
    // is allowed to act, so diagonal drags cannot be claimed as scrolling.
    if (startsImmediately) {
      event.stopPropagation();
    }
    if (startsImmediately) {
      event.preventDefault();
    }

    const targets = readPedalboardTargets(root);
    const previewElement = event.currentTarget.closest<HTMLElement>('[data-pedalboard-drag-preview="true"]');
    const previewRect = previewElement?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect();

    // QtWebEngine can otherwise cancel a JS-owned touch stream before the
    // intent threshold is reached. Capture immediately; a confirmed sideways
    // gesture transfers capture to the drawer viewport during its first move.
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      return;
    }

    pointerDragSessionRef.current = {
      interactionId: nextPedalboardPointerInteractionId(),
      pointerId: event.pointerId,
      captureElement: event.currentTarget,
      source,
      targets,
      latestX: event.clientX,
      latestY: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      ghostOffsetX: event.clientX - previewRect.left,
      ghostOffsetY: event.clientY - previewRect.top,
      started: startsImmediately,
      target: null,
      frame: null,
    };
    if (startsImmediately) {
      markBrowserInteractionStart(
        pointerDragSessionRef.current.interactionId,
        'pedalboard-dnd',
      );
      setPointerDragVisual({ source, target: null });
      schedulePointerDragFrame();
    }
  }, [schedulePointerDragFrame]);

  const handlePointerDragMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const session = pointerDragSessionRef.current;
    if (!session || event.pointerId !== session.pointerId) {
      return;
    }
    session.latestX = event.clientX;
    session.latestY = event.clientY;
    if (!session.started) {
      const intent = pedalDrawerGestureIntent(
        session.startX,
        session.startY,
        session.latestX,
        session.latestY,
      );
      if (intent === 'pending') {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (intent !== 'drag') {
        clearPointerDrag(false);
        return;
      }
      try {
        session.captureElement.setPointerCapture(session.pointerId);
      } catch {
        clearPointerDrag(false);
        return;
      }
      session.started = true;
      markBrowserInteractionStart(session.interactionId, 'pedalboard-dnd');
      setPointerDragVisual({ source: session.source, target: null });
      if (session.source.kind === 'library') {
        setDrawerHeight(0);
      }
    }
    event.preventDefault();
    event.stopPropagation();
    schedulePointerDragFrame();
  }, [clearPointerDrag, schedulePointerDragFrame]);

  const handleConcurrentPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const session = pointerDragSessionRef.current;
    if (session && event.pointerId !== session.pointerId) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, []);

  const handlePointerDragEnd = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const session = pointerDragSessionRef.current;
    if (!session || event.pointerId !== session.pointerId) {
      return;
    }
    if (!session.started) {
      clearPointerDrag(false);
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    const liveTargets = editorRootRef.current
      ? readPedalboardTargets(editorRootRef.current)
      : session.targets;
    const target = targetAtPoint(liveTargets, session.target, event.clientX, event.clientY);
    const { source } = session;
    if (target) {
      commitPointerDrop(source, target);
    }
    clearPointerDrag(true, target ? 'commit' : 'cancel');
  }, [clearPointerDrag, commitPointerDrop]);

  const handlePointerDragCancel = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const session = pointerDragSessionRef.current;
    if (!session || event.pointerId !== session.pointerId) {
      return;
    }
    if (!session.started) {
      clearPointerDrag(false);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    clearPointerDrag(event.type !== 'lostpointercapture');
  }, [clearPointerDrag]);

  useEffect(() => {
    const cancelForEscapeOrBlur = (event: KeyboardEvent | Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') {
        return;
      }
      clearPointerDrag(true);
    };
    window.addEventListener('keydown', cancelForEscapeOrBlur);
    window.addEventListener('blur', cancelForEscapeOrBlur);
    return () => {
      window.removeEventListener('keydown', cancelForEscapeOrBlur);
      window.removeEventListener('blur', cancelForEscapeOrBlur);
      const session = pointerDragSessionRef.current;
      pointerDragSessionRef.current = null;
      if (session?.frame !== null && session?.frame !== undefined) {
        window.cancelAnimationFrame(session.frame);
      }
      if (session?.started) {
        markBrowserInteractionEnd(session.interactionId, 'cancel');
      }
    };
  }, [clearPointerDrag]);

  const moveReorderableSlotByKeyboard = useCallback((sourceIndex: number, direction: -1 | 1) => {
    const targetIndex = sourceIndex + direction;
    const pedal = slots[sourceIndex];
    if (!pedal || targetIndex < 0 || targetIndex >= slots.length) {
      return;
    }
    commitPointerDrop(
      { kind: 'slot', index: sourceIndex, pedal },
      { kind: 'slot', index: targetIndex },
    );
  }, [commitPointerDrop, slots]);

  const handleRemove = (slotIndex: number) => {
    // Shared constants keep reusable configuration in one place.
    const newSlots = [...slots];
    newSlots[slotIndex] = null;
    setSlots(newSlots);
  };

  const handleFixedRemove = (slotIndex: number) => {
    // Shared constants keep reusable configuration in one place.
    const newFixedSlots = [...fixedSlots];
    newFixedSlots[slotIndex] = null;
    setFixedSlots(newFixedSlots);
  };

  const handleCustomise = (index: number) => {
    setSelectedPedalIndex(index);
    setCustomisedialogOpen(true);
  };

  const findLibraryPedalIndex = (pedal: Pedal): number => (
    pedalLibrary.findIndex((entry) => (
      entry.id === pedal.id ||
      (entry.name === pedal.name && entry.type === pedal.type)
    ))
  );

  const handleCustomisePlacedPedal = (pedal: Pedal) => {
    const sourceIndex = findLibraryPedalIndex(pedal);
    if (sourceIndex >= 0) {
      handleCustomise(sourceIndex);
    }
  };

  const handleSaveCustomization = (updates: Partial<Pedal>) => {
    const original = selectedPedalIndex === null ? undefined : pedalLibrary[selectedPedalIndex];
    if (!original) return;
    const updatePedal = (pedal: Pedal | null) => (
      pedal && (pedal.id === original.id || (pedal.name === original.name && pedal.type === original.type))
        ? normalisePedal({ ...pedal, ...updates }, pedal.id)
        : pedal
    );
    setPedalLibrary(current => current.map(pedal => updatePedal(pedal)!));
    setSlots(current => current.map(updatePedal));
    setFixedSlots(current => current.map(updatePedal));
    setCustomisedialogOpen(false);
    setSelectedPedalIndex(null);
  };

  const handleAddPedal = (newPedal: any) => {
    const addedPedal = normalisePedal(newPedal as Partial<Pedal>, `library-${Date.now()}`);
    setPedalLibrary([
      ...pedalLibrary,
      addedPedal,
    ]);
  };

  const handleRemoveLibraryPedal = (pedalId: string) => {
    const nextLibrary = pedalLibrary.filter((pedal) => pedal.id !== pedalId);
    if (nextLibrary.length === pedalLibrary.length) {
      return;
    }
    setPedalLibrary(nextLibrary);
    if (categoryFilter !== 'all' && !nextLibrary.some((pedal) => pedal.type === categoryFilter)) {
      setCategoryFilter('all');
    }
  };

  const handleAddCategory = (category: string) => {
    setCustomCategories([...customCategories, category]);
  };

  const openLibraryDrawer = useCallback(() => {
    setDrawerHeight(1);
  }, []);

  const closeLibraryDrawer = useCallback(() => {
    setDrawerHeight(0);
  }, []);

  const handleDrawerDragEnd = useCallback((_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    const velocity = info.velocity.y;
    const offset = info.offset.y;
    if (velocity > 400 || offset > 45) {
      closeLibraryDrawer();
      return;
    }
    setDrawerHeight(1);
  }, [closeLibraryDrawer]);

  const moveLibraryCategory = useCallback((direction: 1 | -1) => {
    if (categories.length <= 1) {
      return;
    }
    setCategoryFilter((current) => {
      const currentIndex = categories.indexOf(current);
      const nextIndex = (currentIndex + direction + categories.length) % categories.length;
      return categories[nextIndex] ?? 'all';
    });
  }, [categories]);

  const handleReorderableSlotActivate = (_slotIndex: number, pedal: Pedal | null) => {
    if (!pedal) {
      openLibraryDrawer();
    }
  };

  const handleFixedSlotActivate = (_slotIndex: number, pedal: Pedal | null) => {
    if (!pedal) {
      openLibraryDrawer();
    }
  };

  const footswitchItems = useMemo<FootswitchNavItem[]>(() => {
    if (drawerHeight > 0) {
      return displayedPedalEntries.map(({ pedal }, index) => ({
        id: `pedalboard-drawer-${index}-${pedal.id}`,
        row: 0,
        col: index,
        label: pedal.name,
        selectEntersFineMode: false,
      }));
    }

    const reorderableItems: FootswitchNavItem[] = slots.map((pedal, index) => ({
      id: `pedalboard-slot-${index}`,
      row: 0,
      col: index,
      label: pedal ? `L${index + 1} ${pedal.name}` : `L${index + 1}`,
      selectEntersFineMode: Boolean(pedal),
      fineLeftLabel: 'Edit',
      fineRightLabel: 'Delete',
      fineSelectLabel: 'Exit',
      onSelect: () => {
        if (!pedal) {
          openLibraryDrawer();
        }
      },
      onFineLeft: pedal ? () => handleCustomisePlacedPedal(pedal) : undefined,
      onFineRight: pedal ? () => handleRemove(index) : undefined,
      onFineSelect: pedal ? () => undefined : undefined,
    }));

    const fixedItems: FootswitchNavItem[] = fixedSlots.map((pedal, index) => ({
      id: `pedalboard-fixed-${index}`,
      row: 0,
      col: slots.length + index,
      label: pedal ? `L${index + 6} ${pedal.name}` : `L${index + 6}`,
      selectEntersFineMode: Boolean(pedal),
      fineLeftLabel: 'Edit',
      fineRightLabel: 'Delete',
      fineSelectLabel: 'Exit',
      onSelect: () => {
        if (!pedal) {
          openLibraryDrawer();
        }
      },
      onFineLeft: pedal ? () => handleCustomisePlacedPedal(pedal) : undefined,
      onFineRight: pedal ? () => handleFixedRemove(index) : undefined,
      onFineSelect: pedal ? () => undefined : undefined,
    }));

    return [...reorderableItems, ...fixedItems];
  }, [
    displayedPedalEntries,
    drawerHeight,
    fixedSlots,
    handleCustomisePlacedPedal,
    handleFixedRemove,
    handleRemove,
    openLibraryDrawer,
    slots,
  ]);

  const footswitchNav = useFootswitchNavigation({
    active: boardConfigured && !customisedialogOpen && !addPedalDialogOpen,
    items: footswitchItems,
    initialSelectedId: drawerHeight > 0 && displayedPedalEntries[0]
      ? `pedalboard-drawer-0-${displayedPedalEntries[0].pedal.id}`
      : undefined,
    selectionScope: drawerHeight > 0
      ? `pedalboard-drawer-library-${categoryFilter}`
      : 'pedalboard-main',
    navigationLabels: drawerHeight > 0
      ? ['Cat +', 'Cat -', 'Left', '-', 'Right']
      : undefined,
    onNavigate: (direction: FootswitchDirection) => {
      if (drawerHeight <= 0) {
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
    onHoldSelect: closeLibraryDrawer,
  });
  const isDrawerOpen = drawerHeight === 1;
  const contentBottom = isDrawerOpen
    ? PEDAL_LIBRARY_DRAWER_HEIGHT
    : `max(4px, calc(${PEDAL_LIBRARY_DRAWER_HANDLE_HEIGHT_PX}px + 0.75rem - var(--osk-safe-area, 0px)))`;

  if (!boardConfigured) {
    const finishSetup = async (destination: 'system' | 'pedalboard') => {
      await saveMyPedalboardStateToApi({ library: pedalLibrary, slots, fixedSlots, midiDevices, setupComplete: true },
        { progressIntent: 'background' }, boardNumber);
      if (destination === 'system') {
        const api = await connectHoustonApi();
        const result = await api?.runSystemAction('close', undefined, 'system');
        if (!result?.ok) throw new Error(result?.error || 'Unable to open Launchpad System.');
        return;
      }
      await Promise.all([initialiseLanguage(), initialiseDevicePalette()]);
      setBoardConfigured(true);
    };
    return <ArtemisSetupLandingPage onFinish={finishSetup} disabled={!hasLoadedInitialState} />;
  }

  // Render the UI tree for the current state and props.
  return (
    <div
      ref={editorRootRef}
      className="h-full relative overflow-hidden"
      onPointerDownCapture={handleConcurrentPointerDown}
      onPointerMoveCapture={handlePointerDragMove}
      onPointerUp={handlePointerDragEnd}
      onPointerCancel={handlePointerDragCancel}
      onLostPointerCapture={handlePointerDragCancel}
    >
      <>
          <div
            data-pedalboard-editor-content="true"
            className="absolute inset-x-0 top-0 overflow-hidden p-3"
            style={{ bottom: contentBottom }}
          >
            <div className="flex h-full min-h-0 flex-col gap-2">
            <div className={`grid min-h-0 grid-cols-[minmax(0,7fr)_minmax(0,3fr)] items-stretch gap-3 ${isDrawerOpen ? 'flex-1' : 'h-[300px] shrink'}`}>
              <div className="min-h-0 min-w-0">
                <div
                  className="flex h-full min-h-0 flex-col justify-center overflow-hidden rounded-2xl border border-white/10 px-3 py-2 backdrop-blur-xl"
                  style={HOME_CAROUSEL_SLIDE_STYLE}
                >
                  <div className={`mb-1 flex h-11 shrink-0 items-center justify-between gap-3 ${isDrawerOpen ? '[@media(max-height:639px)]:hidden' : ''}`}>
                    <div className="min-w-0 text-[clamp(16px,2vw,32px)] font-semibold leading-tight text-white/70">
                      Reorderable Loops
                    </div>
                      <div
                        aria-label="Loop routing legend"
                        className="flex shrink-0 items-center gap-3 text-[clamp(12px,1.2vw,20px)] font-semibold leading-[1.05] text-white/65"
                      >
                        {[...Object.values(PHYSICAL_LOOP_CAPABILITY_PRESENTATION), { color: '#60A5FA', label: 'MIDI Capable' }].map(({ color, label }) => (
                          <div key={label} className="flex items-center gap-1.5 whitespace-nowrap">
                            <span
                              className="h-3 w-3 shrink-0 rounded-full"
                              style={{ backgroundColor: color }}
                              aria-hidden="true"
                            />
                            <span>{label}</span>
                          </div>
                        ))}
                      </div>
                  </div>
                  <div className="relative h-[168px] min-h-0 shrink">
                    <div
                      className="grid h-full min-h-0 grid-cols-5 items-center gap-3 overflow-visible p-1.5"
                    >
                      {slots.map((pedal, index) => (
                        <div key={index} className="flex h-full min-h-0 min-w-0 items-center justify-center">
                          {pedal ? (
                            <FilledSlot
                              pedal={pedal}
                              slotNumber={index + 1}
                              onRemove={() => handleRemove(index)}
                              onCustomise={() => handleCustomisePlacedPedal(pedal)}
                              dropKind="slot"
                              dropIndex={index}
                              isDragTarget={sameDrawerTarget(
                                pointerDragVisual?.target ?? null,
                                { kind: 'slot', index },
                              )}
                              dragSource={{ kind: 'slot', index, pedal }}
                              isDragging={
                                pointerDragVisual?.source.kind === 'slot'
                                && pointerDragVisual.source.index === index
                              }
                              onPointerDragStart={handlePointerDragStart}
                              onKeyboardMove={(direction) => moveReorderableSlotByKeyboard(index, direction)}
                              onActivate={() => handleReorderableSlotActivate(index, pedal)}
                              footswitchId={`pedalboard-slot-${index}`}
                              footswitchSelected={boardConfigured && footswitchNav.selectedId === `pedalboard-slot-${index}`}
                              footswitchFineMode={footswitchNav.fineMode}
                              footswitchExpressionPedal={footswitchNav.expressionPedal}
                            />
                          ) : (
                            <EmptySlot
                              slotNumber={index + 1}
                              dropKind="slot"
                              dropIndex={index}
                              isDragTarget={sameDrawerTarget(
                                pointerDragVisual?.target ?? null,
                                { kind: 'slot', index },
                              )}
                              onActivate={() => handleReorderableSlotActivate(index, null)}
                              footswitchId={`pedalboard-slot-${index}`}
                              footswitchSelected={boardConfigured && footswitchNav.selectedId === `pedalboard-slot-${index}`}
                              footswitchFineMode={footswitchNav.fineMode}
                              footswitchExpressionPedal={footswitchNav.expressionPedal}
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                    <div
                      aria-label="Reorderable loop routing assignments"
                      className={`mt-0.5 grid h-4 shrink-0 grid-cols-5 gap-3 px-1.5 ${isDrawerOpen ? '[@media(max-height:639px)]:hidden' : ''}`}
                    >
                      {REORDERABLE_LOOP_CAPABILITIES.map((routeTypes, index) => (
                        <div key={`loop-route-${index + 1}`} className="flex min-w-0 justify-center gap-1.5">
                          {isMidiLinked(slots[index]) && <span className="h-3 w-3 shrink-0 rounded-full border border-white/20 bg-blue-400" aria-label={`L${index + 1}: MIDI Capable`} title="MIDI Capable" />}
                          {routeTypes.map((routeType) => {
                            const route = PHYSICAL_LOOP_CAPABILITY_PRESENTATION[routeType];
                            return (
                              <span
                                key={routeType}
                                className="h-3 w-3 shrink-0 rounded-full border border-white/20 shadow-sm"
                                style={{ backgroundColor: route.color }}
                                aria-label={`L${index + 1}: ${route.label}`}
                                title={`L${index + 1}: ${route.label}`}
                              />
                            );
                          })}
                        </div>
                      ))}
                    </div>
                    <div className={`mt-0.5 shrink-0 self-end whitespace-nowrap text-[clamp(12px,1.8vw,26px)] font-semibold leading-none text-white/55 ${isDrawerOpen ? '[@media(max-height:639px)]:hidden' : ''}`}>
                      {slots.filter((slot) => slot !== null).length}/5 loops active
                    </div>
                </div>
              </div>

              <div className="min-h-0 min-w-0">
                <div
                  className="flex h-full min-h-0 flex-col justify-center overflow-hidden rounded-2xl border border-white/10 px-3 py-2 backdrop-blur-xl"
                  style={HOME_CAROUSEL_SLIDE_STYLE}
                >
                  <div className={`mb-1 flex h-11 shrink-0 items-center justify-between gap-2 ${isDrawerOpen ? '[@media(max-height:639px)]:hidden' : ''}`}>
                    <div className="min-w-0 text-[clamp(16px,2vw,32px)] font-semibold leading-tight text-white/70">Fixed Position</div>
                  </div>
                  <div className="relative h-[168px] min-h-0 shrink">
                    <div
                      className="grid h-full min-h-0 grid-cols-2 items-center gap-3 overflow-visible p-1.5"
                    >
                      {fixedSlots.map((pedal, index) => (
                        <div key={index} className="flex h-full min-h-0 min-w-0 items-center justify-center">
                          {pedal ? (
                            <FilledSlot
                              pedal={pedal}
                              slotNumber={index + 6}
                              onRemove={() => handleFixedRemove(index)}
                              onCustomise={() => handleCustomisePlacedPedal(pedal)}
                              dropKind="fixed"
                              dropIndex={index}
                              isDragTarget={sameDrawerTarget(
                                pointerDragVisual?.target ?? null,
                                { kind: 'fixed', index },
                              )}
                              dragSource={{ kind: 'fixed', index, pedal }}
                              isDragging={
                                pointerDragVisual?.source.kind === 'fixed'
                                && pointerDragVisual.source.index === index
                              }
                              onPointerDragStart={handlePointerDragStart}
                              onActivate={() => handleFixedSlotActivate(index, pedal)}
                              footswitchId={`pedalboard-fixed-${index}`}
                              footswitchSelected={boardConfigured && footswitchNav.selectedId === `pedalboard-fixed-${index}`}
                              footswitchFineMode={footswitchNav.fineMode}
                              footswitchExpressionPedal={footswitchNav.expressionPedal}
                            />
                          ) : (
                            <EmptySlot
                              slotNumber={index + 6}
                              dropKind="fixed"
                              dropIndex={index}
                              isDragTarget={sameDrawerTarget(
                                pointerDragVisual?.target ?? null,
                                { kind: 'fixed', index },
                              )}
                              onActivate={() => handleFixedSlotActivate(index, null)}
                              footswitchId={`pedalboard-fixed-${index}`}
                              footswitchSelected={boardConfigured && footswitchNav.selectedId === `pedalboard-fixed-${index}`}
                              footswitchFineMode={footswitchNav.fineMode}
                              footswitchExpressionPedal={footswitchNav.expressionPedal}
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className={`mt-0.5 grid h-4 shrink-0 grid-cols-2 gap-3 px-1.5 ${isDrawerOpen ? '[@media(max-height:639px)]:hidden' : ''}`}>
                    {fixedSlots.map((pedal, index) => <div key={index} className="flex justify-center">{isMidiLinked(pedal) && <span className="h-3 w-3 shrink-0 rounded-full border border-white/20 bg-blue-400" aria-label={`L${index + 6}: MIDI Capable`} title="MIDI Capable" />}</div>)}
                  </div>
                  <div className={`mt-0.5 shrink-0 self-end whitespace-nowrap text-[clamp(12px,1.8vw,26px)] font-semibold leading-none text-white/55 ${isDrawerOpen ? '[@media(max-height:639px)]:hidden' : ''}`}>
                      {fixedSlots.filter((slot) => slot !== null).length}/2 loops active
                  </div>
                </div>
              </div>
            </div>
            {!isDrawerOpen && <section aria-label="Favourite MIDI devices" className="flex min-h-[150px] min-w-0 flex-1 flex-col rounded-2xl border border-white/10 px-3 py-2" style={HOME_CAROUSEL_SLIDE_STYLE}>
              <div className="mb-1 flex shrink-0 items-center justify-between gap-3">
                <h2 className="text-[clamp(15px,1.3vw,22px)] font-semibold text-white/70">MIDI Devices</h2>
                {midiPageCount > 1 && <div className="flex items-center gap-2 text-sm font-semibold text-white/60">
                  <button type="button" aria-label="Previous MIDI devices page" disabled={midiPage === 0} onClick={() => midiPagesRef.current?.scrollTo({ left: (midiPage - 1) * midiPagesRef.current.clientWidth, behavior: 'smooth' })} className="rounded p-1 disabled:opacity-25"><ChevronLeft className="h-5 w-5" /></button>
                  <span>{midiPage + 1} / {midiPageCount}</span>
                  <button type="button" aria-label="Next MIDI devices page" disabled={midiPage >= midiPageCount - 1} onClick={() => midiPagesRef.current?.scrollTo({ left: (midiPage + 1) * midiPagesRef.current.clientWidth, behavior: 'smooth' })} className="rounded p-1 disabled:opacity-25"><ChevronRight className="h-5 w-5" /></button>
                </div>}
              </div>
              <div className="grid min-h-0 min-w-0 flex-1 grid-cols-6 overflow-hidden rounded-xl border border-white/10">
                <ArtemisMidiChannel channel={midiInChannel} disabled={!midiInReady} onChange={onMidiInChannelChange} />
                <div
                  ref={midiPagesRef}
                  aria-label="MIDI device assignment pages"
                  className="col-span-4 flex min-h-0 min-w-0 snap-x snap-mandatory overflow-x-auto overscroll-x-contain"
                  style={{ touchAction: 'pan-x', scrollbarWidth: 'none' }}
                  onScroll={(event) => {
                    const viewport = event.currentTarget;
                    if (viewport.clientWidth) setMidiPage(Math.min(midiPageCount - 1, Math.round(viewport.scrollLeft / viewport.clientWidth)));
                  }}
                >
                  {Array.from({ length: midiPageCount }, (_, page) => {
                    const devices = displayedMidiDevices.slice(page * 2, page * 2 + 2);
                    const showButton = showLibrarianButton && page === Math.floor(displayedMidiDevices.length / 2);
                    return <div key={page} data-midi-assignment-page={page + 1} className="grid h-full w-full shrink-0 snap-start snap-always grid-cols-4">
                      {devices.map(({ device, assignment }) => <MidiChannelAssignment key={assignment?.id ?? device.id} device={device} assignment={assignment} disabled={!hasLoadedInitialState} onCommit={assignMidiChannel} />)}
                      {showButton ? <button type="button" onClick={onOpenMidiLibrarian} disabled={!onOpenMidiLibrarian} className="col-span-full min-h-0 min-w-0 bg-white/[0.04] px-2 text-center text-[clamp(16px,1.8vw,28px)] font-semibold text-white/80 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70" style={{ gridColumn: `span ${(2 - devices.length) * 2} / span ${(2 - devices.length) * 2}` }}>Open MIDI Librarian</button>
                        : Array.from({ length: (2 - devices.length) * 2 }, (_, index) => <div key={`empty-${index}`} aria-hidden="true" className="border-r border-white/10 bg-white/[0.02]" />)}
                    </div>;
                  })}
                </div>
              </div>
              {(midiAssignmentError || midiLibraryError) && <p role="alert" className="pt-1 text-sm text-red-300">{midiAssignmentError || midiLibraryError}</p>}
            </section>}
            </div>
          </div>

          <motion.div
            drag="y"
            dragControls={drawerDragControls}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={0.1}
            onDragEnd={handleDrawerDragEnd}
            initial={false}
            animate={{ y: drawerHeight === 0 ? `calc(100% - ${PEDAL_LIBRARY_DRAWER_HANDLE_HEIGHT_PX}px)` : 0 }}
            transition={{ type: 'spring', damping: 30, stiffness: 300 }}
            className="fixed bottom-0 left-0 right-0 z-40 rounded-t-2xl border-t border-white/10 backdrop-blur-xl"
            style={{
              ...HOME_CAROUSEL_SLIDE_STYLE,
              backgroundColor: '#131313',
              height: PEDAL_LIBRARY_DRAWER_HEIGHT,
            }}
          >
            <div
              className="flex h-[52px] cursor-grab justify-center active:cursor-grabbing"
              onPointerDown={(event) => drawerDragControls.start(event)}
            >
              <button
                type="button"
                onClick={() => setDrawerHeight((current) => (current === 0 ? 1 : 0))}
                onPointerDown={(event) => event.stopPropagation()}
                className="mt-1 flex h-11 w-24 touch-none select-none items-center justify-center rounded-2xl border text-white shadow-lg transition-transform hover:scale-105 active:scale-95"
                style={{
                  backgroundColor: FLAME_THEME_COLOR,
                  borderColor: 'rgba(255, 255, 255, 0.22)',
                  boxShadow: '0 5px 15px rgba(241, 80, 37, 0.28)',
                }}
                aria-label={isDrawerOpen ? 'Close pedalboard library drawer' : 'Open pedalboard library drawer'}
                aria-expanded={isDrawerOpen}
              >
                {isDrawerOpen ? <ChevronDown className="h-7 w-7" strokeWidth={3} /> : <ChevronUp className="h-7 w-7" strokeWidth={3} />}
              </button>
            </div>
            {isDrawerOpen || pointerDragVisual?.source.kind === 'library' ? (
            <div
              className="flex flex-col overflow-hidden px-5 pb-3 pt-2"
              style={{ height: `calc(${PEDAL_LIBRARY_DRAWER_HEIGHT} - ${PEDAL_LIBRARY_DRAWER_HANDLE_HEIGHT_PX}px)` }}
            >
              <div className="flex h-[64px] shrink-0 items-center gap-3 border-b border-white/10 px-1">
                <div className="flex items-center gap-2.5 shrink-0">
                  <Library className="h-5 w-5" style={{ color: FLAME_THEME_COLOR }} />
                  <h2 className="text-[1rem] font-semibold text-white/90">Library</h2>
                  <div className="text-[0.9rem] text-white/45">
                    {filteredPedals.length}
                  </div>
                </div>

                <div
                  aria-label="Pedal library categories"
                  className="grid min-w-0 flex-1 grid-cols-[1.5rem_minmax(0,1fr)_1.5rem] items-center gap-1"
                >
                  <ChevronLeft
                    data-pedal-library-category-chevron="left"
                    className="h-6 w-6 text-white/55"
                    strokeWidth={2.5}
                    aria-hidden="true"
                  />
                  <SwipeScrollViewport direction="horizontal" nativeTouchScroll className="h-12 min-w-0">
                    <div className="flex min-w-max items-center gap-2.5 pr-2">
                      {categories.map((category) => (
                        <button
                          key={category}
                          onClick={() => setCategoryFilter(category)}
                          className="h-12 whitespace-nowrap rounded-xl border px-5 text-[1rem] font-semibold transition-all"
                          style={
                            categoryFilter === category
                              ? {
                                backgroundColor: FLAME_THEME_COLOR,
                                borderColor: FLAME_THEME_COLOR,
                                color: 'white',
                              }
                              : {
                                backgroundColor: 'rgba(255, 255, 255, 0.05)',
                                borderColor: 'rgba(255, 255, 255, 0.1)',
                                color: 'rgba(255, 255, 255, 0.7)',
                              }
                          }
                        >
                          {virtualPedalCategoryLabel(category)}
                        </button>
                      ))}
                    </div>
                  </SwipeScrollViewport>
                  <ChevronRight
                    data-pedal-library-category-chevron="right"
                    className="h-6 w-6 text-white/55"
                    strokeWidth={2.5}
                    aria-hidden="true"
                  />
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                  <Button
                    onClick={() => setAddPedalDialogOpen(true)}
                    className="!h-12 rounded-xl border px-5 text-[1rem] font-semibold shadow-lg"
                    style={{
                      borderColor: 'rgba(255, 255, 255, 0.22)',
                      backgroundColor: FLAME_THEME_COLOR,
                      color: 'white',
                    }}
                  >
                    <Plus className="mr-1.5 h-5 w-5" />
                    Add Pedal
                  </Button>
                  <Button
                    onClick={() => setIsSortedAlphabetically(!isSortedAlphabetically)}
                    className={`!h-12 rounded-xl px-5 text-[1rem] font-semibold shadow-lg ${isSortedAlphabetically
                        ? ''
                        : 'bg-white/5 hover:bg-white/10 text-white/70 border border-white/10'
                    }`}
                    style={isSortedAlphabetically ? {
                      backgroundColor: FLAME_THEME_COLOR,
                      color: 'white',
                    } : undefined}
                  >
                    <ArrowUpDown className="mr-1.5 h-5 w-5" />
                    Sort Name
                  </Button>
                  <Button
                    onClick={() => setPedalSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'))}
                    disabled={!isSortedAlphabetically}
                    className="!h-12 rounded-xl border border-white/10 bg-white/5 px-5 text-[1rem] font-semibold text-white/70 shadow-lg hover:bg-white/10 disabled:opacity-40"
                  >
                    <ArrowUpDown className="mr-1.5 h-5 w-5" />
                    {pedalSortDirection === 'asc' ? 'A-Z' : 'Z-A'}
                  </Button>
                </div>
              </div>

              <div className="min-h-0 flex-1 px-1">
                {displayedPedalEntries.length > 0 ? (
                  <div
                    aria-label="Scrollable pedal library"
                    className="grid h-full min-h-0 grid-cols-[2.25rem_minmax(0,1fr)_2.25rem] items-center gap-1"
                  >
                    <div
                      data-pedal-library-scroll-chevron="left"
                      className="pointer-events-none flex h-12 w-9 items-center justify-center rounded-full border border-white/10 bg-black/25 text-white/65 shadow-lg"
                      aria-hidden="true"
                    >
                      <ChevronLeft className="h-8 w-8" strokeWidth={2.75} />
                    </div>
                    <SwipeScrollViewport direction="horizontal" nativeTouchScroll={false} className="h-full min-w-0">
                      <div className="flex min-w-max items-start gap-4 p-3">
                        {displayedPedalEntries.map(({ pedal: pedalTemplate, sourceIndex }, drawerIndex) => (
                          <div key={pedalTemplate.id} className="h-[168px] w-[168px] shrink-0">
                            <LibraryPedal
                              pedal={pedalTemplate}
                              dragSource={{ kind: 'library', index: sourceIndex, pedal: pedalTemplate }}
                              isDragging={
                                pointerDragVisual?.source.kind === 'library'
                                && pointerDragVisual.source.index === sourceIndex
                              }
                              footswitchId={`pedalboard-drawer-${drawerIndex}-${pedalTemplate.id}`}
                              footswitchSelected={boardConfigured && footswitchNav.selectedId === `pedalboard-drawer-${drawerIndex}-${pedalTemplate.id}`}
                              footswitchFineMode={footswitchNav.fineMode}
                              footswitchExpressionPedal={footswitchNav.expressionPedal}
                              onPointerDragStart={handlePointerDragStart}
                              onRemove={() => handleRemoveLibraryPedal(pedalTemplate.id)}
                              onCustomise={() => handleCustomise(sourceIndex)}
                            />
                          </div>
                        ))}
                      </div>
                    </SwipeScrollViewport>
                    <div
                      data-pedal-library-scroll-chevron="right"
                      className="pointer-events-none flex h-12 w-9 items-center justify-center rounded-full border border-white/10 bg-black/25 text-white/65 shadow-lg"
                      aria-hidden="true"
                    >
                      <ChevronRight className="h-8 w-8" strokeWidth={2.75} />
                    </div>
                  </div>
                ) : (
                  <div className="h-full flex items-center justify-center rounded-xl border border-dashed border-white/15 bg-white/[0.03] px-6 text-center">
                    <div>
                      <div className="text-mm font-semibold uppercase tracking-wide text-white/65">Library Is Empty</div>
                      <div className="mt-2 text-m text-white/45">Use Add Pedal above to create your first pedal.</div>
                    </div>
                  </div>
                )}
              </div>
            </div>
            ) : null}
          </motion.div>
      </>

      {pointerDragVisual ? (
        <div
          ref={dragGhostRef}
          data-pedalboard-drag-ghost="true"
          className="pointer-events-none fixed left-0 top-0 z-[90] h-[168px] w-[168px] will-change-transform"
          style={{ transform: 'translate3d(-999px, -999px, 0)' }}
          aria-hidden="true"
        >
          <HardwarePedalTile
            name={pointerDragVisual.source.pedal.name}
            category={pointerDragVisual.source.pedal.type} colorClass={pointerDragVisual.source.pedal.color}
            ledOn={Boolean(pointerDragVisual.source.pedal.active)}
            className={`opacity-95 shadow-2xl transition-[box-shadow] ${pointerDragVisual.target
              ? 'ring-4 ring-white/90 shadow-[0_0_30px_rgba(255,255,255,0.28)]'
              : 'ring-2 ring-white/45'
            }`}
          />
        </div>
      ) : null}

      {/* Customization Dialog */}
      {selectedPedalIndex !== null && (
        <CustomisePedalDialog
          pedal={pedalLibrary[selectedPedalIndex]}
          open={customisedialogOpen}
          onClose={() => {
            setCustomisedialogOpen(false);
            setSelectedPedalIndex(null);
          }}
          onSave={handleSaveCustomization}
          shapeOptions={SHAPE_OPTIONS}
          categoryOptions={CATEGORY_OPTIONS}
          customCategories={customCategories}
          onAddCategory={handleAddCategory}
        />
      )}

      {/* Add Pedal Dialog */}
      <AddPedalDialog
        open={addPedalDialogOpen}
        colorDefaultIndex={pedalLibrary.length}
        onClose={() => setAddPedalDialogOpen(false)}
        onAdd={handleAddPedal}
        customCategories={customCategories}
        onAddCategory={handleAddCategory}
        shapeOptions={SHAPE_OPTIONS}
        categoryOptions={CATEGORY_OPTIONS}
      />

      {boardConfigured ? (
        <FootswitchHintOverlay fineMode={footswitchNav.fineMode} expressionPedal={footswitchNav.expressionPedal} labels={footswitchNav.labels} visible={footswitchNav.labelsVisible} />
      ) : null}
    </div>
  );
}
