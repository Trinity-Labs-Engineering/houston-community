import { normaliseLinkedMidiDevices, type LinkedMidiDevice } from './midiLibrary';
/**
 * Overview: This file defines part of the lib/myPedalboardStorage.ts module used by the app UI/runtime.
 */
import { connectHoustonApi, type SaveCallOptions } from "./houstonApi";
import { normaliseHexColor } from "./colorPalettes";

export interface StoredPedalKnob {
  label: string;
  value: number;
}

export interface StoredPedal {
  id: string;
  name: string;
  type: string;
  color: string;
  active?: boolean;
  midiCapable?: boolean;
  midiLibraryId?: string;
  shape?: "rectangle" | "square" | "rounded" | "circle";
  knobs?: StoredPedalKnob[];
}

export interface StoredMyPedalboardState {
  midiDevices?: LinkedMidiDevice[];
  setupComplete?: boolean;
  library: StoredPedal[];
  slots: (StoredPedal | null)[];
  fixedSlots: (StoredPedal | null)[];
  activeBoardId?: string;
  activeBoardName?: string;
  activeBoardRelativePath?: string;
}

export function isPedalboardConfigured(state: StoredMyPedalboardState | null | undefined): boolean {
  return state?.setupComplete
    ?? Boolean(state && (
      [...state.slots, ...state.fixedSlots].some((pedal) => pedal !== null)
      || (state.midiDevices?.length ?? 0) > 0
    ));
}

export type MyPedalboardNumber = 1 | 2 | 3 | 4 | 5;

interface StoredMyPedalboardTab {
  number: MyPedalboardNumber;
  id: string;
  name: string;
  color: string;
  createdAt: string;
  updatedAt: string;
  relativePath: string;
  state: StoredMyPedalboardState;
}

const STORAGE_KEY = "figma-to-qml.my-pedalboard-state";
const BOARD_LIBRARY_STORAGE_KEY = "figma-to-qml.board-library";
const FIXED_PEDALBOARD_TABS_STORAGE_KEY = "figma-to-qml.my-pedalboard-tabs-v1";
const LEGACY_PEDALBOARD_TABS_STORAGE_KEY = "figma-to-qml.my-pedalboard-tabs-v2";
const PEDALBOARD_TABS_STORAGE_KEY = "figma-to-qml.my-pedalboard-tabs-v3";
const ACTIVE_PEDALBOARD_STORAGE_KEY = "figma-to-qml.active-my-pedalboard-tab";
const STORAGE_VERSION_KEY = "figma-to-qml.pedalboard-storage-version";
const PEDALBOARD_STORAGE_VERSION = "2026-08-04-shared-real-pedal-library-v3";
const DEFAULT_PEDAL_COLOR = "#2563EB";
const MY_PEDALBOARD_NUMBERS: readonly MyPedalboardNumber[] = [1, 2, 3, 4, 5];
const MY_PEDALBOARD_COLOR = "#F15025";
const locallyUpdatedPedalboardNumbers = new Set<MyPedalboardNumber>();
const locallyDeletedPedalboardNumbers = new Set<MyPedalboardNumber>();
let migratedFixedTabsToDynamic = false;
export const MY_PEDALBOARD_TABS_CHANGED_EVENT = "houston:my-pedalboard-tabs-changed";

function clearLegacyPedalboardStorage(): void {
  if (typeof window === "undefined" || !window.localStorage) {
    return;
  }

  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(BOARD_LIBRARY_STORAGE_KEY);
    window.localStorage.removeItem(FIXED_PEDALBOARD_TABS_STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_PEDALBOARD_TABS_STORAGE_KEY);
    window.localStorage.removeItem(PEDALBOARD_TABS_STORAGE_KEY);
    window.localStorage.removeItem(ACTIVE_PEDALBOARD_STORAGE_KEY);
    window.localStorage.setItem(STORAGE_VERSION_KEY, PEDALBOARD_STORAGE_VERSION);
  } catch {
    // Intentionally ignore storage cleanup failures.
  }
}

