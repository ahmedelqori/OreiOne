// “Data transform and flow” on Consent, Move consent: the app builds the four parts, the person switches the flow on,
// five addresses go first, and everybody else after they have arrived.

import { Check, ExternalLink, FileDown, Minus, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FEEDS, flowXml, isBuilt, isRunning, isThere, LISTENERS, mappingBody, modelBody, namesOf, PARTS, readBuilt, readFeeds, readListeners, sameSql, standSql, takeAway, transformBody, transformSql, transformTroubles, triedIn, type Built, type Part } from '../lib/consent-chain';
import { NOT_THERE, STATE, TO_MOVE, total, type Got, type LakeSource, type Said, type State, type Target } from '../lib/consent-move';
import type { DeployInfo } from '../lib/deploy';
import { queryAll, request } from '../lib/direct';
import { str } from '../lib/loyalty';
import { newestVersion } from '../lib/org-version';
import { errorText, type Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { CodeBox, full, Muted, runSql, useRead, when } from './ConsentParts';
import { Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { cancelled, useSend } from './Direct';
import { Grid } from './Loyalty';
import { RunError, ToolButton } from './Page';
import { Section } from './Panels';
import { progress, useDeploys } from './Rename';
import { PrimaryButton, SecondaryButton, Spinner } from './ui';

const TRIAL = 5;
const WORDS: Record<Part, { name: string; does: (n: ReturnType<typeof namesOf>) => string }> = {
  transform: { name: 'Data transform', does: (n) => `Works out which answers still have to go, each time it runs, and writes them to ${n.lake}` },
  model: { name: 'Data model object', does: (n) => `${n.model}, which the flow listens to. A send never reads it` },
  mapping: { name: 'Mapping', does: () => 'Carries the rows from one to the other' },
  flow: { name: 'Flow', does: () => 'Records each answer with Create Consent, opt-outs by a path of their own. A draft until you activate it' },
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function ConsentChain({ org, got, target, lake }: { org: Org; got: Got; target: Target; lake: LakeSource }) {
  const { t, tone } = useUi();
  const { act } = useStore();
  const n = namesOf(target);
  const [send, dialog, guard] = useSend(org, 'This builds, runs or takes away the data transform, the data model object and the flow that move consent. A run records people’s consent.');
  const deploy = useDeploys(org);
  const [built, setBuilt] = useState<Built>();
  const [failed, setFailed] = useState<unknown>(null);
  const [doing, setDoing] = useState<{ what: 'build' | 'five' | 'all' | 'away'; part?: Part; info?: DeployInfo | null } | null>(null);
  const [asking, setAsking] = useState(false);
  const [trouble, setTrouble] = useState<{ part?: Part; error: unknown } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const feeds = useRead('feeds', () => request(org, 'GET', FEEDS).then(readFeeds));
  const others = useRead('listeners', () => queryAll(org, LISTENERS).then(readListeners));
  const five = useRead('five', () => got.moves(TO_MOVE, TRIAL));
  // The transform knows which addresses were tried, also after a restart. None: it's open for everybody.
  const tried = built?.transform ? triedIn(built.transform.sql) : null;
  const opened = tried?.length === 0;
  const few = (tried?.length ? tried : five.value?.map((m) => m.address)) ?? [];

  const look = useCallback(async (): Promise<Built> => {
    try {
      const b = await readBuilt((path) => request(org, 'GET', path), (soql) => queryAll(org, soql, true), n);
      if (alive.current) { setBuilt(b); setFailed(null); }
      return b;
    } catch (e) {
      if (alive.current) setFailed(e);
      throw e;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org, n.base]);
  const quiet = useCallback(() => void look().catch(() => {}), [look]);
  useEffect(quiet, [quiet]);
  // Someone comes back from Flow Builder: is it active now?
  useEffect(() => {
    window.addEventListener('focus', quiet);
    return () => window.removeEventListener('focus', quiet);
  }, [quiet]);
  const running = isRunning(built);
  useEffect(() => {
    if (!running) return;
    const every = setInterval(quiet, 10_000);
    return () => clearInterval(every);
  }, [running, quiet]);

  /** Looks every few seconds until it's so, for at most three minutes. */
  const until = async (ok: (b: Built) => boolean, late: string) => {
    for (let i = 0; i < 36; i++) {
      if (ok(await look())) return;
      if (!alive.current) throw { kind: 'cancelled', message: '', name: null };
      await wait(5000);
    }
    throw new Error(late);
  };
  const job = async (what: 'build' | 'five' | 'all' | 'away', run: (at: (part: Part) => void) => Promise<void>) => {
    let part: Part | undefined;
    setDoing({ what });
    setTrouble(null);
    try {
      await run((p) => { part = p; if (alive.current) setDoing({ what, part: p }); });
    } catch (error) {
      if (alive.current && !cancelled(error)) setTrouble({ part, error });
    } finally {
      if (alive.current) setDoing(null);
    }
  };

  const build = () => job('build', async (at) => {
    // What's there already stays: this goes on where it stopped.
    const b = await look();
    if (!b.transform) {
      at('transform');
      const body = transformBody(n, transformSql(lake, target, org.orgId, feeds.value!, few));
      const troubles = transformTroubles(await send('POST', 'ssot/data-transforms-validation', body));
      if (troubles.length) throw new Error(`Data Cloud doesn’t take the transform. ${troubles.join(' ')}`);
      await send('POST', 'ssot/data-transforms', body);
    }
    if (!b.model) { at('model'); await send('POST', 'ssot/data-model-objects', modelBody(n)); }
    if (!b.mapping) {
      at('mapping');
      // The lake object takes a moment to exist. A refusal made nothing, so asking again is safe.
      for (let i = 0; ; i++) {
        try { await send('POST', 'ssot/data-model-object-mappings', mappingBody(n)); break; } catch (e) {
          if (i > 11 || !/not found/i.test(errorText(e))) throw e;
          await wait(10_000);
        }
      }
    }
    at('mapping');
    await until((x) => x.mapping === 'ACTIVE' && x.transform?.status === 'ACTIVE', 'Data Cloud is still getting them ready. Go on in a few minutes.');
    if (!b.flow) {
      at('flow');
      const version = await newestVersion(org);
      const edits = [{ type: 'Flow', name: n.base, path: `force-app/main/default/flows/${n.base}.flow-meta.xml`, base: null, text: flowXml(n, target) }];
      const info = await guard((confirmed) => deploy({ version, name: `Draft flow ${n.base}`, edits, options: { checkOnly: false, testLevel: null, confirmed } }, (i) => alive.current && setDoing({ what: 'build', part: 'flow', info: i })));
      if (!info.success) throw new Error(`Salesforce refuses the flow. ${info.failures.map((f) => f.problem).join(' ') || (info.errorMessage ?? '')}`);
    }
    await look();
  });

  const hand = (what: 'five' | 'all') => job(what, async () => {
    const sql = transformSql(lake, target, org.orgId, feeds.value!, what === 'five' ? few : []);
    const b = await look();
    if (!b.flow?.active) throw new Error('The flow isn’t active. Rows that land before it is don’t start it.');
    if (!sameSql(b.transform?.sql ?? '', sql)) {
      const body = transformBody(n, sql);
      const troubles = transformTroubles(await send('POST', 'ssot/data-transforms-validation', body)).filter((x) => !/already (exists|in use)/i.test(x));
      if (troubles.length) throw new Error(`Data Cloud doesn’t take the transform. ${troubles.join(' ')}`);
      await send('PUT', `ssot/data-transforms/${n.base}`, body);
      await until((x) => x.transform?.status === 'ACTIVE', 'Data Cloud is still changing the transform. Try again in a few minutes.');
    }
    await send('POST', `ssot/data-transforms/${n.base}/actions/run`, {});
    await until(isRunning, 'The run didn’t show up. Look at the transform in Data Cloud before you start it again.');
  });

  const away = () => job('away', async (at) => {
    setAsking(false);
    const b = await look();
    if (isRunning(b)) throw new Error('The transform is running. Wait until it’s done.');
    try {
      await takeAway(send, (soql) => queryAll(org, soql, true), n, b, at, () => wait(10_000));
      await until((x) => !isThere(x), 'Data Cloud is still taking them away. Look again in a few minutes.');
    } finally {
      // Also after a refusal: what's gone is gone, and the rest can go later.
      await look().catch(() => {});
    }
  });

  const open = async () => {
    try {
      await act.tool(org, cmd.openRecord(org.target, `builder_platform_interaction/flowBuilder.app?flowId=${built!.flow!.latest}`), (b, where) => b.orgOpen(where, 'flow', false, built!.flow!.latest));
    } catch (e) {
      act.toast(`Couldn’t open the flow: ${errorText(e)}`, 'error');
    }
  };

  const ready = !!built && isBuilt(built);
  const active = !!built?.flow?.active;
  const left = got.states ? total(got.states, TO_MOVE) : null;
  // Where the ones tried stand. From the run to the answer takes 5 to 15 minutes, so it looks every half minute, for twenty.
  const [stand, setStand] = useState<{ address: string; said: Said; state: State }[]>();
  const rows = tried?.length ? stand : five.value;
  const arrived = opened || (!!tried?.length && !!stand?.length && stand.every((r) => !NOT_THERE.includes(r.state) || r.state === 'stays'));
  const key = tried?.length ? `${tried.join()} ${built!.transform!.run} ${built!.transform!.at}` : '';
  useEffect(() => {
    if (!key || arrived) return;
    let left = built?.transform?.run === 'SUCCESS' ? 40 : 1;
    const read = () => void runSql(org, standSql(lake, target, org.orgId, tried!)).then((got) => alive.current && setStand(got.map((r) => ({ address: str(r, 'address'), said: str(r, 'said') === 'out' ? 'out' : 'in', state: str(r, 'state') as State }))), () => {});
    read();
    const every = setInterval(() => (--left > 0 ? read() : clearInterval(every)), 30_000);
    return () => clearInterval(every);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, arrived]);

  if (feeds.error !== undefined || five.error !== undefined || failed !== null)
    return (
      <>
        <Muted>Couldn’t read what’s there already, so nothing can be built or run from here.</Muted>
        <RunError error={feeds.error ?? five.error ?? failed} org={org} onRetry={quiet} />
      </>
    );
  if (!built || !feeds.value || !five.value) return <Muted>Looking what’s there already…</Muted>;
  const stateOf = (p: Part): 'done' | 'open' => ((p === 'transform' ? built.transform?.status === 'ACTIVE' : p === 'model' ? built.model : p === 'mapping' ? built.mapping === 'ACTIVE' : !!built.flow) ? 'done' : 'open');
  const some = PARTS.some((p) => stateOf(p) === 'done');
  const leftover = built.lake && !built.transform;

  return (
    <>
      {!!others.value?.length && (
        <Note tone="amber">
          {count(others.value.length, 'active flow listens', 'active flows listen')} to the consent object and will run for every address you move: {others.value.join(', ')}. Pause {others.value.length === 1 ? 'it' : 'them'} until the move is done, if it writes back to Salesforce or sends something.
        </Note>
      )}
      <Section title="1. Build it">
        <Muted>Four parts, all of them named {n.base}. Nobody’s consent changes by building them.</Muted>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {PARTS.map((p) => {
            const now = doing?.part === p ? 'now' : trouble?.part === p ? 'failed' : stateOf(p);
            const [bg, fg] = tone(now === 'done' ? 'green' : now === 'failed' ? 'red' : 'gray');
            return (
              <div key={p} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '7px 0', borderBottom: `1px solid ${t.divider}` }}>
                <span aria-hidden style={{ flex: '0 0 auto', width: 18, height: 18, marginTop: 1, borderRadius: 9, display: 'grid', placeItems: 'center', background: bg, color: fg }}>
                  {now === 'now' ? <Spinner size={11} /> : now === 'done' ? <Check size={12} strokeWidth={2.5} /> : now === 'failed' ? <X size={12} strokeWidth={2.5} /> : <Minus size={12} strokeWidth={2.5} />}
                </span>
                <span style={{ minWidth: 0, fontSize: 13, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
                  <strong style={{ fontWeight: 600 }}>{WORDS[p].name}</strong>
                  <span style={{ color: t.text2 }}> · {now === 'now' ? (doing?.what === 'away' ? 'being taken away…' : p === 'flow' && doing?.info ? progress(doing.info) : 'being made…') : now === 'failed' ? (stateOf(p) === 'done' ? 'still there' : 'not made') : now === 'done' ? 'made' : 'not there yet'}</span>
                  <span style={{ display: 'block', fontSize: 12.5, color: t.text2 }}>{WORDS[p].does(n)}.</span>
                </span>
              </div>
            );
          })}
        </div>
        {trouble?.part && <RunError error={trouble.error} org={org} />}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {!ready && <PrimaryButton disabled={!!doing || !few.length || leftover} onClick={() => void build()}>{doing?.what === 'build' ? 'Building…' : some ? 'Go on building' : `Build it in ${org.name}`}</PrimaryButton>}
          <ToolButton Icon={FileDown} onClick={() => void act.saveFile(`${n.base}.flow-meta`, 'xml', flowXml(n, target))}>Save the flow file</ToolButton>
          <ToolButton Icon={FileDown} onClick={() => void act.saveFile(n.base, 'json', JSON.stringify(transformBody(n, transformSql(lake, target, org.orgId, feeds.value!)), null, 2))}>Save the transform</ToolButton>
        </div>
        {leftover && !doing && <Muted>The rows of the last time are still there, in {n.lake}. Take them away first, further down.</Muted>}
        {!few.length && <Muted>There’s nothing left to move, so there’s nothing to build it for.</Muted>}
      </Section>

      <Section title="2. Switch the flow on">
        {active ? <Note tone="green">The flow is active. It runs for every row that lands from now on.</Note> : built.flow?.broken ? <Note tone="amber">Salesforce took the flow, but can’t use it yet. Open it in Flow Builder to see why, put it right and activate it there, before the first run: rows that land earlier never start it.</Note> : <Muted>Open it, look through it and activate it. Do this before the first run: rows that land earlier never start it. Come back here when it’s active.</Muted>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <SecondaryButton disabled={!built.flow} onClick={() => void open()}><ExternalLink size={14} strokeWidth={2} aria-hidden />Open it in Flow Builder</SecondaryButton>
          {!!built.flow && !active && <SecondaryButton onClick={quiet}>It’s active: look again</SecondaryButton>}
        </div>
      </Section>

      <Section title={`3. Try it with ${few.length === 1 ? 'one address' : `${few.length || TRIAL} addresses`}`}>
        {opened ? <Muted>Done: the transform is open for everybody now.</Muted> : <Muted>Opt-outs come first. After the run, an answer takes 2 to 15 minutes to show here.</Muted>}
        {!opened && !!rows?.length && (
          <Grid
            head={['Address', 'Answer', 'In Marketing Cloud Next']}
            rows={rows.map((r) => ({ key: r.address, cells: [full(r.address), r.said === 'out' ? 'Opted out' : 'Opted in', r.state === 'same' ? <span key="s" style={{ color: tone('green')[1] }}>Arrived</span> : STATE[r.state]] }))}
          />
        )}
        {!opened && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <PrimaryButton disabled={!!doing || !ready || !active || running || arrived} onClick={() => void hand('five')}>{doing?.what === 'five' ? 'Starting…' : arrived ? 'All arrived' : 'Hand them over'}</PrimaryButton>
            <Run built={built} waits={!arrived} />
          </div>
        )}
        {trouble && !trouble.part && !opened && <RunError error={trouble.error} org={org} />}
      </Section>

      <Section title="4. Everybody">
        <Muted>
          {left === null ? 'The rest' : count(left, 'address', 'addresses')} in one run. The transform works out again who still needs it: an answer that’s there already, and a newer one, opt-outs above all, are left alone. So a second run hands over only what’s missing. Leave 15 minutes between two runs.
        </Muted>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <PrimaryButton disabled={!!doing || !ready || !active || running || !arrived} onClick={() => void hand('all')}>{doing?.what === 'all' ? 'Starting…' : opened ? 'Run it again' : 'Hand over everybody'}</PrimaryButton>
          {opened ? <Run built={built} waits={false} /> : !arrived && <Muted>Possible once the addresses above have arrived.</Muted>}
        </div>
        {opened && <Muted>Look at what arrived in step 5 below.</Muted>}
        {trouble && !trouble.part && opened && <RunError error={trouble.error} org={org} />}
      </Section>

      <Section title="When it’s done">
        <Muted>Once step 5 says that everything arrived, the parts have nothing left to do. Taking them away changes nobody’s consent, and you can build them again later.</Muted>
        <div><SecondaryButton disabled={!!doing || running || !isThere(built)} onClick={() => setAsking(true)}>{doing?.what === 'away' ? 'Taking them away…' : 'Take them away…'}</SecondaryButton></div>
        {doing?.what === 'away' && <Muted>Data Cloud can hold on to the last part for some minutes. You can leave this page, but not close OreiOne.</Muted>}
      </Section>

      <Section title="Good to know">
        <Muted>Create Consent has no place for a date: each answer gets the day the flow runs. Import files do keep the date. If you go this way, save the list with the original dates from “Import files” first, as your proof.</Muted>
        <Muted>How many rows a day such a flow takes: Salesforce publishes no number. Each address is a run of the flow.</Muted>
        <CodeBox label="the transform’s SQL" text={transformSql(lake, target, org.orgId, feeds.value)} />
      </Section>
      {asking && (
        <Modal labelledBy="chain-away" onClose={() => setAsking(false)}>
          <DialogTitle id="chain-away" title="Take the parts away?" sub={`On ${org.name}`} onClose={() => setAsking(false)} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '0 24px', fontSize: 13, lineHeight: 1.5 }}>
            <span>This deletes the flow with all its versions, the data model object, the transform and the rows it wrote, all named {n.base}.</span>
            <span>Consent that was recorded stays. Addresses that haven’t arrived yet won’t any more, and what you changed in the flow yourself is lost.</span>
          </div>
          <Footer>
            <SecondaryButton onClick={() => setAsking(false)}>Cancel</SecondaryButton>
            <PrimaryButton danger onClick={() => void away()}>Take them away</PrimaryButton>
          </Footer>
        </Modal>
      )}
      {dialog}
    </>
  );
}

/** How the transform's last run stands, in a line. */
function Run({ built, waits }: { built: Built; waits: boolean }) {
  const { run = '', at = '', handed = null } = built.transform ?? {};
  if (!run) return null;
  if (isRunning(built)) return <Muted>The transform is waiting its turn or running. Both together can take 10 minutes, and you can leave this page.</Muted>;
  if (run === 'SUCCESS') return <Muted>Last run: {when(at)}{handed === null ? '' : handed ? `, ${count(handed, 'address', 'addresses')} handed over` : ', nobody left to hand over'}.{waits ? ' This list looks again by itself.' : ''}</Muted>;
  return <Muted>The last run ended with “{run.toLowerCase()}”. Open the transform in Data Cloud to see why.</Muted>;
}
