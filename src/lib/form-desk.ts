// The Form Handlers page: which flow is behind each form, and what's wrong with it. Pure: form-desk-load.ts reads.

import { id15 } from './cms';
import { answersIn, answersRead, askedFirst, decidedBy, LOWERS, losesPerson, rawAnswers, reach, refsIn, refsOf, savesPerson, textsOf, usersOf, withCalled, writesOf, type Caller, type El, type Shape, type Val } from './form-desk-flow';
import type { Row } from './loyalty';
import { isCheckedId } from './record-view';
import type { Cell, FieldInfo } from './soql';

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

export interface DeskForm {
  variant: string;
  name: string;
  handler: boolean;
  status: string;
  /** What its address is made of. */
  key: string;
  /** How flows name it: `--Workspace.type--ApiName`. Empty when its workspace isn't known. */
  ref: string;
}
/** One version of a flow. `shape` is null when it couldn't be read. */
export interface Version {
  id: string;
  number: number;
  changed: string;
  shape: Shape | null;
  why: string;
}
export interface DeskFlow {
  /** The flow itself, whatever its version. */
  id: string;
  api: string;
  label: string;
  active: Version | null;
  /** The newest version, when it isn't the active one. */
  draft: Version | null;
}
export interface Runs {
  count: number;
  failed: number;
  /** Empty: none was seen. */
  last: string;
  /** Counted since the flow's first submission, not over 30 days. */
  all: boolean;
}

/** What the page checks: what runs, else what's being made. */
export const versionOf = (f: DeskFlow): Version | null => f.active ?? f.draft;
const listens = (v: Version | null, form: DeskForm): boolean => !!v?.shape?.form && ((!!form.ref && v.shape.form.endsWith(form.ref)) || (!!form.key && v.shape.form === form.key));
/** Every flow that starts with this form. More than one is said, never chosen between. */
export const flowsOf = (form: DeskForm, flows: readonly DeskFlow[]): DeskFlow[] => flows.filter((f) => listens(f.active, form) || listens(f.draft, form));
/** Flows that couldn't be read: a form without a flow may belong to one of them. */
export const unreadFlows = (flows: readonly DeskFlow[]): DeskFlow[] => flows.filter((f) => [f.active, f.draft].some((v) => v && !v.shape));
/** Flows whose form isn't in the list any more. */
export const withoutForm = (forms: readonly DeskForm[], flows: readonly DeskFlow[]): DeskFlow[] => flows.filter((f) => !unreadFlows([f]).length && !forms.some((x) => flowsOf(x, [f]).length));

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

export type Weight = 'loses' | 'wrong' | 'know';
export const WEIGHT: Record<Weight, string> = { loses: 'Loses people', wrong: 'Wrong data', know: 'Worth knowing' };
const ORDER: Weight[] = ['loses', 'wrong', 'know'];
export interface Finding {
  weight: Weight;
  what: string;
  /** The steps, by their labels. */
  where: string[];
  /** What happens to a visitor. */
  means: string;
  fix: string;
}
export interface NotChecked {
  what: string;
  why: string;
}
export interface Identifier {
  value: string;
  /** A formula compares it, which minds upper and lower case. */
  exact?: boolean;
  outcomes: { step: string; label: string; alone: boolean }[];
  /** Null: no campaign has it. Undefined: that couldn't be asked, or the flow looks for none. */
  campaign: Campaign | null | undefined;
  status: string;
  fixed: [name: string, value: string][];
}
export interface Identifying {
  /** The answer that says which form it is. */
  input: string;
  /** The campaign field it's looked up by. Empty: the flow looks for no campaign. */
  field: string;
  values: Identifier[];
  /** Outcomes that look at it in a way that can't be read here. */
  unread: string[];
}
export interface Checked {
  findings: Finding[];
  not: NotChecked[];
  looked: string[];
  ids: Identifying | null;
}
export interface Campaign {
  id: string;
  name: string;
  value: string;
}
/** What the org says about the flow. `null` wherever it couldn't be read, with why in `not`. */
export interface Facts {
  /** The names the form has. */
  inputs: string[] | null;
  /** By object. */
  fields: Map<string, FieldInfo[]>;
  /** The IDs that exist, by prefix, as 15 characters. A prefix that isn't there couldn't be asked. */
  ids: Map<string, Set<string>>;
  users: Map<string, { name: string; active: boolean }> | null;
  queues: Map<string, { name: string; members: number; email: string }> | null;
  campaigns: Campaign[] | null;
  /** By name in lower case. */
  subflows: Map<string, { active: boolean; shape: Shape | null }>;
  /** Identifiers another form's flow knows: a campaign of theirs isn't this one's business. */
  elsewhere: ReadonlySet<string>;
  not: NotChecked[];
}

const many = (n: number, one: string, more: string) => `${n.toLocaleString()} ${n === 1 ? one : more}`;
const quoted = (names: readonly string[], most = 5) => names.slice(0, most).map((n) => `“${n}”`).join(', ') + (names.length > most ? ` and ${(names.length - most).toLocaleString()} more` : '');
const labels = (els: readonly El[]) => [...new Set(els.map((e) => e.label))];
export const worst = (findings: readonly Finding[]): Weight | null => ORDER.find((w) => findings.some((f) => f.weight === w)) ?? null;

// ---------------------------------------------------------------------------
// The identifiers
// ---------------------------------------------------------------------------

