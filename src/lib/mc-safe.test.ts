import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend } from './backend';
import { yesFor, type McSeen, type McWhen } from './marketing';
import { blockComments, checkQuery, columnLine, columnsToRead, doingOf, folderToMake, followQuery, limitAfter, notChecked, planTidy, readColumnList, readFolders, readValidation, runOnce, seenOf, tidyLines, unfinished, whenOf } from './mc-safe';
import { around, columnsOf, loadSetup, readAuto, readTable, tableByKey, withColumns, type Setup, type TableColumn } from './mc-setup';
import { mockMarketingCalls } from './mock-marketing';

const b = mockMarketingCalls() as unknown as Backend;
const A = 'Acme Retail';
const ready = (async (): Promise<Setup> => {
  const s = await loadSetup(b, A);
  return withColumns(b, A, s, [...around(s, tableByKey(s, 'customers')!), 'orders', 'orders-fr']);
})();
const col = (name: string, more: Partial<TableColumn> = {}): TableColumn => ({ id: '', name, type: 'Text', length: 10, scale: null, key: false, required: false, standard: '', ...more });

describe('a query before it’s saved', () => {
  const target = { name: 'Customers', columns: [col('ContactKey', { key: true, required: true, length: 50 }), col('Stage', { type: 'Number', length: null }), col('Answer'), col('Order')] };
  const say = async (sql: string, mode: 'Update' | 'Overwrite' = 'Update', to = target) => checkQuery(sql, to, mode, await ready).map((f) => `${f.level}: ${f.text}`).join('\n');
  it('finds nothing in a good one', async () => {
    expect(await say('SELECT ContactKey, 1 AS Stage FROM Customers')).toBe('');
  });
  it('compares it with the data extension it writes to', async () => {
    expect(await say('SELECT ContactKey, 1 AS Stag FROM Customers')).toContain('Customers has no column “Stag”.');
    expect(await say('SELECT 1 AS Stage FROM Customers')).toBe('bad: Customers finds the row to update by its key, and the query doesn’t give ContactKey.');
    const must = { name: 'Customers', columns: [...target.columns, col('Phone', { required: true })] };
    expect(await say('SELECT ContactKey FROM Customers', 'Update', must)).toBe('care: Customers wants Phone in every row. The query fails when one of its rows isn’t there yet.');
    expect(await say('SELECT ContactKey FROM Customers', 'Overwrite', must)).toBe('bad: Customers wants Phone in every row.');
    expect(await say("SELECT ContactKey, 'Not interested' AS Answer FROM Customers")).toContain('“Not interested” is longer than the 10 characters Answer takes.');
    expect(await say('SELECT Stage FROM Customers', 'Update', { name: 'Log', columns: [col('Stage')] })).toContain('Log has no primary key');
    expect(await say('SELECT ContactKey FROM Custmers')).toContain('There’s no data extension “Custmers” in this business unit. Did you mean “Customers”?');
  });
  it('knows what Marketing Cloud refuses or stops', async () => {
    expect(await say('SELECT ContactKey FROM Customers -- all of them')).toContain('“--” comment');
    expect(await say('SELECT ContactKey, Answer AS Order FROM Customers')).toMatch(/Order/);
    expect(await say('SELECT ContactKey FROM Customer feed WHERE 1 = 1')).toContain('bad:');
    expect(await say('SELECT s.SubscriberKey AS ContactKey FROM _Sent s')).toContain('30 minutes');
    expect(await say('SELECT s.SubscriberKey AS ContactKey FROM _Sent s WHERE s.EventDate > DATEADD(day, -7, GETDATE())')).toBe('');
  });
  it('says which columns it couldn’t look at', async () => {
    const s = await ready;
    expect(notChecked('SELECT ContactKey FROM Customers', null, s)).toEqual([]);
    expect(notChecked("SELECT a FROM ENT.Customers JOIN _Sent s ON 1 = 1 JOIN [Calls to make] c ON 1 = 1", 'Log', s)).toEqual(['Log', 'ENT.Customers', '_Sent', 'Calls to make']);
    expect(columnsToRead('SELECT a FROM Customers, [Calls to make], Nowhere', s)).toEqual(['calls']);
    expect(columnsOf(s, tableByKey(s, 'calls'))).toBeNull();
    // Not in a list that was cut: that isn't proof.
    const cut = { ...s, unread: [{ part: 'data extensions' as const, why: '' }] };
    expect(checkQuery('SELECT 1 AS a FROM Custmers', { name: 'Log', columns: null }, null, cut)).toEqual([{ level: 'care', text: expect.stringContaining('“Custmers” isn’t among the data extensions that were read') }]);
  });
  it('turns the comments into ones it takes', () => {
    expect(blockComments('SELECT a -- b /* c\nFROM d')).toBe('SELECT a /* b / * c */\nFROM d');
    expect(blockComments("SELECT '--' a -- the */ first\n, b --\nFROM c")).toBe("SELECT '--' a /* the * / first */\n, b /*  */\nFROM c");
  });
  it('reads Marketing Cloud’s own check', () => {
    expect(readValidation({ queryValid: true, errors: [] })).toEqual([]);
    expect(readValidation({ queryValid: false, errors: [{ message: 'No.' }] })).toEqual(['No.']);
    expect(readValidation({})).toBeNull();
  });
});

