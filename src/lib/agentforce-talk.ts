// The Agentforce page's Conversations and Cost tabs: the questions asked of Data Cloud's session data, and pure
// functions that put the answers together. Conversations are private: they're shown, and only saved when asked.

import { alike, wordsOf } from './agentforce-check';
import type { Cell } from './soql';

// ---------------------------------------------------------------------------
// The questions. Session tracing writes these Data Cloud tables.
// ---------------------------------------------------------------------------

const t = (name: string) => `"ssot__${name}__dlm"`;
const c = (name: string) => `"ssot__${name}__c"`;
const time = (ms: number) => `TIMESTAMP '${new Date(ms).toISOString().slice(0, 19)}Z'`;
const list = (ids: string[]) => ids.map((i) => `'${i.replace(/'/g, "''")}'`).join(', ');
/** Conversations read at once: the newest ones. */
export const MOST = 500;

export const sessionsSql = (from: number, to: number) =>
  `SELECT ${['Id', 'AiAgentChannelType', 'AiAgentSessionEndType', 'StartTimestamp', 'EndTimestamp'].map(c).join(', ')} FROM ${t('AiAgentSession')} WHERE ${c('StartTimestamp')} >= ${time(from)} AND ${c('StartTimestamp')} < ${time(to)} ORDER BY ${c('StartTimestamp')} DESC LIMIT ${MOST}`;
export const totalSql = (from: number, to: number) => `SELECT COUNT(*) AS n FROM ${t('AiAgentSession')} WHERE ${c('StartTimestamp')} >= ${time(from)} AND ${c('StartTimestamp')} < ${time(to)}`;
export const agentsSql = (ids: string[]) => `SELECT ${['AiAgentSessionId', 'AiAgentApiName', 'AiAgentVersionApiName'].map(c).join(', ')} FROM ${t('AiAgentSessionParticipant')} WHERE ${c('AiAgentSessionId')} IN (${list(ids)}) AND ${c('AiAgentApiName')} IS NOT NULL`;
export const turnsSql = (ids: string[]) => `SELECT ${['Id', 'AiAgentSessionId', 'AiAgentInteractionType', 'TopicApiName', 'StartTimestamp', 'EndTimestamp'].map(c).join(', ')} FROM ${t('AiAgentInteraction')} WHERE ${c('AiAgentSessionId')} IN (${list(ids)})`;
export const messagesSql = (ids: string[]) => `SELECT ${['Id', 'AiAgentSessionId', 'AiAgentInteractionId', 'AiAgentInteractionMessageType', 'ContentText', 'MessageSentTimestamp'].map(c).join(', ')} FROM ${t('AiAgentInteractionMessage')} WHERE ${c('AiAgentSessionId')} IN (${list(ids)})`;
/** Steps know their turn, not their conversation. */
export const stepsSql = (ids: string[], whole: boolean) =>
  `SELECT ${(whole ? ['Id', 'AiAgentInteractionId', 'AiAgentInteractionStepType', 'Name', 'StartTimestamp', 'EndTimestamp', 'ErrorMessageText', 'InputValueText', 'OutputValueText'] : ['Id', 'AiAgentInteractionId', 'AiAgentInteractionStepType', 'Name', 'StartTimestamp', 'EndTimestamp', 'ErrorMessageText']).map((x) => `s.${c(x)}`).join(', ')} FROM ${t('AiAgentInteractionStep')} s JOIN ${t('AiAgentInteraction')} i ON i.${c('Id')} = s.${c('AiAgentInteractionId')} WHERE i.${c('AiAgentSessionId')} IN (${list(ids)})`;

