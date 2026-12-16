import rules from '@pytarix/pedals/tempo-control-migrations.json';
import type { PedalParameterDefinition } from '../components/views/models/virtual-stack/types';

type Rule = { gtx_name: string; label: string; min: number; max: number; default_value: number; pot_type: string; conversion: string; legacy_min: number; legacy_max: number };

export function migrateTempoControls(
  definitions: PedalParameterDefinition[] | undefined,
  parameters: Record<string, number> | undefined,
  metadata: Record<string, unknown>,
) {
  const values = { ...parameters };
  const nextMetadata = { ...metadata };
  const assignments = { ...(metadata.expression_assignments as Record<string, unknown> | undefined) };
  let changed = false;
  const parameterDefs = definitions?.map((definition) => {
    let oldId = definition.gtx_name ?? '';
    let rule = (rules as Record<string, Rule>)[oldId];
    // Compact presets omit definitions; use the current template to find old values.
    if (!rule) {
      const legacy = Object.entries(rules).find(([id, candidate]) => candidate.gtx_name === oldId
        && (values[id] !== undefined || values[id.split('.').pop()!] !== undefined));
      if (!legacy) return definition;
      [oldId, rule] = legacy;
    }
    const key = rule.gtx_name.split('.').pop()!;
    changed = true;
    const convert = (value: number) => Math.max(rule.min, Math.min(rule.max,
      rule.conversion === 'depth' ? rule.default_value
        : rule.conversion === 'ms' ? (value > 0 ? 60000 / value : rule.max) : value * 60));
    const aliases = [...new Set([oldId, oldId.split('.').pop()!, ...(definition.gtx_name === oldId ? [definition.key] : [])])];
    const raw = aliases.map((key) => values[key]).find((value) => Number.isFinite(value));
    aliases.forEach((key) => { delete values[key]; });
    values[key] = raw === undefined ? rule.default_value : convert(raw);
    const assignmentKey = aliases.find((key) => assignments[key] !== undefined);
    if (assignmentKey) {
      const original = assignments[assignmentKey];
      aliases.forEach((key) => { delete assignments[key]; });
      let assignment = original;
      if (original && typeof original === 'object' && (!('source' in original) || original.source !== 'clock')) {
        const source = original as { minimum?: number; maximum?: number; inverted?: boolean };
        const a = convert(source.minimum ?? rule.legacy_min);
        const b = convert(source.maximum ?? rule.legacy_max);
        assignment = { ...source, minimum: rule.conversion === 'depth' ? 0 : Math.min(a, b),
          maximum: rule.conversion === 'depth' ? 1 : Math.max(a, b),
          inverted: rule.conversion === 'ms' ? !source.inverted : source.inverted };
      }
      assignments[key] = assignment;
    }
    const { conversion: _conversion, legacy_min: _legacyMin, legacy_max: _legacyMax, ...control } = rule;
    return { ...definition, ...control, key, display_name: rule.label, step: rule.label === 'BPM' ? 1 : 0.01 };
  });
  if (changed) {
    nextMetadata.parameter_defs = parameterDefs;
    if (Object.keys(assignments).length) nextMetadata.expression_assignments = assignments;
  }
  return { parameterDefs, parameters: values, metadata: nextMetadata };
}
