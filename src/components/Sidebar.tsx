import { LockButton } from './ProdLock';
import { Fragment, useCallback, useEffect, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { ArrowDownUp, BookMarked, BookOpenText, Bot, Boxes, Braces, Bug, CalendarClock, ChartNoAxesCombined, ChevronDown, ChevronRight, ChevronsUpDown, CircleHelp, ClipboardList, Cloud, CloudUpload, CodeXml, DatabaseBackup, Ellipsis, FolderCode, Gauge, Gift, GitBranch, GitCompareArrows, Globe, Hammer, Handshake, Headset, History, KeyRound, Languages, Megaphone, MailCheck, MailPlus, MessagesSquare, Mails, Network, Package, PackageOpen, PanelLeft, PenTool, Plug, Radio, Rocket, Route, ScanSearch, ScrollText, Search, Settings as Gear, Shapes, SlidersHorizontal, SquareCode, SquareTerminal, SquareKanban, Table2, TableProperties, TestTubes, TextCursorInput, TrainFront, UserCog, UserRoundCog, UserRoundPlus, UserRoundSearch, Waves, Waypoints, Workflow, Store, ClipboardCheck, FileInput } from 'lucide-react';
import { GraphqlIcon, SalesforceLogo } from './icons';
import { useStore, type View } from '../state/store';
import { useUi } from '../theme/theme';
import { pageDigit, pageKeys, pageShortcut } from '../lib/page-keys';
import { paletteShortcut } from '../lib/palette';
import { CLOUDS } from '../lib/clouds';
import { envOf } from '../lib/org-look';
import { pageName, productOf, type Product } from '../lib/page-groups';
import { KINDS, STATUS } from '../lib/orgs';
import type { Settings } from '../lib/types';
import { ConnectionMenu } from './ConnectionMenu';
import { NotesBell } from './Notes';
import { useRemembered } from './Page';
import { ReminderDot } from './Pools';
import { EnvTag, OrgTile, StatusDot } from './ui';

/** Every page, in sidebar order, under its heading. Command-1 to Command-9, then Command-0 (Ctrl on Windows), open the ones shown. */
export const PAGES: { view: View; label: string; group: 'Org' | 'Data' | 'Code' | 'Release' | 'Apps' | 'Salesforce Clouds' | Product; Icon: typeof Table2; keywords?: string }[] = [
  { view: 'connections', label: 'Connections', group: 'Org', Icon: Cloud },
  { view: 'wall', label: 'Mission Control', group: 'Org', Icon: TrainFront, keywords: 'live wall monitor dashboard map metro status overview all orgs full screen tv office deployments limits failed jobs' },
  { view: 'org', label: 'Org Info', group: 'Org', Icon: Gauge },
  { view: 'audit', label: 'Org Audit', group: 'Org', Icon: ClipboardCheck, keywords: 'audit health security technical debt best practice review report' },
  { view: 'business', label: 'Understand the Business', group: 'Org', Icon: Store, keywords: 'business discovery objects processes lifecycle glossary workshop documentation onboarding who does what' },
  { view: 'users', label: 'Users', group: 'Org', Icon: UserCog, keywords: 'permission sets groups password reset freeze unfreeze unlock locked out log in as login history profile' },
  { view: 'permissions', label: 'Permissions', group: 'Org', Icon: KeyRound, keywords: 'permissions who can do access object field system permission set group profile muting modify all matrix roles excel audit' },
  { view: 'connected', label: 'Connected Apps', group: 'Org', Icon: Plug, keywords: 'connected apps oauth tokens sign-ins revoke integrations external client app usage access third party' },
  { view: 'sandboxes', label: 'Sandboxes', group: 'Org', Icon: Boxes, keywords: 'sandbox create clone refresh copy activate environment' },
  { view: 'clouds', label: 'All Clouds', group: 'Salesforce Clouds', Icon: Shapes, keywords: CLOUDS.map((c) => `${c.name} ${c.words}`).join(' ').toLowerCase() },
  { view: 'tableau', label: 'Tableau Next', group: 'Salesforce Clouds', Icon: ChartNoAxesCombined, keywords: 'reports dashboards visualizations semantic models workspace move copy between orgs' },
  { view: 'sales', label: 'Sales Cloud', group: 'Salesforce Clouds', Icon: Handshake, keywords: 'sales cloud pipeline opportunity opportunities deals forecast leads stages quota win rate crm' },
  { view: 'service', label: 'Service Cloud', group: 'Salesforce Clouds', Icon: Headset, keywords: 'service cloud cases tickets sla entitlements milestones omni-channel queues knowledge messaging whatsapp chat voice email-to-case macros incidents backlog escalation support' },
  { view: 'loyalty', label: 'Loyalty Cloud', group: 'Salesforce Clouds', Icon: Gift, keywords: 'loyalty management setup partners benefits vouchers program members points balance ledger transaction journal tier promotion accrual redemption' },
  { view: 'datacloud', label: 'Data Cloud', group: 'Salesforce Clouds', Icon: Waves, keywords: 'data cloud data 360 cdp ingestion api streams stream live real time realtime dlo dmo lake segments calculated insights identity resolution' },
  { view: 'agentforce', label: 'Agentforce', group: 'Salesforce Clouds', Icon: Bot, keywords: 'agentforce agent agents copilot einstein bot bots prompt template topic subagent action genai trust layer testing center sessions conversations' },
  { view: 'query', label: 'Query', group: 'Data', Icon: Table2 },
  { view: 'schema', label: 'Schema', group: 'Data', Icon: Network },
  { view: 'dictionary', label: 'Org Dictionary', group: 'Data', Icon: BookOpenText, keywords: 'dictionary documentation document fields describe unused clean up cleanup technical debt impact analysis filled population metadata notes' },
  { view: 'graphql', label: 'GraphQL', group: 'Data', Icon: GraphqlIcon },
  { view: 'api', label: 'API Client', group: 'Data', Icon: Braces, keywords: 'api client rest request http postman endpoint apex rest curl json get post patch delete tooling composite' },
  { view: 'search', label: 'Search', group: 'Data', Icon: Search, keywords: 'sosl find records text words all objects global search' },
  { view: 'events', label: 'Event Monitor', group: 'Data', Icon: Radio, keywords: 'platform events change data capture cdc streaming subscribe replay listen live cometd pub sub' },
  { view: 'data', label: 'Import & Export', group: 'Data', Icon: ArrowDownUp },
  { view: 'backup', label: 'Backup', group: 'Data', Icon: DatabaseBackup, keywords: 'backup back up export all data records attachments files documents metadata snapshot schedule daily weekly archive restore copy' },
  { view: 'fields', label: 'Field Creator', group: 'Data', Icon: TableProperties, keywords: 'create custom fields many bulk csv permissions field level security fls' },
  { view: 'rename', label: 'Rename a Field', group: 'Data', Icon: TextCursorInput, keywords: 'rename field api name label refactor replace developer name change column find and replace' },
  { view: 'configs', label: 'Custom Metadata', group: 'Data', Icon: SlidersHorizontal, keywords: 'custom metadata types records mdt custom settings configuration config hierarchy list compare orgs' },
  { view: 'apex', label: 'Anonymous Apex', group: 'Code', Icon: SquareCode },
  { view: 'terminal', label: 'Terminal', group: 'Code', Icon: SquareTerminal, keywords: 'terminal shell console command line zsh bash sf cli git' },
  { view: 'commands', label: 'Commands', group: 'Code', Icon: BookMarked, keywords: 'sf commands cli help helper reference list all flags examples salesforce cli sfdx cheat sheet plugins' },
  { view: 'tests', label: 'Apex Tests', group: 'Code', Icon: TestTubes },
  { view: 'logs', label: 'Debug Logs', group: 'Code', Icon: ScrollText },
  { view: 'recorder', label: 'Bug Recorder', group: 'Code', Icon: Bug, keywords: 'bug recorder record reproduce qa test tester testing report steps error screenshot capture' },
  { view: 'jobs', label: 'Jobs', group: 'Code', Icon: CalendarClock, keywords: 'apex scheduled schedule cron batch queueable future async flex queue abort' },
  { view: 'analyzer', label: 'Code Analyzer', group: 'Code', Icon: ScanSearch },
  { view: 'flows', label: 'Flows', group: 'Code', Icon: Workflow, keywords: 'flow scanner check scan old versions delete turn off deactivate activate process builder automation' },
  { view: 'uses', label: 'Where Used', group: 'Code', Icon: Waypoints, keywords: 'where is this used depends on dependency dependencies impact references field class flow report layout' },
  { view: 'pipeline', label: 'Pipeline', group: 'Release', Icon: GitBranch, keywords: 'pipeline git github gitlab branch branches commit push merge pull request stages dev sit uat preprod prod promote' },
  { view: 'release', label: 'Release', group: 'Release', Icon: Rocket, keywords: 'release compare two orgs move changes undo roll back rollback promote difference history' },
  { view: 'drift', label: 'Org Drift', group: 'Release', Icon: GitCompareArrows, keywords: 'org drift changes outside git by hand unsaved who changed branch out of sync' },
  { view: 'time', label: 'Time Machine', group: 'Release', Icon: History, keywords: 'time machine history what changed since who changed audit trail earlier version restore put back revert' },
  { view: 'deploy', label: 'Deploy & Retrieve', group: 'Release', Icon: CloudUpload },
  { view: 'workspace', label: 'VS Code Project', group: 'Release', Icon: FolderCode, keywords: 'vs code vscode cursor editor project package.xml manifest retrieve feature components download source git open folder' },
  { view: 'packages', label: 'Packages', group: 'Release', Icon: Package },
  { view: 'journeys', label: 'Journeys', group: 'Marketing Cloud Next', Icon: Route, keywords: 'journey performance campaign flow open rate opens clicks delivered bounced funnel sent nothing queued report' },
  { view: 'channels', label: 'Channels', group: 'Marketing Cloud Next', Icon: MessagesSquare, keywords: 'channels email sms whatsapp push in-app rcs line sender short code deliverability bounce template meta error opt-out unsubscribe domain dkim spf dmarc unified messaging' },
  { view: 'content', label: 'Marketing Content', group: 'Marketing Cloud Next', Icon: Mails, keywords: 'cms email emails sms form template images pictures workspace copy content preview replace unsubscribe' },
  { view: 'publiclinks', label: 'Public Links', group: 'Marketing Cloud Next', Icon: Globe, keywords: 'what can anybody open public link content delivery file files pdf brochure document replace keep the link download share expire password' },
  { view: 'consent', label: 'Consent', group: 'Marketing Cloud Next', Icon: MailCheck, keywords: 'consent opt in opt out email sms not sent unsubscribe subscription preference segment' },
  { view: 'formhandlers', label: 'Form Handlers', group: 'Marketing Cloud Next', Icon: FileInput, keywords: 'form handler forms flow submission submit test check website html identifier campaign is every form working' },
  { view: 'code', label: 'Marketing Code', group: 'Marketing Cloud Next', Icon: CodeXml, keywords: 'handlebars merge fields personalization data graph preview lint check' },
  { view: 'personalization', label: 'Personalization', group: 'Marketing Cloud Next', Icon: UserRoundCog, keywords: 'recommendations recommender einstein experiment a/b test ab decisions decisioning points gear' },
  { view: 'marketing', label: 'Contacts & Data', group: 'Marketing Cloud Engagement', Icon: Megaphone, keywords: 'contact history journey builder automation studio automations data extension extensions de sql query activity sign in business unit' },
  { view: 'mcejourneys', label: 'Journeys', group: 'Marketing Cloud Engagement', Icon: Route, keywords: 'journey builder performance open rate opens clicks delivered bounced funnel sent nothing queued report' },
  { view: 'workshop', label: 'Journey Workshop', group: 'Marketing Cloud Engagement', Icon: Hammer, keywords: 'journey builder whatsapp wait reply keyword version publish draft pause stop package manager deployment fix check compare decision split stage map' },
  { view: 'mcechannels', label: 'Channels', group: 'Marketing Cloud Engagement', Icon: MessagesSquare, keywords: 'channels email sms whatsapp push in-app line sender short code deliverability bounce template meta error opt-out unsubscribe domain dkim spf dmarc mobileconnect mobilepush' },
  { view: 'mcecode', label: 'Marketing Code', group: 'Marketing Cloud Engagement', Icon: CodeXml, keywords: 'ampscript ssjs server-side javascript gtl guide template language cloudpages landing page code resource script activity personalization preview lint check' },
  { view: 'interaction', label: 'Interaction Studio', group: 'Marketing Cloud Engagement', Icon: UserRoundSearch, keywords: 'marketing cloud personalization evergage mcp sitemap template web campaigns recommendations catalog export check' },
  { view: 'pardot', label: 'Pardot', group: 'Account Engagement (Pardot)', Icon: ClipboardList, keywords: 'forms form handlers landing pages engagement studio automation rules prospects scoring audit email templates lists inventory' },
  { view: 'migrate', label: 'Move to Next', group: 'Marketing Migration', Icon: PackageOpen, keywords: 'move to marketing cloud next migration migrate pardot account engagement engagement sfmc form handler marketing cloud next cut-over cutover plan wave' },
  { view: 'moveconsent', label: 'Move Consent', group: 'Marketing Migration', Icon: MailPlus, keywords: 'consent opt in opt out pardot account engagement prospects subscription csv import' },
  { view: 'translate', label: 'Translate Code', group: 'Marketing Migration', Icon: Languages, keywords: 'ampscript gtl hml pardot merge fields into handlebars convert' },
  { view: 'movepersonalization', label: 'Move Personalization', group: 'Marketing Migration', Icon: UserRoundPlus, keywords: 'interaction studio evergage sitemap salesforce personalization data cloud web connector equivalent plan' },
  { view: 'tasks', label: 'Tasks', group: 'Apps', Icon: SquareKanban, keywords: 'task board jira kanban ticket story issue bug to do todo backlog' },
  { view: 'drawings', label: 'Drawings', group: 'Apps', Icon: PenTool, keywords: 'excalidraw draw drawing diagram whiteboard sketch flowchart architecture mermaid' },
];

/** The pages the sidebar shows: Packages and whole marketing products can be turned off in Settings. A link still opens those, and the `open` page always shows. */
export function shownPages(settings: Pick<Settings, 'showPackages' | 'hiddenGroups'>, open?: View): typeof PAGES {
  return PAGES.filter((p) => (p.view !== 'packages' || settings.showPackages) && (p.view === open || !settings.hiddenGroups.includes(p.group)));
}

/** The gap around the window's panes, and the sidebar's width. */
export const GAP = 8;
const WIDTH = 236;

/** Each group's icons share a colour, as in System Settings. */
const GROUP_COLOR = { Org: '#0a7aff', Data: '#1f9d55', Code: '#6e6e76', Release: '#a04fd0', Apps: '#d9630f', 'Salesforce Clouds': '#0b8794', 'Marketing Cloud Next': '#c2347b', 'Marketing Cloud Engagement': '#c8402f', 'Account Engagement (Pardot)': '#8a3d5c', 'Marketing Migration': '#ad7a9f' } as const;

export const sidebarShortcut = (mac: boolean) => (mac ? '⌃⌘S' : 'Ctrl+B');

/** The order the shortcuts follow. Pages added later come last, so they moved nobody's Command-5. */
const LATER: View[] = ['wall', 'api', 'time', 'terminal', 'drift', 'dictionary', 'recorder', 'search', 'events', 'fields', 'rename', 'flows', 'permissions', 'configs', 'workspace', 'business', 'audit', 'connected'];
const added = (p: (typeof PAGES)[number]) => p.group === 'Salesforce Clouds' || !!productOf(p) || LATER.includes(p.view);
export const keyOrder = (pages: typeof PAGES) => [...pages.filter((p) => !added(p)), ...pages.filter(added)].map((p) => p.view);

/** The page behind each of Command-1 to 9 and 0, as picked in Settings or in the sidebar's order. */
export function shownPageKeys(settings: Pick<Settings, 'showPackages' | 'hiddenGroups' | 'pageShortcuts'>): (View | '')[] {
  return pageKeys(settings.pageShortcuts, keyOrder(shownPages(settings)), keyOrder(PAGES));
}

/** The keyboard shortcut that collapses or expands the sidebar: Control-Command-S on macOS, Ctrl+B on Windows. */
export function isSidebarShortcut(e: KeyboardEvent, mac: boolean): boolean {
  if (e.altKey || e.shiftKey) return false;
  return mac ? e.metaKey && e.ctrlKey && e.code === 'KeyS' : e.ctrlKey && !e.metaKey && e.code === 'KeyB';
}

/** The page a Command-1…9 or Command-0 (Ctrl on Windows) press opens. A hidden page doesn't open. */
export function pageForShortcut(e: KeyboardEvent, mac: boolean, settings: Pick<Settings, 'showPackages' | 'hiddenGroups' | 'pageShortcuts'>): View | null {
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
        color: 'inherit',
        ...style,
      }}
    >
      <PanelLeft size={16} strokeWidth={1.7} aria-hidden />
    </button>
  );
}

