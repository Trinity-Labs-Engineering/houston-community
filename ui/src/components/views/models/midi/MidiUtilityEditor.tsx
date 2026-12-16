import { ArrowLeft, Library, Save } from 'lucide-react';
import { useState } from 'react';
import type { MidiMessageRow } from '../../../../lib/midiMessages';
import { compactMidiMessages } from '../../../../lib/midiMessages';
import { FLAME_THEME_COLOR } from '../../../../lib/themeColorChoices';
import { MidiSendPage } from '../../MidiSendPage';
import { EditorNavigationBar } from '../navigation/EditorNavigationBar';

interface MidiUtilityEditorProps {
  name: string;
  messages: MidiMessageRow[];
  onNameChange: (name: string) => void;
  onMessagesChange: (messages: MidiMessageRow[]) => void;
  onBack: () => void;
  onSave: () => void;
}

export function MidiUtilityEditor({
  name,
  messages,
  onNameChange,
  onMessagesChange,
  onBack,
  onSave,
}: MidiUtilityEditorProps) {
  const [libraryMode, setLibraryMode] = useState(false);
  const trimmedName = name.trim();
  const messageCount = compactMidiMessages(messages).length;
  const canSave = Boolean(trimmedName) && messageCount > 0;

  return (
    <div className="fixed inset-0 z-[340] overflow-hidden bg-[var(--app-surface)] text-white">
      <EditorNavigationBar
        title="Create MIDI Utility"
        leftItems={[{
          key: 'back',
          icon: ArrowLeft,
          label: 'Back',
          onClick: onBack,
          title: 'Back to Utilities',
        }]}
        rightItems={[
          {
            key: 'midi-library',
            icon: Library,
            label: 'MIDI Library Mode',
            quickActionColor: '#ef4444',
            active: libraryMode,
            onClick: () => setLibraryMode((current) => !current),
            title: 'Choose MIDI Functions by Name',
          },
          {
            key: 'save',
            icon: Save,
            label: 'Save MIDI Utility',
            onClick: onSave,
            disabled: !canSave,
            active: canSave,
            title: canSave
              ? 'Save MIDI Utility'
              : 'Enter a name and add at least one complete MIDI message',
          },
        ]}
      />

      <div className="absolute inset-x-0 bottom-0 top-20 flex min-h-0 flex-col gap-5 p-6">
        <label className="block shrink-0">
          <span className="mb-2 block text-sm font-bold tracking-[0.14em] text-white/50">
            Utility Name
          </span>
          <input
            type="text"
            value={name}
            maxLength={64}
            autoFocus
            onChange={(event) => onNameChange(event.target.value)}
            placeholder="e.g. Switch amp channel"
            aria-label="MIDI utility name"
            className="h-16 w-full rounded-2xl border border-white/15 bg-black/40 px-5 text-2xl font-semibold text-white placeholder:text-white/25 focus:border-[#F15025]/65 focus:outline-none focus:ring-2 focus:ring-[#F15025]/20"
          />
        </label>

        <div className="flex min-h-0 flex-1 flex-col">
          <div className="mb-2 flex shrink-0 items-center justify-between gap-4">
            <span className="text-sm font-bold tracking-[0.14em] text-white/50">
              MIDI Commands
            </span>
            <span className="text-sm font-semibold text-white/45">
              {messageCount} complete {messageCount === 1 ? 'message' : 'messages'}
            </span>
          </div>
          <div
            className="min-h-0 flex-1 rounded-2xl border border-white/10 p-3"
            style={{ boxShadow: `inset 0 1px 0 ${FLAME_THEME_COLOR}18` }}
          >
            <MidiSendPage
              messages={messages}
              onMessagesChange={onMessagesChange}
              libraryMode={libraryMode}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
