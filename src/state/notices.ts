// Watches for what's worth telling while OreiOne is open: tasks that are due,
// Apex jobs that fail in the active org, data streams that fail or go quiet in
// the orgs picked on the Data Cloud page, Data Cloud credits (credit-watch.ts), and the daily
// pictures of Marketing Cloud (marketing-pictures.ts). In front it's a message in the window;
// behind other apps, a system notification.

import { useEffect, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { noDataCloud, readStreams, watch } from '../lib/datacloud';
import type { Answer } from '../lib/loyalty';
import { dueTasks, failedJobs, failedJobsQuery, type Looked } from '../lib/notices';
import { noticeName, plural } from '../lib/orgs';
import { isProd, prodLocked } from '../lib/prod-lock';
import { dayKey } from '../lib/reminders';
import { alertsOn, keepStreams, seenStreams, setAlerts } from '../lib/stream-alerts';
import { EMPTY_BOARD, taskKey } from '../lib/tasks';
import { useCreditWatch } from './credit-watch';
import { useMarketingPictures } from './marketing-pictures';
import { onCheck } from './notes';
import { useStore } from './store';

const JOBS_EVERY = 5 * 60_000;
const STREAMS_EVERY = 10 * 60_000;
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
  useCreditWatch();
  useMarketingPictures();

  // Backups and releases: the core tells how they ended.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let over = false;
    getBackend()
      .then((b) => b.onNote((n) => act.note(n)))
      .then((off) => (over ? off() : (stop = off)))
      .catch(() => {});
    return () => {
      over = true;
      stop?.();
    };
  }, [act]);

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
    const one = due.length === 1 ? due[0] : null;
    act.note({ ok: true, title: one ? `${taskKey(board, one)} is due` : `${due.length} tasks are due`, text: due.map((t) => t.title).join(', '), view: 'tasks', ask: one ? { what: 'openTask', view: 'tasks', id: one.id } : undefined });
    if (document.hasFocus()) {
      act.toast(due.length === 1 ? `${taskKey(board, due[0])} is due: ${due[0].title}` : `${plural(due.length, 'task is', 'tasks are')} due`, 'ok', { label: 'Show', run: () => (due.length === 1 ? act.askPage({ what: 'openTask', view: 'tasks', id: due[0].id }) : act.showView('tasks')) });
    } else act.tell({ what: 'tasks', ids: due.map((t) => t.id) });
  }, [native, notifyTasks, day, board, act]);

  const activeOrg = useRef(activeUsername);
  activeOrg.current = activeUsername;
  const org = orgs.find((o) => o.username === activeUsername);
  const asleep = !org || ['expired', 'relogin', 'down', 'signing'].includes(org.status);
  const { username, target, name } = org ?? {};
  const prod = isProd(org);
  useEffect(() => {
    if (!notifyJobs || asleep || !username || !target || !name) return;
    let stop = false;
    const look = async (): Promise<Looked[]> => {
      if (prod && prodLocked()) return [];
      const looked = (ok: boolean) => [{ what: `failed Apex jobs in ${noticeName(name, username)}`, ok }];
      const all = seen();
      const save = (at: string) => localStorage.setItem(SEEN, JSON.stringify({ ...seen(), [username]: at }));
      // The first time, only what fails from now on.
      if (!all[username]) {
        save(new Date().toISOString());
        return looked(true);
      }
      try {
        const r = await (await getBackend()).loyaltyRead(target, [failedJobsQuery(all[username], Date.now())]);
        const found = failedJobs((r.result as Answer[])[0]?.records ?? []);
        if (stop || !found) return looked(true);
        save(found.newest);
        const label = noticeName(name, username);
        act.note({ ok: false, title: `${plural(found.classes.length, 'Apex job', 'Apex jobs')} failed`, text: `${label}: ${[...new Set(found.classes)].join(', ')}`, view: 'jobs', org: username });
        if (document.hasFocus()) {
          act.toast(`${plural(found.classes.length, 'Apex job', 'Apex jobs')} failed in ${label}`, 'error', { label: 'Show', run: () => act.showView('jobs') });
        } else act.tell({ what: 'jobs', org: label, classes: found.classes });
        return looked(true);
      } catch {
        // The next look tries again.
        return looked(false);
      }
    };
    const off = onCheck(look);
    if (native) void look();
    const id = native ? setInterval(look, JOBS_EVERY) : undefined;
    return () => {
      stop = true;
      off();
      clearInterval(id);
    };
  }, [native, notifyJobs, asleep, username, target, name, prod, act]);

  const all = useRef(orgs);
  all.current = orgs;
  useEffect(() => {
    let busy: Promise<Looked[]> | null = null;
    const look = () => (busy ??= readAll().finally(() => (busy = null)));
    const readAll = async (): Promise<Looked[]> => {
      const looked: Looked[] = [];
      for (const o of all.current) {
        if (!alertsOn(o.username) || ['expired', 'relogin', 'down', 'signing'].includes(o.status) || (isProd(o) && prodLocked())) continue;
        try {
          const b = await getBackend();
          const streams = await readStreams((offset, limit) => b.datacloudStreams(o.target, offset, limit), () => {}, () => false);
          // Turned off while it read.
          if (!alertsOn(o.username)) continue;
          const { next, failed, quiet } = watch(seenStreams(o.username), streams, Date.now());
          keepStreams(o.username, next);
          const label = noticeName(o.name, o.username);
          looked.push({ what: `data streams in ${label}`, ok: true });
          if (!failed.length && !quiet.length) continue;
          const names = (list: typeof failed) => list.map((x) => x.label.slice(0, 100));
          const words = [failed.length && `${plural(failed.length, 'data stream', 'data streams')} failed`, quiet.length && `${plural(quiet.length, 'data stream', 'data streams')} went quiet`].filter(Boolean).join(', ');
          act.note({ ok: false, title: words, text: `${label}: ${names([...failed, ...quiet]).join(', ')}`, view: 'datacloud', org: o.username });
          if (document.hasFocus()) act.toast(`${words} in ${label}`, 'error', o.username === activeOrg.current ? { label: 'Show', run: () => act.showView('datacloud') } : undefined);
          else act.tell({ what: 'streams', org: label, failed: names(failed), quiet: names(quiet) });
        } catch (e) {
          if (noDataCloud(e)) setAlerts(o.username, false);
          // Another error: the next look tries again.
          else looked.push({ what: `data streams in ${noticeName(o.name, o.username)}`, ok: false });
        }
      }
      return looked;
    };
    const off = onCheck(look);
    const id = native ? setInterval(look, STREAMS_EVERY) : undefined;
    return () => {
      off();
      clearInterval(id);
    };
  }, [native, act]);
}
