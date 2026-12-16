import { ChevronLeft, ChevronRight } from 'lucide-react';
import './choiceStepper.css';

interface ChoiceStepperProps {
  label: string;
  options: readonly { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
}

export function ChoiceStepper({ label, options, value, onChange, disabled, autoFocus }: ChoiceStepperProps) {
  const index = options.findIndex(option => option.value === value);
  const locked = disabled || !options.length || (options.length === 1 && index === 0);

  function move(direction: number) {
    const start = index < 0 && direction < 0 ? 0 : index;
    const next = (start + direction + options.length) % options.length;
    onChange(options[next].value);
  }

  return (
    <div className="choice-stepper" role="group" aria-label={label} data-no-swipe="true">
      <button type="button" aria-label={`Previous: ${label}`} disabled={locked} autoFocus={autoFocus}
        onClick={() => move(-1)}><ChevronLeft aria-hidden="true" /></button>
      <span aria-live="polite">{options[index]?.label ?? '—'}</span>
      <button type="button" aria-label={`Next: ${label}`} disabled={locked}
        onClick={() => move(1)}><ChevronRight aria-hidden="true" /></button>
    </div>
  );
}
