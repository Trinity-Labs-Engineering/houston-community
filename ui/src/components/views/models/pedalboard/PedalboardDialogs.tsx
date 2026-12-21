import { useEffect, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Trash2, TriangleAlert, type LucideIcon } from 'lucide-react';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import {
  EDIT_DIALOG_MAX_HEIGHT,
  EDIT_DIALOG_OVERLAY,
  EDIT_DIALOG_RADIUS,
  EDIT_DIALOG_SURFACE_STYLE,
  EDIT_DIALOG_WIDTH,
} from '../ui/EditDialogTheme';
import { PaletteSwatchSelector } from '../ui/PaletteSwatchSelector';
import { SwipeScrollViewport } from '../manager/managerBrowser';
import { normaliseHexColor, paletteColor, useColorPaletteConfig } from '../../../../lib/colorPalettes';
import { virtualPedalCategoryLabel } from '../../../../lib/virtualPedalCategories';
import { EffectCategoryIcon } from '../pedals/EffectCategoryIcon';
import { HardwarePedalTile } from '../pedals/HardwarePedalTile';

import './pedalDialog.css';

type PedalShape = 'rectangle' | 'square' | 'rounded' | 'circle';

interface RemovePedalboardDialogProps {
  open: boolean;
  boardNumber: 1 | 2 | 3 | 4 | 5;
  boardName?: string;
  onClose: () => void;
  onConfirm: () => void;
}

