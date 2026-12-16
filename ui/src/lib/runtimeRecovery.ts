const LAUNCHPAD_RECOVERY_URL = 'http://127.0.0.1:8764/api/recovery';
const HOUSTON_RPC_URL = 'http://127.0.0.1:8765/rpc';
const HEARTBEAT_INTERVAL_MS = 2000;

let recoveryRequested = false;

async function postJson(url: string, payload: Record<string, unknown>) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) {
    throw new Error(`Recovery request failed: ${response.status}`);
  }
  return response.json().catch(() => ({ ok: true }));
}

async function fallbackReturnToLaunchpad() {
  await postJson(HOUSTON_RPC_URL, {
    id: `houston-recovery-${Date.now()}`,
    method: 'system.shutdown',
    params: {},
  });
}

export function startHoustonRuntimeHeartbeat(uiReady = false): () => void {
  let stopped = false;
  const heartbeat = () => {
    if (stopped || recoveryRequested) {
      return;
    }
    void postJson(`${LAUNCHPAD_RECOVERY_URL}/heartbeat`, { runtime: 'houston', uiReady }).catch(() => {
      // Launchpad's watchdog treats a missing heartbeat as the recovery signal.
    });
  };

  let secondFrame = 0;
  const firstFrame = window.requestAnimationFrame(() => {
    secondFrame = window.requestAnimationFrame(heartbeat);
  });
  const timer = window.setInterval(heartbeat, HEARTBEAT_INTERVAL_MS);
  return () => {
    stopped = true;
    window.cancelAnimationFrame(firstFrame);
    window.cancelAnimationFrame(secondFrame);
    window.clearInterval(timer);
  };
}

export function reportHoustonRenderCrash(error: unknown, componentStack = ''): void {
  if (recoveryRequested) {
    return;
  }
  recoveryRequested = true;
  const message = error instanceof Error
    ? `${error.name}: ${error.message}\n${error.stack || ''}`
    : String(error);
  const detail = `${message}\n${componentStack}`.trim().slice(0, 4000);

  void postJson(`${LAUNCHPAD_RECOVERY_URL}/crash`, {
    runtime: 'houston',
    reason: 'react_render_error',
    detail,
  }).catch(() => fallbackReturnToLaunchpad()).catch(() => {
    // The on-screen fallback remains usable if both local control planes fail.
  });
}

export function requestHoustonRecovery(): void {
  recoveryRequested = true;
  void fallbackReturnToLaunchpad().catch(() => {
    // Keep the crash screen available if the Houston backend is unavailable.
  });
}
