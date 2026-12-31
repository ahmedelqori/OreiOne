// The clouds that have a page of their own in this app. All Clouds only says whether the org
// uses them, and opens that page.
// Names from the Object Reference on developer.salesforce.com/docs: Opportunity, Case,
// LoyaltyProgramMember, TransactionJournal, DataStream, MarketSegment, AnalyticsDashboard,
// CommSubscriptionConsent, BotDefinition, MessagingSession. All seen in an org.

import type { Cloud, Thing } from './engine';

type Own = Pick<Cloud, 'key' | 'name' | 'what' | 'words' | 'here' | 'used'> & { page: string };
const own = (c: Own): Cloud => ({ ...c, numbers: [], checks: [], setup: [], go: { setup: [] } });
const thing = (object: string, one: string, many: string): Thing => ({ object, one, many, name: 'Name', show: [] });

export const OWN_PAGE: readonly Cloud[] = [
  own({ key: 'sales', page: 'sales', name: 'Sales', what: 'Opportunities, leads and the forecast', words: 'sales cloud crm pipeline opportunities leads', here: { objects: ['Opportunity'], license: /^sales cloud|sales engagement|salesforce inbox/i }, used: [{ of: thing('Opportunity', 'new opportunity', 'new opportunities'), date: 'CreatedDate' }] }),
  own({ key: 'service', page: 'service', name: 'Service', what: 'Cases, chats and calls', words: 'service cloud cases omni-channel messaging voice knowledge', here: { objects: ['Case'], license: /^service cloud|messaging user|service cloud voice/i }, used: [{ of: thing('Case', 'new case', 'new cases'), date: 'CreatedDate' }] }),
  own({ key: 'agentforce', page: 'agentforce', name: 'Agentforce', what: 'Agents that answer by themselves', words: 'agentforce einstein copilot bots agents generative ai prompt', here: { objects: ['BotDefinition'], license: /agentforce|einstein (copilot|agent|bots)|prompt template/i }, used: [{ of: thing('MessagingSession', 'conversation with an agent', 'conversations with an agent'), date: 'StartTime', where: "AgentType IN ('Bot', 'BotToAgent')" }, { of: thing('BotDefinition', 'agent', 'agents') }] }),
  own({ key: 'loyalty', page: 'loyalty', name: 'Loyalty', what: 'Members, points and vouchers', words: 'loyalty management program members points vouchers promotions', here: { objects: ['LoyaltyProgramMember'], license: /loyalty/i }, used: [{ of: thing('TransactionJournal', 'transaction', 'transactions'), date: 'CreatedDate' }, { of: thing('LoyaltyProgramMember', 'new member', 'new members'), date: 'CreatedDate' }] }),
  own({ key: 'datacloud', page: 'datacloud', name: 'Data Cloud', what: 'Customer data from everywhere, brought together', words: 'data cloud data 360 cdp genie customer data platform segments', here: { objects: ['DataStream'], license: /data cloud|data 360|customer data platform|genie/i }, used: [{ of: thing('DataStream', 'data stream refreshed', 'data streams refreshed'), date: 'LastRefreshDate' }, { of: thing('MarketSegment', 'segment', 'segments') }] }),
  own({ key: 'tableau', page: 'tableau', name: 'Tableau Next', what: 'Dashboards on Data Cloud', words: 'tableau next semantic models dashboards visualizations', here: { objects: ['AnalyticsWorkspace'], license: /tableau (next|einstein|unlimited)/i }, used: [{ of: thing('AnalyticsDashboard', 'dashboard changed', 'dashboards changed'), date: 'LastModifiedDate' }] }),
  own({ key: 'marketing', page: 'journeys', name: 'Marketing', what: 'Journeys, emails and messages', words: 'marketing cloud engagement next growth advanced sfmc exacttarget pardot account engagement campaigns whatsapp sms push email', here: { objects: ['CommSubscriptionConsent'], license: /marketing cloud|marketing (user|manager|admin)|pardot|account engagement/i }, used: [{ of: thing('Campaign', 'campaign changed', 'campaigns changed'), date: 'LastModifiedDate' }] }),
];
