// Custom Metadata, Compare: the same type in other orgs, record by record, and
// copying ticked records from one org to another.

import { Download, X } from 'lucide-react';
import { useMemo, useState, type CSSProperties } from 'react';
import { compareSides, copyDraft, HIDDEN, matchKey, missingFields, plainUsername, shown, type ComparedCell, type ConfigType, type Draft, type Side } from '../lib/configs';
import { loadOwners } from '../lib/configs-load';
import { isSameOrg } from '../lib/orgcopy';
import { plural } from '../lib/orgs';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Loading } from './OrgInfoParts';
import { MenuButton, PickHint, Placeholder, RunError, saveItems, useTableExport } from './Page';
import { SearchField, Select } from './Panels';
import { IconButton, PrimaryButton, Switch } from './ui';

const SHOWN = 200;

export function ConfigCompare({ type, org, sides, failed, onAdd, onCopy }: {
  type: ConfigType;
  org: Org;
  /** By username, the active org among them. One that isn't there yet is being read. */
  sides: Record<string, Side>;
  failed: Record<string, unknown>;
  onAdd: (o: Org) => void;
  onCopy: (to: Side, draft: Draft, notes: string[]) => void;
}) {
  const { t, tone } = useUi();
  const { s, act } = useStore();
  const [chosen, setChosen] = useState<string[]>([]);
  const [onlyDiff, setOnlyDiff] = useState(true);
  const [find, setFind] = useState('');
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [from, setFrom] = useState(org.username);
  const [to, setTo] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [max, setMax] = useState(SHOWN);
  const file = useTableExport((f) => act.toast(`Saved ${f} in Downloads`));

  const orgs = [org, ...chosen.flatMap((u) => s.orgs.find((o) => o.username === u) ?? [])];
  const ready = orgs.flatMap((o) => sides[o.username] ?? []);
  const others = s.orgs.filter((o) => !orgs.some((x) => isSameOrg(x, o)));
  const all = useMemo(() => (ready.length > 1 ? compareSides(ready) : []), [ready.map((x) => x.org.username).join('\n'), sides]); // eslint-disable-line react-hooks/exhaustive-deps
  const words = find.trim().toLowerCase();
  const text = (c: ComparedCell, v: string | null | undefined) => (v === undefined ? 'No such field' : v === null ? '' : v === '' ? 'Empty' : c.field.secret && !open ? HIDDEN : shown(c.field, v));
  const hit = (c: ComparedCell) => c.field.label.toLowerCase().includes(words) || c.field.name.toLowerCase().includes(words) || c.values.some((v) => text(c, v).toLowerCase().includes(words));
  const list = all.filter((r) => (!onlyDiff || r.differs) && (!words || r.name.toLowerCase().includes(words) || r.cells.some(hit)));
  const lost = missingFields(ready);
  const differ = all.filter((r) => r.differs).length;
  const source = ready.find((x) => x.org.username === from) ?? ready[0];
  const target = ready.find((x) => x.org.username === to && x !== source) ?? ready.find((x) => x !== source);
  const ticked = all.filter((r) => picked.has(r.key));

  const add = (username: string) => {
    const o = s.orgs.find((x) => x.username === username);
    if (!o) return;
    setChosen((was) => [...was, username]);
    onAdd(o);
  };
  const copy = async () => {
    if (!source || !target) return;
    setBusy(true);
    setError(null);
    try {
      const keys = ticked.map((r) => r.key);
      const there = new Set(target.rows.map((r) => matchKey(r, target.org)));
      const wanted = source.rows.filter((r) => r.owner && keys.includes(matchKey(r, source.org)) && !there.has(matchKey(r, source.org)));
      const owners = await loadOwners(target.org, wanted.map((r) => ({ kind: r.owner!.kind, name: r.owner!.kind === 'user' ? plainUsername(r.owner!.name, source.org) : r.owner!.name })));
      const { draft, left } = copyDraft(source, target, keys, owners);
      onCopy(target, draft, left);
    } catch (e) {
      setError(e);
    }
    setBusy(false);
  };
  const save = (as: 'excel' | 'csv' | 'json') => {
    const rows = list.flatMap((r) => r.cells.filter((c) => !onlyDiff || c.differs || r.there.includes(false)).map((c) => [r.name, c.field.label, c.field.name, ...c.values.map((v) => (v === null ? 'No such record' : text(c, v))), c.differs || r.there.includes(false) ? 'Yes' : 'No']));
    void file.save(as, `${type.label} compared`, ['Record', 'Field', 'API name', ...ready.map((x) => x.org.name), 'Differs'], rows);
  };

  const cell: CSSProperties = { maxWidth: 320, padding: '5px 10px', borderBottom: `1px solid ${t.divider}`, textAlign: 'left', verticalAlign: 'top', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap', userSelect: 'text', WebkitUserSelect: 'text' };
  const head: CSSProperties = { ...cell, position: 'sticky', top: 0, zIndex: 1, background: t.dlgBg, fontSize: 12, color: t.text2, fontWeight: 600, whiteSpace: 'nowrap' };
  const names = (list: Side[]) => list.map((x) => ({ value: x.org.username, label: x.org.name }));
  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '10px 14px', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <Select label="Compare with" value="" plain onChange={add} options={[{ value: '', label: chosen.length ? 'Add another org' : 'Choose an org to compare with' }, ...others.map((o) => ({ value: o.username, label: o.name }))]} />
          {orgs.slice(1).map((o) => (
            <span key={o.username} style={{ display: 'inline-flex', alignItems: 'center', gap: 2, height: 26, padding: '0 2px 0 9px', borderRadius: t.btnRadius, background: t.codeBg, fontSize: 12.5 }}>
              {o.name}
              <IconButton label={`Stop comparing with ${o.name}`} onClick={() => setChosen((was) => was.filter((u) => u !== o.username))} style={{ width: 22, height: 22 }}><X size={12} strokeWidth={2} /></IconButton>
            </span>
          ))}
          {all.length > 0 && (
            <>
              <SearchField value={find} onChange={setFind} placeholder="Find a record or value" width={180} />
              <span style={{ flex: 1 }} />
              <MenuButton Icon={Download} label="Save" items={saveItems(save)} />
            </>
          )}
        </div>
        {all.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 18px' }}>
            <span style={{ flex: '0 0 200px' }}><Switch on={onlyDiff} onClick={() => setOnlyDiff(!onlyDiff)} title="Only where they differ" /></span>
            {ready.some((x) => x.shape.fields.some((f) => f.secret)) && <span style={{ flex: '0 0 185px' }}><Switch on={open} onClick={() => setOpen(!open)} title="Show hidden values" /></span>}
            <Hint>{differ ? `${differ} of ${plural(all.length, 'record differs', 'records differ')}` : `${all.length === 1 ? 'The record is' : `All ${all.length} records are`} the same`}</Hint>
          </div>
        )}
        {source && target && all.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
            Copy from <Select label="Copy from" plain value={source.org.username} options={names(ready)} onChange={setFrom} />
            to <Select label="Copy to" plain value={target.org.username} options={names(ready.filter((x) => x !== source))} onChange={setTo} />
            <PrimaryButton onClick={() => void copy()} disabled={busy || !ticked.length} style={{ height: 28, fontSize: 12.5 }}>{ticked.length ? `Review ${plural(ticked.length, 'record', 'records')}` : 'Tick records to copy'}</PrimaryButton>
          </div>
        )}
        {error !== null && target && <RunError error={error} org={target.org} />}
        {orgs.slice(1).map((o) => (failed[o.username] !== undefined ? <div key={o.username}><Hint>{o.name}:</Hint><RunError error={failed[o.username]} org={o} onRetry={() => onAdd(o)} /></div> : !sides[o.username] && <Loading key={o.username}>Reading {o.name}…</Loading>))}
        {lost.length > 0 && <Note tone="amber">{lost.slice(0, 8).map((x) => <div key={x.field}>{x.label} ({x.field}) isn’t in {x.orgs.join(', ')}.</div>)}{lost.length > 8 && <div>And {lost.length - 8} more fields.</div>}</Note>}
      </div>
      {ready.length < 2 ? (
        !chosen.length && <PickHint title="Compare with another org">You’ll see each record’s values side by side, what’s missing where, and can copy records from one org to the other. Records are matched by name; users by their username without the sandbox’s ending.</PickHint>
      ) : !list.length ? (
        <Placeholder>{!all.length ? 'None of these orgs has a record of this type.' : words ? 'Nothing matches.' : 'Nothing differs between these orgs.'}</Placeholder>
      ) : (
        <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}>
          <table style={{ minWidth: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: 12.5, lineHeight: 1.45 }}>
            <thead>
              <tr>
                <th style={head}>Record and field</th>
                {ready.map((x) => <th key={x.org.username} style={head}>{x.org.name}</th>)}
              </tr>
            </thead>
            {list.slice(0, max).map((r) => {
              const cells = r.cells.filter((c) => (onlyDiff ? c.differs : true));
              return (
                <tbody key={r.key}>
                  <tr>
                    <td style={{ ...cell, background: t.codeBg }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                        <input type="checkbox" aria-label={`Tick ${r.name}`} checked={picked.has(r.key)} onChange={() => setPicked((was) => { const next = new Set(was); if (!next.delete(r.key)) next.add(r.key); return next; })} style={{ width: 14, height: 14, margin: 0, flex: '0 0 auto', accentColor: t.accent }} />
                        {r.name}
                      </label>
                    </td>
                    {r.there.map((has, i) => <td key={i} style={{ ...cell, background: t.codeBg, color: has ? t.text2 : tone('red')[1], fontWeight: has ? 400 : 600 }}>{has ? '' : 'Not there'}</td>)}
                  </tr>
                  {cells.map((c) => (
                    <tr key={c.field.name}>
                      <td title={c.field.name} style={{ ...cell, paddingLeft: 32, color: t.text2 }}>{c.field.label}</td>
                      {c.values.map((v, i) => <td key={i} style={{ ...cell, background: c.differs && v !== null ? tone('amber')[0] : undefined, color: v ? t.text : t.text2 }}>{text(c, v)}</td>)}
                    </tr>
                  ))}
                </tbody>
              );
            })}
          </table>
          {list.length > max && <div style={{ padding: 12 }}><Hint>{list.length - max} more records. </Hint><button type="button" onClick={() => setMax(max + SHOWN)} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12.5 }}>Show more</button></div>}
        </div>
      )}
    </>
  );
}