export function RemovePedalboardDialog({
  open,
  boardNumber,
  boardName,
  onClose,
  onConfirm,
}: RemovePedalboardDialogProps) {
  const resolvedBoardName = boardName?.trim() || `My Pedalboard ${boardNumber}`;
  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-[340] flex items-center justify-center overflow-hidden backdrop-blur-sm"
      style={{
        background: EDIT_DIALOG_OVERLAY,
        padding: 'var(--dialog-edge-gap)',
      }}
      onClick={onClose}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="remove-pedalboard-title"
        aria-describedby="remove-pedalboard-description"
        data-remove-pedalboard-dialog="true"
        className="w-full overflow-hidden border shadow-2xl"
        style={{
          ...EDIT_DIALOG_SURFACE_STYLE,
          width: 'min(42rem, calc(100vw - (var(--dialog-edge-gap) * 2)))',
          maxWidth: '42rem',
          borderRadius: EDIT_DIALOG_RADIUS,
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="grid gap-5 p-7">
          <div className="flex items-start gap-4">
            <div
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border"
              style={{
                borderColor: 'var(--app-border)',
                backgroundColor: 'var(--app-surface-inset)',
                color: 'var(--app-highlight)',
              }}
            >
              <TriangleAlert className="h-7 w-7" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id="remove-pedalboard-title" className="text-[1.65rem] font-bold leading-tight">
                Remove “{resolvedBoardName}”?
              </h2>
              <p
                id="remove-pedalboard-description"
                className="mt-2 text-[1.08rem] font-medium leading-relaxed"
                style={{ color: 'var(--app-text-secondary)' }}
              >
                “{resolvedBoardName}” may be used by existing presets. Removing it may affect those presets and cannot be undone.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={onClose}
              className="app-dialog-control app-dialog-control--nav app-dialog-control--neutral !min-h-[3.5rem]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="app-dialog-control app-dialog-control--nav app-dialog-control--primary flex !min-h-[3.5rem] items-center justify-center gap-3 text-center"
            >
              <Trash2 className="h-7 w-7 shrink-0" strokeWidth={2.5} aria-hidden="true" />
              <span>Remove</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export interface PedalShapeOption {
  name: string;
  value: PedalShape;
  icon: LucideIcon;
}

interface PedalLike {
  name?: string;
  color?: string;
  shape?: PedalShape;
  type?: string;
}

interface PedalDialogFormProps {
  mode: 'add' | 'customise';
  inputId: string;
  name: string;
  color: string;
  category: string;
  categoryOptions: string[];
  actionLabel: 'Add' | 'Save';
  onNameChange: (name: string) => void;
  onColorChange: (color: string) => void;
  onCategoryChange: (category: string) => void;
  onAddCategory?: (category: string) => void;
  onClose: () => void;
  onAction: () => void;
}

function PedalDialogForm({
  mode,
  inputId,
  name,
  color,
  category,
  categoryOptions,
  actionLabel,
  onNameChange,
  onColorChange,
  onCategoryChange,
  onAddCategory,
  onClose,
  onAction,
}: PedalDialogFormProps) {
  const colorPalettes = useColorPaletteConfig();
  const [newCategoryName, setNewCategoryName] = useState('');
  const [showAddCategory, setShowAddCategory] = useState(false);

  const handleAddCategory = () => {
    const normalisedCategory = newCategoryName.toLowerCase().trim();
    if (!normalisedCategory || categoryOptions.includes(normalisedCategory) || !onAddCategory) {
      return;
    }
    onAddCategory(normalisedCategory);
    onCategoryChange(normalisedCategory);
    setNewCategoryName('');
    setShowAddCategory(false);
  };

  return (
    <div
      data-osk-overlay="true"
      data-osk-no-scroll="true"
      className="fixed inset-0 z-[340] flex items-center justify-center overflow-hidden backdrop-blur-sm transition-[padding] duration-200 ease-out"
      style={{
        background: EDIT_DIALOG_OVERLAY,
        paddingTop: 'var(--dialog-edge-gap)',
        paddingRight: 'var(--dialog-edge-gap)',
        paddingBottom: 'calc(var(--osk-safe-area, 0px) + var(--dialog-edge-gap))',
        paddingLeft: 'var(--dialog-edge-gap)',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'add' ? 'Create Physical Pedal' : 'Customise Physical Pedal'}
        data-osk-modal="true"
        data-osk-no-scroll="true"
        data-osk-persistent="true"
        data-osk-keep-controls="true"
        data-add-pedal-dialog={mode === 'add' ? 'true' : undefined}
        data-pedalboard-dialog={mode === 'customise' ? 'customise' : undefined}
        className="flex min-h-0 w-full flex-col overflow-hidden border shadow-2xl"
        style={{
          backgroundColor: 'var(--app-surface-panel)',
          borderColor: 'var(--app-border)',
          color: 'var(--app-text-primary)',
          ['--dialog-accent-color' as '--dialog-accent-color']: 'var(--app-highlight)',
          ['--dialog-accent-contrast' as '--dialog-accent-contrast']: 'var(--app-highlight-contrast)',
          ['--dialog-modal-width' as '--dialog-modal-width']: EDIT_DIALOG_WIDTH,
          width: EDIT_DIALOG_WIDTH,
          maxWidth: EDIT_DIALOG_WIDTH,
          maxHeight: EDIT_DIALOG_MAX_HEIGHT,
          height: 'auto',
          borderRadius: EDIT_DIALOG_RADIUS,
        }}
      >
        <div className="pedal-dialog-layout grid grid-cols-[auto_minmax(0,1fr)] items-center gap-5 p-4 lg:p-5">
          <div
            aria-label="Pedal preview"
            className="flex w-fit items-center justify-center self-center rounded-[1rem] border p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
            style={{
              borderColor: 'var(--app-border)',
              backgroundColor: 'var(--app-surface-inset)',
            }}
          >
            <HardwarePedalTile
              name={name.trim() || 'New Pedal'}
              category={category}
              colorClass={color}
              className="pedal-dialog-preview-block"
            />
          </div>

          <div className="pedal-dialog-fields grid min-w-0 content-start gap-3">
            <div className="grid grid-cols-[8.75rem_minmax(0,1fr)] items-center gap-3">
              <Label
                htmlFor={inputId}
                className="justify-end text-right text-[1.22rem] font-semibold leading-none tracking-wide"
                style={{ color: 'var(--app-text-secondary)' }}
              >
                Pedal Name
              </Label>
              <div className="pedal-dialog-name-actions grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(20rem,24rem)] items-center gap-3">
                <Input
                  id={inputId}
                  value={name}
                  onChange={(event) => onNameChange(event.target.value)}
                  maxLength={32}
                  className="h-[3.5rem] w-full rounded-[1rem] border px-5 text-[1.2rem] font-semibold text-white placeholder:text-white/30 focus:outline-none"
                  style={{
                    borderColor: 'var(--app-border)',
                    backgroundColor: 'var(--app-surface-inset)',
                  }}
                />
                <div className="grid w-full max-w-[24rem] grid-cols-2 gap-2 justify-self-end">
                  <button
                    type="button"
                    data-osk-dismiss="true"
                    onClick={onClose}
                    className="app-dialog-control app-dialog-control--nav app-dialog-control--neutral !min-h-[3.5rem]"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    data-osk-dismiss="true"
                    onClick={onAction}
                    disabled={!name.trim()}
                    className="app-dialog-control app-dialog-control--nav app-dialog-control--primary !min-h-[3.5rem]"
                    style={!name.trim() ? {
                      backgroundColor: 'rgba(255, 255, 255, 0.08)',
                      borderColor: 'var(--app-border)',
                      color: 'var(--app-text-secondary)',
                    } : undefined}
                  >
                    {actionLabel}
                  </button>
                </div>
              </div>
            </div>

            <div className="grid min-w-0 grid-cols-[8.75rem_minmax(0,1fr)] items-center gap-3">
              <Label
                className="justify-end text-right text-[1.22rem] font-semibold leading-none tracking-wide"
                style={{ color: 'var(--app-text-secondary)' }}
              >
                Category
              </Label>
              <div
                className="w-full rounded-[1rem] border p-1.5"
                style={{
                  borderColor: 'var(--app-border)',
                  backgroundColor: 'var(--app-surface-inset)',
                }}
              >
                <div className="grid grid-cols-[1.35rem_minmax(0,1fr)_1.35rem] items-center">
                  <ChevronLeft
                    aria-hidden="true"
                    className="pointer-events-none h-5 w-5 justify-self-start"
                    style={{ color: 'var(--app-text-secondary)' }}
                  />
                  <SwipeScrollViewport direction="horizontal" className="h-[2.65rem] min-w-0">
                    <div className="flex min-w-max items-center gap-2 pr-2">
                      {categoryOptions.map((option) => (
                        <button
                          key={option}
                          type="button"
                          onClick={() => onCategoryChange(option)}
                          aria-pressed={category === option}
                          className="inline-flex h-[2.5rem] items-center gap-2 rounded-[0.8rem] px-3 text-[0.95rem] font-semibold transition-all"
                          style={
                            category === option
                              ? {
                                  backgroundColor: 'var(--app-highlight)',
                                  color: 'var(--app-highlight-contrast)',
                                }
                              : {
                                  backgroundColor: 'rgba(255, 255, 255, 0.06)',
                                  color: 'var(--app-text-secondary)',
                                }
                          }
                        >
                          <EffectCategoryIcon category={option} className="h-5 w-6" />
                          {virtualPedalCategoryLabel(option)}
                        </button>
                      ))}
                      {showAddCategory ? (
                        <div className="relative w-[18rem] shrink-0">
                          <Input
                            value={newCategoryName}
                            onChange={(event) => setNewCategoryName(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                handleAddCategory();
                              }
                            }}
                            className="h-[2.5rem] rounded-[0.8rem] pr-10 text-[0.95rem] font-semibold text-white"
                            style={{
                              backgroundColor: 'var(--app-surface-panel)',
                              borderColor: 'var(--app-border)',
                            }}
                            autoFocus
                          />
                          <button
                            type="button"
                            onClick={handleAddCategory}
                            disabled={!newCategoryName.trim() || categoryOptions.includes(newCategoryName.toLowerCase().trim())}
                            className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-[0.75rem] transition-all disabled:cursor-not-allowed disabled:opacity-40"
                            style={{
                              backgroundColor: 'var(--app-highlight)',
                              color: 'var(--app-highlight-contrast)',
                            }}
                            aria-label="Confirm new category"
                          >
                            <Check className="h-4 w-4" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowAddCategory(true)}
                          className="h-[2.5rem] shrink-0 rounded-[0.8rem] px-3 text-[0.95rem] font-semibold transition-all"
                          style={{
                            backgroundColor: 'var(--app-highlight)',
                            color: 'var(--app-highlight-contrast)',
                          }}
                        >
                          Add Category
                        </button>
                      )}
                    </div>
                  </SwipeScrollViewport>
                  <ChevronRight
                    aria-hidden="true"
                    className="pointer-events-none h-5 w-5 justify-self-end"
                    style={{ color: 'var(--app-text-secondary)' }}
                  />
                </div>
              </div>
            </div>

            <div className="grid min-w-0 grid-cols-[8.75rem_minmax(0,1fr)] items-center gap-3">
              <Label
                className="justify-end text-right text-[1.22rem] font-semibold leading-none tracking-wide"
                style={{ color: 'var(--app-text-secondary)' }}
              >
                Colour
              </Label>
              <PaletteSwatchSelector
                value={color}
                colors={['#FFFFFF', '#C0C0C0', '#808080', '#404040', '#000000', ...colorPalettes.realPedal]}
                ariaLabel="Real pedal colour options"
                optionLabel="pedal"
                onChange={onColorChange}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

interface CustomisePedalDialogProps {
  pedal: PedalLike | null;
  open: boolean;
  onClose: () => void;
  onSave: (updates: Partial<PedalLike>) => void;
  shapeOptions: PedalShapeOption[];
  categoryOptions: string[];
  customCategories?: string[];
  onAddCategory?: (category: string) => void;
}

export function CustomisePedalDialog({
  pedal,
  open,
  onClose,
  onSave,
  shapeOptions: _shapeOptions,
  categoryOptions,
  customCategories = [],
  onAddCategory,
}: CustomisePedalDialogProps) {
  const colorPalettes = useColorPaletteConfig();
  const [name, setName] = useState('');
  const [color, setColor] = useState(colorPalettes.realPedal[0]);
  const [shape, setShape] = useState<PedalShape>('rounded');
  const [category, setCategory] = useState('overdrive');
  const savedCategory = pedal?.type;
  const allCategoryOptions = Array.from(new Set([...categoryOptions, ...customCategories, ...(savedCategory ? [savedCategory] : [])]))
    .filter(option => !savedCategory || option === savedCategory || virtualPedalCategoryLabel(option) !== virtualPedalCategoryLabel(savedCategory));

  useEffect(() => {
    if (!open) {
      return;
    }
    setName(pedal?.name || '');
    setColor(normaliseHexColor(pedal?.color, colorPalettes.realPedal[0]));
    setShape(pedal?.shape || 'rounded');
    setCategory(pedal?.type || 'overdrive');
  }, [colorPalettes.realPedal, open, pedal]);

  if (!open) {
    return null;
  }

  return (
    <PedalDialogForm
      mode="customise"
      inputId="pedal-name"
      name={name}
      color={color}
      category={category}
      categoryOptions={allCategoryOptions}
      actionLabel="Save"
      onNameChange={setName}
      onColorChange={setColor}
      onCategoryChange={setCategory}
      onAddCategory={onAddCategory}
      onClose={onClose}
      onAction={() => onSave({ name: name.trim(), color, shape, type: category })}
    />
  );
}

interface AddPedalDialogProps {
  open: boolean;
  colorDefaultIndex?: number;
  onClose: () => void;
  onAdd: (pedal: {
    type: string;
    name: string;
    color: string;
    shape: PedalShape;
    knobs: { label: string; value: number }[];
  }) => void;
  customCategories: string[];
  onAddCategory: (category: string) => void;
  shapeOptions: PedalShapeOption[];
  categoryOptions: string[];
}

export function AddPedalDialog({
  open,
  colorDefaultIndex = 0,
  onClose,
  onAdd,
  customCategories,
  onAddCategory,
  shapeOptions: _shapeOptions,
  categoryOptions,
}: AddPedalDialogProps) {
  const colorPalettes = useColorPaletteConfig();
  const defaultCategory = categoryOptions.includes('overdrive')
    ? 'overdrive'
    : categoryOptions[0] ?? 'overdrive';
  const [name, setName] = useState('');
  const [color, setColor] = useState(colorPalettes.realPedal[0]);
  const [category, setCategory] = useState(defaultCategory);
  const allCategoryOptions = Array.from(new Set([...categoryOptions, ...customCategories]));

  useEffect(() => {
    if (open) {
      return;
    }
    setName('');
    setColor(paletteColor('realPedal', colorDefaultIndex, colorPalettes));
    setCategory(defaultCategory);
  }, [colorDefaultIndex, colorPalettes, defaultCategory, open]);

  const handleAdd = () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      return;
    }

    onAdd({
      type: category,
      name: trimmedName,
      color,
      shape: 'rounded',
      knobs: [
        { label: 'Knob 1', value: 50 },
        { label: 'Knob 2', value: 50 },
        { label: 'Knob 3', value: 50 },
      ],
    });
    onClose();
  };

  if (!open) {
    return null;
  }

  return (
    <PedalDialogForm
      mode="add"
      inputId="new-pedal-name"
      name={name}
      color={color}
      category={category}
      categoryOptions={allCategoryOptions}
      actionLabel="Add"
      onNameChange={setName}
      onColorChange={setColor}
      onCategoryChange={setCategory}
      onAddCategory={onAddCategory}
      onClose={onClose}
      onAction={handleAdd}
    />
  );
}
