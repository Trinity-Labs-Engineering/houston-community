import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { PrototypeLoopId } from '../../../../lib/prototypePresetState';
import type { PresetVirtualPositions } from '../../../../lib/presetVirtualLayout';
import { VIRTUAL_LOOP_COLORS } from '../../../../lib/themeColorChoices';
import { canSplit, loopIds, otherLoop, splitTaps, type SplitControls, type SplitTap } from '../../../../lib/virtualSplits';
import { PROTOTYPE_CHAIN_WIDTH, type prototypeSignalLayout } from './prototypeSignalLayout';

interface Point { x: number; y: number }
interface Block extends Point { direction: number }
interface CableDrag { source: PrototypeLoopId; tap: SplitTap; pointer: number; start: Point; end: Point; snapped: boolean; moved: boolean }

const half = PROTOTYPE_CHAIN_WIDTH / 2;
const tapSide = (tap: SplitTap) => tap === 'pre' ? -1 : 1;
const port = (block: Block, tap: SplitTap) => ({ x: block.x + tapSide(tap) * half, y: block.y });

function splitRoute(source: Block, target: Block, tap: SplitTap) {
  const side = tapSide(tap);
  const start = port(source, tap);
  const sameRow = source.y === target.y;
  const outerTap = target.x >= source.x ? 'pre' : 'post';
  // The tap furthest from the receiver takes the outer lane around its neighbour.
  const laneY = source.y + source.direction * (half + (tap === outerTap ? 46 : 22));
  const exitX = start.x + side * 16;
  // Stagger the inlets on facing blocks so reciprocal taps in one column stay distinct.
  const inletX = target.x + source.direction * 40 + (sameRow ? -side : side) * 25;
  const endY = target.y + target.direction * half;
  const across = Math.sign(inletX - exitX);
  const into = -target.direction;
  const r = 12;
  const path = [
    `M ${start.x} ${start.y} Q ${exitX} ${start.y} ${exitX} ${start.y + source.direction * 16}`,
    `V ${laneY - source.direction * r} Q ${exitX} ${laneY} ${exitX + across * r} ${laneY}`,
    `H ${inletX - across * r} Q ${inletX} ${laneY} ${inletX} ${laneY + into * r}`,
    `V ${endY - into * 9}`,
  ].join(' ');
  const arrow = `M ${inletX} ${endY} l -10 ${-into * 14} h 20 Z`;
  return { path, arrow };
}

