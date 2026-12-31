import { describe, expect, it } from 'vitest';
import type { Asset } from './assets';
import type { Row } from './loyalty';
import { aboutText, cannot, doubts, hostsOf, isSame, mostOpened, moveAll, moveDocument, namesOf, NO_LINK, ofAnotherOrg, sameSoql, sayEnds, type End, type MoveWay, type Place } from './migration-documents';

const URL = 'https://go.acme.example/l/1/2024/brochure.pdf';
const file = (name: string, more: Partial<Asset> = {}): Asset => ({ source: 'pardot', kind: 'file', id: '1', name, size: 4000, detail: { url: URL }, ...more });
const LIBRARY: Place = { library: '0581', root: '07Hroot', me: '0051' };
const MINE: Place = { library: '', root: '', me: '0051' };

describe('what a file is called in the org', () => {
  it('drops the ending from the title, and takes it from the address when the name has none', () => {
    expect(namesOf(file('brochure.pdf'))).toEqual({ title: 'brochure', type: 'pdf', file: 'brochure.pdf' });
    expect(namesOf(file('Our brochure'))).toEqual({ title: 'Our brochure', type: 'pdf', file: 'Our brochure.pdf' });
    expect(namesOf(file('Acme.homes'))).toEqual({ title: 'Acme.homes', type: 'pdf', file: 'Acme.homes.pdf' });
    expect(namesOf(file('Guide.docx', { detail: { url: 'https://go.acme.example/guide' } }))).toMatchObject({ type: 'docx', file: 'Guide.docx' });
    expect(namesOf(file('Spring 24/25.pdf'))).toMatchObject({ title: 'Spring 24/25', file: 'Spring 24-25.pdf' });
  });
  it('knows what can’t go', () => {
    expect(cannot(file('brochure.pdf'))).toBeNull();
    expect(cannot(file('x.pdf', { detail: {} }))).toContain('address');
    expect(cannot(file('gallery.js', { detail: { url: 'https://go.acme.example/gallery.js' } }))).toContain('website');
    expect(cannot(file('film.mp4', { size: 60 * 1024 * 1024, detail: { url: 'https://go.acme.example/film.mp4' } }))).toBe('Over 50 MB');
  });
});

describe('what to look at before it’s public again', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  it('marks a forgotten one and leaves the others', () => {
    expect(doubts(file('brochure.pdf', { usage: { views: 1240 } }), '', now)).toEqual([]);
    expect(doubts(file('brochure.pdf'), '', now)).toEqual([]);
    expect(doubts(file('Price list.pdf', { usage: { views: 2 }, lastUsedAt: '2022-05-01' }), '', now)).toEqual(['“price” in its name or folder', 'Opened 2 times', expect.stringContaining('Last opened on')]);
    expect(doubts(file('a.pdf', { folder: 'Sales/Contracts' }), '', now)).toEqual(['“contracts” in its name or folder']);
  });
  it('doesn’t call a file unopened when nobody counted', () => {
    const more: [string, string][] = [['Downloads are tracked', 'No']];
    expect(doubts(file('a.pdf', { usage: { views: 0 }, detail: { url: URL, more } }), '', now)).toEqual(['Pardot doesn’t count its downloads']);
    expect(doubts(file('a.pdf', { usage: { views: 0 }, atLeast: true }), '', now)).toEqual([]);
  });
  it('knows an address of the sandbox where the move was tried', () => {
    const page = 'https://acme.my.salesforce.com/sfc/p/5j00000A1cmE/a/5j000000L001/Acm3001kLmN0pQrStUvWxYz.BcDfGhJ_2468uVwXyZa';
    expect(ofAnotherOrg(page, '00D7a00000UatXYEA2')).toBe(true);
    expect(ofAnotherOrg(page, '00D5j00000A1cmEEAR')).toBe(false);
    expect(ofAnotherOrg('https://www.acme.example/brochure.pdf', '00D5j00000A1cmEEAR')).toBe(false);
  });
  it('lists the most opened first, and whose addresses they are', () => {
    const list = [file('a', { usage: { views: 3 } }), file('b', { usage: { views: 90 } }), file('c')];
    expect(mostOpened(list).map((a) => a.name)).toEqual(['b', 'a']);
    expect(hostsOf([...list, file('d', { detail: { url: 'http://files.acme.example/d.pdf' } })])).toEqual(['files.acme.example', 'go.acme.example']);
  });
});

