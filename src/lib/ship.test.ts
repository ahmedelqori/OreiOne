import { describe, expect, it } from 'vitest';
import { normalizeComparison, normalizeDeploy, type FileSides } from './deploy';
import {
  canLeaveOut,
  compareKey,
  dangers,
  dropComponent,
  firstError,
  hasLoss,
  inOrder,
  leftOut,
  leftRunning,
  leftText,
  linesLost,
  loadShips,
  lossOf,
  lossText,
  mayStart,
  move,
  newRun,
  patchRow,
  printsOf,
  productionGate,
  projectChanged,
  refuseRow,
  runText,
  saveShip,
  sendingRow,
  shipCounts,
  shipFiles,
  startingOrgs,
  stateOf,
  stopRun,
  toRead,
  uncompared,
  type OrgCompare,
  type ShipRun,
} from './ship';
import type { Kind, Org, ProductionOrg } from './types';

const org = (name: string, kind: Kind = 'sandbox', more: Partial<Org> = {}) => ({ username: `me@${name}`, name, kind, detectedKind: kind, status: 'connected', ...more }) as Org;
const uat = org('uat');
const sit = org('sit');
const dev = org('dev');
const prod = org('prod', 'prod');
const NONE = new Set<string>();
const names = (l: Org[]) => l.map((o) => o.name);

const done = (status: string, more: object = {}) => normalizeDeploy({ id: '0Af', status, ...more });
const ended = (run: ShipRun, o: Org, status: string, more: object = {}) => patchRow(run, o.username, { sending: false, id: '0Af', info: done(status, more) });
const row = (run: ShipRun, o: Org) => run.rows.find((r) => r.org === o.username)!;
const UNCHECKED: ProductionOrg = { confirm: 'unverified:me@uat', orgId: null, orgName: null, edition: null };

describe('the order', () => {
  it('puts production last and never moves it up', () => {
    expect(names(inOrder([prod, uat, sit], NONE))).toEqual(['uat', 'sit', 'prod']);
    expect(names(move([uat, sit, prod], prod.username, -1, NONE))).toEqual(['uat', 'sit', 'prod']);
    expect(names(move([uat, sit, prod], sit.username, 1, NONE))).toEqual(['uat', 'sit', 'prod']);
    expect(names(move([uat, sit, prod], sit.username, -1, NONE))).toEqual(['sit', 'uat', 'prod']);
    expect(names(move([uat, sit], uat.username, -1, NONE))).toEqual(['uat', 'sit']);
  });
  it('counts an org labelled as a developer org, and one that couldn’t be checked, as production', () => {
    expect(names(inOrder([org('relabelled', 'dev', { detectedKind: 'prod' }), uat], NONE))).toEqual(['uat', 'relabelled']);
    expect(names(inOrder([uat, sit], new Set([uat.username])))).toEqual(['sit', 'uat']);
  });
  it('starts with the last choice, or the active org', () => {
    const orgs = [prod, uat, sit, org('old', 'scratch', { status: 'expired' })];
    expect(names(startingOrgs(orgs, sit, [], NONE))).toEqual(['sit']);
    expect(names(startingOrgs(orgs, sit, ['me@prod', 'me@uat', 'me@old', 'me@removed'], NONE))).toEqual(['uat', 'prod']);
    expect(names(startingOrgs(orgs, sit, ['me@removed'], NONE))).toEqual(['sit']);
  });
  it('remembers usernames for each project, and drops the oldest', () => {
    expect(loadShips({ projects: { '/a': ['x', 3], '/b': 'no' } })).toEqual({ projects: { '/a': ['x'] } });
    expect(loadShips(null)).toEqual({ projects: {} });
    let all = {};
    for (let i = 0; i < 25; i++) all = saveShip(all, `/p${i}`, ['x']);
    expect(Object.keys(all)).toHaveLength(20);
    expect(Object.keys(saveShip(all, '/p10', ['y'])).at(-1)).toBe('/p10');
  });
});

