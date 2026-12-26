// Sample debug logs and records for the Bug Recorder in the browser preview.

import type { Answer, Row } from './loyalty';
import type { MockLog } from './mock-devtools';

const STEPS: [after: number, more: Partial<MockLog>][] = [
  [1, { operation: '/aura', durationMs: 412, size: 38_000 }],
  [3, { operation: '/services/data/v62.0/sobjects/Opportunity', durationMs: 238, size: 21_000 }],
  [5, { operation: '/aura', status: 'Attempt to de-reference a null object', durationMs: 954, size: 64_000 }],
  [6, { operation: 'QueueableHandler', durationMs: 1210, size: 47_000 }],
];

/** The logs a person's new trace flag has caught by now, newest first. */
export function mockRecorded(flags: readonly { entityId: string; name: string; start: string }[], had: readonly MockLog[]): MockLog[] {
  const know = new Set(had.map((l) => l.id));
  const opened = Date.now() - performance.now();
  return flags
    .filter((f) => Date.parse(f.start) > opened)
    .flatMap((f) =>
      STEPS.flatMap(([after, more], i) => {
        const at = Date.parse(f.start) + after * 1000;
        const id = `07L5j${String(at).slice(-9)}${i}AAA`;
        return at > Date.now() || know.has(id) ? [] : [{ id, userId: f.entityId, user: f.name, operation: '', request: 'Application', application: 'Browser', status: 'Success', durationMs: 100, size: 1000, start: new Date(at).toISOString(), location: 'Monitoring', ...more }];
      }),
    )
    .reverse();
}

/** Null when a query isn't the recorder's. */
export function mockRecorder(queries: readonly string[]): Answer[] | null {
  if (!queries.some((q) => /LastModifiedById = |FROM AsyncApexJob WHERE CreatedById|History WHERE CreatedById/.test(q))) return null;
  const now = new Date().toISOString();
  const old = '2026-11-03T09:00:00.000+0000';
  const deal = '0065j00000Qx8RtAAJ';
  const rows = (q: string): Row[] => {
    const from = / FROM (\w+)/.exec(q)?.[1];
    if (from === 'AsyncApexJob') return [{ Id: '7075j00000Rec1AAA', ApexClass: { Name: 'InvoiceSync' }, JobType: 'Queueable', Status: 'Failed', NumberOfErrors: 1, ExtendedStatus: 'System.CalloutException: Read timed out', CreatedDate: now }];
    if (from === 'RecentlyViewed') return [{ Id: deal, Type: 'Opportunity' }];
    if (from === 'Opportunity') return [{ Id: deal, Name: 'Northwind renewal 2027', CreatedDate: old, LastModifiedDate: now }];
    if (from === 'Task') return [{ Id: '00T5j00000Rec1AAA', Subject: 'Send the contract', CreatedDate: now, LastModifiedDate: now }];
    if (from === 'OpportunityFieldHistory') return [{ OpportunityId: deal, Field: 'StageName', OldValue: 'Negotiation', NewValue: 'Closed Won', CreatedDate: now }, { OpportunityId: deal, Field: 'Amount', OldValue: 52000, NewValue: 48000, CreatedDate: now }];
    return [];
  };
  return queries.map((q) => ({ records: rows(q) }));
}
