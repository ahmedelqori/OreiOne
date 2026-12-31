// Reads a Marketing Cloud document (HTML with AMPscript in it) into pieces, and its AMPscript
// into statements. IF and FOR go across blocks, so the whole document is one program, and the
// HTML between blocks is a statement of it. It never throws: what's wrong is in `problems`.

export interface Span {
  from: number;
  to: number;
}
export interface Edit extends Span {
  text: string;
}
export interface SyntaxProblem extends Span {
  message: string;
  fix?: { label: string; edits: Edit[] };
}

// ---------------------------------------------------------------------------
// Pieces of a document
// ---------------------------------------------------------------------------

export type Piece = Span & ({ kind: 'html' } | { kind: 'block'; codeFrom: number; codeTo: number } | { kind: 'inline'; codeFrom: number; codeTo: number } | { kind: 'personal'; name: string } | { kind: 'ssjs'; codeFrom: number; codeTo: number });

const OPEN = /%%\[|%%=|%%([A-Za-z_][\w .-]{0,100}?)%%|<script\b([^>]*)>/gi;

/**
 * Where a block or an inline piece ends, and where another one starts before that. What's inside a
 * text or a comment doesn't count, as long as the text is closed.
 */
function closeOf(text: string, from: number, mark: string): { end: number; opens: number } {
  let i = from;
  let opens = -1;
  const plain = text.indexOf(mark, from);
  const done = (end: number) => ({ end, opens });
  if (plain < 0) return done(-1);
  while (i < text.length) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) return done(plain);
      i = end + 2;
    } else if (c === '"' || c === "'") {
      const end = text.indexOf(c, i + 1);
      const at = text.indexOf(mark, i + 1);
      // A text that holds the mark: believe it only when both are on one line.
      if (end < 0 || (at >= 0 && at < end && text.slice(at, end).includes('\n'))) return done(at < 0 ? plain : at);
      i = end + 1;
    } else if (text.startsWith(mark, i)) return done(i);
    else {
      if (opens < 0 && c === '%' && (text.startsWith('%%[', i) || (mark === '=%%' && text.startsWith('%%=', i)))) opens = i;
      i++;
    }
  }
  return done(plain);
}