function ensurePedalboardStorageVersion(): void {
  if (typeof window === "undefined" || !window.localStorage) {
    return;
  }

  try {
    const currentVersion = window.localStorage.getItem(STORAGE_VERSION_KEY);
    if (currentVersion === PEDALBOARD_STORAGE_VERSION) {
      return;
    }
  } catch {
    return;
  }

  clearLegacyPedalboardStorage();
}

/**
 * Handle isRecord behavior for this module.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Normalise Knobs.
 */
function normaliseKnobs(source: unknown): StoredPedalKnob[] {
  if (!Array.isArray(source)) {
    return [];
  }

  return source
    .map((entry) => {
      if (!isRecord(entry) || typeof entry.label !== "string") {
        return null;
      }
      const parsed = Number(entry.value);
      if (!Number.isFinite(parsed)) {
        return null;
      }
      return {
        label: entry.label,
        value: parsed,
      };
    })
    .filter((entry): entry is StoredPedalKnob => entry !== null);
}

/**
 * Normalise Pedal.
 */
function normalisePedal(source: unknown): StoredPedal | null {
  if (!isRecord(source)) {
    return null;
  }

  if (
    typeof source.id !== "string" ||
    typeof source.name !== "string" ||
    typeof source.type !== "string" ||
    typeof source.color !== "string"
  ) {
    return null;
  }

  const shape =
    source.shape === "rectangle" ||
    source.shape === "square" ||
    source.shape === "rounded" ||
    source.shape === "circle"
      ? source.shape
      : "rounded";

  return {
    id: source.id,
    name: source.name,
    type: source.type,
    color: normaliseHexColor(source.color, DEFAULT_PEDAL_COLOR),
    active: source.active === true,
    midiCapable: source.midiCapable === true,
    midiLibraryId: typeof source.midiLibraryId === "string" ? source.midiLibraryId : undefined,
    shape,
    knobs: normaliseKnobs(source.knobs),
  };
}

/**
 * Normalise PedalArray.
 */
function normalisePedalArray(source: unknown): StoredPedal[] {
  if (!Array.isArray(source)) {
    return [];
  }
  return source
    .map((entry) => normalisePedal(entry))
    .filter((entry): entry is StoredPedal => entry !== null);
}

/**
 * Normalise SlotArray.
 */
function normaliseSlotArray(source: unknown, slotCount: number): (StoredPedal | null)[] {
  const slots = Array.from({ length: slotCount }, () => null as StoredPedal | null);
  if (!Array.isArray(source)) {
    return slots;
  }

  for (let i = 0; i < slotCount; i += 1) {
    const parsed = normalisePedal(source[i]);
    slots[i] = parsed ?? null;
  }
  return slots;
}

/**
 * Normalise MyPedalboardState.
 */
function normaliseMyPedalboardState(source: unknown): StoredMyPedalboardState | null {
  if (!isRecord(source)) {
    return null;
  }

  const midiDevices = normaliseLinkedMidiDevices(source.midiDevices);
  const slots = normaliseSlotArray(source.slots, 5);
  const fixedSlots = normaliseSlotArray(source.fixedSlots, 2);
  // Boards saved before the guided setup flag existed are already configured
  // when they contain real placements or MIDI assignments. A shared library
  // alone does not configure a newly-created board.
  const setupComplete = typeof source.setupComplete === "boolean"
    ? source.setupComplete
    : [...slots, ...fixedSlots].some((pedal) => pedal !== null) || midiDevices.length > 0;

  return {
    library: normalisePedalArray(source.library),
    midiDevices,
    setupComplete,
    slots,
    fixedSlots,
    ...(typeof source.activeBoardId === "string" && source.activeBoardId.trim()
      ? { activeBoardId: source.activeBoardId.trim() }
      : {}),
    ...(typeof source.activeBoardName === "string" && source.activeBoardName.trim()
      ? { activeBoardName: source.activeBoardName.trim() }
      : {}),
    ...(typeof source.activeBoardRelativePath === "string" && source.activeBoardRelativePath.trim()
      ? { activeBoardRelativePath: source.activeBoardRelativePath.trim() }
      : {}),
  };
}

