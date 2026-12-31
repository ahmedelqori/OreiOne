// The move's Journeys, for Marketing Cloud Engagement: whether each is rebuilt or stays and gets its people from Data
// Cloud, its steps beside the flow's, and a draft of the flow to finish by hand.

import { FileDown } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { choiceOf, choose, DECISIONS, type Decision } from '../lib/migration';
import { factOf } from '../lib/migration-eng';
import { draftFlow, entryPart, familyOfJourney, FITS, flowNames, partOf, partRows, type Fit } from '../lib/migration-eng-journey';
import { bridgeable, hoursOf, type EngFacts } from '../lib/migration-eng-rules';
import { stepType } from '../lib/marketing';
import { START, type Flow } from '../lib/flow-picture';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Canvas, readPair, type Mark } from './FlowPicture';
import { Grid, Link } from './Loyalty';
import { hoursWords, Said } from './MigrateEngParts';
import { count, DECISION_TONE, Facts, scrolls, SideRow, Steps, useKept, type Desk } from './MigrateParts';
import { Placeholder, ResultSearch, SHEETS, ToolButton, useFindShortcut } from './Page';
import { Badge, Section, Select } from './Panels';
import { PrimaryButton, SecondaryButton, sheet } from './ui';

/** A picture of more steps than this takes long to draw and can't be read. */
const DRAWN = 250;
const FIT_TONE: Record<Fit, Mark['tone']> = { same: 'green', other: 'amber', none: 'red' };
const FIT_WORD: Record<Fit, string> = { same: 'Equal', other: 'Another way', none: 'No equal' };

