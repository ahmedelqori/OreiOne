// The move's Data: is the ground ready? Each check with what the org says, why it matters and what to do, and how fast
// somebody gets from a form into a segment.

import { ChevronDown, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { groundChecks, howFast, tooSlow, worst, type GroundCheck, type GroundState } from '../lib/migration-ground';
import type { ToneKey } from '../lib/orgs';
import { errorText } from '../lib/types';
import { dataOf } from '../lib/migration-data';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Labeled, Note } from './DataIO';
import { Grid, Link } from './Loyalty';
import { GraphChoice, setData } from './MigrateNeeds';
import { count, Facts, type Desk } from './MigrateParts';
import { ScrollSheets } from './Page';
import { Badge, Section, Select } from './Panels';
import { fieldStyle, SecondaryButton, sheet, Spinner } from './ui';

export const GROUND: Record<GroundState, { words: string; tone: ToneKey }> = { good: { words: 'Good', tone: 'green' }, look: { words: 'Look at this', tone: 'amber' }, missing: { words: 'Missing', tone: 'red' }, unread: { words: 'Not known', tone: 'gray' } };
export const useGroundChecks = (desk: Desk): GroundCheck[] => {
  const { cloud, needs, asked } = desk.data;
  return useMemo(() => (cloud ? groundChecks(desk.m, cloud, needs.chosen, needs, asked.got) : []), [desk.m.sources, desk.m.data, cloud, needs, asked.got]); // eslint-disable-line react-hooks/exhaustive-deps
};

