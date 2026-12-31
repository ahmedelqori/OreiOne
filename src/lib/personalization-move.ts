// From Marketing Cloud Personalization (Interaction Studio) to Salesforce Personalization: what each thing
// becomes, how sure that is, and in which order to do it. Salesforce publishes no complete list, so each line
// says whether the documentation names the equivalent, or it's a reading of what both products do.

import { esc, htmlPage, htmlTable } from './document';
import type { StockCampaign } from './interaction-studio';
import type { Look } from './personalization';
import type { Sitemap } from './sitemap-read';
import type { Move } from './sitemap-move';

export type Sure = 'documented' | 'reading' | 'none' | 'unsure';
export const SURE: Record<Sure, { label: string; tone: 'green' | 'slate' | 'red' | 'amber'; means: string }> = {
  documented: { label: 'Documented', tone: 'green', means: 'Salesforce’s documentation describes both, and they do the same.' },
  reading: { label: 'Our reading', tone: 'slate', means: 'Both products have it, and they work differently. No document says one replaces the other.' },
  unsure: { label: 'Ask Salesforce', tone: 'amber', means: 'It may exist in another form. Get an answer before you plan with it.' },
  none: { label: 'No equivalent found', tone: 'red', means: 'Nothing in the documentation does this.' },
};
export interface Becomes {
  from: string;
  to: string;
  sure: Sure;
  hand: string;
}
export const EQUIVALENTS: Becomes[] = [
  { from: 'Sitemap', to: 'Sitemap of the Data Cloud web SDK, on a website connector', sure: 'documented', hand: 'The same shape, with other events. Write it again from the old one, and declare each event and field in the connector’s schema.' },
  { from: 'Content zone', to: 'Content zone in the new sitemap', sure: 'documented', hand: 'Keep the names. What shows there comes from a personalization point.' },
  { from: 'Web campaign', to: 'Personalization point, its decisions, and a web experience', sure: 'reading', hand: 'One point per place on the page. Build it again.' },
  { from: 'Experiences of a campaign, first match wins', to: 'Decisions of a point, by priority', sure: 'reading', hand: 'At most 25 decisions per point, 50 conditions each.' },
  { from: 'A/B test campaign', to: 'Experiment on a point', sure: 'reading', hand: 'One experiment per point. It needs a main metric, and can’t be changed once started. People are drawn again.' },
  { from: 'Campaign rules', to: 'Targeting rules of a decision', sure: 'reading', hand: 'Write them again on the profile data graph. A rule on what isn’t in the graph can’t be written.' },
  { from: 'Web template, Handlebars and client code', to: 'Content schema and experience template', sure: 'reading', hand: 'The Handlebars can be a start. The apply, reset and control functions have other names and moments.' },
  { from: 'Server code of a template', to: '–', sure: 'none', hand: 'Move what it works out to a calculated insight, a data transform or the schema.' },
  { from: 'Einstein recipe', to: 'Recommender', sure: 'reading', hand: 'Not one to one: an org has at most ten recommenders. Group your recipes by what they’re for. Each trains again from nothing.' },
  { from: 'Einstein Decisions, promotions', to: 'Recommender of offers, with an objective', sure: 'unsure', hand: 'Ask how eligibility and caps of promotions are done.' },
  { from: 'Catalog', to: 'Data model objects and an item data graph', sure: 'reading', hand: 'Load it from its source, not from page views. Keep the same item IDs, or past behavior can’t be matched.' },
  { from: 'User attributes', to: 'Profile events, mapped to data model objects', sure: 'documented', hand: 'Add your own fields to the schema first.' },
  { from: 'Identities', to: 'Party identification and identity resolution rules', sure: 'reading', hand: 'Merging is done by rulesets in Data Cloud, not when the event arrives.' },
  { from: 'Segment', to: 'Data Cloud segment, or a targeting rule', sure: 'reading', hand: 'For what has to be known during the visit, use a rule on a real-time data graph: most segments are worked out on a schedule.' },
  { from: 'Goal', to: 'Engagement signal and metric', sure: 'reading', hand: 'Make them before the experiments: these need a main metric.' },
  { from: 'Server-side campaign', to: 'Decisioning API, or a flow or Apex action', sure: 'reading', hand: 'Another address, sign-in and answer: whoever calls it has to change their code.' },
  { from: 'Open-time email campaign', to: '–', sure: 'none', hand: 'Batch personalization fills an email when it’s sent, not when it’s opened.' },
  { from: 'Triggered campaign, journey trigger', to: 'Flow started by a segment or an event', sure: 'unsure', hand: 'Go through each trigger, for example a dropped basket.' },
  { from: 'Mobile campaign', to: 'Mobile experience, with the Engagement Mobile SDK', sure: 'documented', hand: 'Needs a new version of the app.' },
  { from: 'Survey', to: '–', sure: 'none', hand: 'Choose another tool.' },
  { from: 'Gear', to: '–', sure: 'none', hand: 'Look at each one. Flicker defense and counting views and clicks are part of the new SDK.' },
  { from: 'Dataset', to: 'Data space', sure: 'reading', hand: 'A point belongs to one data space.' },
  { from: 'Results of campaigns', to: '–', sure: 'none', hand: 'They stay behind. Save what you need while you still have access.' },
  { from: 'Past behavior of visitors', to: 'Data Cloud, through its connector for Marketing Cloud Personalization', sure: 'unsure', hand: 'Salesforce has a connector and ready mappings. Ask what they bring of the past, and whether recommenders can learn from it.' },
];

