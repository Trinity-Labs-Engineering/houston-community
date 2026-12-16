import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrototypeVirtualPosition } from '../../src/components/views/models/preset-editor/PrototypeVirtualPosition';
import { usePrototypeLoopDrag } from '../../src/components/views/models/preset-editor/usePrototypeLoopDrag';
import { buildDefaultAmpInstance } from '../../src/components/views/VirtualLoopEditor';
import { withAmpStageUpdate } from '../../src/components/views/models/virtual-stack/ampStageConfig';
import { cabArtwork, GTX_CAB_MODELS } from '../../src/components/views/models/virtual-stack/gtxCabModels';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';
import type { PrototypeFolderPage } from '../../src/lib/prototypePresetState';
import { PROTOTYPE_POSITIONS } from '../../src/lib/prototypePresetState';
import { mockAmpSvgFetch } from './ampSvgFetch';

const pedals: Pedal[] = ['One', 'Two', 'Three', 'Four', 'Five'].map((name, index) => ({
  id: 'delay', instanceId: `delay-${index}`, name, type: 'delay', color: '#2563EB', shape: 'rounded', enabled: true,
}));
const onEdit = vi.fn();
const onBypassObject = vi.fn();
const onBypass = vi.fn();
function Harness({ stack }: { stack: Pedal[] }) {
  const [page, setPage] = useState<PrototypeFolderPage>('pedals');
  const drag = usePrototypeLoopDrag(vi.fn());
  return <PrototypeVirtualPosition position={PROTOTYPE_POSITIONS[0]} loop={{ id: 1, position: 'A-pre', enabled: true, pedals: stack }}
    page={page} onPageChange={(_, next) => setPage(next)} selected={null} pedalDrag={null} dragPedal={null}
    pedalPlacementArmed={false} drag={drag.drag} beginDrag={drag.begin} onPlace={vi.fn()} onEdit={onEdit} onBypass={onBypass} onBypassObject={onBypassObject} />;
}
const block = () => document.querySelector('.prototype-chain-pedals')!;
const page = () => document.querySelector('[data-prototype-folder-page]')?.getAttribute('data-prototype-folder-page');
function swipeLeft() {
  const pointer = { pointerId: 41, pointerType: 'touch', isPrimary: true, button: 0, clientX: 100, clientY: 50 };
  fireEvent.pointerDown(block(), pointer);
  fireEvent.pointerMove(window, { ...pointer, clientX: 20 });
  fireEvent.pointerUp(window, { ...pointer, clientX: 20 });
}

beforeEach(() => { vi.clearAllMocks(); mockAmpSvgFetch(); });

