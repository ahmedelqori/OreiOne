// Trace: one ID, and everywhere it got to: MuleSoft's logs, the data lake, the
// data model, Salesforce and the loyalty ledger. Nothing is read until the
// person presses Trace, because the Data Cloud part uses credits.

import { Check, Minus, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { START } from '../lib/api-client';
import { getBackend, type Backend, type MuleLogs, type MuleRegion } from '../lib/backend';
import { dateFields, modelSql, streamState, SYSTEM, takesEvents, type Row, type Stream } from '../lib/datacloud';
import { ANY_JOURNAL, journalQueries, journalsQuery, noLoyalty, points, str, num, type Answer, type Row as Fields } from '../lib/loyalty';
import { newestVersion } from '../lib/org-version';
import { columnsSql, findSql, goodId, hitsOf, idColumns, isError, loggedAt, rowsOf, searchPath, stoppedAt, type Hit, type StepState } from '../lib/trace';
import { errorText, type Org } from '../lib/types';
import { useUi } from '../theme/theme';
import { Labeled } from './DataIO';
import { ErrorAlert, Placeholder, SHEETS, useRemembered } from './Page';
import { SearchField, Select } from './Panels';
import { openInSalesforce } from './RecordViewer';
import { useStore } from '../state/store';
import { fieldStyle, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

const MOST_STREAMS = 5;
const STEPS = [
  { key: 'mule', name: 'MuleSoft', to: 'MuleSoft', what: 'Received it' },
  { key: 'lake', name: 'Data lake', to: 'the data lake', what: 'Data Cloud stored it' },
  { key: 'model', name: 'Data model', to: 'the data model', what: 'Mapped' },
  { key: 'salesforce', name: 'Salesforce', to: 'Salesforce', what: 'Records with this ID' },
  { key: 'loyalty', name: 'Loyalty', to: 'the loyalty ledger', what: 'Points it created' },
] as const;
type Key = (typeof STEPS)[number]['key'];

/** One place it was found. */
interface Found {
  key: string;
  title: string;
  sub?: string;
  at?: string | null;
  values?: [string, string][];
  lines?: string[];
  /** Opens it in Salesforce. */
  record?: string;
  bad?: boolean;
}
interface Result {
  state: StepState;
  found: Found[];
  /** Why there's nothing, or what couldn't be read. */
  notes: string[];
}
const WAIT: Result = { state: 'wait', found: [], notes: [] };
const off = (note: string): Result => ({ state: 'off', found: [], notes: [note] });
/** Problems count only when nothing was found in spite of them. */
const settle = (found: Found[], failed: string[], missing: string): Result => ({ state: found.length ? 'found' : failed.length ? 'failed' : 'missing', found, notes: found.length || failed.length ? failed : [missing] });

const values = (row: Row | Fields): [string, string][] =>
  Object.entries(row).flatMap(([k, v]): [string, string][] => (v === null || v === undefined || v === '' || typeof v === 'object' || SYSTEM.test(k) ? [] : [[k, String(v)]]));

interface Prefs {
  /** Streams to look in, by org. */
  streams: Record<string, string[]>;
  mule: { org: string; env: string; apps: [string, string][] } | null;
}
const loadPrefs = (raw: unknown): Prefs => {
  const r = (raw ?? {}) as Partial<Prefs>;
  const m = r.mule;
  return {
    streams: r.streams && typeof r.streams === 'object' ? Object.fromEntries(Object.entries(r.streams).filter(([, v]) => Array.isArray(v) && v.every((x) => typeof x === 'string'))) : {},
    mule: m && typeof m.org === 'string' && typeof m.env === 'string' && Array.isArray(m.apps) ? m : null,
  };
};

export function TraceTab({ visible, start, org, streams, error, onShow }: { visible: boolean; /** An ID another page wants followed. It's filled in, not run: that uses credits. */ start: { id: string; n: number } | null; org: Org; streams: Stream[] | null; error: unknown; onShow: (stream: string) => void }) {
  const { t, tone } = useUi();
  const { act } = useStore();
  const [prefs, savePrefs] = useRemembered<Prefs>('mdivo-sf.trace', loadPrefs);
  const [id, setId] = useState('');
  useEffect(() => {
    if (start) setId(start.id);
  }, [start]);
  const [run, setRun] = useState<{ id: string; at: number } | null>(null);
  const [results, setResults] = useState<Record<Key, Result> | null>(null);
  const seq = useRef(0);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    if (visible && signedIn === null) getBackend().then((b) => b.muleSignedIn()).then(setSignedIn).catch(() => setSignedIn(false));
  }, [visible, signedIn]);

  // Until someone picks: the streams events come through, the busiest first.
  const picked = useMemo(() => {
    const had = prefs.streams[org.username];
    if (had) return had.filter((n) => !streams || streams.some((x) => x.name === n));
    const usual = (streams ?? []).filter((x) => x.table && takesEvents(x) && streamState(x) !== 'failed').sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
    return usual.slice(0, 3).map((x) => x.name);
  }, [prefs.streams, org.username, streams]);

  const running = !!results && STEPS.some((x) => results[x.key].state === 'wait');
  const stopped = results && !running ? stoppedAt(STEPS.map(({ key }) => ({ key, state: results[key].state }))) : null;

  const trace = async () => {
    const text = id.trim();
    if (!goodId(text) || running) return;
    const n = ++seq.current;
    const put = (key: Key, r: Result) => n === seq.current && setResults((all) => all && { ...all, [key]: r });
    /** A step that breaks says why; the others go on. */
    const guard = (key: Key, work: Promise<Result>) => work.catch((e): Result => ({ state: 'failed', found: [], notes: [errorText(e)] })).then((r) => put(key, r));
    setRun({ id: text, at: Date.now() });
    setResults({ mule: WAIT, lake: WAIT, model: WAIT, salesforce: WAIT, loyalty: WAIT });
    const b = await getBackend();
    const lake = lookInLake(b, org, (streams ?? []).filter((x) => picked.includes(x.name)), text);
    await Promise.all([
      guard('mule', lookInMule(b, signedIn ? prefs.mule : null, text)),
      guard('lake', lake.then((x) => x.result)),
      guard('model', lake.then((x) => lookInModel(b, org, x.rows))),
      guard('salesforce', lookInSalesforce(b, org, text)),
      guard('loyalty', lookInLoyalty(b, org, text)),
    ]);
  };

  const red = tone('red')[1];
  return (
    <div role="tabpanel" aria-label="Trace" style={{ ...SHEETS, display: visible ? 'flex' : 'none' }}>
      <Places
        org={org}
        streams={streams}
        error={error}
        picked={picked}
        onPick={(names) => savePrefs((p) => ({ streams: { ...p.streams, [org.username]: names } }))}
        signedIn={signedIn}
        onSigned={(on) => {
          setSignedIn(on);
          if (!on) savePrefs({ mule: null });
        }}
        mule={prefs.mule}
        onMule={(mule) => savePrefs({ mule })}
      />
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void trace();
          }}
          style={{ display: 'flex', gap: 8, padding: '12px 14px 12px 18px', borderBottom: `1px solid ${t.divider}` }}
        >
          <input aria-label="ID to trace" value={id} onChange={(e) => setId(e.target.value)} maxLength={200} spellCheck={false} autoCapitalize="off" autoCorrect="off" placeholder="Correlation ID, order number, member number, record ID" style={{ ...fieldStyle(t), flex: 1, minWidth: 0, height: 32, fontSize: 13.5 }} />
          <PrimaryButton type="submit" disabled={!goodId(id) || running} style={{ height: 32 }}>
            {running ? <Spinner size={12} color="currentColor" /> : <Search size={14} strokeWidth={2} aria-hidden />} Trace
          </PrimaryButton>
        </form>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: results ? '16px 18px 20px' : 0 }}>
          {!results || !run ? (
            <Placeholder>
              Paste an ID from a log, an event or a record. You’ll see each place it reached, when, and with which values, and the first place it’s missing from. It looks for the exact value.
              <br />
              Each data stream ticked on the left takes one or more Data Cloud queries, which use your org’s credits.
            </Placeholder>
          ) : (
            <>
              <p role="status" style={{ margin: '0 0 14px', fontSize: 13, userSelect: 'text', WebkitUserSelect: 'text' }}>
                <strong style={{ fontWeight: 650, overflowWrap: 'anywhere' }}>{run.id}</strong>{' '}
                <span style={{ color: stopped ? red : t.text2, fontWeight: stopped ? 600 : 400 }}>
                  {running ? 'is being looked for…' : stopped ? `didn’t get to ${STEPS.find((x) => x.key === stopped)!.to}` : STEPS.some((x) => results[x.key].state === 'found') ? `reached every place that was looked in, at ${new Date(run.at).toLocaleTimeString()}` : STEPS.some((x) => results[x.key].state === 'failed') ? 'wasn’t found, but not every place could be looked in' : 'wasn’t found anywhere'}
                </span>
              </p>
              <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {STEPS.map((x, i) => (
                  <Step key={x.key} name={x.name} what={x.what} result={results[x.key]} stopped={stopped === x.key} last={i === STEPS.length - 1} onOpen={(found) => (found.record ? void openInSalesforce(act, org, found.record) : x.key === 'lake' ? onShow(found.key.split('\n')[0]) : undefined)} opens={x.key === 'lake' ? 'Show the stream' : 'Open in Salesforce'} canOpen={(f) => !!f.record || x.key === 'lake'} />
                ))}
              </ol>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Step({ name, what, result, stopped, last, opens, canOpen, onOpen }: { name: string; what: string; result: Result; stopped: boolean; last: boolean; opens: string; canOpen: (f: Found) => boolean; onOpen: (f: Found) => void }) {
  const { t, tone } = useUi();
  const red = tone('red')[1];
  const { state, found, notes } = result;
  const color = stopped ? red : state === 'found' ? t.okColor : t.text2;
  const icon: ReactNode = state === 'wait' ? <Spinner size={13} /> : state === 'found' ? <Check size={15} strokeWidth={2.6} color={color} /> : stopped || state === 'failed' ? <X size={15} strokeWidth={2.6} color={color} /> : <Minus size={15} strokeWidth={2} color={color} />;
  return (
    <li style={{ display: 'grid', gridTemplateColumns: '18px minmax(0, 1fr)', columnGap: 14 }}>
      <div aria-hidden style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <span style={{ height: 22, display: 'flex', alignItems: 'center' }}>{icon}</span>
        {!last && <span style={{ flex: 1, width: 1.5, minHeight: 16, background: state === 'found' ? t.okColor : t.divider, opacity: state === 'found' ? 0.5 : 1 }} />}
      </div>
      <div style={{ paddingBottom: last ? 0 : 20, minWidth: 0 }}>
        <h3 style={{ margin: 0, fontSize: 14, lineHeight: '22px', fontWeight: 650, color: stopped ? red : state === 'off' ? t.text2 : t.text }}>
          {name} <span style={{ fontSize: 12.5, fontWeight: 400, color: stopped ? red : t.text2 }}>{stopped ? 'It stopped before here' : state === 'found' ? what : state === 'missing' ? 'Not found' : state === 'failed' ? 'Couldn’t look' : state === 'off' ? 'Not looked in' : ''}</span>
        </h3>
        {notes.map((n) => (
          <p key={n} style={{ margin: '2px 0 0', fontSize: 12.5, lineHeight: 1.5, color: state === 'failed' ? red : t.text2, overflowWrap: 'anywhere' }}>{n}</p>
        ))}
        {found.map((f) => (
          <div key={f.key} style={{ marginTop: 8, padding: '9px 12px 10px', borderRadius: t.rowRadius, background: t.codeBg, animation: 'od-in 0.25s ease-out', userSelect: 'text', WebkitUserSelect: 'text' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 10px', fontSize: 12.5 }}>
              <strong style={{ fontWeight: 600, overflowWrap: 'anywhere', color: f.bad ? red : undefined }}>{f.title}</strong>
              {f.sub && <span style={{ color: f.bad ? red : t.text2 }}>{f.sub}</span>}
              <span style={{ flex: 1 }} />
              {f.at && <time dateTime={f.at} title={new Date(f.at).toLocaleDateString()} style={{ color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{when(f.at)}</time>}
              {canOpen(f) && (
                <button type="button" onClick={() => onOpen(f)} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12, fontWeight: 600 }}>{opens}</button>
              )}
            </div>
            {f.values && f.values.length > 0 && (
              <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '5px 16px', margin: '7px 0 0', fontSize: 12 }}>
                {f.values.slice(0, 12).map(([k, v]) => (
                  <div key={k} style={{ minWidth: 0 }}>
                    <dt style={{ color: t.text2, fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k}</dt>
                    <dd title={v} style={{ margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            {f.lines && <pre style={{ margin: '6px 0 0', maxHeight: 200, overflow: 'auto', fontFamily: t.mono, fontSize: 11.5, lineHeight: 1.55, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{f.lines.map((l, i) => <span key={i} style={{ display: 'block', color: isError(l) ? red : undefined }}>{l}</span>)}</pre>}
          </div>
        ))}
      </div>
    </li>
  );
}
const when = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString() : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

// ---------------------------------------------------------------------------
// Looking
// ---------------------------------------------------------------------------

async function lookInMule(b: Backend, mule: Prefs['mule'], id: string): Promise<Result> {
  if (!mule?.apps.length) return off('Sign in to MuleSoft and tick its apps on the left to see its logs too.');
  const all: MuleLogs[] = await b.muleFind(mule.org, mule.env, mule.apps, id);
  const found = all.filter((x) => x.lines.length).map((x): Found => {
    const errors = x.lines.filter(isError).length;
    return { key: x.app, title: x.app, sub: errors ? `${errors} ${errors === 1 ? 'error' : 'errors'}` : x.cut ? 'The first lines' : undefined, bad: errors > 0, at: x.lines.map(loggedAt).find(Boolean), lines: x.lines };
  });
  return settle(found.sort((p, q) => (p.at ?? '').localeCompare(q.at ?? '')), all.filter((x) => x.error).map((x) => `${x.app}: ${x.error}`), 'None of these apps’ logs have it. MuleSoft only keeps recent ones.');
}

interface InLake {
  stream: Stream;
  row: Row;
}
async function lookInLake(b: Backend, org: Org, streams: Stream[], id: string): Promise<{ result: Result; rows: InLake[] }> {
  if (!streams.length) return { result: off('Tick the data streams to look in on the left.'), rows: [] };
  const rows: InLake[] = [];
  const failed: string[] = [];
  const found = await Promise.all(
    streams.map(async (stream): Promise<Found[]> => {
      try {
        // A stream lists its fields without the __c or the package’s prefix a query needs: the object has their real names.
        const lake = await b.datacloudObject(org.target, stream.table).catch(() => null);
        const columns = idColumns(lake?.fields.length ? lake.fields.map((f) => f.name) : (await b.datacloudRows(org.target, stream.space, columnsSql(stream.table))).columns);
        if (!columns.length) {
          failed.push(`${stream.label}: none of its fields looks like an ID.`);
          return [];
        }
        const got = rowsOf(await b.datacloudRows(org.target, stream.space, findSql(stream.table, columns, id)));
        if (got[0]) rows.push({ stream, row: got[0] });
        const names = Object.keys(got[0] ?? {});
        const at = dateFields({ event: '', modified: '', fields: names.map((name) => ({ name, label: name, type: /date|time|stamp/i.test(name) ? 'DateTime' : 'Text', key: false })) })[0]?.name;
        return got.map((row, i) => ({ key: `${stream.name}\n${i}`, title: stream.label, sub: stream.table, at: at && row[at] ? String(row[at]) : null, values: values(row) }));
      } catch (e) {
        failed.push(`${stream.label}: ${errorText(e)}`);
        return [];
      }
    }),
  );
  return { result: settle(found.flat(), failed, `Not in ${streams.map((x) => x.label).join(', ')}. New data can take a few minutes.`), rows };
}

async function lookInModel(b: Backend, org: Org, rows: InLake[]): Promise<Result> {
  if (!rows.length) return off('It’s looked up from the data lake’s row, and there’s none.');
  const failed: string[] = [];
  const found = await Promise.all(
    rows.map(async ({ stream, row }): Promise<Found[]> => {
      try {
        const [path, lake] = await Promise.all([b.datacloudPath(org.target, stream.name, stream.table, stream.space), b.datacloudObject(org.target, stream.table)]);
        if (path.mapsError) failed.push(`${stream.label}: ${path.mapsError}`);
        const unkeyed: string[] = [];
        const models = (
          await Promise.all(
            path.maps.map(async (m): Promise<Found[]> => {
              const sql = modelSql(row, lake, m);
              if (!sql) {
                unkeyed.push(m.target);
                return [];
              }
              const got = rowsOf(await b.datacloudRows(org.target, stream.space, sql));
              return got.slice(0, 1).map((r) => ({ key: `${stream.name} ${m.target}`, title: m.target, sub: `From ${stream.label}`, values: values(r) }));
            }),
          )
        ).flat();
        if (unkeyed.length) failed.push(`${stream.label}: its key isn’t mapped to ${unkeyed.join(', ')}, so the row can’t be looked up there.`);
        return models;
      } catch (e) {
        failed.push(`${stream.label}: ${errorText(e)}`);
        return [];
      }
    }),
  );
  return settle(found.flat(), failed, 'The row isn’t in any data model object its stream is mapped to. The Mappings tab shows what’s mapped.');
}

async function lookInSalesforce(b: Backend, org: Org, id: string): Promise<Result> {
  const version = await newestVersion(org);
  const get = (path: string) => b.apiSend(org.target, { ...START, path, confirmed: null });
  const r = await get(searchPath(version, id));
  if (r.status >= 300) throw { kind: 'command', name: null, message: `Salesforce’s search answered ${r.status}. ${(r.body ?? '').slice(0, 200)}` };
  const hits = hitsOf(r.body, id);
  const more = hits.length > 5 ? [`${hits.length - 5} more records have it.`] : [];
  const found = await Promise.all(
    hits.slice(0, 5).map(async (h: Hit): Promise<Found[]> => {
      const one = await get(h.type ? `/services/data/v${version}/sobjects/${h.type}/${h.id}` : `/services/data/v${version}/ui-api/records/${h.id}?layoutTypes=Compact`).catch(() => null);
      const row = one && one.status < 300 ? (JSON.parse(one.body ?? '{}') as Fields) : null;
      // An ID nobody has isn't a find.
      if (!row) return h.type ? [{ key: h.id, title: h.type, sub: h.id, record: h.id }] : [];
      if (!h.type) {
        const fields = (row.fields ?? {}) as Record<string, { value: unknown }>;
        return [{ key: h.id, title: str(row, 'apiName'), sub: str(fields as Fields, 'Name.value') || h.id, at: str(row, 'lastModifiedDate') || null, values: values(Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.value]))), record: h.id }];
      }
      const { attributes: _, Id: __, Name: ___, CreatedDate: ____, ...rest } = row;
      return [{ key: h.id, title: h.type, sub: str(row, 'Name') || h.id, at: str(row, 'CreatedDate') || null, values: values(rest), record: h.id }];
    }),
  );
  return settle(found.flat(), found.flat().length ? more : [], 'Salesforce’s search doesn’t find it. It covers text, email, phone and external ID fields, a few minutes after a record is saved.');
}

async function lookInLoyalty(b: Backend, org: Org, id: string): Promise<Result> {
  const read = async (queries: string[]) => (await b.loyaltyRead(org.target, queries)).result as Answer[];
  const [first] = await read([journalsQuery({ ...ANY_JOURNAL, search: id })]);
  if (first.error) {
    if (noLoyalty(first.error)) return off('This org has no Loyalty Management, or your user can’t see it.');
    throw { kind: 'command', ...first.error };
  }
  const journals = first.records ?? [];
  const found = await Promise.all(
    journals.slice(0, 5).map(async (j): Promise<Found> => {
      const [, ledger] = await read(journalQueries(str(j, 'Id'), ''));
      const mine = (ledger?.records ?? []).filter((l) => str(l, 'TransactionJournalId').slice(0, 15) === str(j, 'Id').slice(0, 15));
      const status = str(j, 'Status');
      const total = mine.map((l) => `${str(l, 'EventType') === 'Debit' ? '-' : '+'}${points(Math.abs(num(l, 'Points')))} ${str(l, 'LoyaltyProgramCurrency.Name')}`);
      return {
        key: str(j, 'Id'),
        title: total.length ? total.join(', ') : ledger?.error ? 'Its points couldn’t be read' : 'No points',
        sub: [str(j, 'JournalType.Name'), str(j, 'JournalSubType.Name'), status].filter(Boolean).join(', '),
        at: str(j, 'ActivityDate') || null,
        bad: /error/i.test(status),
        record: str(j, 'Id'),
        values: ([['Journal', str(j, 'Name')], ['Member', str(j, 'Member.Name')], ['Amount', str(j, 'TransactionAmount')], ['Partner', str(j, 'Partner.Name')], ['Error', str(j, 'ErrorDescription')]] as [string, string][]).filter(([, v]) => v),
      };
    }),
  );
  return settle(found, journals.length > 5 ? [`The 5 newest of ${journals.length} journals.`] : [], 'No transaction journal has this number, external number or member.');
}

// ---------------------------------------------------------------------------
// Where to look
// ---------------------------------------------------------------------------

function Places({ org, streams, error, picked, onPick, signedIn, onSigned, mule, onMule }: { org: Org; streams: Stream[] | null; error: unknown; picked: string[]; onPick: (names: string[]) => void; signedIn: boolean | null; onSigned: (on: boolean) => void; mule: Prefs['mule']; onMule: (m: Prefs['mule']) => void }) {
  const { t } = useUi();
  const [search, setSearch] = useState('');
  const needle = search.trim().toLowerCase();
  const list = (streams ?? []).filter((x) => x.table && `${x.label} ${x.table}`.toLowerCase().includes(needle)).sort((a, b) => Number(picked.includes(b.name)) - Number(picked.includes(a.name)) || a.label.localeCompare(b.label));
  const heading = { margin: 0, fontSize: 13, fontWeight: 600 } as const;
  return (
    <div style={{ ...sheet(t), flex: '0 0 250px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 14px 8px' }}>
        <h3 style={heading}>Data streams <span style={{ fontWeight: 400, color: t.text2 }}>{picked.length} of {MOST_STREAMS}</span></h3>
        <SearchField value={search} onChange={setSearch} placeholder="Find a stream" width="100%" />
      </div>
      <div style={{ flex: '1 1 0', minHeight: 90, overflowY: 'auto', padding: '0 8px 8px' }}>
        {list.map((x) => (
          <Tick key={x.name} label={x.label} title={x.table} on={picked.includes(x.name)} disabled={!picked.includes(x.name) && picked.length >= MOST_STREAMS} onChange={(on) => onPick(on ? [...picked, x.name] : picked.filter((n) => n !== x.name))} />
        ))}
        {!list.length && <span style={{ display: 'block', padding: '4px 6px', fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>{streams ? 'No streams match.' : error !== null ? `${org.name}’s data streams can’t be read. Salesforce and MuleSoft can still be looked in.` : 'Reading the data streams…'}</span>}
      </div>
      <div style={{ flex: '0 1 auto', maxHeight: '55%', overflowY: 'auto', padding: '12px 14px 14px', borderTop: `1px solid ${t.divider}` }}>
        <h3 style={{ ...heading, marginBottom: 8 }}>MuleSoft</h3>
        {signedIn === null ? <Spinner size={12} /> : signedIn ? <MuleApps mule={mule} onMule={onMule} onSignOut={() => onSigned(false)} /> : <MuleSignIn onDone={() => onSigned(true)} />}
      </div>
    </div>
  );
}

function Tick({ label, title, on, disabled, onChange }: { label: string; title?: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  const { t } = useUi();
  return (
    <label className="od-act" title={title} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 6px', borderRadius: t.rowRadius, fontSize: 12.5, opacity: disabled ? 0.5 : 1 }}>
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} style={{ margin: 0, accentColor: t.accent }} />
      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
    </label>
  );
}

function MuleSignIn({ onDone }: { onDone: () => void }) {
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  const [region, setRegion] = useState<MuleRegion>('us');
  const [id, setId] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open)
    return (
      <>
        <p style={{ margin: '0 0 8px', fontSize: 12, lineHeight: 1.5, color: t.text2 }}>Sign in to find the ID in your Mule apps’ logs too. For apps on CloudHub 2.0 and Runtime Fabric.</p>
        <SecondaryButton onClick={() => setOpen(true)} style={{ height: 28, fontSize: 12.5 }}>Sign in…</SecondaryButton>
      </>
    );
  const field = { ...fieldStyle(t), width: '100%', fontSize: 12 };
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await (await getBackend()).muleSignIn(region, id, secret);
          onDone();
        } catch (x) {
          setError(errorText(x));
          setBusy(false);
        }
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
    >
      <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: t.text2 }}>In Anypoint Platform, under Access Management, make a Connected App that acts on its own behalf, and let it read applications and their logs in Runtime Manager. The secret is kept in your Mac’s Keychain.</p>
      <Labeled label="Where Anypoint runs"><Select plain label="Where Anypoint runs" value={region} onChange={setRegion} width="100%" options={[{ value: 'us', label: 'US' }, { value: 'eu', label: 'Europe' }, { value: 'gov', label: 'US Government' }]} /></Labeled>
      <Labeled label="Client ID"><input value={id} onChange={(e) => setId(e.target.value)} autoComplete="off" spellCheck={false} style={field} /></Labeled>
      <Labeled label="Client secret"><input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" style={field} /></Labeled>
      {error && <ErrorAlert>{error}</ErrorAlert>}
      <PrimaryButton type="submit" disabled={busy || !id.trim() || !secret.trim()} style={{ height: 28, fontSize: 12.5 }}>{busy && <Spinner size={12} color="currentColor" />} Sign in</PrimaryButton>
    </form>
  );
}

function MuleApps({ mule, onMule, onSignOut }: { mule: Prefs['mule']; onMule: (m: Prefs['mule']) => void; onSignOut: () => void }) {
  const { t } = useUi();
  const [envs, setEnvs] = useState<{ org: string; id: string; name: string }[] | null>(null);
  const [apps, setApps] = useState<{ env: string; list: { id: string; name: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    getBackend().then((b) => b.muleEnvironments()).then(setEnvs).catch((e) => setError(errorText(e)));
  }, []);
  const env = envs?.find((x) => x.id === mule?.env) ?? null;
  useEffect(() => {
    if (!env) return;
    let stop = false;
    setError(null);
    getBackend().then((b) => b.muleApps(env.org, env.id)).then((list) => !stop && setApps({ env: env.id, list })).catch((e) => !stop && setError(errorText(e)));
    return () => {
      stop = true;
    };
  }, [env]);
  const list = apps?.env === env?.id ? apps?.list : null;
  const on = new Set(mule?.apps.map(([id]) => id));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {envs && <Select plain label="Environment" width="100%" value={env?.id ?? ''} onChange={(id) => { const e = envs.find((x) => x.id === id); onMule(e ? { org: e.org, env: e.id, apps: [] } : null); }} options={[...(env ? [] : [{ value: '', label: 'Choose an environment…' }]), ...envs.map((x) => ({ value: x.id, label: x.name }))]} />}
      {!error && (!envs || (env && !list)) && <Spinner size={12} />}
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {list && <div style={{ margin: '0 -6px' }}>{list.map((a) => <Tick key={a.id} label={a.name} title={a.name} on={on.has(a.id)} disabled={!on.has(a.id) && on.size >= 20} onChange={(yes) => mule && onMule({ ...mule, apps: yes ? [...mule.apps, [a.id, a.name]] : mule.apps.filter(([id]) => id !== a.id) })} />)}</div>}
      {list && !list.length && <span style={{ fontSize: 12, color: t.text2 }}>No CloudHub 2.0 or Runtime Fabric apps here.</span>}
      <button type="button" onClick={() => void getBackend().then((b) => b.muleSignOut()).then(onSignOut)} style={{ alignSelf: 'flex-start', padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12, fontWeight: 600 }}>Sign out</button>
    </div>
  );
}
