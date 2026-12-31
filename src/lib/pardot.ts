// What was read from a Pardot (Account Engagement) account, whichever way: its API, its CSV exports or a
// reading saved earlier. Here: its shape, turning the API's records into assets, and whether each is used.

import type { Held } from './asset-store';
import { assetKey, type Asset, type AssetDetail, type AssetField, type AssetKind } from './assets';

export type Raw = Record<string, unknown>;

export interface PardotUser {
  name: string;
  role: string;
  admin: boolean;
  /** In Pardot's recycle bin. */
  gone: boolean;
}

/** Numbers only: no prospect is kept. */
export interface Prospects {
  total: number;
  // Null in each of these: the file they were counted in has no column for it.
  optedOut: number | null;
  doNotEmail: number | null;
  bounced: number | null;
  /** Can't be emailed for any of these reasons. */
  blocked: number | null;
  /** No activity for two years, or none ever. */
  quiet: number | null;
  /** Neither a lead nor a contact in Salesforce. Missing when Pardot didn't say. */
  lone?: number;
  /** All of them were counted. */
  whole: boolean;
}

export type Metric = 'submissions' | 'clicks' | 'views';
/** Pardot's log of activity was counted from `since` on. */
export type Counted = Partial<Record<Metric, { since: string }>>;

export interface Unread {
  what: string;
  why: string;
}

/** What takes a call for each item, so it's read after the lists, when asked. */
export type Detail = 'use' | 'emails' | 'sends' | 'pages' | 'members' | 'recipients' | 'programs' | 'choices' | 'prospects';

export interface Reading {
  app: 'oreione-pardot';
  version: 1;
  /** The account's name, or how the person calls it. */
  name: string;
  edition: string | null;
  /** Pardot's number for the account that was read through the API: another business unit has another one. Null: it wouldn't say. */
  account?: string | null;
  /** The ID of the business unit it was read with. */
  unit?: string;
  at: string;
  /** Where each kind came from. A kind that isn't here wasn't read, which isn't the same as having none. */
  from: Partial<Record<AssetKind, 'api' | 'file'>>;
  files: string[];
  details: Detail[];
  assets: Asset[];
  users: PardotUser[] | null;
  /** The addresses its forms and pages are at. */
  domains: { name: string; https: boolean | null }[] | null;
  prospects: Prospects | null;
  counted: Counted;
  unread: Unread[];
  calls: number;
}

export const emptyReading = (name: string, at = new Date()): Reading => ({ app: 'oreione-pardot', version: 1, name, edition: null, at: at.toISOString(), from: {}, files: [], details: [], assets: [], users: null, domains: null, prospects: null, counted: {}, unread: [], calls: 0 });

/** The kinds the page shows, in its order. `where` is where to look in Pardot when it couldn't be read. */
export const KINDS: { kind: AssetKind; one: string; many: string; api: boolean; where: string }[] = [
  { kind: 'form', one: 'form', many: 'Forms', api: true, where: 'Content, then Forms' },
  { kind: 'form-handler', one: 'form handler', many: 'Form handlers', api: true, where: 'Content, then Form Handlers' },
  { kind: 'landing-page', one: 'landing page', many: 'Landing pages', api: true, where: 'Content, then Landing Pages' },
  { kind: 'email-template', one: 'email template', many: 'Email templates', api: true, where: 'Email, then Email Templates' },
  { kind: 'email-sent', one: 'list email', many: 'List emails', api: true, where: 'Email, then Sent Emails' },
  { kind: 'layout', one: 'layout template', many: 'Layout templates', api: true, where: 'Content, then Layout Templates' },
  { kind: 'dynamic-content', one: 'dynamic content', many: 'Dynamic content', api: true, where: 'Content, then Dynamic Content' },
  { kind: 'file', one: 'file', many: 'Files', api: true, where: 'Content, then Files' },
  { kind: 'redirect', one: 'custom redirect', many: 'Custom redirects', api: true, where: 'Content, then Custom Redirects' },
  { kind: 'list', one: 'list', many: 'Lists', api: true, where: 'Prospects or Automations, then Segmentation Lists' },
  { kind: 'program', one: 'engagement program', many: 'Engagement programs', api: true, where: 'Automations, then Engagement Studio' },
  { kind: 'automation-rule', one: 'automation rule', many: 'Automation rules', api: false, where: 'Automations, then Automation Rules' },
  { kind: 'segmentation-rule', one: 'segmentation rule', many: 'Segmentation rules', api: false, where: 'Automations, then Segmentation Rules' },
  { kind: 'scoring', one: 'scoring category', many: 'Scoring categories', api: false, where: 'the settings, then Scoring Categories' },
  { kind: 'campaign', one: 'campaign', many: 'Campaigns', api: true, where: 'Campaigns' },
  { kind: 'field', one: 'prospect field', many: 'Prospect fields', api: true, where: 'the settings, then Prospect Fields' },
];
export const kindOf = (kind: AssetKind) => KINDS.find((k) => k.kind === kind);

