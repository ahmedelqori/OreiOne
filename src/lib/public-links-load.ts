// Reads an org's public links and what's around one file. Only the list itself has to work: what another part
// couldn't read is said, and the rest shows.

import { IMAGE } from './cms';
import { loadList, loadTexts } from './cms-load';
import { queryAll, request } from './direct';
import { get, num, quoted, str, type Row } from './loyalty';
import type { Place } from './migration-documents';
import { filled, idList, linksSoql, notThere, ownFields, readGone, readLinks, usesIn, type PublicLink, type Uses } from './public-links';
import { errorText, type Org } from './types';

/** The newest links that are read at first. */
export const FIRST = 2000;
const GONE = 200;

export interface Found {
  links: PublicLink[];
  /** How many links this person can see. More than were read: the rest wasn't asked for yet. */
  total: number;
  /** About how many the org has, with the ones this person can't see. Null: it didn't say. */
  org: number | null;
  /** The libraries' names, by ID. */
  libraries: Map<string, string>;
  /** Null: it couldn't be read. */
  me: { id: string; licence: boolean } | null;
  /** What couldn't be read, and why. */
  missing: string[];
}

const deleted = async (org: Org, soql: string) => ((await request(org, 'GET', `queryAll/?q=${encodeURIComponent(soql)}`)) as { records?: Row[] }).records ?? [];
async function loadGone(org: Org): Promise<PublicLink[]> {
  const rows = await deleted(org, linksSoql('IsDeleted = true', GONE));
  const ids = [...new Set(rows.map((r) => str(r, 'ContentDocumentId')).filter(Boolean))];
  const files = ids.length ? await deleted(org, `SELECT Id, IsDeleted FROM ContentDocument WHERE Id IN (${idList(ids)})`) : [];
  return readGone(rows, new Map(files.map((f) => [str(f, 'Id'), get(f, 'IsDeleted') === true])));
}

export async function loadLinks(org: Org, all: boolean): Promise<Found> {
  const missing: string[] = [];
  const part = <T>(what: string, read: Promise<T>, or: T): Promise<T> => read.catch((e: unknown) => (missing.push(`${what} couldn’t be read. ${errorText(e)}`), or));
  const [rows, gone, libraries, me, count] = await Promise.all([
    queryAll(org, linksSoql('', all ? 0 : FIRST)),
    part('Deleted links', loadGone(org), []),
    part('The names of the libraries', queryAll(org, 'SELECT Id, Name FROM ContentWorkspace'), []),
    part('Your user', queryAll(org, `SELECT Id, UserPermissionsSFContentUser FROM User WHERE Username = ${idList([org.username])}`), []),
    request(org, 'GET', 'limits/recordCount?sObjects=ContentDistribution').then((r) => num(((r as { sObjects?: Row[] } | null)?.sObjects ?? [])[0], 'count'), () => null),
  ]);
  if (gone.length === GONE) missing.push(`Only the newest ${GONE} deleted links show.`);
  const total = all || rows.length < FIRST ? rows.length : num((await request(org, 'GET', `query/?q=${encodeURIComponent('SELECT COUNT() FROM ContentDistribution')}`)) as Row, 'totalSize');
  return {
    links: [...readLinks(rows), ...gone], total, org: count, missing,
    libraries: new Map(libraries.map((l) => [str(l, 'Id'), str(l, 'Name')])),
    me: me[0] ? { id: str(me[0], 'Id'), licence: get(me[0], 'UserPermissionsSFContentUser') === true } : null,
  };
}

