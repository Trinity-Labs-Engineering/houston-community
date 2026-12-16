import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LibrarySelectionDialog } from '../../src/components/views/models/library/LibrarySelectionDialog';

describe('LibrarySelectionDialog preset picker layout', () => {
  it('supports a prominent title, no subtitle, and equal header actions', () => {
    const { container, getByPlaceholderText, getByRole, queryByText } = render(
      <LibrarySelectionDialog
        open
        title="Select a Preset"
        prominentTitle
        equalHeaderActions
        accentColor="#F15025"
        jamTheme
        items={[] as string[]}
        searchValue=""
        onSearchChange={vi.fn()}
        searchPlaceholder="Search presets..."
        onClose={vi.fn()}
        onSelect={vi.fn()}
        getItemKey={(item) => item}
        renderCard={(item) => item}
        emptyTitle="No Presets Found"
        emptySubtitle="Try another search."
        headerActions={<button type="button" className="app-dialog-control--primary">Create New Preset</button>}
      />,
    );

    const title = getByRole('heading', { name: 'Select a Preset' });
    const back = getByRole('button', { name: 'Close dialog' });
    const create = getByRole('button', { name: 'Create New Preset' });

    expect(title.className).toContain('text-[clamp(2.75rem,4.5vw,4rem)]');
    expect(queryByText('Choose from your preset library')).toBeNull();
    expect(back.parentElement).toBe(create.parentElement?.parentElement);
    expect(back.parentElement?.className).toContain('grid-cols-2');
    expect(back.style.backgroundColor).toBe('rgba(255, 255, 255, 0.06)');
    expect(back.style.borderColor).toBe('rgba(var(--dialog-accent-rgb), 0.5)');
    const modal = container.querySelector('[data-osk-modal="true"]') as HTMLElement;
    expect(modal.dataset.librarySelectionTheme).toBe('jam');
    expect(modal.style.getPropertyValue('--dialog-accent-color')).toBe('#F15025');
    expect(modal.style.getPropertyValue('--dialog-accent-rgb')).toBe('241, 80, 37');
    expect(modal.style.getPropertyValue('--dialog-primary-background')).toBe('rgba(255, 255, 255, 0.06)');
    expect(modal.style.getPropertyValue('--dialog-selected-foreground')).toBe('#F15025');
    expect(getByPlaceholderText('Search presets...').parentElement?.parentElement?.className)
      .not.toContain('lg:grid-cols-[minmax(0,1fr)_auto]');
  });
});