export function VirtualSplitCables({ inputs, onChange, busy, positions, enabled, layout, rowY, scale }: SplitControls & {
  positions: PresetVirtualPositions; enabled: Record<PrototypeLoopId, boolean>;
  layout: ReturnType<typeof prototypeSignalLayout>; rowY: Record<'A' | 'B', number>; scale: number;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const gesture = useRef<CableDrag | null>(null);
  const [drag, setDrag] = useState<CableDrag | null>(null);
  const center = (id: PrototypeLoopId) => {
    const site = positions[id];
    if (!site) return null;
    const bus = site.startsWith('A-') ? 'A' : 'B';
    const cell = layout[bus].virtual[site]!;
    return { x: cell.left + cell.width / 2, y: rowY[bus], direction: bus === 'A' ? 1 : -1 };
  };
  const cancel = () => { gesture.current = null; setDrag(null); };
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') cancel(); };
    const surface = layer.current;
    const ownTouch = (event: TouchEvent) => event.preventDefault();
    // Keep Chromium from treating a cable drag as a fling and consuming the next tap.
    surface?.addEventListener('touchstart', ownTouch, { passive: false });
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', cancel);
    return () => {
      surface?.removeEventListener('touchstart', ownTouch);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', cancel);
    };
  }, []);

  const edit = (source: PrototypeLoopId, tap: SplitTap, remove: boolean) => {
    const target = otherLoop(source);
    const input = inputs[target];
    const taps = splitTaps.filter(point => point === tap ? !remove : input.taps.includes(point));
    onChange({ ...inputs, [target]: { ...input, taps } });
  };
  const point = (event: PointerEvent): Point => {
    const bounds = layer.current!.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) / scale, y: (event.clientY - bounds.top) / scale };
  };
  const track = (event: PointerEvent, current: CableDrag): CableDrag => {
    const end = point(event);
    const target = center(otherLoop(current.source))!;
    const reach = half + (current.snapped ? 20 : 12) / scale;
    return { ...current, end, snapped: Math.abs(end.x - target.x) <= reach && Math.abs(end.y - target.y) <= reach,
      moved: current.moved || Math.hypot(end.x - current.start.x, end.y - current.start.y) * scale > 5 };
  };
  const wire = (source: PrototypeLoopId, tap: SplitTap, preview?: CableDrag) => {
    const block = center(source)!;
    const target = otherLoop(source);
    const route = splitRoute(block, center(target)!, tap);
    const start = port(block, tap);
    const loose = preview && !preview.snapped;
    const path = loose
      ? `M ${start.x} ${start.y} Q ${start.x + tapSide(tap) * 48} ${start.y} ${preview.end.x} ${preview.end.y}`
      : route.path;
    return <g key={`${source}-${tap}`} color={VIRTUAL_LOOP_COLORS[source]} opacity={enabled[source] && enabled[target] ? 1 : 0.5}>
      <path d={path} stroke="var(--app-surface)" strokeWidth="12" />
      <path data-split-cable={preview ? 'preview' : `VL${source}-${tap}`} d={path}
        stroke="currentColor" strokeDasharray={preview ? '12 9' : undefined} />
      {!loose && <path d={route.arrow} fill="currentColor" />}
    </g>;
  };
  const destination = drag ? center(otherLoop(drag.source)) : null;
  const bothPlaced = positions[1] !== null && positions[2] !== null;
  return <div className="virtual-split-layer" ref={layer}>
    <svg width="100%" height="100%" fill="none" strokeWidth="6" strokeLinecap="round" aria-hidden="true">
      {bothPlaced && loopIds.flatMap(target => inputs[target].taps.map(tap => wire(otherLoop(target), tap)))}
      {drag && destination && !inputs[otherLoop(drag.source)].taps.includes(drag.tap) && <>
        <rect x={destination.x - half} y={destination.y - half} width={2 * half} height={2 * half} rx="14"
          fill={drag.snapped ? 'rgba(255,255,255,.14)' : 'none'} stroke={VIRTUAL_LOOP_COLORS[otherLoop(drag.source)]}
          strokeWidth={drag.snapped ? 8 : 4} data-split-drop={drag.snapped ? 'snapped' : 'available'} />
        {drag.moved && wire(drag.source, drag.tap, drag)}
      </>}
    </svg>
    {loopIds.flatMap(source => canSplit(source, 'pre', positions, inputs) ? splitTaps.map(tap => {
      const target = otherLoop(source);
      const connected = inputs[target].taps.includes(tap);
      const { x, y } = port(center(source)!, tap);
      const description = `${tap === 'pre' ? 'before' : 'after'} VL${source} to VL${target}`;
      return <button key={`${source}-${tap}`} type="button" className="virtual-split-port" data-no-swipe="true"
        style={{ left: x, top: y, color: VIRTUAL_LOOP_COLORS[source] }}
        aria-pressed={connected} aria-label={`${connected ? 'Remove split' : 'Connect split'} ${description}`}
        title={connected ? `Remove Split ${description}` : `Drag or tap to connect ${description}`}
        disabled={busy || !canSplit(source, tap, positions, inputs)}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0 || gesture.current) return;
          event.preventDefault();
          const start = point(event);
          event.currentTarget.setPointerCapture(event.pointerId);
          gesture.current = { source, tap, pointer: event.pointerId, start, end: start, moved: false, snapped: false };
          setDrag(gesture.current);
        }}
        onPointerMove={event => {
          if (gesture.current?.pointer !== event.pointerId) return;
          gesture.current = track(event, gesture.current);
          setDrag(gesture.current);
        }}
        onPointerUp={event => {
          if (gesture.current?.pointer !== event.pointerId) return;
          const final = track(event, gesture.current);
          event.preventDefault();
          cancel();
          if (!final.moved || (final.snapped && !connected)) edit(source, tap, connected);
        }}
        onLostPointerCapture={cancel} onPointerCancel={cancel}
        onClick={event => { if (event.detail === 0) edit(source, tap, connected); }}>
        {connected ? <Minus aria-hidden="true" /> : <Plus aria-hidden="true" />}
      </button>;
    }) : [])}
  </div>;
}
