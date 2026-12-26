// The Sales Cloud page: how the pipeline moved since a day, the deals and leads that
// need a look, the story of one deal, and how sales is set up. It only reads the org
// (src/lib/sales.ts).

import { CircleCheck, CircleDashed, ExternalLink, FileDown, RefreshCw, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { noLoyalty } from '../lib/loyalty';
import { parseDay, plural } from '../lib/orgs';
import { refreshProps } from '../lib/refresh';
import {
  CONTACTS, CURRENCIES, DEAL_ISSUES, dealIssues, dealIssuesFor, dealsQuery, full, historyQuery, LEAD_ISSUES, leadQueries, money, MOST, MOVES, QUARTERS, quarters, readDeals, readLeads, replay, SETUP, setupParts, STAGES, startOf, storyOf, storyQueries, sum,
  type Closing, type Deal, type DealIssue, type LeadIssue, type Move, type Part, type Period, type Replay, type Span,
} from '../lib/sales';
import type { ObjectInfo } from '../lib/soql';
import { errorText, type Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Grid, Link, useRead, type Ctx } from './Loyalty';
import { LinkButton, Loading } from './OrgInfoParts';
import { ErrorAlert, MenuButton, NoConnection, PageShell, Pane, Placeholder, RunError, saveItems, ScrollSheets, SHEETS, useRemembered, useTableExport } from './Page';
import { SearchField, Section, Select, StatCard, StatRow, Tabs } from './Panels';
import { cut } from './TaskParts';
import { CloseButton, IconButton, listRow, sheet, Spinner } from './ui';

const TABS = [
  { key: 'pipeline', label: 'Pipeline' },
  { key: 'deals', label: 'Deals' },
  { key: 'leads', label: 'Leads' },
  { key: 'setup', label: 'Setup' },
] as const;
type Tab = (typeof TABS)[number]['key'];
/** Rows drawn at once: more only slows the window. */
const SHOWN = 300;

export function SalesView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Sales Cloud" org={null}>
        <NoConnection what="see its pipeline" />
      </PageShell>
    );
  return <Sales key={active.username} visible={visible} org={active} />;
}

type Reader = Pick<Ctx, 'org' | 'on' | 'tick' | 'busy'>;

