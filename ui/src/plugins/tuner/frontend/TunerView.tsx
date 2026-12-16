import type { TunerServiceInfo, TunerState } from './api';
import { TunerPopupSurface } from './TunerSurface';
import { useTunerRuntime } from './useTunerRuntime';
import { SwipeNavigationSurface } from '../../../components/views/models/navigation/SwipeNavigationSurface';
import { loadTunerPreferences } from '../../../lib/tunerPreferences';

export interface TunerViewProps {
  onBack?: () => void;
  backLabel?: string;
  previewServiceInfo?: TunerServiceInfo;
  previewState?: TunerState;
}

export function TunerView({ onBack, previewServiceInfo, previewState }: TunerViewProps) {
  const { serviceInfo, tunerState, isBypassEnabled, isBypassPending, setBypassEnabled } = useTunerRuntime({
    previewServiceInfo,
    previewState,
    hideProgressOnReady: true,
  });
  const tunerModel = loadTunerPreferences().model;

  return (
    <SwipeNavigationSurface className="flex h-full -translate-y-10 items-center justify-center" onSwipeRight={onBack}>
      <TunerPopupSurface
        serviceInfo={serviceInfo}
        tunerState={tunerState}
        isBypassEnabled={isBypassEnabled}
        isBypassPending={isBypassPending}
        onToggleBypass={() => {
          void setBypassEnabled(!isBypassEnabled);
        }}
        model={tunerModel}
      />
    </SwipeNavigationSurface>
  );
}
