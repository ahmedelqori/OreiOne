// Reading a journey from an account with all it points at: its versions, events, messages
// and data extensions, and the Salesforce objects it writes to. What can't be read is kept
// in words, so the checks can say what they didn't look at.

import type { Backend } from './backend';
import { each, request } from './direct';
import { addEvent, addExtension, emptyWorld, eventOf, extensionOf, readAsset, readColumn, readEvent, readJourneyModel, refsIn, testsOf, type Extension, type Field, type Journey, type SalesObject, type Version, type World } from './journey-model';
import { list, obj, text, type Raw } from './marketing';
import { filledBySalesforce } from './mc-rows';
import { errorText, isSfError, type Org } from './types';

export interface Loaded {
  journey: Journey;
  world: World;
}
type Say = (words: string) => void;
const AT_ONCE = 5;

export const readTable = (raw: Raw, rows: number | null = null): Extension => ({ id: text(raw.ObjectID), key: text(raw.CustomerKey), name: text(raw.Name), columns: list(raw.fields).map(readColumn), rows });
const peopleIn = (raw: Raw): number | null => {
  const n = obj(raw.stats).currentPopulation;
  return typeof n === 'number' ? n : null;
};

/** The versions of a journey, newest first, with how many people are in each that isn't over. */
export async function loadVersions(b: Backend, account: string, id: string): Promise<Version[]> {
  const all = (await b.marketingVersions(account, id)).map((v): Version => ({ id: text(v.id), version: Number(v.version) || 0, status: text(v.status), people: /^(draft|deleted)$/i.test(text(v.status)) ? 0 : null }));
  await each(all.filter((v) => v.people === null && !/^stopped$/i.test(v.status)), AT_ONCE, async (v) => {
    v.people = await b.marketingJourney(account, id, v.version).then(peopleIn, () => null);
  });
  return all.sort((x, y) => y.version - x.version);
}

/** A journey, and everything the checks want to know about what it uses. */
export async function loadJourney(b: Backend, account: string, id: string, version: number | null, say: Say = () => {}): Promise<Loaded> {
  say('Reading the journey');
  const raw = await b.marketingJourney(account, id, version);
  const journey = readJourneyModel(raw, 'account');
  if (version !== null && journey.version !== version) throw { kind: 'command', name: null, message: `Marketing Cloud gave version ${journey.version} instead of ${version}. Read the journeys again.` };
  return { journey, world: await loadWorld(b, account, journey, say) };
}

export async function loadWorld(b: Backend, account: string, j: Journey, say: Say = () => {}): Promise<World> {
  const w = emptyWorld();
  /** Reads some things of one kind. When one isn't allowed, the rest isn't asked for either. */
  const all = async <T,>(what: string, items: T[], read: (x: T) => Promise<void>) => {
    let failed = 0;
    let why = '';
    let stop = false;
    let done = 0;
    await each(items, AT_ONCE, async (x) => {
      say(`Reading ${what}: ${++done} of ${items.length}`);
      try {
        await read(x);
      } catch (e) {
        failed++;
        why ||= errorText(e);
        if (isSfError(e) && /may not read|refused to show/i.test(e.message)) stop = true;
      }
    }, () => stop);
    if (failed) w.unread.push(`${stop ? `The ${what}` : `${failed} of ${items.length} ${what}`} couldn’t be read. ${why}`);
  };

  await all('versions', [0], async () => {
    w.versions = await loadVersions(b, account, j.id);
  });

  const keys = new Set([j.entry?.event || j.entry?.eventId || '', ...j.steps.map((s) => s.reply?.event ?? '')]);
  const conditions = [j.entry?.filter ?? null, ...j.exits.map((x) => x.when), ...j.goals.map((x) => x.when), ...j.steps.flatMap((s) => s.ways.map((x) => x.when))].flatMap(testsOf);
  const refs = j.steps.flatMap((s) => [...s.sets.map((f) => f.value), s.message?.to ?? '', ...s.writes.flatMap((x) => x.fields.map((f) => f.value))]).flatMap(refsIn);
  for (const e of [...conditions.map((t) => t.event), ...refs.filter((r) => r.from === 'event').map((r) => r.of)]) keys.add(e);
  await all('events', [...keys].filter(Boolean), async (key) => {
    const e = await b.marketingEvent(account, key);
    if (e) addEvent(w, readEvent(e));
    else w.events.set(key.toLowerCase(), null);
  });

  await all('messages', [...new Set(j.steps.map((s) => s.message?.asset ?? ''))].filter((x) => /^\d+$/.test(x)), async (id) => {
    const a = await b.marketingMessage(account, id);
    w.assets.set(id, a && readAsset(a, id));
  });

  const entry = eventOf(w, j.entry?.event ?? '') ?? eventOf(w, j.entry?.eventId ?? '');
  const ids = new Set([entry?.extension ?? '', ...j.steps.flatMap((s) => s.sets.map((f) => f.extension)), ...refs.filter((r) => r.from === 'event').map((r) => eventOf(w, r.of)?.extension ?? ''), ...conditions.map((t) => (t.event ? (eventOf(w, t.event)?.extension ?? '') : ''))]);
  await all('data extensions', [...ids].filter(Boolean), async (id) => {
    const x = await b.marketingTable(account, false, id);
    if (x) addExtension(w, readTable(x));
    else w.extensions.set(id.toLowerCase(), null);
  });
  // The name in a condition can also be a group's. Not finding it by name proves nothing.
  const names = new Set([...conditions.map((t) => t.set), ...refs.filter((r) => r.from === 'data').map((r) => r.of)]);
  await all('data extensions by name', [...names].filter((n) => n && !extensionOf(w, n)), async (name) => {
    const x = await b.marketingTable(account, true, name);
    if (x) addExtension(w, readTable(x));
  });
  const table = entry && extensionOf(w, entry.extension);
  if (table?.key)
    await all('entry rows', [table], async (x) => {
      const count = (await b.marketingRows(account, x.key, 1, 1, null)).count;
      x.rows = typeof count === 'number' ? count : null;
    });
  return w;
}

