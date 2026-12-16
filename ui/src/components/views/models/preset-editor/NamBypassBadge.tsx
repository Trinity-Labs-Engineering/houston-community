import { CircleAlert } from 'lucide-react';
import { NAM_PEDAL_BYPASS_MESSAGES, type NamPedalBypass } from '../../../../lib/namCompatibility';

export function NamBypassBadge({ name, reason, className = 'left-2 top-2 size-6' }: {
  name: string;
  reason: NamPedalBypass;
  className?: string;
}) {
  return <span role="img" aria-label={`${name} bypassed by NAM compatibility`}
    title={NAM_PEDAL_BYPASS_MESSAGES[reason]} data-nam-bypass-indicator
    className={`pointer-events-none absolute z-[39] rounded-full bg-[var(--app-surface)] text-[#F15025] ${className}`}>
    <CircleAlert aria-hidden="true" strokeWidth={3} className="size-full" />
  </span>;
}
