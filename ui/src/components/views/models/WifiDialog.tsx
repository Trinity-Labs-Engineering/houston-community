import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

import { deviceService } from './HomeDeviceControls';
import { NavbarDropdown } from './NavbarDropdown';
import './WifiDialog.css';

export function WifiDialog({ onClose, onKeyboardOpenChange }: { onClose: () => void; onKeyboardOpenChange: (open: boolean) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const sendViewport = useCallback(() => {
    frame.current?.contentWindow?.postMessage({
      type: 'houston-wifi-viewport',
      height: window.innerHeight,
    }, deviceService);
  }, []);

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== deviceService || event.source !== frame.current?.contentWindow) return;
      switch (event.data?.type) {
        case 'houston-wifi-viewport-request':
          sendViewport();
          break;
        case 'houston-wifi-keyboard-height': {
          const height = event.data.height;
          if (Number.isFinite(height)) {
            setKeyboardHeight(Math.max(0, Math.min(height, window.innerHeight)));
            onKeyboardOpenChange(height > 0);
          }
          break;
        }
        case 'houston-wifi-close':
          onClose();
          break;
      }
    };
    window.addEventListener('message', receive);
    window.addEventListener('resize', sendViewport);
    return () => {
      onKeyboardOpenChange(false);
      window.removeEventListener('message', receive);
      window.removeEventListener('resize', sendViewport);
    };
  }, [onClose, onKeyboardOpenChange, sendViewport]);

  return (
    <NavbarDropdown id="houston-wifi-dialog" title="Wi-Fi" className="houston-wifi-dialog" onClose={onClose}>
      <iframe ref={frame} title="Wi-Fi" src={deviceService + '/?device=wifi&layout=dropdown'}
        data-keyboard-open={keyboardHeight > 0} onLoad={sendViewport} className="houston-wifi-frame"
        style={{ '--wifi-keyboard-height': `${keyboardHeight}px` } as CSSProperties} />
    </NavbarDropdown>
  );
}
