import { describe, expect, it } from 'vitest';
import { objectOf, readFile, rewrite, type World } from './rename-read';

const w: World = {
  object: 'Invoice__c',
  field: 'Status__c',
  lookup: false,
  objects: new Set(['invoice__c', 'invoice_line__c', 'payment__c', 'account', 'contact', 'case']),
  parents: new Map([['invoice_line__c', new Set(['invoice__r'])], ['payment__c', new Set(['paid_invoice__r'])]]),
  children: new Map([['account', new Set(['invoices__r'])]]),
};
const who = (path: string, text: string, world = w) => readFile(path, text, world).map((h) => h.who);
const inClass = (body: string, world = w) => readFile('A.cls', `public class A {\n  void run() {\n${body}\n  }\n}`, world).map((h) => h.who);

describe('Apex', () => {
  it('follows a variable to its type, and says why', () => {
    const [a, b] = readFile('A.cls', 'class A {\n  void x(Invoice__c inv, Payment__c pay) {\n    inv.Status__c = pay.Status__c;\n  }\n}', w);
    expect([a.who, a.why, a.line]).toEqual(['ours', '“inv” is from Invoice__c', 3]);
    expect([b.who, b.why]).toEqual(['other', '“pay” is from payment__c']);
  });
  it('knows the closest variable of a name', () => {
    expect(who('A.cls', 'class A { Payment__c x; void a() { Invoice__c x = get(); x.Status__c = 1; } void b() { x.Status__c = 1; this.x.Status__c = 2; } }')).toEqual(['ours', 'other', 'other']);
  });
  it('follows lists, maps, loops, casts and methods', () => {
    expect(inClass('List<Invoice__c> a; Map<Id, List<Invoice__c>> m; Payment__c[] p; for (Invoice__c i : a) { i.Status__c = 1; } a[0].Status__c = m.get(x)[0].Status__c; p[0].Status__c = m.values()[0].get(0).Status__c; ((Invoice__c) rec).Status__c = 1;')).toEqual(['ours', 'ours', 'ours', 'other', 'ours', 'ours']);
    expect(who('A.cls', 'class A { Invoice__c load() {} void b() { load().Status__c = 1; other().Status__c = 2; } }')).toEqual(['ours', 'unsure']);
  });
  it('follows relationships', () => {
    expect(inClass('Invoice_Line__c l; Payment__c p; l.Invoice__r.Status__c = 1; p.Paid_Invoice__r.Status__c = 1; l.Order__r.Status__c = 1; thing.Invoice__r.Status__c = 1; thing.Order__r.Status__c = 1;')).toEqual(['ours', 'ours', 'other', 'unsure', 'other']);
  });
  it('reads new records, field tokens and triggers', () => {
    expect(inClass("insert new Invoice__c(Name = f(1, 2), Status__c = 'Paid'); new Payment__c(Status__c = 'Paid'); x = Invoice__c.Status__c; y = Schema.SObjectType.Invoice__c.fields.Status__c; z = Payment__c.Status__c.getDescribe();")).toEqual(['ours', 'other', 'ours', 'ours', 'other']);
    expect(who('T.trigger', 'trigger T on Invoice__c (before update) { for (Invoice__c i : Trigger.new) { if (i.Status__c != Trigger.oldMap.get(i.Id).Status__c) {} } Trigger.new[0].Status__c = 1; }')).toEqual(['ours', 'ours', 'ours']);
  });
  it('reads queries: subqueries, aliases, paths, bind values and TYPEOF', () => {
    expect(inClass('Invoice__c inv; a = [SELECT Status__c, toLabel(Status__c) FROM Invoice__c WHERE Status__c = :inv.Status__c ORDER BY Status__c];')).toEqual(['ours', 'ours', 'ours', 'ours', 'ours']);
    expect(inClass('a = [SELECT Status__c, (SELECT Status__c FROM Invoices__r) FROM Account]; b = [SELECT Invoice__r.Status__c, Status__c FROM Invoice_Line__c WHERE Invoice__c IN (SELECT Id FROM Invoice__c WHERE Status__c = 1)];')).toEqual(['other', 'ours', 'ours', 'other', 'ours']);
    expect(inClass('a = [SELECT i.Status__c FROM Invoice__c i]; b = [SELECT TYPEOF What WHEN Invoice__c THEN Status__c WHEN Case THEN Status__c END FROM Event]; c = [FIND :x RETURNING Invoice__c(Status__c), Payment__c(Id, Status__c)]; d = [SELECT Status__c FROM Invoice__c LIMIT 1].Status__c;')).toEqual(['ours', 'ours', 'other', 'ours', 'other', 'ours', 'ours']);
  });
  it('reads text: queries, paths and names', () => {
    const text = (body: string) => readFile('A.cls', `class A { Invoice__c inv; SObject s; void x() { ${body} } }`, w).map((h) => [h.who, h.kind]);
    expect(text("q = 'SELECT Id, Status__c' + ' FROM Invoice__c WHERE Status__c = \\'x\\''; r = 'SELECT Status__c FROM ' + name;")).toEqual([['ours', 'text'], ['ours', 'text'], ['unsure', 'text']]);
    expect(text("inv.get('Status__c'); s.get('Status__c'); f('Invoice__c.Status__c'); f('Payment__c.Status__c'); f('Status__c');")).toEqual([['ours', 'text'], ['unsure', 'text'], ['ours', 'text'], ['other', 'text'], ['unsure', 'text']]);
  });
  it('keeps comments apart and takes whole names only', () => {
    expect(readFile('A.cls', "class A { // Status__c\n /* Status__c */ String a = 'it//s'; Invoice__c i; Object b = i.Status__c; Object c = i.Old_Status__c; Object d = i.pkg__Status__c; }", w).map((h) => h.kind)).toEqual(['note', 'note', 'code']);
  });
  it('tells a lookup from the object it’s named after', () => {
    const l: World = { ...w, object: 'Invoice_Line__c', field: 'Invoice__c', lookup: true };
    expect(inClass("Invoice__c i = new Invoice__c(); List<Invoice__c> a = [SELECT Id FROM Invoice__c]; Invoice_Line__c n = new Invoice_Line__c(Invoice__c = i.Id); n.Invoice__c = [SELECT Invoice__c FROM Invoice_Line__c].Invoice__c; t = Invoice__c.SObjectType;", l)).toEqual(['other', 'other', 'other', 'other', 'ours', 'ours', 'ours', 'ours', 'other']);
  });
  it('finds a lookup by both its names', () => {
    const l: World = { ...w, field: 'Payer__c', lookup: true };
    const text = 'class A { Invoice__c i; void x() { i.Payer__c = i.Payer__r.Id; } }';
    const hits = readFile('A.cls', text, l);
    expect(hits.map((h) => h.who)).toEqual(['ours', 'ours']);
    expect(rewrite(text, hits, 'Paid_By__c')).toContain('i.Paid_By__c = i.Paid_By__r.Id');
  });
});

