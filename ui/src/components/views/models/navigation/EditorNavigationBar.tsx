import { NAVBAR_ACTION_COLORS, navbarActionColor, navbarActionStyle } from './quickActionPresentation';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { InputBufferControl } from './InputBufferControl';
import type { LucideIcon } from 'lucide-react';
import { FLAME_THEME_COLOR } from '../../../../lib/themeColorChoices';
import {
  NavbarStatusSurface,
  type NavbarStatusOverride,
} from './NavbarStatusSurface';

export interface EditorNavigationBarItem {
  key: string;
  icon: LucideIcon;
  isBack?: boolean;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  title?: string;
  prominentIcon?: boolean;
  iconClassName?: string;
  groupLabel?: string;
  virtualLoopEnabled?: boolean;
  badge?: string;
  quickActionColor?: string;
  quickActionInvertWhenActive?: boolean;
  quickActionOutline?: boolean;
  controlOutputNumber?: 1 | 2;
  controlOutputMenu?: Array<{
    number: 1 | 2;
    enabled: boolean;
    onToggle: () => void;
  }>;
}

export interface EditorNavigationBarProps {
  showInputBufferControl?: boolean;
  inputBufferOnLeft?: boolean;
  inputBufferPreviewOnly?: boolean;
  inputBufferDisabled?: boolean | null;
  onInputBufferDisabledChange?: (disabled: boolean, source: 'read' | 'apply') => void;
  leftItems: EditorNavigationBarItem[];
  rightItems: EditorNavigationBarItem[];
  title: string;
  titleColor?: string;
  leftAccessory?: ReactNode;
  leftAccessoryAfterItems?: boolean;
  rightAccessory?: ReactNode;
  titleIcon?: LucideIcon;
  titleIconColor?: string;
  customContentTargetId?: string | null;
  roundedTopCorners?: boolean;
  flushRightEdge?: boolean;
  isEditingTitle?: boolean;
  onTitleClick?: () => void;
  titleInputValue?: string;
  titleInputMaxLength?: number;
  onTitleInputChange?: (value: string) => void;
  onTitleInputBlur?: () => void;
  onTitleInputKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  titleInputError?: string;
  statusOverride?: NavbarStatusOverride | null;
}

function buttonPropsWithoutKey({
  key,
  ...buttonProps
}: EditorNavigationBarItem): Omit<EditorNavigationBarItem, 'key'> {
  return { ...buttonProps, isBack: key === 'back' };
}

