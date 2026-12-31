// Service Cloud → One case: find it by number, ID or words, then its whole story in
// order. What customers wrote shows here and is kept nowhere.

import { useEffect, useState } from 'react';
import { str } from '../lib/loyalty';
import { many, span } from '../lib/service';
import { findCases, readCase, reader, worldOf } from '../lib/service-load';
import { searchFor, stampOf, type Event, type Kind, type Story } from '../lib/service-story';
import { useUi } from '../theme/theme';
import { Hint } from './DataIO';
import { Grid, Link } from './Loyalty';
import { Loading } from './OrgInfoParts';
import { PickHint, Placeholder, RunError, ScrollSheets } from './Page';
import { SearchField, Section, Select } from './Panels';
import { Failed, old, OpenLink, Sheet, useLoad, type Ctx } from './ServiceParts';
import { cut } from './TaskParts';
import { SecondaryButton } from './ui';

export function CaseTab({ c, picked, onPick }: { c: Ctx; picked: string; onPick: (id: string) => void }) {
  const [text, setText] = useState('');
  const [asked, setAsked] = useState('');
  const world = useLoad(c, 'world', () => worldOf(c.org, c.tick));
  const found = useLoad(c, asked || null, async () => {
    const { rows, get } = reader(c.org);
    return findCases(rows, get, await worldOf(c.org, c.tick), asked);
  });
  // One case found is the one that was meant.
  useEffect(() => {
    if (!picked && found.value?.length === 1 && !found.loading) onPick(str(found.value[0], 'Id'));
  }, [picked, found.value, found.loading]); // eslint-disable-line react-hooks/exhaustive-deps
  const story = useLoad(c, picked ? `story ${picked}` : null, async () => {
    const s = await readCase(reader(c.org).rows, await worldOf(c.org, c.tick), picked, new Date());
    if (!s) throw { kind: 'command', name: 'GONE', message: 'This case isn’t there any more, or your user can’t see it.' };
    return s;
  });
  if (world.error) return <Failed c={c} error={world.error} />;
  const short = !!text.trim() && !!world.value && !searchFor(world.value, text);
  const go = () => {
    if (!text.trim() || short) return;
    onPick('');
    setAsked(text.trim());
  };
  return (
    <ScrollSheets>
      <Sheet>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            go();
          }}
          style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}
        >
          <SearchField value={text} onChange={setText} placeholder="Case number, ID or words" width={260} />
          <SecondaryButton disabled={!text.trim() || short} onClick={go} style={{ height: 28, fontSize: 12.5 }}>Find</SecondaryButton>
          {found.loading && <Loading>Looking…</Loading>}
          {short && <Hint>Type two letters or more.</Hint>}
          {picked && !found.loading && (found.value?.length ?? 0) > 1 && <SecondaryButton onClick={() => onPick('')} style={{ height: 28, fontSize: 12.5 }}>Back to the {found.value!.length} found</SecondaryButton>}
        </form>
      </Sheet>
      {!picked && !asked && <Sheet><PickHint title="See what happened to a case">Its statuses and owners with how long each one took, emails, chats, targets and Omni-Channel, in order, and why it’s late.</PickHint></Sheet>}
      {!picked && !!found.error && <Sheet><RunError error={found.error} org={c.org} onRetry={c.again} /></Sheet>}
      {!picked && found.value && !found.loading && found.value.length !== 1 && (
        <Sheet>
          {found.value.length ? (
            <Section title={`${found.value.length >= 50 ? 'The 50 newest cases' : many(found.value.length, 'case', 'cases')} with “${asked}”`}>
              <Grid head={['Case', 'Subject', 'Status', 'Owner', 'Age']} rows={found.value.map((r) => ({ key: str(r, 'Id'), onClick: () => onPick(str(r, 'Id')), cells: [<Link key="n" onClick={() => onPick(str(r, 'Id'))}>{str(r, 'CaseNumber')}</Link>, str(r, 'Subject'), str(r, 'Status'), str(r, 'Owner.Name'), old(str(r, 'CreatedDate')).replace(' old', '')] }))} />
            </Section>
          ) : (
            <Placeholder>No case found. Salesforce needs a few minutes before a new case can be found by its words, but its number works at once.</Placeholder>
          )}
        </Sheet>
      )}
      {picked && !!story.error && <Sheet><RunError error={story.error} org={c.org} onRetry={c.again} /></Sheet>}
      {picked && !story.error && (story.loading || !story.value) && <Sheet><Loading>Reading its story…</Loading></Sheet>}
      {picked && !story.loading && story.value && <Told key={story.value.id} c={c} s={story.value} />}
    </ScrollSheets>
  );
}

