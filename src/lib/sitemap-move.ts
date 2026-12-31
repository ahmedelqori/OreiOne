// Writes a first sitemap for the Data Cloud web SDK from one of Marketing Cloud Personalization
// (Interaction Studio), and lists the events and fields it needs. Only what the documentation of both has in
// common is carried over. All the rest is marked with CHECK and its line in the old sitemap, so nobody takes
// this for finished.

import { lineOf } from './code-check';
import { bodyOf, Code, prop, readSitemap, textOf, type Node, type PageType, type Zone } from './sitemap-read';

export interface Mark {
  line: number;
  what: string;
}
export interface FieldNeed {
  event: string;
  field: string;
  /** Lines of the old sitemap. */
  lines: number[];
  /** Whether the schema that Salesforce offers for the web connector has it. */
  known: 'yes' | 'add' | 'check';
  note: string;
}
export interface Move {
  text: string;
  marks: Mark[];
  fields: FieldNeed[];
}

const S = 'SalesforceInteractions';
/** Parts of the old SDK that the documentation of the new one shows as well. */
const SHARED = new Set(['cashDom', 'listener', 'sendEvent', 'reinit', 'updateConsents', 'ConsentStatus', 'ConsentPurpose', 'CatalogObjectInteractionName', 'CartInteractionName', 'OrderInteractionName']);
const VIEWS: Record<string, string> = { ViewItem: 'ViewCatalogObject', ViewItemDetail: 'ViewCatalogObjectDetail', QuickViewItem: 'QuickViewCatalogObject', Share: 'ShareCatalogObject', Comment: 'CommentCatalogObject', Favorite: 'FavoriteCatalogObject', ViewCategory: 'ViewCatalogObject' };
const PERSON: { re: RegExp; event: string; field: string }[] = [
  { re: /^(e_?mail(_?address)?)$/i, event: 'contactPointEmail', field: 'email' },
  { re: /^((mobile_?|cell_?)?phone(_?number)?|mobile(_?number)?)$/i, event: 'contactPointPhone', field: 'phoneNumber' },
  { re: /^first_?name$/i, event: 'identity', field: 'firstName' },
  { re: /^last_?name$/i, event: 'identity', field: 'lastName' },
];
/** Their place in the event schema: fields each event can't go without. */
const NEEDS: Record<string, string[]> = { contactPointEmail: ['email'], contactPointPhone: ['phoneNumber'], identity: ['isAnonymous'], partyIdentification: ['userId', 'IDName', 'IDType'] };
/** What this writes at the top level of a page type. */
const PAGE_KEYS = new Set(['name', 'isMatch', 'action', 'itemAction', 'interaction', 'catalog', 'order', 'contentZones', 'listeners', 'locale']);

const quote = (x: string) => JSON.stringify(x);
const key = (x: string) => (/^[A-Za-z_$][\w$]*$/.test(x) ? x : quote(x));
const pad = (text: string, by: string) => text.replace(/\n/g, `\n${by}`);

