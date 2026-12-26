// The Event Monitor: which channels an org has, and what an event says.

import { str, type Row } from './loyalty';

export interface ChannelInfo {
  path: string;
  name: string;
  kind: 'Platform events' | 'Change events' | 'Custom channels' | 'From Salesforce';
}
export interface Got {
  /** Counts up as they come. */
  n: number;
  at: number;
  channel: string;
  data: { schema?: string; payload?: Row; event?: { replayId?: number; EventUuid?: string } };
}
/** What the core sends (src-tauri/src/events.rs). */
export type EventMessage =
  | { type: 'event'; channel: string; data: Got['data'] }
  | { type: 'live' }
  | { type: 'again' }
  | { type: 'refused'; channel: string; message: string }
  | { type: 'ended'; error: unknown };

export const CUSTOM_CHANNELS = 'SELECT DeveloperName, NamespacePrefix, ChannelType FROM PlatformEventChannel';
/** Salesforce's own events that need no extra license, when the org has them. */
const STANDARD = ['BatchApexErrorEvent', 'FlowExecutionErrorEvent', 'PlatformStatusAlertEvent', 'AsyncOperationEvent', 'AppointmentSchedulingEvent', 'AssetTokenEvent', 'ConsentEvent', 'OrderSummaryCreatedEvent', 'ProcessExceptionEvent', 'RemoteKeyCalloutEvent', 'UserCreatedEvent'];

export function channelsOf(objects: readonly string[], custom: readonly Row[]): ChannelInfo[] {
  const has = (list: ChannelInfo[]) => list.sort((a, b) => a.name.localeCompare(b.name));
  return [
    ...has(objects.filter((o) => /__e$/i.test(o)).map((name) => ({ path: `/event/${name}`, name, kind: 'Platform events' }))),
    ...(objects.some((o) => /ChangeEvent$/.test(o)) ? [{ path: '/data/ChangeEvents', name: 'Every change event', kind: 'Change events' as const }] : []),
    ...has(objects.filter((o) => /ChangeEvent$/.test(o)).map((name) => ({ path: `/data/${name}`, name, kind: 'Change events' }))),
    ...has(
      custom.map((r) => {
        const ns = str(r, 'NamespacePrefix');
        const name = `${ns && `${ns}__`}${str(r, 'DeveloperName')}__chn`;
        return { path: `/${str(r, 'ChannelType') === 'data' ? 'data' : 'event'}/${name}`, name, kind: 'Custom channels' };
      }),
    ),
    ...has(objects.filter((o) => STANDARD.includes(o)).map((name) => ({ path: `/event/${name}`, name, kind: 'From Salesforce' }))),
  ];
}

/** A typed channel: "Order__e" alone is enough. */
export function readChannel(text: string): string | null {
  const v = text.trim().replace(/^\/+/, '');
  const path = v.includes('/') ? `/${v}` : `/${/ChangeEvents?$/.test(v) ? 'data' : 'event'}/${v}`;
  return /^\/(event|data)\/[A-Za-z]\w{0,119}$/.test(path) ? path : null;
}

const CHANGES: Record<string, string> = { CREATE: 'created', UPDATE: 'updated', DELETE: 'deleted', UNDELETE: 'restored' };
/** The line an event gets in the list. */
export function headline(e: Got): { title: string; about: string } {
  const p = e.data.payload ?? {};
  const h = p.ChangeEventHeader as Row | undefined;
  if (h) {
    const ids = Array.isArray(h.recordIds) ? h.recordIds.length : 0;
    const type = String(h.changeType ?? '');
    const fields = Array.isArray(h.changedFields) ? (h.changedFields as string[]) : [];
    return { title: `${String(h.entityName ?? 'Record')} ${CHANGES[type.replace(/^GAP_/, '')] ?? 'changed'}${ids > 1 ? `, ${ids} records` : ''}`, about: /^GAP_/.test(type) ? 'Salesforce left out what changed' : fields.join(', ') };
  }
  const about = Object.entries(p)
    .filter(([k, v]) => k !== 'CreatedDate' && k !== 'CreatedById' && v !== null && typeof v !== 'object')
    .map(([k, v]) => `${k.replace(/__c$/, '')}: ${String(v)}`)
    .join(', ');
  return { title: e.channel.split('/').pop() ?? '', about };
}
/** When it happened, by Salesforce's clock. */
export function happened(e: Got): number {
  const p = e.data.payload ?? {};
  const commit = (p.ChangeEventHeader as Row | undefined)?.commitTimestamp;
  return typeof commit === 'number' ? commit : Date.parse(str(p, 'CreatedDate')) || e.at;
}
export function matches(e: Got, words: string): boolean {
  const text = `${e.channel} ${JSON.stringify(e.data)}`.toLowerCase();
  return words.toLowerCase().split(/\s+/).every((w) => text.includes(w));
}
