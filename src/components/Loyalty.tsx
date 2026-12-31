// The Loyalty Cloud page: the program at a glance, members with their points and activity,
// transaction journals with everything that belongs to them, promotions, and checks
// that find what went wrong. It only reads the org (src/lib/loyalty.ts).

import { CircleCheck, ExternalLink, FileText, RefreshCw, TriangleAlert, UserRound } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ACCOUNTS_MAX,
  CHECK_MAX,
  CHECKS,
  compareBalances,
  DETAIL_MAX,
  family,
  get,
  JOURNAL_STATUSES,
  JOURNALS_MAX,
  journalQueries,
  journalsQuery,
  ledgerSums,
  MEMBERS_MAX,
  memberQueries,
  membersQuery,
  noLoyalty,
  num,
  OVERVIEW,
  points,
  PROMOTIONS,
  promotionState,
  statusTone,
  str,
  type Answer,
  type JournalFilter,
  type Row,
} from '../lib/loyalty';
import { formatDay } from '../lib/orgs';
import { refreshProps } from '../lib/refresh';
import type { Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { useListKeys } from './Jobs';
import { SetupTab } from './LoyaltySetup';
import { ErrorAlert, NoConnection, PageShell, Placeholder, RunError, ToolButton, useRemembered, PickHint, SHEETS, ScrollSheets, Pane } from './Page';
import { Badge, Meter, SearchField, Section, Select, StatCard, Tabs, ago, StatRow } from './Panels';
import { PANEL_WIDTH, RecordViewer, useRoomFor, type Viewing } from './RecordViewer';
import { IconButton, Spinner, sheet, listRow } from './ui';
import { GAP } from './Sidebar';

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
}

const today = () => new Date().toLocaleDateString('en-CA');
/** A date and time, in this computer's time zone. The year only when it isn't this one. */
const when = (iso: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};
const inWords = (status: string) => (status === 'ProcessingError' ? 'Processing error' : status);
const many = (n: number, max: number) => `${n.toLocaleString()}${n >= max ? '+' : ''}`;

