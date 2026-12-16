import { useEffect, useId, type KeyboardEventHandler, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { LogOut, Save, X } from 'lucide-react';
import { dismissOnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { FLAME_THEME_COLOR } from '../../../../lib/themeColorChoices';
import { usePinnedOskSafeArea } from '../../../../lib/usePinnedOskSafeArea';
import {
  EDIT_DIALOG_MAX_HEIGHT,
  EDIT_DIALOG_RADIUS,
  EDIT_DIALOG_WIDTH,
} from './EditDialogTheme';
import './saveChangesDialog.css';

interface SaveChangesDialogProps {
  open: boolean;
  itemName?: string;
  saveLabel?: string;
  dontSaveLabel?: string;
  busy?: boolean;
  canSave?: boolean;
  error?: string;
  children?: ReactNode;
  onBack: () => void;
  onDontSave: () => void;
  onSave: () => void;
}

interface SaveChangesNameFieldProps {
  label: string;
  value: string;
  maxLength?: number;
  onChange: (value: string) => void;
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
}

export function SaveChangesNameField({
  label,
  value,
  maxLength = 48,
  onChange,
  onKeyDown,
}: SaveChangesNameFieldProps) {
  return (
    <label
      data-save-changes-name
      className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-3 text-[1.5rem] font-semibold leading-tight sm:gap-4"
      style={{ color: 'var(--app-text-secondary, rgba(255, 255, 255, 0.78))' }}
    >
      <span className="whitespace-nowrap text-left tracking-wide">{label}</span>
      <input
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === 'Escape') {
            // Save-dialog keyboard actions must behave like their buttons:
            // release focus and remove the OSK before changing screens.
            event.preventDefault();
            event.stopPropagation();
            dismissOnScreenKeyboard();
          }
          onKeyDown?.(event);
        }}
        maxLength={maxLength}
        aria-label={label}
        className="h-14 min-w-0 w-full rounded-2xl border px-3 text-[1.65rem] font-semibold leading-tight shadow-inner placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[#F15025] sm:px-5"
        style={{
          borderColor: 'rgba(255, 255, 255, 0.2)',
          backgroundColor: '#141419',
          color: '#FFFFFF',
          caretColor: '#FFFFFF',
          boxShadow: 'inset 0 2px 8px rgba(0, 0, 0, 0.32)',
        }}
      />
    </label>
  );
}

