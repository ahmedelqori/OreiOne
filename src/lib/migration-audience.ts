// Lists, rules and programs: what each becomes in Marketing Cloud Next, as steps a person can follow. What the
// source can't say (criteria, steps) is typed from its screen.

import type { Asset } from './assets';

export interface TypedLine {
  what: string;
  how: string;
  value: string;
}
/** What a rule or a program does, typed from the screen. */
export interface TypedRules {
  lines: TypedLine[];
  /** One of the conditions is enough. */
  any: boolean;
  note: string;
  /** The API name of the segment that replaces it. */
  segment: string;
  at: string;
}
export const NO_RULES: TypedRules = { lines: [], any: false, note: '', segment: '', at: '' };

/** “City = Paris” typed next to a field: its name, and what it's compared with. */
export function sayOf(l: TypedLine): { field: string; value: string } {
  const text = l.value.trim();
  if (/empty$/.test(l.how)) return { field: text.replace(/\s*[=:]\s*$/, ''), value: '' };
  const at = /^(.+?)\s*(?:=|:|\s(?:is|contains|isn’t)\s)\s*(.*)$/i.exec(text);
  return at ? { field: at[1]!.trim(), value: at[2]!.trim() } : { field: '', value: text };
}

type Turns = (value: string, how: string) => string;
interface Word {
  hows: string[];
  /** What to do about it over there. */
  turns: Turns;
}
const on = (s: string) => (s ? `“${s}”` : '(type it in)');
const phrase = (how: string, v: string) => `${how}${v ? ` ${v}` : ''}`;

/** What a person can be chosen by. */
export const WHEN: Record<string, Word> = {
  Field: { hows: ['is', 'isn’t', 'contains', 'is empty', 'isn’t empty', 'is more than', 'is less than'], turns: (v, h) => `Add the attribute to the segment: ${phrase(h, v || '(type it in)')}. The field has to be mapped to the Individual or the Lead in Data Cloud.` },
  List: { hows: ['is on', 'isn’t on'], turns: (v, h) => `${h === 'isn’t on' ? 'Exclude' : 'Include'} the segment that replaces the list ${on(v)}, so move that list first.` },
  Campaign: { hows: ['is a member of', 'isn’t a member of', 'has the status'], turns: (v, h) => `Use Campaign Member as a related attribute: ${h} ${on(v)}.` },
  Form: { hows: ['was sent', 'wasn’t sent'], turns: (v, h) => `Use the campaign member status the form’s flow gives: ${on(v)} ${h}.` },
  Email: { hows: ['was opened', 'was clicked', 'wasn’t opened', 'wasn’t clicked'], turns: (v, h) => `Use Email Engagement as a related attribute: ${on(v)} ${h}. Only emails sent from Marketing Cloud Next count, so it starts at zero.${/open/.test(h) ? ' Apple Mail opens emails by itself: a click says more.' : ''}` },
  Page: { hows: ['was seen', 'wasn’t seen'], turns: (v, h) => `Use Website Engagement as a related attribute: ${on(v)} ${h}. The website needs the new tracking code first.` },
  Score: { hows: ['is more than', 'is less than'], turns: () => 'The old score doesn’t come over. Use the new score once it has run for a few weeks, or write down what the score stood for: clicks, forms, pages.' },
  Grade: { hows: ['is at least', 'is below'], turns: () => 'Grades don’t come over. Use the fields the grade was made from, like job title, industry and size.' },
  Tag: { hows: ['is', 'isn’t'], turns: (v, h) => `There are no tags on people. Put it in a field or a campaign, then choose people whose tag ${h} ${on(v)}.` },
  Date: { hows: ['is in the last days', 'is before', 'is after'], turns: (v, h) => `Add the date to the segment: ${phrase(h, v || '(type it in)')}.` },
};
/** What a rule or a program does to a person. */
export const THEN: Record<string, Word> = {
  'Send an email': { hows: [], turns: (v) => `Add Send Email with the draft of ${on(v)}. It needs a subscription, and only goes to people who said yes to it.` },
  Wait: { hows: ['days', 'hours'], turns: (v, h) => `Add Wait: ${v || '(type it in)'} ${h || 'days'}.` },
  'Look whether': { hows: ['opened', 'clicked', 'sent the form', 'the field is'], turns: (v, h) => `Add a decision with two paths: ${phrase(h, on(v))}.${/open|click/.test(h) ? ' Give people time: put a wait before it.' : ''}` },
  'Add to a list': { hows: [], turns: (v) => `Nothing to do if ${on(v)} becomes a segment. Otherwise add the person to the campaign that replaces it.` },
  'Take off a list': { hows: [], turns: (v) => `Leave ${on(v)} with the segment’s own rule, or change the campaign member status.` },
  'Add to a campaign': { hows: [], turns: (v) => `Add Create Records: a campaign member of ${on(v)}, with its status.` },
  'Change a field': { hows: [], turns: (v) => `Add Update Records on the lead or the contact: ${v || '(type it in)'}.` },
  'Assign to someone': { hows: [], turns: (v) => `Run the lead assignment rules, or set the owner to ${on(v)}.` },
  'Tell someone': { hows: [], turns: (v) => `Add Send Email Alert or a task for ${on(v)}.` },
  'Change the score': { hows: [], turns: () => 'Leave it out: the new score counts activity by itself.' },
  'Give consent': { hows: [], turns: () => 'Don’t copy it. Consent comes from the box a person ticks, or from Move Consent for the answers already given.' },
};
const wordOf = (l: TypedLine): Word | undefined => WHEN[l.what] ?? THEN[l.what];
export const isThen = (what: string) => what in THEN;
export const turnsInto = (l: TypedLine): string => wordOf(l)?.turns(l.value.trim(), l.how) ?? l.what;

