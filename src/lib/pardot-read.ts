// Reads a Pardot account through version 5 of its API, one GET at a time: first the lists of everything, then
// what takes a call for each item. Every call counts for the account's daily limit, so each is counted here too.

import { assetKey, type Asset, type AssetField, type AssetKind } from './assets';
import { each } from './direct';
import { emptyReading, factOf, readAsset, readFields, readUsers, text, userName, withProgram, type Detail, type Metric, type Names, type Prospects, type Raw, type Reading, type Unread } from './pardot';
import { errorText } from './types';

export interface PardotAnswer {
  status: number;
  body: unknown;
  cut: boolean;
  /** `312/25000`: calls made today, and the most there can be. */
  usage: string | null;
}
export type Get = (path: string) => Promise<PardotAnswer>;

/** Pardot takes five at the same time. */
const AT_ONCE = 4;
const PAGE = 1000;
/** Pages read to count one list's members. */
const MEMBER_PAGES = 10;
const TWO_YEARS = 730 * 86_400_000;

const failure = (message: string, name: string, kind = 'command') => ({ kind, name, message });
/** Nothing after one of these can work either. */
const FATAL = ['122', '181', '182', '184', '201', 'HTTP_401', 'BUDGET'];
const AGAIN = ['66', '183', '202', 'HTTP_429', 'HTTP_502', 'HTTP_503', 'HTTP_504'];
const nameOf = (e: unknown) => String((e as { name?: unknown } | null)?.name ?? '');
export const isStop = (e: unknown): boolean => (e as { kind?: string } | null)?.kind === 'cancelled';
const endsAll = (e: unknown) => isStop(e) || FATAL.includes(nameOf(e)) || ['locked', 'network', 'production'].includes(String((e as { kind?: string } | null)?.kind));
/** The calls that were allowed are used up: what was read stays. */
export const isBudget = (e: unknown): boolean => nameOf(e) === 'BUDGET';

/** What Pardot's error means for the person. */
export function pardotError(a: Pick<PardotAnswer, 'status' | 'body' | 'cut'>) {
  if (a.cut) return failure('The answer is too big to read here.', 'CUT');
  const b = (a.body && typeof a.body === 'object' ? a.body : {}) as Raw;
  const code = text(b.code) || `HTTP_${a.status}`;
  const said = text(b.message);
  if (code === '184' || code === 'HTTP_401') return failure('Pardot didn’t take this sign-in. It has to be made with an app that has the scope pardot_api, by someone who is also a user of this business unit.', code);
  if (code === '201') return failure('Pardot doesn’t know this business unit here. Check its ID, and whether it’s a sandbox or developer account.', code);
  if (code === '122') return failure('This account has made all its API calls for today. They start again tomorrow, in the account’s time zone.', code);
  return failure(said ? `Pardot says: ${said}` : `Pardot answered ${a.status} without saying why.`, code);
}

export interface Meter {
  /** Calls made by this reading. */
  calls: number;
  /** Today's, by everybody, and the most there can be, as Pardot says. */
  today: number | null;
  most: number | null;
}

