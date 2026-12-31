// How a loyalty program is set up: what each step has, what's missing, and what
// another org has differently. It asks for FIELDS(STANDARD), so each org answers
// with the fields it has.

import { get, str, type Answer, type Row } from './loyalty';

export const MOST = 200;
/** In the order `setupOf` expects. The core reads at most 10 at once. */
export const OBJECTS = ['LoyaltyProgram', 'LoyaltyProgramCurrency', 'LoyaltyTierGroup', 'LoyaltyTier', 'LoyaltyTierBenefit', 'Benefit', 'LoyaltyProgramPartner', 'JournalType', 'JournalSubType', 'VoucherDefinition'] as const;
export type SetupObject = (typeof OBJECTS)[number];
/** shortcut: only the first 200 of each are read, page through them when a program has more. */
export const SETUP = OBJECTS.map((o) => `SELECT FIELDS(STANDARD) FROM ${o} ORDER BY Id LIMIT ${MOST}`);

export type Setup = Record<SetupObject, Answer>;
export const setupOf = (answers: readonly Answer[]): Setup => Object.fromEntries(OBJECTS.map((o, i) => [o, answers[i] ?? {}])) as Setup;
export const rowsOf = (setup: Setup, o: SetupObject): Row[] => setup[o].records ?? [];

export type StepKey = 'program' | 'points' | 'tiers' | 'benefits' | 'types' | 'partners' | 'vouchers';
export interface Step {
  key: StepKey;
  title: string;
  what: string;
  /** What the step lists, and what Add makes. */
  object: SetupObject;
  add: string;
  optional?: boolean;
}
export const STEPS: Step[] = [
  { key: 'program', title: 'Program', what: 'The program itself. Everything else belongs to it.', object: 'LoyaltyProgram', add: 'Add a program' },
  { key: 'points', title: 'Points', what: 'Qualifying points decide a member’s tier. Non-qualifying points are the ones members spend.', object: 'LoyaltyProgramCurrency', add: 'Add points' },
  { key: 'tiers', title: 'Tiers', what: 'The levels members move through. Each tier belongs to a tier group.', object: 'LoyaltyTier', add: 'Add a tier' },
  { key: 'benefits', title: 'Benefits', what: 'What members get at each tier.', object: 'Benefit', add: 'Add a benefit', optional: true },
  { key: 'types', title: 'Transaction types', what: 'The journal types and subtypes a transaction can have, like an accrual for a purchase. All programs in the org share them.', object: 'JournalType', add: 'Add a type' },
  { key: 'partners', title: 'Partners', what: 'Companies whose sales earn or spend points in the program.', object: 'LoyaltyProgramPartner', add: 'Add a partner', optional: true },
  { key: 'vouchers', title: 'Vouchers', what: 'The kinds of vouchers members can get. All programs in the org share them.', object: 'VoucherDefinition', add: 'Add a voucher', optional: true },
];

/** The program a row belongs to: LoyaltyProgramId on most objects, ProgramId on some. */
const programOf = (r: Row) => str(r, 'LoyaltyProgramId') || str(r, 'ProgramId');
/** A row that doesn't name its program stays in every one, instead of disappearing. */
const inProgram = (rows: Row[], program: string) => rows.filter((r) => !program || !programOf(r) || programOf(r) === program);

/** The same setup, with only what belongs to one program. */
export function forProgram(setup: Setup, program: string): Setup {
  const only = (o: SetupObject, rows: Row[]): Answer => (setup[o].records ? { records: rows } : setup[o]);
  const groups = inProgram(rowsOf(setup, 'LoyaltyTierGroup'), program);
  const group = new Set(groups.map((r) => str(r, 'Id')));
  const tiers = rowsOf(setup, 'LoyaltyTier').filter((r) => !setup.LoyaltyTierGroup.records || !str(r, 'LoyaltyTierGroupId') || group.has(str(r, 'LoyaltyTierGroupId')));
  const tier = new Set(tiers.map((r) => str(r, 'Id')));
  return {
    ...setup,
    LoyaltyProgram: only('LoyaltyProgram', rowsOf(setup, 'LoyaltyProgram').filter((r) => !program || str(r, 'Id') === program)),
    LoyaltyProgramCurrency: only('LoyaltyProgramCurrency', inProgram(rowsOf(setup, 'LoyaltyProgramCurrency'), program)),
    LoyaltyTierGroup: only('LoyaltyTierGroup', groups),
    LoyaltyTier: only('LoyaltyTier', tiers),
    LoyaltyTierBenefit: only('LoyaltyTierBenefit', rowsOf(setup, 'LoyaltyTierBenefit').filter((r) => tier.has(str(r, 'LoyaltyTierId')))),
    LoyaltyProgramPartner: only('LoyaltyProgramPartner', inProgram(rowsOf(setup, 'LoyaltyProgramPartner'), program)),
  };
}

