// Consumer Goods: visits to stores, what was checked there, and what each store should have.
// Names from the Object Reference and Retail Execution pages on developer.salesforce.com/docs:
// Visit, RetailStore, RetailLocationGroup, RetailStoreKpi, RetailVisitKpi, AssessmentTask,
// AssessmentTaskDefinition, AssessmentIndicatorDefinition, InStoreLocation, StoreProduct,
// DeliveryTask. RetailStore was seen in two orgs, empty.

import { num, str, type Row } from '../loyalty';
import { span, type Cloud, type Thing } from './engine';
import { around, objectPage } from './parts';

const visit: Thing = { object: 'Visit', one: 'visit', many: 'visits', name: 'Name', show: ['Place.Name|Store', 'Visitor.Name|Who', 'Status', 'PlannedVisitStartTime', 'ActualVisitStartTime', 'ActualVisitEndTime'] };
const shop: Thing = { object: 'RetailStore', one: 'store', many: 'stores', name: 'Name', show: ['Account.Name|Account', 'StoreType', 'Priority', 'City', 'last|Last visit'] };
const kpi: Thing = { object: 'RetailVisitKpi', one: 'check', many: 'checks', name: 'Visit.Name', show: ['Product.Name|Product', 'AssessmentIndDefinition.Name|What', 'target|Should be', 'actual|Was', 'CreatedDate'] };

/** Checks in stores that found less than there should be. */
export function short(all: readonly Row[]): Row[] {
  return all.flatMap((r) => {
    for (const kind of ['Integer', 'Decimal'] as const) {
      const [target, actual] = [`Target${kind}Value`, `Actual${kind}Value`];
      if (r[target] != null && r[actual] != null && num(r, actual) < num(r, target)) return [{ ...r, target: num(r, target), actual: num(r, actual) }];
    }
    return [];
  });
}

