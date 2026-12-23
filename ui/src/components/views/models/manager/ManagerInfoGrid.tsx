import type { ReactNode } from 'react';

export interface ManagerInfoCell {
  label: string;
  content: ReactNode;
}

/** Four equal sections with a shared cross divider. */
export function ManagerInfoGrid({ cells }: { cells: ManagerInfoCell[] }) {
  return (
    <div className="grid h-full w-full grid-cols-2 grid-rows-2 text-left text-white">
      {cells.map((cell, index) => (
        <div
          key={index}
          aria-label={cell.label}
          className={`flex min-h-0 min-w-0 items-center gap-2 px-3 text-lg font-semibold leading-tight ${index % 2 === 0 ? 'border-r border-white/35' : ''} ${index < 2 ? 'border-b border-white/35' : ''}`}
        >
          {cell.content}
        </div>
      ))}
    </div>
  );
}
