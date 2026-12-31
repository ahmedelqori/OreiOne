// Trying a form with real submissions: what's sent, what became of it, and what may be taken away again. Pure:
// form-desk-send.ts sends and looks.

import { landsIn, withCalled, type Shape } from './form-desk-flow';
import { comparedIn, looksLikeConsent, type Identifier, type Sheet } from './form-desk';
import { LONGEST_ANSWER } from './migration-forms';
import type { Row } from './loyalty';
import type { FieldInfo } from './soql';

// ---------------------------------------------------------------------------
// The fields of a form
// ---------------------------------------------------------------------------

export interface HandlerField {
  /** The name the website sends. */
  name: string;
  label: string;
  type: string;
  required: boolean;
  /** The field of a record it was made from, like `Lead.Email`. */
  from: string;
}
const text = (v: unknown) => (typeof v === 'string' ? v : '');
/** The fields of a form or a form handler, in their order. */
export function readFields(body: unknown): HandlerField[] {
  const out: HandlerField[] = [];
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== 'object') return;
    const o = x as Row;
    const name = text(o.externalField) || text(o['sfdc_cms:formInputNameProperty']);
    if (name && !out.some((f) => f.name === name)) {
      const ref = /\{!(\w+)\.(\w+)\}/.exec(text(o['sfdc_cms:fieldReference']));
      out.push({ name, label: text(o['sfdc_cms:formInputLabelProperty']) || name, type: text(o['sfdc_cms:fieldType']), required: o['sfdc_cms:formInputRequiredProperty'] === true, from: ref ? `${ref[1]![0]!.toUpperCase()}${ref[1]!.slice(1)}.${ref[2]}` : '' });
    }
    Object.values(o).forEach(walk);
  };
  walk(body);
  return out;
}

/** What an answer is for, from where it lands: a picklist's choices, a date… */
export interface Question extends HandlerField {
  kind: 'email' | 'date' | 'number' | 'choice' | 'choices' | 'box' | 'text';
  options: string[];
  consent: boolean;
  identifies: boolean;
  /** What the flow takes as yes. */
  yes: string;
}
export function questionsOf(fields: readonly HandlerField[], s: Shape, known: ReadonlyMap<string, FieldInfo[]>, identifier: string): Question[] {
  const lands = landsIn(s);
  const find = (object: string, field: string) => known.get(object)?.find((x) => x.name.toLowerCase() === field.toLowerCase());
  return fields.map((f) => {
    const [o, n] = f.from.split('.') as [string, string | undefined];
    const info = [...lands.filter((l) => l.answer === f.name).map((l) => find(l.object, l.field)), n ? find(o, n) : undefined].find((x) => !!x);
    const type = info?.type ?? '';
    const values = [...new Set([...s.els.values()].flatMap((e) => e.rules.flatMap((r) => comparedIn(s, r.conditions).filter((c) => c.input === f.name).flatMap((c) => c.values))))];
    const identifies = f.name === identifier;
    const consent = looksLikeConsent(f.name) || looksLikeConsent(f.label);
    const kind: Question['kind'] = identifies ? 'text' : type === 'email' || /email/i.test(f.type) ? 'email' : /^date/.test(type) ? 'date' : /^(int|double|currency|percent)$/.test(type) ? 'number' : type === 'multipicklist' ? 'choices' : type === 'picklist' ? 'choice' : type === 'boolean' || consent ? 'box' : 'text';
    return { ...f, kind, options: kind === 'choice' || kind === 'choices' ? (info?.picklistValues ?? []) : [], consent, identifies, yes: values.find((v) => /^(yes|true|on|1|y|oui)$/i.test(v)) ?? (type === 'boolean' ? 'true' : (values[0] ?? 'Yes')) };
  });
}

/** An address nobody has. example.com can't receive mail. */
export const testAddress = (stamp: string, n: number) => `oreione.test+${stamp}-${n}@example.com`;
/** Answers that are plainly a test. Consent stays empty: its row in Data Cloud can't be removed. */
export const testAnswers = (questions: readonly Question[], address: string, identifier: string): Record<string, string> =>
  Object.fromEntries(questions.map((q) => [q.name,
    q.identifies ? identifier : q.kind === 'email' ? address : q.consent ? '' : q.kind === 'date' ? '1990-02-28' : q.kind === 'number' ? '12' : q.options[0] ?? (q.kind === 'box' ? q.yes
      : /last.?name|surname|nom$/i.test(`${q.name} ${q.from}`) ? 'O’Test & "OreiOne"' : /first.?name/i.test(`${q.name} ${q.from}`) ? 'Test' : /company|organi[sz]ation/i.test(q.name) ? 'OreiOne test' : /phone|mobile/i.test(q.name) ? '+1 555 0100' : /country/i.test(q.name) ? 'France' : 'OreiOne test')]));