function normaliseMyPedalboardNumber(value: unknown): MyPedalboardNumber {
  const parsed = Number(value);
  return parsed === 2 || parsed === 3 || parsed === 4 || parsed === 5 ? parsed : 1;
}

function boardIdentity(number: MyPedalboardNumber) {
  return {
    number,
    id: `my-pedalboard-${number}`,
    name: `My Pedalboard ${number}`,
    color: MY_PEDALBOARD_COLOR,
    relativePath: `my-pedalboard-${number}.json`,
  };
}

function emptyMyPedalboardState(library: StoredPedal[] = []): StoredMyPedalboardState {
  return {
    library: [...library],
    setupComplete: false,
    slots: Array.from({ length: 5 }, () => null),
    fixedSlots: Array.from({ length: 2 }, () => null),
  };
}

function createMyPedalboardTab(
  number: MyPedalboardNumber,
  library: StoredPedal[],
): StoredMyPedalboardTab {
  const now = new Date().toISOString();
  return {
    ...boardIdentity(number),
    createdAt: now,
    updatedAt: now,
    state: { ...emptyMyPedalboardState(library), setupComplete: true },
  };
}

function hasPedalboardPlacements(tab: StoredMyPedalboardTab): boolean {
  return [...tab.state.slots, ...tab.state.fixedSlots].some((pedal) => pedal !== null);
}

function stateWithBoardIdentity(
  state: StoredMyPedalboardState,
  number: MyPedalboardNumber,
  boardName?: string,
): StoredMyPedalboardState {
  const identity = boardIdentity(number);
  return {
    ...state,
    activeBoardId: identity.id,
    activeBoardName: boardName?.trim() || identity.name,
    activeBoardRelativePath: identity.relativePath,
  };
}

function sharedLibraryFromStates(states: StoredMyPedalboardState[]): StoredPedal[] {
  const byId = new Map<string, StoredPedal>();
  states.forEach((state) => {
    state.library.forEach((pedal) => byId.set(pedal.id, pedal));
  });
  return Array.from(byId.values());
}

