// What to suggest while writing Marketing Cloud code, and the function a place in the code belongs to.

import { pieces } from './amp-parse';
import { look, type Cloud } from './code-check';
import { AMP, HBS, signature, SSJS, type Fn, type Language } from './code-ref';
import type { Completion, Suggestion } from './soql-complete';

export interface CodeContext {
  cloud: Cloud;
  /** The person's columns, for AMPscript and GTL. */
  fields: string[];
  /** The data {{ }} reaches in Marketing Cloud Next. */
  data: unknown;
  /** Data extensions the page knows, for the first value of Lookup. */
  tables: { name: string; fields: string[] }[];
}
const LIMIT = 40;

/** What Marketing Cloud Engagement knows of the message and the person without any field. */
export const PERSONAL: [string, string][] = [
  ['emailaddr', 'The person’s email address'],
  ['_subscriberkey', 'The person’s contact key'],
  ['view_email_url', 'The address of the email as a web page'],
  ['unsub_center_url', 'The address that unsubscribes with one click'],
  ['subscription_center_url', 'The address of the subscription center'],
  ['profile_center_url', 'The address of the profile center'],
  ['ftaf_url', 'The address of Forward to a Friend'],
  ['member_busname', 'Your company’s name, from the account'],
  ['member_addr', 'Your company’s street, from the account'],
  ['member_city', 'Your company’s city'],
  ['member_state', 'Your company’s state'],
  ['member_postalcode', 'Your company’s postal code'],
  ['member_country', 'Your company’s country'],
  ['memberid', 'The number of the business unit'],
  ['jobid', 'The number of the send'],
  ['listid', 'The number of the list'],
  ['_listname', 'The name of the list'],
  ['_messagecontext', 'Where this is shown: SEND, PREVIEW, VAWP, FTAF, SITE…'],
  ['xtshortdate', 'Today, short'],
  ['xtlongdate', 'Today, long'],
];
const OWN: [string, string][] = [
  ['{!$organization.Address}', 'Your company’s address, which every email needs'],
  ['{!$link.EmailAddressOptOutUrl}', 'The address that unsubscribes'],
  ['{!$link.PreferenceCenterUrl}', 'The address of the preference center'],
];
const KEYWORDS = ['set', 'var', 'if', 'then', 'elseif', 'else', 'endif', 'for', 'to', 'do', 'next', 'and', 'or', 'not'];

