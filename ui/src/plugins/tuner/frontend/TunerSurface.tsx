import { useEffect, useState } from 'react';
import type { TunerServiceInfo, TunerState } from './api';
import type { TunerModel } from '../../../lib/tunerPreferences';
import { ContexTunerModel } from './models/ContexTunerModel';
import { HelikeTunerModel } from './models/HelikeTunerModel';
interface TunerSurfaceProps {
  serviceInfo: TunerServiceInfo | null;
  tunerState: TunerState | null;
  isBypassEnabled: boolean;
  isBypassPending?: boolean;
  onToggleBypass: () => void;
  fullScreen?: boolean;
  model?: TunerModel;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function buildTunerDisplayModel(serviceInfo: TunerServiceInfo | null, tunerState: TunerState | null) {
  const tuner = tunerState?.tuner;
  const detected = Boolean(tuner?.detected);
  const cents = detected ? tuner?.cents ?? 0 : 0;
  const inTune = detected ? Boolean(tuner?.in_tune) : false;
  const noteLabel = detected ? tuner?.note_label ?? '--' : '--';
  const frequencyHz = detected ? tuner?.frequency_hz ?? 0 : 0;
  const targetFrequencyHz = detected ? tuner?.target_frequency_hz ?? frequencyHz : 0;
  const hzDeviation = detected ? frequencyHz - targetFrequencyHz : 0;
  const needleColor = detected ? (inTune ? '#22c55e' : '#ff9500') : 'rgba(255,255,255,0.24)';
  const needlePosition = Math.max(2, Math.min(98, 50 + clamp(cents, -50, 50) * 2));

  let statusLabel = 'Play a note';
  if (!serviceInfo) {
    statusLabel = 'Connecting...';
  } else if (!detected) {
    statusLabel = 'Listening...';
  } else if (inTune) {
    statusLabel = 'In Tune';
  } else {
    statusLabel = cents > 0 ? 'Too Sharp' : 'Too Flat';
  }

  return {
    detected,
    inTune,
    noteLabel,
    frequencyHz,
    targetFrequencyHz,
    hzDeviation,
    cents,
    needleColor,
    needlePosition,
    statusLabel,
  };
}

const TUNER_IN_TUNE_GREEN = '#22c55e';

/**
 * All tuner faces live within one of these frames. Keeping the confirmation
 * treatment here makes it consistent for every face and presentation mode.
 */
function tunerFrameStyle(inTune: boolean) {
  return inTune
    ? {
        borderColor: TUNER_IN_TUNE_GREEN,
        boxShadow: '0 0 18px rgba(34,197,94,0.8), 0 0 48px rgba(34,197,94,0.36), 0 40px 120px rgba(0,0,0,0.52)',
      }
    : undefined;
}

function NoteBypassButton({
  noteLabel,
  isBypassEnabled,
  isBypassPending = false,
  onToggleBypass,
}: {
  noteLabel: string;
  isBypassEnabled: boolean;
  isBypassPending?: boolean;
  onToggleBypass: () => void;
}) {
  const liveStyle = {
    borderColor: 'rgba(255,255,255,0.82)',
    background: 'linear-gradient(180deg, rgba(255,255,255,0.18) 0%, rgba(255,255,255,0.08) 100%)',
    color: '#ffffff',
    boxShadow: '0 10px 24px rgba(255,255,255,0.2)',
  };
  const bypassedStyle = {
    borderColor: '#ff9500',
    background: 'linear-gradient(180deg, rgba(255,149,0,0.26) 0%, rgba(255,149,0,0.16) 100%)',
    color: '#ff9500',
    boxShadow: '0 10px 24px rgba(255,149,0,0.2)',
  };

  return (
    <div className="flex flex-col items-center gap-0">
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onToggleBypass();
        }}
        className="relative z-10 inline-flex min-w-[5.75rem] items-center justify-center rounded-[2rem] border px-5 py-2.5 transition-all hover:brightness-110"
        style={isBypassEnabled ? bypassedStyle : liveStyle}
        aria-pressed={isBypassEnabled}
        aria-label={isBypassEnabled ? 'Disable tuner bypass' : 'Enable tuner bypass'}
        disabled={isBypassPending}
        title={isBypassEnabled ? 'Bypass On' : 'Bypass Off'}
      >
        <span className="text-[clamp(2rem,8vw,6rem)] font-bold leading-none transition-colors">
          {noteLabel}
        </span>
      </button>
      <span className="mt-0.5 text-[1.24rem] font-semibold uppercase tracking-[0.12em]" style={{ color: isBypassEnabled ? '#ff9500' : 'rgba(255,255,255,0.72)' }}>
        {isBypassPending ? 'Busy' : 'Tap to bypass'}
      </span>
    </div>
  );
}

