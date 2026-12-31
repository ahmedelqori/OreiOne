// The flow of a family of forms: as a picture, in words and as a file, checked by Salesforce and sent as a draft.
// Then what the people behind the website change.

import { Copy, ExternalLink, FileDown, Rocket, ShieldCheck } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { assetKey, type Asset } from '../lib/assets';
import type { DeployInfo } from '../lib/deploy';
import { queryAll } from '../lib/direct';
import { choiceOf } from '../lib/migration';
import { passesOf, type KnownHere } from '../lib/migration-family';
import { flowName, LONGEST_ANSWER, pageRows, submitAddress, type Family, type FamilyField, type Mapped } from '../lib/migration-forms';
import { ASSIGN_FLOW, assignXml, flowWords, flowXml, specOf } from '../lib/migration-flow';
import { brokenFlows, lit, type FormDetail } from '../lib/migration-load';
import { newestVersion } from '../lib/org-version';
import type { Cell } from '../lib/soql';
import { errorText } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { CodeBox, useRead } from './ConsentParts';
import { Hint, Labeled, Note, Step } from './DataIO';
import { cancelled, useConfirm } from './Direct';
import { FlowPicture, readPair } from './FlowPicture';
import { Grid } from './Loyalty';
import type { SetFamily } from './MigrateForms';
import { count, named, Steps, Typed, type Desk } from './MigrateParts';
import { copyItems, MenuButton, RunError, saveItems, ToolButton, useTableExport } from './Page';
import { Section, Tabs } from './Panels';
import { progress, useDeploys } from './Rename';
import { PrimaryButton, SecondaryButton, Spinner } from './ui';

type Look = 'picture' | 'words' | 'file';

