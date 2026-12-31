// The way with Package Manager, for accounts where nothing can be written from outside: what
// to choose for each item when a package is deployed, and a small script that sets those
// choices in the browser. The script is made from the package, touches nothing but the
// dropdowns, and first only shows what it would do.

import { packageData, type Opened } from './journey-model';
import type { Pick, State } from './journey-move';
import { text } from './marketing';

export type Action = 'use' | 'update' | 'create';
/** The words in Package Manager's dropdown. */
export const ACTIONS: Record<Action, string> = { use: 'Use current installed item', update: 'Update with package item', create: 'Create a new item' };

export type ItemKind = 'journey' | 'entry' | 'answer event' | 'answer table' | 'table' | 'message' | 'other';
export interface Item {
  id: string;
  kind: ItemKind;
  /** Package Manager's word for it, where that's known. '' otherwise. */
  type: string;
  name: string;
  /** Tried in this order: the first one the dropdown offers. */
  want: Action[];
  why: string;
}
const LISTENER = 'WaitUntilChatResponse';

/** What to choose for every item of a package. `again` when the journey was deployed there before, `messages` what comparing each message came to and what the person picked. */
export function itemsOf(o: Opened, again: boolean, messages: Map<string, { state: State; pick: Pick }>): Item[] {
  const out: Item[] = [];
  const add = (id: string, kind: ItemKind, type: string, name: string, want: Action[], why: string) => out.push({ id, kind, type, name: name || 'No name', want, why });
  for (const [id, j] of packageData(o.doc, 'journeys')) add(id, 'journey', 'Journey', text(j.name), again ? ['update'] : ['create'], again ? 'It becomes a new version of the one there. A second journey would write to everybody twice.' : 'It’s the first time in this business unit.');
  const events = packageData(o.doc, 'eventDefinitions');
  const answers = new Set(events.filter(([, e]) => text(e.type) === LISTENER).map(([, e]) => text(e.dataExtensionId).toLowerCase()));
  for (const [id, e] of events)
    if (text(e.type) === LISTENER) add(id, 'answer event', 'Event Definition', text(e.name), ['create'], 'Every wait needs an event of its own, each time.');
    else add(id, 'entry', 'Event Definition', text(e.name), ['use', 'create'], 'Every message reads its number from the entry. A new one breaks them all.');
  for (const kind of ['dataExtensions', 'sharedDataExtensions'])
    for (const [id, x] of packageData(o.doc, kind))
      if (answers.has(id.toLowerCase())) add(id, 'answer table', '', text(x.name), ['create'], 'It belongs to the fresh event of a wait.');
      else add(id, 'table', '', text(x.name), ['use', 'create'], 'The one there has the people in it.');
  for (const [id, a] of packageData(o.doc, 'assets')) {
    const { state, pick } = messages.get(id) ?? { state: 'unknown', pick: 'none' };
    const why = pick === 'update' ? 'It’s another one now.' : state === 'different' ? 'It’s different there. Pick “Update” above if yours is the right one.' : state === 'same' ? 'It’s the same as there.' : state === 'missing' ? 'It isn’t there yet.' : 'Not compared. Update it if you changed it since the last time.';
    add(id, 'message', '', text(a.name), [pick === 'update' ? 'update' : 'use', 'create'], why);
  }
  const rest = Object.keys((o.doc.entities ?? {}) as object).filter((k) => !['journeys', 'eventDefinitions', 'dataExtensions', 'sharedDataExtensions', 'assets', 'attributeSets', 'attributeRelationships'].includes(k));
  for (const kind of rest) for (const [id, x] of packageData(o.doc, kind)) add(id, 'other', '', text(x.name) || text(x.definitionName), ['use', 'create'], kind === 'attributeGroups' ? 'Attribute groups are shared by all journeys.' : 'What’s there is used by others too.');
  return out;
}

/** What the script says before it starts, with the package it was made for. */
const HEAD = (name: string, show: boolean) => `/* Package Manager, step “Items”: the choices for the package ${name.replace(/\*\//g, '* /')}.
   Made by OreiOne for this package. ${show ? 'This one ONLY SHOWS what it would choose.' : 'It sets the Action dropdowns and nothing else.'}
   It doesn't press Deploy, and it sends nothing anywhere. */`;

