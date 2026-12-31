// What the pages that change an org through its own APIs share: the question
// before anything goes to production, asked once for each org while the app runs.

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { Method, Pair } from '../lib/api-client';
import { question, request } from '../lib/direct';
import { isSfError, type Org, type ProductionOrg } from '../lib/types';
import { DialogTitle } from './BackupParts';
import { Footer, Modal } from './Dialogs';
import { ProductionNote } from './ReleaseParts';
import { PrimaryButton, SecondaryButton } from './ui';

/** Production orgs agreed to, by username. */
const agreed = new Map<string, string>();

/** Runs something else that can change the org, with the same question. `confirmed` goes to Rust. */
export type Guard = <T>(run: (confirmed: string | null) => Promise<T>) => Promise<T>;
export type Send = (method: Method, path: string, body?: unknown, headers?: Pair[]) => Promise<unknown>;

/** Runs something that can change the org, again with the person's yes when it's production.
 *  `what` says what's about to change, in the question. The dialog goes in the page. */
export function useConfirm(org: Org, what: string): [Guard, ReactNode] {
  const [ask, setAsk] = useState<{ about: ProductionOrg; answer: (yes: boolean) => void } | null>(null);
  const [asking] = useState(() => question<ProductionOrg>(setAsk));
  useEffect(() => { asking.open(); return asking.close; }, [asking]);
  const confirm = useCallback(
    async <T,>(run: (confirmed: string | null) => Promise<T>): Promise<T> => {
      try {
        return await run(agreed.get(org.username) ?? null);
      } catch (e) {
        if (!(isSfError(e) && e.kind === 'production' && e.production)) throw e;
        const answer = await asking.ask(e.production);
        if (answer !== 'yes') throw { kind: 'cancelled', message: answer === 'left' ? 'You left before you said yes, so nothing was changed.' : 'Nothing was changed.', name: null };
        agreed.set(org.username, e.production.confirm);
        return run(e.production.confirm);
      }
    },
    [org, asking],
  );
  const dialog = ask && (
    <Modal labelledBy="direct-ask" onClose={() => ask.answer(false)}>
      <DialogTitle id="direct-ask" title="Change production?" onClose={() => ask.answer(false)} />
      <div style={{ padding: '0 24px' }}>
        <ProductionNote ask={ask.about} org={org}>{what}</ProductionNote>
      </div>
      <Footer>
        <SecondaryButton onClick={() => ask.answer(false)}>Cancel</SecondaryButton>
        <PrimaryButton danger onClick={() => ask.answer(true)}>Change production</PrimaryButton>
      </Footer>
    </Modal>
  );
  return [confirm, dialog];
}

/** The same for one request at a time, and the question itself for what isn't a request. */
export function useSend(org: Org, what: string): [Send, ReactNode, Guard] {
  const [confirm, dialog] = useConfirm(org, what);
  const send = useCallback<Send>((method, path, body, headers) => confirm((yes) => request(org, method, path, body, yes, headers)), [confirm, org]);
  return [send, dialog, confirm];
}

export const cancelled = (e: unknown) => isSfError(e) && e.kind === 'cancelled';
