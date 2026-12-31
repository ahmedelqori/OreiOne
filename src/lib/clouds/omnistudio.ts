// OmniStudio and the Business Rules Engine: guided forms, the procedures and data
// mappers behind them, cards, and the tables and expression sets that decide. Both
// kinds: on the platform (OmniProcess…) and in the older Vlocity packages.
// Names from developer.salesforce.com/docs, Object Reference: OmniProcess,
// OmniProcessElement, OmniDataTransform, OmniUiCard, OmniScriptSavedSession,
// ExpressionSet, ExpressionSetVersion, DecisionTable, CalculationMatrix, all seen in two
// orgs; the packages' names from Vlocity's own build tool (github.com/vlocityinc/vlocity_build,
// lib/datapacksexpanddefinition.yaml and querydefinition.yaml).

import { num, str, type Row } from '../loyalty';
import { span, type Check, type Cloud, type Kind, type Num, type Thing } from './engine';

/** The same things under their two sets of names. */
interface Names {
  key: string;
  /** Said after a name when an org can have both. */
  tail: string;
  script: string; type: string; sub: string; language: string; version: string; active: string; procedure: string;
  element: string; parent: string; up: string; settings: string; elementType: string;
  mapper: string; mapperType: string;
  card: string; cardActive: string; /** The package’s cards have no version field that its build tool names. */ cardVersion: string; cardSource: string;
}
const PLATFORM: Names = {
  key: '', tail: '',
  script: 'OmniProcess', type: 'Type', sub: 'SubType', language: 'Language', version: 'VersionNumber', active: 'IsActive', procedure: 'IsIntegrationProcedure',
  element: 'OmniProcessElement', parent: 'OmniProcessId', up: 'OmniProcess', settings: 'PropertySetConfig', elementType: 'Type',
  mapper: 'OmniDataTransform', mapperType: 'Type',
  card: 'OmniUiCard', cardActive: 'IsActive', cardVersion: 'VersionNumber', cardSource: 'DataSourceConfig',
};
const PACKAGE: Names = {
  key: 'package-', tail: ' of the package',
  script: '{v}__OmniScript__c', type: '{v}__Type__c', sub: '{v}__SubType__c', language: '{v}__Language__c', version: '{v}__Version__c', active: '{v}__IsActive__c', procedure: '{v}__IsProcedure__c',
  element: '{v}__Element__c', parent: '{v}__OmniScriptId__c', up: '{v}__OmniScriptId__r', settings: '{v}__PropertySet__c', elementType: '{v}__Type__c',
  mapper: '{v}__DRBundle__c', mapperType: '{v}__Type__c',
  card: '{v}__VlocityCard__c', cardActive: '{v}__Active__c', cardVersion: '', cardSource: '{v}__Definition__c',
};