/** An org that keeps what it's sent. `fail`: the step that goes wrong, once. */
function org(fail = '') {
  const files: { version: string; document: string; title: string; size: number; about: string; library: string; folder: string }[] = [];
  const links: { id: string; document: string; ends?: string; password?: boolean }[] = [];
  const folders: Row[] = [];
  let broken = fail;
  const step = (name: string) => {
    if (broken !== name) return;
    broken = '';
    throw { kind: 'command', name: 'UNKNOWN_EXCEPTION', message: `No ${name}.` };
  };
  const way: MoveWay = {
    rows: async (q) => {
      if (/FROM ContentVersion/.test(q)) return files.filter((f) => q.includes(`Title = '${f.title}'`)).map((f) => ({ Id: f.version, ContentDocumentId: f.document, ContentSize: f.size, Description: f.about.replace(/\n/g, '\r\n'), ContentDocument: { ParentId: f.library || null }, OwnerId: '0051' }));
      if (/FROM ContentDistribution/.test(q)) return links.filter((l) => q.includes(`'${l.id}'`) || q.includes(`'${l.document}'`)).map((l) => ({ Id: l.id, ContentDocumentId: l.document, DistributionPublicUrl: `https://acme.my.salesforce.com/sfc/p/x/a/${l.id}`, PreferencesLinkLatestVersion: true, PreferencesExpires: !!l.ends, ExpiryDate: l.ends ?? null, PreferencesPasswordRequired: !!l.password }));
      if (/FROM ContentFolderMember/.test(q)) return files.filter((f) => q.includes(`'${f.document}'`)).map((f) => ({ Id: `07I${f.document}`, ParentContentFolderId: f.folder }));
      if (/FROM ContentWorkspace/.test(q)) return [{ Name: 'Archive' }];
      return folders.filter((f) => q.includes(`Name = '${f.Name}'`));
    },
    send: async (method, path, body) => {
      if (path === 'sobjects/ContentDistribution') {
        step('link');
        const id = `05D${links.length + 1}`;
        links.push({ id, document: files.find((f) => f.version === body.ContentVersionId)!.document });
        return { id };
      }
      step('folder');
      if (method === 'POST') return folders.push({ Id: `07H${folders.length + 1}`, Name: body.Name }), { id: `07H${folders.length}` };
      files.find((f) => path.endsWith(f.document))!.folder = String(body.ParentContentFolderId);
      return null;
    },
    upload: async (input) => {
      step('upload');
      const n = files.length + 1;
      files.push({ version: `068${n}`, document: `069${n}`, title: input.title, size: 4000, about: input.description, library: input.library ?? '', folder: '07Hroot' });
      if (broken === 'answer') step('answer');
      return `068${n}`;
    },
  };
  return { way, files, links, folders };
}

