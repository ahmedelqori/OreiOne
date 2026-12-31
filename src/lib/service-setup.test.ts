import { describe, expect, it } from 'vitest';
import type { Row } from './loyalty';
import { mockRows, mockServiceFiles } from './mock-service';
import { readDescribe, type World } from './service';
import { compare, exportColumns, exportRows, readSide, SECTIONS, type Side } from './service-compare';
import { ask, readGone, readPeople, readSetup } from './service-load';
import { hoursText, resolvePeople, setupParts, type Files, type SetupPart } from './service-setup';

const user = (Id: string, IsActive: boolean, UserRoleId: string | null = null): Row => ({ Id, Name: Id, IsActive, UserRoleId });
const group = (id: string, type: string, role = '') => ({ id, type, name: id, role });

describe('who’s in a queue', () => {
  const users = [user('005a', true, 'r1'), user('005b', false, 'r1'), user('005c', true, 'r2')];
  const roles = [{ Id: 'r1', ParentRoleId: null }, { Id: 'r2', ParentRoleId: 'r1' }];
  const groups = [group('role', 'Role', 'r1'), group('below', 'RoleAndSubordinates', 'r1'), group('g', 'Regular'), group('all', 'Organization')];
  const n = (...links: [string, string][]) => resolvePeople(['q'], links, groups, users, roles).get('q')!;
  it('counts active people once, through roles and groups', () => {
    expect(n(['q', '005a'], ['q', 'role']).count).toBe(1);
    expect(n(['q', 'below']).count).toBe(2);
    expect(n(['q', 'g'], ['g', '005c'], ['g', 'g']).count).toBe(1);
  });
  it('sees a queue with only people who left', () => expect(n(['q', '005b'])).toEqual({ count: 0, names: ['005b (off)'] }));
  it('doesn’t guess a group it can’t list', () => expect(n(['q', 'all'])).toEqual({ count: null, names: ['All internal users'] }));
});

const OBJECTS = ['Case', 'CaseMilestone', 'SlaProcess', 'Entitlement', 'ServiceChannel', 'ServicePresenceStatus', 'ServiceChannelStatus', 'PresenceUserConfig', 'QueueRoutingConfig', 'MessagingChannel', 'BotDefinition', 'BotVersion', 'Knowledge__kav', 'Macro', 'MacroUsage', 'QuickText', 'CaseTeamRole', 'CaseTeamTemplate', 'CaseTeamTemplateMember', 'EmailMessage'];
const picks = (name: string, values: string[]) => ({ name, label: name, picklistValues: values.map((value) => ({ value, label: value, active: true })) });
const w: World = { objects: new Set(OBJECTS), zone: '', fields: new Map([['Case', readDescribe({ label: 'Case', fields: [picks('Origin', ['Email', 'Web', 'WhatsApp']), picks('Priority', ['High', 'Low'])] })], ['SlaProcess', readDescribe({ fields: [picks('VersionNumber', [])] })], ['MessagingChannel', readDescribe({ fields: ['SessionHandlerId', 'FallbackQueueId', 'ConsentType'].map((f) => picks(f, [])) })]]) };
const org = (uat: boolean) => {
  const rows = async (q: string) => mockRows(uat, q);
  const files: Files = { texts: new Map((mockServiceFiles(uat ? 'uat' : 'prod', [{ type: 'AssignmentRules', members: ['Case'] }, { type: 'AutoResponseRules', members: ['Case'] }, { type: 'EscalationRules', members: ['Case'] }, { type: 'Settings', members: ['Case', 'OmniChannel'] }, { type: 'EntitlementProcess', members: ['standard_support_v1', 'standard_support_v2', 'standard_support_v3'] }, { type: 'DataCategoryGroup', members: ['Products'] }]) ?? []).map((f) => [`${f.type}.${f.name}`, f.text])) };
  return { rows, files };
};
const partsOf = async (over: { w?: World; files?: Files } = {}) => {
  const { rows, files } = org(false);
  const f = over.files ?? files;
  const parts = setupParts({ w: over.w ?? w, ...(await readSetup(rows, over.w ?? w)), files: f, gone: await readGone(rows, f), now: new Date() });
  return new Map(parts.map((p): [string, SetupPart] => [p.key, p]));
};
const said = (p?: SetupPart) => p!.findings.map((f) => f.text).join('\n');