/** What version 5 of the API has no address for, and where to look. None of these objects is in its documentation. */
export const NEVER_READ: Unread[] = [
  { what: 'Completion actions', why: 'What a form, form handler, file, redirect or email does afterwards. Look at the end of each one’s own page.' },
  { what: 'What automation rules, segmentation rules and dynamic lists look for', why: 'Open each one in Pardot. Its rules are on its page.' },
  { what: 'The steps of engagement programs', why: 'The API only gives them encrypted, to copy a program to another account. Open the program in Engagement Studio.' },
  { what: 'Scoring, grading and page actions', why: 'Look in Pardot’s settings, under automation settings.' },
  { what: 'Connectors, and whose sign-in they use', why: 'Look in Pardot’s settings, under Connectors.' },
  { what: 'The preset value of a hidden form field', why: 'Open the form, then the field.' },
];

// ---------------------------------------------------------------------------
// From the API's records
// ---------------------------------------------------------------------------

export const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const some = (v: unknown): string | undefined => text(v) || undefined;
const KEY = { source: 'pardot' } as const;
const key = (kind: AssetKind, id: unknown) => assetKey({ ...KEY, kind, id: text(id) });
const keys = (kind: AssetKind, ids: unknown): string[] => (Array.isArray(ids) ? ids.map((id) => key(kind, id)) : text(ids) ? [key(kind, ids)] : []);
const yes = (v: unknown) => (v === true ? 'Yes' : v === false ? 'No' : '');

/** What the other lists give a name to. */
export interface Names {
  users: Map<string, string>;
  folders: Map<string, string>;
  campaigns: Map<string, string>;
  domains: Map<string, string>;
}

/** Version 5 has no last name for a user. The name they sign in with tells two people with the same first name apart. */
export const userName = (r: Raw): string => {
  const [first, sign] = [text(r.firstName), text(r.username).split('@')[0]!];
  return !first ? sign || `User ${text(r.id)}` : sign && sign.toLowerCase() !== first.toLowerCase() ? `${first} (${sign})` : first;
};

export const readUsers = (rows: Raw[]): PardotUser[] =>
  rows.map((r) => ({ name: userName(r), role: some(r.roleName) ?? some(r.role) ?? '', admin: text(r.role) === '1' || /^admin/i.test(text(r.roleName)), gone: r.isDeleted === true }));

/** Where a form handler's own page sends to: its address is only in the code to embed. */
export const handlerUrl = (embed: unknown): string | undefined => /https?:\/\/[^\s"'<>]+/i.exec(text(embed))?.[0].replaceAll('&amp;', '&');

/** The long address of something that has a short one: both work, so an old email can have either. */
const long = (r: Raw): Pick<AssetDetail, 'also'> => (some(r.vanityUrl) && some(r.url) ? { also: [text(r.url)] } : {});
function more(...pairs: [string, unknown][]): [string, string][] {
  return pairs.map(([label, v]) => [label, typeof v === 'boolean' ? yes(v) : text(v)] as [string, string]).filter(([, v]) => v);
}

function common(kind: AssetKind, r: Raw, n: Names): Asset {
  const named = (id: unknown, from: Map<string, string>) => (text(id) ? from.get(text(id)) : undefined);
  const who = (id: unknown) => (text(id) ? (n.users.get(text(id)) ?? `User ${text(id)}`) : undefined);
  const a: Asset = { ...KEY, kind, id: text(r.id), name: text(r.name) || `${kindOf(kind)?.one ?? kind} ${text(r.id)}` };
  const add = (more: Partial<Asset>) => Object.assign(a, Object.fromEntries(Object.entries(more).filter(([, v]) => v !== undefined)));
  add({ folder: named(r.folderId, n.folders), campaign: named(r.campaignId, n.campaigns), createdAt: some(r.createdAt), updatedAt: some(r.updatedAt), createdBy: who(r.createdById), updatedBy: who(r.updatedById) });
  return a;
}

const FIELD_ORDER = (a: Raw, b: Raw) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0) || Number(a.id) - Number(b.id);

