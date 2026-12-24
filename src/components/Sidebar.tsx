import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { ArrowDownUp, Boxes, CalendarClock, ChartNoAxesCombined, Check, ChevronDown, ChevronRight, DatabaseBackup, Cloud, CloudUpload, Download, Ellipsis, Gauge, Network, Package, PanelLeft, ScanSearch, ScrollText, SquareCode, Table2, TestTubes, TriangleAlert, UserCog } from 'lucide-react';
import { GraphqlIcon } from './icons';
import { useStore, type View } from '../state/store';
import { useUi } from '../theme/theme';
import { pageDigit, pageKeys, pageShortcut } from '../lib/page-keys';
import { RAIL_BUTTON, railFit, railIcon } from '../lib/rail';
import { KINDS } from '../lib/orgs';
import type { GroupBy, Settings } from '../lib/types';
import { ConnectionMenu } from './ConnectionMenu';
import { useFilters } from './Connections';
import { useFrame } from './Frame';
import { useRemembered } from './Page';
import { KindAvatar, StatusDot } from './ui';

/** Every page, in sidebar order, under its heading. Command-1 to Command-9, then Command-0 (Ctrl on Windows), open the ones shown. */
export const PAGES: { view: View; label: string; group: 'Org' | 'Data' | 'Code' | 'Release'; Icon: typeof Table2; keywords?: string }[] = [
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
  { view: 'deploy', label: 'Deploy & Retrieve', group: 'Release', Icon: CloudUpload },
  { view: 'packages', label: 'Packages', group: 'Release', Icon: Package },
  { view: 'tableau', label: 'Tableau Next', group: 'Release', Icon: ChartNoAxesCombined, keywords: 'reports dashboards visualizations semantic models workspace move copy between orgs' },
];

/** The pages the sidebar shows: Packages can be turned off in Settings. */
export function shownPages(settings: Pick<Settings, 'showPackages'>): typeof PAGES {
  return PAGES.filter((p) => p.view !== 'packages' || settings.showPackages);
}

/** Width of the strip of orgs. Kept here: Frame imports this file, so it can't be read from there while loading. */
export const RAIL_WIDTH = 70;

/** Where popovers opened from the bottom left start: beside the strip of orgs. */
export const POP_LEFT = RAIL_WIDTH + 6;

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

/** The button that shows or hides the sidebar. */
export function SidebarToggle({ style }: { style?: CSSProperties }) {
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
        color: t.sideText2,
        ...style,
      }}
    >
      <PanelLeft size={16} strokeWidth={1.7} aria-hidden />
    </button>
  );
}

