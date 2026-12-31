// Shapes shared by the UI and the backend wrappers.

import type { CodeThemeKey } from './code-themes';
import type { EnvKey } from './org-look';

export type Kind = 'prod' | 'dev' | 'sandbox' | 'scratch';

export type StatusKey =
  | 'connected'
  | 'unknown'
  | 'checking'
  | 'signing'
  | 'expiring'
  | 'relogin'
  | 'expired'
  | 'down'
  | 'stale';

/** One org connection, as the UI shows it. Built from `sf org list` by `normalizeOrgs`. */
export interface Org {
  /** sf's username is the stable key; aliases can change. */
  username: string;
  alias: string | null;
  /** What to call it: the alias, or the username when there is none. */
  name: string;
  /** What to pass to `--target-org`. */
  target: string;
  orgId: string;
  instanceUrl: string;
  instanceHost: string;
  kind: Kind;
  /** The kind before any category override, for prod and dev orgs. */
  detectedKind: Kind;
  sub: string;
  status: StatusKey;
  statusLabel: string;
  /** The last connection check said this org is signed in, even if it is shown as unused. */
  signedIn: boolean;
  lastUsedMs: number | null;
  isDefault: boolean;
  isDevHubDefault: boolean;
  isDevHub: boolean;
  auth: string;
  /** Scratch orgs only, as YYYY-MM-DD. */
  expirationDate: string | null;
  devHubUsername: string | null;
  /** The org keeps source tracking: sf says so, or it's a scratch org. */
  tracksSource: boolean;
}

/** What the backend returns for every sf command it runs. */
export interface Ran {
  command: string;
  ms: number;
  result: unknown;
}

/** How a failed command comes back from the backend. */
export interface SfError {
  kind: 'notFound' | 'invalid' | 'command' | 'network' | 'timeout' | 'cancelled' | 'locked' | 'io' | 'production' | 'portBusy';
  message: string;
  name: string | null;
  /** Set when a command reads two orgs: the one it went wrong in, as the command named it. */
  org?: string;
  /** Set when kind is 'network': the technical text behind the message, for whoever helps out. */
  detail?: string;
  /** Set when kind is 'production': Apex was about to run on a production org, or one OreiOne couldn't check. */
  production?: ProductionOrg;
  /** Set when kind is 'portBusy': the port browser sign-ins wait on (1717) is taken. */
  portBusy?: PortBusy;
}

/** What holds the port a browser sign-in needs, when OreiOne could tell. */
export interface PortBusy {
  port: number;
  holder: { pid: number; app: string; signIn: boolean } | null;
}

/** The org a production confirmation is about, as the org itself reported it. */
export interface ProductionOrg {
  /** Passed back to run anyway. It names this exact org. */
  confirm: string;
  /** Null when OreiOne couldn't ask the org. */
  orgId: string | null;
  orgName: string | null;
  edition: string | null;
}

export interface CliInfo {
  found: boolean;
  path: string | null;
  version: string | null;
  node: string | null;
  npmInstall: boolean;
  installer: string | null;
}

/** Where the macOS window buttons are, in page coordinates. */
export interface WindowButtons {
  /** Left edge of the close button. */
  left: number;
  /** Right edge of the zoom button. */
  right: number;
  /** Their vertical center. */
  centerY: number;
}

/**
 * Where macOS 26 draws the window buttons for this window's settings, used until
 * the app measures them, and by the browser preview.
 */
export const DEFAULT_BUTTONS: WindowButtons = { left: 20, right: 80, centerY: 22 };

/** What a person chose for an org's tile (lib/org-look.ts). */
export interface OrgLook {
  env?: EnvKey | null;
  /** A small square PNG, as a data URL. */
  image?: string | null;
  /** Another drawing than the first one. */
  seed?: number;
}

