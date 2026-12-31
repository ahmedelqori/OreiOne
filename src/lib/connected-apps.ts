// The Connected Apps page: the apps that can get into an org, who signed in with each,
// and what to look at. A sign-in's own value is asked for only at the moment it's revoked.

import { str, type Row } from './loyalty';
import { parseSfTime } from './orginfo';

/** Every field the org has: they differ between versions. */
export const APPS = 'SELECT FIELDS(STANDARD) FROM ConnectedApplication';
export const SIGN_INS = 'SELECT Id, AppName, UserId, User.Name, User.Username, User.IsActive, LastUsedDate, CreatedDate, UseCount FROM OauthToken';
export const ACCESS = "SELECT Id, ParentId, SetupEntityId, Parent.Label, Parent.IsOwnedByProfile, Parent.Profile.Name FROM SetupEntityAccess WHERE SetupEntityType = 'ConnectedApplication'";
/** Salesforce gives no more sign-ins than this to one query. */
export const SIGN_INS_MAX = 2500;
export const UNUSED_DAYS = 90;

export interface SignIn {
  id: string;
  app: string;
  userId: string;
  user: string;
  username: string;
  /** False when the person is switched off. */
  active: boolean;
  /** Empty when it was never used. */
  used: string;
  made: string;
  count: number;
}
export interface Holder {
  /** The SetupEntityAccess. */
  id: string;
  parent: string;
  name: string;
  profile: boolean;
}
export interface App {
  key: string;
  /** The ConnectedApplication, or empty: the org only knows it from its sign-ins. */
  id: string;
  name: string;
  /** Anybody can use it, only people an admin approved, or not known. */
  open: boolean | null;
  changed: string;
  signIns: SignIn[];
  access: Holder[];
}

const newest = (list: readonly string[]) => list.reduce((a, b) => (b > a ? b : a), '');
export const lastUse = (a: App) => newest(a.signIns.map((s) => s.used));
/** Not used for a while. A new one that wasn't used yet counts from the day it was made. */
export const unused = (s: SignIn, now: number) => now - (parseSfTime(s.used || s.made) ?? now) > UNUSED_DAYS * 86_400_000;

export function readApps(apps: readonly Row[], signIns: readonly Row[], access: readonly Row[]): App[] {
  const list = apps.map((r): App => ({ key: str(r, 'Id'), id: str(r, 'Id'), name: str(r, 'Name'), open: typeof r.OptionsAllowAdminApprovedUsersOnly === 'boolean' ? !r.OptionsAllowAdminApprovedUsersOnly : null, changed: str(r, 'LastModifiedDate'), signIns: [], access: [] }));
  // A sign-in names its app and has no ID of it. shortcut: two apps of one name share their sign-ins under the first, until Salesforce links them.
  const byName = new Map<string, App>();
  for (const a of list) if (!byName.has(a.name)) byName.set(a.name, a);
  for (const r of signIns) {
    const name = str(r, 'AppName') || 'No name';
    let a = byName.get(name);
    if (!a) {
      a = { key: `name:${name}`, id: '', name, open: null, changed: '', signIns: [], access: [] };
      byName.set(name, a);
      list.push(a);
    }
    const user = r.User as Row | null;
    a.signIns.push({ id: str(r, 'Id'), app: name, userId: str(r, 'UserId'), user: str(r, 'User.Name') || str(r, 'UserId'), username: str(r, 'User.Username'), active: user?.IsActive !== false, used: str(r, 'LastUsedDate'), made: str(r, 'CreatedDate'), count: Number(r.UseCount) || 0 });
  }
  const byId = new Map(list.map((a) => [a.id, a]));
  for (const r of access) {
    const profile = str(r, 'Parent.IsOwnedByProfile') === 'true' || !!str(r, 'Parent.Profile.Name');
    byId.get(str(r, 'SetupEntityId'))?.access.push({ id: str(r, 'Id'), parent: str(r, 'ParentId'), name: (profile && str(r, 'Parent.Profile.Name')) || str(r, 'Parent.Label') || str(r, 'ParentId'), profile });
  }
  for (const a of list) {
    a.signIns.sort((x, y) => (y.used || y.made).localeCompare(x.used || x.made));
    a.access.sort((x, y) => x.name.localeCompare(y.name));
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

export interface Finding {
  what: string;
  why: string;
}
/** What to look at in an app. */
export function look(a: App, now: number): Finding[] {
  const n = (k: number, one: string, many: string) => `${k.toLocaleString()} ${k === 1 ? one : many}`;
  const out: Finding[] = [];
  const left = a.signIns.filter((s) => !s.active).length;
  const old = a.signIns.filter((s) => unused(s, now)).length;
  if (left) out.push({ what: `${n(left, 'sign-in belongs', 'sign-ins belong')} to people who are switched off`, why: 'They stopped working when the person was switched off, and work again if the person comes back.' });
  if (old) out.push({ what: `${n(old, 'sign-in wasn’t', 'sign-ins weren’t')} used for ${UNUSED_DAYS} days`, why: 'It may still open the org for whoever has it.' });
  if (a.open) out.push({ what: 'Anybody in the org can use it', why: 'Each person can give it the same access to data they have themselves.' });
  if (a.id && a.open === false && !a.access.length) out.push({ what: 'Nobody is approved to use it', why: 'It takes only approved people, and no profile or permission set gives it.' });
  return out;
}
