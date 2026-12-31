// What a marketing system holds, in one shape: read from Pardot (Account Engagement) or Marketing Cloud Engagement,
// shown on their pages, and planned on the page that moves it to Marketing Cloud Next.

export type AssetSource = 'pardot' | 'engagement';

export type AssetKind =
  | 'form-handler'
  | 'form'
  | 'landing-page'
  | 'email-template'
  | 'email-sent'
  | 'layout'
  | 'dynamic-content'
  | 'file'
  | 'redirect'
  | 'list'
  | 'program'
  | 'automation-rule'
  | 'segmentation-rule'
  | 'scoring'
  | 'campaign'
  | 'field'
  | 'journey'
  | 'automation'
  | 'query'
  | 'script'
  | 'import'
  | 'data-extension'
  | 'content-block'
  | 'cloud-page'
  | 'send-definition'
  | 'message'
  | 'filter'
  | 'extract'
  | 'sender';

export interface Asset {
  source: AssetSource;
  kind: AssetKind;
  /** Its ID there. The name when the file it came from has no IDs. */
  id: string;
  name: string;
  folder?: string;
  campaign?: string;
  createdAt?: string;
  updatedAt?: string;
  /** The names of who made it and who changed it last. */
  createdBy?: string;
  updatedBy?: string;
  /** A list that fills itself from rules. */
  dynamic?: boolean;
  /** A file's, in bytes. */
  size?: number;
  /** Running, paused, archived… in the source's own word. */
  state?: string;
  /** What shows whether it's used, by name: views, submissions, members, sends, clicks. Null when it couldn't be read. */
  usage?: Record<string, number | null>;
  /** The numbers in `usage` are the least it is: counting stopped early. */
  atLeast?: boolean;
  lastUsedAt?: string;
  /** When it was read, for something the newest reading didn't have. */
  readAt?: string;
  /** The keys of what it needs: a form's layout, a query's data extension. */
  uses?: string[];
  /** What rebuilding it takes: a form's fields, an email's HTML, a query's SQL. */
  detail?: AssetDetail;
}

export interface AssetField {
  /** Its ID there, to read more about it. */
  id?: string;
  /** The name the page sends, like `input_3`. */
  name: string;
  label?: string;
  /** The field it's stored in there, and in Salesforce when that's known. */
  storedIn?: string;
  crmField?: string;
  type?: string;
  required?: boolean;
  hidden?: boolean;
  value?: string;
  /** What can be picked. Empty: there are choices that weren't read. */
  options?: string[];
}

export interface AssetDetail {
  fields?: AssetField[];
  /** What happens after, in the source's own words: "Add to list Newsletter". */
  actions?: string[];
  subject?: string;
  html?: string;
  text?: string;
  sql?: string;
  url?: string;
  /** The other addresses it answers at: next to a short one, Pardot keeps the long one working. */
  also?: string[];
  /** Anything else worth showing, as label and value. */
  more?: [label: string, value: string][];
}

/** Says the day something was read, when the newest reading didn't have it. */
export const dated = <T extends { why: string }>(a: Asset | undefined, x: T): T => (a?.readAt ? { ...x, why: `Last read on ${a.readAt.slice(0, 10)}. ${x.why}` } : x);

export const assetKey = (a: Pick<Asset, 'source' | 'kind' | 'id'>): string => `${a.source}:${a.kind}:${a.id}`;
