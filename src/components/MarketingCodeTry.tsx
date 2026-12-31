// "Try it" beside the code on the Marketing Code page: what one person gets and where it comes from,
// the values it's tried with, everybody at once, what the checks found, and help for a function.

import { ExternalLink, FileDown } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { Place } from '../lib/amp-run';
import type { Span } from '../lib/amp-parse';
import { getBackend } from '../lib/backend';
import { LEVELS, lineOf, type Checked } from '../lib/code-check';
import { ssjsCalls } from '../lib/code-check-ssjs';
import { AMP, docUrl, HBS, signature, SSJS, type Fn } from '../lib/code-ref';
import { needsOf, personName, readPeople, readTable, seriously, starterCsv, starterJson, starterTables, tryAll, type Around, type Issue, type Tried } from '../lib/code-try';
import { deTable, readDeFields, readExtensions, type McAccount, type Raw } from '../lib/marketing';
import { plural } from '../lib/orgs';
import { toCsv } from '../lib/soql';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Labeled, Note } from './DataIO';
import { isHtml, LEVEL_TONE, PlaceRow, Result, safeHtml, Written } from './MarketingCodeParts';
import { PickHint, Placeholder } from './Page';
import { Badge, SearchField, Section, Select, Tabs } from './Panels';
import { fieldStyle, IconButton, SecondaryButton, Spinner } from './ui';

export interface Values {
  /** null: made up from the code, until somebody writes their own. */
  people: string | null;
  tables: Record<string, string>;
  request: Record<string, string>;
  message: string;
}
export const NO_VALUES: Values = { people: null, tables: {}, request: {}, message: '' };
const MOST_PEOPLE = 200;

/** Everything Try it knows about this code and these values. */
export function useTry(text: string, checked: Checked, values: Values, place: Place) {
  const { seen } = checked;
  return useMemo(() => {
    const next = seen.cloud === 'next' && !!seen.stache;
    const needs = needsOf(text, seen);
    const starter = next ? starterJson(text) : starterCsv(needs.fields);
    const peopleText = values.people ?? starter;
    const { people, problem } = readPeople(peopleText);
    const madeTables = starterTables(text, seen);
    const tableText = (name: string) => values.tables[name] ?? madeTables[name] ?? '';
    const tables = needs.tables.map((n) => readTable(n, tableText(n))).filter((x) => x.columns.length && x.columns[0]);
    const around: Around = { tables, request: values.request, message: values.message, place };
    const all = seen.plainSsjs ? [] : tryAll(text, seen, people.slice(0, MOST_PEOPLE), around);
    return { needs, made: values.people === null, peopleText, tableText, problem, people, all, around, next };
  }, [text, seen, values, place]);
}
export type TryState = ReturnType<typeof useTry>;

const PANELS = [
  { key: 'result', label: 'Result' },
  { key: 'values', label: 'Values' },
  { key: 'all', label: 'Everybody' },
  { key: 'checks', label: 'Checks' },
  { key: 'help', label: 'Help' },
] as const;
export type Panel = (typeof PANELS)[number]['key'];

