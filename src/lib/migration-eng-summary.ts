// The move from Marketing Cloud Engagement on paper: two pages for who pays for it, and the sheets of the workbook.

import { esc, htmlPage, htmlTable } from './document';
import { choiceOf, DECISIONS, goes, type Migration } from './migration';
import { factOf } from './migration-eng';
import { entryPart, FITS, partRows } from './migration-eng-journey';
import { engNeeds, SHAPES, whoIsWho } from './migration-eng-needs';
import { draftSql, FATES, hoursOf, KINDS_IN_ORDER, ROLES, type EngFacts } from './migration-eng-rules';
import { closing, hoursIn, overlaps, proposeWaves, type Wave } from './migration-eng-waves';
import { READ_ON, SAID } from './migration-eng-sources';
import { ruleOf } from './migration-rules';
import type { Sheet } from './migration-xlsx';
import type { Cell } from './soql';

const whole = (n: number) => Math.round(n).toLocaleString('en');
const things = (n: number, one: string, many: string) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
/** What was decided, else what's suggested. */
const planned = (m: Migration, f: EngFacts, k: string) => {
  const c = choiceOf(m, k).decision;
  return c !== 'open' ? c : f.seen.get(k)?.use === 'dead' ? 'leave' : (f.verdicts.get(k)?.decision ?? 'open');
};
/** The waves people chose; as long as there are none, those the app proposes. */
export function wavesOf(m: Migration, f: EngFacts): { proposed: boolean; list: Pick<Wave, 'n' | 'journeys' | 'hours' | 'why'>[] } {
  const chosen = [...f.by.keys()].filter((k) => goes(choiceOf(m, k)) && choiceOf(m, k).wave);
  if (!chosen.some((k) => k.includes(':journey:'))) return { proposed: true, list: proposeWaves(m, f) };
  const by = new Map<number, string[]>();
  for (const k of chosen) by.set(choiceOf(m, k).wave, [...(by.get(choiceOf(m, k).wave) ?? []), k]);
  return { proposed: false, list: [...by].sort(([a], [b]) => a - b).map(([n, keys]) => ({ n, why: '', journeys: keys.filter((k) => k.includes(':journey:')), hours: hoursIn(m, f, keys) })) };
}

export interface Risk {
  title: string;
  text: string;
}
export function risksOf(m: Migration, f: EngFacts): Risk[] {
  const who = whoIsWho(f.eng.keys);
  const live = new Set(f.eng.lookups.filter((l) => f.seen.get(l.asset)?.use !== 'dead').map((l) => l.asset));
  const shared = overlaps(m, f).filter((o) => !o.sends);
  const ends = closing(f);
  const n = (id: string) => ends.find((x) => x.id === id)?.n ?? 0;
  return [
    ...(who.verdict === 'same' ? [] : [{ title: who.title, text: who.text }]),
    ...(live.size ? [{ title: `${things(live.size, 'text looks', 'texts look')} something up while it’s sent`, text: 'What’s looked up has to be in Data Cloud first. This decides how long the first waves take.' }] : []),
    ...(shared.length ? [{ title: `${things(shared.length, 'audience gets', 'audiences get')} messages from several journeys`, text: 'While both run, one side has to send for each of them, or people get everything twice.' }] : []),
    { title: 'New sending addresses have to be warmed up', text: `${SAID.warmUp.words} ${SAID.domains.words}` },
    { title: 'Opt-outs go first', text: 'Nobody who said no may get a message from the new side. They’re moved before the first wave, and again on the day.' },
    ...(n('history') ? [{ title: `${things(n('history'), 'query may look', 'queries may look')} back further than history comes over`, text: SAID.history.words }] : []),
    ...(n('pages') || n('callers') ? [{ title: 'Addresses stop when the account closes', text: `${things(n('pages'), 'page', 'pages')} and ${things(n('callers'), 'link with another system', 'links with other systems')} need a new address before that. So do the links in emails already sent.` }] : []),
    ...(f.eng.unread.length ? [{ title: 'Some of it couldn’t be read', text: `${f.eng.unread.slice(0, 3).join(' ')}${f.eng.unread.length > 3 ? ` And ${f.eng.unread.length - 3} more.` : ''}` }] : []),
  ];
}

