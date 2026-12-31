// What happened to someone's consent: each change the org's consent service recorded, from its audit trail in Data Cloud.
// Tried on two sandboxes: imports, flows and changes by hand all leave a row there. It starts when the trail was switched on.

import { sqlWhere, type Who } from './consent';
import { readLakes } from './consent-move';
import { str, type Row } from './loyalty';

const COLUMNS = { value: 'ContactPointValue__c', sub: 'CommunicationSubscriptionChannelTypeId__c', status: 'ConsentStatus__c', asked: 'PassedConsentStatus__c', how: 'ConsentCapturedSourceType__c', by: 'ConsentCapturedSourceName__c', at: 'TimeStamp__c' };
export type Change = Record<keyof typeof COLUMNS, string>;

/** The trail's lake objects, from `ssot/metadata?entityType=DataLakeObject`. The end of the name differs in every org. */
export const trailsOf = (metadata: unknown): string[] =>
  readLakes(metadata).filter((o) => o.name.startsWith('ConsentAuditTrailV2_') && Object.values(COLUMNS).every((c) => o.fields.some((f) => f.name === c))).map((o) => o.name);

export const MOST_CHANGES = 100;
/** Null when there's no address or number to look for: the trail has no person in it. */
export function historySql(who: Who, trails: readonly string[]): string | null {
  const by = sqlWhere({ ...who, ids: [] }, '', [`"${COLUMNS.value}"`], [`"${COLUMNS.value}"`]);
  if (!by || !trails.length) return null;
  const columns = Object.entries(COLUMNS).map(([as, c]) => `"${c}" AS "${as}"`).join(', ');
  return `SELECT * FROM (${trails.map((x) => `SELECT ${columns} FROM "${x.replaceAll('"', '')}" WHERE ${by}`).join(' UNION ALL ')}) x ORDER BY "at" DESC LIMIT ${MOST_CHANGES}`;
}
export const readChanges = (rows: readonly Row[]): Change[] => rows.map((r) => Object.fromEntries(Object.keys(COLUMNS).map((k) => [k, str(r, k)])) as Change);

/** Where a change came from, in words. What isn't known stays as Salesforce writes it. */
export const howWords = (c: Pick<Change, 'how' | 'by'>): string => {
  const how = /^flow action$/i.test(c.how) ? 'A flow' : /^manual update$/i.test(c.how) ? 'By hand' : c.how || 'Not said';
  return c.by ? `${how}: ${c.by}` : how;
};
