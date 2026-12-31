// Reading for the Journeys page: which questions are asked, in what order, and what
// happens when one of them has no answer. The rest still shows then.

import type { Backend } from './backend';
import { noDataCloud, type Row as CloudRow } from './datacloud';
import { DAY, HOUR, LIMITS, type Period } from './journeys';
import { mceJourney, picked, reachedSends, readDetail, readSends, readSteps, remember, type Detail, type Given, type Memory, type Picked, type Send } from './journeys-mce';
import {
  alwaysOn, AT_ONCE, caughtSql, countsOf, daysSoql, defKey, errorsSql, exactRunsSql, exactStepsSql, hasSends, lastSoql, lifeStepsSoql, linksSql, livesSoql, neededDefs, readDays, readDef, readErrors, readExact, readLast, readLinks, readLives, readReasons, readRecords, readResultDays, readResults, readRuns, readSeen, readStepRuns, reasonsSql, RECORDS, resultDaysSql, resultsSql, runsSoql, seenSql, stepIds, stepsSoql, versionsSoql,
  type Channel, type Cloud, type Def, type Exact, type More, type Read, type Rec, type Runs, type VersionDay,
} from './journeys-next';
import type { Row } from './loyalty';
import { readJourneys } from './marketing';
import { errorText } from './types';

export interface Failure {
  what: string;
  error: unknown;
}
export interface Ask {
  soql: (q: string, tooling?: boolean) => Promise<Row[]>;
  get: (path: string) => Promise<unknown>;
  sql: (q: string) => Promise<CloudRow[]>;
}

/** Runs `job` for each, four at a time. */
async function each<T, R>(items: readonly T[], job: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  const left = items.map((x, i) => [x, i] as const);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let x = left.shift(); x; x = left.shift()) out[x[1]] = await job(x[0]);
  }));
  return out;
}

export interface Loaded {
  read: Read;
  failed: Failure[];
  /** When it was asked, so every part speaks of the same moment. */
  now: number;
  period: Period;
}

/** What Salesforce counted. Only a missing list of journeys is the end: without the rest, there's less to say. */
export async function loadNext(ask: Ask, period: Period, now = Date.now()): Promise<Loaded> {
  const records = readRecords(await ask.soql(RECORDS));
  const failed: Failure[] = [];
  const all = async (what: string, of: readonly string[], soql: (ids: string[]) => string): Promise<Row[] | null> => {
    try {
      return (await each(Array.from({ length: Math.ceil(of.length / AT_ONCE) }, (_, i) => of.slice(i * AT_ONCE, (i + 1) * AT_ONCE)), (ids) => ask.soql(soql(ids)))).flat();
    } catch (error) {
      failed.push({ what, error });
      return null;
    }
  };
  const [middle, from] = [now - period * DAY, now - 2 * period * DAY];
  const [always, others] = [true, false].map((x) => records.filter((r) => alwaysOn(r) === x).map((r) => r.id));
  const [runs, runsBefore, steps, stepsBefore, last, lastEntry, lives] = await Promise.all([
    all('the runs of this period', others, (ids) => runsSoql(ids, middle, now)),
    all('the runs of the period before', others, (ids) => runsSoql(ids, from, middle)),
    all('the steps people came to', others, (ids) => stepsSoql(ids, middle, now)),
    all('the steps of the period before', others, (ids) => stepsSoql(ids, from, middle)),
    all('the last runs', others, (ids) => lastSoql(ids, false)),
    all('when people last entered', others, (ids) => lastSoql(ids, true)),
    all('the journeys that are always on', always, livesSoql),
  ]);
  const read: Read = { records, runs: { now: runs && readRuns(runs), before: runsBefore && readRuns(runsBefore) }, steps: { now: steps && readStepRuns(steps), before: stepsBefore && readStepRuns(stepsBefore) }, last: last && readLast(last), lastEntry: lastEntry && readLast(lastEntry), defs: new Map(), days: new Map(), lives: lives && readLives(lives, from, middle), lifeSteps: null, exact: null };
  const ran = [...(read.runs.now ?? []), ...(read.runs.before ?? []), ...inUse(read)];
  const [defs, lifeSteps] = await Promise.all([
    loadDefs(ask, records, neededDefs(records, ran)),
    all('the steps people came to', (read.lives ?? []).filter((l) => l.now).map((l) => l.id), lifeStepsSoql),
    each(failingOf(read.runs.now ?? []), async (id) => {
      try {
        read.days.set(id, readDays(await ask.soql(daysSoql(id, middle, now))));
      } catch (error) {
        failed.push({ what: 'the days it failed on', error });
      }
    }),
  ]);
  read.defs = defs.defs;
  read.lifeSteps = lifeSteps && readStepRuns(lifeSteps);
  failed.push(...defs.failed);
  return { read, failed, now, period };
}

