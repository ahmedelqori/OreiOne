// Reading for “Why didn't they get it?”: what's asked about one person, in what order, and
// what isn't, because nothing needs it. Each question to Data Cloud costs credits. A part that
// can't be read leaves the others standing.

import { cloudSql, fromOf, lit, readRecords, readShared, readSources, readSubs, SOURCES_SQL, SUBS_SOQL, whoOf, type Asked, type Person, type Shared, type Who } from './consent';
import { readLakes } from './consent-move';
import { noDataCloud, type Row as CloudRow } from './datacloud';
import { MODELS, readModels } from './datacloud-picture';
import { DAY } from './journeys';
import type { Ask, Failure } from './journeys-load';
import { hasSends, versionsSoql, type Channel, type Rec, type Seen } from './journeys-next';
import {
  countsSoql, eventsSql, formRun, formSql, isTheirs, knownSql, linesOf, linkOf, membersSql, occurrencesSoql, pathOf, placesSql, profilesSql, readCounts, readEvents, readMembers, readOccurrences, readPlaces, readProfiles, readRuns, readSegment, readSetup, readTrail, readWalk, remembered, runsSql, thenOf, time, trailSql, unique, walkSql, wasIn,
  type Facts, type Lately, type Place, type Point, type Run, type Setup, type Trace,
} from './journeys-person';
import type { Row } from './loyalty';

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

export interface Question {
  journey: Rec;
  asked: Asked;
  person: Person | null;
  /** Lists of people that couldn't be read, so “nobody” isn't concluded from the others. */
  unread: Failure[];
  /** Which results of messages Data Cloud has in this org; null when that couldn't be read. */
  seen: readonly Seen[] | null;
  days: number;
  orgId: string;
  /** What was already asked to list their journeys. */
  had?: Lately & { failed: Failure[] };
}

/** One part that fails leaves the others, and once Data Cloud says it isn't there, it's asked no more. */
function reader(ask: Ask, failed: Failure[]) {
  let closed: unknown = null;
  return {
    close: (why: unknown) => void (closed = why),
    part: async <T,>(what: string, job: () => Promise<T>): Promise<T | null> => job().catch((error: unknown) => (failed.push({ what, error }), null)),
    sql: async (q: string): Promise<CloudRow[]> => {
      if (closed) throw closed;
      return ask.sql(q).catch((e: unknown) => {
        if (noDataCloud(e)) closed = e;
        throw e;
      });
    },
  };
}

type Reader = ReturnType<typeof reader>;

async function readLately(r: Reader, who: Who, ids: string[], seen: Question['seen'], channels: readonly Channel[], from: number): Promise<Lately> {
  // An org without any result of a channel is known from the page: it isn't asked again.
  const worth = channels.filter((ch) => (!seen || hasSends(seen, ch)) && (ids.length || (ch === 'email' ? who.emails : who.phones).length));
  const parts = await Promise.all(worth.map((ch) => r.part('what became of messages', async () => readEvents(await r.sql(eventsSql(ch, who, ids, from))))));
  const events = parts.includes(null) ? null : parts.flatMap((x) => x ?? []);
  const theirs = unique((events ?? []).map((e) => e.run));
  const runs = ids.length || theirs.length ? await r.part('their runs', async () => readRuns(await r.sql(runsSql(ids, theirs, from)), ids)) : [];
  return { events, runs };
}

/** Which journeys had this person lately, for whoever hasn't chosen one yet. */
export async function lookAround(ask: Ask, q: Omit<Question, 'journey' | 'had'>, now = Date.now()): Promise<Lately & { failed: Failure[] }> {
  const failed: Failure[] = [];
  const r = reader(ask, failed);
  const who = whoOf(q.asked, q.person);
  const from = now - q.days * DAY;
  const [had, consents] = await Promise.all([readLately(r, who, who.ids, q.seen, ['email', 'message'], from), r.part('their consent in Data Cloud', async () => consentsOf(r, who))]);
  return { ...had, consents, failed };
}
const consentsOf = async (r: Reader, who: Who): Promise<Shared[]> => {
  const sql = cloudSql(who);
  return sql ? readShared(await r.sql(sql)) : [];
};

async function readFlow(ask: Ask, rec: Rec, version: number | null): Promise<Setup> {
  const all = await ask.soql(versionsSoql([rec.definition]), true);
  const flow = all.find((v) => Number(v.VersionNumber) === version) ?? [...all].sort((a, b) => Number(b.VersionNumber) - Number(a.VersionNumber))[0];
  if (!flow) throw new Error('Salesforce shows no version of its flow.');
  return readSetup((await ask.get(`tooling/sobjects/Flow/${text(flow.Id)}`)) as Row);
}