const BODY = String.raw`(async function () {
  var WORDS = { use: 'Use current installed item', update: 'Update with package item', create: 'Create a new item' };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var until = async function (look, ms) { var t = Date.now(); for (;;) { var v = look(); if (v) return v; if (Date.now() - t > ms) return null; await sleep(50); } };
  var norm = function (s) { return (s || '').replace(/\s+/g, ' ').trim(); };
  var fire = function (el, type, more) { var win = el.ownerDocument.defaultView; el.dispatchEvent(new (type.indexOf('key') === 0 ? win.KeyboardEvent : win.MouseEvent)(type, Object.assign({ bubbles: true, cancelable: true, view: win }, more))); };
  var press = function (el) { fire(el, 'mousedown'); fire(el, 'mouseup'); el.click(); };

  // The table can be in a frame of the page.
  var docs = [document];
  document.querySelectorAll('iframe').forEach(function (f) { try { if (f.contentDocument) docs.push(f.contentDocument); } catch (e) { /* another site's frame */ } });
  var doc = docs.find(function (d) { return d.querySelector('#review-content-table'); });
  if (!doc) { console.error('The table of items isn’t here. Open the step with the list of items. If you’re there, choose the frame of Package Manager in the list at the top of the console (it says “top”), and paste again.'); return; }

  var options = function () { return Array.from(doc.querySelectorAll('[role="option"]')).filter(function (o) { return o.getClientRects().length && !o.querySelector('[role="option"]'); }); };
  var isOpen = function (input) { return (input.closest('[role="combobox"]') || input).getAttribute('aria-expanded') === 'true' || options().length > 0; };
  var close = async function (input) {
    if (!isOpen(input)) return;
    fire(input, 'keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27 });
    if (await until(function () { return !isOpen(input); }, 400)) return;
    press(input);
    if (await until(function () { return !isOpen(input); }, 400)) return;
    press(doc.body);
    await until(function () { return !isOpen(input); }, 400);
  };
  // Which rule a row has. A journey and an event are told by their type, the rest by the name.
  var ruleFor = function (name, type) {
    var known = /^(Journey|Event Definition)$/i.test(type);
    var same = RULES.filter(function (r) { return r.name === name && (known ? r.type.toLowerCase() === type.toLowerCase() : !r.type); });
    if (!same.length) return { why: 'not in this package, left as it is' };
    if (same.some(function (r) { return r.want.join() !== same[0].want.join(); })) return { why: 'BY HAND: two items have this name' };
    return same[0];
  };

  var rows = Array.from(doc.querySelectorAll('#review-content-table tbody tr')).map(function (tr) {
    var cell = function (label) { var td = tr.querySelector('td[data-label="' + label + '"]'); return norm(td && td.textContent); };
    var input = tr.querySelector('input[id$="/deploy-action"]');
    return input && { id: input.id, name: cell('Name'), type: cell('Type') };
  }).filter(Boolean);
  var log = [];
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var input = doc.getElementById(row.id);
    var rule = ruleFor(row.name, row.type);
    var line = { name: row.name, type: row.type, before: input ? input.value : '', after: input ? input.value : '', result: 'right already' };
    log.push(line);
    if (!rule.want) { line.result = rule.why; continue; }
    var want = rule.want.map(function (w) { return WORDS[w]; });
    if (!input || line.before === want[0]) continue;
    if (SHOW_ONLY) { line.result = 'would choose: ' + want.join(', or else '); continue; }
    input.scrollIntoView({ block: 'center' });
    press(input);
    var open = await until(function () { var o = options(); return o.length ? o : null; }, 2500);
    if (!open) { line.result = 'BY HAND: the dropdown didn’t open'; await close(input); continue; }
    var offered = open.map(function (o) { return o.closest('[aria-disabled="true"], [disabled], .slds-is-disabled') ? '' : norm(o.textContent); });
    var target = want.find(function (w) { return offered.indexOf(w) >= 0; });
    if (!target) { line.result = 'BY HAND: it doesn’t offer “' + want[0] + '”'; await close(input); continue; }
    if (target === line.before) { await close(input); continue; }
    press(open[offered.indexOf(target)]);
    var done = await until(function () { input = doc.getElementById(row.id); return input && input.value === target; }, 2500);
    line.after = input ? input.value : '?';
    line.result = done ? 'CHANGED' : 'BY HAND: “' + target + '” didn’t stay';
    await close(input || doc.body);
    await sleep(60);
  }

  var hand = log.filter(function (l) { return l.result.indexOf('BY HAND') === 0; });
  var missing = RULES.filter(function (r) { return !log.some(function (l) { return l.name === r.name; }); });
  console.table(log.filter(function (l) { return l.result !== 'right already'; }));
  console.log('%c' + (SHOW_ONLY ? 'Only shown, nothing was changed: ' : 'Done: ') + rows.length + ' items, ' + log.filter(function (l) { return l.result === 'CHANGED'; }).length + ' changed, ' + hand.length + ' to do by hand.', 'font-weight:bold;color:' + (hand.length ? 'red' : 'green'));
  if (missing.length) console.warn(missing.length + ' items of the package aren’t in this list. Show all rows of the table, and check that it’s the package ' + PACKAGE + '.');
  var journey = log.filter(function (l) { return /^Journey$/i.test(l.type) && l.result.indexOf('BY HAND') === 0; });
  if (journey.length) console.error('STOP: the journey can’t be set the right way. Don’t deploy before you know why: a second journey writes to everybody twice.');
  return { shown: SHOW_ONLY, items: log, byHand: hand.length };
})();`;

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
/** The script for the browser's console. With `show` it only says what it would choose. */
export function scriptFor(name: string, items: Item[], show: boolean): string {
  const rules = [...new Map(items.map((i) => ({ type: i.type, name: norm(i.name), want: i.want })).map((r) => [JSON.stringify(r), r])).values()];
  return `${HEAD(name, show)}\nvar SHOW_ONLY = ${String(show)};\nvar PACKAGE = ${JSON.stringify(name)};\nvar RULES = [\n${rules.map((r) => `  ${JSON.stringify(r)}`).join(',\n')}\n];\n${BODY}\n`;
}

export const HOW_TO = [
  'In the target business unit, open Package Manager, upload the package, and pick the WhatsApp account when it asks.',
  'Go on to the step that lists every item with an Action dropdown. Show all rows, so none is on a second page.',
  'Open the browser’s console: View, Developer, JavaScript Console in Chrome. If the browser asks before pasting, type what it asks for.',
  'Copy the script that only shows, paste it and press Return. Read its table.',
  'When it’s right, copy the script that sets the choices, and paste that one. Set by hand what it lists as “BY HAND”.',
  'Look at the journey’s row yourself before you press Deploy. The script never presses it.',
];
