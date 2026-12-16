import { useEffect, useRef, useState } from 'react';
import { ChoiceStepper } from '../../../../ChoiceStepper';
import { changeToneLibrary, readToneLibrary, type ToneLibraryEntry } from '../../../../lib/toneLibraryApi';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '../ui/alert-dialog';
import type { AmpAssetFile } from '../virtual-stack/types';

export interface CaptureRemoval {
  kind: 'nam' | 'ir';
  files: AmpAssetFile[];
  initialPath: string;
}

export function CaptureRemovalDialog({ selection, loadedPaths, onClose }: {
  selection: CaptureRemoval;
  loadedPaths: Set<string>;
  onClose: () => void;
}) {
  const { kind, files } = selection;
  const [path, setPath] = useState(selection.initialPath);
  const [entries, setEntries] = useState<ToneLibraryEntry[]>();
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const pending = useRef(false);
  useEffect(() => {
    const request = new AbortController();
    readToneLibrary(kind, request.signal).then(result => {
      if (request.signal.aborted) return;
      if (result.usb.mode !== 'local' || !result.usb.localMounted) throw new Error(result.usb.message);
      setEntries(result.entries);
    }).catch(cause => {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : 'Unable to check preset usage.');
    });
    return () => request.abort();
  }, [kind]);

  const file = files.find(item => item.path === path)!;
  const entry = entries?.find(item => item.category === 'data' && item.path === kind.toUpperCase() + '/' + file.relativePath);
  const uses = entry?.presetUsages ?? [];
  const loaded = loadedPaths.has(path);
  const canRemove = entry && entry.manageable !== false && !uses.length && !loaded && !error;
  async function remove() {
    if (!canRemove || pending.current) return;
    pending.current = true;
    setWorking(true);
    try {
      await changeToneLibrary(kind, 'delete', { category: entry.category, paths: [entry.path], confirmReferenced: false });
      window.dispatchEvent(new Event('houston:amp-assets-changed'));
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete the file.');
    } finally {
      pending.current = false;
      setWorking(false);
    }
  }

  return <AlertDialog open onOpenChange={open => { if (!open && !pending.current) onClose(); }}>
    <AlertDialogContent className="sm:max-w-3xl border-[#F15025] bg-[var(--app-surface)] text-[var(--app-text-primary)]">
      <AlertDialogTitle className="text-3xl">Delete {kind.toUpperCase()} File?</AlertDialogTitle>
      <AlertDialogDescription className="text-xl">Deleting this file removes it from the device.</AlertDialogDescription>
      {files.length > 1 && <ChoiceStepper label="Capture File" value={path} disabled={working} onChange={setPath}
        options={files.map(item => ({ value: item.path, label: item.name }))} />}
      <strong className="break-all text-2xl">{file.relativePath}</strong>
      <div aria-live="polite" className="text-xl">
        {error ? <p role="alert">{error}</p> : !entries ? 'Checking saved presets…'
          : !entry || entry.manageable === false ? 'This file is unavailable for deletion.'
          : uses.length ? <><p>Remove this file from these saved presets before deleting it.</p>
            <ul className="list-disc pl-7">{uses.map((use, index) => <li key={index}>{use.name}</li>)}</ul></>
          : loaded ? 'Remove this file from the current virtual loops before deleting it.'
          : 'No saved preset uses this file.'}
      </div>
      <div className="flex justify-end gap-3">
        <AlertDialogCancel disabled={working} className="min-h-14 rounded-xl bg-white px-6 text-xl text-[#121212] hover:bg-neutral-100 hover:text-[#121212] dark:bg-white dark:hover:bg-neutral-100">Cancel</AlertDialogCancel>
        <button type="button" disabled={!canRemove || working} onClick={() => void remove()}
          className="min-h-14 rounded-xl bg-[#F15025] px-6 text-xl font-bold text-black disabled:opacity-40">{working ? 'Deleting…' : 'Delete File'}</button>
      </div>
    </AlertDialogContent>
  </AlertDialog>;
}
