import type { FirmwareRouteState } from './houstonApi';

export type RecorderPresetWarningKind =
  | 'not-enabled'
  | 'no-virtual-loops'
  | 'stereo-routing';

export interface RecorderPresetWarning {
  kind: RecorderPresetWarningKind;
  message: string;
}

function presetLabel(name: string): string {
  return name.trim() || 'current';
}

/**
 * Describe any signal-chain problems which make recorder8's two virtual-loop
 * inputs an inaccurate representation of the active preset.
 */
export function recorderPresetWarnings(
  presetName: string,
  route: FirmwareRouteState | null | undefined,
  virtualOnly = false,
): RecorderPresetWarning[] {
  const label = presetLabel(presetName);
  if (!route?.virtualLoop1Enabled || !route.virtualLoop2Enabled) {
    return [{ kind: 'no-virtual-loops', message: `The ${label} preset needs both virtual loops enabled for stereo looping.` }];
  }
  // Fixed channel identities are essential when switching presets with a loop
  // playing: VL-1 always captures A/left and VL-2 always captures B/right.
  if (route.virtualRoute) {
    if (route.virtualRoute.v1 === 3 && route.virtualRoute.v2 === 6) return [];
    // Legacy virtual-only rigs have no physical effects after their pre slots.
    if (virtualOnly && route.virtualRoute.v1 === 1 && route.virtualRoute.v2 === 4) return [];
  } else if (route.busASlots.at(-1) === 1 && route.busBSlots.at(-1) === 2) {
    return [];
  }
  return [{ kind: 'stereo-routing', message: `Set up the ${label} preset as a looper to place VL-1 at Bus A post and VL-2 at Bus B post.` }];
}

export function recorderEnabledFromPreset(payload: Record<string, unknown> | null | undefined): boolean {
  const metadata = payload?.metadata as Record<string, unknown> | undefined;
  return metadata?.recorder_enabled === true || recorderVirtualOnly(payload);
}

export function recorderVirtualOnly(payload: Record<string, unknown> | null | undefined): boolean {
  const metadata = payload?.metadata as Record<string, unknown> | undefined;
  const ui = metadata?.ui_state as Record<string, unknown> | undefined;
  return (ui?.editor_variant ?? metadata?.editor_variant) === 'virtual-only';
}

export function recorderAccessWarnings(name: string, route: FirmwareRouteState | null | undefined, enabled: boolean, virtualOnly = false): RecorderPresetWarning[] {
  if (!enabled) return [{ kind: 'not-enabled', message: `The ${presetLabel(name)} Preset is not looper enabled. Choose Set up looper to convert it, then save the preset.` }];
  return recorderPresetWarnings(name, route, virtualOnly);
}

export const RECORDER_ROUTING_GUIDANCE =
  'Looper mode keeps VL-1 at Bus A post and VL-2 at Bus B post. Setup routes input 1 through Bus A to OUT L, and input 2 through Bus B to OUT R. Existing pedals and effects are kept.';

export const LOOPER_VIRTUAL_POSITIONS = { 1: 'A-post', 2: 'B-post' } as const;
export const LOOPER_INPUT_ROUTING = { A: 1, B: 2 } as const;
export const LOOPER_OUTPUT_ROUTING = { A: 1, B: 2 } as const;
