import { forwardRef, type SVGProps } from 'react';
import type { LucideIcon, LucideProps } from 'lucide-react';

export type VirtualLoopNumber = 1 | 2;

export const VIRTUAL_LOOP_COLOR = '#9BEA32';

interface VirtualLoopGlyphProps extends SVGProps<SVGSVGElement> {
  loop: VirtualLoopNumber;
  enabled?: boolean;
}

export const VirtualLoopGlyph = forwardRef<SVGSVGElement, VirtualLoopGlyphProps>(
  function VirtualLoopGlyph({ loop, enabled = true, style, ...props }, ref) {
    return (
      <svg
        ref={ref}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        style={{
          filter: enabled ? 'drop-shadow(0 0 5px rgba(155, 234, 50, 0.34))' : undefined,
          ...style,
        }}
        {...props}
      >
        <path
          d="M16 2.25 29.75 16 16 29.75 2.25 16 16 2.25Z"
          fill={enabled ? 'rgba(155, 234, 50, 0.24)' : 'rgba(12, 18, 10, 0.94)'}
          stroke={VIRTUAL_LOOP_COLOR}
          strokeWidth="2.25"
          strokeLinejoin="round"
        />
        <text
          x="16"
          y="16.5"
          dominantBaseline="middle"
          textAnchor="middle"
          fill={enabled ? '#E9FFD0' : VIRTUAL_LOOP_COLOR}
          fontFamily="Creato Display, sans-serif"
          fontSize="11.5"
          fontWeight="900"
          letterSpacing="-0.35"
        >
          {`V${loop}`}
        </text>
      </svg>
    );
  },
);

function createVirtualLoopIcon(loop: VirtualLoopNumber): LucideIcon {
  return forwardRef<SVGSVGElement, LucideProps>(function VirtualLoopIcon(
    {
      size = 24,
      absoluteStrokeWidth: _absoluteStrokeWidth,
      color: _color,
      'data-virtual-loop-enabled': enabled = true,
      ...props
    },
    ref,
  ) {
    return (
      <VirtualLoopGlyph
        ref={ref}
        loop={loop}
        enabled={enabled !== false}
        width={size}
        height={size}
        {...props}
      />
    );
  });
}

export const VirtualLoopOneIcon = createVirtualLoopIcon(1);
export const VirtualLoopTwoIcon = createVirtualLoopIcon(2);
