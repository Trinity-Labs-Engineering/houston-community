import { potValueFormatter } from '../../../../lib/potValueDisplay';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  FootswitchSelectionOverlay,
  type FootswitchNavigationState,
} from '../../../../lib/footswitchNavigation';
import { KnobControl } from './KnobControl';
import { isTogglePot } from './pedalParameterUtils';

export interface AmpStageControl {
  key: string;
  label: string;
  gtxName?: string;
  parameterName?: string;
  min: number;
  max: number;
  value: number;
  defaultValue?: number;
  potType?: string;
  step?: number;
  titleToggle?: {
    key: string;
    label: string;
    gtxName?: string;
    parameterName?: string;
    min: number;
    max: number;
    value: number;
    potType?: string;
  };
}

interface AmpStageControlDrawerProps {
  controls: AmpStageControl[];
  pageSize?: number;
  pageIndex: number;
  pageCount: number;
  footswitchPrefix: string;
  footswitchNav: FootswitchNavigationState;
  accentColor: string;
  labelColor: string;
  markerColor: string;
  enabled?: boolean;
  emptyKeyPrefix: string;
  onPreviousPage: () => void;
  onNextPage: () => void;
  onControlChange: (control: AmpStageControl, value: number) => void;
  onControlPreview?: (
    control: AmpStageControl,
    value: number,
    interactionId: string,
    sequence: number,
  ) => void;
  registerExpressionPreview?: (
    controlKey: string,
    handler: ((value: number) => void) | null,
  ) => void;
  isControlDisabled?: (control: AmpStageControl) => boolean;
  formatValue?: (control: AmpStageControl) => string;
  floating?: boolean;
  inline?: boolean;
  hidePagination?: boolean;
  controlSize?: number;
}

function defaultFormatValue(control: AmpStageControl): string {
  if (isTogglePot(control.potType)) {
    const low = Math.min(control.min, control.max);
    const high = Math.max(control.min, control.max);
    return control.value >= low + ((high - low) / 2) ? 'ON' : 'OFF';
  }
  return potValueFormatter(control)(control.value);
}

