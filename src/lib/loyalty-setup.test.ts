import { describe, expect, it } from 'vitest';
import { columns, compareSetup, forProgram, gaps, namesOf, OBJECTS, rowsOf, setupOf, values, type SetupObject } from './loyalty-setup';
import type { Row } from './loyalty';

const id = (n: number) => `0lp5j000000${String(n).padStart(4, '0')}AAA`;
const make = (rows: Partial<Record<SetupObject, Row[]>>) => setupOf(OBJECTS.map((o) => ({ records: rows[o] ?? [] })));
const program = (n: number, Name = 'Rewards') => ({ Id: id(n), Name, Status: 'Active' });
const full = (n: number, min = 100) =>
  make({
    LoyaltyProgram: [program(n)],
    LoyaltyProgramCurrency: [{ Id: id(n + 1), Name: 'Miles', CurrencyType: 'NonQualifying', LoyaltyProgramId: id(n) }, { Id: id(n + 2), Name: 'Status', CurrencyType: 'Qualifying', LoyaltyProgramId: id(n) }],
    LoyaltyTierGroup: [{ Id: id(n + 3), Name: 'Main', LoyaltyProgramId: id(n) }],
    LoyaltyTier: [{ Id: id(n + 4), Name: 'Gold', LoyaltyTierGroupId: id(n + 3), MinimumEligibleBalance: min }],
    Benefit: [{ Id: id(n + 5), Name: 'Lounge' }],
    LoyaltyTierBenefit: [{ Id: id(n + 6), Name: `LTB-${n}`, LoyaltyTierId: id(n + 4), BenefitId: id(n + 5) }],
    JournalType: [{ Id: id(n + 7), Name: 'Accrual' }, { Id: id(n + 8), Name: 'Redemption' }],
  });

describe('loyalty setup', () => {
  it('says what each step still needs', () => {
    expect((['program', 'points', 'tiers', 'benefits', 'types', 'partners'] as const).map((k) => gaps(full(1), k).state)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'empty']);
    const bare = make({ LoyaltyProgram: [{ ...program(1), Status: 'Draft' }], LoyaltyTierGroup: [{ Id: id(3), Name: 'Main' }], JournalType: [{ Id: id(7), Name: 'accrual' }] });
    expect(gaps(bare, 'program').notes).toEqual(['No program is active.']);
    expect(gaps(bare, 'points').notes).toHaveLength(2);
    expect(gaps(bare, 'tiers').notes).toEqual(['No tiers in Main.']);
    expect(gaps(bare, 'types').notes).toEqual(['No journal type is named Redemption.']);
    expect(gaps(setupOf([{ error: { message: 'No access', name: null } }]), 'program')).toEqual({ state: 'unknown', notes: ['No access'] });
  });

  it('keeps one program’s part', () => {
    const a = full(1);
    const b = full(50);
    const both = setupOf(OBJECTS.map((o) => ({ records: [...rowsOf(a, o), ...rowsOf(b, o)] })));
    const one = forProgram(both, id(50));
    expect((['LoyaltyProgram', 'LoyaltyProgramCurrency', 'LoyaltyTier', 'LoyaltyTierBenefit'] as const).map((o) => rowsOf(one, o).length)).toEqual([1, 2, 1, 1]);
    expect(rowsOf(one, 'LoyaltyTier')[0].Id).toBe(id(54));
  });

  it('compares two orgs by name, never by Id', () => {
    expect(compareSetup(full(1), full(50))).toEqual({ list: [], skipped: [] });
    const { list } = compareSetup(full(1), full(50, 250));
    expect(list.map((d) => [d.step, d.name, d.fields, d.here?.MinimumEligibleBalance, d.there?.MinimumEligibleBalance])).toEqual([['Tier', 'Main / Gold', ['MinimumEligibleBalance'], '100', '250']]);
    const less = { ...full(50), Benefit: { records: [] }, LoyaltyTierBenefit: { records: [] }, JournalType: { error: { message: 'x', name: null } } };
    const d = compareSetup(full(1), less);
    expect(d.list.map((x) => [x.name, x.there])).toEqual([['Lounge at Gold', null], ['Lounge', null]]);
    expect(d.skipped).toEqual(['Transaction type']);
    // Two partners with one name are two, not one.
    const partners = (...names: string[]) => make({ LoyaltyProgramPartner: names.map((Name, i) => ({ Id: id(70 + i), Name })) });
    expect(compareSetup(partners('Acme Water'), partners('Acme Water', 'Acme Water')).list.map((x) => [x.name, x.here])).toEqual([['Acme Water (2)', null]]);
  });

  it('shows names instead of Ids, and leaves Salesforce’s own fields out', () => {
    const s = full(1);
    expect(values({ ...rowsOf(s, 'LoyaltyTier')[0], CreatedDate: 'x', IsPrimary: false, OtherId: id(999) }, namesOf(s))).toEqual({ LoyaltyTierGroupId: 'Main', MinimumEligibleBalance: '100', IsPrimary: 'No' });
    expect(columns([{ Zeta: '1', Status: 'Active', LoyaltyProgramId: 'P' }])).toEqual(['Status', 'Zeta']);
  });
});