/** Runs queries together while the tab shows, again when they change or on refresh. A late answer to an older question is dropped. */
export function useRead({ org, on, tick, busy }: Pick<Ctx, 'org' | 'on' | 'tick' | 'busy'>, queries: string[] | null, wait = 0) {
  const { act } = useStore();
  const key = queries ? JSON.stringify([org.username, tick, queries]) : '';
  const [got, setGot] = useState<{ key: string; answers: Answer[] | null; error: unknown }>({ key: '', answers: null, error: null });
  const asked = useRef('');
  useEffect(() => {
    if (!on || !queries || asked.current === key) return;
    const timer = window.setTimeout(async () => {
      asked.current = key;
      busy(true);
      let next: typeof got;
      try {
        const r = await act.tool(org, cmd.query(org.target, queries[0], false, false), (b, target) => b.loyaltyRead(target, queries));
        next = { key, answers: r.result as Answer[], error: null };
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
  const [filter, setFilter] = useState<JournalFilter>({ search: '', status: 'all', days: '30' });
  // A tab reads the org once it's opened, and keeps what it read.
  const opened = useRef(new Set<Tab>());
  opened.current.add(prefs.tab);

  const ctx = (tab: Tab): Ctx => ({
    org,
    on: visible && prefs.tab === tab,
    tick,
    busy,
    again: () => setTick((n) => n + 1),
    view: (id, object) => setViewing({ id, object, tooling: false, username: org.username, seq: ++seq.current }),
    member: (id, title) => {
      setPicked({ id, title });
      savePrefs({ tab: 'members' });
    },
    journal: (search) => {
      setFilter({ search, status: 'all', days: 'all' });
      savePrefs({ tab: 'transactions' });
    },
  });
  const panel = (tab: Tab, body: (c: Ctx) => ReactNode) =>
    opened.current.has(tab) && (
      <div role="tabpanel" aria-label={TABS.find((x) => x.key === tab)?.label} style={{ flex: '1 1 auto', minHeight: 0, display: prefs.tab === tab ? 'flex' : 'none', flexDirection: 'column' }}>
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
          <Tabs items={[...TABS]} value={prefs.tab} onChange={(tab) => savePrefs({ tab })} label="Loyalty Cloud" />
          <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Refresh this tab' })} onClick={() => setTick((n) => n + 1)} disabled={reading > 0} style={{ width: 28, height: 28, border: t.btnBorder, background: t.btnBg }}>
            {reading > 0 ? <Spinner size={14} /> : <RefreshCw size={15} strokeWidth={2} />}
          </IconButton>
        </div>
      }
    >
      <span ref={shell} hidden />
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

/** One answer of several, or its own error. `panel` gives it a panel of its own. */
function Part({ title, aside, answer, empty, panel, children }: { panel?: boolean; title: string; aside?: ReactNode; answer: Answer | undefined; empty: string; children: (rows: Row[]) => ReactNode }) {
  const { t } = useUi();
  const body = (
    <Section title={title} aside={aside}>
      {answer?.error ? <ErrorAlert>{answer.error.message}</ErrorAlert> : answer?.records?.length ? children(answer.records) : <span style={{ fontSize: 12.5, color: t.text2 }}>{answer ? empty : 'Reading…'}</span>}
    </Section>
  );
  return panel ? <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}>{body}</div> : body;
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

function Overview({ c }: { c: Ctx }) {
  const { t } = useUi();
  const { answers, error } = useRead(c, OVERVIEW);
  if (error)
    return (
      <Pane>
        <Failed error={error} org={c.org} />
      </Pane>
    );
  const [programs, members, currencies, tiers, journals] = answers ?? [];
  if (programs?.error && noLoyalty(programs.error))
    return (
      <Pane>
        <Failed error={programs.error} org={c.org} />
      </Pane>
    );
  const total = (a: Answer | undefined) => (a?.records ?? []).reduce((n, r) => n + num(r, 'n'), 0);
  const count = (a: Answer | undefined, want: (status: string) => boolean) => (a?.records ?? []).filter((r) => want(str(r, 'label'))).reduce((n, r) => n + num(r, 'n'), 0);
  const shown = (a: Answer | undefined, n: number) => (a?.records ? n.toLocaleString() : '–');
  const failed = count(journals, (s) => /Error/.test(s));
  return (
    <ScrollSheets>
      <StatRow>
        <StatCard label="Members" value={shown(members, total(members))} sub={members?.records ? `${count(members, (s) => s === 'Active').toLocaleString()} active` : ' '} />
        <StatCard label="Transactions" value={shown(journals, total(journals))} sub="Created in the last 30 days" />
        <StatCard label="Pending" value={shown(journals, count(journals, (s) => s === 'Pending'))} tone={count(journals, (s) => s === 'Pending') ? 'amber' : undefined} sub="In the last 30 days" />
        <StatCard label="Failed" value={shown(journals, failed)} tone={failed ? 'red' : undefined} sub="In the last 30 days" />
      </StatRow>
      <Part panel title="Points" aside="All members together" answer={currencies} empty="No member has a points balance yet.">
        {(rows) => (
          <Grid
            head={['Currency', 'Members', 'Balance', 'Accrued', 'Redeemed', 'Expired']}
            right={[1, 2, 3, 4, 5]}
            rows={rows.map((r) => ({ key: str(r, 'label'), cells: [<strong style={{ fontWeight: 600 }}>{str(r, 'label')}</strong>, num(r, 'n').toLocaleString(), points(num(r, 'balance')), points(num(r, 'accrued')), points(num(r, 'redeemed')), points(num(r, 'expired'))] }))}
          />
        )}
      </Part>
      <div style={{ flex: '0 0 auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: GAP }}>
        <Part panel title="Members by tier" answer={tiers} empty="No member has a tier.">
          {(rows) => <Bars rows={rows} />}
        </Part>
        <Part panel title="Transactions by status" aside="Last 30 days" answer={journals} empty="None in the last 30 days.">
          {(rows) => <Bars rows={rows} />}
        </Part>
        <Part panel title="Programs" answer={programs} empty="No loyalty program yet.">
          {(rows) => (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
              {rows.map((r) => (
                <div key={str(r, 'Id')} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Link onClick={() => c.view(str(r, 'Id'), 'LoyaltyProgram')}>{str(r, 'Name')}</Link>
                  <StatusBadge status={str(r, 'Status')} />
                  {get(r, 'IsPrimary') === true && <span style={{ fontSize: 12, color: t.text2 }}>Primary</span>}
                </div>
              ))}
            </div>
          )}
        </Part>
      </div>
    </ScrollSheets>
  );
}

/** Counts by name, the biggest first, as bars. */
function Bars({ rows }: { rows: Row[] }) {
  const { t } = useUi();
  const all = rows.reduce((n, r) => n + num(r, 'n'), 0);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 }}>
      {[...rows]
        .sort((a, b) => num(b, 'n') - num(a, 'n'))
        .map((r) => (
          <div key={str(r, 'label')} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 130px) minmax(0, 1fr) 70px', alignItems: 'center', gap: 10 }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{inWords(str(r, 'label')) || 'None'}</span>
            <Meter value={num(r, 'n') / all} tone="accent" />
            <span style={{ textAlign: 'right', color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{num(r, 'n').toLocaleString()}</span>
          </div>
        ))}
    </div>
  );
}

// ---------------------------------------------------------------------------

interface Item {
  id: string;
  title: string;
  sub: string;
  status: string;
}

/** A list on the left that fills the panel beside it. */
function Split({ top, items, picked, onPick, label, error, org, loading, empty, note, children }: { top: ReactNode; items: Item[] | null; picked: string | null; onPick: (id: string) => void; label: string; error: unknown; org: Org; loading: boolean; empty: string; note: string; children: ReactNode }) {
  const { t } = useUi();
  const rows = useMemo(() => items ?? [], [items]);
  const { box, count, onKeyDown, onScroll } = useListKeys(rows, picked, onPick);
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '0 1 340px', minWidth: 250 }}>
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
                <span style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <strong style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.title}</strong>
                  <span style={{ fontSize: 12, color: t.text2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.sub}</span>
                </span>
                <StatusBadge status={r.status} />
              </div>
            ))}
          </div>
        )}
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>{children}</div>
    </div>
  );
}