function normaliseMyPedalboardTabs(
  source: unknown,
  legacyState: StoredMyPedalboardState | null = null,
): StoredMyPedalboardTab[] {
  const rawTabs = Array.isArray(source) ? source.filter(isRecord) : [];
  const candidates = rawTabs
    .map((entry, index) => {
      const state = normaliseMyPedalboardState(entry.state);
      if (!state) {
        return null;
      }
      const id = typeof entry.id === "string" ? entry.id.trim() : "";
      const idMatch = id.match(/^my-pedalboard-([1-5])$/);
      const number = normaliseMyPedalboardNumber(idMatch?.[1] ?? entry.number ?? index + 1);
      return { entry, state, number };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  const sharedLibrary = sharedLibraryFromStates(
    candidates.length > 0
      ? candidates.map((candidate) => candidate.state)
      : legacyState
        ? [legacyState]
        : [],
  );
  const now = new Date().toISOString();
  const visibleNumbers: readonly MyPedalboardNumber[] = candidates.length > 0
    ? MY_PEDALBOARD_NUMBERS.filter((number) => (
        candidates.some((candidate) => candidate.number === number)
      ))
    : [1];

  return visibleNumbers.map((number) => {
    const identity = boardIdentity(number);
    const candidate = candidates.find((entry) => entry.number === number);
    const fallbackState = number === 1 && legacyState
      ? legacyState
      : emptyMyPedalboardState(sharedLibrary);
    const state = candidate?.state ?? fallbackState;
    return {
      ...identity,
      name:
        candidate && typeof candidate.entry.name === "string" && candidate.entry.name.trim()
          ? candidate.entry.name.trim().slice(0, 32)
          : identity.name,
      createdAt:
        candidate && typeof candidate.entry.createdAt === "string" && candidate.entry.createdAt.trim()
          ? candidate.entry.createdAt.trim()
          : now,
      updatedAt:
        candidate && typeof candidate.entry.updatedAt === "string" && candidate.entry.updatedAt.trim()
          ? candidate.entry.updatedAt.trim()
          : now,
      state: {
        ...state,
        library: [...sharedLibrary],
      },
    };
  });
}

function readLegacyMyPedalboardState(): StoredMyPedalboardState | null {
  if (typeof window === "undefined" || !window.localStorage) {
    return null;
  }
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    return null;
  }
  try {
    return normaliseMyPedalboardState(JSON.parse(raw));
  } catch {
    return null;
  }
}

function readMyPedalboardTabs(): StoredMyPedalboardTab[] | null {
  if (typeof window === "undefined" || !window.localStorage) {
    return null;
  }
  const currentRaw = window.localStorage.getItem(PEDALBOARD_TABS_STORAGE_KEY);
  const legacyRaw = window.localStorage.getItem(LEGACY_PEDALBOARD_TABS_STORAGE_KEY);
  const fixedRaw = window.localStorage.getItem(FIXED_PEDALBOARD_TABS_STORAGE_KEY);
  const raw = currentRaw ?? legacyRaw ?? fixedRaw;
  if (!raw) {
    return null;
  }
  try {
    const tabs = normaliseMyPedalboardTabs(JSON.parse(raw), readLegacyMyPedalboardState());
    if (!currentRaw && (legacyRaw || fixedRaw)) {
      // Earlier tab releases created multiple boards automatically. Collapse
      // only unused trailing placeholders so populated boards are preserved.
      while (tabs.length > 1 && !hasPedalboardPlacements(tabs[tabs.length - 1])) {
        tabs.pop();
      }
      migratedFixedTabsToDynamic = true;
      persistMyPedalboardTabs(tabs);
    }
    return tabs;
  } catch {
    return null;
  }
}

function persistMyPedalboardTabs(tabs: StoredMyPedalboardTab[]): void {
  if (typeof window === "undefined" || !window.localStorage) {
    return;
  }
  try {
    const previousRaw = window.localStorage.getItem(PEDALBOARD_TABS_STORAGE_KEY);
    const previousNumbers = previousRaw
      ? normaliseMyPedalboardTabs(JSON.parse(previousRaw)).map((tab) => tab.number)
      : [];
    const nextNumbers = tabs.map((tab) => tab.number);
    window.localStorage.setItem(PEDALBOARD_TABS_STORAGE_KEY, JSON.stringify(tabs));
    if (
      previousNumbers.length !== nextNumbers.length
      || previousNumbers.some((number, index) => number !== nextNumbers[index])
    ) {
      window.dispatchEvent(new CustomEvent(MY_PEDALBOARD_TABS_CHANGED_EVENT, {
        detail: { numbers: nextNumbers },
      }));
    }
  } catch {
    // Intentionally ignore write failures (private mode/quota).
  }
}

function updateMyPedalboardTabs(
  state: StoredMyPedalboardState,
  boardNumber: MyPedalboardNumber,
): StoredMyPedalboardTab[] {
  const existing = readMyPedalboardTabs() ?? normaliseMyPedalboardTabs([], readLegacyMyPedalboardState());
  const current = existing.some((tab) => tab.number === boardNumber)
    ? existing
    : [...existing, createMyPedalboardTab(boardNumber, state.library)]
        .sort((left, right) => left.number - right.number);
  const updatedAt = new Date().toISOString();
  return current.map((tab) => ({
    ...tab,
    updatedAt: tab.number === boardNumber ? updatedAt : tab.updatedAt,
    state: tab.number === boardNumber
      ? { ...state, library: [...state.library] }
      : { ...tab.state, library: [...state.library] },
  }));
}

export function loadActiveMyPedalboardNumber(): MyPedalboardNumber {
  if (typeof window === "undefined" || !window.localStorage) {
    return 1;
  }
  return normaliseMyPedalboardNumber(window.localStorage.getItem(ACTIVE_PEDALBOARD_STORAGE_KEY));
}

export function loadMyPedalboardNumbers(): MyPedalboardNumber[] {
  const tabs = readMyPedalboardTabs();
  if (tabs) {
    return tabs.map((tab) => tab.number);
  }
  loadMyPedalboardState(1);
  return readMyPedalboardTabs()?.map((tab) => tab.number) ?? [1];
}

export function loadMyPedalboardNames(): Partial<Record<MyPedalboardNumber, string>> {
  const tabs = readMyPedalboardTabs();
  if (!tabs) {
    loadMyPedalboardState(1);
  }
  return Object.fromEntries(
    (readMyPedalboardTabs() ?? []).map((tab) => [tab.number, tab.name]),
  );
}

export function renameMyPedalboardTab(number: MyPedalboardNumber, name: string): boolean {
  const nextName = name.trim().slice(0, 32);
  if (!nextName) {
    return false;
  }
  const tabs = readMyPedalboardTabs() ?? normaliseMyPedalboardTabs([], readLegacyMyPedalboardState());
  const target = tabs.find((tab) => tab.number === number);
  if (!target) {
    return false;
  }
  const updatedAt = new Date().toISOString();
  const nextTabs = tabs.map((tab) => tab.number === number ? {
    ...tab,
    name: nextName,
    updatedAt,
    state: { ...tab.state, activeBoardName: nextName },
  } : tab);
  const activeState = stateWithBoardIdentity(target.state, number, nextName);
  locallyUpdatedPedalboardNumbers.add(number);
  persistMyPedalboardTabs(nextTabs);
  if (loadActiveMyPedalboardNumber() === number) {
    persistMyPedalboardStateToLocalStorage(activeState);
  }
  void persistMyPedalboardTabsToApi(nextTabs, activeState, { progressIntent: "background" });
  return true;
}

export function setActiveMyPedalboardNumber(number: MyPedalboardNumber): void {
  if (typeof window === "undefined" || !window.localStorage) {
    return;
  }
  const normalisedNumber = normaliseMyPedalboardNumber(number);
  try {
    window.localStorage.setItem(ACTIVE_PEDALBOARD_STORAGE_KEY, String(normalisedNumber));
  } catch {
    return;
  }
  const tabs = readMyPedalboardTabs();
  const activeTab = tabs?.find((tab) => tab.number === normalisedNumber);
  if (activeTab) {
    persistMyPedalboardStateToLocalStorage(stateWithBoardIdentity(activeTab.state, normalisedNumber, activeTab.name));
  }
}

export function addMyPedalboardTab(): MyPedalboardNumber | null {
  const current = readMyPedalboardTabs() ?? normaliseMyPedalboardTabs([], readLegacyMyPedalboardState());
  if (current.length >= MY_PEDALBOARD_NUMBERS.length) {
    return null;
  }
  const number = MY_PEDALBOARD_NUMBERS.find((candidate) => (
    !current.some((tab) => tab.number === candidate)
  ));
  if (!number) {
    return null;
  }
  const sharedLibrary = current[0]?.state.library ?? [];
  const nextTabs = [...current, createMyPedalboardTab(number, sharedLibrary)]
    .sort((left, right) => left.number - right.number);
  const activeTab = nextTabs.find((tab) => tab.number === number)!;
  const activeState = stateWithBoardIdentity(activeTab.state, number, activeTab.name);
  locallyDeletedPedalboardNumbers.delete(number);
  locallyUpdatedPedalboardNumbers.add(number);
  persistMyPedalboardTabs(nextTabs);
  persistMyPedalboardStateToLocalStorage(activeState);
  setActiveMyPedalboardNumber(number);
  void persistMyPedalboardTabsToApi(nextTabs, activeState, { progressIntent: "background" });
  return number;
}

export function removeMyPedalboardTab(number: MyPedalboardNumber): MyPedalboardNumber | null {
  const current = readMyPedalboardTabs() ?? normaliseMyPedalboardTabs([], readLegacyMyPedalboardState());
  if (current.length <= 1) {
    return null;
  }

  const removedIndex = current.findIndex((tab) => tab.number === number);
  if (removedIndex < 0) {
    return null;
  }

  const nextTabs = current.filter((tab) => tab.number !== number);
  const nextActiveTab = nextTabs[Math.min(removedIndex, nextTabs.length - 1)];
  if (!nextActiveTab) {
    return null;
  }

  const nextActiveState = stateWithBoardIdentity(nextActiveTab.state, nextActiveTab.number, nextActiveTab.name);
  locallyUpdatedPedalboardNumbers.delete(number);
  locallyDeletedPedalboardNumbers.add(number);
  persistMyPedalboardTabs(nextTabs);
  persistMyPedalboardStateToLocalStorage(nextActiveState);
  setActiveMyPedalboardNumber(nextActiveTab.number);
  void persistMyPedalboardTabsToApi(nextTabs, nextActiveState, { progressIntent: "background" });
  return nextActiveTab.number;
}

/**
 * Persist MyPedalboardState To LocalStorage.
 */
function persistMyPedalboardStateToLocalStorage(state: StoredMyPedalboardState): void {
  if (typeof window === "undefined" || !window.localStorage) {
    return;
  }

  ensurePedalboardStorageVersion();
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Intentionally ignore write failures (private mode/quota).
  }
}

