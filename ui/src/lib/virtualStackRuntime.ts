import type { HoustonApi } from './houstonApi';

export interface VirtualStacks {
  primary: unknown[];
  secondary: unknown[];
}

export interface VirtualStackPool {
  primary: unknown[][];
  secondary: unknown[][];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function mergeLegacyVirtualStacks(primaryStack: unknown, fixedStack: unknown): unknown[] {
  return [
    ...(Array.isArray(primaryStack) ? primaryStack : []),
    ...(Array.isArray(fixedStack) ? fixedStack : []),
  ];
}

export function virtualStacksFromPresetPayload(preset: Record<string, unknown>): VirtualStacks {
  const metadata = isRecord(preset.metadata) ? preset.metadata : {};
  const uiState = isRecord(metadata.ui_state) ? metadata.ui_state : {};
  const storedVirtualStacks = isRecord(preset.virtual_stacks) ? preset.virtual_stacks : {};
  return {
    primary: mergeLegacyVirtualStacks(preset.virtual_stack, preset.virtual_stack_fixed),
    secondary: Array.isArray(storedVirtualStacks.secondary)
      ? storedVirtualStacks.secondary
      : Array.isArray(uiState.virtual_loop_2_stack)
        ? uiState.virtual_loop_2_stack
        : [],
  };
}

export function virtualStackPoolFromPresetPayloads(
  presets: Record<string, unknown>[],
): VirtualStackPool {
  const stacks = presets.map(virtualStacksFromPresetPayload);
  return {
    primary: stacks.map((stack) => stack.primary),
    secondary: stacks.map((stack) => stack.secondary),
  };
}

function pathKey(value: string): string {
  return value.trim().replace(/\\/g, '/');
}

export async function loadVirtualStackPool(
  api: HoustonApi,
  presetPaths: string[],
  knownPreset?: { path: string; payload: Record<string, unknown> },
  onPresetLoaded?: (path: string, payload: Record<string, unknown>) => void,
): Promise<VirtualStackPool> {
  const uniquePaths = Array.from(new Map(
    presetPaths
      .filter((path): path is string => typeof path === 'string' && Boolean(path.trim()))
      .map((path) => [pathKey(path), path] as const),
  ).values());
  const knownKey = knownPreset ? pathKey(knownPreset.path) : '';
  const payloads = await Promise.all(uniquePaths.map(async (path) => {
    if (knownPreset && pathKey(path) === knownKey) {
      onPresetLoaded?.(path, knownPreset.payload);
      return knownPreset.payload;
    }
    const response = await api.loadPreset(path);
    if (!response.ok || !isRecord(response.preset)) {
      return null;
    }
    onPresetLoaded?.(path, response.preset);
    return response.preset;
  }));
  return virtualStackPoolFromPresetPayloads(
    payloads.filter((payload): payload is Record<string, unknown> => payload !== null),
  );
}
