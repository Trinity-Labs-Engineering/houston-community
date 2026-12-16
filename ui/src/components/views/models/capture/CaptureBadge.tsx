import { Bell } from 'lucide-react';

export function CaptureBadge({ count = 0 }: { count?: number }) {
  if (count < 1) return null;
  return <span className="absolute right-2 top-2 flex items-center gap-1 rounded-full bg-black px-2 py-1 text-sm font-bold text-white">
    <Bell aria-hidden="true" size={15} /><span aria-hidden="true">{count}</span>
    <span className="sr-only">{count} new {count === 1 ? 'capture' : 'captures'} ready</span>
  </span>;
}
