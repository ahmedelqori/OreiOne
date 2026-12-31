// The Check rows tab: rows of a data extension, or pasted ones, against the Salesforce record a
// journey step makes of them. It says which rows will work and why the others won't, before a
// journey finds out. It only reads, in Marketing Cloud and in the org the person picks.

import { FileDown, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { refsIn } from '../lib/journey-model';
import { deTable, readDeFields, type Raw } from '../lib/marketing';
import { CAUSES, checkRows, columnRef, compareReports, failingCells, groupCauses, onlyColumn, readMapping, recordTypeOf, resultLine, stepMappings, type MapLine, type Report, type RowMapping, type RowObject, type RowSet } from '../lib/mc-rows';
import { loadKnown, loadObject, withPicks } from '../lib/mc-rows-load';
import { tableById, type Setup, type Table } from '../lib/mc-setup';
import { parseCsv } from '../lib/tasks';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Labeled, Note } from './DataIO';
import { TableField, type SetupState } from './MarketingData';
import { MenuButton, PickHint, saveItems, SHEETS, useRemembered, useTableExport, Working } from './Page';
import { Badge, Section, Select, Tabs } from './Panels';
import { fieldStyle, IconButton, PrimaryButton, SecondaryButton, sheet } from './ui';

const PAGE = 2500;
/** Rows are personal data and stay in memory, so not more than this. */
const MOST = 50_000;
interface Run {
  report: Report;
  mapping: RowMapping;
  type: string;
  from: 'mapping' | 'picked' | 'standard';
  unread: string[];
}
interface Outcome {
  set: RowSet;
  /** How many rows there are in all. */
  all: number;
  object: RowObject;
  first: Run;
  second: Run | null;
}

