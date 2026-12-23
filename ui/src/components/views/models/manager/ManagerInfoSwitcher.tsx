import { useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from 'react';

interface ManagerInfoSwitcherProps {
  name: string;
  warning?: ReactNode;
  info: ReactNode;
  infoStyle?: CSSProperties;
  onInfoClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  onPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerMove?: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerUp?: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerCancel?: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerLeave?: (event: PointerEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
}

/** Share one tile section between the warning and its details. */
export function ManagerInfoSwitcher({ name, warning, info, infoStyle, onInfoClick, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onPointerLeave, disabled }: ManagerInfoSwitcherProps) {
  const [showInfo, setShowInfo] = useState(false);
  const hasWarning = Boolean(warning);
  const showingWarning = hasWarning && !showInfo;
  const content = showingWarning ? warning : info;
  const className = 'relative h-28 w-full shrink-0 border-t border-b border-white/15 text-white';

  if (!hasWarning && !onInfoClick) {
    return <div className={className} style={infoStyle}>{content}</div>;
  }

  return (
    <button
      type="button"
      className={`${className} focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#F15025] disabled:opacity-40`}
      style={showingWarning ? undefined : infoStyle}
      disabled={disabled}
      onClick={(event) => {
        if (hasWarning) setShowInfo((current) => !current);
        else onInfoClick?.(event);
      }}
      onPointerDown={hasWarning ? undefined : onPointerDown}
      onPointerMove={hasWarning ? undefined : onPointerMove}
      onPointerUp={hasWarning ? undefined : onPointerUp}
      onPointerCancel={hasWarning ? undefined : onPointerCancel}
      onPointerLeave={hasWarning ? undefined : onPointerLeave}
    >
      {content}
      {hasWarning ? <span className="sr-only">{`${showingWarning ? 'Show Details' : 'Show Warning'} for ${name}`}</span> : null}
    </button>
  );
}