const person = (r: Row) => str(r, 'Contact.Name') || str(r, 'Account.Name');

function Members({ c, search, onSearch, picked, onPick }: { c: Ctx; search: string; onSearch: (v: string) => void; picked: { id: string; title: string } | null; onPick: (p: { id: string; title: string }) => void }) {
  const list = useRead(c, [membersQuery(search)], search ? 450 : 0);
  const answer = list.answers?.[0];
  const rows = answer?.records;
  const items = useMemo(() => rows?.map((r) => ({ id: str(r, 'Id'), title: person(r) || str(r, 'MembershipNumber'), sub: [person(r) && str(r, 'MembershipNumber'), str(r, 'LastActivityDate') && `active ${ago(str(r, 'LastActivityDate'))}`].filter(Boolean).join(' · ') || 'No activity yet', status: str(r, 'MemberStatus') })) ?? null, [rows]);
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
      {picked ? <MemberDetail key={picked.id} c={c} id={picked.id} title={picked.title} row={rows?.find((r) => str(r, 'Id') === picked.id)} /> : <PickHint title="Pick a member">You’ll see their points, tier, ledger and transactions.</PickHint>}
    </Split>
  );
}

function DetailHead({ title, status, children }: { title: string; status: string; children?: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600, userSelect: 'text', WebkitUserSelect: 'text' }}>{title}</h2>
      <StatusBadge status={status} />
      <span style={{ flex: 1 }} />
      {children}
    </div>
  );
}

