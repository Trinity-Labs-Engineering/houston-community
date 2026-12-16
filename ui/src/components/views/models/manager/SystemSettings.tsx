import { ChoiceStepper } from '../../../../ChoiceStepper';
import * as Dialog from '@radix-ui/react-dialog';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { Archive, ChevronRight, HardDrive, Info, RotateCcw, X } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import { deviceService } from '../HomeDeviceControls';

interface Volume {
  used: number;
  total: number;
}

type Operation = 'archive' | 'restore' | 'houston-reset' | 'factory-reset';
const titles: Record<Operation, string> = {
  archive: 'Create Archive',
  restore: 'Restore Archive',
  'houston-reset': 'Reset Houston Data',
  'factory-reset': 'Full Factory Reset',
};

interface SystemSnapshot {
  artemisVersion: string;
  launchpadVersion: string;
  storage: { dataPartition: Volume | null; userVolume: Volume | null };
  archives: { name: string }[] | null;
}

const settingsUrl = deviceService + '/api/system/houston-settings';
function formatBytes(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log2(Math.max(1, bytes)) / 10));
  return (bytes / 1024 ** index).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' ' + units[index];
}

async function readResponse<T>(response: Response): Promise<T> {
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.message || 'System settings are unavailable.');
  return result;
}

function StorageUsage({ label, volume }: { label: string; volume: Volume | null }) {
  if (!volume || volume.total <= 0) return <span>{label} usage unavailable</span>;
  const percent = Math.min(100, Math.max(0, volume.used / volume.total * 100));
  return (
    <span className="settings-storage-volume">
      <span className="settings-storage-ring" role="progressbar" aria-label={label + ' used'}
        aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}
        aria-valuetext={formatBytes(volume.used) + ' used of ' + formatBytes(volume.total)}
        style={{ '--used': percent + '%' } as CSSProperties}>
        <span>{percent > 0 && percent < 1 ? '<1' : Math.round(percent)}%</span>
      </span>
      <span className="settings-storage-copy"><strong>{label}</strong>
        <span>{formatBytes(volume.used)} used</span><small>of {formatBytes(volume.total)}</small>
      </span>
    </span>
  );
}

export function SystemSettings() {
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [loadError, setLoadError] = useState('');
  const [operation, setOperation] = useState<Operation | null>(null);
  const [selectedArchive, setSelectedArchive] = useState('');
  const [flatten, setFlatten] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    void fetch(settingsUrl, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
    }).then(readResponse<SystemSnapshot>).then(next => {
      if (controller.signal.aborted) return;
      setSnapshot(next);
      setSelectedArchive(current => next.archives?.some(a => a.name === current) ? current : next.archives?.[0]?.name || '');
    }).catch(() => {
      if (!controller.signal.aborted) setLoadError('System information is unavailable.');
    });
    return () => controller.abort();
  }, [refresh]);

  function review(action: Operation) {
    setActionError('');
    setFlatten(false);
    setOperation(action);
  }

  async function confirm() {
    if (!operation || busy) return;
    setBusy(true);
    setActionError('');
    try {
      const response = await fetch(settingsUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: operation, confirmed: true,
          ...(operation === 'restore' && { archive: selectedArchive, flatten }) }),
      });
      const result = await readResponse<{ message: string }>(response);
      setMessage(result.message);
      setOperation(null);
      setRefresh(value => value + 1);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Storage operation failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-surface settings-system" data-no-swipe="true">
      <Dialog.Root>
        <Dialog.Trigger asChild>
          <button type="button" className="settings-system-card settings-storage-card" aria-label="View storage breakdown">
            <span className="settings-storage-heading"><HardDrive aria-hidden="true" /> Storage <ChevronRight aria-hidden="true" /></span>
            {snapshot?.storage ? <span className="settings-storage-volumes">
              <StorageUsage label="User Files" volume={snapshot.storage.userVolume} />
              <StorageUsage label="Device Data" volume={snapshot.storage.dataPartition} />
            </span> : <span role="status">{loadError || 'Reading storage…'}</span>}
          </button>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[380] bg-black/76" />
          <Dialog.Content className="settings-system-card settings-system-dialog settings-storage-dialog" aria-describedby={undefined}>
            <header><Dialog.Title asChild><h2>Storage Breakdown</h2></Dialog.Title>
              <Dialog.Close aria-label="Close storage breakdown"><X aria-hidden="true" /></Dialog.Close>
            </header>
            <iframe title="Storage Usage by Category" src={deviceService + '/?device=storage'} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <section className="settings-system-card">
        <h2><Info aria-hidden="true" />About</h2>
        <dl className="settings-system-about">
          <div><dt>Artemis OS</dt><dd>{snapshot?.artemisVersion || '—'}</dd></div>
          <div><dt>Launchpad</dt><dd>{snapshot?.launchpadVersion || '—'}</dd></div>
        </dl>
      </section>

      <section className="settings-system-card">
        <h2><Archive aria-hidden="true" />Archives</h2>
        <button type="button" disabled={!snapshot?.archives} onClick={() => review('archive')}>Create Archive</button>
        {snapshot?.archives?.length ? <>
          <ChoiceStepper label="Saved Archive" value={selectedArchive} onChange={setSelectedArchive}
            options={snapshot.archives.map(({ name }) => ({ value: name, label: name }))} />
          <button type="button" disabled={!selectedArchive} onClick={() => review('restore')}>Restore Archive</button>
        </> : <p>{snapshot?.archives ? 'No archives on the transfer drive.' : 'Archive storage unavailable.'}</p>}
        {message && <p role="status">{message}</p>}
        {loadError && <button type="button" onClick={() => setRefresh(value => value + 1)}>Retry Connection</button>}
      </section>

      <section className="settings-system-card">
        <h2><RotateCcw aria-hidden="true" />Factory Reset</h2>
        <button type="button" disabled={!snapshot?.archives} onClick={() => review('houston-reset')}>Reset Houston Data</button>
        <button type="button" disabled={!snapshot?.archives} onClick={() => review('factory-reset')}>Full Factory Reset</button>
      </section>

      <AlertDialog.Root open={operation !== null} onOpenChange={open => { if (!open && !busy) setOperation(null); }}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-[380] bg-black/76" />
          <AlertDialog.Content className="settings-system-card settings-system-dialog">
            <AlertDialog.Title asChild><h2>{operation && titles[operation]}?</h2></AlertDialog.Title>
            <AlertDialog.Description asChild>
              <p>{operation === 'archive' ? 'Save any open edits. Houston will close and Launchpad will save a dated archive to the transfer drive.'
                : operation === 'restore' ? `Houston will close and its current data will be replaced with ${selectedArchive}.`
                : operation === 'factory-reset' ? 'Close Houston and permanently erase Houston data, recordings, backups, TONE3000 sign-in, Wi-Fi, SSH settings and browser data.'
                : 'Close Houston and permanently erase its saved data, including presets and pedalboards.'}</p>
            </AlertDialog.Description>
            {operation === 'restore' && <button type="button" aria-pressed={flatten} disabled={busy}
              onClick={() => setFlatten(!flatten)}>Flatten Incompatible Routing in Older Archives · {flatten ? 'On' : 'Off'}</button>}
            {actionError && <p role="alert">{actionError}</p>}
            <div className="settings-system-buttons">
              <AlertDialog.Cancel disabled={busy}>Cancel</AlertDialog.Cancel>
              <button type="button" disabled={busy} onClick={() => void confirm()}>
                {busy ? 'Working…' : operation && titles[operation]}
              </button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  );
}
