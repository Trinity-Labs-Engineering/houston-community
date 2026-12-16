import { OnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { HomePowerControls } from '../../src/components/views/models/manager/HomePowerControls';
import { SettingsScreen } from '../../src/components/views/models/manager/SettingsScreen';
import { SETTINGS_HOME_PRESENTATION, type SettingsNavPanel } from '../../src/components/views/models/manager/settingsHomePresentation';
import { DEFAULT_TUNER_PREFERENCES, type TunerPreferences } from '../../src/lib/tunerPreferences';
import { defaultFootswitchConfig, type FootswitchConfig } from '../../src/lib/footswitchConfig';
import { defaultLedConfig, type LedConfig } from '../../src/lib/ledConfig';
import type { ExpressionRuntimeEvent } from '../../src/lib/houstonApi';
import '../../src/index.css';

const query = new URLSearchParams(location.search);
const requestedPanel = query.get('slide');
const initialPanel = requestedPanel === 'preferences' || requestedPanel === 'footswitch' || requestedPanel === 'expression' || requestedPanel === 'tone3000'
  ? requestedPanel
  : 'home';
const calls: Array<{ method: string; args: unknown[] }> = [];
let brightness = 65;
const record = (method: string, ...args: unknown[]) => { calls.push({ method, args }); };
const unsubscribe = () => () => {};
const expressionListeners = new Set<(event: ExpressionRuntimeEvent) => void>();
const emitExpression = (pedal: 1 | 2, value: number) => expressionListeners.forEach(listener => listener({ pedal, value } as ExpressionRuntimeEvent));

// Every API entry terminates in this fixture. No request can reach pedal hardware.
(window as any).__houstonApiState = { apiPromise: Promise.resolve({
  tone3000: { auth: async () => ({ connected: false, configured: true }) },
  getBrightness: async () => ({ ok: true, brightness }),
  setBrightness: async (next: number) => {
    record('setBrightness', next);
    brightness = next;
    return { ok: true, brightness };
  },
  expressionCalibration: async (pedal: number, action: string) => {
    record("calibration", pedal, action);
    return { raw: 116, corrected: 127, low: 0, high: 127, heel: 0, toe: 116 };
  },
  subscribeExpressionEvents: (listener: (event: ExpressionRuntimeEvent) => void) => {
    expressionListeners.add(listener);
    return () => expressionListeners.delete(listener);
  },
  subscribeFootswitchEvents: unsubscribe,
  subscribeMidiEvents: unsubscribe,
  getSystemActionStatus: async () => ({ ok: true, state: 'idle', isRunning: false }),
  runSystemAction: async (action: string) => { record('runSystemAction', action); return { ok: true, action, state: 'idle', isRunning: false }; },
  shutdownApplication: async () => { record('shutdownApplication'); return { ok: true }; },
}) };

window.WebSocket = class { constructor() { throw new Error('Settings fixture never connects to hardware'); } } as any;

function SettingsHarness() {
  const [active, setActive] = useState<SettingsNavPanel>(initialPanel);
  const [navbarActionsTarget, setNavbarActionsTarget] = useState<HTMLDivElement | null>(null);
  const [tuner, setTuner] = useState(DEFAULT_TUNER_PREFERENCES);
  const [footswitch, setFootswitch] = useState(defaultFootswitchConfig);
  const [led, setLed] = useState(defaultLedConfig);
  const changeTuner = (value: TunerPreferences) => { record('tuner', value); setTuner(value); };
  const changeFootswitch = (value: FootswitchConfig) => { record('footswitch', value); setFootswitch(value); };
  const changeLed = (value: LedConfig) => { record('led', value); setLed(value); };
  (window as any).__settingsHarness = { calls, active, tuner, footswitch, led, emitExpression };
  const title = active === 'home' ? 'Settings' : SETTINGS_HOME_PRESENTATION[active].title;
  return <>
    {query.has('keyboard') && <OnScreenKeyboard />}
    <header className="relative grid place-items-center" style={{ height: 96, background: 'var(--app-topbar)' }}>
      <h1 style={{ margin: 0, fontSize: 30 }}>{title}</h1>
      {active === 'home' && <div ref={setNavbarActionsTarget} role="group" aria-label="Power" className="absolute inset-y-0 right-3 flex items-center" />}
    </header>
    <HomePowerControls navbarActionsTarget={navbarActionsTarget} />
    <main style={{ width: '100vw', height: 'calc(100vh - 96px)', paddingBottom: 'var(--osk-safe-area, 0px)', boxSizing: 'border-box' }}>
      <SettingsScreen activePanel={active} onSelectPanel={setActive}
        tunerPreferences={tuner} onTunerPreferencesChange={changeTuner}
        footswitchConfig={footswitch} onFootswitchConfigChange={changeFootswitch}
        ledConfig={led} onLedConfigChange={changeLed}
        onOpenMidiSettings={() => record('openMidiSettings')} />
    </main>
  </>;
}
createRoot(document.getElementById('root')!).render(<SettingsHarness />);
