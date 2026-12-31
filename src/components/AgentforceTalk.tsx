// The Agentforce page's Conversations and Cost tabs. Conversations are read only when asked, kept in the page only, and
// saved as a file only when the person saves them. The questions to Data Cloud are in agentforce-talk.ts.

import { ChevronLeft, Download, FlaskConical } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { readTalk, readTalks, readUse, type Talks } from '../lib/agentforce-load';
import { byDay, byTopic, costOf, lasts, MOST, noneAsked, noSessions, OUTCOMES, plan, pretty, RATE, summary, uncovered, words, type Day, type Outcome, type Talk } from '../lib/agentforce-talk';
import { noDataCloud } from '../lib/datacloud';
import { isProd } from '../lib/prod-lock';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Fold, Long, problemText, StartStop, type TabProps } from './Agentforce';
import { NumberField } from './Dialogs';
import { Grid, Link } from './Loyalty';
import { ErrorAlert, MenuButton, Placeholder, RunError, SHEETS, ToolButton, saveItems, useRemembered, useTableExport } from './Page';
import { Badge, SearchField, Section, Select, StatCard, StatRow } from './Panels';
import { SecondaryButton, Spinner, sheet } from './ui';
import { Note } from './DataIO';

const PERIODS = [{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }] as const;
type Period = (typeof PERIODS)[number]['value'];
const DAY = 86_400_000;
/** The length of the period that was read. */
const days = (x: { from: number; to: number }) => Math.round((x.to - x.from) / DAY);
const TONE: Record<Outcome, 'green' | 'amber' | 'red' | 'gray'> = { resolved: 'green', handed: 'amber', left: 'amber', failed: 'red', open: 'gray' };
const at = (ms: number) => (ms ? new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'No time');
const topicWord = (x: string) => (x ? words(x) : 'No topic');

/** Why there's nothing to show, when that's not an error. */
function whyNone(e: unknown): string | null {
  if (noSessions(e)) return 'This org has no session data. Turn on session tracing in Setup, under Einstein Audit, Analytics, and Monitoring. Conversations from then on show here, usually within the hour.';
  if (noDataCloud(e)) return 'Conversations are kept in Data Cloud, and this org has none, or your user can’t read it.';
  return null;
}