describe('what an org would lose', () => {
  const comparison = normalizeComparison({
    id: 1,
    files: [
      { path: 'classes/A.cls', state: 'changed', type: 'ApexClass', name: 'A' },
      { path: 'classes/A.cls-meta.xml', state: 'same', type: 'ApexClass', name: 'A' },
      { path: 'classes/B.cls', state: 'projectOnly', type: 'ApexClass', name: 'B' },
      { path: 'classes/B.cls-meta.xml', state: 'projectOnly', type: 'ApexClass', name: 'B' },
      { path: 'lwc/card/card.js', state: 'same', type: 'LightningComponentBundle', name: 'card' },
      { path: 'lwc/card/extra.js', state: 'orgOnly', type: 'LightningComponentBundle', name: 'card' },
      { path: 'classes/Theirs.cls', state: 'orgOnly', type: 'ApexClass', name: 'Theirs' },
      { path: 'classes/E.cls', state: 'changed', type: 'ApexClass', name: 'E' },
      { path: 'img/logo.png', state: 'changed', type: 'StaticResource', name: 'logo' },
    ],
  });
  const side = (project: string | null, there: string | null, binary = false): FileSides => ({ binary, tooLarge: false, project, org: there });
  const sides = { 0: side('one\ntwo\n', 'one\ntwo\ntheirs\n\n'), 5: side(null, 'x\ny\n'), 7: side('a\nb\n', 'a\r\nb'), 8: side(null, null, true) };
  const files = shipFiles(comparison, sides);
  const file = (p: string) => files.find((f) => f.path === p)!;

  it('reads only the files that change something', () => expect(toRead(comparison)).toEqual([0, 5, 7, 8]));
  it('counts the lines only the org has, not empty ones', () => {
    expect(file('classes/A.cls').lost).toBe(1);
    expect(linesLost('a\nold\n', 'a\nnew\n')).toBe(1);
    expect(linesLost('a\n', 'a\nnew\n')).toBe(0);
  });
  it('does not hide a line that moved to another block', () => {
    // The org gives edit on A, the project on B: a colleague's edit goes away though the same line exists.
    expect(linesLost('<f>A</f>\n<edit>true</edit>\n<f>B</f>\n<edit>false</edit>\n', '<f>A</f>\n<edit>false</edit>\n<f>B</f>\n<edit>true</edit>\n')).toBeGreaterThan(0);
  });
  it('counts a bundle’s extra file, and leaves alone a component the project doesn’t have', () => {
    expect(file('lwc/card/extra.js')).toMatchObject({ state: 'gone', lost: 2 });
    expect(file('classes/Theirs.cls')).toMatchObject({ state: 'left', lost: 0 });
  });
  it('takes other line endings for the same, and says what it can’t count', () => {
    expect(file('classes/E.cls').state).toBe('same');
    expect(file('img/logo.png').lost).toBeNull();
    // A file that couldn't be read is not "nothing lost".
    expect(shipFiles(comparison, {}).filter((f) => f.lost === null)).toHaveLength(4);
  });
  it('counts components, not files, with the worst first', () => {
    expect(shipCounts(files)).toEqual({ fresh: 1, differ: 3, same: 1, left: 1 });
    expect(files.slice(0, 3).map((f) => f.path)).toEqual(['img/logo.png', 'lwc/card/extra.js', 'classes/A.cls']);
    expect(lossOf(files)).toEqual({ lines: 3, files: 2, unknown: 1, unread: 0 });
    expect(lossText('uat', lossOf(files))).toBe('uat: 3 lines in 2 files, and 1 file that can’t be compared line by line');
  });

  const compared = (key: string, list = files): OrgCompare => ({ key, at: 0, files: list, error: null, notes: [], conflicts: [], neither: [], fingerprint: key });
  it('asks about every org that loses something or couldn’t be compared', () => {
    const key = compareKey('/p', [{ type: 'ApexClass', members: ['A'] }], null);
    const all = { [uat.username]: compared(key), [sit.username]: compared(key, []), [dev.username]: { ...compared(key), files: null, error: 'signed out' } };
    expect(dangers([uat, sit, dev], all, key)).toEqual([lossText('uat', lossOf(files)), 'dev: couldn’t be compared, so nobody knows what it would lose']);
    expect(dangers([sit], all, 'other')).toHaveLength(1);
    expect(names(uncompared([uat, sit, dev, prod], all, key))).toEqual(['prod']);
    expect(names(uncompared([uat], all, 'other'))).toEqual(['uat']);
  });
  it('leaves a component out for every org and keeps the rest of the comparison', () => {
    const picked = { ApexClass: ['A', 'B'], CustomObject: ['Account'] };
    expect(leftOut(picked, { type: 'ApexClass', name: 'A' }, [])).toEqual({ ApexClass: ['B'], CustomObject: ['Account'] });
    expect(leftOut({ ApexClass: ['*'] }, { type: 'ApexClass', name: 'A' }, ['A', 'B', 'C'])).toEqual({ ApexClass: ['B', 'C'] });
    expect(canLeaveOut(picked, { type: 'CustomField', name: 'Account.X__c' })).toBe(false);
    const next = dropComponent(compared('k'), { type: 'ApexClass', name: 'A' }, 'k2', { ApexClass: ['B'] });
    expect(next.key).toBe('k2');
    expect(next.files!.some((f) => f.name === 'A')).toBe(false);
    expect(next.files).toHaveLength(7);
  });
  it('keeps what still goes when its object is left out', () => {
    const part = (type: string, name: string) => ({ path: `${name}.xml`, type, name, state: 'differs' as const, lost: 1, sides: null });
    const c = compared('k', [part('CustomObject', 'Account'), part('CustomField', 'Account.A__c'), part('CustomField', 'Account.B__c'), part('QuickAction', 'Account.Call')]);
    const left = leftOut({ CustomObject: ['Account'], CustomField: ['Account.B__c'], QuickAction: ['Account.Call'] }, { type: 'CustomObject', name: 'Account' }, []);
    const next = dropComponent(c, { type: 'CustomObject', name: 'Account' }, 'k2', left);
    expect(next.files!.map((f) => f.name)).toEqual(['Account.B__c', 'Account.Call']);
    expect(dangers([uat], { [uat.username]: next }, 'k2')).toEqual(['uat: 2 lines in 2 files']);
  });
  it('never says nothing is lost when a part couldn’t be read', () => {
    const c = { ...compared('k', []), notes: ['No access to Points'] };
    expect(hasLoss(lossOf([], c.notes))).toBe(true);
    expect(dangers([uat], { [uat.username]: c }, 'k')).toEqual(['uat: 1 problem reading its copy, so there may be more']);
  });
  it('sends every org the files that were compared', () => {
    const failed = { ...compared('k'), files: null, fingerprint: null };
    expect(printsOf([sit, uat, prod], { [uat.username]: compared('k'), [sit.username]: failed, [prod.username]: { ...compared('k'), key: 'old' } }, 'k')).toEqual({ 'me@sit': 'k', 'me@uat': 'k', 'me@prod': 'k' });
    expect(printsOf([sit], { [sit.username]: failed }, 'k')).toEqual({ 'me@sit': null });
    expect(projectChanged({ kind: 'command', message: 'x', name: 'ProjectChanged' })).toBe(true);
    expect(projectChanged({ kind: 'command', message: 'x', name: null })).toBe(false);
  });
});

