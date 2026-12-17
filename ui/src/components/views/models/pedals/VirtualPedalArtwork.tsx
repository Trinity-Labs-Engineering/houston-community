import { useState } from 'react';
import namPreview from '../../../../assets/nam-capture-preview.svg';
import irPreview from '../../../../assets/ir-capture-preview.svg';
import toneMark from '../../../../assets/tone3000-mark.svg';
import { ToneBlock, toneOrigin } from '../tone3000/ToneBlock';
import { artemisEqResponsePoints } from '@artemis-os/waveforms';
import { isArtemisEqPedal, readArtemisBands } from '../../../../lib/artemisEqPedal';
import tone3000Wordmark from '../../../../assets/tone3000-wordmark.svg';
import assemblyCatalog from '../../../../assets/artemis-ui-assets/pedal-assemblies/catalog.json';
import type { Pedal, PedalParameterDefinition } from '../virtual-stack/types';
import { standaloneNamArtworkSlug } from '../../../../lib/standaloneNamPedal';
import { pedalPotValueFormatter } from '../../../../lib/potValueDisplay';
import { compressorModelId, compressorModels } from '../../../../lib/compressorModelControls';
import { harmonicTremolo, isHarmonicTremolo, isVirtualCapo, modulationControlIsLogarithmic } from '../../../../lib/modulationControls';
import { isDelayTime, delayMilliseconds } from '../../../../lib/delayControls';
import { controlPosition } from '../../../../lib/controlScale';
import { WahRockerArtwork } from './WahRockerArtwork';
import type { HarmoniserStatus } from '../../../../lib/houstonApi';

// Capture-wave path and layer offsets from the original TONE3000 pedal assembly.
const tone3000Wave = 'M23 147 H35 L42 139 L49 155 L56 137 L63 154 L70 140 L77 151 L84 143 L91 150 L98 140 L105 153 L112 138 L119 154 L126 141 L133 147 H145';

export const VIRTUAL_PEDAL_ASPECT_RATIO = 168 / 220;

type ArtworkControlKind = 'knob' | 'fader';

interface ArtworkControlSpecification {
  slug: string;
  label: string;
  source_param?: string;
  kind?: ArtworkControlKind;
  scale?: 'log';
  x: number;
  y: number;
  size?: number;
  hit_width?: number;
  hit_height?: number;
  travel?: number;
  thumb_width?: number;
  orientation?: 'horizontal' | 'vertical';
}

interface ArtworkConfiguration {
  name: string;
  slug: string;
  prefix: string;
  bypass_center?: [number, number];
  wah_rocker?: string;
  wah_outline?: string;
  controls: ArtworkControlSpecification[];
}

interface CatalogAssembly {
  name: string;
  slug: string;
  prefix?: string;
  controls?: ArtworkControlSpecification[];
}

export interface VirtualPedalControlPlacement {
  parameterKey: string;
  slug: string;
  label: string;
  kind: ArtworkControlKind;
  x: number;
  y: number;
  width: number;
  height: number;
  orientation?: 'horizontal' | 'vertical';
}

interface FocusControl {
  slug: string;
  kind: ArtworkControlKind;
  bounds: [number, number, number, number];
  pivot: [number, number];
  travel: number;
  orientation?: 'horizontal' | 'vertical';
  linkedControl?: string;
  angleMin?: number;
  angleMax?: number;
}

interface FocusManifestEntry {
  canvas: { width: number; height: number };
  controls: FocusControl[];
}

// Small flattened previews keep scrolling and dragging cards inexpensive.
// FocusMode uses separately generated fixed backgrounds and cropped controls.
const ARTWORK_PREVIEWS = import.meta.glob<string>(
  '../../../../assets/artemis-ui-assets/pedal-assemblies/*/exports/*-168.png',
  { eager: true, query: '?url', import: 'default' },
);

const FOCUS_IMAGES = import.meta.glob<string>(
  '../../../../assets/artemis-ui-assets/pedal-focus/*/*.png',
  { eager: true, query: '?url', import: 'default' },
);

const WAH_IMAGES = import.meta.glob<string>(
  '../../../../assets/artemis-ui-assets/pedal-assemblies/*/wah/{base,tread}.svg',
  { eager: true, query: '?url', import: 'default' },
);

const FOCUS_MANIFEST_MODULES = import.meta.glob<Record<string, FocusManifestEntry>>(
  '../../../../assets/artemis-ui-assets/pedal-focus/manifest.json',
  { eager: true, import: 'default' },
);

const CONTROL_MODULES = import.meta.glob<ArtworkConfiguration>(
  '../../../../assets/artemis-ui-assets/pedal-assemblies/*/controls.json',
  { eager: true, import: 'default' },
);

