// Time Machine: what changed in an org since a day, who did it, and where an
// earlier version can come from. Salesforce keeps no old versions itself, only
// who changed a component last and six months of Setup's history.

import { get, str, type Row } from './loyalty';
import type { PastBackup } from './backup';

/** What's looked at, the most changed first. Each is one request. */
export const TYPES = [
  'ApexClass', 'ApexTrigger', 'Flow', 'LightningComponentBundle', 'CustomField', 'CustomObject', 'ValidationRule', 'Layout', 'FlexiPage', 'PermissionSet',
  'PermissionSetGroup', 'Profile', 'CustomLabels', 'CustomMetadata', 'RecordType', 'AuraDefinitionBundle', 'ApexPage', 'QuickAction', 'CustomApplication', 'CustomTab',
  'NamedCredential', 'RemoteSiteSetting', 'StaticResource', 'Workflow', 'SharingRules', 'Queue', 'Group', 'Role',
] as const;
/** Read, but not put back: Salesforce only sends part of a profile. */
export const canGoBack = (type: string) => type !== 'Profile';
/** Setup's history goes back this far. */
export const AUDIT_DAYS = 180;
export const AUDIT_MAX = 2000;

export const auditQuery = (since: Date) => `SELECT Id, CreatedDate, CreatedBy.Name, Section, Display FROM SetupAuditTrail WHERE CreatedDate >= ${since.toISOString()} ORDER BY CreatedDate DESC LIMIT ${AUDIT_MAX}`;

export interface Change {
  key: string;
  at: string;
  by: string;
  /** A component's type, or '' for something done in Setup. */
  type: string;
  /** Its name, or what Setup says was done. */
  text: string;
  section: string;
}
export interface Member {
  name: string;
  modified?: string | null;
  modifiedBy?: string | null;
}

export const componentChanges = (type: string, members: readonly Member[], since: Date): Change[] =>
  members.flatMap((m) => (m.modified && Date.parse(m.modified) >= since.getTime() ? [{ key: `${type}:${m.name}`, at: m.modified, by: m.modifiedBy ?? '', type, text: m.name, section: '' }] : []));

export const setupChanges = (rows: readonly Row[]): Change[] => rows.map((r) => ({ key: str(r, 'Id'), at: str(r, 'CreatedDate'), by: get(r, 'CreatedBy.Name') ? str(r, 'CreatedBy.Name') : 'Salesforce', type: '', text: str(r, 'Display'), section: str(r, 'Section') }));

export interface Filter {
  show: 'all' | 'components' | 'setup';
  by: string;
  search: string;
}
export function filterChanges(all: readonly Change[], f: Filter): Change[] {
  const needle = f.search.trim().toLowerCase();
  return all
    .filter((c) => (f.show === 'all' || (f.show === 'components') === !!c.type) && (!f.by || c.by === f.by) && `${c.type} ${c.text} ${c.section}`.toLowerCase().includes(needle))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
/** Newest day first, each with its changes. */
export function byDay(all: readonly Change[]): { day: string; changes: Change[] }[] {
  const days = new Map<string, Change[]>();
  for (const c of all) {
    const day = new Date(c.at).toDateString();
    days.set(day, [...(days.get(day) ?? []), c]);
  }
  return [...days].map(([day, changes]) => ({ day, changes }));
}
export function people(all: readonly Change[]): string[] {
  const n = new Map<string, number>();
  for (const c of all) if (c.by) n.set(c.by, (n.get(c.by) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

/** What an empty list means. One that couldn't be read in full isn't proof nothing changed. */
export const noneText = (org: string, total: number, unread: boolean) =>
  total ? 'No changes match.' : unread ? 'No changes in what could be read. That isn’t all of it: see above.' : `Nothing changed in ${org} since then.`;

/** The newest backups with metadata from before a time, of this org. */
export const backupsBefore = (all: readonly PastBackup[], username: string, at: Date): PastBackup[] =>
  all.filter((b) => b.username === username && b.metadata && Date.parse(b.started) <= at.getTime()).sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
