// Moving a lot of consent inside the org. A data transform works out which answers still have to go, each time it runs.
// A data model object of its own holds them. A flow that Data Cloud starts records each one with Create Consent.
// Every request here was tried on a sandbox: docs/claude/data-cloud-writes.md says what Salesforce takes and refuses.

import { CONSENT, consentRequest, movesTable, TO_MOVE, type LakeSource, type Target } from './consent-move';
import { get, str, type Row } from './loyalty';
import { errorText } from './types';

const lit = (v: string) => `'${v.replaceAll("'", "''")}'`;
const q = (name: string) => `"${name.replaceAll('"', '')}"`;
const listOf = (json: unknown, key: string): Row[] => {
  const x = get(json as Row, key);
  return Array.isArray(x) ? (x as Row[]) : [];
};

// ---------------------------------------------------------------- names

export interface Names {
  /** Of the transform and the flow. The objects' names come from it. */
  base: string;
  label: string;
  lake: string;
  model: string;
}
/** A chain for each subscription, so that two never share a flow. The end of the ID tells names apart that start alike. Data Cloud takes 40 characters. */
export function namesOf(t: Target): Names {
  const word = t.subscription.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+/, '').slice(0, 20).replace(/_+$/, '');
  const base = ['Consent_Move', word, t.id.slice(11, 15)].filter(Boolean).join('_');
  return { base, label: `Consent move ${t.subscription}`.slice(0, 80), lake: `${base}__dll`, model: `${base}__dlm` };
}
const EMAIL = 'EmailAddress__c';
const STATUS = 'ConsentStatus__c';
const AT = 'OriginalConsentDate__c';
const FIELDS = [
  { name: EMAIL, label: 'Email address', type: 'Text' },
  { name: STATUS, label: 'Consent status', type: 'Text' },
  { name: AT, label: 'Original consent date', type: 'DateTime' },
];

// ---------------------------------------------------------------- the transform

/** A lake object behind the consent object, with its own names for the consent object's fields. */
export interface Feed {
  lake: string;
  columns: Record<string, string>;
}
export const FEEDS = `ssot/data-model-object-mappings?dataspace=default&dmoDeveloperName=${CONSENT}`;
export const readFeeds = (json: unknown): Feed[] =>
  listOf(json, 'objectSourceTargetMaps').map((m) => ({ lake: str(m, 'sourceEntityDeveloperName'), columns: Object.fromEntries(listOf(m, 'fieldMappings').map((f) => [str(f, 'targetFieldDeveloperName'), str(f, 'sourceFieldDeveloperName')])) }));

const READ = ['ContactPointValueText', 'ConsentStatus', 'ConsentCapturedDateTime', 'DataSourceObjectId', 'CommunicationSubscriptionChannelTypeId'].map((f) => `ssot__${f}__c`);
/** The consent object put together from its lake objects: a transform can't read a model object next to a lake object. */
const feedsSql = (feeds: readonly Feed[]) =>
  `(${feeds.map((f) => `SELECT ${READ.map((c) => `${f.columns[c] ? q(f.columns[c]) : c.includes('DateTime') ? 'CAST(NULL AS TIMESTAMPTZ)' : "''"} AS ${c}`).join(', ')} FROM ${q(f.lake)}`).join(' UNION ALL ')}) feeds`;

/** The answers that still have to go, by the same rule as the page, worked out again each time it runs. `only`: a few addresses, to try it with. */
export const transformSql = (s: LakeSource, t: Target, orgId: string, feeds: readonly Feed[], only: readonly string[] = []) =>
  `${movesTable(s, t, orgId, feeds.length ? feedsSql(feeds) : null)} SELECT address AS ${q(EMAIL)}, CASE WHEN said = 'out' THEN 'OptOut' ELSE 'OptIn' END AS ${q(STATUS)}, given_at AS ${q(AT)} FROM moves WHERE state IN (${TO_MOVE.map(lit).join(', ')})${only.length ? ` AND address IN (${only.map(lit).join(', ')})` : ''}`;

