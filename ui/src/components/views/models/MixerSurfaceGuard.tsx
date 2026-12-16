import { useEffect, useRef } from 'react';

export type MixerSurfaceState = 'closed' | 'pending' | 'ready';

interface ResolveMixerSurfaceStateOptions {
  isOpen: boolean;
  isJamView: boolean;
  channels: unknown;
  contextSongId?: string | null;
  activeSongId?: string | null;
}

/**
 * Jam publishes its mixer snapshot after a preset/song transition. A mixer
 * click can land between those two renders, so opening the real surface must
 * wait until the snapshot belongs to the song that is actually on screen.
 */
export function resolveMixerSurfaceState({
  isOpen,
  isJamView,
  channels,
  contextSongId,
  activeSongId,
}: ResolveMixerSurfaceStateOptions): MixerSurfaceState {
  if (!isOpen) {
    return 'closed';
  }
  if (!isJamView) {
    return 'ready';
  }
  if (!Array.isArray(channels)) {
    return 'pending';
  }
  if (activeSongId != null && contextSongId !== activeSongId) {
    return 'pending';
  }
  return 'ready';
}

export const MIXER_CONTEXT_TIMEOUT_MS = 5000;

interface MixerPendingSurfaceProps {
  unavailable: boolean;
  onClose: () => void;
  timeoutMs?: number;
}

/**
 * A bounded recovery surface for the short window before Jam has published a
 * matching mixer context. Keep the preset painted underneath, offer an
 * immediate escape, and close automatically if that context never arrives.
 */
export function MixerPendingSurface({
  unavailable,
  onClose,
  timeoutMs = MIXER_CONTEXT_TIMEOUT_MS,
}: MixerPendingSurfaceProps) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const timer = window.setTimeout(() => onCloseRef.current(), timeoutMs);
    return () => window.clearTimeout(timer);
  }, [timeoutMs]);

  return (
    <section
      className="fixed inset-0 z-50 flex items-center justify-center px-8 text-center backdrop-blur-md"
      style={{
        background: 'rgba(9, 9, 11, 0.9)',
        color: 'var(--app-text-primary, #ffffff)',
      }}
      role="status"
      aria-live="polite"
      data-mixer-surface="pending"
    >
      <div
        className="w-full max-w-xl rounded-3xl border px-7 py-8 shadow-2xl"
        style={{
          background: 'var(--app-surface, #09090b)',
          borderColor: 'var(--app-border, #3f3f46)',
        }}
      >
        <h2 className="text-2xl font-bold">
          {unavailable ? 'Mixer Unavailable' : 'Preparing Mixer…'}
        </h2>
        <p
          className="mt-3 text-sm leading-relaxed"
          style={{ color: 'var(--app-text-secondary, #a1a1aa)' }}
        >
          {unavailable
            ? 'The saved mixer data for this preset could not be loaded. Your preset is still active.'
            : 'Waiting for this preset’s mixer data. Artemis will return to the preset if it does not arrive.'}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="mt-6 rounded-full border px-5 py-3 font-semibold"
          style={{
            background: 'var(--app-surface-raised, #27272a)',
            borderColor: 'var(--app-border, #3f3f46)',
            color: 'var(--app-text-primary, #ffffff)',
          }}
        >
          Return to Preset
        </button>
      </div>
    </section>
  );
}
