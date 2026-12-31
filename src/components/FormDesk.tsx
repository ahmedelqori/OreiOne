// The Form Handlers page: every form of Marketing Cloud Next with the flow behind it, what the checks found
// (lib/form-desk.ts), real submissions to try it (FormDeskTry.tsx) and what the website needs (FormDeskSite.tsx).

import { ArrowLeft, ExternalLink, FileDown, RefreshCw, Send } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { each } from '../lib/direct';
import { check, checkSheets, flowsOf, unreadFlows, versionOf, WEIGHT, withoutForm, worst, type Checked, type DeskFlow, type DeskForm, type Facts, type Runs, type Weight } from '../lib/form-desk';
import type { Shape } from '../lib/form-desk-flow';
import { loadDesk, loadFacts, loadFields, loadRuns, type Desk } from '../lib/form-desk-load';
import type { HandlerField } from '../lib/form-desk-try';
import { resultName } from '../lib/soql';
import type { ToneKey } from '../lib/orgs';
import { refreshProps } from '../lib/refresh';
import { errorText, type Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { full } from './ConsentParts';
import { Hint, Note } from './DataIO';
import { FlowCopy } from './FlowCopy';
import { FormSite } from './FormDeskSite';
import { FormTry } from './FormDeskTry';
import { Grid } from './Loyalty';
import { count, named } from './MigrateParts';
import { NoConnection, PageShell, Placeholder, RunError, SHEETS, ToolButton, Working } from './Page';
import { ago, Badge, SearchField, Section, Select, Tabs } from './Panels';
import { IconButton, sheet, Spinner } from './ui';

const TONE: Record<Weight, ToneKey> = { loses: 'red', wrong: 'amber', know: 'slate' };

export function FormDeskView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Form Handlers" org={null}>
        <NoConnection what="check its forms" />
      </PageShell>
    );
  return <FormDesk key={active.username} visible={visible} org={active} />;
}

/** What was read about one form with one of its flows. */
export interface Read {
  fields: HandlerField[] | null;
  facts: Facts;
  /** The flow, with the ones it calls. */
  shape: Shape | null;
}
const keyOf = (form: DeskForm, flow: DeskFlow) => `${form.variant} ${flow.id}`;

