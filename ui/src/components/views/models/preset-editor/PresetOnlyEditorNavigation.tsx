import type { KeyboardEvent, ReactNode } from 'react';
import { ArrowLeft, LogIn, LogOut, Settings, SlidersHorizontal } from 'lucide-react';
import type {
  BusId,
  InputChannel,
  OutputSourceRouting,
} from '../../../../lib/presetEditorState';
import {
  EditorNavigationBar,
  type EditorNavigationBarItem,
} from '../navigation/EditorNavigationBar';
import { UTILITY_QUICK_ACTION_COLORS } from '../navigation/quickActionPresentation';
import type { NavbarStatusOverride } from '../navigation/NavbarStatusSurface';
import { SaveChangesDialog, SaveChangesNameField } from '../ui/SaveChangesDialog';

export interface PresetOnlyEditorNavigationProps {
  title: string;
  titleColor?: string;
  leftAccessory?: ReactNode;
  leftAccessoryAfterItems?: boolean;
  rightAccessory?: ReactNode;
  customContentTargetId?: string | null;
  roundedTopCorners?: boolean;
  backTitle?: string;
  onBack: () => void;
  onOpenSettings: () => void;
  onSave: () => void;
  onOpenMixer: () => void;
  inputRouting: Record<BusId, InputChannel>;
  outputSources: OutputSourceRouting;
  onCycleInput: (bus: BusId) => void;
  onCycleOutput: (output: InputChannel) => void;
  showRoutingControls?: boolean;
  showMixerControl?: boolean;
  extraLeftItems?: EditorNavigationBarItem[];
  recorderSettingsItem?: EditorNavigationBarItem;
  extraRightItems?: EditorNavigationBarItem[];
  isEditingTitle?: boolean;
  onTitleClick?: () => void;
  onTitleInputChange?: (value: string) => void;
  onTitleInputBlur?: () => void;
  onTitleInputKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  showExitPrompt?: boolean;
  exitItemName?: string;
  exitSaveLabel?: string;
  exitNameLabel?: string;
  exitNameValue?: string;
  showExitNameField?: boolean;
  exitPromptError?: string;
  onExitPromptBack?: () => void;
  onDiscardAndExit?: () => void;
  onSaveAndExit?: () => void;
  canSaveAndExit?: boolean;
  isSaving?: boolean;
  statusOverride?: NavbarStatusOverride | null;
  /** Hide the input-buffer control for editor variants without analogue inputs. */
  showInputBufferControl?: boolean;
  inputBufferDisabled?: boolean | null;
  onInputBufferDisabledChange?: (disabled: boolean, source: 'read' | 'apply') => void;
}

export type PresetOnlyEditorChromeProps = Omit<
  PresetOnlyEditorNavigationProps,
  'customContentTargetId' | 'backTitle' | 'onBack' | 'extraRightItems'
>;

function nextInputLabel(value: InputChannel): InputChannel {
  return value === 1 ? 2 : 1;
}