export interface Step {
  title: string;
  why: string;
}
export const STEPS: Step[] = [
  { title: 'Take stock, and choose what moves', why: 'Leave behind what nobody sees or clicks. Save the results of what you turn off.' },
  { title: 'Agree on consent, data space and IDs', why: 'Everything after leans on them. Cookies start again, so known visitors are new until they sign in.' },
  { title: 'Set up the website connector: schema, then sitemap', why: 'The schema only grows: fields can’t be taken away. Try it on a test site.' },
  { title: 'Run both side by side', why: 'Recommenders and segments need weeks of behavior. Compare the counts of both each day.' },
  { title: 'Load the catalog, map the events, set up identity resolution', why: 'Check that item IDs in events and catalog are the same.' },
  { title: 'Build the data graphs', why: 'A real-time one for the profile, one for the items. Rules and recommenders only see what’s in them.' },
  { title: 'Make engagement signals, objectives and recommenders', why: 'A recommender works after its first training, which can take a day.' },
  { title: 'Make schemas, points, decisions and templates', why: 'Start with the campaigns that bring the most.' },
  { title: 'Switch page by page', why: 'Turn the old campaign off when the new one goes on: two on one place fight over it. Keep a group that sees neither.' },
  { title: 'Turn the old one off', why: 'Take its beacon off the site, and save its results first.' },
];

export const PLAN_COLUMNS = ['Part', 'From', 'Becomes', 'How sure', 'What to do', 'Line'];
type Cells = (string | number)[];
/** Everything known, a row each. */
export function planRows(map: Sitemap | null, move: Move | null, campaigns: StockCampaign[] | null, note: (c: StockCampaign) => string): Cells[] {
  const line = (at: number) => (map ? map.text.slice(0, at).split('\n').length : '');
  const out: Cells[] = STEPS.map((s, i) => ['Order', `${i + 1}. ${s.title}`, '', '', s.why, '']);
  for (const e of EQUIVALENTS) out.push(['What it becomes', e.from, e.to, SURE[e.sure].label, e.hand, '']);
  if (map) {
    for (const p of map.pages) out.push(['Your page types', p.name || '(no name)', 'Page type', SURE.documented.label, '', line(p.from)]);
    for (const z of [...map.zones, ...map.pages.flatMap((p) => p.zones)]) out.push(['Your content zones', z.name || '(no name)', 'Content zone, and a point for what shows there', SURE.documented.label, z.selector ?? 'No selector', line(z.from)]);
  }
  for (const f of move?.fields ?? []) out.push(['Events and fields', `${f.event}.${f.field}`, f.known === 'yes' ? 'In the recommended schema' : f.known === 'add' ? 'Add it to the schema' : 'Check', '', f.note, f.lines.join(', ')]);
  for (const m of move?.marks ?? []) out.push(['To check in the new sitemap', '', '', '', m.what, m.line]);
  for (const c of campaigns ?? []) out.push(['Your campaigns', c.name, /^disabled$/i.test(c.state) ? 'Leave behind' : /email/i.test(c.type) ? 'See the table' : 'Point, decisions and experience', c.state, note(c), '']);
  return out;
}

export function planHtml(name: string, rows: Cells[], looks: Look[] | null, now = new Date()): string {
  const part = (key: string) => rows.filter((r) => r[0] === key);
  const table = (key: string, head: string[], cols: number[]) => {
    const mine = part(key);
    return mine.length ? `<h2>${esc(key)}</h2>${htmlTable(head, mine.map((r) => cols.map((c) => String(r[c]))))}` : '';
  };
  const body = [
    `<h1>${esc(name)}</h1>`,
    `<p class="quiet">${esc(now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }))}</p>`,
    '<h2>In which order</h2>',
    `<ol>${STEPS.map((s) => `<li><strong>${esc(s.title)}.</strong> ${esc(s.why)}</li>`).join('')}</ol>`,
    '<h2>What each thing becomes</h2>',
    `<ul>${Object.values(SURE).map((s) => `<li><strong>${esc(s.label)}:</strong> ${esc(s.means)}</li>`).join('')}</ul>`,
    htmlTable(['From', 'Becomes', 'How sure', 'What to do'], EQUIVALENTS.map((e) => [e.from, e.to, SURE[e.sure].label, e.hand])),
    table('Your campaigns', ['Campaign', 'Becomes', 'State', 'Note'], [1, 2, 3, 4]),
    table('Your page types', ['Page type', 'Line'], [1, 5]),
    table('Your content zones', ['Content zone', 'Selector', 'Line'], [1, 4, 5]),
    table('Events and fields', ['Event and field', 'Schema', 'Note', 'Lines'], [1, 2, 4, 5]),
    table('To check in the new sitemap', ['Line', 'What'], [5, 4]),
    looks?.length ? `<h2>In the new org, needs a look</h2>${htmlTable(['What', 'Finding', 'What to do'], looks.map((l) => [l.name, l.text, l.todo]))}` : '',
  ];
  return htmlPage(name, body.join('\n'));
}
