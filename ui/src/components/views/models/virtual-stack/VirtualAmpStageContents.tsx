import { ToneBlock } from '../tone3000/ToneBlock';
import { CirclePlus } from 'lucide-react';
import { useState } from 'react';
import { useModifierPreviews } from '../../../../lib/useModifierPreviews';
import { parameterExpressionAssignments } from '../../../../lib/presetExpressionAssignments';
import { isModifierAssignment } from '../../../../lib/parameterModifiers';
import { AMP_PARAMETER_DEFS } from '../../../../lib/presetPedalCatalog';
import { FLAME_THEME_COLOR } from '../../../../lib/themeColorChoices';
import { AmpSvgArtwork } from './AmpSvgArtwork';
import { buildHeadControls, buildRuntimeControls } from './ampStageControls';
import { AMP_STAGE_CONFIG_KEY, normaliseStageConfig, type AmpStageId } from './ampStageConfig';
import { getGTXAmpArtwork } from './gtxAmpArtwork';
import { getGTXAmpModel, gtxAmpControlValue, gtxAmpSelectionFromTubeIndex, normaliseGTXTubeIndex } from './gtxAmpModels';
import { getDefaultPotValue, isTogglePot, normalisePotValue } from './pedalParameterUtils';
import type { Pedal } from './types';
import { selectedNamFolder } from './namAmpFolders';
import { NamAmpPreview } from './NamAmpArtwork';
import { captureToneBands } from './CaptureToneControls';
import { CAB_PLACEHOLDER_ARTWORK, cabArtwork } from './gtxCabModels';
import { ImageWithFallback } from '../ui/ImageWithFallback';
import gtxAmpArtwork from '../../../../assets/amps/GTXAmp.svg';
import tweedAmpArtwork from '../../../../assets/amps/Tweed.svg';
import boutiqueAmpArtwork from '../../../../assets/amps/boutique.svg';
import jtmAmpArtwork from '../../../../assets/amps/jtm.svg';
import americanAmpArtwork from '../../../../assets/amps/american.svg';
import ampKnobArtwork from '../../../../assets/pots/knob.svg';

function ampTubeIndexFromPedal(pedal: Pedal | null): number {
  const config = pedal?.metadata?.[AMP_STAGE_CONFIG_KEY];
  if (!config || typeof config !== 'object' || !('head' in config) || !config.head || typeof config.head !== 'object') {
    return 18;
  }
  const tubeIndex = 'tubeIndex' in config.head ? config.head.tubeIndex : undefined;
  return typeof tubeIndex === 'number' ? tubeIndex : 18;
}

const COMPACT_AMP_POT_ROWS: Record<string, { top: number; start: number; spacing: number }> = {
  'british-head': { top: 58, start: 21, spacing: 8 },
  'studio-preamp': { top: 17.75, start: 10, spacing: 9.5 },
  'vintage-preamp': { top: 17.75, start: 10, spacing: 9.5 },
  'american-combo': { top: 17.5, start: 9.5, spacing: 11.5 },
  'tweed-combo': { top: 16.5, start: 9.5, spacing: 11.5 },
};

const AMP_HEAD_EXCLUDED_PREFIXES = ['nam.', 'mnam.', 'mrtneural.', 'jconv_mono.'];
const AMP_HEAD_HIDDEN_GTX_NAMES = new Set(['amp.wet_dry', 'amp.feed_on_off', 'amp.highgain']);

function ampArtworkForTubeIndex(tubeIndex: number): string {
  const familyId = gtxAmpSelectionFromTubeIndex(normaliseGTXTubeIndex(tubeIndex))?.family.id;
  if (familyId === 'british-head') return jtmAmpArtwork;
  if (familyId === 'studio-preamp' || familyId === 'vintage-preamp') return boutiqueAmpArtwork;
  if (familyId === 'american-combo') return americanAmpArtwork;
  if (familyId === 'tweed-combo') return tweedAmpArtwork;
  return gtxAmpArtwork;
}