/** Why it can't be sent like this. */
export function stopsSending(questions: readonly Question[], answers: Readonly<Record<string, string>>): string[] {
  const email = questions.find((q) => q.kind === 'email');
  return [
    ...(email ? (/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(answers[email.name] ?? '') ? [] : ['The email address isn’t one.']) : ['This form has no email address, so a test can’t be found again.']),
    ...questions.filter((q) => q.required && !answers[q.name]?.trim() && q !== email).map((q) => `“${q.label}” is required.`),
    ...questions.filter((q) => (answers[q.name] ?? '').length > LONGEST_ANSWER).map((q) => `“${q.label}” is longer than ${LONGEST_ANSWER.toLocaleString()} characters: Salesforce refuses the whole submission.`),
  ];
}
/** An unticked box sends nothing, like on a website. */
export const bodyOf = (questions: readonly Question[], answers: Readonly<Record<string, string>>, uniqueId: string) => ({ formData: Object.fromEntries(questions.filter((q) => !(q.kind === 'box' && !answers[q.name])).map((q) => [q.name, answers[q.name] ?? ''])), uniqueId });
/** The answer to a submission. Its shape isn't documented, so whatever ends in “id” is shown. */
export function readAnswer(json: unknown): { ok: boolean; id: string; why: string } {
  const o = (json && typeof json === 'object' ? json : {}) as Row;
  const id = Object.entries(o).find(([k, v]) => /id$/i.test(k) && typeof v === 'string' && v)?.[1];
  return { ok: o.isSuccess !== false && o.success !== false, id: text(id), why: text(o.message) || text(o.errorMessage) };
}

// ---------------------------------------------------------------------------
// One submission
// ---------------------------------------------------------------------------

export interface PersonRow {
  kind: 'Lead' | 'Contact';
  id: string;
  email: string;
  /** Milliseconds. */
  created: number;
  changed: number;
  owner: string;
  account: string;
  values: Record<string, Cell>;
}
type Cell = string | number | boolean | null;
export interface MemberRow {
  id: string;
  person: string;
  campaign: string;
  campaignId: string;
  status: string;
  created: number;
}
export interface RunRow {
  status: string;
  why: string;
  step: string;
}
export interface Sub {
  n: number;
  uniqueId: string;
  address: string;
  identifier: string;
  /** Which campaign the flow should find. Undefined: none, or not known. */
  campaign: { id: string; name: string } | null | undefined;
  answers: Record<string, string>;
  /** Milliseconds. 0: not sent yet. */
  at: number;
  state: 'waiting' | 'sending' | 'sent' | 'unsure' | 'refused' | 'left';
  /** What Salesforce answered: its ID, or why it refused. */
  answer: string;
  /** Who had the address already, and their campaigns, by ID. Null: that couldn't be read, so nothing is ever deleted. */
  before: { people: string[]; members: string[] } | null;
  people: PersonRow[];
  members: MemberRow[];
  consents: { id: string; status: string }[];
  run: RunRow | null;
  /** When each step was first seen, in milliseconds after it was sent. */
  seen: Partial<Record<'received' | 'person' | 'member' | 'consent' | 'run', number>>;
  /** What it was when its records were taken away: after that, there's nothing left to compare. */
  final?: Verdict;
}
export const newSub = (n: number, uniqueId: string, address: string, identifier: Identifier | null, answers: Record<string, string>): Sub => ({ n, uniqueId, address, identifier: identifier?.value ?? '', campaign: identifier?.campaign, answers, at: 0, state: 'waiting', answer: '', before: null, people: [], members: [], consents: [], run: null, seen: {} });

/** Seconds to wait before the next look. Null: it stops after ten minutes. */
export const LOOKS = [0, 5, 10, 20, 40];
export const GIVE_UP = 600;
export const nextLook = (looks: number, since: number): number | null => (since >= GIVE_UP ? null : (LOOKS[looks] ?? 60));

