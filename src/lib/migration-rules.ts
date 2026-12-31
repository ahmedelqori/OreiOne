// What each kind of thing becomes in Marketing Cloud Next, and what to do with each asset: a suggestion with its
// reason, never a decision. Another source adds its kinds and its way to tell whether something is used here.

import { assetKey, dated, type Asset, type AssetKind, type AssetSource } from './assets';
import { assetsOf, choiceOf, linksOut, type Decision, type Migration, type Source } from './migration';
import { fieldKey, forMapping, proposeFamilies } from './migration-forms';
import { engFacts } from './migration-eng-rules';
import { linksOf, useOf, type Metric, type Use } from './pardot';
import { plain } from './pardot-csv';

export interface KindRule {
  one: string;
  many: string;
  /** For things in use. */
  decision: Exclude<Decision, 'merge'>;
  /** What it becomes, as in “A form handler becomes …”. */
  becomes: string;
}

/** In the order the page shows them. */
export const KIND_RULES: Partial<Record<AssetKind, KindRule>> = {
  'form-handler': { one: 'Form handler', many: 'Form handlers', decision: 'move', becomes: 'a form handler in a workspace, with a flow that saves what comes in' },
  form: { one: 'Form', many: 'Forms', decision: 'rebuild', becomes: 'a form made in the content builder, with a flow that saves what comes in' },
  'landing-page': { one: 'Landing page', many: 'Landing pages', decision: 'rebuild', becomes: 'a landing page made in the content builder' },
  'email-template': { one: 'Email', many: 'Emails', decision: 'move', becomes: 'an email in a workspace, with its merge fields and links changed' },
  layout: { one: 'Layout template', many: 'Layout templates', decision: 'rebuild', becomes: 'the brand and a page template' },
  'dynamic-content': { one: 'Dynamic content', many: 'Dynamic content', decision: 'rebuild', becomes: 'conditions inside the email' },
  file: { one: 'File', many: 'Files', decision: 'move', becomes: 'a picture in a workspace, or a document in Salesforce Files with a public link' },
  redirect: { one: 'Tracked link', many: 'Tracked links', decision: 'rebuild', becomes: 'the real address: links in emails are tracked by themselves' },
  list: { one: 'List', many: 'Lists', decision: 'rebuild', becomes: 'a segment, or the members of a campaign' },
  program: { one: 'Program', many: 'Programs', decision: 'rebuild', becomes: 'a flow' },
  'automation-rule': { one: 'Automation rule', many: 'Automation rules', decision: 'rebuild', becomes: 'a flow, or a segment' },
  'segmentation-rule': { one: 'Segmentation rule', many: 'Segmentation rules', decision: 'rebuild', becomes: 'a segment' },
  scoring: { one: 'Scoring category', many: 'Scoring categories', decision: 'leave', becomes: 'nothing: scoring starts again in Marketing Cloud Next' },
  field: { one: 'Field', many: 'Fields', decision: 'move', becomes: 'a field on leads and contacts' },
  campaign: { one: 'Campaign', many: 'Campaigns', decision: 'move', becomes: 'a Salesforce campaign' },
  journey: { one: 'Journey', many: 'Journeys', decision: 'rebuild', becomes: 'a flow' },
  'data-extension': { one: 'Data extension', many: 'Data extensions', decision: 'move', becomes: 'an object in Data Cloud' },
  query: { one: 'Query', many: 'Queries', decision: 'rebuild', becomes: 'a segment, an insight or a transform' },
  filter: { one: 'Filter', many: 'Filters', decision: 'rebuild', becomes: 'a segment' },
  automation: { one: 'Automation', many: 'Automations', decision: 'rebuild', becomes: 'schedules' },
  import: { one: 'Import', many: 'Imports', decision: 'rebuild', becomes: 'a data stream' },
  extract: { one: 'Extract', many: 'Extracts', decision: 'rebuild', becomes: 'an activation' },
  script: { one: 'Script', many: 'Scripts', decision: 'rebuild', becomes: 'a flow, Apex or a transform' },
  'content-block': { one: 'Content block', many: 'Content blocks', decision: 'move', becomes: 'a content block in a workspace' },
  message: { one: 'Message by SMS, push or WhatsApp', many: 'SMS, push and WhatsApp', decision: 'rebuild', becomes: 'a message in a workspace' },
  'cloud-page': { one: 'Cloud page', many: 'Cloud pages', decision: 'rebuild', becomes: 'a landing page with a form' },
  'send-definition': { one: 'Send started by an API', many: 'Sends started by an API', decision: 'rebuild', becomes: 'an on-demand flow' },
  sender: { one: 'Sender or domain', many: 'Senders and domains', decision: 'rebuild', becomes: 'a setting' },
  'email-sent': { one: 'Email already sent', many: 'Emails already sent', decision: 'leave', becomes: 'nothing: only its numbers are worth keeping' },
};
const words = (kind: AssetKind) => kind.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const ruleOf = (kind: AssetKind): KindRule => KIND_RULES[kind] ?? { one: words(kind), many: `${words(kind)}s`, decision: 'open', becomes: 'not known yet' };
export const kindOrder = (a: AssetKind, b: AssetKind) => {
  const at = (k: AssetKind) => { const i = Object.keys(KIND_RULES).indexOf(k); return i < 0 ? 99 : i; };
  return at(a) - at(b);
};

