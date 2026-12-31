// The Consent page's “For segments” tab: a calculated insight that lets a segment filter on
// consent. What could make its numbers wrong comes first, then the SQL, what it would hold
// and a button that creates it.

import { CircleAlert, CircleCheck, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { statusWords } from '../lib/consent';
import {
  bothChecks, bothSql, CONTACT, FEED_SQL, feedChecks, insightBody, insightName, insightSql, lacking, LEAD, matchChecks, matchSql, ON, optIns, peopleChecks, peopleSql, previewSql, readModels, readPreview, START, unifiedBases, wordsOf,
  type Base, type Check, type Choices, type Line, type On,
} from '../lib/consent-segments';
import { request } from '../lib/direct';
import type { ToneKey } from '../lib/orgs';
import type { Org } from '../lib/types';
import { useUi } from '../theme/theme';
import { CloudError, CodeBox, Muted, RunErrorFor, runSql, useRead, type Read } from './ConsentParts';
import { cancelled, useSend } from './Direct';
import { Grid } from './Loyalty';
import { RunError, SHEETS, Working } from './Page';
import { Section, Select, Tabs } from './Panels';
import { fieldStyle, PrimaryButton, sheet, Switch } from './ui';

export function ForSegments({ org, round, onRetry }: { org: Org; round: number; onRetry: () => void }) {
  const { t } = useUi();
  const [on, setOn] = useState<On>('unified');
  const [picked, setPicked] = useState('');
  const models = useRead(String(round), () => request(org, 'GET', 'ssot/metadata?entityType=DataModelObject').then(readModels));
  const unified = models.value ? unifiedBases(models.value) : [];
  const base = on === 'contact' ? CONTACT : on === 'lead' ? LEAD : (unified.find((b) => b.person === picked) ?? unified[0]);
  const lacks = models.value && base ? lacking(models.value, base) : [];
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: 1, minWidth: 0, overflowY: 'auto' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22, padding: '14px 18px 22px', userSelect: 'text', WebkitUserSelect: 'text' }}>
          <Section title="Who the segment is about">
            <Muted>A segment can’t filter on consent by itself. A calculated insight can: it holds each person’s answer for each subscription. The checks are queries on Data Cloud’s default data space and use your org’s credits.</Muted>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <Tabs items={ON.map(({ key, label }) => ({ key, label }))} value={on} onChange={setOn} label="The segment is built on" />
              {on === 'unified' && unified.length > 1 && <Select plain label="Unified individual" value={base!.person} options={unified.map((b) => ({ value: b.person, label: `${models.value!.get(b.person)!.label} (${b.person})` }))} onChange={setPicked} width={340} />}
            </div>
            {on === 'unified' && unified.length > 1 && <Muted>This org has {unified.length} kinds of unified individual, one for each identity ruleset. Choose the one your segment is built on.</Muted>}
          </Section>
          {models.loading ? (
            <Working />
          ) : !models.value ? (
            <CloudError org={org} error={models.error} onRetry={onRetry} />
          ) : !base ? (
            <Muted>This org’s Data Cloud has no unified individuals with email addresses. Set up identity resolution first, or build on contacts or leads.</Muted>
          ) : lacks.length ? (
            <Muted>Data Cloud here lacks what the insight reads: {lacks.join(', ')}. Add the data stream that fills it, and map it to these names.</Muted>
          ) : (
            <Insight key={`${round} ${base.person}`} org={org} base={base} onRetry={onRetry} />
          )}
        </div>
      </div>
    </div>
  );
}

function Insight({ org, base, onRetry }: { org: Org; base: Base; onRetry: () => void }) {
  const [choices, setChoices] = useState<Choices>(START);
  const check = (sql: string, read: (rows: Awaited<ReturnType<typeof runSql>>) => Check[]) => useRead('once', () => runSql(org, sql).then(read));
  const checks = [
    { what: 'where the consent comes from', got: check(FEED_SQL, (rows) => feedChecks(rows, org.orgId)) },
    { what: `the ${wordsOf(base.on).people}`, got: check(peopleSql(base), (rows) => peopleChecks(rows[0], base)) },
    { what: 'who the addresses belong to', got: check(matchSql(base), (rows) => matchChecks(rows[0], base)) },
    { what: 'who has both answers', got: check(bothSql(base), (rows) => bothChecks(rows[0], base)) },
  ];
  const settled = checks.every((c) => !c.got.loading);
  const sql = insightSql(base, choices);
  const preview = useRead(`${choices.latest} ${choices.anyCase}`, () => runSql(org, previewSql(base, choices)).then(readPreview));
  return (
    <>
      <Section title="Can the numbers be trusted?">
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {checks.flatMap(({ what, got }) =>
            got.loading ? [<Muted key={what}>Checking {what}…</Muted>] : got.value ? got.value.map((c) => <Checked key={c.key} check={c} />) : [<li key={what}><CheckFailed org={org} what={what} got={got} onRetry={onRetry} /></li>],
          )}
        </ul>
      </Section>
      <Section title="The SQL">
        <div style={{ maxWidth: 620 }}>
          <Switch on={choices.latest} onClick={() => setChoices({ ...choices, latest: !choices.latest })} title="Only the latest answer" hint="One answer for each person and subscription, by the date it was captured. When two are equal, the opt-out wins." />
          <Switch on={choices.anyCase} onClick={() => setChoices({ ...choices, anyCase: !choices.anyCase })} title="Ignore upper and lower case" hint="Priya@acme.example and priya@acme.example are the same address." />
        </div>
        <Muted>Both start on, even when today’s checks find nothing: the insight runs every day, and tomorrow’s consent can need them.</Muted>
        <CodeBox label="the insight’s SQL" text={sql} />
        <Muted>Its columns keep their names whatever you switch on, so segments that use them keep working. Somebody with two addresses counts once with the latest answer, but a send checks each address by itself.</Muted>
      </Section>
      <Section title="What it would hold" aside="From the same SQL, just now">
        <Preview org={org} base={base} preview={preview} onRetry={onRetry} />
      </Section>
      {settled && <Create key={base.person} org={org} base={base} sql={sql} lines={preview.value ?? []} />}
    </>
  );
}

