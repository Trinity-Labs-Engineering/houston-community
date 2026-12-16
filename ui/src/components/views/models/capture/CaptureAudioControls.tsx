import { useEffect, useRef, useState } from 'react';
import { FOCUS_PREVIEW_INTERVAL_MS } from '../virtual-stack/useBoundedVerticalControl';
import { KnobControl } from '../virtual-stack/KnobControl';
import { VIRTUAL_LOOP_COLORS } from '../../../../lib/themeColorChoices';
import { Guitar, Square } from 'lucide-react';
import { useCaptureConnection } from './captureSession';
import type { CaptureLevels } from '../../../../lib/capture';

export function ReturnMeter({ peak }: { peak?: number | null }) {
  const value = peak == null || peak < -90 ? '—' : peak >= 0 ? 'CLIP' : peak.toFixed(1) + ' dBFS';
  return <div className="capture-meter"><div><span>Return Peak</span><strong>{value}</strong></div>
    <div className="capture-meter-track" role="meter" aria-label="Return peak" aria-valuemin={-60}
      aria-valuemax={0} aria-valuenow={Math.min(0, Math.max(-60, peak ?? -60))} aria-valuetext={value}>
      <i style={{ width: Math.min(100, Math.max(0, ((peak ?? -60) + 60) / 60 * 100)) + '%' }} />
    </div></div>;
}

export function CaptureAudioControls({ loops, levels, setLevels }: {
  loops: number[]; levels: CaptureLevels; setLevels: (levels: CaptureLevels) => void;
}) {
  const connect = useCaptureConnection();
  const [input, setInput] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [peak, setPeak] = useState<number | null>(null);
  const [error, setError] = useState('');
  const current = useRef(levels);
  current.current = levels;
  const updateGain = useRef<() => void>();
  const release = useRef(Promise.resolve());
  // The lease belongs to this audition. Late replies after a dialog closes
  // release their own lease without interrupting a subsequent one.
  const chain = loops.join(',');
  useEffect(() => {
    if (!playing) return;
    let closed = false;
    let stop: (() => Promise<unknown>) | undefined;
    let timer: number;
    const previous = release.current;
    async function begin() {
      try {
        await previous;
        if (closed) return;
        const api = await connect();
        if (closed) return;
        if (!api) throw new Error('Guitar preview is unavailable.');
        const { id } = await api.capture.preview(chain.split(',').map(Number), input, current.current);
        stop = () => api.capture.endPreview(id);
        if (closed) return;
        let pending = false;
        async function tick() {
          clearTimeout(timer);
          if (closed || pending) return;
          pending = true;
          const sent = current.current;
          try {
            const result = await api!.capture.previewTick(id, sent);
            if (!closed) {
              setPeak(result.peakDb);
              const changed = sent.sendDb !== current.current.sendDb || sent.returnDb !== current.current.returnDb;
              timer = window.setTimeout(tick, changed ? 0 : 300);
            }
          } catch (e) { failed(e); }
          finally { pending = false; }
        }
        updateGain.current = tick;
        await tick();
      } catch (e) { failed(e); }
    }
    function failed(e: unknown) {
      if (!closed) { setError(e instanceof Error ? e.message : 'Guitar preview failed.'); setPlaying(false); }
    }
    const started = begin();
    return () => {
      closed = true;
      clearTimeout(timer);
      updateGain.current = undefined;
      release.current = started.then(async () => { await stop?.(); }).catch(() => {});
    };
  }, [playing, input, chain, connect]);
  return <div className="capture-audio-controls">
    <div className="capture-preview-input"><span>Guitar Input</span>{[1, 2].map(n =>
      <button key={n} className="capture-button" disabled={playing} aria-pressed={n === input} onClick={() => setInput(n)}>Input {n}</button>)}
      <span className="capture-mix">Out A + B · MIX</span></div>
    <div className="capture-levels">{(['sendDb', 'returnDb'] as const).map(field => {
      const send = field === 'sendDb';
      const label = send ? 'Pedal Send' : 'Record Return';
      const update = (value: number) => {
        if (current.current[field] === value) return;
        current.current = { ...current.current, [field]: value };
        setLevels(current.current);
        updateGain.current?.();
      };
      return <div className="capture-pot" key={field}>
        <KnobControl value={levels[field]} min={-24} max={send ? 0 : 36} step={1} defaultValue={0}
          label={label} previewIntervalMs={FOCUS_PREVIEW_INTERVAL_MS} size={82} color={VIRTUAL_LOOP_COLORS[send ? 1 : 2]} showDetails={false}
          valueFormatter={v => v + ' dB'} resetOnDoubleClick onChange={update} onPreview={update} />
        <div><span className="capture-kicker">{label}</span><strong>{levels[field]} <small>dB</small></strong></div>
      </div>;
    })}</div>
    <ReturnMeter peak={playing ? peak : null} />
    <p>Play to audition your chain. Houston calibrates the sweep return automatically before recording.</p>
    {error && <p role="alert" className="capture-error">{error}</p>}
    <button className="capture-button capture-primary" onClick={() => { setPeak(null); setError(''); setPlaying(!playing); }}>
      {playing ? <Square /> : <Guitar />}{playing ? 'Stop Preview' : 'Audition Chain'}</button>
  </div>;
}
