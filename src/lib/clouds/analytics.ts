// CRM Analytics (once Wave, Einstein Analytics, Tableau CRM): the data that's loaded, the
// jobs that load it, and the dashboards people open. It has no objects to query, so all of
// it is read over REST.
// Names from the CRM Analytics REST API Developer Guide, developer.salesforce.com/docs/
// atlas.en-us.bi_dev_guide_rest.meta: Dashboard, Dataset, Dataflow, Dataflow Job, Recipe,
// Replicated Dataset, Data Connector, Wave Folder and Wave Analytics Limit. All were seen in an org.

import { num, str, type Row } from '../loyalty';
import { daysSince, time, type Ask, type Cloud, type Thing } from './engine';

const DASHBOARDS: Ask = { get: 'wave/dashboards?pageSize=200', rows: 'dashboards' };
const DATASETS: Ask = { get: 'wave/datasets?pageSize=200', rows: 'datasets' };
// Without a page or a size it answers with the last 7 days.
const JOBS: Ask = { get: 'wave/dataflowjobs', rows: 'dataflowJobs' };
const RECIPES: Ask = { get: 'wave/recipes?pageSize=200', rows: 'recipes' };
const OBJECTS: Ask = { get: 'wave/replicatedDatasets', rows: 'replicatedDatasets' };
const LIMITS: Ask = { get: 'wave/limits', rows: 'limits' };

const dashboard: Thing = { object: 'dashboard', one: 'dashboard', many: 'dashboards', name: 'label', show: ['folder.label|App', 'lastAccessedDate|Last opened', 'refreshDate|Data from', 'lastModifiedBy.name|Changed by'] };
const dataset: Thing = { object: 'dataset', one: 'dataset', many: 'datasets', name: 'label', show: ['folder.label|App', 'dataRefreshDate|Last refresh', 'currentVersionTotalRowCount|Rows', 'lastModifiedBy.name|Changed by'] };
const job: Thing = { object: 'dataflowjob', one: 'run', many: 'runs', name: 'label', show: ['jobType|Kind', 'status|Status', 'startDate|Started', 'minutes|Minutes', 'message|Message'] };
const synced: Thing = { object: 'replicateddataset', one: 'connected object', many: 'connected objects', name: 'sourceObjectName', show: ['connector.label|Connection', 'status|Status', 'lastRefreshedDate|Last sync', 'connectionMode|Mode'] };
const limit: Thing = { object: 'limit', one: 'limit', many: 'limits', name: 'name', show: ['part|Used', 'current|Now', 'max|Most', 'interval|Counted'] };

const is = (r: Row, field: string, ...values: string[]) => values.some((v) => str(r, field).toLowerCase() === v.toLowerCase());
const timed = (r: Row): Row => ({ ...r, minutes: Math.round(num(r, 'duration') / 6) / 10 });
const opened = (r: Row, now: Date, days: number) => !!str(r, 'lastAccessedDate') && daysSince(str(r, 'lastAccessedDate'), now) <= days;
/** "DatasetRowCount" as people read it. */
const named = (r: Row): Row => ({ ...r, name: str(r, 'type').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^Max /, ''), part: `${num(r, 'max') ? Math.round((num(r, 'current') / num(r, 'max')) * 100) : 0}%` });
/** Runs that took at least twice as long as this one usually does, and ten minutes more. */
export function slow(jobs: readonly Row[]): Row[] {
  const by = new Map<string, Row[]>();
  for (const j of jobs) if (is(j, 'status', 'Success', 'Warning')) by.set(`${str(j, 'label')} ${str(j, 'jobType')}`, [...(by.get(`${str(j, 'label')} ${str(j, 'jobType')}`) ?? []), j]);
  return [...by.values()].flatMap((runs) => {
    if (runs.length < 4) return [];
    const usual = runs.map((r) => num(r, 'duration')).sort((a, b) => a - b)[Math.floor(runs.length / 2)];
    return runs.filter((r) => num(r, 'duration') > usual * 2 && num(r, 'duration') > usual + 600).map((r) => ({ ...timed(r), usual: Math.round(usual / 6) / 10 }));
  });
}
/** Dashboards people open whose data is old, with the oldest of their datasets. */
export function oldData(dashboards: readonly Row[], datasets: readonly Row[], now: Date): Row[] {
  const fresh = new Map(datasets.filter((d) => !is(d, 'datasetType', 'Live')).map((d) => [str(d, 'id'), d]));
  return dashboards.flatMap((d) => {
    if (!opened(d, now, 30)) return [];
    const old = ((d.datasets as Row[] | undefined) ?? []).map((x) => fresh.get(str(x, 'id'))).filter((x) => x !== undefined && !!str(x, 'dataRefreshDate') && daysSince(str(x, 'dataRefreshDate'), now) > 14).sort((a, b) => str(a!, 'dataRefreshDate').localeCompare(str(b!, 'dataRefreshDate')))[0];
    return old ? [{ ...d, dataset: str(old, 'label'), since: str(old, 'dataRefreshDate') }] : [];
  });
}
const REST = { id: 'id', changed: 'lastModifiedDate', by: 'lastModifiedBy.name' };

