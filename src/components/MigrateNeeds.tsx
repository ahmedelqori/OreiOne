// What the move needs from the data: one table of fields, with what each is for and where it is today, and one field
// with its way from Salesforce to the data graph.

import { ArrowLeft } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { AssetSource } from '../lib/assets';
import type { Cell, ObjectInfo } from '../lib/soql';
import { byKey } from '../lib/migration';
import { bringable } from '../lib/migration-bring';
import { dataOf, PROSPECTS_TO, type MoveData, type ProspectsTo } from '../lib/migration-data';
import { rowFor, type FamilyField } from '../lib/migration-forms';
import { needPicture } from '../lib/migration-picture';
import { AT, enoughFor, FOR, HAS_TO_BE, objectWords, type NeedRow, type Verdict } from '../lib/migration-places';
import { SOURCE_NAMES } from '../lib/migration-rules';
import type { ToneKey } from '../lib/orgs';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Labeled, Note } from './DataIO';
import { Grid, Link } from './Loyalty';
import { count, keepChosen, scrolls, useKept, type Desk } from './MigrateParts';
import { DataTable, matchText, Placeholder, ResultSearch, useFindShortcut, useTableView, type TableSort } from './Page';
import { Badge, Section, Select } from './Panels';
import { PictureButton } from './Picture';
import { SecondaryButton, sheet } from './ui';

export const setData = (desk: Desk, f: (d: MoveData, now: string) => MoveData) => desk.change((m) => ({ ...m, data: f(dataOf(m), new Date().toISOString()) }));
export const VERDICT: Record<Verdict, { words: string; tone: ToneKey }> = { ok: { words: 'Enough', tone: 'green' }, missing: { words: 'Not enough', tone: 'amber' }, unknown: { words: 'Not known', tone: 'gray' } };
const waveWords = (waves: readonly number[]) => waves.map((w) => (w ? String(w) : 'none')).join(', ');

/** The field the table opens with. */
export const openNeed = (desk: Desk, key: string) => { keepChosen(`data ${desk.m.id}`, 'needs'); keepChosen(`needs ${desk.m.id}`, key); };

export function MigrateNeeds({ desk }: { desk: Desk }) {
  const { m, data } = desk;
  const { t } = useUi();
  const { rows } = data.needs;
  const [open, setOpen] = useKept(`needs ${m.id}`, '');
  const one = rows.find((r) => r.need.key === open);
  return (
    <div style={{ ...sheet(t), flex: '1 1 0' }}>
      {one ? <One key={open} desk={desk} row={one} onBack={() => setOpen('')} /> : <Table desk={desk} onOpen={setOpen} />}
    </div>
  );
}

