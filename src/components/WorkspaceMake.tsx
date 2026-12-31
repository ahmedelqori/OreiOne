// The second half of the VS Code Project page: where the picked components go (a
// new project, or one that's there already), each step as it happens, and the
// projects made here (src-tauri/src/workspace.rs, src/lib/workspace.ts).

import { ArrowLeftRight, Check, CircleX, CloudDownload, FolderOpen, Minus, Plus, Square, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { folderName, type Project } from '../lib/analyzer';
import { getBackend } from '../lib/backend';
import { fromItems, normalizeInventory, normalizeRetrieve, pickedCount, typeLabel, type Item, type RetrieveResult } from '../lib/deploy';
import { plural } from '../lib/orgs';
import { errorText, isSfError, type Org } from '../lib/types';
import { alreadyThere, editsWarning, nameProblem, newItems, notCome, readLooks, readMade, unknownType, withMade, type Look, type Made } from '../lib/workspace';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { tilde } from './Analyzer';
import { DialogTitle, Fold, Problem } from './BackupParts';
import { Hint, Note } from './DataIO';
import { ProjectError, RetrieveDetails } from './DeployParts';
import { Field, Footer, Modal } from './Dialogs';
import { Loading } from './OrgInfoParts';
import { PickHint, RunError, ScrollSheets, useRemembered } from './Page';
import { savedProject } from './Packages';
import { ago, Select, stamp, Tabs } from './Panels';
import { cut } from './TaskParts';
import { fieldStyle, IconButton, PrimaryButton, SecondaryButton, Spinner, Switch, sheet } from './ui';
import { EDITOR_KEY, readEditors, type Editor } from './useEditor';

// ---------------------------------------------------------------------------
// What the page keeps, and one run at a time
// ---------------------------------------------------------------------------

interface Prefs {
  folder: string;
  editor: string;
  connect: boolean;
  git: boolean;
  made: Made[];
}
function loadPrefs(raw: unknown): Prefs {
  const r = (raw ?? {}) as Partial<Prefs>;
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  return { folder: text(r.folder), editor: text(r.editor), connect: r.connect !== false, git: r.git !== false, made: readMade(r.made) };
}

interface Plan {
  org: Org;
  name: string;
  /** What comes from the org. */
  items: Item[];
  version: string | null;
  /** A new folder, made first. */
  make?: { folder: string; connect: boolean };
  /** The project that's there already. */
  path?: string;
  /** Its list, saved first when `all` is given. */
  manifest: string;
  all?: Item[];
  replace?: boolean;
  git?: boolean;
  /** Opened at the end. */
  editor?: string;
}

type StepKey = 'folder' | 'files' | 'git' | 'editor';
interface Step {
  key: StepKey;
  label: string;
  state: 'wait' | 'doing' | 'done' | 'skipped' | 'failed';
  text?: string;
}
interface Run {
  plan: Plan;
  steps: Step[];
  path: string | null;
  result: RetrieveResult | null;
  /** What the sf tool doesn't know yet, left out on the way. */
  left?: Item[];
  error: unknown;
  busy: boolean;
}

export type Projects = ReturnType<typeof useProjects>;

export function useProjects(visible: boolean) {
  const { act } = useStore();
  const [prefs, savePrefs] = useRemembered<Prefs>(EDITOR_KEY, loadPrefs);
  const [tab, setTab] = useState<'pick' | 'made'>('pick');
  const [editors, setEditors] = useState<Editor[] | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [more, setMore] = useState<{ made: Made; had: Item[] } | null>(null);
  const [looks, setLooks] = useState<Record<string, Look>>({});
  const editor = editors?.find((e) => e.id === prefs.editor) ?? editors?.[0] ?? null;

  useEffect(() => {
    if (visible && !editors) readEditors().then(setEditors, () => setEditors([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const look = async (paths: string[]) => {
    const got = readLooks(await (await getBackend()).workspaceLook(paths));
    setLooks((p) => ({ ...p, ...got }));
    return got;
  };
  const paths = [...new Set(prefs.made.map((m) => m.path))];
  useEffect(() => {
    if (visible && tab === 'made' && paths.length) look(paths).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, tab, paths.join('\n'), run?.busy]);

  const go = async (plan: Plan, from: StepKey = 'folder', known: Run | null = null) => {
    const label: Record<StepKey, string> = { folder: plan.make ? 'Make the folder' : 'Save the list', files: `Files from ${plan.org.name}`, git: 'Git history with a first commit', editor: `Open in ${editors?.find((e) => e.id === plan.editor)?.name ?? 'the editor'}` };
    const keys = (['folder', 'files', 'git', 'editor'] as const).filter((k) => (k === 'folder' ? plan.make || plan.all : k === 'git' ? plan.git : k === 'editor' ? plan.editor : true));
    let now: Run = known ? { ...known, error: null, busy: true } : { plan, steps: keys.map((key) => ({ key, label: label[key], state: 'wait' })), path: plan.path ?? null, result: null, error: null, busy: true };
    const put = (patch: Partial<Run>) => setRun((now = { ...now, ...patch }));
    const mark = (key: StepKey, state: Step['state'], text = '') => put({ steps: now.steps.map((s) => (s.key === key ? { ...s, state, text } : s)) });
    put({});
    const b = await getBackend();
    for (const key of keys.slice(Math.max(0, keys.indexOf(from)))) {
      mark(key, 'doing');
      try {
        if (key === 'folder' && plan.make) {
          const r = await b.workspaceMake({ folder: plan.make.folder, name: plan.name, target: plan.org.username, orgName: plan.org.name, items: plan.items, version: plan.version, connect: plan.make.connect });
          put({ path: r.path });
        } else if (key === 'folder') {
          const r = await b.manifestSave(plan.path as string, plan.manifest, plan.all as Item[], plan.version, !!plan.replace);
          if (r.exists) throw new Error(`The project already has ${plan.manifest}. Give the list another name.`);
        } else if (key === 'files') {
          const path = now.path as string;
          let r: Awaited<ReturnType<typeof b.retrieveStart>> | null = null;
          while (!r) {
            const { items, all } = now.plan;
            try {
              r = await act.tool(plan.org, cmd.retrieve(plan.org.target, path, true), (x, target) => x.retrieveStart({ project: path, target, items, version: plan.version, ignoreConflicts: true }));
            } catch (error) {
              // The org has types the sf tool can't bring yet, and one of them stops all the others. Go on without it, in the package.xml too.
              const type = unknownType(errorText(error));
              const rest = items.filter((i) => i.type !== type);
              if (!type || rest.length === items.length) throw error;
              if (!rest.length) throw new Error(`The sf tool can’t bring “${typeLabel(type)}” from an org yet. Updating it can help.`);
              const list = all?.filter((i) => i.type !== type);
              if (plan.make || list) await b.manifestSave(path, plan.manifest, list ?? rest, plan.version, true);
              put({ plan: { ...now.plan, items: rest, ...(list && { all: list }) }, left: [...(now.left ?? []), ...items.filter((i) => i.type === type)] });
            }
          }
          const result = normalizeRetrieve(r.result);
          put({ result });
          const came = result.files.filter((f) => !f.problem && f.state !== 'Failed').length;
          if (!came) throw new Error('Nothing came from the org. What’s below says why.');
          const left = notCome(result, now.left).length;
          mark(key, 'done', `${plural(came, 'file', 'files')}${left ? `. ${left} ${left === 1 ? 'thing' : 'things'} to know below` : ''}`);
          continue;
        } else if (key === 'git') await b.workspaceGit(now.path as string, `Files from ${plan.org.name}, ${new Date().toLocaleDateString('en-US', { dateStyle: 'medium' })}`);
        else await b.workspaceOpen(now.path as string, plan.editor as string, null, null);
        mark(key, 'done', key === 'folder' ? (plan.make ? (now.path ?? '') : plan.manifest) : '');
        if (key === 'folder') {
          const made: Made = { path: now.path as string, name: plan.name, org: plan.org.username, orgName: plan.org.name, at: Date.now(), manifest: plan.manifest };
          savePrefs((p) => ({ made: withMade(p.made, made), ...(plan.make && { folder: plan.make.folder }) }));
        }
      } catch (error) {
        if (key === 'git') {
          // The project is fine without it.
          mark(key, 'skipped', errorText(error));
          continue;
        }
        const stopped = isSfError(error) && error.kind === 'cancelled';
        mark(key, 'failed', stopped ? 'Stopped. Files that came already stay.' : '');
        put({ error: stopped ? null : error, busy: false });
        return;
      }
    }
    put({ busy: false });
    if (plan.all) setMore(null);
  };

  return {
    prefs,
    savePrefs,
    tab,
    setTab,
    editors,
    editor,
    run,
    made: prefs.made,
    more,
    setMore,
    looks,
    look,
    start: (plan: Plan) => go(plan),
    retry: () => {
      const at = run?.steps.find((x) => x.state === 'failed');
      if (run && at) go(run.plan, at.key, run);
    },
    openAnyway: () => {
      if (run?.path && editor) getBackend().then((b) => b.workspaceOpen(run.path as string, editor.id, null, null)).catch((e) => act.toast(errorText(e), 'error'));
    },
    close: () => setRun(null),
  };
}

// ---------------------------------------------------------------------------
// Each step as it happens
// ---------------------------------------------------------------------------

function RunView({ projects }: { projects: Projects }) {
  const { t, tone } = useUi();
  const run = projects.run as Run;
  const failed = run.steps.find((s) => s.state === 'failed');
  const problems = run.result ? notCome(run.result, run.left) : [];
  const icon = (s: Step) =>
    s.state === 'doing' ? <Spinner size={14} /> : s.state === 'done' ? <Check size={15} strokeWidth={2.4} color={tone('green')[1]} /> : s.state === 'failed' ? <CircleX size={15} strokeWidth={2} color={tone('red')[1]} /> : <Minus size={15} strokeWidth={2} color={t.text2} />;
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 12, padding: 14 }}>
      <strong style={{ fontSize: 14 }}>{run.plan.name}</strong>
      <ol aria-label="Steps" style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {run.steps.map((s) => (
          <li key={s.key} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, color: s.state === 'wait' ? t.text2 : t.text }}>
            <span aria-hidden style={{ flex: '0 0 16px', height: 18, display: 'inline-flex', alignItems: 'center' }}>{icon(s)}</span>
            <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontSize: 13 }}>{s.label}{s.state === 'skipped' ? ': skipped' : ''}</span>
              {s.text && <span style={{ fontSize: 12, lineHeight: 1.45, color: s.state === 'skipped' ? tone('amber')[1] : t.text2, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{s.text}</span>}
            </span>
          </li>
        ))}
      </ol>
      {run.busy && run.steps.some((s) => s.key === 'files' && s.state === 'doing') && (
        <>
          <Hint>A few components take about 20 seconds, thousands several minutes. You can use other pages meanwhile.</Hint>
          <div>
            <SecondaryButton onClick={() => getBackend().then((b) => b.retrieveCancel())} style={{ height: 28 }}>
              <Square size={11} strokeWidth={2.4} fill="currentColor" aria-hidden />
              Stop
            </SecondaryButton>
          </div>
        </>
      )}
      {run.error !== null && (failed?.key === 'files' && run.path ? <ProjectError error={run.error} org={run.plan.org} project={run.path} onIgnored={projects.retry} /> : <RunError error={run.error} org={run.plan.org} />)}
      {problems.length > 0 && (
        <Fold title="What didn’t come, and notes from Salesforce" count={problems.length} tone="amber">
          {problems.map((p, i) => <Problem key={i} name={p.name || 'Note'}>{p.why}</Problem>)}
        </Fold>
      )}
      {!run.busy && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {failed && <PrimaryButton onClick={projects.retry} style={{ height: 28 }}>Try again</PrimaryButton>}
          {run.path && projects.editor && (failed || !run.plan.editor) && <SecondaryButton onClick={projects.openAnyway} style={{ height: 28 }}>Open in {projects.editor.name}</SecondaryButton>}
          <SecondaryButton onClick={projects.close} style={{ height: 28 }}>{failed ? 'Back' : 'Done'}</SecondaryButton>
        </div>
      )}
      {!run.busy && run.result && run.result.files.length > 0 && (
        <details>
          <summary style={{ fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>The files</summary>
          <div style={{ paddingTop: 10 }}><RetrieveDetails result={{ ...run.result, missing: [], notes: [], files: run.result.files.filter((f) => !f.problem && f.state !== 'Failed') }} /></div>
        </details>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Where it goes
// ---------------------------------------------------------------------------

export function MakePanel({ org, items, version, projects, suggested }: { org: Org; items: Item[]; version: string | null; projects: Projects; suggested: string }) {
  const [where, setWhere] = useState<'new' | 'into'>('new');
  if (!items.length && !projects.run) return <PickHint title="Pick something first">Then it becomes a project here: a folder with its package.xml, the files from {org.name}, and an editor open on it.</PickHint>;
  const more = projects.more?.made.org === org.username ? projects.more : null;
  return (
    <>
    {projects.run && <RunView projects={projects} />}
    {/* Kept while the steps show, so what was typed is still there after a problem. */}
    <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', display: projects.run ? 'none' : 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 14, padding: 14 }}>
      {more ? (
        <Hint>Adding to {more.made.name}. Only what’s new in the list is read from {org.name}, and the files you have stay as they are. <button type="button" className="od-act" onClick={() => projects.setMore(null)} style={{ padding: 0, border: 0, background: 'transparent', color: 'inherit', font: 'inherit', textDecoration: 'underline' }}>Make a new project instead</button></Hint>
      ) : (
        <div><Tabs<'new' | 'into'> label="Where it goes" value={where} onChange={setWhere} items={[{ key: 'new', label: 'A new project' }, { key: 'into', label: 'One I have' }]} /></div>
      )}
      {more || where === 'into' ? <Into key={more?.made.path ?? ''} org={org} items={items} version={version} projects={projects} suggested={suggested} /> : <Fresh org={org} items={items} version={version} projects={projects} suggested={suggested} />}
    </div>
    </>
  );
}

function EditorField({ projects }: { projects: Projects }) {
  const { editors, editor, savePrefs } = projects;
  if (!editors) return null;
  if (!editor) return <Hint tone="amber">No editor was found on this computer (VS Code, Cursor, Windsurf or VSCodium). The project is still made.</Hint>;
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <span style={{ fontSize: 13, fontWeight: 500 }}>Open in</span>
      <Select plain label="Editor" value={editor.id} onChange={(id) => savePrefs({ editor: id })} options={editors.map((e) => ({ value: e.id, label: e.name }))} />
    </div>
  );
}

function useHome() {
  const [home, setHome] = useState<string | null>(null);
  useEffect(() => {
    getBackend().then((b) => b.homeDir()).then(setHome, () => {});
  }, []);
  return home;
}

function FolderLine({ path, empty, home, onChoose, busy }: { path: string; empty: string; home: string | null; onChoose: () => void; busy?: boolean }) {
  const { t } = useUi();
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 6px 5px 10px', borderRadius: t.fieldRadius, border: t.fieldBorder, background: t.fieldBg }}>
      {busy ? <Spinner size={14} /> : <FolderOpen size={15} strokeWidth={1.8} aria-hidden style={{ flex: '0 0 auto', color: t.accentText }} />}
      <span title={path} style={{ ...cut, flex: 1, fontSize: 12.5, color: path ? t.text : t.text2 }}>{path ? tilde(path, home) : empty}</span>
      <SecondaryButton onClick={onChoose} style={{ height: 26, padding: '0 10px', fontSize: 12.5 }}>Choose…</SecondaryButton>
    </div>
  );
}

type FormProps = { org: Org; items: Item[]; version: string | null; projects: Projects; suggested: string };

function Fresh({ org, items, version, projects, suggested }: FormProps) {
  const { t } = useUi();
  const { prefs, savePrefs, editor } = projects;
  const home = useHome();
  const [typed, setTyped] = useState<string | null>(null);
  const name = typed ?? suggested;
  const problem = nameProblem(name);
  const choose = async () => {
    const p = await (await getBackend()).pickFolder('Choose where the project goes', prefs.folder || home).catch(() => null);
    if (p) savePrefs({ folder: p });
  };
  return (
    <>
      <Field id="od-ws-name" label="Name" hint={problem && typed !== null ? problem : undefined}>
        <input id="od-ws-name" value={name} onChange={(e) => setTyped(e.target.value)} spellCheck={false} style={fieldStyle(t)} />
      </Field>
      <Field id="od-ws-folder" label="In this folder">
        <FolderLine path={prefs.folder} empty="Where do your projects live?" home={home} onChoose={choose} />
      </Field>
      <div>
        <Switch on={prefs.connect} onClick={() => savePrefs({ connect: !prefs.connect })} title={`Connect the folder to ${org.name}`} hint="Only this folder. Your computer’s default org stays as it is." />
        <Switch on={prefs.git} onClick={() => savePrefs({ git: !prefs.git })} title="Start a Git history" hint="With a first commit, so the editor shows each of your edits." />
      </div>
      <EditorField projects={projects} />
      <div>
        <PrimaryButton
          onClick={() => projects.start({ org, name: name.trim(), items, version, make: { folder: prefs.folder, connect: prefs.connect }, manifest: 'manifest/package.xml', git: prefs.git, editor: editor?.id })}
          disabled={!!problem || !prefs.folder}
          title={problem ?? (prefs.folder ? undefined : 'Choose a folder first')}
          style={{ height: 30 }}
        >
          {editor ? 'Make and open' : 'Make the project'}
        </PrimaryButton>
      </div>
      <Hint>Reads from {org.name} and writes on your computer. The org doesn’t change.</Hint>
    </>
  );
}

function Into({ org, items, version, projects, suggested }: FormProps) {
  const { t } = useUi();
  const { act } = useStore();
  const { editor, more } = projects;
  const home = useHome();
  const [project, setProject] = useState<Project | null>(null);
  const [has, setHas] = useState<Item[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState('');
  const [typed, setTyped] = useState<string | null>(null);
  const asked = useRef(0);

  const open = async (path: string) => {
    const n = ++asked.current;
    setBusy(path);
    setError(null);
    setHas(null);
    setProject(null);
    try {
      const b = await getBackend();
      const p = await b.projectInspect(path);
      if (!p.sfdx) throw new Error('That folder has no sfdx-project.json. Choose the project’s root folder.');
      if (n !== asked.current) return;
      setProject(p);
      const [r] = await Promise.all([act.track(cmd.deployInventory(p.path), () => b.deployInventory(p.path)), projects.look([p.path])]);
      if (n === asked.current) setHas(normalizeInventory(r.result).items);
    } catch (e) {
      if (n === asked.current) setError(e);
    } finally {
      if (n === asked.current) setBusy('');
    }
  };
  useEffect(() => {
    const start = more?.made.path ?? savedProject('mdivo-sf.deploy');
    if (start) open(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const choose = async () => {
    const p = await (await getBackend()).pickFolder('Choose the project folder', project?.path ?? home).catch(() => null);
    if (p) open(p);
  };

  const name = typed ?? (suggested || 'package');
  const manifest = more ? more.made.manifest : `manifest/${name.trim().replace(/\.xml$/i, '')}.xml`;
  const problem = more ? null : nameProblem(name);
  const fetch = more ? newItems(items, more.had) : items;
  const twice = has ? alreadyThere(fetch, has) : [];
  const warning = project && twice.length ? editsWarning(projects.looks[project.path]) : null;
  const count = pickedCount(fromItems(fetch));
  return (
    <>
      {!more && (
        <Field id="od-ws-project" label="Project">
          <FolderLine path={project?.path ?? busy} empty="The folder with your sfdx-project.json" home={home} onChoose={choose} busy={!!busy} />
        </Field>
      )}
      {!more && (
        <Field id="od-ws-list" label="Name of the list" hint={problem ?? `Saved as ${manifest}`}>
          <input id="od-ws-list" value={name} onChange={(e) => setTyped(e.target.value)} spellCheck={false} style={fieldStyle(t)} />
        </Field>
      )}
      {busy && <Loading>Looking at what the project has…</Loading>}
      {error !== null && (project ? <ProjectError error={error} org={org} project={project.path} onIgnored={() => open(project.path)} onRetry={() => open(project.path)} /> : <RunError error={error} org={org} />)}
      {has && (twice.length ? (
        <>
          <Note tone="amber">{plural(twice.length, 'of these is', 'of these are')} in the project already. {twice.length === 1 ? 'Its files are' : 'Their files are'} replaced with the ones from {org.name}. {warning}</Note>
          <Fold title="Replaced" count={twice.length}>{twice.map((x) => <span key={`${x.type}:${x.name}`}>{x.name} ({typeLabel(x.type)})</span>)}</Fold>
        </>
      ) : <Hint>{count ? 'None of these are in the project yet, so no component is replaced.' : 'Nothing new to add: tick more on the left.'}</Hint>)}
      <EditorField projects={projects} />
      <div>
        <PrimaryButton onClick={() => project && projects.start({ org, name: more?.made.name ?? project.name, items: fetch, version: project.sfdx?.sourceApiVersion ?? version, path: project.path, manifest, all: items, replace: !!more, editor: editor?.id })} disabled={!project || !has || !!problem || !count} style={{ height: 30 }}>
          {editor ? 'Add and open' : 'Add to the project'}
        </PrimaryButton>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// The projects made here
// ---------------------------------------------------------------------------

export function ProjectList({ projects }: { projects: Projects }) {
  const { t } = useUi();
  const { s, act } = useStore();
  const { made, looks, editor, run } = projects;
  const home = useHome();
  const [ask, setAsk] = useState<{ m: Made; org: Org; warning: string } | null>(null);
  const failed = (e: unknown) => act.toast(errorText(e), 'error');
  const list = async (m: Made) => (await getBackend()).manifestRead(m.path, m.manifest);

  const fetch = async (m: Made, org: Org) => {
    const { items, version } = await list(m);
    projects.start({ org, name: m.name, items, version, path: m.path, manifest: m.manifest });
  };
  const newest = async (m: Made, org: Org) => {
    const warning = editsWarning((await projects.look([m.path]))[m.path]);
    if (warning) setAsk({ m, org, warning });
    else await fetch(m, org);
  };
  const toOrg = (org: Org) => org.username !== s.settings.activeUsername && act.setActive(org.username);

  if (!made.length)
    return (
      <ScrollSheets>
        <div style={sheet(t)}>
          <PickHint title="No projects yet">The ones you make here show up with their org and day, ready to open again, bring up to date or add to.</PickHint>
        </div>
      </ScrollSheets>
    );
  return (
    <ScrollSheets>
      {run && <div style={sheet(t)}><RunView projects={projects} /></div>}
      <div style={{ ...sheet(t), flex: '0 0 auto' }}>
        {made.map((m, i) => {
          const look = looks[m.path];
          const org = s.orgs.find((o) => o.username === m.org) ?? null;
          const gone = look?.there === false;
          const off = gone || !!run?.busy;
          const noOrg = org ? undefined : `${m.orgName} isn’t in your connections any more`;
          return (
            <div key={`${m.path} ${m.manifest}`} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', padding: '10px 14px', borderTop: i ? `1px solid ${t.divider}` : 0 }}>
              <div style={{ flex: '1 1 220px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span title={m.path} style={{ ...cut, fontSize: 13.5, fontWeight: 600 }}>{m.name}{m.manifest !== 'manifest/package.xml' && <span style={{ fontWeight: 400, color: t.text2 }}> · {m.manifest}</span>}</span>
                <span title={stamp(new Date(m.at).toISOString())} style={{ ...cut, fontSize: 12, color: t.text2 }}>{m.orgName} · {ago(new Date(m.at).toISOString())} · {tilde(m.path, home)}</span>
                {gone ? <Hint tone="amber">The folder isn’t there any more, or isn’t a Salesforce project now.</Hint> : !!look?.edits && <Hint>{plural(look.edits, 'file has', 'files have')} edits that aren’t committed.</Hint>}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {editor && <SecondaryButton onClick={() => getBackend().then((b) => b.workspaceOpen(m.path, editor.id, null, null)).catch(failed)} disabled={gone} title={`Open ${folderName(m.path)} in ${editor.name}`} style={{ height: 28 }}>Open</SecondaryButton>}
                <SecondaryButton onClick={() => org && newest(m, org).catch(failed)} disabled={off || !org} title={noOrg ?? `Replace its files with what ${m.orgName} has now`} style={{ height: 28 }}>
                  <CloudDownload size={14} strokeWidth={2} aria-hidden />
                  Get the newest
                </SecondaryButton>
                <SecondaryButton
                  onClick={() => org && list(m).then((r) => { projects.close(); projects.setMore({ made: m, had: r.items }); toOrg(org); projects.setTab('pick'); }).catch(failed)}
                  disabled={off || !org}
                  title={noOrg ?? 'Pick more components for it'}
                  style={{ height: 28 }}
                >
                  <Plus size={14} strokeWidth={2} aria-hidden />
                  Add more
                </SecondaryButton>
                <SecondaryButton onClick={() => org && list(m).then((r) => { toOrg(org); act.askPage({ what: 'openProject', view: 'deploy', path: m.path, items: r.items }); }).catch(failed)} disabled={off || !org} title={noOrg ?? 'See file by file what differs, in Deploy & Retrieve'} style={{ height: 28 }}>
                  <ArrowLeftRight size={14} strokeWidth={2} aria-hidden />
                  Compare with the org
                </SecondaryButton>
                <IconButton label={`Take ${m.name} off this list. The folder stays.`} onClick={() => projects.savePrefs((p) => ({ made: p.made.filter((x) => x.path !== m.path || x.manifest !== m.manifest) }))} style={{ width: 28, height: 28 }}>
                  <Trash2 size={14} strokeWidth={2} />
                </IconButton>
              </div>
            </div>
          );
        })}
      </div>
      {ask && (
        <Modal onClose={() => setAsk(null)} labelledBy="od-ws-newest" width={440}>
          <DialogTitle id="od-ws-newest" title={`Replace the files of ${ask.m.name}?`} sub={`They become what ${ask.org.name} has now.`} onClose={() => setAsk(null)} />
          <div style={{ padding: '0 24px 4px' }}><Note tone="amber">{ask.warning}</Note></div>
          <Footer>
            <SecondaryButton onClick={() => setAsk(null)} style={{ flex: t.dlgBtnFlex }}>Keep my files</SecondaryButton>
            <PrimaryButton danger onClick={() => { const { m, org } = ask; setAsk(null); fetch(m, org).catch(failed); }} style={{ flex: t.dlgBtnFlex }}>Replace</PrimaryButton>
          </Footer>
        </Modal>
      )}
    </ScrollSheets>
  );
}
