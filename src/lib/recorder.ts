// The Bug Recorder's rules: which debug logs belong to a recording, what they say
// went wrong, which records the person changed, and the report made from it all.
// It writes the queries and reads their answers. Nothing here changes the org.

import { parseLog } from './apex';
import { esc, htmlPage, htmlTable } from './document';
import { formatSeconds, operation, type LogRow } from './logs';
import { get, quoted, str, type Answer } from './loyalty';
import type { ObjectInfo } from './soql';

export interface Recording {
  user: { id: string; name: string; username: string };
  /** The recorded person is the one this connection signs in as. */
  me: boolean;
  /** When it started and, once stopped, ended. */
  start: number;
  end: number | null;
  /** The trace flag it turned on. Null: logging was on already, so it's left alone. */
  flag: string | null;
  /** How much that older logging records. Empty when it's the recorder's own. */
  level: string;
  /** The person's logs from before. */
  before: string[];
}

export interface Bug {
  title: string;
  steps: string;
  expected: string;
  actual: string;
  shots: { name: string; url: string }[];
}
export const NO_BUG: Bug = { title: '', steps: '', expected: '', actual: '', shots: [] };

const same = (a: string, b: string) => !!a && a.slice(0, 15) === b.slice(0, 15);

/** The person's logs since it started, oldest first. Known logs are left out by ID, so a Mac's clock that is a little off loses none. */
export function newLogs(logs: readonly LogRow[], r: Recording): LogRow[] {
  const old = new Set(r.before);
  return logs.filter((l) => same(l.userId, r.user.id) && !old.has(l.id) && !(Date.parse(l.start) < r.start - 10 * 60_000)).sort((a, b) => a.start.localeCompare(b.start));
}

export type ProblemKind = 'error' | 'flow' | 'rule' | 'job' | 'caught';
export const PROBLEMS: Record<ProblemKind, string> = { error: 'Error', flow: 'Flow error', rule: 'Validation rule', job: 'Failed job', caught: 'Handled by the code' };
export interface Problem {
  kind: ProblemKind;
  text: string;
  /** The code lines, the flow's step or the rule. */
  where: string;
  at: string;
  times: number;
}

/** What one log says. */
export interface LogStory {
  log: LogRow;
  problems: Problem[];
  /** API names of the objects it saved or ran automation for. */
  objects: string[];
  /** Salesforce left lines out because the log got too big. */
  cut: boolean;
  /** Its text was read. */
  read: boolean;
}

const NAME = /^[A-Za-z]\w*$/;

export function readStory(log: LogRow, text: string | null): LogStory {
  const problems: Problem[] = [];
  const objects = new Set<string>();
  const add = (kind: ProblemKind, words: string, where = '') => {
    const old = problems.find((p) => p.text === words && (p.kind === kind || (p.kind === 'caught' && kind === 'error')));
    if (!old) problems.push({ kind, text: words, where, at: log.start, times: 1 });
    else Object.assign(old, { kind, where: where || old.where });
  };
  const object = (name: string | undefined) => name && NAME.test(name) && objects.add(name);
  let rule = '';
  for (const e of text ? parseLog(text) : []) {
    const parts = e.text.split('|');
    switch (e.event) {
      // The same exception comes again as FATAL_ERROR, with its code lines, when nothing caught it.
      case 'EXCEPTION_THROWN':
        add('caught', e.text.replace(/^\[[^\]]*\]\|/, '').split('\n')[0].trim(), e.line ? `Line ${e.line}` : '');
        break;
      case 'FATAL_ERROR': {
        const [first, ...rest] = e.text.split('\n').map((l) => l.trim()).filter(Boolean);
        if (first) add('error', first, rest.join('\n'));
        break;
      }
      case 'FLOW_ELEMENT_ERROR':
        add('flow', parts[0].trim(), parts.slice(1).filter(Boolean).join(', '));
        break;
      case 'FLOW_CREATE_INTERVIEW_ERROR':
      case 'FLOW_START_INTERVIEWS_ERROR':
        add('flow', parts[0].trim(), e.event === 'FLOW_START_INTERVIEWS_ERROR' ? (parts[2] ?? '') : '');
        break;
      case 'VALIDATION_RULE':
        rule = parts[parts.length - 1].trim();
        break;
      case 'VALIDATION_FAIL':
        add('rule', `${rule || 'A validation rule'} stopped the save`);
        break;
      case 'DML_BEGIN':
        object(/(?:^|\|)Type:(\w+)/.exec(e.text)?.[1]);
        break;
      case 'CODE_UNIT_STARTED': {
        const unit = parts[parts.length - 1];
        object((/ on (\w+) trigger event/.exec(e.text) ?? /^(?:Flow|Validation|Workflow):(\w+)/.exec(unit))?.[1]);
        break;
      }
    }
  }
  if (log.status.toLowerCase() !== 'success' && !problems.some((p) => p.kind !== 'caught')) {
    // The status is the start of an exception the log has in full.
    const full = problems.find((p) => p.text.includes(log.status) || log.status.includes(p.text));
    if (full) full.kind = 'error';
    else add('error', log.status);
  }
  return { log, problems, objects: [...objects], cut: !!text && /MAXIMUM DEBUG LOG SIZE REACHED|\*{3,} Skipped \d+ bytes/i.test(text), read: text !== null };
}

