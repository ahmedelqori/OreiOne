// Sends test submissions to a form handler, looks what became of them, and takes them away again. Every write goes
// through `send` (useSend), so production asks first.

import { id15 } from './cms';
import { each, queryAll } from './direct';
import { landsIn, type Shape } from './form-desk-flow';
import { cloud, sqlTexts } from './form-desk-load';
import { bodyOf, consentKeys, plainWords, readAnswer, type Away, type MemberRow, type PersonRow, type Question, type Sub } from './form-desk-try';
import type { Row } from './loyalty';
import { lit } from './migration-load';
import { errorText, isSfError, type Org } from './types';
import type { FieldInfo } from './soql';

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const inList = (x: readonly string[]) => x.map(lit).join(', ');
/** The version whose address was tried. */
export const submitPath = (key: string) => `/services/data/v66.0/connect/form-handler/${encodeURIComponent(key)}/submit`;
type Send = (method: 'POST' | 'DELETE', path: string, body?: unknown) => Promise<unknown>;

/** Who has these addresses, with the values the flow writes. */
async function peopleAt(org: Org, addresses: readonly string[], s: Shape, known: ReadonlyMap<string, FieldInfo[]>): Promise<PersonRow[]> {
  const lands = landsIn(s);
  const rows = await Promise.all((['Lead', 'Contact'] as const).map(async (kind) => {
    const has = known.get(kind);
    const fields = [...new Set(lands.filter((l) => l.object === kind).map((l) => has?.find((f) => f.name.toLowerCase() === l.field.toLowerCase())).filter((f) => f && f.type !== 'address').map((f) => f!.name))].filter((f) => !['Id', 'Email', 'CreatedDate', 'LastModifiedDate'].includes(f));
    const got = await queryAll(org, `SELECT ${['Id', 'Email', 'CreatedDate', 'LastModifiedDate', 'Owner.Name', ...(kind === 'Contact' ? ['Account.Name'] : []), ...fields].join(', ')} FROM ${kind} WHERE Email IN (${inList(addresses)})${kind === 'Lead' ? ' AND IsConverted = false' : ''} ORDER BY LastModifiedDate DESC LIMIT 200`);
    return got.map((r): PersonRow => ({ kind, id: str(r.Id), email: str(r.Email), created: Date.parse(str(r.CreatedDate)), changed: Date.parse(str(r.LastModifiedDate)), owner: str((r.Owner as Row | null)?.Name), account: str((r.Account as Row | null)?.Name), values: Object.fromEntries(['Email', ...fields].map((f) => [f, (r[f] ?? null) as string | number | boolean | null])) }));
  }));
  return rows.flat().sort((a, b) => b.changed - a.changed);
}
async function membersOf(org: Org, people: readonly string[]): Promise<MemberRow[]> {
  if (!people.length) return [];
  const rows = await queryAll(org, `SELECT Id, LeadId, ContactId, Status, CampaignId, Campaign.Name, CreatedDate FROM CampaignMember WHERE LeadId IN (${inList(people)}) OR ContactId IN (${inList(people)})`);
  return rows.map((r) => ({ id: str(r.Id), person: people.find((p) => [str(r.LeadId), str(r.ContactId)].some((x) => x && id15(x) === id15(p))) ?? '', campaign: str((r.Campaign as Row | null)?.Name), campaignId: str(r.CampaignId), status: str(r.Status), created: Date.parse(str(r.CreatedDate)) }));
}

/** Sends one. Who has the address already is read first: without that, nothing is sent, because it couldn't be taken away safely. */
export async function sendOne(org: Org, send: Send, key: string, sub: Sub, s: Shape, questions: readonly Question[], known: ReadonlyMap<string, FieldInfo[]>): Promise<Partial<Sub>> {
  let before: Sub['before'];
  try {
    const people = (await peopleAt(org, [sub.address], s, known)).map((p) => p.id);
    before = { people, members: (await membersOf(org, people)).map((m) => m.id) };
  } catch (e) {
    return { state: 'left', answer: `Who has this address already couldn’t be read, so it wasn’t sent: ${errorText(e)}` };
  }
  const at = Date.now();
  try {
    const a = readAnswer(await send('POST', submitPath(key), bodyOf(questions, sub.answers, sub.uniqueId)));
    return a.ok ? { before, at, state: 'sent', answer: a.id, seen: { received: Date.now() - at } } : { before, at, state: 'refused', answer: a.why || 'it didn’t say why.' };
  } catch (e) {
    if (isSfError(e) && e.kind === 'cancelled') throw e;
    // Salesforce answered with a refusal, or there was no answer and it may have arrived.
    if (isSfError(e) && e.kind === 'command' && !/^HTTP_5|UNKNOWN_EXCEPTION|UNAVAILABLE/.test(e.name ?? '')) return { before, at, state: 'refused', answer: errorText(e) };
    return { before, at, state: 'unsure', answer: `No answer came: ${errorText(e)}` };
  }
}

