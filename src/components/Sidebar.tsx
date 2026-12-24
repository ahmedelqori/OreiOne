import { Fragment, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowDownUp, Boxes, CalendarClock, ChartNoAxesCombined, DatabaseBackup, Cloud, CloudUpload, Download, Gauge, Info, Network, Package, PanelLeft, ScanSearch, ScrollText, Settings as Gear, SquareCode, Table2, TestTubes, UserCog } from 'lucide-react';
import { GraphqlIcon } from './icons';
import { useStore, type View } from '../state/store';
import { useUi } from '../theme/theme';
import { pageDigit, pageKeys, pageShortcut } from '../lib/page-keys';
import { RAIL_BUTTON, railFit, railIcon } from '../lib/rail';
import type { Settings } from '../lib/types';
import { ReminderDot, useReminderNote } from './Pools';

/** Every page, in sidebar order, under its heading. Command-1 to Command-9, then Command-0 (Ctrl on Windows), open the ones shown. */
export const PAGES: { view: View; label: string; group: 'Orgs' | 'Data' | 'Code' | 'Release'; Icon: typeof Table2; keywords?: string }[] = [
  { view: 'connections', label: 'Connections', group: 'Orgs', Icon: Cloud },
  { view: 'org', label: 'Org Info', group: 'Orgs', Icon: Gauge },
  { view: 'users', label: 'Users', group: 'Orgs', Icon: UserCog, keywords: 'permission sets groups password reset freeze unfreeze unlock locked out log in as login history profile' },
  { view: 'sandboxes', label: 'Sandboxes', group: 'Orgs', Icon: Boxes, keywords: 'sandbox create clone refresh copy activate environment' },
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

/** Width of the sidebar. Collapsed, it becomes a rail of icons. */
export const sidebarWidth = (collapsed: boolean) => (collapsed ? 48 : 196);

/** Where popovers opened from the bottom of the sidebar start: beside the rail, or over the full sidebar. */
export const sidebarPopLeft = (collapsed: boolean) => (collapsed ? sidebarWidth(true) + 6 : 10);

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

export function Sidebar() {
  const { s, act } = useStore();
  const { t, mac } = useUi();
  const rail = s.settings.sidebarCollapsed;
  const width = sidebarWidth(rail);
  // Updates show only when there is one, or one is under way.
  const cli = s.cliUpd;
  const busy = cli.state === 'updating';
  const cliNews = cli.state === 'available' || busy;
  const newsKey = cliNews ? (cli.latest ?? '') : '';
  const [later, setLater] = useState('');
  const anyUpdate = cliNews && (busy || later !== newsKey);
  const reminder = useReminderNote();
  const pages = shownPages(s.settings);
  const keys = shownPageKeys(s.settings);
  /** A page's tooltip: its name, and its shortcut when it has one. */
  const pageTip = (view: View, label: string) => {
    const k = pageShortcut(mac, keys, view);
    return k ? `${label} (${k})` : label;
  };
  const groups = [...new Set(pages.map((p) => p.group))].map((name) => ({ name, pages: pages.filter((p) => p.group === name) }));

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
  }, [rail, pages.length, anyUpdate]);

  const togglePop = (pop: 'settings' | 'upd') => act.set({ pop: s.pop === pop ? null : pop });
  const about = () => act.set({ dialog: 'about', pop: null });
  const settingsTip = `Settings (${mac ? '⌘,' : 'Ctrl+,'})`;

  return (
    <nav
      ref={railRef}
      aria-label="Main"
      style={{
        flex: `0 0 ${width}px`,
        width,
        boxSizing: 'border-box',
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: rail ? 'center' : 'stretch',
        gap: 1,
        padding: rail ? '8px 0' : '4px 8px 8px',
        background: t.sideBg,
        borderRight: `1px solid ${t.divider}`,
        color: t.sideText,
        overflowX: 'hidden',
        overflowY: 'auto',
      }}
    >
      {rail ? (
        <>
          {groups.map((g, i) => (
            <Fragment key={g.name}>
              {i > 0 && <span aria-hidden style={{ flex: '0 0 1px', width: 22, margin: '5px 0', background: t.divider }} />}
              {g.pages.map(({ view, label, Icon }) => (
                <RailButton key={view} size={size} label={view === 'connections' ? `${label}, ${s.orgs.length}${reminder ? `. ${reminder}` : ''}` : label} tip={pageTip(view, label)} current={s.view === view} onClick={() => act.showView(view)}>
                  <Icon size={icon} strokeWidth={1.7} aria-hidden />
                  {view === 'connections' && <ReminderDot corner={Math.round(size / 6)} />}
                </RailButton>
              ))}
            </Fragment>
          ))}
          <div data-rail-spacer="" style={{ flex: '1 1 8px', alignSelf: 'stretch' }} />
          {anyUpdate && (
            <RailButton size={size} label="An update is available" tip="Update available" onClick={() => togglePop('upd')} expanded={s.pop === 'upd'}>
              <Download size={icon} strokeWidth={1.7} aria-hidden />
            </RailButton>
          )}
          <RailButton size={size} label="About mdivo-sf" tip="About mdivo-sf" onClick={about}>
            <Info size={icon} strokeWidth={1.7} aria-hidden />
          </RailButton>
          <RailButton size={size} label="Settings" tip={settingsTip} onClick={() => togglePop('settings')} expanded={s.pop === 'settings'}>
            <Gear size={icon} strokeWidth={1.7} aria-hidden />
          </RailButton>
        </>
      ) : (
        <>
          {groups.map((g) => (
            <div key={g.name} role="group" aria-label={g.name} style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 1 }}>
              <span aria-hidden style={{ padding: '10px 8px 3px', fontSize: 11, fontWeight: 600, color: t.sideText2 }}>
                {g.name}
              </span>
              {g.pages.map(({ view, label, Icon }) => (
                <NavItem key={view} current={s.view === view} onClick={() => act.showView(view)} title={pageTip(view, label)}>
                  <Icon size={15} strokeWidth={1.7} aria-hidden style={{ color: s.view === view ? undefined : t.sideText2 }} />
                  <span style={{ flex: 1 }}>{label}</span>
                  {view === 'connections' && <ReminderDot />}
                  {view === 'connections' && <span style={{ fontSize: 12, color: t.sideText2, fontVariantNumeric: 'tabular-nums' }}>{s.orgs.length}</span>}
                </NavItem>
              ))}
            </div>
          ))}

          <div style={{ flex: '1 1 12px' }} />

          {anyUpdate && (
            <div role="status" style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '8px', borderTop: `1px solid ${t.divider}`, fontSize: 12 }}>
              <span>
                {busy ? 'Updating to' : 'Update to'} Salesforce CLI {cli.latest}
              </span>
              <span style={{ display: 'flex', gap: 12 }}>
                <TextButton onClick={() => togglePop('upd')} expanded={s.pop === 'upd'}>
                  {busy ? 'Details' : 'Update'}
                </TextButton>
                {!busy && <TextButton onClick={() => setLater(newsKey)}>Later</TextButton>}
              </span>
            </div>
          )}
          <div style={{ display: 'flex', gap: 2 }}>
            <button
              type="button"
              className="od-act"
              onClick={() => togglePop('settings')}
              aria-haspopup="dialog"
              aria-expanded={s.pop === 'settings'}
              title={settingsTip}
              style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, height: t.navH, padding: '0 8px', border: 0, borderRadius: t.navRadius, background: 'transparent', color: t.sideText, fontSize: 13, textAlign: 'left' }}
            >
              <Gear size={15} strokeWidth={1.7} aria-hidden style={{ color: t.sideText2 }} />
              <span>Settings</span>
            </button>
            <button
              type="button"
              className="od-act"
              onClick={about}
              aria-label="About mdivo-sf"
              title="About mdivo-sf"
              style={{ flex: '0 0 auto', width: t.navH, height: t.navH, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: t.navRadius, background: 'transparent', color: t.sideText2 }}
            >
              <Info size={15} strokeWidth={1.7} aria-hidden />
            </button>
          </div>
        </>
      )}
    </nav>
  );
}

