// The Org Dictionary page: every object of the active org with its fields, how full
// each is, what uses it and what runs on it, your own notes, and the fields that
// could go. It only reads the org (src/lib/dictionary.ts).

import { ExternalLink, FileDown, ListChecks, Square } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  automationOf, companyOf, couldGo, countable, countFilled, DECISIONS, documentOf, fieldQueries, FLOWS_QUERY, IMPACT, impactOf, loadMarks, ORG_QUERIES, percent, readFields, readOrg, readUses, same, TABLE, tableRow, usesCount,
  type Automation, type FieldRow, type Mark, type Marks, type OrgBook, type OrgObject, type Run, type Since,
} from '../lib/dictionary';
import type { Answer } from '../lib/loyalty';
import { plural } from '../lib/orgs';
import type { ObjectInfo } from '../lib/soql';
import { errorText, type Org } from '../lib/types';
import { thingLabel } from '../lib/uses';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { LinkButton, Loading } from './OrgInfoParts';
import { MenuButton, needsSignIn, NoConnection, PageShell, PickHint, Placeholder, RunError, saveItems, SHEETS, ToolButton, useRemembered, useTableExport } from './Page';
import { ago, Meter, SearchField, Select, Tabs } from './Panels';
import { cut } from './TaskParts';
import { CloseButton, fieldStyle, listRow, sheet, Spinner } from './ui';

const MAX_OBJECTS = 400;

export function DictionaryView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Org Dictionary" org={null}>
        <NoConnection what="see what its objects and fields are for" />
      </PageShell>
    );
  return <Dictionary key={active.username} visible={visible} org={active} />;
}

/** What's known of one object. A part that couldn't be read has its words in `missed`. */
interface Page {
  info: ObjectInfo | null;
  rows: FieldRow[];
  error: unknown;
  reading: 'fields' | 'uses' | 'reports' | null;
  counting: boolean;
  counted: { records: number | null; since: Since; slow: boolean } | null;
  missed: string[];
}
const BLANK: Page = { info: null, rows: [], error: null, reading: 'fields', counting: false, counted: null, missed: [] };