export function TryPanel({ text, checked, state, place, values, onValues, accounts, panel, onPanel, onShow, at }: { text: string; checked: Checked; state: TryState; place: Place; values: Values; onValues: (v: Values) => void; accounts: McAccount[]; panel: Panel; onPanel: (p: Panel) => void; onShow: (at: Span) => void; at: Fn | null }) {
  const { t } = useUi();
  const [person, setPerson] = useState(0);
  const { findings } = checked;
  const bad = state.all.filter((x) => x.issues.some(seriously)).length;
  const items = PANELS.map((p) => (p.key === 'checks' ? { ...p, count: findings.length || undefined, tone: findings.some((f) => f.level === 'secret' || f.level === 'error') ? ('red' as const) : findings.some((f) => f.level === 'warning') ? ('amber' as const) : undefined } : p.key === 'all' ? { ...p, count: bad || undefined, tone: 'red' as const } : p));
  return (
    <>
      <div style={{ flex: '0 0 auto', padding: '0 14px', borderBottom: `1px solid ${t.divider}` }}>
        <Tabs line items={items} value={panel} onChange={onPanel} label="About this code" />
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '12px 14px 18px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {panel === 'result' && <OnePerson {...{ text, checked, state, place, onShow, onPanel }} person={person} onPerson={setPerson} />}
        {panel === 'values' && <ValuesPanel {...{ state, values, onValues, accounts }} />}
        {panel === 'all' && <Everybody state={state} ssjs={checked.seen.plainSsjs} onPick={(i) => { setPerson(i); onPanel('result'); }} />}
        {panel === 'checks' && <Checks text={text} checked={checked} onShow={onShow} />}
        {panel === 'help' && <Help at={at} checked={checked} />}
      </div>
    </>
  );
}

const ISSUE: Record<Issue['kind'], { label: string; tone: 'red' | 'amber' | 'gray' }> = {
  stops: { label: 'Stops', tone: 'red' },
  'left out': { label: 'Left out', tone: 'red' },
  link: { label: 'Broken link', tone: 'red' },
  gap: { label: 'Gap', tone: 'red' },
  code: { label: 'Code shown', tone: 'red' },
  empty: { label: 'Empty', tone: 'gray' },
  unknown: { label: 'Not known', tone: 'amber' },
};