function LiveCompactAmpPreview({ amp, tubeIndex, loopId, runtimeEnabled }: {
  amp: Pedal; tubeIndex: number; loopId?: 'loop1' | 'loop2'; runtimeEnabled: boolean;
}) {
  const config = normaliseStageConfig(amp.metadata);
  const controls = getGTXAmpModel(config.head.modelId)
    ? buildHeadControls(amp, config).map(control => ({ key: control.parameterName, value: control.value }))
    : buildRuntimeControls(amp, 'head');
  const [values, setValues] = useState<Record<string, number>>({});
  useModifierPreviews(amp, loopId, controls, (key, value) => {
    setValues(current => current[key] === value ? current : { ...current, [key]: value });
  }, runtimeEnabled);
  const assignments = parameterExpressionAssignments(amp.metadata);
  const parameters = { ...amp.parameters };
  for (const control of controls) {
    const assignment = assignments[control.key];
    if (!runtimeEnabled || !isModifierAssignment(assignment) || !assignment.enabled || values[control.key] === undefined) continue;
    parameters[control.key] = values[control.key];
    if ('gtxName' in control && control.gtxName) parameters[control.gtxName] = values[control.key];
  }
  return <CompactAmpPreview amp={{ ...amp, parameters }} tubeIndex={tubeIndex} />;
}

function CompactAmpPreview({ amp, tubeIndex }: { amp: Pedal; tubeIndex: number }) {
  const head = normaliseStageConfig(amp.metadata).head;
  const model = getGTXAmpModel(head.modelId);
  const artwork = model ? getGTXAmpArtwork(model.id) : undefined;
  if (model && artwork) {
    return (
      <div className="flex h-full w-full items-center" data-virtual-amp-model={model.id}>
        <div className="relative w-full overflow-hidden" style={{ aspectRatio: `${artwork.canvas.width} / ${artwork.canvas.height}` }}>
          <AmpSvgArtwork artwork={artwork} name={model.name}
            values={Object.fromEntries(model.controls.map((control) => [control.id, gtxAmpControlValue(head, control, amp)]))} />
        </div>
      </div>
    );
  }
  const familyId = gtxAmpSelectionFromTubeIndex(normaliseGTXTubeIndex(tubeIndex))?.family.id ?? '';
  const layout = COMPACT_AMP_POT_ROWS[familyId] ?? COMPACT_AMP_POT_ROWS['american-combo'];
  const parameterDefs = amp.parameterDefs?.length ? amp.parameterDefs : AMP_PARAMETER_DEFS ?? [];
  const controls = parameterDefs
    .filter((definition) => {
      const gtxName = String(definition.gtx_name || '').trim();
      return !AMP_HEAD_EXCLUDED_PREFIXES.some((prefix) => gtxName.startsWith(prefix))
        && !AMP_HEAD_HIDDEN_GTX_NAMES.has(gtxName);
    })
    .map((definition) => {
      const min = Number.isFinite(Number(definition.min)) ? Number(definition.min) : 0;
      const max = Number.isFinite(Number(definition.max)) ? Number(definition.max) : 1;
      const fallback = Number.isFinite(Number(definition.default_value))
        ? Number(definition.default_value)
        : getDefaultPotValue(min, max, definition.pot_type, definition.step);
      const parameterValue = definition.gtx_name
        ? amp.parameters?.[definition.gtx_name]
        : undefined;
      const value = normalisePotValue(
        typeof parameterValue === 'number'
          ? parameterValue
          : typeof amp.parameters?.[definition.key] === 'number'
            ? amp.parameters[definition.key]
            : fallback,
        min,
        max,
        definition.pot_type,
        definition.step,
      );
      return { definition, min, max, value };
    });

  // Use the artwork's coordinates for both image and knobs. Object-contain on
  // only the image previously left knobs floating outside the letterboxed amp.
  const width = familyId === 'studio-preamp' || familyId === 'vintage-preamp' ? 1096 : 1067;
  return (
    <svg viewBox={`0 0 ${width} 600`} className="h-full w-full" preserveAspectRatio="xMidYMid meet"
      data-virtual-amp-family={familyId || 'no-valve'} aria-label="Legacy tube amp">
      <image href={ampArtworkForTubeIndex(tubeIndex)} width={width} height={600} data-virtual-amp-artwork="true" />
      {controls.map(({ definition, min, max, value }, index) => {
        const fraction = max === min ? 0 : Math.max(0, Math.min(1, (value - min) / (max - min)));
        const rotation = -135 + Math.round(fraction * 127) / 127 * 270;
        const x = (layout.start + index * layout.spacing) * width / 100;
        const y = layout.top * 6 + 20;
        return <g key={definition.key} transform={`translate(${x} ${y})`}
          data-virtual-amp-knob={definition.key} data-virtual-amp-knob-value={value}>
          {isTogglePot(definition.pot_type)
            ? <circle r="20" fill={value >= min + (max - min) / 2 ? '#ff5a1f' : '#333'} />
            : <image href={ampKnobArtwork} x="-32" y="-32" width="64" height="64" transform={`rotate(${rotation})`} />}
        </g>;
      })}
    </svg>
  );
}

