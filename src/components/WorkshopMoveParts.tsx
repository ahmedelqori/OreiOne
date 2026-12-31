// What the Move tab of the Journey Workshop shows: the table of what will happen with a choice
// per line, the values that are other ones in each business unit, the requests in plain words,
// and the ways to walk through a journey for the first test person.

import { ClipboardPaste, Copy, FileSpreadsheet, Plus } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { Journey } from '../lib/journey-model';
import { KINDS, ORDER, PICKS, targetKey, valuesFromCells, valuesToCells, walksOf, type Ask, type Kind, type Line, type MadeParts, type Needs, type Part, type Pick, type Plan, type State, type Target, type Values } from '../lib/journey-move';
import { bodyOf, stepsOf, type Step } from '../lib/journey-move-run';
import type { McAccount } from '../lib/marketing';
import { plural, type ToneKey } from '../lib/orgs';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Hint, Labeled } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { ErrorAlert, ToolButton, useCopy, useTableExport } from './Page';
import { Badge, Select } from './Panels';
import { fieldStyle, PrimaryButton, SecondaryButton } from './ui';

const STATES: Record<State, { word: string; tone: ToneKey }> = {
  missing: { word: 'Not there', tone: 'amber' },
  same: { word: 'The same', tone: 'green' },
  different: { word: 'Different', tone: 'amber' },
  fresh: { word: 'A new one each time', tone: 'gray' },
  unknown: { word: 'Couldn’t be read', tone: 'red' },
  note: { word: 'To look at', tone: 'gray' },
  made: { word: 'Made just now', tone: 'green' },
};
/** Rows of a group shown before asking for the rest. */
const FIRST = 25;

/** A heading that opens and closes, with what's in it said on its right. */
export function Group({ title, aside, open, tone, children }: { title: string; aside?: ReactNode; open?: boolean; tone?: 'amber' | 'red'; children: ReactNode }) {
  const { t, tone: toneOf } = useUi();
  const [on, setOn] = useState(!!open);
  return (
    <details open={on} onToggle={(e) => setOn(e.currentTarget.open)} style={{ borderBottom: `1px solid ${t.divider}` }}>
      <summary style={{ padding: '8px 0', fontSize: 13, cursor: 'pointer' }}>
        <strong style={{ fontWeight: 600 }}>{title}</strong>
        {aside && <span style={{ marginLeft: 8, fontSize: 12, color: tone ? toneOf(tone)[1] : t.text2 }}>{aside}</span>}
      </summary>
      {on && <div style={{ padding: '0 0 10px 14px' }}>{children}</div>}
    </details>
  );
}

/** The first rows of a long list, and a button for the rest. */
export function Capped<T>({ items, first = FIRST, children }: { items: readonly T[]; first?: number; children: (item: T, i: number) => ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, first);
  return (
    <>
      {shown.map(children)}
      {shown.length < items.length && <SecondaryButton onClick={() => setAll(true)} style={{ height: 26, marginTop: 8, fontSize: 12.5 }}>Show all {items.length.toLocaleString()}</SecondaryButton>}
    </>
  );
}

const usedIn = (p: Part) => (p.used.length > 3 ? `Used by ${p.used.slice(0, 2).join(', ')} and ${p.used.length - 2} more` : p.used.length ? `Used by ${p.used.join(', ')}` : '');

