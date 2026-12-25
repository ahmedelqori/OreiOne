// The Tableau Next page: its tabs, the log under them, and what they remember. Deploy is in
// TableauDeploy.tsx, the others in TableauExplore.tsx and TableauTools.tsx.

import { useCallback, useEffect, useState } from 'react';
import { getBackend } from '../lib/backend';
import { addLine, type LogLine } from '../lib/tableau';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { NoConnection, PageShell, useRemembered } from './Page';
import { Tabs } from './Panels';
import { TableauDeploy } from './TableauDeploy';
import { CheckTab, Explore, useWorkspace, type Look } from './TableauExplore';
import { TableauLog, type Say } from './TableauLog';
import { Backups, Numbers, SqlTab, type NumbersPreset } from './TableauTools';

const TABS = [
  { key: 'deploy', label: 'Deploy' },
  { key: 'explore', label: 'Explore' },
  { key: 'check', label: 'Check' },
  { key: 'numbers', label: 'Numbers' },
  { key: 'sql', label: 'SQL' },
  { key: 'backups', label: 'Backups' },
] as const;
type Tab = (typeof TABS)[number]['key'];

export function TableauView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  const [preset, setPreset] = useState<NumbersPreset | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const [open, setOpen] = useState(false);
  const say = useCallback<Say>((text, error) => {
    setOpen(true);
    setLog((l) => addLine(l, { at: Date.now(), text, state: error ? 'failed' : 'step', error }));
  }, []);
  useEffect(() => {
    let gone = false;
    let stop: (() => void) | undefined;
    getBackend()
      .then((b) => b.onTableauLog((line) => setLog((l) => addLine(l, { ...line, at: Date.now() }))))
      .then((f) => (gone ? f() : (stop = f)));
    return () => {
      gone = true;
      stop?.();
    };
  }, []);
  const [prefs, savePrefs] = useRemembered<{ tab: Tab; workspaces: Record<string, string> }>('mdivo-sf.tableau', (raw) => {
    const r = (raw ?? {}) as { tab?: unknown; workspaces?: unknown };
    return { tab: TABS.find((x) => x.key === r.tab)?.key ?? 'deploy', workspaces: r.workspaces && typeof r.workspaces === 'object' ? (r.workspaces as Record<string, string>) : {} };
  });
  const { tab } = prefs;
  const onName = (username: string, name: string) => savePrefs((p) => ({ workspaces: { ...p.workspaces, [username]: name } }));
  return (
    <PageShell
      visible={visible}
      title="Tableau Next"
      org={active}
      bare={!!active}
      right={<Tabs items={[...TABS]} value={tab} onChange={(next) => savePrefs({ tab: next })} label="Tableau Next" />}
      foot={active && <TableauLog log={log} open={open} onOpen={setOpen} onClear={() => setLog((l) => l.filter((x) => x.state === 'running'))} />}
    >
      {active ? (
        <>
          {/* Not keyed by org: a deployment goes on when the active connection changes. */}
          <TableauDeploy
            visible={visible && tab === 'deploy'}
            active={active}
            names={prefs.workspaces}
            onName={onName}
            log={log}
            say={say}
            onNumbers={(model, other) => {
              setPreset({ model, other });
              savePrefs({ tab: 'numbers' });
            }}
          />
          <WorkspaceTabs
            key={active.username}
            visible={visible}
            tab={tab}
            onTab={(next) => savePrefs({ tab: next })}
            org={active}
            name={prefs.workspaces[active.username] ?? ''}
            onName={(name) => onName(active.username, name)}
            preset={preset}
            say={say}
          />
        </>
      ) : (
        <NoConnection what="work with Tableau Next" />
      )}
    </PageShell>
  );
}

/** The tabs about one workspace. They stay mounted, so a long read or a result is still there after a look at another tab. */
function WorkspaceTabs({ visible, tab, onTab, org, name, onName, preset, say }: { visible: boolean; tab: Tab; onTab: (tab: Tab) => void; org: Org; name: string; onName: (name: string) => void; preset: NumbersPreset | null; say: Say }) {
  const ws = useWorkspace(org, visible && tab !== 'deploy', name, onName, say);
  const [look, setLook] = useState<Look>({ picked: null, search: '' });
  const on = (key: Tab) => visible && tab === key;
  return (
    <>
      <Explore visible={on('explore')} ws={ws} look={look} onLook={setLook} />
      <CheckTab
        visible={on('check')}
        ws={ws}
        onShow={(next) => {
          setLook(next);
          onTab('explore');
        }}
      />
      <Numbers visible={on('numbers')} ws={ws} preset={preset} />
      <SqlTab visible={on('sql')} ws={ws} />
      <Backups visible={on('backups')} ws={ws} />
    </>
  );
}