export interface Shelf extends Place {
  name: string;
  /** What this person may not do there, as far as the org says it: who's in a library through a group isn't told. */
  caution: string;
}
/** Where a new file can go: the libraries this person sees, then their own files. Throws when public links are switched off. */
export async function loadShelves(org: Org): Promise<Shelf[]> {
  const [[user], libraries, [right]] = await Promise.all([
    queryAll(org, `SELECT Id FROM User WHERE Username = ${idList([org.username])}`),
    // The other type holds a page builder's pictures.
    queryAll(org, "SELECT Id, Name, RootContentFolderId FROM ContentWorkspace WHERE WorkspaceType = 'R' ORDER BY Name").catch((e: unknown): Row[] => {
      if (notThere(e)) return [];
      throw e;
    }),
    queryAll(org, 'SELECT PermissionsDistributeFromPersWksp FROM UserPermissionAccess').catch(() => []),
    queryAll(org, 'SELECT Id FROM ContentDistribution LIMIT 1'),
  ]);
  const me = str(user, 'Id');
  const P = 'ContentWorkspacePermission.Permissions';
  const own = await queryAll(org, `SELECT ContentWorkspaceId, ${P}AddContent, ${P}DeliverContent, ${P}ManageWorkspace FROM ContentWorkspaceMember WHERE MemberId = ${idList([me])}`).catch(() => []);
  const caution = (library: string) => {
    const at = own.find((r) => str(r, 'ContentWorkspaceId') === library);
    // Who manages a library may add files to it, but needs the right to make links all the same: tried in a real org.
    if (at && get(at, `${P}AddContent`) === false && get(at, `${P}ManageWorkspace`) !== true) return 'Your role in this library doesn’t let you add files.';
    return at && get(at, `${P}DeliverContent`) === false ? 'Your role in this library doesn’t include “Deliver Content”, so a file there gets no public link. An admin ticks it in Setup, under “Content Permissions”.' : '';
  };
  return [
    ...libraries.map((l) => ({ library: str(l, 'Id'), root: str(l, 'RootContentFolderId'), me, name: str(l, 'Name'), caution: caution(str(l, 'Id')) })),
    { library: '', root: '', me, name: 'Your own files', caution: right && get(right, 'PermissionsDistributeFromPersWksp') === false ? 'You don’t have the permission “Enable Creation of Content Deliveries for Salesforce Files”, so your own files get no public link.' : '' },
  ];
}

/** One request for each email or page, so only when asked, and then for every file at once. */
export async function loadUses(org: Org, tell: (done: number, of: number) => void, stop: () => boolean): Promise<Uses> {
  const items = (await loadList(org)).items.filter((i) => i.type !== IMAGE);
  const { docs, unread } = await loadTexts(org, items, (_, done) => tell(done, items.length), stop);
  return { ...usesIn(items, docs), read: docs.size, unread: unread.size };
}

export interface OrgFile {
  id: string;
  version: string;
  title: string;
  type: string;
  size: number;
  library: string;
  owner: string;
}
/** Files whose name has these words. Salesforce leaves out what this person only sees on a record. */
export async function findFiles(org: Org, words: string): Promise<OrgFile[]> {
  const rows = await queryAll(org, `SELECT Id, ContentDocumentId, Title, FileExtension, ContentSize, ContentDocument.ParentId, ContentDocument.Owner.Name FROM ContentVersion WHERE IsLatest = true AND Title LIKE '%${quoted(words, true)}%' ORDER BY Title LIMIT 50`);
  return rows.map((r) => ({ id: str(r, 'ContentDocumentId'), version: str(r, 'Id'), title: str(r, 'Title'), type: str(r, 'FileExtension').toLowerCase(), size: num(r, 'ContentSize'), library: str(r, 'ContentDocument.ParentId'), owner: str(r, 'ContentDocument.Owner.Name') }));
}

/** What a new version is sent with again. Salesforce doesn't document whether it copies an org's own fields. */
export async function loadCarried(org: Org, version: string): Promise<{ title: string; description: string; fields: Row }> {
  const names = ownFields(await request(org, 'GET', 'sobjects/ContentVersion/describe'));
  const [row] = await queryAll(org, `SELECT ${['Id', 'Title', 'Description', ...names].join(', ')} FROM ContentVersion WHERE Id = ${idList([version])}`);
  return { title: str(row, 'Title'), description: str(row, 'Description'), fields: filled(row, names) };
}
