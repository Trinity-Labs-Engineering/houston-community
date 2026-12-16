import { PROTOTYPE_CHAIN_WIDTH } from './prototypeSignalLayout';
import { BypassSignalOverlay } from './BypassSignalOverlay';

export function PrototypeBypassBadge({ color, vertical = false }: { color?: string; vertical?: boolean }) {
  return <BypassSignalOverlay color={color} vertical={vertical} />;
}

// Board units. Allow room outside the enclosure for a rounded turn at each port.
export const BYPASS_EDGE_CLEARANCE = 9;
const bendRadius = 5;
export const PHYSICAL_BYPASS_LEAD = BYPASS_EDGE_CLEARANCE + bendRadius;

const side = PROTOTYPE_CHAIN_WIDTH;

function horizontalBypass(width: number, height: number, joinsPrevious: boolean, joinsNext: boolean, portY: number, portExtension: number, above: boolean) {
  const edgeY = above ? -BYPASS_EDGE_CLEARANCE : height + BYPASS_EDGE_CLEARANCE;
  const bendY = above ? -bendRadius : bendRadius;
  return [
    joinsPrevious ? `M 0 ${edgeY}` :
      `M ${-PHYSICAL_BYPASS_LEAD - portExtension} ${portY} H ${-PHYSICAL_BYPASS_LEAD}`
      + ` q ${bendRadius} 0 ${bendRadius} ${bendY} V ${edgeY - bendY} q 0 ${bendY} ${bendRadius} ${bendY}`,
    joinsNext ? `H ${width}` :
      `H ${width + BYPASS_EDGE_CLEARANCE - bendRadius} q ${bendRadius} 0 ${bendRadius} ${-bendY}`
      + ` V ${portY + bendY} q 0 ${-bendY} ${bendRadius} ${-bendY} H ${width + PHYSICAL_BYPASS_LEAD + portExtension}`,
  ].join(' ');
}

/** Follow the enclosure edge so the bypass route clears the name and symbol. */
export function PhysicalPedalBypass({
  color = 'var(--bypass-signal-color)', vertical = false, width = side, height = side,
  label = 'Bypassed', above = false, joinsPrevious = false, joinsNext = false,
  portY = height / 2, portExtension = 0, strokeWidth = vertical ? 3.5 : 9,
}: {
  color?: string; vertical?: boolean; width?: number; height?: number; label?: string;
  above?: boolean; joinsPrevious?: boolean; joinsNext?: boolean; portY?: number; portExtension?: number; strokeWidth?: number;
}) {
  return <svg role="img" aria-label={label} viewBox={vertical ? '0 0 100 100' : `0 0 ${width} ${height}`} preserveAspectRatio="none"
    style={vertical ? undefined : { width, height }}
    className="pointer-events-none absolute inset-0 z-[38] h-full w-full overflow-visible">
    <path data-bypass-signal-direction={vertical ? 'vertical' : 'horizontal'}
      d={vertical ? 'M50 -1 V1 Q50 3 52 3 H96 Q98 3 98 5 V95 Q98 97 96 97 H52 Q50 97 50 99 V101'
        : horizontalBypass(width, height, joinsPrevious, joinsNext, portY, portExtension, above)}
      stroke={color} fill="none" strokeWidth={strokeWidth} />
  </svg>;
}