function CompactNamPreview({ amp, slot, showCaptureThumbnail, dual = false }: {
  amp: Pedal; slot: 'fileA' | 'fileB'; showCaptureThumbnail: boolean; dual?: boolean;
}) {
  const { nam } = normaliseStageConfig(amp.metadata);
  const folder = selectedNamFolder(nam, slot);
  const origin = folder?.tone3000;
  const fileName = nam[slot]?.split(/[\\/]/).pop()?.replace(/\.nam$/i, '');
  const name = (dual ? fileName : origin?.title || folder?.name || fileName) || 'NAM';
  const controls = buildRuntimeControls(amp, 'nam');
  const input = controls.find(control => control.gtxName === (slot === 'fileA' ? 'mnam.input' : 'mnam.inputb'));
  const output = controls.find(control => control.gtxName === 'mnam.output');
  return <NamAmpPreview name={name} slot={dual ? (slot === 'fileA' ? 'A' : 'B') : undefined}
    artworkId={origin ? 'tone3000' : folder?.artworkId} origin={showCaptureThumbnail ? origin : undefined}
    input={input} output={output} tones={captureToneBands(amp, slot === 'fileA' ? 'mnam_tone_a_' : 'mnam_tone_b_')} />;
}

export function VirtualAmpStageContents({
  amp,
  stage,
  present,
  enabled,
  loopEnabled,
  loopId,
  runtimeEnabled = false,
  graphicOnly = false,
  showCaptureThumbnail = true,
  showDualNam = false,
  bypassedClassName = 'grayscale opacity-35',
}: {
  amp: Pedal;
  stage: AmpStageId;
  present: boolean;
  enabled: boolean;
  loopEnabled: boolean;
  loopId?: 'loop1' | 'loop2';
  runtimeEnabled?: boolean;
  graphicOnly?: boolean;
  showCaptureThumbnail?: boolean;
  showDualNam?: boolean;
  bypassedClassName?: string;
}) {
  const isCab = stage === 'ir';
  const label = stage === 'head' ? 'Amp' : stage === 'nam' ? 'NAM' : 'Cab';
  const addLabel = isCab ? 'Add Cab' : stage === 'nam' ? 'Add NAM' : 'Add Amp';
  const tubeIndex = ampTubeIndexFromPedal(amp);
  const config = normaliseStageConfig(amp.metadata);
  const cabOrigin = isCab ? config.ir.collection?.tone3000 : undefined;
  return (
    <>
      {present ? (
        <div className={`relative h-full w-full transition-[filter,opacity] group-hover:brightness-110 ${enabled ? '' : bypassedClassName}`}>
          {cabOrigin && showCaptureThumbnail ? <ToneBlock origin={cabOrigin} kind="ir" /> : isCab ? (
            <ImageWithFallback src={cabArtwork(config.ir.modelId || (cabOrigin ? 'tone3000' : config.ir.collection?.artworkId || config.ir.artworkId))}
              fallbackSrc={CAB_PLACEHOLDER_ARTWORK} alt="" aria-hidden="true" className="h-full w-full object-contain" />
          ) : stage === 'nam' ? (
            showDualNam ? <div className="grid h-full grid-rows-2 gap-1">
              {(['fileA', 'fileB'] as const).map(slot => <div key={slot} data-nam-preview-slot={slot} className="min-h-0 min-w-0">
                <CompactNamPreview amp={amp} slot={slot} showCaptureThumbnail={showCaptureThumbnail} dual />
              </div>)}
            </div> : <CompactNamPreview amp={amp} slot={config.nam.fileA ? 'fileA' : 'fileB'} showCaptureThumbnail={showCaptureThumbnail} />
          ) : (
            <LiveCompactAmpPreview amp={amp} tubeIndex={tubeIndex} loopId={loopId} runtimeEnabled={runtimeEnabled} />
          )}
        </div>
      ) : (
        <div className={`flex h-full w-full flex-col items-center justify-center gap-1.5 ${loopEnabled ? 'text-white/78' : 'text-white/40'}`}>
          <CirclePlus className={graphicOnly ? "h-12 w-12" : "h-9 w-9"} style={{ color: graphicOnly && loopEnabled ? FLAME_THEME_COLOR : '#9c9c9c' }} aria-hidden="true" />
          <span className={graphicOnly ? "text-[32px] font-semibold leading-none" : "sr-only"}>{addLabel}</span>
        </div>
      )}
      {present && !cabOrigin && stage !== 'nam' && !graphicOnly ? (
        <span className="pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/70 px-3 py-1 text-[10px] font-black uppercase tracking-[0.16em] text-white/82 backdrop-blur-sm">
          {label}
        </span>
      ) : null}
    </>
  );
}