export function AmpStageControlDrawer({
  controls,
  pageSize = 5,
  pageIndex,
  pageCount,
  footswitchPrefix,
  footswitchNav,
  accentColor,
  labelColor,
  markerColor,
  enabled = true,
  emptyKeyPrefix,
  onPreviousPage,
  onNextPage,
  onControlChange,
  onControlPreview,
  registerExpressionPreview,
  isControlDisabled,
  formatValue = defaultFormatValue,
  floating = false,
  inline = false,
  hidePagination = false,
  controlSize,
}: AmpStageControlDrawerProps) {
  const wrapperClassName = inline ? 'relative w-full min-w-0' : floating
    ? 'absolute inset-x-0 bottom-0 z-20 pb-3'
    : 'absolute inset-x-0 bottom-0 z-20 h-1/2 rounded-t-2xl border-t shadow-2xl backdrop-blur-xl';
  const wrapperStyle = floating || inline
    ? undefined
    : {
        backgroundColor: 'var(--preset-editor-drawer-background, var(--app-topbar-soft))',
        borderColor: 'var(--preset-editor-drawer-border, var(--app-topbar-border))',
      };
  const gridClassName = inline ? 'grid min-w-0 items-stretch gap-2' : floating
    ? 'grid min-h-0 items-stretch justify-center gap-3 px-5'
    : 'grid h-[calc(100%-1.75rem)] min-h-0 items-stretch gap-3 px-6 pt-2 pb-0';
  const gridStyle = inline
    ? { gridTemplateColumns: `repeat(${pageSize}, minmax(0, 1fr))` }
    : floating
    ? { gridTemplateColumns: `4.25rem repeat(${pageSize}, minmax(7.2rem, 9.6rem)) 4.25rem` }
    : { gridTemplateColumns: `4.5rem repeat(${pageSize}, minmax(0, 1fr)) 4.5rem` };
  const navButtonClassName = floating
    ? 'flex min-h-0 items-center justify-center border border-white/14 bg-black/44 text-white/78 shadow-xl backdrop-blur-md transition-all hover:bg-white/10 disabled:opacity-35'
    : 'flex min-h-0 items-center justify-center border border-white/12 bg-white/6 text-white/78 transition-all hover:bg-white/10 disabled:opacity-35';
  const controlClassName = inline
    ? 'relative flex min-w-0 flex-col items-center gap-4 rounded-xl border border-white/10 bg-black/34 px-2 py-4 text-center'
    : floating
    ? 'relative flex h-[9.9rem] min-h-0 flex-col items-center justify-between border border-white/12 bg-black/48 px-2.5 py-3 text-center shadow-xl backdrop-blur-md'
    : 'relative flex min-h-0 flex-col items-center justify-between border border-white/10 bg-black/34 px-3 py-4 text-center';
  const knobSize = controlSize ?? (inline ? 88 : floating ? 82 : 96);
  const toggleClassName = floating
    ? 'h-16 w-full border border-white/12 bg-white/8 text-[0.72rem] font-black uppercase tracking-[0.18em] text-white/76'
    : 'h-20 w-28 border border-white/12 bg-white/8 text-[0.75rem] font-black uppercase tracking-[0.2em] text-white/76';

  return (
    <div
      className={wrapperClassName}
      style={wrapperStyle}
    >
      {!floating && !inline ? (
        <div className="flex h-7 shrink-0 items-center justify-center">
          <div className="h-1 w-12 rounded-full bg-white/30" />
        </div>
      ) : null}
      <div className={gridClassName} style={gridStyle}>
        {!inline ? <button
          type="button"
          onClick={onPreviousPage}
          disabled={pageIndex === 0}
          className={navButtonClassName}
          aria-label="Previous Controls"
        >
          <ChevronLeft className="h-8 w-8" />
        </button> : null}

        {controls.map((control) => {
          const disabled = !enabled || isControlDisabled?.(control) === true;
          const footswitchId = `${footswitchPrefix}-${control.key}`;
          const low = Math.min(control.min, control.max);
          const high = Math.max(control.min, control.max);
          const toggleOn = control.value >= low + ((high - low) / 2);
          const titleToggle = control.titleToggle;
          const titleToggleLow = titleToggle ? Math.min(titleToggle.min, titleToggle.max) : 0;
          const titleToggleHigh = titleToggle ? Math.max(titleToggle.min, titleToggle.max) : 1;
          const titleToggleOn = titleToggle
            ? titleToggle.value >= titleToggleLow + ((titleToggleHigh - titleToggleLow) / 2)
            : false;
          return (
            <div
              key={control.key}
              {...footswitchNav.selectableProps(footswitchId)}
              onPointerDownCapture={disabled ? undefined : () => footswitchNav.selectId(footswitchId, true)}
              onFocus={disabled ? undefined : () => footswitchNav.selectId(footswitchId, true)}
              className={`${controlClassName} ${disabled ? 'opacity-40' : ''}`}
            >
              <div className="min-w-0">
                {titleToggle ? (
                  <button
                    type="button"
                    onClick={() => onControlChange(titleToggle, titleToggleOn ? titleToggleLow : titleToggleHigh)}
                    disabled={disabled}
                    className={`max-w-full truncate border-b px-1 pb-0.5 text-[0.95rem] font-semibold transition-colors disabled:cursor-default ${
                      titleToggleOn
                        ? 'border-current text-white/92'
                        : 'border-transparent text-white/46 hover:text-white/76'
                    }`}
                    aria-pressed={titleToggleOn}
                    aria-label={`${control.label} ${titleToggleOn ? 'on' : 'off'}`}
                  >
                    {control.label}
                  </button>
                ) : (
                  <div className="truncate text-[0.95rem] font-semibold text-white/72">
                    {control.label}
                  </div>
                )}
                <div className="mt-1 text-[0.95rem] tabular-nums text-white/75">{formatValue(control)}</div>
              </div>
              <div className={disabled ? 'pointer-events-none' : ''}>
                {isTogglePot(control.potType) ? (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onControlChange(control, toggleOn ? low : high)}
                    className={toggleClassName}
                  >
                    {toggleOn ? 'On' : 'Off'}
                  </button>
                ) : (
                  <KnobControl
                    valueFormatter={value => formatValue({ ...control, value })}
                    value={control.value}
                    defaultValue={control.defaultValue}
                    onChange={(value) => { if (!disabled) onControlChange(control, value); }}
                    onPreview={!disabled && onControlPreview
                      ? (value, interactionId, sequence) => onControlPreview(
                          control,
                          value,
                          interactionId,
                          sequence,
                        )
                      : undefined}
                    registerExternalPreview={registerExpressionPreview
                      ? (handler) => registerExpressionPreview(control.key, handler)
                      : undefined}
                    min={control.min}
                    max={control.max}
                    step={control.step}
                    label={control.label}
                    color={accentColor}
                    labelColor={labelColor}
                    markerColor={markerColor}
                    size={knobSize}
                    showDetails={false}
                    resetOnDoubleClick
                  />
                )}
              </div>
              <FootswitchSelectionOverlay
                selected={footswitchNav.isSelected(footswitchId)}
                fineMode={footswitchNav.fineMode}
                expressionPedal={footswitchNav.expressionPedal}
                radius="0"
              />
            </div>
          );
        })}

        {Array.from({ length: inline ? 0 : Math.max(0, pageSize - controls.length) }).map((_, index) => (
          <div key={`${emptyKeyPrefix}-${index}`} className="border border-white/6 bg-black/18" />
        ))}

        {!inline ? <button
          type="button"
          onClick={onNextPage}
          disabled={pageIndex >= pageCount - 1}
          className={navButtonClassName}
          aria-label="Next Controls"
        >
          <ChevronRight className="h-8 w-8" />
        </button> : null}
      </div>
      {inline && !hidePagination && pageCount > 1 ? (
        <div className="mt-3 flex items-center justify-between gap-3">
          <button type="button" onClick={onPreviousPage} disabled={pageIndex === 0}
            className={`${navButtonClassName} min-h-12 rounded-lg px-3`} aria-label="Previous Controls"><ChevronLeft /></button>
          <span className="text-sm text-white/60">{pageIndex + 1} / {pageCount}</span>
          <button type="button" onClick={onNextPage} disabled={pageIndex >= pageCount - 1}
            className={`${navButtonClassName} min-h-12 rounded-lg px-3`} aria-label="Next Controls"><ChevronRight /></button>
        </div>
      ) : null}
    </div>
  );
}
