// The Consent page's “For segments” tab and the Move Consent page in the browser preview. Two identity
// rulesets, a lake object of prospects from Pardot with every kind of trouble in it, and one
// check that fails.

import { triedIn, type transformBody } from './consent-chain';
import { CONSENT, countStates, factsOf, leftOut, movesOf, oneEach, optOutsFirst, type Given, type Held, type State } from './consent-move';
import type { Row } from './loyalty';

const POINT = ['ssot__Id__c', 'ssot__PartyId__c', 'ssot__EmailAddress__c'];
export const MODELS: [string, string, string[], string?][] = [
  ['UnifiedIndividual__dlm', 'Unified Individual', ['ssot__Id__c']],
  ['UnifiedContactPointEmail__dlm', 'Unified Contact Point Email', POINT, 'UnifiedIndividual__dlm'],
  ['UnifiedIndividualHouseholds__dlm', 'Unified Individual Households and Joint Account Holders', ['ssot__Id__c']],
  ['UnifiedContactPointEmailHouseholds__dlm', 'Unified Contact Point Email Households', POINT, 'UnifiedIndividualHouseholds__dlm'],
  ['ssot__AccountContact__dlm', 'Account Contact', ['ssot__Id__c', 'ssot__IndividualId__c']],
  ['ssot__Lead__dlm', 'Lead', ['ssot__Id__c']],
  ['ssot__ContactPointEmail__dlm', 'Contact Point Email', POINT],
  ['ssot__CommunicationSubscriptionConsent__dlm', 'Communication Subscription Consent', ['ssot__Id__c', 'ssot__ContactPointValueText__c', 'ssot__ConsentStatus__c', 'ssot__ConsentCapturedDateTime__c', 'ssot__CommunicationSubscriptionChannelTypeId__c']],
  ['ssot__CommunicationSubscriptionChannelType__dlm', 'Communication Subscription Channel Type', ['ssot__Id__c', 'ssot__CommunicationSubscriptionId__c']],
  ['ssot__CommunicationSubscription__dlm', 'Communication Subscription', ['ssot__Id__c', 'ssot__Name__c']],
];
const LAKES: [string, string[]][] = [
  ['Account_Home__dll', ['Id__c', 'Name__c']],
  ['Contact_Home__dll', ['Id__c', 'Email__c', 'HasOptedOutOfEmail__c']],
  ['ConsentAuditTrailV2_00D7a00000_5C6D7E8F__dll', ['ContactPointValue__c', 'CommunicationSubscriptionChannelTypeId__c', 'ConsentStatus__c', 'PassedConsentStatus__c', 'ConsentCapturedSourceType__c', 'ConsentCapturedSourceName__c', 'TimeStamp__c']],
  ['Pardot_Prospect_Consent__dll', ['ProspectId__c', 'ContactPointValue__c', 'ConsentStatus__c', 'ConsentCapturedDateTime__c', 'CommunicationSubscriptionChannelType__c']],
];
const OFFERS = '0eB5j0000000001EAA';

const at = (day: number) => `2026-${String((day % 11) + 1).padStart(2, '0')}-${String((day % 27) + 1).padStart(2, '0')}T09:00:00.000+00:00`;
const GIVEN: Given[] = [
  ...Array.from({ length: 64 }, (_, i): Given => ({ raw: `prospect.${i + 1}@acme.example`, said: i % 5 === 0 ? 'out' : 'in', at: at(i) })),
  { raw: 'Priya.Nair@acme.example', said: 'in', at: at(3) },
  { raw: 'priya.nair@acme.example', said: 'out', at: at(3) },
  { raw: 'maximiliana.von-hohenstein-okafor.weekend-viewings.birch-court@residences.acme.example', said: 'out', at: '' },
  { raw: 'sam.okafor@acme', said: 'out', at: at(8) },
  { raw: 'dana reyes@acme.example', said: 'in', at: at(9) },
  { raw: '', said: 'in', at: at(4) },
  { raw: 'lee.haddad@acme.example', said: 'none', at: '' },
];
const HELD: Held[] = [
  ...[2, 3, 4, 6].map((n): Held => ({ address: `prospect.${n}@acme.example`, said: n === 6 ? 'out' : 'in', at: at(n), service: true })),
  { address: 'prospect.7@acme.example', said: 'out', at: '2026-12-20T09:00:00.000+00:00', service: true },
  { address: 'prospect.11@acme.example', said: 'in', at: '2026-01-01T09:00:00.000+00:00', service: true },
  { address: 'prospect.8@acme.example', said: 'in', at: at(7), service: false },
  { address: 'prospect.9@acme.example', said: 'out', at: '2026-12-20T09:00:00.000+00:00', service: false },
];
const MOVES = optOutsFirst(movesOf(oneEach(GIVEN), HELD));

