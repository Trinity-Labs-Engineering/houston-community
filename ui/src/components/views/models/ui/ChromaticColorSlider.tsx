import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { normaliseHexColor } from '../../../../lib/colorPalettes';

interface ChromaticColorSliderProps {
  value: string;
  onChange: (value: string) => void;
  highlightedColors?: string[];
  selectedHighlightIndex?: number;
  onHighlightSelect?: (index: number) => void;
  highlightSelectionOnly?: boolean;
  ariaLabel?: string;
  className?: string;
}

const COLOUR_SECTION_END = 2 / 3;
const GREY_SATURATION_THRESHOLD = 0.08;
const COLOUR_SATURATION = 0.88;
const COLOUR_LIGHTNESS = 0.55;

function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function rgbToHex(red: number, green: number, blue: number): string {
  return `#${[red, green, blue]
    .map((channel) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, '0'))
    .join('')}`.toUpperCase();
}

function hexToRgb(value: string): [number, number, number] {
  const encoded = Number.parseInt(normaliseHexColor(value).slice(1), 16);
  return [(encoded >> 16) & 0xFF, (encoded >> 8) & 0xFF, encoded & 0xFF];
}

function hslToHex(hue: number, saturation: number, lightness: number): string {
  const normalisedHue = ((hue % 360) + 360) % 360;
  const chroma = (1 - Math.abs((2 * lightness) - 1)) * saturation;
  const secondary = chroma * (1 - Math.abs(((normalisedHue / 60) % 2) - 1));
  const offset = lightness - (chroma / 2);
  let red = 0;
  let green = 0;
  let blue = 0;

  if (normalisedHue < 60) {
    red = chroma;
    green = secondary;
  } else if (normalisedHue < 120) {
    red = secondary;
    green = chroma;
  } else if (normalisedHue < 180) {
    green = chroma;
    blue = secondary;
  } else if (normalisedHue < 240) {
    green = secondary;
    blue = chroma;
  } else if (normalisedHue < 300) {
    red = secondary;
    blue = chroma;
  } else {
    red = chroma;
    blue = secondary;
  }

  return rgbToHex((red + offset) * 255, (green + offset) * 255, (blue + offset) * 255);
}

function rgbToHsl(red: number, green: number, blue: number): {
  hue: number;
  saturation: number;
  lightness: number;
} {
  const r = red / 255;
  const g = green / 255;
  const b = blue / 255;
  const maximum = Math.max(r, g, b);
  const minimum = Math.min(r, g, b);
  const delta = maximum - minimum;
  const lightness = (maximum + minimum) / 2;
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs((2 * lightness) - 1));
  let hue = 0;

  if (delta !== 0) {
    if (maximum === r) {
      hue = 60 * (((g - b) / delta) % 6);
    } else if (maximum === g) {
      hue = 60 * (((b - r) / delta) + 2);
    } else {
      hue = 60 * (((r - g) / delta) + 4);
    }
  }

  return {
    hue: (hue + 360) % 360,
    saturation,
    lightness,
  };
}

/**
 * Convert the slider's visual coordinate to the canonical stored hex value.
 * The first two thirds are a fixed-saturation HSL hue wheel; the last third
 * is an independent white-to-black greyscale ramp.
 */
export function sliderPositionToHex(position: number): string {
  const ratio = clampUnit(position);
  if (ratio < COLOUR_SECTION_END) {
    return hslToHex(
      (ratio / COLOUR_SECTION_END) * 360,
      COLOUR_SATURATION,
      COLOUR_LIGHTNESS,
    );
  }

  const greyProgress = (ratio - COLOUR_SECTION_END) / (1 - COLOUR_SECTION_END);
  const channel = (1 - greyProgress) * 255;
  return rgbToHex(channel, channel, channel);
}

/**
 * Locate an arbitrary stored hex colour on the one-dimensional visual track.
 * Chromatic colours are placed by hue. Near-achromatic colours are placed by
 * lightness in the dedicated greyscale section.
 */
export function hexToSliderPosition(value: string): number {
  const [red, green, blue] = hexToRgb(value);
  const { hue, saturation, lightness } = rgbToHsl(red, green, blue);
  if (saturation <= GREY_SATURATION_THRESHOLD) {
    return COLOUR_SECTION_END + ((1 - lightness) * (1 - COLOUR_SECTION_END));
  }
  return (hue / 360) * COLOUR_SECTION_END;
}