function Dictionary({ visible, org }: { visible: boolean; org: Org }) {
  const { act } = useStore();
  const { t } = useUi();
  const [book, setBook] = useState<OrgBook | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [again, setAgain] = useState(0);
  const [pages, setPages] = useState<Record<string, Page>>({});
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<'custom' | 'all'>('custom');
  const [picked, setPicked] = useState('');
  const [checking, setChecking] = useState<{ done: number; of: number } | null>(null);
  const [marks, saveMarks] = useRemembered<{ all: Marks }>('mdivo-sf.dictionary', (raw) => ({ all: loadMarks((raw as { all?: unknown } | null)?.all) }));
  const stop = useRef(false);
  const reads = useRef(new Map<string, Promise<{ info: ObjectInfo } | null>>());
  const company = companyOf(org.instanceUrl ?? '', org.username);
  const mine = marks.all[company] ?? {};
  const mark = (key: string, m: Mark) =>
    saveMarks((prev) => {
      const { [key]: _, ...rest } = prev.all[company] ?? {};
      return { all: { ...prev.all, [company]: m.note.trim() || m.decision ? { ...rest, [key]: m } : rest } };
    });

  // One query alone in a call throws, where several give an error each. Here both are answers, except a lost sign-in.
  const run: Run = async (queries, tooling) => {
    try {
      return (await act.tool(org, cmd.query(org.target, queries[0], tooling, false), (b, target) => (tooling ? b.usesRead(target, queries) : b.loyaltyRead(target, queries)))).result as Answer[];
    } catch (e) {
      if (needsSignIn(e)) throw e;
      return queries.map(() => ({ error: { message: errorText(e), name: (e as { name?: string | null } | null)?.name ?? null } }));
    }
  };

  useEffect(() => {
    let left = false;
    setBook(null);
    setError(null);
    Promise.all([run(ORG_QUERIES, true), run([FLOWS_QUERY], false)])
      .then(([tooling, flows]) => {
        if (left) return;
        if (!tooling[0]?.records) throw new Error(tooling[0]?.error?.message ?? 'Salesforce didn’t list the objects.');
        const b = readOrg(tooling, flows[0]);
        setBook(b);
        if (!b.objects.some((o) => o.custom)) setKind('all');
      })
      .catch((e) => !left && setError(e));
    return () => {
      left = true;
      stop.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again]);

  const put = (name: string, patch: Partial<Page> | ((p: Page) => Partial<Page>)) =>
    setPages((all) => {
      const was = all[name] ?? BLANK;
      return { ...all, [name]: { ...was, ...(typeof patch === 'function' ? patch(was) : patch) } };
    });

  /** Its fields, then what uses them, then the reports, each shown as it comes. Asked once until it fails. */
  const read = (name: string): Promise<{ info: ObjectInfo } | null> => {
    const had = reads.current.get(name);
    if (had) return had;
    const go = (async () => {
      put(name, { ...BLANK });
      try {
        const [info, answers] = await Promise.all([act.describeObject(org, name, false), run(fieldQueries(name), true)]);
        const rows = readFields(info, answers);
        const missed = [...(answers[0]?.records ? [] : ['what uses each field']), ...(answers[1]?.records ? [] : ['the fields’ descriptions'])];
        put(name, { info, rows, missed, reading: 'uses' });
        const used = await readUses(run, rows);
        put(name, (p) => ({ reading: 'reports', rows: p.rows.map((r) => ({ ...r, uses: used.uses.get(r.id) ?? r.uses, usesCut: used.cut.has(r.id) })), missed: used.failed ? [...p.missed, 'what uses some fields'] : p.missed }));
        const ids = rows.map((r) => r.id).filter(Boolean);
        if (ids.length)
          try {
            const found = (await act.tool(org, cmd.query(org.target, 'SELECT MetadataComponentName FROM MetadataComponentDependency', true, false), (b, target) => b.usesReports(target, ids), true)).result as { id: string; name: string; of: string }[];
            put(name, (p) => ({ rows: p.rows.map((r) => (r.id ? { ...r, reports: found.filter((x) => ids.length === 1 || same(x.of, r.id)) } : r)) }));
          } catch {
            put(name, (p) => ({ missed: [...p.missed, 'which reports use the fields'] }));
          }
        put(name, { reading: null });
        return { info };
      } catch (e) {
        reads.current.delete(name);
        put(name, { error: e, reading: null });
        return null;
      }
    })();
    reads.current.set(name, go);
    return go;
  };

  const count = async (name: string, since: Since) => {
    const got = await read(name);
    if (!got) return;
    // Settings and events can have no dates to look back on.
    const period = got.info.fields.some((f) => f.name === 'CreatedDate') ? since : '';
    put(name, { counting: true });
    try {
      const r = await countFilled(run, got.info, period);
      put(name, (p) => ({
        counting: false,
        counted: { records: r.records, since: period, slow: r.slow },
        rows: p.rows.map((x) => ({ ...x, filled: r.filled.get(x.name) ?? null })),
        missed: [...p.missed.filter((m) => !m.startsWith('how full')), ...(r.failed && !r.slow ? ['how full some fields are'] : [])],
      }));
    } catch (e) {
      put(name, { counting: false, error: e });
    }
  };

  // After a short pause, so moving through the list doesn't read every object it passes.
  useEffect(() => {
    if (!picked) return;
    const timer = setTimeout(() => void read(picked), 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked]);

  const q = search.trim().toLowerCase();
  const shown = useMemo(() => (book?.objects ?? []).filter((o) => (kind === 'all' || o.custom) && (!q || `${o.label} ${o.name}`.toLowerCase().includes(q))), [book, kind, q]);
  const checkShown = async () => {
    stop.current = false;
    const todo = shown.filter((o) => !pages[o.name]?.counted);
    for (const [i, o] of todo.entries()) {
      if (stop.current) break;
      setChecking({ done: i, of: todo.length });
      await count(o.name, '');
    }
    setChecking(null);
  };

  const going = useMemo(() => (book?.objects ?? []).flatMap((o) => (pages[o.name]?.rows ?? []).filter((r) => couldGo(r)).map((r) => ({ o, r }))), [book, pages]);
  const object = book?.objects.find((o) => o.name === picked);
  const open = (id: string, name: string) => {
    act.toast(`Opening ${name} in ${org.name}`);
    act.tool(org, cmd.openRecord(org.target, id), (b, target) => b.orgOpen(target, 'record', false, id)).catch((e) => act.toast(`Couldn’t open ${name}: ${errorText(e)}`, 'error'));
  };
  const line: CSSProperties = { ...cut, display: 'block' };
  return (
    <PageShell
      visible={visible}
      title="Org Dictionary"
      org={org}
      bare
      right={
        checking ? (
          <>
            <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, color: t.text2 }}><Spinner size={12} />Object {checking.done + 1} of {checking.of}</span>
            <ToolButton Icon={Square} onClick={() => ((stop.current = true), act.toast('Stopping after this object'))}>Stop</ToolButton>
          </>
        ) : (
          <ToolButton Icon={ListChecks} onClick={() => void checkShown()} disabled={!shown.length} title="Reads every object in the list and counts how full its fields are">
            Check {q ? 'these' : 'all'} {shown.length ? shown.length.toLocaleString() : ''}
          </ToolButton>
        )
      }
    >
      <div style={SHEETS}>
        <div style={{ ...sheet(t), flex: '0 0 230px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, borderBottom: `1px solid ${t.divider}` }}>
            <SearchField value={search} onChange={setSearch} placeholder="Find an object" width="100%" />
            <Tabs label="Objects" value={kind} onChange={setKind} items={[{ key: 'custom', label: 'Custom' }, { key: 'all', label: 'All' }]} />
          </div>
          {error ? (
            <div style={{ padding: 12 }}><RunError error={error} org={org} onRetry={() => setAgain((n) => n + 1)} /></div>
          ) : !book ? (
            <div style={{ padding: 14 }}><Loading>Reading the objects…</Loading></div>
          ) : (
            <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '6px 0' }}>
              <button type="button" className={picked ? 'od-row' : undefined} aria-pressed={!picked} onClick={() => setPicked('')} style={{ ...listRow(t, !picked), display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6, padding: '7px 10px', border: 0, color: t.text, fontSize: 13, fontWeight: 600, textAlign: 'left' }}>
                <span style={{ flex: 1 }}>Clean-up list</span>
                {going.length > 0 && <span style={{ fontWeight: 400, color: t.text2 }}>{going.length.toLocaleString()}</span>}
              </button>
              {shown.slice(0, MAX_OBJECTS).map((o) => {
                const p = pages[o.name];
                const n = p?.rows.filter((r) => couldGo(r)).length ?? 0;
                return (
                  <button key={o.name} type="button" className={picked === o.name ? undefined : 'od-row'} aria-pressed={picked === o.name} onClick={() => setPicked(o.name)} style={{ ...listRow(t, picked === o.name), display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: 0, color: t.text, textAlign: 'left' }}>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ ...line, fontSize: 13, fontWeight: 500 }}>{o.label}</span>
                      <span title={o.name} style={{ ...line, fontSize: 12, color: t.text2 }}>{o.name}</span>
                    </span>
                    {p && (p.reading || p.counting) ? <Spinner size={11} /> : n > 0 && <span title={`${plural(n, 'field', 'fields')} could go`} style={{ fontSize: 12, color: t.text2 }}>{n}</span>}
                  </button>
                );
              })}
              {!shown.length && <Placeholder>No objects match.</Placeholder>}
              {shown.length > MAX_OBJECTS && <Placeholder>{(shown.length - MAX_OBJECTS).toLocaleString()} more. Search to find them.</Placeholder>}
            </div>
          )}
        </div>
        {object && book ? (
          <ObjectPage key={object.name} org={org} o={object} p={pages[object.name] ?? BLANK} automation={automationOf(book, object)} missedRuns={book.missed} marks={mine} onMark={mark} onCount={(since) => void count(object.name, since)} onRetry={() => void read(object.name)} onOpen={open} />
        ) : (
          <CleanUp org={org} list={going} marks={mine} checked={Object.values(pages).filter((p) => p.counted).length} onPick={setPicked} />
        )}
      </div>
    </PageShell>
  );
}

