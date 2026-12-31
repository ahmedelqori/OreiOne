// Changing a journey in an account, in the order that's safe: a backup first, then a draft,
// then the message. Nothing is sent twice: when Marketing Cloud doesn't answer, what's there
// now is read instead, and what was meant is compared with it.

import type { Backend } from './backend';
import { checkJourney, validationWords, waitRows } from './journey-check';
import { differences } from './journey-edit';
import { backupName, comparable, type AssetChange, type Plan } from './journey-fix';
import { loadVersions, waitingNow } from './journey-load';
import { readAsset, readJourneyModel, type Journey, type Path, type World } from './journey-model';
import { list, obj, readHistory, text, type Raw } from './marketing';
import { errorText } from './types';

type Say = (words: string) => void;
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Where two journeys differ, by step, without what Marketing Cloud fills in itself. */
export function oddWords(meant: Raw, there: Raw): string[] {
  const [a, b] = [comparable(meant), comparable(there)];
  const names = (raw: Raw) => new Map(readJourneyModel(raw, 'account').steps.map((s) => [s.key, s.name]));
  const known = new Map([...names(meant), ...names(there)]);
  const words = (p: Path) => {
    if (p[0] !== 'activities' || typeof p[1] !== 'number') return `The journey: ${p.join('.')}`;
    const key = text(list(a.activities)[p[1]]?.key) || text(list(b.activities)[p[1]]?.key);
    return `${known.get(key) ?? key}: ${p.slice(2).filter((k) => typeof k === 'string').join('.') || 'the whole step'}`;
  };
  // The same steps in another order aren't a difference.
  const byKey = (raw: Raw): Raw => ({ ...raw, activities: list(raw.activities).sort((x, y) => text(x.key).localeCompare(text(y.key))) });
  [a.activities, b.activities] = [byKey(a).activities, byKey(b).activities];
  return [...new Set(differences(a, b).map(words))];
}

export interface Saved {
  backups: string[];
  /** The draft that was made. Null when none was needed, or when it couldn't be found or read. */
  draft: Journey | null;
  /** What's different from what was meant. Must be empty. */
  odd: string[];
  /** `why` is a whole sentence: one that couldn't be read again may be changed all the same. */
  messages: { name: string; done: boolean; why: string }[];
  /** What didn't work. The rest was done. */
  problems: string[];
}

/** Saves a plan: a backup of the journey and of each message it changes, then a draft version, then the messages. */
export async function saveFixes(b: Backend, account: string, yes: string, j: Journey, plan: Plan, folder: string, say: Say = () => {}): Promise<Saved> {
  if (plan.strays.length) throw new Error(`Something else would change too (${plan.strays[0].join('/')}), so nothing was saved.`);
  const out: Saved = { backups: [], draft: null, odd: [], messages: [], problems: [] };
  const assets = [...new Set(plan.assets.map((x) => x.asset))].map((id) => ({ id, all: plan.assets.filter((x) => x.asset === id) }));
  say('Saving a backup');
  const now = new Date();
  out.backups.push(await b.journeyBackup(folder, backupName(j, now), JSON.stringify(j.raw, null, 2)));
  for (const x of assets) {
    const { id, all } = x;
    const raw = await b.marketingMessage(account, id);
    if (!raw) throw new Error(`The message ${all[0].name || id} isn’t in Content Builder any more, so nothing was changed.`);
    out.backups.push(await b.journeyBackup(folder, backupName({ name: `Message ${all[0].name || id}`, version: 0 }, now).replace(' v0 ', ' '), JSON.stringify(raw, null, 2)));
    // Another journey with the same message may have brought the change already.
    const a = readAsset(raw);
    const has = (c: AssetChange) => (c.kind === 'button' ? a.buttons.find((y) => y.key === c.key)?.sends : a.variables.find((y) => y.where.replace('body ', '') === c.key)?.value);
    x.all = all.filter((c) => has(c) !== c.now);
    if (!x.all.length) out.messages.push({ name: all[0].name || id, done: true, why: '' });
  }
  if (plan.changes.length) {
    say('Saving the draft');
    const got = await b.marketingDraft(account, yes, j.id, j.version, text(j.raw.modifiedDate), plan.doc);
    if (got.journey) {
      out.draft = readJourneyModel(got.journey, 'account');
      out.odd = oddWords(plan.doc, got.journey);
    } else if (got.answered) {
      // It's saved, so its messages are changed too: a second try would only meet this draft.
      out.problems.push('Marketing Cloud took the draft, but OreiOne couldn’t read it again to check it. It may show up a little later. Open the journey again and look at its versions, and don’t save this a second time.');
    } else {
      const rest = assets.some((x) => x.all.length) ? ' The messages that belong to it weren’t changed.' : '';
      out.problems.push(`Marketing Cloud didn’t answer, and OreiOne couldn’t find out whether the draft is saved. Open the journey again and look at its versions before you try again.${rest}`);
      return out;
    }
  }
  for (const { id, all } of assets) {
    if (!all.length) continue;
    say(`Changing the message ${all[0].name}`);
    try {
      const got = await b.marketingSetMessage(account, yes, id, all.map(({ kind, key, was, now }) => ({ kind, key, was, now })));
      const name = all[0].name || id;
      const why = got.done
        ? ''
        : !got.after
          ? `${got.answered ? 'Marketing Cloud took the change' : 'Marketing Cloud didn’t answer to the change'} of ${name}, and OreiOne couldn’t read the message again. Look at it in Content Builder.`
          : got.answered
            ? `${name} isn’t what it should be after the change. Look at it in Content Builder.`
            : `${name} wasn’t changed. Marketing Cloud didn’t answer.`;
      out.messages.push({ name, done: got.done, why });
    } catch (e) {
      out.messages.push({ name: all[0].name || id, done: false, why: `${all[0].name || id} wasn’t changed. ${errorText(e)}` });
    }
  }
  return out;
}

