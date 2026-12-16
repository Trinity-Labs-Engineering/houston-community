import { ChoiceStepper } from '../../../../ChoiceStepper';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AudioLines, Check, ChevronLeft, Guitar, Library, Pencil, RefreshCw, Search, Trash2, Usb, Waves } from 'lucide-react';
import { dismissOnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { connectHoustonApi, type AmpAssetFile } from '../../../../lib/houstonApi';
import {
  changeToneLibrary, readToneLibrary, transferToneLibrary,
  type ToneLibraryEntry, type ToneLibraryKind, type ToneLibraryUsb,
} from '../../../../lib/toneLibraryApi';
import { UsbTransferConfirmation } from '../UsbTransferConfirmation';
import { HomeOptionGrid, type HomeOption } from '../manager/HomeOptionGrid';
import { MANAGER_HOME_PRESENTATION } from '../manager/managerHomePresentation';
import { Tone3000Browser } from '../tone3000/Tone3000Browser';
import './toneLibrary.css';

const options: readonly HomeOption<ToneLibraryKind>[] = [
  { id: 'nam', title: 'NAM', icon: Guitar, primaryAccent: MANAGER_HOME_PRESENTATION.nam.primaryAccent },
  { id: 'ir', title: 'IR', icon: Waves, primaryAccent: '#8ca6ef' },
  { id: 'recordings', title: 'Recordings', icon: AudioLines, primaryAccent: '#b39de8' },
];

const transferInstructions = {
  nam: 'Copy .nam files to Imports/NAM on the ARTEMIS drive.',
  ir: 'Copy impulse responses to Imports/IR on the ARTEMIS drive.',
  recordings: 'Copy complete loop folders from Recordings to your computer, or add audio samples to Imports on the ARTEMIS drive.',
};

const keyFor = (entry: ToneLibraryEntry) => entry.category + ':' + entry.path;
const nameFor = (entry: ToneLibraryEntry) => entry.kind === 'recording' ? entry.name : entry.name.replace(/\.[^.]+$/, '');
const dateFor = (entry: ToneLibraryEntry) => entry.addedAt || entry.modifiedAt;
const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : 'The library could not be updated.';

type Action = 'rename' | 'delete' | 'collection' | 'transfer';

export function ToneLibrary() {
  const [kind, setKind] = useState<ToneLibraryKind | null>(null);

  return kind
    ? <ToneLibraryPage key={kind} option={options.find(option => option.id === kind)!} onBack={() => setKind(null)} />
    : <HomeOptionGrid label="Tone Library Categories" options={options} onOpen={setKind} columns={3} solidTiles className="tone-library-categories" />;
}

function ToneLibraryPage({ option, onBack }: { option: HomeOption<ToneLibraryKind>; onBack: () => void }) {
  const { id: kind, title, icon: Icon } = option;
  const [entries, setEntries] = useState<ToneLibraryEntry[]>([]);
  const [catalog, setCatalog] = useState<AmpAssetFile[]>([]);
  const [usb, setUsb] = useState<ToneLibraryUsb>();
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [action, setAction] = useState<Action | null>(null);
  const [browser, setBrowser] = useState(false);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [sort, setSort] = useState(kind === 'recordings' ? 'newest' : 'name');
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [name, setName] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
  const actionTrigger = useRef<HTMLElement | null>(null);
  const request = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError('');
    try {
      // Houston processes pending IRs into its playable catalog. List the
      // current filesystem after that pass so the Imports rows stay accurate.
      let metadata: AmpAssetFile[] = [];
      if (kind !== 'recordings') {
        try {
          const api = await connectHoustonApi();
          const result = await api?.getAmpAssetCatalog();
          metadata = [...(result?.namFiles ?? []), ...(result?.irFiles ?? [])];
        } catch { /* Basic file management remains available without metadata. */ }
      }
      if (controller.signal.aborted) return;
      const result = await readToneLibrary(kind, controller.signal);
      if (controller.signal.aborted) return;
      const available = new Set(result.entries.filter(entry => entry.manageable !== false).map(keyFor));
      setEntries(result.entries);
      setCatalog(metadata);
      setUsb(result.usb);
      setSelection(current => new Set([...current].filter(key => available.has(key))));
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(errorMessage(cause));
      setUsb(undefined);
      setEntries([]);
      setSelection(new Set());
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [kind]);

  useEffect(() => {
    void refresh();
    return () => request.current?.abort();
  }, [refresh]);

  const metadata = useMemo(() => new Map(catalog.filter(file => file.kind === kind && file.relativePath && file.source !== 'guitarix')
    .map(file => ['data:' + kind.toUpperCase() + '/' + file.relativePath, file])), [catalog, kind]);
  const groupFor = (entry: ToneLibraryEntry) => {
    if (entry.category === 'imports') return kind === 'recordings' ? 'Imported samples' : 'Awaiting import';
    if (kind === 'recordings') return entry.kind === 'recording' ? 'Houston loops' : 'Saved samples';
    return metadata.get(keyFor(entry))?.collectionName || entry.group || 'Uncategorised';
  };
  const groups = [...new Set(entries.map(groupFor))].sort((a, b) => a.localeCompare(b));
  const activeGroup = groups.includes(group) ? group : '';
  const shown = entries.filter(entry => {
    const asset = metadata.get(keyFor(entry));
    return (!activeGroup || groupFor(entry) === activeGroup)
      && [entry.name, groupFor(entry), asset?.name, asset?.tone3000?.creator, asset?.tone3000?.title]
        .some(text => text?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  }).sort((a, b) => {
    const byName = nameFor(a).localeCompare(nameFor(b), undefined, { numeric: true });
    return (sort === 'newest' ? dateFor(b).localeCompare(dateFor(a)) : sort === 'oldest'
      ? dateFor(a).localeCompare(dateFor(b)) : sort === 'reverse' ? -byName : byName) || byName;
  });
  const selectable = shown.filter(entry => entry.manageable !== false);
  const allSelected = selectable.length > 0 && selectable.every(entry => selection.has(keyFor(entry)));
  const selected = entries.filter(entry => selection.has(keyFor(entry)));
  const referenced = selected.filter(entry => entry.presetUsages?.length);
  const presetNames = [...new Set(referenced.flatMap(entry => entry.presetUsages!.map(usage => usage.name)))].sort();
  const selectedDownloads = selected.map(entry => metadata.get(keyFor(entry)))
    .filter((file): file is AmpAssetFile => file?.assetSource === 't3k' && Boolean(file.relativePath));
  const customCollections = [...new Set(catalog.filter(file => file.sourceCollectionName)
    .flatMap(file => file.collectionName ? [file.collectionName] : []))].sort((a, b) => a.localeCompare(b));
  const isAudio = kind === 'recordings';
  const local = usb?.mode === 'local' && usb.localMounted;
  const locked = loading || working || !local;
  const usbActive = usb?.mode === 'usb' || Boolean(usb?.installed && !usb.localMounted);

  function open(next: Action) {
    actionTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dismissOnScreenKeyboard();
    setActionError('');
    setNotice('');
    setConfirmed(false);
    setName(next === 'rename' && selected.length === 1 ? nameFor(selected[0]) : '');
    setAction(next);
  }

  async function run(task: () => Promise<unknown>, message: string, refreshOnFailure = false, keepOpen = false) {
    if (pending.current) return;
    pending.current = true;
    dismissOnScreenKeyboard();
    setWorking(true);
    setActionError('');
    try {
      await task();
      if (!keepOpen) setAction(null);
      setConfirmed(false);
      setSelection(new Set());
      setNotice(message);
      await refresh();
    } catch (cause) {
      if (refreshOnFailure) await refresh();
      setConfirmed(false);
      setActionError(errorMessage(cause));
    } finally {
      pending.current = false;
      setWorking(false);
    }
  }

  function rename() {
    const [entry] = selected;
    if (locked || !entry || !name.trim() || (referenced.length && !confirmed)) return;
    void run(() => changeToneLibrary(kind, 'rename', {
      category: entry.category, path: entry.path, name, confirmReferenced: confirmed,
    }), 'Renamed.', true);
  }

  function remove(includeReferenced: boolean) {
    if (locked) return;
    const targets = includeReferenced ? selected : selected.filter(entry => !entry.presetUsages?.length);
    if (!targets.length) return;
    void run(async () => {
      const categories = new Map<ToneLibraryEntry['category'], string[]>();
      for (const entry of targets) {
        const paths = categories.get(entry.category) ?? [];
        paths.push(entry.path);
        categories.set(entry.category, paths);
      }
      for (const [category, paths] of categories) {
        for (let i = 0; i < paths.length; i += 500) {
          await changeToneLibrary(kind, 'delete', { category, paths: paths.slice(i, i + 500), confirmReferenced: includeReferenced });
        }
      }
    }, targets.length === 1 ? 'File deleted.' : `${targets.length} files deleted.`, true);
  }

  function setCollection(destination: string | null) {
    if (kind === 'recordings' || locked || !selectedDownloads.length) return;
    void run(async () => {
      const api = await connectHoustonApi();
      const result = await api?.setToneCollection(kind, selectedDownloads.map(file => file.relativePath!), destination);
      if (!result?.ok) throw new Error(result?.error || 'Unable to update the collection.');
      setGroup('');
    }, destination ? 'Collection updated.' : 'Original collections restored.');
  }

  function transfer(enable: boolean) {
    void run(async () => {
      const result = await transferToneLibrary(enable);
      setUsb(result.usb);
      if (enable ? result.usb.mode !== 'usb' : result.usb.mode !== 'local' || !result.usb.localMounted) {
        throw new Error(result.usb.message);
      }
    }, enable ? '' : 'USB transfer complete.', true, enable);
  }

  return <section className="tone-library" aria-label={title + ' Library'}>
    <header className="tone-library-bar">
      <button type="button" className="tone-library-icon" aria-label="Back to Tone Library" onClick={onBack} disabled={working}><ChevronLeft /></button>
      <h2><Icon aria-hidden="true" />{title}</h2>
      <span className="tone-library-spacer" />
      {kind !== 'recordings' && <button type="button" disabled={locked} onClick={() => setBrowser(true)}>TONE3000</button>}
      <button type="button" disabled={working || loading || (!usbActive && !usb?.available)}
        title={!usbActive && !usb?.available ? usb?.message : undefined} onClick={() => open('transfer')}><Usb />{usbActive ? 'Finish USB' : 'USB Transfer'}</button>
    </header>

    <div className="tone-library-bar tone-library-filters">
      <label className="tone-library-search" data-osk-layout="overlay"><Search aria-hidden="true" />
        <input type="search" aria-label={`Search ${title}`} placeholder={`Search ${title}`} value={query} disabled={!local}
          onChange={event => { setQuery(event.target.value); setSelection(new Set()); }} />
      </label>
      {groups.length > 1 && <ChoiceStepper label={kind === 'recordings' ? 'Filter Sound Type' : 'Filter Collection'} value={activeGroup} disabled={locked}
        onChange={value => { setGroup(value); setSelection(new Set()); }}
        options={[{ value: '', label: kind === 'recordings' ? 'All Sounds' : 'All Collections' }, ...groups.map(item => ({ value: item, label: item }))]} />}
      <ChoiceStepper label="Sort Files" value={sort} disabled={locked} onChange={setSort}
        options={[{ value: 'name', label: 'A–Z' }, { value: 'reverse', label: 'Z–A' }, { value: 'newest', label: 'Newest' }, { value: 'oldest', label: 'Oldest' }]} />
      <button type="button" className="tone-library-icon" aria-label="Refresh library" disabled={working || loading} onClick={() => void refresh()}><RefreshCw /></button>
    </div>

    <div className="tone-library-list" aria-busy={loading} data-no-swipe="true">
      {error ? <p role="alert" className="tone-library-empty">{error}</p>
        : loading ? <p role="status" className="tone-library-empty">Loading library…</p>
        : !local ? <div className="tone-library-empty"><Usb /><strong>{usbActive ? 'ARTEMIS is connected by USB' : 'Storage unavailable'}</strong>
          <p>{usbActive ? transferInstructions[kind] : usb?.message}</p></div>
        : shown.length ? shown.map(entry => {
          const picked = selection.has(keyFor(entry));
          const asset = metadata.get(keyFor(entry));
          const uses = entry.presetUsages?.length ?? 0;
          const date = Date.parse(dateFor(entry));
          const label = <><strong>{asset?.name || nameFor(entry)}</strong>
            <small>{[groupFor(entry), asset?.tone3000?.creator && '@' + asset.tone3000.creator,
              Number.isFinite(date) && new Date(date).toLocaleDateString(),
              uses > 0 && `Used by ${uses} ${uses === 1 ? 'preset' : 'presets'}`].filter(Boolean).join(' · ')}</small></>;
          return entry.manageable === false
            ? <div key={keyFor(entry)} className="tone-library-row"><Icon aria-hidden="true" /><span>{label}</span></div>
            : <button type="button" key={keyFor(entry)} className="tone-library-row" aria-pressed={picked} disabled={working}
                onClick={() => {
                  setNotice('');
                  setSelection(current => {
                    const next = new Set(current);
                    if (next.has(keyFor(entry))) next.delete(keyFor(entry));
                    else next.add(keyFor(entry));
                    return next;
                  });
                }}>
              <span className="tone-library-check">{picked && <Check aria-hidden="true" />}</span><span>{label}</span>
            </button>;
        }) : <div className="tone-library-empty"><Library /><strong>{entries.length ? 'No Matching Files' : isAudio ? 'No Recordings or Samples Yet' : `No ${title} Files Yet`}</strong></div>}
    </div>

    {local && <footer className="tone-library-bar">
      <button type="button" disabled={locked || !selectable.length} onClick={() => {
        setNotice('');
        setSelection(allSelected ? new Set() : new Set(selectable.map(keyFor)));
      }}>{allSelected ? 'Clear' : 'Select All'}</button>
      <span className="tone-library-spacer" role="status">{selected.length ? `${selected.length} selected` : notice}</span>
      {!!selectedDownloads.length && selectedDownloads.length === selected.length &&
        <button type="button" disabled={locked} onClick={() => open('collection')}>Set Collection</button>}
      {selected.length === 1 && <button type="button" disabled={locked} onClick={() => open('rename')}><Pencil />Rename</button>}
      {!!selected.length && <button type="button" className="tone-library-danger" disabled={locked} onClick={() => open('delete')}><Trash2 />Delete</button>}
    </footer>}

    {action === 'transfer' && !usbActive && <UsbTransferConfirmation enable busy={working} disabled={!usb?.available} error={actionError}
      onConfirm={() => transfer(true)} onCancel={() => { setAction(null); actionTrigger.current?.focus(); }} />}
    <Dialog.Root open={action !== null && (action !== 'transfer' || usbActive)} onOpenChange={value => { if (!value && !working) { dismissOnScreenKeyboard(); setAction(null); } }}>
      {action && <Dialog.Portal>
        <Dialog.Overlay className="tone-library-overlay" />
        <Dialog.Content className="tone-library tone-library-dialog" data-osk-layout="overlay"
          onCloseAutoFocus={event => {
            if (!actionTrigger.current?.isConnected) return;
            event.preventDefault();
            actionTrigger.current.focus({ preventScroll: true });
          }}
          onEscapeKeyDown={event => { if (working) event.preventDefault(); }}
          onInteractOutside={event => event.preventDefault()}>
          <Dialog.Title>{action === 'rename' ? (isAudio ? 'Rename Sound' : 'Rename File') : action === 'delete'
            ? `Delete ${selected.length} ${selected.length === 1 ? 'File' : 'Files'}?`
            : action === 'transfer' ? 'USB Transfer' : 'Set Collection'}</Dialog.Title>
          <Dialog.Description className="tone-library-dialog-description">
            {action === 'rename' ? selected[0]?.name
              : action === 'delete' ? selected.some(entry => entry.kind === 'recording')
                ? 'This permanently deletes the selected sounds, including every track in selected loops.'
                : 'This permanently deletes the selected files.'
              : action === 'collection' ? `Choose a collection for ${selected.length} selected.`
              : transferInstructions[kind]}
          </Dialog.Description>
          {actionError && <p role="alert" className="tone-library-error">{actionError}</p>}
          {(action === 'rename' || action === 'collection') && <input
            aria-label={action === 'rename' ? (isAudio ? 'Sound name' : 'File name') : 'Collection name'}
            placeholder={action === 'collection' ? 'New collection name' : isAudio ? 'Sound name' : 'File name'}
            value={name} maxLength={action === 'collection' ? 64 : 255} disabled={working}
            onChange={event => setName(event.target.value)}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              if (action === 'rename') rename();
              else if (name.trim()) setCollection(name.trim());
            }} />}
          {(action === 'rename' || action === 'delete') && presetNames.length > 0 && <div className="tone-library-warning">
            <p>Presets using these files: {presetNames.join(', ')}</p>
            <button type="button" aria-pressed={confirmed} disabled={working} onClick={() => setConfirmed(!confirmed)}>
              <span aria-hidden="true">{confirmed ? '✓' : '○'}</span>
              I understand these presets may lose their {kind === 'nam' ? 'captures' : 'impulse responses'}.</button>
          </div>}
          {action === 'collection' && customCollections.length > 0 && <div className="tone-library-collections">
            {customCollections.map(item => <button type="button" key={item} disabled={locked} onClick={() => setCollection(item)}>{item}</button>)}
          </div>}
          {action === 'transfer' && usbActive && <button type="button" aria-pressed={confirmed} disabled={working} onClick={() => setConfirmed(!confirmed)}>
            <span aria-hidden="true">{confirmed ? '✓' : '○'}</span>
            I ejected ARTEMIS on my computer.
          </button>}
          <div className="tone-library-bar tone-library-dialog-actions" data-osk-dismiss="true">
            <Dialog.Close asChild><button type="button" disabled={working}>{action === 'transfer' ? 'Close' : 'Cancel'}</button></Dialog.Close>
            {action === 'rename' && <button type="button" className="tone-library-primary" disabled={locked || !name.trim() || !selected.length || (referenced.length > 0 && !confirmed)} onClick={rename}>Save</button>}
            {action === 'delete' && <>
              {referenced.length > 0 && referenced.length < selected.length && <button type="button" disabled={locked} onClick={() => remove(false)}>Delete Unused</button>}
              <button type="button" className="tone-library-danger" disabled={locked || !selected.length || (referenced.length > 0 && !confirmed)}
                onClick={() => remove(referenced.length > 0)}>Delete</button>
            </>}
            {action === 'collection' && <>
              {selectedDownloads.some(file => file.sourceCollectionName) && <button type="button" disabled={locked} onClick={() => setCollection(null)}>Restore Originals</button>}
              <button type="button" className="tone-library-primary" disabled={locked || !name.trim()} onClick={() => setCollection(name.trim())}>Save</button>
            </>}
            {action === 'transfer' && <button type="button" className="tone-library-primary"
              disabled={working || !confirmed} onClick={() => transfer(false)}>
              {working ? 'Working…' : 'Finish USB Transfer'}
            </button>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>}
    </Dialog.Root>
    {browser && kind !== 'recordings' && <Tone3000Browser kind={kind} destination="amp" downloadOnly canAudition={false}
      onAudition={async () => {}} onStopAudition={async () => {}}
      onApply={async () => { setNotice('Downloaded to the library.'); void refresh(); }}
      onClose={() => setBrowser(false)} />}
  </section>;
}
