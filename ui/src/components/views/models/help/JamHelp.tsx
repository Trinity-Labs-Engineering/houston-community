import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, ArrowRight, Bug, CircleHelp, Lightbulb, X } from 'lucide-react';
import { DEFAULT_INVERT_ASSIGNMENTS, footswitchAssignmentPaletteIndex, type FootswitchConfig } from '../../../../lib/footswitchConfig';
import { FLAME_THEME_COLOR } from '../../../../lib/themeColorChoices';
import { paletteColor, useColorPaletteConfig } from '../../../../lib/colorPalettes';
import { PresetSlotBoard } from '../presets/PresetSlotBoard';
import { jamShiftPresentation } from '../presets/jamShiftPresentation';
import { QRCodeSVG } from 'qrcode.react';
import { JamHelpDiagram } from './JamHelpDiagram';
import './jamHelp.css';

interface JamHelpProps {
  config: FootswitchConfig;
  activeSlotId: number | null;
  onClose: () => void;
  onSupport: () => void;
  onLedSlotsChange: (slots: number[]) => void;
}

type Bounds = { left: number; top: number; width: number; height: number };
const choices = [
  { mode: 'bug', title: 'Submit Bug Report', Icon: Bug },
  { mode: 'cards', title: 'Help', Icon: CircleHelp },
  { mode: 'feature', title: 'Submit Feature Request', Icon: Lightbulb },
] as const;

function objectText(text: string) {
  return text.split(/(\b(?:Presets?|Songs?|Setlists?)\b)/).map((word, index) =>
    index % 2 ? <strong key={index} className="jam-object-name">{word}</strong> : word);
}

type HelpMode = 'selector' | 'bug' | 'feature' | 'cards' | 'explore' | 'setup' | 'practice';
const topics = [
  { title: 'Build a Song', text: 'A Preset stores a sound. A Song gives you five slots for Presets or utilities. A Setlist puts your Songs in playing order.' },
  { title: 'Discover Invert', text: 'Tap the active Preset again to open the Invert Menu. Each tile shows the action assigned to that footswitch.' },
  { title: 'Keep Tools Close', text: 'Tap Looper, Tuner or Mixer at the top right of Jam for quick controls. You can also assign utilities to slots in a Song.' },
];
const details: Record<string, { title: string; text: string }> = {
  slots: { title: 'Five Slots, Two Layers', text: 'Tap a sound to select it. Tap it again for the invert menu. Use + to add a Preset or utility.' },
  song: { title: 'Your Song and Sound', text: 'Edit your current Preset or save the Song layout here. Setlists keep your Songs in playing order.' },
  looper: { title: 'Looper Quick Controls', text: 'Open recording and playback controls here. The slot labels show the current footswitch actions.' },
  mixer: { title: 'Balance Your Sound', text: 'Adjust levels for the current sound. Close the mixer to return to Jam.' },
  tuner: { title: 'Tune from Jam', text: 'Tap for quick controls. Double-tap to open the tuner. An invert action can open it too.' },
};
const EXAMPLE_PRESETS = [
  { name: 'Clean', tag: 'Verse' },
  { name: 'Crunch', tag: 'Chorus' },
  { name: 'Lead', tag: 'Solo' },
  { name: 'Echo', tag: 'Bridge' },
  { name: 'Pad', tag: 'Outro' },
];

