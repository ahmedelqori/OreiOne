// Files and their public links in the browser preview: made-up Acme documents, with each thing that stands out at
// least once. `links=off` in the address is an org where they're switched off. What's changed lasts until a reload.

import type { Backend } from './backend';
import type { Row } from './loyalty';
import type { FileUpload } from './public-links';

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const id = (prefix: string, n: number) => `${prefix}5j0000000${String(n).padStart(3, '0')}AAA`;
const MB = 1024 * 1024;
const ME = id('005', 1);
const BROCHURES = id('058', 1);
const SALES = id('058', 2);

interface Version {
  id: string;
  size: number;
  type: string;
  made: string;
  by: string;
  why: string;
}
interface File {
  id: string;
  title: string;
  library: string | null;
  owner: string;
  ownerOff: boolean;
  about: string;
  folder: string;
  gone: boolean;
  /** Newest first. */
  versions: Version[];
}
interface Link {
  id: string;
  file: File;
  version: Version;
  made: string;
  by: string;
  opened: number;
  last: string | null;
  ends: string | null;
  password: boolean;
  follows: boolean;
}
interface World {
  host: string;
  files: File[];
  links: Link[];
  folders: { id: string; name: string; parent: string }[];
  n: number;
}

const keyFor = (n: number) => `Acm3${String(n).padStart(3, '0')}kLmN0pQrStUvWxYz.BcDfGhJ_2468uVwXyZaBcDe`.slice(0, 43);
const orgOf = (host: string) => (host.includes('uat') ? '7a00000UatXY' : '5j00000A1cmE');
const pageOf = (host: string, n: number) => `https://${host}.my.salesforce.com/sfc/p/${orgOf(host)}/a/5j000000L${String(n).padStart(3, '0')}/${keyFor(n)}`;
/** The file's own address: it names a version, so it's another one after each change. */
const directOf = (host: string, n: number, version: string) => `https://${host}.file.force.com/sfc/dist/version/download/?oid=00D${orgOf(host)}&ids=${version}&d=%2Fa%2F5j000000L${String(n).padStart(3, '0')}%2F${keyFor(n)}&asPdf=false`;
/** The address of the brochure's link, for the sample email that has it. */
export const brochurePage = (host: string) => pageOf(host, 1);
/** The brochure itself, as copied before it was replaced. It opens nothing any more. */
export const brochureBefore = (host: string) => directOf(host, 1, id('068', 2));
/** A file that the sample move has put into the sandbox already. */
export const MOVED = pageOf('acme--uat.sandbox', 3);

function sample(host: string): World {
  const w: World = { host, files: [], links: [], folders: [], n: 0 };
  const file = (title: string, type: string, mb: number, days: number, more: Partial<File> & { older?: [mb: number, days: number, why: string][] } = {}): File => {
    const { older = [], ...rest } = more;
    const versions = [[mb, days, older.length ? 'New prices' : ''] as [number, number, string], ...older].map(([size, d, why], i): Version => ({ id: id('068', w.files.length * 10 + i + 1), size: Math.round(size * MB), type, made: ago(d), by: i % 2 ? 'Lee Haddad' : 'Priya Nair', why }));
    const f: File = { id: id('069', w.files.length + 1), title, library: BROCHURES, owner: 'Priya Nair', ownerOff: false, about: '', folder: id('07H', 1), gone: false, versions, ...rest };
    w.files.push(f);
    return f;
  };
  const link = (f: File, days: number, opened: number, more: Partial<Link> = {}) => {
    const n = ++w.n;
    w.links.push({ id: id('05D', n), file: f, version: f.versions.at(-1)!, made: ago(days), by: 'Priya Nair', opened, last: opened ? ago(Math.min(days, 2)) : null, ends: null, password: false, follows: true, ...more });
  };
  const brochure = file('Birch Court brochure', 'pdf', 4.2, 12, { older: [[4.1, 90, 'Garden pictures'], [3.9, 200, ''], [3.6, 400, '']] });
  link(brochure, 400, 1240);
  link(brochure, 190, 318, { version: brochure.versions[2], follows: false, by: 'Lee Haddad' });
  link(file('Harbour View brochure', 'pdf', 6.1, 40, { about: 'Moved from https://go.acme.example/l/1/2024/harbour-view.pdf' }), 40, 412);
  link(file('Price list 2025', 'xlsx', 0.3, 380, { library: SALES }), 380, 3);
  link(file('Rental contract DRAFT v2', 'docx', 0.1, 210, { library: null, owner: 'Lee Haddad' }), 210, 0, { by: 'Lee Haddad' });
  link(file('Open days map', 'png', 0.8, 70), 70, 96, { ends: ago(20) });
  link(file('Spring offer terms', 'pdf', 0.4, 30), 30, 57, { ends: ago(-12) });
  link(file('Floor plans Birch Court', 'zip', 38, 120, { library: SALES }), 120, 22, { password: true });
  link(file('Show flat film', 'mp4', 48, 300, { library: null, owner: 'Robin Vale', ownerOff: true }), 300, 640, { by: 'Robin Vale' });
  link(file('Trade fair flyer 2021', 'pdf', 1.2, 1500), 1500, 0);
  link(file('Warranty guide: everything a buyer needs to know about heating, windows, doors and the garden in the first two years', 'pdf', 2.2, 60), 60, 71);
  link(file('Autumn flyer', 'pdf', 0.9, 95, { gone: true }), 95, 130);
  file('House rules', 'pdf', 0.2, 20);
  // An earlier try of the move got this one across.
  link(file('Warranty guide', 'pdf', 1_150_000 / MB, 1, { about: 'Moved from https://go.acme.example/l/1/2023/warranty.pdf\nFolder there: Website/Guides' }), 1, 0, { by: 'You' });
  w.folders.push({ id: id('07H', 3), name: 'Guides', parent: id('07H', 1) });
  return w;
}