const JAM_DEVIATION_SEGMENTS = 21;
const JAM_DEVIATION_ACTIVE_RED = '#ef4444';
const JAM_DEVIATION_INACTIVE_RED = 'rgba(239,68,68,0.24)';
const JAM_DEVIATION_ACTIVE_GREEN = '#22c55e';
const JAM_DEVIATION_INACTIVE_GREEN = 'rgba(34,197,94,0.26)';
const IN_TUNE_ANIMATION_INTERVAL_MS = 80;

const HALF_STEP_RATIO = Math.pow(2, 1 / 24) - 1;

function TunerJamDeviationBar({
  detected,
  inTune,
  hzDeviation,
  targetFrequencyHz,
  reserveJamPanelActions = false,
  anchorBetweenPresetChips = false,
}: {
  detected: boolean;
  inTune: boolean;
  hzDeviation: number;
  targetFrequencyHz: number;
  reserveJamPanelActions?: boolean;
  anchorBetweenPresetChips?: boolean;
}) {
  const totalSegments = JAM_DEVIATION_SEGMENTS;
  const centerIndex = Math.floor(totalSegments / 2);
  const maxOffset = centerIndex;
  const maxDisplayDeviationHz = Math.max(0.45, targetFrequencyHz * HALF_STEP_RATIO);
  const segmentStepHz = maxDisplayDeviationHz / Math.max(1, maxOffset);
  const segmentOffset = detected ? clamp(Math.round(hzDeviation / segmentStepHz), -maxOffset, maxOffset) : 0;
  const segmentEnd = centerIndex + segmentOffset;
  const activeStart = Math.min(centerIndex, segmentEnd);
  const activeEnd = Math.max(centerIndex, segmentEnd);
  const [inTuneAnimationStep, setInTuneAnimationStep] = useState(0);

  useEffect(() => {
    if (!detected || !inTune || maxOffset < 1) {
      setInTuneAnimationStep(0);
      return;
    }

    const interval = window.setInterval(() => {
      setInTuneAnimationStep((current) => (current + 1) % maxOffset);
    }, IN_TUNE_ANIMATION_INTERVAL_MS);

    return () => {
      window.clearInterval(interval);
    };
  }, [detected, inTune, maxOffset]);

  const inTuneClosingDistance = maxOffset > 0
    ? Math.max(1, maxOffset - (inTuneAnimationStep % maxOffset))
    : 0;

  return (
    <div
      data-tuner-deviation-bar="true"
      className={`pointer-events-none absolute bottom-0 z-0 ${anchorBetweenPresetChips ? 'left-20' : 'left-8'} ${reserveJamPanelActions ? 'right-20' : 'right-8'}`}
    >
      <div
        className="grid h-20 w-full gap-[4px]"
        style={{ gridTemplateColumns: `repeat(${totalSegments + 2}, minmax(0, 1fr))` }}
      >
        <div />
        {Array.from({ length: totalSegments }).map((_, index) => {
          const distanceFromCenter = Math.abs(index - centerIndex);
          const isCenterSegment = distanceFromCenter === 0;
          const isAnimatedClosingSegment =
            detected &&
            inTune &&
            distanceFromCenter === inTuneClosingDistance &&
            !isCenterSegment;
          const isActive = detected && (inTune ? isCenterSegment || isAnimatedClosingSegment : index >= activeStart && index <= activeEnd);
          const activeColor = isCenterSegment ? JAM_DEVIATION_ACTIVE_GREEN : JAM_DEVIATION_ACTIVE_RED;
          const inactiveColor = isCenterSegment ? JAM_DEVIATION_INACTIVE_GREEN : JAM_DEVIATION_INACTIVE_RED;
          return (
            <div
              key={index}
              className="h-full rounded-t-sm transition-colors duration-100"
              style={{
                backgroundColor: isActive ? activeColor : inactiveColor,
                boxShadow: isActive
                  ? (isCenterSegment ? '0 0 18px rgba(34,197,94,0.88)' : '0 0 16px rgba(239,68,68,0.8)')
                  : 'none',
              }}
            />
          );
        })}
        <div />
      </div>
    </div>
  );
}