/** The fields of forms or form handlers, by the ID of what they belong to. */
export function readFields(rows: Raw[], owner: 'formId' | 'formHandlerId'): Map<string, AssetField[]> {
  const out = new Map<string, AssetField[]>();
  for (const r of [...rows].sort(FIELD_ORDER)) {
    const stored = some(r.prospectApiFieldId);
    const f: AssetField = { id: text(r.id), name: some(r.name) ?? some(r.label) ?? stored ?? `Field ${text(r.id)}` };
    if (some(r.label)) f.label = text(r.label);
    if (stored) f.storedIn = stored;
    const type = some(r.type) ?? some(r.dataFormat);
    if (type) f.type = type.toLowerCase();
    if (r.isRequired === true) f.required = true;
    if (f.type === 'hidden') f.hidden = true;
    if (r.hasValues === true) f.options = [];
    const id = text(r[owner]);
    out.set(id, [...(out.get(id) ?? []), f]);
  }
  return out;
}

const EMAIL_FOR: [string, string][] = [
  ['isListEmail', 'list emails'],
  ['isDripEmail', 'engagement programs'],
  ['isAutoResponderEmail', 'autoresponders'],
  ['isOneToOneEmail', 'one-to-one emails'],
];

/** One of the API's records as an asset. */
export function readAsset(kind: AssetKind, r: Raw, n: Names, fields?: Map<string, AssetField[]>): Asset {
  const a = common(kind, r, n);
  const domain = text(r.trackerDomainId) ? n.domains.get(text(r.trackerDomainId)) : undefined;
  if (kind === 'form') {
    const html = [text(r.beforeFormContent), text(r.afterFormContent)].filter(Boolean).join('\n');
    a.uses = keys('layout', r.layoutTemplateId);
    a.detail = { url: some(r.url), html: html || undefined, more: more(['Button', r.submitButtonText], ['After it’s sent', r.isUseRedirectLocation === true ? r.redirectLocation : r.thankYouContent], ['reCAPTCHA', r.isCaptchaEnabled], ['Kiosk mode (no cookies)', r.isCookieless], ['Domain', domain]) };
  } else if (kind === 'form-handler') {
    a.detail = { url: handlerUrl(r.embedCode), more: more(['Goes to, when it worked', r.successLocation], ['Goes to, when it failed', r.errorLocation], ['Passes the data on', r.isDataForwarded], ['Kiosk mode (no cookies)', r.isCookieless], ['Emails after every submission', r.isAlwaysEmail], ['Domain', domain]) };
  } else if (kind === 'landing-page') {
    a.uses = [...keys('form', r.formId), ...keys('layout', r.layoutTemplateId)];
    a.detail = { url: some(r.vanityUrl) ?? some(r.url), ...long(r), more: more(['Title', r.title], ['Description', r.description], ['Hidden from search engines', r.isDoNotIndex], ['Goes to, when it’s sent', r.isUseRedirectLocation === true ? r.redirectLocation : ''], ['Made with', r.layoutType], ['Archived on', r.archiveDate], ['Domain', domain]) };
  } else if (kind === 'email-template') {
    a.detail = { subject: some(r.subject), more: more(['Used for', EMAIL_FOR.filter(([k]) => r[k] === true).map(([, w]) => w).join(', ')], ['Content', r.type === 'htmlAndText' ? 'HTML and text' : r.type === 'html' ? 'HTML only' : r.type === 'text' ? 'Text only' : r.type], ['Merge fields', some(r.tagReplacementLanguage)?.toUpperCase()]) };
  } else if (kind === 'email-sent') {
    // When only the names came, whether it was sent isn't known.
    if (r.isSent !== undefined) a.state = r.isSent === true ? 'Sent' : r.isPaused === true ? 'Paused' : 'Not sent';
    a.uses = keys('email-template', r.emailTemplateId);
    if (some(r.sentAt)) a.lastUsedAt = text(r.sentAt);
    a.detail = { subject: some(r.subject), more: more(['Sent on', r.sentAt], ['Operational (ignores opt-outs)', r.isOperational], ['Made with', r.clientType]) };
  } else if (kind === 'layout') {
    a.detail = { html: some(r.layoutContent) };
  } else if (kind === 'dynamic-content') {
    a.detail = { html: some(r.baseContent), more: more(['Depends on', some(r.basedOnProspectApiFieldId) ?? r.basedOn]) };
  } else if (kind === 'file') {
    if (typeof r.size === 'number') a.size = r.size;
    a.detail = { url: some(r.vanityUrl) ?? some(r.url), ...long(r), more: more(['Downloads are tracked', r.isTracked], ['Domain', domain]) };
  } else if (kind === 'redirect') {
    a.detail = { url: some(r.destinationUrl), ...long(r), more: more(['Tracked address', some(r.vanityUrl) ?? r.url], ['utm_source', r.gaSource], ['utm_medium', r.gaMedium], ['utm_campaign', r.gaCampaign], ['Domain', domain]) };
  } else if (kind === 'list') {
    if (r.isDynamic !== undefined) a.dynamic = r.isDynamic === true;
    a.detail = { more: more(['Dynamic', r.isDynamic], ['Public', r.isPublic], ['Public name', r.title], ['Description', r.description]) };
  } else if (kind === 'program') {
    if (some(r.status)) a.state = text(r.status);
    a.detail = { more: more(['Description', r.description]) };
  } else if (kind === 'campaign') {
    a.detail = { more: more(['Cost', r.cost], ['Salesforce campaign', r.salesforceId]) };
  } else if (kind === 'field') {
    a.id = text(r.id);
    a.detail = { fields: [{ name: text(r.fieldId), storedIn: `${text(r.fieldId)}__c`, type: text(r.type).toLowerCase(), required: r.isRequired === true }], more: more(['Field ID', r.fieldId], ['Type', r.type], ['Required', r.isRequired], ['Keeps several answers', r.isRecordMultipleResponses], ['Salesforce ID', r.salesforceId]) };
  }
  const own = fields?.get(a.id);
  if (own) a.detail = { ...a.detail, fields: own };
  return a;
}

