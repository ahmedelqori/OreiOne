// Reads the two languages written in {{ }}: Handlebars of Marketing Cloud Next, and Guide Template
// Language (GTL) of Marketing Cloud Engagement. They look alike, and differ in what a tag may say.
// It never throws: what's wrong is in `problems`.

import { parseExpr, type Expr, type Span, type SyntaxProblem } from './amp-parse';

export type Dialect = 'hbs' | 'gtl';
export type Value =
  | (Span & { t: 'lit'; value: string | number | boolean | null | undefined })
  /** `up` is how many ../ it starts with. `data` is @index and the like. */
  | (Span & { t: 'path'; text: string; up: number; data: boolean; parts: string[] })
  | (Span & { t: 'sub' } & Helper);
export interface Helper {
  name: string;
  nameAt: Span;
  params: Value[];
  hash: { key: string; keyAt: Span; value: Value }[];
}
export type Node =
  | (Span & { t: 'text' })
  | (Span & { t: 'comment' })
  /** {!$organization.Address}: what Marketing Cloud Next puts in by itself. */
  | (Span & { t: 'own'; name: string })
  | (Span & { t: 'value'; raw: boolean } & Helper)
  /** GTL: {{=Function()}} and {{@variable}}, in AMPscript. */
  | (Span & { t: 'amp'; expr: Expr | null; raw: boolean })
  | (Span & { t: 'partial'; name: string })
  | Block;
export type Block = Span &
  Helper & {
    t: 'block';
    /** Where its opening tag ends. */
    openTo: number;
    /** {{^x}}: shown when x is empty. */
    inverted: boolean;
    as: string[];
    body: Node[];
    other: Node[] | null;
    /** GTL: the condition of an if or unless, and the cases of a switch. */
    cond: Expr | null;
    cases: { cond: Expr | null; at: Span; body: Node[] }[];
    /** GTL: a tag with a dot, like .datasource, and what stands after its name. */
    dot: boolean;
    settings: string;
  };
/** Whether Marketing Cloud Next fills in this {!…} itself. The others are fields of the person. */
export const filledIn = (name: string) => /^\$(?:brand|link|form|page|organization)\b/.test(name);
export interface Template {
  body: Node[];
  problems: SyntaxProblem[];
}