export function PresetOnlyEditorNavigation({
  title,
  titleColor,
  leftAccessory,
  leftAccessoryAfterItems,
  rightAccessory,
  customContentTargetId = null,
  roundedTopCorners = false,
  backTitle = 'Back',
  onBack,
  onOpenSettings,
  onSave,
  onOpenMixer,
  inputRouting,
  outputSources,
  onCycleInput,
  onCycleOutput,
  showRoutingControls = true,
  showMixerControl = true,
  extraLeftItems = [],
  recorderSettingsItem,
  extraRightItems = [],
  isEditingTitle = false,
  onTitleClick,
  onTitleInputChange,
  onTitleInputBlur,
  onTitleInputKeyDown,
  showExitPrompt = false,
  exitItemName = 'This Preset',
  exitSaveLabel,
  exitNameLabel = 'Preset name',
  exitNameValue = title,
  showExitNameField = true,
  exitPromptError = '',
  onExitPromptBack,
  onDiscardAndExit,
  onSaveAndExit,
  canSaveAndExit = false,
  isSaving = false,
  statusOverride = null,
  showInputBufferControl = true,
  inputBufferDisabled,
  onInputBufferDisabledChange,
}: PresetOnlyEditorNavigationProps) {
  const inputItems: EditorNavigationBarItem[] = (['A', 'B'] as BusId[]).map((bus) => ({
    key: `input-${bus}`,
    icon: LogIn,
    label: `Path ${bus} Input ${inputRouting[bus]}`,
    badge: `${bus}${inputRouting[bus]}`,
    groupLabel: 'INPUT',
    onClick: () => onCycleInput(bus),
    title: `Path ${bus}: Input ${inputRouting[bus]}. Tap to select Input ${nextInputLabel(inputRouting[bus])}.`,
  }));
  const outputItems: EditorNavigationBarItem[] = ([1, 2] as InputChannel[]).map((output) => ({
    key: `output-${output}`,
    icon: LogOut,
    label: `${output === 1 ? 'Left' : 'Right'} Output Source ${outputSources[output]}`,
    badge: `${output === 1 ? 'L' : 'R'}${outputSources[output].replace('BUS', '')}`,
    groupLabel: 'OUTPUT',
    onClick: () => onCycleOutput(output),
    title: `${output === 1 ? 'Left' : 'Right'} Output: ${outputSources[output]}. Tap for the next source.`,
  }));

  return (
    <>
      <EditorNavigationBar
      showInputBufferControl={showInputBufferControl}
      inputBufferDisabled={inputBufferDisabled}
      onInputBufferDisabledChange={onInputBufferDisabledChange}
      statusOverride={statusOverride}
      customContentTargetId={customContentTargetId}
      roundedTopCorners={roundedTopCorners}
      leftItems={[
            {
              key: 'back',
              icon: ArrowLeft,
              label: 'Back',
              onClick: onBack,
              title: backTitle,
            },
            {
              key: 'preset-settings',
              icon: Settings,
              label: 'Preset Settings',
              onClick: onOpenSettings,
              title: 'Preset Settings',
            },
            ...extraLeftItems,
            ...(recorderSettingsItem ? [recorderSettingsItem] : []),
            ...(showRoutingControls ? inputItems : []),
          ]}
      title={title}
      titleColor={titleColor}
      leftAccessory={leftAccessory}
      leftAccessoryAfterItems={leftAccessoryAfterItems}
      rightAccessory={rightAccessory}
      isEditingTitle={isEditingTitle}
      onTitleClick={onTitleClick}
      titleInputValue={title}
      titleInputMaxLength={18}
      onTitleInputChange={onTitleInputChange}
      onTitleInputBlur={onTitleInputBlur}
      onTitleInputKeyDown={onTitleInputKeyDown}
      rightItems={[
            ...(showMixerControl ? [{
              key: 'mixer',
              icon: SlidersHorizontal,
              label: 'Mixer',
              quickActionColor: UTILITY_QUICK_ACTION_COLORS.mixer,
              onClick: onOpenMixer,
              title: 'Mixer Settings',
            }] : []),
            ...(showRoutingControls ? outputItems : []),
            ...extraRightItems,
          ]}
      />
      <SaveChangesDialog
        open={showExitPrompt}
        itemName={exitItemName}
        saveLabel={exitSaveLabel}
        busy={isSaving}
        canSave={canSaveAndExit}
        error={exitPromptError}
        onBack={onExitPromptBack ?? onBack}
        onDontSave={onDiscardAndExit ?? onBack}
        onSave={onSaveAndExit ?? onSave}
      >
        {showExitNameField && <SaveChangesNameField
          label={exitNameLabel}
          value={exitNameValue}
          maxLength={18}
          onChange={(value) => onTitleInputChange?.(value)}
          onKeyDown={onTitleInputKeyDown}
        />}
      </SaveChangesDialog>
    </>
  );
}