export function TunerPopupSurface({ serviceInfo, tunerState, isBypassEnabled, isBypassPending, onToggleBypass, fullScreen = false, model: tunerModel = 'classic' }: TunerSurfaceProps) {
  const model = buildTunerDisplayModel(serviceInfo, tunerState);
  // The physical display is 1560x720. Compact tuners must remain within 80%
  // of that canvas so the calling view remains visible around the tuner.
  const surfaceSizeClass = fullScreen
    ? 'h-full w-full'
    : 'h-[min(80vh,576px)] w-[min(80vw,1248px)]';
  // Every face renders inside this exact frame. Individual tuner graphics may
  // have their own layout, but never their own popup dimensions or insets.
  const frameSizeClass = 'h-full w-full';
  const frameInsetClass = fullScreen
    ? 'rounded-3xl p-8 md:p-14'
    : 'rounded-3xl p-6 md:p-9';

  if (tunerModel === 'contex' || tunerModel === 'helike') {
    return (
      <div data-tuner-popup-size={fullScreen ? 'fullscreen' : 'compact'} className={`${surfaceSizeClass} flex items-center justify-center overflow-hidden ${fullScreen ? 'p-0' : 'p-4'}`}>
        <div
          data-tuner-popup-frame="true"
          data-tuner-in-tune={model.inTune || undefined}
          className={`relative flex ${frameSizeClass} items-center justify-center overflow-hidden border border-white/10 bg-black/70 text-center shadow-[0_40px_120px_rgba(0,0,0,0.52)] backdrop-blur-2xl transition-[border-color,box-shadow] duration-150 ${frameInsetClass}`}
          style={tunerFrameStyle(model.inTune)}
        >
          {tunerModel === 'contex' ? (
            <ContexTunerModel display={model} isBypassEnabled={isBypassEnabled} isBypassPending={isBypassPending} onToggleBypass={onToggleBypass} />
          ) : (
            <HelikeTunerModel display={model} isBypassEnabled={isBypassEnabled} isBypassPending={isBypassPending} onToggleBypass={onToggleBypass} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div data-tuner-popup-size={fullScreen ? 'fullscreen' : 'compact'} className={`${surfaceSizeClass} flex items-center justify-center overflow-hidden ${fullScreen ? 'p-0' : 'p-4'}`}>
      <div
        data-tuner-popup-frame="true"
        data-tuner-in-tune={model.inTune || undefined}
        className={`relative flex ${frameSizeClass} items-center justify-center overflow-hidden border border-white/10 bg-black/50 text-center shadow-[0_40px_120px_rgba(0,0,0,0.42)] backdrop-blur-2xl transition-[border-color,box-shadow] duration-150 ${frameInsetClass}`}
        style={tunerFrameStyle(model.inTune)}
      >
        <div className="flex items-center justify-center">
          <NoteBypassButton
            noteLabel={model.noteLabel}
            isBypassEnabled={isBypassEnabled}
            isBypassPending={isBypassPending}
            onToggleBypass={onToggleBypass}
          />
        </div>
        <TunerJamDeviationBar
          detected={model.detected}
          inTune={model.inTune}
          hzDeviation={model.hzDeviation}
          targetFrequencyHz={model.targetFrequencyHz}
        />
      </div>
    </div>
  );
}

export function TunerJamInlineSurface({
  serviceInfo,
  tunerState,
  isBypassEnabled,
  isBypassPending,
  onToggleBypass,
  anchorBetweenPresetChips = false,
  model: tunerModel = 'classic',
}: TunerSurfaceProps & { anchorBetweenPresetChips?: boolean }) {
  const model = buildTunerDisplayModel(serviceInfo, tunerState);

  if (tunerModel === 'contex' || tunerModel === 'helike') {
    return (
      <div className="relative h-full w-full overflow-hidden px-5 pt-4 pb-0 md:px-8 md:pt-6 md:pb-0">
        <TunerInlineInTuneBorder inTune={model.inTune} />
        {tunerModel === 'contex' ? (
          <ContexTunerModel display={model} isBypassEnabled={isBypassEnabled} isBypassPending={isBypassPending} onToggleBypass={onToggleBypass} compact />
        ) : (
          <HelikeTunerModel display={model} isBypassEnabled={isBypassEnabled} isBypassPending={isBypassPending} onToggleBypass={onToggleBypass} compact />
        )}
      </div>
    );
  }

  return (
    <div className="relative h-full w-full flex items-center justify-center px-8 pt-8 pb-10">
      <TunerInlineInTuneBorder inTune={model.inTune} />
      <div className="w-full max-w-3xl text-center">
        <div className="flex items-center justify-center">
          <NoteBypassButton
            noteLabel={model.noteLabel}
            isBypassEnabled={isBypassEnabled}
            isBypassPending={isBypassPending}
            onToggleBypass={onToggleBypass}
          />
        </div>
      </div>
      <TunerJamDeviationBar
        detected={model.detected}
        inTune={model.inTune}
        hzDeviation={model.hzDeviation}
        targetFrequencyHz={model.targetFrequencyHz}
        reserveJamPanelActions
        anchorBetweenPresetChips={anchorBetweenPresetChips}
      />
    </div>
  );
}

function TunerInlineInTuneBorder({ inTune }: { inTune: boolean }) {
  if (!inTune) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      data-tuner-in-tune="true"
      className="pointer-events-none absolute inset-0 z-20 rounded-2xl border transition-[border-color,box-shadow] duration-150"
      style={tunerFrameStyle(true)}
    />
  );
}
