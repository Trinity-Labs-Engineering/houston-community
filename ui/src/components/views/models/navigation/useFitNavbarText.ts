import { useLayoutEffect, type RefObject } from 'react';

/** Fit the centre's text to its actual flex layout, including adjacent icons. */
export function useFitNavbarText(ref: RefObject<HTMLElement | null>, { fillAvailableSpace = false } = {}) {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    let frame = 0;
    let disposed = false;
    const originals = new Map<HTMLElement, { fontSize: string; lineHeight: string; whiteSpace: string }>();
    const fit = () => {
      if (!root.clientWidth || !root.clientHeight) return;
      originals.forEach((style, node) => Object.assign(node.style, style));
      const targets = Array.from(root.querySelectorAll<HTMLElement>('*')).filter(node =>
        !node.closest('svg, [aria-hidden="true"], .sr-only') &&
        (node instanceof HTMLInputElement || Array.from(node.childNodes).some(child => child.nodeType === Node.TEXT_NODE && child.textContent?.trim())));
      const sizes = targets.map(node => {
        if (!originals.has(node)) originals.set(node, { fontSize: node.style.fontSize, lineHeight: node.style.lineHeight, whiteSpace: node.style.whiteSpace });
        return parseFloat(getComputedStyle(node).fontSize) || 16;
      });
      if (!targets.length) return;
      const bounds = root.getBoundingClientRect();
      const apply = (scale: number) => targets.forEach((node, i) => {
        node.style.fontSize = `${sizes[i] * scale}px`;
        node.style.lineHeight = '1.1';
        node.style.whiteSpace = 'nowrap';
      });
      const fits = () => targets.every(node => {
        const box = node.getBoundingClientRect();
        if (!box.width || !box.height) return true;
        if (node instanceof HTMLInputElement) {
          const style = getComputedStyle(node);
          const measure = document.createElement('span');
          Object.assign(measure.style, { position: 'fixed', visibility: 'hidden', whiteSpace: 'pre', font: style.font, letterSpacing: style.letterSpacing });
          measure.textContent = node.value || node.placeholder;
          document.body.append(measure);
          const fitsInput = measure.offsetWidth <= node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
            && measure.offsetHeight <= root.clientHeight - 8;
          measure.remove();
          return fitsInput;
        }
        return Array.from(node.childNodes).filter(child => child.nodeType === Node.TEXT_NODE && child.textContent?.trim()).every(child => {
          const range = document.createRange();
          range.selectNodeContents(child);
          const text = range.getBoundingClientRect();
          return text.left >= Math.max(bounds.left, box.left) - .5 && text.right <= Math.min(bounds.right, box.right) + .5
            && text.top >= bounds.top + 2 && text.bottom <= bounds.bottom - 2;
        });
      });
      let low = .05;
      let high = root.clientHeight / Math.max(...sizes);
      for (let i = 0; i < 11; i++) {
        const mid = (low + high) / 2;
        apply(mid);
        if (fits()) low = mid; else high = mid;
      }
      apply(fillAvailableSpace ? low : low * .64);
      if (!fillAvailableSpace) targets.forEach(node => { node.style.lineHeight = '1.25'; });
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); };
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    resize?.observe(root);
    const mutations = new MutationObserver(schedule);
    mutations.observe(root, { childList: true, subtree: true, characterData: true });
    root.addEventListener('input', schedule);
    window.addEventListener('resize', schedule);
    document.fonts?.ready.then(() => { if (!disposed) schedule(); });
    schedule();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      resize?.disconnect();
      mutations.disconnect();
      root.removeEventListener('input', schedule);
      window.removeEventListener('resize', schedule);
      originals.forEach((style, node) => Object.assign(node.style, style));
    };
  }, [fillAvailableSpace, ref]);
}
