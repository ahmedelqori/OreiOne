import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Header, Filters, Notice, OrgTable } from './components/Connections';
import { AboutDialog, AddDialog, DeleteScratchDialog, RemoveDialog, ScratchDialog } from './components/Dialogs';
import { ExportDialog, ImportDialog } from './components/Transfer';
import { FirstRun } from './components/FirstRun';
import { AccessDialog } from './components/Access';
import { Inspector } from './components/Inspector';
import { ApexView } from './components/Apex';
import { LogsView } from './components/Logs';
import { DeployView } from './components/Deploy';
import { TestsView } from './components/Tests';
import { JobsView } from './components/Jobs';
import { JourneysView } from './components/Journeys';
import { AnalyzerView } from './components/Analyzer';
import { PackagesView } from './components/Packages';
import { SandboxesView } from './components/Sandboxes';
import { OrgInfoView } from './components/OrgInfo';
import { AuditView } from './components/Audit';
import { BusinessView } from './components/Business';
import { UsersView } from './components/Users';
import { PermissionsView } from './components/Permissions';
import { BackupView } from './components/Backup';
import { GraphqlView } from './components/GraphQL';
import { ApiView } from './components/ApiClient';
import { DictionaryView } from './components/Dictionary';
import { CommandsView } from './components/Commands';
import { CloudsView } from './components/Clouds';
import { SalesView } from './components/Sales';
import { ServiceView } from './components/Service';
import { ConfigsView } from './components/Configs';
import { ChannelsView } from './components/Channels';
import { ConsentView } from './components/Consent';
import { ContentView } from './components/Content';
import { FormDeskView } from './components/FormDesk';
import { MigrateView } from './components/Migrate';
import { EventsView } from './components/Events';
import { FieldsView } from './components/Fields';
import { RenameView } from './components/Rename';
import { ConnectedAppsView } from './components/ConnectedApps';
import { FlowsView } from './components/Flows';
import { SearchView } from './components/Search';
import { RecorderView } from './components/Recorder';
import { DriftView } from './components/Drift';
import { TerminalView } from './components/Terminal';
import { AgentforceView } from './components/Agentforce';
import { DataCloudView } from './components/DataCloud';
import { MarketingView } from './components/Marketing';
import { PardotView } from './components/Pardot';
import { InteractionStudioView, MovePersonalizationView } from './components/InteractionStudio';
import { PersonalizationView } from './components/Personalization';
import { WorkshopView } from './components/Workshop';
import { MarketingCodeView } from './components/MarketingCode';
import { TranslateView } from './components/MarketingCodeTranslate';
import { MoveConsentView } from './components/ConsentMove';
import { TimeMachineView } from './components/TimeMachine';
import { LoyaltyView } from './components/Loyalty';
import { UsesView } from './components/Uses';
import { PipelineView } from './components/Pipeline';
import { ReleaseView } from './components/Release';
import { DrawingsView } from './components/Drawings';
import { TasksView } from './components/Tasks';
import { TableauView } from './components/Tableau';
import { WallView } from './components/Wall';
import { WorkspaceView } from './components/Workspace';
import { QueryView } from './components/Query';
import { DataIOView } from './components/DataIO';
import { SchemaView } from './components/Schema';
import { PoolsDialog } from './components/Pools';
import { PublicLinksView } from './components/PublicLinks';
import { ActivePicker, BulkBar, LastCommand, SettingsPopover, Toast, UpdatesPopover } from './components/Overlays';
import { CommandPalette } from './components/Palette';
import { isCommandsShortcut, isOpenOrgShortcut, isPaletteShortcut } from './lib/palette';
import { isRefreshShortcut, refreshButton, refreshWhat } from './lib/refresh';
import { GAP, PAGES, Sidebar, isSidebarShortcut, pageForShortcut } from './components/Sidebar';
import { Pane, PageShell } from './components/Page';
import { LockDialog, LockedPage } from './components/ProdLock';
import { ActivationGate } from './components/Activation';
import { AppIcon } from './components/ui';
import { getBackend } from './lib/backend';
import { isProd, useProdLock } from './lib/prod-lock';
import { installScrollbars } from './lib/scrollbars';
import { installWebMenu } from './lib/webmenu';
import { StoreProvider, useStore } from './state/store';
import { NotesPopover } from './components/Notes';
import { useNotices } from './state/notices';
import { PoolsProvider } from './state/pools';
import { accentOf, AURORA_PICTURE, detectPlatform, lookOf } from './theme/tokens';
import { UiProvider, makeUi, useResolvedTheme } from './theme/theme';

