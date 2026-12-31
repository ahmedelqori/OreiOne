// How an admin gives OreiOne, Postman or a script access to Marketing Cloud Engagement's API:
// which permissions to tick for what, the message to send, and a first request to try.
// From “Create and Install Packages”, “API Integration Permission Scopes”, “Manage Licensing for
// Installed Packages” and “Rotate an OAuth 2.0 Secret” in Salesforce's documentation.

export type Need = 'look' | 'channels' | 'content' | 'change';
export const NEEDS: { key: Need; label: string; hint: string }[] = [
  { key: 'look', label: 'Look at journeys, automations and data', hint: 'Contacts & Data, Journeys and the Journey Workshop' },
  { key: 'channels', label: 'See how SMS, push and WhatsApp do', hint: 'Sends and results of each channel' },
  { key: 'content', label: 'Read emails, pages, scripts and their code', hint: 'The Library in Marketing Code' },
  { key: 'change', label: 'Fix and publish journeys, change queries and data extensions', hint: 'Only if OreiOne should change things. It asks you each time' },
];

/** The documentation says “Execute”. For journeys the page in Setup spells it out. */
const RUN = 'Activate/Stop/Pause/Resume/Send/Schedule';
type Way = 'Read' | 'Write' | typeof RUN | 'Execute';
/** A line of Marketing Cloud's own list, under its own heading. */
export interface Permission {
  group: string;
  name: string;
  ways: Way[];
}
const LINES: { group: string; name: string; for: Partial<Record<Need, Way[]>> }[] = [
  { group: 'Channels', name: 'Email', for: { look: ['Read'] } },
  { group: 'Channels', name: 'OTT', for: { channels: ['Read'] } },
  { group: 'Channels', name: 'Push', for: { channels: ['Read'] } },
  { group: 'Channels', name: 'SMS', for: { channels: ['Read'] } },
  { group: 'Channels', name: 'Web', for: { content: ['Read'] } },
  { group: 'Assets', name: 'Documents and Images', for: { channels: ['Read'], content: ['Read'], change: ['Read', 'Write'] } },
  { group: 'Assets', name: 'Saved Content', for: { content: ['Read'] } },
  { group: 'Automation', name: 'Automations', for: { look: ['Read'], content: ['Read'], change: ['Read', 'Write', 'Execute'] } },
  { group: 'Automation', name: 'Journeys', for: { look: ['Read'], change: ['Read', 'Write', RUN] } },
  { group: 'Data', name: 'Data Extensions', for: { look: ['Read'], change: ['Read', 'Write'] } },
];
const WAYS: Way[] = ['Read', 'Write', RUN, 'Execute'];

/** What to tick for these needs, in the order Marketing Cloud shows it. */
export const permissions = (needs: readonly Need[]): Permission[] =>
  LINES.map((l) => ({ group: l.group, name: l.name, ways: WAYS.filter((w) => needs.some((n) => l.for[n]?.includes(w))) })).filter((p) => p.ways.length);

export const STEPS: { title: string; text: string }[] = [
  { title: 'Open Installed Packages', text: 'Sign in to the business unit you want to read. Click your name at the top right, then Setup. In the menu on the left: Apps, then Installed Packages. No menu? Your user needs the “Installed Package | Administer” permission.' },
  { title: 'Make a package', text: 'Click New, name it “OreiOne”, say in the description who asked for it, and save.' },
  { title: 'Add the API access', text: 'Under Components, click Add Component, pick API Integration, then Server-to-Server. An API Integration can’t be taken out of a package again, so use a new package.' },
  { title: 'Tick what it may do', text: 'Tick only the boxes below, then save. You can change them later: it takes up to five minutes to work.' },
  { title: 'Keep the secret now', text: 'Marketing Cloud shows the client secret once. Copy it before you click Finish, and send it only through a password manager. It stops working after 180 days: the Installed Packages page shows the date.' },
  { title: 'Open it to the business units', text: 'Only for more than one: on the package’s Access tab, pick each business unit and turn on Enable Integration. Then add each one here with its own MID.' },
  { title: 'Bring three values here', text: 'Client ID, client secret and Authentication Base URI, from the package’s page.' },
];

export const PROBLEMS: { says: string; means: string }[] = [
  { says: '“Invalid client ID” or “invalid_client”', means: 'A character is missing or a space came along. Copy the client ID again. If the secret is lost or older than 180 days, open the package, press Generate under Staged Secret, wait five minutes, then Activate. Everything that uses the old secret stops then.' },
  { says: 'The address isn’t found', means: 'Use the Authentication Base URI of this package. It’s different for each company, and starts with “mc” and a long code.' },
  { says: 'It signs in, but a page says it may not read', means: 'A box isn’t ticked. Tick it in the package, save, and wait up to five minutes.' },
  { says: 'It works in one business unit only', means: 'Turn on Enable Integration for the other one on the Access tab, and give its MID when you add it here.' },
];

const DOCS = 'https://developer.salesforce.com/docs/marketing/marketing-cloud/guide';
export const LINKS = [
  { label: 'Create a package', url: `${DOCS}/install-packages.html` },
  { label: 'What each box allows', url: `${DOCS}/data-access-permissions.html` },
  { label: 'Change a secret', url: `${DOCS}/rotate-oauth2-secret.html` },
];

const words = (p: Permission) => `${p.group} > ${p.name}: ${p.ways.join(', ')}`;

/** A message for the person who has the admin rights. */
export const forAdmin = (needs: readonly Need[]): string => `Hello,

Could you create an API access in Marketing Cloud Engagement for me? It takes about five minutes.

1. Setup > Apps > Installed Packages > New. Name: OreiOne.
2. Add Component > API Integration > Server-to-Server.
3. Tick only these boxes, then save:
${permissions(needs).map((p) => `   - ${words(p)}`).join('\n')}
4. Copy the client secret before you click Finish: it's shown only once.
5. If I need more than one business unit, open the Access tab and turn on "Enable Integration" for each.

Please send me the Client ID, the Authentication Base URI and the MID of each business unit, and the client secret separately, through a password manager.
${needs.includes('change') ? '\nWrite, Activate and Execute let me save and publish journeys, change queries, run an automation and clear a data extension. If you prefer, tick only Read for now.\n' : '\nWith only Read ticked, this access can’t change or send anything.\n'}
Thank you`;

/** A first request for Postman, a script or another tool, without anybody's values in it. */
export const FIRST_REQUEST = `# 1. Ask for a token. It works for 20 minutes: use it again instead of asking each time.
curl -X POST "https://YOUR_SUBDOMAIN.auth.marketingcloudapis.com/v2/token" \\
  -H "Content-Type: application/json" \\
  -d '{"grant_type":"client_credentials","client_id":"YOUR_CLIENT_ID","client_secret":"YOUR_SECRET","account_id":"YOUR_MID"}'

# 2. Use it: this lists the first journeys.
curl "https://YOUR_SUBDOMAIN.rest.marketingcloudapis.com/interaction/v1/interactions?$page=1&$pageSize=5" \\
  -H "Authorization: Bearer THE_TOKEN"
`;
