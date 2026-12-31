import { describe, expect, it } from 'vitest';
import type { Row } from '../loyalty';
import type { Check, Num, Thing } from './engine';
import { readCheck, readList, readNum, reader } from './load';

const now = new Date();
const thing: Thing = { object: 'Site', one: 'site', many: 'sites', name: 'Name', show: ['Status', 'Extra'] };
const field = (name: string, type = 'string') => ({ name, label: name, type, relationshipName: null, referenceTo: [], nameField: name === 'Name', filterable: true, calculated: false, length: 80 });
/** An org with one object, that notes what it's asked. */
function org(rows: Row[], more: Record<string, unknown> = {}) {
  const asked: string[] = [];
  let open = 0;
  const most = { n: 0 };
  const get = async (path: string): Promise<unknown> => {
    asked.push(path);
    most.n = Math.max(most.n, ++open);
    await new Promise((r) => setTimeout(r, 1));
    open--;
    if (path === 'sobjects/Site/describe/') return { name: 'Site', label: 'Site', fields: [field('Id', 'id'), field('Name'), field('Status')] };
    if (path in more) { if (more[path] instanceof Error) throw more[path]; return more[path]; }
    if (path.startsWith('query?q=')) return /COUNT\(\)/.test(decodeURIComponent(path)) ? { totalSize: rows.length, records: [] } : { totalSize: rows.length, done: true, records: rows };
    throw Object.assign(new Error('The requested resource does not exist'), { name: 'NOT_FOUND' });
  };
  return { get, asked, most };
}
const check = (more: Partial<Check>): Check => ({ key: 'c', title: 'C', level: 'low', of: thing, say: ['a', 'b'], why: '', todo: '', ...more });

describe('reading an org', () => {
  it('describes an object once and counts before it lists', async () => {
    const o = org([{ Id: '1' }, { Id: '2' }]);
    const r = reader(o.get);
    expect(await Promise.all([readCheck(r, check({ where: "Status = 'x'" }), now), readCheck(r, check({ where: "Status = 'x'" }), now)])).toMatchObject([{ n: 2 }, { n: 2 }]);
    expect(o.asked.filter((p) => p.includes('describe'))).toHaveLength(1);
    expect(o.asked.filter((p) => p.startsWith('query'))).toHaveLength(1);
  });

  it('lists without the columns the org lacks', async () => {
    const o = org([{ Id: '1', Name: 'Portal', Status: 'Live' }]);
    const l = await readList(reader(o.get), { of: thing, where: "Status = 'Live'" });
    expect(l.rows).toHaveLength(1);
    expect(decodeURIComponent(o.asked.at(-1)!)).not.toContain('Extra');
  });

  it('says what’s missing instead of failing or saying zero', async () => {
    const r = reader(org([]).get);
    expect(await readCheck(r, check({ where: 'Extra = 1' }), now)).toHaveProperty('gone');
    expect(await readCheck(r, check({ of: { ...thing, object: 'Vehicle' } }), now)).toEqual({ gone: 'Vehicle' });
  });

  it('keeps a real failure a failure', async () => {
    const o = org([], { 'sobjects/Broken/describe/': Object.assign(new Error('Try later'), { name: 'QUERY_TIMEOUT' }) });
    await expect(readCheck(reader(o.get), check({ of: { ...thing, object: 'Broken' } }), now)).rejects.toThrow('Try later');
  });

  it('asks four things at a time', async () => {
    const o = org([]);
    const r = reader(o.get);
    await Promise.all(Array.from({ length: 12 }, (_, i) => readCheck(r, check({ where: `Status = '${i}'` }), now)));
    expect(o.most.n).toBe(4);
  });

  it('adds up what a rule finds', async () => {
    const n: Num = { key: 'n', label: 'N', of: thing, read: [{ soql: 'SELECT Id, Name FROM Site' }], pick: ([all]) => all, sum: 'Name' } as Num;
    expect(await readNum(reader(org([{ Name: 2 }, { Name: 3 }]).get), n, now)).toMatchObject({ n: 5 });
  });

  it('asks nothing more when the first answer is empty', async () => {
    const o = org([]);
    const c = check({ read: [{ soql: 'SELECT Id FROM Site' }, { soql: 'SELECT Id, Name FROM Site WHERE Id IN {0}' }], pick: ([, b]) => b });
    expect(await readCheck(reader(o.get), c, now)).toMatchObject({ n: 0 });
    expect(o.asked.filter((p) => p.startsWith('query'))).toHaveLength(1);
  });
});
