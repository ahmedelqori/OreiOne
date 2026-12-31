// The four tabs of Contacts & Data that look at the whole setup of a business unit:
// Impact, Check rows, Change safely and What changed. They share one reading of it.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import type { McAccount } from '../lib/marketing';
import { loadSetup, withColumns, type Setup, type Table } from '../lib/mc-setup';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { MarketingHistory } from './MarketingHistory';
import { ImpactTab } from './MarketingImpact';
import { RowsTab } from './MarketingRows';
import { SafeTab } from './MarketingSafe';
import { Placeholder, Working } from './Page';
import { fieldStyle, PrimaryButton, SecondaryButton } from './ui';

export const DATA_TABS = [
  { key: 'impact', label: 'Impact' },
  { key: 'rows', label: 'Check rows' },
  { key: 'safe', label: 'Change safely' },
  { key: 'history', label: 'What changed' },
] as const;
export type DataTab = (typeof DATA_TABS)[number]['key'];

export interface SetupState {
  data: Setup | null;
  /** What it's reading now. */
  words: string;
  error: string;
  /** Reads it all, unless it's there already. */
  load: (again?: boolean) => Promise<Setup | null>;
  /** The setup with the columns of these data extensions too. Throws when they can't be read. */
  columns: (keys: string[]) => Promise<Setup>;
  /** Puts in what a change just gave back. */
  patch: (f: (s: Setup) => Setup) => void;
}

function useSetup(account: string): SetupState {
  const [state, setState] = useState<{ data: Setup | null; words: string; error: string }>({ data: null, words: '', error: '' });
  const now = useRef<Setup | null>(null);
  const busy = useRef<Promise<Setup | null> | null>(null);
  const put = useCallback((data: Setup | null, error = '') => {
    now.current = data;
    setState({ data, words: '', error });
  }, []);
  const load = useCallback(
    (again = false) => {
      if (busy.current) return busy.current;
      if (now.current && !again) return Promise.resolve(now.current);
      setState((s) => ({ ...s, words: 'Reading the setup', error: '' }));
      const job = getBackend()
        .then((b) => loadSetup(b, account, (words) => setState((s) => ({ ...s, words }))))
        .then(
          (s): Setup | null => {
            // Without a single part there's nothing to show but why.
            const none = !s.tables.length && !s.queries.length && !s.automations.length && !s.journeys.length && s.unread.length > 0;
            put(none ? null : s, none ? s.unread[0].why : '');
            return none ? null : s;
          },
          (e) => {
            put(now.current, errorText(e));
            return null;
          },
        )
        .finally(() => (busy.current = null));
      busy.current = job;
      return job;
    },
    [account, put],
  );
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const columns = useCallback(
    (keys: string[]) => {
      const read = async () => {
        const from = now.current;
        if (!from) throw new Error('Read the setup first.');
        const got = await withColumns(await getBackend(), account, from, keys);
        // Read again meanwhile: the columns belong to the older one.
        if (now.current === from && got !== from) put(got);
        return got;
      };
      // One after the other, so that none is lost to another one that came in first.
      const job = line.current.then(read, read);
      line.current = job;
      return job;
    },
    [account, put],
  );
  const patch = useCallback((f: (s: Setup) => Setup) => now.current && put(f(now.current)), [put]);
  return { ...state, load, columns, patch };
}

/** The setup, or a button to read it. It takes a while in a large business unit, so it only starts when asked. */
export function NeedsSetup({ of, what, children }: { of: SetupState; what: string; children: (s: Setup) => ReactNode }) {
  const [all, setAll] = useState(false);
  if (!of.data)
    return (
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10, padding: 18, alignItems: 'flex-start' }}>
        {of.words && <Working />}
        {of.error && <Note tone="red">{of.error}</Note>}
        {of.words ? <span role="status" style={{ fontSize: 13 }}>{of.words}…</span> : <><Hint>{what} OreiOne reads the queries, automations, scripts, journeys and data extensions of this business unit first. It only reads.</Hint><PrimaryButton onClick={() => void of.load(true)}>{of.error ? 'Try again' : 'Read the setup'}</PrimaryButton></>}
      </div>
    );
  const { unread } = of.data;
  return (
    <>
      {of.words && <Working />}
      {of.error && <div style={{ padding: '10px 18px 0' }}><Note tone="red">{of.error}</Note></div>}
      {unread.length > 0 && (
        <div style={{ padding: '8px 18px 0' }}>
          <Hint tone="amber">
            Not all could be read: {[...new Set(unread.map((u) => u.part))].join(', ')}.{' '}
            <button type="button" onClick={() => setAll(!all)} aria-expanded={all} style={{ padding: 0, border: 0, background: 'transparent', color: 'inherit', textDecoration: 'underline', font: 'inherit' }}>{all ? 'Hide why' : 'Why?'}</button>
            {all && unread.map((u, i) => <span key={i} style={{ display: 'block', marginTop: 4 }}>{u.part.charAt(0).toUpperCase() + u.part.slice(1)}: {u.why}</span>)}
          </Hint>
        </div>
      )}
      {children(of.data)}
    </>
  );
}

/** Picks a data extension by its name. */
export function TableField({ id, tables, value, onPick }: { id: string; tables: Table[]; value: Table | null; onPick: (t: Table | null) => void }) {
  const { t } = useUi();
  const [text, setText] = useState(value?.name ?? '');
  // Another one was picked somewhere else, like with a journey step.
  useEffect(() => {
    if (value) setText(value.name);
  }, [value]);
  const words = text.trim().toLowerCase();
  const hits = words && value?.name !== text ? tables.filter((x) => x.name.toLowerCase().includes(words)).slice(0, 8) : [];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <input id={id} value={text} placeholder="A part of its name" autoComplete="off" onChange={(e) => { setText(e.target.value); onPick(tables.find((x) => x.name === e.target.value) ?? null); }} style={{ ...fieldStyle(t), width: '100%' }} />
      {hits.map((x) => <SecondaryButton key={x.key} onClick={() => { setText(x.name); onPick(x); }} style={{ height: 26, fontSize: 12.5, justifyContent: 'flex-start', overflow: 'hidden' }}><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.name}</span></SecondaryButton>)}
      {words && !hits.length && !value && <Placeholder>No data extension has that in its name.</Placeholder>}
    </div>
  );
}

export function DataTabs({ account, all, visible, tab, tick, onAccounts }: { account: McAccount; all: McAccount[]; visible: boolean; tab: string; tick: number; onAccounts: () => void }) {
  const setup = useSetup(account.name);
  const seen = useRef(tick);
  const open = visible && DATA_TABS.some((x) => x.key === tab);
  // The Refresh button of the page reads the setup again, once one of these tabs is open.
  if (open && seen.current !== tick) {
    seen.current = tick;
    if (setup.data) queueMicrotask(() => void setup.load(true));
  }
  const panel = (key: DataTab, body: ReactNode) => (
    <div role="tabpanel" aria-label={DATA_TABS.find((x) => x.key === key)!.label} style={{ flex: '1 1 auto', minHeight: 0, display: tab === key ? 'flex' : 'none' }}>{body}</div>
  );
  return (
    <>
      {panel('impact', <ImpactTab setup={setup} />)}
      {panel('rows', <RowsTab account={account.name} setup={setup} />)}
      {panel('safe', <SafeTab account={account} setup={setup} onAccounts={onAccounts} />)}
      {panel('history', <MarketingHistory account={account} all={all} visible={open && tab === 'history'} setup={setup} onAccounts={onAccounts} />)}
    </>
  );
}
