// The Loyalty Cloud page: the program at a glance, members with their points and activity,
// transaction journals with everything that belongs to them, promotions, and checks
// that find what went wrong. It only reads the org (src/lib/loyalty.ts).

import { CircleCheck, ExternalLink, RefreshCw, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import {
  ACCOUNTS_MAX,
  ANY_JOURNAL,
  CHECK_MAX,
  CHECKS,
  compareBalances,
  JOURNAL_STATUSES,
  JOURNALS_MAX,
  journalsQuery,
  kindField,
  kindsQuery,
  ledgerSums,
  MEMBERS_MAX,
  membersQuery,
  noLoyalty,
  num,
  points,
  PROMOTIONS,
  promotionState,
  statusTone,
  str,
  TYPES,
  type Answer,
  type JournalFilter,
  type Row,
} from '../lib/loyalty';
import { board, PROCESSES, timeline, type BoardProcess } from '../lib/loyalty-debug';
import { formatDay } from '../lib/orgs';
import { refreshProps } from '../lib/refresh';
import type { ObjectInfo } from '../lib/soql';
import type { Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { useListKeys } from './Jobs';
import { JournalTrail } from './LoyaltyJournal';
import { By, Face, Pill, Ring, TypeIcon } from './LoyaltyLook';
import { MemberProfile } from './LoyaltyMember';
import { Bars, Overview } from './LoyaltyOverview';
import { useProcesses, type Processes } from './LoyaltyProcesses';
import { ProcessView, type OpenProcess } from './LoyaltyRules';
import { SetupTab } from './LoyaltySetup';
import { NoConnection, PageShell, Placeholder, RunError, ToolButton, useRemembered, PickHint, SHEETS, ScrollSheets, Pane } from './Page';
import { Badge, SearchField, Select, Tabs, ago } from './Panels';
import { GAP } from './Sidebar';
import { PANEL_WIDTH, RecordViewer, useRoomFor, type Viewing } from './RecordViewer';
import { fieldStyle, IconButton, Spinner, sheet, listRow } from './ui';

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'members', label: 'Members' },
  { key: 'transactions', label: 'Transactions' },
  { key: 'promotions', label: 'Promotions' },
  { key: 'checks', label: 'Checks' },
  { key: 'setup', label: 'Setup' },
] as const;
type Tab = (typeof TABS)[number]['key'];

/** What the tabs share: the org, the refresh count, and moving between them. */
export interface Ctx {
  org: Org;
  on: boolean;
  tick: number;
  busy: (on: boolean) => void;
  again: () => void;
  view: (id: string, object: string) => void;
  member: (id: string, number: string) => void;
  journal: (name: string) => void;
  /** Shows the failed transactions of the last 30 days. */
  failed: () => void;
  process: (open: OpenProcess) => void;
  /** Asks for the processes' steps, which take a while to read. */
  steps: () => void;
  /** The org's own transaction type field, if it has one. */
  kinds: Kinds;
  procs: Procs;
}
/** The program's processes: who switched them on comes first, their steps once the files are read. */
export interface Procs {
  list: BoardProcess[] | null;
  /** Why there's no list. */
  error: unknown;
  got: Processes;
}

const today = () => new Date().toLocaleDateString('en-CA');
/** A date and time, in this computer's time zone. The year only when it isn't this one. */
export const when = (iso: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};
/** The same, short enough for a list: the year stands in for the time once it's long ago. */
const small = (iso: string) => {
  const d = new Date(iso);
  const old = Date.now() - d.getTime() > 300 * 86_400_000;
  return d.toLocaleString(undefined, old ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
export const inWords = (status: string) => (status === 'ProcessingError' ? 'Processing error' : status);
const many = (n: number, max: number) => `${n.toLocaleString()}${n >= max ? '+' : ''}`;

/** What was read lately, in memory only: going back to something shows it at once. */
const KEPT = new Map<string, { answers: Answer[]; at: number; tick: number }>();
const KEEP = 100;
/** Older than this, it's read again behind what shows. */
const STALE = 30_000;

/** Runs queries together while the tab shows, again when they change or on refresh. A late answer to an older question is dropped. */
export function useRead({ org, on, tick, busy }: Pick<Ctx, 'org' | 'on' | 'tick' | 'busy'>, queries: string[] | null, wait = 0) {
  const { act } = useStore();
  const key = queries ? JSON.stringify([org.username, tick, queries]) : '';
  const [got, setGot] = useState<{ key: string; answers: Answer[] | null; error: unknown }>({ key: '', answers: null, error: null });
  const asked = useRef('');
  useEffect(() => {
    if (!on || !queries || asked.current === key) return;
    const keep = JSON.stringify([org.username, queries]);
    const kept = KEPT.get(keep);
    if (kept) {
      setGot({ key, answers: kept.answers, error: null });
      if (kept.tick === tick && Date.now() - kept.at < STALE) {
        asked.current = key;
        return;
      }
    }
    const timer = window.setTimeout(async () => {
      asked.current = key;
      busy(true);
      let next: typeof got;
      try {
        const r = await act.tool(org, cmd.query(org.target, queries[0], false, false), (b, target) => b.loyaltyRead(target, queries));
        const answers = r.result as Answer[];
        next = { key, answers, error: null };
        KEPT.delete(keep);
        if (!answers.some((a) => a.error)) KEPT.set(keep, { answers, at: Date.now(), tick });
        if (KEPT.size > KEEP) KEPT.delete(KEPT.keys().next().value!);
      } catch (error) {
        next = { key, answers: null, error };
      }
      busy(false);
      if (asked.current === key) setGot(next);
    }, wait);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, key]);
  const fresh = !!key && got.key === key;
  return { answers: key ? got.answers : null, error: fresh ? got.error : null, loading: !!key && !fresh, fresh };
}

export function LoyaltyView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Loyalty Cloud" org={null}>
        <NoConnection what="see its loyalty program" />
      </PageShell>
    );
  return <Loyalty key={active.username} visible={visible} org={active} />;
}

