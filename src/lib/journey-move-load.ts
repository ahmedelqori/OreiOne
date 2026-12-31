// Reading for a move: what's around the journeys in A, and what's there already in B. Only
// reads. What couldn't be read is kept in words, so the plan can say it instead of guessing.

import type { Backend } from './backend';
import { each } from './direct';
import { blocksIn, emptyAround, lookKey, lookupsIn, needsOf, planMove, type Look, type MadeParts, type Needs, type Past, type Pick, type Plan, type Run, type Seen, type Target, type Values } from './journey-move';
import { packageData, readJourneyModel, refsIn, testsOf, type Journey, type Opened } from './journey-model';
import { list, obj, text, type Raw } from './marketing';
import { errorText } from './types';

type Say = (words: string) => void;
const AT_ONCE = 5;
const low = (s: string) => s.toLowerCase();

/** The contact attributes and data extensions a journey's conditions and values name. */
export function namesIn(j: Journey): string[] {
  const conditions = [j.entry?.filter ?? null, ...j.exits.map((x) => x.when), ...j.goals.map((x) => x.when), ...j.steps.flatMap((s) => s.ways.map((x) => x.when))].flatMap(testsOf);
  const refs = refsIn(JSON.stringify(j.raw).replaceAll('\\"', '"')).filter((r) => r.from === 'data' && r.of);
  return [...new Set([...conditions.map((t) => t.set), ...refs.map((r) => r.of)])].filter(Boolean);
}

