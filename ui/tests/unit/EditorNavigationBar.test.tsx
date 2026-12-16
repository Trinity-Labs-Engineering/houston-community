import { fireEvent, render, screen, within } from '@testing-library/react';
import { ArrowLeft, Pencil, Power, SlidersHorizontal } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';

import { EditorNavigationBar } from '../../src/components/views/models/navigation/EditorNavigationBar';
import { PresetOnlyEditorNavigation } from '../../src/components/views/models/preset-editor/PresetOnlyEditorNavigation';

describe('EditorNavigationBar', () => {
  it('keeps the editor header intact while showing a preset save dialog', () => {
    const { container } = render(
      <PresetOnlyEditorNavigation
        title="Preset"
        onBack={vi.fn()}
        onOpenSettings={vi.fn()}
        onSave={vi.fn()}
        onOpenMixer={vi.fn()}
        inputRouting={{ A: 1, B: 2 }}
        outputSources={{ 1: 'BUSA', 2: 'BUSB' }}
        onCycleInput={vi.fn()}
        onCycleOutput={vi.fn()}
        showExitPrompt
        canSaveAndExit
      />,
    );

    const navbar = container.querySelector('header') as HTMLElement;
    const navigation = container.querySelector('nav') as HTMLElement;

    const dialog = screen.getByRole('dialog');
    const save = within(dialog).getByRole('button', { name: 'Save' });
    expect(within(dialog).getByText('Save This Preset?')).toBeTruthy();
    expect(save.style.backgroundColor).toBe('rgb(241, 80, 37)');
    const close = within(dialog).getByRole('button', { name: 'Close save dialog' });
    expect(close.querySelector('.lucide-x')).not.toBeNull();
    expect(close.style.color).toBe('rgb(241, 80, 37)');
    expect(navbar.className).not.toContain('rounded-tr-[2.5rem]');
    expect(navigation.className).toContain('pr-3');
  });

  it('can extend the final action to a rounded right edge', () => {
    const { container } = render(
      <EditorNavigationBar
        title="Save changes?"
        roundedTopCorners
        flushRightEdge
        leftItems={[{
          key: 'back',
          icon: ArrowLeft,
          label: 'Back',
          onClick: vi.fn(),
        }]}
        rightItems={[{
          key: 'save',
          icon: SlidersHorizontal,
          label: 'Save',
          onClick: vi.fn(),
          active: true,
        }]}
      />,
    );

    const navbar = container.querySelector('header') as HTMLElement;
    const navigation = container.querySelector('nav') as HTMLElement;

    expect(navbar.className).toContain('rounded-tr-[2.5rem]');
    expect(navbar.className).toContain('overflow-hidden');
    expect(navigation.className).toContain('pr-0');
    expect(navigation.className).not.toContain('pr-3');
  });

  it('themes an enabled virtual-loop power control like an amp-stage bypass', () => {
    const onToggle = vi.fn();
    render(
      <EditorNavigationBar
        title="Virtual Loop 1"
        leftItems={[{
          key: 'back',
          icon: ArrowLeft,
          label: 'Back',
          onClick: vi.fn(),
        }]}
        rightItems={[{
          key: 'virtual-loop-power',
          icon: Power,
          label: 'Turn VL-1 Off',
          onClick: onToggle,
          virtualLoopEnabled: true,
        }]}
      />,
    );

    const power = screen.getByRole('button', { name: 'Turn VL-1 Off' });
    expect(power.getAttribute('aria-pressed')).toBe('true');
    expect(power.style.backgroundColor).toBe('rgb(59, 130, 246)');
    expect(power.style.color).toBe('var(--app-surface)');
    expect(power.querySelector('[data-virtual-loop-enabled="true"]')).toBeTruthy();

    fireEvent.click(power);
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it('keeps the shared navbar surface and renders borderless positional quick actions', () => {
    const { container } = render(
      <EditorNavigationBar
        title="Preset"
        titleIcon={Pencil}
        titleIconColor="#F15025"
        leftItems={[{
          key: 'back',
          icon: ArrowLeft,
          label: 'Back',
          onClick: vi.fn(),
        }]}
        rightItems={[{
          key: 'mixer',
          icon: SlidersHorizontal,
          label: 'Mixer',
          onClick: vi.fn(),
          active: true,
          quickActionColor: '#00C46E',
        }]}
      />,
    );

    const navbar = container.querySelector('header') as HTMLElement;
    const mixer = screen.getByRole('button', { name: 'Mixer' });

    expect(navbar.style.backgroundColor).toBe('var(--app-surface)');
    const titleIcon = container.querySelector('[data-editor-title-icon="true"]') as SVGElement;
    expect(titleIcon).toBeTruthy();
    expect(titleIcon.style.color).toBe('rgb(241, 80, 37)');
    expect(mixer.dataset.editorQuickAction).toBe('true');
    expect(mixer.className).toContain('rounded-full');
    expect(mixer.style.backgroundColor).toBe('rgb(59, 130, 246)');
    expect(mixer.style.borderColor).toBe('');
    expect(mixer.style.color).toBe('var(--app-surface)');
    expect(mixer.querySelector('[data-nav-active-indicator="true"]')).toBeNull();
  });

  it('renders numbered CTRL outputs in an undivided group before quick actions', () => {
    const onControl1 = vi.fn();
    const { container } = render(
      <EditorNavigationBar
        title="Preset"
        leftItems={[{
          key: 'back',
          icon: ArrowLeft,
          label: 'Back',
          onClick: vi.fn(),
        }]}
        rightItems={[
          {
            key: 'control-output-1',
            icon: Power,
            label: 'CTRL output 1',
            onClick: onControl1,
            groupLabel: 'CTRL\nOUT',
            controlOutputNumber: 1,
          },
          {
            key: 'control-output-2',
            icon: Power,
            label: 'CTRL output 2',
            onClick: vi.fn(),
            active: true,
            groupLabel: 'CTRL\nOUT',
            controlOutputNumber: 2,
          },
          {
            key: 'mixer',
            icon: SlidersHorizontal,
            label: 'Mixer',
            onClick: vi.fn(),
            quickActionColor: '#00C46E',
          },
        ]}
      />,
    );

    const controlGroup = container.querySelector<HTMLElement>('[data-editor-nav-group]') as HTMLElement;
    const controlLabel = controlGroup.querySelector<HTMLElement>('[data-editor-nav-group-label="true"]') as HTMLElement;
    const control1 = screen.getByRole('button', { name: 'CTRL output 1' });
    const control2 = screen.getByRole('button', { name: 'CTRL output 2' });
    const mixer = screen.getByRole('button', { name: 'Mixer' });

    expect(controlLabel.textContent).toBe('CTRL\nOUT');
    expect(controlLabel.classList.contains('text-[18px]')).toBe(true);
    expect(controlLabel.classList.contains('border-r')).toBe(false);
    expect(control1.dataset.editorControlOutput).toBe('1');
    expect(control1.textContent).toBe('1');
    expect(control1.getAttribute('aria-pressed')).toBe('false');
    expect(control1.classList.contains('border-r')).toBe(false);
    expect(control2.dataset.editorControlOutput).toBe('2');
    expect(control2.textContent).toBe('2');
    expect(control2.getAttribute('aria-pressed')).toBe('true');
    expect(control2.classList.contains('border-r')).toBe(false);
    expect(controlGroup.compareDocumentPosition(mixer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(control1);
    expect(onControl1).toHaveBeenCalledOnce();
  });
});
