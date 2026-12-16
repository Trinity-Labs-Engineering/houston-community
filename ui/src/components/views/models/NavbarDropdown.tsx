import * as Dialog from '@radix-ui/react-dialog';
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import './NavbarDropdown.css';

export function NavbarDropdown({ id, title, className, onClose, children }: {
  id: string;
  title: string;
  className: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [navbarBottom, setNavbarBottom] = useState(0);

  useLayoutEffect(() => {
    trigger.current = document.querySelector(`[aria-controls="${id}"]`);
    const navbar = trigger.current?.closest('header');
    if (!navbar) return;
    const measure = () => setNavbarBottom(Math.ceil(navbar.getBoundingClientRect().bottom));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(navbar);
    if (navbar.parentElement) observer.observe(navbar.parentElement);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [id]);

  return (
    <Dialog.Root open modal={false}>
      <Dialog.Portal>
        <div className="navbar-dropdown-backdrop" aria-hidden="true" onClick={onClose} />
        <Dialog.Content id={id} className={`navbar-dropdown ${className}`} aria-describedby={undefined}
          ref={panel} style={{ '--dropdown-navbar-bottom': `${navbarBottom}px` } as CSSProperties}
          onOpenAutoFocus={event => {
            event.preventDefault();
            panel.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            if (document.activeElement === document.body) trigger.current?.focus({ preventScroll: true });
          }}
          onInteractOutside={event => {
            event.preventDefault();
            const target = event.target;
            if (event.detail.originalEvent.type === 'pointerdown' && target instanceof Element
              && target.closest('header') === trigger.current?.closest('header')
              && !trigger.current?.contains(target)) onClose();
          }}
          onEscapeKeyDown={onClose}>
          <Dialog.Title className="sr-only">{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
