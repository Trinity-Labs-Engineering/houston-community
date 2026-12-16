interface MidiNumberInputProps {
  id?: string;
  autoFocus?: boolean;
  value: string;
  min: number;
  max: number;
  deferMinClamp?: boolean;
  ariaLabel: string;
  onChange: (value: string) => void;
}

export function MidiNumberInput({
  id,
  autoFocus,
  value,
  min,
  max,
  deferMinClamp = false,
  ariaLabel,
  onChange,
}: MidiNumberInputProps) {
  return (
    <input
      id={id}
      autoFocus={autoFocus}
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      data-osk-mode="numpad"
      aria-label={ariaLabel}
      value={value}
      placeholder="—"
      maxLength={String(max).length}
      onChange={(event) => {
        const digits = event.target.value.replace(/\D/g, '');
        if (!digits) {
          onChange('');
          return;
        }
        const numericValue = Number(digits);
        onChange(String(Math.min(max, deferMinClamp ? numericValue : Math.max(min, numericValue))));
      }}
      className="h-20 w-full border-0 bg-transparent px-2 text-center text-[1.65rem] font-semibold tabular-nums text-white outline-none placeholder:text-white/25 focus:bg-[#ff9500]/10 focus:ring-2 focus:ring-inset focus:ring-[#ff9500]/70"
    />
  );
}
