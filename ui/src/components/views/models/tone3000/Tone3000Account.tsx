import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { CheckCircle2 } from 'lucide-react';
import { useCaptureConnection } from '../capture/captureSession';
import houstonLogo from '../../../../assets/TL_LOGO.png';
import type { Tone3000Client, ToneAccount } from '../../../../lib/tone3000';
import logo from '../../../../assets/tone3000-wordmark.svg';
import './tone3000.css';

interface Props {
  partnership?: boolean;
  accountHeader?: ReactNode;
  signInDescription?: string;
  children?: (client: Tone3000Client, account: ToneAccount) => ReactNode;
}

export function Tone3000Account({ accountHeader, children, signInDescription, partnership }: Props) {
  const connect = useCaptureConnection();
  const [introduced, setIntroduced] = useState(false);
  const [account, setAccount] = useState<ToneAccount | null>(null);
  const [clientId, setClientId] = useState('');
  const [changeKey, setChangeKey] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const request = useRef(0);
  const client = useRef<Tone3000Client>();

  const update = useCallback(async (action: Parameters<Tone3000Client['auth']>[0], key?: string) => {
    const serial = ++request.current;
    setBusy(action !== 'poll');
    setError('');
    try {
      const api = (await connect())?.tone3000;
      if (!api) throw new Error('Houston is offline. Reconnect to manage your TONE3000 account.');
      if (serial !== request.current) return;
      client.current = api;
      const next = await api.auth(action, key);
      if (serial === request.current) {
        setAccount(next);
        if (next.configured) { setClientId(''); setChangeKey(false); }
      }
    } catch (reason) {
      if (serial === request.current) {
        setError(reason instanceof Error ? reason.message : 'Could not reach TONE3000.');
        // Refresh the authoritative state on Retry (a code may have expired or been declined).
        if (action === 'poll') setAccount(null);
      }
    } finally {
      if (serial === request.current) setBusy(false);
    }
  }, [connect]);

  useEffect(() => {
    void update('status');
    return () => { request.current += 1; };
  }, [update]);

  useEffect(() => {
    if (!account?.pending || busy || error) return;
    const { interval, expiresAt } = account.pending;
    const remaining = Math.max(0, expiresAt * 1000 - Date.now());
    const delay = Math.max(1, interval) * 1000;
    const timer = window.setTimeout(() => void update(remaining <= delay ? 'status' : 'poll'), Math.min(delay, remaining) + 100);
    return () => window.clearTimeout(timer);
  }, [account, busy, error, update]);

  if (account?.connected && children && client.current) return <>{children(client.current, account)}</>;

  if (partnership && account && !account.connected && !account.pending && !introduced) {
    return <section className="capture-partnership">
      <div className="capture-partner-logos"><img src={houstonLogo} alt="Trinity Labs" /><span>×</span><img src={logo} alt="TONE3000" /></div>
      <h3>Capture Your Own Gear</h3>
      <p>Record your gear with Houston and train a Neural Amp Modeler model in your TONE3000 account.</p>
      <button className="capture-button capture-primary" onClick={() => setIntroduced(true)}>Continue</button>
    </section>;
  }
  return <>{accountHeader}<section aria-label="TONE3000 account" className="settings-surface t3k-account">
    <div className="t3k-account-copy">
      <img className="t3k-logo" src={logo} alt="TONE3000" />
      <h2>{account?.connected ? (account.user?.username ? `Connected as @${account.user.username}` : 'Account Connected') : account?.pending ? 'Approve on Your Phone' : account?.reconnectRequired ? 'Reconnect Your Account' : 'Connect Your Account'}</h2>
      {account?.pending ? <>
        <p>{account.pending.verificationUriComplete ? <>Scan the code, or visit <strong>{account.pending.verificationUri.replace(/^https?:\/\/(www\.)?/, '')}</strong> and enter</> : account.pending.verificationUri}</p>
        <strong className="t3k-user-code">{account.pending.userCode}</strong>
        <p role="status">Waiting for approval…</p>
        <button className="t3k-btn" disabled={busy} onClick={() => void update('cancel')}>Cancel Sign-In</button>
      </> : account?.connected ? <>
        <p><CheckCircle2 aria-hidden="true" /> Your TONE3000 catalog is available in the amp library and virtual loop editor.</p>
        <button className="t3k-btn" disabled={busy} onClick={() => void update('logout')}>Sign Out</button>
      </> : <>
        <p>{account?.reconnectRequired
          ? 'Connect once more to use the updated TONE3000 app. Your saved models and captures are still here.'
          : signInDescription ?? 'Browse NAM captures and cabinet IRs, then play them through your own chain.'}</p>
        {account && <form onSubmit={event => {
          event.preventDefault();
          void update('start', clientId.trim() || undefined);
        }}>
          {(!account.configured || changeKey) && <label>Application Publishable Key
            <input value={clientId} onChange={event => setClientId(event.target.value)}
              placeholder="t3k_pub_…" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" required />
            <small>From TONE3000 Settings → API Keys. Enter once for this Houston device.</small>
          </label>}
          <button type="submit" data-osk-dismiss="true" className="t3k-btn t3k-primary" disabled={busy || ((!account.configured || changeKey) && !clientId.trim())}>Connect to TONE3000</button>
        </form>}
      </>}
      {error && account?.configured && !account.connected && !account.pending && !changeKey &&
        <button className="t3k-btn" onClick={() => setChangeKey(true)}>Change Application Key</button>}
      {busy && <p role="status">Connecting…</p>}
      {error && <div role="alert" className="t3k-error">{error}
        <button className="t3k-btn" onClick={() => void update('status')}>Retry</button>
      </div>}
    </div>
    {account?.pending?.verificationUriComplete && <QRCodeSVG
      aria-label="Scan to authorize Houston" role="img" className="t3k-qr" value={account.pending.verificationUriComplete} size={216} marginSize={4} />}
  </section></>;
}
