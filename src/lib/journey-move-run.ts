// Doing a move: one thing at a time in the order they build on each other, each looked at
// before and after. It stops at the first thing that goes wrong and says what's done and what
// isn't. Nothing is sent twice: without an answer the thing is looked up before anything else
// happens. The journey ends as a draft, and publishing stays a decision of its own.

import type { Backend } from './backend';
import { backupName } from './journey-fix';
import { loadJourney } from './journey-load';
import { answerTable, compareEntries, compareMessages, compareTables, entryFor, idsOf, journeyFor, KINDS, lookKey, messageFor, plannedIn, pointsAt, readTableInfo, strings, worldOf, type Line, type MadeParts, type Needs, type Past, type Plan, type PointRow, type Seen, type Table } from './journey-move';
import type { Journey } from './journey-model';
import { oddWords } from './journey-write';
import { text, type McMade, type McMovedTable, type Raw } from './marketing';
import { errorText } from './types';

export type Act = 'table' | 'columns' | 'entry' | 'answer table' | 'answer event' | 'message' | 'update' | 'query' | 'journey' | 'version';
export interface Step {
  /** The part's ID, and ` table` after it for a wait's data extension. */
  id: string;
  line: Line;
  act: Act;
  /** What it does, for the dry run, the log and the questions. */
  words: string;
}
const low = (s: string) => s.toLowerCase();
const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Every request of a plan, in order. The dry run shows these, and the run does exactly these. */
export function stepsOf(needs: Needs, plan: Plan): Step[] {
  const out: Step[] = [];
  for (const kind of ['table', 'entry', 'listener', 'block', 'message', 'query', 'journey'] as const)
    for (const line of plan.lines.filter((l) => l.part.kind === kind)) {
      const { part, pick, name } = line;
      const add = (act: Act, words: string, id = part.id) => out.push({ id, line, act, words });
      if (kind === 'table' && part.raw) {
        const a = readTableInfo(part.raw);
        if (pick === 'create') add('table', `Make the data extension “${name}” with ${counted(a.columns.length, 'column')} and no rows`);
        if (pick === 'add') add('columns', `Add to the data extension “${name}”: ${compareTables(a, readTableInfo(line.there!)).missing.map((c) => c.name).join(', ')}`);
      } else if (kind === 'entry' && pick === 'create') add('entry', `Make the entry “${name}”, without a schedule`);
      else if (kind === 'listener') {
        add('answer table', `Make the data extension for the answers to “${part.name}”, with ${counted(answerTable(needs, line).columns.length, 'column')} and no rows`, `${part.id} table`);
        add('answer event', `Make the event that “${part.name}” listens to`);
      } else if ((kind === 'block' || kind === 'message') && (pick === 'create' || pick === 'update')) add(pick === 'create' ? 'message' : 'update', pick === 'create' ? `Make the ${low(KINDS[kind].one)} “${name}”` : `Save a backup of the ${low(KINDS[kind].one)} “${name}”, then update it`);
      else if (kind === 'query' && pick === 'create') add('query', `Make the SQL query “${name}”. It isn’t run`);
      else if (kind === 'journey') {
        if (pick === 'create') add('journey', `Make the journey “${name}” as a draft`);
        if (pick === 'version') add('version', `Save a backup of the journey “${name}”, then make a new draft version of it`);
        if (pick === 'draft') add('version', `Save a backup of the draft of “${name}”, then change that draft`);
      }
    }
  return out;
}

/** What a step makes or changes, by name. */
export const thingOf = ({ act, line: { part, name } }: Step) =>
  act === 'answer table' ? `Data extension for the answers to “${part.name}”` : act === 'answer event' ? `Event of “${part.name}”` : act === 'columns' ? `Added columns of “${name}”` : act === 'version' ? `Draft version of “${name}”` : `${KINDS[part.kind].one} “${name}”${act === 'update' ? ', as it’s changed' : ''}`;

