import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AmpStackDrawer } from '../../src/components/views/models/virtual-stack/AmpStackDrawer';
import { DEFAULT_STAGE_CONFIG } from '../../src/components/views/models/virtual-stack/ampStageConfig';
import type { AmpAssetFile } from '../../src/components/views/models/virtual-stack/types';
import { cabArtwork } from '../../src/components/views/models/virtual-stack/gtxCabModels';

const bundled: AmpAssetFile[] = Array.from({ length: 91 }, (_, index) => ({
  id: `bundled-${index}`, name: `Bundled ${index}`, kind: 'ir', path: `/guitarix/${index}.wav`,
  source: 'guitarix', collectionId: 'guitarix-library', collectionName: 'Guitarix Library',
}));
const imported: AmpAssetFile[] = [
  { id: 'one', name: 'My cabinet', kind: 'ir', path: '/imports/one.wav', source: 'file',
    collectionId: 'pack', collectionName: 'My pack' },
  { id: 'two', name: 'Other cabinet', kind: 'ir', path: '/imports/two.wav', source: 'file',
    collectionId: 'other-pack', collectionName: 'Other pack' },
];

function renderDrawer(irFiles = [...bundled, ...imported]) {
  const place = vi.fn();
  render(<AmpStackDrawer stage="ir" config={DEFAULT_STAGE_CONFIG} namFiles={[]} irFiles={irFiles}
    busy={false} loading={false} runtimeEnabled={false} onPlace={place} onEdit={vi.fn()}
    onRename={vi.fn()} onPointerDown={vi.fn()} dragHandleProps={{
      onPointerMove: vi.fn(), onPointerUp: vi.fn(), onPointerCancel: vi.fn(), onLostPointerCapture: vi.fn(),
    }} />);
  return place;
}

describe('cab drawer organization', () => {
  it('uses the generic cab model when a collection is not wholly TONE3000-attributed', () => {
    const files = [{ ...imported[0], assetSource: 't3k' as const },
      { ...imported[0], id: 'variant', path: '/imports/variant.wav', name: 'Second variant', assetSource: 'other' as const }];
    const place = renderDrawer(files);
    fireEvent.click(screen.getByRole('button', { name: 'IR' }));
    const card = screen.getByRole('button', { name: 'Choose My pack' });
    expect(screen.getAllByRole('button', { name: /^Choose / })).toHaveLength(1);
    expect(within(card).getByRole('img').getAttribute('src')).toBe(cabArtwork('ir'));
    fireEvent.click(card);
    expect(place).toHaveBeenCalledWith(expect.objectContaining({ kind: 'ir', file: files[0],
      collection: expect.objectContaining({ id: 'pack', files }) }));
    expect(files[1].assetSource).toBe('other');
    expect(screen.queryByRole('button', { name: 'Back to folders' })).toBeNull();
  });

  it('defaults to built-in cabinets and hides bundled IRs from both categories', () => {
    renderDrawer();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByRole('button', { name: 'Modelled' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByRole('button', { name: /^Choose / })).toHaveLength(11);
    expect(screen.queryByRole('button', { name: /Artemis IRs/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Choose Bundled/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'IR' }));
    expect(screen.getByRole('button', { name: 'IR' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: /Guitarix Library/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Choose Bundled/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back to cabs' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Modelled' }));
    expect(screen.getAllByRole('button', { name: /^Choose / })).toHaveLength(11);
  });

  it('selects imported collections directly and switches back to built-in models', () => {
    const place = renderDrawer();
    fireEvent.click(screen.getByRole('button', { name: 'IR' }));
    expect(screen.getAllByRole('button', { name: /^Choose / })).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Rename My cabinet' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Choose My pack' }));
    expect(place).toHaveBeenCalledWith(expect.objectContaining({ kind: 'ir', file: imported[0],
      collection: expect.objectContaining({ id: 'pack' }) }));
    expect(screen.queryByRole('button', { name: 'Back to folders' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Modelled' }));
    expect(screen.getByRole('button', { name: 'Choose 4x12' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'IR' }));
    expect(screen.getByRole('button', { name: 'Choose My pack' })).toBeTruthy();
  });

  it('keeps cabinets available when file libraries are empty', () => {
    renderDrawer([]);
    expect(screen.getAllByRole('button', { name: /^Choose / })).toHaveLength(11);
    fireEvent.click(screen.getByRole('button', { name: 'IR' }));
    expect(screen.getByText('No files available')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Modelled' }));
    expect(screen.getByRole('button', { name: 'Choose 4x12' })).toBeTruthy();
  });
});
