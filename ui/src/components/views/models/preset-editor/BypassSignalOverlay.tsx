export function BypassSignalOverlay({ label = 'Bypassed', color = 'var(--bypass-signal-color, #F15025)', vertical = false }: {
  label?: string;
  color?: string;
  vertical?: boolean;
}) {
  return <span role="img" aria-label={label} title="Bypassed"
    style={{ position: 'absolute', inset: 0, zIndex: 38, pointerEvents: 'none', borderRadius: 'inherit', background: 'rgba(0, 0, 0, .45)' }}>
    <span aria-hidden="true" data-bypass-signal-direction={vertical ? 'vertical' : 'horizontal'}
      style={vertical
        ? { position: 'absolute', top: -3, bottom: -3, left: '50%', width: 'var(--bypass-signal-thickness, 9px)', transform: 'translateX(-50%)', background: color }
        : { position: 'absolute', left: -3, right: -3, top: '50%', height: 'var(--bypass-signal-thickness, 9px)', transform: 'translateY(-50%)', background: color }} />
  </span>;
}
