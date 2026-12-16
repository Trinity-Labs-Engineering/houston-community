import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';
import { VirtualLoopEditor } from '../../src/components/views/VirtualLoopEditor';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';
import type { ParameterExpressionAssignment } from '../../src/lib/presetExpressionAssignments';

vi.mock('../../src/components/views/CompressorPage', () => ({
  isCompressorPedal: (pedal: Pedal) => pedal.name === 'Compressor',
  CompressorPage: ({ loopId, onBack, onExpressionAssignmentChange }: {
    loopId: string; onBack: () => void;
    onExpressionAssignmentChange?: (key: string, assignment: ParameterExpressionAssignment | null) => void;
  }) => (
    <div data-testid="compressor-page" data-loop={loopId}>
      <button type="button" onClick={onBack}>Back from compressor</button>
      <button type="button" onClick={() => onExpressionAssignmentChange?.('threshold', { pedal: 2, minimum: -60, maximum: -6, inverted: true })}>Assign compressor expression</button>
    </div>
  ),
}));

const compressor: Pedal = {
  id: 'compressor',
  instanceId: 'compressor-placed',
  name: 'Compressor',
  type: 'comp',
  color: '#f59e0b',
  shape: 'rounded',
  enabled: true,
  parameters: { attack: 0.01, knee: 6, ratio: 4, release: 0.1, threshold: -24 },
  parameterDefs: [],
};

describe('Compressor virtual-pedal route', () => {
  it('opens the custom page directly from the compressor block for the selected loop', () => {
    const firstLoopAssignment = vi.fn();
    const secondLoopAssignment = vi.fn();
    render(
      <VirtualLoopEditor
        runtimeEnabled={false}
        virtualLoop1Stack={[]}
        virtualLoop2Stack={[compressor]}
        virtualLoop1Enabled
        virtualLoop2Enabled
        initialLoop="loop2"
        onClose={vi.fn()}
        onUpdateLoop1Stack={vi.fn()}
        onUpdateLoop2Stack={vi.fn()}
        onLoop1EnabledChange={vi.fn()}
        onLoop2EnabledChange={vi.fn()}
        onLoop1ParameterChange={vi.fn()}
        onLoop2ParameterChange={vi.fn()}
        onLoop1ExpressionAssignmentChange={firstLoopAssignment}
        onLoop2ExpressionAssignmentChange={secondLoopAssignment}
        onLoop1NamFileChange={vi.fn(async () => null)}
        onLoop2NamFileChange={vi.fn(async () => null)}
        onLoop1AmpStageChange={vi.fn(async () => null)}
        onLoop2AmpStageChange={vi.fn(async () => null)}
        onLoop1AmpStageStatusRefresh={vi.fn(async () => null)}
        onLoop2AmpStageStatusRefresh={vi.fn(async () => null)}
        onLoop1TogglePedalEnabled={vi.fn()}
        onLoop2TogglePedalEnabled={vi.fn()}
        virtualLibrary={[]}
        theme={DEFAULT_APP_THEME}
        renderNavigation={() => null}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Expand Compressor;/ }));

    expect(screen.getByTestId('compressor-page').dataset.loop).toBe('loop2');
    expect(screen.queryByRole('button', { name: 'Open compressor controls for Compressor' })).toBeNull();
    expect(document.querySelector('[data-focus-mode-meters]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Assign compressor expression' }));
    expect(secondLoopAssignment).toHaveBeenCalledWith('compressor-placed', 'threshold', {
      pedal: 2, minimum: -60, maximum: -6, inverted: true,
    });
    expect(firstLoopAssignment).not.toHaveBeenCalled();
  });
});
