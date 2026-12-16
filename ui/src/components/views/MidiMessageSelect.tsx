import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import { useState } from 'react';

export interface MidiMessageSelectOption {
  value: string;
  label: string;
}

interface MidiMessageSelectProps {
  ariaLabel: string;
  value: string;
  placeholder: string;
  options: MidiMessageSelectOption[];
  onValueChange: (value: string) => void;
}

/**
 * MIDI message fields use this rather than a native select because the browser
 * owns native option-row sizing. These rows deliberately match the 4rem-tall
 * message cells and remain touch-scrollable when a device exposes many values.
 */
export function MidiMessageSelect({
  ariaLabel,
  value,
  placeholder,
  options,
  onValueChange,
}: MidiMessageSelectProps) {
  const [open, setOpen] = useState(false);

  return (
    <Select.Root value={value} onValueChange={onValueChange} open={open} onOpenChange={setOpen}>
      <Select.Trigger
        aria-label={ariaLabel}
        className="flex h-16 w-full min-w-0 items-center justify-between gap-2 rounded-none border-0 bg-transparent px-3 text-left text-xl text-white outline-none focus:ring-2 focus:ring-inset focus:ring-[#F15025]"
      >
        <Select.Value placeholder={placeholder} />
        <Select.Icon className="shrink-0 text-white/55">
          <ChevronDown className="h-5 w-5" />
        </Select.Icon>
      </Select.Trigger>

      <Select.Portal>
        <Select.Content
          position="popper"
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={16}
          className="z-[400] max-h-[var(--radix-select-content-available-height)] w-[max(320px,var(--radix-select-trigger-width))] max-w-[calc(100vw-32px)] overflow-hidden rounded-xl border border-white/25 bg-[#252525] text-white shadow-2xl"
        >
          <Select.Viewport
            className="max-h-[var(--radix-select-content-available-height)] overflow-y-auto overscroll-contain p-2 touch-pan-y"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            {options.map((option) => (
              <Select.Item
                key={option.value}
                value={option.value}
                className="relative flex min-h-16 cursor-pointer select-none items-center rounded-lg py-3 pl-4 pr-12 text-xl font-medium outline-none data-[highlighted]:bg-[#F15025]/25 data-[state=checked]:bg-white/10"
              >
                <Select.ItemText>{option.label}</Select.ItemText>
                <Select.ItemIndicator className="absolute right-4 inline-flex items-center justify-center text-[#ffb08f]">
                  <Check className="h-6 w-6" />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
