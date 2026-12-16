import { useCallback, useEffect, useRef } from 'react';

/** Defer opening until a second tap has had a chance to toggle bypass. */
export function useEditorTap(onTap: () => void, onDoubleTap: () => void) {
  const callbacks = useRef({ onTap, onDoubleTap });
  callbacks.current = { onTap, onDoubleTap };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);
  const tap = useCallback(() => {
    if (timer.current !== null) {
      cancel();
      callbacks.current.onDoubleTap();
    } else {
      timer.current = setTimeout(() => {
        timer.current = null;
        callbacks.current.onTap();
      }, 300);
    }
  }, [cancel]);
  return { tap, cancel };
}
