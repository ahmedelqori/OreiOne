import { describe, expect, it } from 'vitest';
import type { Doc, Item } from './cms';
import type { Row } from './loyalty';
import { agencyRows, cautions, COLUMNS, endingOf, flagsOf, innerWord, isLasting, keyOf, keysIn, linksSoql, makeLink, notThere, ownFields, ownIn, ownUses, perFile, readGone, readLinks, readOpens, readShares, rowOf, sayFlag, usesIn, type PublicLink, type Way } from './public-links';

const NOW = Date.parse('2026-12-28T12:00:00Z');
const KEY = 'abcDEF123_456.ghiJKL789mnoPQR012stuVWX345yz';
const PAGE = `https://acme.my.salesforce.com/sfc/p/5j00000A1cmE/a/5j000000L001/${KEY}`;
const DIRECT = `https://acme.file.force.com/sfc/dist/version/download/?oid=00D5j00000A1cmE&ids=0685j00000Ver1AAA&d=%2Fa%2F5j000000L001%2F${KEY}&asPdf=false`;

const row = (more: Row = {}, file: Row = {}): Row => ({
  Id: '05D1', Name: 'Brochure', ContentDocumentId: '0691', CreatedBy: { Name: 'Priya Nair' }, CreatedById: '0051', CreatedDate: '2026-06-01T10:00:00.000+0000', ViewCount: null, LastViewDate: null, ExpiryDate: null, PreferencesExpires: false, PreferencesPasswordRequired: false, PreferencesLinkLatestVersion: true, DistributionPublicUrl: PAGE, ContentDownloadUrl: DIRECT,
  ContentVersion: { Title: 'Brochure 2025', FileExtension: 'pdf', ContentSize: 1000, VersionNumber: '2', ContentDocument: { Title: 'Brochure 2027', FileExtension: 'PDF', ContentSize: 2048, LatestPublishedVersionId: '0685', LatestPublishedVersion: { VersionNumber: '5' }, ParentId: '0581', Owner: { Name: 'Robin Vale', IsActive: true }, ...file } },
  ...more,
});
const link = (more: Partial<PublicLink> = {}): PublicLink => ({ ...readLinks([row()])[0]!, ...more });

describe('reading links', () => {
  it('shows what people get: the newest version, or the one it stays on', () => {
    expect(readLinks([row()])[0]).toMatchObject({ title: 'Brochure 2027', type: 'pdf', size: 2048, number: 2, newest: 5, opened: 0, ends: '', ownerOff: false, library: '0581' });
    expect(readLinks([row({ PreferencesLinkLatestVersion: false })])[0]).toMatchObject({ title: 'Brochure 2025', size: 1000, follows: false });
  });
  it('takes an end date only when it counts', () => {
    expect(readLinks([row({ ExpiryDate: '2026-01-01T00:00:00Z' })])[0]!.ends).toBe('');
    expect(readLinks([row({ ExpiryDate: '2026-01-01T00:00:00Z', PreferencesExpires: true })])[0]!.ends).toBe('2026-01-01T00:00:00Z');
  });
  it('says what became of a deleted one', () => {
    const rows = ['a', 'b', 'c'].map((ContentDocumentId) => row({ ContentDocumentId, ContentVersion: null }));
    const gone = readGone(rows, new Map([['a', true], ['b', false]]));
    expect(gone.map((l) => l.gone)).toEqual(['bin', 'link', 'file']);
    expect(gone[0]!.title).toBe('Brochure');
    expect(flagsOf({ ...gone[0]!, password: true }, new Map(), null, NOW)).toEqual(['gone']);
  });
});

describe('what stands out', () => {
  const flags = (more: Partial<PublicLink>, many = 1) => flagsOf(link(more), new Map([['0691', many]]), null, NOW);
  it('leaves an ordinary link alone', () => {
    expect(flags({ opened: 3 })).toEqual([]);
    expect(flags({ opened: 0, made: '2026-12-20T00:00:00Z' })).toEqual([]);
    expect(flags({ opened: 3, ends: '2027-06-01T00:00:00Z' })).toEqual([]);
  });
  it('finds each thing', () => {
    expect(flags({})).toEqual(['unused']);
    expect(flags({ ends: '2027-01-10T00:00:00Z' })).toEqual(['soon']);
    expect(flags({ ends: '2026-12-28T11:59:00Z' })).toEqual(['ended']);
    expect(flags({ opened: 1, follows: false, password: true, ownerOff: true }, 2)).toEqual(['pinned', 'several', 'owner', 'password']);
    expect(flags({ opened: 1, title: 'Price list 2025' })).toEqual(['words']);
  });
  it('counts the links of a file without the deleted ones', () => {
    expect(perFile([link(), link({ id: '2' }), link({ id: '3', gone: 'link' })]).get('0691')).toBe(2);
  });
  it('knows internal words, not parts of words', () => {
    expect(['Price_List_2025', 'PriceList', 'Contrat de location', 'grille-TARIFS', 'offre CONFIDENTIELLE', 'Draft2'].map(innerWord)).toEqual(['price', 'price', 'contrat', 'tarifs', 'confidentielle', 'draft']);
    expect(['Priceless homes', 'International guide', 'Contractor map', 'Brochure'].map(innerWord)).toEqual([null, null, null, null]);
  });
  it('says which version people get', () => {
    expect(sayFlag('pinned', link({ follows: false }))).toBe('It stays on version 2. The newest is 5, and people who have this address don’t get it.');
    expect(sayFlag('pinned', link({ follows: false, newest: 2 }))).toContain('won’t see it');
  });
});

