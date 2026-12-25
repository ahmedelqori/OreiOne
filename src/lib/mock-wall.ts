// Mission Control for the browser preview: deployments that move while you watch.

import type { MockOrgRef } from './mock-orginfo';

const MIN = 60_000;
const BORN = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();

/** One that started `ago` ms before the preview opened and takes `takes` ms. */
function moving(id: string, now: number, ago: number, takes: number, o: { by: string; parts: number; tests: number; checkOnly?: boolean }) {
  const started = BORN - ago;
  const share = Math.min(1, (now - started) / takes);
  const done = Math.floor(share * (o.parts + o.tests));
  const over = share >= 1;
  return {
    id,
    status: over ? 'Succeeded' : 'InProgress',
    kind: 'Api',
    checkOnly: !!o.checkOnly,
    created: iso(started),
    started: iso(started),
    completed: over ? iso(started + takes) : null,
    createdBy: o.by,
    components: { total: o.parts, deployed: Math.min(done, o.parts), errors: 0 },
    tests: { total: o.tests, completed: Math.max(0, done - o.parts), errors: 0 },
  };
}
const ended = (id: string, minutesAgo: number, by: string, status: string, over: object = {}) => ({ id, status, kind: 'Api', checkOnly: false, created: iso(BORN - (minutesAgo + 3) * MIN), started: iso(BORN - (minutesAgo + 3) * MIN), completed: iso(BORN - minutesAgo * MIN), createdBy: by, components: { total: 12, deployed: status === 'Failed' ? 11 : 12, errors: status === 'Failed' ? 1 : 0 }, tests: { total: 0, completed: 0, errors: 0 }, ...over });

const day = (key: string, minutesAgo: number[], by: string) => minutesAgo.map((m, i) => ended(`0AfWall${key}d${i}`, m, by, 'Succeeded', { started: iso(BORN - (m + 6 + ((m * 7) % 23)) * MIN) }));

const jobs = (...names: string[]) => names.map((name, i) => ({ id: `707r${name}`, name, type: i % 2 ? 'Queueable' : 'BatchApex', done: i % 2 ? 0 : 12 + i * 9, total: i % 2 ? 0 : 60 }));

export function mockWall(o: MockOrgRef, limits: { name: string; max: number; remaining: number }[]) {
  const now = Date.now();
  const limit = (name: string) => limits.find((l) => l.name === name) ?? null;
  const base = { limits: { api: limit('DailyApiRequests'), data: limit('DataStorageMB'), files: limit('FileStorageMB') }, running: jobs('PointsAccrualQueue'), failed: [] as object[], deploys: [] as object[], tests: { status: 'Completed', at: iso(BORN - 200 * MIN), total: 212, done: 212, failed: 0 }, coverage: 84, people: 12 };
  if (/uat$/.test(o.username)) return { ...base, running: jobs('PartnerSync', 'TierReviewBatch', 'EmailQueue'), people: 34, deploys: [moving('0AfWallUat1', now, 40_000, 100_000, { by: 'Dana Whitfield', parts: 84, tests: 46 }), ended('0AfWallUat2', 95, 'Alex Morgan', 'Succeeded', { checkOnly: true }), ...day('U', [170, 260, 410, 1130, 1290], 'Dana Whitfield')] };
  if (/full$/.test(o.username)) return { ...base, limits: { ...base.limits, data: { max: 5120, remaining: 210 } }, running: jobs('DataLoadBatch'), people: 9, coverage: 61, tests: { status: 'Completed', at: iso(BORN - 47 * MIN), total: 208, done: 208, failed: 6 }, failed: [{ id: '707a', name: 'NightlySync', at: iso(BORN - 22 * MIN) }, { id: '707b', name: 'PointsExpiryBatch', at: iso(BORN - 190 * MIN) }], deploys: [ended('0AfWallFull1', 48, 'Priya Raman', 'Failed'), ended('0AfWallFull2', 230, 'Priya Raman', 'Succeeded', { checkOnly: true }), ...day('F', [380, 1210], 'Priya Raman')] };
  if (o.username === 'admin@acme.example') return { ...base, running: jobs('AccrualBatch', 'RedemptionQueue', 'StatementBatch', 'VoucherSync', 'CaseRouting', 'NightlyRollup', 'MailQueue'), people: 71, coverage: 88, deploys: [moving('0AfWallProd1', now, 20_000, 160_000, { by: 'Sam Okafor', parts: 31, tests: 212, checkOnly: true }), ended('0AfWallProd2', 60 * 5, 'Sam Okafor', 'Succeeded', { started: iso(BORN - 325 * MIN) }), ended('0AfWallProd3', 60 * 6, 'Sam Okafor', 'Succeeded', { checkOnly: true }), ...day('P', [1180], 'Sam Okafor')] };
  return { ...base, deploys: [ended('0AfWallDev1', 14, 'Alex Morgan', 'Succeeded', { kind: 'Changeset', changeSet: 'Brokers page' }), ...day('D', [62, 120, 205, 330, 455, 1090, 1165, 1320], 'Alex Morgan')] };
}

export function mockChanges(o: MockOrgRef) {
  if (/full$/.test(o.username)) return [{ id: '0Ym1', at: iso(BORN - 31 * MIN), by: 'Priya Raman', section: 'Manage Users', what: 'Changed permission set Broker Access: enabled Edit on Property' }];
  if (o.username === 'admin@acme.example') return [{ id: '0Ym2', at: iso(BORN - 72 * MIN), by: 'Dana Whitfield', section: 'Session Settings', what: 'Changed session timeout from 2 hours to 4 hours' }, { id: '0Ym3', at: iso(BORN - 260 * MIN), by: 'Sam Okafor', section: 'Manage Users', what: 'Activated user Lee Tran' }];
  if (/uat$/.test(o.username)) return [{ id: '0Ym4', at: iso(BORN - 18 * MIN), by: 'Alex Morgan', section: 'Flows', what: 'Activated flow version 14 of Points Expiry Reminder' }];
  return [];
}