/** An object's fields, once a tab that needs them shows. */
function useInfo({ org, on, tick }: Reader, name: string) {
  const { act } = useStore();
  const [got, setGot] = useState<{ info: ObjectInfo | null; error: unknown }>({ info: null, error: null });
  const asked = useRef(-1);
  useEffect(() => {
    if (!on || asked.current === tick) return;
    asked.current = tick;
    act.describeObject(org, name, false).then(
      (info) => setGot({ info, error: null }),
      (error) => setGot((p) => ({ info: p.info, error })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, tick]);
  return got;
}

const missing = (e: unknown) => noLoyalty(e) || /NOT_FOUND|does not exist/i.test(`${(e as { name?: string } | null)?.name ?? ''} ${errorText(e)}`);
function Failed({ error, org, what }: { error: unknown; org: Org; what: string }) {
  return <Pane>{missing(error) ? <Placeholder>{org.name} has no {what}, or your user can’t see them.</Placeholder> : <RunError error={error} org={org} />}</Pane>;
}

const day = (iso: string) => {
  const d = parseDay(iso.slice(0, 10));
  return d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) : '';
};
const formats = (code: string) => {
  const make = (o: Intl.NumberFormatOptions) => {
    const f = new Intl.NumberFormat('en-US', code ? { style: 'currency', currency: code, ...o } : o);
    return (n: number) => f.format(n);
  };
  return { short: make({ notation: 'compact', maximumFractionDigits: 1 }), long: make({ maximumFractionDigits: 0 }) };
};
type Money = ReturnType<typeof formats>;

function Sales({ visible, org }: { visible: boolean; org: Org }) {
  const { act } = useStore();
  const { t, mac } = useUi();
  const [prefs, savePrefs] = useRemembered<{ tab: Tab; period: Period; closing: Closing; days: string }>('mdivo-sf.sales', (raw) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    return {
      tab: TABS.find((x) => x.key === r.tab)?.key ?? 'pipeline',
      period: (['7', '30', '90', 'quarter'] as const).find((x) => x === r.period) ?? '30',
      closing: (['this', 'next', 'any'] as const).find((x) => x === r.closing) ?? 'any',
      days: ['14', '30', '60', '90'].find((x) => x === r.days) ?? '30',
    };
  });
  const [tick, setTick] = useState(0);
  const [reading, setReading] = useState(0);
  const busy = useCallback((on: boolean) => setReading((n) => n + (on ? 1 : -1)), []);
  const [picked, setPicked] = useState<Deal | null>(null);
  const [owner, setOwner] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(([e]) => e.contentRect.width > 0 && setWide(e.contentRect.width >= 860));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  const { tab } = prefs;
  const reader = (on: boolean): Reader => ({ org, on: visible && on, tick, busy });

  // The Pipeline and Deals tabs share what they read.
  const forDeals = reader(tab === 'pipeline' || tab === 'deals');
  const deal = useInfo(forDeals, 'Opportunity');
  const now = useMemo(() => new Date(), [tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const basics = useRead(forDeals, [QUARTERS, STAGES]);
  const [thisQ, nextQ] = quarters(basics.answers?.[0], now);
  const from = startOf(prefs.period, thisQ, now);
  const many = !!deal.info?.fields.some((f) => f.name === 'CurrencyIsoCode');
  const main = useRead(forDeals, deal.info && basics.answers ? [dealsQuery(deal.info, from), historyQuery(from), CONTACTS, ...(many ? [CURRENCIES] : [])] : null);
  // While another time is read, the numbers stay those of the time they were read for.
  const read = useRef(from);
  if (main.fresh) read.current = from;
  const stages = basics.answers?.[1]?.records ?? [];
  const { deals, code } = useMemo(() => {
    const m = money(main.answers?.[3]);
    return { deals: main.answers?.[0]?.records ? readDeals(main.answers[0].records, m.rates, main.answers[2]) : null, code: m.code };
  }, [main.answers]);
  const cash = useMemo(() => formats(code), [code]);
  const owners = useMemo(() => [...new Set((deals ?? []).map((d) => d.owner).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [deals]);
  const mine = useMemo(() => (deals ?? []).filter((d) => !owner || d.owner === owner), [deals, owner]);
  const why = deal.error ?? basics.error ?? main.error ?? main.answers?.[0]?.error;

  const open = (id: string, name: string) => {
    act.toast(`Opening ${name} in ${org.name}`);
    act.tool(org, cmd.openRecord(org.target, id), (b, target) => b.orgOpen(target, 'record', false, id)).catch((e) => act.toast(`Couldn’t open ${name}: ${errorText(e)}`, 'error'));
  };
  const ownerPick = owners.length > 1 && <Select label="Owner" value={owners.includes(owner) ? owner : ''} onChange={setOwner} options={[{ value: '', label: 'Everyone' }, ...owners.map((o) => ({ value: o, label: o }))]} width={150} />;
  const notes = (
    <>
      {full(main.answers?.[0]) && <Note tone="amber">This org has more than {MOST.toLocaleString()} deals to read, so some are missing here and the totals are too low.</Note>}
      {main.answers?.[3]?.error && <Note tone="amber">Salesforce didn’t give the exchange rates, so amounts in different currencies are added as they are.</Note>}
    </>
  );
  const dealTab = tab === 'pipeline' || tab === 'deals';
  return (
    <PageShell
      visible={visible}
      title="Sales Cloud"
      org={org}
      bare
      right={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Tabs items={[...TABS]} value={tab} onChange={(x) => savePrefs({ tab: x })} label="Sales Cloud" />
          <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Refresh this tab' })} onClick={() => setTick((n) => n + 1)} disabled={reading > 0} style={{ width: 28, height: 28, border: t.btnBorder, background: t.btnBg }}>
            {reading > 0 ? <Spinner size={14} /> : <RefreshCw size={15} strokeWidth={2} />}
          </IconButton>
        </div>
      }
    >
      <div ref={box} style={{ height: 0 }} />
      {dealTab && !!why && <Failed error={why} org={org} what="opportunities" />}
      {dealTab && !why && !deals && <Pane><Placeholder>Reading the deals…</Placeholder></Pane>}
      {dealTab && !why && deals && (
        <div style={{ flex: '1 1 auto', minHeight: 0, display: 'flex' }}>
          {(wide || !picked) &&
            (tab === 'pipeline' ? (
              <Pipeline
                deals={mine} history={main.answers![1]} stages={stages} from={read.current} quarters={[thisQ, nextQ]} closing={prefs.closing} loading={main.loading} cash={cash} notes={notes} picked={picked?.id ?? ''} onPick={setPicked}
                controls={
                  <>
                    <Select plain label="Since" value={prefs.period} onChange={(period) => savePrefs({ period })} options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }, { value: 'quarter', label: 'Since the quarter began' }]} />
                    <Select label="Deals closing" value={prefs.closing} onChange={(closing) => savePrefs({ closing })} options={[{ value: 'any', label: 'Closing any time' }, { value: 'this', label: 'Closing this quarter' }, { value: 'next', label: 'Closing next quarter' }]} />
                    {ownerPick}
                  </>
                }
              />
            ) : (
              <Deals deals={mine} can={dealIssuesFor(deal.info!, main.answers![2])} days={prefs.days} onDays={(days) => savePrefs({ days })} now={now} cash={cash} notes={notes} picked={picked?.id ?? ''} onPick={setPicked} controls={ownerPick} />
            ))}
          {picked && <StoryPanel key={picked.id} c={reader(true)} deal={deals.find((d) => d.id === picked.id) ?? picked} info={deal.info} cash={cash} wide={wide} now={now} onOpen={open} onClose={() => setPicked(null)} />}
        </div>
      )}
      <Keep show={tab === 'leads'}>
        <Leads c={reader(tab === 'leads')} now={now} days={prefs.days} onDays={(days) => savePrefs({ days })} onOpen={open} />
      </Keep>
      <Keep show={tab === 'setup'}>
        <Setup c={reader(tab === 'setup')} />
      </Keep>
    </PageShell>
  );
}

/** A tab that's made when it first shows, then kept. */
function Keep({ show, children }: { show: boolean; children: ReactNode }) {
  const was = useRef(false);
  was.current ||= show;
  return was.current && <div style={{ flex: '1 1 auto', minHeight: 0, display: show ? 'flex' : 'none', flexDirection: 'column' }}>{children}</div>;
}

const DAYS = ['14', '30', '60', '90'].map((value) => ({ value, label: `After ${value} days` }));
const bar: CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 };

