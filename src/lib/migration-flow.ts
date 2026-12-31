// The flow that saves what a form sends: one for each family, always a draft. It finds the contact, else the open
// lead, else makes a lead; adds the person to the campaign; and records consent only for someone who ticked the box.
// The shape follows flows that Flow Builder made for forms and form handlers.

import { consentRequest, type Target } from './consent-move';
import type { KnownHere } from './migration-family';
import { addressOf, consentLook, inputOf, nameTroubles, tellsIn, YES, type Family, type FormKind, type Mapped } from './migration-forms';
import type { KnownSpec } from './migration-known';
import type { FieldInfo } from './soql';

export interface FlowField {
  /** The name it arrives under. */
  input: string;
  label: string;
  multi: boolean;
  /** The choices its forms offer. */
  options?: string[];
  lead: FieldInfo | null;
  contact: FieldInfo | null;
}
export interface FlowSpec {
  name: string;
  label: string;
  kind: FormKind;
  /** The form or form handler it listens to, as flows name content. */
  form: string;
  fields: FlowField[];
  /** Everything it sends, for the email: what has no field in Salesforce is only there. */
  answers: { input: string; label: string }[];
  /** What it fills in by itself, for the form that was sent. Those are answers too. */
  known: KnownSpec | null;
  email: string;
  /** `field` empty: the hidden field holds the campaign's ID. */
  campaign: { input: string; field: string } | null;
  memberStatus: string;
  consent: { input: string; yes: string[]; target: Target } | null;
  rules: boolean;
  notify: string[];
  leadStatus: string;
}

export const MAX_ADDRESSES = 5;
/** Salesforce refuses the assignment rules in a flow that a form starts (tried), so a small flow of its own runs them, one for all families. */
export const ASSIGN_FLOW = 'Assign_lead_by_the_rules';
export const addresses = (s: string) => s.split(/[,;\s]+/).filter(Boolean);
const ADDRESS = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

export interface Drafted {
  spec: FlowSpec | null;
  /** Why it can't be written yet. */
  stops: string[];
  /** What it leaves out, or what to know first. */
  notes: string[];
}
const quoteAll = (names: readonly string[]) => names.map((n) => `“${n}”`).join(', ');
/** `form` is the new form in this org, and `inputs` are the names it has. Null when they couldn't be read. `here` is what the flow knows about each form. */
export function specOf(f: Family, form: string, mapped: readonly Mapped[], inputs: readonly string[] | null, targets: readonly Target[], here: KnownHere | null = null): Drafted {
  const stops: string[] = [];
  const notes: string[] = [];
  const what = f.kind === 'form' ? 'form' : 'form handler';
  const known = here?.spec ?? null;
  // What the flow fills in isn't looked for on the form.
  const has = (input: string) => !inputs || inputs.includes(input) || !!known?.fills.includes(input);
  const names = mapped.map((m) => ({ m, input: inputOf(m.field, f.names) }));
  const address = addressOf(mapped);
  const email = names.find(({ m }) => m === address);
  if (!form) stops.push(`Choose the new ${what}: the flow listens to it.`);
  if (!email) stops.push('Say which field is the email address: without it, nobody can be found.');
  else if (!has(email.input)) stops.push(`The new ${what} has no field named ${email.input}, which holds the email address.`);
  if (!/^[A-Za-z](?!.*__)[A-Za-z0-9_]*[A-Za-z0-9]$/.test(f.flow) || f.flow.length > 80) stops.push('Give the flow a name with letters, numbers and single underscores, starting with a letter, 80 at most.');
  stops.push(...nameTroubles(f, mapped));
  const bad = addresses(f.notify).filter((a) => !ADDRESS.test(a));
  if (bad.length) stops.push(`${quoteAll(bad)} ${bad.length === 1 ? 'isn’t an email address' : 'aren’t email addresses'}.`);
  if (!addresses(f.notify).length) stops.push('Say in step 4 who is told. What Salesforce refuses is only in that email.');
  if (addresses(f.notify).length > MAX_ADDRESSES) stops.push(`The notification goes to ${MAX_ADDRESSES} addresses at most. A mailing group counts as one.`);
  if (f.campaign.by === 'field' && !f.campaign.field) stops.push('Choose the campaign field that holds the identifier.');
  // Salesforce takes no longer one, and the run hangs at that step.
  if (f.campaign.by !== 'none' && f.memberStatus.length > 40) stops.push(`The member status “${f.memberStatus}” is too long: 40 characters at most.`);
  const tells = tellsIn(f);
  if (tells && !has(tells.input)) stops.push(`The new ${what} has no field named ${tells.input}, which ${known ? 'says which form was sent' : 'passes the campaign'}.`);
  stops.push(...(here?.stops ?? []));
  // Found by the identifier itself, or by the ID it filled in.
  const campaign = known && f.campaign.by === 'field' ? known.input : f.campaign.input;

  const absent = names.filter(({ input }) => !has(input) && input !== email?.input);
  if (absent.length) notes.push(`Left out, because the new ${what} doesn’t have them: ${absent.map((x) => x.input).join(', ')}.`);
  const nowhere = names.filter(({ m, input }) => !m.lead.field && !m.contact.field && has(input) && m.field.key !== f.consent.field);
  if (nowhere.length) notes.push(`Only in the email, because they have no field in this org: ${nowhere.map((x) => x.m.field.label).join(', ')}.`);

  const box = names.find(({ m }) => m.field.key === f.consent.field);
  const target = targets.find((t) => t.id === f.consent.target);
  const yes = words(f.consent.yes);
  let consent: FlowSpec['consent'] = null;
  if (!box) notes.push('It records no consent: no field for it was chosen.');
  else if (consentLook(box.m.field).no) stops.push(`Ticking “${box.m.field.label}” means no, so it can’t be the consent. Choose another field in step 4, or record none.`);
  // One flow serves all the forms, and it can't see that a yes came from one where nobody was asked.
  else if (box.m.field.unasked.length) stops.push(`Nobody is asked for “${box.m.field.label}” on ${quoteAll([...new Set(box.m.field.unasked)])}: it’s hidden or filled in already, and everybody would say yes. Take ${box.m.field.unasked.length === 1 ? 'that form' : 'those forms'} out of the family, or record no consent.`);
  else if (!has(box.input)) notes.push(`It records no consent: the new ${what} has no field named ${box.input}.`);
  else if (!target) notes.push('It records no consent: choose the subscription.');
  else if (!yes.length) notes.push('It records no consent: type what the box sends when it’s ticked.');
  else consent = { input: box.input, yes, target };

  if (stops.length || !email) return { spec: null, stops, notes };
  const answers = names.filter((x) => has(x.input)).map(({ m, input }) => ({ input, label: m.field.label }));
  for (const x of [tells, ...(known && f.campaign.by === 'id' ? [{ input: campaign, label: 'Campaign' }] : [])]) if (x && !answers.some((y) => y.input === x.input)) answers.push(x);
  return {
    stops, notes,
    spec: {
      name: f.flow, label: f.flow.replace(/_/g, ' '), kind: f.kind, form, answers, known, email: email.input, consent, rules: f.rules, notify: addresses(f.notify), leadStatus: f.leadStatus, memberStatus: f.memberStatus || 'Responded',
      campaign: f.campaign.by === 'none' ? null : { input: campaign, field: f.campaign.by === 'field' ? f.campaign.field : '' },
      fields: names.filter(({ m, input }) => (m.lead.field || m.contact.field) && has(input)).map(({ m, input }) => ({ input, label: m.field.label, multi: m.field.multi, options: m.field.options ?? [], lead: m.lead.field, contact: m.contact.field })),
    },
  };
}

