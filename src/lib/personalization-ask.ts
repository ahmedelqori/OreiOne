// Asks Salesforce Personalization what a point answers for one person: what's sent, what comes back in plain
// words, and which decision it was. The person's ID is only in the request: nothing here keeps it.

import type { Row } from './loyalty';

export const ACTION = 'actions/standard/getPersonalizationDecisions';
/** As many as one question may hold here. Each one is a decision that's paid for. */
export const MOST_POINTS = 5;

export interface Question {
  /** Empty for somebody nobody knows. */
  person: string;
  unified: string;
  dataSpace: string;
  points: string[];
  /** Only this decision, whatever its rules say. Only with one point. */
  decision: string;
  /** What the page knows of the moment: category = shoes. */
  context: { field: string; value: string }[];
  item: { type: string; id: string };
}

/** `input` is what the org itself calls the parameter. `nobody` stands for a visitor who isn't known. */
export function askBody(q: Question, nobody: string, input = 'PersnlDecisionInputRepresentation') {
  const context: Record<string, unknown> = { individualId: q.person.trim() || nobody };
  if (q.unified.trim()) context.unifiedIndividualId = q.unified.trim();
  if (q.dataSpace) context.dataSpace = q.dataSpace;
  if (q.item.id.trim() && q.item.type.trim()) Object.assign(context, { anchorId: q.item.id.trim(), anchorType: q.item.type.trim() });
  const more = q.context.filter((x) => x.field.trim());
  if (more.length) context.dynamicContextVariables = more.map((x) => ({ field: x.field.trim(), value: x.value }));
  return { inputs: [{ [input]: { context, personalizationPoints: q.points.map((p) => ({ persnlPointName: p, ...(q.decision && q.points.length === 1 ? { decisionId: q.decision } : {}) })) } }] };
}

/** The name of the parameter, from the org's own description of the action. */
export function inputName(described: unknown): string | null {
  const inputs = (described as { inputs?: { name?: string }[] } | null)?.inputs;
  return inputs?.find((x) => /decisioninput/i.test(x.name ?? ''))?.name ?? null;
}

/** "category = shoes", a line each. */
export const readContext = (text: string) =>
  text.split('\n').flatMap((line) => {
    const m = /^\s*([^=:]+?)\s*[=:]\s*(.*?)\s*$/.exec(line);
    return m ? [{ field: m[1], value: m[2] }] : [];
  });

export interface Diagnostic {
  code: number;
  text: string;
  tone: 'red' | 'amber' | 'gray';
  /** As Salesforce says it. */
  raw: string;
}
export interface Answered {
  point: string;
  pointId: string;
  id: string;
  items: { id: string; fields: [string, string][] }[];
  attributes: [string, string][];
  diagnostics: Diagnostic[];
}
export interface Answers {
  points: Answered[];
  diagnostics: Diagnostic[];
  request: string;
  errors: string[];
}

const WORDS: Record<number, [Diagnostic['tone'], string]> = {
  201: ['amber', 'No decision suits this person, so nothing is shown. Compare the rules of the point’s decisions with their profile.'],
  401: ['red', 'The point isn’t ready. See if it’s active, and has a decision that’s live.'],
  405: ['red', 'You don’t have the permission to ask for this.'],
  407: ['red', 'The decision isn’t there, or doesn’t belong to this point.'],
  421: ['amber', 'No recommender was chosen for this person.'],
  511: ['red', 'Data Cloud couldn’t be asked for the profile. Try again in a moment.'],
  512: ['amber', 'No profile was found for this ID, so Salesforce answered as for somebody it doesn’t know.'],
  521: ['red', 'A rule of a decision couldn’t be worked out. Check the fields it uses.'],
  522: ['red', 'The experiment couldn’t choose a cohort.'],
};
type Any = Record<string, unknown>;
const list = (x: unknown): Any[] => (Array.isArray(x) ? (x.filter((y) => y && typeof y === 'object') as Any[]) : []);
const say = (x: unknown) => (x === null || x === undefined ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x));
/** Names differ by a capital between the documentation and the org. */
const pick = (x: Any | null | undefined, ...names: string[]): unknown => {
  for (const k of Object.keys(x ?? {})) if (names.some((n) => n.toLowerCase() === k.toLowerCase())) return x![k];
  return undefined;
};

function diagnostics(x: unknown): Diagnostic[] {
  return list(x).map((d) => {
    const code = Number(pick(d, 'diagnosticsCode', 'code') ?? 0);
    const raw = say(pick(d, 'diagnosticsDescription', 'description', 'message'));
    const [tone, text] = WORDS[code] ?? [code >= 200 && code < 300 ? 'gray' : code >= 400 ? 'red' : 'gray', raw || `Salesforce gave the code ${code}.`];
    return { code, tone, text, raw };
  });
}

