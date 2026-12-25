import { LockButton } from './ProdLock';
import { useCallback, useEffect, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { ArrowDownUp, Boxes, CalendarClock, ChartNoAxesCombined, ChevronDown, ChevronRight, ChevronsUpDown, CircleHelp, Cloud, CloudUpload, DatabaseBackup, Download, Ellipsis, Gauge, Gift, GitBranch, Network, Package, PanelLeft, PenTool, Rocket, ScanSearch, ScrollText, Search, Settings as Gear, SquareCode, SquareKanban, Table2, TestTubes, UserCog, Waypoints } from 'lucide-react';
import { GraphqlIcon } from './icons';
import { useStore, type View } from '../state/store';
import { useUi } from '../theme/theme';
import { pageDigit, pageKeys, pageShortcut } from '../lib/page-keys';
import { paletteShortcut } from '../lib/palette';
import { envOf } from '../lib/org-look';
import { KINDS, STATUS } from '../lib/orgs';
import type { Settings } from '../lib/types';
import { ConnectionMenu } from './ConnectionMenu';
import { useRemembered } from './Page';
import { ReminderDot } from './Pools';
import { EnvTag, OrgTile, StatusDot } from './ui';

/** Every page, in sidebar order, under its heading. Command-1 to Command-9, then Command-0 (Ctrl on Windows), open the ones shown. */
export const PAGES: { view: View; label: string; group: 'Org' | 'Data' | 'Code' | 'Release' | 'Work' | 'Apps'; Icon: typeof Table2; keywords?: string }[] = [
  { view: 'connections', label: 'Connections', group: 'Org', Icon: Cloud },
  { view: 'org', label: 'Org Info', group: 'Org', Icon: Gauge },
  { view: 'users', label: 'Users', group: 'Org', Icon: UserCog, keywords: 'permission sets groups password reset freeze unfreeze unlock locked out log in as login history profile' },
  { view: 'sandboxes', label: 'Sandboxes', group: 'Org', Icon: Boxes, keywords: 'sandbox create clone refresh copy activate environment' },
  { view: 'query', label: 'Query', group: 'Data', Icon: Table2 },
  { view: 'schema', label: 'Schema', group: 'Data', Icon: Network },
  { view: 'graphql', label: 'GraphQL', group: 'Data', Icon: GraphqlIcon },
  { view: 'data', label: 'Import & Export', group: 'Data', Icon: ArrowDownUp },
  { view: 'backup', label: 'Backup', group: 'Data', Icon: DatabaseBackup, keywords: 'backup back up export all data records attachments files documents metadata snapshot schedule daily weekly archive restore copy' },
  { view: 'apex', label: 'Anonymous Apex', group: 'Code', Icon: SquareCode },
  { view: 'tests', label: 'Apex Tests', group: 'Code', Icon: TestTubes },
  { view: 'logs', label: 'Debug Logs', group: 'Code', Icon: ScrollText },
  { view: 'jobs', label: 'Jobs', group: 'Code', Icon: CalendarClock, keywords: 'apex scheduled schedule cron batch queueable future async flex queue abort' },
  { view: 'analyzer', label: 'Code Analyzer', group: 'Code', Icon: ScanSearch },
  { view: 'uses', label: 'Where Used', group: 'Code', Icon: Waypoints, keywords: 'where is this used dependency dependencies impact references field class flow report layout' },
  { view: 'pipeline', label: 'Pipeline', group: 'Release', Icon: GitBranch, keywords: 'pipeline git github gitlab branch branches commit push merge pull request stages dev sit uat preprod prod promote' },
  { view: 'release', label: 'Release', group: 'Release', Icon: Rocket, keywords: 'release compare two orgs move changes undo roll back rollback promote difference history' },
  { view: 'deploy', label: 'Deploy & Retrieve', group: 'Release', Icon: CloudUpload },
  { view: 'packages', label: 'Packages', group: 'Release', Icon: Package },
  { view: 'tasks', label: 'Tasks', group: 'Work', Icon: SquareKanban, keywords: 'task board jira kanban ticket story issue bug to do todo backlog' },
  { view: 'drawings', label: 'Drawings', group: 'Work', Icon: PenTool, keywords: 'excalidraw draw drawing diagram whiteboard sketch flowchart architecture mermaid' },
  { view: 'tableau', label: 'Tableau Next', group: 'Apps', Icon: ChartNoAxesCombined, keywords: 'reports dashboards visualizations semantic models workspace move copy between orgs' },
  { view: 'loyalty', label: 'Loyalty', group: 'Apps', Icon: Gift, keywords: 'loyalty cloud management program members points balance ledger transaction journal tier promotion accrual redemption' },
];

/** The pages the sidebar shows: Packages can be turned off in Settings. */
export function shownPages(settings: Pick<Settings, 'showPackages'>): typeof PAGES {
  return PAGES.filter((p) => p.view !== 'packages' || settings.showPackages);
}

/** The gap around the page's sheet, and the sidebar's width: open, or folded to icons. */
export const GAP = 8;
const WIDTH = 220;
const RAIL = 60;

export const sidebarShortcut = (mac: boolean) => (mac ? '⌃⌘S' : 'Ctrl+B');

const views = (pages: typeof PAGES) => pages.map((p) => p.view);

/** The page behind each of Command-1 to 9 and 0, as picked in Settings or in the sidebar's order. */
export function shownPageKeys(settings: Pick<Settings, 'showPackages' | 'pageShortcuts'>): (View | '')[] {
  return pageKeys(settings.pageShortcuts, views(shownPages(settings)), views(PAGES));
}

/** The keyboard shortcut that collapses or expands the sidebar: Control-Command-S on macOS, Ctrl+B on Windows. */
export function isSidebarShortcut(e: KeyboardEvent, mac: boolean): boolean {
  if (e.altKey || e.shiftKey) return false;
  return mac ? e.metaKey && e.ctrlKey && e.code === 'KeyS' : e.ctrlKey && !e.metaKey && e.code === 'KeyB';
}

/** The page a Command-1…9 or Command-0 (Ctrl on Windows) press opens. A hidden page doesn't open. */
export function pageForShortcut(e: KeyboardEvent, mac: boolean, settings: Pick<Settings, 'showPackages' | 'pageShortcuts'>): View | null {
  const i = pageDigit(e, mac);
  if (i === null) return null;
  const view = shownPageKeys(settings)[i];
  return shownPages(settings).find((p) => p.view === view)?.view ?? null;
}

/** The button that folds the sidebar to icons and back. */
function SidebarToggle({ style }: { style?: CSSProperties }) {
  const { s, act } = useStore();
  const { t, mac } = useUi();
  const collapsed = s.settings.sidebarCollapsed;
  const what = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  return (
    <button
      type="button"
      className="od-act"
      onClick={() => act.updateSettings({ sidebarCollapsed: !collapsed })}
      aria-label={what}
      aria-expanded={!collapsed}
      title={`${what} (${sidebarShortcut(mac)})`}
      style={{
        flex: '0 0 auto',
        width: 28,
        height: 28,
        padding: 0,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: 0,
        borderRadius: t.navRadius,
        background: 'transparent',
        color: 'inherit',
        ...style,
      }}
    >
      <PanelLeft size={16} strokeWidth={1.7} aria-hidden />
    </button>
  );
}

/** The sidebar: the active org, search and every page. Collapsed, it keeps the icons. */
export function Sidebar({ onSearch }: { onSearch: () => void }) {
  const { s, act } = useStore();
  const { t, mac } = useUi();
  // Updates show only when there is one, or one is under way.
  const cli = s.cliUpd;
  const busy = cli.state === 'updating';
  const cliNews = cli.state === 'available' || busy;
  const newsKey = cliNews ? (cli.latest ?? '') : '';
  const [later, setLater] = useState('');
  const anyUpdate = cliNews && (busy || later !== newsKey);
  const pages = shownPages(s.settings);
  const keys = shownPageKeys(s.settings);
  /** A page's tooltip: its name, and its shortcut when it has one. */
  const pageTip = (view: View, label: string) => {
    const k = pageShortcut(mac, keys, view);
    return k ? `${label} (${k})` : label;
  };
  const groups = [...new Set(pages.map((p) => p.group))].map((name) => ({ name, pages: pages.filter((p) => p.group === name) }));
  const [closed, setClosed] = useRemembered<Record<string, boolean>>('mdivo-sf.sidebar', (raw) => (raw && typeof raw === 'object' ? (raw as Record<string, boolean>) : {}));
  // In a short window the list scrolls, and the update notice makes it shorter.
  useEffect(() => {
    document.querySelector('nav[aria-label=Main] [aria-current=page]')?.scrollIntoView({ block: 'nearest' });
  }, [s.view, anyUpdate, s.settings.sidebarCollapsed, s.orgs.length]);
  const rail = s.settings.sidebarCollapsed;
  // Folded, it's still as wide as the window buttons macOS draws over it.
  const width = rail ? (mac ? Math.max(RAIL, s.buttons.right + 8) : RAIL) : WIDTH;
  const pad = rail ? (width - 36) / 2 : 10;

  const toggleUpdates = () => act.set({ pop: s.pop === 'upd' ? null : 'upd' });
  const toggleSettings = () => act.set({ pop: s.pop === 'settings' ? null : 'settings' });
  const settingsTip = `Settings (${mac ? '⌘,' : 'Ctrl+,'})`;
  return (
    <nav aria-label="Main" className="od-side" style={{ flex: `0 0 ${width}px`, boxSizing: 'border-box', minHeight: 0, display: 'flex', flexDirection: 'column', color: t.sideText, overflow: 'hidden' }}>
      {/* Level with the window buttons, which macOS draws over it. */}
      <div data-tauri-drag-region style={{ flex: `0 0 ${2 * s.buttons.centerY}px`, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', paddingRight: 8, color: t.sideText2 }}>{!rail && <SidebarToggle />}</div>
      <div style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', alignItems: rail ? 'center' : 'stretch', gap: 8, padding: rail ? '0 0 8px' : '2px 10px 8px' }}>
        {rail && <SidebarToggle style={{ width: 36, color: t.sideText2 }} />}
        <OrgCard rail={rail} />
        <button
          type="button"
          className="od-act"
          onClick={onSearch}
          aria-haspopup="dialog"
          aria-label="Search pages, orgs and actions"
          title={rail ? `Search (${paletteShortcut(mac)})` : undefined}
          style={{ width: rail ? 36 : undefined, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: rail ? 0 : '0 8px', border: rail ? 0 : `1px solid ${t.sideLine}`, borderRadius: t.searchRadius, background: rail ? 'transparent' : t.sideField, color: t.sideText2, fontSize: 13 }}
        >
          <Search size={rail ? 16 : 14} strokeWidth={rail ? 1.8 : 2} aria-hidden />
          {!rail && (
            <>
              <span style={{ flex: 1, textAlign: 'left' }}>Search</span>
              <span aria-hidden style={{ fontSize: 11 }}>
                {paletteShortcut(mac)}
              </span>
            </>
          )}
        </button>
      </div>
      <div style={{ flex: '1 1 0', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: rail ? 0 : 10, padding: `4px ${pad}px 12px` }}>
        {groups.map((g, i) => {
          const shut = !rail && !!closed[g.name];
          const Caret = shut ? ChevronRight : ChevronDown;
          return (
            <div key={g.name} role="group" aria-label={g.name} style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 1, ...(rail && i > 0 ? { borderTop: `1px solid ${t.sideLine}`, marginTop: 7, paddingTop: 7 } : {}) }}>
              {!rail && (
                <button type="button" className="od-sect" onClick={() => setClosed({ [g.name]: !shut })} aria-expanded={!shut} style={{ display: 'flex', alignItems: 'center', gap: 4, height: 22, padding: '0 8px', border: 0, background: 'transparent', color: t.sideText2, fontSize: 11, fontWeight: 600 }}>
                  {g.name}
                  <Caret size={11} strokeWidth={2.4} aria-hidden className={shut ? undefined : 'od-sect-i'} />
                </button>
              )}
              {/* A closed section still shows the page that's open. */}
              {g.pages
                .filter((p) => !shut || p.view === s.view)
                .map(({ view, label, Icon }) => {
                  const current = s.view === view;
                  return (
                    <NavItem key={view} rail={rail} label={label} current={current} onClick={() => act.showView(view)} title={pageTip(view, label)}>
                      <Icon size={16} strokeWidth={current ? 2 : 1.7} aria-hidden style={{ flex: '0 0 auto', color: current ? t.navIcon : t.sideText2 }} />
                      {!rail && <span style={{ flex: 1 }}>{label}</span>}
                      {view === 'connections' && <ReminderDot corner={rail && 3} />}
                    </NavItem>
                  );
                })}
            </div>
          );
        })}
      </div>
      {anyUpdate &&
        (rail ? (
          <div style={{ flex: '0 0 auto', padding: `4px ${pad}px` }}>
            <NavItem rail label={`${busy ? 'Updating to' : 'Update to'} Salesforce CLI ${cli.latest}`} onClick={toggleUpdates} expanded={s.pop === 'upd'}>
              <Download size={16} strokeWidth={1.8} aria-hidden style={{ color: t.navIcon }} />
            </NavItem>
          </div>
        ) : (
          <div role="status" style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 4, margin: '6px 10px', padding: '8px 10px', borderRadius: t.cardRadius, border: `1px solid ${t.sideLine}`, background: t.sideField, fontSize: 12 }}>
            <span>
              {busy ? 'Updating to' : 'Update to'} Salesforce CLI {cli.latest}
            </span>
            <span style={{ display: 'flex', gap: 12 }}>
              <TextButton onClick={toggleUpdates} expanded={s.pop === 'upd'}>
                {busy ? 'Details' : 'Update'}
              </TextButton>
              {!busy && <TextButton onClick={() => setLater(newsKey)}>Later</TextButton>}
            </span>
          </div>
        ))}
      <div style={{ flex: '0 0 auto', display: 'flex', flexDirection: rail ? 'column' : 'row', alignItems: 'center', gap: 2, padding: `6px ${pad}px 8px`, borderTop: `1px solid ${t.sideLine}` }}>
        <div style={{ flex: rail ? undefined : 1, display: 'flex', flexDirection: 'column' }}>
          <NavItem rail={rail} label="Settings" onClick={toggleSettings} title={settingsTip} expanded={s.pop === 'settings'}>
            <Gear size={16} strokeWidth={1.7} aria-hidden style={{ color: t.sideText2 }} />
            {!rail && <span style={{ flex: 1 }}>Settings</span>}
          </NavItem>
        </div>
        <SideButton label="About mdivo-sf" onClick={() => act.set({ dialog: 'about', pop: null })}>
          <CircleHelp size={16} strokeWidth={1.7} aria-hidden />
        </SideButton>
      </div>
    </nav>
  );
}