// ---------------------------------------------------------------------------

function Pipeline({ deals, history, stages, from, quarters: [thisQ, nextQ], closing, loading, cash, notes, controls, picked, onPick }: { deals: Deal[]; history: Parameters<typeof full>[0]; stages: Parameters<typeof replay>[2]; from: Date; quarters: [Span, Span]; closing: Closing; loading: boolean; cash: Money; notes: ReactNode; controls: ReactNode; picked: string; onPick: (d: Deal) => void }) {
  const { t } = useUi();
  const [move, setMove] = useState<Move | null>(null);
  const span = closing === 'any' ? null : closing === 'this' ? thisQ : nextQ;
  const known = !!history?.records && !full(history);
  const r = useMemo(() => replay(deals, history?.records ?? [], stages, from, span), [deals, history, stages, from.getTime(), span?.start, span?.end]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = deals.filter((d) => d.open && (!span || (d.close >= span.start && d.close <= span.end)));
  const weighted = open.reduce((n, d) => n + ((d.amount ?? 0) * d.probability) / 100, 0);
  const closed = r.won.length + r.lost.length;
  const since = day(from.toLocaleDateString('en-CA'));
  const shown = move && r.moves[move].length ? move : null;
  const about = MOVES.find((m) => m.key === shown);
  return (
    <ScrollSheets>
      <div style={{ ...sheet(t), flex: '0 0 auto', padding: '10px 14px' }}>
        <div style={bar}>{controls}{loading && <Loading>Reading…</Loading>}</div>
      </div>
      {notes}
      <StatRow>
        <StatCard label="Open now" value={cash.short(sum(open))} title={cash.long(sum(open))} sub={plural(open.length, 'deal', 'deals')} />
        <StatCard label="Weighted" value={cash.short(weighted)} title={cash.long(weighted)} sub="By each deal’s probability" />
        <StatCard label={`Won since ${since}`} value={known ? cash.short(sum(r.won)) : '–'} title={known ? cash.long(sum(r.won)) : undefined} sub={known ? plural(r.won.length, 'deal', 'deals') : ' '} />
        <StatCard label="Win rate" value={known && closed ? `${Math.round((r.won.length / closed) * 100)}%` : '–'} sub={known ? `${r.won.length} of ${closed} closed` : ' '} />
      </StatRow>
      <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}>
        <Section title="What changed" aside={`${since} to today${span ? `, deals closing ${day(span.start)} to ${day(span.end)}` : ''}`}>
          {!known ? (
            <Note tone="amber">{history?.error ? `Salesforce didn’t give the deals’ history: ${history.error.message}` : 'Too much changed in this time to read it all. Pick a shorter time.'}</Note>
          ) : !r.start.n && !r.end.n ? (
            <Hint>No open deals then or now{span ? ' with a close date in these dates' : ''}.</Hint>
          ) : (
            <Bridge r={r} from={since} cash={cash} on={shown} onPick={(k) => setMove(shown === k ? null : k)} />
          )}
          {known && r.unsure > 0 && <Hint>{plural(r.unsure, 'deal is', 'deals are')} left out: their history doesn’t say how they were on {since}.</Hint>}
        </Section>
      </div>
      {known && about && (
        <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}>
          <Section title={about.label} aside={about.what}>
            <Grid
              head={['Deal', 'Owner', 'Then', 'Now', 'Close date', 'Change']}
              right={[5]}
              rows={r.moves[about.key].slice(0, SHOWN).map((m) => ({
                key: m.deal.id, on: picked === m.deal.id, onClick: () => onPick(m.deal),
                cells: [<DealName key="n" d={m.deal} onPick={onPick} />, m.deal.owner, m.was ? `${m.was.stage}, ${cash.short(m.was.amount)}` : '', `${m.deal.stage}, ${cash.short(m.deal.amount ?? 0)}`, m.was && m.was.close !== m.deal.close ? `${day(m.was.close)} → ${day(m.deal.close)}` : day(m.deal.close), `${about.sign > 0 ? '+' : '−'}${cash.long(m.amount)}`],
              }))}
            />
            <More n={r.moves[about.key].length} />
          </Section>
        </div>
      )}
      {known && r.stages.length > 0 && (
        <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}>
          <Section title="By stage" aside="Open deals">
            <Grid
              head={['Stage', `Deals ${since}`, 'Deals now', `Amount ${since}`, 'Amount now']}
              right={[1, 2, 3, 4]}
              rows={r.stages.map((x) => ({ key: x.stage, cells: [x.stage, x.then.n, x.now.n, cash.long(x.then.amount), <strong key="a" style={{ fontWeight: 600 }}>{cash.long(x.now.amount)}</strong>] }))}
            />
          </Section>
        </div>
      )}
    </ScrollSheets>
  );
}

