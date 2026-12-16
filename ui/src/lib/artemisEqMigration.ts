import legacy from '@pytarix/pedals/legacy-eq.json';
import catalog from '@pytarix/pedals/lib/EQ.json';

const current = catalog.find(p => p.name === 'Artemis EQ')!;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const keyOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
// Match the backend migration before hydration supplies parameter defaults.
export function migrateArtemisEq(source: Record<string, unknown>): Record<string, unknown> {
  const metadata = record(source.metadata) ? source.metadata : {};
  if (source.type === 'amp' || source.effect_type === 'amp' || metadata.amp_stage_config) return source;
  const rawDefs = source.parameter_defs ?? source.parameterDefs ?? metadata.parameter_defs;
  let defs = (Array.isArray(rawDefs) ? rawDefs.filter(record) : []) as Array<Record<string, unknown> & { key?: string; gtx_name?: string; display_name?: string }>;
  const name = String(source.name ?? '').toLowerCase();
  const ids = defs.map(d => String(d.gtx_name ?? '').toLowerCase());
  // Older Artemis presets stored a shape maximum of 2 or 4. Expand the definition
  // before hydration clamps values, retaining parameter keys and saved sound.
  if (name === 'artemis eq' || ids.includes('artemis_eq.b1_frequency')) {
    let changed = false;
    const upgrade = (raw: unknown) => Array.isArray(raw) ? raw.map(def => {
      if (!record(def) || !/^artemis_eq\.b(?:[1-9]|1[0-6])_shape$/.test(String(def.gtx_name))) return def;
      if ((def.max ?? def.max_val) === 7 && (def.max_val ?? def.max) === 7) return def;
      changed = true;
      return { ...def, min: 0, min_val: 0, max: 7, max_val: 7 };
    }) : raw;
    const parameter_defs = upgrade(source.parameter_defs);
    const parameterDefs = upgrade(source.parameterDefs);
    const metadataDefs = upgrade(metadata.parameter_defs);
    return changed ? { ...source,
      ...(parameter_defs !== undefined ? { parameter_defs } : {}),
      ...(parameterDefs !== undefined ? { parameterDefs } : {}),
      metadata: { ...metadata, ...(metadataDefs !== undefined ? { parameter_defs: metadataDefs } : {}) },
    } : source;
  }
  if (!['11-band graphic eq','11-band parametric eq'].includes(name) && !['graphiceq.g1','graphiceq.g2'].every(id => ids.includes(id)) && !['eqs.fs31_25','eqs.fs1k'].every(id => ids.includes(id))) return source;
  const graphic = name === '11-band graphic eq' || ids.some(id => id.startsWith('graphiceq.'));
  if (!defs.length) defs = legacy[graphic ? 0 : 1].pots.map(p => ({ ...p, key: keyOf(p.display_name) }));
  const rawValues = source.parameters ?? source.params;
  const values = (record(rawValues) ? rawValues : {}) as Record<string, number>;
  const value = (id: string, fallback: number) => {
    const def = defs.find(d => d.gtx_name?.toLowerCase() === id.toLowerCase());
    return [def?.key, id, id.split('.').pop()].map(key => key ? values[key] : undefined).find(v => typeof v === 'number' && Number.isFinite(v)) ?? fallback;
  };
  const newDefs = current.pots.map(p => ({ ...p, label: p.display_name, min: p.min_val, max: p.max_val }));
  const parameters: Record<string, number> = Object.fromEntries(newDefs.map(p => [p.key, p.default_value]));
  const frequencies = [31.25,62.5,125,250,500,1000,2000,4000,8000,16000,...(graphic ? [18000] : [])];
  const suffixes = ['31_25','62_5','125','250','500','1k','2k','4k','8k','16k'];
  const assignments = (record(metadata.expression_assignments) ? metadata.expression_assignments : {}) as Record<string, Record<string, unknown>>;
  const nextAssignments: typeof assignments = {};
  frequencies.forEach((frequency, i) => {
    const oldId = graphic ? `graphiceq.g${i+1}` : `eqs.fs${suffixes[i]}`;
    const gain = Math.max(-24, Math.min(24, value(oldId, 0)));
    const q = graphic ? 1 : Math.max(.1, Math.min(18, value(`eqs.Qs${suffixes[i]}`, 1)));
    const prefix = `b${i+1}_`;
    Object.assign(parameters, { [prefix+'enabled']: gain === 0 ? 0 : 1, [prefix+'frequency']: frequency, [prefix+'gain']: gain,
      [prefix+'q']: q, [prefix+'shape']: i === 0 ? 1 : i === frequencies.length-1 ? 2 : 0 });
    const def = defs.find(d => d.gtx_name?.toLowerCase() === oldId.toLowerCase());
    const alias = [def?.key, oldId, oldId.split('.').pop()].find(key => key && assignments[key]);
    if (alias) {
      const assignment = { ...assignments[alias] };
      for (const key of ['minimum','maximum']) if (typeof assignment[key] === 'number') assignment[key] = Math.max(-24, Math.min(24, assignment[key]));
      nextAssignments[prefix+'gain'] = assignment;
      parameters[prefix+'enabled'] = 1;
    }
  });
  return { ...source, id: current.id, name: current.name, parameter_defs: newDefs, parameters,
    metadata: { ...metadata, source_id: current.id, runtime_gtx_prefix: 'artemis_eq', parameter_defs: newDefs,
      expression_assignments: nextAssignments, artemis_eq_migration: { name: source.name, parameters: values, parameter_defs: defs,
        expression_assignments: assignments, response_changed: true } } };
}
