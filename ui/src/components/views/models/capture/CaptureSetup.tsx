import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, AudioWaveform, Folder, Lock } from 'lucide-react';
import { dismissOnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import type { Tone, Tone3000Client, ToneAccount } from '../../../../lib/tone3000';
import type { CaptureGear, CapturePack } from '../../../../lib/capture';
import { ChoiceStepper } from '../../../../ChoiceStepper';
import { gearTypes } from './CaptureGear';

interface Props {
  account: ToneAccount;
  client: Tone3000Client;
  defaultName: string;
  gear: CaptureGear;
  previousPack?: Pick<Tone, 'id' | 'title'>;
  onStart: (name: string, pack: CapturePack) => Promise<void>;
}

export function CaptureSetup({ account, client, defaultName, gear, previousPack, onStart }: Props) {
  const [epochs, setEpochs] = useState('200');
  const [name, setName] = useState(defaultName.slice(0, 64));
  const [packStep, setPackStep] = useState(false);
  const [packName, setPackName] = useState<string>();
  const [existing, setExisting] = useState(!!previousPack);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [tones, setTones] = useState<Tone[]>([]);
  const [selected, setSelected] = useState<number | null>(previousPack?.id ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    if (!existing || !packStep) return;
    let active = true;
    setLoading(true);
    setError('');
    const timer = window.setTimeout(() => {
      void client.search({ kind: 'nam', scope: 'created', gear, query, page }).then(result => {
        if (!active) return;
        const packs = result.tones.filter(tone => tone.kind === 'nam' && tone.gear === gear);
        setTones(packs);
        setPages(result.totalPages);
      }).catch(reason => {
        if (active) setError(reason instanceof Error ? reason.message : 'Could not load your packs.');
      }).finally(() => { if (active) setLoading(false); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [client, existing, packStep, gear, query, page, attempt]);

  const title = (packName ?? name).trim();
  async function submit(e: FormEvent) {
    e.preventDefault();
    dismissOnScreenKeyboard();
    if (!name.trim() || submitting) return;
    if (!packStep) { setPackStep(true); return; }
    if (existing ? !selected : !title) return;
    setSubmitting(true);
    setError('');
    try { await onStart(name.trim(), { ...(existing && selected ? { toneId: selected } : { packName: title }), maxEpochs: Number(epochs) }); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not start training.'); }
    finally { setSubmitting(false); }
  }
  return <form className="capture-setup capture-wizard" onSubmit={submit} onKeyDown={event => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing) {
      event.preventDefault();
      dismissOnScreenKeyboard();
    }
  }}>
    <div className="capture-stage-heading"><h3>{packStep ? 'Choose a Tone Pack' : 'Name Your Model'}</h3>
      <small>{account.user?.username ? '@' + account.user.username : 'Your TONE3000 account'}</small></div>
    {!packStep ? <>
      <label>Model Name<input required maxLength={64} value={name} onChange={e => setName(e.target.value)} /></label>
      <ChoiceStepper label="Training Epochs" value={epochs} onChange={setEpochs}
        options={['200', '400'].map(value => ({ value, label: value + ' Epochs' }))} />
      <p>Include the channel, gain or mic setting that distinguishes this take.</p>
    </> : <>
      <div className="capture-tabs">{['New pack', 'Existing pack'].map((label, i) => <button type="button" key={label}
        aria-pressed={existing === Boolean(i)} onClick={() => { setExisting(Boolean(i)); setError(''); }}>{label}</button>)}</div>
      {existing ? <>
        <label>Search Your Packs<input type="search" value={query} onChange={e => {
          setQuery(e.target.value); setPage(1); setSelected(null);
        }} /></label>
        {previousPack && selected === previousPack.id && !tones.some(t => t.id === selected) &&
          <small>Selected pack · {previousPack.title}</small>}
        {loading ? <p role="status">Loading packs…</p> : <div className="capture-pack-list">{tones.map(tone =>
          <button type="button" key={tone.id} aria-pressed={selected === tone.id} onClick={() => setSelected(tone.id)}>
            {tone.image ? <img src={tone.image} alt="" /> : <Folder />}<span>{tone.title}<small>{gearTypes[gear].title} · {tone.modelCount} models</small></span>
          </button>)}</div>}
        {!loading && !error && !tones.length && <p>No matching packs.</p>}
        {pages > 1 && <div className="capture-pages"><button type="button" disabled={page <= 1} onClick={() => { setPage(page - 1); setSelected(null); }}>Previous</button>
          <span>{page} / {pages}</span><button type="button" disabled={page >= pages} onClick={() => { setPage(page + 1); setSelected(null); }}>Next</button></div>}
      </> : <><label>New Pack Name<input required maxLength={200} value={packName ?? name} onChange={e => setPackName(e.target.value)} /></label>
        <p className="capture-pack-meta"><Lock />Private pack · {gearTypes[gear].title}</p></>}
    </>}
    {error && <p role="alert" className="capture-error">{error} {existing && <button type="button" onClick={() => setAttempt(n => n + 1)}>Reload Packs</button>}</p>}
    <div className="capture-stage-actions">
      {packStep && <button type="button" className="capture-button" disabled={submitting} onClick={() => setPackStep(false)}>Back</button>}
      <button className="capture-button capture-primary" data-osk-dismiss="true" disabled={!name.trim() || submitting || (packStep && (existing ? !selected || loading : !title))}>
        {packStep ? <AudioWaveform /> : <ArrowRight />}{submitting ? 'Submitting…' : packStep ? 'Start Training' : 'Next'}</button>
    </div>
  </form>;
}