describe('data extensions', () => {
  it('reads a list of columns', () => {
    const { columns, problems } = readColumnList('Name, Type\nContactKey, Text, 50, key\nSpent, Decimal(10,2)\nWhen; Date; required\nMail\temail\nAnswer');
    expect(problems).toEqual([]);
    expect(columns.map(columnLine)).toEqual(['ContactKey; Text (50); key', 'Spent; Decimal (10, 2)', 'When; Date; required', 'Mail; EmailAddress', 'Answer; Text (50)']);
    expect(readColumnList(columns.map(columnLine).join('\n')).columns).toEqual(columns);
    expect(readColumnList('A, Rainbow\nB\nb').problems).toHaveLength(2);
  });
  it('plans moves and descriptions, and only what differs', () => {
    const folders = readFolders([['1', 'Data Extensions', '0'], ['2', 'Plans', '1'], ['3', 'Calls', '2'], ['4', 'Calls', '1']].map(([ID, Name, up]) => ({ ID, Name, 'ParentFolder.ID': up })));
    const tables = [['a', 'Customers', '2'], ['b', 'Orders', '1']].map(([CustomerKey, Name, CategoryID]) => readTable({ CustomerKey, Name, CategoryID }));
    const plan = planTidy([['Data extension', 'Folder'], ['Customers', 'Plans', ''], ['Orders', 'Plans / Calls', 'All  orders'], ['b', 'Calls'], ['Gone', 'Plans'], ['Customers', 'Plans/2026']], tables, folders);
    expect(plan.same).toBe(1);
    expect(plan.lines.map((l) => [l.table.name, l.folder?.id ?? null, l.make, l.description])).toEqual([['Orders', '3', null, 'All orders'], ['Customers', null, 'Plans / 2026', null]]);
    expect(plan.problems).toHaveLength(2);
    // How they were can be pasted to put them back.
    const back = tidyLines(plan.lines, folders).split('\n').map((l) => l.split('\t'));
    expect(planTidy(back, tables, folders)).toMatchObject({ lines: [], problems: [], same: 2 });
    const moved = [{ ...tables[0], folder: '4' }, { ...tables[1], folder: '3' }];
    expect(planTidy(back, moved, folders).lines.map((l) => l.folder?.id)).toEqual(['1', '2']);
    expect(folderToMake('Plans / 2026 / May', folders)).toMatchObject({ parent: { id: '2' }, names: ['2026', 'May'] });
  });
});

