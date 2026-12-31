// The checks for server-side JavaScript. Marketing Cloud runs it on an old engine (JavaScript as it
// was in 1999, with few additions), so what works in a browser can stop it. This reads the words of
// the code, not its meaning.

import type { Place } from './amp-run';
import { eachStmt, type Program, type Span } from './amp-parse';
import type { Finding, Level } from './code-check';
import { nearest, SSJS } from './code-ref';

export interface JsToken extends Span {
  kind: 'word' | 'num' | 'str' | 'template' | 'regex' | 'sign';
  text: string;
  /** How many blocks and brackets it's in. */
  depth: number;
}

/** The words of JavaScript, without its comments. */
export function jsWords(text: string, from: number, to: number, problems: { at: Span; message: string }[] = []): JsToken[] {
  const out: JsToken[] = [];
  const open: JsToken[] = [];
  let i = from;
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  while (i < to) {
    const c = text[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const two = text.slice(i, i + 2);
    if (two === '//') {
      const end = text.indexOf('\n', i);
      i = end < 0 || end > to ? to : end;
      continue;
    }
    if (two === '/*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0 || end > to) {
        problems.push({ at: { from: i, to: i + 2 }, message: 'This comment is never closed. It needs */ at its end.' });
        break;
      }
      i = end + 2;
      continue;
    }
    // <!-- and --> are left over from old pages, and are allowed.
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('\n', i);
      i = end < 0 || end > to ? to : end;
      continue;
    }
    const add = (kind: JsToken['kind'], end: number) => {
      out.push({ kind, from: i, to: end, text: text.slice(i, end), depth: open.length });
      i = end;
    };
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < to && text[j] !== c && (c === '`' || text[j] !== '\n' || text[j - 1] === '\\')) j += text[j] === '\\' ? 2 : 1;
      if (j >= to || text[j] !== c) problems.push({ at: { from: i, to: Math.min(j, to) }, message: `This text starts with ${c} and is never closed on its line.` });
      add(c === '`' ? 'template' : 'str', Math.min(j + 1, to));
      continue;
    }
    if (/[“”‘’]/.test(c)) {
      problems.push({ at: { from: i, to: i + 1 }, message: 'Curly quotes don’t work in code. Use straight ones.' });
      i++;
      continue;
    }
    const w = /^[A-Za-z_$][\w$]*/.exec(text.slice(i, Math.min(to, i + 200)));
    if (w) {
      add('word', i + w[0].length);
      continue;
    }
    const n = /^(0x[\da-f]+|\d+(\.\d+)?(e[+-]?\d+)?|\.\d+)/i.exec(text.slice(i, Math.min(to, i + 60)));
    if (n) {
      add('num', i + n[0].length);
      continue;
    }
    if (c === '/') {
      const before = out[out.length - 1];
      const value = before && (before.kind === 'num' || before.kind === 'str' || (before.kind === 'word' && !/^(return|typeof|case|in|of|delete|void|throw|new|else)$/.test(before.text)) || before.text === ')' || before.text === ']');
      if (!value) {
        const r = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/[a-z]*/.exec(text.slice(i, to));
        if (r) {
          add('regex', i + r[0].length);
          continue;
        }
      }
    }
    const s = /^(>>>=|===|!==|>>>|<<=|>>=|\*\*|\.\.\.|=>|==|!=|<=|>=|&&|\|\||\?\?|\?\.(?!\d)|\+\+|--|<<|>>|[-+*/%&|^]=|.)/su.exec(text.slice(i, i + 4))!;
    if (/[([{]/.test(s[0])) {
      add('sign', i + 1);
      open.push(out[out.length - 1]);
      continue;
    }
    if (pairs[s[0]]) {
      const o = open.pop();
      if (!o) problems.push({ at: { from: i, to: i + 1 }, message: `This ${s[0]} closes nothing.` });
      else if (o.text !== pairs[s[0]]) {
        problems.push({ at: { from: i, to: i + 1 }, message: `This ${s[0]} comes where the ${o.text} opened before it has to be closed first.` });
        return out;
      }
    }
    add('sign', i + s[0].length);
  }
  for (const o of open.slice(-1)) problems.push({ at: o, message: `This ${o.text} is never closed.` });
  return out;
}

/** The code with everything around it blanked. Marketing Cloud reads all the parts as one, so a try may start in one and end in another. */
export function onlySsjs(text: string, parts: Span[]): string {
  let out = '';
  for (const p of parts) out += text.slice(out.length, p.from).replace(/[^\n]/g, ' ') + text.slice(p.from, p.to);
  return out + text.slice(out.length).replace(/[^\n]/g, ' ');
}

/** What the Core library brings, which is missing without Platform.Load. */
const CORE = new Set(['DataExtension', 'Subscriber', 'Write', 'Stringify', 'Request', 'Variable', 'Attribute', 'Recipient', 'Redirect', 'List', 'TriggeredSend', 'QueryDefinition', 'Email', 'Folder', 'Account', 'AccountUser', 'ContentAreaObj', 'DeliveryProfile', 'FilterDefinition', 'Portfolio', 'Send', 'SenderProfile', 'SendClassification', 'SendDefinition', 'Template', 'HTTP', 'HTTPHeader', 'DateTime', 'ErrorUtil', 'Base64Encode', 'Base64Decode', 'Format', 'Now', 'GUID', 'IsEmailAddress', 'IsPhoneNumber', 'BeginImpressionRegion', 'EndImpressionRegion', 'ContentAreaByName']);
/** What came to JavaScript after this engine was made, by its method's name. */
const NEWER: Record<string, string> = {
  find: 'Array', findIndex: 'Array', includes: 'Array and text', flatMap: 'Array', fill: 'Array', forEach: 'Array', map: 'Array', filter: 'Array', reduce: 'Array', some: 'Array', every: 'Array', trim: 'text', trimStart: 'text', trimEnd: 'text', startsWith: 'text', endsWith: 'text', padStart: 'text', padEnd: 'text', repeat: 'text', replaceAll: 'text', matchAll: 'text', toISOString: 'Date',
};
const STATIC: Record<string, string[]> = { Object: ['keys', 'values', 'entries', 'assign', 'create', 'freeze'], Array: ['isArray', 'from', 'of'], Date: ['now'], Number: ['isInteger', 'isNaN', 'parseFloat', 'parseInt'], JSON: ['parse', 'stringify'] };
const WRITES = /^(InsertData|InsertDE|UpdateData|UpdateDE|UpsertData|UpsertDE|DeleteData|DeleteDE|HTTPPost|HTTPGet|InvokeCreate|InvokeUpdate|InvokeDelete|InvokePerform|createItem|createBatch|updateItem|updateBatch|deleteItem|deleteBatch|performItem|performBatch|send)$/;

export function checkSsjs(text: string, parts: Span[], program: Program | null, place: Place | null): Finding[] {
  const out: Finding[] = [];
  const add = (at: Span, level: Level, rule: string, message: string, fix?: Finding['fix']) => out.push({ from: at.from, to: at.to, level, rule, message, fix });
  const all: JsToken[] = [];
  const problems: { at: Span; message: string }[] = [];
  all.push(...jsWords(onlySsjs(text, parts), 0, text.length, problems));
  // One mistake in the brackets makes more: the first is the one to look at.
  for (const x of problems.slice(0, 1)) add(x.at, 'error', 'Can’t be read', x.message);
  if (!all.length) return out;
  const t = (i: number) => all[i]?.text ?? '';
  const once = new Set<string>();
  const first = (key: string, f: () => void) => {
    if (once.has(key)) return;
    once.add(key);
    f();
  };
  const own = new Set<string>();
  /** Methods the code adds itself: Array.prototype.map = … */
  for (let i = 0; i < all.length; i++) {
    if (t(i) === 'prototype' && t(i + 1) === '.') own.add(t(i + 2));
    if ((t(i) === 'function' || t(i) === 'var') && all[i + 1]?.kind === 'word') own.add(t(i + 1));
    if (all[i].kind === 'word' && (t(i + 1) === '=' || t(i + 1) === ':') && t(i + 2) === 'function') own.add(t(i));
    if (all[i].kind === 'word' && t(i + 1) === '.' && all[i + 2]?.kind === 'word' && t(i + 3) === '=') own.add(t(i + 2));
  }
  const loads = all.some((x, i) => x.text === 'Platform' && t(i + 2) === 'Load');
  const tries = all.some((x) => x.text === 'try');
  const setNames = new Set<string>();
  if (program) eachStmt(program.body, (s) => (s.t === 'set' || s.t === 'for') && setNames.add(s.name.toLowerCase()));
  if (program) eachStmt(program.body, (s) => s.t === 'var' && s.names.forEach((n) => setNames.add(n.name.toLowerCase())));
  const typed = new Set<string>();
  /** Where each try starts and ends, and each loop. */
  const spans = (word: RegExp) => {
    const list: { from: number; to: number; head: string }[] = [];
    all.forEach((x, i) => {
      if (x.kind !== 'word' || !word.test(x.text)) return;
      let j = i + 1;
      if (t(j) === '(') while (j < all.length && !(t(j) === ')' && all[j].depth === x.depth)) j++;
      while (j < all.length && t(j) !== '{' && t(j) !== ';') j++;
      if (t(j) !== '{') return;
      const d = all[j].depth;
      let k = j + 1;
      while (k < all.length && !(t(k) === '}' && all[k].depth === d)) k++;
      list.push({ from: i, to: k, head: x.text });
    });
    return list;
  };
  const inTry = spans(/^try$/);
  const loops = spans(/^(for|while|do)$/);
  let calls = 0;

  all.forEach((x, i) => {
    const [before, after] = [t(i - 1), t(i + 1)];
    if (x.kind === 'template') {
      first('template', () => add(x, 'error', 'Newer JavaScript', 'The engine doesn’t know texts in backticks. Use quotes, and + to put values in.'));
      return;
    }
    if (x.kind === 'sign') {
      if (x.text === '=>') first('=>', () => add(x, 'error', 'Newer JavaScript', 'The engine doesn’t know =>. Write function (x) { return …; }.'));
      if (x.text === '...' || x.text === '??' || x.text === '?.' || x.text === '**') first(x.text, () => add(x, 'error', 'Newer JavaScript', `The engine doesn’t know ${x.text}.`));
      if (x.text === '~' || x.text === '>>>') first(x.text, () => add(x, 'warning', 'Numbers', `${x.text} fails with “Arithmetic operation resulted in an overflow” when a number is below 0 or at 2,147,483,648 or more. Work in halves of 16 bits, or with Math.floor.`));
      if ((x.text === '<<' || x.text === '^' || x.text === '&' || x.text === '|') && (all[i + 1]?.kind === 'num' || all[i - 1]?.kind === 'num' || /[\])]/.test(before))) first('bits', () => add(x, 'tip', 'Numbers', `Working with bits (${x.text}) fails with “Arithmetic operation resulted in an overflow” when a number is below 0 or at 2,147,483,648 or more.`));
      // if (a = b)
      if (x.text === '=' && x.depth > 0) {
        let j = i - 1;
        while (j >= 0 && all[j].depth >= x.depth) j--;
        if (t(j) === '(' && t(j - 1) === 'if' && t(j + 1) !== '(' && all[j].depth === x.depth - 1) add(x, 'warning', 'Conditions', 'This gives a value instead of comparing. Use == to compare.', { label: 'Write ==', edits: [{ from: x.from, to: x.to, text: '==' }] });
      }
      return;
    }
    if (x.kind !== 'word') return;
    const w = x.text;
    const isCall = after === '(';
    const property = before === '.';
    const label = after === ':' && before !== '?';
    if (!property && !label) {
      if ((w === 'let' || w === 'const') && all[i + 1] && (all[i + 1].kind === 'word' || /[[{]/.test(after)) && after !== 'in') add(x, 'error', 'Newer JavaScript', `The engine doesn’t know ${w}. Use var.`, { label: 'Write var', edits: [{ from: x.from, to: x.to, text: 'var' }] });
      if (w === 'class' && all[i + 1]?.kind === 'word') add(x, 'error', 'Newer JavaScript', 'The engine doesn’t know class. Use functions.');
      if ((w === 'async' && after === 'function') || (w === 'await' && all[i + 1]?.kind === 'word')) first('async', () => add(x, 'error', 'Newer JavaScript', `The engine doesn’t know ${w}. Everything runs one after the other here.`));
      if (w === 'of' && all[i - 1]?.kind === 'word' && /^(var|let|const)$/.test(t(i - 2)) && t(i - 3) === '(') add(x, 'error', 'Newer JavaScript', 'The engine doesn’t know for … of. Count with for (var i = 0; …).');
      if (/^(fetch|XMLHttpRequest|setTimeout|setInterval|console|window|document|localStorage|alert|require|Promise|Map|Set|Symbol)$/.test(w) && !own.has(w) && (isCall || after === '.' || before === 'new')) first(w, () => add(x, 'error', 'Newer JavaScript', `There’s no ${w} on the server.${w === 'console' ? ' Use Write().' : w === 'fetch' || w === 'XMLHttpRequest' ? ' Use Script.Util.HttpRequest.' : ''}`));
      if (!loads && CORE.has(w) && !own.has(w) && (isCall || after === '.') && before !== 'function') first('load', () => add(x, 'error', 'Core library', `${w} comes from the Core library, and nothing here loads it. Start with Platform.Load("Core", "1.1.5").`, { label: 'Load the Core library', edits: [{ from: parts[0].from, to: parts[0].from, text: `${/^\s*\n/.test(text.slice(parts[0].from)) ? '\n' : ''}Platform.Load("Core", "1.1.5");${/^\s*\n/.test(text.slice(parts[0].from)) ? '' : '\n'}` }] }));
      if (STATIC[w] && after === '.' && STATIC[w].includes(t(i + 2)) && !own.has(t(i + 2)) && !(w === 'JSON' && own.has('JSON'))) first(`${w}.${t(i + 2)}`, () => add({ from: x.from, to: all[i + 2].to }, w === 'JSON' ? 'warning' : 'error', 'Newer JavaScript', `${w}.${t(i + 2)} isn’t in this engine.${w === 'JSON' ? ` Use ${t(i + 2) === 'parse' ? 'Platform.Function.ParseJSON(text + "")' : 'Stringify(value)'}.` : ''}`));
    }
    if (property && isCall && NEWER[w] && !own.has(w) && !['api', 'prox', 'proxy'].includes(t(i - 2))) first(`.${w}`, () => add(x, 'warning', 'Newer JavaScript', `.${w}() isn’t in this engine. ${NEWER[w] === 'text' && w.startsWith('trim') ? 'Use replace(/^\\s+|\\s+$/g, "").' : 'Write it as a for loop, or add it yourself first.'}`));

    // Platform.Function.X and its relatives.
    if (w === 'Platform' && after === '.' && t(i + 3) === '.') {
      const full = `Platform.${t(i + 2)}.${t(i + 4)}`;
      const at = { from: x.from, to: all[i + 4]?.to ?? x.to };
      const low = [...SSJS.keys()].find((k) => k.toLowerCase() === full.toLowerCase());
      if (t(i + 5) === '(' && !SSJS.has(full) && /^(Function|Variable|Response|Request|Recipient)$/.test(t(i + 2))) {
        const near = low ?? nearest(full, SSJS.keys());
        if (low) add(at, 'warning', 'Functions', `It’s written ${low}. Capital letters matter in SSJS.`, { label: `Write ${low}`, edits: [{ ...at, text: low }] });
        else add(at, 'warning', 'Functions', `Salesforce’s documentation has no ${full}.${near ? ` Did you mean ${near}?` : ' For an AMPscript function, use Platform.Function.TreatAsContent.'}`);
      }
      if (/^(Response)$/.test(t(i + 2)) && t(i + 4) === 'Redirect' && inTry.some((s) => i > s.from && i < s.to)) add(at, 'warning', 'Errors', 'Redirect inside try stops with an error of its own, which lands in catch. Redirect after the try, or let that error pass.');
      if (t(i + 2) === 'Function' && /^Lookup(Ordered)?Rows$/.test(t(i + 4))) first('2000', () => add(at, 'tip', 'Many rows', 'This gives 2,000 rows at most, and doesn’t say when there are more.'));
    }
    if (isCall && WRITES.test(w)) calls++;
    // de.Rows.Retrieve()
    if (w === 'Rows' && property && after === '.' && t(i + 2) === 'Retrieve') first('2500', () => add({ from: x.from, to: all[i + 2].to }, 'warning', 'Many rows', 'Rows.Retrieve gives 2,500 rows at most, and doesn’t say when there are more. Use WSProxy with getNextBatch for more.'));
    if (w === 'retrieve' && property && isCall && !/HasMoreRows|getNextBatch/i.test(text)) first('more', () => add(x, 'warning', 'Many rows', 'This gives 2,500 rows at most. Read the rest with getNextBatch while HasMoreRows is true.'));
    if (w === 'Date' && before === 'new' && after === '(' && t(i + 2) === ')') first('date', () => add({ from: all[i - 1].from, to: all[i + 2].to }, 'tip', 'Dates', 'This is Marketing Cloud’s time: US Central, UTC−6, the whole year. Data extensions store times that way too, and a date with Z at its end is changed to it.'));

    // AMPscript's variables.
    if (w === 'Variable' && after === '.' && all[i + 4]?.kind === 'str') {
      const name = t(i + 4).slice(1, -1).toLowerCase();
      if (t(i + 2) === 'SetValue') setNames.add(name);
      else if (t(i + 2) === 'GetValue' && program && !setNames.has(name) && !/ContentBlockBy|TreatAsContent/i.test(text)) add(all[i + 4], 'warning', 'Variables', `Nothing before this sets the AMPscript variable ${t(i + 4).slice(1, -1)}, so it’s empty.`);
    }
    // What visitors type.
    if (/^(GetQueryStringParameter|GetFormField|GetCookieValue|GetRequestHeader)$/.test(w) && isCall) {
      let j = i;
      while (j >= 0 && (all[j].kind === 'word' || t(j) === '.')) j--;
      if (t(j) === '=' && all[j - 1]?.kind === 'word') typed.add(t(j - 1));
      if (t(j) === '(' && t(j - 1) === 'Write') add({ from: all[j - 1].from, to: x.to }, 'warning', 'What visitors type', 'This writes what a visitor typed into the page as it is. A link could put a script in your page. Take < > " out first.');
    }
    if (w === 'Write' && isCall && typed.has(t(i + 2)) && t(i + 3) === ')') add(all[i + 2], 'warning', 'What visitors type', 'This writes what a visitor typed into the page as it is. A link could put a script in your page. Take < > " out first.');
    if (w === 'TreatAsContent' && isCall) {
      let depth = 0;
      for (let j = i + 1; j < all.length; j++) {
        if (t(j) === '(') depth++;
        if (t(j) === ')' && --depth === 0) break;
        if (all[j].kind === 'word' && typed.has(t(j)) && t(j - 1) !== '.') {
          add(all[j], 'error', 'What visitors type', 'This runs what a visitor typed as AMPscript. Anybody could read or change your data extensions with it. Set it with Platform.Variable.SetValue, and read that in the AMPscript.');
          break;
        }
      }
    }
  });

  if (calls && !tries) add(all[0], 'tip', 'Errors', 'Nothing here catches errors. When a call fails, a script activity only says “A runtime error occurred”, and a page shows an error. Put the calls in try { … } catch (e) { Write(Stringify(e)); }.');
  // Loops that call something for each row, in a script activity.
  if (place !== 'page' && place !== 'email') {
    for (const l of loops) {
      const inside = all.slice(l.from, l.to + 1);
      const slow = inside.find((x, i) => x.kind === 'word' && inside[i + 1]?.text === '(' && WRITES.test(x.text));
      if (!slow || /getTime|30 ?\*|minutes|deadline|elapsed/i.test(text)) continue;
      add(slow, 'tip', 'Long runs', 'This runs once for each round of a loop. A script activity is stopped after 30 minutes, in the middle of its work. Stop yourself before that by looking at the time, or write rows in batches.');
      break;
    }
  }
  // One name used both ways.
  const names = new Map<string, Span>();
  const keys = new Set<string>();
  all.forEach((x, i) => {
    if (/^(Lookup|LookupRows|LookupOrderedRows|InsertData|UpdateData|UpsertData|DeleteData)$/.test(x.text) && t(i + 1) === '(') names.set(t(i + 2), all[i + 2]);
    if (x.text === 'Init' && t(i - 2) === 'DataExtension') keys.add(t(i + 2));
    if (x.kind === 'str' && /^["']DataExtensionObject\[$/.test(x.text) && t(i + 1) === '+') keys.add(t(i + 2));
  });
  for (const [n, at] of names) if (keys.has(n) && at) add(at, 'tip', 'Names and keys', 'This is used as a data extension’s name here, and as its customer key elsewhere. Lookup and InsertData take the name, DataExtension.Init and WSProxy the key. It works only while both are the same.');
  return out;
}

/** The calls a script would make, as far as they can be read without running it. */
export function ssjsCalls(text: string, parts: Span[]): { from: number; to: number; name: string; args: string; does: 'writes' | 'calls' | 'reads' }[] {
  const out: ReturnType<typeof ssjsCalls> = [];
  const all = jsWords(onlySsjs(text, parts), 0, text.length);
  all.forEach((x, i) => {
    if (x.kind !== 'word' || all[i + 1]?.text !== '(') return;
    const write = WRITES.test(x.text) || /^(Add|Update|Remove|Upsert|Unsubscribe|Send|Perform)$/.test(x.text);
    const read = /^(Lookup|LookupRows|LookupOrderedRows|Retrieve|retrieve|getNextBatch|Init|HttpRequest|HttpGet)$/.test(x.text);
    if (!write && !read) return;
    let j = i;
    while (j > 0 && (all[j - 1].text === '.' || (all[j].text === '.' && all[j - 1].kind === 'word'))) j--;
    let k = i + 1;
    while (k < all.length && !(all[k].text === ')' && all[k].depth === x.depth)) k++;
    const end = all[Math.min(k, all.length - 1)];
    out.push({ from: all[j].from, to: end.to, name: text.slice(all[j].from, x.to), args: text.slice(all[i + 1].to, end.from).replace(/\s+/g, ' ').trim(), does: /^(HTTPPost|HTTPGet|send|HttpRequest|HttpGet)$/.test(x.text) ? 'calls' : write ? 'writes' : 'reads' });
  });
  return out;
}
