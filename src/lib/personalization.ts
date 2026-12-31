// Salesforce Personalization in an org: points and what they lean on, read with ordinary queries, what
// needs a look, and what differs from another org. The rules of a decision (who gets it, and between which
// dates) can't be queried, so nothing here speaks of them.

import type { Row } from './loyalty';
import { plural } from './orgs';
import { errorText } from './types';

export type Kind = 'points' | 'decisions' | 'experiments' | 'cohorts' | 'values' | 'metrics' | 'recommenders' | 'fallbacks' | 'objectives' | 'schemas' | 'transformers' | 'experiences' | 'batches' | 'batchPoints' | 'graphs' | 'spaces' | 'segments';

/** What's read. `one` and `many` are how people know them. */
export const KINDS: Record<Kind, { one: string; many: string; soql: string }> = {
  points: { one: 'Personalization point', many: 'Personalization points', soql: 'SELECT Id, Name, DeveloperName, Description, Status, DataSpaceId, ProfileDataGraphId, PersonalizationSchemaId, PersonalizationSchemaEnum, AbnExperimentId, Source, SourceRecordId, SourceRecord.Name, MaxItemsCount, IsAuthenticationRequired, LastModifiedDate, CreatedDate FROM PersonalizationPoint ORDER BY Name' },
  decisions: { one: 'Decision', many: 'Decisions', soql: 'SELECT Id, Name, DeveloperName, Priority, State, PersonalizationPointId, PersonalizerId, Description, LastModifiedDate FROM PersonalizationDecision ORDER BY Priority' },
  experiments: { one: 'Experiment', many: 'Experiments', soql: 'SELECT Id, Name, DeveloperName, Status, State, StartedDate, StoppedDate, PrimaryMetricId, PrimaryMetric.Name, MinimumRequiredParticipants, WinnerSelectionMode, MaximumDurationInMinutes, LastAnalyzed, PersonalizationSchemaId, ProfileDataGraphId, DataSpaceId, Description FROM AbnExperiment ORDER BY Name' },
  cohorts: { one: 'Cohort', many: 'Cohorts', soql: 'SELECT Id, Name, DeveloperName, AbnExperimentId, PersonalizerId, IsControl, AllocationWeight, IsFallThrough FROM AbnExperimentCohort ORDER BY Name' },
  values: { one: 'Cohort value', many: 'Cohort values', soql: 'SELECT Id, AbnExperimentCohortId, PersonalizationAttributeEnum, Value FROM AbnExperimentCohortAttrVal' },
  metrics: { one: 'Metric', many: 'Metrics of experiments', soql: 'SELECT Id, AbnExperimentId, MetricId, Metric.Name, IsPrimary FROM AbnExperimentEngmtSgnlMtrc' },
  recommenders: { one: 'Recommender', many: 'Recommenders', soql: 'SELECT Id, Name, Description, Status, State, Goal, ObjectiveId, LatestRefreshedStatus, LastSuccessfulRefresh, LastRefresh, ItemDataGraphId, ProfileDataGraphId, PersonalizationSchemaId, DataSpaceId FROM PersonalizationRecommender ORDER BY Name' },
  fallbacks: { one: 'Fallback', many: 'Fallbacks of recommenders', soql: 'SELECT Id, PersonalizationRecommenderId, FallbackRecommenderId FROM PersnlRcmdrFallback' },
  objectives: { one: 'Objective', many: 'Objectives', soql: 'SELECT Id, Name, DeveloperName, Description, LastModifiedDate FROM PersonalizationObjective ORDER BY Name' },
  schemas: { one: 'Content schema', many: 'Content schemas', soql: 'SELECT Id, Name, DeveloperName, PersonalizationType, DataSpaceId, Description FROM PersonalizationSchema ORDER BY Name' },
  transformers: { one: 'Experience template', many: 'Experience templates', soql: 'SELECT Id, Name, DeveloperName, Html, Script, Category, Channel, TransformerType, IsEnabled, PublishedDate, PersonalizationSchemaId FROM PersnlTransformer ORDER BY Name' },
  experiences: { one: 'Web or app experience', many: 'Web and app experiences', soql: 'SELECT Id, Name, DeveloperName, DataProviderId, Channel, IsEnabled, PublishedDate, TargetMethodType, DisplayLocation FROM PersnlExperience ORDER BY Name' },
  batches: { one: 'Batch personalization', many: 'Batch personalizations', soql: 'SELECT Id, Name, DeveloperName, MarketSegmentId, Status, BatchStatus, LatestRefreshedStatus, ErrorCode, LastSuccessfulRefresh FROM PersnlBatchDecision ORDER BY Name' },
  batchPoints: { one: 'Point of a batch', many: 'Points of batches', soql: 'SELECT Id, PersnlBatchDecisionId, PersonalizationPointId FROM PersnlBatchDcsnPersnlPoint' },
  graphs: { one: 'Data graph', many: 'Data graphs', soql: 'SELECT Id, Name, DataSpaceId, Status, LastRunStatus, LastRefreshDate, DataGraphType, DataGraphApiName, PrimaryDmo FROM DataGraph' },
  spaces: { one: 'Data space', many: 'Data spaces', soql: 'SELECT Id, Name, DataSpaceApiName, Status FROM DataSpace' },
  segments: { one: 'Segment', many: 'Segments', soql: 'SELECT Id, Name, SegmentStatus FROM MarketSegment' },
};
const ALL = Object.keys(KINDS) as Kind[];