export function MigrateEngJourneys({ desk, eng }: { desk: Desk; eng: EngFacts }) {
  const { t } = useUi();
  const { m } = desk;
  const [open, setOpen] = useKept<string | null>(`journeys ${m.id}`, null);
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<'live' | 'all'>('live');
  const input = useRef<HTMLInputElement>(null);
  useFindShortcut(desk.visible, input);
  const all = useMemo(() => Object.keys(eng.eng.journeys).map((k) => ({ k, name: eng.by.get(k)?.name ?? k, live: eng.seen.get(k)?.use !== 'dead' })).sort((a, b) => a.name.localeCompare(b.name)), [eng]);
  const list = all.filter((j) => (show === 'all' || j.live) && j.name.toLowerCase().includes(search.trim().toLowerCase()));
  const at = open && eng.eng.journeys[open] ? open : (list[0]?.k ?? null);
  if (!all.length) return <div style={SHEETS}><div style={{ ...sheet(t), flex: 1 }}><Placeholder>No journey was read from Marketing Cloud Engagement.</Placeholder></div></div>;
  return (
    <div style={SHEETS}>
      <nav aria-label="Journeys" style={{ ...sheet(t), flex: '0 1 230px', minWidth: 180, gap: 6, padding: 6 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <ResultSearch value={search} onChange={setSearch} rows={all.length} inputRef={input} />
          <Select plain label="Which" value={show} onChange={setShow} width="100%" options={[{ value: 'live', label: 'Running or paused' }, { value: 'all', label: 'Drafts and stopped too' }]} />
        </div>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
          {list.slice(0, 300).map((j) => { const d = choiceOf(m, j.k).decision; return <SideRow key={j.k} on={j.k === at} label={j.name} end={d === 'open' ? 'Open' : { move: 'Move', rebuild: 'Rebuild', bridge: 'Keep', leave: 'Leave', merge: 'Merge' }[d]} tone={DECISION_TONE[d]} onPick={() => setOpen(j.k)} />; })}
          {!list.length && <Hint>Nothing matches.</Hint>}
          {list.length > 300 && <Hint>And {(list.length - 300).toLocaleString()} more: search.</Hint>}
        </div>
      </nav>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>{at ? <One key={at} desk={desk} eng={eng} k={at} /> : <Placeholder>Nothing matches.</Placeholder>}</div>
    </div>
  );
}

function One({ desk, eng, k }: { desk: Desk; eng: EngFacts; k: string }) {
  const { act } = useStore();
  const { t } = useUi();
  const { m } = desk;
  const a = eng.by.get(k)!;
  const j = eng.eng.journeys[k]!;
  const v = eng.verdicts.get(k)!;
  const c = choiceOf(m, k);
  const [big, setBig] = useState(j.steps.length <= DRAWN);
  const [picked, setPicked] = useState<string | null>(null);
  const flow = useMemo(() => flowNames(eng), [eng]).get(k);
  const draft = useMemo(() => draftFlow(a.name, j, { version: factOf(a, 'Version'), again: factOf(a, 'Coming in again'), flow }), [a, j, flow]);
  const rows = useMemo(() => partRows(j), [j]);
  const pictures = useMemo(() => {
    if (!big) return null;
    const nodes: Flow['nodes'] = [{ id: START, kind: 'Entry', label: j.entry.words }, ...j.steps.map((s) => ({ id: s.key, kind: stepType(s.type), label: s.name || stepType(s.type) }))];
    const known = new Set(j.steps.map((s) => s.key));
    const edges: Flow['edges'] = [{ from: START, to: j.first || j.steps[0]?.key || null, label: '', fault: false }, ...j.steps.flatMap((s) => s.ways.map((w) => ({ from: s.key, to: w.to && known.has(w.to) ? w.to : null, label: s.ways.length > 1 ? w.label || (w.kind === 'other' ? 'Everyone else' : '') : '', fault: false })))];
    const marks = new Map<string, Mark>(j.steps.map((s) => { const { fit } = partOf(s.type); return [s.key, { word: FIT_WORD[fit], tone: FIT_TONE[fit] }]; }));
    // A wait for some time has only one way on: its event leads nowhere by itself.
    const flow = readPair(null, draft.xml)?.now;
    return { now: { nodes, edges }, marks, next: flow ? { nodes: flow.nodes, edges: flow.edges.filter((e) => e.to || e.label !== 'el_0').map((e) => (e.label === 'Default Path' ? { ...e, label: '' } : e)) } : null };
  }, [big, j, draft]);
  const todo = useMemo(() => new Map<string, Mark>((pictures?.next?.nodes ?? []).filter((n) => /^To do:/.test(n.label)).map((n) => [n.id, { word: 'To do', tone: 'amber' }])), [pictures]);
  const set = (decision: Decision) => desk.change((x) => choose(x, [k], { decision, why: decision === v.decision ? v.why : undefined }));
  const twin = familyOfJourney(eng.eng).get(k);
  const table = eng.eng.tables[j.entry.table]?.name;
  const canvas = { height: 380, display: 'flex', flexDirection: 'column', minWidth: 0, border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden' } as const;
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 14px 10px 18px', borderBottom: `1px solid ${t.divider}` }}>
        <h2 style={{ flex: '1 1 200px', minWidth: 0, margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{a.name}</h2>
        <Badge tone={DECISION_TONE[c.decision]}>{DECISIONS[c.decision].replace('…', '')}</Badge>
        <ToolButton Icon={FileDown} onClick={() => void act.saveFile(`${draft.name}.flow-meta`, 'xml', draft.xml)}>Save the draft flow</ToolButton>
      </div>
      <div style={scrolls}>
        <Section title="Rebuild it, or keep it where it is" aside={`Suggested: ${DECISIONS[v.decision].replace('…', '')}`}>
          <Hint>{v.why}{/[.]$/.test(v.why) ? '' : '.'} {eng.seen.get(k)?.why}.</Hint>
          <div role="group" aria-label="Decision" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {(['rebuild', 'bridge', 'leave'] as const).map((d) => {
              const words = `${DECISIONS[d]}${d === 'leave' ? '' : `, ${hoursWords(hoursOf(choose(m, [k], { decision: d, hours: undefined }), eng, k))}`}`;
              return c.decision === d ? <PrimaryButton key={d} aria-pressed onClick={() => set(d)}>{words}</PrimaryButton> : <SecondaryButton key={d} aria-pressed={false} onClick={() => set(d)}>{words}</SecondaryButton>;
            })}
          </div>
          {twin && twin !== k && <Hint>Its steps are nearly the same as those of <Link onClick={() => desk.onShow(eng.by.get(twin)!)}>{eng.by.get(twin)?.name}</Link>. Rebuild that one first, then copy the flow.</Hint>}
        </Section>
        {c.decision === 'bridge' && <Bridge j={j} table={table} entry={j.entry.kind} />}
        <Section title="Its steps, one by one" aside={`${count(j.steps.length, 'step', 'steps')}, it starts with: ${j.entry.words}`}>
          <Grid head={['Here', 'How often', '', 'In a flow', 'What’s different']} right={[1]} rows={[{ part: entryPart(j), what: 'Its start', n: 1, steps: [] as string[] }, ...rows].map((r, i) => ({ key: `${i}`, cells: [<span key="w" title={r.steps.join(', ')}>{r.what}</span>, r.n.toLocaleString(), <Badge key="b" tone={{ green: 'green', amber: 'amber', red: 'red' }[FIT_TONE[r.part.fit]] as 'green'}>{FITS[r.part.fit]}</Badge>, <span key="n" style={{ display: 'block', minWidth: 130, whiteSpace: 'normal' }}>{r.part.next}</span>, <span key="h" style={{ display: 'block', minWidth: 230, whiteSpace: 'normal' }}>{r.part.how}</span>] }))} />
          {!!(j.exits.length + j.goals.length) && <Facts rows={[['People leave when', j.exits.join('; ')], ['Its goal', j.goals.join('; ')]]} />}
        </Section>
        <Section title="Side by side" aside="Nothing in the draft sends anything">
          {pictures ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
              <figure style={{ margin: 0, minWidth: 0 }}><figcaption style={{ padding: '0 0 6px', fontSize: 12.5 }}>The journey</figcaption><div style={canvas}><Canvas flow={pictures.now} marks={pictures.marks} zoom={null} picked={picked} onPick={setPicked} label="The journey’s steps" /></div></figure>
              <figure style={{ margin: 0, minWidth: 0 }}><figcaption style={{ padding: '0 0 6px', fontSize: 12.5 }}>The draft flow: {draft.steps - draft.todo} of {count(draft.steps, 'step', 'steps')} written</figcaption><div style={canvas}>{pictures.next ? <Canvas flow={pictures.next} marks={todo} zoom={null} picked={null} onPick={() => {}} label="The draft flow’s steps" /> : <Placeholder>The draft can’t be drawn.</Placeholder>}</div></figure>
            </div>
          ) : <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}><Hint>A picture of {j.steps.length.toLocaleString()} steps takes a while, and is hard to read.</Hint><SecondaryButton onClick={() => setBig(true)}>Draw it anyway</SecondaryButton></div>}
        </Section>
        <Section title="To finish in the draft" aside={draft.todo ? `${count(draft.todo, 'step is', 'steps are')} called “To do”` : undefined}>
          <Steps items={draft.notes} />
          <Note tone="amber">The file is a draft, and stays one when it’s deployed. Salesforce hasn’t checked it yet: deploy it to a sandbox first.</Note>
        </Section>
        <Section title="Where this comes from"><Said keys={['stays', 'elements', 'events', 'flowTypes', 'exits']} /></Section>
      </div>
    </>
  );
}

function Bridge({ j, table, entry }: { j: Parameters<typeof bridgeable>[0]; table: string | undefined; entry: string }) {
  if (!bridgeable(j)) return <Note tone="amber">This journey starts by itself, not from a data extension or an API event. To feed it from Data Cloud, it needs a new version with another entry.</Note>;
  return (
    <Section title="How it’s fed from Data Cloud">
      <Steps
        items={
          entry === 'api'
            ? ['Make a flow that starts when the thing happens in Salesforce, and end it with “Send to Journey”.', 'Choose this journey there. It has to be active, and to start from its API event.', 'Send the columns its messages and decisions use along with each person.']
            : [`Make a segment of the people who are in ${table ? `“${table}”` : 'its data extension'} now.`, 'Activate it to Marketing Cloud Engagement, with the columns the journey’s messages and decisions use.', 'Make a new version of the journey that starts from the data extension the activation fills, in Shared Data Extensions, Data 360 Segments.', 'Set it so that nobody comes in twice, because each publish writes all the rows again.', 'Compare the numbers of both for a few days. Then stop the query that filled the old one.']
        }
      />
      <Said keys={entry === 'api' ? ['sendToJourney', 'sendEmail'] : ['activation', 'delay', 'noReentry', 'sendEmail']} />
    </Section>
  );
}
