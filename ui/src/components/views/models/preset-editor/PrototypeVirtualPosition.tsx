import type { NamPedalBypass } from '../../../../lib/namCompatibility';
import { NamBypassBadge } from './NamBypassBadge';
import { Fragment, useEffect, type CSSProperties } from 'react';
import { FootswitchSelectionOverlay, type ExpressionPedalId } from '../../../../lib/footswitchNavigation';
import { ArrowRight, Cpu, Plus, Speaker } from 'lucide-react';
import { useEditorTap } from '../../../../lib/useEditorTap';
import { splitVirtualStack } from '../../../../lib/ampUtilityPedal';
import { prototypeAmp, prototypeCab } from '../../../../lib/prototypeFolder';
import { VIRTUAL_LOOP_COLORS } from '../../../../lib/themeColorChoices';
import type { PROTOTYPE_POSITIONS, PrototypeFolderPage, PrototypeLoop, PrototypeLoopId } from '../../../../lib/prototypePresetState';
import type { VirtualLoopControlTarget } from '../../VirtualLoopEditor';
import { normaliseStageConfig, virtualAmpStagePresent } from '../virtual-stack/ampStageConfig';
import { VirtualAmpStageContents } from '../virtual-stack/VirtualAmpStageContents';
import { VirtualPedalArtwork, virtualPedalArtworkSlug } from '../pedals/VirtualPedalArtwork';
import type { usePrototypeLoopDrag } from './usePrototypeLoopDrag';
import { PROTOTYPE_CHAIN_HEIGHT, PROTOTYPE_CHAIN_WIDTH, PROTOTYPE_INSERT_DIAMETER, type PrototypeInsertPlacement } from './prototypeSignalLayout';
import type { ActivePresetPointerDrag } from './usePresetPointerDrag';
import type { Pedal } from '../virtual-stack/types';
import { PrototypeBypassBadge } from './PrototypeBypassBadge';

interface Props {
  locked?: boolean;
  footswitchSelected?: boolean;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
  position: typeof PROTOTYPE_POSITIONS[number];
  placement?: PrototypeInsertPlacement;
  loop?: PrototypeLoop;
  selected: PrototypeLoopId | null;
  pedalDrag: ActivePresetPointerDrag | null;
  dragPedal: Pedal | null;
  movingLoop?: PrototypeLoop;
  pedalPlacementArmed: boolean;
  drag: ReturnType<typeof usePrototypeLoopDrag>['drag'];
  beginDrag: ReturnType<typeof usePrototypeLoopDrag>['begin'];
  onPlace: () => void;
  onEdit: (id: PrototypeLoopId, target?: VirtualLoopControlTarget) => void;
  page: PrototypeFolderPage;
  onPageChange: (id: PrototypeLoopId, page: PrototypeFolderPage) => void;
  namBypasses?: ReadonlyMap<string, NamPedalBypass>;
  onBypass: (id: PrototypeLoopId) => void;
  onBypassObject: (id: PrototypeLoopId, target: VirtualLoopControlTarget) => void;
}

const categoryPages = ['pedals', 'amp', 'cab'] as const;

function PedalPageIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <rect x="5" y="2" width="14" height="20" rx="3" /><path d="M8 7h2m4 0h2M8 11h8" />
    <circle cx="12" cy="17" r="2" />
  </svg>;
}

function AmpPageIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M8 5V3h8v2M3 11h18M6 8h.01M10 8h.01M14 8h.01M18 8h.01M6 20v2m12-2v2" strokeLinecap="round" />
    <rect x="2" y="5" width="20" height="15" rx="2" /><path d="m6 14 4 3m0-3 4 3m0-3 4 3" />
  </svg>;
}

