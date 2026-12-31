import { describe, expect, it } from 'vitest';
import { elOf, flowPic, tell } from './flow-steps';
import { mockTools } from './mock-tools';

const line = (tag: string, e: Record<string, unknown>) => tell(elOf(e, tag)).line;
const rule = (field: string, operator: string, value: unknown) => ({ field, operator, value });

describe('what a step does in one line', () => {
  it('says which records, and what is set', () => {
    expect(line('recordLookups', { object: 'Case', getFirstRecordOnly: true, filterLogic: 'or', filters: [rule('Status', 'EqualTo', { stringValue: 'New' }), rule('OwnerId', 'IsNull', { booleanValue: false })] })).toBe('The first Case where Status is “New” or OwnerId isn’t empty');
    expect(line('recordLookups', {})).toBe('Every record');
    expect(line('recordUpdates', { inputReference: '$Record', inputAssignments: [{ field: 'Late__c', value: { booleanValue: true } }] })).toBe('Saves Late__c of the record that started it');
    expect(line('recordCreates', { object: 'Task', inputAssignments: [{ field: 'Subject', value: { stringValue: 'Call' } }] })).toBe('A new Task with Subject');
    expect(line('assignments', { assignmentItems: [{ assignToReference: 'n', operator: 'Add', value: { numberValue: 1 } }] })).toBe('Adds to n');
  });
  it('says a wait, a send, a flow and a way to choose', () => {
    expect([line('waits', { offset: 1, offsetUnit: 'Days' }), line('actionCalls', { actionType: 'sendSmsMessage' }), line('subflows', { flowName: 'Assign_region' })]).toEqual(['Waits 1 day', 'Sends an SMS', 'Runs the flow Assign_region']);
    expect(line('decisions', { rules: [{ label: 'Paid', conditionLogic: '1 AND 2', conditions: [{ leftValueReference: 'a', operator: 'GreaterThan', rightValue: { numberValue: 3 } }, { leftValueReference: 'b', operator: 'EqualTo' }] }] })).toBe('Paid: a is over 3, b is empty, combined as 1 AND 2');
  });
  it('shows a step it doesn’t know without words for it', () => expect(line('somethingNew', { name: 'x' })).toBe(''));
});

describe('flowPic', () => {
  const read = (label: string) => {
    const list = mockTools('GET', new URL(`https://x/services/data/v66.0/tooling/query?q=${encodeURIComponent('SELECT Id, DefinitionId, MasterLabel, VersionNumber FROM Flow')}`), '')!.json as { records: { Id: string; MasterLabel: string }[] };
    const id = list.records.filter((r) => r.MasterLabel === label).pop()!.Id;
    return flowPic((mockTools('GET', new URL(`https://x/services/data/v66.0/tooling/sobjects/Flow/${id}`), '')!.json as { Metadata: Record<string, unknown> }).Metadata);
  };
  it('marks what runs in a loop, what has no way for errors and what never runs', () => {
    const { pic } = read('Notify brokers when a listing sells');
    expect(Object.fromEntries(pic.boxes.map((b) => [b.title, b.mark]))).toMatchObject({ 'Get broker’s team': 'Query in a loop', 'Update broker': 'Saves in a loop +1', 'Email the office': 'No error path', 'Old counter': 'Never runs' });
    expect(pic.links.filter((l) => l.from === 'Loop').map((l) => l.label).sort()).toEqual(['After the last', 'For each']);
  });
  it('draws the path that starts later, the way for errors and the flow it runs', () => {
    const { pic, told } = read('Invoice reminders');
    expect(pic.links.map((l) => l.label)).toEqual(expect.arrayContaining(['Right away', 'Three days after it’s due', 'If it fails']));
    expect(pic.links.filter((l) => l.dashed)).toHaveLength(2);
    expect(told.get('Region')!.flow).toBe('Assign_region');
  });
});
