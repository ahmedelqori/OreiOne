// The window's frame: the title bar, and the strip of orgs on the left. The frame takes the
// colour of the org the pages run on, so production never looks like a sandbox.

import { CircleHelp, ExternalLink, LayoutGrid, Plus, Search, Settings as Gear } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { menuOrigin } from '../lib/menu';
import { CATS, DEFAULT_SORT, KINDS, STATUS, sortOrgs } from '../lib/orgs';
import { openOrgShortcut, paletteShortcut } from '../lib/palette';
import type { Org, WindowButtons } from '../lib/types';
import { useStore, type View } from '../state/store';
import { useUi } from '../theme/theme';
import { TONES, frameColors, type FrameColors } from '../theme/tokens';
import { ConnectionMenu } from './ConnectionMenu';
import { ReminderDot, useReminderNote } from './Pools';
import { RAIL_WIDTH, SidebarToggle } from './Sidebar';
import { OrgTile } from './ui';

/** Tall enough that its middle is level with the window buttons. */
const barHeight = (b: WindowButtons) => Math.max(40, Math.round(2 * b.centerY));

/** The org the open page runs on: none on Connections, which lists them all. */
export function useFrameOrg(): Org | null {
  const { s } = useStore();
  return s.view === 'connections' ? null : (s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null);
}

export function useFrame(): FrameColors {
  const { theme } = useUi();
  return frameColors(useFrameOrg()?.kind ?? null, theme);
}

