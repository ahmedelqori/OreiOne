// The one place the UI talks to the Rust core. Each call maps to a named
// command in src-tauri/src/commands.rs; there is no way to run arbitrary sf
// commands from here. Outside Tauri (a plain browser, for UI work and
// screenshots) the same calls go to an in-memory mock.

import { guarded, type ProdLock, type UnlockWay } from './prod-lock';
import type { ApiAnswer, ApiRequest } from './api-client';
import type { Lake, Mapping, Path, Processing, Row, StreamPage } from './datacloud';
import type { Asset, LabeledAsset, LogLine, PlannedAsset, TableauCreated, TableauPlan, Workspace } from './tableau';
import type { OrgRelease, PartDiff } from './tableau-deploy';
import type { SavedVersion, WholeAsset } from './tableau-workspace';
import type { Board, Repo, Saved } from './pipeline';
import type { Compared, Look, Release, ReleaseStart, Scan, Started } from './release';
import type { CliInfo, Ran, Settings, WindowButtons } from './types';
import type { Cell } from './soql';
import type { Exported, OpenedFile, TransferConnection } from './transfer';
import type { Snippet, SnippetDraft } from './snippets';
import type { NewNote, Notice, Sound } from './notices';
import type { Conflict, TaskBoard, TaskChange, Track } from './tasks';
import type { Pool, PoolInput } from './pools';
import type { ConfigInput, Project, ReportKind } from './analyzer';
import type { CheckResult, ExportInput, FileInfo, Plan, SaveWhich, ImportOptions } from './dataio';
import type { Direction, Item } from './deploy';
import type { UserShow } from './users';
import type { Share } from './access';
import type { EventMessage } from './events';
import type { OpenPage } from './orgs';
import type { BackupPick, BackupPlan, BackupStatus } from './backup';
import type { CopyChoice, CopyInput, CopyStatus } from './orgcopy';
import type { RestoreChoice, RestoreStatus } from './restore';

/** Whether this computer may use OreiOne (src-tauri/src/activation.rs). */
export interface Activation {
  active: boolean;
  /** What to send the owner for a key, while it isn't active. */
  code: string | null;
  /** Whether this computer can make keys. */
  owner: boolean;
  /** The last day the key works (2027-01-31), if it ends. */
  expires: string | null;
  /** The last day of the key before, when that's why it isn't active. */
  expired: string | null;
}
export interface IssuedKey {
  name: string;
  code: string;
  key: string;
  at: string;
  /** The last day it works, or null when it doesn't end. */
  expires: string | null;
}

export type SaveKind = 'csv' | 'json' | 'log' | 'svg' | 'excalidraw' | 'html';

/** A drawing on the Drawings page, without what's in it. */
export interface Drawing {
  id: string;
  name: string;
  /** The number of the task it belongs to. */
  task: number | null;
  created: number;
  updated: number;
}

export type MuleRegion = 'us' | 'eu' | 'gov';
export interface MuleLogs {
  app: string;
  lines: string[];
  /** Whether there was more. */
  cut: boolean;
  error: string | null;
}

export interface Backend {
  native: boolean;
  appVersion(): Promise<string>;
  setWindowTheme(theme: 'light' | 'dark' | null): Promise<void>;
  setFullscreen(on: boolean): Promise<void>;
  openUrl(url: string): Promise<void>;

  cliInfo(): Promise<CliInfo>;
  /** Every sf command with its flags and examples: `RawPlugin[]`. */
  sfCommands(): Promise<Ran>;
  cliRescan(): Promise<CliInfo>;
  cliLocate(path: string): Promise<CliInfo>;
  cliLatest(): Promise<string>;
  cliUpdate(): Promise<Ran>;
  cliInstall(onStep: (step: number) => void): Promise<CliInfo>;

  orgList(checkStatus: boolean): Promise<Ran>;
  orgDisplay(target: string): Promise<Ran>;
  /** Opens the org in the browser: its landing page, its home page, a Setup page, or the record `recordId` (page 'record'). */
  orgOpen(target: string, page: 'landing' | 'home' | 'setup' | 'health' | 'deploys' | 'sandboxes' | 'record' | 'tableau' | 'new' | 'setupPage' | 'flow', privateWindow: boolean, recordId?: string): Promise<Ran>;
  /**
   * Copies the org's login link. The link itself never comes back here: the result only
   * says whether it works once (`once`), as links from current versions of sf do.
   */
  orgCopyLink(target: string, page: OpenPage): Promise<Ran>;
  /**
   * Copies the org's access token or SFDX auth URL, or saves a login file for sf in Downloads
   * (`result.file`). The secret never comes back here. A production org throws `production` first.
   */
  orgShareAccess(target: string, what: Share, confirmed: string | null): Promise<Ran>;
  /** With stopWaiting, an earlier sf sign-in still waiting on the port is stopped first. */
  orgLoginWeb(instanceUrl: string, alias: string | null, setDefault: boolean, stopWaiting?: boolean): Promise<Ran>;
  orgLoginCancel(): Promise<void>;
  orgLogout(target: string): Promise<Ran>;
  /** Deletes a scratch org for good (`sf org delete scratch`), in its Dev Hub and on this computer. */
  orgDeleteScratch(username: string): Promise<Ran>;
  orgCreateScratch(hub: string, alias: string | null, days: number, definition: Record<string, unknown>, setDefault: boolean): Promise<Ran>;
  orgCreateScratchCancel(): Promise<void>;
  aliasSet(alias: string, username: string, oldAlias: string | null): Promise<Ran>;
  configDefault(kind: 'org' | 'devhub', target: string | null): Promise<Ran>;