/** Asks one thing at a time, counts the calls, and stops at `most` or when asked. */
export function reader(get: Get, { most, stopped, onCall, wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) }: { most: number; stopped: () => boolean; onCall?: (m: Meter) => void; wait?: (ms: number) => Promise<void> }) {
  const meter: Meter = { calls: 0, today: null, most: null };
  const one = async (path: string): Promise<Raw> => {
    for (let tries = 0; ; tries++) {
      if (stopped()) throw failure('Stopped.', 'STOPPED', 'cancelled');
      if (meter.calls >= most) throw failure(`Stopped at the ${most.toLocaleString()} calls you allowed.`, 'BUDGET');
      meter.calls++;
      const a = await get(path);
      const used = /^\s*(\d+)\s*\/\s*(\d+)/.exec(a.usage ?? '');
      if (used) [meter.today, meter.most] = [Number(used[1]), Number(used[2])];
      onCall?.({ ...meter });
      if (a.status < 300 && !a.cut && a.body && typeof a.body === 'object') return a.body as Raw;
      const e = pardotError(a);
      if (!AGAIN.includes(e.name) || tries >= 3) throw e;
      await wait(1500 * 2 ** tries);
    }
  };
  /** Every page of a query. `onPage` returning false ends it. */
  const all = async (object: string, fields: string, { filter = '', newest = false, limit = PAGE, onPage }: { filter?: string; newest?: boolean; limit?: number; onPage?: (rows: Raw[]) => boolean | void } = {}): Promise<Raw[]> => {
    const rows: Raw[] = [];
    const start = `/api/v5/${object}?fields=${fields}&limit=${limit}${filter}&orderBy=id${newest ? '%20DESC' : ''}`;
    let path = start;
    for (;;) {
      const r = await one(path);
      const page = Array.isArray(r.values) ? (r.values as Raw[]) : [];
      if (onPage) {
        if (onPage(page) === false) break;
      } else rows.push(...page);
      const next = typeof r.nextPageUrl === 'string' ? /\/api\/v5\/.*$/.exec(r.nextPageUrl)?.[0] : undefined;
      const last = text(page.at(-1)?.id);
      // The pages Pardot links end at 100,000 records. After that, on from the last one's ID.
      const on = next ?? (page.length >= limit && last ? `${start}&${newest ? 'idLessThan' : 'idGreaterThan'}=${last}` : null);
      if (!on || on === path) break;
      path = on;
    }
    return rows;
  };
  return { one, all, meter };
}
export type Reader = ReturnType<typeof reader>;

// ---------------------------------------------------------------------------
// First: the lists of everything
// ---------------------------------------------------------------------------

