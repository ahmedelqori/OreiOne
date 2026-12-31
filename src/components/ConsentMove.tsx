// The Move Consent page: from Pardot (Account Engagement) to Marketing Cloud
// Next, step by step. Where the consent is, which subscription it becomes, what's in it, the
// way to move it, and whether it arrived. What's read stays in the window; files go to Downloads.

import { FileUp } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { noObject, SUBS_SOQL } from '../lib/consent';
import {
  canSave, COLUMNS, consentDates, crmCountSoql, crmSoql, datesOf, dayOrder, importFiles, isService, likelyLakes, matchColumns, matchFields, MOST, NOT_THERE, PAGE, PEOPLE, readCrm, readGiven, readLake, readLakes, readProspects, readTargets, startDate, STATE, together, total, TO_MOVE,
  typesSql, wayFor, type Columns, type DayOrder, type Days, type Fields, type Given, type Got, type LakeObject, type LakeSource, type Move, type State, type States, type Target,
} from '../lib/consent-move';
import { queryAll, request } from '../lib/direct';
import { num, str } from '../lib/loyalty';
import { parseCsv } from '../lib/tasks';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { ConsentChain } from './ConsentChain';
import { CloudError, full, Muted, RunErrorFor, runSql, useRead, when } from './ConsentParts';
import { Grid } from './Loyalty';
import { NoConnection, PageLine, PageShell, RunError, SHEETS, ToolButton } from './Page';
import { Section, Select, Tabs } from './Panels';
import { fieldStyle, PrimaryButton, SecondaryButton, sheet, Switch } from './ui';

type Kind = 'lake' | 'csv' | 'crm';
const KINDS: { key: Kind; label: string }[] = [
  { key: 'lake', label: 'A Data Cloud object' },
  { key: 'csv', label: 'A CSV from Pardot' },
  { key: 'crm', label: 'Contacts and leads' },
];
/** A choice that's complete: `sig` changes with every part of it, `read` gets what's there. */
interface Source {
  sig: string;
  lake: LakeSource | null;
  read: (target: Target) => Promise<Got & { notes?: string[] }>;
}
const n = (x: number) => x.toLocaleString();
const count = (x: number, one: string, many: string) => `${n(x)} ${x === 1 ? one : many}`;

/** It stays when you go to another page: reading it all took a while, and Consent is where you look one person up. */
export function MoveConsentView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  return (
    <PageShell visible={visible} title="Move Consent" org={active} bare={!!active}>
      {active ? <MoveConsent key={active.username} org={active} /> : <NoConnection what="move consent to it" />}
    </PageShell>
  );
}