const made = new Set<string>();

/** “Data transform and flow”, as far as it was built in this window. A run takes 9 seconds here and the answers arrive 6 later. */
const chain: { sql: string; changed: number; ran: number; model: boolean; mapped: number; flow: number } = { sql: '', changed: 0, ran: 0, model: false, mapped: 0, flow: 0 };
const since = (at: number) => (at ? (Date.now() - at) / 1000 : 0);
/** A deploy brought a flow of that name. Someone activates it 14 seconds later. */
export const mockConsentFlow = (name: string) => void (name.startsWith('Consent_Move') && (chain.flow ||= Date.now()));
const arrived = (address: string): boolean => since(chain.ran) > 15 && (!triedIn(chain.sql).length || triedIn(chain.sql).includes(address));

function mockChain(method: string, path: string, url: URL, body: string): { status: number; json: unknown } | null {
  const ok = (json: unknown, status = 200) => ({ status, json });
  const none = (errorCode: string) => ok([{ errorCode, message: 'It isn’t there.' }], 404);
  const sent = () => (JSON.parse(body) as ReturnType<typeof transformBody>).definition.manifest.nodes.answers.compiled_code;
  if (path === 'data-transforms-validation') return ok({ issues: [] }, 201);
  if (method === 'DELETE') {
    if (path.startsWith('data-model-objects/Consent_Move')) { chain.model = false; chain.mapped = 0; }
    else if (path.startsWith('data-transforms/Consent_Move')) Object.assign(chain, { sql: '', changed: 0, ran: 0 });
    else if (!path.startsWith('data-lake-objects/Consent_Move')) return null;
    return ok(null, 204);
  }
  if (path.startsWith('data-lake-objects/Consent_Move')) return chain.sql ? ok({ dataLakeObjects: [{ name: 'x' }] }) : none('INVALID_INPUT');
  if (path === 'data-transforms' && method === 'POST') { chain.sql = sent(); chain.changed = Date.now(); return ok({ status: 'PROCESSING' }, 201); }
  if (/^data-transforms\/.+\/actions\/run$/.test(path)) { chain.ran = Date.now(); return ok({ success: true, errors: [] }, 201); }
  if (path.endsWith('/run-history')) return ok({ histories: since(chain.ran) > 9 ? [{ status: 'SUCCESS', outputStatus: [{ totalRows: triedIn(chain.sql).length || 55 }] }] : [] });
  if (path.startsWith('data-transforms/Consent_Move')) {
    if (method === 'PUT') { chain.sql = sent(); chain.changed = Date.now(); return ok({ status: 'PROCESSING' }); }
    if (!chain.sql) return none('ITEM_NOT_FOUND');
    const s = since(chain.ran);
    return ok({ status: since(chain.changed) > 3 ? 'ACTIVE' : 'PROCESSING', lastRunStatus: !chain.ran ? 'NONE' : s < 3 ? 'PENDING' : s < 9 ? 'IN_PROGRESS' : 'SUCCESS', lastRunDate: chain.ran ? new Date(chain.ran).toISOString() : null, definition: { manifest: { nodes: { answers: { compiled_code: chain.sql } } } } });
  }
  if (path === 'data-model-objects' && method === 'POST') { chain.model = true; return ok({ name: 'x' }); }
  if (path.startsWith('data-model-objects/Consent_Move')) return chain.model ? ok({ name: 'x' }) : none('ITEM_NOT_FOUND');
  if (path !== 'data-model-object-mappings') return null;
  if (method === 'POST') { chain.mapped = Date.now(); return ok({ status: 'CREATING' }); }
  const model = url.searchParams.get('dmoDeveloperName') ?? '';
  if (model.startsWith('Consent_Move')) return chain.mapped ? ok({ objectSourceTargetMaps: [{ sourceEntityDeveloperName: model.replace(/__dlm$/, '__dll'), status: since(chain.mapped) > 3 ? 'ACTIVE' : 'CREATING' }] }) : none('NOT_FOUND');
  if (model !== CONSENT) return null;
  const same = { ConsentStatus: 'ConsentStatus__c', ContactPointValueText: 'ContactPointValue__c', ConsentCapturedDateTime: 'ConsentCapturedDateTime__c', DataSourceObjectId: 'DataSourceObject__c', CommunicationSubscriptionChannelTypeId: 'CommunicationSubscriptionChannelType__c' };
  return ok({ objectSourceTargetMaps: ['MessagingConsentV2_00D7a00000_1A2B3C4D__dll', 'CommSubscriptionConsent_Home__dll'].map((lake) => ({ sourceEntityDeveloperName: lake, status: 'ACTIVE', fieldMappings: Object.entries(same).map(([to, from]) => ({ targetFieldDeveloperName: `ssot__${to}__c`, sourceFieldDeveloperName: from })) })) });
}
/** The chain's flow, and one that listens to the consent object. */
export function mockChainFlows(method: string, url: URL): { status: number; json: unknown } | null {
  const ok = (json: unknown, status = 200) => ({ status, json });
  if (method === 'PATCH' && url.pathname.endsWith('/FlowDefinition/3005j00000ConsAAA')) return ok(null, 204);
  if (method === 'DELETE' && url.pathname.endsWith('/Flow/3015j00000ConsAAA')) { chain.flow = 0; return ok(null, 204); }
  if (method !== 'GET') return null;
  const q = url.searchParams.get('q') ?? '';
  if (q.includes("FROM FlowDefinition WHERE DeveloperName = 'Consent_Move")) return ok({ records: chain.flow ? [{ Id: '3005j00000ConsAAA', LatestVersionId: '3015j00000ConsAAA', ActiveVersionId: since(chain.flow) > 14 ? '3015j00000ConsAAA' : null }] : [] });
  if (q.includes("FROM Flow WHERE Definition.DeveloperName = 'Consent_Move")) return ok({ records: [{ Id: '3015j00000ConsAAA' }] });
  if (q.includes("FROM FlowDefinitionView WHERE IsActive = true AND TriggerType = 'DataCloudDataChange'")) return ok({ records: [{ ApiName: 'Consent_Back', Label: 'Consent back to contacts', TriggerObjectOrEventLabel: 'Communication Subscription Consent' }] });
  return null;
}

