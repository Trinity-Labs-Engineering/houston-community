import { isReleaseNotesOpen } from '../../../../launchpad/ui/src/ReleaseNotesDialog';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  connectHoustonApi,
  type ExpressionRuntimeEvent,
} from './houstonApi';
import {
  loadExpressionControlConfig,
  type ExpressionControlConfig,
  processExpressionValue,
} from './expressionControlConfig';
import {
  useBoundedExpressionControl,
  type BoundedExpressionInteraction,
} from './boundedExpressionControl';

import { useFootswitchHints } from './footswitchHints';
import { LAUNCHPAD_FOOTSWITCH_LEDS } from './launchpadFootswitchColors';

export const FOOTSWITCH_UI_MODE_EVENT = 'houston:footswitch-ui-mode';
export const MIDI_EXPRESSION_EVENT = 'houston:midi-expression';
export const FootswitchNavigationEnabled = createContext(true);

export type FootswitchDirection = 'up' | 'down' | 'left' | 'right';
export type ExpressionPedalId = 1 | 2 | 'bt';

export interface FootswitchUiModeDetail {
  active: boolean;
  fineMode?: boolean;
  labels?: [string, string, string, string, string];
  leds?: Array<{ led: number; rgb: [number, number, number] }>;
}

export interface FootswitchNavItem {
  id: string;
  row: number;
  col: number;
  label?: string;
  disabled?: boolean;
  onSelect?: () => void;
  onIncrement?: () => void;
  onDecrement?: () => void;
  onFineLeft?: () => void;
  onFineRight?: () => void;
  onFineSelect?: () => void;
  /** Legacy expression callback. It is now invoked only for the final idle commit. */
  onExpressionChange?: (value: number, event: ExpressionRuntimeEvent) => void;
  /** Local-only visual preview, coalesced to one call per animation frame. */
  onExpressionPreview?: (
    value: number,
    event: ExpressionRuntimeEvent,
    interaction: BoundedExpressionInteraction,
  ) => void;
  /** Engine preview, latest-wins and rate limited to at most 20 Hz. */
  onExpressionAudiblePreview?: (
    value: number,
    event: ExpressionRuntimeEvent,
    interaction: BoundedExpressionInteraction,
  ) => void;
  /** One authoritative update after the expression source becomes idle. */
  onExpressionCommit?: (
    value: number,
    event: ExpressionRuntimeEvent,
    interaction: BoundedExpressionInteraction,
  ) => void;
  /** Preset-backed controls keep their own expression binding across selection changes. */
  assignedExpressionPedal?: 1 | 2 | null;
  onExpressionPedalChange?: (pedal: 1 | 2 | null) => void;
  selectEntersFineMode?: boolean;
  repeatable?: boolean;
  incrementLabel?: string;
  decrementLabel?: string;
  fineLeftLabel?: string;
  fineRightLabel?: string;
  fineSelectLabel?: string;
}

export interface FootswitchNavigationState {
  selectedId: string | null;
  fineMode: boolean;
  expressionPedal: ExpressionPedalId | null;
  labels: [string, string, string, string, string];
  labelsVisible: boolean;
  isSelected: (id: string) => boolean;
  clearSelection: () => void;
  selectId: (id: string, enterFineMode?: boolean) => void;
  setExpressionPedal: (pedal: ExpressionPedalId | null) => void;
  selectableProps: (id: string) => {
    'data-footswitch-nav-id': string;
    'data-footswitch-selected': boolean | undefined;
    'data-footswitch-fine': boolean | undefined;
  };
}

interface UseFootswitchNavigationOptions {
  active?: boolean;
  items: FootswitchNavItem[];
  initialSelectedId?: string | null;
  /** Keep the canvas neutral until the user navigates or makes a selection. */
  defaultToFirstItem?: boolean;
  selectionScope?: string;
  navigationLabels?: [string, string, string, string, string];
  canHandleKeyDown?: () => boolean;
  onNavigate?: (direction: FootswitchDirection, currentItem: FootswitchNavItem | null) => boolean | string | void;
  onHoldSelect?: () => void;
  onTapSelect?: (currentItem: FootswitchNavItem | null) => boolean | void;
  tapSelectTogglesSelection?: boolean;
  onFineModeChange?: (fineMode: boolean) => void;
  preserveFineModeOnSelectionScopeChange?: boolean;
}

