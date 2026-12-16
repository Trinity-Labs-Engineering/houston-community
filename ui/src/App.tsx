/**
 * Overview: This file defines part of the App.tsx module used by the app UI/runtime.
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import { useLeftEdgeBackGesture } from './lib/useLeftEdgeBackGesture';
import { UpdateStatusProvider } from './lib/deviceUpdates';
import { AppShell } from './components/views/models/AppShell';
import { startHoustonRuntimeHeartbeat } from './lib/runtimeRecovery';
import { startBrowserPerformanceTelemetry } from './lib/performanceTelemetry';
import { CpuTemperatureWatchdog } from './components/views/models/CpuTemperatureWatchdog';

import { CaptureProvider, useCaptureController } from './lib/useCaptureController';

const NamImportDestinationMonitor = lazy(() => import('./components/views/models/virtual-stack/NamImportDestinationPrompt').then(module => ({ default: module.NamImportDestinationMonitor })));

/**
 * Render the root React application component.
 */
export default function App() {
  return <CaptureProvider><HoustonApp /></CaptureProvider>;
}

function HoustonApp() {
  const capture = useCaptureController();
  useLeftEdgeBackGesture();
  useEffect(() => startHoustonRuntimeHeartbeat(true), []);
  useEffect(() => startBrowserPerformanceTelemetry(), []);
  const [backgroundReady, setBackgroundReady] = useState(false);
  useEffect(() => {
    console.info('[startup]', new Date().toISOString(), 'App mounted', performance.now());
    const timer = window.setTimeout(() => setBackgroundReady(true), 5000);
    return () => window.clearTimeout(timer);
  }, []);
  // Render the UI tree for the current state and props.
  return (
    <CpuTemperatureWatchdog>
      <UpdateStatusProvider><AppShell /></UpdateStatusProvider>
      {backgroundReady && !capture?.locked && <Suspense fallback={null}><NamImportDestinationMonitor /></Suspense>}
    </CpuTemperatureWatchdog>
  );
}
