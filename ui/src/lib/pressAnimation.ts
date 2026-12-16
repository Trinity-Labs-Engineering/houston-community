export type PressSpinAxis = 'y' | 'z';

export function animatePressSpin(
  element: Element | null,
  axis: PressSpinAxis = 'z',
  duration = 440,
): void {
  if (
    !element
    || typeof element.animate !== 'function'
    || (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  ) {
    return;
  }

  const rotate = axis === 'y' ? 'rotateY' : 'rotate';
  element.getAnimations?.().forEach((animation) => animation.cancel());
  element.animate(
    [
      { transform: `${rotate}(0deg)` },
      { transform: `${rotate}(360deg)` },
    ],
    {
      duration,
      easing: 'ease-in-out',
    },
  );
}
