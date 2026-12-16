import type { ComponentProps } from 'react';
import { Slider } from '../ui/slider';
import './settingsSurfaces.css';

/** Shared, finger-sized track and thumb for the settings panels. */
export function SettingsSlider({ className = '', ...props }: ComponentProps<typeof Slider>) {
  return <Slider {...props} className={`settings-touch-slider ${className}`} />;
}
