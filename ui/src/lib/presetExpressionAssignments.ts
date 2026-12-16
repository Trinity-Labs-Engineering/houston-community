import { isModifierAssignment, normaliseModifierAssignment, type ParameterModifierAssignment } from './parameterModifiers';
export type PresetExpressionPedal = 1 | 2;
export const MIDI_CLOCK_SUBDIVISIONS = [.0625, .125, .25, .5, 1, 2, 3, 4, 6, 8, 12] as const;
export type MidiClockSubdivision = typeof MIDI_CLOCK_SUBDIVISIONS[number];

export interface ParameterExpressionPedalAssignment {
  pedal: PresetExpressionPedal;
  minimum?: number;
  maximum?: number;
  inverted?: boolean;
}
export interface ParameterMidiClockAssignment {
  source: 'clock';
  subdivision: MidiClockSubdivision;
}
export type ParameterExpressionAssignment = (ParameterExpressionPedalAssignment | ParameterMidiClockAssignment | ParameterModifierAssignment) & { bypassed?: true };
export type ParameterExpressionAssignments = Record<string, ParameterExpressionAssignment>;
export type AssignmentUpdates = Record<string, ParameterExpressionAssignment | null>;
export type ParameterAssignmentChange = (key: string, assignment: ParameterExpressionAssignment | null, additional?: AssignmentUpdates) => void;
export type MixerExpressionAssignments = Record<string, PresetExpressionPedal>;

export const EXPRESSION_ASSIGNMENTS_METADATA_KEY = 'expression_assignments';

export function normalisePresetExpressionPedal(value: unknown): PresetExpressionPedal | null {
  const token = typeof value === 'string'
    ? value.trim().toUpperCase().replace(/^EXP/, '')
    : value;
  const pedal = Number(token);
  return pedal === 1 || pedal === 2 ? pedal : null;
}

export function normaliseExpressionAssignments(
  source: unknown,
  validKeys?: ReadonlySet<string>,
): Record<string, PresetExpressionPedal> {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return {};
  }
  return Object.entries(source as Record<string, unknown>).reduce<Record<string, PresetExpressionPedal>>(
    (output, [rawKey, rawPedal]) => {
      const key = rawKey.trim();
      const pedal = normalisePresetExpressionPedal(rawPedal);
      if (key && pedal !== null && (!validKeys || validKeys.has(key))) {
        output[key] = pedal;
      }
      return output;
    },
    {},
  );
}

function finiteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') {
    return undefined;
  }
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : undefined;
}

export function isMidiClockSubdivision(value: unknown): value is MidiClockSubdivision {
  return MIDI_CLOCK_SUBDIVISIONS.includes(Number(value) as MidiClockSubdivision);
}

export function isMidiClockAssignment(
  assignment: ParameterExpressionAssignment | null | undefined,
): assignment is ParameterMidiClockAssignment {
  return Boolean(assignment && 'source' in assignment && assignment.source === 'clock');
}

export function expressionAssignmentPedal(
  assignment: ParameterExpressionAssignment | null | undefined,
): PresetExpressionPedal | null {
  return assignment && 'pedal' in assignment ? assignment.pedal : null;
}

export function normaliseParameterExpressionAssignment(
  value: unknown,
): ParameterExpressionAssignment | null {
  const legacyPedal = normalisePresetExpressionPedal(value);
  if (legacyPedal !== null) {
    return { pedal: legacyPedal };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const source = value as Record<string, unknown>;
  const bypass = source.bypassed === true ? { bypassed: true as const } : {};
  if (source.source === 'modifier') {
    const modifier = normaliseModifierAssignment(source);
    return modifier && !modifier.enabled ? { ...modifier, ...bypass } : modifier;
  }
  if (typeof source.source === 'string' && source.source.trim().toLowerCase() === 'clock') {
    const subdivision = Number(source.subdivision ?? source.division ?? 1);
    return {
      ...bypass,
      source: 'clock',
      subdivision: isMidiClockSubdivision(subdivision) ? subdivision : 1,
    };
  }
  const pedal = normalisePresetExpressionPedal(
    source.pedal ?? source.expressionPedal ?? source.source,
  );
  if (pedal === null) {
    return null;
  }
  const minimum = finiteNumber(source.minimum ?? source.min);
  const maximum = finiteNumber(source.maximum ?? source.max);
  const direction = typeof source.direction === 'string' ? source.direction.trim().toLowerCase() : '';
  const inverted = source.inverted === true || direction === 'inverted' || direction === 'reverse';
  return {
    ...bypass,
    pedal,
    ...(minimum === undefined ? {} : { minimum }),
    ...(maximum === undefined ? {} : { maximum }),
    inverted,
  };
}

export function parameterExpressionAssignments(
  metadata: Record<string, unknown> | undefined,
  { includeBypassed = false } = {},
): ParameterExpressionAssignments {
  const source = metadata?.[EXPRESSION_ASSIGNMENTS_METADATA_KEY];
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return {};
  }
  return Object.entries(source as Record<string, unknown>).reduce<ParameterExpressionAssignments>(
    (output, [rawKey, rawAssignment]) => {
      const key = rawKey.trim();
      const assignment = normaliseParameterExpressionAssignment(rawAssignment);
      if (key && assignment && (includeBypassed || !assignment.bypassed || isModifierAssignment(assignment))) {
        output[key] = assignment;
      }
      return output;
    },
    {},
  );
}

export function withParameterExpressionAssignment(
  metadata: Record<string, unknown> | undefined,
  parameter: string,
  value: ParameterExpressionAssignment | PresetExpressionPedal | null,
  additional?: AssignmentUpdates,
): Record<string, unknown> {
  const nextMetadata = { ...(metadata ?? {}) };
  const assignments = parameterExpressionAssignments(metadata, { includeBypassed: true });
  for (const [key, raw] of Object.entries({ ...additional, [parameter]: value })) {
    const assignment = normaliseParameterExpressionAssignment(raw);
    if (assignment) assignments[key] = assignment;
    else delete assignments[key];
  }
  if (Object.keys(assignments).length > 0) {
    nextMetadata[EXPRESSION_ASSIGNMENTS_METADATA_KEY] = assignments;
  } else {
    delete nextMetadata[EXPRESSION_ASSIGNMENTS_METADATA_KEY];
  }
  return nextMetadata;
}

export function parameterExpressionRange(
  assignment: ParameterExpressionAssignment | null | undefined,
  parameterMinimum: number,
  parameterMaximum: number,
): { minimum: number; maximum: number } {
  const low = Math.min(parameterMinimum, parameterMaximum);
  const high = Math.max(parameterMinimum, parameterMaximum);
  const requestedMinimum = assignment && 'minimum' in assignment ? assignment.minimum ?? low : low;
  const requestedMaximum = assignment && 'maximum' in assignment ? assignment.maximum ?? high : high;
  const minimum = Math.max(low, Math.min(high, Math.min(requestedMinimum, requestedMaximum)));
  const maximum = Math.max(low, Math.min(high, Math.max(requestedMinimum, requestedMaximum)));
  return { minimum, maximum };
}

export function expressionAssignmentLabel(pedal: PresetExpressionPedal | null): string {
  return pedal === null ? 'None' : `EXP${pedal}`;
}