  /** A new query on the same `tab` of the Query page stops the one before. */
  dataQuery(target: string, query: string, tooling: boolean, allRows: boolean, tab?: number): Promise<Ran>;
  dataQueryCancel(tab?: number): Promise<void>;
  /** Listens to event channels, each from a replay ID (-1: new ones, -2: all that are kept), until eventsClose. */
  eventsOpen(target: string, channels: [path: string, from: number][], on: (m: EventMessage) => void): Promise<number>;
  eventsClose(id: number): Promise<void>;
  sobjectList(target: string): Promise<Ran>;
  sobjectDescribe(target: string, name: string, tooling: boolean): Promise<Ran>;
  graphqlQuery(target: string, query: string): Promise<Ran>;
  graphqlCancel(): Promise<void>;
  /** On a production org it runs only when `confirmed` names that org; otherwise it fails with kind 'production'. */
  apexRun(target: string, code: string, confirmed: string | null): Promise<Ran>;
  apexCancel(): Promise<void>;
  /** The newest debug logs, with the org's log count and total size. */
  logsList(target: string, limit: number): Promise<Ran>;
  logBody(target: string, id: string): Promise<Ran>;
  logsDelete(target: string, ids: string[]): Promise<Ran>;
  /** Deletes Data API records by id, 200 per request. Result: {deleted, failed: [{id, message}], stopped, skipped}. */
  /** `confirmed` is the production check's answer, from an earlier refusal; null the first time. */
  recordsDelete(target: string, ids: string[], confirmed: string | null, onProgress?: (done: number, total: number) => void): Promise<Ran>;
  /** Stops a running records delete before its next batch. */
  recordsDeleteStop(): Promise<void>;
  /** One record with every field (`sf data get record`). The result is the record. */
  recordGet(target: string, object: string, id: string, tooling: boolean): Promise<Ran>;
  /**
   * Saves changed fields of a Data API record. `lookups` names the fields whose value is a
   * record id. Result: {saved, errors: [{message, code, fields}]}. On a production org it
   * saves only when `confirmed` names that org; otherwise it fails with kind 'production'.
   */
  recordUpdate(target: string, object: string, id: string, values: Record<string, string | number | boolean | null>, lookups: string[], confirmed: string | null): Promise<Ran>;
  /** Which object each key prefix belongs to: {prefix: object}. */
  sobjectPrefixes(target: string, tooling: boolean): Promise<Ran>;
  /** Who has debug logs turned on, and until when. */
  traceList(target: string): Promise<Ran>;
  traceStart(target: string, entityId: string, minutes: number, level: string): Promise<Ran>;
  traceStop(target: string, id: string): Promise<Ran>;
  usersFind(target: string, search: string): Promise<Ran>;
  traceSpecial(target: string): Promise<Ran>;
  codeFind(target: string, kind: 'class' | 'trigger', search: string): Promise<Ran>;
  /** The Users page (src-tauri/src/users.rs). Users by name, username or email: `{users, more}`. */
  usersSearch(target: string, search: string, show: UserShow): Promise<Ran>;
  /** How many users are active, inactive, frozen and in all. */
  usersCounts(target: string): Promise<Ran>;
  /** One user with their permission sets and recent logins: `{user, login, permsets, logins, errors}`. */
  userDetail(target: string, userId: string): Promise<Ran>;
  /** Permission sets and groups that can be assigned: `{items, errors}`. */
  permsetsList(target: string): Promise<Ran>;
  /** Assigns permission sets (0PS) and groups (0PG): `{done, failed}`. Production needs `confirmed` (see apexRun). */
  permsetsAssign(target: string, userId: string, ids: string[], confirmed: string | null): Promise<Ran>;
  /** Removes assignments (0Pa): `{done, failed}`. Production needs `confirmed`. */
  permsetsRemove(target: string, ids: string[], confirmed: string | null): Promise<Ran>;
  /** Freezes, unfreezes or unlocks a user. Production needs `confirmed`. */
  userLoginSet(target: string, userId: string, change: 'freeze' | 'unfreeze' | 'unlock', confirmed: string | null): Promise<Ran>;
  /** Resets a password: Salesforce emails a link, and returns a temporary password: `{password}`. Production needs `confirmed`. */
  userPasswordReset(target: string, userId: string, confirmed: string | null): Promise<Ran>;
  /** Opens the user's page in Setup, or logs in as them, in the browser. */
  userOpen(target: string, userId: string, page: 'setup' | 'loginAs', privateWindow: boolean): Promise<Ran>;
  testClasses(target: string): Promise<Ran>;
  /** Starts a test run in the org; the result is its id. */
  testRun(target: string, classes: string[], all: boolean): Promise<Ran>;
  testProgress(target: string, runId: string): Promise<Ran>;
  testResult(target: string, runId: string): Promise<Ran>;
  testAbort(target: string, runId: string): Promise<Ran>;
  testRuns(target: string): Promise<Ran>;
  coverageList(target: string): Promise<Ran>;
  coverageDetail(target: string, id: string): Promise<Ran>;
  /** Runs up to 10 Loyalty queries at once. Result: one {records} or {error} per query, in order. */
  loyaltyRead(target: string, queries: string[]): Promise<Ran>;
  /** The files that hold each loyalty program's processes (src/lib/loyalty-process.ts). Result: {files: [{name, xml}], notes}. */
  loyaltyProcesses(target: string): Promise<Ran>;
  /** The same against the Tooling API, for Where Used (src/lib/uses.ts). */
  usesRead(target: string, queries: string[]): Promise<Ran>;
  /** The reports that use these components, from a bulk query: it takes some seconds. Result: [{id, name, of}], `of` being the component. */
  usesReports(target: string, ids: string[]): Promise<Ran>;
  /** A system notification. The core writes the text. */
  notice(notice: Notice): Promise<void>;
  soundPlay(sound: Sound): Promise<void>;
  /** Backups and releases that ended, for the bell. Returns a function that stops listening. */
  onNote(cb: (n: NewNote) => void): Promise<() => void>;
  /** Batch, queueable and future jobs, scheduled jobs, and today's async Apex allowance (src/lib/jobs.ts reads it). */
  jobsList(target: string): Promise<Ran>;
  /**
   * Stops Apex jobs (707 ids) and removes scheduled jobs (08e ids). Result: {aborted, failed: [{id, message}], checked}.
   * On a production org it runs only when `confirmed` names that org; otherwise it fails with kind 'production'.
   */
  jobsAbort(target: string, ids: string[], confirmed: string | null): Promise<Ran>;
  /** The org's details (edition, instance, locale…) and the release it runs. */
  orgOverview(target: string): Promise<Ran>;
  /** A production org's sandboxes from SandboxProcess: `{records: [{SandboxName, SandboxOrganization, Status}]}`. Only reads. */
  orgSandboxes(target: string): Promise<Ran>;
  /** The org's limits: [{name, max, remaining}]. */
  orgLimits(target: string): Promise<Ran>;
  /** How an org is doing right now, in one request, for Mission Control (src/lib/wall.ts). */
  wallRead(target: string): Promise<Ran>;
  /** What changes slowly, for the same page: the last 14 days, what's scheduled and the newest Setup changes. */
  wallHistory(target: string): Promise<Ran>;
  /** User and permission set licenses, active users per profile, and users who haven't signed in for 90 days. */
  orgLicenses(target: string): Promise<Ran>;
  orgPackages(target: string): Promise<Ran>;
  /** Digital Wallet consumption cards: `{available, cards, message}`. */
  orgWallet(target: string): Promise<Ran>;
  /**
   * Salesforce's Security Health Check (score and settings) and what OreiOne adds:
   * who can change all data, users who never signed in, Apex coverage, API versions
   * of code, active Process Builder processes and failed background jobs. Each part
   * is read on its own; `errors` says which couldn't be.
   */
  orgHealth(target: string): Promise<Ran>;
  /** Saves a CSV, JSON, log or SVG file in the Downloads folder and returns its file name. */
  saveFile(name: string, ext: SaveKind, content: string): Promise<string>;
  /** Saves a PNG picture, given in base64, in the Downloads folder and returns its file name. */
  savePng(name: string, data: string): Promise<string>;
  /** Saves a table as an Excel workbook (.xlsx) in the Downloads folder and returns its file name. */
  saveXlsx(name: string, sheet: string, columns: string[], rows: Cell[][]): Promise<string>;
  /** Shows the last saved file in Finder or File Explorer. */
  revealSaved(): Promise<void>;
  /** Where the macOS window buttons are. Null on Windows and in full screen. */
  windowButtons(): Promise<WindowButtons | null>;

  /** Saves connections to a file in Downloads: a plain list, or with sign-ins locked by `password`. */
  connectionsExport(name: string, connections: TransferConnection[], password: string | null): Promise<Exported>;
  /** Reads a connections file. A locked file without its password only reports that it is locked. */
  connectionsOpen(content: string, password: string | null): Promise<OpenedFile>;
  /** Adds one connection from the opened file with its sign-in. */
  connectionsImport(username: string, alias: string | null): Promise<Ran>;
  /** Forgets the opened file and its sign-ins. */
  connectionsClose(): Promise<void>;

  activation(): Promise<Activation>;
  activate(key: string): Promise<Activation>;
  /** The keys the owner gave out, newest first. */
  activationIssued(): Promise<IssuedKey[]>;
  activationIssue(name: string, code: string, expires: string | null): Promise<IssuedKey[]>;

  settingsGet(): Promise<Settings>;
  settingsSet(settings: Settings): Promise<Settings>;
  prodLock(): Promise<ProdLock>;
  prodUnlock(how: UnlockWay, pin: string | null): Promise<ProdLock>;
  prodLockNow(): Promise<ProdLock>;
  /** Someone used the app: an open lock stays open. */
  prodLockTouch(): Promise<ProdLock>;
  /** Null leaves it as it is; an empty PIN removes it. */
  prodLockSet(on: boolean | null, pin: string | null): Promise<ProdLock>;

