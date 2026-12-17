import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Waves, AudioWaveform, Plus, FolderOpen, Guitar, Cpu, SlidersHorizontal, Route, Trash2, X } from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import { dismissOnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { loadLoopDrawerItemsFromStorage, type LoopDrawerItem } from '../../lib/presetEditorState';
import { loadMyPedalboardStateFromApi, MY_PEDALBOARD_TABS_CHANGED_EVENT } from '../../lib/myPedalboardStorage';
import { modulationFits, modulationProfiles } from '../../lib/capture';
import type { CaptureGear, CaptureJob, CaptureStart, CaptureState, FitMode, ModulationProfile } from '../../lib/capture';
import { HardwarePedalTile } from './models/pedals/HardwarePedalTile';
import { VIRTUAL_LOOP_COLORS } from '../../lib/themeColorChoices';
import { CaptureAudioControls } from './models/capture/CaptureAudioControls';
import { SweepProgress } from './models/capture/SweepProgress';
import { Tone3000Account } from './models/tone3000/Tone3000Account';
import { CaptureGallery } from './models/capture/CaptureGallery';
import { CaptureSetup } from './models/capture/CaptureSetup';
import { CaptureGearSetup } from './models/capture/CaptureGear';
import { useCaptureConnection } from './models/capture/captureSession';
import { CaptureCompare } from './models/capture/CaptureCompare';
import './models/capture/capture.css';

interface Props {
  state: CaptureState | null;
  error?: string;
  locked?: boolean;
  initialTab?: 'chain' | 'gallery';
  onBack: () => void;
  onStart: (name: string, loops: number[], pack?: CaptureStart) => Promise<void>;
  onRefresh: () => Promise<void>;
}

function Endpoint({ loop }: { loop: 1 | 2 }) {
  return <div className="capture-endpoint">
    <div className="capture-virtual-tile" style={{ color: VIRTUAL_LOOP_COLORS[loop] }}><Cpu strokeWidth={1.75} aria-hidden="true" /><b>Virtual {loop}</b><small>{loop === 1 ? 'PRE' : 'POST'}</small></div>
    <strong>{loop === 1 ? 'Sweep send' : 'Record return'}</strong>
  </div>;
}

export function CaptureScreen({ state, error, locked = false, initialTab = 'chain', onBack, onStart, onRefresh }: Props) {
  const connect = useCaptureConnection();
  const [gear, setGear] = useState<CaptureGear>('pedal');
  const [compare, setCompare] = useState<CaptureJob>();
  const [detailsId, setDetailsId] = useState('');
  const [repeat, setRepeat] = useState<CaptureJob>();
  const detailsJob = state?.jobs.find(job => job.id === detailsId && job.needsDetails);

  const [tab, setTab] = useState(initialTab);
  const [library, setLibrary] = useState<LoopDrawerItem[]>(loadLoopDrawerItemsFromStorage);
  const [draft, setDraft] = useState<(number | null)[]>(() => Array(5).fill(null));
  const [editSlot, setEditSlot] = useState<number | null>(null);
  const [audition, setAudition] = useState(false);
  const [levels, setLevels] = useState({ sendDb: 0, returnDb: 0 });
  const [fitMode, setFitMode] = useState<FitMode>('standard');
  const [profile, setProfile] = useState<ModulationProfile>('detail');
  const [method, setMethod] = useState<'nam' | 'ltvir'>();
  const [captureName, setCaptureName] = useState('');
  const [warning, setWarning] = useState(false);
  const [routing, setRouting] = useState(false);
  const [setup, setSetup] = useState(false);
  const [startError, setStartError] = useState('');
  const [notice, setNotice] = useState('');
  const [resultId, setResultId] = useState('');
  const lastSweep = useRef<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const busy = locked || !!state?.locked || submitting;
  const currentTab = busy ? 'chain' : tab;

  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (active) setLibrary(loadLoopDrawerItemsFromStorage());
    };
    void loadMyPedalboardStateFromApi().then(refresh);
    window.addEventListener(MY_PEDALBOARD_TABS_CHANGED_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      active = false;
      window.removeEventListener(MY_PEDALBOARD_TABS_CHANGED_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  // Retain only physical loops that still have a pedal on the active board.
  const slots = draft.map(loop => loop && library[loop - 1]?.pedal ? loop : null);
  const loops = slots.filter((loop): loop is number => loop !== null);
  const recording = state?.jobs.find(job => job.status === 'recording' || job.status === 'preparing');
  useEffect(() => {
    if (recording) {
      if (lastSweep.current !== recording.id) {
        lastSweep.current = recording.id;
        setDraft(previous => previous.some(loop => loop !== null) ? previous :
          Array.from({ length: 5 }, (_, i) => recording.loops[i] ?? null));
      }
    } else if (state && !state.locked && lastSweep.current) {
      const finished = state.jobs.find(job => job.id === lastSweep.current);
      if (finished?.kind === 'ltvir' && finished.status === 'ready') {
        setResultId(finished.id);
        setTab('gallery');
      }
      if (finished?.needsDetails && ['uploading', 'recorded'].includes(finished.status)) {
        setDetailsId(finished.id);
        setTab('gallery');
      }
      if (finished?.status === 'cancelled') {
        setTab('chain');
        setNotice(finished.kind === 'ltvir' ? 'Capture cancelled. Your chain is ready to try again.' : 'Sweep cancelled. Your chain is ready to try again.');
      }
      lastSweep.current = null;
    }
  }, [recording, state]);
  const displayed = busy && recording ? Array.from({ length: 5 }, (_, i) => recording.loops[i] ?? null) : slots;
  const modulation = loops.some(loop => ['chorus', 'phaser', 'flanger', 'tremolo', 'mod', 'modulation',
    'vibrato', 'univibe', 'uni-vibe', 'rotary'].includes(library[loop - 1].pedal!.type.toLowerCase()));
  const affected = loops.flatMap(loop => {
    const pedal = library[loop - 1].pedal!;
    return ['delay', 'reverb', 'chorus', 'phaser', 'flanger', 'tremolo', 'mod', 'modulation',
      'octave', 'pitch', 'wah', 'vibrato', 'univibe', 'uni-vibe', 'rotary'].includes(pedal.type.toLowerCase()) ? [`L${loop} · ${pedal.name} (${pedal.type})`] : [];
  });
  const defaultName = loops.map(loop => library[loop - 1].pedal!.name).join(' + ');
  const gallery = <CaptureGallery resultId={resultId} onResultShown={() => setResultId('')} onCompare={setCompare} state={state} error={error} onRefresh={onRefresh} onDetails={job => setDetailsId(job.id)}
    onRecapture={job => {
      setDraft(Array.from({ length: 5 }, (_, i) => job.loops[i] ?? null));
      setGear(job.gear ?? 'pedal');
      setRepeat(job);
      setNotice('');
      setTab('chain');
    }} />;
  function place(loop: number | null) {
    if (editSlot === null || busy) return;
    const next = [...slots];
    // Choosing a loop already in the chain swaps its two positions.
    const oldSlot = loop === null ? -1 : next.indexOf(loop);
    if (oldSlot >= 0) next[oldSlot] = next[editSlot];
    next[editSlot] = loop;
    setDraft(next);
    setEditSlot(null);
  }

  async function start() {
    if (busy || submittingRef.current || !loops.length) return;
    submittingRef.current = true;
    setSubmitting(true);
    setStartError('');
    setNotice('');
    setSetup(false);
    try {
      dismissOnScreenKeyboard();
      if (method === 'ltvir') await onStart(captureName.trim(), loops, { kind: 'ltvir', profile, fitMode, ...levels });
      else await onStart(defaultName.slice(0, 64), loops, { gear, ...levels, deferTraining: true });
      setTab('gallery');
    } catch (reason) {
      setStartError(reason instanceof Error ? reason.message : 'Could not start this capture.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return <div className="capture-screen">
    <header className="capture-header" data-houston-navbar>
      <nav aria-label="Capture views">
        <div className="capture-nav-actions">
          <button className="capture-nav-back" aria-label="Back to Home" data-page-back="true" disabled={busy} onClick={onBack}><ArrowLeft /></button>
          <button disabled={busy} aria-pressed={currentTab === 'chain'} onClick={() => setTab('chain')}><SlidersHorizontal />Signal Chain</button>
        </div>
        <div className="capture-nav-title"><h1>Capture</h1></div>
        <div className="capture-nav-actions">
          <button disabled={busy} aria-pressed={currentTab === 'gallery'} onClick={() => { setTab('gallery'); void onRefresh(); }}><FolderOpen />My Captures</button>
        </div>
      </nav>
    </header>
    {currentTab === 'gallery' ? gallery : <>
      <section className="capture-board" aria-label="Mono capture chain">
        <div className="capture-board-heading"><div><span className="capture-kicker"><Route />Signal chain</span><h2>{busy && recording ? recording.name : 'Bus A'}</h2></div><span>Mono · 48 kHz</span></div>
        <div className="capture-chain">
          <Endpoint loop={1} />
          {displayed.map((loop, i) => {
            const pedal = loop && library[loop - 1]?.pedal;
            return <div key={i} className="capture-slot-wrap">
              <button disabled={busy} className={'capture-slot' + (loop ? ' occupied' : '')}
                aria-label={loop ? 'Edit slot ' + (i + 1) + ', L' + loop + (pedal ? ', ' + pedal.name : '') : 'Add pedal to slot ' + (i + 1)}
                onClick={() => setEditSlot(i)}>
                {pedal ? <HardwarePedalTile name={pedal.name} category={pedal.type} colorClass={pedal.color} ledOn />
                  : loop ? 'L' + loop : <Plus aria-hidden="true" />}
              </button>
              <span>{loop ? 'L' + loop : 'Slot ' + (i + 1)}</span>
            </div>;
          })}
          <Endpoint loop={2} />
        </div>
        <div className="capture-board-bottom"><span>{loops.length} of 5 loops assigned</span>
          <span aria-hidden="true" className="capture-slot-count">{displayed.map((loop, i) => <i key={i} data-filled={!!loop} />)}</span></div>
      </section>
      <footer className="capture-footer">
        <div>
          {(startError || error || state?.message) && <p className="capture-error" role="alert">{startError || error || state?.message}</p>}
          {!busy && notice && <p role="status">{notice}</p>}
          {!busy && !notice && <p>{library.some(row => row.pedal)
            ? 'Tap a slot to add a pedal in signal order.'
            : 'Assign pedals to L1–L5 in My Pedalboard to build a capture chain.'}</p>}
        </div>
        {!busy && <button className="capture-button capture-preview-button" disabled={!loops.length}
          onClick={() => setAudition(true)}><Guitar />Preview &amp; Levels</button>}
        {!busy && <button className="capture-button capture-primary" disabled={!loops.length || !state}
          onClick={() => { setStartError(''); setRouting(false); setWarning(false); setMethod(undefined);
            setCaptureName(defaultName.slice(0, 64)); setSetup(true); }}><AudioWaveform />Capture…</button>}
      </footer>
    </>}
    {busy && <SweepProgress job={recording} refresh={onRefresh} />}
    <Dialog.Root open={!busy && (audition || setup || !!detailsJob || !!compare || editSlot !== null)} onOpenChange={open => {
      if (!open) {
        if (setup && audition) {
          setAudition(false);
          return;
        }
        dismissOnScreenKeyboard();
        setDetailsId('');
        setCompare(undefined);
        setAudition(false);
        setSetup(false);
        setEditSlot(null);
      }
    }}>
      <Dialog.Portal><Dialog.Overlay className="capture-overlay" />
        <Dialog.Content className={'capture-dialog' + ((setup || detailsJob) ? ' capture-setup-dialog' : '')} data-no-swipe="true"
          onInteractOutside={event => {
            // Houston mounts its keyboard beside the application, outside the Radix portal.
            if (event.target instanceof Element && event.target.closest('.osk-root')) event.preventDefault();
          }}
          aria-describedby={undefined} onOpenAutoFocus={event => event.preventDefault()}>
          <header><Dialog.Title>{setup && !audition && !method ? 'Capture Type' : setup && !audition && method === 'ltvir' ? 'Modulation Capture' :
            warning && setup ? 'Check Your Effects' : compare ? 'Compare Capture' : audition ? 'Guitar Preview' : detailsJob || setup ? 'Capture on TONE3000' : 'Pedal Library'}</Dialog.Title>
            <Dialog.Close className="capture-button capture-icon" data-osk-dismiss="true" data-page-back="true" aria-label="Close"><X /></Dialog.Close>
          </header>
          {compare ? <CaptureCompare job={compare} close={() => setCompare(undefined)} refresh={onRefresh} /> : audition ? <CaptureAudioControls loops={loops} levels={levels} setLevels={setLevels} /> : detailsJob ? <Tone3000Account>{(client, account) =>
            <CaptureSetup key={detailsJob.id} client={client} account={account} defaultName={detailsJob.name}
              gear={detailsJob.gear ?? 'pedal'}
              previousPack={repeat?.toneId && repeat.gear === detailsJob.gear ? { id: repeat.toneId, title: repeat.packName || 'Previous Pack' } : undefined}
              onStart={async (name, pack) => {
                const api = await connect();
                if (!api) throw new Error('Reconnect to Houston to train this recording.');
                await api.capture.train(detailsJob.id, name, pack);
                setDetailsId('');
                await onRefresh();
              }} />
          }</Tone3000Account> : setup && !method ? <div className="capture-wizard">
            <h3>{defaultName}</h3>
            <p>{modulation ? 'Modulation detected in your pedal list. Choose Modulation Capture for a steady, repeating effect.' :
              'Choose how to model this chain. For a multi-effect pedal, use the effect that is switched on.'}</p>
            <div className="capture-methods">
              <button className="capture-gear" onClick={() => { setMethod('nam'); setWarning(affected.length > 0); }}>
                <AudioWaveform /><span><strong>NAM Capture</strong><small>Drive, fuzz, amps and cabinets · TONE3000</small></span>
              </button>
              <button className="capture-gear" data-recommended={modulation} onClick={() => setMethod('ltvir')}>
                <Waves /><span><strong>Modulation Capture</strong><small>Tremolo, chorus, phaser, flanger and vibrato · Offline</small>
                  {modulation && <b>Recommended</b>}</span>
              </button>
            </div>
          </div> : setup && method === 'ltvir' ? <div className="capture-wizard capture-setup modulation-setup">
            <label>Capture Name<input maxLength={64} value={captureName} onChange={event => setCaptureName(event.target.value)} /></label>
            <div className="capture-gear-grid capture-profiles" role="group" aria-label="Capture Profile">
              {modulationProfiles.map(({ id, name, minutes, phases, taps, hint }) =>
                <button className="capture-gear" key={id} aria-pressed={profile === id} onClick={() => setProfile(id)}>
                  <span><strong>{name} · {minutes} min</strong><small>{hint}</small><small>{phases} phases × {taps} taps</small></span>
                </button>)}
            </div>
            <div className="capture-gear-grid capture-profiles" role="group" aria-label="Fitting Mode">
              {modulationFits.map(({ id, name, hint }) =>
                <button className="capture-gear" key={id} aria-pressed={fitMode === id} onClick={() => setFitMode(id)}>
                  <span><strong>{name}</strong><small>{hint}</small></span>
                </button>)}
            </div>
            <p>Times include calibration, recording and Enhanced fitting. {fitMode === 'refined'
              ? 'You get a Standard capture and local files for a computer with a GPU. Desktop time is extra.'
              : fitMode === 'enhanced' ? 'Artemis keeps Standard if the new fit fails its checks.' : 'Standard usually finishes sooner.'}
              {' '}Keep the pedal on and its controls still.</p>
            <div className="capture-stage-actions">
              <button className="capture-button" onClick={() => setMethod(undefined)}>Back</button>
              <button className="capture-button" onClick={() => setAudition(true)}>Check Levels</button>
              <button className="capture-button capture-primary" disabled={!captureName.trim()} onClick={start}><Waves />Calibrate &amp; Record</button>
            </div>
          </div> : setup && warning ? <div className="capture-wizard">
            <p>NAM may lose repeats, tails, motion or pitch changes from these pedals.</p>
            <ul>{affected.map(label => <li key={label}>{label}</li>)}</ul>
            <div className="capture-stage-actions">
              <button className="capture-button" onClick={() => setSetup(false)}>Back to Chain</button>
              <button className="capture-button capture-primary" onClick={() => setWarning(false)}>Proceed Anyway</button>
            </div></div> : setup ? <Tone3000Account partnership>{() =>
            <CaptureGearSetup routing={routing} setRouting={setRouting} gear={gear} setGear={setGear} chain={defaultName} onStart={start} onLevels={() => setAudition(true)} />
          }</Tone3000Account> : editSlot !== null && <>
            <p>Choose a pedal for slot {editSlot + 1}.</p>
            <div className="capture-library">
              {library.flatMap(({ loopId, pedal }, index) => {
                if (!pedal) return [];
                const loop = index + 1;
                const oldSlot = slots.indexOf(loop);
                return [<button key={loopId} className="capture-choice" onClick={() => place(loop)}>
                  <HardwarePedalTile name={pedal.name} category={pedal.type} colorClass={pedal.color} />
                  <span>{loopId}</span><small>{oldSlot < 0 ? 'Available' : oldSlot === editSlot ? 'Selected' : 'In slot ' + (oldSlot + 1)}</small>
                </button>];
              })}
            </div>
            {!library.some(row => row.pedal) && <p>Assign pedals to loops L1–L5 in My Pedalboard.</p>}
            {slots[editSlot] && <button className="capture-button" onClick={() => place(null)}><Trash2 />Remove from Chain</button>}
          </>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </div>;
}
