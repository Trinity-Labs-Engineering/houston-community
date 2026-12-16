import { useEffect, useState, type ReactNode } from 'react';

/** Keep the editor's shared controls reachable on the hardware's smaller display. */
export function PresetNavigationFrame({ children }: { children: ReactNode }) {
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const resize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const width = Math.max(1280, viewportWidth);
  const scale = viewportWidth / width;
  return <div className="prototype-navigation-shell" style={{ height: `calc((5rem + 1px) * ${scale})` }}>
    <div className="prototype-navigation-bar" style={{ width, height: 'calc(5rem + 1px)', transform: `scale(${scale})` }}>
      {children}
    </div>
  </div>;
}