  /** Saved queries and scripts, kept in the app's config folder. */
  snippetsList(): Promise<Snippet[]>;
  /** Saves a new item, or replaces the one with `id`. The core makes the ids. */
  snippetSave(draft: SnippetDraft): Promise<Snippet>;
  snippetRename(id: string, name: string): Promise<Snippet>;
  snippetDelete(id: string): Promise<void>;
  /** Looks for a newer OreiOne. `on` is false when this copy has no address to ask; `version` is null when it's the newest. */
  appUpdateCheck(): Promise<{ on: boolean; version: string | null; notes: string | null }>;
  /** Downloads and puts in place the version last found, telling how far it is in percent. */
  appUpdateInstall(onPercent: (n: number) => void): Promise<void>;
  appUpdateRestart(): Promise<void>;
  /** Opens the person's shell in a folder (or their home). Answers its number, and whether `target` is sf's default org there: never when it's production or couldn't be checked. `onOutput` gets nothing at all once the shell ends. */
  terminalOpen(input: { cols: number; rows: number; cwd: string | null; target: string | null }, onOutput: (bytes: Uint8Array) => void): Promise<[id: number, isDefault: boolean]>;
  terminalWrite(id: number, data: string): Promise<void>;
  /** Says how much output is drawn: the shell waits when too much isn't. */
  terminalDrawn(id: number, bytes: number): Promise<void>;
  terminalResize(id: number, cols: number, rows: number): Promise<void>;
  /** False when a command still runs in it and `force` is off: it stays open. */
  terminalClose(id: number, force: boolean): Promise<boolean>;
  /** Excalidraw drawings, kept in the app's config folder. */
  drawingsList(): Promise<Drawing[]>;
  /** What's in the drawing, as an Excalidraw file. */
  drawingOpen(id: string): Promise<string>;
  /** Saves a new one, or changes the one with `id`. Without `content` only its name and task change. */
  drawingSave(id: string | null, name: string, task: number | null, content: string | null): Promise<Drawing>;
  drawingDelete(id: string): Promise<void>;
  /** The Tasks page's board. Every change answers with all of it. */
  tasksBoard(): Promise<TaskBoard>;
  tasksChange(change: TaskChange): Promise<TaskBoard>;
  /** Scratch org pools (src-tauri/src/pools.rs). Each call that changes them returns every pool. */
  poolsList(): Promise<Pool[]>;
  poolSave(pool: PoolInput): Promise<Pool[]>;
  /** Forgets a pool. Its orgs stay as connections. */
  poolDelete(id: string): Promise<Pool[]>;
  /** Hands out one of a pool's orgs: it leaves the pool. */
  poolTake(id: string, username: string): Promise<Pool[]>;
  /** Drops orgs that expired or were deleted outside OreiOne from every pool. */
  poolForget(usernames: string[]): Promise<Pool[]>;
  /** Creates one org for a pool from its saved definition and adds it to the pool. `replacing` names a pool org about to expire. */
  poolCreateOrg(id: string, alias: string, replacing: string | null): Promise<Ran>;
  /** Stops waiting for the pool org being created. */
  poolFillStop(): Promise<void>;
  /** Deletes one of a pool's orgs for good (`sf org delete scratch`) and drops it from the pool. */
  poolDeleteOrg(id: string, username: string): Promise<Ran>;
  /** A system notification about scratch orgs that expire soon. The core writes the text. */
  expiryNotify(orgs: { name: string; daysLeft: number }[]): Promise<void>;

  /** The home folder, to read paths typed with ~. */
  homeDir(): Promise<string | null>;
  /** The system's folder picker. Null when cancelled. */
  pickFolder(title: string, start: string | null): Promise<string | null>;
  /** Folders and files dragged over or dropped on the window. Returns a function that stops listening. */
  onFileDrop(handler: (e: { type: 'over' | 'drop' | 'leave'; paths: string[] }) => void): Promise<() => void>;
  /** Checks a project folder: its sfdx-project.json, Code Analyzer settings and what kinds of code it holds. */
  projectInspect(path: string): Promise<Project>;
  /** Code Analyzer's version (null when it isn't installed), and the Java and Python versions its engines need. */
  analyzerTools(): Promise<AnalyzerTools>;
  /** Installs the Code Analyzer plugin. */
  analyzerInstall(): Promise<Ran>;
  /** Runs Code Analyzer. Result: {results (sf's JSON results), reports (file names in Downloads), workspace}. */
  analyzerRun(input: AnalyzerRunInput): Promise<Ran>;
  analyzerCancel(): Promise<void>;
  /** Every rule Code Analyzer has for the project: {rules}. */
  analyzerRules(workspace: string, config: ConfigInput | null): Promise<Ran>;
  analyzerRulesCancel(): Promise<void>;
  /** Lines of a project file around a violation. */
  analyzerSource(workspace: string, file: string, from: number, to: number): Promise<SourceLines>;
  /** Opens a project file in its usual app, or shows it in its folder. */
  analyzerOpenFile(workspace: string, file: string, reveal: boolean): Promise<void>;
  /** Opens a report saved this session, or shows it in Downloads. */
  analyzerOpenReport(name: string, reveal: boolean): Promise<void>;

  /** A Dev Hub's packages. */
  packageList(hub: string): Promise<Ran>;
  /** A package's versions, newest first, with code coverage. */
  packageVersions(hub: string, packageId: string): Promise<Ran>;
  /** Version builds of the last 7 days. */
  packageBuilds(hub: string): Promise<Ran>;
  packageBuildReport(hub: string, id: string): Promise<Ran>;
  /** Starts a version build in the project folder. Result: the build request. */
  packageBuild(input: BuildInput): Promise<Ran>;
  packagePromote(hub: string, versionId: string): Promise<Ran>;
  packageCreate(input: CreateInput): Promise<Ran>;
  /** Starts an install. Production needs `confirmed` (see apexRun). */
  packageInstall(input: InstallInput): Promise<Ran>;
  packageInstallReport(target: string, id: string): Promise<Ran>;
  /** The project's package folders and aliases, read again. */
  packageProject(project: string): Promise<{ packageDirectories: unknown; packageAliases: unknown }>;

  /** A production org's sandboxes and every copy of them. Result: {sandboxes, copies}. */
  sandboxList(target: string): Promise<Ran>;
  /** A production org's sandbox templates. Result: {listed, templates: [{id, name, description}], message?}; listed is false when Salesforce won't list them. */
  sandboxTemplates(target: string): Promise<Ran>;
  /** Starts creating a sandbox, or cloning one. Result: the copy, which sandboxList follows. */
  sandboxCreate(input: SandboxCreateInput): Promise<Ran>;
  /** Starts refreshing a sandbox. Result: the copy. */
  sandboxRefresh(input: SandboxRefreshInput): Promise<Ran>;
  /** Signs in to a sandbox whose copy is done, with the production org's sign-in. Result: {done, username, status, message}. */
  sandboxSignIn(target: string, name: string): Promise<Ran>;
  /** Activates (or discards) a refreshed copy that waits for it. */
  sandboxActivate(target: string, copyId: string, activate: boolean): Promise<Ran>;
  /** Deletes a sandbox and everything in it. */
  sandboxDelete(target: string, id: string): Promise<Ran>;
  /** A system notification about copies that ended while OreiOne was in the background. */
  sandboxNotify(items: { name: string; outcome: 'ready' | 'activate' | 'stopped' }[]): Promise<void>;

  /** The system's file picker, for a CSV file or a workbook. Null when cancelled. */
  dataFilePick(): Promise<string | null>;
  /** Reads a CSV file, or one sheet of a workbook (the first with cells unless `sheet` names one), and keeps it for the load. */
  dataFileOpen(path: string, sheet: string | null): Promise<FileInfo>;
  /** Forgets the opened file. */
  dataFileClose(): Promise<void>;
  /** Checks every row against the plan and keeps the file the Bulk API gets. */
  dataImportCheck(plan: Plan): Promise<CheckResult>;
  /** Starts the load that check `check` prepared, without waiting. Result: {jobId, records}. Production needs `confirmed` (see apexRun). */
  dataImportStart(target: string, check: number, options: ImportOptions | null, confirmed: string | null): Promise<Ran>;
  /** Where a load (`query` false) or export job is. Result: a JobInfo. */
  dataJob(target: string, id: string, query: boolean): Promise<Ran>;
  /** Stops a job. Records already saved stay saved. */
  dataJobAbort(target: string, id: string, query: boolean): Promise<Ran>;
  /** A finished load's counts, errors and first failed rows. Result: ImportResults. */
  dataImportResults(target: string, id: string): Promise<Ran>;
  /** Saves the rows the check set aside, or a finished load's failed, successful or unprocessed rows, in Downloads. Returns the file name. */
  dataResultsSave(which: SaveWhich, format: 'csv' | 'xlsx', name: string, check?: number): Promise<string>;
  /** Starts a Bulk API export. Result: {jobId}. */
  dataExportStart(input: ExportInput): Promise<Ran>;
  /** Downloads a finished export and saves it in Downloads. Result: ExportSaved. */
  dataExportFinish(id: string): Promise<Ran>;