// ---------------------------------------------------------------------------
// The steps
// ---------------------------------------------------------------------------

type Value = { ref: string } | { text: string } | { yes: boolean };
type Test = [left: string, operator: 'EqualTo' | 'IsNull', right: Value];
interface Do {
  tag: 'actionCalls' | 'assignments' | 'recordCreates' | 'recordLookups' | 'recordUpdates' | 'subflows';
  name: string;
  label: string;
  /** For whoever opens it in Flow Builder. */
  about?: string;
  /** Its tags in order. The connectors take their place in the alphabet, as Flow Builder saves them. */
  body: [tag: string, xml: string][];
  /** Can fail, and somebody hears why. */
  fails?: boolean;
  /** What to do instead when it fails. It then goes on, `past` this branch or with the step after this one. */
  rescue?: { steps: Step[]; past: boolean };
}
/** One outcome of a decision: any of its conditions leads there. */
interface Way {
  name: string;
  label: string;
  any: Test[];
  then: Step[];
}
interface Ask {
  tag: 'decisions';
  name: string;
  label: string;
  ways: Way[];
  otherwise: Step[];
  no: string;
}
/** Steps that belong together. When one of them fails and has no way of its own, `wrong` keeps why, and the flow goes on after them. */
interface Part {
  tag: 'part';
  steps: Step[];
  wrong: Do;
}
type Step = Do | Ask | Part;

export const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
export const value = (v: Value) => ('ref' in v ? `<elementReference>${v.ref}</elementReference>` : 'text' in v ? `<stringValue>${esc(v.text)}</stringValue>` : `<booleanValue>${v.yes}</booleanValue>`);
const filter = ([field, operator, v]: Test): [string, string] => ['filters', `<field>${field}</field><operator>${operator}</operator><value>${value(v)}</value>`];
const gives = (field: string, v: Value): [string, string] => ['inputAssignments', `<field>${field}</field><value>${value(v)}</value>`];
const input = (name: string, v: Value): [string, string] => ['inputParameters', `<name>${name}</name><value>${value(v)}</value>`];

const set = (name: string, label: string, items: [to: string, v: Value, operator?: string][]): Do => ({
  tag: 'assignments', name, label, body: items.map(([to, v, op = 'Assign']) => ['assignmentItems', `<assignToReference>${to}</assignToReference><operator>${op}</operator><value>${value(v)}</value>`]),
});
const get = (name: string, label: string, object: string, filters: Test[], logic = 'and', newest = false): Do => ({
  tag: 'recordLookups', name, label, fails: true,
  body: [['assignNullValuesIfNoRecordsFound', 'false'], ['filterLogic', logic], ...filters.map(filter), ['getFirstRecordOnly', 'true'], ['object', object], ...(newest ? ([['sortField', 'LastModifiedDate'], ['sortOrder', 'Desc']] as [string, string][]) : []), ['storeOutputAutomatically', 'true']],
});
const make = (name: string, label: string, object: string, values: [string, string][]): Do => ({ tag: 'recordCreates', name, label, fails: true, body: [...values, ['object', object], ['storeOutputAutomatically', 'true']] });
const update = (name: string, label: string, object: string, id: string, values: [string, string][]): Do => ({ tag: 'recordUpdates', name, label, fails: true, body: [['filterLogic', 'and'], filter(['Id', 'EqualTo', { ref: id }]), ...values, ['object', object]] });
const act = (name: string, label: string, action: string, params: [string, string][], out: boolean): Do => ({
  tag: 'actionCalls', name, label, fails: true,
  body: [['actionName', action], ['actionType', action], ['flowTransactionModel', 'CurrentTransaction'], ...params, ['nameSegment', action], ['offset', '0'], ...(out ? ([['storeOutputAutomatically', 'true']] as [string, string][]) : [])],
});
/** Another flow, with what it gets and what comes back. An error in there has no way out of here: it has to end well by itself. */
const call = (name: string, label: string, flow: string, params: [string, Value][], back: [name: string, to: string][]): Do => ({
  tag: 'subflows', name, label,
  body: [['flowName', flow], ...params.map(([n, v]): [string, string] => ['inputAssignments', `<name>${n}</name><value>${value(v)}</value>`]), ...back.map(([n, to]): [string, string] => ['outputAssignments', `<assignToReference>${to}</assignToReference><name>${n}</name>`])],
});
const RULES = 'invocableApplyLeadAssignmentRules';
const ask = (name: string, label: string, yes: string, test: Test, then: Step[], otherwise: Step[] = [], no = 'No'): Ask => ({ tag: 'decisions', name, label, ways: [{ name: yes, label: 'Yes', any: [test], then }], otherwise, no });

