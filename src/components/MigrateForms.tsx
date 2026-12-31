// The move's Forms: forms and form handlers put together in families, where each field goes on leads and contacts,
// and one flow for each family. The flow itself is in MigrateFlow.tsx.

import { ArrowRight, FilePlus2, Plus, Shuffle, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { assetKey, type Asset } from '../lib/assets';
import { create, createBody, readSpaces, SPACES } from '../lib/cms';
import { queryAll } from '../lib/direct';
import { byKey, choiceOf, newId, type Migration } from '../lib/migration';
import { campaignIds, differencesOf, factsOf, fieldsOf, knownOf, membersOf, type KnownHere } from '../lib/migration-family';
import { neverYes } from '../lib/migration-flow';
import { ALIKE, clashes, consentLook, familyFields, familyFrom, flowInput, flowName, formFindings, forMapping, handlerBody, handlerInputs, HOW, inputOf, mapFields, nameTroubles, proposeFamilies, rowFor, tellsIn, type Alike, type Difference, type Family, type FamilyField, type Mapped } from '../lib/migration-forms';
import { idsOf, newKnown, type Known } from '../lib/migration-known';
import { HANDLER, loadForm, type FormDetail } from '../lib/migration-load';
import { activeFamilies } from '../lib/migration-ready';
import { ruleOf } from '../lib/migration-rules';
import type { FieldInfo, ObjectInfo } from '../lib/soql';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { useRead } from './ConsentParts';
import { Hint, Labeled, Note, Step } from './DataIO';
import { cancelled, useSend } from './Direct';
import { Grid, Link } from './Loyalty';
import { FlowStep, WebsiteStep } from './MigrateFlow';
import { DataLine } from './MigrateData';
import { KnownCampaigns, KnownForms } from './MigrateKnown';
import { Check, count, named, SideRow, Typed, useKept, type Desk } from './MigrateParts';
import { Placeholder, RunError, ScrollSheets, SHEETS, ToolButton } from './Page';
import { Badge, Section, Select } from './Panels';
import { IconButton, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

// ---------------------------------------------------------------------------
// Where the fields go
// ---------------------------------------------------------------------------

export interface MappedForms {
  lead?: ObjectInfo;
  contact?: ObjectInfo;
  error?: unknown;
  loading: boolean;
  /** By family. Empty until the org's fields are read. */
  all: Map<string, Mapped[]>;
}
export function useMapped(org: Org, on: boolean, m: Migration | null, tick: number): MappedForms {
  const { act } = useStore();
  const [round, setRound] = useState(0);
  // New fields are often made on another page: read again on the way back.
  useEffect(() => {
    if (on) setRound((n) => n + 1);
  }, [on]);
  const got = useRead(on && round ? `${org.username} ${tick} ${round}` : null, async () => {
    const [lead, contact] = await Promise.all([act.describeObject(org, 'Lead', false), act.describeObject(org, 'Contact', false)]);
    return { lead, contact };
  });
  const [kept, setKept] = useState<{ org: string; lead: ObjectInfo; contact: ObjectInfo } | null>(null);
  useEffect(() => {
    if (got.value) setKept({ org: org.username, ...got.value });
  }, [got.value, org.username]);
  const info = got.value ?? (kept?.org === org.username ? kept : undefined);
  const all = useMemo(() => {
    if (!m || !info) return new Map<string, Mapped[]>();
    const by = byKey(m);
    return new Map(activeFamilies(m).map((f) => [f.id, mapFields(fieldsOf(m, f, by), f.fields, info.lead, info.contact)]));
  }, [m?.sources, m?.families, m?.choices, info?.lead, info?.contact]); // eslint-disable-line react-hooks/exhaustive-deps
  return { lead: info?.lead, contact: info?.contact, error: got.error, loading: got.loading && !info, all };
}

// ---------------------------------------------------------------------------
// The families
// ---------------------------------------------------------------------------

const HOWS: { value: Alike; label: string }[] = [
  { value: 'normal', label: 'Most fields the same' },
  { value: 'loose', label: 'About half the same' },
  { value: 'strict', label: 'Nearly all the same' },
];

export function MigrateForms({ desk, mapped }: { desk: Desk; mapped: MappedForms }) {
  const { m } = desk;
  const { t } = useUi();
  const [pick, setPick] = useKept<string>(`forms ${m.id}`, '');
  const by = useMemo(() => byKey(m), [m.sources]); // eslint-disable-line react-hooks/exhaustive-deps
  const forms = useMemo(() => [...by.values()].filter((a) => a.kind === 'form' || a.kind === 'form-handler'), [by]);
  const families = activeFamilies(m).sort((a, b) => b.members.length - a.members.length || a.name.localeCompare(b.name));
  const taken = new Set(families.flatMap((f) => f.members));
  const free = forms.filter((a) => !taken.has(assetKey(a)) && choiceOf(m, assetKey(a)).decision !== 'leave');
  const usable = free.filter(forMapping);
  const family = families.find((f) => f.id === pick);
  const stays = forms.filter((a) => choiceOf(m, assetKey(a)).decision === 'leave').length;
  if (!forms.length) return <div style={SHEETS}><div style={{ ...sheet(t), flex: 1 }}><Placeholder>No forms or form handlers are in what was read.</Placeholder></div></div>;
  return (
    <div style={SHEETS}>
      <nav aria-label="Families" style={{ ...sheet(t), flex: '0 0 205px', padding: 6, overflowY: 'auto' }}>
        <SideRow on={!family} label="All forms" end={free.length ? `${free.length} free` : undefined} onPick={() => setPick('')} />
        {families.map((f) => <SideRow key={f.id} on={f.id === pick} label={f.name} end={f.members.length} onPick={() => setPick(f.id)} />)}
      </nav>
      {family ? <One key={`${family.id} ${desk.org.username}`} desk={desk} family={family} mapped={mapped} by={by} free={usable.filter((a) => a.kind === family.kind)} onGone={() => setPick('')} /> : <All desk={desk} families={families} free={free} usable={usable} stays={stays} total={forms.length} onOpen={setPick} />}
    </div>
  );
}

function All({ desk, families, free, usable, stays, total, onOpen }: { desk: Desk; families: Family[]; free: Asset[]; usable: Asset[]; stays: number; total: number; onOpen: (id: string) => void }) {
  const { t } = useUi();
  const [how, setHow] = useState<Alike>('normal');
  const groups = useMemo(() => proposeFamilies(usable, how), [usable.map(assetKey).join(), how]); // eslint-disable-line react-hooks/exhaustive-deps
  const make = (list: typeof groups) => {
    const now = new Date().toISOString();
    const made = list.map((g) => familyFrom(g, newId('f'), now));
    desk.change((x) => ({ ...x, families: { ...x.families, ...Object.fromEntries(made.map((f) => [f.id, f])) } }));
    if (made.length === 1) onOpen(made[0]!.id);
  };
  const blind = free.filter((a) => !forMapping(a));
  return (
    <ScrollSheets>
      <div style={{ ...sheet(t), flex: '0 0 auto', gap: 16, padding: '14px 18px 18px' }}>
        <div>
          <h2 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 600 }}>{families.length ? `${count(families.reduce((n, f) => n + f.members.length, 0), 'form', 'forms')} in ${count(families.length, 'family', 'families')}` : `${count(total, 'form', 'forms')}, and no family yet`}</h2>
          <Hint>Forms that collect the same share one new form or form handler, and one flow. What differs, like the campaign, travels in hidden fields.{stays > 0 && ` ${count(stays, 'form stays', 'forms stay')} behind.`}</Hint>
        </div>
        {families.length > 0 && (
          <Grid
            head={['Family', 'Forms', 'Kind', 'New form', 'Flow']}
            right={[1]}
            rows={families.map((f) => {
              const active = desk.ground.value?.flows.got?.get(f.flow.toLowerCase());
              const form = f.forms[desk.org.orgId];
              return { key: f.id, cells: [<Link key="n" onClick={() => onOpen(f.id)}>{f.name}</Link>, f.members.length, ruleOf(f.kind).one, form ? form.split('--').at(-1) : <Badge key="x" tone="amber">Not chosen</Badge>, active ? <Badge key="f" tone="green">Active</Badge> : active === false ? 'Draft in the org' : 'Not in the org'] };
            })}
          />
        )}
      </div>
      {groups.length > 0 && (
        <div style={{ ...sheet(t), flex: '0 0 auto', gap: 14, padding: '14px 18px 18px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <span style={{ flex: '1 1 220px' }}><h3 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>{count(usable.length, 'form', 'forms')} could be {count(groups.length, 'family', 'families')}</h3></span>
            <Select plain label="How alike" value={how} onChange={setHow} options={HOWS} />
            <PrimaryButton onClick={() => make(groups)} style={{ height: 28 }}><Shuffle size={13} strokeWidth={2} aria-hidden /> Make {groups.length === 1 ? 'it' : `all ${groups.length}`}</PrimaryButton>
          </div>
          <div style={{ border: `1px solid ${t.divider}`, borderRadius: t.cardRadius }}>
            {groups.map((g, i) => {
              const fields = familyFields(g.members).filter((f) => !f.hidden);
              return (
                <div key={assetKey(g.members[0]!)} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '9px 10px 9px 14px', borderTop: i ? `1px solid ${t.divider}` : 0 }}>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
                    <strong style={{ fontWeight: 600 }}>{g.members.length === 1 ? ruleOf(g.kind).one : `${g.members.length} ${ruleOf(g.kind).many.toLowerCase()}`}</strong>: {named(g.members.map((a) => a.name), 4)}
                    <span style={{ display: 'block', fontSize: 12, color: t.text2 }}>{fields.slice(0, 9).map((f) => `${f.label}${f.forms < g.members.length ? ` (${f.forms})` : ''}`).join(', ')}{fields.length > 9 && ` and ${fields.length - 9} more`}</span>
                  </span>
                  <SecondaryButton onClick={() => make([g])} style={{ height: 26, fontSize: 12.5 }}>Make it</SecondaryButton>
                </div>
              );
            })}
          </div>
          <Hint>At least {Math.round(ALIKE[how] * 100)}% of the fields are the same, on average. A number after a field says how many of the forms have it. You can move forms between families later.</Hint>
        </div>
      )}
      {blind.length > 0 && <Note tone="amber">The fields of {named(blind.map((a) => a.name))} weren’t read, so {blind.length === 1 ? 'it isn’t' : 'they aren’t'} in a family. Read the source again with the fields, or decide about {blind.length === 1 ? 'it' : 'them'} in the plan.</Note>}
      {!groups.length && !blind.length && families.length > 0 && <Hint>Every form that goes over is in a family.</Hint>}
    </ScrollSheets>
  );
}

