// Salesforce Personalization in the browser preview: acme's points, decisions, experiments and recommenders,
// with a few that need a look. acme-uat has an older set, acme's Dev Hub has none, and scratch orgs are empty.

import type { Row } from './loyalty';
import { FLOWS_SOQL, KINDS, type Kind } from './personalization';

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().replace('Z', '+0000');
const id = (prefix: string, n: number) => `${prefix}Ac000000${String(n).padStart(4, '0')}AAA`;
const P = (n: number) => id('9pp', n);
const R = (n: number) => id('9pr', n);
const S = (n: number) => id('9ps', n);
const E = (n: number) => id('9ex', n);
const G = (n: number) => id('9dg', n);
const SPACE = id('0vh', 1);

const point = (n: number, name: string, api: string, more: Row): Row => ({ Id: P(n), Name: name, DeveloperName: api, Description: null, Status: 'Active', DataSpaceId: SPACE, ProfileDataGraphId: G(1), PersonalizationSchemaId: S(1), PersonalizationSchemaEnum: null, AbnExperimentId: null, Source: 'PersonalizationApp', SourceRecordId: null, SourceRecord: null, MaxItemsCount: 4, IsAuthenticationRequired: false, LastModifiedDate: ago(12), CreatedDate: ago(200), ...more });
const decision = (n: number, p: number, priority: number, name: string, recommender: number | null, state = 'Live'): Row => ({ Id: id('9pd', n), Name: name, DeveloperName: name.replace(/\W+/g, '_'), Priority: priority, State: state, PersonalizationPointId: P(p), PersonalizerId: recommender ? R(recommender) : null, Description: null, LastModifiedDate: ago(12) });
const recommender = (n: number, name: string, more: Row): Row => ({ Id: R(n), Name: name, Description: null, Status: 'Active', State: 'Live', Goal: 'None', ObjectiveId: null, LatestRefreshedStatus: 'Complete', LastSuccessfulRefresh: ago(0.4), LastRefresh: ago(0.4), ItemDataGraphId: G(2), ProfileDataGraphId: G(1), PersonalizationSchemaId: S(1), DataSpaceId: SPACE, ...more });
const cohort = (n: number, e: number, name: string, weight: number, r: number | null, control = false): Row => ({ Id: id('9ec', n), Name: name, DeveloperName: name.replace(/\W+/g, '_'), AbnExperimentId: E(e), PersonalizerId: r ? R(r) : null, IsControl: control, AllocationWeight: weight, IsFallThrough: false });
const experiment = (n: number, name: string, more: Row): Row => ({ Id: E(n), Name: name, DeveloperName: name.replace(/\W+/g, '_'), Status: 'Active', State: 'Started', StartedDate: ago(20), StoppedDate: null, PrimaryMetricId: id('9mt', 1), PrimaryMetric: { Name: 'Orders per visitor' }, MinimumRequiredParticipants: 1000, WinnerSelectionMode: 'Manual', MaximumDurationInMinutes: 86400, LastAnalyzed: ago(0.3), PersonalizationSchemaId: S(1), ProfileDataGraphId: G(1), DataSpaceId: SPACE, Description: null, ...more });
const HTML = `<section class="acme-hero">
  <h2>{{title}}</h2>
  <p>{{text}}</p>
  <a href="{{url}}">{{button}}</a>
</section>`;

