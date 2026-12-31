import { describe, expect, it } from 'vitest';
import type { Mapping, Stream } from './datacloud';
import { comparedPicture, fieldPicture, namedIn, readFilled, readModels, streamsFor, wholeOrg, type Made } from './datacloud-picture';

const stream = (name: string, fields: string[], more: Partial<Stream> = {}): Stream => ({
  name, label: name, table: `${name}__dll`, category: '', space: 'default', connector: 'SalesforceDotCom', connection: '', fields, source: name, mode: '', every: '', status: 'ACTIVE', run: 'SUCCESS', at: null, added: null, processed: null, total: null, direct: false, ...more,
});
const map = (source: string, target: string, ...fields: [string, string][]): Mapping => ({ source, target, status: 'ACTIVE', fields: fields.map(([from, to]) => ({ from, to })) });
const none: Made = { identity: [], insights: [], segments: [], activations: [], actions: [], transforms: [] };

const models = readModels({ metadata: [
  { name: 'ssot__Individual__dlm', displayName: 'Individual', fields: [{ name: 'ssot__Id__c' }, { name: 'ssot__FirstName__c' }, { name: 'ssot__BirthDate__c' }, { name: 'KQ_Id__c' }], primaryKeys: [{ name: 'ssot__Id__c' }], relationships: [{ fromEntity: 'ssot__Individual__dlm', fromEntityAttribute: 'ssot__AccountId__c', toEntity: 'ssot__Account__dlm' }] },
  { name: 'ssot__Account__dlm', displayName: 'Account', fields: [], primaryKeys: [], relationships: [{ fromEntity: 'ssot__Individual__dlm', fromEntityAttribute: 'x', toEntity: 'ssot__Account__dlm' }] },
] });
const streams = [stream('Contact', ['Id', 'FirstName', 'Fax', 'InternalOrganization']), stream('App', ['Id', 'Name']), stream('Spare', ['Id'])];
const maps = { maps: [map('Contact__dll', 'ssot__Individual__dlm', ['Id__c', 'ssot__Id__c'], ['FirstName__c', 'ssot__FirstName__c']), map('App__dll', 'ssot__Individual__dlm', ['Id__c', 'ssot__Id__c'])], unread: [] };
const filled = new Map([['Contact', readFilled('Contact', { dataStreams: [{ sourceFields: [{ name: 'Id' }, { name: 'FirstName' }, { name: 'Fax' }, { name: 'Phone' }], mappings: [{ sourceFieldName: 'Id', targetFieldName: 'Id' }, { formula: 'UPPER(&quot;a&quot;)', targetFieldName: 'FirstName' }, { sourceFieldName: 'Fax', targetFieldName: 'Fax' }, { formula: '"x"', targetFieldName: 'InternalOrganization' }], dataLakeObjectInfo: { dataLakeFieldInfoRepresentation: [{ name: 'Id', isPrimaryKey: true }] } }] })]]);

it('reads relationships only from their own side', () => expect(models.map((m) => m.points)).toEqual([[{ field: 'ssot__AccountId__c', to: 'ssot__Account__dlm' }], []]));
it('finds the objects a segment or an insight names', () => expect(namedIn('{&quot;objectApiName&quot;:&quot;ssot__Individual__dlm&quot;} FROM Spend__cio')).toEqual(['ssot__individual__dlm', 'spend__cio']));

