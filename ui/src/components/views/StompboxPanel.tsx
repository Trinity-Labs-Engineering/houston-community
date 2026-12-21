import { useRef, useState, type PointerEvent } from 'react';
import { PROTOTYPE_POSITIONS, type PrototypePosition } from '../../lib/prototypePresetState';
import { Save } from 'lucide-react';
import type { HoustonApi } from '../../lib/houstonApi';
import { nextOutputSourceRouting } from '../../lib/presetEditorState';
import { mixedOutputs, stompboxDisplayState, stompboxSlots } from '../../lib/stompboxMode';
import { FLAME_THEME_COLOR } from '../../lib/themeColorChoices';
import { SvgPedalDetailPanel, virtualPedalSlots } from './VirtualLoopEditor';
import { VirtualPedalArtwork } from './models/pedals/VirtualPedalArtwork';
import { PATH_A_SIGNAL_COLOR, PATH_B_SIGNAL_COLOR, RoutingCircle } from './models/preset-editor/PresetSignalCanvas';
import { prototypeOutputColor, prototypeOutputLabel } from './models/preset-editor/PrototypeSignalCanvas';
import { prototypeSignalLayout, PROTOTYPE_BOARD_WIDTH, PROTOTYPE_CHAIN_WIDTH, PROTOTYPE_OUTPUT_COLUMN_WIDTH } from './models/preset-editor/prototypeSignalLayout';
import { previewPositions, type Action, type LiveBoard } from './stompboxActions';

const colors = { A: PATH_A_SIGNAL_COLOR, B: PATH_B_SIGNAL_COLOR };

export function boardTiles(mode: LiveBoard) {
  const { page } = mode;
  const physical = stompboxDisplayState(mode.pedals, mode.enabled).slots;
  const tile = (name: string, active = false, color = FLAME_THEME_COLOR, tag = '', loopId = 0) =>
    ({ name, active, color, tag, loopId });
  function hardware(loop: number, tag: string) {
    const pedal = physical[loop - 1];
    return tile(pedal.name, pedal.active, pedal.color, tag, loop);
  }
  if (page.kind === 'a') return mode.order.map(loop => mode.busB?.includes(loop)
    ? tile(physical[loop - 1].name, false, colors.B, 'Return to A') : hardware(loop, 'L' + loop));
  if (page.kind === 'assign') return [tile('Cancel'), tile(''),
    ...[1, 2, 3].map(loop => hardware(loop, 'L' + loop))];
  if (page.kind === 'b') return [
    ...([1, 2] as const).map(loop => tile('Virtual Loop ' + loop, mode.loops?.[loop], FLAME_THEME_COLOR, 'Hold to Edit')),
    ...[0, 1, 2].map(index => {
      const loop = mode.busB?.[index];
      const label = 'Bus B ' + (index + 1);
      return loop ? hardware(loop, label) : tile(label, false, colors.B, 'Add Pedal');
    }),
  ];
  if (page.kind === 'picker') return [tile('Cancel'), tile(''), tile('Left'), tile('Confirm', true), tile('Right')];
  return virtualPedalSlots(mode.stacks?.[page.loop] ?? [], 5).map((pedal) => pedal
    ? { ...tile(pedal.name, pedal.enabled !== false, pedal.color), artwork:
      <VirtualPedalArtwork pedal={pedal} loopPreview bypassed={pedal.enabled === false} className="h-full w-full" /> }
    : tile('Add Effect', false, '#999999'));
}

export function boardDisplay(mode: LiveBoard) {
  return { slots: boardTiles(mode).map(({ name, color, active, loopId }) => ({ name, color, active, loopId })) };
}

const layout = prototypeSignalLayout(PROTOTYPE_BOARD_WIDTH, []);
type PanelProps = { holdMs: number; mode: LiveBoard; busy: boolean; send: (action: Action) => void };
const boardWidth = PROTOTYPE_BOARD_WIDTH - PROTOTYPE_OUTPUT_COLUMN_WIDTH;
const percent = (value: number) => (value / boardWidth * 100) + '%';

