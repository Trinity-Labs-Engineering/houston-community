/**
 * Overview: This file defines part of the web_runtime/src/main.tsx module used by the app UI/runtime.
 */
import { lazy, Profiler, Suspense, type ProfilerOnRenderCallback } from 'react';
import { createRoot } from 'react-dom/client';
import { OnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { initialiseDevicePalette } from './lib/colorPalettes';
import { StartupGate, StartupLoading } from './components/StartupGate';
import { ReleaseAnnouncement } from './components/views/models/ReleaseAnnouncement';
import { RootErrorBoundary } from './components/RootErrorBoundary';
import { recordReactCommit } from './lib/performanceTelemetry';

// The playground never mounts AppShell or firmware hooks; it keeps its own UI heartbeat.
const App = lazy(async () => {
  await initialiseDevicePalette();
  return new URLSearchParams(window.location.search).get('mode') === 'prototype'
  ? import('./components/views/PrototypePresetEditor')
  : import('./App');
});

console.info('[startup]', new Date().toISOString(), 'UI entry', performance.now());

// Keep the runtime in its reduced-cost interaction mode for maximum responsiveness.
document.documentElement.classList.add('touch-optimised');

const recordRootCommit: ProfilerOnRenderCallback = (
  _id,
  _phase,
  actualDuration,
) => recordReactCommit(actualDuration);

// Mount the React app and keep the touch keyboard overlay available globally.
createRoot(document.getElementById('root')!).render(
  <RootErrorBoundary>
    <Profiler id="houston-root" onRender={recordRootCommit}>
      {/* Main application routes and views are rendered here. */}
      {new URLSearchParams(window.location.search).get('mode') !== 'prototype' && <ReleaseAnnouncement />}
      <StartupGate>
        <Suspense fallback={<StartupLoading message="Loading Houston Interface" detail="Preparing Controls…" />}>
          <App />
        </Suspense>
      </StartupGate>
      {/* Keyboard overlay attaches to focused inputs across the entire app. */}
      <OnScreenKeyboard squareOverlay />
    </Profiler>
  </RootErrorBoundary>,
);
