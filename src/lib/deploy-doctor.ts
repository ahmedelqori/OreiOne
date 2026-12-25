// Deploy Doctor: says in plain words why a component or a test failed in a deploy,
// what to do, and which component is missing. It knows Salesforce's usual
// messages; one it doesn't know gets no advice rather than a guess.

import type { ComponentFailure, TestFailure } from './deploy';
import type { Ref } from './release';

export interface Advice {
  why: string;
  fix: string;
  /** What to deploy with it. */
  missing?: Ref;
}
type Rule = [RegExp, (m: RegExpExecArray, f: ComponentFailure) => Advice];

const TYPES: Record<string, string> = { customfield: 'CustomField', customobject: 'CustomObject', apexclass: 'ApexClass', recordtype: 'RecordType', flow: 'Flow', customlabel: 'CustomLabels', permissionset: 'PermissionSet', custompermission: 'CustomPermission', layout: 'Layout', customtab: 'CustomTab', flexipage: 'FlexiPage', queue: 'Queue', group: 'Group', role: 'Role', staticresource: 'StaticResource', quickaction: 'QuickAction', globalvalueset: 'GlobalValueSet', namedcredential: 'NamedCredential', customapplication: 'CustomApplication', report: 'Report', apexpage: 'ApexPage' };
/** "Custom Field", "CustomField" and "custom_field" are one type. */
const typeOf = (word: string) => TYPES[word.replace(/[^a-z]/gi, '').toLowerCase()] ?? null;
const custom = (name: string) => /__(c|mdt|e|x|b|r)$/i.test(name);
const missing = (type: string, name: string, needed = 'It uses'): Advice => ({
  why: `${needed} ${name}, which this org doesn’t have.`,
  fix: 'Deploy it together with this one, or create it there first.',
  missing: { type, name },
});
const objectOf = (f: ComponentFailure) => (/^(CustomField|ValidationRule|RecordType|ListView|FieldSet|CompactLayout)$/.test(f.type) ? f.name.split('.')[0] : f.type === 'Layout' ? f.name.split('-')[0] : f.type === 'CustomObject' ? f.name : null);