  /** The objects a backup can copy. Result: {objects: [{name, label, custom}]}. */
  backupObjects(target: string): Promise<Ran>;
  /** Counts the records of up to 25 objects in one request. Result: {counts: [{name, count, problem}]}. */
  backupCount(target: string, names: string[]): Promise<Ran>;
  /** Starts a backup into a new folder inside the plan's folder. Without `objects` the core lists and counts them itself. Result: the BackupStatus. */
  backupStart(target: string, plan: BackupPlan, objects: BackupPick[] | null): Promise<Ran>;
  /** The running backup, or the last one; null before the first. */
  backupStatus(): Promise<BackupStatus | null>;
  /** Stops the running backup. What it copied stays. */
  backupStop(): Promise<void>;
  /** A connection's plan: folder, objects left out, files, metadata, changes only, schedule, how many to keep. */
  backupPlanGet(target: string): Promise<BackupPlan>;
  backupPlanSet(target: string, plan: BackupPlan): Promise<BackupPlan>;
  /** The backups OreiOne made in a folder, newest first. */
  backupHistory(folder: string): Promise<unknown[]>;
  /** One backup's backup.json. */
  backupManifest(path: string): Promise<unknown>;
  /** Shows a backup's folder in Finder or File Explorer. */
  backupReveal(path: string): Promise<void>;
  /** Deletes a backup's folder (only one OreiOne made, and not one being written). */
  backupDelete(path: string): Promise<void>;
  /** What a backup holds for a restore: the backups it reads and their objects. */
  restoreSource(path: string): Promise<unknown>;
  /** Starts comparing a backup's objects with an org (only reads). Result: the RestoreStatus. */
  restoreCompare(input: { target: string; targetName: string; backup: string; objects: string[] }): Promise<RestoreStatus>;
  /** The restore comparing or applying, or the last one; null when there's none. */
  restoreStatus(): Promise<RestoreStatus | null>;
  restoreStop(): Promise<void>;
  /** Puts the last restore away. */
  restoreClear(): Promise<void>;
  /** Writes what was compared back into the org, as chosen. Production asks first (SfError kind production). */
  restoreApply(input: { id: number; choices: RestoreChoice[]; confirmed: string | null }): Promise<RestoreStatus>;
  /** Shows the restore's log folder in Finder or File Explorer. */
  restoreReveal(): Promise<void>;
  /** Starts reading what copying records to another org would do (only reads). */
  copyCheck(input: CopyInput): Promise<CopyStatus>;
  /** The copy checking or copying, or the last one; null when there's none. */
  copyStatus(): Promise<CopyStatus | null>;
  copyStop(): Promise<void>;
  /** Puts the last copy away. */
  copyClear(): Promise<void>;
  /** Copies what was checked, as chosen. Production asks first (SfError kind production). */
  copyStart(input: { id: number; choices: CopyChoice[]; confirmed: string | null }): Promise<CopyStatus>;
  /** Shows the copy's log folder in Finder or File Explorer. */
  copyReveal(): Promise<void>;

  /** An earlier version of the org, from a branch at a time or a backup, beside what it has now. The release calls work on it. */
  timeCompare(input: { org: string; types: string[]; branch: { url: string; branch: string; at: string } | null; backup: string | null }): Promise<Compared>;
  /** Starts an upsert of a whole file, matched by the field `key`. Result: {jobId, records}, for dataJob. Production needs `confirmed` (see apexRun). */
  stepLoad(target: string, path: string, object: string, key: string, confirmed: string | null): Promise<Ran>;
  /** Publishes an Experience Cloud site. Production needs `confirmed` (see apexRun). */
  stepPublish(target: string, site: string, confirmed: string | null): Promise<Ran>;
  /** Compares two orgs, by metadata type; only reads. `releaseProgress` says what each side is doing. */
  releaseCompare(input: { source: string; target: string; types: string[] }): Promise<Ran>;
  releaseProgress(): Promise<{ source?: string; target?: string }>;
  /** Stops a comparison, or reading an org for `releaseLook`. */
  releaseCancel(): Promise<void>;
  releaseClose(id: number): Promise<void>;
  /** What the picks need, the tests that name them, and what to know first. */
  releaseScan(id: number, items: Item[], deletes: Item[]): Promise<Scan>;
  /** Both sides of a file, of a comparison or of a past release. */
  releaseFile(from: { id: number } | { release: string }, path: string): Promise<unknown>;
  releaseStart(input: ReleaseStart): Promise<Started>;
  releaseList(): Promise<Release[]>;
  /** Reads how a running release ended, and records it. */
  releaseSettle(id: string): Promise<Release>;
  releaseLook(id: string): Promise<Look>;
  releaseUndo(input: { id: string; overwrite: boolean; confirmed: string | null }): Promise<Started>;
  releaseReveal(id: string): Promise<void>;
  releaseDelete(id: string): Promise<void>;