describe('moving one', () => {
  const brochure = file('brochure.pdf', { folder: 'Website/Guides' });
  it('makes the file, its link and its folder', async () => {
    const o = org();
    expect(await moveDocument(brochure, LIBRARY, o.way)).toEqual({ place: 'https://acme.my.salesforce.com/sfc/p/x/a/05D1', how: 'new', note: '' });
    expect(o.files[0]).toMatchObject({ title: 'brochure', about: `Moved from ${URL}\nFolder there: Website/Guides`, folder: '07H1' });
    expect(o.folders).toEqual([{ Id: '07H1', Name: 'Guides' }]);
  });
  it('never makes a second one, whatever went wrong before', async () => {
    for (const [fail, how] of [['link', 'linked'], ['answer', 'linked'], ['folder', 'there'], ['upload', 'new'], ['', 'there']] as const) {
      const o = org(fail);
      await moveDocument(brochure, LIBRARY, o.way).catch(() => null);
      expect([fail, (await moveDocument(brochure, LIBRARY, o.way)).how]).toEqual([fail, how]);
      expect([o.files.length, o.links.length]).toEqual([1, 1]);
    }
  });
  it('says that the file is there when only its link failed', async () => {
    await expect(moveDocument(brochure, LIBRARY, org('link').way)).rejects.toMatchObject({ name: NO_LINK, message: 'The file is in the org, without a public link. No link. Another try makes only the link.' });
    await expect(moveDocument(brochure, LIBRARY, org('upload').way)).rejects.toMatchObject({ name: 'UNKNOWN_EXCEPTION' });
  });
  it('ends what Salesforce says with a full stop', async () => {
    const o = org();
    o.way.send = () => Promise.reject({ kind: 'command', name: 'X', message: 'insufficient access rights' });
    await expect(moveDocument(brochure, LIBRARY, o.way)).rejects.toMatchObject({ message: 'The file is in the org, without a public link. insufficient access rights. Another try makes only the link.' });
  });
  it('moved is moved, also without its folder', async () => {
    expect(await moveDocument(brochure, LIBRARY, org('folder').way)).toMatchObject({ how: 'new', note: 'It isn’t in its folder: No folder.' });
    const { way } = org();
    const { rows } = way;
    way.rows = (q) => (/FROM ContentFolderMember/.test(q) ? Promise.resolve([]) : rows(q));
    expect(await moveDocument(brochure, LIBRARY, way)).toMatchObject({ how: 'new', note: expect.stringContaining('isn’t in its folder') });
  });
  it('gives a file with a link that ends another one, and says so', async () => {
    const o = org();
    await moveDocument(brochure, LIBRARY, o.way);
    o.links[0]!.ends = '2027-01-01T00:00:00Z';
    const again = await moveDocument(brochure, LIBRARY, o.way);
    expect(again).toMatchObject({ how: 'linked', note: expect.stringContaining('second one') });
    expect([o.files.length, o.links.length]).toEqual([1, 2]);
  });
  it('leaves a file where somebody put it since', async () => {
    const o = org();
    await moveDocument(brochure, LIBRARY, o.way);
    o.files[0]!.folder = '07Helsewhere';
    await moveDocument(brochure, LIBRARY, o.way);
    expect(o.files[0]!.folder).toBe('07Helsewhere');
  });
  it('goes into the person’s own files without folders', async () => {
    const o = org();
    await moveDocument(brochure, MINE, o.way);
    expect([o.files[0]!.library, o.folders.length]).toEqual(['', 0]);
    expect((await moveDocument(brochure, MINE, o.way)).how).toBe('there');
  });
  it('uses what an earlier try put elsewhere, and says so', async () => {
    const o = org();
    const first = await moveDocument(brochure, MINE, o.way);
    expect(await moveDocument(brochure, LIBRARY, o.way)).toEqual({ place: first.place, how: 'there', note: 'It’s in your own files since an earlier try, with a public link. Nothing new was made.' });
    expect([o.files.length, o.links.length]).toEqual([1, 1]);
  });
  it('leaves a copy without a link where it is, and makes no second one', async () => {
    const o = org('link');
    await moveDocument(brochure, { ...LIBRARY, library: '0582' }, o.way).catch(() => null);
    await expect(moveDocument(brochure, LIBRARY, o.way)).rejects.toMatchObject({ message: expect.stringContaining('It’s in the library “Archive” since an earlier try, without a link that lasts.') });
    expect([o.files.length, o.links.length]).toEqual([1, 0]);
  });
  it('knows a file by where it came from, or by its exact size in the same place', () => {
    const there = { ContentDocument: { ParentId: '0581' } };
    expect(isSame(brochure, { ContentSize: 9, Description: aboutText(brochure) }, LIBRARY)).toBe(true);
    expect(isSame(brochure, { ContentSize: 4000, Description: null, ...there }, LIBRARY)).toBe(true);
    expect(isSame(brochure, { ContentSize: 4000, Description: null, ...there }, MINE)).toBe(false);
    expect(isSame(brochure, { ContentSize: 9, Description: `Moved from ${URL}x`, ...there }, LIBRARY)).toBe(false);
    expect(isSame({ ...brochure, size: undefined }, { ContentSize: null, ...there }, LIBRARY)).toBe(false);
  });
  it('keeps a quote in a name inside its quotes', () => {
    expect(sameSoql(file("Buyer's guide.pdf"))).toContain("Title = 'Buyer\\'s guide' AND FileExtension = 'pdf' ORDER BY");
  });
});

