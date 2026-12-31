// Putting findings right: what would change, step by step, with a check that nothing else
// does. In a file the change goes in the file's own text; in an account it becomes a draft
// version, and what's wrong in a message is changed in Content Builder.

import { buttonFaults, buttonPath, hears, messageBefore, nearest, writtenValues, type FixKey } from './journey-check';
import { Editor, patch, type Change } from './journey-edit';
import { fold } from './journey-logic';
import { AT_IMPORT, columnOf, duration, durationWords, extensionOf, openFile, placeWords, wayTo, type Journey, type Opened, type Path, type Step, type World } from './journey-model';
import { fixPackage, otherRecipients, verifyPackage, type PackageFix } from './journey-package';
import { list, obj, text, type Raw } from './marketing';

export interface Line {
  /** Null for the journey itself. */
  step: string | null;
  /** The step's name, and where it is. */
  name: string;
  place: string;
  field: string;
  was: string;
  now: string;
}
/** A change to a message in Content Builder. */
export interface AssetChange {
  asset: string;
  name: string;
  kind: 'button' | 'variable';
  /** `button2`, or the variable's number. */
  key: string;
  was: string;
  now: string;
}
export interface Plan {
  /** The whole file, or the journey, with the changes. */
  doc: Raw;
  changes: Change[];
  lines: Line[];
  assets: AssetChange[];
  /** What couldn't be done, and why. */
  left: string[];
  /** Places that differ and weren't meant to. Must be empty. */
  strays: Path[];
}

const FIELDS: Record<string, string> = {
  ottPlatform: 'Channel', channelType: 'Channel', ottChannel: 'WhatsApp number', channelId: 'WhatsApp number', appId: 'WhatsApp app', applicationId: 'WhatsApp app',
  eventDefinitionKey: 'Event it uses', eventDefinitionId: 'Event in its settings', mobileNumberExpression: 'Mobile number', mobileNumber: 'Mobile number', emailAddress: 'Email address', email: 'Email address', payload: 'What the button sends',
  paramValue: 'What the button sends', value: 'Value written', field: 'Column', criteria: 'Condition', keywords: 'Keywords', when: 'Keyword', label: 'Label', name: 'Name', text: 'Variable', 'display:argument': 'Variable',
};
const shown = (v: unknown): string => (v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v));
const fieldOf = (path: Path): string => {
  for (const k of [...path].reverse()) if (typeof k === 'string' && FIELDS[k]) return FIELDS[k];
  return String(path[path.length - 1]);
};