export interface Compared {
  label: string;
  field: string;
  sent: string;
  arrived: string;
  same: boolean;
}
const shown = (v: Cell | undefined) => (v === null || v === undefined ? '' : String(v));
const YES = /^(yes|true|on|1|y|oui)$/i;
/** What arrived next to what was sent, for each field an answer ends up in. */
export function compareSub(s: Shape, questions: readonly Question[], sub: Sub, known: ReadonlyMap<string, FieldInfo[]>): Compared[] {
  const person = sub.people[0];
  if (!person) return [];
  const all = landsIn(s).filter((l) => l.object === person.kind && l.field in person.values && questions.some((q) => q.name === l.answer)).map((l): Compared => {
    const q = questions.find((x) => x.name === l.answer)!;
    const sent = (sub.answers[l.answer] ?? '').trim();
    const got = person.values[l.field];
    const arrived = shown(got).trim();
    const type = known.get(l.object)?.find((f) => f.name === l.field)?.type ?? '';
    const parts = (v: string) => v.split(';').map((x) => x.trim()).filter(Boolean).sort().join(';');
    const same =
      // What the flow puts in for an empty answer is its own choice.
      !sent || sent === arrived ||
      (type === 'boolean' && YES.test(sent) === (got === true)) ||
      (type === 'email' && sent.toLowerCase() === arrived.toLowerCase()) ||
      (type === 'multipicklist' && parts(sent) === parts(arrived)) ||
      (/^(int|double|currency|percent)$/.test(type) && arrived !== '' && Number(sent.replace(',', '.')) === Number(arrived)) ||
      (type.startsWith('date') && arrived.slice(0, 10) === sent.slice(0, 10));
    return { label: q.label, field: `${l.object}.${l.field}`, sent, arrived, same };
  });
  // A field with a second choice, like the last name for an empty company: one of its answers is right, so the other isn’t missing.
  return all.filter((c) => c.same || !all.some((o) => o.field === c.field && o.same && o.sent));
}

export type VerdictKey = 'right' | 'differs' | 'lost' | 'waiting' | 'left';
export interface Verdict {
  key: VerdictKey;
  words: string;
  /** What's different, or why it didn't arrive. */
  why: string[];
}
const makesMember = (s: Shape) => s.writes.some((w) => w.object === 'CampaignMember');
const failed = (r: RunRow | null) => !!r && /error|fail/i.test(r.status);
export function verdictOf(s: Shape, questions: readonly Question[], sub: Sub, known: ReadonlyMap<string, FieldInfo[]>, now: number): Verdict {
  if (sub.final) return sub.final;
  if (sub.state === 'left') return { key: 'left', words: 'Not sent', why: sub.answer ? [sub.answer] : [] };
  if (sub.state === 'refused') return { key: 'lost', words: 'Not arrived', why: [`Salesforce refused it: ${sub.answer}`] };
  if (sub.state === 'waiting' || sub.state === 'sending') return { key: 'waiting', words: sub.state === 'sending' ? 'Sending' : 'Waiting its turn', why: [] };
  const since = (now - sub.at) / 1000;
  const stopped = sub.run && failed(sub.run) ? [`The flow stopped${sub.run.step ? ` at “${sub.run.step}”` : ''}: ${sub.run.why || 'it didn’t say why'}`] : [];
  // Somebody who was there already counts once the flow has changed them.
  const arrived = sub.people.some((p) => !sub.before?.people.includes(p.id) || p.changed >= sub.at - SKEW);
  if (!arrived) {
    if (stopped.length) return { key: 'lost', words: 'Not arrived', why: stopped };
    if (since < GIVE_UP) return { key: 'waiting', words: 'Still waiting', why: [] };
    return { key: 'lost', words: 'Not arrived', why: [sub.run ? 'The flow ended without an error, and saved nobody with this address.' : 'After 10 minutes, nobody has this address, and Data Cloud shows no run. The flow may not be active.'] };
  }
  const why = compareSub(s, questions, sub, known).filter((c) => !c.same).map((c) => `${c.label}: sent “${c.sent}”, arrived ${c.arrived ? `“${c.arrived}”` : 'empty'}`);
  const wantsCampaign = !!sub.campaign && makesMember(s);
  const right = sub.members.some((m) => !sub.campaign || m.campaignId.slice(0, 15) === sub.campaign.id.slice(0, 15));
  const early = since < 60 && !sub.run;
  if (wantsCampaign && !right && early) return { key: 'waiting', words: 'Still waiting', why: [] };
  if (wantsCampaign && !right) why.push(`Not in the campaign ${sub.campaign!.name}`);
  const asks = questions.filter((q) => q.consent);
  if (asks.length && asks.every((q) => !sub.answers[q.name]) && sub.consents.some((c) => /opt_?in/i.test(c.status))) why.push('Opted in, though the consent question wasn’t answered');
  why.push(...stopped);
  return why.length ? { key: 'differs', words: 'Arrived with differences', why } : { key: 'right', words: sub.run ? 'Arrived right' : 'Right so far', why: [] };
}

