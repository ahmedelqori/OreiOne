// “Why didn't they get it?” One person and one journey of Marketing Cloud Next: the answer in a
// sentence, what to do, and what led to it. Without a journey, the ones that had this person
// come first. It only reads, and what was typed is gone once you leave.

import { CircleCheck, CircleHelp, CircleMinus, CircleX, ExternalLink, Search } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { getBackend, type Backend } from '../lib/backend';
import { askedOf, findPeople, type Asked, type Found } from '../lib/consent';
import { queryAll } from '../lib/direct';
import type { Period } from '../lib/journeys';
import type { Ask } from '../lib/journeys-load';
import type { Cloud, Rec } from '../lib/journeys-next';
import { explain, hadBy, moment, type Mark, type Told } from '../lib/journeys-person';
import { lookAround, lookUp } from '../lib/journeys-person-load';
import type { ToneKey } from '../lib/orgs';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { People } from './Consent';
import { Muted, useRead } from './ConsentParts';
import { Hint } from './DataIO';
import { Missing } from './Journeys';
import { Title } from './MarketingParts';
import { ErrorAlert, PageLine, Placeholder, Working } from './Page';
import { Badge, Section, Select } from './Panels';
import { openInSalesforce } from './RecordViewer';
import { fieldStyle, IconButton, listRow, PrimaryButton } from './ui';

const LOOK: Record<Mark, { Icon: typeof CircleCheck; tone: ToneKey; label: string }> = {
  good: { Icon: CircleCheck, tone: 'green', label: 'Fine' },
  stop: { Icon: CircleX, tone: 'red', label: 'It stopped here' },
  open: { Icon: CircleHelp, tone: 'amber', label: 'Can’t be told' },
  skipped: { Icon: CircleMinus, tone: 'gray', label: 'Not looked at' },
};