const names = (rows: Row[]) => rows.map((r) => str(r, 'Name')).join(', ');

/** What a step still needs. `unknown` when its object couldn't be read. */
export function gaps(setup: Setup, key: StepKey): { state: 'ok' | 'missing' | 'empty' | 'unknown'; notes: string[] } {
  const step = STEPS.find((s) => s.key === key)!;
  const needs: Record<StepKey, SetupObject[]> = { program: ['LoyaltyProgram'], points: ['LoyaltyProgramCurrency'], tiers: ['LoyaltyTierGroup', 'LoyaltyTier'], benefits: ['Benefit', 'LoyaltyTierBenefit', 'LoyaltyTier'], types: ['JournalType'], partners: ['LoyaltyProgramPartner'], vouchers: ['VoucherDefinition'] };
  const failed = needs[key].find((o) => !setup[o].records);
  if (failed) return { state: 'unknown', notes: [setup[failed].error?.message ?? 'Salesforce didn’t answer.'] };
  const rows = rowsOf(setup, step.object);
  if (!rows.length && step.optional) return { state: 'empty', notes: [] };
  const notes: string[] = [];
  if (key === 'program') {
    if (!rows.length) notes.push('There is no loyalty program yet.');
    else if (!rows.some((r) => str(r, 'Status') === 'Active')) notes.push('No program is active.');
  }
  if (key === 'points') {
    const has = (type: string) => rows.some((r) => str(r, 'CurrencyType') === type);
    if (!has('NonQualifying')) notes.push('No non-qualifying points, so members have nothing to spend.');
    if (!has('Qualifying')) notes.push('No qualifying points, so activity can’t move members between tiers.');
  }
  if (key === 'tiers') {
    const used = new Set(rows.map((r) => str(r, 'LoyaltyTierGroupId')));
    const groups = rowsOf(setup, 'LoyaltyTierGroup');
    const bare = groups.filter((g) => !used.has(str(g, 'Id')));
    if (!groups.length) notes.push('There is no tier group yet. A tier needs one.');
    else if (bare.length) notes.push(`No tiers in ${names(bare)}.`);
  }
  if (key === 'benefits') {
    const given = new Set(rowsOf(setup, 'LoyaltyTierBenefit').map((r) => str(r, 'LoyaltyTierId')));
    const bare = rowsOf(setup, 'LoyaltyTier').filter((r) => !given.has(str(r, 'Id')));
    if (bare.length) notes.push(`No benefits at ${names(bare)}.`);
  }
  if (key === 'types')
    for (const type of ['Accrual', 'Redemption']) if (!rows.some((r) => str(r, 'Name').toLowerCase() === type.toLowerCase())) notes.push(`No journal type is named ${type}.`);
  return { state: notes.length ? 'missing' : 'ok', notes };
}

/** Salesforce's own fields, which say nothing about the setup. */
const SYSTEM = /^(attributes|Id|IsDeleted|OwnerId|SystemModstamp|UserRecordAccessId|(Created|LastModified)(Date|ById)|Last(Viewed|Referenced)Date|MayEdit|IsLocked)$/;
export const label = (field: string) => {
  const w = field.replace(/Id$/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return w[0].toUpperCase() + w.slice(1);
};
const isId = (v: unknown) => typeof v === 'string' && /^[a-zA-Z0-9]{18}$/.test(v);

/** Every record's name, to show instead of its Id. */
export const namesOf = (setup: Setup) => new Map(OBJECTS.flatMap((o) => rowsOf(setup, o).map((r) => [str(r, 'Id'), str(r, 'Name')] as const)));

/** A row's own values, with names for the records it points at. Ids of records that weren't read are left out: they differ in every org. */
export function values(row: Row, by: ReadonlyMap<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(row)) {
    if (SYSTEM.test(k) || k === 'Name' || v === null || v === '' || typeof v === 'object') continue;
    if (/Id$/.test(k) && isId(v)) {
      const name = by.get(String(v));
      if (name) out[k] = name;
    } else out[k] = typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);
  }
  return out;
}

