import { useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { dismissOnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import '../PowerConfirmation.css';

interface Decision {
  type: 'delete' | 'warning';
  name: string;
  description: string;
  details: string[];
  confirmLabel: string;
  onConfirm: () => void;
  checking?: boolean;
}

export function useManagerDecision() {
  const [decision, setDecision] = useState<Decision | null>(null);
  const requestId = useRef(0);
  const close = () => { requestId.current += 1; setDecision(null); };
  const warn = (name: string, description: string, details: string[], onConfirm: () => void) => {
    requestId.current += 1;
    dismissOnScreenKeyboard();
    setDecision({ type: 'warning', name, description, details, confirmLabel: 'Open Anyway', onConfirm });
  };
  const remove = (name: string, kind: string, onConfirm: () => void, findReferences?: () => Promise<string[]>) => {
    const currentId = ++requestId.current;
    dismissOnScreenKeyboard();
    const description = `Delete “${name}”?`;
    setDecision({ type: 'delete', name, description, details: [], confirmLabel: 'Delete', onConfirm, checking: Boolean(findReferences) });
    if (!findReferences) return;
    void findReferences().then((references) => {
      if (requestId.current !== currentId) return;
      setDecision((current) => current ? { ...current, checking: false, details: references.length ? [`Used By ${kind}:`, ...references] : [`No ${kind} Use This Item.`] } : null);
    }).catch(() => {
      if (requestId.current !== currentId) return;
      setDecision((current) => current ? { ...current, checking: false, details: [`Could Not Check Which ${kind} Use This Item.`] } : null);
    });
  };
  return { decision, close, warn, remove };
}

export function ManagerDecisionDialog({ state }: { state: ReturnType<typeof useManagerDecision> }) {
  const { decision, close } = state;
  return (
    <Dialog.Root open={Boolean(decision)} onOpenChange={(open) => { if (!open) close(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="power-confirmation-overlay power-confirmation-standalone-overlay" style={{ zIndex: 30000 }} />
        {decision ? <Dialog.Content
          className="power-confirmation-standalone"
          style={{ '--confirmation-accent': decision.type === 'delete' ? '#e63946' : '#F15025', zIndex: 30001 } as React.CSSProperties}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <div className="power-confirmation-heading">
            {decision.type === 'delete' ? <Trash2 aria-hidden="true" /> : <AlertTriangle aria-hidden="true" />}
            <div>
              <Dialog.Title>{decision.type === 'delete' ? 'Confirm Deletion?' : 'Missing Items'}</Dialog.Title>
              <Dialog.Description>{decision.description}</Dialog.Description>
            </div>
          </div>
          {decision.type === 'delete' ? <p className="m-0 text-[2rem] font-bold leading-tight text-[#F15025]">This Cannot Be Undone</p> : null}
          {decision.checking ? <p role="status" className="m-0 text-xl">Checking Where This Is Used…</p> : null}
          {decision.details.length ? <div className="max-h-[28vh] overflow-y-auto text-left text-xl leading-snug" aria-label="Details">
            {decision.details.map((detail, index) => <p key={index} className="my-1 break-words">{detail}</p>)}
          </div> : null}
          <div className="power-confirmation-actions">
            <button type="button" className="power-confirmation-cancel" onClick={close}>Go Back</button>
            <button type="button" className={`power-confirmation-primary ${decision.type === 'delete' ? 'power-confirmation-danger' : ''}`} disabled={decision.checking} onClick={() => { const action = decision.onConfirm; close(); action(); }}>{decision.confirmLabel}</button>
          </div>
        </Dialog.Content> : null}
      </Dialog.Portal>
    </Dialog.Root>
  );
}
