import { useEffect, useState } from 'react';
import { connectHoustonApi, type HoustonApi } from './houstonApi';
import { isInlineIr, standaloneNamPedalPrefix } from './standaloneNamPedal';
import { normaliseStageConfig } from '../components/views/models/virtual-stack/ampStageConfig';
import type { Pedal } from '../components/views/models/virtual-stack/types';

export type AmpAssetCatalog = Awaited<ReturnType<HoustonApi['getAmpAssetCatalog']>>;

export function useAmpAssetCatalog(enabled: boolean): AmpAssetCatalog | null {
  const [catalog, setCatalog] = useState<AmpAssetCatalog | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const refresh = () => {
      void connectHoustonApi().then(api => api?.getAmpAssetCatalog()).then(response => {
        if (current && response?.ok) setCatalog(response);
      }).catch(() => undefined);
    };
    refresh();
    window.addEventListener('houston:amp-assets-changed', refresh);
    return () => {
      current = false;
      window.removeEventListener('houston:amp-assets-changed', refresh);
    };
  }, [enabled]);
  return catalog;
}

function namPrefix(pedal: Pedal) {
  const prefix = pedal.metadata?.runtime_gtx_prefix;
  return prefix === 'nam' || prefix === 'snam' ? prefix : standaloneNamPedalPrefix(pedal);
}

export function usesNamProfile(pedal: Pedal): boolean {
  if (pedal.type === 'amp') {
    const nam = normaliseStageConfig(pedal.metadata).nam;
    return Boolean(nam.fileA || nam.fileB);
  }
  return Boolean(namPrefix(pedal) || isInlineIr(pedal));
}

export type NamPedalBypass = 'legacy-effect' | 'no-lite-variant';

export const NAM_PEDAL_BYPASS_MESSAGES: Record<NamPedalBypass, string> = {
  'legacy-effect': 'Second NAM pedals and inline IRs are bypassed in Legacy mode.',
  'no-lite-variant': 'Captures without a compatible Lite variant are bypassed.',
};

export function namCompatibility(catalog: AmpAssetCatalog | null, pedals: Pedal[], amp?: Pedal | null, songAmpBypass = false) {
  const mode = catalog?.namMode ?? 'legacy';
  const bypasses = new Map<string, NamPedalBypass>();
  const warnings = new Set<string>();
  if (!catalog) return { bypasses, warnings };

  const incompatible = new Set(
    [...(catalog.namFiles ?? []), ...(catalog.pedalNamFiles ?? []), ...(catalog.ampNamFiles ?? [])]
      .filter(file => file.liteCompatible === false).map(file => file.path),
  );
  const nam = normaliseStageConfig(amp?.metadata).nam;
  const ampOn = Boolean(amp && amp.enabled !== false && !songAmpBypass && nam.enabled);
  for (const pedal of pedals) {
    const prefix = namPrefix(pedal);
    const path = pedal.metadata?.nam_path;
    let reason: NamPedalBypass | undefined;
    if (prefix && typeof path === 'string' && incompatible.has(path.trim())) reason = 'no-lite-variant';
    else if (mode === 'legacy' && (prefix === 'snam' || isInlineIr(pedal))) reason = 'legacy-effect';
    if (!reason) continue;
    bypasses.set(pedal.instanceId ?? pedal.id, reason);
    warnings.add(NAM_PEDAL_BYPASS_MESSAGES[reason]);
  }

  if (ampOn && mode === 'lite' && (incompatible.has(nam.fileA ?? '') || (nam.dualMode && incompatible.has(nam.fileB ?? '')))) {
    warnings.add(NAM_PEDAL_BYPASS_MESSAGES['no-lite-variant']);
  }
  return { bypasses, warnings };
}
