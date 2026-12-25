import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { getBackend, type Activation, type IssuedKey } from '../lib/backend';
import { DEFAULT_SETTINGS, errorText, type Settings } from '../lib/types';
import { UiProvider, makeUi, useResolvedTheme, useUi } from '../theme/theme';
import { accentOf, detectPlatform, lookOf } from '../theme/tokens';
import { APP_ICONS, PrimaryButton, SecondaryButton, fieldStyle } from './ui';

const pad = (n: number) => String(n).padStart(2, '0');
/** The day some days from now, as "2027-01-31" in this computer's time. */
function dayIn(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** Read as local time: a bare date would be midnight in London. */
export const showDay = (day: string) => new Date(`${day}T00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** How long a new key works. */
const TERMS = [
  { key: '7', label: '7 days' },
  { key: '30', label: '30 days' },
  { key: '90', label: '90 days' },
  { key: '365', label: '1 year' },
  { key: 'day', label: 'Until a date…' },
  { key: 'never', label: 'No end date' },
];

/** Nothing of mdivo-sf loads until this computer is activated. The core refuses its commands too (src-tauri/src/activation.rs). */
export function ActivationGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ now: Activation | null; error: string; settings: Settings } | null>(null);
  useEffect(() => {
    void (async () => {
      const b = await getBackend();
      const settings = await b.settingsGet().catch(() => DEFAULT_SETTINGS);
      try {
        setState({ now: await b.activation(), error: '', settings });
      } catch (e) {
        setState({ now: null, error: errorText(e), settings });
      }
    })();
  }, []);
  // A key that ends can do so while mdivo-sf is open.
  const ends = !!state?.now?.active && !!state.now.expires;
  useEffect(() => {
    if (!ends) return;
    const timer = setInterval(async () => {
      const now = await (await getBackend()).activation().catch(() => null);
      if (now && !now.active) setState((s) => s && { ...s, now });
    }, 60_000);
    return () => clearInterval(timer);
  }, [ends]);
  if (!state) return null;
  if (state.now?.active) return children;
  return <ActivateScreen code={state.now?.code ?? null} expired={state.now?.expired ?? null} failed={state.error} settings={state.settings} onDone={(now) => setState({ ...state, now })} />;
}

function ActivateScreen({ code, expired, failed, settings, onDone }: { code: string | null; expired: string | null; failed: string; settings: Settings; onDone: (now: Activation) => void }) {
  const platform = useMemo(detectPlatform, []);
  const theme = useResolvedTheme(settings.theme);
  const ui = useMemo(() => makeUi(platform, lookOf(settings, theme), accentOf(settings)), [platform, theme, settings]);
  const { t, mac, dark } = ui;
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  }, [dark]);

  const activate = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !key.trim()) return;
    setBusy(true);
    setError('');
    try {
      onDone(await (await getBackend()).activate(key));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  const label = { fontSize: 12.5, fontWeight: 600 } as const;

  return (
    <UiProvider value={ui}>
      <main data-tauri-drag-region style={{ height: '100vh', boxSizing: 'border-box', display: 'flex', padding: '56px 20px', background: t.winBg, color: t.text, fontFamily: t.font, overflow: 'auto' }}>
        <div style={{ width: 480, maxWidth: '100%', margin: 'auto', display: 'flex', flexDirection: 'column', gap: 16, animation: 'od-in 0.25s ease-out' }}>
          <img src={(APP_ICONS.find((i) => i.key === settings.appIcon) ?? APP_ICONS[0]).src} alt="" width={44} height={44} />
          <div>
            <h1 style={{ margin: 0, fontSize: 20, lineHeight: 1.25, fontWeight: 600 }}>Activate mdivo-sf</h1>
            <p style={{ margin: '6px 0 0', fontSize: 13, lineHeight: 1.45, color: t.text2 }}>
              {expired && `Your key expired on ${showDay(expired)}. `}Send this code to Ahmed EL Qori for a {expired ? 'new ' : ''}key. It works once, on this {mac ? 'Mac' : 'computer'} only.
            </p>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18, padding: '18px 0', borderTop: `1px solid ${t.divider}`, borderBottom: `1px solid ${t.divider}` }}>
            {code ? (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={label}>Your code</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <span style={{ fontFamily: t.mono, fontSize: 21, letterSpacing: 0.5, userSelect: 'text', WebkitUserSelect: 'text' }}>{code}</span>
                    <CopyButton text={code}>Copy code</CopyButton>
                  </div>
                </div>
                <form onSubmit={activate} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <label htmlFor="od-key" style={label}>
                    Your key
                  </label>
                  <textarea
                    id="od-key"
                    autoFocus
                    rows={3}
                    spellCheck={false}
                    value={key}
                    placeholder="Paste the key you were given"
                    aria-invalid={!!error}
                    aria-describedby={error ? 'od-key-error' : undefined}
                    onChange={(e) => {
                      setKey(e.target.value);
                      setError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return;
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }}
                    style={{ ...fieldStyle(t), height: 'auto', padding: '8px 10px', resize: 'none', fontFamily: t.mono, fontSize: 12.5, lineHeight: 1.45, wordBreak: 'break-all' }}
                  />
                  {error && (
                    <span id="od-key-error" role="alert" style={{ fontSize: 12.5, lineHeight: 1.45, color: t.danger }}>
                      {error}
                    </span>
                  )}
                  <PrimaryButton type="submit" disabled={busy || !key.trim()} style={{ alignSelf: 'flex-start', marginTop: 6, padding: '0 18px' }}>
                    Activate
                  </PrimaryButton>
                </form>
              </>
            ) : (
              <span role="alert" style={{ fontSize: 13, lineHeight: 1.45, color: t.danger }}>
                {failed}
              </span>
            )}
          </div>
        </div>
      </main>
    </UiProvider>
  );
}

function CopyButton({ text, children }: { text: string; children: string }) {
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(''), 1800);
    return () => clearTimeout(timer);
  }, [said]);
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => setSaid('Copied'),
      () => setSaid('Couldn’t copy'),
    );
  return (
    <SecondaryButton onClick={copy} aria-live="polite" style={{ flex: '0 0 auto', height: 28, minWidth: 92, padding: '0 12px', fontSize: 12.5 }}>
      {said || children}
    </SecondaryButton>
  );
}

/** Whether this computer can make keys, and the last day it's activated for. */
export function useActivation(): Activation | null {
  const [now, setNow] = useState<Activation | null>(null);
  useEffect(() => {
    getBackend()
      .then((b) => b.activation())
      .then(setNow)
      .catch(() => {});
  }, []);
  return now;
}

/** Settings > Keys, for the owner: makes a key from someone's code. */
export function OwnerKeys() {
  const { t } = useUi();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [term, setTerm] = useState('30');
  const [day, setDay] = useState(() => dayIn(30));
  const expires = term === 'never' ? null : term === 'day' ? day : dayIn(Number(term));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<IssuedKey[]>([]);
  useEffect(() => {
    getBackend()
      .then((b) => b.activationIssued())
      .then(setIssued)
      .catch((e) => setError(errorText(e)));
  }, []);
  const make = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      setIssued(await (await getBackend()).activationIssue(name, code, expires));
      setName('');
      setCode('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const field = { ...fieldStyle(t), width: '100%', boxSizing: 'border-box' } as const;
  const label = { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, fontSize: 12, color: t.text2 } as const;
  return (
    <>
      <form onSubmit={make} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr', gap: 8 }}>
          <label style={label}>
            Who it’s for
            <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} style={field} />
          </label>
          <label style={label}>
            Their code
            <input value={code} spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX" onChange={(e) => setCode(e.target.value)} style={{ ...field, fontFamily: t.mono, fontSize: 12.5 }} />
          </label>
          <label style={label}>
            Works for
            <select value={term} onChange={(e) => setTerm(e.target.value)} style={field}>
              {TERMS.map((x) => (
                <option key={x.key} value={x.key}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
          {term === 'day' ? (
            <label style={label}>
              Last day
              <input type="date" value={day} min={dayIn(0)} onChange={(e) => setDay(e.target.value)} style={field} />
            </label>
          ) : (
            <span style={{ alignSelf: 'end', padding: '0 0 6px 4px', fontSize: 12.5, color: t.text2 }}>{expires ? `Last day ${showDay(expires)}` : 'It never expires'}</span>
          )}
        </div>
        <PrimaryButton type="submit" disabled={busy || !name.trim() || !code.trim() || expires === ''} style={{ alignSelf: 'flex-end' }}>
          Make key
        </PrimaryButton>
        {error && (
          <span role="alert" style={{ fontSize: 12.5, color: t.danger }}>
            {error}
          </span>
        )}
      </form>
      {issued.length > 0 && (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {issued.map((i) => (
            <li key={i.code} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '9px 0', borderTop: `1px solid ${t.divider}` }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.name}</div>
                <div style={{ fontSize: 11.5, color: t.text2 }}>
                  <span style={{ fontFamily: t.mono }}>{i.code}</span>,{' '}
                  {!i.expires ? 'no end date' : i.expires < dayIn(0) ? <span style={{ color: t.danger }}>expired {showDay(i.expires)}</span> : `until ${showDay(i.expires)}`}
                </div>
              </div>
              <CopyButton text={i.key}>Copy key</CopyButton>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