export const consumerGoods: Cloud = {
  key: 'consumer-goods',
  name: 'Consumer Goods',
  what: 'Visits to stores, and what’s on their shelves',
  words: 'consumer goods cloud retail execution store visits planogram shelf route to market trade promotion direct store delivery agentforce consumer goods',
  here: { objects: ['RetailStore', 'RetailVisitKpi'], license: /consumer goods|retail execution|trade promotion/i },
  used: [{ of: visit, date: 'PlannedVisitStartTime', where: 'PlannedVisitStartTime <= {now}' }, { of: kpi, date: 'CreatedDate' }],
  numbers: [
    { key: 'today', label: 'Visits planned today', of: visit, where: 'PlannedVisitStartTime = TODAY', before: { where: 'PlannedVisitStartTime = N_DAYS_AGO:7', when: 'same day last week' }, order: 'PlannedVisitStartTime' },
    { key: 'done', label: 'Visits done, last 7 days', of: visit, ...span('ActualVisitEndTime', 7), good: 'up', order: 'ActualVisitEndTime DESC' },
    { key: 'missed', label: 'Planned and not started, last 7 days', of: visit, where: 'ActualVisitStartTime = null AND PlannedVisitEndTime = LAST_N_DAYS:7 AND PlannedVisitEndTime < {now}', good: 'down', order: 'PlannedVisitEndTime DESC' },
    { key: 'checks', label: 'Checks on shelves, last 7 days', of: { ...kpi, show: ['Product.Name|Product', 'AssessmentIndDefinition.Name|What', 'CreatedDate'] }, ...span('CreatedDate', 7), good: 'up', order: 'CreatedDate DESC' },
    { key: 'stores', label: 'Stores', of: { ...shop, show: ['Account.Name|Account', 'StoreType', 'Priority', 'City'] }, order: 'Name' },
    { key: 'range', label: 'Products listed in stores', of: { object: 'StoreProduct', one: 'listed product', many: 'listed products', name: 'Product.Name', show: ['RetailStore.Name|Store', 'StartDate', 'EndDate'] }, where: 'EndDate = null OR EndDate >= TODAY' },
  ],
  checks: [
    {
      key: 'unvisited', title: 'Stores nobody visits', level: 'high', of: shop,
      read: [{ soql: 'SELECT Id, Name, Account.Name, StoreType, Priority, City FROM RetailStore WHERE CreatedDate < LAST_N_DAYS:60 ORDER BY Name LIMIT 2000' }, { soql: 'SELECT PlaceId, MAX(ActualVisitEndTime) latest FROM Visit WHERE ActualVisitEndTime != null GROUP BY PlaceId LIMIT 2000' }],
      pick: ([stores, visits], now) => { const last = new Map(visits.map((v) => [str(v, 'PlaceId'), str(v, 'latest')])); const limit = now.getTime() - 60 * 86_400_000; return stores.map((s) => ({ ...s, last: last.get(str(s, 'Id')) ?? '' })).filter((s) => !s.last || Date.parse(s.last.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) < limit).sort((a, b) => a.last.localeCompare(b.last)); },
      say: ['store wasn’t visited for 60 days', 'stores weren’t visited for 60 days'],
      why: 'Nobody sees whether your products are on the shelf.',
      todo: 'Sort by priority. Add the important ones to a route, and drop stores that closed.',
    },
    {
      key: 'started', title: 'Visits never ended', level: 'medium', of: visit, where: 'ActualVisitStartTime < LAST_N_DAYS:1 AND ActualVisitEndTime = null', order: 'ActualVisitStartTime DESC',
      say: ['visit was started over a day ago and never ended', 'visits were started over a day ago and never ended'],
      why: 'The phone may still hold its photos and orders.',
      todo: 'Ask the person to open the app with a connection and end it.',
    },
    {
      key: 'skipped', title: 'Visits that didn’t happen', level: 'medium', of: visit, where: 'ActualVisitStartTime = null AND PlannedVisitEndTime < {now} AND PlannedVisitEndTime = LAST_N_DAYS:14', order: 'PlannedVisitEndTime DESC',
      say: ['visit of the last 14 days was planned and never started', 'visits of the last 14 days were planned and never started'],
      why: 'Routes with too many stops are the usual reason.',
      todo: 'Sort by person. Plan the stops again, or shorten the visits.',
    },
    {
      key: 'shelf', title: 'Less on the shelf than agreed', level: 'high', of: kpi,
      read: [{ soql: 'SELECT Id, Visit.Name, Product.Name, AssessmentIndDefinition.Name, TargetIntegerValue, ActualIntegerValue, TargetDecimalValue, ActualDecimalValue, CreatedDate FROM RetailVisitKpi WHERE CreatedDate = LAST_N_DAYS:14 AND (ActualIntegerValue != null OR ActualDecimalValue != null) ORDER BY CreatedDate DESC LIMIT 2000' }],
      pick: ([all]) => short(all), partial: true,
      say: ['check of the last 14 days found less than it should be', 'checks of the last 14 days found less than it should be'],
      why: 'An empty place on the shelf is a sale for somebody else.',
      todo: 'Sort by product: one product everywhere is a supply problem, one store with everything is a talk with its manager.',
    },
    {
      key: 'empty', title: 'Visits without a task', level: 'medium', of: visit, where: 'PlannedVisitStartTime >= {now} AND PlannedVisitStartTime <= NEXT_N_DAYS:7 AND Id NOT IN (SELECT ParentId FROM AssessmentTask)', order: 'PlannedVisitStartTime',
      say: ['visit of the next 7 days has no task', 'visits of the next 7 days have no task'],
      why: 'The person arrives and doesn’t know what to check.',
      todo: 'Give the visits an action plan template: Shared by many shows them.',
    },
    {
      key: 'no-kpi', title: 'Stores without a target', level: 'low', of: { ...shop, show: ['Account.Name|Account', 'StoreType', 'City'] }, where: 'RetailLocationGroupId = null', order: 'Name',
      say: ['store is in no store group', 'stores are in no store group'],
      why: 'Targets are set for store groups, so nothing on its shelf is measured.',
      todo: 'Put it in the group of similar stores.',
    },
    {
      key: 'delisted', title: 'Products past their listing', level: 'low', of: { object: 'StoreProduct', one: 'listed product', many: 'listed products', name: 'Product.Name', show: ['RetailStore.Name|Store', 'StartDate', 'EndDate'] }, where: 'EndDate < TODAY AND EndDate = LAST_N_DAYS:30', order: 'EndDate DESC',
      say: ['product’s listing in a store ended in the last 30 days', 'products’ listings in stores ended in the last 30 days'],
      why: 'It may still be on the shelf, and won’t be counted or reordered.',
      todo: 'Renew the listing, or tell the store to take it off.',
    },
  ],
  setup: [
    { key: 'groups', title: 'Store groups', what: 'Stores that share targets', object: 'RetailLocationGroup', name: 'Name', show: ['LastModifiedDate'], used: { by: 'RetailStore', field: 'RetailLocationGroupId' } },
    { key: 'targets', title: 'Targets for stores', what: 'What each group should have on its shelves', object: 'RetailStoreKpi', name: 'Name', show: ['KpiType', 'AssessmentIndDefinition.Name|What', 'TargetIntegerValue', 'TargetDecimalValue', 'StartDate', 'EndDate'] },
    { key: 'tasks', title: 'Kinds of tasks', what: 'What people do on a visit', object: 'AssessmentTaskDefinition', name: 'Name', show: ['TaskType'], used: { by: 'AssessmentTask', field: 'AssessmentTaskDefinitionId' } },
    { key: 'indicators', title: 'Things that are measured', what: 'Facings, price, stock and so on', object: 'AssessmentIndicatorDefinition', name: 'Name', show: ['DataType'], used: { by: 'RetailVisitKpi', field: 'AssessmentIndDefinitionId' } },
    { key: 'places', title: 'Places in the stores', what: 'Shelves, displays, coolers', object: 'InStoreLocation', name: 'Name', show: ['RetailStore.Name|Store', 'InStoreLocationType', 'Category'], match: ['RetailStore.Name', 'Name'] },
    ...around(['Visit', 'RetailStore', 'RetailVisitKpi', 'RetailStoreKpi', 'AssessmentTask', 'StoreProduct', 'DeliveryTask']),
  ],
  stories: [{
    of: visit, find: ['Name'], under: ['PlaceId', 'VisitorId', 'AccountId'],
    moments: [
      { at: 'CreatedDate', say: 'Planned[ by {CreatedBy.Name}]' },
      { at: 'ActualVisitStartTime', say: 'Visit started', due: 'PlannedVisitStartTime' },
      { at: 'ActualVisitEndTime', say: 'Visit ended[: {Status}]' },
    ],
    steps: [
      { key: 'tasks', what: 'the tasks', from: 'AssessmentTask', where: 'ParentId IN {record}', moments: [{ at: 'StartTime', say: 'Started {Name}' }, { at: 'EndTime', say: 'Finished {Name}[: {Status}]' }] },
      { key: 'checks', what: 'the checks', from: 'RetailVisitKpi', where: 'VisitId IN {record}', moments: [{ at: 'LastModifiedDate', say: 'Checked {AssessmentIndDefinition.Name}[ of {Product.Name}][: {ActualIntegerValue}][ of {TargetIntegerValue}]' }] },
    ],
  }],
  go: { setup: [objectPage('Visits', 'Visit'), objectPage('Stores', 'RetailStore'), objectPage('Targets', 'RetailStoreKpi')], pages: ['configs', 'dictionary'], also: ['shared', 'commerce', 'field-service'] },
  cant: ['The older Consumer Goods package for large field teams keeps its visits in its own objects, which aren’t read here.', 'Photos and image recognition results.'],
};
