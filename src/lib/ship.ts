// Deploying one change to several orgs: their order, what each org would lose,
// and who may start when. The first org goes alone, the other sandboxes together
// once it worked, and production only when the person says so.

import { advise, adviseTest } from './deploy-doctor';
import { deployFinished, isPicked, setPicked, typeWords, type Comparison, type DeployInfo, type FileSides, type Item, type Picked } from './deploy';
import { diffTexts } from './diff';
import { isProd } from './prod-lock';
import { isSfError, type Org, type ProductionOrg } from './types';

// ---------------------------------------------------------------------------
// The orgs and their order
// ---------------------------------------------------------------------------

/** `unchecked` are orgs the core took for production when a deploy was sent, whatever the list says. */
export const goesLast = (o: Org, unchecked: ReadonlySet<string>) => isProd(o) || unchecked.has(o.username);

/** Production after everything else; the order is kept otherwise. */
export const inOrder = (list: readonly Org[], unchecked: ReadonlySet<string>): Org[] => [...list.filter((o) => !goesLast(o, unchecked)), ...list.filter((o) => goesLast(o, unchecked))];

/** What the page starts with: the last choice for this project, else the active org. */
export function startingOrgs(orgs: readonly Org[], active: Org, saved: readonly string[], unchecked: ReadonlySet<string>): Org[] {
  const known = saved.map((u) => orgs.find((o) => o.username === u)).filter((o): o is Org => !!o && o.status !== 'expired');
  return inOrder(known.length ? known : [active], unchecked);
}

/** One place up (-1) or down (1). Production stays after the others, whichever way it's asked. */
export function move(list: readonly Org[], username: string, by: -1 | 1, unchecked: ReadonlySet<string>): Org[] {
  const at = list.findIndex((o) => o.username === username);
  const next = [...list];
  if (at >= 0 && at + by >= 0 && at + by < list.length) [next[at], next[at + by]] = [next[at + by], next[at]];
  return inOrder(next, unchecked);
}

/** The last choice of each project folder: usernames, nothing else. */
export type SavedShips = Record<string, string[]>;
const MAX_PROJECTS = 20;

export function loadShips(raw: unknown): { projects: SavedShips } {
  const from = (raw as { projects?: unknown } | null)?.projects;
  const projects: SavedShips = {};
  if (from && typeof from === 'object' && !Array.isArray(from)) {
    for (const [k, v] of Object.entries(from)) if (Array.isArray(v)) projects[k] = v.filter((x): x is string => typeof x === 'string');
  }
  return { projects };
}

/** The newest choice goes to the end; the oldest projects drop off. */
export function saveShip(all: SavedShips, project: string, usernames: string[]): SavedShips {
  const { [project]: _, ...rest } = all;
  return Object.fromEntries([...Object.entries(rest), [project, usernames]].slice(-MAX_PROJECTS));
}

// ---------------------------------------------------------------------------
// What each org would lose
// ---------------------------------------------------------------------------

export interface ShipFile {
  path: string;
  type: string | null;
  name: string | null;
  /**
   * `gone`: a file only the org has, inside a component this deploys, like a
   * bundle's extra file. `left`: a whole component the project doesn't have.
   */
  state: 'new' | 'differs' | 'same' | 'gone' | 'left';
  /** Lines only this org has. Null when they can't be counted: binary, too big or unreadable. */
  lost: number | null;
  /** The two versions, for the files that would lose something or change. */
  sides: FileSides | null;
}

const componentOf = (f: { type: string | null; name: string | null; path: string }) => (f.type && f.name ? `${f.type} ${f.name}` : f.path);

/** The components the project has files for: only those are deployed. */
const deployed = (c: Comparison) => new Set(c.files.filter((f) => f.state !== 'orgOnly').map(componentOf));

/** The files whose two versions are needed, by their place in the comparison. */
export function toRead(c: Comparison): number[] {
  const ours = deployed(c);
  return c.files.flatMap((f, i) => (f.state === 'changed' || (f.state === 'orgOnly' && ours.has(componentOf(f))) ? [i] : []));
}

