import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const recovery = vi.hoisted(() => ({
  reportHoustonRenderCrash: vi.fn(),
  requestHoustonRecovery: vi.fn(),
}));

vi.mock('../../src/lib/runtimeRecovery', () => recovery);

import { RootErrorBoundary } from '../../src/components/RootErrorBoundary';

function BrokenView(): never {
  throw new Error('render exploded');
}

describe('RootErrorBoundary', () => {
  it('reports a root render fault and leaves a manual recovery control', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    render(
      <RootErrorBoundary>
        <BrokenView />
      </RootErrorBoundary>,
    );

    expect(screen.getByRole('alert').textContent).toContain('returning to Launchpad');
    expect(recovery.reportHoustonRenderCrash).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'render exploded' }),
      expect.any(String),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Return to Launchpad Now' }));
    expect(recovery.requestHoustonRecovery).toHaveBeenCalledOnce();
  });
});