/**
 * Load MyPedalboardState.
 */
export function loadMyPedalboardState(
  boardNumber: MyPedalboardNumber = loadActiveMyPedalboardNumber(),
): StoredMyPedalboardState | null {
  if (typeof window === "undefined" || !window.localStorage) {
    return null;
  }

  ensurePedalboardStorageVersion();
  const normalisedNumber = normaliseMyPedalboardNumber(boardNumber);
  const legacyState = readLegacyMyPedalboardState();
  const storedTabs = readMyPedalboardTabs();
  const tabs = storedTabs ?? normaliseMyPedalboardTabs([], legacyState);
  if (!storedTabs) {
    persistMyPedalboardTabs(tabs);
  }
  const activeTab = tabs.find((tab) => tab.number === normalisedNumber);
  return activeTab ? stateWithBoardIdentity(activeTab.state, normalisedNumber, activeTab.name) : null;
}

/**
 * Save MyPedalboardState.
 */
export function saveMyPedalboardState(
  state: StoredMyPedalboardState,
  options: SaveCallOptions = {},
  boardNumber: MyPedalboardNumber = loadActiveMyPedalboardNumber(),
): void {
  const normalised = normaliseMyPedalboardState(state);
  if (!normalised) {
    return;
  }

  const normalisedNumber = normaliseMyPedalboardNumber(boardNumber);
  const tabs = updateMyPedalboardTabs(normalised, normalisedNumber);
  const activeTab = tabs.find((tab) => tab.number === normalisedNumber);
  const activeState = stateWithBoardIdentity(normalised, normalisedNumber, activeTab?.name);
  locallyUpdatedPedalboardNumbers.add(normalisedNumber);
  persistMyPedalboardTabs(tabs);
  persistMyPedalboardStateToLocalStorage(activeState);
  setActiveMyPedalboardNumber(normalisedNumber);
  void persistMyPedalboardTabsToApi(tabs, activeState, options);
}