/** Every step with where it leads: a branch comes back to what follows it. A `detour` jumps back into the way it left. */
function connect(steps: readonly Step[], after: string | null, fault: (s: Do) => string, out: { tag: string; xml: string }[], detour = false): string | null {
  const to = (tag: string, name: string | null, jumps = detour && name === after): [string, string][] => (name ? [[tag, `${jumps ? '<isGoTo>true</isGoTo>' : ''}<targetReference>${name}</targetReference>`]] : []);
  let next = after;
  for (const s of [...steps].reverse()) {
    if (s.tag === 'part') {
      let faults = 0;
      const back = next;
      next = connect(s.steps, back, () => `${faults++ ? '<isGoTo>true</isGoTo>' : ''}<targetReference>${s.wrong.name}</targetReference>`, out);
      if (faults) connect([s.wrong], back, fault, out, true);
      continue;
    }
    const head = `${'about' in s && s.about ? `<description>${esc(s.about)}</description>` : ''}<name>${s.name}</name><label>${esc(s.label)}</label><locationX>0</locationX><locationY>0</locationY>`;
    if (s.tag === 'decisions') {
      const ways = s.ways.map((w) => ({ w, first: connect(w.then, next, fault, out) }));
      const no = connect(s.otherwise, next, fault, out);
      const tags = [
        ...to('defaultConnector', no), ['defaultConnectorLabel', s.no],
        ...ways.map(({ w, first }) => ['rules', [
          `<name>${w.name}</name><conditionLogic>${w.any.length > 1 ? 'or' : 'and'}</conditionLogic>`,
          ...w.any.map(([left, operator, right]) => `<conditions><leftValueReference>${left}</leftValueReference><operator>${operator}</operator><rightValue>${value(right)}</rightValue></conditions>`),
          ...to('connector', first).map(([t, x]) => `<${t}>${x}</${t}>`), `<label>${esc(w.label)}</label>`,
        ].join('')]),
      ];
      out.push({ tag: s.tag, xml: head + tags.map(([t, x]) => `<${t}>${x}</${t}>`).join('') });
    } else {
      const wrong = s.fails && !s.rescue ? fault(s) : '';
      const back = s.rescue?.past ? after : next;
      const way = s.rescue ? connect(s.rescue.steps, back, fault, out, true) : null;
      const tags = [...s.body, ...to('connector', next), ...to('faultConnector', way, way === back), ...(wrong ? ([['faultConnector', wrong]] as [string, string][]) : [])];
      tags.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      out.push({ tag: s.tag, xml: head + tags.map(([t, x]) => `<${t}>${x}</${t}>`).join('') });
    }
    next = s.name;
  }
  return next;
}

/** One tag per line, as Salesforce sends it. */
export function indent(xml: string): string {
  const out: string[] = [];
  let depth = 1;
  for (const m of xml.matchAll(/<(\/?)([A-Za-z]+)>([^<]*)(<\/\2>)?/g)) {
    if (m[1]) depth--;
    out.push('    '.repeat(depth) + (m[4] ? m[0] : `<${m[1]}${m[2]}>`));
    if (!m[1] && !m[4]) depth++;
  }
  return out.join('\n');
}

const quoted = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const PICK = /^(picklist|combobox)$/;
const NUMBER = /^(int|integer|long|double|currency|percent)$/;
/** A number that fits: one with too many digits, or 12.5 for a whole number, and Salesforce refuses the whole record (tried). */
const sized = (to: FieldInfo): string => {
  const whole = /^(int|integer|long)$/.test(to.type);
  const most = (whole ? to.digits : to.precision && to.precision - (to.scale ?? 0)) || (whole ? 9 : 18);
  return whole || to.scale === 0 ? `[+-]?[0-9]{1,${most}}` : `[+-]?([0-9]{1,${most}}([.][0-9]+)?|[.][0-9]+)`;
};
/** The same for a text that has to look like something, or can't be cut. */
function shaped(v: string, to: FieldInfo): string {
  const short = to.length ? `NOT(LEN(${v}) > ${to.length})` : '';
  if (to.type === 'email') return `AND(REGEX(TRIM(${v}), "[^@ ]+@[^@ ]+[.][^@ ]+"), NOT(LEN(${v}) > ${to.length || 80}))`;
  if (to.type === 'reference') return `REGEX(TRIM(${v}), "[A-Za-z0-9]{15}([A-Za-z0-9]{3})?")`;
  return /^(phone|url|picklist|combobox)$/.test(to.type) ? short : '';
}
/** A day that exists, written like 2026-12-31. */
const DAY = '(1[7-9]|[23][0-9])[0-9]{2}-((0[1-9]|1[0-2])-(0[1-9]|1[0-9]|2[0-8])|(0[13-9]|1[0-2])-(29|30)|(0[13578]|1[02])-31)|(1[7-9]|[23][0-9])(0[48]|[2468][048]|[13579][26])-02-29|2000-02-29';
/** An offset, like +02:00, would be lost: that answer is left out. */
const TIME = '[T ]([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9]([.][0-9]+)?)?Z?';
/** Salesforce takes more. This leaves room. */
const LONGEST = 3000;
/**
 * “1,200”, “1 200” and “12,5” as a formula reads numbers. “50.000” is fifty thousand for some and fifty for others: it's
 * left out. Never nothing: ISNUMBER and REGEX of nothing stop these flows (tried).
 */
const digits = (v: string) => {
  const bare = `SUBSTITUTE(TRIM(${v}), " ", "")`;
  return `IF(ISBLANK(TRIM(${v})), "-", IF(REGEX(${bare}, "[+-]?[1-9][0-9]{0,2}([.][0-9]{3})+(,[0-9]+)?"), "-", IF(REGEX(${bare}, "[+-]?[0-9]{1,3}(,[0-9]{3})+([.][0-9]+)?"), SUBSTITUTE(${bare}, ",", ""), SUBSTITUTE(${bare}, ",", "."))))`;
};
/** Whether a text is one of a field's values. A text in a formula has 255 characters at most, so they go in parts. */
function oneOf(v: string, values: readonly string[]): string {
  const parts = [''];
  for (const x of values.map((s) => s.trim().toLowerCase())) parts[parts.length - 1]!.length + x.length > 230 && parts.at(-1) ? parts.push(`${x};`) : (parts[parts.length - 1] += `${x};`);
  const tests = parts.map((p) => `CONTAINS(${quoted(`;${p}`)}, ";" & LOWER(TRIM(${v})) & ";")`);
  return tests.length > 1 ? `OR(${tests.join(', ')})` : tests[0]!;
}

interface Writer {
  formula(name: string, type: string, expression: string, scale?: number): string;
  /** One for all the steps that need the same. */
  shared(name: string, type: string, expression: string): string;
  /** For each answer that may not fit its field, when it does: on a lead and on a contact. */
  fits: Record<'lead' | 'contact', Map<string, string>>;
}

/** What a box can say for no. An answer that's neither is left out, and named. */
const NOT = ['false', 'off', '0', 'no', 'non', 'nein'];
const words = (s: string) => s.split(/[;\n]/).map((x) => x.trim().toLowerCase()).filter(Boolean);
/** None of the values a box sends counts as a yes: every tick would be lost. */
export const neverYes = (own: readonly string[], yes: string): boolean => own.length > 0 && !own.some((o) => words(yes).includes(o.trim().toLowerCase()));
const says = (v: string, any: readonly string[]) => `OR(${any.map((y) => `LOWER(TRIM(${v})) = ${quoted(y)}`).join(', ')})`;

