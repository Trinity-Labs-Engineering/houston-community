import type { AmpAssetFile } from './houstonApi';

export type ToneFormat = 'nam' | 'ir';
export type ToneScope = 'search' | 'favorited' | 'created' | 'downloaded';
export type ToneGear = 'amp' | 'amp-cab' | 'cab' | 'pedal' | 'outboard' | 'space' | 'experimental';
export type ToneArchitecture = '1' | '2' | 'custom';

export interface ToneAccount {
  connected: boolean;
  configured: boolean;
  reconnectRequired?: boolean;
  user?: { username: string; avatar: string };
  pending?: {
    userCode: string;
    verificationUri: string;
    verificationUriComplete: string;
    expiresAt: number;
    interval: number;
  };
}

export interface Tone {
  id: number;
  title: string;
  creator: string;
  creatorAvatar: string;
  description: string;
  gear: string;
  kind: ToneFormat;
  url: string;
  image: string;
  license: string;
  downloads: number;
  modelCount: number;
}

export interface ToneAssetOrigin {
  toneId: number;
  modelId: number;
  creatorAvatar?: string;
  title: string;
  creator: string;
  url: string;
  license: string;
  image: string;
  gear: string;
}

export interface ToneModel {
  id: number;
  name: string;
  size: string;
  architecture: string | null;
}

export interface Tone3000Client {
  auth: (action: 'status' | 'start' | 'poll' | 'cancel' | 'logout', clientId?: string) => Promise<ToneAccount>;
  search: (params: { query: string; kind: ToneFormat; page: number; scope?: ToneScope; gear?: ToneGear; architecture?: ToneArchitecture }) =>
    Promise<{ tones: Tone[]; page: number; totalPages: number }>;
  models: (params: { toneId: number; page: number; architecture?: ToneArchitecture }) =>
    Promise<{ models: ToneModel[]; page: number; totalPages: number }>;
  download: (toneId: number, modelId: number) => Promise<{ asset: AmpAssetFile }>;
}
