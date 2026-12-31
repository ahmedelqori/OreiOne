// The API client, MuleSoft's logs and the Time Machine in the browser preview.

import { mockAgentforce } from './mock-agentforce';
import { mockAudit } from './mock-audit';
import type { ApiAnswer } from './api-client';
import type { Backend } from './backend';
import { mockAccess } from './mock-access';
import { mockBusiness, mockBusinessDescribe } from './mock-business';
import { mockConfigsRest } from './mock-configs';
import { mockPermissions } from './mock-permissions';
import { mockPersonalization } from './mock-personalization';
import { mockFilePick, mockFileUpload, mockPublicLinks } from './mock-public-links';
import { mockCms, mockPicture, mockUpload } from './mock-cms';
import { mockFlowCopy } from './mock-flow-copy';
import { mockFormDesk } from './mock-form-desk';
import { mockMigrate } from './mock-migrate';
import { ACME_UNIT } from './mock-pardot';
import { mockChannelQuery, mockChannelRest } from './mock-channels';
import { mockConsentQuery } from './mock-consent';
import { mockChainFlows, mockConsentRest } from './mock-consent-tabs';
import { mockCreditsRest } from './mock-credits';
import { mockFlow, mockJourneysQuery } from './mock-journeys';
import { mockClouds } from './mock-clouds';
import { mockQuery } from './mock-query';
import type { RenameAnswer } from './mock-rename';
import { mockService } from './mock-service';
import { mockConnectedApps } from './mock-connected-apps';
import { mockTools } from './mock-tools';
import { mockWorkspaceQuery } from './mock-workspace';
import { mockRows } from './mock-rows';
import type { Compared } from './release';

