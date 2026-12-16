import {
  VirtualLoopEditor,
  type VirtualLoopEditorProps,
} from './VirtualLoopEditor';
import {
  PresetOnlyEditorNavigation,
  type PresetOnlyEditorChromeProps,
} from './models/preset-editor/PresetOnlyEditorNavigation';
import type { EditorNavigationBarItem } from './models/navigation/EditorNavigationBar';
import { FootswitchNavigationEnabled, useFootswitchNavigation } from '../../lib/footswitchNavigation';

const BANK_NAVIGATION_ITEMS = [{ id: 'bank', row: 0, col: 0 }];
const BANK_FOOTSWITCH_LABELS: [string, string, string, string, string] = [
  'Previous Bank', 'Next Bank', 'Previous Snapshot', '–', 'Next Snapshot',
];

function bankEditorAcceptsFootswitches() {
  return !document.querySelector('[role="dialog"], [role="alertdialog"], [data-home-popup], main[aria-hidden="true"]');
}

interface VirtualOnlyEditorProps extends Omit<
  VirtualLoopEditorProps,
  'allowLoopSwitching' | 'renderNavigation'
> {
  navigation: PresetOnlyEditorChromeProps;
  navigationRightItems?: EditorNavigationBarItem[];
}

export function VirtualOnlyEditor({
  navigation,
  navigationRightItems = [],
  ...virtualLoopEditorProps
}: VirtualOnlyEditorProps) {
  const snapshots = virtualLoopEditorProps.snapshotNavigation;
  useFootswitchNavigation({
    active: Boolean(snapshots && !snapshots.footswitchPaused) && virtualLoopEditorProps.runtimeEnabled !== false,
    items: BANK_NAVIGATION_ITEMS,
    navigationLabels: BANK_FOOTSWITCH_LABELS,
    canHandleKeyDown: bankEditorAcceptsFootswitches,
    onTapSelect: () => true,
    onNavigate: direction => {
      if (direction === 'up' || direction === 'down') snapshots?.moveBank?.(direction === 'up' ? -1 : 1);
      else if (!snapshots?.disabled) snapshots?.move(direction === 'left' ? -1 : 1);
      return true;
    },
  });
  return (
    <FootswitchNavigationEnabled.Provider value={!snapshots}>
      <VirtualLoopEditor
        {...virtualLoopEditorProps}
        allowLoopSwitching={!virtualLoopEditorProps.ampOnly}
        simultaneousLoops={!virtualLoopEditorProps.ampOnly}
        inputRouting={navigation.inputRouting}
        outputSources={navigation.outputSources}
        onCycleInput={navigation.onCycleInput}
        onCycleOutput={navigation.onCycleOutput}
        onOpenSignalMixer={navigation.onOpenMixer}
        renderNavigation={(context) => (
          <PresetOnlyEditorNavigation
            {...navigation}
            showRoutingControls={false}
            showMixerControl={false}
            isEditingTitle={virtualLoopEditorProps.snapshotNavigation ? false : navigation.isEditingTitle}
            statusOverride={virtualLoopEditorProps.snapshotNavigation ? null : navigation.statusOverride}
            leftAccessory={context.virtualLoadIndicator}
            leftAccessoryAfterItems
            extraLeftItems={[
              ...(navigation.extraLeftItems ?? []),
              ...(virtualLoopEditorProps.ampOnly && context.soloNavigationItem ? [context.soloNavigationItem] : []),
            ]}
            backTitle="Leave preset editor"
            onBack={context.onBack}
            showInputBufferControl={virtualLoopEditorProps.ampOnly}
            extraRightItems={[
              ...(context.mixerNavigationItem && !navigationRightItems.some(item => item.key === 'mixer')
                ? [context.mixerNavigationItem] : []),
              ...navigationRightItems,
            ]}
          />
        )}
      />
    </FootswitchNavigationEnabled.Provider>
  );
}
