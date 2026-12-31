// What a form's flow says, read from its metadata: its steps, where each one goes, what it writes, and which answers of
// the form a value is made of. The checks (form-desk.ts) and the tests of a form (form-desk-try.ts) ask this.

import type { Row } from './loyalty';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {});
const list = (v: unknown): Row[] => (Array.isArray(v) ? v.map(obj) : []);

/** A value in a flow: a reference, a text that can have `{!references}` in it, or a plain value as text. */
export type Val = { ref: string } | { text: string } | null;

const KINDS = {
  decisions: 'decision', recordLookups: 'lookup', recordCreates: 'create', recordUpdates: 'update', recordDeletes: 'delete', actionCalls: 'action', assignments: 'assignment', subflows: 'subflow',
} as const;
export type Kind = (typeof KINDS)[keyof typeof KINDS] | 'other';

export interface Rule {
  label: string;
  /** Empty: the flow ends there. */
  to: string;
  logic: string;
  conditions: { left: string; operator: string; right: Val }[];
}
export interface El {
  name: string;
  label: string;
  kind: Kind;
  /** The object it reads or writes, or the action it calls. */
  what: string;
  /** Where it goes, its fault path left out. An empty name: the flow ends there. */
  next: string[];
  fault: string;
  rules: Rule[];
  raw: Row;
}
export interface Write {
  el: El;
  object: string;
  field: string;
  value: Val;
}
export interface Shape {
  api: string;
  label: string;
  /** The form it listens to, as flows name content. */
  form: string;
  trigger: string;
  start: string;
  els: Map<string, El>;
  formulas: Map<string, { type: string; expression: string }>;
  templates: Map<string, string>;
  constants: Map<string, Val>;
  /** The object of each variable that holds a record. */
  records: Map<string, string>;
  /** Everything a variable, or a field of a record variable, is ever given. */
  given: Map<string, Val[]>;
  writes: Write[];
  raw: Row;
  /** The flows it calls and the ones those call, by name in lower case. Only on the flow a form starts, once they're read. */
  called?: ReadonlyMap<string, { shape: Shape | null }>;
}

export function readVal(v: unknown): Val {
  const o = obj(v);
  if (str(o.elementReference)) return { ref: str(o.elementReference) };
  for (const k of ['stringValue', 'apexValue', 'formulaExpression', 'dateValue', 'dateTimeValue']) if (typeof o[k] === 'string') return { text: o[k] };
  if (typeof o.numberValue === 'number') return { text: String(o.numberValue) };
  return typeof o.booleanValue === 'boolean' ? { text: String(o.booleanValue) } : null;
}
const REFS = /\{!([^{}]+)\}/g;
export const refsIn = (v: Val): string[] => (!v ? [] : 'ref' in v ? [v.ref] : [...v.text.matchAll(REFS)].map((m) => m[1]!.trim()));

const target = (v: unknown) => str(obj(v).targetReference);
const ALSO = ['nextValueConnector', 'noMoreValuesConnector'];

