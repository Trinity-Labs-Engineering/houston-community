import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  VirtualPedalArtwork,
  preloadVirtualPedalArtwork,
  virtualPedalArtworkSlug,
  virtualPedalBypassPlacement,
  virtualPedalControlPlacements,
  virtualPedalParameterCount,
} from '../../src/components/views/models/pedals/VirtualPedalArtwork';
import {
  SvgKnobControl,
  VIRTUAL_PEDAL_KNOB_LAYOUTS,
} from '../../src/components/views/models/pedals/SvgKnobControl';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';
import namFrame from '../../src/assets/nam-capture-preview.svg';
import irFrame from '../../src/assets/ir-capture-preview.svg';
import { VIRTUAL_PEDALS } from '../../src/lib/presetPedalCatalog';
import { isVirtualPedalDrawerVisible } from '../../src/lib/virtualPedalCategories';

function makePedal(parameterCount: number): Pedal {
  return {
    id: `pedal-${parameterCount}`,
    name: 'Test Drive',
    type: 'drive',
    color: '#ef4444',
    shape: 'rounded',
    parameterDefs: Array.from({ length: parameterCount }, (_, index) => ({
      key: `parameter-${index}`,
      label: `Parameter ${index}`,
      min: 0,
      max: 1,
    })),
  };
}