export function JourneyPerson({ org, ask, records, cloud, journey = null, days, tick, back }: { org: Org; ask: (b: Backend) => Ask; records: readonly Rec[]; cloud: Cloud | null; /** Null when it's still to be chosen. */ journey?: Rec | null; days: Period; /** Another one asks again. */ tick: number; back: ReactNode }) {
  const { t } = useUi();
  const [text, setText] = useState('');
  const [bad, setBad] = useState(false);
  const [asked, setAsked] = useState<{ a: Asked; n: number } | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [chosen, setChosen] = useState('');
  const look = (a: Asked | null) => setAsked((was) => a && { a, n: (was?.n ?? 0) + 1 });

  const found = useRead<Found>(asked && String(asked.n), () => findPeople(asked!.a, (q) => queryAll(org, q)));
  const people = found.value?.people ?? [];
  const person = people.length === 1 ? people[0] : (people.find((p) => p.id === pick) ?? null);
  const key = asked && found.value && (person || !people.length) ? `${asked.n} ${person?.id ?? ''} ${days} ${tick}` : null;
  const question = () => ({ asked: asked!.a, person, unread: found.value!.failed, seen: cloud && !cloud.failed ? cloud.seen : null, days, orgId: org.orgId });
  const around = useRead(journey ? null : key, async () => lookAround(ask(await getBackend()), question()));
  const rec = journey ?? records.find((r) => r.id === chosen) ?? null;
  const facts = useRead(key && rec && (journey || around.value) ? `${key} ${rec.id}` : null, async () => lookUp(ask(await getBackend()), { ...question(), journey: rec!, had: around.value }));
  const loading = found.loading || around.loading || facts.loading;
  const again = () => look(asked!.a);
  const had = around.value ? hadBy(around.value, records) : [];

  return (
    <>
      <Title sub={rec ? rec.name : `In all journeys, in the last ${days} days`} aside={back}>Why didn’t they get it?</Title>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const a = askedOf(text);
          setBad(!a);
          setPick(null);
          setChosen('');
          look(a);
        }}
        style={{ flex: '0 0 auto', display: 'flex', gap: 8, padding: '12px 14px 12px 18px', borderBottom: `1px solid ${t.divider}` }}
      >
        <input
          aria-label="Email address, phone number or record ID"
          value={text}
          onChange={(e) => (setText(e.target.value), setBad(false))}
          autoFocus
          maxLength={80}
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="Email address, phone number or record ID"
          style={{ ...fieldStyle(t), flex: 1, minWidth: 0, height: 32, fontSize: 13.5 }}
        />
        <PrimaryButton type="submit" disabled={!text.trim() || loading} style={{ height: 32 }}>
          <Search size={14} strokeWidth={2} aria-hidden /> Look
        </PrimaryButton>
      </form>
      {loading && <div style={{ paddingTop: 6 }}><Working /></div>}
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 20, padding: '14px 18px 22px', userSelect: 'text', WebkitUserSelect: 'text' }}>
        {bad && <ErrorAlert>That isn’t an email address, a phone number, or the ID of a contact, lead, person account or individual.</ErrorAlert>}
        {!asked && (
          <Placeholder>
            Salesforce skips people without an error. Type who should have got the message{journey ? '' : ', then choose the journey'}: you’ll see in one sentence what became of it, what led to it, and what to do.
            <br />
            It only reads. What it asks Data Cloud uses your org’s credits. Nothing you type is kept once you leave the page.
          </Placeholder>
        )}
        {people.length > 1 && <People org={org} asked={asked!.a} found={found} picked={person?.id ?? null} why="it looks at one person at a time" onPick={(id) => (setPick(id), setChosen(''))} onRetry={again} />}
        {around.value && (
          <Section title="Journeys that had them" aside={`in the last ${days} days`}>
            {!people.length && !found.value!.failed.length && <Muted>No contact, lead or person account has that. Check how it’s written.</Muted>}
            {had.length > 0 && (
              <ul style={{ listStyle: 'none', margin: '0 -8px', padding: 0 }}>
                {had.map((h) => (
                  <li key={h.rec.id}>
                    <button type="button" className={h.rec.id === chosen ? undefined : 'od-row'} aria-pressed={h.rec.id === chosen} onClick={() => setChosen(h.rec.id)} style={{ ...listRow(t, h.rec.id === chosen), width: '100%', margin: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 10px', padding: '6px 8px', border: 0, color: t.text, textAlign: 'left', fontSize: 13 }}>
                      <strong style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{h.rec.name}</strong>
                      <span style={{ color: t.text2 }}>{h.what}, {moment(h.at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!had.length && <Muted>{around.value.events && around.value.runs ? 'Data Cloud shows none.' : 'None in what could be read.'} It only knows those that log to it, and a form’s run doesn’t say who filled it in.</Muted>}
            <div>
              <Select label="The journey they should have got" value={had.some((h) => h.rec.id === chosen) ? '' : chosen} onChange={setChosen} options={[{ value: '', label: had.length ? 'Or choose another journey' : 'Choose the journey they should have got' }, ...records.filter((r) => !had.some((h) => h.rec.id === r.id)).sort((a, b) => a.name.localeCompare(b.name)).map((r) => ({ value: r.id, label: r.name }))]} />
            </div>
            {!rec && <Missing failed={[...found.value!.failed, ...around.value.failed]} org={org} so="It can’t tell those apart." onRetry={again} />}
          </Section>
        )}
        {facts.error !== undefined && <Missing failed={[{ what: 'what became of it', error: facts.error }]} org={org} so="" onRetry={again} />}
        {facts.value && <Answer told={explain(facts.value)} org={org} person={person?.id ?? null} />}
        {facts.value && <Missing failed={facts.value.failed} org={org} so="The answer goes by the rest." onRetry={again} />}
        {facts.value && (
          <Hint>
            It goes by the last {days} days, and by Data Cloud’s default data space. Runs show up there 1 to 10 minutes late, and results of messages can take hours. Test sends aren’t told apart.
          </Hint>
        )}
      </div>
    </>
  );
}

function Answer({ told, org, person }: { told: Told; org: Org; person: string | null }) {
  const { act } = useStore();
  const { t, tone } = useUi();
  const { Icon, tone: color, label } = LOOK[told.mark];
  return (
    <>
      <section aria-label="The answer" style={{ display: 'flex', gap: 10 }}>
        <Icon size={20} strokeWidth={2} role="img" aria-label={label} style={{ flex: '0 0 auto', marginTop: 2, color: tone(color)[1] }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
          <strong style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
            {told.text} {!told.sure && <Badge tone="gray" style={{ verticalAlign: 'middle' }}>Not certain</Badge>}
          </strong>
          {told.todo && <span style={{ fontSize: 13, lineHeight: 1.5, overflowWrap: 'anywhere' }}>To do: {told.todo}</span>}
          {/consent/i.test(told.todo ?? '') && <PageLine view="consent" link="Open Consent" />}
        </div>
      </section>
      <Section title="What led to it">
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {told.steps.map((s, i) => {
            const at = LOOK[s.mark];
            return (
              <li key={s.key} style={{ display: 'grid', gridTemplateColumns: '16px minmax(110px, 170px) minmax(0, 1fr)', gap: 10, alignItems: 'start', padding: '9px 0', borderTop: i ? `1px solid ${t.divider}` : 0, fontSize: 13, lineHeight: 1.5 }}>
                <at.Icon size={15} strokeWidth={2} role="img" aria-label={at.label} style={{ marginTop: 2, color: tone(at.tone)[1] }} />
                <span style={{ fontWeight: 600 }}>{s.title}</span>
                <span style={{ minWidth: 0, overflowWrap: 'anywhere', color: s.mark === 'skipped' ? t.text2 : undefined }}>
                  {s.text}
                  {s.key === 'who' && person && (
                    <IconButton label="Open them in Salesforce" onClick={() => void openInSalesforce(act, org, person)} style={{ margin: '-5px 0 -5px 4px', verticalAlign: 'middle' }}>
                      <ExternalLink size={13} />
                    </IconButton>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </Section>
    </>
  );
}