export const LIST_EMAILS = 'List emails';
const WHO = 'createdAt,updatedAt,createdById,updatedById';
/** Form handlers have no date of last change. */
const MADE = 'createdAt,createdById,updatedById';
interface Part {
  object: string;
  fields: string;
  what: string;
  kind?: AssetKind;
  filter?: string;
  limit?: number;
}
const PARTS = {
  users: { object: 'objects/users', fields: 'id,firstName,username,role,roleName,isDeleted', what: 'Users', filter: '&deleted=all' },
  folders: { object: 'objects/folders', fields: 'id,name,path', what: 'Folders' },
  domains: { object: 'objects/tracker-domains', fields: 'id,domain,isPrimary,httpsStatus', what: 'Tracker domains' },
  formFields: { object: 'objects/form-fields', fields: 'id,formId,label,prospectApiFieldId,type,dataFormat,isRequired,sortOrder,hasValues', what: 'The fields of forms' },
  handlerFields: { object: 'objects/form-handler-fields', fields: 'id,formHandlerId,name,prospectApiFieldId,dataFormat,isRequired', what: 'The fields of form handlers' },
  campaign: { kind: 'campaign', object: 'objects/campaigns', fields: 'id,name,folderId,cost,salesforceId,createdAt,updatedAt', what: 'Campaigns' },
  field: { kind: 'field', object: 'objects/custom-fields', fields: `id,name,fieldId,type,isRequired,isRecordMultipleResponses,salesforceId,${WHO}`, what: 'Prospect fields' },
  form: { kind: 'form', object: 'objects/forms', fields: `id,name,folderId,campaignId,layoutTemplateId,trackerDomainId,url,beforeFormContent,afterFormContent,thankYouContent,submitButtonText,isUseRedirectLocation,redirectLocation,isCaptchaEnabled,isCookieless,${WHO}`, what: 'Forms', limit: 200 },
  handler: { kind: 'form-handler', object: 'objects/form-handlers', fields: `id,name,folderId,campaignId,trackerDomainId,embedCode,successLocation,errorLocation,isDataForwarded,isCookieless,isAlwaysEmail,${MADE}`, what: 'Form handlers' },
  page: { kind: 'landing-page', object: 'objects/landing-pages', fields: `id,name,folderId,campaignId,formId,layoutTemplateId,layoutType,trackerDomainId,title,description,url,vanityUrl,isDoNotIndex,isUseRedirectLocation,redirectLocation,archiveDate,${WHO}`, what: 'Landing pages' },
  template: { kind: 'email-template', object: 'objects/email-templates', fields: `id,name,subject,folderId,campaignId,type,isOneToOneEmail,isAutoResponderEmail,isDripEmail,isListEmail,tagReplacementLanguage,${WHO}`, what: 'Email templates' },
  sent: { kind: 'email-sent', object: 'objects/list-emails', fields: `id,name,subject,folderId,campaignId,emailTemplateId,isPaused,isSent,isOperational,clientType,sentAt,${WHO}`, what: LIST_EMAILS },
  layout: { kind: 'layout', object: 'objects/layout-templates', fields: `id,name,folderId,layoutContent,${WHO}`, what: 'Layout templates', limit: 100 },
  dynamic: { kind: 'dynamic-content', object: 'objects/dynamic-contents', fields: `id,name,folderId,baseContent,basedOn,basedOnProspectApiFieldId,${WHO}`, what: 'Dynamic content', limit: 200 },
  file: { kind: 'file', object: 'objects/files', fields: `id,name,folderId,campaignId,trackerDomainId,url,vanityUrl,size,isTracked,${WHO}`, what: 'Files' },
  redirect: { kind: 'redirect', object: 'objects/custom-redirects', fields: `id,name,folderId,campaignId,trackerDomainId,destinationUrl,url,vanityUrl,gaSource,gaMedium,gaCampaign,${WHO}`, what: 'Custom redirects' },
  list: { kind: 'list', object: 'objects/lists', fields: `id,name,title,description,folderId,campaignId,isDynamic,isPublic,${WHO}`, what: 'Lists' },
  program: { kind: 'program', object: 'objects/engagement-studio-programs', fields: `id,name,folderId,status,description,${WHO}`, what: 'Engagement programs' },
} satisfies Record<string, Part>;
type PartKey = keyof typeof PARTS;
const KEYS = Object.keys(PARTS) as PartKey[];
/** The fewest calls the first step takes. */
export const FIRST_CALLS = KEYS.length + 1;

/** IDs only mean something in the account they were read in: asking another one says nothing is used. */
async function sameAccount(c: Reader, r: Reading): Promise<void> {
  // It wouldn't say which account it was when the lists were read, so there's nothing to compare with.
  if (r.account === null) return;
  const from = `${r.name}${r.unit ? ` (business unit ${r.unit})` : ''}`;
  if (!r.account) throw failure(`This reading of ${from} was saved without saying which account it’s from. Nothing was read: read the lists again first.`, 'OTHER_UNIT');
  const now = await c.one('/api/v5/objects/account?fields=id,company');
  if (text(now.id) === r.account) return;
  throw failure(`This reading is from ${from}. The business unit chosen now is another one: ${text(now.company) || `account ${text(now.id)}`}. Nothing was read. Choose the reading’s business unit, or read the lists again.`, 'OTHER_UNIT');
}

/** The kinds each detail is read for. */
const DETAIL_KINDS: Record<Detail, AssetKind[]> = { use: ['form', 'form-handler', 'landing-page', 'redirect', 'file'], members: ['list'], programs: ['program'], recipients: ['email-sent'], sends: ['email-template'], emails: ['email-template'], pages: ['landing-page'], choices: ['form'], prospects: ['field'] };

/** Lists read again keep what was read item by item, for what's still there and wasn't changed since. A detail that
 * now misses an item isn't “read” any more. */
