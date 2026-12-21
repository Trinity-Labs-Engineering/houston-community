import { fireEvent, render, screen, within, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CustomisePedalDialog } from '../../src/components/views/models/pedalboard/PedalboardDialogs';
import { initialiseDevicePalette } from '../../src/lib/colorPalettes';

vi.mock('../../src/components/views/models/ui/label', () => ({
  Label: ({ children, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) => <label {...props}>{children}</label>,
}));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('physical pedal colours', () => {
  it.each(['direct', 'accessible', 'greyscale'])('offers neutral and existing colours in %s LED mode', async (mode) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ paletteMode: mode, palette: ['#E63946', '#F15025', '#00C46E', '#0EA5E9', '#FF00FF'] }),
    }));
    await initialiseDevicePalette();
    const onSave = vi.fn();
    render(<CustomisePedalDialog open pedal={{ name: 'Drive', color: '#E63946', type: 'overdrive' }}
      onClose={() => {}} onSave={onSave} shapeOptions={[]} categoryOptions={['overdrive']} />);
    const swatches = within(screen.getByLabelText('Real pedal colour options')).getAllByRole('button');
    expect(swatches).toHaveLength(21);
    for (const [index, color] of ['#FFFFFF', '#C0C0C0', '#808080', '#404040', '#000000', '#E63946'].entries()) {
      fireEvent.click(swatches[index]);
      expect(swatches[index].getAttribute('aria-pressed')).toBe('true');
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ color }));
    }
  });
});
