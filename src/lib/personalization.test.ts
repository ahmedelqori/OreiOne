import { describe, expect, it } from 'vitest';
import type { Row } from './loyalty';
import { mockPersonalization } from './mock-personalization';
import { askedOf, askedSql, compareOrgs, decisionsOf, flowNames, gapRows, isAbsent, KINDS, needsLook, readPersonalization, returnsOf, tiesOf, type Kind, type Reading } from './personalization';
import { ACTION, askBody, inputName, isEmptyAnswer, logSql, readAnswers, readContext, testRequest, wonOf, type Question } from './personalization-ask';
import { EQUIVALENTS, planHtml, planRows, SURE } from './personalization-move';
import { startingSitemap } from './sitemap-move';
import { readSitemap } from './sitemap-read';
import { SAMPLE_SITEMAP } from './sitemap-sample';

const asked = (user: string) => async (soql: string) => {
  const a = mockPersonalization(user, 'GET', new URL(`https://acme.example/services/data/v67.0/query/?q=${encodeURIComponent(soql)}`), undefined)!;
  if (a.status !== 200) throw { kind: 'command', name: (a.json as { errorCode: string }[])[0].errorCode, message: (a.json as { message: string }[])[0].message };
  return (a.json as { records: Row[] }).records;
};
const prod = () => readPersonalization(asked('admin@acme.example'));
const about = (r: Reading, name: string) => needsLook(r).filter((l) => l.name.startsWith(name)).map((l) => l.text).join('\n');
const only = (rows: Partial<Record<Kind, Row[]>>): Reading => ({ rows, failed: [] });

describe('Personalization in an org', () => {
  it('reads each list by itself, and says which one failed', async () => {
    expect((await prod()).failed).toEqual([]);
    const r = await readPersonalization(asked('release@acme.example.full'));
    expect(r.failed.map((f) => f.kind)).toEqual(['recommenders']);
    expect(needsLook(r).some((l) => l.kind === 'recommenders' || /recommender that isn’t there/.test(l.text))).toBe(false);
  });
  it('tells an org without it from another failure', async () => {
    const e = await readPersonalization(asked('devhub@acme.example')).catch((x: unknown) => x);
    expect(isAbsent(e)).toBe(true);
    expect(isAbsent({ name: 'INVALID_SESSION_ID', message: 'Session expired' })).toBe(false);
  });
  it('finds what needs a look', async () => {
    const r = await prod();
    expect(about(r, 'Loyalty banner')).toContain('is a draft');
    expect(about(r, 'Winback')).toContain('Customer, daily, didn’t refresh');
    expect(about(r, 'Winback')).toContain('another profile data graph');
    expect(about(r, 'Cart: three')).toMatch(/add up to 90[\s\S]*no main metric[\s\S]*no results yet/);
    expect(about(r, 'Similar items')).toContain('last training failed');
    expect(about(r, 'Offers for members')).toBe('It’s a draft that nothing uses yet.');
    expect(about(r, 'Home hero') + about(r, 'Goes well with') + about(r, 'Most revenue') + about(r, 'Hero: photo')).toBe('');
  });
  it('claims nothing about lists it hasn’t got', () => {
    expect(needsLook(only({ points: [{ Id: '1', Name: 'a', Status: 'Active', ProfileDataGraphId: 'g' }] }))).toEqual([]);
    expect(needsLook(only({ points: [], experiments: [{ Id: 'e', Name: 'x', State: 'Started', PrimaryMetricId: 'm' }] })).map((l) => l.tone)).toEqual(['gray']);
  });
  it('shows decisions in their order and what a point gives', async () => {
    const r = await prod();
    const [hero, recs] = r.rows.points!;
    expect(decisionsOf(r, String(hero.Id)).map((d) => d.Name)).toEqual(['Gold members', 'New visitors', 'Everybody else']);
    expect(returnsOf(r, recs)).toBe('Recommendations, up to 4');
    expect(returnsOf(r, hero)).toBe('Content');
  });
  it('knows both ways what uses what', async () => {
    const r = await prod();
    const names = (x: { name: string }[]) => x.map((y) => y.name);
    const recs = tiesOf(r, 'points', String(r.rows.points![1].Id));
    expect(names(recs.uses)).toEqual(['default', 'Products', 'Visitor, real time', 'Most revenue', 'Popular this week']);
    expect(names(recs.usedBy)).toEqual(['Sunday newsletter']);
    expect(names(tiesOf(r, 'recommenders', String(r.rows.recommenders![1].Id)).usedBy)).toEqual(['Most revenue', 'Home recommendations', 'Goes well with: revenue or similar', 'Cart: three or six items']);
  });
  it('finds a point in a flow by its whole name only', () => {
    const p = { Id: '9ppAc0000000001AAA', DeveloperName: 'Home' };
    expect(flowNames({ a: [{ value: 'Home' }] }, p)).toBe(true);
    expect(flowNames({ a: 'Home_Hero' }, p)).toBe(false);
    expect(flowNames({ a: '9ppAc0000000001' }, p)).toBe(true);
  });
  it('counts what was asked by the first 15 characters of the ID', () => {
    expect(askedOf([{ point: '9ppAc0000000001AAA', asked: '12', last: 'x' }]).get('9ppAc0000000001')).toEqual({ asked: 12, last: 'x' });
  });
  it('asks only for known fields', () => {
    for (const k of Object.values(KINDS)) expect(k.soql).toMatch(/^SELECT Id, [\w, .]+ FROM \w+( ORDER BY \w+)?$/);
  });
});

