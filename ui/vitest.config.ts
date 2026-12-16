import react from '@vitejs/plugin-react-swc';
import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@project': path.resolve(__dirname, './src'),
      '@plugins': path.resolve(__dirname, './src/plugins'),
      '@pytarix': path.resolve(__dirname, '../models/objects/base/lib/pytarix/models'),
      '@artemis-os/on-screen-keyboard': path.resolve(__dirname, '../../onscreen-keyboard/src/index.ts'),
      '@artemis-os/waveforms': path.resolve(__dirname, '../../waveforms/src/index.ts'),
    },
    dedupe: ['react', 'react-dom'],
  },
  // Vitest runs its own Vite server. Include the artwork imported by Jam help.
  server: { fs: { allow: [__dirname, path.resolve(__dirname, '../../../release-note-images'),
    path.resolve(__dirname, '../../i18n'), path.resolve(__dirname, '../../onscreen-keyboard'),
    path.resolve(__dirname, '../../waveforms'), path.resolve(__dirname, '../../launchpad/ui/src'),
    path.resolve(__dirname, '../models/objects/base/lib')] } },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    setupFiles: ['./tests/setup.ts'],
    clearMocks: true,
    restoreMocks: true,
  },
});