function MemberDetail({ c, id, title, row }: { c: Ctx; id: string; title: string; row: Row | undefined }) {
  const { t } = useUi();
  const { answers, error } = useRead(c, useMemo(() => memberQueries(id), [id]));
  const [balances, tiers, ledger, journals, sums] = answers ?? [];
  const spend = (balances?.records ?? []).filter((r) => str(r, 'LoyaltyProgramCurrency.CurrencyType') !== 'Qualifying');
  const check = sums && balances?.records ? compareBalances(spend, [sums], id) : null;
  const facts = [row && str(row, 'MembershipNumber'), row && str(row, 'Contact.Email'), row && str(row, 'Program.Name'), row && str(row, 'EnrollmentDate') && `joined ${formatDay(str(row, 'EnrollmentDate').slice(0, 10))}`].filter(Boolean).join(' · ');
  const head = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <DetailHead title={title} status={row ? str(row, 'MemberStatus') : ''}>
        <ToolButton Icon={FileText} onClick={() => c.view(id, 'LoyaltyProgramMember')}>
          All fields
        </ToolButton>
      </DetailHead>
      {facts && <span style={{ fontSize: 12.5, color: t.text2, userSelect: 'text', WebkitUserSelect: 'text' }}>{facts}</span>}
    </div>
  );
  if (error)
    return (
      <div style={scroll}>
        {head}
        <RunError error={error} org={c.org} onRetry={c.again} />
      </div>
    );
  return (
    <div style={scroll}>
      {head}
      {check?.off.map((b) => (
        <ErrorAlert key={b.id}>
          {b.currency}: the balance is {points(b.balance)}, but the ledger adds up to {points(b.ledger)}. That’s {points(Math.abs(b.balance - b.ledger))} {b.balance > b.ledger ? 'too many' : 'too few'} in the balance.
        </ErrorAlert>
      ))}
      <Part title="Points" aside={check && !check.off.length && check.checked ? 'The balance matches the ledger' : undefined} answer={balances} empty="No points account.">
        {(rows) => (
          <Grid
            head={['Currency', 'Balance', 'In escrow', 'Accrued', 'Redeemed', 'Expired']}
            right={[1, 2, 3, 4, 5]}
            rows={rows.map((r) => ({ key: str(r, 'Id'), cells: [str(r, 'LoyaltyProgramCurrency.Name'), <strong style={{ fontWeight: 600 }}>{points(num(r, 'PointsBalance'))}</strong>, points(num(r, 'EscrowPointsBalance')), points(num(r, 'TotalPointsAccrued')), points(num(r, 'TotalPointsRedeemed')), points(num(r, 'TotalPointsExpired'))] }))}
          />
        )}
      </Part>
      <Part title="Tiers" answer={tiers} empty="No tier.">
        {(rows) => (
          <Grid head={['Tier', 'Group', 'Since', 'Until']} rows={rows.map((r) => ({ key: str(r, 'Id'), cells: [str(r, 'LoyaltyTier.Name'), str(r, 'LoyaltyTierGroup.Name'), formatDay(str(r, 'EffectiveDate').slice(0, 10)), formatDay(str(r, 'TierExpirationDate').slice(0, 10)) || 'No end'] }))} />
        )}
      </Part>
      <Part title="Points ledger" aside={newest(ledger)} answer={ledger} empty="No points in or out yet.">
        {(rows) => <Ledger c={c} rows={rows} />}
      </Part>
      <Part title="Transactions" aside={newest(journals)} answer={journals} empty="No transactions.">
        {(rows) => <Journals c={c} rows={rows.map((row) => ({ row, depth: 0 }))} />}
      </Part>
    </div>
  );
}

const newest = (a: Answer | undefined) => ((a?.records?.length ?? 0) >= DETAIL_MAX ? `The newest ${DETAIL_MAX}` : undefined);

