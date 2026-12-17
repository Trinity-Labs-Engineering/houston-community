import { modulationError, modulationProfileName } from '../../../../lib/capture';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AudioWaveform, Check, Download, LoaderCircle, Plus, FolderOpen, ArrowRight, ExternalLink, Info, Trash2, X } from 'lucide-react';
import { useCaptureConnection } from './captureSession';
import type { AmpAssetFile } from '../../../../lib/houstonApi';
import type { CaptureJob, CaptureState } from '../../../../lib/capture';
import { gearTypes } from './CaptureGear';
import logo from '../../../../assets/tone3000-wordmark.svg';
import './capture.css';

const statusLabels: Record<CaptureJob['status'], string> = {
  recorded: 'Recorded', preparing: 'Preparing sweep', recording: 'Recording sweep', uploading: 'Uploading recording',
  training: 'Training on TONE3000', ready: 'Ready', cancelled: 'Cancelled', failed: 'Capture failed',
};

interface GalleryProps {
  state: CaptureState | null;
  error?: string;
  onRefresh: () => Promise<void>;
  completedOnly?: boolean;
  resultId?: string;
  onResultShown?: () => void;
  onSelectModulation?: (job: CaptureJob) => void;
  onCompare?: (job: CaptureJob) => void;
  onDetails?: (job: CaptureJob) => void;
  onRecapture?: (job: CaptureJob) => void;
  onSelect?: (file: AmpAssetFile) => Promise<void> | void;
  onBusyChange?: (busy: boolean) => void;
}