function MoveConsent({ org }: { org: Org }) {
  const { t } = useUi();
  const [kind, setKind] = useState<Kind>('lake');
  const [sources, setSources] = useState<Partial<Record<Kind, Source | null>>>({});
  const source = sources[kind] ?? null;
  const [targetId, setTargetId] = useState('');
  const [again, setAgain] = useState(0);
  const targets = useRead(`targets ${again}`, () => queryAll(org, SUBS_SOQL).then(readTargets));
  // The source's own channel type is the likely one, when this org has it.
  const known = targets.value?.find((x) => x.id === targetId) ?? targets.value?.find((x) => source?.lake?.type && x.id.slice(0, 15) === source.lake.type.slice(0, 15));
  const target = known ?? null;
  const sig = source && target ? `${source.sig} ${target.id}` : null;
  const [asked, setAsked] = useState<{ sig: string; n: number } | null>(null);
  const read = useRead(asked && asked.sig === sig ? `${asked.sig} ${asked.n}` : null, () => source!.read(target!));
  const got = read.value;
  const [checked, setChecked] = useState<{ sig: string; n: number } | null>(null);
  const next = (was: { n: number } | null) => ({ sig: sig!, n: (was?.n ?? 0) + 1 });
  const set = (k: Kind) => (s: Source | null) => setSources((was) => (was[k]?.sig === s?.sig ? was : { ...was, [k]: s }));
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: 1, minWidth: 0, overflowY: 'auto' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22, padding: '14px 18px 22px', userSelect: 'text', WebkitUserSelect: 'text' }}>
          <Muted>Bring the consent of a Pardot (Account Engagement) customer to Marketing Cloud Next. Opt-outs come first all the way: losing one means mailing somebody who said no. Addresses are read into this window and kept nowhere, except in the files you save. <PageLine view="consent" link="Open Consent">Only one person to look up?</PageLine></Muted>
          <Step n={1} title="Where the consent is now" open>
            <Tabs items={KINDS} value={kind} onChange={setKind} label="Where the consent is" style={{ alignSelf: 'flex-start' }} />
            <div style={{ display: kind === 'lake' ? 'contents' : 'none' }}>
              <LakePart org={org} targets={targets.value ?? []} onSource={set('lake')} />
            </div>
            <div style={{ display: kind === 'csv' ? 'contents' : 'none' }}>
              <CsvPart org={org} onSource={set('csv')} />
            </div>
            {kind === 'crm' && <CrmPart org={org} onSource={set('crm')} />}
          </Step>
          <Step n={2} title="Which subscription it becomes" open={!!source}>
            {targets.loading ? (
              <Muted>Reading the subscriptions…</Muted>
            ) : !targets.value ? (
              noObject(targets.error) ? <Muted>This org has no communication subscriptions, or you can’t see them.</Muted> : <RunErrorFor what="the subscriptions" error={targets.error} org={org} onRetry={() => setAgain((x) => x + 1)} />
            ) : !targets.value.length ? (
              <Muted>This org has no subscription on the email channel yet. Create one in Marketing Cloud Next first.</Muted>
            ) : (
              <>
                <Select plain label="Subscription" value={target?.id ?? ''} options={[...(target ? [] : [{ value: '', label: 'Choose a subscription…' }]), ...targets.value.map((x) => ({ value: x.id, label: `${x.subscription} · ${x.name}` }))]} onChange={setTargetId} width={380} />
                <Muted>One subscription at a time. Only the ones on the email channel are listed: that’s all Pardot has.</Muted>
              </>
            )}
          </Step>
          <Step n={3} title="What’s in it" open={!!sig}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <PrimaryButton onClick={() => setAsked(next(asked))} disabled={read.loading}>
                {read.loading ? 'Reading…' : got ? 'Read it again' : 'Read it'}
              </PrimaryButton>
              <Muted>It only reads. The Data Cloud queries use your org’s credits.</Muted>
            </div>
            {read.error !== undefined && <RunError error={read.error} org={org} onRetry={() => setAsked(next(asked))} />}
            {got && <Contents org={org} got={got} onRetry={() => setAsked(next(asked))} />}
          </Step>
          <Step n={4} title="How to move it" open={!!got}>
            {got && target && <Ways key={sig} org={org} got={got} target={target} lake={source!.lake} />}
          </Step>
          <Step n={5} title="Check it worked" open={!!got}>
            {got && target && <Arrived org={org} source={source!} target={target} run={checked?.sig === sig ? checked.n : 0} onRun={() => setChecked(next(checked))} />}
          </Step>
        </div>
      </div>
    </div>
  );
}