describe('who may start', () => {
  const start = (list = [uat, sit, dev, prod], check = false) => newRun(list, check, NONE);

  it('sends the first alone, then the others together, and never production', () => {
    let run = start();
    expect(mayStart(run)).toEqual([uat.username]);
    expect(productionGate(run, prod.username)).toMatchObject({ open: false, why: 'Waits for uat, sit, dev.' });
    run = sendingRow(run, uat.username);
    expect(mayStart(run)).toEqual([]);
    run = ended(run, uat, 'Succeeded');
    expect(mayStart(run)).toEqual([sit.username, dev.username]);
    run = ended(sendingRow(sendingRow(run, sit.username), dev.username), sit, 'Succeeded');
    expect(mayStart(run)).toEqual([]);
    expect(productionGate(run, prod.username).why).toBe('Waits for dev.');
    run = ended(run, dev, 'Succeeded');
    expect(mayStart(run)).toEqual([]);
    expect(productionGate(run, prod.username)).toEqual({ open: true, why: null, warn: null });
    expect(runText(run)).toBe('Deployed to uat, sit, dev. prod waits for you.');
  });

  it('starts nothing else when the first fails', () => {
    for (const run of [ended(start(), uat, 'Failed'), patchRow(start(), uat.username, { error: { kind: 'command', message: 'no' } }), ended(start(), uat, 'SucceededPartial')]) {
      expect(stateOf(row(run, uat))).toBe('failed');
      expect(mayStart(run)).toEqual([]);
      expect(productionGate(run, prod.username)).toMatchObject({ open: false, why: 'uat goes first and failed, so production waits.' });
      expect(runText(run)).toBe('The deployment failed in uat. Nothing else started.');
    }
    // Tried again, the rest follows once it works.
    const again = sendingRow(ended(start(), uat, 'Failed'), uat.username);
    expect(stateOf(row(again, uat))).toBe('running');
    expect(mayStart(ended(again, uat, 'Succeeded'))).toEqual([sit.username, dev.username]);
  });

  it('starts nothing else when the first is stopped', () => {
    let run = stopRun(sendingRow(start(), uat.username));
    expect(row(run, uat).stops).toBe(1);
    expect(runText(run)).toBe('Stopping uat. Nothing else starts.');
    run = ended(run, uat, 'Canceled');
    expect(mayStart(run)).toEqual([]);
    expect(productionGate(run, prod.username).open).toBe(false);
    // Cancelled somewhere else, without this Stop: the same.
    expect(mayStart(ended(start(), uat, 'Canceled'))).toEqual([]);
    // It ended before Salesforce could stop it: the stop still holds.
    const late = ended(stopRun(sendingRow(start(), uat.username)), uat, 'Succeeded');
    expect(mayStart(late)).toEqual([]);
    expect(runText(late)).toBe('Stopped. sit, dev didn’t start.');
    expect(productionGate(late, prod.username).open).toBe(false);
    expect(mayStart({ ...late, stopped: false })).toEqual([sit.username, dev.username]);
  });

  it('lets the others finish when one of them fails, and says so before production', () => {
    let run = ended(start(), uat, 'Succeeded');
    run = ended(sendingRow(sendingRow(run, sit.username), dev.username), sit, 'Failed');
    expect(productionGate(run, prod.username).why).toBe('Waits for dev.');
    run = ended(run, dev, 'Succeeded');
    const gate = productionGate(run, prod.username);
    expect(gate.open).toBe(true);
    expect(gate.warn).toContain('sit');
    expect(runText(run)).toBe('Deployed to uat, dev. Didn’t work in sit. prod waits for you.');
  });

  it('holds an org that couldn’t be checked', () => {
    // The first one: the others counted on it.
    let run = refuseRow(sendingRow(start(), uat.username), uat.username, UNCHECKED);
    expect(stateOf(row(run, uat))).toBe('held');
    expect(mayStart(run)).toEqual([]);
    expect(productionGate(run, prod.username).open).toBe(false);
    expect(runText(run)).toBe('Nothing was sent to uat. Nothing else started.');
    // Next time it goes last.
    expect(newRun([uat, sit], false, new Set([uat.username]))).toMatchObject({ first: sit.username, rows: [{ name: 'sit' }, { name: 'uat', last: true }] });
    // A later one: it waits with production, and holds nothing up.
    run = ended(start([uat, sit, dev]), uat, 'Succeeded');
    run = refuseRow(ended(run, dev, 'Succeeded'), sit.username, UNCHECKED);
    expect(row(run, sit).last).toBe(true);
    expect(mayStart(run)).toEqual([]);
    expect(productionGate(run, sit.username)).toMatchObject({ open: true });
  });

  it('waits for the person when only production is chosen', () => {
    const run = start([prod]);
    expect(run.first).toBeNull();
    expect(mayStart(run)).toEqual([]);
    expect(productionGate(run, prod.username)).toEqual({ open: true, why: null, warn: null });
    expect(runText(run)).toBe('prod waits for you.');
  });

  it('starts nothing on a guess when an org signs out halfway', () => {
    const run = patchRow(start(), uat.username, { id: '0Af', info: done('InProgress'), lost: { kind: 'command', message: 'expired access/refresh token' } });
    expect(stateOf(row(run, uat))).toBe('running');
    expect(mayStart(run)).toEqual([]);
    expect(productionGate(run, prod.username).open).toBe(false);
    // Signed in again, it's followed to its end and the rest goes on.
    expect(mayStart(ended(run, uat, 'Succeeded'))).toEqual([sit.username, dev.username]);
  });

  it('remembers what may still run in an org whose run was left', () => {
    const run = patchRow(patchRow(ended(start(), uat, 'Succeeded'), sit.username, { id: '0Af1', lost: 'signed out' }), dev.username, { sending: true });
    expect(leftRunning(run)).toEqual({ 'me@sit': '0Af1' });
    expect(leftText([uat, sit], leftRunning(run))).toEqual(['sit: deployment 0Af1 may still be running there']);
  });
  it('trying one org again after a stop starts only that one', () => {
    let run = ended(start(), uat, 'Succeeded');
    run = stopRun(sendingRow(run, sit.username));
    run = ended(run, sit, 'Canceled');
    run = sendingRow(run, sit.username);
    expect(row(run, sit)).toMatchObject({ stops: 0, id: null, info: null });
    expect(mayStart(run)).toEqual([]);
  });
});

