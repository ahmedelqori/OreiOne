// A journey as a flow: what each kind of step has as its equal in Marketing Cloud Next, and a draft of the flow with
// the parts whose equal is sure. Everything else is in the draft as a step called “To do”, so nothing gets lost.

import type { EngJourney, EngStep, Engagement } from './migration-eng';
import { condWords, isGroup, refsIn, testsOf, type Cond, type Op, type Ref, type Test } from './journey-model';
import { stepType } from './marketing';
import { esc, indent, value } from './migration-flow';

/** same: an element does the same. other: it's done another way. none: nothing documented does it. */
export type Fit = 'same' | 'other' | 'none';
export const FITS: Record<Fit, string> = { same: 'Has an equal', other: 'Done another way', none: 'No equal' };
export interface Part {
  fit: Fit;
  /** The element or feature there, by its name in Flow Builder. */
  next: string;
  how: string;
}
const part = (fit: Fit, next: string, how: string): Part => ({ fit, next, how });

/** From Salesforce's list of flow elements for marketing and its list of automation events. See SOURCES. */
const PARTS: [RegExp, Part][] = [
  [/^EMAIL/, part('same', 'Send Email Message', 'The email is made in a workspace first. “Send Marketing Cloud Engagement Email” can send the one you have, until then.')],
  [/^SMS/, part('same', 'Send SMS Message', 'It needs a sender code of its own in Marketing Cloud Next.')],
  [/^WHATSAPP/, part('same', 'Send WhatsApp Message', 'The template has to be there and approved.')],
  [/^PUSHNOTIFICATION/, part('other', 'Send Mobile App Message', 'Only in flows that start from an audience, and only to people with the new version of the app.')],
  [/^INAPP/, part('other', 'Send Mobile In-App Message', 'Only in flows that start from an audience, and only to people with the new version of the app.')],
  [/^PUSHINBOX/, part('none', '', 'Mobile app messaging doesn’t support Inbox messages. They stay in MobilePush.')],
  [/LINE/, part('none', '', 'LINE isn’t among the messages a flow can send.')],
  [/^WAITUNTILCHATRESPONSE/, part('other', 'Wait Until Event: WhatsApp Response, then a Decision', 'The wait goes on when somebody answers. Which answer it was is a decision after it.')],
  [/^WAITUNTILPUSHENGAGEMENT/, part('other', 'Wait Until Event', 'Take the event for a push from the event library, or make a custom one.')],
  [/^WAITUNTILAPI/, part('other', 'Wait Until Event', 'What the other system sends has to come in as an event first: as a custom engagement signal, or as a change of a record.')],
  [/^STOWAIT/, part('other', 'Send-time optimization in the message', 'It’s a setting of Send Email Message, not a step.')],
  [/^WAIT/, part('same', 'Wait for Amount of Time, or Wait Until Date', 'The same wait.')],
  [/^ENGAGEMENTDECISION/, part('other', 'Wait Until Event: Email Open or Email Link Click', 'The flow waits for the event, with a time limit. Who did it goes one way, the others the other.')],
  [/^EINSTEIN/, part('other', 'Einstein Decision', 'It routes people by engagement frequency or score.')],
  [/^MULTICRITERIADECISION/, part('same', 'Decision', 'The same conditions. Each field has to be in the data graph.')],
  [/^RANDOMSPLIT/, part('other', 'Path Experiment', 'People are spread at random over up to 10 paths. Advanced edition, with Personalization.')],
  [/^ABNTEST/, part('other', 'Path Experiment with automated path selection', 'Up to 10 paths. Advanced edition, with Personalization.')],
  [/^UPDATECONTACT/, part('other', 'Update Records', 'There are no data extensions to write to. The value goes in a field of the contact, lead or another record.')],
  [/^SALESFORCELEADCONVERSION/, part('other', 'An action or Apex that converts the lead', 'It isn’t among the marketing elements.')],
  [/SALESCLOUD|OBJECTACTIVITY|SALESFORCE/, part('same', 'Create Records or Update Records', 'The flow is in Salesforce already, so nothing has to be connected.')],
  [/^STARTINTERACTION/, part('same', 'Send to a Flow', 'It sends people to an on-demand flow. “Send to Journey” reaches one that stays in Engagement.')],
  [/^UNCONFIGUREDJOIN|^JOIN/, part('same', '', 'Paths come back together by themselves.')],
  [/^(REST|RESTDECISION|SET|EVENT|APPEVENT)/, part('none', '', 'A custom step of another system. That system has to offer an action for flows, or it’s called from Apex or an external service.')],
];
const UNKNOWN = part('none', '', 'This app doesn’t know this kind of step. Look at it on the canvas.');
export const partOf = (type: string): Part => PARTS.find(([re]) => re.test(type.toUpperCase()))?.[1] ?? UNKNOWN;