function Step({ n: number, title, open, children }: { n: number; title: string; open: boolean; children: ReactNode }) {
  const { t } = useUi();
  return (
    <section aria-label={`Step ${number}: ${title}`} style={{ display: 'grid', gridTemplateColumns: '22px minmax(0, 1fr)', columnGap: 10 }}>
      <span aria-hidden style={{ fontSize: 13, fontWeight: 600, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{number}</span>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600, color: open ? t.text : t.text2 }}>{title}</h3>
        {open ? children : <Muted>Opens when step {number === 5 ? 3 : number - 1} is done.</Muted>}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- step 1

const Labelled = ({ text, children }: { text: string; children: ReactNode }) => {
  const { t } = useUi();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
      <span aria-hidden style={{ fontSize: 11.5, color: t.text2 }}>{text}</span>
      {children}
    </div>
  );
};
const Row4 = ({ children }: { children: ReactNode }) => <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 12px' }}>{children}</div>;

const FIELDS: { key: keyof Fields; label: string; none: string }[] = [
  { key: 'value', label: 'Email address', none: 'Choose a field…' },
  { key: 'status', label: 'Consent status', none: 'Choose a field…' },
  { key: 'at', label: 'Date of the answer', none: 'It has none' },
  { key: 'type', label: 'Channel type', none: 'It has none' },
];

function LakePart({ org, targets, onSource }: { org: Org; targets: Target[]; onSource: (s: Source | null) => void }) {
  const [round, setRound] = useState(0);
  const lakes = useRead(String(round), () => request(org, 'GET', 'ssot/metadata?entityType=DataLakeObject').then(readLakes));
  const [name, setName] = useState('');
  const [own, setOwn] = useState<Partial<Fields>>({});
  const [type, setType] = useState('');
  const likely = likelyLakes(lakes.value ?? []);
  const object = lakes.value?.find((o) => o.name === name) ?? null;
  const fields = object && { ...matchFields(object), ...own };
  const typed = !!fields?.type;
  const types = useRead(object && typed ? `${round} ${object.name} ${fields!.type}` : null, () => runSql(org, typesSql(object!, fields!.type)));
  const kinds = types.value?.map((r) => ({ type: str(r, 'type'), total: num(r, 'total') })) ?? [];
  const chosen = kinds.find((k) => k.type === type) ?? (kinds.length === 1 ? kinds[0] : null);
  const ready = object && fields!.value && fields!.status && (!typed || chosen) ? { object, fields: fields!, type: typed ? chosen!.type : '' } : null;
  useSource(ready && `${ready.object.name} ${JSON.stringify(ready.fields)} ${ready.type}`, () => ({ lake: ready, read: (target) => readLake((sql) => runSql(org, sql), ready!, target, org.orgId) }), onSource);

  if (lakes.loading) return <Muted>Looking for lake objects that hold consent…</Muted>;
  if (!lakes.value) return <CloudError org={org} error={lakes.error} onRetry={() => setRound((x) => x + 1)} />;
  if (!lakes.value.length) return <Muted>Data Cloud here has no lake objects.</Muted>;
  const option = (o: LakeObject) => ({ value: o.name, label: likely.includes(o) ? `${o.name} (looks like consent)` : o.name });
  const named = (id: string) => targets.find((x) => x.id.slice(0, 15) === id.slice(0, 15))?.name;
  return (
    <>
      <Select
        plain
        label="Lake object"
        value={name}
        options={[...(object ? [] : [{ value: '', label: 'Choose a lake object…' }]), ...likely.map(option), ...lakes.value.filter((o) => !likely.includes(o)).map(option)]}
        onChange={(v) => {
          setName(v);
          setOwn({});
          setType('');
        }}
        width={440}
      />
      {!object && <Muted>{likely.length ? `${count(likely.length, 'object has', 'objects have')} the fields of a consent list, and ${likely.length === 1 ? 'comes' : 'come'} first.` : 'None has the usual field names of a consent list. Choose the one that holds it and match its fields.'}</Muted>}
      {object && (
        <>
          <Row4>
            {FIELDS.map((f) => (
              <Labelled key={f.key} text={f.label}>
                <Select plain label={f.label} value={fields![f.key]} options={[{ value: '', label: f.none }, ...object.fields.map((x) => ({ value: x.name, label: x.name }))]} onChange={(v) => setOwn({ ...own, [f.key]: v })} width={210} />
              </Labelled>
            ))}
          </Row4>
          {isService(object, org.orgId) && <Muted>This is where this org’s own consent service writes. What’s in here is already where a send looks, so there should be nothing to move.</Muted>}
          {typed && types.loading && <Muted>Reading its channel types…</Muted>}
          {typed && types.error !== undefined && <RunErrorFor what="the channel types" error={types.error} org={org} onRetry={() => setRound((x) => x + 1)} />}
          {typed && types.value && !kinds.length && <Muted>This object has no rows.</Muted>}
          {kinds.length > 0 && (
            <Labelled text="Only the rows of this channel type">
              <Select plain label="Channel type to keep" value={chosen?.type ?? ''} options={[...(chosen ? [] : [{ value: '', label: 'Choose a channel type…' }]), ...kinds.map((k) => ({ value: k.type, label: `${named(k.type) ? `${named(k.type)} · ` : ''}${k.type || '(empty)'} (${count(k.total, 'row', 'rows')})` }))]} onChange={setType} width={440} />
            </Labelled>
          )}
        </>
      )}
    </>
  );
}

/** Tells the page when what's chosen changes. `sig` stands for all of it. */
function useSource(sig: string | null, make: () => Omit<Source, 'sig'>, onSource: (s: Source | null) => void) {
  useEffect(() => onSource(sig === null ? null : { sig, ...make() }), [sig]);
}

const ASSUME = { title: 'Count people who never opted out as opted in', hint: 'Never saying no isn’t saying yes. Switch it on only if you can show that they agreed. These opt-ins have no date, so any opt-out beats them.' };

function CsvPart({ org, onSource }: { org: Org; onSource: (s: Source | null) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [read, setRead] = useState<{ n: number; name: string; heads: string[]; rows: string[][] } | null>(null);
  const [columns, setColumns] = useState<Columns>({ email: '', out: '', dnc: '', inAt: '', at: '' });
  const [picked, setPicked] = useState<DayOrder | ''>('');
  const [assume, setAssume] = useState(false);
  const [problem, setProblem] = useState('');
  const take = (name: string, text: string) => {
    const [heads = [], ...rows] = parseCsv(text);
    setProblem(rows.length ? '' : 'That file has no rows under its first line.');
    if (!rows.length) return setRead(null);
    const clean = heads.map((h) => h.trim());
    setRead({ n: (read?.n ?? 0) + 1, name, heads: clean, rows });
    setColumns(matchColumns(clean));
    setPicked('');
  };
  const cells = (c: string) => (c && read ? read.rows.map((r) => r[read.heads.indexOf(c)] ?? '') : []);
  const written = dayOrder([...cells(columns.inAt), ...cells(columns.at)]);
  const order = picked || (written === 'unsure' ? '' : (written ?? 'mdy'));
  const whole = read && columns.email && (columns.out || columns.dnc || columns.inAt) && order;
  const parsed = whole ? readProspects(read.heads, read.rows, columns, order, assume) : null;
  useSource(parsed && `csv ${read!.n} ${JSON.stringify(columns)} ${order} ${assume}`, () => ({ lake: null, read: (target) => readGiven((sql) => runSql(org, sql), parsed!.given, target, org.orgId) }), onSource);
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <ToolButton Icon={FileUp} onClick={() => file.current?.click()}>
          {read ? 'Read another file' : 'Read a CSV file'}
        </ToolButton>
        <input
          ref={file}
          type="file"
          accept=".csv,.txt"
          aria-label="CSV file"
          tabIndex={-1}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f && f.size > 100_000_000) setProblem('That file is too big to read here (100 MB at most).');
            else if (f) void f.text().then((text) => take(f.name, text));
          }}
          style={{ display: 'none' }}
        />
        <Muted>{read ? `${read.name}: ${count(read.rows.length, 'row', 'rows')}` : 'In Pardot: Prospects, then Tools, then CSV Export, with all fields.'}</Muted>
      </div>
      {problem && <Muted>{problem}</Muted>}
      {read && (
        <>
          <Row4>
            {COLUMNS.map((c) => (
              <Labelled key={c.key} text={c.label}>
                <Select plain label={c.label} value={columns[c.key]} options={[{ value: '', label: 'Not in the file' }, ...read.heads.map((h) => ({ value: h, label: h || '(no name)' }))]} onChange={(v) => setColumns({ ...columns, [c.key]: v })} width={180} />
              </Labelled>
            ))}
            {written && (
              <Labelled text="Dates are written">
                <Select plain label="Dates are written" value={order} options={[...(order ? [] : [{ value: '' as const, label: 'Choose…' }]), { value: 'dmy' as const, label: 'Day/month/year' }, { value: 'mdy' as const, label: 'Month/day/year' }]} onChange={setPicked} width={180} />
              </Labelled>
            )}
          </Row4>
          {!columns.email && <Muted>Choose the column with the email address.</Muted>}
          {columns.email && !columns.out && !columns.dnc && !columns.inAt && <Muted>Choose at least one column that says who opted in or out.</Muted>}
          {columns.email && !columns.out && !columns.dnc && columns.inAt && <Muted>No column says who opted out, so everybody with an opted-in date counts as opted in. Make sure the export includes “Opted Out” and “Do Not Email”.{assume && ' Until one is chosen, nobody else is counted as opted in.'}</Muted>}
          {!order && <Muted>Nothing in the file settles whether 03/04 is in March or in April. Choose how its dates are written.</Muted>}
          <Muted>Anything but a no under opted out or do not email counts as an opt-out, dated by “Last updated”: Pardot doesn’t export when it happened. An opted-in date counts as an opt-in. Times without a zone are read as UTC.</Muted>
          <div style={{ maxWidth: 620 }}>
            <Switch on={assume} onClick={() => setAssume(!assume)} {...ASSUME} />
          </div>
          {!!parsed?.dates && <Muted>{count(parsed.dates, 'date', 'dates')} can’t be read. Those answers count as having no date.</Muted>}
        </>
      )}
    </>
  );
}