export function RowsTab({ account, setup }: { account: string; setup: SetupState }) {
  const { s: app } = useStore();
  const { t } = useUi();
  const s = setup.data;
  const [prefs, savePrefs] = useRemembered<{ org: string }>('mdivo-sf.marketing-rows', (raw) => ({ org: typeof (raw as Raw | null)?.org === 'string' ? String((raw as Raw).org) : '' }));
  const orgs = app.orgs.filter((o) => o.status !== 'expired');
  const org = orgs.find((o) => o.username === prefs.org) ?? null;
  const [source, setSource] = useState<'table' | 'paste'>('table');
  const [table, setTable] = useState<Table | null>(null);
  const [pasted, setPasted] = useState('');
  const [most, setMost] = useState('2500');
  const [step, setStep] = useState('');
  const [object, setObject] = useState('');
  const [lines, setLines] = useState<MapLine[]>([]);
  const [other, setOther] = useState<MapLine[] | null>(null);
  const [type, setType] = useState('');
  const [by, setBy] = useState('');
  const [known, setKnown] = useState<{ key: string; object: RowObject } | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [out, setOut] = useState<Outcome | null>(null);
  const turn = useRef(0);
  const steps = useMemo(() => (s ? stepMappings(s.journeys) : []), [s]);
  const paste = useMemo(() => (source === 'paste' ? readRows(pasted) : null), [source, pasted]);
  const csv = paste?.set ?? null;
  const info = org && known?.key === `${org.username} ${object.toLowerCase()}` ? known.object : null;
  const columns = out?.set.columns ?? csv?.columns ?? (s && table ? (s.columns.get(table.key.toLowerCase())?.map((c) => c.name) ?? []) : []);

  // So that the mapping knows its columns. Without them it still works.
  const { columns: readColumns } = setup;
  useEffect(() => {
    if (table) void readColumns([table.key]).catch(() => {});
  }, [table, readColumns]);

  /** What was found belongs to other rows or another mapping now. A check that’s going on does too. */
  const drop = () => {
    turn.current++;
    setBusy('');
    setOut(null);
  };
  const pickStep = (key: string) => {
    setStep(key);
    const one = steps.find((x) => x.key === key);
    if (!one) return;
    setObject(one.object);
    setLines(one.lines);
    setOther(null);
    drop();
    setBy('');
    setType('');
    const from = s && sourceOf(s, one.lines);
    if (from && source === 'table') setTable(from);
  };
  const run = async (work: (on: () => boolean) => Promise<void>) => {
    const mine = ++turn.current;
    const on = () => turn.current === mine;
    setError('');
    try {
      await work(on);
    } catch (e) {
      if (on()) setError(errorText(e));
    }
    if (on()) setBusy('');
  };
  const describe = async (o: Org) => {
    const key = `${o.username} ${object.trim().toLowerCase()}`;
    if (known?.key === key) return known.object;
    const got = await loadObject(o, object.trim());
    setKnown({ key, object: got });
    return got;
  };
  const check = () =>
    run(async (on) => {
      if (!org) return;
      setBusy(`Reading ${object} in ${org.name}`);
      const described = await describe(org);
      const { set, all } = paste ?? (await readTableRows(account, table!, Number(most), (w) => on() && setBusy(w)));
      if (!on()) return;
      setBusy('Checking the rows');
      const mine = { object: described.name, lines };
      const first = await one(org, described, mine, set, type, by);
      const second = other ? await one(org, first.object, { ...mine, lines: other }, set, type, by) : null;
      if (!on()) return;
      setKnown({ key: `${org.username} ${object.trim().toLowerCase()}`, object: second?.object ?? first.object });
      setOut({ set, all, object: first.object, first: first.run, second: second?.run ?? null });
    });
  const look = () => run(async () => {
    if (!org) return;
    setBusy(`Reading ${object} in ${org.name}`);
    await describe(org);
  });
  const ready = !!org && !!object.trim() && lines.length > 0 && (csv ? csv.rows.length > 0 : !!table) && !busy;
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '0 0 300px', overflowY: 'auto' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18, padding: '14px 16px 18px' }}>
          <Section title="1. The rows">
            <Tabs items={[{ key: 'table', label: 'A data extension' }, { key: 'paste', label: 'Paste or CSV' }]} value={source} onChange={(v) => { setSource(v); drop(); }} label="Where the rows are" />
            {source === 'paste' ? (
              <>
                <textarea aria-label="Rows with their column names in the first line" value={pasted} onChange={(e) => { setPasted(e.target.value); drop(); }} placeholder={'ContactKey,Reason\nACME-1,Late parcel'} spellCheck={false} rows={5} style={{ ...fieldStyle(t), height: 'auto', padding: 8, fontFamily: t.mono, fontSize: 12, resize: 'vertical' }} />
                <input type="file" accept=".csv,.txt,text/csv" aria-label="Open a CSV file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void f.text().then((v) => { setPasted(v); drop(); }, (x) => setError(errorText(x))); }} style={{ fontSize: 12.5 }} />
                <Hint>{csv?.rows.length ? `${paste!.all.toLocaleString()} rows, ${csv.columns.length} columns.${paste!.all > csv.rows.length ? ` Only the first ${csv.rows.length.toLocaleString()} are checked.` : ''}` : 'The first line has the names of the columns.'}</Hint>
              </>
            ) : s ? (
              <>
                <TableField id="mc-rows-table" tables={s.tables} value={table} onPick={(x) => { if (x?.key !== table?.key) { setTable(x); drop(); } }} />
                <Select label="How many rows" value={most} onChange={(v) => { setMost(v); drop(); }} options={[{ value: '2500', label: 'The first 2,500 rows' }, { value: '10000', label: 'The first 10,000 rows' }, { value: String(MOST), label: 'All, up to 50,000' }]} />
              </>
            ) : (
              <ReadSetup setup={setup} />
            )}
          </Section>
          <Section title="2. The Salesforce step">
            {s && steps.length > 0 && <Select label="Journey step" value={step} onChange={pickStep} width="100%" options={[{ value: '', label: 'By hand, or pick a step' }, ...steps.map((x) => ({ value: x.key, label: `${x.journey}: ${x.step} (${x.object})` }))]} />}
            {s && !steps.length && <Hint>No running journey writes to Salesforce. Set the mapping by hand.</Hint>}
            {step && steps.find((x) => x.key === step)?.action.toLowerCase() === 'update' && <Hint tone="amber">This step updates records. Fields that a new record needs can be missing in it without harm.</Hint>}
            <Labeled label="Object">
              <input value={object} onChange={(e) => { setObject(e.target.value); drop(); }} placeholder="Case" spellCheck={false} style={{ ...fieldStyle(t), width: '100%' }} />
            </Labeled>
            <MapEditor lines={lines} onChange={(x) => { setLines(x); drop(); }} columns={columns} object={info} />
          </Section>
          <Section title="3. Salesforce">
            <Select label="Org" value={org?.username ?? ''} onChange={(v) => { savePrefs({ org: v }); drop(); }} width="100%" options={[{ value: '', label: 'Pick an org' }, ...orgs.map((o) => ({ value: o.username, label: o.name }))]} />
            {!info && org && object.trim() && <SecondaryButton onClick={() => void look()} disabled={!!busy} style={{ alignSelf: 'flex-start', height: 28 }}>Read its record types</SecondaryButton>}
            {info && info.recordTypes.length > 1 && <Select label="Record type" value={type} onChange={(v) => { setType(v); drop(); }} width="100%" options={[{ value: '', label: 'The mapping’s, or your standard one' }, ...info.recordTypes.map((r) => ({ value: r.id, label: r.label }))]} />}
            {info && <Select label="Find records already there by" value={by} onChange={(v) => { setBy(v); drop(); }} width="100%" options={[{ value: '', label: 'Don’t look for records already there' }, ...lines.filter((l) => refsIn(l.value).length && info.fields.some((f) => f.name.toLowerCase() === l.field.toLowerCase() && /^(string|email|phone|url|combobox)$/.test(f.type))).map((l) => ({ value: l.field, label: `Already there by ${l.field}` }))]} />}
          </Section>
          {error && <Note tone="red">{error}</Note>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <PrimaryButton onClick={() => void check()} disabled={!ready}>{busy ? 'Checking…' : 'Check the rows'}</PrimaryButton>
            {lines.length > 0 && !other && <SecondaryButton onClick={() => setOther(lines.map((l) => ({ ...l })))}>What if I map it like this?</SecondaryButton>}
          </div>
          {other && (
            <Section title="What if I map it like this?" aside={<IconButton label="Take the second mapping away" onClick={() => { setOther(null); setOut((x) => x && { ...x, second: null }); }}><X size={14} /></IconButton>}>
              <MapEditor lines={other} onChange={(x) => { setOther(x); drop(); }} columns={columns} object={info} />
              <Hint>Check the rows again to see both side by side.</Hint>
            </Section>
          )}
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        {busy && <Working />}
        {busy && <div role="status" style={{ padding: '10px 18px 0', fontSize: 12.5, color: t.text2 }}>{busy}…</div>}
        {out ? <Result out={out} name={table?.name ?? 'Rows'} /> : <PickHint title="Will Salesforce take these rows?">Pick the rows, the step that sends them, and the org. You’ll see how many will work, and why the others won’t.</PickHint>}
      </div>
    </div>
  );
}

