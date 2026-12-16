import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Play, Radio, Square } from 'lucide-react';
import { connectHoustonApi, type MidiClockOutputStatus } from '../../lib/houstonApi';
import { useMidiClock } from '../../lib/useMidiClockBpm';
import { MidiNumberInput } from './MidiNumberInput';
import './models/midi/midiClock.css';

const DEFAULT_OUTPUT_BPM = '120';

export function MidiClockPage() {
  const received = useMidiClock();
  const [bpm, setBpm] = useState(DEFAULT_OUTPUT_BPM);
  const tempoEdited = useRef(false);
  const [output, setOutput] = useState<MidiClockOutputStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    const api = await connectHoustonApi();
    if (!api) return;
    const response = await api.getMidiClockOutputStatus();
    if (response.ok && response.midiClock) {
      setOutput(response.midiClock);
      if (!tempoEdited.current) setBpm(String(response.midiClock.bpm));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const start = async () => {
    const resolvedBpm = Number(bpm);
    if (!Number.isFinite(resolvedBpm) || resolvedBpm < 20 || resolvedBpm > 360) {
      setError('Enter a tempo from 20 to 360 BPM.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const api = await connectHoustonApi();
      if (!api) throw new Error('Houston API is unavailable.');
      const response = await api.startMidiClockOutput(resolvedBpm);
      if (!response.ok || !response.midiClock) throw new Error(response.error || 'Could not start MIDI clock.');
      setOutput(response.midiClock);
      tempoEdited.current = false;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    setError('');
    try {
      const api = await connectHoustonApi();
      if (!api) throw new Error('Houston API is unavailable.');
      const response = await api.stopMidiClockOutput();
      if (!response.ok || !response.midiClock) throw new Error(response.error || 'Could not stop MIDI clock.');
      setOutput(response.midiClock);
      tempoEdited.current = false;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="midi-clock-page">
      <section className="midi-clock-panel midi-clock-panel-receive" aria-label="Receive MIDI clock">
        <header className="midi-clock-panel-heading"><ArrowDownLeft aria-hidden="true" /><h2>Receive</h2></header>
        <div className="midi-clock-received" data-clock-locked={received.locked}>
          <div className="midi-clock-received-signal" aria-hidden="true">
            {received.locked ? <span key={received.beat} className="midi-clock-beat" /> : null}
            <Radio />
          </div>
          <div className="midi-clock-received-tempo">
            <output>{received.bpm === null ? '--' : Math.round(received.bpm)}</output>
            <span>BPM</span>
          </div>
          <p className="midi-clock-received-status" role="status">
            <span className="midi-clock-status-dot" aria-hidden="true" />
            {received.locked ? received.running ? 'Locked · Running' : 'Clock locked' : 'Waiting for MIDI clock'}
          </p>
        </div>
      </section>

      <section className="midi-clock-panel midi-clock-panel-send global-settings-surface" aria-label="Send MIDI clock" aria-busy={busy}>
        <header className="midi-clock-panel-heading"><ArrowUpRight aria-hidden="true" /><h2>Send</h2></header>
        <div className="midi-clock-output">
          <div className="midi-clock-tempo-control">
            <label htmlFor="midi-clock-output-bpm">Output Tempo</label>
            <div className="midi-clock-tempo-field">
              <MidiNumberInput id="midi-clock-output-bpm" value={bpm} min={20} max={360} deferMinClamp ariaLabel="MIDI clock output BPM" onChange={(value) => { tempoEdited.current = true; setBpm(value); }} />
              <span aria-hidden="true">BPM</span>
            </div>
            <span className="midi-clock-tempo-range">20–360 BPM</span>
          </div>
          <div className="midi-clock-transport">
            <button type="button" onClick={() => void start()} disabled={busy || !bpm}>
              <Play aria-hidden="true" />{output?.running ? 'Update' : 'Start'}
            </button>
            <button type="button" onClick={() => void stop()} disabled={busy || !output?.running}>
              <Square aria-hidden="true" />Stop
            </button>
          </div>
          <div className="midi-clock-output-status" role="status">
            <span className="midi-clock-status-dot" data-running={Boolean(output?.running)} aria-hidden="true" />
            {output?.running ? `Sending ${Math.round(output.bpm)} BPM` : 'Clock output stopped'}
          </div>
          {output && (output.droppedTicks > 0 || output.sendErrors > 0) ? (
            <div className="midi-clock-diagnostics">Dropped {output.droppedTicks} · Errors {output.sendErrors}</div>
          ) : null}
          {error ? <div role="alert" className="midi-clock-error">{error}</div> : null}
        </div>
      </section>
    </div>
  );
}