export function FlowStep({ desk, f, form, list, here, chosen, set }: { desk: Desk; f: Family; form: string; list: Mapped[] | undefined; here: KnownHere | null; chosen: FormDetail | undefined; set: SetFamily }) {
  const { org, ground } = desk;
  const { act } = useStore();
  const deploy = useDeploys(org);
  const [ask, dialog] = useConfirm(org, 'This adds a flow, as a draft. It does nothing until someone activates it.');
  const [look, setLook] = useState<Look>('picture');
  const [busy, setBusy] = useState<{ what: 'check' | 'send'; info: DeployInfo | null } | null>(null);
  const [checked, setChecked] = useState<{ xml: string; info: DeployInfo } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [sent, setSent] = useState('');
  /** What was sent and can't be used yet. */
  const [broken, setBroken] = useState<string[]>([]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const drafted = useMemo(() => (list ? specOf(f, form, list, chosen?.inputs.length ? chosen.inputs : null, ground.value?.targets.got ?? [], here) : null), [f, form, list, here, chosen, ground.value]);
  const spec = drafted?.spec ?? null;
  const xml = useMemo(() => (spec ? flowXml(spec) : ''), [spec]);
  const pair = useMemo(() => (xml ? readPair(null, xml) : null), [xml]);
  const flows = ground.value?.flows.got;
  // What was just sent counts, also before the org's list says so.
  const there = sent === f.flow || flows?.has(f.flow.toLowerCase());
  const free = () => { let n = 2; while (flows?.has(`${f.flow}_${n}`.toLowerCase())) n++; return `${f.flow}_${n}`; };
  const now = checked?.xml === xml ? checked.info : null;
  // The flow that assigns new leads: one for every family. It goes along when the org doesn't have it.
  const assign = !spec?.rules || !flows ? null : !flows.has(ASSIGN_FLOW.toLowerCase()) ? 'new' : flows.get(ASSIGN_FLOW.toLowerCase()) ? 'on' : 'off';

  const run = async (checkOnly: boolean) => {
    if (!spec) return;
    setBusy({ what: checkOnly ? 'check' : 'send', info: null });
    setError(null);
    try {
      const version = await newestVersion(org);
      const file = (name: string, text: string) => ({ type: 'Flow', name, path: `force-app/main/default/flows/${name}.flow-meta.xml`, base: null, text });
      const edits = [file(spec.name, xml), ...(assign === 'new' ? [file(ASSIGN_FLOW, assignXml())] : [])];
      const send = (confirmed: string | null) => deploy({ version, name: `Draft flow for ${f.name}`, edits, options: { checkOnly, testLevel: null, confirmed } }, (info) => alive.current && setBusy({ what: checkOnly ? 'check' : 'send', info }));
      const info = checkOnly ? await send(null) : await ask(send);
      if (!alive.current) return;
      setChecked({ xml, info });
      if (!checkOnly && info.success) {
        // Salesforce takes a flow that can't work, and only its status says so. When that can't be read, Flow Builder still shows it.
        const bad = await brokenFlows(org, edits.map((x) => x.name)).catch(() => []);
        if (!alive.current) return;
        setBroken(bad);
        setSent(spec.name);
        set({ sentTo: org.name });
        act.toast(`${spec.name} is in ${org.name}, as a draft`);
        desk.onReload();
      }
    } catch (e) {
      if (alive.current && !cancelled(e)) setError(e);
    } finally {
      if (alive.current) setBusy(null);
    }
  };
  const open = async (name: string) => {
    try {
      const id = String((await queryAll(org, `SELECT LatestVersionId FROM FlowDefinition WHERE DeveloperName = ${lit(name)}`, true))[0]?.LatestVersionId ?? '');
      if (!id) return act.toast(`${name} isn’t in ${org.name}`, 'error');
      await act.tool(org, cmd.openRecord(org.target, `builder_platform_interaction/flowBuilder.app?flowId=${id}`), (b, target) => b.orgOpen(target, 'flow', false, id));
    } catch (e) {
      act.toast(`Couldn’t open the flow: ${errorText(e)}`, 'error');
    }
  };
  if (!drafted) return <Step n={5} title="The flow" off />;
  return (
    <Step n={5} title="The flow" done={!!there} aside={<Hint>One for the whole family, always a draft</Hint>}>
      <Labeled label="API name" style={{ maxWidth: 420 }}><Typed label="Name of the flow" value={f.flow} onKeep={(flow) => set({ flow: flow && flowName(flow) })} /></Labeled>
      {drafted.stops.length > 0 && <Note tone="amber"><strong style={{ fontWeight: 600 }}>Before it can be written:</strong> {drafted.stops.join(' ')}</Note>}
      {drafted.notes.map((n) => <Hint key={n}>{n}</Hint>)}
      {spec && (
        <>
          <Tabs items={[{ key: 'picture', label: 'Picture' }, { key: 'words', label: 'In words' }, { key: 'file', label: 'File' }]} value={look} onChange={setLook} label="The flow" style={{ alignSelf: 'flex-start' }} />
          {look === 'picture' && pair && <div style={{ height: 460, display: 'flex', flexDirection: 'column', minWidth: 0 }}><FlowPicture pair={pair} names={{ old: '', new: spec.name }} /></div>}
          {look === 'words' && <Steps items={flowWords(spec)} />}
          {look === 'file' && <CodeBox label="the flow" text={xml} height={420} />}
          {look === 'file' && assign === 'new' && <Section title={ASSIGN_FLOW}><CodeBox label="the flow that assigns leads" text={assignXml()} height={220} /></Section>}
          {assign === 'new' && <Hint>A second small flow goes along, {ASSIGN_FLOW}. Salesforce doesn’t allow the assignment rules in a flow that a form starts, so this one runs them, for every family. Activate it first.</Hint>}
          {assign === 'off' && <Hint tone="amber">{ASSIGN_FLOW}, which runs the assignment rules, is in {org.name} but isn’t active. Activate it first: without it, the flow fails for every new lead.</Hint>}
          {there && (
            <Note tone={sent === spec.name && !broken.length ? 'green' : 'amber'}>
              {sent === spec.name && broken.length ? `Salesforce took the draft${broken.length > 1 ? 's' : ''}, but can’t use ${broken.join(' and ')} yet. Open ${broken.length > 1 ? 'them' : 'it'} in Flow Builder to see why, and put ${broken.length > 1 ? 'them' : 'it'} right there before you activate anything.` : sent === spec.name ? `${spec.name} is in ${org.name}, as a draft. Open it, look through it, and activate it there${f.kind === 'form-handler' ? ': that also publishes its form handler' : ' when its form is ready'}. Whoever activates it needs access to every field it fills. What fails later shows on the Journeys page.` : <>A flow named {spec.name} is in {org.name} already. A new version of a flow that’s active can stop its form, so this one needs a name of its own. <button type="button" className="od-idlink" onClick={() => set({ flow: free() })} style={{ padding: 0, border: 0, background: 'none', color: 'inherit', font: 'inherit', textDecoration: 'underline' }}>Use {free()}</button></>}
            </Note>
          )}
          {error !== null && <RunError error={error} org={org} />}
          {now?.success && now.checkOnly && <Note tone="green">Salesforce accepts it. Nothing was changed.</Note>}
          {now && !now.success && <Note tone="red">Salesforce refuses it, and nothing was changed. {now.failures.length ? now.failures.map((x) => x.problem).join(' ') : (now.errorMessage ?? '')}</Note>}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <SecondaryButton disabled={!!busy || there !== false} onClick={() => void run(true)}>{busy?.what === 'check' ? <Spinner size={12} /> : <ShieldCheck size={14} strokeWidth={2} aria-hidden />}{busy?.what === 'check' ? progress(busy.info) : 'Check'}</SecondaryButton>
            <PrimaryButton disabled={!!busy || there !== false || !now?.success || !now.checkOnly} onClick={() => void run(false)}>{busy?.what === 'send' ? <Spinner size={12} color="#fff" /> : <Rocket size={14} strokeWidth={2} aria-hidden />}{busy?.what === 'send' ? progress(busy.info) : `Send the draft to ${org.name}`}</PrimaryButton>
            <ToolButton Icon={FileDown} onClick={() => void act.saveFile(`${spec.name}.flow-meta`, 'xml', xml)}>Save the file</ToolButton>
            {there && <ToolButton Icon={ExternalLink} onClick={() => void open(spec.name)}>Open it in Flow Builder</ToolButton>}
            {!now && there === false && <Hint>The check is needed first. It changes nothing.</Hint>}
            {there === undefined && !ground.loading && <Hint tone="amber">The org’s flows couldn’t be read, so it can’t be sent. Save the file instead.</Hint>}
          </div>
        </>
      )}
      {dialog}
    </Step>
  );
}

// ---------------------------------------------------------------------------
// The website
// ---------------------------------------------------------------------------

function Lines({ of }: { of: string[] }) {
  const { t } = useUi();
  return <span style={{ display: 'block', whiteSpace: 'normal', overflowWrap: 'anywhere', fontFamily: t.mono, fontSize: 11.5, lineHeight: 1.55 }}>{of.map((x) => <span key={x} style={{ display: 'block' }}>{x}</span>)}</span>;
}

export function WebsiteStep({ desk, f, members, fields, chosen }: { desk: Desk; f: Family; members: Asset[]; fields: FamilyField[]; chosen: FormDetail | undefined }) {
  const { m, org } = desk;
  const { copy, save } = useTableExport(() => {});
  const version = useRead(org.username, () => newestVersion(org));
  const to = f.kind === 'form' ? '' : chosen?.key && version.value ? submitAddress(org.instanceUrl, version.value, chosen.key) : '';
  const rows = pageRows(members, fields, f.names, to, (a) => choiceOf(m, assetKey(a)).pages ?? '', passesOf(m, f, members));
  const unpaged = rows.filter((r) => !r.pages);
  const columns = ['Form', 'Pages', 'Address today', 'New address', 'Names to change', 'Hidden fields', 'Thank-you page'];
  const cells: Cell[][] = rows.map((r) => [r.form, r.pages, r.from, r.to, r.rename.join('\n'), r.hidden, r.thanks]);
  const title = `Website changes for ${f.name}`;
  return (
    <Step n={6} title="What the website changes" aside={<span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}><MenuButton Icon={Copy} label="Copy" items={copyItems((as) => copy(as, columns, cells, title))} /><MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, title, columns, cells))} /></span>}>
      <Hint>
        {f.kind === 'form'
          ? 'Put the new form on each page in place of the old one: publish it, and copy its code from the content builder.'
          : 'Each page sends to the new form handler and keeps its field names, but for the ones listed. In Marketing Cloud Next, the form handler shows the code to put on the page. The address is for a server that sends the fields itself, signed in: a browser can’t use it alone.'}
      </Hint>
      <Grid
        head={['Form and its pages', 'Names to change', 'Hidden fields']}
        rows={rows.map((r) => ({
          key: r.form,
          cells: [
            <span key="f" style={{ display: 'block', maxWidth: 270, padding: '2px 0', whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.45 }}>{r.form}{[r.pages, r.from && `Sends to ${r.from} today`].filter(Boolean).map((x) => <Hint key={x}><br />{x}</Hint>)}</span>,
            r.rename.length ? <Lines key="n" of={r.rename} /> : 'None',
            r.hidden ? <Lines key="h" of={r.hidden.split('\n')} /> : 'None',
          ],
        }))}
      />
      {fields.some((x) => /textarea/i.test(x.type)) && <Hint>Salesforce refuses the whole submission when one answer is longer than {LONGEST_ANSWER.toLocaleString()} characters. Give long text boxes maxlength="{LONGEST_ANSWER}".</Hint>}
      {to && <Section title="New address, for a server"><CodeBox label="the new address" text={to} /></Section>}
      {unpaged.length > 0 && <Hint tone="amber">Nobody noted the pages of {named(unpaged.map((r) => r.form))}. The source doesn’t know them: ask for them, and type them in the plan.</Hint>}
      {rows.some((r) => r.hidden.includes('(to fill in)')) && <Hint tone="amber">{count(rows.filter((r) => r.hidden.includes('(to fill in)')).length, 'form has', 'forms have')} a hidden field to fill in: its campaign isn’t a Salesforce campaign yet, or nobody typed the product, audience or type in the plan.</Hint>}
    </Step>
  );
}