export function pieces(text: string, problems: SyntaxProblem[] = []): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  const html = (to: number) => {
    if (to > at) out.push({ kind: 'html', from: at, to });
  };
  const re = new RegExp(OPEN);
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const from = m.index;
    const inside = from + m[0].length;
    if (m[0] === '%%[' || m[0] === '%%=') {
      const mark = m[0] === '%%[' ? ']%%' : '=%%';
      const { end, opens: next } = closeOf(text, inside, mark);
      html(from);
      const swallowed = end >= 0 && next >= 0;
      if (end < 0 || swallowed) {
        // An open piece ends where the next one starts, so one mistake isn't reported all the way down.
        const line = text.indexOf('\n', inside);
        const stop = m[0] === '%%=' ? Math.min(line < 0 ? text.length : line, swallowed ? next : text.length) : swallowed ? next : text.length;
        const add = { label: `Add ${mark}`, edits: [{ from: stop, to: stop, text: mark }] };
        problems.push({ from, to: inside, message: m[0] === '%%[' ? 'This block is never closed. It needs ]%% at its end.' : 'This is never closed. It needs =%% at its end.', fix: swallowed && m[0] === '%%[' ? add : undefined });
        out.push({ kind: m[0] === '%%[' ? 'block' : 'inline', from, to: stop, codeFrom: inside, codeTo: stop });
        at = stop;
      } else {
        out.push({ kind: m[0] === '%%[' ? 'block' : 'inline', from, to: end + 3, codeFrom: inside, codeTo: end });
        at = end + 3;
      }
      re.lastIndex = Math.max(at, inside);
    } else if (m[1] !== undefined) {
      html(from);
      out.push({ kind: 'personal', from, to: inside, name: m[1].trim() });
      at = inside;
    } else {
      if (!/runat\s*=\s*["']?server/i.test(m[2] ?? '')) continue;
      const close = /<\/script\s*>/i.exec(text.slice(inside));
      const end = close ? inside + close.index : text.length;
      if (!close) problems.push({ from, to: inside, message: 'This script is never closed. It needs </script> at its end.' });
      html(from);
      const to = close ? end + close[0].length : end;
      out.push({ kind: /language\s*=\s*["']?ampscript/i.test(m[2] ?? '') ? 'block' : 'ssjs', from, to, codeFrom: inside, codeTo: end });
      at = to;
      re.lastIndex = to;
    }
  }
  html(text.length);
  // "]%%" with no start.
  for (const p of out) {
    if (p.kind !== 'html') continue;
    const lone = text.slice(p.from, p.to).indexOf(']%%');
    if (lone >= 0) problems.push({ from: p.from + lone, to: p.from + lone + 3, message: 'This ]%% closes a block that was never opened with %%[.' });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

export interface Token extends Span {
  /** A word, a [field in brackets], a variable, a number, a text, a sign, or the HTML between blocks. */
  kind: 'word' | 'field' | 'var' | 'num' | 'str' | 'sign' | 'html' | 'inline' | 'personal' | 'ssjs' | 'end';
  text: string;
}

const QUOTES: Record<string, string> = { '“': '”', '”': '”', '„': '”', '‘': '’', '’': '’' };

/** `dotted` also takes a.b as one word, as Guide Template Language does. */
export function words(text: string, from: number, to: number, problems: SyntaxProblem[], dotted = false): Token[] {
  const out: Token[] = [];
  let i = from;
  const add = (kind: Token['kind'], end: number, value = text.slice(i, end)) => {
    out.push({ kind, from: i, to: end, text: value });
    i = end;
  };
  while (i < to) {
    const c = text[i];
    const rest = text.slice(i, Math.min(to, i + 200));
    const space = /^\s+/.exec(rest);
    if (space) {
      i += space[0].length;
      continue;
    }
    if (c === '\u200b' || c === '\ufeff') {
      i++;
      continue;
    }
    if (rest.startsWith('/*')) {
      const end = text.indexOf('*/', i + 2);
      if (end < 0 || end + 2 > to) {
        problems.push({ from: i, to: i + 2, message: 'This comment is never closed. It needs */ at its end.' });
        i = to;
      } else i = end + 2;
      continue;
    }
    if (rest.startsWith('//')) {
      const line = text.indexOf('\n', i);
      const end = line < 0 || line > to ? to : line;
      problems.push({ from: i, to: end, message: 'AMPscript has no // comments. Write /* … */.', fix: { label: 'Make it a /* */ comment', edits: [{ from: i, to: i + 2, text: '/*' }, { from: end, to: end, text: ' */' }] } });
      i = end;
      continue;
    }
    if (rest.startsWith('<!--')) {
      const close = text.indexOf('-->', i);
      const end = close < 0 || close > to ? to : close + 3;
      problems.push({ from: i, to: end, message: 'An HTML comment doesn’t work inside AMPscript. Write /* … */.' });
      i = end;
      continue;
    }
    if (c === '"' || c === "'") {
      const end = text.indexOf(c, i + 1);
      if (end < 0 || end >= to) {
        const line = text.indexOf('\n', i);
        problems.push({ from: i, to: Math.min(line < 0 ? to : line, to), message: `This text starts with ${c} and is never closed.` });
        add('str', Math.min(line < 0 ? to : line, to), text.slice(i + 1, Math.min(line < 0 ? to : line, to)));
      } else add('str', end + 1, text.slice(i + 1, end));
      continue;
    }
    if (QUOTES[c]) {
      const line = text.indexOf('\n', i);
      const stop = Math.min(line < 0 ? to : line, to);
      const end = [...text.slice(i + 1, stop)].findIndex((x) => QUOTES[x] || x === '"');
      const last = end < 0 ? stop : i + 1 + end;
      const inside = text.slice(i + 1, last);
      const mark = inside.includes('"') ? "'" : '"';
      problems.push({ from: i, to: Math.min(last + 1, stop), message: 'Curly quotes don’t work in code. Use straight ones.', fix: end < 0 ? undefined : { label: 'Make the quotes straight', edits: [{ from: i, to: i + 1, text: mark }, { from: last, to: last + 1, text: mark }] } });
      add('str', Math.min(last + 1, stop), inside);
      continue;
    }
    if (c === '[') {
      const end = text.indexOf(']', i);
      if (end > 0 && end < to && !text.slice(i, end).includes('\n')) {
        add('field', end + 1, text.slice(i + 1, end).trim());
        continue;
      }
    }
    // A personalization string between its own %% also works as a value.
    const f = /^%%([\w .-]+?)%%/.exec(rest);
    if (f && i + f[0].length <= to) {
      add('field', i + f[0].length, f[1].trim());
      continue;
    }
    const v = /^@@?[\w$]*/.exec(rest);
    if (v) {
      add('var', i + v[0].length);
      continue;
    }
    const n = /^\d+(\.\d+)?(?![\w])|^\.\d+/.exec(rest);
    if (n) {
      add('num', i + n[0].length);
      continue;
    }
    const w = (dotted ? /^[\p{L}_\d$.][\p{L}\w$.]*/u : /^[\p{L}_\d][\p{L}\w]*/u).exec(rest);
    if (w) {
      add('word', i + w[0].length);
      continue;
    }
    const s = /^(==|!=|>=|<=|<>|&&|\|\||=>|=<|.)/u.exec(rest)!;
    add('sign', i + s[0].length);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------

export interface Call extends Span {
  t: 'call';
  name: string;
  /** Where the name is. */
  at: Span;
  args: Expr[];
  /** Msg(0).Noun(0): what comes after the dot. */
  part?: { name: string; args: Expr[] };
}
export type Expr =
  | (Span & { t: 'text'; value: string })
  | (Span & { t: 'num'; value: string })
  | (Span & { t: 'bool'; value: boolean })
  | (Span & { t: 'none' })
  | (Span & { t: 'var'; name: string })
  | (Span & { t: 'field'; name: string })
  | (Span & { t: 'not'; of: Expr })
  | (Span & { t: 'op'; op: string; left: Expr; right: Expr; opAt: Span })
  | Call;

export type Stmt =
  | (Span & { t: 'html' })
  | (Span & { t: 'ssjs'; codeFrom: number; codeTo: number })
  | (Span & { t: 'personal'; name: string })
  | (Span & { t: 'inline'; expr: Expr | null })
  | (Span & { t: 'var'; names: (Span & { name: string })[] })
  | (Span & { t: 'set'; name: string; nameAt: Span; value: Expr })
  | (Span & { t: 'run'; expr: Expr })
  | (Span & { t: 'if'; branches: { cond: Expr | null; at: Span; body: Stmt[] }[]; other: Stmt[] | null })
  | (Span & { t: 'for'; name: string; start: Expr; end: Expr; down: boolean; body: Stmt[] });

export interface Program {
  body: Stmt[];
  pieces: Piece[];
  problems: SyntaxProblem[];
}

const START = new Set(['set', 'var', 'if', 'elseif', 'else', 'endif', 'for', 'next']);
const COMPARE = new Set(['==', '!=', '>', '<', '>=', '<=']);
/** Signs people know from other languages, and AMPscript's own. */
const WRONG: Record<string, string> = { '=': '==', '<>': '!=', '&&': 'and', '||': 'or', '=>': '>=', '=<': '<=' };

export function parseAmp(text: string): Program {
  const problems: SyntaxProblem[] = [];
  const parts = pieces(text, problems);
  const toks: Token[] = [];
  for (const p of parts) {
    if (p.kind === 'block') toks.push(...words(text, p.codeFrom, p.codeTo, problems));
    else toks.push({ kind: p.kind === 'ssjs' ? 'ssjs' : p.kind === 'html' ? 'html' : p.kind, from: p.from, to: p.to, text: p.kind === 'personal' ? p.name : '' });
  }
  toks.push({ kind: 'end', from: text.length, to: text.length, text: '' });
  const inlineOf = new Map(parts.filter((p) => p.kind === 'inline').map((p) => [p.from, p as Extract<Piece, { kind: 'inline' }>]));
  const scriptOf = new Map(parts.filter((p) => p.kind === 'ssjs').map((p) => [p.from, p as Extract<Piece, { kind: 'ssjs' }>]));

  const p = new Reader(text, toks, problems);
  const body: Stmt[] = [];
  /** ELSE and IF on one line, written apart: the usual reason an ENDIF is missing. */
  let elseIf: Span | null = null;

  const block = (stop: (w: string) => boolean): Stmt[] => {
    const out: Stmt[] = [];
    for (;;) {
      const t = p.peek();
      if (t.kind === 'end') return out;
      const w = t.kind === 'word' ? t.text.toLowerCase() : '';
      if (w && stop(w)) return out;
      const s = statement(t, w);
      if (s) out.push(s);
    }
  };

  const statement = (t: Token, w: string): Stmt | null => {
    if (t.kind === 'html') {
      p.next();
      return { t: 'html', from: t.from, to: t.to };
    }
    if (t.kind === 'ssjs') {
      p.next();
      const s = scriptOf.get(t.from)!;
      return { t: 'ssjs', from: t.from, to: t.to, codeFrom: s.codeFrom, codeTo: s.codeTo };
    }
    if (t.kind === 'personal') {
      p.next();
      return { t: 'personal', from: t.from, to: t.to, name: t.text };
    }
    if (t.kind === 'inline') {
      p.next();
      const s = inlineOf.get(t.from)!;
      const inner = new Reader(text, [...words(text, s.codeFrom, s.codeTo, problems), { kind: 'end', from: s.codeTo, to: s.codeTo, text: '' }], problems);
      if (inner.peek().kind === 'end') {
        problems.push({ from: t.from, to: t.to, message: 'There’s nothing between %%= and =%%.' });
        return { t: 'inline', from: t.from, to: t.to, expr: null };
      }
      const first = inner.peek();
      if (first.kind === 'word' && ['set', 'var', 'if', 'for'].includes(first.text.toLowerCase())) {
        problems.push({ from: first.from, to: first.to, message: `${first.text.toUpperCase()} only works in a block, %%[ … ]%%. Between %%= and =%% there’s room for one function.` });
        return { t: 'inline', from: t.from, to: t.to, expr: null };
      }
      const expr = inner.expr();
      const left = inner.peek();
      if (left.kind !== 'end') inner.fail(left, left.text === ')' ? 'There’s one ) too many here.' : 'Only one function fits between %%= and =%%. Use Concat to put values together.');
      if (expr && expr.t === 'var') problems.push({ from: expr.from, to: expr.to, message: 'A variable alone isn’t written out here. Use v().', fix: { label: `Write v(${expr.name})`, edits: [{ from: expr.from, to: expr.to, text: `v(${expr.name})` }] } });
      return { t: 'inline', from: t.from, to: t.to, expr };
    }
    if (w === 'var') {
      p.next();
      const names: (Span & { name: string })[] = [];
      while (p.peek().kind === 'var') {
        const v = p.next();
        names.push({ name: v.text, from: v.from, to: v.to });
        if (p.peek().text === ',' && p.peek().kind === 'sign') p.next();
        else if (p.peek().kind === 'var' && !text.slice(v.to, p.peek().from).includes('\n')) problems.push({ from: v.to, to: p.peek().from, message: 'There’s no comma between these two variables.', fix: { label: 'Add a comma', edits: [{ from: v.to, to: v.to, text: ',' }] } });
        else break;
      }
      if (!names.length) p.fail(t, 'VAR needs a name after it, like @name.');
      return { t: 'var', from: t.from, to: p.last, names };
    }
    if (w === 'set' || t.kind === 'var') {
      if (w === 'set') p.next();
      const v = p.peek();
      if (v.kind !== 'var') {
        p.fail(v.kind === 'end' ? t : v, 'SET needs a variable, like SET @name = "Anna".', v.kind === 'word' && p.peek(1).text === '=' ? { label: `Write @${v.text}`, edits: [{ from: v.from, to: v.from, text: '@' }] } : undefined);
        p.skip();
        return null;
      }
      p.next();
      if (w !== 'set') problems.push({ from: v.from, to: v.to, message: p.peek().text === '=' ? 'A value is given with SET.' : 'A variable alone does nothing here.', fix: p.peek().text === '=' ? { label: 'Add SET', edits: [{ from: v.from, to: v.from, text: 'SET ' }] } : undefined });
      const eq = p.peek();
      if (eq.text === '=' || eq.text === '==') {
        p.next();
        if (eq.text === '==') problems.push({ from: eq.from, to: eq.to, message: 'SET takes one =. Two compare.', fix: { label: 'Use one =', edits: [{ from: eq.from, to: eq.to, text: '=' }] } });
      } else {
        if (w === 'set') p.fail(v, `SET ${v.text} needs an = and a value.`);
        p.skip();
        return null;
      }
      const value = p.expr();
      p.loose();
      return { t: 'set', from: t.from, to: p.last, name: v.text, nameAt: v, value: value ?? { t: 'none', from: eq.to, to: eq.to } };
    }
    if (w === 'if') {
      p.next();
      const branches: { cond: Expr | null; at: Span; body: Stmt[] }[] = [];
      let other: Stmt[] | null = null;
      const cond = (): Expr | null => {
        const c = p.expr();
        const th = p.peek();
        if (th.kind === 'word' && th.text.toLowerCase() === 'then') p.next();
        else if (c) {
          const odd = th.kind === 'sign' || th.kind === 'str' || th.kind === 'num';
          p.fail({ ...th, from: p.last - 1, to: p.last }, 'This IF has no THEN.', odd ? undefined : { label: 'Add THEN', edits: [{ from: p.last, to: p.last, text: ' THEN' }] });
          if (odd) p.skip('then');
        }
        return c;
      };
      const start = { from: t.from, to: t.to };
      let at: Span = start;
      let c = cond();
      for (;;) {
        const inside = block((x) => x === 'elseif' || x === 'else' || x === 'endif' || x === 'next');
        if (other) other.push(...inside);
        else branches.push({ cond: c, at, body: inside });
        const e = p.peek();
        const x = e.kind === 'word' ? e.text.toLowerCase() : '';
        if (x === 'elseif' && !other) {
          p.next();
          at = { from: e.from, to: e.to };
          c = cond();
          continue;
        }
        if (x === 'else' && !other) {
          p.next();
          const f = p.peek();
          if (f.kind === 'word' && f.text.toLowerCase() === 'if' && !text.slice(e.to, f.from).includes('\n')) elseIf ??= { from: e.from, to: f.to };
          other = [];
          continue;
        }
        if (x === 'endif') {
          p.next();
          return { t: 'if', from: t.from, to: p.last, branches, other };
        }
        if (x === 'else' || x === 'elseif') {
          p.fail(e, `This ${e.text.toUpperCase()} comes after ELSE, so it never runs.`);
          p.next();
          if (x === 'elseif') cond();
          continue;
        }
        const split = elseIf;
        elseIf = null;
        if (split) problems.push({ ...split, message: 'Write ELSEIF as one word. ELSE IF starts another IF, which needs an ENDIF of its own.', fix: { label: 'Write ELSEIF', edits: [{ ...split, text: 'ELSEIF' }] } });
        else problems.push({ ...start, message: x === 'next' ? 'This IF isn’t closed before the NEXT of its loop. It needs an ENDIF.' : 'This IF is never closed. It needs an ENDIF.' });
        return { t: 'if', from: t.from, to: p.last, branches, other };
      }
    }
    if (w === 'for') {
      p.next();
      const v = p.peek();
      const at = { from: t.from, to: t.to };
      if (v.kind !== 'var') p.fail(v, 'FOR needs a variable, like FOR @i = 1 TO 10 DO.');
      else p.next();
      if (p.peek().text === '=') p.next();
      else p.fail(p.peek(), 'FOR is written FOR @i = 1 TO 10 DO.');
      const start = p.expr() ?? { t: 'none' as const, ...at };
      const to = p.peek();
      let down = false;
      if (to.kind === 'word' && /^(to|downto)$/i.test(to.text)) {
        down = to.text.toLowerCase() === 'downto';
        p.next();
      } else p.fail(to, 'FOR needs TO or DOWNTO here, like FOR @i = 1 TO 10 DO.');
      const end = p.expr() ?? { t: 'none' as const, ...at };
      const d = p.peek();
      if (d.kind === 'word' && d.text.toLowerCase() === 'do') p.next();
      else p.fail({ ...d, from: p.last - 1, to: p.last }, 'This FOR has no DO.', { label: 'Add DO', edits: [{ from: p.last, to: p.last, text: ' DO' }] });
      const inside = block((x) => x === 'next' || x === 'endif' || x === 'else' || x === 'elseif');
      const e = p.peek();
      if (e.kind === 'word' && e.text.toLowerCase() === 'next') {
        p.next();
        const nv = p.peek();
        if (nv.kind === 'var') {
          p.next();
          if (v.kind === 'var' && nv.text.toLowerCase() !== v.text.toLowerCase()) problems.push({ from: nv.from, to: nv.to, message: `This closes the loop of ${v.text}, not of ${nv.text}.`, fix: { label: `Write ${v.text}`, edits: [{ from: nv.from, to: nv.to, text: v.text }] } });
        }
      } else problems.push({ ...at, message: 'This FOR is never closed. It needs a NEXT.' });
      return { t: 'for', from: t.from, to: p.last, name: v.kind === 'var' ? v.text : '@?', start, end, down, body: inside };
    }
    if (w === 'endif' || w === 'next' || w === 'else' || w === 'elseif') {
      p.next();
      p.fail(t, w === 'next' ? 'This NEXT has no FOR before it.' : `This ${t.text.toUpperCase()} has no IF before it.`);
      if (w === 'next' && p.peek().kind === 'var') p.next();
      if (w === 'elseif') p.skip('then');
      return null;
    }
    if (t.kind === 'word' && p.peek(1).text === '(') {
      const expr = p.expr();
      p.loose();
      return expr ? { t: 'run', from: t.from, to: p.last, expr } : null;
    }
    if (t.kind === 'sign' && t.text === ';') {
      p.next();
      problems.push({ from: t.from, to: t.to, message: 'AMPscript has no semicolons.', fix: { label: 'Take it out', edits: [{ from: t.from, to: t.to, text: '' }] } });
      return null;
    }
    p.next();
    p.fail(t, t.kind === 'word' && /^then$|^do$|^to$/i.test(t.text) ? `This ${t.text.toUpperCase()} has nothing before it.` : 'AMPscript can’t read this.');
    p.skip();
    return null;
  };

  for (;;) {
    body.push(...block(() => false));
    if (p.peek().kind === 'end') break;
  }
  const seen = new Set<string>();
  const once = problems.filter((x) => !seen.has(`${x.from} ${x.message}`) && seen.add(`${x.from} ${x.message}`));
  return { body, pieces: parts, problems: once.sort((a, b) => a.from - b.from) };
}

class Reader {
  private i = 0;
  /** The end of what was read last. */
  last = 0;
  private failedAt = -1;
  constructor(
    private text: string,
    private toks: Token[],
    private problems: SyntaxProblem[],
  ) {}
  peek(n = 0): Token {
    return this.toks[Math.min(this.i + n, this.toks.length - 1)];
  }
  next(): Token {
    const t = this.peek();
    if (t.kind !== 'end') this.i++;
    this.last = t.to;
    return t;
  }
  /** Says what's wrong, once for each place. */
  fail(at: Span, message: string, fix?: SyntaxProblem['fix']) {
    if (this.failedAt === at.from) return;
    this.failedAt = at.from;
    this.problems.push({ from: at.from, to: Math.max(at.to, at.from + 1), message, fix });
  }
  /** Goes on at the next statement after something it can't read. */
  skip(also?: string) {
    let depth = 0;
    for (;;) {
      const t = this.peek();
      if (t.kind === 'end' || t.kind === 'html' || t.kind === 'inline' || t.kind === 'personal' || t.kind === 'ssjs') return;
      if (t.kind === 'word' && depth <= 0) {
        const w = t.text.toLowerCase();
        if (w === also) {
          this.next();
          return;
        }
        if (START.has(w)) return;
      }
      if (t.text === '(' && t.kind === 'sign') depth++;
      if (t.text === ')' && t.kind === 'sign') depth--;
      this.next();
    }
  }
  /** After a value: what can't follow it. */
  loose() {
    const t = this.peek();
    if (t.kind === 'sign' && t.text === ';') return;
    if (t.kind === 'sign' || t.kind === 'num' || t.kind === 'str') {
      const plus = t.text === '+' || t.text === '-' || t.text === '*' || t.text === '/' || t.text === '&';
      this.fail(t, plus && t.kind === 'sign' ? `AMPscript can’t work with ${t.text}. Use ${t.text === '+' || t.text === '&' ? 'Add for numbers and Concat for text' : t.text === '-' ? 'Subtract' : t.text === '*' ? 'Multiply' : 'Divide'}.` : t.text === ')' ? 'There’s one ) too many here.' : 'AMPscript can’t read what comes after this value.');
      this.skip();
    }
  }
  expr(): Expr | null {
    return this.either();
  }
  private word(w: string): boolean {
    const t = this.peek();
    return t.kind === 'word' && t.text.toLowerCase() === w;
  }
  private wrong(sign: string): Token | null {
    const t = this.peek();
    if (t.kind !== 'sign' || t.text !== sign) return null;
    this.next();
    this.problems.push({ from: t.from, to: t.to, message: `AMPscript writes ${WRONG[sign]} here, not ${sign}.`, fix: { label: `Write ${WRONG[sign]}`, edits: [{ from: t.from, to: t.to, text: WRONG[sign] }] } });
    return t;
  }
  private either(): Expr | null {
    let left = this.both();
    for (;;) {
      const at = this.peek();
      if (this.word('or')) this.next();
      else if (!this.wrong('||')) return left;
      const right = this.both();
      if (!left || !right) return left ?? right;
      left = { t: 'op', op: 'or', left, right, opAt: at, from: left.from, to: right.to };
    }
  }
  private both(): Expr | null {
    let left = this.not();
    for (;;) {
      const at = this.peek();
      if (this.word('and')) this.next();
      else if (!this.wrong('&&')) return left;
      const right = this.not();
      if (!left || !right) return left ?? right;
      left = { t: 'op', op: 'and', left, right, opAt: at, from: left.from, to: right.to };
    }
  }
  private not(): Expr | null {
    const t = this.peek();
    if (this.word('not') || (t.kind === 'sign' && t.text === '!')) {
      this.next();
      if (t.text === '!') this.problems.push({ from: t.from, to: t.to, message: 'AMPscript writes NOT here, not !.', fix: { label: 'Write not', edits: [{ from: t.from, to: t.to, text: 'not ' }] } });
      const of = this.not();
      return of && { t: 'not', of, from: t.from, to: of.to };
    }
    return this.compare();
  }
  private compare(): Expr | null {
    const left = this.value();
    const t = this.peek();
    if (t.kind !== 'sign') return left;
    let op = t.text;
    if (COMPARE.has(op)) this.next();
    else if (WRONG[op] && op !== '&&' && op !== '||') {
      this.wrong(op);
      op = WRONG[op];
    } else return left;
    const right = this.value();
    if (!left || !right) return left ?? right;
    return { t: 'op', op, left, right, opAt: { from: t.from, to: t.to }, from: left.from, to: right.to };
  }
  private value(): Expr | null {
    const t = this.peek();
    switch (t.kind) {
      case 'str':
        this.next();
        return { t: 'text', value: t.text, from: t.from, to: t.to };
      case 'num':
        this.next();
        return { t: 'num', value: t.text, from: t.from, to: t.to };
      case 'var':
        this.next();
        return { t: 'var', name: t.text, from: t.from, to: t.to };
      case 'field':
        this.next();
        return { t: 'field', name: t.text, from: t.from, to: t.to };
      case 'sign': {
        if (t.text === '-' && this.peek(1).kind === 'num') {
          this.next();
          const n = this.next();
          return { t: 'num', value: `-${n.text}`, from: t.from, to: n.to };
        }
        if (t.text === '(') {
          this.next();
          const inside = this.expr();
          if (this.peek().text === ')' && this.peek().kind === 'sign') this.next();
          else this.fail(t, 'This ( is never closed.');
          return inside && { ...inside, from: t.from, to: this.last };
        }
        break;
      }
      case 'word': {
        const w = t.text.toLowerCase();
        if (this.peek(1).text === '(' && this.peek(1).kind === 'sign') return this.call();
        if (w === 'true' || w === 'false') {
          this.next();
          return { t: 'bool', value: w === 'true', from: t.from, to: t.to };
        }
        if (START.has(w) || w === 'then' || w === 'do' || w === 'and' || w === 'or') break;
        this.next();
        return { t: 'field', name: t.text, from: t.from, to: t.to };
      }
    }
    this.fail(t.kind === 'end' || t.kind === 'html' ? { from: Math.max(0, this.last - 1), to: this.last } : t, 'A value is missing here.');
    return null;
  }
  private args(): { args: Expr[]; to: number } {
    const open = this.next();
    const args: Expr[] = [];
    for (;;) {
      const t = this.peek();
      if (t.kind === 'sign' && t.text === ')') {
        // FormatDate(@d, "S", ) counts its empty last value.
        if (args.length && this.text.slice(open.to, t.from).trimEnd().endsWith(',')) args.push({ t: 'none', from: t.from, to: t.from });
        this.next();
        return { args, to: t.to };
      }
      if (t.kind === 'sign' && t.text === ',') {
        args.push({ t: 'none', from: t.from, to: t.from });
        this.next();
        continue;
      }
      if (t.kind === 'end' || t.kind === 'html' || t.kind === 'inline' || (t.kind === 'word' && START.has(t.text.toLowerCase()) && this.peek(1).text !== '(')) {
        this.fail(open, 'This ( is never closed.');
        return { args, to: this.last };
      }
      const e = this.expr();
      if (e) args.push(e);
      const n = this.peek();
      if (n.kind === 'sign' && n.text === ',') {
        this.next();
        if (this.peek().text === ')' && this.peek().kind === 'sign') args.push({ t: 'none', from: n.to, to: n.to });
        else continue;
      }
      if (this.peek().kind === 'sign' && this.peek().text === ')') {
        const c = this.next();
        return { args, to: c.to };
      }
      const odd = this.peek();
      if (['str', 'num', 'var', 'field'].includes(odd.kind) || (odd.kind === 'word' && !START.has(odd.text.toLowerCase()) && odd.text.toLowerCase() !== 'then')) {
        this.fail(odd, 'There’s no comma before this value.', { label: 'Add a comma', edits: [{ from: this.last, to: this.last, text: ',' }] });
        continue;
      }
      if (odd.kind === 'sign' && /^[+*/&-]$/.test(odd.text)) {
        this.loose();
        return { args, to: this.last };
      }
      this.fail(open, 'This ( is never closed.');
      if (odd.kind === 'sign') this.next();
      return { args, to: this.last };
    }
  }
  private call(): Call {
    const n = this.next();
    const { args, to } = this.args();
    const out: Call = { t: 'call', name: n.text, at: { from: n.from, to: n.to }, args, from: n.from, to };
    if (this.peek().text === '.' && this.peek(1).kind === 'word') {
      this.next();
      const part = this.next();
      const more = this.peek().text === '(' && this.peek().kind === 'sign' ? this.args().args : [];
      out.part = { name: part.text, args: more };
      out.to = this.last;
    }
    return out;
  }
}

/** Reads one value or condition on its own, as in Guide Template Language's {{#if a == "b"}}. */
export function parseExpr(text: string, from: number, to: number, problems: SyntaxProblem[]): Expr | null {
  const r = new Reader(text, [...words(text, from, to, problems, true), { kind: 'end', from: to, to, text: '' }], problems);
  const e = r.expr();
  if (r.peek().kind !== 'end') r.fail(r.peek(), 'This can’t be read after the condition.');
  return e;
}

/** Goes through every statement, also inside IF and FOR. */
export function eachStmt(body: Stmt[], visit: (s: Stmt) => void) {
  for (const s of body) {
    visit(s);
    if (s.t === 'if') {
      for (const b of s.branches) eachStmt(b.body, visit);
      if (s.other) eachStmt(s.other, visit);
    } else if (s.t === 'for') eachStmt(s.body, visit);
  }
}

/** Goes through a value and all the values in it, from the outside in. */
export function eachExpr(e: Expr | null, visit: (e: Expr) => void) {
  if (!e) return;
  visit(e);
  if (e.t === 'not') eachExpr(e.of, visit);
  else if (e.t === 'op') {
    eachExpr(e.left, visit);
    eachExpr(e.right, visit);
  } else if (e.t === 'call') {
    for (const a of e.args) eachExpr(a, visit);
    for (const a of e.part?.args ?? []) eachExpr(a, visit);
  }
}

/** The values a statement holds itself, not those of the statements inside it. */
export function exprsOf(s: Stmt): Expr[] {
  switch (s.t) {
    case 'inline':
      return s.expr ? [s.expr] : [];
    case 'set':
      return [s.value];
    case 'run':
      return [s.expr];
    case 'if':
      return s.branches.flatMap((b) => (b.cond ? [b.cond] : []));
    case 'for':
      return [s.start, s.end];
    default:
      return [];
  }
}
