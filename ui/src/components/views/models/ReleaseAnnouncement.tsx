import { useEffect, useLayoutEffect, useState } from 'react';
import { ReleaseNotesDialog, type ReleaseNotes } from '../../../../../../launchpad/ui/src/ReleaseNotesDialog';
import { deviceService } from '../../../lib/deviceUpdates';

export function ReleaseAnnouncement() {
  const [release, setRelease] = useState<ReleaseNotes | null>();
  useLayoutEffect(() => {
    if (release !== undefined) document.documentElement.classList.remove('boot-release-pending');
  }, [release]);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function check() {
      if (document.hidden) {
        document.addEventListener('visibilitychange', check, { once: true, signal: controller.signal });
        return;
      }
      try {
        const response = await fetch(deviceService + '/api/updates/release-notes/claim', {
          method: 'POST', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (response.ok) {
          const result = await response.json();
          if (controller.signal.aborted) return;
          setRelease(result.release ?? null);
          if (result.release || !result.pending) return;
        } else {
          setRelease(null);
          if (response.status === 404) return;
        }
      } catch {
        if (controller.signal.aborted) return;
        // Reveal normal startup if the kiosk service is unavailable, then retry.
        setRelease(null);
      }
      if (!controller.signal.aborted) timer = window.setTimeout(check, 3000);
    }
    void check();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, []);
  if (!release) return null;
  return <ReleaseNotesDialog release={release} onDone={() => setRelease(null)} />;
}
