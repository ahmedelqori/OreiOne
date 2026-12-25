import { ChevronDown, ChevronUp, Cloud, Ellipsis, ExternalLink, FlaskConical, GripVertical, Plus, RefreshCw, Search, TriangleAlert, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { CATS, DEFAULT_SORT, FILTERS, FIRST_DIR, KINDS, matches, moveName, nameList, relTime, sortOrgs, statusNote, type FilterKey, type Sort, type SortKey } from '../lib/orgs';
import { groupFamilies, OTHERS_KEY } from '../lib/families';
import { ENV_KEYS, envOf } from '../lib/org-look';
import { menuOrigin } from '../lib/menu';
import type { GroupBy, Org } from '../lib/types';
import { refreshProps } from '../lib/refresh';
import { devHubs, liveStatus, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Chip, EmptyState, EnvLabel, EnvTag, IconButton, OrgTile, PrimaryButton, SecondaryButton, Skeleton, Spinner, StatusText, srOnly } from './ui';
import { ConnectionMenu } from './ConnectionMenu';
import { Select } from './Panels';
import { MenuButton, PageHead, PageTitle, useTypeToSearch } from './Page';
import { useImportPicker } from './Transfer';
import { PoolsButton } from './Pools';
import { usePools } from '../state/pools';

const GRID = '16px minmax(180px, 2fr) minmax(170px, 1.5fr) minmax(128px, 1fr) 88px 60px';

export function useVisibleOrgs(): Org[] {
  const { s } = useStore();
  const { only } = usePools();
  const q = s.query.trim().toLowerCase();
  return s.orgs.filter((o) => {
    if (only && !only.includes(o.username)) return false;
    if (s.envFilter && envOf(o, s.settings.orgLooks) !== s.envFilter) return false;
    if (q && !`${o.alias ?? ''} ${o.username}`.toLowerCase().includes(q)) return false;
    return matches(o, s.filter);
  });
}

export function Header() {
  const { s, act } = useStore();
  const { t, mac } = useUi();
  const [picker, pickFile] = useImportPicker();
  const shown = useVisibleOrgs().length;
  const searchBox = useRef<HTMLInputElement | null>(null);
  // Also while the list loads: the search applies once it's there.
  useTypeToSearch(!s.loaded || s.orgs.length > 0, searchBox);
  return (
    <PageHead className="od-toolbar">
      <PageTitle title="Connections" sub={!s.loaded ? 'Loading…' : !s.orgs.length ? undefined : shown < s.orgs.length ? `${shown} of ${s.orgs.length}` : `${shown} ${shown === 1 ? 'org' : 'orgs'}`} />
      <label
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          height: 28,
          padding: '0 8px',
          flex: '0 1 240px',
          minWidth: 140,
          boxSizing: 'border-box',
          borderRadius: t.searchRadius,
          background: t.fieldBg,
          border: t.fieldBorder,
          color: t.text2,
        }}
      >
        <Search size={14} strokeWidth={2} aria-hidden />
        <span style={srOnly}>Search connections</span>
        <input
          ref={searchBox}
          type="search"
          value={s.query}
          onChange={(e) => act.set({ query: e.target.value })}
          placeholder="Search alias or username"
          spellCheck={false}
          style={{ flex: 1, minWidth: 0, height: 24, padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 13, outline: 'none' }}
        />
      </label>
      <button
        type="button"
        onClick={() => act.refresh()}
        disabled={s.refreshing || !s.loaded}
        aria-label="Refresh status"
        {...refreshProps(mac, 'Refresh status', { what: 'Check all connections' })}
        style={{ flex: '0 0 auto', width: 28, height: 28, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: t.btnRadius, border: t.btnBorder, background: t.btnBg, color: t.text }}
      >
        {s.refreshing ? <Spinner size={14} /> : <RefreshCw size={15} strokeWidth={2} aria-hidden />}
      </button>
      {picker}
      <MenuButton
        iconOnly
        Icon={Ellipsis}
        label="Import and export"
        items={[
          { label: 'Import connections…', onPick: pickFile },
          { label: 'Export connections…', onPick: () => act.openExport(), disabled: !s.orgs.some((o) => o.status !== 'expired') },
        ]}
      />
      <PoolsButton />
      {devHubs(s.orgs).length > 0 && (
        <SecondaryButton className="od-tb-scratch" onClick={() => act.openScratch()} aria-label="New scratch org" title="New scratch org" style={{ flex: '0 0 auto', padding: '0 12px 0 10px' }}>
          <FlaskConical size={15} strokeWidth={2} aria-hidden />
          <span className="od-tb-text">New scratch org</span>
        </SecondaryButton>
      )}
      <PrimaryButton className="od-tb-add" onClick={() => act.openAdd()} aria-label="Add connection" title="Add connection" style={{ flex: '0 0 auto', padding: '0 14px 0 10px' }}>
        <Plus size={15} strokeWidth={2.4} aria-hidden />
        <span className="od-tb-text">Add connection</span>
      </PrimaryButton>
    </PageHead>
  );
}

