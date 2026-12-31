// What the tabs of the Journey Workshop share: where a journey comes from (an account or a
// file), reading it once, the list to pick from, and showing what a change does.

import { FolderOpen } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import type { AssetChange, Line } from '../lib/journey-fix';
import { loadJourney } from '../lib/journey-load';
import type { Journey, Opened, World } from '../lib/journey-model';
import type { McAccount, Raw } from '../lib/marketing';
import type { ToneKey } from '../lib/orgs';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { Fold } from './BackupParts';
import { Hint } from './DataIO';
import { Placeholder } from './Page';
import { SearchField } from './Panels';
import { cut } from './TaskParts';
import { SecondaryButton, sheet } from './ui';

export interface OpenFile {
  path: string;
  name: string;
  content: string;
  opened: Opened;
}
/** A journey to pick: from a file, or a version of one in an account. */
export interface Item {
  key: string;
  name: string;
  sub: string;
  tone?: ToneKey;
  file?: { open: OpenFile; at: number };
  account?: McAccount;
  id: string;
  /** Null: the newest. */
  version: number | null;
}
export const itemKey = (account: string, id: string, version: number | null) => `account ${account} ${id} ${version ?? ''}`;
export const withVersion = (i: Item, version: number): Item => ({ ...i, version, key: itemKey(i.account!.name, i.id, version) });

export interface Ready {
  journey: Journey;
  world: World;
  /** The whole file, or the journey as Marketing Cloud gave it. */
  doc: Raw;
}
export type Load = (item: Item, say?: (words: string) => void) => Promise<Ready>;

/** Reads each journey once, until `forget`. */
export function useLoad(): { load: Load; forget: () => void } {
  const kept = useRef(new Map<string, Promise<Ready>>());
  const load = useCallback<Load>((item, say = () => {}) => {
    if (item.file) {
      const { opened } = item.file.open;
      return Promise.resolve({ journey: opened.journeys[item.file.at], world: opened.world, doc: opened.doc });
    }
    let got = kept.current.get(item.key);
    if (!got) {
      got = getBackend().then((b) => loadJourney(b, item.account!.name, item.id, item.version, say)).then(({ journey, world }) => ({ journey, world, doc: journey.raw }));
      kept.current.set(item.key, got);
      // What failed is asked again the next time.
      got.catch(() => kept.current.delete(item.key));
    }
    return got;
  }, []);
  const forget = useCallback(() => kept.current.clear(), []);
  return { load, forget };
}

export interface Loading<T> {
  data: T | null;
  error: unknown;
  words: string;
}
/** Reads several journeys and keeps them in the order they were picked. */
export function useReady(items: Item[], load: Load, tick: number): Loading<{ item: Item; ready: Ready | null; error: string }[]> {
  const [got, setGot] = useState<Loading<{ item: Item; ready: Ready | null; error: string }[]> & { id: string }>({ data: null, error: null, words: '', id: '' });
  const id = `${tick} ${items.map((i) => i.key).join('|')}`;
  useEffect(() => {
    let on = true;
    setGot((g) => (g.id === id ? g : { data: null, error: null, words: 'Reading', id }));
    const all = async () => {
      const data: { item: Item; ready: Ready | null; error: string }[] = [];
      for (const item of items)
        try {
          data.push({ item, ready: await load(item, (words) => on && setGot((g) => ({ ...g, words: items.length > 1 ? `${item.name}: ${words}` : words }))), error: '' });
        } catch (e) {
          data.push({ item, ready: null, error: errorText(e) });
        }
      if (on) setGot({ data, error: null, words: '', id });
    };
    void all();
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, load]);
  return got.id === id ? got : { data: null, error: null, words: 'Reading' };
}

/** The journeys on the left. With `ticked` several can be picked, in the order they're ticked. */
export function JourneyList({ items, picked, ticked, onPick, children, find }: { items: Item[]; picked: string | null; ticked?: string[]; onPick: (key: string) => void; find?: ReactNode; children?: ReactNode }) {
  const { t, tone } = useUi();
  const [search, setSearch] = useState('');
  const words = search.trim().toLowerCase();
  const shown = items.filter((i) => i.name.toLowerCase().includes(words));
  return (
    <div style={{ ...sheet(t), flex: '0 0 240px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, borderBottom: `1px solid ${t.divider}` }}>
        <SearchField value={search} onChange={setSearch} placeholder="Search journeys" width="100%" />
        {find}
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: 6 }}>
        {shown.slice(0, 400).map((x) => {
          const on = ticked ? ticked.includes(x.key) : x.key === picked;
          return (
            <button key={x.key} type="button" role={ticked ? 'checkbox' : undefined} aria-checked={ticked ? on : undefined} aria-pressed={ticked ? undefined : on} className={on && !ticked ? undefined : 'od-act'} title={x.name} onClick={() => onPick(x.key)} style={{ width: '100%', display: 'flex', alignItems: 'flex-start', gap: 8, padding: '6px 8px', border: 0, borderRadius: t.rowRadius, background: on && !ticked ? t.codeBg : 'transparent', color: t.text, fontSize: 13, textAlign: 'left' }}>
              {ticked && <input type="checkbox" checked={on} readOnly tabIndex={-1} aria-hidden style={{ margin: '3px 0 0', pointerEvents: 'none' }} />}
              <span style={{ minWidth: 0, flex: 1 }}>
                <span style={{ ...cut, display: 'block' }}>{x.name}</span>
                <span style={{ display: 'block', fontSize: 11.5, lineHeight: 1.4, color: x.tone && x.tone !== 'gray' ? tone(x.tone)[1] : t.text2 }}>{x.sub}</span>
              </span>
            </button>
          );
        })}
        {shown.length > 400 && <Placeholder>The first 400 of {shown.length.toLocaleString()}. Search to find another.</Placeholder>}
        {items.length > 0 && !shown.length && <Placeholder>No journeys match.</Placeholder>}
        {children}
      </div>
    </div>
  );
}