function ReadSetup({ setup }: { setup: SetupState }) {
  return (
    <>
      <Hint>{setup.words ? `${setup.words}…` : 'To pick a data extension or a journey step, OreiOne reads the setup of this business unit first.'}</Hint>
      {setup.error && <Note tone="red">{setup.error}</Note>}
      {!setup.words && <SecondaryButton onClick={() => void setup.load(true)} style={{ alignSelf: 'flex-start', height: 28 }}>Read the setup</SecondaryButton>}
    </>
  );
}

/** The data extension a step's columns come from, when they come from one. */
function sourceOf(s: Setup, lines: MapLine[]): Table | null {
  const refs = lines.flatMap((l) => refsIn(l.value));
  const event = refs.find((r) => r.from === 'event');
  const e = event && s.events.find((x) => x.key.toLowerCase() === event.of.toLowerCase());
  if (e) return tableById(s, e.extension) ?? null;
  const set = refs.find((r) => r.from === 'data' && r.of)?.of.toLowerCase();
  return s.tables.find((t) => t.name.toLowerCase() === set) ?? null;
}
/** The pasted rows, up to the most OreiOne checks, and how many there were. */
function readRows(text: string): { set: RowSet; all: number } {
  // A paste from a sheet has tabs, and no quotes around its cells.
  const all = text.slice(0, text.search(/[\r\n]|$/)).includes('\t') ? text.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('\t')) : parseCsv(text);
  const [head = [], ...rows] = all;
  const columns = head.map((c) => c.trim());
  return { all: rows.length, set: { name: '', columns, dates: new Set(), rows: rows.slice(0, MOST).map((r) => columns.map((_, i) => r[i] ?? '')) } };
}
async function readTableRows(account: string, table: Table, most: number, say: (words: string) => void): Promise<{ set: RowSet; all: number }> {
  const b = await getBackend();
  const fields = readDeFields(await b.marketingFields(account, table.key));
  const items: Raw[] = [];
  let all = 0;
  for (let page = 1; items.length < most; page++) {
    const r = await b.marketingRows(account, table.key, page, PAGE, null);
    const some = Array.isArray(r.items) ? (r.items as Raw[]) : [];
    items.push(...some);
    all = Number(r.count) || items.length;
    say(`Reading rows: ${Math.min(items.length, most).toLocaleString()} of ${Math.min(all, most).toLocaleString()}`);
    if (some.length < PAGE || items.length >= all) break;
  }
  const { columns, rows } = deTable(fields, items.slice(0, most));
  return { all, set: { name: table.name, columns, dates: new Set(fields.filter((f) => /^date/i.test(f.type)).map((f) => f.name.toLowerCase())), rows: rows.map((r) => r.map((c) => (c === null ? '' : String(c)))) } };
}
async function one(org: Org, o: RowObject, mapping: RowMapping, set: RowSet, picked: string, by: string): Promise<{ run: Run; object: RowObject }> {
  const { type, from } = recordTypeOf(o, mapping, picked);
  const object = type ? await withPicks(org, o, type.id) : o;
  const now = recordTypeOf(object, mapping, picked).type;
  const { known, unread } = await loadKnown(org, object, mapping, set, by);
  return { object, run: { report: checkRows(object, mapping, set, now, known), mapping, type: now?.label ?? '', from, unread } };
}