const More = ({ n }: { n: number }) => (n > SHOWN ? <Hint>The first {SHOWN} of {n.toLocaleString()} show here.</Hint> : null);

function DealName({ d, onPick }: { d: Deal; onPick: (d: Deal) => void }) {
  const { t } = useUi();
  return (
    <button type="button" title={d.name} onClick={(e) => { e.stopPropagation(); onPick(d); }} style={{ ...cut, display: 'block', maxWidth: '100%', padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 'inherit', fontWeight: 500, textAlign: 'left' }}>
      {d.name}
    </button>
  );
}

/** The total then, each thing that moved it, and the total now. Each bar starts where the last one ended. */
function Bridge({ r, from, cash, on, onPick }: { r: Replay; from: string; cash: Money; on: Move | null; onPick: (k: Move) => void }) {
  const { t, tone } = useUi();
  let at = r.start.amount;
  const steps = MOVES.filter((m) => r.moves[m.key].length).map((m) => {
    const amount = sum(r.moves[m.key]);
    const before = at;
    at += m.sign * amount;
    return { ...m, n: r.moves[m.key].length, amount, low: Math.min(before, at), high: Math.max(before, at) };
  });
  const most = Math.max(1, r.start.amount, r.end.amount, ...steps.map((x) => x.high));
  const cols = { display: 'grid', gridTemplateColumns: '104px minmax(80px, 1fr) 92px 74px', alignItems: 'center', columnGap: 14, fontSize: 13 } as const;
  const track = (low: number, high: number, color: string) => (
    <span aria-hidden style={{ position: 'relative', height: 18 }}>
      <span style={{ position: 'absolute', top: 0, bottom: 0, left: `${(low / most) * 100}%`, width: `${((high - low) / most) * 100}%`, minWidth: 2, borderRadius: 4, background: color }} />
    </span>
  );
  const total = (label: string, x: { n: number; amount: number }) => (
    <div style={{ ...cols, padding: '6px 10px', fontWeight: 600 }}>
      <span>{label}</span>
      {track(0, x.amount, t.accent)}
      <span title={cash.long(x.amount)} style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{cash.short(x.amount)}</span>
      <span style={{ fontSize: 12.5, fontWeight: 400, color: t.text2 }}>{plural(x.n, 'deal', 'deals')}</span>
    </div>
  );
  return (
    <div style={{ margin: '0 -10px' }}>
      {total(from, r.start)}
      {steps.map((x) => (
        <button key={x.key} type="button" title={x.what} aria-pressed={on === x.key} className={on === x.key ? undefined : 'od-row'} onClick={() => onPick(x.key)} style={{ ...cols, width: '100%', padding: '6px 10px', border: 0, borderRadius: t.rowRadius, background: on === x.key ? t.codeBg : 'transparent', color: t.text, textAlign: 'left' }}>
          <span>{x.label}</span>
          {track(x.low, x.high, tone(x.sign > 0 || x.key === 'won' ? 'green' : 'red')[2])}
          <span title={cash.long(x.amount)} style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{x.sign > 0 ? '+' : '−'}{cash.short(x.amount)}</span>
          <span style={{ fontSize: 12.5, color: t.text2 }}>{plural(x.n, 'deal', 'deals')}</span>
        </button>
      ))}
      {total('Today', r.end)}
      {steps.length ? <div style={{ padding: '6px 10px 0' }}><Hint>Click a row to see its deals.</Hint></div> : <div style={{ padding: '6px 10px 0' }}><Hint>Nothing moved in this time.</Hint></div>}
    </div>
  );
}