/** Where the caret stands: in which language, and where that piece starts. */
export function placeOf(text: string, caret: number): { language: Language | 'html'; from: number } {
  if (look(text).plainSsjs) return { language: 'ssjs', from: 0 };
  for (const p of pieces(text)) {
    if (p.kind === 'html' || p.kind === 'personal' || caret < p.codeFrom || caret > p.codeTo) continue;
    return { language: p.kind === 'ssjs' ? 'ssjs' : 'amp', from: p.codeFrom };
  }
  const open = text.lastIndexOf('{{', caret - 1);
  if (open >= 0 && caret - open > 1 && !text.slice(open, caret).includes('}}')) return { language: /^\{\{[#/]?=/.test(text.slice(open, open + 4)) ? 'amp' : 'hbs', from: open + 2 };
  return { language: 'html', from: 0 };
}

const callOf = (f: Fn): Suggestion => ({ label: f.name, insert: `${f.name}()`, kind: 'function', detail: f.group, doc: `${signature(f)}. ${f.does}`, back: f.params.length || f.repeat.length ? 1 : 0 });

export function completeCode(text: string, caret: number, c: CodeContext): Completion | null {
  const where = placeOf(text, caret);
  const before = text.slice(where.from, caret);
  const done = (prefix: string, all: Suggestion[]): Completion | null => {
    const p = prefix.toLowerCase();
    const starts = all.filter((s) => s.label.toLowerCase().startsWith(p));
    const inside = p.length > 1 ? all.filter((s) => !s.label.toLowerCase().startsWith(p) && s.label.toLowerCase().includes(p)) : [];
    const items = [...starts, ...inside].slice(0, LIMIT);
    if (!items.length || (items.length === 1 && items[0].insert === prefix)) return null;
    return { from: caret - prefix.length, to: caret, prefix, items, need: [], loading: null };
  };

  if (where.language === 'html') {
    if (c.cloud === 'next') {
      const own = /\{!?[\w$.]*$/.exec(before);
      return own ? done(own[0], OWN.map(([label, doc]) => ({ label, insert: label, kind: 'value', doc }))) : null;
    }
    const open = /%%([\w ]*)$/.exec(before);
    if (!open) return null;
    // An even number of marks before it closes the last one: nothing is open.
    return done(open[0], [
      { label: '%%=v()=%%', insert: '%%=v(@)=%%', kind: 'keyword', doc: 'Writes a variable.', back: 4 },
      { label: '%%[ ]%%', insert: '%%[\n\n]%%', kind: 'keyword', doc: 'A block of AMPscript.', back: 4 },
      ...c.fields.map((f): Suggestion => ({ label: `%%${f}%%`, insert: `%%${f}%%`, kind: 'field' })),
      ...PERSONAL.map(([n, doc]): Suggestion => ({ label: `%%${n}%%`, insert: `%%${n}%%`, kind: 'value', doc })),
    ]);
  }

  // Names of data extensions and their columns, inside quotes.
  const quote = /(\w+)\(\s*(?:(["'])((?:(?!\2).)*)\2\s*,\s*(?:[^()"']*,\s*)*)?(["'])([^"'\n]*)$/.exec(before);
  if (quote && where.language !== 'hbs' && /^(lookup|insert|update|upsert|delete|claimrow|dataextensionrowcount|init)/i.test(quote[1])) {
    if (!quote[3]) return done(quote[5], c.tables.map((t) => ({ label: t.name, insert: t.name, kind: 'object', detail: 'Data extension' })));
    const table = c.tables.find((t) => t.name.toLowerCase() === quote[3].toLowerCase());
    return table ? done(quote[5], table.fields.map((f) => ({ label: f, insert: f, kind: 'field' }))) : null;
  }
  if (((before.match(/"/g) ?? []).length % 2 && !/'[^']*"[^']*'/.test(before)) || /\/\*(?!.*\*\/)[^]*$/.test(before)) return null;

  if (where.language === 'amp') {
    const v = /@\w*$/.exec(before);
    if (v) {
      const names = new Map<string, string>();
      for (const m of text.matchAll(/@\w+/g)) if (m.index + m[0].length !== caret && !names.has(m[0].toLowerCase())) names.set(m[0].toLowerCase(), m[0]);
      return done(v[0], [...names.values()].map((n) => ({ label: n, insert: n, kind: 'variable' })));
    }
    const w = /[A-Za-z_]\w*$/.exec(before);
    if (!w) return null;
    return done(w[0], [...c.fields.filter((f) => /^\w+$/.test(f)).map((f): Suggestion => ({ label: f, insert: f, kind: 'field' })), ...KEYWORDS.map((k): Suggestion => ({ label: k, insert: k, kind: 'keyword' })), ...[...AMP.values()].filter((f) => !f.flags.has('old') && (c.cloud !== 'next' || f.next)).map(callOf)]);
  }
  if (where.language === 'ssjs') {
    const w = /[A-Za-z_][\w.]*$/.exec(before);
    if (!w || w[0].length < 2) return null;
    return done(w[0], [...SSJS.values()].map(callOf));
  }
  const w = /(?:^|[\s(=#/~{])([@$A-Za-z_][\w.$@]*|)$/.exec(before);
  if (!w || (!w[1] && !/^[#{~]?$/.test(before))) return null;
  const block = before.replace(/^[{~]*/, '').startsWith('#') && !/\s/.test(before.trim());
  const paths: Suggestion[] = [];
  const walk = (v: unknown, path: string, depth: number) => {
    if (depth > 4 || paths.length > 400 || typeof v !== 'object' || v === null || Array.isArray(v)) return;
    for (const [k, x] of Object.entries(v)) {
      const p = path ? `${path}.${k}` : k;
      paths.push({ label: p, insert: p, kind: Array.isArray(x) ? 'child' : typeof x === 'object' && x !== null ? 'object' : 'field', detail: Array.isArray(x) ? `List of ${x.length}` : undefined });
      walk(x, p, depth + 1);
    }
  };
  if (!block) walk(c.data, '', 0);
  if (!block && !c.data) for (const f of c.fields) paths.push({ label: f, insert: f, kind: 'field' });
  if (c.cloud !== 'next') return done(w[1], paths);
  return done(w[1], [...paths, ...[...HBS.values()].filter((f) => f.flags.has('block') === block || (block && /^(if|each|with|unless)$/.test(f.name))).map((f): Suggestion => ({ label: f.name, insert: block ? `${f.name} }}{{/${f.name}}}` : `${f.name} `, kind: 'function', detail: f.group, doc: `${signature(f)}. ${f.does}`, back: block ? `}}{{/${f.name}}}`.length : 0 }))]);
}

/** Opens the list by itself after these. */
export const opensOn = (typed: string, before: string) => typed === '@' || (typed === '.' && /[\w\]]$/.test(before)) || (typed === '%' && before.endsWith('%')) || (typed === '{' && before.endsWith('{')) || (typed === '#' && before.endsWith('{{')) || ((typed === '"' || typed === "'") && /\(\s*$/.test(before)) || typed === '!' && before.endsWith('{');

/** The function whose name the caret is on, or whose brackets it stands in. */
export function functionAt(text: string, caret: number): Fn | null {
  const where = placeOf(text, caret);
  if (where.language === 'html') return null;
  const find = (name: string): Fn | null => {
    if (where.language === 'amp') return AMP.get(name.toLowerCase()) ?? null;
    if (where.language === 'hbs') return HBS.get(name) ?? null;
    if (SSJS.has(name)) return SSJS.get(name)!;
    const last = name.split('.').pop()!;
    return [...SSJS.values()].find((f) => f.name.split('.').pop() === last) ?? null;
  };
  const from = /[\w.$]*$/.exec(text.slice(where.from, caret))![0].length;
  const word = text.slice(caret - from, caret) + /^[\w.$]*/.exec(text.slice(caret, caret + 100))![0];
  const on = word ? find(word) : null;
  if (on) return on;
  // The brackets still open at the caret, the nearest first.
  const open: number[] = [];
  let quote = '';
  for (let i = where.from; i < caret; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') open.unshift(i);
    else if (ch === ')') open.shift();
  }
  for (const i of open) {
    const name = where.language === 'hbs' ? /^\s*([\w$]+)/.exec(text.slice(i + 1, i + 60))?.[1] : /([\w.]+)\s*$/.exec(text.slice(where.from, i))?.[1];
    const f = name ? find(name) : null;
    if (f) return f;
  }
  if (where.language === 'hbs') return find(/^[{#~\s]*([\w$]+)/.exec(text.slice(where.from, where.from + 60))?.[1] ?? '');
  return null;
}
