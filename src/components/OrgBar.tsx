// The bar across the top of the window: the org everything runs on, always in sight.
// It turns red for a production org, so nobody works in the wrong one by mistake.

import { ChevronsUpDown, ExternalLink, Search } from 'lucide-react';
import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import { menuOrigin } from '../lib/menu';
import { KINDS } from '../lib/orgs';
import { openOrgShortcut, paletteShortcut } from '../lib/palette';
import type { WindowButtons } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { ConnectionMenu } from './ConnectionMenu';
import { SidebarToggle } from './Sidebar';
import { KindAvatar } from './ui';

/** Tall enough that its middle is level with the window buttons. */
export const orgBarHeight = (b: WindowButtons) => Math.max(40, Math.round(2 * b.centerY));

export function OrgBar({ onSearch }: { onSearch: () => void }) {
  const { s, act } = useStore();
  const { t, mac } = useUi();
  const org = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  const prod = org?.kind === 'prod';
  const expired = org?.status === 'expired';
  const fg = prod ? '#ffffff' : t.text;
  const fg2 = prod ? 'rgba(255,255,255,0.86)' : t.text2;
  const line = prod ? 'rgba(255,255,255,0.4)' : t.btnBorder.replace('1px solid ', '');

  // A right-click on the active connection opens its menu, at the pointer.
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback((refocus: boolean) => {
    setMenu(null);
    if (refocus) document.getElementById('active-picker')?.focus();
  }, []);
  const openMenu = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (!org) return;
    act.set({ pop: null });
    setMenu(menuOrigin({ x: e.clientX, y: e.clientY }, e.currentTarget.getBoundingClientRect()));
  };
  useEffect(() => setMenu(null), [org?.username]);

  return (
    <header
      data-tauri-drag-region
      style={{
        flex: `0 0 ${orgBarHeight(s.buttons)}px`,
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: `0 10px 0 ${mac ? s.buttons.right + 14 : 10}px`,
        background: prod ? KINDS.prod.color : t.sideBg,
        borderBottom: `1px solid ${prod ? KINDS.prod.color : t.divider}`,
        color: fg,
      }}
    >
      <SidebarToggle style={{ color: fg2 }} />
      <button
        id="active-picker"
        type="button"
        className="od-act"
        // Control-click is a right-click on macOS: it opens the menu, not the picker.
        onClick={(e) => !(mac && e.ctrlKey) && act.set({ pop: s.pop === 'picker' ? null : 'picker' })}
        onContextMenu={openMenu}
        aria-haspopup="dialog"
        aria-expanded={s.pop === 'picker'}
        aria-label={org ? `Active connection: ${org.name}, ${KINDS[org.kind].label}, ${org.statusLabel}. Change it` : 'Choose the active connection'}
        disabled={!s.orgs.length}
        style={{ flex: '0 1 auto', minWidth: 0, height: 28, display: 'flex', alignItems: 'center', gap: 8, padding: '0 8px', border: 0, borderRadius: t.btnRadius, background: 'transparent', color: fg, fontSize: 13, whiteSpace: 'nowrap', opacity: 1 }}
      >
        {org ? (
          <>
            {!prod && <KindAvatar kind={org.kind} size={18} />}
            <strong style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis' }}>{org.name}</strong>
            <span style={{ color: fg2, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {KINDS[org.kind].label}
              {org.status !== 'connected' && `, ${org.statusLabel.toLowerCase()}`}
            </span>
          </>
        ) : (
          <span>{s.orgs.length ? 'Choose a connection' : 'No connections yet'}</span>
        )}
        <ChevronsUpDown size={13} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', color: fg2 }} />
      </button>
      {org && (
        <button
          type="button"
          className="od-act"
          onClick={() => act.openOrg(org)}
          disabled={expired}
          aria-label={`Open ${org.name} in browser`}
          aria-keyshortcuts={mac ? 'Shift+Meta+O' : 'Control+Shift+O'}
          title={expired ? 'This scratch org has expired' : `Open in browser (${openOrgShortcut(mac)})`}
          style={{ flex: '0 0 auto', width: 28, height: 28, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: t.btnRadius, background: 'transparent', color: fg2 }}
        >
          <ExternalLink size={15} strokeWidth={1.8} aria-hidden />
        </button>
      )}
      <span data-tauri-drag-region style={{ flex: 1, alignSelf: 'stretch' }} />
      <button
        type="button"
        onClick={onSearch}
        aria-haspopup="dialog"
        style={{ flex: '0 1 240px', minWidth: 120, height: 26, display: 'flex', alignItems: 'center', gap: 7, padding: '0 8px', borderRadius: t.fieldRadius, border: `1px solid ${line}`, background: prod ? 'transparent' : t.fieldBg, color: fg2, fontSize: 12.5, whiteSpace: 'nowrap' }}
      >
        <Search size={13} strokeWidth={2} aria-hidden />
        <span style={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis' }}>Go to or run…</span>
        <span aria-hidden>{paletteShortcut(mac)}</span>
      </button>
      {menu && org && <ConnectionMenu org={org} x={menu.x} y={menu.y} onClose={closeMenu} />}
    </header>
  );
}