const ENTRIES: Record<EngJourney['entry']['kind'], Part> = {
  table: part('other', 'An audience flow that starts from a segment', 'The data extension becomes a segment. Everyone in it enters when the flow runs, at most every hour.'),
  api: part('other', 'An on-demand flow', 'The system that starts the journey calls the flow’s address instead.'),
  salesforce: part('other', 'A flow that starts when a prospect, lead, contact or related record changes', 'About 15 minutes pass until it starts.'),
  page: part('other', 'A flow that starts on Form Submission', 'The page becomes a landing page with a form. About 15 minutes pass until it starts.'),
  message: part('other', 'A flow that starts on SMS Response or WhatsApp Response', 'The number has to be in Marketing Cloud Next.'),
  none: part('none', '', 'It has no entry.'),
};
export const entryPart = (j: Pick<EngJourney, 'entry'>): Part => ENTRIES[j.entry.kind];

export interface JourneyPart {
  what: string;
  part: Part;
  step: EngStep;
}
export const partsOf = (j: EngJourney): JourneyPart[] => j.steps.map((step) => ({ what: stepType(step.type), part: partOf(step.type), step }));
/** The table under the two pictures: one line for each kind of step. */
export function partRows(j: EngJourney): { what: string; part: Part; n: number; steps: string[] }[] {
  const rows = new Map<string, { what: string; part: Part; n: number; steps: string[] }>();
  for (const p of partsOf(j)) {
    const row = rows.get(p.step.type) ?? { what: p.what, part: p.part, n: 0, steps: [] };
    row.n++;
    if (!row.steps.includes(p.step.name)) row.steps.push(p.step.name);
    rows.set(p.step.type, row);
  }
  const rank = { none: 0, other: 1, same: 2 };
  return [...rows.values()].sort((a, b) => rank[a.part.fit] - rank[b.part.fit] || b.n - a.n);
}

