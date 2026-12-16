import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel } from '../ui/alert-dialog';
import { FLAME_THEME_COLOR } from '../../../../lib/themeColorChoices';

export function ParallelBusRequiredDialog({ open, onClose, reason }: {
  open: boolean;
  onClose: () => void;
  reason: 'outputs' | 'unmute';
}) {
  return (
    <AlertDialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <AlertDialogContent className="sm:max-w-2xl" style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface)', color: 'var(--app-text-primary)' }}>
        <AlertDialogHeader>
          <AlertDialogTitle className="text-2xl leading-snug">
            {reason === 'unmute' ? 'Add Bus B to unmute it' : 'Outputs Are Fixed to MIX'}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-xl leading-relaxed" style={{ color: 'var(--app-text-muted)' }}>
            {reason === 'unmute'
              ? 'Bus B stays muted until a parallel path is added. Add parallel Bus B in the preset editor to use its Dry or Effects path.'
              : 'Without a parallel Bus B, Path A feeds both MIX outputs through the separate L6 and L7 loops. Add parallel Bus B to change output routing.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-14 border-transparent px-6 text-lg hover:brightness-110 focus-visible:ring-2 focus-visible:ring-[#F15025]"
            style={{ backgroundColor: FLAME_THEME_COLOR, color: '#FFFFFF' }} onClick={onClose}>
            Got It
          </AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
