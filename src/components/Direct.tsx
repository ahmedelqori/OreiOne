// What the pages that change an org through its own APIs share: the question
// before anything goes to production, asked once for each org while the app runs.

import { useCallback, useState, type ReactNode } from 'react';
import type { Method, Pair } from '../lib/api-client';
import { request } from '../lib/direct';
import { isSfError, type Org, type ProductionOrg } from '../lib/types';
import { DialogTitle } from './BackupParts';
import { Footer, Modal } from './Dialogs';
import { ProductionNote } from './ReleaseParts';
import { PrimaryButton, SecondaryButton } from './ui';

/** Production orgs agreed to, by username. */
const agreed = new Map<string, string>();

export type Send = (method: Method, path: string, body?: unknown, headers?: Pair[]) => Promise<unknown>;

/** `what` says what's about to change, in the question. The dialog goes in the page. */
export function useSend(org: Org, what: string): [Send, ReactNode] {
  const [ask, setAsk] = useState<{ production: ProductionOrg; answer: (yes: boolean) => void } | null>(null);
  const send = useCallback<Send>(
    async (method, path, body, headers) => {
      try {
        return await request(org, method, path, body, agreed.get(org.username) ?? null, headers);
      } catch (e) {
        if (!(isSfError(e) && e.kind === 'production' && e.production)) throw e;
        const production = e.production;
        const yes = await new Promise<boolean>((answer) => setAsk({ production, answer }));
        setAsk(null);
        if (!yes) throw { kind: 'cancelled', message: 'Nothing was changed.', name: null };
        agreed.set(org.username, production.confirm);
        return request(org, method, path, body, production.confirm, headers);
      }
    },
    [org],
  );
  const dialog = ask && (
    <Modal labelledBy="direct-ask" onClose={() => ask.answer(false)}>
      <DialogTitle id="direct-ask" title="Change production?" onClose={() => ask.answer(false)} />
      <div style={{ padding: '0 24px' }}>
        <ProductionNote ask={ask.production} org={org}>{what}</ProductionNote>
      </div>
      <Footer>
        <SecondaryButton onClick={() => ask.answer(false)}>Cancel</SecondaryButton>
        <PrimaryButton danger onClick={() => ask.answer(true)}>Change production</PrimaryButton>
      </Footer>
    </Modal>
  );
  return [send, dialog];
}

export const cancelled = (e: unknown) => isSfError(e) && e.kind === 'cancelled';