describe('the setup check', () => {
  it('finds what’s wrong in the sample org', async () => {
    const p = await partsOf();
    expect(said(p.get('queues'))).toContain('Old web forms has nobody active in it');
    expect(said(p.get('assignment'))).toMatch(/Fax/);
    expect(said(p.get('email'))).toMatch(/Big customers isn’t verified/);
    expect(p.get('responses')!.state).toBe('none');
    for (const x of p.values()) {
      expect(x.state === 'look').toBe(x.findings.length > 0);
      for (const f of x.findings) expect(f.fix.length).toBeGreaterThan(5);
      for (const r of x.rows) expect(r).toHaveLength(x.head.length);
    }
  });
  it('says a part is off instead of failing', async () => {
    const p = await partsOf({ w: { ...w, objects: new Set(['Case']) } });
    expect(['processes', 'omni', 'messaging', 'knowledge'].map((k) => p.get(k)!.state)).toEqual(Array(4).fill('off'));
  });
  it('doesn’t call unread files fine', async () => {
    const p = await partsOf({ files: { texts: new Map(), error: { message: 'Timed out.' } } });
    expect(['assignment', 'responses', 'escalation', 'email'].map((k) => p.get(k)!.state)).toEqual(Array(4).fill('unknown'));
    expect(p.get('assignment')!.say).toContain('Timed out.');
  });
  it('writes hours in words', () => {
    const h = (from: string | null, to: string | null, days: string[]) => Object.fromEntries(days.flatMap((d) => [[`${d}StartTime`, from], [`${d}EndTime`, to]]));
    expect(hoursText({ ...h('08:00:00.000Z', '18:00:00.000Z', ['Monday', 'Tuesday']), ...h('00:00:00.000Z', '00:00:00.000Z', ['Sunday']) })).toBe('Mon to Tue 08:00–18:00, Sun all day');
    expect(hoursText({})).toBe('Never open');
  });
});

describe('the comparison', () => {
  const side = async (uat: boolean, files?: Files): Promise<Side> => {
    const o = org(uat);
    return readSide({ w, ...(await readSetup(o.rows, w)), files: files ?? o.files });
  };
  it('finds nothing between an org and itself', async () => {
    const a = await side(false);
    for (const x of Object.values(compare(a, a))) expect(x).toMatchObject({ list: [] });
  });
  it('matches by name and tells what differs', async () => {
    const got = compare(await side(false), await side(true));
    const list = (k: keyof typeof got) => ('list' in got[k] ? got[k].list : []);
    expect(list('queues').map((d) => [d.name, d.where])).toEqual(expect.arrayContaining([['Old web forms', 'here'], ['Returns and refunds for the Northern Europe region', 'differs']]));
    expect(list('hours').find((d) => d.name.includes('Support hours'))?.where).toBe('differs');
    expect(JSON.stringify(list('categories'))).toContain('Loans');
    const rows = exportRows(got, 'A', 'B');
    expect(rows.length).toBeGreaterThan(5);
    for (const r of rows) expect(r).toHaveLength(exportColumns('A', 'B').length);
  });
  it('matches a process with the copy an org without versions named after its file', async () => {
    const file = (inner: string) => ({ texts: new Map([['EntitlementProcess.help_v3', `<EntitlementProcess><active>true</active>${inner}</EntitlementProcess>`]]) });
    expect(compare(await side(false, file('<name>Help</name><versionNumber>3</versionNumber>')), await side(false, file(''))).processes).toEqual({ same: 1, list: [] });
  });
  it('says which org didn’t give a part', async () => {
    const got = compare(await side(false), await side(true, { texts: new Map(), error: { message: 'No access.' } }));
    expect(got.rules).toMatchObject({ side: 'there' });
    expect(SECTIONS.every(({ key }) => got[key])).toBe(true);
  });
});

describe('reading', () => {
  it('keeps each query’s own error, and gives up only when all fail', async () => {
    const rows = async (q: string) => (q === 'bad' ? Promise.reject(new Error('No.')) : [{ n: 1 }]);
    const a = await ask(rows, { a: 'ok', b: 'bad', c: null });
    expect([a.a?.records?.length, a.b?.error?.message, a.c]).toEqual([1, 'No.', undefined]);
    await expect(ask(rows, { a: 'bad', b: 'bad' })).rejects.toBeTruthy();
  });
  it('finds the people of the sample queues', async () => {
    const { rows } = org(false);
    const ids = mockRows(false, "SELECT Id, Name FROM Group WHERE Type = 'Queue'");
    const people = await readPeople(rows, ids.map((r) => String(r.Id)));
    expect(Object.fromEntries(ids.map((r) => [r.Name, people.get(String(r.Id))?.count]))).toMatchObject({ 'Billing questions': 2, 'Old web forms': 0 });
  });
});