export function SaveChangesDialog({
  open,
  itemName = 'Your Changes',
  saveLabel = 'Save',
  dontSaveLabel = "Don't Save",
  busy = false,
  canSave = true,
  error = '',
  children,
  onBack,
  onDontSave,
  onSave,
}: SaveChangesDialogProps) {
  const dialogSafeArea = usePinnedOskSafeArea(open, '--osk-visible-height');
  const titleId = useId();
  const dismissKeyboardAndRun = (action: () => void) => {
    dismissOnScreenKeyboard();
    action();
  };

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || busy) return;
      event.preventDefault();
      dismissKeyboardAndRun(onBack);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [busy, onBack, open]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      data-save-changes-overlay
      data-osk-overlay="true"
      data-osk-persistent="true"
      data-osk-no-scroll="true"
      className="fixed inset-0 z-[400] flex items-center justify-center overflow-hidden bg-black/75 backdrop-blur-sm transition-[padding] duration-200 ease-out"
      style={{
        ['--osk-safe-area' as '--osk-safe-area']: dialogSafeArea,
        paddingTop: 'var(--dialog-edge-gap)',
        paddingRight: 'var(--dialog-edge-gap)',
        paddingBottom: `calc(${dialogSafeArea} + var(--dialog-edge-gap))`,
        paddingLeft: 'var(--dialog-edge-gap)',
      }}
      onClick={() => {
        if (!busy) dismissKeyboardAndRun(onBack);
      }}
    >
      <section
        data-save-changes-dialog
        data-osk-modal="true"
        data-osk-persistent="true"
        data-osk-no-scroll="true"
        data-osk-keep-controls="true"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-save-changes-layout="wide"
        className="relative min-h-0 w-full overflow-hidden border shadow-2xl"
        style={{
          width: EDIT_DIALOG_WIDTH,
          maxWidth: EDIT_DIALOG_WIDTH,
          maxHeight: EDIT_DIALOG_MAX_HEIGHT,
          borderRadius: EDIT_DIALOG_RADIUS,
          borderColor: 'rgba(241, 80, 37, 0.34)',
          background: 'var(--app-surface)',
          color: 'var(--app-text-primary, #ffffff)',
          boxShadow: '0 28px 80px rgba(0, 0, 0, 0.58), 0 0 0 1px rgba(255, 255, 255, 0.04)',
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <header
          className="flex min-w-0 items-center gap-3 border-b px-5 py-4 lg:px-6"
          style={{
            borderColor: 'rgba(255, 255, 255, 0.09)',
          }}
        >
          <div
            className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-white sm:flex"
            style={{
              backgroundColor: FLAME_THEME_COLOR,
            }}
          >
            <Save className="size-7" aria-hidden="true" />
          </div>
          <h2 id={titleId} className="min-w-0 flex-1 text-[2.05rem] font-bold leading-none tracking-tight sm:text-[2.45rem]">
            Save {itemName}?
          </h2>
          <button
            type="button"
            data-osk-dismiss="true"
            disabled={busy}
            onClick={() => dismissKeyboardAndRun(onBack)}
            aria-label="Close save dialog"
            title="Keep Editing"
            className="flex size-12 shrink-0 items-center justify-center rounded-xl border-2 transition hover:brightness-125 disabled:opacity-45"
            style={{
              borderColor: FLAME_THEME_COLOR,
              backgroundColor: 'rgba(241, 80, 37, 0.12)',
              color: FLAME_THEME_COLOR,
            }}
          >
            <X className="size-7" aria-hidden="true" />
          </button>
        </header>

        <div data-save-changes-editor className="grid min-w-0 gap-3 p-5 lg:p-6">
          {children}
          {error ? (
            <p data-save-changes-error role="alert" className="m-0 min-w-0 break-words text-center text-[1.2rem] font-semibold leading-tight text-red-300">{error}</p>
          ) : null}
          <footer
            data-save-changes-actions
            className="min-w-0 w-full"
          >
            <div className="grid min-w-0 grid-cols-2 gap-2 sm:gap-3">
              <button
                type="button"
                data-osk-dismiss="true"
                disabled={busy}
                onClick={() => dismissKeyboardAndRun(onDontSave)}
                className="flex h-16 items-center justify-center gap-2 rounded-2xl border px-2 text-center text-[1.4rem] font-bold leading-tight transition hover:brightness-125 disabled:opacity-45 sm:px-4 sm:text-[1.6rem]"
                style={{
                  borderColor: 'rgba(255, 255, 255, 0.18)',
                  backgroundColor: 'rgba(255, 255, 255, 0.065)',
                  color: '#FFFFFF',
                }}
              >
                <LogOut className="hidden size-6 shrink-0 sm:block" aria-hidden="true" />
                {dontSaveLabel}
              </button>
              <button
                data-save-changes-primary
                data-osk-dismiss="true"
                autoFocus
                type="button"
                disabled={busy || !canSave}
                onClick={() => dismissKeyboardAndRun(onSave)}
                className="flex h-16 items-center justify-center gap-2 rounded-2xl border border-transparent px-2 text-center text-[1.4rem] font-black leading-tight text-white transition hover:brightness-110 focus-visible:ring-2 focus-visible:ring-white disabled:opacity-45 sm:px-4 sm:text-[1.6rem]"
                style={{
                  backgroundColor: FLAME_THEME_COLOR,
                  color: '#FFFFFF',
                }}
              >
                <Save className="hidden size-6 shrink-0 sm:block" aria-hidden="true" />
                {busy ? 'Saving…' : saveLabel}
              </button>
            </div>
          </footer>
        </div>
      </section>
    </div>,
    document.body,
  );
}
