import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { Usb } from 'lucide-react';
import './usbConfirmation.css';

export function UsbTransferConfirmation({ enable, hostConnected, busy, disabled, error, onCancel, onConfirm }: {
  enable: boolean;
  hostConnected?: boolean;
  busy: boolean;
  disabled?: boolean;
  error?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return <AlertDialog.Root open onOpenChange={open => { if (!open && !busy) onCancel(); }}>
    <AlertDialog.Portal>
      <AlertDialog.Overlay className="usb-confirm-overlay" />
      <AlertDialog.Content className="usb-confirm-dialog">
        <div className="usb-confirm-heading">
          <Usb size={30} aria-hidden="true" />
          <div>
            <AlertDialog.Title>{enable ? 'Enable USB Data Transfer?' : 'Finish USB Data Transfer?'}</AlertDialog.Title>
            <AlertDialog.Description>{enable
              ? 'Artemis pauses local file access while your computer uses the transfer drive. Eject the drive on your computer when you finish.'
              : 'Confirm that you have safely ejected the Artemis drive from your computer.'}</AlertDialog.Description>
          </div>
        </div>
        {!enable && hostConnected && <p className="usb-confirm-warning">A USB host still appears to be connected.</p>}
        {error && <p className="usb-confirm-warning" role="alert">{error}</p>}
        <div className="usb-confirm-actions">
          <AlertDialog.Cancel disabled={busy}>Cancel</AlertDialog.Cancel>
          <button type="button" disabled={busy || disabled} onClick={onConfirm}>
            {busy ? 'Please Wait…' : enable ? 'Enable Transfer' : 'Drive Ejected'}
          </button>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Portal>
  </AlertDialog.Root>;
}
