// The Flows page: the active org's flows with their versions, what to look at in
// each, and turning many off or clearing old versions at once (src/lib/flows.ts).

import { ExternalLink, Power, PowerOff, RefreshCw, ScanSearch, Send, Trash2, Workflow } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { each, queryAll, request } from '../lib/direct';
import { checkFlow, FLOWS, oldVersions, readFlows, typeName, VERSIONS, type Flow, type Problem, type Version } from '../lib/flows';
import type { Row } from '../lib/loyalty';
import { newestVersion } from '../lib/org-version';
import { plural } from '../lib/orgs';
import { errorText, type Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Hint, Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { cancelled, useSend } from './Direct';
import { FlowCopy } from './FlowCopy';
import { FlowDrawing, type Shown } from './FlowDrawing';
import { Loading } from './OrgInfoParts';
import { NoConnection, PageShell, PickHint, Placeholder, RunError, SHEETS, ToolButton } from './Page';
import { SearchField, Section, Select } from './Panels';
import { useRoomFor } from './RecordViewer';
import { cut } from './TaskParts';
import { IconButton, PrimaryButton, SecondaryButton, sheet, Switch } from './ui';

type Show = 'all' | 'on' | 'off' | 'old' | 'problems';
type Ask = { what: 'off' | 'on'; list: { flow: Flow; version: Version }[] } | { what: 'delete'; flows: Flow[] } | { what: 'deleteOne'; flow: Flow; version: Version };
interface Work {
  what: string;
  done: number;
  total: number;
  running: boolean;
  failed: { name: string; why: string }[];
  /** What was turned off, to turn back on. */
  undo?: { flow: Flow; version: Version }[];
}
const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export function FlowsView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Flows" org={null}>
        <NoConnection what="see its flows" />
      </PageShell>
    );
  return <Flows key={active.username} visible={visible} org={active} />;
}

