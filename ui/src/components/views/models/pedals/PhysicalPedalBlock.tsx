import { useLayoutEffect, useRef } from 'react';
import { letteringColour } from '../../../../lib/appTheme';
import { virtualPedalCategoryLabel } from '../../../../lib/virtualPedalCategories';
import { EffectCategoryIcon } from './EffectCategoryIcon';
import './physicalPedalBlock.css';

export function PhysicalPedalBlock({ name, category, colour, ledOn, className = '' }: {
  name: string; category?: string; colour: string; ledOn: boolean; className?: string;
}) {
  const nameRef = useRef<HTMLSpanElement>(null);
  const categoryLabel = virtualPedalCategoryLabel(category || 'effect');
  useLayoutEffect(() => {
    const label = nameRef.current!;
    const area = label.parentElement!;
    // Measure before canvas zoom, and again when Creato finishes loading.
    const fit = () => {
      if (!area.clientHeight) return;
      label.style.removeProperty('font-size');
      let size = parseFloat(getComputedStyle(label).fontSize);
      while (label.offsetHeight > area.clientHeight && size > 1) {
        size *= .92;
        label.style.fontSize = `${size}px`;
      }
    };
    fit();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    observer?.observe(area);
    document.fonts?.addEventListener('loadingdone', fit);
    return () => {
      observer?.disconnect();
      document.fonts?.removeEventListener('loadingdone', fit);
    };
  }, [name]);

  return <div data-physical-pedal-block data-pedal-colour={colour} data-pedal-led={ledOn ? 'on' : 'off'}
    className={`physical-pedal relative h-[168px] w-[168px] select-none ${className}`}
    role="img" aria-label={name} aria-description={categoryLabel}
    style={{ backgroundColor: colour, color: letteringColour(colour) }}>
    <div className="physical-pedal-print">
      <EffectCategoryIcon category={category} className="physical-pedal-symbol" />
      <div className="physical-pedal-lettering"><span ref={nameRef} data-hardware-pedal-name>{name}</span></div>
    </div>
    <i className="physical-pedal-lamp" aria-hidden="true" />
  </div>;
}
