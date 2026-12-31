import { Check, ChevronDown, ChevronUp, CircleAlert, Copy, ExternalLink, KeyRound, Search, SquareTerminal, Trash2, Upload, X, Volume2 } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { canSignInAgain, isLiveScratch, KINDS, pickerGroups, recentOrgs, relTime, type PickerRow } from '../lib/orgs';
import { commandsShortcut, highlightParts, openPickedShortcut } from '../lib/palette';
import { useStore } from '../state/store';
import { ACCENTS, AURORA_PICTURE, PALETTES, accentOf, type AccentKey, type PaletteKey } from '../theme/tokens';
import { CODE_THEME_KEYS, codePalette, codeThemeLabel, codeVars, type CodeThemeKey } from '../lib/code-themes';
import { highlightHtml } from '../lib/highlight';
import { getBackend } from '../lib/backend';
import { setProdLock, useProdLock } from '../lib/prod-lock';
import { errorText, isSfError } from '../lib/types';
import { useCopy } from './Page';
import { OwnerKeys, showDay, useActivation } from './Activation';
import { PinSettings } from './ProdLock';
import { Select, Tabs } from './Panels';
import { useUi } from '../theme/theme';
import { pageName, PRODUCT_NAMES } from '../lib/page-groups';
import { digitShortcut, PAGE_DIGITS, pickPageKey, savedPageKeys } from '../lib/page-keys';
import { ConnectionMenu } from './ConnectionMenu';
import { Keys } from './Palette';
import { GAP, keyOrder, PAGES, shownPageKeys, shownPages } from './Sidebar';
import { APP_ICONS, EnvTag, ErrorDetails, OrgTile, PopHeader, Popover, SecondaryButton, Spinner, srOnly, StatusDot, Switch } from './ui';
import { SalesforceLogo } from './icons';
import { REMINDER_CHOICES } from '../lib/reminders';

/** Re-renders every 30 seconds so "2 min ago" style text stays true. */
export function useTick(ms = 30_000) {
  const [, setN] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
}

/** How far the floating bars sit above the bottom: the gap left over the "Last command" bar, which can grow. */
const ABOVE_COMMAND_BAR = 'calc(var(--od-cmdbar, 37px) + 15px)';

export function LastCommand() {
  const { s } = useStore();
  const { t } = useUi();
  const copy = useCopy();
  useTick();
  // Whole: the command wraps onto as many lines as it needs, instead of being cut short with "…".
  const [whole, setWhole] = useState(false);
  const [cut, setCut] = useState(false);
  const bar = useRef<HTMLDivElement | null>(null);
  const text = useRef<HTMLElement | null>(null);
  const shown = s.settings.showCommands;
  const command = s.last?.command ?? '';

  // Is the one-line command cut short? Checked again as the window resizes.
  useLayoutEffect(() => {
    const el = text.current;
    if (!el || whole) return setCut(false);
    const check = () => setCut(el.scrollWidth > el.clientWidth + 1);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [command, whole, shown]);

  // The selection bar and toasts float above this bar, so they move up when it grows.
  useLayoutEffect(() => {
    const el = bar.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    const put = () => host.style.setProperty('--od-cmdbar', `${el.offsetHeight}px`);
    put();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(put);
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      host.style.removeProperty('--od-cmdbar');
    };
  }, [shown]);

  if (!shown) return null;
  const l = s.last;
  const when = l ? relTime(l.at, Date.now()).toLowerCase() : '';
  const meta = !l ? 'Nothing run yet' : l.running ? 'running…' : l.cancelled ? `cancelled · ${when}` : l.ok ? `✓ ${(l.ms / 1000).toFixed(1)} s · ${when}` : `✕ failed · ${when}`;
  const line = { flex: '0 0 auto', lineHeight: '20px' } as const;
  const iconBtn = { flex: '0 0 auto', width: 20, height: 20, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: 5, background: 'transparent', color: t.text2 } as const;
  const toggle = whole ? 'Show on one line' : 'Show the whole command';
  return (
    <div ref={bar} style={{ flex: '0 0 auto', display: 'flex', alignItems: 'flex-start', gap: 10, padding: '0 14px 8px 8px', fontSize: 12, color: t.text2, whiteSpace: 'nowrap' }}>
      <span aria-hidden style={{ ...line, display: 'inline-flex', alignItems: 'center', height: 20 }}>
        <SquareTerminal size={14} strokeWidth={2} />
      </span>
      <span style={line}>Last command</span>
      {l && (
        <div style={{ flex: whole ? '1 1 auto' : '0 1 auto', minWidth: 0, display: 'flex', alignItems: 'flex-start', borderRadius: 6, background: t.codeBg }}>
          {/* Cut short, the tooltip shows all of it and a click opens it up; open, it can be selected and copied in parts. */}
          <code
            ref={text}
            title={whole ? undefined : l.command}
            onClick={() => {
              if (whole || !cut) return;
              // A drag that selects part of the command shouldn't open it up.
              if (window.getSelection()?.isCollapsed === false) return;
              setWhole(true);
            }}
            style={{
              flex: '1 1 auto',
              minWidth: 0,
              padding: '2px 0 2px 8px',
              color: t.text,
              fontFamily: t.mono,
              fontSize: 12,
              lineHeight: '16px',
              userSelect: 'text',
              WebkitUserSelect: 'text',
              ...(whole
                ? { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 'min(40vh, 244px)', overflowY: 'auto' }
                : { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: cut ? 'pointer' : undefined }),
            }}
          >
            {l.command}
          </code>
          <span style={{ flex: '0 0 auto', display: 'flex', padding: '0 2px 0 4px' }}>
            <button type="button" className="od-act" onClick={() => copy(l.command, 'the command')} aria-label="Copy the command" title="Copy the command" style={iconBtn}>
              <Copy size={12} strokeWidth={2} aria-hidden />
            </button>
            {(whole || cut) && (
              <button type="button" className="od-act" onClick={() => setWhole(!whole)} aria-expanded={whole} aria-label={toggle} title={toggle} style={iconBtn}>
                {whole ? <ChevronDown size={14} strokeWidth={2} aria-hidden /> : <ChevronUp size={14} strokeWidth={2} aria-hidden />}
              </button>
            )}
          </span>
        </div>
      )}
      <span style={line}>{meta}</span>
    </div>
  );
}

