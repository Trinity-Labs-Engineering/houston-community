import { useId, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { SwipeScrollViewport } from '../manager/managerBrowser';

interface LibrarySelectionDialogProps<T> {
  open: boolean;
  title: ReactNode;
  subtitle?: string;
  items: T[];
  searchValue: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  onClose: () => void;
  onSelect: (item: T) => void;
  isItemDisabled?: (item: T) => boolean;
  getItemKey: (item: T) => string | number;
  renderCard: (item: T) => ReactNode;
  renderItemActions?: (item: T) => ReactNode;
  emptyTitle: string;
  emptySubtitle: string;
  emptyIcon?: ReactNode;
  headerActions?: ReactNode;
  controls?: ReactNode;
  tabs?: ReactNode;
  showSearch?: boolean;
  pageSize?: number;
  gridClassName?: string;
  searchSuggestions?: string[];
  prominentTitle?: boolean;
  equalHeaderActions?: boolean;
  accentColor?: string;
  jamTheme?: boolean;
}

function rgbChannelsFromHex(hex: string): string | null {
  const match = hex.trim().match(/^#([0-9a-f]{6})$/i);
  if (!match) {
    return null;
  }
  return [0, 2, 4]
    .map((offset) => Number.parseInt(match[1].slice(offset, offset + 2), 16))
    .join(', ');
}

export function LibrarySelectionDialog<T>({
  open,
  title,
  subtitle,
  items,
  searchValue,
  onSearchChange,
  searchPlaceholder,
  onClose,
  onSelect,
  isItemDisabled,
  getItemKey,
  renderCard,
  renderItemActions,
  emptyTitle,
  emptySubtitle,
  emptyIcon,
  headerActions,
  controls,
  tabs,
  showSearch = true,
  pageSize = 3,
  gridClassName = '',
  searchSuggestions: _searchSuggestions = [],
  prominentTitle = false,
  equalHeaderActions = false,
  accentColor,
  jamTheme = false,
}: LibrarySelectionDialogProps<T>) {
  const titleId = useId();
  const visibleCardCount = Math.max(1.5, pageSize + 0.333);
  const cardWidth = `calc((100% - ${Math.max(0, visibleCardCount - 1)} * 1.5rem) / ${visibleCardCount})`;
  const modalWidth = 'min(90rem, calc(100vw - (var(--dialog-edge-gap) * 2)))';

  if (!open) {
    return null;
  }

  return (
    <div
      data-osk-overlay="true"
      data-osk-persistent="true"
      data-osk-no-scroll="true"
      className="fixed inset-0 z-[320] flex items-start justify-center overflow-hidden backdrop-blur-sm"
      style={{
        backgroundColor: 'var(--app-overlay)',
        paddingTop: 'var(--dialog-edge-gap)',
        paddingRight: 'var(--dialog-edge-gap)',
        paddingBottom: 'var(--dialog-edge-gap)',
        paddingLeft: 'var(--dialog-edge-gap)',
      }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-osk-modal="true"
        data-osk-persistent="true"
        data-osk-no-scroll="true"
        className={`w-full min-h-0 overflow-hidden border shadow-2xl flex flex-col ${jamTheme ? 'backdrop-blur-xl' : ''}`}
        style={{
          ['--dialog-modal-width' as '--dialog-modal-width']: modalWidth,
          width: modalWidth,
          maxWidth: modalWidth,
          minHeight: 'calc(100dvh - (var(--dialog-edge-gap) * 2))',
          maxHeight: 'calc(100dvh - (var(--dialog-edge-gap) * 2))',
          height: 'calc(100dvh - (var(--dialog-edge-gap) * 2))',
          borderRadius: 'var(--dialog-corner-radius)',
          borderColor: jamTheme ? 'rgba(255, 255, 255, 0.12)' : 'var(--app-border)',
          background: 'var(--app-surface)',
          ['--dialog-accent-color' as '--dialog-accent-color']: accentColor ?? 'var(--app-emphasis)',
          ['--dialog-accent-rgb' as '--dialog-accent-rgb']: accentColor
            ? rgbChannelsFromHex(accentColor) ?? 'var(--app-emphasis-rgb)'
            : 'var(--app-emphasis-rgb)',
          ['--dialog-accent-contrast' as '--dialog-accent-contrast']: accentColor
            ? '#ffffff'
            : 'var(--app-emphasis-contrast)',
          ['--dialog-primary-border' as '--dialog-primary-border']: jamTheme
            ? 'rgba(var(--dialog-accent-rgb), 0.5)'
            : undefined,
          ['--dialog-primary-background' as '--dialog-primary-background']: jamTheme
            ? 'rgba(255, 255, 255, 0.06)'
            : undefined,
          ['--dialog-primary-foreground' as '--dialog-primary-foreground']: jamTheme
            ? '#ffffff'
            : undefined,
          ['--dialog-selected-background' as '--dialog-selected-background']: jamTheme
            ? 'rgba(255, 255, 255, 0.07)'
            : undefined,
          ['--dialog-selected-foreground' as '--dialog-selected-foreground']: jamTheme
            ? accentColor ?? 'var(--app-highlight)'
            : undefined,
        }}
        data-library-selection-theme={jamTheme ? 'jam' : 'default'}
        onClick={(event) => event.stopPropagation()}
      >
        <div
          className="p-4 lg:p-5 border-b space-y-4"
          style={{
            borderColor: jamTheme ? 'rgba(255, 255, 255, 0.1)' : 'var(--app-border)',
            backgroundColor: jamTheme ? 'rgba(0, 0, 0, 0.18)' : undefined,
          }}
        >
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4">
            <div className="min-w-0">
              <h2
                id={titleId}
                className={`truncate font-bold leading-[1.02] ${prominentTitle ? 'text-[clamp(2.75rem,4.5vw,4rem)]' : 'text-[clamp(2rem,3.5vw,2.85rem)]'}`}
                style={{ color: 'var(--app-text-primary)' }}
              >
                {title}
              </h2>
              {subtitle ? (
                <p className="text-mm mt-1" style={{ color: 'var(--app-text-secondary)' }}>{subtitle}</p>
              ) : null}
            </div>

            <div className={equalHeaderActions
              ? 'grid w-[28rem] max-w-full grid-cols-2 items-stretch gap-2'
              : 'flex w-full max-w-[24rem] items-center justify-end gap-2'}
            >
              <button
                type="button"
                onClick={onClose}
                className={`app-dialog-control app-dialog-control--nav app-dialog-control--neutral ${equalHeaderActions ? 'w-full' : 'min-w-[8.5rem]'}`}
                aria-label="Close dialog"
                style={jamTheme ? {
                  borderColor: 'rgba(var(--dialog-accent-rgb), 0.5)',
                  backgroundColor: 'rgba(255, 255, 255, 0.06)',
                  color: '#ffffff',
                } : accentColor ? {
                    borderColor: accentColor,
                    backgroundColor: accentColor,
                    color: '#ffffff',
                  } : undefined}
              >
                Back
              </button>
              {headerActions ? (
                <div className={equalHeaderActions ? 'min-w-0 [&>*]:h-full [&>*]:w-full' : 'contents'}>
                  {headerActions}
                </div>
              ) : null}
            </div>
          </div>

          {tabs}
          {showSearch ? <div className={`grid gap-3 items-center ${controls ? 'lg:grid-cols-[minmax(0,1fr)_auto]' : ''}`}>
            <div className="relative min-w-0">
              <Search
                className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5"
                style={{ color: jamTheme && accentColor ? accentColor : 'var(--app-text-muted)' }}
              />
              <input
                type="text"
                placeholder={searchPlaceholder}
                value={searchValue}
                onChange={(event) => onSearchChange(event.target.value)}
                maxLength={32}
                className={`h-14 w-full rounded-2xl border pl-12 pr-12 text-[1.2rem] font-semibold placeholder:text-white/30 focus:outline-none ${jamTheme ? 'border-white/12 focus:border-[#F15025]/55 focus:ring-2 focus:ring-[#F15025]/20' : ''}`}
                style={{
                  borderColor: jamTheme ? undefined : 'var(--app-border)',
                  backgroundColor: jamTheme ? 'rgba(0, 0, 0, 0.4)' : 'var(--app-surface-inset)',
                  color: 'var(--app-text-primary)',
                }}
              />
              {searchValue ? (
                <button
                  onClick={() => onSearchChange('')}
                  className="absolute right-4 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center transition-all"
                  style={{ backgroundColor: 'rgba(255, 255, 255, 0.08)' }}
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" style={{ color: 'var(--app-text-muted)' }} />
                </button>
              ) : null}
            </div>

            {controls}
          </div> : null}
        </div>

        <div
          className="flex-1 min-h-0 p-4 lg:p-5 flex flex-col gap-4"
          style={{ backgroundColor: jamTheme ? 'rgba(0, 0, 0, 0.12)' : undefined }}
        >
          {items.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center text-center py-12">
              {emptyIcon}
              <h3 className="text-xl font-bold mb-2" style={{ color: 'var(--app-text-secondary)' }}>{emptyTitle}</h3>
              <p className="text-mm" style={{ color: 'var(--app-text-muted)' }}>{emptySubtitle}</p>
            </div>
          ) : (
            <div className="flex-1 min-h-0">
              <SwipeScrollViewport direction="horizontal" nativeTouchScroll className="h-full min-w-0">
                <div className={`flex h-full items-stretch gap-6 ${gridClassName}`}>
                  {items.map((item) => (
                      <div key={getItemKey(item)} className="relative h-full shrink-0" style={{ width: cardWidth }}>
                      <button
                        type="button"
                        disabled={isItemDisabled?.(item)}
                        onClick={() => onSelect(item)}
                        className="w-full h-full text-left disabled:opacity-40 disabled:grayscale disabled:cursor-not-allowed"
                      >
                        {renderCard(item)}
                      </button>
                      {renderItemActions ? renderItemActions(item) : null}
                    </div>
                  ))}
                </div>
              </SwipeScrollViewport>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
