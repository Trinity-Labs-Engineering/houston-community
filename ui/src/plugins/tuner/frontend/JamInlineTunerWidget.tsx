import { TunerJamInlineSurface } from './TunerSurface';
import { useTunerRuntime } from './useTunerRuntime';
import type { TunerModel } from '../../../lib/tunerPreferences';

export interface JamInlineTunerWidgetProps {
  anchorBetweenPresetChips?: boolean;
  model?: TunerModel;
}

export function JamInlineTunerWidget({ anchorBetweenPresetChips = false, model = 'classic' }: JamInlineTunerWidgetProps) {
  const { serviceInfo, tunerState, isBypassEnabled, isBypassPending, setBypassEnabled } = useTunerRuntime();

  return (
    <TunerJamInlineSurface
      serviceInfo={serviceInfo}
      tunerState={tunerState}
      isBypassEnabled={isBypassEnabled}
      isBypassPending={isBypassPending}
      anchorBetweenPresetChips={anchorBetweenPresetChips}
      model={model}
      onToggleBypass={() => {
        void setBypassEnabled(!isBypassEnabled);
      }}
    />
  );
}