export function BulkBar() {
  const { s, act } = useStore();
  const { t } = useUi();
  const ids = Object.keys(s.selected).filter((u) => s.selected[u]);
  if (!ids.length) return null;
  // Only orgs that are not signed in can usefully sign in again.
  const fixable = s.orgs.filter((o) => s.selected[o.username] && canSignInAgain(o)).map((o) => o.username);
  // Only when every one of them is a scratch org, so nothing else seems to be deleted.
  const allScratch = s.orgs.every((o) => !s.selected[o.username] || isLiveScratch(o));
  const btn = { height: 28, padding: '0 12px', display: 'inline-flex', alignItems: 'center', gap: 6, border: 0, borderRadius: t.btnRadius, background: 'transparent', fontSize: 13 } as const;
  return (
    <div
      role="group"
      aria-label="Selected connections"
      style={{
        position: 'absolute',
        left: '50%',
        bottom: s.settings.showCommands ? ABOVE_COMMAND_BAR : 16,
        transform: 'translateX(-50%)',
        maxWidth: 'calc(100% - 24px)',
        boxSizing: 'border-box',
        overflowX: 'auto',
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        padding: 5,
        whiteSpace: 'nowrap',
        borderRadius: t.glassRadius,
        background: t.glassBg,
        backdropFilter: t.popFilter,
        WebkitBackdropFilter: t.popFilter,
        border: t.glassBorder,
        boxShadow: t.glassShadow,
        animation: 'od-in 0.18s ease-out',
        zIndex: 3,
      }}
    >
      <span style={{ padding: '0 10px', fontSize: 13, fontWeight: 600 }}>{ids.length} selected</span>
      {fixable.length > 0 && (
        <button type="button" onClick={() => act.relogin(fixable)} style={{ ...btn, color: t.text, fontWeight: 500 }}>
          <KeyRound size={15} strokeWidth={1.9} aria-hidden />
          {fixable.length === ids.length ? 'Sign in again' : `Sign in again (${fixable.length})`}
        </button>
      )}
      <button type="button" onClick={() => act.openExport(ids)} style={{ ...btn, color: t.text, fontWeight: 500 }}>
        <Upload size={15} strokeWidth={1.9} aria-hidden />
        Export…
      </button>
      <button type="button" onClick={() => act.askRemove(ids)} style={{ ...btn, color: t.danger, fontWeight: 600 }}>
        <Trash2 size={15} strokeWidth={1.9} aria-hidden />
        Remove…
      </button>
      {allScratch && (
        <button type="button" onClick={() => act.askDeleteScratch(ids)} style={{ ...btn, color: t.danger, fontWeight: 600 }}>
          <Trash2 size={15} strokeWidth={1.9} aria-hidden />
          Delete scratch {ids.length === 1 ? 'org' : 'orgs'}…
        </button>
      )}
      <button type="button" onClick={() => act.set({ selected: {} })} aria-label="Clear selection" style={{ ...btn, width: 32, padding: 0, justifyContent: 'center', color: t.text2 }}>
        <X size={13} strokeWidth={2.2} aria-hidden />
      </button>
    </div>
  );
}

export function Toast() {
  const { s, act } = useStore();
  const { t } = useUi();
  if (!s.toast) return null;
  const hasSel = s.view === 'connections' && Object.values(s.selected).some(Boolean);
  const err = s.toast.tone === 'error';
  // In a small window, the bottom is where the buttons are.
  const low = window.innerHeight < 700;
  return (
    <div
      role={err ? 'alert' : 'status'}
      style={{
        position: 'absolute',
        left: '50%',
        ...(low ? { top: 12 } : { bottom: `calc(${hasSel ? 56 : 0}px + ${s.settings.showCommands ? ABOVE_COMMAND_BAR : '16px'})` }),
        transform: 'translateX(-50%)',
        width: 'max-content',
        maxWidth: 'min(560px, calc(100% - 32px))',
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '9px 10px 9px 14px',
        borderRadius: t.popRadius,
        background: t.glassBg,
        backdropFilter: t.popFilter,
        WebkitBackdropFilter: t.popFilter,
        border: t.glassBorder,
        boxShadow: t.glassShadow,
        fontSize: 13,
        animation: 'od-in 0.18s ease-out',
        // Also over Mission Control's full screen.
        zIndex: 9,
      }}
    >
      <span aria-hidden style={{ display: 'inline-flex', color: err ? t.danger : t.okColor }}>
        {err ? <CircleAlert size={15} strokeWidth={2.2} /> : <Check size={15} strokeWidth={2.4} />}
      </span>
      <span style={{ overflowWrap: 'anywhere' }}>{s.toast.msg}</span>
      {s.toast.action && (
        <SecondaryButton
          onClick={() => {
            const run = s.toast?.action?.run;
            act.set({ toast: null });
            run?.();
          }}
          style={{ flex: '0 0 auto', height: 28, padding: '0 12px', fontSize: 12.5, whiteSpace: 'nowrap' }}
        >
          {s.toast.action.label}
        </SecondaryButton>
      )}
      <button type="button" onClick={() => act.set({ toast: null })} aria-label="Dismiss" style={{ flex: '0 0 auto', width: 24, height: 24, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: t.btnRadius, background: 'transparent', color: t.text2 }}>
        <X size={12} strokeWidth={2.2} aria-hidden />
      </button>
    </div>
  );
}

export function ActivePicker({ top, left }: { top: number; left: number }) {
  const { s } = useStore();
  if (s.pop !== 'picker') return null;
  return <PickerList top={top} left={left} />;
}

