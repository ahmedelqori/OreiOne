// The Personalization page: Salesforce Personalization, in the org itself. Its older namesake, Marketing Cloud
// Personalization, is in InteractionStudio.tsx.

import { RefreshCw } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { queryAll } from '../lib/direct';
import { isAbsent, readPersonalization, type Reading } from '../lib/personalization';
import { refreshProps } from '../lib/refresh';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { useAsk, type Asked } from './MarketingParts';
import { NoConnection, PageShell, PickHint, RunError, SHEETS, Working } from './Page';
import { Tabs } from './Panels';
import { PersonalizationCompare } from './PersonalizationCompare';
import { InOrg } from './PersonalizationOrg';
import { TryIt } from './PersonalizationTry';
import { IconButton, SecondaryButton, sheet } from './ui';

const TABS = [
  { key: 'org', label: 'In this org' },
  { key: 'try', label: 'Try it' },
  { key: 'compare', label: 'Compare' },
] as const;
type Tab = (typeof TABS)[number]['key'];

export function PersonalizationView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const { mac } = useUi();
  const org = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  const [tab, setTab] = useState<Tab>('org');
  const [round, setRound] = useState(0);
  // A tab starts reading once it's opened, and keeps what it has while another one shows.
  const opened = useRef(new Set<Tab>());
  if (visible) opened.current.add(tab);
  const panel = (key: Tab, content: ReactNode) =>
    opened.current.has(key) && (
      <div key={key} role="tabpanel" aria-label={TABS.find((x) => x.key === key)!.label} style={{ flex: '1 1 auto', minWidth: 0, minHeight: 0, display: tab === key ? 'flex' : 'none' }}>
        {content}
      </div>
    );
  return (
    <PageShell
      visible={visible}
      title="Personalization"
      org={org ?? undefined}
      sub={org ? undefined : 'No active connection'}
      bare={!!org}
      right={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Tabs items={[...TABS]} value={tab} onChange={setTab} label="Personalization" />
          {org && (
            <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Read this org again' })} onClick={() => setRound((n) => n + 1)}>
              <RefreshCw size={14} />
            </IconButton>
          )}
        </div>
      }
    >
      {org ? <OrgTabs key={org.username} org={org} on={visible} tab={tab} round={round} panel={panel} /> : <NoConnection what="see its personalization" />}
    </PageShell>
  );
}

function OrgTabs({ org, on, tab, round, panel }: { org: Org; on: boolean; tab: Tab; round: number; panel: (key: Tab, content: ReactNode) => ReactNode }) {
  const got = useAsk<Reading>(on, round, () => readPersonalization((soql) => queryAll(org, soql)));
  // Which one is open, or being tried, is asked for from both tabs.
  const [picked, setPicked] = useState<{ kind: string; id: string } | null>(null);
  return (
    <>
      {panel('org', <Ready of={got} org={org}>{(r) => <InOrg org={org} reading={r} busy={got.busy} picked={picked} onPick={setPicked} />}</Ready>)}
      {panel('try', <Ready of={got} org={org}>{(r) => <TryIt org={org} reading={r} />}</Ready>)}
      {panel('compare', <Ready of={got} org={org}>{(r) => <PersonalizationCompare org={org} reading={r} on={on && tab === 'compare'} />}</Ready>)}
    </>
  );
}

/** What the org has, or why it can't be shown. */
function Ready({ of, org, children }: { of: Asked<Reading>; org: Org; children: (r: Reading) => ReactNode }) {
  const { t } = useUi();
  if (of.data && (of.error === null || of.busy)) return <>{children(of.data)}</>;
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        {of.busy || of.error === null ? (
          <Working />
        ) : isAbsent(of.error) ? (
          <PickHint title={`${org.name} has no Salesforce Personalization that you can see`}>
            <span>It’s a licence of its own, on top of Data Cloud. If your org has it, you need one of its permission sets. Interaction Studio, under Marketing Cloud Engagement, works without it.</span>
            <SecondaryButton onClick={of.again} style={{ alignSelf: 'flex-start', height: 26, marginTop: 4, fontSize: 12.5 }}>Try again</SecondaryButton>
          </PickHint>
        ) : (
          <div style={{ padding: 16 }}><RunError error={of.error} org={org} onRetry={of.again} /></div>
        )}
      </div>
    </div>
  );
}