/** What reading one program says more than the list of them. */
export function withProgram(a: Asset, r: Raw): Asset {
  const plan = (r.schedule ?? {}) as Raw;
  const again = (r.prospectsMultipleEntry ?? null) as Raw | null;
  const hours = (r.businessHours ?? null) as Raw | null;
  const recipients = keys('list', r.recipientListIds);
  const suppressed = keys('list', r.suppressionListIds);
  const days = Array.isArray(hours?.days) ? hours.days.map(text).join(', ') : '';
  return {
    ...a,
    state: some(r.status) ?? a.state,
    uses: [...recipients, ...suppressed],
    detail: {
      ...a.detail,
      more: more(['Description', r.description], [STARTED, plan.startOn], ['Stops', plan.stopOn], [RECIPIENTS, recipients.length], [SUPPRESSED, suppressed.length], ['Same person again after', again ? `${text(again.minimumDurationInDays)} days` : ''], ['Business hours', days && `${days} ${text(hours?.startTime)}–${text(hours?.endTime)} ${text(hours?.timezone)}`]),
    },
  };
}
export const STARTED = 'Started';
export const RECIPIENTS = 'Lists it takes people from';
const SUPPRESSED = 'Lists it leaves out';
export const factOf = (a: Asset, label: string): string => a.detail?.more?.find(([l]) => l === label)?.[1] ?? '';

// ---------------------------------------------------------------------------
// Whether it's used
// ---------------------------------------------------------------------------

const YEAR = 365 * 86_400_000;
export const olderThan = (iso: string | undefined, years: number, now: number): boolean => {
  const at = Date.parse(iso ?? '');
  return Number.isFinite(at) && now - at > years * YEAR;
};

/** What needs each asset, by its key. */
export function usedBy(assets: readonly Asset[]): Map<string, Asset[]> {
  const out = new Map<string, Asset[]>();
  for (const a of assets)
    for (const k of a.uses ?? []) {
      const list = out.get(k);
      if (list) list.push(a);
      else out.set(k, [a]);
    }
  return out;
}