export function engSummary(m: Migration, f: EngFacts, now = new Date()): string {
  const keys = [...f.by.keys()];
  const all = hoursIn(m, f, keys);
  const open = keys.filter((k) => choiceOf(m, k).decision === 'open').length;
  const of = (d: string, kind = '') => keys.filter((k) => planned(m, f, k) === d && (!kind || f.by.get(k)!.kind === kind)).length;
  const journeys = keys.filter((k) => f.by.get(k)!.kind === 'journey');
  const { proposed, list } = wavesOf(m, f);
  const rest = all - list.reduce((n, w) => n + w.hours, 0);
  const kinds = KINDS_IN_ORDER.flatMap((kind) => {
    const own = keys.filter((k) => f.by.get(k)!.kind === kind);
    const left = own.filter((k) => planned(m, f, k) === 'leave').length;
    return own.length ? [[ruleOf(kind).many, own.length, own.length - left, left, whole(hoursIn(m, f, own))]] : [];
  });
  const names = (w: Pick<Wave, 'journeys'>) => { const x = w.journeys.map((k) => f.by.get(k)?.name ?? k); return x.length > 4 ? `${x.slice(0, 4).join(', ')} and ${x.length - 4} more` : x.join(', ') || 'No journey: what’s left'; };
  const p = (s: string, quiet = false) => `<p${quiet ? ' class="quiet"' : ''}>${esc(s)}</p>`;
  return htmlPage(
    m.name,
    [
      `<h1>${esc(m.name)}</h1>`,
      p(`From Marketing Cloud Engagement (${f.eng.units.join(', ')}) to Marketing Cloud Next. ${now.toISOString().slice(0, 10)}`, true),
      '<h2>In short</h2>',
      p(`${things(journeys.length, 'journey', 'journeys')} and ${things(keys.length - journeys.length, 'other thing', 'other things')} were read. ${things(of('rebuild', 'journey') + of('move', 'journey'), 'journey is', 'journeys are')} rebuilt as flows, ${things(of('bridge', 'journey'), 'stays', 'stay')} in Engagement and ${of('bridge', 'journey') === 1 ? 'gets its' : 'get their'} people from Data Cloud, ${things(of('leave', 'journey'), 'is', 'are')} left behind.`),
      p(`The work is about ${whole(all)} hours, or ${whole(all / 7)} working days, in ${things(list.length, 'wave', 'waves')}. Testing with the business, texts and design aren’t in it.`),
      ...(open ? [p(`${things(open, 'thing isn’t', 'things aren’t')} decided yet. For those, this counts what the app suggests.`, true)] : []),
      p(`${SAID.stays.words}`, true),
      '<h2>The waves</h2>',
      ...(proposed ? [p('Proposed by the app. Nobody has confirmed them yet.', true)] : []),
      htmlTable(['Wave', 'Journeys', 'Hours'], [...list.map((w) => [w.n, names(w), whole(w.hours)]), ...(rest >= 1 ? [['No wave yet', 'Everything else that goes over', whole(rest)]] : [])]),
      '<h2>What there is, and what the work is</h2>',
      htmlTable(['What', 'Read', 'Goes on', 'Left behind', 'Hours'], kinds),
      '<h2>What can go wrong</h2>',
      ...risksOf(m, f).map((r) => `<p><strong>${esc(r.title)}.</strong> ${esc(r.text)}</p>`),
      p(`The hours are a first guess by rules, changed where someone knew better. What this says about Marketing Cloud Next is from Salesforce’s documentation, read on ${READ_ON}.`, true),
    ].join('\n'),
  );
}

