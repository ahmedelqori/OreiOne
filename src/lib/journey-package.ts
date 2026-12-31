// What goes wrong when a WhatsApp journey moves with Package Manager, and how it's put right.
// A package has marks where another account's IDs go. A wait for an answer that has a fixed
// number, or that listens to an event something else uses too, imports without an error and
// then never hears an answer.

import { list, obj, text, type Raw } from './marketing';
import { Editor } from './journey-edit';
import { AT_IMPORT, inside, type Path } from './journey-model';

const WAIT = 'WAITUNTILCHATRESPONSE';
const MESSAGE = 'WHATSAPPACTIVITY';
const LISTENER = 'WaitUntilChatResponse';
const EVENT = /eventDefinitions\/([0-9a-fA-F-]{36})\//;
const EVENTS = new RegExp(EVENT.source, 'g');
const eventIn = (v: unknown) => (typeof v === 'string' ? (EVENT.exec(v)?.[1] ?? null) : null);
const eventsIn = (v: unknown) => [...(JSON.stringify(v) ?? '').matchAll(EVENTS)].map((m) => m[1]);
const keyMark = (id: string) => `{{mcpm#/entities/eventDefinitions/${id}/data/eventDefinitionKey}}`;
const idMark = (id: string) => `{{mcpm#/entities/eventDefinitions/${id}/data/id}}`;

interface Act {
  key: string;
  raw: Raw;
  path: Path;
}
export interface PackageParts {
  waits: Act[];
  messages: Act[];
  /** The entry event's ID. */
  entry: string | null;
  events: Record<string, Raw>;
}

/** The parts of a package the rules look at, as the marks stand in it now. */
export function partsOf(doc: Raw, at: Path): PackageParts {
  const j = obj(inside(doc, at));
  const all = list(j.activities).map((raw, i) => ({ key: text(raw.key), raw, path: [...at, 'activities', i] }));
  const trigger = obj(list(j.triggers)[0]);
  return {
    waits: all.filter((a) => a.raw.type === WAIT),
    messages: all.filter((a) => a.raw.type === MESSAGE),
    entry: eventIn(obj(trigger.metaData).eventDefinitionId),
    events: obj(obj(doc.entities).eventDefinitions) as Record<string, Raw>,
  };
}
const conf = (a: Act) => obj(a.raw.configurationArguments);
const typeOf = (p: PackageParts, id: string) => text(obj(p.events[id]?.data).type);
const listens = (a: Act) => eventIn(conf(a).eventDefinitionKey);

// ---- The number a wait listens on

const NUMBER: [Path, string][] = [
  [['metaData', 'ottPlatform'], 'whatsapp'],
  [['metaData', 'ottChannel'], AT_IMPORT.channel],
  [['configurationArguments', 'channelType'], 'whatsapp'],
  [['configurationArguments', 'channelId'], AT_IMPORT.channel],
  [['configurationArguments', 'appId'], AT_IMPORT.app],
];
export const fixedNumbers = (p: PackageParts) =>
  p.waits.flatMap((w) => {
    const bad = NUMBER.map(([path, want]) => ({ path, want, has: inside(w.raw, path) })).filter((x) => x.has !== x.want);
    return bad.length ? [{ act: w, bad }] : [];
  });

// ---- The event a wait listens to

export type EventFault = 'none' | 'missing' | 'entry' | 'kind' | 'shared';
export function wrongEvents(p: PackageParts): Map<string, EventFault> {
  const holders = new Map<string | null, Act[]>();
  for (const w of p.waits) holders.set(listens(w), [...(holders.get(listens(w)) ?? []), w]);
  const out = new Map<string, EventFault>();
  for (const w of p.waits) {
    const id = listens(w);
    if (!id) out.set(w.key, 'none');
    else if (!p.events[id]) out.set(w.key, 'missing');
    else if (typeOf(p, id) !== LISTENER) out.set(w.key, id === p.entry ? 'entry' : 'kind');
    else {
      const with_ = holders.get(id)!;
      // One wait keeps a shared event: its natural owner, or else the first.
      const keeper = with_.find((x) => eventIn(obj(x.raw.arguments).eventDefinitionId) === id) ?? with_[0];
      if (with_.length > 1 && w !== keeper) out.set(w.key, 'shared');
    }
  }
  return out;
}

// ---- The number a message goes to

