// Watches for what's worth telling while mdivo-sf is open: tasks that are due,
// and Apex jobs that fail in the active org. In front it's a message in the
// window; behind other apps, a system notification.

import { useEffect, useState } from 'react';
import { getBackend } from '../lib/backend';
import type { Answer } from '../lib/loyalty';
import { dueTasks, failedJobs, failedJobsQuery } from '../lib/notices';
import { noticeName, plural } from '../lib/orgs';
import { isProd, prodLocked } from '../lib/prod-lock';
import { dayKey } from '../lib/reminders';
import { EMPTY_BOARD, taskKey } from '../lib/tasks';
import { useStore } from './store';

const JOBS_EVERY = 5 * 60_000;
const TOLD = 'mdivo-sf.dueTold';
const SEEN = 'mdivo-sf.jobsSeen';
/** Not at midnight, when the app is left open. */
const MORNING = 8;

function seen(): Record<string, string> {
  try {
    return (JSON.parse(localStorage.getItem(SEEN) ?? '{}') as Record<string, string> | null) ?? {};
  } catch {
    return {};
  }
}

export function useNotices() {
  const { s, act, native } = useStore();
  const { board, orgs } = s;
  const { notifyTasks, notifyJobs, activeUsername } = s.settings;

  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5 * 60_000);
    return () => clearInterval(id);
  }, []);
  const day = new Date(now).getHours() >= MORNING ? dayKey(now) : '';
  useEffect(() => {
    if (!native || !notifyTasks || !day || board === EMPTY_BOARD || localStorage.getItem(TOLD) === day) return;
    localStorage.setItem(TOLD, day);
    const due = dueTasks(board, new Date());
    if (!due.length) return;
    if (document.hasFocus()) {
      act.toast(due.length === 1 ? `${taskKey(board, due[0])} is due: ${due[0].title}` : `${plural(due.length, 'task is', 'tasks are')} due`, 'ok', { label: 'Show', run: () => (due.length === 1 ? act.askPage({ what: 'openTask', view: 'tasks', id: due[0].id }) : act.showView('tasks')) });
    } else act.tell({ what: 'tasks', ids: due.map((t) => t.id) });
  }, [native, notifyTasks, day, board, act]);

  const org = orgs.find((o) => o.username === activeUsername);
  const asleep = !org || ['expired', 'relogin', 'down', 'signing'].includes(org.status);
  const { username, target, name } = org ?? {};
  const prod = isProd(org);
  useEffect(() => {
    if (!native || !notifyJobs || asleep || !username || !target || !name) return;
    let stop = false;
    const look = async () => {
      if (prod && prodLocked()) return;
      const all = seen();
      const save = (at: string) => localStorage.setItem(SEEN, JSON.stringify({ ...seen(), [username]: at }));
      // The first time, only what fails from now on.
      if (!all[username]) return save(new Date().toISOString());
      try {
        const r = await (await getBackend()).loyaltyRead(target, [failedJobsQuery(all[username], Date.now())]);
        const found = failedJobs((r.result as Answer[])[0]?.records ?? []);
        if (stop || !found) return;
        save(found.newest);
        const label = noticeName(name, username);
        if (document.hasFocus()) {
          act.toast(`${plural(found.classes.length, 'Apex job', 'Apex jobs')} failed in ${label}`, 'error', { label: 'Show', run: () => act.showView('jobs') });
        } else act.tell({ what: 'jobs', org: label, classes: found.classes });
      } catch {
        /* the next look tries again */
      }
    };
    look();
    const id = setInterval(look, JOBS_EVERY);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [native, notifyJobs, asleep, username, target, name, prod, act]);
}
