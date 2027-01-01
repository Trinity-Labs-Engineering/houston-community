import { useEffect, useRef, useState } from 'react';
import { connectHoustonApi, type AudioNotice, type SupportExport } from '../../../../lib/houstonApi';
import './audioSupport.css';

const messages = {
  bypass: 'Guitarix bypassed effects after an overload.',
  recovered: 'Effects restored after an overload.',
  limited: 'Repeated overloads. Automatic retries paused.',
  blocked: 'Effects are still bypassed. Check the audio route and try again.',
  gate: 'Audio route held. Select the preset again to retry the switch.',
  codec: 'Output level could not be restored. Retry the preset change.',
};

export function AudioSupport({ open, setOpen }: { open: boolean; setOpen: (value: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [notice, setNotice] = useState<AudioNotice>();
  const [dismissed, setDismissed] = useState<number>();
  const [includeLibrary, setLibrary] = useState(false);
  const [file, setFile] = useState<SupportExport>({ state: 'idle' });
  const [error, setError] = useState(false);
  const request = useRef(0);
  const [available, setAvailable] = useState(false);
  const [send, setSend] = useState(false);
  const saving = file.state === 'saving' || file.state === 'sending';
  const remote = saving ? file.state === 'sending' : send;

  useEffect(() => {
    let cancelled = false;
    let timer: number;
    const poll = async () => {
      const revision = request.current;
      try {
        const api = await connectHoustonApi();
        const result = await api?.getAudioHealth?.();
        if (!cancelled && result?.ok) {
          setAvailable(result.uploadAvailable === true);
          if (!result.uploadAvailable) setSend(false);
          setNotice(result.audioNotice?.id ? result.audioNotice : undefined);
          if (result.supportExport && revision === request.current) setFile(result.supportExport);
        }
      } finally {
        if (!cancelled) timer = window.setTimeout(poll, 1500);
      }
    };
    void poll();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, []);

  useEffect(() => {
    if (!notice?.id) return;
    const timer = window.setTimeout(() => setDismissed(notice.id), 12000);
    return () => window.clearTimeout(timer);
  }, [notice?.id]);

  useEffect(() => {
    if (open) {
      setLibrary(false);
      setSend(false);
      dialog.current?.showModal();
    } else dialog.current?.close();
  }, [open]);

  const save = async (copyRetained = false) => {
    const deliver = !copyRetained && send;
    request.current += 1;
    setError(false);
    setFile({ state: deliver ? 'sending' : 'saving' });
    const api = await connectHoustonApi();
    const result = await api?.saveSupportFile(
      copyRetained ? file.retainedLibrary === true : includeLibrary, deliver,
      copyRetained ? file.retainedId : undefined,
    );
    request.current += 1;
    setFile(result?.supportExport ?? { state: 'failed' });
    setError(!result?.ok);
    setLibrary(false);
    setSend(false);
  };
  const retry = async () => {
    const api = await connectHoustonApi();
    const result = await api?.retryAudio();
    setError(!result?.ok);
    if (result?.ok) {
      setDismissed(notice?.id);
      setOpen(false);
    } else setOpen(true);
  };
  const message = notice && `${notice.lane === 'primary' ? 'VL-1' : notice.lane === 'secondary' ? 'VL-2' : 'Outputs'} · ${messages[notice.kind]}`;
  const retryButton = notice?.retry && <button type="button" onClick={retry}>Retry Audio</button>;

  return <>
    {!open && notice && dismissed !== notice.id && <aside className="audio-notice" role="status">
      <button type="button" aria-label={`${message} Dismiss`} onClick={() => setDismissed(notice.id)}>{message}</button>
      {retryButton}
      <button type="button" onClick={() => setOpen(true)}>Save Support File</button>
    </aside>}
    <dialog className="audio-support" ref={dialog} aria-labelledby="audio-support-title" onCancel={() => setOpen(false)}>
      <header><h2 id="audio-support-title">Save Support File</h2>
        <button type="button" onClick={() => setOpen(false)}>Close</button>
      </header>
      {notice && <div className="audio-support-status">{message}{retryButton}</div>}
      {available && <div className="support-destination">
        <button type="button" disabled={saving} aria-pressed={!remote} onClick={() => setSend(false)}>Transfer Drive</button>
        <button type="button" disabled={saving} aria-pressed={remote} onClick={() => setSend(true)}>Send to Support</button>
      </div>}
      <p>{remote
        ? 'Send meter readings, audio faults and software versions to Trinity Labs. Files expire after 14 days. Add the report ID to your GitHub issue.'
        : 'Save recent meter readings, audio faults and software versions to the transfer drive. This option stays local.'}</p>
      <button type="button" className="audio-library" aria-pressed={includeLibrary} disabled={saving}
        onClick={() => setLibrary(!includeLibrary)}>
        Include Houston Library <strong>{includeLibrary ? 'On' : 'Off'}</strong>
      </button>
      <p>The optional library adds presets, songs, setlists, live effects, pedal settings, NAM models and IRs. Share only sounds you have permission to send.</p>
      {!saving && file.retainedId && <div className="audio-support-status">
        <span>Last failed ZIP {file.retainedLibrary ? 'with library' : 'with diagnostics only'} kept on Artemis.</span>
        <button type="button" onClick={() => save(true)}>Copy ZIP to Transfer Drive</button>
      </div>}
      <footer>
        <div role="status">
          {error ? 'Request failed. Check the connection and try again.'
            : file.state === 'sending' ? 'Sending… Keep Houston open.'
            : file.state === 'sent' ? `Sent · Report ID ${file.name}`
            : file.state === 'oversized' ? 'ZIP too large. Choose Send to Support with the library off.'
            : file.state === 'conflict' ? 'Report ID already exists. Send a new report to get a new ID.'
            : file.retryAfter ? `Upload limit reached. Try again in ${file.retryAfter} seconds.`
            : file.state === 'limited' ? 'You can try sending again now.'
            : file.state === 'unconfirmed' ? 'Upload unconfirmed. Check Wi-Fi before trying again.'
            : saving ? 'Saving… Keep USB transfer off until this finishes.'
            : file.state === 'saved' ? `Saved to Support/${file.name}`
            : file.state === 'failed' ? 'Save failed. Check free space, turn off USB transfer and pause edits.'
            : file.lastReportId ? `Last sent · Report ID ${file.lastReportId}`
            : send ? 'Only send this file if you agree to share its contents with Trinity Labs.'
            : 'Leave USB transfer off while saving. Enable it afterwards to copy the file.'}
        </div>
        <button type="button" disabled={saving || (remote && Boolean(file.retryAfter))} onClick={() => save()}>
          {saving ? (remote ? 'Sending…' : 'Saving…') : remote ? (includeLibrary ? 'Send With Library' : 'Send Diagnostics Only')
            : (includeLibrary ? 'Save With Library' : 'Save Diagnostics Only')}
        </button>
      </footer>
    </dialog>
  </>;
}
