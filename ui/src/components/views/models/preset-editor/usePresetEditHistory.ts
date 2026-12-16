import { useLayoutEffect, useRef, useState } from 'react';

const HISTORY_LIMIT = 30;
type Direction = 'undo' | 'redo';
type Entry<T> = { draft: T; signature: string };

export function usePresetEditHistory<T>(draft: T, signature: string, ready: boolean) {
  const history = useRef({
    present: null as Entry<T> | null,
    undo: [] as Entry<T>[],
    redo: [] as Entry<T>[],
    restoring: false,
  });
  const [availability, setAvailability] = useState({ canUndo: false, canRedo: false });
  const [restoring, setRestoring] = useState(false);

  const updateAvailability = () => {
    const canUndo = history.current.undo.length > 0;
    const canRedo = history.current.redo.length > 0;
    setAvailability((current) => current.canUndo === canUndo && current.canRedo === canRedo
      ? current : { canUndo, canRedo });
  };

  useLayoutEffect(() => {
    const current = history.current;
    if (!ready) {
      if (current.present) {
        history.current = { present: null, undo: [], redo: [], restoring: false };
        updateAvailability();
      }
      return;
    }
    if (current.restoring) return;

    const previous = current.present;
    current.present = { draft, signature };
    if (previous && previous.signature !== signature) {
      current.undo = [...current.undo.slice(1 - HISTORY_LIMIT), previous];
      current.redo = [];
      updateAvailability();
    }
  });

  const step = async (direction: Direction, restore: (target: T, previous: T) => Promise<boolean>) => {
    const current = history.current;
    const target = current[direction].at(-1);
    if (!ready || !target || !current.present || current.restoring) return;

    current.restoring = true;
    setRestoring(true);
    try {
      if (await restore(target.draft, current.present.draft) && history.current === current) {
        const opposite = direction === 'undo' ? 'redo' : 'undo';
        current[opposite].push(current.present);
        current[direction].pop();
        current.present = target;
        updateAvailability();
      }
    } finally {
      current.restoring = false;
      setRestoring(false);
    }
  };

  return { ...availability, restoring, step };
}