const tidy = (s: string) => s.trim().toLowerCase();
const fullName = (r: Row, n: Names, at = '') => [n.type, n.sub].map((f) => str(r, `${at}${f}`)).join('_');
/** What a step's or a card's settings call by name. */
export function calls(settings: string): { procedures: string[]; mappers: string[] } {
  const all = (keys: string) => [...settings.matchAll(new RegExp(`\\\\*"(?:${keys})\\\\*"\\s*:\\s*\\\\*"([^"\\\\]+)\\\\*"`, 'g'))].map((m) => m[1]).filter((x) => x.trim() && !/[%{]/.test(x));
  return { procedures: all('integrationProcedureKey|ipMethod|preIP|postIP'), mappers: all('bundle|postTransformBundle|preTransformBundle') };
}
/** Steps that call a procedure without an active version, or a data mapper that isn't there. */
export function broken(steps: readonly Row[], scripts: readonly Row[], mappers: readonly Row[], n: Names): Row[] {
  const procedures = new Map<string, boolean>();
  for (const s of scripts) if (s[n.procedure] === true) procedures.set(tidy(fullName(s, n)), (procedures.get(tidy(fullName(s, n))) ?? false) || s[n.active] === true);
  const there = new Set(mappers.map((m) => tidy(str(m, 'Name'))));
  return steps.flatMap((s) => {
    const c = calls(str(s, n.settings));
    const problem = [
      ...c.procedures.filter((p) => !procedures.get(tidy(p))).map((p) => `${p} ${procedures.has(tidy(p)) ? 'has no active version' : 'isn’t in this org'}`),
      ...c.mappers.filter((m) => !there.has(tidy(m))).map((m) => `Data mapper ${m} isn’t in this org`),
    ];
    return problem.length ? [{ ...s, [n.settings]: undefined, inside: fullName(s, n, `${n.up}.`), problem: [...new Set(problem)].join(', ') }] : [];
  });
}
/** All versions of the same form or procedure, together. */
function versions(scripts: readonly Row[], n: Names): Row[][] {
  const by = new Map<string, Row[]>();
  for (const s of scripts) {
    const k = tidy(`${fullName(s, n)}|${str(s, n.language)}|${s[n.procedure] === true}`);
    by.set(k, [...(by.get(k) ?? []), s]);
  }
  return [...by.values()].map((v) => v.sort((a, b) => num(b, n.version) - num(a, n.version)));
}

function parts(n: Names): { numbers: Num[]; checks: Check[]; setup: Kind[]; script: Thing } {
  const columns = [`${n.type}|Type`, `${n.sub}|Subtype`, `${n.language}|Language`, `${n.version}|Version`, 'LastModifiedDate'];
  const script: Thing = { object: n.script, one: 'OmniScript or procedure', many: 'OmniScripts and procedures', name: 'Name', show: columns };
  const step: Thing = { object: n.element, one: 'step', many: 'steps', name: 'Name', show: ['inside|Inside', 'problem|Problem', `${n.elementType}|Kind`] };
  const mapper: Thing = { object: n.mapper, one: 'data mapper', many: 'data mappers', name: 'Name', show: [`${n.mapperType}|Kind`, 'LastModifiedDate'] };
  const SCRIPTS = `SELECT Id, Name, ${n.type}, ${n.sub}, ${n.language}, ${n.version}, ${n.active}, ${n.procedure}, LastModifiedDate FROM ${n.script} ORDER BY LastModifiedDate DESC LIMIT 2000`;
  const STEPS = `SELECT Id, Name, ${n.elementType}, ${n.settings}, ${n.up}.${n.type}, ${n.up}.${n.sub} FROM ${n.element} WHERE ${n.up}.${n.active} = true AND (${n.elementType} LIKE 'DataRaptor%' OR ${n.elementType} LIKE 'Integration Procedure%') LIMIT 2000`;
  const MAPPERS = `SELECT Id, Name, ${n.mapperType}, LastModifiedDate FROM ${n.mapper} LIMIT 2000`;
  const CARDS = `SELECT Id, Name, ${n.cardSource} FROM ${n.card} WHERE ${n.cardActive} = true LIMIT 2000`;
  return {
    script,
    numbers: [
      { key: `${n.key}scripts`, label: `Active OmniScripts${n.tail}`, of: { ...script, one: 'OmniScript', many: 'OmniScripts' }, where: `${n.active} = true AND ${n.procedure} = false`, outOf: { where: `${n.procedure} = false`, what: 'versions' }, order: 'LastModifiedDate DESC' },
      { key: `${n.key}procedures`, label: `Active Integration Procedures${n.tail}`, of: { ...script, one: 'procedure', many: 'procedures' }, where: `${n.active} = true AND ${n.procedure} = true`, outOf: { where: `${n.procedure} = true`, what: 'versions' }, order: 'LastModifiedDate DESC' },
      { key: `${n.key}mappers`, label: `Data mappers${n.tail}`, of: mapper, order: 'LastModifiedDate DESC' },
      { key: `${n.key}cards`, label: `Active FlexCards${n.tail}`, of: { object: n.card, one: 'card', many: 'cards', name: 'Name', show: [...(n.cardVersion ? [`${n.cardVersion}|Version`] : []), 'LastModifiedDate'] }, where: `${n.cardActive} = true`, outOf: { what: 'versions' } },
    ],
    checks: [
      {
        key: `${n.key}broken`, title: `Calls to something missing${n.tail}`, level: 'high', of: step,
        read: [{ soql: STEPS }, { soql: SCRIPTS }, { soql: MAPPERS }],
        pick: ([steps, scripts, mappers]) => broken(steps, scripts, mappers, n),
        say: ['step of an active form or procedure calls something that’s missing or not active', 'steps of active forms or procedures call something that’s missing or not active'],
        why: 'It fails when somebody gets to that step, often without saying why. After a deployment this is the first thing to check.',
        todo: 'Activate what it calls, or deploy it too. If the name changed, pick the new one in the step.',
      },
      {
        key: `${n.key}twins`, title: `Several active versions${n.tail}`, level: 'high', of: script,
        read: [{ soql: SCRIPTS }],
        pick: ([all]) => versions(all, n).flatMap((v) => { const on = v.filter((x) => x[n.active] === true); return on.length > 1 ? on : []; }),
        partial: true,
        say: ['version is active next to another of the same name', 'versions are active next to another of the same name'],
        why: 'Which one people get isn’t sure. It happens after a data load or a deployment, never in the designer.',
        todo: 'Switch the older ones off in the designer.',
      },
      {
        key: `${n.key}newer`, title: `Newer versions not active${n.tail}`, level: 'low', of: script,
        read: [{ soql: SCRIPTS }],
        pick: ([all]) => versions(all, n).flatMap((v) => (v[0][n.active] !== true && v.some((x) => x[n.active] === true) ? [v[0]] : [])),
        partial: true,
        say: ['form or procedure has a newer version than the active one', 'forms or procedures have a newer version than the active one'],
        why: 'Either work in progress, or a change everybody thinks is live.',
        todo: 'Ask who changed it last: activate it or delete it.',
      },
      {
        key: `${n.key}off`, title: `Without an active version${n.tail}`, level: 'low', of: script,
        read: [{ soql: SCRIPTS }],
        pick: ([all]) => versions(all, n).flatMap((v) => (v.some((x) => x[n.active] === true) ? [] : [v[0]])),
        say: ['form or procedure has no active version', 'forms or procedures have no active version'],
        why: 'Nobody can use it. After a deployment it usually means that the activation failed.',
        todo: 'Activate it, or delete what nobody needs.',
      },
      {
        key: `${n.key}long`, title: `Very long ones${n.tail}`, level: 'medium', of: { ...script, show: [`${n.type}|Type`, `${n.sub}|Subtype`, 'steps|Steps', 'LastModifiedDate'] },
        read: [{ soql: `SELECT ${n.parent}, COUNT(Id) n FROM ${n.element} GROUP BY ${n.parent} HAVING COUNT(Id) > 150 LIMIT 200` }, { soql: `SELECT Id, Name, ${n.type}, ${n.sub}, LastModifiedDate FROM ${n.script} WHERE Id IN {0.${n.parent}} AND ${n.active} = true` }],
        pick: ([counts, scripts]) => scripts.map((s) => ({ ...s, steps: Number(counts.find((c) => str(c, n.parent) === str(s, 'Id'))?.n) || 0 })).sort((a, b) => b.steps - a.steps),
        partial: true,
        say: ['active form or procedure has more than 150 steps', 'active forms or procedures have more than 150 steps'],
        why: 'It opens slowly, and it’s hard to change without breaking something.',
        todo: 'Move parts into a reusable OmniScript, or several calls into one Integration Procedure.',
      },
      {
        key: `${n.key}idle`, title: `Data mappers nothing calls${n.tail}`, level: 'low', of: mapper,
        read: [{ soql: STEPS }, { soql: MAPPERS }, { soql: CARDS }],
        pick: ([steps, mappers, cards]) => { const used = new Set([...steps.map((s) => str(s, n.settings)), ...cards.map((c) => str(c, n.cardSource))].flatMap((x) => calls(x).mappers).map(tidy)); return mappers.filter((m) => !used.has(tidy(str(m, 'Name')))); },
        say: ['data mapper isn’t called by any active form, procedure or card', 'data mappers aren’t called by any active form, procedure or card'],
        why: 'They’re deployed and maintained for nothing. Apex, a flow or another system can still call them, which this page doesn’t see.',
        todo: 'Search your code for the name before you delete one.',
      },
    ],
    setup: [
      { key: `${n.key}scripts`, title: `OmniScripts${n.tail}`, what: 'Guided forms, one line for each version', object: n.script, where: `${n.procedure} = false`, name: 'Name', show: columns.slice(0, 4), state: { field: n.active }, match: [n.type, n.sub, n.language, n.version] },
      { key: `${n.key}procedures`, title: `Integration Procedures${n.tail}`, what: 'What runs on the server for a form, a card or another system', object: n.script, where: `${n.procedure} = true`, name: 'Name', show: columns.slice(0, 4), state: { field: n.active }, match: [n.type, n.sub, n.version] },
      { key: `${n.key}steps`, title: `Steps of the active ones${n.tail}`, what: 'Each step with its settings', object: n.element, where: `${n.up}.${n.active} = true`, name: 'Name', show: [`${n.up}.${n.type}|Type`, `${n.up}.${n.sub}|Subtype`, `${n.elementType}|Kind`], match: [`${n.up}.${n.type}`, `${n.up}.${n.sub}`, `${n.up}.${n.language}`, 'Name'] },
      { key: `${n.key}mappers`, title: `Data mappers${n.tail}`, what: 'Once DataRaptors: they read, write and reshape data', object: n.mapper, name: 'Name', show: [`${n.mapperType}|Kind`], skip: ['GlobalKey', '{v}__GlobalKey__c'] },
      { key: `${n.key}cards`, title: `FlexCards${n.tail}`, what: 'Cards that show data on a page', object: n.card, name: 'Name', show: n.cardVersion ? [`${n.cardVersion}|Version`] : [], state: { field: n.cardActive }, match: ['Name', ...(n.cardVersion ? [n.cardVersion] : [])] },
    ],
  };
}
const own = parts(PLATFORM);
const old = parts(PACKAGE);

const table: Thing = { object: 'DecisionTable', one: 'decision table', many: 'decision tables', name: 'MasterLabel', show: ['SourceObject', 'Status', 'RefreshStatus', 'LastSyncDate', 'RefreshFailureReason'] };
const expression: Thing = { object: 'ExpressionSet', one: 'expression set', many: 'expression sets', name: 'Name', show: ['ApiName', 'UsageType', 'LastModifiedDate'] };
const matrix: Thing = { object: 'CalculationMatrix', one: 'decision matrix', many: 'decision matrices', name: 'Name', show: ['Type', 'LastModifiedDate'] };
const log: Thing = { object: 'OmniComponentErrorLog', one: 'error', many: 'errors', name: 'SourceName', show: ['SourceType', 'Action', 'ErrorCode', 'ErrorMessage', 'ErrorDateTime'] };
const session: Thing = { object: 'OmniScriptSavedSession', one: 'saved form', many: 'saved forms', name: 'Name', show: ['OmniScriptType', 'OmniScriptSubType', 'Status', 'LastSavedDateTime'] };

export const omnistudio: Cloud = {
  key: 'omnistudio',
  name: 'OmniStudio and business rules',
  what: 'Guided forms, the procedures behind them, and the tables that decide',
  words: 'omniscript flexcard flex cards integration procedure dataraptor data mapper vlocity bre business rules engine expression set decision table decision matrix calculation',
  here: { objects: ['OmniProcess', '{v}__OmniScript__c', 'ExpressionSet', 'DecisionTable'], license: /omnistudio|business rules engine|vlocity/i },
  prefixes: ['vlocity_cmt', 'vlocity_ins', 'vlocity_ps'],
  used: [
    { of: own.script, date: 'LastModifiedDate', where: 'IsActive = true' },
    { of: old.script, date: 'LastModifiedDate', where: '{v}__IsActive__c = true' },
    { of: session, date: 'LastSavedDateTime' },
    { of: { ...table, one: 'refresh of a decision table', many: 'refreshes of decision tables' }, date: 'LastSyncDate', where: "Status = 'Active'" },
  ],
  numbers: [
    ...own.numbers,
    ...old.numbers,
    { key: 'errors', label: 'Errors, last 7 days', of: log, ...span('ErrorDateTime', 7), good: 'down', order: 'ErrorDateTime DESC' },
    { key: 'tables', label: 'Active decision tables', of: table, where: "Status = 'Active'", outOf: { what: 'tables' } },
    { key: 'expressions', label: 'Expression sets', of: expression },
    { key: 'sessions', label: 'Forms saved, last 7 days', of: session, ...span('LastSavedDateTime', 7), order: 'LastSavedDateTime DESC' },
  ],
  checks: [
    ...own.checks,
    ...old.checks,
    {
      key: 'errors', title: 'Errors people met', level: 'high', of: log, where: 'ErrorDateTime = LAST_N_DAYS:7', order: 'ErrorDateTime DESC',
      say: ['error was logged by a form, procedure, card or data mapper in the last 7 days', 'errors were logged by forms, procedures, cards or data mappers in the last 7 days'],
      why: 'Somebody was filling in a form, or another system got no answer.',
      todo: 'Sort by name. Start with the one that comes back most.',
    },
    {
      key: 'refresh', title: 'Decision tables that didn’t refresh', level: 'high', of: table, where: "Status = 'Active' AND (RefreshStatus = 'Failed' OR HasIncrementalSyncFailed = true)",
      say: ['active decision table couldn’t be refreshed', 'active decision tables couldn’t be refreshed'],
      why: 'It decides with old rows: old prices, old rules.',
      todo: 'Read the reason, correct the source records or the table’s columns, then refresh it.',
    },
    {
      key: 'stale', title: 'Decision tables not refreshed lately', level: 'medium', of: table, where: "Status = 'Active' AND DataSourceType != 'CsvUpload' AND LastSyncDate < LAST_N_DAYS:30", order: 'LastSyncDate',
      say: ['active decision table was last refreshed over 30 days ago', 'active decision tables were last refreshed over 30 days ago'],
      why: 'What changed since then in its source records isn’t used.',
      todo: 'Refresh it, and schedule a flow that refreshes it after changes.',
    },
    {
      key: 'idle-sets', title: 'Expression sets without an active version', level: 'medium', of: expression, where: 'Id NOT IN (SELECT ExpressionSetId FROM ExpressionSetVersion WHERE IsActive = true)',
      say: ['expression set has no active version', 'expression sets have no active version'],
      why: 'A flow or procedure that calls it fails.',
      todo: 'Activate a version, or delete the set if nothing calls it.',
    },
    {
      key: 'ended', title: 'Rules whose dates have passed', level: 'high', of: { object: 'ExpressionSetVersion', one: 'version', many: 'versions', name: 'Name', show: ['ExpressionSet.Name|Expression set', 'VersionNumber', 'StartDateTime', 'EndDateTime'] },
      read: [{ soql: 'SELECT Id, Name, ExpressionSetId, ExpressionSet.Name, VersionNumber, StartDateTime, EndDateTime FROM ExpressionSetVersion WHERE IsActive = true LIMIT 2000' }],
      pick: ([all], now) => {
        const runs = (r: Row) => (!str(r, 'EndDateTime') || Date.parse(str(r, 'EndDateTime')) > now.getTime()) && (!str(r, 'StartDateTime') || Date.parse(str(r, 'StartDateTime')) <= now.getTime());
        const fine = new Set(all.filter(runs).map((r) => str(r, 'ExpressionSetId')));
        return all.filter((r) => !fine.has(str(r, 'ExpressionSetId')));
      },
      say: ['active version is outside its dates, and its expression set has no other', 'active versions are outside their dates, and their expression set has no other'],
      why: 'The rule looks active and never runs.',
      todo: 'Move the end date, or activate the version that follows it.',
    },
    {
      key: 'matrices', title: 'Decision matrices without an active version', level: 'medium', of: matrix, where: 'Id NOT IN (SELECT CalculationMatrixId FROM CalculationMatrixVersion WHERE IsEnabled = true)',
      say: ['decision matrix has no active version', 'decision matrices have no active version'],
      why: 'Whatever looks a value up in it gets nothing.',
      todo: 'Activate a version, or delete the matrix.',
    },
    {
      key: 'loads', title: 'Matrix rows that didn’t load', level: 'high', of: { object: 'CalculationMatrixVersion', one: 'matrix version', many: 'matrix versions', name: 'Name', show: ['CalculationMatrix.Name|Matrix', 'LoadProcessStatus', 'IsEnabled', 'LastModifiedDate'] }, where: "LoadProcessStatus IN ('Failed', 'CompletedWithErrors') AND IsEnabled = true",
      say: ['active matrix version has rows that failed to load', 'active matrix versions have rows that failed to load'],
      why: 'Some lookups find no row, and nobody sees an error.',
      todo: 'Load the file again and compare the number of rows.',
    },
  ],
  setup: [
    ...own.setup,
    ...old.setup,
    { key: 'tables', title: 'Decision tables', what: 'Rows of an object or a file that decide an outcome', object: 'DecisionTable', name: 'DeveloperName', show: ['MasterLabel', 'SourceObject', 'UsageType', 'LastSyncDate'], state: { field: 'Status', draft: ['Draft', 'ActivationInProgress'] }, skip: ['LastSyncDate', 'LastIncrementalSyncDate', 'RefreshStatus'] },
    { key: 'expressions', title: 'Expression sets', what: 'Calculations and conditions in steps', object: 'ExpressionSet', name: 'ApiName', show: ['Name', 'UsageType', 'InterfaceSourceType'] },
    { key: 'expression-versions', title: 'Versions of the expression sets', what: 'With their dates and rank', object: 'ExpressionSetVersion', name: 'Name', show: ['ExpressionSet.Name|Expression set', 'VersionNumber', 'Rank', 'StartDateTime', 'EndDateTime'], state: { field: 'IsActive' }, match: ['ExpressionSet.ApiName', 'VersionNumber'] },
    { key: 'matrices', title: 'Decision matrices', what: 'Tables with rows typed or loaded by hand', object: 'CalculationMatrix', name: 'UniqueName', show: ['Name', 'Type'] },
    { key: 'matrix-versions', title: 'Versions of the matrices', what: 'With their dates and rank', object: 'CalculationMatrixVersion', name: 'Name', show: ['CalculationMatrix.Name|Matrix', 'VersionNumber', 'Rank', 'StartDateTime', 'EndDateTime'], state: { field: 'IsEnabled' }, match: ['CalculationMatrix.UniqueName', 'VersionNumber'] },
  ],
  stories: [{
    of: session,
    find: ['Name', 'RelatedName', 'OmniScriptType'],
    under: ['RelatedRecordIdentifier', 'OmniScriptId'],
    moments: [
      { at: 'CreatedDate', say: 'Form started[: {OmniScriptType}][ {OmniScriptSubType}][ by {CreatedBy.Name}]' },
      { at: 'LastSavedDateTime', say: 'Saved the last time[: {Status}]' },
    ],
    steps: [
      { key: 'form', what: 'changes to the form', from: 'OmniProcess', where: 'Id IN {record.OmniScriptId}', moments: [{ at: 'LastModifiedDate', say: 'The form itself, version {VersionNumber}, was changed the last time[ by {LastModifiedBy.Name}]' }] },
    ],
  }],
  go: {
    setup: [['OmniProcess fields', 'ObjectManager/OmniProcess/Details/view'], ['Installed packages', 'ImportedPackage/home'], ['Remote sites', 'SecurityRemoteProxy/home'], ['Named credentials', 'NamedCredential/home']],
    pages: ['uses', 'configs', 'flows'],
    also: ['shared', 'insurance', 'communications'],
  },
  cant: ['Calls from Apex, from Lightning components and from other systems: search them on the Where Used page.', 'Procedures whose name is put together while they run (with % or {}) aren’t checked.'],
};
