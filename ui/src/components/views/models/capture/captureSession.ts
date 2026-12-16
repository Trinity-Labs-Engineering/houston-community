import { createContext, useContext } from 'react';
import { connectHoustonApi } from '../../../../lib/houstonApi';
import type { CaptureClient } from '../../../../lib/capture';
import type { Tone3000Client } from '../../../../lib/tone3000';

export interface CaptureServices {
  capture: CaptureClient;
  tone3000: Tone3000Client;
}

// Test sessions substitute both services at the boundary, including sign-in and downloads.
export const CaptureConnection = createContext<() => Promise<CaptureServices | null>>(connectHoustonApi);
export const useCaptureConnection = () => useContext(CaptureConnection);