/** Copies of one journey: the key of each, and the key of the one that's rebuilt first. */
export function familyOfJourney(eng: Pick<Engagement, 'journeys'>): Map<string, string> {
  const out = new Map<string, string>();
  const first: { key: string; counts: Map<string, number>; n: number }[] = [];
  for (const [key, j] of Object.entries(eng.journeys).sort(([x, a], [y, b]) => b.steps.length - a.steps.length || x.localeCompare(y))) {
    const counts = new Map<string, number>();
    for (const s of j.steps) counts.set(s.type, (counts.get(s.type) ?? 0) + 1);
    const n = j.steps.length;
    // Nine of ten steps the same, and more than a mail and a wait: short journeys look alike without being copies.
    // A kind of step the first one doesn't have can't be copied from it.
    const twin = n >= 5 && first.find((f) => [...counts.keys()].every((t) => f.counts.has(t)) && [...counts].reduce((sum, [t, c]) => sum + Math.min(c, f.counts.get(t) ?? 0), 0) >= Math.max(n, f.n) * 0.9);
    if (twin) out.set(key, twin.key);
    else {
      out.set(key, key);
      first.push({ key, counts, n });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The draft
// ---------------------------------------------------------------------------

export interface FlowDraft {
  name: string;
  xml: string;
  /** What a person has to finish in Flow Builder. */
  notes: string[];
  steps: number;
  todo: number;
}
const OPS: Partial<Record<Op, string>> = { is: 'EqualTo', 'is not': 'NotEqualTo', over: 'GreaterThan', 'at least': 'GreaterThanOrEqualTo', under: 'LessThan', 'at most': 'LessThanOrEqualTo', has: 'Contains', starts: 'StartsWith', ends: 'EndsWith' };
const NUMERIC = new Set<Op>(['over', 'at least', 'under', 'at most', 'between']);
const isNumber = (s: string) => /^-?\d+(\.\d+)?$/.test(s.trim());
const plainName = (s: string, or: string, most = 60) => {
  const n = s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/_{2,}/g, '_').replace(/^[_0-9]+|_+$/g, '').slice(0, most).replace(/_+$/, '');
  return n || or;
};
/** The API name of each journey's draft, never two the same: a flow that's deployed under another one's name becomes its new version. */
export function flowNames(f: { eng: Pick<Engagement, 'journeys'>; by: ReadonlyMap<string, { name: string }> }): Map<string, string> {
  const all = Object.keys(f.eng.journeys).sort().map((key) => ({ key, name: plainName(f.by.get(key)?.name ?? '', '', 70) }));
  const often = new Map<string, number>();
  for (const { name } of all) often.set(name.toLowerCase(), (often.get(name.toLowerCase()) ?? 0) + 1);
  const taken = new Set<string>();
  return new Map(all.map(({ key, name }) => {
    // The journey's own key is still the same at the next reading.
    const own = key.replace(/^engagement:journey:|@[^@]*$/g, '').replace(/[^A-Za-z0-9]+/g, '').slice(0, 6);
    const plain = name && often.get(name.toLowerCase()) === 1 ? name : [name || 'Journey', own].filter(Boolean).join('_');
    let n = plain;
    for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${plain}_${i}`;
    taken.add(n.toLowerCase());
    return [key, n];
  }));
}
/** How a journey lets people in again, and the value a flow has for it. */
export const REENTRY: Record<string, string> = { onceanddone: 'Never', singleentryacrossallversions: 'AfterCompletion', multipleentries: 'Always' };
const UNITS: [number, string][] = [[1440, 'Days'], [60, 'Hours'], [1, 'Minutes']];

export function draftFlow(name: string, j: EngJourney, about: { version?: string; again?: string; flow?: string } = {}): FlowDraft {
  const notes: string[] = [];
  const taken = new Set<string>();
  const unique = (s: string) => {
    let n = s;
    for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${s}_${i}`;
    taken.add(n.toLowerCase());
    return n;
  };
  const flow = about.flow ?? plainName(name, 'Journey', 70);
  const names = new Map(j.steps.map((s) => [s.key, unique(plainName(s.kind === 'wait' && !/^\s*wait/i.test(s.name) ? `Wait ${s.name}` : s.name, 'Step'))]));

  // A column is a number only when every value it's compared with is one, and it's compared as one.
  const tests = j.steps.flatMap((s) => s.ways.flatMap((w) => testsOf(w.when)));
  type Column = Pick<Test, 'event' | 'set' | 'column'>;
  /** Two data extensions can have a column of the same name: that's two values. */
  const own = (t: Column) => `${t.event || t.set}|${t.column}`.toLowerCase();
  const read = (x: Ref): Column => ({ event: x.from === 'event' ? x.of : '', set: x.from === 'data' ? x.of : '', column: x.column });
  const number = new Set(tests.filter((t) => NUMERIC.has(t.op)).map(own));
  for (const t of tests) if (t.values.some((v) => v !== '' && !isNumber(v))) number.delete(own(t));
  const variables: { name: string; type: 'String' | 'Number' | 'Boolean'; about: string }[] = [];
  const columns = new Map<string, string>();
  const column = (t: Column) => {
    const k = own(t);
    if (!columns.has(k)) {
      const n = unique(`col_${plainName(t.column, 'field')}`);
      columns.set(k, n);
      variables.push({ name: n, type: number.has(k) ? 'Number' : 'String', about: `${t.column}${t.set ? ` of ${t.set}` : t.event ? `, from the event ${t.event}` : ''}: take it from the data graph` });
    }
    return columns.get(k)!;
  };
  const flag = (label: string) => {
    const n = unique(`todo_${plainName(label, 'way', 40)}`);
    variables.push({ name: n, type: 'Boolean', about: `To do: ${label}` });
    return n;
  };
  const todoText = unique('toDo');
  let todo = 0;

  type C = { left: string; op: string; right: string };
  /** The conditions of a way, numbered, or null when one of them can't be said in a flow. */
  const said = (c: Cond, list: C[]): string | null => {
    if (isGroup(c)) {
      const parts = c.parts.map((p) => said(p, list));
      return parts.some((p) => p === null) ? null : parts.length === 1 ? parts[0]! : `(${parts.join(c.join === 'or' ? ' OR ' : ' AND ')})`;
    }
    const isNum = number.has(own(c));
    if (NUMERIC.has(c.op) && !isNum) return null;
    // A value read for each person can't be written down here.
    if (c.values.some((v) => /\{\{|%%/.test(v))) return null;
    const right = (v: string) => (isNum ? `<numberValue>${v.trim()}</numberValue>` : value({ text: v }));
    const one = (op: string, v: string) => (list.push({ left: column(c), op, right: v }), String(list.length));
    if (c.op === 'empty' || c.op === 'filled') return one(isNum ? 'IsNull' : 'IsBlank', value({ yes: c.op === 'empty' }));
    if (c.op === 'between') return `(${one('GreaterThanOrEqualTo', right(c.values[0]!))} AND ${one('LessThanOrEqualTo', right(c.values[1]!))})`;
    if (c.op === 'one of' || c.op === 'none of') return c.values.length ? `(${c.values.map((v) => one(c.op === 'one of' ? 'EqualTo' : 'NotEqualTo', right(v))).join(c.op === 'one of' ? ' OR ' : ' AND ')})` : null;
    if (!OPS[c.op] || !c.values.length) return null;
    if (isNum && c.values.some((v) => !isNumber(v))) return null;
    if ((c.op === 'is' || c.op === 'is not') && c.values[0] === '') return one('IsBlank', value({ yes: c.op === 'is' }));
    return c.values.length === 1 ? one(OPS[c.op]!, right(c.values[0]!)) : `(${c.values.map((v) => one(OPS[c.op]!, right(v))).join(c.op === 'is not' ? ' AND ' : ' OR ')})`;
  };
  /** A new record whose values are plain words or columns: the flow's own element does the same. */
  const record = (s: EngStep): string | null => {
    const w = s.writes?.length === 1 ? s.writes[0]! : null;
    if (!w || !/^create$/i.test(w.action) || !/^\w+$/.test(w.object) || !w.fields.length || w.fields.some((x) => !/^\w+$/.test(x.field))) return null;
    const refs = w.fields.map((x) => ({ ...x, refs: refsIn(x.value) }));
    // A number or a date could be meant as a text: only a person knows the field.
    if (refs.some((x) => (x.refs.length ? x.refs.length > 1 || x.value.trim() !== x.refs[0]!.text || !['event', 'data'].includes(x.refs[0]!.from) || number.has(own(read(x.refs[0]!))) : /\{\{|%%|^\s*$|^[-\d.:/ T]+$|^(true|false)$/i.test(x.value)))) return null;
    return `${refs.map((x) => `<inputAssignments><field>${x.field}</field><value>${x.refs.length ? `<elementReference>${column(read(x.refs[0]!))}</elementReference>` : value({ text: x.value })}</value></inputAssignments>`).join('')}<object>${w.object}</object><storeOutputAutomatically>true</storeOutputAutomatically>`;
  };
  const conditions = (c: Cond | null): { logic: string; list: C[] } | null => {
    if (!c) return null;
    const list: C[] = [];
    const kept = columns.size;
    const logic = said(c, list);
    if (logic === null) {
      // The columns of a condition that didn't make it aren't asked for.
      for (const k of [...columns.keys()].slice(kept)) { const n = columns.get(k)!; columns.delete(k); taken.delete(n.toLowerCase()); variables.splice(variables.findIndex((v) => v.name === n), 1); }
      return null;
    }
    const plain = list.map((_, i) => String(i + 1));
    const bare = logic.replace(/[()]/g, '');
    return { list, logic: bare === plain.join(' AND ') ? 'and' : bare === plain.join(' OR ') ? 'or' : logic.replace(/^\((.*)\)$/, (all, x: string) => (balanced(x) ? x : all)) };
  };

  // Where ways meet again, Flow Builder wants the second one to be a “go to”.
  const met = new Set<string>();
  const to = (key: string | null, tag = 'connector') => {
    const n = key ? names.get(key) : undefined;
    if (!n) return '';
    const again = met.has(n);
    met.add(n);
    return `<${tag}>${again ? '<isGoTo>true</isGoTo>' : ''}<targetReference>${n}</targetReference></${tag}>`;
  };
  const head = (s: EngStep, label: string, more = '') => `${more ? `<description>${esc(more)}</description>` : ''}<name>${names.get(s.key)}</name><label>${esc(label.slice(0, 250))}</label><locationX>0</locationX><locationY>0</locationY>`;

  const out: { tag: string; name: string; xml: string }[] = [];
  const start = to(j.first || j.steps[0]?.key || null);
  for (const s of j.steps) {
    const p = partOf(s.type);
    const n = names.get(s.key)!;
    const push = (tag: string, xml: string) => out.push({ tag, name: n, xml });
    if (s.kind === 'wait' && s.minutes && p.fit === 'same' && s.ways.length <= 1) {
      const [size, unit] = UNITS.find(([m]) => s.minutes! % m === 0)!;
      push('waits', `${head(s, s.name)}<defaultConnector>${to(s.ways[0]?.to ?? null).replace(/^<connector>|<\/connector>$/g, '')}</defaultConnector><defaultConnectorLabel>Default Path</defaultConnectorLabel><elementSubtype>WaitDuration</elementSubtype><waitEvents><conditionLogic>and</conditionLogic><label>el_0</label><offset>${s.minutes / size}</offset><offsetUnit>${unit}</offsetUnit></waitEvents>`.replace('<defaultConnector></defaultConnector>', ''));
      continue;
    }
    if (s.ways.length > 1) {
      const last = s.ways.find((w) => w.kind === 'other') ?? s.ways.find((w) => w.kind === 'silent') ?? null;
      let open = 0;
      const rules = s.ways.filter((w) => w !== last).map((w, i) => {
        const label = w.label || (w.kind === 'silent' ? 'No answer' : `Way ${i + 1}`);
        let c = p.fit === 'same' ? conditions(w.when) : null;
        if (!c) {
          open++;
          c = { logic: 'and', list: [{ left: flag(`${s.name} ${label}`), op: 'EqualTo', right: value({ yes: true }) }] };
        }
        return `<rules><name>${unique(`${n}_${plainName(label, `way_${i + 1}`, 14)}`)}</name><conditionLogic>${c.logic}</conditionLogic>${c.list.map((x) => `<conditions><leftValueReference>${x.left}</leftValueReference><operator>${x.op}</operator><rightValue>${x.right}</rightValue></conditions>`).join('')}${to(w.to)}<label>${esc(label.slice(0, 250))}</label></rules>`;
      });
      if (open) {
        todo++;
        notes.push(p.fit === 'same' ? `“${s.name}”: ${open === 1 ? 'one condition' : `${open} conditions`} couldn’t be written.${condsLeft(s)}` : `“${s.name}”: build it as ${p.next || 'something of your own'}. ${p.how}`);
      }
      push('decisions', `${head(s, open ? `To do: ${s.name}` : s.name, open ? `${p.next}. ${p.how}` : '')}${last ? to(last.to, 'defaultConnector') : ''}<defaultConnectorLabel>${esc(last?.label || 'Everyone else')}</defaultConnectorLabel>${rules.join('')}`);
      continue;
    }
    const made = record(s);
    if (made) {
      push('recordCreates', `${head(s, s.name)}${to(s.ways[0]?.to ?? null)}${made}`);
      continue;
    }
    // What a person adds here, as a step that only holds a text.
    todo++;
    const what = s.writes?.length ? `${s.writes.map((w) => `${w.action || 'Write'} ${w.object || 'a record'}: ${w.fields.map((f) => f.field).join(', ')}`).join('. ')}` : s.sets?.length ? `Writes ${s.sets.map((x) => `${x.column} = ${x.value || 'nothing'}`).join(', ')}` : `${stepType(s.type)}${s.minutes ? `, up to ${s.minutes} minutes` : ''}`;
    push('assignments', `${head(s, `To do: ${s.name}`, `${what}. ${p.next ? `Use ${p.next}. ` : ''}${p.how}`)}<assignmentItems><assignToReference>${todoText}</assignToReference><operator>Assign</operator><value>${value({ text: s.name })}</value></assignmentItems>${to(s.ways[0]?.to ?? null)}`);
  }

  const again = REENTRY[(about.again ?? '').toLowerCase()];
  const segment = j.entry.kind === 'table' || j.entry.kind === 'none';
  notes.unshift(
    segment ? 'Choose the segment and the schedule in its first step.' : `Choose how it starts: ${entryPart(j).next.replace(/^A(n?) /, (_, n: string) => `a${n} `)}.`,
    ...(columns.size ? [`${columns.size === 1 ? 'One value' : `${columns.size} values`} its steps use (${[...columns.values()].slice(0, 5).map((c) => c.slice(4)).join(', ')}${columns.size > 5 ? '…' : ''}) have to come from the data graph. Each is a variable until then.`] : []),
  );
  if (j.exits.length) notes.push(`People leave the journey early when: ${j.exits.join('; ')}. A flow has exit rules for that, ten at most.`);
  if (j.goals.length) notes.push(`It has a goal: ${j.goals.join('; ')}. Salesforce’s help names no goal for flows. An exit rule can end it for those people.`);
  if (j.entry.filter) notes.push(`Only people with ${condWords(j.entry.filter)} entered. That belongs in the segment.`);
  variables.push({ name: todoText, type: 'String', about: 'What is still to do' });

  const meta = (n: string, v: string) => ({ tag: 'processMetadataValues', name: n, xml: `<name>${n}</name><value><stringValue>${v}</stringValue></value>` });
  const all = [
    ...out,
    { tag: 'apiVersion', name: '', xml: '66.0' }, { tag: 'areMetricsLoggedToDataCloud', name: '', xml: 'true' }, { tag: 'dataSpace', name: '', xml: 'default' },
    { tag: 'description', name: '', xml: esc(`A first draft of the journey “${name}”${about.version ? `, version ${about.version}` : ''}. Written by OreiOne for the move to Marketing Cloud Next: finish every step called “To do” before it runs.`.slice(0, 1000)) },
    { tag: 'environments', name: '', xml: 'Default' }, { tag: 'interviewLabel', name: '', xml: `${esc(name.slice(0, 200))} {!$Flow.CurrentDateTime}` }, { tag: 'label', name: '', xml: esc(name.slice(0, 255)) },
    meta('BuilderType', 'LightningFlowBuilder'), meta('CanvasMode', 'AUTO_LAYOUT_CANVAS'), meta('OriginBuilderType', 'LightningFlowBuilder'),
    { tag: 'processType', name: '', xml: 'AutoLaunchedFlow' },
    { tag: 'start', name: '', xml: `<locationX>0</locationX><locationY>0</locationY>${start}${segment ? `${again ? `<entryType>${again}</entryType>` : ''}<triggerType>Segment</triggerType>` : ''}` },
    { tag: 'status', name: '', xml: 'Draft' },
    ...variables.map((v) => ({ tag: 'variables', name: v.name, xml: `<description>${esc(v.about.slice(0, 250))}</description><name>${v.name}</name><dataType>${v.type}</dataType><isCollection>false</isCollection><isInput>false</isInput><isOutput>false</isOutput>${v.type === 'Number' ? '<scale>2</scale>' : ''}` })),
  ].map((x, i) => ({ ...x, i }));
  all.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : a.name.localeCompare(b.name) || a.i - b.i));
  return { name: flow, notes: [...new Set(notes)], steps: j.steps.length, todo, xml: `<?xml version="1.0" encoding="UTF-8"?>\n<Flow xmlns="http://soap.sforce.com/2006/04/metadata">\n${indent(all.map((x) => `<${x.tag}>${x.xml}</${x.tag}>`).join(''))}\n</Flow>\n` };
}
const condsLeft = (s: EngStep) => {
  const words = s.ways.filter((w) => w.when).map((w) => condWords(w.when)).slice(0, 2);
  return words.length ? ` On the canvas it says: ${words.join('; ')}.` : '';
};
function balanced(s: string): boolean {
  let depth = 0;
  for (const c of s) if (c === '(') depth++;
  else if (c === ')' && --depth < 0) return false;
  return !depth;
}
