interface AnimatedSignalConnectorProps {
  active?: boolean;
  showArrow?: boolean;
  thickness?: number;
  color?: string;
  widthClass?: string;
  className?: string;
}

export function AnimatedSignalConnector({
  active = true,
  showArrow = true,
  thickness = 3,
  color = '#F15025',
  widthClass = 'w-8',
  className = '',
}: AnimatedSignalConnectorProps) {
  const inactiveColor = 'rgba(255, 255, 255, 0.18)';
  const signalColor = active ? color : inactiveColor;

  return (
    <div
      data-signal-connector-color={signalColor}
      className={`flex ${widthClass} h-4 min-w-0 flex-shrink-0 items-center ${className}`}
      aria-hidden="true"
    >
      <div className="flex min-w-0 flex-1 items-center">
        <div
          className="h-[3px] min-w-0 flex-1 rounded-full"
          style={{
            backgroundColor: signalColor,
            height: thickness,
          }}
        />
        {showArrow && <div
          className="ml-[-1px] h-0 w-0 border-y-[6px] border-l-[10px] border-y-transparent"
          style={{
            borderLeftColor: signalColor,
          }}
        />}
      </div>
    </div>
  );
}