/**
 * The connections to pick from, the recent ones first. The search box has the focus as soon as it opens,
 * so typing narrows the list, ↑ and ↓ move, Return picks and Escape clears the
 * search, then closes. Command-Return (Ctrl+Return) opens the highlighted org in the
 * browser without switching to it, as does the ↗ that shows on a row under the pointer.
 * A right-click on a row (or Shift-F10 or the menu key) opens the menu the active
 * connection has in the sidebar, for that row's connection.
 */
function PickerList({ top, left }: { top: number; left: number }) {
  const { s, act } = useStore();
  const { t, a, dark, mac } = useUi();
  const [query, setQuery] = useState('');
  // Kept as they were when the picker opened, so the rows stay put under the pointer.
  const [recent] = useState(() => recentOrgs(s.orgs, s.settings));
  const groups = useMemo(() => pickerGroups(s.orgs, query, recent), [s.orgs, query, recent]);
  const shown = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  // An expired scratch org can't be picked, so the keys skip it.
  const usable = (i: number) => !!shown[i] && shown[i].org.status !== 'expired';
  /**
   * Where the highlight starts: on the connection before this one, so Return goes back to
   * it, or on the active one when none is recent. Once something is typed, on the best match.
   */
  const startFor = (q: string) => {
    const rows = pickerGroups(s.orgs, q, recent).flatMap((g) => g.rows);
    const ok = (i: number) => rows[i].org.status !== 'expired';
    const on = q.trim() || recent.length ? -1 : rows.findIndex((r, i) => r.org.username === s.settings.activeUsername && ok(i));
    return on >= 0 ? on : rows.findIndex((_, i) => ok(i));
  };
  const [cursor, setCursor] = useState(() => startFor(''));
  const search = (q: string) => {
    setQuery(q);
    setCursor(startFor(q));
  };
  const list = useRef<HTMLDivElement | null>(null);
  const box = useRef<HTMLInputElement | null>(null);

  // A row's right-click menu. The picker stays open under it, and the search box gets
  // the focus back when it closes.
  const [menu, setMenu] = useState<{ username: string; x: number; y: number } | null>(null);
  const menuOrg = menu ? s.orgs.find((o) => o.username === menu.username) : undefined;
  const closeMenu = useCallback(() => {
    setMenu(null);
    box.current?.focus();
  }, []);
  // A connection that's gone from the list takes its menu with it.
  useEffect(() => {
    if (menu && !menuOrg) closeMenu();
  }, [menu, menuOrg, closeMenu]);

  useLayoutEffect(() => {
    list.current?.querySelector(`[data-i="${cursor}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor, shown]);

  // The focus goes back to the org's name when the picker closes.
  useEffect(
    () => () => {
      const now = document.activeElement;
      if (!now || now === document.body) document.getElementById('active-picker')?.focus();
    },
    [],
  );

  const at = cursor >= 0 && cursor < shown.length ? cursor : -1;
  const move = (step: number) => {
    const n = shown.length;
    for (let k = 1, i = at < 0 ? (step > 0 ? -1 : 0) : at; k <= n; k++) {
      i = (i + step + n) % n;
      if (usable(i)) return setCursor(i);
    }
  };
  const edge = (fromEnd: boolean) => {
    const order = shown.map((_, i) => i);
    const i = (fromEnd ? order.reverse() : order).find(usable);
    if (i !== undefined) setCursor(i);
  };
  const pick = (i: number) => {
    if (!usable(i)) return;
    const o = shown[i].org;
    if (o.username === s.settings.activeUsername) act.set({ pop: null });
    else act.setActive(o.username);
  };
  const openInBrowser = (i: number) => {
    if (!usable(i)) return;
    act.set({ pop: null });
    act.openOrg(shown[i].org);
  };
  const openKeys = openPickedShortcut(mac);
  /** Opens row `i`'s menu at (x, y), with the highlight on that row. */
  const openMenu = (i: number, x: number, y: number) => {
    if (!shown[i]) return;
    if (usable(i)) setCursor(i);
    setMenu({ username: shown[i].org.username, x, y });
  };

  const typedText = query.trim();
  /** Row `i` of the list. The first one of a group scrolls into view with its heading. */
  const row = ({ org: o, hits }: PickerRow, i: number, first = false) => {
    const on = s.settings.activeUsername === o.username;
    const here = i === at;
    const off = o.status === 'expired';
    // While a row's menu is open, only that row is lit.
    const lit = menuOrg ? menuOrg.username === o.username : here;
    const tint = lit ? (on ? rgbaOf(a.rgb, dark ? 0.3 : 0.16) : 'rgba(127, 127, 127, 0.13)') : on ? rgbaOf(a.rgb, dark ? 0.22 : 0.1) : 'transparent';
    return (
      <div
        key={o.username}
        id={`od-pick-${i}`}
        data-i={i}
        role="option"
        aria-selected={here}
        aria-disabled={off || undefined}
        onMouseMove={() => !menuOrg && !here && !off && setCursor(i)}
        onMouseDown={(e) => e.preventDefault()}
        // Control-click is a right-click on macOS: it opens the menu, not the connection.
        onClick={(e) => !(mac && e.ctrlKey) && pick(i)}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu(i, e.clientX, e.clientY);
        }}
        className="od-pickrow"
        style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 10, padding: '6px 8px', scrollMarginTop: first ? 30 : 0, borderRadius: t.fieldRadius, background: tint, color: t.text, opacity: off ? 0.5 : 1, cursor: off ? 'default' : 'pointer' }}
      >
        <OrgTile org={o} size={32} />
        <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            <SalesforceLogo />
            {highlightParts(o.name, hits).map((p, k) =>
              p.hit ? (
                <mark key={k} style={{ background: 'transparent', color: t.accentText, fontWeight: 600 }}>
                  {p.text}
                </mark>
              ) : (
                <span key={k}>{p.text}</span>
              ),
            )}
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: t.text2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            <StatusDot status={o.status} size={6} />
            <EnvTag org={o} solid />
            {KINDS[o.kind].label} · {o.statusLabel}
          </span>
        </span>
        {!off && (
          <button
            type="button"
            tabIndex={-1}
            className="od-pickrow-open"
            onClick={(e) => {
              e.stopPropagation();
              openInBrowser(i);
            }}
            aria-label={`Open ${o.name} in browser`}
            title={`Open in browser (${openKeys})`}
            style={{ flex: '0 0 auto', width: 26, height: 26, padding: 0, alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: 6, background: 'transparent', color: t.text2 }}
          >
            <ExternalLink size={14} strokeWidth={2} aria-hidden />
          </button>
        )}
        {on && <Check size={15} strokeWidth={2.6} aria-label="Active" style={{ flex: '0 0 auto', color: t.accentText }} />}
      </div>
    );
  };
  return (
    <Popover label="Choose the active connection" style={{ left, top, width: 320, maxHeight: `calc(100% - ${top + 24}px)`, overflow: 'hidden', gap: 10, padding: 14 }}>
      <PopHeader title="Active connection" onClose={() => act.set({ pop: null })} />
      <span style={{ fontSize: 12, lineHeight: 1.4, color: t.text2 }}>Queries and the other tools run against this org. It's separate from the sf CLI default.</span>
      <label style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 6, height: 28, padding: '0 9px', boxSizing: 'border-box', borderRadius: t.searchRadius, background: t.fieldBg, border: t.fieldBorder, color: t.text2 }}>
        <Search size={13} strokeWidth={2} aria-hidden />
        <span style={srOnly}>Search connections</span>
        <input
          ref={box}
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls="od-picker-list"
          aria-autocomplete="list"
          aria-activedescendant={at >= 0 ? `od-pick-${at}` : undefined}
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || (mac && e.ctrlKey && e.key === 'n')) {
              e.preventDefault();
              move(1);
            } else if (e.key === 'ArrowUp' || (mac && e.ctrlKey && e.key === 'p')) {
              e.preventDefault();
              move(-1);
            } else if (e.key === 'PageDown' || e.key === 'PageUp') {
              e.preventDefault();
              const down = e.key === 'PageDown';
              let i = at;
              for (let k = 0; k < 8; k++) {
                const next = i + (down ? 1 : -1);
                if (next < 0 || next >= shown.length) break;
                i = next;
              }
              while (i >= 0 && i < shown.length && !usable(i)) i += down ? -1 : 1;
              if (usable(i)) setCursor(i);
            } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
              // The highlighted row's menu, under it.
              e.preventDefault();
              const r = list.current?.querySelector(`[data-i="${at}"]`)?.getBoundingClientRect();
              if (r) openMenu(at, r.left + 8, r.bottom + 4);
            } else if ((e.key === 'Home' || e.key === 'End') && (e.metaKey || e.ctrlKey || !query)) {
              e.preventDefault();
              edge(e.key === 'End');
            } else if (e.key === 'Enter' && e.repeat) {
              // Return held down on the org's name opens the picker, then repeats here: it mustn't pick.
              e.preventDefault();
            } else if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.altKey && !e.shiftKey && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) {
              e.preventDefault();
              openInBrowser(at);
            } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              pick(at);
            } else if (e.key === 'Escape' && query) {
              // The first Escape clears the search; the next one closes the picker.
              e.preventDefault();
              e.stopPropagation();
              search('');
            } else if (e.key === 'Tab') {
              // The list is driven from here, so the focus stays in the box.
              e.preventDefault();
            }
          }}
          placeholder="Search connections"
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          style={{ flex: 1, minWidth: 0, height: 26, padding: 0, border: 0, outline: 'none', background: 'transparent', color: t.text, fontSize: 13 }}
        />
      </label>
      <div ref={list} id="od-picker-list" role="listbox" aria-label="Connections" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 1, margin: '0 -6px', padding: '0 0 2px' }}>
        {groups.map((g, k) =>
          groups.length === 1 ? (
            g.rows.map((r, j) => row(r, j))
          ) : (
            <div key={g.title} role="group" aria-labelledby={`od-pick-g-${k}`} style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 1 }}>
              <div id={`od-pick-g-${k}`} role="presentation" style={{ padding: k ? '10px 8px 4px' : '0 8px 4px', fontSize: 11.5, fontWeight: 600, color: t.text2 }}>
                {g.title}
              </div>
              {g.rows.map((r, j) => row(r, (k ? groups[0].rows.length : 0) + j, !j))}
            </div>
          ),
        )}
        {!shown.length && (
          <div style={{ padding: '18px 12px', textAlign: 'left', fontSize: 12.5, color: t.text2, overflowWrap: 'anywhere' }}>
            {s.orgs.length ? `No connections match “${typedText}”.` : 'No connections yet.'}
          </div>
        )}
      </div>
      {menu && menuOrg && <ConnectionMenu org={menuOrg} x={menu.x} y={menu.y} from="picker" onClose={closeMenu} />}
    </Popover>
  );
}

const rgbaOf = (rgb: string, alpha: number) => `rgba(${rgb},${alpha})`;

export function UpdatesPopover() {
  const { s, act } = useStore();
  const { t } = useUi();
  if (s.pop !== 'upd') return null;
  const showCmds = s.settings.showCommands;
  const cli = s.cliUpd;

  type Row = { key: string; title: string; icon: ReactNode; iconBg?: string; detail: string; spin?: boolean; ok?: boolean; btn?: string; act?: () => void; bar?: number | null | 'indet'; cmd?: string; err?: boolean; more?: string; text?: string | null };
  const cliCmd = s.cli?.npmInstall ? 'npm install --global @salesforce/cli@latest' : 'sf update stable';
  const cliRow: Row = { key: 'cli', title: 'Salesforce CLI', icon: <SquareTerminal size={16} strokeWidth={2} />, iconBg: t.accent, detail: '' };
  if (cli.state === 'checking' || cli.state === 'idle') Object.assign(cliRow, { detail: 'Checking…', spin: true, cmd: 'sf version --json' });
  else if (cli.state === 'available') Object.assign(cliRow, { detail: `Version ${cli.latest} is available · you have ${s.cli?.version}`, btn: 'Update', act: () => act.runCliUpdate(), cmd: cliCmd });
  else if (cli.state === 'updating') Object.assign(cliRow, { detail: `Updating to ${cli.latest}, about a minute…`, bar: 'indet', cmd: cliCmd });
  else if (cli.state === 'error') Object.assign(cliRow, { detail: cli.failed === 'check' ? (cli.error ?? "Couldn't check for a new version.") : `Couldn't update: ${cli.error}`, btn: 'Try again', act: () => act.checkUpdates(), err: true, more: cli.detail, cmd: cli.failed === 'check' ? undefined : cliCmd });
  else Object.assign(cliRow, { detail: `Up to date · version ${s.cli?.version ?? '?'}`, ok: true });

  const app = s.appUpd;
  const appRow: Row = { key: 'app', title: 'OreiOne', icon: <img src={APP_ICONS[0].src} alt="" width={16} height={16} style={{ borderRadius: 4 }} />, detail: `Up to date · version ${s.appVersion}`, ok: app.state === 'current' };
  if (app.state === 'checking') Object.assign(appRow, { detail: 'Checking…', spin: true });
  else if (app.state === 'available') Object.assign(appRow, { detail: `Version ${app.latest} is available · you have ${s.appVersion}`, btn: 'Update', act: () => act.runAppUpdate(), text: app.notes });
  else if (app.state === 'updating') Object.assign(appRow, { detail: `Downloading ${app.latest}…`, bar: app.percent || 'indet' });
  else if (app.state === 'ready') Object.assign(appRow, { detail: `Version ${app.latest} is in place. Restarting stops what’s still running here, like a backup or a terminal.`, btn: 'Restart', act: () => void getBackend().then((b) => b.appUpdateRestart()) });
  else if (app.state === 'error') Object.assign(appRow, { detail: app.error, btn: 'Try again', act: () => act.checkUpdates(), err: true, more: app.detail });

  return (
    <Popover label="Updates" style={{ left: 2 * GAP, bottom: 56, gap: 10 }}>
      <PopHeader title="Updates" onClose={() => act.set({ pop: null })} />
      {(app.state === 'off' ? [cliRow] : [appRow, cliRow]).map((r) => (
        <div key={r.key} style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 12, borderRadius: t.cardRadius, background: t.codeBg }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {r.iconBg ? (
              <span aria-hidden style={{ flex: '0 0 auto', display: 'inline-flex', color: t.text2 }}>
                {r.icon}
              </span>
            ) : (
              r.icon
            )}
            <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>{r.title}</span>
              <span style={{ fontSize: 12, color: r.err ? t.danger : t.text2, overflowWrap: 'anywhere' }}>{r.detail}</span>
              {r.text && <span style={{ marginTop: 4, maxHeight: 120, overflowY: 'auto', fontSize: 12, lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>{r.text}</span>}
              {r.more && <ErrorDetails>{r.more}</ErrorDetails>}
            </span>
            {r.spin && <Spinner size={14} color={t.accent} />}
            {r.ok && <Check size={18} strokeWidth={2.4} aria-hidden style={{ color: t.okColor, flex: '0 0 auto' }} />}
            {r.btn && (
              <button
                type="button"
                onClick={r.act}
                style={{ flex: '0 0 auto', height: 28, padding: '0 14px', border: 0, borderRadius: t.btnRadius, background: t.accent, color: '#ffffff', fontSize: 12.5, fontWeight: 600 }}
              >
                {r.btn}
              </button>
            )}
          </div>
          {r.bar !== undefined && (
            <div style={{ height: 5, borderRadius: 4, overflow: 'hidden', background: t.divider }}>
              {r.bar === 'indet' || r.bar === null ? (
                <div style={{ width: '40%', height: '100%', borderRadius: 4, background: t.accent, animation: 'od-indet 1.2s ease-in-out infinite' }} />
              ) : (
                <div style={{ width: `${r.bar}%`, height: '100%', borderRadius: 4, background: t.accent, transition: 'width 0.3s ease' }} />
              )}
            </div>
          )}
          {showCmds && r.cmd && (
            <code style={{ padding: '5px 8px', borderRadius: 6, background: t.codeBg, fontFamily: t.mono, fontSize: 11.5, color: t.text2, overflowWrap: 'anywhere' }}>{r.cmd}</code>
          )}
        </div>
      ))}
      <span style={{ fontSize: 12, lineHeight: 1.4, color: t.text2 }}>
        Updating never changes your connections.{' '}
        {s.settings.autoUpdateCheck ? 'OreiOne also checks once a day on its own.' : 'Automatic checks are off in Settings.'}
      </span>
    </Popover>
  );
}

const CODE_SAMPLE = "@IsTest // 5 hot leads\nList<Lead> hot = [SELECT Name FROM Lead\n    WHERE Rating = 'Hot' LIMIT 5];";

/** The code editors' colors, with a sample in the picked theme. */
function CodeColors() {
  const { s, act } = useStore();
  const { t, dark } = useUi();
  const pal = codePalette(s.settings.codeTheme, dark);
  return (
    <SettingGroup title="Code colors">
      <Select<CodeThemeKey> label="Code colors" value={s.settings.codeTheme} options={CODE_THEME_KEYS.map((k) => ({ value: k, label: codeThemeLabel(k) }))} onChange={(codeTheme) => act.updateSettings({ codeTheme })} plain />
      <pre
        aria-hidden
        className="od-hl"
        style={{ margin: 0, padding: '8px 10px', borderRadius: t.fieldRadius, border: `1px solid ${t.divider}`, background: pal.bg ?? t.fieldBg, color: pal.fg ?? t.text, fontFamily: t.mono, fontSize: 11.5, lineHeight: 1.5, whiteSpace: 'pre', overflow: 'hidden', ...(codeVars(pal) as CSSProperties) }}
        dangerouslySetInnerHTML={{ __html: highlightHtml(CODE_SAMPLE, 'apex') }}
      />
      <span style={{ fontSize: 11.5, lineHeight: 1.4, color: t.text2 }}>For Query, Anonymous Apex, GraphQL and Apex files.</span>
    </SettingGroup>
  );
}

type SettingsTab = 'general' | 'appearance' | 'shortcuts' | 'advanced' | 'keys';
const SETTINGS_TABS: { key: SettingsTab; label: string }[] = [
  { key: 'general', label: 'General' },
  { key: 'appearance', label: 'Appearance' },
  { key: 'shortcuts', label: 'Shortcuts' },
  { key: 'advanced', label: 'Advanced' },
];
const KEYS_TAB = { key: 'keys', label: 'Keys' } as const;
/** The tab Settings opens on: the one used last, while OreiOne is open. */
let lastSettingsTab: SettingsTab = 'general';

/** A titled group of settings, in a rounded box as in System Settings. */
function SettingGroup({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  const { t } = useUi();
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <h3 id={id} style={{ margin: '0 0 0 12px', fontSize: 13, fontWeight: 600 }}>
        {title}
      </h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 12px', borderRadius: t.cardRadius, border: `1px solid ${t.divider}`, background: t.contentBg }}>{children}</div>
    </section>
  );
}

/** A colour the person picks, with macOS's own colour panel. */
function ColorWell({ label, value, onPick }: { label: string; value: string; onPick: (hex: string) => void }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 28, fontSize: 13 }}>
      {label}
      <input type="color" className="od-well" value={value} onChange={(e) => onPick(e.target.value)} />
    </label>
  );
}

/** The window's background and sidebar: ready-made pairs, or any two colours. */
function Backgrounds() {
  const { s, act } = useStore();
  const { t, theme } = useUi();
  const { palette, customBackground, customSidebar } = s.settings;
  const accent = accentOf(s.settings).fill;
  const all: { key: PaletteKey; name: string; bg: string; side: string }[] = [
    ...Object.entries(PALETTES).map(([key, p]) => ({ key: key as PaletteKey, name: p.name, bg: p[theme][0], side: p[theme][1] })),
    { key: 'custom', name: 'Custom', bg: customBackground, side: customSidebar },
  ];
  return (
    <SettingGroup title="Background">
      <div role="group" aria-label="Background" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px 8px' }}>
        {all.map((p) => {
          const on = palette === p.key;
          return (
            <button key={p.key} type="button" onClick={() => act.updateSettings({ palette: p.key })} aria-pressed={on} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 12, fontWeight: on ? 600 : 400 }}>
              {/* A tiny window in these colours. */}
              <span aria-hidden style={{ width: '100%', height: 58, boxSizing: 'border-box', display: 'flex', gap: 4, padding: 5, borderRadius: 10, background: p.key === 'aurora' ? AURORA_PICTURE : p.bg, boxShadow: `0 0 0 ${on ? 3 : 1}px ${on ? t.accent : t.dashed}` }}>
                <span style={{ flex: '0 0 30%', borderRadius: 5, background: p.key === 'aurora' ? 'rgba(255,255,255,0.6)' : p.side, padding: 4, boxSizing: 'border-box' }}>
                  <span style={{ display: 'block', height: 5, borderRadius: 2, background: accent }} />
                </span>
                <span style={{ flex: 1, borderRadius: 5, background: 'rgba(255,255,255,0.35)' }} />
              </span>
              {p.name}
            </button>
          );
        })}
      </div>
      {palette === 'custom' && (
        <>
          <ColorWell label="Window" value={customBackground} onPick={(customBackground) => act.updateSettings({ customBackground })} />
          <ColorWell label="Sidebar" value={customSidebar} onPick={(customSidebar) => act.updateSettings({ customSidebar })} />
          <span style={{ fontSize: 11.5, lineHeight: 1.4, color: t.text2 }}>Text turns light or dark by itself, so it stays readable on any color.</span>
        </>
      )}
    </SettingGroup>
  );
}