export function MigrateGround({ desk }: { desk: Desk }) {
  const { t } = useUi();
  const { cloud, loading, needs } = desk.data;
  const checks = useGroundChecks(desk);
  const panel = { ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' };
  if (!cloud) return <ScrollSheets><div style={panel}><Hint>{loading ? <><Spinner size={11} /> {desk.data.step || 'Reading Data Cloud…'} The first time takes up to a minute in a big org.</> : 'Data Cloud wasn’t read yet.'}</Hint></div></ScrollSheets>;
  const state = worst(checks.filter((c) => !c.ask || c.state !== 'unread').map((c) => c.state));
  const missing = checks.filter((c) => c.state === 'missing').length;
  const look = checks.filter((c) => c.state === 'look').length;
  const fast = howFast(cloud, needs.chosen, null);
  const slow = tooSlow(desk.m);
  return (
    <ScrollSheets>
      <div style={{ ...panel, gap: 6 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <h2 style={{ flex: '1 1 200px', margin: 0, fontSize: 15, fontWeight: 600 }}>{cloud.none ? 'Marketing Cloud Next can’t work here' : state === 'good' ? 'The ground is ready' : missing ? `${count(missing, 'thing is', 'things are')} missing${look ? `, ${look} to look at` : ''}` : state === 'unread' ? 'Not everything could be read' : `${count(look, 'thing', 'things')} to look at`}</h2>
          <SecondaryButton disabled={loading} onClick={desk.onReload} style={{ height: 26, fontSize: 12.5 }}>{loading ? <><Spinner size={11} /> Reading…</> : 'Read again'}</SecondaryButton>
        </div>
        <Hint>What {desk.org.name} has today. Nothing here changes the org.</Hint>
        <div style={{ marginTop: 6 }}>{checks.map((c, i) => <Row key={c.id} desk={desk} c={c} first={!i} />)}</div>
      </div>
      {!cloud.none && (
        <div style={{ ...panel, gap: 12 }}>
          <Section title="How fast?">
            <strong style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.5 }}>{fast.sentence}</strong>
            <Facts rows={fast.steps.map((x) => [x.what, x.takes])} />
            <Hint>These are Salesforce’s own times. What has to happen at once hangs on the form or the record, not on a segment.</Hint>
          </Section>
          {slow.length > 0 && (
            <Section title="These would be too slow" aside={count(slow.length, 'thing', 'things')}>
              <Grid head={['Name', 'Why']} rows={slow.map((x) => ({ key: x.asset.id, cells: [<Link key="n" onClick={() => desk.onShow(x.asset)}>{x.asset.name}</Link>, <span key="w" style={{ whiteSpace: 'normal' }}>{x.why}</span>] }))} />
            </Section>
          )}
        </div>
      )}
    </ScrollSheets>
  );
}

function Row({ desk, c, first }: { desk: Desk; c: GroundCheck; first: boolean }) {
  const { act } = useStore();
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  const { asked } = desk.data;
  const g = GROUND[c.state];
  const small = { height: 26, fontSize: 12.5 };
  const Icon = open ? ChevronDown : ChevronRight;
  const error = c.ask && asked.errors[c.ask];
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: '4px 12px', padding: '10px 0', borderTop: first ? 0 : `1px solid ${t.divider}` }}>
      <div style={{ minWidth: 0, fontSize: 13, lineHeight: 1.45 }}>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: 0, border: 0, background: 'none', color: t.text, font: 'inherit', fontWeight: 600, textAlign: 'left' }}><Icon size={13} aria-hidden style={{ flex: '0 0 auto' }} />{c.title}</button>
        <Badge tone={g.tone} style={{ marginLeft: 8 }}>{g.words}</Badge>
        <span style={{ display: 'block', marginLeft: 18, color: t.text2, fontSize: 12.5, overflowWrap: 'anywhere' }}>{c.fact}</span>
        <div style={{ marginLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, marginTop: open || c.todo ? 4 : 0 }}>
          {c.todo && <span style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>{c.todo}</span>}
          {open && <Hint>Why: {c.why}</Hint>}
          {c.id === 'graph' && <GraphChoice desk={desk} always={desk.data.needs.chosen.options.length > 1} />}
          {c.id === 'history' && <History desk={desk} />}
          {error !== undefined && <Note tone="amber">{errorText(error)}</Note>}
        </div>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'flex-start', gap: 6, maxWidth: 230 }}>
        {c.ask && <SecondaryButton disabled={asked.busy === c.ask} title="It’s one query on Data Cloud, and uses a few of the org’s credits" onClick={() => asked.ask(c.ask!)} style={small}>{asked.busy === c.ask ? <><Spinner size={11} /> Counting…</> : asked.got[c.ask] ? 'Count again' : 'Count'}</SecondaryButton>}
        {c.id === 'graph' && c.state !== 'good' && desk.data.cloud?.graphs.got && <SecondaryButton onClick={() => desk.onPart('graph')} style={small}>The data graph</SecondaryButton>}
        {c.go && c.state !== 'good' && <SecondaryButton onClick={() => act.showView(c.go!.view)} style={small}>{c.go.label}</SecondaryButton>}
      </div>
      {(open || c.state === 'missing') && c.parts && (
        <div style={{ gridColumn: '1 / -1', marginLeft: 18, marginTop: 4 }}><Facts rows={c.parts.map((p) => [p.name, <span key="p">{p.state !== 'good' && <Badge tone={GROUND[p.state].tone} style={{ marginRight: 6 }}>{GROUND[p.state].words}</Badge>}{p.fact}</span>])} /></div>
      )}
    </div>
  );
}

function History({ desk }: { desk: Desk }) {
  const { t } = useUi();
  const said = dataOf(desk.m).history;
  const set = (change: Partial<{ want: boolean; since: string }>) => setData(desk, (d, at) => ({ ...d, history: { want: said?.want ?? false, since: said?.since ?? '', ...change, at } }));
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 10 }}>
      <Select plain label="The old activity" value={said ? (said.want ? 'yes' : 'no') : ''} onChange={(v) => v && set({ want: v === 'yes' })} options={[{ value: '', label: 'Do you want it?' }, { value: 'yes', label: 'Yes, bring it over' }, { value: 'no', label: 'No, start empty' }]} width={180} />
      {said?.want && <Labeled label="Connected since"><input type="date" aria-label="Connected since" value={said.since} onChange={(e) => set({ since: e.target.value })} style={{ ...fieldStyle(t), height: 28, fontSize: 13 }} /></Labeled>}
    </div>
  );
}