function CleanUp({ org, list, marks, checked, onPick }: { org: Org; list: { o: OrgObject; r: FieldRow }[]; marks: Record<string, Mark>; checked: number; onPick: (object: string) => void }) {
  const { t } = useUi();
  const { save } = useTableExport(() => {});
  if (!list.length)
    return (
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <PickHint title={checked ? 'Nothing to clean up in what’s checked' : 'Pick an object to read about it'}>
          {checked ? `${plural(checked, 'object is', 'objects are')} checked, and every custom field is used or filled in.` : 'You’ll see each field, what uses it and what breaks without it. Check all goes through the whole list and collects the fields that could go here.'}
        </PickHint>
      </div>
    );
  return (
    <div style={{ ...sheet(t), flex: '1 1 0' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '12px 14px 12px 18px', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ flex: '1 1 200px' }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{plural(list.length, 'field', 'fields')} could go</h2>
          <span style={{ fontSize: 12.5, color: t.text2 }}>From {plural(checked, 'checked object', 'checked objects')}. Nothing known depends on them, and little or no data would be lost.</span>
        </div>
        <MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, `${org.name} clean-up list`, ['Object', ...TABLE], list.map(({ o, r }) => [o.name, ...tableRow(r, marks[`${o.name}.${r.name}`])])))} />
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '6px 0 12px' }}>
        {list.map(({ o, r }) => (
          <button key={`${o.name}.${r.name}`} type="button" className="od-row" onClick={() => onPick(o.name)} style={{ ...listRow(t), display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.2fr) 100px', alignItems: 'baseline', columnGap: 14, padding: '7px 12px', border: 0, color: t.text, fontSize: 13, textAlign: 'left' }}>
            <span style={{ minWidth: 0 }}>
              <span style={{ ...cut, display: 'block', fontWeight: 500 }}>{r.label}</span>
              <span style={{ ...cut, display: 'block', fontSize: 12, color: t.text2 }}>{o.name}.{r.name}</span>
            </span>
            <span style={{ fontSize: 12.5, lineHeight: 1.4, color: t.text2 }}>{impactOf(r)?.why}</span>
            <span style={{ fontSize: 12.5, fontWeight: 500 }}>{DECISIONS.find((d) => d.value && d.value === marks[`${o.name}.${r.name}`]?.decision)?.label}</span>
          </button>
        ))}
        <div style={{ padding: '10px 18px 0' }}><Proof /></div>
      </div>
    </div>
  );
}

