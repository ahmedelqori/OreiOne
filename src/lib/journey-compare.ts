// Two journeys side by side: which steps are the same one, found by the way that leads to
// them and by what they do (never by their ID, which is different in every journey), what
// differs, and the same change made in many journeys at once.

import { Editor, type Change } from './journey-edit';
import { fold, num, sentWords, setWords } from './journey-logic';
import { fixedFile, linesOf, type AssetChange, type Line } from './journey-fix';
import { BLOCK, condWords, durationWords, openFile, placeWords, wayTo, type Journey, type Path, type Step, type Way, type World } from './journey-model';
import { buttonsOf } from './journey-check';
import { list, obj, text, type Raw } from './marketing';

// ---------------------------------------------------------------------------
// Which step is which
// ---------------------------------------------------------------------------

const alike = (a: Step, b: Step) => a.kind === b.kind && a.message?.channel === b.message?.channel && (a.kind !== 'other' || a.type === b.type);
const wayMark = (x: Way) => `${x.kind} ${fold(x.kind === 'path' ? condWords(x.when) || x.label : x.kind === 'keyword' ? x.label : '')}`;
/** The ways out of two steps that are the same way: by what they stand for, and what's left by its place. */
function pairWays(a: Step, b: Step): [Way, Way][] {
  const out: [Way, Way][] = [];
  const free = [...b.ways];
  const rest: Way[] = [];
  const take = (x: Way, test: (y: Way) => boolean) => {
    const i = free.findIndex(test);
    if (i < 0) return false;
    out.push([x, free.splice(i, 1)[0]]);
    return true;
  };
  for (const x of a.ways) if (!take(x, (y) => wayMark(x) === wayMark(y))) rest.push(x);
  for (const x of rest) if (!take(x, (y) => y.kind === x.kind && !!x.label && fold(x.label) === fold(y.label))) take(x, (y) => y.kind === x.kind && y.index === x.index);
  return out;
}
const AHEAD = 5;
/** The next steps down the main way, for when one journey has a step more. */
function ahead(j: Journey, from: string | null): Step[] {
  const out: Step[] = [];
  for (let key = from; key && out.length < AHEAD; ) {
    const s = j.byKey.get(key);
    if (!s || out.includes(s)) break;
    out.push(s);
    key = s.ways[0]?.to ?? null;
  }
  return out;
}

/** The step of `b` for each step of `a` that has one, by key. */
export function matchSteps(a: Journey, b: Journey): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  const pair = (x: Step, y: Step) => {
    out.set(x.key, y.key);
    taken.add(y.key);
  };
  const queue: [string | null, string | null][] = [[a.heads[0] ?? null, b.heads[0] ?? null]];
  while (queue.length) {
    const [ka, kb] = queue.shift()!;
    if (!ka || !kb || out.has(ka) || taken.has(kb)) continue;
    const as = ahead(a, ka).filter((s) => !out.has(s.key));
    const bs = ahead(b, kb).filter((s) => !taken.has(s.key));
    let best: [Step, Step, number] | null = null;
    as.forEach((x, i) =>
      bs.forEach((y, k) => {
        if (!alike(x, y)) return;
        const cost = i + k + (fold(x.name) === fold(y.name) ? 0 : i + k > 0 ? 3 : 1);
        if (!best || cost < best[2]) best = [x, y, cost];
      }),
    );
    if (!best) continue;
    const [x, y] = best as [Step, Step, number];
    pair(x, y);
    for (const [p, q] of pairWays(x, y)) queue.push([p.to, q.to]);
  }
  return out;
}

