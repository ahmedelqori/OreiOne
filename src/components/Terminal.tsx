// The Terminal page: the person's own shell, in tabs that keep running while other
// pages show. The core starts the shells (src-tauri/src/terminal.rs).

import { Plus, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { PageShell, Placeholder, ToolButton } from './Page';
import type { Opening } from './TerminalScreen';
import { IconButton } from './ui';

const TerminalScreen = lazy(() => import('./TerminalScreen'));

export function TerminalView({ visible }: { visible: boolean }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const org = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  const [tabs, setTabs] = useState<(Opening & { key: number; name: string; ready?: boolean })[]>([]);
  const [on, setOn] = useState(0);
  const last = useRef(0);
  // The core's number for each tab's shell, once it runs.
  const shells = useRef(new Map<number, number>());

  const add = (typed = '') => {
    const key = ++last.current;
    setTabs((all) => [...all, { key, name: 'Opening…', typed, target: org?.target ?? null, cwd: (org && s.settings.projects[org.username]) || null }]);
    setOn(key);
  };
  const shell = (key: number, id: number, name: string | null) => {
    shells.current.set(key, id);
    setTabs((all) => all.map((x) => (x.key === key ? { ...x, name: name ?? 'No default org', ready: !!name } : x)));
  };
  const drop = (key: number) => {
    const i = tabs.findIndex((x) => x.key === key);
    shells.current.delete(key);
    setTabs((all) => all.filter((x) => x.key !== key));
    if (on === key) setOn((tabs[i + 1] ?? tabs[i - 1])?.key ?? 0);
  };
  const close = async (key: number, force = false) => {
    const id = shells.current.get(key);
    try {
      if (id === undefined || (await (await getBackend()).terminalClose(id, force))) drop(key);
      else act.toast('A command is still running in that terminal', 'error', { label: 'Close anyway', run: () => void close(key, true) });
    } catch (e) {
      act.toast(errorText(e), 'error');
    }
  };
  /** The name on a tab, with a number when an earlier one has the same. */
  const named = (i: number) => {
    const n = tabs.slice(0, i + 1).filter((x) => x.name === tabs[i].name).length;
    return n > 1 ? `${tabs[i].name} ${n}` : tabs[i].name;
  };
  const first = useRef(true);
  // One request opens one terminal, however often the effect runs before it's cleared.
  const taken = useRef<string | null>(null);
  useEffect(() => {
    const text = s.terminalRequest;
    const fresh = !!text && text !== taken.current;
    taken.current = text;
    if (!visible || (!first.current && !fresh)) return;
    first.current = false;
    if (fresh) act.set({ terminalRequest: null });
    add(text ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, s.terminalRequest]);

  return (
    <PageShell
      visible={visible}
      title="Terminal"
      sub={org ? undefined : ' '}
      org={org ?? undefined}
      right={
        <ToolButton Icon={Plus} onClick={() => add()}>
          New terminal
        </ToolButton>
      }
    >
      {tabs.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '7px 10px', borderBottom: `1px solid ${t.divider}`, overflowX: 'auto', flex: '0 0 auto' }}>
          <div role="tablist" aria-label="Terminals" style={{ display: 'flex', gap: 4 }}>
            {tabs.map((x, i) => (
              <div key={x.key} className={x.key === on ? undefined : 'od-act'} style={{ display: 'flex', alignItems: 'center', flex: '0 0 auto', height: 26, paddingRight: 2, borderRadius: t.rowRadius, background: x.key === on ? t.codeBg : 'transparent' }}>
                <button type="button" role="tab" aria-selected={x.key === on} onClick={() => setOn(x.key)} title={x.cwd ?? 'Your home folder'} style={{ height: 26, padding: '0 4px 0 10px', border: 0, background: 'transparent', color: x.key === on ? t.text : t.text2, fontSize: 12.5, whiteSpace: 'nowrap' }}>
                  {named(i)}
                </button>
                <IconButton label={`Close ${named(i)}`} style={{ width: 20, height: 20 }} onClick={() => void close(x.key)}>
                  <X size={12} strokeWidth={2} aria-hidden />
                </IconButton>
              </div>
            ))}
          </div>
        </div>
      )}
      <div style={{ position: 'relative', flex: '1 1 auto', minHeight: 0 }}>
        {!tabs.length && <Placeholder>No terminal is open. Press New terminal to start one.</Placeholder>}
        <Suspense fallback={<Placeholder>Opening the terminal…</Placeholder>}>
          {tabs.map((x) => (
            <TerminalScreen key={x.key} opening={x} visible={visible && x.key === on} onShell={(id, isDefault) => shell(x.key, id, isDefault ? (s.orgs.find((o) => o.target === x.target)?.name ?? x.target) : null)} />
          ))}
        </Suspense>
      </div>
      <div style={{ flex: '0 0 auto', padding: '7px 14px', borderTop: `1px solid ${t.divider}`, fontSize: 11.5, color: t.text2 }}>
        {tabs.find((x) => x.key === on)?.ready === false ? 'OreiOne sets no org here, so add --target-org to each sf command.' : 'sf commands use the org named on the tab.'} The production lock can’t stop what you type here.
      </div>
    </PageShell>
  );
}