const newTable = (t: Table, key: string, name: string): McMovedTable => ({
  key, name, description: t.description, keep: t.goes?.keep ?? null, byEmail: t.byEmail,
  columns: t.columns.map(({ id: _, ...c }) => c),
  // A package writes the column's name with other capital letters.
  sendBy: t.sendBy ? (t.columns.find((c) => low(c.name) === low(t.sendBy!))?.name ?? null) : null,
});

/** What a step sends. In a dry run the IDs of what isn't made yet are made up. */
export function bodyOf(step: Step, needs: Needs, plan: Plan, made: MadeParts, sets: Raw[] | null): Raw {
  const { line, act } = step;
  const { part } = line;
  const ids = idsOf(needs, plan.lines, plan.values, made, sets);
  const a = part.kind === 'table' && part.raw ? readTableInfo(part.raw) : null;
  if (act === 'table') return newTable(a!, line.key, line.name) as unknown as Raw;
  if (act === 'columns') return { key: line.key, columns: newTable({ ...a!, columns: compareTables(a!, readTableInfo(line.there!)).missing }, '', '').columns.map((c) => ({ ...c, key: false, required: c.required && !!c.standard })) };
  if (act === 'answer table') return newTable(answerTable(needs, line), line.table!.key, line.table!.name) as unknown as Raw;
  if (act === 'answer event') return { type: 'WaitUntilChatResponse', name: line.name, description: '', mode: 'Production', category: 'Event', eventDefinitionKey: line.key, dataExtensionId: text(made[`${part.id} table`]?.ObjectID) || ids.listeners.get(part.id)!.id, isVisibleInPicker: false, disableDEDataLogging: true, arguments: {} };
  if (act === 'entry') return entryFor(part, line, ids, needs);
  if (act === 'message' || act === 'update') return messageFor(part, line, ids, needs);
  if (act === 'query') {
    const target = needs.parts.find((p) => p.kind === 'table' && low(p.key) === low(text(part.raw!.targetKey)));
    const to = plan.lines.find((l) => l.part === target);
    return { key: line.key, name: line.name, description: text(part.raw!.description), sql: text(part.raw!.queryText), target: to?.key ?? '', mode: ['Overwrite', 'Update', 'Append'][Number(text(part.raw!.targetUpdateTypeId) || -1)] ?? text(part.raw!.targetUpdateTypeName) };
  }
  return journeyFor(needs.journeys.find((j) => part.key === j.key)!, line, ids, needs);
}

export type LogState = 'done' | 'failed' | 'unsure' | 'back' | 'note';
export interface LogLine {
  at: string;
  state: LogState;
  words: string;
  detail: string;
}
export interface Done {
  step: string;
  words: string;
  /** What it made or changed, by name. */
  thing: string;
  /** What it is for taking it back. Null when that can't be done from here. */
  back: { what: 'journey' | 'event' | 'table' | 'message'; id: string } | null;
  /** Why not, and what to do instead. */
  instead: string;
  /** The draft version it made of a journey that was there, or the draft it changed. */
  draft?: { id: string; version: number; name: string };
}
export interface Job {
  made: MadeParts;
  done: Done[];
  log: LogLine[];
  /** The step it stopped at. */
  stopped: { step: Step; why: string; unsure: boolean } | null;
  /** The journeys as they are in B now, by their key in A: the ID and the version. */
  journeys: Record<string, { id: string; version: number; name: string }>;
  over: boolean;
}
export const newJob = (): Job => ({ made: {}, done: [], log: [], stopped: null, journeys: {}, over: false });

export interface Doing {
  b: Backend;
  account: string;
  yes: string;
  folder: string;
  needs: Needs;
  plan: Plan;
  seen: Seen;
  /** Called after each step, and before one with the words of what goes on. */
  tell: (job: Job, now: string) => void;
  stop: () => boolean;
}

