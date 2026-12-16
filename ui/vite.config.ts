import ts from 'typescript';
import { localize } from '../../i18n/localize.mjs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

function resolvePackage(packageName: string): string {
  return path.resolve(__dirname, 'node_modules', packageName);
}

function stripVersionedPackageImports() {
  return {
    name: 'strip-versioned-package-imports',
    enforce: 'pre' as const,
    async resolveId(source: string, importer: string | undefined) {
      if (
        source.startsWith('.') ||
        source.startsWith('/') ||
        source.startsWith('virtual:') ||
        source.includes('\0')
      ) {
        return null;
      }

      const normalised = source.replace(/@(\d+\.[\dA-Za-z.+-]*)$/, '');
      if (normalised === source) {
        return null;
      }

      return this.resolve(normalised, importer, { skipSelf: true });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [localize(ts), stripVersionedPackageImports(), react(), tailwindcss()],
  resolve: {
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.json'],
    alias: {
      '@artemis-i18n': path.resolve(__dirname, '../../i18n/index.ts'),
      '@': path.resolve(__dirname, './src'),
      '@project': path.resolve(__dirname, './src'),
      '@plugins': path.resolve(__dirname, './src/plugins'),
      '@pytarix': path.resolve(__dirname, '../models/objects/base/lib/pytarix/models'),
      '@artemis-os/on-screen-keyboard': path.resolve(__dirname, '../../onscreen-keyboard/src/index.ts'),
      '@artemis-os/waveforms': path.resolve(__dirname, '../../waveforms/src/index.ts'),
      'lucide-react': resolvePackage('lucide-react'),
      clsx: resolvePackage('clsx'),
      'tailwind-merge': resolvePackage('tailwind-merge'),
      'class-variance-authority': resolvePackage('class-variance-authority'),
      '@radix-ui/react-slot': resolvePackage('@radix-ui/react-slot'),
      '@radix-ui/react-select': resolvePackage('@radix-ui/react-select'),
      '@radix-ui/react-dialog': resolvePackage('@radix-ui/react-dialog'),
      '@radix-ui/react-alert-dialog': resolvePackage('@radix-ui/react-alert-dialog'),
    },
    dedupe: ['react', 'react-dom'],
    preserveSymlinks: true,
  },
  server: {
    fs: {
      allow: [
        path.resolve(__dirname, '../../i18n'),
        path.resolve(__dirname, '../../../release-note-images'),
        path.resolve(__dirname, '../../launchpad/ui/src'),
        path.resolve(__dirname),
        path.resolve(__dirname, './src'),
        path.resolve(__dirname, '../../onscreen-keyboard'),
        path.resolve(__dirname, '../../waveforms'),
        path.resolve(__dirname, '../models/objects/base/lib/pytarix/models'),
        path.resolve(__dirname, '../models/objects/base/lib/fw_states'),
      ],
    },
  },
  build: {
    outDir: 'dist',
    target: 'esnext',
    sourcemap: process.env.HOUSTON_SMOKE_TRACE === '1',
  },
});
