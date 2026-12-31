// Net Zero: what a company uses and sends into the air, by building, vehicle, supplier and year.
// Names from developer.salesforce.com/docs/industries/netzero-cloud-dev-guide:
// StnryAssetEnvrSrc, StnryAssetEnrgyUse, StnryAssetCrbnFtprnt, VehicleAssetEnrgyUse,
// Scope3EmssnSrc, Scope3CrbnFtprnt, AnnualEmssnInventory, GeneratedWaste, Supplier.

import { str, type Row } from '../loyalty';
import { span, type Cloud, type Thing } from './engine';
import { around, objectPage } from './parts';

const use: Thing = { object: 'StnryAssetEnrgyUse', one: 'energy record', many: 'energy records', name: 'Name', show: ['StnryAssetEnvrSrc.Name|Building', 'FuelType', 'StartDate', 'EndDate', 'FuelConsumption', 'FuelConsumptionUnit'] };
const source: Thing = { object: 'StnryAssetEnvrSrc', one: 'building', many: 'buildings', name: 'Name', show: ['StationaryAssetType', 'BusinessRegion', 'Country', 'last|Last energy record', 'LeaseExpirationDate'] };
const footprint: Thing = { object: 'StnryAssetCrbnFtprnt', one: 'footprint', many: 'footprints', name: 'Name', show: ['StartDate', 'EndDate', 'FootprintStage', 'AuditApprovalStatus', 'DataGapStatus', 'IsRecordLocked'] };
const chain: Thing = { object: 'Scope3CrbnFtprnt', one: 'value chain footprint', many: 'value chain footprints', name: 'Name', show: ['ReportingYear', 'FootprintStage', 'AuditApprovalStatus', 'IsRecordLocked'] };
const drive: Thing = { object: 'VehicleAssetEnrgyUse', one: 'vehicle record', many: 'vehicle records', name: 'Name', show: ['FuelType', 'StartDate', 'EndDate', 'FuelConsumption', 'Distance'] };
const inventory: Thing = { object: 'AnnualEmssnInventory', one: 'yearly inventory', many: 'yearly inventories', name: 'Name', show: ['FinalScope1EmssnInTco2e', 'FinalScope2EmssnInTco2e', 'FinalScope3EmssnInTco2e', 'IsRecordLocked'] };

/** Records of one building and one fuel whose days are in another's too: counted twice. */
export function twice(all: readonly Row[]): Row[] {
  const by = new Map<string, Row[]>();
  for (const r of all) {
    const k = `${str(r, 'StnryAssetEnvrSrcId')} ${str(r, 'FuelType')}`;
    by.set(k, [...(by.get(k) ?? []), r]);
  }
  return [...by.values()].flatMap((list) => {
    const rows = list.filter((r) => str(r, 'StartDate') && str(r, 'EndDate')).sort((a, b) => str(a, 'StartDate').localeCompare(str(b, 'StartDate')));
    let until = '';
    return rows.filter((r) => { const over = str(r, 'StartDate') <= until && until !== ''; until = str(r, 'EndDate') > until ? str(r, 'EndDate') : until; return over; });
  });
}

