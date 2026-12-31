import { expect, it } from 'vitest';
import { aroundPicture } from './uses-picture';

const items = (n: number, of: string) => Array.from({ length: n }, (_, i) => ({ id: `${of}${i}`, name: `${of} ${i}` }));

it('puts the types on both sides of the middle, each type together', () => {
  const pic = aroundPicture({ name: 'Account.Tier__c', type: 'CustomField' }, [{ type: 'Flow', items: items(2, 'f') }, { type: 'ApexClass', items: items(5, 'c') }, { type: 'Layout', items: items(2, 'l') }]);
  const side = (type: string) => [...new Set(pic.boxes.filter((b) => b.id.startsWith(`${type} `)).map((b) => b.column))];
  expect([side('ApexClass'), side('Flow'), side('Layout')]).toEqual([[0], [2], [2]]);
  expect(pic.boxes[0]).toMatchObject({ title: 'Account.Tier__c', sub: 'Used in 9 places', column: 1 });
  expect([...new Set(pic.boxes.map((b) => b.kind))]).toEqual(['Field', 'Apex class', 'Flow', 'Page layout']);
  expect(pic.links.every((l) => l.to === 'middle')).toBe(true);
});
it('turns the lines round for what it uses', () => {
  const pic = aroundPicture({ name: 'Notify', type: 'Flow' }, [{ type: 'CustomField', items: items(1, 'x') }], { out: true, notes: ['Not all'] });
  expect(pic.links).toEqual([{ from: 'middle', to: 'CustomField x0' }]);
  expect([pic.boxes[0].sub, pic.notes]).toEqual(['Uses 1 thing', ['Not all']]);
});