export function TitleBar({ onSearch }: { onSearch: () => void }) {
  const { s, act } = useStore();
  const { t, mac } = useUi();
  const f = useFrame();
  const org = useFrameOrg();
  const expired = org?.status === 'expired';
  const button = { height: 28, padding: '0 8px', display: 'inline-flex', alignItems: 'center', gap: 6, border: 0, borderRadius: t.btnRadius, background: 'transparent', color: f.text2, fontSize: 12.5, whiteSpace: 'nowrap' } as const;
  return (
    <header
      data-tauri-drag-region
      className="od-frame"
      style={{ flex: `0 0 ${barHeight(s.buttons)}px`, boxSizing: 'border-box', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(200px, 460px) minmax(0, 1fr)', alignItems: 'center', alignContent: 'center', gap: 12, padding: `0 10px 0 ${mac ? s.buttons.right + 12 : 10}px`, color: f.text }}
    >
      <div data-tauri-drag-region style={{ display: 'flex' }}>
        <SidebarToggle style={{ color: f.text2 }} />
      </div>
      <button
        type="button"
        className="od-act"
        onClick={onSearch}
        aria-haspopup="dialog"
        style={{ height: 28, display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px', border: 0, borderRadius: t.btnRadius, background: f.field, color: f.text2, fontSize: 13, whiteSpace: 'nowrap' }}
      >
        <Search size={14} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto' }} />
        <span style={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis' }}>Go to a page, org or action</span>
        <span aria-hidden>{paletteShortcut(mac)}</span>
      </button>
      <div data-tauri-drag-region style={{ display: 'flex', justifyContent: 'flex-end', gap: 2 }}>
        {org && (
          <button
            type="button"
            className="od-act"
            onClick={() => act.openOrg(org)}
            disabled={expired}
            aria-label={`Open ${org.name} in browser`}
            aria-keyshortcuts={mac ? 'Shift+Meta+O' : 'Control+Shift+O'}
            title={expired ? 'This scratch org has expired' : `Open in browser (${openOrgShortcut(mac)})`}
            style={button}
          >
            <ExternalLink size={15} strokeWidth={1.8} aria-hidden />
            Open org
          </button>
        )}
        <button type="button" className="od-act" onClick={() => act.set({ dialog: 'about', pop: null })} aria-label="About mdivo-sf" title="About mdivo-sf" style={button}>
          <CircleHelp size={16} strokeWidth={1.8} aria-hidden />
        </button>
      </div>
    </header>
  );
}

/** Every org as a tile, production first. A click makes it the one the pages run on. */
export function OrgRail() {
  const { s, act } = useStore();
  const { t, mac } = useUi();
  const f = useFrame();
  const here = useFrameOrg();
  const reminder = useReminderNote();
  const home = s.view === 'connections';
  // An org picked from All orgs opens on the page used last.
  const last = useRef<View>('query');
  if (!home) last.current = s.view;
  const byName = sortOrgs(s.orgs.filter((o) => o.status !== 'expired'), DEFAULT_SORT);
  const groups = CATS.map((c) => ({ ...c, orgs: byName.filter((o) => o.kind === c.key) })).filter((g) => g.orgs.length);

  const [menu, setMenu] = useState<{ username: string; x: number; y: number } | null>(null);
  const menuOrg = menu && s.orgs.find((o) => o.username === menu.username);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenu = (o: Org, e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    act.set({ pop: null });
    setMenu({ username: o.username, ...menuOrigin({ x: e.clientX, y: e.clientY }, e.currentTarget.getBoundingClientRect()) });
  };
  const current = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest' });
  }, [here?.username, s.loaded]);

  const pick = (o: Org) => {
    if (o.username !== s.settings.activeUsername) act.setActive(o.username);
    if (home) act.showView(last.current);
  };
  const plain = { width: 38, height: 38, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 10 } as const;

  return (
    <nav aria-label="Orgs" className="od-frame" style={{ flex: `0 0 ${RAIL_WIDTH}px`, minHeight: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', color: f.text2 }}>
      <Stop label={`All orgs, ${s.orgs.length}${reminder ? `. ${reminder}` : ''}`} caption="All orgs" current={home} onClick={() => act.showView('connections')}>
        <span style={{ ...plain, background: home ? '#ffffff' : f.field, color: home ? f.ink : f.text }}>
          <LayoutGrid size={19} strokeWidth={1.8} aria-hidden />
        </span>
        <ReminderDot corner={2} />
      </Stop>
      <div style={{ flex: '1 1 0', alignSelf: 'stretch', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', paddingBottom: 8 }}>
        {groups.map((g) => (
          <div key={g.key} role="group" aria-label={g.title} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <span aria-hidden style={{ width: 26, height: 1, margin: '6px 0', background: f.line }} />
            {g.orgs.map((o) => (
              <Stop
                key={o.username}
                buttonRef={o === here ? current : undefined}
                label={`${o.name}, ${KINDS[o.kind].label}, ${o.statusLabel}`}
                caption={o.name}
                current={o === here}
                // Control-click is a right-click on macOS: it opens the menu and switches nothing.
                onClick={(e) => !(mac && e.ctrlKey) && pick(o)}
                onContextMenu={(e) => openMenu(o, e)}
              >
                <OrgTile org={o} size={38} on={o === here} />
                {STATUS[o.status].attention && <span aria-hidden style={{ position: 'absolute', top: -2, right: -2, width: 9, height: 9, borderRadius: '50%', border: `2px solid ${f.bar}`, background: TONES[STATUS[o.status].tone].dark[2] }} />}
              </Stop>
            ))}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, padding: '6px 0 10px' }}>
        {[
          { label: 'Add connection', tip: 'Add connection', Icon: Plus, onClick: () => act.openAdd(), pop: undefined },
          { label: 'Settings', tip: `Settings (${mac ? '⌘,' : 'Ctrl+,'})`, Icon: Gear, onClick: () => act.set({ pop: s.pop === 'settings' ? null : 'settings' }), pop: s.pop === 'settings' },
        ].map(({ label, tip, Icon, onClick, pop }) => (
          <button key={label} type="button" className="od-act" onClick={onClick} aria-label={label} title={tip} aria-haspopup="dialog" aria-expanded={pop} style={{ width: 34, height: 34, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: t.btnRadius, background: 'transparent', color: f.text2 }}>
            <Icon size={18} strokeWidth={1.8} aria-hidden />
          </button>
        ))}
      </div>
      {menu && menuOrg && <ConnectionMenu org={menuOrg} x={menu.x} y={menu.y} from="rail" onClose={closeMenu} />}
    </nav>
  );
}

/** One tile in the strip, with its name under it. */
function Stop({ label, caption, current, onClick, onContextMenu, buttonRef, children }: { label: string; caption: string; current: boolean; onClick: (e: MouseEvent<HTMLButtonElement>) => void; onContextMenu?: (e: MouseEvent<HTMLButtonElement>) => void; buttonRef?: React.Ref<HTMLButtonElement>; children: ReactNode }) {
  const f = useFrame();
  return (
    <button ref={buttonRef} type="button" className="od-stop" onClick={onClick} onContextMenu={onContextMenu} aria-label={label} title={label} aria-current={current || undefined} style={{ flex: '0 0 auto', width: RAIL_WIDTH - 4, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: '4px 0', border: 0, borderRadius: 10, background: 'transparent', color: current ? f.text : f.text2 }}>
      <span className="od-stop-tile" style={{ position: 'relative', display: 'inline-flex' }}>
        {children}
      </span>
      <span style={{ maxWidth: '100%', fontSize: 10.5, lineHeight: '13px', fontWeight: current ? 600 : 400, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{caption}</span>
    </button>
  );
}