export function keepDetails(api: Reading, before: Reading): Reading {
  if (!api.account || api.account !== before.account) return api;
  const old = new Map(before.assets.map((a) => [assetKey(a), a]));
  const lacking = new Set<AssetKind>();
  const assets = api.assets.map((a) => {
    const was = before.from[a.kind] === 'api' ? old.get(assetKey(a)) : undefined;
    // Form handlers have no date of change: the ID is all there is.
    if (!was || (a.updatedAt && was.updatedAt !== a.updatedAt)) {
      if (a.kind !== 'email-sent' || a.state === 'Sent') lacking.add(a.kind);
      return a;
    }
    const uses = [...new Set([...(a.uses ?? []), ...(was.uses ?? [])])];
    const last = (was.lastUsedAt ?? '') > (a.lastUsedAt ?? '') ? was.lastUsedAt : a.lastUsedAt;
    const fields = a.detail?.fields?.map((f) => (f.options?.length === 0 ? { ...f, options: was.detail?.fields?.find((x) => x.id === f.id)?.options ?? f.options } : f));
    const detail = { ...a.detail, ...(was.detail?.html && !a.detail?.html && { html: was.detail.html }), ...(was.detail?.text && { text: was.detail.text }), ...(a.kind === 'program' && { more: was.detail?.more }), ...(fields && { fields }) };
    return { ...a, ...(was.usage && { usage: { ...was.usage, ...a.usage } }), ...(was.atLeast && { atLeast: true }), ...(uses.length && { uses }), ...(last && { lastUsedAt: last }), ...((a.detail || was.detail) && { detail }) };
  });
  const notes = before.unread.filter((u) => DETAILS.some((d) => d.label === u.what) || u.what === FILLED);
  return { ...api, assets, counted: before.counted, details: before.details.filter((d) => !DETAIL_KINDS[d].some((k) => lacking.has(k))), unread: [...api.unread, ...notes] };
}

const byId = (rows: Raw[] | undefined, name: (r: Raw) => string) => new Map((rows ?? []).map((r) => [text(r.id), name(r)]));

/** Reads the lists of everything. One that can't be read says so in `unread`, and the rest still comes. */
export async function readLists(c: Reader, name: string, onPart: (what: string) => void = () => {}): Promise<Reading> {
  const out = emptyReading(name);
  const rows: Partial<Record<PartKey, Raw[]>> = {};
  // First, and alone: a wrong sign-in shows here, before twenty calls that would fail the same way.
  try {
    const account = await c.one('/api/v5/objects/account?fields=id,company,level');
    out.account = text(account.id) || null;
    out.name = text(account.company) || name;
    out.edition = text(account.level) || null;
  } catch (e) {
    if (endsAll(e)) throw e;
    out.account = null;
    out.unread.push({ what: 'The account’s name and edition', why: errorText(e) });
  }
  let ended: unknown = null;
  await each(
    KEYS,
    AT_ONCE,
    async (k) => {
      const p: Part = PARTS[k];
      try {
        rows[k] = await c.all(p.object, p.fields, p);
      } catch (e) {
        if (endsAll(e)) {
          ended ??= e;
          return;
        }
        // A field this account doesn't have shouldn't hide the whole list.
        const names = nameOf(e) === 'CUT' || !p.kind ? null : await c.all(p.object, 'id,name', { filter: p.filter }).catch((x) => (endsAll(x) && (ended ??= x), null));
        if (names) rows[k] = names;
        out.unread.push({ what: p.what, why: names ? `Only their names. ${errorText(e)}` : errorText(e) });
      }
      onPart(p.what);
    },
    () => ended !== null,
  );
  if (ended) {
    if (!isBudget(ended)) throw ended;
    for (const k of KEYS) if (!rows[k] && !out.unread.some((u) => u.what === PARTS[k].what)) out.unread.push({ what: PARTS[k].what, why: errorText(ended) });
  }
  const names: Names = {
    users: byId(rows.users, userName),
    folders: byId(rows.folders, (r) => text(r.path) || text(r.name)),
    campaigns: byId(rows.campaign, (r) => text(r.name)),
    domains: byId(rows.domains, (r) => text(r.domain)),
  };
  if (rows.users) out.users = readUsers(rows.users);
  if (rows.domains) out.domains = rows.domains.map((d) => ({ name: text(d.domain), https: /^https?$/i.test(text(d.httpsStatus)) ? /^https$/i.test(text(d.httpsStatus)) : null }));
  const fields = { form: rows.formFields && readFields(rows.formFields, 'formId'), handler: rows.handlerFields && readFields(rows.handlerFields, 'formHandlerId') };
  for (const k of KEYS) {
    const kind = (PARTS[k] as Part).kind;
    const list = rows[k];
    if (!kind || !list) continue;
    out.from[kind] = 'api';
    for (const r of list) {
      const a = readAsset(kind, r, names, k === 'form' ? fields.form : k === 'handler' ? fields.handler : undefined);
      // Its fields were read, and it has none.
      if ((k === 'form' && fields.form) || (k === 'handler' && fields.handler)) a.detail = { ...a.detail, fields: a.detail?.fields ?? [] };
      out.assets.push(a);
    }
  }
  for (const a of out.assets) {
    // A template was last used when an email made from it was sent.
    if (a.kind !== 'email-sent' || !a.lastUsedAt) continue;
    const from = out.assets.find((x) => x.kind === 'email-template' && a.uses?.includes(assetKey(x)));
    if (from && (from.lastUsedAt ?? '') < a.lastUsedAt) from.lastUsedAt = a.lastUsedAt;
  }
  out.calls = c.meter.calls;
  return out;
}