function Table({ desk, onOpen }: { desk: Desk; onOpen: (key: string) => void }) {
  const { m, data } = desk;
  const { t } = useUi();
  const { rows, chosen } = data.needs;
  const input = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<TableSort>(null);
  const [show, setShow] = useKept<'all' | Verdict>(`needs show ${m.id}`, 'all');
  const [wave, setWave] = useKept(`needs wave ${m.id}`, '');
  const [asset, setAsset] = useKept(`needs asset ${m.id}`, '');
  useFindShortcut(desk.visible, input);
  const by = useMemo(() => byKey(m), [m.sources]); // eslint-disable-line react-hooks/exhaustive-deps
  const waves = [...new Set(rows.flatMap((r) => r.waves))].sort((a, b) => (a || Infinity) - (b || Infinity));
  const assets = [...new Set(rows.flatMap((r) => r.need.uses.map((u) => u.asset)))].map((k) => ({ value: k, label: by.get(k)?.name ?? k })).sort((a, b) => a.label.localeCompare(b.label));
  const table = useMemo(() => {
    const list = rows.filter((r) => (show === 'all' || r.verdict === show) && (!wave || r.waves.includes(Number(wave))) && (!asset || r.need.uses.some((u) => u.asset === asset)));
    const cells = list.map((r): Cell[] => [r.need.label, r.hows.map((h) => FOR[h]).join(', '), AT[r.place.at] + (r.place.split ? ', in two places' : ''), VERDICT[r.verdict].words, r.need.crm.map((c) => `${c.object}.${c.field}`).join(', '), new Set(r.need.uses.map((u) => u.asset)).size, waveWords(r.waves), r.place.notes.join(' ')]);
    return { cells, of: new Map(cells.map((c, i) => [c, list[i]!])) };
  }, [rows, show, wave, asset]);
  const view = useTableView(table.cells, sort, search);
  const missing = rows.filter((r) => r.verdict === 'missing').length;
  const unknown = rows.filter((r) => r.verdict === 'unknown').length;
  const lone = m.sources.find((s) => s.people?.lone)?.people?.lone;
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 14px 10px 18px', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ flex: '1 1 210px', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{!rows.length ? 'What the move needs' : missing ? `${missing === 1 ? '1 field isn’t where it has' : `${missing} fields aren’t where they have`} to be, of ${rows.length}` : unknown ? `${count(unknown, 'field', 'fields')} of ${rows.length} couldn’t be checked` : `All ${rows.length} fields are where they have to be`}</h2>
          <Hint>{view.searching ? matchText(view.matching.length, table.cells.length, 'field', 'fields') : 'Every field that something going over uses'}</Hint>
        </div>
        <Select label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'All fields' }, { value: 'missing', label: 'Not enough' }, { value: 'unknown', label: 'Not known' }, { value: 'ok', label: 'Enough' }]} />
        {waves.length > 1 && <Select label="Wave" value={wave} onChange={setWave} options={[{ value: '', label: 'Every wave' }, ...waves.map((w) => ({ value: String(w), label: w ? `Wave ${w}` : 'No wave' }))]} />}
        {assets.length > 1 && <Select label="Used by" value={asset} onChange={setAsset} options={[{ value: '', label: 'Used by anything' }, ...assets]} width={170} />}
        <ResultSearch value={search} onChange={setSearch} rows={table.cells.length} inputRef={input} width={150} />
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}>
        <GraphChoice desk={desk} />
        {!!lone && <Lone desk={desk} lone={lone} />}
        {view.shown.length ? (
          <DataTable columns={['Field', 'Used for', 'Where it is', 'Enough?', 'In Salesforce', 'Used by', 'Wave', 'Why']} rows={view.shown} max={500} sort={sort} onSort={setSort} marks={view.terms} open={{ isOpen: () => false, onOpen: (r) => { const x = table.of.get(r); if (x) onOpen(x.need.key); } }} />
        ) : (
          <Placeholder>{rows.length ? 'Nothing matches.' : 'Nothing that goes over uses a field yet. Decide what moves in the plan, and type in the rules of lists and programs: their fields show here.'}</Placeholder>
        )}
        {chosen.state === 'none' && rows.some((r) => r.hows.some((h) => h === 'text' || h === 'decision')) && <div style={{ padding: '10px 18px' }}><Hint tone="amber">This org has no data graph on the Unified Individual, so no text or decision can use a field yet.</Hint></div>}
      </div>
    </>
  );
}

