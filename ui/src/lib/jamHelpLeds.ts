import { useEffect, useMemo, useState } from 'react';

/** Temporary cues feed the existing LED queue; never persist teaching colours. */
export function useJamHelpLeds(active: boolean, slots: number[], animationsEnabled: boolean) {
  const [lit, setLit] = useState(true);
  const signature = slots.join(',');
  useEffect(() => {
    setLit(true);
    if (!active || !signature || !animationsEnabled) return;
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let timer: number | undefined;
    const update = () => {
      window.clearInterval(timer);
      setLit(true);
      if (!motion?.matches) timer = window.setInterval(() => setLit(value => !value), 650);
    };
    update();
    motion?.addEventListener('change', update);
    return () => {
      window.clearInterval(timer);
      motion?.removeEventListener('change', update);
    };
  }, [active, signature, animationsEnabled]);
  return useMemo(() => {
    if (!active || !signature) return null;
    const cueSlots = signature.split(',').map(Number);
    return Array.from({ length: 5 }, (_, index) => ({
      led: index + 1,
      rgb: (cueSlots.includes(index + 1) && lit ? [255, 255, 255] : [0, 0, 0]) as [number, number, number],
    }));
  }, [active, signature, lit]);
}
