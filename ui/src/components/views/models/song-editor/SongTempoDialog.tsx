import { useState } from 'react';
import { dismissOnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { MidiNumberInput } from '../../MidiNumberInput';
import type { JamMasterRoutingModes } from '../../../../lib/jamMasterRouting';
import { nextOutputSourceRouting } from '../../../../lib/presetEditorState';
import './songTempoDialog.css';

export function SongTempoDialog({ bpm, clickEnabled = false, error, masterRouting, onSave, onClose }: {
  bpm: number | null;
  clickEnabled?: boolean;
  error: string;
  masterRouting: JamMasterRoutingModes;
  onSave: (bpm: number | undefined, masterRouting: JamMasterRoutingModes, click?: boolean) => Promise<boolean>;
  onClose: () => void;
}) {
  const [clickDraft, setClickDraft] = useState<boolean | null>(null);
  const click = clickDraft ?? clickEnabled;
  const [bpmDraft, setBpmDraft] = useState<string | null>(null);
  const value = bpmDraft ?? String(bpm ?? 120);
  const [routing, setRouting] = useState(masterRouting);
  const { enabled, bypassAmpStacks } = routing;
  const [busy, setBusy] = useState(false);
  const valid = value !== '' && Number.isFinite(Number(value)) && Number(value) >= 20 && Number(value) <= 360;
  const close = () => { dismissOnScreenKeyboard(); onClose(); };
  return (
    <div className="song-tempo-overlay fixed inset-0 z-[400] flex items-center justify-center overflow-hidden bg-black/70"
      data-osk-overlay="true" data-osk-layout="overlay" data-osk-persistent="true" data-osk-no-scroll="true"
      onClick={() => { if (!busy) close(); }}>
      <div role="dialog" aria-modal="true" aria-label="Song Tempo"
        data-osk-modal="true" data-osk-persistent="true" data-osk-keep-controls="true"
        className="song-tempo-dialog shadow-2xl"
        onClick={(event) => event.stopPropagation()}>
        <div className="song-tempo-content">
          <section className="song-tempo-bpm" aria-labelledby="song-bpm-heading">
            <h2 id="song-bpm-heading">Song BPM</h2>
            <p>Applies to this song.</p>
            <MidiNumberInput value={value} min={20} max={360} deferMinClamp ariaLabel="Song BPM" onChange={setBpmDraft} />
          </section>
          <section className="song-tempo-global" aria-labelledby="song-tempo-global-heading">
            <h2 id="song-tempo-global-heading">Global Controls</h2>
            <p>Shared across songs.</p>
            <button type="button" role="switch" aria-label="Practice Click" aria-checked={click}
              disabled={busy} className="song-tempo-switch" onClick={() => setClickDraft(!click)}>
              <span>Practice Click</span><span>{click ? 'On' : 'Off'}</span>
            </button>
            <button type="button" role="switch" aria-checked={enabled} aria-label="Global Master Routing"
              disabled={busy} onClick={() => setRouting(r => ({ ...r, enabled: !r.enabled }))}
              className="song-tempo-switch">
              <span>Global Master Routing</span><span>{enabled ? 'On' : 'Off'}</span>
            </button>
            <fieldset className="song-io-circles" disabled={!enabled || busy} aria-label="Global Inputs and Outputs">
              {(['A', 'B'] as const).map(bus => <label key={bus}>Input {bus}
                <button type="button" aria-label={`Input ${bus}: ${routing.inputRouting[bus]}`} data-route={routing.inputRouting[bus]}
                  onClick={() => setRouting(r => ({ ...r, inputRouting: { ...r.inputRouting, [bus]: r.inputRouting[bus] === 1 ? 2 : 1 } }))}>
                  {routing.inputRouting[bus]}</button></label>)}
              {([1, 2] as const).map(jack => {
                const source = routing.outputSources[jack];
                const side = jack === 1 ? 'L' : 'R';
                return <label key={jack}>Output {side}
                  <button type="button" aria-label={`Output ${side}: ${source}`} data-route={source}
                    onClick={() => setRouting(r => ({ ...r, outputSources: nextOutputSourceRouting(r.outputSources, jack) }))}>
                    {source === 'MIX' ? 'MIX' : source === 'BUSA' ? 'A' : 'B'}</button></label>;
              })}
            </fieldset>
            <div className="grid grid-cols-2 gap-3">
              {(['amp', 'cab'] as const).map(stage => {
                const active = bypassAmpStacks === true || bypassAmpStacks === stage;
                const other = stage === 'amp' ? 'cab' : 'amp';
                const otherActive = bypassAmpStacks === true || bypassAmpStacks === other;
                const label = stage === 'amp' ? 'Bypass Amp' : 'Bypass Cab';
                return <button key={stage} type="button" role="switch" aria-label={label} aria-checked={active}
                  disabled={busy} className="song-tempo-switch" onClick={() => {
                    const next = active ? (otherActive && other) : (otherActive || stage);
                    setRouting(r => ({ ...r, bypassAmpStacks: next }));
                  }}><span>{label}</span><span>{active ? 'On' : 'Off'}</span></button>;
              })}
            </div>
          </section>
          {error ? <p role="alert" className="song-tempo-error">{error}</p> : null}
        </div>
        <div className="song-tempo-actions">
          <button type="button" disabled={busy} data-osk-dismiss="true" onClick={close}>Cancel</button>
          <button type="button" disabled={busy || !valid} data-osk-dismiss="true"
            className="song-tempo-apply"
            onClick={async () => {
              setBusy(true);
              const nextBpm = bpmDraft !== null && Number(value) !== bpm ? Number(value) : undefined;
              if (await onSave(nextBpm, routing, clickDraft ?? undefined)) close();
              else setBusy(false);
            }}>
            {busy ? 'Saving…' : 'Apply'}
          </button>
        </div>
      </div>
    </div>
  );
}