/** Finds a thing by the key it was to get: what became of a request without an answer. */
export async function lookUp(b: Backend, account: string, step: Step): Promise<Raw | null> {
  const { act, line } = step;
  if (act === 'entry' || act === 'answer event') return b.marketingEvent(account, line.key);
  const [what, key] = act === 'table' || act === 'columns' ? (['table', line.key] as const) : act === 'answer table' ? (['table', line.table!.key] as const) : act === 'message' || act === 'update' ? (['message', line.key] as const) : act === 'query' ? (['query', line.key] as const) : (['journey', line.key] as const);
  const hit = (await b.marketingFind(account, what, 'key', key))[0] ?? null;
  if (!hit) return null;
  if (what === 'message') return b.marketingMessage(account, text(hit.id));
  return what === 'journey' ? b.marketingJourney(account, text(hit.id), null) : hit;
}

/** What isn't as it was meant, after a step. Empty when it's right. */
function wrongAfter(step: Step, body: Raw, now: Raw): string {
  const { act } = step;
  if (act === 'table' || act === 'answer table' || act === 'columns') {
    const has = new Set(readTableInfo(now).columns.map((c) => low(c.name)));
    const gone = (body as unknown as McMovedTable).columns.filter((c) => !has.has(low(c.name)));
    return gone.length ? `It doesn’t have ${gone.map((c) => c.name).join(', ')}.` : '';
  }
  if (act === 'entry' || act === 'answer event') return low(text(now.dataExtensionId)) === low(text(body.dataExtensionId)) ? compareEntries(body, now).map((w) => `${w}.`).join(' ') : 'It reads another data extension than it should.';
  if (act === 'message' || act === 'update') return compareMessages(body, now).map((w) => `${w}.`).join(' ');
  if (act === 'query') return text(now.queryText).trim() === text(body.sql).trim() || !text(now.queryText) ? '' : 'Its SQL isn’t what it should be.';
  // A version that was there before can have the same steps.
  if (act === 'version' && !/^draft$/i.test(text(now.status))) return 'It isn’t a draft.';
  const odd = oddWords(body, now);
  return odd.length ? `It isn’t what was meant: ${odd.slice(0, 6).join(', ')}${odd.length > 6 ? ` and ${odd.length - 6} more` : ''}.` : '';
}

