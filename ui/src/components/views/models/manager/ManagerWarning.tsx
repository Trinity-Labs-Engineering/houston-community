import { AlertTriangle } from 'lucide-react';

/** A readable warning for a manager tile or list row. */
export function ManagerWarning({ children }: { children: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-2 rounded-xl border-2 border-[#F15025] bg-[#391a12] px-3 py-2 text-left text-xl font-bold leading-tight text-white">
      <AlertTriangle aria-hidden="true" className="h-6 w-6 shrink-0 text-[#ffad8f]" />
      <span>{children}</span>
    </span>
  );
}

/** Full-width warning for a missing library item. */
export function ManagerWarningBand({ label, name, more = false }: { label: string; name: string; more?: boolean }) {
  return (
    <span className="flex h-28 w-full shrink-0 items-center gap-4 bg-[#b91c1c] p-4 text-center text-white" title={`${label}: ${name}${more ? ' ...' : ''}`}>
      <AlertTriangle aria-hidden="true" className="h-12 w-12 shrink-0 text-white" />
      <span className="min-w-0 max-h-full flex-1 overflow-y-auto text-xl font-bold leading-tight">
        <span className="block">{label}</span>
        <span className="block break-all">{name}{more ? ' ...' : ''}</span>
      </span>
    </span>
  );
}

