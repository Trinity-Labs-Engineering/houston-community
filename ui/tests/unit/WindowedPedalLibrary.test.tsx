import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WindowedPedalLibrary } from '../../src/components/views/models/pedals/WindowedPedalLibrary';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';
import { installRafController } from './rafController';

const pedals: Pedal[] = Array.from({ length: 70 }, (_, index) => ({
  id: `pedal-${index}`, name: `Pedal ${index}`, type: 'delay', color: '#123456', shape: 'rounded',
}));
const renderPedal = (pedal: Pedal) => <button>{pedal.name}</button>;

describe('WindowedPedalLibrary', () => {
  it('bounds mounted cards while scrolling and retains the captured source', () => {
    const raf = installRafController();
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    const { container, rerender } = render(<WindowedPedalLibrary pedals={pedals} renderPedal={renderPedal} draggedPedalId="pedal-0" />);
    expect(screen.getAllByRole('button').length).toBeLessThan(10);
    const viewport = container.querySelector('.swipe-scroll-viewport')!;
    viewport.scrollLeft = 30 * 186;
    fireEvent.scroll(viewport);
    raf.flush();
    expect(screen.getByText('Pedal 30')).toBeTruthy();
    expect(screen.getByText('Pedal 0')).toBeTruthy();
    expect(screen.queryByText('Pedal 15')).toBeNull();
    expect(screen.getAllByRole('button').length).toBeLessThan(10);
    rerender(<WindowedPedalLibrary pedals={pedals} renderPedal={renderPedal} />);
    expect(screen.queryByText('Pedal 0')).toBeNull();
    width.mockRestore();
  });

  it('mounts and scrolls to offscreen footswitch selections and resets with a new category', () => {
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    const { container, rerender } = render(<WindowedPedalLibrary pedals={pedals} renderPedal={renderPedal} />);
    rerender(<WindowedPedalLibrary pedals={pedals} renderPedal={renderPedal} selectedPedalId="pedal-69" />);
    expect(screen.getByText('Pedal 69')).toBeTruthy();
    expect(container.querySelector('.swipe-scroll-viewport')!.scrollLeft).toBeGreaterThan(0);
    rerender(<WindowedPedalLibrary key="new-category" pedals={pedals.slice(0, 2)} renderPedal={renderPedal} />);
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(container.querySelector('.swipe-scroll-viewport')!.scrollLeft).toBe(0);
    width.mockRestore();
  });

  it('jumps through a continuous grouped catalog, reports scrolling, and retains captured cards', () => {
    const raf = installRafController();
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    const categories = [
      { id: 'delay', label: 'Delay', startIndex: 0, count: 30 },
      { id: 'mod', label: 'Modulation', startIndex: 30, count: 30 },
      { id: 'gate', label: 'Gate', startIndex: 60, count: 10 },
    ];
    const onCategoryChange = vi.fn();
    const props = { pedals, categories, renderPedal, onCategoryChange, draggedPedalId: 'pedal-0' };
    const { container, rerender } = render(<WindowedPedalLibrary {...props} initialCategoryId="delay" />);
    const viewport = container.querySelector('.swipe-scroll-viewport') as HTMLElement;
    expect(container.querySelectorAll('[data-pedal-library-category]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-pedal-library-category-divider]')).toHaveLength(2);
    rerender(<WindowedPedalLibrary {...props} categoryNavigation={{ id: 'gate', request: 1 }} />);
    expect(viewport.scrollLeft).toBeGreaterThan(0);
    expect(onCategoryChange).toHaveBeenLastCalledWith('gate');
    expect(screen.getByText('Pedal 60')).toBeTruthy();
    expect(screen.getByText('Pedal 0')).toBeTruthy();
    expect(screen.queryByText('Pedal 15')).toBeNull();
    expect(screen.getAllByRole('button').length).toBeLessThan(12);
    viewport.scrollLeft = 0;
    fireEvent.scroll(viewport);
    raf.flush();
    expect(onCategoryChange).toHaveBeenLastCalledWith('delay');
    rerender(<WindowedPedalLibrary {...props} selectedPedalId="pedal-69" />);
    expect(screen.getByText('Pedal 69')).toBeTruthy();
    expect(screen.getByText('Pedal 0')).toBeTruthy();
    expect(viewport.scrollLeft).toBeGreaterThan(0);
    width.mockRestore();
  });

  it('keeps the requested empty end section reachable when the viewport and artwork resize', () => {
    const raf = installRafController();
    let viewportWidth = 400;
    let viewportHeight = 136;
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => viewportWidth);
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => viewportHeight);
    const onCategoryChange = vi.fn();
    const { container } = render(<WindowedPedalLibrary pedals={pedals} renderPedal={renderPedal} fitHeight
      categories={[{ id: 'delay', label: 'Delay', startIndex: 0, count: 70 }, { id: 'gate', label: 'Gate', startIndex: 70, count: 0 }]}
      initialCategoryId="gate" onCategoryChange={onCategoryChange} />);
    const viewport = container.querySelector('.swipe-scroll-viewport') as HTMLElement;
    const content = container.querySelector('[data-windowed-pedal-library]') as HTMLElement;
    const initialLeft = viewport.scrollLeft;
    expect(initialLeft).toBeCloseTo(Number.parseFloat(content.style.width) - viewportWidth);
    viewportWidth = 560;
    viewportHeight = 236;
    fireEvent(window, new Event('resize'));
    raf.flush();
    expect(viewport.scrollLeft).toBeGreaterThan(initialLeft);
    expect(viewport.scrollLeft).toBeCloseTo(Number.parseFloat(content.style.width) - viewportWidth);
    expect(onCategoryChange).toHaveBeenLastCalledWith('gate');
    expect(screen.getByText('All gate pedals are already in this loop.')).toBeTruthy();
    width.mockRestore();
    height.mockRestore();
  });
});
