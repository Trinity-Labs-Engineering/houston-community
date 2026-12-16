import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { GTXAmpArtwork } from './gtxAmpArtwork';

export interface AmpLayeredArtworkHandle {
  setControlValue: (slug: string, value: number) => void;
}

function percent(value: number, total: number): string {
  return `${(value / total) * 100}%`;
}

// Keep the static SVG background at its actual screen size. Only small cropped
// rotor images move, so native vector printing remains sharp without rebuilding
// the full artwork during a control gesture.
export const AmpLayeredArtwork = forwardRef<AmpLayeredArtworkHandle, {
  artwork: GTXAmpArtwork;
  name: string;
  values: Record<string, number>;
  namArtwork?: 'nam' | 'tone3000';
  background?: ReactNode;
}>(function AmpLayeredArtwork({ artwork, name, values, namArtwork, background }, ref) {
  const rootRef = useRef<HTMLDivElement>(null);

  const setControlValue = (slug: string, value: number) => {
    const control = artwork.controls.find((entry) => entry.slug === slug);
    if (!control) return;
    const rotor = rootRef.current?.querySelector<HTMLElement>(`[data-amp-rotor="${slug}"]`);
    if (!rotor) return;
    const normalized = Math.max(0, Math.min(1, value));
    const angle = control.angle_min + normalized * (control.angle_max - control.angle_min);
    rotor.style.transform = `rotate(${angle}deg)`;
    rotor.dataset.virtualAmpKnobValue = String(value);
  };

  useImperativeHandle(ref, () => ({ setControlValue }));
  useLayoutEffect(() => {
    for (const [slug, value] of Object.entries(values)) setControlValue(slug, value);
  }, [artwork, values]);

  return (
    <div ref={rootRef} role="img" aria-label={name}
      data-amp-background-url={artwork.detailBackgroundUrl}
      data-virtual-amp-artwork="true" data-amp-render-mode="svg-layers" data-nam-artwork={namArtwork} className="pointer-events-none absolute inset-0 h-full w-full">
      {background ?? <img src={artwork.detailBackgroundUrl} alt="" draggable={false} decoding="async"
        className="absolute inset-0 h-full w-full select-none" />}
      {artwork.controls.map((control) => {
        const [left, top, right, bottom] = control.bounds;
        const width = right - left;
        const height = bottom - top;
        return (
          <img key={control.slug} src={control.detailUrl} alt="" draggable={false} decoding="async"
            data-amp-rotor={control.slug} data-virtual-amp-knob={control.slug}
            data-nam-knob-indicator={namArtwork ? control.slug === 'input-gain' ? 'input' : 'output' : undefined}
            className="absolute block select-none"
            style={{
              left: percent(left, artwork.canvas.width),
              top: percent(top, artwork.canvas.height),
              width: percent(width, artwork.canvas.width),
              height: percent(height, artwork.canvas.height),
              transformOrigin: `${percent(control.pivot[0] - left, width)} ${percent(control.pivot[1] - top, height)}`,
              willChange: 'transform',
            }} />
        );
      })}
    </div>
  );
});
