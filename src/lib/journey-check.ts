// What's wrong with a journey, as findings a person can act on: what it is, where, what it
// does to people, how to fix it, and whether that's certain or a suspicion. Each rule is a
// function over one model, whatever the journey came from. A rule that needs something
// that wasn't read says nothing, and `unchecked` says so: "all fine" must never mean
// "didn't look".

import { bands, covers, fold, gaps, never, num, rangeWords, samePick, shared } from './journey-logic';
import { BLOCK, columnOf, condWords, durationWords, eventOf, extensionOf, placeWords, refsIn, testsOf, wayTo, type Asset, type Button, type Column, type Cond, type Extension, type Field, type Journey, type Ref, type SalesObject, type Step, type World } from './journey-model';
import { fixedNumbers, packageRecipients, partsOf, sharedListeners, wrongEvents, type EventFault } from './journey-package';
import type { Raw } from './marketing';

/** bad: people get stuck, are lost or get nothing. care: probably not what was meant. note: good to know. */
export type Level = 'bad' | 'care' | 'note';
export type Area = 'Answers' | 'Messages' | 'Splits' | 'Writes' | 'Entry and exit';
export type FixKey = 'channel' | 'event' | 'recipient' | 'detach' | 'button' | 'column' | 'spelling';
export interface Place {
  /** Null for the journey itself. */
  step: string | null;
  text: string;
}
export interface Finding {
  id: string;
  area: Area;
  level: Level;
  sure: boolean;
  title: string;
  effect: string;
  fix: string;
  places: Place[];
  /** What the app can do about it. */
  can: FixKey | null;
}
export interface Report {
  findings: Finding[];
  /** What wasn't looked at, and why. */
  unchecked: string[];
}
interface Context {
  j: Journey;
  w: World;
  /** The whole package, for its own rules. */
  doc: Raw | null;
  skip: (why: string) => void;
}
type Check = (c: Context) => Finding[];

const found = (id: string, area: Area, level: Level, sure: boolean, title: string, effect: string, fix: string, places: Place[], can: FixKey | null = null): Finding[] => (places.length ? [{ id, area, level, sure, title, effect, fix, places, can }] : []);
const some = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en-US')} ${many}`);
/** `body 2` → Variable 2, `header 1` → Variable 1 of the header. */
const variableName = (where: string) => {
  const [part, n] = where.split(' ');
  return part === 'body' ? `Variable ${n}` : `Variable ${n} of the ${part}`;
};
const quote = (s: string) => (s === '' ? 'nothing' : `“${s}”`);
const isRunning = (j: Journey) => /^published$/i.test(j.status);

/** The one WhatsApp message a wait is for, or null. */
export function messageBefore(j: Journey, s: Step): Step | null {
  const before = s.from.map((f) => j.byKey.get(f.step)!);
  return before.length === 1 && before[0].message?.channel === 'whatsapp' ? before[0] : null;
}
/** What a message's buttons send. The asset counts: publishing copies it over what the step has. */
export function buttonsOf(s: Step, w: World): Button[] {
  return w.assets.get(s.message!.asset)?.buttons ?? s.message!.buttons;
}
export const hears = (k: { word: string; exact: boolean }, sent: string) => {
  const a = k.word.trim().toLowerCase();
  const b = sent.trim().toLowerCase();
  return a !== '' && (k.exact ? a === b : b.includes(a));
};
/** The closest of these names, when it's the same but for capitals, accents, spaces or marks, or one letter. */
export function nearest(name: string, all: string[]): string | null {
  const f = fold(name).replace(/ /g, '');
  const same = all.find((x) => fold(x).replace(/ /g, '') === f);
  if (same) return same;
  const near = f.length < 5 ? [] : all.filter((x) => oneOff(fold(x).replace(/ /g, ''), f));
  return near.length === 1 ? near[0] : null;
}
function oneOff(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y;
}

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

const EVENT_WORDS: Record<EventFault, string> = {
  none: 'has no event of its own',
  missing: 'listens to an event that doesn’t exist',
  entry: 'listens to the event people enter the journey with',
  kind: 'listens to an event that isn’t for answers',
  shared: 'listens to the same event as another wait',
};

const waitEvent: Check = ({ j, w, doc, skip }) => {
  const waits = j.steps.filter((s) => s.reply);
  let bad = new Map<string, EventFault>();
  const both: Place[] = [];
  if (doc) bad = wrongEvents(partsOf(doc, j.at));
  else {
    const seen = new Map<string, string>();
    let blind = 0;
    for (const s of waits) {
      const key = s.reply!.event;
      const e = eventOf(w, key);
      const isEntry = !!j.entry && !!key && (key === j.entry.event || (!!e && !!j.entry.eventId && e.id === j.entry.eventId));
      if (!key) bad.set(s.key, 'none');
      else if (isEntry) bad.set(s.key, 'entry');
      else if (e === null) bad.set(s.key, 'missing');
      else if (e && !/^waituntilchatresponse$/i.test(e.type)) bad.set(s.key, 'kind');
      else if (seen.has(key)) both.push({ step: s.key, text: `It listens to the same event as ${quote(j.byKey.get(seen.get(key)!)!.name)}.` });
      else {
        seen.set(key, s.key);
        if (e === undefined) blind++;
      }
    }
    if (blind) skip(`Whether ${some(blind, 'wait listens', 'waits listen')} to an event that exists: their events weren’t read.`);
  }
  return [...found('wait-event', 'Answers', 'bad', true, bad.size === 1 ? '1 wait doesn’t hear the answers to its message' : `${some(bad.size, '', 'waits don’t')} hear the answers to their messages`,
    'An answer never reaches this step. People who answer wait until the time is over, and then go down “No answer”.',
    doc ? 'Give each wait an event of its own. OreiOne uses the ones left over in the package first, and copies a working one for the rest.' : 'Open the wait in Journey Builder, pick its message again and save: that gives it an event of its own.',
    [...bad].map(([step, why]) => ({ step, text: `It ${EVENT_WORDS[why]}.` })), doc ? 'event' : null),
  ...found('wait-shared', 'Answers', 'bad', false, `${some(both.length, 'wait listens', 'waits listen')} to the same event as another wait`, 'An answer meant for one wait can be heard by the other, or by neither.', 'Open the wait in Journey Builder, pick its message again and save: that gives it an event of its own.', both)];
};