/** The pages of the org you're in, or on All orgs, ways to narrow the list. */
export function Sidebar() {
  const { s, act } = useStore();
  const { mac } = useUi();
  const f = useFrame();
  const rail = s.settings.sidebarCollapsed;
  const home = s.view === 'connections';
  // Updates show only when there is one, or one is under way.
  const cli = s.cliUpd;
  const busy = cli.state === 'updating';
  const cliNews = cli.state === 'available' || busy;
  const newsKey = cliNews ? (cli.latest ?? '') : '';
  const [later, setLater] = useState('');
  const anyUpdate = cliNews && (busy || later !== newsKey);
  const pages = shownPages(s.settings).filter((p) => p.view !== 'connections');
  const keys = shownPageKeys(s.settings);
  /** A page's tooltip: its name, and its shortcut when it has one. */
  const pageTip = (view: View, label: string) => {
    const k = pageShortcut(mac, keys, view);
    return k ? `${label} (${k})` : label;
  };
  const groups = [...new Set(pages.map((p) => p.group))].map((name) => ({ name, pages: pages.filter((p) => p.group === name) }));
  const [closed, setClosed] = useRemembered<Record<string, boolean>>('mdivo-sf.sidebar', (raw) => (raw && typeof raw === 'object' ? (raw as Record<string, boolean>) : {}));

  // The rail's buttons shrink to fit the window's height, so it doesn't scroll.
  const railRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(RAIL_BUTTON);
  const icon = railIcon(size);
  useLayoutEffect(() => {
    const el = railRef.current;
    if (!rail || !el) return;
    const fit = () => setSize(railFit(el));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [rail, home, pages.length, anyUpdate]);

  const toggleUpdates = () => act.set({ pop: s.pop === 'upd' ? null : 'upd' });
  // Folded, All orgs has its filters above the list instead.
  if (rail && home) return null;

  return (
    <nav
      ref={railRef}
      aria-label="Main"
      className="od-frame"
      style={{
        flex: `0 0 ${rail ? 48 : 212}px`,
        boxSizing: 'border-box',
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: rail ? 'center' : 'stretch',
        gap: 1,
        padding: rail ? '8px 0' : '0 8px 8px',
        background: f.side,
        color: f.text2,
        overflowX: 'hidden',
        overflowY: 'auto',
      }}
    >
      {rail ? (
        <>
          {groups.map((g, i) => (
            <Fragment key={g.name}>
              {i > 0 && <span aria-hidden style={{ flex: '0 0 1px', width: 22, margin: '5px 0', background: f.line }} />}
              {g.pages.map(({ view, label, Icon }) => (
                <RailButton key={view} size={size} label={label} tip={pageTip(view, label)} current={s.view === view} onClick={() => act.showView(view)}>
                  <Icon size={icon} strokeWidth={1.7} aria-hidden />
                </RailButton>
              ))}
            </Fragment>
          ))}
          <div data-rail-spacer="" style={{ flex: '1 1 8px', alignSelf: 'stretch' }} />
          {anyUpdate && (
            <RailButton size={size} label="An update is available" tip="Update available" onClick={toggleUpdates} expanded={s.pop === 'upd'}>
              <Download size={icon} strokeWidth={1.7} aria-hidden />
            </RailButton>
          )}
        </>
      ) : (
        <>
          {home ? <HomeList /> : <OrgHead />}
          {!home &&
            groups.map((g) => {
              const shut = !!closed[g.name];
              const Caret = shut ? ChevronRight : ChevronDown;
              return (
                <div key={g.name} role="group" aria-label={g.name} style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 1, marginBottom: 10 }}>
                  <SectionHead onClick={() => setClosed({ [g.name]: !shut })} expanded={!shut}>
                    <Caret size={13} strokeWidth={2.2} aria-hidden />
                    {g.name}
                  </SectionHead>
                  {/* A closed section still shows the page that's open. */}
                  {g.pages
                    .filter((p) => !shut || p.view === s.view)
                    .map(({ view, label, Icon }) => (
                      <NavItem key={view} current={s.view === view} onClick={() => act.showView(view)} title={pageTip(view, label)}>
                        <Icon size={16} strokeWidth={1.8} aria-hidden />
                        <span style={{ flex: 1 }}>{label}</span>
                      </NavItem>
                    ))}
                </div>
              );
            })}

          <div style={{ flex: '1 1 12px' }} />

          {anyUpdate && (
            <div role="status" style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '8px', borderTop: `1px solid ${f.line}`, fontSize: 12 }}>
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
          )}
        </>
      )}
    </nav>
  );
}

const HEAD: CSSProperties = { flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 2, minHeight: 60, marginBottom: 4 };

/** The org's name, which opens the picker, and everything else you can do with it. */
function OrgHead() {
  const { s, act } = useStore();
  const { t, mac } = useUi();
  const f = useFrame();
  const org = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback((refocus: boolean) => {
    setMenu(null);
    if (refocus) document.getElementById('active-picker')?.focus();
  }, []);
  useEffect(() => setMenu(null), [org?.username]);
  const menuUnder = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (!org) return;
    const r = e.currentTarget.getBoundingClientRect();
    act.set({ pop: null });
    setMenu({ x: r.left, y: r.bottom + 4 });
  };
  return (
    <div style={HEAD}>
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
        style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, padding: '5px 8px', border: 0, borderRadius: t.navRadius, background: 'transparent', color: f.text, textAlign: 'left', opacity: 1 }}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: 4, maxWidth: '100%', fontSize: org ? 17 : 14, lineHeight: '21px', fontWeight: 700 }}>
          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{org?.name ?? (s.orgs.length ? 'Choose an org' : 'No orgs yet')}</span>
          <ChevronDown size={15} strokeWidth={2.2} aria-hidden style={{ flex: '0 0 auto' }} />
        </span>
        {org && (
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, maxWidth: '100%', fontSize: 12, color: f.text2, whiteSpace: 'nowrap' }}>
            <StatusDot status={org.status} size={7} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {KINDS[org.kind].label}
              {org.status !== 'connected' && `, ${org.statusLabel.toLowerCase()}`}
            </span>
          </span>
        )}
      </button>
      {org && (
        <button type="button" className="od-act" onClick={menuUnder} aria-haspopup="menu" aria-label={`More for ${org.name}`} title="Setup, login link, share access…" style={{ flex: '0 0 auto', width: 28, height: 28, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: t.navRadius, background: 'transparent', color: f.text }}>
          <Ellipsis size={17} strokeWidth={2} aria-hidden />
        </button>
      )}
      {menu && org && <ConnectionMenu org={org} x={menu.x} y={menu.y} onClose={closeMenu} />}
    </div>
  );
}