function FormDesk({ visible, org }: { visible: boolean; org: Org }) {
  const { t, mac } = useUi();
  const { act } = useStore();
  const [tick, setTick] = useState(0);
  const [desk, setDesk] = useState<Desk | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(true);
  const [runs, setRuns] = useState<{ by: Map<string, Runs>; why: string } | null>(null);
  const [read, setRead] = useState<Map<string, Read>>(new Map());
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  /** The flows to copy to another org. */
  const [copying, setCopying] = useState<string[] | null>(null);

  useEffect(() => {
    let stop = false;
    setError(null);
    setBusy(true);
    (async () => {
      const d = await loadDesk(org);
      if (stop) return;
      setDesk(d);
      setRead(new Map());
      setRuns(null);
      loadRuns(org, d.flows).then((r) => !stop && setRuns(r), (e: unknown) => !stop && setRuns({ by: new Map(), why: errorText(e) }));
      const pairs = d.forms.flatMap((form) => flowsOf(form, d.flows).map((flow) => ({ form, flow })));
      await each(pairs, 2, async ({ form, flow }) => {
        let fields: HandlerField[] | null = null;
        let why = 'No field was found in it.';
        try {
          fields = await loadFields(org, form.variant);
        } catch (e) {
          why = errorText(e);
        }
        const facts = await loadFacts(org, d, flow, fields?.length ? fields.map((f) => f.name) : null, why);
        const shape = versionOf(flow)?.shape ?? null;
        if (!stop) setRead((m) => new Map(m).set(keyOf(form, flow), { fields, facts, shape: shape && { ...shape, called: facts.subflows } }));
      }, () => stop);
    })().catch((e: unknown) => !stop && setError(e)).finally(() => !stop && setBusy(false));
    return () => {
      stop = true;
    };
  }, [org.username, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const checked = useMemo(() => {
    const out = new Map<string, Checked>();
    for (const form of desk?.forms ?? []) for (const flow of flowsOf(form, desk!.flows)) { const r = read.get(keyOf(form, flow)); if (r) out.set(keyOf(form, flow), check(flow, form.status === 'Published', r.facts, runs?.by.get(flow.id) ?? null)); }
    return out;
  }, [desk, read, runs]);

  const form = desk?.forms.find((f) => f.variant === open);
  const all = () => (desk?.forms ?? []).flatMap((f) => flowsOf(f, desk!.flows).flatMap((flow) => { const c = checked.get(keyOf(f, flow)); return c ? [{ form: f.name, flow: flow.label, checked: c }] : []; }));
  const save = () => {
    const list = { name: 'Forms', columns: ['Form', 'Kind', 'State', 'Flow', 'Flow state', 'Submissions', 'Failed', 'Counted', 'Last submission', 'Worst finding'], rows: (desk?.forms ?? []).map((f) => { const l = lineOf(f, desk!, runs, checked); return [f.name, f.handler ? 'Form handler' : 'Form', f.status, l.flows.map((x) => x.label).join(', ') || l.none, l.flows.map(stateOf).join(', '), l.runs?.count ?? null, l.runs?.failed ?? null, l.runs ? (l.runs.all ? 'In all' : 'Last 30 days') : '', l.runs?.last ?? '', l.weight ? WEIGHT[l.weight] : l.checked ? 'Nothing found' : 'Not checked']; }) };
    void act.saveWorkbook(resultName(`Form handlers ${org.name}`, new Date()), [list, ...checkSheets(all())]);
  };
  return (
    <PageShell
      visible={visible}
      title="Form Handlers"
      org={org}
      bare
      right={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {!form && !copying && !!desk?.forms.length && <SearchField value={search} onChange={setSearch} placeholder="Find a form or a flow" width={190} />}
          <ToolButton Icon={FileDown} onClick={save} disabled={!desk || busy} title="The forms, the findings and the identifiers, as an Excel file">Excel</ToolButton>
          <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Read the forms again' })} onClick={() => setTick((n) => n + 1)} disabled={busy}>{busy ? <Spinner size={13} /> : <RefreshCw size={14} />}</IconButton>
        </div>
      }
    >
      {copying && <FlowCopy org={org} names={copying} back={form ? form.name : 'All forms'} onBack={() => setCopying(null)} />}
      <div style={{ ...SHEETS, ...(copying ? { display: 'none' } : {}) }}>
        <div style={{ ...sheet(t), flex: 1 }}>
          {error !== null ? <div style={{ padding: '14px 18px' }}><RunError error={error} org={org} onRetry={() => setTick((n) => n + 1)} /></div>
            : !desk ? <><Working /><Placeholder>Reading the forms and their flows…</Placeholder></>
            : form ? <Detail key={form.variant} org={org} visible={visible} desk={desk} form={form} read={read} checked={checked} runs={runs} onBack={() => setOpen(null)} onCopy={setCopying} />
            : <List org={org} desk={desk} runs={runs} checked={checked} search={search} onOpen={setOpen} onCopy={setCopying} />}
        </div>
      </div>
    </PageShell>
  );
}

const stateOf = (f: DeskFlow) => (f.active ? `Active, version ${f.active.number || '?'}${f.draft ? '; a newer draft waits' : ''}` : 'Draft');
/** One form's line: its flows, and the worst of what was found in any of them. */
function lineOf(form: DeskForm, desk: Desk, runs: { by: Map<string, Runs> } | null, checked: ReadonlyMap<string, Checked>) {
  const flows = flowsOf(form, desk.flows);
  const done = flows.flatMap((f) => checked.get(keyOf(form, f)) ?? []);
  const unsure = desk.flowsWhy || unreadFlows(desk.flows).length > 0;
  const none = flows.length ? '' : unsure ? 'Not known' : 'No flow';
  const counts = flows.flatMap((f) => runs?.by.get(f.id) ?? []);
  return {
    flows, none, checked: flows.length > 0 && done.length === flows.length && done.some((c) => c.looked.length > 0),
    // Without a flow, what's sent goes nowhere.
    weight: worst(done.flatMap((c) => c.findings)) ?? (none === 'No flow' ? (form.status === 'Published' ? 'loses' as const : 'know' as const) : null),
    findings: done.reduce((n, c) => n + c.findings.length, 0),
    runs: counts.length ? { count: counts.reduce((n, c) => n + c.count, 0), failed: counts.reduce((n, c) => n + c.failed, 0), last: counts.map((c) => c.last).sort().at(-1) ?? '', all: counts.some((c) => c.all) } : null,
  };
}

function List({ org, desk, runs, checked, search, onOpen, onCopy }: { org: Org; desk: Desk; runs: { by: Map<string, Runs>; why: string } | null; checked: ReadonlyMap<string, Checked>; search: string; onOpen: (variant: string) => void; onCopy: (flows: string[]) => void }) {
  const { t } = useUi();
  const lines = desk.forms.map((form) => ({ form, ...lineOf(form, desk, runs, checked) }));
  const find = search.trim().toLowerCase();
  const shown = lines.filter((l) => !find || [l.form.name, ...l.flows.flatMap((f) => [f.label, f.api])].some((x) => x.toLowerCase().includes(find)));
  const bad = lines.filter((l) => l.weight === 'loses').length;
  const reading = lines.some((l) => l.flows.some((f) => !checked.has(keyOf(l.form, f))));
  const unread = unreadFlows(desk.flows);
  const orphans = withoutForm(desk.forms, desk.flows);
  if (!desk.forms.length) return <Placeholder>{org.name} has no forms or form handlers of Marketing Cloud Next that you can see.</Placeholder>;
  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, padding: '14px 18px 18px' }}>
      <Hint>{count(desk.forms.length, 'form', 'forms')}{reading ? ', checking them…' : bad ? <>, <strong style={{ fontWeight: 600, color: t.text }}>{bad} where people can get lost</strong></> : ', none where the checks found that people get lost'}. Click one to see why, to try it, and for its website code.</Hint>
      {desk.flowsWhy && <Note tone="amber">The org’s flows couldn’t be read, so this page can’t say which form has one: {desk.flowsWhy}</Note>}
      {unread.length > 0 && <Note tone="amber">{named(unread.map((f) => f.label))} couldn’t be read. A form without a flow below may belong to {unread.length === 1 ? 'it' : 'one of them'}. {unread[0]!.active?.why || unread[0]!.draft?.why}</Note>}
      {runs?.why && <Note tone="amber">The last 30 days couldn’t be counted, because Data Cloud didn’t answer. Salesforce’s own count since the start shows instead, where there is one. {runs.why}</Note>}
      {shown.length ? (
        <Grid
          head={['Form', 'Checks', 'Submissions, 30 days', 'Flow', 'State', '']}
          right={[2]}
          rows={shown.map((l) => ({
            key: l.form.variant,
            onClick: () => onOpen(l.form.variant),
            cells: [
              <button key="n" type="button" className="od-idlink" title={l.form.name} onClick={(e) => { e.stopPropagation(); onOpen(l.form.variant); }} style={{ display: 'block', maxWidth: 230, padding: 0, border: 0, background: 'none', color: t.text, font: 'inherit', textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis' }}>{l.form.name}<span style={{ display: 'block', fontSize: 11.5, color: t.text2 }}>{l.form.handler ? 'Form handler' : 'Form'}{l.form.status === 'Published' ? '' : `, ${l.form.status.toLowerCase()}`}</span></button>,
              l.weight ? <span key="w"><Badge tone={TONE[l.weight]}>{WEIGHT[l.weight]}</Badge>{l.findings > 1 && <span style={{ marginLeft: 8, color: t.text2 }}>{l.findings} findings</span>}</span> : l.checked ? <Badge key="w" tone="green">Nothing found</Badge> : l.flows.length ? (reading ? <Spinner key="w" size={11} /> : 'Not checked') : '',
              !l.flows.length ? '' : !runs ? '…' : !l.runs ? 'Not known' : <span key="c">{l.runs.count.toLocaleString()}{l.runs.failed > 0 && <Badge tone="red" style={{ marginLeft: 8 }}>{l.runs.failed.toLocaleString()} failed</Badge>}{l.runs.all && <span style={{ color: t.text2 }}> in all</span>}</span>,
              l.none ? <Badge key="f" tone={l.none === 'No flow' ? (l.form.status === 'Published' ? 'red' : 'gray') : 'amber'}>{l.none}</Badge> : l.flows.length > 1 ? <span key="f" title={l.flows.map((f) => f.label).join(', ')}>{l.flows.length} flows</span> : full(l.flows[0]!.label),
              l.flows.length ? <span key="s">{l.flows.some((f) => f.active) ? 'Active' : 'Draft'}{l.flows.some((f) => f.active && f.draft) && <span style={{ color: t.text2 }}>, newer draft</span>}</span> : '',
              l.flows.length > 0 && <IconButton key="c" label="Copy its flow to another org…" onClick={(e) => { e.stopPropagation(); onCopy(l.flows.map((f) => f.api)); }}><Send size={13} strokeWidth={2} /></IconButton>,
            ],
          }))}
        />
      ) : <Placeholder>No form or flow has “{search}” in its name.</Placeholder>}
      {orphans.length > 0 && <Hint tone="amber">{count(orphans.length, 'flow listens', 'flows listen')} to a form that isn’t in this list: {named(orphans.map((f) => f.label), 6)}. The form was deleted, or you can’t see it.</Hint>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// One form
// ---------------------------------------------------------------------------

type Tab = 'findings' | 'ids' | 'try' | 'site';

function Detail({ org, visible, desk, form, read, checked, runs, onBack, onCopy }: { org: Org; visible: boolean; desk: Desk; form: DeskForm; read: ReadonlyMap<string, Read>; checked: ReadonlyMap<string, Checked>; runs: { by: Map<string, Runs> } | null; onBack: () => void; onCopy: (flows: string[]) => void }) {
  const { t } = useUi();
  const { act } = useStore();
  const flows = flowsOf(form, desk.flows);
  const [chosen, setChosen] = useState('');
  const flow = flows.find((f) => f.id === chosen) ?? flows[0];
  const [tab, setTab] = useState<Tab>('findings');
  const r = flow && read.get(keyOf(form, flow));
  const c = flow && checked.get(keyOf(form, flow));
  const v = flow && versionOf(flow);
  const n = flow && runs?.by.get(flow.id);
  const openFlow = (id: string) => act.tool(org, cmd.openRecord(org.target, `builder_platform_interaction/flowBuilder.app?flowId=${id}`), (b, target) => b.orgOpen(target, 'flow', false, id)).catch((e: unknown) => act.toast(`Couldn’t open the flow: ${errorText(e)}`, 'error'));
  const opened = useRef(new Set<Tab>());
  opened.current.add(tab);
  const panel = (key: Tab, body: ReactNode) => opened.current.has(key) && <div key={key} role="tabpanel" style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: tab === key ? 'flex' : 'none', flexDirection: 'column', gap: 16, padding: '14px 18px 20px' }}>{body}</div>;
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 18px 0', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <IconButton label="All forms" onClick={onBack}><ArrowLeft size={15} /></IconButton>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, paddingTop: 3 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, lineHeight: 1.35, overflowWrap: 'anywhere' }}>{form.name}</h2>
            <Hint>
              {form.handler ? 'Form handler' : 'Form'}, {form.status.toLowerCase()}
              {flow ? <> · {flow.label} · {stateOf(flow)}{v?.changed && `, changed ${ago(v.changed)}`}{n && <> · {count(n.count, 'submission', 'submissions')} {n.all ? 'in all' : 'in 30 days'}, {n.failed.toLocaleString()} failed{n.last && `, the last one ${ago(n.last)}`}</>}</> : ' · no flow found'}
            </Hint>
          </div>
          {flow && <ToolButton Icon={Send} onClick={() => onCopy([flow.api])}>Copy to another org…</ToolButton>}
          {v && <ToolButton Icon={ExternalLink} onClick={() => void openFlow(v.id)} title="Open it in Flow Builder">Open the flow</ToolButton>}
        </div>
        {flows.length > 1 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <Hint tone="amber">{flows.length} flows start with this form.</Hint>
            <Select plain label="Flow" value={flow!.id} onChange={setChosen} options={flows.map((f) => ({ value: f.id, label: `${f.label} (${f.active ? 'active' : 'draft'})` }))} />
          </div>
        )}
        <Tabs line items={[{ key: 'findings', label: 'Checks', count: c?.findings.length, tone: c && worst(c.findings) ? TONE[worst(c.findings)!] : undefined }, ...(c?.ids ? [{ key: 'ids' as const, label: 'Identifiers', count: c.ids.values.length }] : []), { key: 'try', label: 'Try it' }, { key: 'site', label: 'For the website' }]} value={tab} onChange={setTab} label="This form" />
      </div>
      {!flow ? <div style={{ padding: '14px 18px' }}>{unreadFlows(desk.flows).length || desk.flowsWhy ? <Note tone="amber">Some flows couldn’t be read, so this page can’t say whether one belongs to this form.</Note> : <Note tone={form.status === 'Published' ? 'red' : 'amber'}>No flow starts with this form, so what a visitor sends is saved nowhere. Make a flow for it in Flow Builder{form.handler ? '. A form handler can’t be published without one.' : '.'}</Note>}</div>
        : !r || !c ? <><Working /><Placeholder>Checking the flow…</Placeholder></>
        : (
          <>
            {panel('findings', <Findings c={c} />)}
            {c.ids && panel('ids', <Ids c={c} />)}
            {panel('try', r.shape && r.fields ? <FormTry key={flow.id} org={org} visible={visible && tab === 'try'} form={form} active={!!flow.active} shape={r.shape} fields={r.fields} facts={r.facts} ids={c.ids} /> : <Cannot what="try it" />)}
            {panel('site', r.shape && r.fields ? <FormSite org={org} form={form} shape={r.shape} fields={r.fields} facts={r.facts} ids={c.ids} /> : <Cannot what="write its code" />)}
          </>
        )}
    </>
  );
}
const Cannot = ({ what }: { what: string }) => <Note tone="amber">The form’s fields or its flow couldn’t be read, so this page can’t {what}. Refresh to try again.</Note>;

