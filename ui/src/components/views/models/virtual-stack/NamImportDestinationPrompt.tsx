import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  connectHoustonApi,
  type NamImportPack,
} from '../../../../lib/houstonApi';

type NamImportDestination = 'amps' | 'pedals';

export function NamImportDestinationPrompt({
  pack,
  busy = false,
  error = '',
  onChoose,
  onLater,
}: {
  pack: NamImportPack;
  busy?: boolean;
  error?: string;
  onChoose: (destination: NamImportDestination) => void;
  onLater: () => void;
}) {
  const visibleFiles = pack.files.slice(0, 4);
  const remainingFiles = Math.max(0, pack.fileCount - visibleFiles.length);
  const metadataDescription = pack.classification === 'metadata'
    ? 'The capture metadata was recognised, but automatic placement could not complete.'
    : pack.classification === 'mixed'
      ? 'This pack contains conflicting pedal and amp metadata.'
      : pack.classification === 'partial'
        ? 'Only some files in this pack identify what was captured.'
        : 'These files do not include usable capture-type metadata.';

  return (
    <div className="fixed inset-0 z-[250] flex items-center justify-center bg-black/78 p-6 backdrop-blur-md">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Choose Destination for NAM Pack ${pack.name}`}
        className="w-full max-w-[48rem] border border-white/14 bg-zinc-950 p-6 text-white shadow-2xl"
      >
        <div className="text-[0.72rem] font-black tracking-[0.22em] text-sky-200/72">
          NAM Import
        </div>
        <h2 className="mt-2 truncate text-2xl font-black tracking-wide">{pack.name}</h2>
        <p className="mt-3 text-sm font-semibold leading-relaxed text-white/62">
          {metadataDescription} Choose where all {pack.fileCount} {pack.fileCount === 1 ? 'capture' : 'captures'} from this download belong.
        </p>

        <div className="mt-4 border border-white/10 bg-white/5 p-3">
          {visibleFiles.map((file) => (
            <div key={file.relativePath || file.name} className="truncate py-1 text-sm font-bold text-white/78">
              {file.name}
            </div>
          ))}
          {remainingFiles > 0 ? (
            <div className="pt-1 text-xs font-black tracking-wide text-white/42">
              + {remainingFiles} more
            </div>
          ) : null}
        </div>

        {error ? (
          <div className="mt-4 border border-red-300/25 bg-red-400/12 px-4 py-3 text-sm font-bold text-red-100">
            {error}
          </div>
        ) : null}

        <div className="mt-6 grid grid-cols-2 gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => onChoose('pedals')}
            className="min-h-20 border border-amber-200/30 bg-amber-300/14 px-5 text-left disabled:opacity-45"
          >
            <span className="block text-lg font-black tracking-wide">Pedal Captures</span>
            <span className="mt-1 block text-xs font-semibold text-white/55">Available to NAM pedals</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onChoose('amps')}
            className="min-h-20 border border-sky-200/30 bg-sky-300/14 px-5 text-left disabled:opacity-45"
          >
            <span className="block text-lg font-black tracking-wide">Amp Captures</span>
            <span className="mt-1 block text-xs font-semibold text-white/55">Available to both MNAM amp slots</span>
          </button>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={onLater}
          className="mt-3 h-12 w-full border border-white/10 bg-white/5 text-sm font-black tracking-[0.16em] text-white/55 disabled:opacity-45"
        >
          {busy ? 'Importing…' : 'Choose Later'}
        </button>
      </div>
    </div>
  );
}

export function NamImportDestinationMonitor() {
  const [packs, setPacks] = useState<NamImportPack[]>([]);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const refreshInFlightRef = useRef(false);

  const refresh = useCallback(async () => {
    if (refreshInFlightRef.current || busy) {
      return;
    }
    refreshInFlightRef.current = true;
    try {
      const api = await connectHoustonApi();
      const response = await api?.getNamImports();
      if (!response?.ok) {
        return;
      }
      setPacks(response.pendingNamImports ?? []);
      if ((response.importedAssets?.length ?? 0) > 0) {
        window.dispatchEvent(new Event('houston:amp-assets-changed'));
      }
    } finally {
      refreshInFlightRef.current = false;
    }
  }, [busy]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 4000);
    const refreshOnFocus = () => void refresh();
    window.addEventListener('focus', refreshOnFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshOnFocus);
    };
  }, [refresh]);

  const activePack = useMemo(
    () => packs.find((pack) => !dismissedIds.has(pack.id)) ?? null,
    [dismissedIds, packs],
  );

  const chooseDestination = useCallback(async (destination: NamImportDestination) => {
    if (!activePack || busy) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const api = await connectHoustonApi();
      const response = await api?.commitNamImport(activePack.id, destination);
      if (!response?.ok) {
        setError(response?.error || 'Houston could not import this NAM pack.');
        return;
      }
      setPacks(response.pendingNamImports ?? []);
      window.dispatchEvent(new Event('houston:amp-assets-changed'));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Houston could not import this NAM pack.');
    } finally {
      setBusy(false);
    }
  }, [activePack, busy]);

  if (!activePack) {
    return null;
  }

  return (
    <NamImportDestinationPrompt
      pack={activePack}
      busy={busy}
      error={error}
      onChoose={(destination) => void chooseDestination(destination)}
      onLater={() => {
        setError('');
        setDismissedIds((current) => new Set(current).add(activePack.id));
      }}
    />
  );
}