/** The mapping as lines: a Salesforce field gets a column, or a text that's the same for every row. */
function MapEditor({ lines, onChange, columns, object }: { lines: MapLine[]; onChange: (l: MapLine[]) => void; columns: string[]; object: RowObject | null }) {
  const { t } = useUi();
  const [paste, setPaste] = useState<string | null>(null);
  const [unread, setUnread] = useState<string[]>([]);
  const set = (i: number, l: Partial<MapLine>) => onChange(lines.map((x, n) => (n === i ? { ...x, ...l } : x)));
  const field = { ...fieldStyle(t), height: 26, fontSize: 12, minWidth: 0 };
  const small = { height: 26, fontSize: 12.5 };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {object && <datalist id="mc-rows-fields">{object.fields.filter((f) => f.createable).map((f) => <option key={f.name} value={f.name}>{f.label}</option>)}</datalist>}
      {lines.map((l, i) => {
        const column = onlyColumn(l.value);
        const mixed = column === null && refsIn(l.value).length > 0;
        const here = column !== null && columns.find((c) => c.toLowerCase() === column.toLowerCase());
        return (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) 22px', gap: 6, alignItems: 'center' }}>
            <input aria-label="Salesforce field" list="mc-rows-fields" value={l.field} onChange={(e) => set(i, { field: e.target.value.trim() })} spellCheck={false} style={field} />
            {/* A text starts with = so that it isn't taken for a column. */}
            <input aria-label={`What ${l.field || 'it'} gets`} title={mixed ? l.value : undefined} value={mixed ? l.value : column !== null ? (here || column) : `=${l.value}`} onChange={(e) => { const v = e.target.value; set(i, { value: v.startsWith('=') ? v.slice(1) : refsIn(v).length ? v : columnRef(v) }); }} spellCheck={false} style={field} />
            <IconButton label={`Take ${l.field || 'this line'} away`} onClick={() => onChange(lines.filter((_, n) => n !== i))} style={{ width: 22, height: 22 }}><X size={13} /></IconButton>
          </div>
        );
      })}
      {lines.length > 0 && <Hint>Left the field, right the column. Start with = for a text that’s the same in every row.</Hint>}
      {paste !== null ? (
        <>
          <textarea aria-label="Pasted mapping" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'Reason ← CallReason\nOrigin = "Web"'} rows={4} spellCheck={false} style={{ ...fieldStyle(t), height: 'auto', padding: 8, fontFamily: t.mono, fontSize: 12, resize: 'vertical' }} />
          <div style={{ display: 'flex', gap: 8 }}>
            <SecondaryButton style={small} disabled={!paste.trim()} onClick={() => { const got = readMapping(paste, columns); onChange(got.lines); setUnread(got.unread); setPaste(null); }}>Use it</SecondaryButton>
            <SecondaryButton style={small} onClick={() => setPaste(null)}>Cancel</SecondaryButton>
          </div>
        </>
      ) : (
        <div style={{ display: 'flex', gap: 8 }}>
          <SecondaryButton style={small} onClick={() => onChange([...lines, { field: '', value: columnRef('') }])}>Add a field</SecondaryButton>
          <SecondaryButton style={small} onClick={() => setPaste('')}>Paste a mapping</SecondaryButton>
        </div>
      )}
      {unread.length > 0 && <Hint tone="amber">These lines couldn’t be read: {unread.slice(0, 5).join('; ')}</Hint>}
    </div>
  );
}