const KINDS: { value: Kind | ''; label: string }[] = [{ value: '', label: 'Everything' }, { value: 'case', label: 'Statuses and owners' }, { value: 'mail', label: 'Emails' }, { value: 'talk', label: 'Comments, chats, calls' }, { value: 'target', label: 'Targets and escalations' }, { value: 'work', label: 'Omni-Channel' }, { value: 'change', label: 'Other changes' }];

function Told({ c, s }: { c: Ctx; s: Story }) {
  const { t, tone } = useUi();
  const [kind, setKind] = useState<Kind | ''>('');
  const events = s.events.filter((e) => !kind || e.kind === kind);
  const most = Math.max(1, ...s.stays.map((x) => x.ms));
  const late = s.targets.some((x) => x.late);
  return (
    <>
      <Sheet>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{s.number} {s.subject || 'No subject'}</h2>
            <span style={{ fontSize: 12.5, color: t.text2 }}>{[s.status, `with ${s.owner || 'nobody'}`, ...s.about.map(([k, v]) => `${k}: ${v}`)].join(' · ')}</span>
          </div>
          <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5, color: late ? tone('amber')[1] : t.text }}>{s.why}</p>
          {s.missed.length > 0 && <Hint tone="amber">Salesforce didn’t give {s.missed.join(', ')}, so the story has gaps.</Hint>}
          <OpenLink onClick={() => c.open(s.id, `case ${s.number}`)}>Open in Salesforce</OpenLink>
        </div>
      </Sheet>
      {s.targets.length > 0 && (
        <Sheet>
          <Section title="Targets" aside="The dates are Salesforce’s own, with your business hours in them">
            <Grid head={['Milestone', 'Started', 'Due', 'Completed', 'Met']} rows={s.targets.map((x, i) => ({ key: String(i), cells: [x.name, x.start && stampOf(x.start), x.due && stampOf(x.due), x.done ? stampOf(x.done) : 'Not yet', x.late ? <span key="l" style={{ color: tone('red')[1], fontWeight: 600 }}>Missed</span> : x.done ? 'Yes' : 'Still in time'] }))} />
          </Section>
        </Sheet>
      )}
      {s.stays.length > 0 && (
        <Sheet>
          <Section title="Where it stayed" aside="Time on the clock, nights and weekends too">
            {s.stays.map((x, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 80px', gap: '3px 10px', fontSize: 12.5 }}>
                <span style={cut}>{x.status} with {x.owner || 'nobody'}{!x.to && !s.closed && <span style={{ color: t.text2 }}>, now</span>}</span>
                <span style={{ textAlign: 'right', color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{!x.to && s.closed ? '' : span(x.ms)}</span>
                <span aria-hidden style={{ gridColumn: '1 / -1', height: 5, width: `${(x.ms / most) * 100}%`, borderRadius: 3, background: t.accent, opacity: x.to ? 0.45 : 1 }} />
              </div>
            ))}
          </Section>
        </Sheet>
      )}
      <Sheet>
        <Section title="What happened" aside="Oldest first">
          <div><Select label="Show" value={kind} onChange={setKind} options={KINDS} /></div>
          {events.length ? (
            <ol style={{ margin: 0, padding: 0, listStyle: 'none' }}>{events.map((e, i) => <Happened key={i} e={e} first={!i} />)}</ol>
          ) : (
            <Hint>Nothing of this kind.</Hint>
          )}
          <Hint>What was written in chats isn’t read here. Old field changes may be gone: Salesforce keeps them for a limited time, and only for fields whose history is tracked. A flow that failed shows only when Salesforce links it to the case.</Hint>
        </Section>
      </Sheet>
    </>
  );
}

function Happened({ e, first }: { e: Event; first: boolean }) {
  const { t, tone } = useUi();
  return (
    <li style={{ display: 'grid', gridTemplateColumns: '104px minmax(0, 1fr)', gap: 12, padding: '7px 0', borderTop: first ? 0 : `1px solid ${t.divider}`, fontSize: 13, lineHeight: 1.4 }}>
      <span style={{ fontSize: 12, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{stampOf(e.at)}</span>
      <span style={{ minWidth: 0, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>
        <span style={{ fontWeight: e.kind === 'case' ? 600 : 400, color: e.bad ? tone('amber')[1] : t.text }}>{e.what}</span>
        {e.who && <span style={{ color: t.text2 }}>, {e.who}</span>}
        {e.more && <span style={{ display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden', whiteSpace: 'pre-line', color: t.text2, fontSize: 12.5 }}>{e.more}</span>}
      </span>
    </li>
  );
}