// ---------------------------------------------------------------------------
// Then: what takes a call for each item
// ---------------------------------------------------------------------------

export const DETAILS: { key: Detail; label: string; about: string }[] = [
  { key: 'use', label: 'Views, submissions and clicks', about: 'Counted in Pardot’s log of activity, newest first' },
  { key: 'members', label: 'How many people each list has', about: `Up to ${(MEMBER_PAGES * PAGE).toLocaleString('en-US')} per list, then “or more”` },
  { key: 'programs', label: 'What starts each program, and since when', about: 'Its lists, dates and business hours' },
  { key: 'recipients', label: 'Which lists each email went to', about: 'Shows the lists somebody uses' },
  { key: 'sends', label: 'How often each template was sent', about: 'With its opens, clicks and opt-outs' },
  { key: 'emails', label: 'The HTML of each template', about: 'To look at it, and to find broken pictures and http: links' },
  { key: 'pages', label: 'The HTML of each landing page', about: 'What was typed in it, not its layout' },
  { key: 'choices', label: 'The choices of form fields', about: 'What a dropdown or a group of checkboxes offers' },
  { key: 'prospects', label: 'Prospects, as numbers only', about: 'How many can’t be emailed, and which fields are never filled. None is shown or kept' },
];

/** Only what the API gave: an asset from a file has no ID to ask with. */
const ofKind = (r: Reading, kind: AssetKind) => (r.from[kind] === 'api' ? r.assets.filter((a) => a.kind === kind) : []);
const withChoices = (r: Reading): [Asset, AssetField][] => ofKind(r, 'form').flatMap((a) => (a.detail?.fields ?? []).filter((f) => f.id && f.options?.length === 0).map((f): [Asset, AssetField] => [a, f]));
const sentOnes = (r: Reading) => ofKind(r, 'email-sent').filter((a) => a.state === 'Sent');

/** How many calls a detail takes at least, or null when only reading it tells. */
export function detailCalls(r: Reading, d: Detail): number | null {
  if (d === 'use' || d === 'prospects') return null;
  if (d === 'choices') return withChoices(r).length;
  if (d === 'recipients') return sentOnes(r).length;
  const kind: Record<string, AssetKind> = { members: 'list', programs: 'program', sends: 'email-template', emails: 'email-template', pages: 'landing-page' };
  return ofKind(r, kind[d]).length;
}

