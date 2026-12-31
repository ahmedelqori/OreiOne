// The move's Data extensions, for Marketing Cloud Engagement: who is who, how much is looked up while sending, what
// each data extension really is, and how far back history comes.

import { useMemo, useRef, useState } from 'react';
import { ruleOf } from '../lib/migration-rules';
import { choose } from '../lib/migration';
import { engNeeds, looksBack, SHAPES, whoIsWho } from '../lib/migration-eng-needs';
import { didIn, ROLES, type EngFacts, type Role } from '../lib/migration-eng-rules';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Grid, Link } from './Loyalty';
import { RoleSelect, Said } from './MigrateEngParts';
import { count, named, type Desk } from './MigrateParts';
import { ResultSearch, ScrollSheets, SHEETS, useFindShortcut } from './Page';
import { Meter, Section, Select } from './Panels';
import { SecondaryButton, sheet } from './ui';

const SHOWN = 200;
const WRAPS = { display: 'block', minWidth: 190, whiteSpace: 'normal' } as const;

export function MigrateEngData({ desk, eng }: { desk: Desk; eng: EngFacts }) {
  const { t } = useUi();
  const { m } = desk;
  const e = eng.eng;
  const who = useMemo(() => whoIsWho(e.keys), [e]);
  const texts = useMemo(() => {
    const live = e.lookups.filter((l) => eng.seen.get(l.asset)?.use !== 'dead');
    return { mails: [...new Set(live.map((l) => l.asset))], tables: [...new Set(live.map((l) => l.table))], sending: new Set(live.filter((l) => !/:cloud-page:/.test(l.asset)).map((l) => l.asset)).size };
  }, [e, eng.seen]);
  const needs = useMemo(() => engNeeds(m, eng), [m, eng]);
  const back = useMemo(() => [...eng.by].flatMap(([k, a]) => (didIn(e.queries[k]).length ? [{ name: a.name, days: looksBack(a.detail?.sql ?? '') }] : [])), [eng.by, e]);
  const far = back.flatMap((x) => (typeof x.days === 'number' && x.days > 90 ? [{ ...x, days: x.days }] : []));
  const all = back.filter((x) => x.days === 'all').map((x) => x.name);
  const untold = back.filter((x) => x.days === null).map((x) => x.name);
  // What takes columns without saying which: an extract takes them all, and some queries can't be followed.
  const unseen = useMemo(() => [...eng.by].filter(([k, a]) => eng.seen.get(k)?.use !== 'dead' && (a.kind === 'extract' || e.queries[k]?.whole === false)).map(([, a]) => a.name), [eng, e]);
  const box = { ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px', gap: 16 } as const;
  return (
    <div style={SHEETS}>
      <ScrollSheets>
        <div style={box}>
          <Section title="Lookups are the size of the job">
            <p style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{texts.mails.length ? `${count(texts.mails.length, 'text looks', 'texts look')} something up in ${count(texts.tables.length, 'data extension', 'data extensions')}, ${texts.sending === texts.mails.length ? (texts.mails.length === 1 ? 'while it’s sent' : 'while they’re sent') : `${texts.sending.toLocaleString()} of them while they’re sent`}` : 'No text looks anything up'}</p>
            <Hint>{texts.mails.length ? `${named(texts.tables.map((k) => e.tables[k]?.name ?? (k.replace(/^name:/, '') || 'a name it puts together')), 6)}. Each has to be an object in Data Cloud first, or its values in the data graph.` : 'Each message has what it shows in the data extension it’s sent to.'}</Hint>
            <Said keys={['lookups']} />
          </Section>
        </div>
        <div style={box}>
          <Section title="Who is who" aside={who.looked ? `${who.looked.toLocaleString()} keys looked at, in ${count(e.keys.length, 'audience', 'audiences')}. Only counted, not kept` : undefined}>
            <Note tone={who.verdict === 'same' ? 'green' : 'amber'}><strong style={{ fontWeight: 600 }}>{who.title}.</strong> {who.text}</Note>
            {who.shapes.map((s) => (
              <div key={s.shape} style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 170px) minmax(60px, 260px) auto', alignItems: 'center', gap: 12, fontSize: 13 }}>
                <span>{SHAPES[s.shape]}</span><Meter value={s.n / who.looked} tone="accent" label={SHAPES[s.shape]} /><Hint>{s.n.toLocaleString()}</Hint>
              </div>
            ))}
            <Said keys={['key', 'states']} />
          </Section>
        </div>
        <Tables desk={desk} eng={eng} />
        <div style={box}>
          <Section title="Columns something reads" aside={count(needs.length, 'column', 'columns')}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <Hint tone={unseen.length ? 'amber' : undefined}>These have to be on the person or in the data graph. {unseen.length ? `Which columns ${named(unseen, 5)} ${unseen.length === 1 ? 'takes' : 'take'} isn’t known, so look there before you leave the rest behind.` : 'The rest of the columns can stay behind.'}</Hint>
              {needs.length > 0 && <SecondaryButton onClick={() => desk.onPart('needs')} style={{ height: 26, fontSize: 12.5 }}>Where they are today</SecondaryButton>}
            </div>
          </Section>
        </div>
        <div style={box}>
          <Section title="How far back history comes">
            {far.length > 0 ? <Note tone="amber">{named(far.map((x) => x.name), 5)} {far.length === 1 ? 'looks' : 'look'} back up to {Math.max(...far.map((x) => x.days)).toLocaleString()} days, more than the bundles bring. Export the older part, or count it per person and import that.</Note> : !all.length && !untold.length && <Hint>{back.length ? `${count(back.length, 'query reads', 'queries read')} what people did, none further back than the bundles bring.` : 'No query reads what people did.'}</Hint>}
            {all.length > 0 && <Note tone="amber">{named(all, 5)} {all.length === 1 ? 'has' : 'have'} no limit on the days, so {all.length === 1 ? 'it' : 'they'} can look back further than the bundles bring.</Note>}
            {untold.length > 0 && <Note tone="amber">How far {named(untold, 5)} {untold.length === 1 ? 'looks' : 'look'} back can’t be told from the SQL. Read {untold.length === 1 ? 'it' : 'them'} before the bundles take over.</Note>}
            <Said keys={['history', 'dataExtensions']} />
          </Section>
        </div>
      </ScrollSheets>
    </div>
  );
}