const RULES: Rule[] = [
  [/In field: \S+ - no (\w[\w ]*?) named (\S+) found/i, (m) => {
    const type = typeOf(m[1]);
    return type ? missing(type, type === 'CustomLabels' ? 'CustomLabels' : m[2]) : { why: `It uses ${m[2]} (${m[1]}), which this org doesn’t have.`, fix: 'Create it there first, or take it out of this component.' };
  }],
  [/no (CustomObject|ApexClass|CustomField|Flow|Layout|RecordType) named (\S+) found/i, (m) => missing(typeOf(m[1])!, m[2])],
  [/No such column '([^']+)' on (?:entity|sobject of type) '?([\w]+)'?/i, (m) => (custom(m[1]) && !/__r$/i.test(m[1]) ? missing('CustomField', `${m[2]}.${m[1]}`) : { why: `The object ${m[2]} has no field ${m[1]} in this org.`, fix: 'Check the spelling, and whether the feature the field comes with is on there.' })],
  [/Field ([\w.]+) does not exist\.? ?(?:Check spelling)?/i, (m, f) => {
    const name = m[1].includes('.') ? m[1] : objectOf(f) ? `${objectOf(f)}.${m[1]}` : m[1];
    return custom(name) && name.includes('.') ? missing('CustomField', name) : { why: `It uses the field ${m[1]}, which this org doesn’t have.`, fix: 'Deploy the field too, or check its spelling.' };
  }],
  [/(?:Variable does not exist|Method does not exist or incorrect signature): (?:void )?(\w+)/i, (m) => ({ why: `The code uses ${m[1]}, which isn’t defined in the version of the classes this org has.`, fix: 'If it’s in another class, deploy that class too: the one in the org may be older.' })],
  [/Invalid type: ([\w.]+)/i, (m) => (custom(m[1]) ? missing('CustomObject', m[1]) : missing('ApexClass', m[1].split('.')[0], 'The code uses the class'))],
  [/Dependent class is invalid and needs recompilation:?\s*(?:Class )?([\w.]+)?/i, (m) => ({ why: `Another class it depends on${m[1] ? `, ${m[1]},` : ''} doesn’t compile in this org.`, fix: 'Fix or deploy that class first. The error in it is the real problem.' })],
  [/duplicate value found: DeveloperName|already (?:exists|in use)|duplicates value on record/i, () => ({ why: 'The org already has something else with this name.', fix: 'Rename one of them, or delete the one in the org if it’s left over.' })],
  [/Cannot (?:change|update) (?:a )?field'?s? type|Cannot change .*type|field type .*cannot be changed/i, () => ({ why: 'Salesforce doesn’t change this field’s type while it’s in use.', fix: 'Make a new field and move the data, or remove what uses the field in the org first.' })],
  [/This (?:apex class|custom field|\w+(?: \w+)?) is referenced elsewhere|is referenced elsewhere in|Cannot delete/i, () => ({ why: 'Something in the org still uses it, so it can’t be deleted.', fix: 'Look it up on the Where Used page, and remove those uses first.' })],
  [/(?:Required field is missing|Required fields are missing):?\s*\[?([\w, .]+)?/i, (m) => ({ why: `Its file lacks something Salesforce needs${m[1] ? `: ${m[1].trim()}` : ''}.`, fix: 'Retrieve it again from the org it works in, then deploy that copy.' })],
  [/You do not have (?:the )?permission|insufficient access|not have the level of access/i, () => ({ why: 'Your user may not change this in the org.', fix: 'Ask an admin of that org for “Modify Metadata Through Metadata API Functions”, or for the permission this feature needs.' })],
  [/(?:user license|license) .*(?:doesn'?t allow|does not allow|not (?:available|found))|(?:Unknown|no such) user permission:?\s*(\w+)?|permission .*(?:isn'?t|is not) available/i, (m) => ({ why: `This org’s licenses or features don’t include ${m[1] ? `the permission ${m[1]}` : 'a permission it has'}.`, fix: 'Turn the feature on in the org, or take that permission out of the file.' })],
  [/Property '([^']+)' not valid in version ([\d.]+)|is not valid in version ([\d.]+)|not (?:available|supported) (?:for|in) API version/i, (m) => ({ why: `It uses ${m[1] ? `“${m[1]}”` : 'something'} that API version ${m[2] ?? m[3] ?? 'of this deploy'} doesn’t know.`, fix: 'Deploy with a newer API version. If the org is on an older release, wait for its upgrade or remove that setting.' })],
  [/active (?:version|flow).*(?:can'?t|cannot)|Cannot .*active flow|flow .*is active/i, () => ({ why: 'The flow is active in this org, and Salesforce doesn’t replace an active version here.', fix: 'Deploy it as a new version, or deactivate it in the org first.' })],
  [/(?:entity|type) .*(?:is not available in this organization|cannot be found)|Not available for deploy for this organization/i, () => ({ why: 'This org doesn’t have the feature this component belongs to.', fix: 'Turn the feature on in Setup, or leave the component out.' })],
  [/In field: (?:user|assignee|recipient|username|runningUser)\w* - no User named (\S+) found|no User named (\S+)|Cannot find a user/i, (m) => ({ why: `It names the user ${m[1] ?? m[2] ?? ''}`.trim() + ', who isn’t in this org.', fix: 'Sandboxes have other usernames. Use a queue or a public group, or change the user in the file.' })],
  [/Picklist value: ?(\S+)|bad value for restricted picklist field: ?(\S+)/i, (m) => ({ why: `The value ${m[1] ?? m[2]} isn’t in the picklist in this org.`, fix: 'Deploy the field or its value set too, so the value is there.' })],
  [/unexpected token|missing .* at|expecting (?:a )?|extraneous input/i, (_, f) => ({ why: `The code has a typing error${f.line ? ` near line ${f.line}` : ''}, so it doesn’t compile in any org.`, fix: 'Fix it in the file. It isn’t about this org.' })],
  [/Error parsing file|Element .* is invalid at this location|duplicated at this location/i, (_, f) => ({ why: `The XML file isn’t right${f.line ? ` at line ${f.line}` : ''}.`, fix: 'This often comes from a merge. Retrieve the component again and compare the two.' })],
  [/no .*found$|does not exist|not found/i, () => ({ why: 'It needs something this org doesn’t have.', fix: 'The message names it. Deploy it too, or create it there first.' })],
];

/** What Salesforce often adds around the message. */
export function advise(f: ComponentFailure): Advice | null {
  const text = f.problem.trim();
  for (const [re, make] of RULES) {
    const m = re.exec(text);
    if (m) {
      const a = make(m, f);
      // A component that lacks itself: the message is about something else.
      return a.missing && a.missing.type === f.type && a.missing.name === f.name ? { why: a.why, fix: a.fix } : a;
    }
  }
  return null;
}

const TEST_RULES: [RegExp, (m: RegExpExecArray) => Advice][] = [
  [/REQUIRED_FIELD_MISSING.*\[([^\]]+)\]/i, (m) => ({ why: `The test saves a record without ${m[1]}, which is required in this org.`, fix: 'Set the field in the test’s data. A field can be required in one org and not in another.' })],
  [/FIELD_CUSTOM_VALIDATION_EXCEPTION, ?([^:[]+)?/i, (m) => ({ why: `A validation rule in this org stops the test’s record${m[1] ? `: “${m[1].trim()}”` : ''}.`, fix: 'Make the test’s data follow the rule.' })],
  [/List has no rows for assignment/i, () => ({ why: 'The test looks for a record that isn’t in this org.', fix: 'Have the test create it. Tests don’t see the org’s own records.' })],
  [/Too many SOQL queries|Too many DML|CPU time limit|LimitException/i, () => ({ why: 'The test goes over one of Salesforce’s limits here.', fix: 'Flows and triggers in this org add to it. Look for queries or saves inside a loop.' })],
  [/MIXED_DML_OPERATION/i, () => ({ why: 'The test saves users or setup records and normal records together.', fix: 'Put one of the two inside System.runAs.' })],
  [/UNABLE_TO_LOCK_ROW/i, () => ({ why: 'Two tests used the same record at once.', fix: 'Run it again. If it comes back, turn off parallel tests in the org.' })],
  [/Attempt to de-reference a null object/i, () => ({ why: 'The code used something that’s empty in this org, like missing data or a setting.', fix: 'The line in the stack trace shows where. Custom settings often have no record in a new org.' })],
  [/Assertion Failed/i, () => ({ why: 'The code gave another result than the test expects.', fix: 'Compare the two values in the message. An older version of a class in the org can cause it.' })],
  [/INVALID_CROSS_REFERENCE_KEY|invalid cross reference id/i, () => ({ why: 'It uses an ID that isn’t in this org.', fix: 'IDs differ between orgs. Look the record up by name instead.' })],
];
export function adviseTest(f: TestFailure): Advice | null {
  for (const [re, make] of TEST_RULES) {
    const m = re.exec(f.message);
    if (m) return make(m);
  }
  return null;
}

/** Everything the failures say is missing, once each. */
export function missingFrom(failures: readonly ComponentFailure[]): Ref[] {
  const all = new Map<string, Ref>();
  for (const f of failures) {
    const m = advise(f)?.missing;
    if (m) all.set(`${m.type}:${m.name}`, m);
  }
  // What's in the deploy and failed itself isn't missing.
  for (const f of failures) all.delete(`${f.type}:${f.name}`);
  return [...all.values()];
}
