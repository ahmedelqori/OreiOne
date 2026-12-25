// The Tasks page in the browser preview: a board in memory.

import type { Backend } from './backend';
import type { Task } from './tasks';

const HOUR = 3_600_000;
const day = (n: number) => {
  const d = new Date(Date.now() + n * 24 * HOUR);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function mockTasksCalls(): Pick<Backend, 'tasksList' | 'taskSave' | 'taskMove' | 'taskDelete'> {
  const make = (id: number, title: string, o: Partial<Task>): Task => ({ id, title, notes: '', status: 'todo', priority: 'medium', due: null, org: null, created: Date.now() - id * HOUR, updated: Date.now() - id * HOUR, ...o });
  const uat = 'admin@acme.example.uat';
  let tasks: Task[] = [
    make(9, 'Add days on market to the listing page', { priority: 'high', due: day(1), org: 'admin@acme.example.dev1' }),
    make(8, 'Ask the broker team which filters they still use', { priority: 'low' }),
    make(7, 'Geocoding fails for addresses without a postal code', { status: 'doing', priority: 'high', due: day(-1), org: uat, notes: 'Happens in GeocodingService when the postal code is empty.' }),
    make(6, 'Permission set for the new listing review flow', { status: 'testing', due: day(4), org: uat }),
    make(5, 'Move the price alert flow to production', { status: 'done', org: 'admin@acme.example', due: day(-6) }),
  ];
  let last = 9;
  const copy = () => tasks.map((t) => ({ ...t }));
  return {
    tasksList: async () => copy(),
    async taskSave(id, d) {
      const old = tasks.find((t) => t.id === id);
      const next: Task = { ...d, id: old?.id ?? ++last, created: old?.created ?? Date.now(), updated: Date.now() };
      tasks = old && old.status === d.status ? tasks.map((t) => (t === old ? next : t)) : [next, ...tasks.filter((t) => t !== old)];
      return copy();
    },
    async taskMove(id, status, before) {
      const t = tasks.find((x) => x.id === id);
      if (!t || before === id) return copy();
      const rest = tasks.filter((x) => x !== t);
      const at = rest.findIndex((x) => x.id === before);
      rest.splice(at < 0 ? rest.length : at, 0, { ...t, status });
      tasks = rest;
      return copy();
    },
    async taskDelete(id) {
      tasks = tasks.filter((t) => t.id !== id);
      return copy();
    },
  };
}
