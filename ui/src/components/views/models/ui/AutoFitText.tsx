import { useLayoutEffect, useRef } from 'react';

interface AutoFitTextProps {
  text: string;
  className?: string;
  containerClassName?: string;
  'data-testid'?: string;
}

/**
 * Renders text at its normal CSS font size, reducing it only when it would
 * overflow the available width. The text stays on one line so scaling is
 * predictable and nearby controls keep their reserved space.
 */
export function AutoFitText({
  text,
  className = '',
  containerClassName = '',
  'data-testid': testId,
}: AutoFitTextProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const textElement = textRef.current;
    if (!container || !textElement) return undefined;

    let animationFrame: number | null = null;
    let disposed = false;

    const fitText = () => {
      textElement.style.fontSize = '';

      const availableWidth = container.clientWidth;
      const naturalWidth = textElement.scrollWidth;
      if (availableWidth <= 0 || naturalWidth <= availableWidth) return;

      const defaultFontSize = Number.parseFloat(window.getComputedStyle(textElement).fontSize);
      if (!Number.isFinite(defaultFontSize) || defaultFontSize <= 0) return;

      // Leave a fraction of a pixel of breathing room for browser rounding.
      const fittedFontSize = defaultFontSize * (availableWidth / naturalWidth) * 0.995;
      textElement.style.fontSize = `${fittedFontSize}px`;
    };

    const scheduleFit = () => {
      if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
      animationFrame = window.requestAnimationFrame(() => {
        animationFrame = null;
        fitText();
      });
    };

    fitText();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleFit);
    observer?.observe(container);

    void document.fonts?.ready.then(() => {
      if (!disposed) scheduleFit();
    });

    return () => {
      disposed = true;
      observer?.disconnect();
      if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
    };
  }, [text]);

  return (
    <div ref={containerRef} className={`w-full min-w-0 overflow-hidden ${containerClassName}`} data-testid={testId}>
      <span ref={textRef} className={`inline-block whitespace-nowrap ${className}`}>{text}</span>
    </div>
  );
}