/** The ways to narrow the list, with how many orgs each shows and what state they're in.  */
function useFilters(): { key: FilterKey | 'soon'; label: string; count: number; note: string; on: boolean; pick: () => void }[] {
  const { s, act } = useStore();
  const pools = usePools();
  const only = pools.only;
  // Tabs with nothing in them are hidden; if the open one empties (say after a clean up), go back to All.
  const counts = Object.fromEntries(FILTERS.map((f) => [f.key, s.orgs.filter((o) => matches(o, f.key)).length]));
  const emptyOpen = s.filter !== 'all' && s.loaded && !counts[s.filter];
  useEffect(() => {
    if (emptyOpen) act.set({ filter: 'all' });
  }, [emptyOpen, act]);
  if (!s.orgs.length) return [];
  const rows = FILTERS.filter((f) => f.key === 'all' || counts[f.key] > 0).map((f) => ({
    ...f,
    count: counts[f.key],
    note: f.key === 'all' ? `${s.orgs.filter((o) => liveStatus(s, o).status === 'connected').length} connected` : statusNote(s.orgs.filter((o) => matches(o, f.key)).map((o) => liveStatus(s, o).status)),
    on: !only && s.filter === f.key,
    pick: () => {
      if (only) pools.act.showAll();
      act.set({ filter: f.key });
    },
  }));
  // From the expiry reminder's Show. Any other choice shows everything again.
  return only ? [{ key: 'soon', label: 'Expiring soon', count: s.orgs.filter((o) => only.includes(o.username)).length, note: 'Scratch orgs', on: true, pick: () => {} }, ...rows] : rows;
}

/** The connections at a glance. Each number is also a filter. */
export function Overview() {
  const { t, tone } = useUi();
  const filters = useFilters();
  if (!filters.length) return null;
  return (
    <div role="group" aria-label="Show" style={{ display: 'flex', flexWrap: 'wrap', gap: 1, margin: '14px 8px 12px', border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, background: t.divider, overflow: 'hidden' }}>
      {filters.map((f) => (
        // The solid shade under the tint keeps the lines between two cells crisp.
        <div key={f.key} style={{ flex: '1 1 88px', minWidth: 0, display: 'flex', background: t.contentBg }}>
          <button type="button" className="od-stat" onClick={f.pick} aria-pressed={f.on} title={f.note} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, padding: '10px 12px 11px', border: 0, background: f.on ? t.codeBg : 'transparent', boxShadow: f.on ? `inset 0 -2px 0 ${t.accent}` : 'none', color: t.text, textAlign: 'left' }}>
            <span style={{ ...ONE_LINE, fontSize: 12, fontWeight: f.on ? 600 : 500, color: f.on ? t.text : t.text2 }}>{f.label}</span>
            <span style={{ fontSize: 20, fontWeight: 600, lineHeight: '26px', letterSpacing: '-0.01em', fontVariantNumeric: 'tabular-nums', color: f.key === 'attention' ? tone('orange')[1] : t.text }}>{f.count}</span>
            <span style={{ ...ONE_LINE, fontSize: 12, color: t.text2 }}>{f.note}</span>
          </button>
        </div>
      ))}
    </div>
  );
}

