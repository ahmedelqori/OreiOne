// The Requests tab of the Pipeline page: the merge or pull requests of the
// repository, what each waits for and which org it's on its way to. Read through
// gh or glab, which keep the sign-in.

import { GitPullRequest, RefreshCw, SquareTerminal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { dueSteps } from '../lib/deploy-steps';
import { each } from '../lib/direct';
import { requestWord, type Repo } from '../lib/pipeline';
import { describeChanges, findRequests, marksOf, numberText, overlaps, pageOf, readDetail, refill, setupSteps, stageFor, things, titleFor, versionOf, wantsPause, type Changes, type Detail, type Request, type SiteReady, type Whose } from '../lib/requests';
import { taskKey, type Conflict, type TaskBoard } from '../lib/tasks';
import { errorText } from '../lib/types';
import { useSteps } from '../state/steps';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Block, Hint, Labeled, Note } from './DataIO';
import { Toggle } from './OrgInfoParts';
import { Placeholder, ScrollSheets } from './Page';
import { SearchField, Select, Tabs } from './Panels';
import { Marks, OneRequest, SiteDialog, useRequestCheck, Way, type At, type StageRow } from './PipelineRequest';
import { fieldStyle, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

const small = { height: 28, padding: '0 12px', fontSize: 12.5 } as const;
const DAYS = 30;
/** Requests shown at first, and with each "Show more": each one takes a few questions of its own. */
const STEP = 15;
const MOST_PAGES = 10;

export function Requests({ shown, at, repo, stages }: { shown: boolean; at: At; repo: Repo; stages: StageRow[] }) {
  const { act } = useStore();
  const { t } = useUi();
  const word = requestWord(at.provider);
  const [ready, setReady] = useState<SiteReady | null>(null);
  const [lists, setLists] = useState<{ open: Request[] | null; merged: Request[] | null }>({ open: null, merged: null });
  const [cut, setCut] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  /** By `versionOf`: what was read about one version says nothing about the next. */
  const [details, setDetails] = useState<Record<string, Detail>>({});
  /** The site wants a pause, so the rest of the details waits for a press. */
  const [pause, setPause] = useState('');
  const [conflicts, setConflicts] = useState<{ list: Conflict[]; error: string } | null>(null);
  const [tab, setTab] = useState<'open' | 'merged'>('open');
  const [whose, setWhose] = useState<Whose>('all');
  const [branch, setBranch] = useState('');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(STEP);
  const [current, setCurrent] = useState<number | null>(null);
  const [making, setMaking] = useState(false);
  const checker = useRequestCheck(at);
  const turn = useRef(0);
  const asked = useRef(new Set<string>());
  const branches = stages.map((x) => x.branch).join('\n');

  const load = useCallback(async (which: 'open' | 'merged') => {
    const mine = ++turn.current;
    const now = () => mine === turn.current;
    setLoading(true);
    setError(null);
    setPause('');
    asked.current = new Set();
    try {
      const b = await getBackend();
      const r = await b.requestReady(at.url, at.provider);
      if (!now()) return;
      setReady(r);
      if (r.state !== 'ready') return;
      const since = which === 'merged' ? new Date(Date.now() - DAYS * 86_400_000).toISOString() : null;
      let all: Request[] = [];
      let more = true;
      let page = 1;
      for (; more && page <= MOST_PAGES; page++) {
        const got = pageOf(at.provider, await b.requestRead(at.url, at.provider, since ? { what: 'merged', page, since } : { what: 'open', page }), since);
        if (!now()) return;
        // A request that changed meanwhile can come twice.
        all = [...new Map([...all, ...got.rows].map((x) => [x.number, x])).values()];
        more = got.more;
        setLists((l) => ({ ...l, [which]: all }));
      }
      setCut(more);
      if (which === 'open') {
        // Reads the app's own copy of the repository.
        const list = await b.pipelineConflicts({ url: at.url, fresh: false, stages: branches.split('\n'), tasks: [] }).then((x) => ({ list: x, error: '' }), (e) => ({ list: [], error: errorText(e) }));
        if (now()) setConflicts(list);
      }
    } catch (e) {
      if (now()) setError(e);
    } finally {
      if (now()) setLoading(false);
    }
  }, [at.url, at.provider, branches]);
  useEffect(() => {
    if (shown) void load(tab);
    // Coming back to the page reads it again, as the Branches tab does.
  }, [shown, tab, load]);

  const all = lists[tab];
  const rows = useMemo(() => findRequests(all ?? [], { whose, branch, search }, ready?.me ?? null, details), [all, whose, branch, search, ready, details]);
  const one = current === null ? null : ([...(lists.open ?? []), ...(lists.merged ?? [])].find((r) => r.number === current) ?? null);
  const over = useMemo(() => overlaps(conflicts?.list ?? [], lists.open ?? []), [conflicts, lists.open]);

  // Approvals, checks and comments, for what's on the screen.
  const wanted = JSON.stringify([...(one ? [one] : []), ...rows.slice(0, limit)].filter((r) => tab === 'open' || r === one).map((r) => [r.number, r.sha, versionOf(r)]));
  useEffect(() => {
    if (!shown || ready?.state !== 'ready' || loading || pause) return;
    let stop = false;
    const mine = turn.current;
    const left = (JSON.parse(wanted) as [number, string, string][]).filter((x) => !asked.current.has(x[2]));
    void getBackend().then((b) =>
      each(left, 2, async ([number, sha, key]) => {
        if (asked.current.has(key)) return;
        asked.current.add(key);
        const d = await readDetail(at.provider, { number, sha }, (ask) => b.requestRead(at.url, at.provider, ask)).catch((e) => {
          asked.current.delete(key);
          if (!wantsPause(e)) throw e;
          stop = true;
          if (mine === turn.current) setPause(errorText(e));
          return null;
        });
        if (d && mine === turn.current) setDetails((x) => ({ ...x, [key]: d }));
      }, () => stop),
    );
    return () => {
      stop = true;
    };
  }, [wanted, shown, ready, loading, pause, at.url, at.provider]);

  if (ready && ready.state !== 'ready') {
    const { text, command } = setupSteps(ready);
    return (
      <ScrollSheets>
        <Block>
          <strong style={{ fontSize: 14 }}>{ready.state === 'noTool' ? `Get ${ready.tool} to see your ${word}s here` : `Sign in to see your ${word}s here`}</strong>
          <span style={{ maxWidth: 560, fontSize: 13, lineHeight: 1.5, color: t.text2 }}>{text}</span>
          <code style={{ alignSelf: 'flex-start', padding: '7px 11px', borderRadius: t.rowRadius, background: t.codeBg, fontFamily: t.mono, fontSize: 12.5, userSelect: 'text', overflowWrap: 'anywhere' }}>{command}</code>
          <span style={{ display: 'flex', gap: 8 }}>
            <PrimaryButton onClick={() => act.openTerminal(command)}>
              <SquareTerminal size={14} strokeWidth={2} aria-hidden />
              Open Terminal with it
            </PrimaryButton>
            <SecondaryButton onClick={() => void load(tab)} disabled={loading}>
              {loading && <Spinner size={12} />}
              I’ve done it
            </SecondaryButton>
          </span>
          <Hint>It’s typed for you there and doesn’t run until you press Return.</Hint>
        </Block>
      </ScrollSheets>
    );
  }
  const refresh = (merged: boolean) => {
    if (merged) setCurrent(null);
    void load('open');
    if (merged) setLists((l) => ({ ...l, merged: null }));
  };
  if (one)
    return (
      <div style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', margin: '0 10px 10px 0' }}>
        <OneRequest key={one.number} at={at} r={one} detail={details[versionOf(one)] ?? null} me={ready?.me ?? null} stages={stages} overlap={over[one.number] ?? []} checker={checker} onBack={() => setCurrent(null)} onChanged={refresh} onOpen={setCurrent} />
      </div>
    );
  const targets = stages.filter((x) => all?.some((r) => r.to === x.branch));
  return (
    <ScrollSheets>
      {error !== null && (
        <Block>
          <Note tone="red">{errorText(error)}</Note>
          <span><SecondaryButton style={small} onClick={() => void load(tab)} disabled={loading}>Try again</SecondaryButton></span>
        </Block>
      )}
      {checker.busy && checker.run && <Note tone="amber">Checking {numberText(at.provider, checker.run.number)} against {checker.run.org.name}. You can go on meanwhile.</Note>}
      {pause && (
        <Block>
          <Note tone="amber">{pause}</Note>
          <span><SecondaryButton style={small} onClick={() => setPause('')}>Read the rest</SecondaryButton></span>
        </Block>
      )}
      <section aria-label={`${word}s`} style={{ ...sheet(t), flex: '0 0 auto' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 12px 10px 18px' }}>
          <Tabs
            label={`Which ${word}s`}
            value={tab}
            onChange={(x) => {
              setTab(x);
              setLimit(STEP);
            }}
            items={[{ key: 'open', label: 'Open', count: lists.open?.length }, { key: 'merged', label: `Merged, last ${DAYS} days`, count: lists.merged?.length }]}
          />
          <span style={{ flex: 1 }} />
          <Select label="Whose" value={whose} onChange={setWhose} options={[{ value: 'all', label: 'Everyone’s' }, { value: 'mine', label: 'Mine' }, ...(tab === 'open' ? [{ value: 'review' as const, label: 'Waiting for my review' }] : [])]} />
          <Select label="Org" value={branch} onChange={setBranch} options={[{ value: '', label: 'Every org' }, ...targets.map((x) => ({ value: x.branch, label: `To ${x.orgRow.name}` }))]} />
          <SearchField value={search} onChange={setSearch} placeholder={`Find a ${word}`} width={170} />
          <SecondaryButton style={small} onClick={() => void load(tab)} disabled={loading}>
            {loading ? <Spinner size={12} /> : <RefreshCw size={13} strokeWidth={2} aria-hidden />}
            Refresh
          </SecondaryButton>
          <PrimaryButton style={small} onClick={() => setMaking(true)} disabled={ready?.state !== 'ready'}>
            <GitPullRequest size={13} strokeWidth={2} aria-hidden />
            New…
          </PrimaryButton>
        </div>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, borderTop: `1px solid ${t.divider}` }}>
          {rows.slice(0, limit).map((r) => {
            const d = details[versionOf(r)] ?? null;
            const with_ = over[r.number] ?? [];
            const marks = marksOf(at.provider, r, d);
            if (with_.length) marks.push({ text: `Also changed in ${[...new Set(with_.flatMap((o) => o.with))].slice(0, 3).map((n) => numberText(at.provider, n)).join(', ')}`, tone: 'amber', hint: with_.map((o) => o.item.name).join(', ') });
            return (
              <li key={r.number} style={{ borderBottom: `1px solid ${t.divider}` }}>
                <button type="button" className="od-row" onClick={() => setCurrent(r.number)} style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 3, padding: '9px 18px', border: 0, background: 'transparent', color: t.text, textAlign: 'left' }}>
                  <span style={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.35, overflowWrap: 'anywhere' }}>{r.title || 'No title'} <span style={{ fontWeight: 400, color: t.text2 }}>{numberText(at.provider, r.number)}</span></span>
                  <Way r={r} stage={stageFor(stages, r.to)} />
                  {tab === 'open' && (d ? <Marks marks={marks} draft={r.draft} /> : <span style={{ fontSize: 11.5, color: t.text2 }}>{r.draft && 'Draft. '}{pause ? 'Approvals and checks not read yet' : 'Reading approvals and checks…'}</span>)}
                </button>
              </li>
            );
          })}
        </ul>
        {!all && loading && <Placeholder>Asking {ready?.host ?? 'the site'}…</Placeholder>}
        {all && !rows.length && !loading && <Placeholder>{all.length ? `No ${word} matches.` : tab === 'open' ? `No ${word} is open.` : `No ${word} was merged in the last ${DAYS} days.`}</Placeholder>}
        {rows.length > limit && (
          <div style={{ padding: '10px 18px' }}>
            <SecondaryButton style={small} onClick={() => setLimit((n) => n + STEP)}>Show more of the {rows.length.toLocaleString()}</SecondaryButton>
          </div>
        )}
        {(cut || conflicts?.error || whose === 'review') && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '9px 18px 11px' }}>
            {cut && <Hint tone="amber">There are more than these {things(all?.length ?? 0, word)}. OreiOne reads the last changed ones.</Hint>}
            {conflicts?.error && <Hint tone="amber">Couldn’t look for {word}s that change the same component. {conflicts.error}</Hint>}
            {whose === 'review' && <Hint>Only the ones that ask you by name, not a team you’re in.</Hint>}
          </div>
        )}
      </section>
      {making && <NewRequest at={at} repo={repo} stages={stages} open={lists.open ?? []} onClose={() => setMaking(false)} onDone={(n) => { setMaking(false); setTab('open'); void load('open').then(() => setCurrent(n)); }} />}
    </ScrollSheets>
  );
}

