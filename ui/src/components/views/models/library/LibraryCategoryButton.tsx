import type { ButtonHTMLAttributes } from 'react';

export function LibraryCategoryButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...props} className="h-full min-w-24 flex-[1_0_auto] whitespace-nowrap border-4 border-transparent bg-[var(--app-surface)] px-5 text-base font-semibold text-[var(--app-text-secondary)] aria-pressed:border-[#F15025] aria-pressed:text-[var(--app-text-primary)] focus-visible:outline focus-visible:-outline-offset-2" />;
}