/** The active org, like the account in System Settings: a click changes it, and … has everything else you can do with it. */
function OrgCard({ rail }: { rail: boolean }) {
  const { s, act } = useStore();
  const { t, mac } = useUi();
  const org = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback((refocus: boolean) => {
    setMenu(null);
    if (refocus) document.getElementById('active-picker')?.focus();
  }, []);
  useEffect(() => setMenu(null), [org?.username]);
  const env = org && envOf(org, s.settings.orgLooks);
  const menuUnder = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (!org) return;
    const r = e.currentTarget.getBoundingClientRect();
    act.set({ pop: null });
    setMenu({ x: r.left, y: r.bottom + 4 });
  };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 2, paddingRight: rail ? 0 : 4, borderRadius: t.cardRadius, ...(rail ? {} : { border: `1px solid ${t.sideLine}`, background: t.sideField }) }}>
      <button
        id="active-picker"
        type="button"
        className="od-act"
        // Control-click is a right-click on macOS: it opens the menu, not the picker.
        onClick={(e) => !(mac && e.ctrlKey) && act.set({ pop: s.pop === 'picker' ? null : 'picker' })}
        onContextMenu={menuUnder}
        aria-haspopup="dialog"
        aria-expanded={s.pop === 'picker'}
        aria-label={org ? `Active connection: ${org.name}, ${KINDS[org.kind].label}, ${org.statusLabel}. Change it` : 'Choose the active connection'}
        disabled={!s.orgs.length}
        title={rail ? (org?.name ?? 'Choose an org') : undefined}
        style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', alignItems: 'center', gap: 9, padding: rail ? 3 : 7, border: 0, borderRadius: t.cardRadius, background: 'transparent', color: 'inherit', textAlign: 'left', opacity: 1 }}
      >
        {org ? <OrgTile org={org} size={rail ? 34 : 32} /> : rail && <Cloud size={18} strokeWidth={1.7} aria-hidden style={{ margin: 6 }} />}
        {!rail && <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{org?.name ?? (s.orgs.length ? 'Choose an org' : 'No orgs yet')}</span>
          {org && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: t.sideText2, whiteSpace: 'nowrap' }}>
              <EnvTag org={org} />
              <StatusDot status={org.status} size={6} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {/* The tag says enough, unless a production org was given another one. */}
                {[(!env || (org.kind === 'prod' && env !== 'prod')) && KINDS[org.kind].label, STATUS[org.status].attention && org.statusLabel].filter(Boolean).join(', ')}
              </span>
            </span>
          )}
        </span>}
        {!rail && <ChevronsUpDown size={13} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', color: t.sideText2 }} />}
      </button>
      {org && !rail && (
        <span style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column' }}>
          <SideButton label={`More for ${org.name}`} title="Open, login link, share access…" onClick={menuUnder} menu>
            <Ellipsis size={16} strokeWidth={2} aria-hidden />
          </SideButton>
          <LockButton org={org} />
        </span>
      )}
      {menu && org && <ConnectionMenu org={org} x={menu.x} y={menu.y} onClose={closeMenu} />}
    </div>
  );
}