/** The page each of ⌘1 to ⌘9 and ⌘0 opens (Ctrl on Windows). */
function PageShortcuts() {
  const { s, act } = useStore();
  const { t, mac } = useUi();
  const pages = shownPages(s.settings);
  const shown = keyOrder(pages);
  const keys = shownPageKeys(s.settings);
  const custom = s.settings.pageShortcuts.length > 0;
  /**
   * The keys as they were when a list got the focus. On Windows a closed list takes each
   * page the arrow keys pass on the way, so every pick there swaps with these, not with
   * the pick before it.
   */
  const before = useRef<{ i: number; keys: typeof keys } | null>(null);
  const pick = (i: number, page: (typeof keys)[number]) => {
    const from = before.current?.i === i ? before.current.keys : keys;
    act.updateSettings({ pageShortcuts: savedPageKeys(pickPageKey(from, i, page), shown) });
  };
  const options = [{ value: '' as const, label: 'No page' }, ...pages.map((p) => ({ value: p.view, label: pageName(p) }))];
  return (
    <SettingGroup title="Pages">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {PAGE_DIGITS.map((d, i) => {
          const view = keys[i];
          // Picked, then hidden from the sidebar: it opens again once the page is back.
          const hidden = view && !shown.includes(view) ? PAGES.find((p) => p.view === view) : undefined;
          return (
            <div key={d} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span aria-hidden style={{ flex: `0 0 ${mac ? 32 : 50}px`, display: 'inline-flex' }}>
                <Keys keys={digitShortcut(mac, d)} />
              </span>
              <span onFocus={() => (before.current = { i, keys })} onBlur={() => (before.current = null)} style={{ flex: 1, minWidth: 0, display: 'flex' }}>
                <Select
                  label={`${digitShortcut(mac, d)} opens`}
                  value={view}
                  options={hidden ? [...options, { value: hidden.view, label: `${pageName(hidden)} (hidden)` }] : options}
                  onChange={(v) => pick(i, v)}
                  width={'100%'}
                  plain
                />
              </span>
            </div>
          );
        })}
      </div>
      <span style={{ fontSize: 11.5, lineHeight: 1.4, color: t.text2 }}>{custom ? 'Picking a page that has a shortcut swaps the two.' : 'They follow the sidebar’s order until you pick a page.'} The number keypad works too.</span>
      <SecondaryButton
        disabled={!custom}
        onClick={() => {
          before.current = null;
          act.updateSettings({ pageShortcuts: [] });
        }}
        style={{ alignSelf: 'flex-start', height: 28, padding: '0 12px', fontSize: 12.5 }}
      >
        Use the sidebar’s order
      </SecondaryButton>
    </SettingGroup>
  );
}