describe('running once', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  });
  /** An automation that runs for two looks. `broken` are the calls that fail. */
  const start = (broken: string[] = [], first = 'Scheduled') => {
    let status = first;
    let steps: unknown[] = [];
    let left = 0;
    const calls: string[] = [];
    const sent: unknown[] = [];
    const change = (name: string, does: () => void) => async (...all: unknown[]) => {
      calls.push(name);
      sent.push(all[3]);
      if (broken.includes(name)) throw new Error(`No ${name}`);
      does();
      return { answered: !broken.includes(`${name} answer`), now: null };
    };
    return {
      calls,
      sent,
      steps: (x: unknown[]) => void (steps = x),
      api: {
        marketingAutomation: async () => {
          if (status === 'Running' && left-- <= 0) status = 'PausedSchedule';
          return { id: 'a', key: 'k', name: 'Night', status, steps, schedule: { icalRecur: 'FREQ=DAILY;INTERVAL=1', scheduledTime: '2026-12-29T02:00:00' } };
        },
        marketingAutomationPause: change('pause', () => void (status = 'PausedSchedule')),
        marketingAutomationRun: change('run', () => { status = 'Running'; left = 2; }),
        marketingAutomationSchedule: change('schedule', () => void (status = 'Scheduled')),
        marketingRuns: async () => ({ items: [{ StartTime: '2026-12-28T10:00:00', CompletedTime: '2026-12-28T10:05:00', Status: '1', StatusMessage: broken.includes('result') ? 'Query failed' : 'Complete' }], more: false }),
      } as unknown as Backend,
    };
  };
  const quick = async () => {};
  const none: McSeen = { steps: [], parts: [] };
  const shown = async (api: Backend) => readAuto(await api.marketingAutomation(A, 'a'));
  it('pauses, runs, waits, and schedules again', async () => {
    const { api, calls, sent } = start();
    expect(await runOnce(api, A, 'yes', await shown(api), none, undefined, quick)).toEqual({ ran: 'finished', scheduled: true, words: ['It ran.', 'Its schedule is on again.'] });
    expect(calls).toEqual(['pause', 'run', 'schedule']);
    // The core gets what was shown, to compare it with what's there then.
    expect(sent.slice(1)).toEqual([none, { rule: 'FREQ=DAILY;INTERVAL=1', zone: '', time: '02:00' } satisfies McWhen]);
    expect(unfinished()).toEqual([]);
  });
  it('doesn’t even pause one that isn’t the one that was shown', async () => {
    const { api, calls, steps } = start();
    const was = await shown(api);
    steps([{ step: 1, activities: [{ objectTypeId: 300, activityObjectId: 'q9', name: 'New' }] }]);
    await expect(runOnce(api, A, 'yes', was, none, undefined, quick)).rejects.toMatchObject({ message: expect.stringContaining('Somebody changed the steps') });
    // Scheduled since: nobody was told that its schedule is paused.
    const { api: other } = start();
    await expect(runOnce(other, A, 'yes', { ...(await shown(other)), status: 'Paused' }, none, undefined, quick)).rejects.toBeTruthy();
    expect(calls).toEqual([]);
  });
  it('says what every step does', async () => {
    const s = await ready;
    const auto = s.automations.find((a) => a.name === 'Evening clean-up')!;
    expect(doingOf(s, auto).map((d) => d.text)).toEqual(expect.arrayContaining(['Step 1: Start again after no answer adds to and updates Customers', expect.stringContaining('Step 1: Close old answers changes ')]));
    expect(seenOf(s, auto).parts.map((p) => p.kind).sort()).toEqual(['queries', 'queries', 'scripts']);
    const odd = { steps: [{ step: 1, name: '', activities: [{ id: 'm', type: '42', name: 'Newsletter' }] }] };
    expect(doingOf(s, odd)).toEqual([{ text: 'Step 1: Newsletter (Email): what it does wasn’t read', wipes: false, sure: false }]);
    const feed = s.automations.find((a) => a.name === 'Morning customers')!;
    expect(doingOf(s, feed)[0]).toMatchObject({ text: 'Step 1: Customer feed overwrites Customer feed, from a file', wipes: true });
    expect(whenOf(feed)).toMatchObject({ rule: expect.stringContaining('INTERVAL=24'), time: '06:00' });
  });
  it('schedules again when the run can’t start or fails', async () => {
    for (const broken of [['run'], ['result']]) {
      const { api, calls } = start(broken);
      expect(await runOnce(api, A, 'yes', await shown(api), none, undefined, quick)).toMatchObject({ ran: 'failed', scheduled: true });
      expect(calls).toEqual(['pause', 'run', 'schedule']);
    }
  });
  it('remembers a schedule that didn’t come on again', async () => {
    const { api, calls } = start(['schedule']);
    const end = await runOnce(api, A, 'yes', await shown(api), none, undefined, quick);
    expect(end.scheduled).toBe(false);
    expect(end.words[1]).toBe('Its schedule is NOT on again. No schedule');
    expect(unfinished()).toMatchObject([{ account: A, id: 'a', name: 'Night' }]);
    // Sent once: it's looked up, not sent again.
    expect(calls.filter((c) => c === 'schedule')).toHaveLength(1);
  });
  it('runs nothing when it can’t be paused, or runs already', async () => {
    const { api, calls } = start(['pause']);
    await expect(runOnce(api, A, 'yes', await shown(api), none, undefined, quick)).rejects.toThrow('No pause');
    expect(calls).toEqual(['pause']);
    expect(unfinished()).toEqual([]);
    const other = start([], 'PausedSchedule');
    expect(await runOnce(other.api, A, 'yes', await shown(other.api), none, undefined, quick)).toMatchObject({ scheduled: null });
    expect(other.calls).toEqual(['run']);
  });
  it('follows a query to its end', async () => {
    const said = [{ Status: 'Queued' }, { Status: 'Error', ErrorMsg: 'Too slow' }];
    expect(await followQuery({ marketingQueryProgress: async () => ({ items: [said.shift()!] }) }, A, 't', undefined, quick)).toEqual({ ok: false, words: 'The query failed. Too slow' });
  });
});