function slugFromAssetPath(path: string): string | null {
  return path.match(/\/pedal-assemblies\/([^/]+)\//)?.[1] ?? null;
}

const artworkPreviewUrls = new Map<string, string>(
  Object.entries(ARTWORK_PREVIEWS).flatMap(([path, url]) => {
    const slug = slugFromAssetPath(path);
    return slug ? [[slug, url]] : [];
  }),
);

const focusManifest = Object.values(FOCUS_MANIFEST_MODULES)[0] ?? {};
const focusImageUrl = (slug: string, file: string) => (
  FOCUS_IMAGES[`../../../../assets/artemis-ui-assets/pedal-focus/${slug}/${file}.png`]
);

const catalogAssemblies = assemblyCatalog.assemblies as CatalogAssembly[];

// catalog.json records source semantics, while controls.json is the generated
// integration contract containing the final on-canvas positions and sizes.
const configurations = new Map<string, ArtworkConfiguration>(
  Object.values(CONTROL_MODULES).map((configuration) => [configuration.slug, configuration]),
);

// The five hand-authored assemblies pre-date controls.json. Their READMEs
// document these exact IDs, pivots, sizes, and source parameters.
const LEGACY_ASSEMBLY_CONFIGURATIONS: ArtworkConfiguration[] = [
  {
    name: 'Tube Screamer',
    slug: 'tube-screamer',
    prefix: 'ts',
    controls: [
      { slug: 'drive', label: 'Drive', source_param: 'ts9sim.drive', x: 46, y: 42, size: 46 },
      { slug: 'tone', label: 'Tone', source_param: 'ts9sim.tone', x: 84, y: 82, size: 38 },
      { slug: 'level', label: 'Level', source_param: 'ts9sim.level', x: 122, y: 42, size: 46 },
    ],
  },
  {
    name: 'Rangemaster',
    slug: 'rangemaster',
    prefix: 'rm',
    controls: [
      { slug: 'boost', label: 'Boost', source_param: 'rangem.Boost', x: 48, y: 82, size: 55 },
      { slug: 'mix', label: 'Dry/Wet', source_param: 'rangem.wet_dry', x: 120, y: 82, size: 55 },
    ],
  },
  {
    name: 'MXR Distortion',
    slug: 'mxr-distortion-plus',
    prefix: 'mxrdp',
    controls: [
      { slug: 'output', label: 'Volume', source_param: 'mxrdis.Volume', x: 48, y: 51, size: 54 },
      { slug: 'distortion', label: 'Drive', source_param: 'mxrdis.drive', x: 120, y: 51, size: 54 },
    ],
  },
  {
    name: 'Foxey Lady',
    slug: 'foxey-lady',
    prefix: 'fx',
    controls: [
      { slug: 'level', label: 'Level', source_param: 'foxeylady.Level', x: 48, y: 70, size: 55 },
      { slug: 'fuzz', label: 'Fuzz', source_param: 'foxeylady.Fuzz', x: 120, y: 70, size: 55 },
    ],
  },
  {
    name: 'Mono Univibe',
    slug: 'univox-univibe',
    prefix: 'uv',
    controls: [
      { slug: 'freq', label: 'BPM', source_param: 'univibe_mono.bpm', x: 37, y: 76, size: 36 },
      { slug: 'width', label: 'Width', source_param: 'univibe_mono.width', x: 84, y: 76, size: 36 },
      { slug: 'depth', label: 'Depth', source_param: 'univibe_mono.depth', x: 131, y: 76, size: 36 },
      { slug: 'feedback', label: 'Feedback', source_param: 'univibe_mono.fb', x: 50, y: 132, size: 40 },
      { slug: 'mix', label: 'Wet/Dry', source_param: 'univibe_mono.wet_dry', x: 118, y: 132, size: 40 },
    ],
  },
];

for (const configuration of LEGACY_ASSEMBLY_CONFIGURATIONS) {
  configurations.set(configuration.slug, configuration);
}

// Code-native compressor panels share the catalogue's exact control order and
// source IDs. All six/seven controls remain visible in focus mode.
for (const model of compressorModels) {
  configurations.set(model.id!, {
    name: model.name, slug: model.id!, prefix: model.id!,
    controls: model.pots.map((pot, index) => ({
      slug: pot.key!, label: pot.display_name.replace(/ \(.*\)$/, ''), source_param: pot.gtx_name,
      x: index === 6 ? 84 : 32 + (index % 3) * 52,
      y: 58 + Math.floor(index / 3) * 52, size: 34,
    })),
  });
}

configurations.set('harmonic_tremolo', {
  name: harmonicTremolo.name, slug: 'harmonic_tremolo', prefix: 'harmonic_tremolo',
  controls: harmonicTremolo.pots.map((pot, index) => ({
    slug: pot.key!, label: pot.display_name.replace(/ \(.*\)$/, ''), source_param: pot.gtx_name,
    x: index < 3 ? 32 + index * 52 : 58 + (index - 3) * 52,
    y: index < 3 ? 65 : 123, size: 34,
  })),
});

function normaliseIdentity(value: string | undefined): string {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

configurations.set('virtual_capo', {
  name: 'Virtual Capo', slug: 'virtual_capo', prefix: 'virtual-capo',
  controls: [{ slug: 'semitone', label: 'Transpose', source_param: 'virtual_capo.semitone', x: 84, y: 96, size: 62 }],
});

const artworkSlugsByName = new Map<string, string>(
  catalogAssemblies.map((assembly) => [
    normaliseIdentity(assembly.name),
    assembly.slug,
  ]),
);

for (const configuration of LEGACY_ASSEMBLY_CONFIGURATIONS) {
  artworkSlugsByName.set(normaliseIdentity(configuration.name), configuration.slug);
}

const ARTWORK_NAME_ALIASES: Record<string, string> = {
  tearchild: 'crybaby',
  wau: 'roland-wah',
  biasfuzz: 'bias-fuzz',
  ehxhogsfoot: 'ehx-hogsfoot',
  flapjack: 'flapjack',
  harmonicpercolatoralternate: 'harmonic-percolator-stock',
  harmonicpercolatorstock: 'harmonic-percolator-stock',
  mousedrive: 'mouse-drive',
  mxrdistortionplus: 'mxr-distortion-plus',
  ocddrive: 'ocd-drive',
  univoxunivibe: 'univox-univibe',
  pitchshift: 'pitch-shifter',
  phase90: 'phase-90',
  kloncentaur: 'klon-centaur',
  yendrive: 'yen-drive',
};

const wahModelSlugs: Record<string, string> = {
  wah1: 'gcb-95', wahgcb95: 'gcb-95', gcb95: 'gcb-95',
  wah2: 'crybaby', wahcrybaby: 'crybaby', crybaby: 'crybaby',
  wah3: 'roland-wah', wahrolandwah: 'roland-wah', rolandwah: 'roland-wah',
  wah4: 'wah', wahwah: 'wah', wah: 'wah',
};

function artworkSlug(pedal: Pedal): string | null {
  if (pedal.id === 'mod-ltvir' || pedal.metadata?.ltvir_path) return 'ltvir';
  if (pedal.id === 'neural-inline-ir' || pedal.metadata?.runtime_gtx_prefix === 'inline_ir') return 'tone3000';
  if (isVirtualCapo(pedal)) return 'virtual_capo';
  if (isHarmonicTremolo(pedal)) return 'harmonic_tremolo';
  if (isArtemisEqPedal(pedal)) return 'artemis-eq';
  const compressor = compressorModelId(pedal);
  if (compressor) return compressor;
  // NAM cards take the capture's name in the drawer and saved stacks. Resolve
  // their processor first, including captures named after another effect.
  const identity = normaliseIdentity(pedal.name);
  const slug = standaloneNamArtworkSlug(pedal)
    ?? wahModelSlugs[normaliseIdentity(String(pedal.metadata?.source_id ?? pedal.id))]
    ?? wahModelSlugs[normaliseIdentity(String(pedal.metadata?.runtime_gtx_prefix ?? pedal.parameterDefs?.[0]?.gtx_name?.split('.')[0] ?? ''))]
    ?? artworkSlugsByName.get(identity) ?? ARTWORK_NAME_ALIASES[identity];
  return slug && artworkPreviewUrls.has(slug) ? slug : null;
}

export function virtualPedalArtworkSlug(pedal: Pedal): string | null {
  return artworkSlug(pedal);
}

export function virtualPedalWahRocker(pedal: Pedal) {
  const slug = artworkSlug(pedal);
  const config = slug ? configurations.get(slug) : undefined;
  if (!slug || !config?.wah_rocker || !focusManifest[slug] || !focusImageUrl(slug, 'background')) return null;
  const path = `../../../../assets/artemis-ui-assets/pedal-assemblies/${slug}/wah`;
  const base = WAH_IMAGES[`${path}/base.svg`];
  const tread = WAH_IMAGES[`${path}/tread.svg`];
  const match = matchControlsToParameters(pedal, config).find(({ control }) => control.slug === config.wah_rocker);
  return base && tread && match ? { base, tread, outline: config.wah_outline, parameter: match.parameter } : null;
}

export function virtualPedalParameterCount(pedal: Pedal): number {
  return pedal.parameterDefs && pedal.parameterDefs.length > 0
    ? pedal.parameterDefs.filter((definition) => !definition.hidden).length
    : Object.keys(pedal.parameters ?? {}).length;
}

function parameterDefinitions(pedal: Pedal): PedalParameterDefinition[] {
  if (pedal.parameterDefs && pedal.parameterDefs.length > 0) {
    return pedal.parameterDefs.filter((definition) => !definition.hidden);
  }
  return Object.keys(pedal.parameters ?? {}).map((key) => ({
    key,
    label: key,
    min: 0,
    max: 1,
  }));
}

function matchControlsToParameters(
  pedal: Pedal,
  configuration: ArtworkConfiguration,
): Array<{ control: ArtworkControlSpecification; parameter: PedalParameterDefinition }> {
  const remainingParameters = new Set(parameterDefinitions(pedal));
  const remainingControls = new Set(configuration.controls);
  const matches: Array<{ control: ArtworkControlSpecification; parameter: PedalParameterDefinition }> = [];
  const addMatch = (control: ArtworkControlSpecification, parameter: PedalParameterDefinition) => {
    matches.push({ control, parameter });
    remainingControls.delete(control);
    remainingParameters.delete(parameter);
  };

  // Source parameter IDs are the strongest contract shared by Houston and the
  // artwork repository. Match those before the more forgiving name fallbacks.
  for (const control of configuration.controls) {
    const source = normaliseIdentity(control.source_param);
    if (!source) continue;
    const parameter = [...remainingParameters].find((candidate) => (
      normaliseIdentity(candidate.gtx_name) === source
    ));
    if (parameter) addMatch(control, parameter);
  }

  for (const control of remainingControls) {
    const controlNames = new Set([normaliseIdentity(control.label), normaliseIdentity(control.slug)]);
    const parameter = [...remainingParameters].find((candidate) => (
      controlNames.has(normaliseIdentity(candidate.label))
      || controlNames.has(normaliseIdentity(candidate.display_name))
      || controlNames.has(normaliseIdentity(candidate.key))
    ));
    if (parameter) addMatch(control, parameter);
  }

  // A handful of upstream processors expose a different semantic list than
  // the visual inventory (documented by the asset repo). Preserve stable
  // order for those unmatched controls so every available parameter moves a
  // real control instead of falling back to generic artwork.
  const unmatchedParameters = [...remainingParameters];
  [...remainingControls].forEach((control, index) => {
    const parameter = unmatchedParameters[index];
    if (parameter) addMatch(control, parameter);
  });

  return matches;
}

export function virtualPedalControlPlacements(pedal: Pedal): VirtualPedalControlPlacement[] {
  const slug = artworkSlug(pedal);
  const configuration = slug ? configurations.get(slug) : undefined;
  if (!configuration) return [];
  return matchControlsToParameters(pedal, configuration).map(({ control, parameter }) => {
    const kind = control.kind ?? 'knob';
    const layer = focusManifest[configuration.slug]?.controls.find((entry) => entry.slug === control.slug);
    const horizontal = kind === 'fader' && control.orientation === 'horizontal';
    const width = kind === 'fader'
      ? horizontal ? (control.travel ?? 52) + (control.thumb_width ?? 8) : Math.max(10, control.thumb_width ?? 8)
      : control.size ?? 36;
    const height = kind === 'fader'
      ? horizontal ? 28 : Math.max(28, control.travel ?? 52)
      : control.size ?? 36;
    return {
      parameterKey: parameter.key,
      slug: control.slug,
      label: parameter.gtx_name?.startsWith('inline_ir.') ? parameter.label : isDelayTime(parameter.gtx_name) ? 'Time (ms)' : parameter.pot_type === 'Tap Pot' ? 'BPM' : control.label,
      kind,
      // Cropped focus layers track the saved artwork, including edits made
      // after controls.json was generated. Keep touch targets on those pivots.
      x: (layer?.pivot[0] ?? control.x) / 168,
      y: (layer?.pivot[1] ?? control.y) / 220,
      width: (control.hit_width ?? width) / 168,
      height: (control.hit_height ?? height) / 220,
      orientation: horizontal ? 'horizontal' : 'vertical',
    };
  });
}

const legacyBypassCenters: Record<string, [number, number]> = {
  harmonic_tremolo: [84, 182],
  'spring-reverb': [84, 195],
  'harmonic-percolator-stock': [84, 191],
  'klon-centaur': [118, 168],
};

export function virtualPedalBypassPlacement(pedal: Pedal) {
  const slug = artworkSlug(pedal);
  if (!slug) return null;
  const center = configurations.get(slug)?.bypass_center ?? legacyBypassCenters[slug]
    ?? (compressorModelId(pedal) ? [136, 174] : null);
  return center ? { x: center[0] / 168, y: center[1] / 220, width: 30 / 168, height: 30 / 220 } : null;
}

const previewPromises = new Map<string, Promise<void>>();

/** Decode the PNG card preview once; unsupported/deferred pedals resolve immediately. */
export function preloadVirtualPedalArtwork(pedal: Pedal): Promise<void> {
  const slug = artworkSlug(pedal);
  const url = slug ? artworkPreviewUrls.get(slug) : undefined;
  if (!url || typeof Image === 'undefined') return Promise.resolve();
  const existing = previewPromises.get(url);
  if (existing) return existing;
  const image = new Image();
  image.src = url;
  const promise = typeof image.decode === 'function'
    ? image.decode().catch(() => undefined)
    : Promise.resolve();
  previewPromises.set(url, promise);
  return promise;
}



function normalisedParameterValue(
  value: number,
  definition: PedalParameterDefinition,
  logarithmic: boolean,
): number {
  const low = Math.min(definition.min, definition.max);
  const high = Math.max(definition.min, definition.max);
  const bounded = Math.max(low, Math.min(high, Number.isFinite(value) ? value : low));
  if (high === low) return 0;
  if (isDelayTime(definition.gtx_name)) {
    return controlPosition(delayMilliseconds(bounded), delayMilliseconds(high), delayMilliseconds(low), true);
  }
  if (logarithmic && low > 0 && bounded > 0) {
    return Math.max(0, Math.min(1, Math.log(bounded / low) / Math.log(high / low)));
  }
  return Math.max(0, Math.min(1, (bounded - low) / (high - low)));
}

function FallbackPedalArtwork({ pedal, interactive = false }: { pedal: Pedal; interactive?: boolean }) {
  return (
    <div
      data-virtual-pedal-fallback="true"
      className="absolute inset-0 flex flex-col items-center overflow-hidden rounded-[inherit] border border-white/20 px-[8%] py-[9%] text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.32),inset_0_-16px_30px_rgba(0,0,0,0.28)]"
      style={{
        background: `linear-gradient(145deg, color-mix(in srgb, ${pedal.color} 88%, white), color-mix(in srgb, ${pedal.color} 72%, black))`,
      }}
    >
      <div className="h-[3%] w-[72%] rounded-full bg-white/22" />
      <div className={`${interactive ? 'absolute inset-x-[8%] top-[62%]' : 'mt-[16%]'} text-[clamp(0.75rem,8cqw,1.35rem)] font-black leading-[1.05] tracking-[0.08em] text-white drop-shadow-md`}>
        {pedal.name}
      </div>
      <div className="mt-auto h-[20%] aspect-square rounded-full border-[0.45rem] border-black/35 bg-gradient-to-br from-zinc-100 to-zinc-500 shadow-lg" />
      <div className="mt-[6%] text-[clamp(0.46rem,4cqw,0.72rem)] font-bold tracking-[0.18em] text-white/70">
        Artemis Virtual Effect
      </div>
    </div>
  );
}

function LayeredPedalArtwork({
  pedal,
  previewParameters,
  loopPreview,
}: {
  pedal: Pedal;
  previewParameters?: Record<string, number>;
  loopPreview: boolean;
}) {
  const slug = artworkSlug(pedal);
  const configuration = slug ? configurations.get(slug) : undefined;
  const manifest = slug ? focusManifest[slug] : undefined;
  const backgroundUrl = slug ? focusImageUrl(slug, 'background') : undefined;
  const matches = configuration ? matchControlsToParameters(pedal, configuration) : [];

  return (
    <div className="absolute inset-0">
      {manifest && backgroundUrl ? (
        <>
          <img src={backgroundUrl} alt="" draggable={false} decoding="async"
            className="absolute inset-0 h-full w-full select-none" />
          {manifest.controls.map((layer) => {
            const match = matches.find(({ control }) => control.slug === (layer.linkedControl ?? layer.slug));
            const layerUrl = slug ? focusImageUrl(slug, layer.slug) : undefined;
            if (!match || !layerUrl) return null;
            const { control, parameter } = match;
            const previewValue = previewParameters?.[parameter.key];
            const value = previewValue ?? pedal.parameters?.[parameter.key]
              ?? parameter.default_value
              ?? parameter.min;
            const position = normalisedParameterValue(value, parameter, control.scale === 'log' || modulationControlIsLogarithmic(parameter.gtx_name));
            const [left, top, right, bottom] = layer.bounds;
            const width = right - left;
            const height = bottom - top;
            const transform = layer.kind === 'fader'
              ? layer.orientation === 'horizontal'
                ? `translateX(${((position - 0.5) * layer.travel / width) * 100}%)`
                : `translateY(${((0.5 - position) * layer.travel / height) * 100}%)`
              : `rotate(${(layer.angleMin ?? -135) + (position * ((layer.angleMax ?? 135) - (layer.angleMin ?? -135)))}deg)`;
            return <img key={layer.slug} src={layerUrl} alt="" draggable={false} decoding="async"
              data-pedal-control-layer={layer.slug} className="absolute block select-none"
              style={{
                left: `${(left / manifest.canvas.width) * 100}%`,
                top: `${(top / manifest.canvas.height) * 100}%`,
                width: `${(width / manifest.canvas.width) * 100}%`,
                height: `${(height / manifest.canvas.height) * 100}%`,
                transform,
                transformOrigin: `${((layer.pivot[0] - left) / width) * 100}% ${((layer.pivot[1] - top) / height) * 100}%`,
                willChange: !loopPreview || previewValue !== undefined ? 'transform' : undefined,
              }} />;
          })}
          {matches.map(({ control, parameter }) => {
            if (!/^(dual_harmoniser|harmoniser)\./.test(parameter.gtx_name ?? '')) return null;
            const formatter = pedalPotValueFormatter(pedal, { ...parameter, label: parameter.display_name || parameter.label || control.label });
            const value = previewParameters?.[parameter.key]
              ?? pedal.parameters?.[parameter.key]
              ?? parameter.default_value
              ?? parameter.min;
            return <span key={`${control.slug}-value`} className="absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-sans font-bold leading-none text-white"
              style={{ left: `${(control.x / 168) * 100}%`, top: `${(control.y / 220) * 100}%`, fontSize: '2.08cqw' }}>
              {formatter(value)}
            </span>;
          })}
        </>
      ) : slug && artworkPreviewUrls.get(slug) ? (
        <img
          src={artworkPreviewUrls.get(slug)}
          alt=""
          draggable={false}
          className="absolute inset-0 h-full w-full select-none"
        />
      ) : (
        <FallbackPedalArtwork pedal={pedal} interactive />
      )}
    </div>
  );
}

function ArtemisEqArtwork({ pedal }: { pedal: Pedal }) {
  const response = artemisEqResponsePoints(readArtemisBands(pedal), 48000, 100);
  const path = response.map(({ hz, db },i) => `${i ? 'L' : 'M'} ${12+Math.log10(hz/20)*48} ${112-Math.max(-24,Math.min(24,db))*1.4}`).join(' ');
  return <svg viewBox="0 0 168 220" className="h-full w-full" aria-label="Artemis EQ pedal">
    <rect x="2" y="2" width="164" height="216" rx="16" fill="#111827" stroke="#7c3aed" strokeWidth="3" />
    <text x="84" y="31" textAnchor="middle" fill="#c4b5fd" fontFamily="sans-serif" fontSize="13" fontWeight="700" letterSpacing="3">ARTEMIS</text>
    <text x="84" y="59" textAnchor="middle" fill="white" fontFamily="sans-serif" fontSize="26" fontWeight="800">EQ</text>
    <rect x="11" y="74" width="146" height="78" rx="6" fill="#020617" stroke="#334155" />
    {[36,60,84,108,132].map(x => <line key={x} x1={x} x2={x} y1="78" y2="148" stroke="#1e293b" />)}
    <line x1="12" x2="156" y1="112" y2="112" stroke="#475569" />
    <path d={path} fill="none" stroke="#fbbf24" strokeWidth="2.5" />
    <circle cx="84" cy="183" r="16" fill="#94a3b8" stroke="#334155" strokeWidth="5" />
    <circle cx="84" cy="183" r="9" fill="#cbd5e1" />
    <circle cx="125" cy="183" r="4" fill={pedal.enabled === false ? '#475569' : '#67e8f9'} />
  </svg>;
}

function CompressorModelArtwork({ pedal, previewParameters }: { pedal: Pedal; previewParameters?: Record<string, number> }) {
  const model = compressorModelId(pedal)!;
  const configuration = configurations.get(model)!;
  const opto = model === 'opto_compressor';
  const accent = opto ? '#815b2b' : model === 'fet_compressor' ? '#fbbf24' : '#7dd3fc';
  const ink = opto ? '#302b24' : '#f1f5f9';
  return <svg viewBox="0 0 168 220" className="h-full w-full" aria-label={`${pedal.name} pedal`}>
    <rect x="2" y="2" width="164" height="216" rx="14" fill={opto ? '#e4d7bd' : '#19212d'} stroke={accent} strokeWidth="3" />
    <text x="84" y="22" textAnchor="middle" fill={ink} fontFamily="sans-serif" fontSize="12" fontWeight="800">{configuration.name.toUpperCase()}</text>
    <text x="84" y="34" textAnchor="middle" fill={accent} fontFamily="sans-serif" fontSize="6" letterSpacing="2">{opto ? 'SMOOTH OPTICAL' : model === 'fet_compressor' ? 'FAST FEEDBACK' : 'CLEAN DYNAMICS'}</text>
    {matchControlsToParameters(pedal, configuration).map(({control, parameter}) => {
      const value = previewParameters?.[parameter.key] ?? pedal.parameters?.[parameter.key] ?? parameter.default_value ?? parameter.min;
      const angle = -135 + 270 * normalisedParameterValue(value, parameter, false);
      return <g key={control.slug}>
        <circle cx={control.x} cy={control.y} r="17" fill="#0b1019" stroke={accent} strokeWidth="1.2" />
        <g data-pedal-control-layer={control.slug} transform={`rotate(${angle} ${control.x} ${control.y})`}>
          <circle cx={control.x} cy={control.y} r="13" fill="#303b4a" stroke="#536174" />
          <line x1={control.x} x2={control.x} y1={control.y-4} y2={control.y-13} stroke="#f8fafc" strokeWidth="2.5" strokeLinecap="round" />
        </g>
        <text x={control.x} y={control.y+26} textAnchor="middle" fill={ink} fontFamily="sans-serif" fontSize="6.5" fontWeight="700">{control.label.toUpperCase()}</text>
      </g>;
    })}
    <circle cx="136" cy="174" r="13" fill="#94a3b8" stroke="#475569" strokeWidth="3" />
    <circle cx="136" cy="174" r="7" fill="#e2e8f0" />
    <circle cx="136" cy="150" r="3" fill={pedal.enabled === false ? '#475569' : '#4ade80'} />
    <text x="84" y="209" textAnchor="middle" fill={accent} fontFamily="sans-serif" fontSize="8" fontWeight="700" letterSpacing="3">ARTEMIS</text>
  </svg>;
}

function HarmonicTremoloArtwork({ pedal, previewParameters }: { pedal: Pedal; previewParameters?: Record<string, number> }) {
  const configuration = configurations.get('harmonic_tremolo')!;
  return <svg viewBox="0 0 168 220" className="h-full w-full" aria-label="Harmonic Tremolo pedal">
    <rect x="2" y="2" width="164" height="216" rx="14" fill="#253c40" stroke="#d3b989" strokeWidth="3" />
    <text x="84" y="22" textAnchor="middle" fill="#f4e5c5" fontFamily="sans-serif" fontSize="12" fontWeight="800" letterSpacing="1">HARMONIC</text>
    <text x="84" y="36" textAnchor="middle" fill="#d3b989" fontFamily="sans-serif" fontSize="8" letterSpacing="3">TREMOLO</text>
    {matchControlsToParameters(pedal, configuration).map(({ control, parameter }) => {
      const value = previewParameters?.[parameter.key] ?? pedal.parameters?.[parameter.key] ?? parameter.default_value ?? parameter.min;
      const angle = -135 + 270 * normalisedParameterValue(value, parameter, modulationControlIsLogarithmic(parameter.gtx_name));
      return <g key={control.slug}>
        <circle cx={control.x} cy={control.y} r="17" fill="#14272b" stroke="#d3b989" strokeWidth="1.2" />
        <g data-pedal-control-layer={control.slug} transform={`rotate(${angle} ${control.x} ${control.y})`}>
          <circle cx={control.x} cy={control.y} r="13" fill="#e4d4b5" stroke="#a99572" />
          <line x1={control.x} x2={control.x} y1={control.y-4} y2={control.y-13} stroke="#253c40" strokeWidth="2.5" strokeLinecap="round" />
        </g>
        <text x={control.x} y={control.y+26} textAnchor="middle" fill="#f4e5c5" fontFamily="sans-serif" fontSize="6.5" fontWeight="700">{control.label.toUpperCase()}</text>
      </g>;
    })}
    <path d="M18 174 Q34 152 50 174 T82 174 M86 174 Q102 196 118 174 T150 174" fill="none" stroke="#73aaa3" strokeWidth="1.5" />
    <circle cx="84" cy="182" r="14" fill="#94a3b8" stroke="#152b2e" strokeWidth="3" />
    <circle cx="84" cy="182" r="8" fill="#e2e8f0" />
    <circle cx="84" cy="159" r="3" fill={pedal.enabled === false ? '#475569' : '#b2ebd0'} />
    <text x="84" y="209" textAnchor="middle" fill="#d3b989" fontFamily="sans-serif" fontSize="8" fontWeight="700" letterSpacing="3">ARTEMIS</text>
  </svg>;
}

function VirtualCapoArtwork({ pedal, previewParameters }: { pedal: Pedal; previewParameters?: Record<string, number> }) {
  const definition = pedal.parameterDefs?.find(parameter => parameter.gtx_name === 'virtual_capo.semitone');
  const value = Math.round(previewParameters?.[definition?.key ?? 'semitone']
    ?? pedal.parameters?.[definition?.key ?? 'semitone'] ?? 2);
  const angle = Math.max(-12, Math.min(12, value)) * 11.25;
  return <svg viewBox="0 0 168 220" className="h-full w-full" aria-label="Virtual Capo pedal">
    <rect x="2" y="2" width="164" height="216" rx="16" fill="#183f3d" stroke="#a3b6a3" strokeWidth="3" />
    <rect x="7" y="7" width="154" height="206" rx="12" fill="none" stroke="#71928a" strokeWidth=".7" />
    <text x="84" y="26" textAnchor="middle" fill="#d8cba7" fontFamily="sans-serif" fontSize="9" fontWeight="700" letterSpacing="4">VIRTUAL</text>
    <text x="84" y="52" textAnchor="middle" fill="#f1e8cf" fontFamily="sans-serif" fontSize="25" fontWeight="800" letterSpacing="2">CAPO</text>
    {[-12, -6, 0, 6, 12].map(tick => <line key={tick} x1="84" x2="84" y1="58" y2="61" stroke="#d8cba7" strokeWidth="1.5" transform={`rotate(${tick * 11.25} 84 96)`} />)}
    <circle cx="84" cy="96" r="32" fill="#0b2424" stroke="#b4bd9e" strokeWidth="1.5" />
    <g data-pedal-control-layer="semitone" transform={`rotate(${angle} 84 96)`}>
      <circle cx="84" cy="96" r="27" fill="#263b3a" stroke="#72857a" strokeWidth="2" />
      <line x1="84" x2="84" y1="72" y2="80" stroke="#f1e8cf" strokeWidth="3" strokeLinecap="round" />
    </g>
    <text x="84" y="102" textAnchor="middle" fill="#f1e8cf" fontFamily="sans-serif" fontSize="16" fontWeight="700">{value > 0 ? '+' : ''}{value}</text>
    <text x="84" y="143" textAnchor="middle" fill="#e2d9be" fontFamily="sans-serif" fontSize="7" fontWeight="700" letterSpacing="1">TRANSPOSE · SEMITONES</text>
    {[54, 66, 78, 90, 102, 114].map(x => <line key={x} x1={x} x2={x} y1="151" y2="169" stroke="#71928a" strokeWidth=".8" />)}
    <rect x="49" y="156" width="70" height="5" rx="2.5" fill="#b4bd9e" />
    <circle cx="84" cy="185" r="13" fill="#a3b6b0" stroke="#102c2c" strokeWidth="3" />
    <circle cx="84" cy="185" r="8" fill="#e2e8df" />
    <circle cx="119" cy="185" r="3" fill={pedal.enabled === false ? '#475569' : '#b7ebbc'} />
    <text x="84" y="208" textAnchor="middle" fill="#d8cba7" fontFamily="sans-serif" fontSize="7" fontWeight="700" letterSpacing="3">ARTEMIS</text>
  </svg>;
}

export function VirtualPedalArtwork({
  pedal,
  bypassed = false,
  bypassedOpacity = 0.5,
  bypassedFilter = 'grayscale(0.38) blur(0.7px)',
  interactive = false,
  previewParameters,
  className = '',
  showName = false,
  showToneBlock = true,
  loopPreview = false,
  wahControls = false,
  trackingStatus,
}: {
  pedal: Pedal;
  bypassed?: boolean;
  bypassedOpacity?: number;
  bypassedFilter?: string;
  interactive?: boolean;
  previewParameters?: Record<string, number>;
  className?: string;
  showName?: boolean;
  showToneBlock?: boolean;
  loopPreview?: boolean;
  wahControls?: boolean;
  compactName?: boolean;
  trackingStatus?: HarmoniserStatus | null;
}) {
  const origin = toneOrigin(pedal.metadata?.tone3000);
  const [failedImage, setFailedImage] = useState<string>();
  const hasImage = Boolean(origin?.image && failedImage !== origin.image);
  if (artworkSlug(pedal) === 'ltvir') return (
    <div data-virtual-pedal-renderer="ltvir" className={`pointer-events-none relative overflow-hidden rounded-[inherit] ${className}`}
      style={{ backgroundColor: '#392b50', color: '#fff', containerType: 'inline-size', opacity: bypassed ? bypassedOpacity : 1 }}>
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 168 220" aria-hidden="true">
        <rect x="4" y="4" width="160" height="212" rx="12" fill="none" stroke="#a996cc" />
        {!interactive && <path d="M18 57 Q34 9 51 57 T84 57 T117 57 T150 57" stroke="#f2daff" fill="none" strokeWidth="4" />}
        <circle cx="84" cy="177" r="20" fill="#242127" stroke="#cec8d5" strokeWidth="5" />
        <circle cx="84" cy="177" r="12" fill="#827994" />
        <circle cx="84" cy="139" r="4" fill={bypassed ? '#282331' : '#ff7755'} />
      </svg>
      <strong className="absolute inset-x-[7%] top-[43%] line-clamp-2 break-words text-center text-[9cqw] leading-tight">{pedal.name}</strong>
    </div>
  );
  const inlineIr = pedal.metadata?.runtime_gtx_prefix === 'inline_ir' || pedal.id === 'neural-inline-ir';
  // Library files can retain their download source even when the tone record or photo is missing.
  const metadata = pedal.metadata;
  const source = inlineIr ? metadata?.ir_source : metadata?.nam_source;
  const importOrigin = inlineIr ? metadata?.ir_import_origin : metadata?.nam_import_origin;
  const collectionId = inlineIr ? metadata?.ir_collection_id : metadata?.nam_collection_id;
  const captureFace = loopPreview && (Boolean(origin) || source === 't3k' || importOrigin === 'api'
    || (source == null && typeof collectionId === 'string' && collectionId.startsWith('tone3000:')));
  const fallbackNam = loopPreview && !captureFace && pedal.metadata?.nam_path && standaloneNamArtworkSlug(pedal);
  const slug = captureFace ? 'tone3000' : fallbackNam ? 'nam' : artworkSlug(pedal);
  const previewUrl = slug ? artworkPreviewUrls.get(slug) : undefined;
  const compressor = compressorModelId(pedal);
  const rocker = interactive && !wahControls && !captureFace && !fallbackNam ? virtualPedalWahRocker(pedal) : null;

  return (
    <div
      data-virtual-pedal-artwork={inlineIr && !fallbackNam ? 'tone3000-ir' : slug ?? 'fallback'}
      data-virtual-pedal-renderer={captureFace ? 'capture-preview' : rocker ? 'wah-rocker' : slug === 'virtual_capo' ? 'virtual-capo' : slug === 'harmonic_tremolo' ? 'harmonic-tremolo' : compressor ? 'compressor' : slug === 'artemis-eq' ? 'eq' : interactive && slug && focusManifest[slug] ? 'layers' : previewUrl ? 'flattened' : 'fallback'}
      className={`pointer-events-none relative overflow-hidden rounded-[inherit] bg-transparent shadow-xl ${className}`}
      style={{
        aspectRatio: '168 / 220',
        containerType: 'inline-size',
        filter: bypassed ? bypassedFilter : undefined,
        opacity: bypassed ? bypassedOpacity : 1,
        transition: 'filter 180ms ease, opacity 180ms ease',
      }}
    >
      {captureFace ? (
        <div className="absolute inset-0" style={{ backgroundColor: inlineIr ? '#eee8e5' : '#121718', color: inlineIr ? '#181818' : '#f4f4ef' }}>
          <img src={inlineIr ? irPreview : namPreview} alt="" draggable={false} className="absolute inset-0 h-full w-full" />
          <div className="absolute left-[10%] top-[7%] aspect-square w-[80%] overflow-hidden rounded">
            {hasImage && origin && <img src={origin.image} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover"
              onError={() => setFailedImage(origin.image)} />}
            <img src={toneMark} alt="TONE3000" className={hasImage ? "absolute right-1 top-1 w-1/4 rounded bg-black/90 p-1" : "absolute inset-0 m-auto w-1/2"} />
          </div>
          <strong className="absolute inset-x-[8%] top-[70%] line-clamp-2 break-words text-center text-[9cqw] leading-tight">{origin?.title || pedal.name}</strong>
          {origin?.creator && <span className="absolute inset-x-[8%] top-[90%] truncate text-center text-[8cqw] leading-none">@{origin.creator.replace(/^@/, '')}</span>}
        </div>
      ) : <>
      <div className="absolute inset-0" style={inlineIr && !fallbackNam ? { filter: 'invert(1)' } : undefined}>
      {rocker ? <WahRockerArtwork base={rocker.base} tread={rocker.tread}
        position={normalisedParameterValue(previewParameters?.[rocker.parameter.key] ?? pedal.parameters?.[rocker.parameter.key]
          ?? rocker.parameter.default_value ?? rocker.parameter.default ?? rocker.parameter.min, rocker.parameter, false)} />
      : slug === 'virtual_capo' ? <VirtualCapoArtwork pedal={pedal} previewParameters={previewParameters} /> : slug === 'harmonic_tremolo' ? <HarmonicTremoloArtwork pedal={pedal} previewParameters={previewParameters} /> : compressor ? <CompressorModelArtwork pedal={pedal} previewParameters={previewParameters} /> : slug === 'artemis-eq' ? <ArtemisEqArtwork pedal={pedal} /> : interactive && slug && !fallbackNam ? (
        <LayeredPedalArtwork
          pedal={pedal}
          loopPreview={loopPreview}
          previewParameters={previewParameters}
        />
      ) : previewUrl ? (
        <img
          src={previewUrl}
          alt=""
          draggable={false}
          className="absolute inset-0 h-full w-full select-none"
        />
      ) : (
        <FallbackPedalArtwork pedal={pedal} />
      )}
      </div>
      {inlineIr && !fallbackNam && <svg className="absolute inset-0 h-full w-full" aria-hidden="true" viewBox="0 0 168 220">
        <g fill="#eee8e5">
          <rect x="14" y="21" width="140" height="23"/>
          <rect x="21" y="132" width="126" height="28"/>
        </g>
        <g transform="translate(15 22.2) scale(0.657142857143)">
          <image href={tone3000Wordmark} width="210" height="31"/>
        </g>
        <g fill="none" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
          <path d={tone3000Wave} transform="translate(0 3)" stroke="#0000ff"/>
          <path d={tone3000Wave} transform="translate(0 -3)" stroke="#ff0000"/>
          <path d={tone3000Wave} stroke="#ffff00"/>
        </g>
        <g fill="#eee8e5"><rect x="13" y="106" width="142" height="16"/><rect x="37" y="162" width="94" height="10"/></g>
        <g fill="#191922" textAnchor="middle" fontFamily="sans-serif" fontWeight="700">
          <text x="48" y="116" fontSize="6">GAIN</text><text x="119" y="116" fontSize="6">WET / DRY</text>
          <text x="84" y="169" fontSize="5" letterSpacing="1">IMPULSE RESPONSE</text>
        </g>
      </svg>}
      {trackingStatus !== undefined && (slug === 'harmoniser' || slug === 'dual-harmoniser') ? (
        <div className="absolute inset-x-[9%] top-[83%] flex justify-between text-[3.5cqw] font-bold leading-tight text-white/80">
          {(['locked', 'outOfKey'] as const).map((key) => {
            const lit = !bypassed && trackingStatus?.available && trackingStatus.active && trackingStatus[key];
            const label = key === 'locked' ? 'Lock' : 'Out of Key';
            const color = key === 'locked' ? '#67e8a0' : '#ff9e45';
            return <div key={key} className="flex w-[36%] flex-col items-center gap-[1.5cqw]" role="img"
              aria-label={`${label}: ${lit ? 'on' : 'off'}`} data-harmoniser-indicator={key} data-lit={lit ? 'true' : 'false'}>
              <span className="block h-[4.5cqw] w-[4.5cqw] rounded-full border border-black/70"
                style={{ backgroundColor: lit ? color : '#28332f', boxShadow: lit ? `0 0 2cqw ${color}` : 'inset 0 1px 2px #000' }} />
              <span className="rounded bg-black/60 px-[1cqw]">{label}</span>
            </div>;
          })}
        </div>
      ) : null}
      {showName && (slug === 'nam' || slug === 'tone3000') && !['nam', 'tone3000'].includes(normaliseIdentity(pedal.name)) ? (
        <div
          data-nam-model-name="true"
          className="absolute inset-x-[9%] top-[58%] line-clamp-2 rounded bg-black/85 px-[3%] py-[2%] text-center text-[clamp(0.55rem,7cqw,1.5rem)] font-bold leading-tight text-white"
          title={pedal.name}
        >
          {pedal.name}
        </div>
      ) : null}
      {pedal.metadata?.tone3000_browser === true && !pedal.metadata?.nam_path && !pedal.metadata?.ir_path &&
        <img className="absolute inset-x-[8%] bottom-[16%] w-[84%] rounded bg-black p-1" src={tone3000Wordmark} alt="TONE3000" />}
      {showToneBlock && !loopPreview && origin && <ToneBlock origin={origin} kind={inlineIr ? 'ir' : 'nam'} />}
      </>}
    </div>
  );
}
