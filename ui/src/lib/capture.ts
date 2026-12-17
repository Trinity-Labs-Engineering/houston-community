import type { AmpAssetFile } from './houstonApi';

export const modulationProfiles = [
  { id: 'quick', name: 'Quick', time: '0:43', phases: 256, taps: 512 },
  { id: 'detail', name: 'Detail', time: '1:45', phases: 1024, taps: 1536 },
  { id: 'dense', name: 'Dense', time: '3:43', phases: 4096, taps: 1024 },
  { id: 'denser', name: 'Denser', time: '6:37', phases: 4096, taps: 2048 },
  { id: 'long', name: 'Long', time: '12:27', phases: 4096, taps: 4096 },
] as const;

export type ModulationProfile = typeof modulationProfiles[number]['id'];
export function modulationProfileName(id: string) {
  return modulationProfiles.find(profile => profile.id === id)?.name ?? id.toUpperCase();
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
  duration?: number;
  detail?: string;
  bankPath?: string;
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
  jobs: CaptureJob[];
  unread: number;
  locked: boolean;
  message?: string;
}

export interface CaptureLevels { sendDb: number; returnDb: number }
export type CaptureGear = 'amp-cab' | 'amp' | 'cab' | 'pedal' | 'outboard' | 'experimental';
export type CaptureStart = ({ kind: 'ltvir'; profile: ModulationProfile } & CaptureLevels) | CapturePack | ({ deferTraining: true; gear: CaptureGear } & CaptureLevels);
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
