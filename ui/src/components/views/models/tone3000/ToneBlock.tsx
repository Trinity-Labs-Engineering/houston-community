import { useState } from 'react';
import wordmark from '../../../../assets/tone3000-wordmark.svg';
import mark from '../../../../assets/tone3000-mark.svg';
import type { ToneAssetOrigin } from '../../../../lib/tone3000';

export function rememberWordmark() {
  try { sessionStorage.setItem('houston.tone3000.wordmark', 'seen'); } catch { /* Storage is optional. */ }
}

function hasSeenWordmark() {
  try { return sessionStorage.getItem('houston.tone3000.wordmark') === 'seen'; } catch { return false; }
}

export function toneOrigin(value: unknown): ToneAssetOrigin | undefined {
  if (value && typeof value === 'object' && 'toneId' in value && typeof value.toneId === 'number'
    && 'title' in value && typeof value.title === 'string') {
    return value as ToneAssetOrigin;
  }
}

export function ToneBlock({ origin, kind }: { origin: ToneAssetOrigin; kind: 'nam' | 'ir' }) {
  const [compact] = useState(hasSeenWordmark);
  return <span className="absolute inset-0 flex items-center justify-center overflow-hidden rounded-[inherit] bg-neutral-900 text-white">
    {origin.image && <img key={origin.image} src={origin.image} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover"
      referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} />}
    <img src={compact ? mark : wordmark} alt="TONE3000" onLoad={compact ? undefined : rememberWordmark}
      className={'absolute right-1 top-1 max-w-full rounded bg-black/85 p-1 ' + (compact ? 'w-10' : 'w-24')} />
    <span className="absolute inset-x-0 bottom-0 grid bg-black/85 px-2 py-1 leading-tight">
      <strong className="truncate">{origin.title}</strong>
      <small className="flex items-center gap-1 truncate">
        {origin.creatorAvatar && <img className="h-4 w-4 rounded-full object-cover" src={origin.creatorAvatar} alt="" referrerPolicy="no-referrer" />}
        {[origin.gear?.replace('amp-cab', 'Amp + Cab'), kind.toUpperCase(), origin.creator && '@' + origin.creator].filter(Boolean).join(' · ')}</small>
    </span>
  </span>;
}
