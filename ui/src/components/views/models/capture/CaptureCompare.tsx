import { useEffect, useRef, useState } from 'react';
import { Check, Square } from 'lucide-react';
import type { CaptureJob } from '../../../../lib/capture';
import { useCaptureConnection } from './captureSession';
import { ReturnMeter } from './CaptureAudioControls';
import { KnobControl } from '../virtual-stack/KnobControl';

export function CaptureCompare({ job, close, refresh }: { job: CaptureJob; close: () => void; refresh: () => Promise<void> }) {
  const connect = useCaptureConnection();
  const [clips, setClips] = useState(job.kind === 'ltvir');
  const [running, setRunning] = useState(true);
  const [source, setSource] = useState<'gear' | 'model'>('gear');
  const [input, setInput] = useState(1);
  const [trim, setTrim] = useState(job.kind === 'ltvir' ? 0 : -6);
  const [peak, setPeak] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const requested = useRef({ compare: source, modelTrim: trim });
  requested.current = { compare: source, modelTrim: trim };
  const update = useRef<() => void>();
  const release = useRef(Promise.resolve());
  const installed = useRef(!!job.downloaded);

  useEffect(() => {
    if (!running || loading) return;
    const toggle = () => setSource(current => current === 'gear' ? 'model' : 'gear');
    window.addEventListener('houston-capture-footswitch', toggle);
    return () => window.removeEventListener('houston-capture-footswitch', toggle);
  }, [running, loading]);
  useEffect(() => { update.current?.(); }, [source, trim]);
  useEffect(() => {
    if (!running) return;
    let active = true;
    let timer: number;
    let end: (() => Promise<unknown>) | undefined;
    const previous = release.current;
    setLoading(true);
    setError('');
    setPeak(null);
    function fail(reason: unknown) {
      if (active) {
        setRunning(false);
        setLoading(false);
        setError(reason instanceof Error ? reason.message : 'Comparison unavailable.');
      }
    }
    const start = async () => {
      await previous;
      if (!active) return;
      const api = await connect();
      if (!api) throw new Error('Reconnect to Houston to compare this model.');
      if (!active) return;
      if (!installed.current) {
        const { asset } = await api.capture.download(job.id);
        if (asset.loadable === false) throw new Error('This model cannot run in Houston’s current NAM mode.');
        installed.current = true;
        await refresh();
      }
      if (!active) return;
      const levels = { sendDb: job.sendDb ?? 0, returnDb: job.returnDb ?? 0 };
      const { id } = await api.capture.compare(job.id, requested.current.compare, input, clips ? { ...levels, clips: true } : levels);
      end = () => api.capture.endPreview(id);
      let pending = false;
      const tick = async () => {
        clearTimeout(timer);
        if (!active || pending) return;
        pending = true;
        const target = requested.current;
        try {
          const meter = await api.capture.previewTick(id, { ...levels, ...target });
          if (active) {
            setPeak(meter.peakDb);
            setLoading(!meter.source);
            const changed = target.compare !== requested.current.compare || target.modelTrim !== requested.current.modelTrim;
            timer = window.setTimeout(tick, changed ? 0 : meter.source === target.compare ? 250 : 35);
          }
        } catch (reason) { fail(reason); }
        finally { pending = false; }
      };
      if (active) { update.current = tick; void tick(); }
    };
    const started = start().catch(fail);
    return () => {
      active = false;
      clearTimeout(timer);
      update.current = undefined;
      release.current = started.then(async () => { await end?.(); }).catch(fail);
    };
  }, [running, clips, input, connect, job.id, job.sendDb, job.returnDb, refresh]);

  return <div className="capture-wizard capture-comparison">
    <div className="capture-stage-heading"><h3>{job.name}</h3><small>{job.packName}</small></div>
    <div className="capture-preview-input">{job.kind === 'ltvir' &&
      <button className="capture-button" aria-pressed={clips} onClick={() => { setClips(true); setRunning(true); }}>Recorded Clip</button>}
      {job.kind !== 'ltvir' && <span>Guitar Input</span>}{[1, 2].map(n =>
      <button className="capture-button" key={n} aria-pressed={!clips && input === n} disabled={running && job.kind !== 'ltvir'} onClick={() => { setInput(n); setClips(false); if (job.kind === 'ltvir') setRunning(true); }}>Input {n}</button>)}</div>
    <div className="capture-levels">{(['gear', 'model'] as const).map((key, i) =>
      <button key={key} className="capture-compare-source" aria-pressed={running && source === key} disabled={loading} onClick={() => { setSource(key); setRunning(true); }}>
        <b>{i ? 'B' : 'A'}</b><span>{i ? job.kind === 'ltvir' ? 'Modulation Model' : 'NAM Model' : clips ? 'Recorded Gear' : 'Real Gear'}</span></button>)}</div>
    <div className="capture-pot"><KnobControl label="Model Trim" min={-24} max={12} step={1} value={trim}
      defaultValue={job.kind === 'ltvir' ? 0 : -6} resetOnDoubleClick color="#B789F4" size={86} showDetails={false} onChange={setTrim} onPreview={setTrim} />
      <div><span className="capture-kicker">Model Trim</span><strong>{trim} <small>dB</small></strong></div></div>
    <ReturnMeter peak={running ? peak : null} />
    <p>{loading ? 'Preparing the audio route…' : 'Tap any footswitch to switch between the pedal and its model.'}</p>
    {error && <p role="alert" className="capture-error">{error}</p>}
    <div className="capture-stage-actions">{running && <button className="capture-button" onClick={() => { setLoading(false); setRunning(false); }}><Square />Stop</button>}
      <button className="capture-button capture-primary" onClick={close}><Check />Keep Model</button></div>
  </div>;
}