/** Each problem once, with how often it came. What stopped the person comes first. */
export function joinProblems(all: readonly Problem[]): Problem[] {
  const out: Problem[] = [];
  for (const p of all) {
    const old = out.find((x) => x.kind === p.kind && x.text === p.text && x.where === p.where);
    if (old) old.times += p.times;
    else out.push({ ...p });
  }
  return out.sort((a, b) => Number(a.kind === 'caught') - Number(b.kind === 'caught') || a.at.localeCompare(b.at));
}

// ---- Records ----

/** SOQL takes a date and time without quotes. */
// shortcut: goes by this computer's clock; ask Salesforce for its time when someone's clock is off and records go missing.
const since = (r: Recording) => new Date(Math.floor(r.start / 1000) * 1000).toISOString().replace('.000', '');

/** The most jobs and field changes read per question. */
const JOBS = 50;
const HISTORY = 200;

/** Failed jobs, then for the person themselves what they looked at: a plain save leaves nothing in a log. */
export const firstQueries = (r: Recording): string[] => [
  `SELECT Id, ApexClass.Name, JobType, Status, NumberOfErrors, ExtendedStatus, CreatedDate FROM AsyncApexJob WHERE CreatedById = '${quoted(r.user.id)}' AND CreatedDate >= ${since(r)} ORDER BY CreatedDate LIMIT ${JOBS}`,
  ...(r.me ? [`SELECT Id, Type FROM RecentlyViewed WHERE LastViewedDate >= ${since(r)} LIMIT 100`] : []),
];
export function readFirst([jobs, viewed]: readonly Answer[]): { problems: Problem[]; objects: string[] } {
  return {
    problems: (jobs?.records ?? [])
      .filter((j) => str(j, 'Status') === 'Failed' || Number(get(j, 'NumberOfErrors')) > 0)
      .map((j) => ({ kind: 'job', text: str(j, 'ExtendedStatus') || `${str(j, 'JobType')} job failed`, where: str(j, 'ApexClass.Name'), at: str(j, 'CreatedDate'), times: 1 })),
    objects: [...new Set((viewed?.records ?? []).map((v) => str(v, 'Type')).filter((n) => NAME.test(n)))],
  };
}

export interface Watched {
  name: string;
  label: string;
  /** The field that names a record. */
  title: string;
  fields: Record<string, string>;
}
/** Null when its records don't say who changed them. */
export function watchedOf(info: ObjectInfo): Watched | null {
  const has = (n: string) => info.fields.some((f) => f.name === n);
  if (info.queryable === false || !has('LastModifiedById') || !has('LastModifiedDate') || !has('SystemModstamp') || !has('CreatedDate')) return null;
  return { name: info.name, label: info.label || info.name, title: info.fields.find((f) => f.nameField)?.name ?? 'Id', fields: Object.fromEntries(info.fields.map((f) => [f.name, f.label])) };
}

const RECORDS = 50;
/** SystemModstamp is there because it's indexed: the other date alone can take minutes in a big object. */
export const recordQuery = (w: Watched, r: Recording) =>
  `SELECT ${[...new Set(['Id', w.title, 'CreatedDate', 'LastModifiedDate'])].join(', ')} FROM ${w.name} WHERE SystemModstamp >= ${since(r)} AND LastModifiedDate >= ${since(r)} AND LastModifiedById = '${quoted(r.user.id)}' ORDER BY SystemModstamp LIMIT ${RECORDS}`;