// ---------------------------------------------------------------------------
// One family
// ---------------------------------------------------------------------------

function One({ desk, family: f, mapped, by, free, onGone }: { desk: Desk; family: Family; mapped: MappedForms; by: Map<string, Asset>; free: Asset[]; onGone: () => void }) {
  const { m, org, ground } = desk;
  const members = useMemo(() => membersOf(m, f, by), [f.members, by]); // eslint-disable-line react-hooks/exhaustive-deps
  const diffs = useMemo(() => differencesOf(m, members), [members, m.choices]); // eslint-disable-line react-hooks/exhaustive-deps
  const fields = useMemo(() => fieldsOf(m, f, by), [members, m.choices, f.knows]); // eslint-disable-line react-hooks/exhaustive-deps
  const here = useMemo(() => knownOf(m, f, members, fields), [fields, f.campaign, f.names]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (change: Partial<Family>) => desk.change((x) => ({ ...x, families: { ...x.families, [f.id]: { ...x.families[f.id]!, ...change, at: new Date().toISOString() } } }));
  const list = mapped.all.get(f.id);

  // The form that was chosen in this org, by the name flows give it.
  const form = f.forms[org.orgId] ?? '';
  const setForm = (ref: string) => set({ forms: { ...f.forms, [org.orgId]: ref } });
  const forms = (ground.value?.forms.got ?? []).filter((x) => x.kind === f.kind);
  const [variant, setVariant] = useKept(`form ${f.id} ${org.username}`, '');
  const detail = useRead(variant ? `${org.username} ${variant}` : null, () => loadForm(org, variant));
  useEffect(() => {
    if (detail.value?.ref && detail.value.ref !== form) setForm(detail.value.ref);
  }, [detail.value]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = detail.value?.ref === form ? detail.value : undefined;
  return (
    <ScrollSheets>
      <DataLine desk={desk} assets={f.members} what="this family" />
      <FormsStep desk={desk} f={f} members={members} diffs={diffs} here={here} list={list} lead={mapped.lead} free={free} set={set} onGone={onGone} />
      <FieldsStep f={f} mapped={mapped} list={list} org={org} onReload={desk.onReload} set={set} />
      <NewFormStep desk={desk} f={f} form={form} list={list} forms={forms} variant={variant} onPick={setVariant} onNone={() => { setVariant(''); setForm(''); }} detail={detail} chosen={chosen} fields={fields} set={set} />
      <AfterStep desk={desk} f={f} members={members} fields={fields} set={set} />
      <FlowStep desk={desk} f={f} form={form} list={list} here={here} chosen={chosen} set={set} />
      <WebsiteStep desk={desk} f={f} members={members} fields={fields} chosen={chosen} />
    </ScrollSheets>
  );
}
export type SetFamily = (change: Partial<Family>) => void;

function FormsStep({ desk, f, members, diffs, here, list, lead, free, set, onGone }: { desk: Desk; f: Family; members: Asset[]; diffs: Difference[]; here: KnownHere | null; list: Mapped[] | undefined; lead: ObjectInfo | undefined; free: Asset[]; set: SetFamily; onGone: () => void }) {
  const { m, onShow } = desk;
  const findings = useMemo(() => formFindings(familyFields(members), members), [members]);
  const others = activeFamilies(m).filter((x) => x.id !== f.id && x.kind === f.kind);
  const lost = f.members.length - members.length;
  const move = (a: Asset, to: string) => {
    const at = new Date().toISOString();
    const key = assetKey(a);
    desk.change((x) => {
      const rest = x.families[f.id]!.members.filter((k) => k !== key);
      const families = { ...x.families, [f.id]: { ...x.families[f.id]!, members: rest, at, ...(rest.length ? {} : { gone: true }) } };
      const into = families[to];
      return { ...x, families: into ? { ...families, [to]: { ...into, members: [...into.members, key], at } } : families };
    });
    if (members.length === 1) onGone();
  };
  return (
    <Step n={1} title="The forms in it" aside={<><Hint>{count(members.length, ruleOf(f.kind).one.toLowerCase(), ruleOf(f.kind).many.toLowerCase())}</Hint><span style={{ marginLeft: 'auto' }}><IconButton label="Take the family apart" onClick={() => { set({ gone: true }); onGone(); }}><Trash2 size={13} /></IconButton></span></>}>
      <Labeled label="Name" style={{ maxWidth: 420 }}><Typed label="Name of the family" value={f.name} onKeep={(name) => name && set({ name })} /></Labeled>
      <Grid
        head={[ruleOf(f.kind).one, 'Campaign', 'Submissions', 'Decision', '']}
        right={[2, 4]}
        rows={members.map((a) => ({
          key: assetKey(a),
          cells: [
            <Link key="n" onClick={() => onShow(a)} title={a.name}>{a.name}</Link>, a.campaign ?? '', a.usage?.submissions?.toLocaleString() ?? '', choiceOf(m, assetKey(a)).decision === 'open' ? <Badge key="d" tone="amber">To decide</Badge> : ({ move: 'Move', merge: 'Merge', rebuild: 'Rebuild', leave: 'Leave behind' } as Record<string, string>)[choiceOf(m, assetKey(a)).decision],
            <Select key="s" plain label={`Move ${a.name}`} value="" onChange={(to) => to && move(a, to)} options={[{ value: '', label: 'Move to…' }, ...others.map((x) => ({ value: x.id, label: x.name })), { value: 'none', label: 'No family' }]} width={110} />,
          ],
        }))}
      />
      {lost > 0 && <Hint tone="amber">{count(lost, 'form', 'forms')} of it {lost === 1 ? 'isn’t' : 'aren’t'} in what was read last.</Hint>}
      {free.length > 0 && <div><Select plain label="Add a form" value="" onChange={(k) => k && set({ members: [...f.members, k] })} options={[{ value: '', label: 'Add a form…' }, ...free.map((a) => ({ value: assetKey(a), label: a.name }))]} width={220} /></div>}
      <Differences desk={desk} f={f} members={members} diffs={diffs} here={here} list={list} lead={lead} set={set} />
      {findings.map((x) => <Note key={x.text} tone={x.tone}>{x.text}</Note>)}
    </Step>
  );
}

/** What tells the forms apart: values that each page passes, or which form it is and the flow knows the rest. */
function Differences({ desk, f, members, diffs, here, list, lead, set }: { desk: Desk; f: Family; members: Asset[]; diffs: Difference[]; here: KnownHere | null; list: Mapped[] | undefined; lead: ObjectInfo | undefined; set: SetFamily }) {
  const { m } = desk;
  // What was filled in comes back, when somebody only looks at the other way.
  const [was, setWas] = useKept<Known | null>(`knows ${f.id}`, null);
  const turn = (on: boolean) => {
    // Kept from now on: a form that's named otherwise later still sends the same.
    if (on) { const knows = was ?? newKnown(); return set({ knows: { ...knows, ids: { ...Object.fromEntries(idsOf(members, knows)) } } }); }
    setWas(f.knows ?? null);
    set({ knows: undefined });
  };
  const campaigns = useMemo(() => campaignIds(m), [m.sources]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!diffs.length && !f.knows && members.length < 2) return null;
  return (
    <Section title={diffs.length ? 'What differs' : 'What tells them apart'} aside={f.knows ? 'The flow knows it' : 'Hidden fields carry it, so one flow serves all'}>
      <Select plain label="What each page passes" value={f.knows ? 'form' : 'values'} onChange={(v) => turn(v === 'form')} options={[{ value: 'values', label: 'Each page passes these values' }, { value: 'form', label: 'Each page only passes which form it is' }]} width={290} />
      {f.knows && here ? (
        <KnownForms org={desk.org} members={members} known={f.knows} columns={here.columns} read={factsOf(m)} campaigns={campaigns} choices={(key) => list?.find((x) => x.field.key === key)?.lead.field?.picklistValues ?? []} lead={lead} stops={here.stops} field={f.campaign.field} onField={(field) => set({ campaign: { ...f.campaign, by: 'field', field } })} set={(change) => set({ knows: { ...f.knows!, ...change }, ...(change.at === 'campaign' ? { campaign: { ...f.campaign, by: 'field' } } : {}) })} />
      ) : diffs.length > 0 && (
        <Grid
          head={['What', 'Hidden field', 'Values']}
          rows={diffs.map((d) => ({ key: d.what, cells: [d.what, d.input ? <code key="c">{d.input}</code> : 'Can’t be one', <span key="v" title={d.values.map((v) => `${v.value || 'Nothing'}: ${v.forms.join(', ')}`).join('\n')}>{d.values.map((v) => `${v.value || 'nothing'} (${v.forms.length})`).join(', ')}</span>] }))}
        />
      )}
    </Section>
  );
}

const spotOptions = (info: ObjectInfo): { value: string; label: string }[] => [
  { value: '', label: 'Find it by name' }, { value: '-', label: 'Don’t save it' },
  ...info.fields.filter((x) => (x.createable !== false || x.updateable !== false) && !x.calculated && !x.autoNumber).map((x: FieldInfo) => ({ value: x.name, label: `${x.label} (${x.name})` })).sort((a, b) => a.label.localeCompare(b.label)),
];

function FieldsStep({ f, mapped, list, org, onReload, set }: { f: Family; mapped: MappedForms; list: Mapped[] | undefined; org: Org; onReload: () => void; set: SetFamily }) {
  const { act } = useStore();
  const [all, setAll] = useState({ lead: [] as ReturnType<typeof spotOptions>, contact: [] as ReturnType<typeof spotOptions> });
  useEffect(() => {
    if (mapped.lead && mapped.contact) setAll({ lead: spotOptions(mapped.lead), contact: spotOptions(mapped.contact) });
  }, [mapped.lead, mapped.contact]);
  if (mapped.error !== undefined && !list) return <Step n={2} title="Where each field goes"><RunError error={mapped.error} org={org} onRetry={onReload} /></Step>;
  if (!list) return <Step n={2} title="Where each field goes"><Hint><Spinner size={11} /> Reading the fields of leads and contacts…</Hint></Step>;
  // A box people tick is consent first. A field for it is a choice.
  const lost = list.filter((x) => x.missing && x.field.key !== f.consent.field && !x.field.consent);
  const custom = (gone: string | undefined) => !gone || /__c$/i.test(gone);
  const missing = lost.filter((x) => custom(x.lead.gone));
  const noContact = list.filter((x) => x.lead.field && !x.contact.field && x.contact.how !== 'person' && (x.contact.gone ? custom(x.contact.gone) : x.lead.field.custom));
  const twice = clashes(list);
  const put = (key: string, side: 'lead' | 'contact', v: string) => {
    const { [side]: _, ...rest } = f.fields[key] ?? {};
    set({ fields: { ...f.fields, [key]: v ? { ...rest, [side]: v === '-' ? null : v } : rest } });
  };
  const make = (object: string, rows: Mapped[]) => act.askPage({ what: 'newFields', view: 'fields', object, rows: rows.map((x) => {
    const twin = object === 'Contact' ? x.lead.field : null;
    // One that was chosen, and isn't in this org yet, keeps its name.
    const name = (object === 'Contact' ? x.contact.gone : x.lead.gone) ?? twin?.name;
    return { ...rowFor(x.field), ...(twin ? { label: twin.label } : {}), ...(name ? { name: name.replace(/__c$/i, '') } : {}) };
  }) });
  const about = (x: Mapped): string => {
    if (x.field.key === f.consent.field) return x.lead.field || x.contact.field ? 'This is the consent. It’s recorded as consent, and saved here too.' : 'This is the consent. It’s recorded as consent, not in a field.';
    return [...(x.field.consent && !f.consent.field ? ['It may be the consent: say so in step 4'] : x.missing && !x.lead.gone ? ['Leads have no field for it'] : []), ...x.problems].map((p) => `${p}.`).join(' ');
  };
  const cell = (x: Mapped, side: 'lead' | 'contact') => {
    const spot = x[side];
    const own = f.fields[x.field.key]?.[side];
    return (
      <span key={side} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <Select plain label={`${x.field.label} on a ${side}`} value={own === null ? '-' : own || (spot.field?.name ?? '')} onChange={(v) => put(x.field.key, side, v)} options={spot.gone ? [{ value: spot.gone, label: `${spot.gone} (not here)` }, ...all[side]] : spot.field || own === null ? all[side] : [{ value: '', label: side === 'contact' && x.field.key === 'company' ? 'Its account has it' : 'No such field' }, ...all[side].slice(1)]} width={164} />
        {spot.how && spot.how !== 'person' && spot.how !== 'name' && <Badge tone="amber">{HOW[spot.how]}</Badge>}
      </span>
    );
  };
  return (
    <Step n={2} title="Where each field goes" done={!lost.length && !twice.length} aside={<Hint>By name, then label, then type. Change what’s wrong.</Hint>}>
      <Grid
        head={['On the forms', 'Lead', 'Contact', 'Look at']}
        rows={list.map((x) => ({
          key: x.field.key,
          cells: [
            <span key="f" title={x.field.names.map((n) => `${n.name}: ${n.forms.join(', ')}`).join('\n')} style={{ display: 'block', maxWidth: 210, whiteSpace: 'normal' }}>{x.field.label}{x.field.names.length > 1 && <Hint> {x.field.names.length} names</Hint>}{x.field.known ? <Hint> from the flow</Hint> : x.field.hidden && <Hint> hidden</Hint>}</span>,
            cell(x, 'lead'), cell(x, 'contact'),
            <span key="p" style={{ display: 'block', minWidth: 190, maxWidth: 300, whiteSpace: 'normal', fontSize: 12, lineHeight: 1.4 }}>{about(x)}</span>,
          ],
        }))}
      />
      {twice.map((x) => <Note key={x} tone="amber">{x}.</Note>)}
      {(missing.length > 0 || noContact.length > 0) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {missing.length > 0 && <ToolButton Icon={Plus} onClick={() => make('Lead', missing)}>Make {count(missing.length, 'field', 'fields')} on Lead…</ToolButton>}
          {noContact.length > 0 && <ToolButton Icon={Plus} onClick={() => make('Contact', noContact)}>Make {count(noContact.length, 'field', 'fields')} on Contact…</ToolButton>}
          <Hint>Field Creator opens with them filled in. Nothing is made until you say so there.</Hint>
        </div>
      )}
    </Step>
  );
}

function NewFormStep({ desk, f, form, list, forms, variant, onPick, onNone, detail, chosen, fields, set }: { desk: Desk; f: Family; form: string; list: Mapped[] | undefined; forms: { variant: string; name: string; status: string }[]; variant: string; onPick: (v: string) => void; onNone: () => void; detail: { value?: FormDetail; error?: unknown; loading: boolean }; chosen: FormDetail | undefined; fields: FamilyField[]; set: SetFamily }) {
  const { ground, org } = desk;
  const what = f.kind === 'form' ? 'form' : 'form handler';
  const sent = fields.filter((x) => !x.known);
  const wanted = [...new Set([...sent.map((x) => inputOf(x, f.names)), ...(tellsIn(f) ? [tellsIn(f)!.input] : [])])];
  const absent = chosen?.inputs.length ? wanted.filter((w) => !chosen.inputs.includes(w)) : [];
  const renamed = sent.filter((x) => !flowInput(x.name) || f.names[x.key]);
  const troubles = list ? nameTroubles(f, list) : [];
  const [names, setNames] = useState(false);
  const part = ground.value?.forms;
  return (
    <Step n={3} title={`The new ${what}`} done={!!form && !absent.length && !troubles.length} aside={form ? <Hint>{form.split('--').at(-1)}</Hint> : undefined}>
      <Hint>{f.kind === 'form' ? 'Make it in the content builder, in Marketing Cloud Next, with these fields.' : 'It receives what the website sends. With these external field names, the website can keep its own.'}</Hint>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', fontSize: 12.5 }}>{wanted.map((w) => <code key={w} style={{ color: absent.includes(w) ? 'inherit' : undefined, fontWeight: absent.includes(w) ? 600 : 400 }}>{w}{absent.includes(w) ? ' (missing)' : ''}</code>)}</div>
      {!names ? <div style={{ fontSize: 12.5 }}><Link onClick={() => setNames(true)}>{renamed.length ? `Names (${renamed.length} changed)` : 'Use other names'}</Link></div> : (
        <Grid head={['Field', 'Sent today as', 'New name']} rows={sent.map((x) => ({ key: x.key, cells: [x.label, x.names.map((n) => n.name).join(', '), <Typed key="n" label={`New name of ${x.label}`} value={inputOf(x, f.names)} onKeep={(v) => { const { [x.key]: _, ...rest } = f.names; set({ names: v && flowInput(v) && v !== x.name ? { ...rest, [x.key]: v } : rest }); }} style={{ width: 190 }} />] }))} />
      )}
      {troubles.length > 0 && <Note tone="amber">{troubles.join(' ')}</Note>}
      {f.kind === 'form-handler' && !form && list && !troubles.length && <MakeHandler key={org.username} desk={desk} f={f} list={list} onMade={onPick} />}
      {ground.loading && <Hint><Spinner size={11} /> Looking for the org’s {what}s…</Hint>}
      {part && !part.got && <Note tone="amber">The org’s {what}s couldn’t be read: {part.why}</Note>}
      {part?.got && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <Select plain label={`The new ${what}`} value={variant} onChange={onPick} options={[{ value: '', label: forms.length ? (form ? form.split('--').at(-1)! : 'Choose it…') : `This org has no ${what} yet` }, ...forms.map((x) => ({ value: x.variant, label: `${x.name}${x.status === 'Published' ? '' : ` (${x.status.toLowerCase()})`}` }))]} width={280} />
          <SecondaryButton onClick={desk.onReload} style={{ height: 28, fontSize: 12.5 }}>Look again</SecondaryButton>
          {form && <IconButton label="Choose none" onClick={onNone}><X size={13} /></IconButton>}
        </div>
      )}
      {detail.loading && <Hint><Spinner size={11} /> Reading its fields…</Hint>}
      {detail.error !== undefined && <RunError error={detail.error} org={org} />}
      {detail.value && !detail.value.ref && <Note tone="amber">Salesforce didn’t say how flows name it, so it can’t be used here.</Note>}
      {chosen && !chosen.inputs.length && <Hint tone="amber">Its field names couldn’t be read. Compare them by hand with the ones above: the flow uses those.</Hint>}
      {absent.length > 0 && <Note tone="amber">It has no field named {absent.map((x) => `“${x}”`).join(', ')}. Add {absent.length === 1 ? 'it' : 'them'} there, then look again. Until then the flow leaves {absent.length === 1 ? 'it' : 'them'} out.</Note>}
    </Step>
  );
}

