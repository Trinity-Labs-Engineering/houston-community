import { translate } from '../../../../../../../i18n';
import { useFitNavbarText } from './useFitNavbarText';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent, type ReactNode } from 'react';
import {
  resolveAppProgressValue,
  subscribeAppProgress,
  type AppProgressSnapshot,
  type AppProgressTone,
} from '../../../../lib/appProgress';

export interface NavbarStatusOverride {
  label: string;
  detail?: string;
  progress?: number | null;
  tone?: AppProgressTone;
  startedAt?: number;
}

const IDLE_PROGRESS: AppProgressSnapshot = {
  visible: false,
  token: 0,
  label: '',
  detail: '',
  progress: null,
  tone: 'working',
  mode: 'generic',
  startedAt: 0,
  minVisibleMs: 0,
};

function statusToneStyle(tone: AppProgressSnapshot['tone']) {
  if (tone === 'loading') {
    return {
      background: 'rgba(113, 63, 18, 0.72)',
      fill: 'linear-gradient(90deg, rgba(250, 204, 21, 0.98) 0%, rgba(234, 179, 8, 0.78) 100%)',
      glow: '0 0 38px rgba(250, 204, 21, 0.25)',
      color: '#fffbeb',
      muted: 'rgba(255, 251, 235, 0.76)',
    };
  }

  if (tone === 'success') {
    return {
      background: 'rgba(22, 101, 52, 0.68)',
      fill: 'linear-gradient(90deg, rgba(34, 197, 94, 0.96) 0%, rgba(16, 185, 129, 0.74) 100%)',
      glow: '0 0 38px rgba(34, 197, 94, 0.25)',
      color: '#f0fdf4',
      muted: 'rgba(240, 253, 244, 0.72)',
    };
  }

  if (tone === 'danger') {
    return {
      background: 'rgba(127, 29, 29, 0.68)',
      fill: 'linear-gradient(90deg, rgba(239, 68, 68, 0.96) 0%, rgba(248, 113, 113, 0.72) 100%)',
      glow: '0 0 38px rgba(239, 68, 68, 0.24)',
      color: '#fff1f2',
      muted: 'rgba(255, 241, 242, 0.72)',
    };
  }

  return {
    background: 'rgba(var(--app-highlight-rgb), 0.18)',
    fill: 'linear-gradient(90deg, var(--app-highlight) 0%, rgba(var(--app-highlight-rgb), 0.58) 100%)',
    glow: '0 0 34px rgba(var(--app-highlight-rgb), 0.24)',
    color: 'var(--app-topbar-text)',
    muted: 'rgba(255, 255, 255, 0.62)',
  };
}

function isTextEditingElement(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  if (target.isContentEditable) {
    return true;
  }

  if (target instanceof HTMLTextAreaElement) {
    return true;
  }

  if (target instanceof HTMLInputElement) {
    const type = (target.type || 'text').toLowerCase();
    return !['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'].includes(type);
  }

  return false;
}

