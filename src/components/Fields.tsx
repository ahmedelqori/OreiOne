// The Field Creator: many custom fields at once from a table that's typed, pasted
// from a spreadsheet or read from a CSV file, with who can see them.

import { ClipboardPaste, FileUp, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { apiName, canExternal, canRequire, canUnique, DETAILS, EMPTY_ROW, FIELD_TYPES, fieldBody, filled, HOLDERS, readRows, rowProblem, takesAccess, type FieldRow, type FieldType } from '../lib/fields';
import { queryAll } from '../lib/direct';
import { get, str } from '../lib/loyalty';
import { plural } from '../lib/orgs';
import type { ObjectInfo } from '../lib/soql';
import { errorText, type Org } from '../lib/types';
import { useRequest, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Hint, Note, ObjectPicker } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { cancelled, useSend } from './Direct';
import { Loading } from './OrgInfoParts';
import { NoConnection, PageShell, RunError, SHEETS, ToolButton } from './Page';
import { SearchField, Section } from './Panels';
import { cut } from './TaskParts';
import { fieldStyle, IconButton, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

interface Holder {
  id: string;
  name: string;
  profile: boolean;
}
type Access = 'read' | 'edit';
type Result = { state: 'making' | 'made' | 'failed'; why?: string };
type Line = FieldRow & { key: number };

let keys = 0;
const line = (r: FieldRow = EMPTY_ROW): Line => ({ ...r, key: ++keys });

export function FieldsView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Field Creator" org={null}>
        <NoConnection what="add fields to it" />
      </PageShell>
    );
  return <Creator key={active.username} visible={visible} org={active} />;
}