const LOOK: Record<Check['tone'], { Icon: typeof CircleCheck; tone: ToneKey }> = { good: { Icon: CircleCheck, tone: 'green' }, warn: { Icon: TriangleAlert, tone: 'amber' }, bad: { Icon: CircleAlert, tone: 'red' } };

function Checked({ check }: { check: Check }) {
  const { t, tone } = useUi();
  const { Icon, tone: color } = LOOK[check.tone];
  return (
    <li style={{ display: 'flex', gap: 8, fontSize: 13, lineHeight: 1.5 }}>
      <Icon size={14} aria-hidden style={{ flex: '0 0 auto', marginTop: 3, color: tone(color)[1] }} />
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {check.text}
        {check.fix && <span style={{ display: 'block', color: t.text2 }}>To do: {check.fix}</span>}
      </span>
    </li>
  );
}

const CheckFailed = ({ org, what, got, onRetry }: { org: Org; what: string; got: Read<Check[]>; onRetry: () => void }) => <RunErrorFor what={what} error={got.error} org={org} onRetry={onRetry} />;

function Preview({ org, base, preview, onRetry }: { org: Org; base: Base; preview: Read<Line[]>; onRetry: () => void }) {
  if (preview.error !== undefined) return <RunErrorFor what="what the insight would hold" error={preview.error} org={org} onRetry={onRetry} />;
  if (!preview.value) return <Muted>Counting…</Muted>;
  if (!preview.value.length) return <Muted>Nothing: no consent row reaches a {wordsOf(base.on).person}. The checks above say why.</Muted>;
  const people = wordsOf(base.on).people;
  return (
    <Grid
      head={['Subscription', 'Status', 'As it’s written', people[0].toUpperCase() + people.slice(1)]}
      right={[3]}
      rows={preview.value.map((l) => ({ key: `${l.subscription} ${l.status}`, cells: [<span title={l.subscription}>{l.subscription}</span>, statusWords(l.status), l.status || '—', l.people.toLocaleString()] }))}
    />
  );
}

function Create({ org, base, sql, lines }: { org: Org; base: Base; sql: string; lines: Line[] }) {
  const { t } = useUi();
  const [send, dialog] = useSend(org, 'This creates a calculated insight in Data Cloud. It runs once a day and uses the org’s credits.');
  const [label, setLabel] = useState(`Consent by ${wordsOf(base.on).person}`);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ name: string; there: boolean } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const name = insightName(label);
  const create = async () => {
    setBusy(true);
    setError(null);
    setMade(null);
    try {
      const there = await request(org, 'GET', `ssot/calculated-insights/${name}`).then(
        () => true,
        (e: unknown) => {
          if (/NOT_FOUND/.test(String((e as { name?: string }).name))) return false;
          throw e;
        },
      );
      if (!there) await send('POST', 'ssot/calculated-insights', insightBody(label, base, sql, new Date()));
      setMade({ name, there });
    } catch (e) {
      if (!cancelled(e)) setError(e);
    } finally {
      setBusy(false);
    }
  };
  const ins = optIns(lines);
  return (
    <Section title="Create it in this org">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
        style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}
      >
        <input
          aria-label="Name of the calculated insight"
          value={label}
          onChange={(e) => {
            setLabel(e.target.value);
            setMade(null);
          }}
          maxLength={80}
          spellCheck={false}
          style={{ ...fieldStyle(t), width: 260 }}
        />
        <PrimaryButton type="submit" disabled={busy || !name || made !== null}>
          {busy ? 'Creating…' : 'Create the insight'}
        </PrimaryButton>
        <span style={{ fontSize: 12, color: t.text2, overflowWrap: 'anywhere' }}>{name}</span>
      </form>
      <Muted>It’s created with the SQL above and worked out once a day from tomorrow. Nothing else in the org changes.</Muted>
      {made && (
        <p role="status" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
          {made.there ? `This org already has a calculated insight called ${made.name}. Nothing was changed: open it in Data Cloud, or choose another name.` : `Created ${made.name}. To use it before tomorrow, open it in Data Cloud’s Calculated Insights tab and publish it.`}
        </p>
      )}
      {error !== null && <RunError error={error} org={org} onRetry={() => void create()} />}
      <Section title="Using it in a segment">
        <Muted>1. Build the segment on {wordsOf(base.on).person}. In the attribute library, find “{label.trim() || 'the insight'}” and drag its consent count in: at least 1.</Muted>
        <Muted>
          2. In the same container, add two dimensions: Subscription is the one you want, and Consent status is {ins.length ? ins.map((s) => `“${s}”`).join(' or ') : '“OptIn”'}.{ins.length > 1 && ' This org writes an opt-in more than one way, so name each of them.'}
        </Muted>
      </Section>
      {dialog}
    </Section>
  );
}
