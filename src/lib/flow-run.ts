// Runs a flow that a form starts, for tests only: these answers in, these records, this consent, these emails out.
// Its rules are the ones of docs/claude/form-flows.md, each tried on a sandbox. Anything else throws: what's new has to
// be tried for real first, and then gets its rule here.

import { readXml, type El } from './xml';

export type V = string | number | boolean | null;
type Rec = Record<string, V>;
export interface Org {
  /** What a search finds. */
  find?: (object: string, by: Rec) => Rec | null;
  /** Why Salesforce refuses a step on an object, or an action. Empty: it doesn't. */
  refuse?: (what: string, values: Rec, step: string) => string;
  /** The flows it can call, by name. */
  flows?: Record<string, string>;
}
export interface Ran {
  /** Every step, in order. */
  steps: string[];
  /** `id` for a record that was there already. */
  saved: { object: string; id?: V; values: Rec }[];
  consent: Rec[];
  mail: { to: V; subject: V; text: string }[];
  /** Where it ended before its end, and why. Nobody hears of that. */
  stopped: string;
}
/** What stops a step in a real run: its fault path follows, or the run ends there. */
class Stop extends Error {}

// ---------------------------------------------------------------------------
// Formulas
// ---------------------------------------------------------------------------

type Formula = { v: V } | { ref: string } | { f: string; a: Formula[] };
/** A text in a formula has 255 characters at most. */
const LONGEST = 255;
function parse(text: string): Formula {
  const tokens = [...text.matchAll(/"((?:\\.|[^"\\])*)"|\{!([^}]+)\}|(\d+(?:\.\d+)?)|([A-Za-z]+)|(\S)/g)];
  let i = 0;
  const sign = (s: string): boolean => tokens[i]?.[5] === s && !!++i;
  const one = (): Formula => {
    const [, quoted, ref, digits, word] = tokens[i++] ?? [];
    if (quoted !== undefined && quoted.length <= LONGEST) return { v: quoted.replace(/\\(.)/g, '$1') };
    if (ref) return { ref };
    if (digits) return { v: Number(digits) };
    if (word === 'NULL') return { v: null };
    if (!word || !sign('(')) throw new Error(`This formula can’t be read: ${text}`);
    const a: Formula[] = [];
    while (!sign(')')) { a.push(whole()); sign(','); }
    return { f: word, a };
  };
  const signs = (all: string[], next: () => Formula) => (): Formula => {
    let left = next();
    for (let s = all.find(sign); s; s = all.find(sign)) left = { f: s, a: [left, next()] };
    return left;
  };
  const whole = signs(['=', '>'], signs(['&'], signs(['+', '-'], one)));
  const got = whole();
  if (i < tokens.length) throw new Error(`This formula goes on after its end: ${text}`);
  return got;
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;
const str = (v: V) => (v === null ? '' : String(v));
const real = (day: string) => /^\d{4}-\d\d-\d\d$/.test(day) && !!new Date(`${day}T00:00:00Z`).toJSON()?.startsWith(day);
const fine = (ok: boolean, f: string, v: V) => { if (!ok) throw new Stop(`${f} of “${str(v)}”.`); };
const FUNCTIONS: Record<string, (...a: V[]) => V> = {
  '&': (a, b) => str(a) + str(b), '=': (a, b) => str(a) === str(b), '>': (a, b) => Number(a) > Number(b), '+': (a, b) => Number(a) + Number(b), '-': (a, b) => Number(a) - Number(b),
  AND: (...a) => a.every(Boolean), OR: (...a) => a.some(Boolean), NOT: (a) => !a,
  // An empty text isn't blank. TRIM turns it into nothing, which is.
  ISBLANK: (a) => a === null, TRIM: (a) => str(a).trim() || null,
  LOWER: (a) => (a === null ? null : str(a).toLowerCase()), LEN: (a) => str(a).length, LEFT: (a, n) => str(a).slice(0, Number(n)), MID: (a, from, n) => str(a).slice(Number(from) - 1, Number(from) - 1 + Number(n)),
  FIND: (a, b) => str(b).indexOf(str(a)) + 1, CONTAINS: (a, b) => str(a).includes(str(b)), SUBSTITUTE: (a, from, to) => str(a).replaceAll(str(from), str(to)),
  REGEX: (a, r) => new RegExp(`^(?:${str(r)})$`).test(str(a)), ISNUMBER: (a) => NUMBER.test(str(a)),
  VALUE: (a) => (fine(NUMBER.test(str(a)), 'VALUE', a), Number(a)),
  DATEVALUE: (a) => (fine(real(str(a)), 'DATEVALUE', a), a),
  DATETIMEVALUE: (a) => (fine(real(str(a).slice(0, 10)) && /^.{10} \d\d:\d\d:\d\d$/.test(str(a)), 'DATETIMEVALUE', a), `${str(a).replace(' ', 'T')}Z`),
};

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