/** Reads the answer of the action, alone or in the list the REST API gives. Null when it's something else. */
export function readAnswers(json: unknown): Answers | null {
  const first = (Array.isArray(json) ? json[0] : json) as Any | null;
  if (!first || typeof first !== 'object') return null;
  const errors = list(pick(first, 'errors')).map((e) => say(pick(e, 'message')) || say(e));
  let out = pick((pick(first, 'outputValues') as Any | undefined) ?? first, 'PersnlDecisionOutputRepresentation');
  if (typeof out === 'string') {
    try {
      out = JSON.parse(out);
    } catch {
      out = undefined;
    }
  }
  if (!out || typeof out !== 'object') return errors.length ? { points: [], diagnostics: [], request: '', errors } : null;
  const o = out as Any;
  return {
    errors,
    request: say(pick(o, 'requestId')),
    diagnostics: diagnostics(pick(o, 'diagnostics')),
    points: list(pick(o, 'personalizations')).map((p) => ({
      point: say(pick(p, 'persnlPointName', 'personalizationPointName')),
      pointId: say(pick(p, 'persnlPointId', 'personalizationPointId')),
      id: say(pick(p, 'personalizationId')),
      items: list(pick(p, 'persnlRecommendations', 'data')).map((r) => ({ id: say(pick(r, 'personalizationContentId', 'persnlContentId')), fields: list(pick(r, 'additionalFields')).map((f): [string, string] => [say(pick(f, 'name', 'field')), say(pick(f, 'value'))]) })),
      attributes: [
        ...list(pick(p, 'contentAttributes')).map((a): [string, string] => [say(pick(a, 'attributeName')), say(pick(a, 'attributeValue'))]),
        ...(Array.isArray(pick(p, 'attributes')) ? list(pick(p, 'attributes')).map((a): [string, string] => [say(pick(a, 'attributeName', 'name')), say(pick(a, 'attributeValue', 'value'))]) : Object.entries((pick(p, 'attributes') as Any | null) ?? {}).map(([k, v]): [string, string] => [k, say(v)])),
      ],
      diagnostics: diagnostics(pick(p, 'diagnostics')),
    })),
  };
}

/** An address or picture in an answer is only shown as text: opening it would tell the site. */
export const isEmptyAnswer = (a: Answered) => !a.items.length && !a.attributes.some(([, v]) => v);

const ID = /^[\w-]{8,80}$/;
/** Finds in the decision log which decision gave these answers. Null when there is no ID to look for. */
export function logSql(ids: readonly string[]): string | null {
  const good = ids.filter((x) => ID.test(x));
  if (!good.length) return null;
  const like = good.map((x) => `"ssot__PersonalizationContentId__c" LIKE '${x}%'`).join(' OR ');
  return `SELECT "ssot__PersonalizationContentId__c" AS "content", "ssot__PersonalizationPointId__c" AS "point", "ssot__PersonalizationDecisionId__c" AS "decision", "ssot__PersonalizerId__c" AS "personalizer" FROM "ssot__PersonalizationLog__dlm" WHERE ${like} LIMIT 100`;
}
export interface Won {
  decision: string;
  personalizer: string;
}
export function wonOf(rows: readonly Row[], id: string): Won | null {
  const x = rows.find((r) => say(r.content).startsWith(id));
  return x ? { decision: say(x.decision), personalizer: say(x.personalizer) } : null;
}

/** The same question for the Decisioning API, which has a test mode. It needs a Data Cloud token, so it's only copied. */
export const testRequest = (q: Question, tenant: string) => {
  const context = {
    ...Object.fromEntries(q.context.filter((x) => x.field.trim()).map((x) => [x.field.trim(), x.value])),
    individualId: q.person.trim() ? 'THE-PERSON’S-ID' : 'ANY-ID',
    ...(q.dataSpace ? { dataspace: q.dataSpace } : {}),
    ...(q.item.id.trim() && q.item.type.trim() ? { anchorId: q.item.id.trim(), anchorType: q.item.type.trim() } : {}),
  };
  const personalizationPoints = q.points.map((name) => ({ name, ...(q.decision && q.points.length === 1 ? { decisionId: q.decision } : {}) }));
  return `POST https://${tenant || 'YOUR-TENANT.c360a.salesforce.com'}/personalization/authenticated/decisions
Authorization: Bearer YOUR-DATA-CLOUD-TOKEN
Content-Type: application/json

${JSON.stringify({ context, personalizationPoints, executionFlags: ['TestMode', 'EnableDiagnostics'] }, null, 2)}
`;
};