function EditorNavigationButton({
  icon: Icon,
  label,
  isBack,
  onClick,
  active = false,
  disabled = false,
  title,
  prominentIcon = false,
  iconClassName,
  virtualLoopEnabled,
  badge,
  quickActionColor,
  quickActionInvertWhenActive: _quickActionInvertWhenActive,
  quickActionOutline = false,
  controlOutputNumber,
  controlOutputMenu,
  showRightDivider = true,
}: Omit<EditorNavigationBarItem, 'key'> & { showRightDivider?: boolean }) {
  const [controlMenuOpen, setControlMenuOpen] = useState(false);
  const isVirtualLoopControl = virtualLoopEnabled !== undefined;
  const isQuickAction = Boolean(quickActionColor);
  const isControlOutput = controlOutputNumber !== undefined;
  const isControlOutputMenu = controlOutputMenu !== undefined;
  const controlMenuActive = controlOutputMenu?.some((output) => output.enabled) ?? false;
  const button = (
    <button
      type="button"
      onClick={isControlOutputMenu ? () => setControlMenuOpen((open) => !open) : onClick}
      disabled={disabled}
      data-page-back={isBack || undefined}
      aria-label={label}
      aria-expanded={isControlOutputMenu ? controlMenuOpen : undefined}
      aria-pressed={isVirtualLoopControl
        ? virtualLoopEnabled
        : isQuickAction || isControlOutput || isControlOutputMenu
          ? active
          : undefined}
      title={title ?? label}
      data-editor-quick-action={isQuickAction ? 'true' : undefined}
      data-editor-control-output={isControlOutput ? controlOutputNumber : undefined}
      className={isQuickAction || isControlOutputMenu
        ? 'navbar-action relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-white transition-[filter,transform,box-shadow] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:cursor-not-allowed disabled:opacity-40'
        : isControlOutput
          ? `relative flex h-full w-20 min-w-0 items-center justify-center transition-colors hover:bg-white/5 disabled:cursor-not-allowed ${showRightDivider ? 'border-r' : ''}`
        : `relative h-full w-20 min-w-0 flex items-center justify-center transition-colors hover:bg-white/5 disabled:cursor-not-allowed ${showRightDivider ? 'border-r' : ''}`}
      style={isControlOutputMenu ? navbarActionStyle(quickActionColor ?? '#F15025', controlMenuActive) : isQuickAction ? { ...navbarActionStyle(quickActionColor ?? NAVBAR_ACTION_COLORS[0], virtualLoopEnabled ?? active), ...(quickActionOutline && !active ? { border: `2px solid ${quickActionColor}` } : {}) } : isControlOutput ? {
        borderColor: 'var(--app-topbar-border)',
        backgroundColor: 'transparent',
        color: 'var(--app-topbar-text)',
      } : {
        borderColor: 'var(--app-topbar-border)',
        backgroundColor: isVirtualLoopControl
          ? virtualLoopEnabled
            ? 'rgba(241, 80, 37, 0.20)'
            : 'transparent'
          : active ? 'var(--app-emphasis)' : 'transparent',
        color: isVirtualLoopControl
          ? virtualLoopEnabled ? FLAME_THEME_COLOR : 'var(--app-text-muted)'
          : disabled
          ? 'var(--app-text-muted)'
          : active
            ? 'var(--app-emphasis-contrast)'
            : '#FFFFFF',
      }}
    >
      {isControlOutputMenu ? (
        <span aria-hidden="true" className="text-[1.5rem] font-black leading-none">CTRL</span>
      ) : isControlOutput ? (
        <span
          aria-hidden="true"
          className="flex h-12 w-12 items-center justify-center text-[1.3rem] font-black leading-none"
        >
          {controlOutputNumber}
        </span>
      ) : (
        <Icon
          className={iconClassName ?? (prominentIcon ? 'h-16 w-16' : 'h-8 w-8')}
          data-virtual-loop-enabled={virtualLoopEnabled}
        />
      )}
      {badge ? (
        <span
          aria-hidden="true"
          className="absolute bottom-1.5 right-1.5 flex min-h-5 min-w-5 items-center justify-center rounded-full border px-1 text-[10px] font-black leading-none"
          style={{
            borderColor: 'var(--app-topbar-border)',
            backgroundColor: 'rgba(0, 0, 0, 0.62)',
            color: 'var(--app-topbar-text)',
          }}
        >
          {badge}
        </span>
      ) : null}
    </button>
  );

  if (isQuickAction || isControlOutputMenu) {
    return (
      <div className="relative flex h-full w-20 min-w-0 items-center justify-center">
        {button}
        {isControlOutputMenu && controlMenuOpen ? (
          <>
            <button
              type="button"
              className="fixed inset-0 z-[60] cursor-default"
              aria-label="Close CTRL output menu"
              onClick={() => setControlMenuOpen(false)}
            />
            <div
              className="absolute right-0 top-full z-[61] flex flex-col gap-2 rounded-b-2xl border border-white/20 bg-[#121212] p-3 shadow-2xl"
              role="menu"
              aria-label="CTRL Outputs"
            >
              {controlOutputMenu.map((output) => (
                <button
                  key={output.number}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={output.enabled}
                  data-editor-control-output={output.number}
                  onClick={output.onToggle}
                  title={`CTRL Output ${output.number}: ${output.enabled ? 'On' : 'Off'}`}
                  className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-2 text-xl font-black transition-[filter,transform,box-shadow] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                  style={{
                    borderColor: output.enabled ? '#F15025' : 'rgba(255, 255, 255, 0.42)',
                    backgroundColor: output.enabled ? '#F15025' : 'rgba(0, 0, 0, 0.2)',
                    color: '#ffffff',
                    boxShadow: output.enabled ? '0 0 0 2px rgba(241, 80, 37, 0.22)' : 'none',
                  }}
                >
                  {output.number}
                </button>
              ))}
            </div>
          </>
        ) : null}
      </div>
    );
  }

  return button;
}

export function EditorNavigationAction({ item }: { item: EditorNavigationBarItem }) {
  return <EditorNavigationButton {...buttonPropsWithoutKey(item)} />;
}

