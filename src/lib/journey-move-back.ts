// Taking back what a move made. First it looks who uses it by now, and only reads for that.
// Then what nobody uses is deleted, the last first. What something else uses stays, and so
// does what couldn't be checked.

import type { Backend } from './backend';
import { tablesIn } from './code-library';
import { each } from './direct';
import { isJourney, readJourneyModel } from './journey-model';
import { blocksIn, legacyOf, lookupsIn } from './journey-move';
import { namesIn } from './journey-move-load';
import { lookUp, thingOf, type Done, type Job, type LogState } from './journey-move-run';
import { mcTime, text, type McList, type Raw } from './marketing';
import { errorText } from './types';

const low = (s: string) => s.toLowerCase();
const DAY = 86_400_000;

export interface Back {
  /** What nobody else uses, the first to delete first. */
  goes: Done[];
  /** What stays, and why. With the step's ID when it isn't sure whether it was made. */
  stays: { words: string; thing: string; why: string; step?: string }[];
}

/** A journey, an event, a message or an activity that could use a made thing. */
interface User {
  name: string;
  raw: Raw;
  /** All of it, in small letters. */
  all: string;
  /** The data extensions it names. */
  tables: string[];
}
function namedIn(raw: Raw): string[] {
  if (isJourney(raw)) return namesIn(readJourneyModel(raw, 'account'));
  if (raw.queryText) return [text(raw.targetKey), text(raw.targetName), ...tablesIn(text(raw.queryText), 'query').map((x) => x.name)];
  return raw.script ? tablesIn(text(raw.script), 'script').map((x) => x.name) : lookupsIn(raw);
}
const user = (name: string, raw: Raw): User => ({ name, raw, all: low(JSON.stringify(raw)), tables: namedIn(raw).map(low) });
/** Whether it has the made thing in it. */
function uses({ raw, all, tables }: User, made: Raw, what: NonNullable<Done['back']>['what']): boolean {
  const [id, key, name] = [text(made.id) || text(made.ObjectID), text(made.eventDefinitionKey) || text(made.CustomerKey) || text(made.customerKey), text(made.name) || text(made.Name)].map(low);
  if (what === 'table') return all.includes(id) || tables.includes(key) || tables.includes(name);
  if (what !== 'message') return all.includes(id) || (!!key && all.includes(key));
  const second = legacyOf(made);
  if (isJourney(raw)) return new RegExp(`(?<!\\d)${id}(?!\\d)${second ? `|"emailid":"?${second}(?!\\d)` : ''}`).test(all);
  return blocksIn(raw).some((c) => low(c.by === 'name' ? c.value.split(/\\+/).pop()! : c.value) === { id, key, name }[c.by]);
}

/** Looks who uses what a move made. Nothing is changed. */
export async function lookBack(b: Backend, account: string, job: Job, say: (words: string) => void = () => {}): Promise<Back> {
  const left = [...job.done].reverse();
  const why = (x: Done) => (x.back ? '' : x.draft ? 'It needs the rest, so delete this draft version in Journey Builder too. What was there before is in your backup folder.' : x.instead);
  say('Looking whether the journey is still a draft');
  for (const x of left) {
    if (!x.draft) continue;
    // A version that people may be in needs all of it, and it stays itself.
    const { id, version, name } = x.draft;
    const all = await b.marketingVersions(account, id).catch((e: unknown) => errorText(e));
    const now = typeof all === 'string' ? null : all.find((v) => Number(v.version) === version);
    const no = typeof all === 'string' ? `Whether version ${version} of “${name}” is still a draft couldn’t be looked up. ${all}` : now && !/^draft$/i.test(text(now.status)) ? `Version ${version} of “${name}” was published since, and it uses what this move made.` : '';
    if (no) return { goes: [], stays: left.map((d) => ({ words: d.words, thing: d.thing, why: d === x || d.back ? no : d.instead })) };
  }
  const back: Back = { goes: [], stays: [] };
  /** Everything that could use a made thing, with its name. */
  const users: User[] = [];
  const unread = { journeys: '', events: '', code: '', activities: '' };
  const read = async (what: keyof typeof unread, words: string, ask: () => Promise<McList>): Promise<Raw[]> => {
    say(`Looking who uses it: ${words}`);
    try {
      const got = await ask();
      if (got.items.length < got.count) unread[what] ||= `There are more ${words} than OreiOne reads.`;
      return got.items;
    } catch (e) {
      unread[what] ||= errorText(e);
      return [];
    }
  };
  // Only what was changed after the move began can use what it made. A day more, for clocks that differ.
  const since = Date.parse(job.log[0]?.at ?? '') - DAY;
  const recent = (x: Raw) => !(Date.parse(mcTime(x.modifiedDate) ?? '') < since);
  const drafts = new Set(left.flatMap((x) => (x.draft ? [`${x.draft.id} ${x.draft.version}`] : x.back?.what === 'journey' ? [`${x.back.id} 1`] : [])));
  const journeys = new Map([...(await read('journeys', 'journeys', () => b.marketingJourneys(account, false))), ...(await read('journeys', 'running journeys', () => b.marketingJourneys(account, true)))].filter(recent).map((j) => [`${text(j.id)} ${text(j.version)}`, j]));
  let done = 0;
  await each([...journeys].filter(([key]) => !drafts.has(key)), 5, async ([, j]) => {
    say(`Looking who uses it: ${++done} of ${journeys.size} journeys`);
    try {
      users.push(user(`The journey “${text(j.name)}”`, await b.marketingJourney(account, text(j.id), Number(j.version) || null)));
    } catch (e) {
      unread.journeys ||= `“${text(j.name)}” couldn’t be read. ${errorText(e)}`;
    }
  });
  // By its key too: the list may write an entry's ID in another way.
  const mine = new Set(left.flatMap((x) => (x.back ? [x.back.id, text(job.made[x.step]?.eventDefinitionKey)] : [])).filter(Boolean));
  for (const e of await read('events', 'entries', () => b.marketingEvents(account))) if (!mine.has(text(e.id)) && !mine.has(text(e.eventDefinitionKey))) users.push(user(`The entry “${text(e.name)}”`, e));
  // The data extensions of the waits are named by nobody.
  const named = (x: Done) => x.back?.what === 'message' || (x.back?.what === 'table' && !x.step.startsWith('listener '));
  if (left.some(named)) {
    for (const kind of ['emails', 'blocks', 'messages', 'pages'] as const) for (const m of (await read('code', kind, () => b.marketingCodeContent(account, kind))).filter(recent)) if (!mine.has(text(m.id))) users.push(user(`“${text(m.name)}”`, m));
    for (const x of await read('activities', 'SQL queries', () => b.marketingCodeActivities(account, true))) users.push(user(`The SQL query “${text(x.name)}”`, x));
    for (const x of await read('activities', 'scripts', () => b.marketingCodeActivities(account, false))) users.push(user(`The script “${text(x.name)}”`, x));
    for (const x of await read('activities', 'imports', () => b.marketingActivities(account, 'imports'))) users.push(user(`The import “${text(x.name)}”`, x));
  }
  const open = job.stopped?.unsure ? job.stopped.step : null;
  if (open) {
    const there = await lookUp(b, account, open).catch(() => undefined);
    if (there) users.push(user(`“${text(there.name) || text(there.Name)}”`, there));
    if (there !== null) back.stays.push({ step: open.id, words: open.words, thing: thingOf(open), why: there ? 'It isn’t sure whether this move did it. Look there yourself.' : 'Whether it was done couldn’t be looked up. Look there yourself.' });
  }
  for (const x of left) {
    const made = job.made[x.step] ?? {};
    const what = x.back?.what;
    // A journey with a second version, or one that's published, isn't only this move's any more.
    const other = what === 'journey' ? await b.marketingVersions(account, x.back!.id).then((all) => (all.some((v) => Number(v.version) !== 1 || !/^draft$/i.test(text(v.status))) ? 'It was published or got another version since.' : ''), (e: unknown) => `Whether it’s still a draft couldn’t be looked up. ${errorText(e)}`) : '';
    const by = what && what !== 'journey' ? users.find((u) => uses(u, made, what)) : undefined;
    const blind = !what || what === 'journey' ? '' : unread.journeys || (what === 'table' ? unread.events : '') || (named(x) ? unread.code || (what === 'table' ? unread.activities : '') : '');
    const no = why(x) || other || (by ? `${by.name} uses it.` : blind && `Whether something else uses it couldn’t be looked up. ${blind}`);
    if (!no) {
      back.goes.push(x);
      continue;
    }
    back.stays.push({ words: x.words, thing: x.thing, why: no });
    // What stays keeps what it's made of. The draft that stays is one nobody is in.
    if (!x.draft) users.push(user(`“${text(made.name) || text(made.Name)}”`, made));
  }
  return back;
}

/** Takes back what a look said can go. */
export async function takeBack(b: Backend, account: string, yes: string, job: Job, look: Back, tell: (job: Job, now: string) => void, stop: () => boolean = () => false): Promise<Job> {
  const log = (state: LogState, words: string, detail = '') => job.log.push({ at: new Date().toISOString(), state, words, detail });
  for (const x of look.stays) log('note', `Stays: ${x.words}`, x.why);
  for (const x of look.goes) {
    if (!x.back || stop()) break;
    tell(job, `Taking back: ${x.words}`);
    try {
      const got = await b.marketingTakeBack(account, yes, x.back.what, x.back.id);
      if (got.gone === false) throw new Error('Marketing Cloud still has it.');
      if (got.gone === null) {
        log('unsure', `Take back: ${x.words}`, 'Whether it’s gone couldn’t be looked up. Look there yourself.');
        x.back = null;
        x.instead = 'Look there whether it’s gone.';
        break;
      }
      log('back', `Taken back: ${x.words}`);
      job.done = job.done.filter((y) => y !== x);
      delete job.made[x.step];
      if (x.back.what === 'journey') job.journeys = Object.fromEntries(Object.entries(job.journeys).filter(([, j]) => j.id !== x.back!.id));
    } catch (e) {
      // What it's made of can't go while it's there itself.
      log('failed', `Take back: ${x.words}`, errorText(e));
      break;
    }
  }
  if (look.goes.length) {
    job.over = false;
    // It may be there, so nobody should read that everything is gone.
    for (const x of look.stays) if (x.step) job.done.push({ step: x.step, words: x.words, thing: x.thing, back: null, instead: x.why });
  }
  tell(job, '');
  return job;
}
