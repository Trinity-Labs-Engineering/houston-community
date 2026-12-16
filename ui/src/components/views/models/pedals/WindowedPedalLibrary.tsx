import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SwipeScrollViewport } from '../manager/managerBrowser';
import type { Pedal } from '../virtual-stack/types';
import { preloadVirtualPedalArtwork } from './VirtualPedalArtwork';

const OVERSCAN = 2;
const CARD_WIDTH = 168;
const CARD_HEIGHT = 220;
const CATEGORY_GAP = 44;

export interface PedalLibraryCategory {
  id: string;
  label: string;
  startIndex: number;
  count: number;
}

export interface PedalLibraryCategoryNavigation {
  id: string;
  request: number;
}

/** Keep scroll width and keyboard navigation intact without mounting the whole catalog. */
export const WindowedPedalLibrary = memo(function WindowedPedalLibrary({
  pedals,
  renderPedal,
  selectedPedalId,
  draggedPedalId,
  gap = 18,
  align = 'bottom',
  nativeTouchScroll = true,
  fitHeight = false,
  categories,
  initialCategoryId,
  categoryNavigation,
  onCategoryChange,
}: {
  pedals: Pedal[];
  renderPedal: (pedal: Pedal, index: number) => ReactNode;
  selectedPedalId?: string | null;
  draggedPedalId?: string | null;
  gap?: number;
  align?: 'top' | 'bottom';
  nativeTouchScroll?: boolean;
  fitHeight?: boolean;
  /** Optional contiguous sections in the flat pedal array; indexes stay stable for dragging and footswitches. */
  categories?: PedalLibraryCategory[];
  initialCategoryId?: string;
  categoryNavigation?: PedalLibraryCategoryNavigation | null;
  onCategoryChange?: (categoryId: string) => void;
}) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<number | null>(null);
  const initialCategoryRef = useRef(initialCategoryId);
  const navigationInitializedRef = useRef(false);
  const lastNavigationRequestRef = useRef(categoryNavigation?.request);
  const navigationPositionRef = useRef<{ id: string; left: number; sectionLeft: number; layoutWidth: number; viewportWidth: number } | null>(null);
  const reportedCategoryRef = useRef<string | null>(null);
  const grouped = Boolean(categories?.length);
  const horizontalInset = grouped ? 0 : 8;
  const verticalInset = grouped ? 4 : 8;
  const [viewportHeight, setViewportHeight] = useState(CARD_HEIGHT + verticalInset * 2);
  const scale = fitHeight ? Math.max(0.5, Math.min(1, (viewportHeight - verticalInset * 2) / CARD_HEIGHT)) : 1;
  const cardWidth = CARD_WIDTH * scale;
  const cardHeight = CARD_HEIGHT * scale;
  const stride = cardWidth + gap;
  const layout = useMemo(() => {
    const offsets: number[] = [];
    const sections: Array<PedalLibraryCategory & { left: number; width: number }> = [];
    let left = horizontalInset;
    if (categories?.length) {
      for (const category of categories) {
        const width = category.count > 0 ? category.count * stride - gap : cardWidth;
        sections.push({ ...category, left, width });
        for (let index = 0; index < category.count; index += 1) {
          offsets[category.startIndex + index] = left + index * stride;
        }
        left += width + CATEGORY_GAP;
      }
      left -= CATEGORY_GAP;
    } else {
      for (let index = 0; index < pedals.length; index += 1) offsets.push(horizontalInset + index * stride);
      left += Math.max(0, pedals.length * stride - gap);
    }
    return { offsets, sections, width: left + horizontalInset };
  }, [cardWidth, categories, gap, horizontalInset, pedals.length, stride]);
  const [range, setRange] = useState({ start: 0, end: 6 });
  const measure = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    if (fitHeight && viewport.clientHeight > 0) setViewportHeight(viewport.clientHeight);
    const pinned = navigationPositionRef.current;
    const pinnedSection = pinned && layout.sections.find((section) => section.id === pinned.id);
    if (pinned && pinnedSection && (pinned.sectionLeft !== pinnedSection.left || pinned.layoutWidth !== layout.width || pinned.viewportWidth !== viewport.clientWidth)) {
      // Keep a requested folder aligned when card sizes or viewport width change,
      // including an empty folder with no selected pedal to bring it into view.
      viewport.scrollLeft = Math.min(pinnedSection.left, Math.max(0, layout.width - viewport.clientWidth));
      navigationPositionRef.current = { id: pinned.id, left: viewport.scrollLeft, sectionLeft: pinnedSection.left, layoutWidth: layout.width, viewportWidth: viewport.clientWidth };
    } else if (pinned && !pinnedSection) {
      navigationPositionRef.current = null;
    }
    // Offsets include category separators. Find the visible window without mounting every card.
    const firstAtOrAfter = (position: number) => {
      let low = 0;
      let high = layout.offsets.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (layout.offsets[middle] < position) low = middle + 1;
        else high = middle;
      }
      return low;
    };
    const start = Math.max(0, firstAtOrAfter(viewport.scrollLeft - cardWidth) - OVERSCAN);
    const end = Math.min(pedals.length, firstAtOrAfter(viewport.scrollLeft + (viewport.clientWidth || 800)) + OVERSCAN);
    setRange((current) => current.start === start && current.end === end ? current : { start, end });

    if (!navigationInitializedRef.current || !layout.sections.length || !onCategoryChange) return;
    let activeId: string;
    const navigation = navigationPositionRef.current;
    if (navigation && Math.abs(viewport.scrollLeft - navigation.left) < 1) {
      // Near the end, several short sections can share the same clamped scroll position.
      // Keep the explicitly requested folder selected until the user scrolls away.
      activeId = navigation.id;
    } else {
      navigationPositionRef.current = null;
      const atEnd = viewport.scrollWidth > viewport.clientWidth
        && viewport.scrollLeft >= viewport.scrollWidth - viewport.clientWidth - 1;
      const leadingPosition = viewport.scrollLeft + Math.min(cardWidth / 2, viewport.clientWidth / 10);
      activeId = atEnd
        ? layout.sections[layout.sections.length - 1].id
        : [...layout.sections].reverse().find((section) => section.left <= leadingPosition)?.id ?? layout.sections[0].id;
    }
    if (reportedCategoryRef.current !== activeId) {
      reportedCategoryRef.current = activeId;
      onCategoryChange(activeId);
    }
  }, [cardWidth, fitHeight, layout, onCategoryChange, pedals.length]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    let requestedId: string | undefined;
    if (!navigationInitializedRef.current) {
      navigationInitializedRef.current = true;
      requestedId = initialCategoryRef.current;
    } else if (lastNavigationRequestRef.current !== categoryNavigation?.request) {
      lastNavigationRequestRef.current = categoryNavigation?.request;
      requestedId = categoryNavigation?.id;
    }
    const section = layout.sections.find((candidate) => candidate.id === requestedId);
    if (section) {
      viewport.scrollLeft = Math.min(section.left, Math.max(0, layout.width - viewport.clientWidth));
      navigationPositionRef.current = { id: section.id, left: viewport.scrollLeft, sectionLeft: section.left, layoutWidth: layout.width, viewportWidth: viewport.clientWidth };
    }
    measure();
  }, [categoryNavigation, layout, measure]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    measure();
    const schedule = () => {
      if (frameRef.current !== null) return;
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = null;
        measure();
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    observer?.observe(viewport);
    viewport.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      observer?.disconnect();
      viewport.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [measure]);

  // Footswitch navigation can select an item that has not been mounted yet.
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const index = pedals.findIndex((pedal) => pedal.id === selectedPedalId);
    if (!viewport || index < 0) return;
    const left = layout.offsets[index];
    const right = left + cardWidth;
    if (left < viewport.scrollLeft) viewport.scrollLeft = left;
    else if (right > viewport.scrollLeft + viewport.clientWidth) {
      viewport.scrollLeft = Math.max(0, right - viewport.clientWidth);
    }
    measure();
  }, [selectedPedalId, pedals, layout, cardWidth, measure]);

  const indices = useMemo(() => {
    const visible = new Set<number>();
    for (let index = range.start; index < Math.min(range.end, pedals.length); index += 1) visible.add(index);
    // The source owns pointer capture: retain it even if the viewport scrolls.
    for (const id of [draggedPedalId, selectedPedalId]) {
      const index = pedals.findIndex((pedal) => pedal.id === id);
      if (index >= 0) visible.add(index);
    }
    return [...visible].sort((a, b) => a - b);
  }, [range, pedals, draggedPedalId, selectedPedalId]);
  const visiblePedals = useMemo(() => indices.map((index) => pedals[index]), [indices, pedals]);
  useEffect(() => {
    // Preload only the mounted window and overscan. Promises are shared by slug.
    for (const pedal of visiblePedals) void preloadVirtualPedalArtwork(pedal);
  }, [visiblePedals]);

  return (
    <SwipeScrollViewport
      direction="horizontal"
      nativeTouchScroll={nativeTouchScroll}
      viewportRef={viewportRef}
      className="pedal-library-scroll-viewport h-full min-w-0"
      style={grouped ? { border: 0, borderRadius: 0, padding: 0, maskImage: 'none' } : undefined}
    >
      <div
        data-windowed-pedal-library="true"
        className="relative h-full"
        style={{ width: layout.width, minHeight: cardHeight + verticalInset * 2 }}
      >
        {layout.sections.map((section, index) => (
          <div
            key={section.id}
            data-pedal-library-category={section.id}
            aria-label={section.label}
            className="pointer-events-none absolute"
            style={{ left: section.left, width: section.width, height: cardHeight, [align === 'top' ? 'top' : 'bottom']: verticalInset }}
          >
            {index > 0 ? (
              <div
                data-pedal-library-category-divider={section.id}
                aria-hidden="true"
                className="absolute inset-y-0"
                style={{ left: -CATEGORY_GAP / 2, borderLeft: '1px dashed #F15025' }}
              />
            ) : null}
            {section.count === 0 ? (
              <div className="flex h-full items-center justify-center px-4 text-center text-base text-white/55">
                All {section.label.toLowerCase()} pedals are already in this loop.
              </div>
            ) : null}
          </div>
        ))}
        {indices.map((index) => (
          <div
            key={pedals[index].id}
            className="absolute"
            style={{ left: layout.offsets[index], width: cardWidth, height: cardHeight, [align === 'top' ? 'top' : 'bottom']: verticalInset }}
          >
            <div style={{ width: CARD_WIDTH, height: CARD_HEIGHT, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
              {renderPedal(pedals[index], index)}
            </div>
          </div>
        ))}
      </div>
    </SwipeScrollViewport>
  );
});