async function persistMyPedalboardTabsToApi(
  tabs: StoredMyPedalboardTab[],
  activeState: StoredMyPedalboardState,
  options: SaveCallOptions,
  reportErrors = false,
): Promise<void> {
  try {
    const api = await connectHoustonApi();
    if (!api) {
      return;
    }
    const responses = await Promise.all([
      api.saveBoardLibrary(tabs, { progressIntent: "background" }),
      api.saveMyPedalboardState(activeState, options),
    ]);
    if (reportErrors) {
      const failed = responses.find((response) => !response.ok);
      if (failed) throw new Error(failed.error || 'Could not save pedalboard');
    }
  } catch (error) {
    if (reportErrors) throw error;
    // Background autosaves retain their local cache if the backend is unavailable.
  }
}

/**
 * Save MyPedalboardState To API.
 */
export async function saveMyPedalboardStateToApi(
  state: StoredMyPedalboardState,
  options: SaveCallOptions = {},
  boardNumber: MyPedalboardNumber = loadActiveMyPedalboardNumber(),
): Promise<void> {
  const normalised = normaliseMyPedalboardState(state);
  if (!normalised) {
    return;
  }
  const normalisedNumber = normaliseMyPedalboardNumber(boardNumber);
  const tabs = updateMyPedalboardTabs(normalised, normalisedNumber);
  const activeState = stateWithBoardIdentity(normalised, normalisedNumber, tabs.find((tab) => tab.number === normalisedNumber)?.name);
  locallyUpdatedPedalboardNumbers.add(normalisedNumber);
  persistMyPedalboardTabs(tabs);
  persistMyPedalboardStateToLocalStorage(activeState);
  await persistMyPedalboardTabsToApi(tabs, activeState, options, true);
}

