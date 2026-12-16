import { useEffect, useState } from 'react';

function readCssPixelVariable(variableName: string): number {
  if (typeof window === 'undefined') {
    return 0;
  }

  const rawValue = window.getComputedStyle(document.documentElement).getPropertyValue(variableName);
  const parsed = Number.parseFloat(rawValue);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function usePinnedOskSafeArea(
  open: boolean,
  variableName: '--osk-safe-area' | '--osk-visible-height' = '--osk-safe-area',
): string {
  const [pinnedSafeArea, setPinnedSafeArea] = useState(0);

  useEffect(() => {
    if (!open) {
      setPinnedSafeArea(0);
      return;
    }

    const updateSafeArea = () => {
      const currentSafeArea = readCssPixelVariable(variableName) || readCssPixelVariable('--osk-safe-area');
      setPinnedSafeArea((previousSafeArea) => (
        currentSafeArea > previousSafeArea ? currentSafeArea : previousSafeArea
      ));
    };

    updateSafeArea();
    const timerId = window.setInterval(updateSafeArea, 120);
    return () => window.clearInterval(timerId);
  }, [open, variableName]);

  return `${pinnedSafeArea}px`;
}