const OBJECTS: Record<string, string> = { Contact: 'Contact', Lead: 'Lead', 'Person account': 'Account' };

/** Asks what the answer for one person and one journey needs, and no more: each question to Data Cloud costs credits. */
export async function lookUp(ask: Ask, q: Question, now = Date.now()): Promise<Facts> {
  const failed = [...q.unread, ...(q.had?.failed ?? [])];
  const r = reader(ask, failed);
  const { journey, person } = q;
  const from = now - q.days * DAY;
  const who = whoOf(q.asked, person);
  const occurrences = await r.part('when the journey ran', async () => readOccurrences(await ask.soql(occurrencesSoql(journey.id, from))));
  let setup = await r.part('the journey’s steps', () => readFlow(ask, journey, occurrences?.[0]?.version ?? journey.active));
  if (setup && setup.space !== 'default') r.close(new Error(`The journey works in the data space “${setup.space}”, and only the default one is read here.`));

  const typed: Point = q.asked.kind === 'phone' ? 'Phone' : 'Email';
  const sent = unique((setup?.messages ?? []).map((m) => m.point ?? '')) as Point[];
  const place = async (point: Point): Promise<Place[]> => {
    const [full, less] = [placesSql(point, who), placesSql(point, who, false)];
    if (!full || !less) return [];
    return readPlaces(point, await r.sql(full).catch((e: unknown) => {
      if (!/LatestBounce/i.test(text((e as Row | null)?.message))) throw e;
      return r.sql(less);
    }));
  };
  // What was typed only matters for finding out who it is.
  const kinds = person && setup ? sent : (unique([typed, ...sent]) as Point[]);
  const placed = await Promise.all(kinds.map((p) => r.part('addresses in Data Cloud', () => place(p))));
  const places = placed.includes(null) ? null : placed.flatMap((x) => x ?? []);
  const sharing = (places ?? []).filter((p) => isTheirs(p, who));
  const facts: Facts = { now, days: q.days, orgId: q.orgId, journey, asked: q.asked, who, person, own: person ? who.ids : unique([...who.ids, ...sharing.map((p) => p.party)]), setup, occurrences, places, events: null, runs: null, run: null, seen: q.seen, failed };

  // Everyone with this address: a segment keeps only one of them, and whose records are joined counts as one.
  const all = unique([...facts.own, ...sharing.map((p) => p.party)]);
  const ran = !occurrences || occurrences.length > 0;
  let path: ReturnType<typeof pathOf>;
  if (setup?.start === 'segment' && ran) {
    const segmentId = setup.segment;
    const [segment, models] = await Promise.all([r.part('the segment', async () => readSegment(await ask.get(`ssot/segments/${segmentId}`))), r.part('Data Cloud’s objects', async () => readModels(await ask.get(MODELS)))]);
    facts.segment = segment;
    path = models && segment ? pathOf(segment.on, models) : undefined;
    const link = models && linkOf(models, /^Unified/.test(segment?.on ?? '') ? segment!.on : undefined);
    facts.profiles = link && all.length ? await r.part('unified profiles', async () => readProfiles(await r.sql(profilesSql(link, all)))) : models ? [] : null;
    const mine = new Set((facts.profiles ?? []).filter((p) => facts.own.includes(p.source)).map((p) => p.id));
    facts.own = unique([...facts.own, ...mine, ...(facts.profiles ?? []).filter((p) => mine.has(p.id)).map((p) => p.source)]);
  }

  const had = q.had ?? { events: [], runs: [], consents: undefined };
  facts.consents = had.consents;
  // What the list asked isn't asked again: only what's filed under IDs that came up since.
  const more = q.had ? facts.own.filter((id) => !who.ids.includes(id)) : facts.own;
  if (journey.logged && ran && (!q.had || more.length)) {
    const now = await readLately(r, q.had ? { ...who, emails: [], phones: [] } : who, more, q.seen, unique((setup?.messages ?? []).map((m) => m.channel)) as Channel[], from);
    facts.events = now.events && had.events && [...had.events, ...now.events];
    facts.runs = now.runs && had.runs && [...had.runs, ...now.runs];
  } else [facts.events, facts.runs] = [had.events, had.runs];
  // A segment keeps one of those who share an address, whoever that is. Any other start is for each of them, so their own comes first.
  const others = all.filter((id) => !facts.own.includes(id));
  const its = (facts.runs ?? []).filter((x) => x.rec === journey.id).sort((a, b) => time(b.began) - time(a.began));
  facts.run = (setup?.start === 'segment' ? undefined : its.find((x) => !others.includes(x.record))) ?? its[0] ?? null;
  const needsConsent = (setup?.messages ?? []).some((m) => m.point && (m.sub !== '' || m.point === 'Phone'));
  if (facts.consents === undefined && ran && (setup?.start === 'form' || needsConsent)) facts.consents = await r.part('their consent in Data Cloud', () => consentsOf(r, who));

  if (!facts.run && setup?.start === 'form' && journey.logged && ran) facts.run = await r.part('the form’s runs', () => tieForm(ask, r, facts, setup!, from));
  if (facts.run) {
    if (setup && facts.run.version !== setup.version) setup = facts.setup = (await r.part('the version they went through', () => readFlow(ask, journey, facts.run!.version))) ?? setup;
    facts.walk = await r.part('the steps of their run', async () => readWalk(await r.sql(walkSql(facts.run!.id))));
  } else if (facts.segment?.published && facts.segment.history && path !== undefined && all.length && remembered(occurrences?.[0]?.at ?? '', now)) {
    // One published long ago is looked up from then.
    const [segment, by, since] = [facts.segment, path, Math.min(from, time(facts.segment.published) - DAY)];
    facts.members = await r.part('who was in the segment', async () => readMembers(await r.sql(membersSql(segment, by, all, since))));
    // Without their own run, the start they were in the segment for says how far everyone came.
    const mine = linesOf(facts.members ?? [], facts.own);
    facts.start = occurrences?.find((o, i) => wasIn(mine, o.at, occurrences[i - 1]?.at ?? '', !!setup?.publishes));
    if (facts.start) facts.counts = await r.part('how far people came', async () => readCounts(await ask.soql(countsSoql(facts.start!.id))));
  }
  if (!facts.run && !facts.counts && journey.logged && ran) facts.known = await r.part('the journey’s runs in Data Cloud', async () => Number((await r.sql(knownSql(journey.id, from)))[0]?.n) || 0);

  // Consent only matters for a message that didn't go out.
  if (needsConsent && ran && !facts.events?.some((e) => e.run === facts.run?.id && e.kind === 'sent')) {
    // Where consent comes from only matters without an answer of the consent service itself.
    const subs = setup!.messages.map((m) => (m.sub ?? '').slice(0, 15));
    const settled = facts.consents?.some((x) => subs.includes(x.sub.slice(0, 15)) && fromOf(x.source, q.orgId) === 'service');
    [facts.subs, facts.records, facts.sources] = await Promise.all([
      r.part('subscriptions', async () => readSubs(await ask.soql(SUBS_SOQL))),
      r.part('Salesforce’s consent records', () => readRecords(who, (s) => ask.soql(s))),
      settled ? [] : r.part('where consent comes from', async () => readSources(await r.sql(SOURCES_SQL))),
    ]);
    const then = thenOf(facts);
    if (then && facts.consents?.some((x) => fromOf(x.source, q.orgId) === 'service' && time(x.at) > time(then)))
      facts.trail = await r.part('consent at that time', async () => {
        const table = readLakes(await ask.get('ssot/metadata?entityType=DataLakeObject')).find((l) => l.label.startsWith(`ConsentAuditTrailV2_${q.orgId.slice(0, 15)}`));
        return table ? readTrail(await r.sql(trailSql(table.name, who))) : [];
      });
  }
  return facts;
}

/** A form's run is filed under the submission, not the person: what it did to them at that second tells whose it is. */
async function tieForm(ask: Ask, r: Reader, f: Facts, setup: Setup, from: number): Promise<Run | null> {
  const object = OBJECTS[f.person?.type ?? ''];
  const created = object ? text((await ask.soql(`SELECT CreatedDate FROM ${object} WHERE Id = ${lit(f.person!.id)}`))[0]?.CreatedDate) : '';
  const traces: Trace[] = [
    ...(created && setup.creates.length ? [{ by: 'created' as const, at: created }] : []),
    ...(setup.consents.length ? (f.consents ?? []).filter((x) => x.by === f.journey.name).map((x) => ({ by: 'consent' as const, at: x.at })) : []),
  ].filter((t) => time(t.at) >= from);
  return traces.length ? formRun(await r.sql(formSql(f.journey.id, [...setup.consents, ...setup.creates], traces)), traces, setup) : null;
}
