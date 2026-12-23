import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { CircleX, Power, RotateCcw } from 'lucide-react';
import {
  connectHoustonApi,
  type HoustonApi,
} from '../../../../lib/houstonApi';
import {
  hideAppProgress,
  showAppProgress,
  updateAppProgress,
  waitForAppProgressPaint,
} from '../../../../lib/appProgress';
import { useUpdateIndicator } from '../../../../lib/deviceUpdates';
import { NavbarDropdown } from '../NavbarDropdown';
import '../PowerConfirmation.css';
import { NAVBAR_ACTION_COLORS, navbarActionStyle } from '../navigation/quickActionPresentation';

type PowerAction = 'shutdown' | 'restart' | 'close';
type ConfirmablePowerAction = Exclude<PowerAction, 'close'>;

interface SystemActionStatus {
  action: string;
  state: string;
  message: string;
  details: string[];
  isRunning: boolean;
}

const SYSTEM_ACTION_PROGRESS_LABELS: Record<PowerAction | 'rebuild', string> = {
  shutdown: 'Shut Down',
  restart: 'Restart',
  close: 'Close',
  rebuild: 'Rebuild',
};
const POWER_ACTIONS = [
  { action: 'shutdown', icon: Power, color: NAVBAR_ACTION_COLORS[0] },
  { action: 'restart', icon: RotateCcw, color: NAVBAR_ACTION_COLORS[2] },
  { action: 'close', icon: CircleX, color: NAVBAR_ACTION_COLORS[3] },
] as const;
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}


