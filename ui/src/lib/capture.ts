import type { AmpAssetFile } from './houstonApi';

// Seconds. Include slow pilot schedules, up to four level checks, routing,
// worker startup and the paired reel. Budget for Enhanced even on Standard.
const pairedSeconds = 157;
const setupSeconds = 60;
export function captureMinutes(recording: number, enhancedFit: number) {
  return Math.ceil((recording + pairedSeconds + setupSeconds + enhancedFit) / 60);
}

// Two-speed Detail may need a second search over compressed basis filters.
// Allow four minutes for that CPU fit in addition to its own probe.
const rotaryMinutes = captureMinutes(112, 240);
export const modulationProfiles = [
  { id: 'fast', name: 'Fast', minutes: captureMinutes(90, 45), phases: 256, taps: 1536, hint: 'Quick check' },
  { id: 'detail', name: 'Detail', minutes: captureMinutes(135, 65), phases: 1024, taps: 1536, hint: `General use · Rotary ${rotaryMinutes} min` },
  { id: 'extended', name: 'Extended', minutes: captureMinutes(250, 105), phases: 1024, taps: 4096, hint: 'Longer modulation tails' },
] as const;

export const modulationFits = [
  { id: 'standard', name: 'Standard', hint: 'Short recording · Fit on Artemis' },
  { id: 'enhanced', name: 'Enhanced', hint: 'Fit with bass and guitar on Artemis' },
  { id: 'refined', name: 'Refined', hint: 'Save audio for desktop training' },
] as const;
export type FitMode = typeof modulationFits[number]['id'];

// Older jobs retain their original measurement names in My Captures.
const previousProfiles = new Map([
  ['quick', 'Quick'], ['dense', 'Dense'], ['denser', 'Denser'], ['long', 'Long'],
]);

export type ModulationProfile = typeof modulationProfiles[number]['id'];
export function modulationProfileName(id: string) {
  return modulationProfiles.find(profile => profile.id === id)?.name ?? previousProfiles.get(id) ?? id.toUpperCase();
}
/** LTVIR reports 10 log10(error energy / reference energy). */
export function modulationError(db?: number): string {
  if (db === undefined || !Number.isFinite(db)) return '—';
  const ratio = Math.min(1, 10 ** (db / 10));
  return ratio < 0.00001 ? '<0.00001' : ratio.toFixed(5);
}

export interface CaptureJob {
  kind?: 'nam' | 'ltvir';
  stage?: 'scheduling' | 'levels' | 'calibrating' | 'detecting' | 'measuring' | 'fitting';
  profile?: string;
  fitMode?: FitMode;
  fitResult?: 'standard' | 'enhanced' | 'desktop';
  duration?: number;
  detail?: string;
  bankPath?: string;
  linkRestriction?: string;
  hz?: number;
  noiseDb?: number;
  guitarDb?: number;
  id: string;
  name: string;
  loops: number[];
  status: 'preparing' | 'recorded' | 'recording' | 'uploading' | 'training' | 'ready' | 'failed' | 'cancelled';
  createdAt: number;
  unread: boolean;
  gear?: CaptureGear;
  packName?: string;
  toneId?: number;
  needsDetails?: boolean;
  trainingError?: string;
  sendDb?: number;
  returnDb?: number;
  toneUrl?: string;
  elapsed?: number;
  peakDb?: number;
  cancelling?: boolean;
  error?: string;
  downloaded?: boolean;
  statusText?: string;
  epochs?: number;
  maxEpochs?: number;
  esrs?: { esr: number; max_value: number }[];
}

export interface CaptureState {
  dualLoops?: string[];
  jobs: CaptureJob[];
  unread: number;
  locked: boolean;
  message?: string;
}

export interface CaptureLevels { sendDb: number; returnDb: number }
export type CaptureGear = 'amp-cab' | 'amp' | 'cab' | 'pedal' | 'outboard' | 'experimental';
export type CaptureStart = ({ kind: 'ltvir'; profile: ModulationProfile; fitMode?: FitMode } & CaptureLevels) | CapturePack | ({ deferTraining: true; gear: CaptureGear } & CaptureLevels);
export type CapturePack = ({ toneId: number } | { packName: string }) & Partial<CaptureLevels> & { maxEpochs?: number };

export interface CaptureClient {
  status(): Promise<CaptureState>;
  start(name: string, loops: number[], pack?: CaptureStart): Promise<CaptureState>;
  train(id: string, name: string, pack: CapturePack): Promise<CaptureState>;
  retry(id: string): Promise<CaptureState>;
  rename(id: string, name: string): Promise<CaptureState>;
  remove(id: string): Promise<CaptureState>;
  cancel(id: string): Promise<CaptureState>;
  preview(loops: number[], input: number, levels: CaptureLevels): Promise<{ id: string }>;
  compare(id: string, source: 'gear' | 'model', input: number, levels: CaptureLevels & { clips?: boolean }): Promise<{ id: string }>;
  previewTick(id: string, levels: CaptureLevels & { compare?: 'gear' | 'model'; modelTrim?: number }): Promise<{ peakDb: number | null; source?: 'gear' | 'model' | null }>;
  endPreview(id: string): Promise<unknown>;
  seen(ids: string[]): Promise<CaptureState>;
  download(id: string): Promise<{ asset: AmpAssetFile; newlyInstalled: boolean }>;
}
