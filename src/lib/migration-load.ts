// What the move needs from the org: its fields, its forms, its subscriptions and flows. Each part fails on its own.
// It only reads.

import { FORM, id15, picturesIn, readDoc, textsOf, variantPath, type Doc } from './cms';
import { SUBS_SOQL } from './consent';
import { readTargets, type Target } from './consent-move';
import { readSegments } from './datacloud-compare';
import { each, queryAll, request } from './direct';
import type { FormKind } from './migration-forms';
import { formInputs } from './migration-forms';
import { errorText, type Org } from './types';

export const HANDLER = 'sfdc_cms__formHandler';
/** One part of what was read: `null` with why it couldn't be. */
export interface Part<T> {
  got: T | null;
  why: string;
}
const part = async <T>(job: Promise<T>): Promise<Part<T>> => job.then((got) => ({ got, why: '' }), (e: unknown) => ({ got: null, why: errorText(e) }));
const str = (v: unknown) => (typeof v === 'string' ? v : '');
export const lit = (s: string) => `'${s.replace(/[\\']/g, '\\$&')}'`;

/** A form or a form handler of the org. */
export interface NewForm {
  variant: string;
  name: string;
  kind: FormKind;
  status: string;
}
export const FORMS_SOQL = `SELECT Id, Name, ManagedContentVariantStatus, ManagedContentKey, ContentTypeFullyQualifiedName FROM ManagedContentVariant WHERE IsPrimary = true AND ContentTypeFullyQualifiedName IN ('${FORM}', '${HANDLER}') ORDER BY Name`;

export interface Ground {
  forms: Part<NewForm[]>;
  targets: Part<Target[]>;
  /** By name in lower case. True: a version is active. */
  flows: Part<Map<string, boolean>>;
  /** Whether an assignment rule for leads is on. */
  leadRules: Part<boolean>;
  origins: Part<string[]>;
  domains: Part<string[]>;
}
export async function loadGround(org: Org): Promise<Ground> {
  const [forms, targets, flows, leadRules, origins, domains] = await Promise.all([
    part(queryAll(org, FORMS_SOQL).then((rows) => rows.map((r): NewForm => ({ variant: str(r.Id), name: str(r.Name), status: str(r.ManagedContentVariantStatus), kind: r.ContentTypeFullyQualifiedName === HANDLER ? 'form-handler' : 'form' })))),
    part(queryAll(org, SUBS_SOQL).then(readTargets)),
    part(loadFlowNames(org)),
    part(queryAll(org, "SELECT Id FROM AssignmentRule WHERE SobjectType = 'Lead' AND Active = true").then((r) => r.length > 0)),
    part(queryAll(org, 'SELECT UrlPattern FROM CorsWhitelistEntry').then((r) => r.map((x) => str(x.UrlPattern)))),
    part(queryAll(org, 'SELECT Domain FROM EmailDomainKey WHERE IsActive = true').then((r) => [...new Set(r.map((x) => str(x.Domain)))].sort())),
  ]);
  return { forms, targets, flows, leadRules, origins, domains };
}
export const loadFlowNames = async (org: Org): Promise<Map<string, boolean>> => new Map((await queryAll(org, 'SELECT DeveloperName, ActiveVersionId FROM FlowDefinition', true)).map((r) => [str(r.DeveloperName).toLowerCase(), !!r.ActiveVersionId]));

/** Of these flows, the ones whose newest version Salesforce can't use. It takes such a version all the same, and only Flow Builder says why. */
export const brokenFlows = async (org: Org, names: readonly string[]): Promise<string[]> =>
  (await queryAll(org, `SELECT DeveloperName, LatestVersion.Status FROM FlowDefinition WHERE DeveloperName IN (${names.map(lit).join(', ')})`, true)).filter((r) => (r.LatestVersion as { Status?: unknown } | null)?.Status === 'InvalidDraft').map((r) => str(r.DeveloperName));

