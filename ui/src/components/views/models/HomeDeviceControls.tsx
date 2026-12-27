import { useEffect, useState } from 'react';
import { UsbTransferConfirmation } from './UsbTransferConfirmation';
import { CircleAlert, CirclePlus, LoaderCircle, Wrench, Download, Usb, Wifi, WifiHigh, WifiLow, WifiZero, WifiOff } from 'lucide-react';

import { transferToneLibrary } from '../../../lib/toneLibraryApi';
import { NAVBAR_ACTION_COLORS, navbarActionStyle } from './navigation/quickActionPresentation';
import { deviceService, useUpdateIndicator } from '../../../lib/deviceUpdates';

export { deviceService };
export const deviceTitles = { updates: 'Updates', wifi: 'Wi-Fi', usb: 'USB transfer' };
export type DevicePage = Exclude<keyof typeof deviceTitles, 'wifi'>;

const updateMethods = [
  ['wifi', 'Wi-Fi Updates', Wifi],
  ['usb', 'USB Updates', Usb],
  ['recovery', 'Recovery', Wrench],
] as const;

export function UpdateNavigation({ frame }: { frame: React.RefObject<HTMLIFrameElement | null> }) {
  const [mode, setMode] = useState('wifi');
  const [locked, setLocked] = useState(true);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== deviceService || event.source !== frame.current?.contentWindow
        || event.data?.type !== 'artemis-update-state') return;
      setMode(event.data.tab);
      setLocked(event.data.locked);
    };
    window.addEventListener('message', receive);
    frame.current?.contentWindow?.postMessage({ type: 'artemis-update-query' }, deviceService);
    return () => window.removeEventListener('message', receive);
  }, [frame]);

  return <div role="group" aria-label="Update Methods" className="flex h-full shrink-0 items-center">
    {updateMethods.map(([tab, label, Icon]) => <button key={tab} type="button"
      className="navbar-action flex items-center justify-center focus-visible:outline-2 focus-visible:-outline-offset-4 disabled:opacity-50"
      style={{ background: mode === tab ? '#F15025' : 'transparent', color: mode === tab ? '#121212' : '#ececec' }}
      aria-pressed={mode === tab} title={label} aria-label={label} disabled={locked}
      onClick={() => frame.current?.contentWindow?.postMessage({ type: 'artemis-update-select', tab }, deviceService)}>
      <Icon size={42} aria-hidden="true" />
    </button>)}
  </div>;
}

interface WifiStatus { ok: boolean; connected?: boolean; signal?: number; message: string }
const wifiStatusCache: { current: WifiStatus | null } = { current: null };

function useDeviceStatus<T>(path: string, cache?: { current: T | null }) {
  const [status, setStatus] = useState<T | null>(() => cache?.current ?? null);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const response = await fetch(deviceService + path, {
          cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
        });
        const result = response.ok ? await response.json() : null;
        if (!controller.signal.aborted) {
          if (cache) cache.current = result;
          setStatus(result);
        }
      } catch {
        if (!controller.signal.aborted) {
          if (cache) cache.current = null;
          setStatus(null);
        }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(refresh, 3000);
    }
    void refresh();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [cache, path]);
  return [status, setStatus] as const;
}

export function HomeWifiButton({ onOpen, open }: { onOpen: () => void; open: boolean }) {
  const [wifi] = useDeviceStatus<WifiStatus>('/api/wifi/status?signal=1', wifiStatusCache);
  const connected = Boolean(wifi?.ok && wifi.connected);
  const signal = wifi?.signal;
  const wifiLabel = connected
    ? 'Wi-Fi connected' + (typeof signal === 'number' ? ', signal ' + signal + '%' : '')
    : wifi?.ok ? 'Wi-Fi disconnected' : 'Wi-Fi status unavailable';
  const WifiIcon = !connected ? WifiOff : typeof signal !== 'number' ? Wifi
    : signal < 25 ? WifiZero : signal < 50 ? WifiLow : signal < 75 ? WifiHigh : Wifi;

  return (
    <button type="button" className="navbar-action flex shrink-0 items-center justify-center hover:brightness-110 active:scale-95"
      style={navbarActionStyle(NAVBAR_ACTION_COLORS[connected ? 2 : 0], open)}
      title={wifiLabel} aria-label={wifiLabel + (open ? '. Close Wi-Fi settings' : '. Open Wi-Fi settings')}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? 'houston-wifi-dialog' : undefined}
      data-navbar-dropdown-trigger onClick={onOpen}>
      <WifiIcon className="h-8 w-8" aria-hidden="true" />
    </button>
  );
}


export function UpdatesButton({ onClick }: { onClick: () => void }) {
  const state = useUpdateIndicator();
  const Badge = state === 'checking' ? LoaderCircle : state === 'ahead' ? CirclePlus : state === 'available' ? CircleAlert : null;
  return <button type="button" className="navbar-action update-shortcut flex shrink-0 items-center justify-center"
    data-update={state} aria-label="Updates" aria-description={updateDescriptions[state]} title={updateDescriptions[state]} onClick={onClick}>
    <Download className="h-8 w-8" aria-hidden="true" />
    {Badge && <Badge className="update-badge" aria-hidden="true" />}
  </button>;
}

const updateDescriptions = {
  checking: 'Checking for updates', ahead: 'Installed version is newer', available: 'Update available',
  current: 'Artemis is up to date', unknown: 'Wi-Fi update status unavailable',
};

interface UsbStatus { installed: boolean; mode: string; localMounted: boolean; available: boolean; message: string; hostConnected?: boolean }

export function SettingsDeviceControls({ onSelect, onOpenWifi, wifiOpen }: {
  onSelect: (page: DevicePage) => void;
  onOpenWifi?: () => void;
  wifiOpen: boolean;
}) {
  const [response, setResponse] = useDeviceStatus<{ usb: UsbStatus }>('/api/usb-transfer');
  const usb = response?.usb;
  const [confirm, setConfirm] = useState<'enable' | 'disable' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function changeUsb(enable: boolean) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await transferToneLibrary(enable);
      setResponse(result);
      setConfirm(null);
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to change USB transfer.'); }
    finally { setBusy(false); }
  }
  const active = usb?.mode === 'usb' || Boolean(usb?.installed && !usb.localMounted);
  const buttonClass = 'navbar-action flex shrink-0 items-center justify-center hover:brightness-110 active:scale-95 disabled:opacity-35';

  return (
    <div role="group" aria-label="Device controls" className="flex h-full shrink-0 items-center">
      <UpdatesButton onClick={() => onSelect('updates')} />
      {onOpenWifi && <HomeWifiButton onOpen={onOpenWifi} open={wifiOpen} />}
      <button type="button" className={buttonClass} style={navbarActionStyle(NAVBAR_ACTION_COLORS[3], active)}
        title={usb?.message || 'USB Transfer'} aria-label={active ? 'Finish USB Transfer' : 'Enable USB Transfer'}
        aria-pressed={active} disabled={busy || !usb?.installed || (!active && !usb.available)} onClick={() => setConfirm(active ? 'disable' : 'enable')}>
        <Usb className="h-8 w-8" aria-hidden="true" />
      </button>
      {confirm && <UsbTransferConfirmation enable={confirm === 'enable'} hostConnected={usb?.hostConnected}
        busy={busy} disabled={!usb?.installed || (confirm === 'enable' ? active || !usb.available : !active)}
        error={error} onCancel={() => { setConfirm(null); setError(''); }}
        onConfirm={() => void changeUsb(confirm === 'enable')} />}
    </div>
  );
}
