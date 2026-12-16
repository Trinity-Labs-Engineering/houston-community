import type { Pedal } from './types';
import { CapturePot } from './CapturePot';
import { standaloneNamArtworkSlug, isInlineIr } from '../../../../lib/standaloneNamPedal';

const bands = ['Bass', 'Middle', 'Treble'] as const;

interface ToneControlProps {
  pedal: Pedal;
  onChange: (key: string, value: number) => void;
  onPreview?: (key: string, value: number, interaction: string, sequence: number) => void;
}

export function captureToneBands(pedal: Pedal, prefix: string) {
  return bands.map(label => {
    const key = prefix + label.toLowerCase();
    return { key, label, gtxName: key, parameterName: key, min: -12, max: 12, step: 0.1,
      value: pedal.parameters?.[key] ?? 0, defaultValue: 0 };
  });
}

export function CaptureTonePedal({ pedal, photo, name, onChange, onPreview }: ToneControlProps & {
  photo?: string; name: string;
}) {
  return <section aria-label="Tone stack" data-no-swipe="true" className="capture-tone-pedal"
    data-skin={isInlineIr(pedal) ? 'ir' : standaloneNamArtworkSlug(pedal)}>
    <div className="capture-tone-photo">
      {photo && <img key={photo} src={photo} alt={`Capture photo of ${name}`} draggable={false}
        referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} />}
    </div>
    <div className="capture-tone-pots">
      {captureToneBands(pedal, 'tone_').map(control => <CapturePot key={control.key} control={control}
        onChange={onChange} onPreview={onPreview} />)}
    </div>
  </section>;
}
