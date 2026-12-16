import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Sun } from 'lucide-react';
import { connectHoustonApi } from '../../../lib/houstonApi';

const clampBrightness = (value: number) => Math.max(10, Math.min(100, Math.round(value)));

export function HomeBrightnessControl() {
  const [value, setValue] = useState<number | null>(null);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const pending = useRef<number | null>(null);
  const writing = useRef(false);

  const load = async () => {
    setError('');
    setValue(null);
    try {
      const api = await connectHoustonApi();
      const response = await api?.getBrightness();
      if (!response?.ok || typeof response.brightness !== 'number' || !Number.isFinite(response.brightness)) {
        throw new Error('Screen brightness is unavailable. Try again.');
      }
      if (mounted.current) setValue(clampBrightness(response.brightness));
    } catch {
      if (mounted.current) setError('Screen brightness is unavailable. Try again.');
    }
  };

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; };
  }, []);

  const apply = async () => {
    if (writing.current) return;
    writing.current = true;
    try {
      const api = await connectHoustonApi();
      if (!api) throw new Error('Disconnected');
      // Serialize writes and keep the latest drag value. Finish an accepted
      // adjustment even if Home closes before the device responds.
      while (pending.current !== null) {
        const next = pending.current;
        pending.current = null;
        const response = await api.setBrightness(next);
        if (!response.ok) throw new Error('Brightness update failed');
        if (mounted.current && pending.current === null) {
          setValue(typeof response.brightness === 'number' && Number.isFinite(response.brightness)
            ? clampBrightness(response.brightness) : next);
        }
      }
    } catch {
      pending.current = null;
      if (mounted.current) setError('Unable to change screen brightness. Try again.');
    } finally {
      writing.current = false;
    }
  };

  return <div className="home-brightness" title="Screen Brightness" data-no-swipe="true">
    <Sun aria-hidden="true" />
    {error ? <button type="button" className="home-brightness-retry" onClick={() => void load()}>
      <span role="alert" className="home-visually-hidden">{error}</span>Retry Brightness
    </button> : <>
      <input type="range" aria-label="Screen Brightness" aria-valuetext={value === null ? 'Loading' : `${value}%`}
        min={10} max={100} step={1} value={value ?? 10} disabled={value === null}
        style={{ '--brightness-fill': `${((value ?? 10) - 10) / 90 * 100}%` } as CSSProperties}
        onChange={event => {
          const next = clampBrightness(Number(event.target.value));
          setValue(next);
          pending.current = next;
          void apply();
        }} />
      <span className="home-brightness-value" aria-hidden="true">{value === null ? '—' : `${value}%`}</span>
    </>}
  </div>;
}
