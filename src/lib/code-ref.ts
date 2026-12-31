// What the Marketing Code page knows about each function of AMPscript, SSJS and Handlebars:
// its parameters, where it works, what it does, and its page in Salesforce's documentation.
// The tables are in code-ref-*.ts. scripts/code-ref.mjs refreshes them.

import { AMP_LINES } from './code-ref-amp';
import { HBS_LINES } from './code-ref-hbs';
import { SSJS_LINES } from './code-ref-ssjs';

/** The kind of a parameter: text, number, boolean, date, rows, a row, a variable to fill, an object, a list, or anything. */
export type ParamType = 's' | 'n' | 'b' | 'd' | 'r' | 'w' | 'v' | 'o' | 'l' | 'a';
export interface Param {
  name: string;
  type: ParamType;
  optional: boolean;
  /** Written as name=value (Handlebars). */
  named: boolean;
}
export type Language = 'amp' | 'hbs' | 'ssjs';
export interface Fn {
  language: Language;
  name: string;
  group: string;
  params: Param[];
  /** Parameters that repeat after the others, and how often at least. */
  repeat: Param[];
  repeatMin: 0 | 1;
  gives: string;
  /** write, call, stop, old, block; and page, email or sms when it works only there. */
  flags: ReadonlySet<string>;
  /** The release it came to Marketing Cloud Next in, "yes" when the documentation gives none, or "" when it isn't there. */
  next: string;
  page: string;
  does: string;
  example: string;
}

const readParam = (raw: string): Param => {
  const [, name, eq, type, opt] = /^(\w+)(=?):(\w)(\??)$/.exec(raw) ?? ['', raw, '', 'a', ''];
  return { name, type: type as ParamType, optional: !!opt, named: !!eq };
};

function readLines(language: Language, text: string): Map<string, Fn> {
  const out = new Map<string, Fn>();
  for (const line of text.trim().split('\n')) {
    const [name, group, params, gives, flags, next, page, does, ...example] = line.split('|');
    const more = /\(([^)]*)\)([+*])/.exec(params);
    const plain = (more ? params.slice(0, more.index) : params).trim();
    out.set(language === 'amp' ? name.toLowerCase() : name, {
      language,
      name,
      group,
      params: plain ? plain.split(' ').map(readParam) : [],
      repeat: more ? more[1].split(' ').map(readParam) : [],
      repeatMin: more?.[2] === '+' ? 1 : 0,
      gives,
      flags: new Set(flags ? flags.split(' ') : []),
      next,
      page,
      does,
      example: example.join('|'),
    });
  }
  return out;
}

export const AMP = readLines('amp', AMP_LINES);
export const HBS = readLines('hbs', HBS_LINES);
export const SSJS = readLines('ssjs', SSJS_LINES);

export const ampFn = (name: string): Fn | undefined => AMP.get(name.toLowerCase());

/** "Lookup(dataObject, returnColumn, searchColumn, searchValue, …)" */
export function signature(f: Fn): string {
  const one = (p: Param) => (p.optional ? `[${p.name}${p.named ? '=' : ''}]` : `${p.name}${p.named ? '=' : ''}`);
  const all = [...f.params.map(one), ...f.repeat.map(one), ...(f.repeat.length ? ['…'] : [])];
  if (f.language === 'hbs') return `{{${f.flags.has('block') ? '#' : ''}${[f.name, ...all].join(' ')}}}`;
  return `${f.name}(${all.join(', ')})`;
}

const DOCS = 'https://developer.salesforce.com/docs/marketing/';
const AMP_PLACES: [string, string][] = [['data-extension-', 'data-extension'], ['date-time-', 'date-time'], ['microsoft-dynamics-crm-', 'microsoft-dynamics-crm']];
/** The function's page in Salesforce's documentation. */
export function docUrl(f: Fn): string {
  if (f.language === 'ssjs') return `${DOCS}marketing-cloud/guide/ssjs_serverSideJavaScript.html`;
  const at = AMP_PLACES.find(([start]) => f.page.startsWith(start))?.[1] ?? f.page.split('-')[0];
  return f.language === 'amp' ? `${DOCS}marketing-cloud-ampscript/references/mc-ampscript-${at}/mc-ampscript-reference-${f.page}.html` : `${DOCS}handlebars-for-marketing-cloud-next/references/mcn-handlebars-${at}-references/mcn-handlebars-reference-${f.page}.html`;
}

/** What's wrong with how many values a call has, or null. Only for calls with values in order. */
export function countProblem(f: Fn, count: number): string | null {
  const plain = f.params.filter((p) => !p.named);
  const least = plain.filter((p) => !p.optional).length;
  const k = f.repeat.length;
  const values = (n: number) => `${n} ${n === 1 ? 'value' : 'values'}`;
  if (count < least + k * f.repeatMin) return `${f.name} needs ${k || plain.some((p) => p.optional) ? 'at least ' : ''}${values(least + k * f.repeatMin)}, and this has ${count}.`;
  if (!k) return count > plain.length ? `${f.name} takes ${plain.length ? `${plain.some((p) => p.optional) ? 'at most ' : ''}${values(plain.length)}` : 'no values'}, and this has ${count}.` : null;
  if (k > 1 && count > plain.length && (count - plain.length) % k) return `${f.name} ends with ${k === 2 ? 'pairs' : `groups of ${k}`} (${f.repeat.map((p) => p.name).join(', ')}), and here one of them isn’t whole.`;
  return null;
}

/** The nearest known name to one that was mistyped, or null. */
export function nearest(name: string, names: Iterable<string>): string | null {
  const a = name.toLowerCase();
  let best: string | null = null;
  let least = Math.max(1, Math.floor(a.length / 4)) + 1;
  for (const n of names) {
    const b = n.toLowerCase();
    if (Math.abs(a.length - b.length) >= least) continue;
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    let above = row;
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? above[j - 2] + 1 : Infinity);
      above = row;
      row = next;
    }
    if (row[b.length] < least) {
      least = row[b.length];
      best = n;
    }
  }
  return best;
}