const waitNumber: Check = ({ j, doc }) => {
  if (doc)
    return found('wait-number', 'Answers', 'bad', true, 'Waits are fixed to the WhatsApp number of the account this came from',
      'In another account these waits listen on a number that isn’t yours, so no answer ever reaches them.', 'Let them use the number that’s picked when the package is imported, like the messages do.',
      fixedNumbers(partsOf(doc, j.at)).map(({ act, bad }) => ({ step: act.key, text: bad.map((b) => (b.want === 'whatsapp' ? `The channel is written ${quote(String(b.has ?? ''))} instead of “whatsapp”.` : `${b.path[1] === 'appId' ? 'The app' : 'The number'} is fixed to ${quote(String(b.has ?? ''))}.`)).filter((x, i, a) => a.indexOf(x) === i).join(' ') })), 'channel');
  const other: Place[] = [];
  const written: Place[] = [];
  for (const s of j.steps) {
    const m = s.reply && messageBefore(j, s)?.message;
    if (!s.reply) continue;
    if (m && ((s.reply.channelId !== m.channelId && !!m.channelId) || (s.reply.appId !== m.appId && !!m.appId))) other.push({ step: s.key, text: `The message goes out from ${m.channelId}${s.reply.appId !== m.appId ? ` (app ${m.appId})` : ''}, and the wait listens on ${s.reply.channelId || 'no number'}${s.reply.appId !== m.appId ? ` (app ${s.reply.appId || 'none'})` : ''}.` });
    else if ([s.reply.platform, s.reply.channelType].some((x) => x !== 'whatsapp' && /^whatsapp$/i.test(x))) written.push({ step: s.key, text: 'The channel is written “WhatsApp” instead of “whatsapp”.' });
  }
  return [
    ...found('wait-number', 'Answers', 'bad', true, `${some(other.length, 'wait listens', 'waits listen')} on another number than the message was sent from`, 'People answer the number they got the message from. The wait never hears it, and they go down “No answer”.', 'Give the wait the number and the app of the message before it.', other, 'channel'),
    ...found('wait-channel', 'Answers', 'care', false, `${some(written.length, 'wait has', 'waits have')} the channel written another way than the messages`, 'Marketing Cloud writes “whatsapp”. Some journeys with “WhatsApp” didn’t hear answers after they were moved.', 'Write it the usual way.', written, 'channel'),
  ];
};

const waitBefore: Check = ({ j }) =>
  found('wait-before', 'Answers', 'bad', true, 'Waits for an answer don’t follow exactly one WhatsApp message', 'The wait can’t know which message an answer belongs to, so answers can be missed.', 'Put one WhatsApp message right before each wait, and give each message its own wait.',
    j.steps.filter((s) => s.reply && !messageBefore(j, s)).map((s) => ({ step: s.key, text: s.from.length === 0 ? 'Nothing comes before it.' : s.from.length > 1 ? `${s.from.length} ways lead to it.` : `It comes after ${quote(j.byKey.get(s.from[0].step)!.name)}, which isn’t a WhatsApp message.` })));

/** What the buttons before a wait send and the wait doesn't know, and the keyword each was meant to be when there's only one it can be. */
export function buttonFaults(j: Journey, s: Step, w: World): { message: Step; pairs: { button: Button; word: string }[]; unheard: Button[]; unsent: string[] } | null {
  const message = s.reply && messageBefore(j, s);
  if (!s.reply || !message) return null;
  const all = buttonsOf(message, w);
  let unheard = all.filter((b) => !s.reply!.keywords.some((k) => hears(k, b.sends)));
  let unsent = s.reply.keywords.filter((k) => k.word.trim() && !all.some((b) => hears(k, b.sends)));
  if (!all.length) unsent = [];
  if (unheard.length === 1 && unsent.length === 1) return { message, pairs: [{ button: unheard[0], word: unsent[0].word }], unheard: [], unsent: [] };
  // A button that sends nothing was meant to send the keyword that's written on it.
  const pairs = unheard.flatMap((button) => {
    const fits = button.sends.trim() ? [] : unsent.filter((k) => fold(k.word) === fold(button.text));
    return fits.length === 1 ? [{ button, word: fits[0].word }] : [];
  });
  unheard = unheard.filter((b) => !pairs.some((p) => p.button === b));
  unsent = unsent.filter((k) => !pairs.some((p) => p.word === k.word));
  return { message, pairs, unheard, unsent: unsent.map((k) => k.word) };
}

const buttons: Check = ({ j, w, skip }) => {
  const swap: Place[] = [];
  const lost: Place[] = [];
  const typed: Place[] = [];
  let blind = 0;
  for (const s of j.steps) {
    const f = buttonFaults(j, s, w);
    if (!f) continue;
    const m = f.message;
    if (m.message!.asset && !w.assets.has(m.message!.asset)) blind++;
    for (const { button: b, word } of f.pairs) swap.push({ step: m.key, text: `The button ${quote(b.text || b.key)} sends ${quote(b.sends)}, and the wait expects ${quote(word)}.` });
    for (const b of f.unheard) lost.push({ step: m.key, text: `The button ${b.text ? `${quote(b.text)} ` : ''}sends ${quote(b.sends)}. The wait expects ${s.reply!.keywords.map((k) => quote(k.word)).join(', ') || 'no answer at all'}.` });
    if (f.unsent.length) typed.push({ step: s.key, text: `No button sends ${f.unsent.map(quote).join(', ')}.` });
  }
  if (blind) skip(`${some(blind, 'message’s buttons were', 'messages’ buttons were')} checked as they were when the journey was published: the messages in Content Builder weren’t read.`);
  const effect = 'Marketing Cloud compares what the button sends, not the text on it. People who press it count as an invalid answer and leave the way it was meant to take them.';
  return [
    ...found('button-keyword', 'Answers', 'bad', true, `${some(swap.length, 'button sends', 'buttons send')} something else than the wait expects`, effect, 'Let the button send the keyword the wait expects. It’s in the message in Content Builder, and counts from the next version you publish.', swap, 'button'),
    ...found('button-lost', 'Answers', 'bad', true, `${some(lost.length, 'button has', 'buttons have')} no keyword in the wait after it`, effect, 'Add the keyword to the wait, or change what the button sends in Content Builder.', lost),
    ...found('keyword-unsent', 'Answers', 'note', true, `${some(typed.length, 'wait has a keyword', 'waits have keywords')} no button sends`, 'Only someone who types the word goes down that way. That can be meant.', 'Remove the keyword if nobody is supposed to type it.', typed),
  ];
};

