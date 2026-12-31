// The parts every cloud has on the All Clouds page: its numbers and what needs a look,
// how it's set up, the story of one record, the same in another org, and where to go.
// What they show comes from the cloud's description (src/lib/clouds).

import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, CircleCheck, ExternalLink, FileDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  cell, columnsOf, exportRows, EXPORT_COLUMNS, LISTED, moved, pathOf, sentence, short, STATES, stateOf, worst, kindCount, midway,
  type Check, type Cloud, type Finding, type Kind, type Level, type Thing,
} from '../lib/clouds/engine';
import { compareKind, findRecords, readCheck, readKind, readList, readNum, reader, readStory, type Counted, type KindCompared, type KindRead, type NumRead, type Reader, type Told } from '../lib/clouds/load';
import { request } from '../lib/direct';
import { get, str, type Row } from '../lib/loyalty';
import { isSameOrg } from '../lib/orgcopy';
import type { ToneKey } from '../lib/orgs';
import type { Cell } from '../lib/soql';
import { errorText, type Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Grid, Link } from './Loyalty';
import { LinkButton, Loading, Muted } from './OrgInfoParts';
import { ErrorAlert, MenuButton, Placeholder, RunError, saveItems, useTableExport } from './Page';
import { Badge, SearchField, Section, Select } from './Panels';
import { openInSalesforce } from './RecordViewer';
import { PAGES } from './Sidebar';
import { cut } from './TaskParts';
import { SecondaryButton, Spinner } from './ui';

export interface CloudCtx {
  org: Org;
  on: boolean;
  cloud: Cloud;
  r: Reader;
  now: Date;
  busy: (on: boolean) => void;
  view: (id: string, object: string, tooling?: boolean) => void;
  /** Whether the org has this object. */
  has: (object: string) => boolean;
  cloudAt: (key: string) => Cloud | undefined;
  open: (c: Cloud) => void;
}
type Failed = { gone: string; error?: unknown };
const failed = (error: unknown): Failed => ({ gone: errorText(error), error });
const LEVEL: Record<Level, { label: string; tone: ToneKey }> = { high: { label: 'High', tone: 'red' }, medium: { label: 'Medium', tone: 'amber' }, low: { label: 'Low', tone: 'gray' } };

/** Runs a reading once, when the part first shows. `put` hands over what's there so far. */
function useOnce<T>(c: CloudCtx, start: T, job: (put: (change: (was: T) => T) => void) => Promise<unknown>) {
  const [got, setGot] = useState(start);
  const [done, setDone] = useState(false);
  const asked = useRef(false);
  useEffect(() => {
    if (!c.on || asked.current) return;
    asked.current = true;
    c.busy(true);
    void job(setGot).finally(() => {
      c.busy(false);
      setDone(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.on]);
  return { got, done };
}

/** Rows of one object: its name opens the record. */
function Records({ c, of, rows, show = of.show, cutAt, title }: { c: CloudCtx; of: Thing; rows: Row[]; show?: readonly string[]; cutAt?: boolean; title: string }) {
  const { t } = useUi();
  const { save } = useTableExport(() => {});
  const [all, setAll] = useState(false);
  const look = c.r.look(of.tooling);
  const columns = columnsOf(show, of.object, look);
  const shown = all ? rows.slice(0, 1000) : rows.slice(0, 25);
  const text = (r: Row, x: { path: string; type: string }) => cell(get(r, x.path), x.type, c.now);
  const numbers = columns.flatMap((x, i) => (['int', 'double', 'currency', 'percent', 'long'].includes(x.type) ? [i + 1] : []));
  const name = (r: Row) => cell(get(r, of.name), '', c.now) || str(r, 'Id') || 'Without a name';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
      <Grid
        head={['Name', ...columns.map((x) => x.label)]}
        right={numbers}
        rows={shown.map((r, i) => ({ key: `${str(r, 'Id')}${i}`, cells: [/^\w{15,18}$/.test(str(r, 'Id')) ? <Link key="n" title={name(r)} onClick={() => c.view(str(r, 'Id'), of.object, of.tooling)}>{name(r)}</Link> : <span key="n">{name(r)}</span>, ...columns.map((x) => <span key={x.path} title={text(r, x)}>{text(r, x)}</span>)] }))}
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px' }}>
        <MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, title, ['Name', ...columns.map((x) => x.label), 'Id'], rows.map((r) => [name(r), ...columns.map((x): Cell => { const v = get(r, x.path); return typeof v === 'object' ? (v === null ? null : JSON.stringify(v)) : (v as Cell) ?? null; }), str(r, 'Id')])))} />
        {rows.length > shown.length && <LinkButton Icon={ChevronDown} onClick={() => setAll(true)}>Show {rows.length > 1000 ? 'the first 1,000' : `all ${rows.length.toLocaleString()}`}</LinkButton>}
        {cutAt && <span style={{ fontSize: 12, color: t.text2 }}>The first {rows.length.toLocaleString()} are listed. There are more.</span>}
      </div>
    </div>
  );
}

