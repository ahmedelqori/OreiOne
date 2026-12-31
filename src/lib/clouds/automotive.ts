// Automotive: the vehicles customers drive, their recalls, warranties and services, and fleets.
// Names from developer.salesforce.com/docs/industries/automotive-cloud: Vehicle,
// VehicleDefinition, Fleet, FleetAsset, FleetParticipant, AssetMilestone,
// AssetAccountParticipant; Object Reference: AssetWarranty.

import { span, type Cloud, type Thing } from './engine';
import { around, objectPage } from './parts';

const vehicle: Thing = { object: 'Vehicle', one: 'vehicle', many: 'vehicles', name: 'Name', show: ['CurrentOwner.Name|Owner', 'MakeName', 'ModelName', 'ModelYear', 'ActiveRecallCount', 'ManufacturerWarrantyEndDate', 'LastServiceDate'] };
const fleet: Thing = { object: 'Fleet', one: 'fleet', many: 'fleets', name: 'Name', show: ['CurrentOwner.Name|Owner', 'Status', 'ActiveAssetCount', 'EffectiveEndDate'] };
const milestone: Thing = { object: 'AssetMilestone', one: 'event', many: 'events', name: 'Name', show: ['Vehicle.Name|Vehicle', 'MilestoneType', 'Stage', 'MilestoneDate', 'ExpiredDate'] };

