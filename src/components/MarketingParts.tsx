// Pieces the tabs of Contacts & Data share: reading, the list on the left,
// what happened to contacts, and errors.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { getBackend, type Backend } from '../lib/backend';
import type { McAccount, McEvent, Outcome } from '../lib/marketing';
import type { ToneKey } from '../lib/orgs';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { ErrorAlert, Placeholder, Working } from './Page';
import { Badge, SearchField, stamp } from './Panels';
import { cut } from './TaskParts';
import { SecondaryButton, sheet } from './ui';

export interface Asked<T> {
  data: T | null;
  error: unknown;
  busy: boolean;
  again: () => void;
}

/** Asks Marketing Cloud once while `on`, and again for another `tick`. What was read stays when a later read fails. */
export function useAsk<T>(on: boolean, tick: string | number, ask: (b: Backend) => Promise<T>): Asked<T> {
  const [got, setGot] = useState<{ data: T | null; error: unknown }>({ data: null, error: null });
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  const last = useRef('');
  useEffect(() => {
    const id = `${tick} ${tries}`;
    if (!on || last.current === id) return;
    last.current = id;
    const done = (next: (p: { data: T | null; error: unknown }) => { data: T | null; error: unknown }) => {
      // A newer question was asked meanwhile.
      if (last.current !== id) return;
      setGot(next);
      setBusy(false);
    };
    setBusy(true);
    getBackend().then(ask).then((data) => done(() => ({ data, error: null })), (error: unknown) => done((p) => ({ data: p.data, error })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, tick, tries]);
  return { ...got, busy, again: () => setTries((n) => n + 1) };
}

/** The business units signed in to. They're read again each time the page shows: signing in happens on another one. */
export function useAccounts(visible: boolean): Asked<McAccount[]> {
  const [came, setCame] = useState({ on: false, n: 0 });
  if (came.on !== visible) setCame({ on: visible, n: came.n + 1 });
  return useAsk(visible, came.n, (b) => b.marketingAccounts());
}

export function Failed({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return <ErrorAlert action={onRetry && <SecondaryButton onClick={onRetry} style={{ height: 26, fontSize: 12.5 }}>Try again</SecondaryButton>}>{errorText(error)}</ErrorAlert>;
}

/** What a read gives: moving while it reads, the error, and then the page's own words. */
export function Answer<T>({ of, children }: { of: Asked<T>; children: (data: T) => ReactNode }) {
  return (
    <>
      {of.busy && <Working />}
      {of.error !== null && <Failed error={of.error} onRetry={of.again} />}
      {of.data !== null && children(of.data)}
    </>
  );
}

const MOST = 400;
export interface Name {
  key: string;
  title: string;
  sub: ReactNode;
  tone?: ToneKey;
}

/** The list on the left of a tab. `find` is what's under the search field. */
export function Names({ items, picked, onPick, search, onSearch, onEnter, placeholder, find, children }: { items: Name[]; picked: string | null; onPick: (key: string) => void; search: string; onSearch: (v: string) => void; onEnter?: () => void; placeholder: string; find?: ReactNode; children?: ReactNode }) {
  const { t, tone } = useUi();
  return (
    <div style={{ ...sheet(t), flex: '0 0 250px' }}>
      <div onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) onEnter?.(); }} style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, borderBottom: `1px solid ${t.divider}` }}>
        <SearchField value={search} onChange={onSearch} placeholder={placeholder} width="100%" />
        {find}
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: 6 }}>
        {items.slice(0, MOST).map((x) => (
          <button key={x.key} type="button" className={x.key === picked ? undefined : 'od-act'} aria-pressed={x.key === picked} title={x.title} onClick={() => onPick(x.key)} style={{ width: '100%', display: 'block', padding: '6px 8px', border: 0, borderRadius: t.rowRadius, background: x.key === picked ? t.codeBg : 'transparent', color: t.text, fontSize: 13, textAlign: 'left' }}>
            <span style={{ ...cut, display: 'block' }}>{x.title}</span>
            <span style={{ display: 'block', fontSize: 11.5, lineHeight: 1.4, color: x.tone && x.tone !== 'gray' ? tone(x.tone)[1] : t.text2 }}>{x.sub}</span>
          </button>
        ))}
        {items.length > MOST && <Placeholder>The first {MOST} of {items.length.toLocaleString()}. Search to find another.</Placeholder>}
        {children}
      </div>
    </div>
  );
}

/** The name of what's open on the right, with its buttons. */
export function Title({ children, sub, aside }: { children: ReactNode; sub?: ReactNode; aside?: ReactNode }) {
  const { t } = useUi();
  return (
    <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 14px 10px 18px', borderBottom: `1px solid ${t.divider}` }}>
      <div style={{ flex: '1 1 180px', minWidth: 0 }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{children}</h2>
        {sub && <span style={{ fontSize: 12.5, color: t.text2, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{sub}</span>}
      </div>
      {aside}
    </div>
  );
}

const TONES: Record<Outcome, ToneKey> = { failed: 'red', 'kept out': 'amber', fine: 'gray' };
const SHOWN = 200;
/** The width of a column of times. */
export const WHEN = 140;

/** Events, newest first, with the whole of what Marketing Cloud says under each. With `onContact` it names the contact instead of the journey. */
export function Events({ events, onContact }: { events: McEvent[]; onContact?: (key: string) => void }) {
  const { t, tone } = useUi();
  return (
    <div role="list">
      {events.slice(0, SHOWN).map((e) => (
        <div key={e.key} role="listitem" style={{ padding: '8px 0', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.45, userSelect: 'text', WebkitUserSelect: 'text' }}>
          <div style={{ display: 'grid', gridTemplateColumns: `${WHEN}px minmax(0, 1fr) auto`, gap: 12, alignItems: 'baseline' }}>
            <span style={{ color: t.text2, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{e.at ? stamp(e.at) : e.time || 'No time'}</span>
            <span style={{ overflowWrap: 'anywhere' }}>
              {onContact ? (
                <button type="button" className="od-idlink" title={`See all that happened to ${e.contact}`} onClick={() => onContact(e.contact)} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12.5, textAlign: 'left', overflowWrap: 'anywhere' }}>{e.contact}</button>
              ) : (
                <strong style={{ fontWeight: 600 }}>{e.journey}</strong>
              )}{' '}
              <span style={{ color: t.text2 }}>{e.step}</span>
            </span>
            <Badge tone={TONES[e.outcome]}>{e.status}</Badge>
          </div>
          {e.why && <div style={{ marginTop: 3, paddingLeft: WHEN + 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: e.outcome === 'failed' ? tone('red')[1] : t.text2 }}>{e.why}</div>}
        </div>
      ))}
      {events.length > SHOWN && <Placeholder>The {SHOWN} newest of {events.length.toLocaleString()}. Save them to see all.</Placeholder>}
    </div>
  );
}