const IS_ACTION = `(LOWER(s.${c('AiAgentInteractionStepType')}) LIKE '%action%' OR LOWER(s.${c('AiAgentInteractionStepType')}) LIKE '%function%')`;
/** Conversations a day over the whole period, and actions a day: counted there, as cost needs all of them. Days are UTC. */
export const talksADaySql = (from: number, to: number) => `SELECT CAST(${c('StartTimestamp')} AS DATE) AS day, COUNT(*) AS n FROM ${t('AiAgentSession')} WHERE ${c('StartTimestamp')} >= ${time(from)} AND ${c('StartTimestamp')} < ${time(to)} GROUP BY 1 ORDER BY 1`;
export const actionsADaySql = (from: number, to: number) => `SELECT CAST(s.${c('StartTimestamp')} AS DATE) AS day, COUNT(*) AS n FROM ${t('AiAgentInteractionStep')} s WHERE s.${c('StartTimestamp')} >= ${time(from)} AND s.${c('StartTimestamp')} < ${time(to)} AND ${IS_ACTION} GROUP BY 1 ORDER BY 1`;

/** Rows by the short names of their columns, with Salesforce's NOT_SET as empty. */
export type Fact = Record<string, string>;
export function factsOf(got: { columns: string[]; rows: Cell[][] }): Fact[] {
  const names = got.columns.map((x) => x.replace(/^ssot__|__c$/g, ''));
  return got.rows.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] === null || r[i] === undefined || r[i] === 'NOT_SET' ? '' : String(r[i])])));
}
/** The org has Data Cloud, but no session data: tracing is off or nothing was traced yet. */
export const noSessions = (e: unknown): boolean => /42P01|(table|relation)\b.*(does not exist|not found)|unknown table/i.test((e as { message?: string } | null)?.message ?? '');

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

export interface Step {
  kind: 'action' | 'model' | 'user' | 'other';
  name: string;
  input: string;
  output: string;
  error: string;
  at: number;
  /** Milliseconds, or null when an end or a start is missing. */
  took: number | null;
}
export interface Turn {
  id: string;
  topic: string;
  question: string;
  answer: string;
  at: number;
  took: number | null;
  steps: Step[];
}
export type Outcome = 'resolved' | 'handed' | 'left' | 'failed' | 'open';
export const OUTCOMES: Record<Outcome, string> = { resolved: 'Resolved', handed: 'Handed over', left: 'Left', failed: 'Failed', open: 'Not said' };
export interface Talk {
  id: string;
  agent: string;
  version: string;
  channel: string;
  at: number;
  end: number | null;
  outcome: Outcome;
  /** Salesforce's own word for how it ended, or worked out here. */
  said: boolean;
  topics: string[];
  turns: Turn[];
  errors: { step: string; topic: string; error: string }[];
  actions: number;
}