function Findings({ c }: { c: Checked }) {
  const { t, tone } = useUi();
  return (
    <>
      {!c.findings.length && c.looked.length > 0 && <Note tone="green">The checks found nothing wrong. A real submission is the only proof: try it.</Note>}
      {(['loses', 'wrong', 'know'] as const).map((w) => {
        const these = c.findings.filter((f) => f.weight === w);
        return these.length > 0 && (
          <Section key={w} title={WEIGHT[w]} aside={these.length}>
            {these.map((f, i) => (
              <article key={i} style={{ display: 'flex', flexDirection: 'column', gap: 3, padding: '9px 12px', borderRadius: 8, borderLeft: `3px solid ${tone(TONE[w])[2]}`, background: t.codeBg, fontSize: 13, lineHeight: 1.45, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>
                <strong style={{ fontWeight: 600 }}>{f.what}</strong>
                {f.where.length > 0 && <span style={{ fontSize: 12, color: t.text2 }}>{f.where.length === 1 ? 'Step' : 'Steps'}: {f.where.length > 9 ? `${f.where.slice(0, 8).join(', ')} and ${f.where.length - 8} more` : f.where.join(', ')}</span>}
                <span>{f.means}</span>
                <span style={{ color: t.text2 }}>{f.fix}</span>
              </article>
            ))}
          </Section>
        );
      })}
      {c.not.length > 0 && <Section title="Not checked" aside={c.not.length}>{c.not.map((n) => <Hint key={n.what} tone="amber">{n.what}: {n.why}</Hint>)}</Section>}
      {c.looked.length > 0 && <Section title="Looked at"><Hint>{c.looked.join(' · ')}. It reads the flow, it doesn’t run it: a value made by a formula, a validation rule or a duplicate rule only shows in a real submission.</Hint></Section>}
    </>
  );
}

function Ids({ c }: { c: Checked }) {
  const ids = c.ids!;
  return (
    <>
      <Hint>The website sends the identifier in <strong style={{ fontWeight: 600 }}>{ids.input}</strong>. {ids.field ? `The flow looks up the campaign whose ${ids.field} is the same.` : 'The flow looks up no campaign with it: this is the answer it tells most groups apart with.'}</Hint>
      {!ids.values.length && <Placeholder>The flow compares it with nothing: each one is only looked up as a campaign.</Placeholder>}
      {ids.values.length > 0 && (
        <Grid
          head={['Identifier', 'Outcome', 'Campaign', 'Member status', 'Fixed values']}
          rows={ids.values.map((v) => ({
            key: v.value,
            cells: [full(v.value), full(v.outcomes.map((o) => o.label).join(', ')), v.campaign ? full(v.campaign.name) : v.campaign === null ? <Badge key="c" tone="amber">None</Badge> : ids.field ? 'Not checked' : '', v.status, <span key="f" title={v.fixed.map(([n, x]) => `${n} = ${x}`).join('\n')}>{v.fixed.map(([, x]) => x).join(', ')}</span>],
          }))}
        />
      )}
    </>
  );
}
