// Media: advertising that’s offered, sold and delivered, and the space it goes on.
// Names from developer.salesforce.com/docs/industries/media-developer-guide: AdOpportunity,
// AdQuote, AdOrderItem, AdSpaceSpecification, AdSpaceCapacity, AdServer, AdServerAccount,
// MediaChannel, RequestForProposal, RequestForProposalOpp, AdOperationJobRun.

import { num, type Row } from '../loyalty';
import { span, type Cloud, type Thing } from './engine';
import { around, objectPage } from './parts';

const line: Thing = { object: 'AdOrderItem', one: 'ad line', many: 'ad lines', name: 'Name', show: ['Order.OrderNumber|Order', 'MediaType', 'AdRequestedStartDate', 'AdRequestedEndDate', 'AdRequestedQuantity', 'AdServerProposalLineStatus'] };
const ask: Thing = { object: 'RequestForProposal', one: 'request for proposal', many: 'requests for proposals', name: 'Name', show: ['Account.Name|Account', 'Status', 'ReceivedOn', 'DueBy'] };
const space: Thing = { object: 'AdSpaceSpecification', one: 'ad space', many: 'ad spaces', name: 'Name', show: ['Type', 'AdSpaceType', 'CreativeFormatType', 'StartDateTime', 'EndDateTime'] };
const capacity: Thing = { object: 'AdSpaceCapacity', one: 'period', many: 'periods', name: 'Name', show: ['StartDate', 'EndDate', 'TotalCapacity', 'BookedCount', 'ReservedCount', 'AvailableCapacity'] };
const RUNS = 'AdRequestedStartDate <= {now} AND AdRequestedEndDate >= {now}';