export function ChromaticColorSlider({
  value,
  onChange,
  highlightedColors = [],
  selectedHighlightIndex,
  onHighlightSelect,
  highlightSelectionOnly = false,
  ariaLabel = 'Colour',
  className = '',
}: ChromaticColorSliderProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState(normaliseHexColor(value));
  const resolvedValue = normaliseHexColor(value);
  const valuePosition = hexToSliderPosition(resolvedValue);
  const valueOffset = valuePosition * 100;

  useEffect(() => {
    setDraft(resolvedValue);
  }, [resolvedValue]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const track = trackRef.current;
    if (!canvas || !track) {
      return undefined;
    }
    const draw = () => {
      const width = Math.max(1, Math.round(track.clientWidth * window.devicePixelRatio));
      canvas.width = width;
      canvas.height = 1;
      const context = canvas.getContext('2d');
      if (!context) {
        return;
      }
      const image = context.createImageData(width, 1);
      for (let x = 0; x < width; x += 1) {
        const [red, green, blue] = hexToRgb(sliderPositionToHex(x / Math.max(1, width - 1)));
        image.data[(x * 4)] = red;
        image.data[(x * 4) + 1] = green;
        image.data[(x * 4) + 2] = blue;
        image.data[(x * 4) + 3] = 255;
      }
      context.putImageData(image, 0, 0);
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(track);
    return () => observer.disconnect();
  }, []);

  const updateFromPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - bounds.left) / Math.max(1, bounds.width)));
    onChange(sliderPositionToHex(ratio));
  };

  const commitDraft = () => {
    const trimmed = draft.trim();
    const candidate = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
    if (/^#[0-9a-f]{6}$/i.test(candidate) || /^#[0-9a-f]{3}$/i.test(candidate)) {
      onChange(normaliseHexColor(candidate));
    } else {
      setDraft(resolvedValue);
    }
  };

  return (
    <div data-no-swipe="true" className={`flex min-w-0 items-center gap-3 ${className}`}>
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={1000}
        aria-valuenow={Math.round(valuePosition * 1000)}
        aria-valuetext={resolvedValue}
        className="relative h-9 min-w-0 flex-1 cursor-crosshair touch-none rounded-full border border-white/25 shadow-inner"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          updateFromPointer(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            updateFromPointer(event);
          }
        }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 1 / 60 : 1 / 720;
          if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
            event.preventDefault();
            onChange(sliderPositionToHex(valuePosition - step));
          } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
            event.preventDefault();
            onChange(sliderPositionToHex(valuePosition + step));
          }
        }}
      >
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full rounded-full" aria-hidden="true" />
        <span
          className="pointer-events-none absolute inset-y-0 w-px bg-black/55 shadow-[1px_0_0_rgba(255,255,255,0.5)]"
          style={{ left: `${COLOUR_SECTION_END * 100}%` }}
          aria-hidden="true"
        />
        {highlightedColors.map((color, index) => {
          const markerColor = normaliseHexColor(color);
          const offset = hexToSliderPosition(markerColor) * 100;
          return (
            <button
              key={`${markerColor}-${index}`}
              type="button"
              aria-label={`Quick colour ${index + 1}: ${markerColor}`}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                onHighlightSelect?.(index);
                if (!highlightSelectionOnly) {
                  onChange(markerColor);
                }
              }}
              className={`absolute top-1/2 h-7 w-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-lg transition-transform hover:scale-110 ${
                selectedHighlightIndex === index ? 'border-white ring-2 ring-white/75' : 'border-white/70'
              }`}
              style={{ left: `${offset}%`, backgroundColor: markerColor }}
            />
          );
        })}
        <span
          className="pointer-events-none absolute top-1/2 h-10 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/70 bg-white shadow-[0_0_0_2px_rgba(255,255,255,0.55)]"
          style={{ left: `${valueOffset}%` }}
          aria-hidden="true"
        />
      </div>
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value.toUpperCase())}
        onBlur={commitDraft}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            commitDraft();
            event.currentTarget.blur();
          }
        }}
        maxLength={7}
        spellCheck={false}
        aria-label={`${ariaLabel} hex value`}
        className="h-10 w-[8.25rem] shrink-0 rounded-xl border px-3 text-center text-[1rem] font-bold uppercase outline-none"
        style={{
          borderColor: 'var(--app-border)',
          backgroundColor: 'var(--app-surface-inset)',
          color: 'var(--app-text-primary)',
        }}
      />
    </div>
  );
}
