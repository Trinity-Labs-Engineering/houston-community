import type { CSSProperties } from 'react';

export const EDIT_DIALOG_WIDTH = 'min(76rem, calc(100vw - (var(--dialog-edge-gap) * 2)))';
export const EDIT_DIALOG_MAX_HEIGHT = 'calc(100dvh - var(--osk-safe-area, 0px) - (var(--dialog-edge-gap) * 2))';
export const EDIT_DIALOG_RADIUS = 'clamp(1.75rem, 3vw, 2.5rem)';
export const EDIT_DIALOG_OVERLAY = 'rgba(0, 0, 0, 0.72)';
export const EDIT_DIALOG_SURFACE_STYLE = {
  borderColor: 'var(--app-border)',
  backgroundColor: 'var(--app-surface)',
  color: 'var(--app-text-primary)',
} as CSSProperties;
