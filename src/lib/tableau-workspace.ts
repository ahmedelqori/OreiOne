// What a Tableau Next workspace holds, from the assets as Salesforce describes them:
// their parts and formulas, what uses what, a search through all of it, and checks
// for what's broken, unused or defined twice. The Explore, Check, Numbers and SQL tabs use it.

import { ASSET_KINDS, assetKey, type Asset, type LabeledAsset } from './tableau';
import type { Cell } from './soql';

type Json = Record<string, unknown>;

/** An asset as the core read it: `body` is Salesforce's own answer, null when it couldn't be read. */
export interface WholeAsset extends LabeledAsset {
  body: Json | null;
  error: string | null;
}

export interface Part {
  /** Unique in its asset. */
  key: string;
  name: string;
  label: string;
  /** In words: "Measure", "Dimension", "Filter"… */
  type: string;
  /** Readable, without the escaping Salesforce adds. */
  formula: string | null;
  /** Its formula was saved escaped, so it looks right here but doesn't work. */
  broken: boolean;
  /** Where a plain field comes from. */
  from: string;
  /** A model's calculated measure, which can be run. */
  measure: boolean;
  /** Salesforce made it, like a row count. */
  system: boolean;
}

export interface DataObject {
  label: string;
  name: string;
  /** The Data Cloud table, for SQL. */
  table: string;
  view: string | null;
  fields: { label: string; name: string; column: string; measure: boolean }[];
}

const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => !!x && typeof x === 'object') : []);
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

const ENTITY = /&(quot|#39|apos|lt|gt|amp);/g;
const CHARS: Record<string, string> = { quot: '"', '#39': "'", apos: "'", lt: '<', gt: '>', amp: '&' };
const once = (s: string) => s.replace(ENTITY, (_, e: string) => CHARS[e]);

/** Salesforce answers with formulas escaped for HTML, some more than once. */
export function readable(s: string): string {
  let out = s;
  for (let next = once(out); next !== out; next = once(out)) out = next;
  return out;
}

/** Stored with the escaping in it: Salesforce adds one level itself, so a second one is part of the formula. */
export const escapedTwice = (raw: string) => once(raw) !== once(once(raw));

/** The names a formula refers to, without what's in its texts. "Parameters" is a word of the language. */
export function formulaNames(formula: string): string[] {
  const code = formula.replace(/"[^"]*"|'[^']*'/g, '');
  return [...new Set([...code.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]))].filter((n) => n !== 'Parameters');
}

const calculated = (body: Json, measure: boolean): Part[] =>
  list(body[measure ? 'semanticCalculatedMeasurements' : 'semanticCalculatedDimensions']).map((f) => ({
    key: str(f.apiName),
    name: str(f.apiName),
    label: readable(str(f.label)) || str(f.apiName),
    type: measure ? 'Measure' : 'Dimension',
    formula: readable(str(f.expression)),
    broken: escapedTwice(str(f.expression)),
    from: '',
    measure,
    system: f.isSystemDefinition === true,
  }));

/** A model's calculated fields, a visualization's fields or a dashboard's widgets. */
export function partsOf(a: WholeAsset): Part[] {
  const body = a.body ?? {};
  if (a.kind === 'model') return [...calculated(body, true), ...calculated(body, false)].sort((x, y) => Number(x.system) - Number(y.system));
  if (a.kind === 'visualization')
    return Object.entries(obj(body.fields)).map(([key, v]) => {
      const f = obj(v);
      const own = obj(f.adHocCalc);
      const formula = str(own.expression);
      return {
        key,
        name: str(f.fieldName),
        label: readable(str(f.label) || str(own.label) || str(f.fieldName)) || key,
        type: str(f.role) || 'Field',
        formula: formula ? readable(formula) : null,
        broken: escapedTwice(formula),
        from: [str(f.objectName), str(f.fieldName)].filter(Boolean).join('.') + (str(f.function) ? ` (${str(f.function)})` : ''),
        measure: false,
        system: false,
      };
    });
  return Object.entries(obj(body.widgets)).map(([key, v]) => {
    const w = obj(v);
    const p = obj(w.parameters);
    const filter = obj(p.filterOption);
    const source = obj(w.source);
    const type = str(w.type);
    return {
      key,
      name: str(filter.fieldName) || str(p.parameterName) || str(source.name),
      label: readable(str(w.label) || str(source.label) || str(source.name)) || key,
      type: type ? type[0].toUpperCase() + type.slice(1) : 'Widget',
      formula: null,
      broken: false,
      from: [str(filter.objectName), str(filter.fieldName)].filter(Boolean).join('.') || str(p.parameterName) || str(source.name),
      measure: false,
      system: false,
    };
  });
}

