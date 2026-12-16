import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { vi } from 'vitest';

// Exercise the real SVG IDs and geometry without decoding embedded photographs
// in jsdom. Browser tests load the complete, unchanged SVG files.
export function mockAmpSvgFetch() {
  const original = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (!url.includes('/amp-assemblies/') || !url.includes('.svg')) return original(input, init);
    const path = new URL(url, 'http://localhost').pathname;
    const markup = readFileSync(resolve(process.cwd(), `.${decodeURIComponent(path)}`), 'utf8')
      .replace(/((?:href|xlink:href)=")[^"]*data:image\/[^\"]+("?)/g, '$1$2');
    return { ok: true, text: async () => markup } as Response;
  });
}
