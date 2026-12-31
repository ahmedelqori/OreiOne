// The move's Plan: how far it is, what to do with each thing, and who does it. Suggestions come first, with why.

import { ArrowLeft, Check as CheckIcon, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { assetKey, type Asset, type AssetKind } from '../lib/assets';
import { assetsOf, byKey, byKind, byWave, choiceOf, choose, count as tallyOf, DECISIONS, goes, lacking, linksOut, needsOf, share, STATUSES, type Choice, type Decision, type Status, type Tally } from '../lib/migration';
import { groupSuggestions, kindOrder, lower, REASONS, ruleOf, SOURCE_NAMES, suggest, usesOf, type Suggestion, type SuggestionGroup } from '../lib/migration-rules';
import type { Cell } from '../lib/soql';
import { useUi } from '../theme/theme';
import { Hint, Labeled, Note } from './DataIO';
import { Grid, Link } from './Loyalty';
import { DataNeeds } from './MigrateData';
import { EngChoice, EngDetail, EngHours } from './MigrateEngParts';
import { count, DECISION_TONE, Facts, named, ownersOf, scrolls, SideRow, statusText, Typed, useKept, type Desk } from './MigrateParts';
import { DataTable, matchText, Placeholder, ResultSearch, SHEETS, useFindShortcut, useTableView, type TableSort } from './Page';
import { ago, Badge, Meter, Section, Select } from './Panels';
import { cut } from './TaskParts';
import { IconButton, PrimaryButton, SecondaryButton, sheet } from './ui';

const ROWS = 500;
const options = <K extends string>(of: Record<K, string>) => (Object.keys(of) as K[]).map((value) => ({ value, label: of[value] }));
const WAVES = 12;
const waves = [{ value: '0', label: 'No wave' }, ...Array.from({ length: WAVES }, (_, i) => ({ value: String(i + 1), label: `Wave ${i + 1}` }))];

export function MigratePlan({ desk, shown }: { desk: Desk; shown: { asset: Asset; n: number } | null }) {
  const { m } = desk;
  const { t } = useUi();
  const [kind, setKind] = useKept<AssetKind | null>(`plan ${m.id}`, null);
  const [open, setOpen] = useState<string | null>(null);
  const asked = useRef(0);
  useEffect(() => {
    if (!shown || shown.n === asked.current) return;
    asked.current = shown.n;
    setKind(shown.asset.kind);
    setOpen(assetKey(shown.asset));
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps

  // The dates in a suggestion don't move while the page is open.
  const [now] = useState(() => Date.now());
  const { eng } = desk;
  const facts = useMemo(() => ({ by: byKey(m), out: linksOut(assetsOf(m)), uses: usesOf(m, now, eng) }), [m.sources, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const suggestions = useMemo(() => suggest(m, now, eng, facts.uses), [m.sources, m.choices, facts]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => groupSuggestions(suggestions, m), [suggestions, m.sources]); // eslint-disable-line react-hooks/exhaustive-deps
  const kinds = useMemo(() => byKind(m).sort((a, b) => kindOrder(a.kind, b.kind)), [m.sources, m.choices]); // eslint-disable-line react-hooks/exhaustive-deps
  const accept = (list: readonly Suggestion[]) => desk.change((x) => list.reduce((p, s) => choose(p, [s.key], { decision: s.decision, why: s.why, ...(s.into ? { into: s.into } : {}) }), x));
  const show = (key: string) => {
    const a = facts.by.get(key);
    if (!a) return;
    setKind(a.kind);
    setOpen(key);
  };
  const asset = open ? facts.by.get(open) : undefined;
  const ctx: Ctx = { ...facts, desk, suggestions: new Map(suggestions.map((s) => [s.key, s])), accept, show };
  if (!facts.by.size) return <div style={SHEETS}><div style={{ ...sheet(t), flex: 1 }}><Placeholder>Nothing is in this move yet. Read the source again from “This move”.</Placeholder></div></div>;
  return (
    <div style={SHEETS}>
      <nav aria-label="Kinds" style={{ ...sheet(t), flex: '0 0 190px', padding: 6, overflowY: 'auto' }}>
        <SideRow on={kind === null} label="Overview" onPick={() => { setKind(null); setOpen(null); }} />
        {kinds.map(({ kind: k, tally }) => <SideRow key={k} on={k === kind} label={ruleOf(k).many} end={tally.open ? `${tally.open.toLocaleString()} open` : `${Math.floor(share(tally) * 100)}%`} tone={tally.open ? undefined : share(tally) === 1 ? 'green' : undefined} onPick={() => { setKind(k); setOpen(null); }} />)}
      </nav>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        {asset ? <One key={open} ctx={ctx} asset={asset} onBack={() => setOpen(null)} /> : kind ? <List key={kind} ctx={ctx} kind={kind} groups={groups.filter((g) => g.kind === kind)} /> : <Overview ctx={ctx} kinds={kinds} groups={groups} onKind={setKind} />}
      </div>
    </div>
  );
}

interface Ctx {
  desk: Desk;
  by: Map<string, Asset>;
  out: Map<string, string[]>;
  uses: ReturnType<typeof usesOf>;
  suggestions: Map<string, Suggestion>;
  accept: (list: readonly Suggestion[]) => void;
  show: (key: string) => void;
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

function Overview({ ctx, kinds, groups, onKind }: { ctx: Ctx; kinds: { kind: AssetKind; tally: Tally }[]; groups: SuggestionGroup[]; onKind: (k: AssetKind) => void }) {
  const { m } = ctx.desk;
  const all = tallyOf(m, [...ctx.by.keys()]);
  const inWaves = byWave(m);
  const short = useMemo(() => lacking(m, ctx.out), [m.choices, ctx.out]); // eslint-disable-line react-hooks/exhaustive-deps
  const row = (label: ReactNode, key: string, x: Tally) => ({
    key,
    cells: [label, x.total.toLocaleString(), x.open || '', x.leave || '', x.todo || '', x.doing || '', x.check || '', x.done || '', <div key="m" style={{ width: 90, display: 'inline-flex', alignItems: 'center', gap: 8 }}><span style={{ flex: 1 }}><Meter value={share(x)} tone={share(x) === 1 ? 'green' : 'accent'} label={`${Math.floor(share(x) * 100)}% finished`} /></span>{Math.floor(share(x) * 100)}%</div>],
  });
  const head = ['', 'Total', 'To decide', 'Left behind', 'To do', 'Doing', 'To check', 'Done', 'Finished'];
  return (
    <div style={scrolls}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{all.open ? `${count(all.open, 'thing is', 'things are')} still to decide, of ${all.total.toLocaleString()}` : `Everything is decided: ${count(all.total - all.leave, 'thing goes', 'things go')} over, ${all.leave.toLocaleString()} ${all.leave === 1 ? 'stays' : 'stay'}`}</h2>
        <Hint>{m.sources.map((s) => { const old = s.assets.filter((a) => a.readAt).length; return `${SOURCE_NAMES[s.source]}${s.name && s.name !== SOURCE_NAMES[s.source] ? `, ${s.name}` : ''}, read ${ago(s.at)}${old ? `, ${old.toLocaleString()} of its things before that` : ''}`; }).join('. ')}.</Hint>
      </div>
      {short.length > 0 && <Note tone="amber">{named(short.map((l) => ctx.by.get(l.key)!.name))} {short.length === 1 ? 'needs' : 'need'} something that stays behind or isn’t decided: {named([...new Set(short.flatMap((l) => l.needs))].map((k) => ctx.by.get(k)!.name))}. Open one to take what it needs along.</Note>}
      {ctx.desk.eng && <EngHours desk={ctx.desk} />}
      {groups.length > 0 && <Groups ctx={ctx} groups={groups} />}
      <Section title="By kind"><Grid head={head} right={[1, 2, 3, 4, 5, 6, 7, 8]} rows={kinds.map(({ kind, tally }) => row(<Link key="k" onClick={() => onKind(kind)}>{ruleOf(kind).many}</Link>, kind, tally))} /></Section>
      <Section title="By wave" aside="Only what goes over">{inWaves.length ? <Grid head={head} right={[1, 2, 3, 4, 5, 6, 7, 8]} rows={inWaves.map(({ wave, tally }) => row(wave ? `Wave ${wave}` : 'No wave yet', String(wave), tally))} /> : <Hint>Nothing goes over yet. Decide first, then put things in waves: what goes live together.</Hint>}</Section>
    </div>
  );
}

/** Suggestions: all of a kind with one button, or each on its own. */
function Groups({ ctx, groups }: { ctx: Ctx; groups: SuggestionGroup[] }) {
  const { t } = useUi();
  const [open, setOpen] = useState<string | null>(null);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <Section title="Suggestions" aside={`${total.toLocaleString()}. Nothing is decided until you accept it`}>
      <div style={{ border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden' }}>
        {groups.map((g, i) => {
          const rule = ruleOf(g.kind);
          const on = open === g.id;
          return (
            <div key={g.id} style={{ borderTop: i ? `1px solid ${t.divider}` : 0 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px', padding: '8px 10px 8px 14px' }}>
                <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : g.id)} style={{ flex: '1 1 240px', minWidth: 0, padding: 0, border: 0, background: 'none', color: t.text, textAlign: 'left', fontSize: 13, lineHeight: 1.4 }}>
                  <strong style={{ fontWeight: 600 }}>{DECISIONS[g.decision]}{g.decision === 'merge' ? '' : ':'} {count(g.items.length, lower(rule.one), lower(rule.many))}</strong>
                  <span style={{ ...cut, display: 'block', fontSize: 12, color: t.text2 }}>{REASONS[g.reason]}. {on ? 'Hide them' : `Show ${g.items.length === 1 ? 'it' : 'them'}`}</span>
                </button>
                <SecondaryButton onClick={() => ctx.accept(g.items)} style={{ height: 26, fontSize: 12.5 }}>{g.items.length === 1 ? 'Accept' : `Accept all ${g.items.length.toLocaleString()}`}</SecondaryButton>
              </div>
              {on && (
                <div style={{ maxHeight: 300, overflowY: 'auto', padding: '0 10px 8px 14px' }}>
                  {g.items.map((s) => <Suggested key={s.key} ctx={ctx} s={s} />)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function Suggested({ ctx, s }: { ctx: Ctx; s: Suggestion }) {
  const { t } = useUi();
  const a = ctx.by.get(s.key)!;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '5px 0', fontSize: 12.5, lineHeight: 1.45 }}>
      <span style={{ flex: '1 1 0', minWidth: 0 }}>
        <Link onClick={() => ctx.show(s.key)} title={a.name}>{a.name}</Link>
        <span style={{ display: 'block', color: t.text2, overflowWrap: 'anywhere' }}>{s.into ? `Into “${ctx.by.get(s.into)?.name ?? s.into}”. ` : ''}{s.why}</span>
      </span>
      <IconButton label={`Accept for ${a.name}`} onClick={() => ctx.accept([s])}><CheckIcon size={14} strokeWidth={2.2} /></IconButton>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The things of one kind
// ---------------------------------------------------------------------------

function List({ ctx, kind, groups }: { ctx: Ctx; kind: AssetKind; groups: SuggestionGroup[] }) {
  const { desk, by, uses } = ctx;
  const { m } = desk;
  const { t } = useUi();
  const rule = ruleOf(kind);
  const input = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<TableSort>(null);
  const [filter, setFilter] = useState<Decision | ''>('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  useFindShortcut(desk.visible, input);
  const table = useMemo(() => {
    const list = assetsOf(m).filter((a) => a.kind === kind && (!filter || choiceOf(m, assetKey(a)).decision === filter));
    const rows = list.map((a): Cell[] => {
      const k = assetKey(a);
      const c = choiceOf(m, k);
      const s = ctx.suggestions.get(k);
      return [a.name, c.decision === 'merge' && c.into ? `Merge into ${by.get(c.into)?.name ?? 'something that’s gone'}` : DECISIONS[c.decision], c.decision === 'open' ? (s ? `Suggested: ${DECISIONS[s.decision].replace('…', '')}. ${s.why}` : 'Nothing shows what to do') : (c.why ?? ''), statusText(m, a), c.owner ?? '', c.wave || null, uses.get(k)?.why ?? '', (a.updatedAt ?? '').slice(0, 10), c.note ?? ''];
    });
    return { list, rows, of: new Map(rows.map((r, i) => [r, list[i]!])) };
  }, [m.sources, m.choices, kind, filter, ctx.suggestions]); // eslint-disable-line react-hooks/exhaustive-deps
  const view = useTableView(table.rows, sort, search);
  const keys = [...picked].filter((k) => by.has(k));
  const set = (change: Partial<Choice>) => {
    desk.change((x) => choose(x, keys, change));
  };
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 14px 10px 18px', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ flex: '1 1 170px', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{rule.many}</h2>
          <Hint>{view.searching ? matchText(view.matching.length, table.rows.length, 'thing', 'things') : `Each becomes ${rule.becomes}`}{view.shown.length > ROWS ? `. The first ${ROWS} show` : ''}</Hint>
        </div>
        <Select label="Decision" value={filter} onChange={setFilter} options={[{ value: '', label: 'Every decision' }, ...options(DECISIONS).map((o) => ({ ...o, label: o.label.replace('…', '') }))]} />
        <ResultSearch value={search} onChange={setSearch} rows={table.rows.length} inputRef={input} width={170} />
      </div>
      {keys.length > 0 && (
        <div role="toolbar" aria-label="For the chosen ones" style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 14px 8px 18px', borderBottom: `1px solid ${t.divider}`, background: t.codeBg }}>
          <strong style={{ fontSize: 12.5, fontWeight: 600 }}>{keys.length.toLocaleString()} chosen</strong>
          <Select plain label="Decide" value="" onChange={(v) => v && set({ decision: v as Decision })} options={[{ value: '', label: 'Decide…' }, ...options(DECISIONS).filter((o) => o.value !== 'merge' && (o.value !== 'bridge' || kind === 'journey'))]} />
          <Select plain label="Status" value="" onChange={(v) => v && set({ status: v as Status })} options={[{ value: '', label: 'Status…' }, ...options(STATUSES)]} />
          <Select plain label="Wave" value="" onChange={(v) => v && set({ wave: Number(v) })} options={[{ value: '', label: 'Wave…' }, ...waves]} />
          <Typed label="Owner" value="" placeholder="Owner…" options={ownersOf(m)} onKeep={(owner) => set({ owner })} style={{ width: 120 }} />
          {keys.some((k) => ctx.suggestions.has(k)) && <SecondaryButton style={{ height: 28, fontSize: 12.5 }} onClick={() => ctx.accept(keys.flatMap((k) => ctx.suggestions.get(k) ?? []))}>Accept the suggestions</SecondaryButton>}
          <IconButton label="Choose none" onClick={() => setPicked(new Set())}><X size={14} /></IconButton>
        </div>
      )}
      <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}>
        {groups.length > 0 && !filter && !view.searching && <div style={{ padding: '12px 18px 14px' }}><Groups ctx={ctx} groups={groups} /></div>}
        {view.shown.length ? (
          <DataTable
            columns={[rule.one, 'Decision', 'Why', 'Status', 'Owner', 'Wave', 'Use', 'Changed', 'Note']}
            rows={view.shown}
            max={ROWS}
            sort={sort}
            onSort={setSort}
            marks={view.terms}
            pick={{ keyOf: (r) => { const a = table.of.get(r); return a ? assetKey(a) : null; }, picked, onChange: setPicked }}
            open={{ isOpen: () => false, onOpen: (r) => { const a = table.of.get(r); if (a) ctx.show(assetKey(a)); } }}
          />
        ) : (
          <Placeholder>Nothing matches.</Placeholder>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// One thing
// ---------------------------------------------------------------------------

function One({ ctx, asset: a, onBack }: { ctx: Ctx; asset: Asset; onBack: () => void }) {
  const { desk, by, out, uses } = ctx;
  const { m, eng } = desk;
  const { t } = useUi();
  const key = assetKey(a);
  const c = choiceOf(m, key);
  const s = ctx.suggestions.get(key);
  const rule = ruleOf(a.kind);
  const set = (change: Partial<Choice>) => desk.change((x) => choose(x, [key], change));
  const needs = needsOf(key, out);
  const usedBy = [...out].filter(([, list]) => list.includes(key)).map(([k]) => k);
  const missing = needs.filter((k) => !goes(choiceOf(m, k)));
  const form = a.kind === 'form' || a.kind === 'form-handler';
  const siblings = [...by.values()].filter((x) => x.kind === a.kind && x !== a).sort((x, y) => x.name.localeCompare(y.name));
  const link = (k: string) => {
    const x = by.get(k)!;
    const d = choiceOf(m, k).decision;
    return (
      <div key={k} style={{ display: 'flex', alignItems: 'baseline', gap: 8, fontSize: 13 }}>
        <span style={{ minWidth: 0, ...cut }}><Link onClick={() => ctx.show(k)} title={x.name}>{x.name}</Link></span>
        <Hint>{lower(ruleOf(x.kind).one)}</Hint>
        <Badge tone={DECISION_TONE[d]}>{DECISIONS[d].replace('…', '')}</Badge>
      </div>
    );
  };
  /** Each one the way its kind goes over. */
  const along = () => desk.change((x) => missing.reduce((p, k) => { const d = ruleOf(by.get(k)!.kind).decision; return d === 'leave' ? p : choose(p, [k], { decision: d === 'open' ? 'rebuild' : d, why: `${rule.one} “${a.name}” needs it`, wave: choiceOf(p, k).wave || c.wave }); }, x));
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: `1px solid ${t.divider}` }}>
        <SecondaryButton onClick={onBack} style={{ height: 28 }}><ArrowLeft size={13} strokeWidth={2} aria-hidden /> {rule.many}</SecondaryButton>
        <h2 style={{ flex: '1 1 200px', minWidth: 0, margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{a.name}</h2>
        <Badge tone={DECISION_TONE[c.decision]}>{DECISIONS[c.decision].replace('…', '')}</Badge>
      </div>
      <div style={scrolls}>
        {s && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: t.bannerRadius, background: t.codeBg, fontSize: 13, lineHeight: 1.45 }}>
            <span style={{ flex: '1 1 260px', minWidth: 0 }}><strong style={{ fontWeight: 600 }}>Suggested: {DECISIONS[s.decision].replace('…', '')}{s.into ? ` “${by.get(s.into)?.name}”` : ''}.</strong> {s.why}.</span>
            <PrimaryButton onClick={() => ctx.accept([s])} style={{ height: 28 }}>Accept</PrimaryButton>
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, alignItems: 'end' }}>
          <Labeled label="Decision"><Select plain label="Decision" value={c.decision} onChange={(decision) => set({ decision, ...(decision === 'merge' && !c.into && siblings[0] ? { into: assetKey(siblings[0]) } : {}) })} options={options(DECISIONS).filter((o) => (o.value !== 'merge' || siblings.length > 0) && (o.value !== 'bridge' || a.kind === 'journey'))} width="100%" /></Labeled>
          {c.decision === 'merge' && <Labeled label="Into"><Select plain label="Into" value={c.into ?? ''} onChange={(into) => set({ into })} options={[...(c.into && by.has(c.into) && !siblings.includes(by.get(c.into)!) ? [by.get(c.into)!] : []), ...siblings].map((x) => ({ value: assetKey(x), label: x.name }))} width="100%" /></Labeled>}
          {goes(c) && <Labeled label="Status"><Select plain label="Status" value={c.status} onChange={(status) => set({ status })} options={options(STATUSES)} width="100%" /></Labeled>}
          {goes(c) && <Labeled label="Owner"><Typed label="Owner" value={c.owner ?? ''} options={ownersOf(m)} onKeep={(owner) => set({ owner })} /></Labeled>}
          {goes(c) && <Labeled label="Wave"><Select plain label="Wave" value={String(c.wave)} onChange={(w) => set({ wave: Number(w) })} options={waves} width="100%" /></Labeled>}
          {eng?.by.has(key) && <EngChoice desk={desk} asset={a} />}
        </div>
        {goes(c) && missing.length > 0 && (
          <Note tone="amber">
            <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <span style={{ flex: '1 1 240px' }}>This also needs {named(missing.map((k) => by.get(k)!.name), 5)}, which {missing.length === 1 ? 'stays behind or isn’t' : 'stay behind or aren’t'} decided.</span>
              <SecondaryButton onClick={along} style={{ height: 26, fontSize: 12.5 }}>Take {missing.length === 1 ? 'it' : 'them'} along</SecondaryButton>
            </span>
          </Note>
        )}
        <Labeled label={c.decision === 'leave' ? 'Why it stays' : 'Note'}><Typed label="Note" lines={2} value={c.note ?? ''} onKeep={(note) => set({ note })} placeholder={goes(c) ? 'What to watch out for, or why it isn’t done' : ''} /></Labeled>
        {goes(c) && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
            {form && (['product', 'audience', 'type'] as const).map((k) => <Labeled key={k} label={{ product: 'Product', audience: 'Audience', type: 'Type' }[k]}><Typed label={k} value={c[k] ?? ''} options={[...new Set(siblings.map((x) => choiceOf(m, assetKey(x))[k] ?? '').filter(Boolean))]} onKeep={(v) => set({ [k]: v })} /></Labeled>)}
            <Labeled label={a.kind === 'file' || a.kind === 'landing-page' ? 'New address' : 'New place'}><Typed label="New place" value={c.place ?? ''} onKeep={(place) => set({ place })} placeholder={a.kind === 'file' ? 'https://' : 'Its name or address there'} /></Labeled>
            {form && <Labeled label="Pages it’s on, one per line" style={{ gridColumn: '1 / -1' }}><Typed label="Pages it’s on" lines={2} value={c.pages ?? ''} onKeep={(pages) => set({ pages })} placeholder="https://www.acme.example/contact" /></Labeled>}
          </div>
        )}
        {eng?.by.has(key) && <EngDetail desk={desk} asset={a} />}
        {goes(c) && <DataNeeds desk={desk} asset={key} />}
        {needs.length > 0 && <Section title="What it needs" aside={String(needs.length)}>{needs.slice(0, 30).map(link)}{needs.length > 30 && <Hint>And {needs.length - 30} more.</Hint>}</Section>}
        {usedBy.length > 0 && <Section title="What uses it" aside={String(usedBy.length)}>{usedBy.slice(0, 30).map(link)}{usedBy.length > 30 && <Hint>And {usedBy.length - 30} more.</Hint>}</Section>}
        <Section title="What was read">
          <Facts
            rows={[
              ['It becomes', eng?.verdicts.get(key)?.becomes ?? rule.becomes], ['Use', uses.get(key)?.why], ['Decided because', c.why], ['Address', a.detail?.url], ['Subject', a.detail?.subject], ['Campaign', a.campaign], ['Folder', a.folder],
              ['Fields', a.detail?.fields?.map((f) => `${f.label || f.name}${f.hidden ? ' (hidden)' : ''}`).join(', ')], ['What happens after', a.detail?.actions?.join(', ')], ['State', a.state], ['Last changed', a.updatedAt && `${a.updatedAt.slice(0, 10)}${a.updatedBy ? ` by ${a.updatedBy}` : ''}`], ...(a.detail?.more ?? []),
            ]}
          />
          {form && !a.detail?.actions && <Hint>What happens after a submission wasn’t in what was read. Look at the form there, and note it.</Hint>}
        </Section>
      </div>
    </>
  );
}