describe('components and pages', () => {
  it('reads imports, and leaves loose names to the person', () => {
    expect(who('a.js', "import S from '@salesforce/schema/Invoice__c.Status__c';\nimport T from '@salesforce/schema/Payment__c.Status__c';\nimport U from '@salesforce/schema/Invoice_Line__c.Invoice__r.Status__c';\nconst r = /'/g; const c = [{ fieldName: 'Status__c' }, 'Invoice__c.Status__c']; row.Status__c = `${1}`; // Status__c")).toEqual(['ours', 'other', 'ours', 'unsure', 'ours', 'unsure', 'unsure']);
  });
  it('reads the form around a field, controllers and templates', () => {
    const form = (o: string) => `<lightning-record-edit-form record-id={id} object-api-name="${o}"><lightning-input-field field-name="Status__c"></lightning-input-field></lightning-record-edit-form><p>{row.Status__c}</p>`;
    expect(who('a.html', form('Invoice__c'))).toEqual(['ours', 'unsure']);
    expect(who('a.html', form('Payment__c'))).toEqual(['other', 'unsure']);
    expect(who('a.page', '<apex:page standardController="Invoice__c">{!Invoice__c.Status__c} {!$ObjectType.Payment__c.fields.Status__c.label} {!row.Status__c}<!-- Status__c --></apex:page>')).toEqual(['ours', 'other', 'unsure', 'unsure']);
    expect(who('a.email', '<messaging:emailTemplate relatedToType="Invoice__c">{!relatedTo.Status__c} {!Contact.Status__c}')).toEqual(['ours', 'other']);
  });
});

describe('flows and metadata', () => {
  it('knows the records of a flow', () => {
    const xml = `<Flow><description>Status__c</description><start><object>Invoice__c</object><filters><field>Status__c</field></filters></start>
<recordLookups><name>Get_Pay</name><object>Payment__c</object><filters><field>Status__c</field><value><elementReference>$Record.Status__c</elementReference></value></filters></recordLookups>
<variables><name>lines</name><objectType>Invoice_Line__c</objectType></variables><loops><name>Each</name><collectionReference>lines</collectionReference></loops>
<assignments><assignToReference>Each.Invoice__r.Status__c</assignToReference><value><elementReference>Get_Pay.Status__c</elementReference></value></assignments>
<recordUpdates><inputReference>$Record</inputReference><inputAssignments><field>Status__c</field><value><stringValue>Status__c</stringValue></value></inputAssignments></recordUpdates>
<formulas><expression>{!mystery.Status__c}</expression></formulas></Flow>`;
    expect(who('A.flow-meta.xml', xml)).toEqual(['unsure', 'ours', 'other', 'ours', 'ours', 'other', 'ours', 'unsure', 'unsure']);
  });
  it('knows which object a file is about', () => {
    expect([objectOf('force-app/main/default/objects/Invoice__c/listViews/All.listView-meta.xml'), objectOf('a/layouts/Invoice__c-Invoice Layout.layout-meta.xml'), objectOf('a/quickActions/Invoice__c.New.quickAction-meta.xml'), objectOf('a/objectTranslations/Invoice__c-fr/Status__c.fieldTranslation-meta.xml'), objectOf('a/profiles/Admin.profile-meta.xml')]).toEqual(['invoice__c', 'invoice__c', 'invoice__c', 'invoice__c', null]);
    expect(who('p/permissionsets/A.permissionset-meta.xml', '<PermissionSet><fieldPermissions><field>Invoice__c.Status__c</field></fieldPermissions><fieldPermissions><field>Payment__c.Status__c</field></fieldPermissions></PermissionSet>')).toEqual(['ours', 'other']);
    expect(who('p/objects/Invoice__c/validationRules/A.validationRule-meta.xml', '<ValidationRule><errorConditionFormula>ISBLANK(Status__c) || ISBLANK(Payer__r.Status__c)</errorConditionFormula></ValidationRule>')).toEqual(['ours', 'other']);
    expect(who('p/layouts/Payment__c-Main.layout-meta.xml', '<Layout><layoutItems><field>Status__c</field></layoutItems></Layout>')).toEqual(['other']);
    expect(who('p/customMetadata/A.md-meta.xml', '<CustomMetadata><values><value>Status__c</value></values></CustomMetadata>')).toEqual(['unsure']);
  });
});