const BASE_KEY_TO_SWITCH = new Map<string, number>([
  ['1', 1],
  ['2', 2],
  ['3', 3],
  ['4', 4],
  ['5', 5],
]);

const HOLD_KEY_TO_SWITCH = new Map<string, number>([
  ['q', 1],
  ['w', 2],
  ['e', 3],
  ['r', 4],
  ['t', 5],
]);

const NAV_LABELS: [string, string, string, string, string] = ['Up', 'Down', 'Left', 'Select', 'Right'];
const NAV_LEDS: Array<{ led: number; rgb: [number, number, number] }> = [
  { led: 1, rgb: [255, 255, 255] },
  { led: 2, rgb: [255, 255, 255] },
  { led: 3, rgb: [255, 255, 255] },
  { led: 4, rgb: [255, 64, 0] },
  { led: 5, rgb: [255, 255, 255] },
];
const FINE_LEDS: Array<{ led: number; rgb: [number, number, number] }> = [
  { led: 1, rgb: [0, 255, 0] },
  { led: 2, rgb: [255, 0, 0] },
  { led: 3, rgb: [0, 0, 255] },
  { led: 4, rgb: [255, 64, 0] },
  { led: 5, rgb: [0, 0, 255] },
];
const EXPRESSION_LED_RGB: Record<ExpressionPedalId, [number, number, number]> = {
  1: [0, 255, 255],
  2: [128, 0, 255],
  bt: [255, 225, 64],
};

function expressionPedalLabel(pedalId: ExpressionPedalId): string {
  return pedalId === 'bt' ? 'BT' : String(pedalId);
}

function expressionPedalConfigIndex(pedalId: ExpressionPedalId): number {
  return pedalId === 'bt' ? 2 : pedalId - 1;
}

function dispatchUiMode(detail: FootswitchUiModeDetail): void {
  if (typeof window === 'undefined') {
    return;
  }
  window.dispatchEvent(new CustomEvent<FootswitchUiModeDetail>(FOOTSWITCH_UI_MODE_EVENT, { detail }));
}

