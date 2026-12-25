// The Tasks page in the browser preview: a board in memory, and what a pretend
// repository knows about it. The real rules are in src-tauri/src/tasks.rs.

import type { Backend } from './backend';
import { isDone, lastColumn, newDraft, placed, taskById, type Reach, type Sprint, type Task, type TaskBoard, type TaskDraft } from './tasks';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const day = (n: number) => {
  const d = new Date(Date.now() + n * DAY);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const uat = 'admin@acme.example.uat';

function sample(): TaskBoard {
  const columns = [['todo', 'To do'], ['doing', 'In progress'], ['testing', 'Testing'], ['done', 'Done']].map(([id, name]) => ({ id, name, limit: id === 'doing' ? 2 : null }));
  const b: TaskBoard = { prefix: 'T', last: 16, columns, sprints: [], tasks: [] };
  const make = (id: number, title: string, o: Partial<Task>): Task => ({ ...newDraft(b, { title }), id, created: Date.now() - id * DAY, updated: Date.now() - id * HOUR, done: null, comments: [], history: [], ...o });
  const closed = (id: number, name: string, from: number, points: number, pointsDone: number): Sprint => ({ id, name, goal: '', start: day(from), end: day(from + 13), state: 'closed', result: { at: Date.now() + (from + 13) * DAY, tasks: 8, tasksDone: 6, points, pointsDone } });
  b.sprints = [
    closed(20, 'Sprint 4', -50, 21, 16), closed(21, 'Sprint 5', -36, 24, 24), closed(22, 'Sprint 6', -22, 26, 19),
    { id: 23, name: 'Sprint 7', goal: 'Listings show how long they have been on the market', start: day(-7), end: day(5), state: 'active', result: null },
    { id: 24, name: 'Sprint 8', goal: '', start: null, end: null, state: 'planned', result: null },
  ];
  b.tasks = [
    make(1, 'Listing quality', { kind: 'epic', due: day(40), priority: 'high' }),
    make(2, 'Price alerts', { kind: 'epic', key: 'ACME-40' }),
    make(9, 'Add days on market to the listing page', { kind: 'story', key: 'ACME-112', priority: 'high', due: day(1), org: 'admin@acme.example.dev1', sprint: 23, points: 5, parent: 1, assignee: 'Dana Whitfield', labels: ['listing', 'lwc'], notes: 'Show it under the price. Hide it for sold listings.', comments: [{ id: 30, at: Date.now() - 5 * HOUR, text: 'The broker team wants it in days, not weeks.' }], history: [{ at: Date.now() - 2 * DAY, field: 'Points', from: '3', to: '5' }, { at: Date.now() - DAY, field: 'Sprint', from: '', to: 'Sprint 7' }] }),
    make(10, 'Show the number on the phone layout too', { kind: 'subtask', parent: 9, sprint: 23, status: 'doing' }),
    make(11, 'Field and permission set', { kind: 'subtask', parent: 9, sprint: 23, status: 'done', done: Date.now() - 3 * DAY }),
    make(7, 'Geocoding fails for addresses without a postal code', { kind: 'bug', key: 'ACME-98', status: 'doing', priority: 'highest', due: day(-1), org: uat, sprint: 23, points: 3, parent: 1, assignee: 'Sam Okafor', labels: ['apex'], notes: 'Happens in GeocodingService when the postal code is empty.', links: [{ kind: 'blocks', to: 9 }] }),
    make(6, 'Permission set for the new listing review flow', { key: 'ACME-105', status: 'testing', due: day(4), org: uat, sprint: 23, points: 2, parent: 1 }),
    make(5, 'Move the price alert flow to production', { key: 'ACME-87', status: 'done', org: 'admin@acme.example', due: day(-3), sprint: 23, points: 3, parent: 2, done: Date.now() - 4 * DAY }),
    make(12, 'Alert text in Arabic', { kind: 'story', key: 'ACME-91', status: 'done', sprint: 23, points: 2, parent: 2, done: Date.now() - 2 * DAY, assignee: 'Dana Whitfield' }),
    make(13, 'Let buyers pause their alerts', { kind: 'story', sprint: 24, points: 5, parent: 2 }),
    make(8, 'Ask the broker team which filters they still use', { priority: 'low' }),
    make(14, 'Property search is slow with more than 5,000 listings', { kind: 'bug', priority: 'high', labels: ['apex'], points: 8, parent: 1 }),
    make(15, 'Clean up old report folders', { priority: 'lowest' }),
  ];
  return b;
}

export function mockTasksCalls(fail: (message: string) => never): Pick<Backend, 'tasksBoard' | 'tasksChange' | 'pipelineTrack' | 'pipelineConflicts'> {
  let b = sample();
  let other = 40;
  const copy = () => structuredClone(b);
  const settle = () => {
    b.tasks = b.tasks.map((t) => ({ ...t, done: isDone(b, t) ? (t.done ?? Date.now()) : null }));
  };
  const put = (id: number, patch: Partial<Task>) => (b.tasks = b.tasks.map((t) => (t.id === id ? { ...t, ...patch, updated: Date.now() } : t)));
  const add = (draft: TaskDraft) => {
    const t: Task = { ...draft, id: ++b.last, created: Date.now(), updated: Date.now(), done: null, comments: [], history: [] };
    b.tasks = [t, ...b.tasks];
    return t.id;
  };
  return {
    tasksBoard: async () => copy(),
    async tasksChange(c) {
      if (c.do === 'save') {
        const old = taskById(b, c.id);
        if (!c.draft.title.trim()) fail('The title can’t be empty.');
        if (old) put(old.id, { ...c.draft, history: old.status === c.draft.status ? old.history : [...old.history, { at: Date.now(), field: 'Column', from: old.status, to: c.draft.status }] });
        else add(c.draft);
      } else if (c.do === 'place') b = placed(b, c);
      else if (c.do === 'delete') b.tasks = b.tasks.filter((t) => t.id !== c.id).map((t) => ({ ...t, parent: t.parent === c.id ? null : t.parent, links: t.links.filter((l) => l.to !== c.id) }));
      else if (c.do === 'comment') put(c.id, { comments: [...(taskById(b, c.id)?.comments ?? []), { id: ++other, at: Date.now(), text: c.text }] });
      else if (c.do === 'uncomment') put(c.id, { comments: (taskById(b, c.id)?.comments ?? []).filter((x) => x.id !== c.comment) });
      else if (c.do === 'settings') {
        b = { ...b, prefix: c.prefix.toUpperCase(), columns: c.columns.map((x) => ({ ...x, id: x.id || `c${++other}` })) };
        b.tasks = b.tasks.map((t) => (b.columns.some((x) => x.id === t.status) ? t : { ...t, status: b.columns[0].id }));
      } else if (c.do === 'sprintSave') {
        b.sprints = c.id === null ? [...b.sprints, { ...c.draft, id: ++other, state: 'planned', result: null }] : b.sprints.map((s) => (s.id === c.id ? { ...s, ...c.draft } : s));
      } else if (c.do === 'sprintStart') b.sprints = b.sprints.map((s) => (s.id === c.id ? { ...s, state: 'active' } : s));
      else if (c.do === 'sprintDelete') {
        b.sprints = b.sprints.filter((s) => s.id !== c.id);
        b.tasks = b.tasks.map((t) => (t.sprint === c.id ? { ...t, sprint: null } : t));
      } else if (c.do === 'sprintComplete') {
        const mine = b.tasks.filter((t) => t.sprint === c.id && t.kind !== 'subtask');
        const done = mine.filter((t) => t.status === lastColumn(b));
        const sum = (l: Task[]) => l.reduce((n, t) => n + (t.points ?? 0), 0);
        b.sprints = b.sprints.map((s) => (s.id === c.id ? { ...s, state: 'closed', result: { at: Date.now(), tasks: mine.length, tasksDone: done.length, points: sum(mine), pointsDone: sum(done) } } : s));
        b.tasks = b.tasks.map((t) => (t.sprint === c.id && !done.some((d) => d.id === t.id || d.id === t.parent) ? { ...t, sprint: c.to } : t));
      } else if (c.do === 'import') {
        const made = [...c.items].reverse().map((i) => ({ id: add(i.draft), parent: i.parentKey }));
        for (const m of made) put(m.id, { parent: b.tasks.find((t) => t.key && t.key === m.parent)?.id ?? null });
      }
      settle();
      return copy();
    },
    async pipelineConflicts() {
      const by = (name: string, h: number, who: string, subject: string) => ({ name, by: who, at: new Date(Date.now() - h * HOUR).toISOString(), subject });
      const market = by('feature/ACME-112-days-on-market', 3, 'Dana Whitfield', 'Show days on market in the listing');
      const calculator = by('feature/ACME-120-mortgage-calculator', 20, 'Priya Raman', 'ACME-120 First version of the calculator');
      return [
        { type: 'ApexClass', name: 'PropertyController', clash: true, branches: [market, calculator] },
        { type: 'FlexiPage', name: 'Property_Record_Page', clash: false, branches: [market, calculator, by('broker-filters-cleanup', 90, 'Sam Okafor', 'Remove unused filters')] },
      ];
    },
    async pipelineTrack({ stages, tasks, fresh }) {
      await new Promise((r) => setTimeout(r, fresh ? 500 : 100));
      const at = (h: number) => new Date(Date.now() - h * HOUR).toISOString();
      // How many stages, from the first, have each commit.
      const work: Record<string, { branches: string[]; requests: [number, boolean][]; commits: [string, string, number, number][] }> = {
        'ACME-112': { branches: ['feature/ACME-112-days-on-market'], requests: [[131, false], [127, true]], commits: [['Show days on market in the listing', 'Dana Whitfield', 3, 0], ['ACME-112 Add Days_On_Market__c', 'Dana Whitfield', 30, 1]] },
        'ACME-98': { branches: ['bugfix/ACME-98-geocoding'], requests: [[129, true]], commits: [['ACME-98 Geocode without a postal code', 'Sam Okafor', 26, 1]] },
        'ACME-105': { branches: [], requests: [[124, true], [122, true]], commits: [['ACME-105 Permission set for listing review', 'Priya Raman', 70, 2]] },
        'ACME-87': { branches: [], requests: [[118, true]], commits: [['ACME-87 Price alert flow', 'Priya Raman', 200, 9]] },
      };
      const branch = (name: string, h: number, by: string, subject: string, keys: string[]) => ({ name, sha: 'e5', at: at(h), by, subject, keys });
      return {
        web: 'https://gitlab.com/acme/dreamhouse',
        stages,
        branches: [
          branch('feature/ACME-112-days-on-market', 3, 'Dana Whitfield', 'Show days on market in the listing', ['ACME-112']),
          branch('feature/ACME-120-mortgage-calculator', 20, 'Priya Raman', 'ACME-120 First version of the calculator', ['ACME-120']),
          branch('bugfix/ACME-98-geocoding', 26, 'Sam Okafor', 'ACME-98 Geocode without a postal code', ['ACME-98']),
          branch('broker-filters-cleanup', 90, 'Sam Okafor', 'Remove unused filters', []),
        ],
        tasks: Object.fromEntries(tasks.flatMap(({ key }) => {
          const w = work[key];
          if (!w) return [];
          const commits = w.commits.map(([subject, by, h, n], i) => ({ sha: `${key.slice(5)}f${i}c0de77aa`, at: at(h), by, subject, stages: stages.map((_, s) => s < n) }));
          const reach = stages.map((_, s): Reach => { const n = commits.filter((c) => c.stages[s]).length; return n === commits.length ? 'all' : n ? 'some' : 'none'; });
          return [[key, { branches: w.branches, commits, count: commits.length, requests: w.requests.map(([number, merged]) => ({ number, merged })), stages: reach }]];
        })),
      };
    },
  };
}