function Flows({ visible, org }: { visible: boolean; org: Org }) {
  const { act } = useStore();
  const { t, tone } = useUi();
  const [flows, setFlows] = useState<Flow[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<Show>('all');
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState('');
  const [drawn, setDrawn] = useState<Shown | null>(null);
  /** The flows to copy to another org. */
  const [copying, setCopying] = useState<string[] | null>(null);
  /** By version ID: a changed flow has a new one. */
  const [checks, setChecks] = useState<Record<string, Problem[] | string>>({});
  const [ask, setAsk] = useState<Ask | null>(null);
  const [work, setWork] = useState<Work | null>(null);
  const stop = useRef(false);
  const [send, dialog] = useSend(org, 'This changes the automation people and integrations rely on.');

  const read = async () => {
    setError(null);
    try {
      const [a, b] = await Promise.all([queryAll(org, FLOWS, true), queryAll(org, VERSIONS, true)]);
      setFlows(readFlows(a, b));
    } catch (e) {
      setError(e);
    }
  };
  useEffect(() => {
    void read();
    return () => {
      stop.current = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Runs `job` for each, shows how far it is, and collects what failed. */
  const run = async <T,>(what: string, list: T[], name: (x: T) => string, atOnce: number, job: (x: T) => Promise<void>) => {
    stop.current = false;
    const failed: Work['failed'] = [];
    let done = 0;
    const say = (running: boolean) => setWork({ what, done, total: list.length, running, failed: [...failed] });
    say(true);
    await each(
      list,
      atOnce,
      async (x) => {
        try {
          await job(x);
        } catch (e) {
          if (cancelled(e)) stop.current = true;
          else failed.push({ name: name(x), why: errorText(e) });
        }
        done++;
        say(true);
      },
      () => stop.current,
    );
    say(false);
    return failed.length;
  };

  const version = (f: Flow) => f.on ?? f.versions[0];
  const check = async (list: Flow[]) => {
    const newest = Number(await newestVersion(org).catch(() => '0'));
    await run('Checked', list, (f) => f.label, 4, async (f) => {
      const v = version(f);
      try {
        const r = (await request(org, 'GET', `tooling/sobjects/Flow/${v.id}`)) as { Metadata?: Row };
        setChecks((was) => ({ ...was, [v.id]: r.Metadata ? checkFlow(r.Metadata, newest) : 'Salesforce doesn’t show what’s in this flow.' }));
      } catch (e) {
        setChecks((was) => ({ ...was, [v.id]: errorText(e) }));
        throw e;
      }
    });
  };
  const turn = async (list: { flow: Flow; version: Version }[], on: boolean) => {
    const changed: typeof list = [];
    // One at a time: Salesforce locks the flows while it changes one.
    await run(on ? 'Turned on' : 'Turned off', list, (x) => x.flow.label, 1, async (x) => {
      await send('PATCH', `tooling/sobjects/FlowDefinition/${x.flow.id}`, { Metadata: { activeVersionNumber: on ? x.version.number : 0 } });
      changed.push(x);
    });
    if (!on && changed.length) setWork((w) => w && { ...w, undo: changed });
    setMarked(new Set());
    await read();
  };
  const remove = async (list: { flow: Flow; version: Version }[], copy: boolean) => {
    if (copy) {
      const kept: unknown[] = [];
      const missed = await run('Copied', list, (x) => `${x.flow.label}, version ${x.version.number}`, 4, async (x) => {
        const r = (await request(org, 'GET', `tooling/sobjects/Flow/${x.version.id}`)) as Row;
        kept.push({ flow: x.flow.name, version: x.version.number, label: x.version.label, metadata: r.Metadata });
      });
      // Nothing goes without its copy.
      if (missed || stop.current || !(await act.saveFile(`Flow versions from ${org.name}`, 'json', JSON.stringify(kept, null, 2)))) return;
    }
    await run('Deleted', list, (x) => `${x.flow.label}, version ${x.version.number}`, 2, async (x) => void (await send('DELETE', `tooling/sobjects/Flow/${x.version.id}`)));
    setMarked(new Set());
    await read();
  };
  const open = (id: string, name: string) => {
    act.toast(`Opening ${name} in ${org.name}`);
    act.tool(org, cmd.openRecord(org.target, `builder_platform_interaction/flowBuilder.app?flowId=${id}`), (b, target) => b.orgOpen(target, 'flow', false, id)).catch((e) => act.toast(`Couldn’t open ${name}: ${errorText(e)}`, 'error'));
  };

  const found = (f: Flow) => checks[version(f).id];
  const q = search.trim().toLowerCase();
  const shown = useMemo(
    () =>
      (flows ?? []).filter((f) => {
        const c = checks[(f.on ?? f.versions[0]).id];
        if (q && !`${f.label} ${f.name}`.toLowerCase().includes(q)) return false;
        return show === 'all' || (show === 'on' ? !!f.on : show === 'off' ? !f.on : show === 'old' ? oldVersions(f, 0).length > 0 : Array.isArray(c) && c.length > 0);
      }),
    [flows, q, show, checks],
  );
  const chosen = shown.filter((f) => marked.has(f.id));
  const own = (chosen.length ? chosen : shown).filter((f) => !f.managed);
  const toOff = chosen.filter((f) => f.on && !f.managed);
  const toOn = chosen.filter((f) => !f.on && !f.managed);
  const old = own.reduce((n, f) => n + oldVersions(f, 0).length, 0);
  const one = flows?.find((f) => f.id === picked);
  const busy = !!work?.running;
  const allOn = shown.length > 0 && chosen.length === shown.length;
  const cell = { ...cut, padding: '0 10px 0 0' } as const;
  const body = useRef<HTMLDivElement | null>(null);
  const wide = useRoomFor(body, 980, true);
  const GRID = wide ? 'minmax(0, 2.2fr) minmax(0, 1fr) 92px 74px minmax(0, 1.2fr)' : 'minmax(0, 1fr) 72px';
  const box = { flex: '0 0 auto', width: 14, height: 14, margin: 0, accentColor: t.accent } as const;
  const problems = (f: Flow) => {
    const c = found(f);
    if (c === undefined) return null;
    if (typeof c === 'string') return <span style={{ color: t.text2 }}>Not checked</span>;
    const high = c.filter((p) => p.level === 'high').length;
    return high ? <span style={{ color: tone('amber')[1] }}>{plural(high, 'problem', 'problems')}</span> : c.length ? plural(c.length, 'tip', 'tips') : <span style={{ color: tone('green')[1] }}>Nothing found</span>;
  };
  return (
    <PageShell visible={visible} title="Flows" org={org} sub={flows ? `${plural(flows.length, 'flow', 'flows')}, ${flows.filter((f) => f.on).length} on` : undefined} bare right={<ToolButton Icon={RefreshCw} onClick={() => void read()} disabled={busy}>Refresh</ToolButton>}>
      {drawn && (
        <div style={SHEETS}>
          <div style={{ ...sheet(t), flex: '1 1 0' }}>
            <FlowDrawing key={drawn.version.id} org={org} start={drawn} flows={flows ?? []} onBack={() => setDrawn(null)} />
          </div>
        </div>
      )}
      {copying && <FlowCopy org={org} names={copying} back="All flows" onBack={() => setCopying(null)} />}
      <div ref={body} style={{ ...SHEETS, ...(drawn || copying ? { display: 'none' } : {}) }}>
        <div style={{ ...sheet(t), flex: '1 1 0' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 12px', borderBottom: `1px solid ${t.divider}` }}>
            <SearchField value={search} onChange={setSearch} placeholder="Find a flow" width={180} />
            <Select label="Show" value={show} onChange={setShow} width={164} options={[{ value: 'all', label: 'All flows' }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' }, { value: 'old', label: 'With old versions' }, { value: 'problems', label: 'With something found' }]} />
            <span style={{ flex: 1 }} />
            {chosen.length > 0 && own.length > 0 && <ToolButton Icon={Send} disabled={busy} onClick={() => setCopying(own.map((f) => f.name))}>Copy {own.length} to another org…</ToolButton>}
            {toOff.length > 0 && <ToolButton Icon={PowerOff} disabled={busy} onClick={() => setAsk({ what: 'off', list: toOff.map((flow) => ({ flow, version: flow.on! })) })}>Turn off {toOff.length}</ToolButton>}
            {toOn.length > 0 && <ToolButton Icon={Power} disabled={busy} onClick={() => setAsk({ what: 'on', list: toOn.map((flow) => ({ flow, version: flow.versions[0] })) })}>Turn on {toOn.length}</ToolButton>}
            <ToolButton Icon={Trash2} disabled={busy || !old} onClick={() => setAsk({ what: 'delete', flows: own })}>{old ? `Delete ${plural(old, 'old version', 'old versions')}` : 'No old versions'}</ToolButton>
            <ToolButton Icon={ScanSearch} disabled={busy || !own.length} onClick={() => void check(own)}>{chosen.length ? `Check ${own.length}` : `Check all ${own.length}`}</ToolButton>
          </div>
          {work && (
            <div role="status" style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '9px 16px', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 28 }}>
                <span style={{ flex: 1 }}>{work.what} {(work.done - work.failed.length).toLocaleString()} of {work.total.toLocaleString()}{work.failed.length > 0 && <span style={{ color: tone('red')[1] }}>, {work.failed.length} didn’t work</span>}{!work.running && work.done < work.total && '. Stopped.'}</span>
                {work.running ? <SecondaryButton onClick={() => (stop.current = true)} style={{ height: 28, fontSize: 12.5 }}>Stop</SecondaryButton> : (
                  <>
                    {work.undo && <SecondaryButton onClick={() => void turn(work.undo!, true)} style={{ height: 28, fontSize: 12.5 }}>Turn back on</SecondaryButton>}
                    <SecondaryButton onClick={() => setWork(null)} style={{ height: 28, fontSize: 12.5 }}>Done</SecondaryButton>
                  </>
                )}
              </div>
              {work.failed.slice(0, 5).map((f, i) => <span key={i} style={{ overflowWrap: 'anywhere', color: t.text2 }}><strong style={{ fontWeight: 600, color: t.text }}>{f.name}</strong> {f.why}</span>)}
              {work.failed.length > 5 && <Hint>And {work.failed.length - 5} more.</Hint>}
            </div>
          )}
          {error !== null ? (
            <div style={{ padding: 14 }}><RunError error={error} org={org} onRetry={() => void read()} /></div>
          ) : !flows ? (
            <div style={{ padding: '10px 16px' }}><Loading>Reading the flows of {org.name}…</Loading></div>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 16px', borderBottom: `1px solid ${t.divider}`, fontSize: 12, color: t.text2 }}>
                <input type="checkbox" aria-label="Pick every flow shown" checked={allOn} ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && !allOn; }} onChange={() => setMarked(allOn ? new Set() : new Set(shown.map((f) => f.id)))} style={box} />
                <div style={{ flex: 1, minWidth: 0, display: 'grid', gridTemplateColumns: GRID }}>
                  {['Flow', ...(wide ? ['Type'] : []), 'On', ...(wide ? ['Versions', 'Found'] : [])].map((h) => <span key={h}>{h}</span>)}
                </div>
              </div>
              <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '4px 6px' }}>
                {!shown.length && <Placeholder>{flows.length ? (show === 'problems' && !Object.keys(checks).length ? 'Check the flows first.' : 'No flows match.') : 'This org has no flows.'}</Placeholder>}
                {shown.map((f) => (
                  <div key={f.id} className={f.id === picked ? undefined : 'od-row'} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 10px', borderRadius: t.rowRadius, background: f.id === picked ? t.codeBg : undefined }}>
                    <input type="checkbox" aria-label={`Pick ${f.label}`} checked={marked.has(f.id)} onChange={() => setMarked((was) => (was.has(f.id) ? new Set([...was].filter((x) => x !== f.id)) : new Set([...was, f.id])))} style={box} />
                    <button type="button" aria-pressed={f.id === picked} onClick={() => setPicked(f.id)} style={{ flex: 1, minWidth: 0, display: 'grid', gridTemplateColumns: GRID, alignItems: 'center', minHeight: 36, padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 12.5, textAlign: 'left' }}>
                      <span title={f.name} style={{ ...cell, fontSize: 13, fontWeight: 500 }}>{f.label}{!wide && found(f) !== undefined && <span style={{ display: 'block', fontSize: 11.5, fontWeight: 400 }}>{problems(f)}</span>}</span>
                      {wide && <span style={{ ...cell, color: t.text2 }}>{f.managed ? 'From a package' : typeName(f.type)}</span>}
                      <span style={{ color: f.on ? tone('green')[1] : t.text2 }}>{f.on ? `Version ${f.on.number}` : 'Off'}</span>
                      {wide && <span style={{ color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{f.versions.length}</span>}
                      {wide && <span style={cell}>{problems(f)}</span>}
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
        {(wide || one) && <div style={{ ...sheet(t), flex: wide ? '0 0 360px' : '0 0 300px' }}>
          {one ? (
            <Detail key={one.id} f={one} found={found(one)} busy={busy} onCheck={() => void check([one])} onDraw={(v) => setDrawn({ flow: one, version: v })} onCopy={() => setCopying([one.name])} onOpen={(v) => open(v.id, one.label)} onTurn={(v, on) => setAsk({ what: on ? 'on' : 'off', list: [{ flow: one, version: v }] })} onDelete={(v) => setAsk({ what: 'deleteOne', flow: one, version: v })} />
          ) : (
            <PickHint title="Pick a flow">You’ll see it as a picture, its versions and what was found in it. A check reads the flow the way it’s saved in the org, so nothing has to be retrieved first.</PickHint>
          )}
        </div>}
      </div>
      {ask && (
        <Confirm
          ask={ask}
          org={org}
          onClose={() => setAsk(null)}
          onTurn={(list, on) => {
            setAsk(null);
            void turn(list, on);
          }}
          onDelete={(list, copy) => {
            setAsk(null);
            void remove(list, copy);
          }}
        />
      )}
      {dialog}
    </PageShell>
  );
}

function Detail({ f, found, busy, onCheck, onDraw, onCopy, onOpen, onTurn, onDelete }: { f: Flow; found: Problem[] | string | undefined; busy: boolean; onCheck: () => void; onDraw: (v: Version) => void; onCopy: () => void; onOpen: (v: Version) => void; onTurn: (v: Version, on: boolean) => void; onDelete: (v: Version) => void }) {
  const { t, tone } = useUi();
  const now = f.on ?? f.versions[0];
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 20, padding: '14px 18px 18px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{f.label}</h2>
        <span style={{ fontFamily: t.mono, fontSize: 11.5, color: t.text2, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{f.name}</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          {!f.managed && <PrimaryButton onClick={() => onDraw(now)} style={{ height: 28, fontSize: 12.5 }}><Workflow size={13} strokeWidth={2} aria-hidden /> Show as a picture</PrimaryButton>}
          <SecondaryButton onClick={() => onOpen(now)} style={{ height: 28, fontSize: 12.5 }}><ExternalLink size={13} strokeWidth={2} aria-hidden /> Open in Flow Builder</SecondaryButton>
          {!f.managed && <SecondaryButton onClick={onCopy} disabled={busy} style={{ height: 28, fontSize: 12.5 }}><Send size={13} strokeWidth={2} aria-hidden /> Copy to another org…</SecondaryButton>}
          {!f.managed && <SecondaryButton onClick={() => onTurn(now, !f.on)} disabled={busy} style={{ height: 28, fontSize: 12.5 }}>{f.on ? 'Turn off' : 'Turn on'}</SecondaryButton>}
        </div>
      </div>
      <Section title={`Found in version ${now.number}`}>
        {f.managed ? (
          <Hint>It’s from a package, so Salesforce doesn’t show what’s in it.</Hint>
        ) : found === undefined ? (
          <div><SecondaryButton onClick={onCheck} disabled={busy} style={{ height: 28, fontSize: 12.5 }}><ScanSearch size={13} strokeWidth={2} aria-hidden /> Check this flow</SecondaryButton></div>
        ) : typeof found === 'string' ? (
          <Note tone="amber">{found}</Note>
        ) : !found.length ? (
          <Hint>Nothing stood out.</Hint>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {found.map((p) => (
              <div key={p.what} style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 12.5, lineHeight: 1.45 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: p.level === 'high' ? tone('amber')[1] : t.text }}>{p.what}</span>
                <span>{p.why}</span>
                {p.where.length > 0 && <span style={{ color: t.text2, overflowWrap: 'anywhere' }}>{p.where.slice(0, 8).join(', ')}{p.where.length > 8 && ` and ${p.where.length - 8} more`}</span>}
              </div>
            ))}
          </div>
        )}
      </Section>
      <Section title="Versions" aside={f.versions.length}>
        <div>
          {f.versions.map((v) => {
            const on = v.id === f.on?.id;
            return (
              <div key={v.id} style={{ display: 'flex', alignItems: 'center', gap: 4, minHeight: 40, borderTop: `1px solid ${t.divider}`, fontSize: 12.5 }}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ fontWeight: on ? 600 : 500 }}>Version {v.number}</span>
                  {on && <span style={{ marginLeft: 8, color: tone('green')[1] }}>On</span>}
                  <span style={{ ...cut, display: 'block', fontSize: 12, color: t.text2 }}>{[day(v.modified), v.by].filter(Boolean).join(', ')}</span>
                </span>
                {!f.managed && <IconButton label={`Show version ${v.number} as a picture`} onClick={() => onDraw(v)}><Workflow size={13} strokeWidth={2} /></IconButton>}
                <IconButton label={`Open version ${v.number} in Flow Builder`} onClick={() => onOpen(v)}><ExternalLink size={13} strokeWidth={2} /></IconButton>
                {!f.managed && !on && (
                  <>
                    <IconButton label={`Turn on version ${v.number}`} disabled={busy} onClick={() => onTurn(v, true)}><Power size={13} strokeWidth={2} /></IconButton>
                    <IconButton label={`Delete version ${v.number}`} disabled={busy} onClick={() => onDelete(v)}><Trash2 size={13} strokeWidth={2} /></IconButton>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </Section>
    </div>
  );
}

function Confirm({ ask, org, onClose, onTurn, onDelete }: { ask: Ask; org: Org; onClose: () => void; onTurn: (list: { flow: Flow; version: Version }[], on: boolean) => void; onDelete: (list: { flow: Flow; version: Version }[], copy: boolean) => void }) {
  const { t } = useUi();
  const [keep, setKeep] = useState<'0' | '1' | '3' | '5'>('1');
  const [copy, setCopy] = useState(true);
  const list = ask.what === 'delete' ? ask.flows.flatMap((flow) => oldVersions(flow, Number(keep)).map((version) => ({ flow, version }))) : ask.what === 'deleteOne' ? [ask] : ask.list;
  const n = list.length;
  const flows = new Set(list.map((x) => x.flow.id)).size;
  const goes = ask.what === 'delete' || ask.what === 'deleteOne';
  const title = goes ? `Delete ${n === 1 ? 'one version' : plural(n, 'old version', 'old versions')}?` : `Turn ${ask.what} ${plural(n, 'flow', 'flows')}?`;
  const names = [...new Map(list.map((x) => [x.flow.id, x])).values()];
  return (
    <Modal labelledBy="flows-ask" onClose={onClose}>
      <DialogTitle id="flows-ask" title={title} sub={`On ${org.name}`} onClose={onClose} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '0 24px', fontSize: 13, lineHeight: 1.5 }}>
        {ask.what === 'delete' && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            Keep, of each flow’s old versions,
            <Select plain label="Keep" value={keep} onChange={setKeep} width={130} options={[{ value: '0', label: 'none' }, { value: '1', label: 'the newest' }, { value: '3', label: 'the newest 3' }, { value: '5', label: 'the newest 5' }]} />
          </label>
        )}
        <span>
          {goes
            ? 'Deleted versions can’t be brought back in Salesforce. The version that’s on, and any newer one, stays. Salesforce refuses versions that still have paused runs.'
            : ask.what === 'off'
              ? 'They stop running right away, for everyone. You can turn the same versions back on afterwards.'
              : 'They start running right away, for everyone. Each uses the version written here.'}
        </span>
        {n > 0 && (
          <div style={{ maxHeight: 180, overflowY: 'auto', padding: '4px 12px', borderRadius: t.rowRadius, background: t.codeBg, fontSize: 12.5 }}>
            {names.slice(0, 100).map((x) => {
              const mine = list.filter((y) => y.flow.id === x.flow.id).map((y) => y.version.number);
              return (
                <div key={x.flow.id} style={{ display: 'flex', gap: 12, padding: '4px 0' }}>
                  <span style={{ ...cut, flex: 1 }}>{x.flow.label}</span>
                  <span style={{ color: t.text2 }}>{mine.length > 3 ? `${mine.length} versions` : `version ${mine.join(', ')}`}</span>
                </div>
              );
            })}
            {names.length > 100 && <Hint>And {names.length - 100} more flows.</Hint>}
          </div>
        )}
        {goes && n > 0 && <Switch on={copy} onClick={() => setCopy(!copy)} title="Save a copy first" hint="One JSON file in Downloads with everything in those versions. If that doesn’t work, nothing is deleted." />}
        {!n && <Hint>With that, nothing is left to delete.</Hint>}
      </div>
      <Footer>
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton danger={ask.what !== 'on'} disabled={!n} onClick={() => (goes ? onDelete(list, copy) : onTurn(list, ask.what === 'on'))}>
          {goes ? `Delete ${n}${flows > 1 ? ` in ${flows} flows` : ''}` : `Turn ${ask.what}`}
        </PrimaryButton>
      </Footer>
    </Modal>
  );
}