/** The pages that work on the active connection: a lock page covers them. The rest pick their own orgs, or need it for one part only (Marketing Code's Library), so those ask when needed. */
const ACTIVE_PAGES = new Set<string>(['query', 'data', 'graphql', 'schema', 'apex', 'logs', 'tests', 'jobs', 'deploy', 'users', 'backup', 'loyalty', 'datacloud', 'agentforce', 'org', 'uses', 'api', 'time', 'terminal', 'dictionary', 'recorder', 'sales', 'search', 'events', 'fields', 'rename', 'configs', 'flows', 'connected', 'consent', 'workspace', 'journeys', 'permissions', 'clouds', 'channels', 'content', 'personalization', 'migrate', 'service', 'business', 'audit', 'moveconsent', 'formhandlers', 'publiclinks']);

function useWide(min: number): boolean {
  const [wide, setWide] = useState(() => window.innerWidth >= min);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= min);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, [min]);
  return wide;
}

function Shell() {
  const { s, act, native } = useStore();
  const platform = useMemo(detectPlatform, []);
  const chosen = useResolvedTheme(s.settings.theme);
  const ui = useMemo(() => makeUi(platform, lookOf(s.settings, chosen), accentOf(s.settings)), [platform, chosen, s.settings]);
  const wide = useWide(native ? 1220 : 1280);
  const { t, mac, dark } = ui;
  useNotices();

  // Native window chrome (title bar buttons, scrollbars) follows the theme.
  useEffect(() => {
    if (!native) return;
    getBackend().then((b) => b.setWindowTheme(s.settings.theme === 'system' && s.settings.palette !== 'custom' ? null : dark ? 'dark' : 'light').catch(() => {}));
  }, [native, s.settings.theme, s.settings.palette, dark]);

  useEffect(() => {
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  }, [dark]);

  // Slim scroll bars that show only while an area scrolls, on every platform.
  useEffect(() => installScrollbars(), []);

  // The webview's own right-click menu, with its Reload, stays out of the way except on text.
  useEffect(() => installWebMenu(), []);

  // A hidden page (Settings > Show) is never the one showing.
  useEffect(() => {
    if (!s.settings.showPackages && s.view === 'packages') act.showView('connections');
  }, [s.settings.showPackages, s.view, act]);

  // Each page is kept once opened, so a query, its results and the Apex log survive a visit elsewhere.
  const opened = useRef(new Set<string>());
  const prodLock = useProdLock();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  // Covered pages aren't opened yet, so they load once it's unlocked; open ones keep what they hold.
  const covered = isProd(active) && ACTIVE_PAGES.has(s.view) && (!prodLock || (prodLock.on && prodLock.locked));
  const view = covered ? null : s.view;
  if (view) opened.current.add(view);

  // Control-Command-S on macOS, Ctrl+B on Windows: collapse or expand the sidebar.
  // Command-1 to 9 and 0 (Ctrl+1 to 9 and 0) open the pages picked in Settings, or those in
  // the sidebar in order, and Command-comma (Ctrl+comma) Settings. Shift-Command-O (Ctrl+Shift+O) opens the active
  // connection in the browser.
  const collapsed = s.settings.sidebarCollapsed;
  const { showPackages, hiddenGroups, pageShortcuts } = s.settings;
  useEffect(() => {
    if (s.firstRun) return;
    const onKey = (e: KeyboardEvent) => {
      const page = pageForShortcut(e, mac, { showPackages, hiddenGroups, pageShortcuts });
      if (page) {
        e.preventDefault();
        act.showView(page);
        return;
      }
      if (e.code === 'Comma' && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        act.set({ pop: 'settings' });
        return;
      }
      if (isOpenOrgShortcut(e, mac)) {
        e.preventDefault();
        if (e.repeat || s.dialog) return;
        if (!active) act.toast('Choose an active connection first');
        else if (active.status === 'expired') act.toast(`${active.name} has expired, so it can't be opened`, 'error');
        else act.openOrg(active);
        return;
      }
      if (!isSidebarShortcut(e, mac)) return;
      e.preventDefault();
      act.updateSettings({ sidebarCollapsed: !collapsed });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [s.firstRun, s.dialog, mac, collapsed, showPackages, hiddenGroups, pageShortcuts, active, act]);

  // Command-K (Ctrl+K) opens or closes the command palette, from anywhere: also from a
  // code editor or a field that keeps its keys to itself, so it listens before them.
  // Shift-Command-period (Ctrl+Shift+period) shows or hides the sf commands.
  const [palette, setPalette] = useState<{ refresh: { what: string; run: () => void } | null } | null>(null);
  const before = useRef<typeof s.view>('wall');
  const closePalette = useCallback(() => setPalette(null), []);
  const showCommands = s.settings.showCommands;
  const openPalette = useCallback(() => {
    act.set({ pop: null });
    // The page's refresh button, found before the palette covers it.
    const b = refreshButton();
    setPalette({
      refresh: b
        ? {
            what: refreshWhat(b),
            run: () => {
              if (b.isConnected && !b.disabled) b.click();
            },
          }
        : null,
    });
  }, [act]);
  useEffect(() => {
    if (s.firstRun) return;
    const onKey = (e: KeyboardEvent) => {
      if (isPaletteShortcut(e, mac)) {
        e.preventDefault();
        if (palette) setPalette(null);
        // Not over another dialog: that one finishes first.
        else if (!s.dialog && !document.querySelector('[aria-modal="true"]')) openPalette();
        return;
      }
      // Control-backquote, as in VS Code: to the terminal, and back to where you were.
      if (e.code === 'Backquote' && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        if (s.dialog || e.repeat) return;
        if (s.view !== 'terminal') before.current = s.view;
        act.showView(s.view === 'terminal' ? before.current : 'terminal');
        return;
      }
      if (isCommandsShortcut(e, mac)) {
        e.preventDefault();
        act.updateSettings({ showCommands: !showCommands });
        act.toast(showCommands ? 'sf commands are hidden' : 'sf commands show at the bottom of the window');
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [s.firstRun, s.dialog, s.view, mac, palette, openPalette, showCommands, act]);

  // Command-R (Ctrl+R or F5 on Windows) presses the refresh button on screen, as a
  // browser reloads the page, also from a code editor or a field. The webview never
  // gets these keys: on Windows it would reload OreiOne itself.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isRefreshShortcut(e, mac)) return;
      e.preventDefault();
      if (e.repeat) return;
      const b = refreshButton();
      if (b && !b.disabled) b.click();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [mac]);

  // Escape or a click outside closes the open popover.
  useEffect(() => {
    if (!s.pop) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && act.set({ pop: null });
    const onDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (!el.closest('[role="dialog"], [aria-haspopup="dialog"]')) act.set({ pop: null });
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [s.pop, act]);

  // The connection picker opens under the org's name in the sidebar.
  const winRef = useRef<HTMLDivElement | null>(null);
  const [pickerAt, setPickerAt] = useState({ top: 120, left: 16 });
  useLayoutEffect(() => {
    if (s.pop !== 'picker') return;
    const box = winRef.current;
    const anchor = document.getElementById('active-picker')?.getBoundingClientRect();
    if (!box) return;
    const w = box.getBoundingClientRect();
    const x = w.left + box.clientLeft;
    const y = w.top + box.clientTop;
    if (!anchor) setPickerAt({ top: 48, left: GAP });
    else setPickerAt({ top: Math.round(anchor.bottom - y + 6), left: Math.round(anchor.left - x) });
  }, [s.pop]);

  if (!s.booted) {
    return <div style={{ minHeight: '100vh', background: t.winFill }} />;
  }

  const preview = !native;
  const fakeTitleBar = preview && !mac;
  const onConnections = s.view === 'connections';
  // With room for it, the details are always there: of the row that's picked, or of the active connection.
  const inspected = onConnections ? (s.orgs.find((o) => o.username === (s.inspect ?? (wide ? s.settings.activeUsername : null))) ?? null) : null;
  const hasSelection = onConnections && Object.values(s.selected).some(Boolean);

  // In the app the window is the viewport. In a browser preview OreiOne draws a window on a
  // plain desk, so the design can be checked without building.
  const win = (
    <div
      ref={winRef}
      className="od-win"
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        boxSizing: 'border-box',
        background: t.winFill,
        color: t.text,
        fontFamily: t.font,
        ...(preview
          ? {
              width: '100%',
              maxWidth: 1360,
              height: 'min(860px, calc(100vh - 40px))',
              minHeight: 600,
              borderRadius: 22,
              boxShadow: '0 0 0 1px rgba(0,0,0,0.25), 0 20px 50px rgba(0,0,0,0.25)',
              // macOS does this in the app.
              backdropFilter: t.popFilter,
              WebkitBackdropFilter: t.popFilter,
            }
          : { width: '100vw', height: '100vh' }),
      }}
    >
      {fakeTitleBar && (
        <div aria-hidden style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 10, height: 44, paddingLeft: 16, color: t.sideText }}>
          <AppIcon size={18} />
          <span style={{ fontSize: 12 }}>OreiOne</span>
          <span style={{ flex: 1 }} />
          <span style={{ display: 'flex', height: '100%' }}>
            {['M0.5 5h9', 'M0.5 0.5h9v9h-9z', 'M0.5 0.5l9 9M9.5 0.5l-9 9'].map((d) => (
              <span key={d} style={{ width: 46, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1">
                  <path d={d} />
                </svg>
              </span>
            ))}
          </span>
        </div>
      )}

      {mac && preview && <FakeLights />}
      {s.firstRun ? (
        <FirstRun />
      ) : (
        <>
          <div style={{ flex: '1 1 auto', display: 'flex', gap: GAP, minHeight: 0, position: 'relative', paddingLeft: collapsed ? GAP : 0 }}>
            <Sidebar onSearch={openPalette} />
            <div style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column' }}>
              {/* The Connections toolbar spans the details panel too, so its buttons stay put when the panel opens. */}
              {onConnections && <Header />}
              <div style={{ flex: '1 1 auto', display: 'flex', minHeight: 0, position: 'relative' }}>
                <main style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
                  {onConnections && (
                    <Pane>
                      <Filters />
                      {/* Room at the bottom only while the floating selection bar is showing. */}
                      <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: `0 10px ${hasSelection ? 72 : 12}px` }}>
                        <OrgTable />
                      </div>
                      {!hasSelection && <Notice />}
                    </Pane>
                  )}
                  {opened.current.has('wall') && <WallView visible={view === 'wall'} />}
                  {opened.current.has('query') && <QueryView visible={view === 'query'} />}
                  {opened.current.has('data') && <DataIOView visible={view === 'data'} />}
                  {opened.current.has('graphql') && <GraphqlView visible={view === 'graphql'} />}
                  {opened.current.has('schema') && <SchemaView visible={view === 'schema'} />}
                  {opened.current.has('apex') && <ApexView visible={view === 'apex'} />}
                  {opened.current.has('logs') && <LogsView visible={view === 'logs'} />}
                  {opened.current.has('tests') && <TestsView visible={view === 'tests'} />}
                  {opened.current.has('jobs') && <JobsView visible={view === 'jobs'} />}
                  {opened.current.has('deploy') && <DeployView visible={view === 'deploy'} />}
                  {opened.current.has('workspace') && <WorkspaceView visible={view === 'workspace'} />}
                  {opened.current.has('analyzer') && <AnalyzerView visible={view === 'analyzer'} />}
                  {opened.current.has('packages') && <PackagesView visible={view === 'packages'} />}
                  {opened.current.has('sandboxes') && <SandboxesView visible={view === 'sandboxes'} />}
                  {opened.current.has('users') && <UsersView visible={view === 'users'} />}
                  {opened.current.has('permissions') && <PermissionsView visible={view === 'permissions'} />}
                  {opened.current.has('backup') && <BackupView visible={view === 'backup'} />}
                  {opened.current.has('release') && <ReleaseView visible={view === 'release'} />}
                  {opened.current.has('pipeline') && <PipelineView visible={view === 'pipeline'} />}
                  {opened.current.has('tasks') && <TasksView visible={view === 'tasks'} />}
                  {opened.current.has('drawings') && <DrawingsView visible={view === 'drawings'} />}
                  {opened.current.has('tableau') && <TableauView visible={view === 'tableau'} />}
                  {opened.current.has('loyalty') && <LoyaltyView visible={view === 'loyalty'} />}
                  {opened.current.has('agentforce') && <AgentforceView visible={view === 'agentforce'} />}
                  {opened.current.has('datacloud') && <DataCloudView visible={view === 'datacloud'} />}
                  {opened.current.has('marketing') && <MarketingView visible={view === 'marketing'} />}
                  {opened.current.has('pardot') && <PardotView visible={view === 'pardot'} />}
                  {opened.current.has('personalization') && <PersonalizationView visible={view === 'personalization'} />}
                  {opened.current.has('workshop') && <WorkshopView visible={view === 'workshop'} />}
                  {opened.current.has('channels') && <ChannelsView cloud="next" visible={view === 'channels'} />}
                  {opened.current.has('mcechannels') && <ChannelsView cloud="engagement" visible={view === 'mcechannels'} />}
                  {opened.current.has('api') && <ApiView visible={view === 'api'} />}
                  {opened.current.has('commands') && <CommandsView visible={view === 'commands'} />}
                  {opened.current.has('clouds') && <CloudsView visible={view === 'clouds'} />}
                  {opened.current.has('sales') && <SalesView visible={view === 'sales'} />}
                  {opened.current.has('service') && <ServiceView visible={view === 'service'} />}
                  {opened.current.has('journeys') && <JourneysView cloud="next" visible={view === 'journeys'} />}
                  {opened.current.has('mcejourneys') && <JourneysView cloud="engagement" visible={view === 'mcejourneys'} />}
                  {opened.current.has('code') && <MarketingCodeView cloud="next" visible={view === 'code'} />}
                  {opened.current.has('mcecode') && <MarketingCodeView cloud="engagement" visible={view === 'mcecode'} />}
                  {opened.current.has('moveconsent') && <MoveConsentView visible={view === 'moveconsent'} />}
                  {opened.current.has('interaction') && <InteractionStudioView visible={view === 'interaction'} />}
                  {opened.current.has('movepersonalization') && <MovePersonalizationView visible={view === 'movepersonalization'} />}
                  {opened.current.has('translate') && <TranslateView visible={view === 'translate'} />}
                  {opened.current.has('consent') && <ConsentView visible={view === 'consent'} />}
                  {opened.current.has('formhandlers') && <FormDeskView visible={view === 'formhandlers'} />}
                  {opened.current.has('content') && <ContentView visible={view === 'content'} />}
                  {opened.current.has('publiclinks') && <PublicLinksView visible={view === 'publiclinks'} />}
                  {opened.current.has('migrate') && <MigrateView visible={view === 'migrate'} />}
                  {opened.current.has('search') && <SearchView visible={view === 'search'} />}
                  {opened.current.has('events') && <EventsView visible={view === 'events'} />}
                  {opened.current.has('fields') && <FieldsView visible={view === 'fields'} />}
                  {opened.current.has('rename') && <RenameView visible={view === 'rename'} />}
                  {opened.current.has('configs') && <ConfigsView visible={view === 'configs'} />}
                  {opened.current.has('connected') && <ConnectedAppsView visible={view === 'connected'} />}
                  {opened.current.has('flows') && <FlowsView visible={view === 'flows'} />}
                  {opened.current.has('recorder') && <RecorderView visible={view === 'recorder'} />}
                  {opened.current.has('dictionary') && <DictionaryView visible={view === 'dictionary'} />}
                  {opened.current.has('drift') && <DriftView visible={view === 'drift'} />}
                  {opened.current.has('terminal') && <TerminalView visible={view === 'terminal'} />}
                  {opened.current.has('time') && <TimeMachineView visible={view === 'time'} />}
                  {opened.current.has('uses') && <UsesView visible={view === 'uses'} />}
                  {opened.current.has('org') && <OrgInfoView visible={view === 'org'} />}
                  {opened.current.has('audit') && <AuditView visible={view === 'audit'} />}
                  {opened.current.has('business') && <BusinessView visible={view === 'business'} />}
                  {covered && (
                    <PageShell visible title={PAGES.find((p) => p.view === s.view)?.label ?? ''} org={active}>
                      {prodLock && active && <LockedPage org={active} />}
                    </PageShell>
                  )}
                  <LastCommand />
                  {onConnections && <BulkBar />}
                  <Toast />
                </main>
                {inspected && <Inspector key={inspected.username} o={inspected} overlay={!wide} />}
              </div>
            </div>
          </div>
        </>
      )}

      <ActivePicker top={pickerAt.top} left={pickerAt.left} />
      <UpdatesPopover />
      <NotesPopover />
      <SettingsPopover />
      <LockDialog />
      {s.dialog === 'access' && <AccessDialog />}
      {s.dialog === 'add' && <AddDialog />}
      {s.dialog === 'remove' && <RemoveDialog />}
      {s.dialog === 'deleteScratch' && <DeleteScratchDialog />}
      {s.dialog === 'scratch' && <ScratchDialog />}
      {s.dialog === 'about' && <AboutDialog />}
      {s.dialog === 'export' && <ExportDialog />}
      {s.dialog === 'import' && <ImportDialog />}
      {palette && !s.firstRun && <CommandPalette onClose={closePalette} refresh={palette.refresh} />}
      <PoolsDialog />
      {s.firstRun && <Toast />}
    </div>
  );

  return (
    <UiProvider value={ui}>
      {preview ? (
        <div className="od-desk" style={{ minHeight: '100vh', boxSizing: 'border-box', padding: '20px clamp(12px, 3vw, 40px)', background: t.popFilter === 'none' || s.settings.palette === 'aurora' ? (dark ? '#0c0c0d' : '#b9bbc0') : AURORA_PICTURE, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{win}</div>
      ) : (
        win
      )}
    </UiProvider>
  );
}

/** The browser preview draws the macOS window buttons where the app measures them. */
function FakeLights() {
  const { s } = useStore();
  const b = s.buttons;
  const size = 14;
  const step = (b.right - b.left - size) / 2;
  return (
    <>
      {['#ff5f57', '#febc2e', '#28c840'].map((c, i) => (
        <span
          key={c}
          aria-hidden
          style={{ position: 'absolute', zIndex: 6, left: b.left + i * step, top: b.centerY - size / 2, width: size, height: size, borderRadius: '50%', background: c, boxShadow: 'inset 0 0 0 0.5px rgba(0,0,0,0.25)' }}
        />
      ))}
    </>
  );
}

export function App() {
  return (
    <ActivationGate>
      <StoreProvider>
        <PoolsProvider>
          <Shell />
        </PoolsProvider>
      </StoreProvider>
    </ActivationGate>
  );
}