/** Whether anything is still to come, so looking again makes sense. `consent`: the test said yes to a consent question. */
export const isOpen = (sub: Sub, consent = false): boolean => !sub.final && (sub.state === 'sent' || sub.state === 'unsure') && (!sub.run || (consent && !failed(sub.run) && !sub.consents.length));

// ---------------------------------------------------------------------------
// Taking a test away
// ---------------------------------------------------------------------------

/** The Mac's clock and Salesforce's can differ a little. Who was there before is known by ID, so this can't let anyone in. */
const SKEW = 120_000;
export interface Away {
  object: 'CampaignMember' | 'Lead' | 'Contact';
  id: string;
  what: string;
}
/** Only what these submissions made: found under the exact test address, not there before, and made after it was sent. */
export function takeAway(subs: readonly Sub[]): { away: Away[]; stays: string[] } {
  const away = new Map<string, Away>();
  const stays = new Set<string>();
  const made = (id: string, before: readonly string[], created: number, sub: Sub) => !before.includes(id) && Number.isFinite(created) && created >= sub.at - SKEW;
  // Someone an earlier submission of ours made counts as ours for the later ones too.
  for (const sub of [...subs].sort((a, b) => a.at - b.at)) {
    if (!sub.at || (sub.state !== 'sent' && sub.state !== 'unsure')) continue;
    if (!sub.before) { if (sub.people.length) stays.add(`${sub.address}: who had this address before couldn’t be read`); continue; }
    for (const p of sub.people) {
      if (p.email.toLowerCase() !== sub.address.toLowerCase()) continue;
      if (made(p.id, sub.before.people, p.created, sub)) away.set(p.id, { object: p.kind, id: p.id, what: `${p.kind} ${sub.address}` });
      else if (!away.has(p.id)) stays.add(`${p.kind} ${sub.address} was there before the test. The submission may have changed it, and it stays.`);
    }
    for (const m of sub.members) if (sub.people.some((p) => p.id === m.person && p.email.toLowerCase() === sub.address.toLowerCase()) && made(m.id, sub.before.members, m.created, sub)) away.set(m.id, { object: 'CampaignMember', id: m.id, what: `${sub.address} in ${m.campaign}` });
  }
  const order = ['CampaignMember', 'Lead', 'Contact'];
  return { away: [...away.values()].sort((a, b) => order.indexOf(a.object) - order.indexOf(b.object)), stays: [...stays] };
}

// ---------------------------------------------------------------------------
// To Excel
// ---------------------------------------------------------------------------

export const seconds = (ms: number | undefined) => (ms === undefined ? '' : ms < 90_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);
export function trySheets(s: Shape, questions: readonly Question[], subs: readonly Sub[], known: ReadonlyMap<string, FieldInfo[]>, now: number): Sheet[] {
  return [
    { name: 'Submissions', columns: ['#', 'Address', 'Identifier', 'Sent', 'Verdict', 'Why', 'Found as', 'Record ID', 'After', 'Owner', 'Campaign', 'Member status', 'Consent', 'Flow', 'Failed step', 'What it said'], rows: subs.map((x) => { const v = verdictOf(s, questions, x, known, now); const p = x.people[0]; return [x.n, x.address, x.identifier, x.at ? new Date(x.at).toISOString() : '', v.words, v.why.join('\n'), p?.kind ?? '', p?.id ?? '', seconds(x.seen.person), p?.owner ?? '', x.members.map((m) => m.campaign).join(', '), x.members.map((m) => m.status).join(', '), x.consents.map((c) => c.status).join(', '), x.run?.status ?? '', x.run?.step ?? '', x.run?.why ?? '']; }) },
    { name: 'Values', columns: ['#', 'Address', 'Question', 'Field', 'Sent', 'Arrived', 'Same'], rows: subs.flatMap((x) => compareSub(s, questions, x, known).map((c) => [x.n, x.address, c.label, c.field, c.sent, c.arrived, c.same ? 'Yes' : 'No'])) },
  ];
}

/** The channel types a flow records consent for. */
export const consentKeys = (s: Shape): string[] => [...new Set(withCalled(s).flatMap((x) => JSON.stringify(x.s.raw.actionCalls ?? []).match(/\b0eB[A-Za-z0-9]{12,15}\b/g) ?? []))];
/** Data Cloud's words come written for a web page, with a link at the end. */
export const plainWords = (html: string) => html.split(/ ?You can look up ExceptionCode/)[0]!.replace(/<[^>]+>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', '’').replaceAll('&amp;', '&').trim();