/** The versions of journeys that are always on whose runs count for one of the two periods. */
export const inUse = (read: Read) => (read.lives ?? []).filter((l) => l.now || l.before);

/** The numbers of these for exactly the period: two questions for all of them, as Data Cloud costs credits. */
export async function loadExact(ask: Ask, l: Loaded): Promise<Exact> {
  const lives = inUse(l.read);
  const [middle, from] = [l.now - l.period * DAY, l.now - 2 * l.period * DAY];
  const [runs, steps] = await Promise.all([exactRunsSql, exactStepsSql].map((sql) => ask.sql(sql(lives, from, middle, l.now))));
  // That's where an answer is cut, and a part of the numbers would pass for all of them.
  if (Math.max(runs.length, steps.length) >= 10_000) throw new Error('Data Cloud has more about these journeys than OreiOne reads at once. Choose a shorter period.');
  return readExact(lives, runs, steps);
}

function failingOf(runs: readonly Runs[]): string[] {
  const all = new Map<string, { entered: number; errors: number }>();
  for (const r of runs) all.set(r.rec, { entered: (all.get(r.rec)?.entered ?? 0) + r.entered, errors: (all.get(r.rec)?.errors ?? 0) + r.errors });
  return [...all].filter(([, x]) => x.entered >= LIMITS.people && x.errors / x.entered >= LIMITS.share).map(([id]) => id);
}

async function loadDefs(ask: Ask, records: readonly Rec[], needed: ReadonlySet<string>): Promise<{ defs: Map<string, Def>; failed: Failure[] }> {
  const defs = new Map<string, Def>();
  const failed: Failure[] = [];
  const definitions = [...new Set(records.map((r) => r.definition).filter((d) => [...needed].some((k) => k.startsWith(d.slice(0, 15)))))];
  try {
    const ids: { id: string; key: string }[] = [];
    for (let i = 0; i < definitions.length; i += 100)
      for (const r of await ask.soql(versionsSoql(definitions.slice(i, i + 100)), true)) {
        const key = defKey(String(r.DefinitionId), Number(r.VersionNumber));
        if (needed.has(key)) ids.push({ id: String(r.Id), key });
      }
    await each(ids, async ({ id, key }) => {
      try {
        defs.set(key, readDef((await ask.get(`tooling/sobjects/Flow/${id}`)) as Row));
      } catch (error) {
        failed.push({ what: 'the steps of a flow', error });
      }
    });
  } catch (error) {
    failed.push({ what: 'the flows’ versions', error });
  }
  return { defs, failed: failed.slice(0, 1) };
}

/** What Data Cloud says about the messages. First what's there at all, so an empty org is asked no more. */
export async function loadCloud(ask: Ask, period: Period, now: number): Promise<Cloud> {
  const [middle, from] = [now - period * DAY, now - 2 * period * DAY];
  const errors: unknown[] = [];
  const quiet = async <T>(job: Promise<T[]>): Promise<T[]> => job.catch((e: unknown) => (errors.push(e), []));
  const seen = (await Promise.all((['email', 'message'] as const).map((c) => quiet(ask.sql(seenSql(c)).then((r) => readSeen(c, r)))))).flat();
  const channels = (['email', 'message'] as Channel[]).filter((c) => hasSends(seen, c));
  const results = (await Promise.all(channels.map((c) => quiet(ask.sql(resultsSql(seen, c, from, middle)).then(readResults))))).flat();
  const e = errors[0];
  const failed = e === undefined ? null : noDataCloud(e) ? 'This org has no Data Cloud, or you can’t use it: what became of messages is only there.' : /does not exist/i.test(errorText(e)) ? 'Data Cloud has no results of messages here: Marketing Cloud Next isn’t set up in its default data space.' : `Data Cloud couldn’t be read: ${errorText(e)}`;
  return { seen, results, failed };
}

