// Case assignment, auto-response and escalation rules: reading their files, finding the
// lines that can never match, and which open cases an escalation rule should have caught.

import { str, type Row } from './loyalty';
import { all, readXml, text, type El } from './xml';

export type RuleKind = 'AssignmentRules' | 'AutoResponseRules' | 'EscalationRules';
export interface Criterion {
  field: string;
  op: string;
  value: string;
}
export interface Entry {
  criteria: Criterion[];
  /** "1 AND (2 OR 3)". Empty: all of them must match. */
  logic: string;
  formula: string;
  to: string;
  toType: string;
  template: string;
  /** Escalation: whose clock counts, from when, and whether a change stops it. */
  hours: string;
  from: string;
  stops: boolean;
  actions: { minutes: number; to: string; toType: string; tells: string }[];
}
export interface Rule {
  name: string;
  active: boolean;
  entries: Entry[];
}

export function readRules(xml: string, kind: RuleKind): Rule[] {
  const tag = { AssignmentRules: 'assignmentRule', AutoResponseRules: 'autoResponseRule', EscalationRules: 'escalationRule' }[kind];
  // An org without any sends one empty tag.
  if (/<\w+Rules\b[^>]*\/>\s*$/.test(xml)) return [];
  return all(readXml(xml), tag).map((r) => ({ name: text(r, 'fullName'), active: text(r, 'active') === 'true', entries: all(r, 'ruleEntry').map(readEntry) }));
}
export const readCriteria = (e: El, tag: string): Criterion[] => all(e, tag).map((c) => ({ field: text(c, 'field'), op: text(c, 'operation'), value: text(c, 'value') || text(c, 'valueField') }));
const readEntry = (e: El): Entry => ({
  criteria: readCriteria(e, 'criteriaItems'), logic: text(e, 'booleanFilter'), formula: text(e, 'formula'), to: text(e, 'assignedTo'), toType: text(e, 'assignedToType'), template: text(e, 'template'),
  hours: text(e, 'businessHoursSource') || 'None', from: text(e, 'escalationStartTime') || 'CaseCreation', stops: text(e, 'disableEscalationWhenModified') === 'true',
  actions: all(e, 'escalationAction').map((a) => ({ minutes: Number(text(a, 'minutesToEscalation')) || 0, to: text(a, 'assignedTo'), toType: text(a, 'assignedToType'), tells: [text(a, 'notifyTo'), text(a, 'notifyCaseOwner') === 'true' ? 'the owner' : ''].filter(Boolean).join(', ') })),
});

const bare = (field: string) => field.replace(/^Case\./, '');
const WORDS: Record<string, string> = { equals: 'is', notEqual: 'isn’t', contains: 'contains', notContain: 'doesn’t contain', startsWith: 'starts with', lessThan: 'is under', greaterThan: 'is over', lessOrEqual: 'is at most', greaterOrEqual: 'is at least', includes: 'includes', excludes: 'leaves out' };
export const conditionText = (c: Criterion) => `${bare(c.field)} ${WORDS[c.op] ?? c.op} ${c.value || 'empty'}`;
/** What a line looks for, in words. */
export function entryText(e: Entry): string {
  if (e.formula) return `Formula: ${e.formula}`;
  if (!e.criteria.length) return 'Every case';
  return e.logic ? `${e.criteria.map((c, i) => `${i + 1}: ${conditionText(c)}`).join('; ')} (${e.logic})` : e.criteria.map(conditionText).join(' and ');
}
export const minutesText = (m: number) => (m % 1440 === 0 && m >= 1440 ? `${m / 1440} ${m === 1440 ? 'day' : 'days'}` : m % 60 === 0 && m ? `${m / 60} h` : `${m} min`);

const choices = (value: string) => value.split(',').map((v) => v.trim()).filter(Boolean);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Why each line can never match, or null. `picks`: each picklist's active values. */
export function neverMatches(rule: Rule, picks: ReadonlyMap<string, ReadonlyMap<string, string>>): (string | null)[] {
  const catchAll = rule.entries.findIndex((e) => !e.criteria.length && !e.formula);
  return rule.entries.map((e, i) => {
    if (catchAll >= 0 && i > catchAll) return `line ${catchAll + 1} takes every case before it`;
    const twin = rule.entries.findIndex((x) => entryText(x) === entryText(e));
    if (twin < i) return `line ${twin + 1} looks for the same thing first`;
    // With “or” in it, one condition that never holds isn't enough to say so.
    if (e.logic && /\bor\b|\bnot\b/i.test(e.logic)) return null;
    const wanted = e.criteria.filter((c) => c.op === 'equals' && c.value);
    for (const c of wanted) {
      const list = picks.get(bare(c.field));
      if (list?.size && !choices(c.value).some((v) => [...list].some(([k, label]) => same(k, v) || same(label, v)))) return `${bare(c.field)} has no active value “${c.value}”`;
      const other = wanted.find((x) => x !== c && x.field === c.field && !choices(x.value).some((v) => choices(c.value).some((y) => same(v, y))));
      if (other) return `${bare(c.field)} can’t be both “${c.value}” and “${other.value}”`;
    }
    return null;
  });
}

/** Whether a case meets one condition. Null: this app can't tell. */
function meets(c: Criterion, r: Row): boolean | null {
  const field = bare(c.field);
  if (field.includes('.') || !(field in r) || (c.op !== 'equals' && c.op !== 'notEqual')) return null;
  const now = str(r, field);
  const hit = choices(c.value).some((v) => same(v, now) || (typeof r[field] === 'boolean' && same(v, r[field] ? '1' : '0'))) || (!c.value && !now);
  return c.op === 'equals' ? hit : !hit;
}
export const escalationFields = (rule: Rule) => [...new Set(rule.entries.flatMap((e) => e.criteria.map((c) => bare(c.field))))].filter((f) => /^\w+$/.test(f));

/** Escalations run a few times an hour, so a case is only overdue after this. */
const SLACK = 2 * 3_600_000;
/** When a case should have been escalated, if that has passed. Null: not yet, or this app can't tell. */
export function missedEscalation(rule: Rule, r: Row, now: Date): { due: string; minutes: number } | null {
  for (const e of rule.entries) {
    if (e.formula || e.logic) return null;
    const said = e.criteria.map((c) => meets(c, r));
    if (said.includes(false)) continue;
    // The first line that fits decides. An unsure one could be it.
    if (said.includes(null) || !e.actions.length || e.hours !== 'None') return null;
    const [made, changed] = [str(r, 'CreatedDate'), str(r, 'LastModifiedDate')];
    if (e.stops && changed !== made) return null;
    const minutes = Math.min(...e.actions.map((a) => a.minutes));
    const due = Date.parse(e.from === 'CaseCreation' ? made : changed) + minutes * 60_000;
    return now.getTime() > due + SLACK ? { due: new Date(due).toISOString(), minutes } : null;
  }
  return null;
}
