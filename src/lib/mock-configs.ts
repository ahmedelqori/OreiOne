// Custom metadata and custom settings for the browser preview. Each org keeps
// what's saved until the window reloads.

import type { Backend } from './backend';
import type { Row } from './loyalty';
import { idSuffix } from './record-view';

interface Host {
  signedIn(target: string): { username: string };
  productionCheck(o: { username: string }, confirmed: string | null, message: string): Promise<void>;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const id = (prefix: string, n: number) => {
  const x = `${prefix}5j00000${String(n).padStart(5, '0')}`;
  return x + idSuffix(x);
};

const std = (name: string, type: string, length = 0, nillable = true) => ({ name, label: name, type, length, nillable, updateable: false, custom: false });
const f = (name: string, label: string, type: string, more: Row = {}): Row => ({ name, label, type, length: type === 'string' || type === 'url' ? 255 : 0, precision: 0, scale: 0, nillable: type !== 'boolean', updateable: true, calculated: false, custom: true, picklistValues: [], referenceTo: [], relationshipName: null, inlineHelpText: null, ...more });
const pick = (values: string[], more: Row = {}): Row => ({ picklistValues: values.map((value) => ({ value, label: value, active: true })), restrictedPicklist: true, length: 255, ...more });

interface Sample {
  label: string;
  setting?: 'list' | 'hierarchy';
  fields: Row[];
  /** Name (or owner's ID), label, then the values in the fields' order. */
  rows: unknown[][];
}
const USERS = [['Dana Reyes', 'dana.reyes', 3], ['Priya Nair', 'priya.nair', 5], ['Sam Okafor', 'sam.okafor', 3]] as const;
const PROFILES = ['Marketing User', 'Read Only', 'Sales User', 'Standard User', 'System Administrator'];

const SAMPLES: Record<string, Sample> = {
  Payment_Route__mdt: {
    label: 'Payment Route',
    fields: [
      f('Country__c', 'Country', 'picklist', pick(['France', 'Morocco', 'Spain', 'United Arab Emirates'], { nillable: false })), f('Active__c', 'Active', 'boolean'), f('Priority__c', 'Priority', 'double', { precision: 3, scale: 0, nillable: false }),
      f('Fee__c', 'Fee', 'percent', { precision: 5, scale: 2 }), f('Endpoint__c', 'Endpoint', 'url'), f('Api_Key__c', 'API Key', 'string', { length: 80 }), f('Starts_On__c', 'Starts on', 'date'),
      f('Notes__c', 'Notes', 'textarea', { length: 4000, inlineHelpText: 'Why this route is there.' }), f('Fallback__c', 'Fallback', 'reference', { relationshipName: 'Fallback__r', referenceTo: ['Payment_Route__mdt'] }), f('Object__c', 'Object', 'reference', { relationshipName: 'Object__r', referenceTo: ['EntityDefinition'] }),
    ],
    rows: [
      ['Card_France', 'Card, France', 'France', true, 10, 1.4, 'https://pay.acme.example/fr', 'fr-live-83nd72hs', '2026-01-01', 'Main route.\nAgreed with finance.', 'Transfer_France', 'Invoice__c'],
      ['Transfer_France', 'Bank transfer, France', 'France', true, 20, 0.2, 'https://pay.acme.example/fr/transfer', 'fr-live-11ab02xx', '2026-01-01', null, null, 'Invoice__c'],
      ['Card_Morocco', 'Card, Morocco', 'Morocco', true, 10, 2.1, 'https://pay.acme.example/ma', 'ma-live-55kd81pq', '2026-03-15', null, null, 'Invoice__c'],
      ['Card_Spain', 'Card, Spain', 'Spain', false, 10, null, 'https://pay.acme.example/es', null, null, 'Waits for the contract.', null, null],
      ['Legacy', 'Old gateway, kept for refunds of orders', 'France', false, 99, 3, null, null, '2019-05-01', null, 'Card_France', 'Order'],
    ],
  },
  Holiday__mdt: { label: 'Holiday', fields: [f('Day__c', 'Day', 'date', { nillable: false })], rows: [] },
  Approval_Matrix__mdt: { label: 'Approval Matrix', fields: [f('Limit__c', 'Limit', 'currency', { precision: 16, scale: 2 })], rows: [['Any', 'Any', 1000]] },
  docsign__Template_Map__mdt: { label: 'Template Map', fields: [f('docsign__Template__c', 'Template', 'string')], rows: [['docsign__Contract', 'Contract', 'T-1'], ['docsign__Quote', 'Quote', 'T-2']] },
  Feature_Switches__c: {
    label: 'Feature Switches', setting: 'hierarchy',
    fields: [f('New_Checkout__c', 'New checkout', 'boolean'), f('Banner__c', 'Banner', 'string'), f('Daily_Limit__c', 'Daily limit', 'double', { precision: 6, scale: 0 })],
    rows: [['org', '', false, 'Welcome', 50], [id('00e', 3), '', true, null, 200], [id('005', 1), '', true, 'Hello Dana', null]],
  },
  Office_Code__c: {
    label: 'Office Codes', setting: 'list',
    fields: [f('City__c', 'City', 'string', { length: 40 }), f('Opened__c', 'Opened', 'datetime')],
    rows: [['CAS', '', 'Casablanca', '2024-02-01T09:00:00.000+0000'], ['PAR', '', 'Paris', '2020-09-14T07:30:00.000+0000'], ['Closed', '', 'Madrid', null]],
  },
};

const orgs = new Map<string, Map<string, Row[]>>();
const reads = new Map<string, number>();
let made = 100;
const ending = (org: string) => /\.example\.(\w+)$/.exec(org)?.[1];
const username = (org: string, u: string) => `${u}@acme.example${ending(org) ? `.${ending(org)}` : ''}`;

function dataOf(org: string): Map<string, Row[]> {
  let all = orgs.get(org);
  if (all) return all;
  all = new Map();
  for (const [name, s] of Object.entries(SAMPLES)) {
    const rows = s.rows.map((r, i): Row => {
      const own: Row = s.setting === 'hierarchy' ? { Name: `${i}`, SetupOwnerId: r[0] === 'org' ? '00D000000000000AAA' : r[0] } : s.setting ? { Name: r[0], SetupOwnerId: '00D000000000000AAA' } : { DeveloperName: String(r[0]).replace(/^docsign__/, ''), MasterLabel: r[1], NamespacePrefix: name.startsWith('docsign__') ? 'docsign' : null };
      return { Id: id(s.setting ? 'a09' : 'm05', Object.keys(SAMPLES).indexOf(name) * 1000 + i), ...own, ...Object.fromEntries(s.fields.map((x, n) => [x.name, r[n + 2] ?? null])) };
    });
    all.set(name, rows);
  }
  // The full sandbox is behind: a record less, and other values.
  const routes = all.get('Payment_Route__mdt')!;
  if (/full|dev1/.test(org)) {
    all.set('Payment_Route__mdt', routes.filter((r) => r.DeveloperName !== 'Card_Morocco'));
    Object.assign(routes[0], { Fee__c: 1.2, Api_Key__c: 'fr-test-00000000', Endpoint__c: 'https://test.pay.acme.example/fr' });
    Object.assign(all.get('Feature_Switches__c')![0], { New_Checkout__c: true });
  }
  orgs.set(org, all);
  return all;
}

const fieldsOf = (org: string, name: string) => (name === 'Payment_Route__mdt' && /full/.test(org) ? SAMPLES[name].fields.filter((x) => x.name !== 'Fee__c') : SAMPLES[name].fields);

function describe(org: string, name: string): Row {
  const s = SAMPLES[name];
  const own = s.setting ? [std('Id', 'id', 18, false), { ...std('Name', 'string', s.setting === 'list' ? 38 : 80, s.setting !== 'list') }, std('SetupOwnerId', 'reference', 18)] : [std('Id', 'id', 18, false), std('DeveloperName', 'string', 40, false), std('MasterLabel', 'string', 40, false), std('NamespacePrefix', 'string', 15)];
  return { name, label: s.label, customSetting: !!s.setting, createable: !!s.setting, updateable: !!s.setting, fields: [...own, ...fieldsOf(org, name)] };
}

function rowsFor(org: string, name: string, whole: boolean): Row[] {
  const rows = dataOf(org).get(name) ?? [];
  // Somebody else changes one record while the page is open, once (the preview reads twice at first).
  const n = (reads.get(org + name) ?? 0) + Number(whole);
  reads.set(org + name, n);
  if (whole && n === 3 && name === 'Payment_Route__mdt') Object.assign(rows.find((r) => r.DeveloperName === 'Legacy') ?? {}, { Priority__c: 98 });
  return rows.map((r) => {
    const at = String(r.SetupOwnerId ?? '');
    const user = USERS.findIndex((_, i) => id('005', i + 1) === at);
    const profile = PROFILES.findIndex((_, i) => id('00e', i + 1) === at);
    const refs = Object.fromEntries(fieldsOf(org, name).filter((x) => x.type === 'reference').map((x) => [String(x.relationshipName), r[String(x.name)] ? { QualifiedApiName: r[String(x.name)] } : null]));
    return { ...r, ...refs, ...(r.DeveloperName ? { QualifiedApiName: r.DeveloperName } : {}), ...(at ? { SetupOwner: user >= 0 ? { Name: USERS[user][0], Username: username(org, USERS[user][1]) } : { Name: PROFILES[profile] ?? 'Acme', Username: null } } : {}) };
  });
}

const refusal = (r: Row) => (r.Name === 'Refused' ? 'This name is kept for the closed offices.' : null);

/** An answer for what this page asks, or null: the other mocks know. */
export function mockConfigsRest(org: string, method: string, url: URL, body: string): { status: number; json: unknown } | null {
  const ok = (records: Row[]) => ({ status: 200, json: { totalSize: records.length, done: true, records } });
  const at = url.pathname;
  const q = url.searchParams.get('q') ?? '';
  if (/v[\d.]+\/sobjects\/?$/.test(at)) return { status: 200, json: { sobjects: [{ name: 'Account', label: 'Account', customSetting: false }, ...Object.entries(SAMPLES).map(([name, s]) => ({ name, label: s.label, customSetting: !!s.setting }))] } };
  const described = /\/sobjects\/(\w+)\/describe$/.exec(at)?.[1] ?? '';
  if (SAMPLES[described]) return { status: 200, json: describe(org, described) };
  if (/^SELECT Id, Name, Username, ProfileId, Profile\.Name FROM User WHERE IsActive = true AND/.test(q)) {
    const words = [...q.matchAll(/LIKE '%?([^'%]*)%'/g)].map((m) => m[1].toLowerCase());
    return ok(USERS.map(([Name, u, p], i) => ({ Id: id('005', i + 1), Name, Username: username(org, u), ProfileId: id('00e', p), Profile: { Name: PROFILES[p - 1] } })).filter((u) => words.some((w) => `${u.Name} ${u.Username}`.toLowerCase().includes(w))));
  }
  const from = / FROM (\w+)/.exec(q)?.[1] ?? '';
  if (/\/query\/?$/.test(at) && SAMPLES[from]) {
    if (from === 'Approval_Matrix__mdt') return { status: 400, json: [{ errorCode: 'INSUFFICIENT_ACCESS', message: 'You don’t have access to Approval Matrix. Ask an admin for it.' }] };
    if (/COUNT\(\)/.test(q)) return { status: 200, json: { totalSize: dataOf(org).get(from)!.length, done: true, records: [] } };
    return ok(rowsFor(org, from, q.includes('MasterLabel')));
  }
  if (/\/composite\/sobjects$/.test(at)) {
    const all = dataOf(org);
    const done = (x: string) => ({ id: x, success: true, errors: [] });
    if (method === 'DELETE') {
      const ids = (url.searchParams.get('ids') ?? '').split(',');
      for (const [name, rows] of all) all.set(name, rows.filter((r) => !ids.includes(String(r.Id))));
      return { status: 200, json: ids.map(done) };
    }
    const records = (JSON.parse(body) as { records: (Row & { attributes: { type: string } })[] }).records;
    if (!records.every((r) => SAMPLES[r.attributes.type])) return null;
    return {
      status: 200,
      json: records.map(({ attributes: { type }, id: at, ...values }) => {
        const why = refusal(values);
        if (why) return { success: false, errors: [{ statusCode: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: why, fields: [] }] };
        const rows = all.get(type)!;
        const Id = at ? String(at) : id('a09', ++made);
        if (at) Object.assign(rows.find((r) => r.Id === at) ?? {}, values);
        else rows.push({ Id, SetupOwnerId: '00D000000000000AAA', ...Object.fromEntries(SAMPLES[type].fields.map((x) => [x.name, null])), ...values });
        return done(Id);
      }),
    };
  }
  return null;
}

const escaped = (v: unknown) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const unescaped = (v: string) => v.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const XSD: Record<string, string> = { boolean: 'boolean', double: 'double', percent: 'double', currency: 'double', date: 'date' };
function fileOf(org: string, name: string): { name: string; xml: string } | null {
  const [type, record] = name.split('.');
  const r = dataOf(org).get(`${type}__mdt`)?.find((x) => x.DeveloperName === record);
  if (!r) return null;
  const values = [...fieldsOf(org, `${type}__mdt`)].sort((a, b) => String(a.name).localeCompare(String(b.name))).map((x) => {
    const v = r[String(x.name)];
    return `    <values>\n        <field>${x.name}</field>\n        ${v === null ? '<value xsi:nil="true"/>' : `<value xsi:type="xsd:${XSD[String(x.type)] ?? 'string'}">${escaped(v)}</value>`}\n    </values>\n`;
  });
  return { name, xml: `<?xml version="1.0" encoding="UTF-8"?>\n<CustomMetadata xmlns="http://soap.sforce.com/2006/04/metadata" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">\n    <label>${escaped(r.MasterLabel)}</label>\n    <protected>false</protected>\n${values.join('')}</CustomMetadata>\n` };
}

function saveFile(org: string, name: string, xml: string) {
  const [type, record] = name.split('.');
  const rows = dataOf(org).get(`${type}__mdt`)!;
  const values: Row = { MasterLabel: unescaped(/<label>([\s\S]*?)<\/label>/.exec(xml)?.[1] ?? '') };
  for (const m of xml.matchAll(/<field>(\w+)<\/field>\s*<value (?:xsi:nil="true"\/>|xsi:type="xsd:(\w+)">([\s\S]*?)<\/value>)/g)) values[m[1]] = m[2] === undefined ? null : m[2] === 'boolean' ? m[3] === 'true' : m[2] === 'double' ? Number(m[3]) : unescaped(m[3]);
  const there = rows.find((r) => r.DeveloperName === record);
  if (there) Object.assign(there, values);
  else rows.push({ Id: id('m05', ++made), DeveloperName: record, NamespacePrefix: null, ...Object.fromEntries(SAMPLES[`${type}__mdt`].fields.map((x) => [x.name, null])), ...values });
}

const deploys = new Map<string, { at: number; n: number; failures: Row[] }>();
/** Where a save is, or null: another page's deploy. */
export function mockConfigStatus(id: string): Row | null {
  const d = deploys.get(id);
  if (!d) return null;
  const done = Date.now() - d.at > 2500;
  const ok = !d.failures.length;
  return { id, status: !done ? 'InProgress' : ok ? 'Succeeded' : 'Failed', done, success: done && ok, checkOnly: false, components: { total: d.n, deployed: done && ok ? d.n : 0, errors: d.failures.length }, tests: { total: 0, completed: 0, errors: 0 }, failures: done ? d.failures : [], successes: [], testFailures: [], coverageWarnings: [] };
}

export function mockConfigCalls(host: Host): Pick<Backend, 'configFiles' | 'configDeploy' | 'configTable'> {
  return {
    async configFiles(target, names) {
      const org = host.signedIn(target).username;
      await wait(900);
      return { command: `sf project retrieve start --manifest package.xml --target-metadata-dir md --unzip --target-org ${target} --wait 9 --json`, ms: 900, result: names.flatMap((n) => fileOf(org, n) ?? []) };
    },
    async configDeploy({ target, records, deletes, confirmed }) {
      const org = host.signedIn(target);
      await host.productionCheck(org, confirmed, 'This is a production org. Saving custom metadata changes how it works.');
      await wait(500);
      const failures = records.filter((r) => r.xml.includes('bad.example')).map((r) => ({ type: 'CustomMetadata', name: r.name, file: `customMetadata/${r.name}.md`, problem: 'The endpoint https://bad.example isn’t allowed by your admin.', problemType: 'Error', line: null, column: null }));
      if (!failures.length) {
        for (const r of records) saveFile(org.username, r.name, r.xml);
        for (const [type, rows] of dataOf(org.username)) dataOf(org.username).set(type, rows.filter((r) => !deletes.includes(`${type.replace('__mdt', '')}.${String(r.DeveloperName)}`)));
      }
      const deploy = `0Af5j00000Cfg${String(++made).padStart(2, '0')}AAA`;
      deploys.set(deploy, { at: Date.now(), n: records.length + deletes.length, failures });
      return { command: `sf project deploy start --metadata-dir md --target-org ${target} --async --json`, ms: 500, result: { id: deploy } };
    },
    async configTable() {
      await wait(200);
      return [['Record name', 'Label', 'Country', 'Active', 'Priority', 'Color'], ['Card_France', 'Card, France', 'France', 'yes', '15', 'blue'], ['Card_Italy', 'Card, Italy', 'Italy', 'no', '30', 'red'], ['Card_UAE', 'Card, Emirates', 'united arab emirates', 'yes', '40', '']];
    },
  };
}