function List({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return <Section title={title} aside={aside}><div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>{children}</div></Section>;
}

function OnePerson({ text, checked, state, place, person, onPerson, onShow, onPanel }: { text: string; checked: Checked; state: TryState; place: Place; person: number; onPerson: (i: number) => void; onShow: (at: Span) => void; onPanel: (p: Panel) => void }) {
  const { act } = useStore();
  const [as, setAs] = useState<'seen' | 'text'>('seen');
  const { seen } = checked;
  const calls = useMemo(() => {
    const parts = seen.plainSsjs ? [{ from: 0, to: text.length }] : (checked.program?.pieces.flatMap((p) => (p.kind === 'ssjs' ? [{ from: p.codeFrom, to: p.codeTo }] : [])) ?? []);
    return parts.length ? ssjsCalls(text, parts) : [];
  }, [text, checked, seen]);
  const script = seen.ssjs && (
    <>
      <Note tone="amber">OreiOne doesn’t run server-side JavaScript.{seen.plainSsjs ? '' : ' Its place in the result is empty.'} Below are the calls it has, as far as they can be read.</Note>
      <List title="Calls in the script">
        {calls.map((c) => <PlaceRow key={c.from} at={c} line={lineOf(text, c.from)} onShow={onShow} tone={c.does === 'reads' ? 'gray' : 'amber'}><strong style={{ fontWeight: 600 }}>{{ reads: 'Reads', writes: 'Changes data', calls: 'Calls another system' }[c.does]}</strong> {c.name}({c.args.length > 140 ? `${c.args.slice(0, 140)}…` : c.args})</PlaceRow>)}
        {!calls.length && <Hint>No calls that read, write or send were found.</Hint>}
      </List>
    </>
  );
  if (seen.plainSsjs) return script;
  if (!text.trim()) return <PickHint title="What a person gets shows here">Write or paste code on the left, open a file, or start from an example.</PickHint>;
  const one: Tried | undefined = state.all.find((x) => x.index === person) ?? [...state.all].sort((a, b) => a.index - b.index)[0];
  if (!one) return <Note tone="amber">{state.problem ?? 'There’s nobody to try it with.'} <button type="button" onClick={() => onPanel('values')} style={{ padding: 0, border: 0, background: 'transparent', color: 'inherit', font: 'inherit', textDecoration: 'underline' }}>Go to Values</button></Note>;
  const o = one.outcome;
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Select label="Person" value={String(one.index)} onChange={(v) => onPerson(Number(v))} width={170} options={state.people.slice(0, MOST_PEOPLE).map((p, i) => ({ value: String(i), label: personName(p, i) }))} />
        <Tabs items={[{ key: 'seen', label: 'As seen' }, { key: 'text', label: 'Where from' }]} value={as} onChange={setAs} label="Result" />
        {isHtml(o.text) && !o.error && (
          <IconButton label="Save as a page" title="Save as a page. Your browser shows its pictures" onClick={() => void act.saveFile('Result', 'html', safeHtml(o.text, true))} style={{ width: 28, height: 28, marginLeft: 'auto' }}>
            <FileDown size={15} strokeWidth={2} />
          </IconButton>
        )}
      </div>
      {state.made && <Hint>These people are made up from what your code reads. Put your own in Values.</Hint>}
      {o.error ? (
        <>
          <Note tone="red">{o.error.skips ? 'This person gets nothing.' : 'This stops, and nothing is sent.'} {o.error.text}</Note>
          <div><SecondaryButton onClick={() => onShow(o.error!)} style={{ height: 26, fontSize: 12.5 }}>Show it in the code</SecondaryButton></div>
        </>
      ) : as === 'seen' ? (
        <>
          <Result text={o.text} place={place} title={`What ${one.name} gets`} />
          {isHtml(o.text) && <Hint>Pictures are off, and nothing in it runs. Save it as a page to see it in your browser with its pictures.</Hint>}
        </>
      ) : (
        <>
          <Hint>What the code wrote is colored. Click it to see where it comes from.</Hint>
          <Written chunks={o.chunks} onShow={onShow} />
        </>
      )}
      {!o.error && one.issues.length > 0 && (
        <List title="For this person">
          {one.issues.map((i, n) => <PlaceRow key={n} at={i.at} line={i.at ? lineOf(text, i.at.from) : undefined} onShow={onShow} tone={ISSUE[i.kind].tone}>{i.text}</PlaceRow>)}
        </List>
      )}
      {o.effects.length > 0 && (
        <List title="It would also do this" aside="Nothing was done">
          {o.effects.map((e, n) => <PlaceRow key={n} at={e} line={lineOf(text, e.from)} onShow={onShow} tone="amber">{e.text}</PlaceRow>)}
        </List>
      )}
      {o.steps.length > 0 && (
        <List title="Step by step">
          {o.steps.slice(0, 300).map((s, n) => <PlaceRow key={n} at={s} line={lineOf(text, s.from)} onShow={onShow}>{s.name} = {s.value === '' ? <em>empty</em> : s.value.length > 200 ? `${s.value.slice(0, 200)}…` : s.value}</PlaceRow>)}
          {o.steps.length > 300 && <Hint>The first 300 of {o.steps.length.toLocaleString()} steps.</Hint>}
        </List>
      )}
      {script}
    </>
  );
}
function ValuesPanel({ state, values, onValues, accounts }: { state: TryState; values: Values; onValues: (v: Values) => void; accounts: McAccount[] }) {
  const { t } = useUi();
  const area = (rows: number) => ({ ...fieldStyle(t), height: 'auto', minHeight: rows * 19 + 16, padding: '8px 10px', fontFamily: t.mono, fontSize: 12, lineHeight: '19px', resize: 'vertical' as const, whiteSpace: 'pre' as const, overflowWrap: 'normal' as const, overflowX: 'auto' as const });
  const table = (name: string, v: string | null) => {
    const tables = { ...values.tables };
    if (v === null) delete tables[name];
    else tables[name] = v;
    onValues({ ...values, tables });
  };
  return (
    <>
      <Section title="People" aside={state.problem ? undefined : plural(state.people.length, 'person', 'people')}>
        <Hint>{state.next ? 'JSON, like the preview of a data graph gives it: one person, or a list of them. Or cells, with names like Person.FirstName in the first line.' : 'Paste cells from Excel or a CSV. The first line has the names of the fields, and each line after it is one person.'} It stays here and is gone when you close OreiOne.</Hint>
        <textarea aria-label="People" value={state.peopleText} onChange={(e) => onValues({ ...values, people: e.target.value })} rows={state.next ? 12 : 6} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" style={area(state.next ? 12 : 6)} />
        {state.problem && <Note tone="amber">{state.problem}</Note>}
        {state.people.length > MOST_PEOPLE && <Hint>The first {MOST_PEOPLE} are tried.</Hint>}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {values.people !== null && <SecondaryButton onClick={() => onValues({ ...values, people: null })} style={{ height: 26, fontSize: 12.5 }}>Make them up from the code</SecondaryButton>}
        </div>
        {!state.next && <FromAccount accounts={accounts} what="people" onRows={(csv) => onValues({ ...values, people: csv })} />}
      </Section>
      {state.needs.tables.map((name) => (
        <Section key={name} title={name} aside="Data extension">
          <textarea aria-label={`Rows of ${name}`} value={state.tableText(name)} onChange={(e) => table(name, e.target.value)} rows={4} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" style={area(4)} />
          <FromAccount accounts={accounts} what="rows" name={name} onRows={(csv) => table(name, csv)} />
        </Section>
      ))}
      {state.needs.request.length > 0 && (
        <Section title="What the page is opened with">
          {state.needs.request.map((n) => (
            <Labeled key={n} label={n}>
              <input value={values.request[n] ?? ''} onChange={(e) => onValues({ ...values, request: { ...values.request, [n]: e.target.value } })} spellCheck={false} autoCapitalize="off" autoCorrect="off" style={fieldStyle(t)} />
            </Labeled>
          ))}
        </Section>
      )}
      {state.needs.message && (
        <Section title="What the person wrote">
          <input aria-label="What the person wrote" value={values.message} onChange={(e) => onValues({ ...values, message: e.target.value })} placeholder="JOIN OFFERS" style={fieldStyle(t)} />
        </Section>
      )}
    </>
  );
}

