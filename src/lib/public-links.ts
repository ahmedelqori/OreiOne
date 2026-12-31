// Files anybody can open without signing in. What a public link says about itself, what stands out in a list of them,
// which texts have its address, and what a new one is sent as. Salesforce calls it a ContentDistribution: one address
// for one file. It follows the file's newest version, unless it was made to stay on one.
//
// Tried in a real org, because Salesforce doesn't document it: the page's address follows a new version at once, while
// the file's own address names a version and answers 404 as soon as there's a newer one. On a link that stays on one
// version, both keep working. An end date in the past ends it at once, and taking the date away opens the same address
// again. A deleted link never comes back, and its file stays, also without the CRM Content licence.

import type { Doc, Item } from './cms';
import { formatBytes } from './logs';
import { get, num, str, type Row } from './loyalty';
import type { ToneKey } from './orgs';
import { isSfError } from './types';

export interface PublicLink {
  id: string;
  name: string;
  /** The file it opens. Several links can have the same one. */
  file: string;
  title: string;
  /** `pdf`, `docx`: what people get. */
  type: string;
  size: number;
  /** The version it was made for, and the file's newest one. */
  number: number;
  newest: number;
  newestId: string;
  follows: boolean;
  /** A library's ID. Empty: it's in somebody's own files. */
  library: string;
  owner: string;
  ownerOff: boolean;
  byId: string;
  by: string;
  made: string;
  opened: number;
  last: string;
  /** Empty: open for ever. */
  ends: string;
  password: boolean;
  /** Its page with a preview, and the file itself. Empty: Salesforce doesn't tell this person. */
  page: string;
  direct: string;
  /** Deleted by itself, or with its file: that's in the recycle bin, or gone for good. */
  gone: '' | 'link' | 'bin' | 'file';
}

const FIELDS =
  'Id, Name, ContentDocumentId, ContentVersion.Title, ContentVersion.FileExtension, ContentVersion.ContentSize, ContentVersion.VersionNumber, ContentVersion.ContentDocument.Title, ContentVersion.ContentDocument.FileExtension, ContentVersion.ContentDocument.ContentSize, ContentVersion.ContentDocument.LatestPublishedVersionId, ContentVersion.ContentDocument.LatestPublishedVersion.VersionNumber, ContentVersion.ContentDocument.ParentId, ContentVersion.ContentDocument.Owner.Name, ContentVersion.ContentDocument.Owner.IsActive, CreatedById, CreatedBy.Name, CreatedDate, ViewCount, LastViewDate, ExpiryDate, PreferencesExpires, PreferencesPasswordRequired, PreferencesLinkLatestVersion, DistributionPublicUrl, ContentDownloadUrl';
/** `most`: 0 is all of them. */
export const linksSoql = (where = '', most = 0) => `SELECT ${FIELDS} FROM ContentDistribution${where && ` WHERE ${where}`} ORDER BY CreatedDate DESC${most ? ` LIMIT ${most}` : ''}`;
export const idList = (ids: readonly string[]) => ids.map((id) => `'${id.replace(/[\\']/g, '\\$&')}'`).join(', ');

