// Where a move from Marketing Cloud Engagement starts: one or several signed-in business units, read in one go. It
// only reads. Of rows only counts are kept.

import { useEffect, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { readEngagement } from '../lib/migration-eng-load';
import type { Source } from '../lib/migration';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { useRead } from './ConsentParts';
import { Hint } from './DataIO';
import { Check, count } from './MigrateParts';
import { ErrorAlert } from './Page';
import { PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

/** `again`: for a move that has it already. What isn't read then stays as it was. */
export function EngagementPicker({ visible, again = false, onPick }: { visible: boolean; again?: boolean; onPick: (s: Source) => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const accounts = useRead(visible ? 'accounts' : null, async () => (await getBackend()).marketingAccounts());
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [got, setGot] = useState<Source | null>(null);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  const list = accounts.value ?? [];
  const chosen = list.filter((a) => !off.has(a.name));
  const read = async () => {
    setBusy('Starting');
    setError('');
    setGot(null);
    try {
      const s = await readEngagement(await getBackend(), chosen, (words) => !gone.current && setBusy(words));
      if (gone.current) return;
      if (!s.assets.length) setError(`Nothing could be read. ${s.eng?.unread.slice(0, 2).join(' ') ?? ''}`);
      else if (s.eng?.unread.length) setGot(s);
      else onPick(s);
    } catch (e) {
      if (!gone.current) setError(errorText(e));
    }
    if (!gone.current) setBusy('');
  };
  return (
    <div style={{ ...sheet(t), boxShadow: 'none', gap: 10, padding: '12px 16px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <span style={{ flex: '1 1 220px', fontSize: 13, lineHeight: 1.45 }}>
          <strong style={{ display: 'block', fontWeight: 600 }}>Marketing Cloud Engagement</strong>
          <Hint tone={accounts.error !== undefined ? 'amber' : undefined}>{accounts.error !== undefined ? `The accounts can’t be read: ${errorText(accounts.error)}` : accounts.loading ? 'Looking for accounts…' : list.length ? 'Journeys, data extensions, queries, content and senders. It only reads, and keeps no rows.' : 'No account is signed in yet. Sign in on the Marketing Cloud page, then come back.'}</Hint>
        </span>
        {list.length ? <PrimaryButton disabled={!!busy || !chosen.length} onClick={() => void read()}>{busy ? 'Reading…' : `Read ${chosen.length === 1 ? 'it' : count(chosen.length, 'account', 'accounts')}`}</PrimaryButton> : !accounts.loading && <SecondaryButton onClick={() => act.showView('marketing')}>Open Marketing Cloud</SecondaryButton>}
      </div>
      {list.map((a) => <Check key={a.name} on={!off.has(a.name)} disabled={!!busy} onChange={(on) => setOff((x) => { const n = new Set(x); if (on) n.delete(a.name); else n.add(a.name); return n; })}>{a.name}{a.mid ? `, business unit ${a.mid}` : ''}</Check>)}
      {again && off.size > 0 && <Hint>What the move has from an account that isn’t ticked stays as it is.</Hint>}
      {busy && <Hint><Spinner size={11} /> {busy}…</Hint>}
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {got && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Hint tone="amber">{count(got.assets.length, 'thing was', 'things were')} read. {count(got.eng!.unread.length, 'part', 'parts')} couldn’t be, or not whole{again ? '. What the move had of those stays' : ''}:</Hint>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.5, maxHeight: 140, overflowY: 'auto' }}>{got.eng!.unread.map((u, i) => <li key={i} style={{ overflowWrap: 'anywhere' }}>{u}</li>)}</ul>
          <div style={{ display: 'flex', gap: 8 }}><PrimaryButton onClick={() => onPick(got)}>Go on without it</PrimaryButton><SecondaryButton onClick={() => void read()}>Read again</SecondaryButton></div>
        </div>
      )}
    </div>
  );
}
