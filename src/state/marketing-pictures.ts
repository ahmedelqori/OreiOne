// Takes a picture of the setup of Marketing Cloud accounts once a day, for those where the
// person switched that on in the What changed tab, and leaves a note in the bell when something
// changed. It only runs while OreiOne is open. Called by notices.ts.

import { useEffect } from 'react';
import { getBackend } from '../lib/backend';
import { choices, choose, headline, savePicture, sinceWords } from '../lib/mc-picture';
import { dayKey } from '../lib/reminders';
import { useStore } from './store';

/** How often it asks whether today's picture is still due. */
const EVERY = 30 * 60_000;

export function useMarketingPictures() {
  const { act, native } = useStore();
  useEffect(() => {
    if (!native) return;
    let busy = false;
    const look = async () => {
      const today = dayKey(Date.now());
      const due = Object.entries(choices()).filter(([, c]) => c.daily && c.folder && c.last !== today);
      if (busy || !due.length) return;
      busy = true;
      try {
        const b = await getBackend();
        const accounts = await b.marketingAccounts();
        for (const [name, c] of due) {
          const account = accounts.find((a) => a.name === name);
          if (!account) continue;
          try {
            const got = await savePicture(b, account, c.folder, true);
            choose(name, { last: today });
            if (got.before?.compared.changes.length) act.note({ ok: true, title: `Changes in ${name}`, text: headline(got.before.compared, sinceWords(got.before.kept.at)), view: 'marketing' });
          } catch {
            // The next look tries again.
          }
        }
      } catch {
        // The accounts couldn't be read: the next look tries again.
      } finally {
        busy = false;
      }
    };
    void look();
    const id = setInterval(() => void look(), EVERY);
    return () => clearInterval(id);
  }, [native, act]);
}