export function readLinks(rows: readonly Row[]): PublicLink[] {
  return rows.map((r) => {
    const follows = get(r, 'PreferencesLinkLatestVersion') === true;
    // What people get: the newest version, or the one it stays on.
    const at = (field: string) => str(r, `ContentVersion.${follows ? 'ContentDocument.' : ''}${field}`) || str(r, `ContentVersion.${field}`);
    return {
      id: str(r, 'Id'), name: str(r, 'Name'), file: str(r, 'ContentDocumentId'),
      title: at('Title') || str(r, 'Name'), type: at('FileExtension').toLowerCase(), size: Number(at('ContentSize')) || 0,
      number: num(r, 'ContentVersion.VersionNumber'), newest: num(r, 'ContentVersion.ContentDocument.LatestPublishedVersion.VersionNumber'), newestId: str(r, 'ContentVersion.ContentDocument.LatestPublishedVersionId'), follows,
      library: str(r, 'ContentVersion.ContentDocument.ParentId'), owner: str(r, 'ContentVersion.ContentDocument.Owner.Name'), ownerOff: get(r, 'ContentVersion.ContentDocument.Owner.IsActive') === false,
      byId: str(r, 'CreatedById'), by: str(r, 'CreatedBy.Name'), made: str(r, 'CreatedDate'),
      opened: num(r, 'ViewCount'), last: str(r, 'LastViewDate'),
      ends: get(r, 'PreferencesExpires') === true ? str(r, 'ExpiryDate') : '',
      password: get(r, 'PreferencesPasswordRequired') === true,
      page: str(r, 'DistributionPublicUrl'), direct: str(r, 'ContentDownloadUrl'), gone: '',
    };
  });
}
/** Deleted links, with what's left of their files: `files` says for each whether it's in the recycle bin. */
export const readGone = (rows: readonly Row[], files: ReadonlyMap<string, boolean>): PublicLink[] =>
  readLinks(rows).map((l) => ({ ...l, gone: !files.has(l.file) ? 'file' : files.get(l.file) ? 'bin' : 'link' }));

// ---------------------------------------------------------------------------
// What stands out
// ---------------------------------------------------------------------------

const DAY = 86_400_000;
export type Flag = 'broken' | 'gone' | 'ended' | 'soon' | 'pinned' | 'several' | 'password' | 'owner' | 'unused' | 'words';
export const FLAGS: { key: Flag; label: string; tone: ToneKey; why: string }[] = [
  { key: 'broken', label: 'Dead in an email', tone: 'red', why: 'An email or page has an address that opens nothing: its link was deleted or has ended, or the file was replaced since.' },
  { key: 'pinned', label: 'Stays on one version', tone: 'amber', why: 'A new version of the file never reaches people who have one of these addresses.' },
  { key: 'several', label: 'Several links to one file', tone: 'slate', why: 'Find out which address people have before you change or end one.' },
  { key: 'unused', label: 'Never opened', tone: 'slate', why: 'Open for ever, made over 30 days ago, and not opened once.' },
  { key: 'words', label: 'Name to look at', tone: 'amber', why: 'A word in the name sounds internal, like “price” or “draft”. Whether it may be public, only you can tell.' },
  { key: 'owner', label: 'Owner is inactive', tone: 'slate', why: 'The owner’s user is switched off, so nobody may be looking after the file.' },
  { key: 'soon', label: 'Ends within 30 days', tone: 'amber', why: 'After that day their addresses stop working, also in emails that were sent.' },
  { key: 'ended', label: 'Ended', tone: 'gray', why: 'Their end date has passed: the addresses don’t open the file any more.' },
  { key: 'password', label: 'Asks for a password', tone: 'slate', why: 'The address alone isn’t enough: people need the password too.' },
  { key: 'gone', label: 'Deleted', tone: 'red', why: 'The file or its link was deleted. Whoever still has the address gets nothing.' },
];
export const flagOf = (key: Flag) => FLAGS.find((f) => f.key === key)!;

export const ended = (l: PublicLink, now = Date.now()) => !!l.ends && Date.parse(l.ends) <= now;
export const isOpen = (l: PublicLink, now = Date.now()) => !l.gone && !ended(l, now);
/** Fit to be a document's address: open for ever, for everybody, and it follows new versions. */
export const isLasting = (l: PublicLink) => !l.gone && !l.ends && !l.password && l.follows && !!l.page;

const INNER = new Set(
  'price prices pricing pricelist contract contracts salary salaries payroll payslip confidential draft drafts internal secret nda invoice invoices budget budgets margin margins password passwords passport wip prix tarif tarifs contrat contrats salaire salaires paie confidentiel confidentielle brouillon interne facture factures devis marge marges passeport'.split(' '),
);
/** A word in a name that sounds internal. */
export const innerWord = (name: string): string | null =>
  name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z]+/).find((w) => INNER.has(w)) ?? null;

