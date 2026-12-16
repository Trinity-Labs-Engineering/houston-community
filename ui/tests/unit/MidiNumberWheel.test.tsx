import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { MidiNumberInput } from '../../src/components/views/MidiEditor';

function Harness({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <MidiNumberInput
      value={value}
      min={1}
      max={16}
      ariaLabel="MIDI channel"
      onChange={setValue}
    />
  );
}

describe('MidiNumberInput', () => {
  it('accepts only bounded digits and opts into the numpad keyboard', () => {
    render(<Harness initial="16" />);
    const input = screen.getByRole('textbox', { name: 'MIDI channel' });

    expect(input.getAttribute('data-osk-mode')).toBe('numpad');
    expect(input.getAttribute('inputmode')).toBe('numeric');

    fireEvent.change(input, { target: { value: 'abc12' } });
    expect((input as HTMLInputElement).value).toBe('12');

    fireEvent.change(input, { target: { value: '99' } });
    expect((input as HTMLInputElement).value).toBe('16');

    fireEvent.change(input, { target: { value: '' } });
    expect((input as HTMLInputElement).value).toBe('');
  });
});