/** The Salesforce objects a journey writes to, with the values each record type allows. Only reads. */
export async function loadOrg(org: Org, j: Journey, w: World): Promise<World> {
  const objects = new Map<string, SalesObject | null>();
  const unread: string[] = [];
  const names = [...new Set(j.steps.flatMap((s) => s.writes.map((x) => x.object)))].filter((n) => /^\w+$/.test(n));
  const wanted = new Set(j.steps.flatMap((s) => s.writes.flatMap((x) => x.fields.map((f) => f.field.toLowerCase()))));
  await each(names, 3, async (name) => {
    try {
      const d = obj(await request(org, 'GET', `sobjects/${name}/describe`));
      const fields = list(d.fields).map((f): Field => ({
        name: text(f.name), label: text(f.label), type: text(f.type), length: Number(f.length) || 0,
        required: f.nillable === false && f.defaultedOnCreate !== true && f.createable === true && text(f.type) !== 'boolean' && !filledBySalesforce(f),
        createable: f.createable === true, updateable: f.updateable === true, restricted: f.restrictedPicklist === true,
        values: list(f.picklistValues).filter((v) => v.active !== false).map((v) => (typeof v.value === 'string' ? v.value : '')),
      }));
      const picks = fields.filter((f) => /picklist/.test(f.type) && wanted.has(f.name.toLowerCase()));
      const types = list(d.recordTypeInfos).filter((t) => t.available !== false || t.master === true);
      const recordTypes: SalesObject['recordTypes'] = [];
      await each(types, 3, async (t) => {
        const id = text(t.recordTypeId);
        const one = { id, name: text(t.developerName), label: text(t.name), master: t.master === true, values: {} as Record<string, string[]> };
        recordTypes.push(one);
        if (!picks.length || !id) return;
        try {
          const all = obj(obj(await request(org, 'GET', `ui-api/object-info/${name}/picklist-values/${id}`)).picklistFieldValues);
          for (const f of picks) if (all[f.name]) one.values[f.name] = list(obj(all[f.name]).values).map((v) => (typeof v.value === 'string' ? v.value : ''));
        } catch (e) {
          unread.push(`The values the record type ${one.label} of ${name} allows couldn’t be read. ${errorText(e)}`);
        }
      });
      objects.set(name.toLowerCase(), { name: text(d.name) || name, fields, recordTypes });
    } catch (e) {
      if (isSfError(e) && (e.name === 'NOT_FOUND' || e.name === 'HTTP_404')) objects.set(name.toLowerCase(), null);
      else unread.push(`${name} couldn’t be read in Salesforce. ${errorText(e)}`);
    }
  });
  return { ...w, org: { name: org.alias ?? org.username, objects }, unread: [...w.unread, ...unread] };
}

/** How many people may be waiting for an answer in this version now: their newest step is a message that waits, or the wait. */
export function waitingNow(events: { contact: string; step: string; at: string | null }[], j: Journey): number {
  const names = new Set(j.steps.flatMap((s) => (s.reply ? [s.name, ...s.from.map((f) => j.byKey.get(f.step)!.name)] : [])));
  const newest = new Map<string, { step: string; at: string | null }>();
  for (const e of events) if ((newest.get(e.contact)?.at ?? '') < (e.at ?? '')) newest.set(e.contact, e);
  return [...newest.values()].filter((e) => names.has(e.step)).length;
}
