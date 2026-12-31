// What people said about the data of a move, kept in its file: which data graph messages use, which Salesforce field
// holds the same value, what becomes of prospects nobody has as a lead, and what was made in which org.

export type ProspectsTo = 'lead' | 'prospect' | 'leave';
export const PROSPECTS_TO: Record<ProspectsTo, string> = { lead: 'Make them leads', prospect: 'Keep them as Prospect records', leave: 'Leave them behind' };

export interface MadeThing {
  kind: 'fields' | 'graph' | 'segment';
  org: string;
  orgId: string;
  name: string;
  what: string;
  at: string;
  /** It was sent, and nobody saw it arrive yet. */
  unsure?: boolean;
  /** Somebody saw its rows. */
  full?: boolean;
}
export interface MoveData {
  /** The data graph messages use, by org: the default can't be read. */
  graphs: Record<string, { name: string; at: string }>;
  /** Salesforce fields that hold what a need asks for, chosen by a person. Empty: none does. By the need's key. */
  fields: Record<string, { crm: { object: string; field: string }[]; at: string }>;
  prospects?: { how: ProspectsTo; at: string };
  /** Whether the old activity is wanted, and since when its connector runs. */
  history?: { want: boolean; since: string; at: string };
  /** By its own ID. */
  made: Record<string, MadeThing>;
}
export const NO_DATA: MoveData = { graphs: {}, fields: {}, made: {} };
export const dataOf = (m: { data?: MoveData }): MoveData => m.data ?? NO_DATA;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const each = <T>(v: unknown, read: (x: Obj) => T | null): Record<string, T> => (isObj(v) ? Object.fromEntries(Object.entries(v).flatMap(([k, x]) => { const r = isObj(x) ? read(x) : null; return r ? [[k, r]] : []; })) : {});

export function readData(v: unknown): MoveData | undefined {
  if (!isObj(v)) return undefined;
  const how = isObj(v.prospects) ? str(v.prospects.how) : '';
  return {
    graphs: each(v.graphs, (x) => (str(x.name) ? { name: str(x.name), at: str(x.at) } : null)),
    fields: each(v.fields, (x) => ({ crm: (Array.isArray(x.crm) ? x.crm : []).filter(isObj).map((c) => ({ object: str(c.object), field: str(c.field) })).filter((c) => c.object && c.field), at: str(x.at) })),
    ...(how in PROSPECTS_TO && isObj(v.prospects) ? { prospects: { how: how as ProspectsTo, at: str(v.prospects.at) } } : {}),
    ...(isObj(v.history) ? { history: { want: v.history.want === true, since: str(v.history.since), at: str(v.history.at) } } : {}),
    made: each(v.made, (x) => (x.kind === 'fields' || x.kind === 'graph' || x.kind === 'segment' ? { kind: x.kind, org: str(x.org), orgId: str(x.orgId), name: str(x.name), what: str(x.what), at: str(x.at), ...(x.unsure === true ? { unsure: true } : {}), ...(x.full === true ? { full: true } : {}) } : null)),
  };
}
