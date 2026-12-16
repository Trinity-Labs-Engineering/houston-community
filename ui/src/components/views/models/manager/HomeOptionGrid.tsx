import { useMemo } from 'react';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import {
  FootswitchHintOverlay,
  FootswitchSelectionOverlay,
  useFootswitchNavigation,
} from '../../../../lib/footswitchNavigation';
import { HOME_CAROUSEL_SLIDE_STYLE } from './homeCarouselTheme';

interface HomeOptionAction {
  id: string;
  title: string;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  disabled?: boolean;
}

export interface HomeOption<Id extends string> {
  id: Id;
  title: string;
  icon: LucideIcon;
  primaryAccent: string;
  actions?: readonly [HomeOptionAction, HomeOptionAction] | readonly [HomeOptionAction, HomeOptionAction, HomeOptionAction];
  status?: string;
  badge?: React.ReactNode;
  wide?: boolean;
}

interface HomeOptionGridProps<Id extends string> {
  label: string;
  options: readonly HomeOption<Id>[];
  onOpen: (id: Id) => void;
  navigationActive?: boolean;
  splitDestinationCards?: boolean;
  solidTiles?: boolean;
  columns?: 2 | 3;
  className?: string;
}

function HomeOptionIcon({ icon: Icon, color, compact = false, solidTile = false }: { icon: LucideIcon; color: string; compact?: boolean; solidTile?: boolean }) {
  return (
    <span className={`grid shrink-0 place-items-center rounded-xl ${solidTile ? 'bg-[#080808]' : 'bg-white/7'} ${compact ? 'size-[clamp(32px,10vh,72px)]' : 'size-10 sm:size-16 lg:size-20'}`}
      style={{ color }}>
      <Icon className="size-3/5" aria-hidden="true" />
    </span>
  );
}