describe('one of them down to its fields', () => {
  const from = { streams, maps, models, filled };
  const rows = (pic: ReturnType<typeof fieldPicture>, id: string) => Object.fromEntries(pic.boxes.find((b) => b.id === id)!.rows!.map((r) => [r.text, r.mark]));
  it('draws a line for every pair, from the stream to the model object', () => {
    const pic = fieldPicture({ kind: 'lake', name: 'Contact__dll' }, from);
    expect(pic.links.filter((l) => l.from === 'stream contact')).toHaveLength(4);
    expect(pic.links.filter((l) => l.from === 'lake contact__dll').map((l) => [l.fromRow, l.toRow])).toEqual([['id', 'ssot__id__c'], ['firstname', 'ssot__firstname__c']]);
    expect(rows(pic, 'lake contact__dll')).toEqual({ Id: 'Key', FirstName: undefined, Fax: 'Mapped nowhere', InternalOrganization: 'Mapped nowhere' });
    expect(rows(pic, 'stream contact')).toMatchObject({ 'UPPER("a")': 'Formula', Phone: 'Not brought in' });
  });
  it('says which fields of a model object have several sources, and which have none', () => {
    const pic = fieldPicture({ kind: 'model', name: 'ssot__Individual__dlm' }, from);
    expect(rows(pic, 'model ssot__individual__dlm')).toEqual({ ssot__Id__c: '2 sources, Key', ssot__FirstName__c: undefined, ssot__BirthDate__c: 'No mapping seen' });
    expect(pic.links.filter((l) => l.tone === 'amber')).toHaveLength(2);
    expect(streamsFor({ kind: 'model', name: 'ssot__Individual__dlm' }, from).map((s) => s.name)).toEqual(['Contact', 'App']);
  });
  it('says what it couldn’t read', () => {
    const notes = fieldPicture({ kind: 'lake', name: 'Contact__dll' }, { ...from, models: null, filled: new Map([['Contact', { failed: 'No access' }]]) }).notes.join(' ');
    expect(notes).toContain('couldn’t be read, so it’s one line: No access');
    expect(notes).toContain('only mapped fields are drawn');
  });
});

describe('the whole org', () => {
  it('goes from a stream to what’s made of it, and marks what’s mapped nowhere', () => {
    const pic = wholeOrg({ streams, maps, models, made: { ...none, segments: [{ apiName: 'Gold', displayName: 'Gold', marketSegmentId: '1sg1', segmentOnApiName: 'ssot__Individual__dlm' }] } });
    const pairs = pic.links.map((l) => `${l.from} > ${l.to}`);
    expect(pairs).toEqual(expect.arrayContaining(['stream contact > lake contact__dll', 'lake contact__dll > model ssot__individual__dlm']));
    expect(pic.links.some((l) => l.from === 'model ssot__individual__dlm' && pic.boxes.find((b) => b.id === l.to)?.title === 'Gold')).toBe(true);
    expect(pic.boxes.find((b) => b.id === 'lake spare__dll')!.mark).toBe('Not mapped');
  });
  it('says a part it couldn’t read, instead of leaving it out', () => {
    const notes = wholeOrg({ streams, maps: { ...maps, unread: [{ name: 'Spare_map_X_1', message: 'No' }] }, models, made: { ...none, insights: { failed: 'No access' } } }).notes.join(' ');
    expect(notes).toContain('1 mapping couldn’t be read');
    expect(notes).toContain('The calculated insights couldn’t be read');
  });
});

it('shows two orgs with what differs in words and in color', () => {
  const gap = (where: 'here' | 'there' | 'differs') => ({ item: 'i', field: 'f', where, note: '' });
  const pic = comparedPicture([{ source: 'A', label: 'A', target: 'X__dlm', gaps: [] }, { source: 'B', label: 'B', target: 'X__dlm', gaps: [gap('here'), gap('here')] }, { source: 'C', label: 'C', target: 'X__dlm', gaps: [gap('here'), gap('there')] }], { here: 'one', there: 'two' });
  expect(pic.links.map((l) => [l.tone, l.label])).toEqual([[undefined, undefined], ['green', '2 only in one'], ['red', '1 only in one, 1 only in two']]);
  expect(pic.boxes.map((b) => b.sub)).toEqual(['The same in both', 'Fields: 3 only in one, 1 only in two', 'Fields: 2 only in one', 'Fields: 1 only in one, 1 only in two']);
});