function Loyalty({ visible, org }: { visible: boolean; org: Org }) {
  const { t, mac } = useUi();
  const [prefs, savePrefs] = useRemembered<{ tab: Tab }>('mdivo-sf.loyalty', (raw) => {
    const tab = (raw as { tab?: unknown } | null)?.tab;
    return { tab: TABS.find((x) => x.key === tab)?.key ?? 'overview' };
  });
  const [tick, setTick] = useState(0);
  const [reading, setReading] = useState(0);
  const busy = useCallback((on: boolean) => setReading((n) => n + (on ? 1 : -1)), []);
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const seq = useRef(0);
  const shell = useRef<HTMLSpanElement>(null);
  const beside = useRoomFor(shell, 900 + PANEL_WIDTH, !!viewing);
  const [picked, setPicked] = useState<{ id: string; title: string } | null>(null);
  const [memberSearch, setMemberSearch] = useState('');
  const [filter, setFilter] = useState<JournalFilter>({ ...ANY_JOURNAL, days: '30' });
  const [stepsAsked, askSteps] = useState(false);
  const steps = useCallback(() => askSteps(true), []);
  /** The open process, and the tab Back goes to. */
  const [process, setProcess] = useState<(OpenProcess & { from: Tab }) | null>(null);
  const uses = (...tabs: Tab[]) => visible && tabs.includes(prefs.tab);
  const records = useRead({ org, on: uses('overview', 'transactions', 'promotions', 'setup'), tick, busy }, PROCESSES);
  const kinds = useKinds({ org, on: uses('members', 'transactions'), tick, busy });
  const unread = !!records.error || !!records.answers?.[0]?.error;
  // The steps come in files that take a while, so they're only read for who looks at them.
  const got = useProcesses({ org, on: uses('setup') || (visible && stepsAsked) || (visible && (!!process || (unread && !noLoyalty(records.error)))), tick, busy });
  const list = useMemo(() => board(records.error ? [] : records.answers, got.files), [records.answers, records.error, got.files]);
  const procs: Procs = { list, error: !list && unread ? (got.error ?? (noLoyalty(records.error) ? records.error : null)) : null, got };
  const shown = process && list?.find((p) => p.key === process.key);
  // A tab reads the org once it's opened, and keeps what it read.
  const opened = useRef(new Set<Tab>());
  opened.current.add(prefs.tab);

  const openTab = (tab: Tab) => {
    setProcess(null);
    savePrefs({ tab });
  };
  const ctx = (tab: Tab): Ctx => ({
    org,
    procs,
    steps,
    kinds,
    process: (open) => setProcess({ ...open, from: tab }),
    failed: () => {
      setFilter({ ...ANY_JOURNAL, status: 'failed', days: '30' });
      openTab('transactions');
    },
    on: visible && prefs.tab === tab,
    tick,
    busy,
    again: () => setTick((n) => n + 1),
    view: (id, object) => setViewing({ id, object, tooling: false, username: org.username, seq: ++seq.current }),
    member: (id, title) => {
      setPicked({ id, title });
      openTab('members');
    },
    journal: (search) => {
      setFilter({ ...ANY_JOURNAL, search });
      openTab('transactions');
    },
  });
  const panel = (tab: Tab, body: (c: Ctx) => ReactNode) =>
    opened.current.has(tab) && (
      <div role="tabpanel" aria-label={TABS.find((x) => x.key === tab)?.label} style={{ flex: '1 1 auto', minHeight: 0, display: prefs.tab === tab && !shown ? 'flex' : 'none', flexDirection: 'column' }}>
        {body(ctx(tab))}
      </div>
    );

  return (
    <PageShell
      visible={visible}
      title="Loyalty Cloud"
      org={org}
      bare
      inset={viewing && beside ? PANEL_WIDTH : 0}
      side={viewing && <RecordViewer org={org} start={viewing} overlay={!beside} onClose={() => setViewing(null)} />}
      right={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Tabs items={[...TABS]} value={prefs.tab} onChange={openTab} label="Loyalty Cloud" />
          <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Refresh this tab' })} onClick={() => setTick((n) => n + 1)} disabled={reading > 0} style={{ width: 28, height: 28, border: t.btnBorder, background: t.btnBg }}>
            {reading > 0 ? <Spinner size={14} /> : <RefreshCw size={15} strokeWidth={2} />}
          </IconButton>
        </div>
      }
    >
      <span ref={shell} hidden />
      {shown && <ProcessView key={shown.key} c={ctx(process!.from)} p={shown} open={process!} onBack={() => setProcess(null)} />}
      {panel('overview', (c) => <Overview c={c} />)}
      {panel('members', (c) => <Members c={c} search={memberSearch} onSearch={setMemberSearch} picked={picked} onPick={setPicked} />)}
      {panel('transactions', (c) => <Transactions c={c} filter={filter} onFilter={setFilter} />)}
      {panel('promotions', (c) => <Promotions c={c} />)}
      {panel('checks', (c) => <Checks c={c} />)}
      {panel('setup', (c) => <SetupTab c={c} />)}
    </PageShell>
  );
}