// ---------------------------------------------------------------------------

/** The issues down the left, and what has the picked one on the right. Used for deals and leads. */
function Issues<K extends string>({ words, counts, total, value, onChange, foot }: { words: Record<K, string>; counts: ReadonlyMap<K, number>; total: number; value: K | ''; onChange: (k: K | '') => void; foot?: ReactNode }) {
  const { t } = useUi();
  const item = (k: K | '', label: string, n: number) => (
    <button key={k} type="button" aria-pressed={value === k} className={value === k ? undefined : 'od-row'} onClick={() => onChange(k)} style={{ ...listRow(t, value === k), display: 'flex', gap: 8, padding: '7px 10px', border: 0, color: n ? t.text : t.text2, fontSize: 13, textAlign: 'left' }}>
      <span style={{ flex: 1 }}>{label}</span>
      <span style={{ color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{n.toLocaleString()}</span>
    </button>
  );
  return (
    <div style={{ ...sheet(t), flex: '0 0 200px' }}>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '8px 0' }}>
        {item('', 'Any of these', total)}
        <div style={{ margin: '6px 16px', borderTop: `1px solid ${t.divider}` }} />
        {(Object.keys(words) as K[]).filter((k) => counts.has(k)).map((k) => item(k, words[k], counts.get(k)!))}
      </div>
      {foot && <div style={{ padding: '10px 16px 12px', borderTop: `1px solid ${t.divider}` }}>{foot}</div>}
    </div>
  );
}