interface Host {
  signedIn(target: string): { username: string };
  productionCheck(o: { username: string }, confirmed: string | null, message: string): Promise<void>;
  release: Pick<Backend, 'releaseCompare'>;
  rename: RenameAnswer;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const REST = `/** Old one: @RestResource(urlMapping='/old/*') */
@RestResource(urlMapping='/listings/v1/*')
global with sharing class ListingApi {
    @HttpGet
    global static List<Property__c> find() { return null; }
    @HttpPost
    global static Id create(String title) { return null; }
}`;
export const TRACED = 'a025j00000MockAAA';

export function mockApiCalls(host: Host): Pick<Backend, 'apiSend' | 'contentPicture' | 'webPicture' | 'contentUpload' | 'orgFilePick' | 'orgFileUpload' | 'muleSignedIn' | 'muleSignIn' | 'muleSignOut' | 'muleEnvironments' | 'muleApps' | 'muleFind' | 'timeCompare'> {
  let signedIn = false;
  return {
    async apiSend(target, { method, path, body, confirmed }) {
      const org = host.signedIn(target);
      const ran = /executeAnonymous/i.test(path) || /^\/services\/apexrest/i.test(path);
      if (ran || !/^(GET|HEAD)$/.test(method)) await host.productionCheck(org, confirmed, 'This is a production org. This request can change its data.');
      // All Clouds asks for hundreds of descriptions and counts: a real org answers those quickly.
      await wait(/\/describe\/$|\/query\?q=SELECT%20COUNT/.test(path) ? 30 : 280);
      const answer = (status: number, json: unknown): ApiAnswer => {
        const text = status === 204 ? '' : JSON.stringify(json);
        return { status, headers: [['content-type', 'application/json;charset=UTF-8'], ['sforce-limit-info', 'api-usage=1284/100000'], ['cache-control', 'no-cache,must-revalidate,max-age=0,no-store,private']], body: text, size: text.length, cut: false, ms: 182 };
      };
      const url = new URL(path, 'https://acme.example');
      const q = url.searchParams.get('q') ?? '';
      const get = method === 'GET';
      const tools =
        mockConnectedApps(method, url, body ?? '') ??
        mockPublicLinks(org.username, method, url, body ?? '') ??
        mockChainFlows(method, url) ??
        mockFlowCopy(org.username, method, url, body ?? '') ??
        (org.username.endsWith('.dev1') ? null : mockFormDesk(method, url, body ?? '')) ??
        mockClouds(org.username, method, url) ??
        mockAgentforce(org.username, method, url, body ?? null) ??
        (get ? mockAudit(org.username, url) : null) ??
        (get ? mockBusiness(url) : null) ??
        (get ? mockRows(url) : null) ??
        host.rename(org.username, method, url, body ?? null) ??
        mockConfigsRest(org.username, method, url, body) ??
        (get ? mockPermissions(url) : null) ??
        (get ? mockAccess(url) : null) ??
        (get ? mockWorkspaceQuery(org.username, url) : null) ??
        mockMigrate(org.username, method, url, body) ??
        mockCms(org.username, method, url, body) ??
        mockPersonalization(org.username, method, url, body) ??
        mockChannelRest(url) ??
        mockTools(method, url, body) ??
        mockConsentRest(method, url, body, org.username) ??
        mockCreditsRest(org.username, url) ??
        (get ? mockBusinessDescribe(url) : null) ??
        (get ? mockService(org.username, url) : null);
      const journeys = get ? (mockJourneysQuery(q) ?? mockFlow(url.pathname)) : null;
      if (journeys) return answer(200, journeys);
      if (tools) return answer(tools.status, tools.json);
      if (/^\/services\/data\/?$/.test(url.pathname)) return answer(200, [{ label: 'Winter ’27', url: '/services/data/v67.0', version: '67.0' }, { label: 'Spring ’27', url: '/services/data/v68.0', version: '68.0' }]);
      if (url.pathname.endsWith('/limits')) return answer(200, { DailyApiRequests: { Max: 100000, Remaining: 98716 }, DailyDeliveredPlatformEvents: { Max: 50000, Remaining: 48210 }, DailyBulkV2QueryJobs: { Max: 10000, Remaining: 9998 }, DataStorageMB: { Max: 10240, Remaining: 6121 }, FileStorageMB: { Max: 71680, Remaining: 60233 }, HourlyPublishedPlatformEvents: { Max: 250000, Remaining: 249812 } });
      if (/FROM PardotTenant/.test(q)) return org.username === 'admin@acme.example' ? answer(200, { records: [{ PardotTenantId: ACME_UNIT, PardotTenantName: 'Acme', CreationStatus: 'CREATED' }] }) : answer(400, [{ message: 'sObject type ‘PardotTenant’ is not supported.', errorCode: 'INVALID_TYPE' }]);
      if (/\/tooling\/search/.test(url.pathname)) return answer(200, { searchRecords: [{ attributes: { type: 'ApexClass' }, Id: '01p5j00000ListAAA', Name: 'ListingApi' }] });
      if (/\/tooling\/query/.test(url.pathname) && /Body FROM ApexClass/.test(q)) return answer(200, { records: [{ Name: 'ListingApi', NamespacePrefix: null, Body: REST }] });
      if (/\/search\/?$/.test(url.pathname)) return answer(200, { searchRecords: /EVT\\?-\d/.test(q) ? [{ attributes: { type: 'Property__c' }, Id: TRACED }] : [] });
      if (url.pathname.endsWith(TRACED)) return answer(200, { attributes: { type: 'Property__c' }, Id: TRACED, Name: 'Card purchase', CreatedDate: new Date(Date.now() - 44_000).toISOString() });
      if (/\/query\/?$/.test(url.pathname)) {
        try {
          return answer(200, mockChannelQuery(q, /\.example\./.test(org.username)) ?? mockConsentQuery(q) ?? mockQuery(q, url.pathname.includes('/tooling/')));
        } catch (e) {
          const { message, name } = e as { message: string; name: string | null };
          return answer(400, [{ message, errorCode: name ?? 'MALFORMED_QUERY' }]);
        }
      }
      if (url.pathname.startsWith('/services/apexrest/listings')) return answer(200, method === 'GET' ? [{ Name: '18 Birch Court', Status__c: 'Available' }] : 'a025j00000NewxAAA');
      if (method === 'POST') return answer(201, { id: '0015j00000NewxAAA', success: true, errors: [], sent: JSON.parse(body || '{}') as unknown });
      if (method === 'PATCH' || method === 'DELETE') return answer(204, null);
      return answer(404, [{ errorCode: 'NOT_FOUND', message: 'The requested resource does not exist' }]);
    },
    async contentPicture(target, key) {
      host.signedIn(target);
      await wait(300);
      return mockPicture(key);
    },
    async webPicture(address) {
      await wait(300);
      return mockPicture(address);
    },
    async contentUpload(from, to, input) {
      const [a, b] = [host.signedIn(from), host.signedIn(to)];
      await host.productionCheck(b, input.confirmed, 'This is a production org. This adds a picture to its content.');
      await wait(400);
      return mockUpload(a.username, b.username, input);
    },
    orgFilePick: mockFilePick,
    async orgFileUpload(target, input) {
      const org = host.signedIn(target);
      await host.productionCheck(org, input.confirmed, 'This is a production org. This adds a file to it.');
      await wait(700);
      return mockFileUpload(org.username, input);
    },
    muleSignedIn: async () => signedIn,
    async muleSignIn(_region, id) {
      await wait(500);
      if (id === 'wrong') throw { kind: 'command', name: 'HTTP_401', message: 'Anypoint Platform didn’t accept that ID and secret.' };
      signedIn = true;
    },
    async muleSignOut() {
      signedIn = false;
    },
    async muleEnvironments() {
      await wait(300);
      return [{ org: 'acme', id: 'sandbox', name: 'Sandbox' }, { org: 'acme', id: 'design', name: 'Design' }];
    },
    async muleApps() {
      await wait(300);
      return ['payments-experience-api', 'orders-process-api', 'salesforce-system-api'].map((name) => ({ id: name, name }));
    },
    async muleFind(_org, _env, apps, text) {
      await wait(900);
      const at = (s: number) => new Date(Date.now() - s * 1000).toISOString();
      return apps.map(([, app]) => ({
        app,
        cut: false,
        error: null,
        lines: !/^EVT-/.test(text)
          ? []
          : app.startsWith('payments')
            ? [`${at(52)} INFO  [[payments].http.01] LoggerMessageProcessor: [event: ${text}] Received POST /payments`, `${at(51)} INFO  [[payments].http.01] LoggerMessageProcessor: [event: ${text}] Validated against the contract`]
            : app.startsWith('orders')
              ? [`${at(50)} INFO  [[orders].flow.04] LoggerMessageProcessor: [event: ${text}] Sent to the Ingestion API, 202 Accepted`]
              : [],
      }));
    },
    async timeCompare({ org, types }) {
      const other = 'release@acme.example.full';
      const r = await host.release.releaseCompare({ source: host.signedIn(org).username === other ? 'admin@acme.example.uat' : other, target: org, types });
      return r.result as Compared;
    },
  };
}