function Tables({ desk, eng }: { desk: Desk; eng: EngFacts }) {
  const { t } = useUi();
  const input = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  useFindShortcut(desk.visible, input);
  const rows = useMemo(() => Object.entries(eng.eng.tables).map(([k, x]) => ({ k, x, r: eng.roles.get(k)!, readers: eng.readers.get(k)?.size ?? 0 })).sort((a, b) => b.readers + b.x.entries.length * 5 - a.readers - a.x.entries.length * 5 || a.x.name.localeCompare(b.x.name)), [eng]);
  const list = rows.filter((r) => (!role || r.r.role === role) && r.x.name.toLowerCase().includes(search.trim().toLowerCase()));
  const said = rows.filter((r) => r.r.said).length;
  return (
    <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 10px' }}>
      <Section title="What each data extension is" aside={`${count(rows.length, 'data extension', 'data extensions')}${said ? `, ${said} told by a person` : ''}`}>
        <Hint>Data Cloud wants to know what a table is before it can use it. A wrong guess is changed here, and the plan follows.</Hint>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <Select label="Show" value={role} onChange={setRole} options={[{ value: '' as const, label: 'Every sort' }, ...(Object.keys(ROLES) as Role[]).map((value) => ({ value, label: `${ROLES[value].word} (${rows.filter((r) => r.r.role === value).length})` }))]} />
          <ResultSearch value={search} onChange={setSearch} rows={rows.length} inputRef={input} width={200} />
        </div>
        {list.length ? (
          <Grid
            head={['Data extension', 'What it is', 'Why', 'It becomes', 'Rows']}
            right={[4]}
            rows={list.slice(0, SHOWN).map(({ k, x, r }) => ({
              key: k,
              cells: [
                <Link key="n" title={x.name} onClick={() => desk.onShow(eng.by.get(k)!)}>{x.name}</Link>,
                <span key="r" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><RoleSelect desk={desk} eng={eng} k={k} width={168} />{r.said && <SecondaryButton style={{ height: 24, fontSize: 12 }} onClick={() => desk.change((y) => choose(y, [k], { role: undefined }))}>Undo</SecondaryButton>}</span>,
                <span key="w" style={WRAPS}>{r.why}</span>, <span key="b" style={WRAPS}>{ROLES[r.role].becomes}</span>, x.rows === null ? '' : x.rows.toLocaleString(),
              ],
            }))}
          />
        ) : <Hint>{rows.length ? 'Nothing matches.' : `No ${ruleOf('data-extension').one.toLowerCase()} was read.`}</Hint>}
        {list.length > SHOWN && <Hint>The first {SHOWN} of {list.length.toLocaleString()} show. Search for the others.</Hint>}
      </Section>
    </div>
  );
}