/** Everything the journeys need, by kind, before it's known where they go. */
export function NeedsList({ needs }: { needs: Needs }) {
  const { t } = useUi();
  return (
    <div>
      {ORDER.map((kind) => [kind, needs.parts.filter((p) => p.kind === kind)] as const).filter(([, all]) => all.length).map(([kind, all]) => (
        <Group key={kind} title={all.length === 1 ? KINDS[kind].one : KINDS[kind].many} aside={all.length === 1 ? all[0].name : all.length.toLocaleString()}>
          <Capped items={all}>
            {(p) => (
              <div key={p.id} style={{ padding: '4px 0', fontSize: 12.5, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
                {p.name} <span style={{ color: t.text2 }}>{[p.why, usedIn(p)].filter(Boolean).join(' ')}</span>
              </div>
            )}
          </Capped>
        </Group>
      ))}
    </div>
  );
}

function LineRow({ line, onPick, busy }: { line: Line; onPick: (p: Pick) => void; busy: boolean }) {
  const { t, tone } = useUi();
  const { part } = line;
  const state = STATES[line.state];
  // The event of a wait gets a name nobody looks for.
  const name = part.kind === 'listener' ? part.name : line.name || part.name;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '4px 16px', padding: '7px 0', borderTop: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.45, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 500 }}>{name}</div>
        {name !== part.name && <div style={{ color: t.text2 }}>Now {part.name}</div>}
        {part.used.length > 0 && !(part.used.length === 1 && part.used[0] === name) && <div style={{ fontSize: 12, color: t.text2 }} title={part.used.join('\n')}>{usedIn(part)}</div>}
      </div>
      <div style={{ minWidth: 0 }}>
        <Badge tone={state.tone}>{state.word}</Badge>
        {line.notes.map((n, i) => <div key={i} style={{ color: t.text2 }}>{n}</div>)}
        {line.red.map((n, i) => <div key={`r${i}`} style={{ color: tone('red')[1] }}>{n}</div>)}
        {line.amber.map((n, i) => <div key={`a${i}`} style={{ color: tone('amber')[1] }}>{n}</div>)}
      </div>
      <div style={{ minWidth: 0 }}>
        {line.picks.length > 1 ? <div inert={busy || undefined}><Select plain label={`What to do with ${line.name}`} value={line.pick} onChange={onPick} options={line.picks.map((p) => ({ value: p, label: PICKS[p] }))} /></div> : line.pick !== 'none' && <div style={{ fontWeight: 500 }}>{PICKS[line.pick]}</div>}
        {line.why && <div style={{ color: t.text2 }}>{line.why}</div>}
      </div>
    </div>
  );
}

/** What a group comes down to: "3 to create, 2 there". */
function groupWords(lines: Line[]): string {
  const n = new Map<string, number>();
  const add = (w: string) => n.set(w, (n.get(w) ?? 0) + 1);
  for (const l of lines) add(l.red.length ? 'can’t go on' : l.state === 'made' ? 'made' : l.state === 'fresh' ? 'new' : l.pick === 'none' ? 'to look at' : { create: 'to create', use: 'to use as it is there', update: 'to update', add: 'to add columns to', version: 'to get a new draft version', draft: 'to change its draft', skip: 'left out' }[l.pick]);
  return [...n].map(([w, k]) => `${k.toLocaleString()} ${w}`).join(', ');
}