/** A new request, with its title and description filled in from the branch. */
function NewRequest({ at, repo, stages, open, onClose, onDone }: { at: At; repo: Repo; stages: StageRow[]; open: Request[]; onClose: () => void; onDone: (n: number | null) => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const steps = useSteps();
  const word = requestWord(at.provider);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState(stages[0]?.branch ?? '');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [draft, setDraft] = useState(false);
  const [got, setGot] = useState<{ changes: Changes | null; error: string } | null>(null);
  const [reading, setReading] = useState(false);
  const names = [...repo.branches].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).map((b) => b.name);
  const there = open.find((r) => !r.fork && r.from === from && r.to === to);
  const org = stageFor(stages, to)?.org ?? '';

  // What the branch holds writes the first version of both texts, and takes back what another branch wrote.
  const filled = useRef({ title: '', text: '' });
  const fill = (next: { title: string; text: string }) => {
    const was = filled.current;
    filled.current = next;
    setTitle((x) => refill(x, was.title, next.title));
    setText((x) => refill(x, was.text, next.text));
  };
  useEffect(() => {
    fill({ title: '', text: '' });
    if (!from || !to || from === to) return setGot(null);
    let old = false;
    setGot(null);
    setReading(true);
    getBackend()
      .then(async (b) => {
        const [changes, board] = await Promise.all([b.requestChanges({ url: at.url, provider: at.provider, number: null, from, to, sha: null }), b.tasksBoard().catch((): TaskBoard | null => null)]);
        if (old) return;
        setGot({ changes, error: '' });
        fill({ title: titleFor(from, changes.commits, (board?.tasks ?? []).map((x) => ({ key: taskKey(board!, x), title: x.title, branches: x.branches }))), text: describeChanges(changes, dueSteps(steps, org)) });
      })
      .catch((e) => !old && setGot({ changes: null, error: errorText(e) }))
      .finally(() => !old && setReading(false));
    return () => {
      old = true;
    };
    // Steps edited meanwhile don't undo what was typed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, at.url, at.provider]);
  const nothing = !!got?.changes && !got.changes.commits.length;
  const field = { ...fieldStyle(t), width: '100%', boxSizing: 'border-box' as const };
  const pick = (label: string, value: string, set: (v: string) => void) => (
    <Labeled label={label} style={{ flex: '1 1 200px' }}>
      <Select label={label} plain width="100%" value={value} onChange={set} options={[...(value ? [] : [{ value: '', label: 'Choose a branch…' }]), ...names.map((n) => ({ value: n, label: n }))]} />
    </Labeled>
  );
  return (
    <SiteDialog
      id="od-site-new"
      title={`New ${word}`}
      sub="Everyone who can open the repository sees it, with your name."
      button={`Open the ${word}`}
      busyWord="Opening…"
      Icon={GitPullRequest}
      width={640}
      off={!from || !to || from === to || !title.trim() || reading || nothing || !!there}
      onClose={onClose}
      go={async () => {
        const made = await (await getBackend()).requestCreate(at.url, at.provider, { from, to, title, text, draft });
        act.toast(made.number === null ? `Opened the ${word}` : `Opened ${numberText(at.provider, made.number)}`);
        onDone(made.number);
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        {pick('From', from, setFrom)}
        {pick('Into', to, setTo)}
      </div>
      {from && from === to && <Hint tone="amber">Pick two different branches.</Hint>}
      {there && <Note tone="amber">{numberText(at.provider, there.number)} is open for these two branches already.</Note>}
      {reading && <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}><Spinner size={12} />Reading what {from} changes…</span>}
      {got?.error && <Note tone="amber">What it changes couldn’t be read, so write the description yourself. {got.error}</Note>}
      {nothing && <Note tone="amber">{to} has everything {from} has. There’s nothing to merge.</Note>}
      {!!got?.changes?.clash?.length && <Note tone="amber">It conflicts with {to} in {things(got.changes.clash.length, 'file')}: {got.changes.clash.slice(0, 3).map((f) => f.split('/').pop()).join(', ')}. You can open it, and it can’t be merged before that’s resolved.</Note>}
      <Labeled label="Title">
        <input value={title} maxLength={250} onChange={(e) => setTitle(e.target.value)} style={field} />
      </Labeled>
      <Labeled label="Description, exactly as it will be written">
        <textarea value={text} rows={12} onChange={(e) => setText(e.target.value)} style={{ ...field, height: 'auto', padding: '8px 10px', resize: 'vertical', fontFamily: t.mono, fontSize: 12, lineHeight: 1.5 }} />
      </Labeled>
      <Toggle on={draft} onClick={() => setDraft((x) => !x)}>
        Open it as a draft, not ready to be merged
      </Toggle>
    </SiteDialog>
  );
}