describe('where an address is used', () => {
  it('finds the key in both addresses, also written into code', () => {
    expect(keysIn(PAGE)).toEqual([KEY.slice(0, 40)]);
    expect(keysIn(DIRECT.replace(/&/g, '&amp;'))).toEqual(keysIn(PAGE));
    expect(keysIn(`Read it at ${PAGE}. Thank you.`)).toEqual(keysIn(PAGE));
    expect(keysIn('https://www.acme.example/a/homes/birch-court')).toEqual([]);
    expect(keyOf({ page: '', direct: DIRECT })).toBe(keyOf({ page: PAGE, direct: '' }));
    expect(keyOf({ page: '', direct: '' })).toBe('');
  });
  it('gives each address its emails', () => {
    const items = ['1', '2', '3'].map((id) => ({ id, name: `Email ${id}` }) as Item);
    const doc = (body: Row) => ({ body }) as unknown as Doc;
    const { by, own } = usesIn(items, new Map([['1', doc({ rawHtml: `<a href="${PAGE}">Brochure</a>` })], ['2', doc({ block: { children: [{ attributes: { uri: DIRECT } }] } })]]));
    expect(by.get(keyOf(link()))?.map((i) => i.id)).toEqual(['1', '2']);
    expect(own.get(keyOf(link()))).toEqual([{ item: items[1], version: '0685j00000Ver1A' }]);
  });
  it('finds the emails in which an address opens nothing', () => {
    const items = ['page', 'now', 'old'].map((id) => ({ id, name: id }) as Item);
    const doc = (url: string) => ({ body: { rawHtml: `<a href="${url.replace(/&/g, '&amp;')}">Brochure</a>` } }) as unknown as Doc;
    const before = DIRECT.replace('Ver1', 'Ver0');
    expect(ownIn(`Take ${before}, please`)).toEqual([{ key: KEY.slice(0, 40), version: '0685j00000Ver0A' }]);
    const uses = { ...usesIn(items, new Map([['page', doc(PAGE)], ['now', doc(DIRECT)], ['old', doc(before)]])), read: 3, unread: 0 };
    const l = link({ opened: 3 });
    expect(ownUses(l, uses)).toEqual({ now: [items[1]], old: [items[2]] });
    const flags = (x: PublicLink) => flagsOf(x, new Map(), uses, NOW);
    expect(flags(l)).toEqual(['broken']);
    // Before the emails were read, and when Salesforce keeps the file's own address to itself, nothing is claimed.
    expect(flagsOf(l, new Map(), null, NOW)).toEqual([]);
    expect(flags({ ...l, direct: '' })).toEqual([]);
    // Once it's over, every address of it is dead.
    expect(flags({ ...l, ends: '2026-12-01T00:00:00Z' })).toEqual(['broken', 'ended']);
    expect(flags({ ...l, gone: 'link' })).toEqual(['broken', 'gone']);
  });
});

describe('making one', () => {
  const way = (read: Row): Way & { sent: Row[] } => {
    const sent: Row[] = [];
    return { sent, rows: async () => [read], send: async (_m, _p, body) => (sent.push(body), { id: '05D1' }) };
  };
  it('is for everybody, follows new versions and has no password', async () => {
    const w = way(row());
    expect((await makeLink(w, '0685', 'B'.repeat(200))).page).toBe(PAGE);
    expect(w.sent[0]).toMatchObject({ ContentVersionId: '0685', PreferencesLinkLatestVersion: true, PreferencesAllowOriginalDownload: true, PreferencesPasswordRequired: false, PreferencesExpires: false, ExpiryDate: null });
    expect(String(w.sent[0]!.Name)).toHaveLength(100);
  });
  it('doesn’t pretend when Salesforce keeps the address to itself', async () => {
    await expect(makeLink(way(row({ DistributionPublicUrl: null })), '0685', 'B')).rejects.toMatchObject({ message: expect.stringContaining('doesn’t say its address') });
  });
  it('says which right is missing', async () => {
    const no: Way = { rows: async () => [], send: async () => { throw { kind: 'command', name: 'INSUFFICIENT_ACCESS_ON_CROSS_REFERENCE_ENTITY', message: 'insufficient access rights on cross-reference id' }; } };
    await expect(makeLink(no, '0685', 'B')).rejects.toMatchObject({ kind: 'command', message: expect.stringContaining('“Deliver Content”') });
  });
  it('knows when links are switched off', () => {
    expect(notThere({ kind: 'command', name: 'INVALID_TYPE', message: 'sObject type ‘ContentDistribution’ is not supported.' })).toBe(true);
    expect(notThere({ kind: 'command', name: 'INSUFFICIENT_ACCESS', message: 'No.' })).toBe(false);
  });
});

