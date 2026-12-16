import { useFocusValueReadout } from './useFocusValueReadout';
import { useRef } from 'react';
import { useFitNavbarText } from './useFitNavbarText';
import { NAVBAR_ACTION_COLORS, navbarActionStyle } from './quickActionPresentation';
import { ArrowLeft, Power } from 'lucide-react';
import { EditorNavigationAction, type EditorNavigationBarItem } from './EditorNavigationBar';
import { FocusChainTitle, type FocusChainNavigation } from './FocusChainNavigation';

export interface FocusNavigationBarProps {
  title: string;
  summary?: string;
  summaryAboveTitle?: boolean;
  onBack?: () => void;
  backLabel?: string;
  soloAction?: EditorNavigationBarItem;
  mixerAction?: EditorNavigationBarItem;
  enabled?: boolean;
  busy?: boolean;
  onToggleEnabled?: () => void;
  toggleLabel?: string;
  chainNavigation?: FocusChainNavigation;
}

/** Shared navigation geometry for artwork and graph-based focus pages. */
export function FocusNavigationBar({
  title, onBack, backLabel = 'Back',
  soloAction, mixerAction, enabled = true, busy = false, onToggleEnabled,
  toggleLabel, chainNavigation,
}: FocusNavigationBarProps) {
  const titleRef = useRef<HTMLDivElement>(null);
  useFitNavbarText(titleRef);
  const headerRef = useRef<HTMLElement>(null);
  const readout = useFocusValueReadout(headerRef, title);
  const bypassLabel = toggleLabel ?? (enabled ? 'Bypass' : 'Enable');
  return (
    <header ref={headerRef} data-houston-navbar className="relative z-30 grid h-20 min-w-0 shrink-0 border-b px-3" data-focus-navigation-bar
      style={{ gridTemplateColumns: `5rem ${soloAction ? '100px ' : ''}minmax(0,1fr) ${mixerAction ? '100px ' : ''}5rem`, backgroundColor: 'var(--app-surface)', borderColor: 'var(--app-topbar-border)', color: 'var(--app-topbar-text)' }}>
      <button type="button" data-page-back={Boolean(onBack) || undefined} onClick={onBack} aria-label={backLabel} title={backLabel}
        className="flex h-full items-center justify-center border-r transition-colors hover:bg-white/5"
        style={{ borderColor: 'var(--app-topbar-border)', color: '#FFFFFF' }}><ArrowLeft className="h-8 w-8" /></button>
      {soloAction ? <div className="flex h-full items-center justify-center border-r" style={{ borderColor: 'var(--app-topbar-border)' }}><EditorNavigationAction item={soloAction} /></div> : null}
      <div className="h-full min-w-0">
        <FocusChainTitle navigation={chainNavigation}>
          <div ref={titleRef} className={readout ? "hidden" : "flex h-full w-full min-w-0 items-center justify-center"}>
            <h1 className="max-w-full truncate text-2xl font-bold" title={title}>{title}</h1>
          </div>
          {readout && <output className="max-w-full truncate text-4xl font-bold tabular-nums" data-focus-value-readout>{readout}</output>}
        </FocusChainTitle>
      </div>

      {onToggleEnabled ? <div className="flex h-full items-center justify-center border-l" style={{ borderColor: 'var(--app-topbar-border)' }}>
        <button type="button" onClick={onToggleEnabled} disabled={busy}
          aria-label={bypassLabel} title={bypassLabel} aria-pressed={enabled}
          className="relative navbar-action flex h-14 w-14 shrink-0 items-center justify-center rounded-full transition-[filter,transform,box-shadow] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:cursor-not-allowed disabled:opacity-40"
          style={navbarActionStyle(NAVBAR_ACTION_COLORS[mixerAction ? 2 : 3], enabled)}>
          <Power className="h-8 w-8" />
        </button>
      </div> : <div />}
      {mixerAction ? <div className="flex h-full items-center justify-center border-l" style={{ borderColor: 'var(--app-topbar-border)' }}><EditorNavigationAction item={{ ...mixerAction, quickActionColor: NAVBAR_ACTION_COLORS[3] }} /></div> : null}
    </header>
  );
}