/** Null: that isn't a flow's metadata. */
export function readShape(api: string, metadata: unknown): Shape | null {
  const m = obj(metadata);
  if (!Object.keys(m).length) return null;
  const els = new Map<string, El>();
  for (const [key, of] of Object.entries(m))
    for (const e of list(of)) {
      // Whatever has a place on the canvas is a step, also one of a kind that isn't known here.
      if (!str(e.name) || !('connector' in e || 'locationX' in e || key in KINDS)) continue;
      const kind: Kind = key in KINDS ? KINDS[key as keyof typeof KINDS] : 'other';
      const rules = list(e.rules).map((r): Rule => ({ label: str(r.label) || str(r.name), to: target(r.connector), logic: str(r.conditionLogic) || 'and', conditions: list(r.conditions).map((c) => ({ left: str(c.leftValueReference), operator: str(c.operator), right: readVal(c.rightValue) })) }));
      const next = kind === 'decision' ? [...rules.map((r) => r.to), target(e.defaultConnector)] : [target(e.connector), ...ALSO.map((k) => target(e[k])), target(e.defaultConnector), ...list(e.waitEvents).map((w) => target(w.connector)), ...rules.map((r) => r.to)].filter((x, i) => x || i === 0);
      els.set(str(e.name), { name: str(e.name), label: str(e.label) || str(e.name), kind, what: str(e.object) || str(e.actionType) || str(e.flowName), next, fault: target(e.faultConnector), rules, raw: e });
    }
  const start = obj(m.start);
  const given = new Map<string, Val[]>();
  const give = (to: string, v: Val) => given.set(to, [...(given.get(to) ?? []), v]);
  for (const v of list(m.variables)) if (readVal(v.value)) give(str(v.name), readVal(v.value));
  for (const e of els.values()) if (e.kind === 'assignment') for (const i of list(e.raw.assignmentItems)) give(str(i.assignToReference), readVal(i.value));
  const records = new Map(list(m.variables).filter((v) => str(v.objectType)).map((v) => [str(v.name), str(v.objectType)]));
  const writes: Write[] = [];
  for (const el of els.values()) {
    if (el.kind !== 'create' && el.kind !== 'update') continue;
    for (const i of list(el.raw.inputAssignments)) writes.push({ el, object: el.what, field: str(i.field), value: readVal(i.value) });
    const from = str(el.raw.inputReference);
    if (!from) continue;
    el.what ||= records.get(from) ?? '';
    for (const [to, values] of given) if (to.startsWith(`${from}.`) && !to.slice(from.length + 1).includes('.')) for (const value of values) writes.push({ el, object: el.what, field: to.slice(from.length + 1), value });
  }
  return {
    api, label: str(m.label) || api, form: str(start.form), trigger: str(start.triggerType), start: target(start.connector) || str(m.startElementReference), els, given, writes, raw: m, records,
    formulas: new Map(list(m.formulas).map((f) => [str(f.name), { type: str(f.dataType), expression: str(f.expression) }])),
    templates: new Map(list(m.textTemplates).map((x) => [str(x.name), str(x.text)])),
    constants: new Map(list(m.constants).map((c) => [str(c.name), readVal(c.value)])),
  };
}

// ---------------------------------------------------------------------------
// The flows it calls
// ---------------------------------------------------------------------------

/** The step that calls a flow, in the flow it's in, and who calls that one. */
export interface Caller {
  s: Shape;
  el: El;
  up: Caller | null;
}
/** A flow and the ones it calls, however deep, each with who calls it. */
export function withCalled(s: Shape): { s: Shape; up: Caller | null }[] {
  const from = (s: Shape, up: Caller | null, over: ReadonlySet<string>, all: Shape['called']): { s: Shape; up: Caller | null }[] => {
    const live = reach(s, s.start);
    return [{ s, up }, ...[...s.els.values()].flatMap((el) => {
      const name = el.what.toLowerCase();
      const called = el.kind === 'subflow' && live.has(el.name) && !over.has(name) ? all?.get(name)?.shape : null;
      return called ? from(called, { s, el, up }, new Set([...over, name]), all) : [];
    })];
  };
  return from(s, null, new Set(), s.called);
}
/** What the caller puts into something this flow doesn't fill in itself. For a field of a record: that field of the caller's record. */
function handed(ref: string, up: Caller | null): Val[] {
  const [base, ...path] = ref.split('.');
  return !up ? [] : list(up.el.raw.inputAssignments).filter((i) => str(i.name) === base).map((i) => {
    const v = readVal(i.value);
    return v && 'ref' in v && path.length ? { ref: [v.ref, ...path].join('.') } : v;
  });
}
/** The fields a caller has filled in of the record it hands over as `name`. */
const handedFields = (name: string, up: Caller | null): string[] =>
  !up ? [] : handed(name, up).flatMap(refsIn).flatMap((from) => [...[...up.s.given.keys()].filter((k) => k.startsWith(`${from}.`)).map((k) => k.slice(from.length + 1)), ...handedFields(from, up.up)]).filter((f) => !f.includes('.'));
/** What its steps write, with what the caller had put into the records. */
export function writesOf(s: Shape, up: Caller | null): Write[] {
  const more = [...s.els.values()].flatMap((el): Write[] => {
    const from = el.kind === 'create' || el.kind === 'update' ? str(el.raw.inputReference) : '';
    return [...new Set(handedFields(from, up))].filter((field) => !s.writes.some((w) => w.el === el && w.field === field)).map((field) => ({ el, object: el.what, field, value: { ref: `${from}.${field}` } }));
  });
  return [...s.writes, ...more];
}

// ---------------------------------------------------------------------------
// Where a value comes from
// ---------------------------------------------------------------------------

