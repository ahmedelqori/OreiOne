// Finds which data extensions a Marketing Cloud script writes and reads, by its calls that
// name one: server-side JavaScript, WSProxy, and the AMPscript inside it. It's a search, not
// proof: a name put together while the script runs can't be found. Also the traps of its engine.

export type ScriptDoes = 'adds' | 'changes' | 'adds or changes' | 'deletes' | 'clears' | 'reads';
export interface ScriptCall {
  /** The data extension's name or key. Null when the script puts it together while it runs. */
  of: string | null;
  /** Which of the two it takes. `either`: Salesforce doesn't say. */
  by: 'name' | 'key' | 'either';
  does: ScriptDoes;
  /** Null when they can't be read. */
  columns: string[] | null;
  /** Those of them that only find the row to change. */
  finds: string[];
  call: string;
  line: number;
}
export interface Trap {
  line: number;
  title: string;
  why: string;
}

/** The same text with comments blanked, and one where the texts are blank too. Places stay the same. */
function bare(code: string): { code: string; plain: string } {
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  let kept = '';
  let plain = '';
  // A slash after one of these starts a pattern, not a division.
  const pattern = () => /(^|[=(,:;!&|?{}[\]+\-*%~^<>]|\breturn|\btypeof)\s*$/.test(plain.slice(-40));
  for (let i = 0; i < code.length; ) {
    const c = code[i];
    let end = i + 1;
    let what: 'code' | 'text' | 'comment' = 'code';
    if (code.startsWith('//', i) && code[i - 1] !== ':') {
      end = code.indexOf('\n', i);
      if (end < 0) end = code.length;
      what = 'comment';
    } else if (code.startsWith('/*', i) || code.startsWith('<!--', i)) {
      const close = c === '/' ? '*/' : '-->';
      const at = code.indexOf(close, i + 2);
      end = at < 0 ? code.length : at + close.length;
      what = 'comment';
    } else if (c === '"' || c === "'") {
      while (end < code.length && code[end] !== c && code[end] !== '\n') end += code[end] === '\\' ? 2 : 1;
      end = Math.min(end + 1, code.length);
      what = 'text';
    } else if (c === '/' && pattern()) {
      let set = false;
      let at = end;
      while (at < code.length && code[at] !== '\n' && (set || code[at] !== '/')) {
        if (code[at] === '\\') at++;
        else if (code[at] === '[') set = true;
        else if (code[at] === ']') set = false;
        at++;
      }
      if (code[at] === '/') {
        end = at + 1;
        what = 'text';
      }
    }
    const s = code.slice(i, end);
    kept += what === 'comment' ? blank(s) : s;
    plain += what === 'code' ? s : blank(s);
    i = end;
  }
  return { code: kept, plain };
}

/** What's between the bracket at `open` and its closing one, cut at its commas. */
function args(code: string, plain: string, open: number): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = open + 1;
  for (let i = open; i < plain.length; i++) {
    const c = plain[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      if (--depth) continue;
      if (code.slice(from, i).trim()) out.push(code.slice(from, i).trim());
      return out;
    } else if (c === ',' && depth === 1) {
      out.push(code.slice(from, i).trim());
      from = i + 1;
    }
  }
  return out;
}
const unquote = (s: string) => s.slice(1, -1).replace(/\\(.)/g, '$1');
const LITERAL = /^(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')$/;

type Kind = [does: ScriptDoes, by: ScriptCall['by'], columns: 'pairs' | 'both' | 'keys' | 'lookup' | 'list'];
/** `Data` functions take lists; the `DE` ones, and all of AMPscript, take names and values in turn. */
const FUNCTIONS: Record<string, Kind> = {
  insertdata: ['adds', 'name', 'keys'], insertde: ['adds', 'name', 'keys'],
  updatedata: ['changes', 'name', 'both'], updatede: ['changes', 'name', 'both'],
  upsertdata: ['adds or changes', 'name', 'both'], upsertde: ['adds or changes', 'name', 'both'],
  deletedata: ['deletes', 'name', 'keys'], deletede: ['deletes', 'name', 'keys'],
  lookup: ['reads', 'name', 'lookup'], lookuprows: ['reads', 'name', 'keys'], lookuprowscs: ['reads', 'name', 'keys'],
  lookuporderedrows: ['reads', 'name', 'lookup'], lookuporderedrowscs: ['reads', 'name', 'lookup'], dataextensionrowcount: ['reads', 'name', 'list'], claimrow: ['changes', 'name', 'keys'], claimrowvalue: ['changes', 'name', 'keys'],
};
const ROWS: Record<string, ScriptDoes> = { add: 'adds', update: 'changes', remove: 'deletes', retrieve: 'reads', lookup: 'reads' };
const PROXY: [RegExp, ScriptDoes][] = [[/^create/i, 'adds'], [/^update/i, 'changes'], [/^delete/i, 'deletes'], [/^retrieve/i, 'reads'], [/^getNextBatch/i, 'reads']];

export function readScript(script: string): ScriptCall[] {
  const { code, plain } = bare(script);
  const line = (at: number) => code.slice(0, at).split('\n').length;
  // Names kept in a variable that's set once.
  const set = new Map<string, string | null>();
  for (const m of code.matchAll(/(?:^|[\s;,({])(?:var\s+)?([\w$]+)\s*=(?!=)\s*("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')?(\s*[;,\n)])?/g)) set.set(m[1], set.has(m[1]) || !m[2] || !m[3] ? null : unquote(m[2]));
  const value = (s: string | undefined): string | null => (!s ? null : LITERAL.test(s) ? unquote(s) : /^[\w$]+$/.test(s) ? (set.get(s) ?? null) : null);
  const listed = (s: string | undefined): string[] | null => {
    if (!s) return [];
    const all = /^\[/.test(s) ? args(s, bare(s).plain, 0) : [s];
    const names = all.map(value);
    return names.includes(null) ? null : (names as string[]);
  };
  const keys = (s: string | undefined): string[] | null => (s && /^\{/.test(s) ? args(s, bare(s).plain, 0).map((p) => p.split(':')[0].trim().replace(/^["']|["']$/g, '')) : null);
  const every = (...all: (string[] | null)[]) => (all.includes(null) ? null : [...new Set(all.flat() as string[])]);
  const out: ScriptCall[] = [];
  const add = (at: number, call: string, of: string | null, by: ScriptCall['by'], does: ScriptDoes, columns: string[] | null, finds: string[] | null = []) => out.push({ of, by, does, columns, finds: finds ?? [], call, line: line(at) });

  for (const m of plain.matchAll(/(?:Platform\s*\.\s*Function\s*\.\s*)?\b([A-Za-z]+)\s*\(/g)) {
    const kind = FUNCTIONS[m[1].toLowerCase()];
    // `x.Lookup(` belongs to something else.
    if (!kind || (/\.\s*$/.test(plain.slice(Math.max(0, m.index - 3), m.index)) && !m[0].startsWith('Platform'))) continue;
    const [does, by, how] = kind;
    const a = args(code, plain, m.index + m[0].length - 1);
    let columns: string[] | null;
    let finds: string[] | null = [];
    if (a.slice(1).some((x) => x.startsWith('['))) {
      if (does === 'changes') finds = listed(a[1]);
      columns = how === 'both' ? every(listed(a[1]), listed(a[3])) : how === 'lookup' ? every(listed(a[1]), listed(a[a.length - 2])) : listed(a[1]);
    } else {
      // AMPscript: names and values in turn, after how many of them are keys.
      const rest = how === 'both' ? a.slice(2) : how === 'lookup' ? a.slice(1) : a.slice(1);
      const names = how === 'lookup' ? [rest[0], ...rest.slice(1).filter((_, i) => i % 2 === 0)] : rest.filter((_, i) => i % 2 === 0);
      columns = every(...names.map((x) => (value(x) === null ? null : [value(x)!])));
      if (does === 'changes') finds = names.slice(0, Number(a[1]) || 0).flatMap((x) => value(x) ?? []);
    }
    add(m.index, m[1], value(a[0]), by, does, columns, finds);
  }

  // var x = DataExtension.Init("key"), then x.Rows.Add(…)
  const tables = new Map<string, string | null>();
  for (const m of code.matchAll(/([\w$]+)\s*=\s*DataExtension\.Init\s*\(/g)) tables.set(m[1], value(args(code, plain, m.index + m[0].length - 1)[0]));
  for (const m of plain.matchAll(/([\w$]+|\))\s*\.\s*Rows\s*\.\s*(\w+)\s*\(/g)) {
    const does = ROWS[m[2].toLowerCase()];
    if (!does) continue;
    const a = args(code, plain, m.index + m[0].length - 1);
    const direct = m[1] === ')' ? /DataExtension\.Init\s*\(([^)]*)\)$/.exec(code.slice(0, m.index + 1)) : null;
    const columns = does === 'adds' ? (keys(a[0]) ?? keys(/^\[/.test(a[0] ?? '') ? args(a[0], bare(a[0]).plain, 0)[0] : undefined)) : does === 'changes' ? every(keys(a[0]), listed(a[1])) : m[2].toLowerCase() === 'lookup' ? listed(a[0]) : null;
    add(m.index, `Rows.${m[2]}`, direct ? value(direct[1].trim()) : (tables.get(m[1]) ?? null), 'key', does, columns, does === 'changes' ? listed(a[1]) : []);
  }

  for (const m of plain.matchAll(/\.\s*(createItem|createBatch|updateItem|updateBatch|deleteItem|deleteBatch|retrieve|performItem|performBatch)\s*\(/g)) {
    const a = args(code, plain, m.index + m[0].length - 1);
    const what = value(a[0]) ?? (/^["'](DataExtensionObject\[)/.test(a[0] ?? '') ? 'DataExtensionObject[' : '');
    const action = value(a[2]);
    if (a[0] && !what && !/^[[{\d]/.test(a[0])) {
      // Put together, or from somewhere else. A start that's readable can still show that it's another object.
      const start = /^(["'])((?:(?!\1).)*)/.exec(a[0])?.[2].toLowerCase() ?? '';
      if (!'dataextensionobject['.startsWith(start.slice(0, 20))) continue;
      const does = /^perform/.test(m[1]) ? (action === null || /^ClearData$/i.test(action) ? 'clears' : null) : PROXY.find(([re]) => re.test(m[1]))![1];
      if (does) add(m.index, `WSProxy ${m[1]}`, null, 'key', does, does === 'reads' ? listed(a[1]) : does === 'clears' ? [] : null);
      continue;
    }
    const inName = /^DataExtensionObject\[(.*?)\]?$/i.exec(what)?.[1] || null;
    if (/^DataExtensionObject/i.test(what)) {
      const named = /CustomerKey["']?\s*:\s*("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|[\w$]+)/.exec(a.slice(1).join(','))?.[1];
      const does = PROXY.find(([re]) => re.test(m[1]))?.[1] ?? 'changes';
      const names = [...a.slice(1).join(',').matchAll(/\bName["']?\s*:\s*("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')/g)].map((x) => unquote(x[1]));
      add(m.index, `WSProxy ${m[1]}`, inName ?? value(named), 'key', does, does === 'reads' ? listed(a[1]) : names.length ? [...new Set(names)] : null);
    } else if (/^DataExtension$/i.test(what) && /^perform/.test(m[1]) && (action === null || /^ClearData$/i.test(action))) {
      const named = /CustomerKey["']?\s*:\s*("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|[\w$]+)/.exec(a.slice(1).join(','))?.[1];
      // What it does can also be put together: then it may clear it, and that’s all to say.
      add(m.index, 'WSProxy ClearData', action === null ? null : value(named), 'key', 'clears', []);
    }
  }
  // Rows sent to the REST API by its address.
  for (const m of code.matchAll(/\/(?:hub\/v1\/dataevents|data\/v1\/async\/dataExtensions)\/key:([^/"'\s]+)?/gi)) add(m.index, 'REST', m[1] ? decode(m[1]) : null, 'key', 'adds or changes', null);
  return out.sort((a, b) => a.line - b.line);
}
function decode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** What often goes wrong in Marketing Cloud's own JavaScript engine. */
export function scriptTraps(script: string): Trap[] {
  const { code, plain } = bare(script);
  const out: Trap[] = [];
  const line = (at: number) => plain.slice(0, at).split('\n').length;
  const first = (re: RegExp, title: string, why: string, text = plain) => {
    const m = re.exec(text);
    if (m) out.push({ line: line(m.index), title, why });
  };
  first(/\.\s*Rows\s*\.\s*Retrieve\s*\(/, 'Rows.Retrieve gives 2,500 rows at most', 'The rows after that are left out without an error. Read with WSProxy in batches, or filter first.');
  first(/\bLookup(Ordered)?Rows(CS)?\s*\(/i, 'LookupRows gives 2,000 rows at most', 'The rows after that are left out without an error.');
  first(/~\s*[\w$(]|<<|>>|[^&]&(?!&)[^&]|[^|]\|(?!\|)[^|]|\w\s*\^\s*\w/, 'Bitwise operators can stop the script', 'With a negative number, or one of 2,147,483,648 or more, the engine says “Arithmetic operation resulted in an overflow”. Use Math.floor, % and small halves instead.');
  first(/DataExtension\s*\.\s*Init\s*\(/, 'DataExtension.Init takes the external key, not the name', 'Lookup and UpsertData take the name. With the wrong one of the two nothing is found.');
  first(/\.toISOString\s*\(|\d{4}-\d\d-\d\dT[\d:.]+Z/, 'Times are kept in the server’s own time', 'Marketing Cloud stores dates in UTC−6 all year. A text that ends in Z is changed to that when it’s saved, so it reads six hours earlier.', code);
  first(/=>|`|\b(let|const)\s+[\w$[{]|\bclass\s+\w/, 'The engine only knows old JavaScript', 'It has no let, const, arrow functions or texts in backquotes: the script stops at once.');
  first(/\.\s*(includes|padStart|startsWith|endsWith|find)\s*\(|\b(Object\.(values|entries|assign)|Promise)\b/, 'This function doesn’t exist in Marketing Cloud', 'Its engine only knows the older functions. Use indexOf or a loop.');
  if (/\bPlatform\s*\.\s*Load\b/.test(plain) === false && /\bDataExtension\s*\.\s*Init\b/.test(plain)) out.push({ line: 1, title: 'Platform.Load is missing', why: 'DataExtension.Init only works after Platform.Load("Core", "1").' });
  if (plain.trim() && !/\btry\s*\{/.test(plain)) out.push({ line: 1, title: 'An error says nothing', why: 'Without try and catch, the automation only shows “A runtime error occurred”. Catch it, write it to a data extension, then throw it again.' });
  return out.sort((a, b) => a.line - b.line);
}