/** `{{Event.<any event>."Field"}}` read from the entry event instead. Anything else stays. */
function fromEntry(value: unknown, column: string, key: string): unknown {
  if (typeof value === 'string' && value.startsWith('{{Event.') && value.endsWith('}}')) {
    const words = value.slice(8, -2);
    const cut = words.lastIndexOf('."') >= 0 ? words.lastIndexOf('."') : words.lastIndexOf('.');
    return cut < 0 ? value : `{{Event.${key}.${words.slice(cut + 1)}}}`;
  }
  return !value && column ? `{{Event.${key}."${column}"}}` : value;
}
/** Every number or address that isn't read from the entry event. `key` is what a message has for it, `mark` what the journey's defaults have. */
export function otherRecipients(doc: Raw, at: Path, p: Pick<PackageParts, 'messages'>, key: string, mark: string): { step: string | null; path: Path; was: unknown; want: unknown }[] {
  const slots: { step: string | null; path: Path; column: string; key: string }[] = [];
  for (const m of p.messages) {
    const column = text(conf(m).mobileNumberAttributeName);
    if ('mobileNumberExpression' in conf(m)) slots.push({ step: m.key, path: [...m.path, 'configurationArguments', 'mobileNumberExpression'], column, key });
    if ('mobileNumber' in obj(m.raw.arguments)) slots.push({ step: m.key, path: [...m.path, 'arguments', 'mobileNumber'], column, key });
  }
  for (const kind of ['email', 'mobileNumber']) {
    const all = inside(doc, [...at, 'defaults', kind]);
    if (Array.isArray(all)) all.forEach((_, i) => slots.push({ step: null, path: [...at, 'defaults', kind, i], column: '', key: mark }));
  }
  return slots.map((s) => ({ step: s.step, path: s.path, was: inside(doc, s.path), want: fromEntry(inside(doc, s.path), s.column, s.key) })).filter((s) => s.was !== s.want);
}
export function packageRecipients(doc: Raw, at: Path, p: PackageParts) {
  const key = p.entry ? text(obj(p.events[p.entry]?.data).eventDefinitionKey) : '';
  return p.entry && p.events[p.entry] ? otherRecipients(doc, at, p, key, keyMark(p.entry)) : [];
}

// ---- An event nothing else uses

/** The waits whose event is also used by their settings, their keywords or the message before them. */
export function sharedListeners(doc: Raw, at: Path, p: PackageParts): Act[] {
  const uses = new Map<string, number>();
  for (const id of eventsIn(inside(doc, at))) uses.set(id, (uses.get(id) ?? 0) + 1);
  return p.waits.filter((w) => {
    const id = listens(w);
    return id && p.events[id] && uses.get(id) !== 1;
  });
}

// ---- Putting it right

export type PackageFix = 'channel' | 'event' | 'recipient' | 'detach';
/** Makes the picked fixes, in the order they build on each other. Gives what couldn't be done. */
export function fixPackage(ed: Editor, at: Path, picked: Set<PackageFix>, make: { id: () => string; now: Date } = { id: () => crypto.randomUUID(), now: new Date() }): string[] {
  const left: string[] = [];
  const parts = () => partsOf(ed.doc, at);
  if (picked.has('channel')) for (const { act, bad } of fixedNumbers(parts())) for (const b of bad) ed.set([...act.path, ...b.path], b.want);
  if (picked.has('event')) {
    const p = parts();
    const bad = wrongEvents(p);
    const good = p.waits.filter((w) => !bad.has(w.key)).map((w) => listens(w)!);
    const claimed = new Set(good);
    const model = good[0] ?? Object.keys(p.events).find((id) => typeOf(p, id) === LISTENER);
    const used = new Set(eventsIn(obj(ed.doc.entities).journeys));
    // A journey that was copied often still has events no step uses: those go first.
    const spare = Object.keys(p.events).filter((id) => typeOf(p, id) === LISTENER && !used.has(id));
    let n = 0;
    for (const w of p.waits) {
      if (!bad.has(w.key)) continue;
      const own = spare.find((id) => !claimed.has(id)) ?? (model ? copyEvent(ed, model, make.id, new Date(make.now.getTime() + n++)) : null);
      if (!own) {
        left.push(`${text(w.raw.name) || w.key}: the package has no event for an answer to copy.`);
        continue;
      }
      claimed.add(own);
      ed.set([...w.path, 'configurationArguments', 'eventDefinitionKey'], keyMark(own));
    }
  }
  if (picked.has('recipient')) {
    const p = parts();
    if (!p.entry || !p.events[p.entry]) left.push('The entry event isn’t in the package, so the numbers can’t be read from it.');
    for (const r of packageRecipients(ed.doc, at, p)) ed.set(r.path, r.want);
  }
  if (picked.has('detach')) {
    const p = parts();
    if (sharedListeners(ed.doc, at, p).length) {
      if (!p.entry || !p.events[p.entry]) left.push('The entry event isn’t in the package, so the waits’ events can’t be freed.');
      else detach(ed, p, p.entry);
    }
  }
  if (picked.size) declare(ed, at, parts());
  return left;
}

