export type ToneLibraryKind = 'nam' | 'ir' | 'recordings';

export interface ToneLibraryEntry {
  category: 'data' | 'imports' | 'recordings';
  path: string;
  name: string;
  kind: 'file' | 'recording';
  group?: string;
  addedAt?: string;
  modifiedAt: string;
  manageable?: boolean;
  presetUsages?: { name: string }[];
}

export interface ToneLibraryUsb {
  mode: string;
  installed: boolean;
  available: boolean;
  localMounted: boolean;
  message: string;
}

async function request<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/tone-library/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Houston-Tone-Library': '1', ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
    signal,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.ok === false) {
    throw new Error(payload?.message || 'Tone Library storage is unavailable.');
  }
  return payload;
}

export const readToneLibrary = (kind: ToneLibraryKind, signal?: AbortSignal) =>
  request<{ entries: ToneLibraryEntry[]; usb: ToneLibraryUsb }>(kind + '/list', undefined, signal);

export const changeToneLibrary = (kind: ToneLibraryKind, action: 'rename' | 'delete', body: object) =>
  request<{ ok: boolean }>(kind + '/' + action, body);

export const transferToneLibrary = (enabled: boolean) =>
  request<{ usb: ToneLibraryUsb }>('usb/' + (enabled ? 'enable' : 'disable'), {});
