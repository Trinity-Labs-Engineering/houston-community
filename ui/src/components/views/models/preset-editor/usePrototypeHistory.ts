import { useCallback, useReducer, type SetStateAction } from 'react';
import type { PrototypePreset } from '../../../../lib/prototypePresetState';

interface Edit { before: PrototypePreset; label: string }
interface History { present: PrototypePreset; past: Edit[] }
type Action = { type: 'edit'; change: SetStateAction<PrototypePreset>; label: string } | { type: 'undo' };

function reduce(history: History, action: Action): History {
  if (action.type === 'undo') {
    const edit = history.past.at(-1);
    return edit ? { present: edit.before, past: history.past.slice(0, -1) } : history;
  }
  const present = typeof action.change === 'function' ? action.change(history.present) : action.change;
  if (present === history.present) return history;
  return { present, past: [...history.past.slice(-29), { before: history.present, label: action.label }] };
}

/** In-memory history for this playground only. Every edit is recorded so undo
 * cannot accidentally discard a newer change made in a folder editor. */
export function usePrototypeHistory(initial: () => PrototypePreset) {
  const [history, dispatch] = useReducer(reduce, undefined, () => ({ present: initial(), past: [] }));
  const setState = useCallback((change: SetStateAction<PrototypePreset>, label = 'Preset updated') => {
    dispatch({ type: 'edit', change, label });
  }, []);
  const undo = useCallback(() => dispatch({ type: 'undo' }), []);
  return { state: history.present, setState, undo, undoLabel: history.past.at(-1)?.label };
}
