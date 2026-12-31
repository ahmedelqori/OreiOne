// Setup that every industry cloud has around its own objects: record types, flows,
// validation rules and triggers. Each description names its objects, and gets the four lists.
// Names from developer.salesforce.com/docs, Object Reference (RecordType, FlowDefinitionView)
// and Tooling API (ValidationRule, ApexTrigger), all seen in two orgs.

import type { Kind } from './engine';

/** Around these objects: what an admin made in this org, without what packages bring. */
// Salesforce takes an object the org doesn't have for an empty value, and would bring every
// flow that starts on none: hence "!= null".
export function around(objects: readonly string[]): Kind[] {
  const these = `(${objects.map((o) => `'${o}'`).join(', ')})`;
  return [
    { key: 'record-types', title: 'Record types', what: 'Of this cloud’s main objects', object: 'RecordType', name: 'DeveloperName', show: ['SobjectType|Object', 'Name', 'Description'], where: `SobjectType IN ${these}`, state: { field: 'IsActive' }, match: ['SobjectType', 'DeveloperName'], always: true },
    { key: 'flows', title: 'Flows', what: 'That start when one of its records changes', object: 'FlowDefinitionView', name: 'Label', show: ['ApiName', 'TriggerObjectOrEventLabel|Starts on', 'TriggerType'], where: `NamespacePrefix = null AND TriggerObjectOrEventId != null AND TriggerObjectOrEvent.QualifiedApiName IN ${these}`, state: { field: 'IsActive' }, match: ['ApiName'], skip: ['DurableId', 'ActiveVersionId', 'LatestVersionId', 'VersionNumber', 'LastModifiedBy', 'TriggerObjectOrEventId', 'OverriddenById', 'OverriddenFlowId', 'SourceTemplateId'], always: true },
    { key: 'rules', title: 'Validation rules', what: 'What its records must look like to be saved', object: 'ValidationRule', tooling: true, name: 'ValidationName', show: ['EntityDefinition.QualifiedApiName|Object', 'ErrorMessage', 'Description'], where: `NamespacePrefix = null AND EntityDefinition.QualifiedApiName IN ${these}`, state: { field: 'Active' }, match: ['EntityDefinition.QualifiedApiName', 'ValidationName'], skip: ['EntityDefinitionId'] },
    { key: 'triggers', title: 'Triggers', what: 'Code that runs when its records are saved', object: 'ApexTrigger', tooling: true, name: 'Name', show: ['TableEnumOrId|Object', 'ApiVersion'], where: `NamespacePrefix = null AND TableEnumOrId IN ${these}`, state: { field: 'Status' }, skip: ['EntityDefinitionId', 'TableEnumOrId', 'BodyCrc'] },
  ];
}

/** The page of an object in Setup, where its fields and layouts are. */
export const objectPage = (title: string, object: string): readonly [string, string] => [title, `ObjectManager/${object}/Details/view`];