export type Becomes = 'segment' | 'member' | 'consent' | 'flow' | 'native' | 'nothing';
export const BECOMES: Record<Becomes, string> = { segment: 'A segment', member: 'Members of a campaign', consent: 'A subscription', flow: 'A flow', native: 'Nothing to build: it’s counted by itself', nothing: 'Nothing' };

export const AUDIENCE_KINDS = ['list', 'segmentation-rule', 'automation-rule', 'program', 'scoring'] as const;
export const isAudience = (a: Asset) => (AUDIENCE_KINDS as readonly string[]).includes(a.kind);

export interface Recipe {
  becomes: Becomes;
  why: string;
  steps: string[];
  /** Its rules or steps aren't in what was read. */
  type: boolean;
}

export function recipeOf(a: Asset, rules: TypedRules = NO_RULES): Recipe {
  const has = (label: string) => a.detail?.more?.find(([l]) => l === label)?.[1] ?? '';
  const lines = rules.lines.filter((l) => l.what);
  const when = lines.filter((l) => !isThen(l.what));
  const then = lines.filter((l) => isThen(l.what));
  const type = !lines.length;
  const conditions = when.length > 1 ? [`${rules.any ? 'One' : 'All'} of these ${when.length} conditions ${rules.any ? 'is enough' : 'have to be true'}:`] : [];
  const choose = [`Create a segment on the Unified Individual named “${a.name}”.`, ...conditions, ...when.map(turnsInto)];
  const schedule = 'Publish it, and give it a schedule: a segment is only as fresh as its last run.';
  if (a.kind === 'scoring') return { becomes: 'native', type: false, why: 'Marketing Cloud Next scores people by itself, from what they do there. An old number means nothing to it.', steps: SCORES };
  if (a.kind === 'list') {
    if (a.dynamic) return { becomes: 'segment', type, why: 'It fills itself from rules, and so does a segment.', steps: [...choose, schedule] };
    if (has('Public') === 'Yes') return { becomes: 'consent', type: false, why: 'People could choose it on the preference page, so being on it is an answer they gave.', steps: [`Create a communication subscription “${has('Public name') || a.name}” with an email channel.`, 'Add it to the new preference page.', 'Move the answers with Move Consent, with the members as opted in.'] };
    return {
      becomes: 'member', type: false, why: 'People were put on it one by one, by a form or an import. There is no rule to copy, only names.',
      steps: ['Export its members from the list’s page there, before the account closes.', `Create a Salesforce campaign “${a.name}”.`, 'Add them as campaign members with Data Import. They have to be leads or contacts first.', 'For emails, create a segment of that campaign’s members.', 'Forms that added people to it: their flow gives a campaign member status instead.'],
    };
  }
  if (a.kind === 'segmentation-rule') return { becomes: 'segment', type, why: 'It ran once and put people on a list. A segment does the same and stays up to date.', steps: [...choose, schedule] };
  if (a.kind === 'automation-rule') {
    if (then.length && then.every((l) => l.what === 'Change the score')) return { becomes: 'native', type, why: 'It only changed the score, and the new score counts by itself.', steps: ['Leave it out.'] };
    if (then.length && then.every((l) => /list$/.test(l.what))) return { becomes: 'segment', type, why: 'It only kept a list up to date.', steps: [...choose, schedule] };
    return { becomes: 'flow', type, why: 'It does something to people as soon as they match.', steps: [...choose, 'Create a segment-triggered flow on it. If it only looks at one lead or contact, a record-triggered flow is faster: it doesn’t wait for the segment.', ...then.map(turnsInto), 'Say how often one person can go through it. The old rule took each person once, unless it was set to repeat.'] };
  }
  return {
    becomes: 'flow', type, why: 'Steps, waits and decisions are a flow.',
    steps: [
      `Create a segment-triggered flow named “${a.name}”, on the segments that replace its lists.`,
      ...(has('Lists it leaves out') ? ['Exclude the lists it leaves out in the segment, not in the flow.'] : []),
      ...when.map(turnsInto), ...then.map(turnsInto),
      ...(has('Business hours') ? [`Send only in business hours: ${has('Business hours')}.`] : []),
      ...(has('Same person again after') ? [`A person can come in again after ${has('Same person again after')}.`] : []),
      'People in the middle of the old program don’t come along. Let them finish, or start them at the right step with a segment of their own.',
    ],
  };
}

