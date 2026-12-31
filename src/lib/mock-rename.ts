// Rename a Field in the browser preview: Invoice__c.Status__c with a class, a trigger,
// components and a flow around it. What a step changes stays until the page reloads, so
// the whole way can be walked. Salesforce's refusals are played too: Apex that still has
// the name, an org still busy with a deployment, and code that doesn't compile (type
// Broken__c as the new name).

import { mockConsentFlow } from './mock-consent-tabs';
import type { Backend, RenameFile } from './backend';
import { mockAgentFile } from './mock-agentforce';
import { mockFlowFiles, mockFlowRefused, mockFlowSaved } from './mock-flow-copy';
import { mockStartDeploy } from './mock-deploy';
import { fieldsFor, mockObjects, sfId } from './mock-query';
import { mockServiceFiles } from './mock-service';
import { readFile, rewrite, worldOf } from './rename-read';
import { follows, SOURCES } from './rename';
import type { Release } from './release';
import type { FieldInfo, ObjectInfo } from './soql';

interface Host {
  signedIn(target: string): { username: string };
  productionCheck(o: unknown, confirmed: string | null, message: string): Promise<void>;
  fail(message: string, name?: string): never;
  release: Pick<Backend, 'releaseSettle' | 'releaseList'>;
  describe: Backend['sobjectDescribe'];
}
interface Field {
  name: string;
  label: string;
  id: string;
  from: string;
  xml: string;
  /** Who sees it, and whether they change it. */
  access: Map<string, boolean>;
}
interface State {
  fields: Field[];
  files: RenameFile[];
  /** Field name to record to value. */
  values: Map<string, Map<string, unknown>>;
  /** When a record was saved. */
  saved: Map<string, number>;
  deployed: number;
}

