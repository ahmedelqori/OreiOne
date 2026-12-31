// The Access tab of a user: pick an object, a field, a record, a tab, an app or something with its own grant, and see
// whether this person can use it, what gives it, what's missing and where to add it. It only reads. The rules are in
// lib/access-check.ts, the reading in lib/access-load.ts.

import { Check, CircleHelp, Minus, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { findThings, headline, holderText, KINDS, needText, reasons, recordIdIn, rightWord, sharingWord, unknown, whereInSet, type Kind, type Line, type Need, type Person, type Suggestion, type Suggestions, type Thing } from '../lib/access-check';
import { readList, readPerson, readRecord, readSuggestions, readThing, type Answer, type Problem } from '../lib/access-load';
import { accessPicture } from '../lib/access-picture';
import type { Org } from '../lib/types';
import type { UserDetail } from '../lib/users';
import { useUi } from '../theme/theme';
import { Note } from './Dialogs';
import { RunError, Working } from './Page';
import { Badge, Section, Select } from './Panels';
import { PictureButton } from './Picture';
import { IconButton, SecondaryButton, Spinner, fieldStyle, srOnly } from './ui';

/** What the person asked about. The page keeps it, so the same question goes on to the next user picked. */
export interface Ask {
  kind: Kind;
  /** The object of a field. */
  object: Thing | null;
  thing: Thing | null;
  /** The record ID or link, as pasted. */
  record: string;
}
export const NO_ASK: Ask = { kind: 'object', object: null, thing: null, record: '' };

/** Each org's lists, read once a session. A failed one is read again. */
const lists = new Map<string, Promise<Thing[]>>();
export function listOf(org: Org, kind: Exclude<Kind, 'record'>, object: Thing | null): Promise<Thing[]> {
  const key = `${org.username}\u0000${kind}\u0000${kind === 'field' ? object?.name : ''}`;
  let list = lists.get(key);
  if (!list) {
    list = readList(org, kind, object);
    lists.set(key, list);
    list.catch(() => lists.delete(key));
  }
  return list;
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** A box that suggests from one of the org's lists as you type. */
export function ThingPicker<T extends { key: string; name: string; label: string } = Thing>({ org, kind, object = null, read, value, label, onPick }: { org: Org; kind: Exclude<Kind, 'record'> | 'system'; object?: Thing | null; /** Reads the list, for a kind that isn’t one of the Access tab’s. */ read?: () => Promise<T[]>; value: T | null; label: string; onPick: (x: T) => void }) {
  const { t } = useUi();
  const [list, setList] = useState<T[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [text, setText] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const [tries, setTries] = useState(0);
  const box = useRef<HTMLDivElement | null>(null);
  const id = `od-access-${kind}`;
  const open = text !== null;
  const shown = open && list ? findThings(list, text) : [];

  useEffect(() => {
    let live = true;
    setError(null);
    (read ? read() : (listOf(org, kind as Exclude<Kind, 'record'>, object) as Promise<unknown> as Promise<T[]>)).then(
      (l) => live && setList(l),
      (e) => live && setError(e),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tries]);
  useEffect(() => box.current?.querySelector(`[data-i="${cursor}"]`)?.scrollIntoView({ block: 'nearest' }), [cursor]);

  const pick = (x: T | undefined) => {
    if (!x) return;
    setText(null);
    onPick(x);
  };
  if (error !== null) return <RunError error={error} org={org} onRetry={() => setTries((n) => n + 1)} />;
  return (
    <div style={{ position: 'relative', flex: '1 1 220px', minWidth: 0, maxWidth: 380 }}>
      <input
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={shown[cursor] ? `${id}-${cursor}` : undefined}
        value={text ?? value?.label ?? ''}
        placeholder={label}
        title={value ? `${value.label} (${value.name})` : undefined}
        spellCheck={false}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        onFocus={(e) => {
          setText('');
          setCursor(0);
          e.target.select();
        }}
        onClick={() => text === null && setText('')}
        onBlur={() => setText(null)}
        onChange={(e) => {
          setText(e.target.value);
          setCursor(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!open) setText('');
            else setCursor((c) => Math.max(0, Math.min(shown.length - 1, c + (e.key === 'ArrowDown' ? 1 : -1))));
          } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) pick(shown[cursor]);
          else if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setText(null);
          }
        }}
        style={{ ...fieldStyle(t), width: '100%' }}
      />
      {open && (
        <div ref={box} id={`${id}-list`} role="listbox" aria-label={label} style={{ position: 'absolute', zIndex: 8, top: 32, left: 0, right: 0, minWidth: 240, maxHeight: 260, overflowY: 'auto', padding: 4, boxSizing: 'border-box', borderRadius: t.popRadius, background: t.glassBgStrong, backdropFilter: t.popFilter, WebkitBackdropFilter: t.popFilter, border: t.glassBorder, boxShadow: t.glassShadow }}>
          {!list ? (
            <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', fontSize: 12.5, color: t.text2 }}>
              <Spinner size={12} />
              Reading the names…
            </span>
          ) : !shown.length ? (
            <span style={{ display: 'block', padding: '8px 10px', fontSize: 12.5, color: t.text2 }}>{list.length ? `Nothing matches “${text.trim()}”.` : `${org.name} has none.`}</span>
          ) : (
            shown.map((x, i) => (
              <div key={x.key + x.name} id={`${id}-${i}`} data-i={i} role="option" aria-selected={i === cursor} onMouseMove={() => i !== cursor && setCursor(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(x)} style={{ padding: '5px 8px', borderRadius: t.fieldRadius, background: i === cursor ? 'rgba(127,127,127,0.13)' : 'transparent', cursor: 'pointer' }}>
                <div style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.label}</div>
                {x.name !== x.label && <div style={{ fontFamily: t.mono, fontSize: 11, color: t.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.name}</div>}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

const PICK: Record<Exclude<Kind, 'record'>, string> = { object: 'Which object', field: 'Which field', tab: 'Which tab', app: 'Which app', apex: 'Which class', page: 'Which page', flow: 'Which flow', custom: 'Which custom permission' };

export function UserAccess({ org, d, hidden, ask, onAsk, onAssign }: { org: Org; d: UserDetail; hidden: boolean; ask: Ask; onAsk: (a: Ask) => void; /** Opens the assign dialog with this set or group chosen. */ onAssign: (id: string) => void }) {
  const { t } = useUi();
  const [person, setPerson] = useState<Person | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [personProblems, setPersonProblems] = useState<Problem[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  const run = useRef(0);

  const record = ask.kind === 'record' ? recordIdIn(ask.record) : null;
  const about = ask.kind === 'record' ? record : ask.thing && `${ask.thing.kind} ${ask.thing.key} ${ask.thing.name}`;
  // Read again when what they have changes, as after assigning a set.
  const has = `${d.permsets?.map((a) => a.id).join() ?? ''} ${d.user.active} ${d.login?.frozen}`;

  useEffect(() => {
    if (hidden) return;
    const me = ++run.current;
    setError(null);
    if (!about) {
      setAnswer(null);
      setBusy(false);
      return;
    }
    setBusy(true);
    void (async () => {
      try {
        const r = await readPerson(org, { id: d.user.id, name: d.user.name, frozen: d.login?.frozen ?? null });
        const a = record ? await readRecord(org, r.person, record) : await readThing(org, r.person, ask.thing as Thing);
        if (me !== run.current) return;
        setPerson(r.person);
        setPersonProblems(r.problems);
        setAnswer(a);
      } catch (e) {
        if (me !== run.current) return;
        setAnswer(null);
        setError(e);
      } finally {
        if (me === run.current) setBusy(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden, about, has, tries]);
  useEffect(() => () => void ++run.current, []);

  const again = () => setTries((n) => n + 1);
  return (
    <div hidden={hidden} style={{ position: 'relative', display: hidden ? 'none' : 'flex', flexDirection: 'column', gap: 18, padding: '14px 18px 22px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Select plain label="What it’s about" value={ask.kind} width={158} options={KINDS} onChange={(kind) => onAsk({ ...ask, kind, thing: null })} />
        {ask.kind === 'record' ? (
          <input aria-label="Record ID or link" placeholder="Paste a record’s ID or link" value={ask.record} onChange={(e) => onAsk({ ...ask, record: e.target.value })} spellCheck={false} autoComplete="off" style={{ ...fieldStyle(t), flex: '1 1 220px', maxWidth: 380 }} />
        ) : (
          <>
            {ask.kind === 'field' && <ThingPicker org={org} kind="object" label="Which object" value={ask.object} onPick={(object) => onAsk({ ...ask, object, thing: null })} />}
            {(ask.kind !== 'field' || ask.object) && <ThingPicker key={`${ask.kind} ${ask.kind === 'field' ? ask.object?.name : ''}`} org={org} kind={ask.kind} object={ask.object} label={PICK[ask.kind]} value={ask.thing} onPick={(thing) => onAsk({ ...ask, thing })} />}
          </>
        )}
        {about && (
          <IconButton label="Check again" onClick={again} disabled={busy} style={{ width: 28, height: 28 }}>
            {busy ? <Spinner size={13} /> : <RefreshCw size={14} strokeWidth={2} />}
          </IconButton>
        )}
      </div>
      {busy && <Working />}
      {error !== null && <RunError error={error} org={org} onRetry={again} />}
      {!about && (
        <div style={{ fontSize: 13, lineHeight: 1.5, color: t.text2 }}>
          {ask.kind === 'record' && ask.record.trim() ? 'There’s no record ID in that. An ID has 15 or 18 letters and digits.' : `Pick what ${d.user.name} can’t see or do. You’ll get what gives it, what’s missing and where to add it. Nothing is changed.`}
        </div>
      )}
      {about && answer && person && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18, opacity: busy ? 0.5 : 1, transition: 'opacity 120ms', userSelect: 'text', WebkitUserSelect: 'text' }}>
          <AnswerView key={`${d.user.id} ${answer.record?.id ?? answer.thing.key} ${has} ${tries}`} org={org} person={person} a={answer} problems={[...personProblems, ...answer.problems]} onAssign={onAssign} />
        </div>
      )}
    </div>
  );
}

function AnswerView({ org, person, a, problems, onAssign }: { org: Org; person: Person; a: Answer; problems: Problem[]; onAssign: (id: string) => void }) {
  const { t } = useUi();
  const small = { fontSize: 12, lineHeight: 1.5, color: t.text2 };
  return (
    <>
      <h3 style={{ margin: 0, fontSize: 15, lineHeight: 1.45, fontWeight: 600, overflowWrap: 'anywhere' }}>{headline(a.sentence, person)}</h3>
      {problems.length > 0 && (
        <Note>
          {problems.map((p) => (
            <div key={p.what}>
              Couldn’t read {p.what}: {p.error}
            </div>
          ))}
          The rest below is right as far as it goes.
        </Note>
      )}
      {a.object && (
        <Section title={`First, ${a.object.thing.label}`}>
          <Lines x={a.object.thing} lines={a.object.lines} person={person} />
        </Section>
      )}
      <div><AccessPicture org={org} person={person} a={a} /></div>
      <Section title={a.record ? `First, ${a.thing.label}` : a.object ? (a.thing.kind === 'field' ? `The field ${a.thing.label}` : `The tab ${a.thing.label}`) : 'Why'}>
        <Lines x={a.thing} lines={a.lines} person={person} />
      </Section>
      {a.record && (
        <Section title="Then, who the record is shared with" aside={[a.record.sharing && `Default: ${sharingWord(a.record.sharing)}`, a.record.owner && `Owner: ${a.record.owner.name}`].filter(Boolean).join(' · ')}>
          {a.record.lines.map((l) => (
            <Row key={l.right} yes={l.yes} word={rightWord('object', l.right)}>
              {l.reason}
            </Row>
          ))}
        </Section>
      )}
      {a.needs.length > 0 && (
        <Section title="What’s missing" aside={a.needs.length > 1 ? 'Open the one they need.' : undefined}>
          <div style={{ border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden' }}>
            {a.needs.map((n, i) => (
              <Missing key={`${n.thing.key} ${n.right}`} org={org} person={person} need={n} first={i === 0} start={i === 0 && !(a.record && a.lines.some((l) => l.right === 'read' && l.yes) && a.record.lines.some((l) => l.right === 'read' && !l.yes))} onAssign={onAssign} />
            ))}
          </div>
        </Section>
      )}
      {a.blocked.length > 0 && (
        <Section title="What stops them anyway">
          {a.blocked.map((b) => (
            <Row key={b} yes={false} word="">
              {b}
            </Row>
          ))}
        </Section>
      )}
      <div style={small}>
        {a.said ? 'The answer is Salesforce’s own. The reasons come from the profile, sets and groups.' : `Salesforce ${a.record || a.thing.kind === 'object' || a.thing.kind === 'field' ? 'gave no answer here' : 'doesn’t answer this for another person'}, so it’s worked out from their profile, sets and groups.`}
        {(a.thing.kind === 'field' || a.thing.kind === 'object') && ' A page layout or a Lightning page can still leave something out.'}
        {a.thing.kind === 'app' && ' An app can still be hidden in the org’s App Menu, or only work in Classic.'}
        {a.thing.kind === 'tab' && ' A tab only shows in the apps that include it.'}
        {a.thing.kind === 'flow' && ' A flow can also run without the person having it, from a button or a record change.'}
      </div>
    </>
  );
}

/** One right at a time: which way it comes to this person, or where it stops. */
function AccessPicture({ org, person, a }: { org: Org; person: Person; a: Answer }) {
  const parts = useMemo(() => [...(a.object ? [a.object] : []), { thing: a.thing, lines: a.lines }].flatMap((x) => x.lines.map((line) => ({ thing: x.thing, line }))), [a]);
  // Opens on what's asked about, and there on the first thing they can't do.
  const [at, setAt] = useState(() => {
    const mine = parts.findIndex((x) => x.thing === a.thing && !x.line.yes);
    return String(mine >= 0 ? mine : parts.findIndex((x) => x.thing === a.thing));
  });
  const one = parts[Number(at)];
  const pic = useMemo(() => {
    if (!one) return null;
    const p = accessPicture(person, one.thing, one.line);
    return { ...p, notes: [...p.notes, ...a.blocked, ...a.problems.map((x) => `Couldn’t read ${x.what}: ${x.error}`), ...(a.record ? ['Who the record is shared with isn’t drawn.'] : [])] };
  }, [one, person, a]);
  if (!pic) return null;
  const word = (x: (typeof parts)[number]) => `${x.thing.label}${x.line.right === 'use' ? '' : `: ${rightWord(x.thing.kind, x.line.right)}`}`;
  return (
    <PictureButton
      pic={pic} title={`${person.name}, ${word(one)}`} org={org.name}
      tools={parts.length > 1 && <Select plain label="Which right" value={at} onChange={setAt} options={parts.map((x, i) => ({ value: String(i), label: `${word(x)}, ${x.line.yes ? 'yes' : 'no'}` }))} />}
    />
  );
}

function Row({ yes, word, children }: { /** Null when it couldn't be read. */ yes: boolean | null; word: string; children: ReactNode }) {
  const { t, tone } = useUi();
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, lineHeight: 1.45 }}>
      <span style={{ display: 'inline-flex', flex: '0 0 auto', marginTop: 2, color: tone(yes ? 'green' : yes === null ? 'amber' : 'red')[1] }}>
        {yes ? <Check size={14} strokeWidth={2.4} aria-hidden /> : yes === null ? <CircleHelp size={14} strokeWidth={2.4} aria-hidden /> : <Minus size={14} strokeWidth={2.4} aria-hidden />}
        <span style={srOnly}>{yes ? 'Yes' : yes === null ? 'Not known' : 'No'}</span>
      </span>
      {word && <strong style={{ flex: '0 0 112px', fontWeight: 600 }}>{word}</strong>}
      <span style={{ flex: 1, minWidth: 0, color: yes ? t.text : t.text2, overflowWrap: 'anywhere' }}>{children}</span>
    </div>
  );
}

function Lines({ x, lines, person }: { x: Thing; lines: Line[]; person: Person }) {
  return lines.map((l) => {
    const said = reasons(x, l, person);
    const from = l.yes && !l.unread ? l.why.by.map((g) => `${holderText(g.held.by)}${g.grant.through ? ` (through ${g.grant.through})` : g.grant.hidden ? ' (not shown in apps at first)' : ''}`) : [];
    return (
      <Row key={l.right} yes={unknown(l) ? null : l.yes} word={l.right === 'use' ? '' : rightWord(x.kind, l.right)}>
        {from.length > 0 && <div>From {from.join(', ')}.</div>}
        {said.map((r) => (
          <div key={r}>{r}</div>
        ))}
        {!from.length && !said.length && 'Nothing they have gives it.'}
      </Row>
    );
  });
}

/** One missing right, and where to add it once opened. */
function Missing({ org, person, need, first, start, onAssign }: { org: Org; person: Person; need: Need; first: boolean; /** Open at once. Not when sharing is what's in the way. */ start: boolean; onAssign: (id: string) => void }) {
  const { t } = useUi();
  const [open, setOpen] = useState(start);
  const [found, setFound] = useState<Suggestions | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!open || found) return;
    let live = true;
    setError(null);
    readSuggestions(org, person, need).then(
      (s) => live && setFound(s),
      (e) => live && setError(e),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tries]);
  return (
    <div style={{ borderTop: first ? undefined : `1px solid ${t.divider}` }}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="od-row" style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '9px 12px', border: 0, background: 'transparent', color: t.text, textAlign: 'left' }}>
        <strong style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, overflowWrap: 'anywhere' }}>{needText(need)}</strong>
        <span style={{ flex: '0 0 auto', fontSize: 12, color: t.text2 }}>{open ? 'Hide' : 'Where to add it'}</span>
      </button>
      {open && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '4px 12px 14px' }}>
          {error !== null ? (
            <RunError error={error} org={org} onRetry={() => setTries((n) => n + 1)} />
          ) : !found ? (
            <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}>
              <Spinner size={12} />
              Looking for the set with the least access…
            </span>
          ) : (
            <Places s={found} need={need} person={person} onAssign={onAssign} />
          )}
        </div>
      )}
    </div>
  );
}

const SHOWN = 5;

function Places({ s, need, person, onAssign }: { s: Suggestions; need: Need; person: Person; onAssign: (id: string) => void }) {
  const { t } = useUi();
  const [all, setAll] = useState(false);
  const cut = (list: Suggestion[]) => (all ? list : list.slice(0, SHOWN));
  const small = { fontSize: 12, lineHeight: 1.5, color: t.text2 };
  const item = (x: Suggestion, facts: (string | false)[], button: ReactNode) => (
    <div key={x.by.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span title={x.by.name} style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.by.label}</span>
          {x.by.kind === 'group' && <Badge tone="slate">Group</Badge>}
        </div>
        <div style={small}>{facts.filter(Boolean).join(' · ')}</div>
      </div>
      {button}
    </div>
  );
  const others = s.left.filter((x) => !x.own);
  const theirs = s.left.filter((x) => x.own);
  const why = (list: typeof s.left) => (
    <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
      {list.map((x) => (
        <li key={x.by.id}>
          {x.by.label}: {x.why}
        </li>
      ))}
    </ul>
  );
  const more = Math.max(s.assign.length, s.extend.length) > SHOWN;
  return (
    <>
      <div>
        <div style={small}>Assign one that already gives it, fewest other rights first</div>
        {cut(s.assign).map((x) =>
          item(
            x,
            [x.others ? `${count(x.others, 'other right', 'other rights')}` : 'Nothing else', x.people !== null && (x.people ? `${count(x.people, 'person has it', 'people have it')}` : 'Nobody has it'), x.needsLicence && 'Needs a permission set license they don’t have'],
            <SecondaryButton onClick={() => onAssign(x.assign)} title={`Choose it in Assign permission sets. You confirm there.`} style={{ flex: '0 0 auto', height: 26, fontSize: 12.5 }}>
              Assign…
            </SecondaryButton>,
          ),
        )}
        {!s.assign.length && <div style={{ fontSize: 13, padding: '6px 0' }}>{others.length ? 'None to suggest: the ones that give it are listed below.' : 'No permission set in this org gives it.'}</div>}
      </div>
      <div>
        <div style={small}>Or add it to a set they already have, under {whereInSet(need.thing)}</div>
        {cut(s.extend).map((x) => item(x, [x.groups.length > 0 && `In the group ${x.groups.join(', ')}`, x.people === null ? 'Couldn’t count who else has it' : x.people ? `Up to ${count(x.people, 'other person', 'other people')} would get it too` : 'Nobody else has it'], null))}
        {!s.extend.length && <div style={{ fontSize: 13, padding: '6px 0' }}>{theirs.length ? 'None of theirs can take it:' : person.held.some((h) => h.by.kind !== 'profile') ? 'None of theirs can take it: a group mutes it, or the assignment isn’t active.' : 'They have no permission sets.'}{theirs.length > 0 && <div style={small}>{why(theirs)}</div>}</div>}
      </div>
      {more && (
        <SecondaryButton onClick={() => setAll(!all)} style={{ alignSelf: 'flex-start', height: 26, fontSize: 12.5 }}>
          {all ? 'Show fewer' : 'Show all'}
        </SecondaryButton>
      )}
      {others.length > 0 && (
        <details style={small}>
          <summary style={{ cursor: 'pointer' }}>{count(others.length, 'other set gives it, but isn’t suggested', 'other sets give it, but aren’t suggested')}</summary>
          {why(others)}
        </details>
      )}
    </>
  );
}
