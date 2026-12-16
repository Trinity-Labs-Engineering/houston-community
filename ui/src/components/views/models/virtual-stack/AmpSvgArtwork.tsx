import { forwardRef, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { scopeSvgMarkup } from '../../../../lib/scopeSvgMarkup';
import type { GTXAmpArtwork } from './gtxAmpArtwork';

export interface AmpSvgArtworkHandle {
  setControlValue: (slug: string, value: number) => void;
}

// Keep SVGs out of the JavaScript bundle. Only mounted amps fetch their master.
// A small cache avoids retaining every multi-megabyte assembly on the device.
const markupCache = new Map<string, Promise<string>>();
function loadMarkup(url: string): Promise<string> {
  const cached = markupCache.get(url);
  if (cached) return cached;
  const pending = fetch(url).then((response) => {
    if (!response.ok) throw new Error(`Unable to load amp SVG: ${response.status}`);
    return response.text();
  }).catch((error) => {
    markupCache.delete(url);
    throw error;
  });
  markupCache.set(url, pending);
  if (markupCache.size > 3) markupCache.delete(markupCache.keys().next().value!);
  return pending;
}

export const AmpSvgArtwork = forwardRef<AmpSvgArtworkHandle, {
  artwork: GTXAmpArtwork;
  name: string;
  values: Record<string, number>;
}>(function AmpSvgArtwork({ artwork, name, values }, ref) {
  const rootRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const scope = `amp-${id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [loaded, setLoaded] = useState<{ url: string; markup: string } | null>(null);
  const liveValues = useRef(values);
  const markup = useMemo(() => loaded?.url === artwork.svgUrl
    ? scopeSvgMarkup(loaded.markup, scope) : null, [artwork.svgUrl, loaded, scope]);

  useEffect(() => {
    let cancelled = false;
    void loadMarkup(artwork.svgUrl).then((next) => {
      if (!cancelled) setLoaded({ url: artwork.svgUrl, markup: next });
    }).catch(() => { /* Keep the SVG image visible if inline loading fails. */ });
    return () => { cancelled = true; };
  }, [artwork.svgUrl]);

  const setControlValue = (slug: string, value: number) => {
    liveValues.current = { ...liveValues.current, [slug]: value };
    const control = artwork.controls.find((entry) => entry.slug === slug);
    if (!control) return;
    const rotor = rootRef.current?.querySelector<SVGElement>(`[id="${scope}-${control.moving_svg_id}"]`);
    if (!rotor) return;
    const normalized = Math.max(0, Math.min(1, value));
    const angle = control.angle_min + normalized * (control.angle_max - control.angle_min);
    rotor.setAttribute('transform', `rotate(${angle} ${control.pivot[0]} ${control.pivot[1]})`);
    rotor.dataset.ampRotor = slug;
    rotor.dataset.virtualAmpKnob = slug;
    rotor.dataset.virtualAmpKnobValue = String(value);
  };
  useImperativeHandle(ref, () => ({ setControlValue }));
  useLayoutEffect(() => {
    liveValues.current = values;
    for (const [slug, value] of Object.entries(values)) setControlValue(slug, value);
  }, [artwork, values]);
  useLayoutEffect(() => {
    for (const [slug, value] of Object.entries(liveValues.current)) setControlValue(slug, value);
  }, [markup]);

  return (
    <div ref={rootRef} role="img" aria-label={name} data-amp-svg-url={artwork.svgUrl}
      data-virtual-amp-artwork="true" className="pointer-events-none absolute inset-0 h-full w-full">
      {markup ? (
        <div className="absolute inset-0 [&>svg]:block [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: markup }} />
      ) : (
        <img src={artwork.svgUrl} alt="" draggable={false} className="h-full w-full" />
      )}
    </div>
  );
});