export interface Reading {
  rows: Partial<Record<Kind, Row[]>>;
  failed: { kind: Kind; why: string }[];
}
/** The org has no Personalization, or this person can't see it: Salesforce says the same for both. */
export const isAbsent = (e: unknown) => /INVALID_TYPE|is not supported/i.test(`${(e as { name?: string } | null)?.name ?? ''} ${errorText(e)}`);

/** Reads it all. Throws only when the points themselves can't be read: without them there is nothing to show. */
export async function readPersonalization(query: (soql: string) => Promise<Row[]>, kinds: readonly Kind[] = ALL): Promise<Reading> {
  const out: Reading = { rows: {}, failed: [] };
  out.rows.points = await query(KINDS.points.soql);
  const left = kinds.filter((k) => k !== 'points');
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      for (let k = left.shift(); k; k = left.shift()) {
        try {
          out.rows[k] = await query(KINDS[k].soql);
        } catch (e) {
          out.failed.push({ kind: k, why: isAbsent(e) ? 'This org doesn’t have it, or you don’t have access to it.' : errorText(e) });
        }
      }
    }),
  );
  return out;
}

export const text = (r: Row | null | undefined, field: string): string => {
  const [a, b] = field.split('.');
  const v = r?.[a];
  const x = b ? (v as Row | null)?.[b] : v;
  return x === null || x === undefined ? '' : String(x);
};
export const find = (r: Reading, kind: Kind, id: string): Row | null => (id ? (r.rows[kind]?.find((x) => text(x, 'Id') === id) ?? null) : null);
const where = (r: Reading, kind: Kind, field: string, id: string) => (r.rows[kind] ?? []).filter((x) => text(x, field) === id);

/** FlowBuilder → Flow Builder. */
export const spaced = (x: string) => x.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
const SOURCES: Record<string, string> = { PersonalizationApp: 'Personalization app', ExperienceBuilder: 'Experience Builder', BlockBuilder: 'Content', FlowBuilder: 'Flow', Agentforce: 'Agentforce', PersonalizationCampaign: 'Personalization campaign', Wpm: 'Web Personalization Manager' };
export const sourceOf = (p: Row) => SOURCES[text(p, 'Source')] ?? spaced(text(p, 'Source'));

export const decisionsOf = (r: Reading, point: string) => where(r, 'decisions', 'PersonalizationPointId', point).sort((a, b) => Number(a.Priority ?? 1e9) - Number(b.Priority ?? 1e9));
export const cohortsOf = (r: Reading, experiment: string) => where(r, 'cohorts', 'AbnExperimentId', experiment).sort((a, b) => Number(b.IsControl === true) - Number(a.IsControl === true) || text(a, 'Name').localeCompare(text(b, 'Name')));

/** What a point gives back. */
export function returnsOf(r: Reading, p: Row): string {
  const schema = find(r, 'schemas', text(p, 'PersonalizationSchemaId'));
  const kind = text(schema, 'PersonalizationType') || text(p, 'PersonalizationSchemaEnum');
  const what = ({ Recommendations: 'Recommendations', AgenticRecommendations: 'Recommendations for an agent', ManualContent: 'Content', ProfileData: 'Profile data', ExperienceVariation: 'A page variation', FlowPath: 'A path in a flow', DecisionDefined: 'What each decision defines', WpmInLineEdits: 'Edits of a page' } as Record<string, string>)[kind] ?? spaced(kind);
  const max = Number(p.MaxItemsCount ?? 0);
  return max && /Recommend/.test(kind) ? `${what}, up to ${max}` : what;
}