function CrmPart({ org, onSource }: { org: Org; onSource: (s: Source | null) => void }) {
  const [assume, setAssume] = useState(false);
  const [dates, setDates] = useState<Partial<Record<string, string>>>({});
  const found = useRead('dates', async () => Object.fromEntries(await Promise.all(PEOPLE.map(async (o) => [o, await request(org, 'GET', `sobjects/${o}/describe`).then(consentDates, () => [])] as const))));
  const dateOf = (o: string) => {
    const list = found.value?.[o] ?? [];
    return list.find((f) => f.name === (dates[o] ?? startDate(list))) ?? null;
  };
  useSource(found.value ? `crm ${assume} ${PEOPLE.map((o) => dateOf(o)?.name).join()}` : null, () => ({ lake: null, read: (target) => readPeople(org, target, assume, dateOf) }), onSource);
  return (
    <>
      <Muted>Reads “Email Opt Out” on contacts and leads. Pardot’s own opt-outs are only here if its connector syncs them.</Muted>
      <div style={{ maxWidth: 620 }}>
        <Switch on={assume} onClick={() => setAssume(!assume)} {...ASSUME} />
      </div>
      {found.loading ? (
        <Muted>Looking for a field with the date…</Muted>
      ) : (
        <Row4>
          {PEOPLE.map((o) => {
            const list = found.value?.[o] ?? [];
            const date = dateOf(o);
            const of = date && datesOf(date);
            return list.length ? (
              <Labelled key={o} text={`${o}: date of the answer`}>
                <Select plain label={`${o}: date of the answer`} value={date?.name ?? ''} options={[...list.map((f) => ({ value: f.name, label: `${f.label} (${f.name})` })), { value: '', label: 'None of these' }]} onChange={(v) => setDates({ ...dates, [o]: v })} width={280} />
                {of === 'in' && <Muted>Dates the opt-ins only. Opt-outs have no date, so they win.</Muted>}
                {of === 'out' && <Muted>Dates the opt-outs only.</Muted>}
              </Labelled>
            ) : (
              <Muted key={o}>{o}: no field with the date was found, so its answers have none.</Muted>
            );
          })}
        </Row4>
      )}
    </>
  );
}