const URLS = /https?:\/\/[^\s"'<>)\\]+/gi;
/** Every address in the HTML of emails, pages, forms and layouts, without what comes after “?”. */
export function linkedUrls(assets: readonly Asset[]): Set<string> {
  const out = new Set<string>();
  for (const a of assets) for (const m of (a.detail?.html ?? '').matchAll(URLS)) out.add(bareUrl(m[0]));
  return out;
}
export const bareUrl = (u: string) => u.replaceAll('&amp;', '&').replace(/^https?:/i, '').replace(/[?#].*$/, '');

export type Use = 'used' | 'dead' | 'unknown';
export interface Links {
  by: Map<string, Asset[]>;
  urls: Set<string>;
}
export const linksOf = (r: Pick<Reading, 'assets'>): Links => ({ by: usedBy(r.assets), urls: linkedUrls(r.assets) });

/** Whether a program or a rule runs. A word that isn't known here is “unknown”, never “doesn't run”: an export can be in another language. */
export function runState(state: string | undefined): 'running' | 'scheduled' | 'paused' | 'stopped' | 'unknown' {
  const s = (state ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[’']/g, ' ').trim().toLowerCase();
  if (/^(running|starting|active|en cours( d execution| de demarrage)?|demarrage|actif|active)$/.test(s)) return 'running';
  if (/^(scheduled|planifiee?|programmee?)$/.test(s)) return 'scheduled';
  if (/^(paused|en pause|interrompue?|suspendue?)\b/.test(s)) return 'paused';
  return /^(stopped|draft|inactive|completed|arretee?|brouillon|inactif|terminee?)$/.test(s) ? 'stopped' : 'unknown';
}

/** Used, dead or can't tell, and why. “Dead” is never a guess: a number that was read says so. */
export function useOf(a: Asset, r: Pick<Reading, 'counted'>, links: Links, now = Date.now()): { use: Use; why: string } {
  const u = a.usage ?? {};
  const had = (m: string) => typeof u[m] === 'number';
  const n = (m: string) => u[m] ?? 0;
  const since = (m: Metric) => (r.counted[m] ? ` since ${r.counted[m].since.slice(0, 10)}` : '');
  const refs = links.by.get(assetKey(a)) ?? [];
  const by = (list: readonly Asset[]) => ({ use: 'used' as const, why: list.length === 1 ? `Used by ${list[0].name}` : `Used by ${list.length} others` });
  if (a.kind === 'form' || a.kind === 'form-handler') {
    if (n('submissions') > 0) return { use: 'used', why: `${n('submissions').toLocaleString()} submissions${since('submissions')}` };
    if (had('submissions')) return { use: 'dead', why: `No submission${since('submissions')}` };
    return refs.length ? by(refs) : { use: 'unknown', why: 'Its use wasn’t read' };
  }
  if (a.kind === 'landing-page') {
    if (n('views') + n('submissions') > 0) return { use: 'used', why: `${n('views').toLocaleString()} views${since('views')}` };
    return had('views') ? { use: 'dead', why: `No view${since('views')}` } : { use: 'unknown', why: 'Its use wasn’t read' };
  }
  if (a.kind === 'email-template') {
    if (n('sent') > 0) return { use: 'used', why: `Sent ${n('sent').toLocaleString()} times` };
    if (refs.some((x) => x.state === 'Sent')) return by(refs);
    return had('sent') ? { use: 'dead', why: 'Never sent' } : { use: 'unknown', why: 'Its sends weren’t read' };
  }
  if (a.kind === 'redirect') {
    if (n('clicks') > 0) return { use: 'used', why: `${n('clicks').toLocaleString()} clicks${since('clicks')}` };
    return had('clicks') ? { use: 'dead', why: `No click${since('clicks')}` } : { use: 'unknown', why: 'Its clicks weren’t read' };
  }
  if (a.kind === 'file') {
    if (n('views') > 0) return { use: 'used', why: `${n('views').toLocaleString()} views${since('views')}` };
    if ([a.detail?.url, ...(a.detail?.also ?? [])].some((u) => u && links.urls.has(bareUrl(u)))) return { use: 'used', why: 'In an email, a page or a layout' };
    if (a.lastUsedAt) return olderThan(a.lastUsedAt, 2, now) ? { use: 'dead', why: 'Not opened for two years' } : { use: 'used', why: `Opened on ${a.lastUsedAt.slice(0, 10)}` };
    return { use: 'unknown', why: 'Nothing shows its use' };
  }
  if (a.kind === 'list') {
    if (refs.length) return by(refs);
    if (had('members') && !n('members')) return { use: 'dead', why: 'Empty' };
    return { use: 'unknown', why: 'No program or email that was read uses it. A rule or a completion action may' };
  }
  if (a.kind === 'program') {
    if (!a.state) return { use: 'unknown', why: 'Its state wasn’t read' };
    const state = runState(a.state);
    if (state === 'unknown') return { use: 'unknown', why: `Its state is “${a.state}”: OreiOne doesn’t know that word` };
    return state === 'running' || state === 'scheduled' ? { use: 'used', why: a.state } : { use: 'dead', why: `Not running: ${a.state}` };
  }
  if (a.kind === 'automation-rule' || a.kind === 'segmentation-rule') {
    if (runState(a.state) === 'paused') return { use: 'dead', why: 'Paused' };
    if (n('matched') > 0) return { use: 'used', why: `Matches ${n('matched').toLocaleString()} prospects` };
    return had('matched') ? { use: 'dead', why: 'Matches nobody' } : { use: 'unknown', why: 'Its matches weren’t read' };
  }
  if (a.kind === 'field') {
    if (n('filled') > 0) return { use: 'used', why: `Filled for ${n('filled').toLocaleString()} prospects` };
    return had('filled') ? { use: 'dead', why: 'Empty for every prospect' } : { use: 'unknown', why: 'How often it’s filled wasn’t read' };
  }
  if (a.kind === 'email-sent') return a.state === 'Sent' ? { use: 'used', why: 'Sent' } : { use: 'unknown', why: a.state ?? 'Its state wasn’t read' };
  if (a.kind === 'campaign' && n('prospects') + n('visitors') > 0) return { use: 'used', why: `${n('prospects').toLocaleString()} prospects` };
  return refs.length ? by(refs) : { use: 'unknown', why: 'Nothing that was read uses it' };
}

// ---------------------------------------------------------------------------
// Saved to a file, and opened again
// ---------------------------------------------------------------------------

/** What the page that plans the move takes. */
// A reason a file doesn't have takes nobody off: the plan only says “at most” this many can be written to.
export const heldFrom = (r: Reading): Held => ({ name: r.name, at: r.at, assets: r.assets, read: { [r.name]: { at: r.at, kinds: Object.keys(r.from) as AssetKind[] } }, counted: r.counted, ...(r.prospects ? { people: { total: r.prospects.total, optedOut: r.prospects.optedOut ?? 0, doNotEmail: r.prospects.doNotEmail ?? 0, whole: r.prospects.whole, ...(r.prospects.lone === undefined ? {} : { lone: r.prospects.lone }) } } : {}) });

export const savedText = (r: Reading): string => JSON.stringify(r, null, 1);

const isObject = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);

/** A saved reading, or null when the file is something else. */
export function readSaved(file: string): Reading | null {
  let raw: unknown;
  try {
    raw = JSON.parse(file.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  if (!isObject(raw) || raw.app !== 'oreione-pardot' || !Array.isArray(raw.assets)) return null;
  const base = emptyReading(text(raw.name) || 'Saved reading');
  const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  return {
    ...base,
    edition: some(raw.edition) ?? null,
    account: raw.account === null ? null : some(raw.account),
    unit: some(raw.unit),
    at: Number.isFinite(Date.parse(text(raw.at))) ? text(raw.at) : base.at,
    from: isObject(raw.from) ? (raw.from as Reading['from']) : {},
    files: list<unknown>(raw.files).map(text),
    details: list<Detail>(raw.details),
    assets: raw.assets.filter((a): a is Asset => isObject(a) && a.source === 'pardot' && !!kindOf(a.kind as AssetKind) && !!text(a.id) && typeof a.name === 'string'),
    users: Array.isArray(raw.users) ? list<PardotUser>(raw.users).filter((u) => isObject(u) && typeof u.name === 'string') : null,
    domains: Array.isArray(raw.domains) ? list<{ name: string; https: boolean | null }>(raw.domains).filter((d) => isObject(d) && typeof d.name === 'string') : null,
    prospects: isObject(raw.prospects) && typeof raw.prospects.total === 'number' ? (raw.prospects as unknown as Prospects) : null,
    counted: isObject(raw.counted) ? (raw.counted as Counted) : {},
    unread: list<Unread>(raw.unread).filter((u) => isObject(u) && typeof u.what === 'string'),
    calls: Number(raw.calls) || 0,
  };
}