/** A cell of a workbook holds 32,767 letters. */
const cell = (s: string) => (s.length > 32_000 ? `${s.slice(0, 32_000)}…` : s);
export function engSheets(m: Migration, f: EngFacts): Sheet[] {
  const name = (k: string) => f.by.get(k)?.name ?? k.replace(/^name:/, '');
  const word = (k: string) => { const c = choiceOf(m, k).decision; return DECISIONS[c === 'open' ? planned(m, f, k) : c].replace('…', ''); };
  const journeys = Object.entries(f.eng.journeys);
  const own = [...f.by].sort(([, a], [, b]) => KINDS_IN_ORDER.indexOf(a.kind) - KINDS_IN_ORDER.indexOf(b.kind) || a.name.localeCompare(b.name));
  const wave = new Map(proposeWaves(m, f).flatMap((w) => w.keys.map((k) => [k, w.n] as const)));
  const sheets: Sheet[] = [
    { name: 'Effort', columns: ['Kind', 'Name', 'Business unit', 'Use', 'Decision', 'Decided', 'It becomes', 'Why', 'Hours', 'Hours by', 'Wave', 'Proposed wave'], rows: own.map(([k, a]): Cell[] => [ruleOf(a.kind).one, a.name, factOf(a, 'Business unit'), f.seen.get(k)?.why ?? '', word(k), choiceOf(m, k).decision === 'open' ? 'No, suggested' : 'Yes', f.verdicts.get(k)?.becomes ?? '', f.verdicts.get(k)?.why ?? '', hoursOf(m, f, k), choiceOf(m, k).hours === undefined ? 'The app' : 'A person', choiceOf(m, k).wave || '', wave.get(k) ?? '']) },
    { name: 'What each data extension is', columns: ['Data extension', 'What it is', 'Why', 'Said by', 'It becomes', 'Rows', 'Sendable', 'Filled by', 'Journeys that start from it'], rows: Object.entries(f.eng.tables).map(([k, t]): Cell[] => { const r = f.roles.get(k)!; return [t.name, ROLES[r.role].word, r.why, r.said ? 'A person' : 'The app', ROLES[r.role].becomes, t.rows, t.sendable ? 'Yes' : 'No', t.filled.map((x) => name(x.asset)).join('\n'), t.entries.map(name).join('\n')]; }) },
    { name: 'Columns needed', columns: ['Column', 'Data extension', 'Type', 'For', 'Used by', 'In Salesforce'], rows: engNeeds(m, f).map((n): Cell[] => [n.label, n.from.object, n.from.type ?? '', [...new Set(n.uses.map((u) => ({ audience: 'Audience', text: 'Text', decision: 'Decision', flow: 'Flow' })[u.how]))].join(', '), cell([...new Set(n.uses.map((u) => name(u.asset)))].join('\n')), n.crm.map((c) => `${c.object}.${c.field}`).join('\n')]) },
    { name: 'Journey steps', columns: ['Journey', 'Decision', 'Step', 'How often', 'Equal', 'In a flow', 'What’s different'], rows: journeys.flatMap(([k, j]) => [{ what: `Start: ${j.entry.words}`, n: 1, part: entryPart(j) }, ...partRows(j)].map((r): Cell[] => [name(k), word(k), r.what, r.n, FITS[r.part.fit], r.part.next, r.part.how])) },
    { name: 'Query drafts', columns: ['Query', 'It becomes', 'Why', 'First draft', 'To finish'], rows: Object.keys(f.eng.queries).map((k): Cell[] => { const g = f.fates.get(k)!; const d = g.fate === 'nothing' ? null : draftSql(f.by.get(k)?.detail?.sql ?? '', g.fate); return [name(k), FATES[g.fate].word, g.why, cell(d?.sql ?? ''), d?.notes.join('\n') ?? '']; }) },
    { name: 'Keys', columns: ['Data extension', 'Column', 'Looked at', ...Object.values(SHAPES)], rows: f.eng.keys.map((l): Cell[] => [name(l.table), l.column, l.looked, ...(Object.keys(SHAPES) as (keyof typeof SHAPES)[]).map((s) => l.shapes[s] ?? 0)]) },
    { name: 'Shared audiences', columns: ['Audience', 'Who sends while both run', 'Journeys'], rows: overlaps(m, f).map((o): Cell[] => [o.name, o.sends === 'next' ? 'Marketing Cloud Next' : o.sends ? 'Engagement' : 'Not decided', o.journeys.map((j) => j.name).join('\n')]) },
    { name: 'When the account closes', columns: ['What stops', 'How many', 'What to do', 'Where'], rows: closing(f).map((c): Cell[] => [c.title, c.n, c.text, cell(c.names.join('\n'))]) },
    { name: 'Not read', columns: ['What'], rows: f.eng.unread.map((u): Cell[] => [u]) },
    { name: 'Sources', columns: ['What Salesforce says', 'Page', 'Address', 'Read on'], rows: Object.values(SAID).map((s): Cell[] => [s.words, s.title, s.url, READ_ON]) },
  ];
  return sheets.filter((s) => s.rows.length);
}