export const SCORES = [
  'Don’t copy scores and grades. The old number counts opens, clicks and forms the new score hasn’t seen, so the two can’t be added up or compared.',
  'To rank people now: turn on scoring in Marketing Cloud Next. It needs a few weeks of activity.',
  'To keep the old number: the score field on leads and contacts stays as it was on the last day. Rename its label, like “Score until the switch”, so nobody thinks it’s alive.',
  'Assignment rules, views and reports that use the score: change them before the switch.',
];

export interface Counted {
  tone: 'green' | 'amber' | 'red';
  text: string;
}
/** A list against the segment that replaces it. */
export function compareCounts(members: number | null, atLeast: boolean, segment: number | null): Counted | null {
  if (members === null || segment === null) return null;
  const n = (x: number) => x.toLocaleString('en');
  const from = `${atLeast ? 'at least ' : ''}${n(members)} on the list, ${n(segment)} in the segment`;
  if (atLeast && segment >= members) return { tone: 'amber', text: `${from}. The list wasn’t counted to the end` };
  if (members === segment) return { tone: 'green', text: `The same: ${n(members)}` };
  const gap = Math.abs(segment - members) / Math.max(members, 1);
  const off = `${n(Math.abs(segment - members))} ${segment < members ? 'fewer' : 'more'}`;
  // That explains fewer people, never more, and never against a list that has even more.
  if (gap <= 0.05 && segment < members && !atLeast) return { tone: 'green', text: `${from}: ${off}. The segment counts one person for several records with the same address` };
  return { tone: gap <= 0.2 ? 'amber' : 'red', text: `${from}: ${off}${segment === 0 ? '. Was it published?' : '. Compare the conditions'}` };
}