function normaliseKey(value: string): string {
  return String(value || '').trim().toLowerCase();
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

function enabledItems(items: FootswitchNavItem[]): FootswitchNavItem[] {
  return items
    .filter((item) => !item.disabled)
    .sort((left, right) => left.row - right.row || left.col - right.col);
}

function hasExpressionControl(item: FootswitchNavItem | null | undefined): boolean {
  return Boolean(
    item?.onExpressionChange
    || item?.onExpressionPreview
    || item?.onExpressionAudiblePreview
    || item?.onExpressionCommit,
  );
}

function hasFineControl(item: FootswitchNavItem | null | undefined): boolean {
  return Boolean(
    item?.onIncrement ||
    item?.onDecrement ||
    item?.onFineLeft ||
    item?.onFineRight ||
    hasExpressionControl(item),
  );
}

function nearestByDirection(
  items: FootswitchNavItem[],
  current: FootswitchNavItem | null,
  direction: FootswitchDirection,
): FootswitchNavItem | null {
  if (items.length === 0) {
    return null;
  }
  if (!current) {
    return items[0];
  }

  const candidates = items.filter((item) => {
    if (item.id === current.id) {
      return false;
    }
    if (direction === 'left') {
      return item.row === current.row && item.col < current.col;
    }
    if (direction === 'right') {
      return item.row === current.row && item.col > current.col;
    }
    if (direction === 'up') {
      return item.row < current.row;
    }
    return item.row > current.row;
  });

  if (candidates.length === 0) {
    return null;
  }

  return candidates.reduce((best, item) => {
    const rowDelta = Math.abs(item.row - current.row);
    const colDelta = Math.abs(item.col - current.col);
    const bestRowDelta = Math.abs(best.row - current.row);
    const bestColDelta = Math.abs(best.col - current.col);

    if (direction === 'left' || direction === 'right') {
      return colDelta < bestColDelta ? item : best;
    }
    if (rowDelta < bestRowDelta) {
      return item;
    }
    if (rowDelta === bestRowDelta && colDelta < bestColDelta) {
      return item;
    }
    return best;
  }, candidates[0]);
}

function scrollSelectedIntoView(selectedId: string | null): void {
  if (!selectedId || typeof document === 'undefined') {
    return;
  }
  const node = Array.from(document.querySelectorAll('[data-footswitch-nav-id]')).find((entry) => (
    entry instanceof HTMLElement && entry.dataset.footswitchNavId === selectedId
  ));
  if (node instanceof HTMLElement) {
    node.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }
}

function fineLabels(item: FootswitchNavItem | null, expressionPedal: ExpressionPedalId | null): [string, string, string, string, string] {
  return [
    item?.incrementLabel ?? 'Inc',
    item?.decrementLabel ?? 'Dec',
    item?.fineLeftLabel ?? 'Left',
    item?.fineSelectLabel ?? (expressionPedal ? `EXP ${expressionPedalLabel(expressionPedal)}` : 'EXP'),
    item?.fineRightLabel ?? 'Right',
  ];
}

function processExpressionRuntimeValue(
  pedalId: ExpressionPedalId,
  value: number,
  controlConfig: ExpressionControlConfig,
): number | null {
  const config = controlConfig.pedals[expressionPedalConfigIndex(pedalId)];
  return config ? processExpressionValue(value, config) : null;
}

function activeExpressionPedals(controlConfig: ExpressionControlConfig): ExpressionPedalId[] {
  return controlConfig.pedals
    .map((pedal, index) => {
      if (!pedal.enabled) {
        return null;
      }
      return index === 2 ? 'bt' : (index + 1) as ExpressionPedalId;
    })
    .filter((pedal): pedal is ExpressionPedalId => pedal !== null);
}

export function useFootswitchNavigation({
  active: requestedActive = true,
  items,
  initialSelectedId = null,
  defaultToFirstItem = true,
  selectionScope = 'default',
  navigationLabels = NAV_LABELS,
  canHandleKeyDown,
  onNavigate,
  onHoldSelect,
  onTapSelect,
  tapSelectTogglesSelection = false,
  onFineModeChange,
  preserveFineModeOnSelectionScopeChange = false,
}: UseFootswitchNavigationOptions): FootswitchNavigationState {
  const enabled = useContext(FootswitchNavigationEnabled);
  const active = enabled && requestedActive;
  const { alwaysOn, useLaunchpadColors } = useFootswitchHints();
  const availableItems = useMemo(() => enabledItems(items), [items]);
  const [selectedId, setSelectedId] = useState<string | null>(() => (
    initialSelectedId && availableItems.some((item) => item.id === initialSelectedId)
      ? initialSelectedId
      : defaultToFirstItem ? availableItems[0]?.id ?? null : null
  ));
  const [fineMode, setFineModeState] = useState(false);
  const [expressionPedal, setExpressionPedal] = useState<ExpressionPedalId | null>(null);
  const [labelsVisible, setLabelsVisible] = useState(false);
  const labelsTimerRef = useRef<number | null>(null);
  const publishedUiModeRef = useRef(false);
  const itemsRef = useRef(availableItems);
  const selectedIdRef = useRef(selectedId);
  const fineModeRef = useRef(fineMode);
  const expressionPedalRef = useRef(expressionPedal);
  const selectionScopeRef = useRef(selectionScope);
  const repeatTimerRef = useRef<number | null>(null);
  const repeatStartTimerRef = useRef<number | null>(null);
  const expressionConfigRef = useRef<ExpressionControlConfig | null>(null);
  if (expressionConfigRef.current === null) {
    expressionConfigRef.current = loadExpressionControlConfig();
  }
  const expressionPedalsRef = useRef<ExpressionPedalId[]>(
    activeExpressionPedals(expressionConfigRef.current),
  );
  const {
    push: pushBoundedExpression,
    flush: flushBoundedExpression,
  } = useBoundedExpressionControl<ExpressionRuntimeEvent>();

  const selectedItem = useMemo(
    () => availableItems.find((item) => item.id === selectedId) ?? availableItems[0] ?? null,
    [availableItems, selectedId],
  );
  const labels = useMemo(() => (
    fineMode ? fineLabels(selectedItem, expressionPedal) : navigationLabels
  ), [
    expressionPedal,
    fineMode,
    navigationLabels[0],
    navigationLabels[1],
    navigationLabels[2],
    navigationLabels[3],
    navigationLabels[4],
    selectedItem?.decrementLabel,
    selectedItem?.fineLeftLabel,
    selectedItem?.fineRightLabel,
    selectedItem?.fineSelectLabel,
    selectedItem?.incrementLabel,
  ]);

  const showLabels = useCallback(() => {
    setLabelsVisible(true);
    if (labelsTimerRef.current !== null) {
      window.clearTimeout(labelsTimerRef.current);
    }
    labelsTimerRef.current = window.setTimeout(() => {
      labelsTimerRef.current = null;
      setLabelsVisible(false);
    }, 2000);
  }, []);

  const setFineMode = useCallback((nextFineMode: boolean) => {
    fineModeRef.current = nextFineMode;
    setFineModeState(nextFineMode);
    onFineModeChange?.(nextFineMode);
    if (!nextFineMode) {
      expressionPedalRef.current = null;
      setExpressionPedal(null);
    }
  }, [onFineModeChange]);

  const stopRepeat = useCallback(() => {
    if (repeatTimerRef.current !== null) {
      window.clearInterval(repeatTimerRef.current);
      repeatTimerRef.current = null;
    }
    if (repeatStartTimerRef.current !== null) {
      window.clearTimeout(repeatStartTimerRef.current);
      repeatStartTimerRef.current = null;
    }
  }, []);

  // A selection-scope change represents a new surface. Reconcile it before
  // paint so a selection from the prior surface cannot flash on the new one.
  useLayoutEffect(() => {
    itemsRef.current = availableItems;
    if (availableItems.length === 0) {
      selectionScopeRef.current = selectionScope;
      if (selectedIdRef.current !== null) {
        selectedIdRef.current = null;
        setSelectedId(null);
      }
      if (fineModeRef.current || expressionPedalRef.current !== null) {
        setFineMode(false);
      }
      return;
    }
    if (selectionScopeRef.current !== selectionScope) {
      selectionScopeRef.current = selectionScope;
      const nextSelectedId = initialSelectedId && availableItems.some((item) => item.id === initialSelectedId)
        ? initialSelectedId
        : defaultToFirstItem ? availableItems[0].id : null;
      selectedIdRef.current = nextSelectedId;
      setSelectedId(nextSelectedId);
      if (!preserveFineModeOnSelectionScopeChange) {
        setFineMode(false);
      }
      return;
    }
    if (!selectedIdRef.current || !availableItems.some((item) => item.id === selectedIdRef.current)) {
      const fallback = initialSelectedId && availableItems.some((item) => item.id === initialSelectedId)
        ? initialSelectedId
        : defaultToFirstItem ? availableItems[0].id : null;
      if (selectedIdRef.current !== fallback) {
        selectedIdRef.current = fallback;
        setSelectedId(fallback);
        setFineMode(false);
      }
    }
  }, [availableItems, defaultToFirstItem, initialSelectedId, preserveFineModeOnSelectionScopeChange, selectionScope, setFineMode]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    fineModeRef.current = fineMode;
  }, [fineMode]);

  useEffect(() => {
    expressionPedalRef.current = expressionPedal;
  }, [expressionPedal]);

  useEffect(() => {
    scrollSelectedIntoView(selectedId);
  }, [selectedId]);

  useEffect(() => () => {
    if (labelsTimerRef.current !== null) {
      window.clearTimeout(labelsTimerRef.current);
    }
    stopRepeat();
  }, [stopRepeat]);

  useEffect(() => {
    if (!active || availableItems.length === 0) {
      if (publishedUiModeRef.current) {
        publishedUiModeRef.current = false;
        dispatchUiMode({ active: false });
      }
      return;
    }

    const leds = useLaunchpadColors ? LAUNCHPAD_FOOTSWITCH_LEDS : fineMode
      ? FINE_LEDS.map((entry) => (
          entry.led === 4 && expressionPedal
            ? { ...entry, rgb: EXPRESSION_LED_RGB[expressionPedal] }
            : entry
        ))
      : NAV_LEDS;
    publishedUiModeRef.current = true;
    dispatchUiMode({
      active: true,
      fineMode,
      labels,
      leds,
    });
    return () => {
      if (publishedUiModeRef.current) {
        publishedUiModeRef.current = false;
        dispatchUiMode({ active: false });
      }
    };
  }, [active, availableItems.length, expressionPedal, fineMode, labels, useLaunchpadColors]);

  const selectItem = useCallback((item: FootswitchNavItem | null) => {
    if (!item) {
      return;
    }
    item.onSelect?.();
    const shouldEnterFine = item.selectEntersFineMode ?? hasFineControl(item);
    setFineMode(Boolean(shouldEnterFine && hasFineControl(item)));
  }, [setFineMode]);

  const clearSelection = useCallback(() => {
    selectedIdRef.current = null;
    setSelectedId(null);
    setFineMode(false);
  }, [setFineMode]);

  const moveSelection = useCallback((direction: FootswitchDirection, preserveFineMode = false) => {
    const currentItems = itemsRef.current;
    const current = currentItems.find((item) => item.id === selectedIdRef.current) ?? null;
    const navigationResult = onNavigate?.(direction, current);
    if (typeof navigationResult === 'string') {
      const target = currentItems.find((item) => item.id === navigationResult);
      if (target) {
        selectedIdRef.current = target.id;
        setSelectedId(target.id);
      }
      if (!preserveFineMode) {
        setFineMode(false);
      }
      return;
    }
    if (navigationResult) {
      if (!preserveFineMode) {
        setFineMode(false);
      }
      return;
    }
    const next = nearestByDirection(currentItems, current, direction);
    if (!next) {
      return;
    }
    selectedIdRef.current = next.id;
    setSelectedId(next.id);
    if (!preserveFineMode) {
      setFineMode(false);
    }
  }, [onNavigate, setFineMode]);

  const cycleExpressionPedal = useCallback((item: FootswitchNavItem | null) => {
    if (!hasExpressionControl(item)) {
      setExpressionPedal(null);
      expressionPedalRef.current = null;
      return;
    }
    const expressionConfig = loadExpressionControlConfig();
    expressionConfigRef.current = expressionConfig;
    expressionPedalsRef.current = activeExpressionPedals(expressionConfig);
    const pedals = item?.onExpressionPedalChange
      ? expressionPedalsRef.current.filter((pedal) => pedal !== 'bt')
      : expressionPedalsRef.current;
    if (pedals.length === 0) {
      setExpressionPedal(null);
      expressionPedalRef.current = null;
      return;
    }
    const current = item?.onExpressionPedalChange ? item.assignedExpressionPedal ?? null : expressionPedalRef.current;
    const currentIndex = current ? pedals.indexOf(current) : -1;
    const next = currentIndex >= 0 && currentIndex < pedals.length - 1
      ? pedals[currentIndex + 1]
      : currentIndex === pedals.length - 1
        ? null
        : pedals[0];
    expressionPedalRef.current = next;
    setExpressionPedal(next);
    if (next !== 'bt') item?.onExpressionPedalChange?.(next);
  }, []);

  const queueExpressionValue = useCallback((value: number, event: ExpressionRuntimeEvent) => {
    const item = itemsRef.current.find((entry) => entry.id === selectedIdRef.current);
    if (!item || !hasExpressionControl(item)) {
      return;
    }
    const scope = selectionScopeRef.current;
    // A preview or idle commit can fire after the user edits the binding.
    // Resolve its current mapping before writing the held physical value.
    const target = () => {
      if (!item.assignedExpressionPedal || event.pedal === 'bt') return item;
      if (selectionScopeRef.current !== scope) return undefined;
      const current = itemsRef.current.find(entry => entry.id === item.id);
      return current?.assignedExpressionPedal === event.pedal ? current : undefined;
    };
    pushBoundedExpression({
      key: item.id,
      onPreview: item.onExpressionPreview && ((...args) => target()?.onExpressionPreview?.(...args)),
      onAudiblePreview: item.onExpressionAudiblePreview && ((...args) => target()?.onExpressionAudiblePreview?.(...args)),
      onCommit: (finalValue, finalEvent, interaction) => {
        const current = target();
        if (current?.onExpressionCommit) {
          current.onExpressionCommit(finalValue, finalEvent, interaction);
          return;
        }
        current?.onExpressionChange?.(finalValue, finalEvent);
      },
    }, value, event);
  }, [pushBoundedExpression]);

  const runFineSwitch = useCallback((switchId: number) => {
    const item = itemsRef.current.find((entry) => entry.id === selectedIdRef.current) ?? itemsRef.current[0] ?? null;
    if (switchId === 1) {
      item?.onIncrement?.();
    } else if (switchId === 2) {
      item?.onDecrement?.();
    } else if (switchId === 3) {
      if (item?.onFineLeft) {
        item.onFineLeft();
      } else {
        moveSelection('left', true);
      }
    } else if (switchId === 4) {
      if (item?.onFineSelect) {
        item.onFineSelect();
        setFineMode(false);
      } else {
        cycleExpressionPedal(item);
      }
    } else if (switchId === 5) {
      if (item?.onFineRight) {
        item.onFineRight();
      } else {
        moveSelection('right', true);
      }
    }
  }, [cycleExpressionPedal, moveSelection, setFineMode]);

  const startRepeat = useCallback((switchId: number) => {
    if (switchId !== 1 && switchId !== 2) {
      return;
    }
    const item = itemsRef.current.find((entry) => entry.id === selectedIdRef.current) ?? itemsRef.current[0] ?? null;
    if (item?.repeatable === false) {
      return;
    }
    stopRepeat();
    repeatTimerRef.current = window.setInterval(() => {
      if (!fineModeRef.current) {
        stopRepeat();
        return;
      }
      runFineSwitch(switchId);
    }, 90);
  }, [runFineSwitch, stopRepeat]);

  const runSelectSwitch = useCallback(() => {
    const item = itemsRef.current.find((entry) => entry.id === selectedIdRef.current) ?? itemsRef.current[0] ?? null;
    if (fineModeRef.current && tapSelectTogglesSelection) {
      onTapSelect?.(item);
      clearSelection();
      showLabels();
      return;
    }

    if (!fineModeRef.current) {
      if (onTapSelect?.(item)) {
        showLabels();
        return;
      }
      selectItem(item);
      showLabels();
      return;
    }

    runFineSwitch(4);
    showLabels();
  }, [clearSelection, onTapSelect, runFineSwitch, selectItem, showLabels, tapSelectTogglesSelection]);

  useEffect(() => {
    if (!active || availableItems.length === 0) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isReleaseNotesOpen() || event.ctrlKey || event.metaKey || event.altKey || isTextInputTarget(event.target)) {
        return;
      }

      const key = normaliseKey(event.key);
      const switchId = BASE_KEY_TO_SWITCH.get(key);
      const holdSwitchId = HOLD_KEY_TO_SWITCH.get(key);
      if ((!switchId && !holdSwitchId) || canHandleKeyDown?.() === false) {
        return;
      }

      if (event.repeat && !(fineModeRef.current && (switchId === 1 || switchId === 2))) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      const item = itemsRef.current.find((entry) => entry.id === selectedIdRef.current) ?? itemsRef.current[0] ?? null;
      if (holdSwitchId === 4) {
        if (onHoldSelect) {
          onHoldSelect();
          setFineMode(false);
          showLabels();
        }
        return;
      }
      if (!switchId) {
        return;
      }

      if (!fineModeRef.current) {
        if (switchId === 1) {
          moveSelection('up');
        } else if (switchId === 2) {
          moveSelection('down');
        } else if (switchId === 3) {
          moveSelection('left');
        } else if (switchId === 4) {
          runSelectSwitch();
          return;
        } else if (switchId === 5) {
          moveSelection('right');
        }
        showLabels();
        return;
      }

      if (switchId === 4) {
        runSelectSwitch();
        return;
      }

      runFineSwitch(switchId);
      showLabels();
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [
    active,
    availableItems.length,
    canHandleKeyDown,
    cycleExpressionPedal,
    moveSelection,
    onHoldSelect,
    runFineSwitch,
    runSelectSwitch,
    selectItem,
    setFineMode,
    showLabels,
  ]);

  useEffect(() => {
    if (!active || availableItems.length === 0) {
      stopRepeat();
      return;
    }

    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    void connectHoustonApi().then((api) => {
      if (cancelled || !api) {
        return;
      }
      unsubscribe = api.subscribeFootswitchEvents((event) => {
        if (isReleaseNotesOpen()) { stopRepeat(); return; }
        const switchId = Number(event.switchId ?? event.switch);
        if (switchId !== 1 && switchId !== 2) {
          return;
        }
        if (event.pressed) {
          if (!fineModeRef.current) {
            return;
          }
          if (repeatStartTimerRef.current !== null) {
            window.clearTimeout(repeatStartTimerRef.current);
          }
          repeatStartTimerRef.current = window.setTimeout(() => {
            repeatStartTimerRef.current = null;
            if (fineModeRef.current) {
              startRepeat(switchId);
            }
          }, 240);
          return;
        }
        stopRepeat();
      });
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
      stopRepeat();
    };
  }, [active, availableItems.length, startRepeat, stopRepeat]);

  useEffect(() => {
    if (!fineMode || !selectedItem?.onExpressionPedalChange) return;
    const pedal = selectedItem.assignedExpressionPedal ?? null;
    expressionPedalRef.current = pedal;
    setExpressionPedal(pedal);
  }, [fineMode, selectedId, selectedItem?.assignedExpressionPedal, Boolean(selectedItem?.onExpressionPedalChange)]);

  const selectedItemHasExpression = hasExpressionControl(selectedItem);

  useEffect(() => {
    if (!active || !fineMode || !expressionPedal || !selectedItemHasExpression) {
      flushBoundedExpression();
      return;
    }
    expressionConfigRef.current = loadExpressionControlConfig();

    if (expressionPedal === 'bt') {
      const handleMidiExpression = (event: Event) => {
        const detail = (event as CustomEvent<ExpressionRuntimeEvent>).detail;
        if (!detail || detail.pedal !== 'bt') {
          return;
        }
        const processedValue = processExpressionRuntimeValue(
          'bt',
          detail.value,
          expressionConfigRef.current as ExpressionControlConfig,
        );
        if (processedValue === null) {
          return;
        }
        queueExpressionValue(processedValue, detail);
      };
      window.addEventListener(MIDI_EXPRESSION_EVENT, handleMidiExpression);
      return () => {
        window.removeEventListener(MIDI_EXPRESSION_EVENT, handleMidiExpression);
        flushBoundedExpression();
      };
    }

    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    void connectHoustonApi().then((api) => {
      if (cancelled || !api) {
        return;
      }
      unsubscribe = api.subscribeExpressionEvents((event) => {
        if (event.pedal !== expressionPedal) {
          return;
        }
        const processedValue = processExpressionRuntimeValue(
          expressionPedal,
          event.value,
          expressionConfigRef.current as ExpressionControlConfig,
        );
        if (processedValue === null) {
          return;
        }
        queueExpressionValue(processedValue, event);
      });
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
      flushBoundedExpression();
    };
  }, [
    active,
    expressionPedal,
    fineMode,
    flushBoundedExpression,
    queueExpressionValue,
    selectedItem?.id,
    selectedItemHasExpression,
  ]);

  return {
    selectedId,
    fineMode,
    expressionPedal,
    labels,
    labelsVisible: active && availableItems.length > 0 && (labelsVisible || alwaysOn),
    isSelected: (id: string) => selectedId === id,
    clearSelection,
    selectId: (id: string, enterFineMode = false) => {
      const item = itemsRef.current.find((candidate) => candidate.id === id);
      if (!item) {
        return;
      }
      const selectionChanged = selectedIdRef.current !== id;
      selectedIdRef.current = id;
      setSelectedId(id);
      if (enterFineMode) {
        selectItem(item);
      } else if (selectionChanged && fineModeRef.current) {
        // A direct touch/focus selection starts a new control interaction.
        // Do not carry a temporary FS4 expression source over from the
        // previously selected control.
        setFineMode(false);
      }
    },
    setExpressionPedal: (pedal) => {
      const item = itemsRef.current.find((candidate) => candidate.id === selectedIdRef.current) ?? null;
      const next = pedal !== null && !hasExpressionControl(item) ? null : pedal;
      expressionPedalRef.current = next;
      setExpressionPedal(next);
    },
    selectableProps: (id: string) => ({
      'data-footswitch-nav-id': id,
      'data-footswitch-selected': selectedId === id ? true : undefined,
      'data-footswitch-fine': selectedId === id && fineMode ? true : undefined,
    }),
  };
}

export function footswitchValueStep(min: number, max: number, step?: number): number {
  const parsedStep = Math.abs(Number(step));
  if (Number.isFinite(parsedStep) && parsedStep > 0) {
    return parsedStep;
  }
  const span = Math.abs(max - min);
  if (span <= 1) {
    return 0.02;
  }
  if (span <= 10) {
    return 0.1;
  }
  return 1;
}

export function valueFromExpression(value: number, min: number, max: number, step?: number): number {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  const position = Math.max(0, Math.min(127, value)) / 127;
  const raw = low + (high - low) * position;
  const parsedStep = Math.abs(Number(step));
  if (!Number.isFinite(parsedStep) || parsedStep === 0) {
    return Math.max(low, Math.min(high, raw));
  }
  const stepped = low + (Math.round((raw - low) / parsedStep) * parsedStep);
  return Math.max(low, Math.min(high, stepped));
}

export function FootswitchSelectionOverlay({
  selected,
  fineMode,
  expressionPedal,
  persistExpressionBadge = false,
  radius = '1.4rem',
  inset = '-4px',
  zIndex = 90,
  borderWidth = 2,
}: {
  selected: boolean;
  fineMode: boolean;
  expressionPedal?: ExpressionPedalId | null;
  /** Show a saved assignment badge even when this control is not selected. */
  persistExpressionBadge?: boolean;
  radius?: string;
  /** Keeps the selection border inside a clipped container when required. */
  inset?: string;
  /** Allows modal-aware callers to keep the selection treatment below dialogs. */
  zIndex?: number;
  /** Lets compact manager tiles retain a clearly visible selection treatment. */
  borderWidth?: number;
}) {
  if (!selected && !(persistExpressionBadge && expressionPedal)) {
    return null;
  }

  const borderColor = fineMode ? 'var(--app-highlight)' : 'rgba(255,255,255,0.94)';
  const badgeColor = expressionPedal === 1
    ? 'rgb(0, 255, 255)'
    : expressionPedal === 2
      ? 'rgb(128, 0, 255)'
      : expressionPedal === 'bt'
        ? 'rgb(255, 225, 64)'
        : 'var(--app-highlight)';

  return (
    <div
      className="pointer-events-none absolute border-solid"
      data-expression-pedal={expressionPedal ?? undefined}
      data-footswitch-selection-overlay={selected ? 'selected' : 'assignment'}
      style={{
        inset,
        zIndex,
        borderWidth: selected ? borderWidth : 0,
        borderRadius: radius,
        borderColor,
        boxShadow: !selected ? 'none' : fineMode
          ? '0 0 0 1px rgba(255, 149, 0, 0.28), 0 0 24px rgba(255, 149, 0, 0.24)'
          : '0 0 0 1px rgba(255,255,255,0.22), 0 0 18px rgba(255,255,255,0.2)',
      }}
    >
      {expressionPedal ? (
        <div
          className="absolute bottom-1 right-1 flex h-7 min-w-7 items-center justify-center rounded-md px-2 text-[0.78rem] font-black leading-none text-black"
          style={{ backgroundColor: badgeColor }}
        >
          {expressionPedalLabel(expressionPedal)}
        </div>
      ) : null}
    </div>
  );
}

export function FootswitchHintOverlay({
  labels,
  visible,
  fineMode = false,
  expressionPedal = null,
}: {
  labels: [string, string, string, string, string];
  visible: boolean;
  fineMode?: boolean;
  expressionPedal?: ExpressionPedalId | null;
}) {
  const { enabled, useLaunchpadColors } = useFootswitchHints();
  if (!enabled || !visible) return null;

  const leds = useLaunchpadColors ? LAUNCHPAD_FOOTSWITCH_LEDS : fineMode ? FINE_LEDS : NAV_LEDS;
  const indicator = (index: number) => {
    const rgb = !useLaunchpadColors && fineMode && index === 3 && expressionPedal
      ? EXPRESSION_LED_RGB[expressionPedal]
      : leds[index].rgb;
    return <div key={index}>
      <div className="flex h-[30px] w-[min(16vw,160px)] min-w-0 items-center justify-center gap-2 rounded-md bg-white px-2 text-[0.9rem] font-bold text-[#333] shadow-lg">
        <span className="h-3 w-3 shrink-0 rounded-full border border-black/25" style={{ backgroundColor: `rgb(${rgb.join(', ')})` }} />
        <span className="truncate">{labels[index]}</span>
      </div>
    </div>;
  };

  return <div className="pointer-events-none fixed inset-0 z-[260]" aria-hidden="true" data-footswitch-hints>
    <div className="absolute left-0 top-20">{indicator(0)}</div>
    <div className="absolute bottom-[30px] left-0">{indicator(1)}</div>
    <div className="absolute bottom-0 left-0">{indicator(2)}</div>
    <div className="absolute bottom-0 left-1/2 -translate-x-1/2">{indicator(3)}</div>
    <div className="absolute bottom-0 right-0">{indicator(4)}</div>
  </div>;
}

export function FootswitchSelectableShell({
  selected,
  fineMode,
  expressionPedal,
  radius,
  children,
}: {
  selected: boolean;
  fineMode: boolean;
  expressionPedal?: ExpressionPedalId | null;
  radius?: string;
  children: ReactNode;
}) {
  return (
    <div className="relative h-full w-full">
      {children}
      <FootswitchSelectionOverlay
        selected={selected}
        fineMode={fineMode}
        expressionPedal={expressionPedal}
        radius={radius}
      />
    </div>
  );
}