/**
 * The values a lead or a contact gets. What comes in empty keeps what's there. An answer a formula can't work out (a
 * word for a number) or a strict field refuses would take the whole lead with it, so it's asked first and left out.
 * What these flows can and can't work out was tried in one: TEXT() of a picklist stops them, whatever Flow Builder says.
 */
function valuesFor(spec: FlowSpec, side: 'lead' | 'contact', found: string, vars: ReadonlyMap<string, string>, w: Writer, isNew: boolean): { values: Map<string, { ref: string }>; before: [string, string][] } {
  const values = new Map<string, { ref: string }>();
  const before: [string, string][] = [];
  const word = isNew ? 'New' : side === 'lead' ? 'Lead' : 'Contact';
  for (const f of spec.fields) {
    const to = f[side];
    if (!to || to.name === 'Email' || (isNew ? to.createable === false : to.updateable === false)) continue;
    const name = vars.get(f.input)!;
    // A record can't do without these, and one space isn't blank here.
    const must = to.name === 'LastName' || to.name === 'Company';
    const v = must ? `TRIM({!${name}})` : `{!${name}}`;
    // Of two answers for one field, the last one with something in it counts.
    const earlier = values.get(to.name);
    const now = earlier ? `{!${earlier.ref}}` : isNew ? '' : `{!${found}.${to.name}}`;
    const id = `${word}_${to.name.replace(/__c$/i, '').replace(/__/g, '_')}`;
    const give = (type: string, expression: string) => values.set(to.name, { ref: w.formula(id, type, expression, type === 'Number' ? (to.scale ?? 0) : undefined) });
    const only = (condition: string) => (w.fits[side].set(f.input, condition), condition);
    const got = (must || to.type === 'textarea' || (!f.multi && to.type === 'string')) && to.length ? `LEFT(${v}, ${to.length})` : v;
    // Formulas can't read a field with choices in these flows, so it goes through a text.
    const held = () => { if (earlier || isNew) return now; const n = `now_${id}`; before.push([n, `${found}.${to.name}`]); return `{!${n}}`; };
    if (to.type === 'boolean') {
      const yes = says(v, [...new Set([...words(YES), ...(f.options?.length === 1 ? [f.options[0]!.trim().toLowerCase()] : [])])]);
      only(`OR(${yes}, ${says(v, NOT)})`);
      give('Boolean', now ? `OR(${now}, ${yes})` : yes);
    } else if (NUMBER.test(to.type)) {
      const n = `{!${w.shared(name.replace(/^in_/, 'number_'), 'String', digits(v))}}`;
      give('Number', `IF(${only(`REGEX(${n}, "${sized(to)}")`)}, VALUE(${n}), ${now || 'NULL'})`);
    } else if (to.type === 'date') give('Date', `IF(${only(`REGEX(LEFT(TRIM(${v}), 10), "${DAY}")`)}, DATEVALUE(LEFT(TRIM(${v}), 10)), ${now || 'NULL'})`);
    else if (to.type === 'datetime') give('DateTime', `IF(${only(`REGEX(TRIM(${v}), "(${DAY})(${TIME})?")`)}, DATETIMEVALUE(LEFT(TRIM(${v}), 10) & " " & IF(LEN(TRIM(${v})) > 10, MID(TRIM(${v}), 12, 5), "00:00") & ":00"), ${now || 'NULL'})`);
    else if (to.type === 'multipicklist') {
      const known = [...new Set([...(to.picklistValues ?? []), ...(to.restrictedPicklist ? [] : (f.options ?? []))])];
      const asked = `{!${w.shared(name.replace(/^in_/, 'asked_'), 'String', `";" & LOWER(SUBSTITUTE(${v}, "; ", ";")) & ";"`)}}`;
      const was = held();
      const had = was && `{!${w.shared(`had_${id}`, 'String', `";" & ${was} & ";"`)}}`;
      const added = known.map((o) => { const is = `CONTAINS(${asked}, ${quoted(`;${o.toLowerCase()};`)})`; return `IF(${had ? `AND(${is}, NOT(CONTAINS(${had}, ${quoted(`;${o};`)})))` : is}, ${quoted(`;${o}`)}, "")`; }).join(' & ');
      if (!known.length || added.length > LONGEST) {
        if (was) give('String', `IF(OR(${empty(v)}, CONTAINS(LOWER(${had}), ${asked})), ${was}, IF(${empty(was)}, ${v}, ${was} & ";" & ${v}))`);
        else values.set(to.name, { ref: name });
      } else {
        // Without the choices the field has, nothing should be left of the answer.
        const rest = known.reduce((s, o) => `SUBSTITUTE(${s}, ${quoted(`;${o.toLowerCase()};`)}, "")`, `SUBSTITUTE(${asked}, ";", ";;")`);
        only(empty(`{!${w.shared(name.replace(/^in_/, 'unknown_'), 'String', `SUBSTITUTE(${rest}, ";", "")`)}}`));
        const more = `{!${w.shared(`added_${id}`, 'String', added)}}`;
        const first = `MID(${more}, 2, 4000)`;
        give('String', was ? `IF(${empty(more)}, ${was}, IF(${empty(was)}, ${first}, ${was} & ${more}))` : `IF(${empty(more)}, "", ${first})`);
      }
    } else if (PICK.test(to.type)) {
      const strict = to.restrictedPicklist && to.picklistValues?.length ? oneOf(v, to.picklistValues) : '';
      const test = strict && strict.length <= LONGEST ? strict : shaped(v, to);
      if (test) give('String', `IF(${test === strict ? only(test) : `AND(NOT(${empty(v)}), ${only(test)})`}, ${v}, ${held() || '""'})`);
      else if (now) give('String', `IF(${empty(v)}, ${held()}, ${v})`);
      else values.set(to.name, { ref: name });
    } else if (shaped(v, to)) give('String', `IF(AND(NOT(${empty(v)}), ${only(shaped(v, to))}), ${to.type === 'email' || to.type === 'reference' ? `TRIM(${v})` : v}, ${now || '""'})`);
    else if (must || now) give('String', `IF(${empty(v)}, ${now || '"Unknown"'}, ${got})`);
    else if (got === v) values.set(to.name, { ref: name });
    else give('String', got);
  }
  return { values, before };
}

/**
 * What people type arrives as HTML, with a backslash before every semicolon: “Acme &amp\; Sons” (tried). What isn't
 * sent at all, like a box nobody ticked, becomes an empty text.
 */
const asTyped = (v: string) => `IF(ISBLANK(${v}), "", ${undone(v)})`;
const undone = (v: string) => [['\\\\;', ';'], ['&lt;', '<'], ['&gt;', '>'], ['&quot;', '\\"'], ['&#39;', "'"], ['&amp;', '&']].reduce((s, [from, to]) => `SUBSTITUTE(${s}, "${from}", "${to}")`, v);