/** Words of a question about marketing. */
const ASKS = /news|opt.?in|consent|marketing|gdpr|rgpd|agree|accept|subscri|permission/i;
export const looksLikeConsent = (name: string): boolean => ASKS.test(name) && !/opt.?out|unsub/i.test(name);
const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** The answer that says which form it is: the one the campaign is looked up by, else the one the flow tells most groups apart with. */
export function identifyingOf(s: Shape): { input: string; field: string } | null {
  for (const el of s.els.values())
    if (el.kind === 'lookup' && el.what === 'Campaign')
      for (const f of filtersOf(el)) {
        const from = [...answersIn(s, refsIn(refValue(f.value)))];
        if (from.length === 1 && f.operator === 'EqualTo') return { input: from[0]!, field: String(f.field) };
      }
  const seen = new Map<string, Set<string>>();
  for (const el of s.els.values())
    for (const r of el.rules) for (const { input, values } of comparedIn(s, r.conditions)) if (!looksLikeConsent(input)) seen.set(input, new Set([...(seen.get(input) ?? []), ...values]));
  // Two or three values are a question of the form. More are a list of forms.
  const best = [...seen].sort((a, b) => b[1].size - a[1].size)[0];
  return best && best[1].size > 3 ? { input: best[0], field: '' } : null;
}
const filtersOf = (el: El) => (el.raw.filters as Row[] | undefined) ?? [];
const refValue = (v: unknown): Val => { const o = (v ?? {}) as { elementReference?: string; stringValue?: string }; return o.elementReference ? { ref: o.elementReference } : typeof o.stringValue === 'string' ? { text: o.stringValue } : null; };

