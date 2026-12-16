import { cabCollections, cabCollectionUpdates } from './cabCollections';
import { useCallback, useEffect, useRef, useState } from 'react';
import { connectHoustonApi, type HoustonApiResponse } from '../../../../lib/houstonApi';
import { normaliseAssetFile, normaliseStageConfig, withAmpStageUpdate, type AmpStageId } from './ampStageConfig';
import type { AmpAssetFile, Pedal } from './types';

type LoopId = 'loop1' | 'loop2';
interface Options {
  amps: Record<LoopId, Pedal | null>;
  runtimeEnabled: boolean;
  contextKey?: string;
  catalogNeeded: boolean;
  previewNamFiles?: AmpAssetFile[];
  previewIrFiles?: AmpAssetFile[];
  createAmp: (loop: LoopId) => Pedal;
  onLocalUpdate: (loop: LoopId, amp: Pedal) => void;
  canChange?: (loop: LoopId, stage: AmpStageId, updates: Record<string, unknown>) => boolean;
  onChange: (loop: LoopId, instanceId: string, stage: AmpStageId, updates: Record<string, unknown>) => Promise<HoustonApiResponse | null | undefined>;
  onEnsure?: (loop: LoopId, stage: AmpStageId, updates: Record<string, unknown>) => Promise<HoustonApiResponse | null | undefined>;
  onRefresh: (loop: LoopId, instanceId: string) => Promise<HoustonApiResponse | null | undefined>;
}

