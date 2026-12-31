import { expect, it } from 'vitest';
import type { Backend } from './backend';
import type { McAccount } from './marketing';
import { changeCells, comparePictures, headline, pictureFiles, pictureName, readPicture, savePicture, sinceWords, takePicture, timeInName, type Picture } from './mc-picture';
import { mockMarketingCalls } from './mock-marketing';

const b = mockMarketingCalls() as unknown as Backend;
const account: McAccount = { name: 'Acme Retail', subdomain: 'mc-acme', mid: 510001234, changes: false };
const ready = takePicture(b, account);
const edited = (p: Picture, f: (p: Picture) => void): Picture => {
  const out = structuredClone(p);
  f(out);
  return out;
};
const item = (p: Picture, name: string) => p.items.find((i) => i.name === name)!;

it('holds the setup, and says what couldn’t be read', async () => {
  const p = await ready;
  expect(p.unread.map((u) => u.part)).toEqual(['filters']);
  expect(item(p, 'Refresh customers')).toMatchObject({ part: 'queries', ext: 'sql' });
  expect(item(p, 'Morning customers').by).toBe('Robin Acme');
  expect(item(p, 'Morning customers').settings).toContainEqual(['Schedule', 'Every day at 06:00, W. Europe Standard Time']);
  expect(item(p, 'Orders France').settings).toEqual(expect.arrayContaining([['Folder', 'Data Extensions / Care plans'], ['Rows', 'All rows are deleted together after 6 months'], ['Column OrderNumber', 'Text (20), key']]));
  expect(readPicture(JSON.stringify(p))).toEqual(p);
  expect(() => readPicture('{}')).toThrow('isn’t a picture');
  const files = pictureFiles(p);
  expect(files).toHaveLength(p.items.length);
  expect(files.find((f) => f.name === 'Refresh customers')!.text).toMatch(/^\/\*\nRefresh customers\nWrites to: Customers\nHow: Update\n\*\/\nSELECT/);
});

it('finds nothing between two looks at the same setup', async () => {
  const p = await ready;
  const again = await takePicture(b, account);
  const c = comparePictures(p, again);
  expect(c.changes).toEqual([]);
  expect(headline(c, 'since today 09:00')).toBe('Nothing changed since today 09:00, as far as could be compared.');
});

it('says what changed in one line', async () => {
  const p = await ready;
  const now = edited(p, (x) => {
    item(x, 'Refresh customers').text += '\nWHERE 1 = 1';
    item(x, 'Answers per day').settings[1][1] = 'Overwrite';
    item(x, 'Care plan Home').settings[0][1] = '5';
    item(x, 'Morning customers').settings[0][1] = 'Every day at 07:00';
    x.items = x.items.filter((i) => i.name !== 'Orders France');
    x.items.push({ ...item(x, 'Customers'), key: 'new', name: 'Brand new' });
  });
  const c = comparePictures(p, now);
  expect(headline(c, 'since yesterday 18:00')).toBe('Two queries, one schedule and one journey changed, one data extension is new and one data extension is gone since yesterday 18:00.');
  expect(c.changes.find((x) => x.name === 'Answers per day')).toMatchObject({ how: 'changed', text: false, settings: [{ name: 'How', was: 'Append', now: 'Overwrite' }] });
  expect(changeCells(c).every((r) => r.length === 8)).toBe(true);
  // Only the ends of lines differ.
  expect(comparePictures(p, edited(p, (x) => void (item(x, 'Refresh customers').text = item(x, 'Refresh customers').text.replace(/\n/g, ' \r\n')))).changes).toEqual([]);
});

it('doesn’t call things gone when one side didn’t read them', async () => {
  const p = await ready;
  const now = edited(p, (x) => {
    x.items = x.items.filter((i) => i.part !== 'queries');
    x.unread.push({ part: 'queries', why: 'No access.' });
  });
  const c = comparePictures(p, now);
  expect(c.changes).toEqual([]);
  expect(c.skipped.map((s) => s.part)).toEqual(['queries', 'filters']);
});

it('doesn’t say every data extension changed when its columns or folders weren’t read', async () => {
  const p = await ready;
  const without = (what: RegExp) =>
    edited(p, (x) => {
      for (const i of x.items) if (i.part === 'data extensions') i.settings = i.settings.filter(([k]) => !what.test(k));
      x.unread.push({ part: 'data extensions', why: 'No access.' });
    });
  for (const what of [/^Column /, /^Folder$/]) {
    for (const c of [comparePictures(p, without(what)), comparePictures(without(what), p)]) {
      expect(c.changes).toEqual([]);
      expect(headline(c, 'since today 09:00')).toBe('Nothing changed since today 09:00, as far as could be compared.');
    }
  }
  // What was read on both sides still counts.
  const now = edited(without(/^Folder$/), (x) => {
    const i = item(x, 'Orders France');
    i.settings = i.settings.filter(([k]) => k !== 'Column OrderNumber');
  });
  expect(comparePictures(p, now).changes.map((x) => [x.name, x.settings.map((s) => s.name)])).toEqual([['Orders France', ['Column OrderNumber']]]);
});

it('finds the same thing by its name in another business unit', async () => {
  const p = await ready;
  const other = edited(p, (x) => {
    x.account = 'Acme North';
    for (const i of x.items) i.key = `north-${i.key}`;
  });
  expect(comparePictures(other, p).changes).toEqual([]);
  const c = comparePictures(edited(other, (x) => void x.items.splice(0, 1)), p);
  expect(headline(c, { was: 'Acme North', now: 'Acme Retail' })).toBe('One query is only in Acme Retail.');
});

it('names a picture so that it sorts by time', () => {
  const at = new Date(2026, 11, 27, 18, 0).getTime();
  expect(pictureName({ account: 'Acme Retail', at })).toBe('Acme Retail 2026-12-27 18-00');
  expect(timeInName('/x/Acme Retail 2026-12-27 18-00 (2)')).toEqual({ account: 'Acme Retail', at });
  expect(timeInName('/x/notes')).toBeNull();
  expect(sinceWords(at, new Date(2026, 11, 28, 9).getTime())).toBe('since yesterday 18:00');
  expect(sinceWords(at, new Date(2026, 11, 31, 9).getTime())).toBe('since 27 December 2026 at 18:00');
});

// A folder's name keeps only plain letters, as the app's Rust writes it.
it.each(['Acme & Co', 'Acme Santé', 'L\'Acme', 'Acme (France)'])('finds the earlier picture of %s', async (name) => {
  const saved = new Map<string, string>();
  const disk = {
    ...b,
    marketingPictures: async () => [...saved.keys()],
    marketingPictureRead: async (path: string) => saved.get(path)!,
    marketingPictureSave: async (folder: string, as: string, _files: unknown, whole: string) => {
      const path = `${folder}/${as.replace(/[^A-Za-z0-9 ._-]/g, '-')}`;
      saved.set(path, whole);
      return path;
    },
  };
  await savePicture(disk, { ...account, name }, '/x', true);
  const again = await savePicture(disk, { ...account, name }, '/x', true);
  expect(again.before).not.toBeNull();
  expect(again.path).toBeNull();
});
