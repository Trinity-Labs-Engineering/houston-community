import defaultAmpImage from '../../../../assets/amps/GTXAmp.svg?url';
import { getGTXAmpArtwork } from '../virtual-stack/gtxAmpArtwork';
import type { Pedal } from '../virtual-stack/types';

export function PrototypeAmpPreview({ amp, className = '' }: { amp?: Pedal | null; className?: string }) {
  const artwork = getGTXAmpArtwork(String(amp?.metadata?.prototypeAmpModelId ?? ''));
  return <img className={`prototype-amp-art ${className}`} src={artwork?.svgUrl ?? defaultAmpImage}
    alt={amp?.name ?? 'Amp preview'} draggable={false} loading="lazy" decoding="async" />;
}
