import type { HoustonPluginDefinition } from '@plugins/types';
import recorder8Plugin from '@plugins/recorder8/frontend/index';
import tunerPlugin from '@plugins/tuner/frontend/index';

export const PLUGIN_REGISTRY: HoustonPluginDefinition[] = [
  recorder8Plugin,
  tunerPlugin,
]
  .sort((left, right) => {
    const leftOrder = left.order ?? Number.MAX_SAFE_INTEGER;
    const rightOrder = right.order ?? Number.MAX_SAFE_INTEGER;
    if (leftOrder !== rightOrder) {
      return leftOrder - rightOrder;
    }
    return left.title.localeCompare(right.title);
  });

export function findPluginById(pluginId: string): HoustonPluginDefinition | undefined {
  return PLUGIN_REGISTRY.find((plugin) => plugin.id === pluginId);
}