const keywords: Check = ({ j }) => {
  const many: Place[] = [];
  const none: Place[] = [];
  const twice: Place[] = [];
  const empty: Place[] = [];
  for (const s of j.steps) {
    if (!s.reply) continue;
    const words = s.reply.keywords;
    if (!words.length) empty.push({ step: s.key, text: 'It has no keywords.' });
    if (words.length > 10) many.push({ step: s.key, text: `${words.length} keywords.` });
    const ways = s.ways.filter((x) => x.kind === 'keyword').map((x) => x.label.trim().toLowerCase());
    const lone = words.filter((k) => !ways.includes(k.word.trim().toLowerCase()));
    if (lone.length) none.push({ step: s.key, text: lone.map((k) => quote(k.word)).join(', ') });
    const over = words.flatMap((a, i) => words.slice(i + 1).filter((b) => hears(a, b.word) || (hears(b, a.word) && !b.exact)).map((b) => `${quote(a.word)} and ${quote(b.word)}`));
    if (over.length) twice.push({ step: s.key, text: over.slice(0, 5).join('; ') + (over.length > 5 ? `; and ${over.length - 5} more` : '') });
  }
  return [
    ...found('keyword-many', 'Answers', 'bad', true, `${some(many.length, 'wait has', 'waits have')} more than 10 keywords`, 'Marketing Cloud refuses to publish the journey.', 'Keep at most 10, or let several words share one: a keyword that’s “contained” catches more.', many),
    ...found('keyword-way', 'Answers', 'bad', true, `${some(none.length, 'wait has keywords', 'waits have keywords')} without a way of their own`, 'Marketing Cloud refuses to publish the journey, because it wouldn’t know where people go.', 'Give each keyword its own way out, or remove it.', none),
    ...found('keyword-empty', 'Answers', 'bad', true, `${some(empty.length, 'wait expects', 'waits expect')} no answer at all`, 'Whatever people answer counts as an invalid answer.', 'Add the keywords this wait should know.', empty),
    ...found('keyword-both', 'Answers', 'care', false, `${some(twice.length, 'wait has', 'waits have')} keywords that catch the same answer`, 'One answer fits two keywords, and only one of the two ways is taken.', 'Make them exact, or pick words that aren’t part of each other.', twice),
  ];
};

const silence: Check = ({ j }) => [
  ...found('wait-silent', 'Answers', 'bad', true, 'Waits have no way out for people who don’t answer', 'When the time is over there’s nowhere to go for them.', 'Add the way for “no answer” to the wait.', j.steps.filter((s) => s.reply && !s.ways.some((x) => x.kind === 'silent')).map((s) => ({ step: s.key, text: 'There’s no way for “No answer”.' }))),
  ...found('wait-invalid', 'Answers', 'note', true, 'Any other answer ends the journey', 'Someone who types something else gets no reaction, and their answer isn’t written down.', 'Send a short message that asks again, or write down that they answered.',
    j.steps.filter((s) => s.reply && s.ways.some((x) => x.kind === 'invalid' && !x.to)).map((s) => ({ step: s.key, text: `${placeWords(wayTo(j, s.key))}.` }))),
];