/** Which graph messages use. Salesforce doesn't say which one is the default. */
export function GraphChoice({ desk, always }: { desk: Desk; always?: boolean }) {
  const { chosen } = desk.data.needs;
  const { cloud } = desk.data;
  if (!cloud || !chosen.options.length || (!always && chosen.state !== 'ask' && chosen.state !== 'gone')) return null;
  return (
    <div style={{ padding: always ? 0 : '12px 18px 14px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <Select plain label="The data graph messages use" value={chosen.graph?.name ?? ''} onChange={(name) => setData(desk, (d, at) => ({ ...d, graphs: { ...d.graphs, [cloud.orgId]: { name, at } } }))} options={[{ value: '', label: 'Which graph do messages use?' }, ...chosen.options.map((g) => ({ value: g.name, label: g.label }))]} width={260} />
        <Hint tone={chosen.graph ? undefined : 'amber'}>{chosen.state === 'gone' ? 'The one chosen before isn’t in this org any more. ' : ''}The default is in Setup, Customer Engagement. Salesforce doesn’t let an app read it.</Hint>
      </div>
    </div>
  );
}

function Lone({ desk, lone }: { desk: Desk; lone: number }) {
  const said = dataOf(desk.m).prospects;
  const own = desk.data.cloud?.records.prospect !== undefined;
  const WHY: Record<ProspectsTo, string> = {
    lead: 'Create a lead for each before the switch, with Pardot’s “Create in CRM” or an import. They count as leads from then on.',
    prospect: `They go into the Prospect object, which the marketing data kit maps to the Individual and its contact points.${own ? '' : ' This org doesn’t have that object, or you can’t see it.'}`,
    leave: 'Nobody can write to them again. Export them first: there is no other copy after the account closes.',
  };
  return (
    <div style={{ padding: '12px 18px 14px' }}>
      <Note tone={said ? 'green' : 'amber'}>
        <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <span style={{ flex: '1 1 260px' }}>{lone.toLocaleString()} {lone === 1 ? 'prospect is' : 'prospects are'} neither a lead nor a contact, so only the old system knows {lone === 1 ? 'that person' : 'them'}. {said ? WHY[said.how] : 'What becomes of them?'}</span>
          <Select plain label="Prospects without a lead or contact" value={said?.how ?? ''} onChange={(how) => setData(desk, (d, at) => { const { prospects: _, ...rest } = d; return how ? { ...rest, prospects: { how: how as ProspectsTo, at } } : rest; })} options={[{ value: '', label: 'Choose…' }, ...(Object.keys(PROSPECTS_TO) as ProspectsTo[]).map((k) => ({ value: k, label: PROSPECTS_TO[k] }))]} width={210} />
        </span>
      </Note>
    </div>
  );
}

// ---------------------------------------------------------------------------
// One field
// ---------------------------------------------------------------------------

function One({ desk, row, onBack }: { desk: Desk; row: NeedRow; onBack: () => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const { m, data, info } = desk;
  const { need, place } = row;
  const { chosen, maybe } = data.needs;
  const by = useMemo(() => byKey(m), [m.sources]); // eslint-disable-line react-hooks/exhaustive-deps
  const said = dataOf(m).fields[need.key];
  const guess = maybe[need.key] ?? [];
  const v = VERDICT[row.verdict];
  // A thing of the plan starts with its source: `engagement:email:12`.
  const source: AssetSource = need.uses[0]?.asset.startsWith('engagement:') ? 'engagement' : 'pardot';
  const person = need.key.startsWith('prospect.') || (source === 'engagement' && !need.crm.length) || need.crm.some((c) => c.object === 'Lead' || c.object === 'Contact');
  const choose = (object: 'Lead' | 'Contact', field: string) =>
    setData(desk, (d, at) => ({ ...d, fields: { ...d.fields, [need.key]: { crm: [...need.crm.filter((c) => c.object !== object), ...(field ? [{ object, field }] : [])].sort((a, b) => b.object.localeCompare(a.object)), at } } }));
  const back = () => setData(desk, (d) => { const { [need.key]: _, ...fields } = d.fields; return { ...d, fields }; });
  const family: FamilyField = { key: need.key, label: need.label, name: need.from.field, names: [], forms: 0, type: need.from.type ?? 'text', multi: false, required: false, hidden: false, unasked: [], said: [], options: [], consent: false };
  const make = (object: string) => act.askPage({ what: 'newFields', view: 'fields', object, rows: [rowFor(family)] });
  const pick = (object: 'Lead' | 'Contact', of?: ObjectInfo) => (
    <Labeled label={object === 'Lead' ? 'On leads' : 'On contacts'}>
      <Select plain label={object === 'Lead' ? 'On leads' : 'On contacts'} value={need.crm.find((c) => c.object === object)?.field ?? ''} onChange={(f) => choose(object, f)} options={[{ value: '', label: of ? 'No field' : 'Fields not read' }, ...(of?.fields ?? []).map((f) => ({ value: f.name, label: `${f.label} (${f.name})` })).sort((a, b) => a.label.localeCompare(b.label))]} width="100%" />
    </Labeled>
  );
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: `1px solid ${t.divider}` }}>
        <SecondaryButton onClick={onBack} style={{ height: 28 }}><ArrowLeft size={13} strokeWidth={2} aria-hidden /> All fields</SecondaryButton>
        <h2 style={{ flex: '1 1 160px', minWidth: 0, margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{need.label}</h2>
        <Badge tone={v.tone}>{v.words}</Badge>
        {data.cloud && <PictureButton pic={needPicture(row, data.cloud, chosen)} title={`The way of ${need.label}`} org={desk.org.name} />}
      </div>
      <div style={scrolls}>
        <span style={{ fontSize: 13, lineHeight: 1.5 }}><strong style={{ fontWeight: 600 }}>{AT[place.at]}{place.split ? ', in two places' : ''}.</strong> {place.notes.join(' ')}{place.merge && <> A text writes <code style={{ fontFamily: t.mono, fontSize: 12 }}>{`{{${place.merge}}}`}</code>.</>}{place.at === 'graph' && !place.merge && ' It’s picked in the editor, not written: one person can have several.'}</span>
        {bringable(row) && <div><SecondaryButton onClick={() => desk.onPart('bring')} style={{ height: 26, fontSize: 12.5 }}>Bring it in</SecondaryButton></div>}
        {place.at === 'model' && !place.split && row.hows.some((h) => h === 'text' || h === 'decision') && <div><SecondaryButton onClick={() => desk.onPart('graph')} style={{ height: 26, fontSize: 12.5 }}>Put it in a new data graph</SecondaryButton></div>}
        {place.at === 'source' && !need.crm.length && (
          <Note tone="amber">
            <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <span style={{ flex: '1 1 240px' }}>{source === 'engagement' ? `To keep its values: bring “${need.from.object}” into Data Cloud, or make a Salesforce field on leads and contacts and import them into it before the switch.` : `To keep its values: make a Salesforce field on leads and contacts, map it in ${SOURCE_NAMES.pardot}, and let it sync before the switch.`}</span>
              <SecondaryButton onClick={() => make('Lead')} style={{ height: 26, fontSize: 12.5 }}>New lead field</SecondaryButton>
              <SecondaryButton onClick={() => make('Contact')} style={{ height: 26, fontSize: 12.5 }}>New contact field</SecondaryButton>
            </span>
          </Note>
        )}
        {guess.length > 0 && !said && (
          <Note tone="amber">
            <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <span style={{ flex: '1 1 240px' }}>{guess.map((g) => `${g.object}.${g.field}`).join(' and ')} {guess.length === 1 ? 'looks' : 'look'} like it, by label or type. Is it the same?</span>
              <SecondaryButton onClick={() => setData(desk, (d, at) => ({ ...d, fields: { ...d.fields, [need.key]: { crm: [...need.crm, ...guess], at } } }))} style={{ height: 26, fontSize: 12.5 }}>Yes, use {guess.length === 1 ? 'it' : 'them'}</SecondaryButton>
            </span>
          </Note>
        )}
        {person && (
          <Section title="The same value in Salesforce" aside={said ? 'Chosen' : 'By name'}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>{pick('Lead', info.lead)}{pick('Contact', info.contact)}</div>
            {said && <div><SecondaryButton onClick={back} style={{ height: 26, fontSize: 12.5 }}>Back to what fits by name</SecondaryButton></div>}
          </Section>
        )}
        {place.spots.length > 0 && (
          <Section title="Where each side is">
            <Grid
              head={['Salesforce', 'Where it is', 'Stream', 'Goes to']}
              rows={place.spots.map((s) => ({ key: s.object, cells: [`${s.object}.${s.field}`, <span key="a" title={s.why}>{AT[s.at]}</span>, s.stream ?? '', <span key="l">{s.landings.map((l) => `${objectWords(l.object, data.cloud?.models.got ?? null)}: ${l.field}${l.joined ? '' : ' (not joined)'}`).join(', ')}</span>] }))}
            />
          </Section>
        )}
        <Section title="What uses it" aside={count(new Set(need.uses.map((u) => u.asset)).size, 'thing', 'things')}>
          <Grid
            head={['Name', 'For', 'Has to be', 'Enough?']}
            rows={need.uses.slice(0, 100).map((u) => {
              const a = by.get(u.asset);
              const e = enoughFor(place, u.how, chosen);
              const x = VERDICT[e === null ? 'unknown' : e ? 'ok' : 'missing'];
              return { key: `${u.asset} ${u.how}`, cells: [a ? <Link key="n" onClick={() => desk.onShow(a)}>{a.name}</Link> : u.asset, FOR[u.how], HAS_TO_BE[u.how], <Badge key="e" tone={x.tone}>{x.words}</Badge>] };
            })}
          />
        </Section>
      </div>
    </>
  );
}