describe('moving many', () => {
  const many = ['a.pdf', 'b.pdf', 'c.pdf', 'd.pdf'].map((name, i) => file(name, { id: String(i), detail: { url: `https://go.acme.example/${name}` } }));
  /** What each one's end was, with its new address or its reason. */
  const run = async (way: MoveWay, stop: (done: number) => boolean = () => false) => {
    const ends = new Map<string, End & { place?: string }>();
    const why = await moveAll(many, LIBRARY, way, (a, end, place) => end && ends.set(a.name, { ...end, ...(place && { place }) }), () => stop(ends.size));
    return { why, hows: many.map((a) => ends.get(a.name)?.how), ends };
  };
  /** An upload that fails for some of them. */
  const failing = (names: string[], error: object) => {
    const o = org();
    const { upload } = o.way;
    o.way.upload = (input) => (names.includes(input.title) ? Promise.reject(error) : upload(input));
    return o;
  };
  it('keeps an error with its file and goes on', async () => {
    const o = failing(['a', 'b'], { kind: 'invalid', name: null, message: 'Nothing is at this address any more (404).' });
    const { why, hows, ends } = await run(o.way);
    expect([why, hows]).toEqual(['', ['failed', 'failed', 'new', 'new']]);
    expect(ends.get('b.pdf')!.why).toContain('404');
    expect(ends.get('d.pdf')!.place).toContain('/sfc/p/');
    expect((await run(o.way)).hows).toEqual(['failed', 'failed', 'there', 'there']);
    expect([o.files.length, o.links.length]).toEqual([2, 2]);
  });
  it('stops when the org refuses two in a row for the same reason', async () => {
    const { why, hows } = await run(failing(['a', 'b', 'c', 'd'], { kind: 'command', name: 'STORAGE_LIMIT_EXCEEDED', message: 'Storage limit exceeded' }).way);
    expect([why, hows]).toEqual([expect.stringContaining('same reason'), ['failed', 'failed', 'waiting', 'waiting']]);
  });
  it('makes no pile of files without links', async () => {
    const o = org('link');
    const { why, hows } = await run(o.way);
    expect([why, hows, o.files.length]).toEqual([expect.stringContaining('without a link'), ['half', 'waiting', 'waiting', 'waiting'], 1]);
    expect((await run(o.way)).hows).toEqual(['linked', 'new', 'new', 'new']);
    expect([o.files.length, o.links.length]).toEqual([4, 4]);
  });
  it('stops after the one under way, and says which didn’t start', async () => {
    const { hows, ends } = await run(org().way, (done) => done === 2);
    expect(hows).toEqual(['new', 'new', 'waiting', 'waiting']);
    expect(sayEnds([...ends.values()])).toBe('2 moved. 2 not started.');
  });
  it('says nothing of any file when production was answered with no', async () => {
    const { why, ends } = await run(failing(['a'], { kind: 'cancelled', name: null, message: 'Nothing was changed.' }).way);
    expect([why, ends.size]).toEqual(['', 0]);
  });
  it('waits for a run that was left, so that both don’t make the same file', async () => {
    const o = org();
    const [one, two] = await Promise.all([run(o.way), run(o.way)]);
    expect([o.files.length, o.links.length]).toEqual([4, 4]);
    expect([...one.hows, ...two.hows].filter((h) => h === 'there')).toHaveLength(4);
  });
});
