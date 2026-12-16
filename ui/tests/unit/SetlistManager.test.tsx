import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { nextDuplicateName, SwipeScrollViewport } from '../../src/components/views/models/manager/managerBrowser';
import { SetlistSongRow } from '../../src/components/views/models/setlist/SetlistSongRow';
import { installRafController } from './rafController';

describe('SetlistManager song rows', () => {
  it('numbers duplicates by family without nesting copy suffixes', () => {
    expect(nextDuplicateName('Show', ['Show'])).toBe('Show [2]');
    expect(nextDuplicateName('Show', ['Show', 'Show [2]'])).toBe('Show [3]');
    expect(nextDuplicateName('Show [2]', ['Show', 'Show [2]'])).toBe('Show [3]');
    expect(nextDuplicateName('A [Special]', ['A [Special]', 'A [Special] [2]'])).toBe('A [Special] [3]');
  });

  it('scrolls from the song title while reserving reordering for the grab handle', () => {
    const raf = installRafController();
    const onDragPointerDown = vi.fn();

    render(
      <SwipeScrollViewport direction="vertical" nativeTouchScroll>
        <SetlistSongRow
          song={{ id: 'setlist-song-1', name: 'First Song' }}
          index={0}
          defaultPresetSlot={1}
          presetButtons={[]}
          onSongClick={vi.fn()}
          onPresetActionTap={vi.fn()}
          isMissing={false}
          isDeleteArmed={false}
          onDeleteActionTap={vi.fn()}
          isDragging={false}
          isDropTarget={false}
          isTapSource={false}
          registerNode={vi.fn()}
          onDragPointerDown={onDragPointerDown}
          onDragPointerMove={vi.fn()}
          onDragPointerUp={vi.fn()}
          onDragPointerCancel={vi.fn()}
          onDragHandleClick={vi.fn()}
          onDragHandleKeyDown={vi.fn()}
        />
      </SwipeScrollViewport>,
    );

    const title = screen.getByRole('button', { name: 'First Song' });
    const handle = screen.getByRole('button', { name: 'Reorder First Song' });
    const viewport = title.closest('.swipe-scroll-viewport') as HTMLDivElement;
    Object.defineProperties(viewport, {
      clientHeight: { configurable: true, value: 300 },
      scrollHeight: { configurable: true, value: 1200 },
    });
    expect(viewport.dataset.nativeTouchScroll).toBe('true');
    expect(viewport.style.touchAction).toBe('pan-y');

    fireEvent.pointerDown(title, {
      pointerId: 4,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 100,
      clientY: 220,
      button: 0,
    });
    fireEvent.pointerMove(title, {
      pointerId: 4,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 100,
      clientY: 100,
    });
    raf.flush(16);

    expect(viewport.scrollTop).toBe(120);
    expect(onDragPointerDown).not.toHaveBeenCalled();

    fireEvent.pointerDown(handle, {
      pointerId: 5,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 20,
      clientY: 100,
      button: 0,
    });

    expect(onDragPointerDown).toHaveBeenCalledOnce();
  });

  it('marks an unresolved setlist song in red', () => {
    render(
      <SetlistSongRow
        song={{ id: 'missing-song', name: 'Gone Song' }}
        index={0}
        defaultPresetSlot={1}
        presetButtons={[]}
        onSongClick={vi.fn()}
        onPresetActionTap={vi.fn()}
        isMissing
        isDeleteArmed={false}
        onDeleteActionTap={vi.fn()}
        isDragging={false}
        isDropTarget={false}
        isTapSource={false}
        registerNode={vi.fn()}
        onDragPointerDown={vi.fn()}
        onDragPointerMove={vi.fn()}
        onDragPointerUp={vi.fn()}
        onDragPointerCancel={vi.fn()}
        onDragHandleClick={vi.fn()}
        onDragHandleKeyDown={vi.fn()}
      />,
    );

    expect(screen.getByText('Gone Song').classList.contains('text-red-300')).toBe(true);
    expect(screen.getByText('Missing').classList.contains('text-red-400')).toBe(true);
    expect(screen.getByText('Gone Song').closest('[data-setlist-song-missing="true"]')).not.toBeNull();
  });
});
