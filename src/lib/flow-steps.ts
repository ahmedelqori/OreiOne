// A flow as a picture with what each step does in one plain line, what can go wrong
// in it, and everything it's set to do. Reads the flow as the org gives it.

import { flowOf, START } from './flow-picture';
import { stepProblems } from './flows';
import { actionWord, isMessage } from './journeys-next';
import type { Row } from './loyalty';
import type { Pic, PicBox } from './picture';
import { all, text, type El } from './xml';

/** The flow's Metadata, as its file would have it. */
export function elOf(meta: unknown, tag = 'Flow'): El {
  if (meta === null || typeof meta !== 'object') return { tag, text: meta === null || meta === undefined ? '' : String(meta), kids: [] };
  const kids = Object.entries(meta).flatMap(([k, v]) => (v === null || v === undefined ? [] : Array.isArray(v) ? v.map((x) => elOf(x, k)) : [elOf(v, k)]));
  return { tag, text: '', kids };
}

const one = (e: El | undefined, tag: string) => e?.kids.find((k) => k.tag === tag);
const some = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString()} ${n === 1 ? word : many}`;
const listed = (x: readonly string[], most = 4) => (x.length > most ? `${x.slice(0, most).join(', ')} and ${x.length - most} more` : x.join(', '));
const words = (s: string) => s.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
const plainText = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

const LITERALS = ['stringValue', 'numberValue', 'dateValue', 'dateTimeValue'];
function valueOf(v: El | undefined): string {
  const lit = v?.kids.find((k) => LITERALS.includes(k.tag));
  if (lit) return lit.tag === 'stringValue' ? `“${lit.text}”` : lit.text;
  const yes = one(v, 'booleanValue');
  if (yes) return yes.text === 'true' ? 'yes' : 'no';
  return text(v ?? { tag: '', text: '', kids: [] }, 'elementReference') || (one(v, 'formulaExpression')?.text ?? '');
}
const OPERATORS: Record<string, string> = {
  EqualTo: 'is', NotEqualTo: 'isn’t', GreaterThan: 'is over', LessThan: 'is under', GreaterThanOrEqualTo: 'is at least', LessThanOrEqualTo: 'is at most', StartsWith: 'starts with', EndsWith: 'ends with',
  Contains: 'contains', DoesNotContain: 'doesn’t contain', In: 'is in', NotIn: 'isn’t in',
};
/** `IsNull` and such ask yes or no of one thing. */
const ASKS: Record<string, [yes: string, no: string]> = { IsNull: ['is empty', 'isn’t empty'], IsBlank: ['is blank', 'isn’t blank'], IsEmpty: ['is empty', 'isn’t empty'], IsChanged: ['changed', 'didn’t change'], WasSet: ['was filled in', 'wasn’t filled in'], WasSelected: ['was chosen', 'wasn’t chosen'], WasVisited: ['was visited', 'wasn’t visited'] };
function condition(e: El): string {
  const [left, op, right] = [text(e, 'field') || text(e, 'leftValueReference'), text(e, 'operator'), valueOf(one(e, 'value') ?? one(e, 'rightValue'))];
  if (ASKS[op]) return `${left} ${ASKS[op][right === 'no' ? 1 : 0]}`;
  return `${left} ${OPERATORS[op] ?? words(op)} ${right || 'empty'}`;
}
function conditions(e: El, tag: 'filters' | 'conditions'): string[] {
  const formula = text(e, 'filterFormula');
  return formula ? [`the formula ${formula.replace(/\s+/g, ' ')} is true`] : all(e, tag).map(condition);
}
/** “1 AND (2 OR 3)” is kept as it is: the conditions are listed in that order. */
function joined(list: readonly string[], logic: string): string {
  if (/\d/.test(logic)) return `${listed(list)}, combined as ${logic}`;
  return list.join(/^or$/i.test(logic) ? ' or ' : ' and ');
}
const where = (e: El) => {
  const c = conditions(e, 'filters');
  return c.length ? ` where ${joined(c, text(e, 'filterLogic'))}` : '';
};

export interface Told {
  icon: string;
  /** What it does, in one line. */
  line: string;
  /** Everything it's set to, under a few heads. */
  more: { head: string; items: string[] }[];
  /** The flow it runs, by its API name. */
  flow?: string;
  /** Its kind, when there's a better word than the one for its element. */
  kind?: string;
}

function schedule(start: El): string {
  const s = one(start, 'schedule');
  if (!s) return '';
  return [words(text(s, 'frequency')).replace(/^./, (c) => c.toUpperCase()), text(s, 'startDate') && `from ${text(s, 'startDate')}`, text(s, 'startTime') && `at ${text(s, 'startTime').slice(0, 5)}`].filter(Boolean).join(' ');
}
const WHEN: Record<string, string> = { RecordBeforeSave: 'Before the record is saved', RecordAfterSave: 'After the record is saved', RecordBeforeDelete: 'Before the record is deleted' };

export function tell(e: El): Told {
  const [name, object] = [text(e, 'name'), text(e, 'object')];
  const sets = all(e, 'inputAssignments').map((a) => ({ field: text(a, 'field'), value: valueOf(one(a, 'value')) }));
  const given = [...all(e, 'inputParameters'), ...(e.tag === 'subflows' ? all(e, 'inputAssignments') : [])].filter((a) => text(a, 'name')).map((a) => `${text(a, 'name')}: ${valueOf(one(a, 'value')) || 'empty'}`);
  const filters = conditions(e, 'filters');
  const source = text(e, 'inputReference');
  const saved = source === '$Record' ? 'the record that started it' : source;
  const more: Told['more'] = [];
  const add = (head: string, items: string[]) => items.length && more.push({ head, items });
  add('Which ones', filters);
  if (e.tag !== 'subflows') add('Sets', sets.map((s) => `${s.field}: ${s.value || 'empty'}`));
  const told = (icon: string, line: string, extra: Partial<Told> = {}): Told => ({ icon, line, more, ...extra });
  switch (e.tag) {
    case 'start':
      return told('start', [schedule(e), WHEN[text(e, 'triggerType')], filters.length && `Only when ${joined(filters, text(e, 'filterLogic'))}`, text(e, 'doesRequireRecordChangedToMeetCriteria') === 'true' && 'only when it changed to that'].filter(Boolean).join('. '));
    case 'recordLookups': {
      const sort = text(e, 'sortField');
      if (sort) add('In order of', [`${sort}, ${text(e, 'sortOrder') === 'Desc' ? 'highest first' : 'lowest first'}`]);
      return told('search', `${text(e, 'getFirstRecordOnly') === 'true' ? 'The first' : 'Every'} ${object || 'record'}${where(e)}`);
    }
    case 'recordCreates':
      return told('plus', object ? `A new ${object}${sets.length ? ` with ${listed(sets.map((s) => s.field))}` : ''}` : `Saves ${saved || 'records'} as new`);
    case 'recordUpdates':
      return told('edit', object ? `Sets ${listed(sets.map((s) => s.field)) || 'fields'} of ${object}${where(e)}` : `Saves ${sets.length ? `${listed(sets.map((s) => s.field))} of ` : ''}${saved || 'records'}`);
    case 'recordDeletes':
      return told('delete', object ? `Deletes ${object}${where(e)}` : `Deletes ${saved || 'records'}`);
    case 'recordRollbacks':
      return told('arrows', 'Undoes what was saved so far');
    case 'assignments': {
      const items = all(e, 'assignmentItems').map((a) => ({ to: text(a, 'assignToReference'), how: text(a, 'operator'), value: valueOf(one(a, 'value')) }));
      add('Sets', items.map((i) => (i.how === 'Assign' ? `${i.to}: ${i.value || 'empty'}` : `${i.to} (${words(i.how)}): ${i.value || 'empty'}`)));
      return told('formula', `${items.every((i) => /^Add/.test(i.how)) && items.length ? 'Adds to' : 'Sets'} ${listed([...new Set(items.map((i) => i.to))]) || 'nothing'}`);
    }
    case 'decisions': {
      const rules = all(e, 'rules').map((r) => ({ label: text(r, 'label') || text(r, 'name'), when: joined(conditions(r, 'conditions'), text(r, 'conditionLogic')) }));
      for (const r of rules) add(r.label, [r.when]);
      return told('decision', rules.length === 1 ? `${rules[0].label}: ${rules[0].when}` : `${some(rules.length, 'way')}, and one for the rest`);
    }
    case 'loops':
      return told('loop', `Each of ${text(e, 'collectionReference') || 'a list'}${text(e, 'iterationOrder') === 'Desc' ? ', from the last one' : ''}`);
    case 'subflows':
      add('Gives it', given);
      return told('flow', `Runs the flow ${text(e, 'flowName')}`, { flow: text(e, 'flowName') });
    case 'screens': {
      const fields = all(e, 'fields').flatMap((f) => [f, ...all(f, 'fields').flatMap((c) => [c, ...all(c, 'fields')])]);
      const asks = fields.filter((f) => !/^(DisplayText|DisplayImage|RegionContainer|Region)$/.test(text(f, 'fieldType'))).map((f) => plainText(text(f, 'fieldText')) || words(text(f, 'name'))).filter(Boolean);
      add('On it', asks);
      const shows = fields.filter((f) => text(f, 'fieldType') === 'DisplayText').map((f) => plainText(text(f, 'fieldText'))).filter(Boolean);
      add('Says', shows);
      return told('screen', asks.length ? listed(asks, 3) : shows.length ? `Says “${shows[0]}”` : 'An empty screen');
    }
    case 'waits': {
      const [n, unit] = [text(e, 'offset'), text(e, 'offsetUnit').toLowerCase().replace(/s$/, '')];
      const ways = all(e, 'waitEvents').map((w) => text(w, 'label') || words(text(w, 'eventType')) || words(text(w, 'name')));
      add('Goes on', ways);
      const date = text(e, 'resumeDate') || text(e, 'resumeDateReference');
      return told('clock', unit && Number(n) ? `Waits ${some(Number(n), unit)}` : date ? `Waits until ${date}` : ways.length ? `Until ${listed(ways, 2)}` : 'Waits');
    }
    case 'customErrors':
      return told('flag', `Stops with “${text(all(e, 'customErrorMessages')[0] ?? e, 'errorMessage')}”`);
    case 'collectionProcessors': {
      const how = text(e, 'collectionProcessorType');
      add('Keeps', conditions(e, 'conditions'));
      add('In order of', all(e, 'sortOptions').map((o) => `${text(o, 'sortField') || 'value'}, ${text(o, 'sortOrder') === 'Desc' ? 'highest first' : 'lowest first'}`));
      return told('filter', `${/^Sort/.test(how) ? 'Sorts' : /^Filter/.test(how) ? 'Keeps some of' : 'Works through'} ${text(e, 'collectionReference') || 'a list'}`);
    }
    case 'transforms':
      return told('transform', `Turns data into ${text(e, 'objectType') || words(text(e, 'dataType')) || 'other data'}`);
    case 'orchestratedStages': {
      const steps = all(e, 'stageSteps').map((s) => text(s, 'label') || text(s, 'name'));
      return told('list', `${some(steps.length, 'step')}: ${listed(steps, 3)}`);
    }
    case 'experiments':
      return told('test', `Splits people over ${some(all(e, 'experimentPaths').length, 'path')}`);
    case 'apexPluginCalls':
      return told('code', `Runs the Apex class ${text(e, 'apexClass')}`);
    case 'actionCalls': {
      add('Gives it', given);
      const [type, action] = [text(e, 'actionType'), text(e, 'actionName')];
      if (isMessage(type)) return told(/email/i.test(type) ? 'mail' : /push|notification/i.test(type) ? 'bell' : 'message', `Sends ${{ Email: 'an email', SMS: 'an SMS', 'Push message': 'a push message', 'WhatsApp message': 'a WhatsApp message' }[actionWord(type)] ?? 'a message'}`, { kind: actionWord(type) });
      if (/^email(Simple|Alert)$/.test(type)) return told('mail', type === 'emailAlert' ? `Sends the email alert ${action}` : 'Sends an email', { kind: 'Email' });
      if (type === 'apex') return told('code', `Runs the Apex class ${action}`);
      if (type === 'submit') return told('action', 'Submits the record for approval');
      return told('action', action && action !== type ? `Runs ${action} (${words(type)})` : `Runs the action “${words(type || name)}”`);
    }
    default:
      return told('', '');
  }
}

export interface FlowPic {
  pic: Pic;
  told: Map<string, Told & { problems: string[]; description: string }>;
}
/** `meta` is the flow's Metadata. */
export function flowPic(meta: Row): FlowPic {
  const root = elOf(meta);
  const flow = flowOf(root);
  const steps = new Map(root.kids.map((k) => [k.tag === 'start' ? START : text(k, 'name'), k]));
  const problems = stepProblems(meta);
  const told: FlowPic['told'] = new Map();
  const boxes = flow.nodes.map((n): PicBox => {
    const e = steps.get(n.id);
    const t = e ? tell(e) : { icon: 'start', line: '', more: [] };
    // Marketing Cloud doesn't offer a way out of a send that fails.
    const found = (problems.get(n.id) ?? []).filter((p) => !(p.word === 'No error path' && e && isMessage(text(e, 'actionType'))));
    told.set(n.id, { ...t, problems: found.map((p) => p.word), description: e ? text(e, 'description') : '' });
    return { id: n.id, kind: t.kind ?? n.kind, title: n.label, sub: t.line || undefined, icon: t.icon, find: `${n.id} ${found.map((p) => p.word).join(' ')}`, ...(found.length ? { mark: found.length > 1 ? `${found[0].word} +${found.length - 1}` : found[0].word, tone: found[0].high ? ('red' as const) : found[0].word === 'Never runs' ? ('gray' as const) : ('amber' as const) } : {}) };
  });
  const links = flow.edges.map((e) => ({ from: e.from, to: e.to, ...(e.label ? { label: e.label } : {}), ...(e.fault ? { tone: 'red' as const, dashed: true } : {}) }));
  const count = (w: string) => [...told.values()].filter((t) => t.problems.includes(w)).length;
  const loops = [...told.values()].filter((t) => t.problems.some((p) => /in a loop$/.test(p))).length;
  const notes = [
    loops && `${some(loops, 'step runs', 'steps run')} again for each record of a loop, and Salesforce limits how often that can happen.`,
    count('No error path') && `${some(count('No error path'), 'step has', 'steps have')} no way to go on when ${count('No error path') === 1 ? 'it fails' : 'they fail'}: the flow stops there with an error.`,
    count('Never runs') && `Nothing leads to ${some(count('Never runs'), 'step')}, drawn beside the rest.`,
  ].filter((x): x is string => !!x);
  return { pic: { down: true, boxes, links, legend: flow.edges.some((e) => e.fault) ? [{ words: 'Goes on to' }, { words: 'If it fails', tone: 'red', dashed: true }] : undefined, notes }, told };
}
