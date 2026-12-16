import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AutoFitText } from '../../src/components/views/models/ui/AutoFitText';

describe('AutoFitText', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockWidths(availableWidth: number, naturalWidth: number) {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function () {
      return this.dataset.testid === 'title' ? availableWidth : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function () {
      return this.tagName === 'SPAN' ? naturalWidth : 0;
    });
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ fontSize: '100px' } as CSSStyleDeclaration);
  }

  it('keeps the default font size when the text fits', () => {
    mockWidths(600, 500);

    render(<AutoFitText text="Short song" data-testid="title" />);

    expect(screen.getByText('Short song').style.fontSize).toBe('');
  });

  it('reduces the font size when the text is wider than its container', () => {
    mockWidths(500, 1000);

    render(<AutoFitText text="A very long song title" data-testid="title" />);

    expect(Number.parseFloat(screen.getByText('A very long song title').style.fontSize)).toBeCloseTo(49.75);
  });

  it('refits when the title changes', () => {
    let naturalWidth = 400;
    mockWidths(500, naturalWidth);
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function () {
      return this.tagName === 'SPAN' ? naturalWidth : 0;
    });
    const view = render(<AutoFitText text="Short song" data-testid="title" />);
    expect(screen.getByText('Short song').style.fontSize).toBe('');

    naturalWidth = 1000;
    view.rerender(<AutoFitText text="A much longer song title" data-testid="title" />);

    expect(Number.parseFloat(screen.getByText('A much longer song title').style.fontSize)).toBeCloseTo(49.75);
  });
});
