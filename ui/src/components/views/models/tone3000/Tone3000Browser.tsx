import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Download, FlaskConical, Grid2X2, Headphones, Heart, ListFilter, Music2, Plus, Search, SlidersHorizontal, Square, UserRound, Waves, X } from 'lucide-react';
import { dismissOnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import type { AmpAssetFile } from '../../../../lib/houstonApi';
import type { Tone, Tone3000Client, ToneArchitecture, ToneFormat, ToneGear, ToneModel, ToneScope } from '../../../../lib/tone3000';
import logo from '../../../../assets/tone3000-wordmark.svg';
import { useCaptureController } from '../../../../lib/useCaptureController';
import { CaptureGallery } from '../capture/CaptureGallery';
import { Tone3000Account } from './Tone3000Account';
import './tone3000.css';

const libraries = [
  { scope: 'search', label: 'All Tones', Icon: Grid2X2 },
  { scope: 'favorited', label: 'Favorites', Icon: Heart },
  { scope: 'created', label: 'My Tones', Icon: UserRound },
  { scope: 'downloaded', label: 'Downloads', Icon: Download },
] as const;

function AmpHeadIcon() {
  return <svg aria-hidden="true" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="15" width="42" height="21" rx="4" />
    <path d="M17 15v-5h14v5M4 23h40M9 36v3m30-3v3M10 29h4m22 0h2" />
    <circle cx="23" cy="29.5" r="1.5" /><circle cx="30" cy="29.5" r="1.5" />
  </svg>;
}

function ComboAmpIcon() {
  return <svg aria-hidden="true" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
    <rect x="6" y="9" width="36" height="34" rx="4" />
    <path d="M17 9V5h14v4M6 19h36M13 14h3m6 0h3m6 0h3" />
    <circle cx="24" cy="31" r="8" /><circle cx="24" cy="31" r="3" />
  </svg>;
}

function CabinetIcon() {
  return <svg aria-hidden="true" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
    <rect x="9" y="4" width="30" height="40" rx="3" />
    <circle cx="24" cy="15" r="7" /><circle cx="24" cy="33" r="7" />
    <path d="M24 15h.1m-.1 18h.1" />
  </svg>;
}

function PedalIcon() {
  return <svg aria-hidden="true" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
    <rect x="11" y="4" width="26" height="40" rx="4" />
    <path d="M7 17h4m26 0h4M12 23h24M19 13h.1m9.9 0h.1M24 18h.1" />
    <circle cx="24" cy="34" r="4" />
  </svg>;
}

const gearCategories = [
  { value: '', label: 'All Gear', Icon: ListFilter },
  { value: 'amp', label: 'Amp Heads', Icon: AmpHeadIcon },
  { value: 'amp-cab', label: 'Amp + Cab', Icon: ComboAmpIcon },
  { value: 'cab', label: 'Cabinets', Icon: CabinetIcon },
  { value: 'pedal', label: 'Pedals', Icon: PedalIcon },
  { value: 'outboard', label: 'Outboard', Icon: SlidersHorizontal },
  { value: 'space', label: 'Spaces', Icon: Waves },
  { value: 'experimental', label: 'Experimental', Icon: FlaskConical },
] as const;

interface BrowserProps {
  kind: ToneFormat;
  destination: 'amp' | 'pedal';
  canAudition?: boolean;
  downloadOnly?: boolean;
  initialMyCaptures?: boolean;
  auditionEpoch?: number;
  onAudition: (file: AmpAssetFile) => Promise<void>;
  onStopAudition: () => Promise<void>;
  onApply: (file: AmpAssetFile) => Promise<void>;
  onClose: () => void | Promise<void>;
}

function useCatalogPage<T>(load: () => Promise<{ items: T[]; totalPages: number }>, enabled = true) {
  const [items, setItems] = useState<T[]>([]);
  const [pages, setPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setLoading(true);
    setError('');
    setItems([]);
    setPages(0);
    void load().then(result => {
      if (active) {
        setItems(result.items);
        setPages(result.totalPages);
      }
    }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : 'Unable to load the catalog.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [load, attempt, enabled]);

  return { items, pages, loading, error, retry: () => setAttempt(value => value + 1) };
}

function PageControls({ page, pages, onChange, disabled = false }: {
  page: number; pages: number; onChange: (page: number) => void; disabled?: boolean;
}) {
  if (pages < 2) return null;
  return <nav className="t3k-pages" aria-label="Result pages">
    <button className="t3k-btn" disabled={disabled || page <= 1} aria-label="Previous page" onClick={() => onChange(page - 1)}><ChevronLeft /></button>
    <span>{page} / {pages}</span>
    <button className="t3k-btn" disabled={disabled || page >= pages} aria-label="Next page" onClick={() => onChange(page + 1)}><ChevronRight /></button>
  </nav>;
}

function ToneArtwork({ tone }: { tone: Tone }) {
  return <span className="t3k-artwork">
    <Music2 aria-hidden="true" />
    {tone.image && <img src={tone.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
      onError={event => { event.currentTarget.hidden = true; }} />}
  </span>;
}

function ToneCredit({ tone }: { tone: Tone }) {
  return <span className="t3k-credit">
    {tone.creatorAvatar && <img src={tone.creatorAvatar} alt="" loading="lazy" referrerPolicy="no-referrer"
      onError={event => { event.currentTarget.hidden = true; }} />}
    <span>{tone.creator && `@${tone.creator}`}</span>
    <span>{tone.gear.replace(/-/g, ' + ')} · {tone.kind.toUpperCase()}</span>
  </span>;
}

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className="t3k-error">{message}<button className="t3k-btn" onClick={retry}>Retry</button></div>;
}

function ToneDetail({ client, tone, architecture, onBack, setEngineBusy, auditionEpoch, canAudition = true, downloadOnly = false, onAudition, onApply, onStopAudition }:
  Pick<BrowserProps, 'canAudition' | 'downloadOnly' | 'auditionEpoch' | 'onAudition' | 'onApply' | 'onStopAudition'> &
  { client: Tone3000Client; tone: Tone; architecture?: ToneArchitecture; onBack: () => void; setEngineBusy: (busy: boolean) => void }) {
  const [page, setPage] = useState(1);
  const load = useCallback(async () => {
    const result = await client.models({ toneId: tone.id, page, architecture });
    return { items: result.models, totalPages: result.totalPages };
  }, [client, tone.id, architecture, page]);
  const models = useCatalogPage(load);
  const [selectedId, setSelectedId] = useState<number>();
  const selected = models.items.find(model => model.id === selectedId) ?? models.items[0];
  const [playing, setPlaying] = useState<ToneModel | null>(null);
  useEffect(() => { setPlaying(null); }, [auditionEpoch]);
  const [savedId, setSavedId] = useState<number>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const active = useRef(true);
  const locked = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);

  async function run(task: () => Promise<void>, label: string) {
    if (locked.current) return;
    locked.current = true;
    setBusy(label);
    setError('');
    try { await task(); }
    catch (reason) { if (active.current) setError(reason instanceof Error ? reason.message : 'Could not load this model.'); }
    finally {
      locked.current = false;
      if (active.current) { setBusy(''); setEngineBusy(false); }
    }
  }

  async function useModel(mode: 'audition' | 'apply') {
    if (!selected) return;
    await run(async () => {
      // Resolve again on Add: another library view may have renamed the local file.
      const { asset } = await client.download(tone.id, selected.id);
      if (!active.current) return;
      if (!asset?.path || asset.kind !== tone.kind || asset.loadable === false) throw new Error('This model is unavailable for playback.');
      setEngineBusy(true);
      setBusy(mode === 'apply' ? (downloadOnly ? 'Saving to library…' : 'Adding to chain…') : 'Starting audition…');
      if (mode === 'apply') {
        await onApply(asset);
        if (downloadOnly && active.current) setSavedId(selected.id);
      } else {
        await onAudition(asset);
        if (active.current) setPlaying(selected);
      }
    }, 'Loading model…');
  }

  async function stop() {
    setEngineBusy(true);
    await onStopAudition();
    setEngineBusy(false);
    if (active.current) setPlaying(null);
  }

  return <>
    <div className="t3k-scroll" data-no-swipe="true">
      <div className="t3k-tone-heading">
        <button className="t3k-btn" disabled={!!busy} onClick={() => void run(async () => {
          if (playing) await stop();
          onBack();
        }, 'Returning to catalog…')}><ArrowLeft />Results</button>
        <ToneArtwork tone={tone} />
        <div><h2>{tone.title}</h2><ToneCredit tone={tone} /></div>
      </div>
      <h3 className="t3k-variants-title">Variants</h3>
      {models.loading && <p role="status">Loading models…</p>}
      {models.error && <LoadError message={models.error} retry={models.retry} />}
      {!models.loading && !models.error && !selected && <p>No models available in this pack.</p>}
      {!!models.items.length && <div className="t3k-variants" role="group" aria-label="Choose model">
        {models.items.map(model => <button className="t3k-model" key={model.id} disabled={!!busy}
          aria-pressed={selected?.id === model.id} onClick={() => setSelectedId(model.id)}>
          {playing?.id === model.id ? <Headphones /> : selected?.id === model.id ? <Check /> : null}
          <strong>{model.name}</strong>{model.size && <span>{model.size}</span>}
        </button>)}
      </div>}
      <PageControls page={page} pages={models.pages} disabled={!!busy} onChange={setPage} />
      {(tone.description || tone.license) && <details className="t3k-description">
        <summary>Description</summary>
        {tone.description && <p>{tone.description}</p>}
        {tone.license && <small>{tone.license}</small>}
      </details>}
    </div>
    <div className="t3k-action-bar">
      <div aria-live="polite" className={error ? 't3k-error' : 't3k-muted'}>
        {error || busy || (playing ? `Auditioning · ${playing.name}` : !canAudition && !downloadOnly ? 'Audition requires an active loop.' : selected?.name)}
      </div>
      {playing && <button className="t3k-btn" disabled={!!busy} onClick={() => void run(stop, 'Stopping audition…')}><Square />Stop</button>}
      {!downloadOnly && (!playing || playing.id !== selected?.id) && <button className="t3k-btn" disabled={!canAudition || !selected || !!busy} onClick={() => void useModel('audition')}><Headphones />Audition</button>}
      <button className="t3k-btn t3k-primary" disabled={!selected || !!busy || (downloadOnly && savedId === selected.id)} onClick={() => void useModel('apply')}>
        {downloadOnly ? <Download /> : <Plus />}{downloadOnly ? (selected && savedId === selected.id ? 'Downloaded' : 'Download') : 'Add to Chain'}
      </button>
    </div>
  </>;
}

function CatalogToolbar({ children, closeButton }: { children?: ReactNode; closeButton: ReactNode }) {
  return <header className="t3k-toolbar">
    <img src={logo} className="t3k-toolbar-logo" alt="TONE3000" />
    {children}
    {closeButton}
  </header>;
}

function FilterGroup({ label, selection, children }: { label: string; selection: string; children: ReactNode }) {
  return <section className="t3k-filter-group" aria-label={label}>
    <h3 title={selection}>{selection}</h3>
    <div className="t3k-filter-buttons">{children}</div>
  </section>;
}

function Catalog({ client, closeButton, ...props }: BrowserProps & {
  client: Tone3000Client; closeButton: ReactNode; setEngineBusy: (busy: boolean) => void;
}) {
  const capture = useCaptureController();
  const [myCaptures, setMyCaptures] = useState(!!props.initialMyCaptures);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<ToneScope>('search');
  const [gear, setGear] = useState<ToneGear | ''>('');
  const [page, setPage] = useState(1);
  const [tone, setTone] = useState<Tone | null>(null);
  const filter: ToneArchitecture | undefined = props.kind === 'nam' ? '2' : undefined;
  const load = useCallback(async () => {
    const result = await client.search({ query, page, kind: props.kind, architecture: filter, scope, ...(gear ? { gear } : {}) });
    return { items: result.tones, totalPages: result.totalPages };
  }, [client, query, page, props.kind, filter, scope, gear]);
  const catalog = useCatalogPage(load, !myCaptures);

  if (myCaptures && capture) return <>
    <CatalogToolbar closeButton={closeButton}>
      <button type="button" className="t3k-btn" aria-label="Tone Catalog" title="Tone Catalog"
        onClick={() => setMyCaptures(false)}><ArrowLeft /></button>
      <h2>My Captures</h2>
    </CatalogToolbar>
    <CaptureGallery completedOnly state={capture.state} error={capture.error} onRefresh={capture.refresh}
      onSelect={props.onApply} onBusyChange={props.setEngineBusy} />
  </>;
  if (tone) return <>
    <CatalogToolbar closeButton={closeButton} />
    <ToneDetail key={tone.id} client={client} tone={tone} architecture={filter} {...props} onBack={() => setTone(null)} />
  </>;
  return <>
    <CatalogToolbar closeButton={closeButton}>
      <form className="t3k-search" onSubmit={event => {
        event.preventDefault();
        if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
        setQuery(text.trim()); setPage(1);
      }}>
        <div className="t3k-search-field">
          <input type="search" aria-label="Search tones" placeholder={props.kind === 'ir' ? 'Search cabinet IRs' : 'Search NAM captures'}
            value={text} onChange={event => setText(event.target.value)} />
          <button className="t3k-btn t3k-primary" type="submit" aria-label="Search" data-osk-dismiss="true"><Search aria-hidden="true" /></button>
        </div>
      </form>
    </CatalogToolbar>
    <div className="t3k-gallery">
      <aside className="t3k-filters" aria-label="Tone filters">
        <FilterGroup label="Library" selection={libraries.find(library => library.scope === scope)!.label}>
          {libraries.map(({ scope: library, label, Icon }) => <button className="t3k-btn" type="button" data-osk-dismiss="true" key={library}
            aria-label={label} title={label} aria-pressed={scope === library} onClick={() => {
              setScope(library); setPage(1);
            }}><Icon aria-hidden="true" /></button>)}
        </FilterGroup>
        {capture && props.kind === 'nam' && !props.downloadOnly &&
          <button className="t3k-btn" type="button" onClick={() => { setMyCaptures(true); void capture.refresh(); }}>
            <Waves aria-hidden="true" />My Captures
          </button>}
        <FilterGroup label="Gear" selection={gearCategories.find(category => category.value === gear)!.label}>
          {gearCategories.map(({ value, label, Icon }) => <button className="t3k-btn" type="button" data-osk-dismiss="true" key={value}
            aria-label={label} title={label} aria-pressed={gear === value} onClick={() => {
              setGear(value); setPage(1);
            }}><Icon aria-hidden="true" /></button>)}
        </FilterGroup>
      </aside>
      <div className="t3k-scroll" data-no-swipe="true" key={JSON.stringify([scope, page, query, gear])}>
        {catalog.loading && <p role="status">Loading tones…</p>}
        {catalog.error && <LoadError message={catalog.error} retry={catalog.retry} />}
        {!catalog.loading && !catalog.error && !catalog.items.length && <p>{catalog.pages > 1 ? 'No matching tones on this page.' : 'No tones found. Try another search or library.'}</p>}
        <div className="t3k-results">{catalog.items.map(item => <button className="t3k-tone-card" data-osk-dismiss="true" key={item.id} onClick={() => setTone(item)}>
          <ToneArtwork tone={item} />
          <span className="t3k-card-copy"><strong>{item.title}</strong><ToneCredit tone={item} /></span>
        </button>)}</div>
        <PageControls page={page} pages={catalog.pages} onChange={setPage} />
      </div>
    </div>
  </>;
}

export function Tone3000Browser(props: BrowserProps) {
  const [closing, setClosing] = useState(false);
  const [engineBusy, setEngineBusy] = useState(false);
  const [closeError, setCloseError] = useState('');
  const previousFocus = useRef<HTMLElement | null>(null);
  // The editor owns engine rollback, including navigation outside this surface.
  async function close() {
    if (closing || engineBusy) return;
    dismissOnScreenKeyboard();
    setClosing(true);
    setCloseError('');
    try {
      await props.onStopAudition();
      await props.onClose();
    } catch (reason) {
      setCloseError(reason instanceof Error ? reason.message : props.downloadOnly ? 'Could not close the catalog.' : 'Could not restore the chain.');
      setClosing(false);
    }
  }
  const closeButton = <button className="t3k-btn t3k-toolbar-close" type="button" data-osk-dismiss="true" aria-label="Close tone browser"
    disabled={closing || engineBusy} onClick={() => void close()}><X aria-hidden="true" /></button>;
  const accountHeader = <CatalogToolbar closeButton={closeButton} />;
  return <Dialog.Root open>
    <Dialog.Portal>
      <Dialog.Overlay className="t3k-dialog-overlay" data-osk-dismiss="true" onClick={() => void close()} />
      <Dialog.Content className="t3k-browser" data-no-swipe="true" data-osk-layout="overlay"
        onOpenAutoFocus={() => {
          if (document.activeElement instanceof HTMLElement) previousFocus.current = document.activeElement;
        }}
        onCloseAutoFocus={event => {
          if (!previousFocus.current?.isConnected) return;
          event.preventDefault();
          previousFocus.current.focus({ preventScroll: true });
        }}
        onInteractOutside={event => event.preventDefault()}
        onEscapeKeyDown={event => {
          event.preventDefault();
          if (document.activeElement instanceof HTMLInputElement) dismissOnScreenKeyboard();
          else void close();
        }}>
        <Dialog.Title className="sr-only">TONE3000 Catalog</Dialog.Title>
        <Dialog.Description className="sr-only">
          {props.kind === 'ir' ? (props.destination === 'pedal' ? 'Inline impulse responses' : 'Cabinet IRs') : props.downloadOnly ? 'NAM captures' : props.destination === 'pedal' ? 'NAM pedal slot' : 'NAM amp slot'}
        </Dialog.Description>
        {closeError && <p role="alert" className="t3k-error">{closeError}</p>}
        {closing ? <>{accountHeader}<p role="status">{props.downloadOnly ? 'Closing catalog…' : 'Returning to loop…'}</p></> :
          <Tone3000Account accountHeader={accountHeader}>
            {client => <Catalog client={client} closeButton={closeButton} setEngineBusy={setEngineBusy} {...props} />}
          </Tone3000Account>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