const Proof = () => <Hint>Salesforce doesn’t know names written as text in code, or what integrations, Tableau Next and installed packages read. Ask around before you delete a field, and keep a backup of its data.</Hint>;

type Filter = 'custom' | 'go' | 'bare' | 'all';
type Order = 'name' | 'empty' | 'used' | 'new';

function ObjectPage({ org, o, p, automation, missedRuns, marks, onMark, onCount, onRetry, onOpen }: { org: Org; o: OrgObject; p: Page; automation: Automation[]; missedRuns: string[]; marks: Record<string, Mark>; onMark: (key: string, m: Mark) => void; onCount: (since: Since) => void; onRetry: () => void; onOpen: (id: string, name: string) => void }) {
  const { t, tone } = useUi();
  const { act } = useStore();
  const { save } = useTableExport(() => {});
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  const [tab, setTab] = useState<'fields' | 'runs' | 'note'>('fields');
  const [filter, setFilter] = useState<Filter>('custom');
  const [order, setOrder] = useState<Order>('name');
  const [since, setSince] = useState<Since>('');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState('');
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(([e]) => setWide(e.contentRect.width >= 780));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);

  const { rows } = p;
  const has: Record<Filter, FieldRow[]> = { custom: rows.filter((r) => r.custom), go: rows.filter((r) => couldGo(r)), bare: rows.filter((r) => r.custom && !r.about), all: rows };
  const now: Filter = filter === 'custom' && rows.length && !has.custom.length ? 'all' : filter;
  const q = search.trim().toLowerCase();
  const list = has[now].filter((r) => !q || `${r.label} ${r.name} ${r.about} ${marks[`${o.name}.${r.name}`]?.note ?? ''}`.toLowerCase().includes(q));
  if (order === 'empty') list.sort((a, b) => (a.filled ?? 2) - (b.filled ?? 2));
  if (order === 'used') list.sort((a, b) => (usesCount(b) ?? -1) - (usesCount(a) ?? -1));
  if (order === 'new') list.sort((a, b) => b.changedAt.localeCompare(a.changedAt));
  const field = rows.find((r) => r.name === picked);
  const info = new Map(p.info?.fields.map((f) => [f.name, f]));
  const fullness = (r: FieldRow) => (r.filled !== null ? percent(r.filled) : r.calculated ? 'Formula' : ((f) => (f && !countable(f) ? (f.nillable !== true || f.type === 'boolean' ? 'Always' : 'Can’t count') : ''))(info.get(r.name)));
  const status = p.reading === 'fields' ? 'Reading the fields…' : p.reading === 'uses' ? 'Looking for what uses them…' : p.reading === 'reports' ? 'Looking in reports…' : p.counting ? 'Counting…' : p.counted?.records != null ? `${p.counted.records.toLocaleString()} records${p.counted.since ? ` made in the last ${p.counted.since} days` : ''}` : plural(rows.length, 'field', 'fields');
  const cols = 'minmax(0, 1.6fr) minmax(0, 1fr) 96px 58px 66px';
  const saveDocument = () => void act.saveFile(`${o.label} documentation`, 'html', documentOf({ name: o.name, label: o.label, org: org.name, at: new Date(), records: p.counted && !p.counted.since ? p.counted.records : null, rows, automation, marks }));
  const main = (
    <div style={{ ...sheet(t), flex: '1 1 0' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '12px 14px 0 18px' }}>
        <div style={{ flex: '1 1 160px', minWidth: 0 }}>
          <h2 style={{ ...cut, margin: 0, fontSize: 16, fontWeight: 600 }}>{o.label}</h2>
          <span role="status" style={{ ...cut, display: 'block', fontSize: 12.5, color: t.text2 }}>{o.name}, {status}</span>
        </div>
        <Select label="Records to count" value={since} onChange={setSince} options={[{ value: '', label: 'All records' }, { value: '365', label: 'Made this last year' }, { value: '90', label: 'Made in 90 days' }]} />
        <ToolButton Icon={ListChecks} onClick={() => onCount(since)} disabled={!p.info || p.counting} title="Counts how many records have a value in each field">Count filled</ToolButton>
        <MenuButton Icon={FileDown} label="Save" items={[{ label: 'Save as a document', onPick: saveDocument, disabled: !rows.length || !!p.reading }, ...saveItems((as) => void save(as, `${o.label} fields`, TABLE, rows.map((r) => tableRow(r, marks[`${o.name}.${r.name}`])))).map((m) => ({ ...m, disabled: !rows.length }))]} />
      </div>
      <div style={{ padding: '4px 18px 0', borderBottom: `1px solid ${t.divider}` }}>
        <Tabs line label={o.label} value={tab} onChange={setTab} items={[{ key: 'fields', label: 'Fields', count: rows.length }, { key: 'runs', label: 'What runs on it', count: automation.length }, { key: 'note', label: 'Your note' }]} />
      </div>
      {!!p.error && <div style={{ padding: '12px 18px' }}><RunError error={p.error} org={org} onRetry={onRetry} /></div>}
      {tab === 'fields' && (
        <>
          {(p.missed.length > 0 || p.counted?.slow) && (
            <div style={{ padding: '10px 18px 0' }}>
              {p.counted?.slow && <Note tone="amber">This object is too big to count in one go. Pick “Made in 90 days” above and count again.</Note>}
              {p.missed.length > 0 && <Note tone="amber">Salesforce didn’t say {p.missed.join(', or ')}.</Note>}
            </div>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '9px 14px 9px 18px' }}>
            <Select label="Fields to show" value={now} onChange={setFilter} options={[{ value: 'custom', label: `Custom (${has.custom.length})` }, { value: 'go', label: `Could go (${has.go.length})` }, { value: 'bare', label: `No description (${has.bare.length})` }, { value: 'all', label: `All (${rows.length})` }]} />
            <Select label="Order" value={order} onChange={setOrder} options={[{ value: 'name', label: 'By name' }, { value: 'empty', label: 'Emptiest first' }, { value: 'used', label: 'Most used first' }, { value: 'new', label: 'Changed last' }]} />
            <span style={{ flex: 1 }} />
            <SearchField value={search} onChange={setSearch} placeholder="Find a field" width={160} />
          </div>
          <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', paddingBottom: 10 }}>
            <div aria-hidden style={{ position: 'sticky', top: 0, zIndex: 1, display: 'grid', gridTemplateColumns: cols, columnGap: 14, padding: '6px 18px', borderTop: `1px solid ${t.divider}`, borderBottom: `1px solid ${t.divider}`, background: t.headBg, fontSize: 12, fontWeight: 500, color: t.text2 }}>
              <span>Field</span><span>Type</span><span>Filled</span><span>Used in</span><span>Impact</span>
            </div>
            {list.map((r) => {
              const i = impactOf(r);
              const n = usesCount(r);
              const full = fullness(r);
              return (
                <button key={r.name} type="button" className={picked === r.name ? undefined : 'od-row'} aria-pressed={picked === r.name} aria-label={`${r.label}, ${r.type}${full ? `, filled ${full}` : ''}${n === null ? '' : `, used in ${n}`}${i ? `, impact ${IMPACT[i.level].word}` : ''}`} onClick={() => setPicked(picked === r.name ? '' : r.name)} style={{ ...listRow(t, picked === r.name), display: 'grid', gridTemplateColumns: cols, alignItems: 'center', columnGap: 14, padding: '6px 12px', border: 0, color: t.text, fontSize: 12.5, textAlign: 'left' }}>
                  <span style={{ minWidth: 0 }}>
                    <span style={{ ...cut, display: 'block', fontSize: 13, fontWeight: 500 }}>{r.label}</span>
                    <span title={r.name} style={{ ...cut, display: 'block', fontSize: 12, color: t.text2 }}>{r.name}</span>
                  </span>
                  <span title={r.type} style={{ ...cut, color: t.text2 }}>{r.type}</span>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 4, color: r.filled === null ? t.text2 : t.text }}>
                    {full}
                    {r.filled !== null && <Meter value={r.filled} tone="slate" height={3} />}
                  </span>
                  <span style={{ color: n ? t.text : t.text2 }}>{n ?? ''}</span>
                  <span style={{ fontWeight: 500, color: i ? tone(IMPACT[i.level].tone)[1] : t.text2 }}>{i && IMPACT[i.level].word}</span>
                </button>
              );
            })}
            {!list.length && !p.error && (p.reading === 'fields' ? <div style={{ padding: '14px 18px' }}><Loading>Reading {o.label}…</Loading></div> : <Placeholder>{q ? 'No fields match.' : now === 'go' ? (p.counted ? 'Every custom field is used or filled in.' : 'Press Count filled first. Then the empty fields that nothing uses show here.') : 'No fields here.'}</Placeholder>)}
          </div>
        </>
      )}
      {tab === 'runs' && (
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '6px 18px 16px' }}>
          {missedRuns.length > 0 && <Note tone="amber">Salesforce didn’t list the org’s {missedRuns.join(' or ')}.</Note>}
          {(['flow', 'trigger', 'rule'] as const).map((k) => {
            const all = automation.filter((a) => a.kind === k);
            return (
              all.length > 0 && (
                <section key={k} style={{ paddingTop: 12 }}>
                  <h3 style={{ margin: '0 0 4px', fontSize: 13, fontWeight: 600 }}>{{ flow: 'Flows', trigger: 'Apex triggers', rule: 'Validation rules' }[k]}</h3>
                  {all.map((a) => (
                    <div key={a.id} style={{ display: 'flex', gap: 12, padding: '8px 0', borderTop: `1px solid ${t.divider}`, fontSize: 13 }}>
                      <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                        {a.name}
                        {a.about && <span style={{ display: 'block', marginTop: 2, fontSize: 12.5, lineHeight: 1.4, color: t.text2 }}>{a.about}</span>}
                      </span>
                      <span style={{ fontSize: 12.5, color: a.on ? tone('green')[1] : t.text2 }}>{a.on ? 'On' : 'Off'}</span>
                    </div>
                  ))}
                </section>
              )
            );
          })}
          {!automation.length && !missedRuns.length && <Placeholder>No flow starts from it, and it has no triggers or validation rules.</Placeholder>}
        </div>
      )}
      {tab === 'note' && <div style={{ padding: '14px 18px' }}><NoteField key={o.name} label={`What is ${o.label} for?`} value={marks[o.name]?.note ?? ''} rows={9} onSave={(note) => onMark(o.name, { note, decision: '' })} /></div>}
    </div>
  );
  return (
    <div ref={box} style={{ flex: '1 1 0', minWidth: 0, minHeight: 0, display: 'flex', gap: 8 }}>
      {(wide || !field) && main}
      {field && <FieldPanel key={field.name} o={o} r={field} full={fullness(field)} wide={wide} m={marks[`${o.name}.${field.name}`] ?? { note: '', decision: '' }} onMark={(m) => onMark(`${o.name}.${field.name}`, m)} onOpen={onOpen} onClose={() => setPicked('')} />}
    </div>
  );
}

