import { useState, type CSSProperties } from 'react';
import { ArrowRightToLine, Blend } from 'lucide-react';
import { VIRTUAL_LOOP_COLORS } from '../../../../lib/themeColorChoices';
import { otherLoop, type SplitControls, type VirtualSplits } from '../../../../lib/virtualSplits';
import { PROTOTYPE_POSITIONS, type PrototypeLoopId } from '../../../../lib/prototypePresetState';
import type { PresetVirtualPositions } from '../../../../lib/presetVirtualLayout';
import { useBoundedVerticalControl } from '../virtual-stack/useBoundedVerticalControl';
import '../virtual-stack/captureSurface.css';
import './virtualInputBlend.css';

export type InputBlendControls = SplitControls & {
  warning?: string;
  onPreview: (inputs: VirtualSplits) => void;
};

export function VirtualInputBlend({ loop, controls, positions }: { loop: PrototypeLoopId; controls?: InputBlendControls; positions?: PresetVirtualPositions }) {
  // On the sending side of a one-way cable, expose the same receiving mix.
  const receiver = controls?.inputs[loop].taps.length ? loop : otherLoop(loop);
  const linked = controls && controls.inputs[receiver].taps.length > 0;
  const position = positions?.[linked ? receiver : loop];
  const site = PROTOTYPE_POSITIONS.find(candidate => candidate.id === position);
  const bus = site?.bus;
  const directInputLabel = bus ? `Bus ${bus}` : 'Normal';
  return <div data-no-swipe="true" className="virtual-input-blend" style={{ '--tap-color': VIRTUAL_LOOP_COLORS[otherLoop(receiver)] } as CSSProperties}>
    {linked ? <LinkedInputMix key={receiver} loop={receiver} controls={controls} directInputLabel={directInputLabel} /> :
      <div className="flex items-center justify-center gap-4 text-3xl font-semibold">
        <ArrowRightToLine size={36} aria-hidden="true" />{site ? `Bus ${site.bus} · ${site.label}` : 'Unplaced'}
      </div>}
    {controls?.warning && <p role="alert" className="text-base text-amber-200">{controls.warning}</p>}
  </div>;
}

function LinkedInputMix({ loop, controls, directInputLabel }: { loop: PrototypeLoopId; controls: InputBlendControls; directInputLabel: string }) {
  const { inputs, onChange, onPreview, busy } = controls;
  const input = inputs[loop];
  const source = otherLoop(loop);
  const [pending, setPending] = useState<number | null>(null);
  const withBlend = (blend: number): VirtualSplits => ({ ...inputs, [loop]: { ...input, blend } });
  const commit = async (blend: number) => {
    if (blend === input.blend) {
      onPreview(inputs);
      return;
    }
    setPending(blend);
    try {
      await onChange(withBlend(blend));
    } finally {
      setPending(null);
    }
  };
  const { renderedValue: value, pointerProps, keyboardProps } = useBoundedVerticalControl({
    value: pending ?? input.blend, min: 0, max: 100, step: 1, interactionPrefix: 'virtual-input-blend',
    onPreview: blend => onPreview(withBlend(blend)), onCommit: commit,
  });
  return <>
    <div className="flex flex-wrap items-center justify-center gap-x-3">
      <span className="inline-flex items-center gap-2 text-3xl font-semibold"><Blend aria-hidden="true" />VL{loop} Input Mix</span>
      <span className="text-xl text-white/75">VL{source} · {input.taps.map(tap => tap === 'pre' ? 'Pre' : 'Post').join(' + ')}</span>
    </div>
    <div className="flex items-center justify-center gap-3">
      <button type="button" className="virtual-blend-end" disabled={busy} aria-label={`Use only ${directInputLabel} input for VL${loop}`}
        onClick={() => void commit(0)}>{directInputLabel}<strong>{100 - value}%</strong></button>
      <div className="capture-tone-pot" role="slider" aria-label={`VL${loop} input blend`}
        aria-orientation="vertical" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}
        aria-valuetext={`${100 - value}% ${directInputLabel}, ${value}% split`} aria-disabled={busy}
        {...pointerProps} {...keyboardProps} onPointerDown={busy ? undefined : pointerProps.onPointerDown}
        onKeyDown={busy ? undefined : keyboardProps.onKeyDown} tabIndex={busy ? -1 : 0}>
        <span className="capture-pot-pointer" aria-hidden="true" style={{ transform: `rotate(${-135 + 2.7 * value}deg)` }} />
      </div>
      <button type="button" className="virtual-blend-end" disabled={busy} aria-label={`Use only split input for VL${loop}`}
        onClick={() => void commit(100)}>Split<strong>{value}%</strong></button>
    </div>
  </>;
}
