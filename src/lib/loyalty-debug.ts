// What a developer wants to know about a loyalty program, worked out from what the
// org has: who switched a process or rule on, which process a transaction goes to,
// what its rules do with it, and where it stopped. It only reads.

import { DETAIL_MAX, get, num, points, str, type Answer, type Row } from './loyalty';
import { flat, filesOf, isEmpty, type Process, type ProgramFile, type Rule, type Step, type Test } from './loyalty-process';
import { label } from './loyalty-setup';
import type { ToneKey } from './orgs';
import type { Pic, PicBox, PicLink } from './picture';
import { isRecordId } from './records';

// ---------------------------------------------------------------------------
// Processes and rules, with who switched them on
// ---------------------------------------------------------------------------

const BY = 'CreatedBy.Name, CreatedDate, LastModifiedBy.Name, LastModifiedDate';
const history = (object: string) => `SELECT ${object}Id, NewValue, CreatedBy.Name, CreatedDate FROM ${object}History WHERE Field = 'Status' ORDER BY CreatedDate DESC LIMIT 2000`;
/** In the order `board` takes them. An org that doesn't keep a history still answers the others. */
export const PROCESSES = [
  `SELECT Id, Name, Status, ProcessType, ExecutionType, Description, JournalType.Name, JournalSubType.Name, LoyaltyProgram.Name, ${BY} FROM LoyaltyProgramProcess ORDER BY Name LIMIT 500`,
  `SELECT Id, Name, Status, LoyaltyProgramProcessId, Promotion.Name, ${BY} FROM LoyaltyProgramProcessRule ORDER BY Name LIMIT 2000`,
  history('LoyaltyProgramProcess'),
  history('LoyaltyProgramProcessRule'),
];

export interface Who {
  /** “Activated by” only when the history says so. Otherwise “Changed by”, the last one to touch it. */
  verb: string;
  by: string;
  at: string;
}
export interface BoardRule {
  name: string;
  status: string;
  promotion: string;
  who: Who | null;
  /** Its steps, once the program's file is read. */
  file: Rule | null;
}
export interface BoardProcess {
  key: string;
  id: string;
  name: string;
  program: string;
  description: string;
  status: string;
  /** “TransactionJournal”, or what else runs it. */
  type: string;
  journalType: string;
  journalSubType: string;
  execution: string;
  who: Who | null;
  rules: BoardRule[];
  file: Process | null;
}

const VERB: Record<string, string> = { Active: 'Activated', Inactive: 'Deactivated', Draft: 'Set to draft' };
function whoOf(row: Row, past: Row[], owner: string): Who {
  // Newest first. An older switch to another status says nothing about this one.
  const last = past.find((h) => str(h, owner) === str(row, 'Id'));
  if (last && str(last, 'NewValue') === str(row, 'Status')) return { verb: `${VERB[str(row, 'Status')] ?? 'Changed'} by`, by: str(last, 'CreatedBy.Name') || 'someone', at: str(last, 'CreatedDate') };
  return { verb: 'Changed by', by: str(row, 'LastModifiedBy.Name') || 'someone', at: str(row, 'LastModifiedDate') };
}

const fromFile = (f: ProgramFile, p: Process): BoardProcess => ({
  key: `${f.name}/${p.name}`, id: '', name: p.name, program: f.label || f.name, description: p.description, status: p.status, type: p.type, journalType: p.journalType, journalSubType: p.journalSubType, execution: p.execution, who: null, file: p,
  rules: p.rules.map((r) => ({ name: r.name, status: r.status, promotion: r.promotion, who: null, file: r })),
});
const EXECUTION: Record<string, string> = { RealTime: 'Real time', Batch: 'Batch', BatchAndRealTime: 'Batch and real time' };