describe('replacing a file', () => {
  const now = (name: string, size = 5) => ({ path: `/x/${name}`, name, size });
  it('warns about another type, a link that stays behind and the same file again', () => {
    expect(cautions({ type: 'pdf', size: 9 }, now('New.PDF'), [link()])).toEqual([]);
    expect(cautions({ type: 'pdf', size: 9 }, now('New.docx'), [])[0]).toContain('It was PDF and becomes DOCX');
    expect(cautions({ type: 'pdf', size: 9 }, now('New.pdf'), [link(), link({ follows: false }), link({ follows: false, gone: 'link' })])).toEqual([expect.stringContaining('One link stays on an older version')]);
    expect(cautions({ type: 'pdf', size: 5 }, now('New.pdf'), [])[0]).toContain('exactly as big');
  });
  it('takes an ending from a name, not a number', () => {
    expect(['a.PDF', 'Brochure v1.2', '.env', 'film.mp4', 'none', 'archive.tar.gz '].map(endingOf)).toEqual(['pdf', '', '', 'mp4', '', 'gz']);
  });
  it('sends the org’s own fields again, not the calculated ones', () => {
    expect(ownFields({ fields: [{ name: 'Title', createable: true, custom: false }, { name: 'Brand__c', createable: true, custom: true }, { name: 'Age__c', createable: false, custom: true }, { name: 'RecordTypeId', createable: true, custom: false }] })).toEqual(['Brand__c', 'RecordTypeId']);
  });
});

describe('lists to take along', () => {
  it('has a cell for each column', () => {
    expect(rowOf(link(), ['unused'], new Map([['0581', 'Brochures']]))).toEqual(['Brochure 2027', 'PDF', 'Never opened', 0, '', 'No end', 'Brochures', 'Priya Nair', '2026-06-01', 2]);
    expect(rowOf(link(), [], new Map())).toHaveLength(COLUMNS.length);
  });
  it('gives an agency one address for each file that opens', () => {
    const list = [link({ id: '1', follows: false, opened: 900, page: 'https://a/old' }), link({ id: '2', opened: 1 }), link({ id: '3', file: 'x', password: true }), link({ id: '4', file: 'y', ends: '2026-01-01T00:00:00Z' }), link({ id: '5', file: 'z', gone: 'bin' })];
    expect(agencyRows(list, NOW)).toEqual([['Brochure 2027', 'PDF', '2.0 KB', PAGE]]);
  });
  it('counts looks and downloads apart', () => {
    const o = readOpens([{ DistributionId: 'a', IsDownload: false, IsInternal: false, n: 4 }, { DistributionId: 'a', IsDownload: true, IsInternal: true, n: 2 }]);
    expect(o.get('a')).toEqual({ looked: 4, downloaded: 2, own: 2 });
  });
  it('names who has the file', () => {
    expect(readShares([{ Id: '1', LinkedEntityId: '00D1', LinkedEntity: { Name: 'Acme', Type: '00D' }, ShareType: 'V' }, { Id: '2', LinkedEntity: { Name: 'Brochures', Type: '058' }, ShareType: 'I' }]).map((s) => [s.name, s.what])).toEqual([['Everybody in the org', 'The org'], ['Brochures', 'Library']]);
  });
  it('asks for all of them, or the newest', () => {
    expect(linksSoql('', 5)).toMatch(/FROM ContentDistribution ORDER BY CreatedDate DESC LIMIT 5$/);
    expect(linksSoql("Id = '1'")).toMatch(/ WHERE Id = '1' ORDER BY CreatedDate DESC$/);
    expect(isLasting(link())).toBe(true);
    expect([{ ends: '2030-01-01' }, { password: true }, { follows: false }, { page: '' }, { gone: 'bin' as const }].map((x) => isLasting(link(x)))).toEqual([false, false, false, false, false]);
  });
});
