// Marketing Cloud Next's content for the Library of the Marketing Code page: the emails, templates,
// blocks and messages of an org's workspaces, as the same items Engagement's content becomes.
// Reading is lib/cms-load.ts's. Only what the texts say is code here: colors and layout aren't.

import { contentChannel, TYPES_SOQL } from './channels-next';
import { decoded, EMAIL, FRAGMENT, htmlSource, KINDS, keysIn, mapTexts, readable, SMS, sourcesOf, TEMPLATE, type Body, type Doc, type Item as Content } from './cms';
import { loadList, loadTexts } from './cms-load';
import { messageTexts, type Item, type ItemKind, type Part } from './code-library';
import { queryAll } from './direct';
import type { Org } from './types';

/** What this content is in the Library. Null: it isn't code, like a picture or a form. */
export function kindHere(type: string): ItemKind | null {
  const known = ({ [EMAIL]: 'email', [TEMPLATE]: 'template', [FRAGMENT]: 'block', [SMS]: 'sms' } as Record<string, ItemKind>)[type];
  if (known) return known;
  if (KINDS[type]) return null;
  // Salesforce doesn't say what it calls WhatsApp messages: the name tells.
  const channel = contentChannel(type);
  return channel === 'whatsapp' || channel === 'push' ? channel : channel === 'rcs' || channel === 'inapp' ? 'message' : null;
}

const text = (v: unknown) => (typeof v === 'string' ? v : '');

/** Each merge field the content explains, one a line, so a data graph's field can be found. */
function mergeFields(body: Body): string {
  const all = Array.isArray(body['lightning:expressions']) ? (body['lightning:expressions'] as { sfdcExpressionKey?: string; default?: unknown; attributes?: { value?: unknown; expressionGroups?: { resource?: unknown }[] } }[]) : [];
  return all
    .map((e) => {
      const value = text(e.attributes?.value) ? decoded(text(e.attributes?.value)) : (e.attributes?.expressionGroups ?? []).map((g) => text(g.resource)).filter(Boolean).join(' ');
      return `${text(e.sfdcExpressionKey)} = ${value || 'nothing'}${text(e.default) ? `, or else “${text(e.default)}”` : ''}`;
    })
    .join('\n');
}

/** The editor of a block writes @ and = as &#64; and &#61;. Code reads as code again, the text around it stays. */
const CODE = /%%\[[\s\S]*?\]%%|%%=[\s\S]*?=%%|\{\{[\s\S]*?\}\}/g;

/** What each block says, in its order. A block has more texts than its writer's: `readable` knows which are. */
function blockTexts(block: unknown): string {
  const out: string[] = [];
  mapTexts(block, (s, path) => {
    if (s.trim() && readable(path)) out.push(s.replace(CODE, decoded));
    return s;
  });
  return out.join('\n');
}

export function partsOf(kind: ItemKind, body: Body): Part[] {
  const html = htmlSource(body);
  const main: Part[] =
    kind === 'sms'
      ? [{ name: 'Message', text: text(body.messageContent) }]
      : kind === 'email' || kind === 'template' || kind === 'block'
        ? [{ name: 'Subject line', text: text(body.subjectLine) }, { name: 'Preheader', text: text(body.preheader) }, html ? { name: 'HTML', text: html } : { name: 'Blocks', text: blockTexts(body['sfdc_cms:block']) }]
        : messageTexts(Object.fromEntries(Object.entries(body).filter(([k]) => !/^(lightning|sfdc_cms):/.test(k))));
  // The HTML first: it's what people look for.
  const order = (p: Part) => (p.name === 'HTML' || p.name === 'Blocks' ? 0 : 1);
  return [...main.sort((a, b) => order(a) - order(b)), { name: 'Merge fields', text: mergeFields(body) }].filter((p) => p.text.trim());
}

export function nextItem(c: Content, doc: Doc | null): Item | null {
  const kind = kindHere(c.type);
  if (!kind) return null;
  const from = doc && sourcesOf(doc.body);
  return {
    // Every language is a content of its own, with the same key.
    id: c.id, key: c.primary ? c.key : `${c.key} ${c.language}`, name: c.name, kind, cloud: 'next',
    folder: c.primary ? c.space.name : `${c.space.name}, ${c.language}`,
    modified: c.modified || null,
    parts: doc ? partsOf(kind, doc.body) : [],
    uses: doc ? keysIn(doc.body).filter((k) => k !== c.key) : [],
    data: from ? [...from.graphs.map((g) => `data graph ${g}`), ...from.apex.map((a) => `Apex class ${a}`)] : [],
  };
}

export interface NextContent {
  items: Item[];
  /** Why some couldn't be read, each reason once, and how many. */
  unread: { why: string; count: number }[];
}
/** Everything with code in the workspaces this person is a member of. One request each. */
export async function readNext(org: Org, tell: (done: number, of: number) => void, stop: () => boolean): Promise<NextContent> {
  const messages = (await queryAll(org, TYPES_SOQL)).map((r) => String(r.t)).filter((t) => !KINDS[t] && kindHere(t));
  const list = (await loadList(org, messages)).items.filter((i) => kindHere(i.type));
  tell(0, list.length);
  const { docs, unread } = await loadTexts(org, list, (_, done) => tell(done, list.length), stop);
  const why = new Map<string, number>();
  for (const w of unread.values()) why.set(w, (why.get(w) ?? 0) + 1);
  return { items: list.flatMap((i) => (docs.has(i.id) ? (nextItem(i, docs.get(i.id)!) ?? []) : [])), unread: [...why].map(([w, count]) => ({ why: w, count })) };
}
