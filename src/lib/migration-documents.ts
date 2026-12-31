// The old system's documents, moved into Salesforce Files: which ones can go, what to look at before they're public
// again, and moving one so that another try never makes a second copy. A file's public link becomes its new place,
// and the links in emails follow.

import type { Asset } from './assets';
import { day, endingOf, idList, innerWord, isLasting, linksSoql, makeLink, readLinks, type FileUpload, type PublicLink, type Way } from './public-links';
import { num, str, type Row } from './loyalty';
import { olderThan } from './pardot';
import type { ToneKey } from './orgs';
import { errorText, isSfError } from './types';

/** The most a file in Pardot has. Salesforce takes 2 GB this way, so this is the smaller one. */
export const MOST = 50 * 1024 * 1024;

export const addressOf = (a: Asset): string => (a.detail?.url ?? '').replace(/^http:/i, 'https:');
const pathOf = (url: string) => {
  try {
    return decodeURIComponent(new URL(url).pathname);
  } catch {
    return '';
  }
};
/** What it's called in the org. The end of its address counts first: a name in Pardot can be anything. */
export function namesOf(a: Asset): { title: string; type: string; file: string } {
  const [name, own] = [a.name.trim(), endingOf(a.name)];
  const type = endingOf(pathOf(addressOf(a))) || own;
  const title = (type && own === type ? name.slice(0, -type.length - 1) : name).slice(0, 255);
  // A slash would make Salesforce take what's before it for a folder on this Mac.
  return { title, type, file: `${title.replace(/[\\/:]/g, '-')}${type && `.${type}`}` };
}

const FOR_PAGES = /^(js|mjs|css|map|json|xml|woff2?|ttf|otf|eot|svg|ico|html?|xhtml|php)$/;
/** Why it can't be moved here. Null: it can. */
export function cannot(a: Asset): string | null {
  if (!addressOf(a)) return 'Its address wasn’t read';
  if (FOR_PAGES.test(namesOf(a).type)) return 'Needs a website: pages load it by its address';
  return (a.size ?? 0) > MOST ? 'Over 50 MB' : null;
}

const FEW = 10;
/** Why somebody should look at it before anybody can open it again. `since`: when counting began. */
export function doubts(a: Asset, since = '', now = Date.now()): string[] {
  const word = innerWord(a.name) ?? innerWord(a.folder ?? '');
  const untracked = a.detail?.more?.some(([label, v]) => label === 'Downloads are tracked' && v === 'No');
  const views = untracked || a.atLeast ? null : a.usage?.views;
  const from = day(since) && ` since ${day(since)}`;
  return [
    ...(word ? [`“${word}” in its name or folder`] : []),
    ...(untracked ? ['Pardot doesn’t count its downloads'] : []),
    ...(typeof views === 'number' && views < FEW ? [views ? `Opened ${views === 1 ? 'once' : `${views} times`}${from}` : `Not opened${from}`] : []),
    ...(a.lastUsedAt && olderThan(a.lastUsedAt, 2, now) ? [`Last opened on ${day(a.lastUsedAt)}`] : []),
  ];
}

