// The Pardot page (Marketing Cloud Account Engagement): reads an account through its API, its CSV exports or a
// saved reading, shows what's in it, and audits it. It has a connection of its own, and it never changes anything.

import { FileDown } from 'lucide-react';
import { useState } from 'react';
import { holdAssets } from '../lib/asset-store';
import { heldFrom, savedText, type Reading } from '../lib/pardot';
import type { Trials } from '../lib/pardot-audit';
import { resultName } from '../lib/soql';
import { useStore } from '../state/store';
import { MenuButton, PageShell, useRemembered } from './Page';
import { Tabs } from './Panels';
import { PardotAudit } from './PardotAudit';
import { PardotInventory } from './PardotInventory';
import { PardotRead } from './PardotRead';

const TABS = [
  { key: 'read', label: 'Read' },
  { key: 'inventory', label: 'What’s there' },
  { key: 'audit', label: 'Audit' },
] as const;
type Tab = (typeof TABS)[number]['key'];

export function PardotView({ visible }: { visible: boolean }) {
  const { act } = useStore();
  const [reading, setReading] = useState<Reading | null>(null);
  const [saved, setSaved] = useState(true);
  const [trials, setTrials] = useState<Trials>({});
  const [busy, setBusy] = useState(false);
  const [prefs, savePrefs] = useRemembered<{ tab: Tab }>('mdivo-sf.pardot', (raw) => ({ tab: TABS.find((x) => x.key === (raw as { tab?: string } | null)?.tab)?.key ?? 'read' }));
  const tab = reading ? prefs.tab : 'read';

  const take = (r: Reading | null, fresh = false) => {
    setReading(r);
    setSaved(!r || fresh);
    // An address that was tried belongs to the account it was in.
    if (!r || fresh || r.name !== reading?.name) setTrials({});
    // For the page that plans the move.
    holdAssets('pardot', r && heldFrom(r));
  };
  const save = async () => {
    if (reading && (await act.saveFile(resultName(`Pardot ${reading.name}`, new Date()), 'json', savedText(reading)))) setSaved(true);
  };
  const show = (key: Tab) => ({ flex: '1 1 auto', minHeight: 0, display: tab === key ? 'flex' : 'none', flexDirection: 'column' as const });
  return (
    <PageShell
      visible={visible}
      title="Pardot"
      sub={reading && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{reading.name}{saved ? '' : ' · not saved'}</span>}
      bare
      right={
        reading && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <Tabs items={[...TABS]} value={tab} onChange={(next) => savePrefs({ tab: next })} label="Pardot" />
            <MenuButton
              Icon={FileDown}
              label="Reading"
              items={[
                { label: 'Save it to a file, to open again', onPick: () => void save(), disabled: busy },
                { label: saved ? 'Close it' : 'Close it without saving', onPick: () => take(null), danger: !saved, disabled: busy },
              ]}
            />
          </div>
        )
      }
    >
      <div role="tabpanel" aria-label="Read" style={show('read')}>
        <PardotRead visible={visible && tab === 'read'} reading={reading} onRead={take} onBusy={setBusy} onShow={() => savePrefs({ tab: 'inventory' })} />
      </div>
      {reading && (
        <>
          <div role="tabpanel" aria-label="What’s there" style={show('inventory')}>
            <PardotInventory key={reading.name} visible={visible && tab === 'inventory'} reading={reading} />
          </div>
          <div role="tabpanel" aria-label="Audit" style={show('audit')}>
            <PardotAudit visible={visible && tab === 'audit'} reading={reading} trials={trials} onTrials={setTrials} />
          </div>
        </>
      )}
    </PageShell>
  );
}