/** The Data Cloud tables a model reads, on their own or in a logical view. */
export function dataObjects(a: WholeAsset): DataObject[] {
  const body = a.body ?? {};
  const of = (from: Json, view: string | null) =>
    list(from.semanticDataObjects).map((o) => ({
      label: readable(str(o.label)) || str(o.apiName),
      name: str(o.apiName),
      table: str(o.dataObjectName),
      view,
      fields: (['semanticDimensions', 'semanticMeasurements'] as const).flatMap((k) =>
        list(o[k]).map((f) => ({ label: readable(str(f.label)) || str(f.apiName), name: str(f.apiName), column: str(f.dataObjectFieldName), measure: k === 'semanticMeasurements' })),
      ),
    }));
  return [...of(body, null), ...list(body.semanticLogicalViews).flatMap((v) => of(v, readable(str(v.label)) || str(v.apiName)))];
}

export interface Parameter {
  name: string;
  label: string;
  type: string;
  value: string;
}

export const parametersOf = (a: WholeAsset): Parameter[] =>
  list(a.body?.semanticParameters).map((p) => ({ name: str(p.apiName), label: readable(str(p.label)) || str(p.apiName), type: str(p.dataType), value: p.defaultValue == null ? '' : String(p.defaultValue) }));

/** A model's relationships and metrics, one line each. */
export function relationsOf(a: WholeAsset): { key: string; text: string; detail: string }[] {
  const words: Record<string, string> = { ManyToOne: 'many to one', OneToMany: 'one to many', OneToOne: 'one to one', ManyToMany: 'many to many' };
  return list(a.body?.semanticRelationships).map((r) => ({
    key: str(r.apiName),
    text: `${str(r.leftSemanticDefinitionApiName)} → ${str(r.rightSemanticDefinitionApiName)}`,
    detail: [words[str(r.cardinality)] ?? str(r.cardinality), ...list(r.criteria).map((c) => `${str(c.leftSemanticFieldApiName)} = ${str(c.rightSemanticFieldApiName)}`), r.isEnabled === false ? 'off' : ''].filter(Boolean).join(', '),
  }));
}
export const metricsOf = (a: WholeAsset) =>
  list(a.body?.semanticMetrics).map((m) => ({ key: str(m.apiName), text: readable(str(m.label)) || str(m.apiName), detail: str(obj(m.measurementReference).calculatedFieldApiName) }));

/** The assets this one is built on. */
export function usesOf(a: WholeAsset): Asset[] {
  const body = a.body ?? {};
  const out = new Map<string, Asset>();
  const add = (kind: Asset['kind'], name: string) => name && out.set(assetKey({ kind, name }), { kind, name });
  // The model it extends.
  if (a.kind === 'model') for (const b of list(body.baseModels)) add('model', str(b.apiName));
  if (a.kind === 'visualization') {
    const d = obj(body.dataSource);
    if (str(d.type) === 'SemanticModel') add('model', str(d.name));
  }
  if (a.kind === 'dashboard')
    for (const v of Object.values(obj(body.widgets))) {
      const s = obj(obj(v).source);
      if (str(s.type) === 'Visualization') add('visualization', str(s.name));
      if (str(s.type) === 'SemanticModel') add('model', str(s.name));
      add('model', str(obj(obj(obj(v).parameters).metricOption).sdmApiName));
    }
  return [...out.values()];
}

