import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogTitle,
} from '../ui/alert-dialog';

export function BankWarningDialog({ message, onClose, onRemove, title, removeLabel = 'Bypass and Remove' }: {
  message: string;
  onClose: () => void;
  onRemove?: () => void;
  title?: string;
  removeLabel?: string;
}) {
  return (
    <AlertDialog open={Boolean(message)} onOpenChange={open => { if (!open) onClose(); }}>
      <AlertDialogContent overlayClassName="z-[520]" className="z-[521] gap-6 rounded-3xl border-white/20 bg-zinc-950 p-6 text-white sm:max-w-3xl sm:p-9">
        <AlertDialogTitle className="text-3xl sm:text-4xl">
          {title ?? (onRemove ? 'Effect Used by Snapshots' : 'Bank Warning')}
        </AlertDialogTitle>
        <AlertDialogDescription className="text-xl leading-snug text-white/85 sm:text-2xl">
          {message}
        </AlertDialogDescription>
        <AlertDialogFooter className="flex-wrap gap-3">
          <AlertDialogCancel className="min-h-14 bg-zinc-800 px-6 text-xl text-white">
            {onRemove ? 'Cancel' : 'OK'}
          </AlertDialogCancel>
          {onRemove && <AlertDialogAction onClick={onRemove} className="min-h-14 bg-[#F15025] px-6 text-xl text-white">
            {removeLabel}
          </AlertDialogAction>}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