function renderNavigationItems(items: EditorNavigationBarItem[], omitTrailingDivider = false) {
  const renderedItems = [];

  for (let index = 0; index < items.length;) {
    const item = items[index];
    if (!item.groupLabel) {
      renderedItems.push(
        <EditorNavigationButton
          key={item.key}
          {...buttonPropsWithoutKey(item)}
          showRightDivider={!omitTrailingDivider || index < items.length - 1}
        />,
      );
      index += 1;
      continue;
    }

    const groupedItems = [item];
    let nextIndex = index + 1;
    while (items[nextIndex]?.groupLabel === item.groupLabel) {
      groupedItems.push(items[nextIndex]);
      nextIndex += 1;
    }

    renderedItems.push(
      <div
        key={`nav-group-${item.key}`}
        data-editor-nav-group={item.groupLabel}
        className="flex h-full shrink-0 items-stretch bg-white/[0.025]"
      >
        <div
          aria-hidden="true"
          data-editor-nav-group-label="true"
          className={`flex h-full w-16 shrink-0 flex-col items-center justify-center whitespace-pre-line border-l px-1 text-center font-black uppercase leading-[1.2] ${item.controlOutputNumber !== undefined ? 'text-[18px] tracking-[0.06em]' : 'border-r text-[10px] tracking-[0.12em]'}`}
          style={{
            borderColor: 'var(--app-topbar-border)',
            color: 'var(--app-text-muted)',
          }}
        >
          {item.groupLabel}
        </div>
        {groupedItems.map((groupedItem, groupedIndex) => (
          <EditorNavigationButton
            key={groupedItem.key}
            {...buttonPropsWithoutKey(groupedItem)}
            showRightDivider={
              item.controlOutputNumber === undefined
                ? groupedIndex < groupedItems.length - 1
                  || !omitTrailingDivider
                  || nextIndex < items.length
                : groupedIndex === groupedItems.length - 1
                  && (!omitTrailingDivider || nextIndex < items.length)
            }
          />
        ))}
      </div>,
    );
    index = nextIndex;
  }

  return renderedItems;
}

