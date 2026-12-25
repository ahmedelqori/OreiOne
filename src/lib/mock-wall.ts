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

export function mockWall(o: MockOrgRef, limits: { name: string; max: number; remaining: number }[]) {
  const now = Date.now();
  const limit = (name: string) => limits.find((l) => l.name === name) ?? null;
  const base = { limits: { api: limit('DailyApiRequests'), data: limit('DataStorageMB'), files: limit('FileStorageMB') }, running: 0, failed: [] as object[], deploys: [] as object[] };
  if (/uat$/.test(o.username)) return { ...base, running: 3, deploys: [moving('0AfWallUat1', now, 40_000, 100_000, { by: 'Dana Whitfield', parts: 84, tests: 46 }), ended('0AfWallUat2', 95, 'Alex Morgan', 'Succeeded', { checkOnly: true })] };
  if (/full$/.test(o.username)) return { ...base, limits: { ...base.limits, data: { max: 5120, remaining: 210 } }, running: 1, failed: [{ id: '707a', name: 'NightlySync', at: iso(BORN - 22 * MIN) }, { id: '707b', name: 'PointsExpiryBatch', at: iso(BORN - 190 * MIN) }], deploys: [ended('0AfWallFull1', 48, 'Priya Raman', 'Failed')] };
  if (o.username === 'admin@acme.example') return { ...base, running: 7, deploys: [moving('0AfWallProd1', now, 20_000, 160_000, { by: 'Sam Okafor', parts: 31, tests: 212, checkOnly: true }), ended('0AfWallProd2', 60 * 5, 'Sam Okafor', 'Succeeded')] };
  return { ...base, deploys: [ended('0AfWallDev1', 14, 'Alex Morgan', 'Succeeded', { kind: 'Changeset', changeSet: 'Brokers page' })] };
}