export function startingSitemap(source: string): Move {
  const { map, code: c } = readSitemap(source);
  const w = map.words;
  const marks: Mark[] = [];
  const fields = new Map<string, FieldNeed>();
  const lineAt = (at: number) => lineOf(source, at);

  const need = (event: string, field: string, at: number, known: FieldNeed['known'], note = '') => {
    const id = `${event}.${field}`;
    const had = fields.get(id);
    if (had) had.lines = [...new Set([...had.lines, lineAt(at)])].sort((a, b) => a - b);
    else fields.set(id, { event, field, lines: [lineAt(at)], known, note });
  };
  const engaged = (at: number) => {
    need('userEngagement', 'interactionName', at, 'add', 'The recommended schema has no event for “something happened”. Add userEngagement to it.');
    return '"userEngagement"';
  };
  /** A line that says what to look at. Its text is for people, and can't end the comment. */
  const check = (at: number, what: string) => {
    const line = lineAt(at);
    if (!marks.some((m) => m.line === line && m.what === what)) marks.push({ line, what });
    return `// CHECK, line ${line} of the old sitemap: ${what.replace(/\s+/g, ' ')}`;
  };

  /** Code as it was, with the names that both have. */
  const port = (from: number, to: number): { text: string; notes: string[] } => {
    const notes: string[] = [];
    const edits: { from: number; to: number; text: string }[] = [];
    for (let i = 0; i < w.length; i++) {
      if (w[i].from < from || w[i].to > to) continue;
      if (w[i].text === 'sendEvent' && w[i + 1]?.text === '(' && w[i - 1]?.text === '.') {
        const args = c.parts(i + 1);
        const end = c.close(i + 1);
        const n = args[0] && end < w.length ? c.value(...args[0]) : null;
        if (n?.t === 'obj' && w[i - 2]) {
          const said = event(n, w[i].from);
          const alone = /^[{};]$/.test(w[i - 3]?.text ?? ';') && /^[;}]$/.test(w[end + 1]?.text ?? ';');
          const calls = said.objects.map((o) => `${S}.sendEvent(${o})`);
          edits.push({ from: w[i - 2].from, to: w[end].to, text: calls.length === 1 ? calls[0] : alone ? calls.join(';\n') : `(${calls.join(', ')})` });
          notes.push(...said.notes);
          i = end;
          continue;
        }
        notes.push(check(w[i].from, 'What this event sends is made elsewhere. Give it an interaction, and user attributes with an eventType.'));
      }
      if (!/^(Evergage|SalesforceInteractions)$/.test(w[i].text) || w[i + 1]?.text !== '.') continue;
      const name = w[i + 2]?.text ?? '';
      if (name === 'sendEvent' && w[i + 3]?.text === '(' && c.parts(i + 3)[0] && c.value(...c.parts(i + 3)[0]).t === 'obj') continue;
      const sub = w[i + 3]?.text === '.' ? w[i + 4]?.text : '';
      if (name === 'ConsentPurpose' && sub === 'Personalization') edits.push({ from: w[i].from, to: w[i + 4].to, text: `${S}.ConsentPurpose.Tracking` });
      else {
        if (w[i].text === 'Evergage') edits.push({ from: w[i].from, to: w[i].to, text: S });
        if (name === 'resolvers' && sub === 'fromSelector') continue;
        const full = [name, sub].filter(Boolean).join('.');
        if (name === 'mcis' || name === 'util' || name === 'ItemAction') notes.push(check(w[i].from, `${full} belongs to Marketing Cloud Personalization. Write what it does yourself.`));
        else if (!SHARED.has(name)) notes.push(check(w[i].from, `${full} isn’t in the pages of the Data Cloud SDK that were read for this. Try it, or write it with cashDom.`));
      }
    }
    for (const i of w.keys()) if (w[i].from >= from && w[i].to <= to && /^(\$|jQuery)$/.test(w[i].text) && !c.has(w[i].text) && /^[(.]$/.test(w[i + 1]?.text ?? '')) (edits.push({ from: w[i].from, to: w[i].to, text: `${S}.cashDom` }), notes.push(check(w[i].from, 'This was jQuery. cashDom does most of what it does, not all.')));
    let text = source.slice(from, to);
    // What's written anew already has its parts in it.
    const whole = edits.filter((e) => !edits.some((x) => x !== e && x.from <= e.from && x.to >= e.to && x.to - x.from > e.to - e.from));
    const margin = (at: number) => /^[ \t]*/.exec(source.slice(source.lastIndexOf('\n', at - 1) + 1))![0];
    for (const e of whole.sort((a, b) => b.from - a.from)) text = text.slice(0, e.from - from) + pad(e.text, margin(e.from)) + text.slice(e.to - from);
    // As far left as the line it starts on.
    const indent = /[ \t]*$/.exec(source.slice(source.lastIndexOf('\n', from) + 1, from).replace(/\S.*$/, ''))?.[0] ?? '';
    return { text: indent ? text.replaceAll(`\n${indent}`, '\n') : text, notes };
  };
  /** A name stays a name: what it stands for is in the same function, or brought along at the end. */
  const portNode = (n: Node) => (n.name ? { text: n.name, notes: [] } : port(n.from, n.to));
  /** The word after the last dot: ViewItem in Evergage.ItemAction.ViewItem. */
  const last = (n: Node | null) => (n?.t === 'str' ? n.value.replace(/\s/g, '') : n ? (textOf(map, n).split('.').pop() ?? '') : '');

  /** The event of a person's details. Each kind is an event of its own. */
  function people(user: Node | null): { notes: string[]; objects: string[] } {
    const notes: string[] = [];
    const kinds = new Map<string, string[]>();
    const put = (event: string, field: string, value: string) => kinds.set(event, [...(kinds.get(event) ?? []), `${field}: ${value}`]);
    const objects: string[] = [];
    if (!user) return { notes, objects };
    if (user.t !== 'obj') return { notes: [check(user.from, 'What’s known of the person is made elsewhere. Send it as an event with its own eventType, like contactPointEmail.')], objects };
    const ids = [...(prop(user, 'id') ? [{ name: 'id', n: prop(user, 'id')! }] : [])];
    const identities = prop(user, 'identities');
    if (identities?.t === 'obj') ids.push(...identities.props.map((p) => ({ name: p.key, n: p.value })));
    else if (identities) notes.push(check(identities.from, 'The identities are made elsewhere. Send each as a partyIdentification.'));
    const attributes = prop(user, 'attributes');
    if (attributes && attributes.t !== 'obj') notes.push(check(attributes.from, 'The attributes are made elsewhere. Send each kind as an event of its own.'));
    const own: string[] = [];
    for (const p of [...(attributes?.t === 'obj' ? attributes.props.map((x) => ({ name: x.key, n: x.value })) : []), ...ids.filter((x) => PERSON.some((y) => y.re.test(x.name)))]) {
      const v = portNode(p.n);
      notes.push(...v.notes);
      const to = PERSON.find((x) => x.re.test(p.name));
      if (to) {
        put(to.event, to.field, v.text);
        need(to.event, to.field, p.n.from, 'yes');
      } else {
        own.push(p.name);
        put('identity', key(p.name), v.text);
        need('identity', p.name, p.n.from, 'add', 'Your own attribute.');
      }
    }
    if (own.length) notes.push(check(attributes!.from, `${own.join(', ')} ${own.length === 1 ? 'isn’t' : 'aren’t'} in the recommended schema. Add ${own.length === 1 ? 'it' : 'them'} to identity, or make an event of your own.`));
    for (const [event, list] of kinds) {
      if (event === 'identity') {
        list.unshift('isAnonymous: 0');
        need('identity', 'isAnonymous', user.from, 'yes');
        notes.push(check(user.from, 'isAnonymous is 0 here, as if the person is known. Make it 1 when they aren’t.'));
      }
      objects.push(`{ user: { attributes: { eventType: ${quote(event)}, ${list.join(', ')} } } }`);
    }
    for (const x of ids.filter((y) => !PERSON.some((z) => z.re.test(y.name)))) {
      const v = portNode(x.n);
      objects.push(`{ user: { attributes: { eventType: "partyIdentification", userId: ${v.text}, IDName: ${quote(x.name)}, IDType: ${quote(x.name)} } } }`);
      notes.push(...v.notes, check(x.n.from, `IDName and IDType of ${x.name} have to be the same as in your other data, so identity resolution can match the person.`));
      for (const f of NEEDS.partyIdentification) need('partyIdentification', f, x.n.from, 'yes');
    }
    return { notes, objects };
  }

  /** One sendEvent of the old sitemap, as one or more of the new. */
  function event(n: Node, at: number): { notes: string[]; objects: string[] } {
    const notes: string[] = [];
    const objects: string[] = [];
    const said = interaction(n, '');
    notes.push(...said.notes);
    if (said.text) objects.push(`{ interaction: ${said.text} }`);
    const who = people(prop(n, 'user'));
    notes.push(...who.notes);
    objects.push(...who.objects);
    if (n.t === 'obj') for (const p of n.props) if (!/^(action|itemAction|interaction|catalog|order|cart|user)$/.test(p.key)) notes.push(check(p.from, `${p.key} is left out. The Data Cloud SDK has its own way, or none, for it.`));
    if (!objects.length) {
      notes.push(check(at, 'There was nothing here that has a place in the new SDK.'));
      objects.push(`{ interaction: { name: "Unnamed", eventType: ${engaged(at)} } }`);
    }
    return { notes, objects };
  }

  const several = (n: Node | null) => (n?.t === 'obj' ? n.props : []);

  /** What happened, from the keys of a page type or of an event. `named` is for a page that doesn't say. */
  function interaction(n: Node, named: string): { text: string; notes: string[] } {
    const notes: string[] = [];
    const use = (x: Node) => {
      const p = portNode(x);
      notes.push(...p.notes);
      return p.text;
    };
    const action = prop(n, 'action');
    const item = prop(n, 'itemAction');
    const catalog = prop(n, 'catalog');
    const order = prop(n, 'order');
    const cart = prop(n, 'cart');
    const now = prop(n, 'interaction');

    if (now) {
      if (now.t !== 'obj') {
        notes.push(check(now.from, 'The interaction is made elsewhere. Give it an eventType if it’s one of your own.'));
        return { text: use(now), notes };
      }
      const known = /CatalogObjectInteractionName|CartInteractionName|OrderInteractionName/.test(prop(now, 'name') ? textOf(map, prop(now, 'name')!) : '');
      const at = prop(now, 'catalogObject');
      const lines = now.props.map((p) => {
        // { lineItem } and lineItem(): the key is in the value.
        const v = use(p.value);
        return v === p.key || p.value.from === p.from ? v : `${key(p.key)}: ${v}`;
      });
      if (!known) lines.push(`eventType: ${engaged(now.from)}`);
      if (at) catalogNeeds(at, prop(at, 'attributes'), prop(at, 'relatedCatalogObjects'), notes);
      if (/CartInteractionName/.test(textOf(map, now))) cartNeeds(now.from);
      if (/OrderInteractionName/.test(textOf(map, now))) orderNeeds(now.from);
      return { text: `{\n  ${lines.map((x) => pad(x, '  ')).join(',\n  ')}\n}`, notes };
    }

    const what = last(item);
    if (what === 'Purchase' || order) {
      const [first, ...more] = several(order);
      for (const m of more) notes.push(check(m.from, `The order also has ${m.key}. One order has all its items in one list: add them to it.`));
      const o = first?.value ?? null;
      if (o?.t !== 'obj') {
        notes.push(check((order ?? item)!.from, 'The order is made elsewhere. It needs an id and lineItems.'));
        orderNeeds((order ?? item)!.from);
        return { text: `{\n  name: ${S}.OrderInteractionName.Purchase,\n  order: { id: "", lineItems: [] }\n}`, notes };
      }
      const id = prop(o, 'orderId') ?? prop(o, '_id');
      if (!id) notes.push(check(o.from, 'The order has no number. It’s required.'));
      const parts = [`id: ${id ? use(id) : '""'}`];
      for (const [from, to] of [['totalValue', 'totalValue'], ['currency', 'currency']]) if (prop(o, from)) parts.push(`${to}: ${use(prop(o, from)!)}`);
      for (const p of several(o)) if (!/^(orderId|_id|totalValue|currency|lineItems)$/.test(p.key)) notes.push(check(p.from, `${p.key} of the order is left out.`));
      const items = prop(o, 'lineItems');
      parts.push(items ? `lineItems: ${lineItems(items, first.key, use, notes)}` : 'lineItems: []');
      if (!items) notes.push(check(o.from, 'The order has no items.'));
      orderNeeds(o.from);
      return { text: `{\n  name: ${S}.OrderInteractionName.Purchase,\n  order: {\n    ${parts.map((x) => pad(x, '    ')).join(',\n    ')}\n  }\n}`, notes };
    }
    if (/^(AddToCart|RemoveFromCart)$/.test(what)) {
      const one = several(prop(cart, 'singleLine'))[0];
      cartNeeds(item!.from);
      if (!one) notes.push(check(item!.from, 'The item isn’t said here. Give lineItem its catalogObjectType, catalogObjectId, price and quantity.'));
      const v = one?.value;
      if (v?.t === 'obj') return { text: `{\n  name: ${S}.CartInteractionName.${what},\n  lineItem: ${lineItem(v, one.key, use, notes)}\n}`, notes };
      if (v) notes.push(check(v.from, 'The item is made elsewhere, in the old form. The new one is { catalogObjectType, catalogObjectId, price, quantity }.'));
      return { text: `{\n  name: ${S}.CartInteractionName.${what},\n  lineItem: ${v ? use(v) : `{ catalogObjectType: "Product", catalogObjectId: "", price: 0, quantity: 1 }`}\n}`, notes };
    }
    const [first, ...more] = several(catalog);
    if (first && (!item || VIEWS[what])) {
      for (const m of more) notes.push(check(m.from, `This page also describes ${m.key}. One interaction has one item: ${m.key} is left out.`));
      if (first.value.t !== 'obj') {
        notes.push(check(first.from, `What’s known of ${first.key} is made elsewhere. It needs a type, an id and attributes.`));
        catalogNeeds(first.value, null, null, notes);
        return { text: `{\n  name: ${S}.CatalogObjectInteractionName.${VIEWS[what] ?? 'ViewCatalogObject'},\n  catalogObject: { type: ${quote(first.key)}, id: "" }\n}`, notes };
      }
      const id = prop(first.value, '_id') ?? prop(first.value, 'id');
      if (!id) notes.push(check(first.from, `${first.key} has no _id here. It’s required.`));
      const related = [...several(prop(first.value, 'relatedCatalogObjects')), ...several(prop(first.value, 'dimensions')), ...several(first.value).filter((p) => p.key === 'categories').map((p) => ({ ...p, key: 'Category' }))];
      const own = several(first.value).filter((p) => !/^(_id|id|dimensions|relatedCatalogObjects|categories)$/.test(p.key));
      if (item && !/^ViewItem(Detail)?$/.test(what) && what !== 'QuickViewItem') notes.push(check(item.from, `${what} became ${VIEWS[what]}, the nearest.`));
      const part = (name: string, list: typeof own) => (list.length ? [`${name}: {\n  ${list.map((p) => pad(`${key(p.key)}: ${use(p.value)}`, '  ')).join(',\n  ')}\n}`] : []);
      const inside = [`type: ${quote(first.key)}`, `id: ${id ? use(id) : '""'}`, ...part('attributes', own), ...part('relatedCatalogObjects', related)];
      catalogNeeds(first.value, own.length ? { ...first.value, t: 'obj', props: own } : null, related.length ? { ...first.value, t: 'obj', props: related } : null, notes);
      return { text: `{\n  name: ${S}.CatalogObjectInteractionName.${VIEWS[what] ?? 'ViewCatalogObject'},\n  catalogObject: {\n    ${inside.map((x) => pad(x, '    ')).join(',\n    ')}\n  }\n}`, notes };
    }
    if (item) notes.push(check(item.from, `${what || 'This item action'} has no documented equivalent. It became an event with a name.`));
    if (cart) notes.push(check(cart.from, 'The cart is left out. Send ReplaceCart with a list of lineItems.'));
    if (!action && !item && !named) return { text: '', notes };
    const at = (action ?? item ?? n).from;
    if (action && action.t !== 'str') notes.push(check(action.from, 'The name is worked out by the code. Keep it to a few fixed values, without personal data.'));
    return { text: `{ name: ${action ? use(action) : quote(what ? what.replace(/(?<=[a-z])(?=[A-Z])/g, ' ') : named)}, eventType: ${engaged(at)} }`, notes };
  }
  function lineItem(n: Node, type: string, use: (x: Node) => string, notes: string[]): string {
    const id = prop(n, '_id') ?? prop(n, 'id') ?? prop(n, 'catalogObjectId');
    if (!id) notes.push(check(n.from, 'This item has no _id. It’s required.'));
    const more = (['price', 'quantity'] as const).flatMap((k) => (prop(n, k) ? [`${k}: ${use(prop(n, k)!)}`] : []));
    if (!prop(n, 'quantity')) notes.push(check(n.from, 'This item has no quantity. The recommended schema requires it.'));
    return `{ ${[`catalogObjectType: ${quote(type)}`, `catalogObjectId: ${id ? use(id) : '""'}`, ...more].join(', ')} }`;
  }
  /** The old one had a list of IDs, one of prices and one of quantities, side by side. */
  function lineItems(n: Node, type: string, use: (x: Node) => string, notes: string[]): string {
    if (n.t === 'arr') return `[${n.items.map((x) => (x.t === 'obj' ? lineItem(x, type, use, notes) : use(x))).join(', ')}]`;
    const id = prop(n, '_id');
    if (!id) {
      notes.push(check(n.from, 'The items are made elsewhere, in the old form. The new one is a list of { catalogObjectType, catalogObjectId, price, quantity }.'));
      return use(n);
    }
    notes.push(check(n.from, 'The old sitemap had lists side by side: IDs, prices, quantities. Here they are put together. Check an order with two items.'));
    const price = prop(n, 'price');
    const count = prop(n, 'quantity');
    if (!count) notes.push(check(n.from, 'The items have no quantity: 1 is written for each.'));
    for (const p of several(n)) if (!/^(_id|price|quantity)$/.test(p.key)) notes.push(check(p.from, `${p.key} of the items is left out.`));
    const list = (x: Node) => `read(${pad(use(x), '  ')})`;
    // “1.234,50” and “1,234.50” are the same price: a point or comma before three digits only groups them.
    const amount = `
  const amount = (x) => {
    if (typeof x === "number") return x;
    const s = String(x).replace(/[^0-9.,]/g, "").replace(/^[.,]+|[.,]+$/g, "");
    return Number((/^0[.,]/.test(s) ? s : s.replace(/[.,](?=\\d{3}(\\D|$))/g, "")).replace(",", "."));
  };`;
    return `() => {
  const read = (x) => (typeof x === "function" ? x() : x) || [];${price ? amount : ''}
  const ids = ${list(id)};${price ? `\n  const prices = ${list(price)};` : ''}${count ? `\n  const quantities = ${list(count)};` : ''}
  return ids.map((id, i) => ({ catalogObjectType: ${quote(type)}, catalogObjectId: id${price ? ', price: amount(prices[i])' : ''}, quantity: ${count ? 'Number(quantities[i])' : '1'} }));
}`;
  }
  function catalogNeeds(at: Node, attributes: Node | null, related: Node | null, notes: string[]) {
    for (const f of ['type', 'id', 'interactionName']) need('catalog', f, at.from, 'yes');
    for (const p of several(attributes)) need('catalog', `attributes.${p.key}`, p.from, 'add', 'Not in the recommended schema. See in a test event under which name it arrives.');
    for (const p of several(related)) need('catalog', `relatedCatalogObjects.${p.key}`, p.from, 'check', 'Not in the recommended schema. Your catalog, loaded another way, can hold it instead.');
    if (several(attributes).length) notes.push(check(at.from, 'These say what the item is. In Data Cloud the catalog usually comes from your shop or a file, not from page views: then only the type and the id are needed here.'));
  }
  function cartNeeds(at: number) {
    need('cart', 'interactionName', at, 'yes');
    for (const f of ['catalogObjectId', 'catalogObjectType', 'quantity', 'price']) need('cartItem', f, at, 'yes');
  }
  function orderNeeds(at: number) {
    for (const f of ['interactionName', 'orderId', 'orderTotalValue', 'orderCurrency']) need('order', f, at, 'yes');
    for (const f of ['catalogObjectId', 'catalogObjectType', 'quantity', 'price']) need('orderItem', f, at, 'yes');
  }

  // --- The pieces -----------------------------------------------------------
  const lines = (notes: string[]) => [...new Set(notes)].map((x) => `${x}\n`).join('');
  const zones = (all: Zone[]) => (all.length ? `contentZones: [\n  ${all.map((z) => `{ name: ${quote(z.name)}${z.selector === null ? '' : `, selector: ${quote(z.selector)}`} }`).join(',\n  ')}\n]` : '');
  const listeners = (n: Node | null) => {
    if (!n) return '';
    const items = n.t === 'arr' ? n.items : [n];
    const all = items.map((x) => {
      const p = portNode(x);
      return `${lines(p.notes)}${p.text}`;
    });
    return `listeners: [\n  ${all.map((x) => pad(x, '  ')).join(',\n  ')}\n]`;
  };
  const left = (n: Node, known: (k: string) => boolean) => (n.t === 'obj' ? n.props.filter((p) => !known(p.key)).map((p) => check(p.from, `${p.key} is left out.`)) : []);
  const pageText = (p: PageType) => {
    const out = [`name: ${quote(p.name || 'unnamed')}`];
    const notes: string[] = [];
    if (!p.name) notes.push(check(p.from, 'This page type has no name that can be read.'));
    notes.push(...left(p.node, (k) => PAGE_KEYS.has(k) || k === 'cart'));
    if (p !== map.fallback) {
      const m = p.isMatch && portNode(p.isMatch);
      if (!m) notes.push(check(p.from, 'This page type had no isMatch, so it never matched. It still doesn’t.'));
      out.push(m ? `${lines(m.notes)}${m.text.startsWith('isMatch') || /^async\s+isMatch/.test(m.text) ? m.text : `isMatch: ${m.text}`}` : 'isMatch: () => false');
    }
    const what = interaction(p.node, p.name || 'page view');
    if (what.text) out.push(`${lines(what.notes)}interaction: ${what.text}`);
    out.push(zones(p.zones), listeners(prop(p.node, 'listeners')));
    return `${lines(notes)}{\n  ${out.filter(Boolean).map((x) => pad(x, '  ')).join(',\n  ')}\n}`;
  };

  const config: string[] = [];
  const shared = map.globals.flatMap((g) => {
    const out: string[] = [];
    const change = prop(g, 'onActionEvent');
    if (change) {
      const p = portNode(change);
      const body = bodyOf(c, change);
      const own: string[] = [];
      const given = w.slice(change.a, change.b).find((x) => x.kind === 'word' && !/^(async|function|onActionEvent)$/.test(x.text))?.text;
      for (let i = body?.a ?? change.a; i < (body?.b ?? change.b); i++) {
        if (w[i - 1]?.text !== '.' || w[i - 2]?.text !== given || !/^(user|action|itemAction|account|flags|source)$/.test(w[i].text)) continue;
        const text = w[i].text;
        if (own.includes(text)) continue;
        own.push(text);
        p.notes.push(check(w[i].from, text === 'user' ? 'This adds what’s known of the person to every event. Here, each kind is an event of its own with an eventType, like contactPointEmail or partyIdentification. Rewrite it.' : text === 'source' ? 'Check that source arrives: the recommended schema has sourceLocale, sourceChannel and sourcePageType.' : `${text} doesn’t exist in the new events.`));
      }
      for (const a of map.attributes.filter((x) => x.from > change.from && x.to < change.to)) {
        const to = PERSON.find((x) => x.re.test(a.name));
        if (to) need(to.event, to.field, a.from, 'yes');
        else if (a.identity) for (const f of NEEDS.partyIdentification) need('partyIdentification', f, a.from, 'yes');
        else need('identity', a.name, a.from, 'add', 'Your own attribute.');
      }
      out.push(`${lines(p.notes)}${/^(async\s+)?onActionEvent\b/.test(p.text) ? p.text : `onActionEvent: ${p.text}`}`);
    }
    out.push(listeners(prop(g, 'listeners')));
    const rest = left(g, (k) => /^(onActionEvent|listeners|contentZones|locale)$/.test(k));
    if (rest.length) out[0] = `${lines(rest)}${out[0] ?? ''}`;
    return out;
  });
  const global = [...shared, zones(map.zones)].filter(Boolean);
  if (global.length) config.push(`global: {\n  ${global.map((x) => pad(x, '  ')).join(',\n  ')}\n}`);
  if (map.fallback) {
    const p = pageText(map.fallback);
    const at = p.indexOf('{\n');
    config.push(`${p.slice(0, at)}pageTypeDefault: ${p.slice(at)}`);
  } else config.push(`${lines([check(map.starts[0]?.from ?? 0, 'There was no pageTypeDefault. This one records pages that no page type matches.')])}pageTypeDefault: {\n  name: "default",\n  interaction: { name: "default", eventType: ${engaged(map.starts[0]?.from ?? 0)} }\n}`);
  const hidden = map.hidden.map((h) => check(h.from, 'These page types are made by code that isn’t followed here. They’re missing below.'));
  config.push(`${lines(hidden)}pageTypes: [\n  ${map.pages.map((p) => pad(pageText(p), '  ')).join(',\n  ')}\n]`);

  // --- Starting -------------------------------------------------------------
  const settings = map.inits[0]?.settings ?? null;
  const at = map.inits[0]?.from ?? 0;
  const init: string[] = [];
  const domain = prop(settings, 'cookieDomain');
  if (domain?.t === 'str') {
    const bare = domain.value.replace(/^\.?www\./, '');
    init.push(`${bare === domain.value ? '' : lines([check(domain.from, 'www is taken off, so all parts of the site see the same person.')])}cookieDomain: ${quote(bare)}`);
  } else if (domain) {
    const p = portNode(domain);
    init.push(`${lines(p.notes)}cookieDomain: ${p.text}`);
  }
  init.push(`${lines([check(at, 'Write the data space of your personalization points, if it isn’t default.')])}personalization: { dataspace: "default" }`);
  const consents = prop(settings, 'consents');
  if (consents) {
    const p = portNode(consents);
    init.push(`${lines([...p.notes, check(consents.from, 'Consent worked this way before. The purpose is now Tracking: check that your consent tool still gives this answer.')])}consents: ${p.text}`);
  } else init.push(`${lines([check(at, 'No consent was given here. This says no for everybody, so nothing is recorded until your consent tool calls updateConsents().')])}consents: [\n  { purpose: ${S}.ConsentPurpose.Tracking, provider: "Your consent tool", status: ${S}.ConsentStatus.OptOut }\n]`);
  for (const f of ['status', 'purpose', 'provider']) need('consentLog', f, at, 'yes');

  const body = `${S}.Personalization.Config.initialize({
  customFlickerDefenseConfig: {
    redisplayTimeoutMilliseconds: 2000,
    renderPersonalizationAfterTimeoutElapsed: false
  }
});

${S}.init({
  ${init.map((x) => pad(x, '  ')).join(',\n  ')}
}).then(() => {
  const sitemapConfig = {
    ${config.map((x) => pad(x, '    ')).join(',\n    ')}
  };
  ${S}.initSitemap(sitemapConfig);
});
`;

  // --- What the old code made beside its settings, and this still uses ------
  const kept: { at: number; text: string }[] = [];
  const have = new Set<string>();
  let look = body;
  for (let round = 0; round < 40; round++) {
    const now = new Code(look);
    const next = [...new Set(now.words.flatMap((x, i, all) => (x.kind === 'word' && c.has(x.text) && !now.has(x.text) && !have.has(x.text) && all[i - 1]?.text !== '.' && !(all[i + 1]?.text === ':' && /^[{,]$/.test(all[i - 1]?.text ?? '')) ? [x.text] : [])))];
    if (!next.length) break;
    look = '';
    for (const name of next) {
      have.add(name);
      const g = c.given(name)!;
      const p = port(w[g.a].from, w[g.b - 1].to);
      const from = w[g.a].from;
      const note = lines([...p.notes, ...(w[g.a].depth > 1 ? [check(from, `${name} was made inside other code. It’s here because something below uses it.`)] : [])]);
      kept.push({ at: from, text: `${note}${w[g.a].text === 'function' && w[g.a + 1]?.text === name ? p.text : `const ${name} = ${p.text};`}` });
      look += `${p.text}\n`;
    }
  }
  kept.sort((a, b) => a.at - b.at);

  marks.sort((a, b) => a.line - b.line);
  const head = `// A first sitemap for the Data Cloud web SDK, written from one of Interaction Studio.
// It isn't finished: ${marks.length} ${marks.length === 1 ? 'thing is' : 'things are'} marked with CHECK. Try it with the sitemap editor of the SDK Launcher
// on a test site before you upload it, and see each event arrive in Data Cloud.

`;
  return { text: `${head}${kept.length ? `${kept.map((k) => k.text).join('\n\n')}\n\n` : ''}${body}`, marks, fields: [...fields.values()].sort((a, b) => a.event.localeCompare(b.event)) };
}
