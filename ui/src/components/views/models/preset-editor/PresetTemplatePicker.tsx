import { ArrowLeft, Cpu, GitBranch, Repeat } from 'lucide-react';
import { FLAME_THEME_COLOR, VIRTUAL_LOOP_COLORS } from '../../../../lib/themeColorChoices';

export type PresetTemplateId = 'stereo' | 'mono' | 'parallel' | 'backing' | 'virtual-only' | 'ampsim-only' | 'looper';

const PRESET_TEMPLATES = [
  {
    id: 'parallel' as const,
    title: 'Full',
    description: 'Complete control of your rig',
    icon: GitBranch,
  },
  {
    id: 'virtual-only' as const,
    title: 'Bank',
    description: 'One rig, multiple snapshots',
    icon: Cpu,
  },
  {
    id: 'looper' as const,
    title: 'Looper',
    description: 'Stereo looping, ready to play',
    icon: Repeat,
  },
];

function SignalChainDiagram({ template }: { template: 'parallel' | 'mono' | 'virtual-only' | 'looper' }) {
  if (template === 'looper') {
    return (
      <svg viewBox="0 0 280 112" role="img" aria-label="Input 1 to Bus A, VL-1 post, output left. Input 2 to Bus B, VL-2 post, output right." className="h-full w-full">
        {([{ y: 30, input: 'IN 1', bus: 'BUS A', loop: 1, output: 'OUT L' },
          { y: 82, input: 'IN 2', bus: 'BUS B', loop: 2, output: 'OUT R' }] as const).map(({ y, input, bus, loop, output }) => (
          <g key={bus}>
            <path d={`M42 ${y}H238`} stroke={FLAME_THEME_COLOR} strokeWidth="3" />
            <rect x="4" y={y - 16} width="42" height="32" rx="7" fill="#FFF7F3" />
            <rect x="64" y={y - 16} width="58" height="32" rx="7" fill="#2A0B06" stroke="#FFF7F3" strokeWidth="2" />
            <rect x="140" y={y - 20} width="62" height="40" rx="7" fill={VIRTUAL_LOOP_COLORS[loop]} />
            <rect x="220" y={y - 16} width="56" height="32" rx="7" fill="#FFF7F3" />
            <g fontSize="10" fontWeight="900" textAnchor="middle">
              <text x="25" y={y + 4} fill="#2A0B06">{input}</text>
              <text x="93" y={y + 4} fill="#FFF7F3">{bus}</text>
              <text x="171" y={y - 2} fill="#2A0B06">VL-{loop}</text>
              <text x="171" y={y + 11} fill="#2A0B06" fontSize="8">POST</text>
              <text x="248" y={y + 4} fill="#2A0B06">{output}</text>
            </g>
          </g>
        ))}
      </svg>
    );
  }
  if (template === 'mono') {
    return (
      <svg viewBox="0 0 280 112" role="img" aria-label="Simple series signal chain" className="h-full w-full">
        <g stroke={FLAME_THEME_COLOR} strokeWidth="3" strokeLinecap="round">
          <path d="M48 56H69M125 56H143M195 56H222" />
        </g>
        <g fill="#FFF7F3">
          <rect x="8" y="39" width="40" height="34" rx="7" />
          <rect x="69" y="31" width="56" height="50" rx="8" />
          <rect x="143" y="31" width="52" height="50" rx="8" />
          <rect x="222" y="39" width="50" height="34" rx="7" />
        </g>
        <g fill="#2A0B06" fontSize="11" fontWeight="900" textAnchor="middle">
          <text x="28" y="60">IN</text>
          <text x="97" y="60">PEDAL</text>
          <text x="169" y="60">AMP</text>
          <text x="247" y="60">OUT</text>
        </g>
      </svg>
    );
  }

  if (template === 'parallel') {
    return (
      <svg viewBox="0 0 280 112" role="img" aria-label="Full parallel and virtual signal chain" className="h-full w-full">
        <g fill="none" stroke={FLAME_THEME_COLOR} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M44 56H60L77 29H88M60 56L77 83H88M142 29H153L166 56M142 83H153L166 56H176M244 56H270" />
        </g>
        <g fill="none" stroke="#FFF7F3" strokeWidth="3">
          <rect x="88" y="13" width="54" height="32" rx="7" />
          <rect x="88" y="67" width="54" height="32" rx="7" />
        </g>
        <g fill="#FFF7F3">
          <rect x="6" y="39" width="38" height="34" rx="7" />
          <rect x="176" y="36" width="68" height="40" rx="8" />
        </g>
        <g fill={FLAME_THEME_COLOR}>
          <circle cx="60" cy="56" r="4" />
          <circle cx="166" cy="56" r="4" />
        </g>
        <g fontSize="10" fontWeight="900" textAnchor="middle">
          <text x="25" y="60" fill="#2A0B06">IN</text>
          <text x="115" y="33" fill="#FFF7F3">PATH A</text>
          <text x="115" y="87" fill="#FFF7F3">PATH B</text>
          <text x="210" y="60" fill="#2A0B06">VIRTUAL</text>
          <text x="266" y="48" fill="#FFF7F3">OUT</text>
        </g>
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 280 112" role="img" aria-label="Virtual effects and amp signal chain" className="h-full w-full">
      <rect x="49" y="13" width="182" height="86" rx="13" fill="none" stroke="#FFF7F3" strokeWidth="2" strokeDasharray="6 5" />
      <text x="140" y="29" fill="#FFF7F3" fontSize="9" fontWeight="900" textAnchor="middle">VIRTUAL RIG</text>
      <g stroke={FLAME_THEME_COLOR} strokeWidth="3" strokeLinecap="round">
        <path d="M38 62H64M112 62H116M164 62H168M216 62H242" />
      </g>
      <g fill="#FFF7F3">
        <rect x="6" y="45" width="32" height="34" rx="7" />
        <rect x="64" y="41" width="48" height="42" rx="8" />
        <rect x="116" y="41" width="48" height="42" rx="8" />
        <rect x="168" y="41" width="48" height="42" rx="8" />
        <rect x="242" y="45" width="32" height="34" rx="7" />
      </g>
      <g fill="#2A0B06" fontSize="10" fontWeight="900" textAnchor="middle">
        <text x="22" y="66">IN</text>
        <text x="88" y="66">FX</text>
        <text x="140" y="66">AMP</text>
        <text x="192" y="66">CAB</text>
        <text x="258" y="66">OUT</text>
      </g>
    </svg>
  );
}

export function PresetTemplatePicker({
  ready,
  status,
  onSelect,
  onBack,
}: {
  ready: boolean;
  status: string;
  onSelect: (template: PresetTemplateId) => void;
  onBack: () => void;
}) {
  return (
    <div
      className="absolute inset-0 z-[80] overflow-hidden"
      style={{
        background: 'var(--app-surface)',
        color: 'var(--app-text-primary)',
      }}
      data-preset-template-picker="true"
    >
      <section className="mx-auto flex h-full w-full max-w-[94rem] flex-col px-6 py-5 lg:px-8 lg:py-6">
        <header className="relative flex min-h-[4.5rem] shrink-0 items-center justify-center text-center">
          <button
            type="button"
            data-page-back onClick={onBack}
            className="absolute left-0 flex h-14 w-14 items-center justify-center rounded-[1.15rem] border border-white/10 bg-black/40 transition-all hover:-translate-x-0.5 hover:border-white/20 hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-[#F15025]"
            style={{
              color: FLAME_THEME_COLOR,
            }}
            aria-label="Back without creating a preset"
            title="Back"
          >
            <ArrowLeft className="h-7 w-7" />
          </button>

          <div>
            <h2 className="text-[2.35rem] font-bold leading-none tracking-tight text-white">
              Choose a Starting Template
            </h2>
          </div>
        </header>

        <div className="mx-auto grid w-full max-w-7xl min-h-0 flex-1 grid-cols-3 items-center gap-5 py-4 lg:gap-6">
          {PRESET_TEMPLATES.map((template) => {
            const Icon = template.icon;
            return (
              <button
                key={template.id}
                type="button"
                data-template-card={template.id}
                disabled={!ready}
                onClick={() => onSelect(template.id)}
                className="group relative flex h-full max-h-[20.5rem] min-h-0 min-w-0 flex-col overflow-hidden rounded-[2rem] border border-white/10 p-5 text-left shadow-[0_18px_38px_rgba(0,0,0,0.34)] backdrop-blur-xl transition-all hover:-translate-y-1 hover:border-[#F15025]/55 hover:bg-white/[0.035] hover:shadow-[0_24px_48px_rgba(0,0,0,0.46)] focus:outline-none focus:ring-2 focus:ring-[#F15025] disabled:cursor-not-allowed disabled:opacity-45 lg:p-6"
                style={{
                  backgroundColor: 'rgba(0, 0, 0, 0.4)',
                  ...(template.id === 'virtual-only' ? { border: `2px solid ${FLAME_THEME_COLOR}` } : {}),
                }}
              >
                <span className="flex items-center gap-3">
                  <span
                    data-template-card-icon="true"
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[1rem] border border-white/15 bg-white/5 transition-transform group-hover:scale-105"
                    style={{ color: FLAME_THEME_COLOR }}
                  >
                    <Icon className="h-7 w-7" strokeWidth={2.2} />
                  </span>
                  <span className="whitespace-nowrap text-[clamp(1.1rem,2.4vw,1.65rem)] font-bold leading-none text-white">{template.title}</span>
                </span>
                <span className="mt-4 min-h-[2.8rem] text-[1.08rem] font-semibold leading-snug text-white/60">
                  {template.description}
                </span>

                <span
                  data-template-diagram-panel="true"
                  className="mt-auto h-[9rem] min-h-0 w-full rounded-[1.15rem] border border-white/10 px-2 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
                  style={{ backgroundColor: 'var(--app-surface-inset)' }}
                >
                  <SignalChainDiagram template={template.id} />
                </span>
              </button>
            );
          })}
        </div>

        <div className="min-h-6 shrink-0 text-center text-sm font-semibold text-white/40">
          {!ready ? `Preparing editor · ${status}` : 'While the looper is open or playing, you can only switch to other looper presets. Other presets are greyed out. The invert menu still works.'}
        </div>
      </section>
    </div>
  );
}
