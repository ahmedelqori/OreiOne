// What the Form Handlers page reads. Each part fails on its own, and says which. Nothing here changes the org.

import { FORM, id15, refOf, variantPath } from './cms';
import { each, queryAll, request } from './direct';
import { getBackend } from './backend';
import { identifiersOf, PREFIXES, versionOf, wants, type Campaign, type DeskFlow, type DeskForm, type Facts, type NotChecked, type Runs, type Version } from './form-desk';
import { readShape } from './form-desk-flow';
import { readFields, type HandlerField } from './form-desk-try';
import { LIMITS } from './journeys';
import type { Row } from './loyalty';
import { HANDLER, lit } from './migration-load';
import type { FieldInfo, ObjectInfo } from './soql';
import { rowsOf } from './trace';
import { errorText, type Org } from './types';

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const inList = (x: readonly string[]) => x.map(lit).join(', ');

export const DESK_FORMS = `SELECT Id, Name, ManagedContentVariantStatus, ManagedContentKey, ContentTypeFullyQualifiedName, ManagedContent.ApiName, ManagedContent.AuthoredManagedContentSpace.ApiName FROM ManagedContentVariant WHERE IsPrimary = true AND ContentTypeFullyQualifiedName IN ('${FORM}', '${HANDLER}') ORDER BY Name`;
export const DESK_FLOWS = "SELECT DurableId, ApiName, Label, ActiveVersionId, LatestVersionId FROM FlowDefinitionView WHERE TriggerType = 'FormSubmissionEvent'";

export interface Desk {
  forms: DeskForm[];
  flows: DeskFlow[];
  /** The flows couldn't be listed: then nothing is said about a form without one. */
  flowsWhy: string;
  /** Descriptions of objects, asked once. */
  described: Map<string, Promise<FieldInfo[]>>;
  /** Subflows, by the ID of their version: several forms share them. */
  versions: Map<string, Promise<Version>>;
}

export async function loadDesk(org: Org): Promise<Desk> {
  const [rows, listed] = await Promise.all([
    queryAll(org, DESK_FORMS),
    queryAll(org, DESK_FLOWS).then((got) => ({ got, why: '' }), (e: unknown) => ({ got: [] as Row[], why: errorText(e) })),
  ]);
  const forms = rows.map((r): DeskForm => {
    const c = (r.ManagedContent ?? {}) as Row;
    const space = str((c.AuthoredManagedContentSpace as Row | null | undefined)?.ApiName);
    const type = str(r.ContentTypeFullyQualifiedName);
    return { variant: str(r.Id), name: str(r.Name), handler: type === HANDLER, status: str(r.ManagedContentVariantStatus), key: str(r.ManagedContentKey), ref: space && str(c.ApiName) ? refOf({ space: { api: space }, type, api: str(c.ApiName) }) : '' };
  });
  const flows: DeskFlow[] = [];
  await each(listed.got, 3, async (r) => {
    const [on, newest] = [str(r.ActiveVersionId), str(r.LatestVersionId)];
    const [active, draft] = await Promise.all([on ? loadVersion(org, on, str(r.ApiName)) : null, newest && id15(newest) !== id15(on) ? loadVersion(org, newest, str(r.ApiName)) : null]);
    flows.push({ id: str(r.DurableId), api: str(r.ApiName), label: str(r.Label) || str(r.ApiName), active, draft });
  });
  return { forms, flows: flows.sort((a, b) => a.label.localeCompare(b.label)), flowsWhy: listed.why, described: new Map(), versions: new Map() };
}

async function loadVersion(org: Org, id: string, api: string): Promise<Version> {
  try {
    const r = (await request(org, 'GET', `tooling/sobjects/Flow/${id}`)) as Row;
    const shape = readShape(api, r.Metadata);
    return { id, number: Number(r.VersionNumber) || 0, changed: str(r.LastModifiedDate), shape, why: shape ? '' : 'Salesforce didn’t say what’s in it.' };
  } catch (e) {
    return { id, number: 0, changed: '', shape: null, why: errorText(e) };
  }
}

// ---------------------------------------------------------------------------
// Submissions
// ---------------------------------------------------------------------------