export const media: Cloud = {
  key: 'media',
  name: 'Media',
  what: 'Advertising that’s offered, sold and shown',
  words: 'media cloud advertising sales management asm ad space inventory linear digital print rfp subscribers publisher broadcaster agentforce media vlocity',
  here: { objects: ['AdOrderItem', 'AdSpaceSpecification'], license: /media cloud|advertising sales/i },
  used: [{ of: line, date: 'CreatedDate' }, { of: ask, date: 'CreatedDate' }],
  numbers: [
    { key: 'running', label: 'Ad lines running', of: line, where: RUNS, order: 'AdRequestedEndDate' },
    { key: 'starting', label: 'Starting in 7 days', of: line, where: 'AdRequestedStartDate > {now} AND AdRequestedStartDate <= NEXT_N_DAYS:7', order: 'AdRequestedStartDate' },
    { key: 'sold', label: 'Sold, last 30 days', of: line, ...span('CreatedDate', 30), good: 'up', order: 'CreatedDate DESC' },
    { key: 'asked', label: 'Requests, last 30 days', of: ask, ...span('ReceivedOn', 30), good: 'up', order: 'ReceivedOn DESC' },
    { key: 'spaces', label: 'Ad spaces on sale', of: space, where: 'IsActive = true', outOf: { what: 'spaces' } },
    { key: 'free', label: 'Places free, next 30 days', of: capacity, where: 'IsActive = true AND StartDate >= TODAY AND StartDate <= NEXT_N_DAYS:30', sum: 'AvailableCapacity', order: 'StartDate' },
  ],
  checks: [
    {
      key: 'unsent', title: 'Starting and not in the ad server', level: 'high', of: line, where: 'AdRequestedStartDate <= NEXT_N_DAYS:3 AND AdRequestedEndDate >= {now} AND AdServerProposalLineStatus = null', order: 'AdRequestedStartDate',
      say: ['ad line runs now or in 3 days, and has no status from the ad server', 'ad lines run now or in 3 days, and have no status from the ad server'],
      why: 'It was sold and may not be shown. Every day costs money back.',
      todo: 'Look at the last job runs below. Print and TV lines may be fine without one.',
    },
    {
      key: 'creative', title: 'Starting without a creative', level: 'high', of: { ...line, show: ['Order.OrderNumber|Order', 'MediaType', 'AdRequestedStartDate', 'AdCreativeUrl'] }, where: 'AdRequestedStartDate <= NEXT_N_DAYS:3 AND AdRequestedEndDate >= {now} AND AdCreativeUrl = null', order: 'AdRequestedStartDate',
      say: ['ad line runs now or in 3 days without the address of a creative', 'ad lines run now or in 3 days without the address of a creative'],
      why: 'There’s nothing to show.',
      todo: 'Ask the agency for the material, oldest start first.',
    },
    {
      key: 'over', title: 'Space sold twice', level: 'high', of: capacity,
      read: [{ soql: 'SELECT Id, Name, StartDate, EndDate, TotalCapacity, BookedCount, ReservedCount, AvailableCapacity FROM AdSpaceCapacity WHERE IsActive = true AND EndDate >= TODAY ORDER BY StartDate LIMIT 2000' }],
      pick: ([all]) => overbooked(all), partial: true,
      say: ['period has more booked than there is', 'periods have more booked than there is'],
      why: 'Somebody’s ad won’t run.',
      todo: 'Move the newest booking, or offer another space.',
    },
    {
      key: 'due', title: 'Requests due in 3 days', level: 'high', of: ask, where: 'DueBy >= TODAY AND DueBy <= NEXT_N_DAYS:3 AND Id NOT IN (SELECT RequestForProposalId FROM RequestForProposalOpp)', order: 'DueBy',
      say: ['request for a proposal is due within 3 days and has no opportunity', 'requests for proposals are due within 3 days and have no opportunity'],
      why: 'Nobody seems to be working on the answer.',
      todo: 'Give it to a seller today.',
    },
    {
      key: 'closed', title: 'Spaces past their end', level: 'medium', of: space, where: 'IsActive = true AND EndDateTime < {now}', order: 'EndDateTime DESC',
      say: ['ad space is on sale and its end date has passed', 'ad spaces are on sale and their end date has passed'],
      why: 'Sellers offer what doesn’t exist any more.',
      todo: 'Give them a new end date or switch them off.',
    },
    {
      key: 'server', title: 'Ad servers without a connection', level: 'high', of: { object: 'AdServer', one: 'ad server', many: 'ad servers', name: 'Name', show: ['AdServerCompany', 'AdServerApplicationName', 'NamedCredentialReference'] }, where: 'NamedCredentialReference = null', order: 'Name',
      say: ['ad server has no named credential', 'ad servers have no named credential'],
      why: 'Nothing can be sent there.',
      todo: 'Create the named credential, and put its name on the ad server.',
    },
    {
      key: 'reserved', title: 'Space held for nothing', level: 'low', of: capacity, where: 'IsActive = true AND StartDate >= TODAY AND StartDate <= NEXT_N_DAYS:7 AND ReservedCount > 0', order: 'StartDate',
      say: ['period starts within 7 days and still has reservations nobody booked', 'periods start within 7 days and still have reservations nobody booked'],
      why: 'It could still be sold to somebody else.',
      todo: 'Ask the sellers to book or let go.',
    },
  ],
  setup: [
    { key: 'channels', title: 'Media channels', what: 'Sites, stations and titles', object: 'MediaChannel', name: 'Name', show: ['MediaType', 'PublicationFrequency', 'Publisher.Name|Publisher'], state: { field: 'IsActive' }, used: { by: 'AdSpaceSpecification', field: 'MediaChannelId' } },
    { key: 'spaces', title: 'Ad spaces', what: 'What can be sold', object: 'AdSpaceSpecification', name: 'Name', show: ['MediaChannel.Name|Channel', 'Type', 'CreativeFormatType'], state: { field: 'IsActive' }, match: ['MediaChannel.Name', 'Name'] },
    { key: 'servers', title: 'Ad servers', what: 'The systems that show the ads', object: 'AdServer', name: 'Name', show: ['AdServerCompany', 'NamedCredentialReference'], used: { by: 'AdServerAccount', field: 'AdServerId' } },
    ...around(['AdOpportunity', 'AdQuote', 'AdOrderItem', 'AdSpaceSpecification', 'RequestForProposal']),
  ],
  stories: [{
    of: line, find: ['Name'], under: ['OrderId', 'AdSpaceSpecificationId'],
    moments: [{ at: 'CreatedDate', say: 'Sold[ by {CreatedBy.Name}][: {AdRequestedQuantity}]' }, { at: 'AdRequestedStartDate', say: 'Should start' }, { at: 'LastModifiedDate', say: 'Changed the last time[: {AdServerProposalLineStatus}]' }, { at: 'AdRequestedEndDate', say: 'Should end' }],
    steps: [{ key: 'order', what: 'the order', from: 'Order', where: 'Id IN {record.OrderId}', moments: [{ at: 'CreatedDate', say: 'Order {OrderNumber} made' }, { at: 'ActivatedDate', say: 'Order {OrderNumber} activated' }] }],
  }],
  go: { setup: [objectPage('Ad order items', 'AdOrderItem'), objectPage('Ad spaces', 'AdSpaceSpecification'), ['Named credentials', 'NamedCredential/home']], pages: ['configs', 'dictionary'], also: ['omnistudio', 'communications', 'shared'] },
  cant: ['How often an ad was really shown: that’s in the ad server, unless its numbers are loaded here.'],
};
/** Periods with more booked than there is. */
export function overbooked(all: readonly Row[]): Row[] {
  return all.filter((r) => num(r, 'TotalCapacity') > 0 && num(r, 'BookedCount') > num(r, 'TotalCapacity'));
}