/** Everything the journeys of an account need. */
export async function loadNeeds(b: Backend, account: string, journeys: Journey[], say: Say = () => {}): Promise<Needs> {
  const a = emptyAround(account);
  const all = async <T,>(what: string, items: T[], read: (x: T) => Promise<void>) => {
    let failed = 0;
    let why = '';
    let done = 0;
    await each(items, AT_ONCE, async (x) => {
      say(`Reading ${what}: ${++done} of ${items.length}`);
      await read(x).catch((e) => {
        failed++;
        why ||= errorText(e);
      });
    });
    if (failed) a.unread.push(`${failed} of ${items.length} ${what} couldn’t be read. ${why}`);
  };
  const table = (raw: Raw | null, asked: string) => {
    a.tables.set(low(asked), raw);
    if (raw) for (const k of [text(raw.ObjectID), text(raw.CustomerKey), text(raw.Name)]) if (k) a.tables.set(low(k), raw);
  };
  const byId = async (id: string) => table((await b.marketingFind(account, 'table', 'id', id))[0] ?? null, id);

  const entries = [...new Set(journeys.map((j) => j.entry?.event || j.entry?.eventId || ''))].filter(Boolean);
  await all('entries', entries, async (key) => {
    const e = await b.marketingEvent(account, key);
    a.events.set(low(key), e);
    if (e) for (const k of [text(e.id), text(e.eventDefinitionKey)]) if (k) a.events.set(low(k), e);
  });
  // The events of waits all look the same, so one is read to copy its columns.
  const answer = journeys.flatMap((j) => j.steps.flatMap((s) => (s.reply?.event ? [s.reply.event] : [])))[0];
  if (answer)
    await all('waits', [answer], async (key) => {
      const de = text((await b.marketingEvent(account, key))?.dataExtensionId);
      if (de) a.answer = (await b.marketingFind(account, 'table', 'id', de))[0] ?? null;
    });
  const tables = new Set([...entries.map((k) => text(a.events.get(low(k))?.dataExtensionId)), ...journeys.flatMap((j) => j.steps.flatMap((s) => s.sets.map((f) => f.extension)))]);
  await all('data extensions', [...tables].filter(Boolean), byId);
  await all('data extensions by name', [...new Set(journeys.flatMap(namesIn))].filter((n) => !a.tables.has(low(n))), async (name) => {
    const hit = (await b.marketingFind(account, 'table', 'name', name))[0];
    if (hit) table(hit, name);
  });

  const messages = new Map<string, { id: string; legacy: boolean }>();
  const profiles = new Map<string, 'sender' | 'classification'>();
  for (const s of journeys.flatMap((j) => j.steps)) {
    if (!s.message) continue;
    const conf = obj(s.raw.configurationArguments);
    const mail = obj(conf.triggeredSend);
    const legacy = s.message.channel === 'email' && !text(conf.assetId);
    if (/^\d+$/.test(s.message.asset)) messages.set(`${legacy ? 'legacy' : 'id'} ${s.message.asset}`, { id: s.message.asset, legacy });
    for (const [field, kind] of [['senderProfileId', 'sender'], ['sendClassificationId', 'classification']] as const) if (text(mail[field]) && !/^0{8}-/.test(text(mail[field]))) profiles.set(text(mail[field]), kind);
  }
  const keep = (raw: Raw, asked: string) => {
    a.assets.set(asked, raw);
    a.assets.set(`id ${text(raw.id)}`, raw);
  };
  await all('messages', [...messages], async ([key, m]) => {
    const raw = m.legacy ? (await b.marketingFind(account, 'message', 'legacy', m.id))[0] : await b.marketingMessage(account, m.id);
    if (raw) keep(raw, key);
  });
  // Blocks can hold blocks. Ten deep is more than anybody makes.
  for (let deep = 0; deep < 10; deep++) {
    const want = new Map([...a.assets.values()].flatMap((raw) => blocksIn(raw)).map((x) => [`${x.by} ${low(x.value)}`, x]));
    const missing = [...want].filter(([key]) => !a.assets.has(key));
    if (!missing.length) break;
    await all('content blocks', missing, async ([key, x]) => {
      a.assets.set(key, null);
      // The name has its folders before it: “Content Builder\Footers\Main”.
      const raw = x.by === 'id' ? await b.marketingMessage(account, x.value) : (await b.marketingFind(account, 'message', x.by, x.by === 'name' ? x.value.split(/\\+/).pop()! : x.value))[0];
      if (raw) keep(raw, key);
    });
  }
  // Code calls a data extension by its name, and some of it by its key. The parent's own ones can't be read from here.
  const coded = [...new Set([...new Set(a.assets.values())].flatMap((raw) => (raw ? lookupsIn(raw) : [])))].filter((n) => !/^ent\./i.test(n) && !a.tables.has(low(n)));
  await all('data extensions in code', coded, async (name) => {
    table((await b.marketingFind(account, 'table', 'name', name))[0] ?? (await b.marketingFind(account, 'table', 'key', name))[0] ?? null, name);
  });
  await all('senders', [...profiles], async ([id, kind]) => {
    a.profiles.set(low(id), (await b.marketingFind(account, kind, 'id', id))[0] ?? null);
  });
  await all('contact attributes', [0], async () => {
    a.sets = await b.marketingSets(account);
  });
  const fed = new Set(entries.map((k) => text(a.tables.get(low(text(a.events.get(low(k))?.dataExtensionId)))?.CustomerKey)).filter(Boolean).map(low));
  if (fed.size)
    await all('queries', [0], async () => {
      const found = (await b.marketingCodeActivities(account, true)).items.filter((q) => fed.has(low(text(q.targetKey))));
      // The list doesn't say whether a query overwrites or adds.
      for (const q of found) a.queries.push({ ...q, ...(await b.marketingQuery(account, text(q.queryDefinitionId))) });
    });
  const automations = [...new Set(entries.map((k) => text(a.events.get(low(k))?.automationId)))].filter((x) => x && !/^0{8}-/.test(x));
  await all('automations', automations, async (id) => {
    a.automations.push(await b.marketingAutomation(account, id));
  });
  return needsOf(journeys, a);
}

/** Everything the journeys of a package need: it's all in the file. */
export function packageNeeds(o: Opened): Needs {
  const a = emptyAround();
  // Read again with what the marks point at in their place, so it looks like one of an account.
  const journeys = packageData(o.doc, 'journeys').map(([id, raw]) => readJourneyModel({ ...raw, id }, 'journey'));
  for (const [id, e] of packageData(o.doc, 'eventDefinitions')) for (const k of [id, text(e.eventDefinitionKey)]) if (k) a.events.set(low(k), { ...e, id });
  for (const kind of ['sharedDataExtensions', 'dataExtensions'])
    for (const [id, x] of packageData(o.doc, kind)) {
      const raw = { ...x, id };
      for (const k of [id, text(x.customerKey), text(x.name)]) if (k) a.tables.set(low(k), raw);
    }
  for (const [id, x] of packageData(o.doc, 'assets')) {
    const raw = { ...x, id };
    for (const k of [`id ${id}`, `key ${low(text(x.customerKey))}`, `name ${low(text(x.name))}`]) a.assets.set(k, raw);
  }
  a.sets = packageData(o.doc, 'attributeSets').map(([id, x]) => ({ id, name: x.name }));
  const answer = journeys.flatMap((j) => j.steps.flatMap((s) => (s.reply ? [text(a.events.get(low(s.reply.event))?.dataExtensionId)] : [])))[0];
  a.answer = a.tables.get(low(answer ?? '')) ?? null;
  const fed = new Set(journeys.map((j) => low(text(a.events.get(low(j.entry?.event ?? ''))?.dataExtensionId))));
  const name = (id: string) => text(a.tables.get(low(id))?.name);
  a.queries = packageData(o.doc, 'queryActivities').filter(([, q]) => fed.has(low(text(q.targetId)))).map(([id, q]) => ({ ...q, id, targetName: name(text(q.targetId)), targetKey: text(a.tables.get(low(text(q.targetId)))?.customerKey) }));
  a.automations = packageData(o.doc, 'automations').map(([id, x]) => ({ ...x, id }));
  return needsOf(journeys, a);
}