export function CaptureGallery({ state, error, onRefresh, completedOnly = false, resultId, onResultShown, onSelectModulation, onSelect, onBusyChange, onCompare, onDetails, onRecapture }: GalleryProps) {
  const connect = useCaptureConnection();
  const [detailId, setDetailId] = useState('');
  useEffect(() => {
    if (resultId) {
      setDetailId(resultId);
      onResultShown?.();
    }
  }, [resultId, onResultShown]);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [newName, setNewName] = useState<string>();
  const [saving, setSaving] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const [busy, setBusy] = useState('');
  const [actionError, setActionError] = useState('');
  const inFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const showModulation = !!onSelectModulation;
  const showNam = !!onSelect || !showModulation;
  const jobs = useMemo(() => completedOnly ? state?.jobs.filter(job => job.status === 'ready'
    && (job.kind === 'ltvir' ? showModulation : showNam)) : state?.jobs,
    [state?.jobs, completedOnly, showModulation, showNam]);
  const duplicateNames = useMemo(() => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const job of jobs ?? []) {
      if (seen.has(job.name)) duplicates.add(job.name);
      seen.add(job.name);
    }
    return duplicates;
  }, [jobs]);
  // Acknowledge just the completions this view has actually displayed.
  const unreadIds = useMemo(() => jobs?.filter(job => job.status === 'ready' && job.unread)
    .map(job => job.id) ?? [], [jobs]);
  useEffect(() => {
    if (!unreadIds.length) return;
    let cancelled = false;
    let retry: number;
    async function acknowledge() {
      try {
        const api = await connect();
        if (cancelled) return;
        if (!api) throw new Error('Connection unavailable.');
        await api.capture.seen(unreadIds);
        if (!cancelled) await onRefresh();
      } catch {
        if (!cancelled) retry = window.setTimeout(acknowledge, 10000);
      }
    }
    void acknowledge();
    return () => { cancelled = true; window.clearTimeout(retry); };
  }, [unreadIds, onRefresh, connect]);

  async function download(id: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(id);
    setActionError('');
    onBusyChange?.(true);
    try {
      const api = await connect();
      if (!api) throw new Error('Reconnect to Houston to download this capture.');
      const { asset } = await api.capture.download(id);
      if (!mounted.current) return;
      if (onSelect) {
        if (asset.kind !== 'nam' || !asset.path || asset.loadable === false) {
          throw new Error('Houston cannot load this capture in a virtual loop.');
        }
        await onSelect(asset);
      }
      await onRefresh();
    } catch (reason) {
      if (mounted.current) setActionError(reason instanceof Error ? reason.message : 'Could not download this capture.');
    } finally {
      inFlight.current = false;
      onBusyChange?.(false);
      if (mounted.current) setBusy('');
    }
  }

  async function updateEntry(id: string, operation: 'remove' | 'retry') {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setActionError('');
    try {
      const api = await connect();
      if (!api) throw new Error('Reconnect to Houston to update this capture.');
      await api.capture[operation](id);
      setDetailId('');
      await onRefresh();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not update this capture.');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  async function rename(id: string) {
    if (!newName?.trim() || saving) return;
    setSaving(true);
    try {
      const api = await connect();
      if (!api) throw new Error('Reconnect to Houston to rename the capture.');
      await api.capture.rename(id, newName);
      await onRefresh();
      setNewName(undefined);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not rename the capture.');
    } finally { setSaving(false); }
  }

  const detail = jobs?.find(job => job.id === detailId);
  const removable = detail && ['ready', 'failed', 'cancelled', 'recorded'].includes(detail.status);
  function closeDetails() {
    if (saving) return;
    setDetailId('');
    setNewName(undefined);
    setConfirmRemove(false);
    setActionError('');
  }
  return <section className="capture-gallery" aria-label="My Captures" data-no-swipe="true">
    {((actionError && !detail) || error) && <p role="alert" className="capture-error">{actionError || error}</p>}
    {!state && !error && <p role="status">Loading captures…</p>}
    {jobs && !jobs.length && <div className="capture-empty"><AudioWaveform aria-hidden="true" />
      <h2>{completedOnly ? 'No Completed Captures Yet' : 'No Captures Yet'}</h2>
      <p>{completedOnly ? 'Finish a capture in Capture to add it here.' : 'Choose a pedal in Signal Chain to record a modulation or NAM model.'}</p></div>}
    {jobs?.map(job => {
      const saved = job.downloaded && !completedOnly;
      const gear = gearTypes[job.gear ?? 'pedal'] ?? gearTypes.pedal;
      const Icon = job.kind === 'ltvir' ? AudioWaveform : gear.icon;
      const identity = job.kind === 'ltvir'
        ? ['Modulation', job.profile && modulationProfileName(job.profile), job.hz && job.hz.toFixed(2) + ' Hz'].filter(Boolean).join(' · ')
        : gear.title;
      const needsName = job.needsDetails && (job.status === 'uploading' || job.status === 'recorded');
      const created = new Date(job.createdAt * 1000);
      let action;
      if (job.kind === 'ltvir' && onSelectModulation && job.downloaded && job.bankPath) {
        action = <button className="capture-button" disabled={!!busy || state.locked}
          onClick={() => onSelectModulation(job)}><Plus />Add to Chain</button>;
      } else if (needsName && onDetails) {
        action = <button className="capture-button" onClick={() => onDetails(job)}>Name Model <ArrowRight /></button>;
      } else if (job.status === 'ready' && saved && onCompare) {
        action = <button className="capture-button" disabled={!!busy || state.locked} onClick={() => onCompare(job)}>Compare A/B</button>;
      } else if (job.kind === 'ltvir' && job.status === 'ready') {
        action = <span>{saved ? 'Saved Locally' : 'Bank Missing'}</span>;
      } else if (job.status === 'ready') {
        action = <button className="capture-button" disabled={!!busy || saved || state.locked} onClick={() => void download(job.id)}>
          {busy === job.id ? <><LoaderCircle className="animate-spin" />Downloading…</> : onSelect ? <><Plus />Add to Chain</> :
            saved ? <><Check />Downloaded</> : <><Download />Download NAM</>}</button>;
      } else if ((job.status === 'failed' || job.status === 'cancelled') && onRecapture) {
        action = <button className="capture-button" onClick={() => onRecapture(job)}>Record Again</button>;
      } else if (job.status === 'training') {
        action = <progress aria-label="Training progress" max={job.maxEpochs || 1} value={job.maxEpochs ? job.epochs : undefined} />;
      }
      return <article key={job.id} className="capture-card" data-status={job.status}>
        <div className="capture-card-title">
          <div className="capture-gear-icon"><Icon /></div>
          <div className="capture-card-identity"><h3 title={job.name}>{job.name}</h3>
            <small>{duplicateNames.has(job.name) && job.id.slice(0, 6) + ' · '}{identity} · {job.loops.map(loop => 'L' + loop).join(' → ')}</small></div>
        </div>
        <div className="capture-card-meta"><span className={'capture-status capture-status-' + job.status}>{statusLabels[job.status]}</span>
          {job.kind === 'ltvir' && job.status === 'ready' && <small>Guitar ESR {modulationError(job.guitarDb)}</small>}
          <time dateTime={created.toISOString()}>{created.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time></div>
        <div className="capture-card-actions">{action}
          <button className="capture-button capture-details-button" aria-haspopup="dialog" onClick={e => {
            opener.current = e.currentTarget; setDetailId(job.id); setConfirmRemove(false); setActionError('');
          }}><Info />Details</button>
        </div>
      </article>;
    })}
    <Dialog.Root open={!!detail} onOpenChange={open => { if (!open) closeDetails(); }}>
      <Dialog.Portal><Dialog.Overlay className="capture-overlay capture-details-overlay" />
        {detail && <Dialog.Content className="capture-dialog capture-details-dialog capture-setup-dialog" aria-describedby={undefined} data-no-swipe="true"
          onCloseAutoFocus={event => { if (opener.current?.isConnected) { event.preventDefault(); opener.current.focus(); } }}>
          <header><Dialog.Title>{confirmRemove ? 'Remove Capture?' : newName !== undefined ? 'Rename Capture' : 'Capture Details'}</Dialog.Title>
            <Dialog.Close className="capture-button capture-icon" disabled={saving} data-page-back="true" aria-label="Close"><X /></Dialog.Close></header>
          <h3>{detail.name}</h3>
          {newName !== undefined ? <>
            <div className="capture-setup"><label>Capture Name<input maxLength={64} value={newName} onChange={e => setNewName(e.target.value)} /></label></div>
            <div className="capture-stage-actions">
              <button className="capture-button" disabled={saving} onClick={() => setNewName(undefined)}>Cancel</button>
              <button className="capture-button capture-primary" disabled={saving || !newName.trim()} onClick={() => void rename(detail.id)}>Save Name</button>
            </div>
          </> : confirmRemove ? <>
            <p>{detail.kind === 'ltvir' ? 'Delete this capture and its local model? Presets that use it will lose this sound.' : detail.status === 'recorded' ? 'Remove this entry and discard its untrained recording?' :
              'Remove this entry from My captures? Your TONE3000 pack and downloaded models stay available.'}</p>
            <div className="capture-stage-actions"><button className="capture-button" disabled={saving} onClick={() => setConfirmRemove(false)}>Cancel</button>
              <button className="capture-button capture-remove" disabled={saving} onClick={() => void updateEntry(detail.id, 'remove')}><Trash2 />{saving ? 'Removing…' : 'Remove Capture'}</button></div>
          </> : <>
            <div className="capture-card-body">
              <span className={'capture-status capture-status-' + detail.status}>{statusLabels[detail.status]}</span>
              <time>{new Date(detail.createdAt * 1000).toLocaleString()}{duplicateNames.has(detail.name) && ' · ' + detail.id.slice(0, 6)}</time>
              {detail.packName && <span className="capture-pack-meta"><FolderOpen />{detail.packName}</span>}
              {detail.error && <p className="capture-error">{detail.error}</p>}
              {detail.trainingError === 'inconsistent' && <p>Training this recording anyway may produce a poor-quality model.</p>}
              {detail.statusText && <p>{detail.statusText}</p>}
              {detail.status === 'training' && <>
                <img className="capture-service-logo" src={logo} alt="TONE3000" />
                {!!detail.maxEpochs && <small>Epoch {detail.epochs ?? 0} of {detail.maxEpochs}</small>}
                <p>Training continues when you leave Capture.</p></>}
              {!!detail.esrs?.length && <div className="capture-metrics">{detail.esrs.map(({ esr, max_value }) =>
                <span key={max_value}>{max_value === 0.5 ? 'Lite' : max_value === 1 ? 'Full' : max_value} ESR <b>{esr.toPrecision(3)}</b></span>)}</div>}
              {detail.kind === 'ltvir' && detail.status === 'ready' && <>
                {!detail.downloaded ? <p>The bank is missing. Restore your backup or capture again.</p>
                  : !completedOnly && <p>Choose My Captures in the pedal drawer of either virtual loop.</p>}
                <p>{[detail.profile && modulationProfileName(detail.profile), detail.hz && detail.hz.toFixed(3) + ' Hz',
                  detail.sendDb != null && `Send ${detail.sendDb} dB`, detail.returnDb != null && `Return ${detail.returnDb} dB`].filter(Boolean).join(' · ')}</p>
                {detail.fitResult === 'desktop' && <small>Standard capture ready. Copy this bank’s refinement folder with the bank to your computer for training.</small>}
                {detail.fitMode === 'enhanced' && <small>{detail.fitResult === 'enhanced' ? 'Enhanced fit selected.' : 'Standard fit retained after checks.'}</small>}
                <div className="capture-error-scores">
                  <span>Guitar ESR <b>{modulationError(detail.guitarDb)}</b></span>
                  <span>Noise ESR <b>{modulationError(detail.noiseDb)}</b></span>
                </div>
                <small>Error ranges from 0 to 1. Lower is better.</small>
              </>}
              {detail.kind !== 'ltvir' && detail.downloaded && <span className="capture-pack-meta"><Check />Downloaded</span>}
            </div>
            <div className="capture-detail-actions">
              {detail.kind === 'ltvir' && detail.downloaded && onSelectModulation &&
                <button className="capture-button capture-primary" disabled={!!busy || state?.locked}
                  onClick={() => { closeDetails(); onSelectModulation(detail); }}><Plus />Add to Chain</button>}
              {!completedOnly && detail.kind === 'ltvir' && detail.downloaded && <button className="capture-button" onClick={() => setNewName(detail.name)}>Rename Capture</button>}
              {detail.status === 'ready' && (detail.kind !== 'ltvir' || detail.downloaded) && onCompare && <button className="capture-button" disabled={!!busy || state?.locked} onClick={() => { closeDetails(); onCompare(detail); }}>Compare A/B</button>}
              {detail.status === 'ready' && onRecapture && <button className="capture-button" onClick={() => { closeDetails(); onRecapture(detail); }}>Capture Another</button>}
              {detail.toneUrl && ['training', 'ready'].includes(detail.status) &&
                <a className="capture-button" href={detail.toneUrl} target="_blank" rel="noreferrer">Edit on TONE3000 <ExternalLink /></a>}
              {detail.status === 'failed' && detail.trainingError === 'inconsistent' &&
                <button className="capture-button" disabled={saving} onClick={() => void updateEntry(detail.id, 'retry')}>Train Anyway</button>}
              {removable && !completedOnly && <button className="capture-button capture-remove" disabled={!!busy || state?.locked} onClick={() => setConfirmRemove(true)}><Trash2 />Remove Capture</button>}
            </div>
          </>}
          {actionError && <p className="capture-error" role="alert">{actionError}</p>}
        </Dialog.Content>}
      </Dialog.Portal>
    </Dialog.Root>
  </section>;
}