async function readPeople(org: Org, target: Target, assume: boolean, dateOf: (o: string) => { name: string; label: string } | null): Promise<Got & { notes: string[] }> {
  const notes: string[] = [];
  const failed: unknown[] = [];
  const parts = await Promise.all(
    PEOPLE.map(async (o): Promise<Given[] | null> => {
      const date = dateOf(o);
      try {
        const many = num((await queryAll(org, crmCountSoql(o, assume)))[0], 'total');
        if (many > MOST) throw { kind: 'invalid', message: `${n(many)} are too many to read here. Read their lake object in Data Cloud instead.` };
        return readCrm(await queryAll(org, crmSoql(o, date?.name ?? '', assume)), date?.name ?? '', date ? datesOf(date) : 'both');
      } catch (e) {
        failed.push(e);
        const why = errorText(e);
        notes.push(`${o}s couldn’t be read, so nothing below counts them${assume ? ', nor any opt-in: one of them may have opted out there' : ''}. ${/No such column/i.test(why) ? 'Your user can’t see Email Opt Out on them: ask an admin for read access to that field.' : why}`);
        return null;
      }
    }),
  );
  if (failed.length === PEOPLE.length) throw failed[0];
  return { ...(await readGiven((sql) => runSql(org, sql), together(parts), target, org.orgId)), notes };
}