/** In these flows ISBLANK is false for an empty text (tried): without the second half, what comes in empty would clear what's there. */
const empty = (v: string) => `OR(ISBLANK(${v}), ${v} = "")`;

export function flowXml(spec: FlowSpec): string {
  const formulas: string[] = [];
  const taken = new Set<string>();
  const unique = (name: string) => {
    let n = name.slice(0, 74);
    for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${name.slice(0, 74)}_${i}`;
    taken.add(n.toLowerCase());
    return n;
  };
  const formula = (name: string, type: string, expression: string, scale?: number) => {
    const n = unique(name);
    formulas.push(`<name>${n}</name><dataType>${type}</dataType><expression>${esc(expression)}</expression>${type === 'Number' ? `<scale>${scale ?? 0}</scale>` : ''}`);
    return n;
  };
  const same = new Map<string, string>();
  const fits: Writer['fits'] = { lead: new Map(), contact: new Map() };
  const w: Writer = { formula, fits, shared: (name, type, expression) => same.get(expression) ?? (same.set(expression, formula(name, type, expression)), same.get(expression)!) };
  const variables: string[] = [];
  const variable = (name: string, type = 'String') => {
    const n = unique(name);
    variables.push(`<name>${n}</name><dataType>${type}</dataType><isCollection>false</isCollection><isInput>false</isInput><isOutput>false</isOutput>`);
    return n;
  };

  // A condition on a value of the form comes back without its other side when the flow is retrieved: so they're copied first.
  const wanted = spec.answers.map((a) => a.input);
  const vars = new Map(wanted.map((i) => [i, variable(`in_${i.replace(/_+/g, '_').replace(/_$/, '')}`)]));
  const email = variable('email');
  const person = variable('personId');
  const isContact = variable('isContact', 'Boolean');
  const isNew = variable('isNewLead', 'Boolean');
  const known = `NOT(${empty(`{!${person}}`)})`;

  // What went wrong, each with what Salesforce said: one email at the end has it all.
  const problems: string[] = [];
  // Its messages end with a link in HTML.
  const more = '" You can look up"';
  const problem = (said: string, about: string) => { const v = `{!${said}}`; problems.push(formula(`problem_${problems.length + 1}`, 'String', `IF(${empty(v)}, "", ${about} & " Salesforce said: " & IF(CONTAINS(${v}, ${more}), LEFT(${v}, FIND(${more}, ${v}) - 1), ${v}) & " ")`)); };
  const noted = (name: string, about: string) => { const said = variable(name); problem(said, quoted(about)); return said; };
  const keep = (name: string, said: string, also: [string, Value][] = []) => set(name, 'Keep what Salesforce said', [[said, { ref: '$Flow.FaultMessage' }], ...also]);
  const refused = variable('refused');
  const howSaved = variable('howSaved');
  problem(refused, `{!${howSaved}}`);
  const refuses = (name: string, text: string) => keep(name, refused, [[howSaved, { text }]]);

  // What the flow knows about the form that was sent, before it looks anybody up.
  const fills = new Set(spec.known?.fills);
  const unknown = spec.known && variable('isUnknownForm', 'Boolean');
  const itsCampaign = spec.campaign || spec.known?.on ? variable('campaignId') : '';
  const knows: Step[] = [];
  if (spec.known) {
    const { input: by, every, groups, on } = spec.known;
    const sent = vars.get(by)!;
    const strange = [set('The_form_is_not_known', 'The form isn’t known', [[unknown!, { yes: true }]])];
    const give = (name: string, label: string, values: readonly [string, string][], about = ''): Do[] => (values.length ? [{ ...set(name, label, values.map(([i, v]) => [vars.get(i)!, { text: v }])), about }] : []);
    problems.push(formula('problem_form', 'String', `IF({!${unknown}}, IF(${empty(`{!${sent}}`)}, ${quoted(`The page didn’t say which form it is: ${by} came in empty.`)}, ${quoted(`The flow knows no form “`)} & {!${sent}} & ${quoted(`”, which came in ${by}.`)}) & " What it fills in for each form is missing. ", "")`));
    knows.push(...give('Fill_in_for_every_form', 'Fill in for every form', every));
    if (on) {
      const read = on.from.map(([i, field]) => ({ i, field, was: variable(`campaign_${vars.get(i)!.replace(/^in_/, '')}`) }));
      // An empty identifier would find a campaign without one.
      knows.push(ask('Form_given', 'Says which form?', 'Form_given_yes', [formula('hasForm', 'Boolean', `NOT(${empty(`{!${sent}}`)})`), 'EqualTo', { yes: true }], [{
        tag: 'part',
        steps: [
          get('Find_Campaign', 'Find the campaign of the form', 'Campaign', [[on.field, 'EqualTo', { ref: sent }]]),
          ask('Form_known', 'Has it a campaign?', 'Form_known_yes', ['Find_Campaign', 'IsNull', { yes: false }], [
            set('Read_the_campaign', 'Read the campaign', [[itsCampaign, { ref: 'Find_Campaign.Id' }], ...read.map((x): [string, Value] => [x.was, { ref: `Find_Campaign.${x.field}` }])]),
            ...(read.length ? [set('Fill_in_from_the_campaign', 'Fill in what the campaign says', read.map((x) => [vars.get(x.i)!, { ref: formula(`${x.was}_or_not`, 'String', `IF(${empty(`{!${x.was}}`)}, {!${vars.get(x.i)!}}, {!${x.was}})`) }]))] : []),
          ], strange),
        ],
        wrong: keep('Keep_why_it_was_not_read', noted('formProblem', 'The campaign of the form couldn’t be read, and what it says is missing.')),
      }], strange.map((x) => ({ ...x, name: 'No_form_was_given' }))));
    } else {
      knows.push({
        tag: 'decisions', name: 'Which_form', label: 'Which form?', no: 'Another one', otherwise: strange,
        ways: groups.map((g, n) => ({ name: `Forms_${n + 1}`, label: g.label.slice(0, 80), any: g.ids.map((x): Test => [sent, 'EqualTo', { text: x }]), then: give(`Fill_in_${n + 1}`, `Fill in: ${g.label}`.slice(0, 80), g.values, g.forms.join(', ').slice(0, 250)) })),
      });
    }
  }

  const side = (which: 'lead' | 'contact', found: string): Step[] => {
    const { values, before } = valuesFor(spec, which, found, vars, w, false);
    const word = which === 'lead' ? 'Lead' : 'Contact';
    const copies = before.map(([to, from]): [string, Value] => { variable(to); return [to, { ref: from }]; });
    return [
      ...(copies.length ? [set(`Keep_the_${which}_choices`, 'Keep the choices already there', copies)] : []),
      // A change that's refused doesn't keep the person out of the campaign.
      ...(values.size ? [{ ...update(`Update_${word}`, `Update the ${which}`, word, `${found}.Id`, [...values].map(([k, v]) => gives(k, v))), rescue: { steps: [refuses(`Keep_why_the_${which}_stayed`, `Salesforce refused the change, so the ${which} is as it was.`)], past: false } }] : []),
      set(`It_is_a_${which}`, `It’s a ${which}`, [[person, { ref: `${found}.Id` }], [isContact, { yes: which === 'contact' }]]),
    ];
  };
  const fresh = valuesFor(spec, 'lead', '', vars, w, true).values;
  const lead = new Map<string, Value>([['Email', { ref: email }], ...fresh]);
  for (const must of ['LastName', 'Company']) if (!lead.has(must)) lead.set(must, { text: 'Unknown' });
  const least = ['Email', 'FirstName', 'LastName', 'Company'].filter((k) => lead.has(k)).map((k) => gives(k, lead.get(k)!));
  if (spec.leadStatus && !lead.has('Status')) lead.set('Status', { text: spec.leadStatus });
  const isNewLead = (name: string, from: string) => set(name, 'It’s a new lead', [[person, { ref: `${from}.Id` }], [isNew, { yes: true }]]);
  // Whatever Salesforce has against one answer, the person isn't lost.
  const rescued: Step[] = [
    refuses('Keep_why_it_was_refused', 'Salesforce refused the new lead with all its answers, so it was saved with only the name, the company and the email address.'),
    make('Create_the_lead_with_the_least', 'Create the lead with the least', 'Lead', least), isNewLead('It_is_a_new_lead_too', 'Create_the_lead_with_the_least'),
  ];

  const campaign: Step[] = [];
  if (spec.campaign) {
    const passed = `{!${vars.get(spec.campaign.input)!}}`;
    // Anything else than an ID would make the search fail.
    const given = spec.known?.on ? `NOT(${empty(`{!${itsCampaign}}`)})` : spec.campaign.field ? `NOT(${empty(passed)})` : `LEFT(${passed}, 3) = "701", OR(LEN(${passed}) = 15, LEN(${passed}) = 18)`;
    const member = (kind: 'Contact' | 'Lead') => make(`Add_the_${kind.toLowerCase()}_to_the_campaign`, `Add the ${kind.toLowerCase()} to the campaign`, 'CampaignMember', [gives('CampaignId', { ref: 'Find_Campaign.Id' }), gives(`${kind}Id`, { ref: person }), gives('Status', { text: spec.memberStatus })]);
    const failed = noted('campaignProblem', 'They aren’t in the campaign, or have the status from before: look there by hand.');
    // A page with a wrong ID would never be noticed.
    if (!spec.known?.on) problems.push(formula('problem_campaign', 'String', `IF(OR(${empty(passed)}, NOT(${known}), NOT(${empty(`{!${itsCampaign}}`)}), NOT(${empty(`{!${failed}}`)})), "", "There is no campaign “" & ${passed} & "” here, so they aren’t in one. ")`));
    const join: Step[] = [
      get('Find_Status', 'Find the member status', 'CampaignMemberStatus', [['CampaignId', 'EqualTo', { ref: 'Find_Campaign.Id' }], ['Label', 'EqualTo', { text: spec.memberStatus }]]),
      ask('Status_missing', 'Status missing?', 'Status_missing_yes', ['Find_Status', 'IsNull', { yes: true }], [
        make('Add_the_status', 'Add the status to the campaign', 'CampaignMemberStatus', [gives('CampaignId', { ref: 'Find_Campaign.Id' }), gives('HasResponded', { yes: true }), gives('Label', { text: spec.memberStatus })]),
      ]),
      get('Find_Member', 'Find the campaign member', 'CampaignMember', [['CampaignId', 'EqualTo', { ref: 'Find_Campaign.Id' }], ['ContactId', 'EqualTo', { ref: person }], ['LeadId', 'EqualTo', { ref: person }]], '1 AND (2 OR 3)'),
      ask('Already_a_member', 'Already a member?', 'Already_a_member_yes', ['Find_Member', 'IsNull', { yes: false }],
        [update('Update_the_member', 'Update the campaign member', 'CampaignMember', 'Find_Member.Id', [gives('Status', { text: spec.memberStatus })])],
        [ask('Contact_or_lead', 'Contact or lead?', 'It_is_a_contact_yes', [isContact, 'EqualTo', { yes: true }], [member('Contact')], [member('Lead')], 'Lead')]),
    ];
    const steps: Step[] = [
      ask('Campaign_given', 'Campaign given?', 'Campaign_given_yes', [formula('hasCampaign', 'Boolean', `AND(${known}, ${given})`), 'EqualTo', { yes: true }], spec.known?.on ? join : [
        get('Find_Campaign', 'Find the campaign', 'Campaign', [[spec.campaign.field || 'Id', 'EqualTo', { ref: vars.get(spec.campaign.input)! }]]),
        ask('Campaign_found', 'Campaign found?', 'Campaign_found_yes', ['Find_Campaign', 'IsNull', { yes: false }], [set('It_is_the_campaign', 'It’s the campaign', [[itsCampaign, { ref: 'Find_Campaign.Id' }]]), ...join]),
      ]),
    ];
    campaign.push({ tag: 'part', steps, wrong: keep('Keep_why_the_campaign_failed', failed) });
  }

  // After the person, so a refusal there doesn't undo it, and also for someone Salesforce couldn't save.
  const consent: Step[] = spec.consent
    ? [
        ask('Consent_ticked', 'Consent ticked?', 'Consent_ticked_yes', [formula('saidYes', 'Boolean', says(`{!${vars.get(spec.consent.input)!}}`, spec.consent.yes)), 'EqualTo', { yes: true }], [
          {
            ...act('Record_consent', 'Record consent', 'createConsent', [['inputParameters', `<name>consentRequest</name><value><apexValue>${esc(consentRequest(spec.consent.target, 'OptIn', { address: `{!${email}}`, flow: spec.name, label: spec.label, trigger: 'FormSubmissionEvent' }))}</apexValue></value>`]], false),
            rescue: { steps: [keep('Keep_why_consent_failed', noted('consentProblem', 'They said yes to marketing emails, and it wasn’t recorded: do it by hand.'))], past: false },
          },
        ]),
      ]
    : [];

  const steps: Step[] = [
    set('Read_the_form', 'Read the form', [...wanted.filter((i) => !fills.has(i)).map((i): [string, Value] => [vars.get(i)!, { ref: `$Form.${i}` }]), ...[isContact, isNew, unknown].flatMap((x): [string, Value][] => (x ? [[x, { yes: false }]] : []))]),
    // A step of its own: these flows work out a formula from what was there before the step it's in (tried).
    set('Put_back_what_was_typed', 'Put back what was typed', [
      // Consent is looked up by the address: one way of writing it, everywhere.
      [email, { ref: formula('cleanEmail', 'String', `LOWER(TRIM(${asTyped(`{!${vars.get(spec.email)!}}`)}))`) }],
      ...wanted.map((i): [string, Value] => [vars.get(i)!, { ref: formula(vars.get(i)!.replace(/^in_/, 'typed_'), 'String', asTyped(`{!${vars.get(i)!}}`)) }]),
    ]),
    ask('Email_given', 'Email given?', 'Email_given_yes', [formula('hasEmail', 'Boolean', `NOT(${empty(`{!${email}}`)})`), 'EqualTo', { yes: true }], [
      ...knows,
      {
        tag: 'part',
        steps: [
          get('Find_Contact', 'Find the contact', 'Contact', [['Email', 'EqualTo', { ref: email }]], 'and', true),
          ask('Contact_found', 'Contact found?', 'Contact_found_yes', ['Find_Contact', 'IsNull', { yes: false }], side('contact', 'Find_Contact'), [
            get('Find_Lead', 'Find the open lead', 'Lead', [['Email', 'EqualTo', { ref: email }], ['IsConverted', 'EqualTo', { yes: false }]], 'and', true),
            ask('Lead_found', 'Open lead found?', 'Lead_found_yes', ['Find_Lead', 'IsNull', { yes: false }], side('lead', 'Find_Lead'), [
              { ...make('Create_Lead', 'Create a lead', 'Lead', [...lead].map(([k, v]) => gives(k, v))), rescue: { steps: rescued, past: true } },
              isNewLead('It_is_a_new_lead', 'Create_Lead'),
            ]),
          ]),
        ],
        wrong: refuses('Keep_why_nobody_was_saved', 'This isn’t saved in Salesforce: look the person up, and add it by hand.'),
      },
      ...campaign,
      ...consent,
      // The last one: when that small flow isn't active, the run ends there.
      ...(spec.rules
        ? [ask('New_lead', 'New lead?', 'New_lead_yes', [isNew, 'EqualTo', { yes: true }], [
            call('Assign_the_lead', 'Run the assignment rules', ASSIGN_FLOW, [['leadId', { ref: person }]], [['whatFailed', noted('assignProblem', 'The assignment rules didn’t run: give the lead an owner by hand.')]]),
          ])]
        : []),
      ask('Something_went_wrong', 'Something went wrong?', 'Something_went_wrong_yes', [formula('wentWrong', 'Boolean', `NOT(${empty(`{!${formula('whatWentWrong', 'String', problems.map((p) => `{!${p}}`).join(' & '))}}`)})`), 'EqualTo', { yes: true }],
        [act('Say_what_went_wrong', 'Say what went wrong', 'emailSimple', mail(spec, `Something went wrong: ${spec.label}`, 'badNews'), false)],
        [act('Send_the_notification', 'Send the notification', 'emailSimple', mail(spec, `New submission: ${spec.label}`, 'goodNews'), false)]),
    ]),
  ];

  const parts: { tag: string; xml: string }[] = [];
  // Nothing comes after the emails: one that fails shows on the Journeys page as a run that failed.
  const first = connect(steps, null, () => '', parts);

  // An answer that was left out is named in the email, so it isn't lost either.
  const labels = new Map(spec.answers.map((a) => [a.input, a.label]));
  const misfits = [...new Set([...fits.lead.keys(), ...fits.contact.keys()])].map((i) => {
    const [l, c] = [fits.lead.get(i), fits.contact.get(i)];
    const fit = l === c ? l : `IF({!${isContact}}, ${c ?? `{!${isContact}}`}, ${l ?? `NOT({!${isContact}})`})`;
    return `IF(OR(${empty(`{!${vars.get(i)!}}`)}, ${fit}), "", ${quoted(`${(labels.get(i) ?? i).slice(0, 80)}, `)})`;
  });
  const all = misfits.length ? `{!${formula('misfits', 'String', misfits.map((x, i) => `{!${formula(`misfit_${i + 1}`, 'String', x)}}`).join(' & '))}}` : '';
  const leftOut = all && `\n\n{!${formula('leftOut', 'String', `IF(${empty(all)}, "", "Not saved, or not all of it, because it doesn’t fit its field: " & LEFT(${all}, LEN(${all}) - 2) & ".")`)}}`;
  const record = `{!${formula('theirRecord', 'String', `IF(${known}, "Their record in Salesforce: " & {!${person}}, "")`)}}`;
  const came = `${spec.answers.map((a) => `${a.label}: {!${vars.get(a.input)!}}`).join('\n')}\n\n${record}${leftOut}`;
  const letter = (name: string, text: string) => ({ tag: 'textTemplates', xml: `<name>${name}</name><isViewedAsPlainText>true</isViewedAsPlainText><text>${esc(text)}</text>` });

  return file([
    ...parts.sort((a, b) => a.xml.localeCompare(b.xml)),
    { tag: 'areMetricsLoggedToDataCloud', xml: 'true' }, { tag: 'dataSpace', xml: 'default' },
    { tag: 'description', xml: esc(`Saves what the ${spec.kind === 'form' ? 'form' : 'form handler'} sends. Written by OreiOne for the move to Marketing Cloud Next.`) },
    ...formulas.map((xml) => ({ tag: 'formulas', xml })),
    { tag: 'processType', xml: spec.kind === 'form' ? 'Journey' : 'AutoLaunchedFlow' },
    { tag: 'start', xml: `<locationX>0</locationX><locationY>0</locationY><connector><targetReference>${first}</targetReference></connector><form>${esc(spec.form)}</form><triggerType>FormSubmissionEvent</triggerType>` },
    letter('goodNews', `Someone sent the form.\n\n${came}`), letter('badNews', `Someone sent the form, and something went wrong.\n\n{!whatWentWrong}\n\n${came}`),
    ...variables.map((xml) => ({ tag: 'variables', xml })),
  ], spec.label);
}
/** The whole file, its tags in the order Salesforce keeps. Always a draft. */
function file(tags: { tag: string; xml: string }[], label: string): string {
  const meta = (name: string, v: string) => ({ tag: 'processMetadataValues', xml: `<name>${name}</name><value><stringValue>${v}</stringValue></value>` });
  const all = [
    ...tags,
    { tag: 'apiVersion', xml: '66.0' }, { tag: 'environments', xml: 'Default' }, { tag: 'interviewLabel', xml: `${esc(label)} {!$Flow.CurrentDateTime}` }, { tag: 'label', xml: esc(label) }, { tag: 'status', xml: 'Draft' },
    meta('BuilderType', 'LightningFlowBuilder'), meta('CanvasMode', 'AUTO_LAYOUT_CANVAS'), meta('OriginBuilderType', 'LightningFlowBuilder'),
  ].map((x, i) => ({ ...x, i }));
  all.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : a.i - b.i));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Flow xmlns="http://soap.sforce.com/2006/04/metadata">\n${indent(all.map((x) => `<${x.tag}>${x.xml}</${x.tag}>`).join(''))}\n</Flow>\n`;
}

/** The small flow behind “Run the lead assignment rules”. It never fails: it says what went wrong, and the lead stays saved. */
export function assignXml(): string {
  const parts: { tag: string; xml: string }[] = [];
  const first = connect([act('Run_the_rules', 'Run the assignment rules', RULES, [input('leadId', { ref: 'leadId' })], true)], null, () => '<targetReference>Keep_what_failed</targetReference>', parts);
  connect([set('Keep_what_failed', 'Keep what failed', [['whatFailed', { ref: '$Flow.FaultMessage' }]])], null, () => '', parts);
  const variable = (name: string, way: 'isInput' | 'isOutput') => ({ tag: 'variables', xml: `<name>${name}</name><dataType>String</dataType><isCollection>false</isCollection><isInput>${way === 'isInput'}</isInput><isOutput>${way === 'isOutput'}</isOutput>` });
  return file([
    ...parts,
    { tag: 'description', xml: 'Runs the assignment rules for a lead that a form made: a flow that a form starts can’t do it itself. Written by OreiOne for the move to Marketing Cloud Next.' },
    { tag: 'processType', xml: 'AutoLaunchedFlow' },
    { tag: 'start', xml: `<locationX>0</locationX><locationY>0</locationY><connector><targetReference>${first}</targetReference></connector>` },
    variable('leadId', 'isInput'), variable('whatFailed', 'isOutput'),
  ], ASSIGN_FLOW.replace(/_/g, ' '));
}
const mail = (spec: FlowSpec, subject: string, body: string): [string, string][] => [input('emailAddresses', { text: spec.notify.join(',') }), input('emailBody', { ref: body }), input('emailSubject', { text: subject }), input('sendRichBody', { yes: false })];

const knownWords = ({ input: by, groups, on, every, fills }: KnownSpec): string[] => {
  const forms = groups.reduce((n, g) => n + g.ids.length, 0);
  return [
    on
      ? `${by} says which form it was. The campaign with it in ${on.field} says the rest${on.from.length ? `: ${on.from.map(([, field]) => field).join(', ')}` : ''}.`
      : `${by} says which form it was. ${forms === 1 ? 'The flow knows one' : `The flow knows ${forms.toLocaleString()}, in ${groups.length === 1 ? 'one group' : `${groups.length} groups`}`}, and fills in what each has.`,
    ...(every.length ? [`Without anything else, it fills in ${every.map(([, v]) => `“${v}”`).join(', ')}.`] : []),
    `${fills.length ? 'What it fills in isn’t read from the page. ' : ''}From a form it doesn’t know, the person is saved all the same, and the email says which one it was.`,
  ];
};
/** What it does, step by step, for someone who won’t open Flow Builder. */
export function flowWords(spec: FlowSpec): string[] {
  const list = (side: 'lead' | 'contact') => [...new Set(spec.fields.filter((f) => f[side] && f[side].name !== 'Email').map((f) => f[side]!.label))].join(', ');
  const multi = spec.fields.filter((f) => f.lead?.type === 'multipicklist' || f.contact?.type === 'multipicklist');
  const some = (test: (x: FieldInfo) => boolean) => spec.fields.filter((f) => [f.lead, f.contact].some((x) => x && test(x))).map((f) => f.label);
  const dates = some((x) => x.type === 'date' || x.type === 'datetime');
  const strict = some((x) => NUMBER.test(x.type) || x.type === 'boolean' || x.type === 'multipicklist' || (PICK.test(x.type) && !!x.restrictedPicklist));
  return [
    `Someone sends the ${spec.kind === 'form' ? 'form' : 'form handler’s form'}. Without an email address, nothing is saved.`,
    ...(spec.known ? knownWords(spec.known) : []),
    `A contact with that address is updated: ${list('contact') || 'nothing to change'}. The one changed last, if there are several.`,
    `Without a contact, the open lead is updated: ${list('lead') || 'nothing to change'}.`,
    `Without either, a lead is created${spec.leadStatus ? ` with the status ${spec.leadStatus}` : ''}. An empty last name or company becomes “Unknown”.`,
    'What comes in empty never clears what’s there. Of two answers for one field, the last one with something in it counts.',
    ...(strict.length ? [`${strict.join(', ')}: an answer that doesn’t fit the field, like a word for a number, is left out, and the email says so. The rest is saved.`] : []),
    ...(dates.length ? [`${dates.join(', ')}: a date has to come as 2026-12-31, and a time as 14:30 in UTC. Anything else is left out, and the email says so.`] : []),
    'If Salesforce refuses a new lead, it’s saved with only the name, the company and the email address.',
    ...(multi.length ? [`${multi.map((f) => f.label).join(', ')}: the new choices are added to the ones already there.`] : []),
    ...(spec.campaign ? [`The campaign is found by ${spec.campaign.field || 'the ID'}${spec.known ? (spec.campaign.field ? `, which holds what comes in ${spec.campaign.input}` : ' it filled in') : ` in the hidden field ${spec.campaign.input}`}, and the person becomes a member with the status ${spec.memberStatus}. If there is no such campaign, the rest still goes on, and the email says so.`] : ['No campaign is touched.']),
    ...(spec.consent ? [`If they ticked ${spec.consent.input}, their consent is recorded for ${spec.consent.target.subscription}, also when Salesforce refused the rest. If they didn’t, nothing is recorded.`] : ['No consent is recorded.']),
    ...(spec.rules ? [`The assignment rules run for a new lead, in a small flow of its own, ${ASSIGN_FLOW}. If they fail, the lead stays saved.`] : []),
    `${spec.notify.join(', ')} ${spec.notify.length === 1 ? 'gets' : 'get'} one email with every answer. If a step failed, the others still ran, and it says what went wrong.`,
  ];
}