function made(uat: boolean): Record<Kind, Row[]> {
  const all: Record<Kind, Row[]> = {
    points: [
      point(1, 'Home hero', 'Home_Hero', { PersonalizationSchemaId: S(2), MaxItemsCount: null }),
      point(2, 'Home recommendations', 'Home_Recommendations', {}),
      point(3, 'Product page: goes well with', 'Product_Goes_Well_With', { AbnExperimentId: E(1) }),
      point(4, 'Cart recommendations', 'Cart_Recommendations', { AbnExperimentId: E(2) }),
      point(5, 'Loyalty banner', 'Loyalty_Banner', { PersonalizationSchemaId: S(2), MaxItemsCount: null }),
      point(6, 'Winback email with a name that somebody made much longer than any list was ever meant to show', 'Winback_Email', { Source: 'FlowBuilder', SourceRecordId: id('2aF', 1), SourceRecord: { Name: 'Winback after 90 days' }, ProfileDataGraphId: G(3) }),
    ],
    decisions: [
      decision(1, 1, 1, 'Gold members', null), decision(2, 1, 2, 'New visitors', null), decision(3, 1, 3, 'Everybody else', null),
      decision(4, 2, 1, 'Has bought before', 1), decision(5, 2, 2, 'Never bought', 2),
      decision(6, 5, 1, 'Birthday month', null, 'Draft'), decision(7, 6, 1, 'Last category seen', 3),
    ],
    experiments: [experiment(1, 'Goes well with: revenue or similar', {}), experiment(2, 'Cart: three or six items', { StartedDate: ago(9), LastAnalyzed: null, PrimaryMetricId: null, PrimaryMetric: null }), experiment(3, 'Hero: photo or film', { State: 'Archived', StartedDate: ago(120), StoppedDate: ago(80) })],
    cohorts: [cohort(1, 1, 'Control', 20, 2, true), cohort(2, 1, 'Most revenue', 40, 1), cohort(3, 1, 'Similar items', 40, 3), cohort(4, 2, 'Control', 50, 2, true), cohort(5, 2, 'Six items', 40, 2)],
    values: [{ Id: id('9ev', 1), AbnExperimentCohortId: id('9ec', 5), PersonalizationAttributeEnum: 'MaxItems', Value: '6' }],
    metrics: [{ Id: id('9em', 1), AbnExperimentId: E(1), MetricId: id('9mt', 1), Metric: { Name: 'Orders per visitor' }, IsPrimary: true }, { Id: id('9em', 2), AbnExperimentId: E(1), MetricId: id('9mt', 2), Metric: { Name: 'Clicks' }, IsPrimary: false }],
    recommenders: [
      recommender(1, 'Most revenue', { Goal: 'MaximizeRevenue', ObjectiveId: id('9po', 1) }), recommender(2, 'Popular this week', {}),
      recommender(3, 'Similar items', { LatestRefreshedStatus: 'Failure', LastSuccessfulRefresh: ago(6), LastRefresh: ago(0.5) }),
      recommender(4, 'Offers for members', { Goal: 'CustomObjective', LatestRefreshedStatus: 'None', LastSuccessfulRefresh: null, LastRefresh: null, State: 'Draft' }),
    ],
    fallbacks: [{ Id: id('9pf', 1), PersonalizationRecommenderId: R(1), FallbackRecommenderId: R(2) }],
    objectives: [{ Id: id('9po', 1), Name: 'Orders', DeveloperName: 'Orders', Description: 'Completed orders within a day', LastModifiedDate: ago(90) }],
    schemas: [{ Id: S(1), Name: 'Products', DeveloperName: 'Products', PersonalizationType: 'Recommendations', DataSpaceId: SPACE, Description: null }, { Id: S(2), Name: 'Banner', DeveloperName: 'Banner', PersonalizationType: 'ManualContent', DataSpaceId: SPACE, Description: 'Title, text, button and link' }],
    transformers: [{ Id: id('9pt', 1), Name: 'Hero with button', DeveloperName: 'Hero_With_Button', Html: HTML, Script: null, Category: 'EmbeddedContent', Channel: 'WebApp', TransformerType: 'Handlebars', IsEnabled: true, PublishedDate: ago(30), PersonalizationSchemaId: S(2) }],
    experiences: [{ Id: id('9px', 1), Name: 'Hero on the home page', DeveloperName: 'Hero_On_Home', DataProviderId: P(1), Channel: 'WebApp', IsEnabled: true, PublishedDate: ago(30), TargetMethodType: 'ReplaceContentZoneContent', DisplayLocation: 'home_hero' }],
    batches: [{ Id: id('9pb', 1), Name: 'Sunday newsletter', DeveloperName: 'Sunday_Newsletter', MarketSegmentId: id('1sg', 1), Status: 'Active', BatchStatus: 'Active', LatestRefreshedStatus: 'Complete', ErrorCode: 'None', LastSuccessfulRefresh: ago(2) }],
    batchPoints: [{ Id: id('9pq', 1), PersnlBatchDecisionId: id('9pb', 1), PersonalizationPointId: P(2) }],
    graphs: [
      { Id: G(1), Name: 'Visitor, real time', DataSpaceId: SPACE, Status: 'READY', LastRunStatus: 'SUCCESS', LastRefreshDate: ago(0.02), DataGraphType: 'REALTIME', DataGraphApiName: 'Visitor_RT', PrimaryDmo: 'UnifiedIndividual__dlm' },
      { Id: G(2), Name: 'Products', DataSpaceId: SPACE, Status: 'READY', LastRunStatus: 'SUCCESS', LastRefreshDate: ago(0.2), DataGraphType: 'NONE', DataGraphApiName: 'Products', PrimaryDmo: 'ssot__GoodsProduct__dlm' },
      { Id: G(3), Name: 'Customer, daily', DataSpaceId: SPACE, Status: 'READY', LastRunStatus: 'ACTIVE_LAST_RUN_FAIL', LastRefreshDate: ago(3), DataGraphType: 'NONE', DataGraphApiName: 'Customer_Daily', PrimaryDmo: 'UnifiedIndividual__dlm' },
    ],
    spaces: [{ Id: SPACE, Name: 'default', DataSpaceApiName: 'default', Status: 'Active' }],
    segments: [{ Id: id('1sg', 1), Name: 'Newsletter readers', SegmentStatus: 'ACTIVE' }],
  };
  if (!uat) return all;
  // An older copy: fewer of some, and a few that were changed in one place only.
  all.points = all.points.slice(0, 3).map((p, i) => (i === 1 ? { ...p, MaxItemsCount: 6 } : p));
  all.points.push(point(9, 'Test, do not use', 'Test_Do_Not_Use', {}));
  all.decisions = all.decisions.slice(0, 4);
  all.experiments = all.experiments.slice(0, 1);
  all.recommenders = all.recommenders.slice(0, 2);
  all.transformers = all.transformers.map((x) => ({ ...x, Html: HTML.replace('<h2>{{title}}</h2>', '<h1>{{title}}</h1>') }));
  all.batches = [];
  return all;
}

