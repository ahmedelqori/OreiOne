// What the move adds to its plan for Marketing Cloud Engagement: hours, what a data extension is, drafts of queries,
// and where Salesforce says what the page says.

import { useMemo } from 'react';
import { assetKey, type Asset } from '../lib/assets';
import { byWave, choiceOf, choose, goes } from '../lib/migration';
import { codeOf, draftSql, FATES, hoursOf, KINDS_IN_ORDER, ROLES, scriptOf, type EngFacts, type Role } from '../lib/migration-eng-rules';
import { hoursIn } from '../lib/migration-eng-waves';
import { READ_ON, SAID, type SaidKey } from '../lib/migration-eng-sources';
import { ruleOf } from '../lib/migration-rules';
import { useStore } from '../state/store';
import { CodeBox } from './ConsentParts';
import { Hint, Labeled } from './DataIO';
import { Grid, Link } from './Loyalty';
import { count, Facts, Steps, Typed, type Desk } from './MigrateParts';
import { Section, Select } from './Panels';

export const hoursWords = (n: number) => `${(n < 10 ? Math.round(n * 4) / 4 : Math.round(n)).toLocaleString()} ${n === 1 ? 'hour' : 'hours'}`;
/** A working day has seven of them. */
export const daysWords = (n: number) => (n < 14 ? '' : `about ${Math.round(n / 7).toLocaleString()} working days`);

/** What Salesforce says, with its page. */
export function Said({ keys }: { keys: SaidKey[] }) {
  const { act } = useStore();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {keys.map((k) => <Hint key={k}>{SAID[k].words} <Link title={SAID[k].url} onClick={() => act.openUrl(SAID[k].url)}>{SAID[k].title}</Link></Hint>)}
      <Hint>Read in Salesforce’s documentation on {READ_ON}.</Hint>
    </div>
  );
}

const ROLE_OPTIONS = (Object.keys(ROLES) as Role[]).map((value) => ({ value, label: ROLES[value].word }));
export function RoleSelect({ desk, eng, k, width }: { desk: Desk; eng: EngFacts; k: string; width?: number | string }) {
  return <Select plain label={`What ${eng.by.get(k)?.name} is`} value={eng.roles.get(k)?.role ?? 'unused'} onChange={(role) => desk.change((x) => choose(x, [k], { role }))} options={ROLE_OPTIONS} width={width} />;
}

/** The fields a thing of Engagement has more than others: what a data extension is, and hours. */
export function EngChoice({ desk, asset: a }: { desk: Desk; asset: Asset }) {
  const { m, eng } = desk;
  const key = assetKey(a);
  if (!eng) return null;
  const c = choiceOf(m, key);
  return (
    <>
      {a.kind === 'data-extension' && <Labeled label="What it is"><RoleSelect desk={desk} eng={eng} k={key} width="100%" /></Labeled>}
      {goes(c) && c.decision !== 'merge' && (
        <Labeled label={c.hours === undefined ? 'Hours, a first guess' : 'Hours, yours'}>
          <Typed label="Hours" value={String(hoursOf(m, eng, key))} onKeep={(v) => { const n = Number(v.replace(',', '.')); desk.change((x) => choose(x, [key], { hours: v === '' || !(n >= 0) ? undefined : n })); }} />
        </Labeled>
      )}
    </>
  );
}

/** The hours of each kind, and of each wave. */
export function EngHours({ desk }: { desk: Desk }) {
  const { m, eng } = desk;
  const rows = useMemo(() => {
    if (!eng) return null;
    const keys = [...eng.by.keys()];
    const kinds = KINDS_IN_ORDER.flatMap((kind) => { const list = keys.filter((k) => eng.by.get(k)!.kind === kind); const h = hoursIn(m, eng, list); return h ? [{ kind, h }] : []; });
    const waves = byWave(m).map(({ wave }) => ({ wave, h: hoursIn(m, eng, keys.filter((k) => goes(choiceOf(m, k)) && choiceOf(m, k).wave === wave)) }));
    return { kinds, waves, all: hoursIn(m, eng, keys) };
  }, [m, eng]);
  if (!rows || !eng) return null;
  return (
    <Section title="Effort" aside={`${[hoursWords(rows.all), daysWords(rows.all)].filter(Boolean).join(', ')}. A first guess of this app: change it where you know better`}>
      <Facts rows={[['By kind', rows.kinds.map((x) => `${ruleOf(x.kind).many}: ${hoursWords(x.h)}`).join(' · ')], ['By wave', rows.waves.map((x) => `${x.wave ? `Wave ${x.wave}` : 'No wave'}: ${hoursWords(x.h)}`).join(' · ')], ['Not read', eng.eng.unread.join('\n') && <span style={{ whiteSpace: 'pre-line' }}>{eng.eng.unread.join('\n')}</span>]]} />
    </Section>
  );
}

/** What was worked out for one query, script, text or journey. */
export function EngDetail({ desk, asset: a }: { desk: Desk; asset: Asset }) {
  const { eng } = desk;
  const key = assetKey(a);
  const fate = eng?.fates.get(key)?.fate;
  const draft = useMemo(() => (fate && fate !== 'nothing' && a.detail?.sql ? draftSql(a.detail.sql, fate) : null), [fate, a]);
  if (!eng) return null;
  if (a.kind === 'journey') return eng.eng.journeys[key] ? <Section title="As a flow"><Hint>Its steps side by side with the flow’s, and a draft of the flow, are under <Link onClick={() => desk.onTab('journeys')}>Journeys</Link>.</Hint></Section> : null;
  if (a.kind === 'query')
    return (
      <Section title={`${FATES[fate ?? 'look'].word}: a first draft`} aside="In Data Cloud’s SQL, never run">
        {draft?.sql ? <CodeBox label="the draft" text={draft.sql} /> : <Hint>There is no draft: {fate === 'nothing' ? 'nothing replaces it' : 'its SQL can’t be read by this app'}.</Hint>}
        {!!draft?.notes.length && <Steps items={draft.notes} />}
        {a.detail?.sql && <CodeBox label="the query now" text={a.detail.sql} height={160} />}
      </Section>
    );
  if (a.kind === 'script') {
    const s = scriptOf(a);
    return <Section title="What it does" aside="Read from its calls. A script isn’t translated"><Steps items={s.does} /></Section>;
  }
  if (a.kind === 'email-template' || a.kind === 'content-block' || a.kind === 'cloud-page') {
    const looks = eng.eng.lookups.filter((l) => l.asset === key);
    const { statements } = codeOf(a);
    return looks.length ? (
      <Section title="What it looks up" aside={count(looks.length, 'time', 'times')}>
        <Grid head={['Function', 'Data extension', 'What that is']} rows={looks.map((l, i) => ({ key: String(i), cells: [l.fn, eng.eng.tables[l.table]?.name ?? (l.table.replace(/^name:/, '') || 'A name it puts together'), ROLES[eng.roles.get(l.table)?.role ?? 'lookup'].word] }))} />
        <Said keys={['lookups']} />
      </Section>
    ) : statements ? <Section title="Its code"><Hint>{count(statements, 'piece', 'pieces')} of AMPscript. Content shows what each becomes.</Hint></Section> : null;
  }
  return null;
}
