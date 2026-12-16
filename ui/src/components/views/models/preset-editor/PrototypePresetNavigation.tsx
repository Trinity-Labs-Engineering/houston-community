import { useEffect, useState } from 'react';
import { ArrowLeft, FlaskConical, Pencil, Power, Settings, SlidersHorizontal } from 'lucide-react';
import { applyAppTheme, loadAppTheme } from '../../../../lib/appTheme';
import { FLAME_THEME_COLOR } from '../../../../lib/themeColorChoices';
import { closePresetPrototype } from '../../../../lib/prototypePresetState';
import { TuningForkIcon } from '../../../icons/TuningForkIcon';
import { EditorNavigationBar } from '../navigation/EditorNavigationBar';
import { UTILITY_QUICK_ACTION_COLORS } from '../navigation/quickActionPresentation';
import { MidiConnectorIcon } from './MidiConnectorIcon';

const noop = () => {};

/** The full navbar preview; the experiment button returns to the normal editor. */
export function PrototypePresetNavigation({ title }: { title: string }) {
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    applyAppTheme(loadAppTheme());
    const resize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  // Preserve the shared navbar's proportions when previewing on smaller screens.
  const width = Math.max(1280, viewportWidth);
  const scale = viewportWidth / width;

  return <div className="prototype-navigation-shell" style={{ height: `calc((5rem + 1px) * ${scale})` }}>
    <div className="prototype-navigation-bar" style={{ width, height: 'calc(5rem + 1px)', transform: `scale(${scale})` }}>
      <EditorNavigationBar showInputBufferControl inputBufferDisabled={false} inputBufferPreviewOnly
        leftItems={[
          { key: 'back', icon: ArrowLeft, label: 'Back', onClick: noop },
          { key: 'preset-settings', icon: Settings, label: 'Preset Settings', title: 'Preset Settings', onClick: noop },
        ]}
        title={title} titleIcon={Pencil} titleIconColor={FLAME_THEME_COLOR} onTitleClick={noop}
        rightItems={[
          { key: 'prototype', icon: FlaskConical, label: 'Return to Normal Preset Editor', title: 'Return to Normal Preset Editor',
            quickActionColor: FLAME_THEME_COLOR, onClick: closePresetPrototype },
          ...([1, 2] as const).map((output) => ({
            key: `control-output-${output}`, icon: Power, label: `CTRL Output ${output}`,
            title: `CTRL Output ${output}: Off`, groupLabel: 'CTRL\nOUT', controlOutputNumber: output,
            active: false, onClick: noop,
          })),
          { key: 'midi', icon: MidiConnectorIcon, iconClassName: 'h-9 w-9', label: 'Midi', title: 'Midi',
            quickActionColor: UTILITY_QUICK_ACTION_COLORS.midi, onClick: noop },
          { key: 'mixer', icon: SlidersHorizontal, label: 'Mixer', title: 'Mixer',
            quickActionColor: UTILITY_QUICK_ACTION_COLORS.mixer, onClick: noop },
          { key: 'tuner', icon: TuningForkIcon, label: 'Tuner', title: 'Tuner',
            quickActionColor: UTILITY_QUICK_ACTION_COLORS.tuner, onClick: noop },
        ]} />
    </div>
  </div>;
}