// ---------------------------------------------------------------- step 3

function Contents({ org, got, onRetry }: { org: Org; got: Got & { notes?: string[] }; onRetry: () => void }) {
  const f = got.facts;
  const lines: [string, number, string][] = [
    ['Opted out', f.out, ''],
    ['Opted in', f.in, ''],
    ['No answer', f.none, 'Neither an opt-in nor an opt-out. They aren’t moved: a send treats them as opted out.'],
    ['No address', f.empty, 'Nothing to file the answer under.'],
    ['Address the import can’t take', f.invalid, 'One of these holds up a whole import file. Step 4 saves them apart.'],
    ['Address with capital letters', f.upper, 'Moved in lower case, so each person has one answer.'],
    ['Addresses there more than once', f.repeated, 'The latest answer is moved.'],
    ['Addresses with both answers', f.mixed, 'The latest one wins, and the opt-out when they’re equal or the opt-out has no date.'],
  ];
  return (
    <>
      {got.notes?.map((x) => <Muted key={x}>{x}</Muted>)}
      <Grid head={['', 'Count', 'What happens']} right={[1]} rows={[{ key: 'rows', cells: ['Rows', n(f.rows), ''] }, ...lines.map(([label, x, what]) => ({ key: label, cells: [label, n(x), x ? <span style={{ whiteSpace: 'normal' }}>{what}</span> : ''] }))]} />
      <Section title="Next to what Marketing Cloud Next has now" aside="One line for each address, latest answer only">
        {!!got.states?.in.stays && <Muted>{count(got.states.in.stays, 'person', 'people')} opted in here but opted out in Data Cloud, maybe only through a data stream, and the opt-in isn’t known to be newer. The opt-out stays.</Muted>}
        {got.states ? <StatesGrid states={got.states} /> : <CloudError org={org} error={got.failed} onRetry={onRetry} />}
        {!got.states && <Muted>Without it, nobody knows who opted out there since. Step 4 only saves opt-outs until it can be read.</Muted>}
        <Muted>Only rows from this org’s consent service count as being there. Data Cloud can be about 15 minutes behind, and the cache a send reads can’t be read from here.</Muted>
      </Section>
    </>
  );
}

const StatesGrid = ({ states }: { states: States }) => (
  <Grid
    head={['', 'Opted out', 'Opted in', 'Moved?']}
    right={[1, 2]}
    rows={(Object.keys(STATE) as State[]).map((s) => ({ key: s, cells: [<span style={{ whiteSpace: 'normal' }}>{STATE[s]}</span>, n(states.out[s]), n(states.in[s]), TO_MOVE.includes(s) ? 'Yes' : 'No'] }))}
  />
);

// ---------------------------------------------------------------- step 4

type Way = 'files' | 'flow';

