// “What happened” on Consent, Check a person: every change of their consent, newest first.

import { allSubs, statusOf, statusWords, type Sub, type Who } from '../lib/consent';
import { historySql, howWords, MOST_CHANGES, readChanges, trailsOf, type Change } from '../lib/consent-history';
import { request } from '../lib/direct';
import type { Org } from '../lib/types';
import { full, Muted, RunErrorFor, runSql, useRead, when } from './ConsentParts';
import { Grid } from './Loyalty';
import { Section } from './Panels';

export function ConsentHistory({ org, who, at, subs, onRetry }: { org: Org; who: Who; /** Changes with every search. */ at: string; subs: Sub[] | null; onRetry: () => void }) {
  const read = useRead<{ trail: boolean; changes: Change[] }>(at, async () => {
    const trails = trailsOf(await request(org, 'GET', 'ssot/metadata?entityType=DataLakeObject'));
    const sql = historySql(who, trails);
    return { trail: trails.length > 0, changes: sql ? readChanges(await runSql(org, sql)) : [] };
  });
  const all = allSubs(subs, null, null);
  const named = (id: string) => all.find((s) => s.id.slice(0, 15) === id.slice(0, 15))?.name ?? (id || '—');
  const v = read.value;
  return (
    <Section title="What happened" aside="Each change the consent service recorded, newest first">
      {read.loading ? (
        <Muted>Reading the history…</Muted>
      ) : !v ? (
        <RunErrorFor what="the history" error={read.error} org={org} onRetry={onRetry} />
      ) : !v.trail ? (
        <Muted>Data Cloud has no consent history in this org: its audit trail stream isn’t there or isn’t active.</Muted>
      ) : !v.changes.length ? (
        <Muted>No change was recorded for this address or number. Changes from before the history was switched on aren’t in it.</Muted>
      ) : (
        <Grid
          head={['When', 'Subscription', 'Address or number', 'It became', 'Where it came from']}
          rows={v.changes.map((c, i) => ({
            key: `${i} ${c.at}`,
            cells: [when(c.at) || '—', full(named(c.sub)), full(c.value), `${statusWords(c.status)}${c.asked && statusOf(c.asked) !== statusOf(c.status) ? `, asked for ${statusWords(c.asked).toLowerCase()}` : ''}`, full(howWords(c))],
          }))}
        />
      )}
      {v?.changes.length === MOST_CHANGES && <Muted>The newest {MOST_CHANGES} are shown.</Muted>}
    </Section>
  );
}