describe('virtual block previews', () => {
  it('omits bypassed effects from the folder while keeping their individual pages available', () => {
    render(<Harness stack={pedals.map((pedal, index) => ({ ...pedal, enabled: index !== 0 }))} />);
    expect(screen.queryByRole('img', { name: 'One' })).toBeNull();
    expect(screen.getByRole('img', { name: 'Five' })).toBeTruthy();
    swipeLeft();
    expect(page()).toBe('pedal:delay-0');
    expect(screen.getByRole('button', { name: /Edit V1 One/ })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Bypassed' })).toBeTruthy();
  });

  it('starts with the folder, swipes through every pedal in order, then amp and cab, and opens the matching controls', async () => {
    render(<Harness stack={pedals} />);
    expect(page()).toBe('pedals');
    fireEvent.click(block());
    expect(onEdit).toHaveBeenLastCalledWith(1);
    for (const pedal of pedals) {
      swipeLeft();
      expect(page()).toBe(`pedal:${pedal.instanceId}`);
      expect(screen.getByRole('button', { name: `Edit V1 ${pedal.name}, Bus A Pre` })).toBeTruthy();
      fireEvent.click(block());
      expect(onEdit).toHaveBeenLastCalledWith(1, { kind: 'pedal', instanceId: pedal.instanceId });
    }
    for (const [name, stage] of [['amp', 'head'], ['cab', 'ir']] as const) {
      swipeLeft();
      expect(page()).toBe(name);
      fireEvent.click(block());
      expect(onEdit).toHaveBeenLastCalledWith(1, { kind: 'amp-stage', stage });
    }
    swipeLeft();
    expect(page()).toBe('cab');
    fireEvent.keyDown(block(), { key: 'ArrowLeft' });
    expect(page()).toBe('amp');
    fireEvent.keyDown(block(), { key: 'ArrowLeft' });
    expect(page()).toBe('pedal:delay-4');
    // A real touch tap follows the same shortcut as keyboard activation.
    const pointer = { pointerId: 42, pointerType: 'touch', isPrimary: true, button: 0, clientX: 100, clientY: 50 };
    fireEvent.pointerDown(block(), pointer);
    fireEvent.pointerUp(window, pointer);
    await waitFor(() => expect(onEdit).toHaveBeenLastCalledWith(1, { kind: 'pedal', instanceId: 'delay-4' }));
  });

  it('shows the original TONE3000 art on the folder and individual pedal pages', () => {
    const origin = { toneId: 7, title: 'Imported capture', image: '/capture.jpg' };
    const stack = ['neural-nam', 'neural-inline-ir'].map(id => ({
      ...pedals[0], id, instanceId: id, name: 'Capture file', metadata: { tone3000: origin },
    }));
    render(<Harness stack={stack} />);
    for (const slug of ['tone3000', 'tone3000-ir']) {
      expect(block().querySelector(`[data-virtual-pedal-artwork="${slug}"]`)).toBeTruthy();
    }
    for (const pedal of stack) {
      swipeLeft();
      expect(page()).toBe(`pedal:${pedal.id}`);
      expect(block().querySelector('img[src="/capture.jpg"]')).toBeNull();
      expect(block().textContent).not.toContain(origin.title);
      expect(block().textContent).not.toContain(pedal.name);
    }
  });

  it('double taps the current preview to bypass the matching object', () => {
    const amp = withAmpStageUpdate(withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'head', { modelId: 'ampeg-vl501', enabled: true }), 'ir', { modelId: GTX_CAB_MODELS[0].id, enabled: true });
    render(<Harness stack={[...pedals, amp]} />);
    const doubleTap = () => {
      const pointer = { pointerId: 45, pointerType: 'touch', isPrimary: true, button: 0, clientX: 100, clientY: 50 };
      for (let i = 0; i < 2; i++) { fireEvent.pointerDown(block(), pointer); fireEvent.pointerUp(window, pointer); }
    };
    doubleTap();
    expect(onBypass).toHaveBeenCalledWith(1);
    swipeLeft();
    doubleTap();
    expect(onBypassObject).toHaveBeenLastCalledWith(1, { kind: 'pedal', instanceId: 'delay-0' });
    fireEvent.click(screen.getByRole('button', { name: 'V1 amp page' }));
    doubleTap();
    expect(onBypassObject).toHaveBeenLastCalledWith(1, { kind: 'amp-stage', stage: 'head' });
    fireEvent.click(screen.getByRole('button', { name: 'V1 cab page' }));
    doubleTap();
    expect(onBypassObject).toHaveBeenLastCalledWith(1, { kind: 'amp-stage', stage: 'ir' });
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('updates selected amp, NAM and cab artwork from the live stack and resets a removed pedal preview', async () => {
    const amp = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'head', { modelId: 'ampeg-vl501', enabled: true });
    const view = render(<Harness stack={[...pedals, amp]} />);
    fireEvent.click(screen.getByRole('button', { name: 'V1 amp page' }));
    expect(document.querySelector('[data-virtual-amp-model="ampeg-vl501"]')).toBeTruthy();
    const changed = withAmpStageUpdate(amp, 'head', { modelId: 'marshall-jcm800' });
    view.rerender(<Harness stack={[...pedals, changed]} />);
    expect(document.querySelector('[data-virtual-amp-model="marshall-jcm800"]')).toBeTruthy();
    const legacy = withAmpStageUpdate(changed, 'nam', { fileB: '/captures/legacy.nam', enabled: true });
    view.rerender(<Harness stack={[...pedals, legacy]} />);
    expect(screen.getByRole('img', { name: 'NAM' }).getAttribute('data-nam-artwork')).toBe('nam');
    const nam = withAmpStageUpdate(changed, 'nam', { fileA: '/captures/amp.nam', enabled: true,
      folderA: { id: 't3k', name: 'Capture', path: '/captures/amp.nam', artworkId: 'tone3000',
        tone3000: { toneId: 7, title: 'Capture', image: '/capture.jpg' } } });
    view.rerender(<Harness stack={[...pedals, nam]} />);
    expect(screen.getByRole('img', { name: 'Capture' }).getAttribute('src')).toContain('amp-previews/tone3000/thumbnail.png');
    expect(block().querySelector('img[src="/capture.jpg"]')).toBeNull();
    fireEvent.click(block());
    expect(onEdit).toHaveBeenLastCalledWith(1, { kind: 'amp-stage', stage: 'nam' });
    const cab = withAmpStageUpdate(nam, 'ir', { modelId: GTX_CAB_MODELS[0].id, enabled: true });
    view.rerender(<Harness stack={[...pedals, cab]} />);
    fireEvent.click(screen.getByRole('button', { name: 'V1 cab page' }));
    expect(block().querySelector('img')?.getAttribute('src')).toBe(cabArtwork(GTX_CAB_MODELS[0].id));
    const changedCab = withAmpStageUpdate(cab, 'ir', { modelId: GTX_CAB_MODELS[1].id });
    view.rerender(<Harness stack={[...pedals, changedCab]} />);
    expect(block().querySelector('img')?.getAttribute('src')).toBe(cabArtwork(GTX_CAB_MODELS[1].id));
    const cabCapture = withAmpStageUpdate(nam, 'ir', { cabFile: '/cab.wav', enabled: true,
      collection: { id: 'cab', name: 'Cab capture', path: '/cab.wav', artworkId: 'tone3000',
        tone3000: { toneId: 11, title: 'Cab capture', image: '/cab.jpg' } } });
    view.rerender(<Harness stack={[...pedals, cabCapture]} />);
    expect(block().querySelector('img')?.getAttribute('src')).toBe(cabArtwork('tone3000'));
    expect(block().textContent).not.toContain('Cab capture');
    fireEvent.click(screen.getByRole('button', { name: 'V1 pedals page' }));
    swipeLeft();
    view.rerender(<Harness stack={[]} />);
    expect(page()).toBe('pedals');
    fireEvent.click(block());
    expect(onEdit).toHaveBeenLastCalledWith(1);
  });
});
