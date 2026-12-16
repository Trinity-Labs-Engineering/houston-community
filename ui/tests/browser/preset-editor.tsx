import { createRoot } from 'react-dom/client';
import { useState, type ComponentProps } from 'react';
import { OnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { MixerPage } from '../../src/components/views/MixerPage';
import { PresetEditor } from '../../src/components/views/PresetEditor';
import { DEFAULT_APP_THEME, applyAppTheme } from '../../src/lib/appTheme';
import '../../src/index.css';

// Browser tests supply a recording API before this module mounts. Never fall
// through to the real instrument when a fixture is missing.
window.WebSocket = class { constructor() { throw new Error('Editor tests must mock Houston'); } } as unknown as typeof WebSocket;
applyAppTheme(DEFAULT_APP_THEME);

function EditorHarness() {
  const [midiOpen, setMidiOpen] = useState(false);
  const [mixer, setMixer] = useState<ComponentProps<typeof MixerPage> | null>(null);
  const startBlank = new URLSearchParams(location.search).has('template');
  const bank = new URLSearchParams(location.search).has('bank');
  return <>
    <PresetEditor presetPath={startBlank ? undefined : '/presets/integration.json'} startBlank={startBlank} theme={DEFAULT_APP_THEME}
      onBack={() => {}} onNavigateToPedalboard={() => {}} onTunerToggle={() => {}} onMixerToggle={() => {}} onMixerOpen={setMixer}
      isMidiPageOpen={midiOpen} onMidiToggle={() => setMidiOpen((current) => !current)}
      midiInChannel={1} midiInMode="off" midiMapEntries={[]}
      onMidiInChannelChange={() => {}} onMidiInModeChange={() => {}} />
    {bank && <OnScreenKeyboard squareOverlay />}
    {mixer && <div className="fixed inset-0 z-[150]"><MixerPage {...mixer}
      loadPersistedState={false} persistRuntimeState={false} onClose={() => setMixer(null)} /></div>}
  </>;
}

createRoot(document.getElementById('root')!).render(<EditorHarness />);