export type GroupBy = 'type' | 'org' | 'none';

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  /** 'custom': the colour in customAccent. */
  accent: 'ocean' | 'grape' | 'sunset' | 'forest' | 'rose' | 'graphite' | 'custom';
  customAccent: string;
  /** The window's background: a ready-made one (theme/tokens.ts), or 'custom' for the two colours below, which also decide light or dark. */
  palette: 'aurora' | 'system' | 'graphite' | 'sky' | 'lavender' | 'blush' | 'mint' | 'sand' | 'custom';
  /** The desktop shows through the window, as macOS glass. */
  glass: boolean;
  /** Like "#1c2b3a", as is every custom colour. */
  customBackground: string;
  customSidebar: string;
  showCommands: boolean;
  autoUpdateCheck: boolean;
  /** System notifications: when work ends, when an Apex job fails in the active org, and when tasks are due. */
  notifyDone: boolean;
  notifyJobs: boolean;
  notifyTasks: boolean;
  /** System notifications play a sound. */
  notifySound: boolean;
  activeUsername: string | null;
  categories: Record<string, 'prod' | 'dev'>;
  sfPath: string | null;
  lastUsed: Record<string, number>;
  /** Connections made active or opened in the browser, newest first, by username. The active connection picker starts with them. */
  recentConnections: string[];
  /** The person's own order for connections, by username. Empty: as sf lists them. */
  connectionOrder: string[];
  /** How Connections groups the list: by type, by org family (a production org with its sandboxes and scratch orgs), or not at all. */
  groupBy: GroupBy;
  /** Org families picked by hand, by username: the production or Developer Edition org it belongs with, or '' for on its own (see lib/families.ts). */
  orgFamilies: Record<string, string>;
  /** Each org's environment and picture, where chosen by hand, by username. */
  orgLooks: Record<string, OrgLook>;
  appIcon: 'mdivo' | 'sf';
  sidebarCollapsed: boolean;
  /** Days before a scratch org expires to remind about it: 0 (off), 1, 3 or 7. */
  expiryReminderDays: 0 | 1 | 3 | 7;
  /** Dismissed expiry reminders by username, like "2026-12-03/soon" (see lib/reminders.ts). */
  expiryDismissed: Record<string, string>;
  /** Show the Packages page. People who don't build packages can hide it. */
  showPackages: boolean;
  /** Show scratch org pools on Connections. */
  showPools: boolean;
  /** The pages ⌘1 to ⌘9 and ⌘0 open, in that order, '' for none. Empty: the sidebar's order (see lib/page-keys.ts). */
  pageShortcuts: string[];
  /** Groups of the sidebar that are off (see lib/page-groups.ts). The window's storage keeps them: the core's settings don't have this. */
  hiddenGroups: string[];
  /** Each connection's project folder, by username. Pages that work on a project open it for the active connection. */
  projects: Record<string, string>;
  /** The code editors' colors (lib/code-themes.ts). */
  codeTheme: CodeThemeKey;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'light',
  accent: 'ocean',
  customAccent: '#0a6ae6',
  palette: 'system',
  glass: true,
  customBackground: '#1b2333',
  customSidebar: '#26314a',
  showCommands: false,
  autoUpdateCheck: true,
  notifyDone: true,
  notifyJobs: true,
  notifyTasks: true,
  notifySound: true,
  activeUsername: null,
  categories: {},
  sfPath: null,
  lastUsed: {},
  recentConnections: [],
  connectionOrder: [],
  groupBy: 'type',
  orgFamilies: {},
  orgLooks: {},
  appIcon: 'mdivo',
  sidebarCollapsed: false,
  expiryReminderDays: 3,
  expiryDismissed: {},
  showPackages: true,
  showPools: true,
  pageShortcuts: [],
  hiddenGroups: [],
  projects: {},
  codeTheme: 'mdivo',
};

export function isSfError(e: unknown): e is SfError {
  return typeof e === 'object' && e !== null && 'message' in e && 'kind' in e;
}

/** The sign-in failed because an earlier sf sign-in still waits on the port, which OreiOne can stop. */
export function canStopSignIn(e: unknown): boolean {
  return isSfError(e) && e.kind === 'portBusy' && !!e.portBusy?.holder?.signIn;
}

/** Data Cloud answers a query it can't run with JSON, which can be cut short: what's wrong, the hint and where. */
function queryError(message: string): string {
  const part = (key: string) => {
    const text = new RegExp(`"${key}":("(?:[^"\\\\]|\\\\.)*")`).exec(message)?.[1];
    return text ? (JSON.parse(text) as string).trim() : '';
  };
  const what = message.startsWith('{"') ? part('primaryMessage') : '';
  if (!what) return message;
  const where = /^line \d+, column \d+/.exec(part('customerDetail'))?.[0];
  return [`${what[0].toUpperCase()}${what.slice(1)}${where ? ` (${where})` : ''}`, part('customerHint')].filter(Boolean).map((s) => s.replace(/[.\s]*$/, s.endsWith('?') ? '' : '.')).join(' ');
}

/** Node's words for a request that got no answer. A read, or a change nobody knows the end of. */
const DROPPED = 'The connection to Salesforce dropped before the answer came. Check your internet or VPN, then try again. If it was a change, look first whether it went through.';

export function errorText(e: unknown): string {
  if (isSfError(e)) return /^(TypeError: )?fetch failed\.?$/i.test(e.message.trim()) ? DROPPED : queryError(e.message);
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  return 'Something went wrong.';
}

/** The technical text behind a message, when the core kept it apart. */
export function errorDetail(e: unknown): string | undefined {
  return isSfError(e) ? e.detail || undefined : undefined;
}
