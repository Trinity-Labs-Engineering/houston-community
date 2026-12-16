/**
 * The stable presentation contract for tuner model modules. New built-in or
 * third-party faces can render the live tuner data without owning any tuner
 * service or audio behaviour.
 */
export interface TunerModelFaceProps {
  display: {
    detected: boolean;
    inTune: boolean;
    noteLabel: string;
    cents: number;
    statusLabel: string;
  };
  isBypassEnabled: boolean;
  isBypassPending?: boolean;
  onToggleBypass: () => void;
  /** The Jam inline tuner has less vertical space than the performance page. */
  compact?: boolean;
}

export function clampTunerCents(value: number, range: number): number {
  return Math.max(-range, Math.min(range, value));
}