/** A time with no zone is UTC. */
const ms = (s: string | undefined): number => (s ? Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`) || 0 : 0);
const took = (from: number, to: number) => (from && to && to >= from ? to - from : null);
export const clean = (name: string) => name.replace(/_(?:16j|179|172)[A-Za-z0-9]{12,15}$/, '');
export const words = (name: string) => clean(name).replace(/^\w+?__(?=\w)/, '').replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();

const kindOf = (type: string): Step['kind'] => (/action|function/i.test(type) ? 'action' : /llm|model/i.test(type) ? 'model' : /user/i.test(type) ? 'user' : 'other');
/** Topics that mean the agent had no topic for it. */
const NO_TOPIC = /off_?topic|ambiguous_?question|fallback/i;
const HAND = /escalat|transfer_?to_?(agent|human)|handoff|hand_?over/i;

export function talksOf(x: { sessions: Fact[]; agents: Fact[]; turns: Fact[]; messages: Fact[]; steps: Fact[] }): Talk[] {
  const by = (rows: Fact[], key: string) => {
    const out = new Map<string, Fact[]>();
    for (const r of rows) out.set(r[key], [...(out.get(r[key]) ?? []), r]);
    return out;
  };
  const [agents, turns, messages, steps] = [by(x.agents, 'AiAgentSessionId'), by(x.turns, 'AiAgentSessionId'), by(x.messages, 'AiAgentInteractionId'), by(x.steps, 'AiAgentInteractionId')];
  return x.sessions.map((s): Talk => {
    const id = s.Id;
    const mine = (turns.get(id) ?? [])
      .filter((r) => !/session_?end/i.test(r.AiAgentInteractionType ?? ''))
      .map((r): Turn => {
        const said = (messages.get(r.Id) ?? []).sort((a, b) => ms(a.MessageSentTimestamp) - ms(b.MessageSentTimestamp));
        const of = (type: RegExp) => said.filter((m) => type.test(m.AiAgentInteractionMessageType ?? '')).map((m) => m.ContentText).filter(Boolean).join('\n');
        return {
          id: r.Id, topic: clean(r.TopicApiName ?? ''), question: of(/^input/i), answer: of(/^output/i), at: ms(r.StartTimestamp), took: took(ms(r.StartTimestamp), ms(r.EndTimestamp)),
          steps: (steps.get(r.Id) ?? []).map((p): Step => ({ kind: kindOf(p.AiAgentInteractionStepType ?? ''), name: clean(p.Name ?? ''), input: p.InputValueText ?? '', output: p.OutputValueText ?? '', error: p.ErrorMessageText ?? '', at: ms(p.StartTimestamp), took: took(ms(p.StartTimestamp), ms(p.EndTimestamp)) })).sort((a, b) => a.at - b.at),
        };
      })
      .sort((a, b) => a.at - b.at);
    const errors = mine.flatMap((turn) => turn.steps.filter((p) => p.error).map((p) => ({ step: p.name || 'A step with no name', topic: turn.topic, error: p.error })));
    const last = mine[mine.length - 1];
    const end = s.AiAgentSessionEndType ?? '';
    const word: Outcome | null = /escalat|transfer/i.test(end) ? 'handed' : /resolved|deflect/i.test(end) && !/un/i.test(end) ? 'resolved' : /abandon|timeout|timed|user_?(ended|left)|expired/i.test(end) ? 'left' : null;
    // Salesforce stopped filling how a conversation ended, so it's worked out where the steps prove it.
    const worked: Outcome = mine.some((r) => HAND.test(r.topic) || r.steps.some((p) => p.kind === 'action' && HAND.test(p.name))) ? 'handed' : last?.steps.some((p) => p.error) ? 'failed' : last?.question && !last.answer ? 'left' : 'open';
    return {
      id, agent: agents.get(id)?.[0].AiAgentApiName ?? '', version: agents.get(id)?.[0].AiAgentVersionApiName ?? '', channel: words(s.AiAgentChannelType ?? ''), at: ms(s.StartTimestamp), end: ms(s.EndTimestamp) || null,
      outcome: word ?? worked, said: !!word, topics: [...new Set(mine.map((r) => r.topic).filter(Boolean))], turns: mine, errors, actions: mine.reduce((n, r) => n + r.steps.filter((p) => p.kind === 'action').length, 0),
    };
  });
}

/** The day a conversation started on, on this Mac's clock. */
export const dayOf = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export interface Group {
  key: string;
  n: number;
  actions: number;
  by: Record<Outcome, number>;
  errors: number;
}
const group = (key: string): Group => ({ key, n: 0, actions: 0, by: { resolved: 0, handed: 0, left: 0, failed: 0, open: 0 }, errors: 0 });
function groups(talks: Talk[], keys: (x: Talk) => string[]): Group[] {
  const out = new Map<string, Group>();
  for (const x of talks)
    for (const k of keys(x)) {
      const g = out.get(k) ?? group(k);
      out.set(k, g);
      g.n++;
      g.actions += x.actions;
      g.by[x.outcome]++;
      if (x.errors.length) g.errors++;
    }
  return [...out.values()];
}
export const byTopic = (talks: Talk[]): Group[] => groups(talks, (x) => (x.topics.length ? x.topics : [''])).sort((a, b) => b.n - a.n);
/** Every day of the period, quiet ones too. */
export function byDay(talks: Talk[], from: number, to: number): Group[] {
  const found = new Map(groups(talks, (x) => [dayOf(x.at)]).map((g) => [g.key, g]));
  const out: Group[] = [];
  for (let d = new Date(new Date(from).setHours(0, 0, 0, 0)); d.getTime() < to && out.length < 400; d.setDate(d.getDate() + 1)) out.push(found.get(dayOf(d.getTime())) ?? group(dayOf(d.getTime())));
  return out;
}
export const summary = (talks: Talk[]): Group => groups(talks, () => ['all'])[0] ?? group('all');

/** What an empty list of questions with no topic means. */
export function noneAsked(talks: Talk[], topicsRead: boolean): string {
  if (!topicsRead) return 'The topics couldn’t be read, so which questions had none isn’t known.';
  return talks.some((x) => x.turns.some((y) => y.question)) ? 'Every question found a topic.' : 'No question to look at: none was recorded, or none could be read.';
}

/** Questions the agent had no topic for, alike ones together, the most asked first. */
export function uncovered(talks: Talk[]): { question: string; n: number; talks: string[]; all: string[] }[] {
  const out: { question: string; n: number; talks: string[]; all: string[] }[] = [];
  for (const x of talks)
    for (const turn of x.turns) {
      if (!turn.question || (turn.topic && !NO_TOPIC.test(turn.topic)) || !wordsOf(turn.question).size) continue;
      const same = out.find((o) => alike(o.question, turn.question) >= 0.5);
      if (same) {
        same.n++;
        same.all.push(turn.question);
        if (!same.talks.includes(x.id)) same.talks.push(x.id);
      } else out.push({ question: turn.question, n: 1, talks: [x.id], all: [turn.question] });
    }
  return out.sort((a, b) => b.n - a.n);
}

export const lasts = (n: number | null): string => (n === null ? '' : n < 1000 ? `${Math.round(n)} ms` : n < 60_000 ? `${(n / 1000).toFixed(1)} s` : `${Math.floor(n / 60_000)} min ${Math.round((n % 60_000) / 1000)} s`);
/** JSON laid out to read; anything else as it is. */
export function pretty(s: string): string {
  try {
    return /^\s*[{[]/.test(s) ? JSON.stringify(JSON.parse(s), null, 2) : s;
  } catch {
    return s;
  }
}

// ---------------------------------------------------------------------------
// Cost
// ---------------------------------------------------------------------------

export interface Day {
  day: string;
  talks: number;
  actions: number;
}
/** Every UTC day of the period, quiet ones too. */
export function daysOf(talks: Fact[], actions: Fact[], from: number, to: number): Day[] {
  const n = (rows: Fact[], day: string) => rows.filter((r) => r.day.slice(0, 10) === day).reduce((sum, r) => sum + (Number(r.n) || 0), 0);
  const out: Day[] = [];
  for (let at = Date.parse(`${new Date(from).toISOString().slice(0, 10)}T00:00:00Z`); at < to && out.length < 400; at += 86_400_000) {
    const day = new Date(at).toISOString().slice(0, 10);
    out.push({ day, talks: n(talks, day), actions: n(actions, day) });
  }
  return out;
}

/** Flex Credits rate card, base tier (15 December 2026), and its list price. */
export const RATE = { production: 20, sandbox: 16, per100k: 500 };
export interface Price {
  /** Credits for one action. */
  credits: number;
  /** Money for 100,000 credits. */
  per100k: number;
}
export const moneyOf = (credits: number, p: Price) => (credits / 100_000) * p.per100k;
export function costOf(actions: number, p: Price): { credits: number; money: number } {
  const credits = actions * p.credits;
  return { credits, money: moneyOf(credits, p) };
}
/** What a month would cost with so many conversations a day. */
export const plan = (perDay: number, actionsEach: number, p: Price, days = 30) => ({ actions: perDay * actionsEach * days, ...costOf(perDay * actionsEach * days, p) });
