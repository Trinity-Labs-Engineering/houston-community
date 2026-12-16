import { useCallback, useEffect, useRef, useState } from 'react';
import { SvgKnobControl } from '../pedals/SvgKnobControl';
import { DEFAULT_PAD_VOLUME } from '../../../../lib/jamUtilities';
import './samplePads.css';
import type { JamMasterRoutingModes } from '../../../../lib/jamMasterRouting';
import { ChoiceStepper } from '../../../../ChoiceStepper';
import { connectHoustonApi, type SamplePadsState } from '../../../../lib/houstonApi';
import { FOOTSWITCH_UI_MODE_EVENT, type FootswitchUiModeDetail } from '../../../../lib/footswitchNavigation';

// The native helper continues playing across Jam page remounts.
let padsRequested = false;
let pendingKitChange = Promise.resolve();

export function useSamplePads(needed: boolean, ready: boolean, open: boolean, songId: string | null, kit: string | undefined, volume: number, audiblePreset: string | null, routing: JamMasterRoutingModes, slotId?: number, onResolved?: (id: string) => void) {
  const resolved = useRef(onResolved);
  resolved.current = onResolved;
  const [state, setState] = useState<SamplePadsState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [bank, setBank] = useState(0);
  const [lastHit, setLastHit] = useState<number | null>(null);
  const hitVolume = useRef(volume);
  useEffect(() => { hitVolume.current = volume; }, [volume]);
  const previewVolume = useCallback((value: number) => { hitVolume.current = value; }, []);
  const flash = useRef<number>();
  const epoch = useRef(0);

  const update = useCallback((action: 'prepare' | 'assign' | 'stop', params: {kit?: string; pad?: number; sample?: string} = {}, onCreated?: (kit: string) => void) => {
    const request = ++epoch.current;
    if (action === 'prepare') setState(null);
    setBusy(true);
    setError('');
    pendingKitChange = pendingKitChange.then(async () => {
      if (request !== epoch.current) return;
      const api = await connectHoustonApi();
      if (!api) throw new Error('Houston audio is unavailable.');
      const result = await api.samplePads(action, params);
      if (!result.ok) throw new Error(result.error || 'Sample Pads could not load.');
      if (request !== epoch.current) return;
      setState(action === 'stop' ? null : result.samplePads ?? null);
      if (action === 'prepare' && params.kit === undefined && result.samplePads && !result.samplePads.needsKitChoice) {
        resolved.current?.(result.samplePads.kit);
      }
      if (action === 'assign' && !params.kit && result.samplePads?.kit) onCreated?.(result.samplePads.kit);
    }).catch(e => {
      if (request === epoch.current) setError(String(e.message || e));
    }).finally(() => { if (request === epoch.current) setBusy(false); });
  }, []);

  useEffect(() => {
    if (!ready) return;
    if (!needed) {
      if (padsRequested) update('stop');
      padsRequested = false;
      return;
    }
    // Scene work gets the audio engine first. Kit loading never blocks its acknowledgement.
    const timer = window.setTimeout(() => {
      padsRequested = true;
      update('prepare', { kit });
    }, 0);
    return () => { ++epoch.current; window.clearTimeout(timer); };
  }, [needed, ready, songId, slotId, kit, audiblePreset, routing, update]);

  useEffect(() => () => { window.clearTimeout(flash.current); }, []);
  useEffect(() => { if (!open) { setBank(0); setLastHit(null); } }, [open]);
  const hit = useCallback((pad: number) => {
    if (busy || !state?.pads[pad]?.sample) return;
    setLastHit(pad);
    window.clearTimeout(flash.current);
    flash.current = window.setTimeout(() => setLastHit(null), 110);
    const level = hitVolume.current;
    void connectHoustonApi().then(async api => {
      const response = await api?.samplePads('hit', { pad, volume: level });
      if (!response?.ok) setError(response?.error || 'Pad playback failed.');
    }).catch(e => setError(String(e.message || e)));
  }, [busy, state]);
  useEffect(() => {
    if (!open) return;
    const trigger = (event: Event) => hit(bank + (event as CustomEvent<number>).detail);
    window.addEventListener('houston:pad-hit', trigger);
    return () => window.removeEventListener('houston:pad-hit', trigger);
  }, [open, bank, hit]);

  useEffect(() => {
    if (!open) return;
    const leds: FootswitchUiModeDetail['leds'] = [{ led: 1, rgb: [237, 184, 0] }];
    for (let i = 0; i < 4; i++) leds.push({ led: (i + 2) as 2 | 3 | 4 | 5, rgb: state?.pads[bank + i]?.sample ? [241, 80, 37] : [0, 0, 0] });
    window.dispatchEvent(new CustomEvent(FOOTSWITCH_UI_MODE_EVENT, { detail: { active: true, leds } }));
    return () => { window.dispatchEvent(new CustomEvent(FOOTSWITCH_UI_MODE_EVENT, { detail: { active: false } })); };
  }, [open, bank, state]);

  return { state, busy, bank, setBank, lastHit, error, update, kit, volume, previewVolume };
}

