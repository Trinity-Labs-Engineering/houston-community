import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { colorSurfaceStyle, normaliseHexColor } from '../../../../lib/colorPalettes';
import { letteringColour } from '../../../../lib/appTheme';

interface PaletteSwatchSelectorProps {
  value: string;
  colors: string[];
  ariaLabel: string;
  optionLabel: string;
  onChange: (color: string) => void;
}

/** A compact, touch-friendly palette chooser used by every item colour dialog. */
export function PaletteSwatchSelector({
  value,
  colors,
  ariaLabel,
  optionLabel,
  onChange,
}: PaletteSwatchSelectorProps) {
  const fallbackColor = colors[0];
  const selectedColor = normaliseHexColor(value, fallbackColor);

  return (
    <div
      className="w-full rounded-[1rem] border p-1.5"
      style={{
        borderColor: 'var(--app-border)',
        backgroundColor: 'var(--app-surface-inset)',
      }}
      aria-label={ariaLabel}
    >
      <div className="grid grid-cols-[1.35rem_minmax(0,1fr)_1.35rem] items-center">
        <ChevronLeft
          aria-hidden="true"
          className="pointer-events-none h-5 w-5 justify-self-start"
          style={{ color: 'var(--app-text-secondary)' }}
        />
        <div className="h-[2.65rem] min-w-0 overflow-x-auto">
          <div className="flex min-w-max items-center gap-2 pr-2">
            {colors.map((option, index) => {
              const normalisedOption = normaliseHexColor(option, fallbackColor);
              const isSelected = selectedColor === normalisedOption;
              return (
                <button
                  key={`${normalisedOption}-${index}`}
                  type="button"
                  onClick={() => onChange(normalisedOption)}
                  className="relative flex h-[2.5rem] w-[3.1rem] shrink-0 items-center justify-center rounded-[0.8rem] border shadow-lg transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                  style={{
                    ...colorSurfaceStyle(normalisedOption),
                    borderColor: isSelected ? '#FFFFFF' : 'rgba(255, 255, 255, 0.2)',
                    boxShadow: isSelected
                      ? '0 0 0 2px rgba(255, 240, 233, 0.94), 0 6px 14px rgba(45, 8, 2, 0.35)'
                      : '0 6px 14px rgba(0, 0, 0, 0.2)',
                  }}
                  aria-label={`Select ${optionLabel} colour ${index + 1}`}
                  aria-pressed={isSelected}
                >
                  {isSelected ? <Check className="h-5 w-5" strokeWidth={3} style={{ color: letteringColour(normalisedOption) }} /> : null}
                </button>
              );
            })}
          </div>
        </div>
        <ChevronRight
          aria-hidden="true"
          className="pointer-events-none h-5 w-5 justify-self-end"
          style={{ color: 'var(--app-text-secondary)' }}
        />
      </div>
    </div>
  );
}
