// Reads the Digital Wallet once a day, for the orgs where the Credits tab's
// switch is on, and leaves a note in the bell when a share is passed or the pace
// runs out before the contract ends. Called by notices.ts.

import { useEffect, useRef } from 'react';
import { getBackend } from '../lib/backend';
import { warnings } from '../lib/credits';
import { keepReading, keepWallet, walletOf, watched } from '../lib/credits-store';
import type { Looked } from '../lib/notices';
import { normalizeWallet } from '../lib/orginfo';
import { noticeName } from '../lib/orgs';
import { isProd, prodLocked } from '../lib/prod-lock';
import { dayKey } from '../lib/reminders';
import { onCheck } from './notes';
import { useStore } from './store';

/** How often it asks whether today's look is still due. */
const EVERY = 30 * 60_000;

export function useCreditWatch() {
  const { s, act, native } = useStore();
  const { loaded } = s;
  const all = useRef(s.orgs);
  all.current = s.orgs;
  useEffect(() => {
    let busy: Promise<Looked[]> | null = null;
    const readAll = async (again: boolean): Promise<Looked[]> => {
      const looked: Looked[] = [];
      for (const username of watched()) {
        const org = all.current.find((o) => o.username === username);
        if (!org || ['expired', 'relogin', 'down', 'signing'].includes(org.status) || (isProd(org) && prodLocked())) continue;
        const today = dayKey(Date.now());
        if (!again && walletOf(username).checked === today) continue;
        const label = noticeName(org.name, username);
        try {
          const r = await (await getBackend()).orgWallet(org.target);
          const wallet = normalizeWallet(r.result);
          if (!wallet.available) throw new Error(wallet.message);
          // Switched off while it read.
          if (!walletOf(username).watch) continue;
          keepReading(username, wallet.cards, Date.now());
          const now = walletOf(username);
          const { notes, told } = warnings(wallet.cards, now.history, now, now.told);
          keepWallet(username, { told, checked: today });
          looked.push({ what: `Data Cloud credits in ${label}`, ok: true });
          for (const note of notes) {
            const ask = { what: 'credits', view: 'datacloud' } as const;
            act.note({ ok: false, title: note.title, text: `${label}: ${note.text}`, view: 'datacloud', ask });
            if (document.hasFocus()) act.toast(note.title, 'error', { label: 'Show', run: () => act.askPage(ask) });
          }
        } catch {
          // The next look tries again.
          looked.push({ what: `Data Cloud credits in ${label}`, ok: false });
        }
      }
      return looked;
    };
    const look = (again: boolean) => (busy ??= readAll(again).finally(() => (busy = null)));
    const off = onCheck(() => look(true));
    // Once the connections are listed.
    if (native && loaded) void look(false);
    const id = native ? setInterval(() => void look(false), EVERY) : undefined;
    return () => {
      off();
      clearInterval(id);
    };
  }, [native, loaded, act]);
}