const ONE_LINE = { maxWidth: '100%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const;

/** The environments, as filters, and how the list is grouped. */
export function Filters() {
  const { s, act } = useStore();
  const { t, selBg } = useUi();
  const looks = s.settings.orgLooks;
  const envs = ENV_KEYS.map((env) => ({ env, count: s.orgs.filter((o) => envOf(o, looks) === env).length })).filter((e) => e.count > 0);
  const gone = !!s.envFilter && s.loaded && !envs.some((e) => e.env === s.envFilter);
  useEffect(() => {
    if (gone) act.set({ envFilter: null });
  }, [gone, act]);
  if (!s.orgs.length) return null;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: '0 8px 8px' }}>
      <div role="group" aria-label="Environment" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {envs.length > 1 &&
          envs.map(({ env, count }) => {
            const on = s.envFilter === env;
            return (
              <button key={env} type="button" className="od-act" aria-pressed={on} onClick={() => act.set({ envFilter: on ? null : env })} style={{ height: 26, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0 8px 0 5px', borderRadius: t.btnRadius, border: `1px solid ${on ? t.accent : t.divider}`, background: on ? selBg : 'transparent', color: t.text2, fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
                <EnvLabel env={env} />
                {count}
              </button>
            );
          })}
      </div>
      <span style={{ flex: 1 }} />
      <Select<GroupBy>
        plain
        label="Group connections"
        value={s.settings.groupBy}
        onChange={(groupBy) => act.updateSettings({ groupBy })}
        options={[
          { value: 'type', label: 'Group by type' },
          { value: 'org', label: 'Group by org' },
          { value: 'none', label: 'No groups' },
        ]}
      />
    </div>
  );
}

export function ExpiredBanner() {
  const { s, act } = useStore();
  const { t } = useUi();
  const expired = s.orgs.filter((o) => o.status === 'expired');
  const n = expired.length;
  if (!n || s.bannerHidden) return null;
  return (
    <div role="status" style={{ margin: '0 8px 8px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px', padding: '4px 4px 4px 10px', borderRadius: t.bannerRadius, background: t.bannerBg, border: t.bannerBorder, fontSize: 13 }}>
      <span aria-hidden style={{ display: 'inline-flex', color: t.bannerIcon }}>
        <TriangleAlert size={16} strokeWidth={2} />
      </span>
      <span style={{ flex: '1 1 260px' }}>
        {n === 1 ? `Scratch org ${expired[0].name} has expired.` : `${n} scratch orgs have expired: ${nameList(expired.map((o) => o.name))}.`} Clean up removes their leftover
        sign-ins from this computer.
      </span>
      <SecondaryButton onClick={() => act.cleanUp()} disabled={s.cleaning} style={{ height: 24, padding: '0 10px', fontSize: 13 }}>
        {s.cleaning && <Spinner size={12} />}
        {s.cleaning ? 'Cleaning up…' : 'Clean up'}
      </SecondaryButton>
      <IconButton label="Dismiss" onClick={() => act.set({ bannerHidden: true })} style={{ width: 28, height: 28 }}>
        <X size={13} strokeWidth={2.2} aria-hidden />
      </IconButton>
    </div>
  );
}

/**
 * `child`: a sandbox or scratch org listed under its production org or Dev Hub.
 * `menuOn`: the username of the row whose right-click menu is open, if any.
 */