const kids = (e: El, tag: string) => e.kids.filter((k) => k.tag === tag);
const at = (e: El | undefined, ...path: string[]) => path.reduce<El | undefined>((x, tag) => x?.kids.find((k) => k.tag === tag), e);
const textOf = (e: El | undefined, ...path: string[]) => at(e, ...path)?.text ?? '';
/** What people type arrives as HTML, with a backslash before every semicolon. */
const arrives = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? '&#39;').replaceAll(';', '\\;');
const LINK = ' You can look up ExceptionCode values in the <a href="https://developer.salesforce.com/">SOAP API Developer Guide</a>.';

/** `answers`: what people typed, by the name it's sent as. What isn't in it wasn't sent. */
export function runFlow(file: string, answers: Record<string, string>, org: Org = {}): Ran {
  const ran: Ran = { steps: [], saved: [], consent: [], mail: [], stopped: '' };

  const play = (xml: string, given: Rec, byForm: boolean): Rec => {
    const flow = readXml(xml);
    const steps = new Map(flow.kids.filter((k) => k.tag !== 'start' && at(k, 'locationX')).map((k) => [textOf(k, 'name'), k]));
    const formulas = new Map(kids(flow, 'formulas').map((f) => [textOf(f, 'name'), parse(textOf(f, 'expression'))]));
    const templates = new Map(kids(flow, 'textTemplates').map((x) => [textOf(x, 'name'), textOf(x, 'text')]));
    /** Its variables, and what each step found or made. */
    const held = new Map<string, V | Rec>(kids(flow, 'variables').map((v) => [textOf(v, 'name'), given[textOf(v, 'name')] ?? null]));
    let fault = '';

    const read = (name: string): V => {
      if (name.startsWith('$Form.') && byForm) return name.slice(6) in answers ? arrives(answers[name.slice(6)]!) : null;
      if (name === '$Flow.FaultMessage') return fault;
      if (formulas.has(name)) return work(formulas.get(name)!);
      if (templates.has(name)) return filled(templates.get(name)!);
      const [own, field] = name.split('.');
      const v = held.get(own!);
      if (v === undefined || (field ? v === null || typeof v !== 'object' : v !== null && typeof v === 'object')) throw new Error(`${name} can’t be read here.`);
      return field ? ((v as Rec)[field] ?? null) : (v as V);
    };
    const filled = (text: string) => text.replace(/\{!([^}]+)\}/g, (_, name: string) => str(read(name)));
    const work = (f: Formula): V => {
      if ('v' in f) return f.v;
      if ('ref' in f) return read(f.ref);
      // Only the branch it needs. OR and AND work out all they have.
      if (f.f === 'IF') return work(work(f.a[0]!) ? f.a[1]! : f.a[2]!);
      const does = FUNCTIONS[f.f];
      if (!does) throw new Error(`Nobody tried ${f.f} in such a flow yet.`);
      const [first] = f.a;
      const got = f.a.map(work);
      if ((f.f === 'REGEX' || f.f === 'ISNUMBER') && first && 'ref' in first && !str(got[0])) throw new Stop(`${f.f} of nothing.`);
      return does(...got);
    };
    const value = (e: El | undefined): V => {
      const v = e?.kids[0];
      if (v?.tag === 'elementReference') return read(v.text);
      if (v?.tag === 'apexValue') return filled(v.text);
      if (v?.tag === 'booleanValue') return v.text === 'true';
      if (v?.tag === 'stringValue') return v.text;
      throw new Error(`Nobody tried a ${v?.tag} in such a flow yet.`);
    };
    const values = (s: El, tag: string, by: string): Rec => Object.fromEntries(kids(s, tag).map((x) => [textOf(x, by), value(at(x, 'value'))]));
    const send = (what: string, given: Rec, step: string) => { const why = org.refuse?.(what, given, step); if (why) throw new Stop(why); };

    /** Does a step, and says which connector leads on. */
    const go = (name: string, s: El): El | undefined => {
      const object = textOf(s, 'object');
      if (s.tag === 'assignments') {
        if (kids(s, 'assignmentItems').some((x) => textOf(x, 'operator') !== 'Assign')) throw new Error(`Nobody tried what ${name} does.`);
        // Worked out from the values before this step, all of them.
        for (const [to, v] of Object.entries(values(s, 'assignmentItems', 'assignToReference'))) held.set(to, v);
      } else if (s.tag === 'decisions') {
        // The first outcome that fits. Capitals make no difference to a decision, unlike to a formula (tried).
        const same = (a: V, b: V) => (typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b);
        const holds = (c: El): boolean => {
          const [left, right, by] = [textOf(c, 'leftValueReference'), value(at(c, 'rightValue')), textOf(c, 'operator')];
          if (!['IsNull', 'EqualTo'].includes(by) || (by === 'IsNull' && !held.has(left))) throw new Error(`Nobody tried what ${name} asks.`);
          return by === 'IsNull' ? (held.get(left) === null) === right : same(read(left), right);
        };
        const rule = kids(s, 'rules').find((r) => {
          const all = kids(r, 'conditions').map(holds);
          if (all.length > 1 && textOf(r, 'conditionLogic') !== 'or') throw new Error(`Nobody tried what ${name} asks.`);
          return all.some(Boolean);
        });
        return rule ? at(rule, 'connector') : at(s, 'defaultConnector');
      } else if (s.tag === 'recordLookups') {
        const by = values(s, 'filters', 'field');
        send(object, by, name);
        held.set(name, org.find?.(object, by) ?? null);
      } else if (s.tag === 'recordCreates' || s.tag === 'recordUpdates') {
        const given = values(s, 'inputAssignments', 'field');
        send(object, given, name);
        ran.saved.push({ object, ...(s.tag === 'recordUpdates' ? { id: values(s, 'filters', 'field').Id! } : {}), values: given });
        held.set(name, { Id: `${object} of ${name}` });
      } else if (s.tag === 'subflows') {
        const called = org.flows?.[textOf(s, 'flowName')];
        if (!called) throw new Stop(`There is no active ${textOf(s, 'flowName')}.`);
        const back = play(called, values(s, 'inputAssignments', 'name'), false);
        for (const x of kids(s, 'outputAssignments')) held.set(textOf(x, 'assignToReference'), back[textOf(x, 'name')] ?? null);
      } else if (s.tag === 'actionCalls') {
        const given = values(s, 'inputParameters', 'name');
        const action = textOf(s, 'actionType');
        if (action === 'invocableApplyLeadAssignmentRules' ? byForm : !['emailSimple', 'createConsent'].includes(action)) throw new Error(`Salesforce refuses ${action} here, or nobody tried it.`);
        send(action, given, name);
        if (action === 'emailSimple') ran.mail.push({ to: given.emailAddresses!, subject: given.emailSubject!, text: str(given.emailBody) });
        if (action === 'createConsent') {
          let asked: { recordList: Rec[] };
          try { asked = JSON.parse(str(given.consentRequest)) as typeof asked; } catch { throw new Stop('The request isn’t written right.'); }
          ran.consent.push(...asked.recordList);
        }
      } else throw new Error(`Nobody tried ${s.tag} in such a flow yet.`);
      return at(s, 'connector');
    };

    let next = textOf(flow, 'start', 'connector', 'targetReference');
    while (next && !ran.stopped) {
      const name = next;
      const s = steps.get(name);
      if (!s || ran.steps.includes(name)) throw new Error(s ? `It comes back to ${name}.` : `There is no step ${name}.`);
      ran.steps.push(name);
      try {
        next = textOf(go(name, s), 'targetReference');
      } catch (e) {
        if (!(e instanceof Stop)) throw e;
        fault = e.message + LINK;
        next = textOf(s, 'faultConnector', 'targetReference');
        if (!next) ran.stopped = `${name}: ${e.message}`;
      }
    }
    return Object.fromEntries([...held].filter((x): x is [string, V] => x[1] === null || typeof x[1] !== 'object'));
  };
  play(file, {}, true);
  return ran;
}