const ROWS = { people: 50, rows: 500 };
/** Rows of a data extension, read once and only kept on screen. */
function FromAccount({ accounts, what, name = '', onRows }: { accounts: McAccount[]; what: 'people' | 'rows'; name?: string; onRows: (csv: string) => void }) {
  const { t } = useUi();
  const [de, setDe] = useState(name);
  const [account, setAccount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  if (!accounts.length) return null;
  const from = accounts.find((a) => a.name === account)?.name ?? accounts[0].name;
  const read = async () => {
    setBusy(true);
    setError('');
    setDone('');
    try {
      const b = await getBackend();
      const all = readExtensions((await b.marketingExtensions(from, de.trim())).items, '');
      const one = all.find((x) => x.name.toLowerCase() === de.trim().toLowerCase()) ?? (all.length === 1 ? all[0] : null);
      if (!one) setError(all.length ? `There are ${all.length} with this in their name. Write the whole name.` : `${from} has no data extension called ${de.trim()}.`);
      else {
        const [fields, r] = await Promise.all([b.marketingFields(from, one.key), b.marketingRows(from, one.key, 1, ROWS[what], null)]);
        const { columns, rows } = deTable(readDeFields(fields), Array.isArray(r.items) ? (r.items as Raw[]) : []);
        if (!rows.length) setError(`${one.name} has no rows.`);
        else {
          onRows(toCsv(columns, rows));
          setDone(`${plural(rows.length, 'row', 'rows')} of ${one.name}${Number(r.count) > rows.length ? `, of ${Number(r.count).toLocaleString()}` : ''}.`);
        }
      }
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void read(); }} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      {what === 'people' && <input aria-label="Data extension to read people from" value={de} onChange={(e) => setDe(e.target.value)} placeholder="Name of a data extension" spellCheck={false} autoCapitalize="off" autoCorrect="off" style={{ ...fieldStyle(t), flex: '1 1 150px' }} />}
      {accounts.length > 1 && <Select label="Business unit" value={from} onChange={setAccount} width={130} options={accounts.map((a) => ({ value: a.name, label: a.name }))} />}
      <SecondaryButton type="submit" disabled={busy || !de.trim()} style={{ height: 28, fontSize: 12.5 }}>{busy ? <Spinner size={12} /> : `Read up to ${ROWS[what]} rows`}</SecondaryButton>
      {(error || done) && <div style={{ flex: '1 1 100%' }}><Hint tone={error ? 'red' : undefined}>{error || done}</Hint></div>}
    </form>
  );
}