describe('two orgs next to each other', () => {
  it('names what’s missing, what differs, and what has to go first', async () => {
    const [a, b] = [await prod(), await readPersonalization(asked('admin@acme.example.uat'))];
    const { gaps, left } = compareOrgs(a, b);
    const g = (name: string) => gaps.find((x) => x.name === name);
    expect(left).toEqual([]);
    expect(g('Test_Do_Not_Use')?.where).toBe('there');
    expect(g('Winback_Email')).toMatchObject({ where: 'here', first: ['Recommender Similar items'] });
    expect(g('Home_Recommendations')?.lines.map((l) => [l.field, l.here, l.there])).toEqual([['Most items', '4', '6'], ['Decision Never_bought', 'priority 2, live, recommender Popular this week', '(not there)']]);
    expect(g('Hero_With_Button')?.lines[0]).toEqual({ field: 'HTML', here: 'Line 2:   <h2>{{title}}</h2>', there: 'Line 2:   <h1>{{title}}</h1>' });
    expect(compareOrgs(a, a).gaps).toEqual([]);
    const rows = gapRows(gaps, { here: 'one', there: 'two' });
    expect(rows.rows.every((r) => r.length === rows.columns.length)).toBe(true);
  });
  it('leaves out a list one of them couldn’t read', async () => {
    const [a, b] = [await prod(), await readPersonalization(asked('release@acme.example.full'))];
    const { gaps, left } = compareOrgs(a, b);
    expect(left).toEqual(['recommenders']);
    expect(gaps.flatMap((x) => x.first).some((x) => x.startsWith('Recommender'))).toBe(false);
  });
});

describe('two orgs, when something is in the way', () => {
  const org = (more: Partial<Record<Kind, Row[]>> = {}): Reading => only({
    points: [{ Id: 'P1', Name: 'Home', DeveloperName: 'Home' }],
    decisions: [{ Id: 'D1', DeveloperName: 'Shoes', Priority: 1, State: 'Live', PersonalizationPointId: 'P1', PersonalizerId: 'R1' }],
    recommenders: [{ Id: 'R1', Name: 'Top' }],
    fallbacks: [],
    experiments: [{ Id: 'E1', Name: 'Test', DeveloperName: 'Test' }],
    cohorts: [{ Id: 'C1', DeveloperName: 'Control', AbnExperimentId: 'E1', PersonalizerId: 'R1', AllocationWeight: 50 }],
    values: [{ AbnExperimentCohortId: 'C1', PersonalizationAttributeEnum: 'Channel', Value: 'Web' }],
    batches: [{ Id: 'B1', Name: 'Mail', DeveloperName: 'Mail' }],
    batchPoints: [{ PersnlBatchDecisionId: 'B1', PersonalizationPointId: 'P1' }],
    ...more,
  });
  it('compares nothing that leans on a list one of them couldn’t read', () => {
    for (const kind of ['decisions', 'cohorts', 'values', 'batchPoints', 'recommenders'] as const) {
      const there = org();
      delete there.rows[kind];
      expect(compareOrgs(org(), there).gaps, kind).toEqual([]);
      expect(compareOrgs(there, org()).gaps, kind).toEqual([]);
    }
  });
  it('loses neither of two with one name', () => {
    const here = org({ recommenders: [{ Id: 'R1', Name: 'Top' }, { Id: 'R2', Name: 'Top', State: 'Draft' }] });
    expect(compareOrgs(here, org()).gaps.map((g) => [g.kind, g.where])).toEqual([['recommenders', 'here']]);
    expect(compareOrgs(org(), here).gaps.map((g) => [g.kind, g.where])).toEqual([['recommenders', 'there']]);
    expect(compareOrgs(here, here).gaps).toEqual([]);
  });
  it('counts answers, not the rows of the log', () => expect(askedSql(30, 0)).toContain('COUNT(DISTINCT COALESCE(split_part("ssot__PersonalizationContentId__c", \':\', 1), "ssot__Id__c")) AS "asked"'));
});