/** How long each wait for an answer holds people, and where they go after it. */
export interface WaitRow {
  step: string;
  name: string;
  time: string;
  minutes: number;
  keywords: string;
  invalid: string;
  silent: string;
}
export function waitRows(j: Journey): WaitRow[] {
  const goes = (s: Step, kind: 'invalid' | 'silent'): string => {
    const way = s.ways.find((x) => x.kind === kind);
    if (!way) return 'No way out';
    if (!way.to) return 'The journey ends';
    const next = j.byKey.get(way.to);
    if (!next) return 'A step that doesn’t exist';
    return s.from.some((f) => f.step === next.key) || next === s ? `Asked again: ${next.name}` : next.wait ? `Waits ${durationWords(next.wait)} more` : next.name;
  };
  return j.steps.flatMap((s) => (s.reply ? [{ step: s.key, name: s.name, time: durationWords(s.reply.time) || 'Not set', minutes: s.reply.time?.minutes ?? 0, keywords: s.reply.keywords.map((k) => k.word).join(', '), invalid: goes(s, 'invalid'), silent: goes(s, 'silent') }] : []));
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

/** The entry event's data extension: what `%%Column%%` in a message is read from. */
const entryTable = (j: Journey, w: World): Extension | null => {
  const e = j.entry && (eventOf(w, j.entry.event) ?? eventOf(w, j.entry.eventId));
  return (e && extensionOf(w, e.extension)) || null;
};
/** Whether an event's key or ID is the one people enter with. */
const isEntry = (j: Journey, w: World, key: string): boolean => {
  const e = j.entry && (eventOf(w, j.entry.event) ?? eventOf(w, j.entry.eventId));
  return !!key && [j.entry?.event, j.entry?.eventId, e?.key, e?.id].some((k) => k?.toLowerCase() === key.toLowerCase());
};
/** Where a value in a message is read from: null when that wasn't read, or can't be told. */
function sourceOf(j: Journey, w: World, r: Ref): Extension | null {
  if (r.from === 'data') return (r.of ? extensionOf(w, r.of) : entryTable(j, w)) ?? null;
  if (r.from !== 'event') return null;
  return (isEntry(j, w, r.of) ? entryTable(j, w) : extensionOf(w, eventOf(w, r.of)?.extension ?? '')) ?? null;
}
/** Whether the way to a step makes sure a column has something in it. */
const madeSure = (j: Journey, step: string, column: string) =>
  [j.entry?.filter ?? null, ...wayTo(j, step).map((x) => x.way.when)].some((c) => testsOf(c).some((t) => t.column.toLowerCase() === column.toLowerCase() && (t.op === 'filled' || ((t.op === 'is' || t.op === 'has') && t.values[0] !== ''))));

const variables: Check = ({ j, w, skip }) => {
  const never_: Place[] = [];
  const maybe: Place[] = [];
  const gone: Place[] = [];
  let blind = false;
  for (const s of j.steps) {
    if (s.message?.channel !== 'whatsapp') continue;
    for (const v of w.assets.get(s.message.asset)?.variables ?? s.message.variables) {
      if (v.value.trim() === '') never_.push({ step: s.key, text: `${variableName(v.where)} is empty.` });
      for (const r of refsIn(v.value)) {
        if (/^_|^(emailaddr|member_|jobid)/i.test(r.column)) continue;
        const from = sourceOf(j, w, r);
        if (!from) {
          blind = true;
          continue;
        }
        const c = columnOf(from, r.column);
        if (!c) gone.push({ step: s.key, text: `${variableName(v.where)} reads ${quote(r.column)}, which ${from.name} doesn’t have.${near(r.column, from)}` });
        else if (c.nullable && !madeSure(j, s.key, c.name)) maybe.push({ step: s.key, text: `${variableName(v.where)} reads ${quote(c.name)}, which may be empty in ${from.name}.` });
      }
    }
  }
  if (blind) skip('Whether the messages’ variables can be empty: the data they’re read from wasn’t read.');
  const effect = 'Meta refuses the whole message when one variable is empty. The person gets nothing, and the journey’s history still says it went fine.';
  return [
    ...found('variable-empty', 'Messages', 'bad', true, `${some(never_.length, 'variable is', 'variables are')} empty`, effect, 'Fill the variable in the message, in Content Builder.', never_),
    ...found('variable-gone', 'Messages', 'bad', false, `${some(gone.length, 'variable reads', 'variables read')} a column that isn’t in the entry data`, effect, 'Pick a column that’s there, in the message in Content Builder.', gone),
    ...found('variable-maybe', 'Messages', 'care', false, `${some(maybe.length, 'variable', 'variables')} can be empty`, effect, 'Fill the column for everyone, or put a split before the message that keeps people without it out.', maybe),
  ];
};
const near = (name: string, x: Extension) => {
  const n = nearest(name, x.columns.map((c) => c.name));
  return n ? ` It has ${quote(n)}.` : '';
};

/** The event keys a value is read from. */
const eventsRead = (v: string) => refsIn(v).filter((r) => r.from === 'event');
const recipients: Check = ({ j, w, doc }) => {
  const fix = 'Read the number and the address from the entry event.';
  const effect = 'Marketing Cloud has no number for these people, so nothing is sent. In Journey Builder the step asks to select a mobile number.';
  if (doc) {
    const by = new Map<string | null, number>();
    for (const r of packageRecipients(doc, j.at, partsOf(doc, j.at))) by.set(r.step, (by.get(r.step) ?? 0) + 1);
    const steps = [...by.keys()].filter((k) => k !== null).length;
    return found('recipient', 'Messages', 'bad', true, steps ? `${some(steps, 'message takes', 'messages take')} the number from another event than the entry` : 'The journey takes its address or number from another event than the entry', effect, `${fix} When you import the package, choose “Use current installed item” for the entry event.`,
      [...by.keys()].map((step) => ({ step, text: step ? `It reads ${eventsRead(j.byKey.get(step)?.message?.to ?? '')[0]?.of || 'nothing'}.` : 'The journey’s own address and number.' })), 'recipient');
  }
  const own = j.entry?.event ?? '';
  const other: Place[] = [];
  const none: Place[] = [];
  const gone: Place[] = [];
  const table = entryTable(j, w);
  for (const s of j.steps) {
    if (!s.message || !['whatsapp', 'sms', 'email'].includes(s.message.channel)) continue;
    const to = s.message.to;
    const wrong = own ? eventsRead(to).find((r) => r.of !== own) : undefined;
    if (wrong) other.push({ step: s.key, text: `It reads ${wrong.of}.` });
    else if (s.message.channel === 'whatsapp' && !to && !j.defaults.mobile.length) none.push({ step: s.key, text: 'It has no number, and the journey has none either.' });
    else for (const r of eventsRead(to)) if (table && isEntry(j, w, r.of) && !columnOf(table, r.column)) gone.push({ step: s.key, text: `${quote(r.column)} isn’t in ${table.name}.${near(r.column, table)}` });
  }
  if (own) for (const v of [...j.defaults.email, ...j.defaults.mobile]) if (eventsRead(v).some((r) => r.of !== own)) other.push({ step: null, text: `The journey’s own address or number reads ${eventsRead(v)[0].of}.` });
  return [
    ...found('recipient', 'Messages', 'bad', true, 'The number or address comes from another event than the entry', effect, fix, other, 'recipient'),
    ...found('recipient-none', 'Messages', 'bad', true, `${some(none.length, 'message has', 'messages have')} no number to go to`, effect, 'Pick the mobile number in the step.', none),
    ...found('recipient-gone', 'Messages', 'bad', true, 'The number comes from a column that doesn’t exist', effect, 'Pick the right column in the step.', gone),
  ];
};

const assets: Check = ({ j, w, skip }) => {
  const gone: Place[] = [];
  const later: Place[] = [];
  const refused: Place[] = [];
  let blind = 0;
  for (const s of j.steps) {
    const id = s.message?.asset;
    if (!id) continue;
    const a: Asset | null | undefined = w.assets.get(id);
    if (a === undefined) blind++;
    else if (a === null) gone.push({ step: s.key, text: `Message ${id} isn’t there anymore.` });
    else {
      if (isRunning(j) && a.modified && j.published && a.modified > j.published) later.push({ step: s.key, text: `${quote(a.name)} was changed after version ${j.version} was published.` });
      if (a.approved && a.language && !a.approved.some((x) => x.toLowerCase() === a.language.toLowerCase())) refused.push({ step: s.key, text: `${quote(a.template || a.name)} isn’t approved in ${a.language}${a.approved.length ? `, only in ${a.approved.join(', ')}` : ''}.` });
    }
  }
  if (blind) skip(`${some(blind, 'message', 'messages')} in Content Builder ${blind === 1 ? 'wasn’t' : 'weren’t'} read, so OreiOne can’t say whether ${blind === 1 ? 'it’s' : 'they’re'} there and approved.`);
  return [
    ...found('asset-gone', 'Messages', 'bad', true, `${some(gone.length, 'message doesn’t', 'messages don’t')} exist anymore`, 'Nothing can be sent at this step.', 'Pick another message in the step.', gone),
    ...found('asset-refused', 'Messages', 'bad', w.assets.size > 0 && !!j.status && j.source === 'account', `${some(refused.length, 'template isn’t', 'templates aren’t')} approved in the language it’s sent in`, 'Meta refuses the message, so the person gets nothing.', 'Wait for Meta’s approval, or pick a language that has it.', refused),
    ...found('asset-later', 'Messages', 'care', true, `${some(later.length, 'message was', 'messages were')} changed after this version was published`, 'The running version still sends the old one: a version keeps the messages it was published with.', 'Publish a new version to send the new ones.', later),
  ];
};

const again: Check = ({ j, w }) => {
  const e = j.entry && (eventOf(w, j.entry.event) ?? eventOf(w, j.entry.eventId));
  if (/onceanddone/i.test(j.mode) || e?.repeats === false || !j.heads.length) return [];
  const writes = (s: Step) => s.kind === 'write' || s.kind === 'salesforce';
  // Where people get to without anything written about them.
  const before = new Set<string>();
  const queue = [j.heads[0]];
  while (queue.length) {
    const s = j.byKey.get(queue.pop()!);
    if (!s || before.has(s.key) || writes(s)) continue;
    before.add(s.key);
    for (const x of s.ways) if (x.to) queue.push(x.to);
  }
  // From where the end can be reached the same way, and by which way out.
  const after = new Map<string, string>();
  const back: string[] = [];
  for (const s of j.steps) {
    const out = s.ways.find((x) => !x.to);
    if (!writes(s) && (out || !s.ways.length)) {
      after.set(s.key, out && s.ways.length > 1 ? out.label : '');
      back.push(s.key);
    }
  }
  while (back.length) {
    const key = back.pop()!;
    for (const f of j.byKey.get(key)!.from) {
      const s = j.byKey.get(f.step)!;
      if (after.has(s.key) || writes(s)) continue;
      after.set(s.key, after.get(key) || (s.ways.length > 1 ? f.way.label : ''));
      back.push(s.key);
    }
  }
  return found('sent-again', 'Messages', 'care', false, 'Nothing marks who got the message', 'Whoever is still in the audience the next time it runs gets the same message again. When it runs every day, that’s every day.', 'Write something after the message, also for people who don’t answer, and leave those people out at the entry or in the first split.',
    j.steps.filter((s) => s.message && before.has(s.key) && after.has(s.key)).map((s) => ({ step: s.key, text: after.get(s.key) ? `Nothing is written when it ends with ${quote(after.get(s.key)!)}.` : 'Nothing is written between this message and the end.' })));
};

// ---------------------------------------------------------------------------
// Splits
// ---------------------------------------------------------------------------

const splits: Check = ({ j }) => {
  const no: Place[] = [];
  const hidden: Place[] = [];
  const over: Place[] = [];
  const gap: Place[] = [];
  const all: Place[] = [];
  const lone: Place[] = [];
  for (const s of j.steps) {
    if (s.kind !== 'split') continue;
    const paths = s.ways.filter((x) => x.when);
    const dead = new Set<string>();
    paths.forEach((x, i) => {
      const why = never(x.when!);
      if (why) {
        dead.add(x.key);
        no.push({ step: s.key, text: `${quote(x.label)}: ${why.map((t) => condWords(t)).join(' and ')}.` });
        return;
      }
      const first = paths.slice(0, i).find((y) => !dead.has(y.key) && covers(y.when!, x.when!));
      if (first) {
        dead.add(x.key);
        hidden.push({ step: s.key, text: `Everyone for ${quote(x.label)} already goes down ${quote(first.label)}.` });
      } else
        for (const y of paths.slice(0, i)) {
          const both = !dead.has(y.key) && shared(y.when!, x.when!);
          if (both) over.push({ step: s.key, text: `${both.column} ${rangeWords(both.range)} is in ${quote(y.label)} and in ${quote(x.label)}. The first one gets them.` });
        }
    });
    if (paths.length && dead.size === paths.length) all.push({ step: s.key, text: 'None of its conditions can be met.' });
    const b = bands(s);
    if (b) {
      const g = gaps(b.items);
      if (g.length) gap.push({ step: s.key, text: `No way for ${b.column} ${g.map(rangeWords).join(', ')}.` });
    }
    if (paths.length && !s.ways.some((x) => x.kind === 'other')) lone.push({ step: s.key, text: 'There’s no way for everyone else.' });
  }
  return [
    ...found('split-all', 'Splits', 'bad', true, 'Everyone goes down “Other”', 'None of the ways of this split is ever taken.', 'Correct the conditions.', all),
    ...found('split-never', 'Splits', 'bad', true, `${some(no.length, 'condition', 'conditions')} can never be true`, 'Nobody ever goes down that way.', 'Correct the condition, or remove the way.', no),
    ...found('split-hidden', 'Splits', 'bad', true, `${some(hidden.length, 'way is', 'ways are')} never reached`, 'A split takes the first way that fits, from top to bottom, so nobody is left for this one.', 'Move it above the other, or make the first one narrower.', hidden),
    ...found('split-overlap', 'Splits', 'care', true, `${some(over.length, 'range overlaps', 'ranges overlap')} another`, 'People who fit both go down the first one.', 'Let the ranges follow each other without a shared number.', over),
    ...found('split-gap', 'Splits', 'note', false, 'There are gaps between the ranges', 'People in a gap go down “Other”. That can be meant, when a message is only for certain days.', 'Check that nobody in a gap should get something.', gap),
    ...found('split-other', 'Splits', 'care', true, 'Splits have no way for everyone else', 'People no condition fits have nowhere to go.', 'Add the way for everyone else.', lone),
  ];
};

/** Everything a journey compares, with where: the splits, the entry, the exits. */
function conditions(j: Journey): { step: string | null; words: string; when: Cond }[] {
  return [
    ...(j.entry?.filter ? [{ step: null, words: 'The entry', when: j.entry.filter }] : []),
    ...j.exits.flatMap((x) => (x.when ? [{ step: null, words: 'The exit rule', when: x.when }] : [])),
    ...j.goals.flatMap((x) => (x.when ? [{ step: null, words: 'The goal', when: x.when }] : [])),
    ...j.steps.flatMap((s) => (s.kind === 'split' ? s.ways.flatMap((x) => (x.when ? [{ step: s.key, words: `The way ${quote(x.label)}`, when: x.when }] : [])) : [])),
  ];
}

const comparedColumns: Check = ({ j, w }) => {
  const places: Place[] = [];
  for (const c of conditions(j))
    for (const t of testsOf(c.when)) {
      const x = t.event ? extensionOf(w, eventOf(w, t.event)?.extension ?? '') : extensionOf(w, t.set);
      if (x && t.column && !columnOf(x, t.column)) places.push({ step: c.step, text: `${c.words} compares ${quote(t.column)}, which ${x.name} doesn’t have.${near(t.column, x)}` });
    }
  return found('compare-column', 'Splits', 'bad', true, `${some(places.length, 'condition compares', 'conditions compare')} a column that doesn’t exist`, 'The condition is never met, so everyone goes the other way.', 'Pick the column again in the condition.', places);
};

/** The fixed values a journey writes in each column, and where. */
export interface Written {
  extension: string;
  column: string;
  name: string;
  values: Map<string, string[]>;
}
export function writtenValues(j: Journey, w: World): Written[] {
  const by = new Map<string, Written>();
  for (const s of j.steps)
    for (const f of s.sets) {
      if (f.value.includes('{{') || f.value.includes('%%')) continue;
      const x = extensionOf(w, f.extension);
      const name = (x && columnOf(x, f.column)?.name) || f.column;
      const key = `${x?.id || f.extension}.${name}`.toLowerCase();
      const at = by.get(key) ?? { extension: x?.name || f.extension, column: f.column, name, values: new Map() };
      at.values.set(f.value, [...(at.values.get(f.value) ?? []), s.key]);
      by.set(key, at);
    }
  return [...by.values()];
}

const comparedText: Check = ({ j, w }) => {
  const other: Place[] = [];
  const caps: Place[] = [];
  const all = writtenValues(j, w);
  for (const c of conditions(j))
    for (const t of testsOf(c.when)) {
      if (!['is', 'is not', 'one of'].includes(t.op) || t.event) continue;
      const x = extensionOf(w, t.set);
      const known = all.filter((a) => a.name.toLowerCase() === t.column.toLowerCase() && (!x || a.extension === x.name)).flatMap((a) => [...a.values.keys()]);
      for (const v of t.values) {
        if (!v || num(v) !== null || known.includes(v)) continue;
        const alike = known.find((k) => fold(k) === fold(v) && fold(v) !== '');
        if (alike) (alike.trim().toLowerCase() === v.trim().toLowerCase() ? caps : other).push({ step: c.step, text: `${c.words} looks for ${quote(v)} in ${quote(t.column)}, and the journey writes ${quote(alike)}.` });
      }
    }
  return [
    ...found('compare-text', 'Splits', 'bad', false, 'A condition looks for text that’s written another way', 'People with the other spelling don’t meet the condition, and go down “Other”.', 'Use the same spelling, accents too, in the condition and in what’s written.', other),
    ...found('compare-caps', 'Splits', 'care', false, 'A condition looks for text with other capitals', 'Salesforce doesn’t say whether a split tells capitals apart, so people may miss their way.', 'Use the same capitals in both places.', caps),
  ];
};

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

const DATE = /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}([T ].*)?$/;
/** Dates written another way, like “12 Dec 2026” or “20261212”: Marketing Cloud may take them. */
const MAYBE_DATE = /^(\p{L}+\.?,? )?\d{1,2}(st|nd|rd|th|er)?[ .-]+\p{L}{3,}\.?[ ,.-]+\d{2,4}\b|^\p{L}{3,}\.? \d{1,2}(st|nd|rd|th)?,? \d{4}\b|^\d{8}$/iu;
const maybeDate = (c: Column, v: string) => /date/i.test(c.type) && MAYBE_DATE.test(v.trim());
/** Why a column can't take a value. */
function refusal(c: Column, v: string): string | null {
  const type = c.type.toLowerCase();
  if (v === '') return c.nullable === false ? 'can’t be empty' : null;
  if (c.length && /text|phone|email|locale/.test(type) && v.length > c.length) return `takes ${c.length} characters, and this has ${v.length}`;
  if (/number|decimal/.test(type) && num(v) === null) return 'only takes numbers';
  if (/number/.test(type) && !/^-?\d+$/.test(v.trim())) return 'only takes whole numbers';
  if (/^bool/.test(type) && !/^(true|false|1|0|yes|no)$/i.test(v)) return 'only takes true or false';
  if (/date/.test(type) && !DATE.test(v.trim()) && !MAYBE_DATE.test(v.trim()) && !/now|system|date/i.test(v)) return 'only takes dates';
  return null;
}

