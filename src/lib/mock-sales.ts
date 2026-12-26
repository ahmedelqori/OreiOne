// A made-up sales team for the browser preview, answering the Sales Cloud page's
// queries. Null when a query isn't its own.

import type { Answer, Row } from './loyalty';

const DAY = 86_400_000;
const iso = (ago: number) => new Date(Date.now() - ago * DAY).toISOString().replace('Z', '+0000');
const date = (ahead: number) => new Date(Date.now() + ahead * DAY).toISOString().slice(0, 10);
const id = (prefix: string, n: number) => `${prefix}5j00000S${String(n).padStart(4, '0')}AAA`.slice(0, 18);
const STAGES: [string, number, string, boolean, boolean][] = [['Prospecting', 10, 'Pipeline', false, false], ['Qualification', 25, 'Pipeline', false, false], ['Proposal', 60, 'Best Case', false, false], ['Negotiation', 50, 'Commit', false, false], ['Closed Won', 100, 'Closed', true, true], ['Closed Lost', 0, 'Omitted', true, false]];
const OWNERS = ['Maya Chen', 'Omar Haddad', 'Priya Nair', 'Lucas Martin'];
const COMPANIES = ['Northwind', 'Contoso', 'Globex', 'Initech', 'Umbra Retail', 'Blue Harbor', 'Stellar Foods', 'Apex Freight', 'Lumen Energy', 'Orchid Hotels', 'Atlas Bank', 'Verde Farms'];
const KINDS = ['renewal', 'expansion', 'new site', 'pilot'];

interface Mock {
  i: number;
  created: number;
  steps: { ago: number; stage: number; amount: number; close: number }[];
}
const deals: Mock[] = Array.from({ length: 48 }, (_, i) => {
  const amount = 12_000 + ((i * 7919) % 90) * 1500;
  const created = i % 6 === 0 ? 4 + i / 3 : 45 + ((i * 37) % 160);
  const close = i % 7 === 3 ? -9 : 5 + ((i * 13) % 120);
  const steps = [{ ago: created, stage: i % 3, amount, close }];
  const recent = 2 + (i % 20);
  if (created > 40) {
    if (i % 5 === 1) steps.push({ ago: recent, stage: 4, amount, close: -recent });
    else if (i % 9 === 2) steps.push({ ago: recent, stage: 5, amount, close: -recent });
    else if (i % 4 === 2) steps.push({ ago: recent, stage: 3, amount: Math.round(amount * (i % 8 === 2 ? 1.3 : 0.75)), close });
    else if (i % 11 === 4) steps.push({ ago: recent, stage: i % 3, amount, close: close + 90 });
  }
  return { i, created, steps };
});
const nameOf = (i: number) => `${COMPANIES[i % 12]} ${KINDS[(i + Math.floor(i / 12)) % 4]}`;
const dealRow = (d: Mock): Row => {
  const s = d.steps[d.steps.length - 1];
  const [stage, probability, , closed, won] = STAGES[s.stage];
  return {
    Id: id('006', d.i), Name: nameOf(d.i), Account: { Name: COMPANIES[d.i % 12] }, Owner: { Name: OWNERS[d.i % 4], IsActive: d.i % 4 !== 3 }, Amount: d.i % 17 === 5 ? null : s.amount, StageName: stage, CloseDate: date(s.close), CreatedDate: iso(d.created),
    IsClosed: closed, IsWon: won, Probability: probability, NextStep: d.i % 3 ? 'Send the proposal' : null, LastActivityDate: d.i % 5 === 3 ? null : date(-((d.i * 7) % 50)), LastStageChangeDate: iso(s.ago), PushCount: d.i % 8 === 3 ? 4 : 0,
  };
};
const LEADS: Row[] = Array.from({ length: 34 }, (_, i) => ({
  Id: id('00Q', i), Name: ['Layla Farouk', 'Ben Ortiz', 'Sofia Rossi', 'Kenji Tanaka', 'Amara Okafor', 'Noah Weber', 'Elena Petrova'][i % 7], Company: COMPANIES[(i * 5) % 12], Status: ['New', 'Working', 'Nurturing'][i % 3],
  Email: i % 8 === 6 ? null : `${i % 10 === 4 ? 'info' : `lead${i}`}@${COMPANIES[i % 10 === 4 ? 4 : i % 12].split(' ')[0].toLowerCase()}.example`, Phone: i % 8 === 6 ? null : '(415) 555-0100', OwnerId: i % 6 === 5 ? '00G5j00000Queue1AAA' : id('005', i % 4), Owner: { Name: i % 6 === 5 ? 'New leads' : OWNERS[i % 4] },
  CreatedDate: iso(3 + i * 4), LastActivityDate: i % 3 ? date(-i) : null,
}));