/** The floating sidebar: the active org, search and every page. Hidden when it's collapsed. */
export function Sidebar({ onSearch }: { onSearch: () => void }) {
  const { s, act } = useStore();
  const { t, mac } = useUi();
  // Updates show only when there is one, or one is under way.
  const cli = s.cliUpd;
  const busy = cli.state === 'updating';
  const app = s.appUpd;
  const appNews = ['available', 'updating', 'ready'].includes(app.state);
  const cliNews = cli.state === 'available' || busy;
  // One notice at a time: OreiOne's own comes first.
  const newsKey = appNews ? `${app.latest} ${app.state}` : cliNews ? (cli.latest ?? '') : '';
  const [later, setLater] = useState('');
  const working = appNews ? app.state === 'updating' : busy;
  const anyUpdate = (appNews || cliNews) && (working || later !== newsKey);
  const pages = shownPages(s.settings, s.view);
  const keys = shownPageKeys(s.settings);
  /** A page's tooltip: its name, and its shortcut when it has one. */
  const pageTip = (page: (typeof PAGES)[number]) => {
    const k = pageShortcut(mac, keys, page.view);
    return k ? `${pageName(page)} (${k})` : pageName(page);
  };
  const section = (group: string): string => (productOf({ group }) ? 'Marketing' : group);
  const groups = [...new Set(pages.map((p) => section(p.group)))].map((name) => ({ name, pages: pages.filter((p) => section(p.group) === name) }));
  const [closed, setClosed] = useRemembered<Record<string, boolean>>('mdivo-sf.sidebar', (raw) => (raw && typeof raw === 'object' ? (raw as Record<string, boolean>) : {}));
  // In a short window the list scrolls, and the update notice makes it shorter.
  useEffect(() => {
    document.querySelector('nav[aria-label=Main] [aria-current=page]')?.scrollIntoView({ block: 'nearest' });
  }, [s.view, anyUpdate, s.settings.sidebarCollapsed, s.orgs.length]);
  if (s.settings.sidebarCollapsed) return null;

  const toggleUpdates = () => act.set({ pop: s.pop === 'upd' ? null : 'upd' });
  return (
    <nav
      aria-label="Main"
      className="od-side"
      style={{ flex: `0 0 ${WIDTH}px`, boxSizing: 'border-box', minHeight: 0, display: 'flex', flexDirection: 'column', margin: GAP, marginRight: 0, borderRadius: t.paneRadius, border: t.paneBorder, boxShadow: t.paneShadow, background: t.sideFill, color: t.sideText, overflow: 'hidden' }}
    >
      {/* Level with the window buttons, which macOS draws over it. */}
      <div data-tauri-drag-region style={{ flex: `0 0 ${2 * (s.buttons.centerY - GAP)}px`, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', paddingRight: 8, color: t.sideText2 }}>
        <NotesBell />
        <SidebarToggle />
      </div>
      <div style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 10px' }}>
        <OrgCard />
        <button
          type="button"
          onClick={onSearch}
          aria-haspopup="dialog"
          aria-label="Search pages, orgs and actions"
          style={{ height: 28, display: 'flex', alignItems: 'center', gap: 7, padding: '0 10px', border: 0, borderRadius: t.searchRadius, background: t.sideField, color: t.sideText2, fontSize: 13 }}
        >
          <Search size={13} strokeWidth={2.2} aria-hidden />
          <span style={{ flex: 1, textAlign: 'left' }}>Search</span>
          <span aria-hidden style={{ fontSize: 12 }}>
            {paletteShortcut(mac)}
          </span>
        </button>
      </div>
      <div style={{ flex: '1 1 0', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, padding: '2px 10px 8px' }}>
        {groups.map((g) => {
          const shut = !!closed[g.name];
          const Caret = shut ? ChevronRight : ChevronDown;
          return (
            <div key={g.name} role="group" aria-label={g.name} style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column' }}>
              <button type="button" className="od-sect" onClick={() => setClosed({ [g.name]: !shut })} aria-expanded={!shut} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 22, padding: '0 8px', border: 0, background: 'transparent', color: t.sideText2, fontSize: 11.5, fontWeight: 600 }}>
                {g.name}
                <Caret size={12} strokeWidth={2.4} aria-hidden className={shut ? undefined : 'od-sect-i'} />
              </button>
              {/* A closed section still shows the page that's open. */}
              {g.pages
                .filter((p) => !shut || p.view === s.view)
                .map((page, i, shown) => {
                  const { view, label, Icon } = page;
                  const product = productOf(page);
                  const current = s.view === view;
                  return (
                    <Fragment key={view}>
                      {/* Marketing has pages of the same name for different products. */}
                      {product && product !== productOf(shown[i - 1]) && <div style={{ padding: '6px 8px 3px', fontSize: 11, color: t.sideText2 }}>{product}</div>}
                      <NavItem current={current} onClick={() => act.showView(view)} title={pageTip(page)}>
                        <span aria-hidden style={{ flex: '0 0 auto', width: 20, height: 20, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 5.5, background: GROUP_COLOR[page.group], color: '#ffffff' }}>
                          <Icon size={13} strokeWidth={2} />
                        </span>
                        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
                        {view === 'connections' && <ReminderDot />}
                      </NavItem>
                    </Fragment>
                  );
                })}
            </div>
          );
        })}
      </div>
      {anyUpdate && (
        <div role="status" style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 4, margin: '6px 10px', padding: '8px 10px', borderRadius: t.cardRadius, background: t.sideField, fontSize: 12 }}>
          <span>
            {appNews ? (app.state === 'ready' ? `OreiOne ${app.latest} opens after a restart` : `${working ? 'Updating to' : 'New version:'} OreiOne ${app.latest}`) : `${busy ? 'Updating to' : 'Update to'} Salesforce CLI ${cli.latest}`}
          </span>
          <span style={{ display: 'flex', gap: 12 }}>
            <TextButton onClick={toggleUpdates} expanded={s.pop === 'upd'}>
              {working ? 'Details' : appNews && app.state === 'ready' ? 'Restart' : 'Update'}
            </TextButton>
            {!working && <TextButton onClick={() => setLater(newsKey)}>Later</TextButton>}
          </span>
        </div>
      )}
      <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 2, padding: '6px 10px 8px' }}>
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
          <NavItem onClick={() => act.set({ pop: s.pop === 'settings' ? null : 'settings' })} title={`Settings (${mac ? '⌘,' : 'Ctrl+,'})`} expanded={s.pop === 'settings'}>
            <Gear size={16} strokeWidth={1.9} aria-hidden style={{ margin: '0 2px' }} />
            <span style={{ flex: 1 }}>Settings</span>
          </NavItem>
        </div>
        <SideButton label="About OreiOne" onClick={() => act.set({ dialog: 'about', pop: null })}>
          <CircleHelp size={16} strokeWidth={1.9} aria-hidden />
        </SideButton>
      </div>
    </nav>
  );
}

