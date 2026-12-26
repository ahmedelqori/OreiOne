// What has to happen in an org before or after a release that a deploy can't do:
// run Apex, schedule a job, load data, publish a site, or something done by hand.
// Each step remembers which orgs it was done in, so it isn't forgotten or done twice.

import type { ApexResult } from './apex';
import type { Backend } from './backend';
import { jobDone, type ImportResults, type JobInfo } from './dataio';

export type StepKind = 'apex' | 'schedule' | 'load' | 'publish' | 'reminder';
export type When = 'before' | 'after';
export interface DeployStep {
  id: string;
  name: string;
  kind: StepKind;
  when: When;
  /** With every release. Otherwise once in each org. */
  every: boolean;
  /** What it needs: see KINDS. */
  v: Record<string, string>;
  /** By username. */
  done: Record<string, { at: number; release: string | null }>;
}

export const KINDS: Record<StepKind, { label: string; hint: string; needs: string[] }> = {
  apex: { label: 'Run Apex', hint: 'Runs as anonymous Apex. If it fails, Salesforce keeps nothing it did.', needs: ['code'] },
  schedule: { label: 'Schedule a job', hint: 'Schedules an Apex class. A job with the same name is replaced.', needs: ['cls', 'cron'] },
  load: { label: 'Load data', hint: 'Updates the records that match and adds the rest. The columns have to be the fields’ API names.', needs: ['file', 'object', 'key'] },
  publish: { label: 'Publish a site', hint: 'Makes an Experience Cloud site’s changes live.', needs: ['site'] },
  reminder: { label: 'Reminder', hint: 'Something you do by hand, like a setting that can’t be deployed.', needs: ['note'] },
};

const CLASS = /^[A-Za-z]\w*(\.[A-Za-z]\w*)?$/;
const FIELD = /^[A-Za-z]\w*$/;

/** Why a step can't be saved, or null. */
export function stepProblem(x: Pick<DeployStep, 'name' | 'kind' | 'v'>): string | null {
  if (!x.name.trim()) return 'Give it a name.';
  if (KINDS[x.kind].needs.some((k) => !x.v[k]?.trim())) return 'Fill in every field.';
  if (x.kind === 'schedule') {
    if (!CLASS.test(x.v.cls.trim())) return 'That isn’t a class name.';
    if (!/^[\dA-Za-z*?/,#-]+(\s+[\dA-Za-z*?/,#-]+){5,6}$/.test(x.v.cron.trim())) return 'A cron expression has 6 or 7 parts, like 0 0 2 * * ? for every night at 2.';
  }
  if (x.kind === 'load' && !(FIELD.test(x.v.object.trim()) && FIELD.test(x.v.key.trim()))) return 'Use API names, like Account and Code__c.';
  return null;
}

const quote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\s+/g, ' ').trim()}'`;
export const scheduleApex = (x: Pick<DeployStep, 'name' | 'v'>) =>
  `for (CronTrigger t : [SELECT Id FROM CronTrigger WHERE CronJobDetail.JobType = '7' AND CronJobDetail.Name = ${quote(x.name)}]) System.abortJob(t.Id);\nSystem.schedule(${quote(x.name)}, ${quote(x.v.cron)}, new ${x.v.cls.trim()}());`;

/** The steps a release to this org still has to do, in their order. */
export const dueSteps = (all: readonly DeployStep[], org: string) => all.filter((x) => x.every || !x.done[org]);

export function parseSteps(raw: string | null): DeployStep[] {
  let list: unknown;
  try {
    list = JSON.parse(raw ?? '[]');
  } catch {
    return [];
  }
  return (Array.isArray(list) ? list : []).filter((x): x is DeployStep => !!x && typeof x.id === 'string' && typeof x.name === 'string' && Object.hasOwn(KINDS, x.kind) && (x.when === 'before' || x.when === 'after') && !!x.v && typeof x.v === 'object' && !!x.done && typeof x.done === 'object');
}

const fail = (message: string) => {
  throw { kind: 'command', message, name: null };
};

/** Does one step in an org, and throws when it didn't work. Reminders are the person's. */
export async function runStep(b: Backend, x: DeployStep, target: string, confirmed: string | null, pause = 2000): Promise<void> {
  if (x.kind === 'apex' || x.kind === 'schedule') {
    const r = (await b.apexRun(target, x.kind === 'apex' ? x.v.code : scheduleApex(x), confirmed)).result as ApexResult;
    if (!r.success) fail(`${r.compiled ? r.exceptionMessage || 'The Apex failed.' : r.compileProblem || 'The Apex doesn’t compile.'}${x.kind === 'apex' && r.line && r.line > 0 ? ` (line ${r.line})` : ''}`);
  }
  if (x.kind === 'publish') await b.stepPublish(target, x.v.site.trim(), confirmed);
  if (x.kind !== 'load') return;
  const { jobId } = (await b.stepLoad(target, x.v.file, x.v.object.trim(), x.v.key.trim(), confirmed)).result as { jobId: string };
  for (let missed = 0; ; ) {
    await new Promise((r) => setTimeout(r, pause));
    let job: JobInfo;
    try {
      job = (await b.dataJob(target, jobId, false)).result as JobInfo;
      missed = 0;
    } catch (e) {
      if (++missed < 5) continue;
      throw e;
    }
    if (!jobDone(job.state)) continue;
    if (job.state !== 'JobComplete') fail(job.errorMessage || 'Salesforce stopped the load.');
    if (job.failed) {
      const why = await b.dataImportResults(target, jobId).then((r) => (r.result as ImportResults).errors[0]?.message, () => '');
      fail(`${job.failed.toLocaleString()} of ${job.processed.toLocaleString()} records weren’t saved${why ? `: ${why}` : '.'}`);
    }
    return;
  }
}
