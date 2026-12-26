import { describe, expect, it, vi } from 'vitest';
import type { Backend } from './backend';
import { dueSteps, parseSteps, runStep, scheduleApex, stepProblem, type DeployStep } from './deploy-steps';

const step = (p: Partial<DeployStep>): DeployStep => ({ id: 'a', name: 'Nightly', kind: 'apex', when: 'after', every: false, v: { code: 'x();' }, done: {}, ...p });
const ran = (result: unknown) => ({ command: '', ms: 1, result });

describe('deploy steps', () => {
  it('are due once in each org, unless they go with every release', () => {
    const done = { uat: { at: 1, release: null } };
    const all = [step({ id: 'once', done }), step({ id: 'every', every: true, done })];
    expect(dueSteps(all, 'uat').map((x) => x.id)).toEqual(['every']);
    expect(dueSteps(all, 'prod').map((x) => x.id)).toEqual(['once', 'every']);
  });

  it('keeps names and times from becoming code', () => {
    const v = { cls: 'Nightly', cron: '0 0 2 * * ?' };
    expect(stepProblem(step({ kind: 'schedule', v }))).toBeNull();
    expect(stepProblem(step({ kind: 'schedule', v: { ...v, cls: 'A(); delete x' } }))).not.toBeNull();
    expect(stepProblem(step({ kind: 'schedule', v: { ...v, cron: "0 0 2'" } }))).not.toBeNull();
    expect(scheduleApex({ name: "Bob's \\ job\n", v })).toContain("System.schedule('Bob\\'s \\\\ job', '0 0 2 * * ?', new Nightly());");
    expect(stepProblem(step({ v: { code: ' ' } }))).not.toBeNull();
    expect(stepProblem(step({ kind: 'load', v: { file: '/a.csv', object: 'Account', key: 'Code__c' } }))).toBeNull();
  });

  it('fails when the Apex or some records did', async () => {
    const apexRun = vi.fn().mockResolvedValueOnce(ran({ success: false, compiled: true, exceptionMessage: 'No rows', line: 3 })).mockResolvedValue(ran({ success: true, compiled: true }));
    const dataJob = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(ran({ state: 'InProgress' })).mockResolvedValueOnce(ran({ state: 'JobComplete', processed: 9, failed: 2 })).mockResolvedValue(ran({ state: 'JobComplete', processed: 9, failed: 0 }));
    const b = { apexRun, dataJob, stepLoad: async () => ran({ jobId: '750' }), dataImportResults: async () => ran({ errors: [{ message: 'Name is required', count: 2 }] }) } as unknown as Backend;
    await expect(runStep(b, step({}), 'uat', null)).rejects.toMatchObject({ message: 'No rows (line 3)' });
    await expect(runStep(b, step({}), 'uat', 'key')).resolves.toBeUndefined();
    expect(apexRun).toHaveBeenLastCalledWith('uat', 'x();', 'key');
    const load = step({ kind: 'load', v: { file: '/a.csv', object: 'Account', key: 'Code__c' } });
    await expect(runStep(b, load, 'uat', null, 0)).rejects.toMatchObject({ message: '2 of 9 records weren’t saved: Name is required' });
    await expect(runStep(b, load, 'uat', null, 0)).resolves.toBeUndefined();
  });

  it('leaves out what it can’t read', () => {
    expect(parseSteps('{')).toEqual([]);
    expect(parseSteps(JSON.stringify([step({}), { id: 'b', kind: 'toString' }, null]))).toEqual([step({})]);
  });
});