/** Pardot's numbers for what happened: the ones that say an asset is used. The rarest first, so a limit on calls costs the least. */
const ACTIVITY: { type: number; metric: Metric; ids: [string, AssetKind][] }[] = [
  { type: 4, metric: 'submissions', ids: [['formId', 'form'], ['formHandlerId', 'form-handler'], ['landingPageId', 'landing-page']] },
  { type: 21, metric: 'clicks', ids: [['customRedirectId', 'redirect']] },
  { type: 2, metric: 'views', ids: [['formId', 'form'], ['landingPageId', 'landing-page'], ['fileId', 'file']] },
];

/** Fields the query for many prospects gives. The others only come one prospect at a time. */
const askable = (a: Asset) => {
  const type = a.detail?.fields?.[0]?.type ?? '';
  return !!a.detail?.fields?.[0]?.name && !/^(multi-?select|checkbox)$/i.test(type) && factOf(a, 'Keeps several answers') !== 'Yes';
};
const MOST_FIELDS_TEXT = 6000;
const FILLED = 'How often prospect fields are filled';

export interface Progress {
  what: string;
  done: number;
  of: number | null;
}

/** Reads what was picked, and gives the reading with it. What was read before a stop or a limit is kept: `ended` says why it ended. */
export async function readDetails(c: Reader, before: Reading, picked: readonly Detail[], { months, now = new Date(), onStep = () => {} }: { months: number; now?: Date; onStep?: (p: Progress) => void }): Promise<{ reading: Reading; ended: unknown }> {
  await sameAccount(c, before);
  const out: Reading = { ...before, details: [...before.details], counted: { ...before.counted }, assets: before.assets.map((a) => ({ ...a })), unread: [...before.unread] };
  const already = before.calls;
  let ended: unknown = null;
  const put = (a: Asset, more: Partial<Asset>) => Object.assign(a, more);
  const usage = (a: Asset, more: Record<string, number | null>) => put(a, { usage: { ...a.usage, ...more } });
  const label = (d: Detail) => DETAILS.find((x) => x.key === d)!.label;

  /** One call or more for each item. The first reason stands for the others that failed. False: not one could be read. */
  const forEach = async <T,>(d: Detail, items: T[], job: (item: T) => Promise<void>) => {
    let done = 0;
    let failed = 0;
    let why = '';
    onStep({ what: label(d), done, of: items.length });
    await each(
      items,
      AT_ONCE,
      async (x) => {
        try {
          await job(x);
        } catch (e) {
          if (endsAll(e)) {
            ended ??= e;
            return;
          }
          failed++;
          why ||= errorText(e);
        }
        onStep({ what: label(d), done: ++done, of: items.length });
      },
      () => ended !== null,
    );
    const note = (u: Unread) => (out.unread = [...out.unread.filter((x) => x.what !== u.what), u]);
    if (failed) note({ what: label(d), why: `${failed} of ${items.length} couldn’t be read. ${why}` });
    else if (ended) note({ what: label(d), why: `Read for ${done} of ${items.length}. ${errorText(ended)}` });
    else out.unread = out.unread.filter((x) => x.what !== label(d));
    return !items.length || failed < items.length;
  };
  /** A detail read page by page. False: it failed before anything came. */
  const once = async (d: Detail, job: (got: () => void) => Promise<void>) => {
    out.unread = out.unread.filter((x) => x.what !== label(d));
    let some = false;
    try {
      await job(() => (some = true));
      some = true;
    } catch (e) {
      if (endsAll(e)) ended ??= e;
      out.unread.push({ what: label(d), why: errorText(e) });
    }
    return some;
  };

  const jobs: Record<Detail, () => Promise<boolean>> = {
    members: () =>
      forEach('members', ofKind(out, 'list'), async (a) => {
        let members = 0;
        let pages = 0;
        let more = false;
        await c.all('objects/list-memberships', 'id', {
          filter: `&listId=${a.id}`,
          onPage: (rows) => {
            members += rows.length;
            more = ++pages >= MEMBER_PAGES && rows.length >= PAGE;
            return !more;
          },
        });
        usage(a, { members });
        put(a, { atLeast: more || undefined });
      }),
    programs: () => forEach('programs', ofKind(out, 'program'), async (a) => void put(a, withProgram(a, await c.one(`/api/v5/objects/engagement-studio-programs/${a.id}?fields=id,status,description,businessHours,prospectsMultipleEntry,schedule,recipientListIds,suppressionListIds`)))),
    recipients: () =>
      forEach('recipients', sentOnes(out), async (a) => {
        const r = await c.one(`/api/v5/objects/list-emails/${a.id}?fields=id,recipientListIds,suppressionListIds`);
        const lists = [r.recipientListIds, r.suppressionListIds].flatMap((ids) => (Array.isArray(ids) ? ids : [])).map((id) => assetKey({ source: 'pardot', kind: 'list', id: text(id) }));
        put(a, { uses: [...new Set([...(a.uses ?? []), ...lists])] });
      }),
    sends: () =>
      forEach('sends', ofKind(out, 'email-template'), async (a) => {
        const r = await c.one(`/api/v5/objects/email-templates/${a.id}/stats`);
        const n = (k: string) => (typeof r[k] === 'number' ? (r[k] as number) : null);
        usage(a, { sent: n('sent'), opens: n('uniqueOpens'), clicks: n('uniqueClicks'), optOuts: n('optOuts') });
      }),
    emails: () =>
      forEach('emails', ofKind(out, 'email-template'), async (a) => {
        const r = await c.one(`/api/v5/objects/email-templates/${a.id}?fields=id,htmlMessage,textMessage`);
        put(a, { detail: { ...a.detail, html: text(r.htmlMessage) || undefined, text: text(r.textMessage) || undefined } });
      }),
    pages: () =>
      forEach('pages', ofKind(out, 'landing-page'), async (a) => {
        const r = await c.one(`/api/v5/objects/landing-pages/${a.id}?fields=id,content,openingGeneralContent,regionContent`);
        const parts = [r.openingGeneralContent, r.content, r.regionContent].map((v) => (v && typeof v === 'object' ? JSON.stringify(v) : text(v)));
        put(a, { detail: { ...a.detail, html: parts.filter(Boolean).join('\n') || undefined } });
      }),
    choices: () =>
      forEach('choices', withChoices(out), async ([a, f]) => {
        const r = await c.one(`/api/v5/objects/form-fields/${f.id}?fields=id,values.value,values.label`);
        const values = (Array.isArray(r.values) ? (r.values as Raw[]) : []).map((v) => text(v.label) || text(v.value)).filter(Boolean);
        put(a, { detail: { ...a.detail, fields: a.detail?.fields?.map((x) => (x.id === f.id ? { ...x, options: values } : x)) } });
      }),
    use: () =>
      once('use', async (got) => {
        const from = new Date(now);
        from.setUTCMonth(from.getUTCMonth() - months);
        // Pardot takes a time with its offset, never “Z”.
        const start = `${from.toISOString().slice(0, 19)}-00:00`;
        const at = new Map(out.assets.map((a) => [assetKey(a), a]));
        for (const { type, metric, ids } of ACTIVITY) {
          const counts = new Map<string, number>();
          let pages = 0;
          let oldest = '';
          let whole = false;
          onStep({ what: `${label('use')}: ${metric}`, done: 0, of: null });
          const finish = () => {
            if (!pages) return;
            got();
            out.counted[metric] = { since: whole || !oldest ? start : oldest };
            for (const a of out.assets) if (out.from[a.kind] === 'api' && ids.some(([, k]) => k === a.kind)) usage(a, { [metric]: counts.get(assetKey(a)) ?? 0 });
          };
          try {
            await c.all('objects/visitor-activities', `id,createdAt,${ids.map(([f]) => f).join(',')}`, {
              filter: `&type=${type}&createdAtAfter=${start}`,
              newest: true,
              onPage: (rows) => {
                pages++;
                for (const r of rows) {
                  oldest = text(r.createdAt) || oldest;
                  for (const [f, kind] of ids) {
                    if (!text(r[f])) continue;
                    const k = assetKey({ source: 'pardot', kind, id: text(r[f]) });
                    counts.set(k, (counts.get(k) ?? 0) + 1);
                    const a = at.get(k);
                    if (a && (a.lastUsedAt ?? '') < oldest) a.lastUsedAt = oldest;
                  }
                }
                onStep({ what: `${label('use')}: ${metric}`, done: pages * PAGE, of: null });
              },
            });
            whole = true;
          } finally {
            finish();
          }
        }
      }),
    prospects: () =>
      once('prospects', async (got) => {
        const flags = 'id,isDoNotEmail,optedOut,isEmailHardBounced,lastActivityAt,salesforceLeadId,salesforceContactId';
        const custom: Asset[] = [];
        let size = 0;
        for (const a of ofKind(out, 'field').filter(askable)) {
          size += a.detail!.fields![0].name.length + 4;
          if (size > MOST_FIELDS_TEXT) break;
          custom.push(a);
        }
        const count = async (fields: Asset[]) => {
          const p: Prospects & Record<'optedOut' | 'doNotEmail' | 'bounced' | 'blocked' | 'quiet', number> = { total: 0, optedOut: 0, doNotEmail: 0, bounced: 0, blocked: 0, quiet: 0, whole: false };
          const filled = fields.map(() => 0);
          const names = fields.map((a) => `${a.detail!.fields![0].name}__c`);
          const keep = () => {
            if (!p.total && !p.whole) return;
            got();
            out.prospects = p;
            // “Never filled” needs all of them. A number that isn't zero is already a fact.
            fields.forEach((a, i) => usage(a, { filled: p.whole || filled[i] ? filled[i] : null }));
          };
          try {
            await c.all('objects/prospects', [flags, ...names].join(','), {
              onPage: (rows) => {
                for (const r of rows) {
                  const [no, out2, bad] = [r.isDoNotEmail === true, r.optedOut === true, r.isEmailHardBounced === true];
                  p.total++;
                  if (out2) p.optedOut++;
                  if (no) p.doNotEmail++;
                  if (bad) p.bounced++;
                  if (no || out2 || bad) p.blocked++;
                  if ('salesforceLeadId' in r && 'salesforceContactId' in r) p.lone = (p.lone ?? 0) + (text(r.salesforceLeadId) || text(r.salesforceContactId) ? 0 : 1);
                  const seen = Date.parse(text(r.lastActivityAt));
                  if (!Number.isFinite(seen) || now.getTime() - seen > TWO_YEARS) p.quiet++;
                  names.forEach((f, i) => r[f] !== null && r[f] !== undefined && r[f] !== '' && filled[i]++);
                }
                onStep({ what: label('prospects'), done: p.total, of: null });
              },
            });
            p.whole = true;
          } finally {
            keep();
          }
        };
        try {
          await count(custom);
        } catch (e) {
          if (endsAll(e) || !custom.length || out.prospects) throw e;
          await count([]);
          out.unread.push({ what: FILLED, why: errorText(e) });
        }
      }),
  };
  for (const { key } of DETAILS) {
    if (!picked.includes(key) || ended) continue;
    const read = await jobs[key]();
    if (read && !ended && !out.details.includes(key)) out.details.push(key);
  }
  out.calls = already + c.meter.calls;
  return { reading: out, ended };
}