export function NavbarStatusSurface({
  children,
  className = 'min-w-0 h-full flex-1 border-r flex items-center justify-center px-4',
  style,
  statusOverride,
  centerInNav = false,
  minimumTitleWidth = 120,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  statusOverride?: NavbarStatusOverride | null;
  centerInNav?: boolean;
  minimumTitleWidth?: number;
}) {
  const [snapshot, setSnapshot] = useState<AppProgressSnapshot>(IDLE_PROGRESS);
  const [now, setNow] = useState(() => Date.now());
  const [isEditingWithinSurface, setIsEditingWithinSurface] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [centerInset, setCenterInset] = useState(0);
  const measureTitleInset = useCallback(() => {
    const surface = rootRef.current;
    const nav = surface?.parentElement;
    if (!centerInNav || !surface || !nav) return;

    const titleBox = surface.getBoundingClientRect();
    const navBox = nav.getBoundingClientRect();
    const leftSpace = titleBox.left - navBox.left;
    const rightSpace = navBox.right - titleBox.right;
    const difference = leftSpace - rightSpace;

    // Keep room for the title when the navigation controls take most of the bar.
    const availableInset = Math.max(0, titleBox.width - minimumTitleWidth);
    setCenterInset(Math.max(-availableInset, Math.min(availableInset, difference)));
  }, [centerInNav, minimumTitleWidth]);

  useLayoutEffect(() => {
    measureTitleInset();
  }, [children, measureTitleInset]);

  useLayoutEffect(() => {
    const surface = rootRef.current;
    const nav = surface?.parentElement;
    if (!centerInNav || !surface || !nav) return;

    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measureTitleInset);
    observer?.observe(nav, { box: 'border-box' });
    observer?.observe(surface, { box: 'border-box' });
    window.addEventListener('resize', measureTitleInset);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measureTitleInset);
    };
  }, [centerInNav, measureTitleInset]);

  useFitNavbarText(rootRef);
  const overrideStartedAtRef = useRef(Date.now());
  const hadStatusOverrideRef = useRef(false);

  if (statusOverride && !hadStatusOverrideRef.current) {
    overrideStartedAtRef.current = Date.now();
  }
  hadStatusOverrideRef.current = Boolean(statusOverride);

  const displayedSnapshot: AppProgressSnapshot = statusOverride
    ? {
        visible: true,
        token: -1,
        label: statusOverride.label,
        detail: statusOverride.detail ?? '',
        progress: statusOverride.progress ?? null,
        tone: statusOverride.tone ?? 'working',
        mode: 'generic',
        startedAt: statusOverride.startedAt ?? overrideStartedAtRef.current,
        minVisibleMs: 0,
      }
    : snapshot;

  useEffect(() => subscribeAppProgress(setSnapshot), []);

  useEffect(() => {
    if (!displayedSnapshot.visible) {
      return undefined;
    }

    const intervalId = window.setInterval(() => {
      setNow(Date.now());
    }, 80);
    return () => window.clearInterval(intervalId);
  }, [displayedSnapshot.visible]);

  const syncEditingState = () => {
    const active = document.activeElement;
    const root = rootRef.current;
    setIsEditingWithinSurface(Boolean(root && root.contains(active) && isTextEditingElement(active)));
  };

  const handleFocusCapture = (event: FocusEvent<HTMLDivElement>) => {
    if (isTextEditingElement(event.target)) {
      setIsEditingWithinSurface(true);
    }
  };

  const handleBlurCapture = () => {
    window.requestAnimationFrame(syncEditingState);
  };

  const progress = Math.round(resolveAppProgressValue(displayedSnapshot, now));
  const toneStyle = statusToneStyle(displayedSnapshot.tone);
  const hasDetail = displayedSnapshot.detail.trim().length > 0;
  const shouldShowProgress = displayedSnapshot.visible
    && (Boolean(statusOverride) || !isEditingWithinSurface);

  return (
    <div
      ref={rootRef}
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
      className={`${className} relative overflow-hidden`}
      style={{
        ...style,
        ...(centerInNav && centerInset < 0 ? { paddingInlineStart: `calc(1rem + ${-centerInset}px)` } : {}),
        ...(centerInNav && centerInset > 0 ? { paddingInlineEnd: `calc(1rem + ${centerInset}px)` } : {}),
        background: shouldShowProgress ? toneStyle.background : style?.background,
        boxShadow: shouldShowProgress ? toneStyle.glow : style?.boxShadow,
      }}
    >
      {shouldShowProgress ? (
        <>
          <div
            className="absolute inset-y-0 left-0 transition-[width] duration-200 ease-out"
            style={{
              width: `${progress}%`,
              background: toneStyle.fill,
            }}
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-white/12 via-transparent to-black/12" />
          <div className="relative z-10 flex min-w-0 flex-col items-center justify-center text-center leading-tight">
            <span
              className="truncate text-[1.45rem] font-bold"
              style={{ color: toneStyle.color }}
            >
              {translate(displayedSnapshot.label)}
            </span>
            {hasDetail ? (
              <span
                className="max-w-full truncate text-[0.92rem] font-semibold"
                style={{ color: toneStyle.muted }}
              >
                {translate(displayedSnapshot.detail)}
              </span>
            ) : null}
          </div>
        </>
      ) : (
        children
      )}
    </div>
  );
}
