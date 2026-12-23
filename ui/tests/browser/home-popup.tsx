import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { HomePopup } from '../../src/components/views/models/HomePopup';
import { applyAppTheme, DEFAULT_APP_THEME } from '../../src/lib/appTheme';
import '../../src/index.css';

applyAppTheme(new URLSearchParams(location.search).has('light') ? {
  ...DEFAULT_APP_THEME, surfaceColor: '#f5f3ed', highlightColor: '#3866ac',
} : DEFAULT_APP_THEME);
// This isolated fixture never calls real device power commands.
(window as any).__houstonApiState = { apiPromise: Promise.resolve({
  getBrightness: async () => ({ ok: true, brightness: (window as any).__brightness ?? 65 }),
  setBrightness: async (brightness: number) => {
    (window as any).__brightness = brightness;
    return { ok: true, brightness };
  },
  runSystemAction: async (action: string) => {
    (window as any).__powerActions = [...((window as any).__powerActions ?? []), action];
    return { ok: true, isRunning: true };
  },
}) };
function Harness() {
  const [destination, setDestination] = useState('Current screen');
  return <main style={{ height: '100vh', background: 'var(--app-surface)', color: 'var(--app-text-primary)' }}>
    <button onClick={() => window.dispatchEvent(new Event('houston:home-button'))}>Physical power press</button>
    <p role="status">{destination}</p>
    <HomePopup onNavigate={setDestination} confirmNavigation={new URLSearchParams(location.search).has('confirm')} />
  </main>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
