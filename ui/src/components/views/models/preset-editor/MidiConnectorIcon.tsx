import { forwardRef } from 'react';
import type { LucideIcon, LucideProps } from 'lucide-react';

/** A five-pin DIN socket, the connector used for MIDI I/O. */
export const MidiConnectorIcon: LucideIcon = forwardRef<SVGSVGElement, LucideProps>(
  function MidiConnectorIcon({ size = 24, color = 'currentColor', strokeWidth = 2, ...props }, ref) {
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
        <circle cx="12" cy="12" r="9" />
        <circle cx="7.5" cy="12" r=".7" fill="currentColor" stroke="none" />
        <circle cx="8.82" cy="15.18" r=".7" fill="currentColor" stroke="none" />
        <circle cx="12" cy="16.5" r=".7" fill="currentColor" stroke="none" />
        <circle cx="15.18" cy="15.18" r=".7" fill="currentColor" stroke="none" />
        <circle cx="16.5" cy="12" r=".7" fill="currentColor" stroke="none" />
      </svg>
    );
  },
);