/** Nobody types twelve names by hand. */
function MakeHandler({ desk, f, list, onMade }: { desk: Desk; f: Family; list: Mapped[]; onMade: (variant: string) => void }) {
  const { org } = desk;
  const { act } = useStore();
  const [send, dialog] = useSend(org, 'This makes a form handler in a workspace, as a draft. It takes nothing until a flow for it is active.');
  const spaces = useRead(org.username, () => queryAll(org, SPACES).then(readSpaces));
  const [kept, setSpace] = useKept(`space ${org.username}`, '');
  const space = spaces.value?.find((s) => s.id === kept) ?? spaces.value?.[0];
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const api = flowName(typed || f.name);
  const inputs = handlerInputs(f, list);
  const make = async () => {
    if (!space) return;
    setBusy(true);
    setError('');
    try {
      const made = await create(send, createBody({ type: HANDLER, name: f.name, api }, space.id, handlerBody(f.name, inputs)));
      onMade(made.id);
      desk.onReload();
      act.toast(`“${f.name}” is in ${space.name}, as a draft`);
    } catch (e) {
      if (!cancelled(e)) setError(errorText(e));
    }
    setBusy(false);
  };
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 10 }}>
        <Labeled label="Workspace">
          <Select plain label="Workspace" value={space?.id ?? ''} onChange={setSpace} options={spaces.value?.length ? spaces.value.map((x) => ({ value: x.id, label: x.name })) : [{ value: '', label: spaces.loading ? 'Looking…' : 'None' }]} width={210} />
        </Labeled>
        <Labeled label="API name"><Typed label="API name of the form handler" value={api} onKeep={setTyped} style={{ width: 230 }} /></Labeled>
        <PrimaryButton disabled={busy || !space || !inputs.some((x) => x.email)} onClick={() => void make()} style={{ height: 28 }}>{busy ? <Spinner size={12} color="#fff" /> : <FilePlus2 size={13} strokeWidth={2} aria-hidden />} Make it</PrimaryButton>
      </div>
      <Hint>{inputs.some((x) => x.email) ? 'Only the email address is required, so no form of the family is turned away.' : 'Say above which field is the email address first.'}</Hint>
      {spaces.error !== undefined && <Hint tone="amber">The workspaces couldn’t be read: {errorText(spaces.error)}</Hint>}
      {error && <Note tone="red">{error}</Note>}
      {dialog}
    </>
  );
}

