// The checks for Handlebars (Marketing Cloud Next) and Guide Template Language (Engagement).

import { PERSON_NAME } from './code-check-amp';
import type { Finding, Level } from './code-check';
import { countProblem, HBS, nearest } from './code-ref';
import type { Span } from './amp-parse';
import { eachNode, eachValue, parseStache, type Block, type Dialect, type Helper, type Value } from './stache-parse';

const COMPARE = new Set(['==', '!=', '>', '>=', '<', '<=']);
/** Values a parameter can only have. */
const CHOICES: Record<string, Record<number, string[]>> = {
  filter: { 4: ['string', 'number', 'date'] },
  sort: { 2: ['asc', 'desc', 'ASC', 'DESC'], 3: ['string', 'number', 'date', 'boolean'] },
  equals: { 2: ['date', 'datetime', 'number', 'string'] },
  dateAdd: { 2: ['Y', 'M', 'D', 'H', 'MI', 'S'] },
  dateDiff: { 2: ['Y', 'M', 'D', 'H', 'MI'] },
  datePart: { 1: ['Y', 'M', 'D', 'H', 'MI'] },
};

export function checkStache(text: string, dialect: Dialect, data: Record<string, unknown> | null): Finding[] {
  const out: Finding[] = [];
  const add = (at: Span, level: Level, rule: string, message: string, fix?: Finding['fix']) => out.push({ from: at.from, to: at.to, level, rule, message, fix });
  const t = parseStache(text, dialect);
  for (const p of t.problems) add(p, 'error', 'Can’t be read', p.message, p.fix);
  const last = (path: string) => (path.match(/\[[^\]]*\]|[^.[\]/]+/g) ?? []).pop()?.replace(/^\[|\]$/g, '').replace(/^ssot__|__(c|dlm)$/g, '') ?? '';

  // Names the code gives itself, which no data has.
  const own = new Set<string>();
  eachNode(t.body, (n) => {
    if (n.t === 'block') n.as.forEach((x) => own.add(x));
    const set = (n.t === 'block' || n.t === 'value') && n.name === 'set' ? n : null;
    set?.hash.forEach((h) => own.add(h.key));
    if (set?.params[0]?.t === 'lit') own.add(String(set.params[0].value));
  });

  const helper = (h: Helper, isBlock: boolean) => {
    const f = HBS.get(h.name);
    if (!f) {
      if (isBlock ? !h.params.length : !h.params.length && !h.hash.length) return;
      const near = nearest(h.name, HBS.keys());
      add(h.nameAt, 'error', 'Helpers', `Marketing Cloud Next has no helper called ${h.name}.${near ? ` Did you mean ${near}?` : ''}`, near ? { label: `Write ${near}`, edits: [{ from: h.nameAt.from, to: h.nameAt.to, text: near }] } : undefined);
      return;
    }
    if (!isBlock && f.flags.has('block')) {
      add(h.nameAt, 'error', 'Helpers', `${f.name} is a block. Write it as {{#${f.name} …}}…{{/${f.name}}}.`);
      return;
    }
    if (isBlock && !f.flags.has('block') && f.name !== 'set') {
      add(h.nameAt, 'error', 'Helpers', `${f.name} isn’t a block. Write it as {{${f.name} …}}.`);
      return;
    }
    const wrong = f.name === 'set' || f.name === 'hash' ? null : countProblem(f, h.params.length);
    if (wrong) add(h.nameAt, 'error', 'Helpers', wrong);
    for (const p of f.params) if (p.named && !p.optional && !h.hash.some((x) => x.key === p.name)) add(h.nameAt, 'error', 'Helpers', `${f.name} needs ${p.name}=.`);
    const op = f.name === 'compare' ? h.params[1] : null;
    if (op?.t === 'lit' && !COMPARE.has(String(op.value))) add(op, 'error', 'Helpers', 'compare knows ==, !=, >, >=, < and <=.', op.value === '=' || op.value === '===' ? { label: 'Write "=="', edits: [{ from: op.from, to: op.to, text: '"=="' }] } : undefined);
    for (const [i, all] of Object.entries(CHOICES[f.name] ?? {})) {
      const v = h.params[Number(i)];
      if (v?.t === 'lit' && !all.some((x) => x.toLowerCase() === String(v.value).toLowerCase())) add(v, 'error', 'Helpers', `${f.name} knows ${[...new Set(all.map((x) => `"${x}"`.toLowerCase()))].join(', ')} here.`);
    }
  };

  eachNode(t.body, (n, inside) => {
    if (n.t !== 'value' && n.t !== 'block') {
      if (n.t === 'partial' && dialect === 'hbs') add(n, 'error', 'Helpers', 'Marketing Cloud Next has no {{> }}. Use {{getContentBlock key="…"}}.');
      return;
    }
    if (dialect === 'hbs') {
      helper(n, n.t === 'block');
      eachValue(n, (v) => v.t === 'sub' && helper(v, false));
      if (n.t === 'value' && (n.name === 'and' || n.name === 'or') && n.params.length) add(n, 'warning', 'Helpers', `This writes true or false, not one of the values.${n.name === 'or' ? ' For a second choice use fallback.' : ''}`, n.name === 'or' && n.params.length === 2 && n.params[1].t === 'lit' ? { label: 'Use fallback', edits: [{ from: n.nameAt.from, to: n.nameAt.to, text: 'fallback' }] } : undefined);
      if (data) known(n, inside);
    }
    if (n.t !== 'value' || n.params.length || HBS.has(n.name)) return;
    const name = last(n.name);
    if (!PERSON_NAME.test(name) || own.has(name)) return;
    const asked = inside.some((b) => new RegExp(`\\b${name}\\b`, 'i').test(text.slice(b.from, b.openTo)) && /^(if|unless|isEmpty|switch)$/.test(b.name));
    if (!asked) add(n, 'warning', 'Empty for some people', `People without ${name} get a gap here, like “Hi ,”.${dialect === 'hbs' ? ' Give another word for them.' : ''}`, dialect === 'hbs' ? { label: 'Add “there” when it’s empty', edits: [{ from: n.from, to: n.to, text: `{{fallback ${n.name} "there"}}` }] } : undefined);
  });

  /** Fields the data doesn't have. Only where it's clear what the block goes over. */
  function known(h: Helper & { t: 'value' | 'block' }, inside: Block[]) {
    // Inside with and each a name can be a field of the item.
    const moved = inside.some((b) => b.name === 'with' || b.name === 'each' || (!HBS.has(b.name) && b.name));
    const has = (raw: string, at: Span, list: boolean) => {
      const root = /^@root\b/.test(raw);
      if ((raw.startsWith('@') && !root) || raw.startsWith('.') || /^this\b/.test(raw) || (moved && !root)) return;
      const parts = (raw.replace(/^@root\.?/, '').match(/\[[^\]]*\]|[^.[\]/]+/g) ?? []).map((p) => p.replace(/^\[|\]$/g, '').trim());
      if (!parts.length || own.has(parts[0])) return;
      let v: unknown = data;
      for (const [i, p] of parts.entries()) {
        if (Array.isArray(v)) {
          if (!/^\d+$/.test(p) && p !== 'length') {
            add(at, 'warning', 'Fields', `${parts.slice(0, i).join('.')} is a list. Say which item, like ${parts.slice(0, i).join('.')}.[0].${parts.slice(i).join('.')}, or go through it with each.`);
            return;
          }
          if (!v.length || p === 'length') return;
          v = v[Number(p)];
        } else if (typeof v === 'object' && v !== null) {
          const map = v as Record<string, unknown>;
          if (!Object.hasOwn(map, p)) {
            const near = nearest(p, Object.keys(map));
            add(at, 'warning', 'Fields', `The data has no ${parts.slice(0, i + 1).join('.')}.${near ? ` It has ${near}.` : ''}`, near && raw.endsWith(p) ? { label: `Write ${near}`, edits: [{ from: at.from + raw.length - p.length, to: at.from + raw.length, text: near }] } : undefined);
            return;
          }
          v = map[p];
        } else return;
      }
      if (list && v !== null && v !== undefined && typeof v !== 'object') add(at, 'warning', 'Fields', `each goes over a list, and ${parts.join('.')} is one value, so nothing is shown.`);
    };
    const see = (v: Value, list = false) => v.t === 'path' && has(v.text, v, list);
    if (!h.params.length && !h.hash.length && !HBS.has(h.name)) has(h.name, h.nameAt, false);
    h.params.forEach((p, i) => see(p, h.name === 'each' && i === 0));
    eachValue(h, (v) => {
      // The name of a field may stand without quotes after get and lookup.
      if (v.t === 'sub') v.params.forEach((p, i) => !(i === 1 && /^(get|lookup)$/.test(v.name)) && see(p));
    });
  }
  return out;
}