/** Goes on with a job until everything is there or something goes wrong. */
export async function runMove(d: Doing, job: Job): Promise<Job> {
  const { b, account, yes, folder, needs, plan } = d;
  const sets = d.seen.get(lookKey({ what: 'sets', by: 'id', value: '' }));
  const theirs = Array.isArray(sets) ? sets : null;
  const log = (state: LogState, words: string, detail = '') => job.log.push({ at: new Date().toISOString(), state, words, detail });
  const open = job.stopped;
  job.stopped = null;
  const finish = (step: Step, now: Raw, instead = '') => {
    job.made[step.id] = now;
    const { act } = step;
    const id = text(now.id) || text(now.ObjectID);
    const what = act === 'table' || act === 'answer table' ? 'table' : act === 'entry' || act === 'answer event' ? 'event' : act === 'message' ? 'message' : act === 'journey' ? 'journey' : null;
    job.done.push({ step: step.id, words: step.words, thing: thingOf(step), back: what && !instead ? { what, id } : null, instead: instead || (act === 'columns' ? 'Added columns stay. Remove them in Contact Builder if you don’t want them.' : act === 'update' ? 'The message before the change is in your backup folder.' : act === 'query' ? 'Delete the query in Automation Studio. It never ran.' : act === 'version' ? 'Delete this draft version in Journey Builder. What was there before is in your backup folder.' : '') });
    const draft = { id, version: Number(now.version) || 1, name: text(now.name) };
    if (act === 'version') job.done[job.done.length - 1].draft = draft;
    if (act === 'journey' || act === 'version') job.journeys[step.line.part.key] = draft;
  };
  /** It's there although no answer said so. It may be somebody else's by now, so it isn't taken back. */
  const found = (step: Step, there: Raw, how: string) => {
    finish(step, there, ['columns', 'update', 'version'].includes(step.act) ? '' : 'It was found later, so OreiOne doesn’t take it back. Delete it by hand if you don’t want it.');
    log('done', step.words, how);
  };
  const steps = stepsOf(needs, plan);
  for (const step of steps) {
    if (job.made[step.id]) continue;
    if (d.stop()) {
      job.stopped = { step, why: 'You stopped it here.', unsure: false };
      log('note', 'Stopped by you', step.words);
      break;
    }
    d.tell(job, step.words);
    const halt = (why: string, unsure = false) => {
      job.stopped = { step, why, unsure };
      log(unsure ? 'unsure' : 'failed', step.words, why);
    };
    const lost = open?.unsure && open.step.id === step.id;
    let looked = false;
    let body: Raw = {};
    /** Whether the request went out: from then on it may have been done, whatever comes back. */
    let sent = false;
    const send = <T,>(ask: Promise<T>) => ((sent = true), ask);
    try {
      body = bodyOf(step, needs, plan, job.made, theirs);
      if (lost) {
        // Its answer was lost the last time. It may be there by now, and a second one must not be made.
        const there = await lookUp(b, account, step);
        looked = true;
        if (there && !wrongAfter(step, body, there)) {
          found(step, there, 'Marketing Cloud had it all the same.');
          continue;
        }
      }
      if (step.act === 'entry' || step.act === 'answer event') if (!text(body.dataExtensionId) || plannedIn(plan.lines).has(low(text(body.dataExtensionId)))) throw new Error('Its data extension isn’t there yet, so nothing was sent.');
      let got: McMade;
      if (step.act === 'table' || step.act === 'answer table') got = await send(b.marketingMakeTable(account, yes, body as unknown as McMovedTable));
      else if (step.act === 'columns') got = await send(b.marketingAddColumns(account, yes, step.line.key, (body as unknown as McMovedTable).columns));
      else if (step.act === 'entry' || step.act === 'answer event') got = await send(b.marketingMakeEvent(account, yes, body));
      else if (step.act === 'message') {
        left(body, plan);
        got = await send(b.marketingMakeMessage(account, yes, body));
      } else if (step.act === 'update') {
        left(body, plan);
        const there = await b.marketingMessage(account, text(step.line.there!.id));
        if (!there) throw new Error('It isn’t there any more. Compare again.');
        log('note', 'Backup saved', await b.journeyBackup(folder, backupName({ name: `Message ${step.line.name}`, version: 0 }).replace(' v0 ', ' '), JSON.stringify(there, null, 2)));
        if (text(there.modifiedDate) !== text(step.line.there!.modifiedDate)) throw new Error('Somebody changed it since you compared. Compare again.');
        got = await send(b.marketingChangeMessage(account, yes, text(there.id), text(there.modifiedDate), body));
      } else if (step.act === 'query') got = await send(b.marketingMakeQuery(account, yes, body as Parameters<Backend['marketingMakeQuery']>[2]));
      else {
        left(body, plan);
        if (step.act === 'journey') {
          got = await send(b.marketingMakeJourney(account, yes, body));
        } else {
          const there = await b.marketingJourney(account, text(step.line.there!.id), null);
          if (Number(there.version) !== Number(step.line.there!.version) || text(there.modifiedDate) !== text(step.line.there!.modifiedDate)) throw new Error('Somebody changed the journey since you compared. Compare again.');
          log('note', 'Backup saved', await b.journeyBackup(folder, backupName({ name: text(there.name), version: Number(there.version) || 0 }), JSON.stringify(there, null, 2)));
          const saved = await send(b.marketingDraft(account, yes, text(there.id), Number(there.version), text(there.modifiedDate), { ...body, key: there.key }));
          got = { answered: saved.answered, now: saved.journey };
        }
      }
      if (!got.now) {
        halt(got.answered ? 'Marketing Cloud took it, but OreiOne couldn’t read it again. It may show up a little later.' : 'Marketing Cloud didn’t answer, and it couldn’t be found. It may still show up.', true);
        break;
      }
      const wrong = wrongAfter(step, body, got.now);
      finish(step, got.now);
      if (wrong) {
        halt(`It’s there, but not as it should be. ${wrong}`);
        break;
      }
      log('done', step.words, got.answered ? '' : 'Marketing Cloud didn’t answer, but it’s there.');
    } catch (e) {
      // An error can come although it was done, so it's looked up before anything is said. What was
      // unsure before stays unsure until it could be looked up.
      const there = sent ? await lookUp(b, account, step).catch(() => undefined) : null;
      if (there && !wrongAfter(step, body, there)) {
        found(step, there, `Marketing Cloud gave an error, but it’s there. ${errorText(e)}`);
        continue;
      }
      halt(there === undefined ? `${errorText(e)} Whether it was done all the same couldn’t be looked up.` : errorText(e), there === undefined || (!!lost && !looked));
      break;
    }
    d.tell(job, '');
  }
  job.over = !job.stopped;
  if (job.over) log('note', 'Everything is there', `${counted(job.done.length, 'step')} done.`);
  d.tell(job, '');
  return job;
}

