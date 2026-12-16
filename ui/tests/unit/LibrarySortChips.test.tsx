import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LibrarySortChips } from '../../src/components/views/models/library/LibrarySortChips';

describe('LibrarySortChips', () => {
  it('exposes the selected sort and separate direction control', () => {
    const onChange = vi.fn();
    const onToggleDirection = vi.fn();
    render(
      <LibrarySortChips
        value="recent"
        options={[
          { value: 'recent', label: 'Recent' },
          { value: 'name', label: 'Name' },
        ]}
        onChange={onChange}
        directionLabel="Newest"
        onToggleDirection={onToggleDirection}
      />,
    );

    expect(screen.getByRole('button', { name: 'Recent' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    expect(onChange).toHaveBeenCalledWith('name');
    fireEvent.click(screen.getByRole('button', { name: /Reverse sort order/ }));
    expect(onToggleDirection).toHaveBeenCalledTimes(1);
  });
});