export const SOURCE_NAMES: Record<AssetSource, string> = { pardot: 'Pardot', engagement: 'Marketing Cloud Engagement' };

/** Whether each asset is used, in the way its source can tell. */
export function usesOf(m: Migration, now = Date.now(), eng = engFacts(m, now)): Map<string, { use: Use; why: string }> {
  const out = new Map<string, { use: Use; why: string }>();
  for (const s of m.sources) {
    if (s.source === 'engagement' && eng) {
      for (const [k, v] of eng.seen) out.set(k, v);
      continue;
    }
    const links = linksOf(s);
    const counted = (s.counted ?? {}) as Partial<Record<Metric, { since: string }>>;
    for (const a of s.assets) out.set(assetKey(a), dated(a, useOf(a, { counted }, links, now)));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Suggestions
// ---------------------------------------------------------------------------

export type Reason = 'unused' | 'named' | 'alike' | 'used' | 'needed' | 'unsure' | 'kind';
export const REASONS: Record<Reason, string> = {
  unused: 'No use seen', named: 'The name says test, copy or old', alike: 'The same fields as another', used: 'In use', needed: 'Something that goes over needs it', unsure: 'Its use can’t be seen', kind: 'Nothing has to move',
};
export interface Suggestion {
  key: string;
  decision: Decision;
  into?: string;
  why: string;
  reason: Reason;
}

const SPARE = /\b(tests?|testing|copy|copie|old|ancien(ne)?|do not use|ne pas utiliser|brouillon|draft|tmp|temp|duplicate|doublon|archive[ds]?|obsolete)\b/;
/** The word in a name that says nobody meant to keep it. */
export const spareWord = (name: string): string | null => SPARE.exec(plain(name))?.[0] ?? null;

const DAY = 86_400_000;
export function changed(a: Asset, now: number): string {
  const days = (now - Date.parse(a.updatedAt ?? '')) / DAY;
  if (!(days >= 0)) return '';
  return days < 8 ? 'changed last week' : days < 32 ? 'changed last month' : days < 365 ? `changed ${Math.round(days / 30)} months ago` : `not changed since ${a.updatedAt!.slice(0, 4)}`;
}
const upper = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
/** For the middle of a sentence: a name of capitals stays. */
export const lower = (s: string) => (/^[A-Z][a-z’]/.test(s) ? s.replace(/^./, (c) => c.toLowerCase()) : s);

const crmId = (a: Asset) => a.detail?.more?.find(([l]) => l === 'Salesforce campaign')?.[1] ?? '';

/** One suggestion for each asset nobody decided about. What can't be told gets none. */
export function suggest(m: Migration, now = Date.now(), eng = engFacts(m), uses = usesOf(m, now, eng)): Suggestion[] {
  const out = new Map<string, Suggestion>();
  const assets = assetsOf(m);
  const open = (a: Asset) => choiceOf(m, assetKey(a)).decision === 'open';
  const add = (a: Asset, decision: Decision, reason: Reason, why: string, into?: string) => out.set(assetKey(a), { key: assetKey(a), decision, reason, why: upper(why), ...(into ? { into } : {}) });
  for (const a of assets) {
    if (!open(a)) continue;
    const { use, why } = uses.get(assetKey(a)) ?? { use: 'unknown' as const, why: '' };
    const rule = ruleOf(a.kind);
    const spare = spareWord(a.name);
    const v = eng?.verdicts.get(assetKey(a));
    if (v) {
      if (use === 'dead') add(a, 'leave', 'unused', [why, changed(a, now)].filter(Boolean).join(', '));
      else if (spare && use === 'unknown') add(a, 'leave', 'named', `Its name says “${spare}”. ${why}`);
      else add(a, v.decision, v.decision === 'leave' ? 'kind' : use === 'used' ? 'used' : 'unsure', `${v.why ? `${v.why}. ` : ''}It becomes ${v.becomes}`, v.into);
      continue;
    }
    const facts = [changed(a, now), use === 'used' ? why : ''].filter(Boolean).join(', ');
    if (rule.decision === 'leave') add(a, 'leave', 'kind', `It becomes ${rule.becomes}`);
    else if (use === 'dead') add(a, 'leave', 'unused', [why, spare && `its name says “${spare}”`, changed(a, now)].filter(Boolean).join(', '));
    else if (a.kind === 'campaign' && crmId(a)) add(a, 'leave', 'kind', 'It’s a Salesforce campaign already, so nothing has to move');
    else if (spare && use === 'unknown') add(a, 'leave', 'named', `Its name says “${spare}”${facts ? `, ${facts}` : ''}. ${why}`);
    else if (use === 'used' && rule.decision !== 'open') add(a, rule.decision, 'used', `${facts}${spare ? `, though its name says “${spare}”` : ''}. It becomes ${rule.becomes}`);
  }
  // Forms that collect the same: the busiest stays, the others become a part of it.
  const staying = assets.filter((a) => forMapping(a) && choiceOf(m, assetKey(a)).decision !== 'leave' && out.get(assetKey(a))?.decision !== 'leave');
  for (const group of proposeFamilies(staying)) {
    const [first, ...rest] = group.members;
    if (!rest.length) continue;
    const mine = new Set((first.detail?.fields ?? []).map(fieldKey));
    for (const a of rest) {
      if (!open(a)) continue;
      const own = [...new Set((a.detail?.fields ?? []).map(fieldKey))];
      const shared = own.filter((k) => mine.has(k)).length;
      const twins = group.members.filter((b) => b !== a && b.detail?.fields?.length === a.detail?.fields?.length && b.detail?.fields?.every((f) => own.includes(fieldKey(f)))).length;
      const n = `${own.length} ${own.length === 1 ? 'field' : 'fields'}`;
      add(a, 'merge', 'alike', twins ? `The same ${n} as ${twins} other ${twins === 1 ? ruleOf(a.kind).one.toLowerCase() : ruleOf(a.kind).many.toLowerCase()}` : `${shared} of its ${n} are in “${first.name}” too`, assetKey(first));
    }
  }
  // What the ones that go over can't do without.
  const links = linksOut(assets);
  const going = (k: string) => ['move', 'rebuild', 'merge'].includes(choiceOf(m, k).decision) || ['move', 'rebuild'].includes(out.get(k)?.decision ?? '');
  const by = new Map(assets.map((a) => [assetKey(a), a]));
  for (const a of assets) {
    const k = assetKey(a);
    if (!going(k)) continue;
    for (const need of links.get(k) ?? []) {
      const b = by.get(need)!;
      const has = out.get(need);
      if (open(b) && ruleOf(b.kind).decision !== 'leave' && (!has || (has.decision === 'leave' && has.reason !== 'kind'))) add(b, ruleOf(b.kind).decision, 'needed', `${ruleOf(a.kind).one} “${a.name}” needs it${has ? `. On its own: ${lower(has.why)}` : ''}`);
    }
  }
  return assets.flatMap((a) => out.get(assetKey(a)) ?? []);
}

export interface SuggestionGroup {
  id: string;
  kind: AssetKind;
  decision: Decision;
  reason: Reason;
  items: Suggestion[];
}
/** The same thing to do for the same reason, for one kind: accepted together. */
export function groupSuggestions(list: readonly Suggestion[], m: Migration): SuggestionGroup[] {
  const kinds = new Map(assetsOf(m).map((a) => [assetKey(a), a.kind]));
  const out = new Map<string, SuggestionGroup>();
  for (const s of list) {
    const kind = kinds.get(s.key)!;
    const id = `${kind} ${s.decision} ${s.reason}`;
    const g = out.get(id) ?? { id, kind, decision: s.decision, reason: s.reason, items: [] };
    g.items.push(s);
    out.set(id, g);
  }
  return [...out.values()].sort((a, b) => kindOrder(a.kind, b.kind) || b.items.length - a.items.length);
}

export const sourceFrom = (source: AssetSource, held: Omit<Source, 'source'>): Source => ({ ...held, source });
