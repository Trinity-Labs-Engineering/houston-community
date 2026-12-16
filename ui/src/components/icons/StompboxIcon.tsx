import type { SVGProps } from 'react';

export function StompboxIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <rect x="7" y="3" width="18" height="26" rx="4" />
      <circle cx="12" cy="9" r="1.5" />
      <circle cx="20" cy="9" r="1.5" />
      <path d="M11 15h10" />
      <circle cx="16" cy="22" r="3" />
    </svg>
  );
}
