import type { Ref } from 'react';
import { Trash2 } from 'lucide-react';

export function DspRemovalBin({ variant, active, highlighted, label, binRef }: {
  variant: 'preset' | 'virtual';
  active: boolean;
  highlighted: boolean;
  label: string;
  binRef?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={binRef}
      data-preset-removal-bin={variant === 'preset' || undefined}
      data-virtual-removal-bin={variant === 'virtual' || undefined}
      data-removal-highlighted={active && highlighted || undefined}
      aria-hidden={!active}
      className={`pointer-events-none fixed inset-x-0 bottom-0 z-[310] flex h-20 items-center justify-center gap-4 border-t-2 border-dashed border-[#F15025] text-4xl leading-none text-white ${active ? 'opacity-100' : 'opacity-0'} ${highlighted ? 'bg-red-600' : 'bg-red-900'}`}
    >
      <Trash2 aria-hidden="true" size={48} className="shrink-0" />
      <span>{label}</span>
    </div>
  );
}
