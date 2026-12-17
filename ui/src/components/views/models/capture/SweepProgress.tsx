import { modulationProfileName } from '../../../../lib/capture';
import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Activity, Square } from 'lucide-react';
import { useCaptureConnection } from './captureSession';
import type { CaptureJob } from '../../../../lib/capture';
import { ReturnMeter } from './CaptureAudioControls';

const clock = (seconds: number) => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');

export function SweepProgress({ job, refresh }: { job?: CaptureJob; refresh: () => Promise<void> }) {
  const connect = useCaptureConnection();
  const [stopping, setStopping] = useState(false);
  const [history, setHistory] = useState<number[]>([]);
  useEffect(() => {
    if (typeof job?.peakDb === 'number') {
      const db = job.peakDb;
      setHistory(values => [...values.slice(-47), db]);
    }
  }, [job?.elapsed, job?.peakDb]);
  const [error, setError] = useState('');
  const local = job?.kind === 'ltvir';
  const stageTitle = { scheduling: 'Analysing Modulation', levels: 'Calibrating Volume', calibrating: 'Calibrating Loop', detecting: 'Detecting Modulation',
    measuring: 'Recording Modulation', fitting: 'Building Capture' }[job?.stage ?? 'calibrating'];
  const duration = local ? Math.ceil(job.duration ?? 0) : 190;
  const elapsed = Math.floor(job?.elapsed ?? 0);
  const active = (local || job?.status === 'recording') && job?.elapsed !== undefined;
  const cancelled = stopping || job?.cancelling;
  async function cancel() {
    if (!job || cancelled) return;
    setStopping(true);
    try {
      const api = await connect();
      if (!api) throw new Error('Reconnect to Houston to stop the sweep.');
      await api.capture.cancel(job.id);
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not stop the sweep.'); setStopping(false); }
  }
  return <Dialog.Root open><Dialog.Portal><Dialog.Overlay className="capture-overlay" />
    <Dialog.Content className="capture-dialog capture-progress" aria-describedby={undefined}
      onEscapeKeyDown={e => e.preventDefault()} onInteractOutside={e => e.preventDefault()}>
      <header><Activity /><Dialog.Title>{cancelled ? local ? 'Stopping Capture' : 'Stopping Sweep' : local ? stageTitle : active ? 'Recording Sweep' : 'Calibrating Capture'}</Dialog.Title></header>
      <p>{job?.name}{local && job?.profile && ` · ${modulationProfileName(job.profile)}`}{job?.hz && ` · ${job.hz.toFixed(2)} Hz`}</p>
      {duration > 0 && <div className="capture-time"><strong>{clock(elapsed)}</strong><span>/ {clock(duration)}</span></div>}
      <progress aria-label="Sweep progress" max={duration || 1} value={active || cancelled ? elapsed : undefined} />
      <div className="capture-history" aria-hidden="true">{history.map((db, index) =>
        <i key={index} style={{ height: Math.min(100, Math.max(4, (db + 60) / 60 * 100)) + '%',
          background: db >= 0 ? '#ff704a' : db > -8 ? '#efb84b' : '#51caaa' }} />)}</div>
      <ReturnMeter peak={job?.peakDb} />
      <p>{job?.stage === 'fitting' ? 'Audio restored. Houston is checking your capture offline.' : 'Keep the gear settings still until the sweep finishes.'}</p>
      <footer><span>{cancelled ? 'Restoring your audio route…' : job?.stage === 'fitting' ? job.detail : active ? clock(Math.max(0, duration - elapsed)) + (local ? ' left in this stage' : ' remaining') : local ? 'Preparing measurement…' : 'Preparing the sweep and measuring the return…'}</span>
        <button className="capture-button" disabled={!job || cancelled} onClick={cancel}><Square />{local ? 'Cancel Capture' : 'Cancel Sweep'}</button></footer>
      {error && <p role="alert" className="capture-error">{error}</p>}
    </Dialog.Content></Dialog.Portal></Dialog.Root>;
}
