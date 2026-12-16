import { useEffect, useId, useRef } from 'react';
import { ArrowRightLeft, Copy } from 'lucide-react';
import {
  FOOTSWITCH_UI_MODE_EVENT,
  type FootswitchUiModeDetail,
} from '@project/lib/footswitchNavigation';

interface StandalonePresetSlotDialogProps {
  presetName: string;
  slotId: number;
  slotName: string | null;
  onSwitch: () => void;
  onCopy: () => void;
  onClose: () => void;
}

export interface WindowWithPresetSlotDialogFootswitch extends Window {
  __jamPresetSlotDialogFootswitchHandler?: (switchId: number) => boolean;
}

const SWITCH_RGB: [number, number, number] = [56, 189, 248];
const COPY_RGB: [number, number, number] = [241, 80, 37];
const SWITCH_COLOR = `rgb(${SWITCH_RGB.join(', ')})`;
const COPY_COLOR = `rgb(${COPY_RGB.join(', ')})`;
const HOLD_KEYS = new Set(['q', 'w', 'e', 'r', 't', 'a', 's', 'd', 'f', 'g']);

export function StandalonePresetSlotDialog({
  presetName,
  slotId,
  slotName,
  onSwitch,
  onCopy,
  onClose,
}: StandalonePresetSlotDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const callbacksRef = useRef({ onSwitch, onCopy, onClose });
  const completedRef = useRef(false);
  callbacksRef.current = { onSwitch, onCopy, onClose };

  const complete = (action: 'onSwitch' | 'onCopy' | 'onClose') => {
    if (completedRef.current) return;
    completedRef.current = true;
    callbacksRef.current[action]();
  };

  useEffect(() => {
    const previousFocus = document.activeElement;
    const targetWindow = window as WindowWithPresetSlotDialogFootswitch;
    const handleFootswitch = (switchId: number) => {
      if (!Number.isInteger(switchId) || switchId < 1 || switchId > 5) return false;
      complete(switchId <= 3 ? 'onSwitch' : 'onCopy');
      return true;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (/^[1-5]$/.test(key) || HOLD_KEYS.has(key)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat && !HOLD_KEYS.has(key)) handleFootswitch(Number(key));
        return;
      }
      if (key === 'escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        complete('onClose');
        return;
      }
      if (key !== 'tab') return;
      const buttons = Array.from(dialogRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (!first || !last) return;
      const focusOutside = !dialogRef.current?.contains(document.activeElement);
      if (focusOutside || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (/^[1-5]$/.test(key) || HOLD_KEYS.has(key)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };

    targetWindow.__jamPresetSlotDialogFootswitchHandler = handleFootswitch;
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    window.dispatchEvent(new CustomEvent<FootswitchUiModeDetail>(FOOTSWITCH_UI_MODE_EVENT, {
      detail: {
        active: true,
        fineMode: false,
        labels: ['Switch', 'Switch', 'Switch', 'Copy', 'Copy'],
        leds: [1, 2, 3, 4, 5].map((led) => ({ led, rgb: led <= 3 ? SWITCH_RGB : COPY_RGB })),
      },
    }));
    cancelRef.current?.focus();

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
      if (targetWindow.__jamPresetSlotDialogFootswitchHandler === handleFootswitch) {
        delete targetWindow.__jamPresetSlotDialogFootswitchHandler;
      }
      window.dispatchEvent(new CustomEvent<FootswitchUiModeDetail>(FOOTSWITCH_UI_MODE_EVENT, {
        detail: { active: false },
      }));
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  return (
    <div
      data-osk-overlay="true"
      className="fixed inset-0 z-[350] flex items-center justify-center backdrop-blur-sm"
      style={{ backgroundColor: 'var(--app-overlay)' }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        data-osk-modal="true"
        className="flex min-h-0 flex-col overflow-hidden border p-3 shadow-2xl sm:p-4"
        style={{
          width: '80vw',
          height: '80dvh',
          borderRadius: 'var(--dialog-corner-radius)',
          borderColor: 'rgba(255, 255, 255, 0.12)',
          background: 'var(--app-surface)',
          color: '#ffffff',
        }}
      >
        <div className="flex shrink-0 items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[clamp(1.3rem,2.5vw,2.1rem)] font-bold leading-tight">
              Switch Preset or Copy?
            </h2>
            <p id={descriptionId} className="mt-1 text-base text-white/70">
              Playing <strong className="text-white">{presetName}</strong>. Choose what happens to slot {slotId}.
            </p>
          </div>
          <button
            ref={cancelRef}
            type="button"
            className="app-dialog-control app-dialog-control--nav app-dialog-control--neutral shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            onClick={() => complete('onClose')}
          >
            Cancel
          </button>
        </div>

        <div className="mt-3 grid min-h-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            aria-label="Switch Preset"
            onClick={() => complete('onSwitch')}
            className="flex min-h-0 flex-col items-center justify-center gap-1.5 overflow-hidden rounded-2xl border-2 p-3 text-center focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-white"
            style={{ backgroundColor: SWITCH_COLOR, borderColor: SWITCH_COLOR, color: '#111111' }}
          >
            <ArrowRightLeft className="h-7 w-7 shrink-0" aria-hidden="true" />
            <span className="text-[clamp(1.25rem,2.4vw,2rem)] font-bold leading-tight">Switch Preset</span>
            <span className="text-base">Load {slotName ? `“${slotName}”` : `Slot ${slotId}`}</span>
            <span className="mt-1 rounded-full border border-black/30 px-3 py-1 text-base font-bold">FS 1 · 2 · 3</span>
          </button>
          <button
            type="button"
            aria-label={`Copy to Slot ${slotId}`}
            onClick={() => complete('onCopy')}
            className="flex min-h-0 flex-col items-center justify-center gap-1.5 overflow-hidden rounded-2xl border-2 p-3 text-center focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-white"
            style={{ backgroundColor: COPY_COLOR, borderColor: COPY_COLOR, color: '#111111' }}
          >
            <Copy className="h-7 w-7 shrink-0" aria-hidden="true" />
            <span className="text-[clamp(1.25rem,2.4vw,2rem)] font-bold leading-tight">Copy to Slot {slotId}</span>
            <span className="text-base">Keep “{presetName}”{slotName ? ` and replace “${slotName}”` : ' in this slot'}</span>
            <span className="mt-1 rounded-full border border-black/30 px-3 py-1 text-base font-bold">FS 4 · 5</span>
          </button>
        </div>
      </div>
    </div>
  );
}