const GROUPINGS: { value: GroupBy; label: string }[] = [
  { value: 'type', label: 'Type' },
  { value: 'org', label: 'Production org' },
  { value: 'none', label: 'No groups' },
];

/** On All orgs the sidebar narrows and groups the list. */
function HomeList() {
  const { s, act } = useStore();
  const f = useFrame();
  const filters = useFilters();
  return (
    <>
      <div style={HEAD}>
        <span style={{ padding: '0 8px', fontSize: 17, fontWeight: 700, color: f.text }}>Connections</span>
      </div>
      <div role="group" aria-label="Show" style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 1, marginBottom: 14 }}>
        {filters.map((x) => (
          <NavItem key={x.key} current={x.on} pressed={x.on} onClick={x.pick}>
            {x.key === 'all' || x.key === 'soon' ? <Cloud size={16} strokeWidth={1.8} aria-hidden /> : x.key === 'attention' ? <TriangleAlert size={16} strokeWidth={1.8} aria-hidden /> : <KindAvatar kind={x.key} size={16} />}
            <span style={{ flex: 1 }}>{x.label}</span>
            <span style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>{x.count}</span>
          </NavItem>
        ))}
      </div>
      {s.orgs.length > 0 && (
        <div role="group" aria-label="Group connections" style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 1 }}>
          <span aria-hidden style={{ padding: '0 8px 4px', fontSize: 12.5 }}>
            Group by
          </span>
          {GROUPINGS.map((g) => {
            const on = s.settings.groupBy === g.value;
            return (
              <NavItem key={g.value} pressed={on} onClick={() => act.updateSettings({ groupBy: g.value })}>
                <Check size={16} strokeWidth={2.2} aria-hidden style={{ opacity: on ? 1 : 0 }} />
                <span style={{ flex: 1, color: on ? f.text : undefined }}>{g.label}</span>
              </NavItem>
            );
          })}
        </div>
      )}
    </>
  );
}

function SectionHead({ onClick, expanded, children }: { onClick: () => void; expanded: boolean; children: ReactNode }) {
  const { t } = useUi();
  return (
    <button type="button" className="od-act" onClick={onClick} aria-expanded={expanded} style={{ alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 5, height: 26, padding: '0 8px 0 9px', border: 0, borderRadius: t.navRadius, background: 'transparent', color: 'inherit', fontSize: 12.5 }}>
      {children}
    </button>
  );
}

function TextButton({ onClick, expanded, children }: { onClick: () => void; expanded?: boolean; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-haspopup={expanded === undefined ? undefined : 'dialog'} aria-expanded={expanded} style={{ padding: 0, border: 0, background: 'transparent', color: '#ffffff', fontWeight: 600 }}>
      {children}
    </button>
  );
}

/** A row in the sidebar: a page, or with `pressed`, a choice about the list beside it. */
function NavItem({ current = false, pressed, onClick, title, children }: { current?: boolean; pressed?: boolean; onClick: () => void; title?: string; children: ReactNode }) {
  const { t } = useUi();
  const f = useFrame();
  return (
    <button
      type="button"
      className={current ? undefined : 'od-act'}
      onClick={onClick}
      title={title}
      aria-current={current && pressed === undefined ? 'page' : undefined}
      aria-pressed={pressed}
      style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 9, height: t.navH, padding: '0 9px', border: 0, borderRadius: t.navRadius, background: current ? f.activeBg : 'transparent', color: current ? f.activeFg : f.text2, fontSize: 13.5, fontWeight: current ? 600 : 400, textAlign: 'left' }}
    >
      {children}
    </button>
  );
}

/** A square, icon-only button in the folded sidebar, with its name as a tooltip. */
function RailButton({ size, label, tip, onClick, current, expanded, children }: { size: number; label: string; tip: string; onClick?: () => void; current?: boolean; expanded?: boolean; children: ReactNode }) {
  const { t } = useUi();
  const f = useFrame();
  return (
    <button
      type="button"
      className={current ? undefined : 'od-act'}
      onClick={onClick}
      aria-label={label}
      title={tip}
      aria-current={current ? 'page' : undefined}
      aria-haspopup={expanded === undefined ? undefined : 'dialog'}
      aria-expanded={expanded}
      data-rail-button=""
      style={{
        position: 'relative',
        flex: '0 0 auto',
        width: size,
        height: size,
        padding: 0,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: 0,
        borderRadius: t.navRadius,
        background: current ? f.activeBg : 'transparent',
        color: current ? f.activeFg : f.text2,
      }}
    >
      {children}
    </button>
  );
}
