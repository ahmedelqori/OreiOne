// What the pages of a family pass: each value itself, or only which form was sent, and the flow knows the rest.
// Then whether each form's campaign has the form's identifier, and putting it there.

import { CaseSensitive, ClipboardPaste, Plus, Tags, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { assetKey, type Asset } from '../lib/assets';
import { queryAll } from '../lib/direct';
import type { Family } from '../lib/migration-forms';
import { campaignBodies, campaignRows, campaignsSoql, EVERY, idsOf, meant, readList, savedOf, valueOf, type Column, type Known } from '../lib/migration-known';
import type { ObjectInfo } from '../lib/soql';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useRead } from './ConsentParts';
import { Hint, Note } from './DataIO';
import { cancelled, useSend } from './Direct';
import { Grid } from './Loyalty';
import { count, named, Typed } from './MigrateParts';
import { ToolButton } from './Page';
import { Badge, Section, Select } from './Panels';
import { IconButton, PrimaryButton, SecondaryButton, Spinner } from './ui';

type Set = (change: Partial<Known>) => void;

export function KnownForms({ org, members, known, columns, read, choices, campaigns, lead, stops, field, onField, set }: {
  org: Org;
  members: Asset[];
  known: Known;
  columns: Column[];
  /** What was read about a form, by column. */
  read: (a: Asset, key: string) => string;
  /** The values its Salesforce field takes. */
  choices: (key: string) => string[];
  /** The Salesforce campaigns behind the source's own: name, then ID. */
  campaigns: ReadonlyMap<string, string>;
  lead: ObjectInfo | undefined;
  stops: string[];
  /** The campaign field that holds the identifier. */
  field: string;
  onField: (field: string) => void;
  set: Set;
}) {
  const [paste, setPaste] = useState(false);
  const ids = useMemo(() => idsOf(members, known), [members, known]);
  const byId = useMemo(() => new Map([...campaigns].map(([name, id]) => [id, name])), [campaigns]);
  /** `was`: what comes in by itself. Typing that again keeps nothing, and emptying it keeps the emptiness. */
  const put = (key: string, column: string, v: string, was = '') => {
    const { [column]: _, ...rest } = known.values[key] ?? {};
    set({ values: { ...known.values, [key]: v === was ? rest : { ...rest, [column]: v } } });
  };
  const taken = new Set(columns.map((c) => c.key));
  const free = (lead?.fields ?? []).filter((x) => x.createable !== false && !x.calculated && !x.autoNumber && x.type !== 'reference' && x.name !== 'Email' && !taken.has(x.name.replace(/__c$/i, '').replace(/[^A-Za-z0-9]/g, '').toLowerCase()));
  const shown = (c: Column, v: string) => (c.key === 'campaign_id' ? (byId.get(v) ?? v) : v);
  const cell = (c: Column, a: Asset | null) => {
    const has = a ? valueOf(a, c, known, read) : { value: known.values[EVERY]?.[c.key] ?? '', from: 'person' };
    const own = has.from !== 'every';
    return <Typed key={c.key} label={`${c.label} of ${a?.name ?? 'every form'}`} value={own ? shown(c, has.value) : ''} placeholder={own ? 'Nothing' : shown(c, has.value)} options={c.key === 'campaign_id' ? [...campaigns.keys()] : choices(c.key)} onKeep={(v) => put(a ? assetKey(a) : EVERY, c.key, meant(c.key, v, campaigns), a ? read(a, c.key) : '')} style={{ width: 150 }} />;
  };
  const inFlow = known.at === 'flow';
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Typed label="Hidden field with the identifier" value={known.input} onKeep={(input) => /^[A-Za-z]\w*$/.test(input) && set({ input })} style={{ width: 130 }} />
        <Select plain label="Where the values are" value={known.at} onChange={(at) => set({ at })} options={[{ value: 'flow', label: 'The values are in the flow' }, { value: 'campaign', label: 'The values are on the campaign' }]} />
        <Select plain label="Fill in another field" value="" onChange={(field) => field && set({ more: [...known.more, { field, label: free.find((x) => x.name === field)!.label }] })} options={[{ value: '', label: 'Fill in another field…' }, ...free.map((x) => ({ value: x.name, label: `${x.label} (${x.name})` })).sort((a, b) => a.label.localeCompare(b.label))]} />
        <ToolButton Icon={ClipboardPaste} onClick={() => setPaste(!paste)}>Paste a list…</ToolButton>
      </div>
      <Hint>{inFlow ? 'The flow has one outcome for each group of forms with the same values. Changing a value is a new version of the flow, and no page changes.' : 'The flow reads the values from the campaign with the identifier. A new form is a new campaign with its fields filled in: neither the flow nor a page changes.'} What it fills in wins over what the form sends.</Hint>
      {paste && <Paste members={members} columns={columns} campaigns={campaigns} known={known} set={set} onClose={() => setPaste(false)} />}
      <Grid
        head={['Form', 'Sends', ...(inFlow ? columns.map((c) => c.label) : [])]}
        rows={[
          ...(inFlow && columns.length ? [{ key: EVERY, cells: [<strong key="n" style={{ fontWeight: 600 }}>Every form</strong>, 'Anything', ...columns.map((c) => cell(c, null))] }] : []),
          ...members.map((a) => {
            const key = assetKey(a);
            return { key, cells: [<span key="n" title={a.name} style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', width: 170, whiteSpace: 'normal' }}>{a.name}</span>, <Typed key="i" label={`What ${a.name} sends`} value={ids.get(key) ?? ''} onKeep={(v) => set({ ids: { ...known.ids, [key]: v } })} style={{ width: 170 }} />, ...(inFlow ? columns.map((c) => cell(c, a)) : [])] };
          }),
        ]}
      />
      {known.more.length > 0 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{known.more.map((x) => <span key={x.field} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12.5 }}>{x.label}<IconButton label={`Don’t fill in ${x.label}`} onClick={() => set({ more: known.more.filter((y) => y.field !== x.field) })}><X size={12} /></IconButton></span>)}</div>}
      {!inFlow && <OnCampaign org={org} known={known} columns={columns} field={field} onField={onField} set={set} />}
      {stops.map((x) => <Note key={x} tone="amber">{x}</Note>)}
    </>
  );
}