/**
 * Load MyPedalboardState From API.
 */
export async function loadMyPedalboardStateFromApi(
  boardNumber: MyPedalboardNumber = loadActiveMyPedalboardNumber(),
): Promise<StoredMyPedalboardState | null> {
  try {
    const api = await connectHoustonApi();
    if (!api) {
      return null;
    }

    const normalisedNumber = normaliseMyPedalboardNumber(boardNumber);
    const boardLibraryResponse = await api.loadBoardLibrary();
    const boardLibrary = boardLibraryResponse.ok
      && boardLibraryResponse.exists !== false
      && Array.isArray(boardLibraryResponse.boards)
      ? boardLibraryResponse.boards
      : [];
    let tabs: StoredMyPedalboardTab[];

    if (boardLibrary.length > 0) {
      tabs = normaliseMyPedalboardTabs(boardLibrary, readLegacyMyPedalboardState());
      const localTabs = readMyPedalboardTabs();
      if (
        localTabs
        && migratedFixedTabsToDynamic
        && tabs.length > localTabs.length
        && tabs.slice(localTabs.length).every((tab) => !hasPedalboardPlacements(tab))
      ) {
        tabs = tabs.slice(0, localTabs.length);
      }
      if (
        localTabs
        && (locallyUpdatedPedalboardNumbers.size > 0 || locallyDeletedPedalboardNumbers.size > 0)
      ) {
        const localLibrary = localTabs[0]?.state.library ?? [];
        const availableNumbers = MY_PEDALBOARD_NUMBERS.filter((number) => (
          !locallyDeletedPedalboardNumbers.has(number)
          && (
            tabs.some((entry) => entry.number === number)
            || localTabs.some((entry) => entry.number === number)
          )
        ));
        tabs = availableNumbers.flatMap((number) => {
          const remoteTab = tabs.find((entry) => entry.number === number);
          const localTab = localTabs.find((entry) => entry.number === number);
          const preferredTab = localTab && locallyUpdatedPedalboardNumbers.has(number)
            ? localTab
            : remoteTab ?? localTab;
          return preferredTab ? [{
            ...preferredTab,
            state: {
              ...preferredTab.state,
              library: [...localLibrary],
            },
          }] : [];
        });
      }
    } else {
      const response = await api.loadMyPedalboardState();
      const deviceHasNoPedalboardState = response.ok && response.exists === false;
      const legacyState = response.ok && !deviceHasNoPedalboardState
        ? normaliseMyPedalboardState(response.pedalboardState)
        : null;
      // An explicit missing state comes from a fresh install or factory reset.
      // Do not resurrect a previously configured board from this browser's cache.
      tabs = normaliseMyPedalboardTabs(
        [],
        deviceHasNoPedalboardState ? null : legacyState ?? readLegacyMyPedalboardState(),
      );
    }

    const activeTab = tabs.find((tab) => tab.number === normalisedNumber);
    if (!activeTab) {
      return null;
    }
    const activeState = stateWithBoardIdentity(activeTab.state, normalisedNumber, activeTab.name);
    persistMyPedalboardTabs(tabs);
    persistMyPedalboardStateToLocalStorage(activeState);
    return activeState;
  } catch {
    return null;
  }
}