function FieldPanel({ o, r, full, wide, m, onMark, onOpen, onClose }: { o: OrgObject; r: FieldRow; full: string; wide: boolean; m: Mark; onMark: (m: Mark) => void; onOpen: (id: string, name: string) => void; onClose: () => void }) {
  const { t, tone } = useUi();
  const i = impactOf(r);
  const groups = [...(r.uses ?? []), ...(r.reports?.length ? [{ type: 'Report', uses: r.reports }] : [])];
  const head: CSSProperties = { margin: '0 0 6px', fontSize: 12.5, fontWeight: 600 };
  return (
    <div style={{ ...sheet(t), flex: wide ? '0 0 310px' : '1 1 0' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '12px 10px 10px 16px', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{r.label}</h2>
          <span style={{ fontSize: 12, color: t.text2, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{o.name}.{r.name}</span>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 18, padding: '14px 16px 18px', fontSize: 13, lineHeight: 1.45 }}>
        {i && <div><strong style={{ fontWeight: 600, color: tone(IMPACT[i.level].tone)[1] }}>{i.level === 'none' ? 'Unused' : `${IMPACT[i.level].word} impact`}</strong><div style={{ color: t.text2, fontSize: 12.5 }}>{i.why}</div></div>}
        <div style={{ color: r.about ? t.text : t.text2, overflowWrap: 'anywhere' }}>{r.about || 'It has no description in Salesforce.'}</div>
        <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: '64px minmax(0, 1fr)', gap: '5px 10px', fontSize: 12.5 }}>
          {([['Type', r.type], ['Filled', full || 'Not counted'], ...(r.changedAt ? [['Changed', `${ago(r.changedAt)}${r.changedBy ? ` by ${r.changedBy}` : ''}`]] : []), ...(r.managed ? [['Package', 'From an installed package']] : [])] as [string, string][]).map(([k, v]) => [<dt key={k} style={{ color: t.text2 }}>{k}</dt>, <dd key={`${k} v`} style={{ margin: 0, overflowWrap: 'anywhere' }}>{v}</dd>])}
        </dl>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Select label="Decision" value={m.decision} onChange={(decision) => onMark({ ...m, decision })} options={DECISIONS} width="100%" />
          <NoteField label="Your note" value={m.note} rows={3} onSave={(note) => onMark({ ...m, note })} />
        </div>
        <div>
          <h3 style={head}>Used in</h3>
          {!r.custom ? (
            <span style={{ color: t.text2 }}>Salesforce only tracks what uses custom fields.</span>
          ) : !r.uses ? (
            <span style={{ color: t.text2 }}>Not known yet.</span>
          ) : !groups.length ? (
            <div style={{ color: t.text2, marginBottom: 6 }}>Nothing Salesforce knows of.</div>
          ) : (
            groups.map((g) => (
              <div key={g.type} style={{ padding: '6px 0', borderTop: `1px solid ${t.divider}` }}>
                <span style={{ fontSize: 12, color: t.text2 }}>{thingLabel(g.type)}</span>
                {g.uses.map((u) => <div key={u.id || u.name} style={{ overflowWrap: 'anywhere' }}>{u.name}</div>)}
              </div>
            ))
          )}
          {r.custom && !!r.uses && !groups.length && <Proof />}
        </div>
        {r.id && <LinkButton Icon={ExternalLink} onClick={() => onOpen(r.id, r.label)}>Open in Salesforce</LinkButton>}
      </div>
    </div>
  );
}

/** Saved when you leave it, and when it goes away. */
function NoteField({ label, value, rows, onSave }: { label: string; value: string; rows: number; onSave: (v: string) => void }) {
  const { t } = useUi();
  const [text, setText] = useState(value);
  const last = useRef({ text, value, onSave });
  last.current = { text, value, onSave };
  const keep = () => last.current.text !== last.current.value && last.current.onSave(last.current.text);
  useEffect(() => () => void keep(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5, color: t.text2 }}>
      {label}
      <textarea value={text} onChange={(e) => setText(e.target.value)} onBlur={keep} rows={rows} maxLength={4000} style={{ ...fieldStyle(t), height: 'auto', padding: '8px 10px', borderRadius: 10, lineHeight: 1.45, resize: 'vertical' }} />
    </label>
  );
}