/** The records under a number or a finding, read when it's opened. */
function List({ c, x, rows }: { c: CloudCtx; x: Parameters<typeof readList>[1] & { key: string }; rows?: Row[] }) {
  const { got } = useOnce<{ rows: Row[]; cut: boolean } | Failed | null>(c, null, (put) => readList(c.r, x, rows).then((r) => put(() => r), (e) => put(() => failed(e))));
  if (!got) return <Loading>Reading them…</Loading>;
  if ('gone' in got) return got.error ? <RunError error={got.error} org={c.org} /> : <Muted>{got.gone}</Muted>;
  if (!got.rows.length) return <Muted>They’re gone since the numbers were read. Refresh to count again.</Muted>;
  return <Records c={c} of={x.of} rows={got.rows} show={x.show} cutAt={got.cut} title={`${c.cloud.name} ${x.key}`} />;
}

// ---------------------------------------------------------------------------
// Now
// ---------------------------------------------------------------------------

type NowGot = { nums: Record<string, NumRead | Failed>; checks: Record<string, Counted | Failed> };
export function CloudNow({ c }: { c: CloudCtx }) {
  const { t, tone } = useUi();
  const { checks } = c.cloud;
  const { got, done } = useOnce<NowGot>(c, { nums: {}, checks: {} }, (put) =>
    Promise.all([
      ...c.cloud.numbers.map((n) => readNum(c.r, n, c.now).catch(failed).then((x) => put((w) => ({ ...w, nums: { ...w.nums, [n.key]: x } })))),
      ...checks.map((k) => readCheck(c.r, k, c.now).catch(failed).then((x) => put((w) => ({ ...w, checks: { ...w.checks, [k.key]: x } })))),
    ]),
  );
  // What another edition or an older package counts isn't a hole in this one.
  const missing = (x?: NumRead | Failed) => !!x && 'gone' in x && !x.error;
  const some = c.cloud.numbers.filter((n) => !missing(got.nums[n.key]));
  const numbers = some.length ? some : c.cloud.numbers;
  const [open, setOpen] = useState('');
  const toggle = (key: string) => setOpen((k) => (k === key ? '' : key));
  const found: Finding[] = [];
  const fine: Check[] = [];
  const not: { check: Check; why: string }[] = [];
  for (const k of checks) {
    const x = got.checks[k.key];
    if (!x) continue;
    if ('gone' in x) not.push({ check: k, why: x.gone });
    else if (x.n) found.push({ check: k, ...x });
    else fine.push(k);
  }
  const waiting = checks.length - found.length - fine.length - not.length;
  const num = numbers.find((n) => `n:${n.key}` === open);
  const numGot = num && got.nums[num.key];
  // Everything failing for the same reason, like a lost sign-in, is one message with a way out.
  const all = [...Object.values(got.nums), ...Object.values(got.checks)];
  const broken = done && all.length > 0 && all.every((x) => 'error' in x && x.error) ? (all[0] as Failed).error : null;
  if (broken) return <RunError error={broken} org={c.org} />;
  return (
    <>
      {numbers.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(158px, 1fr))', border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden' }}>
            {numbers.map((n) => {
              const x = got.nums[n.key];
              const on = open === `n:${n.key}`;
              const can = !!x && 'n' in x && x.n > 0;
              const change = x && 'n' in x && x.before !== undefined ? moved(x.n, x.before, n.good) : null;
              const line = { fontSize: 12, color: t.text2, ...cut } as const;
              return (
                <button key={n.key} type="button" className={can && !on ? 'od-row' : undefined} aria-expanded={can ? on : undefined} disabled={!can} onClick={() => toggle(`n:${n.key}`)} title={x && 'gone' in x ? x.gone : n.label} style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1, margin: '0 -1px -1px 0', padding: '11px 14px 12px', border: 0, borderRight: `1px solid ${t.divider}`, borderBottom: `1px solid ${t.divider}`, background: on ? t.codeBg : 'transparent', color: t.text, textAlign: 'left' }}>
                  <span style={line}>{n.label}</span>
                  <span style={{ fontSize: 19, fontWeight: 600, lineHeight: 1.3, letterSpacing: '-0.01em', fontVariantNumeric: 'tabular-nums' }}>{!x ? <Spinner size={13} /> : 'gone' in x ? '–' : `${short(x.n)}${x.cut ? '+' : ''}`}</span>
                  {x && 'gone' in x ? (
                    <span style={line}>Can’t be counted here</span>
                  ) : x?.outOf !== undefined ? (
                    <span style={line}>of {short(x.outOf)} {x.outOf === 1 ? n.outOf!.what.replace(/ies$/, 'y').replace(/s$/, '') : n.outOf!.what}</span>
                  ) : change ? (
                    <span style={{ ...line, display: 'flex', alignItems: 'center', gap: 3, color: change.tone === 'gray' ? t.text2 : tone(change.tone)[1] }}>
                      {change.sign > 0 ? <ArrowUp size={12} strokeWidth={2.2} aria-label="Up" /> : change.sign < 0 ? <ArrowDown size={12} strokeWidth={2.2} aria-label="Down" /> : null}
                      <span style={cut}>{change.sign ? `${short((x as NumRead).before!)} ${n.before!.when}` : `Same as ${n.before!.when}`}</span>
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {num && numGot && 'n' in numGot && (
            <Section title={num.label}>
              <List key={num.key} c={c} x={num} rows={numGot.rows} />
            </Section>
          )}
        </div>
      )}
      {checks.length > 0 && (
        <Section title="Needs a look" aside={waiting ? `Checking ${waiting} more…` : found.length ? 'Worst first' : undefined}>
          {!waiting && !found.length && fine.length > 0 && (
            <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <CircleCheck size={15} strokeWidth={2} aria-hidden style={{ color: tone('green')[1] }} /> Nothing found in {fine.length} {fine.length === 1 ? 'check' : 'checks'}.
            </span>
          )}
          {found.length > 0 && (
            <div style={{ border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden' }}>
              {worst(found).map((f, i) => {
                const on = open === f.check.key;
                const L = LEVEL[f.check.level];
                return (
                  <div key={f.check.key} style={{ borderTop: i ? `1px solid ${t.divider}` : 0 }}>
                    <button type="button" className={on ? undefined : 'od-row'} aria-expanded={on} onClick={() => toggle(f.check.key)} style={{ width: '100%', display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 14px', border: 0, background: 'transparent', color: t.text, fontSize: 13, lineHeight: 1.45, textAlign: 'left' }}>
                      {on ? <ChevronDown size={14} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', marginTop: 2, color: t.text2 }} /> : <ChevronRight size={14} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', marginTop: 2, color: t.text2 }} />}
                      <span style={{ flex: 1, minWidth: 0 }}>{sentence(f.check, f.n, f.cut)}</span>
                      <Badge tone={L.tone}>{L.label}</Badge>
                    </button>
                    {on && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '2px 14px 14px 38px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 680, fontSize: 12.5, lineHeight: 1.5 }}>
                          <span style={{ color: t.text2 }}>{f.check.why}</span>
                          <span><strong style={{ fontWeight: 600 }}>What to do: </strong>{f.check.todo}</span>
                        </div>
                        <List c={c} x={f.check} rows={f.rows} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {fine.length > 0 && found.length > 0 && <Hint>Checked, and nothing found: {fine.map((k) => midway(k.title)).join(', ')}.</Hint>}
          {fine.length > 0 && !found.length && !waiting && <Hint>{fine.map((k) => k.title).join(', ')}.</Hint>}
          {not.length > 0 && <NotChecked list={not} />}
        </Section>
      )}
      {!!c.cloud.cant?.length && (
        <Section title="What this page can’t see">
          {c.cloud.cant.map((x) => <Muted key={x}>{x}</Muted>)}
        </Section>
      )}
    </>
  );
}

/** What the org has no data for, grouped by the reason: often one missing object explains several. */
function NotChecked({ list }: { list: { check: Check; why: string }[] }) {
  const { t } = useUi();
  const by = new Map<string, string[]>();
  for (const x of list) by.set(reason(x.why), [...(by.get(reason(x.why)) ?? []), midway(x.check.title)]);
  return (
    <details style={{ fontSize: 12.5, color: t.text2 }}>
      <summary style={{ cursor: 'default' }}>{list.length} {list.length === 1 ? 'check wasn’t' : 'checks weren’t'} possible here</summary>
      <ul style={{ margin: '6px 0 0', paddingLeft: 18, lineHeight: 1.55 }}>
        {[...by].map(([why, titles]) => <li key={why}>{titles.join(', ')}: {why}</li>)}
      </ul>
    </details>
  );
}
/** Why something is missing, for a person. A bare name is an object the org doesn't have. */
const reason = (gone: string) => (/^\w+$/.test(gone) ? `no ${gone} in this org, or your user can’t see it` : /^(\w+) has no (field|relationship) (\S+)$/.test(gone) ? gone.replace(/^(\w+) has no (field|relationship) (\S+)$/, 'no $1.$3 in this org, or your user can’t see it') : gone.replace(/\.$/, ''));

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const usedBy = (g: KindRead, r: Row) => (g.used ? (g.used.get(str(r, 'Id')) ?? 0) : undefined);
export function CloudSetup({ c }: { c: CloudCtx }) {
  const { t } = useUi();
  const { got, done } = useOnce<Record<string, KindRead | Failed>>(c, {}, (put) => Promise.all(c.cloud.setup.map((k) => readKind(c.r, k).catch(failed).then((x) => put((w) => ({ ...w, [k.key]: x }))))));
  const [open, setOpen] = useState('');
  const { save } = useTableExport(() => {});
  const absent = c.cloud.setup.filter((k) => { const g = got[k.key]; return !!g && 'gone' in g && !g.error; });
  const kinds = c.cloud.setup.filter((k) => !absent.includes(k));
  if (!c.cloud.setup.length) return <Placeholder>There’s nothing to set up here.</Placeholder>;
  const values = Object.values(got);
  const broken = done && values.every((x) => 'error' in x && x.error) ? (values[0] as Failed).error : null;
  if (broken) return <RunError error={broken} org={c.org} />;
  return (
    <>
    {kinds.length > 0 && <div style={{ border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden', flex: '0 0 auto' }}>
      {kinds.map((k, i) => {
        const g = got[k.key];
        const on = open === k.key;
        const n = g && 'rows' in g ? g.rows.length : 0;
        const states = g && 'rows' in g ? g.rows.map((r) => stateOf(k, r, usedBy(g, r))) : [];
        const last = g && 'rows' in g ? g.rows[0] : undefined;
        return (
          <div key={k.key} style={{ borderTop: i ? `1px solid ${t.divider}` : 0 }}>
            <button type="button" className={n && !on ? 'od-row' : undefined} disabled={!n} aria-expanded={n ? on : undefined} onClick={() => setOpen(on ? '' : k.key)} style={{ width: '100%', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 12px', padding: '9px 14px', border: 0, background: 'transparent', color: t.text, textAlign: 'left', fontSize: 13 }}>
              <span aria-hidden style={{ flex: '0 0 14px', display: 'flex', color: t.text2 }}>{n ? on ? <ChevronDown size={14} strokeWidth={2} /> : <ChevronRight size={14} strokeWidth={2} /> : null}</span>
              <span style={{ flex: '1 1 260px', minWidth: 0 }}>
                <span style={{ fontWeight: 600 }}>{k.title}</span>
                <span style={{ display: 'block', fontSize: 12, color: t.text2 }}>{k.what}</span>
              </span>
              <span style={{ flex: '0 1 auto', fontSize: 12.5, color: g && 'gone' in g ? t.text2 : n ? t.text : t.text2, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>
                {!g ? <Spinner size={12} /> : 'gone' in g ? (g.error ? g.gone : 'Not in this org, or not for your user') : n ? kindCount(n, g.cut, states.map((x) => x.key)) : 'None'}
                {last && str(last, 'LastModifiedDate') && <span style={{ display: 'block', fontSize: 12, color: t.text2 }}>Changed {cell(str(last, 'LastModifiedDate').slice(0, 10), '', c.now)}{str(last, 'LastModifiedBy.Name') && ` by ${str(last, 'LastModifiedBy.Name')}`}</span>}
              </span>
            </button>
            {on && g && 'rows' in g && (() => {
              const look = c.r.look(k.tooling);
              // When it changed has its own column.
              const own = k.show.filter((x) => pathOf(x) !== 'LastModifiedDate');
              const columns = k.read ? own.map((x) => ({ path: pathOf(x), label: x.split('|')[1] ?? pathOf(x), type: '' })) : columnsOf(own, k.object, look);
              const head = ['Name', ...(states.some((x) => x.label) ? ['State'] : []), ...columns.map((x) => x.label), ...(g.used ? ['Used'] : []), 'Changed', 'By'];
              const line = (r: Row, j: number) => [cell(get(r, k.name), '', c.now) || str(r, 'Id'), ...(states.some((x) => x.label) ? [states[j].label] : []), ...columns.map((x) => cell(get(r, x.path), x.type, c.now)), ...(g.used ? [(usedBy(g, r) ?? 0).toLocaleString()] : []), cell(str(r, 'LastModifiedDate').slice(0, 10), '', c.now), str(r, 'LastModifiedBy.Name')];
              const rows = g.rows.slice(0, 300);
              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '0 14px 14px 40px' }}>
                  <Grid
                    head={head}
                    rows={rows.map((r, j) => ({
                      key: `${str(r, 'Id')}${j}`,
                      cells: line(r, j).map((v, x) => (x === 0 && !k.read ? <Link key="n" title={v} onClick={() => c.view(str(r, 'Id'), k.object, k.tooling)}>{v}</Link> : head[x] === 'State' && states[j].key ? <Badge key="s" tone={STATES[states[j].key as keyof typeof STATES].tone}>{v}</Badge> : <span key={x} title={v}>{v}</span>)),
                    }))}
                  />
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
                    <MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, `${c.cloud.name} ${k.title}`, head, g.rows.map(line)))} />
                    {(g.cut || g.rows.length > rows.length) && <Hint>The first {rows.length} are listed. The file has {g.cut ? `the last changed ${g.rows.length.toLocaleString()}` : `all ${g.rows.length.toLocaleString()}`}.</Hint>}
                    {k.used && !g.used && <Hint tone="amber">What uses them couldn’t be counted, so “unused” isn’t shown.</Hint>}
                  </div>
                </div>
              );
            })()}
          </div>
        );
      })}
    </div>}
    {absent.length > 0 && <Hint>Not in this org, or not for your user: {absent.map((k) => midway(k.title)).join(', ')}.</Hint>}
    </>
  );
}

// ---------------------------------------------------------------------------
// One record's story
// ---------------------------------------------------------------------------

export function CloudStory({ c }: { c: CloudCtx }) {
  const { t, tone } = useUi();
  const { act } = useStore();
  const stories = (c.cloud.stories ?? []).filter((x) => c.has(x.of.object));
  const [which, setWhich] = useState('');
  const story = stories.find((x) => x.of.object === which) ?? stories[0];
  const [search, setSearch] = useState('');
  const [list, setList] = useState<{ rows: Row[]; cut: boolean } | Failed | null>(null);
  const [told, setTold] = useState<{ id: string; got: Told | Failed | null } | null>(null);
  const turn = useRef(0);
  useEffect(() => {
    if (!c.on || !story) return;
    const mine = ++turn.current;
    const timer = window.setTimeout(() => {
      c.busy(true);
      findRecords(c.r, story, search)
        .catch(failed)
        .then((x) => {
          if (mine !== turn.current) return;
          setList(x);
          // One match is the one that was meant.
          if (search.trim() && 'rows' in x && x.rows.length === 1) tell(str(x.rows[0], 'Id'));
        })
        .finally(() => c.busy(false));
    }, search ? 350 : 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, c.on, story]);
  if (!story) return <Placeholder>This org has no records here whose story could be told.</Placeholder>;
  const tell = (id: string) => {
    setTold({ id, got: null });
    c.busy(true);
    readStory(c.r, story, id, c.now)
      .catch(failed)
      .then((x) => setTold((w) => (w?.id === id ? { id, got: x } : w)))
      .finally(() => c.busy(false));
  };
  const g = told?.got;
  const columns = columnsOf(story.of.show, story.of.object, c.r.look());
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 12px' }}>
        {stories.length > 1 && <Select plain label="What" value={story.of.object} onChange={(v) => { setWhich(v); setList(null); setTold(null); }} options={stories.map((x) => ({ value: x.of.object, label: `${x.of.many[0].toUpperCase()}${x.of.many.slice(1)}` }))} />}
        <SearchField value={search} onChange={(v) => { setSearch(v); setTold(null); }} placeholder={`Name, number or ID of ${/^[aeiou]/.test(story.of.one) ? 'an' : 'a'} ${story.of.one}`} label={`Find ${story.of.many}`} width={300} />
        {told ? <LinkButton Icon={ChevronRight} onClick={() => setTold(null)}>Back to the list</LinkButton> : <Muted>Pick one to see everything that happened to it, in order.</Muted>}
      </div>
      {!told && (!list ? (
        <Loading>Looking…</Loading>
      ) : 'gone' in list ? (
        list.error ? <RunError error={list.error} org={c.org} /> : <Muted>{reason(list.gone)}</Muted>
      ) : !list.rows.length ? (
        <Muted>{search.trim() ? `No ${story.of.many} match “${search.trim()}”.` : `There are no ${story.of.many} yet.`}</Muted>
      ) : (
        <Section title={search.trim() ? 'Matches' : `Newest ${story.of.many}`} aside={list.rows.length >= 50 ? 'The first 50. Type more to narrow it down.' : undefined}>
          <Grid head={['Name', ...columns.map((x) => x.label)]} rows={list.rows.map((r) => ({ key: str(r, 'Id'), onClick: () => tell(str(r, 'Id')), cells: [<Link key="n" onClick={() => tell(str(r, 'Id'))}>{cell(get(r, story.of.name), '', c.now) || str(r, 'Id')}</Link>, ...columns.map((x) => cell(get(r, x.path), x.type, c.now))] }))} />
        </Section>
      ))}
      {told && !g && <Loading>Reading its story…</Loading>}
      {g && 'gone' in g && (g.error ? <RunError error={g.error} org={c.org} onRetry={() => tell(told!.id)} /> : <Muted>{reason(g.gone)}</Muted>)}
      {g && 'events' in g && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '4px 12px' }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{cell(get(g.record, story.of.name), '', c.now)}</h2>
            <span style={{ flex: '1 1 200px', minWidth: 0, fontSize: 12.5, color: t.text2 }}>{columns.map((x) => [x.label, cell(get(g.record, x.path), x.type, c.now)]).filter(([, v]) => v).slice(0, 4).map(([l, v]) => `${l}: ${v}`).join(', ')}</span>
            <LinkButton Icon={ExternalLink} onClick={() => void openInSalesforce(act, c.org, told!.id)}>Open in Salesforce</LinkButton>
          </div>
          {!!g.missing.length && <Note tone="amber">Some parts couldn’t be read, so something may be missing: {g.missing.map((m) => { const [what, why] = [m.split(': ')[0], m.split(': ').slice(1).join(': ')]; return `${what} (${reason(why)})`; }).join('; ')}.</Note>}
          {!!g.cut.length && <Note tone="amber">There’s more than fits here of: {g.cut.join(', ')}.</Note>}
          <ol style={{ margin: 0, padding: 0, listStyle: 'none', maxWidth: 760 }}>
            {g.events.map((e, i) => {
              const next = e.ahead && !g.events[i - 1]?.ahead;
              return (
                <li key={i} style={{ display: 'grid', gridTemplateColumns: '118px 9px minmax(0, 1fr)', gap: 12, fontSize: 13, lineHeight: 1.45, opacity: e.ahead ? 0.75 : 1 }}>
                  <span style={{ padding: '6px 0', fontSize: 12, color: t.text2, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{cell(e.at, '', c.now)}</span>
                  <span aria-hidden style={{ position: 'relative', borderLeft: `1px ${e.ahead ? 'dashed' : 'solid'} ${t.divider}`, marginLeft: 4 }}>
                    <span style={{ position: 'absolute', left: -4.5, top: 12, width: 8, height: 8, borderRadius: 4, background: e.bad || e.late ? tone('red')[1] : e.change ? t.divider : t.accent }} />
                  </span>
                  <span style={{ padding: '6px 0', overflowWrap: 'anywhere' }}>
                    {next && <span style={{ display: 'block', fontSize: 12, color: t.text2 }}>Still to come</span>}
                    <span style={{ color: e.bad ? tone('red')[1] : e.change ? t.text2 : t.text }}>{e.what}</span>
                    {e.late && <Badge tone="red" style={{ marginLeft: 8 }}>{e.late}</Badge>}
                    {e.who && <span style={{ fontSize: 12, color: t.text2 }}> by {e.who}</span>}
                  </span>
                </li>
              );
            })}
          </ol>
          {!g.events.length && <Muted>Salesforce has no dates for it.</Muted>}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// This org next to another
// ---------------------------------------------------------------------------

export function CloudCompare({ c }: { c: CloudCtx }) {
  const { t } = useUi();
  const { s } = useStore();
  const { save } = useTableExport(() => {});
  const others = s.orgs.filter((o) => !isSameOrg(o, c.org));
  const [other, setOther] = useState('');
  const [got, setGot] = useState<{ org: Org; list: (KindCompared | { kind: Kind; error: unknown })[]; done: boolean } | null>(null);
  const [search, setSearch] = useState('');
  const kinds = c.cloud.setup;
  const turn = useRef<object>({});
  const reading = !!got && !got.done;
  const them = others.find((o) => o.username === other);
  const compare = async () => {
    if (!them) return;
    const theirs = reader((path) => request(them, 'GET', path));
    const names = { here: c.org.name, there: them.name };
    const mark = {};
    turn.current = mark;
    setGot({ org: them, list: [], done: false });
    c.busy(true);
    await Promise.all(
      kinds.map(async (k) => {
        const x = await compareKind(c.r, theirs, k, names, c.now).catch((error: unknown) => ({ kind: k, error }));
        if (turn.current === mark) setGot((w) => w && { ...w, list: [...w.list, x] });
      }),
    );
    c.busy(false);
    if (turn.current === mark) setGot((w) => w && { ...w, done: true });
  };
  const sorted = useMemo(() => (got ? kinds.flatMap((k) => got.list.filter((x) => x.kind.key === k.key)) : []), [got, kinds]);
  const good = sorted.filter((x): x is KindCompared => !('error' in x));
  const bad = sorted.filter((x): x is { kind: Kind; error: unknown } => 'error' in x);
  const q = search.trim().toLowerCase();
  const all = good.flatMap((x) => x.list);
  const list = all.filter((d) => !q || `${d.kind} ${d.name} ${d.fields.map((f) => f.label).join(' ')}`.toLowerCase().includes(q));
  const same = good.filter((x) => !x.skipped && !x.list.length && x.here > 0);
  const skipped = good.filter((x) => x.skipped);
  if (!kinds.length) return <Placeholder>There’s no setup here to compare.</Placeholder>;
  const names = { here: c.org.name, there: got?.org.name ?? '' };
  // A lost sign-in in the other org fails everything: one message with a way out.
  const lost = got?.done && !good.length ? bad[0]?.error : null;
  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Muted>Finds what one org has set up and the other doesn’t, and values that differ. It matches by name, never by ID, and looks at every field both orgs have: {kinds.map((k) => midway(k.title)).join(', ')}.</Muted>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <Select plain label="Other org" value={other} onChange={setOther} width={240} options={[{ value: '', label: others.length ? 'Choose an org…' : 'No other org is connected' }, ...others.map((o) => ({ value: o.username, label: o.name }))]} />
          <SecondaryButton disabled={!them || reading} onClick={() => void compare()} style={{ height: 28, fontSize: 12.5 }}>
            {reading && <Spinner size={12} />} Compare
          </SecondaryButton>
          {got && <span role="status" style={{ fontSize: 12.5, color: t.text2 }}>{reading ? `${got.list.length} of ${kinds.length} compared` : lost ? '' : all.length ? `${all.length.toLocaleString()} ${all.length === 1 ? 'difference' : 'differences'} with ${got.org.name}` : `Nothing differs from ${got.org.name} in what was compared`}</span>}
          {all.length > 0 && <span style={{ flex: 1 }} />}
          {all.length > 0 && <SearchField value={search} onChange={setSearch} placeholder="Find a difference" width={170} />}
          {all.length > 0 && <MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, `${c.cloud.name} compared`, EXPORT_COLUMNS, exportRows(all, names)))} />}
        </div>
      </div>
      {lost ? <RunError error={lost} org={got!.org} onRetry={() => void compare()} /> : bad.map((x) => <ErrorAlert key={x.kind.key}>{x.kind.title}: {errorText(x.error)}</ErrorAlert>)}
      {list.length > 0 && (
        <Grid
          head={['Kind', 'Name', names.here, names.there]}
          rows={list.slice(0, LISTED).map((d, i) => ({
            key: `${d.kind}${d.name}${i}`,
            cells: [
              <span key="k" style={{ color: t.text2 }}>{d.kind}</span>,
              <strong key="n" title={d.name} style={{ fontWeight: 600, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{d.name}</strong>,
              ...(['here', 'there'] as const).map((side): ReactNode =>
                d.where === 'differs' ? (
                  <div key={side}>{d.fields.slice(0, 8).map((f) => <div key={f.label} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}><span style={{ color: t.text2 }}>{f.label}</span> {(f[side] || 'Empty').slice(0, 160)}</div>)}{d.fields.length > 8 && <span style={{ color: t.text2 }}>and {d.fields.length - 8} more, in the file</span>}</div>
                ) : d.where === side ? 'There' : <span key={side} style={{ color: t.text2 }}>Not there</span>,
              ),
            ],
          }))}
        />
      )}
      {list.length > LISTED && <Hint>The first {LISTED} are listed. The file has all {all.length.toLocaleString()}.</Hint>}
      {q && !list.length && all.length > 0 && <Muted>No difference matches “{search.trim()}”.</Muted>}
      {got?.done && !lost && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {same.length > 0 && <Hint>The same in both: {same.map((x) => `${midway(x.kind.title)} (${x.here.toLocaleString()})`).join(', ')}.</Hint>}
          {skipped.map((x) => <Hint key={x.kind.key} tone="amber">{x.kind.title} not compared: {reason(x.skipped)}.</Hint>)}
          {good.filter((x) => x.fields.here.length || x.fields.there.length).map((x) => <Hint key={x.kind.key}>{x.kind.title}: {[x.fields.here.length && `only ${names.here} has the ${x.fields.here.length === 1 ? 'field' : 'fields'} ${x.fields.here.slice(0, 6).join(', ')}${x.fields.here.length > 6 ? '…' : ''}`, x.fields.there.length && `only ${names.there} has ${x.fields.there.slice(0, 6).join(', ')}${x.fields.there.length > 6 ? '…' : ''}`].filter(Boolean).join('; ')}. Not compared.</Hint>)}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Where to go
// ---------------------------------------------------------------------------

export function CloudGo({ c }: { c: CloudCtx }) {
  const { act } = useStore();
  const { go } = c.cloud;
  const setup = (title: string, page: string) => {
    act.toast(`Opening ${title} in ${c.org.name}`);
    act.tool(c.org, cmd.openRecord(c.org.target, `lightning/setup/${page}`), (b, target) => b.orgOpen(target, 'setupPage', false, page)).catch((e) => act.toast(`Couldn’t open ${title}: ${errorText(e)}`, 'error'));
  };
  const pages = (go.pages ?? []).flatMap((v) => PAGES.filter((p) => p.view === v));
  const also = (go.also ?? []).flatMap((k) => c.cloudAt(k) ?? []);
  const column = { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8, paddingLeft: 6 } as const;
  return (
    <>
      {go.setup.length > 0 && (
        <Section title="In Salesforce Setup" aside="Opens in your browser">
          <div style={column}>{go.setup.map(([title, page]) => <LinkButton key={page} Icon={ExternalLink} onClick={() => setup(title, page)}>{title}</LinkButton>)}</div>
        </Section>
      )}
      {pages.length > 0 && (
        <Section title="In OreiOne">
          <div style={column}>{pages.map((p) => <LinkButton key={p.view} onClick={() => act.showView(p.view)}>{p.label}</LinkButton>)}</div>
        </Section>
      )}
      {also.length > 0 && (
        <Section title="Goes with it">
          <div style={column}>{also.map((x) => <LinkButton key={x.key} onClick={() => c.open(x)}>{x.name}</LinkButton>)}</div>
        </Section>
      )}
    </>
  );
}