/** The active org, like the account in System Settings: a click changes it, and … has everything else you can do with it. */
function OrgCard() {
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
    <div style={{ display: 'flex', alignItems: 'center', gap: 2, paddingRight: 6, borderRadius: t.cardRadius, background: t.sideField }}>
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
        style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', alignItems: 'center', gap: 9, padding: 8, border: 0, borderRadius: t.cardRadius, background: 'transparent', color: 'inherit', textAlign: 'left', opacity: 1 }}
      >
        {org && <OrgTile org={org} size={38} />}
        <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <span style={{ fontSize: 13.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{org && <SalesforceLogo />}{org?.name ?? (s.orgs.length ? 'Choose an org' : 'No orgs yet')}</span>
          {org && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: t.sideText2, whiteSpace: 'nowrap' }}>
              <StatusDot status={org.status} size={7} />
              <EnvTag org={org} solid />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {/* The tag says enough, unless a production org was given another one. */}
                {[(!env || (org.kind === 'prod' && env !== 'prod')) && KINDS[org.kind].label, STATUS[org.status].attention && org.statusLabel].filter(Boolean).join(', ')}
              </span>
            </span>
          )}
        </span>
        <ChevronsUpDown size={13} strokeWidth={2.2} aria-hidden style={{ flex: '0 0 auto', color: t.sideText2 }} />
      </button>
      {org && (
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
    <button type="button" className="od-act" onClick={onClick} aria-haspopup={menu ? 'menu' : 'dialog'} aria-label={label} title={title} style={{ flex: '0 0 auto', width: 26, height: 26, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: '50%', background: 'transparent', color: t.sideText2 }}>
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
function NavItem({ current = false, expanded, onClick, title, children }: { current?: boolean; expanded?: boolean; onClick: () => void; title?: string; children: ReactNode }) {
  const { t } = useUi();
  return (
    <button
      type="button"
      className={current ? undefined : 'od-act'}
      onClick={onClick}
      title={title}
      aria-current={current ? 'page' : undefined}
      aria-haspopup={expanded === undefined ? undefined : 'dialog'}
      aria-expanded={expanded}
      style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 8, height: t.navH, padding: '0 7px', border: 0, borderRadius: t.navRadius, background: current ? t.accent : 'transparent', color: current ? '#ffffff' : 'inherit', fontSize: 13, fontWeight: current ? 600 : 400, textAlign: 'left' }}
    >
      {children}
    </button>
  );
}
