import type { HoustonPluginDefinition } from '../../types';
import { TunerView } from './TunerView';
import { TunerWidgetControls } from './widget-controls';
import { TuningForkIcon } from '../../../components/icons/TuningForkIcon';

const tunerPlugin: HoustonPluginDefinition = {
  id: 'tuner',
  title: 'Tuner',
  description: 'A realtime JACK tuner plugin powered by a YIN pitch tracker tuned for live instrument input.',
  detail: 'Follow the clean guitar input and read note and cent offsets live from the plugin page or quick controls.',
  accent: 'rgba(126, 242, 180, 0.9)',
  order: 15,
  icon: TuningForkIcon,
  View: TunerView,
  WidgetControls: TunerWidgetControls,
};

export default tunerPlugin;