export interface Said {
  status: number;
  json: unknown;
}
/** What the REST API answers, or null when it's asked for something else. */
export function mockPersonalization(username: string, method: string, url: URL, body: string | undefined): Said | null {
  const q = url.searchParams.get('q') ?? '';
  const rows = (records: Row[]): Said => ({ status: 200, json: { totalSize: records.length, done: true, records } });
  if (method === 'GET' && q) {
    const key = (Object.keys(KINDS) as Kind[]).find((k) => KINDS[k].soql === q);
    if (key) {
      if (/devhub/.test(username)) return { status: 400, json: [{ message: `sObject type '${/FROM (\w+)/.exec(q)![1]}' is not supported.`, errorCode: 'INVALID_TYPE' }] };
      // acme-full has a list this person can't read.
      if (/full/.test(username) && key === 'recommenders') return { status: 400, json: [{ message: 'insufficient access rights on cross-reference id', errorCode: 'INSUFFICIENT_ACCESS' }] };
      return rows(/^(test-|you\.)/.test(username) ? [] : made(!/^admin@acme\.example$/.test(username))[key]);
    }
    if (q === FLOWS_SOQL) return rows([1, 2, 3].map((n) => ({ Id: id('301', n), MasterLabel: ['Winback after 90 days', 'New member welcome', 'Lead routing'][n - 1], ProcessType: n === 3 ? 'AutoLaunchedFlow' : 'Journey' })));
    const flow = /^SELECT Metadata FROM Flow WHERE Id = '301Ac000000(\d+)AAA'$/.exec(q);
    if (flow) return rows([{ Metadata: Number(flow[1]) === 1 ? { actionCalls: [{ actionName: 'getPersonalizationDecisions', inputParameters: [{ value: { stringValue: 'Winback_Email' } }] }] } : { decisions: [] } }]);
    return null;
  }
  if (!url.pathname.endsWith('/actions/standard/getPersonalizationDecisions')) return null;
  if (method === 'GET') return { status: 200, json: { name: 'getPersonalizationDecisions', inputs: [{ name: 'PersnlDecisionInputRepresentation', required: true, type: 'APEXDEFINED' }, { name: 'invocationType', required: false, type: 'STRING' }] } };
  const input = (JSON.parse(body || '{}') as { inputs: { PersnlDecisionInputRepresentation: { context: { individualId: string }; personalizationPoints: { persnlPointName: string }[] } }[] }).inputs[0].PersnlDecisionInputRepresentation;
  const known = !input.context.individualId.startsWith('nobody-');
  const items = ['Canvas bag', 'Wool scarf', 'Rain jacket'].map((name, i) => ({ personalizationContentId: `ACME-ANSWER-0001:${i + 1}`, additionalFields: [{ name: 'ssot__Name__c', value: name }, { name: 'ssot__ProductSKU__c', value: `AC-10${i}` }, { name: 'PurchaseUrl__c', value: `https://shop.acme.example/p/10${i}` }] }));
  return {
    status: 200,
    json: [
      {
        actionName: 'getPersonalizationDecisions', errors: null, isSuccess: true,
        outputValues: {
          PersnlDecisionOutputRepresentation: {
            requestId: 'ACME-REQUEST-0001',
            diagnostics: known ? [] : [{ diagnosticsCode: 512, diagnosticsDescription: 'Profile not found' }],
            personalizations: input.personalizationPoints.map(({ persnlPointName }) =>
              /Banner/.test(persnlPointName)
                ? { personalizationId: 'ACME-ANSWER-0002', persnlPointId: P(5), persnlPointName, persnlRecommendations: [], contentAttributes: [], attributes: null, diagnostics: [{ diagnosticsCode: 201, diagnosticsDescription: 'No Decision qualified' }] }
                : { personalizationId: /Hero/.test(persnlPointName) ? 'ACME-ANSWER-0003' : 'ACME-ANSWER-0001', persnlPointId: P(/Hero/.test(persnlPointName) ? 1 : 2), persnlPointName, persnlRecommendations: /Hero/.test(persnlPointName) ? [] : items, contentAttributes: /Hero/.test(persnlPointName) ? [{ attributeName: 'title', attributeValue: known ? 'Welcome back' : 'Welcome' }, { attributeName: 'button', attributeValue: 'See what’s new' }] : [], attributes: null, diagnostics: [] },
            ),
          },
        },
      },
    ],
  };
}

/** The decision log in Data Cloud. */
export function mockPersonalizationRows(sql: string): { columns: string[]; rows: (string | number)[][]; total: number } | null {
  if (!sql.includes('"ssot__PersonalizationLog__dlm"')) return null;
  if (sql.includes('"content"')) return { columns: ['content', 'point', 'decision', 'personalizer'], rows: [['ACME-ANSWER-0001:1', P(2), id('9pd', 4), R(1)], ['ACME-ANSWER-0003:1', P(1), id('9pd', 2), '']].filter((x) => sql.includes(x[0].slice(0, 16))), total: 2 };
  return { columns: ['point', 'asked', 'last'], rows: [[P(1), 48210, ago(0.01)], [P(2), 39122, ago(0.01)], [P(3), 12044, ago(0.02)], [P(4), 3021, ago(0.1)]], total: 4 };
}