describe('the first error', () => {
  it('uses the deploy doctor’s words, or Salesforce’s', () => {
    expect(firstError(done('Succeeded'))).toBeNull();
    expect(firstError(done('InProgress', { failures: [{ problem: 'x' }] }))).toBeNull();
    expect(firstError(done('Failed', { failures: [{ type: 'ApexClass', name: 'W', problem: 'careful', problemType: 'Warning' }, { type: 'ApexClass', name: 'A', problem: 'Variable does not exist: total', problemType: 'Error' }] }))).toMatch(/^A \(apex class\): The code uses total/);
    expect(firstError(done('Failed', { failures: [{ type: 'Flow', name: 'F', problem: 'Something nobody knows', problemType: 'Error' }] }))).toBe('F (flow): Something nobody knows');
    expect(firstError(done('Failed', { testFailures: [{ name: 'T', method: 'works', message: 'odd' }] }))).toBe('T.works: odd');
    expect(firstError(done('Failed', { coverageWarnings: [{ name: 'A', message: 'low' }] }))).toContain('starting with A');
    expect(firstError(done('Failed', { errorMessage: 'UNKNOWN_EXCEPTION' }))).toBe('UNKNOWN_EXCEPTION');
    expect(firstError(done('Canceled'))).toMatch(/kept none/);
    expect(firstError(done('Failed'))).toMatch(/gave no reason/);
  });
});