function Deals({ deals, can, days, onDays, now, cash, notes, controls, picked, onPick }: { deals: Deal[]; can: Set<DealIssue>; days: string; onDays: (v: string) => void; now: Date; cash: Money; notes: ReactNode; controls: ReactNode; picked: string; onPick: (d: Deal) => void }) {
  const { t } = useUi();
  const { save } = useTableExport(() => {});
  const [issue, setIssue] = useState<DealIssue | ''>('');
  const [search, setSearch] = useState('');
  const all = deals.filter((d) => d.open).map((d) => ({ d, is: dealIssues(d, can, Number(days), now) })).filter((x) => x.is.length).sort((a, b) => (b.d.amount ?? 0) - (a.d.amount ?? 0));
  const counts = new Map([...can].map((k) => [k, all.filter((x) => x.is.includes(k)).length]));
  const q = search.trim().toLowerCase();
  const list = all.filter((x) => (!issue || x.is.includes(issue)) && (!q || `${x.d.name} ${x.d.account} ${x.d.owner}`.toLowerCase().includes(q)));
  const skipped = (Object.keys(DEAL_ISSUES) as DealIssue[]).filter((k) => !can.has(k)).map((k) => DEAL_ISSUES[k].toLowerCase());
  return (
    <div style={SHEETS}>
      <Issues words={DEAL_ISSUES} counts={counts} total={all.length} value={issue} onChange={setIssue} foot={skipped.length > 0 && <Hint>Not checked, as your user can’t read the fields: {skipped.join(', ')}.</Hint>} />
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <div style={{ ...bar, padding: '10px 14px 10px 18px', borderBottom: `1px solid ${t.divider}` }}>
          <div style={{ flex: '1 1 130px', minWidth: 'max-content' }}>
            <h2 role="status" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{plural(list.length, 'deal needs', 'deals need')} a look</h2>
            <span style={{ fontSize: 12.5, color: t.text2 }}>Worth {cash.long(sum(list.map((x) => x.d)))}</span>
          </div>
          <Select plain label="Quiet or stuck" value={days} onChange={onDays} options={DAYS.map((x) => ({ ...x, label: `Quiet or stuck ${x.label.toLowerCase()}` }))} />
          {controls}
          <SearchField value={search} onChange={setSearch} placeholder="Find a deal" width={140} />
          <MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, 'Deals to look at', ['Deal', 'Account', 'Owner', 'Stage', 'Amount', 'Close date', 'Needs a look', 'Id'], list.map(({ d, is }) => [d.name, d.account, d.owner, d.stage, d.amount, d.close, is.map((k) => DEAL_ISSUES[k]).join(', '), d.id]))).map((m) => ({ ...m, disabled: !list.length }))} />
        </div>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: '4px 18px 16px' }}>
          {notes}
          {list.length ? (
            <Grid
              head={['Deal', 'Needs a look', 'Amount', 'Close date', 'Stage', 'Owner']}
              right={[2]}
              rows={list.slice(0, SHOWN).map(({ d, is }) => ({ key: d.id, on: picked === d.id, onClick: () => onPick(d), cells: [<DealName key="n" d={d} onPick={onPick} />, <Problems key="p" list={is.map((k) => DEAL_ISSUES[k])} />, d.amount === null ? '' : cash.long(d.amount), day(d.close), d.stage, d.owner] }))}
            />
          ) : (
            <Placeholder>{q ? 'No deals match.' : deals.some((d) => d.open) ? 'Every open deal looks good.' : 'There are no open deals.'}</Placeholder>
          )}
          <More n={list.length} />
        </div>
      </div>
    </div>
  );
}

/** The first two in words, and how many more. All of them when you point at it. */
function Problems({ list }: { list: string[] }) {
  const { tone, t } = useUi();
  return <span title={list.join(', ')} style={{ color: tone('amber')[1] }}>{list.slice(0, 2).join(', ')}{list.length > 2 && <span style={{ color: t.text2 }}> and {list.length - 2} more</span>}</span>;
}

// ---------------------------------------------------------------------------

