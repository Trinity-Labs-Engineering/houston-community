import type { ReactNode } from 'react';
import toneWordmark from '../../../../assets/tone3000-wordmark.svg';
import { ToneBlock } from '../tone3000/ToneBlock';
import { CapturePotFace } from './CapturePot';
import { getGTXAmpArtwork } from './gtxAmpArtwork';
import type { RuntimeControl } from './ampStageControls';
import type { AmpAssetFile } from './types';

export function namGainPosition(control?: RuntimeControl, value = control?.value) {
  return control && value !== undefined
    ? Math.max(0, Math.min(1, (value - control.min) / (control.max - control.min || 1)))
    : 0.5;
}

interface NamArtworkProps {
  name: string;
  artworkId?: string;
  origin?: AmpAssetFile['tone3000'];
}

export function NamAmpArtwork({ name, artworkId, origin, slotLabel = '', gains, tones, sharedControl, compact = false, caption }: NamArtworkProps & {
  slotLabel?: string; gains: ReactNode; tones: ReactNode; sharedControl?: ReactNode; compact?: boolean; caption?: string;
}) {
  const kind = origin || artworkId === 'tone3000' ? 'tone3000' : 'nam';
  return <div className="nam-native-frame capture-stage-face" data-nam-face={kind} data-compact={compact || undefined} data-amp-artwork-fit="contain">
    <div className="nam-face-brand" role="img" aria-label={caption || name} data-nam-artwork={kind}>
      {kind === 'tone3000' ? <div className="nam-capture-thumbnail">
        {origin ? <ToneBlock origin={origin} kind="nam" /> : <img src={toneWordmark} alt="" className="absolute inset-0 m-auto w-2/3" />}
      </div> : <svg viewBox="220 136 707 305" aria-hidden="true">
        <use href={getGTXAmpArtwork('nam')!.detailBackgroundUrl + '#nam-network-grille'} />
      </svg>}
      {(caption || slotLabel || kind === 'nam') && <strong title={caption}>{caption || slotLabel.trim() || 'NAM'}</strong>}
    </div>
    <div className="nam-control-banks" data-shared-control={Boolean(sharedControl) || undefined} aria-hidden={compact || undefined}>
      <div className="nam-pot-bank" data-bank="gain" role="group" aria-label={`${slotLabel}Gain`}>
        <span className="capture-bank-label" aria-hidden="true">Gain</span>
        {gains}
      </div>
      <div className="nam-pot-bank" data-bank="tone" role="group" aria-label={`${slotLabel}Tone Stack`}>
        <span className="capture-bank-label" aria-hidden="true">Tone Stack</span>
        {tones}
      </div>
      {sharedControl && <div className="nam-pot-bank" role="group" aria-label="Shared Dual NAM Control">
        <span className="capture-bank-label" aria-hidden="true">Dual NAM</span>
        {sharedControl}
      </div>}
    </div>
  </div>;
}

export function NamAmpPreview({ name, artworkId, origin, slot, input, output, tones = [] }: NamArtworkProps & {
  slot?: 'A' | 'B'; input?: RuntimeControl; output?: RuntimeControl; tones?: RuntimeControl[];
}) {
  return <div className="nam-native-panel pointer-events-none">
    <NamAmpArtwork name={name} artworkId={artworkId} origin={origin} compact caption={slot ? `${slot} · ${name}` : undefined}
      gains={<>
        <CapturePotFace label="Input" fraction={namGainPosition(input)} />
        <CapturePotFace label="Output" fraction={namGainPosition(output)} />
      </>}
      tones={['Bass', 'Middle', 'Treble'].map((label, index) =>
        <CapturePotFace key={label} label={label} fraction={namGainPosition(tones[index])} />)} />
  </div>;
}
