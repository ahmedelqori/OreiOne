// One row of a data stream: what its source sent, how the data lake object holds
// it, and what each data model object made of it.

import { ChevronDown, ChevronUp, Copy } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { connectorName, inWords, modelSql, payload, sameValue, stored, type Lake, type Path, type Row, type Stream } from '../lib/datacloud';
import type { Cell } from '../lib/soql';
import type { Org } from '../lib/types';
import { useUi } from '../theme/theme';
import { Placeholder, RunError, useCopy } from './Page';
import { Select, Tabs } from './Panels';
import { CloseButton, IconButton, Spinner } from './ui';

const TABS = [
  { key: 'payload', label: 'Payload' },
  { key: 'path', label: 'DLO to DMO' },
] as const;
type Tab = (typeof TABS)[number]['key'];
/** Read once per stream while the app runs: it takes several requests and rarely changes. */
const paths = new Map<string, Path>();
const shown = (v: Cell | undefined) => (v === null || v === undefined || v === '' ? '–' : String(v));
const byField = (names: readonly { from: string; to: string }[]) => new Map(names.map((f) => [f.from.toLowerCase(), f.to]));

export function RecordPanel({ org, stream, lake, row, onMove, onClose }: { org: Org; stream: Stream; lake: Lake; row: Row; onMove: (by: 1 | -1) => (() => void) | null; onClose: () => void }) {
  const { t } = useUi();
  const [tab, setTab] = useState<Tab>('payload');
  const at = JSON.stringify([org.username, stream.name, stream.table, stream.space]);
  const [path, setPath] = useState<Path | null>(paths.get(at) ?? null);
  const [error, setError] = useState<unknown>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let stop = false;
    setError(null);
    if (paths.has(at)) return;
    getBackend()
      .then((b) => b.datacloudPath(org.target, stream.name, stream.table, stream.space))
      .then((p) => {
        if (!p.sourceError && !p.mapsError) paths.set(at, p);
        if (!stop) setPath(p);
      })
      .catch((e) => !stop && setError(e));
    return () => {
      stop = true;
    };
  }, [at, org.target, stream.name, stream.table, stream.space, tries]);

  const [up, down] = [onMove(-1), onMove(1)];
  const key = lake.fields.find((f) => f.key && row[f.name] !== undefined);
  return (
    <aside aria-label="Record" style={{ flex: '0 0 min(620px, 72%)', minWidth: 0, borderLeft: `1px solid ${t.divider}`, display: 'flex', flexDirection: 'column', minHeight: 0, fontSize: 13, animation: 'od-slide 0.2s ease-out' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: '10px 10px 10px 16px', borderBottom: `1px solid ${t.divider}` }}>
        <h3 title={key ? String(row[key.name]) : undefined} style={{ flex: 1, minWidth: 0, margin: 0, fontSize: 13.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', userSelect: 'text', WebkitUserSelect: 'text' }}>{key ? shown(row[key.name]) : 'Record'}</h3>
        <Tabs items={[...TABS]} value={tab} onChange={setTab} label="Record" style={{ marginRight: 6 }} />
        <IconButton label="Previous row" disabled={!up} onClick={() => up?.()}>
          <ChevronUp size={16} strokeWidth={2} />
        </IconButton>
        <IconButton label="Next row" disabled={!down} onClick={() => down?.()}>
          <ChevronDown size={16} strokeWidth={2} />
        </IconButton>
        <CloseButton onClick={onClose} />
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: '12px 16px 16px' }}>
        {error !== null ? (
          <RunError error={error} org={org} onRetry={() => setTries((n) => n + 1)} />
        ) : !path ? (
          <Placeholder>Reading where this stream’s fields come from and go to…</Placeholder>
        ) : tab === 'payload' ? (
          <Payload stream={stream} row={row} path={path} />
        ) : (
          <Journey org={org} stream={stream} lake={lake} row={row} path={path} />
        )}
      </div>
    </aside>
  );
}