const parentOf = (name: string) => (name.endsWith('__c') ? 'ParentId' : `${name}Id`);
/** Null for objects that can't keep a history. */
export function historyQuery(w: Watched, r: Recording): string | null {
  if (/__(?!c$)[a-z]+$/i.test(w.name)) return null;
  const table = w.name === 'Opportunity' ? 'OpportunityFieldHistory' : w.name.endsWith('__c') ? w.name.replace(/__c$/, '__History') : `${w.name}History`;
  return `SELECT ${parentOf(w.name)}, Field, OldValue, NewValue, CreatedDate FROM ${table} WHERE CreatedById = '${quoted(r.user.id)}' AND CreatedDate >= ${since(r)} ORDER BY CreatedDate LIMIT ${HISTORY}`;
}

export interface Changed {
  id: string;
  object: string;
  name: string;
  made: boolean;
  at: string;
  fields: { label: string; from: string; to: string }[];
}
const isId = (v: string) => /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/.test(v) && /\d/.test(v);

/** A lookup's change comes twice in a field history: with the names, and with the IDs. This keeps the names. */
export function withoutIdTwins<H extends { field: string; from: string; to: string }>(all: readonly H[]): H[] {
  const ids = (h: H) => (!h.from || isId(h.from)) && (!h.to || isId(h.to)) && !!(h.from || h.to);
  return all.filter((h) => !(ids(h) && all.some((o) => o !== h && o.field === h.field && !ids(o))));
}

export function readChanged(w: Watched, r: Recording, records: Answer | undefined, history: Answer | undefined): Changed[] {
  return (records?.records ?? []).map((x) => {
    const id = str(x, 'Id');
    const all = (history?.records ?? []).filter((h) => same(str(h, parentOf(w.name)), id)).map((h) => ({ field: str(h, 'Field'), from: str(h, 'OldValue'), to: str(h, 'NewValue') }));
    const fields = withoutIdTwins(all)
      .filter((h) => h.field !== 'created')
      .map((h) => ({ label: w.fields[h.field] ?? h.field, from: h.from, to: h.to }));
    return { id, object: w.label, name: str(x, w.title) || id, made: Date.parse(str(x, 'CreatedDate')) >= Math.floor(r.start / 1000) * 1000, at: str(x, 'LastModifiedDate'), fields };
  });
}

/** What the queries’ limits left out, in words. A full answer can’t be told from a cut one. */
export function cutShort(jobs: Answer | undefined, watched: readonly Watched[], records: readonly (Answer | undefined)[], history: readonly { w: Watched; answer: Answer | undefined }[]): string[] {
  const full = (a: Answer | undefined, most: number) => (a?.records?.length ?? 0) >= most;
  return [
    ...(full(jobs, JOBS) ? [`Background jobs after the first ${JOBS}`] : []),
    ...watched.filter((_, i) => full(records[i], RECORDS)).map((w) => `Changed ${w.label} records after the first ${RECORDS}`),
    ...history.filter((h) => full(h.answer, HISTORY)).map((h) => `Field changes of ${h.w.label} after the first ${HISTORY}`),
  ];
}

// ---- The report ----

