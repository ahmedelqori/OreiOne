import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { getBackend, type Activation, type IssuedKey } from '../lib/backend';
import { DEFAULT_SETTINGS, errorText, type Settings } from '../lib/types';
import { UiProvider, makeUi, useResolvedTheme, useUi } from '../theme/theme';
import { accentOf, detectPlatform, lookOf } from '../theme/tokens';
import { APP_ICONS, PrimaryButton, SecondaryButton, fieldStyle } from './ui';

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
  if (!state) return null;
  if (state.now?.active) return children;
  return <ActivateScreen code={state.now?.code ?? null} failed={state.error} settings={state.settings} onDone={(now) => setState({ ...state, now })} />;
}

function ActivateScreen({ code, failed, settings, onDone }: { code: string | null; failed: string; settings: Settings; onDone: (now: Activation) => void }) {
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
              Send this code to Ahmed EL Qori for a key. It works once, on this {mac ? 'Mac' : 'computer'} only.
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

/** Whether this is the owner's computer, the one that can make keys. */
export function useOwner(): boolean {
  const [owner, setOwner] = useState(false);
  useEffect(() => {
    getBackend()
      .then((b) => b.activation())
      .then((a) => setOwner(a.owner))
      .catch(() => {});
  }, []);
  return owner;
}

/** Settings > Keys, for the owner: makes a key from someone's code. */
export function OwnerKeys() {
  const { t } = useUi();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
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
      setIssued(await (await getBackend()).activationIssue(name, code));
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
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr auto', alignItems: 'end', gap: 8 }}>
          <label style={label}>
            Who it’s for
            <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} style={field} />
          </label>
          <label style={label}>
            Their code
            <input value={code} spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX" onChange={(e) => setCode(e.target.value)} style={{ ...field, fontFamily: t.mono, fontSize: 12.5 }} />
          </label>
          <PrimaryButton type="submit" disabled={busy || !name.trim() || !code.trim()}>
            Make key
          </PrimaryButton>
        </div>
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
                  <span style={{ fontFamily: t.mono }}>{i.code}</span>, {new Date(i.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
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