/** What a flow can keep as a text. */
const TEXTS = /^(string|picklist|multipicklist|combobox|textarea|url|email|phone)$/;
/** The campaign's fields that hold the identifier and the values. */
function OnCampaign({ org, known, columns, field, onField, set }: { org: Org; known: Known; columns: Column[]; field: string; onField: (field: string) => void; set: Set }) {
  const { act } = useStore();
  const campaign = useRead(org.username, () => act.describeObject(org, 'Campaign', false));
  const fields = (campaign.value?.fields ?? []).filter((x) => TEXTS.test(x.type)).map((x) => ({ value: x.name, label: `${x.label} (${x.name})`, long: /textarea|multi/.test(x.type) })).sort((a, b) => a.label.localeCompare(b.label));
  const pick = (label: string, value: string, onChange: (v: string) => void, from: typeof fields) => (
    <Select key="s" plain label={label} value={value} onChange={onChange} options={[{ value: '', label: campaign.loading ? 'Looking…' : 'Choose it…' }, ...(value && !from.some((x) => x.value === value) ? [{ value, label: value }] : []), ...from]} width={260} />
  );
  return (
    <Section title="Read from the campaign">
      {campaign.error !== undefined && <Hint tone="amber">The fields of campaigns couldn’t be read: {errorText(campaign.error)}</Hint>}
      <Grid
        head={['What', 'Campaign field']}
        rows={[
          { key: ' id', cells: [<span key="w">The identifier, <code>{known.input}</code></span>, pick('Campaign field with the identifier', field, onField, fields.filter((x) => !x.long))] },
          ...columns.map((c) => ({ key: c.key, cells: [c.label, pick(`Campaign field with ${c.label}`, known.on[c.key] ?? '', (v) => set({ on: { ...known.on, [c.key]: v } }), fields)] })),
        ]}
      />
      {!columns.length && <Hint>Nothing else to read yet: pick another field above, or fill in a product or an audience in the plan.</Hint>}
    </Section>
  );
}

/** From the Excel sheet that lists the forms. */
function Paste({ members, columns, campaigns, known, set, onClose }: { members: Asset[]; columns: Column[]; campaigns: ReadonlyMap<string, string>; known: Known; set: Set; onClose: () => void }) {
  const [text, setText] = useState('');
  const list = useMemo(() => (text.trim() ? readList(text, members, columns, campaigns) : null), [text, members, columns, campaigns]);
  const take = () => {
    if (!list) return;
    const values = { ...known.values };
    for (const [key, own] of Object.entries(list.values)) values[key] = { ...values[key], ...own };
    set({ ids: { ...known.ids, ...list.ids }, values });
    onClose();
  };
  return (
    <Section title="A list of the forms" aside="Copied from Excel, with the names of the columns">
      <Hint>First the form’s name, then any of these: Identifier{columns.map((c) => `, ${c.label}`).join('')}. A row named “All” is for every form.</Hint>
      <Typed lines={5} label="The list" value={text} placeholder={`Form\tIdentifier${columns.map((c) => `\t${c.label}`).join('')}`} onKeep={setText} />
      {list && (list.missed.length > 0 || list.unknown.length > 0) && <Hint tone="amber">{list.missed.length > 0 && `Not a form of this family: ${named(list.missed)}. `}{list.unknown.length > 0 && `Not a column here: ${named(list.unknown)}.`}</Hint>}
      <div style={{ display: 'flex', gap: 8 }}>
        <PrimaryButton disabled={!list || (!Object.keys(list.ids).length && !Object.keys(list.values).length)} onClick={take} style={{ height: 28 }}><Plus size={13} strokeWidth={2} aria-hidden /> {list ? `Take over ${count(list.forms, 'form', 'forms')}` : 'Take it over'}</PrimaryButton>
        <SecondaryButton onClick={onClose} style={{ height: 28 }}>Close</SecondaryButton>
      </div>
    </Section>
  );
}

