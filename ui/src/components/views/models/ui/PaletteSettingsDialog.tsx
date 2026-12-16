import { translate } from '../../../../../../../i18n';
import { useEffect } from 'react';
import { dismissOnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { useKeyboardDialogScroll } from '../../../../lib/useKeyboardDialogScroll';
import { Label } from './label';
import { PaletteSwatchSelector } from './PaletteSwatchSelector';
import {
  EDIT_DIALOG_OVERLAY,
  EDIT_DIALOG_RADIUS,
  EDIT_DIALOG_SURFACE_STYLE,
  EDIT_DIALOG_WIDTH,
} from './EditDialogTheme';

interface PaletteSettingsDialogProps {
  open: boolean;
  itemLabel: 'Preset' | 'Song' | 'Setlist';
  name: string;
  tag: string;
  color: string;
  colors: string[];
  nameMaxLength?: number;
  busy?: boolean;
  error?: string;
  onClose: () => void;
  onDone: () => void;
  onNameChange: (value: string) => void;
  onTagChange: (value: string) => void;
  onColorChange: (value: string) => void;
}

export function PaletteSettingsDialog({
  open,
  itemLabel,
  name,
  tag,
  color,
  colors,
  nameMaxLength = 48,
  busy = false,
  error,
  onClose,
  onDone,
  onNameChange,
  onTagChange,
  onColorChange,
}: PaletteSettingsDialogProps) {
  const displayedItem = translate(itemLabel);
  const dialogRef = useKeyboardDialogScroll(open);
  const inputId = `${itemLabel.toLowerCase()}-settings-name`;
  const dismissKeyboardAndRun = (action: () => void) => {
    dismissOnScreenKeyboard();
    action();
  };

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose, open]);

  if (!open) {
    return null;
  }

  return (
    <div
      data-osk-overlay="true"
      data-osk-persistent="true"
      data-osk-no-scroll="true"
      className="fixed inset-0 z-[340] flex items-center justify-center overflow-hidden backdrop-blur-sm"
      style={{
        background: EDIT_DIALOG_OVERLAY,
        paddingTop: 'var(--dialog-edge-gap)',
        paddingRight: 'var(--dialog-edge-gap)',
        paddingBottom: 'calc(var(--osk-visible-height, 0px) + var(--dialog-edge-gap))',
        paddingLeft: 'var(--dialog-edge-gap)',
      }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={translate('Edit {0}', displayedItem.toLowerCase())}
        ref={dialogRef}
        data-osk-modal="true"
        data-osk-no-scroll="true"
        data-osk-persistent="true"
        data-osk-keep-controls="true"
        data-palette-settings-dialog={itemLabel.toLowerCase()}
        className="flex min-h-0 w-full flex-col overflow-y-auto overscroll-contain border shadow-2xl"
        style={{
          ...EDIT_DIALOG_SURFACE_STYLE,
          ['--dialog-modal-width' as '--dialog-modal-width']: EDIT_DIALOG_WIDTH,
          width: EDIT_DIALOG_WIDTH,
          maxWidth: EDIT_DIALOG_WIDTH,
          maxHeight: '100%',
          height: 'auto',
          borderRadius: EDIT_DIALOG_RADIUS,
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <fieldset disabled={busy} className="grid min-w-0 content-start gap-3 p-4 lg:p-5">
          <div className="grid grid-cols-[8.75rem_minmax(0,1fr)] items-center gap-3">
            <Label
              htmlFor={inputId}
              className="justify-start text-left text-[1.22rem] font-semibold leading-none tracking-wide"
              style={{ color: 'var(--app-text-secondary)' }}
            >
              {translate('{0} Name', displayedItem)}
            </Label>
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(20rem,24rem)] items-center gap-3">
              <input
                id={inputId}
                value={name}
                onChange={(event) => onNameChange(event.target.value)}
                maxLength={nameMaxLength}
                className="h-[3.5rem] w-full rounded-[1rem] border px-5 text-[1.2rem] font-semibold text-white placeholder:text-white/30 focus:outline-none"
                style={{
                  borderColor: 'var(--app-border)',
                  backgroundColor: 'var(--app-surface-inset)',
                }}
              />
              <div className="grid w-full max-w-[24rem] grid-cols-2 gap-2 justify-self-end">
                <button
                  type="button"
                  data-osk-dismiss="true"
                  onClick={() => dismissKeyboardAndRun(onClose)}
                  className="app-dialog-control app-dialog-control--nav app-dialog-control--neutral !min-h-[3.5rem]"
                >
                  Back
                </button>
                <button
                  type="button"
                  data-osk-dismiss="true"
                  onClick={() => dismissKeyboardAndRun(onDone)}
                  className="app-dialog-control app-dialog-control--nav app-dialog-control--primary !min-h-[3.5rem]"
                >
                  Done
                </button>
              </div>
            </div>
          </div>

          <div className="grid min-w-0 grid-cols-[8.75rem_minmax(0,1fr)] items-center gap-3">
            <Label
              htmlFor={`${itemLabel.toLowerCase()}-settings-tag`}
              className="justify-start text-left text-[1.22rem] font-semibold leading-none tracking-wide"
              style={{ color: 'var(--app-text-secondary)' }}
            >
              Tag
            </Label>
            <input
              id={`${itemLabel.toLowerCase()}-settings-tag`}
              value={tag}
              onChange={(event) => onTagChange(event.target.value)}
              maxLength={32}
              className="h-[3.5rem] w-full rounded-[1rem] border px-5 text-[1.2rem] font-semibold text-white placeholder:text-white/30 focus:outline-none"
              style={{
                borderColor: 'var(--app-border)',
                backgroundColor: 'var(--app-surface-inset)',
              }}
            />
          </div>

          <div className="grid min-w-0 grid-cols-[8.75rem_minmax(0,1fr)] items-center gap-3">
            <Label
              className="justify-start text-left text-[1.22rem] font-semibold leading-none tracking-wide"
              style={{ color: 'var(--app-text-secondary)' }}
            >
              Colour
            </Label>
            <PaletteSwatchSelector
              value={color}
              colors={colors}
              ariaLabel={translate('{0} colour options', displayedItem)}
              optionLabel={displayedItem.toLowerCase()}
              onChange={onColorChange}
            />
          </div>
          {error && <p role="alert" className="text-red-300">{error}</p>}
        </fieldset>
      </div>
    </div>
  );
}