export function TalkTab({ org, loaded, onTest }: TabProps & { onTest: (questions: string[]) => void }) {
  const { t } = useUi();
  const { act } = useStore();
  const [period, setPeriod] = useState<Period>('7');
  const [got, setGot] = useState<(Talks & { from: number; to: number }) | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [reading, setReading] = useState(false);
  const [agent, setAgent] = useState('');
  const [topic, setTopic] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<'' | Outcome>('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Talk | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const stop = useRef(false);
  useEffect(() => () => void (stop.current = true), []);
  const table = useTableExport((file) => act.toast(`Saved ${file} in Downloads`));
  const read = async () => {
    stop.current = false;
    setReading(true);
    setError(null);
    setOpen(null);
    const to = Date.now();
    const from = to - Number(period) * DAY;
    try {
      const x = await readTalks(org, from, to, () => stop.current);
      setGot({ ...x, from, to });
      setPicked(new Set());
    } catch (e) {
      setGot(null);
      setError(e);
    }
    setReading(false);
  };
  const mine = useMemo(() => (got?.talks ?? []).filter((x) => !agent || x.agent === agent), [got, agent]);
  const sum = summary(mine);
  const topics = useMemo(() => byTopic(mine), [mine]);
  const perDay = useMemo(() => (got ? byDay(mine, got.from, got.to) : []), [mine, got]);
  // Without the topics, every question would look like one that had none.
  const topicsRead = !got?.problems.some((x) => x.what === 'the topics chosen');
  const asked = useMemo(() => (topicsRead ? uncovered(mine) : []), [mine, topicsRead]);
  const failed = mine.filter((x) => x.errors.length);
  const text = search.trim().toLowerCase();
  const list = mine.filter((x) => (topic === null || (topic ? x.topics.includes(topic) : !x.topics.length)) && (!outcome || x.outcome === outcome) && (!text || x.turns.some((y) => `${y.question}\n${y.answer}`.toLowerCase().includes(text))));
  const most = Math.max(1, ...perDay.map((d) => d.n));
  const none = error !== null ? whyNone(error) : null;
  const agents = [...new Set((got?.talks ?? []).map((x) => x.agent).filter(Boolean))];
  const labelOf = (name: string) => loaded.agents.find((a) => a.name === name)?.label ?? (name || 'Not said');
  const share = (n: number) => (sum.n ? `${Math.round((n / sum.n) * 100)}%` : '');
  if (open) return <Conversation org={org} talk={open} label={labelOf(open.agent)} onBack={() => setOpen(null)} />;
  return (
    <div style={{ ...SHEETS, flexDirection: 'column' }}>
      <div style={{ ...sheet(t), flex: '0 0 auto', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 14px', overflow: 'visible' }}>
        <Select label="Period" value={period} onChange={setPeriod} options={[...PERIODS]} plain />
        <StartStop running={reading} onStart={() => void read()} onStop={() => (stop.current = true)} label={got ? 'Read again' : 'Read conversations'} />
        <span style={{ flex: '1 1 220px', fontSize: 12.5, color: t.text2 }}>{got && !got.stopped && got.total > got.talks.length ? `The newest ${got.talks.length.toLocaleString()} of ${got.total.toLocaleString()} are shown.` : 'What people said is private: it stays on this page unless you save it.'}</span>
        {got && agents.length > 1 && <Select label="Agent" value={agent} onChange={setAgent} options={[{ value: '', label: 'All agents' }, ...agents.map((a) => ({ value: a, label: labelOf(a) }))]} width={180} />}
        {got && got.talks.length > 0 && <MenuButton Icon={Download} label="Save" items={saveItems((as) => void table.save(as, 'Agent conversations', ['Started', 'Agent', 'Channel', 'Outcome', 'Topics', 'Question', 'Answer', 'Errors'], list.flatMap((x) => x.turns.map((y) => [new Date(x.at).toISOString(), labelOf(x.agent), x.channel, OUTCOMES[x.outcome], topicWord(y.topic), y.question, y.answer, y.steps.map((p) => p.error).filter(Boolean).join('\n')]))))} />}
      </div>
      <div style={{ ...sheet(t), flex: 1, overflowY: 'auto', padding: '14px 18px', gap: 20 }}>
        {error !== null && (none ? <Placeholder>{none}</Placeholder> : <RunError error={error} org={org} onRetry={() => void read()} />)}
        {got && got.problems.length > 0 && <ErrorAlert>{problemText(got.problems)}</ErrorAlert>}
        {!got && error === null && <Placeholder>{reading ? 'Asking Data Cloud…' : 'Reads the agents’ session data from Data Cloud, which uses a few of the org’s credits.'}</Placeholder>}
        {got?.stopped && <Note tone="amber">Stopped after {got.talks.length.toLocaleString()} of {got.stopped === MOST ? `the newest ${MOST}` : got.stopped.toLocaleString()} conversations. Only those are counted here.</Note>}
        {got && !got.talks.length && !got.stopped && <Placeholder>No conversations in this period.</Placeholder>}
        {got && got.talks.length > 0 && (
          <>
            {/* The period above may have been changed since. */}
            <div style={{ marginBottom: -12, fontSize: 12, color: t.text2 }}>The {days(got)} days up to {at(got.to)}</div>
            <StatRow inner>
              <StatCard label="Conversations" value={sum.n.toLocaleString()} sub={`${sum.actions.toLocaleString()} actions`} />
              {(Object.keys(OUTCOMES) as Outcome[]).map((k) => <StatCard key={k} label={OUTCOMES[k]} value={sum.by[k].toLocaleString()} sub={share(sum.by[k])} tone={k === 'failed' && sum.by[k] ? 'red' : undefined} />)}
            </StatRow>
            {mine.some((x) => !x.said) && <div style={{ marginTop: -12, fontSize: 12, color: t.text2 }}>Salesforce often doesn’t record how a conversation ended. Then a hand-over, an error or a last question with no answer is taken from its steps, and the rest is “Not said”.</div>}
            <Section title="By day">
              <div role="img" aria-label={`Conversations by day, at most ${most} in one`} style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 72 }}>
                {perDay.map((d) => <div key={d.key} title={`${d.key}: ${d.n} conversations, ${d.errors} with an error`} style={{ flex: 1, minWidth: 2, height: `${Math.max(2, (d.n / most) * 100)}%`, borderRadius: 2, background: d.n ? t.accentText : t.divider }} />)}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: t.text2 }}><span>{perDay[0]?.key}</span><span>{perDay[perDay.length - 1]?.key}</span></div>
            </Section>
            <Section title="By topic" aside="Click one to see its conversations. One conversation can have several topics.">
              <Grid head={['Topic', 'Conversations', 'Handed over', 'Left', 'With an error']} right={[1, 2, 3, 4]} rows={topics.map((g) => ({ key: g.key || '-', cells: [topicWord(g.key), g.n, g.by.handed, g.by.left, g.errors], on: topic === g.key, onClick: () => setTopic(topic === g.key ? null : g.key) }))} />
            </Section>
            {failed.length > 0 && (
              <Section title="With an error">
                <Grid head={['Started', 'Topic', 'Step', 'Error']} rows={failed.slice(0, 50).map((x) => ({ key: x.id, cells: [at(x.at), topicWord(x.errors[0].topic), words(x.errors[0].step), <Long key="e" text={x.errors[0].error} most={160} />], onClick: () => setOpen(x) }))} />
              </Section>
            )}
            <Section title="Asked, with no topic for it" aside={asked.length ? 'Alike questions are counted together' : undefined}>
              {asked.length ? (
                <>
                  <div>
                    {asked.slice(0, 40).map((q) => (
                      <label key={q.question} style={{ display: 'flex', gap: 8, padding: '6px 0', borderTop: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.45 }}>
                        <input type="checkbox" checked={picked.has(q.question)} onChange={() => setPicked((p) => new Set(p.has(q.question) ? [...p].filter((x) => x !== q.question) : [...p, q.question]))} />
                        <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{q.question}</span>
                        <span style={{ color: t.text2 }}>{q.n === 1 ? 'Once' : `${q.n} times`}</span>
                      </label>
                    ))}
                  </div>
                  <span><ToolButton Icon={FlaskConical} disabled={!picked.size} onClick={() => onTest([...picked])}>{picked.size ? `Make a test from ${picked.size}` : 'Tick questions to make a test'}</ToolButton></span>
                </>
              ) : <span style={{ fontSize: 12.5, color: t.text2 }}>{noneAsked(mine, topicsRead)}</span>}
            </Section>
            <Section title="Conversations" aside={topic !== null ? <>Topic {topicWord(topic)} <Link onClick={() => setTopic(null)}>Show all</Link></> : undefined}>
              <div style={{ display: 'flex', gap: 8 }}>
                <SearchField value={search} onChange={setSearch} placeholder="Find in what was said" width={240} />
                <Select label="Outcome" value={outcome} onChange={setOutcome} options={[{ value: '', label: 'Any outcome' }, ...(Object.keys(OUTCOMES) as Outcome[]).map((k) => ({ value: k, label: OUTCOMES[k] }))]} />
              </div>
              {list.length ? <Grid head={['Started', 'First question', 'Topics', 'Outcome']} rows={list.slice(0, 200).map((x) => ({ key: x.id, cells: [at(x.at), <span key="q" style={{ overflowWrap: 'anywhere' }}>{(x.turns[0]?.question || 'Nothing recorded').slice(0, 120)}</span>, x.topics.map(topicWord).join(', ') || 'No topic', <Badge key="o" tone={TONE[x.outcome]}>{OUTCOMES[x.outcome]}</Badge>], onClick: () => setOpen(x) }))} /> : <Placeholder>No conversation fits.</Placeholder>}
              {list.length > 200 && <span style={{ fontSize: 12, color: t.text2 }}>The first 200 of {list.length.toLocaleString()}. Search to find others.</span>}
            </Section>
          </>
        )}
      </div>
    </div>
  );
}