/** What a step does, one line for each thing that can differ. */
export function facts(s: Step, w: World): [string, string][] {
  const out: [string, string][] = [];
  const add = (name: string, value: string) => value && out.push([name, value]);
  // A step without a name is called by what it does, which is said below.
  if (text(s.raw.name)) add('Name', s.name);
  if (s.wait) add('Waits', durationWords(s.wait));
  if (s.message) {
    add('Sends', sentWords(s, w));
    add('Text', w.assets.get(s.message.asset)?.text ?? '');
    add('Language', s.message.language);
    add('From', s.message.channelId);
    add('Buttons', buttonsOf(s, w).map((b) => (b.text && b.text !== b.sends ? `${b.text} (${b.sends || 'nothing'})` : b.sends || 'nothing')).join(', '));
    add('Variables', (w.assets.get(s.message.asset)?.variables ?? s.message.variables).map((v) => v.value).join(', '));
  }
  if (s.reply) {
    add('Waits', durationWords(s.reply.time));
    add('Keywords', s.reply.keywords.map((k) => (k.exact ? `${k.word} (exact)` : k.word)).join(', '));
  }
  if (s.kind === 'split') for (const x of s.ways) add(`Way ${x.index + 1}`, x.kind === 'other' ? 'Everyone else' : [x.label, condWords(x.when)].filter(Boolean).join(': '));
  if (s.sets.length) add('Writes', setWords(s, w).join(', '));
  if (s.writes.length) add('Salesforce', s.writes.map((x) => `${x.action} ${x.object}: ${x.fields.map((f) => `${f.field} = ${f.value}`).join(', ')}`).join('; '));
  for (const x of s.ways) if (!x.to && s.ways.length > 1) add(`After ${x.label || 'it'}`, 'The journey ends');
  return out;
}

