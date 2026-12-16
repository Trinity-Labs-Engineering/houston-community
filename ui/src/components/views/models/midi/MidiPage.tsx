import type { ReactNode } from 'react';
import { ArrowLeft, Music, Settings } from 'lucide-react';
import { EditorNavigationBar, type EditorNavigationBarItem } from '../navigation/EditorNavigationBar';

export interface MidiPageNavigation {
  onBack: () => void;
  onSettings?: () => void;
  onJam?: () => void;
  roundedTopCorners?: boolean;
}
export function MidiPage({ title, onBack, onSettings, onJam, roundedTopCorners = false, actions = [], children }: MidiPageNavigation & {
  title: string; actions?: EditorNavigationBarItem[]; children: ReactNode;
}) {
  return <div className="fixed inset-0 z-[110] flex flex-col bg-[var(--app-surface)] text-white" style={{ paddingBottom: 'var(--osk-safe-area, 0px)' }}>
    <EditorNavigationBar title={title} roundedTopCorners={roundedTopCorners} leftItems={[
      { key: 'back', icon: ArrowLeft, label: 'Back', onClick: onBack },
      ...(onSettings ? [{ key: 'settings', icon: Settings, label: 'Settings', onClick: onSettings }] : []),
      ...(onJam ? [{ key: 'jam', icon: Music, label: 'Jam', onClick: onJam }] : []),
    ]} rightItems={actions} />
    <div className="mt-20 min-h-0 flex-1 overflow-auto p-3">{children}</div>
  </div>;
}
export const midiInputClass = 'w-full min-w-0 rounded-xl border border-white/20 bg-[#252525] px-3 py-3 text-lg text-white focus:outline-none focus:ring-2 focus:ring-[#F15025]';
export const midiButtonClass = 'flex min-h-12 items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-lg hover:bg-white/10 disabled:opacity-35';