/** Nothing may go out with an ID that was only made up for the plan. */
function left(body: Raw, plan: Plan) {
  const mine = plannedIn(plan.lines);
  let bad = '';
  strings(body, (s) => {
    for (const x of s.match(/[0-9a-f]{8}-[0-9a-f-]{27}|\b9\d{9}\b/gi) ?? []) if (mine.has(low(x))) bad ||= x;
  });
  const conf = JSON.stringify(body).match(/"(?:assetId|emailId)":"?(\d+)/g) ?? [];
  if (!bad) bad = conf.map((c) => /\d+/.exec(c)![0]).find((n) => mine.has(n)) ?? '';
  if (bad) throw new Error('Something it needs isn’t there yet, so nothing was sent. Compare again.');
}

/** What a move made or changed among the messages and blocks, for the next moves of its journeys. */
export const pastOf = (job: Job): Past => Object.fromEntries(Object.entries(job.made).filter(([id]) => /^(message|block) /.test(id)).map(([, raw]) => [text(raw.id), text(raw.modifiedDate)]));

export interface Checked {
  journey: Journey;
  rows: PointRow[];
  odd: string[];
  unread: string[];
}
/** Reads a moved journey again and says what each message and wait really points at. */
export async function checkMoved(b: Backend, d: Pick<Doing, 'account' | 'needs' | 'plan' | 'seen'>, job: Job, key: string, say: (words: string) => void = () => {}): Promise<Checked> {
  const at = job.journeys[key];
  const { needs, plan } = d;
  const sets = d.seen.get(lookKey({ what: 'sets', by: 'id', value: '' }));
  const ids = idsOf(needs, plan.lines, plan.values, job.made, Array.isArray(sets) ? sets : null);
  const line = plan.lines.find((l) => l.part.kind === 'journey' && l.part.key === key)!;
  const raw = journeyFor(needs.journeys.find((j) => j.key === key)!, line, ids, needs);
  const got = await loadJourney(b, d.account, at.id, at.version, say);
  return { journey: got.journey, rows: pointsAt({ raw, world: worldOf(needs, plan.lines, ids, job.made) }, { raw: got.journey.raw, world: got.world }), odd: oddWords(raw, got.journey.raw), unread: got.world.unread };
}

/** The log as a text to save: what was done, when and what became of it. */
export function logText(job: Job, plan: Plan, from: string): string {
  const says: Record<LogState, string> = { done: 'done', failed: 'FAILED', unsure: 'NOT SURE', back: 'taken back', note: 'note' };
  return [`Move from ${from} to ${plan.target.account}${plan.target.mid ? ` (MID ${plan.target.mid})` : ''}${plan.target.code ? `, ${plan.target.code}` : ''}`, '', ...job.log.map((l) => `${l.at}  ${says[l.state]}  ${l.words}${l.detail ? `. ${l.detail}` : ''}`), ''].join('\n');
}
