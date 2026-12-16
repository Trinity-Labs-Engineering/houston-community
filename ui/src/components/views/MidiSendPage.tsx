/**
 * Ordered CC/PC editing, named library functions, and immediate per-message testing.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { ArrowRight, GripVertical, Plus, Trash2 } from 'lucide-react';
import './models/midi/midi.css';
import {
  markBrowserInteractionEnd,
  markBrowserInteractionStart,
} from '../../lib/performanceTelemetry';

import { connectHoustonApi } from '../../lib/houstonApi';
import { loadMyPedalboardState, loadMyPedalboardStateFromApi } from '../../lib/myPedalboardStorage';
import { MIDI_DEVICES_CHANGED, MIDI_LIBRARY_CHANGED, midiValueOptions, midiValueLabel, type MidiLibraryDevice, type LinkedMidiDevice } from '../../lib/midiLibrary';
import { emptyMidiMessage as createEmptyMessageRow, normaliseMidiMessages as withMinimumMessageRows, compactMidiMessages, type MidiMessageRow } from '../../lib/midiMessages';
import { MidiNumberInput } from './MidiNumberInput';
import { MidiMessageSelect } from './MidiMessageSelect';

const MESSAGE_DRAG_HYSTERESIS_PX = 6;
const MESSAGE_DRAG_THRESHOLD_PX = 4;
function moveMessageRow(messages: MidiMessageRow[], fromIndex: number, toIndex: number): MidiMessageRow[] {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= messages.length || toIndex >= messages.length) {
    return messages;
  }

  const nextMessages = [...messages];
  const [movedMessage] = nextMessages.splice(fromIndex, 1);
  nextMessages.splice(toIndex, 0, movedMessage);
  return nextMessages;
}

interface MessageRowRect {
  index: number;
  midpoint: number;
}

interface MessageDragSession {
  interactionId: string;
  pointerId: number;
  sourceIndex: number;
  targetIndex: number;
  startX: number;
  startY: number;
  latestX: number;
  latestY: number;
  moved: boolean;
  frame: number | null;
  handle: HTMLButtonElement;
  rows: MessageRowRect[];
  messages: MidiMessageRow[];
}

let midiPointerInteractionSequence = 0;

function nextMidiPointerInteractionId(): string {
  midiPointerInteractionSequence += 1;
  return `midi-dnd-${Date.now()}-${midiPointerInteractionSequence}`;
}

function rawMessageTarget(rows: MessageRowRect[], clientY: number): number {
  if (rows.length === 0) {
    return -1;
  }
  const match = rows.find((row) => clientY < row.midpoint);
  return match?.index ?? rows[rows.length - 1].index;
}

function messageTargetWithHysteresis(
  rows: MessageRowRect[],
  clientY: number,
  currentIndex: number,
): number {
  const candidate = rawMessageTarget(rows, clientY);
  if (candidate < 0 || candidate === currentIndex) {
    return candidate < 0 ? currentIndex : candidate;
  }

  if (candidate > currentIndex) {
    const currentRow = rows.find((row) => row.index === currentIndex);
    if (currentRow && clientY < currentRow.midpoint + MESSAGE_DRAG_HYSTERESIS_PX) {
      return currentIndex;
    }
  } else {
    const previousRow = rows.find((row) => row.index === currentIndex - 1);
    if (previousRow && clientY > previousRow.midpoint - MESSAGE_DRAG_HYSTERESIS_PX) {
      return currentIndex;
    }
  }
  return candidate;
}

interface MidiSendPageProps {
  messages?: MidiMessageRow[];
  onMessagesChange?: (messages: MidiMessageRow[]) => void;
  libraryMode?: boolean;
}
export function MidiSendPage({ messages, onMessagesChange, libraryMode = false }: MidiSendPageProps) {
  const [localMessages, setLocalMessages] = useState<MidiMessageRow[]>(() => withMinimumMessageRows([]));
  const [draggedMessageIndex, setDraggedMessageIndex] = useState<number | null>(null);
  const [dropTargetMessageIndex, setDropTargetMessageIndex] = useState<number | null>(null);
  const [tapSourceMessageIndex, setTapSourceMessageIndex] = useState<number | null>(null);
  const messageRowsRef = useRef(new Map<number, HTMLDivElement>());
  const addedMessageIndexRef = useRef<number | null>(null);
  const messageDragRef = useRef<MessageDragSession | null>(null);
  const messageDragGhostRef = useRef<HTMLDivElement | null>(null);
  const suppressHandleClickRef = useRef(false);

  const [devices, setDevices] = useState<LinkedMidiDevice[]>(() => loadMyPedalboardState()?.midiDevices ?? []);
  const [library, setLibrary] = useState<Record<string, MidiLibraryDevice>>({});
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  useEffect(() => {
    let live = true;
    const reload = async () => {
      const board = await loadMyPedalboardStateFromApi();
      if (!live) return;
      const linked = board?.midiDevices ?? loadMyPedalboardState()?.midiDevices ?? [];
      setDevices(linked);
      try {
        const api = await connectHoustonApi();
        const entries = await Promise.all([...new Set(linked.map((device) => device.libraryId).filter(Boolean))].map(async (id) => {
          const response = await api.getMidiLibraryDevice(id!);
          if (!response.ok || !response.midiDevice) throw new Error(response.error || 'Could not load device functions');
          return [id!, response.midiDevice] as const;
        }));
        if (live) { setLibrary(Object.fromEntries(entries)); setError(''); }
      } catch (reason) { if (live) setError(String(reason)); }
    };
    void reload();
    window.addEventListener(MIDI_DEVICES_CHANGED, reload); window.addEventListener(MIDI_LIBRARY_CHANGED, reload);
    return () => { live = false; window.removeEventListener(MIDI_DEVICES_CHANGED, reload); window.removeEventListener(MIDI_LIBRARY_CHANGED, reload); };
  }, []);
  const testMessage = async (message: MidiMessageRow, index: number) => {
    if (sending) return;
    setSending(true); setStatus(''); setError('');
    try {
      const response = await (await connectHoustonApi()).sendPresetMidi({ midi: { midi_out: compactMidiMessages([message]) } }, 'midi-test');
      if (!response.ok || response.midi?.skipped) throw new Error(response.error || String(response.midi?.reason || 'Message was not sent'));
      setStatus(response.midi?.dryRun ? `Message ${index + 1} validated (hardware dry run)` : `Sent message ${index + 1}`);
    } catch (reason) { setError(String(reason)); }
    finally { setSending(false); }
  };
  const assignedLibraryDevices = devices.filter((device) => device.port === 'din');
  const resolvedMessages = withMinimumMessageRows(messages ?? localMessages);
  useLayoutEffect(() => {
    const index = addedMessageIndexRef.current;
    if (index === null) return;
    const row = messageRowsRef.current.get(index);
    if (!row) return;
    addedMessageIndexRef.current = null;
    row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [resolvedMessages.length]);
  const updateMessages = (nextMessages: MidiMessageRow[]) => {
    setStatus('');
    const normalisedMessages = withMinimumMessageRows(nextMessages);
    onMessagesChange?.(normalisedMessages);
    if (!onMessagesChange) {
      setLocalMessages(normalisedMessages);
    }

  };

  const paintMessageDragFrame = useCallback(() => {
    const session = messageDragRef.current;
    if (!session) {
      return;
    }
    session.frame = null;

    const nextTarget = messageTargetWithHysteresis(session.rows, session.latestY, session.targetIndex);
    if (nextTarget !== session.targetIndex) {
      session.targetIndex = nextTarget;
      setDropTargetMessageIndex(nextTarget);
    }

    if (messageDragGhostRef.current) {
      messageDragGhostRef.current.style.transform = `translate3d(${session.latestX + 14}px, ${session.latestY + 14}px, 0)`;
    }
  }, []);

  const cancelMessageDrag = useCallback(() => {
    const session = messageDragRef.current;
    if (!session) {
      return;
    }
    messageDragRef.current = null;
    if (session.frame !== null) {
      cancelAnimationFrame(session.frame);
    }
    suppressHandleClickRef.current = session.moved;
    try {
      if (session.handle.hasPointerCapture(session.pointerId)) {
        session.handle.releasePointerCapture(session.pointerId);
      }
    } catch {
      // Capture may already be gone after cancellation or navigation.
    }
    setDraggedMessageIndex(null);
    setDropTargetMessageIndex(null);
    markBrowserInteractionEnd(session.interactionId, 'cancel');
  }, []);

  const finishMessageDrag = (pointerId: number) => {
    const session = messageDragRef.current;
    if (!session || session.pointerId !== pointerId) {
      return;
    }
    if (session.frame !== null) {
      cancelAnimationFrame(session.frame);
      session.frame = null;
    }
    session.targetIndex = messageTargetWithHysteresis(session.rows, session.latestY, session.targetIndex);
    messageDragRef.current = null;
    suppressHandleClickRef.current = session.moved;
    try {
      if (session.handle.hasPointerCapture(session.pointerId)) {
        session.handle.releasePointerCapture(session.pointerId);
      }
    } catch {
      // Capture may already be gone after pointer-up.
    }
    setDraggedMessageIndex(null);
    setDropTargetMessageIndex(null);

    const committed = session.moved && session.sourceIndex !== session.targetIndex;
    if (committed) {
      setTapSourceMessageIndex(null);
      updateMessages(moveMessageRow(session.messages, session.sourceIndex, session.targetIndex));
    }
    markBrowserInteractionEnd(session.interactionId, committed ? 'commit' : 'cancel');
  };

  const handleMessagePointerDown = (event: ReactPointerEvent<HTMLButtonElement>, index: number) => {
    if (!event.isPrimary || event.button !== 0 || messageDragRef.current) {
      return;
    }
    const rows = Array.from(messageRowsRef.current.entries())
      .map(([rowIndex, element]) => ({
        index: rowIndex,
        midpoint: (() => {
          const rect = element.getBoundingClientRect();
          return rect.top + rect.height / 2;
        })(),
      }))
      .sort((left, right) => left.index - right.index);
    if (rows.length === 0) {
      return;
    }

    suppressHandleClickRef.current = false;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    messageDragRef.current = {
      interactionId: nextMidiPointerInteractionId(),
      pointerId: event.pointerId,
      sourceIndex: index,
      targetIndex: index,
      startX: event.clientX,
      startY: event.clientY,
      latestX: event.clientX,
      latestY: event.clientY,
      moved: false,
      frame: requestAnimationFrame(paintMessageDragFrame),
      handle: event.currentTarget,
      rows,
      messages: resolvedMessages,
    };
    markBrowserInteractionStart(messageDragRef.current.interactionId, 'midi-dnd');
    setDraggedMessageIndex(index);
    setDropTargetMessageIndex(index);
  };

  const handleMessagePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const session = messageDragRef.current;
    if (!session || session.pointerId !== event.pointerId || !event.isPrimary) {
      return;
    }
    event.preventDefault();
    session.latestX = event.clientX;
    session.latestY = event.clientY;
    if (!session.moved) {
      const deltaX = event.clientX - session.startX;
      const deltaY = event.clientY - session.startY;
      session.moved = Math.hypot(deltaX, deltaY) >= MESSAGE_DRAG_THRESHOLD_PX;
    }
    if (session.frame === null) {
      session.frame = requestAnimationFrame(paintMessageDragFrame);
    }
  };

  const handleMessagePointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const session = messageDragRef.current;
    if (!session || session.pointerId !== event.pointerId || !event.isPrimary) {
      return;
    }
    session.latestX = event.clientX;
    session.latestY = event.clientY;
    finishMessageDrag(event.pointerId);
  };

  const handleMessageHandleClick = (event: ReactMouseEvent<HTMLButtonElement>, index: number) => {
    if (suppressHandleClickRef.current) {
      suppressHandleClickRef.current = false;
      event.preventDefault();
      return;
    }
    if (tapSourceMessageIndex === null) {
      setTapSourceMessageIndex(index);
      return;
    }
    if (tapSourceMessageIndex === index) {
      setTapSourceMessageIndex(null);
      return;
    }
    updateMessages(moveMessageRow(resolvedMessages, tapSourceMessageIndex, index));
    setTapSourceMessageIndex(null);
  };

  const handleMessageHandleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let targetIndex: number | null = null;
    if (event.key === 'ArrowUp') {
      targetIndex = Math.max(0, index - 1);
    } else if (event.key === 'ArrowDown') {
      targetIndex = Math.min(resolvedMessages.length - 1, index + 1);
    } else if (event.key === 'Home') {
      targetIndex = 0;
    } else if (event.key === 'End') {
      targetIndex = resolvedMessages.length - 1;
    }
    if (targetIndex === null) {
      return;
    }
    event.preventDefault();
    if (targetIndex !== index) {
      updateMessages(moveMessageRow(resolvedMessages, index, targetIndex));
    }
    setTapSourceMessageIndex(null);
  };

  useEffect(() => {
    const handleWindowBlur = () => {
      cancelMessageDrag();
      setTapSourceMessageIndex(null);
    };
    const handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      if (messageDragRef.current || tapSourceMessageIndex !== null) {
        event.preventDefault();
      }
      cancelMessageDrag();
      setTapSourceMessageIndex(null);
    };
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('keydown', handleWindowKeyDown);
    return () => {
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('keydown', handleWindowKeyDown);
      cancelMessageDrag();
    };
  }, [cancelMessageDrag, tapSourceMessageIndex]);

  return <div className="midi-send">
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {status && <p role="status" className="text-green-300">{status}</p>}
    {libraryMode && !devices.length && <p className="text-white/60">Link devices in My Pedalboard → MIDI to choose functions by name.</p>}

          <div className="midi-send-surface">
            <div className="midi-message-list">
              <div className="midi-message-scroll">
                {resolvedMessages.map((message, index) => {
                  const isDragging = draggedMessageIndex === index;
                  const isDropTarget = draggedMessageIndex !== null && dropTargetMessageIndex === index && !isDragging;
                  const isTapSource = tapSourceMessageIndex === index;


                  return (
                    <div
                      key={index}
                      ref={(element) => {
                        if (element) {
                          messageRowsRef.current.set(index, element);
                        } else {
                          messageRowsRef.current.delete(index);
                        }
                      }}
                      data-midi-message-row={index + 1}
                      className={`midi-message-row relative transition-colors ${
                        isDragging
                          ? 'bg-[#ff9500]/10 opacity-55'
                          : isDropTarget || isTapSource
                            ? 'bg-[#ff9500]/18'
                            : 'hover:bg-white/[0.035]'
                      }`}
                    >
                      {isDropTarget ? (
                        <div
                          aria-hidden="true"
                          className={`pointer-events-none absolute inset-x-0 z-10 h-1 bg-[#ff9500] shadow-[0_0_12px_rgba(255,149,0,0.8)] ${
                            draggedMessageIndex !== null && index > draggedMessageIndex ? 'bottom-0' : 'top-0'
                          }`}
                        />
                      ) : null}
                      <div className="flex items-center justify-center border-r border-white/10">
                        <button
                          type="button"
                          aria-label={`Reorder MIDI message ${index + 1}. Use arrow keys, or select this handle and then another.`}
                          aria-pressed={isTapSource}
                          title="Drag to reorder; tap two handles or use arrow keys"
                          onPointerDown={(event) => handleMessagePointerDown(event, index)}
                          onPointerMove={handleMessagePointerMove}
                          onPointerUp={handleMessagePointerUp}
                          onPointerCancel={cancelMessageDrag}
                          onLostPointerCapture={(event) => {
                            if (messageDragRef.current?.pointerId === event.pointerId) {
                              cancelMessageDrag();
                            }
                          }}
                          onClick={(event) => handleMessageHandleClick(event, index)}
                          onKeyDown={(event) => handleMessageHandleKeyDown(event, index)}
                          className={`flex h-20 w-14 touch-none flex-col gap-2 items-center justify-center rounded-lg text-white/60 focus:outline-none focus:ring-2 focus:ring-[#ff9500]/70 ${
                            isTapSource ? 'bg-[#ff9500]/25 text-[#ffb347]' : 'hover:bg-white/[0.08] hover:text-white/75'
                          } ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
                          style={{ touchAction: 'none' }}
                        >
                          <span className="midi-message-index" aria-hidden="true">{index + 1}</span><GripVertical className="h-6 w-6" />
                        </button>
                      </div>
                      <MessageFields message={message} index={index} devices={libraryMode ? assignedLibraryDevices : devices} library={library} libraryMode={libraryMode}
                        onChange={(patch) => updateMessages(resolvedMessages.map((row, i) => i === index ? { ...row, ...patch } : row))} />
                      <button type="button" aria-label={`Send MIDI message ${index + 1}`} title="Test This Message"
                        disabled={sending || compactMidiMessages([message]).length === 0 || (libraryMode && !assignedLibraryDevices.some((device) => String(device.channel) === message.channel))}
                        onClick={() => void testMessage(message, index)}
                        className="midi-message-action midi-message-send"><ArrowRight /><span>Send</span></button>
                      <button type="button" aria-label={`Delete MIDI message ${index + 1}`} onClick={() => updateMessages(resolvedMessages.filter((_, i) => i !== index))}
                        className="midi-message-action midi-message-delete"><Trash2 /><span>Delete</span></button>

                    </div>
                  );
                })}
              </div>
              <footer className="midi-send-footer">
                <span>{resolvedMessages.length} {resolvedMessages.length === 1 ? 'message' : 'messages'} · Sent in order</span>
                <button type="button" onClick={() => {
                  addedMessageIndexRef.current = resolvedMessages.length;
                  updateMessages([...resolvedMessages, createEmptyMessageRow()]);
                }} aria-label="Add MIDI message"><Plus /><span>Add Message</span></button>
              </footer>
            </div>
          </div>
        {draggedMessageIndex !== null ? (
          <div
            ref={messageDragGhostRef}
            aria-hidden="true"
            className="pointer-events-none fixed left-0 top-0 z-[100] flex h-12 items-center gap-2 rounded-xl border border-[#ff9500]/55 bg-[#17100a]/95 px-3 font-semibold text-white shadow-2xl will-change-transform"
          >
            <GripVertical className="h-5 w-5 text-[#ff9500]" />
            MIDI message {draggedMessageIndex + 1}
          </div>
        ) : null}
  </div>;
}

function MessageFields({ message, index, devices, library, libraryMode, onChange }: {
  message: MidiMessageRow; index: number; devices: LinkedMidiDevice[];
  library: Record<string, MidiLibraryDevice>; libraryMode: boolean;
  onChange: (patch: Partial<MidiMessageRow>) => void;
}) {
  const type = message.type ?? (message.controlChange ? 'cc' : 'pc');
  const linked = devices.find((device) => device.channel === Number(message.channel) && device.port === 'din');
  const functions = (library[linked?.libraryId ?? '']?.functions ?? []).filter((fn) => fn.supported && fn.type === type);
  const selected = functions.find((fn) => fn.id === message.functionId) ?? functions.find((fn) => type === 'cc' ? String(fn.controller) === message.controlChange : String(fn.program) === message.programChange);
  const label = `MIDI message ${index + 1}`;
  const valueOptions = midiValueOptions(selected);
  const fieldClass = 'midi-message-field';
  const fieldLabel = 'midi-message-field-label';
  return <div className="midi-message-fields">
    <label className={`${fieldClass} midi-type-field`}><span className={fieldLabel}>Type</span>
      <MidiMessageSelect
        ariaLabel={`${label} type`}
        value={type}
        placeholder="Choose type"
        options={[{ value: 'cc', label: 'CC' }, { value: 'pc', label: 'PC' }]}
        onValueChange={(nextType) => onChange({ type: nextType as 'cc' | 'pc', controlChange: '', programChange: '', functionId: undefined })}
      />
    </label>
    <label className={`${fieldClass} flex-1`}><span className={fieldLabel} title={linked?.name}>{linked?.name || (libraryMode ? 'Device / Channel' : 'Channel')}</span>
      {libraryMode ? <MidiMessageSelect
        ariaLabel={`${label} device`}
        value={linked ? message.channel : ''}
        placeholder="Choose device"
        options={devices.map((device) => ({
          value: String(device.channel),
          label: `${device.name} · Channel ${device.channel}`,
        }))}
        onValueChange={(channel) => onChange({ channel, deviceId: devices.find((device) => device.channel === Number(channel))?.id, functionId: undefined, controlChange: '', programChange: '' })}
      /> : <MidiNumberInput value={message.channel} min={1} max={16} ariaLabel={`${label} channel`} onChange={(channel) => onChange({ channel, deviceId: undefined, functionId: undefined })} />}
    </label>
    {type === 'cc' && <label className={`${fieldClass} flex-[1.4]`}><span className={fieldLabel}>{libraryMode ? 'Function' : 'CC Number'}</span>
      {libraryMode ? <MidiMessageSelect
        ariaLabel={`${label} function`}
        value={selected?.id ?? ''}
        placeholder={message.controlChange ? `CC ${message.controlChange} (custom)` : functions.length ? 'Choose function' : 'No CC functions linked'}
        options={functions.map((fn) => ({ value: fn.id, label: fn.displayName || fn.name }))}
        onValueChange={(functionId) => {
        const fn = functions.find((entry) => entry.id === functionId);
        if (fn) onChange({ functionId: fn.id, controlChange: String(fn.controller), programChange: String(Math.max(fn.min, Math.min(fn.max, fn.defaultValue ?? fn.min ?? 0))) });
        }}
      /> : <MidiNumberInput value={message.controlChange} min={0} max={127} ariaLabel={`${label} control change`} onChange={(controlChange) => onChange({ controlChange, functionId: undefined })} />}
    </label>}
    <label className={`${fieldClass} flex-1`}><span className={fieldLabel}>{type === 'cc' ? 'Value' : 'Program (PC)'}</span>
      {libraryMode ? <MidiMessageSelect
        ariaLabel={`${label} ${type === 'cc' ? 'value' : 'program change'}`}
        value={message.programChange}
        placeholder={`Choose ${type === 'cc' ? 'value' : 'program'}`}
        options={[
          ...(type === 'cc' && message.programChange !== '' && !valueOptions.some((option) => option.value === message.programChange)
            ? [{ value: message.programChange, label: midiValueLabel(selected, message.programChange) }]
            : []),
          ...(type === 'cc'
            ? valueOptions
            : Array.from({ length: 128 }, (_, n) => ({ value: String(n), label: functions.find((fn) => fn.program === n)?.displayName || `Program ${n}` }))),
        ]}
        onValueChange={(programChange) => onChange({ programChange })}
      /> : <MidiNumberInput value={message.programChange} min={0} max={127} ariaLabel={`${label} ${type === 'cc' ? 'value' : 'program change'}`} onChange={(programChange) => onChange({ programChange })} />}
    </label>
  </div>;
}