export const usedBy = (a: Asset, all: readonly WholeAsset[]) => all.filter((x) => usesOf(x).some((u) => assetKey(u) === assetKey(a)));

/** A calculated field that comes with the model this one extends. */
const inherited = (f: Json) => !!str(f.baseModelApiName) && f.isOverrideBase !== true;

/** What's built on a model: its users, the models that extend it without the fields they got from it, and what's built on those. */
function builtOn(model: Asset, all: readonly WholeAsset[], seen: readonly string[] = []): WholeAsset[] {
  if (seen.includes(assetKey(model))) return [];
  return usedBy(model, all).flatMap((x) => {
    if (x.kind !== 'model') return [x];
    const own = (k: string) => list(x.body?.[k]).filter((f) => !inherited(f));
    const body = { ...x.body, semanticCalculatedMeasurements: own('semanticCalculatedMeasurements'), semanticCalculatedDimensions: own('semanticCalculatedDimensions') };
    return [{ ...x, body }, ...builtOn(x, all, [...seen, assetKey(model)])];
  });
}

/** Every text in it, to see whether a name shows up anywhere. */
function texts(v: unknown, into: Set<string>) {
  if (typeof v === 'string') {
    into.add(v);
    if (v.includes('[')) formulaNames(readable(v)).forEach((n) => into.add(n));
  } else if (v && typeof v === 'object') Object.values(v).forEach((x) => texts(x, into));
}

/** Every API name a model has, whatever it belongs to. */
function modelNames(v: unknown, into = new Set<string>()): Set<string> {
  if (v && typeof v === 'object') {
    const name = (v as Json).apiName;
    if (typeof name === 'string') into.add(name);
    Object.values(v).forEach((x) => modelNames(x, into));
  }
  return into;
}

