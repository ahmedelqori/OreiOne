// The API client, MuleSoft's logs and the Time Machine in the browser preview.

import type { ApiAnswer } from './api-client';
import type { Backend } from './backend';
import { mockQuery } from './mock-query';
import { mockTools } from './mock-tools';
import type { Compared } from './release';

interface Host {
  signedIn(target: string): { username: string };
  productionCheck(o: { username: string }, confirmed: string | null, message: string): Promise<void>;
  release: Pick<Backend, 'releaseCompare'>;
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

export function mockApiCalls(host: Host): Pick<Backend, 'apiSend' | 'muleSignedIn' | 'muleSignIn' | 'muleSignOut' | 'muleEnvironments' | 'muleApps' | 'muleFind' | 'timeCompare'> {
  let signedIn = false;
  return {
    async apiSend(target, { method, path, body, confirmed }) {
      const org = host.signedIn(target);
      const ran = /executeAnonymous/i.test(path) || /^\/services\/apexrest/i.test(path);
      if (ran || !/^(GET|HEAD)$/.test(method)) await host.productionCheck(org, confirmed, 'This is a production org. This request can change its data.');
      await wait(280);
      const answer = (status: number, json: unknown): ApiAnswer => {
        const text = status === 204 ? '' : JSON.stringify(json);
        return { status, headers: [['content-type', 'application/json;charset=UTF-8'], ['sforce-limit-info', 'api-usage=1284/100000'], ['cache-control', 'no-cache,must-revalidate,max-age=0,no-store,private']], body: text, size: text.length, cut: false, ms: 182 };
      };
      const url = new URL(path, 'https://acme.example');
      const q = url.searchParams.get('q') ?? '';
      const tools = mockTools(method, url, body);
      if (tools) return answer(tools.status, tools.json);
      if (/^\/services\/data\/?$/.test(url.pathname)) return answer(200, [{ label: 'Winter ’27', url: '/services/data/v67.0', version: '67.0' }, { label: 'Spring ’27', url: '/services/data/v68.0', version: '68.0' }]);
      if (url.pathname.endsWith('/limits')) return answer(200, { DailyApiRequests: { Max: 100000, Remaining: 98716 }, DailyDeliveredPlatformEvents: { Max: 50000, Remaining: 48210 }, DailyBulkV2QueryJobs: { Max: 10000, Remaining: 9998 }, DataStorageMB: { Max: 10240, Remaining: 6121 }, FileStorageMB: { Max: 71680, Remaining: 60233 }, HourlyPublishedPlatformEvents: { Max: 250000, Remaining: 249812 } });
      if (/\/tooling\/search/.test(url.pathname)) return answer(200, { searchRecords: [{ attributes: { type: 'ApexClass' }, Id: '01p5j00000ListAAA', Name: 'ListingApi' }] });
      if (/\/tooling\/query/.test(url.pathname) && /Body FROM ApexClass/.test(q)) return answer(200, { records: [{ Name: 'ListingApi', NamespacePrefix: null, Body: REST }] });
      if (/\/search\/?$/.test(url.pathname)) return answer(200, { searchRecords: /EVT\\?-\d/.test(q) ? [{ attributes: { type: 'Property__c' }, Id: TRACED }] : [] });
      if (url.pathname.endsWith(TRACED)) return answer(200, { attributes: { type: 'Property__c' }, Id: TRACED, Name: 'Card purchase', CreatedDate: new Date(Date.now() - 44_000).toISOString() });
      if (/\/query\/?$/.test(url.pathname)) {
        try {
          return answer(200, mockQuery(q, url.pathname.includes('/tooling/')));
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