  /** Opens the pipeline's repository, after fetching it when `fresh`. */
  pipelineOpen(url: string, fresh: boolean): Promise<Repo>;
  /** The repository a project folder pushes to, if it has one. */
  pipelineRemote(project: string): Promise<string | null>;
  pipelineBranch(url: string, name: string, from: string): Promise<void>;
  /** How the branches differ. Reads what was fetched, no org. */
  pipelineBoard(url: string, branches: string[]): Promise<Board>;
  /** What git knows about the tasks: branches, commits, requests, and the stages (branches) that have the work. Only reads. */
  pipelineTrack(input: { url: string; fresh: boolean; stages: string[]; tasks: { key: string; branches: string[] }[] }): Promise<Track>;
  /** Components that two unmerged branches of different tasks both change. Reads what was fetched. */
  pipelineConflicts(input: { url: string; fresh: boolean; stages: string[]; tasks: { key: string; branches: string[] }[] }): Promise<Conflict[]>;
  /** An org against its branch, for `releaseFile`, `releaseScan`, `releaseStart` and `pipelineSave`. */
  pipelineCompare(input: { url: string; branch: string; org: string; types: string[]; save: boolean; drift?: boolean }): Promise<Ran>;
  /** Commits what's picked and pushes it: to the org's branch, or to a new one (`to`). */
  pipelineSave(input: { id: number; items: Item[]; deletes: Item[]; message: string; to: string | null }): Promise<Saved>;
  tableauWorkspaces(target: string): Promise<Workspace[]>;
  tableauRelease(target: string): Promise<OrgRelease>;
  /** A workspace's assets; `listed` also counts the data objects it lists. */
  tableauAssets(target: string, workspace: string): Promise<{ assets: LabeledAsset[]; listed: number }>;
  /** What moving assets to another org would do (only reads). */
  tableauCheck(input: { from: string; to: string; workspace: string; items: Asset[] }): Promise<TableauPlan>;
  tableauCheckStop(): Promise<void>;
  /** Both orgs' versions of what differs in one asset (only reads). */
  tableauCompare(input: { from: string; to: string; asset: Asset }): Promise<PartDiff[]>;
  /** Every request the Tableau Next page makes, as it starts and ends. Returns a function that stops listening. */
  onTableauLog(cb: (line: Omit<LogLine, 'at'>) => void): Promise<() => void>;
  /** Creates one asset, or the workspace, in the other org, or replaces its version with `update`. Production asks first (SfError kind production). */
  tableauCreate(input: { from: string; to: string; workspace: string; asset: Asset; update: boolean; confirmed: string | null }): Promise<TableauCreated>;
  /** Every asset of a workspace, with all Salesforce says about it. Takes about a second each. */
  tableauRead(target: string, workspace: string): Promise<WholeAsset[]>;
  tableauReadStop(): Promise<void>;
  /** The total of a model's calculated measure. Parameters left out have their default. */
  tableauMeasure(input: { target: string; model: string; field: string; params: { name: string; value: string }[] }): Promise<Cell>;
  /** Data Cloud SQL, only reading. `total` is how many rows it found, when not all came. */
  tableauSql(target: string, sql: string): Promise<{ columns: string[]; rows: Cell[][]; total: number }>;
  tableauSqlStop(): Promise<void>;
  /** Some of the data streams, with their last runs. */
  datacloudStreams(target: string, offset: number, limit: number): Promise<StreamPage>;
  datacloudObject(target: string, name: string): Promise<Lake>;
  /** Like tableauSql, in a data space. It doesn't stop the query before it. */
  datacloudRows(target: string, space: string, sql: string): Promise<{ columns: string[]; rows: Cell[][]; total: number }>;
  /** Where a stream's rows come from and go to. */
  datacloudPath(target: string, stream: string, table: string, space: string): Promise<Path>;
  datacloudProcessing(target: string): Promise<Processing>;
  /** Every mapping from a data lake object to a data model object. */
  datacloudMaps(target: string, spaces: string[]): Promise<Mapping[]>;
  /** Sends records through the Ingestion API, or only has them checked. Never to production. */
  datacloudIngest(target: string, source: string, object: string, records: Row[], check: boolean): Promise<void>;
  /** Sends a request to the org's own address. What could change production asks first. */
  apiSend(target: string, input: ApiRequest & { confirmed: string | null }): Promise<ApiAnswer>;
  /** The Anypoint sign-in is kept in the Mac's Keychain. */
  muleSignedIn(): Promise<boolean>;
  muleSignIn(region: MuleRegion, id: string, secret: string): Promise<void>;
  muleSignOut(): Promise<void>;
  muleEnvironments(): Promise<{ org: string; id: string; name: string }[]>;
  muleApps(org: string, env: string): Promise<{ id: string; name: string }[]>;
  /** The log lines that have the text, per app. */
  muleFind(org: string, env: string, apps: [id: string, name: string][], text: string): Promise<MuleLogs[]>;
  /** Changes a calculated field's formula, unless it isn't `was` anymore. Saves the model first. This and the next two ask first in production. */
  tableauFormula(input: { target: string; model: string; measure: boolean; field: string; was: string; formula: string; confirmed: string | null }): Promise<void>;
  /** Copies an asset under another name, in its own workspace. */
  tableauDuplicate(input: { target: string; asset: Asset; name: string; label: string; confirmed: string | null }): Promise<TableauCreated>;
  tableauAddWorkspace(input: { target: string; name: string; label: string; confirmed: string | null }): Promise<void>;
  /** Saves every asset of a workspace to a folder in Downloads. */
  tableauBackUp(target: string, workspace: string): Promise<{ folder: string; saved: number; failed: string[] }>;
  tableauBackUpStop(): Promise<void>;
  /** The org's saved versions, newest first. */
  tableauSaved(target: string): Promise<{ items: SavedVersion[]; more: boolean }>;
  /** What restoring a saved version would change (only reads). */
  tableauRestoreCheck(target: string, id: string): Promise<{ exists: boolean; changes: PlannedAsset['changes'] }>;
  /** Puts a saved version back, saving the one it replaces. Production asks first. */
  tableauRestore(input: { target: string; id: string; confirmed: string | null }): Promise<TableauCreated>;
  tableauShowSaved(): Promise<void>;

  /** Every component in the project's package folders. Result: {items, packageDirs}. */
  deployInventory(project: string): Promise<Ran>;
  /** One Apex class or trigger from the project, to edit: its path in the project and its text. */
  deploySourceRead(project: string, kind: string, name: string): Promise<{ path: string; text: string }>;
  /** Saves an edited Apex file, unless it changed since it was opened as `base`: then `changed` and its text now. */
  deploySourceSave(project: string, file: string, text: string, base: string): Promise<{ saved: boolean; changed: boolean; text: string }>;
  /** Adds a project file sf can't read to the project's .forceignore, so sf skips it. */
  deployIgnoreFile(project: string, file: string): Promise<{ added: boolean; line: string }>;
  /** The package.xml files in the project: in manifest/ and at its root. */
  manifestList(project: string): Promise<string[]>;
  manifestRead(project: string, file: string): Promise<{ items: Item[]; version: string | null }>;
  /** Writes a package.xml in the project. An existing file is kept unless `replace`. */
  manifestSave(project: string, file: string, items: Item[], version: string | null, replace: boolean): Promise<{ saved: boolean; exists: boolean; path?: string }>;
  /** The org's metadata types, child types included. Result: {types, namespace}. */
  metadataTypes(target: string): Promise<Ran>;
  /** The org's components of one type. Result: Member[]. */
  metadataMembers(target: string, type: string): Promise<Ran>;
  /** Retrieves the picked items into a temporary folder and lines them up with the project's files. Result: Comparison. */
  deployCompare(input: CompareInput): Promise<Ran>;
  deployCompareCancel(): Promise<void>;
  /** Forgets the comparison and removes the org's copy. */
  deployCompareClose(): Promise<void>;
  /** Both sides of one compared file. */
  deployCompareFile(id: number, index: number): Promise<unknown>;
  /** Starts a deploy (or a validation). Result: {id, status}. On production it needs `confirmed`. */
  deployStart(input: DeployInput): Promise<Ran>;
  /** Where a deploy is; with `details`, each component's and test's result. Result: DeployInfo. */
  deployStatus(target: string, id: string, details: boolean): Promise<Ran>;
  /** The Apex tests a running deploy that started at `since` has failed so far, from ApexTestResult (no async job, no test run). Result: TestFailure[]. */
  deployTestFailures(target: string, since: string): Promise<Ran>;
  deployCancel(target: string, id: string): Promise<Ran>;
  /** Deploys a validation that passed without running its tests again. Result: {id, status}. */
  deployQuick(target: string, id: string, confirmed: string | null): Promise<Ran>;
  /** The org's deployments of the last 30 days. Result: DeployRow[]. */
  deployHistory(target: string): Promise<Ran>;
  /** Retrieves the picked items into the project. Result: RetrieveResult. */
  retrieveStart(input: RetrieveInput): Promise<Ran>;
  retrieveCancel(): Promise<void>;
}

export interface CompareInput {
  project: string;
  target: string;
  items: Item[];
  version: string | null;
  direction: Direction;
  /** The org keeps source tracking, so sf can tell about conflicts. */
  tracks: boolean;
}

export interface DeployInput {
  project: string;
  target: string;
  items: Item[];
  version: string | null;
  /** Null leaves it to Salesforce. */
  testLevel: string | null;
  tests: string[];
  checkOnly: boolean;
  ignoreWarnings: boolean;
  ignoreConflicts: boolean;
  confirmed: string | null;
}

export interface RetrieveInput {
  project: string;
  target: string;
  items: Item[];
  version: string | null;
  ignoreConflicts: boolean;
}

export interface BuildInput {
  hub: string;
  project: string;
  packageId: string;
  versionNumber: string | null;
  versionName: string | null;
  versionDescription: string | null;
  /** Null builds without an installation key. */
  key: string | null;
  codeCoverage: boolean;
  skipValidation: boolean;
  asyncValidation: boolean;
  branch: string | null;
  tag: string | null;
}

export interface CreateInput {
  hub: string;
  project: string;
  name: string;
  kind: 'Unlocked' | 'Managed';
  path: string;
  description: string | null;
  noNamespace: boolean;
  orgDependent: boolean;
  errorUsername: string | null;
}

/** A new sandbox, or a clone of one (`source`, which leaves `licenseType` null). */
export interface SandboxCreateInput {
  /** The production org. */
  target: string;
  name: string;
  /** Developer, Developer_Pro, Partial or Full. */
  licenseType: string | null;
  source: string | null;
  description: string | null;
  /** An Apex class that runs after each copy. */
  apexClass: string | null;
  templateId: string | null;
  /** Full sandboxes: days of field history, -1 for all. */
  historyDays: number | null;
  copyChatter: boolean;
  /** The connection name the sandbox gets once OreiOne signs in to it. */
  alias: string | null;
}