/** An answer for these tabs' requests, or null: the other mocks know. */
export function mockConsentRest(method: string, url: URL, body: string, username: string): { status: number; json: unknown } | null {
  const ok = (json: unknown, status = 200) => ({ status, json });
  const describe = /\/sobjects\/(Contact|Lead)\/describe$/.exec(url.pathname);
  if (describe) return ok({ fields: [{ name: 'Email', type: 'email', label: 'Email' }, ...(describe[1] === 'Contact' ? [{ name: 'Email_Opt_Out_Date__c', type: 'datetime', label: 'Email opt-out date' }] : [{ name: 'Email_Opt_In_Date__c', type: 'datetime', label: 'Email opt-in date' }])] });
  const ssot = /\/ssot\/(.+)$/.exec(url.pathname)?.[1];
  // Developer orgs have no Data Cloud: the other mock says so.
  if (!ssot || /dev/.test(username)) return null;
  const type = url.searchParams.get('entityType');
  if (ssot === 'metadata' && type === 'DataModelObject')
    return ok({ metadata: MODELS.map(([name, displayName, fields, party]) => ({ name, displayName, fields: fields.map((f) => ({ name: f, type: 'STRING' })), relationships: party ? [{ fromEntity: name, fromEntityAttribute: 'ssot__PartyId__c', toEntity: party, toEntityAttribute: 'ssot__Id__c' }] : [] })) });
  if (ssot === 'metadata' && type === 'DataLakeObject') return ok({ metadata: LAKES.map(([name, fields]) => ({ name, displayName: name.replace(/__dll$/, ''), fields: fields.map((f) => ({ name: f, type: /Date/.test(f) ? 'DATE_TIME' : 'STRING' })) })) });
  const insight = /^calculated-insights\/(.+)$/.exec(ssot);
  if (insight && method === 'GET') return made.has(insight[1]) ? ok({ apiName: insight[1] }) : ok([{ errorCode: 'ITEM_NOT_FOUND', message: 'Calculated Insight record not found.' }], 404);
  if (ssot === 'calculated-insights' && method === 'POST') {
    const { apiName } = JSON.parse(body) as { apiName: string };
    made.add(apiName);
    return ok({ apiName, calculatedInsightStatus: 'PROCESSING' });
  }
  return mockChain(method, ssot, url, body);
}

/** Contacts and leads who opted out, for “Contacts and leads”. */
export function mockOptOuts(q: string): Row[] | null {
  const m = /^SELECT (COUNT\(Id\) total|Email, HasOptedOutOfEmail.*) FROM (Contact|Lead) WHERE/.exec(q);
  if (!m) return null;
  const list = GIVEN.slice(m[2] === 'Contact' ? 0 : 40, m[2] === 'Contact' ? 40 : 64).filter((g) => g.said === 'out' || !q.includes('= true'));
  return m[1].startsWith('COUNT') ? [{ total: list.length }] : list.map((g) => ({ Email: g.raw, HasOptedOutOfEmail: g.said === 'out', Email_Opt_Out_Date__c: g.said === 'out' ? g.at.replace('+00:00', '+0000') : null }));
}