export function HomePowerControls({ navbarActionsTarget }: { navbarActionsTarget: HTMLDivElement | null }) {
  const [systemActionStatus, setSystemActionStatus] = useState<SystemActionStatus>({
    action: '',
    state: 'idle',
    message: '',
    details: [],
    isRunning: false,
  });
  const [powerOpen, setPowerOpen] = useState(false);
  const [isSystemActionBusy, setIsSystemActionBusy] = useState(false);
  const [pendingPowerAction, setPendingPowerAction] = useState<ConfirmablePowerAction | null>(null);
  const apiClientRef = useRef<HoustonApi | null>(null);
  const systemActionProgressTokenRef = useRef<number | null>(null);
  const systemActionPendingRef = useRef(false);
  const getApiClient = useCallback(async (): Promise<HoustonApi | null> => {
    if (apiClientRef.current) {
      return apiClientRef.current;
    }

    const api = await connectHoustonApi();
    apiClientRef.current = api;
    return api;
  }, []);

  const loadSystemActionStatus = useCallback(async () => {
    const api = await getApiClient();
    if (!api) {
      setSystemActionStatus({
        action: '',
        state: 'error',
        message: 'System controls unavailable (backend offline).',
        details: [],
        isRunning: false,
      });
      return;
    }

    const response = await api.getSystemActionStatus();
    if (!response.ok) {
      setSystemActionStatus({
        action: '',
        state: 'error',
        message: response.error ?? 'Unable to load system action status.',
        details: [],
        isRunning: false,
      });
      return;
    }

    setSystemActionStatus({
      action: typeof response.action === 'string' ? response.action : '',
      state: typeof response.state === 'string' ? response.state : 'idle',
      message: typeof response.message === 'string' ? response.message : '',
      details: Array.isArray(response.details)
        ? response.details.filter((line): line is string => typeof line === 'string')
        : [],
      isRunning: Boolean(response.isRunning),
    });
  }, [getApiClient]);

  useEffect(() => {
    if (!navbarActionsTarget) setPowerOpen(false);
  }, [navbarActionsTarget]);

  useEffect(() => {
    if (!navbarActionsTarget && !systemActionStatus.isRunning) return;
    void loadSystemActionStatus();
    const interval = window.setInterval(loadSystemActionStatus, 1000);
    return () => window.clearInterval(interval);
  }, [navbarActionsTarget, loadSystemActionStatus, systemActionStatus.isRunning]);

  useEffect(() => {
    const activeAction = systemActionStatus.action as keyof typeof SYSTEM_ACTION_PROGRESS_LABELS | '';
    if (!activeAction) {
      if (!systemActionStatus.isRunning && systemActionProgressTokenRef.current !== null) {
        hideAppProgress(systemActionProgressTokenRef.current);
        systemActionProgressTokenRef.current = null;
      }
      return;
    }

    if (systemActionStatus.isRunning) {
      if (systemActionProgressTokenRef.current === null) {
        systemActionProgressTokenRef.current = showAppProgress({
          label: SYSTEM_ACTION_PROGRESS_LABELS[activeAction] ?? 'Working',
          detail: systemActionStatus.message || 'Houston is working on your request.',
          mode: 'system',
          tone: 'working',
          minVisibleMs: 900,
        });
        return;
      }

      updateAppProgress(systemActionProgressTokenRef.current, {
        label: SYSTEM_ACTION_PROGRESS_LABELS[activeAction] ?? 'Working',
        detail: systemActionStatus.message || 'Houston is working on your request.',
      });
      return;
    }

    if (systemActionProgressTokenRef.current !== null) {
      updateAppProgress(systemActionProgressTokenRef.current, {
        label: SYSTEM_ACTION_PROGRESS_LABELS[activeAction] ?? 'Working',
        detail: systemActionStatus.message || 'Houston is working on your request.',
      });
      hideAppProgress(systemActionProgressTokenRef.current);
      systemActionProgressTokenRef.current = null;
    }
  }, [systemActionStatus.action, systemActionStatus.isRunning, systemActionStatus.message]);

  useEffect(() => {
    return () => {
      if (systemActionProgressTokenRef.current !== null) {
        hideAppProgress(systemActionProgressTokenRef.current);
        systemActionProgressTokenRef.current = null;
      }
    };
  }, []);

  const handleSystemAction = useCallback(async (action: PowerAction) => {
    if (systemActionPendingRef.current) {
      return;
    }
    systemActionPendingRef.current = true;
    setIsSystemActionBusy(true);
    const api = await getApiClient();
    if (!api) {
      setSystemActionStatus({
        action,
        state: 'error',
        message: 'System controls unavailable (backend offline).',
        details: [],
        isRunning: false,
      });
      systemActionPendingRef.current = false;
      setIsSystemActionBusy(false);
      return;
    }

    if (action === 'close') {
      systemActionProgressTokenRef.current = showAppProgress({
        label: SYSTEM_ACTION_PROGRESS_LABELS[action],
        detail: 'Closing Houston...',
        progress: 0,
        mode: 'system',
        tone: 'working',
        minVisibleMs: 0,
      });
      await waitForAppProgressPaint();

      if (systemActionProgressTokenRef.current !== null) {
        for (const progress of [14, 28, 44, 60, 76, 90, 100]) {
          updateAppProgress(systemActionProgressTokenRef.current, {
            label: SYSTEM_ACTION_PROGRESS_LABELS[action],
            detail: progress === 100 ? 'Closing Houston now...' : 'Closing Houston...',
            progress,
          });
          await wait(progress === 100 ? 180 : 110);
        }
      }

      const response = await api.shutdownApplication();
      if (!response.ok) {
        setSystemActionStatus({
          action,
          state: 'error',
          message: response.error ?? 'Unable to close Houston.',
          details: [],
          isRunning: false,
        });
        systemActionPendingRef.current = false;
        setIsSystemActionBusy(false);
        if (systemActionProgressTokenRef.current !== null) {
          hideAppProgress(systemActionProgressTokenRef.current);
          systemActionProgressTokenRef.current = null;
        }
        return;
      }

      setSystemActionStatus({
        action: 'close',
        state: 'running',
        message: 'Closing Houston...',
        details: ['Running kill.sh to terminate Houston...'],
        isRunning: true,
      });
      systemActionPendingRef.current = false;
      setIsSystemActionBusy(false);
      return;
    }

    systemActionProgressTokenRef.current = showAppProgress({
      label: SYSTEM_ACTION_PROGRESS_LABELS[action],
      detail: `Preparing ${SYSTEM_ACTION_PROGRESS_LABELS[action].toLowerCase()}...`,
      mode: 'system',
      tone: 'working',
      minVisibleMs: 900,
    });
    await waitForAppProgressPaint();
    const response = await api.runSystemAction(action);
    if (!response.ok) {
      setSystemActionStatus({
        action,
        state: 'error',
        message: response.error ?? 'Unable to start system action.',
        details: [],
        isRunning: false,
      });
      systemActionPendingRef.current = false;
      setIsSystemActionBusy(false);
      if (systemActionProgressTokenRef.current !== null) {
        hideAppProgress(systemActionProgressTokenRef.current);
        systemActionProgressTokenRef.current = null;
      }
      return;
    }

    const actionRunning = Boolean(response.isRunning);
    setSystemActionStatus({
      action: typeof response.action === 'string' ? response.action : action,
      state: typeof response.state === 'string' ? response.state : 'running',
      message: typeof response.message === 'string' ? response.message : '',
      details: Array.isArray(response.details)
        ? response.details.filter((line): line is string => typeof line === 'string')
        : [],
      isRunning: actionRunning,
    });
    systemActionPendingRef.current = false;
    setIsSystemActionBusy(false);
  }, [getApiClient]);

  const isAnySystemActionRunning = pendingPowerAction !== null || isSystemActionBusy || systemActionStatus.isRunning;
  const checkingUpdate = useUpdateIndicator() === 'checking';
  const requestSystemAction = useCallback((action: PowerAction) => {
    if (isAnySystemActionRunning || systemActionPendingRef.current || (action === 'close' && checkingUpdate)) {
      return;
    }
    if (action === 'shutdown' || action === 'restart') {
      setPendingPowerAction(action);
      return;
    }
    void handleSystemAction(action);
  }, [handleSystemAction, isAnySystemActionRunning, checkingUpdate]);

  const powerError = !isAnySystemActionRunning && systemActionStatus.state === 'error'
    ? systemActionStatus.action ? 'Power action failed' : 'Power controls unavailable'
    : '';

  return <>
      {navbarActionsTarget && createPortal(
        <button
          type="button"
          aria-label={powerOpen ? 'Close power options' : 'Open power options'}
          title="Power Options"
          aria-haspopup="dialog"
          aria-expanded={powerOpen}
          aria-controls={powerOpen ? 'houston-power-dialog' : undefined}
          data-navbar-dropdown-trigger
          onClick={() => setPowerOpen(open => !open)}
          disabled={isAnySystemActionRunning}
          className="navbar-action flex shrink-0 items-center justify-center enabled:hover:brightness-110 enabled:active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:opacity-55"
          style={navbarActionStyle(NAVBAR_ACTION_COLORS[0], powerOpen)}
        >
          <Power className="h-8 w-8" aria-hidden="true" />
        </button>,
        navbarActionsTarget,
      )}
      {navbarActionsTarget && powerOpen && (
        <NavbarDropdown id="houston-power-dialog" title="Power Options"
          className="navbar-dropdown--centered overflow-y-auto p-[clamp(12px,2.5vw,32px)] [scrollbar-width:none]"
          onClose={() => setPowerOpen(false)}>
          <div className="flex justify-center gap-4">
            {POWER_ACTIONS.map(({ action, icon: Icon, color }) => (
              <button
                key={action}
                type="button"
                onClick={() => {
                  setPowerOpen(false);
                  requestSystemAction(action);
                }}
                disabled={isAnySystemActionRunning || (action === 'close' && checkingUpdate)}
                style={{ backgroundColor: color }}
                className="flex aspect-square w-[min(25vw,32vh)] flex-col items-center justify-center gap-4 rounded-[18px] text-3xl font-bold text-black focus-visible:outline-white disabled:opacity-55"
              >
                <Icon className="h-8 w-8 shrink-0" aria-hidden="true" />
                {SYSTEM_ACTION_PROGRESS_LABELS[action]}
              </button>
            ))}
          </div>
          {powerError && <p role="status" className="mt-3 text-white/75">{powerError}</p>}
        </NavbarDropdown>
      )}
      <AlertDialog.Root open={pendingPowerAction !== null} onOpenChange={open => { if (!open) setPendingPowerAction(null); }}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="power-confirmation-overlay power-confirmation-standalone-overlay" />
          <AlertDialog.Content className="power-confirmation power-confirmation-standalone" style={{ '--confirmation-accent': pendingPowerAction === 'shutdown' ? NAVBAR_ACTION_COLORS[0] : NAVBAR_ACTION_COLORS[2] } as CSSProperties}>
            <div className="power-confirmation-heading">
              {pendingPowerAction === 'shutdown' ? <Power aria-hidden="true" /> : <RotateCcw aria-hidden="true" />}
              <div>
                <AlertDialog.Title>{pendingPowerAction === 'shutdown' ? 'Shut Down Artemis?' : 'Restart Artemis?'}</AlertDialog.Title>
                <AlertDialog.Description>{pendingPowerAction === 'shutdown'
                  ? 'Artemis will safely shut down. Any unsaved work will be lost.'
                  : 'Artemis will restart. Any unsaved work will be lost.'}</AlertDialog.Description>
              </div>
            </div>
            <div className="power-confirmation-actions">
              <AlertDialog.Cancel className="power-confirmation-cancel">Cancel</AlertDialog.Cancel>
              <AlertDialog.Action
                onClick={() => { if (pendingPowerAction) void handleSystemAction(pendingPowerAction); }}
                className="power-confirmation-primary"
              >
                {pendingPowerAction === 'shutdown' ? 'Shut Down' : 'Restart'}
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
  </>;
}