const worlds = new Map<string, World>();
function worldOf(username: string): World {
  let w = worlds.get(username);
  if (!w) worlds.set(username, (w = /example$|\.uat$/.test(username) && !username.startsWith('devhub') ? sample(username.endsWith('.uat') ? 'acme--uat.sandbox' : 'acme') : { host: 'acme-empty', files: [], links: [], folders: [], n: 0 }));
  return w;
}
const off = () => new URLSearchParams(typeof location === 'undefined' ? '' : location.search).get('links') === 'off';

const versionRow = (f: File, v: Version): Row => ({
  Id: v.id, ContentDocumentId: f.id, Title: f.title, FileExtension: v.type, ContentSize: v.size, VersionNumber: String(f.versions.length - f.versions.indexOf(v)), CreatedDate: v.made, CreatedBy: { Name: v.by }, ReasonForChange: v.why || null, Description: f.about || null, IsLatest: v === f.versions[0], OwnerId: f.owner === 'You' ? ME : id('005', 2), Brand__c: 'Birch Court', Language__c: null,
  ContentDocument: { Title: f.title, FileExtension: f.versions[0]!.type, ContentSize: f.versions[0]!.size, LatestPublishedVersionId: f.versions[0]!.id, LatestPublishedVersion: { VersionNumber: String(f.versions.length) }, ParentId: f.library, Owner: { Name: f.owner, IsActive: !f.ownerOff } },
});
const linkRow = (w: World, l: Link): Row => ({
  Id: l.id, Name: l.file.title, ContentDocumentId: l.file.id, ContentVersion: versionRow(l.file, l.version), CreatedById: l.by === 'You' ? ME : id('005', 2), CreatedBy: { Name: l.by }, CreatedDate: l.made, ViewCount: l.opened || null, LastViewDate: l.last, ExpiryDate: l.ends, PreferencesExpires: !!l.ends,
  PreferencesPasswordRequired: l.password, PreferencesLinkLatestVersion: l.follows, DistributionPublicUrl: pageOf(w.host, Number(l.id.slice(12, 15))),
  ContentDownloadUrl: directOf(w.host, Number(l.id.slice(12, 15)), (l.follows ? l.file.versions[0]! : l.version).id),
});

