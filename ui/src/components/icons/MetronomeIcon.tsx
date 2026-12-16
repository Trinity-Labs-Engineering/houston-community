import { forwardRef } from 'react';
import type { LucideIcon, LucideProps } from 'lucide-react';

/** Mechanical metronome, matching the navigation icon stroke and view box. */
export const MetronomeIcon: LucideIcon = forwardRef<SVGSVGElement, LucideProps>(
  function MetronomeIcon({ size = 24, color = 'currentColor', strokeWidth = 2, ...props }, ref) {
    return (
      <svg ref={ref} viewBox="0 0 24 24" width={size} height={size} fill="none"
        stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"
        aria-hidden="true" {...props}>
        <path d="M9 3h6l4 18H5L9 3Z" />
        <path d="M7 17h10M12 17 5 5" />
        <path d="m5.5 8 3-1.75" strokeWidth={3} />
      </svg>
    );
  },
);
