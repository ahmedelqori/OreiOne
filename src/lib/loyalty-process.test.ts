import { describe, expect, it } from 'vitest';
import { countSteps, filesOf, processGaps, readProgram } from './loyalty-process';
import { MOCK_PROCESSES } from './mock-loyalty';

const file = readProgram({ name: 'Acme_Rewards', xml: MOCK_PROCESSES });
const wrap = (rule: string) => readProgram({ name: 'P', xml: `<LoyaltyProgramSetup><programProcesses><processName>A</processName><rules>${rule}</rules></programProcesses></LoyaltyProgramSetup>` }).processes[0].rules[0].steps;

describe('loyalty processes', () => {
  it('reads each process, with its rules in the order they run', () => {
    expect(file.processes.map((p) => [p.name, p.status, p.runsFor, p.execution])).toEqual([
      ['Accrual Reversal', 'Active', 'Accrual Reversal', 'Batch and real time'],
      ['Purchase Accrual', 'Active', 'Accrual / Purchase', 'Real time'],
      ['Reward Redemption', 'Inactive', 'Redemption', 'Real time'],
    ]);
    const accrual = file.processes[1];
    expect(accrual.rules.map((r) => r.name)).toEqual(['Work out the points', 'Credit points', 'Weekend bonus']);
    const [tier, gold] = accrual.rules[0].steps;
    expect([tier.type, tier.detail]).toEqual(['Get member tier', 'TierGroupName = Status · TierName = MemberTier']);
    expect(gold.detail).toBe('(MemberTier is Gold or MemberTier is Platinum) and TransactionAmount is more than 0');
    expect(gold.steps.map((s) => s.detail)).toEqual(['PointsToCredit = BasePoints * Multiplier']);
    expect(accrual.rules[1].steps[1].detail).toBe('Loyalty program process: Tier Assessment');
  });

  it('keeps steps nothing places, ends on a loop, and refuses half a file', () => {
    const action = (n: string) => `<actions><actionName>${n}</actionName><actionType>RunFlow</actionType></actions>`;
    const map = (a: string, p: string) => `<stepMappings><associatedStep>${a}</associatedStep><parentStep>${p}</parentStep><sequence>1</sequence></stepMappings>`;
    expect(countSteps(wrap(action('x') + action('y') + map('x', 'y') + map('y', 'x')))).toBe(2);
    expect(wrap('<conditions><conditionName>a &lt; b &#38; c</conditionName><conditionFilterCriteria><operator>NotEquals</operator><sourceFieldName>F</sourceFieldName><value>NULL</value></conditionFilterCriteria></conditions>')[0]).toMatchObject({ name: 'a < b & c', detail: 'F is not empty' });
    expect(() => readProgram({ name: 'P', xml: '<LoyaltyProgramSetup><programProcesses>' })).toThrow();
  });

  it('finds a program’s file by its label or name, and says what isn’t covered', () => {
    const other = { ...file, name: 'Other', label: 'Other' };
    expect(filesOf([other, file], 'Acme Rewards')).toEqual({ files: [file], sure: true });
    expect(filesOf([other, { ...file, label: 'Renamed' }], 'ACME rewards').files).toHaveLength(1);
    expect(filesOf([other], 'Acme')).toEqual({ files: [other], sure: false });
    expect(processGaps(file.processes)).toEqual(['No active process runs for Redemption transactions.']);
    expect(processGaps([])).toHaveLength(1);
  });
});