function Conversation({ org, talk, label, onBack }: { org: Org; talk: Talk; label: string; onBack: () => void }) {
  const { t } = useUi();
  const [full, setFull] = useState<Talk | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let stop = false;
    readTalk(org, talk.id).then((x) => !stop && setFull(x)).catch((e: unknown) => !stop && setError(e));
    return () => {
      stop = true;
    };
  }, [talk.id]);
  const x = full ?? talk;
  const box = (text: string): ReactNode => <pre style={{ margin: 0, padding: '6px 8px', borderRadius: 6, background: t.codeBg, fontSize: 11.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 220, overflowY: 'auto' }}>{pretty(text)}</pre>;
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: 1, overflowY: 'auto', padding: '14px 18px', gap: 14 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <SecondaryButton onClick={onBack}><ChevronLeft size={14} /> All conversations</SecondaryButton>
          <b style={{ fontSize: 13.5 }}>{label}</b>
          <span style={{ fontSize: 12.5, color: t.text2 }}>{at(talk.at)}{talk.channel && `, ${talk.channel}`}{talk.version && `, ${talk.version}`}</span>
          <Badge tone={TONE[talk.outcome]}>{OUTCOMES[talk.outcome]}</Badge>
          {!full && error === null && <Spinner />}
        </div>
        {error !== null && <RunError error={error} org={org} />}
        {!x.turns.length && <Placeholder>Nothing was recorded for this conversation.</Placeholder>}
        {x.turns.map((turn, i) => (
          <section key={turn.id} style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5, lineHeight: 1.5 }}>
            <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>{i + 1}. {topicWord(turn.topic)} {turn.took !== null && <span style={{ fontWeight: 400, color: t.text2 }}>{lasts(turn.took)}</span>}</h3>
            {turn.question && <div><span style={{ color: t.text2 }}>Question: </span><Long text={turn.question} most={600} /></div>}
            {turn.steps.length > 0 && (
              <div>
                {turn.steps.map((p, k) => (
                  <Fold key={k} start={!!p.error} head={<>{p.kind === 'action' ? 'Action' : p.kind === 'model' ? 'Model' : p.kind === 'user' ? 'Person' : 'Step'} <b>{words(p.name)}</b>{p.error && <> <Badge tone="red">Failed</Badge></>}</>} aside={lasts(p.took)}>
                    {p.error && <div style={{ overflowWrap: 'anywhere' }}>{p.error}</div>}
                    {p.input && <div>What went in{box(p.input)}</div>}
                    {p.output && <div>What came out{box(p.output)}</div>}
                    {!p.input && !p.output && <span style={{ color: t.text2 }}>{full ? 'No input or output was recorded.' : 'Reading…'}</span>}
                  </Fold>
                ))}
              </div>
            )}
            <div><span style={{ color: t.text2 }}>Answer: </span>{turn.answer ? <Long text={turn.answer} most={900} /> : 'None'}</div>
          </section>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cost
// ---------------------------------------------------------------------------

interface CostPrefs {
  /** Credits for one action; null follows the org (sandbox or production). */
  credits: number | null;
  per100k: number;
  perDay: number;
  each: number;
}
const amount = (x: number) => x.toLocaleString(undefined, { maximumFractionDigits: x < 100 ? 2 : 0 });

export function CostTab({ org }: TabProps) {
  const { t } = useUi();
  const { act } = useStore();
  const [p, save] = useRemembered<CostPrefs>('mdivo-sf.agentforce-cost', (raw) => {
    const r = (raw ?? {}) as Partial<Record<keyof CostPrefs, unknown>>;
    const n = (v: unknown, or: number) => (typeof v === 'number' && v >= 0 ? v : or);
    return { credits: typeof r.credits === 'number' ? r.credits : null, per100k: n(r.per100k, RATE.per100k), perDay: n(r.perDay, 100), each: n(r.each, 3) };
  });
  const [period, setPeriod] = useState<Period>('30');
  const [used, setUsed] = useState<{ days: Day[]; from: number; to: number } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [reading, setReading] = useState(false);
  const table = useTableExport((file) => act.toast(`Saved ${file} in Downloads`));
  const usual = isProd(org) ? RATE.production : RATE.sandbox;
  const price = { credits: p.credits ?? usual, per100k: p.per100k };
  const read = async () => {
    setReading(true);
    setError(null);
    try {
      const to = Date.now();
      const from = to - Number(period) * DAY;
      setUsed({ days: await readUse(org, from, to), from, to });
    } catch (e) {
      setUsed(null);
      setError(e);
    }
    setReading(false);
  };
  // One row for each day in UTC: the first and the last are part days.
  const rows = used?.days ?? [];
  const total = rows.reduce((a, d) => ({ talks: a.talks + d.talks, actions: a.actions + d.actions }), { talks: 0, actions: 0 });
  const spent = costOf(total.actions, price);
  const next = plan(p.perDay, p.each, price);
  const none = error !== null ? whyNone(error) : null;
  const field = (label: string, value: number, max: number, set: (n: number) => void) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: t.text2 }}>{label}<NumberField label={label} value={value} min={0} max={max} width={130} onChange={set} /></label>
  );
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: 1, overflowY: 'auto', padding: '14px 18px', gap: 20 }}>
        <Section title="Price">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            {field('Credits for one action', price.credits, 10_000, (n) => save({ credits: n === usual ? null : n }))}
            {field('Price of 100,000 credits', p.per100k, 1_000_000, (n) => save({ per100k: n }))}
          </div>
          <span style={{ fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>An estimate, always. Salesforce’s Flex Credits rate card of 15 December 2026 says {RATE.production} credits for an action in production and {RATE.sandbox} in a sandbox, at $500 for 100,000. Voice actions (30 and 24) and prompts cost differently, and your contract may too. What was really used is in Digital Wallet, which only production has: <Link onClick={() => act.showView('org')}>open Org Info</Link>.</span>
        </Section>
        <Section title="What it would cost" aside="For 30 days">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            {field('Conversations a day', p.perDay, 1_000_000, (n) => save({ perDay: n }))}
            {field('Actions in each', p.each, 100, (n) => save({ each: n }))}
          </div>
          <StatRow inner>
            <StatCard label="Actions" value={amount(next.actions)} />
            <StatCard label="Credits" value={amount(next.credits)} />
            <StatCard label="Cost" value={`$${amount(next.money)}`} sub="Estimate" />
          </StatRow>
        </Section>
        <Section title="What was used">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <Select label="Period" value={period} onChange={setPeriod} options={[...PERIODS]} plain />
            <SecondaryButton disabled={reading} onClick={() => void read()}>{reading ? <Spinner /> : 'Count from session data'}</SecondaryButton>
            {used && total.talks > 0 && <MenuButton Icon={Download} label="Save" items={saveItems((as) => void table.save(as, 'Agent use', ['Day (UTC)', 'Conversations', 'Actions', 'Credits (estimate)', 'Cost in $ (estimate)'], rows.map((d) => [d.day, d.talks, d.actions, costOf(d.actions, price).credits, costOf(d.actions, price).money])))} />}
          </div>
          {error !== null && (none ? <Placeholder>{none}</Placeholder> : <RunError error={error} org={org} onRetry={() => void read()} />)}
          {used && <span style={{ marginBottom: -4, fontSize: 12, color: t.text2 }}>The {days(used)} days up to {at(used.to)}</span>}
          {used && (total.talks || total.actions ? (
            <>
              <StatRow inner>
                <StatCard label="Conversations" value={total.talks.toLocaleString()} />
                <StatCard label="Actions" value={total.actions.toLocaleString()} sub={total.talks ? `${amount(total.actions / total.talks)} a conversation` : undefined} />
                <StatCard label="Credits" value={amount(spent.credits)} sub="Estimate" />
                <StatCard label="Cost" value={`$${amount(spent.money)}`} sub="Estimate" />
              </StatRow>
              {total.talks > 0 && <span><Link onClick={() => save({ perDay: Math.max(1, Math.round(total.talks / days(used))), each: Math.max(1, Math.round(total.actions / total.talks)) })}>Use these for the estimate above</Link></span>}
              <Grid head={['Day (UTC)', 'Conversations', 'Actions', 'Credits', 'Cost']} right={[1, 2, 3, 4]} rows={rows.filter((d) => d.talks || d.actions).reverse().map((d) => ({ key: d.day, cells: [d.day, d.talks.toLocaleString(), d.actions.toLocaleString(), amount(costOf(d.actions, price).credits), `$${amount(costOf(d.actions, price).money)}`] }))} />
            </>
          ) : <Placeholder>No conversations in this period.</Placeholder>)}
        </Section>
      </div>
    </div>
  );
}