/** A part of an answer compared with a text, such as `LEFT({!id}, 3) = "701"`: that's no value of the answer. */
const PART = /\b(?:LEFT|RIGHT|MID)\((?:[^()"]|"[^"]*"|\([^()]*\))*\)\s*(?:=|<>)\s*"[^"]*"/gi;
const TEXTS_IN = /(?:=|<>)\s*"((?:[^"\\]|\\.)*)"/g;
/** The texts an answer is compared with, in conditions and in the formulas behind them. */
export function comparedIn(s: Shape, conditions: El['rules'][number]['conditions']): { input: string; values: string[] }[] {
  return conditions.flatMap((c) => {
    const from = [...answersIn(s, [c.left])];
    if (from.length !== 1) return [];
    const f = s.formulas.get(c.left);
    const yes = c.right && 'text' in c.right && c.right.text === 'true';
    if (f?.type === 'Boolean') return c.operator === 'EqualTo' && yes ? [{ input: from[0]!, values: [...f.expression.replace(PART, '').matchAll(TEXTS_IN)].map((m) => m[1]!.replace(/\\(["\\])/g, '$1')).filter(Boolean) }] : [];
    return c.operator === 'EqualTo' ? [{ input: from[0]!, values: textsOf(s, c.right) }] : [];
  });
}

/** What an outcome sets before the ways come together again. */
function fixedBy(s: Shape, d: El, to: string): [string, string][] {
  const out: [string, string][] = [];
  const others = d.next.filter((n) => n !== to).map((n) => reach(s, n));
  const seen = new Set<string>();
  for (let el = s.els.get(to); el && !seen.has(el.name) && !others.some((o) => o.has(el!.name)); el = s.els.get(el.next[0] ?? '')) {
    seen.add(el.name);
    if (el.kind === 'assignment') for (const i of (el.raw.assignmentItems as Row[] | undefined) ?? []) { const [v] = textsOf(s, refValue(i.value)); if (v !== undefined && i.operator === 'Assign') out.push([String(i.assignToReference), v]); }
    for (const w of s.writes) if (w.el === el && w.value && 'text' in w.value) out.push([w.field, w.value.text]);
    if (el.kind === 'decision') break;
  }
  return out;
}

export function identifiersOf(s: Shape, campaigns: readonly Campaign[] | null): Identifying | null {
  const who = identifyingOf(s);
  if (!who) return null;
  const by = new Map<string, Identifier>();
  const unread: string[] = [];
  const status = s.writes.filter((w) => w.object === 'CampaignMember' && w.field === 'Status');
  for (const d of s.els.values())
    for (const r of d.kind === 'decision' ? d.rules : []) {
      const about = r.conditions.filter((c) => { const a = answersIn(s, [c.left]); return a.size === 1 && a.has(who.input); });
      if (!about.length) continue;
      const values = [...new Set(comparedIn(s, about).flatMap((c) => c.values))];
      // “Is it given?” isn't a list of identifiers.
      if (!values.length) { if (about.some((c) => !['IsNull', 'IsBlank', 'IsEmpty', 'NotEqualTo'].includes(c.operator) && s.formulas.get(c.left)?.type !== 'Boolean')) unread.push(r.label); continue; }
      const alone = r.conditions.length === 1 || (about.length === r.conditions.length && !/and/i.test(r.logic));
      const fixed = fixedBy(s, d, r.to);
      for (const value of values) {
        const one = by.get(value.toLowerCase()) ?? { value, outcomes: [], campaign: undefined, status: '', fixed: [] };
        by.set(value.toLowerCase(), one);
        one.exact ||= about.some((c) => { const f = s.formulas.get(c.left); return f?.type === 'Boolean' && !/\b(LOWER|UPPER)\(/i.test(f.expression) && comparedIn(s, [c]).some((x) => x.values.includes(value)); });
        if (!one.outcomes.length || one.outcomes.every((o) => o.step !== d.label)) one.fixed.push(...fixed);
        one.outcomes.push({ step: d.label, label: r.label, alone });
      }
    }
  for (const one of by.values()) {
    if (campaigns && who.field) one.campaign = campaigns.find((c) => c.value === one.value) ?? campaigns.find((c) => same(who.field, c.value, one.value)) ?? null;
    one.status = [...new Set(status.flatMap((w) => { const v = w.value && 'ref' in w.value ? one.fixed.find(([n]) => n === (w.value as { ref: string }).ref)?.[1] : undefined; return v === undefined ? textsOf(s, w.value) : [v]; }))].join(' / ');
  }
  return { ...who, values: [...by.values()], unread };
}
/** Whether Get Records finds it when one submission comes alone: then it doesn't mind upper and lower case. An ID is the same with 15 or 18 characters. */
const same = (field: string, a: string, b: string) => (field === 'Id' ? id15(a) === id15(b) : a.toLowerCase() === b.toLowerCase());

function identifierFindings(s: Shape, ids: Identifying, facts: Facts): Finding[] {
  const out: Finding[] = [];
  const twice = ids.values.flatMap((v) => v.outcomes.filter((o, i) => o.alone && v.outcomes.some((p, j) => j < i && p.alone && p.step === o.step && p.label !== o.label)).map((o) => ({ v, o })));
  if (twice.length)
    out.push({ weight: 'wrong', where: [...new Set(twice.map((x) => x.o.step))], what: `${twice.length === 1 ? 'An identifier is' : 'Identifiers are'} in two outcomes: ${quoted([...new Set(twice.map((x) => x.v.value))])}`, means: `The first outcome wins, so “${twice[0]!.o.label}” never gets ${twice.length === 1 ? 'it' : 'them'}.`, fix: 'Take each one out of the outcome it doesn’t belong to.' });
  // An answer arrives without spaces at its ends. A decision doesn't mind upper and lower case, a formula does (tried).
  const exact = new Set(ids.values.filter((x) => x.exact).map((x) => norm(x.value)));
  const spelled = new Map<string, Set<string>>();
  for (const v of [...ids.values.flatMap((x) => [x.value, x.value.trim()]), ...(ids.field && ids.field !== 'Id' ? (facts.campaigns ?? []).map((c) => c.value) : [])]) spelled.set(norm(v), new Set([...(spelled.get(norm(v)) ?? []), v]));
  const near = [...spelled].filter(([k, set]) => new Set([...set].map((x) => (exact.has(k) ? x : x.toLowerCase()))).size > 1 && ids.values.some((x) => norm(x.value) === k)).map(([, set]) => [...set]);
  if (near.length)
    out.push({ weight: 'wrong', where: [], what: `The same identifier is written in different ways: ${near.slice(0, 3).map((x) => x.map((y) => `“${y}”`).join(' and ')).join('; ')}`, means: `A space more or less is another identifier${exact.size ? ', and a formula minds upper and lower case' : ''}. An answer arrives without the spaces at its ends.`, fix: 'Write it the same way in the decision, on the campaign and on the website.' });
  if (!ids.field || !facts.campaigns) return out;
  const spelt = new Set(near.flat());
  // Several submissions at once are worked through together, and then only exactly the same text is found (tried).
  const finds = [...s.els.values()].filter((e) => e.kind === 'lookup' && e.what === 'Campaign');
  const small = finds.flatMap(filtersOf).some((f) => f.field === ids.field && answersIn(s, refsIn(refValue(f.value))).has(ids.input) && !rawAnswers(s, refValue(f.value), LOWERS).size);
  const other = ids.field === 'Id' ? [] : ids.values.filter((v) => v.campaign && !spelt.has(v.value) && v.campaign.value !== (small ? v.value.toLowerCase() : v.value));
  if (other.length)
    out.push({ weight: 'wrong', where: labels(finds), what: `${many(other.length, 'campaign has', 'campaigns have')} an identifier with other capitals: ${quoted(other.map((v) => `${v.campaign!.value} (${v.campaign!.name})`), 8)}`, means: 'It’s found when one form comes in alone. When several people send at once, it isn’t, and they aren’t added to the campaign.', fix: small ? `Write ${ids.field} in small letters: the flow looks for that.` : `Write ${ids.field} exactly as the website sends it.` });
  const none = ids.values.filter((v) => v.campaign === null && !spelt.has(v.value)).map((v) => v.value);
  if (none.length)
    out.push({ weight: 'wrong', where: labels([...s.els.values()].filter((e) => e.kind === 'lookup' && e.what === 'Campaign')), what: `${many(none.length, 'identifier has', 'identifiers have')} no campaign: ${quoted(none, 8)}`, means: 'A visitor of these forms isn’t added to a campaign.', fix: `Fill in ${ids.field} on the right campaign, or take the identifier out of the flow.` });
  if (ids.field === 'Id' || !ids.values.length) return out;
  const known = new Set([...ids.values.map((v) => norm(v.value)), ...[...facts.elsewhere].map(norm)]);
  const extra = facts.campaigns.filter((c) => c.value.trim() && !known.has(norm(c.value)));
  if (extra.length)
    out.push({ weight: 'know', where: [], what: `${many(extra.length, 'campaign has', 'campaigns have')} an identifier that no outcome knows: ${quoted(extra.map((c) => `${c.value} (${c.name})`), 8)}`, means: 'If a form sends it, the flow takes the way for everything else, without the fixed values.', fix: 'Add it to the outcome of its group. If the form is gone, there’s nothing to do.' });
  return out;
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

export const PREFIXES: Record<string, { object: string; one: string }> = {
  '0eF': { object: 'EngagementChannelType', one: 'channel type' }, '0Xl': { object: 'CommSubscription', one: 'subscription' }, '0eB': { object: 'CommSubscriptionChannelType', one: 'subscription channel' },
  '012': { object: 'RecordType', one: 'record type' }, '701': { object: 'Campaign', one: 'campaign' }, '00G': { object: 'Group', one: 'queue or group' }, '005': { object: 'User', one: 'user' }, '20Y': { object: 'ManagedContent', one: 'content' },
};
const ID = new RegExp(`(?<![A-Za-z0-9_])(?:${Object.keys(PREFIXES).join('|')})[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?(?![A-Za-z0-9_])`, 'g');
/** The record IDs written into a step. The master record type is the same in every org. */
export function idsIn(el: El): string[] {
  const text = JSON.stringify(el.raw).replaceAll('\\"', '"');
  return [...new Set(text.match(ID) ?? [])].filter((x) => (x.length === 18 ? isCheckedId(x) : /\d/.test(x.slice(3))) && !x.startsWith('012000000000000'));
}
const ACTION = /mail|notif|slack|chatter/i;
/** Every step that tells someone, with the addresses written in it. */
export const tells = (s: Shape, up: Caller | null = null): { el: El; to: string[]; answers: string[] }[] =>
  [...s.els.values()].filter((e) => e.kind === 'action' && ACTION.test(e.what)).map((el) => {
    const params = ((el.raw.inputParameters as Row[] | undefined) ?? []).filter((p) => /address|recipient|^to/i.test(String(p.name)));
    const texts = params.flatMap((p) => textsOf(s, refValue(p.value), up));
    return { el, to: [...new Set(texts.flatMap((t) => t.match(/[^\s,;<>"]+@[^\s,;<>"]+/g) ?? []))], answers: [...answersIn(s, params.flatMap((p) => refsIn(refValue(p.value))), up)] };
  });
export const isConsent = (el: El) => el.kind === 'action' && /consent/i.test(el.what);
const RULES = /assignmentrule/i;

const FAULTS = new Set(['create', 'update', 'delete', 'action']);
const LONE = 'nothing after it happens, and nobody hears of it.';

/** A step saves someone itself, or calls a flow that does. */
const savesIn = (facts: Facts) => {
  const saves = (el: El, over: readonly string[]): boolean => {
    const name = el.what.toLowerCase();
    return savesPerson(el) || (el.kind === 'subflow' && !over.includes(name) && [...(facts.subflows.get(name)?.shape?.els.values() ?? [])].some((e) => saves(e, [...over, name])));
  };
  return (el: El) => saves(el, []);
};
/** Steps by their labels, with the ones that lead to their flow. */
const pathOf = (up: Caller | null): string => (up ? `${pathOf(up.up)}${up.el.label} → ` : '');

/** One flow: the one the form starts, or one it calls. `up` is who calls it. `asks` are the questions about marketing. */
function plain(s: Shape, facts: Facts, up: Caller | null, asks: readonly string[], not: NotChecked[]): Finding[] {
  const out: Finding[] = [];
  const at = (els: readonly El[]) => labels(els).map((l) => `${pathOf(up)}${l}`);
  const loses = (el: El) => losesPerson(s, el, savesIn(facts), up);
  const live = reach(s, s.start);
  const els = [...s.els.values()].filter((e) => live.has(e.name));
  const weigh = (el: El): Weight => (loses(el) ? 'loses' : 'wrong');

  // Create Consent before the person is saved has a finding of its own.
  const early = (el: El) => isConsent(el) && loses(el);
  const open = els.filter((e) => FAULTS.has(e.kind) && !e.fault && !early(e));
  // What a fault path does when it fails itself: there's nothing left to tell anybody.
  const last = new Set(els.filter((e) => e.fault).flatMap((e) => [...reach(s, e.fault)]));
  const silent = open.filter((e) => !(ACTION.test(e.what) && last.has(e.name)));
  for (const w of ['loses', 'wrong'] as const) {
    const these = silent.filter((e) => weigh(e) === w);
    if (these.length) out.push({ weight: w, where: at(these), what: `${many(these.length, 'step has', 'steps have')} no fault path`, means: w === 'loses' ? `When ${these.length === 1 ? 'it' : 'one'} stops, ${up ? 'the subflow undoes all it did, the person isn’t saved,' : 'the person isn’t saved,'} and nobody hears of it.` : `When ${these.length === 1 ? 'it' : 'one'} stops, ${LONE}`, fix: 'Add a fault path that saves what can be saved and sends an email with what the visitor typed.' });
  }
  const looks = els.filter((e) => e.kind === 'lookup' && !e.fault);
  if (looks.length) out.push({ weight: 'know', where: at(looks), what: `${many(looks.length, 'look-up has', 'look-ups have')} no fault path`, means: `This stops rarely, for example when the flow may not see a field. Then ${LONE}`, fix: 'Lead the fault path to the same email as the other steps.' });

  const rules = up ? [] : els.filter((e) => e.kind === 'action' && RULES.test(e.what));
  if (rules.length) out.push({ weight: weigh(rules[0]!), where: at(rules), what: 'It runs the assignment rules itself', means: 'Salesforce refuses that in a flow that a form starts, so new leads aren’t assigned.', fix: 'Put that step in a flow of its own, and call it as a subflow.' });

  // IDs, a finding for each kind.
  const written = els.flatMap((el) => idsIn(el).map((id) => ({ el, id })));
  for (const [prefix, { one }] of Object.entries(PREFIXES)) {
    const known = facts.ids.get(prefix);
    const gone = known ? written.filter((x) => x.id.startsWith(prefix) && !known.has(id15(x.id))) : [];
    if (!gone.length) continue;
    const steps = [...new Set(gone.map((x) => x.el))];
    out.push({ weight: steps.some((e) => e.kind !== 'decision' && loses(e)) ? 'loses' : 'wrong', where: at(steps), what: `This org has no ${one} with the ID ${[...new Set(gone.map((x) => x.id))].join(', ')}`, means: steps.some((e) => FAULTS.has(e.kind)) ? 'It’s from another org, or deleted. The step stops, or writes nothing useful.' : 'It’s from another org, or deleted. The flow never finds it.', fix: `Choose the ${one} of this org in Flow Builder. Better: look it up by its name.` });
  }
  const people = written.filter((x) => x.id.startsWith('005') && facts.users?.has(id15(x.id))).map((x) => ({ ...x, u: facts.users!.get(id15(x.id))! }));
  const off = people.filter((x) => !x.u.active);
  if (off.length) out.push({ weight: 'wrong', where: at(off.map((x) => x.el)), what: `${quoted([...new Set(off.map((x) => x.u.name))])} is written into the flow, and isn’t active any more`, means: 'The notice reaches nobody, or the record gets an owner who’s gone.', fix: 'Use a queue, or someone who’s active.' });
  const groups = written.filter((x) => x.id.startsWith('00G') && facts.queues?.has(id15(x.id))).map((x) => ({ ...x, q: facts.queues!.get(id15(x.id))! }));
  const empty = groups.filter((x) => !x.q.members && !x.q.email);
  if (empty.length) out.push({ weight: 'wrong', where: at(empty.map((x) => x.el)), what: `${quoted([...new Set(empty.map((x) => x.q.name))])} is written into the flow, and has no members`, means: 'Nobody sees what arrives there.', fix: 'Add members, or an email address for the queue.' });
  const mails = tells(s, up).filter((x) => live.has(x.el.name) && x.to.length);
  const hand = [...new Set([...people.filter((x) => x.u.active).map((x) => x.u.name), ...groups.filter((x) => x.q.members || x.q.email).map((x) => x.q.name), ...mails.flatMap((x) => x.to)])];
  if (hand.length) out.push({ weight: 'know', where: at([...people.map((x) => x.el), ...groups.map((x) => x.el), ...mails.map((x) => x.el)]), what: `Written by hand in the flow: ${quoted(hand, 8)}`, means: 'When they leave or the address changes, the notice is lost without a word.', fix: 'Check that someone reads it. A shared address lasts longer than a person.' });

  // Consent.
  for (const el of els.filter(isConsent)) {
    const status = /consentStatus\W+([^"\\]+)/.exec(JSON.stringify(el.raw))?.[1] ?? '';
    if ([status, ...refsIn({ text: status }).flatMap((ref) => textsOf(s, { ref }, up))].some((x) => /opt_?out/i.test(x))) continue;
    const said = answersIn(s, refsIn({ text: status }), up);
    const decided = new Set([...decidedBy(s, el, up), ...said]);
    const known = asks.length > 0 && (askedFirst(s, el, new Set(asks), up) || [...said].some((a) => asks.includes(a)));
    if (!known)
      out.push(asks.length || !decided.size
        ? { weight: 'wrong', where: at([el]), what: 'Everybody who sends the form is opted in', means: asks.length ? `The form asks (${asks.join(', ')}), but the flow doesn’t look at the answer before it records consent.` : 'Nothing on the form looks like a question about marketing, and consent is recorded all the same.', fix: asks.length ? 'Put a decision before it that looks at the answer, and record consent only for yes.' : 'Ask on the form, and record consent only for yes.' }
        : { weight: 'know', where: at([el]), what: `Consent depends on ${[...decided].join(', ')}`, means: 'None of these looks like a question about marketing. If none is, people are opted in without being asked.', fix: 'Check that one of them is the consent question.' });
    if (loses(el)) out.push({ weight: 'loses', where: at([el]), what: 'Consent is recorded before the person is saved', means: `When it stops, the person isn’t saved${el.fault ? '. The fault path doesn’t save them either.' : ', and nobody hears of it.'}`, fix: 'Move it after the lead or contact is saved, and give it a fault path.' });
  }

  // Texts that arrive as HTML.
  const raw = writesOf(s, up).filter((w) => live.has(w.el.name)).flatMap((w) => {
    const type = facts.fields.get(w.object)?.find((f) => f.name.toLowerCase() === w.field.toLowerCase())?.type;
    const made = w.value && 'ref' in w.value ? s.formulas.get(w.value.ref)?.type : undefined;
    return (!made || made === 'String') && (type ? TEXTUAL.test(type) : !/email|phone|date/i.test(w.field)) && rawAnswers(s, w.value, undefined, up).size ? [w] : [];
  });
  if (raw.length) out.push({ weight: 'wrong', where: at(raw.map((w) => w.el)), what: `Special characters stay as code in ${[...new Set(raw.map((w) => w.field))].slice(0, 8).join(', ')}`, means: 'O’Neil is saved as O&#39;Neil, and Acme & Sons as Acme &amp\\; Sons.', fix: 'Undo it with a formula of SUBSTITUTE() before saving.' });

  out.push(...fieldFindings(s, facts, up, at, weigh, live, not));
  // Subflows run inside the org. There, these formulas don't stop, and a search doesn't mind capitals (tried).
  if (up) return out;
  // Someone looked up by the address the way it was typed. The org keeps addresses in small letters.
  const typed = els.filter((e) => e.kind === 'lookup' && filtersOf(e).some((f) => /email/i.test(String(f.field)) && f.operator === 'EqualTo' && rawAnswers(s, refValue(f.value), LOWERS).size));
  if (typed.length) out.push({ weight: 'wrong', where: labels(typed), what: 'People are looked up by the address as they typed it', means: 'Salesforce keeps addresses in small letters. When several people send at once, it finds only exactly the same text, so somebody who typed a capital becomes a second lead.', fix: 'Look up a formula instead: LOWER() of the address.' });
  out.push(...formulaFindings(s, facts, at, weigh, live));
  return out;
}

const UNSURE_FIELD = new Set(['CampaignMember.Status', 'Lead.OwnerId']);
function fieldFindings(s: Shape, facts: Facts, up: Caller | null, at: (els: El[]) => string[], weigh: (el: El) => Weight, live: Set<string>, not: NotChecked[]): Finding[] {
  const out: Finding[] = [];
  const writes = writesOf(s, up).filter((w) => live.has(w.el.name));
  for (const object of new Set(writes.map((w) => w.object))) {
    const fields = facts.fields.get(object);
    if (!fields) {
      if (!facts.not.some((n) => n.what.includes(object))) not.push({ what: `The fields of ${object || 'a record'} in ${s.label}`, why: 'This page reads the fields of leads, contacts, campaign members and accounts.' });
      continue;
    }
    const by = new Map(fields.map((f) => [f.name.toLowerCase(), f]));
    const gone = writes.filter((w) => w.object === object && !by.has(w.field.toLowerCase()));
    if (gone.length) out.push({ weight: gone.some((w) => weigh(w.el) === 'loses') ? 'loses' : 'wrong', where: at(gone.map((w) => w.el)), what: `${object} has no field ${[...new Set(gone.map((w) => w.field))].join(', ')} that you can see`, means: 'If it’s gone, the record is refused. If it’s only hidden from you, all is well.', fix: 'Look for it in Setup. Then choose the right field in the flow.' });
    for (const w of writes) {
      const f = w.object === object ? by.get(w.field.toLowerCase()) : undefined;
      if (!f?.picklistValues || !/picklist/.test(f.type) || UNSURE_FIELD.has(`${object}.${f.name}`)) continue;
      const values = textsOf(s, w.value, up).flatMap((v) => (f.type === 'multipicklist' ? v.split(';') : [v])).map((v) => v.trim()).filter(Boolean);
      const bad = [...new Set(values)].filter((v) => !f.picklistValues!.includes(v));
      if (!bad.length) continue;
      const nearly = bad.every((v) => f.picklistValues!.some((x) => norm(x) === norm(v)));
      const what = `${object}.${f.name} has no active value ${quoted(bad)}`;
      if (out.some((x) => x.what === what)) continue;
      out.push(f.restrictedPicklist && !nearly
        ? { weight: weigh(w.el), where: at([w.el]), what, means: 'The field takes only its own values, so Salesforce refuses the whole record.', fix: 'Write a value the field has, or add this one to the field.' }
        : { weight: 'wrong', where: at([w.el]), what, means: nearly ? 'It’s written differently from the field’s own value, so lists and reports may miss it.' : 'It’s stored, but nobody can choose it in a filter or a list.', fix: 'Write the value the way the field has it.' });
    }
  }
  return out;
}

const call = (name: string) => new RegExp(`\\b${name}\\s*\\(`, 'i');
function formulaFindings(s: Shape, facts: Facts, at: (els: El[]) => string[], weigh: (el: El) => Weight, live: Set<string>): Finding[] {
  const out: Finding[] = [];
  const add = (users: El[], name: string, what: string, means: string, fix: string) => out.push({ weight: users.some((e) => weigh(e) === 'loses') ? 'loses' : 'wrong', where: at(users), what: `The formula ${name} ${what}`, means, fix });
  for (const [name, { expression: x }] of s.formulas) {
    const users = usersOf(s, name).filter((e) => live.has(e.name));
    if (!users.length) continue;
    const list = [...x.matchAll(/\bTEXT\s*\(\s*\{!([\w.]+)\}\s*\)/gi)].map((m) => m[1]!).filter((ref) => {
      const [base, field] = ref.split('.') as [string, string | undefined];
      const object = s.records.get(base) ?? s.els.get(base)?.what ?? '';
      return !!field && /picklist/.test(facts.fields.get(object)?.find((f) => f.name.toLowerCase() === field.toLowerCase())?.type ?? '');
    });
    if (list.length) add(users, name, `uses TEXT() on a picklist: ${list.join(', ')}`, 'A flow that a form starts stops there, for every visitor.', 'Copy the field into a text variable first, and use that.');
    // Asked in a decision before the step, or earlier in the same formula.
    const asks = /\b(ISNUMBER|REGEX)\s*\(/i;
    const guarded = (input: string) => users.every((u) => decidedBy(s, u).has(input) && [...s.els.values()].some((d) => d.kind === 'decision' && d.rules.some((r) => r.conditions.some((c) => asks.test(s.formulas.get(c.left)?.expression ?? '') && answersIn(s, [c.left]).has(input)))));
    for (const fn of ['VALUE', 'DATEVALUE'] as const) {
      const pos = x.search(call(fn));
      if (pos < 0 || asks.test(x.slice(0, pos))) continue;
      const inputs = [...answersIn(s, refsIn({ text: x.slice(pos) }))];
      if (inputs.length && !inputs.every(guarded)) add(users, name, `uses ${fn}() on ${inputs.join(', ')} without asking first`, fn === 'VALUE' ? 'A visitor who types “many”, or nothing, stops the flow.' : 'A date like 31/12/2026, or one that doesn’t exist, stops the flow.', `Ask with ${fn === 'VALUE' ? 'ISNUMBER' : 'REGEX'} before, inside an IF.`);
    }
    for (const fn of ['ISNUMBER', 'REGEX'] as const) {
      const m = new RegExp(`\\b${fn}\\s*\\(\\s*\\{!([\\w.$]+)\\}`, 'i').exec(x);
      if (!m || !canBeNull(s, m[1]!) || /\bISBLANK\s*\(/i.test(x.slice(0, m.index))) continue;
      const from = [...answersIn(s, [m[1]!])];
      add(users, name, `uses ${fn}() on something that can be missing: ${m[1]}`, `When the website doesn’t send ${from.join(', ') || 'it'}, the flow stops.`, 'Ask with ISBLANK first, inside an IF, and give it a text instead.');
    }
  }
  return out;
}
/** Straight from the form, or a formula that gives nothing for an empty answer. */
function canBeNull(s: Shape, ref: string): boolean {
  if (ref.startsWith('$Form.')) return true;
  const f = s.formulas.get(ref);
  if (f) return /^\s*TRIM\s*\(/i.test(f.expression) || /\bNULL\b/i.test(f.expression);
  const given = s.given.get(ref);
  return !!given?.length && given.every((v) => !!v && 'ref' in v && v.ref.startsWith('$Form.'));
}

const TEXTUAL = /^(string|textarea|picklist|multipicklist|combobox|url)$/;
/** Everything that's wrong with a form's flow. `now` is what the checks need to know about its versions and runs. */
export function check(flow: DeskFlow, published: boolean, facts: Facts, runs: Runs | null): Checked {
  const v = versionOf(flow);
  const s = v?.shape;
  if (!v || !s) return { findings: [], not: [{ what: `The flow ${flow.label}`, why: v?.why || 'It has no version.' }], looked: [], ids: null };
  const not = [...facts.not];
  const asks = (facts.inputs ?? [...answersRead(s)]).filter(looksLikeConsent);
  const scenes = withCalled({ ...s, called: facts.subflows });
  const out: Finding[] = [];
  const problem = new Map<Finding, string>();
  const add = (x: Shape, f: Finding) => { out.push(f); problem.set(f, [x.api, f.what, ...f.where.map((w) => w.split(' → ').at(-1))].join('\n')); };
  for (const x of scenes) for (const f of plain(x.s, facts, x.up, asks, not)) add(x.s, f);
  const live = reach(s, s.start);
  const els = [...s.els.values()].filter((e) => live.has(e.name));

  if (!flow.active) out.push({ weight: published ? 'loses' : 'know', where: [], what: 'The flow isn’t active', means: published ? 'The form is published, but what visitors send is saved nowhere.' : 'It isn’t live yet: nothing that’s sent is saved.', fix: 'Activate the flow. That also publishes its form handler.' });
  if (flow.active && flow.draft) out.push({ weight: 'know', where: [], what: `A newer version ${flow.draft.number} isn’t active`, means: `Visitors still get version ${flow.active.number}. This page checked that one.`, fix: 'Activate the newer one when it’s ready, or delete it.' });
  if (flow.active && runs?.last && Date.parse(flow.active.changed) > Date.parse(runs.last)) out.push({ weight: 'know', where: [], what: 'Nobody has sent the form since the flow last changed', means: 'So nobody knows yet whether the change works.', fix: 'Try it, on the next tab.' });

  // What's sent and what's read.
  if (facts.inputs) {
    const read = answersRead(s);
    const unread = facts.inputs.filter((i) => !read.has(i));
    const absent = [...read].filter((r) => !facts.inputs!.includes(r));
    if (unread.length) out.push({ weight: 'know', where: [], what: `The flow never reads ${unread.join(', ')}`, means: 'What a visitor answers there is thrown away.', fix: 'Save it in the flow, or take the field off the form.' });
    if (absent.length) out.push({ weight: 'wrong', where: labels(els.filter((e) => refsOf(e).some((r) => absent.some((a) => r === `$Form.${a}`)))), what: `The flow reads ${absent.join(', ')}, which the form doesn’t have`, means: 'The flow gets nothing there, and Salesforce refuses to activate a new version.', fix: 'Give the form a field with that external name, or take it out of the flow.' });
  }

  // The identifiers.
  const ids = identifiersOf(s, facts.campaigns);
  if (ids) {
    out.push(...identifierFindings(s, ids, facts));
    if (ids.unread.length) not.push({ what: `The identifiers of ${quoted(ids.unread)}`, why: 'The outcome compares in a way this page can’t read.' });
    const coded = ids.values.filter((x) => /[&<>"';]/.test(x.value)).map((x) => x.value);
    const cleaned = els.some((d) => d.kind === 'decision' && d.rules.some((r) => r.conditions.some((c) => answersIn(s, [c.left]).has(ids.input) && !rawAnswers(s, { ref: c.left }).size)));
    if (coded.length && !cleaned) out.push({ weight: 'wrong', where: [], what: `${quoted(coded)} has a character that arrives as code`, means: 'The decision never recognizes it.', fix: 'Use letters, numbers and spaces only.' });
  }

  // The flows it calls, and the ones those call.
  for (const x of scenes) {
    const near = reach(x.s, x.s.start);
    for (const el of x.s.els.values()) {
      if (el.kind !== 'subflow' || !near.has(el.name)) continue;
      const sub = facts.subflows.get(el.what.toLowerCase());
      if (!sub) not.push({ what: `The subflow ${el.what}`, why: 'It couldn’t be read.' });
      else if (!sub.active) add(x.s, { weight: losesPerson(x.s, el, savesIn(facts), x.up) ? 'loses' : 'wrong', where: [`${pathOf(x.up)}${el.label}`], what: `The subflow ${el.what} isn’t active, or isn’t in this org`, means: 'The flow stops at this step.', fix: 'Activate it.' });
      else if (!sub.shape) not.push({ what: `The subflow ${el.what}`, why: 'What’s in it couldn’t be read.' });
    }
  }

  const looked = [`Version ${v.number}, ${flow.active ? 'the active one' : 'a draft'}: ${many(els.length, 'step', 'steps')}`, ...(scenes.length > 1 ? [many(new Set(scenes.slice(1).map((x) => x.s)).size, 'subflow', 'subflows')] : []), ...(facts.inputs ? [many(facts.inputs.length, 'field of the form', 'fields of the form')] : []), ...(ids?.values.length ? [many(ids.values.length, 'identifier', 'identifiers')] : []), ...(facts.fields.size ? [`the fields and picklists of ${[...facts.fields.keys()].join(', ')}`] : [])];
  // Called twice, a subflow still has each of its problems once: the worst way.
  const once = sorted(out).filter((f, i, all) => !problem.has(f) || all.findIndex((x) => problem.get(x) === problem.get(f)) === i);
  return { findings: once, not: not.filter((n, i) => not.findIndex((m) => m.what === n.what) === i), looked, ids };
}
export const sorted = (f: readonly Finding[]): Finding[] => [...f].sort((a, b) => ORDER.indexOf(a.weight) - ORDER.indexOf(b.weight));

/** What has to be asked of the org before a flow can be checked. */
export function wants(s: Shape): { ids: Map<string, string[]>; objects: string[]; subflows: string[]; campaignField: string; campaignIds: string[] } {
  const els = [...s.els.values()];
  const ids = new Map<string, string[]>();
  for (const id of new Set(els.flatMap(idsIn))) ids.set(id.slice(0, 3), [...(ids.get(id.slice(0, 3)) ?? []), id]);
  const who = identifiersOf(s, null);
  return {
    ids, objects: [...new Set(els.filter((e) => ['create', 'update', 'lookup'].includes(e.kind)).map((e) => e.what))].filter((o) => ['Lead', 'Contact', 'CampaignMember', 'Account'].includes(o)),
    subflows: [...new Set(els.filter((e) => e.kind === 'subflow').map((e) => e.what))], campaignField: who?.field ?? '', campaignIds: who?.field === 'Id' ? who.values.map((v) => v.value) : [],
  };
}

// ---------------------------------------------------------------------------
// To Excel
// ---------------------------------------------------------------------------

export interface Sheet { name: string; columns: string[]; rows: Cell[][] }
export function checkSheets(all: readonly { form: string; flow: string; checked: Checked }[]): Sheet[] {
  return [
    { name: 'Findings', columns: ['Form', 'Flow', 'Weight', 'What’s wrong', 'Where', 'What it does to a visitor', 'What to do'], rows: all.flatMap(({ form, flow, checked: c }) => [...c.findings.map((f) => [form, flow, WEIGHT[f.weight], f.what, f.where.join(', '), f.means, f.fix]), ...c.not.map((n) => [form, flow, 'Not checked', n.what, '', n.why, ''])]) },
    { name: 'Identifiers', columns: ['Form', 'Flow', 'Identifier', 'Campaign', 'Campaign ID', 'Member status', 'Outcome', 'Fixed values'], rows: all.flatMap(({ form, flow, checked: c }) => (c.ids?.values ?? []).map((v) => [form, flow, v.value, v.campaign ? v.campaign.name : v.campaign === null ? 'None' : 'Not checked', v.campaign?.id ?? '', v.status, v.outcomes.map((o) => o.label).join(', '), v.fixed.map(([n, x]) => `${n} = ${x}`).join('\n')])) },
  ];
}
