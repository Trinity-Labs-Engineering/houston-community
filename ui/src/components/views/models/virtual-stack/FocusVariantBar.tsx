import type { ReactNode } from 'react';
import './focusVariantBar.css';

/** Secondary navigation shares the 96px rhythm of the editor's top navbar. */
export function FocusVariantBar({ label, children, className = '' }: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return <div role="group" aria-label={label} data-focus-variant-bar className={`focus-variant-bar ${className}`}>{children}</div>;
}