/** A public link names its org, so one from the sandbox where the move was tried isn't a new place in production. */
export const ofAnotherOrg = (place: string, orgId: string): boolean => {
  const org = /\/sfc\/p\/(\w{12})\//.exec(place)?.[1];
  return !!org && org !== orgId.slice(3, 15);
};
/** The ones whose old address most people have, first. */
export const mostOpened = (list: readonly Asset[]): Asset[] => list.filter((a) => (a.usage?.views ?? 0) > 0).sort((a, b) => b.usage!.views! - a.usage!.views!);
export const hostsOf = (list: readonly Asset[]): string[] => [...new Set(list.map((a) => /^https?:\/\/([^/?#]+)/i.exec(addressOf(a))?.[1]?.toLowerCase() ?? '').filter(Boolean))].sort();

// ---------------------------------------------------------------------------
// Moving one
// ---------------------------------------------------------------------------

export interface Place {
  /** A library's ID. Empty: the person's own files, which have no folders. */
  library: string;
  /** The library's top folder. Empty: it has none. */
  root: string;
  /** The person's user ID. */
  me: string;
}
export interface MoveWay extends Way {
  /** Downloads it and makes the file. Gives the version's ID. */
  upload: (input: Omit<FileUpload, 'confirmed'>) => Promise<string>;
}
export interface Moved {
  /** Its new address. */
  place: string;
  /** `linked`: an earlier try had made the file. `there`: its link too. */
  how: 'new' | 'linked' | 'there';
  /** What there is to know: what was there already, what went less well. */
  note: string;
}
/** The error's name when the file was made and its link wasn't. */
export const NO_LINK = 'NO_LINK';

const cameFrom = (a: Asset) => `Moved from ${addressOf(a)}`;
export const aboutText = (a: Asset): string => `${cameFrom(a)}${a.folder ? `\nFolder there: ${a.folder}` : ''}`.slice(0, 1000);
/** Files with its name and type, wherever this person sees them: an earlier try may have gone to another library. */
export function sameSoql(a: Asset): string {
  const { title, type } = namesOf(a);
  return `SELECT Id, ContentDocumentId, ContentSize, Description, ContentDocument.ParentId, OwnerId FROM ContentVersion WHERE IsLatest = true AND Title = ${idList([title])} AND FileExtension = ${type ? idList([type]) : 'null'} ORDER BY CreatedDate DESC`;
}
const isIn = (r: Row, to: Place) => (to.library ? str(r, 'ContentDocument.ParentId') === to.library : !str(r, 'ContentDocument.ParentId') && str(r, 'OwnerId') === to.me);
/** It says that it came from this address, wherever it is now. Or it's in the place picked and exactly as big: a size read from a list is rounded, so it doesn't do elsewhere. */
export const isSame = (a: Asset, r: Row, to: Place): boolean => str(r, 'Description').split(/\r?\n/).includes(cameFrom(a)) || (isIn(r, to) && a.size !== undefined && num(r, 'ContentSize') === a.size);

export async function moveDocument(a: Asset, to: Place, way: MoveWay): Promise<Moved> {
  const { title, file } = namesOf(a);
  const same = (await way.rows(sameSoql(a))).filter((r) => isSame(a, r, to));
  const here = same.filter((r) => isIn(r, to));
  const links = same.length ? readLinks(await way.rows(linksSoql(`ContentDocumentId IN (${idList(same.map((r) => str(r, 'ContentDocumentId')))})`))) : [];
  const of = (l: PublicLink) => same.find((r) => str(r, 'ContentDocumentId') === l.file)!;
  const inPlace = (l: PublicLink) => here.includes(of(l));
  let link = links.find((l) => isLasting(l) && inPlace(l)) ?? links.find(isLasting);
  // Somebody may have put it away on purpose, so it isn't fetched back from there, and a second one isn't made either.
  if (!link && !here.length && same[0]) throw { kind: 'invalid', name: null, message: `It’s in ${await whereIs(same[0], to, way)} since an earlier try, without a link that lasts. Pick that place, or delete the file there first.` };
  const how = link ? 'there' : here.length ? 'linked' : 'new';
  const away = !!link && !inPlace(link);
  const notes = [];
  if (link) notes.push(away ? `It’s in ${await whereIs(of(link), to, way)} since an earlier try, with a public link. Nothing new was made.` : 'With a public link already, so nothing new was made.');
  else if (here.length) notes.push(links.some(inPlace) ? 'The file was there. Its link ends, asks for a password or stays on one version, so it has a second one now.' : 'The file was there already. Only its link was missing.');
  if (!link) {
    const version = here[0] ? str(here[0], 'Id') : await way.upload({ address: addressOf(a), path: null, document: null, library: to.library || null, title, fileName: file, description: aboutText(a), fields: {} });
    link = await openToAll(way, version, title);
  }
  if (!away) await intoFolder(a, link.file, to, way).catch((e: unknown) => notes.push(`It isn’t in its folder: ${reason(e)}`));
  return { place: link.page, how, note: notes.join(' ') };
}

/** Salesforce leaves the full stop out, and more text follows. */
const reason = (e: unknown) => errorText(e).trim().replace(/([^.!?])$/, '$1.');
async function whereIs(r: Row, to: Place, way: Way): Promise<string> {
  const library = str(r, 'ContentDocument.ParentId');
  if (!library) return str(r, 'OwnerId') === to.me ? 'your own files' : 'somebody’s own files';
  const [l] = await way.rows(`SELECT Name FROM ContentWorkspace WHERE Id = ${idList([library])}`);
  return l ? `the library “${str(l, 'Name')}”` : 'a library you can’t open';
}

async function openToAll(way: Way, version: string, title: string): Promise<PublicLink> {
  try {
    const link = await makeLink(way, version, title);
    if (link.password) throw { kind: 'command', name: null, message: 'This org puts a password on each link, so nobody could open it from an email.' };
    return link;
  } catch (e) {
    if (isSfError(e) && e.kind === 'cancelled') throw e;
    throw { kind: 'command', name: NO_LINK, message: `The file is in the org, without a public link. ${reason(e)} Another try makes only the link.` };
  }
}

/** The old account's folder, as one folder of the library: the last part of its path. A file somebody put elsewhere stays there. */
async function intoFolder(a: Asset, file: string, to: Place, way: Way): Promise<void> {
  const name = (a.folder ?? '').split('/').map((x) => x.trim()).filter(Boolean).at(-1);
  if (!to.root || !name) return;
  const [at] = await way.rows(`SELECT Id, ParentContentFolderId FROM ContentFolderMember WHERE ChildRecordId = ${idList([file])}`);
  if (!at) throw new Error('The org doesn’t say where in the library it is.');
  if (str(at, 'ParentContentFolderId') !== to.root) return;
  const [known] = await way.rows(`SELECT Id FROM ContentFolder WHERE ParentContentFolderId = ${idList([to.root])} AND Name = ${idList([name])}`);
  const folder = known ? str(known, 'Id') : str((await way.send('POST', 'sobjects/ContentFolder', { Name: name, ParentContentFolderId: to.root })) as Row, 'id');
  await way.send('PATCH', `sobjects/ContentFolderMember/${str(at, 'Id')}`, { ParentContentFolderId: folder });
}

// ---------------------------------------------------------------------------
// Moving many
// ---------------------------------------------------------------------------

/** How a file ended, and why. */
export interface End {
  how: Moved['how'] | 'half' | 'failed' | 'waiting';
  why: string;
}
export const ENDS: Record<End['how'], { label: string; tone: ToneKey; many: string }> = {
  new: { label: 'Moved', tone: 'green', many: 'moved' },
  linked: { label: 'Link made', tone: 'green', many: 'there already and got only a link' },
  there: { label: 'Was there', tone: 'green', many: 'there already, with a link: nothing new was made' },
  half: { label: 'No link yet', tone: 'red', many: 'in the org without a link' },
  failed: { label: 'Not moved', tone: 'red', many: 'not moved' },
  waiting: { label: 'Not started', tone: 'gray', many: 'not started' },
};
/** “3 moved. 1 not moved.” */
export const sayEnds = (ends: readonly End[]): string =>
  (Object.keys(ENDS) as End['how'][]).map((how) => [ends.filter((e) => e.how === how).length, ENDS[how].many] as const).filter(([n]) => n).map(([n, many]) => `${n.toLocaleString()} ${many}.`).join(' ');

/** The one being moved. Leaving the page doesn't stop it, so the next run waits for it: both together would make it twice. */
let last: Promise<unknown> = Promise.resolve();
function alone<T>(job: () => Promise<T>): Promise<T> {
  const mine = last.then(job);
  last = mine.catch(() => null);
  return mine;
}

/**
 * One after the other. `tell` hears when one starts, and how it ended with its new address. A stop waits for the one
 * that's under way. An error stays with its file, unless the next ones would get it too. Gives why it stopped by itself.
 */
export async function moveAll(list: readonly Asset[], to: Place, way: MoveWay, tell: (a: Asset, end: End | null, place?: string) => void, stop: () => boolean): Promise<string> {
  const left = [...list];
  let [why, refused] = ['', ''];
  while (left.length && !why && !stop()) {
    const a = left[0]!;
    tell(a, null);
    try {
      const { how, note, place } = await alone(() => moveDocument(a, to, way));
      tell(a, { how, why: note }, place);
      refused = '';
    } catch (e) {
      // The question about production was answered with no.
      if (isSfError(e) && e.kind === 'cancelled') return '';
      // Only what the org itself refuses has a code: a file that doesn't load says nothing about the next one.
      const code = (isSfError(e) && e.kind === 'command' && e.name) || '';
      tell(a, { how: code === NO_LINK ? 'half' : 'failed', why: errorText(e) });
      if (left.length > 1 && code === NO_LINK) why = 'It stopped there, so that no more files end up without a link.';
      else if (left.length > 1 && code && code === refused) why = 'It stopped there: the org refused two in a row for the same reason.';
      refused = code;
    }
    left.shift();
  }
  for (const a of left) tell(a, { how: 'waiting', why: '' });
  return why;
}