export const analytics: Cloud = {
  key: 'analytics',
  name: 'CRM Analytics',
  what: 'Dashboards on data that’s copied, joined and refreshed',
  words: 'wave einstein analytics tableau crm tcrm crma dataset dataflow recipe lens dashboard data prep',
  here: { objects: [], license: /crm analytics|einstein analytics|analytics (cloud|platform|plus|growth)|tableau crm/i, proof: [{ get: 'wave/folders?pageSize=1', rows: 'folders' }] },
  used: [
    { of: { ...dashboard, one: 'dashboard opened', many: 'dashboards opened' }, date: 'lastAccessedDate', read: DASHBOARDS },
    { of: { ...dataset, one: 'dataset refreshed', many: 'datasets refreshed' }, date: 'dataRefreshDate', read: DATASETS },
  ],
  numbers: [
    { key: 'opened', label: 'Dashboards opened, last 30 days', of: dashboard, read: [DASHBOARDS], pick: ([all], now) => all.filter((d) => opened(d, now, 30)) },
    { key: 'dashboards', label: 'Dashboards', of: dashboard, read: [DASHBOARDS], pick: ([all]) => all },
    { key: 'datasets', label: 'Datasets', of: dataset, read: [DATASETS], pick: ([all]) => all },
    { key: 'rows', label: 'Rows in all datasets', of: limit, sum: 'current', read: [LIMITS], pick: ([all]) => all.filter((l) => is(l, 'type', 'DatasetRowCount') && num(l, 'current') > 0).map(named) },
    { key: 'runs', label: 'Runs, last 7 days', of: job, read: [JOBS], pick: ([all]) => all.map(timed) },
    { key: 'failed', label: 'Failed runs, last 7 days', of: job, good: 'down', read: [JOBS], pick: ([all]) => all.filter((j) => is(j, 'status', 'Failure')).map(timed) },
    { key: 'objects', label: 'Connected objects', of: synced, read: [OBJECTS], pick: ([all]) => all },
  ],
  checks: [
    {
      key: 'failed', title: 'Runs that failed', level: 'high', of: job,
      read: [JOBS],
      // One that worked since then is over.
      pick: ([all]) => all.filter((j) => is(j, 'status', 'Failure') && !all.some((x) => str(x, 'label') === str(j, 'label') && str(x, 'jobType') === str(j, 'jobType') && is(x, 'status', 'Success', 'Warning') && time(str(x, 'startDate')) > time(str(j, 'startDate')))).map(timed),
      partial: true,
      say: ['dataflow, recipe or sync failed in the last 7 days and hasn’t worked since', 'runs of dataflows, recipes or syncs failed in the last 7 days and haven’t worked since'],
      why: 'Dashboards go on showing the data from before, without saying so.',
      todo: 'Read the message. Often a field was deleted, or the Integration User can’t see it.',
    },
    {
      key: 'old', title: 'Old data on dashboards in use', level: 'high', of: { ...dashboard, show: ['folder.label|App', 'dataset|Oldest dataset', 'since|Last refresh', 'lastAccessedDate|Last opened'] },
      read: [DASHBOARDS, DATASETS], pick: ([d, s], now) => oldData(d, s, now), partial: true,
      say: ['dashboard was opened lately and shows data over 14 days old', 'dashboards were opened lately and show data over 14 days old'],
      why: 'People decide with it, and think it’s from today.',
      todo: 'Schedule what fills the dataset, or say on the dashboard that it’s loaded by hand.',
    },
    {
      key: 'sync', title: 'Objects that don’t sync', level: 'high', of: synced,
      read: [OBJECTS], pick: ([all]) => all.filter((o) => is(o, 'status', 'Failure', 'Cancelled', 'Dequeued')),
      say: ['connected object didn’t sync the last time', 'connected objects didn’t sync the last time'],
      why: 'Every recipe and dataflow that reads it works with old rows.',
      todo: 'Open Data Manager, Connections, and run the sync. Its message names the field or the filter.',
    },
    {
      key: 'late', title: 'Objects not synced lately', level: 'medium', of: synced,
      read: [OBJECTS], pick: ([all], now) => all.filter((o) => !!str(o, 'lastRefreshedDate') && daysSince(str(o, 'lastRefreshedDate'), now) > 7),
      say: ['connected object was last synced over 7 days ago', 'connected objects were last synced over 7 days ago'],
      why: 'A recipe can run every night and still bring old data: it reads the last sync, not the org.',
      todo: 'Give the connection a schedule that ends before the recipes start, or remove objects nobody needs.',
    },
    {
      key: 'stuck', title: 'Runs that hang', level: 'high', of: job,
      read: [JOBS], pick: ([all], now) => all.filter((j) => is(j, 'status', 'Running', 'Queued', 'Preprocessing') && now.getTime() - time(str(j, 'startDate') || str(j, 'createdDate')) > 3 * 3_600_000).map(timed), partial: true,
      say: ['run started or was queued over 3 hours ago and hasn’t ended', 'runs started or were queued over 3 hours ago and haven’t ended'],
      why: 'It can hold up everything behind it.',
      todo: 'Look at it in Data Manager, Jobs Monitor. Stop it there if it doesn’t move.',
    },
    {
      key: 'slow', title: 'Slow runs', level: 'medium', of: { ...job, show: ['jobType|Kind', 'startDate|Started', 'minutes|Minutes', 'usual|Usual minutes'] },
      read: [JOBS], pick: ([all]) => slow(all), partial: true,
      say: ['run took more than twice as long as usual', 'runs took more than twice as long as usual'],
      why: 'The next ones wait, and the data is late in the morning.',
      todo: 'See which step took the time in Jobs Monitor. Filter rows and drop fields as early as possible.',
    },
    {
      key: 'limits', title: 'Limits nearly reached', level: 'high', of: limit,
      read: [LIMITS], pick: ([all]) => all.filter((l) => num(l, 'max') > 0 && (num(l, 'current') / num(l, 'max')) * 100 >= (num(l, 'threshold') || 75)).map(named),
      say: ['limit is nearly reached', 'limits are nearly reached'],
      why: 'Past it, loads fail.',
      todo: 'Delete datasets nobody uses and keep fewer years of history.',
    },
    {
      key: 'unopened', title: 'Dashboards nobody opens', level: 'low', of: dashboard,
      read: [DASHBOARDS], pick: ([all], now) => all.filter((d) => !opened(d, now, 90) && daysSince(str(d, 'createdDate'), now) > 90),
      say: ['dashboard wasn’t opened for 90 days', 'dashboards weren’t opened for 90 days'],
      why: 'Their datasets are still refreshed, and somebody still maintains them.',
      todo: 'Ask the owner of the app, then delete them.',
    },
    {
      key: 'loose', title: 'Datasets on no dashboard', level: 'low', of: dataset,
      read: [DATASETS, DASHBOARDS], pick: ([sets, boards]) => { const on = new Set(boards.flatMap((b) => ((b.datasets as Row[] | undefined) ?? []).map((x) => str(x, 'id')))); return sets.filter((d) => !on.has(str(d, 'id'))); },
      say: ['dataset is on no dashboard', 'datasets are on no dashboard'],
      why: 'They count towards the rows you may keep. A lens, a recipe or an Einstein model can still use one.',
      todo: 'Look at the dataset’s usage in Analytics Studio before you delete it.',
    },
  ],
  setup: [
    { key: 'apps', title: 'Apps', what: 'Folders with dashboards, lenses and datasets', object: 'folder', name: 'label', show: ['name|API name'], read: { get: 'wave/folders?pageSize=200', rows: 'folders' }, names: REST, match: ['name'] },
    { key: 'dashboards', title: 'Dashboards', what: 'And when each was last opened', object: 'dashboard', name: 'label', show: ['name|API name', 'folder.label|App', 'lastAccessedDate|Last opened'], read: DASHBOARDS, names: REST, match: ['name'], skip: ['lastAccessedDate'] },
    { key: 'datasets', title: 'Datasets', what: 'And when each was last refreshed', object: 'dataset', name: 'label', show: ['name|API name', 'folder.label|App', 'dataRefreshDate|Last refresh', 'currentVersionTotalRowCount|Rows'], read: DATASETS, names: REST, match: ['name'], skip: ['dataRefreshDate', 'currentVersionTotalRowCount'] },
    { key: 'recipes', title: 'Recipes', what: 'Join and clean data, and write datasets', object: 'recipe', name: 'label', show: ['name|API name', 'status|Last run', 'scheduleAttributes.frequency|Schedule'], read: RECIPES, names: REST, match: ['name'], skip: ['status'] },
    { key: 'dataflows', title: 'Dataflows', what: 'The older way to do the same', object: 'dataflow', name: 'label', show: ['name|API name'], read: { get: 'wave/dataflows', rows: 'dataflows' }, names: REST, match: ['name'] },
    { key: 'connections', title: 'Connections', what: 'Where data comes from', object: 'dataconnector', name: 'label', show: ['name|API name', 'connectorType|Kind', 'ingestionSchedule.frequency|Schedule'], read: { get: 'wave/dataConnectors', rows: 'dataConnectors' }, names: REST, match: ['name'] },
    { key: 'objects', title: 'Connected objects', what: 'What each connection copies', object: 'replicateddataset', name: 'sourceObjectName', show: ['connector.label|Connection', 'status|Status', 'lastRefreshedDate|Last sync', 'connectionMode|Mode'], read: OBJECTS, names: REST, match: ['connector.name', 'sourceObjectName'], skip: ['status', 'lastRefreshedDate'] },
  ],
  go: {
    setup: [['Permission sets', 'PermSets/home'], ['Installed packages', 'ImportedPackage/home']],
    pages: ['tableau', 'datacloud'],
  },
  cant: ['Who opened a dashboard: only the last time is known. The Adoption Analytics app and Event Monitoring have the names.', 'Apps and dashboards that aren’t shared with your user don’t appear and aren’t counted.', 'Runs are those of the last 7 days: that’s what Salesforce answers.', 'What a dataflow or recipe does inside: open it in Data Manager.'],
};