/** The other assets that name one of a model's fields: what's built on that model, or on one that extends it. */
export function fieldUsers(model: Asset, field: string, all: readonly WholeAsset[]): WholeAsset[] {
  return builtOn(model, all).filter((x) => {
    const seen = new Set<string>();
    texts(x.body, seen);
    return seen.has(field);
  });
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export interface Hit {
  asset: WholeAsset;
  /** Labels of the parts that match, when its own name doesn't. */
  inside: string[];
}

/** Assets whose name matches, or with a field, formula, table or widget that does. */
export function searchWorkspace(all: readonly WholeAsset[], search: string): Hit[] {
  const q = search.trim().toLowerCase();
  if (!q) return all.map((asset) => ({ asset, inside: [] }));
  const has = (...s: (string | null)[]) => s.some((x) => x?.toLowerCase().includes(q));
  return all.flatMap((asset) => {
    if (has(asset.label, asset.name)) return [{ asset, inside: [] }];
    const parts = partsOf(asset).filter((p) => has(p.label, p.name, p.formula));
    const fields = dataObjects(asset).flatMap((o) => (has(o.label, o.name, o.table) ? [o.label] : o.fields.filter((f) => has(f.label, f.name, f.column)).map((f) => f.label)));
    const inside = [...new Set([...parts.map((p) => p.label), ...fields])];
    return inside.length ? [{ asset, inside }] : [];
  });
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

export interface Finding {
  asset: LabeledAsset;
  text: string;
  /** What to look for in Explore, to see all it's about. */
  search?: string;
}

export interface CheckResult {
  key: string;
  title: string;
  /** What it means and what to do. */
  about: string;
  tone: 'red' | 'amber' | 'gray';
  found: Finding[];
}

const squash = (formula: string) => formula.replace(/\s+/g, ' ').trim();

/** Looks through a whole workspace. Assets that couldn't be read are findings themselves, and hide nothing else. */
export function checkWorkspace(all: readonly WholeAsset[]): CheckResult[] {
  const models = new Map(all.filter((a) => a.kind === 'model' && a.body).map((a) => [a.name, a]));
  const unread: Finding[] = all.filter((a) => a.error || !a.body).map((asset) => ({ asset, text: asset.error ?? 'Salesforce sent nothing for it.' }));
  const escaped: Finding[] = [];
  const missing: Finding[] = [];
  const widgets: Finding[] = [];
  const refused: Finding[] = [];
  const unusedFields: Finding[] = [];
  const outside: Finding[] = [];
  const used = new Set(all.flatMap((a) => usesOf(a).map(assetKey)));
  const formulas = new Map<string, { asset: WholeAsset; part: Part }[]>();
  const names = new Map([...models].map(([n, m]) => [n, modelNames(m.body)]));

  for (const a of all) {
    if (!a.body) continue;
    for (const p of partsOf(a)) if (p.broken) escaped.push({ asset: a, text: p.label, search: p.label });

    // A model that extends another one has fields that aren't in its own description.
    const model = a.kind === 'model' ? a : models.get(str(obj(a.body.dataSource).name));
    const known = model && !list(model.body?.baseModels).length ? names.get(model.name) : undefined;
    if (known && a.kind !== 'dashboard')
      for (const p of partsOf(a)) {
        const gone = [...(a.kind === 'visualization' && p.name ? [p.name] : []), ...formulaNames(p.formula ?? '')].filter((n) => !known.has(n));
        if (gone.length) missing.push({ asset: a, text: `${p.label} uses ${gone.join(', ')}` });
      }

    if (a.kind === 'dashboard')
      for (const [key, v] of Object.entries(obj(a.body.widgets))) {
        const status = str(obj(v).status);
        if (status && status !== 'Ok') widgets.push({ asset: a, text: `${readable(str(obj(v).label)) || key}: Salesforce says ${status}` });
      }

    const elsewhere = usesOf(a).filter((u) => !all.some((x) => assetKey(x) === assetKey(u)));
    if (elsewhere.length) outside.push({ asset: a, text: elsewhere.map((u) => u.name).join(', ') });

    if (a.kind === 'model') {
      for (const f of [...list(a.body.semanticCalculatedMeasurements), ...list(a.body.semanticCalculatedDimensions), ...list(a.body.semanticMetrics)]) {
        const state = str(f.isQueryable);
        if (state && state !== 'Queryable') refused.push({ asset: a, text: `${readable(str(f.label)) || str(f.apiName)}: ${state}` });
      }
      const seen = new Set<string>();
      builtOn(a, all).forEach((x) => texts(x.body, seen));
      const parts = partsOf(a);
      const passed = new Set([...list(a.body.semanticCalculatedMeasurements), ...list(a.body.semanticCalculatedDimensions)].filter(inherited).map((f) => str(f.apiName)));
      const idle = parts.filter((p) => {
        if (p.system || passed.has(p.name) || seen.has(p.name)) return false;
        // Its own description names it too, so look in the rest of the model.
        const inModel = parts.some((o) => o !== p && formulaNames(o.formula ?? '').includes(p.name)) || JSON.stringify([a.body!.semanticMetrics, a.body!.semanticGroupings, a.body!.semanticDimensionHierarchies, a.body!.semanticModelFilters, a.body!.semanticRelationships]).includes(`"${p.name}"`);
        return !inModel;
      });
      if (idle.length) unusedFields.push({ asset: a, text: idle.map((p) => p.label).join(', ') });
      for (const part of parts) if (!part.system) formulas.set(part.name, [...(formulas.get(part.name) ?? []), { asset: a, part }]);
    }
  }

  const differ: Finding[] = [...formulas.values()]
    .filter((same) => new Set(same.map((x) => squash(x.part.formula ?? ''))).size > 1)
    .map((same) => ({ asset: same[0].asset, text: `${same[0].part.name} differs in ${same.map((x) => x.asset.label).join(', ')}`, search: same[0].part.name }));
  const unused: Finding[] = all.filter((a) => a.kind !== 'dashboard' && !used.has(assetKey(a))).map((asset) => ({ asset, text: asset.kind === 'model' ? 'No visualization or dashboard here uses it' : 'On no dashboard here' }));

  // One of these can use what looks unused.
  const unsure = unread.length ? 'Some assets couldn’t be read, and they may use these. ' : '';

  return [
    { key: 'unread', title: 'Couldn’t be read', about: 'The other checks skip these.', tone: 'red', found: unread },
    { key: 'escaped', title: 'Broken formulas', about: 'They were saved with &quot; where a quotation mark belongs. In a model, open the field, press Edit, then Save.', tone: 'red', found: escaped },
    { key: 'missing', title: 'Fields that don’t exist', about: 'The model has no field with this name anymore.', tone: 'red', found: missing },
    { key: 'widgets', title: 'Broken widgets', about: 'Salesforce can’t show these on their dashboard.', tone: 'red', found: widgets },
    { key: 'refused', title: 'Fields that can’t be used', about: 'Salesforce says these don’t work in a query.', tone: 'red', found: refused },
    { key: 'differ', title: 'Same name, different formula', about: 'Two models calculate a field with the same name in different ways, so their numbers can disagree. That’s fine when it’s on purpose.', tone: 'amber', found: differ },
    { key: 'outside', title: 'Built on another workspace', about: 'Moving or backing up this workspace alone leaves these behind.', tone: 'amber', found: outside },
    { key: 'unused', title: 'Not used', about: `${unsure}Other workspaces can still use them, so look there before deleting any.`, tone: 'gray', found: unused },
    { key: 'idle', title: 'Calculated fields nobody uses', about: `${unsure}No visualization, dashboard, metric or other formula in this workspace names them.`, tone: 'gray', found: unusedFields },
  ];
}

// ---------------------------------------------------------------------------
// Tables to save
// ---------------------------------------------------------------------------

export const kindWord = (kind: Asset['kind']) => {
  const one = ASSET_KINDS.find((k) => k.kind === kind)?.one ?? 'workspace';
  return one[0].toUpperCase() + one.slice(1);
};

/** Every field, formula and widget of these assets, to save as a table. */
export function fieldTable(all: readonly WholeAsset[]): { columns: string[]; rows: Cell[][] } {
  const rows = all.flatMap((a) => [
    ...partsOf(a).map((p): Cell[] => [kindWord(a.kind), a.label, a.name, p.type, p.label, p.name, p.formula ?? p.from]),
    ...dataObjects(a).flatMap((o) => o.fields.map((f): Cell[] => [kindWord(a.kind), a.label, a.name, f.measure ? 'Data measure' : 'Data field', f.label, f.name, `${o.table}.${f.column}`])),
  ]);
  return { columns: ['Asset type', 'Asset', 'Asset API name', 'Type', 'Label', 'API name', 'Formula or source'], rows };
}

/** How far apart two orgs' values are; null when either isn't a number. */
export function difference(a: unknown, b: unknown): number | null {
  const [x, y] = [a, b].map((v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN));
  // Adding decimals leaves a tail like 0.30000000000000004.
  return Number.isFinite(x) && Number.isFinite(y) ? Math.round((x - y) * 1e6) / 1e6 : null;
}

/** An API name from a label: letters, digits and single underscores, starting with a letter. */
export function nameFrom(label: string): string {
  const n = label.normalize('NFD').replace(/[^A-Za-z0-9]+/g, '_').replace(/^[_0-9]+|_+$/g, '');
  return n.slice(0, 80);
}

export interface SavedVersion extends LabeledAsset {
  id: string;
  /** The workspace backup it's part of. */
  set: string | null;
  /** In this computer's time. */
  at: string;
}

/** Workspace backups and replaced versions, newest first, as the core lists them. */
export function savedGroups(items: readonly SavedVersion[]): { set: string | null; at: string; items: SavedVersion[] }[] {
  const out: { set: string | null; at: string; items: SavedVersion[] }[] = [];
  for (const v of items) {
    const g = v.set === null ? undefined : out.find((x) => x.set === v.set);
    if (g) g.items.push(v);
    else out.push({ set: v.set, at: v.at, items: [v] });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
