// The plan as a workbook: how far it is, one sheet for each kind, and where each form's fields go. The sheet of forms
// has the columns people keep such a list in by hand.

import { assetKey, type Asset } from './assets';
import type { AssetKind } from './assets';
import { assetsOf, byKind, byWave, choiceOf, DECISIONS, isDone, linksOut, needsOf, goes, share, STATUSES, type Migration } from './migration';
import { campaignIds, fieldsOf, membersOf, passesOf } from './migration-family';
import { familyFields, formFindings, HOW, inputOf, thanksOf, type Family, type Mapped } from './migration-forms';
import { AT, enoughFor, FOR, HAS_TO_BE, type Needs } from './migration-places';
import { activeFamilies } from './migration-ready';
import { kindOrder, ruleOf, usesOf } from './migration-rules';
import type { Cell } from './soql';

export interface Sheet {
  name: string;
  columns: string[];
  rows: Cell[][];
}
export const FORM_COLUMNS = ['#', 'Form handler', 'Salesforce campaign', 'Campaign ID', 'Product', 'Audience', 'Type', 'Landing / thank-you page', 'Target template', 'Action', 'Hidden parameters to pass', 'Consent', 'Status', 'Owner', 'Watch out'];

export const familyOf = (m: Migration): Map<string, Family> => new Map(activeFamilies(m).flatMap((f) => f.members.map((k) => [k, f] as const)));

