import type { HoustonPluginWidgetControlsProps } from '../../types';
import { TunerPopupSurface } from './TunerSurface';
import { useTunerRuntime } from './useTunerRuntime';
import { loadTunerPreferences } from '../../../lib/tunerPreferences';

export function TunerWidgetControls(_: HoustonPluginWidgetControlsProps) {
  const { serviceInfo, tunerState, isBypassEnabled, isBypassPending, setBypassEnabled } = useTunerRuntime();
  const tunerModel = loadTunerPreferences().model;

  return (
    <TunerPopupSurface
      serviceInfo={serviceInfo}
      tunerState={tunerState}
      isBypassEnabled={isBypassEnabled}
      isBypassPending={isBypassPending}
      model={tunerModel}
      onToggleBypass={() => {
        void setBypassEnabled(!isBypassEnabled);
      }}
    />
  );
}
