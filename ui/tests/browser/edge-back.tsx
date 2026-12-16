import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft } from 'lucide-react';
import { EditorNavigationBar } from '../../src/components/views/models/navigation/EditorNavigationBar';
import { useLeftEdgeBackGesture } from '../../src/lib/useLeftEdgeBackGesture';
import '../../src/index.css';

function Harness() {
  useLeftEdgeBackGesture();
  const [backCount, setBackCount] = useState(0);
  const [showBack, setShowBack] = useState(true);
  const [covered, setCovered] = useState(false);
  const [drags, setDrags] = useState(0);
  return <main style={{ height: '100vh', position: 'relative' }}>
    {showBack && <EditorNavigationBar title="Editor" leftItems={[
      { key: 'back', label: 'Back', icon: ArrowLeft, onClick: () => setBackCount(count => count + 1) },
    ]} rightItems={[]} />}
    <div style={{ paddingTop: 100 }}>
      <output data-testid="backs">{backCount}</output>
      <output data-testid="drags">{drags}</output>
      <button onClick={() => setShowBack(false)}>Hide back</button>
      <button onClick={() => setCovered(true)}>Open overlay</button>
    </div>
    <div data-testid="surface" style={{ height: 300, overflowX: 'auto', touchAction: 'pan-x' }} onPointerDown={() => setDrags(count => count + 1)}>
      <div style={{ width: 3000, height: 300 }} />
    </div>
    {covered && <div role="dialog" aria-label="Overlay" style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'black' }} />}
  </main>;
}

createRoot(document.getElementById('root')!).render(<Harness />);
