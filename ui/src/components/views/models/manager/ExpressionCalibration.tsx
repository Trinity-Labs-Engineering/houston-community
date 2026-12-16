import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CalibrationReading, HoustonApi } from '../../../../lib/houstonApi';

type Props = { pedal: 1 | 2; getApi: () => Promise<HoustonApi | null> };

export function ExpressionCalibration(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="calibrate-expression" data-no-swipe="true" onClick={() => setOpen(true)}>
      Calibrate Expression
    </button>
    {open && createPortal(<Capture {...props} close={() => setOpen(false)} />, document.body)}
  </>;
}

function Capture({ pedal, getApi, close }: Props & { close: () => void }) {
  const [reading, setReading] = useState<Partial<CalibrationReading>>({});
  const [attempt, setAttempt] = useState(0);
  const [learning, setLearning] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const client = useRef<HoustonApi | null>(null);
  const saving = useRef(false);

  // Keep the live connection open even when both performance inputs are disabled.
  useEffect(() => {
    let disposed = false;
    let off: (() => void) | undefined;
    void getApi().then(api => {
      if (!disposed) off = api?.subscribeExpressionEvents(() => {});
    }).catch(() => {});
    return () => { disposed = true; off?.(); };
  }, [getApi]);

  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;

    const run = async () => {
      const api = await getApi();
      if (disposed) return;
      if (!api) throw new Error('Houston is unavailable. Retry when connected.');
      client.current = api;

      await api.expressionCalibration(pedal, 'begin');
      const poll = async () => {
        if (disposed || saving.current) return;
        try {
          const next = await api.expressionCalibration(pedal, 'read');
          if (!disposed && !saving.current) {
            setReading(next);
            timer = window.setTimeout(poll, 230);
          }
        } catch (e) {
          if (!disposed) fail(e);
        }
      };
      if (!disposed) {
        setBusy(false);
        if (learning) void poll();
      }
    };
    function fail(e: unknown) {
      setBusy(false);
      setError(e instanceof Error ? e.message : 'Check the pedal and retry.');
      void client.current?.expressionCalibration(pedal, 'cancel').catch(() => {});
    }
    void run().catch(e => { if (!disposed) fail(e); });
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      void client.current?.expressionCalibration(pedal, 'cancel').catch(() => {});

      client.current = null;
    };
  }, [pedal, getApi, attempt, learning]);

  const finish = async (action: 'save' | 'reset') => {
    if (!client.current || saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      await client.current.expressionCalibration(pedal, action);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not store the calibration. Retry.');
      setConfirm(false);
      saving.current = false;
      setBusy(false);
    }
  };
  const retry = (start: boolean) => {
    setError('');
    setReading({});
    setBusy(true);
    setConfirm(false);
    setLearning(start);
    setAttempt(n => n + 1);
  };

  const prompt = confirm ? 'Restore the full 0–127 range for EXP ' + pedal + '?'
    : !learning ? 'Press your heel all the way down. Tap Learn Heel and hold still.'
    : reading.heel == null ? 'Keep your heel down until the heel value appears.'
    : reading.toe == null ? 'Sweep all the way to toe down and hold still. Travel must be at least ' + reading.minimum + ' steps.'
    : 'Check both endpoints before saving. Keep the pedal still or continue to the end of its travel.';
  return <div className="expression-capture" data-no-swipe="true" role="dialog" aria-modal="true"
    aria-label={'Calibrate EXP ' + pedal} onPointerDown={e => e.stopPropagation()}>
    <section>
      <h2>{confirm ? 'Reset Calibration' : 'Calibrate Expression'} · EXP {pedal}</h2>
      <p role="status">{error || prompt}</p>
      <div className="expression-readings">
        {(['raw', 'heel', 'toe', 'corrected'] as const).map((field, i) =>
          <span key={field}>{['Incoming', 'Heel', 'Toe', 'Corrected'][i]}<output>{reading[field] ?? '–'}</output></span>)}
      </div>
      <p>{reading.low != null ? 'Saved range ' + reading.low + '–' + reading.high + '. ' : ''}
        Recalibrate when you change pedals. Inversion and output limits stay the same.</p>
      <footer>
        <button disabled={saving.current} onClick={close}>Cancel</button>
        {!error && <button disabled={busy} onClick={() => confirm ? void finish('reset') : setConfirm(true)}>
          {confirm ? 'Confirm Reset' : 'Reset Calibration'}</button>}
        {!confirm && (error || learning) && <button disabled={busy} onClick={() => retry(false)}>Retry</button>}
        {!confirm && !error && <button className="primary" disabled={busy || (learning && reading.toe == null)}
          onClick={() => learning ? void finish('save') : retry(true)}>{learning ? 'Save' : 'Learn Heel'}</button>}
      </footer>
    </section>
  </div>;
}
