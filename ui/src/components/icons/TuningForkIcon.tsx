import { forwardRef } from 'react';
import type { LucideIcon, LucideProps } from 'lucide-react';

/** A traditional tuning fork, used anywhere the tuner is represented in navigation. */
export const TuningForkIcon: LucideIcon = forwardRef<SVGSVGElement, LucideProps>(
  function TuningForkIcon({ size = 24, color = 'currentColor', strokeWidth = 2, ...props }, ref) {
    return (
      <svg
        ref={ref}
        viewBox="0 0 24 24"
        width={size}
        height={size}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        {...props}
      >
        <path d="M8 3v7a4 4 0 0 0 8 0V3" />
        <path d="M6.5 3H9M15 3h2.5M12 14v7M9.5 21h5" />
      </svg>
    );
  },
);
