import { translate } from '../../../../../../i18n';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { CaptureBadge } from './capture/CaptureBadge';
import { AudioWaveform, ArrowRight, AudioLines, House, LayoutGrid, ListMusic, Music2, Power, RotateCcw, Settings2, SlidersHorizontal, X } from 'lucide-react';
import { connectHoustonApi } from '../../../lib/houstonApi';
import { FOOTSWITCH_HOLD_KEYS, FOOTSWITCH_NUMBER_KEYS } from '../../../lib/footswitchConfig';
import { dismissOnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { MANAGER_HOME_PRESENTATION } from './manager/managerHomePresentation';
import { SETTINGS_HOME_PRESENTATION } from './manager/settingsHomePresentation';
import { NAVBAR_ACTION_COLORS, UTILITY_QUICK_ACTION_COLORS } from './navigation/quickActionPresentation';
import { HomeBrightnessControl } from './HomeBrightnessControl';
import './HomePopup.css';
import './PowerConfirmation.css';

export type HomeDestination = 'pedalboard' | 'song' | 'setlist' | 'preset' | 'tuner' | 'settings' | 'capture';
export const HOME_POPUP_DISMISS_EVENT = 'houston:home-dismiss';
type PowerAction = 'shutdown' | 'restart' | 'close';
type SetlistShortcut = { id: string; name: string };
const homeAccents = {
  ...MANAGER_HOME_PRESENTATION,
  tuner: { primaryAccent: UTILITY_QUICK_ACTION_COLORS.tuner },
  settings: SETTINGS_HOME_PRESENTATION.preferences,
  shutdown: { primaryAccent: NAVBAR_ACTION_COLORS[0] },
  restart: SETTINGS_HOME_PRESENTATION.preferences,
  close: MANAGER_HOME_PRESENTATION.preset,
};
function accentStyle(action: keyof typeof homeAccents): CSSProperties {
  return { '--home-accent': homeAccents[action].primaryAccent } as CSSProperties;
}
const destinations = [
  { id: 'pedalboard', title: 'My Pedalboard', detail: 'Your pedals & connections', icon: SlidersHorizontal },
  { id: 'capture', title: 'Capture', detail: 'Capture your pedal chain', icon: AudioWaveform },
  { id: 'song', title: 'Open a Song', detail: 'Find your next sound', icon: Music2 },
  { id: 'setlist', title: 'Open a Setlist', detail: 'Get ready for the next set', icon: ListMusic },
  { id: 'preset', title: 'Presets', detail: 'Explore your saved tones', icon: LayoutGrid },
  { id: 'tuner', title: 'Tuner', detail: 'Get in tune', icon: AudioLines },
  { id: 'settings', title: 'Settings', detail: 'Make Artemis yours', icon: Settings2 },
] as const;
const powerLabels: Record<PowerAction, string> = { shutdown: 'Shut Down', restart: 'Restart', close: 'Return to Launchpad' };
const footswitchKeys = new Set<string>([...FOOTSWITCH_NUMBER_KEYS, ...FOOTSWITCH_HOLD_KEYS]);

export function HomePopup({ onNavigate, onOpenSetlist, onOpenChange, unreadCaptures = 0, confirmNavigation = false }: {
  onNavigate: (destination: HomeDestination) => void;
  onOpenSetlist?: (setlistId: string) => void | Promise<void>;
  onOpenChange?: (open: boolean) => void;
  confirmNavigation?: boolean;
  unreadCaptures?: number;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<PowerAction | HomeDestination | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const [setlists, setSetlists] = useState<SetlistShortcut[]>([]);
  const [setlistShortcutIndex, setSetlistShortcutIndex] = useState(0);
  const previousFocus = useRef<HTMLElement | null>(null);
  const setlistSwipeStart = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const suppressSetlistClick = useRef(false);
  const power = pending === 'shutdown' || pending === 'restart' || pending === 'close' ? pending : null;
  const confirmDevicePower = power === 'shutdown' || power === 'restart';

  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);

  const changeOpen = (next: boolean) => {
    if (busyRef.current) return;
    setOpen(next);
    setPending(null);
    setError('');
  };

  useEffect(() => {
    const toggle = () => {
      if (busyRef.current) return;
      if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('[data-home-popup]')) {
        previousFocus.current = document.activeElement;
        document.activeElement.blur();
      }
      dismissOnScreenKeyboard();
      setOpen(value => !value);
      setPending(null);
      setError('');
    };
    window.addEventListener('houston:home-button', toggle);
    return () => window.removeEventListener('houston:home-button', toggle);
  }, []);

  useEffect(() => {
    if (!open) return;
    const dismiss = () => {
      if (busyRef.current) return;
      setOpen(false);
      setPending(null);
      setError('');
    };
    const blockBackgroundShortcuts = (event: KeyboardEvent) => {
      if (footswitchKeys.has(event.key.toLowerCase())) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.type === 'keydown' && !event.repeat && FOOTSWITCH_NUMBER_KEYS.some(key => key === event.key)) {
          dismiss();
        }
      }
    };
    window.addEventListener(HOME_POPUP_DISMISS_EVENT, dismiss);
    window.addEventListener('keydown', blockBackgroundShortcuts, true);
    window.addEventListener('keyup', blockBackgroundShortcuts, true);
    return () => {
      window.removeEventListener(HOME_POPUP_DISMISS_EVENT, dismiss);
      window.removeEventListener('keydown', blockBackgroundShortcuts, true);
      window.removeEventListener('keyup', blockBackgroundShortcuts, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setSetlistShortcutIndex(0);
      return;
    }

    let cancelled = false;
    setSetlistShortcutIndex(0);
    void (async () => {
      const api = await connectHoustonApi();
      const response = await api?.loadSetlistLibrary();
      if (cancelled || !response?.ok || !Array.isArray(response.setlists)) return;

      setSetlists(response.setlists.flatMap((entry): SetlistShortcut[] => {
        if (!entry || typeof entry !== 'object') return [];
        const raw = entry as { id?: unknown; name?: unknown };
        const id = typeof raw.id === 'string' ? raw.id.trim() : '';
        const name = typeof raw.name === 'string' ? raw.name.trim() : '';
        return id && name ? [{ id, name }] : [];
      }));
    })();

    return () => { cancelled = true; };
  }, [open]);

  const navigate = (destination: HomeDestination) => {
    changeOpen(false);
    onNavigate(destination);
  };

  const selectedSetlist = setlistShortcutIndex > 0 ? setlists[setlistShortcutIndex - 1] : null;

  const handleSetlistPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setlistSwipeStart.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  };

  const handleSetlistPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = setlistSwipeStart.current;
    setlistSwipeStart.current = null;
    if (!start || start.pointerId !== event.pointerId) return;

    const horizontalDistance = event.clientX - start.x;
    const verticalDistance = event.clientY - start.y;
    if (Math.abs(horizontalDistance) < 44 || Math.abs(horizontalDistance) <= Math.abs(verticalDistance)) return;

    suppressSetlistClick.current = true;
    setSetlistShortcutIndex((current) => horizontalDistance < 0
      ? Math.min(current + 1, setlists.length)
      : Math.max(current - 1, 0));
    window.setTimeout(() => { suppressSetlistClick.current = false; }, 0);
  };

  const handleSetlistClick = () => {
    if (suppressSetlistClick.current) {
      suppressSetlistClick.current = false;
      return;
    }
    if (selectedSetlist && onOpenSetlist) {
      changeOpen(false);
      void onOpenSetlist(selectedSetlist.id);
      return;
    }
    confirmNavigation ? setPending('setlist') : navigate('setlist');
  };

  const confirm = async () => {
    if (!pending || busyRef.current) return;
    if (!power) {
      navigate(pending as HomeDestination);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const api = await connectHoustonApi();
      if (!api) throw new Error('Houston is not connected. Please try again.');
      const result = await api.runSystemAction(power);
      if (!result.ok || !result.isRunning) throw new Error(result.error || result.message || 'Please try again.');
      // Keep the progress surface in place until the device or Houston exits.
    } catch (reason) {
      busyRef.current = false;
      setBusy(false);
      setError(reason instanceof Error ? reason.message : 'Unable to complete that action. Please try again.');
    }
  };

  return <Dialog.Root open={open} onOpenChange={changeOpen}>
    <Dialog.Portal>
      <Dialog.Overlay className={confirmDevicePower ? "home-popup-overlay power-confirmation-overlay" : "home-popup-overlay"} />
      <Dialog.Content className={confirmDevicePower ? "home-popup power-confirmation" : "home-popup"} data-home-popup data-home-view={pending ? 'confirmation' : 'shortcuts'} style={accentStyle(pending ?? 'preset')}
        onCloseAutoFocus={event => { event.preventDefault(); previousFocus.current?.focus(); }}
        onEscapeKeyDown={event => { if (busyRef.current) event.preventDefault(); }}
        onInteractOutside={event => { if (busyRef.current || pending) event.preventDefault(); }}>
        {confirmDevicePower ? <>
          <div className="power-confirmation-heading">
            {power === 'shutdown' ? <Power aria-hidden="true" /> : <RotateCcw aria-hidden="true" />}
            <div>
              <Dialog.Title>{busy ? (power === 'shutdown' ? 'Shutting Down…' : 'Restarting…') : (power === 'shutdown' ? 'Shut Down Artemis?' : 'Restart Artemis?')}</Dialog.Title>
              <Dialog.Description>{busy ? 'One moment. Artemis is taking care of it.' : power === 'shutdown' ? 'Artemis will safely shut down. Any unsaved work will be lost.' : 'Artemis will restart. Any unsaved work will be lost.'}</Dialog.Description>
            </div>
          </div>
          {error && <p className="home-popup-error" role="alert">{error}</p>}
          {busy ? <p role="status" className="home-popup-progress">{power === 'shutdown' ? 'Shutting down Artemis safely…' : 'Restarting Artemis…'}</p> : <div className="power-confirmation-actions">
            <button type="button" className="power-confirmation-cancel" onClick={() => { setPending(null); setError(''); }}>Cancel</button>
            <button type="button" className={power === 'shutdown' ? 'power-confirmation-danger' : 'power-confirmation-primary'} onClick={() => void confirm()}>{power === 'shutdown' ? 'Shut Down' : 'Restart'}</button>
          </div>}
        </> : <>
        <header className="home-popup-header">
          <span className="home-popup-mark"><House aria-hidden="true" /></span>
          <div>
            <Dialog.Title>{pending ? busy ? (power === 'shutdown' ? 'Shutting Down…' : power === 'restart' ? 'Restarting…' : 'Opening Launchpad…') : power ? `${translate(powerLabels[power])}?` : 'Leave This Screen?' : 'Home'}</Dialog.Title>
            <Dialog.Description>{pending ? busy ? 'One moment. Artemis is taking care of it.' : power === 'close' ? 'Houston will close. Save any changes before you leave.' : power ? 'Any unsaved work will be lost. Ready to continue?' : 'Save any changes before leaving, or continue without saving.' : 'Where would you like to go?'}</Dialog.Description>
          </div>
          {!pending && <HomeBrightnessControl />}
          <Dialog.Close className="home-popup-close" aria-label="Close Home" disabled={busy}><X aria-hidden="true" /></Dialog.Close>
        </header>
        {pending ? <div className="home-popup-confirm">
          <div className="home-popup-confirm-symbol" aria-hidden="true">{power === 'shutdown' ? <Power /> : power === 'restart' ? <RotateCcw /> : <ArrowRight />}</div>
          {error && <p className="home-popup-error" role="alert">{error}</p>}
          {busy ? <p role="status" className="home-popup-progress">{power === 'shutdown' ? 'Shutting down Artemis safely…' : power === 'restart' ? 'Restarting Artemis…' : 'Returning to Launchpad…'}</p> : <div className="home-popup-confirm-actions">
            <button type="button" onClick={() => { setPending(null); setError(''); }}>Go Back</button>
            <button type="button" className="home-popup-primary" onClick={() => void confirm()}>{power ? translate(powerLabels[power]) : 'Continue Without Saving'}</button>
          </div>}
        </div> : <>
          <nav className="home-popup-grid" aria-label="Home shortcuts">
            {destinations.map(({ id, title, detail, icon: Icon }) => <button key={id} type="button" className={`home-popup-tile${id === 'setlist' ? ' home-popup-setlist-shortcut' : ''}`} data-destination={id} style={accentStyle(id)}
              aria-label={id === 'setlist' && selectedSetlist ? `Open setlist ${selectedSetlist.name}` : id === 'capture' && unreadCaptures ? `Capture, ${unreadCaptures} ready` : title}
              onPointerDown={id === 'setlist' ? handleSetlistPointerDown : undefined}
              onPointerUp={id === 'setlist' ? handleSetlistPointerUp : undefined}
              onPointerCancel={id === 'setlist' ? () => { setlistSwipeStart.current = null; } : undefined}
              onClick={id === 'setlist' ? handleSetlistClick : () => confirmNavigation ? setPending(id) : navigate(id)}>
              {id === 'capture' && <CaptureBadge count={unreadCaptures} />}
              <span className="home-popup-tile-icon"><Icon aria-hidden="true" /></span>
              <span className="home-popup-tile-copy"><strong>{id === 'setlist' && selectedSetlist ? selectedSetlist.name : title}</strong><small>{id === 'setlist' && selectedSetlist ? 'Tap to load this setlist' : detail}</small></span>
              <ArrowRight className="home-popup-arrow" aria-hidden="true" />
            </button>)}
          </nav>
          <footer className="home-popup-footer">
            <button type="button" style={accentStyle('close')} onClick={() => setPending('close')}><span className="home-popup-footer-icon"><LayoutGrid aria-hidden="true" /></span><span>Launchpad</span></button>
            <button type="button" style={accentStyle('restart')} onClick={() => setPending('restart')}><span className="home-popup-footer-icon"><RotateCcw aria-hidden="true" /></span><span>Restart</span></button>
            <button type="button" style={accentStyle('shutdown')} onClick={() => setPending('shutdown')}><span className="home-popup-footer-icon"><Power aria-hidden="true" /></span><span>Shut Down</span></button>
          </footer>
          <p className="home-popup-hint">Tap any footswitch to return · Hold power for 3 seconds to shut down</p>
        </>}
        </>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