function Result({ out, name }: { out: Outcome; name: string }) {
  const { save } = useTableExport(() => {});
  const { set, first, second, all, object } = out;
  const compared = second && compareReports(first.report, second.report);
  const file = (r: Run, more: string) => (as: Parameters<typeof save>[0]) => {
    const { columns, rows } = failingCells(r.report, set);
    void save(as, `${name} that won’t work${more}`, columns, rows);
  };
  const line = resultLine(first.report);
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16, padding: '14px 18px 18px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <h2 role="status" style={{ flex: '1 1 160px', margin: 0, fontSize: 18, fontWeight: 600 }}>{line}</h2>
        {first.report.ok < set.rows.length && <MenuButton Icon={FileDown} label="Save those that won’t" items={saveItems(file(first, ''))} />}
      </div>
      {set.rows.length < all && <Note tone="amber">Only the first {set.rows.length.toLocaleString()} of {all.toLocaleString()} rows were checked.</Note>}
      {!set.rows.length && <Hint>There are no rows to check.</Hint>}
      {compared && second && <Note tone={compared.broken ? 'amber' : compared.mended ? 'green' : 'amber'}>With the second mapping: {resultLine(second.report).charAt(0).toLowerCase() + resultLine(second.report).slice(1)}. It mends {compared.mended.toLocaleString()} and breaks {compared.broken.toLocaleString()}.</Note>}
      <div style={{ display: 'grid', gridTemplateColumns: second ? 'repeat(auto-fit, minmax(220px, 1fr))' : 'minmax(0, 1fr)', gap: 20 }}>
        <Causes run={first} title={second ? 'As it is now' : 'Why rows won’t work'} object={object} />
        {second && <Causes run={second} title="Mapped the other way" object={object} aside={<MenuButton Icon={FileDown} iconOnly label="Save those that won’t" items={saveItems(file(second, ', mapped the other way'))} />} />}
      </div>
      <Hint>It checks the fields, the picklists and what you asked it to look up. Validation rules, flows and triggers in Salesforce can still refuse a row, and the journey’s own user may see less than you do.</Hint>
    </div>
  );
}
const SHOWN = 60;
function Causes({ run, title, object, aside }: { run: Run; title: string; object: RowObject; aside?: ReactNode }) {
  const { t, tone } = useUi();
  const groups = groupCauses(run.report);
  const columns = run.report.mapping.filter((p) => p.cause === 'column');
  return (
    <Section title={title} aside={aside}>
      {run.type && object.recordTypes.length > 1 && <Hint>Record type {run.type}{run.from === 'standard' ? ', your standard one in this org' : run.from === 'mapping' ? ', from the mapping' : ''}.</Hint>}
      {columns.map((p) => <Hint key={p.field + p.value} tone="amber">{p.why}{p.fix ? ` Did you mean “${p.fix}”?` : ''}</Hint>)}
      {[...run.report.unchecked, ...run.unread].map((u) => <Hint key={u} tone="amber">{u}</Hint>)}
      {!groups.length && run.report.rows.length > 0 && <Note tone="green">Nothing found that Salesforce would refuse.</Note>}
      <div role="list">
        {groups.slice(0, SHOWN).map((g) => (
          <div key={g.key} role="listitem" style={{ padding: '8px 0', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.45, userSelect: 'text', WebkitUserSelect: 'text' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <strong style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{g.rows.toLocaleString()} {g.rows === 1 ? 'row' : 'rows'}</strong>
              <span style={{ flex: 1, minWidth: 0, color: t.text2, overflowWrap: 'anywhere' }}>{g.field}</span>
              <Badge tone={g.cause === 'there' ? 'amber' : 'red'}>{CAUSES[g.cause]}</Badge>
            </div>
            <div style={{ overflowWrap: 'anywhere' }}>{g.rows > 1 && !['picklist', 'dependent', 'field', 'missing'].includes(g.cause) ? `For example: ${g.why}` : g.why}</div>
            {g.fix && <div style={{ color: tone('green')[1], overflowWrap: 'anywhere' }}>Probably {g.fix}</div>}
          </div>
        ))}
      </div>
      {groups.length > SHOWN && <Hint>The {SHOWN} most common of {groups.length}. Save them to see all.</Hint>}
    </Section>
  );
}
