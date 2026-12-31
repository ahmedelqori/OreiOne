// Marketing Cloud's journeys: which ones run, the steps of one, and what failed in it lately.

import { FileDown } from 'lucide-react';
import { useState } from 'react';
import { EVENT_COLUMNS, eventCells, journeyStatus, journeyTone, readHistory, readJourney, readJourneys, type Journey, type JourneyDetail, type Step } from '../lib/marketing';
import { plural } from '../lib/orgs';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Grid } from './Loyalty';
import { Answer, Events, Failed, Names, Title, useAsk } from './MarketingParts';
import { MenuButton, PickHint, Placeholder, saveItems, SHEETS, useTableExport, Working } from './Page';
import { ago, Section, Select, Tabs } from './Panels';
import { sheet } from './ui';

const stateOf = (j: Journey) => (j.running ? `${journeyStatus(j.status)} · version ${j.version}. Version ${j.running.version} is running` : `${journeyStatus(j.status)} · version ${j.version}`);

export function JourneysTab({ account, visible, tick, onContact }: { account: string; visible: boolean; tick: number; onContact: (key: string) => void }) {
  const { t } = useUi();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const newest = useAsk(visible, tick, (b) => b.marketingJourneys(account, false));
  const running = useAsk(visible, tick, (b) => b.marketingJourneys(account, true));
  const all = newest.data ? readJourneys(newest.data.items, running.data?.items ?? null) : [];
  const states = (j: Journey) => [journeyStatus(j.status), ...(j.running ? ['Running'] : [])];
  const known = [...new Set(all.flatMap(states))].sort();
  const words = search.trim().toLowerCase();
  const shown = all.filter((j) => (!known.includes(status) || states(j).includes(status)) && j.name.toLowerCase().includes(words));
  const open = all.find((j) => j.id === picked) ?? null;
  return (
    <div style={SHEETS}>
      <Names
        items={shown.map((j) => ({ key: j.id, title: j.name, tone: j.running ? 'green' : journeyTone(j.status), sub: <>{stateOf(j)}{j.modified && <span style={{ color: t.text2 }}> · changed {ago(j.modified)}</span>}</> }))}
        picked={picked}
        onPick={setPicked}
        search={search}
        onSearch={setSearch}
        placeholder="Find a journey"
        find={known.length > 1 && <Select label="Status" value={known.includes(status) ? status : ''} onChange={setStatus} width="100%" options={[{ value: '', label: `All ${all.length.toLocaleString()} journeys` }, ...known.map((s) => ({ value: s, label: `${s} (${all.filter((j) => states(j).includes(s)).length})` }))]} />}
      >
        {newest.busy && <Working />}
        {newest.error !== null && <Failed error={newest.error} onRetry={newest.again} />}
        {newest.data && !shown.length && <Placeholder>{all.length ? 'No journeys match.' : 'This business unit has no journeys that this package can see.'}</Placeholder>}
        {newest.data && newest.data.items.length < newest.data.count && <Placeholder>{newest.data.items.length.toLocaleString()} of {newest.data.count.toLocaleString()} journeys were read.</Placeholder>}
        {newest.data && running.error !== null && <Placeholder>This shows the newest version of each. Whether an older one still runs couldn’t be read.</Placeholder>}
      </Names>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>{open ? <OneJourney key={open.id} account={account} journey={open} visible={visible} tick={tick} onContact={onContact} /> : <PickHint title="Pick a journey">You’ll see its steps in order, what it writes to Salesforce, and what failed lately.</PickHint>}</div>
    </div>
  );
}

function OneJourney({ account, journey, visible, tick, onContact }: { account: string; journey: Journey; visible: boolean; tick: number; onContact: (key: string) => void }) {
  const [part, setPart] = useState<'steps' | 'problems'>('steps');
  const [newest, setNewest] = useState(false);
  // What runs matters more than a draft of the next version.
  const older = newest ? null : journey.running;
  const version = older ?? journey;
  return (
    <>
      <Title
        sub={older ? `Running · version ${older.version}` : `${journeyStatus(journey.status)} · version ${journey.version}`}
        aside={
          <>
            {journey.running && <Select plain label="Version" value={newest ? 'newest' : 'running'} onChange={(v) => setNewest(v === 'newest')} options={[{ value: 'running', label: `Version ${journey.running.version}, running` }, { value: 'newest', label: `Version ${journey.version}, ${journeyStatus(journey.status).toLowerCase()}` }]} />}
            <Tabs items={[{ key: 'steps', label: 'Steps' }, { key: 'problems', label: 'Latest problems' }]} value={part} onChange={setPart} label="Journey" />
          </>
        }
      >
        {journey.name}
      </Title>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '10px 18px 18px' }}>
        <div style={{ display: part === 'steps' ? 'flex' : 'none', flexDirection: 'column', gap: 16 }}>
          <Steps key={version.id} account={account} id={version.id} version={older?.version ?? null} on={visible && part === 'steps'} tick={tick} />
        </div>
        <div style={{ display: part === 'problems' ? 'flex' : 'none', flexDirection: 'column', gap: 10 }}>
          <Problems key={version.definition} account={account} name={journey.name} definition={version.definition} on={visible && part === 'problems'} tick={tick} onContact={onContact} />
        </div>
      </div>
    </>
  );
}