export function sheetsOf(m: Migration, mapped: ReadonlyMap<string, Mapped[]> = new Map(), needs: Needs | null = null): Sheet[] {
  const assets = assetsOf(m);
  const by = new Map(assets.map((a) => [assetKey(a), a]));
  const uses = usesOf(m);
  const out = linksOut(assets);
  const families = familyOf(m);
  const campaigns = campaignIds(m);
  const passes = new Map(activeFamilies(m).map((f) => [f.id, passesOf(m, f, membersOf(m, f, by))]));
  const name = (k: string) => by.get(k)?.name ?? k;
  const action = (a: Asset) => { const c = choiceOf(m, assetKey(a)); return c.decision === 'merge' && c.into ? `Merge into “${name(c.into)}”` : DECISIONS[c.decision].replace('…', ''); };
  const status = (a: Asset) => { const k = assetKey(a); const c = choiceOf(m, k); return c.decision === 'open' ? '' : c.decision === 'leave' ? 'Nothing to do' : isDone(m, k) ? STATUSES.done : STATUSES[c.status]; };

  const watch = (a: Asset): string => {
    const k = assetKey(a);
    const c = choiceOf(m, k);
    const missing = goes(c) ? needsOf(k, out).filter((n) => !goes(choiceOf(m, n))) : [];
    const own = familyFields([a]);
    return [c.note, a.kind === 'form' || a.kind === 'form-handler' ? formFindings(own, [a]).map((f) => f.text).join(' ') : '', missing.length ? `Needs what stays behind or isn’t decided: ${missing.map(name).join(', ')}.` : ''].filter(Boolean).join('\n');
  };
  const forms = (kind: AssetKind): Cell[][] =>
    assets.filter((a) => a.kind === kind).map((a, i) => {
      const k = assetKey(a);
      const c = choiceOf(m, k);
      const f = families.get(k);
      const id = campaigns.get(a.campaign ?? '') ?? '';
      const pass = passes.get(f?.id ?? '')?.(a) ?? [];
      const box = familyFields([a]).filter((x) => x.consent);
      const consent = !a.detail?.fields ? 'Fields not read' : box.some((x) => !x.hidden) ? `Ticked: ${box.filter((x) => !x.hidden).map((x) => x.label).join(', ')}` : box.length ? 'Hidden, for everybody' : 'No field for it';
      return [i + 1, a.name, a.campaign ?? '', id, c.product ?? '', c.audience ?? '', c.type ?? '', [c.pages, thanksOf(a)].filter(Boolean).join('\n'), f?.name ?? '', action(a), pass.join('\n'), consent, status(a), c.owner ?? '', watch(a)];
    });
  const plain = (kind: AssetKind): Cell[][] =>
    assets.filter((a) => a.kind === kind).map((a, i) => {
      const c = choiceOf(m, assetKey(a));
      return [i + 1, a.name, a.folder ?? '', a.campaign ?? '', uses.get(assetKey(a))?.why ?? '', a.updatedAt?.slice(0, 10) ?? '', action(a), c.why ?? '', status(a), c.owner ?? '', c.wave || '', c.place ?? '', needsOf(assetKey(a), out).map(name).join('\n'), watch(a)];
    });
  const kinds = [...new Set(assets.map((a) => a.kind))].sort(kindOrder);
  const percent = (n: number) => `${Math.floor(n * 100)}%`;
  const fields = activeFamilies(m).flatMap((f): Cell[][] =>
    (mapped.get(f.id) ?? fieldsOf(m, f, by).map((field): Mapped => ({ field, lead: { field: null, how: null }, contact: { field: null, how: null }, missing: false, problems: [] }))).map((x) => [
      f.name, x.field.label, x.field.known ? 'The flow fills it in' : x.field.names.map((n) => n.name).join(', '), x.field.known ? '' : inputOf(x.field, f.names), x.field.type, x.field.forms, x.lead.field?.name ?? (x.lead.how === 'person' ? 'Not saved' : ''), x.contact.field?.name ?? (x.contact.how === 'person' ? 'Not saved' : ''), x.lead.how ? HOW[x.lead.how] : '', [x.missing && mapped.has(f.id) ? 'Leads have no such field.' : '', ...x.problems].filter(Boolean).join('\n'),
    ]),
  );
  // One line for each use: whoever reads it filters by wave or by name.
  const data = (needs?.rows ?? []).flatMap((r) => r.need.uses.map((u): Cell[] => {
    const enough = enoughFor(r.place, u.how, needs!.chosen);
    const wave = choiceOf(m, u.asset).wave;
    return [r.need.label, r.need.from.object, r.need.from.field, name(u.asset), wave || '', FOR[u.how], HAS_TO_BE[u.how], AT[r.place.at] + (r.place.split ? ', in two places' : ''), enough === null ? 'Not known' : enough ? 'Yes' : 'No', r.need.crm.map((c) => `${c.object}.${c.field}`).join(', '), r.place.use ? `${r.place.use.object}.${r.place.use.field}` : '', r.place.merge, r.place.notes.join(' ')];
  }));
  return [
    {
      name: 'Progress', columns: ['What', 'Total', 'To decide', 'Leave behind', 'To do', 'Doing', 'To check', 'Done', 'Finished'],
      rows: [...byKind(m).sort((a, b) => kindOrder(a.kind, b.kind)).map(({ kind, tally: t }): Cell[] => [ruleOf(kind).many, t.total, t.open, t.leave, t.todo, t.doing, t.check, t.done, percent(share(t))]), ...byWave(m).map(({ wave, tally: t }): Cell[] => [wave ? `Wave ${wave}` : 'No wave', t.total, t.open, t.leave, t.todo, t.doing, t.check, t.done, percent(share(t))])],
    },
    ...kinds.map((kind): Sheet =>
      kind === 'form-handler' || kind === 'form'
        ? { name: ruleOf(kind).many, columns: FORM_COLUMNS.map((c) => (c === 'Form handler' ? ruleOf(kind).one : c)), rows: forms(kind) }
        : { name: ruleOf(kind).many, columns: ['#', ruleOf(kind).one, 'Folder', 'Campaign', 'Use', 'Changed', 'Action', 'Why', 'Status', 'Owner', 'Wave', 'New place', 'Needs', 'Watch out'], rows: plain(kind) },
    ),
    ...(fields.length ? [{ name: 'Fields', columns: ['Template', 'Field', 'Names on the forms', 'New name', 'Type', 'Forms', 'Lead field', 'Contact field', 'Found by', 'Watch out'], rows: fields }] : []),
    ...(data.length ? [{ name: 'Data', columns: ['Field', 'Its object there', 'Its name there', 'Used by', 'Wave', 'For', 'Has to be', 'Where it is', 'Enough', 'In Salesforce', 'Model field', 'A text writes', 'Why'], rows: data }] : []),
  ];
}
