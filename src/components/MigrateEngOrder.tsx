// The move's Order, for Marketing Cloud Engagement: which journeys go together and when, who sends while both sides
// run, and what stops working when the account closes. Two pages of it can be saved for who pays.

import { FileText } from 'lucide-react';
import { useMemo } from 'react';
import { choiceOf, choose } from '../lib/migration';
import type { EngFacts } from '../lib/migration-eng-rules';
import { engSummary } from '../lib/migration-eng-summary';
import { closing, overlaps, proposeWaves, takeWaves } from '../lib/migration-eng-waves';
import { resultName } from '../lib/soql';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Grid, Link } from './Loyalty';
import { EngHours, hoursWords, Said } from './MigrateEngParts';
import { count, named, type Desk } from './MigrateParts';
import { ScrollSheets, SHEETS, ToolButton } from './Page';
import { Section, Select } from './Panels';
import { PrimaryButton, sheet } from './ui';

const SIDES = [{ value: '' as const, label: 'Not decided' }, { value: 'engagement' as const, label: 'Engagement' }, { value: 'next' as const, label: 'Marketing Cloud Next' }];

export function MigrateEngOrder({ desk, eng }: { desk: Desk; eng: EngFacts }) {
  const { act } = useStore();
  const { t } = useUi();
  const { m } = desk;
  const waves = useMemo(() => proposeWaves(m, eng), [m, eng]);
  const shared = useMemo(() => overlaps(m, eng), [m, eng]);
  const ends = useMemo(() => closing(eng), [eng]);
  const without = waves.flatMap((w) => w.keys).filter((k) => !choiceOf(m, k).wave).length;
  const open = shared.filter((o) => !o.sends).length;
  const name = (k: string) => eng.by.get(k)?.name ?? k;
  const box = { ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' } as const;
  return (
    <div style={SHEETS}>
      <ScrollSheets>
        <div style={{ ...box, gap: 12 }}>
          <EngHours desk={desk} />
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <ToolButton Icon={FileText} onClick={() => void act.saveFile(resultName(`${m.name} summary`, new Date()), 'html', engSummary(m, eng))}>Save the summary</ToolButton>
            <Hint>Two pages for who pays: counts, hours, waves and what can go wrong. It opens in a browser and in Word, and prints. The Excel has everything.</Hint>
          </div>
        </div>
        <div style={box}>
          <Section title="Waves" aside="Proposed. A pilot first, then what gives the most for its hours">
            {waves.length ? <Grid head={['Wave', 'Journeys', 'Why together', 'Things', 'Hours', 'People who entered']} right={[3, 4, 5]} rows={waves.map((w) => ({ key: String(w.n), cells: [w.n, w.journeys.length ? <div key="j" style={{ whiteSpace: 'normal' }} title={w.journeys.map(name).join(', ')}>{w.journeys.slice(0, 5).map((k) => <div key={k}><Link onClick={() => desk.onShow(eng.by.get(k)!)}>{name(k)}</Link></div>)}{w.journeys.length > 5 && `And ${w.journeys.length - 5} more`}</div> : 'None', <span key="w" style={{ whiteSpace: 'normal' }}>{w.why}</span>, w.keys.length.toLocaleString(), hoursWords(w.hours), w.entered === null ? '' : w.entered.toLocaleString()] }))} /> : <Hint>Nothing goes over yet.</Hint>}
            {without > 0 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                <PrimaryButton onClick={() => { desk.change((x) => takeWaves(x, waves)); act.toast(`${count(without, 'thing is', 'things are')} in a wave now`); }}>Use these waves</PrimaryButton>
                <Hint>For {count(without, 'thing', 'things')} without a wave. What you put in one stays there. A decision isn’t made by this.</Hint>
              </div>
            ) : waves.length > 0 && <Hint>Everything that goes over is in a wave. Change one in the plan.</Hint>}
          </Section>
        </div>
        <div style={box}>
          <Section title="While both run" aside={shared.length ? `${count(shared.length, 'audience', 'audiences')} with several journeys` : undefined}>
            {shared.length ? (
              <>
                {open > 0 && <Note tone="amber">For {count(open, 'audience', 'audiences')} nobody said which side sends. Until then, people can get the same thing twice.</Note>}
                <Grid head={['Audience', 'Its journeys', 'Who sends']} rows={shared.map((o) => ({ key: o.key, cells: [<Link key="n" title={o.name} onClick={() => desk.onShow(eng.by.get(o.key)!)}>{o.name}</Link>, <span key="j" style={{ whiteSpace: 'normal' }}>{named(o.journeys.map((j) => `${j.name}${j.stays ? ' (stays)' : j.wave ? ` (wave ${j.wave})` : ''}`), 6)}</span>, <Select key="s" plain label={`Who sends to ${o.name}`} value={o.sends ?? ''} onChange={(v) => desk.change((x) => choose(x, [o.key], { sends: v || undefined }))} options={SIDES} />] }))} />
                <Hint>The other side leaves these people out: an exclusion in the segment, or a condition at the start of the journey.</Hint>
              </>
            ) : <Hint>No data extension feeds more than one running journey. Pause each journey here before its flow starts there.</Hint>}
          </Section>
        </div>
        <div style={box}>
          <Section title="Senders and reputation">
            <Said keys={['domains', 'warmUp', 'codes', 'whatsapp', 'push', 'consent']} />
            <Hint>Start with the people who open the most, and with the audience of the first wave only.</Hint>
          </Section>
        </div>
        <div style={box}>
          <Section title="What stops when the account closes">
            {ends.length ? <Grid head={['What', 'How many', 'What to do', 'Where']} right={[1]} rows={ends.map((c) => ({ key: c.id, cells: [c.title, c.n.toLocaleString(), <span key="t" style={{ whiteSpace: 'normal' }}>{c.text}</span>, <span key="n" title={c.names.join(', ')}>{named(c.names, 2)}</span>] }))} /> : <Hint>Nothing was found that depends on Engagement’s addresses.</Hint>}
            <Said keys={['closing', 'pictures']} />
            <Hint>What happens to pictures, pages and links after that isn’t in the documentation. Count on them stopping.</Hint>
          </Section>
        </div>
      </ScrollSheets>
    </div>
  );
}