const scroll = { flex: '1 1 auto', minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 18, padding: '16px 18px 20px' } as const;

/** Why there's nothing to show: no Loyalty in this org, or the error itself. */
export function Failed({ error, org }: { error: unknown; org: Org }) {
  if (!noLoyalty(error)) return <RunError error={error} org={org} />;
  return <Placeholder>{org.name} has no Loyalty Management, or your user can’t see it. It needs the Loyalty Management license and one of its permission sets.</Placeholder>;
}

/** A plain table: names and dates on the left, `right` columns are numbers. */
export function Grid({ head, right = [], rows }: { head: string[]; right?: number[]; rows: { key: string; cells: ReactNode[]; onClick?: () => void; on?: boolean }[] }) {
  const { t } = useUi();
  const align = (i: number) => (right.includes(i) ? 'right' : 'left') as 'right' | 'left';
  return (
    <div style={{ overflowX: 'auto', margin: '0 -10px' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h} scope="col" style={{ padding: '7px 10px', borderBottom: `1px solid ${t.divider}`, textAlign: align(i), fontWeight: 500, color: t.text2, whiteSpace: 'nowrap' }}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, n) => (
            <tr key={r.key} className={r.onClick && !r.on ? 'od-row' : undefined} onClick={r.onClick} style={{ background: r.on ? t.codeBg : undefined }}>
              {r.cells.map((c, i) => (
                <td key={i} style={{ maxWidth: 260, padding: '6px 10px', borderBottom: n < rows.length - 1 ? `1px solid ${t.divider}` : 0, textAlign: align(i), whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontVariantNumeric: 'tabular-nums' }}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Link({ onClick, children, title }: { onClick: () => void; children: ReactNode; title?: string }) {
  const { t } = useUi();
  return (
    <button
      type="button"
      className="od-idlink"
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 'inherit', textAlign: 'left' }}
    >
      {children}
    </button>
  );
}

const StatusBadge = ({ status }: { status: string }) => (status ? <Badge tone={statusTone(status)}>{inWords(status)}</Badge> : null);

// ---------------------------------------------------------------------------

export interface Item {
  id: string;
  title: string;
  sub: string;
  status: string;
  icon: ReactNode;
  /** A moment, shown small on the right. */
  at?: string;
  /** What it moved, before the moment. */
  points?: ReactNode;
}

/** What a row of a list says. */
export function ItemBody({ r }: { r: Item }) {
  const { t } = useUi();
  return (
    <>
      {r.icon}
      <span style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <strong style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.title}</strong>
        <span style={{ fontSize: 12, color: t.text2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.sub}</span>
      </span>
      {r.points}
      <span style={{ flex: '0 0 auto', minWidth: r.points ? 102 : undefined, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', justifyContent: 'center', gap: 2 }}>
        {r.at && <time dateTime={r.at} title={new Date(r.at).toLocaleString()} style={{ fontSize: 11.5, lineHeight: '17px', color: t.text2, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{small(r.at)}</time>}
        {r.status !== 'Active' && r.status !== 'Processed' && <StatusBadge status={r.status} />}
      </span>
    </>
  );
}

const LIST = { min: 250, start: 340, max: 900 };
/** A list on the left that fills the panel beside it. Its edge can be dragged. */
function Split({ top, items, picked, onPick, label, error, org, loading, empty, note, children }: { top: ReactNode; items: Item[] | null; picked: string | null; onPick: (id: string) => void; label: string; error: unknown; org: Org; loading: boolean; empty: string; note: ReactNode; children: ReactNode }) {
  const { t } = useUi();
  const rows = useMemo(() => items ?? [], [items]);
  const { box, count, onKeyDown, onScroll } = useListKeys(rows, picked, onPick);
  const [size, setSize] = useRemembered('mdivo-sf.loyalty-list', (raw) => {
    const w = Number((raw as { width?: unknown } | null)?.width);
    return { width: w >= LIST.min && w <= LIST.max ? w : LIST.start };
  });
  const left = useRef<HTMLDivElement>(null);
  const resize = (to: number) => setSize({ width: Math.round(Math.min(LIST.max, Math.max(LIST.min, to))) });
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const from = { x: e.clientX, width: left.current!.offsetWidth };
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (m) => resize(from.width + m.clientX - from.x);
    el.onpointerup = el.onpointercancel = () => (el.onpointermove = null);
  };
  return (
    <div style={SHEETS}>
      <div ref={left} style={{ ...sheet(t), flex: `0 1 ${size.width}px`, minWidth: LIST.min }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 10px 0' }}>{top}</div>
        <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 6, minHeight: 31, boxSizing: 'border-box', padding: '6px 16px', borderBottom: `1px solid ${t.divider}`, fontSize: 12, color: t.text2 }}>
          {loading && <Spinner size={11} />}
          {loading ? 'Reading…' : note}
        </div>
        {error ? (
          <div style={{ padding: 8 }}>
            <Failed error={error} org={org} />
          </div>
        ) : items && !rows.length && !loading ? (
          <Placeholder>{empty}</Placeholder>
        ) : (
          <div ref={box} role="listbox" aria-label={label} tabIndex={0} onKeyDown={onKeyDown} onScroll={onScroll} style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: '6px 0', outline: 'none' }}>
            {rows.slice(0, count).map((r) => (
              <div key={r.id} data-id={r.id} role="option" aria-selected={r.id === picked} className={r.id === picked ? undefined : 'od-row'} onClick={() => onPick(r.id)} style={{ ...listRow(t, r.id === picked), display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px' }}>
                <ItemBody r={r} />
              </div>
            ))}
          </div>
        )}
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the list"
        aria-valuenow={size.width}
        aria-valuemin={LIST.min}
        aria-valuemax={LIST.max}
        tabIndex={0}
        title="Drag to resize. Double-click for the usual width."
        onPointerDown={drag}
        onDoubleClick={() => resize(LIST.start)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          resize(size.width + (e.key === 'ArrowRight' ? 20 : -20));
        }}
        style={{ flex: '0 0 auto', width: GAP, margin: `0 -${GAP}px`, display: 'grid', placeItems: 'center', cursor: 'col-resize', touchAction: 'none' }}
      >
        <span aria-hidden style={{ width: 4, height: 32, borderRadius: 2, background: t.text2, opacity: 0.55 }} />
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0', minWidth: 320 }}>{children}</div>
    </div>
  );
}

const person = (r: Row) => str(r, 'Contact.Name') || str(r, 'Account.Name');

function Members({ c, search, onSearch, picked, onPick }: { c: Ctx; search: string; onSearch: (v: string) => void; picked: { id: string; title: string } | null; onPick: (p: { id: string; title: string }) => void }) {
  const list = useRead(c, [membersQuery(search)], search ? 450 : 0);
  const answer = list.answers?.[0];
  const rows = answer?.records;
  const items = useMemo(() => rows?.map((r) => ({ id: str(r, 'Id'), title: person(r) || str(r, 'MembershipNumber'), sub: [person(r) && str(r, 'MembershipNumber'), str(r, 'LastActivityDate') && `active ${ago(str(r, 'LastActivityDate'))}`].filter(Boolean).join(' · ') || 'No activity yet', status: str(r, 'MemberStatus'), icon: <Face name={person(r) || str(r, 'MembershipNumber')} size={36} /> })) ?? null, [rows]);
  return (
    <Split
      top={<SearchField value={search} onChange={onSearch} placeholder="Number, name or email" label="Search members" width="100%" />}
      items={items}
      picked={picked?.id ?? null}
      onPick={(id) => onPick({ id, title: items?.find((i) => i.id === id)?.title ?? '' })}
      label="Members"
      error={list.error}
      org={c.org}
      loading={list.loading}
      empty={search ? 'No members match.' : 'No members yet.'}
      note={items ? `${many(items.length, MEMBERS_MAX)} ${items.length === 1 ? 'member' : 'members'}, last active first` : ''}
    >
      {picked ? <MemberProfile key={picked.id} c={c} id={picked.id} title={picked.title} row={rows?.find((r) => str(r, 'Id') === picked.id)} /> : <PickHint title="Pick a member">You’ll see their profile, tier, points and transactions.</PickHint>}
    </Split>
  );
}

function Journals({ c, rows }: { c: Ctx; rows: Row[] }) {
  return (
    <Grid
      head={['Transaction', 'Type', 'Date', 'Status', 'Member']}
      rows={rows.map((r) => ({
        key: str(r, 'Id'),
        cells: [
          <Link onClick={() => c.journal(str(r, 'Id'))}>{str(r, 'Name')}</Link>,
          [str(r, 'JournalType.Name'), str(r, 'JournalSubType.Name')].filter(Boolean).join(' · '),
          when(str(r, 'ActivityDate')),
          <StatusBadge status={str(r, 'Status')} />,
          str(r, 'Member.Name') && <Link onClick={() => c.member(str(r, 'MemberId'), str(r, 'Member.Name'))}>{str(r, 'Member.Name')}</Link>,
        ],
      }))}
    />
  );
}

// ---------------------------------------------------------------------------

const DAYS = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: 'all', label: 'Any time' },
  { value: 'day', label: 'On one day…' },
] as const;

type Kinds = { path: string; values: string[] } | null;
/** The org's transaction type field and its values, if it has one. */
function useKinds(c: Pick<Ctx, 'org' | 'on' | 'tick' | 'busy'>): Kinds {
  const { act } = useStore();
  const [field, setField] = useState<ReturnType<typeof kindField>>(null);
  const asked = useRef(-1);
  useEffect(() => {
    if (!c.on || asked.current === c.tick) return;
    asked.current = c.tick;
    // Without it there's one filter less, which isn't worth an error.
    act.tool(c.org, '', (b, target) => b.sobjectDescribe(target, 'TransactionJournal', false), true).then((r) => setField(kindField((r.result as ObjectInfo).fields)), () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.on, c.tick]);
  const inUse = useRead(c, field && !field.values.length ? [kindsQuery(field.path)] : null);
  const values = field?.values.length ? field.values : (inUse.answers?.[0]?.records ?? []).map((r) => str(r, 'label'));
  return field && values.length ? { path: field.path, values } : null;
}

/** What narrows a list of transactions, besides its search field. */
export function JournalFilters({ c, filter, onFilter }: { c: Ctx; filter: JournalFilter; onFilter: (f: JournalFilter) => void }) {
  const { t } = useUi();
  const [types, subtypes] = (useRead(c, TYPES).answers ?? []).map((a) => a.records ?? []);
  const set = (patch: Partial<JournalFilter>) => onFilter({ ...filter, ...patch });
  const under = (subtypes ?? []).filter((r) => !filter.type || str(r, 'JournalTypeId') === filter.type);
  return (
    <>
      <Select<JournalFilter['status']> label="Status" value={filter.status} onChange={(status) => set({ status })} options={[{ value: 'all', label: 'Any status' }, { value: 'failed', label: 'All failed' }, ...JOURNAL_STATUSES.map((v) => ({ value: v, label: inWords(v) }))]} />
      <Select<JournalFilter['days']> label="Period" value={filter.days} onChange={(days) => set({ days, day: days === 'day' ? filter.day || today() : '' })} options={[...DAYS]} plain />
      <Select label="Type" value={filter.type} onChange={(type) => set({ type, subtype: '' })} options={[{ value: '', label: 'Any type' }, ...(types ?? []).map((r) => ({ value: str(r, 'Id'), label: str(r, 'Name') }))]} />
      <Select label="Subtype" value={filter.subtype} onChange={(subtype) => set({ subtype })} options={[{ value: '', label: 'Any subtype' }, ...under.map((r) => ({ value: str(r, 'Id'), label: str(r, 'Name'), group: filter.type ? undefined : str(r, 'JournalType.Name') || undefined }))]} />
      {c.kinds && <Select label="Transaction type" value={filter.kind} onChange={(kind) => set({ kind })} options={[{ value: '', label: 'Any transaction type' }, ...c.kinds.values.map((v) => ({ value: v, label: v }))]} />}
      {filter.days === 'day' && <input type="date" aria-label="The day" value={filter.day} onChange={(e) => set({ day: e.target.value })} style={{ ...fieldStyle(t), width: '100%', minWidth: 0, fontSize: 12.5 }} />}
    </>
  );
}
export const journalTitle = (r: Row) => [str(r, 'JournalType.Name'), str(r, 'JournalSubType.Name')].filter(Boolean).join(' · ') || str(r, 'Name');
/** “60 transactions, newest first”, and a way back when filters are on. */
export function JournalCount({ n, narrowed, onClear }: { n: number; narrowed: boolean; onClear: () => void }) {
  return (
    <>
      {`${many(n, JOURNALS_MAX)} ${n === 1 ? 'transaction' : 'transactions'}, newest first`}
      {narrowed && <span style={{ marginLeft: 'auto' }}><Link onClick={onClear}>Clear filters</Link></span>}
    </>
  );
}
const MONTH: JournalFilter = { ...ANY_JOURNAL, days: '30' };

function Transactions({ c, filter, onFilter }: { c: Ctx; filter: JournalFilter; onFilter: (f: JournalFilter) => void }) {
  const list = useRead(c, [journalsQuery(filter, c.kinds?.path)], filter.search ? 300 : 0);
  const rows = list.answers?.[0]?.records;
  const [picked, setPicked] = useState<string | null>(null);
  const items = useMemo(() => rows?.map((r) => ({ id: str(r, 'Id'), title: journalTitle(r), sub: [str(r, 'Member.Name'), str(r, 'Name')].filter(Boolean).join(' · '), at: str(r, 'ActivityDate'), status: str(r, 'Status'), icon: <TypeIcon type={str(r, 'JournalType.Name')} size={34} /> })) ?? null, [rows]);
  // One result, like a transaction opened from a member, is the one being looked for.
  const only = list.fresh && items?.length === 1 ? items[0].id : null;
  const id = items?.some((i) => i.id === picked) ? picked : only;
  const row = rows?.find((r) => str(r, 'Id') === id);
  return (
    <Split
      top={
        <>
          <SearchField value={filter.search} onChange={(search) => onFilter({ ...filter, search })} placeholder="Name, external or member number" label="Search transactions" width="100%" />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 6 }}>
            <JournalFilters c={c} filter={filter} onFilter={onFilter} />
          </div>
        </>
      }
      items={items}
      picked={id}
      onPick={setPicked}
      label="Transactions"
      error={list.error}
      org={c.org}
      loading={list.loading}
      empty="No transactions match."
      note={items && <JournalCount n={items.length} narrowed={JSON.stringify(filter) !== JSON.stringify(MONTH)} onClear={() => onFilter(MONTH)} />}
    >
      {row ? <JournalTrail key={id} c={c} row={row} /> : <PickHint title="Pick a transaction">You’ll see its way from the request through the rules to its points, and where it stopped.</PickHint>}
    </Split>
  );
}

// ---------------------------------------------------------------------------

function Promotions({ c }: { c: Ctx }) {
  const { t, tone } = useUi();
  const [show, setShow] = useState('all');
  const { answers, error, loading } = useRead(c, [PROMOTIONS]);
  const [search, setSearch] = useState('');
  if (error)
    return (
      <Pane>
        <Failed error={error} org={c.org} />
      </Pane>
    );
  const all = answers?.[0]?.records;
  if (!all?.length)
    return (
      <Pane>
        <Placeholder>{all ? 'No promotions yet.' : loading ? 'Reading the promotions…' : ''}</Placeholder>
      </Pane>
    );
  const day = today();
  const named = all.map((r) => ({ r, state: promotionState(r, day) }));
  const rows = named.filter(({ r, state }) => (show === 'all' || state.label === show) && str(r, 'Name').toLowerCase().includes(search.trim().toLowerCase()));
  const line = timeline(day);
  const COLUMNS = 'minmax(150px, 260px) minmax(160px, 1fr) minmax(0, 210px)';
  return (
    <Pane>
      <div style={{ ...scroll, gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <Tabs label="Which promotions" value={show} onChange={setShow} items={[{ key: 'all', label: 'All', count: all.length }, ...['Running', 'Not started', 'Ended', 'Off'].map((label) => ({ key: label, label, count: named.filter((x) => x.state.label === label).length }))]} />
          <SearchField value={search} onChange={setSearch} placeholder="Search promotions" width={220} />
        </div>
        {rows.length ? (
          <div>
            <div aria-hidden style={{ display: 'grid', gridTemplateColumns: COLUMNS, gap: 14, padding: '0 8px 6px', fontSize: 11.5, color: t.text2 }}>
              <span />
              <span style={{ display: 'flex', justifyContent: 'space-between' }}><span>{formatDay(line.from)}</span><strong style={{ fontWeight: 600, color: t.text }}>Today</strong><span>{formatDay(line.to)}</span></span>
              <span />
            </div>
            {rows.map(({ r, state }) => {
              const bar = line.bar(r);
              const dates = `${formatDay(str(r, 'StartDate')) || 'No start'} to ${formatDay(str(r, 'EndDate')) || 'no end'}`;
              const name = str(r, 'Name');
              const rules = (c.procs.list ?? []).flatMap((p) => p.rules.filter((x) => x.promotion && x.promotion === name).map((x) => ({ p, x })));
              return (
                <div key={str(r, 'Id')} className="od-row" style={{ display: 'grid', gridTemplateColumns: COLUMNS, alignItems: 'center', gap: 14, padding: '10px 8px', borderTop: `1px solid ${t.divider}`, fontSize: 12.5 }}>
                  <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                    <Link onClick={() => c.view(str(r, 'Id'), 'Promotion')}><strong style={{ fontSize: 13, fontWeight: 600 }}>{name}</strong></Link>
                    <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 7 }}><Pill tone={state.tone}>{state.label}</Pill><span style={{ color: t.text2 }}>{str(r, 'LoyaltyPromotionType')}</span></span>
                  </span>
                  <span role="img" aria-label={dates} title={dates} style={{ position: 'relative', height: 26 }}>
                    <span style={{ position: 'absolute', left: 0, right: 0, top: 12, height: 2, background: t.divider }} />
                    {bar && <span style={{ position: 'absolute', left: `${bar.start * 100}%`, width: `max(6px, ${(bar.end - bar.start) * 100}%)`, top: 7, height: 12, borderRadius: bar.open ? '6px 0 0 6px' : 6, background: state.label === 'Off' ? 'transparent' : tone(state.tone)[2], border: `1.5px ${state.label === 'Off' ? 'dashed' : 'solid'} ${tone(state.tone)[2]}`, boxSizing: 'border-box' }} />}
                    <span style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 2, marginLeft: -1, background: t.text, opacity: 0.55 }} />
                  </span>
                  <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                    <By who={{ verb: 'Changed by', by: str(r, 'LastModifiedBy.Name') || 'someone', at: str(r, 'LastModifiedDate') }} size={18} />
                    {rules.map(({ p, x }) => <Link key={`${p.key} ${x.name}`} title={`In ${p.name}`} onClick={() => c.process({ key: p.key, rule: x.name })}>Rule: {x.name}{x.status !== 'Active' && ` (${x.status.toLowerCase()})`}</Link>)}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <Placeholder>No promotions match.</Placeholder>
        )}
      </div>
    </Pane>
  );
}

// ---------------------------------------------------------------------------

/** Failed or stuck transactions a check lists. */
const LISTED = 20;

function Checks({ c }: { c: Ctx }) {
  const { t, tone } = useUi();
  const { act } = useStore();
  const { answers, error, fresh } = useRead(c, CHECKS);
  const [failed, pending, unposted, accounts] = answers ?? [];
  const rows = fresh ? accounts?.records : undefined;
  const sums = useRead(c, useMemo(() => (rows?.length ? ledgerSums(rows) : null), [rows]));
  if (error)
    return (
      <Pane>
        <Failed error={error} org={c.org} />
      </Pane>
    );
  const result = rows && (!rows.length || (sums.fresh && (sums.answers || sums.error))) ? compareBalances(rows, sums.error ? [{ error: { message: '', name: null } }] : (sums.answers ?? [])) : null;
  const open = (q: string) => (
    <ToolButton Icon={ExternalLink} onClick={() => act.openQuery(q, false)}>
      Open in Query
    </ToolButton>
  );
  const list = (a: Answer | undefined) =>
    a?.records ? (
      <>
        <Journals c={c} rows={a.records.slice(0, LISTED)} />
        {a.records.length > LISTED && <span style={{ fontSize: 12, color: t.text2 }}>The {LISTED} newest of {many(a.records.length, CHECK_MAX)}. Open in Query shows more.</span>}
      </>
    ) : null;
  const n = (a: Answer | undefined) => a?.records?.length;
  const states = [result ? (result.skipped && !result.checked ? null : result.off.length) : null, n(failed) ?? null, n(pending) ?? null];
  const passed = states.filter((x) => x === 0).length;
  const unpostedTotal = (unposted?.records ?? []).reduce((x, r) => x + num(r, 'n'), 0);
  return (
    <ScrollSheets>
      <div style={{ ...sheet(t), flex: '0 0 auto' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px 26px', padding: '16px 20px' }}>
          <Ring share={passed / states.length} size={72} width={7} tone={passed === states.length ? 'green' : 'amber'} label={`${passed} of ${states.length} checks are fine`}>
            <strong style={{ fontSize: 17, fontWeight: 650 }}>{passed}/{states.length}</strong>
          </Ring>
          {(['Balances off', 'Failed', 'Stuck'] as const).map((label, i) => (
            <span key={label} style={{ display: 'flex', flexDirection: 'column' }}>
              <strong style={{ fontSize: 20, fontWeight: 650, color: states[i] ? tone(i === 2 ? 'amber' : 'red')[1] : undefined }}>{states[i] === null ? '–' : many(states[i]!, i ? CHECK_MAX : ACCOUNTS_MAX)}</strong>
              <span style={{ fontSize: 12, color: t.text2 }}>{label}</span>
            </span>
          ))}
        </div>
      </div>
      <Check
        title="Balances against the ledger"
        help="Adds up each member’s ledger and compares it with the balance on their account, for spendable points. Points earned or spent during the check can show here, so refresh before you act on one."
        state={result ? (result.skipped && !result.checked ? 'unknown' : result.off.length) : accounts?.error || sums.error ? 'unknown' : null}
        good={result ? `${result.checked.toLocaleString()} ${result.checked === 1 ? 'account matches' : 'accounts match'}${(rows?.length ?? 0) >= ACCOUNTS_MAX ? ', the most recently changed ones' : ''}` : ''}
        bad={result ? `${result.off.length} of ${result.checked.toLocaleString()} accounts differ${(rows?.length ?? 0) >= ACCOUNTS_MAX ? ', among the most recently changed' : ''}` : ''}
        error={accounts?.error?.message ?? (result && result.skipped && !result.checked ? 'The ledger totals couldn’t be read.' : undefined)}
      >
        {result && (
          <Grid
            head={['Member', 'Currency', 'Balance', 'Ledger', 'Difference']}
            right={[2, 3, 4]}
            rows={result.off.map((b) => ({ key: b.id, cells: [<Link onClick={() => c.member(b.member, b.number)}>{b.number}</Link>, b.currency, points(b.balance), points(b.ledger), <strong style={{ fontWeight: 600 }}>{points(b.balance - b.ledger)}</strong>] }))}
          />
        )}
      </Check>
      <Check title="Failed transactions" help="Transactions in Error or Processing error, newest first." state={failed?.error ? 'unknown' : (n(failed) ?? null)} good="None have failed" bad={`${many(n(failed) ?? 0, CHECK_MAX)} failed`} error={failed?.error?.message} action={open(CHECKS[0])}>
        {list(failed)}
      </Check>
      <Check title="Stuck in Pending" help="Transactions still Pending more than a day after they were created. Their points haven’t moved." state={pending?.error ? 'unknown' : (n(pending) ?? null)} good="None are stuck" bad={`${many(n(pending) ?? 0, CHECK_MAX)} stuck`} error={pending?.error?.message} action={open(CHECKS[1])}>
        {list(pending)}
      </Check>
      <Check
        title="Processed without moving points"
        help="Processed in the last 30 days, but with no ledger entry. That’s normal for types that only group others, like a parent transaction, and worth a look for accruals and redemptions."
        state={unposted?.error ? 'unknown' : unposted ? unpostedTotal : null}
        good="None"
        bad={`${unpostedTotal.toLocaleString()} without a ledger entry`}
        error={unposted?.error?.message}
        soft
      >
        {unposted?.records && <Bars rows={unposted.records} />}
      </Check>
      <span style={{ flex: '0 0 auto', padding: '4px 18px', fontSize: 12, color: t.text2 }}>These checks only read. Nothing in the org is changed.</span>
    </ScrollSheets>
  );
}

/** One check: how many problems it found, 'unknown' when it couldn't run, null while it runs. `soft` findings may be fine. */
function Check({ title, help, state, good, bad, error, action, soft, children }: { title: string; help: string; state: number | 'unknown' | null; good: string; bad: string; error?: string; action?: ReactNode; soft?: boolean; children?: ReactNode }) {
  const { t, tone } = useUi();
  const found = typeof state === 'number' && state > 0;
  const color = state === null ? t.text2 : state === 0 ? tone('green')[1] : tone(state === 'unknown' || soft ? 'amber' : 'red')[1];
  const Icon = state === 0 ? CircleCheck : TriangleAlert;
  return (
    <section aria-label={title} style={{ ...sheet(t), flex: '0 0 auto', gap: 10, padding: '14px 18px' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <span aria-hidden style={{ display: 'inline-flex', width: 17, marginTop: 1, color }}>
          {state === null ? <Spinner size={14} /> : <Icon size={17} strokeWidth={2} />}
        </span>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 8px' }}>
            <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>{title}</h3>
            <span style={{ fontSize: 12.5, fontWeight: 500, color }}>{state === null ? 'Checking…' : state === 'unknown' ? 'Couldn’t check' : found ? bad : good}</span>
          </div>
          <span style={{ maxWidth: 640, fontSize: 12, lineHeight: 1.45, color: t.text2 }}>{error ?? help}</span>
        </div>
        {found && action}
      </div>
      {found && children}
    </section>
  );
}