function one(q: string): Row[] | null {
  const from = / FROM (\w+)/.exec(q)?.[1] ?? '';
  if (from === 'Opportunity' && q.includes('SystemModstamp >=')) return deals.map(dealRow);
  if (from === 'Opportunity' && q.includes('StageName label')) return STAGES.slice(0, 4).map(([label], i) => ({ label, n: deals.filter((d) => d.steps[d.steps.length - 1].stage === i).length })).concat({ label: 'Verbal OK', n: 3 });
  if (from === 'OpportunityHistory') {
    const only = /OpportunityId = '(\w+)'/.exec(q)?.[1];
    return deals.filter((d) => !only || id('006', d.i) === only).flatMap((d) => d.steps.map((s) => ({ OpportunityId: id('006', d.i), StageName: STAGES[s.stage][0], Amount: s.amount, CloseDate: date(s.close), CreatedDate: iso(s.ago), CreatedBy: { Name: OWNERS[d.i % 4] } }))).sort((a, b) => a.CreatedDate.localeCompare(b.CreatedDate));
  }
  if (from === 'OpportunityFieldHistory' && q.includes('OpportunityId =')) return [{ Field: 'NextStep', OldValue: null, NewValue: 'Send the proposal', CreatedDate: iso(12), CreatedBy: { Name: OWNERS[0] } }];
  if (from === 'Task' && q.includes('WhatId =')) return [{ Subject: 'Call about the price', Status: 'Completed', ActivityDate: date(-8), CreatedDate: iso(9), Owner: { Name: OWNERS[1] } }];
  if (from === 'Event' && q.includes('WhatId =')) return [{ Subject: 'Product demo', ActivityDateTime: iso(20), CreatedDate: iso(25), Owner: { Name: OWNERS[0] } }];
  if (from === 'OpportunityContactRole') return deals.filter((d) => d.i % 4).map((d) => ({ OpportunityId: id('006', d.i) }));
  if (from === 'OpportunityStage') return STAGES.map(([MasterLabel, DefaultProbability, ForecastCategoryName, IsClosed, IsWon], i) => ({ MasterLabel, ApiName: MasterLabel, IsActive: true, IsClosed, IsWon, DefaultProbability, ForecastCategoryName, SortOrder: i + 1 }));
  if (from === 'Period') return [];
  if (from === 'Lead' && q.includes('IsConverted = false')) return LEADS;
  if (from === 'User' && q.includes('SELECT OwnerId FROM Lead')) return [{ Id: id('005', 3) }];
  if (from === 'RecordType' && q.includes("'Opportunity'")) return [{ Name: 'New Business', IsActive: true, BusinessProcessId: '0191' }, { Name: 'Renewal', IsActive: true, BusinessProcessId: '0192' }];
  if (from === 'BusinessProcess') return [{ Id: '0191', Name: 'Full sale', IsActive: true }, { Id: '0192', Name: 'Short renewal', IsActive: true }];
  if (from === 'LeadStatus') return [['New', false, true], ['Working', false, false], ['Nurturing', false, false], ['Qualified', true, false]].map(([MasterLabel, IsConverted, IsDefault]) => ({ MasterLabel, IsConverted, IsDefault }));
  if (from === 'AssignmentRule') return [{ Name: 'By region', Active: true }];
  if (from === 'DuplicateRule') return [{ MasterLabel: 'Standard Account Duplicate Rule', IsActive: true, SobjectType: 'Account' }, { MasterLabel: 'Standard Lead Duplicate Rule', IsActive: false, SobjectType: 'Lead' }, { MasterLabel: 'Standard Contact Duplicate Rule', IsActive: true, SobjectType: 'Contact' }];
  if (from === 'Pricebook2') return [{ Name: 'Standard Price Book', IsActive: true, IsStandard: true }, { Name: 'Partners', IsActive: true, IsStandard: false }];
  if (from === 'Product2' && q.includes('NOT IN')) return [{ Name: 'Onsite training', ProductCode: 'TRN-02' }, { Name: 'Premium support', ProductCode: 'SUP-09' }];
  if (from === 'ForecastingType') return [{ MasterLabel: 'Opportunity Revenue', IsActive: true }];
  return null;
}

export function mockSales(queries: readonly string[]): Answer[] | null {
  const all = queries.map(one);
  return all.every((r) => r === null) ? null : all.map((r) => (r ? { records: r } : { error: { message: 'sObject type is not supported.', name: 'INVALID_TYPE' } }));
}