export const sqlTexts = (x: readonly string[]) => x.map((v) => `'${v.replaceAll("'", "''")}'`).join(', ');
export const STARTED = 'COALESCE("ssot__ScheduledDateTime__c", "ssot__CompletedDateTime__c")';
export const cloud = async (org: Org, sql: string): Promise<Row[]> => rowsOf(await (await getBackend()).datacloudRows(org.target, 'default', sql));
export const runsSql = (versions: readonly string[], from: number) =>
  `SELECT "ssot__FlowVersionId__c" AS version, COUNT(*) AS known, SUM(CASE WHEN ${STARTED} >= TIMESTAMP '${new Date(from).toISOString().slice(0, 19)}Z' THEN 1 ELSE 0 END) AS n, SUM(CASE WHEN ${STARTED} >= TIMESTAMP '${new Date(from).toISOString().slice(0, 19)}Z' AND "ssot__FlowRunStatus__c" = 'Error' THEN 1 ELSE 0 END) AS failed, MAX(${STARTED}) AS last FROM "ssot__FlowRun__dlm" WHERE "ssot__FlowVersionId__c" IN (${sqlTexts(versions)}) GROUP BY 1`;

/** `org` is Salesforce's count of all time, `cloud` what Data Cloud has: everything, and in the last 30 days. */
export function runsOf(org: { entries: number; failed: number; at: string }, cloud: { known: number; count: number; failed: number; last: string } | null, now: number): Runs {
  const lacks = org.entries - (cloud?.known ?? 0);
  // The newest runs get there minutes late.
  const late = lacks > 0 && lacks <= Math.max(5, LIMITS.late * (cloud?.count ?? 0)) && now - Date.parse(org.at) < 20 * 60_000;
  if (!cloud || (lacks > 0 && !late)) return { count: org.entries, failed: org.failed, last: org.at, all: true };
  return { count: cloud.count + Math.max(0, lacks), failed: cloud.failed, last: late ? org.at : cloud.last, all: false };
}
/** Submissions by flow. Salesforce's own count has no days: one line lasts as long as a version is active. Data Cloud has each run, when it has as
 * many as Salesforce counted. The flow's own switch for logging says no of runs that are there, and yes of runs that aren't (tried). */
export async function loadRuns(org: Org, flows: readonly DeskFlow[], now = Date.now()): Promise<{ by: Map<string, Runs>; why: string }> {
  const by = new Map<string, Runs>();
  if (!flows.length) return { by, why: '' };
  const [records, versions, totals] = await Promise.all([
    queryAll(org, "SELECT Id, FlowDefinition FROM FlowRecord WHERE Type = 'FormSubmissionEvent'"),
    queryAll(org, "SELECT Id, FlowRecordId FROM FlowRecordVersion WHERE FlowRecord.Type = 'FormSubmissionEvent'"),
    queryAll(org, "SELECT FlowRecordId rec, SUM(Entries) entries, SUM(Errors) errs, MAX(LastModifiedDate) at FROM FlowRecordVersionOccurrence WHERE FlowRecord.Type = 'FormSubmissionEvent' GROUP BY FlowRecordId"),
  ]);
  let why = '';
  const seen = versions.length ? await cloud(org, runsSql(versions.map((v) => str(v.Id)), now - 30 * 86_400_000)).catch((e: unknown) => ((why = errorText(e)), null)) : [];
  for (const f of flows) {
    const r = records.find((x) => id15(str(x.FlowDefinition)) === id15(f.id));
    if (!r) { by.set(f.id, { count: 0, failed: 0, last: '', all: false }); continue; }
    const mine = new Set(versions.filter((v) => v.FlowRecordId === r.Id).map((v) => str(v.Id)));
    const total = totals.find((x) => x.rec === r.Id);
    const rows = seen?.filter((x) => mine.has(str(x.version))) ?? [];
    const sum = (k: string) => rows.reduce((n, x) => n + (Number(x[k]) || 0), 0);
    by.set(f.id, runsOf({ entries: Number(total?.entries) || 0, failed: Number(total?.errs) || 0, at: str(total?.at) }, seen && { known: sum('known'), count: sum('n'), failed: sum('failed'), last: rows.map((x) => str(x.last)).sort().at(-1) ?? '' }, now));
  }
  return { by, why };
}

// ---------------------------------------------------------------------------
// One form and its flow
// ---------------------------------------------------------------------------

export const loadFields = async (org: Org, variant: string): Promise<HandlerField[]> => readFields(((await request(org, 'GET', variantPath(variant))) as { contentBody?: unknown }).contentBody);

export function describe(org: Org, desk: Desk, object: string): Promise<FieldInfo[]> {
  const kept = desk.described.get(object);
  if (kept) return kept;
  const asked = getBackend().then(async (b) => ((await b.sobjectDescribe(org.target, object, false)).result as ObjectInfo).fields);
  desk.described.set(object, asked);
  return asked;
}