function SideButton({ label, title = label, onClick, menu, children }: { label: string; title?: string; onClick: (e: MouseEvent<HTMLButtonElement>) => void; menu?: boolean; children: ReactNode }) {
  const { t } = useUi();
  return (
    <button type="button" className="od-act" onClick={onClick} aria-haspopup={menu ? 'menu' : 'dialog'} aria-label={label} title={title} style={{ flex: '0 0 auto', width: 26, height: 26, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: t.navRadius, background: 'transparent', color: t.sideText2 }}>
      {children}
    </button>
  );
}

function TextButton({ onClick, expanded, children }: { onClick: () => void; expanded?: boolean; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-haspopup={expanded === undefined ? undefined : 'dialog'} aria-expanded={expanded} style={{ padding: 0, border: 0, background: 'transparent', color: 'inherit', fontWeight: 600 }}>
      {children}
    </button>
  );
}

/** A row in the sidebar: a page, or with `expanded`, something that opens over it. */
function NavItem({ current = false, rail, label, expanded, onClick, title = label, children }: { current?: boolean; rail: boolean; label: string; expanded?: boolean; onClick: () => void; title?: string; children: ReactNode }) {
  const { t } = useUi();
  return (
    <button
      type="button"
      className={current ? undefined : 'od-act'}
      onClick={onClick}
      title={title}
      aria-label={rail ? label : undefined}
      aria-current={current ? 'page' : undefined}
      aria-haspopup={expanded === undefined ? undefined : 'dialog'}
      aria-expanded={expanded}
      style={{ position: 'relative', flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 9, width: rail ? 36 : undefined, height: rail ? 30 : t.navH, padding: rail ? 0 : '0 8px', border: 0, borderRadius: t.navRadius, background: current ? t.navOn : 'transparent', color: 'inherit', fontSize: 13, fontWeight: current ? 600 : 450, textAlign: 'left' }}
    >
      {children}
    </button>
  );
}