function copyEvent(ed: Editor, from: string, id: () => string, now: Date): string | null {
  const events = ed.get(['entities', 'eventDefinitions']) as Record<string, Raw>;
  const extensions = obj(ed.get(['entities', 'dataExtensions'])) as Record<string, Raw>;
  const was = /dataExtensions\/([0-9a-fA-F-]{36})\//.exec(JSON.stringify(obj(events[from].data).dataExtensionId) ?? '')?.[1];
  if (!was || !extensions[was]) return null;
  const own = id();
  const table = id();
  const key = `WUCR-${id()}`;
  const again = (v: unknown) => JSON.parse(JSON.stringify(v).replaceAll(was, table).replaceAll(from, own)) as Raw;
  const e = again(events[from]);
  const data = obj(e.data);
  data.eventDefinitionKey = key;
  if ('eventDefinitionKey' in obj(data.arguments)) obj(data.arguments).eventDefinitionKey = key;
  const x = again(extensions[was]);
  const names = new Set(Object.values(extensions).map((v) => text(obj(v.data).name)));
  const stamp = (d: Date) => `WaitUntil Chat Response Event - ${d.toISOString().slice(0, 19).replace(/:/g, '')}${String(d.getUTCMilliseconds()).padStart(3, '0')}`;
  let at = now;
  while (names.has(stamp(at))) at = new Date(at.getTime() + 1);
  Object.assign(obj(x.data), { name: stamp(at), customerKey: id().toUpperCase() });
  ed.set(['entities', 'eventDefinitions', own], e);
  ed.set(['entities', 'dataExtensions', table], x);
  ed.set(['references', `eventDefinitions/${own}`], [{ identifier: `dataExtensions/${table}`, relationship: 'required' }]);
  ed.set(['references', `dataExtensions/${table}`], structuredClone(inside(ed.doc, ['references', `dataExtensions/${was}`]) ?? []));
  return own;
}

function detach(ed: Editor, p: PackageParts, entry: string) {
  const listening = new Set(p.waits.map(listens).filter((id) => id && id !== entry));
  const swap = (v: string) => v.replace(EVENTS, (all, id: string) => (listening.has(id) ? `eventDefinitions/${entry}/` : all));
  for (const w of p.waits) {
    if (listening.has(eventIn(obj(w.raw.arguments).eventDefinitionId))) ed.set([...w.path, 'arguments', 'eventDefinitionId'], idMark(entry));
    const criteria = conf(w).criteria;
    const at = [...w.path, 'configurationArguments', 'criteria'];
    if (typeof criteria === 'string') ed.set(at, swap(criteria));
    else for (const [k, v] of Object.entries(obj(criteria))) if (typeof v === 'string') ed.set([...at, k], swap(v));
  }
  for (const m of p.messages) if (listening.has(eventIn(conf(m).eventDefinitionKey))) ed.set([...m.path, 'configurationArguments', 'eventDefinitionKey'], keyMark(entry));
}

/** The journey has to name each event it uses, or Package Manager leaves it out. */
function declare(ed: Editor, at: Path, p: PackageParts) {
  const owner = `journeys/${String(at[2])}`;
  const have = new Set(list(inside(ed.doc, ['references', owner])).map((r) => text(r.identifier)));
  for (const a of [...p.waits, ...p.messages])
    for (const id of [...new Set(eventsIn(a.raw))].sort()) {
      const identifier = `eventDefinitions/${id}`;
      if (!p.events[id] || have.has(identifier)) continue;
      have.add(identifier);
      if (!ed.get(['references'])) ed.set(['references'], {});
      if (!ed.get(['references', owner])) ed.set(['references', owner], []);
      ed.set(['references', owner, (ed.get(['references', owner]) as unknown[]).length], { identifier, relationship: 'required' });
    }
}

/** Looks at a fixed package again, all of it. Each is what's still wrong; none means it's ready. */
export function verifyPackage(before: Raw, after: Raw, at: Path): string[] {
  const p = partsOf(after, at);
  const out: string[] = [];
  const no = (bad: unknown[], one: string, many: string) => bad.length && out.push(bad.length === 1 ? `1 ${one}.` : `${bad.length} ${many}.`);
  no(fixedNumbers(p), 'wait still has a fixed number', 'waits still have a fixed number');
  no([...wrongEvents(p)], 'wait still listens to a wrong event', 'waits still listen to a wrong event');
  no(packageRecipients(after, at, p), 'number still comes from another event', 'numbers still come from another event');
  no(sharedListeners(after, at, p), 'wait still shares its event with other settings', 'waits still share their event with other settings');
  const twice = (all: string[]) => all.filter((x, i) => x && all.indexOf(x) !== i);
  const data = (kind: string, field: string) => Object.values(obj(obj(after.entities)[kind])).map((e) => text(obj(obj(e).data)[field]));
  no(twice(data('eventDefinitions', 'eventDefinitionKey')), 'event key is used twice', 'event keys are used twice');
  no(twice(data('dataExtensions', 'name')), 'data extension name is used twice', 'data extension names are used twice');
  no(twice(data('dataExtensions', 'customerKey')), 'data extension key is used twice', 'data extension keys are used twice');
  const lost = (doc: Raw) =>
    Object.entries(obj(doc.references)).flatMap(([owner, all]) => [owner, ...list(all).map((r) => text(r.identifier))]).filter((x) => {
      const [kind, ...id] = x.split('/');
      return !Object.hasOwn(obj(obj(doc.entities)[kind]), id.join('/'));
    });
  const known = new Set(lost(before));
  no(lost(after).filter((x) => !known.has(x)), 'reference points at something that isn’t in the package', 'references point at something that isn’t in the package');
  return out;
}