export const automotive: Cloud = {
  key: 'automotive',
  name: 'Automotive',
  what: 'Vehicles, who drives them, and what they need next',
  words: 'automotive cloud vehicle car dealer oem recall fleet vin driver agentforce automotive captive finance',
  here: { objects: ['Vehicle', 'VehicleDefinition'], license: /automotive/i },
  used: [{ of: vehicle, date: 'LastModifiedDate' }, { of: milestone, date: 'CreatedDate' }],
  numbers: [
    { key: 'vehicles', label: 'Vehicles', of: vehicle, order: 'CreatedDate DESC' },
    { key: 'new', label: 'Added, last 30 days', of: vehicle, ...span('CreatedDate', 30), good: 'up', order: 'CreatedDate DESC' },
    { key: 'recall', label: 'With an open recall', of: vehicle, where: 'IsRecallOpen = true', good: 'down', order: 'ActiveRecallCount DESC NULLS LAST' },
    { key: 'warranty', label: 'Under the maker’s warranty', of: vehicle, where: 'ManufacturerWarrantyEndDate >= TODAY', order: 'ManufacturerWarrantyEndDate' },
    { key: 'serviced', label: 'Serviced, last 30 days', of: vehicle, ...span('LastServiceDate', 30), good: 'up', order: 'LastServiceDate DESC' },
    { key: 'connected', label: 'Connected', of: vehicle, where: 'IsConnectedServiceActive = true', outOf: { what: 'vehicles' } },
    { key: 'fleets', label: 'Active fleets', of: fleet, where: "Status = 'Active'", outOf: { what: 'fleets' } },
  ],
  checks: [
    {
      key: 'recall-nobody', title: 'Recalls without an owner to tell', level: 'high', of: vehicle, where: 'IsRecallOpen = true AND CurrentOwnerId = null', order: 'ActiveRecallCount DESC NULLS LAST',
      say: ['vehicle has an open recall and no owner in Salesforce', 'vehicles have an open recall and no owner in Salesforce'],
      why: 'Nobody can be told that the car isn’t safe.',
      todo: 'Ask the dealers who sold them, or the registration authority where that’s allowed.',
    },
    {
      key: 'recall-old', title: 'Recalls open for long', level: 'high', of: milestone, where: "MilestoneType = 'Critical Recall' AND Stage = 'Active' AND MilestoneDate < LAST_N_DAYS:90", order: 'MilestoneDate',
      say: ['critical recall is open for over 90 days', 'critical recalls are open for over 90 days'],
      why: 'The maker has to prove that it tried to reach the owner.',
      todo: 'Contact the owner over another channel, and note each try.',
    },
    {
      key: 'nobody', title: 'Vehicles of nobody', level: 'medium', of: vehicle, where: 'CurrentOwnerId = null AND CreatedDate < LAST_N_DAYS:30', order: 'CreatedDate DESC',
      say: ['vehicle has no owner after 30 days', 'vehicles have no owner after 30 days'],
      why: 'Service and marketing don’t reach the driver. Dealer stock is fine.',
      todo: 'Take out the stock, then look at how a sale updates the owner.',
    },
    {
      key: 'ending', title: 'Warranties about to end', level: 'medium', of: vehicle, where: 'ManufacturerWarrantyEndDate >= TODAY AND ManufacturerWarrantyEndDate <= NEXT_N_DAYS:60 AND CurrentOwnerId != null', order: 'ManufacturerWarrantyEndDate',
      say: ['vehicle’s warranty ends within 60 days', 'vehicles’ warranties end within 60 days'],
      why: 'It’s the moment for an extension, a service contract or the next car.',
      todo: 'Send the list to the dealers or start a journey with it.',
    },
    {
      key: 'service', title: 'Not seen for service', level: 'low', of: vehicle, where: 'LastServiceDate < LAST_N_MONTHS:18 AND CurrentOwnerId != null', order: 'LastServiceDate',
      say: ['vehicle wasn’t serviced for over 18 months', 'vehicles weren’t serviced for over 18 months'],
      why: 'The customer goes elsewhere, or sold the car.',
      todo: 'Invite them. If the mail comes back, the owner has changed.',
    },
    {
      key: 'odometer', title: 'Odometers that can’t be right', level: 'medium', of: { ...vehicle, show: ['CurrentOwner.Name|Owner', 'OdometerStatus', 'LastOdometerReading', 'OdometerReadingDate'] }, where: "OdometerStatus IN ('Altered', 'Tampered')", order: 'OdometerReadingDate DESC NULLS LAST',
      say: ['vehicle’s odometer was altered or tampered with', 'vehicles’ odometers were altered or tampered with'],
      why: 'Residual value, warranty and resale depend on it.',
      todo: 'Check before a trade-in or a warranty claim is accepted.',
    },
    {
      key: 'fleet-over', title: 'Fleets past their end', level: 'medium', of: fleet, where: "Status = 'Active' AND EffectiveEndDate < TODAY", order: 'EffectiveEndDate',
      say: ['fleet is active and its end date has passed', 'fleets are active and their end date has passed'],
      why: 'Fleet prices and services are still given.',
      todo: 'Renew the contract, or switch the fleet off.',
    },
    {
      key: 'asset', title: 'Vehicles without an asset', level: 'low', of: vehicle, where: 'AssetId = null', order: 'CreatedDate DESC',
      say: ['vehicle has no asset', 'vehicles have no asset'],
      why: 'Warranties, milestones and cases hang on the asset, so none can be added.',
      todo: 'Create the assets in the same load that creates the vehicles.',
    },
  ],
  setup: [
    { key: 'definitions', title: 'Vehicle definitions', what: 'The models and variants', object: 'VehicleDefinition', name: 'Name', show: ['ModelCode', 'VariantName', 'FuelType', 'Product.Name|Product'], used: { by: 'Vehicle', field: 'VehicleDefinitionId' }, match: ['ModelCode', 'Name'] },
    { key: 'terms', title: 'Warranty terms', what: 'How long and how much each warranty covers', object: 'WarrantyTerm', name: 'WarrantyTermName', show: ['WarrantyType', 'WarrantyDuration', 'WarrantyUnitOfTime'], state: { field: 'IsActive' }, used: { by: 'AssetWarranty', field: 'WarrantyTermId' } },
    ...around(['Vehicle', 'VehicleDefinition', 'Fleet', 'FleetAsset', 'AssetMilestone', 'AssetWarranty', 'AssetAccountParticipant']),
  ],
  stories: [{
    of: vehicle, find: ['Name', 'VehicleIdentificationNumber', 'ChassisNumber'], under: ['CurrentOwnerId', 'AssetId'],
    moments: [
      { at: 'ManufacturedDate', say: 'Built[ in {ManufacturingPlantName}]' },
      { at: 'ManufacturerWarrantyStartDt', say: 'The maker’s warranty starts' },
      { at: 'LastServiceDate', say: 'Serviced the last time' },
      { at: 'OdometerReadingDate', say: 'Odometer read[: {LastOdometerReading}]' },
      { at: 'ManufacturerWarrantyEndDate', say: 'The maker’s warranty ends' },
    ],
    steps: [
      { key: 'events', what: 'the milestones', from: 'AssetMilestone', where: 'VehicleId IN {record}', moments: [{ at: 'MilestoneDate', say: '{MilestoneType}[: {Description}]' }] },
      { key: 'people', what: 'the people', from: 'AssetAccountParticipant', where: 'VehicleId IN {record}', moments: [{ at: 'EffectiveStartDate', say: '{Account.Name} became {StakeholderRole}' }, { at: 'EffectiveEndDate', say: '{Account.Name} is no longer {StakeholderRole}' }] },
      { key: 'cover', what: 'the other warranties', from: 'AssetWarranty', where: 'AssetId IN {record.AssetId}', moments: [{ at: 'StartDate', say: 'Warranty {AssetWarrantyNumber} starts[: {WarrantyType}]' }, { at: 'EndDate', say: 'Warranty {AssetWarrantyNumber} ends' }] },
    ],
  }],
  go: { setup: [objectPage('Vehicles', 'Vehicle'), objectPage('Vehicle definitions', 'VehicleDefinition'), objectPage('Fleets', 'Fleet')], pages: ['configs', 'dictionary'], also: ['shared', 'manufacturing', 'field-service'] },
  cant: ['What the car itself sends: telematics records aren’t in the documentation this page is built on.'],
};
