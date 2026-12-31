// Every question a cloud's description can ask, for the tests: a misspelled field or a
// sentence without its number shouldn't wait for an org that has the cloud.

import { countQuery, fieldsIn, kindQuery, lastQuery, listQuery, recentQuery, stepQuery, usedQuery, type Ask, type Cloud, type Kind, type Looks } from './engine';

export interface Question {
  from: string;
  soql: string;
  tooling?: boolean;
}
/** An answer to come, as the text a real one would leave. */
const known = (s: string) => s.replace(/\{now\}/g, '2027-01-01T00:00:00.000Z').replace(/\{\w+(\.[\w.]+)?\}/g, "('x')");

export function questions(c: Cloud): Question[] {
  const out: Question[] = [];
  const add = (from: string, soql: string, tooling?: boolean) => out.push({ from: `${c.key} ${from}`, soql: known(soql), tooling });
  const asks = (from: string, list: readonly Ask[]) => list.forEach((a) => 'soql' in a && add(from, a.soql, a.tooling));
  const looks = (from: string, x: Looks & { show?: readonly string[]; sum?: string }) => {
    if (x.read) return asks(from, x.read);
    add(from, countQuery(x.of.object, x.where, x.sum), x.of.tooling);
    add(from, listQuery(x.of, x.where, x.show ?? x.of.show, x.order), x.of.tooling);
  };
  asks('here', c.here.proof ?? []);
  for (const u of c.used) {
    if (u.read) continue;
    if (u.date) add('used', lastQuery(u.of.object, u.date, u.where));
    add('used', u.date ? recentQuery(u.of.object, u.date, u.where) : countQuery(u.of.object, u.where));
  }
  for (const n of c.numbers) {
    looks(`number ${n.key}`, n);
    if (n.before) add(`number ${n.key} before`, countQuery(n.of.object, n.before.where, n.sum), n.of.tooling);
    if (n.outOf) add(`number ${n.key} out of`, countQuery(n.of.object, n.outOf.where), n.of.tooling);
  }
  for (const k of c.checks) looks(`check ${k.key}`, k);
  for (const k of c.setup as readonly Kind[]) {
    if (k.read) asks(`setup ${k.key}`, [k.read]);
    else add(`setup ${k.key}`, kindQuery(k), k.tooling);
    if (k.used) add(`setup ${k.key} use`, usedQuery(k.used));
  }
  for (const s of c.stories ?? []) {
    add('story', stepQuery({ from: s.of.object, where: [...s.find.map((f) => `${f} LIKE '%x%'`), ...(s.under ?? []).map((f) => `${f} = 'x'`)].join(' OR '), moments: s.moments }, [s.of.name, ...s.of.show]));
    for (const x of s.steps) {
      const wanted = s.steps.flatMap((y) => [...y.where.matchAll(new RegExp(`\\{${x.key}\\.([\\w.]+)\\}`, 'g'))].map((m) => m[1]));
      add(`story ${x.key}`, stepQuery(x, wanted));
    }
    const mine = s.steps.flatMap((y) => [...y.where.matchAll(/\{record\.([\w.]+)\}/g)].map((m) => m[1]));
    if (mine.length) add('story links', `SELECT ${[...new Set(mine)].join(', ')} FROM ${s.of.object}`);
  }
  return out;
}
/** Names a sentence mentions, for the test that none is left without a value. */
export const mentions = (c: Cloud): string[] => (c.stories ?? []).flatMap((s) => [...s.moments, ...s.steps.flatMap((x) => x.moments)]).flatMap((m) => fieldsIn(m.say));
