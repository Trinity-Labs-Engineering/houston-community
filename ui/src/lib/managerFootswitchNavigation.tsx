import {
  type CSSProperties,
  type ReactNode,
  useMemo,
} from 'react';
import {
  FootswitchHintOverlay,
  FootswitchSelectionOverlay,
  useFootswitchNavigation,
  type FootswitchDirection,
  type FootswitchNavigationState,
  type FootswitchNavItem,
} from './footswitchNavigation';

export interface ManagerFootswitchTile {
  id: string;
  label?: string;
  disabled?: boolean;
  onSelect: () => void;
  onAction1?: () => void;
  onAction2?: () => void;
}

interface UseManagerFootswitchNavigationOptions {
  active?: boolean;
  scope: string;
  tiles: ManagerFootswitchTile[];
  labels?: [string, string, string, string, string];
}

export function useManagerFootswitchNavigation({
  active = true,
  scope,
  tiles,
  labels = ['Edit', 'Play', 'Left', 'Open', 'Right'],
}: UseManagerFootswitchNavigationOptions): FootswitchNavigationState {
  const items = useMemo<FootswitchNavItem[]>(() => (
    tiles.map((tile, index) => ({
      id: tile.id,
      row: 0,
      col: index,
      label: tile.label,
      disabled: tile.disabled,
      onSelect: tile.onSelect,
      selectEntersFineMode: false,
    }))
  ), [tiles]);

  return useFootswitchNavigation({
    active,
    items,
    initialSelectedId: tiles[0]?.id,
    selectionScope: scope,
    navigationLabels: labels,
    onNavigate: (direction: FootswitchDirection, currentItem) => {
      if (direction !== 'up' && direction !== 'down') {
        return false;
      }

      const selectedTile = tiles.find((tile) => tile.id === currentItem?.id);
      if (direction === 'up') {
        selectedTile?.onAction1?.();
        return true;
      }

      selectedTile?.onAction2?.();
      return true;
    },
  });
}

export function ManagerFootswitchTileFrame({
  id,
  nav,
  className = '',
  style,
  radius = '1.5rem',
  children,
}: {
  id: string;
  nav: FootswitchNavigationState;
  className?: string;
  style?: CSSProperties;
  radius?: string;
  children: ReactNode;
}) {
  const selected = nav.selectedId === id;

  return (
    <div
      data-footswitch-tile="true"
      data-footswitch-nav-id={id}
      data-footswitch-selected={selected || undefined}
      className={`relative ${className}`}
      style={style}
    >
      {children}
      <FootswitchSelectionOverlay
        selected={selected}
        fineMode={false}
        radius={radius}
        inset="0"
        zIndex={10}
      />
    </div>
  );
}

export function ManagerFootswitchHintOverlay({
  nav,
}: {
  nav: FootswitchNavigationState;
}) {
  return <FootswitchHintOverlay fineMode={nav.fineMode} expressionPedal={nav.expressionPedal} labels={nav.labels} visible={nav.labelsVisible} />;
}