function TextButton({ onClick, expanded, children }: { onClick: () => void; expanded?: boolean; children: ReactNode }) {
  const { t } = useUi();
  return (
    <button type="button" onClick={onClick} aria-haspopup={expanded === undefined ? undefined : 'dialog'} aria-expanded={expanded} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontWeight: 600 }}>
      {children}
    </button>
  );
}

/** A page in the full sidebar. */
function NavItem({ current, onClick, title, children }: { current: boolean; onClick: () => void; title: string; children: ReactNode }) {
  const { t } = useUi();
  return (
    <button
      type="button"
      className={current ? undefined : 'od-act'}
      onClick={onClick}
      title={title}
      aria-current={current ? 'page' : undefined}
      style={{ display: 'flex', alignItems: 'center', gap: 8, height: t.navH, padding: '0 8px', border: 0, borderRadius: t.navRadius, background: current ? t.navActiveBg : 'transparent', color: current ? t.navActiveFg : t.sideText, fontSize: 13, fontWeight: current ? 600 : 400, textAlign: 'left' }}
    >
      {children}
    </button>
  );
}

/** A square, icon-only button in the rail, with its name as a tooltip. */
function RailButton({ size, label, tip, onClick, current, expanded, children }: { size: number; label: string; tip: string; onClick?: () => void; current?: boolean; expanded?: boolean; children: ReactNode }) {
  const { t } = useUi();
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
        background: current ? t.navActiveBg : 'transparent',
        color: current ? t.navActiveFg : t.sideText,
      }}
    >
      {children}
    </button>
  );
}