const MOST_JOURNEYS = 300;
/** Which journeys of an account listen to an event. The list doesn't always say, then each is opened. */
async function usersOf(b: Backend, account: string, event: string, say: Say): Promise<Raw[]> {
  const all = (await b.marketingJourneys(account, false)).items;
  const out: Raw[] = [];
  let done = 0;
  let unread = all.length > MOST_JOURNEYS;
  await each(all.slice(0, MOST_JOURNEYS), AT_ONCE, async (j) => {
    say(`Looking who listens to the entry: ${++done} of ${all.length}`);
    let of = j;
    if (!Array.isArray(j.triggers))
      try {
        of = await b.marketingJourney(account, text(j.id), null);
      } catch {
        unread = true;
        return;
      }
    if (list(of.triggers).some((x) => low(text(obj(x.metaData).eventDefinitionId)) === low(event))) out.push({ id: j.id, key: j.key, name: j.name, status: j.status });
  });
  return unread ? [...out.map((x) => ({ ...x, unread: true })), ...(out.length ? [] : [{ key: '', name: '', status: 'deleted', unread: true }])] : out;
}

/** Reads what a plan still wants to know about B, and keeps it. */
export async function readLooks(b: Backend, account: string, looks: Look[], seen: Seen, say: Say = () => {}): Promise<void> {
  const want = [...new Map(looks.map((l) => [lookKey(l), l])).values()];
  let done = 0;
  await each(want, AT_ONCE, async (l) => {
    say(`Looking in ${account}: ${++done} of ${want.length}`);
    try {
      let got: Raw[];
      if (l.what === 'sets') got = await b.marketingSets(account);
      else if (l.what === 'numbers') got = await b.marketingNumbers(account);
      else if (l.what === 'users') got = await usersOf(b, account, l.value, say);
      else if (l.what === 'event' && l.by !== 'name') got = [await b.marketingEvent(account, l.value)].filter((x) => x !== null);
      else got = await b.marketingFind(account, l.what, l.by, l.value);
      // The search gives a message without all that's in it, and a journey without its steps.
      if (l.what === 'message' && got.length === 1) got = [(await b.marketingMessage(account, text(got[0].id))) ?? got[0]];
      if (l.what === 'journey' && got.length === 1) got = [await b.marketingJourney(account, text(got[0].id), null)];
      seen.set(lookKey(l), got);
    } catch (e) {
      seen.set(lookKey(l), errorText(e));
    }
  });
}

/** Plans a move, reading in B what the plan asks for until nothing is missing. */
export async function loadPlan(b: Backend, needs: Needs, target: Target, values: Values, picks: Record<string, Pick>, seen: Seen, run: Run, say: Say = () => {}, made: MadeParts = {}, past: Past = {}): Promise<Plan> {
  for (let n = 0; ; n++) {
    const plan = planMove(needs, target, values, seen, picks, run, made, past);
    if (!plan.misses.length) return plan;
    if (n > 12) throw new Error(`Looking in ${target.account} doesn’t come to an end. Compare again.`);
    await readLooks(b, target.account, plan.misses, seen, say);
  }
}

/** The WhatsApp number of an account, when it has exactly one: then nobody has to type it. */
export async function onlyNumber(b: Backend, account: string): Promise<{ channel: string; app: string } | null> {
  const all = await b.marketingNumbers(account).catch(() => []);
  return all.length === 1 && text(all[0].channel) ? { channel: text(all[0].channel), app: text(all[0].app) } : null;
}