function Row({ o, child, menuOn, onMenu, dragged, line, onGrab, onStep }: { o: Org; child?: boolean; menuOn?: string; onMenu: (o: Org, e: MouseEvent<HTMLDivElement>) => void; dragged: boolean; line?: 'top' | 'bottom'; onGrab?: (o: Org, e: ReactPointerEvent<HTMLDivElement>) => void; onStep: (o: Org, by: 1 | -1) => void }) {
  const { s, act } = useStore();
  const { t, mac, selBg, inspBg, inspRing } = useUi();
  const { members } = usePools();
  const sel = !!s.selected[o.username];
  const insp = s.inspect === o.username;
  const live = liveStatus(s, o);
  const inspect = () => act.set({ inspect: o.username, aliasDraft: null });
  const cell = { fontSize: 13, color: t.text2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const;
  return (
    // The whole row opens the details. The name stays a button for the keyboard,
    // and the checkbox and the row's own buttons keep their clicks.
    <div
      className="od-row od-orgs"
      data-user={o.username}
      onPointerDown={onGrab && ((e) => onGrab(o, e))}
      // While a row's menu is open, the pointer lights no other row.
      data-state={sel ? 'selected' : insp ? 'open' : menuOn === o.username ? 'menu' : menuOn ? 'idle' : undefined}
      onContextMenu={(e) => onMenu(o, e)}
      // Control-click is a right-click on macOS: it opens the menu and presses nothing.
      onClickCapture={(e) => {
        if (!mac || !e.ctrlKey) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('button, input, a, label')) inspect();
      }}
      style={{
        position: 'relative',
        opacity: dragged ? 0.45 : 1,
        cursor: 'pointer',
        display: 'grid',
        gridTemplateColumns: `var(--org-grid, ${GRID})`,
        alignItems: 'center',
        columnGap: 12,
        minHeight: 50,
        padding: '0 8px',
        borderRadius: t.rowRadius,
        background: sel ? selBg : insp ? inspBg : undefined,
        boxShadow: insp ? inspRing : 'none',
      }}
    >
      {onGrab && <GripVertical className="od-grip" size={12} strokeWidth={2} aria-hidden style={{ position: 'absolute', left: -1, top: 'calc(50% - 6px)', color: t.text2 }} />}
      {line && <DropLine edge={line} />}
      <label style={{ display: 'flex', alignItems: 'center', alignSelf: 'stretch', cursor: 'pointer' }}>
        <input type="checkbox" checked={sel} onChange={() => act.toggleSelect(o.username)} aria-label={`Select ${o.name}`} style={{ width: 13, height: 13, margin: 0, accentColor: t.accent }} />
      </label>
      <button type="button" data-row-name onClick={inspect} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        onKeyDown={(e) => {
          if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
          e.preventDefault();
          onStep(o, e.key === 'ArrowUp' ? -1 : 1);
        }}
        style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, height: 50, padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 13, textAlign: 'left' }}>
        {child && <span aria-hidden style={{ flex: '0 0 auto', width: 8, height: 12, margin: '-10px 0 0 8px', borderLeft: `1px solid ${t.dashed}`, borderBottom: `1px solid ${t.dashed}` }} />}
        <OrgTile org={o} size={32} />
        <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{o.name}</span>
            {s.settings.activeUsername === o.username && <Chip>Active</Chip>}
            {o.isDefault && s.settings.showCommands && <Chip>CLI default</Chip>}
            {o.isDevHubDefault && <Chip>Dev Hub</Chip>}
            {s.settings.showPools && members.has(o.username) && <Chip>In pool</Chip>}
          </span>
          <span title={o.username} style={{ ...cell, fontSize: 12 }}>
            {o.username}
          </span>
        </span>
      </button>
      <span title={`${KINDS[o.kind].label}${o.sub ? ` · ${o.sub}` : ''}`} style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        {/* As wide as the widest tag, so what follows lines up. */}
        <span style={{ flex: '0 0 68px', display: 'flex' }}>
          <EnvTag org={o} />
        </span>
        {/* Under a heading that names the kind, only what's particular to this org. */}
        <span style={cell}>{s.settings.groupBy === 'type' && o.sub ? o.sub : [KINDS[o.kind].label, o.sub].filter(Boolean).join(' · ')}</span>
      </span>
      <StatusText status={live.status} label={live.label} />
      <span className="od-org-used" style={cell}>{relTime(o.lastUsedMs, Date.now())}</span>
      <span style={{ display: 'flex', gap: 2, justifyContent: 'flex-end' }}>
        <IconButton label={`Open ${o.name} in browser`} title="Open in browser" onClick={() => act.openOrg(o)} disabled={o.status === 'expired'}>
          <ExternalLink size={15} strokeWidth={1.9} aria-hidden />
        </IconButton>
        <IconButton label={`Details for ${o.name}`} title="Details" onClick={inspect}>
          <Ellipsis size={16} strokeWidth={2.4} aria-hidden />
        </IconButton>
      </span>
    </div>
  );
}

/** Where a dragged row or family lands. */
function DropLine({ edge }: { edge: 'top' | 'bottom' }) {
  const { t } = useUi();
  return <span aria-hidden style={{ position: 'absolute', zIndex: 1, left: 4, right: 4, [edge]: -1, height: 2, borderRadius: 1, background: t.accent, pointerEvents: 'none' }} />;
}