/** Rows for these tabs' SQL, or null. */
export function mockConsentTabRows(sql: string, orgId: string): Row[] | null {
  if (sql.includes('"ConsentAuditTrailV2_')) {
    const value = /IN \('([^']+)'/.exec(sql)?.[1] ?? '';
    return [['2026-12-20T16:41:00Z', 'OptOut', 'Preference Center', 'Acme preferences'], ['2026-11-03T08:12:00Z', 'OptIn', 'Manual Update', 'RecordPage'], ['2026-10-14T09:30:00Z', 'OptIn', 'Flow Action', 'Weekend viewings sign-up']].map(([at, status, how, by]) => ({ value, sub: OFFERS, status, asked: status, how, by, at }));
  }
  if (/ AS source, COUNT/.test(sql)) return [{ source: 'CommSubscriptionConsent_Home', total: 991, filled: 902, emails: 640 }, { source: `MessagingConsentV2_${orgId.slice(0, 15)}_MessagingConsent_1A2B3C4D`, total: 214, filled: 214, emails: 190 }];
  if (/^SELECT \(SELECT COUNT/.test(sql)) return [/AccountContact/.test(sql) ? { people: 812, linked: 790, emails: 1204 } : { people: 731, linked: 731, emails: 1204 }];
  if (/ AS written, /.test(sql)) return [{ addresses: 604, written: 571, loose: 588 }];
  if (/ AS mixed, /.test(sql)) {
    if (/ssot__Lead__dlm/.test(sql)) throw { kind: 'command', name: 'INTERNAL_ERROR', message: 'Data Cloud couldn’t finish this query. Try again later.' };
    return [{ mixed: 12, people: 588 }];
  }
  if (/^SELECT subscription__c, /.test(sql)) {
    const late = sql.includes('ROW_NUMBER');
    return [['Newsletter', 'OPT_IN', 40, 40], ['Newsletter', 'OptOut', 96, 97], ['Offers', 'OPT_IN', 150, 150], ['Offers', 'OptIn', late ? 201 : 213, late ? 201 : 219], ['Offers', 'OptOut', 101, 104], ['Weekend viewings, open days and private previews at Birch Court', 'OptIn', 7, 7]].map(([subscription__c, consent_status__c, people, answers]) => ({ subscription__c, consent_status__c, people, answers }));
  }
  if (/"Pardot_Prospect_Consent__dll" GROUP BY/.test(sql)) return [{ type: OFFERS, total: GIVEN.length }, { type: 'B2C', total: 18 }];
  if (/SELECT \* FROM a CROSS JOIN b/.test(sql)) {
    const f = factsOf(GIVEN);
    return [{ total: f.rows, ins: f.in, outs: f.out, nones: f.none, empty: f.empty, invalid: f.invalid, upper_case: f.upper, repeated: f.repeated, mixed: f.mixed }];
  }
  if (/FROM moves GROUP BY/.test(sql)) return Object.entries(countStates(MOVES)).flatMap(([said, by]) => Object.entries(by).map(([state, total]) => ({ said, state, total })));
  const few = / SELECT address, said, state FROM moves WHERE address IN \((.*)\) ORDER BY address$/.exec(sql)?.[1];
  if (few) return MOVES.filter((m) => few.includes(`'${m.address}'`)).map((m) => ({ address: m.address, said: m.said, state: arrived(m.address) ? 'same' : m.state }));
  const some = /FROM moves WHERE said = '(in|out)' AND state IN \(([^)]*)\) AND address > '([^']*)'/.exec(sql);
  if (some)
    return MOVES.filter((m) => m.said === some[1] && some[2].includes(`'${m.state satisfies State}'`) && m.address > some[3])
      .sort((a, b) => a.address.localeCompare(b.address))
      .map((m) => ({ address: m.address, said: m.said, given_at: m.at || null, state: m.state }));
  if (/SELECT address, said, given_at, service, last_said, last_at FROM held/.test(sql)) return HELD.map((h) => ({ address: h.address, said: h.said, given_at: h.at, service: h.service ? 1 : 0, last_said: h.said, last_at: h.at }));
  if (/SELECT raw, said, given_at FROM src/.test(sql)) return leftOut(GIVEN).map((l) => ({ raw: l.raw, said: l.said, given_at: l.at || null }));
  return null;
}