export const netZero: Cloud = {
  key: 'net-zero',
  name: 'Net Zero',
  what: 'What the company uses, and what it sends into the air',
  words: 'net zero cloud sustainability cloud carbon footprint emissions scope 1 2 3 esg csrd energy use supplier waste agentforce net zero',
  here: { objects: ['StnryAssetEnrgyUse', 'AnnualEmssnInventory'], license: /net zero|sustainability/i },
  used: [{ of: use, date: 'CreatedDate' }, { of: drive, date: 'CreatedDate' }, { of: chain, date: 'LastModifiedDate' }],
  numbers: [
    { key: 'uses', label: 'Energy records, last 30 days', of: use, ...span('CreatedDate', 30), good: 'up', order: 'CreatedDate DESC' },
    { key: 'electric', label: 'CO₂ from buildings this year, kg', of: use, where: 'EndDate = THIS_YEAR', before: { where: 'EndDate = LAST_YEAR', when: 'all of last year' }, sum: 'Co2EmissionsInKg', good: 'down', order: 'Co2EmissionsInKg DESC NULLS LAST' },
    { key: 'vehicles', label: 'CO₂ from vehicles this year, kg', of: drive, where: 'EndDate = THIS_YEAR', before: { where: 'EndDate = LAST_YEAR', when: 'all of last year' }, sum: 'Co2EmissionsInKg', good: 'down', order: 'Co2EmissionsInKg DESC NULLS LAST' },
    { key: 'buildings', label: 'Buildings', of: { ...source, show: ['StationaryAssetType', 'BusinessRegion', 'Country', 'LeaseExpirationDate'] } },
    { key: 'inventories', label: 'Yearly inventories', of: inventory, order: 'CreatedDate DESC' },
    { key: 'suppliers', label: 'Suppliers', of: { object: 'Supplier', one: 'supplier', many: 'suppliers', name: 'Name', show: ['Account.Name|Account', 'IndustryName', 'Region'] } },
  ],
  checks: [
    {
      key: 'quiet', title: 'Buildings without energy data', level: 'high', of: source,
      read: [{ soql: 'SELECT Id, Name, StationaryAssetType, BusinessRegion, Country, LeaseExpirationDate FROM StnryAssetEnvrSrc WHERE (LeaseExpirationDate = null OR LeaseExpirationDate >= TODAY) AND CreatedDate < LAST_N_DAYS:90 LIMIT 2000' }, { soql: 'SELECT StnryAssetEnvrSrcId, MAX(EndDate) latest FROM StnryAssetEnrgyUse GROUP BY StnryAssetEnvrSrcId LIMIT 2000' }],
      pick: ([buildings, uses], now) => { const last = new Map(uses.map((u) => [str(u, 'StnryAssetEnvrSrcId'), str(u, 'latest')])); const limit = new Date(now.getTime() - 90 * 86_400_000).toISOString().slice(0, 10); return buildings.map((b) => ({ ...b, last: last.get(str(b, 'Id')) ?? '' })).filter((b) => b.last < limit); },
      say: ['building has no energy record for the last 90 days', 'buildings have no energy record for the last 90 days'],
      why: 'The report will have a gap, or a guess, and the auditor finds both.',
      todo: 'Ask the site for its bills. If all stopped on one day, look at the import.',
    },
    {
      key: 'twice', title: 'Energy counted twice', level: 'high', of: use,
      read: [{ soql: 'SELECT Id, Name, StnryAssetEnvrSrcId, StnryAssetEnvrSrc.Name, FuelType, StartDate, EndDate, FuelConsumption, FuelConsumptionUnit FROM StnryAssetEnrgyUse WHERE EndDate = LAST_N_DAYS:400 ORDER BY StnryAssetEnvrSrcId, StartDate LIMIT 2000' }],
      pick: ([all]) => twice(all), partial: true,
      say: ['energy record covers days that another one of the same building and fuel covers', 'energy records cover days that another one of the same building and fuel covers'],
      why: 'The emissions look higher than they are. Two meters in one building are fine.',
      todo: 'Compare the two bills, then delete the one that was loaded twice.',
    },
    {
      key: 'factor', title: 'Electricity without a factor', level: 'high', of: use, where: "FuelType = 'Electricity' AND ElectricityEmissionFactorsId = null AND EndDate = LAST_N_DAYS:400", order: 'EndDate DESC',
      say: ['electricity record has no emission factor', 'electricity records have no emission factor'],
      why: 'Its emissions count as nothing.',
      todo: 'Set the factor on the building, then calculate again. New years need the new factor sets.',
    },
    {
      key: 'loose', title: 'Footprints in no inventory', level: 'medium', of: footprint, where: 'AnnualEmssnInventoryId = null AND EndDate < TODAY', order: 'EndDate DESC',
      say: ['building’s footprint is in no yearly inventory', 'buildings’ footprints are in no yearly inventory'],
      why: 'It isn’t in the company’s total.',
      todo: 'Add it to its year, then roll up again.',
    },
    {
      key: 'loose-chain', title: 'Value chain in no inventory', level: 'medium', of: chain, where: 'AnnualEmssnInventoryId = null AND EndDate < TODAY', order: 'EndDate DESC',
      say: ['value chain footprint is in no yearly inventory', 'value chain footprints are in no yearly inventory'],
      why: 'It isn’t in the company’s total.',
      todo: 'Add it to its year, then roll up again.',
    },
    {
      key: 'open', title: 'Old years still open', level: 'medium', of: footprint, where: 'IsRecordLocked = false AND EndDate < LAST_N_DAYS:365', order: 'EndDate',
      say: ['footprint is over a year old and can still be changed', 'footprints are over a year old and can still be changed'],
      why: 'A published number can change without anybody noticing.',
      todo: 'Lock the records once the audit is done.',
    },
    {
      key: 'lease', title: 'Buildings whose lease ended', level: 'low', of: { ...source, show: ['StationaryAssetType', 'BusinessRegion', 'Country', 'LeaseExpirationDate'] }, where: 'LeaseExpirationDate < TODAY', order: 'LeaseExpirationDate DESC',
      say: ['building’s lease has ended', 'buildings’ leases have ended'],
      why: 'Either it’s still used and the date is wrong, or its energy is still counted.',
      todo: 'Ask the site, then correct the date or stop its records.',
    },
  ],
  setup: [
    { key: 'inventories', title: 'Yearly inventories', what: 'One total for each year', object: 'AnnualEmssnInventory', name: 'Name', show: ['FinalEmssnInTco2e', 'IsRecordLocked'], used: { by: 'StnryAssetCrbnFtprnt', field: 'AnnualEmssnInventoryId' } },
    { key: 'sources', title: 'Sources in the value chain', what: 'What suppliers, travel and transport are counted under', object: 'Scope3EmssnSrc', name: 'Name', show: ['Scope3EmissionSourceType', 'BusinessRegion', 'Country'], used: { by: 'Scope3CrbnFtprnt', field: 'Scope3EmssnSrcId' } },
    ...around(['StnryAssetEnvrSrc', 'StnryAssetEnrgyUse', 'StnryAssetCrbnFtprnt', 'VehicleAssetEnrgyUse', 'Scope3CrbnFtprnt', 'AnnualEmssnInventory', 'GeneratedWaste']),
  ],
  stories: [{
    of: { ...source, show: ['StationaryAssetType', 'BusinessRegion', 'Country'] }, find: ['Name'],
    moments: [{ at: 'CreatedDate', say: 'Building added[ by {CreatedBy.Name}]' }, { at: 'LeaseExpirationDate', say: 'The lease ends' }],
    steps: [
      { key: 'uses', what: 'the energy records', from: 'StnryAssetEnrgyUse', where: 'StnryAssetEnvrSrcId IN {record}', moments: [{ at: 'EndDate', say: '{FuelType} until here[: {FuelConsumption}][ {FuelConsumptionUnit}]' }] },
      { key: 'waste', what: 'the waste', from: 'GeneratedWaste', where: 'StnryAssetEnvrSrcId IN {record}', moments: [{ at: 'EndDate', say: 'Waste[: {DisposedWasteQuantity}][ {DisposedWasteQuantityUnit}]' }] },
    ],
  }],
  go: { setup: [objectPage('Buildings', 'StnryAssetEnvrSrc'), objectPage('Energy records', 'StnryAssetEnrgyUse'), objectPage('Yearly inventories', 'AnnualEmssnInventory')], pages: ['configs', 'jobs'], also: ['shared', 'energy'] },
  cant: ['Whether an emission factor is the right one for the country and the year.'],
};