const SORT_KEY = 'mdivo-sf.sort';
const SORT_WORDS: Record<SortKey, { label: string; asc: string; desc: string }> = {
  mine: { label: 'My order', asc: 'your way', desc: 'your way' },
  name: { label: 'Name', asc: 'A to Z', desc: 'Z to A' },
  type: { label: 'Environment', asc: 'Production first', desc: 'scratch orgs first' },
  status: { label: 'Status', asc: 'needs attention first', desc: 'connected first' },
  used: { label: 'Last used', asc: 'oldest first', desc: 'newest first' },
};

/** The chosen sort, remembered on this computer. */
function useSort(): [Sort, (key: SortKey) => void] {
  const [sort, setSort] = useState<Sort>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(SORT_KEY) ?? 'null') as Sort | null;
      if (v && v.key in SORT_WORDS && (v.dir === 'asc' || v.dir === 'desc')) return v;
    } catch {
      /* storage can be unavailable */
    }
    return DEFAULT_SORT;
  });
  const choose = (key: SortKey) => {
    const next: Sort = sort.key === key && key !== 'mine' ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: FIRST_DIR[key] };
    setSort(next);
    try {
      localStorage.setItem(SORT_KEY, JSON.stringify(next));
    } catch {
      /* storage can be unavailable */
    }
  };
  return [sort, choose];
}

function SortHead({ k, sort, onSort }: { k: SortKey; sort: Sort; onSort: (k: SortKey) => void }) {
  const { t } = useUi();
  const on = sort.key === k;
  const w = SORT_WORDS[k];
  const Arrow = on && sort.dir === 'desc' ? ChevronDown : ChevronUp;
  return (
    <button
      type="button"
      className="od-act od-sort"
      data-on={on || undefined}
      onClick={() => onSort(k)}
      title={k === 'mine' ? 'Drag connections up or down to set your own order' : undefined}
      aria-label={on ? `${w.label}, sorted ${w[sort.dir]}${k === 'mine' ? '' : '. Change order'}` : k === 'mine' ? 'Use my own order' : `Sort by ${w.label.toLowerCase()}`}
      style={{
        justifySelf: 'start',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 3,
        height: 24,
        padding: '0 6px',
        margin: '0 -6px',
        border: 0,
        borderRadius: 6,
        background: 'transparent',
        color: on ? t.text : t.text2,
        fontSize: 12,
        fontWeight: on ? 600 : 500,
        whiteSpace: 'nowrap',
      }}
    >
      {w.label}
      {k !== 'mine' && <Arrow className="od-sort-i" size={13} strokeWidth={2.4} aria-hidden />}
    </button>
  );
}