function Ways({ org, got, target, lake }: { org: Org; got: Got; target: Target; lake: LakeSource | null }) {
  const f = got.facts;
  const left = got.states ? total(got.states, TO_MOVE) : f.in + f.out;
  const fit = wayFor(left, !!lake);
  const [way, setWay] = useState<Way>(fit.way);
  if (!left && !f.invalid) return <Muted>{f.in + f.out ? 'Nothing to move: every answer is already there, or one that stays is.' : 'Nothing to move: the source has no opt-in and no opt-out.'}</Muted>;
  return (
    <>
      <Muted>{fit.why}</Muted>
      {lake && <Tabs items={[{ key: 'files', label: 'Import files' }, { key: 'flow', label: 'Data transform and flow' }]} value={way} onChange={setWay} label="How to move it" style={{ alignSelf: 'flex-start' }} />}
      <Muted>Never write to the consent object itself, with a stream, a transform or the API: it looks right in Data Cloud, but a send doesn’t read it.</Muted>
      {way === 'files' || !lake ? <Files org={org} got={got} target={target} left={got.states ? left : f.out} /> : <ConsentChain key={target.id} org={org} got={got} target={target} lake={lake} />}
    </>
  );
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const said = (s: 'in' | 'out') => (s === 'out' ? 'Opted out' : 'Opted in');

function Files({ org, got, target, left }: { org: Org; got: Got; target: Target; left: number }) {
  const { t } = useUi();
  const { act } = useStore();
  // Opt-ins start without a date: today's would beat an opt-out that’s already there.
  const [days, setDays] = useState<Days>(() => ({ out: today(), in: '' }));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ file: string; what: string }[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<unknown>(null);
  const job = async (work: () => Promise<{ file: string; what: string }[]>) => {
    setBusy(true);
    setError(null);
    setNote('');
    try {
      setSaved(await work());
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const save = async (list: Move[], label: string) => {
    const done: { file: string; what: string }[] = [];
    for (const f of importFiles(list, label, days)) {
      const file = await act.saveFile(f.name, 'csv', f.csv);
      if (!file) break;
      done.push({ file, what: `${count(f.rows, 'address', 'addresses')}. In the import, choose the status ${f.status}.` });
    }
    return done;
  };
  const all = () =>
    job(async () => {
      const list = await got.moves(TO_MOVE);
      const bare = list.filter((m) => !canSave(m, days)).length;
      if (!list.length) setNote('Nothing to save: every answer is already there, or one that stays is.');
      else if (bare) setNote(`${count(bare, 'opt-in has', 'opt-ins have')} no date and ${bare === 1 ? 'isn’t' : 'aren’t'} in the files. Choose a date for ${bare === 1 ? 'it' : 'them'} above to save ${bare === 1 ? 'it' : 'them'} too.`);
      return save(list, target.name);
    });
  // One status in a file, so the five are all opt-outs when there are any.
  const five = () =>
    job(async () => {
      const list = (await got.moves(TO_MOVE, PAGE)).filter((m) => canSave(m, days));
      if (!list.length) setNote('Nothing to save: no answer is left to move, or the opt-ins that are left have no date. Choose one above.');
      return save(list.filter((m) => m.said === list[0].said).slice(0, 5), `Test ${target.name}`);
    });
  const apart = () =>
    job(async () => {
      const { list, cut } = await got.left();
      if (cut) setNote(`Only the first ${n(list.length)} were read, opt-outs first. There can be more: correct these, then read the source again in step 3.`);
      const file = await act.saveXlsx(`Consent left out - ${target.name}`, 'Left out', ['Address', 'Answer', 'Date'], list.map((l) => [l.raw, said(l.said), l.at]));
      return file ? [{ file, what: `${count(list.length, 'answer', 'answers')} the import can’t take. Correct the address, or record it with Update Consent on the person’s record.` }] : [];
    });
  return (
    <>
      {left > MOST && <Muted>These files would hold more than {n(MOST)} addresses, too many to read here. Use the data transform and the flow.</Muted>}
      <Row4>
        {(['out', 'in'] as const).map((s) => {
          const text = `Date for ${s === 'out' ? 'opt-outs' : 'opt-ins'} without one`;
          return (
            (s === 'out' || got.states) && (
              <Labelled key={s} text={text}>
                <input type="date" aria-label={text} value={days[s]} max={today()} onChange={(e) => setDays({ ...days, [s]: e.target.value })} style={{ ...fieldStyle(t), width: 160 }} />
              </Labelled>
            )
          );
        })}
      </Row4>
      <Muted>The import needs a date for each answer, and ignores one that’s older than what’s there.{got.states && ' Opt-ins without a date are left out until you choose one: a day by which you can show they had agreed. It beats any opt-out from before that day.'}</Muted>
      {!got.states && <Muted>Only opt-outs are saved: what Data Cloud holds now couldn’t be read, so an opt-in could undo an opt-out that’s already there. Read it again in step 3.</Muted>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <SecondaryButton onClick={() => void five()} disabled={busy || !left || !days.out}>Save the first 5 as a test</SecondaryButton>
        <PrimaryButton onClick={() => void all()} disabled={busy || !left || !days.out || left > MOST}>
          {busy ? 'Working…' : 'Save the import files'}
        </PrimaryButton>
        {got.facts.invalid > 0 && <SecondaryButton onClick={() => void apart()} disabled={busy}>Save the ones left out</SecondaryButton>}
      </div>
      {note && <p role="status" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>{note}</p>}
      {error !== null && <RunError error={error} org={org} />}
      {saved.length > 0 && (
        <ul role="status" style={{ listStyle: 'none', margin: 0, padding: 0, fontSize: 12.5, lineHeight: 1.6, overflowWrap: 'anywhere' }}>
          {saved.map((x) => (
            <li key={x.file}>
              <strong style={{ fontWeight: 600 }}>{x.file}</strong> · {x.what}
            </li>
          ))}
        </ul>
      )}
      <Section title="Importing them">
        <Muted>1. Try the 5 first, then check them in step 5 and with Update Consent on one person’s record.</Muted>
        <Muted>2. In Marketing Cloud Next, open Consent, then Consent Imports, then Import. Choose the channel Email, the subscription “{target.subscription}” and the status of the file. Do the opt-outs first.</Muted>
        <Muted>3. The people must be in the org already: an import adds consent to addresses it knows, and creates nobody. Files left “In Progress” have a row it can’t take.</Muted>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- step 5

const SHOWN = 200;

function Arrived({ org, source, target, run, onRun }: { org: Org; source: Source; target: Target; run: number; onRun: () => void }) {
  const { act } = useStore();
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<unknown>(null);
  const read = useRead(run ? `${source.sig} ${target.id} ${run}` : null, async () => {
    const got = await source.read(target);
    if (!got.states) throw got.failed;
    return { got, states: got.states, list: await got.moves(NOT_THERE, SHOWN) };
  });
  const r = read.value;
  const open = r ? total(r.states, NOT_THERE) : 0;
  const outs = r ? total(r.states, NOT_THERE, 'out') : 0;
  const excel = async () => {
    setBusy(true);
    setSaving(null);
    try {
      const list = await r!.got.moves(NOT_THERE);
      await act.saveXlsx(`Consent not arrived - ${target.name}`, 'Not arrived', ['Address', 'Answer', 'Date', 'In Marketing Cloud Next'], list.map((m) => [m.address, said(m.said), m.at, STATE[m.state]]));
    } catch (e) {
      setSaving(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <SecondaryButton onClick={onRun} disabled={read.loading}>{read.loading ? 'Checking…' : r ? 'Check again' : 'Check now'}</SecondaryButton>
        <Muted>Compares every address in the source with the consent in Data Cloud. Wait about 15 minutes after a move.</Muted>
      </div>
      {read.error !== undefined && <CloudError org={org} error={read.error} onRetry={onRun} />}
      {r && (
        <>
          <Muted>
            {count(total(r.states, ['same']), 'address has', 'addresses have')} arrived with the right answer. {open ? `${n(open)} ${open === 1 ? 'hasn’t' : 'haven’t'}, ${outs ? `${n(outs)} of them opted out` : 'none of them opted out'}.` : 'None is missing or different.'}
          </Muted>
          <StatesGrid states={r.states} />
          {r.list.length > 0 && (
            <Section title="Not there, or different" aside={`Opt-outs first${open > r.list.length ? `, ${n(r.list.length)} of ${n(open)}` : ''}`}>
              <Grid head={['Address', 'Answer', 'Date', 'In Marketing Cloud Next']} rows={r.list.map((m) => ({ key: m.address, cells: [full(m.address), said(m.said), when(m.at) || '—', full(STATE[m.state])] }))} />
              <div>
                <SecondaryButton onClick={() => void excel()} disabled={busy}>{busy ? 'Saving…' : 'Save as Excel'}</SecondaryButton>
              </div>
              {open > MOST && <Muted>The file holds the first {n(MOST)}.</Muted>}
              {saving !== null && <RunError error={saving} org={org} />}
            </Section>
          )}
        </>
      )}
      <Muted>What a send reads is a copy that can’t be read from here. Data Cloud shows what the consent service recorded, by an import as well as by Create Consent. Update Consent on a person’s record shows what a send finds: open it for a few opt-outs.</Muted>
    </>
  );
}