function Creator({ visible, org }: { visible: boolean; org: Org }) {
  const { act } = useStore();
  const { t, tone } = useUi();
  const [object, setObject] = useState<string | null>(null);
  const [info, setInfo] = useState<ObjectInfo | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [rows, setRows] = useState<Line[]>(() => [line(), line(), line()]);
  const [results, setResults] = useState<Record<number, Result>>({});
  const [pasting, setPasting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [holders, setHolders] = useState<Holder[] | null>(null);
  const [holdersError, setHoldersError] = useState('');
  const [find, setFind] = useState('');
  const [access, setAccess] = useState<Record<string, Access>>({});
  const [running, setRunning] = useState(false);
  /** Access that wasn't given, with why. */
  const [missed, setMissed] = useState<string[]>([]);
  const [send, dialog] = useSend(org, 'This adds fields to an object people work with.');
  const file = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    queryAll(org, HOLDERS)
      .then((r) => setHolders(r.map((x) => ({ id: str(x, 'Id'), name: x.IsOwnedByProfile ? str(x, 'Profile.Name') : str(x, 'Label'), profile: get(x, 'IsOwnedByProfile') === true })).sort((a, b) => Number(a.profile) - Number(b.profile) || a.name.localeCompare(b.name))))
      .catch((e) => setHoldersError(errorText(e)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const describe = (name: string) => {
    setError(null);
    return act.describeObject(org, name, false).then(setInfo).catch(setError);
  };
  const pickObject = (name: string) => {
    setObject(name);
    setInfo(null);
    setResults({});
    void describe(name);
  };

  useRequest('fields', (r) => {
    if (r.what !== 'newFields') return;
    pickObject(r.object);
    setRows(r.rows.map((x) => line(x)));
  });

  // Custom metadata types and events have no field access of their own.
  const hasAccess = !/__(mdt|e)$/.test(object ?? '');
  const waiting = rows.filter((r) => results[r.key]?.state !== 'made');
  const taken = useMemo(() => new Set((info?.fields ?? []).map((f) => f.name.toLowerCase())), [info]);
  const problems = useMemo(() => Object.fromEntries(waiting.map((r) => [r.key, rowProblem(r, waiting, taken)])), [rows, results, taken]); // eslint-disable-line react-hooks/exhaustive-deps
  const todo = filled(waiting) as Line[];
  const ready = todo.filter((r) => !problems[r.key]);
  const change = (key: number, patch: Partial<FieldRow>) => {
    setRows((was) => was.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setResults(({ [key]: _, ...rest }) => rest);
  };
  const take = (text: string) => {
    const r = readRows(text);
    setNote(r.problem ?? (r.rows.length ? null : 'No fields were in that.'));
    if (r.rows.length) setRows((was) => [...(filled(was) as Line[]), ...r.rows.map((x) => line(x))]);
  };

  const make = async () => {
    if (!object || !info || running) return;
    setRunning(true);
    setMissed([]);
    const made: Line[] = [];
    // One after another: Salesforce locks the object while it adds a field.
    for (const r of ready) {
      setResults((was) => ({ ...was, [r.key]: { state: 'making' } }));
      try {
        await send('POST', 'tooling/sobjects/CustomField', fieldBody(object, info.labelPlural || info.label || object, r));
        made.push(r);
        setResults((was) => ({ ...was, [r.key]: { state: 'made' } }));
      } catch (e) {
        if (cancelled(e)) {
          setResults(({ [r.key]: _, ...rest }) => rest);
          break;
        }
        setResults((was) => ({ ...was, [r.key]: { state: 'failed', why: errorText(e) } }));
      }
    }
    const no: string[] = [];
    if (hasAccess)
      for (const r of made.filter(takesAccess))
        for (const h of (holders ?? []).filter((x) => access[x.id])) {
          const edit = access[h.id] === 'edit' && r.type !== 'AutoNumber';
          try {
            await send('POST', 'sobjects/FieldPermissions', { ParentId: h.id, SobjectType: object, Field: `${object}.${apiName(r)}`, PermissionsRead: true, PermissionsEdit: edit });
          } catch (e) {
            no.push(`${r.label} for ${h.name}: ${errorText(e)}`);
          }
        }
    setMissed(no);
    if (made.length) {
      act.toast(`Made ${plural(made.length, 'field', 'fields')} on ${object}`);
      void describe(object);
    }
    setRunning(false);
  };

  const q = find.trim().toLowerCase();
  const given = Object.keys(access).length;
  const people = (holders ?? []).filter((h) => (q ? h.name.toLowerCase().includes(q) : true));
  const setFor = (id: string, a: Access) => setAccess(({ [id]: had, ...rest }) => (had === a ? rest : { ...rest, [id]: a }));
  const input: CSSProperties = { ...fieldStyle(t), width: '100%', minWidth: 0, fontSize: 12.5 };
  const box: CSSProperties = { width: 14, height: 14, margin: 0, justifySelf: 'center', accentColor: t.accent };
  const GRID = 'minmax(130px, 1.2fr) minmax(130px, 1.2fr) 148px minmax(130px, 1.3fr) 62px 50px 66px minmax(120px, 1.2fr) minmax(110px, 1fr) 28px';
  const noAccess = hasAccess && !given;
  return (
    <PageShell visible={visible} title="Field Creator" org={org} bare>
      <div style={SHEETS}>
        <div style={{ ...sheet(t), flex: '1 1 0' }}>
          <div style={{ position: 'relative', zIndex: 2, display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 8, padding: '12px 14px', borderBottom: `1px solid ${t.divider}` }}>
            <ObjectPicker org={org} value={object} onPick={pickObject} label="Object" allow={(n) => /(__c|__mdt|__e)$/.test(n) || !/(__|Share$|History$|Feed$|ChangeEvent$)/.test(n)} />
            <span style={{ flex: 1 }} />
            <ToolButton Icon={ClipboardPaste} onClick={() => setPasting(true)} disabled={running}>Paste rows</ToolButton>
            <ToolButton Icon={FileUp} onClick={() => file.current?.click()} disabled={running}>Read a CSV file</ToolButton>
            <input
              ref={file}
              type="file"
              accept=".csv,.tsv,.txt"
              aria-label="CSV file"
              tabIndex={-1}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f && f.size > 2_000_000) setNote('That file is too big for a list of fields.');
                else if (f) void f.text().then(take);
              }}
              style={{ display: 'none' }}
            />
          </div>
          <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}>
            <div role="table" aria-label="New fields" style={{ minWidth: 1130, padding: '0 14px 10px' }}>
              <div role="row" style={{ position: 'sticky', top: 0, zIndex: 1, display: 'grid', gridTemplateColumns: GRID, gap: 8, padding: '9px 0 7px', background: t.dlgBg, fontSize: 12, color: t.text2 }}>
                {['Label', 'API name', 'Type', 'Details', 'Required', 'Unique', 'External ID', 'Description', 'Help text', ''].map((h, i) => <span key={i} role="columnheader" style={{ textAlign: i > 3 && i < 7 ? 'center' : undefined, whiteSpace: 'nowrap' }}>{h}</span>)}
              </div>
              {rows.map((r, i) => {
                const got = results[r.key];
                const locked = running || got?.state === 'made';
                const say = got?.state === 'made' ? null : got?.why ?? problems[r.key];
                const text = (k: 'label' | 'name' | 'details' | 'description' | 'help', hint: string, off = false) => <input aria-label={`${k === 'name' ? 'API name' : k === 'help' ? 'Help text' : k} of row ${i + 1}`} value={r[k]} disabled={locked || off} onChange={(e) => change(r.key, { [k]: e.target.value })} placeholder={hint} title={r[k] || undefined} spellCheck={k === 'description' || k === 'help'} style={{ ...input, opacity: off ? 0.45 : 1 }} />;
                const check = (k: 'required' | 'unique' | 'externalId', can: boolean, name: string) => <input type="checkbox" aria-label={`Row ${i + 1} is ${name}`} checked={r[k]} disabled={locked || (!can && !r[k])} onChange={() => change(r.key, { [k]: !r[k] })} style={{ ...box, opacity: can || r[k] ? 1 : 0.3 }} />;
                return (
                  <div key={r.key} role="row" style={{ padding: '4px 0' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: GRID, alignItems: 'center', gap: 8 }}>
                      {text('label', i ? '' : 'Customer tier')}
                      {text('name', r.label ? apiName(r) : '')}
                      <select aria-label={`Type of row ${i + 1}`} value={r.type} disabled={locked} onChange={(e) => change(r.key, { type: e.target.value as FieldType, details: '' })} style={{ ...input, padding: '0 6px' }}>
                        {Object.entries(FIELD_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                      {text('details', DETAILS[r.type] ?? '', !(r.type in DETAILS))}
                      {check('required', canRequire(r.type), 'required')}
                      {check('unique', canUnique(r.type), 'unique')}
                      {check('externalId', canExternal(r.type), 'an external ID')}
                      {text('description', '')}
                      {text('help', '')}
                      {got?.state === 'making' ? <Spinner size={12} /> : <IconButton label={`Remove row ${i + 1}`} disabled={running} onClick={() => setRows((was) => (was.length > 1 ? was.filter((x) => x.key !== r.key) : [line()]))}><X size={13} strokeWidth={2} /></IconButton>}
                    </div>
                    {got?.state === 'made' && <div role="status" style={{ padding: '3px 0 0 2px', fontSize: 12, color: tone('green')[1] }}>Made {apiName(r)}</div>}
                    {say && <div role="alert" style={{ padding: '3px 0 0 2px', fontSize: 12, color: tone(got?.state === 'failed' ? 'red' : 'amber')[1] }}>{say}</div>}
                  </div>
                );
              })}
              <div style={{ display: 'flex', gap: 8, paddingTop: 8 }}>
                <ToolButton Icon={Plus} onClick={() => setRows((was) => [...was, line()])} disabled={running}>Add a row</ToolButton>
                {filled(rows).length > 0 && <ToolButton Icon={Trash2} onClick={() => { setRows([line(), line(), line()]); setResults({}); setMissed([]); setNote(null); }} disabled={running}>Start over</ToolButton>}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '11px 14px', borderTop: `1px solid ${t.divider}` }}>
            {error !== null && <RunError error={error} org={org} onRetry={() => object && void describe(object)} />}
            {note && <Note tone="amber">{note}</Note>}
            {missed.length > 0 && <Note tone="amber">The fields are there, but some access wasn’t given. {missed.slice(0, 3).join(' ')}{missed.length > 3 && ` And ${missed.length - 3} more.`}</Note>}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <PrimaryButton onClick={() => void make()} disabled={!info || !ready.length || running}>{running ? <><Spinner size={12} color="#fff" /> Working…</> : ready.length ? `Create ${plural(ready.length, 'field', 'fields')}` : 'Create fields'}</PrimaryButton>
              <Hint tone={object && noAccess && ready.length ? 'amber' : undefined}>
                {!object ? 'Pick the object they go on.' : !info ? (error ? '' : `Reading ${object}…`) : !todo.length ? 'Fill in a row, or paste some.' : todo.length > ready.length ? `${plural(todo.length - ready.length, 'row needs', 'rows need')} a fix first, and won’t be made.` : noAccess ? 'Nobody will see them until someone gets access, on the right.' : `They go straight to ${org.name}, not to page layouts.`}
              </Hint>
            </div>
          </div>
        </div>
        <div style={{ ...sheet(t), flex: '0 0 280px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12, borderBottom: `1px solid ${t.divider}` }}>
            <Section title="Who can see them" aside={given || undefined}>
              <Hint>{hasAccess ? 'Required and master-detail fields show to everyone, so these don’t apply to them.' : 'This kind of object has no field access to give.'}</Hint>
            </Section>
            {hasAccess && <SearchField value={find} onChange={setFind} placeholder="Find a permission set or profile" width="100%" />}
          </div>
          {hasAccess && (
            <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '2px 0 8px' }}>
              {holdersError ? <div style={{ padding: 12 }}><Note tone="amber">The permission sets couldn’t be read: {holdersError}</Note></div> : !holders ? <div style={{ padding: '6px 14px' }}><Loading>Reading permission sets…</Loading></div> : (
                people.map((h, i) => (
                  <div key={h.id}>
                    {people[i - 1]?.profile !== h.profile && (
                      <div style={{ display: 'flex', padding: '10px 14px 4px', fontSize: 12, color: t.text2 }}>
                        <span style={{ flex: 1, fontWeight: 600 }}>{h.profile ? 'Profiles' : 'Permission sets'}</span>
                        <span style={{ width: 40, textAlign: 'center' }}>Read</span>
                        <span style={{ width: 40, textAlign: 'center' }}>Edit</span>
                      </div>
                    )}
                    <div className="od-row" style={{ display: 'flex', alignItems: 'center', minHeight: 28, padding: '0 14px', fontSize: 12.5 }}>
                      <span title={h.name} style={{ ...cut, flex: 1 }}>{h.name}</span>
                      <span style={{ width: 40, display: 'grid' }}><input type="checkbox" aria-label={`${h.name} can read`} checked={!!access[h.id]} disabled={running} onChange={() => setFor(h.id, access[h.id] ?? 'read')} style={box} /></span>
                      <span style={{ width: 40, display: 'grid' }}><input type="checkbox" aria-label={`${h.name} can edit`} checked={access[h.id] === 'edit'} disabled={running} onChange={() => setFor(h.id, access[h.id] === 'edit' ? 'read' : 'edit')} style={box} /></span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
      {pasting && <PasteDialog onClose={() => setPasting(false)} onTake={(text) => { setPasting(false); take(text); }} />}
      {dialog}
    </PageShell>
  );
}

function PasteDialog({ onClose, onTake }: { onClose: () => void; onTake: (text: string) => void }) {
  const { t } = useUi();
  const [text, setText] = useState('');
  return (
    <Modal labelledBy="fields-paste" onClose={onClose} width={640}>
      <DialogTitle id="fields-paste" title="Paste rows" sub="Copy them in Excel, Numbers or Google Sheets, or paste CSV." onClose={onClose} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '0 24px' }}>
        <textarea autoFocus aria-label="Rows" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} placeholder={'Label\tType\tDetails\nCustomer tier\tPicklist\tGold; Silver; Bronze\nCredit limit\tCurrency\t16, 2'} style={{ ...fieldStyle(t), height: 190, padding: 10, fontFamily: t.mono, fontSize: 12, lineHeight: 1.5, resize: 'vertical' }} />
        <Hint>A first row with names can have Label, API Name, Type, Length, Values, Related To, Required, Unique, External ID, Description and Help Text, in any order. Without one, the columns are label, type, details, API name, description and help text. Types can be written as Setup shows them, like Number(16, 2) or Lookup(Account).</Hint>
      </div>
      <Footer>
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton onClick={() => onTake(text)} disabled={!text.trim()}>Add rows</PrimaryButton>
      </Footer>
    </Modal>
  );
}
