// The checks for AMPscript: its syntax, its functions, its variables, and what goes wrong for some people.

import { netRegex } from './json-xml';
import { isOwnField, type Place } from './amp-run';
import { eachExpr, eachStmt, exprsOf, type Call, type Expr, type Program, type Span, type Stmt } from './amp-parse';
import type { Finding, Level } from './code-check';
import { AMP, ampFn, countProblem, nearest } from './code-ref';
import { culture, parseNumber } from './mc-format';

const NAMES = [...AMP.values()].map((f) => f.name);
const PLACE: Record<Place, string> = { email: 'an email', page: 'a page', sms: 'an SMS', push: 'a push message', whatsapp: 'a WhatsApp message' };
/** A name people expect to read: an empty one shows. */
export const PERSON_NAME = /^\[?(_?(first|last|full|given|sur|nick|person|contact)[ _-]?name|pr[eé]nom|nom|vorname|nachname|nombre|nome|salutation|civilit[eé])\]?$/i;

export function checkAmp(text: string, program: Program, o: { place: Place | null; next: boolean }): Finding[] {
  const out: Finding[] = [];
  const add = (at: Span, level: Level, rule: string, message: string, fix?: Finding['fix']) => out.push({ from: at.from, to: at.to, level, rule, message, fix });
  for (const p of program.problems) add(p, 'error', 'Can’t be read', p.message, p.fix);

  // What the program knows of each variable, and where it uses it.
  const set = new Map<string, { at: Span; values: Expr[] }>();
  const read = new Map<string, Span>();
  const calls: { call: Call; stmt: Stmt; alone: boolean }[] = [];
  const conditions: Expr[] = [];
  const low = (s: string) => s.toLowerCase();
  /** Another language, or content from elsewhere, may set or read variables too. */
  const mayShare = program.pieces.some((p) => p.kind === 'ssjs') || /\{\{/.test(text);
  let brings = false;
  const setBy = (name: string, at: Span, value?: Expr) => {
    const known = set.get(low(name)) ?? { at, values: [] };
    if (value) known.values.push(value);
    set.set(low(name), known);
  };
  eachStmt(program.body, (s) => {
    if (s.t === 'set') setBy(s.name, s.nameAt, s.value);
    if (s.t === 'for') setBy(s.name, s);
    if (s.t === 'for') read.set(low(s.name), s);
    if (s.t === 'if') conditions.push(...s.branches.flatMap((b) => (b.cond ? [b.cond] : [])));
    for (const e of exprsOf(s)) {
      eachExpr(e, (x) => {
        if (x.t === 'var' && !read.has(low(x.name))) read.set(low(x.name), x);
        if (x.t !== 'call') return;
        calls.push({ call: x, stmt: s, alone: (s.t === 'run' || s.t === 'inline') && s.expr === x });
        const f = ampFn(x.name);
        const n = low(x.name);
        if (/^contentblockby|^treatascontent|^contentarea/.test(n)) brings = true;
        if (/^iif$/.test(n) && x.args[0]) conditions.push(x.args[0]);
        x.args.forEach((a, i) => {
          if (a.t === 'var' && (f?.params[i]?.type === 'v' && n !== 'v' && !/^output/.test(n) || (/^contentblockby/.test(n) && i === 4))) setBy(a.name, a);
        });
      });
    }
  });
  const named = (name: string) => {
    // A variable's name in a text or in another language: SSJS, GTL, or TreatAsContent.
    const re = new RegExp(`["'{(\\s=]${name.replace(/[$]/g, '\\$&')}(?![\\w])`, 'gi');
    return (text.match(re) ?? []).length;
  };

  if (!program.problems.length) {
    for (const [name, at] of read) {
      if (set.has(name) || name === '@' || name.startsWith('@@')) continue;
      if (brings || (mayShare && /SetValue\s*\(/i.test(text))) continue;
      const near = nearest(name, set.keys());
      // Nothing is set at all: a part of something bigger, which may set it before.
      if (!set.size) add(at, 'tip', 'Variables', `${text.slice(at.from, at.to)} isn’t given a value here. That’s fine when what this goes into sets it first.`);
      else add(at, 'warning', 'Variables', `${text.slice(at.from, at.to)} is never given a value here, so it’s empty.${near && near !== name ? ` Did you mean ${near}?` : ''}`);
    }
    let writesOut = false;
    eachStmt(program.body, (s) => (writesOut ||= s.t === 'inline' || (s.t === 'run' && /^output/i.test(text.slice(s.from, s.from + 6)))));
    for (const [name, s] of set) {
      // Code that only sets things up is made for what comes after it.
      if (read.has(name) || brings || !writesOut) continue;
      if (mayShare && named(name) > 1) continue;
      if (s.values.length && s.values.every((v) => v.t === 'call' && ampFn(v.name)?.flags.size)) continue;
      add(s.at, 'tip', 'Variables', `${text.slice(s.at.from, s.at.to).split(/\s/)[0]} gets a value and is never used.`);
    }
  }

  // Values a visitor can write, followed from variable to variable.
  const typed = new Set<string>();
  const byVisitor = (e: Expr | null): boolean => {
    if (!e) return false;
    if (e.t === 'var') return typed.has(low(e.name));
    if (e.t !== 'call') return false;
    const n = low(e.name);
    if (n === 'requestparameter' || n === 'queryparameter' || n === 'httprequestheader') return true;
    if (n === 'urlencode') return e.args.length < 3 && byVisitor(e.args[0]);
    if (n === 'iif') return byVisitor(e.args[1] ?? null) || byVisitor(e.args[2] ?? null);
    if (['v', 'concat', 'replace', 'replacelist', 'trim', 'lowercase', 'uppercase', 'propercase', 'substring', 'treatascontent', 'treatascontentarea', 'isnulldefault', 'output', 'outputline', 'base64decode', 'regexmatch'].includes(n)) {
      // Taking < out by hand is what most careful code does.
      if (/^replace/.test(n) && /["']&?l?t?[<;"]/.test(text.slice(e.from, e.to))) return false;
      return e.args.some(byVisitor);
    }
    return false;
  };
  for (let round = 0; round < 6; round++) for (const [name, s] of set) if (s.values.some(byVisitor)) typed.add(name);

  /** Variables whose emptiness the code looks at somewhere. */
  const looked = new Set<string>();
  for (const c of conditions) eachExpr(c, (x) => x.t === 'var' && looked.add(low(x.name)));
  for (const { call } of calls) if (/^(empty|isnull|isnulldefault|rowcount|length)$/i.test(call.name)) call.args.forEach((a) => a.t === 'var' && looked.add(low(a.name)));
  const constant = (e: Expr | undefined): string | null => {
    if (!e) return null;
    if (e.t === 'text' || e.t === 'num') return e.value;
    if (e.t !== 'var') return null;
    const v = set.get(low(e.name))?.values;
    return v?.length === 1 && (v[0].t === 'text' || v[0].t === 'num') ? v[0].value : null;
  };
  const real = new Set<string>();

  for (const { call, stmt, alone } of calls) {
    const f = ampFn(call.name);
    if (!f) {
      const near = nearest(call.name, NAMES);
      add(call.at, 'error', 'Functions', `AMPscript has no function called ${call.name}.${near ? ` Did you mean ${near}?` : ''}`, near ? { label: `Write ${near}`, edits: [{ ...span(call.at), text: near }] } : undefined);
      continue;
    }
    const n = low(f.name);
    if (o.next && !f.next) add(call.at, 'error', 'Works in this cloud', `${f.name} doesn’t work in Marketing Cloud Next.`);
    const count = call.part || n === 'msg' ? null : countProblem(f, call.args.length);
    if (count) {
      add(call, 'error', 'Functions', count);
      continue;
    }
    call.args.forEach((a, i) => {
      const p = f.params[i] ?? f.repeat[(i - f.params.length) % (f.repeat.length || 1)];
      if (!p) return;
      if (p.type === 'n' && a.t === 'text' && parseNumber(a.value) === null) add(a, 'error', 'Functions', `${f.name} needs a number here (${p.name}).`);
      if (p.type === 'r' && (a.t === 'text' || a.t === 'num')) add(a, 'error', 'Functions', `${f.name} needs rows here, like those LookupRows gives.`);
      if (p.type === 'v' && n !== 'v' && !/^output/.test(n) && a.t !== 'var' && a.t !== 'none') add(a, 'error', 'Functions', `${f.name} writes its answer here (${p.name}), so this has to be a variable.`);
    });
    const third = call.args[2];
    if ((n === 'dateadd' || n === 'datediff') && third?.t === 'text' && !/^(y|m|d|h|mi)$/i.test(third.value.trim())) {
      const fix = { year: 'Y', years: 'Y', month: 'M', months: 'M', day: 'D', days: 'D', hour: 'H', hours: 'H', minute: 'MI', minutes: 'MI' }[low(third.value.trim())];
      add(third, 'error', 'Functions', `${f.name} knows the units Y, M, D, H and MI.`, fix ? { label: `Write "${fix}"`, edits: [{ from: third.from, to: third.to, text: `"${fix}"` }] } : undefined);
    }
    const lang = { formatdate: 3, format: 3, formatnumber: 2, formatcurrency: 1 }[n];
    const code = lang === undefined ? undefined : call.args[lang];
    if (code?.t === 'text' && code.value && !culture(code.value)) add(code, 'warning', 'Functions', `There’s no language with this code. It’s written like fr_FR.`);
    if (n === 'formatdate' && !o.next) for (const a of call.args.slice(1, 3)) if (a.t === 'text' && /YYYY|DD/.test(a.value)) add(a, 'warning', 'Functions', 'Capital letters matter here: yyyy is the year, dd the day, MM the month and mm the minutes.', { label: 'Write yyyy and dd', edits: [{ from: a.from, to: a.to, text: text.slice(a.from, a.to).replace(/Y/g, 'y').replace(/D/g, 'd') }] });
    if (n === 'regexmatch' && call.args[1]?.t === 'text' && !netRegex(call.args[1].value, [])) add(call.args[1], 'error', 'Functions', 'This regular expression can’t be read.');
    if ((n === 'output' || n === 'outputline') && (call.args[0]?.t === 'text' || call.args[0]?.t === 'num')) add(call.args[0], 'warning', 'Functions', `${f.name} only writes what a function gives, so this text doesn’t come out.`, { label: 'Put it in Concat()', edits: [{ from: call.args[0].from, to: call.args[0].from, text: 'Concat(' }, { from: call.args[0].to, to: call.args[0].to, text: ')' }] });
    if (f.flags.has('old')) add(call.at, 'warning', 'Old', f.does);
    if (/^claimrow/.test(n) && call.args[0]?.t === 'var') add(call.args[0], 'error', 'Functions', `${f.name} needs the name of the data extension written out, not in a variable.`);

    // Pairs that find a row: more of them than there are values.
    if (/^(update|upsert)(de|data)$/.test(n) && call.args[1]?.t === 'num') {
      const pairs = (call.args.length - 2) / 2;
      const find = Number(call.args[1].value);
      if (find < 1 || !Number.isInteger(find)) add(call.args[1], 'error', 'Functions', `${f.name} needs at least one pair to find the row by.`);
      else if (find >= pairs) add(call.args[1], 'error', 'Functions', `This says ${find === 1 ? 'one pair finds' : `${find} pairs find`} the row, and there are ${pairs} in all. Nothing is left to change.`);
    }

    // Where it works.
    const only = f.flags.has('page') ? 'page' : f.flags.has('sms') ? 'sms' : f.flags.has('email') ? 'email' : null;
    if (o.place && only && !o.next) {
      const here = o.place === only || (only === 'page' && o.place === 'sms' && /data$|^executefilter/.test(n)) || (only === 'email' && o.place !== 'page' && o.place !== 'sms');
      const twin = /^(insert|update|upsert|delete)(de|data)$/.exec(n);
      if (!here) {
        const other = twin ? `${f.name.replace(/(DE|Data)$/, '')}${twin[2] === 'de' ? 'Data' : 'DE'}` : '';
        add(call.at, twin ? 'warning' : 'error', 'Works here', `${f.name} works in ${PLACE[only]}, not in ${PLACE[o.place]}.${other ? ` Use ${other}.` : ''}`, other ? { label: `Write ${other}`, edits: [{ ...span(call.at), text: other }] } : undefined);
      }
    }
    if (n === 'redirectto' && stmt.t === 'inline' && /<\w/.test(text) && !/href\s*=\s*["']?\s*$/i.test(text.slice(Math.max(0, stmt.from - 40), stmt.from))) add(call.at, 'warning', 'Works here', 'RedirectTo only works right after href=", with nothing before it.');

    // What's real even in a preview, once for each function.
    if (o.place !== 'page' && !real.has(n) && (f.flags.has('write') || /^httppost/.test(n) || f.flags.has('stop'))) {
      real.add(n);
      if (/^(insertde|updatede|upsertde|deletede|updatesinglesalesforceobject|createsalesforceobject|httppost.*|raiseerror|claimrow.*)$/.test(n)) add(call.at, 'tip', 'Does something for real', n === 'raiseerror' ? (call.args.length > 1 && call.args[1].t === 'bool' && call.args[1].value ? 'This leaves out the person when it runs.' : 'Without true as the second value, this stops the whole send, not only this person.') : `${f.name} also does its work in a preview and a test send in Marketing Cloud.`);
    }

    // Lookups.
    const lookedUp = n === 'lookup' && !o.next;
    if (lookedUp && stmt.t === 'inline' && alone) add(call.at, 'tip', 'Nothing found', 'When no row matches, this writes nothing. Check with Empty() if a gap would show.');
    if ((n === 'row' || n === 'field') && call.args[0]) {
      const from = call.args[0];
      const source = n === 'row' ? from : null;
      if (source?.t === 'call' && /^(lookup|execute|build)/i.test(source.name)) add(call.at, 'warning', 'Nothing found', 'Row fails when there are no rows. Put the rows in a variable, and check RowCount first.');
      if (source?.t === 'var' && !counted(low(source.name))) add(call.at, 'warning', 'Nothing found', `Row fails when ${source.name} has no rows, and nothing checks RowCount(${source.name}).`);
    }
    if (/^lookuporderedrows/.test(n)) {
      const most = Number(constant(call.args[1]));
      if (most > 2000) add(call.args[1], 'warning', 'Nothing found', `${f.name} gives 2,000 rows at most, whatever number stands here.`);
    }
    if (/^lookuprows/.test(n) && call.args.length === 3) {
      const v = constant(call.args[2]);
      if (v !== null && /^(1|true|yes|y|active|0|false|no)$/i.test(v)) add(call.at, 'tip', 'Nothing found', `${f.name} gives 2,000 rows at most, and doesn’t say when there are more. This looks for a value many rows can have.`);
    }

    // Numbers that belong to one account.
    if ((n === 'cloudpagesurl' || n === 'contentblockbyid' || n === 'contentimagebyid' || n === 'micrositeurl') && call.args[0]?.t === 'num') add(call.args[0], 'tip', 'Differs between accounts', n === 'contentblockbyid' ? 'This number is another one in each account. ContentBlockByKey works in all when the key is the same.' : 'This number is another one in each account. Change it when you copy this from test to production.');

    // What visitors write.
    if (/^treatascontent/.test(n) && byVisitor(call.args[n === 'treatascontent' ? 0 : 1] ?? null)) add(call, 'error', 'What visitors type', 'This runs what a visitor typed as AMPscript. Anybody could read or change your data extensions with it. Write it with v() instead.');
    if (alone && (stmt.t === 'inline' || /^output/.test(n)) && byVisitor(call)) add(call, 'warning', 'What visitors type', 'This writes what a visitor typed, or what’s in a link somebody sent them, into the page as it is. A link could put a script in your page. Check it against what you expect, or take < > " out with Replace.');
  }

  function counted(name: string): boolean {
    const mine = (e: Expr | undefined): boolean => !!e && (e.t === 'var' ? low(e.name) === name : false);
    return calls.some(({ call }) => /^rowcount$/i.test(call.name) && mine(call.args[0])) || conditions.some((c) => {
      let yes = false;
      eachExpr(c, (x) => {
        if (mine(x)) yes = true;
      });
      return yes;
    }) || !set.has(name) || set.get(name)!.values.every((v) => v.t === 'call' && /^buildrowsetfromstring$/i.test(v.name));
  }

  // Lookups whose result is written out without a look at whether there's one.
  for (const [name, s] of set) {
    const from = s.values.find((v) => v.t === 'call' && /^lookup$/i.test(v.name));
    if (!from || looked.has(name) || s.values.length > 1) continue;
    const shown = program.body.length && writes(program, name);
    if (shown) add(shown, 'tip', 'Nothing found', `This comes from a Lookup. When no row matches it’s empty, and nothing here checks that.`);
  }
  // "Hi ," for people without a name.
  eachStmt(program.body, (s) => {
    const name = s.t === 'personal' ? s.name : s.t === 'inline' && s.expr?.t === 'call' && /^v$/i.test(s.expr.name) && s.expr.args[0]?.t === 'field' ? s.expr.args[0].name : null;
    if (!name || !PERSON_NAME.test(name) || isOwnField(name) === false && looked.has(low(name))) return;
    if (conditions.some((c) => new RegExp(`\\b${name.replace(/[^\w ]/g, '')}\\b`, 'i').test(text.slice(c.from, c.to)))) return;
    add(s, 'warning', 'Empty for some people', `People without ${name.replace(/^\[|\]$/g, '')} get a gap here, like “Hi ,”. Use Iif(Empty(${/\s/.test(name) ? `[${name}]` : name}), "there", ${/\s/.test(name) ? `[${name}]` : name}).`, s.t === 'personal' ? { label: 'Add “there” when it’s empty', edits: [{ from: s.from, to: s.to, text: `%%=Iif(Empty(${/[\s-]/.test(name) ? `[${name}]` : name}),"there",${/[\s-]/.test(name) ? `[${name}]` : name})=%%` }] } : undefined);
  });
  return out;
}

const span = (s: Span): Span => ({ from: s.from, to: s.to });

/** Where a variable is written into the text, on its own. */
function writes(program: Program, name: string): Span | null {
  let at: Span | null = null;
  eachStmt(program.body, (s) => {
    if (at || s.t !== 'inline' || s.expr?.t !== 'call' || !/^v$/i.test(s.expr.name)) return;
    const a = s.expr.args[0];
    if (a?.t === 'var' && a.name.toLowerCase() === name) at = { from: s.from, to: s.to };
  });
  return at;
}