/** What the org says about files and links, or null: the other samples know. */
export function mockPublicLinks(username: string, method: string, url: URL, body: string): { status: number; json: unknown } | null {
  const at = url.pathname.replace(/^\/services\/data\/v[\d.]+\//, '');
  const q = url.searchParams.get('q') ?? '';
  const w = worldOf(username);
  const rows = (records: Row[]) => ({ status: 200, json: { records, done: true, totalSize: records.length } });
  const refuse = (errorCode: string, message: string) => ({ status: 400, json: [{ errorCode, message }] });
  const named = (part: string) => [...(new RegExp(`${part}\\s*(?:=|IN|LIKE)\\s*\\(?((?:'(?:[^'\\\\]|\\\\.)*'(?:, )?)+)`).exec(q)?.[1] ?? '').matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]!.replace(/\\(.)/g, '$1'));
  const from = / FROM (Content\w+|User)\b/.exec(q)?.[1];
  if (method === 'GET') {
    if (from?.startsWith('ContentDistribution') && off()) return refuse('INVALID_TYPE', 'sObject type ‘ContentDistribution’ is not supported.');
    if (from === 'ContentDistribution') {
      const gone = /IsDeleted = true/.test(q);
      const [one, files] = [named(' Id'), named('ContentDocumentId')];
      const list = w.links.filter((l) => l.file.gone === gone && (!one.length || one.includes(l.id)) && (!files.length || files.includes(l.file.id)));
      return rows(list.sort((a, b) => b.made.localeCompare(a.made)).map((l) => linkRow(w, l)));
    }
    if (from === 'ContentDistributionView') {
      const links = w.links.filter((l) => l.file.id === named('ContentDocumentId')[0]);
      return rows(links.flatMap((l) => ([[false, false, 0.6], [true, false, 0.18], [false, true, 0.04]] as const).map(([IsDownload, IsInternal, share]) => ({ DistributionId: l.id, IsDownload, IsInternal, n: Math.round(l.opened * share), newest: l.last }))).filter((r) => r.n));
    }
    if (from === 'ContentDocument') return rows(w.files.filter((f) => named('Id').includes(f.id)).map((f) => ({ Id: f.id, IsDeleted: f.gone })));
    if (from === 'ContentVersion') {
      const [file] = named('ContentDocumentId');
      const [version] = named(' Id');
      const [like] = named('Title');
      if (file) return rows(w.files.filter((f) => f.id === file).flatMap((f) => f.versions.map((v) => versionRow(f, v))));
      if (version) return rows(w.files.flatMap((f) => f.versions.filter((v) => v.id === version).map((v) => versionRow(f, v))));
      const words = like!.replace(/^%|%$/g, '').toLowerCase();
      const same = /Title = /.test(q);
      return rows(w.files.filter((f) => !f.gone && (same ? f.title.toLowerCase() === words && f.versions[0]!.type === named('FileExtension')[0] : f.title.toLowerCase().includes(words))).map((f) => versionRow(f, f.versions[0]!)));
    }
    if (from === 'ContentDocumentLink') {
      const f = w.files.find((x) => x.id === named('ContentDocumentId')[0]);
      return rows(!f ? [] : [{ Id: '06A1', LinkedEntityId: f.library ?? ME, LinkedEntity: f.library ? { Name: f.library === SALES ? 'Sales documents' : 'Brochures', Type: '058' } : { Name: f.owner, Type: 'User' }, ShareType: 'I' }, ...(f.title.startsWith('Birch') ? [{ Id: '06A2', LinkedEntityId: '7015g000000AcmBAAQ', LinkedEntity: { Name: 'Birch Court', Type: 'Campaign' }, ShareType: 'V' }, { Id: '06A3', LinkedEntityId: '00D5j00000A1cmEEAR', LinkedEntity: { Name: 'Acme', Type: '00D' }, ShareType: 'V' }] : [])]);
    }
    if (from === 'ContentWorkspaceMember') return rows([{ ContentWorkspaceId: BROCHURES, ContentWorkspacePermission: { PermissionsAddContent: true, PermissionsDeliverContent: true, PermissionsManageWorkspace: false } }, { ContentWorkspaceId: SALES, ContentWorkspacePermission: { PermissionsAddContent: false, PermissionsDeliverContent: false, PermissionsManageWorkspace: true } }]);
    if (/PermissionsDistributeFromPersWksp/.test(q)) return rows([{ PermissionsDistributeFromPersWksp: true }]);
    if (from === 'ContentWorkspace') return rows(!w.files.length ? [] : [{ Id: BROCHURES, Name: 'Brochures', RootContentFolderId: id('07H', 1), WorkspaceType: 'R' }, { Id: SALES, Name: 'Sales documents', RootContentFolderId: id('07H', 2), WorkspaceType: 'R' }, { Id: id('058', 3), Name: 'Asset library', RootContentFolderId: null, WorkspaceType: 'B' }].filter((l) => (l.WorkspaceType === 'R' || !q.includes("'R'")) && (!named(' Id').length || named(' Id').includes(l.Id))));
    if (from === 'ContentFolder') return rows(w.folders.filter((f) => f.parent === named('ParentContentFolderId')[0] && f.name === named('Name')[0]).map((f) => ({ Id: f.id })));
    if (from === 'ContentFolderMember') return rows(w.files.filter((f) => f.id === named('ChildRecordId')[0] && f.library).map((f) => ({ Id: `07I${f.id.slice(3)}`, ParentContentFolderId: f.folder })));
    if (from === 'User' && /UserPermissionsSFContentUser/.test(q)) return rows([{ Id: ME, UserPermissionsSFContentUser: username.endsWith('.uat') }]);
    if (at === 'limits/recordCount' && url.searchParams.get('sObjects') === 'ContentDistribution') return { status: 200, json: { sObjects: w.links.length ? [{ name: 'ContentDistribution', count: w.links.length + 5 }] : [] } };
    if (at === 'sobjects/ContentVersion/describe') return { status: 200, json: { fields: [{ name: 'Title', custom: false, createable: true }, { name: 'Brand__c', custom: true, createable: true }, { name: 'Language__c', custom: true, createable: true }, { name: 'Age__c', custom: true, createable: false }] } };
    return null;
  }
  const [, kind, one] = /^sobjects\/(ContentDistribution|ContentFolder|ContentFolderMember)(?:\/(\w+))?$/.exec(at) ?? [];
  if (!kind) return null;
  const sent = body ? (JSON.parse(body) as Row) : {};
  if (kind === 'ContentFolder') {
    w.folders.push({ id: id('07H', w.folders.length + 10), name: String(sent.Name), parent: String(sent.ParentContentFolderId) });
    return { status: 201, json: { id: w.folders.at(-1)!.id, success: true } };
  }
  if (kind === 'ContentFolderMember') {
    const f = w.files.find((x) => x.id.slice(3) === one!.slice(3));
    if (f) f.folder = String(sent.ParentContentFolderId);
    return { status: 204, json: null };
  }
  if (method === 'POST') {
    const f = w.files.find((x) => x.versions.some((v) => v.id === sent.ContentVersionId));
    if (!f) return refuse('INSUFFICIENT_ACCESS_ON_CROSS_REFERENCE_ENTITY', 'insufficient access rights on cross-reference id');
    if (f.library === SALES) return refuse('INSUFFICIENT_ACCESS_ON_CROSS_REFERENCE_ENTITY', 'insufficient access rights on cross-reference id');
    const n = ++w.n;
    w.links.push({ id: id('05D', n), file: f, version: f.versions.find((v) => v.id === sent.ContentVersionId)!, made: new Date().toISOString(), by: 'You', opened: 0, last: null, ends: sent.PreferencesExpires ? String(sent.ExpiryDate) : null, password: false, follows: sent.PreferencesLinkLatestVersion === true });
    return { status: 201, json: { id: id('05D', n), success: true } };
  }
  const l = w.links.find((x) => x.id === one);
  if (!l) return { status: 404, json: [{ errorCode: 'NOT_FOUND', message: 'The requested resource does not exist' }] };
  if (method === 'DELETE') w.links.splice(w.links.indexOf(l), 1);
  if ('PreferencesExpires' in sent) l.ends = sent.PreferencesExpires ? String(sent.ExpiryDate) : null;
  if ('PreferencesLinkLatestVersion' in sent) l.follows = sent.PreferencesLinkLatestVersion === true;
  return { status: 204, json: null };
}

