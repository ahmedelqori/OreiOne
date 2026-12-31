// The Custom Metadata page's grid: one row a record, one column a field, each
// cell edited in place. Nothing it does reaches the org.

import { ArrowDown, ArrowUp, Copy, Eye, Lock, Trash2, Undo2 } from 'lucide-react';
import { useState, type CSSProperties, type KeyboardEvent } from 'react';
import { HIDDEN, keyHead, localTime, problemOf, rowLocked, shown, type ConfigField, type ConfigRow, type ConfigShape, type Draft } from '../lib/configs';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Hint } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { cut } from './TaskParts';
import { fieldStyle, IconButton, PrimaryButton, SecondaryButton } from './ui';

/** The most the first column takes. It stays in place, so scrolling keeps cells clear of it. */
export const NAME_WIDTH = 260;

/** `field` is null for the record's name. */
export type GridSort = { field: string | null; down: boolean };

export function ConfigGrid({ shape, rows, draft, columns, open, onOpen, sort, onSort, picked, onPick, onCell, onName, onDuplicate, onGone, refs }: {
  shape: ConfigShape;
  rows: ConfigRow[];
  draft: Draft;
  columns: ConfigField[];
  /** Fields whose hidden values show. */
  open: ReadonlySet<string>;
  onOpen: (field: string) => void;
  sort: GridSort;
  onSort: (s: GridSort) => void;
  picked: ReadonlySet<string>;
  onPick: (ids: string[], on: boolean) => void;
  onCell: (row: ConfigRow, f: ConfigField, text: string) => void;
  onName: (row: ConfigRow, name: string) => void;
  onDuplicate: (row: ConfigRow) => void;
  onGone: (row: ConfigRow) => void;
  /** Names to offer for a relationship field. */
  refs: (f: ConfigField) => string[];
}) {
  const { t, tone } = useUi();
  const [at, setAt] = useState<{ row: string; field: string } | null>(null);
  const free = rows.filter((r) => !rowLocked(shape, r));
  const head: CSSProperties = { position: 'sticky', top: 0, zIndex: 1, padding: 0, background: t.dlgBg, borderBottom: `1px solid ${t.divider}`, textAlign: 'left', fontWeight: 600, fontSize: 12, whiteSpace: 'nowrap' };
  const first: CSSProperties = { position: 'sticky', left: 0, background: t.dlgBg, borderRight: `1px solid ${t.divider}` };
  const cell: CSSProperties = { height: 30, maxWidth: 260, padding: 0, borderBottom: `1px solid ${t.divider}` };
  const box: CSSProperties = { width: 14, height: 14, margin: 0, flex: '0 0 auto', accentColor: t.accent };

  const heading = (label: string, tip: string, field: string | null) => {
    const on = sort.field === field;
    const Arrow = sort.down ? ArrowDown : ArrowUp;
    return (
      <button type="button" title={tip} onClick={() => onSort({ field, down: on && !sort.down })} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 30, padding: '0 8px', border: 0, background: 'transparent', color: on ? t.text : t.text2, font: 'inherit' }}>
        {label}
        {on && <Arrow size={11} strokeWidth={2.4} aria-hidden />}
      </button>
    );
  };
  const sorted = (field: string | null) => (sort.field === field ? (sort.down ? 'descending' : 'ascending') : 'none');

  return (
    <table style={{ borderCollapse: 'separate', borderSpacing: 0, fontSize: 12.5 }}>
      <thead>
        <tr>
          <th aria-sort={sorted(null)} style={{ ...head, ...first, zIndex: 2 }}>
            <span style={{ display: 'flex', alignItems: 'center', paddingLeft: 12 }}>
              {!shape.locked && <input type="checkbox" aria-label="Tick every record shown" checked={free.length > 0 && free.every((r) => picked.has(r.id))} onChange={(e) => onPick(free.map((r) => r.id), e.target.checked)} style={box} />}
              {heading(keyHead(shape), shape.kind === 'metadata' ? 'DeveloperName' : shape.kind === 'list' ? 'Name' : 'SetupOwnerId', null)}
            </span>
          </th>
          {columns.map((f) => (
            <th key={f.name} aria-sort={sorted(f.name)} style={head}>
              {heading(`${f.label}${f.required ? ' *' : ''}`, `${f.name}${f.required ? ', required' : ''}${f.help ? `\n${f.help}` : ''}`, f.name)}
              {f.secret && !open.has(f.name) && (
                <IconButton label={`Show ${f.label}`} onClick={() => onOpen(f.name)} style={{ width: 22, height: 22, verticalAlign: 'middle' }}><Eye size={12} strokeWidth={2} /></IconButton>
              )}
            </th>
          ))}
          <th style={{ ...head, right: 0, zIndex: 2 }} aria-label="Duplicate or delete" />
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const isNew = draft.added.some((x) => x.id === r.id);
          const gone = draft.gone.includes(r.id);
          const locked = rowLocked(shape, r);
          const edits = draft.edits[r.id];
          return (
            <tr key={r.id} className="od-row">
              <td style={{ ...cell, ...first, zIndex: 1, maxWidth: NAME_WIDTH }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 8px 0 12px' }}>
                  {!shape.locked && <input type="checkbox" aria-label={`Tick ${r.name || 'the new record'}`} checked={picked.has(r.id)} disabled={!!locked} onChange={(e) => onPick([r.id], e.target.checked)} style={box} />}
                  {isNew && !r.owner ? (
                    <input aria-label={r.name ? `Name of ${r.name}` : 'Name of the new record'} value={r.name} onChange={(e) => onName(r, e.target.value)} placeholder={shape.kind === 'metadata' ? 'API_name' : 'Name'} spellCheck={false} style={{ ...fieldStyle(t), width: 140, height: 24, fontSize: 12.5 }} />
                  ) : (
                    <span title={r.name} style={{ ...cut, fontWeight: 600, textDecoration: gone ? 'line-through' : undefined, color: gone ? t.text2 : t.text }}>{r.name}</span>
                  )}
                  {locked && !shape.locked && <span title={locked} style={{ display: 'inline-flex', color: t.text2 }}><Lock size={12} strokeWidth={2} aria-label="Can’t be changed" /></span>}
                  {(isNew || gone) && <span style={{ flex: '0 0 auto', fontSize: 11.5, fontWeight: 600, color: tone(gone ? 'red' : 'green')[1] }}>{gone ? 'To delete' : 'New'}</span>}
                </span>
              </td>
              {columns.map((f) => {
                const v = edits?.[f.name] ?? r.values[f.name] ?? '';
                const changed = !!edits && f.name in edits;
                const problem = changed || isNew ? problemOf(f, v) : null;
                const off = !!locked || gone || !f.editable;
                const label = `${f.label} of ${r.name || 'the new record'}`;
                const back = changed ? tone('amber')[0] : undefined;
                if (f.kind === 'checkbox')
                  return (
                    <td key={f.name} style={{ ...cell, background: back }}>
                      <input type="checkbox" aria-label={label} checked={v === 'true'} disabled={off} onChange={(e) => onCell(r, f, String(e.target.checked))} style={{ ...box, display: 'block', marginLeft: 8 }} />
                    </td>
                  );
                const hidden = f.secret && !open.has(f.name) && v !== '';
                const here = at?.row === r.id && at.field === f.name;
                const close = () => setAt((x) => (x?.row === r.id && x.field === f.name ? null : x));
                const long = f.kind === 'long' || f.length > 255;
                return (
                  <td key={f.name} style={{ ...cell, background: back, boxShadow: problem ? `inset 0 0 0 1px ${tone('red')[2]}` : undefined }}>
                    {here && !long ? (
                      <Editor f={f} value={v} label={label} options={refs(f)} onDone={(text) => { close(); if (text !== null) onCell(r, f, text); }} />
                    ) : (
                      <button type="button" aria-label={label} title={problem ?? (hidden ? 'Hidden: it looks like a key or a password. Click to show this column' : shown(f, v) || undefined)} onClick={() => (hidden ? onOpen(f.name) : (!off || long) && setAt({ row: r.id, field: f.name }))} style={{ ...cut, display: 'block', width: '100%', minWidth: 60, height: 29, padding: '0 8px', border: 0, background: 'transparent', color: hidden || off ? t.text2 : t.text, font: 'inherit', textAlign: f.kind === 'number' ? 'right' : 'left', textDecoration: gone ? 'line-through' : undefined, cursor: off && !hidden && !long ? 'default' : 'text', fontVariantNumeric: 'tabular-nums' }}>
                        {hidden ? HIDDEN : shown(f, v)}
                      </button>
                    )}
                    {here && long && <LongDialog f={f} name={r.name} value={v} off={off} onDone={(text) => { close(); if (text !== null) onCell(r, f, text); }} />}
                  </td>
                );
              })}
              <td style={{ ...cell, position: 'sticky', right: 0, zIndex: 1, background: t.dlgBg, whiteSpace: 'nowrap', padding: '0 6px' }}>
                {!shape.locked && !gone && <IconButton label={`Duplicate ${r.name}`} onClick={() => onDuplicate(r)} style={{ width: 24, height: 24 }}><Copy size={12} strokeWidth={2} /></IconButton>}
                {!locked && <IconButton label={`${gone ? 'Keep' : isNew ? 'Remove' : 'Delete'} ${r.name}`} onClick={() => onGone(r)} style={{ width: 24, height: 24 }}>{gone ? <Undo2 size={12} strokeWidth={2} /> : <Trash2 size={12} strokeWidth={2} />}</IconButton>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Return or leaving the cell keeps what's typed; Escape doesn't. */
function Editor({ f, value, label, options, onDone }: { f: ConfigField; value: string; label: string; options: string[]; onDone: (text: string | null) => void }) {
  const { t } = useUi();
  const [text, setText] = useState(f.kind === 'datetime' && value ? localTime(value) || value : value);
  // What the box shows has no seconds, so leaving it alone must not drop them.
  const [first] = useState(text);
  const done = () => onDone(text === first ? null : text);
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Enter') done();
    if (e.key === 'Escape') {
      e.stopPropagation();
      onDone(null);
    }
  };
  const style: CSSProperties = { ...fieldStyle(t), width: '100%', minWidth: 140, height: 29, borderRadius: 0, fontSize: 12.5 };
  if (f.kind === 'picklist')
    return (
      <select autoFocus aria-label={label} value={text} onChange={(e) => onDone(e.target.value)} onBlur={() => onDone(null)} onKeyDown={keys} style={{ ...style, padding: '0 6px' }}>
        <option value="">Empty</option>
        {text && !f.options.some((o) => o.value === text) && <option value={text}>{text}</option>}
        {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  const list = options.length ? `refs-${f.name}` : undefined;
  return (
    <>
      <input autoFocus aria-label={label} list={list} type={f.kind === 'date' ? 'date' : f.kind === 'datetime' ? 'datetime-local' : 'text'} value={text} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={keys} spellCheck={false} placeholder={f.ref ? 'API name' : undefined} style={style} />
      {list && <datalist id={list}>{options.map((o) => <option key={o} value={o} />)}</datalist>}
    </>
  );
}

function LongDialog({ f, name, value, off, onDone }: { f: ConfigField; name: string; value: string; off: boolean; onDone: (text: string | null) => void }) {
  const { t } = useUi();
  const [text, setText] = useState(value);
  return (
    <Modal labelledBy="config-long" onClose={() => onDone(null)} width={640}>
      <DialogTitle id="config-long" title={f.label} sub={name} onClose={() => onDone(null)} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '0 24px' }}>
        <textarea autoFocus aria-label={f.label} value={text} readOnly={off} onChange={(e) => setText(e.target.value)} spellCheck={false} style={{ ...fieldStyle(t), height: 260, padding: 10, fontSize: 12.5, lineHeight: 1.5, resize: 'vertical' }} />
        {f.length > 0 && <Hint tone={text.length > f.length ? 'red' : undefined}>{text.length.toLocaleString()} of {f.length.toLocaleString()} characters</Hint>}
      </div>
      <Footer>
        <SecondaryButton onClick={() => onDone(null)}>{off ? 'Close' : 'Cancel'}</SecondaryButton>
        {!off && <PrimaryButton onClick={() => onDone(text)}>Keep this</PrimaryButton>}
      </Footer>
    </Modal>
  );
}