export interface SandboxRefreshInput {
  target: string;
  name: string;
  /** Another sandbox to copy from. Null copies production. */
  source: string | null;
  autoActivate: boolean;
}

export interface InstallInput {
  target: string;
  version: string;
  key: string | null;
  security: 'AdminsOnly' | 'AllUsers';
  upgrade: 'Mixed' | 'DeprecateOnly' | 'Delete';
  compile: 'all' | 'package';
  confirmed: string | null;
}

export interface AnalyzerTools {
  plugin: string | null;
  java: string | null;
  python: string | null;
}

export interface AnalyzerRunInput {
  workspace: string;
  selectors: string[];
  targets: string[];
  targetOrg: string | null;
  includeFixes: boolean;
  includeSuggestions: boolean;
  noSuppressions: boolean;
  reports: ReportKind[];
  /** Null uses the project's code-analyzer.yml. */
  config: ConfigInput | null;
}

export interface SourceLines {
  first: number;
  lines: string[];
  total: number;
}

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function tauriBackend(): Promise<Backend> {
  const { Channel, invoke } = await import('@tauri-apps/api/core');
  const { listen } = await import('@tauri-apps/api/event');
  const { getVersion } = await import('@tauri-apps/api/app');
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const { openUrl } = await import('@tauri-apps/plugin-opener');

  return {
    native: true,
    appVersion: () => getVersion(),
    setWindowTheme: (theme) => getCurrentWindow().setTheme(theme),
    setFullscreen: (on) => getCurrentWindow().setFullscreen(on),
    openUrl: (url) => openUrl(url),

    cliInfo: () => invoke('cli_info'),
    sfCommands: () => invoke('sf_commands'),
    cliRescan: () => invoke('cli_rescan'),
    cliLocate: (path) => invoke('cli_locate', { path }),
    cliLatest: () => invoke('cli_latest'),
    cliUpdate: () => invoke('cli_update'),
    async cliInstall(onStep) {
      const stop = await listen<{ step: number }>('install-progress', (e) => onStep(e.payload.step));
      try {
        return await invoke<CliInfo>('cli_install');
      } finally {
        stop();
      }
    },

    orgList: (checkStatus) => invoke('org_list', { checkStatus }),
    orgDisplay: (target) => invoke('org_display', { target }),
    orgOpen: (target, page, privateWindow, recordId) => invoke('org_open', { target, page, private: privateWindow, record: recordId ?? null }),
    orgCopyLink: (target, page) => invoke('org_copy_link', { target, page }),
    orgShareAccess: (target, what, confirmed) => invoke('org_share_access', { target, what, confirmed }),
    orgLoginWeb: (instanceUrl, alias, setDefault, stopWaiting = false) => invoke('org_login_web', { instanceUrl, alias, setDefault, stopWaiting }),
    orgLoginCancel: () => invoke('org_login_cancel'),
    orgLogout: (target) => invoke('org_logout', { target }),
    orgDeleteScratch: (username) => invoke('org_delete_scratch', { username }),
    orgCreateScratch: (hub, alias, days, definition, setDefault) => invoke('org_create_scratch', { hub, alias, days, definition, setDefault }),
    orgCreateScratchCancel: () => invoke('org_create_scratch_cancel'),
    aliasSet: (alias, username, oldAlias) => invoke('alias_set', { alias, username, oldAlias }),
    configDefault: (kind, target) => invoke('config_default', { kind, target }),

    dataQuery: (target, query, tooling, allRows, tab = 0) => invoke('data_query', { target, query, tooling, allRows, tab }),
    dataQueryCancel: (tab = 0) => invoke('data_query_cancel', { tab }),
    eventsOpen: (target, channels, on) => invoke('events_open', { target, channels, output: new Channel(on) }),
    eventsClose: (id) => invoke('events_close', { id }),
    sobjectList: (target) => invoke('sobject_list', { target }),
    sobjectDescribe: (target, name, tooling) => invoke('sobject_describe', { target, name, tooling }),
    graphqlQuery: (target, query) => invoke('graphql_query', { target, query }),
    graphqlCancel: () => invoke('graphql_cancel'),
    stepLoad: (target, path, object, key, confirmed) => invoke('step_load', { target, path, object, key, confirmed }),
    stepPublish: (target, site, confirmed) => invoke('step_publish', { target, site, confirmed }),
    apexRun: (target, code, confirmed) => invoke('apex_run', { target, code, confirmed }),
    apexCancel: () => invoke('apex_cancel'),
    logsList: (target, limit) => invoke('logs_list', { target, limit }),
    logBody: (target, id) => invoke('log_body', { target, id }),
    logsDelete: (target, ids) => invoke('logs_delete', { target, ids }),
    async recordsDelete(target, ids, confirmed, onProgress) {
      const stop = await listen<{ done: number; total: number }>('records-delete-progress', (e) => onProgress?.(e.payload.done, e.payload.total));
      try {
        return await invoke<Ran>('records_delete', { target, ids, confirmed });
      } finally {
        stop();
      }
    },
    recordsDeleteStop: () => invoke('records_delete_stop'),
    recordGet: (target, object, id, tooling) => invoke('record_get', { target, object, id, tooling }),
    recordUpdate: (target, object, id, values, lookups, confirmed) => invoke('record_update', { target, object, id, values, lookups, confirmed }),
    sobjectPrefixes: (target, tooling) => invoke('sobject_prefixes', { target, tooling }),
    traceList: (target) => invoke('trace_list', { target }),
    traceStart: (target, entityId, minutes, level) => invoke('trace_start', { target, entityId, minutes, level }),
    traceStop: (target, id) => invoke('trace_stop', { target, id }),
    usersFind: (target, search) => invoke('users_find', { target, search }),
    traceSpecial: (target) => invoke('trace_special', { target }),
    codeFind: (target, kind, search) => invoke('code_find', { target, kind, search }),
    usersSearch: (target, search, show) => invoke('users_search', { target, search, show }),
    usersCounts: (target) => invoke('users_counts', { target }),
    userDetail: (target, userId) => invoke('user_detail', { target, id: userId }),
    permsetsList: (target) => invoke('permsets_list', { target }),
    permsetsAssign: (target, userId, ids, confirmed) => invoke('permsets_assign', { target, user: userId, ids, confirmed }),
    permsetsRemove: (target, ids, confirmed) => invoke('permsets_remove', { target, ids, confirmed }),
    userLoginSet: (target, userId, change, confirmed) => invoke('user_login_set', { target, user: userId, change, confirmed }),
    userPasswordReset: (target, userId, confirmed) => invoke('user_password_reset', { target, user: userId, confirmed }),
    userOpen: (target, userId, page, privateWindow) => invoke('user_open', { target, user: userId, page, private: privateWindow }),
    testClasses: (target) => invoke('test_classes', { target }),
    testRun: (target, classes, all) => invoke('test_run', { target, classes, all }),
    testProgress: (target, runId) => invoke('test_progress', { target, runId }),
    testResult: (target, runId) => invoke('test_result', { target, runId }),
    testAbort: (target, runId) => invoke('test_abort', { target, runId }),
    testRuns: (target) => invoke('test_runs', { target }),
    coverageList: (target) => invoke('coverage_list', { target }),
    coverageDetail: (target, id) => invoke('coverage_detail', { target, id }),
    usesRead: (target, queries) => invoke('uses_read', { target, queries }),
    usesReports: (target, ids) => invoke('uses_reports', { target, ids }),
    notice: (notice) => invoke('notice', { notice }),
    soundPlay: (sound) => invoke('sound_play', { sound }),
    onNote: (cb) => listen<NewNote>('note', (e) => cb(e.payload)),
    loyaltyRead: (target, queries) => invoke('loyalty_read', { target, queries }),
    loyaltyProcesses: (target) => invoke('loyalty_processes', { target }),
    jobsList: (target) => invoke('jobs_list', { target }),
    jobsAbort: (target, ids, confirmed) => invoke('jobs_abort', { target, ids, confirmed }),
    orgOverview: (target) => invoke('org_overview', { target }),
    orgSandboxes: (target) => invoke('org_sandboxes', { target }),
    wallRead: (target) => invoke('wall_read', { target }),
    wallHistory: (target) => invoke('wall_history', { target }),
    orgLimits: (target) => invoke('org_limits', { target }),
    orgLicenses: (target) => invoke('org_licenses', { target }),
    orgPackages: (target) => invoke('org_packages', { target }),
    orgWallet: (target) => invoke('org_wallet', { target }),
    orgHealth: (target) => invoke('org_health', { target }),
    saveFile: (name, ext, content) => invoke('save_file', { name, ext, content }),
    savePng: (name, data) => invoke('save_png', { name, data }),
    saveXlsx: (name, sheet, columns, rows) => invoke('save_xlsx', { name, sheet, columns, rows }),
    revealSaved: () => invoke('reveal_saved'),
    windowButtons: () => invoke('window_buttons'),
    connectionsExport: (name, connections, password) => invoke('connections_export', { name, connections, password }),
    connectionsOpen: (content, password) => invoke('connections_open', { content, password }),
    connectionsImport: (username, alias) => invoke('connections_import', { username, alias }),
    connectionsClose: () => invoke('connections_close'),

    settingsGet: () => invoke('settings_get'),
    settingsSet: (settings) => invoke('settings_set', { settings }),
    activation: () => invoke('activation'),
    activate: (key) => invoke('activate', { key }),
    activationIssued: () => invoke('activation_issued'),
    activationIssue: (name, code, expires) => invoke('activation_issue', { name, code, expires }),
    prodLock: () => invoke('prod_lock'),
    prodUnlock: (how, pin) => invoke('prod_unlock', { how, pin }),
    prodLockNow: () => invoke('prod_lock_now'),
    prodLockTouch: () => invoke('prod_lock_touch'),
    prodLockSet: (on, pin) => invoke('prod_lock_set', { on, pin }),

    snippetsList: () => invoke('snippets_list'),
    snippetSave: (d) => invoke('snippets_save', { id: d.id ?? null, kind: d.kind, name: d.name, text: d.text, tooling: d.tooling }),
    snippetRename: (id, name) => invoke('snippets_rename', { id, name }),
    snippetDelete: (id) => invoke('snippets_delete', { id }),
    appUpdateCheck: () => invoke('app_update_check'),
    appUpdateInstall: async (onPercent) => {
      const stop = await listen<number>('app-update', (e) => onPercent(e.payload));
      try {
        await invoke('app_update_install');
      } finally {
        stop();
      }
    },
    appUpdateRestart: () => invoke('app_update_restart'),
    terminalOpen: (input, onOutput) => invoke('terminal_open', { ...input, output: new Channel<ArrayBuffer>((b) => onOutput(new Uint8Array(b))) }),
    terminalWrite: (id, data) => invoke('terminal_write', { id, data }),
    terminalDrawn: (id, bytes) => invoke('terminal_drawn', { id, bytes }),
    terminalResize: (id, cols, rows) => invoke('terminal_resize', { id, cols, rows }),
    terminalClose: (id, force) => invoke('terminal_close', { id, force }),
    drawingsList: () => invoke('drawings_list'),
    drawingOpen: (id) => invoke('drawings_open', { id }),
    drawingSave: (id, name, task, content) => invoke('drawings_save', { id, name, task, content }),
    drawingDelete: (id) => invoke('drawings_delete', { id }),
    tasksBoard: () => invoke('tasks_board'),
    tasksChange: (change) => invoke('tasks_change', { change }),
    poolsList: () => invoke('pools_list'),
    poolSave: (pool) => invoke('pool_save', { pool }),
    poolDelete: (id) => invoke('pool_delete', { id }),
    poolTake: (id, username) => invoke('pool_take', { id, username }),
    poolForget: (usernames) => invoke('pool_forget', { usernames }),
    poolCreateOrg: (id, alias, replacing) => invoke('pool_create_org', { id, alias, replacing }),
    poolFillStop: () => invoke('pool_fill_stop'),
    poolDeleteOrg: (id, username) => invoke('pool_delete_org', { id, username }),
    expiryNotify: (orgs) => invoke('expiry_notify', { orgs }),

    homeDir: async () => {
      const { homeDir } = await import('@tauri-apps/api/path');
      return homeDir().catch(() => null);
    },
    async onFileDrop(handler) {
      const { getCurrentWebview } = await import('@tauri-apps/api/webview');
      return getCurrentWebview().onDragDropEvent((e) => {
        const p = e.payload;
        if (p.type === 'enter' || p.type === 'over') handler({ type: 'over', paths: 'paths' in p ? p.paths : [] });
        else if (p.type === 'drop') handler({ type: 'drop', paths: p.paths });
        else handler({ type: 'leave', paths: [] });
      });
    },
    pickFolder: (title, start) => invoke('pick_folder', { title, start }),
    projectInspect: (path) => invoke('project_inspect', { path }),
    analyzerTools: () => invoke('analyzer_tools'),
    analyzerInstall: () => invoke('analyzer_install'),
    analyzerRun: (input) => invoke('analyzer_run', { input }),
    analyzerCancel: () => invoke('analyzer_cancel'),
    analyzerRules: (workspace, config) => invoke('analyzer_rules', { workspace, config }),
    analyzerRulesCancel: () => invoke('analyzer_rules_cancel'),
    analyzerSource: (workspace, file, from, to) => invoke('analyzer_source', { workspace, file, from, to }),
    analyzerOpenFile: (workspace, file, reveal) => invoke('analyzer_open_file', { workspace, file, reveal }),
    analyzerOpenReport: (name, reveal) => invoke('analyzer_open_report', { name, reveal }),
    packageList: (hub) => invoke('package_list', { hub }),
    packageVersions: (hub, packageId) => invoke('package_versions', { hub, package: packageId }),
    packageBuilds: (hub) => invoke('package_builds', { hub }),
    packageBuildReport: (hub, id) => invoke('package_build_report', { hub, id }),
    packageBuild: ({ packageId, ...rest }) => invoke('package_build', { input: { ...rest, package: packageId } }),
    packagePromote: (hub, versionId) => invoke('package_promote', { hub, version: versionId }),
    packageCreate: (input) => invoke('package_create', { input }),
    packageInstall: (input) => invoke('package_install', { input }),
    packageInstallReport: (target, id) => invoke('package_install_report', { target, id }),
    packageProject: (project) => invoke('package_project', { project }),
    sandboxList: (target) => invoke('sandbox_list', { target }),
    sandboxTemplates: (target) => invoke('sandbox_templates', { target }),
    sandboxCreate: (input) => invoke('sandbox_create', { input }),
    sandboxRefresh: (input) => invoke('sandbox_refresh', { input }),
    sandboxSignIn: (target, name) => invoke('sandbox_sign_in', { target, name }),
    sandboxActivate: (target, copyId, activate) => invoke('sandbox_activate', { target, copy: copyId, activate }),
    sandboxDelete: (target, id) => invoke('sandbox_delete', { target, id }),
    sandboxNotify: (items) => invoke('sandbox_notify', { items }),
    dataFilePick: () => invoke('data_file_pick'),
    dataFileOpen: (path, sheet) => invoke('data_file_open', { path, sheet }),
    dataFileClose: () => invoke('data_file_close'),
    dataImportCheck: (plan) => invoke('data_import_check', { plan }),
    dataImportStart: (target, check, options, confirmed) => invoke('data_import_start', { target, check, options, confirmed }),
    dataJob: (target, id, query) => invoke('data_job', { target, id, query }),
    dataJobAbort: (target, id, query) => invoke('data_job_abort', { target, id, query }),
    dataImportResults: (target, id) => invoke('data_import_results', { target, id }),
    dataResultsSave: (which, format, name, check) => invoke('data_results_save', { which, format, name, check: check ?? null }),
    dataExportStart: (input) => invoke('data_export_start', { input }),
    dataExportFinish: (id) => invoke('data_export_finish', { id }),
    backupObjects: (target) => invoke('backup_objects', { target }),
    backupCount: (target, names) => invoke('backup_count', { target, names }),
    backupStart: (target, plan, objects) => invoke('backup_start', { input: { target, plan, objects } }),
    backupStatus: () => invoke('backup_status'),
    backupStop: () => invoke('backup_stop'),
    backupPlanGet: (target) => invoke('backup_plan_get', { target }),
    backupPlanSet: (target, plan) => invoke('backup_plan_set', { target, plan }),
    backupHistory: (folder) => invoke('backup_history', { folder }),
    backupManifest: (path) => invoke('backup_manifest', { path }),
    backupReveal: (path) => invoke('backup_reveal', { path }),
    backupDelete: (path) => invoke('backup_delete', { path }),
    restoreSource: (path) => invoke('restore_source', { path }),
    restoreCompare: (input) => invoke('restore_compare', { input }),
    restoreStatus: () => invoke('restore_status'),
    restoreStop: () => invoke('restore_stop'),
    restoreClear: () => invoke('restore_clear'),
    restoreApply: (input) => invoke('restore_apply', { input }),
    restoreReveal: () => invoke('restore_reveal'),
    copyCheck: (input) => invoke('copy_check', { input }),
    copyStatus: () => invoke('copy_status'),
    copyStop: () => invoke('copy_stop'),
    copyClear: () => invoke('copy_clear'),
    copyStart: (input) => invoke('copy_start', { input }),
    copyReveal: () => invoke('copy_reveal'),
    timeCompare: (input) => invoke('time_compare', { input }),
    releaseCompare: (input) => invoke('release_compare', { input }),
    releaseProgress: () => invoke('release_progress'),
    releaseCancel: () => invoke('release_cancel'),
    releaseClose: (id) => invoke('release_close', { id }),
    releaseScan: (id, items, deletes) => invoke('release_scan', { id, items, deletes }),
    releaseFile: (from, path) => invoke('release_file', { ...from, path }),
    releaseStart: (input) => invoke('release_start', { input }),
    releaseList: () => invoke('release_list'),
    releaseSettle: (id) => invoke('release_settle', { id }),
    releaseLook: (id) => invoke('release_look', { id }),
    releaseUndo: (input) => invoke('release_undo', { input }),
    releaseReveal: (id) => invoke('release_reveal', { id }),
    releaseDelete: (id) => invoke('release_delete', { id }),
    pipelineOpen: (url, fresh) => invoke('pipeline_open', { url, fresh }),
    pipelineRemote: (project) => invoke('pipeline_remote', { project }),
    pipelineBranch: (url, name, from) => invoke('pipeline_branch', { url, name, from }),
    pipelineBoard: (url, branches) => invoke('pipeline_board', { url, branches }),
    pipelineConflicts: (input) => invoke('pipeline_conflicts', { input }),
    pipelineTrack: (input) => invoke('pipeline_track', { input }),
    pipelineCompare: (input) => invoke('pipeline_compare', { input }),
    pipelineSave: (input) => invoke('pipeline_save', { input }),
    tableauRelease: (target) => invoke('tableau_release', { target }),
    tableauWorkspaces: (target) => invoke('tableau_workspaces', { target }),
    tableauAssets: (target, workspace) => invoke('tableau_assets', { target, workspace }),
    tableauCheck: (input) => invoke('tableau_check', { input }),
    tableauCheckStop: () => invoke('tableau_check_stop'),
    tableauCompare: (input) => invoke('tableau_compare', { input }),
    onTableauLog: (cb) => listen<Omit<LogLine, 'at'>>('tableau-log', (e) => cb(e.payload)),
    tableauCreate: (input) => invoke('tableau_create', { input }),
    tableauRead: (target, workspace) => invoke('tableau_read', { target, workspace }),
    tableauReadStop: () => invoke('tableau_read_stop'),
    tableauMeasure: (input) => invoke('tableau_measure', input),
    tableauSql: (target, sql) => invoke('tableau_sql', { target, sql }),
    tableauSqlStop: () => invoke('tableau_sql_stop'),
    datacloudStreams: (target, offset, limit) => invoke('datacloud_streams', { target, offset, limit }),
    datacloudObject: (target, name) => invoke('datacloud_object', { target, name }),
    datacloudRows: (target, space, sql) => invoke('datacloud_rows', { target, space, sql }),
    datacloudPath: (target, stream, table, space) => invoke('datacloud_path', { target, stream, table, space }),
    datacloudProcessing: (target) => invoke('datacloud_processing', { target }),
    datacloudMaps: (target, spaces) => invoke('datacloud_maps', { target, spaces }),
    datacloudIngest: (target, source, object, records, check) => invoke('datacloud_ingest', { target, source, object, records, check }),
    apiSend: (target, input) => invoke('api_send', { target, input }),
    muleSignedIn: () => invoke('mule_signed_in'),
    muleSignIn: (region, id, secret) => invoke('mule_sign_in', { region, id, secret }),
    muleSignOut: () => invoke('mule_sign_out'),
    muleEnvironments: () => invoke('mule_environments'),
    muleApps: (org, env) => invoke('mule_apps', { org, env }),
    muleFind: (org, env, apps, text) => invoke('mule_find', { org, env, apps, text }),
    tableauFormula: (input) => invoke('tableau_formula', { input }),
    tableauDuplicate: (input) => invoke('tableau_duplicate', { input }),
    tableauAddWorkspace: (input) => invoke('tableau_add_workspace', input),
    tableauBackUp: (target, workspace) => invoke('tableau_back_up', { target, workspace }),
    tableauBackUpStop: () => invoke('tableau_back_up_stop'),
    tableauSaved: (target) => invoke('tableau_saved', { target }),
    tableauRestoreCheck: (target, id) => invoke('tableau_restore_check', { target, id }),
    tableauRestore: (input) => invoke('tableau_restore', input),
    tableauShowSaved: () => invoke('tableau_show_saved'),
    deployInventory: (project) => invoke('deploy_inventory', { project }),
    deployIgnoreFile: (project, file) => invoke('deploy_ignore_file', { project, file }),
    deploySourceRead: (project, kind, name) => invoke('deploy_source_read', { project, kind, name }),
    deploySourceSave: (project, file, text, base) => invoke('deploy_source_save', { project, file, text, base }),
    manifestList: (project) => invoke('manifest_list', { project }),
    manifestRead: (project, file) => invoke('manifest_read', { project, file }),
    manifestSave: (project, file, items, version, replace) => invoke('manifest_save', { project, file, items, version, replace }),
    metadataTypes: (target) => invoke('metadata_types', { target }),
    metadataMembers: (target, type) => invoke('metadata_members', { target, kind: type }),
    deployCompare: (input) => invoke('deploy_compare', { input }),
    deployCompareCancel: () => invoke('deploy_compare_cancel'),
    deployCompareClose: () => invoke('deploy_compare_close'),
    deployCompareFile: (id, index) => invoke('deploy_compare_file', { id, index }),
    deployStart: (input) => invoke('deploy_start', { input }),
    deployStatus: (target, id, details) => invoke('deploy_status', { target, id, details }),
    deployTestFailures: (target, since) => invoke('deploy_test_failures', { target, since }),
    deployCancel: (target, id) => invoke('deploy_cancel', { target, id }),
    deployQuick: (target, id, confirmed) => invoke('deploy_quick', { target, id, confirmed }),
    deployHistory: (target) => invoke('deploy_history', { target }),
    retrieveStart: (input) => invoke('retrieve_start', { input }),
    retrieveCancel: () => invoke('retrieve_cancel'),
  };
}

let cached: Promise<Backend> | null = null;

export function getBackend(): Promise<Backend> {
  if (!cached) cached = (isTauri ? tauriBackend() : import('./mock').then((m) => m.mockBackend())).then(guarded);
  return cached;
}