it('changes nothing in the preview without a yes', async () => {
  await expect(b.marketingAutomationRun(A, '', 'a5', { steps: [], parts: [] })).rejects.toMatchObject({ message: expect.stringContaining('may not change') });
  const [account] = await b.marketingAllowChanges(A, true, '');
  await expect(b.marketingAutomationRun(A, 'Acme Outlet 1', 'a5', { steps: [], parts: [] })).rejects.toBeTruthy();
  expect((await b.marketingAutomationPause(A, yesFor(account), 'a7')).answered).toBe(true);
});

it('only calls a limit sure when each row goes on its own day and nothing else does', () => {
  const kept = (more: Record<string, string>) => readTable({ CustomerKey: 'a', DataRetentionPeriodLength: '3', DataRetentionPeriodUnitOfMeasure: '5', ...more }).kept!.sure;
  expect(kept({ RowBasedRetention: 'true', DeleteAtEndOfRetentionPeriod: 'false', RetainUntil: '' })).toBe(true);
  expect(kept({ RowBasedRetention: 'false', DeleteAtEndOfRetentionPeriod: 'true' })).toBe(false);
  expect(kept({ RowBasedRetention: 'true', DeleteAtEndOfRetentionPeriod: 'true' })).toBe(false);
  expect(kept({ RowBasedRetention: 'true' })).toBe(false);
});

it('says it loudly when the way rows are deleted isn’t the one that was asked', () => {
  const now = (more: object) => readTable({ CustomerKey: 'a', Name: 'A', DataRetentionPeriodLength: '3', DataRetentionPeriodUnitOfMeasure: '5', RowBasedRetention: 'true', DeleteAtEndOfRetentionPeriod: 'false', ...more });
  const asked = { length: 3, unit: 'Months' } as const;
  expect(limitAfter(asked, null, now({}))).toEqual({ good: true, text: 'Each row is deleted after 3 months.' });
  for (const more of [{ DeleteAtEndOfRetentionPeriod: 'true' }, { RowBasedRetention: 'false' }, { RetainUntil: '1/1/2030' }]) expect(limitAfter(asked, null, now(more))).toEqual({ good: false, text: expect.stringMatching(/^Stop and look/) });
  expect(limitAfter({ ...asked, length: 6 }, null, now({})).good).toBe(false);
  expect(limitAfter(asked, { reset: false }, now({ ResetRetentionPeriodOnImport: 'true' })).good).toBe(false);
});