const PATH = /^(?:\.\.\/)*(?:@?(?:[^\s(){}|=~"'[\]]|\[[^\]]*\])+|\.\.?)/;

interface Tag extends Span {
  /** What's written in the tag, without its braces, # and ~. */
  from2: number;
  to2: number;
  sign: string;
  raw: boolean;
}

export function parseStache(text: string, dialect: Dialect): Template {
  const problems: SyntaxProblem[] = [];
  const say = (at: Span, message: string, fix?: SyntaxProblem['fix']) => problems.push({ from: at.from, to: Math.max(at.to, at.from + 1), message, fix });

  interface Open {
    /** The block its closing tag closes, and the last one of its else ifs. */
    node: Block | null;
    now: Block | null;
    list: Node[];
  }
  const root: Open = { node: null, now: null, list: [] };
  const stack: Open[] = [root];
  const top = () => stack[stack.length - 1];
  /** Cuts the spaces after the tag before: {{x ~}}. */
  let cutNext = false;
  let at = 0;
  const addText = (from: number, to: number, cutEnd = false) => {
    let [a, b] = [from, to];
    if (cutNext) a += /^\s*/.exec(text.slice(a, b))![0].length;
    if (cutEnd) b -= /\s*$/.exec(text.slice(a, b))![0].length;
    cutNext = false;
    if (b > a) top().list.push({ t: 'text', from: a, to: b });
  };

  const values = (from: number, to: number): { params: Value[]; hash: Helper['hash']; as: string[] } => {
    const out = { params: [] as Value[], hash: [] as Helper['hash'], as: [] as string[] };
    let i = from;
    const read = (): Value | null => {
      const c = text[i];
      const start = i;
      if (c === '"' || c === "'") {
        const end = text.indexOf(c, i + 1);
        if (end < 0 || end >= to) {
          say({ from: i, to }, `This text starts with ${c} and is never closed.`);
          i = to;
          return { t: 'lit', value: text.slice(start + 1, to), from: start, to };
        }
        i = end + 1;
        return { t: 'lit', value: text.slice(start + 1, end), from: start, to: i };
      }
      if (/[“”‘’]/.test(c)) {
        const end = text.slice(i + 1, to).search(/[“”‘’"]/);
        i = end < 0 ? to : i + 2 + end;
        say({ from: start, to: i }, 'Curly quotes don’t work in code. Use straight ones.', end < 0 ? undefined : { label: 'Make the quotes straight', edits: [{ from: start, to: start + 1, text: '"' }, { from: i - 1, to: i, text: '"' }] });
        return { t: 'lit', value: text.slice(start + 1, i - 1), from: start, to: i };
      }
      if (c === '(') {
        let depth = 0;
        let j = i;
        for (; j < to; j++) {
          if (text[j] === '"' || text[j] === "'") {
            const q = text.indexOf(text[j], j + 1);
            j = q < 0 || q > to ? to : q;
          } else if (text[j] === '(') depth++;
          else if (text[j] === ')' && --depth === 0) break;
        }
        const closed = j < to;
        if (!closed) say({ from: i, to: i + 1 }, 'This ( is never closed.');
        const inside = helper(i + 1, Math.min(j, to));
        i = Math.min(j + 1, to);
        if (!inside) {
          say({ from: start, to: i }, 'There’s nothing between these brackets.');
          return null;
        }
        return { t: 'sub', ...inside, from: start, to: i };
      }
      const p = PATH.exec(text.slice(i, to));
      if (!p) {
        say({ from: i, to: i + 1 }, c === ')' ? 'There’s one ) too many here.' : `${c} can’t stand here.`);
        i++;
        return null;
      }
      i += p[0].length;
      return pathOf(p[0], start);
    };
    while (i < to) {
      if (/\s/.test(text[i])) {
        i++;
        continue;
      }
      const as = /^as\s*\|([^|]*)\|/.exec(text.slice(i, to));
      if (as && out.params.length) {
        out.as = as[1].trim().split(/\s+/).filter(Boolean);
        i += as[0].length;
        continue;
      }
      const key = /^([\w$.-]+)\s*=(?!=)\s*/.exec(text.slice(i, to));
      if (key) {
        const keyAt = { from: i, to: i + key[1].length };
        i += key[0].length;
        if (i >= to) {
          say(keyAt, `${key[1]}= has no value after it.`);
          break;
        }
        const v = read();
        if (v) out.hash.push({ key: key[1], keyAt, value: v });
        continue;
      }
      const v = read();
      if (v) out.params.push(v);
    }
    return out;
  };
  const pathOf = (raw: string, from: number): Value => {
    const to = from + raw.length;
    if (/^-?\d+(\.\d+)?$/.test(raw)) return { t: 'lit', value: Number(raw), from, to };
    if (raw === 'true' || raw === 'false') return { t: 'lit', value: raw === 'true', from, to };
    if (raw === 'null') return { t: 'lit', value: null, from, to };
    if (raw === 'undefined') return { t: 'lit', value: undefined, from, to };
    // A date without quotes, as in the documentation's own example.
    if (/^\d{4}-\d\d/.test(raw)) return { t: 'lit', value: raw, from, to };
    let s = raw;
    let up = 0;
    while (s.startsWith('../')) {
      up++;
      s = s.slice(3);
    }
    if (s === '..') {
      up++;
      s = '';
    }
    const data = s.startsWith('@');
    const parts = (s.replace(/^@/, '').match(/\[[^\]]*\]|[^.[\]/]+/g) ?? []).map((p) => (p[0] === '[' ? p.slice(1, -1).trim() : p));
    if (!data && (parts[0] === 'this' || s.startsWith('.'))) {
      if (parts[0] === 'this') parts.shift();
    }
    return { t: 'path', text: raw, up, data, parts, from, to };
  };
  const helper = (from: number, to: number): Helper | null => {
    const lead = /^\s*/.exec(text.slice(from, to))![0].length;
    const start = from + lead;
    const n = PATH.exec(text.slice(start, to));
    if (!n) {
      if (start < to && /["'(]/.test(text[start])) {
        const v = values(start, to);
        return { name: '', nameAt: { from: start, to: start }, params: v.params, hash: v.hash };
      }
      return null;
    }
    return { name: n[0], nameAt: { from: start, to: start + n[0].length }, ...pick(values(start + n[0].length, to)) };
  };
  const pick = (v: ReturnType<typeof values>) => ({ params: v.params, hash: v.hash, as: v.as });

  const cond = (from: number, to: number): Expr | null => (text.slice(from, to).trim() ? parseExpr(text, from, to, problems) : null);

  const open = (tag: Tag) => {
    const inside = text.slice(tag.from2, tag.to2);
    const start = tag.from2 + /^\s*/.exec(inside)![0].length;
    const n = /^[^\s(){}|"']+/.exec(text.slice(start, tag.to2));
    if (!n) {
      say(tag, 'This opens a block without saying which.');
      return;
    }
    const name = n[0];
    const after = start + name.length;
    const gtl = dialect === 'gtl';
    const logic = gtl && /^(if|unless|switch)$/.test(name);
    const got = logic || (gtl && name.startsWith('.')) ? { params: [], hash: [], as: [] } : values(after, tag.to2);
    const node: Block = { t: 'block', from: tag.from, to: tag.to, openTo: tag.to, name, nameAt: { from: start, to: after }, inverted: tag.sign === '^', params: got.params, hash: got.hash, as: got.as, body: [], other: null, cond: logic ? cond(after, tag.to2) : null, cases: [], dot: name.startsWith('.'), settings: text.slice(after, tag.to2).trim() };
    top().list.push(node);
    stack.push({ node, now: node, list: node.body });
  };
  const close = (tag: Tag) => {
    const name = text.slice(tag.from2, tag.to2).trim();
    const same = (n: string) => n === name || `.${name}` === n || (dialect === 'gtl' && (n.toLowerCase() === name.toLowerCase() || n.replace(/^(key|name|id|var):/, '').toLowerCase() === name.replace(/^(key|name|id|var):/, '').toLowerCase()));
    let i = stack.length - 1;
    while (i > 0 && !same(stack[i].node!.name)) i--;
    if (i === 0) {
      const last = top().node;
      say(tag, last ? `This closes ${name || 'nothing'}, but ${last.name} is open. ${last.name} needs {{/${last.name.replace(/^\./, '')}}}.` : `This closes ${name || 'a block'}, which was never opened.`, last && stack.length === 2 ? { label: `Write {{/${last.name.replace(/^\./, '')}}}`, edits: [{ from: tag.from2, to: tag.to2, text: last.name.replace(/^\./, '') }] } : undefined);
      // A wrong name still closes the block it's in, so the rest isn't reported too.
      if (last) stack.pop()!.node!.to = tag.to;
      return;
    }
    while (stack.length - 1 > i) {
      const n = stack.pop()!.node!;
      n.to = tag.from;
      say({ from: n.from, to: n.openTo }, `${n.name} is closed after ${name}, or never. What’s opened last has to be closed first, with {{/${n.name.replace(/^\./, '')}}}.`);
    }
    stack.pop()!.node!.to = tag.to;
  };
  const otherwise = (tag: Tag, rest: string, restFrom: number) => {
    const n = top().now;
    if (!n) {
      say(tag, 'This else isn’t inside a block.');
      return;
    }
    if (n.other) say(tag, 'This block already has an else.');
    n.other = [];
    top().list = n.other;
    const again = /^\s*(if|unless|each|with)\b/.exec(rest);
    if (again) {
      // {{else if x}} is a block inside the else, closed by the same {{/if}}.
      const start = restFrom + again[0].length;
      const inside = dialect === 'gtl' ? { params: [], hash: [], as: [] } : values(start, tag.to2);
      const node: Block = { t: 'block', from: tag.from, to: tag.to, openTo: tag.to, name: again[1], nameAt: { from: start - again[1].length, to: start }, inverted: false, params: inside.params, hash: inside.hash, as: inside.as, body: [], other: null, cond: dialect === 'gtl' ? cond(start, tag.to2) : null, cases: [], dot: false, settings: '' };
      n.other.push(node);
      top().now = node;
      top().list = node.body;
    } else if (rest.trim()) say({ from: restFrom, to: tag.to2 }, 'After else only if, unless, each or with can follow.');
  };

  const re = dialect === 'hbs' ? /\\?\{\{\{?|\{!\$?[A-Za-z][^{}\n]*\}/g : /\{\{\{?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const from = m.index;
    if (m[0][0] === '\\') {
      addText(at, from);
      at = from + 1;
      re.lastIndex = from + 3;
      continue;
    }
    if (m[0].startsWith('{!')) {
      addText(at, from);
      at = from + m[0].length;
      top().list.push({ t: 'own', name: m[0].slice(2, -1), from, to: at });
      continue;
    }
    const triple = m[0] === '{{{';
    let i = from + m[0].length;
    const cutBefore = text[i] === '~';
    if (cutBefore) i++;
    const comment = text.startsWith('!--', i) ? /--~?\}\}/g : text[i] === '!' ? /\}\}/g : null;
    if (comment) {
      comment.lastIndex = i;
      const end = comment.exec(text);
      addText(at, from, cutBefore);
      at = end ? end.index + end[0].length : text.length;
      if (!end) say({ from, to: from + 2 }, 'This comment is never closed.');
      top().list.push({ t: 'comment', from, to: at });
      cutNext = !!end && end[0].includes('~');
      if (standsAlone(from, at)) trimLine(from);
      re.lastIndex = at;
      continue;
    }
    // The end of the tag: }} outside of quotes.
    const want = triple ? '}}}' : '}}';
    let j = i;
    let quoteAt = '';
    for (; j < text.length; j++) {
      if (quoteAt) {
        if (text[j] === quoteAt) quoteAt = '';
      } else if (text[j] === '"' || text[j] === "'") quoteAt = text[j];
      else if (text.startsWith(want, j)) break;
      else if (text.startsWith('{{', j)) j = text.length;
    }
    if (j >= text.length) {
      const plain = text.indexOf('}}', i);
      const nextOpen = text.indexOf('{{', i);
      if (plain < 0 || (nextOpen >= 0 && nextOpen < plain)) {
        say({ from, to: i }, `This {{ is never closed. It needs ${want}.`);
        addText(at, i);
        at = i;
        re.lastIndex = i;
        continue;
      }
      if (triple && text[plain + 2] !== '}') say({ from, to: plain + 2 }, 'This opens with three braces and closes with two.', { label: 'Close with three', edits: [{ from: plain + 2, to: plain + 2, text: '}' }] });
      j = plain;
    }
    const to = Math.min(text.length, j + (text.startsWith(want, j) ? want.length : 2));
    const cutAfter = text[j - 1] === '~';
    addText(at, from, cutBefore);
    at = to;
    re.lastIndex = to;
    cutNext = cutAfter;
    let sign = '';
    if (!triple && /[#^/>&]/.test(text[i] ?? '')) sign = text[i++];
    const tag: Tag = { from, to, from2: i, to2: cutAfter ? j - 1 : j, sign, raw: triple || sign === '&' };
    if (sign === '#' && text[tag.from2] === '=' && dialect === 'gtl') tag.from2++;
    const inside = text.slice(tag.from2, tag.to2);
    const word = inside.trim();

    if (dialect === 'gtl' && !sign && /^=.*=$/s.test(word)) {
      say(tag, 'OreiOne doesn’t follow GTL with other signs than {{ and }}.');
      top().list.push({ t: 'comment', from, to });
      continue;
    }
    const alone = sign === '#' || sign === '/' || sign === '^' || sign === '>' || /^(\.?else\b|\.(when|option|meta|data|default)\b)/.test(word);
    if (alone && standsAlone(from, to)) trimLine(from);
    if (sign === '^' && !word) otherwise(tag, '', tag.to2);
    else if (sign === '#' || sign === '^' || (dialect === 'gtl' && /^\.(datasource|dataobject|slot|block|data|meta|default|region|section)\b/.test(word))) open(tag);
    else if (sign === '/') close(tag);
    else if (sign === '>') top().list.push({ t: 'partial', name: word, from, to });
    else if (/^else\b/.test(word) || (dialect === 'gtl' && /^\.else\b/.test(word))) {
      const skip = inside.indexOf('else') + 4;
      const n = top().node;
      if (n && dialect === 'gtl' && n.name === 'switch') {
        n.other = [];
        top().list = n.other;
      } else otherwise(tag, inside.slice(skip), tag.from2 + skip);
    } else if (dialect === 'gtl' && /^\.when\b/.test(word)) {
      const n = top().node;
      if (!n || n.name !== 'switch') say(tag, '.when only works inside {{#switch}}.');
      else {
        const c = { cond: cond(tag.from2 + inside.indexOf('.when') + 5, tag.to2), at: { from, to }, body: [] as Node[] };
        n.cases.push(c);
        top().list = c.body;
      }
    } else if (dialect === 'gtl' && /^\.option\b/.test(word)) top().list.push({ t: 'comment', from, to });
    else if (!word) say(tag, 'There’s nothing in this tag.');
    else if (dialect === 'gtl' && (word[0] === '=' || word[0] === '@')) {
      const skip = inside.indexOf(word[0]) + (word[0] === '=' ? 1 : 0);
      top().list.push({ t: 'amp', expr: cond(tag.from2 + skip, tag.to2), raw: tag.raw, from, to });
    } else {
      const h = helper(tag.from2, tag.to2);
      if (h) top().list.push({ t: 'value', raw: tag.raw, name: h.name, nameAt: h.nameAt, params: h.params, hash: h.hash, from, to });
    }
  }
  addText(at, text.length);
  while (stack.length > 1) {
    const n = stack.pop()!.node!;
    n.to = text.length;
    const shown = n.name.replace(/^\./, '');
    say({ from: n.from, to: n.openTo }, `${shown} is never closed. It needs {{/${shown}}}.`);
  }
  return { body: root.list, problems: problems.sort((a, b) => a.from - b.from) };

  /** A block tag alone on its line leaves no empty line behind. */
  function standsAlone(from: number, to: number): boolean {
    const before = text.slice(text.lastIndexOf('\n', from - 1) + 1, from);
    const after = /^[ \t]*(\r?\n|$)/.exec(text.slice(to));
    return !before.trim() && !!after;
  }
  function trimLine(from: number) {
    const last = top().list;
    const t = last[last.length - 1]?.t === 'comment' ? last[last.length - 2] : last[last.length - 1];
    if (t?.t === 'text' && t.to === from) t.to = Math.max(t.from, text.lastIndexOf('\n', from - 1) + 1);
    const after = /^[ \t]*(\r?\n|$)/.exec(text.slice(at))!;
    at += after[0].length;
  }
}

export function eachNode(body: Node[], visit: (n: Node, inside: Block[]) => void, inside: Block[] = []) {
  for (const n of body) {
    visit(n, inside);
    if (n.t !== 'block') continue;
    const now = [...inside, n];
    eachNode(n.body, visit, now);
    for (const c of n.cases) eachNode(c.body, visit, now);
    if (n.other) eachNode(n.other, visit, now);
  }
}
export function eachValue(h: Pick<Helper, 'params' | 'hash'>, visit: (v: Value) => void) {
  for (const v of [...h.params, ...h.hash.map((x) => x.value)]) {
    visit(v);
    if (v.t === 'sub') eachValue(v, visit);
  }
}