export interface Row {
  state: 'same' | 'changed' | 'only a' | 'only b';
  a: Step | null;
  b: Step | null;
  place: string;
  differs: { what: string; a: string; b: string }[];
}
/** All steps of two journeys on the way through, and what differs in each. */
export function compareJourneys(a: Journey, b: Journey, wa: World, wb: World): Row[] {
  const match = matchSteps(a, b);
  const back = new Map([...match].map(([x, y]) => [y, x]));
  const rows = a.steps.map((s): Row => {
    const o = b.byKey.get(match.get(s.key) ?? '') ?? null;
    const place = placeWords(wayTo(a, s.key));
    if (!o) return { state: 'only a', a: s, b: null, place, differs: [] };
    const fa = new Map(facts(s, wa));
    const fb = new Map(facts(o, wb));
    const differs = [...new Set([...fa.keys(), ...fb.keys()])].flatMap((what) => ((fa.get(what) ?? '') === (fb.get(what) ?? '') ? [] : [{ what, a: fa.get(what) ?? '', b: fb.get(what) ?? '' }]));
    return { state: differs.length ? 'changed' : 'same', a: s, b: o, place, differs };
  });
  // A step only the second has goes after the one before it.
  let after = -1;
  for (const s of b.steps) {
    const at = back.get(s.key);
    if (at) after = rows.findIndex((r) => r.a?.key === at);
    else rows.splice(++after, 0, { state: 'only b', a: null, b: s, place: placeWords(wayTo(b, s.key)), differs: [] });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The same change in many journeys
// ---------------------------------------------------------------------------

export type ManyKind = 'time' | 'keyword' | 'written' | 'range' | 'number' | 'variable' | 'text';
export interface ManyChange {
  kind: ManyKind;
  /** The step in the first journey. Not needed for a number or a text, which change everywhere. */
  step: string;
  /** What it is now: `3 days`, a keyword, a column's name, `0 to 26`, a number, a variable, a text. */
  was: string;
  now: string;
  /** For `written`: the column. For `range`: the column. */
  column: string;
}
/** What can be changed in a step, with what it has now. */
export function changeable(s: Step, w: World): { kind: ManyKind; label: string; column: string; was: string }[] {
  const out: { kind: ManyKind; label: string; column: string; was: string }[] = [];
  const time = s.wait ?? s.reply?.time;
  if (time && s.kind !== 'message') out.push({ kind: 'time', label: 'How long it waits', column: '', was: durationWords(time) });
  for (const k of s.reply?.keywords ?? []) out.push({ kind: 'keyword', label: `Keyword “${k.word}”`, column: '', was: k.word });
  s.sets.forEach((f, i) => out.push({ kind: 'written', label: `What it writes in ${setWords(s, w)[i].split(' = ')[0]}`, column: setWords(s, w)[i].split(' = ')[0], was: f.value }));
  if (s.kind === 'split') for (const r of rangesOf(s)) if (!out.some((x) => x.kind === 'range' && x.was === r.words && x.column === r.column)) out.push({ kind: 'range', label: `${r.column} between ${r.words}`, column: r.column, was: r.words });
  if (s.message) for (const v of w.assets.get(s.message.asset)?.variables ?? s.message.variables) if (v.value) out.push({ kind: 'variable', label: `Variable ${v.value}`, column: '', was: v.value });
  return out;
}

const RANGE = /(<Condition\b[^>]*?Key="[^"]*?\.([^".]+?)"[^>]*?Operator="Between"[^>]*>\s*<Value>\s*(?:<!\[CDATA\[)?)([^\]<]*)/g;
function rangesOf(s: Step): { way: string; column: string; words: string }[] {
  return Object.entries(obj(obj(s.raw.configurationArguments).criteria)).flatMap(([way, xml]) => (typeof xml === 'string' ? [...xml.matchAll(RANGE)].map((m) => ({ way, column: m[2], words: m[3].split('|').join(' to ') })) : []));
}
const pair = (words: string): [string, string] | null => {
  const m = /^\s*(-?[\d.,]+)\s*(?:to|-|–|\|)\s*(-?[\d.,]+)\s*$/.exec(words);
  return m && num(m[1]) !== null && num(m[2]) !== null && num(m[1])! <= num(m[2])! ? [m[1], m[2]] : null;
};
const UNITS = ['minute', 'hour', 'day', 'week', 'month'];
const timeOf = (words: string) => {
  const m = /^\s*(\d{1,4})\s*([a-z]+?)s?\s*$/i.exec(words);
  return m && Number(m[1]) > 0 && UNITS.includes(m[2].toLowerCase()) ? { n: Number(m[1]), unit: m[2].toLowerCase() } : null;
};
/** Why a change can't be made, in words. */
export function changeProblem(c: ManyChange): string | null {
  if (c.kind === 'time' && !timeOf(c.now)) return 'Write how long, like “3 days” or “12 hours”.';
  if (c.kind === 'range' && !pair(c.now)) return 'Write the range like “0 to 30”, with the smaller number first.';
  if ((c.kind === 'keyword' || c.kind === 'text' || c.kind === 'number') && !c.now.trim() && c.kind !== 'text') return 'Write the new one.';
  if (c.kind === 'number' && !/^\d{5,20}$/.test(c.now.trim())) return 'A WhatsApp number’s ID has only digits.';
  if (c.kind === 'text' && c.was.length < 3) return 'Look for at least 3 characters.';
  if (c.was === c.now) return 'That’s what it is already.';
  return null;
}

export interface Outcome {
  state: 'change' | 'same' | 'other' | 'missing';
  /** What it has now, when that isn't what the first journey has. */
  note: string;
  doc: Raw;
  changes: Change[];
  lines: Line[];
  assets: AssetChange[];
}

/** One change in one journey. `at` is its step for the first journey's step. */
export function applyChange(c: ManyChange, j: Journey, w: World, doc: Raw, at: string | null): Outcome {
  const ed = new Editor(doc);
  const assets: AssetChange[] = [];
  const s = at ? j.byKey.get(at) : undefined;
  const done = (state: Outcome['state'], note = ''): Outcome => ({ state, note, doc: ed.doc, changes: ed.changes(), lines: linesOf(j, w, ed.changes()), assets });
  const conf = (x: Step): Path => [...x.path, 'configurationArguments'];

  if (c.kind === 'number' || c.kind === 'text') {
    let has = false;
    for (const x of j.steps) {
      if (c.kind === 'number') {
        for (const p of [[...conf(x), 'channelId'], [...x.path, 'metaData', 'ottChannel']]) {
          const v = ed.get(p);
          if (v === c.was) ed.set(p, c.now);
          else if (v === c.now) has = true;
        }
      } else {
        const swap = (p: Path) => {
          const v = ed.get(p);
          if (typeof v === 'string' && v.includes(c.was)) ed.set(p, v.replaceAll(c.was, c.now));
        };
        swap([...x.path, 'name']);
        for (const f of x.sets) swap([...f.path, 'value']);
        list(x.raw.outcomes).forEach((_, i) => swap([...x.path, 'outcomes', i, 'metaData', 'label']));
        if (x.kind === 'split') for (const k of Object.keys(obj(obj(x.raw.configurationArguments).criteria))) {
          const p = [...conf(x), 'criteria', k];
          const v = ed.get(p);
          // Only the values compared with, never a column's name.
          if (typeof v === 'string') ed.set(p, v.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inner: string) => `<![CDATA[${inner.replaceAll(c.was, c.now)}]]>`));
        }
      }
    }
    return done(ed.changes().length ? 'change' : has ? 'same' : 'missing');
  }
  if (!s) return done('missing');

  if (c.kind === 'time') {
    const time = s.wait ?? s.reply?.time ?? null;
    const now = timeOf(c.now)!;
    if (!time) return done('missing', 'This step has no fixed time.');
    if (time.n === now.n && time.unit === now.unit) return done('same');
    // The message before a wait for a reply keeps a copy of its time, so both change.
    const copies = s.reply ? s.from.map((f) => j.byKey.get(f.step)!).filter((m) => ['waitDuration', 'waitUnit'].every((k) => String(ed.get([...conf(m), k])) === String(ed.get([...conf(s), k])))) : [];
    for (const x of [s, ...copies]) {
      const units = text(obj(x.raw.configurationArguments).waitUnit);
      const unit = units === units.toUpperCase() ? `${now.unit}s`.toUpperCase() : units === units.toLowerCase() ? `${now.unit}s` : `${now.unit[0].toUpperCase()}${now.unit.slice(1)}s`;
      ed.set([...conf(x), 'waitDuration'], typeof ed.get([...conf(x), 'waitDuration']) === 'string' ? String(now.n) : now.n);
      ed.set([...conf(x), 'waitUnit'], /s$/i.test(units) ? unit : unit.slice(0, -1));
    }
    const own = durationWords(time);
    return done(own === c.was ? 'change' : 'other', own === c.was ? '' : `It waits ${own} here.`);
  }
  if (c.kind === 'keyword') {
    const k = s.reply?.keywords.find((x) => x.word === c.was);
    if (!s.reply || (!k && s.reply.keywords.some((x) => x.word === c.now))) return done(s.reply ? 'same' : 'missing');
    if (!k) return done('missing', `Its keywords are ${s.reply.keywords.map((x) => x.word).join(', ') || 'empty'}.`);
    if (s.reply.keywords.some((x) => x.word === c.now)) return done('missing', `It has “${c.now}” already, next to “${c.was}”.`);
    const kept = ed.get([...conf(s), 'keywords']);
    const words = (typeof kept === 'string' ? (JSON.parse(kept) as Raw[]) : list(kept)).map((x) => (x.keyword === c.was ? { ...x, keyword: c.now } : x));
    ed.set([...conf(s), 'keywords'], typeof kept === 'string' ? JSON.stringify(words) : words);
    list(s.raw.outcomes).forEach((o, i) => {
      if (text(obj(o.arguments).when) !== c.was) return;
      ed.set([...s.path, 'outcomes', i, 'arguments', 'when'], c.now);
      if (text(obj(o.metaData).label) === c.was) ed.set([...s.path, 'outcomes', i, 'metaData', 'label'], c.now);
    });
    const criteria = obj(ed.get([...conf(s), 'criteria']));
    if (Object.keys(criteria).length) ed.set([...conf(s), 'criteria'], Object.fromEntries(Object.entries(criteria).map(([key, xml]) => [key === c.was ? c.now : key, typeof xml === 'string' ? xml.replaceAll(`<![CDATA[${c.was}]]>`, `<![CDATA[${c.now}]]>`) : xml])));
    return done('change');
  }
  if (c.kind === 'written') {
    const i = s.sets.findIndex((_, n) => fold(setWords(s, w)[n].split(' = ')[0]) === fold(c.column));
    if (i < 0) return done('missing', `It doesn’t write ${c.column}.`);
    if (s.sets[i].value === c.now) return done('same');
    ed.set([...s.sets[i].path, 'value'], c.now);
    return s.sets[i].value === c.was ? done('change') : done('other', `It writes “${s.sets[i].value}” here.`);
  }
  if (c.kind === 'range') {
    const now = pair(c.now)!;
    const all = rangesOf(s).filter((r) => fold(r.column) === fold(c.column));
    const mine = all.filter((r) => r.words === c.was);
    if (!mine.length) return done(all.some((r) => r.words === now.join(' to ')) ? 'same' : 'missing', all.length ? `Its ranges are ${[...new Set(all.map((r) => r.words))].join(', ')}.` : '');
    for (const r of mine) {
      const p = [...conf(s), 'criteria', r.way];
      ed.set(p, (ed.get(p) as string).replace(RANGE, (whole, before: string, column: string, value: string) => (column === r.column && value.split('|').join(' to ') === c.was ? before + now.join('|') : whole)));
    }
    return done('change');
  }
  // A variable: a fixed text takes its place, in the message and in the step.
  const id = s.message?.asset ?? '';
  const a = w.assets.get(id);
  const vars = a?.variables ?? s.message?.variables ?? [];
  if (!s.message || !vars.some((v) => v.value === c.was)) return done(vars.some((v) => v.value === c.now) ? 'same' : 'missing', vars.length ? `Its variables are ${vars.map((v) => v.value).join(', ')}.` : 'It has no variables.');
  if (!a) return done('missing', 'A variable is part of the message, and that wasn’t read from Content Builder.');
  for (const v of vars) {
    const key = v.where.replace('body ', '');
    if (v.value !== c.was) continue;
    if (j.source === 'package') ed.set(['entities', 'assets', id, 'data', ...BLOCK, 'display:message:parameters', key, 'display:argument'], c.now);
    else assets.push({ asset: id, name: a.name, kind: 'variable', key, was: c.was, now: c.now });
  }
  list(obj(obj(obj(s.raw.configurationArguments).requestBody).template).components).forEach((x, i) =>
    list(x.parameters).forEach((p, k) => {
      if (p.text === c.was) ed.set([...conf(s), 'requestBody', 'template', 'components', i, 'parameters', k, 'text'], c.now);
    }),
  );
  return done('change');
}
/** One file with the change in several of its journeys. `at` is the step in each. */
export function changeFile(content: string, picks: { index: number; at: string | null }[], c: ManyChange): string {
  for (const { index, at } of picks) {
    const now = openFile(content);
    const j = now.journeys[index];
    const o = applyChange(c, j, now.world, now.doc, at);
    if (o.changes.length) content = fixedFile(content, now, j, { ...o, left: [], strays: [] }).content;
  }
  return content;
}

// ---------------------------------------------------------------------------
// One journey against several
// ---------------------------------------------------------------------------

export interface FamilyRow {
  place: string;
  name: string;
  what: string;
  /** What the first has, then each other one. Null: the same as the first. */
  first: string;
  others: (string | null)[];
}
const THERE = 'It’s there';
const GONE = 'Not there';
/** Everything in which a journey differs from others, in one table: only the rows where one of them does. */
export function familyRows(all: Row[][]): FamilyRow[] {
  const out: { at: string; row: FamilyRow }[] = [];
  const lastOf = (start: string) => out.reduce((n, x, i) => (x.at.startsWith(start) ? i : n), -1);
  all.forEach((rows, n) => {
    let at = '';
    const put = (id: string, place: string, name: string, what: string, first: string, other: string) => {
      const key = `${id}|${what}`;
      let i = out.findIndex((x) => x.at === key);
      if (i < 0) {
        // After the last row of the same step, or of the step before it.
        i = lastOf(`${id}|`);
        if (i < 0) i = order(at);
        // A split's ways stay in their order, whichever journey they come from.
        else if (/^Way \d+$/.test(what)) while (i >= 0 && out[i].at.startsWith(`${id}|Way `) && Number(out[i].row.what.slice(4)) > Number(what.slice(4))) i--;
        out.splice(i + 1, 0, { at: key, row: { place, name, what, first, others: all.map(() => null) } });
        i++;
      }
      out[i].row.others[n] = other;
    };
    for (const r of rows) {
      const s = (r.a ?? r.b)!;
      const id = r.a ? `a ${s.key}` : `b ${r.place} ${fold(s.name)}`;
      if (r.state === 'only a') put(id, r.place, s.name, 'The step', THERE, GONE);
      else if (r.state === 'only b') put(id, r.place, s.name, 'The step', GONE, THERE);
      else for (const d of r.differs) put(id, r.place, s.name, d.what, d.a || 'Nothing', d.b || 'Nothing');
      if (r.a) at = s.key;
    }
  });
  /** The last row of the step `key`, or of the closest one before it in the first journey. */
  function order(key: string): number {
    const steps = (all[0] ?? []).flatMap((r) => (r.a ? [r.a.key] : []));
    for (let i = steps.indexOf(key); i >= 0; i--) {
      const last = lastOf(`a ${steps[i]}|`);
      if (last >= 0) return last;
    }
    return -1;
  }
  return out.map((x) => x.row);
}