export function PrototypeVirtualPosition({ position, placement, loop, namBypasses, page, onPageChange, selected, pedalDrag, dragPedal, movingLoop, pedalPlacementArmed, drag, beginDrag, onPlace, onEdit, onBypass, onBypassObject, locked = false, footswitchSelected = false, footswitchFineMode = false, footswitchExpressionPedal = null }: Props) {
  const { pedalStack, ampInStack: stackAmp } = splitVirtualStack(loop?.pedals ?? []);
  const ampInStack = loop ? prototypeAmp(loop) : null;
  const cab = loop ? prototypeCab(loop) : null;
  const config = normaliseStageConfig(stackAmp?.metadata);
  const ampStage = virtualAmpStagePresent('nam', config, Boolean(stackAmp)) ? 'nam' : 'head';
  const pages: PrototypeFolderPage[] = ['pedals', ...pedalStack.map((pedal): PrototypeFolderPage => `pedal:${pedal.instanceId ?? pedal.id}`), 'amp', 'cab'];
  const currentPage = pages.includes(page) ? page : 'pedals';
  const currentPedal = pedalStack.find((pedal) => currentPage === `pedal:${pedal.instanceId ?? pedal.id}`);
  const openPreview = () => {
    if (!loop) return;
    if (currentPedal) onEdit(loop.id, { kind: 'pedal', instanceId: currentPedal.instanceId ?? currentPedal.id });
    else if (currentPage === 'amp' || currentPage === 'cab') onEdit(loop.id, { kind: 'amp-stage', stage: currentPage === 'cab' ? 'ir' : ampStage });
    else onEdit(loop.id);
  };
  const namBypassFor = (pedal: Pedal) => namBypasses?.get(pedal.instanceId ?? pedal.id);
  const currentNamBypass = currentPedal && namBypassFor(currentPedal);
  const previewPedals = pedalStack.filter((pedal) => pedal.enabled !== false || namBypassFor(pedal)).slice(0, 4);
  const bubbleTap = useEditorTap(openPreview, () => {
    if (!loop) return;
    if (currentPedal) onBypassObject(loop.id, { kind: 'pedal', instanceId: currentPedal.instanceId ?? currentPedal.id });
    else if (currentPage === 'amp' && ampInStack) onBypassObject(loop.id, { kind: 'amp-stage', stage: ampStage });
    else if (currentPage === 'cab' && cab) onBypassObject(loop.id, { kind: 'amp-stage', stage: 'ir' });
    else if (currentPage === 'pedals' && !locked) onBypass(loop.id);
  });
  const cancelTaps = bubbleTap.cancel;
  useEffect(() => { if (drag) cancelTaps(); }, [drag?.id]);
  const moving = drag?.id ?? selected;
  const pedalTarget = loop && pedalDrag?.target?.kind === 'virtual-loop' && pedalDrag.target.loop === loop.id
    ? pedalDrag.target : null;
  const blocked = (moving !== null && loop !== undefined && loop.id !== moving) || Boolean(pedalTarget && !pedalTarget.allowed);
  const hovered = drag?.target === position.id || Boolean(pedalTarget);
  const chosen = Boolean(loop && (moving === loop.id || pedalPlacementArmed));
  const allowed = moving !== null ? !loop : Boolean(loop && (pedalDrag?.kind === 'virtual-library' || pedalPlacementArmed));
  const loopPreview = hovered && !loop && movingLoop;
  const accentLoop = loop?.id ?? moving;
  const previewEffects = splitVirtualStack(loopPreview ? loopPreview.pedals : []).pedalStack.filter((pedal) => pedal.enabled !== false).slice(0, 4);
  const selectPage = (next: PrototypeFolderPage) => {
    cancelTaps();
    if (loop) onPageChange(loop.id, next);
  };
  const swipe = (direction: -1 | 1) => {
    const next = pages[pages.indexOf(currentPage) + direction];
    if (next) selectPage(next);
  };

  return (
    <div className={`prototype-insert ${hovered && !blocked ? 'drop-hovered' : ''}`}
      data-prototype-drop-state={allowed ? hovered ? 'hovered' : 'allowed' : blocked ? 'blocked' : undefined}
      style={{
        ...(placement ? { position: 'absolute', left: placement.left, width: placement.width, top: 0, height: '100%' }
          : { gridColumn: position.column, gridRow: 1 }),
        '--prototype-accent': accentLoop ? VIRTUAL_LOOP_COLORS[accentLoop] : undefined,
        '--prototype-accent-light': accentLoop === 2 ? 'color-mix(in srgb, var(--prototype-accent) 60%, white)' : undefined,
      } as CSSProperties}>
      <div className={`prototype-anchor ${loop ? 'occupied' : ''} ${chosen ? 'selected' : ''} ${hovered ? 'hovered' : ''} ${blocked ? 'blocked' : ''}`}
        style={{ width: loop ? PROTOTYPE_CHAIN_WIDTH : PROTOTYPE_INSERT_DIAMETER, height: loop ? undefined : PROTOTYPE_INSERT_DIAMETER }}>
        {!loop && <>
        <button type="button" data-prototype-position={position.id}
          className="prototype-orb"
          aria-label={`Bus ${position.bus} ${position.label}: empty virtual position`}
          title={`Move a Virtual Loop to Bus ${position.bus} ${position.label}`}
          onClick={onPlace}>
          {loopPreview ? <span className="prototype-drop-preview virtual" data-prototype-drop-preview={`Virtual loop ${loopPreview.id}`}>
            {previewEffects.length ? previewEffects.map((pedal, index) => <VirtualPedalArtwork showToneBlock={false} key={index} pedal={pedal}
              bypassed={!loopPreview.enabled || pedal.enabled === false} bypassedOpacity={0.55} className="prototype-mini-art" />)
              : <Cpu size={45} aria-hidden="true" />}
          </span> : <Cpu size={45} aria-hidden="true" />}
        </button>
        {loopPreview && <span className="prototype-insert-hint"
          style={position.id === 'B-pre' ? { top: 'auto', bottom: 'calc(100% + 8px)' } : undefined}>Move Here</span>}
        </>}
        {loop && (
          <>
            <div data-footswitch-nav-id={`preset-virtual-loop-${loop.id}`} data-footswitch-selected={footswitchSelected || undefined} data-prototype-chain={loop.id} data-prototype-folder-page={currentPage} data-preset-drop-virtual-loop={loop.id} style={{ height: PROTOTYPE_CHAIN_HEIGHT }}
              className={`prototype-chain-bubble ${loop.enabled ? '' : 'bypassed'} ${drag?.id === loop.id ? 'is-dragging' : ''}`}>
            <button type="button" className="prototype-chain-pedals" data-prototype-position={position.id}
              aria-label={`Edit V${loop.id} ${currentPedal?.name ?? (currentPage === 'pedals' ? 'chain' : currentPage)}, Bus ${position.bus} ${position.label}${currentNamBypass ? ', bypassed by NAM compatibility' : loop.enabled ? '' : ', bypassed'}`}
              aria-disabled={blocked || undefined}
              title={locked ? 'Looper position is fixed. Swipe to preview pedals, amp and cab. Tap to edit; double tap to bypass.' : 'Swipe quickly to preview pedals, amp and cab. Tap to edit; double tap to bypass. Drag diagonally or hold briefly to move in any direction.'}
              onPointerDown={blocked ? undefined : (event) => beginDrag(event, loop.id, bubbleTap.tap, cancelTaps, swipe)}
              onKeyDown={(event) => {
                if (!blocked && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
                  event.preventDefault(); swipe(event.key === 'ArrowLeft' ? -1 : 1);
                }
              }}
              onClick={(event) => {
                if (blocked) { onPlace(); return; }
                if (event.detail === 0) openPreview();
              }}>
              {currentPage === 'pedals' ? <span className="prototype-chain-strip">
                {previewPedals.map((pedal, index) => {
                  const namBypass = namBypassFor(pedal);
                  const bypassed = !loop.enabled || pedal.enabled === false || Boolean(namBypass);
                  return <span className="prototype-mini-pedal" key={pedal.instanceId ?? `${pedal.id}-${index}`}
                    role="img" aria-label={namBypass ? `${pedal.name} bypassed by NAM compatibility` : pedal.name}
                    title={`${pedal.name}${bypassed ? ' (Bypassed)' : ''}`}>
                    <VirtualPedalArtwork showToneBlock={false} pedal={pedal} bypassed={bypassed} bypassedOpacity={0.55} className="prototype-mini-art" />
                    {namBypass && <NamBypassBadge name={pedal.name} reason={namBypass} className="left-1 top-1 size-4" />}
                  </span>;
                })}
                {previewPedals.length > 0 && previewPedals.length < 4 && <span className="prototype-pedal-add" aria-hidden="true"><Plus size={40} /></span>}
                {pedalStack.length === 0 && <span className="prototype-empty-chain"><Plus size={48} aria-hidden="true" /> Add Pedals</span>}
              </span> : currentPedal ? <span className="prototype-folder-stage prototype-pedal-preview">
                <VirtualPedalArtwork showToneBlock={false} pedal={currentPedal} bypassed={!loop.enabled || currentPedal.enabled === false || Boolean(currentNamBypass)} bypassedOpacity={0.55} className="prototype-mini-art" />
                {currentNamBypass && <NamBypassBadge name={currentPedal.name} reason={currentNamBypass} />}
                {virtualPedalArtworkSlug(currentPedal) !== 'tone3000' && <span className="prototype-preview-name">{currentPedal.name}</span>}

              </span> : <span className="prototype-folder-stage">
                {stackAmp ? <VirtualAmpStageContents showCaptureThumbnail={false} amp={stackAmp} stage={currentPage === 'cab' ? 'ir' : ampStage}
                  present={currentPage === 'cab' ? Boolean(cab) : Boolean(ampInStack)}
                  enabled={stackAmp.enabled !== false && config[currentPage === 'cab' ? 'ir' : ampStage].enabled}
                  loopEnabled={loop.enabled} graphicOnly />
                  : <span className="prototype-empty-chain"><Plus size={48} aria-hidden="true" /> Add {currentPage === 'amp' ? 'Amp' : 'Cab'}</span>}

              </span>}
            </button>
            <FootswitchSelectionOverlay selected={footswitchSelected} fineMode={footswitchFineMode} expressionPedal={footswitchExpressionPedal} />
            {(!loop.enabled || (currentPedal?.enabled === false && !currentNamBypass) || (currentPage === 'amp' && ampInStack && (stackAmp?.enabled === false || !config[ampStage].enabled)) || (currentPage === 'cab' && cab && (stackAmp?.enabled === false || !config.ir.enabled))) && <PrototypeBypassBadge />}
            {pedalTarget?.allowed && dragPedal && <div className="prototype-drop-preview effect" data-prototype-drop-preview={dragPedal.name}>
              <VirtualPedalArtwork showToneBlock={false} pedal={dragPedal} bypassed={false} className="prototype-mini-art" />
              <span className="prototype-drop-caption">Add Effect</span>
            </div>}
            <div className="prototype-folder-pages" role="group" aria-label={`V${loop.id} folder pages`}>
              {categoryPages.map((item, index) => <Fragment key={item}>
                {index > 0 && <ArrowRight className="prototype-folder-arrow" aria-hidden="true" />}
                <button type="button" aria-label={`V${loop.id} ${item} page`}
                  aria-pressed={currentPage === item || item === 'pedals' && Boolean(currentPedal)} title={item === 'pedals' ? 'Pedals' : item === 'amp' ? 'Amp' : 'Cab'}
                  disabled={blocked} onClick={() => selectPage(item)}>
                  {item === 'pedals' ? <PedalPageIcon /> : item === 'amp' ? <AmpPageIcon /> : <Speaker aria-hidden="true" />}
                </button>
              </Fragment>)}
            </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