function Payload({ stream, row, path }: { stream: Stream; row: Row; path: Path }) {
  const { t } = useUi();
  const copy = useCopy();
  const fields = stored(row, path, stream.table);
  const sent = payload(fields);
  const text = JSON.stringify(sent ?? row, null, 2);
  const filled = fields.filter((f) => f.formula);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <p style={{ flex: 1, margin: 0, fontSize: 12, lineHeight: 1.5, color: t.text2 }}>
          {sent
            ? `Rebuilt from the stored row, with the field names ${connectorName(stream.connector)} sends. Salesforce doesn’t keep the original request, so anything it sent outside this stream’s fields isn’t here.`
            : `${path.sourceError ? `Salesforce didn’t say which fields this stream reads: ${path.sourceError}` : 'Salesforce doesn’t say which fields this stream reads.'} This is the row as it’s stored.`}
        </p>
        <IconButton label="Copy as JSON" onClick={() => void copy(text, 'the payload')}>
          <Copy size={14} strokeWidth={2} />
        </IconButton>
      </div>
      <pre style={{ margin: 0, padding: '10px 12px', borderRadius: t.rowRadius, background: t.codeBg, fontFamily: t.mono, fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{text}</pre>
      {filled.length > 0 && (
        <div>
          <h4 style={{ margin: '0 0 4px', fontSize: 12.5, fontWeight: 600 }}>Added by a formula in the stream</h4>
          {filled.map((f) => (
            <div key={f.field} style={{ fontFamily: t.mono, fontSize: 12, lineHeight: 1.6, overflowWrap: 'anywhere' }}>
              {f.field} <span style={{ color: t.text2 }}>= {f.formula}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Journey({ org, stream, lake, row, path }: { org: Org; stream: Stream; lake: Lake; row: Row; path: Path }) {
  const { t, tone } = useUi();
  const [target, setTarget] = useState(path.maps[0]?.target ?? '');
  const map = path.maps.find((m) => m.target === target) ?? null;
  const sql = useMemo(() => map && modelSql(row, lake, map), [row, lake, map]);
  const [got, setGot] = useState<{ sql: string; row: Row | null; error: unknown } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!sql) return;
    let stop = false;
    setGot(null);
    // Going through rows with the arrows reads only the one it stops at: each read uses credits.
    const timer = window.setTimeout(async () => {
      try {
        const r = await (await getBackend()).datacloudRows(org.target, stream.space, sql);
        if (!stop) setGot({ sql, row: r.rows[0] ? Object.fromEntries(r.columns.map((c, i) => [c, r.rows[0][i]])) : null, error: null });
      } catch (error) {
        if (!stop) setGot({ sql, row: null, error });
      }
    }, 350);
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [org.target, stream.space, sql, tries]);

  const answer = got?.sql === sql ? got : null;
  const model = useMemo(() => (answer?.row ? new Map(Object.entries(answer.row).map(([k, v]) => [k.toLowerCase(), v])) : null), [answer]);
  const to = byField(map?.fields ?? []);
  // What's mapped first: the rest stops at the lake.
  const fields = stored(row, path, stream.table).sort((a, b) => Number(to.has(b.field.toLowerCase())) - Number(to.has(a.field.toLowerCase())));
  const mapped = fields.filter((f) => to.has(f.field.toLowerCase())).length;
  const red = tone('red')[1];
  const how: ReactNode = !map ? null : !sql ? (
    'This row’s key isn’t mapped, so it can’t be looked up there.'
  ) : !answer ? (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Spinner size={11} /> Looking for this row in the data model…</span>
  ) : answer.error !== null ? null : answer.row ? (
    'This row is in the data model.'
  ) : (
    'This row isn’t in the data model yet. Mapped rows can take a few minutes to arrive.'
  );
  const cell = { padding: '7px 12px 7px 0', borderBottom: `1px solid ${t.divider}`, verticalAlign: 'top', overflowWrap: 'anywhere' } as const;
  const name = { fontFamily: t.mono, fontSize: 11.5 } as const;
  const value = { display: 'block', marginTop: 2, fontSize: 12, color: t.text2 } as const;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, userSelect: 'text', WebkitUserSelect: 'text' }}>
      {path.mapsError && <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5 }}>{map ? 'Another mapping' : 'The mappings'} couldn’t be read: {path.mapsError}</p>}
      {path.mapsError && !map ? null : !map ? (
        <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5 }}>No mapping found from this data lake object to a data model object, so its rows stop here.</p>
      ) : (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 12px' }}>
          {path.maps.length > 1 && <Select label="Data model object" value={target} onChange={setTarget} options={path.maps.map((m) => ({ value: m.target, label: m.target }))} />}
          <span role="status" style={{ fontSize: 12.5, color: t.text2 }}>
            {how} {mapped} of {fields.length} fields are mapped.{/^active$/i.test(map.status) || !map.status ? '' : ` Mapping status: ${inWords(map.status)}.`}
          </span>
        </div>
      )}
      {answer?.error != null && <RunError error={answer.error} org={org} onRetry={() => setTries((n) => n + 1)} />}
      <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', fontSize: 12.5 }}>
        <colgroup>
          <col style={{ width: '25%' }} />
          <col style={{ width: '35%' }} />
          <col />
        </colgroup>
        <thead>
          <tr>
            {[
              ['Came in as', connectorName(stream.connector)],
              ['Data lake object', stream.table],
              ['Data model object', map?.target ?? ''],
            ].map(([h, sub]) => (
              <th key={h} scope="col" style={{ ...cell, paddingTop: 0, textAlign: 'left', fontWeight: 600 }}>
                {h}
                <span style={{ ...value, fontWeight: 400 }}>{sub}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {fields.map((f) => {
            const goes = to.get(f.field.toLowerCase());
            const there = goes && model?.has(goes.toLowerCase()) ? model.get(goes.toLowerCase()) : undefined;
            const differs = there !== undefined && !sameValue(f.value, there);
            return (
              <tr key={f.field}>
                <td style={cell}>{f.sent ? <span style={name}>{f.sent}</span> : <span style={{ fontSize: 12, color: t.text2 }}>{f.formula ? 'Formula' : path.sent.length ? 'Added by Data Cloud' : '–'}</span>}</td>
                <td style={cell}>
                  <span style={name}>{f.field}</span>
                  <span style={value}>{shown(f.value)}</span>
                </td>
                <td style={cell}>
                  {goes ? <span style={name}>{goes}</span> : <span style={{ fontSize: 12, color: t.text2 }}>{map ? 'Not mapped' : '–'}</span>}
                  {there !== undefined && <span style={{ ...value, color: differs ? red : t.text2 }}>{shown(there)}{differs && ' (different)'}</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