const fieldOf = (ref: string) => /^\$Form\.(\w+)/.exec(ref)?.[1] ?? '';
/** What a reference stands for, one step back. */
function behind(s: Shape, ref: string): string[] {
  const base = ref.split('.')[0]!;
  const formula = s.formulas.get(ref);
  if (formula) return refsIn({ text: formula.expression });
  const template = s.templates.get(ref);
  if (template !== undefined) return refsIn({ text: template });
  return [...(s.given.get(ref) ?? []), ...(ref === base ? [] : (s.given.get(base) ?? [])), s.constants.get(ref) ?? null].flatMap(refsIn);
}
/** The answers of the form that a value is made of, through variables, formulas and templates. Not through records the flow looked up. */
export function answersIn(s: Shape, refs: readonly string[], up: Caller | null = null): Set<string> {
  const out = new Set<string>();
  const seen = new Set<string>();
  const left = [...refs];
  for (let ref = left.pop(); ref !== undefined; ref = left.pop()) {
    if (seen.has(ref)) continue;
    seen.add(ref);
    if (fieldOf(ref)) out.add(fieldOf(ref));
    else left.push(...behind(s, ref));
    if (up) for (const a of answersIn(up.s, handed(ref, up).flatMap(refsIn), up.up)) out.add(a);
  }
  return out;
}
/** Every answer the flow reads anywhere. */
export const answersRead = (s: Shape): Set<string> => new Set([...JSON.stringify(s.raw).matchAll(/\$Form\.(\w+)/g)].map((m) => m[1]!));

/** The fixed texts a value can be. What a formula makes isn't known from here. */
export function textsOf(s: Shape, v: Val, up: Caller | null = null, seen: ReadonlySet<string> = new Set()): string[] {
  if (!v) return [];
  if ('text' in v) return refsIn(v).length ? [] : [v.text];
  if (seen.has(v.ref)) return [];
  const next = new Set([...seen, v.ref]);
  return [...new Set([...[...(s.given.get(v.ref) ?? []), s.constants.get(v.ref) ?? null].flatMap((x) => textsOf(s, x, up, next)), ...(up ? handed(v.ref, up).flatMap((x) => textsOf(up.s, x, up.up)) : [])])];
}

