// What Salesforce says about going from Marketing Cloud Engagement to Marketing Cloud Next, where it says it and when
// it was read. The page writes nothing about it that isn't here.

export interface Said {
  words: string;
  title: string;
  url: string;
}
export const READ_ON = '2026-12-28';
const help = (id: string) => `https://help.salesforce.com/s/articleView?id=${id}&type=5`;
const PLAN = 'https://www.salesforce.com/en-us/wp-content/uploads/sites/4/products/Marketing/60-day-action-plan-MCE.pdf';

export const SAID = {
  stays: { words: 'Marketing Cloud Next adds to Engagement, it doesn’t replace it. Its documentation has no way to convert a journey into a flow.', title: 'Marketing Cloud Engagement learning map', url: help('mktg.mke_learning_map.htm') },
  history: { words: 'Salesforce’s bundles bring the last 90 days of sends, opens and clicks, not more.', title: 'Set up a Marketing Cloud connection', url: help('data.c360_a_set_up_marketing_cloud_connection.htm') },
  dataExtensions: { words: 'Each data extension is a data stream of its own.', title: 'Sync data extensions', url: help('mktg.mke_data_ext_sync.htm') },
  activation: { words: 'A segment can fill a shared data extension, with up to 100 more columns. Each publish replaces the rows.', title: 'Create a Marketing Cloud activation', url: help('sf.c360_a_create_marketing_cloud_activation.htm') },
  delay: { words: 'Rows usually show up in the data extension 15 to 30 minutes after an activation.', title: 'Configure segments and data graphs', url: 'https://trailhead.salesforce.com/content/learn/modules/data-360-for-marketing-cloud-next-first/configure-segments-and-data-graphs' },
  noReentry: { words: 'Someone who leaves the segment isn’t taken out of the journey.', title: 'Integrate Data Cloud and Marketing Cloud', url: 'https://trailhead.salesforce.com/content/learn/modules/data-clouddriven-interactions-in-marketing-cloud/integrate-data-cloud-and-marketing-cloud' },
  sendToJourney: { words: 'A flow can hand people to a journey that’s active and starts from an API event. It needs an Engagement+ edition, and the business unit mapped to the data space.', title: 'Send people from a flow to a journey', url: help('mktg.mke_flow_send_journey.htm') },
  sendEmail: { words: 'A flow can send an email that stays in Engagement, with its send classification and publication list.', title: 'Send Marketing Cloud Engagement Email', url: help('platform.flow_ref_elements_mktg_send_mce_email.htm') },
  elements: { words: 'The elements a marketing flow has.', title: 'Flow elements for marketing', url: help('sf.flow_ref_elements_mktg.htm') },
  events: { words: 'The events a flow can start from or wait for.', title: 'Automation Event Library', url: help('platform.automate_flow_ref_event_library.htm') },
  flowTypes: { words: 'An audience flow runs at most every hour. One that starts from an event starts within about 15 minutes.', title: 'Compare marketing flow types', url: help('mktg.mktg_flow_types_compare.htm') },
  exits: { words: 'A flow has up to ten exit rules.', title: 'Add and move flow elements', url: help('mktg.mktg_flow_elements_add_move.htm') },
  lookups: { words: 'Lookup functions run in Marketing Cloud Next, on an object of its own, not on a data extension.', title: 'LookupRows, in the AMPscript reference', url: 'https://developer.salesforce.com/docs/marketing/marketing-cloud-ampscript/references/mc-ampscript-data-extension/mc-ampscript-reference-data-extension-lookup-rows.html' },
  key: { words: 'The subscriber key becomes the ID of the Individual and the party of its contact points.', title: 'Marketing Cloud Engagement contacts in Data Cloud', url: 'https://developer.salesforce.com/docs/data/data-cloud-dmo-mapping/guide/c360dm-mce-contact.html' },
  states: { words: 'The stream of subscribers leaves out everyone who isn’t active. The one of email addresses has people in every state, so an opt-out can come over without its person.', title: 'Marketing Cloud Engagement contacts in Data Cloud', url: 'https://developer.salesforce.com/docs/data/data-cloud-dmo-mapping/guide/c360dm-mce-contact.html' },
  consent: { words: 'Publication lists can be mapped to communication subscriptions. Then each change comes over by itself.', title: 'Sync consent', url: help('mktg.mke_sync_consent_mce_mcn.htm') },
  domains: { words: 'SAP and private domains can be shared with Marketing Cloud Next, as a copy made once.', title: 'Share domains', url: help('mktg.mke_share_domains_mce_mcn.htm') },
  warmUp: { words: 'IP addresses aren’t shared. Warming up new ones takes 4 to 8 weeks.', title: '60-day action plan', url: PLAN },
  codes: { words: 'US and Canadian short codes can be brought over, which can take several weeks. 10-digit long codes can’t.', title: 'Set up SMS', url: help('mktg.mktg_admin_setup_sms.htm') },
  whatsapp: { words: 'Moving a WhatsApp account stops every number in it until it’s moved. Templates take up to 24 hours.', title: 'Move WhatsApp from Engagement', url: help('mktg.um_wame_mcetomcn_migration.htm') },
  push: { words: 'People’s devices and permissions stay. The app needs a new release, and there is no Inbox.', title: 'Upgrade to mobile app messaging', url: help('mktg.mke_upgrade_to_mobile_app_messaging.htm') },
  closing: { words: 'Your data can be exported for 30 days after the contract ends.', title: 'Marketing Cloud security, privacy and architecture', url: 'https://www.salesforce.com/en-us/wp-content/uploads/sites/4/documents/legal/misc/marketing-cloud-security-privacy-and-architecture.pdf' },
  pictures: { words: 'Pictures can be used from Engagement through DAM Connect while it’s there.', title: 'DAM Connect', url: help('mktg.mke_dam_connect.htm') },
} satisfies Record<string, Said>;
export type SaidKey = keyof typeof SAID;
