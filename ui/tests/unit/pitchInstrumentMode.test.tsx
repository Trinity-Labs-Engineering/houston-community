import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AmpStackTestHarness, ampStackCallbacks } from './ampStackTestHarness';
import { VIRTUAL_PEDALS } from '../../src/lib/presetPedalCatalog';
import { hydrateVirtualStack } from '../../src/lib/presetEditorState';
import { refreshModulationDefinitions } from '../../src/lib/modulationControls';

vi.mock('../../src/lib/houstonApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/houstonApi')>(),
  connectHoustonApi: vi.fn(async () => null),
}));

describe.each(['Pitch Shift', 'Dual Pitch', 'Harmoniser', 'Dual Harmoniser', 'Virtual Capo'])('%s instrument mode', (name) => {
  const template = VIRTUAL_PEDALS.find(pedal => pedal.name === name)!;

  it('upgrades expanded presets once and retains the saved Bass choice', () => {
    const oldDefinitions = template.parameterDefs!.filter(definition => definition.key !== 'bass_mode');
    const [guitar] = hydrateVirtualStack([{ name, parameter_defs: oldDefinitions, parameters: {} }]);
    expect(guitar.parameters?.bass_mode).toBe(0);
    expect(guitar.parameterDefs?.filter(definition => definition.key === 'bass_mode')).toHaveLength(1);
    const [bass] = hydrateVirtualStack([{ name, parameter_defs: oldDefinitions, parameters: { ...guitar.parameters, bass_mode: 1 } }]);
    expect(bass.parameters).toEqual({ ...guitar.parameters, bass_mode: 1 });
    expect(refreshModulationDefinitions(bass.parameterDefs)).toEqual(bass.parameterDefs);
  });

  it('switches both ways from the footer without adding a knob over the artwork', () => {
    const callbacks = ampStackCallbacks();
    function Editor() {
      const [pedal, setPedal] = useState({ ...template, instanceId: 'pitch-test', enabled: true });
      return <AmpStackTestHarness callbacks={callbacks} virtualLoop1Stack={[pedal]} runtimeEnabled={false}
        initialControlTarget={{ kind: 'pedal', instanceId: pedal.instanceId }}
        onLoop1ParameterChange={(id, key, value) => {
          callbacks.parameter(id, key, value);
          setPedal(current => ({ ...current, parameters: { ...current.parameters, [key]: value } }));
        }} />;
    }
    render(<Editor />);
    const control = screen.getByRole('switch', { name: 'Bass mode' });
    expect(control.getAttribute('aria-checked')).toBe('false');
    expect(control.textContent).toBe('Guitar');
    expect(screen.queryByRole('slider', { name: 'Instrument' })).toBeNull();
    fireEvent.click(control);
    expect(callbacks.parameter).toHaveBeenLastCalledWith('pitch-test', 'bass_mode', 1);
    expect(control.getAttribute('aria-checked')).toBe('true');
    expect(control.textContent).toBe('Bass');
    expect(screen.getByText('Instrument: Bass')).toBeTruthy();
    fireEvent.click(control);
    expect(callbacks.parameter).toHaveBeenLastCalledWith('pitch-test', 'bass_mode', 0);
    expect(control.getAttribute('aria-checked')).toBe('false');
  });
});