const OBJECT = 'Invoice__c';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const file = (type: string, name: string, path: string, text: string): RenameFile => ({ type, name, path: `force-app/main/default/${path}`, text });
const FILES: RenameFile[] = [
  file('ApexClass', 'InvoiceService', 'classes/InvoiceService.cls', `public with sharing class InvoiceService {
    public static List<Invoice__c> overdue() {
        return [SELECT Id, Name, Status__c, Account__r.Name FROM Invoice__c WHERE Status__c = 'Overdue'];
    }
    // Status__c goes from Draft to Sent when the mail is out.
    public static void send(List<Invoice__c> invoices) {
        for (Invoice__c i : invoices) {
            if (i.Status__c == 'Draft') i.Status__c = 'Sent';
        }
        update invoices;
    }
    public static List<SObject> search(String text) {
        return Database.query('SELECT Id, Status__c FROM Invoice__c WHERE Name LIKE :text');
    }
}`),
  file('ApexClass', 'InvoiceServiceTest', 'classes/InvoiceServiceTest.cls', `@IsTest
private class InvoiceServiceTest {
    @IsTest static void sendsDrafts() {
        Invoice__c i = new Invoice__c(Name = 'A-1', Status__c = 'Draft');
        InvoiceService.send(new List<Invoice__c>{ i });
        System.assertEquals('Sent', i.Status__c);
    }
}`),
  file('ApexClass', 'ProjectBoard', 'classes/ProjectBoard.cls', `public with sharing class ProjectBoard {
    @AuraEnabled(cacheable=true)
    public static List<Project__c> active() {
        return [SELECT Id, Name, Status__c FROM Project__c WHERE Status__c = 'Active'];
    }
}`),
  file('ApexClass', 'ExportJob', 'classes/ExportJob.cls', `public class ExportJob {
    public static Object read(SObject row) {
        return row.get('Status__c');
    }
}`),
  file('ApexTrigger', 'InvoiceTrigger', 'triggers/InvoiceTrigger.trigger', `trigger InvoiceTrigger on Invoice__c (before update) {
    for (Invoice__c i : Trigger.new) {
        if (i.Status__c != Trigger.oldMap.get(i.Id).Status__c) i.Due_Date__c = Date.today().addDays(30);
    }
}`),
  file('LightningComponentBundle', 'invoiceTile', 'lwc/invoiceTile/invoiceTile.js', `import { LightningElement, api, wire } from 'lwc';
import { getRecord, getFieldValue } from 'lightning/uiRecordApi';
import STATUS from '@salesforce/schema/Invoice__c.Status__c';

export default class InvoiceTile extends LightningElement {
    @api recordId;
    @wire(getRecord, { recordId: '$recordId', fields: [STATUS] }) invoice;
    columns = [{ label: 'Status', fieldName: 'Status__c' }];
    get status() {
        return getFieldValue(this.invoice.data, STATUS);
    }
}`),
  file('ApexPage', 'InvoicePdf', 'pages/InvoicePdf.page', `<apex:page standardController="Invoice__c" renderAs="pdf">
    <h1>{!Invoice__c.Name}</h1>
    <p>{!Invoice__c.Status__c}</p>
</apex:page>`),
  file('Flow', 'Invoice_reminder', 'flows/Invoice_reminder.flow-meta.xml', `<?xml version="1.0" encoding="UTF-8"?>
<Flow xmlns="http://soap.sforce.com/2006/04/metadata">
    <label>Invoice reminder</label>
    <recordLookups>
        <name>Overdue</name>
        <filters>
            <field>Status__c</field>
            <operator>EqualTo</operator>
        </filters>
        <object>Invoice__c</object>
    </recordLookups>
    <status>Active</status>
</Flow>`),
];
const xmlOf = (f: FieldInfo) => {
  const lines = [`<fullName>${f.name}</fullName>`, `<label>${f.label}</label>`, '<required>false</required>', '<trackHistory>true</trackHistory>'];
  const type: Record<string, string> = { picklist: 'Picklist', date: 'Date', currency: 'Currency', double: 'Number', boolean: 'Checkbox', reference: 'Lookup' };
  const of: Record<string, string[]> = {
    picklist: ['<valueSet>', '    <restricted>true</restricted>', '</valueSet>'],
    reference: [`<referenceTo>${f.referenceTo?.[0]}</referenceTo>`, `<relationshipLabel>${f.label}</relationshipLabel>`, `<relationshipName>${f.label.replace(/ /g, '_')}</relationshipName>`],
    currency: ['<precision>18</precision>', '<scale>2</scale>'],
    double: ['<precision>18</precision>', '<scale>0</scale>'],
    boolean: ['<defaultValue>false</defaultValue>'],
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<CustomField xmlns="http://soap.sforce.com/2006/04/metadata">\n${[...lines, `<type>${type[f.type] ?? 'Text'}</type>`, ...(of[f.type] ?? [])].map((l) => `    ${l}`).join('\n')}\n</CustomField>\n`;
};
const VALUES: Record<string, unknown[]> = { Status__c: ['Draft', 'Sent', 'Paid', 'Overdue', null], Due_Date__c: ['2027-01-15', '2027-02-01', null], Total__c: [1200, 89.5, 4300], Line_Count__c: [2, 5], Paid__c: [true, false] };
const tag = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? '';

type Calls = Pick<Backend, 'renameRead' | 'renameSend' | 'renameField' | 'renameProjectRead' | 'renameProjectSave' | 'sobjectDescribe' | 'releaseSettle' | 'releaseList'>;

/** What the sample org answers to a REST call of this page, or null when it's another page's. */
export type RenameAnswer = (org: string, method: string, url: URL, body: string | null) => { status: number; json: unknown } | null;

/** Records nobody saved since the page opened. */
const BORN = Date.now() - 86_400_000;

export function mockRenameCalls(host: Host): { calls: Calls; answer: RenameAnswer } {
  const states = new Map<string, State>();
  const releases = new Map<string, Release>();
  let made = 0;
  const base = fieldsFor(OBJECT, false).filter((f) => f.custom);
  const stateOf = (org: string): State => {
    const have = states.get(org);
    if (have) return have;
    const s: State = {
      fields: base.map((f, i) => ({ name: f.name, label: f.label, id: f.name === 'Status__c' ? '00N5j000000InvSAAS' : `00N5j00000Inv${i}xAAA`, from: f.name, xml: xmlOf(f), access: new Map([['0PS5j000000AcctAAA', true], ['0PS5j000000SaleAAA', false]]) })),
      files: [...FILES.map((f) => ({ ...f })), ...mockFlowFiles(org)],
      values: new Map(base.map((f) => [f.name, new Map(Array.from({ length: 48 }, (_, i) => [sfId(OBJECT, i), (VALUES[f.name] ?? [sfId('Account', i)])[i % (VALUES[f.name]?.length ?? 1)]]))])),
      saved: new Map(),
      deployed: 0,
    };
    states.set(org, s);
    return s;
  };
  const infoOf = (s: State, name: string): FieldInfo[] =>
    fieldsFor(name, false).flatMap((f) => (name !== OBJECT || !f.custom ? [f] : s.fields.filter((x) => x.from === f.name).map((x) => ({ ...f, name: x.name, label: x.label, relationshipName: f.relationshipName ? x.name.replace(/__c$/, '__r') : f.relationshipName }))));
  const worldFor = (s: State, field: string) => worldOf({ name: OBJECT, fields: infoOf(s, OBJECT), childRelationships: [] } as ObjectInfo, field, mockObjects(), []);
  const usersOf = (s: State, field: string) => s.files.filter((f) => readFile(f.path, f.text, worldFor(s, field)).some((h) => h.who === 'ours' && h.kind === 'code'));
  const idOf = (f: RenameFile) => `${{ ApexClass: '01p', ApexTrigger: '01q', Flow: '301', ApexPage: '066', LightningComponentBundle: '0Rb' }[f.type] ?? '000'}5j00000${f.name.slice(0, 4)}xAAA`.slice(0, 18);

  const query = (s: State, q: string): Record<string, unknown>[] | null => {
    const source = SOURCES.find((x) => x.soql === q);
    if (source) {
      const from = s.files.filter((f) => f.type === source.type);
      if (source.type === 'ApexPage' || source.type === 'ApexComponent') return from.map((f) => ({ Id: idOf(f), Name: f.name, Markup: f.text }));
      if (source.type === 'LightningComponentBundle') return from.map((f) => ({ Id: idOf(f), FilePath: f.path.replace('force-app/main/default/', ''), Source: f.text, LightningComponentBundle: { DeveloperName: f.name } }));
      return from.map((f) => ({ Id: idOf(f), Name: f.name, Body: f.text }));
    }
    const named = /^SELECT Id, EntityDefinitionId, .* FROM CustomField WHERE DeveloperName = '(\w+)'/.exec(q)?.[1];
    if (named) {
      const own = s.fields.filter((f) => f.name === `${named}__c`).map((f) => ({ Id: f.id, EntityDefinitionId: '01I5j000000InvcAAA', EntityDefinition: { QualifiedApiName: OBJECT } }));
      return named === 'Status' ? [...own, { Id: '00N5j000000PrjSAAA', EntityDefinitionId: '01I5j000000PrjcAAA', EntityDefinition: { QualifiedApiName: 'Project__c' } }] : own;
    }
    if (/FROM MetadataComponentDependency/.test(q)) {
      const row = (f: RenameFile, version = '') => ({ MetadataComponentType: f.type, MetadataComponentName: f.type === 'Flow' ? tag(f.text, 'label') : f.name, MetadataComponentId: version || idOf(f), MetadataComponentNamespace: null });
      const f = s.fields.find((x) => q.includes(x.id));
      if (f) {
        const temp = /_tmp/.test(f.name);
        return [...usersOf(s, f.name).map((x) => row(x)), ...(temp || f.from !== 'Status__c' ? [] : [{ MetadataComponentType: 'Layout', MetadataComponentName: 'Invoice Layout', MetadataComponentId: '00h5j000000InvLAAA', MetadataComponentNamespace: null }])];
      }
      if (q.includes('00N5j000000PrjSAAA')) return s.files.filter((x) => x.name === 'ProjectBoard').map((x) => row(x));
      return null;
    }
    if (/^SELECT Id, VersionNumber, Status, Definition\.DeveloperName/.test(q)) return s.files.filter((f) => f.type === 'Flow' && q.includes(idOf(f))).map((f) => ({ Id: idOf(f), VersionNumber: 4, Status: 'Active', Definition: { DeveloperName: f.name, NamespacePrefix: null } }));
    if (/ApexClass\.Name FROM AsyncApexJob/.test(q)) return [];
    const seen = /FROM FieldPermissions WHERE .*Field = 'Invoice__c\.(\w+)'/.exec(q)?.[1];
    if (seen) return [...(s.fields.find((f) => f.name === seen)?.access ?? [])].map(([ParentId, edit]) => ({ ParentId, PermissionsRead: true, PermissionsEdit: edit }));
    const count = /^SELECT COUNT\(Id\) n FROM Invoice__c(?: WHERE (\w+) )?/.exec(q);
    if (count) return [{ n: [...(s.values.get(count[1] ?? '')?.values() ?? Array.from({ length: 48 }))].filter((v) => !count[1] || (v !== null && v !== undefined && v !== false)).length }];
    const pair = /^SELECT Id, (\w+), (\w+), LastModifiedDate, LastModifiedBy\.Name FROM Invoice__c/.exec(q);
    if (pair) {
      const [a, b] = [s.values.get(pair[1]), s.values.get(pair[2])];
      return Array.from({ length: 48 }, (_, i) => sfId(OBJECT, i)).filter((id) => !q.includes(' IN (') || q.includes(id)).map((id) => ({ Id: id, [pair[1]]: a?.get(id) ?? null, [pair[2]]: b?.get(id) ?? null, LastModifiedDate: new Date(s.saved.get(id) ?? BORN).toISOString(), LastModifiedBy: { Name: 'Sam Okafor' } }));
    }
    return null;
  };

  return {
    answer(org, method, url, body) {
      const s = stateOf(org);
      if (method === 'GET' && /\/query\/?$/.test(url.pathname)) {
        const records = query(s, url.searchParams.get('q') ?? '');
        return records && { status: 200, json: { totalSize: records.length, done: true, records } };
      }
      if (!url.pathname.endsWith('/composite/sobjects') || !body) return null;
      const { records = [] } = JSON.parse(body) as { records?: Record<string, unknown>[] };
      const kind = (records[0]?.attributes as { type?: string } | undefined)?.type;
      if (kind === 'FieldPermissions') {
        for (const r of records) s.fields.find((f) => `${OBJECT}.${f.name}` === r.Field)?.access.set(String(r.ParentId), r.PermissionsEdit === true);
        return { status: 200, json: records.map(() => ({ success: true, errors: [] })) };
      }
      if (kind !== OBJECT || method !== 'PATCH') return null;
      for (const { attributes: _, id, ...set } of records) {
        for (const [name, v] of Object.entries(set)) s.values.get(name)?.set(String(id), v);
        s.saved.set(String(id), Date.now());
      }
      return { status: 200, json: records.map((r) => ({ id: r.id, success: true, errors: [] })) };
    },
    calls: {
      async sobjectDescribe(target, name, tooling) {
        const r = await host.describe(target, name, tooling);
        if (tooling || name !== OBJECT) return r;
        const info = r.result as ObjectInfo;
        const flags = (f: FieldInfo) => ({ ...f, aggregatable: f.type !== 'boolean', filterable: f.type !== 'boolean' });
        return { ...r, result: { ...info, fields: infoOf(stateOf(host.signedIn(target).username), name).map(flags) } };
      },
      async releaseSettle(id) {
        const mine = releases.get(id);
        if (!mine) return host.release.releaseSettle(id);
        mine.status = 'Succeeded';
        return { ...mine };
      },
      releaseList: async () => [...[...releases.values()].reverse().map((r) => ({ ...r })), ...(await host.release.releaseList())],
      async renameRead(target, items) {
        const { username } = host.signedIn(target);
        const s = stateOf(username);
        await wait(700);
        const service = mockServiceFiles(host.signedIn(target).username, items);
        if (service) return { version: '67.0', files: service, missing: [], notes: [] };
        const files = items.flatMap((i) => i.members.flatMap((m) => {
          const f = i.type === 'CustomField' ? s.fields.find((x) => `${OBJECT}.${x.name}` === m) : null;
          return f ? [file('CustomField', m, `objects/${OBJECT}/fields/${f.name}.field-meta.xml`, f.xml)] : [...mockAgentFile(username, i.type, m), ...s.files.filter((x) => x.type === i.type && x.name === m)];
        }));
        const missing = items.flatMap((i) => i.members.filter((m) => !files.some((f) => f.type === i.type && f.name === m)).map((name) => ({ type: i.type, name })));
        return { version: '67.0', files: files.map((f) => ({ ...f })), missing, notes: [] };
      },
      async renameSend({ target, name, edits, remove, options }) {
        const o = host.signedIn(target);
        const s = stateOf(o.username);
        if (!options.checkOnly) await host.productionCheck(o, options.confirmed ?? null, 'This is a production org. Renaming a field changes it for everyone.');
        await wait(900);
        for (const e of edits) {
          if (e.type === 'Flow' && !options.checkOnly) mockConsentFlow(e.name);
          const now = e.type === 'CustomField' ? s.fields.find((f) => `${OBJECT}.${f.name}` === e.name)?.xml : s.files.find((f) => f.path === e.path)?.text;
          if (e.base !== null && now !== e.base) host.fail(`Someone changed ${e.name} in the org since you looked. Look again first.`);
        }
        const bad = edits.find((e) => e.type === 'ApexClass' && e.text.includes('Broken__c'));
        const line = bad ? bad.text.slice(0, bad.text.indexOf('Broken__c')).split('\n').length : 0;
        const refused = mockFlowRefused(o.username, edits);
        const refs = [...new Map(edits.map((e) => [`${e.type}:${e.name}`, { type: e.type, name: e.name }])).values(), ...(remove ? [{ type: 'CustomField', name: remove }] : [])];
        const d = mockStartDeploy(o.username, 'Alex Morgan', refs.map((r) => ({ type: r.type, members: [r.name] })), !!options.checkOnly, options.testLevel ?? null, options.tests ?? [], { fail: bad ? { type: bad.type, name: bad.name, problem: 'Variable does not exist: Broken__c', line } : refused });
        if (options.checkOnly || bad || refused) return { deployId: d.id, status: d.status, release: null };
        for (const e of edits) {
          if (e.type !== 'CustomField') {
            const f = s.files.find((x) => x.path === e.path);
            if (f) f.text = e.text;
            else s.files.push({ type: e.type, name: e.name, path: e.path, text: e.text });
            if (e.type === 'Flow') mockFlowSaved(o.username, e.name, e.text);
            continue;
          }
          const field = tag(e.text, 'fullName');
          const had = s.fields.find((f) => f.name === field);
          if (had) Object.assign(had, { xml: e.text, label: tag(e.text, 'label') });
          else {
            const like = s.fields.find((f) => e.text.includes(f.name) && f.name !== field) ?? s.fields.find((f) => f.name === 'Status__c') ?? s.fields[0];
            s.fields.push({ name: field, label: tag(e.text, 'label'), id: `00N5j00000New${++made}xAAA`, from: like.from, xml: e.text, access: new Map() });
            s.values.set(field, new Map());
          }
        }
        if (remove) s.fields = s.fields.filter((f) => `${OBJECT}.${f.name}` !== remove);
        s.deployed = Date.now();
        const release: Release = { id: `n${Date.now()}`, name, notes: '', source: o.username, target: o.username, version: '67.0', created: Date.now(), deployId: d.id, status: d.status, undoes: null, undoneBy: null, items: refs.map((r) => ({ ...r, action: r.name === remove ? 'delete' : edits.some((e) => e.name === r.name && e.base === null) ? 'add' : 'change', sent: [], before: [] })) };
        releases.set(release.id, release);
        return { deployId: d.id, status: d.status, release };
      },
      async renameField(target, object, field, next, confirmed) {
        const o = host.signedIn(target);
        const s = stateOf(o.username);
        await host.productionCheck(o, confirmed, 'This is a production org. Renaming a field changes it for everyone.');
        await wait(1800);
        const no = { renamed: false, busy: false, usedBy: [], message: '' };
        if (Date.now() - s.deployed < 9000) return { ...no, busy: true, message: 'admin operation already in progress' };
        const usedBy = usersOf(s, field).filter((f) => f.type === 'ApexClass' || f.type === 'ApexTrigger').map(({ type, name }) => ({ type, name }));
        if (usedBy.length) return { ...no, usedBy, message: `Cannot rename custom field referenced in Apex class or trigger: ${usedBy.map((u) => u.name).join(', ')}` };
        const f = s.fields.find((x) => x.name === field);
        if (object !== OBJECT || !f) return { ...no, message: 'The sample orgs only rename fields of Invoice__c.' };
        for (const x of s.files) x.text = rewrite(x.text, readFile(x.path, x.text, worldFor(s, field)).filter((h) => h.who === 'ours' && follows(x, h)), next);
        // Code saves one record while it uses the temporary field, so there's something to bring back.
        const temp = s.fields.find((x) => /_tmp\d*__c$/.test(x.name));
        if (temp) {
          s.values.get(temp.name)?.set(sfId(OBJECT, 2), 'Overdue');
          s.saved.set(sfId(OBJECT, 2), Date.now());
        }
        f.name = next;
        f.xml = f.xml.replace(/<fullName>[^<]*</, `<fullName>${next}<`);
        s.values.set(next, s.values.get(field) ?? new Map());
        s.values.delete(field);
        return { ...no, renamed: true };
      },
      async renameProjectRead(_project, field) {
        await wait(500);
        const layout = file('', '', 'layouts/Invoice__c-Invoice Layout.layout-meta.xml', '<Layout xmlns="http://soap.sforce.com/2006/04/metadata">\n    <layoutSections>\n        <layoutItems>\n            <behavior>Edit</behavior>\n            <field>Status__c</field>\n        </layoutItems>\n    </layoutSections>\n</Layout>\n');
        const own = file('', '', `objects/${OBJECT}/fields/Status__c.field-meta.xml`, xmlOf(base.find((f) => f.name === 'Status__c') ?? base[0]));
        const access = file('', '', 'permissionsets/Billing.permissionset-meta.xml', '<PermissionSet xmlns="http://soap.sforce.com/2006/04/metadata">\n    <fieldPermissions>\n        <editable>true</editable>\n        <field>Invoice__c.Status__c</field>\n    </fieldPermissions>\n</PermissionSet>\n');
        return [...FILES, own, layout, access].filter((f) => f.text.includes(field)).map(({ path, text }) => ({ path, text }));
      },
      async renameProjectSave(_project, edits) {
        await wait(400);
        return edits.length;
      },
    },
  };
}