function Ledger({ c, rows }: { c: Ctx; rows: Row[] }) {
  const { tone } = useUi();
  const more = (e: string) => e === 'Credit' || e === 'DebitCancellation';
  return (
    <Grid
      head={['Date', 'Event', 'Points', 'Currency', 'Transaction', 'Expires']}
      right={[2]}
      rows={rows.map((r) => {
        const event = str(r, 'EventType');
        const sign = event === 'Transfer' ? '' : more(event) ? '+' : '−';
        return {
          key: str(r, 'Id'),
          cells: [
            when(str(r, 'ActivityDate')),
            event,
            <span style={{ fontWeight: 600, color: sign === '+' ? tone('green')[1] : sign ? tone('red')[1] : undefined }}>
              {sign}
              {points(num(r, 'Points'))}
            </span>,
            str(r, 'LoyaltyProgramCurrency.Name'),
            str(r, 'TransactionJournal.Name') && <Link onClick={() => c.journal(str(r, 'TransactionJournalId'))}>{str(r, 'TransactionJournal.Name')}</Link>,
            formatDay(str(r, 'ExpiryDate').slice(0, 10)),
          ],
        };
      })}
    />
  );
}

function Journals({ c, rows, current }: { c: Ctx; rows: { row: Row; depth: number }[]; current?: string }) {
  return (
    <Grid
      head={['Transaction', 'Type', 'Date', 'Status', 'Member']}
      rows={rows.map(({ row: r, depth }) => ({
        key: str(r, 'Id'),
        on: str(r, 'Id') === current,
        cells: [
          <span style={{ paddingLeft: depth * 16 }}>
            {depth > 0 && <span aria-hidden>↳ </span>}
            {str(r, 'Id') === current ? <strong style={{ fontWeight: 600 }}>{str(r, 'Name')}</strong> : <Link onClick={() => c.journal(str(r, 'Id'))}>{str(r, 'Name')}</Link>}
          </span>,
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
] as const;

function Transactions({ c, filter, onFilter }: { c: Ctx; filter: JournalFilter; onFilter: (f: JournalFilter) => void }) {
  const list = useRead(c, [journalsQuery(filter)], filter.search ? 450 : 0);
  const rows = list.answers?.[0]?.records;
  const [picked, setPicked] = useState<string | null>(null);
  const items = useMemo(() => rows?.map((r) => ({ id: str(r, 'Id'), title: [str(r, 'JournalType.Name'), str(r, 'JournalSubType.Name')].filter(Boolean).join(' · ') || str(r, 'Name'), sub: [str(r, 'Member.Name'), when(str(r, 'ActivityDate'))].filter(Boolean).join(' · '), status: str(r, 'Status') })) ?? null, [rows]);
  // One result, like a transaction opened from a member, is the one being looked for.
  const only = list.fresh && items?.length === 1 ? items[0].id : null;
  const id = items?.some((i) => i.id === picked) ? picked : only;
  const row = rows?.find((r) => str(r, 'Id') === id);
  return (
    <Split
      top={
        <>
          <SearchField value={filter.search} onChange={(search) => onFilter({ ...filter, search })} placeholder="Name, external or member number" label="Search transactions" width="100%" />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
            <Select<JournalFilter['status']> label="Status" value={filter.status} onChange={(status) => onFilter({ ...filter, status })} options={[{ value: 'all', label: 'Any status' }, ...JOURNAL_STATUSES.map((v) => ({ value: v, label: inWords(v) }))]} />
            <Select<JournalFilter['days']> label="Period" value={filter.days} onChange={(days) => onFilter({ ...filter, days })} options={[...DAYS]} plain />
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
      note={items ? `${many(items.length, JOURNALS_MAX)} ${items.length === 1 ? 'transaction' : 'transactions'}, newest first` : ''}
    >
      {row ? <JournalDetail key={id} c={c} row={row} /> : <PickHint title="Pick a transaction">You’ll see its parent, bonuses and reversals, and the points each one moved.</PickHint>}
    </Split>
  );
}

function JournalDetail({ c, row }: { c: Ctx; row: Row }) {
  const { t } = useUi();
  const id = str(row, 'Id');
  const parent = str(row, 'RelatedJournalId');
  const { answers, error } = useRead(c, useMemo(() => journalQueries(id, parent), [id, parent]));
  const [related, ledger] = answers ?? [];
  const amount = get(row, 'TransactionAmount');
  const facts = [[str(row, 'JournalType.Name'), str(row, 'JournalSubType.Name')].filter(Boolean).join(' · '), when(str(row, 'ActivityDate')), amount !== null && `amount ${points(Number(amount))}`, str(row, 'Partner.Name')].filter(Boolean).join(' · ');
  const head = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <DetailHead title={str(row, 'Name')} status={str(row, 'Status')}>
        {str(row, 'MemberId') && (
          <ToolButton Icon={UserRound} onClick={() => c.member(str(row, 'MemberId'), str(row, 'Member.Name'))}>
            Member
          </ToolButton>
        )}
        <ToolButton Icon={FileText} onClick={() => c.view(id, 'TransactionJournal')}>
          All fields
        </ToolButton>
      </DetailHead>
      <span style={{ fontSize: 12.5, color: t.text2 }}>{facts}</span>
    </div>
  );
  if (error)
    return (
      <div style={scroll}>
        {head}
        {str(row, 'ErrorDescription') && <ErrorAlert>{str(row, 'ErrorDescription')}</ErrorAlert>}
        <RunError error={error} org={c.org} onRetry={c.again} />
      </div>
    );
  return (
    <div style={scroll}>
      {head}
      {str(row, 'ErrorDescription') && <ErrorAlert>{str(row, 'ErrorDescription')}</ErrorAlert>}
      <Part title="Belongs together" aside="Parent, accruals, redemptions, bonuses and reversals" answer={related} empty="Nothing else.">
        {(rows) => <Journals c={c} rows={family(rows)} current={id} />}
      </Part>
      <Part title="Points moved" aside="By all of them" answer={ledger} empty="No points were moved.">
        {(rows) => <Ledger c={c} rows={rows} />}
      </Part>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Promotions({ c }: { c: Ctx }) {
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
  const rows = all.filter((r) => str(r, 'Name').toLowerCase().includes(search.trim().toLowerCase()));
  const day = today();
  return (
    <Pane>
      <div style={{ ...scroll, gap: 10 }}>
        <SearchField value={search} onChange={setSearch} placeholder="Search promotions" width={240} />
        {rows.length ? (
          <Grid
            head={['Promotion', 'State', 'Type', 'Starts', 'Ends', 'Program']}
            rows={rows.map((r) => {
              const state = promotionState(r, day);
              return {
                key: str(r, 'Id'),
                cells: [
                  <Link onClick={() => c.view(str(r, 'Id'), 'Promotion')}>{str(r, 'Name')}</Link>,
                  <Badge tone={state.tone}>{state.label}</Badge>,
                  str(r, 'LoyaltyPromotionType'),
                  formatDay(str(r, 'StartDate')),
                  formatDay(str(r, 'EndDate')) || 'No end',
                  str(r, 'LoyaltyProgram.Name'),
                ],
              };
            })}
          />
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
  const { t } = useUi();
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
        <Journals c={c} rows={a.records.slice(0, LISTED).map((row) => ({ row, depth: 0 }))} />
        {a.records.length > LISTED && <span style={{ fontSize: 12, color: t.text2 }}>The {LISTED} newest of {many(a.records.length, CHECK_MAX)}. Open in Query shows more.</span>}
      </>
    ) : null;
  const n = (a: Answer | undefined) => a?.records?.length;
  const unpostedTotal = (unposted?.records ?? []).reduce((x, r) => x + num(r, 'n'), 0);
  return (
    <ScrollSheets>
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
