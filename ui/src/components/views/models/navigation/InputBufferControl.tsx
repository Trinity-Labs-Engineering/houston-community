import { useEffect, useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { connectHoustonApi } from '../../../../lib/houstonApi';

interface InputBufferControlProps {
  /** Render the normal control without reading or changing the runtime. */
  previewOnly?: boolean;
  /** `undefined` preserves the legacy, runtime-only control behaviour. */
  disabled?: boolean | null;
  onDisabledChange?: (disabled: boolean, source: 'read' | 'apply') => void;
}

const optionClassName = 'min-h-12 rounded-xl px-3 py-2 font-semibold sm:min-h-16 sm:px-5 sm:py-3';

export function InputBufferControl({ disabled: controlledDisabled, onDisabledChange, previewOnly = false }: InputBufferControlProps) {
  const [runtimeDisabled, setRuntimeDisabled] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const generation = useRef(0);
  const controlledDisabledRef = useRef(controlledDisabled);
  controlledDisabledRef.current = controlledDisabled;
  const disabled = controlledDisabled === undefined ? runtimeDisabled : controlledDisabled;

  const commitDisabled = (nextDisabled: boolean | null, source: 'read' | 'apply') => {
    setRuntimeDisabled(nextDisabled);
    // A runtime read must not overwrite a saved preset while it is loading or
    // when window focus returns. Only an explicit apply changes a saved value.
    if (typeof nextDisabled === 'boolean' && (source === 'apply' || controlledDisabledRef.current == null)) {
      onDisabledChange?.(nextDisabled, source);
    }
  };

  const readState = async () => {
    const request = ++generation.current;
    try {
      const api = await connectHoustonApi();
      if (!api) throw new Error('Houston is disconnected.');
      const response = await api.getInputBuffers();
      if (!response.ok) throw new Error(response.error || 'Could not read input buffer state.');
      const state = response.inputBuffers as { disabled?: boolean | null } | undefined;
      if (request === generation.current) {
        commitDisabled(typeof state?.disabled === 'boolean' ? state.disabled : null, 'read');
        setError('');
      }
    } catch (failure) {
      if (request === generation.current) {
        commitDisabled(null, 'read');
        setError(failure instanceof Error ? failure.message : 'Could not read input buffer state.');
      }
    }
  };

  useEffect(() => {
    if (previewOnly) return;
    void readState();
    const refresh = () => { if (!pending.current) void readState(); };
    window.addEventListener('focus', refresh);
    return () => {
      ++generation.current;
      window.removeEventListener('focus', refresh);
    };
  }, [previewOnly]);

  const apply = async (nextDisabled: boolean) => {
    if (previewOnly || pending.current) return;
    pending.current = true;
    ++generation.current;
    setBusy(true);
    setError('');
    try {
      const api = await connectHoustonApi();
      if (!api) throw new Error('Houston is disconnected.');
      const response = await api.setInputBuffers(nextDisabled);
      if (!response.ok) throw new Error(response.error || 'Could not change input buffers.');
      const state = response.inputBuffers as { disabled?: boolean | null } | undefined;
      if (state?.disabled !== nextDisabled) throw new Error('Input buffer change was not confirmed by firmware.');
      commitDisabled(state.disabled, 'apply');
      setOpen(false);
    } catch (failure) {
      commitDisabled(null, 'apply');
      setError(failure instanceof Error ? failure.message : 'Could not change input buffers.');
      setOpen(true);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const label = disabled === true
    ? 'Input Buffers Disabled — Enable Input Buffers'
    : disabled === false ? 'Disable Input Buffers' : 'Input Buffer State Unknown';

  return (
    <AlertDialog.Root open={open} onOpenChange={(next) => { if (!pending.current) setOpen(next); }}>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-pressed={disabled === true}
        title={label}
        disabled={busy}
        onClick={() => {
          if (previewOnly) return;
          if (disabled === true) { void apply(false); return; }
          setOpen(true);
          void readState();
        }}
        className="relative flex h-full w-20 shrink-0 items-center justify-center border-r transition-colors hover:bg-white/5 disabled:opacity-40"
        style={{
          borderColor: 'var(--app-topbar-border)',
          color: disabled === true ? 'var(--app-surface)' : '#fbbf24',
          backgroundColor: disabled === true ? '#fbbf24' : 'transparent',
        }}
      >
        <svg aria-hidden="true" className="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          <path d="M1 12h5m0-9 13 9L6 21V3Zm13 9h4" />
        </svg>
        {disabled === null && <span aria-hidden="true" className="absolute bottom-1 right-2 text-xs">?</span>}
      </button>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-[320] bg-black/60" />
        <AlertDialog.Content
          onCloseAutoFocus={(event) => { event.preventDefault(); buttonRef.current?.focus(); }}
          className="fixed left-1/2 top-1/2 z-[321] max-h-[calc(100dvh-2rem)] w-[min(52rem,calc(100%-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border p-4 shadow-xl sm:p-6"
          style={{ background: 'var(--app-topbar-soft)', color: 'var(--app-text-primary)', borderColor: 'var(--app-topbar-border)' }}
        >
          <AlertDialog.Title className="flex items-center gap-3 text-[clamp(2rem,5.5vw,3.25rem)] font-semibold leading-tight">
            <TriangleAlert aria-hidden="true" className="size-10 shrink-0 text-amber-400" />
            {disabled === true ? 'Input Buffers Are Disabled' : 'Disable Input Buffers?'}
          </AlertDialog.Title>
          {error && <p role="alert" className="mt-4 text-lg text-red-300">{error}</p>}
          <div className="mt-3 flex flex-wrap justify-end gap-2 text-[clamp(1.5rem,4vw,2.25rem)] leading-tight sm:mt-6 sm:gap-3">
            <AlertDialog.Cancel disabled={busy} className={`${optionClassName} border`}>Cancel</AlertDialog.Cancel>
            {disabled !== false && <button type="button" disabled={busy} onClick={() => void apply(false)} className={`${optionClassName} border`}>Enable Buffers</button>}
            {disabled !== true && <button type="button" disabled={busy} onClick={() => void apply(true)} className={`${optionClassName} bg-amber-400 text-black`}>{busy ? 'Applying…' : 'Disable Buffers'}</button>}
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
