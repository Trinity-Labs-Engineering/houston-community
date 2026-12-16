import type { AmpAssetFile } from './houstonApi';

export interface CaptureJob {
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
export type CaptureStart = CapturePack | ({ deferTraining: true; gear: CaptureGear } & CaptureLevels);
export type CapturePack = ({ toneId: number } | { packName: string }) & Partial<CaptureLevels> & { maxEpochs?: number };

export interface CaptureClient {
  status(): Promise<CaptureState>;
  start(name: string, loops: number[], pack?: CaptureStart): Promise<CaptureState>;
  train(id: string, name: string, pack: CapturePack): Promise<CaptureState>;
  retry(id: string): Promise<CaptureState>;
  remove(id: string): Promise<CaptureState>;
  cancel(id: string): Promise<CaptureState>;
  preview(loops: number[], input: number, levels: CaptureLevels): Promise<{ id: string }>;
  compare(id: string, source: 'gear' | 'model', input: number, levels: CaptureLevels): Promise<{ id: string }>;
  previewTick(id: string, levels: CaptureLevels & { compare?: 'gear' | 'model'; modelTrim?: number }): Promise<{ peakDb: number | null; source?: 'gear' | 'model' | null }>;
  endPreview(id: string): Promise<unknown>;
  seen(ids: string[]): Promise<CaptureState>;
  download(id: string): Promise<{ asset: AmpAssetFile; newlyInstalled: boolean }>;
}