/** Undoes what Salesforce does to an answer on its way in: `Acme &amp\; Sons`. */
const UNDOES = /SUBSTITUTE[\s\S]*(&amp|&#39|\\;)/i;
/** Puts an answer in small letters. */
export const LOWERS = /\bLOWER\s*\(/i;
/** The answers that reach a value the way they arrived: with nothing that undoes the HTML in them, or whatever else `undoes` looks for. */
export function rawAnswers(s: Shape, v: Val, undoes: RegExp = UNDOES, up: Caller | null = null, seen: ReadonlySet<string> = new Set()): Set<string> {
  const out = new Set<string>();
  for (const ref of refsIn(v)) {
    if (seen.has(ref)) continue;
    const next = new Set([...seen, ref]);
    if (fieldOf(ref)) {
      out.add(fieldOf(ref));
      continue;
    }
    const f = s.formulas.get(ref);
    if (f && undoes.test(f.expression)) continue;
    const from: Val[] = f ? [{ text: f.expression }] : s.templates.has(ref) ? [{ text: s.templates.get(ref)! }] : (s.given.get(ref) ?? []);
    // A variable that's read first and cleaned after counts as clean.
    const each = from.map((x) => ({ raw: rawAnswers(s, x, undoes, up, next), all: answersIn(s, refsIn(x), up) }));
    if (up) for (const x of handed(ref, up)) each.push({ raw: rawAnswers(up.s, x, undoes, up.up), all: answersIn(up.s, refsIn(x), up.up) });
    for (const { raw } of each) for (const a of raw) if (!each.some((e) => e.all.has(a) && !e.raw.has(a))) out.add(a);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The way through the flow
// ---------------------------------------------------------------------------

/** Every step someone can come to from `from`, itself included. `not` steps aren't walked through. */
export function reach(s: Shape, from: string, not: (el: El) => boolean = () => false): Set<string> {
  const out = new Set<string>();
  const left = [from];
  for (let name = left.pop(); name !== undefined; name = left.pop()) {
    const el = s.els.get(name);
    if (!el || out.has(name)) continue;
    out.add(name);
    if (!not(el)) left.push(...el.next, el.fault);
  }
  return out;
}
/** Whether a decision keeps some people away from a step, and lets others through. */
const parts = (s: Shape, d: El, to: string) => {
  const open = [...new Set(d.next)].map((n) => reach(s, n).has(to));
  return open.includes(true) && open.includes(false);
};
/** The answers a decision looks at. */
export const asksAbout = (s: Shape, d: El, up: Caller | null = null): Set<string> => answersIn(s, d.rules.flatMap((r) => r.conditions.flatMap((c) => [c.left, ...refsIn(c.right)])), up);

/** The answers that decide whether someone comes to a step: of the decisions on the way, those that some don't get past. */
export function decidedBy(s: Shape, el: El, up: Caller | null = null): Set<string> {
  const out = up ? decidedBy(up.s, up.el, up.up) : new Set<string>();
  for (const d of s.els.values()) if (d.kind === 'decision' && d !== el && reach(s, s.start).has(d.name) && parts(s, d, el.name)) for (const a of asksAbout(s, d, up)) out.add(a);
  return out;
}
/** Whether everyone who comes to a step got past a decision about one of these answers. */
export const askedFirst = (s: Shape, el: El, answers: ReadonlySet<string>, up: Caller | null = null): boolean =>
  !reach(s, s.start, (d) => d.kind === 'decision' && [...asksAbout(s, d, up)].some((a) => answers.has(a)) && parts(s, d, el.name)).has(el.name) || (!!up && askedFirst(up.s, up.el, answers, up.up));

const PEOPLE = new Set(['Lead', 'Contact']);
export const savesPerson = (el: El): boolean => (el.kind === 'create' || el.kind === 'update') && PEOPLE.has(el.what);
/** Whether a person isn't saved when this step stops: some come to it unsaved, and no fault path saves them after all. `saves` also knows the
 * subflows that save someone. */
export function losesPerson(s: Shape, el: El, saves: (el: El) => boolean = savesPerson, up: Caller | null = null): boolean {
  // A subflow is all or nothing: a step that stops there undoes what it had saved, and what its own subflows had (tried).
  if (up && !el.fault) return losesPerson(up.s, up.el, saves, up.up);
  const unsaved = (s: Shape, el: El, up: Caller | null): boolean => reach(s, s.start, (e) => e !== el && saves(e)).has(el.name) && (!up || unsaved(up.s, up.el, up.up));
  // Someone who gets here and has nothing saved after it either isn't lost by this step.
  const later = (s: Shape, from: readonly string[], up: Caller | null): boolean => from.some((f) => [...reach(s, f)].some((n) => saves(s.els.get(n)!))) || (!!up && later(up.s, up.el.next, up.up));
  return unsaved(s, el, up) && later(s, [el.name], up) && !(el.fault && later(s, [el.fault], up));
}

/** Which steps use a formula, straight or through others. */
export function usersOf(s: Shape, formula: string): El[] {
  const uses = (ref: string, seen: Set<string>): boolean => {
    if (ref === formula) return true;
    if (seen.has(ref)) return false;
    seen.add(ref);
    const text = s.formulas.get(ref)?.expression ?? s.templates.get(ref);
    return text !== undefined && refsIn({ text }).some((r) => uses(r, seen));
  };
  return [...s.els.values()].filter((el) => refsOf(el).some((r) => uses(r, new Set())));
}
/** Every reference in a step. */
export function refsOf(el: El): string[] {
  const out: string[] = [];
  const walk = (x: unknown, key = ''): void => {
    if (typeof x === 'string') out.push(...(key === 'elementReference' || key === 'leftValueReference' ? [x] : refsIn({ text: x })));
    else if (Array.isArray(x)) x.forEach((y) => walk(y, key));
    else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) walk(y, k);
  };
  walk(el.raw);
  return out;
}
/** Which fields of the org an answer ends up in, also through the flows it calls: only values made of that one answer. */
export function landsIn(s: Shape): { answer: string; object: string; field: string; el: string }[] {
  const out: { answer: string; object: string; field: string; el: string }[] = [];
  for (const x of withCalled(s))
    for (const w of writesOf(x.s, x.up)) {
      const from = [...answersIn(x.s, refsIn(w.value), x.up)];
      if (from.length === 1 && !out.some((o) => o.answer === from[0] && o.object === w.object && o.field === w.field)) out.push({ answer: from[0]!, object: w.object, field: w.field, el: w.el.label });
    }
  return out;
}