export interface Before {
  /** The versions that hold people now. */
  versions: { version: number; status: string; people: number | null }[];
  /** How many may be waiting for an answer in the version that runs. Null when nothing runs or it can't be read. */
  waiting: number | null;
  /** Whether the version that runs waits for answers at all. */
  answers: boolean;
  /** Whether the history was cut, so there may be more. */
  more: boolean;
  /** What's surely wrong in the version to publish. */
  wrong: string[];
  why: string;
}
/** What publishing this version means for the people inside. */
export async function beforePublish(b: Backend, account: string, j: Journey, w: World): Promise<Before> {
  const versions = (await loadVersions(b, account, j.id)).filter((v) => v.version !== j.version && v.people !== 0 && !/^(draft|stopped|deleted)$/i.test(v.status));
  const out: Before = { versions, waiting: null, answers: false, more: false, wrong: checkJourney(j, w).findings.filter((f) => f.level === 'bad' && f.sure).map((f) => f.title), why: '' };
  const live = versions.find((v) => /^published$/i.test(v.status));
  if (!live) return out;
  try {
    const raw = await b.marketingJourney(account, j.id, live.version);
    const old = readJourneyModel(raw, 'account');
    const longest = Math.max(0, ...waitRows(old).map((r) => r.minutes)) / 60;
    if (!longest) return { ...out, waiting: 0 };
    out.answers = true;
    const got = await b.marketingJourneyHistory(account, text(raw.definitionId) || old.id, longest <= 24 ? 24 : longest <= 168 ? 168 : 720);
    return { ...out, waiting: waitingNow(readHistory(got.csv), old), more: got.cut };
  } catch (e) {
    // Not known: then it's said as if it did.
    return { ...out, answers: true, why: errorText(e) };
  }
}

const told = (raw: unknown) => list(raw).map((x) => validationWords({ code: text(x.errorCode) || text(x.code), text: text(x.errorDetail) || text(x.message) || JSON.stringify(x) }));
export interface Followed {
  state: 'done' | 'error' | 'waiting';
  errors: string[];
  warnings: string[];
}
const EVERY = 3000;
/** Asks how far a publish or a validation is until it's over. After `most` looks it says it still goes on. */
export async function follow(b: Backend, account: string, publish: boolean, ticket: string, say: Say = () => {}, every = EVERY, most = 200): Promise<Followed> {
  let silent = 0;
  for (let i = 0; i < most; i++) {
    if (i) await pause(every);
    let raw: Raw;
    try {
      raw = await b.marketingProgress(account, publish, ticket);
      silent = 0;
    } catch (e) {
      if (++silent >= 5) return { state: 'waiting', errors: [errorText(e)], warnings: [] };
      continue;
    }
    const status = text(raw.status);
    const [errors, warnings] = [told(raw.errors), told(raw.warnings)];
    if (/completed$/i.test(status)) return { state: errors.length ? 'error' : 'done', errors, warnings };
    if (/error|fail/i.test(status)) return { state: 'error', errors: errors.length ? errors : [text(raw.message) || status], warnings };
    say(publish ? 'Marketing Cloud is publishing' : 'Marketing Cloud is checking');
  }
  return { state: 'waiting', errors: [], warnings: [] };
}

export interface Published extends Followed {
  status: string;
  odd: string[];
}
/** Publishes a draft, waits until it's done, then reads what's live and compares it with the draft. */
export async function publish(b: Backend, account: string, yes: string, j: Journey, say: Say = () => {}, every = EVERY): Promise<Published> {
  say('Publishing');
  const done = await b.marketingPublish(account, yes, j.id, j.version, text(j.raw.modifiedDate));
  const got: Followed = done.ticket ? await follow(b, account, true, done.ticket, say, every) : { state: 'waiting', errors: [], warnings: [] };
  if (got.state === 'error') return { ...got, status: done.status, odd: [] };
  say('Checking the live version');
  let raw: Raw = {};
  // Without a ticket, or when it takes long, the version itself says whether it runs.
  for (let i = 0; i < 10; i++) {
    raw = await b.marketingJourney(account, j.id, j.version);
    if (/^published$/i.test(text(raw.status))) break;
    await pause(every);
  }
  const status = text(raw.status);
  return { ...got, state: /^published$/i.test(status) ? 'done' : 'waiting', status, odd: oddWords(j.raw, raw) };
}

export interface Out {
  contact: string;
  words: string;
  state: 'out' | 'waiting' | 'failed';
}
/** What Marketing Cloud says about people who were taken out. */
export function readTakenOut(raw: unknown, asked: string[]): Out[] {
  const all = new Map(list(Array.isArray(raw) ? raw : (obj(raw).items ?? obj(raw).results)).map((x) => [text(x.contactKey), list(x.status).map((s) => text(s.message)).filter(Boolean)]));
  return asked.map((contact) => {
    const said = all.get(contact) ?? [];
    const over = said.length > 0 && said.every((m) => /complete/i.test(m));
    return { contact, words: said.length ? [...new Set(said)].join(' ') : 'No answer about this person yet.', state: over ? 'out' : said.some((m) => /not found|not in|fail|error|invalid/i.test(m)) ? 'failed' : 'waiting' };
  });
}
/** One key a line, or separated by commas or semicolons, each once. Capital letters count. */
export const readKeys = (typed: string): string[] => [...new Set(typed.split(/[\n\r\t,;]+/).map((k) => k.trim()).filter(Boolean))];