/** The campaign is found by the identifier, so each one needs it in that field. */
export function KnownCampaigns({ org, f, members, known, linked, onIds }: { org: Org; f: Family; members: Asset[]; known: Known; /** The Salesforce campaign of each form, by asset key. */ linked: ReadonlyMap<string, string>; /** Identifiers taken over from the campaigns. */ onIds: (ids: Record<string, string>) => void }) {
  const { act } = useStore();
  const field = f.campaign.field;
  const ids = useMemo(() => idsOf(members, known), [members, known]);
  const [again, setAgain] = useState(0);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string[]>([]);
  const [send, dialog] = useSend(org, `This writes the identifiers of the forms into ${field} of their campaigns. Only empty ones are filled in.`);
  const got = useRead(/^\w+$/.test(field) ? `${org.username} ${field} ${[...ids.values()].join()} ${again}` : null, async () => (await Promise.all(campaignsSoql(field, [...ids.values()], [...linked.values()]).map((q) => queryAll(org, q)))).flat());
  if (!/^\w+$/.test(field)) return null;
  if (got.error !== undefined) return <Hint tone="amber">The campaigns couldn’t be looked up by {field}: {errorText(got.error)}</Hint>;
  if (!got.value) return <Hint><Spinner size={11} /> Looking for the campaigns…</Hint>;
  const rows = campaignRows(members, ids, linked, got.value, field);
  const open = rows.filter((r) => r.state !== 'has');
  const fill = rows.filter((r) => r.state === 'empty');
  const near = rows.filter((r) => r.state === 'near');
  const write = async () => {
    setBusy(true);
    setRefused([]);
    try {
      const failed: string[] = [];
      for (const body of campaignBodies(fill, field)) failed.push(...savedOf(await send('PATCH', 'composite/sobjects', body), body.records.map((r) => fill.find((x) => x.campaign?.id === r.id)?.campaign?.name ?? r.id)));
      setRefused(failed);
      act.toast(failed.length ? `${count(fill.length - failed.length, 'campaign has', 'campaigns have')} its identifier now` : 'Every identifier is on its campaign', failed.length ? 'error' : undefined);
      setAgain(again + 1);
    } catch (e) {
      if (!cancelled(e)) setRefused([errorText(e)]);
    }
    setBusy(false);
  };
  return (
    <>
      {!open.length ? <Hint>Each form has its campaign: {field} holds the identifier.</Hint> : (
        <Section title="Campaigns that don’t fit yet" aside={`${open.length} of ${rows.length}`}>
          <Grid head={['Form', 'Sends', 'Campaign']} rows={open.map((r) => ({ key: r.key, cells: [r.form, <code key="c">{r.id}</code>, r.state === 'none' ? <Badge key="b" tone="amber">None known</Badge> : r.state === 'empty' ? r.campaign!.name : r.state === 'twice' ? <span key="t" title={r.all!.join('\n')}>{r.all![0]} <Badge tone="amber">And {count(r.all!.length - 1, 'other', 'others')}</Badge></span> : <span key="o">{r.campaign!.name} <Badge tone="amber">Has {r.campaign!.value}</Badge></span>] }))} />
          {fill.length > 0 && <div><ToolButton Icon={Tags} disabled={busy} onClick={() => void write()}>Write {count(fill.length, 'identifier', 'identifiers')} on {fill.length === 1 ? 'its campaign' : 'their campaigns'}</ToolButton></div>}
          {near.length > 0 && <div><ToolButton Icon={CaseSensitive} onClick={() => onIds(Object.fromEntries(near.map((r) => [r.key, r.campaign!.value])))}>Write {near.length === 1 ? 'it' : 'them'} as on the {near.length === 1 ? 'campaign' : 'campaigns'}</ToolButton></div>}
          {near.length > 0 && <Hint>Capitals count here: when several people send at once, the flow only finds a campaign with exactly the same identifier.</Hint>}
          {rows.some((r) => r.state === 'twice') && <Hint>Several campaigns have the same identifier, and the flow takes any of them. Keep it on one.</Hint>}
          {rows.some((r) => r.state === 'none') && <Hint>For the others, make a campaign with the identifier in {field}. Until then their people aren’t added to one.</Hint>}
          {rows.some((r) => r.state === 'other') && <Hint>A campaign holds one identifier. Give a second form its own campaign, or let both send the same identifier.</Hint>}
        </Section>
      )}
      {refused.map((x) => <Note key={x} tone="red">{x}</Note>)}
      {dialog}
    </>
  );
}