function Everybody({ state, ssjs, onPick }: { state: TryState; ssjs: boolean; onPick: (index: number) => void }) {
  const { t } = useUi();
  if (ssjs) return <PickHint title="Scripts have no people">Everybody is for emails, messages and pages.</PickHint>;
  if (!state.all.length) return <Note tone="amber">{state.problem ?? 'There’s nobody to try it with. Add people in Values.'}</Note>;
  const bad = state.all.filter((x) => x.issues.some(seriously));
  return (
    <>
      {bad.length ? <Note tone="red">{bad.length === state.all.length ? (bad.length === 1 ? 'This person has trouble.' : `All ${bad.length} people have trouble.`) : `${bad.length} of ${state.all.length} people have trouble.`} The worst are first.</Note> : <Note tone="green">{state.all.length === 1 ? 'This person gets it' : `All ${state.all.length} people get it`} without gaps, broken links or errors.</Note>}
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {state.all.map((x) => (
          <button key={x.index} type="button" className="od-act" onClick={() => onPick(x.index)} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 10px', padding: '7px 6px', border: 0, borderBottom: `1px solid ${t.divider}`, background: 'transparent', color: t.text, fontSize: 12.5, lineHeight: 1.45, textAlign: 'left' }}>
            <span style={{ flex: '1 1 110px', minWidth: 0, fontWeight: 600, overflowWrap: 'anywhere' }}>{x.name}</span>
            <span style={{ flex: '3 1 180px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
              {x.issues.slice(0, 4).map((i, n) => <span key={n} style={{ overflowWrap: 'anywhere' }}><Badge tone={ISSUE[i.kind].tone}>{ISSUE[i.kind].label}</Badge> {i.text}</span>)}
              {x.issues.length > 4 && <span style={{ color: t.text2 }}>And {x.issues.length - 4} more</span>}
              {!x.issues.length && <span style={{ color: t.text2 }}>Fine</span>}
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

function Checks({ text, checked, onShow }: { text: string; checked: Checked; onShow: (at: Span) => void }) {
  if (!text.trim()) return <PickHint title="What the checks find shows here" />;
  const { findings } = checked;
  if (!findings.length) return <Note tone="green">The checks found nothing. They read the code and don’t run it, so try it with a few people too.</Note>;
  return (
    <>
      {LEVELS.map((l) => {
        const of = findings.filter((f) => f.level === l.key);
        return of.length > 0 && (
          <List key={l.key} title={plural(of.length, l.one, l.many).replace(/^./, (c) => c.toUpperCase())}>
            {of.map((f, i) => <PlaceRow key={i} at={f} line={lineOf(text, f.from)} onShow={onShow} tone={LEVEL_TONE[f.level]}>{f.message}</PlaceRow>)}
          </List>
        );
      })}
    </>
  );
}

const LANGUAGE = { amp: 'AMPscript', hbs: 'Handlebars', ssjs: 'Server-side JavaScript' };
const TYPE: Record<string, string> = { s: 'text', n: 'number', b: 'true or false', d: 'date', r: 'rows', w: 'a row', v: 'a variable to fill', o: 'an object', l: 'a list', a: 'any value' };
function Help({ at, checked }: { at: Fn | null; checked: Checked }) {
  const { act } = useStore();
  const { t } = useUi();
  const [find, setFind] = useState('');
  const [picked, setPicked] = useState<Fn | null>(null);
  const list = useMemo(() => {
    const all = [...(checked.seen.cloud === 'next' ? HBS.values() : AMP.values()), ...(checked.seen.ssjs ? SSJS.values() : [])];
    const q = find.trim().toLowerCase();
    return q ? all.filter((f) => `${f.name} ${f.group} ${f.does}`.toLowerCase().includes(q)).sort((a, b) => Number(b.name.toLowerCase().includes(q)) - Number(a.name.toLowerCase().includes(q))) : all;
  }, [find, checked]);
  const f = picked ?? (find ? null : at);
  return (
    <>
      <SearchField value={find} onChange={(v) => { setFind(v); setPicked(null); }} placeholder="Find a function" width="100%" />
      {f && (
        <Section title={f.name} aside={LANGUAGE[f.language]}>
          <code style={{ padding: '8px 10px', borderRadius: t.bannerRadius, background: t.codeBg, fontFamily: t.mono, fontSize: 12, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{signature(f)}</code>
          <span style={{ fontSize: 13, lineHeight: 1.5 }}>{f.does}</span>
          {[...f.params, ...f.repeat].length > 0 && (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.6 }}>
              {f.params.map((p) => <li key={p.name}><strong style={{ fontWeight: 600 }}>{p.name}</strong>: {TYPE[p.type]}{p.optional && <span style={{ color: t.text2 }}>, can be left out</span>}</li>)}
              {f.repeat.map((p) => <li key={`r${p.name}`}><strong style={{ fontWeight: 600 }}>{p.name}</strong>: {TYPE[p.type]}<span style={{ color: t.text2 }}>, as often as you need</span></li>)}
            </ul>
          )}
          <span style={{ fontSize: 12.5, color: t.text2 }}>Gives {f.gives || 'nothing'}.{f.flags.has('page') && ' Works on pages only.'}{f.flags.has('email') && ' Works in emails only.'}{f.flags.has('sms') && ' Works in SMS only.'}{f.language === 'amp' && checked.seen.cloud === 'next' && (f.next ? ` Also in Marketing Cloud Next${f.next === 'yes' ? '' : `, since ${f.next}`}.` : ' Not in Marketing Cloud Next.')}{f.language === 'hbs' && f.next && ` Since ${f.next}.`}</span>
          {f.example && <pre style={{ margin: 0, padding: '8px 10px', borderRadius: t.bannerRadius, background: t.codeBg, fontFamily: t.mono, fontSize: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{f.example}</pre>}
          <div><SecondaryButton onClick={() => act.openUrl(docUrl(f))} style={{ height: 26, fontSize: 12.5 }}><ExternalLink size={13} strokeWidth={2} aria-hidden /> Salesforce’s page about it</SecondaryButton></div>
        </Section>
      )}
      {!f && !find && <Hint>Put the cursor on a function in your code to read about it, or find one here.</Hint>}
      {(!f || picked || find) && (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {list.slice(0, 200).map((x) => (
            <button key={`${x.language}${x.name}`} type="button" className="od-act" aria-pressed={x === f} onClick={() => setPicked(x)} style={{ padding: '5px 6px', border: 0, borderRadius: t.rowRadius, background: x === f ? t.codeBg : 'transparent', color: t.text, fontSize: 12.5, lineHeight: 1.45, textAlign: 'left' }}>
              <strong style={{ fontWeight: 600 }}>{x.name}</strong> <span style={{ color: t.text2 }}>{x.does}</span>
            </button>
          ))}
          {!list.length && <Placeholder>No function has “{find}” in it.</Placeholder>}
        </div>
      )}
    </>
  );
}