export function PlanTable({ plan, onPick, busy }: { plan: Plan; onPick: (id: string, p: Pick) => void; busy: boolean }) {
  return (
    <div>
      {ORDER.map((kind: Kind) => [kind, plan.lines.filter((l) => l.part.kind === kind)] as const).filter(([, all]) => all.length).map(([kind, all]) => {
        const red = all.some((l) => l.red.length);
        const amber = all.some((l) => l.amber.length);
        // Something there that isn't what was meant: the person should see how, and decide.
        const odd = all.some((l) => l.state === 'different' && l.amber.length);
        // What needs an eye comes first.
        const sorted = red || amber ? [...all].sort((a, b) => Number(b.red.length > 0) - Number(a.red.length > 0) || Number(b.amber.length > 0) - Number(a.amber.length > 0)) : all;
        return (
          <Group key={`${kind} ${red || odd}`} title={KINDS[kind].many} aside={groupWords(all)} tone={red ? 'red' : amber ? 'amber' : undefined} open={red || odd || kind === 'journey' || (all.length <= 4 && kind !== 'link' && kind !== 'picture')}>
            <Capped items={sorted}>{(l) => <LineRow key={l.part.id} line={l} busy={busy} onPick={(p) => onPick(l.part.id, p)} />}</Capped>
          </Group>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

export interface Column {
  target: Target;
  values: Values;
  /** What's planned there: it has the names that nobody typed. */
  plan: Plan | null;
}
export function ValuesTable({ asks, columns, onChange, busy }: { asks: Ask[]; columns: Column[]; onChange: (target: string, patch: Values) => void; busy: boolean }) {
  const { t, tone } = useUi();
  const copy = useCopy();
  const [find, setFind] = useState('');
  const [pasting, setPasting] = useState(false);
  const texts = [...new Set(columns.flatMap((c) => Object.keys(c.values).filter((k) => k.startsWith('text:') && k.length > 5)))].map((key): Ask => ({ key, kind: 'text', label: 'A text, wherever it stands', was: key.slice(5), need: false, used: 0 }));
  const need = asks.filter((a) => a.need);
  /** The name it gets there when nobody types one. */
  const planned = (c: Column, a: Ask) => (a.kind === 'name' && c.plan?.lines.find((l) => `name:${l.part.kind}:${l.part.key}` === a.key)?.name) || a.was;
  const set = (a: Ask) => columns.some((c) => c.values[a.key] || planned(c, a) !== a.was);
  const main = [...need, ...asks.filter((a) => !a.need && a.kind !== 'name' && a.kind !== 'link'), ...texts];
  const rest = asks.filter((a) => !main.includes(a));
  const grid = { display: 'grid', gridTemplateColumns: `minmax(130px, 1.2fr) repeat(${columns.length}, minmax(130px, 1fr))`, gap: '6px 12px', alignItems: 'start', minWidth: 130 * (columns.length + 1) + 12 * columns.length } as const;
  const row = (a: Ask) => (
    <div key={a.key} style={{ ...grid, padding: '5px 0' }}>
      <div style={{ minWidth: 0, fontSize: 12.5, lineHeight: 1.4, overflowWrap: 'anywhere' }}>
        {a.label}
        <div style={{ fontSize: 12, color: t.text2 }}>{a.kind === 'text' ? <>Now “{a.was}”</> : <>Now {a.was || 'nothing'}</>}{a.used > 1 && ` · ${a.used} places`}</div>
      </div>
      {columns.map((c) => {
        const id = targetKey(c.target);
        const v = c.values[a.key] ?? '';
        return <input key={id} aria-label={`${a.label} ${a.was} in ${id}`} value={v} onChange={(e) => onChange(id, { [a.key]: e.target.value })} disabled={busy} spellCheck={false} autoComplete="off" placeholder={a.need ? 'Needed' : planned(c, a) !== a.was ? planned(c, a) : 'Stays the same'} style={{ ...fieldStyle(t), width: '100%', minWidth: 0, fontSize: 12.5, ...(a.need && !v ? { border: `1px solid ${tone('amber')[1]}` } : {}) }} />;
      })}
    </div>
  );
  const addText = () => {
    if (!find.trim()) return;
    for (const c of columns) onChange(targetKey(c.target), { [`text:${find.trim()}`]: c.values[`text:${find.trim()}`] ?? '' });
    setFind('');
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ overflowX: 'auto' }}>
        {columns.length > 1 && <div style={{ ...grid, padding: '2px 0 4px', fontSize: 12, fontWeight: 600, color: t.text2 }}><span />{columns.map((c) => <span key={targetKey(c.target)} style={{ overflowWrap: 'anywhere' }}>{targetKey(c.target)}</span>)}</div>}
        {main.map(row)}
        {rest.length > 0 && <Group title="Names and links" aside={`${rest.length.toLocaleString()}${rest.some(set) ? `, ${rest.filter(set).length} with another value` : ', all stay the same'}`}><Capped items={rest}>{(a) => row(a)}</Capped></Group>}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          addText();
        }}
        style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}
      >
        <input aria-label="A text to replace" value={find} onChange={(e) => setFind(e.target.value)} disabled={busy} spellCheck={false} placeholder="A text to replace, like a brand’s name" style={{ ...fieldStyle(t), flex: '0 1 250px', minWidth: 0, fontSize: 12.5 }} />
        <ToolButton Icon={Plus} onClick={addText} disabled={busy || !find.trim()}>Add</ToolButton>
        <span style={{ flex: 1 }} />
        <ToolButton Icon={Copy} onClick={() => copy(valuesToCells([...main, ...rest], columns), 'the values for Excel')}>Copy for Excel</ToolButton>
        <ToolButton Icon={ClipboardPaste} onClick={() => setPasting(true)} disabled={busy}>Paste from Excel…</ToolButton>
      </form>
      <Hint>Remembered on this Mac for this pair. A text is replaced in names, messages and what the journey writes. Capital letters count. Code in a message stays as it is.</Hint>
      {pasting && <PasteValues asks={[...main, ...rest]} targets={columns.map((c) => c.target)} onClose={() => setPasting(false)} onDone={(all) => { for (const [k, v] of Object.entries(all)) onChange(k, v); setPasting(false); }} />}
    </div>
  );
}

function PasteValues({ asks, targets, onDone, onClose }: { asks: Ask[]; targets: Target[]; onDone: (all: Record<string, Values>) => void; onClose: () => void }) {
  const { t } = useUi();
  const [words, setWords] = useState('');
  const got = useMemo(() => {
    if (!words.trim()) return null;
    try {
      return { ...valuesFromCells(words, asks, targets), error: '' };
    } catch (e) {
      return { values: {}, filled: 0, unknown: [], error: errorText(e) };
    }
  }, [words, asks, targets]);
  return (
    <Modal labelledBy="move-paste" onClose={onClose}>
      <DialogTitle id="move-paste" title="Paste values from Excel" sub="Copy the table from here first, fill it in Excel, then paste it back with its first row. An empty cell changes nothing." onClose={onClose} />
      <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Labeled label="The cells"><textarea value={words} onChange={(e) => setWords(e.target.value)} rows={8} spellCheck={false} style={{ ...fieldStyle(t), height: 'auto', width: '100%', padding: 8, fontSize: 12, resize: 'vertical', whiteSpace: 'pre', overflowX: 'auto' }} /></Labeled>
        {got?.error && <ErrorAlert>{got.error}</ErrorAlert>}
        {got && !got.error && <Hint tone={got.unknown.length ? 'amber' : undefined}>{plural(got.filled, 'value', 'values')} found.{got.unknown.length > 0 && ` Not known here: ${got.unknown.slice(0, 5).join(', ')}.`}</Hint>}
      </div>
      <Footer>
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton disabled={!got?.filled} onClick={() => got && onDone(got.values)}>Fill in {got?.filled ? plural(got.filled, 'value', 'values') : ''}</PrimaryButton>
      </Footer>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// The requests, before they're sent
// ---------------------------------------------------------------------------

export function DryRun({ needs, plan, made }: { needs: Needs; plan: Plan; made: MadeParts }) {
  const steps = useMemo(() => stepsOf(needs, plan).filter((x) => !made[x.id]), [needs, plan, made]);
  const gets = plan.lines.length;
  return (
    <Group title="Every change, in order" aside={steps.length ? plural(steps.length, 'request', 'requests') : 'Nothing to send'}>
      <Hint>These are sent one after the other, each after a look whether it’s there. {plural(gets, 'thing was', 'things were')} looked at for it. IDs that Marketing Cloud gives later are made up here.</Hint>
      <ol style={{ margin: '8px 0 0', paddingLeft: 26, fontSize: 12.5, lineHeight: 1.5 }}><Capped items={steps} first={40}>{(x) => <Request key={`${x.id} ${x.act}`} step={x} needs={needs} plan={plan} made={made} />}</Capped></ol>
    </Group>
  );
}
function Request({ step, needs, plan, made }: { step: Step; needs: Needs; plan: Plan; made: MadeParts }) {
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  const body = useMemo(() => {
    if (!open) return '';
    try {
      const all = JSON.stringify(bodyOf(step, needs, plan, made, null), null, 2);
      return all.length > 20_000 ? `${all.slice(0, 20_000)}\n… and ${(all.length - 20_000).toLocaleString()} more characters` : all;
    } catch (e) {
      return errorText(e);
    }
  }, [open, step, needs, plan, made]);
  return (
    <li style={{ overflowWrap: 'anywhere' }}>
      {step.words}{' '}
      <button type="button" className="od-idlink" aria-expanded={open} onClick={() => setOpen(!open)} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12 }}>{open ? 'Hide' : 'What’s sent'}</button>
      {open && <pre style={{ margin: '4px 0 8px', padding: 8, maxHeight: 260, overflow: 'auto', borderRadius: t.rowRadius, background: t.codeBg, fontSize: 11.5, lineHeight: 1.45, userSelect: 'text', WebkitUserSelect: 'text' }}>{body}</pre>}
    </li>
  );
}

// ---------------------------------------------------------------------------
// For the first test person
// ---------------------------------------------------------------------------

export function WalkList({ journeys }: { journeys: Journey[] }) {
  const { t } = useUi();
  const table = useTableExport(() => {});
  const walks = useMemo(() => journeys.flatMap((j) => walksOf(j).map((w) => ({ j: j.name, ...w }))), [journeys]);
  if (!walks.length) return null;
  const save = () => void table.save('excel', 'Test list', ['Try', 'Journey', 'What the person is or answers', 'Messages they get', 'Done'], walks.map((w, i) => [i + 1, w.j, w.does.map((d) => `${d.step}: ${d.way}`).join('\n'), w.gets.join('\n'), '']));
  return (
    <Group title="For the first test person" aside={`${plural(walks.length, 'try passes', 'tries pass')} every branch once`}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <ToolButton Icon={FileSpreadsheet} onClick={save}>Save for Excel</ToolButton>
        <Hint>Each line is one time through the journey: who the person has to be, and what they answer.</Hint>
      </div>
      <Capped items={walks} first={8}>
        {(w, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: '34px minmax(0, 1fr)', padding: '6px 0', borderTop: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
            <span style={{ color: t.text2 }}>{i + 1}</span>
            <div>
              {w.does.map((d) => `${d.step}: ${d.way}`).join(' → ') || 'Straight through'}
              <div style={{ color: t.text2 }}>{w.gets.length ? `Gets ${w.gets.join(', ')}` : 'Gets no message'}</div>
            </div>
          </div>
        )}
      </Capped>
    </Group>
  );
}

// ---------------------------------------------------------------------------
// The second question
// ---------------------------------------------------------------------------

/** Marketing Cloud doesn't say which business unit is for tests, so each counts as the real one until the person says otherwise. */
export function ByName({ account, onYes, onNo }: { account: McAccount; onYes: () => void; onNo: () => void }) {
  const { t } = useUi();
  const [name, setName] = useState('');
  const right = name.trim() === account.name;
  return (
    <Modal labelledBy="move-name" onClose={onNo}>
      <DialogTitle id="move-name" title="Is this the right business unit?" sub={<>Real customers may be in <strong style={{ color: t.text }}>{account.name}</strong>, business unit <strong style={{ color: t.text }}>{account.mid}</strong>.</>} onClose={onNo} />
      <form
        id="move-name-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (right) onYes();
        }}
        style={{ padding: '0 24px' }}
      >
        <Labeled label={`Type ${account.name} to go on`}><input autoFocus value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" spellCheck={false} style={{ ...fieldStyle(t), width: '100%' }} /></Labeled>
      </form>
      <Footer>
        <SecondaryButton onClick={onNo}>Cancel</SecondaryButton>
        <PrimaryButton type="submit" form="move-name-form" disabled={!right}>Start the move</PrimaryButton>
      </Footer>
    </Modal>
  );
}
