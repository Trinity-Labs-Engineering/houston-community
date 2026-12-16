import focusGeometryManifest from '../../../../assets/artemis-ui-assets/amp-detail/focus-geometry.json';

export interface GTXAmpArtworkControl {
  slug: string;
  label: string;
  moving_svg_id: string;
  bounds: [number, number, number, number];
  detailUrl: string;
  pivot: [number, number];
  size: number;
  /** Visible knob geometry in the original SVG canvas, excluding transparent image margins. */
  hitCenter: [number, number];
  hitDiameter: number;
  /** Authored control-name ink bounds, measured in the same SVG canvas. */
  labelBounds?: [number, number, number, number];
  labelId?: string;
  angle_min: number;
  angle_max: number;
}

export interface GTXAmpArtwork {
  slug: string;
  canvas: { width: number; height: number };
  controls: GTXAmpArtworkControl[];
  detailBackgroundUrl: string;
  thumbnailUrl: string;
  svgUrl: string;
  controlBankBounds?: { left: number; top: number; right: number; bottom: number };
}

type AssemblyManifest = Omit<GTXAmpArtwork, 'controls' | 'detailBackgroundUrl' | 'thumbnailUrl' | 'svgUrl'> & {
  controls: Omit<GTXAmpArtworkControl, 'bounds' | 'detailUrl' | 'hitCenter' | 'hitDiameter'>[];
};

interface FocusGeometryManifest {
  controlBankBounds: NonNullable<GTXAmpArtwork['controlBankBounds']>;
  controls: Array<Pick<GTXAmpArtworkControl, 'slug' | 'hitCenter' | 'hitDiameter' | 'labelBounds' | 'labelId'>>;
}

const focusGeometries = focusGeometryManifest as Record<string, FocusGeometryManifest>;

interface PreviewManifest {
  canvas: { width: number; height: number };
  controls: Array<Pick<GTXAmpArtworkControl, 'slug' | 'bounds' | 'pivot' | 'angle_min' | 'angle_max'>>;
}

const manifests = import.meta.glob<AssemblyManifest>(
  '../../../../assets/artemis-ui-assets/amp-assemblies/*/controls.json',
  { eager: true, import: 'default' },
);
const images = import.meta.glob<string>(
  '../../../../assets/artemis-ui-assets/amp-assemblies/*/*.svg',
  { eager: true, query: '?url', import: 'default' },
);
const detailImages = import.meta.glob<string>(
  '../../../../assets/artemis-ui-assets/amp-detail/*/*.svg',
  { eager: true, query: '?url', import: 'default' },
);
const thumbnailImages = import.meta.glob<string>(
  '../../../../assets/artemis-ui-assets/amp-previews/*/thumbnail.png',
  { eager: true, query: '?url', import: 'default' },
);
const previewManifestModules = import.meta.glob<Record<string, PreviewManifest>>(
  '../../../../assets/artemis-ui-assets/amp-previews/manifest.json',
  { eager: true, import: 'default' },
);
const previewManifests = Object.values(previewManifestModules)[0] ?? {};

// Keep the editable master available for static previews, and pair it with the
// vector fixed background and cropped, high-resolution rotor layers used at focus zoom.
const assemblies = new Map<string, GTXAmpArtwork>();
Object.entries(manifests).forEach(([path, manifest]) => {
  const directory = path.slice(0, -'controls.json'.length);
  const svgUrl = images[`${directory}${manifest.slug}.svg`];
  const detailDirectory = `../../../../assets/artemis-ui-assets/amp-detail/${manifest.slug}/`;
  const detailBackgroundUrl = detailImages[`${detailDirectory}background.svg`];
  const thumbnailUrl = thumbnailImages[`../../../../assets/artemis-ui-assets/amp-previews/${manifest.slug}/thumbnail.png`];
  const preview = previewManifests[manifest.slug];
  const focusGeometry = focusGeometries[manifest.slug];
  if (!svgUrl || !detailBackgroundUrl || !thumbnailUrl || !preview) return;
  const controls = manifest.controls.flatMap((control) => {
    const geometry = preview.controls.find((entry) => entry.slug === control.slug);
    const focusControl = focusGeometry?.controls.find((entry) => entry.slug === control.slug);
    const detailUrl = detailImages[`${detailDirectory}${control.slug}.svg`];
    return geometry && detailUrl ? [{
      ...control, pivot: geometry.pivot, bounds: geometry.bounds, detailUrl,
      hitCenter: focusControl?.hitCenter ?? geometry.pivot,
      hitDiameter: focusControl?.hitDiameter ?? control.size,
      labelBounds: focusControl?.labelBounds,
      labelId: focusControl?.labelId,
    }] : [];
  });
  if (controls.length !== manifest.controls.length) return;
  assemblies.set(manifest.slug, { ...manifest, controls, controlBankBounds: focusGeometry?.controlBankBounds,
    detailBackgroundUrl, thumbnailUrl, svgUrl });
});

export function getGTXAmpArtwork(modelId: string): GTXAmpArtwork | undefined {
  return assemblies.get(modelId);
}
