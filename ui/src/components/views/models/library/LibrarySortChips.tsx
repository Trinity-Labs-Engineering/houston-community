import { ArrowUpDown } from 'lucide-react';

interface LibrarySortOption<T extends string> {
  value: T;
  label: string;
}

interface LibrarySortChipsProps<T extends string> {
  value: T;
  options: readonly LibrarySortOption<T>[];
  onChange: (value: T) => void;
  directionLabel: string;
  onToggleDirection: () => void;
}

export function LibrarySortChips<T extends string>({
  value,
  options,
  onChange,
  directionLabel,
  onToggleDirection,
}: LibrarySortChipsProps<T>) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2" aria-label="Sort library">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={selected}
            className="h-12 rounded-2xl border px-4 text-base font-semibold transition-all"
            style={selected
              ? {
                  borderColor: 'rgba(var(--dialog-accent-rgb, var(--app-emphasis-rgb)), 0.72)',
                  backgroundColor: 'var(--dialog-selected-background, var(--dialog-accent-color, var(--app-emphasis)))',
                  color: 'var(--dialog-selected-foreground, var(--dialog-accent-contrast, var(--app-emphasis-contrast)))',
                  boxShadow: '0 10px 22px rgba(var(--dialog-accent-rgb, var(--app-emphasis-rgb)), 0.2)',
                }
              : {
                  borderColor: 'var(--app-border)',
                  backgroundColor: 'var(--app-surface-panel)',
                  color: 'var(--app-text-secondary)',
                }}
          >
            {option.label}
          </button>
        );
      })}
      <button
        type="button"
        onClick={onToggleDirection}
        className="h-12 min-w-[8.5rem] rounded-2xl border px-4 text-base font-semibold transition-all flex items-center justify-center gap-2"
        style={{
          borderColor: 'var(--app-border)',
          backgroundColor: 'var(--app-surface-panel)',
          color: 'var(--app-text-primary)',
        }}
        aria-label={`Reverse sort order. Current order: ${directionLabel}`}
      >
        <ArrowUpDown className="h-4 w-4" style={{ color: 'var(--app-text-muted)' }} />
        {directionLabel}
      </button>
    </div>
  );
}