const old = { textDecoration: 'line-through', opacity: 0.75 } as const;
/** One value that changes. */
export function WasNow({ field, was, now }: { field: string; was: string; now: string }) {
  const { t, tone } = useUi();
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(100px, 160px) minmax(0, 1fr)', gap: 10, fontSize: 12.5, lineHeight: 1.45 }}>
      <span style={{ color: t.text2 }}>{field}</span>
      <span style={{ overflowWrap: 'anywhere' }}>
        {was && <><span style={{ ...old, color: tone('red')[1] }}>{was}</span>{' → '}</>}
        <span style={{ color: tone('green')[1] }}>{now || 'nothing'}</span>
      </span>
    </div>
  );
}

/** Old → new, by step. What changes in the message itself is said apart, because other journeys may send it too. */
export function Lines({ lines, assets }: { lines: Line[]; assets: AssetChange[] }) {
  const { t } = useUi();
  const groups = new Map<string, Line[]>();
  const rest: Line[] = [];
  for (const l of lines) if (l.name === 'The package') rest.push(l);
  else groups.set(l.step ?? l.name, [...(groups.get(l.step ?? l.name) ?? []), l]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', userSelect: 'text', WebkitUserSelect: 'text' }}>
      {[...groups].map(([key, all]) => (
        <div key={key} style={{ display: 'flex', flexDirection: 'column', gap: 3, padding: '9px 0', borderBottom: `1px solid ${t.divider}` }}>
          <span style={{ fontSize: 13 }}><strong style={{ fontWeight: 600 }}>{all[0].name}</strong> <span style={{ fontSize: 12, color: t.text2 }}>{all[0].place}</span></span>
          {all.map((l, i) => <WasNow key={i} field={l.field} was={l.was} now={l.now} />)}
        </div>
      ))}
      {assets.map((a) => (
        <div key={`${a.asset} ${a.key}`} style={{ display: 'flex', flexDirection: 'column', gap: 3, padding: '9px 0', borderBottom: `1px solid ${t.divider}` }}>
          <span style={{ fontSize: 13 }}><strong style={{ fontWeight: 600 }}>{a.name || `Message ${a.asset}`}</strong> <span style={{ fontSize: 12, color: t.text2 }}>The message in Content Builder. Other journeys that send it get this at their next publish.</span></span>
          <WasNow field={a.kind === 'button' ? 'What the button sends' : 'Variable'} was={a.was || 'nothing'} now={a.now} />
        </div>
      ))}
      {rest.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <Fold title="Added to the package, so the waits have what they listen to" count={rest.length}>
            {rest.slice(0, 300).map((l, i) => <span key={i}><span style={{ color: t.text2 }}>{l.field}:</span> {l.now}</span>)}
          </Fold>
        </div>
      )}
    </div>
  );
}

/** Where backups go. Nothing in an account changes without one. */
export function BackupFolder({ folder, onPick, of = 'journey' }: { folder: string; onPick: (folder: string) => void; /** What’s changed. */ of?: string }) {
  const { t } = useUi();
  const pick = async () => {
    const b = await getBackend();
    const f = await b.pickFolder('Choose where backups go', folder || null).catch(() => null);
    if (f) onPick(f);
  };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
      <SecondaryButton onClick={() => void pick()} style={{ height: 28 }}><FolderOpen size={14} strokeWidth={2} aria-hidden /> {folder ? 'Change…' : 'Choose a folder for the backup…'}</SecondaryButton>
      {folder ? <span style={{ minWidth: 0, color: t.text2, overflowWrap: 'anywhere' }}>A backup goes to {folder} first.</span> : <Hint>Before each change, a copy of the {of} goes there.</Hint>}
    </div>
  );
}
