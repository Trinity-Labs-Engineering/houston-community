/**
 * Overview: This file defines runtime memory helpers for the Chromium frontend runtime.
 */

declare global {
  interface Window {
    gc?: () => void;
  }
}

let pendingSweepTimer: number | null = null;

/**
 * Request a best-effort garbage collection sweep after heavy UI churn.
 */
export function scheduleMemorySweep(): void {
  if (typeof window === 'undefined') {
    return;
  }

  if (pendingSweepTimer !== null) {
    window.clearTimeout(pendingSweepTimer);
  }

  pendingSweepTimer = window.setTimeout(() => {
    pendingSweepTimer = null;

    const runSweep = () => {
      if (typeof window.gc !== 'function') {
        return;
      }

      try {
        window.gc();
        window.gc();
      } catch {
        // Ignore manual GC failures on runtimes that do not expose it reliably.
      }
    };

    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(runSweep);
      });
      return;
    }

    runSweep();
  }, 180);
}