export function SamplePadControls({ pads, onChooseKit, onVolume }: { pads: ReturnType<typeof useSamplePads>; onChooseKit: (kit: string) => void; onVolume: (value: number) => void }) {
  const [editing, setEditing] = useState(false);
  const [slot, setSlot] = useState(0);
  const { state, bank, setBank, busy, update } = pads;
  const names = state?.kits.map(item => item.label) ?? [];
  const kits = state?.kits.map(item => names.indexOf(item.label) === names.lastIndexOf(item.label)
    ? item : { ...item, label: item.label + ' · ' + item.value }) ?? [];
  const [displayVolume, setDisplayVolume] = useState(pads.volume);
  if (state?.kit === '' && kits.length) kits.unshift({ value: '', label: 'New Kit' });
  if (state?.needsKitChoice) return <section className="sample-pads" data-no-swipe="true">
    <h2>Choose a Kit</h2>
    <p>This song has no saved kit. Choose one before editing or saving.</p>
    <div style={{ overflowY: 'auto', touchAction: 'pan-y' }}>{kits.map(item =>
      <button style={{display: 'block', minHeight: 52, width: '100%', overflowWrap: 'anywhere'}}
        key={item.value} disabled={busy} onClick={() => onChooseKit(item.value)}>{item.label}</button>)}</div>
  </section>;
  return <section data-sample-pads className="sample-pads" data-no-swipe="true">
    <header><h2>Sample Pads</h2>
      <button disabled={!state || busy} aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Edit Kit'}</button>
    </header>
    {pads.error && <div role="alert">{pads.error} <button onClick={() => { update('prepare', { kit: pads.kit }); }}>Retry</button>{pads.kit && <button onClick={() => onChooseKit('')}>Choose Another Kit</button>}</div>}
    {state ? <div className="pad-controls">
      <div className="pad-volume">
        <span>Volume</span>
        <div className="pad-pot"><SvgKnobControl label="Sample Pads Volume" showLabel={false}
          min={0} max={100} step={1} value={pads.volume} defaultValue={DEFAULT_PAD_VOLUME}
          valueFormatter={v => v + '%'} onRenderedValueChange={setDisplayVolume} onPreview={pads.previewVolume} onChange={value => { pads.previewVolume(value); onVolume(value); }} /></div>
        <output>{displayVolume}%</output>
      </div>
      <div className="pad-settings">
        <div className="pad-field"><span>Kit</span>{kits.length > 1
          ? <ChoiceStepper label="Kit" value={state.kit} options={kits} disabled={busy} onChange={onChooseKit}/>
          : <span className="pad-current">{kits[0]?.label || 'New Kit'}</span>}</div>
        {editing ? <>
          <div className="pad-field"><span>Pad</span><ChoiceStepper label="Pad" value={String(slot)} disabled={busy}
            options={state.pads.map((p, i) => ({ value: String(i), label: (i + 1) + ' · ' + p.label }))}
            onChange={v => setSlot(Number(v))}/></div>
          <div className="pad-field"><span>Sample</span>{state.samples.length
            ? <ChoiceStepper label="Sample" value={state.pads[slot].sample} disabled={busy}
                options={[{ value: '', label: 'Empty' }, ...state.samples.map(s => ({ value: s, label: s.length > 36 ? s.slice(0, 14) + '…' + s.slice(-20) : s }))]}
                onChange={sample => update('assign', { kit: state.kit, pad: slot, sample }, onChooseKit)}/>
            : <span className="pad-current pad-import">Launchpad → Files → Tracks → Library → Samples → Import Samples</span>}</div>
        </> : <div className="pad-banks">
          {[0, 4].map(start => <button key={start} aria-pressed={bank === start} onClick={() => setBank(start)}>Pads {start + 1}–{start + 4}</button>)}
        </div>}
      </div>
    </div> : !pads.error && <div role="status">Loading Kit…</div>}
  </section>;
}
