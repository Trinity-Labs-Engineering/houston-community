interface DropTarget {
  key: string;
  rect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>;
}

/** Match nearby slots in screen pixels, with a wider release area to avoid flicker. */
export function nearbyDropTarget<T extends DropTarget>(
  targets: readonly T[], currentKey: string | null | undefined, x: number, y: number,
): T | null {
  const contains = ({ rect }: T, padding: number) => x >= rect.left - padding && x <= rect.right + padding
    && y >= rect.top - padding && y <= rect.bottom + padding;
  const visible = targets.filter(({ rect }) => rect.width > 0 && rect.height > 0);
  const nearest = (candidates: T[]) => candidates.sort((a, b) => (
    Math.hypot(x - a.rect.left - a.rect.width / 2, y - a.rect.top - a.rect.height / 2)
    - Math.hypot(x - b.rect.left - b.rect.width / 2, y - b.rect.top - b.rect.height / 2)
  ))[0] ?? null;
  // Direct entry always wins, even while the previous slot is still nearby.
  const direct = nearest(visible.filter((target) => contains(target, 0)));
  if (direct) return direct;
  const current = visible.find((target) => target.key === currentKey);
  if (current && contains(current, 76)) return current;
  return nearest(visible.filter((target) => contains(target, 60)));
}
