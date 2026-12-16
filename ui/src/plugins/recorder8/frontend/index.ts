import { Circle } from 'lucide-react';
import type { HoustonPluginDefinition } from '../../types';
import { Recorder8View } from './Recorder8View';
import { Recorder8WidgetControls } from './widget-controls';

const recorder8Plugin: HoustonPluginDefinition = {
  id: 'recorder8',
  title: 'Recorder8',
  description: 'Four-track stereo recording, looping, and additive overdubbing.',
  detail: 'Capture before or after the virtual effects chain and control the looper from Jam mode.',
  accent: 'rgba(230, 57, 70, 0.92)',
  order: 10,
  icon: Circle,
  View: Recorder8View,
  WidgetControls: Recorder8WidgetControls,
};

export default recorder8Plugin;