/** Lines with something in them that the deploy takes away, or null when the texts share too little to line up. An older version of a line you changed counts too: nothing says whose it is. */
export function linesLost(org: string, project: string): number | null {
  const d = diffTexts(org, project);
  return d.rough ? null : d.rows.filter((r) => r.kind === 'del' && r.text.trim()).length;
}

/** `sides` holds what was read for `toRead`; a file missing there couldn't be read. */
export function shipFiles(c: Comparison, sides: Readonly<Record<number, FileSides>>): ShipFile[] {
  const ours = deployed(c);
  return c.files
    .map((f, i): ShipFile => {
      const base = { path: f.path, type: f.type, name: f.name };
      if (f.state === 'same' || f.state === 'projectOnly') return { ...base, state: f.state === 'same' ? 'same' : 'new', lost: 0, sides: null };
      if (f.state === 'orgOnly' && !ours.has(componentOf(f))) return { ...base, state: 'left', lost: 0, sides: null };
      const state = f.state === 'orgOnly' ? 'gone' : 'differs';
      const got = sides[i] ?? null;
      if (!got || got.binary || got.tooLarge || got.org === null) return { ...base, state, lost: null, sides: got };
      const lost = linesLost(got.org, got.project ?? '');
      // Only line endings differ: nothing changes in the org.
      if (state === 'differs' && lost === 0 && got.project !== null && diffTexts(got.org, got.project).sameText) return { ...base, state: 'same', lost: 0, sides: null };
      return { ...base, state, lost, sides: got };
    })
    .sort((a, b) => (b.lost ?? Infinity) - (a.lost ?? Infinity) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export interface ShipCounts {
  fresh: number;
  differ: number;
  same: number;
  left: number;
}

/** Counted in components: a class and its -meta.xml are one. */
export function shipCounts(files: readonly ShipFile[]): ShipCounts {
  const by = new Map<string, ShipFile['state'][]>();
  for (const f of files) by.set(componentOf(f), [...(by.get(componentOf(f)) ?? []), f.state]);
  const n: ShipCounts = { fresh: 0, differ: 0, same: 0, left: 0 };
  for (const states of by.values()) {
    const all = (s: ShipFile['state']) => states.every((x) => x === s);
    if (all('new')) n.fresh++;
    else if (all('left')) n.left++;
    else if (all('same')) n.same++;
    else n.differ++;
  }
  return n;
}

export interface Loss {
  lines: number;
  files: number;
  /** Changed files whose lines couldn't be counted. */
  unknown: number;
  /** What the org couldn't send, as sf said it: what's there isn't known. */
  unread: number;
}
export function lossOf(files: readonly ShipFile[], notes: readonly string[] = []): Loss {
  return {
    lines: files.reduce((n, f) => n + (f.lost ?? 0), 0),
    files: files.filter((f) => f.lost).length,
    unknown: files.filter((f) => f.lost === null).length,
    unread: notes.length,
  };
}
export const hasLoss = (l: Loss) => l.lines > 0 || l.unknown > 0 || l.unread > 0;

const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`;

/** "acme-uat: 14 lines in 2 files, and 1 file that can’t be compared line by line". */
export function lossText(name: string, l: Loss): string {
  const lines = l.lines ? `${many(l.lines, 'line')} in ${many(l.files, 'file')}` : '';
  const unknown = l.unknown ? `${many(l.unknown, 'file')} that can’t be compared line by line` : '';
  const unread = l.unread ? `${many(l.unread, 'problem')} reading its copy, so there may be more` : '';
  return `${name}: ${[lines, unknown, unread].filter(Boolean).join(', and ')}`;
}

/** What one org's comparison said, for exactly what's picked now (`key`). */
export interface OrgCompare {
  key: string;
  at: number;
  /** Null when it couldn't be compared; `error` says why. */
  files: ShipFile[] | null;
  error: unknown;
  /** What sf said on the way. */
  notes: string[];
  /** Changed both here and in the org since they were last in step. */
  conflicts: string[];
  /** Picked, but neither the project nor the org has it. */
  neither: string[];
  /** Names the project's files as they were compared. */
  fingerprint: string | null;
}

export const compareKey = (project: string, items: readonly Item[], version: string | null) => JSON.stringify([project, items, version]);

/** The orgs not compared yet with what's picked now. One that couldn't be compared was tried. */
export const uncompared = (orgs: readonly Org[], done: Readonly<Record<string, OrgCompare | undefined>>, key: string) => orgs.filter((o) => done[o.username]?.key !== key);

/** What the person has to agree to before a deploy, one line for each org. Empty: nothing would be lost. */
export function dangers(orgs: readonly Org[], done: Readonly<Record<string, OrgCompare | undefined>>, key: string): string[] {
  return orgs.flatMap((o) => {
    const c = done[o.username];
    if (!c?.files || c.key !== key) return [`${o.name}: couldn’t be compared, so nobody knows what it would lose`];
    const l = lossOf(c.files, c.notes);
    return hasLoss(l) ? [lossText(o.name, l)] : [];
  });
}

/** The fingerprint each deploy has to match. An org that couldn't be compared gets another's: they all get the same files. */
export function printsOf(orgs: readonly Org[], done: Readonly<Record<string, OrgCompare | undefined>>, key: string): Record<string, string | null> {
  const own = (o: Org) => (done[o.username]?.key === key ? (done[o.username]?.fingerprint ?? null) : null);
  const any = orgs.map(own).find((x) => x !== null) ?? null;
  return Object.fromEntries(orgs.map((o) => [o.username, own(o) ?? any]));
}

/** The core sent nothing: the project isn't what was compared any more. */
export const projectChanged = (e: unknown) => isSfError(e) && e.name === 'ProjectChanged';

/** Whether a component can be left out by itself: a field that comes with its picked object can't. */
export const canLeaveOut = (p: Picked, f: Pick<ShipFile, 'type' | 'name'>) => !!f.type && !!f.name && isPicked(p, f.type, f.name);

/** What's picked without one component. `known` lists the project's members of that type, for a type picked with “all”. */
export const leftOut = (p: Picked, f: Pick<ShipFile, 'type' | 'name'>, known: readonly string[]): Picked => (f.type && f.name ? setPicked(p, f.type, [f.name], false, known) : p);

/** What a picked object brings along. A quick action has the object in its name too, but goes by itself. */
const OBJECT_PARTS = new Set(['BusinessProcess', 'CompactLayout', 'CustomField', 'FieldSet', 'Index', 'ListView', 'RecordType', 'SharingReason', 'ValidationRule', 'WebLink']);

/** A comparison after that: the other components weren't touched, so it still holds for them. `left` is what's still picked. */
export function dropComponent(c: OrgCompare, f: Pick<ShipFile, 'type' | 'name'>, key: string, left: Picked): OrgCompare {
  if (!c.files) return c;
  const part = (x: ShipFile) => (x.type === f.type && x.name === f.name) || (f.type === 'CustomObject' && !!x.type && OBJECT_PARTS.has(x.type) && !!x.name?.startsWith(`${f.name}.`) && !isPicked(left, x.type, x.name));
  return { ...c, key, files: c.files.filter((x) => !part(x)) };
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export interface ShipRow {
  /** The connection's username. */
  org: string;
  name: string;
  /** Production, or an org that couldn't be checked: it never starts by itself. */
  last: boolean;
  /** Being sent: Salesforce hasn't given an ID yet. */
  sending: boolean;
  id: string | null;
  info: DeployInfo | null;
  details: boolean;
  /** It couldn't be sent. */
  error: unknown;
  /** The core took it for production, so nothing was sent. */
  refused: ProductionOrg | null;
  /** The last look at a running one failed, as when its sign-in ended. It may still run. */
  lost: unknown;
  /** Goes up each time the person asks to stop it. */
  stops: number;
}

export interface ShipRun {
  checkOnly: boolean;
  /** The org that goes alone. Null when only production was chosen. */
  first: string | null;
  rows: ShipRow[];
  /** The person stopped it: nothing else starts by itself. */
  stopped: boolean;
}

const FRESH = { sending: false, id: null, info: null, details: false, error: null, refused: null, lost: null, stops: 0 };

export function newRun(orgs: readonly Org[], checkOnly: boolean, unchecked: ReadonlySet<string>): ShipRun {
  const rows = inOrder(orgs, unchecked).map((o): ShipRow => ({ ...FRESH, org: o.username, name: o.name, last: goesLast(o, unchecked) }));
  return { checkOnly, first: rows.find((r) => !r.last)?.org ?? null, rows, stopped: false };
}

export type ShipState = 'waiting' | 'running' | 'done' | 'failed' | 'stopped' | 'held';

/** `held`: not sent, because the org is production or couldn't be checked. */
export function stateOf(r: ShipRow): ShipState {
  if (r.info && deployFinished(r.info.status)) return r.info.status === 'Succeeded' ? 'done' : r.info.status === 'Canceled' ? 'stopped' : 'failed';
  if (r.sending || r.id) return 'running';
  if (r.refused) return 'held';
  return r.error !== null ? 'failed' : 'waiting';
}

export const patchRow = (run: ShipRun, org: string, patch: Partial<ShipRow> | ((r: ShipRow) => Partial<ShipRow>)): ShipRun => ({ ...run, rows: run.rows.map((r) => (r.org === org ? { ...r, ...(typeof patch === 'function' ? patch(r) : patch) } : r)) });
/** Being sent now. A second try forgets the first; trying the first org again also lifts an earlier stop. */
export const sendingRow = (run: ShipRun, org: string): ShipRun => ({ ...patchRow(run, org, { ...FRESH, sending: true }), stopped: run.stopped && org !== run.first });

/**
 * The core took it for production. It joins the production orgs, except the first
 * org: the others counted on it going first, so nothing else starts.
 */
export const refuseRow = (run: ShipRun, org: string, ask: ProductionOrg): ShipRun => patchRow(run, org, { ...FRESH, refused: ask, last: org !== run.first });

/** Nothing else starts, and what runs is asked to stop. One still being sent stops as soon as it has an ID. */
export const stopRun = (run: ShipRun): ShipRun => ({ ...run, stopped: true, rows: run.rows.map((r) => (stateOf(r) === 'running' ? { ...r, stops: r.stops + 1 } : r)) });

/** The orgs to send to now, without asking. Never production. */
export function mayStart(run: ShipRun): string[] {
  const lead = run.rows.find((r) => r.org === run.first);
  if (run.stopped || !lead || lead.last) return [];
  if (stateOf(lead) === 'waiting') return [lead.org];
  if (stateOf(lead) !== 'done') return [];
  return run.rows.filter((r) => !r.last && stateOf(r) === 'waiting').map((r) => r.org);
}

/** Deployments the person stopped following while they may still run: the ID by username. */
export type LeftRunning = Record<string, string>;
export const leftRunning = (run: ShipRun): LeftRunning => Object.fromEntries(run.rows.filter((r) => stateOf(r) === 'running' && r.id).map((r) => [r.org, r.id!]));
export const leftText = (orgs: readonly Org[], left: LeftRunning): string[] => orgs.flatMap((o) => (left[o.username] ? [`${o.name}: deployment ${left[o.username]} may still be running there`] : []));

export const running = (run: ShipRun) => run.rows.filter((r) => stateOf(r) === 'running');

const names = (rows: readonly ShipRow[]) => rows.map((r) => r.name).join(', ');

/** Whether a production org may be started by hand. `why` is what it waits for; `warn` is what went wrong elsewhere. */
export function productionGate(run: ShipRun, org: string): { open: boolean; why: string | null; warn: string | null } {
  const shut = (why: string) => ({ open: false, why, warn: null });
  const others = run.rows.filter((r) => !r.last && r.org !== org);
  const lead = run.rows.find((r) => r.org === run.first);
  if (lead) {
    const s = stateOf(lead);
    if (s === 'failed' || s === 'stopped' || s === 'held') return shut(`${lead.name} goes first and ${s === 'failed' ? 'failed' : s === 'stopped' ? 'was stopped' : 'didn’t start'}, so production waits.`);
  }
  const left = others.filter((r) => ['waiting', 'running'].includes(stateOf(r)));
  if (left.length) return shut(`Waits for ${names(left)}.`);
  const bad = others.filter((r) => stateOf(r) !== 'done');
  return { open: true, why: null, warn: bad.length ? `It didn’t work in ${names(bad)}. Make sure that has nothing to do with this change before production.` : null };
}

/** Where the whole run is, in a sentence. */
export function runText(run: ShipRun): string {
  const what = run.checkOnly ? 'check' : 'deployment';
  const sand = run.rows.filter((r) => !r.last);
  const prod = run.rows.filter((r) => r.last);
  const now = running(run);
  const stopping = now.filter((r) => r.stops > 0);
  if (stopping.length) return `Stopping ${names(stopping)}.${run.stopped ? ' Nothing else starts.' : ''}`;
  if (now.length) return `${run.checkOnly ? 'Checking in' : 'Deploying to'} ${names(now)}.`;
  const lead = run.rows.find((r) => r.org === run.first);
  if (lead) {
    const s = stateOf(lead);
    const rest = run.rows.length > 1 ? ' Nothing else started.' : '';
    if (s === 'failed') return `The ${what} failed in ${lead.name}.${rest}`;
    if (s === 'stopped') return `The ${what} in ${lead.name} was stopped.${rest}`;
    if (s === 'held') return `Nothing was sent to ${lead.name}.${rest}`;
  }
  const waiting = sand.filter((r) => stateOf(r) === 'waiting');
  if (waiting.length) return run.stopped ? `Stopped. ${names(waiting)} didn’t start.` : 'Starting…';
  const bad = run.rows.filter((r) => ['failed', 'stopped'].includes(stateOf(r)));
  const good = run.rows.filter((r) => stateOf(r) === 'done');
  const toGo = prod.filter((r) => ['waiting', 'held'].includes(stateOf(r)));
  const parts = [good.length ? `${run.checkOnly ? 'Passed in' : 'Deployed to'} ${names(good)}.` : '', bad.length ? `Didn’t work in ${names(bad)}.` : '', toGo.length ? `${names(toGo)} ${toGo.length === 1 ? 'waits' : 'wait'} for you.` : ''];
  return parts.filter(Boolean).join(' ');
}

/** Why it failed, in one line: the first error, in the deploy doctor's words when it knows them. */
export function firstError(info: DeployInfo): string | null {
  if (!deployFinished(info.status) || info.status === 'Succeeded') return null;
  if (info.status === 'Canceled') return 'Stopped. Salesforce kept none of it.';
  const f = info.failures.find((x) => x.problemType !== 'Warning');
  if (f) return `${f.name || f.file}${f.type ? ` (${typeWords(f.type)})` : ''}: ${advise(f)?.why ?? f.problem}`;
  const test = info.testFailures[0];
  if (test) return `${[test.name, test.method].filter(Boolean).join('.')}: ${adviseTest(test)?.why ?? test.message}`;
  if (info.errorMessage) return info.errorMessage;
  const thin = info.coverageWarnings[0];
  if (thin) return `The tests don’t cover enough of the Apex${thin.name ? `, starting with ${thin.name}` : ''}.`;
  return 'Salesforce gave no reason here. Its Deployment Status page may say more.';
}