/** What the page of one journey needs. Each part can fail by itself. */
export async function loadMore(ask: Ask, l: Loaded, cloud: Cloud | null, rec: Rec): Promise<{ more: More; failed: Failure[] }> {
  const failed: Failure[] = [];
  const part = async <T>(what: string, job: () => Promise<T[]>): Promise<T[]> => job().catch((error: unknown) => (failed.push({ what, error }), []));
  const middle = l.now - l.period * DAY;
  const steps = stepIds(l.read, rec);
  const c = countsOf(l.read, rec);
  const versions = [...new Set(c.runs.now?.map((r) => r.id))];
  const [failedRuns, failedSteps] = [sum(c.runs.now), sum(c.steps.now)];
  const seen = cloud?.seen ?? [];
  const known = new Set(cloud?.results.map((r) => r.step));
  const channels = steps.some((s) => known.has(s)) ? (['email', 'message'] as Channel[]).filter((c) => hasSends(seen, c)) : [];
  const both = <T>(what: string, sql: (c: Channel) => string, read: (rows: CloudRow[]) => T[]) => Promise.all(channels.map((c) => part(what, () => ask.sql(sql(c)).then(read)))).then((x) => x.flat());
  const [days, resultDays, reasons, links, errors, caught] = await Promise.all([
    alwaysOn(rec) ? [] : part<VersionDay>('its days', async () => readDays(await ask.soql(daysSoql(rec.id, middle, l.now)))),
    both('the messages by day', (c) => resultDaysSql(seen, c, middle, steps), readResultDays),
    both('why messages weren’t sent', (c) => reasonsSql(seen, c, middle, steps), readReasons),
    both('the links people clicked', (c) => linksSql(seen, c, middle, steps), readLinks),
    // Only for a journey that failed for someone, or whose flow caught an error, and that has runs in Data Cloud.
    !cloud?.failed && c.has !== 0 && failedRuns ? part('why it failed', () => ask.sql(errorsSql(versions, middle, l.now)).then(readErrors)) : [],
    !cloud?.failed && c.has !== 0 && failedSteps > failedRuns ? part('what failed on the way', () => ask.sql(caughtSql(versions, middle, l.now)).then(readReasons)) : [],
  ]);
  return { more: { days, resultDays, reasons, links, errors, caught }, failed };
}
const sum = (rows: readonly { errors: number }[] | null) => (rows ?? []).reduce((n, r) => n + r.errors, 0);

// ---------------------------------------------------------------------------
// Marketing Cloud Engagement
// ---------------------------------------------------------------------------

export interface McLoaded {
  journeys: { picked: Picked; detail: Detail | null; failed: string }[];
  /** Journeys that weren't read: there are more than this page asks for. */
  left: number;
  sends: Map<string, Send> | null;
  sendsFailed: string;
  /** Whether a send is paused couldn't be read. */
  statesFailed: string;
  lastHour: Map<string, number>;
  memory: Memory;
  failed: Failure[];
  now: number;
}

export async function loadMce(b: Pick<Backend, 'marketingJourneys' | 'marketingJourney' | 'marketingSends' | 'marketingJourneyHistory'>, account: string, memory: Memory, now = Date.now()): Promise<McLoaded> {
  const failed: Failure[] = [];
  const [newest, running] = await Promise.all([
    b.marketingJourneys(account, false),
    b.marketingJourneys(account, true).catch((error: unknown) => (failed.push({ what: 'which older versions still run', error }), null)),
  ]);
  const { list, left } = picked(readJourneys(newest.items, running?.items ?? null), now);
  const journeys = await each(list, async (p) => {
    try {
      return { picked: p, detail: readDetail(await b.marketingJourney(account, p.id, p.version)), failed: '' };
    } catch (e) {
      return { picked: p, detail: null, failed: errorText(e) };
    }
  });
  const keys = [...new Set(journeys.flatMap((j) => j.detail?.mails.map((m) => m.send) ?? []).filter(Boolean))];
  let [sends, sendsFailed, statesFailed]: [Map<string, Send> | null, string, string] = [new Map(), '', ''];
  if (keys.length)
    try {
      const got = await b.marketingSends(account, keys);
      sends = readSends(got.items, got.states);
      statesFailed = got.unread ?? '';
    } catch (e) {
      [sends, sendsFailed] = [null, errorText(e)];
    }
  // Only where messages wait: who came in the last hour tells whether they wait too long.
  const lastHour = new Map<string, number>();
  const waiting = journeys.filter((j) => j.detail?.mails.some((m) => sends?.get(m.send)?.queued));
  await each(waiting, async (j) => {
    try {
      const r = await b.marketingJourneyHistory(account, j.picked.definition, 1);
      // A history that was cut has fewer people than came, which would be a false alarm.
      if (!r.cut) for (const [send, n] of reachedSends(j.detail!, readSteps(r.csv, now - HOUR, now + HOUR))) lastHour.set(send, n);
    } catch (error) {
      failed.push({ what: `the last hour of ${j.picked.journey.name}`, error });
    }
  });
  return { journeys, left: left + Math.max(0, newest.count - newest.items.length), sends, sendsFailed, statesFailed, lastHour, memory: remember(memory, sends?.values() ?? [], now), failed, now };
}

export const givenOf = (l: McLoaded, j: McLoaded['journeys'][number]): Given => ({ detail: j.detail, failed: j.failed, sends: l.sends, sendsFailed: l.sendsFailed, lastHour: l.lastHour, memory: l.memory });
export const mceList = (l: McLoaded) => l.journeys.map((j) => mceJourney(j.picked, givenOf(l, j), l.now));