export interface FormDetail {
  /** How a flow names it. */
  ref: string;
  /** The key its address is made of. */
  key: string;
  /** The names it receives. Empty: none was found in it. */
  inputs: string[];
}
export async function loadForm(org: Org, variant: string): Promise<FormDetail> {
  const a = (await request(org, 'GET', variantPath(variant))) as { contentFqn?: string; contentKey?: string; contentBody?: unknown };
  return { ref: str(a.contentFqn), key: str(a.contentKey), inputs: formInputs(a.contentBody) };
}

/** People counts of the org's segments. */
export interface SegmentCount {
  api: string;
  name: string;
  members: number | null;
  status: string;
}
export const loadSegments = async (org: Org): Promise<SegmentCount[]> =>
  (await readSegments((path) => request(org, 'GET', path))).map((s) => ({ api: str(s.apiName), name: str(s.displayName) || str(s.apiName), members: typeof s.lastSegmentMemberCount === 'number' ? s.lastSegmentMemberCount : null, status: str(s.publishStatus) }));

// ---------------------------------------------------------------------------
// A test, looked up
// ---------------------------------------------------------------------------

export interface Landed {
  kind: 'Contact' | 'Lead';
  id: string;
  /** Milliseconds. */
  changed: number;
  created: number;
  campaigns: { name: string; status: string }[];
}
/** What the org has for an address. The address isn't kept. */
export async function findTest(org: Org, email: string): Promise<Landed[]> {
  const e = lit(email.trim());
  const [contacts, leads] = await Promise.all([
    queryAll(org, `SELECT Id, CreatedDate, LastModifiedDate FROM Contact WHERE Email = ${e} ORDER BY LastModifiedDate DESC LIMIT 5`),
    queryAll(org, `SELECT Id, CreatedDate, LastModifiedDate FROM Lead WHERE Email = ${e} AND IsConverted = false ORDER BY LastModifiedDate DESC LIMIT 5`),
  ]);
  const found = [...contacts.map((r) => ({ kind: 'Contact' as const, r })), ...leads.map((r) => ({ kind: 'Lead' as const, r }))];
  if (!found.length) return [];
  const ids = found.map((x) => lit(str(x.r.Id))).join(', ');
  const members = await queryAll(org, `SELECT ContactId, LeadId, Status, Campaign.Name FROM CampaignMember WHERE ContactId IN (${ids}) OR LeadId IN (${ids}) ORDER BY LastModifiedDate DESC LIMIT 50`);
  return found.map(({ kind, r }) => ({
    kind, id: str(r.Id), changed: Date.parse(str(r.LastModifiedDate)), created: Date.parse(str(r.CreatedDate)),
    campaigns: members.filter((m) => id15(str(m[`${kind}Id`])) === id15(str(r.Id))).map((m) => ({ name: str((m.Campaign as { Name?: string } | null)?.Name), status: str(m.Status) })),
  }));
}

// ---------------------------------------------------------------------------
// Addresses of the old system in the org's content
// ---------------------------------------------------------------------------

const ADDRESSES = /(?:https?:)?\/\/[^\s"'<>)\\]+/gi;
export const pointsTo = (d: Doc, is: (url: string) => boolean): boolean => textsOf(d.body).some((t) => [...(t.match(ADDRESSES) ?? []), ...picturesIn(t).map((p) => p.src)].some(is));

export async function findLeftovers(org: Org, is: (url: string) => boolean, tell: (done: number, of: number) => void, stop: () => boolean): Promise<{ names: string[]; read: number; unread: number }> {
  const rows = await queryAll(org, "SELECT Id, Name FROM ManagedContentVariant WHERE IsPrimary = true AND ContentTypeFullyQualifiedName IN ('sfdc_cms__email', 'sfdc_cms__emailFragment', 'sfdc_cms__emailTemplate', 'sfdc_cms__landingPage', 'sfdc_cms__form', 'sfdc_cms__sms')");
  const names: string[] = [];
  let done = 0;
  let unread = 0;
  await each(rows, 8, async (r) => {
    try {
      if (pointsTo(readDoc(await request(org, 'GET', variantPath(str(r.Id)))), is)) names.push(str(r.Name));
    } catch {
      unread++;
    }
    if (++done % 10 === 0) tell(done, rows.length);
  }, stop);
  return { names: names.sort(), read: done - unread, unread };
}
