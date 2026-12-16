import { TunerPopupSurface } from './TunerSurface';
import { useTunerRuntime } from './useTunerRuntime';
import type { TunerModel } from '../../../lib/tunerPreferences';

/**
 * Dedicated performance content. Its controls live in the shared top navbar,
 * preserving the full display area for the tuner graphic.
 */
export function FullScreenTunerView({ model = 'classic' }: { model?: TunerModel }) {
  const { serviceInfo, tunerState, isBypassEnabled, isBypassPending, setBypassEnabled } = useTunerRuntime({
    hideProgressOnReady: true,
  });

  return (
    <div className="h-full min-h-0 overflow-hidden px-5 py-5 md:px-8 md:py-8">
      <TunerPopupSurface
        serviceInfo={serviceInfo}
        tunerState={tunerState}
        isBypassEnabled={isBypassEnabled}
        isBypassPending={isBypassPending}
        onToggleBypass={() => void setBypassEnabled(!isBypassEnabled)}
        fullScreen
        model={model}
      />
    </div>
  );
}