// ---------------------------------------------------------------------------
// What needs a look
// ---------------------------------------------------------------------------

export interface Look {
  tone: 'red' | 'amber' | 'gray';
  kind: Kind;
  id: string;
  name: string;
  text: string;
  todo: string;
}
const DAY = 86_400_000;
const BROKEN = /^(CreateError|DeleteError|EditError)$/;
const graphFails = (g: Row) => /ERROR|FAIL/i.test(`${text(g, 'Status')} ${text(g, 'LastRunStatus')}`);

export function needsLook(r: Reading, now = Date.now()): Look[] {
  const out: Look[] = [];
  const add = (tone: Look['tone'], kind: Kind, x: Row, said: string, todo: string) => out.push({ tone, kind, id: text(x, 'Id'), name: text(x, 'Name') || text(x, 'DeveloperName'), text: said, todo });
  /** A list that couldn't be read proves nothing. */
  const read = (k: Kind) => r.rows[k] !== undefined;
  const days = (iso: string) => (iso ? (now - Date.parse(iso)) / DAY : 0);

  const graph = (kind: Kind, x: Row, field: string, what: string) => {
    if (!read('graphs')) return;
    const id = text(x, field);
    if (!id) return;
    const g = find(r, 'graphs', id);
    if (!g) add('red', kind, x, `Its ${what} isn’t there anymore, or you can’t see it.`, 'Choose another graph, or ask for access to its data space.');
    else if (graphFails(g)) add('red', kind, x, `Its ${what}, ${text(g, 'Name')}, ${text(g, 'LastRunStatus') === 'ACTIVE_LAST_RUN_FAIL' ? 'didn’t refresh the last time, so it’s out of date' : 'is in error'}.`, 'Repair the data graph first: open it on the Data Cloud page.');
  };
  for (const k of ['points', 'experiments', 'recommenders', 'batches'] as const) for (const x of r.rows[k] ?? []) if (BROKEN.test(text(x, 'Status'))) add('red', k, x, `Salesforce couldn’t ${{ C: 'create', D: 'delete', E: 'change' }[text(x, 'Status')[0]]} it.`, 'Open it in Salesforce, and save it again.');

  for (const p of r.rows.points ?? []) {
    const id = text(p, 'Id');
    const all = decisionsOf(r, id);
    const experiment = find(r, 'experiments', text(p, 'AbnExperimentId'));
    if (read('decisions') && !text(p, 'AbnExperimentId')) {
      if (!all.length) add('amber', 'points', p, 'It has no decision, so it answers with nothing.', 'Add a decision, or delete the point if nothing asks for it.');
      else if (all.every((d) => text(d, 'State') === 'Draft')) add('amber', 'points', p, `${all.length === 1 ? 'Its only decision is a draft' : `All its ${all.length} decisions are drafts`}, so it answers with nothing.`, 'Make one live.');
    }
    if (experiment && text(experiment, 'State') === 'Stopped') add('amber', 'points', p, `Its experiment, ${text(experiment, 'Name')}, has stopped.`, 'Choose what everybody gets from now on, and archive the experiment.');
    const seen = new Set<string>();
    const twice = all.find((d) => text(d, 'Priority') && (seen.has(text(d, 'Priority')) || !seen.add(text(d, 'Priority'))));
    if (twice) add('amber', 'points', p, `Two decisions have priority ${text(twice, 'Priority')}.`, 'Give each its own, so it’s clear which one is tried first.');
    if (all.length > 25) add('amber', 'points', p, `It has ${all.length} decisions. Salesforce’s limit is 25.`, 'Merge or remove some.');
    if (read('graphs') && !text(p, 'ProfileDataGraphId')) add('amber', 'points', p, 'It has no profile data graph.', 'Without one it can’t know the person. Choose one.');
    graph('points', p, 'ProfileDataGraphId', 'profile data graph');
    const mine = find(r, 'graphs', text(p, 'ProfileDataGraphId'));
    for (const d of all) {
      const rec = find(r, 'recommenders', text(d, 'PersonalizerId'));
      if (text(d, 'PersonalizerId') && read('recommenders') && !rec) add('red', 'points', p, `Its decision ${text(d, 'Name')} uses a recommender that isn’t there anymore, or that you can’t see.`, 'Choose another recommender.');
      else if (rec && mine && text(rec, 'ProfileDataGraphId') && text(rec, 'ProfileDataGraphId') !== text(p, 'ProfileDataGraphId')) add('amber', 'points', p, `Its decision ${text(d, 'Name')} uses a recommender with another profile data graph.`, 'Both have to use the same graph.');
    }
  }

  for (const e of r.rows.experiments ?? []) {
    if (/^(Archived|Stopped)$/.test(text(e, 'State'))) continue;
    const running = text(e, 'State') === 'Started';
    const tone = running ? 'red' : 'amber';
    const cohorts = cohortsOf(r, text(e, 'Id'));
    if (read('cohorts')) {
      const sum = cohorts.reduce((n, c) => n + Number(c.AllocationWeight ?? 0), 0);
      if (cohorts.length < 2) add(tone, 'experiments', e, cohorts.length ? 'It has only one cohort, so it compares nothing.' : 'It has no cohorts.', 'Add at least one next to the control.');
      else if (sum !== 100) add(tone, 'experiments', e, `The shares of its cohorts add up to ${sum}, not 100.`, sum < 100 ? 'Share out the rest. Until then those people get the control.' : 'Correct them.');
      if (cohorts.length > 1 && !cohorts.some((c) => c.IsControl === true)) add('amber', 'experiments', e, 'None of its cohorts is the control.', 'Without one there is nothing to compare with.');
    }
    if (!text(e, 'PrimaryMetricId')) add(tone, 'experiments', e, 'It has no main metric, so nobody can say which cohort won.', running ? 'A started experiment can’t be changed: stop it, and start one with a metric.' : 'Choose one before you start it.');
    if (!running) continue;
    const age = days(text(e, 'StartedDate'));
    const max = Number(e.MaximumDurationInMinutes ?? 0) / 1440;
    if (max && age > max) add('amber', 'experiments', e, `It should have ended after ${plural(Math.round(max), 'day', 'days')}, and still runs after ${Math.floor(age)}.`, 'Stop it, and choose what everybody gets.');
    if (age > 3 && !text(e, 'LastAnalyzed')) add('amber', 'experiments', e, `It started ${Math.floor(age)} days ago, and has no results yet.`, 'Check that its point is asked for, and that the metric’s events arrive.');
    if (read('points') && !(r.rows.points ?? []).some((p) => text(p, 'AbnExperimentId') === text(e, 'Id'))) add('gray', 'experiments', e, 'No point that you can see uses it.', 'Stop it if it’s left over.');
  }

  const leaned = new Set([...(r.rows.decisions ?? []), ...(r.rows.cohorts ?? [])].map((x) => text(x, 'PersonalizerId')).concat((r.rows.fallbacks ?? []).map((x) => text(x, 'FallbackRecommenderId'))));
  for (const x of r.rows.recommenders ?? []) {
    const status = text(x, 'LatestRefreshedStatus');
    const good = text(x, 'LastSuccessfulRefresh');
    const unused = read('decisions') && read('cohorts') && read('fallbacks') && !leaned.has(text(x, 'Id'));
    // Somebody is still making it.
    if (text(x, 'State') === 'Draft' && unused && status !== 'Failure') {
      add('gray', 'recommenders', x, 'It’s a draft that nothing uses yet.', 'An org can have ten recommenders. Remove it if it’s left over.');
      continue;
    }
    if (status === 'Failure') add('red', 'recommenders', x, good ? `Its last training failed. It answers from the one of ${good.slice(0, 10)}.` : 'Its training failed, and never worked before. It recommends nothing.', 'Salesforce tries again within a day. After two failures, check the data behind it, then ask Salesforce Support.');
    else if (!good && status !== 'Processing') add('amber', 'recommenders', x, 'It was never trained, so it recommends nothing.', text(x, 'State') === 'Draft' ? 'It’s a draft: make it live.' : 'New ones can take a day. After that, check that its events and items arrive.');
    else if (good && days(good) > 3 && status !== 'Processing' && text(x, 'State') !== 'Draft') add('amber', 'recommenders', x, `It was last trained ${Math.floor(days(good))} days ago. It should be every day.`, 'Check its status in Salesforce.');
    if (text(x, 'Goal') === 'CustomObjective' && !text(x, 'ObjectiveId')) add('amber', 'recommenders', x, 'It should follow an objective, and has none.', 'Choose one.');
    graph('recommenders', x, 'ItemDataGraphId', 'item data graph');
    graph('recommenders', x, 'ProfileDataGraphId', 'profile data graph');
    if (unused) add('gray', 'recommenders', x, 'No decision, cohort or other recommender uses it.', 'An org can have ten. Remove it if it’s left over.');
  }
  for (const b of r.rows.batches ?? []) {
    if (text(b, 'BatchStatus') === 'Error' || text(b, 'LatestRefreshedStatus') === 'Failure') add('red', 'batches', b, `Its last run failed${/^(|None)$/.test(text(b, 'ErrorCode')) ? '' : ` (${spaced(text(b, 'ErrorCode')).toLowerCase()})`}.`, 'Open it in Salesforce to see why.');
    if (read('segments') && !find(r, 'segments', text(b, 'MarketSegmentId'))) add('red', 'batches', b, 'Its segment isn’t there anymore, or you can’t see it.', 'Choose another segment.');
    if (read('batchPoints') && !where(r, 'batchPoints', 'PersnlBatchDecisionId', text(b, 'Id')).length) add('amber', 'batches', b, 'It has no personalization point.', 'Add one.');
  }
  for (const x of r.rows.experiences ?? []) if (x.IsEnabled === true && read('points') && !find(r, 'points', text(x, 'DataProviderId'))) add('red', 'experiences', x, 'It’s on, and its point isn’t there anymore, or you can’t see it.', 'Choose another point, or turn it off.');
  const rank = { red: 0, amber: 1, gray: 2 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}

/** What the page can't tell, said with the list so an empty one isn't taken as proof. */
export const UNSEEN = 'Not checked here: who a decision is for and its dates. Salesforce doesn’t let these be queried, so a decision that nobody can get, or whose dates are over, only shows in Salesforce.';

// ---------------------------------------------------------------------------
// What one uses, and what uses it
// ---------------------------------------------------------------------------

export interface Tie {
  kind: Kind;
  id: string;
  name: string;
  note: string;
}
export function tiesOf(r: Reading, kind: Kind, id: string): { uses: Tie[]; usedBy: Tie[] } {
  const x = find(r, kind, id);
  const uses: Tie[] = [];
  const usedBy: Tie[] = [];
  if (!x) return { uses, usedBy };
  const to = (list: Tie[], k: Kind, row: Row | null, note = '') => {
    if (!row) return;
    const had = list.find((t) => t.kind === k && t.id === text(row, 'Id'));
    if (!had) list.push({ kind: k, id: text(row, 'Id'), name: text(row, 'Name') || text(row, 'DeveloperName'), note });
    else if (note && !had.note.split('; ').includes(note)) had.note = had.note ? `${had.note}; ${note}` : note;
  };
  const one = (k: Kind, field: string, note = '') => to(uses, k, find(r, k, text(x, field)), note);
  const all = (k: Kind, field: string, note: (y: Row) => string = () => '') => { for (const y of where(r, k, field, id)) to(usedBy, k, y, note(y)); };
  const point = (y: Row) => find(r, 'points', text(y, 'PersonalizationPointId'));

  one('spaces', 'DataSpaceId');
  one('schemas', 'PersonalizationSchemaId');
  one('graphs', 'ProfileDataGraphId', 'profile');
  if (kind === 'points') {
    for (const d of decisionsOf(r, id)) to(uses, 'recommenders', find(r, 'recommenders', text(d, 'PersonalizerId')), `in ${text(d, 'Name')}`);
    one('experiments', 'AbnExperimentId');
    all('experiences', 'DataProviderId', (y) => [spaced(text(y, 'Channel')), y.IsEnabled === true ? 'on' : 'off'].join(', '));
    for (const y of where(r, 'batchPoints', 'PersonalizationPointId', id)) to(usedBy, 'batches', find(r, 'batches', text(y, 'PersnlBatchDecisionId')));
  }
  if (kind === 'experiments') {
    for (const c of cohortsOf(r, id)) to(uses, 'recommenders', find(r, 'recommenders', text(c, 'PersonalizerId')), `in ${text(c, 'Name')}`);
    all('points', 'AbnExperimentId');
  }
  if (kind === 'recommenders') {
    one('graphs', 'ItemDataGraphId', 'items');
    one('objectives', 'ObjectiveId');
    for (const f of where(r, 'fallbacks', 'PersonalizationRecommenderId', id)) to(uses, 'recommenders', find(r, 'recommenders', text(f, 'FallbackRecommenderId')), 'when it has nothing');
    for (const f of where(r, 'fallbacks', 'FallbackRecommenderId', id)) to(usedBy, 'recommenders', find(r, 'recommenders', text(f, 'PersonalizationRecommenderId')), 'when that has nothing');
    for (const d of where(r, 'decisions', 'PersonalizerId', id)) to(usedBy, 'points', point(d), `in ${text(d, 'Name')}`);
    for (const c of where(r, 'cohorts', 'PersonalizerId', id)) to(usedBy, 'experiments', find(r, 'experiments', text(c, 'AbnExperimentId')), `in ${text(c, 'Name')}`);
  }
  if (kind === 'objectives') all('recommenders', 'ObjectiveId');
  if (kind === 'schemas') for (const k of ['points', 'transformers', 'recommenders', 'experiments'] as const) all(k, 'PersonalizationSchemaId');
  if (kind === 'graphs') {
    all('points', 'ProfileDataGraphId', () => 'profile');
    all('recommenders', 'ProfileDataGraphId', () => 'profile');
    all('recommenders', 'ItemDataGraphId', () => 'items');
  }
  if (kind === 'batches') {
    one('segments', 'MarketSegmentId');
    for (const y of where(r, 'batchPoints', 'PersnlBatchDecisionId', id)) to(uses, 'points', point(y));
  }
  if (kind === 'experiences') one('points', 'DataProviderId');
  return { uses, usedBy };
}

/** Flows that run, to look through one by one: their settings can only be read that way. */
export const FLOWS_SOQL = "SELECT Id, MasterLabel, ProcessType FROM Flow WHERE Status = 'Active' AND ManageableState = 'unmanaged' ORDER BY MasterLabel";

/** Whether a flow's own settings speak of a point. By name or ID: a name can also be only a text. */
export function flowNames(metadata: unknown, point: Row): boolean {
  const all = JSON.stringify(metadata ?? '');
  const id = text(point, 'Id').slice(0, 15);
  const name = text(point, 'DeveloperName');
  return (!!id && all.includes(id)) || (!!name && new RegExp(`(?<![\\w])${name.replace(/[^\w]/g, '\\$&')}(?![\\w])`).test(all));
}

/** How often each point was asked for, from the decision log in Data Cloud. The log has a row for each item an answer
 * holds, so answers are counted, not rows. An item's ID is the answer's ID, a colon and its number. A log may have no
 * column for the answer's ID alone. */
export const askedSql = (days: number, now = Date.now()) =>
  `SELECT "ssot__PersonalizationPointId__c" AS "point", COUNT(DISTINCT COALESCE(split_part("ssot__PersonalizationContentId__c", ':', 1), "ssot__Id__c")) AS "asked", MAX("ssot__RequestDateTime__c") AS "last" FROM "ssot__PersonalizationLog__dlm" WHERE "ssot__RequestDateTime__c" >= TIMESTAMP '${new Date(now - days * DAY).toISOString().slice(0, 10)} 00:00:00' GROUP BY "ssot__PersonalizationPointId__c"`;
export function askedOf(rows: readonly Row[]): Map<string, { asked: number; last: string }> {
  return new Map(rows.map((x) => [text(x, 'point').slice(0, 15), { asked: Number(x.asked ?? 0), last: text(x, 'last') }]));
}

// ---------------------------------------------------------------------------
// Next to another org
// ---------------------------------------------------------------------------

export type CompareKind = 'schemas' | 'objectives' | 'recommenders' | 'points' | 'experiments' | 'transformers' | 'experiences' | 'batches';
/** In the order they're made: each leans on the ones before it. `kit`: whether Salesforce names it among what a data kit can hold. */
export const COMPARED: { kind: CompareKind; kit: boolean }[] = [
  { kind: 'schemas', kit: true },
  { kind: 'objectives', kit: true },
  { kind: 'recommenders', kit: true },
  { kind: 'transformers', kit: true },
  { kind: 'points', kit: true },
  { kind: 'experiments', kit: false },
  { kind: 'experiences', kit: false },
  { kind: 'batches', kit: false },
];
export interface Line {
  field: string;
  here: string;
  there: string;
}
export interface Difference {
  kind: CompareKind;
  name: string;
  where: 'here' | 'there' | 'differs';
  lines: Line[];
  /** What it leans on that the other org doesn't have. Only for what's here alone, or differs. */
  first: string[];
}

/** Recommenders have no API name in Salesforce, so they're matched by their label. */
const nameOf = (kind: Kind, x: Row | null) => (kind === 'recommenders' || kind === 'graphs' || kind === 'spaces' || kind === 'segments' ? text(x, kind === 'graphs' ? 'DataGraphApiName' : kind === 'spaces' ? 'DataSpaceApiName' : 'Name') || text(x, 'Name') : text(x, 'DeveloperName') || text(x, 'Name'));

/** What can be compared of one, in words. IDs differ between orgs, so they're written as names. */
export function facts(r: Reading, kind: CompareKind, x: Row): [string, string][] {
  const link = (field: string, to: Kind) => {
    const id = text(x, field);
    if (!id) return '';
    return r.rows[to] === undefined ? '(couldn’t be read)' : nameOf(to, find(r, to, id)) || '(can’t be seen)';
  };
  const f = (label: string, field: string): [string, string] => [label, text(x, field)];
  const all: [string, string][] = [f('Label', 'Name'), f('Description', 'Description')];
  if (kind !== 'objectives' && kind !== 'transformers' && kind !== 'experiences' && kind !== 'batches') all.push(['Data space', link('DataSpaceId', 'spaces')]);
  if (kind === 'schemas') all.push(f('Type', 'PersonalizationType'));
  if (kind === 'recommenders') {
    all.push(f('Goal', 'Goal'), f('State', 'State'), ['Objective', link('ObjectiveId', 'objectives')], ['Profile data graph', link('ProfileDataGraphId', 'graphs')], ['Item data graph', link('ItemDataGraphId', 'graphs')], ['Content schema', link('PersonalizationSchemaId', 'schemas')]);
    if (r.rows.fallbacks) all.push(['When it has nothing', where(r, 'fallbacks', 'PersonalizationRecommenderId', text(x, 'Id')).map((y) => nameOf('recommenders', find(r, 'recommenders', text(y, 'FallbackRecommenderId')))).sort().join(', ')]);
  }
  if (kind === 'transformers') all.push(f('Type', 'TransformerType'), f('Category', 'Category'), f('Channel', 'Channel'), f('On', 'IsEnabled'), ['Content schema', link('PersonalizationSchemaId', 'schemas')], f('HTML', 'Html'), f('Script', 'Script'));
  if (kind === 'points') {
    all.push(['Profile data graph', link('ProfileDataGraphId', 'graphs')], ['Content schema', link('PersonalizationSchemaId', 'schemas') || text(x, 'PersonalizationSchemaEnum')], ['Experiment', link('AbnExperimentId', 'experiments')], f('Most items', 'MaxItemsCount'), f('Only for signed-in requests', 'IsAuthenticationRequired'));
    for (const d of decisionsOf(r, text(x, 'Id'))) {
      const rec = find(r, 'recommenders', text(d, 'PersonalizerId'));
      all.push([`Decision ${nameOf('decisions', d)}`, [`priority ${text(d, 'Priority') || 'none'}`, text(d, 'State').toLowerCase(), rec && `recommender ${text(rec, 'Name')}`].filter(Boolean).join(', ')]);
    }
  }
  if (kind === 'experiments') {
    all.push(f('State', 'State'), ['Main metric', text(x, 'PrimaryMetric.Name')], f('Least people', 'MinimumRequiredParticipants'), f('How the winner is chosen', 'WinnerSelectionMode'), ['Profile data graph', link('ProfileDataGraphId', 'graphs')]);
    for (const c of cohortsOf(r, text(x, 'Id'))) {
      const values = where(r, 'values', 'AbnExperimentCohortId', text(c, 'Id')).map((v) => `${spaced(text(v, 'PersonalizationAttributeEnum'))}: ${text(v, 'Value')}`).sort();
      all.push([`Cohort ${nameOf('cohorts', c)}`, [`${text(c, 'AllocationWeight') || 0}%`, c.IsControl === true && 'control', text(find(r, 'recommenders', text(c, 'PersonalizerId')), 'Name'), ...values].filter(Boolean).join(', ')]);
    }
  }
  if (kind === 'experiences') all.push(['Point', link('DataProviderId', 'points')], f('Channel', 'Channel'), f('On', 'IsEnabled'), f('How it’s placed', 'TargetMethodType'), f('Where', 'DisplayLocation'));
  if (kind === 'batches') all.push(['Segment', link('MarketSegmentId', 'segments')], f('Status', 'BatchStatus'), ['Points', where(r, 'batchPoints', 'PersnlBatchDecisionId', text(x, 'Id')).map((y) => nameOf('points', find(r, 'points', text(y, 'PersonalizationPointId')))).sort().join(', ')]);
  return all;
}

/** The lines two texts don't share, from the first to the last that differs. */
function changed(a: string, b: string): [string, string] {
  const [x, y] = [a.split('\n'), b.split('\n')];
  let from = 0;
  while (from < x.length && from < y.length && x[from] === y[from]) from++;
  let end = 0;
  while (end < x.length - from && end < y.length - from && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const part = (z: string[]) => z.slice(from, z.length - end).slice(0, 12).join('\n') + (z.length - end - from > 12 ? '\n…' : '');
  return x.length > 1 || y.length > 1 ? [`Line ${from + 1}: ${part(x) || '(not there)'}`, `Line ${from + 1}: ${part(y) || '(not there)'}`] : [a, b];
}

/** Two orgs next to each other. A kind that one of them couldn't read is left out, and named in `left`. */
export function compareOrgs(here: Reading, there: Reading): { gaps: Difference[]; same: number; left: CompareKind[] } {
  const gaps: Difference[] = [];
  const left: CompareKind[] = [];
  let same = 0;
  // A list only one of them could read would make everything that leans on it look different: neither side gets it.
  const both = (r: Reading): Reading => ({ ...r, rows: Object.fromEntries(Object.entries(r.rows).filter(([k]) => here.rows[k as Kind] && there.rows[k as Kind])) });
  const [h, t] = [both(here), both(there)];
  for (const { kind } of COMPARED) {
    const [a, b] = [h.rows[kind], t.rows[kind]];
    if (!a || !b) {
      left.push(kind);
      continue;
    }
    const linesOf = (x: Row, y: Row): Line[] => {
      const [fx, fy] = [new Map(facts(h, kind, x)), new Map(facts(t, kind, y))];
      return [...new Set([...fx.keys(), ...fy.keys()])].flatMap((field): Line[] => {
        const [p, q] = [fx.get(field), fy.get(field)];
        // What neither could read isn't a difference.
        if (p === q || p === '(couldn’t be read)' || q === '(couldn’t be read)') return [];
        const [one, two] = p !== undefined && q !== undefined ? changed(p, q) : [p ?? '(not there)', q ?? '(not there)'];
        return [{ field, here: one || '(empty)', there: two || '(empty)' }];
      });
    };
    const by = (rows: Row[]) => {
      const out = new Map<string, Row[]>();
      for (const x of rows) out.set(nameOf(kind, x).toLowerCase(), [...(out.get(nameOf(kind, x).toLowerCase()) ?? []), x]);
      return out;
    };
    const [ma, mb] = [by(a), by(b)];
    for (const [key, xs] of ma) {
      // Salesforce keeps no name unique here: those that are alike pair off first, so that none hides another.
      const free = [...(mb.get(key) ?? [])];
      const rest = xs.filter((x) => {
        const i = free.findIndex((y) => !linesOf(x, y).length);
        if (i < 0) return true;
        free.splice(i, 1);
        same++;
        return false;
      });
      for (const [i, x] of rest.entries()) {
        const y = free[i];
        gaps.push(y ? { kind, name: nameOf(kind, x), where: 'differs', lines: linesOf(x, y), first: missing(here, there, kind, x) } : { kind, name: nameOf(kind, x), where: 'here', lines: [], first: missing(here, there, kind, x) });
      }
      for (const y of free.slice(rest.length)) gaps.push({ kind, name: nameOf(kind, y), where: 'there', lines: [], first: [] });
    }
    for (const [key, ys] of mb) if (!ma.has(key)) for (const y of ys) gaps.push({ kind, name: nameOf(kind, y), where: 'there', lines: [], first: [] });
  }
  return { gaps, same, left };
}

function missing(here: Reading, there: Reading, kind: CompareKind, x: Row): string[] {
  const { uses } = tiesOf(here, kind, text(x, 'Id'));
  return uses.flatMap((u) => {
    const rows = there.rows[u.kind];
    const name = nameOf(u.kind, find(here, u.kind, u.id));
    return !rows || rows.some((y) => nameOf(u.kind, y).toLowerCase() === name.toLowerCase()) ? [] : [`${KINDS[u.kind].one} ${name}`];
  }).filter((x, i, all) => all.indexOf(x) === i);
}

export function gapRows(gaps: readonly Difference[], names: { here: string; there: string }): { columns: string[]; rows: string[][] } {
  const rows = gaps.flatMap((g) => {
    const start = [KINDS[g.kind].one, g.name, g.where === 'differs' ? 'Different' : `Only in ${names[g.where]}`];
    const end = [g.first.join(', '), COMPARED.find((c) => c.kind === g.kind)!.kit ? 'Data kit' : 'By hand'];
    return g.lines.length ? g.lines.map((l) => [...start, l.field, l.here, l.there, ...end]) : [[...start, '', '', '', ...end]];
  });
  return { columns: ['Kind', 'Name', 'Where', 'Field', names.here, names.there, `Missing first in ${names.there}`, 'How to move it'], rows };
}