export function OrgTable() {
  const { s, act } = useStore();
  const { t } = useUi();
  const [picker, pickFile] = useImportPicker();
  const [sort, onSort] = useSort();
  const pools = usePools();
  const visible = sortOrgs(useVisibleOrgs(), sort);
  const allSelected = visible.length > 0 && visible.every((o) => s.selected[o.username]);
  // A right-click on a row opens the menu the sidebar's connections have, at the pointer.
  const [menu, setMenu] = useState<{ username: string; x: number; y: number } | null>(null);
  const menuOrg = menu ? visible.find((o) => o.username === menu.username) : undefined;
  /** The name button of the row the menu opened on, which gets the focus back. */
  const menuRow = useRef<HTMLButtonElement | null>(null);
  const closeMenu = useCallback((refocus: boolean) => {
    setMenu(null);
    if (refocus) menuRow.current?.focus();
  }, []);
  const openMenu = (o: Org, e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    act.set({ pop: null });
    menuRow.current = e.currentTarget.querySelector<HTMLButtonElement>('[data-row-name]');
    setMenu({ username: o.username, ...menuOrigin({ x: e.clientX, y: e.clientY }, e.currentTarget.getBoundingClientRect()) });
  };
  // A row that's gone from the list takes its menu with it, and scrolling the list would
  // leave the menu behind.
  const menuGone = !!menu && !menuOrg;
  useEffect(() => {
    if (menuGone) setMenu(null);
  }, [menuGone]);
  const menuOpen = !!menuOrg;
  useEffect(() => {
    if (!menuOpen) return;
    const onScroll = () => setMenu(null);
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [menuOpen]);
  const [drag, setDrag] = useState<{ username: string; target?: string; after: boolean } | null>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  /** A drag just ended, so the click that comes with it opens nothing. */
  const wasDrag = useRef(false);
  // Grouping by org can ask production orgs for their sandboxes, once a session.
  const byOrg = s.settings.groupBy === 'org';
  useEffect(() => {
    if (byOrg && s.loaded) act.findSandboxParents();
  }, [byOrg, s.loaded, s.orgs, act]);

  if (!s.loaded) {
    return (
      <div style={{ padding: '12px 0' }}>
        <Skeleton tile rows={8} label="Loading your connections from the Salesforce CLI…" />
      </div>
    );
  }

  if (!s.orgs.length) {
    return (
      <EmptyState
        Icon={s.listError ? TriangleAlert : Cloud}
        title={s.listError ? "Couldn't read your connections" : 'No connections yet'}
        action={
          s.listError ? (
            <SecondaryButton onClick={() => act.refresh()}>Try again</SecondaryButton>
          ) : (
            <>
              <PrimaryButton onClick={() => act.openAdd()} style={{ padding: '0 14px 0 10px' }}>
                <Plus size={15} strokeWidth={2.4} aria-hidden />
                Add connection
              </PrimaryButton>
              <SecondaryButton onClick={pickFile}>Import from a file…</SecondaryButton>
              {picker}
            </>
          )
        }
      >
        {s.listError ?? 'Sign in to a Salesforce org with your browser. Your password goes only to Salesforce.'}
      </EmptyState>
    );
  }

  const by = s.settings.groupBy;
  const mine = sort.key === 'mine';
  const groupsOf = (rows: Org[]): { key: string; title: string; rows: Org[]; header: boolean; head?: string; note?: string | null }[] => {
    if (by === 'type') return CATS.map((c) => ({ key: c.key, title: c.title, rows: rows.filter((o) => o.kind === c.key), header: true })).filter((g) => g.rows.length);
    if (by !== 'org') return rows.length ? [{ key: 'all', title: 'All connections', rows, header: false }] : [];
    const families = groupFamilies(s.orgs, rows, s.settings.orgFamilies, s.sandboxLinks, mine);
    return families.map((f) => ({ key: f.key, title: f.title, rows: f.rows, header: families.length > 1 || f.key !== OTHERS_KEY, head: f.head?.username, note: f.note }));
  };
  const groups = groupsOf(visible);
  const isHead = (username: string) => groups.some((g) => g.head === username);
  /** What a row can trade places with, itself included: the rest of its group, or for the org that heads a family, the other families (by their first row). */
  const peersOf = (username: string): string[] => {
    if (isHead(username)) return groups.filter((g) => g.key !== OTHERS_KEY).map((g) => g.rows[0].username);
    const g = groups.find((x) => x.rows.some((o) => o.username === username));
    return g ? g.rows.map((o) => o.username).filter((u) => u !== g.head) : [];
  };
  const place = (username: string, target: string, after: boolean) => {
    // The first move starts from the order on screen, with the connections a filter hides in it too.
    const from = mine ? s.orgs : groupsOf(sortOrgs(s.orgs, sort)).flatMap((g) => g.rows);
    act.setOrder(moveName(from.map((o) => o.username), username, target, after));
    if (!mine) onSort('mine');
  };
  const step = (o: Org, by: 1 | -1) => {
    const peers = peersOf(o.username);
    const target = peers[peers.indexOf(o.username) + by];
    if (!target) return undefined;
    return () => {
      place(o.username, target, by === 1);
      // Moving the row in the page can drop its focus.
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-user="${CSS.escape(o.username)}"] [data-row-name]`)?.focus());
    };
  };
  const grab = (o: Org, e: ReactPointerEvent<HTMLDivElement>) => {
    const on = (e.target as HTMLElement).closest('button, input, a, label');
    if (e.button !== 0 || e.ctrlKey || (on && !on.hasAttribute('data-row-name'))) return;
    stopDrag.current?.();
    const list = e.currentTarget.closest('section')!.parentElement!;
    const startY = e.clientY;
    const family = isHead(o.username);
    const peers = peersOf(o.username);
    const from = peers.indexOf(o.username);
    let drop: { target: string; after: boolean } | null = null;
    const move = (ev: PointerEvent) => {
      if (!wasDrag.current && Math.abs(ev.clientY - startY) < 5) return;
      wasDrag.current = true;
      // The first one whose middle is below the pointer is what it lands before.
      const boxes = peers.map((u) => {
        const row = list.querySelector(`[data-user="${CSS.escape(u)}"]`);
        return ((family && row?.closest('section')) || row)?.getBoundingClientRect();
      });
      const below = boxes.findIndex((b) => !!b && ev.clientY < b.top + b.height / 2);
      const at = below < 0 ? peers.length : below;
      const stays = at === from || at === from + 1;
      drop = stays ? null : at < peers.length ? { target: peers[at], after: false } : { target: peers[peers.length - 1], after: true };
      setDrag({ username: o.username, after: false, ...drop });
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
      window.removeEventListener('keydown', key, true);
      stopDrag.current = null;
      setDrag(null);
    };
    const up = () => {
      stop();
      if (drop) place(o.username, drop.target, drop.after);
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !wasDrag.current) return;
      ev.preventDefault();
      ev.stopPropagation();
      stop();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('blur', stop);
    window.addEventListener('keydown', key, true);
    stopDrag.current = stop;
  };

  return (
    <div
      style={{ containerType: 'inline-size' }}
      onPointerDownCapture={() => (wasDrag.current = false)}
      onClickCapture={(e) => {
        if (!wasDrag.current) return;
        wasDrag.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className="od-orgs" style={{ display: 'grid', gridTemplateColumns: `var(--org-grid, ${GRID})`, alignItems: 'center', columnGap: 12, height: 28, padding: '0 8px', fontSize: 12, fontWeight: 500, color: t.text2, borderBottom: `1px solid ${t.divider}` }}>
        <span style={{ display: 'flex' }}>
          <input
            type="checkbox"
            checked={allSelected}
            onChange={() => act.selectMany(visible.map((o) => o.username), !allSelected)}
            aria-label="Select all shown connections"
            style={{ width: 13, height: 13, margin: 0, accentColor: t.accent }}
          />
        </span>
        <SortHead k="name" sort={sort} onSort={onSort} />
        <SortHead k="type" sort={sort} onSort={onSort} />
        <SortHead k="status" sort={sort} onSort={onSort} />
        <span className="od-org-used">
          <SortHead k="used" sort={sort} onSort={onSort} />
        </span>
        <SortHead k="mine" sort={sort} onSort={onSort} />
      </div>
      {groups.map((g) => (
        <section key={g.key} aria-label={g.title} style={{ position: 'relative' }}>
          {drag?.target && drag.target === g.rows[0].username && isHead(drag.username) && <DropLine edge={drag.after ? 'bottom' : 'top'} />}
          {g.header && (
            <h2 style={{ margin: 0, display: 'flex', alignItems: 'baseline', gap: 6, padding: '16px 8px 4px', fontSize: 12, fontWeight: 600, color: t.text }}>
              {g.title}
              <span style={{ fontWeight: 400, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{g.rows.length}</span>
              {g.note && <span style={{ fontWeight: 400, color: t.text2 }}>{g.note}</span>}
            </h2>
          )}
          {g.rows.map((o) => (
            <Row key={o.username} o={o} child={by === 'org' && g.key !== OTHERS_KEY && o.username !== g.head} menuOn={menuOrg?.username} onMenu={openMenu}
              dragged={drag?.username === o.username || (!!drag && drag.username === g.head)}
              line={drag?.target === o.username && !isHead(drag.username) ? (drag.after ? 'bottom' : 'top') : undefined}
              onGrab={peersOf(o.username).length > 1 ? grab : undefined}
              onStep={(x, by) => step(x, by)?.()}
            />
          ))}
        </section>
      ))}
      {!visible.length && (
        <EmptyState
          Icon={Search}
          title={s.query.trim() ? `No connections match “${s.query.trim()}”` : 'No connections here'}
          action={
            <SecondaryButton
              onClick={() => {
                pools.act.showAll();
                act.set({ query: '', filter: 'all', envFilter: null });
              }}
            >
              Show all
            </SecondaryButton>
          }
        />
      )}
      {menu && menuOrg && <ConnectionMenu org={menuOrg} x={menu.x} y={menu.y} from="page" onClose={closeMenu} move={{ up: step(menuOrg, -1), down: step(menuOrg, 1) }} />}
    </div>
  );
}