/** A package's marks in words: what's picked at the import, and the event a mark stands for. */
function plainly(v: string, names: Map<string, string>, keys: Map<string, string>): string {
  return v
    .replace(/(\{\{Event\.)\{\{mcpm#\/entities\/\w+\/([^/{}]+)\/data\/[^{}]+\}\}/g, (all, start: string, id: string) => (keys.has(id) ? start + keys.get(id) : all))
    .replaceAll(AT_IMPORT.channel, 'the number picked at the import')
    .replaceAll(AT_IMPORT.app, 'the app picked at the import')
    .replace(/\{\{mcpm#\/entities\/\w+\/([^/{}]+)\/data\/[^{}]+\}\}/g, (all, id: string) => names.get(id) ?? all);
}

/** The changes in words, by step. What a package only needs for itself comes last, in one line each. */
export function linesOf(j: Journey, w: World, changes: Change[]): Line[] {
  const steps = new Map(j.steps.map((s) => [s.path[s.path.length - 1], s]));
  const at = j.at.length;
  const stepOf = (c: Change) => (c.path.slice(0, at).every((k, i) => k === j.at[i]) && c.path[at] === 'activities' ? steps.get(c.path[at + 1] as number) : undefined);
  const last = (c: Change) => c.path[c.path.length - 1];
  const isTime = (c: Change) => last(c) === 'waitDuration' || last(c) === 'waitUnit';
  const lines = changes.map((c): Line | null => {
    const s = stepOf(c);
    if (s && isTime(c)) {
      // The number and its unit are one thing to a person.
      const both = changes.filter((x) => isTime(x) && stepOf(x) === s);
      if (both[0] !== c) return null;
      const old = obj(s.raw.configurationArguments);
      const now = Object.fromEntries(both.map((x) => [last(x), x.now]));
      return { step: s.key, name: s.name, place: placeWords(wayTo(j, s.key)), field: 'How long', was: durationWords(duration(old.waitDuration, old.waitUnit)), now: durationWords(duration(now.waitDuration ?? old.waitDuration, now.waitUnit ?? old.waitUnit)) };
    }
    if (s) return { step: s.key, name: s.name, place: placeWords(wayTo(j, s.key)), field: fieldOf(c.path.slice(at + 2)), was: shown(c.was), now: shown(c.now) };
    const [top, kind] = c.path;
    if (top === 'references') return { step: null, name: 'The package', place: '', field: 'What the journey uses', was: '', now: text(obj(c.now).identifier) || shown(c.path[1]) };
    if (kind === 'eventDefinitions' || kind === 'dataExtensions') return { step: null, name: 'The package', place: '', field: kind === 'eventDefinitions' ? 'New event for answers' : 'New data extension for it', was: '', now: text(obj(obj(c.now).data).name) || String(c.path[2]) };
    if (kind === 'assets') return { step: null, name: w.assets.get(String(c.path[2]))?.name || `Message ${String(c.path[2])}`, place: 'Content Builder', field: fieldOf(c.path), was: shown(c.was), now: shown(c.now) };
    return { step: null, name: 'The journey', place: '', field: fieldOf(c.path), was: shown(c.was), now: shown(c.now) };
  });
  const names = new Map([...w.events].flatMap(([k, e]) => (e ? [[k, e.name || e.key] as const, [e.id, e.name || e.key] as const] : [])));
  for (const c of changes) if (c.path[1] === 'eventDefinitions' && c.path.length === 3) names.set(String(c.path[2]), 'a new event of its own');
  const keys = new Map([...w.events].flatMap(([k, e]) => (e?.key ? [[k, e.key] as const, [e.id, e.key] as const] : [])));
  const seen = new Set<string>();
  // The same number is kept in two places of a step, which is one line here.
  const said = lines.flatMap((x) => {
    if (!x) return [];
    const y = { ...x, was: plainly(x.was, names, keys), now: plainly(x.now, names, keys) };
    const id = JSON.stringify(y);
    return x.step && seen.has(id) ? [] : (seen.add(id), [y]);
  });
  return [...said.filter((x) => x.step), ...said.filter((x) => !x.step)];
}

/** Every place in a step's own message where a button's value is. */
function payloads(s: Step, sent: string): Path[] {
  const template = obj(obj(obj(s.raw.configurationArguments).requestBody).template);
  return list(template.components).flatMap((c, i) => (text(c.type).toLowerCase() === 'button' ? list(c.parameters).flatMap((p, k) => (p.payload === sent ? [[...s.path, 'configurationArguments', 'requestBody', 'template', 'components', i, 'parameters', k, 'payload']] : [])) : []));
}

/** What fixing the picked findings changes. `doc` is the whole file, or the journey from an account. */
export function planFixes(j: Journey, w: World, doc: Raw, picked: Set<FixKey>, make?: { id: () => string; now: Date }): Plan {
  const ed = new Editor(doc);
  const left: string[] = [];
  const assets: AssetChange[] = [];
  const file = j.source === 'package';
  if (file) left.push(...fixPackage(ed, j.at, new Set((['channel', 'event', 'recipient', 'detach'] as PackageFix[]).filter((k) => picked.has(k))), make));
  else {
    if (picked.has('channel'))
      for (const s of j.steps) {
        const m = s.reply && messageBefore(j, s)?.message;
        if (!s.reply) continue;
        const number = m?.channelId || s.reply.channelId;
        const app = m?.appId || s.reply.appId;
        for (const [part, key, now] of [['metaData', 'ottPlatform', 'whatsapp'], ['metaData', 'ottChannel', number], ['configurationArguments', 'channelType', 'whatsapp'], ['configurationArguments', 'channelId', number], ['configurationArguments', 'appId', app]]) if (now) ed.set([...s.path, part, key], now);
      }
    if (picked.has('recipient') && j.entry?.event) {
      const messages = j.steps.filter((s) => s.message).map((s) => ({ key: s.key, raw: s.raw, path: s.path }));
      for (const r of otherRecipients(doc, j.at, { messages }, j.entry.event, j.entry.event)) ed.set(r.path, r.want);
    }
  }
  if (picked.has('button')) {
    const wanted = new Map<string, { asset: string; name: string; button: string; was: string; now: string; steps: Step[] }>();
    const torn = new Set<string>();
    for (const s of j.steps) {
      const f = buttonFaults(j, s, w);
      for (const { button, word } of f?.pairs ?? []) {
        const id = f!.message.message!.asset;
        const key = `${id} ${button.key}`;
        const at = wanted.get(key);
        if (at && at.now !== word) torn.add(key);
        if (at) at.steps.push(f!.message);
        else wanted.set(key, { asset: id, name: w.assets.get(id)?.name ?? '', button: button.key, was: button.sends, now: word, steps: [f!.message] });
      }
    }
    // The same message before another wait may be right there: changing it would break that one.
    for (const s of j.steps) {
      const m = s.reply && messageBefore(j, s);
      if (m && s.reply) for (const [key, x] of wanted) if (x.asset === m.message!.asset && s.reply.keywords.some((k) => hears(k, x.was))) torn.add(key);
    }
    for (const [key, x] of wanted) {
      const a = w.assets.get(x.asset);
      if (torn.has(key)) left.push(`${x.name || `Message ${x.asset}`}: the waits after it expect different things from the same button.`);
      else if (!a) left.push(`${x.name || `Message ${x.asset}`}: it wasn’t read from Content Builder, so its button can’t be changed.`);
      else if (file) setAsset(ed, x);
      else assets.push({ asset: x.asset, name: x.name, kind: 'button', key: x.button, was: x.was, now: x.now });
      if (!torn.has(key) && a) for (const s of x.steps) for (const p of payloads(s, x.was)) ed.set(p, x.now);
    }
  }
  if (picked.has('column'))
    for (const s of j.steps)
      for (const f of s.sets) {
        const x = extensionOf(w, f.extension);
        if (!x || columnOf(x, f.column)) continue;
        const name = nearest(f.column, x.columns.map((c) => c.name));
        const was = ed.get([...f.path, 'field']);
        const mark = `name:${f.column}`;
        if (!name) left.push(`${s.name}: no column of ${x.name} looks like “${f.column}”.`);
        else ed.set([...f.path, 'field'], typeof was === 'string' && was.includes(mark) ? was.replace(mark, `name:${name}`) : columnOf(x, name)!.id || name);
      }
  if (picked.has('spelling')) {
    const best = new Map<string, string>();
    // By data extension: another one can want the other spelling.
    const id = (extension: string, column: string, value: string) => JSON.stringify([extension.toLowerCase(), column.toLowerCase(), fold(value)]);
    for (const c of writtenValues(j, w)) {
      const by = new Map<string, [string, number][]>();
      for (const [v, steps] of c.values) if (fold(v)) by.set(fold(v), [...(by.get(fold(v)) ?? []), [v, steps.length]]);
      for (const all of by.values()) {
        if (all.length < 2) continue;
        all.sort((a, b) => b[1] - a[1]);
        if (all[0][1] === all[1][1]) left.push(`${c.name} in ${c.extension}: “${all[0][0]}” and “${all[1][0]}” are used equally often, so OreiOne can’t tell which one is right.`);
        else best.set(id(c.extension, c.name, all[0][0]), all[0][0]);
      }
    }
    for (const s of j.steps)
      for (const f of s.sets) {
        const x = extensionOf(w, f.extension);
        const now = best.get(id(x?.name || f.extension, (x && columnOf(x, f.column)?.name) || f.column, f.value));
        if (now !== undefined && now !== f.value) ed.set([...f.path, 'value'], now);
      }
  }
  const changes = ed.changes();
  return { doc: ed.doc, changes, lines: linesOf(j, w, changes), assets, left, strays: ed.strays() };
}
function setAsset(ed: Editor, x: { asset: string; button: string; now: string }) {
  ed.set(['entities', 'assets', x.asset, 'data', ...buttonPath(x.button)], x.now);
}

/** The fixed file's text. It's read again and compared before it's given: a file that isn't what was meant is never written. */
export function fixedFile(content: string, o: Opened, j: Journey, plan: Plan): { content: string; again: Opened; problems: string[] } {
  if (plan.strays.length) throw new Error(`Something else would change too (${plan.strays[0].join('/')}), so nothing was written.`);
  const out = patch(content, plan.changes);
  const again = openFile(out);
  if (JSON.stringify(again.doc) !== JSON.stringify(ordered(again.doc, plan.doc))) throw new Error('The fixed file wouldn’t be what was planned, so nothing was written.');
  return { content: out, again, problems: j.source === 'package' ? verifyPackage(o.doc, again.doc, j.at) : [] };
}
/** `b` with its keys in the order of `a`, so two equal documents give the same text. */
function ordered(a: unknown, b: unknown): unknown {
  if (Array.isArray(b)) return b.map((x, i) => ordered(Array.isArray(a) ? a[i] : undefined, x));
  if (!b || typeof b !== 'object') return b;
  const x = b as Raw;
  const first = a && typeof a === 'object' ? Object.keys(a).filter((k) => Object.hasOwn(x, k)) : [];
  return Object.fromEntries([...new Set([...first, ...Object.keys(x)])].map((k) => [k, ordered((a as Raw | undefined)?.[k], x[k])]));
}

// ---------------------------------------------------------------------------
// Two versions of the same journey in an account
// ---------------------------------------------------------------------------

/** What Marketing Cloud makes itself, so it's different in every version. */
const OWN = new Set(['id', 'definitionId', 'version', 'status', 'createdDate', 'modifiedDate', 'lastPublishedDate', 'stats', 'healthStats', 'scheduledStatus']);
const strip = (o: Raw, keys: string[]): Raw => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
const part = (a: Raw): Raw => ({
  ...strip(a, ['id']),
  ...(a.arguments ? { arguments: strip(obj(a.arguments), ['waitDefinitionId', 'filterResult']) } : {}),
  ...(a.configurationArguments ? { configurationArguments: strip(obj(a.configurationArguments), ['filterDefinitionId', 'activityId', 'definitionId']) } : {}),
});
/** A journey without what Marketing Cloud fills in itself, to compare what was meant with what's there. */
export function comparable(raw: Raw): Raw {
  const out = strip(raw, [...OWN]);
  for (const k of ['activities', 'triggers', 'exits', 'goals']) if (Array.isArray(out[k])) out[k] = list(out[k]).map(part);
  return out;
}
/** The name a backup gets: `Welcome v4 2026-12-28 1530`. */
export const backupName = (j: Pick<Journey, 'name' | 'version'>, now = new Date()) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${j.name} v${j.version} ${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}${p(now.getMinutes())}`;
};