export interface Looked {
  subs: Map<number, Partial<Sub>>;
  /** Parts that couldn't be read this time. */
  not: string[];
}
/** What became of several submissions, in one round of questions. */
export async function look(org: Org, subs: readonly Sub[], s: Shape, known: ReadonlyMap<string, FieldInfo[]>, now: () => number = Date.now): Promise<Looked> {
  const not: string[] = [];
  const quiet = async <T>(what: string, job: () => Promise<T>): Promise<T | null> => job().catch((e: unknown) => (not.push(`${what}: ${errorText(e)}`), null));
  const keys = consentKeys(s);
  const [found, consents, runs] = await Promise.all([
    quiet('Leads and contacts', async () => {
      const people = await peopleAt(org, [...new Set(subs.map((x) => x.address))], s, known);
      return { people, members: await quiet('Campaign members', () => membersOf(org, people.map((p) => p.id))) };
    }),
    keys.length ? quiet('Consent', () => cloud(org, `SELECT "ssot__Id__c" AS id, "ssot__ConsentStatus__c" AS status FROM "ssot__CommunicationSubscriptionConsent__dlm" WHERE LOWER("ssot__Id__c") IN (${sqlTexts(subs.flatMap((x) => keys.map((k) => `${x.address}#${k}`.toLowerCase())))})`)) : null,
    quiet('The flow’s runs', async () => {
      // A run names the submission it's for by the ID that was sent along.
      const rows = await cloud(org, `SELECT "ssot__Id__c" AS id, "ssot__PrimaryRecordId__c" AS sub, "ssot__FlowRunStatus__c" AS status, "ssot__ErrorDescriptionText__c" AS why FROM "ssot__FlowRun__dlm" WHERE "ssot__PrimaryRecordId__c" IN (${sqlTexts(subs.map((x) => x.uniqueId))})`);
      const steps = rows.length ? await cloud(org, `SELECT "ssot__Id__c" AS id, "ssot__FlowRunId__c" AS run, "ssot__ErrorDescriptionText__c" AS why FROM "ssot__FlowElementRun__dlm" WHERE "ssot__ErrorReason__c" IS NOT NULL AND "ssot__FlowRunId__c" IN (${sqlTexts(rows.map((r) => str(r.id)))})`) : [];
      return { rows, steps };
    }),
  ]);
  const out = new Map<number, Partial<Sub>>();
  for (const x of subs) {
    const since = now() - x.at;
    const people = found ? found.people.filter((p) => p.email.toLowerCase() === x.address.toLowerCase()) : x.people;
    const members = found?.members ? found.members.filter((m) => people.some((p) => p.id === m.person)) : x.members;
    const consent = consents ? consents.filter((c) => str(c.id).toLowerCase().startsWith(`${x.address.toLowerCase()}#`)).map((c) => ({ id: str(c.id), status: str(c.status) })) : x.consents;
    const r = runs?.rows.find((y) => y.sub === x.uniqueId);
    // Its ID ends in the step's name. The last one that failed is where the run stopped.
    const steps = runs?.steps.filter((y) => y.run === r?.id).map((y) => ({ name: str(y.id).split('#').at(-1) ?? '', why: plainWords(str(y.why)) })) ?? [];
    const step = steps.find((y) => plainWords(str(r?.why)).startsWith(y.why)) ?? steps.at(-1);
    const run = r ? { status: str(r.status), why: plainWords(str(r.why)) || step?.why || '', step: step ? (s.els.get(step.name)?.label ?? step.name) : '' } : x.run;
    const seen = { ...x.seen };
    if (people.length) seen.person ??= since;
    if (members.length) seen.member ??= since;
    if (consent.length) seen.consent ??= since;
    if (run) seen.run ??= since;
    out.set(x.n, { people, members, consents: consent, run, seen });
  }
  return { subs: out, not };
}

/** Deletes the list, campaign members first. A member goes with its lead, so one that's gone already is fine. */
export async function deleteAll(send: Send, list: readonly Away[]): Promise<{ done: Away[]; failed: { away: Away; why: string }[] }> {
  const done: Away[] = [];
  const failed: { away: Away; why: string }[] = [];
  const one = async (away: Away) => {
    try {
      await send('DELETE', `sobjects/${away.object}/${away.id}`);
      done.push(away);
    } catch (e) {
      if (isSfError(e) && e.kind === 'cancelled') throw e;
      if (isSfError(e) && /ENTITY_IS_DELETED|NOT_FOUND/.test(e.name ?? '')) done.push(away);
      else failed.push({ away, why: errorText(e) });
    }
  };
  for (const members of [true, false]) await each(list.filter((x) => (x.object === 'CampaignMember') === members), 3, one);
  return { done, failed };
}