/** Every process with its rules. Names, statuses and people come from the records, the steps from the files. Null until there's something. */
export function board(answers: readonly Answer[] | null, files: readonly ProgramFile[] | null): BoardProcess[] | null {
  const rows = answers?.[0]?.records;
  if (!rows) return files && answers !== null ? files.flatMap((f) => f.processes.map((p) => fromFile(f, p))) : null;
  const [, ruleRows = [], past = [], rulePast = []] = answers.map((a) => a.records ?? []);
  const list = rows.map((r): BoardProcess => {
    const program = str(r, 'LoyaltyProgram.Name');
    const same = files && filesOf(files, program);
    const file = (same?.sure && same.files.flatMap((f) => f.processes).find((p) => flat(p.name) === flat(str(r, 'Name')))) || null;
    const mine = ruleRows.filter((x) => str(x, 'LoyaltyProgramProcessId') === str(r, 'Id'));
    const place = (name: string) => file?.rules.findIndex((x) => flat(x.name) === flat(name)) ?? -1;
    const rules = mine
      .map((x): BoardRule => ({ name: str(x, 'Name'), status: str(x, 'Status'), promotion: str(x, 'Promotion.Name'), who: whoOf(x, rulePast, 'LoyaltyProgramProcessRuleId'), file: file?.rules[place(str(x, 'Name'))] ?? null }))
      .sort((a, b) => (place(a.name) + 1 || 1e6) - (place(b.name) + 1 || 1e6));
    const extra = (file?.rules ?? []).filter((x) => !mine.some((m) => flat(str(m, 'Name')) === flat(x.name))).map((x): BoardRule => ({ name: x.name, status: x.status, promotion: x.promotion, who: null, file: x }));
    return {
      key: str(r, 'Id'), id: str(r, 'Id'), name: str(r, 'Name'), program, description: str(r, 'Description'), status: str(r, 'Status'), type: str(r, 'ProcessType'),
      journalType: str(r, 'JournalType.Name'), journalSubType: str(r, 'JournalSubType.Name'), execution: EXECUTION[str(r, 'ExecutionType')] ?? str(r, 'ExecutionType'),
      who: whoOf(r, past, 'LoyaltyProgramProcessId'), file, rules: [...rules, ...extra],
    };
  });
  const rank = (p: BoardProcess) => (p.status === 'Active' ? 0 : p.status === 'Draft' ? 1 : 2);
  return list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export const runsFor = (p: BoardProcess) => [p.journalType || label(p.type || 'Any'), p.journalSubType].filter(Boolean).join(' · ');

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** The process for a transaction of this type: an active one first, then the one that names its subtype. */
export function processFor(list: readonly BoardProcess[], type: string, subtype: string, program = ''): BoardProcess | null {
  const fits = list.filter((p) => (!p.type || p.type === 'TransactionJournal') && same(p.journalType, type) && !!type && (!p.journalSubType || same(p.journalSubType, subtype)) && (!program || !p.program || flat(p.program) === flat(program)));
  const rank = (p: BoardProcess) => (p.status === 'Active' ? 0 : 2) + (same(p.journalSubType, subtype) ? 0 : 1);
  return [...fits].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

export interface Load {
  n: number;
  failed: number;
  pending: number;
}
/** How many transactions went to each process, and the types no active one takes. */
export function loadOf(list: readonly BoardProcess[], types: readonly Row[]): { by: Map<string, Load>; uncovered: { name: string; n: number }[] } {
  const by = new Map<string, Load>();
  const left = new Map<string, number>();
  for (const r of types) {
    const [type, sub, n] = [str(r, 'jtype'), str(r, 'jsub'), num(r, 'n')];
    const p = processFor(list, type, sub);
    if (p?.status !== 'Active') {
      const name = [type || 'No type', sub].filter(Boolean).join(' · ');
      left.set(name, (left.get(name) ?? 0) + n);
      continue;
    }
    const was = by.get(p.key) ?? { n: 0, failed: 0, pending: 0 };
    const status = str(r, 'label');
    by.set(p.key, { n: was.n + n, failed: was.failed + (/Error/.test(status) ? n : 0), pending: was.pending + (status === 'Pending' ? n : 0) });
  }
  return { by, uncovered: [...left].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n) };
}

// ---------------------------------------------------------------------------
// What a rule does with one transaction
// ---------------------------------------------------------------------------

export type Answered = 'yes' | 'no' | 'unknown';
/** Changed by processing itself, so what's saved now isn't what the rule saw. */
const MOVED = /^(Status|ErrorDescription|LastModified\w*|SystemModstamp)$/;

function testOf({ field, operator, value }: Test, row: Row): Answered {
  const name = /^(?:\{!)?TransactionJournal\.(\w+)\}?$/.exec(field)?.[1];
  // Only the transaction's own fields are known. A parameter gets its value while the process runs.
  if (!name || MOVED.test(name) || !(name in row)) return 'unknown';
  const is = (b: boolean): Answered => (b ? 'yes' : 'no');
  const have = row[name];
  const empty = have === null || have === '';
  if (operator === 'IsNull') return is(empty);
  if (operator === 'IsNotNull') return is(!empty);
  if (value.includes('{!') || (have !== null && typeof have === 'object')) return 'unknown';
  if (isEmpty(value)) return operator === 'Equals' ? is(empty) : operator === 'NotEquals' ? is(!empty) : 'unknown';
  if (empty) return operator === 'Equals' ? 'no' : operator === 'NotEquals' ? 'yes' : 'unknown';
  const [a, b] = [String(have), value.replace(/^(['"])(.*)\1$/, '$2')];
  // A name can't be compared with a record's Id.
  const [idA, idB]: boolean[] = [isRecordId(a), isRecordId(b)];
  if (idA && !idB) return 'unknown';
  if (idA) return operator === 'Equals' ? is(a.slice(0, 15) === b.slice(0, 15)) : operator === 'NotEquals' ? is(a.slice(0, 15) !== b.slice(0, 15)) : 'unknown';
  const [x, y] = [Number(a), Number(b)];
  if (!Number.isNaN(x) && !Number.isNaN(y)) {
    const by: Record<string, boolean> = { Equals: x === y, NotEquals: x !== y, GreaterThan: x > y, GreaterThanOrEquals: x >= y, LessThan: x < y, LessThanOrEquals: x <= y };
    return operator in by ? is(by[operator]) : 'unknown';
  }
  // Salesforce doesn't say whether capitals count, so a difference in only those isn't decided.
  if (a !== b && same(a, b)) return 'unknown';
  if (operator === 'Equals') return is(a === b);
  if (operator === 'NotEquals') return is(a !== b);
  if (operator === 'Contains' || operator === 'DoesNotContain') return a.includes(b) === (operator === 'Contains') ? 'yes' : a.toLowerCase().includes(b.toLowerCase()) === a.includes(b) ? 'no' : 'unknown';
  return 'unknown';
}

const not = (a: Answered): Answered => (a === 'yes' ? 'no' : a === 'no' ? 'yes' : 'unknown');
const and = (a: Answered, b: Answered): Answered => (a === 'no' || b === 'no' ? 'no' : a === 'yes' && b === 'yes' ? 'yes' : 'unknown');
const or = (a: Answered, b: Answered): Answered => not(and(not(a), not(b)));

/** Whether a condition is met, or that it can't be told from the record. */
export function evaluate(step: Step, row: Row): Answered {
  const tests = new Map((step.tests ?? []).map((x) => [x.n, testOf(x, row)]));
  const words = (step.criteria ?? '').toUpperCase().match(/\d+|AND|OR|NOT|[()]/g) ?? [];
  if (!words.length) return 'unknown';
  let i = 0;
  const one = (): Answered => {
    const w = words[i++];
    if (w === 'NOT') return not(one());
    if (w !== '(') return tests.get(w) ?? 'unknown';
    const inside = any();
    i++;
    return inside;
  };
  const both = (): Answered => {
    let a = one();
    while (words[i] === 'AND') (i++, (a = and(a, one())));
    return a;
  };
  const any = (): Answered => {
    let a = both();
    while (words[i] === 'OR') (i++, (a = or(a, both())));
    return a;
  };
  const said = any();
  return i === words.length ? said : 'unknown';
}

export type Outcome = Answered | 'runs' | 'skipped' | 'maybe';
/** Each step of a rule for one transaction. An action runs, is skipped, or may run. */
export function follow(steps: readonly Step[], row: Row): Map<Step, Outcome> {
  const out = new Map<Step, Outcome>();
  const walk = (list: readonly Step[], reached: Answered) => {
    const before: Answered[] = [];
    for (const s of list) {
      if (reached === 'no') out.set(s, 'skipped');
      if (s.kind === 'do') {
        if (reached !== 'no') out.set(s, reached === 'yes' ? 'runs' : 'maybe');
        walk(s.steps, reached);
        continue;
      }
      const met = s.otherwise ? not(before.reduce(or, 'no' as Answered)) : s.tests?.length ? evaluate(s, row) : 'unknown';
      before.push(met);
      if (reached !== 'no') out.set(s, met);
      walk(s.steps, and(reached, met));
    }
  };
  walk(steps, 'yes');
  return out;
}

const SAID: Record<Outcome, { mark: string; tone: ToneKey }> = {
  yes: { mark: 'Yes', tone: 'green' }, no: { mark: 'No', tone: 'slate' }, unknown: { mark: 'Can’t tell', tone: 'amber' },
  runs: { mark: 'Runs', tone: 'green' }, skipped: { mark: 'Skipped', tone: 'gray' }, maybe: { mark: 'May run', tone: 'amber' },
};
const ICON: [RegExp, string][] = [[/^credit/i, 'plus'], [/^debit|cancel/i, 'delete'], [/flow/i, 'flow'], [/process/i, 'loop'], [/^assign par/i, 'formula'], [/^(get|check)/i, 'search'], [/voucher|badge|reward/i, 'flag'], [/record/i, 'edit'], [/tier/i, 'target']];

/** A rule as a flow that goes down. With a transaction, each step says what it does for that one. */
export function rulePic(rule: Rule, row?: Row): { pic: Pic; told: Map<string, Step> } {
  const told = new Map<string, Step>();
  const boxes: PicBox[] = [{ id: 'start', kind: 'Rule', title: rule.name, sub: rule.description || undefined, icon: 'start', ...(rule.status !== 'Active' && { mark: rule.status || 'Unknown', tone: 'gray' as ToneKey }) }];
  const links: PicLink[] = [];
  const on = row && rule.status === 'Active' ? follow(rule.steps, row) : null;
  type Way = Pick<PicLink, 'from' | 'label'>;
  const join = (ways: Way[], to: string | null) => ways.forEach((w) => links.push({ ...w, to }));
  const walk = (steps: readonly Step[], from: Way[]): Way[] =>
    steps.reduce((ways, s) => {
      const id = `s${boxes.length}`;
      told.set(id, s);
      const said = on?.get(s);
      boxes.push({ id, kind: s.kind === 'do' ? s.type : s.otherwise ? 'Otherwise' : 'If', title: s.name, sub: s.detail || undefined, icon: s.kind === 'if' ? 'decision' : (ICON.find(([r]) => r.test(s.type))?.[1] ?? 'action'), ...(said && SAID[said]) });
      join(ways, id);
      if (s.kind === 'do') return walk(s.steps, [{ from: id }]);
      return [...walk(s.steps, [{ from: id, label: 'Yes' }]), { from: id, label: 'No' }];
    }, from);
  join(walk(rule.steps, [{ from: 'start' }]), 'end');
  boxes.push({ id: 'end', kind: 'End', title: 'The next rule', icon: 'check' });
  return { told, pic: { boxes, links, down: true, notes: on ? ['Worked out from the saved transaction and the rule as it is now. Salesforce doesn’t keep which steps ran.'] : [] } };
}

// ---------------------------------------------------------------------------
// One transaction, from the request to its points
// ---------------------------------------------------------------------------

/** FIELDS(ALL), so the org's own fields come too: they're often what a rule looks at. */
export const traceQueries = (journal: string): string[] => {
  if (!isRecordId(journal)) throw new Error('That isn’t a record ID.');
  return [
    `SELECT FIELDS(ALL), LoyaltyProgram.Name, CreatedBy.Name, LastModifiedBy.Name FROM TransactionJournal WHERE Id = '${journal}' LIMIT 1`,
    `SELECT Id, VoucherCode, Status, FaceValue, ExpirationDate, VoucherDefinition.Name FROM Voucher WHERE TransactionJournalId = '${journal}' LIMIT ${DETAIL_MAX}`,
  ];
};

const OWN = /^(attributes|Id|Name|IsDeleted|OwnerId|ErrorDescription|SystemModstamp|(Created|LastModified)(Date|ById)|Last(Viewed|Referenced)Date|CreationSourceType|RedeemedPointsExpirationInformation|UsageType|MayEdit|IsLocked|UserRecordAccessId)$/;
/** The values it was saved with: what a request would have had to send. */
export const sentValues = (row: Row): [string, unknown][] => Object.entries(row).filter(([k, v]) => !OWN.test(k) && k !== 'Status' && v !== null && v !== '' && typeof v !== 'object');
/** A request that makes the same transaction again, rebuilt from the record: Salesforce doesn't keep the one it got. */
export function requestOf(row: Row): { path: string; body: string } {
  return {
    path: `/connect/realtime/loyalty/programs/${encodeURIComponent(str(row, 'LoyaltyProgram.Name') || 'PROGRAM_NAME')}`,
    body: JSON.stringify({ transactionJournals: [{ ...Object.fromEntries(sentValues(row)), Status: 'Pending' }] }, null, 2),
  };
}

const SIGN: Record<string, number> = { Credit: 1, DebitCancellation: 1, Debit: -1, Expiry: -1, CreditCancellation: -1 };
/** Points in (+) or out (−). A transfer's direction isn't known: null. */
export const signed = (r: Row): number | null => (str(r, 'EventType') in SIGN ? SIGN[str(r, 'EventType')] * num(r, 'Points') : null);

/** “+400 Miles, −20 Tier Points” */
export function moved(ledger: readonly Row[]): { currency: string; n: number }[] {
  const by = new Map<string, number>();
  for (const r of ledger) by.set(str(r, 'LoyaltyProgramCurrency.Name'), (by.get(str(r, 'LoyaltyProgramCurrency.Name')) ?? 0) + (signed(r) ?? 0));
  return [...by].map(([currency, n]) => ({ currency, n }));
}
export const plus = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${points(Math.abs(n))}`;

/** “3 min”, for the time between two moments. */
export function between(from: string, to: string): string {
  const s = Math.round((Date.parse(to) - Date.parse(from)) / 1000);
  if (!Number.isFinite(s) || s < 0) return '';
  return s < 1 ? 'under 1 s' : s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : s < 172_800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86_400)} days`;
}

export type StageKey = 'request' | 'saved' | 'process' | 'rules' | 'points' | 'result';
export interface Stage {
  key: StageKey;
  title: string;
  value: string;
  sub: string;
  state: 'ok' | 'bad' | 'warn' | 'idle';
}
export interface Trail {
  /** The journal with all its fields, or as the list had it. */
  row: Row;
  /** Null while it's read. */
  processes: readonly BoardProcess[] | null;
  /** Its own ledger entries, or null when they couldn't be read. */
  ledger: readonly Row[] | null;
  vouchers: readonly Row[];
}
const typeOf = (row: Row) => [str(row, 'JournalType.Name'), str(row, 'JournalSubType.Name')].filter(Boolean).join(' · ');
const isParent = (row: Row) => get(row, 'IsParentTransaction') === true;

export function stagesOf({ row, processes, ledger, vouchers }: Trail): Stage[] {
  const status = str(row, 'Status');
  const failed = /Error/.test(status);
  const waits = status === 'Pending';
  const p = processes && processFor(processes, str(row, 'JournalType.Name'), str(row, 'JournalSubType.Name'), str(row, 'LoyaltyProgram.Name'));
  const live = (p?.rules ?? []).filter((r) => r.status === 'Active');
  const [made, seen] = [str(row, 'CreatedDate'), str(row, 'LastModifiedDate')];
  const sums = moved(ledger ?? []);
  const got = [...sums.map((m) => `${plus(m.n)} ${m.currency}`), ...(vouchers.length ? [`${vouchers.length} ${vouchers.length === 1 ? 'voucher' : 'vouchers'}`] : [])];
  return [
    { key: 'request', title: 'Request', value: str(row, 'ExternalTransactionNumber') || 'No external number', sub: [str(row, 'Channel'), str(row, 'Partner.Name')].filter(Boolean).join(' · ') || typeOf(row), state: 'ok' },
    { key: 'saved', title: 'Saved', value: str(row, 'Name'), sub: str(row, 'CreatedBy.Name') && `by ${str(row, 'CreatedBy.Name')}`, state: 'ok' },
    { key: 'process', title: 'Process', value: !processes ? 'Reading…' : (p?.name ?? 'None fits'), sub: !p ? typeOf(row) : p.status === 'Active' ? p.execution : p.status, state: !processes ? 'idle' : p?.status === 'Active' ? 'ok' : isParent(row) ? 'idle' : 'warn' },
    { key: 'rules', title: 'Rules', value: p ? `${live.length} active` : '–', sub: p && p.rules.length > live.length ? `${p.rules.length - live.length} off` : '', state: p?.status !== 'Active' ? 'idle' : live.length ? 'ok' : 'warn' },
    { key: 'points', title: 'Points', value: !ledger ? 'Couldn’t read' : (got[0] ?? 'None moved'), sub: got.slice(1).join(', '), state: !ledger || waits ? 'idle' : got.length ? 'ok' : failed ? 'bad' : isParent(row) ? 'idle' : 'warn' },
    { key: 'result', title: 'Result', value: failed ? 'Failed' : status, sub: !failed && !waits && between(made, seen) ? `last changed ${between(made, seen)} later` : '', state: failed ? 'bad' : waits ? 'warn' : status === 'Processed' ? 'ok' : 'idle' },
  ];
}

export interface Finding {
  tone: 'red' | 'amber';
  text: string;
  /** The stage that shows it. */
  at: StageKey;
}
/** What looks wrong, most telling first. */
export function findingsOf({ row, processes, ledger }: Trail, now = Date.now()): Finding[] {
  const out: Finding[] = [];
  const status = str(row, 'Status');
  const add = (tone: Finding['tone'], at: StageKey, text: string) => out.push({ tone, at, text });
  if (/Error/.test(status)) add('red', 'result', str(row, 'ErrorDescription') || 'Salesforce says it failed, without a reason.');
  const type = typeOf(row) || 'no type';
  const p = processes && processFor(processes, str(row, 'JournalType.Name'), str(row, 'JournalSubType.Name'), str(row, 'LoyaltyProgram.Name'));
  if (processes && !isParent(row)) {
    if (!p) add('amber', 'process', `No process takes ${type}.`);
    else if (p.status !== 'Active') add('amber', 'process', `${p.name} takes ${type}, but it’s ${p.status.toLowerCase() || 'not active'}.`);
    else if (!p.rules.some((r) => r.status === 'Active')) add('amber', 'rules', `${p.name} has no active rule.`);
  }
  if (status === 'Pending') {
    if (p?.status === 'Active' && p.execution === 'Batch') add('amber', 'process', `${p.name} only runs in batch. It waits for the flow that runs it.`);
    else if (now - Date.parse(str(row, 'CreatedDate')) > 86_400_000) add('amber', 'result', 'It has been pending for more than a day.');
  }
  if (status === 'Processed' && ledger && !ledger.length && !isParent(row)) add('amber', 'points', 'It was processed, but no points moved.');
  const done = str(row, 'LastModifiedDate');
  const later = p && done ? [p, ...p.rules].filter((x) => x.who && x.who.at > done) : [];
  if (later.length) add('amber', 'rules', `${later.length === 1 ? later[0].name : `${later.length} parts of ${p!.name}`} changed after this transaction, so what ran may differ from what’s shown.`);
  return out;
}

const journalBox = (r: Row, current: string): PicBox => ({ id: str(r, 'Id'), kind: str(r, 'Id') === current ? 'This transaction' : 'Transaction', title: typeOf(r) || str(r, 'Name'), sub: str(r, 'Name'), icon: 'list', column: 0, mark: str(r, 'Status') === 'ProcessingError' ? 'Error' : str(r, 'Status'), tone: str(r, 'Status') === 'Processed' ? 'green' : /Error/.test(str(r, 'Status')) ? 'red' : str(r, 'Status') === 'Pending' ? 'amber' : 'gray' });
/** The transactions that belong together, the points each one moved, and the vouchers it gave. */
export function familyPic(rows: readonly Row[], ledger: readonly Row[], vouchers: readonly Row[], current: string): Pic {
  const ids = new Set(rows.map((r) => str(r, 'Id')));
  const child = (r: Row) => ids.has(str(r, 'RelatedJournalId'));
  const entries = ledger.filter((l) => ids.has(str(l, 'TransactionJournalId')));
  return {
    boxes: [
      ...rows.map((r) => ({ ...journalBox(r, current), column: child(r) ? 1 : 0 })),
      ...entries.map((l): PicBox => ({ id: str(l, 'Id'), kind: str(l, 'EventType'), title: `${signed(l) === null ? points(num(l, 'Points')) : plus(signed(l)!)} ${str(l, 'LoyaltyProgramCurrency.Name')}`, sub: str(l, 'ExpiryDate') ? `expires ${str(l, 'ExpiryDate').slice(0, 10)}` : undefined, icon: (signed(l) ?? 0) < 0 ? 'delete' : 'plus', column: 2 })),
      ...vouchers.map((v): PicBox => ({ id: str(v, 'Id'), kind: 'Voucher', title: str(v, 'VoucherDefinition.Name') || str(v, 'VoucherCode'), sub: str(v, 'VoucherCode'), icon: 'flag', mark: str(v, 'Status'), column: 2 })),
    ],
    links: [
      ...rows.filter(child).map((r): PicLink => ({ from: str(r, 'RelatedJournalId'), to: str(r, 'Id') })),
      ...entries.map((l): PicLink => ({ from: str(l, 'TransactionJournalId'), to: str(l, 'Id') })),
      ...vouchers.map((v): PicLink => ({ from: current, to: str(v, 'Id') })),
    ],
    columns: [rows.some(child) ? 'Parent' : 'Transaction', 'Belongs to it', 'What it gave or took'],
    notes: rows.length >= DETAIL_MAX || ledger.length >= DETAIL_MAX ? [`Only the first ${DETAIL_MAX} are shown.`] : [],
  };
}

// ---------------------------------------------------------------------------
// Numbers over time
// ---------------------------------------------------------------------------

export interface Day {
  day: string;
  processed: number;
  pending: number;
  failed: number;
  other: number;
}
/** One entry for each of the last `days` days, also those with none. Days are UTC, like DAY_ONLY. */
export function daily(rows: readonly Row[], days: number, now = Date.now()): Day[] {
  const out = Array.from({ length: days }, (_, i): Day => ({ day: new Date(now - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10), processed: 0, pending: 0, failed: 0, other: 0 }));
  const by = new Map(out.map((d) => [d.day, d]));
  for (const r of rows) {
    const d = by.get(str(r, 'day').slice(0, 10));
    const status = str(r, 'label');
    if (d) d[status === 'Processed' ? 'processed' : status === 'Pending' ? 'pending' : /Error/.test(status) ? 'failed' : 'other'] += num(r, 'n');
  }
  return out;
}

/** The balance after each ledger entry, oldest first, counted back from today's. Null when an entry's direction isn't known. */
export function balances(ledger: readonly Row[], currency: string, now: number): { at: string; n: number }[] | null {
  const mine = ledger.filter((r) => str(r, 'LoyaltyProgramCurrency.Name') === currency).sort((a, b) => str(b, 'ActivityDate').localeCompare(str(a, 'ActivityDate')));
  if (mine.some((r) => signed(r) === null)) return null;
  let n = now;
  return mine
    .map((r) => {
      const point = { at: str(r, 'ActivityDate'), n };
      n -= signed(r)!;
      return point;
    })
    .reverse();
}

/** How far a member is between their tier and the next one up, when it can be told. */
export function towardsNext(current: Row | undefined, tiers: readonly Row[], accounts: readonly Row[]): { next: string; left: number; share: number } | null {
  const qualifying = accounts.filter((a) => str(a, 'LoyaltyProgramCurrency.CurrencyType') === 'Qualifying');
  if (!current || qualifying.length !== 1) return null;
  const group = tiers.filter((x) => str(x, 'LoyaltyTierGroupId') === str(current, 'LoyaltyTierGroupId')).sort((a, b) => num(a, 'SequenceNumber') - num(b, 'SequenceNumber'));
  const at = group.findIndex((x) => str(x, 'Id') === str(current, 'LoyaltyTierId'));
  const next = at < 0 ? undefined : group[at + 1];
  if (!next || get(next, 'MinimumEligibleBalance') === null) return null;
  const [from, to, have] = [num(group[at], 'MinimumEligibleBalance'), num(next, 'MinimumEligibleBalance'), num(qualifying[0], 'PointsBalance')];
  return to > from ? { next: str(next, 'Name'), left: Math.max(0, to - have), share: Math.max(0, Math.min(1, (have - from) / (to - from))) } : null;
}

/** When promotions run, on one line of time: where each starts and ends, from 0 to 1. */
export function timeline(today: string, months = 6): { from: string; to: string; bar: (r: Row) => { start: number; end: number; open: boolean } | null } {
  const day = (s: string) => Date.parse(`${s.slice(0, 10)}T00:00:00Z`);
  const span = months * 30.44 * 86_400_000;
  const [from, to] = [day(today) - span, day(today) + span];
  const at = (ms: number) => Math.max(0, Math.min(1, (ms - from) / (to - from)));
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return {
    from: iso(from),
    to: iso(to),
    bar: (r) => {
      const start = str(r, 'StartDate') ? day(str(r, 'StartDate')) : -Infinity;
      const end = str(r, 'EndDate') ? day(str(r, 'EndDate')) + 86_400_000 : Infinity;
      return end <= from || start >= to ? null : { start: at(start), end: at(end), open: end === Infinity };
    },
  };
}
