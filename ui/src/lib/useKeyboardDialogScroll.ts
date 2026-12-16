import { useEffect, useRef } from 'react';

export function useKeyboardDialogScroll(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      const field = document.activeElement;
      if (field instanceof HTMLInputElement && dialog.contains(field)) {
        field.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });
    observer.observe(dialog);
    return () => observer.disconnect();
  }, [open]);

  return ref;
}
