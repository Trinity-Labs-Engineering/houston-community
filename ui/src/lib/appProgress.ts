export interface AppProgressSnapshot {
  visible: boolean;
  token: number;
  label: string;
  detail: string;
  progress: number | null;
  tone: AppProgressTone;
  mode: AppProgressMode;
  startedAt: number;
  minVisibleMs: number;
}

interface ShowAppProgressOptions {
  label: string;
  detail?: string;
  progress?: number | null;
  tone?: AppProgressTone;
  mode?: AppProgressMode;
  minVisibleMs?: number;
  waitForPaint?: boolean;
}

type AppProgressListener = (snapshot: AppProgressSnapshot) => void;
export type AppProgressTone = 'working' | 'loading' | 'success' | 'danger';
export type AppProgressMode = 'generic' | 'save' | 'system';

const DEFAULT_MIN_VISIBLE_MS = 900;
const DEFAULT_SAVE_COMPLETE_VISIBLE_MS = 950;
const DEFAULT_SAVE_ERROR_VISIBLE_MS = 1800;

let nextToken = 1;
let hideTimer: number | null = null;
let currentSnapshot: AppProgressSnapshot = {
  visible: false,
  token: 0,
  label: '',
  detail: '',
  progress: null,
  tone: 'working',
  mode: 'generic',
  startedAt: 0,
  minVisibleMs: DEFAULT_MIN_VISIBLE_MS,
};

const listeners = new Set<AppProgressListener>();

function notifyListeners() {
  listeners.forEach((listener) => listener(currentSnapshot));
}

function clearHideTimer() {
  if (hideTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(hideTimer);
    hideTimer = null;
  }
}

export function subscribeAppProgress(listener: AppProgressListener): () => void {
  listeners.add(listener);
  listener(currentSnapshot);
  return () => {
    listeners.delete(listener);
  };
}

export function resolveAppProgressValue(snapshot: AppProgressSnapshot, now = Date.now()): number {
  if (typeof snapshot.progress === 'number') {
    return snapshot.progress;
  }

  const elapsedMs = Math.max(0, now - snapshot.startedAt);
  const quickRamp = Math.min(72, elapsedMs / 28);
  const slowTail = Math.min(27, elapsedMs / 420);
  return Math.min(99, 6 + quickRamp + slowTail);
}

export function showAppProgress(options: ShowAppProgressOptions): number {
  if (currentSnapshot.visible && currentSnapshot.mode === 'system' && options.mode === 'save') {
    return 0;
  }

  clearHideTimer();

  const token = nextToken;
  nextToken += 1;

  currentSnapshot = {
    visible: true,
    token,
    label: options.label,
    detail: options.detail ?? '',
    progress: typeof options.progress === 'number' ? Math.max(0, Math.min(100, options.progress)) : null,
    tone: options.tone ?? 'working',
    mode: options.mode ?? 'generic',
    startedAt: Date.now(),
    minVisibleMs: Math.max(0, options.minVisibleMs ?? DEFAULT_MIN_VISIBLE_MS),
  };
  notifyListeners();
  return token;
}

export function waitForAppProgressPaint(): Promise<void> {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        resolve();
      });
    });
  });
}

export function updateAppProgress(
  token: number,
  patch: Partial<Pick<AppProgressSnapshot, 'label' | 'detail' | 'progress' | 'tone' | 'mode'>>,
) {
  if (!currentSnapshot.visible || currentSnapshot.token !== token) {
    return;
  }

  currentSnapshot = {
    ...currentSnapshot,
    label: typeof patch.label === 'string' ? patch.label : currentSnapshot.label,
    detail: typeof patch.detail === 'string' ? patch.detail : currentSnapshot.detail,
    progress: typeof patch.progress === 'number'
      ? Math.max(0, Math.min(100, patch.progress))
      : patch.progress === null
        ? null
        : currentSnapshot.progress,
    tone: patch.tone ?? currentSnapshot.tone,
    mode: patch.mode ?? currentSnapshot.mode,
  };
  notifyListeners();
}

export function completeAppProgress(
  token: number,
  options: {
    label?: string;
    detail?: string;
    minVisibleMs?: number;
    tone?: AppProgressTone;
  } = {},
) {
  if (!currentSnapshot.visible || currentSnapshot.token !== token) {
    return;
  }

  clearHideTimer();
  currentSnapshot = {
    ...currentSnapshot,
    label: options.label ?? 'Done',
    detail: options.detail ?? currentSnapshot.detail,
    progress: 100,
    tone: options.tone ?? 'success',
    startedAt: Date.now(),
    minVisibleMs: Math.max(0, options.minVisibleMs ?? DEFAULT_SAVE_COMPLETE_VISIBLE_MS),
  };
  notifyListeners();
  hideAppProgress(token);
}

export function failAppProgress(
  token: number,
  options: {
    label?: string;
    detail?: string;
    minVisibleMs?: number;
  } = {},
) {
  if (!currentSnapshot.visible || currentSnapshot.token !== token) {
    return;
  }

  clearHideTimer();
  currentSnapshot = {
    ...currentSnapshot,
    label: options.label ?? 'Save Failed',
    detail: options.detail ?? currentSnapshot.detail,
    progress: 100,
    tone: 'danger',
    startedAt: Date.now(),
    minVisibleMs: Math.max(0, options.minVisibleMs ?? DEFAULT_SAVE_ERROR_VISIBLE_MS),
  };
  notifyListeners();
  hideAppProgress(token);
}

export function hideAppProgress(token?: number) {
  if (!currentSnapshot.visible) {
    return;
  }
  if (typeof token === 'number' && currentSnapshot.token !== token) {
    return;
  }

  const elapsedMs = Date.now() - currentSnapshot.startedAt;
  const remainingMs = Math.max(0, currentSnapshot.minVisibleMs - elapsedMs);
  if (remainingMs > 0 && typeof window !== 'undefined') {
    clearHideTimer();
    const snapshotToken = currentSnapshot.token;
    hideTimer = window.setTimeout(() => {
      if (currentSnapshot.visible && currentSnapshot.token === snapshotToken) {
        currentSnapshot = {
          ...currentSnapshot,
          visible: false,
        };
        notifyListeners();
      }
      hideTimer = null;
    }, remainingMs);
    return;
  }

  clearHideTimer();
  currentSnapshot = {
    ...currentSnapshot,
    visible: false,
  };
  notifyListeners();
}

export async function runWithAppProgress<T>(
  options: ShowAppProgressOptions,
  task: (token: number) => Promise<T>,
): Promise<T> {
  const token = showAppProgress(options);
  try {
    if (options.waitForPaint !== false) {
      await waitForAppProgressPaint();
    }
    return await task(token);
  } finally {
    hideAppProgress(token);
  }
}