const writes: Check = ({ j, w, skip }) => {
  const table: Place[] = [];
  const column: Place[] = [];
  const value: Place[] = [];
  let easy = true;
  const blind = new Set<string>();
  for (const s of j.steps)
    for (const f of s.sets) {
      const x = extensionOf(w, f.extension);
      if (x === undefined) blind.add(f.extension);
      else if (x === null) table.push({ step: s.key, text: `Data extension ${f.extension} isn’t there.` });
      else {
        const c = columnOf(x, f.column);
        if (!c) {
          easy &&= !!nearest(f.column, x.columns.map((k) => k.name));
          column.push({ step: s.key, text: `${quote(f.column)} isn’t in ${x.name}.${near(f.column, x)}` });
        } else if (!/\{\{|%%/.test(f.value)) {
          const why = refusal(c, f.value);
          if (maybeDate(c, f.value)) skip(`Whether Marketing Cloud takes ${quote(f.value)} as a date in ${quote(c.name)}.`);
          if (why) value.push({ step: s.key, text: `${quote(f.value)} in ${quote(c.name)}: that column ${why}.` });
        } else
          for (const r of refsIn(f.value)) {
            const from = r.from === 'data' ? extensionOf(w, r.of) : r.from === 'event' ? extensionOf(w, eventOf(w, r.of)?.extension ?? '') : undefined;
            if (from && !columnOf(from, r.column)) column.push({ step: s.key, text: `It reads ${quote(r.column)} for ${quote(c.name)}, which ${from.name} doesn’t have.${near(r.column, from)}` }), (easy = false);
          }
      }
    }
  if (blind.size) skip(`What’s written to ${some(blind.size, 'data extension', 'data extensions')}: ${blind.size === 1 ? 'its' : 'their'} columns weren’t read.`);
  return [
    ...found('write-table', 'Writes', 'bad', true, 'A step writes to a data extension that doesn’t exist', 'Nothing is written, and the journey goes on without an error.', 'Pick the data extension again in the step.', table),
    ...found('write-column', 'Writes', 'bad', true, `${some(column.length, 'step uses', 'steps use')} a column that doesn’t exist`, 'It stays empty, and the journey goes on without an error.', 'Use the name the data extension has, with its accents.', column, easy ? 'column' : null),
    ...found('write-value', 'Writes', 'bad', true, `${some(value.length, 'value doesn’t', 'values don’t')} fit in the column`, 'Marketing Cloud can’t write it, so the column keeps its old value.', 'Shorten or correct the value.', value),
  ];
};

const YES = ['yes', 'oui', 'ja', 'si', 'sim', 'نعم'].map(fold);
const NO = ['no', 'non', 'nein', 'nao', 'لا'].map(fold);
const spelling: Check = ({ j, w }) => {
  const same: Place[] = [];
  const words: Place[] = [];
  for (const c of writtenValues(j, w)) {
    const by = new Map<string, string[]>();
    for (const v of c.values.keys()) if (fold(v)) by.set(fold(v), [...(by.get(fold(v)) ?? []), v]);
    for (const all of by.values()) if (all.length > 1) for (const v of all) for (const step of c.values.get(v)!) same.push({ step, text: `${quote(v)} in ${quote(c.name)}` });
    for (const set of [YES, NO]) {
      const used = [...by].filter(([k]) => set.includes(k)).map(([, v]) => v[0]);
      if (used.length > 1) for (const v of used) words.push({ step: c.values.get(v)![0], text: `${quote(v)} in ${quote(c.name)}, ${some(c.values.get(v)!.length, 'step', 'steps')}` });
    }
  }
  const effect = 'A filter, a report or Salesforce that looks for one of them misses the others.';
  return [
    ...found('write-spelling', 'Writes', 'care', true, 'The same thing is written with different spellings', effect, 'Use one spelling. OreiOne takes the one most steps use.', same, 'spelling'),
    ...found('write-words', 'Writes', 'care', false, 'The same answer is written in different words', effect, 'Write the same word whatever the language of the message.', words),
  ];
};

const listOf = (v: string[]) => v.slice(0, 6).map(quote).join(', ') + (v.length > 6 ? ` and ${v.length - 6} more` : '');
const salesforce: Check = ({ j, w, skip }) => {
  const steps = j.steps.filter((s) => s.kind === 'salesforce');
  if (!steps.length) return [];
  if (!w.org) {
    skip('What Salesforce would refuse: pick the org this journey writes to.');
    return [];
  }
  const refused: Place[] = [];
  const maybe: Place[] = [];
  const lengths: Place[] = [];
  const all = writtenValues(j, w);
  for (const s of steps) {
    if (!s.writes.length) skip(`${quote(s.name)}: OreiOne can’t read which fields it writes.`);
    for (const x of s.writes) {
      const object: SalesObject | null | undefined = w.org.objects.get(x.object.toLowerCase());
      const bad = (text: string) => refused.push({ step: s.key, text });
      if (object === undefined) {
        skip(`${x.object || 'An object without a name'} wasn’t read in ${w.org.name}.`);
        continue;
      }
      if (!object) {
        bad(`${w.org.name} has no object ${quote(x.object)} that you can see.`);
        continue;
      }
      const create = !/^update/i.test(x.action);
      const given = x.fields.find((f) => f.field.toLowerCase() === 'recordtypeid')?.value ?? '';
      const type = object.recordTypes.find((t) => given && [t.id, t.id.slice(0, 15), t.name, t.label].includes(given)) ?? (given.includes('{{') || (given && !object.recordTypes.length) ? null : object.recordTypes.find((t) => t.master));
      for (const f of x.fields) {
        const field: Field | undefined = object.fields.find((k) => k.name.toLowerCase() === f.field.toLowerCase());
        if (!field) {
          if (f.field.toLowerCase() !== 'id') bad(`${object.name} has no field ${quote(f.field)}.`);
          continue;
        }
        if (field.name === 'Id') continue;
        if (!(create ? field.createable : field.updateable)) bad(`${quote(field.name)} can’t be ${create ? 'filled in on a new record' : 'changed'}.`);
        const take = type?.values[field.name] ?? field.values;
        const strict = field.restricted && /picklist/.test(field.type);
        const wrong = (v: string) => strict && v.split(field.type === 'multipicklist' ? ';' : '\u0000').some((p) => p.trim() !== '' && !take.some((t) => samePick(t, p)));
        if (!/\{\{|%%/.test(f.value)) {
          if (wrong(f.value)) bad(`${quote(f.value)} isn’t a value of ${quote(field.name)}${type ? ` for the record type ${type.label}` : ''}. It takes ${listOf(take)}.`);
          if (field.length && /string|textarea|phone|email|url/.test(field.type) && f.value.length > field.length) bad(`${quote(field.name)} takes ${field.length} characters, and this has ${f.value.length}.`);
          continue;
        }
        for (const r of refsIn(f.value)) {
          const from = r.from === 'data' ? extensionOf(w, r.of) : r.from === 'event' ? extensionOf(w, eventOf(w, r.of)?.extension ?? '') : undefined;
          if (from && !columnOf(from, r.column)) {
            bad(`${quote(field.name)} is filled from ${quote(r.column)}, which ${from.name} doesn’t have.${near(r.column, from)}`);
            continue;
          }
          if (strict) for (const v of all.filter((a) => a.name.toLowerCase() === r.column.toLowerCase()).flatMap((a) => [...a.values.keys()])) if (wrong(v)) maybe.push({ step: s.key, text: `${quote(field.name)} is filled from ${quote(r.column)}, where this journey writes ${quote(v)}. It takes ${listOf(take)}.` });
          const size = from && columnOf(from, r.column)?.length;
          if (size && field.length && /string|phone|email|url/.test(field.type) && size > field.length) lengths.push({ step: s.key, text: `${quote(r.column)} holds ${size} characters, and ${quote(field.name)} takes ${field.length}.` });
        }
      }
      if (create) for (const f of object.fields) if (f.required && f.createable && !x.fields.some((k) => k.field.toLowerCase() === f.name.toLowerCase())) bad(`${quote(f.name)} is required, and this step doesn’t fill it in.`);
    }
  }
  const effect = 'Salesforce refuses the whole record. The journey goes on, and its history only says “Warning”.';
  return [
    ...found('salesforce', 'Writes', 'bad', true, `Salesforce refuses ${some(refused.length, 'thing', 'things')} these steps write`, effect, 'Correct the field or the value in the step, or allow the value in Salesforce.', refused),
    ...found('salesforce-value', 'Writes', 'bad', true, 'The journey writes values Salesforce doesn’t take', effect, 'Write a value the picklist has, or add this one in Salesforce.', maybe),
    ...found('salesforce-length', 'Writes', 'note', false, 'Some texts can be too long for Salesforce', effect, 'Shorten the text before it’s written.', lengths),
  ];
};

// ---------------------------------------------------------------------------
// Entry and exit
// ---------------------------------------------------------------------------

const entry: Check = ({ j, w, skip }) => {
  const bad: Place[] = [];
  const empty: Place[] = [];
  if (!j.entry) bad.push({ step: null, text: 'It has no entry.' });
  else {
    const [byKey, byId] = [eventOf(w, j.entry.event), eventOf(w, j.entry.eventId)];
    // Not there under one name and never looked up under the other is still not there.
    const e = byKey ?? byId ?? (byKey === null || byId === null ? null : undefined);
    if (e === null) bad.push({ step: null, text: `The entry event ${j.entry.event || j.entry.eventId} doesn’t exist.` });
    else if (!e) skip('Where people come from: the entry event wasn’t read.');
    else {
      const x = extensionOf(w, e.extension);
      if (x === null) bad.push({ step: null, text: 'The entry’s data extension doesn’t exist.' });
      else if (x?.rows === 0) empty.push({ step: null, text: `${x.name} has no rows now.` });
    }
    const why = j.entry.filter && never(j.entry.filter);
    if (why) bad.push({ step: null, text: `The entry filter can never be met: ${why.map((t) => condWords(t)).join(' and ')}.` });
  }
  const out: Place[] = [];
  for (const x of j.exits) if (x.when && j.entry?.filter && covers(x.when, j.entry.filter)) out.push({ step: null, text: `Everyone who may enter also meets ${quote(x.words || x.name)}.` });
  const off: Place[] = [...j.exits, ...j.goals].flatMap((x) => (x.when && never(x.when) ? [{ step: null, text: x.words || x.name }] : []));
  return [
    ...found('entry', 'Entry and exit', 'bad', true, 'Nobody can enter this journey', 'People never get in.', 'Set up the entry again in Journey Builder.', bad),
    ...found('entry-empty', 'Entry and exit', 'care', true, 'There’s nobody to enter now', 'The next run brings nobody in, unless something fills it before.', 'Check what fills this data extension, and when.', empty),
    ...found('exit-all', 'Entry and exit', 'bad', true, 'People who enter leave right away', 'The exit rule takes them out before they get anything.', 'Correct the exit rule or the entry filter.', out),
    ...found('exit-never', 'Entry and exit', 'care', true, 'A goal or exit rule can never be met', 'It does nothing.', 'Correct it or remove it.', off),
  ];
};

const older: Check = ({ j, w, skip }) => {
  if (j.source !== 'account') return [];
  if (!w.versions) {
    skip('Whether older versions still have people in them.');
    return [];
  }
  const rest = w.versions.filter((v) => v.version !== j.version && !/^(draft|stopped|deleted)$/i.test(v.status));
  if (rest.some((v) => v.people === null)) skip('How many people older versions still have in them.');
  return found('older', 'Entry and exit', 'note', true, 'Older versions still have people in them', 'They finish the version they entered. Fixes in a newer version don’t reach them, and their answers to messages go to the newest version.', 'Wait until they’re through, or take them out when they shouldn’t go on.', rest.filter((v) => v.people).map((v) => ({ step: null, text: `Version ${v.version}: ${some(v.people!, 'person', 'people')}.` })));
};

const dead: Check = ({ j }) => {
  const lost = j.steps.flatMap((s) => s.ways.filter((x) => x.to && !j.byKey.has(x.to)).map((x) => ({ step: s.key, text: `${x.label ? quote(x.label) : 'It'} goes to a step that isn’t there.` })));
  const met = new Set<string>();
  const queue = j.heads.slice(0, 1);
  while (queue.length) {
    const s = j.byKey.get(queue.pop()!);
    if (!s || met.has(s.key)) continue;
    met.add(s.key);
    for (const x of s.ways) if (x.to) queue.push(x.to);
  }
  const alone = j.steps.filter((s) => !met.has(s.key) || j.byKey.get(s.key) !== s);
  const idle = j.steps.filter((s) => s.wait && s.ways.every((x) => !x.to));
  return [
    ...found('step-lost', 'Entry and exit', 'bad', true, 'Steps lead to a step that doesn’t exist', 'People stop there, or the journey can’t be published.', 'Connect the step again in Journey Builder.', lost),
    ...found('step-alone', 'Entry and exit', 'bad', true, `${some(alone.length, 'step is', 'steps are')} never reached`, 'Nothing leads there, so nobody gets it.', 'Connect it, or remove it.', alone.map((s) => ({ step: s.key, text: s.name }))),
    ...found('wait-last', 'Entry and exit', 'note', true, `${some(idle.length, 'way ends', 'ways end')} with a wait`, `People stay in the journey for nothing${/single/i.test(j.mode) ? ', and can’t enter again until it’s over' : ''}.`, 'Remove the wait, unless it’s there to keep them from entering again.', idle.map((s) => ({ step: s.key, text: durationWords(s.wait) || s.name }))),
  ];
};

const foreign: Check = ({ j, doc }) => {
  if (!doc) return [];
  const p = partsOf(doc, j.at);
  const bad = wrongEvents(p);
  return found('listener-shared', 'Answers', 'care', false, 'The waits’ events are used in other places too', 'After an import, journeys built like this didn’t always hear the answers. The ones where only the wait uses its event did.', 'Let the other places use the entry event, so each wait’s event is its own.',
    sharedListeners(doc, j.at, p).filter((x) => !bad.has(x.key)).map((x) => ({ step: x.key, text: 'Its event is also used by its settings, its keywords or the message before it.' })), 'detach');
};

const CHECKS: Check[] = [waitEvent, waitNumber, waitBefore, buttons, keywords, silence, foreign, variables, recipients, assets, again, splits, comparedColumns, comparedText, writes, spelling, salesforce, entry, older, dead];
const RANK: Record<Level, number> = { bad: 0, care: 1, note: 2 };

/** All the checks, worst first. `doc` is the package the journey is in, if it is in one. */
export function checkJourney(j: Journey, w: World, doc: Raw | null = null): Report {
  const unchecked: string[] = [...w.unread];
  const context: Context = { j, w, doc: j.source === 'package' ? doc : null, skip: (why) => { if (!unchecked.includes(why)) unchecked.push(why); } };
  if (j.source === 'package' && !doc) throw new Error('A package’s journey is checked with its package.');
  const findings = CHECKS.flatMap((check) => check(context)).sort((a, b) => RANK[a.level] - RANK[b.level] || Number(b.sure) - Number(a.sure) || b.places.length - a.places.length);
  if (!j.steps.length) unchecked.push('Everything about its steps: this journey has none.');
  const unknown = j.steps.filter((s) => s.kind === 'other');
  if (unknown.length) unchecked.push(`${some(unknown.length, 'step', 'steps')} of a kind OreiOne doesn’t know: ${[...new Set(unknown.map((s) => s.what))].slice(0, 5).join(', ')}.`);
  const odd = [j.entry?.filter ?? null, ...[...j.exits, ...j.goals, ...j.steps.flatMap((s) => s.ways)].map((x) => x.when)].flatMap(testsOf).filter((t) => t.op === 'other');
  if (odd.length) unchecked.push(`${some(odd.length, 'comparison', 'comparisons')} OreiOne can’t follow: ${[...new Set(odd.map((t) => t.code))].slice(0, 5).join(', ')}.`);
  const unread = j.steps.flatMap((s) => (s.kind === 'split' && /DECISION/.test(s.type) && !/ENGAGEMENT/.test(s.type) ? s.ways.filter((x) => x.kind === 'path' && !x.when) : []));
  if (unread.length) unchecked.push(`${some(unread.length, 'way', 'ways')} of a split without a condition OreiOne can read.`);
  return { findings, unchecked };
}

/** What Marketing Cloud's own check says, in plain words where they're known. */
export function validationWords(x: { code: string; text: string }): string {
  if (x.code === '121412') return 'A wait has more than 10 keywords.';
  if (x.code === '121405') return 'A keyword has no way of its own.';
  return x.text || `Marketing Cloud says ${x.code || 'something it doesn’t explain'}.`;
}

export const buttonPath = (key: string) => [...BLOCK, 'display:buttons', key, 'paramValue'];