describe('asking a point', () => {
  const q: Question = { person: ' P-1 ', unified: '', dataSpace: 'default', points: ['Home_Hero'], decision: '', context: [], item: { type: '', id: '' } };
  it('sends the person only when one is given', () => {
    expect(askBody(q, 'nobody-1')).toEqual({ inputs: [{ PersnlDecisionInputRepresentation: { context: { individualId: 'P-1', dataSpace: 'default' }, personalizationPoints: [{ persnlPointName: 'Home_Hero' }] } }] });
    expect(JSON.stringify(askBody({ ...q, person: '' }, 'nobody-1'))).toContain('nobody-1');
    expect(JSON.stringify(askBody({ ...q, decision: 'D', points: ['a', 'b'] }, 'n'))).not.toContain('decisionId');
    expect(testRequest(q, '')).not.toContain('P-1');
    const full = testRequest({ ...q, decision: '9pdAcme', item: { type: 'Product__dlm', id: 'SKU-1' }, context: [{ field: 'category', value: 'shoes' }] }, '');
    expect(JSON.parse(full.slice(full.indexOf('{')))).toMatchObject({ context: { category: 'shoes', anchorId: 'SKU-1', anchorType: 'Product__dlm' }, personalizationPoints: [{ name: 'Home_Hero', decisionId: '9pdAcme' }] });
  });
  it('reads the context and the name of the parameter', () => {
    expect(readContext('category = shoes\n\nprice: 10\nnothing')).toEqual([{ field: 'category', value: 'shoes' }, { field: 'price', value: '10' }]);
    expect(inputName({ inputs: [{ name: 'invocationType' }, { name: 'persnlDecisionInputRepresentation' }] })).toBe('persnlDecisionInputRepresentation');
    expect(inputName(null)).toBeNull();
  });
  it('reads the answer, in the list of the REST API or alone', () => {
    const body = JSON.stringify(askBody({ ...q, person: '', points: ['Home_Hero', 'Loyalty_Banner', 'Home_Recommendations'] }, 'nobody-1'));
    const json = mockPersonalization('admin@acme.example', 'POST', new URL(`https://acme.example/services/data/v67.0/${ACTION}`), body)!.json as { outputValues: unknown }[];
    for (const x of [json, json[0].outputValues]) {
      const a = readAnswers(x)!;
      expect(a.diagnostics[0]).toMatchObject({ code: 512, tone: 'amber' });
      expect(a.points[0].attributes).toEqual([['title', 'Welcome'], ['button', 'See what’s new']]);
      expect(isEmptyAnswer(a.points[1])).toBe(true);
      expect(a.points[1].diagnostics[0].text).toContain('No decision suits');
      expect(a.points[2].items).toHaveLength(3);
    }
    expect(readAnswers([{ isSuccess: false, errors: [{ message: 'No licence' }], outputValues: null }])?.errors).toEqual(['No licence']);
    expect(readAnswers('x')).toBeNull();
    expect(readAnswers({ a: 1 })).toBeNull();
  });
  it('looks an answer up in the log, with nothing but its ID', () => {
    expect(logSql(["x' OR 1=1"])).toBeNull();
    expect(logSql(['3b8a600b-5e29-4d62'])).toContain("LIKE '3b8a600b-5e29-4d62%'");
    expect(wonOf([{ content: 'A:1', decision: 'D', personalizer: '' }], 'A')).toEqual({ decision: 'D', personalizer: '' });
  });
});

describe('the plan to move over', () => {
  it('says of each line how sure it is', () => {
    expect(EQUIVALENTS.filter((e) => e.sure === 'none').every((e) => e.to === '–' && e.hand)).toBe(true);
    expect(EQUIVALENTS.every((e) => SURE[e.sure])).toBe(true);
  });
  it('has the sitemap’s own parts, and escapes them', () => {
    const { map } = readSitemap(SAMPLE_SITEMAP.replace('"home_hero"', '"<b>hero"'));
    const rows = planRows(map, startingSitemap(SAMPLE_SITEMAP), [{ id: '1', name: 'Old', type: 'Web', state: 'Disabled', updated: '', published: '', experiences: null, impressions: null, control: null, clicks: null }], () => 'x');
    expect(rows.every((r) => r.length === 6)).toBe(true);
    expect(rows.filter((r) => r[0] === 'Your page types')).toHaveLength(5);
    const html = planHtml('Plan', rows, null);
    expect(html).toContain('&#60;b&#62;hero');
    expect(html).toContain('Leave behind');
    expect(planHtml('Plan', planRows(null, null, null, () => ''), null)).toContain('No equivalent found');
  });
});