export function HomeOptionGrid<Id extends string>({
  label, options, onOpen, navigationActive = true, splitDestinationCards = false, solidTiles = false, columns = 2, className = '',
}: HomeOptionGridProps<Id>) {
  const items = useMemo(() => {
    const actionsPerCard = Math.max(splitDestinationCards ? 2 : 1, ...options.map(option => option.actions?.length ?? 1));
    let nextColumn = 0;
    return options.flatMap(({ id, title, actions, wide }) => {
      const row = Math.floor(nextColumn / (columns * actionsPerCard));
      const col = nextColumn % (columns * actionsPerCard);
      nextColumn += splitDestinationCards && !actions && !wide ? 1 : actionsPerCard;
      return actions
        ? actions.map((action, actionIndex) => ({
            id: action.id,
            label: action.label,
            row,
            col: col + actionIndex,
            onSelect: action.onSelect,
            disabled: action.disabled,
            selectEntersFineMode: false,
          }))
        : [{ id, label: title, row, col, onSelect: () => onOpen(id), selectEntersFineMode: false }];
    });
  }, [columns, onOpen, options, splitDestinationCards]);
  const navigation = useFootswitchNavigation({
    active: navigationActive,
    items,
    selectionScope: label,
    defaultToFirstItem: false,
  });

  const compactCards = splitDestinationCards || columns === 3;
  const hasActions = options.some(option => option.actions);
  const layout = hasActions
    ? 'auto-rows-[minmax(112px,1fr)] gap-[clamp(10px,2.5vh,20px)] p-[clamp(10px,2.5vh,20px)]'
    : 'auto-rows-fr gap-4 p-4';

  return (
    <section aria-label={label} data-home-option-grid data-manager-footswitch-owner="true"
      className={`grid h-full ${splitDestinationCards ? 'grid-cols-4' : columns === 3 ? 'grid-cols-3' : 'grid-cols-2'} overflow-y-auto touch-pan-y ${layout} ${className}`}>
      {options.map(({ id, title, icon, primaryAccent, actions, status, badge, wide }) => actions ? (
        <section key={id} role="group" aria-label={title}
          className={`grid min-w-0 grid-rows-[minmax(0,1fr)_auto] rounded-[1.4rem] border border-white/15 ${splitDestinationCards ? 'col-span-2' : ''}`}
          style={solidTiles ? { backgroundColor: primaryAccent, color: '#080808' } : HOME_CAROUSEL_SLIDE_STYLE}>
          <div className={`flex min-w-0 items-center justify-between gap-2 px-[clamp(12px,2.4vw,38px)] ${solidTiles ? '' : 'text-white'}`}>
            <h2 className="flex min-w-0 items-center gap-[clamp(10px,1.2vw,18px)] text-[clamp(19px,3vw,44px)] font-bold leading-tight">
              <HomeOptionIcon icon={icon} color={primaryAccent} compact solidTile={solidTiles} />
              <span>{title}</span>
            </h2>
            {status && <span role="status" className={`text-right text-sm leading-tight ${solidTiles ? '' : 'text-white/75'}`}>{status}</span>}
          </div>
          <div className={`grid gap-2 px-2 pb-2 ${actions.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
            {actions.map(({ id: actionId, title: actionTitle, label: actionLabel, icon: ActionIcon, onSelect, disabled }) => (
              <button
                key={actionId}
                type="button"
                {...navigation.selectableProps(actionId)}
                aria-label={actionLabel}
                disabled={disabled}
                onClick={onSelect}
                className={`relative flex min-h-[clamp(52px,12vh,96px)] min-w-0 items-center justify-center gap-2 rounded-xl border px-1 text-center font-semibold leading-tight text-white ${solidTiles ? 'border-transparent bg-[#080808] hover:bg-[#202020] active:bg-[#292929]' : 'border-white/15 bg-white/8 hover:border-white/45 hover:bg-white/14 active:bg-white/20'} focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-white disabled:opacity-55 ${actions.length === 3 ? 'text-[clamp(14px,2.3vw,24px)]' : 'text-[clamp(18px,3.2vw,34px)]'}`}
              >
                <ActionIcon className={`hidden size-[clamp(20px,3vw,34px)] shrink-0 ${actions.length === 3 ? 'lg:block' : 'sm:block'}`} style={{ color: primaryAccent }} aria-hidden="true" />
                {actionTitle}
                <FootswitchSelectionOverlay selected={navigation.selectedId === actionId} fineMode={false} radius="0.75rem" inset="-2px" />
              </button>
            ))}
          </div>
        </section>
      ) : (
        <button
          key={id}
          type="button"
          {...navigation.selectableProps(id)}
          onClick={() => onOpen(id)}
          className={`relative flex min-h-[92px] min-w-0 items-center rounded-[1.4rem] border border-white/15 font-bold text-white transition-colors hover:border-white/45 active:border-white/65 focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-white ${compactCards && !wide ? 'flex-col justify-center gap-2 px-1 text-center text-[clamp(14px,2.5vw,36px)]' : 'gap-3 px-3 text-left text-lg sm:gap-5 sm:px-7 sm:text-3xl lg:px-9 lg:text-[2.75rem]'} ${splitDestinationCards && wide ? 'col-span-2' : ''}`}
          style={solidTiles ? { backgroundColor: primaryAccent, color: '#080808' } : HOME_CAROUSEL_SLIDE_STYLE}
        >
          <HomeOptionIcon icon={icon} color={primaryAccent} compact={compactCards} solidTile={solidTiles} />
          {badge}
          <span className={compactCards && !wide ? 'leading-tight' : 'flex-1 leading-tight'}>{title}</span>
          {(!compactCards || wide) && <ChevronRight className={`hidden h-7 w-7 shrink-0 sm:block ${solidTiles ? '' : 'text-white/55'}`} aria-hidden="true" />}
          <FootswitchSelectionOverlay selected={navigation.selectedId === id} fineMode={false} radius="1.4rem" />
        </button>
      ))}
      <FootswitchHintOverlay fineMode={navigation.fineMode} expressionPedal={navigation.expressionPedal}
        labels={navigation.labels} visible={navigation.labelsVisible} />
    </section>
  );
}
