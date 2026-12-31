// Every cloud's description, and every cloud on the sample org: each finds something good and
// something bad there, so a click in the preview shows what the page does.

import { describe, expect, it } from 'vitest';
import { mockClouds, describeSample } from '../mock-clouds';
import { on, at } from '../mock-soql';
import { lintSoql } from '../soql-lint';
import type { Row } from '../loyalty';
import { oldData, slow } from './analytics';
import { short } from './consumer-goods';
import { crowded, freeSeats } from './education';
import { infoOf } from './engine';
import { CLOUDS } from './index';
import { outside } from './insurance';
import { compareKind, findRecords, forOrg, readCheck, readKind, readNum, readOrg, readPlace, readStory, reader } from './load';
import { behind } from './manufacturing';
import { overbooked } from './media';
import { twice } from './net-zero';
import { broken, calls } from './omnistudio';
import { overpaid } from './public-sector';
import { mentions, questions } from './questions';
import { badTiers, sameOrder, unusual } from './revenue';

const now = new Date();
const ask = (username: string) => async (path: string) => {
  const a = mockClouds(username, 'GET', new URL(path.startsWith('/') ? path : `/services/data/v66.0/${path}`, 'https://acme.example'));
  if (!a) throw new Error(`Nobody answers ${path}`);
  if (a.status < 300) return a.json;
  const e = (a.json as { errorCode: string; message: string }[])[0];
  throw Object.assign(new Error(e.message), { name: e.errorCode });
};
const PROD = ask('admin@acme.example');
const UAT = ask('admin@acme.example.uat');
const pages = CLOUDS.filter((c) => c.numbers.length);
const inOrg = pages.filter((c) => !['slack', 'mulesoft', 'heroku', 'informatica', 'tableau-server'].includes(c.key));

