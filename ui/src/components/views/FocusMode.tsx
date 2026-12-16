import { useRef, type CSSProperties, type ReactNode } from 'react';
import type { EditorNavigationBarItem } from './models/navigation/EditorNavigationBar';
import { FocusNavigationBar } from './models/navigation/FocusNavigationBar';
import { useFocusChainSwipe, type FocusChainNavigation } from './models/navigation/FocusChainNavigation';

import {
  FocusOutputMeter,
  type MeterChannel,
} from './models/audio/SignalMeter';

interface FocusModeProps {
  title?: string;
  summary?: string;
  summaryAboveTitle?: boolean;
  onBack?: () => void;
  soloAction?: EditorNavigationBarItem;
  mixerAction?: EditorNavigationBarItem;
  active?: boolean;
  channel: MeterChannel;
  children: ReactNode;
  metersEnabled?: boolean;
  enabled?: boolean;
  busy?: boolean;
  onToggleEnabled?: () => void;
  chainNavigation?: FocusChainNavigation;
  /** EQ and compressor reserve their body gestures for editing. */
  swipeBody?: boolean;
  dismissOnBackgroundTap?: boolean;
  footerHeight?: number;
}

const BACKGROUND_TAP_SLOP = 8;

/**
 * Dedicated surface for editing one virtual pedal. Keeping this page separate
 * means the virtual-loop canvas is not mounted behind the focused controls.
 */
export function FocusMode({
  title, summary, summaryAboveTitle = false, onBack, soloAction, mixerAction,
  active = true,
  channel,
  children,
  metersEnabled = true,
  enabled = true,
  busy = false,
  onToggleEnabled,
  chainNavigation,
  swipeBody = true,
  dismissOnBackgroundTap = false,
  footerHeight = 96,
}: FocusModeProps) {
  const gestures = useFocusChainSwipe(swipeBody ? chainNavigation : undefined);
  const backgroundPress = useRef<{ target: HTMLElement; pointerId: number; x: number; y: number } | null>(null);
  return (
    <section
      {...gestures}
      onPointerDownCapture={(event) => {
        const { target, pointerId, clientX, clientY } = event;
        backgroundPress.current = dismissOnBackgroundTap && event.isPrimary && event.button === 0
          && target instanceof HTMLElement && target.hasAttribute('data-focus-dismiss-area')
          ? { target, pointerId, x: clientX, y: clientY } : null;
        gestures.onPointerDownCapture(event);
      }}
      onPointerMoveCapture={(event) => {
        const press = backgroundPress.current;
        if (press?.pointerId === event.pointerId
          && Math.hypot(event.clientX - press.x, event.clientY - press.y) > BACKGROUND_TAP_SLOP) {
          backgroundPress.current = null;
        }
        gestures.onPointerMoveCapture(event);
      }}
      onPointerCancelCapture={() => {
        backgroundPress.current = null;
        gestures.onPointerCancelCapture();
      }}
      onClick={(event) => {
        const press = backgroundPress.current;
        backgroundPress.current = null;
        if (press?.target === event.target && event.detail > 0 && !event.defaultPrevented
          && Math.hypot(event.clientX - press.x, event.clientY - press.y) <= BACKGROUND_TAP_SLOP) onBack?.();
      }}
      className="relative h-full min-h-0 w-full overflow-hidden"
      data-focus-mode-page="true"
      style={{
        background: 'var(--app-surface)',
        color: 'var(--app-text-primary)',
        touchAction: swipeBody && chainNavigation ? 'pan-y' : undefined,
        '--focus-output-gutter': metersEnabled ? '56px' : '0px',
        '--focus-footer-height': `${footerHeight}px`,
      } as CSSProperties}
    >
      {title ? <FocusNavigationBar title={title} summary={summary} summaryAboveTitle={summaryAboveTitle}
        onBack={onBack} soloAction={soloAction} mixerAction={mixerAction} enabled={enabled} busy={busy}
        onToggleEnabled={onToggleEnabled} chainNavigation={chainNavigation} /> : null}
      <div className={title ? 'absolute inset-x-0 bottom-0 top-20' : 'h-full'}>{children}</div>
      {metersEnabled ? (
        <div
          data-focus-mode-meters
          data-loop-meters-active={active}
          className={`pointer-events-none absolute right-0 z-[300] w-[56px] px-2 py-2 transition-opacity ${active ? '' : 'opacity-45'}`}
          style={{ top: title ? '5rem' : 0, bottom: footerHeight }}
        >
          <FocusOutputMeter channel={channel} active={active} />
        </div>
      ) : null}
    </section>
  );
}