export function EditorNavigationBar({
  showInputBufferControl = false,
  inputBufferOnLeft = false,
  inputBufferPreviewOnly = false,
  inputBufferDisabled,
  onInputBufferDisabledChange,
  leftItems,
  rightItems,
  leftAccessory,
  leftAccessoryAfterItems = false,
  rightAccessory,
  title,
  titleColor,
  titleIcon: TitleIcon,
  titleIconColor,
  customContentTargetId = null,
  roundedTopCorners = false,
  flushRightEdge = false,
  isEditingTitle = false,
  onTitleClick,
  titleInputValue,
  titleInputMaxLength,
  onTitleInputChange,
  onTitleInputBlur,
  onTitleInputKeyDown,
  titleInputError = '',
  statusOverride = null,
}: EditorNavigationBarProps) {
  // Keep preset utilities in fixed slots, including while MIDI subpages are open.
  const leftUtilities = rightItems.filter(item => item.key === 'midi-library');
  leftItems = [...leftItems, ...leftUtilities.map(item => ({ ...item, quickActionColor: undefined }))];
  rightItems = rightItems.filter(item => !leftUtilities.includes(item));
  const mixerItem = rightItems.find(item => item.key === 'mixer');
  if (mixerItem) rightItems = [...rightItems.filter(item => item !== mixerItem), mixerItem];
  const colorItems = rightItems.filter(item => !item.controlOutputMenu);
  rightItems = rightItems.map(item => ({ ...item, quickActionColor: item.controlOutputMenu ? '#E63946' : item.key.startsWith('solo-') ? FLAME_THEME_COLOR : navbarActionColor(colorItems.indexOf(item), colorItems.length) }));
  const accessoryIndex = Math.max(0, rightItems.findIndex((item) => item.virtualLoopEnabled !== undefined));

  return (
    <header data-houston-navbar
      className={`absolute top-0 left-0 right-0 z-40 border-b backdrop-blur-xl ${roundedTopCorners ? 'overflow-hidden rounded-tl-[2.5rem] rounded-tr-[2.5rem]' : ''}`}
      style={{
        backgroundColor: 'var(--app-surface)',
        borderColor: 'var(--app-topbar-border)',
        color: 'var(--app-topbar-text)',
      }}
    >
      {customContentTargetId && !statusOverride ? (
        <nav className="flex h-20 min-w-0 items-stretch">
          <div id={customContentTargetId} className="flex h-full min-w-0 flex-1 items-stretch" />
          {showInputBufferControl && <InputBufferControl disabled={inputBufferDisabled} onDisabledChange={onInputBufferDisabledChange} previewOnly={inputBufferPreviewOnly} />}
        </nav>
      ) : (
        <nav className={`flex h-20 min-w-0 items-stretch pl-3 ${flushRightEdge ? 'pr-0' : 'pr-3'}`}>
          <div className="h-full w-20 min-w-0">
            <EditorNavigationButton {...buttonPropsWithoutKey(leftItems[0])} />
          </div>
          {leftAccessory && !leftAccessoryAfterItems ? <div className="flex h-full w-20 shrink-0 items-center justify-center" style={{ borderColor: 'var(--app-topbar-border)' }}>{leftAccessory}</div> : null}
          {renderNavigationItems(leftItems.slice(1))}
          {showInputBufferControl && inputBufferOnLeft && <InputBufferControl disabled={inputBufferDisabled} onDisabledChange={onInputBufferDisabledChange} previewOnly={inputBufferPreviewOnly} />}
          {leftAccessory && leftAccessoryAfterItems ? <div className="flex h-full w-20 shrink-0 items-center justify-center" style={{ borderColor: 'var(--app-topbar-border)' }}>{leftAccessory}</div> : null}

          <NavbarStatusSurface
            className={rightAccessory ? 'min-w-0 h-full flex-1 border-r flex items-center justify-center' : undefined}
            style={{ borderColor: 'var(--app-topbar-border)' }}
            statusOverride={statusOverride}
          >
            {isEditingTitle ? (
              <div className="flex w-full min-w-0 flex-col items-center justify-center gap-1">
                <input
                  type="text"
                  value={titleInputValue ?? title}
                  onChange={(event) => onTitleInputChange?.(event.target.value)}
                  maxLength={titleInputMaxLength}
                  onBlur={onTitleInputBlur}
                  onKeyDown={onTitleInputKeyDown}
                  autoFocus
                  className="w-full rounded-xl px-4 py-2 text-center text-[1.72rem] font-medium leading-none focus:outline-none"
                  style={{
                    backgroundColor: 'rgba(255, 255, 255, 0.08)',
                    border: titleInputError
                      ? '1px solid rgba(248, 113, 113, 0.78)'
                      : '1px solid rgba(var(--app-highlight-rgb), 0.5)',
                    color: 'var(--app-topbar-text)',
                    fontFamily: 'var(--font-display)',
                  }}
                />
                {titleInputError ? (
                  <span className="max-w-full truncate text-[0.72rem] font-semibold text-red-200">
                    {titleInputError}
                  </span>
                ) : null}
              </div>
            ) : (
              <button
                type="button"
                onClick={onTitleClick}
                className="flex h-full w-full min-w-0 items-center justify-center gap-3 px-4 text-[1.90rem] font-medium transition-colors hover:bg-white/5"
                style={{ color: titleColor ?? 'var(--app-topbar-text)', fontFamily: 'var(--font-display)' }}
                title={title}
              >
                <span className="truncate">{title}</span>
                {TitleIcon ? (
                  <TitleIcon
                    aria-hidden="true"
                    data-editor-title-icon="true"
                    className="h-7 w-7 shrink-0"
                    style={{ color: titleIconColor ?? 'var(--app-highlight)' }}
                  />
                ) : null}
              </button>
            )}
          </NavbarStatusSurface>

          {showInputBufferControl && !inputBufferOnLeft && <InputBufferControl disabled={inputBufferDisabled} onDisabledChange={onInputBufferDisabledChange} previewOnly={inputBufferPreviewOnly} />}
          {rightAccessory ? (
            <>
              {renderNavigationItems(rightItems.slice(0, accessoryIndex))}
              <div className="flex h-full w-20 shrink-0 items-center justify-center" style={{ borderColor: 'var(--app-topbar-border)' }}>
                {rightAccessory}
              </div>
              <div className="flex h-full shrink-0 items-stretch">
                {renderNavigationItems(rightItems.slice(accessoryIndex), true)}
              </div>
            </>
          ) : renderNavigationItems(rightItems, true)}
        </nav>
      )}
    </header>
  );
}
