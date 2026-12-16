import { presetSurfaceStyle } from '../../../../lib/colorPalettes';
import { ArrowRight, Repeat, SlidersHorizontal } from 'lucide-react';
import { TuningForkIcon } from '../../../icons/TuningForkIcon';
import { MANAGER_HOME_PRESENTATION } from '../manager/managerHomePresentation';
import { NAVBAR_ACTION_COLORS, UTILITY_QUICK_ACTION_COLORS } from '../navigation/quickActionPresentation';
import type { ReactNode } from 'react';

const tools = [
  { label: 'Help', Icon: null, color: NAVBAR_ACTION_COLORS[0] },
  { label: 'Looper', Icon: Repeat, color: UTILITY_QUICK_ACTION_COLORS.recorder },
  { label: 'Tuner', Icon: TuningForkIcon, color: UTILITY_QUICK_ACTION_COLORS.tuner },
  { label: 'Mixer', Icon: SlidersHorizontal, color: UTILITY_QUICK_ACTION_COLORS.mixer },
];

export function JamHelpDiagram({ card, actions }: {
  card: number;
  actions: { label: string; icon: ReactNode; color: string }[];
}) {
  if (card === 1) return <div className="jam-help-diagram jam-invert-preview">
    <strong className="jam-invert-caption">Invert Menu</strong>
    {actions.map(({ label, icon, color }, i) => (
      <div key={i} className="jam-invert-slot" style={presetSurfaceStyle(color)}>
        {icon}<span>{label}</span>
      </div>
    ))}
  </div>;

  if (card === 2) return <div className="jam-help-diagram jam-tools-preview">
    {tools.map(({ label, Icon, color }) => <div key={label} style={{ color }}>
      {Icon ? <Icon aria-hidden="true" /> : <b className="jam-tools-question" aria-hidden="true">?</b>}<span>{label}</span>
    </div>)}
  </div>;

  return <div className="jam-help-diagram jam-objects-preview">
    {(['Preset', 'Song', 'Setlist'] as const).map((label, i) => {
      const { icon: Icon, primaryAccent } = MANAGER_HOME_PRESENTATION[label.toLowerCase() as Lowercase<typeof label>];
      return <div key={label}>
        {i > 0 && <ArrowRight className="jam-object-arrow" aria-hidden="true" />}
        <Icon aria-hidden="true" style={{ color: primaryAccent }} />
        <strong>{label}</strong>
      </div>;
    })}
  </div>;
}