function LockSwitch() {
  const { act } = useStore();
  const lock = useProdLock();
  if (!lock) return null;
  const flip = async () => {
    try {
      setProdLock(await (await getBackend()).prodLockSet(!lock.on, null));
    } catch (e) {
      if (!(isSfError(e) && e.kind === 'cancelled')) act.toast(errorText(e), 'error');
    }
  };
  return (
    <div style={{ marginTop: -6 }}>
      <Switch on={lock.on} onClick={flip} title="Lock production orgs" hint={`${lock.touchId ? 'Touch ID or a PIN' : 'A PIN or your Mac’s password'} opens them. They lock again after 15 minutes without using OreiOne, and when you quit`} />
    </div>
  );
}

const SOUNDS = [
  { key: 'done', label: 'Done', hint: 'A deploy, check, release, backup or sandbox that went well, and tests that passed' },
  { key: 'failed', label: 'Failed', hint: 'A deploy, check, release, test run, backup, sandbox copy, Apex job or data stream that failed' },
  { key: 'attention', label: 'Needs attention', hint: 'Tasks that are due, scratch orgs that expire soon and data streams that went quiet' },
] as const;

export function SettingsPopover() {
  const { s, act } = useStore();
  const { t, seg, mac } = useUi();
  const [tab, setTab] = useState<SettingsTab>(lastSettingsTab);
  const activation = useActivation();
  const tabs = activation?.owner ? [...SETTINGS_TABS, KEYS_TAB] : SETTINGS_TABS;
  if (s.pop !== 'settings') return null;
  const pick = (k: SettingsTab) => {
    lastSettingsTab = k;
    setTab(k);
  };
  const themes = [
    { key: 'system', label: 'Match system' },
    { key: 'light', label: 'Light' },
    { key: 'dark', label: 'Dark' },
  ] as const;
  const segGroup: CSSProperties = { alignSelf: 'flex-start', display: 'flex', flexWrap: 'wrap', gap: 2, padding: t.segPad, borderRadius: t.segRadius, background: t.segTrack };
  const segItem: CSSProperties = { height: 28, padding: '0 10px', border: 0, borderRadius: t.segItemRadius, fontSize: 12.5 };
  const panels: Record<SettingsTab, ReactNode> = {
    general: (
      <>
        <SettingGroup title="Show in the sidebar">
          <div style={{ display: 'flex', flexDirection: 'column', marginTop: -6 }}>
            <Switch on={s.settings.showPackages} onClick={() => act.updateSettings({ showPackages: !s.settings.showPackages })} title="Packages" hint="For ISVs and teams that ship unlocked packages" />
            <Switch on={s.settings.showPools} onClick={() => act.updateSettings({ showPools: !s.settings.showPools })} title="Scratch org pools" hint="For teams that create many scratch orgs" />
            {PRODUCT_NAMES.map((p) => {
              const off = s.settings.hiddenGroups;
              const on = !off.includes(p);
              return <Switch key={p} on={on} onClick={() => act.updateSettings({ hiddenGroups: on ? [...off, p] : off.filter((x) => x !== p) })} title={p} hint={PAGES.filter((x) => x.group === p).map((x) => x.label).join(', ')} />;
            })}
          </div>
        </SettingGroup>
        <SettingGroup title="Remind me before scratch orgs expire" id="od-set-remind">
          <div role="group" aria-labelledby="od-set-remind" style={segGroup}>
            {REMINDER_CHOICES.map((c) => {
              const on = s.settings.expiryReminderDays === c.days;
              return (
                <button key={c.days} type="button" onClick={() => act.updateSettings({ expiryReminderDays: c.days })} aria-pressed={on} style={{ ...segItem, ...seg(on) }}>
                  {c.label}
                </button>
              );
            })}
          </div>
        </SettingGroup>
        <SettingGroup title="Mac notifications">
          <div style={{ display: 'flex', flexDirection: 'column', marginTop: -6 }}>
            <Switch on={s.settings.notifyDone} onClick={() => act.updateSettings({ notifyDone: !s.settings.notifyDone })} title="When work ends" hint="Deploys, checks, releases, test runs and backups started here. The bell lists them either way" />
            <Switch on={s.settings.notifyJobs} onClick={() => act.updateSettings({ notifyJobs: !s.settings.notifyJobs })} title="When an Apex job fails" hint="Looks in the active org every 5 minutes, but not in a locked production org" />
            <Switch on={s.settings.notifyTasks} onClick={() => act.updateSettings({ notifyTasks: !s.settings.notifyTasks })} title="When tasks are due" hint="Once a day, for tasks due today or late" />
            {mac && <Switch on={s.settings.notifySound} onClick={() => act.updateSettings({ notifySound: !s.settings.notifySound })} title="Play a sound" hint="With every Mac notification, a different one for each kind. A Focus doesn’t mute them" />}
            {mac && s.settings.notifySound && (
              <div role="group" aria-label="Hear the sounds" style={{ display: 'flex', gap: 8, paddingTop: 4 }}>
                {SOUNDS.map((x) => (
                  <SecondaryButton key={x.key} onClick={() => getBackend().then((b) => b.soundPlay(x.key)).catch((e) => act.toast(errorText(e), 'error'))} title={x.hint} style={{ height: 28, padding: '0 12px 0 10px', fontSize: 12.5 }}>
                    <Volume2 size={13} strokeWidth={2} aria-hidden /> {x.label}
                  </SecondaryButton>
                ))}
              </div>
            )}
          </div>
        </SettingGroup>
        <SettingGroup title="Production lock">
          <LockSwitch />
          <PinSettings />
        </SettingGroup>
        {activation?.expires && (
          <SettingGroup title="Activation">
            <span style={{ fontSize: 13 }}>Your key works until {showDay(activation.expires)}.</span>
          </SettingGroup>
        )}
        <SettingGroup title="Updates">
          <div style={{ marginTop: -6 }}>
            <Switch on={s.settings.autoUpdateCheck} onClick={() => act.updateSettings({ autoUpdateCheck: !s.settings.autoUpdateCheck })} title="Check for updates automatically" hint="Once a day, for the Salesforce CLI and OreiOne" />
          </div>
        </SettingGroup>
      </>
    ),
    appearance: (
      <>
        <SettingGroup title="Appearance" id="od-set-theme">
          <div role="group" aria-labelledby="od-set-theme" style={segGroup}>
            {themes.map((m) => {
              const on = s.settings.theme === m.key;
              return (
                <button key={m.key} type="button" disabled={s.settings.palette === 'custom'} onClick={() => act.updateSettings({ theme: m.key })} aria-pressed={on} style={{ ...segItem, ...seg(on) }}>
                  {m.label}
                </button>
              );
            })}
          </div>
        </SettingGroup>
        <SettingGroup title="Glass">
          <div style={{ marginTop: -6 }}>
            <Switch on={s.settings.glass} disabled={s.settings.palette === 'aurora'} onClick={() => act.updateSettings({ glass: !s.settings.glass })} title="Liquid Glass window" hint={s.settings.palette === 'aurora' ? 'Aurora brings its own picture, so your desktop stays hidden' : 'Your desktop shows through, tinted by the background below'} />
          </div>
        </SettingGroup>
        <Backgrounds />
        <SettingGroup title="Accent color">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            {(Object.keys(ACCENTS) as AccentKey[]).map((k) => {
              const on = s.settings.accent === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => act.updateSettings({ accent: k })}
                  aria-label={ACCENTS[k].name}
                  aria-pressed={on}
                  title={ACCENTS[k].name}
                  style={{ width: 22, height: 22, borderRadius: '50%', padding: 0, border: 0, background: ACCENTS[k].fill, boxShadow: on ? `0 0 0 2px ${t.contentBg}, 0 0 0 4px ${ACCENTS[k].fill}` : 'none' }}
                />
              );
            })}
          </div>
          <ColorWell label={s.settings.accent === 'custom' ? 'Custom (in use)' : 'Custom'} value={s.settings.customAccent} onPick={(customAccent) => act.updateSettings({ accent: 'custom', customAccent })} />
          <span style={{ fontSize: 11.5, lineHeight: 1.4, color: t.text2 }}>A light color is darkened a little, so white text reads on it.</span>
        </SettingGroup>
        <CodeColors />
        <SettingGroup title="App icon">
          <div role="group" aria-label="App icon" style={{ display: 'flex', gap: 8 }}>
            {APP_ICONS.map((i) => {
              const on = s.settings.appIcon === i.key;
              return (
                <button
                  key={i.key}
                  type="button"
                  onClick={() => act.updateSettings({ appIcon: i.key })}
                  aria-pressed={on}
                  aria-label={`${i.label} icon`}
                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, width: 72, padding: '8px 0 6px', borderRadius: 6, border: `2px solid ${on ? t.accent : 'transparent'}`, background: on ? t.chipBg : 'transparent', color: t.text }}
                >
                  <img src={i.src} width={40} height={40} alt="" draggable={false} />
                  <span style={{ fontSize: 12, fontWeight: on ? 600 : 400 }}>{i.label}</span>
                </button>
              );
            })}
          </div>
          <span style={{ fontSize: 11.5, lineHeight: 1.4, color: t.text2 }}>{mac ? 'Shows in the Dock while OreiOne is open.' : 'Shows in the taskbar while OreiOne is open.'}</span>
        </SettingGroup>
      </>
    ),
    shortcuts: <PageShortcuts />,
    advanced: (
      <>
        <SettingGroup title="Commands">
          <div style={{ marginTop: -6 }}>
            <Switch
              on={s.settings.showCommands}
              onClick={() => act.updateSettings({ showCommands: !s.settings.showCommands })}
              title="Show sf commands"
              hint={`See the command behind each button, to learn it or copy it into Terminal (${commandsShortcut(mac)})`}
            />
          </div>
        </SettingGroup>
        <SettingGroup title="Salesforce CLI">
          {s.cli?.path ? (
            <span style={{ fontSize: 12.5, lineHeight: 1.45, color: t.text2, overflowWrap: 'anywhere' }}>
              OreiOne uses sf {s.cli.version ? `${s.cli.version} ` : ''}at <span style={{ fontFamily: t.mono, fontSize: 12, color: t.text, userSelect: 'text', WebkitUserSelect: 'text' }}>{s.cli.path}</span>
            </span>
          ) : (
            <span style={{ fontSize: 12.5, color: t.text2 }}>OreiOne hasn’t found the Salesforce CLI.</span>
          )}
        </SettingGroup>
      </>
    ),
    keys: (
      <SettingGroup title="Activation keys">
        <OwnerKeys />
      </SettingGroup>
    ),
  };
  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, background: t.scrim }}>
      <Popover label="Settings" style={{ position: 'relative', width: 540, maxHeight: '100%', gap: 12, padding: '14px 20px 0', overflow: 'hidden', borderRadius: t.dlgRadius, background: t.winBg, boxShadow: t.dlgShadow }}>
        <PopHeader title="Settings" onClose={() => act.set({ pop: null })} />
        <Tabs items={tabs} value={tab} onChange={pick} label="Settings sections" style={{ alignSelf: 'center' }} />
        {/* One height for every tab, so the window doesn't jump when you switch. */}
        <div style={{ height: 520, flex: '0 1 auto', minHeight: 0, overflowY: 'auto', margin: '0 -20px', padding: '4px 20px 20px' }}>
          <div key={tab} role="tabpanel" aria-label={tabs.find((x) => x.key === tab)?.label} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {panels[tab]}
          </div>
        </div>
      </Popover>
    </div>
  );
}