function AfterStep({ desk, f, members, fields, set }: { desk: Desk; f: Family; members: Asset[]; fields: FamilyField[]; set: SetFamily }) {
  const g = desk.ground.value;
  const facts = factsOf(desk.m);
  return (
    <Step n={4} title="What happens after">
      <Row label="Campaign">
        <Select plain label="How the campaign is found" value={f.campaign.by} onChange={(by) => set({ campaign: { ...f.campaign, by } })} options={[{ value: 'id', label: f.knows ? 'By its ID, which the flow knows' : 'By its ID in a hidden field' }, { value: 'field', label: f.knows ? 'By the identifier, in a field of the campaign' : 'By a field of its own in a hidden field' }, { value: 'none', label: 'No campaign' }]} />
        {f.campaign.by !== 'none' && !f.knows && <Typed label="Hidden field with the campaign" value={f.campaign.input} onKeep={(input) => flowInput(input) && set({ campaign: { ...f.campaign, input } })} style={{ width: 140 }} />}
        {f.campaign.by === 'field' && <Typed label="Campaign field" placeholder="Campaign field, Code__c" value={f.campaign.field} onKeep={(field) => set({ campaign: { ...f.campaign, field } })} style={{ width: 180 }} />}
        {f.campaign.by !== 'none' && <><ArrowRight size={13} aria-hidden /><Typed label="Member status" value={f.memberStatus} onKeep={(memberStatus) => set({ memberStatus })} options={['Responded', 'Sent']} style={{ width: 130 }} /></>}
        <Hint>{f.campaign.by === 'field' && !f.knows ? 'Each page sends it exactly as it’s written on the campaign, capitals too.' : f.campaign.by !== 'id' ? '' : f.knows ? 'An ID is different in each org: the flow of a sandbox isn’t the one of production. An identifier on the campaign works in both.' : 'An ID is different in each org. A field of its own, like a code, also works in a sandbox.'}</Hint>
        {f.knows && f.campaign.by === 'field' && <div style={{ flexBasis: '100%' }}><KnownCampaigns org={desk.org} f={f} members={members} known={f.knows} linked={new Map(members.flatMap((a) => { const id = facts(a, 'campaign_id'); return id ? [[assetKey(a), id] as const] : []; }))} onIds={(ids) => set({ knows: { ...f.knows!, ids: { ...f.knows!.ids, ...ids } } })} /></div>}
      </Row>
      <Row label="Consent"><Consent desk={desk} f={f} fields={fields} set={set} /></Row>
      <Row label="New leads">
        <Check on={f.rules} onChange={(rules) => set({ rules })}>Run the lead assignment rules</Check>
        {f.rules && g?.leadRules.got === false && <Hint tone="amber">No assignment rule for leads is active in this org, so nothing would happen.</Hint>}
        <Typed label="Status of a new lead" placeholder="Status, or the usual one" value={f.leadStatus} onKeep={(leadStatus) => set({ leadStatus })} style={{ width: 190 }} />
      </Row>
      <Row label="Tell someone">
        <Typed label="Addresses to tell" placeholder="sales@acme.example" value={f.notify} onKeep={(notify) => set({ notify })} style={{ width: 300 }} />
        <Hint tone={f.notify ? undefined : 'amber'}>{f.notify ? 'They get one email for each submission: every answer, and what went wrong.' : 'Give at least one. What Salesforce refuses is only in that email.'}</Hint>
      </Row>
      <Hint>A thank-you email to the person belongs in this same flow: add Send Email in Flow Builder, after the last step. From a segment it could take a day.</Hint>
    </Step>
  );
}
/** Which field is the consent is never guessed, and what speaks against it is said before it's kept. */
function Consent({ desk, f, fields, set }: { desk: Desk; f: Family; fields: FamilyField[]; set: SetFamily }) {
  const g = desk.ground.value;
  const targets = g?.targets.got ?? [];
  const [asked, setAsked] = useState('');
  const looks = fields.filter((x) => !passed(x)).map((x) => ({ x, ...consentLook(x) }));
  const box = looks.find((l) => l.x.key === f.consent.field);
  const doubt = looks.find((l) => l.x.key === asked);
  const keep = (change: Partial<Family['consent']>) => { setAsked(''); set({ consent: { ...f.consent, ...change } }); };
  const option = (l: (typeof looks)[number]) => ({ value: l.x.key, label: `${l.x.label}${l.why ? ` (says “${l.why}”)` : ''}`, group: l.why ? 'Looks like it' : 'Other fields' });
  const free = looks.filter((l) => !l.no || l === box);
  const never = looks.filter((l) => l.no && l !== box);
  const own = box?.x.options ?? [];
  const fine = box && !doubt && !box.no && !box.x.unasked.length;
  return (
    <>
      <Select plain label="The box people tick" value={doubt?.x.key ?? box?.x.key ?? ''} onChange={(field) => (looks.find((l) => l.x.key === field)?.but.length ? setAsked(field) : keep({ field }))} options={[{ value: '', label: 'Record none' }, ...free.filter((l) => l.why).map(option), ...free.filter((l) => !l.why).map(option)]} width={300} />
      {fine && <Select plain label="Subscription" value={f.consent.target} onChange={(target) => keep({ target })} options={[{ value: '', label: targets.length ? 'For which subscription?' : 'No subscription found' }, ...targets.map((x) => ({ value: x.id, label: `${x.subscription}, ${x.channel}` })), ...(f.consent.target && g && !targets.some((x) => x.id === f.consent.target) ? [{ value: f.consent.target, label: 'One of another org' }] : [])]} width={230} />}
      {fine && <Labeled label="Values that mean yes" style={{ flex: '1 1 200px' }}><Typed label="Values that mean yes" value={f.consent.yes} onKeep={(v) => keep({ yes: v })} /></Labeled>}
      {doubt && (
        <Note tone="red">
          {doubt.but.join(' ')}
          <span style={{ display: 'flex', gap: 8, marginTop: 8 }}><SecondaryButton onClick={() => setAsked('')} style={{ height: 26, fontSize: 12.5 }}>Leave it</SecondaryButton><SecondaryButton onClick={() => keep({ field: doubt.x.key })} style={{ height: 26, fontSize: 12.5 }}>Take it anyway</SecondaryButton></span>
        </Note>
      )}
      {!doubt && box?.but.map((x) => <Hint key={x} tone="red">{x}</Hint>)}
      {!doubt && box?.no && <Hint tone="red">Ticking it means no, so it can’t be the consent.</Hint>}
      {!doubt && box && !box.no && box.x.unasked.length > 0 && <Hint tone="red">Nobody is asked for it on {named([...new Set(box.x.unasked)])}: it’s hidden or filled in already, and everybody would say yes. Take {box.x.unasked.length === 1 ? 'that form' : 'those forms'} out of the family in step 1, or record none.</Hint>}
      {fine && !box.why && <Hint tone="amber">Nothing in its name or label is about news or consent. Look at it on the form.</Hint>}
      {fine && neverYes(own, f.consent.yes) && <Hint tone="red">None of its own values means yes here, so no consent would be recorded. Add the one that does: {own.map((o, i) => <span key={o}>{i > 0 && ', '}<Link onClick={() => keep({ yes: [f.consent.yes, o].filter(Boolean).join('; ') })}>{o}</Link></span>)}</Hint>}
      {fine && box.x.options === null && <Hint tone="amber">Its choices weren’t read. Look at the form, and add the one that means yes.</Hint>}
      {never.length > 0 && <Hint>{named(never.map((l) => l.x.label))} can’t be picked: a tick there means no.</Hint>}
      {g && !g.targets.got && <Hint tone="amber">The subscriptions couldn’t be read: {g.targets.why}</Hint>}
      {!box && !doubt && <Hint>Nobody gets marketing emails from filling in this form alone.</Hint>}
    </>
  );
}
const passed = (x: FamilyField) => !!x.known || (['product', 'audience', 'request_type'].includes(x.key) && x.hidden);

function Row({ label, children }: { label: string; children: ReactNode }) {
  const { t } = useUi();
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '92px minmax(0, 1fr)', gap: 12, alignItems: 'start' }}>
      <span style={{ paddingTop: 6, fontSize: 12, fontWeight: 600, color: t.text2 }}>{label}</span>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, minHeight: 28 }}>{children}</div>
    </div>
  );
}