/** Flows that flows call that flows call. */
const DEEPEST = 4;
/** What the checks need to know about a flow. `inputs` are the names its form has. */
export async function loadFacts(org: Org, desk: Desk, flow: DeskFlow, inputs: string[] | null, inputsWhy: string): Promise<Facts> {
  const not: NotChecked[] = inputs ? [] : [{ what: 'The fields of the form', why: inputsWhy }];
  const facts: Facts = { inputs, fields: new Map(), ids: new Map(), users: null, queues: null, campaigns: null, subflows: new Map(), elsewhere: new Set(), not };
  const s = versionOf(flow)?.shape;
  if (!s) return facts;
  const own = wants(s);
  const part = async (what: string, job: () => Promise<void>) => job().catch((e: unknown) => void not.push({ what, why: errorText(e) }));

  // The flows it calls, then the ones those call.
  let next = own.subflows;
  for (let deep = 0; next.length && deep < DEEPEST; deep++) {
    const names = next;
    next = [];
    await part(`What’s in ${names.join(', ')}`, async () => {
      const rows = await queryAll(org, `SELECT DeveloperName, NamespacePrefix, ActiveVersionId, LatestVersionId FROM FlowDefinition WHERE DeveloperName IN (${inList(names.map((n) => n.split('__').at(-1)!))})`, true);
      const read = await Promise.all(names.map(async (name) => {
        const r = rows.find((x) => `${x.NamespacePrefix ? `${str(x.NamespacePrefix)}__` : ''}${str(x.DeveloperName)}`.toLowerCase() === name.toLowerCase());
        const id = str(r?.ActiveVersionId);
        if (id && !desk.versions.has(id)) desk.versions.set(id, loadVersion(org, id, name));
        const shape = (await desk.versions.get(id))?.shape ?? null;
        facts.subflows.set(name.toLowerCase(), { active: !!id, shape });
        return shape ? wants(shape).subflows : [];
      }));
      next = [...new Map(read.flat().map((n) => [n.toLowerCase(), n])).values()].filter((n) => !facts.subflows.has(n.toLowerCase()));
    });
  }
  for (const n of next) not.push({ what: `The subflow ${n}`, why: `This page looks ${DEEPEST} flows deep.` });
  const all = [own, ...[...facts.subflows.values()].flatMap((x) => (x.shape ? [wants(x.shape)] : []))];

  const ids = new Map<string, string[]>();
  for (const w of all) for (const [k, v] of w.ids) ids.set(k, [...new Set([...(ids.get(k) ?? []), ...v])]);
  await Promise.all([
    ...[...new Set(all.flatMap((w) => w.objects))].map((o) => part(`The fields of ${o}`, async () => void facts.fields.set(o, await describe(org, desk, o)))),
    ...[...ids].map(([prefix, list]) => part(`Whether the ${PREFIXES[prefix]!.one} IDs in the flow exist`, async () => {
      const where = `WHERE Id IN (${inList(list)})`;
      const rows = await queryAll(org, prefix === '005' ? `SELECT Id, Name, IsActive FROM User ${where}` : prefix === '00G' ? `SELECT Id, Name, Email FROM Group ${where}` : `SELECT Id FROM ${PREFIXES[prefix]!.object} ${where}`);
      if (prefix === '005') facts.users = new Map(rows.map((r) => [id15(str(r.Id)), { name: str(r.Name), active: r.IsActive === true }]));
      if (prefix === '00G') {
        const n = await queryAll(org, `SELECT GroupId, COUNT(Id) n FROM GroupMember WHERE GroupId IN (${inList(list)}) GROUP BY GroupId`);
        facts.queues = new Map(rows.map((r) => [id15(str(r.Id)), { name: str(r.Name), email: str(r.Email), members: Number(n.find((x) => x.GroupId === r.Id)?.n) || 0 }]));
      }
      facts.ids.set(prefix, new Set(rows.map((r) => id15(str(r.Id)))));
    })),
    ...(/^\w+$/.test(own.campaignField) && !(own.campaignField === 'Id' && !own.campaignIds.length)
      ? [part('Which campaigns have the identifiers', async () => {
          const f = own.campaignField;
          const good = own.campaignIds.filter((x) => /^701[A-Za-z0-9]{12}([A-Za-z0-9]{3})?$/.test(x));
          facts.campaigns = f === 'Id' && !good.length ? [] : (await queryAll(org, f === 'Id' ? `SELECT Id, Name FROM Campaign WHERE Id IN (${inList(good)})` : `SELECT Id, Name, ${f} FROM Campaign WHERE ${f} != null`)).map((r): Campaign => ({ id: str(r.Id), name: str(r.Name), value: String(r[f] ?? '') }));
        })]
      : []),
  ]);
  facts.elsewhere = new Set(desk.flows.filter((f) => f !== flow).flatMap((f) => { const x = versionOf(f)?.shape; const i = x && identifiersOf(x, null); return i && i.field === own.campaignField ? i.values.map((v) => v.value) : []; }));
  return facts;
}
