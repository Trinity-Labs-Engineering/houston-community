import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ButtonHTMLAttributes } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PedalboardEditor } from '../../src/components/views/PedalboardEditor';

const libraryState = vi.hoisted(() => ({
  setupComplete: true,
  library: [
    {
      id: 'tube-screamer',
      name: 'Tube Screamer',
      type: 'overdrive',
      color: '#ef3340',
      active: false,
      shape: 'rounded' as const,
      knobs: [],
    },
    {
      id: 'space-echo',
      name: 'Space Echo',
      type: 'delay',
      color: '#2563eb',
      active: false,
      shape: 'rounded' as const,
      knobs: [],
    },
  ],
  slots: [
    {
      id: 'tube-screamer',
      name: 'Tube Screamer',
      type: 'overdrive',
      color: '#ef3340',
      active: false,
      shape: 'rounded' as const,
      knobs: [],
    },
    null,
    null,
    null,
    null,
  ],
  fixedSlots: [null, null],
}));

const saveMyPedalboardState = vi.hoisted(() => vi.fn());

vi.mock('../../src/components/views/models/ui/button', () => ({
  Button: ({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button type="button" {...props}>{children}</button>
  ),
}));

vi.mock('../../src/components/views/models/pedalboard/PedalboardDialogs', () => ({
  AddPedalDialog: () => null,
  CustomisePedalDialog: ({ open, onSave }: { open: boolean; onSave: (updates: { name: string; color: string }) => void }) => open
    ? <button type="button" onClick={() => onSave({ name: 'Renamed drive', color: '#123456' })}>Save test pedal changes</button>
    : null,
}));

vi.mock('../../src/lib/myPedalboardStorage', () => ({
  loadMyPedalboardState: () => libraryState,
  loadMyPedalboardStateFromApi: async () => null,
  saveMyPedalboardState,
  saveMyPedalboardStateToApi: saveMyPedalboardState,
  isPedalboardConfigured: (state: typeof libraryState | null) => state?.setupComplete ?? false,
}));

describe('PedalboardEditor library controls', () => {
  beforeEach(() => {
    libraryState.setupComplete = true;
    saveMyPedalboardState.mockClear();
  });

  it('opens My Pedalboard from the first-run screen and remembers the choice', async () => {
    libraryState.setupComplete = false;
    render(<PedalboardEditor />);

    expect(await screen.findByRole('heading', { name: 'Make Artemis Yours' })).toBeTruthy();
    const openPedalboard = screen.getByRole('button', { name: 'Start Setup' }) as HTMLButtonElement;
    await waitFor(() => expect(openPedalboard.disabled).toBe(false));

    fireEvent.click(openPedalboard);
    const frame = screen.getByTitle('Device Setup') as HTMLIFrameElement;
    fireEvent(window, new MessageEvent('message', { origin: 'http://127.0.0.1:8764', source: frame.contentWindow,
      data: { type: 'artemis-setup-finish', destination: 'pedalboard' } }));
    await waitFor(() => expect(screen.queryByTitle('Device Setup')).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open pedalboard library drawer' })).toBeTruthy();
    await waitFor(() => expect(saveMyPedalboardState).toHaveBeenCalledWith(
      expect.objectContaining({ setupComplete: true }),
      { progressIntent: 'background' },
      1,
    ));
  });

  it('frames category and pedal scrolling with chevrons and removes only the selected library pedal', async () => {
    const { container } = render(<PedalboardEditor />);

    fireEvent.click(screen.getByRole('button', { name: 'Open pedalboard library drawer' }));

    const categoryStrip = screen.getByLabelText('Pedal library categories');
    expect(categoryStrip.querySelector('[data-pedal-library-category-chevron="left"]')).toBeTruthy();
    expect(categoryStrip.querySelector('[data-pedal-library-category-chevron="right"]')).toBeTruthy();

    const pedalStrip = screen.getByLabelText('Scrollable pedal library');
    expect(pedalStrip.querySelector('[data-pedal-library-scroll-chevron="left"]')).toBeTruthy();
    expect(pedalStrip.querySelector('[data-pedal-library-scroll-chevron="right"]')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Tube Screamer from Library' }));

    expect(screen.queryByRole('button', { name: 'Remove Tube Screamer from Library' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Drag Tube Screamer into a loop slot' })).toBeNull();
    expect(container.querySelector('[aria-label="Edit Tube Screamer"]')).toBeTruthy();
    expect(container.querySelector('[data-pedal-library-delete="true"]')).toBeTruthy();

    await waitFor(() => expect(saveMyPedalboardState).toHaveBeenCalledWith(
      expect.objectContaining({
        library: [expect.objectContaining({ id: 'space-echo' })],
        slots: [expect.objectContaining({ id: 'tube-screamer' }), null, null, null, null],
      }),
      { progressIntent: 'background' },
      1,
    ));
  });

  it('edits a library pedal and saves the same appearance to its placed copy', async () => {
    render(<PedalboardEditor />);
    fireEvent.click(screen.getByRole('button', { name: 'Open pedalboard library drawer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Tube Screamer in library' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save test pedal changes' }));
    expect(screen.queryByRole('button', { name: 'Save test pedal changes' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit Renamed drive in library' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close pedalboard library drawer' }));
    expect(screen.getByRole('button', { name: 'Edit Renamed drive', exact: true })).toBeTruthy();
    await waitFor(() => expect(saveMyPedalboardState).toHaveBeenCalledWith(
      expect.objectContaining({
        library: [expect.objectContaining({ id: 'tube-screamer', name: 'Renamed drive', color: '#123456' }), expect.anything()],
        slots: [expect.objectContaining({ id: 'tube-screamer', name: 'Renamed drive', color: '#123456', active: false }), null, null, null, null],
      }),
      { progressIntent: 'background' },
      1,
    ));
  });

});
