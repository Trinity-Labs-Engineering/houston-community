import type { ComponentType, LazyExoticComponent } from 'react';

export interface HoustonPluginViewProps {
  onBack?: () => void;
  backLabel?: string;
}

export interface HoustonPluginWidgetControlsProps {
  onOpenPlugin?: (pluginId: string) => void;
  onRequestClose?: () => void;
}

export type HoustonPluginViewComponent =
  | ComponentType<HoustonPluginViewProps>
  | LazyExoticComponent<ComponentType<HoustonPluginViewProps>>;

export interface HoustonPluginDefinition {
  id: string;
  title: string;
  description: string;
  detail: string;
  accent: string;
  order?: number;
  icon: ComponentType<{ className?: string }>;
  View: HoustonPluginViewComponent;
  Preview?: ComponentType;
  WidgetControls?: ComponentType<HoustonPluginWidgetControlsProps>;
}