export interface Report {
  rec: Recording;
  stories: LogStory[];
  problems: Problem[];
  changed: Changed[];
  /** What couldn't be read, in words. */
  missed: string[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const stopped = (r: Report) => r.problems.filter((p) => p.kind !== 'caught').length;
export function summary(r: Report): string {
  const n = stopped(r);
  return `${n ? plural(n, 'problem') : 'No problem found'}, ${plural(r.stories.length, 'thing')} ran, ${plural(r.changed.length, 'record')} changed`;
}
export const changeText = (f: Changed['fields'][number]) => `${f.label}: ${f.from || 'empty'} → ${f.to || 'empty'}`;
export const bugTitle = (b: Bug, r: Report, org: string) => (b.title.trim() || r.problems.find((p) => p.kind !== 'caught')?.text || `Bug in ${org}`).replace(/\s+/g, ' ').slice(0, 255);

const when = (at: string | number) => new Date(at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'medium' });
const time = (at: string) => (Number.isFinite(Date.parse(at)) ? new Date(at).toLocaleTimeString('en-US') : '');
const facts = (r: Report, org: { name: string; url: string }): [string, string][] => [['Org', `${org.name} (${org.url})`], ['User', `${r.rec.user.name} (${r.rec.user.username})`], ['Recorded', `${when(r.rec.start)}${r.rec.end ? ` to ${time(new Date(r.rec.end).toISOString())}` : ''}`]];
const ran = (s: LogStory) => `${operation(s.log.operation).label}, ${s.log.status.toLowerCase() === 'success' ? 'worked' : 'failed'}, ${formatSeconds(s.log.durationMs)}`;

/** Plain text, for a task's notes or to paste into Jira. */
export function reportText(b: Bug, r: Report, org: { name: string; url: string }, most = 20_000): string {
  const part = (title: string, lines: string[]) => (lines.length ? `${title}\n${lines.join('\n')}` : '');
  const full = [
    part('Steps', b.steps.trim() ? [b.steps.trim()] : []),
    part('What should happen', b.expected.trim() ? [b.expected.trim()] : []),
    part('What happened', b.actual.trim() ? [b.actual.trim()] : []),
    part('Where', facts(r, org).map(([k, v]) => `${k}: ${v}`)),
    part('What went wrong', r.problems.map((p) => `- ${PROBLEMS[p.kind]}${p.times > 1 ? ` (${p.times} times)` : ''}: ${p.text}${p.where ? `\n  ${p.where.replace(/\n/g, '\n  ')}` : ''}`)),
    part('Records changed', r.changed.map((c) => `- ${c.object} ${c.name} (${c.id}), ${c.made ? 'created' : 'changed'}${c.fields.length ? `\n  ${c.fields.map(changeText).join('\n  ')}` : ''}`)),
    part('What ran', r.stories.map((s) => `- ${time(s.log.start)} ${ran(s)} (${s.log.id})`)),
    part('Couldn’t be read', r.missed.map((m) => `- ${m}`)),
  ].filter(Boolean).join('\n\n');
  // Counted as the core counts it: by character, not by UTF-16 unit.
  const chars = [...full];
  return chars.length <= most ? full : `${chars.slice(0, most - 60).join('')}\n\n… The rest is in the saved report.`;
}

const PICTURE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
export function reportPage(b: Bug, r: Report, org: { name: string; url: string }): string {
  const words = (title: string, v: string) => (v.trim() ? `<h2>${title}</h2><p class="note">${esc(v.trim())}</p>` : '');
  const title = bugTitle(b, r, org.name);
  const shots = b.shots.filter((s) => PICTURE.test(s.url));
  return htmlPage(title, `<h1>${esc(title)}</h1>
<p class="quiet">${facts(r, org).map(([k, v]) => `${k}: ${esc(v)}`).join('<br>')}</p>
${words('Steps', b.steps)}${words('What should happen', b.expected)}${words('What happened', b.actual)}
${shots.length ? `<h2>Screenshots</h2>${shots.map((s) => `<img src="${s.url}" alt="${esc(s.name)}">`).join('')}` : ''}
<h2>What went wrong (${r.problems.length})</h2>
${r.problems.length ? htmlTable(['Kind', 'Message', 'Where', 'Times'], r.problems.map((p) => [PROBLEMS[p.kind], p.text, p.where, p.times])) : '<p>The debug logs show no error.</p>'}
<h2>Records changed (${r.changed.length})</h2>
${r.changed.length ? htmlTable(['Object', 'Record', 'ID', 'What', 'Fields'], r.changed.map((c) => [c.object, c.name, c.id, c.made ? 'Created' : 'Changed', c.fields.map(changeText).join('\n')])) : '<p>None found.</p>'}
<h2>What ran (${r.stories.length})</h2>
${r.stories.length ? htmlTable(['Time', 'What', 'Result', 'Took', 'Debug log'], r.stories.map((s) => [time(s.log.start), operation(s.log.operation).label, s.log.status, formatSeconds(s.log.durationMs), s.log.id])) : '<p>No debug logs came.</p>'}
${r.missed.length ? `<h2>Couldn’t be read</h2><ul>${r.missed.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}`);
}

/** Recordings that were running when the app closed, by username. */
export function loadRecordings(raw: unknown): Record<string, Recording> {
  if (!raw || typeof raw !== 'object') return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, Partial<Recording> | null>).flatMap(([org, r]) =>
      r && typeof r.start === 'number' && typeof r.user?.id === 'string' && typeof r.user.name === 'string' && typeof r.user.username === 'string'
        ? [[org, { user: r.user, me: r.me === true, start: r.start, end: null, flag: typeof r.flag === 'string' ? r.flag : null, level: typeof r.level === 'string' ? r.level : '', before: Array.isArray(r.before) ? r.before.filter((x) => typeof x === 'string') : [] }]]
        : [],
    ),
  );
}