export const perFile = (links: readonly PublicLink[]): Map<string, number> => {
  const out = new Map<string, number>();
  for (const l of links) if (!l.gone) out.set(l.file, (out.get(l.file) ?? 0) + 1);
  return out;
};
/** `many`: how many links each file has. `uses`: null before the emails were read. */
export function flagsOf(l: PublicLink, many: ReadonlyMap<string, number>, uses: Uses | null = null, now = Date.now()): Flag[] {
  const broken = deadIn(l, uses, now).length > 0;
  if (l.gone) return broken ? ['broken', 'gone'] : ['gone'];
  const over = ended(l, now);
  const on: Record<Flag, boolean> = {
    broken, gone: false, ended: over, soon: !over && !!l.ends && Date.parse(l.ends) <= now + 30 * DAY,
    pinned: !l.follows, several: (many.get(l.file) ?? 0) > 1, password: l.password, owner: l.ownerOff,
    unused: !l.ends && !l.opened && Date.parse(l.made) < now - 30 * DAY, words: innerWord(l.title) !== null,
  };
  return FLAGS.map((f) => f.key).filter((k) => on[k]);
}

export const day = (iso: string) => (Number.isFinite(Date.parse(iso)) ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
/** What a flag means for this one link. */
export function sayFlag(f: Flag, l: PublicLink, links = 2): string {
  if (f === 'broken') return 'An email or page has an address of this file that opens nothing.';
  if (f === 'pinned') return l.newest > l.number ? `It stays on version ${l.number}. The newest is ${l.newest}, and people who have this address don’t get it.` : `It stays on version ${l.number}: when the file gets a new one, people who have this address won’t see it.`;
  if (f === 'several') return `The file has ${links} links. Find out which address people have before you change one.`;
  if (f === 'unused') return `Open for ever, and nobody opened it since ${day(l.made)}.`;
  if (f === 'words') return `“${innerWord(l.title)}” is in its name. Look whether it may be public.`;
  if (f === 'owner') return `${l.owner || 'The owner'} owns the file, and that user is inactive.`;
  if (f === 'soon') return `It ends on ${day(l.ends)}. After that its address stops working, also in emails that were sent.`;
  if (f === 'ended') return `It ended on ${day(l.ends)}: its address doesn’t open the file any more.`;
  if (f === 'password') return 'People need a password too. The address alone isn’t enough.';
  if (l.gone === 'link') return 'The link was deleted. The file is still there: a new link gets another address.';
  return l.gone === 'bin' ? 'The file is in the recycle bin, so its address doesn’t work. An admin can bring it back from there for 15 days.' : 'The file is deleted, or you can’t see it any more. Its address doesn’t work.';
}

// ---------------------------------------------------------------------------
// One file
// ---------------------------------------------------------------------------

export interface FileVersion {
  id: string;
  number: number;
  by: string;
  made: string;
  size: number;
  type: string;
  /** What the person who added it wrote about it. */
  why: string;
  newest: boolean;
}
export const versionsSoql = (file: string) => `SELECT Id, VersionNumber, FileExtension, ContentSize, CreatedDate, CreatedBy.Name, ReasonForChange, IsLatest FROM ContentVersion WHERE ContentDocumentId = ${idList([file])} ORDER BY CreatedDate DESC`;
export const readVersions = (rows: readonly Row[]): FileVersion[] =>
  rows.map((r) => ({ id: str(r, 'Id'), number: num(r, 'VersionNumber'), by: str(r, 'CreatedBy.Name'), made: str(r, 'CreatedDate'), size: num(r, 'ContentSize'), type: str(r, 'FileExtension').toLowerCase(), why: str(r, 'ReasonForChange'), newest: get(r, 'IsLatest') === true }));

export const sharesSoql = (file: string) => `SELECT Id, LinkedEntityId, LinkedEntity.Name, LinkedEntity.Type, ShareType FROM ContentDocumentLink WHERE ContentDocumentId = ${idList([file])}`;
const RIGHTS: Record<string, string> = { V: 'Can view it', C: 'Can view and edit it', I: 'As their rights there allow' };
// Salesforce gives a key prefix instead of a name for a library and for the whole org.
const HOLDERS: Record<string, string> = { '058': 'Library', '00D': 'The org', User: 'Person', CollaborationGroup: 'Chatter group' };
/** Who has the file inside Salesforce, and what they may do. */
export const readShares = (rows: readonly Row[]): { id: string; name: string; what: string; may: string }[] =>
  rows.map((r) => {
    const [name, type] = [str(r, 'LinkedEntity.Name'), str(r, 'LinkedEntity.Type')];
    return { id: str(r, 'Id'), name: type === '00D' ? 'Everybody in the org' : name || str(r, 'LinkedEntityId'), what: HOLDERS[type] ?? type, may: RIGHTS[str(r, 'ShareType')] ?? '' };
  });

export const viewsSoql = (file: string) => `SELECT DistributionId, IsDownload, IsInternal, COUNT(Id) n, MAX(CreatedDate) newest FROM ContentDistributionView WHERE Distribution.ContentDocumentId = ${idList([file])} GROUP BY DistributionId, IsDownload, IsInternal`;
export interface Opens {
  looked: number;
  downloaded: number;
  /** Of both, by people who were signed in to the org. */
  own: number;
}
export function readOpens(rows: readonly Row[]): Map<string, Opens> {
  const out = new Map<string, Opens>();
  for (const r of rows) {
    const o = out.get(str(r, 'DistributionId')) ?? { looked: 0, downloaded: 0, own: 0 };
    const n = num(r, 'n');
    o[get(r, 'IsDownload') === true ? 'downloaded' : 'looked'] += n;
    if (get(r, 'IsInternal') === true) o.own += n;
    out.set(str(r, 'DistributionId'), o);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Where an address is used
// ---------------------------------------------------------------------------

/** The end of a link's address is a key that only it has. Both its addresses have it, however they're written. */
const KEY = /(?:\/|%2F)a(?:\/|%2F)\w{8,18}(?:\/|%2F)([\w.~-]{20,})/gi;
/** 40 of its 43 characters: a full stop after an address in a sentence isn't a part of it. */
export const keysIn = (text: string): string[] => [...new Set([...text.matchAll(KEY)].map((m) => m[1]!.slice(0, 40)))];
export const keyOf = (l: Pick<PublicLink, 'page' | 'direct'>): string => keysIn(`${l.page} ${l.direct}`)[0] ?? '';
/** Addresses of the file itself: each names the version it gives. */
export const ownIn = (text: string): { key: string; version: string }[] =>
  [...text.matchAll(/\/sfc\/dist\/version\/download\/?\?[^\s"'<>\\]+/gi)].flatMap(([url]) => {
    const version = /[?&;]ids=(068\w{12})/i.exec(url)?.[1];
    return version ? keysIn(url).map((key) => ({ key, version })) : [];
  });
export interface Uses {
  /** The emails, pages and blocks an address is in, by its key. */
  by: Map<string, Item[]>;
  /** The ones with the address of the file itself, and which version it names. */
  own: Map<string, { item: Item; version: string }[]>;
  read: number;
  unread: number;
}
export function usesIn(items: readonly Item[], docs: ReadonlyMap<string, Doc>): Pick<Uses, 'by' | 'own'> {
  const [by, own]: [Uses['by'], Uses['own']] = [new Map(), new Map()];
  for (const item of items) {
    const text = JSON.stringify(docs.get(item.id)?.body ?? '');
    for (const k of keysIn(text)) by.set(k, [...(by.get(k) ?? []), item]);
    for (const { key, version } of ownIn(text)) if (!own.get(key)?.some((u) => u.item === item && u.version === version)) own.set(key, [...(own.get(key) ?? []), { item, version }]);
  }
  return { by, own };
}
/** The emails and pages with the address of the file itself. `now`: it opens the file, until that gets a new version. */
export function ownUses(l: PublicLink, uses: Uses | null): { now: Item[]; old: Item[] } {
  const names = ownIn(l.direct)[0]?.version;
  const all = names ? (uses?.own.get(keyOf(l)) ?? []) : [];
  return { now: all.filter((u) => u.version === names).map((u) => u.item), old: all.filter((u) => u.version !== names).map((u) => u.item) };
}
/** The emails and pages in which it opens nothing. */
export const deadIn = (l: PublicLink, uses: Uses | null, now = Date.now()): Item[] => (isOpen(l, now) ? ownUses(l, uses).old : (uses?.by.get(keyOf(l)) ?? []));

// ---------------------------------------------------------------------------
// Making, replacing and ending
// ---------------------------------------------------------------------------

/** For everybody, the file itself too, and always its newest version. `ends`: null is for ever. */
export const newLink = (version: string, title: string, ends: string | null): Row => ({
  ContentVersionId: version, Name: title.slice(0, 100), PreferencesLinkLatestVersion: true, PreferencesAllowViewInBrowser: true, PreferencesAllowOriginalDownload: true,
  PreferencesPasswordRequired: false, PreferencesNotifyOnVisit: false, ...endOf(ends),
});
export const endOf = (ends: string | null): Row => ({ PreferencesExpires: ends !== null, ExpiryDate: ends });
/** How the rules reach the org. Tests bring their own. */
export interface Way {
  rows: (soql: string) => Promise<Row[]>;
  send: (method: 'POST' | 'PATCH', path: string, body: Row) => Promise<unknown>;
}
/** Salesforce only says “insufficient access rights on cross-reference id”. Managing the library isn't enough: tried. */
const MAY_NOT =
  'You may not make a public link for it. For a file in a library, your role there needs “Deliver Content”, also when you manage the library: an admin ticks that in Setup, under “Content Permissions”. For your own files you need the permission “Enable Creation of Content Deliveries for Salesforce Files”.';
/** Makes a file public, and reads the link back: its address is only known then, and whether the org put a password on it. */
export async function makeLink(way: Way, version: string, title: string, ends: string | null = null): Promise<PublicLink> {
  const made = (await way.send('POST', 'sobjects/ContentDistribution', newLink(version, title, ends)).catch((e: unknown) => {
    throw isSfError(e) && /^INSUFFICIENT_ACCESS/.test(e.name ?? '') ? { ...e, message: MAY_NOT } : e;
  })) as Row;
  const [link] = readLinks(await way.rows(linksSoql(`Id = ${idList([str(made, 'id')])}`)));
  if (!link?.page) throw { kind: 'command', name: null, message: 'Salesforce made the link, but doesn’t say its address. Open the file in Salesforce to see it.' };
  return link;
}
/** The end of a day picked in a date field, here. */
export const endOfDay = (date: string): string => new Date(`${date}T23:59:00`).toISOString();

/** A file someone picked on this Mac. */
export interface PickedFile {
  path: string;
  name: string;
  size: number;
}
/** What Rust makes a file of, or a new version: one of `address` and `path`. */
export interface FileUpload {
  address: string | null;
  path: string | null;
  /** The file it's a new version of. Null: a new file, in `library` or the person's own files. */
  document: string | null;
  library: string | null;
  title: string;
  fileName: string;
  description: string;
  fields: Row;
  confirmed: string | null;
}

/** `pdf` in “Brochure.pdf”. A number, like in “Brochure v1.2”, isn't one. */
export const endingOf = (name: string): string => /[^.]\.(?!\d+$)([a-z0-9]{1,8})$/i.exec(name.trim())?.[1]!.toLowerCase() ?? '';
export const typeText = (type: string) => type.toUpperCase() || 'No type';
/** What to think about before a new version goes live. */
export function cautions(was: { type: string; size: number }, now: PickedFile, links: readonly PublicLink[]): string[] {
  const type = endingOf(now.name);
  const stay = links.filter((l) => !l.gone && !l.follows);
  return [
    ...(type !== was.type ? [`It was ${typeText(was.type)} and becomes ${typeText(type)}. The address stays, and people get another kind of file.`] : []),
    ...(stay.length ? [`${stay.length === 1 ? 'One link stays' : `${stay.length} links stay`} on an older version: whoever has ${stay.length === 1 ? 'that address' : 'those addresses'} doesn’t get the new file. Let ${stay.length === 1 ? 'it' : 'them'} follow new versions first.`] : []),
    ...(type === was.type && now.size === was.size ? ['It’s exactly as big as the file that’s there. Is it the new one?'] : []),
  ];
}
/** The fields of its own that an org gave to files, which a new version is sent with again. */
export const ownFields = (describe: unknown): string[] =>
  ((describe as { fields?: Row[] } | null)?.fields ?? []).filter((f) => f.createable === true && (f.custom === true || f.name === 'RecordTypeId')).map((f) => String(f.name));
export const filled = (row: Row | undefined, names: readonly string[]): Row => Object.fromEntries(names.map((n) => [n, row?.[n]]).filter(([, v]) => v !== null && v !== undefined && v !== ''));

// ---------------------------------------------------------------------------
// Files to take along
// ---------------------------------------------------------------------------

export const COLUMNS = ['File', 'Type', 'Stands out', 'Opened', 'Last opened', 'Ends', 'Library or owner', 'Made by', 'Made on', 'Size (KB)'];
export const EXTRA = ['Page address', 'File address'];
const iso = (s: string) => (s ? new Date(s).toLocaleDateString('en-CA') : '');
export const whereOf = (l: PublicLink, libraries: ReadonlyMap<string, string>) => (l.library ? (libraries.get(l.library) ?? 'A library you can’t see') : l.owner ? `${l.owner}’s files` : '');
/** One row, for the table and for Excel. */
export const rowOf = (l: PublicLink, flags: readonly Flag[], libraries: ReadonlyMap<string, string>): (string | number)[] => [
  l.title, typeText(l.type), flags.map((f) => flagOf(f).label).join(', '), l.opened, iso(l.last), l.gone ? 'Deleted' : iso(l.ends) || 'No end',
  whereOf(l, libraries), l.by, iso(l.made), Math.max(1, Math.round(l.size / 1024)),
];
/** What a web agency needs: the best address of each file that opens now, without a password. */
export function agencyRows(links: readonly PublicLink[], now = Date.now()): string[][] {
  const best = new Map<string, PublicLink>();
  for (const l of [...links].sort((a, b) => Number(isLasting(b)) - Number(isLasting(a)) || b.opened - a.opened)) if (isOpen(l, now) && !l.password && l.page && !best.has(l.file)) best.set(l.file, l);
  return [...best.values()].map((l) => [l.title, typeText(l.type), formatBytes(l.size), l.page]);
}
export const AGENCY = ['Title', 'Type', 'Size', 'Address'];

/** Salesforce's own limit, from its help. */
export const DAILY = 'All public links of an org together answer up to 50,000 openings and 50 GB in 24 hours. After that, people are told to try later.';
/** Salesforce says a kind of record isn't there when its feature is off, or when a person may not use it. */
export const notThere = (e: unknown): boolean => /INVALID_TYPE|is not supported/i.test(`${(e as { name?: string } | null)?.name ?? ''} ${(e as { message?: string } | null)?.message ?? ''}`);
export const OFF = 'Public links are switched off in this org, or you may not use them. An admin switches them on in Setup, under “Content Deliveries and Public Links”: both “Content Deliveries feature can be enabled for users” and “Public Links can be enabled for users”.';