/** The addresses a transform is held to. None: it's for everybody. */
export const triedIn = (sql: string): string[] => [...(/ AND address IN \(((?:'(?:[^']|'')*'(?:, )?)+)\)$/.exec(sql.trim())?.[1] ?? '').matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1]!.replaceAll("''", "'"));
/** Where a few addresses stand now, by the same rule. */
export const standSql = (s: LakeSource, t: Target, orgId: string, only: readonly string[]) => `${movesTable(s, t, orgId)} SELECT address, said, state FROM moves WHERE address IN (${only.map(lit).join(', ')}) ORDER BY address`;

/** The body of `POST ssot/data-transforms`: it makes its own lake object. `DCSQL` and `dataLakeObject` are written exactly so: another spelling is refused. */
export const transformBody = (n: Names, sql: string) => ({
  name: n.base,
  label: n.label,
  description: 'One row for each address whose consent still has to go to Marketing Cloud Next. A flow records it. Made with OreiOne.',
  type: 'Batch',
  dataSpaceName: 'default',
  definition: {
    type: 'DCSQL',
    version: '1.0',
    manifest: { nodes: { answers: { name: 'answers', relation_name: n.lake, config: { materialized: 'table', writeMode: 'Overwrite' }, compiled_code: sql } } },
    outputDataObjects: [{ category: 'Profile', fields: FIELDS.map((f) => ({ isPrimaryKey: f.name === EMAIL, ...f })), label: n.label, name: n.lake, type: 'dataLakeObject' }],
  },
});

/** Data Cloud's texts come written for a web page: &#39; and the like. */
export const plainText = (s: string) => s.replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
/** What Salesforce has against a transform, asked with `POST ssot/data-transforms-validation`. Nothing is made by asking. */
export const transformTroubles = (raw: unknown): string[] =>
  listOf(raw, 'issues').filter((x) => !/warn|info/i.test(str(x, 'errorSeverity'))).map((x) => plainText(str(x, 'errorMessage')) || str(x, 'errorCode') || 'It didn’t say why.');

// ---------------------------------------------------------------- the object the flow listens to

export const modelBody = (n: Names) => ({
  name: n.base,
  label: n.label,
  description: 'Consent on its way to Marketing Cloud Next. Not the consent a send reads. Made with OreiOne.',
  dataSpaceName: 'default',
  category: 'Profile',
  fields: FIELDS.map((f) => ({ name: f.name.replace(/__c$/, ''), label: f.label, isPrimaryKey: f.name === EMAIL, isDynamicLookup: false, dataType: f.type })),
});
export const mappingBody = (n: Names) => ({
  sourceEntityDeveloperName: n.lake,
  targetEntityDeveloperName: n.model,
  fieldMapping: FIELDS.map((f) => ({ sourceFieldDeveloperName: f.name, targetFieldDeveloperName: f.name })),
});

// ---------------------------------------------------------------- the flow

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** The flow, always a draft: opt-outs first, then opt-ins, and nothing for any other status. */
export function flowXml(n: Names, t: Target): string {
  const action = (name: string, label: string, status: 'OptOut' | 'OptIn') => `    <actionCalls>
        <name>${name}</name>
        <label>${label}</label>
        <locationX>0</locationX>
        <locationY>0</locationY>
        <actionName>createConsent</actionName>
        <actionType>createConsent</actionType>
        <flowTransactionModel>CurrentTransaction</flowTransactionModel>
        <inputParameters>
            <name>consentRequest</name>
            <value>
                <apexValue>${esc(consentRequest(t, status, { address: `{!$Record.${EMAIL}}`, flow: n.base, label: n.label, trigger: 'DataCloudDataChange' }))}</apexValue>
            </value>
        </inputParameters>
    </actionCalls>`;
  const rule = (name: string, label: string, status: string, to: string) => `        <rules>
            <name>${name}</name>
            <conditionLogic>and</conditionLogic>
            <conditions>
                <leftValueReference>$Record.${STATUS}</leftValueReference>
                <operator>EqualTo</operator>
                <rightValue>
                    <stringValue>${status}</stringValue>
                </rightValue>
            </conditions>
            <connector>
                <targetReference>${to}</targetReference>
            </connector>
            <label>${label}</label>
        </rules>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Flow xmlns="http://soap.sforce.com/2006/04/metadata">
${action('Record_opt_out', 'Record opt-out', 'OptOut')}
${action('Record_opt_in', 'Record opt-in', 'OptIn')}
    <apiVersion>66.0</apiVersion>
    <decisions>
        <name>Which_answer</name>
        <label>Which answer?</label>
        <locationX>0</locationX>
        <locationY>0</locationY>
        <defaultConnectorLabel>Anything else</defaultConnectorLabel>
${rule('Opted_out', 'Opted out', 'OptOut', 'Record_opt_out')}
${rule('Opted_in', 'Opted in', 'OptIn', 'Record_opt_in')}
    </decisions>
    <environments>Default</environments>
    <interviewLabel>${esc(n.label)} {!$Flow.CurrentDateTime}</interviewLabel>
    <label>${esc(n.label)}</label>
    <processMetadataValues>
        <name>BuilderType</name>
        <value>
            <stringValue>LightningFlowBuilder</stringValue>
        </value>
    </processMetadataValues>
    <processMetadataValues>
        <name>CanvasMode</name>
        <value>
            <stringValue>AUTO_LAYOUT_CANVAS</stringValue>
        </value>
    </processMetadataValues>
    <processType>AutoLaunchedFlow</processType>
    <start>
        <locationX>0</locationX>
        <locationY>0</locationY>
        <connector>
            <targetReference>Which_answer</targetReference>
        </connector>
        <object>${n.model}</object>
        <recordTriggerType>CreateAndUpdate</recordTriggerType>
        <triggerType>DataCloudDataChange</triggerType>
    </start>
    <status>Draft</status>
</Flow>
`;
}
/** Active flows that Data Cloud starts. One that listens to the consent object runs for every address that's moved. */
export const LISTENERS = "SELECT ApiName, Label, TriggerObjectOrEventLabel FROM FlowDefinitionView WHERE IsActive = true AND TriggerType = 'DataCloudDataChange'";
export const readListeners = (rows: readonly Row[]): string[] => rows.filter((r) => /^communication subscription consent$/i.test(str(r, 'TriggerObjectOrEventLabel'))).map((r) => str(r, 'Label') || str(r, 'ApiName'));

// ---------------------------------------------------------------- what's there

export interface Built {
  transform: { status: string; /** How its last run stands. Empty before the first one. */ run: string; at: string; /** Addresses its last run handed over; null when that isn't known. */ handed: number | null; sql: string } | null;
  /** The lake object the transform makes. It can stay behind when the transform is gone. */
  lake: boolean;
  model: boolean;
  /** The mapping's status, ACTIVE when it's ready. */
  mapping: string | null;
  /** `broken`: Salesforce took its newest version, but can't use it. */
  flow: { definition: string; latest: string; active: boolean; broken: boolean } | null;
}
export const PARTS = ['transform', 'model', 'mapping', 'flow'] as const;
export type Part = (typeof PARTS)[number];
/** Every part is there and ready, the flow as a draft at least. */
export const isBuilt = (b: Built) => b.transform?.status === 'ACTIVE' && b.model && b.mapping === 'ACTIVE' && !!b.flow;
export const isRunning = (b: Built | undefined) => /^(PENDING|IN_PROGRESS|RUNNING)$/.test(b?.transform?.run ?? '');
/** The transform does what this page would write now. Data Cloud keeps the text as it was sent. */
export const sameSql = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

type Get = (path: string) => Promise<unknown>;
type Soql = (soql: string) => Promise<Row[]>;

const named = (e: unknown) => (e as { name?: string } | null)?.name ?? '';
const orNull = <T,>(p: Promise<T>, absent = /^(ITEM_)?NOT_FOUND$/): Promise<T | null> => p.catch((e: unknown) => (absent.test(named(e)) ? null : Promise.reject(e)));

/** Reads all of it. What isn't there is null; what can't be read throws, because each step rests on the one before. */
export async function readBuilt(read: Get, flows: Soql, n: Names): Promise<Built> {
  const [transform, past, lake, model, mapping, flow] = await Promise.all([
    orNull(read(`ssot/data-transforms/${n.base}`)),
    read(`ssot/data-transforms/${n.base}/run-history?limit=1&offset=0`).catch(() => null),
    // For a lake object that isn't there Data Cloud answers that the name is wrong.
    orNull(read(`ssot/data-lake-objects/${n.lake}`), /^(INVALID_INPUT|(ITEM_)?NOT_FOUND)$/),
    orNull(read(`ssot/data-model-objects/${n.model}`)),
    orNull(read(`ssot/data-model-object-mappings?dataspace=default&dmoDeveloperName=${n.model}`)),
    flows(`SELECT Id, ActiveVersionId, LatestVersionId, LatestVersion.Status FROM FlowDefinition WHERE DeveloperName = ${lit(n.base)}`),
  ]);
  const t = transform as Row | null;
  const rows = get(listOf(listOf(past, 'histories')[0], 'outputStatus')[0], 'totalRows');
  const map = listOf(mapping, 'objectSourceTargetMaps').find((m) => str(m, 'sourceEntityDeveloperName') === n.lake);
  return {
    transform: t && { status: str(t, 'status').toUpperCase(), run: str(t, 'lastRunStatus').replace(/^NONE$/, ''), at: str(t, 'lastRunDate'), handed: typeof rows === 'number' ? rows : null, sql: plainText(str(t, 'definition.manifest.nodes.answers.compiled_code')) },
    lake: lake !== null,
    model: model !== null,
    mapping: map ? str(map, 'status') : null,
    flow: flow[0] ? { definition: str(flow[0], 'Id'), latest: str(flow[0], 'LatestVersionId'), active: !!str(flow[0], 'ActiveVersionId'), broken: str(flow[0], 'LatestVersion.Status') === 'InvalidDraft' } : null,
  };
}

// ---------------------------------------------------------------- taking it away

/** Something of the chain is there. */
export const isThere = (b: Built) => !!(b.transform || b.lake || b.model || b.flow);

/** Takes the parts away in the one order Salesforce allows: the flow holds the model object, the transform its lake object. The mapping goes with
 *  the model object. What a send reads is kept elsewhere, so nobody's consent changes. `pause` waits between two tries. */
export async function takeAway(send: (method: 'PATCH' | 'DELETE', path: string, body?: unknown) => Promise<unknown>, flows: Soql, n: Names, b: Built, at: (p: Part) => void, pause: () => Promise<unknown>): Promise<void> {
  const gone = (path: string, absent?: RegExp) => orNull(send('DELETE', path), absent);
  if (b.flow) {
    at('flow');
    if (b.flow.active) await send('PATCH', `tooling/sobjects/FlowDefinition/${b.flow.definition}`, { Metadata: { activeVersionNumber: 0 } });
    for (const v of await flows(`SELECT Id FROM Flow WHERE Definition.DeveloperName = ${lit(n.base)}`)) await send('DELETE', `tooling/sobjects/Flow/${str(v, 'Id')}`);
  }
  if (b.model) {
    at('model');
    await gone(`ssot/data-model-objects/${n.model}`);
  }
  if (!b.transform && !b.lake) return;
  at('transform');
  if (b.transform) await gone(`ssot/data-transforms/${n.base}`);
  if (!b.lake) return;
  // Data Cloud held on to the lake object for up to two and a half minutes after the rest was gone. A refusal changed nothing.
  for (let i = 0; ; i++) {
    try {
      await gone(`ssot/data-lake-objects/${n.lake}`, /^(INVALID_INPUT|(ITEM_)?NOT_FOUND)$/);
      return;
    } catch (e) {
      if (i > 29 || !/referenced/i.test(errorText(e))) throw e;
      await pause();
    }
  }
}