function StoryPanel({ c, deal, info, cash, wide, now, onOpen, onClose }: { c: Reader; deal: Deal; info: ObjectInfo | null; cash: Money; wide: boolean; now: Date; onOpen: (id: string, name: string) => void; onClose: () => void }) {
  const { t, tone } = useUi();
  const { answers, error } = useRead(c, useMemo(() => storyQueries(deal.id), [deal.id]));
  const story = useMemo(() => answers && storyOf(deal, answers, new Map(info?.fields.map((f) => [f.name, f.label])), cash.long, now), [answers, deal, info, cash, now]);
  const most = Math.max(1, ...(story?.stays ?? []).map((s) => s.days));
  const missed = answers ? ['the stages', 'the field changes', 'the tasks', 'the meetings'].filter((_, i) => answers[i]?.error) : [];
  return (
    <div style={{ ...sheet(t), flex: wide ? '0 0 340px' : '1 1 0', margin: '0 8px 8px 0' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '12px 10px 12px 18px', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{deal.name}</h2>
          <span style={{ fontSize: 12.5, color: t.text2 }}>{[deal.account, deal.owner].filter(Boolean).join(', ')}</span>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 18, padding: '14px 18px 18px' }}>
        <div>
          <div style={{ fontSize: 19, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{deal.amount === null ? 'No amount' : cash.long(deal.amount)}</div>
          <span style={{ fontSize: 12.5, color: deal.won ? tone('green')[1] : t.text2 }}>{deal.stage}, {deal.open ? (deal.close < now.toLocaleDateString('en-CA') ? 'was due to close' : 'closes') : deal.won ? 'won' : 'closed'} {day(deal.close)}</span>
        </div>
        {!!error && <RunError error={error} org={c.org} />}
        {!story && !error && <Loading>Reading its story…</Loading>}
        {story && story.stays.length > 0 && (
          <Section title="Time in each stage">
            {story.stays.map((x, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 62px', gap: '3px 10px', fontSize: 12.5 }}>
                <span style={cut}>{x.stage}{x.now && <span style={{ color: t.text2 }}>, now</span>}</span>
                <span style={{ textAlign: 'right', color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{x.now || i < story.stays.length - 1 ? plural(x.days, 'day', 'days') : ''}</span>
                <span aria-hidden style={{ gridColumn: '1 / -1', height: 5, width: `${(x.days / most) * 100}%`, borderRadius: 3, background: t.accent, opacity: x.now ? 1 : 0.45 }} />
              </div>
            ))}
          </Section>
        )}
        {story && (
          <Section title="What happened">
            {story.events.length ? (
              <ol style={{ margin: 0, padding: 0, listStyle: 'none' }}>
                {story.events.map((e, i) => (
                  <li key={i} style={{ padding: '7px 0', borderTop: i ? `1px solid ${t.divider}` : 0, fontSize: 13, lineHeight: 1.4, overflowWrap: 'anywhere' }}>
                    <span style={{ fontWeight: e.kind === 'stage' ? 600 : 400 }}>{e.what}</span>
                    <span style={{ display: 'block', fontSize: 12, color: t.text2 }}>{[day(new Date(e.at).toLocaleDateString('en-CA')), e.who].filter(Boolean).join(', ')}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <Hint>Salesforce has no history for this deal.</Hint>
            )}
            {missed.length > 0 && <Hint>Salesforce didn’t give {missed.join(' or ')}.</Hint>}
          </Section>
        )}
        <span style={{ marginLeft: -6 }}><LinkButton Icon={ExternalLink} onClick={() => onOpen(deal.id, deal.name)}>Open in Salesforce</LinkButton></span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Leads({ c, now, days, onDays, onOpen }: { c: Reader; now: Date; days: string; onDays: (v: string) => void; onOpen: (id: string, name: string) => void }) {
  const { t } = useUi();
  const { save } = useTableExport(() => {});
  const { info, error: noInfo } = useInfo(c, 'Lead');
  const { answers, error } = useRead(c, info ? leadQueries(info) : null);
  const [issue, setIssue] = useState<LeadIssue | ''>('');
  const [search, setSearch] = useState('');
  const leads = useMemo(() => (info && answers?.[0]?.records ? readLeads(info, answers, Number(days), now) : null), [info, answers, days, now]);
  const why = noInfo ?? error ?? answers?.[0]?.error;
  if (why) return <Failed error={why} org={c.org} what="leads" />;
  if (!leads) return <Pane><Placeholder>Reading the leads…</Placeholder></Pane>;
  const all = leads.filter((l) => l.issues.length);
  const checked = (Object.keys(LEAD_ISSUES) as LeadIssue[]).filter((k) => k !== 'gone' || answers?.[1]?.records);
  const counts = new Map(checked.map((k) => [k, all.filter((l) => l.issues.includes(k)).length]));
  const q = search.trim().toLowerCase();
  const list = all.filter((l) => (!issue || l.issues.includes(issue)) && (!q || `${l.name} ${l.company} ${l.owner}`.toLowerCase().includes(q)));
  return (
    <div style={SHEETS}>
      <Issues words={LEAD_ISSUES} counts={counts} total={all.length} value={issue} onChange={setIssue} foot={<Hint>Duplicates have the same email, or the same name and company.</Hint>} />
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <div style={{ ...bar, padding: '10px 14px 10px 18px', borderBottom: `1px solid ${t.divider}` }}>
          <div style={{ flex: '1 1 130px', minWidth: 'max-content' }}>
            <h2 role="status" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{plural(list.length, 'lead needs', 'leads need')} a look</h2>
            <span style={{ fontSize: 12.5, color: t.text2 }}>Of {leads.length.toLocaleString()} open leads</span>
          </div>
          <Select plain label="Never worked" value={days} onChange={onDays} options={DAYS.map((x) => ({ ...x, label: `Never worked ${x.label.toLowerCase()}` }))} />
          <SearchField value={search} onChange={setSearch} placeholder="Find a lead" width={140} />
          <MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, 'Leads to look at', ['Lead', 'Company', 'Owner', 'Status', 'Added', 'Needs a look', 'Id'], list.map((l) => [l.name, l.company, l.owner, l.status, l.created.slice(0, 10), l.issues.map((k) => LEAD_ISSUES[k]).join(', '), l.id]))).map((m) => ({ ...m, disabled: !list.length }))} />
        </div>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: '4px 18px 16px' }}>
          {full(answers?.[0]) && <Note tone="amber">Only the newest {MOST.toLocaleString()} leads are checked.</Note>}
          {list.length ? (
            <Grid
              head={['Lead', 'Needs a look', 'Company', 'Status', 'Added', 'Owner']}
              rows={list.slice(0, SHOWN).map((l) => ({ key: l.id, cells: [<Link key="n" title={`Open ${l.name} in Salesforce`} onClick={() => onOpen(l.id, l.name)}>{l.name}</Link>, <Problems key="p" list={l.issues.map((k) => LEAD_ISSUES[k])} />, l.company, l.status, day(l.created), l.owner] }))}
            />
          ) : (
            <Placeholder>{q ? 'No leads match.' : leads.length ? 'Every open lead looks good.' : 'There are no open leads.'}</Placeholder>
          )}
          <More n={list.length} />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Setup({ c }: { c: Reader }) {
  const { t, tone } = useUi();
  const { answers, error } = useRead(c, SETUP);
  const [key, setKey] = useState('stages');
  const parts = useMemo(() => (answers ? setupParts(answers) : null), [answers]);
  if (error) return <Pane><RunError error={error} org={c.org} /></Pane>;
  if (!parts) return <Pane><Placeholder>Reading how sales is set up…</Placeholder></Pane>;
  const amber = tone('amber')[1];
  const p = parts.find((x) => x.key === key) ?? parts[0];
  const look: Record<Part['state'], { Icon: typeof CircleCheck; color: string }> = { ok: { Icon: CircleCheck, color: tone('green')[1] }, look: { Icon: TriangleAlert, color: amber }, none: { Icon: CircleDashed, color: t.text2 }, unknown: { Icon: TriangleAlert, color: t.text2 } };
  const bad = parts.filter((x) => x.state === 'look').length;
  const under = (x: Part) => (x.state === 'unknown' ? 'Couldn’t read it' : `${x.rows.length || 'None'}${x.state === 'look' ? ', needs a look' : ''}`);
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '0 0 230px' }}>
        <div role="status" style={{ padding: '12px 16px', borderBottom: `1px solid ${t.divider}`, fontSize: 13, fontWeight: 600, color: bad ? amber : t.text }}>{bad ? `${plural(bad, 'part needs', 'parts need')} a look` : 'Nothing needs a look'}</div>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '6px 0' }}>
          {parts.map((x) => {
            const { Icon, color } = look[x.state];
            return (
              <button key={x.key} type="button" aria-pressed={p.key === x.key} className={p.key === x.key ? undefined : 'od-row'} onClick={() => setKey(x.key)} style={{ ...listRow(t, p.key === x.key), display: 'flex', gap: 9, padding: '7px 10px', border: 0, color: t.text, fontSize: 13, textAlign: 'left' }}>
                <Icon size={16} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', marginTop: 1, color }} />
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block' }}>{x.title}</span>
                  <span style={{ fontSize: 11.5, color: t.text2 }}>{under(x)}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 14, padding: '16px 18px 20px' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{p.title}</h2>
            <Hint>{p.what}</Hint>
          </div>
          {p.state === 'unknown' ? <ErrorAlert>{p.notes[0]}</ErrorAlert> : p.notes.map((n) => (
            <span key={n} style={{ display: 'flex', gap: 8, fontSize: 13, color: amber }}>
              <TriangleAlert size={15} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', marginTop: 1 }} /> {n}
            </span>
          ))}
          {p.rows.length > 0 && <Grid head={p.head} rows={p.rows.map((cells, i) => ({ key: String(i), cells }))} />}
          {!p.rows.length && p.state !== 'unknown' && <Hint>{p.key === 'products' ? 'Every active product has a price.' : 'None in this org.'}</Hint>}
        </div>
      </div>
    </div>
  );
}