describe('the descriptions', () => {
  it('have keys of their own', () => {
    const twiceIn = (keys: string[]) => keys.filter((k, i) => keys.indexOf(k) !== i);
    expect(twiceIn(CLOUDS.map((c) => c.key))).toEqual([]);
    for (const c of CLOUDS) for (const list of [c.numbers, c.checks, c.setup]) expect(twiceIn((list as readonly { key: string }[]).map((x) => x.key)), c.key).toEqual([]);
  });

  it('say what a finding means in one and in many, why it matters and what to do', () => {
    for (const c of pages)
      for (const k of c.checks) {
        const from = `${c.key} ${k.key}`;
        expect(k.say.every((s) => s.length > 8 && !/[.!]$/.test(s)), from).toBe(true);
        expect([k.why, k.todo].every((s) => /[.)]$/.test(s)), from).toBe(true);
        expect([k.title, ...k.say, k.why, k.todo].join(' '), from).not.toMatch(/['"]|\bplease\b/i);
      }
  });

  it.each(pages.map((c) => [c.key, c] as const))('%s asks questions Salesforce can read', (_, c) => {
    // The sample's fields come from the questions, so this proves the syntax. The names were checked against the documentation.
    const mine = forOrg(c, { licenses: [], objects: new Set() }, now);
    const fields = new Map<string, ReturnType<typeof infoOf> | null>();
    const look = (o: string) => { if (!fields.has(o)) { const d = describeSample(o); fields.set(o, d && infoOf(d)); } return fields.get(o) ?? 'error'; };
    for (const v of c.prefixes?.length ? c.prefixes : ['']) {
      const text = JSON.stringify(questions(mine)).replaceAll('{v}', v);
      for (const q of JSON.parse(text) as ReturnType<typeof questions>) expect(lintSoql(q.soql, { describe: look }).problems.filter((p) => p.severity === 'error' && !/has no|don’t know|doesn’t exist/.test(p.message)).map((p) => p.message), `${q.from}: ${q.soql}`).toEqual([]);
    }
    expect(mentions(c).filter((m) => !/^\w+(\.\w+)*$/.test(m))).toEqual([]);
  });
});

describe('on the sample org', async () => {
  const org = await readOrg(PROD, CLOUDS);
  const there = await readOrg(UAT, CLOUDS);

  it.each(inOrg.map((c) => [c.key, c] as const))('%s has something good and something bad', async (_, raw) => {
    const c = forOrg(raw, org, now);
    const r = reader(PROD);
    const place = await readPlace(r, c, org, now);
    expect(place.standing).toBe('used');
    const numbers = await Promise.all(c.numbers.map((n) => readNum(r, n, now)));
    expect(numbers.filter((n) => 'gone' in n)).toEqual([]);
    expect(numbers.filter((n) => 'n' in n && n.n > 0).length).toBeGreaterThan(numbers.length / 2);
    const checks = await Promise.all(c.checks.map((k) => readCheck(r, k, now)));
    expect(checks.filter((k) => 'gone' in k)).toEqual([]);
    expect(checks.some((k) => 'n' in k && k.n > 0)).toBe(true);
    expect(checks.some((k) => 'n' in k && !k.n)).toBe(true);
    const setup = await Promise.all(c.setup.map((k) => readKind(r, k)));
    expect(setup.filter((k) => 'gone' in k)).toEqual([]);
    expect(setup.some((k) => 'rows' in k && k.rows.length)).toBe(true);
    for (const s of c.stories ?? []) {
      const found = await findRecords(r, s, '');
      if ('gone' in found) throw new Error(found.gone);
      expect(found.rows.length).toBeGreaterThan(0);
      const told = await readStory(r, s, String(found.rows[0].Id), now);
      expect('events' in told && told.events.length).toBeGreaterThan(0);
      if ('events' in told) for (const e of told.events) expect(e.what).not.toMatch(/undefined|null|NaN|\{/);
    }
  });

  it('compares with the test org by name, never failing for what one of them lacks', async () => {
    let all = 0;
    for (const raw of inOrg) {
      const [a, b] = [reader(PROD), reader(UAT)];
      for (const k of forOrg(raw, org, now).setup) {
        const x = await compareKind(a, b, k, { here: 'Production', there: 'UAT' }, now);
        if ('list' in x) all += x.list.length;
      }
    }
    expect(all).toBeGreaterThan(20);
  });

  it('shows every standing in the test org', async () => {
    const r = reader(UAT);
    const seen = new Set((await Promise.all(CLOUDS.map((c) => readPlace(r, forOrg(c, there, now), there, now)))).map((p) => p.standing));
    expect([...seen].sort()).toEqual(['idle', 'none', 'ready', 'used']);
  });

  it('leaves the requests of other pages alone', () => {
    const q = (soql: string, path = 'query') => mockClouds('admin@acme.example', 'GET', new URL(`/services/data/v66.0/${path}?q=${encodeURIComponent(soql)}`, 'https://acme.example'));
    expect(q('SELECT Id, Name FROM Account LIMIT 10')).toBeNull();
    expect(q('SELECT Id, Name, ApiVersion, LengthWithoutComments FROM ApexClass ORDER BY Name LIMIT 100', 'tooling/query')).toBeNull();
    expect(q('SELECT Id, Operation, Status, StartTime FROM ApexLog ORDER BY StartTime DESC LIMIT 20', 'tooling/query')).toBeNull();
    expect(mockClouds('admin@acme.example', 'PATCH', new URL('https://acme.example/services/data/v66.0/query?q=x'))).toBeNull();
    expect(mockClouds('admin@acme.example', 'GET', new URL('https://acme.example/services/data/v66.0/limits/'))).toBeNull();
  });
});

describe('the rules that need more than a query', () => {
  it('finds a discount far above what the product usually gets', () => {
    const line = (p: string, d: number, days = -1): Row => ({ P: p, D: d, CreatedDate: at(days) });
    const usual = [8, 9, 10, 11, 10].map((d) => line('a', d));
    expect(unusual([...usual, line('a', 40)], 'P', 'D', now)).toMatchObject([{ D: 40, usual: '10%' }]);
    expect(unusual([...usual, line('a', 40, -30)], 'P', 'D', now)).toEqual([]);
    expect(unusual([line('b', 1), line('b', 60)], 'P', 'D', now)).toEqual([]);
  });

  it('finds price steps with a hole or on top of each other', () => {
    const t = (LowerBound: number, UpperBound: number | null, PriceAdjustmentScheduleId = 's'): Row => ({ LowerBound, UpperBound, PriceAdjustmentScheduleId });
    expect(badTiers([t(1, 10), t(11, 20), t(20, null)])).toEqual([]);
    expect(badTiers([t(30, null), t(1, 10)])).toMatchObject([{ LowerBound: 30, problem: 'Nothing between 10 and 30' }]);
    expect(badTiers([t(1, 10), t(5, 20)])).toMatchObject([{ problem: 'Overlaps the step before it' }]);
    expect(badTiers([t(1, null), t(5, 20)])).toMatchObject([{ problem: 'Overlaps the open step before it' }]);
    expect(badTiers([t(1, 10), t(50, null, 'other')])).toEqual([]);
  });

  it('finds rules that run at the same moment', () => {
    expect(sameOrder([{ e: 'On', o: 1 }, { e: 'On', o: 1 }, { e: 'After', o: 1 }, { e: 'On', o: null }, { e: 'On', o: null }], 'e', 'o')).toHaveLength(2);
  });

  it('reads what an OmniScript step calls, also when its settings are text in text', () => {
    expect(calls('{"integrationProcedureKey":"Policy_Read","preTransformBundle":"","bundle":"%name%"}')).toEqual({ procedures: ['Policy_Read'], mappers: [] });
    expect(calls('{\\"bundle\\": \\"SaveClaim\\"}')).toEqual({ procedures: [], mappers: ['SaveClaim'] });
  });

  it('finds a step that calls something the org doesn’t have or has switched off', () => {
    const n = { type: 'Type', sub: 'SubType', language: 'Language', version: 'V', active: 'On', procedure: 'Is', settings: 'Set', up: 'Up' } as unknown as Parameters<typeof broken>[3];
    const step = (Set: object): Row => ({ Id: '1', Set: JSON.stringify(Set), Up: { Type: 'Claim', SubType: 'Start' } });
    const scripts = [{ Type: 'Policy', SubType: 'Read', Is: true, On: true }, { Type: 'Policy', SubType: 'Cancel', Is: true, On: false }];
    const found = broken([step({ integrationProcedureKey: 'Policy_Read' }), step({ integrationProcedureKey: 'Policy_Cancel' }), step({ integrationProcedureKey: 'Policy_Gone' }), step({ bundle: 'Load' })], scripts, [{ Name: 'Read' }], n);
    expect(found.map((f) => f.problem)).toEqual(['Policy_Cancel has no active version', 'Policy_Gone isn’t in this org', 'Data mapper Load isn’t in this org']);
  });

  it('finds runs that took far longer than usual, once there are enough to know', () => {
    const run = (duration: number, status = 'Success'): Row => ({ label: 'Sync', jobType: 'datasync', status, duration });
    expect(slow([run(600), run(620), run(640), run(3000)])).toHaveLength(1);
    expect(slow([run(600), run(620), run(3000)])).toEqual([]);
    expect(slow([run(10), run(10), run(10), run(100)])).toEqual([]);
    expect(slow([run(600), run(620), run(640), run(3000, 'Failure')])).toEqual([]);
  });

  it('finds dashboards people open that show old data', () => {
    const board = (last: number): Row => ({ id: 'd', lastAccessedDate: at(last), datasets: [{ id: 's' }] });
    const set = (days: number, datasetType = 'default'): Row => ({ id: 's', label: 'Orders', datasetType, dataRefreshDate: at(days) });
    expect(oldData([board(-1)], [set(-20)], now)).toMatchObject([{ dataset: 'Orders' }]);
    expect(oldData([board(-1)], [set(-2)], now)).toEqual([]);
    expect(oldData([board(-60)], [set(-20)], now)).toEqual([]);
    expect(oldData([board(-1)], [set(-20, 'Live')], now)).toEqual([]);
  });

  it('finds losses outside the policy’s dates, and says nothing without the dates', () => {
    const claim = (LossDate: string | null, PolicyNumber: Row | null): Row => ({ LossDate, PolicyNumber });
    const policy = { EffectiveDate: at(-100), ExpirationDate: at(100) };
    expect([claim(at(-200), policy), claim(at(-5), policy), claim(at(200), policy), claim(null, policy), claim(at(-5), null)].map(outside)).toEqual([true, false, true, false, false]);
  });

  it('finds agreements far behind their plan', () => {
    const p = (TotalActualQuantity: number, from = -50): Row => ({ TotalPlannedQuantity: 100, TotalActualQuantity, SalesAgreement: { StartDate: on(from), EndDate: on(from + 100) } });
    expect(behind([p(10), p(45), p(0, -5)], now)).toMatchObject([{ TotalActualQuantity: 10, reached: 10 }]);
    expect(behind([{ TotalPlannedQuantity: 0, TotalActualQuantity: 0, SalesAgreement: { StartDate: on(-50), EndDate: on(50) } }], now)).toEqual([]);
  });

  it('compares two fields of one record, which a query can’t', () => {
    expect(short([{ TargetIntegerValue: 6, ActualIntegerValue: 2 }, { TargetIntegerValue: 6, ActualIntegerValue: null }, { TargetDecimalValue: 1.5, ActualDecimalValue: 1.5 }])).toMatchObject([{ target: 6, actual: 2 }]);
    expect(overbooked([{ TotalCapacity: 10, BookedCount: 12 }, { TotalCapacity: 0, BookedCount: 3 }, { TotalCapacity: 10, BookedCount: 10 }])).toHaveLength(1);
    expect(overpaid([{ TotalApprovedAmount: 10, TotalPaidAmount: 11 }, { TotalApprovedAmount: null, TotalPaidAmount: 11 }])).toHaveLength(1);
    expect(crowded([{ EnrolleeCount: 31, EnrollmentCapacity: 30 }, { EnrolleeCount: 30, EnrollmentCapacity: 30 }])).toHaveLength(1);
    expect(freeSeats([{ WaitlistCount: 2, EnrolleeCount: 20, EnrollmentCapacity: 30 }, { WaitlistCount: 2, EnrolleeCount: 30, EnrollmentCapacity: 30 }])).toHaveLength(1);
  });

  it('finds energy bills for the same days, building and fuel', () => {
    const bill = (StartDate: string, EndDate: string, FuelType = 'Electricity'): Row => ({ StnryAssetEnvrSrcId: 'b', FuelType, StartDate, EndDate });
    expect(twice([bill('2026-01-01', '2026-01-31'), bill('2026-02-01', '2026-02-28'), bill('2026-01-15', '2026-02-14', 'Gas')])).toEqual([]);
    expect(twice([bill('2026-01-01', '2026-03-31'), bill('2026-02-01', '2026-02-28'), bill('2026-03-15', '2026-04-30')])).toHaveLength(2);
  });
});
