import type { CSSProperties } from 'react';

/**
 * The home carousel uses the same restrained black glass surface as Jam mode.
 * Page colours belong to the header icons and functional colour previews, not
 * to the full slide background.
 */
export const HOME_CAROUSEL_SLIDE_STYLE = {
  backgroundColor: 'rgba(0, 0, 0, 0.4)',
  boxShadow: '0 34px 80px rgba(0,0,0,0.44), inset 0 1px 0 rgba(255,255,255,0.06), 0 0 0 1px rgba(241,80,37,0.12)',
} satisfies CSSProperties;
