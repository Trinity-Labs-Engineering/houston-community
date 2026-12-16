export const PHYSICAL_LOOP_CAPABILITY_PRESENTATION = {
  parallel: {
    color: '#FACC15',
    label: 'Parallel Capable',
  },
  reorderable: {
    color: '#22C55E',
    label: 'Reorderable',
  },
} as const;

export type PhysicalLoopCapability = keyof typeof PHYSICAL_LOOP_CAPABILITY_PRESENTATION;

export const REORDERABLE_LOOP_CAPABILITIES: readonly (readonly PhysicalLoopCapability[])[] = [
  ['parallel', 'reorderable'],
  ['parallel', 'reorderable'],
  ['parallel', 'reorderable'],
  ['reorderable'],
  ['reorderable'],
] as const;

export function physicalLoopCapabilities(loopId: string): readonly PhysicalLoopCapability[] {
  const match = /^L([1-5])$/.exec(loopId.trim().toUpperCase());
  if (!match) {
    return [];
  }
  return REORDERABLE_LOOP_CAPABILITIES[Number.parseInt(match[1], 10) - 1] ?? [];
}