function Steps({ account, id, version, on, tick }: { account: string; id: string; version: number | null; on: boolean; tick: number }) {
  const got = useAsk<JourneyDetail>(on, tick, async (b) => readJourney(await b.marketingJourney(account, id, version)));
  return (
    <Answer of={got}>
      {(j) => (
        <>
          <Section title="Where contacts enter">
            {j.entries.length ? j.entries.map((e) => <span key={e.key} style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{e.source}{e.name && `: ${e.name}`}</span>) : <Hint>Marketing Cloud doesn’t say where contacts enter this journey.</Hint>}
          </Section>
          <Section title="Steps" aside={j.steps.length || undefined}>
            {j.steps.length ? <ol style={{ margin: 0, padding: 0, listStyle: 'none' }}>{j.steps.map((s, i) => <OneStep key={s.key} n={i + 1} step={s} />)}</ol> : <Hint>This version has no steps.</Hint>}
          </Section>
        </>
      )}
    </Answer>
  );
}

function OneStep({ n, step }: { n: number; step: Step }) {
  const { t } = useUi();
  return (
    <li style={{ display: 'grid', gridTemplateColumns: '26px minmax(0, 1fr)', padding: '8px 0', borderBottom: `1px solid ${t.divider}`, fontSize: 13, lineHeight: 1.45 }}>
      <span style={{ color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{n}</span>
      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={{ overflowWrap: 'anywhere' }}><strong style={{ fontWeight: 600 }}>{step.name || step.type}</strong> <span style={{ color: t.text2 }}>{[step.name && step.type, step.detail !== step.name && step.detail].filter(Boolean).join(' · ')}</span></span>
        {step.ways.map((w, i) => <span key={i} style={{ fontSize: 12.5, color: t.text2, overflowWrap: 'anywhere' }}>{w.label ? `${w.label}: ` : ''}{w.to ? `${w.label ? 'step' : 'Then step'} ${w.to}` : w.label ? 'the journey ends' : 'The journey ends here'}</span>)}
        {step.writes.map((w, i) => (
          <div key={i}>
            <span style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>{[w.action, w.object || 'An object without a name'].filter(Boolean).join(' ')}</span>
            <Grid head={['Value', 'Goes to the field']} rows={w.fields.map((f, k) => ({ key: String(k), cells: [<span key="v" title={f.value}>{f.value || '(empty)'}</span>, f.field] }))} />
          </div>
        ))}
        {step.raw && (
          <details style={{ fontSize: 12.5, color: t.text2 }}>
            <summary style={{ cursor: 'pointer' }}>OreiOne can’t read which fields it writes. See its settings as Marketing Cloud gives them</summary>
            <pre style={{ margin: '6px 0 0', padding: '8px 10px', maxHeight: 260, overflow: 'auto', borderRadius: t.fieldRadius, background: t.codeBg, color: t.text, fontFamily: t.mono, fontSize: 11.5, userSelect: 'text', WebkitUserSelect: 'text' }}>{step.raw}</pre>
          </details>
        )}
      </div>
    </li>
  );
}

const PERIODS = [{ value: '1', label: 'Last hour' }, { value: '24', label: 'Last 24 hours' }, { value: '168', label: 'Last 7 days' }, { value: '720', label: 'Last 30 days' }];

function Problems({ account, name, definition, on, tick, onContact }: { account: string; name: string; definition: string; on: boolean; tick: number; onContact: (key: string) => void }) {
  const { save } = useTableExport(() => {});
  const [hours, setHours] = useState('24');
  const got = useAsk(on, `${tick} ${hours}`, async (b) => {
    const r = await b.marketingJourneyHistory(account, definition, Number(hours));
    const events = readHistory(r.csv);
    return { read: events.length, bad: events.filter((e) => e.outcome === 'failed'), cut: r.cut, hours };
  });
  // Numbers of another period aren't this one's.
  const data = got.data?.hours === hours ? got.data : null;
  const people = new Set(data?.bad.map((e) => e.contact)).size;
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <span role="status" style={{ flex: '1 1 160px', fontSize: 13 }}>{data && (data.bad.length ? `${plural(data.bad.length, 'problem', 'problems')} for ${plural(people, 'contact', 'contacts')}` : 'No problems found')}</span>
        <Select plain label="Period" value={hours} onChange={setHours} options={PERIODS} />
        <MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, `Problems in ${name}`, EVENT_COLUMNS, eventCells(data?.bad ?? []))).map((m) => ({ ...m, disabled: !data?.bad.length }))} />
      </div>
      <Answer of={{ ...got, data }}>
        {(d) => (
          <>
            {d.cut && <Note tone="amber">This journey has more history than OreiOne reads at once, so some problems can be missing. Pick a shorter period.</Note>}
            {d.bad.length ? <Events events={d.bad} onContact={onContact} /> : <Placeholder>{d.read ? `None of the ${d.read.toLocaleString()} steps in this period failed.` : 'Marketing Cloud has no history for this version in this period.'}</Placeholder>}
          </>
        )}
      </Answer>
      <Hint>This is for the version shown above. Marketing Cloud keeps 30 days.</Hint>
    </>
  );
}
