import { describe, expect, it } from 'vitest';
import type { Backend } from './backend';
import { blocksIn, compareMessages, compareTables, guidFrom, isRed, isAgain, markOf, needsOf, emptyAround, pointsAt, readTableInfo, reword, strings, valuesFromCells, valuesToCells, walksOf, type Needs, type Past, type Pick, type Plan, type Seen, type Target, type Values } from './journey-move';
import { lookBack, takeBack } from './journey-move-back';
import { loadNeeds, loadPlan, packageNeeds } from './journey-move-load';
import { checkMoved, logText, newJob, pastOf, runMove, stepsOf, type Job } from './journey-move-run';
import { emptyWorld, openFile, readJourneyModel } from './journey-model';
import { obj, text, yesFor, type McAccount, type Raw } from './marketing';
import { emptyUnit, moveCalls, type Unit } from './mock-move';
import { careUnit, HOME, planJourney, planPackage } from './mock-workshop';

const A: McAccount = { name: 'Acme Retail', subdomain: 'mc-acme', mid: 1, changes: true };
const B: McAccount = { name: 'Acme Nordic', subdomain: 'mc-acme', mid: 2, changes: true };
const FILLED: Values = { 'number:100200300400': '400300200100', 'app:700800900': '900800700' };
const WAY = '11111111-2222-4333-8444-000000000001';
const WAY_B = '11111111-2222-4333-8444-0000000000b1';