/** UI pending state never writes a runtime preset. The parent owns canonical responses. */
export function useAmpStackController(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const mounted = useRef(true);
  const requests = useRef(new Map<string, symbol>());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const [pending, setPending] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');
  const [namFiles, setNamFiles] = useState<AmpAssetFile[]>(options.previewNamFiles ?? []);
  const [irFiles, setIrFiles] = useState<AmpAssetFile[]>(options.previewIrFiles ?? []);
  const [culledNamPaths, setCulledNamPaths] = useState<string[]>([]);
  const reconciled = useRef(new Set<string>());
  const [loading, setLoading] = useState(false);
  const [catalogStarted, setCatalogStarted] = useState(false);
  const keyFor = (loop: LoopId, stage: AmpStageId) => `${options.contextKey ?? ''}:${loop}:${options.amps[loop]?.instanceId ?? 'new'}:${stage === 'ir' ? 'ir' : 'amp'}`;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; requests.current.clear(); timers.current.forEach(clearTimeout); timers.current.clear(); };
  }, []);
  useEffect(() => { requests.current.clear(); setPending({}); setNotice(''); timers.current.forEach(clearTimeout); timers.current.clear(); }, [options.contextKey]);
  useEffect(() => { if (!options.runtimeEnabled) setNamFiles(options.previewNamFiles ?? []); }, [options.runtimeEnabled, options.previewNamFiles]);
  useEffect(() => { if (!options.runtimeEnabled) setIrFiles(options.previewIrFiles ?? []); }, [options.runtimeEnabled, options.previewIrFiles]);

  const change = useCallback(async (loop: LoopId, stage: AmpStageId, updates: Record<string, unknown>, cardKey = '', confirmedRemoval = false): Promise<boolean> => {
    const current = latest.current;
    if (!confirmedRemoval && current.canChange?.(loop, stage, updates) === false) return false;
    const amp = current.amps[loop];
    const prefix = `${current.contextKey ?? ''}:${loop}:`;
    const key = `${prefix}${amp?.instanceId ?? 'new'}:${stage === 'ir' ? 'ir' : 'amp'}`;
    // First placement locks the wrapper, not just its initially selected stage.
    if (requests.current.has(key) || [...requests.current.keys()].some(entry => entry.startsWith(`${prefix}new:`))
      || (!amp && [...requests.current.keys()].some(entry => entry.startsWith(prefix)))) return false;
    const token = Symbol(key);
    requests.current.set(key, token);
    setPending(prev => ({ ...prev, [key]: cardKey }));
    setNotice('');
    const isCurrent = () => mounted.current && latest.current.contextKey === current.contextKey
      && requests.current.get(key) === token
      && (!amp || latest.current.amps[loop]?.instanceId === amp.instanceId);
    try {
      if (!current.runtimeEnabled) {
        current.onLocalUpdate(loop, withAmpStageUpdate(amp ?? current.createAmp(loop), stage, updates));
        return true;
      }
      const response = amp?.instanceId
        ? await current.onChange(loop, amp.instanceId, stage, updates)
        : await current.onEnsure?.(loop, stage, updates);
      if (!isCurrent()) return false;
      if (!response?.ok) {
        setNotice(response?.ampStageNotice || response?.error || `Houston did not apply the ${stage === 'head' ? 'Amp' : stage.toUpperCase()} change.`);
        return false;
      }
      if (response.ampStageNotice) setNotice(response.ampStageNotice);
      if (response.ampStageCulledNamPath) setNamFiles(files => files.filter(file => file.path !== response.ampStageCulledNamPath));
      if (stage !== 'head') {
        const timer = setTimeout(() => {
          timers.current.delete(timer);
          const target = latest.current.amps[loop];
          if (mounted.current && latest.current.contextKey === current.contextKey && target?.instanceId
            && (!amp || target.instanceId === amp.instanceId) && !requests.current.has(key)) {
            void latest.current.onRefresh(loop, target.instanceId).then(response => {
              if (!mounted.current || latest.current.contextKey !== current.contextKey
                || latest.current.amps[loop]?.instanceId !== target.instanceId) return;
              if (response?.ampStageNotice) setNotice(response.ampStageNotice);
              if (response?.ampStageCulledNamPath) setNamFiles(files => files.filter(file => file.path !== response.ampStageCulledNamPath));
            }).catch(() => undefined);
          }
        }, 180);
        timers.current.add(timer);
      }
      return true;
    } catch (error) {
      if (isCurrent()) setNotice(error instanceof Error ? error.message : 'Unable to apply amp change.');
      return false;
    } finally {
      if (requests.current.get(key) === token) {
        requests.current.delete(key);
        if (mounted.current) setPending(prev => { const next = { ...prev }; delete next[key]; return next; });
      }
    }
  }, []);

  useEffect(() => { if (options.catalogNeeded) setCatalogStarted(true); }, [options.catalogNeeded]);
  useEffect(() => {
    if (!catalogStarted || !options.runtimeEnabled) return;
    let cancelled = false;
    let fetching = false;
    const refresh = async () => {
      if (fetching) return;
      fetching = true;
      setLoading(true);
      try {
        const context = latest.current.contextKey;
        const response = await (await connectHoustonApi())?.getAmpAssetCatalog();
        if (cancelled || !response?.ok || context !== latest.current.contextKey) return;
        setNamFiles((response.ampNamFiles ?? []).map(file => normaliseAssetFile(response.namMode === 'lite' && file.liteCompatible === false
          ? { ...file, name: `${file.name} (no Lite variant)`, loadable: false } : file)).filter((file): file is AmpAssetFile => !!file));
        setIrFiles((response.irFiles ?? []).map(normaliseAssetFile).filter((file): file is AmpAssetFile => !!file));
        reconciled.current.clear();
        setCulledNamPaths(response.culledNamPaths ?? []);
      } catch { if (!cancelled) setNotice('Unable to load amp assets.'); }
      finally { fetching = false; if (!cancelled) setLoading(false); }
    };
    const visible = () => { if (document.visibilityState === 'visible') void refresh(); };
    void refresh();
    window.addEventListener('focus', visible);
    window.addEventListener('houston:amp-assets-changed', visible);
    document.addEventListener('visibilitychange', visible);
    return () => { cancelled = true; window.removeEventListener('focus', visible); window.removeEventListener('houston:amp-assets-changed', visible); document.removeEventListener('visibilitychange', visible); };
  }, [catalogStarted, options.runtimeEnabled, options.contextKey, change]);

  useEffect(() => {
    if (!options.runtimeEnabled || !culledNamPaths.length) return;
    const culled = new Set(culledNamPaths);
    for (const loop of ['loop1', 'loop2'] as const) {
      const amp = options.amps[loop];
      if (!amp) continue;
      const nam = normaliseStageConfig(amp.metadata).nam;
      const a = culled.has(nam.fileA ?? '');
      const b = culled.has(nam.fileB ?? '');
      const key = `${options.contextKey}:${loop}:${amp.instanceId}:${nam.fileA}:${nam.fileB}:${nam.dualMode}`;
      if ((!a && !b) || reconciled.current.has(key)
        || [...requests.current.keys()].some(entry => entry.startsWith(`${options.contextKey ?? ''}:${loop}:`))) continue;
      reconciled.current.add(key);
      void change(loop, 'nam', { ...(a ? { fileA: '' } : {}), ...(b ? { fileB: '' } : {}),
        ...(a || (b && nam.dualMode) ? { enabled: false } : {}) }).then(ok => {
          if (ok && mounted.current) setNotice('A selected NAM file was deleted. Its selection has been cleared.');
        });
    }
  }, [culledNamPaths, pending, options.amps.loop1, options.amps.loop2, options.contextKey, options.runtimeEnabled, change]);

  const rename = useCallback(async (kind: 'nam' | 'ir', file: AmpAssetFile, name: string) => {
    const current = latest.current;
    try {
      let renamed: AmpAssetFile;
      if (current.runtimeEnabled) {
        const response = await (await connectHoustonApi())?.renameAmpAsset(kind, file.path, name);
        if (!response?.ok || !response.asset) { setNotice(response?.error || 'Unable to rename asset.'); return false; }
        const asset = normaliseAssetFile(response.asset);
        if (!asset) return false;
        renamed = asset;
      } else renamed = { ...file, name };
      if (!mounted.current || current.contextKey !== latest.current.contextKey) return false;
      (kind === 'nam' ? setNamFiles : setIrFiles)(files => files.map(entry => entry.path === file.path ? renamed : entry));
      for (const loop of ['loop1', 'loop2'] as const) {
        const amp = latest.current.amps[loop];
        if (!amp || renamed.path === file.path) continue;
        const config = normaliseStageConfig(amp.metadata);
        const updates = kind === 'ir'
          ? (config.ir.cabFile === file.path ? cabCollectionUpdates(cabCollections([renamed])[0], renamed, config.ir.enabled) : {})
          : { ...(config.nam.fileA === file.path ? { fileA: renamed.path } : {}), ...(config.nam.fileB === file.path ? { fileB: renamed.path } : {}) };
        if (Object.keys(updates).length && !await change(loop, kind, updates)) return false;
      }
      return true;
    } catch (error) { if (mounted.current) setNotice(error instanceof Error ? error.message : 'Unable to rename asset.'); return false; }
  }, [change]);
  return { change, rename, notice, namFiles, irFiles, loading,
    busy: (loop: LoopId, stage: AmpStageId) => Object.hasOwn(pending, keyFor(loop, stage)) || Object.keys(pending).some(key => key.startsWith(`${options.contextKey ?? ''}:${loop}:new:`)),
    pendingKey: (loop: LoopId, stage: AmpStageId) => pending[keyFor(loop, stage)],
  };
}