export function JamHelp({ config, activeSlotId, onClose, onSupport, onLedSlotsChange }: JamHelpProps) {
  const palettes = useColorPaletteConfig();
  const [mode, setMode] = useState<HelpMode>('selector');
  const [card, setCard] = useState(0);
  const [detail, setDetail] = useState('slots');
  const [menuOpen, setMenuOpen] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [bounds, setBounds] = useState<Record<string, Bounds>>({});
  const [practiceSlot, setPracticeSlot] = useState(activeSlotId ?? 1);
  const [exampleEmptySlots, setExampleEmptySlots] = useState(new Set([3, 4, 5]));
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const isExample = mode === 'setup' || mode === 'practice';
  const assignments = Array.from({ length: 5 }, (_, i) => config.switches[i]?.invertAssignment ?? DEFAULT_INVERT_ASSIGNMENTS[i]);
  const cueSlots = mode !== 'practice' ? [] : menuOpen
    ? assignments.flatMap((assignment, i) => assignment === 'No Action' ? [] : [i + 1])
    : [practiceSlot];
  const cueKey = cueSlots.join(' ');

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => { previous?.focus(); };
  }, []);

  useEffect(() => {
    const measure = () => {
      const selectors: Record<string, string> = {
        song: '[data-jam-help="page"] [data-preset-active-panel]',
        looper: '[data-jam-help="looper"]', mixer: '[data-jam-help="mixer"]', tuner: '[data-jam-help="tuner"]',
      };
      for (let i = 1; i <= 5; i++) selectors[`slot${i}`] = `[data-jam-help="page"] [data-preset-slot-id="${i}"]`;
      const next: Record<string, Bounds> = {};
      Object.entries(selectors).forEach(([key, selector]) => {
        const rect = document.querySelector(selector)?.getBoundingClientRect();
        if (rect && rect.width && rect.height) next[key] = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
      });
      setBounds(next);
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    const page = document.querySelector('[data-jam-help="page"]');
    if (page) observer?.observe(page);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true); };
  }, []);

  useEffect(() => {
    onLedSlotsChange(cueKey ? cueKey.split(' ').map(Number) : []);
    return () => onLedSlotsChange([]);
  }, [cueKey, onLedSlotsChange]);

  const pressSwitch = useCallback((slot: number) => {
    if (mode !== 'practice' && mode !== 'setup') return;
    if (mode === 'setup') {
      if (!exampleEmptySlots.has(slot)) {
        setPracticeSlot(slot);
        setFeedback(`${EXAMPLE_PRESETS[slot - 1].name} selected. Its filled tile marks the active sound.`);
      }
      return;
    }
    if (!menuOpen) {
      if (slot === practiceSlot) {
        setMenuOpen(true);
        setFeedback('Choose a menu action. White LEDs show which switches you can try.');
      } else {
        setPracticeSlot(slot);
        setFeedback(`${EXAMPLE_PRESETS[slot - 1].name} selected. Tap switch ${slot} again to open the menu.`);
      }
      return;
    }
    const assignment = config.switches[slot - 1]?.invertAssignment ?? DEFAULT_INVERT_ASSIGNMENTS[slot - 1];
    if (assignment === 'Exit') {
      setMenuOpen(false);
      setFeedback('Back to your sounds. Tap the active Preset again to reopen the menu.');
    } else if (assignment === 'No Action') {
      setFeedback(`Switch ${slot} has no invert action assigned.`);
    } else {
      setFeedback(`${assignment} — preview only. Your sound stays unchanged.`);
    }
  }, [mode, menuOpen, practiceSlot, config, exampleEmptySlots]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (/^[1-5qwertasdfgzxcvb]$/i.test(event.key)) {
        event.preventDefault(); event.stopImmediatePropagation();
        if (event.type === 'keydown' && !event.repeat && /^[1-5]$/.test(event.key)) pressSwitch(Number(event.key));
      }
      if (event.type !== 'keydown') return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); onClose(); }
      if (event.key === 'Tab') {
        const buttons = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
        const toggle = document.querySelector<HTMLButtonElement>('[data-jam-help-toggle]');
        if (toggle) buttons.push(toggle);
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        event.preventDefault();
        buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onKey, true); };
  }, [onClose, pressSwitch]);

  const startPractice = () => { setMode('practice'); setMenuOpen(false); setFeedback(''); };
  const startSetup = () => {
    setMode('setup'); setMenuOpen(false); setPracticeSlot(1);
    setExampleEmptySlots(new Set([3, 4, 5])); setFeedback('');
  };
  const invertActions = assignments.map((assignment) => {
    const action = jamShiftPresentation(assignment);
    return { ...action, color: action.accentColor ?? paletteColor('footswitch', footswitchAssignmentPaletteIndex(assignment), palettes) };
  });
  const exampleSlots = EXAMPLE_PRESETS.map((preset, index) => {
    const presentation = invertActions[index];
    return {
      ...preset,
      id: index + 1,
      description: 'Help example only',
      color: menuOpen
        ? presentation.color
        : paletteColor('preset', index, palettes),
      displayName: menuOpen ? presentation.label : undefined,
      displayIcon: menuOpen ? presentation.icon : undefined,
      displayTag: menuOpen ? '' : undefined,
    };
  });
  const isFullSize = !isExample && mode !== 'explore';
  const isIssue = mode === 'bug' || mode === 'feature';
  const issueTitle = mode === 'bug' ? 'Submit Bug Report' : 'Submit Feature Request';
  const backToSelector = () => { setCard(0); setMode('selector'); };

  const panel = (
    <section className={`jam-help-card ${isFullSize ? 'jam-help-concept-card' : 'jam-help-compact'}`}>
      <div className="jam-help-heading">
        <span className="jam-help-kicker">{mode === 'selector' ? 'Jam Help & Feedback' : isIssue ? issueTitle : mode === 'cards' ? `Jam Essentials · ${card + 1} / ${topics.length}` : isExample ? 'Example Song · No Sound Changes' : 'Explore Your Jam Page'}</span>
        <button ref={closeRef} type="button" aria-label="Close Jam help" onClick={onClose} className="jam-help-close"><X size={40} strokeWidth={3} /></button>
      </div>
      {mode === 'selector' ? <div className="jam-help-choices">
        {choices.map(({ mode: destination, title, Icon }) => <button key={destination} type="button" onClick={() => setMode(destination)}>
          <Icon aria-hidden="true" /><span>{title}</span>
        </button>)}
      </div> : isIssue ? <div className="jam-issue-page">
        <QRCodeSVG size={288} marginSize={4} title={issueTitle} value={`https://github.com/Trinity-Labs-Engineering/artemis-os-community/issues/new?template=${mode === 'bug' ? 'bug_report.yml' : 'feature_request.yml'}`} />
        <div><h2>Scan With Your Phone</h2><p>{mode === 'bug' ? 'Describe what happened and what you expected.' : 'Describe what you’d like Artemis to do and how you’d use it.'} Sign in to GitHub on your phone to submit the form.</p>
          {mode === 'bug' && <div className="jam-help-actions">
            <button type="button" className="jam-help-primary" onClick={onSupport}>Save Support File</button>
          </div>}
        </div>
      </div> : mode === 'cards' ? <div key={card} className="jam-help-enter jam-help-content">
        <h2>{objectText(topics[card].title)}</h2><JamHelpDiagram card={card} actions={invertActions} /><p>{objectText(topics[card].text)}</p>
        <div className="jam-help-actions">
          {card === 0 && <button type="button" className="jam-help-primary" onClick={startSetup}>Example Setup</button>}
          {card === 1 && <button type="button" className="jam-help-primary" onClick={startPractice}>Try the Invert Menu</button>}
          {card === 2 && <button type="button" className="jam-help-primary" onClick={() => setMode('explore')}>Explore the Page</button>}
        </div>
      </div> : mode === 'setup' ? <div className="jam-help-content jam-help-enter">
        <h2>{objectText('Build an Example Song')}</h2>
        <p aria-live="polite">{objectText(feedback || 'Clean for the verse. Crunch for the chorus. Tap + to add another example sound.')}</p>
        <div className="jam-help-actions">
          <button type="button" onClick={() => { setMode('cards'); setCard(0); }}>Concepts</button>
          <button type="button" className="jam-help-primary" onClick={startPractice}>Try Invert</button>
          <button type="button" onClick={() => setMode('explore')}>Your Page</button>
        </div>
      </div> : mode === 'practice' ? <div className="jam-help-content jam-help-enter">
        <h2>{menuOpen ? 'Same Switches. More Options.' : `Tap Active Switch ${practiceSlot} Again`}</h2>
        <p aria-live="polite">{objectText(feedback || 'Press the white-lit footswitch or tap the active Preset to reveal its menu.')}</p>
        <div className="jam-help-actions">
          <button type="button" onClick={() => { setMode('cards'); setCard(1); }}>Concepts</button>
          {menuOpen && <button type="button" onClick={() => { setMenuOpen(false); setFeedback('Tap the active Preset again to reopen the menu.'); }}>Back to Sounds</button>}
          <button type="button" onClick={() => setMode('explore')}>Explore</button>
        </div>
      </div> : <div key={detail} className="jam-help-content jam-help-enter">
        <h2>{objectText(details[detail].title)}</h2><p>{objectText(details[detail].text)}</p>
        <div className="jam-help-actions">
          <button type="button" onClick={() => setMode('cards')}>Concepts</button>
          <button type="button" onClick={() => setDetail(detail === 'song' ? 'slots' : 'song')}>{detail === 'song' ? 'Slots' : 'Song Panel'}</button>
          <button type="button" className="jam-help-primary" onClick={startPractice}>Try Invert</button>
        </div>
      </div>}
    </section>
  );

  return (
    <div ref={rootRef} id="jam-help" role="region" aria-label="Jam Help" className="jam-help fixed inset-x-0 bottom-0 top-20 z-[400]"
      style={{ '--jam-help-accent': FLAME_THEME_COLOR } as CSSProperties}>
      {isExample ? (
        <div className="jam-help-demo h-full flex flex-col gap-2.5 overflow-hidden p-3" data-help-cues={cueKey} data-help-example="true" data-help-invert={menuOpen}>
          <PresetSlotBoard
            slots={exampleSlots}
            deletedSlots={mode === 'setup' ? exampleEmptySlots : new Set()}
            activeSlotId={practiceSlot}
            inactiveSlotAppearance={menuOpen ? 'filled' : 'outline'}
            renderDeletedSlotsAsFilled={menuOpen}
            onSelectSlot={pressSwitch}
            onAddSlot={mode === 'setup' ? (slot) => {
              setExampleEmptySlots(current => { const next = new Set(current); next.delete(slot); return next; });
              setPracticeSlot(slot);
              setFeedback(`${EXAMPLE_PRESETS[slot - 1].name} added. Tap any Preset to select its sound.`);
            } : undefined}
            renderActivePanel={() => panel}
          />
        </div>
      ) : <>
        {isFullSize && <div className="jam-help-backdrop absolute inset-0" />}
        {mode === 'explore' && <>
          {Array.from({ length: 5 }, (_, index) => bounds[`slot${index + 1}`] && <button
            key={index} type="button" style={bounds[`slot${index + 1}`]}
            className={`jam-help-hotspot ${detail === 'slots' ? 'jam-help-pulse' : ''}`}
            aria-label={`Learn about slot ${index + 1}`} onClick={() => setDetail('slots')}
          />)}
          {['looper', 'mixer', 'tuner'].map(key => bounds[key] && <button type="button" key={key} style={bounds[key]}
            className={`jam-help-hotspot ${detail === key ? 'jam-help-pulse' : ''}`}
            aria-label={`Learn about ${key}`} onClick={() => setDetail(key)} />)}
        </>}
        <div className={isFullSize || !bounds.song ? 'jam-help-presentation' : 'jam-help-positioned'}
          style={mode === 'explore' && bounds.song ? bounds.song : undefined}>
          {(mode === 'cards' || isIssue) && <button type="button" className="jam-help-concept-nav" onClick={isIssue || card === 0 ? backToSelector : () => setCard(card - 1)} aria-label={isIssue || card === 0 ? 'Back to Help and Feedback' : 'Previous concept'}>
            <ArrowLeft size={64} strokeWidth={2.5} /><span>Back</span>
          </button>}
          {panel}
          {mode === 'cards' && <button type="button" className="jam-help-concept-nav" onClick={() => setCard(value => Math.min(topics.length - 1, value + 1))} disabled={card === topics.length - 1} aria-label="Next concept">
            <ArrowRight size={64} strokeWidth={2.5} /><span>Next</span>
          </button>}
        </div>
      </>}
    </div>
  );
}
