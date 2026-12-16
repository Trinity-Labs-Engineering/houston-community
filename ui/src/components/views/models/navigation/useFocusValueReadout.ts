import { useEffect, useState, type RefObject } from 'react';

/** Follow only the slider being edited. Meter and modulation updates also change ARIA values. */
export function useFocusValueReadout(nav: RefObject<HTMLElement>, title: string) {
  const [readout, setReadout] = useState('');
  useEffect(() => {
    const root = nav.current?.closest('[data-focus-mode-page]') ?? nav.current?.parentElement?.parentElement;
    if (!root) return;
    let timer = 0;
    let observer: MutationObserver | undefined;
    setReadout('');
    const start = (event: Event) => {
      const slider = event.target instanceof Element && event.target.closest('[role="slider"], input[type="range"]');
      observer?.disconnect();
      if (!slider || slider.getAttribute('aria-disabled') === 'true') return;
      const update = () => {
        const value = slider.getAttribute('aria-valuetext') ?? slider.getAttribute('aria-valuenow') ?? (slider as HTMLInputElement).value;
        setReadout(`${slider.getAttribute('aria-label') ?? ''} · ${value}`);
        window.clearTimeout(timer);
      };
      observer = new MutationObserver(update);
      observer.observe(slider, { attributes: true, attributeFilter: ['aria-valuetext', 'aria-valuenow', 'value'] });
    };
    const stop = () => {
      if (!observer) return;
      observer.disconnect();
      observer = undefined;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setReadout(''), 1100);
    };
    root.addEventListener('pointerdown', start, true);
    root.addEventListener('keydown', start, true);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('keyup', stop);
    window.addEventListener('blur', stop);
    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
      root.removeEventListener('pointerdown', start, true);
      root.removeEventListener('keydown', start, true);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('keyup', stop);
      window.removeEventListener('blur', stop);
    };
  }, [nav, title]);
  return readout;
}
