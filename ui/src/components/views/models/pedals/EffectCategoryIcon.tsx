// A single ink and stroke weight keep the signal shapes readable at pedalboard scale.
const paths = {
  drive: 'M2 17h4c4 0 4-10 9-10h3c5 0 4 10 9 10h3',
  dist: 'M2 18h5V6h10v12h8V6h5',
  delay: 'M4 3v18m8-15v12m8-10v8m8-6v4',
  reverb: 'M3 17a6 6 0 0 0 6-6M3 22a12 12 0 0 0 12-12m-2 9a16 16 0 0 0 7-15m4 10a20 20 0 0 0 1-12',
  chorus: 'M2 8q7-9 14 0t14 0M2 16q7-9 14 0t14 0',
  comp: 'M3 5l7 7-7 7m26-14-7 7 7 7M13 4v16m6-16v16',
  fuzz: 'M2 17l7-12v13l8-13v13l8-13v12h5',
  wah: 'M3 14 25 4l3 5L6 19zM6 21h23l-4-7',
  phaser: 'M2 7c8 0 10 12 17 12 5 0 8-5 11-12M2 17c8 0 10-12 17-12 5 0 8 5 11 12',
  flanger: 'M2 5h3l3 15 3-15h4l3 11 3-11h3l3 7 3-7',
  tremolo: 'M2 12q3-16 7 0t7 0q3-10 6 0t5 0h3',
  boost: 'M4 19h5L24 4m-10 0h10v10',
  eq: 'M5 3v4m0 6v8M1 10h8m7-7v10m0 6v2m-4-5h8m7-13v2m0 6v10m-4-13h8',
  octave: 'M5 12 16 4l11 8M5 21l11-8 11 8',
  modulation: 'M2 12q7-16 14 0t14 0',
  filter: 'M2 6h12c6 0 5 12 12 12h4',
  gate: 'M2 18h6l5-12h6l5 12h6',
  effect: 'M2 12h6l4-8 6 16 5-8h7',
};

const aliases: Record<string, keyof typeof paths> = {
  overdrive: 'drive', distortion: 'dist', compressor: 'comp', compression: 'comp',
  mod: 'modulation', echo: 'delay', equalizer: 'eq', equaliser: 'eq', pitch: 'octave',
};

export function EffectCategoryIcon({ category, className }: { category?: string; className?: string }) {
  const key = category?.trim().toLowerCase() ?? '';
  const symbol = Object.hasOwn(paths, key) ? key as keyof typeof paths
    : Object.hasOwn(aliases, key) ? aliases[key] : 'effect';
  return <svg aria-hidden="true" viewBox="0 0 32 24" className={className} data-effect-symbol={symbol}
    fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[symbol]} />
  </svg>;
}