function MiniBoard({ mode, busy, send, holdMs }: PanelProps) {
  const { slotsA, slotsB } = stompboxSlots(mode);
  const outputs = mode.outputs ?? mixedOutputs;
  const positions = previewPositions(mode);
  const drag = useRef<{ pointer: number; startTime: number; x: number; y: number; moved: boolean } | null>(null);
  const [target, setTarget] = useState<PrototypePosition | null>(null);
  const suppressClick = useRef(false);
  const hit = (event: PointerEvent) => document.elementFromPoint(event.clientX, event.clientY)
    ?.closest<HTMLElement>('[data-insert]')?.dataset.insert as PrototypePosition | undefined;

  return <div className="absolute inset-x-4 top-20 bottom-16 grid grid-rows-2" aria-label="Stompbox Signal Path">
    {(['A', 'B'] as const).map(bus => {
      const slots = bus === 'A' ? slotsA : slotsB;
      const color = colors[bus];
      const input = bus === 'A' ? mode.input : mode.inputB ?? mode.input;
      const next = input === 1 ? 2 : 1;
      const output = bus === 'A' ? 1 : 2;
      const side = output === 1 ? 'Left' : 'Right';
      const source = outputs[output];
      const selected = mode.page.kind === bus.toLowerCase();
      return <div key={bus} className="flex min-h-0 items-center">
        <button type="button" aria-pressed={selected} disabled={busy || mode.page.kind === 'assign'}
          className="mr-2 h-12 w-16 rounded-xl border border-transparent text-base aria-pressed:border-current"
          style={{ color }} onClick={() => { if (!selected) send({ slot: 5, hold: true }); }}>
          Bus {bus}
        </button>
        <RoutingCircle highContrast value={String(input)} footswitchId={'stomp-input-' + bus}
          controlLabel="" detailLabel="" outlineColor={color} ariaLabel={`Path ${bus} input ${input}. Select next input`}
          onClick={busy ? undefined : () => send({ settings: bus === 'A'
            ? { input: next, inputB: mode.inputB ?? mode.input } : { inputB: next } })} />
        <div className="relative h-full flex-1">
          <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2" style={{ backgroundColor: color }} />
          {layout[bus].physical.map((x, index) => {
            const pedal = slots[index];
            return <div key={index} className="absolute top-1/2 aspect-square -translate-y-1/2 rounded-xl border border-white/20 bg-[var(--app-surface)]"
              style={{ left: percent(x), width: percent(PROTOTYPE_CHAIN_WIDTH) }}>
              {pedal && <div className="absolute inset-0 rounded-xl" style={{ backgroundColor: pedal.color, opacity: pedal.active ? 1 : .4 }} />}
              {!pedal?.active && <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2" style={{ backgroundColor: color }} />}
            </div>;
          })}
          {PROTOTYPE_POSITIONS.filter(item => item.bus === bus).map(({ id, label }) => {
            const cell = layout[bus].virtual[id]!;
            const loop = ([1, 2] as const).find(n => positions[n] === id);
            const active = loop && !!mode.loops?.[loop];
            return <div key={id} data-insert={id} className="absolute top-0 flex h-full items-center justify-center"
              style={{ left: percent(cell.left), width: percent(cell.width) }}>
              {loop ? <button type="button" disabled={busy || mode.page.kind === 'assign'} aria-pressed={active}
                aria-label={`Virtual Loop ${loop}, Bus ${bus} ${label}. Tap to toggle, hold to edit or drag to move`}
                className="h-14 w-14 touch-none rounded-full border-[3px] text-xl disabled:opacity-60"
                style={{ borderColor: target === id ? 'white' : FLAME_THEME_COLOR,
                  backgroundColor: active ? FLAME_THEME_COLOR : 'var(--app-surface)' }}
                onPointerDown={event => {
                  if (!event.isPrimary || event.button !== 0) return;
                  suppressClick.current = false;
                  drag.current = { pointer: event.pointerId, startTime: performance.now(), x: event.clientX, y: event.clientY, moved: false };
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={event => {
                  const start = drag.current;
                  if (!start || start.pointer !== event.pointerId) return;
                  if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) start.moved = true;
                  if (start.moved) setTarget(hit(event) ?? id);
                }}
                onPointerCancel={() => { drag.current = null; setTarget(null); }}
                onPointerUp={event => {
                  const start = drag.current;
                  drag.current = null;
                  setTarget(null);
                  if (!start || start.pointer !== event.pointerId) return;
                  if (!start.moved) {
                    if (performance.now() - start.startTime >= holdMs) {
                      suppressClick.current = true;
                      send({ edit: loop });
                    }
                    return;
                  }
                  suppressClick.current = true;
                  const position = hit(event);
                  if (position && position !== id) send({ move: loop, position });
                }}
                onClick={event => {
                  if (!suppressClick.current || !event.detail) send({ toggle: loop });
                }}>V{loop}</button>
                : target && <span className="h-14 w-14 rounded-full border-2 border-dashed"
                  style={{ backgroundColor: target === id ? FLAME_THEME_COLOR : 'var(--app-surface)' }} />}
            </div>;
          })}
        </div>
        <RoutingCircle highContrast value={prototypeOutputLabel(source)} footswitchId={'stomp-output-' + output}
          controlLabel="" detailLabel="" outlineColor={prototypeOutputColor(source)}
          ariaLabel={`${side} output source ${source}. Select next source`}
          onClick={busy ? undefined : () => send({ settings: { outputs: nextOutputSourceRouting(outputs, output) } })} />
        <span className="ml-2 w-12 text-center text-base text-white/70">{side}</span>
      </div>;
    })}
  </div>;
}

export function StompboxPanel({ mode, busy, send, save, api, holdMs }: PanelProps & {
  save: () => void; api: HoustonApi | null;
}) {
  const { page } = mode;
  const editor = page.kind === 'picker' ? page.editor : page.kind === 'editor' ? page : null;
  const pedal = editor && virtualPedalSlots(mode.stacks?.[editor.loop] ?? [], 5)[editor.selected];
  const back = () => send({ slot: 5, hold: true });
  const edge = 'absolute top-0 z-10 flex h-20 w-48 items-center justify-center gap-3 border-b border-white/15 bg-white/5 text-lg disabled:opacity-40';
  return <div className="absolute inset-0 text-white" data-no-swipe="true">
    {page.kind !== 'picker' && <button type="button" disabled={busy} onClick={save}
      className={edge + ' left-0 rounded-br-2xl border-r'}>
      <Save className="h-7 w-7" color={FLAME_THEME_COLOR} />Save as Preset
    </button>}
    <button type="button" className={edge + ' right-0 rounded-bl-2xl border-l px-4 leading-tight'} disabled={busy} onClick={back}>
      {page.kind === 'a' ? 'Bus B & Virtual Loops' : 'Back'}
    </button>
    {editor ? <div className="absolute inset-1 flex items-center justify-center">
      {page.kind === 'picker' ? <>
        <div className="absolute left-5 w-48 break-words text-center text-xl">
          <span className="block text-base text-white/65">Preview · {page.index + 1} / {page.choices.length}</span>
          {page.candidate.name}
        </div>
        <VirtualPedalArtwork pedal={page.candidate} className="h-full aspect-[168/220]" />
      </> : pedal?.instanceId ? <SvgPedalDetailPanel embedded key={pedal.instanceId} pedal={pedal}
        loopId={editor.loop === 1 ? 'loop1' : 'loop2'} loopEnabled={!!mode.loops?.[editor.loop]}
        onClose={back} onToggleEnabled={() => send({ slot: editor.selected + 1 })}
        onExpressionAssignmentChange={() => {}}
        onParameterPreview={(key, value, id, sequence) => api?.previewVirtualPedalParameter(editor.loop, pedal.instanceId!, key, value, id, sequence)}
        onParameterChange={(key, value) => send({ instance: pedal.instanceId!, key, value })} />
        : <div className="text-2xl">Tap a Slot to Add an Effect</div>}
    </div> : <>
      <div className="absolute inset-x-48 top-0 flex h-20 items-center justify-center text-base text-white/80">
        {page.kind === 'assign' ? `Move a Pedal to Bus B ${page.target + 1}`
          : 'Tap to bypass or enable. Drag pedals or loops to move.'}
      </div>
      <MiniBoard holdMs={holdMs} mode={mode} busy={busy} send={send} />
      <div className="absolute left-56 right-24 bottom-0 flex h-16 flex-col items-center justify-center text-base text-white/80">
        {page.kind === 'b' ? 'Hold FS1 or FS2 to edit. Hold FS3 or FS4 to exit.' : 'Hold any footswitch except FS5 to exit.'}
        <span>{page.kind === 'a' ? 'Hold FS5 for Bus B & Virtual Loops.' : 'Hold FS5 to go back.'}</span>
      </div>
    </>}
  </div>;
}