/** The fields worth a column: those that say something, status and type first. */
export function columns(all: readonly Record<string, string>[], most = 5): string[] {
  const keys = [...new Set(all.flatMap((v) => Object.keys(v)))].filter((k) => !/Description|ProgramId$|CurrencyIsoCode/.test(k));
  const rank = (k: string) => (/^(Status|IsActive)$/.test(k) ? 0 : /Type|Group|Sequence|Model/.test(k) ? 1 : 2);
  return keys.sort((a, b) => rank(a) - rank(b)).slice(0, most);
}

export interface Difference {
  step: string;
  name: string;
  /** Null: only in the other org. */
  here: Record<string, string> | null;
  there: Record<string, string> | null;
  /** The fields that differ, when both have it. */
  fields: string[];
}
/** Which step an object's differences are under, and what its rows belong to: two groups can both have a Gold tier. */
const OWNER: Partial<Record<SetupObject, string>> = { LoyaltyProgramCurrency: 'LoyaltyProgramId', LoyaltyTierGroup: 'LoyaltyProgramId', LoyaltyTier: 'LoyaltyTierGroupId', JournalSubType: 'JournalTypeId' };
const UNDER: Record<SetupObject, string> = { LoyaltyProgram: 'Program', LoyaltyProgramCurrency: 'Points', LoyaltyTierGroup: 'Tier group', LoyaltyTier: 'Tier', LoyaltyTierBenefit: 'Benefit at a tier', Benefit: 'Benefit', LoyaltyProgramPartner: 'Partner', JournalType: 'Transaction type', JournalSubType: 'Transaction subtype', VoucherDefinition: 'Voucher' };

/** What two orgs set up differently, by name. An object one of them couldn't read, or that has more than were read, is `skipped`. */
export function compareSetup(here: Setup, there: Setup): { list: Difference[]; skipped: string[] } {
  const list: Difference[] = [];
  const skipped: string[] = [];
  const [mine, theirs] = [here, there].map(namesOf);
  for (const o of OBJECTS) {
    const [a, b] = [here[o].records, there[o].records];
    if (!a || !b || a.length >= MOST || b.length >= MOST) {
      skipped.push(UNDER[o]);
      continue;
    }
    const index = (rows: Row[], by: Map<string, string>) => {
      const seen = new Map<string, number>();
      return new Map(
        rows.map((r) => {
          const v = values(r, by);
          // A tier's benefit has a number for a name, which is another one in every org.
          const plain = o === 'LoyaltyTierBenefit' ? `${v.BenefitId ?? 'A benefit'} at ${v.LoyaltyTierId ?? 'a tier'}` : [OWNER[o] && v[OWNER[o]!], str(r, 'Name')].filter(Boolean).join(' / ');
          // Two partners can have the same name: each counts, in the order they were made.
          const n = (seen.get(plain.toLowerCase()) ?? 0) + 1;
          seen.set(plain.toLowerCase(), n);
          const name = n > 1 ? `${plain} (${n})` : plain;
          return [name.toLowerCase(), { name, v }] as const;
        }),
      );
    };
    const [x, y] = [index(a, mine), index(b, theirs)];
    for (const key of new Set([...x.keys(), ...y.keys()])) {
      const [p, r] = [x.get(key), y.get(key)];
      const fields = p && r ? [...new Set([...Object.keys(p.v), ...Object.keys(r.v)])].filter((k) => (p.v[k] ?? '') !== (r.v[k] ?? '')) : [];
      if (!p || !r || fields.length) list.push({ step: UNDER[o], name: (p ?? r)!.name, here: p?.v ?? null, there: r?.v ?? null, fields });
    }
  }
  return { list, skipped };
}

/** The benefits given at a tier. */
export const benefitsAt = (setup: Setup, tier: string, by: ReadonlyMap<string, string>): string[] =>
  rowsOf(setup, 'LoyaltyTierBenefit').filter((r) => str(r, 'LoyaltyTierId') === tier).map((r) => by.get(str(r, 'BenefitId')) || str(r, 'Name'));
/** By tier group, then in their order. */
export const tiersInOrder = (rows: readonly Row[]): Row[] => [...rows].sort((a, b) => str(a, 'LoyaltyTierGroupId').localeCompare(str(b, 'LoyaltyTierGroupId')) || Number(get(a, 'SequenceNumber') ?? 0) - Number(get(b, 'SequenceNumber') ?? 0));