/** A as an account has it: columns by their ID, and conditions that name the way to their set. */
function start(change: (a: Unit) => void = () => {}) {
  const a = careUnit();
  const j = a.journeys[0];
  const columns = new Map((a.tables[0].fields as Raw[]).map((f) => [f.Name, f.ObjectID]));
  for (const x of j.activities as Raw[]) {
    for (const f of (obj(obj(x.arguments).activityData).updateContactFields as Raw[] | undefined) ?? []) f.field = columns.get(f.field);
    const c = obj(obj(x.configurationArguments).criteria);
    for (const [k, v] of Object.entries(c)) c[k] = String(v).replace(/<Condition Key="Customers/g, `<Condition UiMetaData="{&quot;relationshipIds&quot;:[&quot;${WAY}&quot;]}" Key="Customers`);
  }
  const sets = (rel: string, own: string): Raw[] => [{ id: `${own}-0000-4000-8000-000000000001`, name: 'Contact', full: 'Contact', relationships: [{ id: rel, left: `${own}-0000-4000-8000-000000000001`, right: `${own}-0000-4000-8000-000000000002` }] }, { id: `${own}-0000-4000-8000-000000000002`, name: 'Customers', full: 'Care.Customers', relationships: [] }];
  a.sets = sets(WAY, 'aaaaaaaa');
  change(a);
  const b = emptyUnit({ sets: sets(WAY_B, 'bbbbbbbb') });
  const units = new Map([[A.name, a], [B.name, b]]);
  const calls = moveCalls((n) => units.get(n)!, async (n) => (n === A.name ? A : B));
  const backups: string[] = [];
  const all = { ...calls, marketingActivities: async () => ({ items: [], count: 0 }), journeyBackup: async (folder: string, name: string) => (backups.push(name), `${folder}/${name}.json`) } as unknown as Backend;
  return { a, b, all, backups };
}
const needs = (all: Backend, a: Unit) => loadNeeds(all, A.name, a.journeys.slice(0, 1).map((j) => readJourneyModel(j, 'account')));
let minute = 0;
const RUN = () => ({ id: `run ${++minute}`, now: new Date(Date.UTC(2026, 11, 28, 10, minute)) });
const TARGET: Target = { account: B.name, mid: 2, code: '' };
async function plan(all: Backend, n: Needs, more: { values?: Values; picks?: Record<string, Pick>; target?: Target; seen?: Seen; past?: Past } = {}) {
  const seen: Seen = more.seen ?? new Map();
  return { seen, plan: await loadPlan(all, n, more.target ?? TARGET, { ...FILLED, ...more.values }, more.picks ?? {}, seen, RUN(), undefined, undefined, more.past) };
}
const run = async (b: Backend, n: Needs, p: { plan: Plan; seen: Seen }, job: Job = newJob(), account = B) => runMove({ b, account: account.name, yes: yesFor(account), folder: '/b', needs: n, plan: p.plan, seen: p.seen, tell: () => {}, stop: () => false }, job);
const line = (p: Plan, id: string) => p.lines.find((l) => l.part.id.startsWith(id))!;
const reds = (p: Plan) => [...p.red, ...p.lines.flatMap((l) => l.red)];

describe('moving a journey', () => {
  it('lists everything it needs', async () => {
    const { a, all } = start();
    const n = await needs(all, a);
    const count = (k: string) => n.parts.filter((p) => p.kind === k).length;
    expect([count('journey'), count('entry'), count('table'), count('listener'), count('message'), count('set'), count('number'), count('salesforce'), count('query')]).toEqual([1, 1, 1, 3, 3, 1, 1, 1, 1]);
    expect(n.unread).toEqual([]);
    expect(n.asks.filter((x) => x.need).map((x) => x.key)).toEqual(['number:100200300400', 'app:700800900']);
  });

  it('makes everything in an empty business unit, once, and the journey points at it', async () => {
    const { a, b, all } = start();
    const n = await needs(all, a);
    const p = await plan(all, n);
    expect(reds(p.plan)).toEqual([]);
    expect(isAgain(p.plan)).toBe(false);
    const words = stepsOf(n, p.plan).map((s) => s.words);
    const job = await run(all, n, p);
    expect(job.stopped).toBeNull();
    expect(job.over).toBe(true);
    expect(b.sent).toHaveLength(words.length);
    expect(b.sent.map((s) => s.split(' ')[0]).join(' ')).toBe('table event table event table event table event message message message journey');
    expect(a.sent).toEqual([]);
    // The query is offered and stays off.
    expect(b.queries).toEqual([]);
    const j = b.journeys[0];
    expect([j.status, j.version, j.key]).toEqual(['Draft', 1, 'care-home']);
    const all_ = JSON.stringify(j);
    for (const old of [...a.tables.map((t) => t.ObjectID), ...a.events.map((e) => e.id), 'answers-101', '100200300400', '700800900', WAY]) expect(all_).not.toContain(old);
    expect(all_).toContain(WAY_B);
    // Each wait has an event of its own, the message before it knows it, and its words read from it.
    const acts = j.activities as Raw[];
    const waits = acts.filter((x) => x.type === 'WAITUNTILCHATRESPONSE').map((x) => obj(x.configurationArguments));
    expect(new Set(waits.map((w) => w.eventDefinitionKey)).size).toBe(3);
    for (const [i, w] of waits.entries()) {
      expect(obj(acts.filter((x) => x.type === 'WHATSAPPACTIVITY')[i].configurationArguments).eventDefinitionKey).toBe(w.eventDefinitionKey);
      expect(Object.values(obj(w.criteria)).every((c) => String(c).includes(`Key="Event.${String(w.eventDefinitionKey)}.Keyword"`))).toBe(true);
      expect(b.events.some((e) => e.eventDefinitionKey === w.eventDefinitionKey && e.type === 'WaitUntilChatResponse')).toBe(true);
    }
    // Columns are written by B's own IDs.
    const write = obj(obj(acts.find((x) => x.type === 'UPDATECONTACTDATA')!.arguments).activityData).updateContactFields as Raw[];
    const own = readTableInfo(b.tables[0]);
    expect(write[0].dataExtensionId).toBe(own.id);
    expect(own.columns.find((c) => c.id === write[0].field)?.name).toBe('Stage');
    expect(own.sendBy).toBe('ContactKey');
    const seen = await checkMoved({ ...all, marketingRows: async () => ({ count: 0 }) } as unknown as Backend, { account: B.name, needs: n, plan: p.plan, seen: p.seen }, job, 'care-home');
    expect(seen.odd).toEqual([]);
    expect(seen.rows.length).toBeGreaterThan(20);
    expect(seen.rows.filter((r) => !r.ok)).toEqual([]);
    expect(logText(job, p.plan, A.name)).toContain('Make the journey “Care plan Home” as a draft');
  });

  it('gives an older journey a new draft version, keeps the entry, and adds only what’s missing', async () => {
    const { a, b, all, backups } = start();
    const n = await needs(all, a);
    const past = pastOf(await run(all, n, await plan(all, n)));
    Object.assign(b.journeys[0], { status: 'Published' });
    b.events[0].interactionCount = 1;
    const entry = b.events[0].id;
    // B is behind: a column less, and an older text.
    b.tables[0].fields = (b.tables[0].fields as Raw[]).filter((f) => f.Name !== 'Answer');
    const first = b.assets[0];
    b.assets[0] = JSON.parse(JSON.stringify(first).replace(/Hello \$\{1\}/g, 'Dear ${1}')) as Raw;
    b.sent = [];
    const p = await plan(all, n, { past });
    expect(reds(p.plan)).toEqual([]);
    expect(isAgain(p.plan)).toBe(true);
    expect([line(p.plan, 'journey').pick, line(p.plan, 'entry').pick, line(p.plan, 'table').pick, line(p.plan, 'table').notes]).toEqual(['version', 'use', 'add', ['Not there: Answer']]);
    expect(p.plan.lines.filter((l) => l.part.kind === 'message').map((l) => l.pick)).toEqual(['update', 'use', 'use']);
    const job = await run(all, n, p);
    expect(job.stopped?.why).toBeUndefined();
    expect(b.sent.map((s) => s.split(' ')[0]).join(' ')).toBe('columns table event table event table event update draft');
    expect(b.journeys.map((j) => [j.version, j.status])).toEqual([[1, 'Published'], [2, 'Draft']]);
    expect(b.journeys[0].id).toBe(b.journeys[1].id);
    expect(obj((b.journeys[1].triggers as Raw[])[0].metaData).eventDefinitionId).toBe(entry);
    // Three fresh events again: the old waits keep theirs.
    expect(b.events).toHaveLength(7);
    expect(backups.map((x) => x.slice(0, 14))).toEqual(['Message home_w', 'Care plan Home']);
  });

  it('copies a limit only when each row goes on its own day, and says so otherwise', async () => {
    const limited = (each: string, whole: string, more: Raw = {}) => (x: Unit) => void Object.assign(x.tables[0], { DataRetentionPeriodLength: '6', DataRetentionPeriodUnitOfMeasure: '5', RowBasedRetention: each, DeleteAtEndOfRetentionPeriod: whole, ...more });
    const own = start(limited('true', 'false'));
    const n = await needs(own.all, own.a);
    const p = await plan(own.all, n);
    expect(line(p.plan, 'table').amber).toEqual([]);
    await run(own.all, n, p);
    expect(readTableInfo(own.b.tables[0]).goes).toEqual({ words: 'Each row is deleted after 6 months', keep: { length: 6, unit: 'Months' } });
    // The next time there's nothing to say about it, until somebody changes it there.
    expect(line((await plan(own.all, n)).plan, 'table').state).toBe('same');
    limited('true', 'false', { DataRetentionPeriodLength: '1' })(own.b);
    expect(line((await plan(own.all, n)).plan, 'table').amber).toEqual(['Each row is deleted after 1 month there. Here: each row is deleted after 6 months']);

    for (const [each, whole, more] of [['false', 'false', {}], ['false', 'true', {}], ['true', 'true', {}], ['true', 'false', { RetainUntil: '1/31/2027 12:00:00 AM' }]] as const) {
      const all = start(limited(each, whole, more));
      const m = await needs(all.all, all.a);
      const q = await plan(all.all, m);
      expect(line(q.plan, 'table').amber[0]).toMatch(/^Its rows will be kept for good there\. Here: .* after 6 months\. That isn’t copied/);
      await run(all.all, m, q);
      expect(all.b.tables[0].DataRetentionPeriodLength).toBeUndefined();
    }
  });

  it('looks up what got no answer before anything else, and never makes it twice', async () => {
    for (const how of ['lost', 'lost for good'] as const)
      for (const call of ['table Customers', 'event WaitUntil Chat Response Event', 'message home_checkup EN', 'journey Care plan Home']) {
        const { a, b, all } = start();
        const n = await needs(all, a);
        const p = await plan(all, n);
        let once = true;
        b.before = (c) => (c === call && once ? ((once = false), how) : undefined);
        const job = await run(all, n, p);
        expect(job.stopped?.unsure).toBe(true);
        const sent = b.sent.length;
        // Still not readable: it stays unsure, and nothing is sent.
        const blind = { ...all, marketingFind: async () => Promise.reject(new Error('No connection.')), marketingEvent: async () => Promise.reject(new Error('No connection.')) } as unknown as Backend;
        await run(blind, n, p, job);
        expect(job.stopped?.unsure).toBe(true);
        expect(b.sent).toHaveLength(sent);
        await run(all, n, p, job);
        expect(job.stopped).toBeNull();
        expect([b.tables.length, b.events.length, b.assets.length, b.journeys.length]).toEqual([4, 4, 3, 1]);
        expect(b.sent).toHaveLength(12 + (how === 'lost' ? 0 : 1));
      }
  });

  it('stops at the first refusal, goes on from there, or takes back only its own', async () => {
    const { a, b, all } = start((x) => void x);
    b.tables.push({ ObjectID: 'cccccccc-0000-4000-8000-000000000001', CustomerKey: 'other', Name: 'Other', fields: [] });
    const n = await needs(all, a);
    const p = await plan(all, n);
    b.before = (c) => {
      if (c === 'message home_checkup EN') throw new Error('The template isn’t there.');
    };
    const job = await run(all, n, p);
    expect(job.stopped).toMatchObject({ why: 'The template isn’t there.', unsure: false });
    expect(job.over).toBe(false);
    b.before = undefined;
    const half = structuredClone(b);
    const back = structuredClone(job);
    await takeBack(all, B.name, yesFor(B), back, await lookBack(all, B.name, back), () => {});
    expect(back.done).toEqual([]);
    expect([b.tables.map((t) => t.Name), b.events, b.assets, b.journeys]).toEqual([['Other'], [], [], []]);
    Object.assign(b, half);
    await run(all, n, p, job);
    expect(job.over).toBe(true);
    expect([b.tables.length, b.events.length, b.assets.length, b.journeys.length]).toEqual([5, 4, 3, 1]);
  });

  it('says no to what nobody can undo', async () => {
    const { a, b, all } = start();
    const n = await needs(all, a);
    await run(all, n, await plan(all, n));
    const why = async (more = {}) => reds((await plan(all, n, more)).plan).join(' ');
    expect(await why()).toBe('');
    // Another journey on the same entry.
    b.events[0].interactionCount = 0;
    b.journeys.push({ ...structuredClone(b.journeys[0]), id: 'x', key: 'twin', name: 'Care plan Twin' });
    expect(await why()).toContain('Care plan Twin listens to the same entry there');
    b.journeys.pop();
    // A column of another type.
    const stage = (b.tables[0].fields as Raw[]).find((f) => f.Name === 'Stage')!;
    stage.FieldType = 'Text';
    expect(await why()).toContain('Stage is Number here and Text there');
    stage.FieldType = 'Number';
    // A name that's something else.
    b.assets[1].assetType = { id: 8, name: 'png' };
    expect(await why()).toContain('taken by something else');
    b.assets[1].assetType = { name: 'jsonmessage' };
    // Nothing goes on without the number, or without the attributes.
    expect(await why({ values: { 'number:100200300400': '' } })).toContain('WhatsApp number, by its channel ID');
    b.sets = [];
    expect(await why()).toContain('no attribute set with this name');
    // The journey itself.
    expect(await why({ target: { account: A.name, mid: 1, code: '' } })).toContain('This is the journey itself');
  });

  it('makes one journey for another brand in the same business unit, with the same keys the next time', async () => {
    const { a, all } = start();
    const n = await needs(all, a);
    const target: Target = { account: A.name, mid: 1, code: 'Garden' };
    const values = { 'text:Home': 'Garden', 'text:home_': 'garden_', 'name:entry:customers-entry': 'Everyone in Gardeners', 'name:table:customers': 'Gardeners' };
    const p = await plan(all, n, { target, values });
    expect(reds(p.plan)).toEqual([]);
    const keys = p.plan.lines.filter((l) => l.pick === 'create' && l.part.kind !== 'listener').map((l) => l.key);
    expect(keys.every((k) => /^[0-9a-f-]{36}$/.test(k))).toBe(true);
    expect((await plan(all, n, { target, values })).plan.lines.filter((l) => l.pick === 'create' && l.part.kind !== 'listener').map((l) => l.key)).toEqual(keys);
    await run(all, n, p, newJob(), A);
    expect(a.journeys.map((j) => j.name)).toEqual(['Care plan Home', 'Care plan Garden']);
    expect(text(obj(obj(obj(a.assets[3].views).whatsAppTemplate).meta).options ? 'ok' : '')).toBe('ok');
    expect(a.assets.slice(3).map((x) => x.name)).toEqual(['garden_welcome EN', 'garden_checkup EN', 'garden_anniversary EN']);
    // Without other names it would share the entry, and the journey's name is taken.
    const poor = await plan(all, n, { target: { ...target, code: 'Attic' }, values: { 'text:Hello': 'Dear' } });
    expect(reds(poor.plan)).toEqual(['Its name is taken by the first journey. Give this copy another name under “Values”.']);
    expect(line(poor.plan, 'entry').amber.join(' ')).toContain('would share the entry with the first journey');
    expect(line(poor.plan, 'journey').state).toBe('same');
  });

  it('gives a brand its own message when what’s typed for it is in there, and one with such a block too', async () => {
    const { a, all } = start((x) => {
      x.assets.push(
        { id: 40, customerKey: 'foot', name: 'Foot (EN)', assetType: { id: 197, name: 'htmlblock' }, modifiedDate: 'd', content: 'Hello from the Home team' },
        { id: 41, customerKey: 'plain', name: 'Plain', assetType: { id: 197, name: 'htmlblock' }, modifiedDate: 'd', content: 'Bye' },
      );
      Object.assign(obj(x.assets[2].views), { text: { content: '%%=ContentBlockByName("Content\\Foot (EN)")=%% %%=ContentBlockByKey("plain")=%%' } });
    });
    const before = structuredClone(a.assets);
    const n = await needs(all, a);
    const names = { 'name:entry:customers-entry': 'Attic people', 'name:table:customers': 'Attic people', 'name:journey:care-home': 'Care plan Attic' };
    const of = async (values: Values) => plan(all, n, { target: { account: A.name, mid: 1, code: 'Attic' }, values: { ...names, ...values } });
    const picked = (p: Plan) => Object.fromEntries(p.lines.filter((l) => l.part.kind === 'message' || l.part.kind === 'block').map((l) => [l.part.name, `${l.pick} ${l.name}`]));
    // Only the block has the word. The message that puts it in is the brand's own too, the others are shared.
    const p = await of({ 'text:Home team': 'Attic team' });
    expect(picked(p.plan)).toEqual({ 'Foot (EN)': 'create Foot (EN) Attic', Plain: 'use Plain', 'home_welcome EN': 'use home_welcome EN', 'home_checkup EN': 'use home_checkup EN', 'home_anniversary EN': 'create home_anniversary EN Attic' });
    expect(reds(p.plan)).toEqual([]);
    expect((await run(all, n, p, newJob(), A)).over).toBe(true);
    // The first brand's are as they were, and the new message puts in the new block.
    expect(a.assets.slice(0, before.length)).toEqual(before);
    expect(obj(obj(a.assets.at(-1)!.views).text).content).toBe('%%=ContentBlockByName("Content\\Foot (EN) Attic")=%% %%=ContentBlockByKey("plain")=%%');
    // The next time it's the same one, and a name that's typed is used as it is.
    expect(picked((await of({ 'text:Home team': 'Attic team' })).plan)['home_anniversary EN']).toBe('use home_anniversary EN Attic');
    expect(picked((await of({ 'text:Home team': 'Loft team', 'name:block:foot': 'Loft foot' })).plan)['Foot (EN)']).toBe('use Foot (EN) Attic');
  });

  it('knows its own business unit under another name', async () => {
    const { a, all } = start();
    const n = await needs(all, a);
    const twin = { ...all, marketingFind: (_: string, ...rest: [never, never, never]) => all.marketingFind(A.name, ...rest) } as unknown as Backend;
    const p = (await plan(Object.assign(twin, Object.fromEntries((['marketingSets', 'marketingNumbers', 'marketingEvent', 'marketingMessage', 'marketingJourney', 'marketingJourneys'] as const).map((k) => [k, (_: string, ...rest: unknown[]) => (all[k] as (...x: unknown[]) => unknown)(A.name, ...rest)]))), n, { target: { account: 'Acme Shops', mid: 1, home: true, code: '' }, values: { 'text:Hello': 'Dear' }, picks: Object.fromEntries(n.parts.filter((x) => x.kind === 'message').map((x) => [x.id, 'update'])) })).plan;
    expect(reds(p)).toEqual(['This is the journey itself. Pick another business unit, or say which brand this copy is for.', ...Array(3).fill('This would change the message of the first journey too. Give it another name under “Values”.')]);
  });

  it('updates only what an earlier move of the journey made, and shows what’s different', async () => {
    const { a, b, all } = start();
    const n = await needs(all, a);
    const past = pastOf(await run(all, n, await plan(all, n)));
    expect(Object.keys(past)).toEqual(b.assets.map((x) => text(x.id)));
    b.assets[0] = JSON.parse(JSON.stringify(b.assets[0]).replace(/Hello \$\{1\}/g, 'Dear ${1}')) as Raw;
    const first = async (more = {}) => line((await plan(all, n, more)).plan, 'message');
    // Nobody knows who made it: it stays, and the person sees the difference.
    const strange = await first();
    expect([strange.pick, strange.picks, strange.state]).toEqual(['use', ['use', 'update'], 'different']);
    expect(strange.notes[0]).toMatch(/^Its text is different\. Here: “Hello \$\{1\}.*”\. There: “Dear \$\{1\}.*”$/);
    expect(strange.amber[0]).toContain('no earlier move from this Mac made it');
    expect((await first({ picks: { [strange.part.id]: 'update' } })).pick).toBe('update');
    expect([(await first({ past })).pick, (await first({ past })).amber]).toEqual(['update', []]);
    b.assets[0].modifiedDate = '2027-01-02T10:00:00Z';
    expect((await first({ past })).amber).toEqual(['It was changed there after the last move, and that’s replaced.']);
  });

  it('looks for a typed name first, and never adds all columns to something else', async () => {
    const { a, b, all } = start();
    const n = await needs(all, a);
    b.tables.push({ ObjectID: 'cccccccc-0000-4000-8000-000000000001', CustomerKey: 'customers', Name: 'Old list', fields: [{ Name: 'X', FieldType: 'Text' }] });
    const of = async (values: Values = {}) => line((await plan(all, n, { values })).plan, 'table');
    expect([(await of()).red, (await of()).pick]).toEqual([['Its key is taken by a data extension with other columns.'], 'use']);
    b.tables.push({ ...structuredClone(a.tables[0]), ObjectID: 'cccccccc-0000-4000-8000-000000000002', CustomerKey: 'other', Name: 'People' });
    expect([(await of({ 'name:table:customers': 'People' })).name, (await of({ 'name:table:customers': 'People' })).red]).toEqual(['People', []]);
    // It isn't there, and what has its key is called something else.
    expect((await of({ 'name:table:customers': 'Nobody' })).amber).toContain('“Old list” has its key there, so that one is used and not “Nobody”.');
  });

  it('makes an entry of its own when the one there lets in other people', async () => {
    const only = (country: string) => ({ criteria: `<FilterDefinition><ConditionSet Operator="AND"><Condition Key="Customers.Country" Operator="Equal"><Value><![CDATA[${country}]]></Value></Condition></ConditionSet></FilterDefinition>` });
    const { a, b, all } = start((x) => void Object.assign(x.events[0], { mode: 'Production', arguments: only('Norway') }));
    const n = await needs(all, a);
    await run(all, n, await plan(all, n));
    const entry = async (more = {}) => line((await plan(all, n, more)).plan, 'entry');
    expect([(await entry()).pick, (await entry()).amber]).toEqual(['use', []]);
    Object.assign(b.events[0], { arguments: only('Sweden') });
    const own = await entry();
    expect([own.pick, own.name, own.notes]).toEqual(['create', `${text(b.events[0].name)} (2)`, ['It lets in other people. Here: “Country is Norway”. There: “Country is Sweden”']]);
    const used = await entry({ picks: { [own.part.id]: 'use' } });
    expect([used.pick, used.amber]).toEqual(['use', ['It lets in other people. Here: “Country is Norway”. There: “Country is Sweden”.']]);
    // It's made once, the journey reads from it, and the next move finds it.
    const p = await plan(all, n);
    expect((await run(all, n, p)).over).toBe(true);
    const made = b.events.find((e) => e.name === own.name)!;
    expect(JSON.stringify(b.journeys.at(-1))).toContain(`Event.${text(made.eventDefinitionKey)}.`);
    expect([(await entry()).pick, (await entry()).name, (await entry()).state]).toEqual(['use', own.name, 'same']);
    made.mode = 'Test';
    expect((await entry()).name).toBe(`${text(b.events[0].name)} (3)`);
    // The words of a brand are in the entry's own filter too.
    const brand = await plan(all, n, { target: { ...TARGET, code: 'Oslo' }, values: { 'text:Norway': 'Denmark', 'text:Home': 'Oslo' } });
    await run(all, n, brand);
    expect(JSON.stringify(b.events)).toContain('CDATA[Denmark]');
  });

  it('counts another journey with the same name as another one on the entry', async () => {
    const { a, b, all } = start();
    const n = await needs(all, a);
    await run(all, n, await plan(all, n));
    b.journeys.push({ ...structuredClone(b.journeys[0]), id: 'x', key: 'by-hand' });
    expect(reds((await plan(all, n)).plan).join(' ')).toContain('Care plan Home listens to the same entry there');
  });

  it('lists what code in a message looks up, and asks for SMS codes and the push app', async () => {
    const sms = { key: 'SMS', type: 'SMSSYNC', name: 'Text', outcomes: [], arguments: {}, configurationArguments: { assetId: 50, codeId: 4711, keywordId: 'KEY-A' }, metaData: { store: { messageConfiguration: { selectedCode: { id: 4711, code: '80800' } } } } };
    const push = { key: 'PUSH', type: 'PUSHNOTIFICATIONACTIVITY', name: 'Push', outcomes: [], arguments: {}, configurationArguments: { assetId: 50, applicationId: 'app-1' }, metaData: {} };
    const { a, b, all } = start((x) => {
      (x.journeys[0].activities as Raw[]).push(sms, push);
      x.assets.push({ id: 50, customerKey: 'code', name: 'With code', assetType: { id: 230, name: 'jsonmessage' }, modifiedDate: 'd', views: { sms: { content: '%%[\nSET @p = Lookup("Prices", "Price", "Sku", @sku)\nSET @s = Lookup("ENT.Shops", "City", "Id", 1)\nSET @n = Lookup("Nowhere", "A", "B", 1)\n]%%Hi' } } });
      x.tables.push({ ObjectID: 'cccccccc-0000-4000-8000-00000000000a', CustomerKey: 'prices', Name: 'Prices', fields: [{ ObjectID: 'cccccccc-0000-4000-8000-00000000000b', Name: 'Sku', FieldType: 'Text', MaxLength: '20' }, { ObjectID: 'cccccccc-0000-4000-8000-00000000000c', Name: 'Notes', FieldType: 'Text' }] });
    });
    const n = await needs(all, a);
    expect(n.parts.filter((p) => p.kind === 'table').map((p) => [p.name, p.code])).toEqual([['Customers', undefined], ['Prices', 'only'], ['ENT.Shops', 'only'], ['Nowhere', 'only']]);
    expect(n.asks.filter((x) => x.kind === 'number' && x.need).map((x) => [x.key, x.label]).slice(2)).toEqual([['code:4711', 'SMS code, by its ID'], ['keyword:KEY-A', 'SMS keyword, by its ID'], ['app:app-1', 'Push app, by its application ID']]);
    // Code calls them by their names, so they keep them, whatever words are replaced.
    const p = await plan(all, n, { values: { 'code:4711': '8080', 'keyword:KEY-A': 'KEY-B', 'app:app-1': 'app-2', 'text:Prices': 'Rates' } });
    const [prices, shops, nowhere] = ['Prices', 'ENT.Shops', 'Nowhere'].map((x) => p.plan.lines.find((l) => l.part.name === x)!);
    expect(reds(p.plan)).toEqual([]);
    expect([prices.pick, prices.name, prices.amber]).toEqual(['create', 'Prices', ['The code in the message finds no rows in it until it’s filled.', 'Notes has no limit here. Marketing Cloud may give it 50 characters there, so look at it before you fill it.']]);
    expect([shops.pick, shops.amber]).toEqual(['none', ['It’s shared by the parent business unit. Look whether Acme Nordic can read it.']]);
    expect(nowhere.amber[0]).toContain('couldn’t find it in Acme Retail or in Acme Nordic');
    expect((await run(all, n, p)).over).toBe(true);
    const step = (key: string) => (b.journeys[0].activities as Raw[]).find((x) => x.key === key)!;
    expect([obj(step('SMS').configurationArguments).codeId, obj(step('SMS').configurationArguments).keywordId, obj(step('SMS').metaData).store, obj(step('PUSH').configurationArguments).applicationId]).toEqual([8080, 'KEY-B', { messageConfiguration: {} }, 'app-2']);
  });

  it('leaves the people of the first account out of a message', async () => {
    const who = { id: 7, name: 'Ada', email: 'ada@acme.example' };
    const { a, b, all } = start((x) => void Object.assign(x.assets[0], { createdBy: who, owner: who, slots: { main: { blocks: { one: { content: 'x', createdBy: who, modifiedBy: who, owner: who } } } } }));
    const n = await needs(all, a);
    await run(all, n, await plan(all, n));
    expect(JSON.stringify(b.assets)).not.toContain('ada@');
    expect(obj(obj(obj(b.assets[0].slots).main).blocks).one).toEqual({ content: 'x' });
  });

  it('looks after an error too, and goes on when it was done', async () => {
    for (const call of ['table Customers', 'event WaitUntil Chat Response Event', 'message home_checkup EN', 'journey Care plan Home']) {
      const { a, b, all } = start();
      const n = await needs(all, a);
      let once = true;
      b.before = (c) => (c === call && once ? ((once = false), 'error' as const) : undefined);
      const job = await run(all, n, await plan(all, n));
      expect([job.stopped, job.over]).toEqual([null, true]);
      expect([b.tables.length, b.events.length, b.assets.length, b.journeys.length]).toEqual([4, 4, 3, 1]);
      expect(job.log.map((l) => l.detail).join(' ')).toContain('gave an error, but it’s there');
      // It may be somebody else's, so it isn't deleted from here.
      expect(job.done.filter((x) => !x.back)).toHaveLength(1);
    }
    const { a, b, all } = start((x) => { x.journeys[0].activities = [{ ...(x.journeys[0].activities as Raw[])[1], outcomes: [] }]; });
    const n = await needs(all, a);
    await run(all, n, await plan(all, n));
    // The version that was there has the same steps, but it isn't the draft.
    b.journeys[0].status = 'Published';
    b.before = (c) => { if (c.startsWith('draft ')) throw new Error('No.'); };
    expect((await run(all, n, await plan(all, n))).stopped).toMatchObject({ unsure: false, why: 'No.' });
    // When it can't be looked up either, it isn't sure.
    Object.assign(b, emptyUnit({ sets: b.sets }));
    const p = await plan(all, n);
    b.before = () => 'error';
    const job = await run({ ...all, marketingFind: async () => Promise.reject(new Error('No connection.')) } as unknown as Backend, n, p);
    expect(job.stopped).toMatchObject({ unsure: true, why: 'Marketing Cloud answered with HTTP status 500. Whether it was done all the same couldn’t be looked up.' });
  });

  it('takes nothing back that a published version uses', async () => {
    const { a, b, all } = start();
    const n = await needs(all, a);
    const past = pastOf(await run(all, n, await plan(all, n)));
    b.journeys[0].status = 'Published';
    const job = await run(all, n, await plan(all, n, { past }));
    b.journeys[1].status = 'Published';
    const look = await lookBack(all, B.name, job);
    expect(look.goes).toEqual([]);
    expect(new Set(look.stays.map((x) => x.why))).toEqual(new Set(['Version 2 of “Care plan Home” was published since, and it uses what this move made.']));
    const blind = await lookBack({ ...all, marketingVersions: async () => Promise.reject(new Error('No connection.')) } as unknown as Backend, B.name, job);
    expect([blind.goes, blind.stays[0].why]).toEqual([[], 'Whether version 2 of “Care plan Home” is still a draft couldn’t be looked up. No connection.']);
    // While it's a draft that nobody is in, the rest can go.
    b.journeys[1].status = 'Draft';
    const now = await lookBack(all, B.name, job);
    expect([now.goes.length, now.stays.map((x) => x.thing)]).toEqual([6, ['Draft version of “Care plan Home”']]);
    await takeBack(all, B.name, yesFor(B), job, now, () => {});
    expect([b.events.length, b.tables.length, b.journeys.length, job.done.length]).toEqual([4, 4, 2, 1]);
  });

  it('leaves what somebody else uses by now, with what that’s made of', async () => {
    const { a, b, all } = start((x) => {
      x.assets.push({ id: 41, customerKey: 'foot', name: 'Foot', assetType: { id: 197, name: 'htmlblock' }, modifiedDate: 'd', content: 'Bye' });
      Object.assign(obj(x.assets[0].views), { text: { content: '%%=ContentBlockByKey("foot")=%%' } });
    });
    const n = await needs(all, a);
    const job = await run(all, n, await plan(all, n));
    const why = async (backend = all) => Object.fromEntries((await lookBack(backend, B.name, job)).stays.map((x) => [x.thing, x.why]));
    expect(await why()).toEqual({});
    // An entry isn't its own user, however the list writes its ID.
    expect(await why({ ...all, marketingEvents: async () => ({ items: b.events.map((e) => ({ ...e, id: text(e.id).toUpperCase() })), count: b.events.length }) } as unknown as Backend)).toEqual({});
    const at = new Date().toISOString();
    // Changed before the move began, so it can't use anything of it: it isn't even opened.
    b.journeys.push({ id: 'old', key: 'old', name: 'Old', version: 4, status: 'Published', modifiedDate: '2020-01-01T00:00:00Z', activities: [{ configurationArguments: { assetId: b.assets[1].id } }], triggers: [] });
    expect(await why()).toEqual({});
    b.journeys.push({ id: 'new', key: 'new', name: 'New', version: 1, status: 'Draft', modifiedDate: at, activities: [{ configurationArguments: { assetId: b.assets.find((x) => x.name === 'home_welcome EN')!.id } }], triggers: [] });
    b.queries.push({ queryDefinitionId: 'q', key: 'q', name: 'Fill it', queryText: 'SELECT ContactKey FROM [Customers]', targetKey: 'elsewhere' });
    // The message is used, so its block stays with it.
    expect(await why()).toEqual({ 'Message “home_welcome EN”': 'The journey “New” uses it.', 'Content block “Foot”': '“home_welcome EN” uses it.', 'Data extension “Customers”': 'The SQL query “Fill it” uses it.' });
    b.journeys.pop();
    b.queries.pop();
    const [items, none] = [(x: Raw) => async () => ({ items: [x], count: 1 }), async () => ({ items: [], count: 0 })];
    expect(await why({ ...all, marketingActivities: items({ name: 'Nightly file', destinationObjectId: b.tables[0].ObjectID }) } as unknown as Backend)).toEqual({ 'Data extension “Customers”': 'The import “Nightly file” uses it.' });
    const script = { name: 'Clean up', script: '<script runat="server">var d = DataExtension.Init("Customers"); d.Rows.Retrieve();</script>' };
    expect(await why({ ...all, marketingCodeActivities: (_: string, queries: boolean) => (queries ? none : items(script))() } as unknown as Backend)).toEqual({ 'Data extension “Customers”': 'The script “Clean up” uses it.' });
    // What can't be read or isn't read whole says nothing about who uses it.
    expect(Object.keys(await why({ ...all, marketingCodeContent: async () => ({ items: [], count: 1 }) } as unknown as Backend))).toEqual(['Message “home_anniversary EN”', 'Message “home_checkup EN”', 'Message “home_welcome EN”', 'Content block “Foot”', 'Data extension “Customers”']);
    b.journeys[0].status = 'Published';
    expect((await lookBack(all, B.name, job)).goes).toEqual([]);
  });

  it('doesn’t say that everything is gone when one thing isn’t sure', async () => {
    const { a, b, all } = start();
    const n = await needs(all, a);
    b.before = (c) => (c === 'message home_checkup EN' ? 'lost for good' : undefined);
    const job = await run(all, n, await plan(all, n));
    expect(job.stopped?.unsure).toBe(true);
    const blind = { ...all, marketingFind: async (account: string, what: 'message', by: 'key', value: string) => (value === a.assets[1].customerKey ? Promise.reject(new Error('No connection.')) : all.marketingFind(account, what, by, value)) } as unknown as Backend;
    const look = await lookBack(blind, B.name, job);
    expect(look.stays.map((x) => [x.thing, x.why])).toEqual([['Message “home_checkup EN”', 'Whether it was done couldn’t be looked up. Look there yourself.']]);
    await takeBack(all, B.name, yesFor(B), Object.assign(job, { stopped: null }), look, () => {});
    expect(job.done.map((x) => x.thing)).toEqual(['Message “home_checkup EN”']);
  });

  it('sees that something changed there since it was planned', async () => {
    const { a, b, all } = start();
    const n = await needs(all, a);
    await run(all, n, await plan(all, n));
    b.journeys[0].status = 'Published';
    const mark = async () => markOf((await plan(all, n)).plan).replace(/WUCR-\S+/g, '');
    const before = await mark();
    expect(await mark()).toBe(before);
    b.journeys[0].modifiedDate = '2027-01-02T10:00:00Z';
    expect(await mark()).not.toBe(before);
  });

  it('moves emails with their second number, their sender and their blocks', async () => {
    const mail = { key: 'MAIL', type: 'EMAILV2', name: 'Say hello', outcomes: [{ key: 'm', metaData: {} }], arguments: {}, configurationArguments: { triggeredSend: { id: 'ts', key: 'ts', emailId: 555, senderProfileId: 'dddddddd-0000-4000-8000-000000000001', sendClassificationId: 'dddddddd-0000-4000-8000-000000000002', deliveryProfileId: 'dddddddd-0000-4000-8000-000000000003', publicationListId: 77 } }, metaData: {} };
    const { a, b, all } = start((x) => {
      (x.journeys[0].activities as Raw[]).push(mail);
      x.assets.push(
        { id: 40, customerKey: 'hello', name: 'Hello', assetType: { id: 208, name: 'htmlemail' }, modifiedDate: 'd', legacyData: { legacyId: 555 }, views: { html: { content: '%%=ContentBlockByID("41")=%% %%=ContentBlockByKey("foot")=%% https://acme.example/shop?x=1' } } },
        { id: 41, customerKey: 'head', name: 'Head', assetType: { id: 197, name: 'htmlblock' }, modifiedDate: 'd', content: '<img src="https://image.acme.example/lib/a.png"> %%=ContentBlockByKey("foot")=%%' },
        { id: 42, customerKey: 'foot', name: 'Foot', assetType: { id: 197, name: 'htmlblock' }, modifiedDate: 'd', content: 'Bye' },
      );
      x.senders.push({ ObjectID: 'dddddddd-0000-4000-8000-000000000001', CustomerKey: 'care', Name: 'Care', FromName: 'Acme', FromAddress: 'care@acme.example' });
      x.classes.push({ ObjectID: 'dddddddd-0000-4000-8000-000000000002', CustomerKey: 'Commercial', Name: 'Commercial', 'DeliveryProfile.ObjectID': 'dddddddd-0000-4000-8000-000000000003' });
    });
    const n = await needs(all, a);
    expect(n.parts.filter((p) => ['message', 'block', 'link', 'picture'].includes(p.kind)).map((p) => p.name)).toEqual(['Head', 'Foot', 'home_welcome EN', 'home_checkup EN', 'home_anniversary EN', 'Hello', 'https://acme.example/shop', 'https://image.acme.example/lib/a.png']);
    const values = { 'list:77': '88', 'link:https://acme.example/shop': 'https://acme.example/nordic' };
    expect(reds((await plan(all, n, { values })).plan).join(' ')).toMatch(/isn’t in Acme Nordic.*isn’t in Acme Nordic/);
    b.senders.push({ ObjectID: 'eeeeeeee-0000-4000-8000-000000000001', CustomerKey: 'care', Name: 'Care', FromName: 'Acme Nordic', FromAddress: 'care@acme.example' });
    b.classes.push({ ObjectID: 'eeeeeeee-0000-4000-8000-000000000002', CustomerKey: 'Commercial', Name: 'Commercial', 'DeliveryProfile.ObjectID': 'eeeeeeee-0000-4000-8000-000000000003' });
    const p = await plan(all, n, { values });
    expect(reds(p.plan)).toEqual([]);
    const job = await run(all, n, p);
    expect(job.stopped).toBeNull();
    const hello = b.assets.find((x) => x.name === 'Hello')!;
    const head = b.assets.find((x) => x.name === 'Head')!;
    expect(text(obj(obj(hello.views).html).content)).toBe(`%%=ContentBlockByID("${text(head.id)}")=%% %%=ContentBlockByKey("foot")=%% https://acme.example/nordic?x=1`);
    const send = obj(obj((b.journeys[0].activities as Raw[]).find((x) => x.key === 'MAIL')!.configurationArguments).triggeredSend);
    expect(send).toEqual({ emailId: obj(hello.legacyData).legacyId, senderProfileId: 'eeeeeeee-0000-4000-8000-000000000001', sendClassificationId: 'eeeeeeee-0000-4000-8000-000000000002', deliveryProfileId: 'eeeeeeee-0000-4000-8000-000000000003', publicationListId: 88 });
  });

  it('keeps two messages with one name apart, and a wait that listens to the entry from it', async () => {
    const { a, b, all } = start((x) => {
      x.assets[1].name = x.assets[0].name;
      const raw = x.journeys[0];
      // The fault that Package Manager leaves behind: the second wait listens to the entry.
      x.journeys[0] = JSON.parse(JSON.stringify(raw).replaceAll('"eventDefinitionKey":"answers-102"', '"eventDefinitionKey":"customers-entry"')) as Raw;
    });
    const n = await needs(all, a);
    const p = await plan(all, n);
    expect(reds(p.plan)).toEqual([]);
    expect((await run(all, n, p)).over).toBe(true);
    expect(b.assets.map((x) => x.name)).toEqual(['home_welcome EN', 'home_welcome EN (2)', 'home_anniversary EN']);
    const acts = b.journeys[0].activities as Raw[];
    expect(acts.filter((x) => x.type === 'WHATSAPPACTIVITY').every((x) => obj(x.configurationArguments).mobileNumberExpression === '{{Event.customers-entry."Phone"}}')).toBe(true);
    expect(new Set(acts.filter((x) => x.type === 'WAITUNTILCHATRESPONSE').map((x) => obj(x.configurationArguments).eventDefinitionKey)).size).toBe(3);
    expect(b.journeys[0].activities).not.toEqual([]);
    expect(reds((await plan(all, n)).plan)).toEqual([]);
  });

  it('never lets a made-up number out', async () => {
    const { a, b, all } = start();
    const n = await needs(all, a);
    const p = await plan(all, n);
    const job = newJob();
    // As if the first message had been skipped: the journey would go out with a number nobody has.
    for (const s of stepsOf(n, p.plan)) if (s.act !== 'journey') job.made[s.id] = {};
    await run(all, n, p, job);
    expect(job.stopped?.why).toContain('isn’t there yet');
    expect(b.sent).toEqual([]);
  });

  it('says when it couldn’t look, instead of guessing', async () => {
    const { a, all } = start();
    const n = await needs(all, a);
    const blind = { ...all, marketingFind: async () => Promise.reject(new Error('Not allowed.')) } as unknown as Backend;
    const p = (await plan(blind, n)).plan;
    expect(isRed(p)).toBe(true);
    expect(reds(p).join(' ')).toContain('couldn’t be looked up in Acme Nordic. Not allowed.');
  });

  it('reads a package’s needs from the file, without asking for the number', () => {
    const n = packageNeeds(openFile(JSON.stringify(planPackage())));
    expect(n.asks.some((x) => x.kind === 'number')).toBe(false);
    expect(n.parts.filter((p) => p.kind === 'message').map((p) => p.name)).toEqual(['home_welcome EN', 'home_checkup EN', 'home_anniversary EN']);
    expect(n.parts.every((p) => p.raw || p.kind === 'number')).toBe(true);
  });
});