let picks = 0;
/** Two files to choose from in turn: a newer brochure, and a Word file. */
export const mockFilePick: Backend['orgFilePick'] = async () =>
  picks++ % 2 ? { path: '/Users/you/Desktop/Brochure text.docx', name: 'Brochure text.docx', size: 220_000 } : { path: '/Users/you/Desktop/Birch Court brochure 2027.pdf', name: 'Birch Court brochure 2027.pdf', size: 4_730_000 };

export function mockFileUpload(username: string, input: FileUpload): string {
  const stop = (message: string): never => {
    throw { kind: 'invalid', name: null, message };
  };
  if (input.address?.includes('floor-plans')) stop('This address gives a web page, not the file. The file may be deleted there, or only for people who sign in.');
  if (input.address?.includes('gone')) stop('Nothing is at this address any more (404).');
  const w = worldOf(username);
  const type = input.fileName.split('.').at(-1)!.toLowerCase();
  const size = input.address ? { brochure: 4_210_000, terms: 180_000, price: 320_000 }[/brochure|terms|price/.exec(input.address)?.[0] ?? ''] ?? 900_000 : input.fileName.endsWith('docx') ? 220_000 : 4_730_000;
  const v: Version = { id: id('068', 500 + w.files.reduce((n, f) => n + f.versions.length, 0)), size, type, made: new Date().toISOString(), by: 'You', why: '' };
  const f = w.files.find((x) => x.id === input.document);
  if (f) {
    f.versions.unshift(v);
    f.title = input.title;
  } else w.files.push({ id: id('069', w.files.length + 1), title: input.title, library: input.library, owner: 'You', ownerOff: false, about: input.description, folder: input.library === SALES ? id('07H', 2) : id('07H', 1), gone: false, versions: [v] });
  return v.id;
}
