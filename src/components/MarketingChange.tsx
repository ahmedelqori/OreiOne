// What the pages that change something in Marketing Cloud share: whether this app may change
// an account, which is off until the person switches it on, and the question before each change,
// which names the account and its business unit. The core checks both again.

import { useCallback, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { yesFor, type McAccount } from '../lib/marketing';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Labeled } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { ErrorAlert } from './Page';
import { fieldStyle, PrimaryButton, SecondaryButton, Spinner, Switch } from './ui';

export interface Question {
  title: string;
  /** What changes, and what that does to people. */
  body: ReactNode;
  /** The button that says yes, like "Publish version 5". */
  button: string;
  danger?: boolean;
}

/** Asks before a change, and gives the yes the core wants for it. Without a yes it throws `cancelled`.
 *  The dialog goes in the page. `onAccounts` gets the accounts again once changes were switched on. */
export function useMarketingChange(account: McAccount | null, onAccounts: (all: McAccount[]) => void): [(q: Question) => Promise<string>, ReactNode] {
  const [asking, setAsking] = useState<{ q: Question; account: McAccount; answer: (yes: string | null) => void } | null>(null);
  const ask = useCallback(
    async (q: Question) => {
      if (!account) throw { kind: 'cancelled', message: 'Nothing was changed.', name: null };
      const yes = await new Promise<string | null>((answer) => setAsking({ q, account, answer }));
      setAsking(null);
      if (yes === null) throw { kind: 'cancelled', message: 'Nothing was changed.', name: null };
      return yes;
    },
    [account],
  );
  if (!asking) return [ask, null];
  const { q, answer } = asking;
  const no = () => answer(null);
  if (!asking.account.changes || asking.account.mid === null)
    return [
      ask,
      <AllowChanges
        key="allow"
        account={asking.account}
        onClose={no}
        onDone={(all) => {
          onAccounts(all);
          const now = all.find((a) => a.name === asking.account.name);
          if (now) setAsking({ ...asking, account: now });
          else no();
        }}
      />,
    ];
  return [
    ask,
    <Modal key="ask" labelledBy="mc-change" onClose={no}>
      <DialogTitle id="mc-change" title={q.title} sub={<Where account={asking.account} />} onClose={no} />
      <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13, lineHeight: 1.5 }}>{q.body}</div>
      <Footer>
        <SecondaryButton onClick={no}>Cancel</SecondaryButton>
        <PrimaryButton danger={q.danger} onClick={() => answer(yesFor(asking.account))}>{q.button}</PrimaryButton>
      </Footer>
    </Modal>,
  ];
}

/** The account and the business unit a question is about. */
function Where({ account }: { account: McAccount }) {
  const { t } = useUi();
  return <>In <strong style={{ color: t.text }}>{account.name}</strong>, business unit <strong style={{ color: t.text }}>{account.mid}</strong></>;
}

/** Switches changes on for an account. It asks for the business unit's number when OreiOne doesn't have it. */
export function AllowChanges({ account, onDone, onClose }: { account: McAccount; onDone: (all: McAccount[]) => void; onClose: () => void }) {
  const { t } = useUi();
  const [on, setOn] = useState(false);
  const [mid, setMid] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const missing = account.mid === null;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onDone(await (await getBackend()).marketingAllowChanges(account.name, true, mid));
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return (
    <Modal labelledBy="mc-allow" onClose={onClose}>
      <DialogTitle id="mc-allow" title={`Let OreiOne change things in ${account.name}?`} sub="Until now it only reads there. Every change still asks first, and names this account." onClose={onClose} />
      <form
        id="mc-allow-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (on && !busy) void save();
        }}
        style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        {missing && (
          <Labeled label="The business unit’s MID, a number in Setup under Business Units">
            <input value={mid} onChange={(e) => setMid(e.target.value)} inputMode="numeric" autoComplete="off" spellCheck={false} style={{ ...fieldStyle(t), width: '100%' }} />
          </Labeled>
        )}
        <Switch on={on} onClick={() => setOn(!on)} title="This app may change things in this account" hint={missing ? 'For the business unit with this MID.' : `For the business unit ${account.mid}. You can switch it off again at any time.`} />
        {error !== null && <ErrorAlert>{errorText(error)}</ErrorAlert>}
      </form>
      <Footer>
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton type="submit" form="mc-allow-form" disabled={!on || busy || (missing && !mid.trim())}>{busy && <Spinner size={12} color="currentColor" />} Continue</PrimaryButton>
      </Footer>
    </Modal>
  );
}