describe('the parts of it', () => {
  it('compares columns by name', () => {
    const t = (fields: Raw[]) => readTableInfo({ Name: 'x', fields });
    const d = compareTables(t([{ Name: 'A', FieldType: 'Text', MaxLength: '50' }, { Name: 'B', FieldType: 'Date' }, { Name: 'C', FieldType: 'Number' }]), t([{ Name: 'a', FieldType: 'Text', MaxLength: '20' }, { Name: 'C', FieldType: 'Text' }, { Name: 'D', FieldType: 'Text', IsRequired: 'true' }]));
    expect([d.missing.map((c) => c.name), d.types, d.care]).toEqual([['B'], ['C is Number here and Text there'], ['a', 'D'].map((x) => (x === 'a' ? 'A holds 20 characters there and 50 here' : 'D must be filled there and isn’t here'))]);
  });
  it('sees a text without a limit where there’s one', () => {
    const t = (length: string) => readTableInfo({ Name: 'x', fields: [{ Name: 'A', FieldType: 'Text', MaxLength: length }] });
    expect(compareTables(t(''), t('50')).care).toEqual(['A holds 50 characters there and has no limit here']);
    expect(compareTables(t('50'), t('')).care).toEqual([]);
  });
  it('shows where two messages go apart', () => {
    const mail = (html: string) => ({ assetType: { name: 'htmlemail' }, views: { html: { content: html } } });
    const long = 'All about your new home and how to look after it, ';
    expect(compareMessages(mail(`${long}from us`), mail(`${long}from them, 😀 and so on for quite a while and much more than that`))).toEqual(['Its content is different. Here: “… after it, from us”. There: “… after it, from them, 😀 and so on for quite a while …”']);
    expect(compareMessages(mail('a\n b'), mail('a b'))).toEqual(['Its content is different. Only spaces or line breaks']);
  });
  it('never replaces a word in code', () => {
    const code = '%%[\nSET @x = Lookup("Home", "A", "B", 1)\n]%%';
    const script = '<script runat="server">\nvar x = "Home";\n</script>';
    expect(reword(`Home ${code} %%=v(\n"Home")=%% ${script} Home`, [['Home', 'Garden']])).toBe(`Garden ${code} %%=v(\n"Home")=%% ${script} Garden`);
  });
  it('replaces a brand’s words, but not in what reads a value', () => {
    expect(reword('Home for {{Event.x."Home"}} <Condition Key="Customers.Home"> %%Home%% https://home.example/Home', [['Home', 'Garden']])).toBe('Garden for {{Event.x."Home"}} <Condition Key="Customers.Home"> %%Home%% https://home.example/Home');
  });
  it('finds blocks however they are called', () => {
    expect(blocksIn({ a: '%%=ContentBlockByName("My Contents\\\\Footers\\\\Main")=%%', b: "%%=contentblockbykey('k-1')=%% %%=ContentBlockById(12)=%%" })).toEqual([{ by: 'name', value: 'My Contents\\\\Footers\\\\Main' }, { by: 'key', value: 'k-1' }, { by: 'id', value: '12' }]);
  });
  it('makes the same ID for the same words', () => {
    expect(guidFrom('a')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(guidFrom('a')).toBe(guidFrom('a'));
    expect(new Set(Array.from({ length: 5000 }, (_, i) => guidFrom(`x${i}`))).size).toBe(5000);
  });
  it('passes every branch once for the first test person', () => {
    const j = readJourneyModel(planJourney(HOME), 'account');
    const walks = walksOf(j);
    const taken = new Set(walks.flatMap((w) => w.does.map((d) => `${d.step} ${d.way}`)));
    expect(taken.has('Which stage? Be somebody none of the conditions fit')).toBe(true);
    expect([...taken].some((x) => x.includes('Don’t answer for 24 hours'))).toBe(true);
    // Four answers for each of three stages, and everyone else.
    expect(walks).toHaveLength(13);
  });
  it('goes to Excel and back', () => {
    const asks = needsOf([readJourneyModel(planJourney(HOME), 'account')], emptyAround('Acme')).asks;
    const targets: Target[] = [TARGET, { account: B.name, mid: 2, code: 'Garden' }];
    const cells = valuesToCells(asks, [{ target: targets[0], values: { 'number:100200300400': '1' } }, { target: targets[1], values: { 'app:700800900': 'a\tb' } }]);
    const back = valuesFromCells(`${cells}\ntext:Home\t\t\tHouse\tGarden\nWhat is this\t\t\tx\n`, asks, targets);
    expect(back.values).toEqual({ 'Acme Nordic': { 'number:100200300400': '1', 'text:Home': 'House' }, 'Acme Nordic / Garden': { 'app:700800900': 'a\tb', 'text:Home': 'Garden' } });
    expect(back.unknown).toEqual(['What is this']);
    expect(() => valuesFromCells('a\tb\nc\td', asks, targets)).toThrow('The first row has to name');
  });
  it('sees a step that points somewhere else', () => {
    const raw = planJourney(HOME);
    const other = JSON.parse(JSON.stringify(raw).replaceAll('answers-102', 'customers-entry')) as Raw;
    const bad = pointsAt({ raw, world: emptyWorld() }, { raw: other, world: emptyWorld() }).filter((r) => !r.ok);
    expect(bad.map((r) => [r.step, r.what])).toEqual([['MSG-2', 'Event'], ['REPLY-2', 'Event']]);
    let n = 0;
    strings(raw, () => n++);
    expect(n).toBeGreaterThan(100);
  });
});
