import { Undo2 } from 'lucide-react';

export function PrototypeEditFeedback({ message, undoLabel, onUndo, inline = false, hidden = false }: {
  message: string; undoLabel?: string; onUndo: () => void; inline?: boolean; hidden?: boolean;
}) {
  if (hidden || !message && !undoLabel) return null;
  return <div className={`prototype-edit-feedback ${inline ? 'inline' : ''}`}>
    <span role="status">{message || undoLabel}</span>
    {undoLabel && <button type="button" onClick={onUndo} title={`Undo: ${undoLabel}`}>
      <Undo2 size={20} aria-hidden="true" /> Undo
    </button>}
  </div>;
}