describe('VirtualPedalArtwork', () => {
  it.each(['nam', 'ir'])('shows the %s capture face on the loop and falls back when the photo fails', kind => {
    const pedal = { ...makePedal(0), id: kind === 'ir' ? 'neural-inline-ir' : 'neural-nam',
      metadata: { tone3000: { toneId: 1, title: 'Drive Capture', creator: '@player', image: '/cover.jpg' } } };
    const view = render(<VirtualPedalArtwork pedal={pedal} loopPreview />);
    expect(view.container.textContent).toBe('Drive Capture@player');
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe(kind === 'nam' ? namFrame : irFrame);
    expect(view.container.querySelector('[data-virtual-pedal-renderer="capture-preview"]')).toBeTruthy();
    fireEvent.error(view.container.querySelector('img[src="/cover.jpg"]')!);
    expect(view.container.querySelector('img[src="/cover.jpg"]')).toBeNull();
    expect(screen.getByAltText('TONE3000')).toBeTruthy();
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe(kind === 'nam' ? namFrame : irFrame);
    expect(view.container.textContent).toBe('Drive Capture@player');
    view.rerender(<VirtualPedalArtwork pedal={pedal} />);
    expect(view.container.querySelector('[data-virtual-pedal-renderer="capture-preview"]')).toBeNull();
  });

  it.each([
    { nam_source: 't3k' }, { nam_import_origin: 'api' }, { nam_collection_id: 'tone3000:123' },
  ])('shows the TONE3000 face for a saved capture without a photo (%o)', provenance => {
    const pedal = { ...makePedal(0), id: 'neural-nam', name: 'Saved Drive',
      metadata: { nam_path: '/pedals/drive.nam', ...provenance } };
    const view = render(<VirtualPedalArtwork pedal={pedal} loopPreview />);
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe(namFrame);
    expect(screen.getByAltText('TONE3000')).toBeTruthy();
    expect(screen.getByText('Saved Drive')).toBeTruthy();
  });

  it('uses the generic NAM face for a local file in a folder', () => {
    const pedal = { ...makePedal(0), id: 'neural-nam',
      metadata: { nam_path: '/pedals/drive.nam', nam_source: 'other', nam_collection_id: 'user:My Drives' } };
    const view = render(<VirtualPedalArtwork pedal={pedal} loopPreview />);
    expect(view.container.querySelector('img')?.getAttribute('src')).toContain('nam-168.png');
  });

  it.each(['L1 Tremolo – Detail', 'NAM', 'Digital Delay'])('keeps LTVIR artwork when named %s', name => {
    const pedal = VIRTUAL_PEDALS.find(p => p.id === 'mod-ltvir')!;
    const saved = { ...pedal, name, metadata: { ltvir_path: '/data/LTVIR/a.vir' } };
    expect(virtualPedalArtworkSlug(saved)).toBe('ltvir');
    const { container, rerender } = render(<VirtualPedalArtwork pedal={saved} loopPreview />);
    expect(container.querySelector('img')?.getAttribute('src')).toContain('ltvir-168.png');
    expect(container.querySelector('strong')?.textContent).toBe(name);
    rerender(<VirtualPedalArtwork pedal={saved} interactive />);
    expect(container.querySelector('[data-pedal-control-layer="rate"]')).toBeTruthy();
    expect(container.querySelector('[data-pedal-control-layer="position"]')).toBeTruthy();
    expect(container.querySelector('[data-pedal-control-layer="mix"]')).toBeTruthy();
  });

  it('maps the five Dual LTVIR knobs and nickel bypass to the board master', () => {
    const pedal = VIRTUAL_PEDALS.find(p => p.id === 'mod-ltvir-dual')!;
    expect(virtualPedalArtworkSlug(pedal)).toBe('ltvir-dual');
    expect(virtualPedalControlPlacements(pedal).map(({ parameterKey, x, y }) =>
      [parameterKey, Math.round(x * 168), Math.round(y * 220)])).toEqual([
      ['rate_a', 35, 43], ['mix', 84, 43], ['rate_b', 133, 43], ['mix_a', 51, 91], ['mix_b', 117, 91],
    ]);
    expect(virtualPedalBypassPlacement(pedal)).toMatchObject({ x: .5, y: 185 / 220 });
    const { container, rerender } = render(<VirtualPedalArtwork pedal={pedal} />);
    expect(container.querySelector('img')?.getAttribute('src')).toContain('ltvir-dual-168.png');
    rerender(<VirtualPedalArtwork pedal={pedal} interactive previewParameters={{ rate_a: 2, rate_b: 0 }} />);
    expect(container.querySelectorAll('[data-pedal-control-layer]')).toHaveLength(5);
    for (const [key, angle] of [['rate-a', 0], ['rate-b', -135], ['mix', 135]]) {
      const grip = container.querySelector<HTMLElement>(`[data-pedal-control-layer="${key}"]`);
      expect(grip?.style.transform).toBe(`rotate(${angle}deg)`);
    }
  });

  it('loads preview and focus artwork for every supported pedal in the drawer', () => {
    const pedals = VIRTUAL_PEDALS.filter(isVirtualPedalDrawerVisible);
    for (const pedal of pedals) {
      const slug = virtualPedalArtworkSlug(pedal);
      expect(slug, pedal.name).not.toBeNull();
      const { container, rerender, unmount } = render(<VirtualPedalArtwork pedal={pedal} />);
      if (['studio_compressor', 'fet_compressor', 'opto_compressor', 'harmonic_tremolo', 'virtual_capo'].includes(slug!)) {
        const renderer = slug === 'virtual_capo' ? 'virtual-capo' : slug === 'harmonic_tremolo' ? 'harmonic-tremolo' : 'compressor';
        expect(container.querySelector(`[data-virtual-pedal-renderer="${renderer}"]`)).toBeTruthy();
        const knobs = pedal.parameterDefs!.filter(parameter => parameter.key !== 'bass_mode');
        expect(virtualPedalControlPlacements(pedal)).toHaveLength(knobs.length);
        rerender(<VirtualPedalArtwork pedal={pedal} interactive />);
        for (const parameter of knobs) {
          expect(container.querySelector(`[data-pedal-control-layer="${parameter.key}"]`)).toBeTruthy();
        }
        unmount();
        continue;
      }
      if (slug === 'artemis-eq') {
        expect(container.querySelector('[data-virtual-pedal-renderer="eq"]')).toBeTruthy();
        expect(container.querySelector('svg path')).toBeTruthy();
        rerender(<VirtualPedalArtwork pedal={pedal} interactive />);
        expect(virtualPedalControlPlacements(pedal)).toEqual([]);
        unmount();
        continue;
      }
      expect(container.querySelector('img')?.getAttribute('src'), pedal.name).toContain(`${slug}-168.png`);
      rerender(<VirtualPedalArtwork pedal={pedal} interactive />);
      expect(container.querySelector('[data-virtual-pedal-renderer="layers"]'), pedal.name).toBeTruthy();
      const placements = virtualPedalControlPlacements(pedal);
      expect(placements.length, pedal.name).toBeGreaterThan(0);
      for (const placement of placements) {
        expect(container.querySelector(`[data-pedal-control-layer="${placement.slug}"]`), `${pedal.name}: ${placement.slug}`).toBeTruthy();
      }
      unmount();
    }
  });

  it('connects EHX Hogsfoot to the Vintage Bass Boost skin and its DSP controls', () => {
    const pedal = VIRTUAL_PEDALS.find(({ name }) => name === 'EHX Hogsfoot')!;
    expect(virtualPedalArtworkSlug(pedal)).toBe('ehx-hogsfoot');
    expect(pedal.parameterDefs?.map(({ gtx_name }) => gtx_name)).toEqual(['hogsfoot.Volume', 'hogsfoot.wet_dry']);
    expect(virtualPedalControlPlacements(pedal).map(({ slug, parameterKey, x, y }) => ({ slug, parameterKey, x, y }))).toEqual([
      { slug: 'volume', parameterKey: 'volume', x: 48 / 168, y: 65 / 220 },
      { slug: 'mix', parameterKey: 'mix', x: 120 / 168, y: 65 / 220 },
    ]);
    const { container } = render(<VirtualPedalArtwork pedal={pedal} interactive previewParameters={{ volume: 1, mix: 0 }} />);
    expect(container.querySelector<HTMLElement>('[data-pedal-control-layer="volume"]')?.style.transform).toBe('rotate(135deg)');
    expect(container.querySelector<HTMLElement>('[data-pedal-control-layer="mix"]')?.style.transform).toBe('rotate(-135deg)');
  });

  it.each([
    ['spring_reverb', 'Spring Reverb', 'reverb', 5, 'spring-reverb'],
    ['plate_reverb', 'Dattorro Plate', 'reverb', 4, 'dattorro-plate'],
    ['hall_reverb', 'Zita Hall', 'reverb', 5, 'zita-hall'],
    ['ambient_reverb', 'JP Ambient', 'reverb', 6, 'jp-ambient'],
    ['phase90', 'Phase 90', 'mod', 2, 'phase-90'],
    ['klon_centaur', 'Klon Centaur', 'drive', 3, 'klon-centaur'],
  ])('exposes %s with audition defaults and interactive artwork', (id, name, category, count, slug) => {
    const matches = VIRTUAL_PEDALS.filter((pedal) => pedal.id === id);
    expect(matches).toHaveLength(1);
    const pedal = matches[0];
    expect(pedal.name).toBe(name);
    expect(pedal.type).toBe(category);
    expect(pedal.parameterDefs).toHaveLength(count);
    for (const parameter of pedal.parameterDefs!) {
      expect(parameter.gtx_name).toBe(`${id}.${parameter.key}`);
      expect(parameter.default_value).toBeGreaterThanOrEqual(parameter.min);
      expect(parameter.default_value).toBeLessThanOrEqual(parameter.max);
      expect(pedal.parameters?.[parameter.key]).toBe(parameter.default_value);
    }
    expect(virtualPedalArtworkSlug(pedal)).toBe(slug);
    expect(virtualPedalControlPlacements(pedal).map(({ parameterKey }) => parameterKey).sort())
      .toEqual(pedal.parameterDefs!.map(({ key }) => key).sort());
    const { container, rerender } = render(<VirtualPedalArtwork pedal={pedal} />);
    expect(container.querySelector('img')?.getAttribute('src')).toContain(`${slug}-168.png`);
    rerender(<VirtualPedalArtwork pedal={pedal} interactive />);
    expect(container.querySelector('[data-virtual-pedal-renderer="layers"]')).toBeTruthy();
    expect(container.querySelectorAll('[data-pedal-control-layer]')).toHaveLength(count + (id === 'plate_reverb' ? 1 : 0));
    expect(container.querySelector('[data-virtual-pedal-fallback]')).toBeNull();
  });

  it('slides Spring Reverb Character horizontally through its three DSP positions', () => {
    const pedal = VIRTUAL_PEDALS.find(({ id }) => id === 'spring_reverb')!;
    const placement = virtualPedalControlPlacements(pedal).find(({ slug }) => slug === 'character')!;
    expect(placement).toMatchObject({ parameterKey: 'character', orientation: 'horizontal', width: 60 / 168, height: 28 / 220 });
    const { container, rerender } = render(<VirtualPedalArtwork pedal={pedal} interactive previewParameters={{ character: 0 }} />);
    const layer = () => container.querySelector<HTMLElement>('[data-pedal-control-layer="character"]')!;
    expect(layer().style.transform).toMatch(/^translateX\(-/);
    rerender(<VirtualPedalArtwork pedal={pedal} interactive previewParameters={{ character: 1 }} />);
    expect(layer().style.transform).toBe('translateX(0%)');
    rerender(<VirtualPedalArtwork pedal={pedal} interactive previewParameters={{ character: 2 }} />);
    expect(layer().style.transform).toMatch(/^translateX\([\d.]+%\)$/);
    const bypass = virtualPedalBypassPlacement(pedal)!;
    expect(bypass.y - bypass.height / 2).toBeGreaterThan(placement.y + placement.height / 2);
  });

  it('links the Dattorro Plate meter to Mix using the supplied needle angles', () => {
    const pedal = VIRTUAL_PEDALS.find(({ id }) => id === 'plate_reverb')!;
    const { container, rerender } = render(<VirtualPedalArtwork pedal={pedal} interactive previewParameters={{ mix: 0 }} />);
    const needle = () => container.querySelector<HTMLElement>('[data-pedal-control-layer="meter"]')!;
    expect(needle().style.transform).toBe('rotate(-55deg)');
    rerender(<VirtualPedalArtwork pedal={pedal} interactive previewParameters={{ mix: 100 }} />);
    expect(needle().style.transform).toBe('rotate(55deg)');
  });

  it.each([
    ['phase90', 'rate', 48, 56],
    ['klon_centaur', 'gain', 37, 45],
    ['klon_centaur', 'level', 131, 45],
  ])('aligns %s %s with the current focus graphics', (id, parameterKey, x, y) => {
    const pedal = VIRTUAL_PEDALS.find((entry) => entry.id === id)!;
    expect(virtualPedalControlPlacements(pedal).find((entry) => entry.parameterKey === parameterKey))
      .toMatchObject({ x: x / 168, y: y / 220 });
    if (id === 'klon_centaur') {
      expect(virtualPedalBypassPlacement(pedal)).toMatchObject({ x: 118 / 168, y: 168 / 220 });
    }
  });

  it.each([
    ['Muff', 'muff', ['muff.Level', 'muff.Tone']],
    ['Big Muff Pi', 'big-muff-pi', ['bmp.Sustain', 'bmp.Tone', 'bmp.Volume']],
    ['Buzz', 'buzz', ['buzz.Level', 'buzz.wet_dry']],
    ['Hornet', 'hornet', ['hornet.Fuzz', 'hornet.Level', 'hornet.Sustain']],
    ['Scream', 'scream', ['scream.Scream']],
  ])('exposes restored fuzz %s with its artwork and all Guitarix controls', (name, slug, sourceParameters) => {
    const pedal = VIRTUAL_PEDALS.find((entry) => entry.name === name)!;
    expect(VIRTUAL_PEDALS.filter((entry) => entry.name === name)).toHaveLength(1);
    expect(pedal).toBeDefined();
    expect(pedal.type).toBe('fuzz');
    expect(pedal.parameterDefs?.map((parameter) => parameter.gtx_name)).toEqual(sourceParameters);
    expect(virtualPedalArtworkSlug(pedal)).toBe(slug);
    expect(virtualPedalControlPlacements(pedal).map((placement) => placement.parameterKey).sort())
      .toEqual(pedal.parameterDefs!.map((parameter) => parameter.key).sort());
    const { container, rerender } = render(<VirtualPedalArtwork pedal={pedal} />);
    expect(container.querySelector('img')?.getAttribute('src')).toContain(`${slug}-168.png`);
    rerender(<VirtualPedalArtwork pedal={pedal} interactive />);
    expect(container.querySelector('[data-virtual-pedal-renderer="layers"]')).toBeTruthy();
    expect(container.querySelectorAll('[data-pedal-control-layer]').length).toBe(sourceParameters.length);
  });

  it('starts Buzz fully wet and preserves existing fuzz template IDs and categories', () => {
    expect(VIRTUAL_PEDALS.find((pedal) => pedal.name === 'Buzz')?.parameters?.mix).toBe(100);
    for (const [name, category] of [['Astrofuzz', 'drive'], ['Bias Fuzz', 'fuzz']]) {
      const pedals = VIRTUAL_PEDALS.filter((pedal) => pedal.name === name);
      expect(pedals).toHaveLength(1);
      expect(pedals[0].type).toBe(category);
    }
    expect(VIRTUAL_PEDALS.find((pedal) => pedal.name === 'Axface')?.id).toBe('fuzz1');
    expect(VIRTUAL_PEDALS.find((pedal) => pedal.name === 'Sustainer')?.id).toBe('fuzz11');
  });

  it('connects Pitch Shift to the new artwork with Wet and Dry in artwork order', async () => {
    const pedal = VIRTUAL_PEDALS.find(({ name }) => name === 'Pitch Shift')!;
    expect(virtualPedalArtworkSlug(pedal)).toBe('pitch-shifter');
    expect(virtualPedalControlPlacements(pedal).map(({ parameterKey, x, y }) => ({ parameterKey, x, y }))).toEqual([
      { parameterKey: 'detune', x: 37 / 168, y: 63 / 220 },
      { parameterKey: 'wet', x: 84 / 168, y: 63 / 220 },
      { parameterKey: 'dry', x: 131 / 168, y: 63 / 220 },
    ]);
    const { container, rerender } = render(<VirtualPedalArtwork pedal={pedal} showName />);
    expect(container.querySelector('img')?.getAttribute('src')).toContain('pitch-shifter-168.png');
    rerender(<VirtualPedalArtwork pedal={pedal} interactive previewParameters={{ detune: 12, wet: 100, dry: 0 }} />);
    expect(container.querySelector<HTMLElement>('[data-pedal-control-layer="detune"]')?.style.transform).toBe('rotate(135deg)');
    expect(container.querySelector<HTMLElement>('[data-pedal-control-layer="wet"]')?.style.transform).toBe('rotate(135deg)');
    expect(container.querySelector<HTMLElement>('[data-pedal-control-layer="dry"]')?.style.transform).toBe('rotate(-135deg)');
  });

  it('retains NAM artwork and gain controls for model-named cards', async () => {
    const template = VIRTUAL_PEDALS.find(({ name }) => name === 'NAM')!;
    const pedal = { ...template, name: 'Tube Screamer', parameters: { input: -40, output: 20 } };
    expect(virtualPedalArtworkSlug(template)).toBe('nam');
    expect(virtualPedalArtworkSlug(pedal)).toBe('nam');
    expect(virtualPedalControlPlacements(pedal).map(({ parameterKey }) => parameterKey)).toEqual(['input', 'output']);
    const { container, rerender } = render(<VirtualPedalArtwork pedal={pedal} showName />);
    expect(container.querySelector('img')?.getAttribute('src')).toContain('nam-168.png');
    expect(screen.getByText('Tube Screamer')).toBeTruthy();
    rerender(<VirtualPedalArtwork pedal={pedal} interactive bypassed showName />);
    expect(container.querySelector<HTMLElement>('[data-pedal-control-layer="input-gain"]')?.style.transform).toBe('rotate(-135deg)');
    expect(container.querySelector<HTMLElement>('[data-pedal-control-layer="output-gain"]')?.style.transform).toBe('rotate(135deg)');
    expect(container.querySelector('[data-virtual-pedal-artwork="nam"]')?.getAttribute('style')).toContain('opacity: 0.5');
  });

  it('renders the TONE3000 companion skin with working NAM gain controls', async () => {
    const template = VIRTUAL_PEDALS.find(({ name }) => name === 'NAM')!;
    const pedal = { ...template, name: 'Model Capture', metadata: { nam_source: 't3k' } };
    expect(virtualPedalArtworkSlug(pedal)).toBe('tone3000');
    expect(virtualPedalControlPlacements(pedal).map(({ parameterKey }) => parameterKey)).toEqual(['input', 'output']);
    const { container, rerender } = render(<VirtualPedalArtwork pedal={pedal} showName />);
    expect(container.querySelector('img')?.getAttribute('src')).toContain('tone3000-168.png');
    expect(screen.getByText('Model Capture')).toBeTruthy();
    rerender(<VirtualPedalArtwork pedal={pedal} interactive showName previewParameters={{ input: 20, output: -40 }} />);
    expect(container.querySelector<HTMLElement>('[data-pedal-control-layer="input-gain"]')?.style.transform).toBe('rotate(135deg)');
    expect(container.querySelector<HTMLElement>('[data-pedal-control-layer="output-gain"]')?.style.transform).toBe('rotate(-135deg)');
    expect(screen.getByText('Model Capture')).toBeTruthy();
  });

  it.each([
    ['GCB 95', 'gcb-95', 'hotpotz'],
    ['Tear Child', 'crybaby', 'wah'],
    ['Wau', 'roland-wah', 'wah'],
    ['Wah', 'wah', 'wah'],
  ])('maps every %s control and moves its treadle across the sweep range', (name, slug, sweep) => {
    const pedal = VIRTUAL_PEDALS.find(pedal => pedal.name === name)!;
    expect(virtualPedalArtworkSlug(pedal)).toBe(slug);
    const placements = virtualPedalControlPlacements(pedal);
    expect(placements.map(control => control.parameterKey)).toEqual(pedal.parameterDefs!.map(def => def.key));
    expect(placements.find(control => control.parameterKey === sweep)).toMatchObject({ kind: 'fader', orientation: 'vertical' });
    const parameter = pedal.parameterDefs!.find(def => def.key === sweep)!;
    const { container, rerender } = render(<VirtualPedalArtwork pedal={pedal} interactive previewParameters={{ [sweep]: parameter.min }} />);
    const tread = container.querySelector<HTMLElement>('[data-wah-tread]')!;
    expect(container.querySelector('[data-wah-position]')?.getAttribute('data-wah-position')).toBe('0');
    const heel = tread.style.transform;
    rerender(<VirtualPedalArtwork pedal={pedal} interactive previewParameters={{ [sweep]: (parameter.min + parameter.max) / 2 }} />);
    expect(Number(container.querySelector('[data-wah-position]')!.getAttribute('data-wah-position'))).toBeCloseTo(0.5);
    const middle = tread.style.transform;
    rerender(<VirtualPedalArtwork pedal={pedal} interactive previewParameters={{ [sweep]: parameter.max }} />);
    expect(container.querySelector('[data-wah-position]')?.getAttribute('data-wah-position')).toBe('1');
    expect(new Set([heel, middle, tread.style.transform]).size).toBe(3);
    rerender(<VirtualPedalArtwork pedal={pedal} />);
    expect(container.querySelector('img')?.getAttribute('src')).toContain(slug + '-168.png');
  });

  it('loads the exact assembly for a named pedal', async () => {
    const tubeScreamer = { ...makePedal(3), name: 'Tube Screamer' };
    expect(virtualPedalArtworkSlug(tubeScreamer)).toBe('tube-screamer');
    await expect(preloadVirtualPedalArtwork(tubeScreamer)).resolves.toBeUndefined();
    const { container } = render(<VirtualPedalArtwork pedal={tubeScreamer} />);
    expect(container.querySelector('[data-virtual-pedal-renderer="flattened"] img')).toBeTruthy();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('reports every exposed parameter instead of collapsing pedals by knob count', () => {
    expect(virtualPedalParameterCount(makePedal(0))).toBe(0);
    expect(virtualPedalParameterCount(makePedal(3))).toBe(3);
    expect(virtualPedalParameterCount(makePedal(9))).toBe(9);
    expect(virtualPedalParameterCount({
      ...makePedal(0),
      parameters: { gain: 0.5, tone: 0.5 },
    })).toBe(2);
  });

  it('matches artwork controls by source parameter rather than catalog order', () => {
    const pedal: Pedal = {
      ...makePedal(3),
      name: 'Tube Screamer',
      parameterDefs: [
        { key: 'drive', label: 'Drive', gtx_name: 'ts9sim.drive', min: 0, max: 1 },
        { key: 'level', label: 'Level', gtx_name: 'ts9sim.level', min: 0, max: 1 },
        { key: 'tone', label: 'Tone', gtx_name: 'ts9sim.tone', min: 0, max: 1 },
      ],
    };
    const placements = virtualPedalControlPlacements(pedal);
    expect(placements.map(({ parameterKey }) => parameterKey)).toEqual(['drive', 'tone', 'level']);
    expect(placements.find(({ parameterKey }) => parameterKey === 'tone')).toMatchObject({
      x: 0.5,
      y: 82 / 220,
      width: 38 / 168,
    });
  });

  it('uses positioned controls metadata for every generated pedal control', () => {
    const pedal: Pedal = {
      ...makePedal(5),
      name: 'Digital Delay',
      parameterDefs: [
        { key: 'tempo', label: 'Tempo', gtx_name: 'dide.bpm', min: 24, max: 360 },
        { key: 'highpass', label: 'Highpass', gtx_name: 'dide.highpass', min: 20, max: 20000 },
        { key: 'lowpass', label: 'Lowpass', gtx_name: 'dide.howpass', min: 20, max: 20000 },
        { key: 'level', label: 'Level', gtx_name: 'dide.level', min: 1, max: 100 },
        { key: 'feedback', label: 'Feedback', gtx_name: 'dide.feedback', min: 1, max: 100 },
      ],
    };
    const placements = virtualPedalControlPlacements(pedal);
    expect(placements).toHaveLength(5);
    expect(placements.every(({ x, y, width, height }) => (
      [x, y, width, height].every(Number.isFinite)
    ))).toBe(true);
    expect(placements.map(({ parameterKey }) => parameterKey)).toEqual([
      'tempo', 'highpass', 'lowpass', 'level', 'feedback',
    ]);
  });

  it('moves cropped fader layers without mounting the source SVG', () => {
    const pedal = VIRTUAL_PEDALS.find(({ name }) => name === '4-Band EQ')!;
    const parameter = pedal.parameterDefs![0];
    const placement = virtualPedalControlPlacements(pedal)[0];
    const { container, rerender } = render(
      <VirtualPedalArtwork pedal={pedal} interactive previewParameters={{ [parameter.key]: parameter.min }} />,
    );
    const layer = container.querySelector<HTMLElement>(`[data-pedal-control-layer="${placement.slug}"]`)!;
    expect(layer.style.transform).toMatch(/^translateY\([\d.]+%\)$/);
    rerender(<VirtualPedalArtwork pedal={pedal} interactive previewParameters={{ [parameter.key]: parameter.max }} />);
    expect(layer.style.transform).toMatch(/^translateY\(-[\d.]+%\)$/);
    expect(container.querySelector('svg')).toBeNull();
  });

  it('keeps every interactive overlay aligned to a supplied mockup position', () => {
    for (let count = 1; count <= 6; count += 1) {
      expect(VIRTUAL_PEDAL_KNOB_LAYOUTS[count]).toHaveLength(count);
      VIRTUAL_PEDAL_KNOB_LAYOUTS[count].forEach((position) => {
        expect(position.x).toBeGreaterThan(0);
        expect(position.x).toBeLessThan(1);
        expect(position.y).toBeGreaterThan(0);
        expect(position.y).toBeLessThan(1);
        expect(position.size).toBeGreaterThan(0);
      });
    }
    expect(VIRTUAL_PEDAL_KNOB_LAYOUTS[1][0]).toEqual({
      x: 0.499486,
      y: 0.298160,
      size: 0.475767,
    });
    expect(VIRTUAL_PEDAL_KNOB_LAYOUTS[6][5]).toEqual({
      x: 0.754080,
      y: 0.473217,
      size: 0.242945,
    });
  });

  it('renders a styled fallback for effects whose artwork is deferred', () => {
    const { container } = render(<VirtualPedalArtwork pedal={makePedal(2)} bypassed />);
    expect(screen.getByText('Test Drive')).toBeTruthy();
    expect(container.querySelector('[data-virtual-pedal-fallback="true"]')).toBeTruthy();
    expect(container.querySelector('[data-virtual-pedal-artwork="fallback"]')?.getAttribute('style')).toContain('grayscale');
    expect(container.firstElementChild?.className).toContain('bg-transparent');
  });

  it('composites independent cropped PNG layers for duplicate pedal instances', () => {
    const pedal = { ...makePedal(3), name: 'Tube Screamer' };
    const { container } = render(<><VirtualPedalArtwork pedal={pedal} interactive /><VirtualPedalArtwork pedal={pedal} interactive /></>);
    expect(container.querySelectorAll('[data-virtual-pedal-renderer="layers"]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-pedal-control-layer="drive"]')).toHaveLength(2);
    expect(container.querySelector('svg')).toBeNull();
  });
});

describe('SvgKnobControl', () => {
  it('rotates the canonical knob across the 128-position sweep without showing a value', () => {
    const onChange = vi.fn();
    const { container, rerender } = render(
      <SvgKnobControl value={0} min={0} max={127} label="Gain" onChange={onChange} />,
    );
    expect(container.querySelector('img')?.style.transform).toBe('rotate(-135deg)');
    expect(screen.getByText('Gain')).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();

    rerender(<SvgKnobControl value={127} min={0} max={127} label="Gain" onChange={onChange} />);
    expect(container.querySelector('img')?.style.transform).toBe('rotate(135deg)');
  });
});
