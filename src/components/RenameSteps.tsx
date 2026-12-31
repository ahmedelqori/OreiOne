// A rename under way, step by step: Salesforce refuses to rename a field that Apex uses, so
// a temporary field takes its place in the code meanwhile. Each step can be done again after
// a failure, and the job is kept, so it goes on after the window was closed. The order is
// stepsOf in lib/rename.ts.

import { Check, ExternalLink, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { typeLabel, type DeployInfo } from '../lib/deploy';
import { getBackend, type RenameFile, type RenameSend } from '../lib/backend';
import { each, queryAll } from '../lib/direct';
import type { Row } from '../lib/loyalty';
import { plural } from '../lib/orgs';
import {
  asNew, asTemp, backwards, countQuery, differing, differs, doubtful, edited, fieldPath, firstTicks, hitKey, keep, MOST_ROWS, nextStep, partKey, readParts, readSameName, sameNameQuery, savedBefore, SOURCES, standIn, stepsOf, swapped, theseRows, toChange, unchanged, valuesOf, withLabel,
  type Job, type Kept, type Pair, type Part, type Ref, type Step,
} from '../lib/rename';
import { copyAccess, copyValues, readFiles, type Found } from '../lib/rename-load';
import { worldOf, type World } from '../lib/rename-read';
import type { FieldInfo } from '../lib/soql';
import { errorText, isSfError, type Org } from '../lib/types';
import { groupUses, thingLabel, usesQuery } from '../lib/uses';
import { cmd, useLinkedProject, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { cancelled, useConfirm, useSend } from './Direct';
import { Loading } from './OrgInfoParts';
import { ScrollSheets, ToolButton } from './Page';
import { Section, Select, stamp } from './Panels';
import { progress, useDeploys } from './Rename';
import { RenameProject } from './RenameProject';
import { PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

const show = (v: unknown) => (v === null || v === undefined || v === '' ? 'empty' : String(v).slice(0, 80));
/** Records shown one by one before the last copy. */
const SHOWN = 100;
/** After a deployment Salesforce can still be busy with it: tries, and the seconds between them. */
const TRIES = 8;
const PAUSE = 5;
type Copying = 'copy' | 'back' | 'fill';

interface Proof {
  sameId: boolean | null;
  after: number | null;
  left: Part[];
  missed: string[];
  world: World;
  others: string[];
}

export function RenameSteps({ org, job, begun, found, ticks, looking, onLook, onJob, onDone }: { org: Org; job: Job; begun: boolean; found: Found | null; ticks: ReadonlySet<string>; looking: string; onLook: () => void; onJob: (j: Job) => void; onDone: () => void }) {
  const { act } = useStore();
  const { t, tone } = useUi();
  const deploy = useDeploys(org);
  const what = `This is part of renaming ${job.object}.${job.field} to ${job.next}.`;
  const [ask, askDialog] = useConfirm(org, what);
  const [send, sendDialog] = useSend(org, what);
  const [busy, setBusy] = useState<{ step: Step; says: string } | null>(null);
  const [failed, setFailed] = useState<{ step: Step; why: string; more: string[]; usedBy?: Ref[] } | null>(null);
  const [said, setSaid] = useState<Partial<Record<Step, string>>>({});
  /** Records a step asks about before it copies them. */
  const [pairs, setPairs] = useState<{ step: Copying; list: Pair[]; off: ReadonlySet<string>; tooMany: number } | null>(null);
  const [proof, setProof] = useState<Proof | null>(null);
  const [going, setGoing] = useState(true);
  /** The switch as it is now, also for steps that are already running. */
  const goingNow = useRef(going);
  goingNow.current = going;
  const stop = useRef(false);
  /** The values right after the code moved. In memory only: record values aren't kept on this Mac. */
  const kept = useRef<Kept | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stop.current = true;
    };
  }, []);

  const now = nextStep(job);
  const goingBack = job.way === 'rename' && job.next === job.field;
  const steps = stepsOf(job.way, { code: job.items.length > 0, computed: job.computed, label: job.label !== job.oldLabel }).filter((x) => !goingBack || x !== 'rename');
  const membersOf = (list: readonly Ref[]) => [...new Set(list.map((i) => i.type))].map((type) => ({ type, members: list.filter((x) => x.type === type).map((x) => x.name) }));
  const tell = (says: string, step: Step) => alive.current && setBusy({ step, says });
  const say = (step: Step, text: string) => setSaid((s) => ({ ...s, [step]: text }));
  const stopped = () => stop.current;

  const sameName = async (field: string) => readSameName(await queryAll(org, sameNameQuery(field), true), job.object);
  const idOf = async (field: string) => (await sameName(field)).id;
  /** The field's file as the org has it now, and the version to send with. */
  const fileOf = async (field: string): Promise<{ file: RenameFile; version: string }> => {
    const r = await readFiles(org, [{ type: 'CustomField', members: [`${job.object}.${field}`] }]);
    const file = r.files.find((f) => f.type === 'CustomField');
    if (!file) throw { kind: 'invalid', message: `${job.object}.${field} isn’t in the org.`, name: null };
    return { file, version: r.version };
  };
  const ship = async (step: Step, name: string, version: string, edits: RenameSend['edits'], remove?: string): Promise<DeployInfo> => {
    tell('Reading what’s there now, to keep it', step);
    const info = await ask((confirmed) => deploy({ version, name: `Rename ${job.object}.${job.field}: ${name}`, edits, remove, options: { confirmed } }, (i) => tell(progress(i), step)));
    if (info.success) return info;
    const lines = info.failures.map((f) => `${f.name}${f.line ? `, line ${f.line}` : ''}: ${f.problem}`);
    const tests = info.testFailures.map((f) => `${f.name}.${f.method}: ${f.message}`);
    throw { kind: 'invalid', message: info.errorMessage ?? 'Salesforce didn’t take this deployment, so nothing in it was changed.', name: null, lines: [...lines, ...tests], refused: true };
  };
  /** Sends code. Kept before it goes: if the answer never comes, the next try knows that code may have moved, and no
   *  value is copied by itself. A clear no puts everything back as it was. */
  const shipCode = async (step: 'out' | 'move' | 'in', name: string, version: string, edits: RenameSend['edits'], items: Ref[]): Promise<Partial<Job>> => {
    const sent = [...new Set([...(job.sent ?? []), step])];
    const before: Partial<Job> = step === 'in' ? { sent, items, returned: null } : { sent, items, first: job.first ?? job.moved ?? null, moved: null };
    onJob({ ...job, ...before });
    try {
      const { completed } = await ship(step, name, version, edits);
      const after = step === 'in' ? { ...before, returned: completed } : { ...before, moved: completed, first: before.first ?? (job.sent?.includes(step) ? null : completed) };
      // Kept at once: if what follows fails, the next try still knows which values are newer.
      onJob({ ...job, ...after });
      return after;
    } catch (e) {
      if (cancelled(e) || (e as { refused?: boolean } | null)?.refused) onJob(job);
      throw e;
    }
  };
  const describe = async (field: string): Promise<FieldInfo> => {
    const f = (await act.describeObject(org, job.object, false)).fields.find((x) => x.name === field);
    if (!f) throw { kind: 'invalid', message: `You can’t see ${field}. Your user needs access to it.`, name: null };
    return f;
  };
  /** A new field with the same access, unless an earlier try already made it. */
  const make = async (step: Step, field: string, text: (xml: string) => string) => {
    if (!(await idOf(field))) {
      const { file, version } = await fileOf(job.field);
      await ship(step, `add ${field}`, version, [{ type: 'CustomField', name: `${job.object}.${field}`, path: fieldPath(job.object, field), base: null, text: text(file.text) }]);
    }
    tell('Giving the same people access', step);
    const f = await describe(job.field);
    // Required fields and master-details: profiles don't decide about them, so there's no access to copy.
    const open = !f.permissionable && !f.nillable && f.type !== 'boolean';
    const r = await copyAccess(org, send, job.object, job.field, field, false, open);
    say(step, `${field} is there. ${r.refused.length ? `Some access wasn’t given: ${r.refused[0]}` : r.given ? `${plural(r.given, 'profile or permission set sees', 'profiles and permission sets see')} it too.` : 'There was no access to copy.'}`);
  };
  /** Counts and compares. Answers true when there's nothing to copy; else the person decides. */
  const compare = async (step: Copying, from: string, to: string): Promise<boolean> => {
    tell('Counting the records', step);
    const f = await describe(from);
    // Every record with a checkbox is compared, not only the ticked ones.
    const n = Number((await queryAll(org, countQuery(job.object, f.type === 'boolean' ? { ...f, type: '', filterable: false } : f)))[0]?.n ?? 0);
    if (n > MOST_ROWS) {
      setPairs({ step, list: [], off: new Set(), tooMany: n });
      return false;
    }
    tell('Comparing the values', step);
    // An empty value counts only where the temporary field had a copy: else it would wipe what's there.
    const every = step === 'copy' || (step === 'back' && !job.skipped.includes('copy'));
    const list = await differing(org, job.object, f, from, to, every);
    const off = step === 'back' ? doubtful(list, job, kept.current) : new Set<string>();
    if (list.length) setPairs({ step, list: [...list.filter((p) => off.has(p.id)), ...list.filter((p) => !off.has(p.id))], off, tooMany: 0 });
    else say(step, step === 'back' ? 'Nothing was saved in the temporary field meanwhile.' : 'Both fields have the same values.');
    return !list.length;
  };
  /** What's left in classes that Salesforce named when it refused, also places the person had left out. */
  const extra = async (list: readonly Ref[], world: World, to: string) => {
    if (!list.length) return [];
    const r = await readFiles(org, membersOf(list));
    const parts = readParts(r.files, world);
    const on = firstTicks(parts);
    // The class uses the field, so a place that could be it is taken for it. The compiler has the last word.
    for (const p of parts) for (const h of p.hits) if (h.kind === 'code' && h.who === 'unsure') on.add(hitKey(p, h));
    return edited(parts, on, to);
  };

  /** Does one step. Null: it needs an answer from the person first. */
  const doStep = async (step: Step): Promise<Partial<Job> | null> => {
    if (step === 'temp') await make(step, job.temp, (xml) => asTemp(xml, job.temp, job.field, job.next));
    if (step === 'field') await make(step, job.next, (xml) => asNew(xml, job.next, job.label));
    if (step === 'copy') return (await compare(step, job.field, job.temp)) ? {} : null;
    if (step === 'fill') return (await compare(step, job.field, job.next)) ? {} : null;
    if (step === 'back') return (await compare(step, job.temp, job.next)) ? {} : null;
    if (step === 'out' || step === 'move') {
      const to = step === 'out' ? job.temp : job.next;
      if (!found) throw { kind: 'invalid', message: 'The code has to be read again first.', name: null };
      tell('Reading the code', step);
      const seen = edited(toChange(found.parts, job.way), ticks, to);
      // A step done twice: what an earlier try already changed stays as it is.
      const there = seen.length ? (await readFiles(org, membersOf(seen))).files : [];
      const left = seen.filter((e) => there.find((f) => f.path === e.path)?.text !== e.text);
      const known = new Set(left.map(partKey));
      const edits = [...left, ...(await extra(job.items.filter((i) => /^Apex(Class|Trigger)$/.test(i.type) && !known.has(partKey(i))), found.world, to))];
      const items = [...new Map([...job.items, ...edits].map((e) => [partKey(e), { type: e.type, name: e.name }])).values()];
      const now: Partial<Job> = edits.length ? await shipCode(step, `the code uses ${to}`, found.version, edits, items) : { moved: job.moved ?? null, first: job.first ?? job.moved ?? null, sent: job.sent, items };
      const first = now.first ?? null;
      const wasSent = !!now.sent?.includes(step);
      kept.current = null;
      let more = '';
      if (!job.computed && !job.skipped.includes('copy') && !job.skipped.includes('fill')) {
        // What was saved between the copy and now is only in the old field.
        tell('Copying what changed since the copy', step);
        const f = await describe(job.field);
        const rows = await valuesOf(org, job.object, job.field, to, !f.filterable || f.type === 'boolean' ? '' : ` WHERE ${job.field} != null OR ${to} != null`);
        const all = rows.filter((p) => differs(p, step === 'out'));
        const late = savedBefore(all, first, wasSent);
        // Part of the code had moved and part hadn't, or nobody knows when it did: either field can have the newer value.
        const either = first && now.moved ? savedBefore(all, now.moved, wasSent).length - late.length : wasSent ? all.length : 0;
        const copied = new Set<string>();
        if (late.length) {
          const r = await copyValues(send, job.object, to, late, () => {}, stopped, sameStill(job.field, to));
          const not = new Set(r.failed.map((x) => x.id));
          if (!r.changed && !stop.current) late.filter((p) => !not.has(p.id)).forEach((p) => copied.add(p.id));
          more = ` ${plural(r.done, 'record', 'records')} changed since the copy, so ${r.done === 1 ? 'it was' : 'they were'} copied again.${r.failed.length ? ` ${r.failed.length} couldn’t be: ${r.failed[0].why}` : ''}`;
        }
        if (step === 'out') kept.current = keep(rows, now.moved ?? null, copied);
        if (either) more += ` ${plural(either, 'record was', 'records were')} saved while ${first && now.moved ? 'only part of' : 'maybe'} the code used ${to}. You decide about ${either === 1 ? 'it' : 'them'} ${step === 'out' ? 'when the values come back' : `before you delete ${job.field}`}.`;
      }
      say(step, `${plural(items.length, 'component uses', 'components use')} ${to} now.${more}`);
      return now;
    }
    if (step === 'rename') {
      // Also after someone renamed it in Setup.
      for (let n = 1; ; n++) {
        const there = await idOf(job.next);
        if (there && job.id && there !== job.id) throw { kind: 'invalid', message: `Somebody made another field called ${job.next} meanwhile. Rename or delete that one first, or go back.`, name: null };
        if (there) break;
        tell(n === 1 ? 'Renaming the field' : `Salesforce is still finishing the deployment. Trying again (${n})`, step);
        const r = await ask(async (confirmed) => (await getBackend()).renameField(org.target, job.object, job.field, job.next, confirmed));
        if (r.renamed) break;
        if (r.usedBy.length) throw { kind: 'invalid', message: `Apex still uses the field, so Salesforce refused and changed nothing. ${r.message}`.trim(), name: null, usedBy: r.usedBy };
        if (!r.busy || n === TRIES || stop.current) throw { kind: 'invalid', message: r.message, name: null };
        await new Promise((d) => setTimeout(d, PAUSE * 1000));
      }
      say(step, `${job.object}.${job.field} is ${job.next} now.`);
    }
    if (step === 'in') {
      const own = job.label === job.oldLabel ? [] : [{ type: 'CustomField', members: [`${job.object}.${job.next}`] }];
      const r = await readFiles(org, [...membersOf(job.items), ...own]);
      const code = swapped(r.files.filter((f) => f.type !== 'CustomField'), job.object, job.temp, job.next, job.lookup);
      const labels = r.files.filter((f) => f.type === 'CustomField').map((f) => ({ ...f, base: f.text, text: withLabel(f.text, job.label) })).filter((f) => f.text !== f.base);
      const now: Partial<Job> = code.length + labels.length ? await shipCode(step, `the code uses ${job.next}`, r.version, [...code, ...labels], job.items) : {};
      say(step, code.length ? `${plural(new Set(code.map(partKey)).size, 'component uses', 'components use')} ${job.next} now.` : 'It was already done.');
      return now;
    }
    if (step === 'label') {
      const { file, version } = await fileOf(job.next);
      const text = withLabel(file.text, job.label);
      if (text !== file.text) await ship(step, 'the label', version, [{ ...file, base: file.text, text }]);
      say(step, `The label is “${job.label}” now.`);
    }
    if (step === 'drop') {
      const id = await idOf(job.temp);
      if (id) {
        tell('Asking Salesforce what still uses it', step);
        const users = groupUses(await queryAll(org, usesQuery({ id }), true));
        if (users.length) throw { kind: 'invalid', message: `${job.temp} is still used: ${users.map((g) => `${thingLabel(g.type)} ${g.uses.slice(0, 5).map((u) => u.name).join(', ')}`).join('. ')}. Take it out there, then try again.`, name: null };
        const { version } = await fileOf(job.temp);
        await ship(step, `delete ${job.temp}`, version, [], `${job.object}.${job.temp}`);
      }
      say(step, `${job.temp} is deleted. Setup keeps it for 15 days, under Deleted Fields.`);
    }
    if (step === 'proof') setProof(await prove());
    return {};
  };

  const prove = async (): Promise<Proof> => {
    tell('Counting the records', 'proof');
    const missed: string[] = [];
    const miss = (what: string) => (e: unknown) => void missed.push(`${what}: ${errorText(e)}`);
    const [id, info, same, objects] = await Promise.all([idOf(job.next), act.describeObject(org, job.object, false), sameName(job.field), act.listObjects(org)]);
    const f = info.fields.find((x) => x.name === job.next);
    const after = f ? await queryAll(org, countQuery(job.object, f)).then((r) => Number(r[0]?.n ?? 0), () => null) : null;
    tell('Reading the code again', 'proof');
    const world = { ...(found?.world ?? worldOf(info, job.field, objects, [])), lookup: job.lookup };
    const files: Omit<Part, 'hits'>[] = [];
    await each(SOURCES, 4, async (s) => void (await queryAll(org, s.soql, s.tooling).then((r: Row[]) => files.push(...r.map(s.read)), miss(`The ${s.what}`))));
    const left = readParts(files, world).map((p) => ({ ...p, hits: p.hits.filter((h) => h.who !== 'other' && h.kind !== 'note') })).filter((p) => p.hits.length);
    return { sameId: job.way === 'beside' || !job.id ? null : id === job.id, after, left, missed, world, others: same.others.map((o) => o.object) };
  };

  const fail = (step: Step, e: unknown) => {
    if (cancelled(e)) return;
    const { lines = [], usedBy } = (e ?? {}) as { lines?: string[]; usedBy?: Ref[] };
    setFailed({ step, why: isSfError(e) ? errorText(e) : String((e as Error | null)?.message ?? e), more: lines, usedBy });
  };
  const doStepNow = useRef(doStep);
  doStepNow.current = doStep;
  /** One step, then the next ones, until one fails or asks something. */
  const run = async (from: Job) => {
    stop.current = false;
    let j = from;
    for (let step = nextStep(j); step && alive.current && !stop.current; step = nextStep(j)) {
      setFailed(null);
      setPairs(null);
      tell('Working', step);
      try {
        const patch = await doStepNow.current(step);
        if (!patch || !alive.current) break;
        j = { ...j, ...patch, done: [...j.done, step] };
        onJob(j);
        // The next step reads the job as it is after this one.
        await new Promise((r) => setTimeout(r, 50));
      } catch (e) {
        if (alive.current) fail(step, e);
        break;
      }
      if (!goingNow.current) break;
    }
    if (alive.current) setBusy(null);
  };
  useEffect(() => {
    if (!begun || job.done.length) return;
    const start = setTimeout(() => void run(job), 50);
    return () => clearTimeout(start);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (j: Job) => {
    setFailed(null);
    setPairs(null);
    onJob(j);
    setTimeout(() => void run(j), 50);
  };
  const finish = (step: Step, patch: Partial<Job> = {}) => {
    const j = { ...job, ...patch, done: [...job.done, step] };
    setPairs(null);
    onJob(j);
    if (goingNow.current) setTimeout(() => void run(j), 50);
  };
  /** These records again: only those that are still as the person saw them. */
  const sameStill = (from: string, to: string) => async (group: readonly Pair[]) => unchanged(group, await valuesOf(org, job.object, from, to, theseRows(group.map((p) => p.id))));
  /** These records again, with the value they have now. */
  const asNow = (from: string, to: string) => async (group: readonly Pair[]) => valuesOf(org, job.object, from, to, theseRows(group.map((p) => p.id)));
  const copyPairs = async () => {
    if (!pairs) return;
    const { step, list, off } = pairs;
    const chosen = list.filter((p) => !off.has(p.id));
    const all = chosen.length.toLocaleString();
    stop.current = false;
    setFailed(null);
    tell(`Copied 0 of ${all}`, step);
    try {
      const r = await copyValues(send, job.object, step === 'copy' ? job.temp : job.next, chosen, (n) => tell(`Copied ${n.toLocaleString()} of ${all}`, step), stopped, step === 'back' ? sameStill(job.temp, job.next) : asNow(job.field, step === 'copy' ? job.temp : job.next));
      if (!alive.current) return;
      setBusy(null);
      if (r.changed && step === 'back' && !r.failed.length && !stop.current) {
        // Compared again, so the person sees what's there now.
        await run(job);
        if (alive.current) act.toast(`${plural(r.done, 'record', 'records')} copied. ${plural(r.changed, 'other was', 'others were')} saved by somebody meanwhile and left alone: look at the list again.`);
        return;
      }
      if (!r.failed.length && !stop.current) {
        say(step, `${plural(r.done, 'record', 'records')} copied.`);
        return finish(step);
      }
      setPairs(null);
      setFailed({
        step,
        why: stop.current ? `Stopped after ${plural(r.done, 'record', 'records')}. Go on whenever you like: what’s copied isn’t copied again.` : `${plural(r.failed.length, 'record', 'records')} couldn’t be saved. ${plural(r.done, 'other was', 'others were')} copied.`,
        more: [...new Set(r.failed.map((x) => x.why))].slice(0, 8).map((why) => `${why} (${r.failed.filter((x) => x.why === why).slice(0, 3).map((x) => x.id).join(', ')})`),
      });
    } catch (e) {
      if (!alive.current) return;
      setBusy(null);
      fail(step, e);
    }
  };

  // Going back is the same way, with the old name at its end.
  const canGoBack = job.way === 'rename' && !goingBack && job.done.includes('temp') && !job.done.includes('rename');
  const goBack = () => {
    setFailed(null);
    setPairs(null);
    onJob(backwards(job));
  };
  /** Salesforce named Apex this page hadn't: it goes through the temporary field too. */
  const addUsers = (list: Ref[]) => go({ ...job, items: [...new Map([...job.items, ...list].map((i) => [partKey(i), i])).values()], done: job.done.filter((s) => s !== 'out') });

  const n = plural(job.items.length, 'component', 'components');
  const text: Record<Step, [title: string, does: ReactNode]> = {
    temp: [`Make ${job.temp}`, 'A temporary field with the same type and settings, for the same people. It keeps no history.'],
    copy: [`Copy the values to ${job.temp}`, 'So code that runs meanwhile sees the right values.'],
    out: [`Point the code at ${job.temp}`, `${n} in one deployment: all of it goes in, or nothing.`],
    rename: [`Rename ${job.field} to ${job.next}`, 'It stays the same field, with its ID, values and history. Flows, layouts, reports and formulas follow at once.'],
    in: [goingBack ? `Point the code back at ${job.field}` : `Point the code at ${job.next}`, `The same ${n}${job.label !== job.oldLabel ? ', and the new label' : ''}.`],
    back: ['Bring back what was saved meanwhile', `Code that ran since step ${steps.indexOf('out') + 1} saved in ${job.temp}. Only those records are copied.`],
    drop: [`Delete ${job.temp}`, 'After asking Salesforce that nothing uses it.'],
    label: ['Change the label', `“${job.oldLabel}” becomes “${job.label}”.`],
    field: [`Make ${job.next}`, `A new field with the same settings as ${job.field}, for the same people. It isn’t required, also when the old one is, so nothing fails that doesn’t know it.`],
    fill: [`Copy the values to ${job.next}`, 'Both fields have the same values after this.'],
    move: [`Point the code and flows at ${job.next}`, `${n} in one deployment.`],
    proof: ['Look once more', goingBack ? 'That everything is as it was.' : `Who still uses ${job.field}, and whether all the values are there.`],
  };

  const GRID = { display: 'grid', gridTemplateColumns: '16px 150px minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)', gap: 8 } as const;
  const recordLine = (p: Pair) => (
    <label key={p.id} style={{ ...GRID, alignItems: 'baseline', fontSize: 12, padding: '3px 0', borderTop: `1px solid ${t.divider}` }}>
      <input type="checkbox" aria-label={`Copy record ${p.id}`} checked={!pairs?.off.has(p.id)} onChange={() => setPairs((w) => w && { ...w, off: w.off.has(p.id) ? new Set([...w.off].filter((x) => x !== p.id)) : new Set(w.off).add(p.id) })} style={{ margin: 0, accentColor: t.accent }} />
      <span style={{ fontFamily: t.mono, fontSize: 11.5, userSelect: 'text' }}>{p.id}</span>
      <span style={{ overflowWrap: 'anywhere' }}>{show(p.from)}</span>
      <span style={{ overflowWrap: 'anywhere', color: t.text2 }}>{show(p.to)}</span>
      <span style={{ color: t.text2 }}>{stamp(p.at)}{p.by && `, ${p.by}`}</span>
    </label>
  );

  const body = (step: Step) => {
    if (busy?.step === step)
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Loading>{busy.says.replace(/…$/, '')}…</Loading>
          {busy.says.startsWith('Copied') && <SecondaryButton style={{ height: 24, padding: '0 9px', fontSize: 12 }} onClick={() => { stop.current = true; }}>Stop</SecondaryButton>}
        </div>
      );
    if (step !== now) return null;
    const p = pairs?.step === step ? pairs : null;
    const bad = failed?.step === step ? failed : null;
    const needsCode = (step === 'out' || step === 'move') && !found;
    const main = needsCode ? <PrimaryButton onClick={onLook} disabled={!!looking}>{looking ? <><Spinner size={12} color="#fff" /> {looking}…</> : 'Read the code again'}</PrimaryButton>
      : bad?.usedBy ? <PrimaryButton onClick={() => addUsers(bad.usedBy ?? [])} disabled={!!busy}>Take {bad.usedBy.length === 1 ? 'it' : 'them'} along and go on</PrimaryButton>
        : p && !p.tooMany ? p.off.size < p.list.length && <PrimaryButton onClick={() => void copyPairs()} disabled={!!busy}>Copy {plural(p.list.length - p.off.size, 'record', 'records')}</PrimaryButton>
          : !p && <PrimaryButton onClick={() => void run(job)} disabled={!!busy}>{bad ? 'Try again' : job.done.length ? 'Go on' : 'Start'}</PrimaryButton>;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        {bad && (
          <Note tone="red">
            {bad.why}
            {(bad.more.length > 0 || bad.usedBy) && <ul style={{ margin: '4px 0 0', paddingLeft: 16 }}>{[...(bad.usedBy ?? []).map((u) => `${typeLabel(u.type)}: ${u.name}`), ...bad.more].slice(0, 12).map((x) => <li key={x} style={{ overflowWrap: 'anywhere', userSelect: 'text' }}>{x}</li>)}</ul>}
          </Note>
        )}
        {p && p.tooMany > 0 && <Note tone="amber">{p.tooMany.toLocaleString()} records have a value. This page copies up to {MOST_ROWS.toLocaleString()}. Copy them with Import & Export, or skip it.</Note>}
        {p && !p.tooMany && (
          <>
            <span style={{ fontSize: 13 }}>{plural(p.list.length, 'record differs', 'records differ')}.{step === 'back' && (p.off.size < p.list.length ? ` Ticked are those that only code changed, while it used ${job.temp}.${p.off.size ? ` The others come first: either field can have the newer value, so look at both.` : ''}` : ` Either field can have the newer value${kept.current ? '' : ', because this page doesn’t know when each one changed'}, so none is ticked: look at both.`)}</span>
            {step === 'back' && (
              <div style={{ maxHeight: 260, overflowY: 'auto' }}>
                <div style={{ ...GRID, fontSize: 11.5, fontWeight: 600, color: t.text2, paddingBottom: 3 }}><span /><span>Record</span><span>Saved by code</span><span>In {job.next} now</span><span>Last change</span></div>
                {p.list.slice(0, SHOWN).map(recordLine)}
                {p.list.length > SHOWN && <Hint>And {(p.list.length - SHOWN).toLocaleString()} more, {p.list.slice(SHOWN).filter((x) => !p.off.has(x.id)).length.toLocaleString()} of them ticked.</Hint>}
              </div>
            )}
            <Hint>Saving a record runs its flows, triggers and rules, and changes who saved it last. Salesforce has no switch for that: turn on your own bypass setting first, if you have one. It goes 200 records at a time, and those that fail once more 20 at a time.</Hint>
          </>
        )}
        {p && step !== 'fill' && p.off.size < p.list.length && <Hint tone="amber">{step === 'copy' ? 'If you skip it, code that runs meanwhile finds the field empty. That’s fine when nobody works for a minute.' : `If you skip it, what code saved meanwhile goes away with ${job.temp}.`}</Hint>}
        {needsCode && <Hint>The window was closed since the code was read. Only certain places are ticked again. If you had ticked others, go back and start again from the list.</Hint>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {main}
          {p && <SecondaryButton disabled={!!busy} onClick={() => { say(step, 'Skipped.'); finish(step, { skipped: [...job.skipped, step] }); }}>{p.off.size === p.list.length ? 'Go on without copying' : 'Skip'}</SecondaryButton>}
          {step === 'rename' && bad && !bad.usedBy && job.id && <SecondaryButton disabled={!!busy} onClick={() => act.tool(org, cmd.openRecord(org.target, job.id ?? ''), (b, target) => b.orgOpen(target, 'record', false, job.id ?? '')).catch((e) => act.toast(errorText(e), 'error'))}><ExternalLink size={14} strokeWidth={2} aria-hidden />Rename it in Setup</SecondaryButton>}
        </div>
        {step === 'rename' && bad && !bad.usedBy && <Hint>In Setup, press Edit, change Field Name, and save. Then press Try again here: it sees the new name and goes on.</Hint>}
      </div>
    );
  };

  const over = !now;
  const small = { height: 28, padding: '0 12px', fontSize: 12.5 } as const;
  return (
    <ScrollSheets>
      <div style={{ ...sheet(t), flex: '0 0 auto', gap: 12, padding: '16px 18px 18px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <h2 style={{ flex: 1, minWidth: 200, margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>
            {goingBack ? `Going back to ${job.object}.${job.field}` : job.way === 'label' ? `“${job.oldLabel}” becomes “${job.label}”` : `${job.object}.${job.field} becomes ${job.next}`}
          </h2>
          {!over && steps.length > 1 && <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}><input type="checkbox" checked={going} onChange={() => setGoing(!going)} style={{ margin: 0, accentColor: t.accent }} />Go on by itself</label>}
          {canGoBack && <ToolButton Icon={Undo2} onClick={goBack} disabled={!!busy}>Go back</ToolButton>}
          {(over || !job.done.length) && <SecondaryButton onClick={onDone} disabled={!!busy} style={small}>{over ? 'Done' : 'Back to the list'}</SecondaryButton>}
        </div>
        {job.done.length > 0 && !over && <Hint>This is kept on this Mac: close the window and go on later if you need to.{job.done.includes('temp') && !job.done.includes('drop') && ` Until the end, ${job.object} has ${job.temp} too.`}</Hint>}
        <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column' }}>
          {steps.map((step, i) => {
            const done = job.done.includes(step);
            const live = step === now;
            const [title, does] = text[step];
            return (
              <li key={step} aria-current={live ? 'step' : undefined} style={{ display: 'flex', gap: 12, padding: '10px 0', borderTop: i ? `1px solid ${t.divider}` : 0, opacity: done || live ? 1 : 0.65 }}>
                <span aria-hidden style={{ flex: '0 0 22px', height: 22, display: 'grid', placeItems: 'center', borderRadius: 11, background: done ? tone('green')[0] : live ? t.accent : t.codeBg, color: done ? tone('green')[1] : live ? '#fff' : t.text2, fontSize: 12, fontWeight: 600 }}>{done ? <Check size={13} strokeWidth={2.5} /> : i + 1}</span>
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <strong style={{ fontSize: 13, fontWeight: 600, overflowWrap: 'anywhere' }}>{title}</strong>
                  <Hint>{done ? (said[step] ?? (job.skipped.includes(step) ? 'Skipped.' : 'Done.')) : does}</Hint>
                  {body(step)}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      {over && (goingBack || job.way === 'label' ? <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px' }}><Note tone="green">{goingBack ? `The code uses ${job.field} again. It was never renamed.` : `People see “${job.label}” now. The Release page’s History can undo it.`}</Note></div> : <After org={org} job={job} proof={proof} busy={busy?.says ?? ''} onProof={async () => { try { setProof(await prove()); } catch (e) { act.toast(errorText(e), 'error'); } finally { setBusy(null); } }} onLeave={onDone} />)}
      {askDialog}
      {sendDialog}
    </ScrollSheets>
  );
}

/** What's true afterwards, the places that can bring the old name back, and a stand-in for systems outside. */
function After({ org, job, proof, busy, onProof, onLeave }: { org: Org; job: Job; proof: Proof | null; busy: string; onProof: () => Promise<void>; onLeave: () => void }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const project = useLinkedProject();
  const deploy = useDeploys(org);
  const [ask, askDialog] = useConfirm(org, `This adds a formula field called ${job.field} to ${job.object}.`);
  const [send, sendDialog] = useSend(org, `This gives access to ${job.field}.`);
  const [state, setState] = useState<{ says: string; busy?: boolean; bad?: boolean } | null>(null);
  const [files, setFiles] = useState(false);
  const make = async () => {
    setState({ says: 'Making it', busy: true });
    try {
      const f = (await act.describeObject(org, job.object, false)).fields.find((x) => x.name === job.next);
      if (!f) throw { kind: 'invalid', message: `You can’t see ${job.next}.`, name: null };
      const made = standIn(f, job.field, job.next, job.oldLabel);
      if ('no' in made) return setState({ says: made.no, bad: true });
      const { version } = await readFiles(org, [{ type: 'CustomField', members: [`${job.object}.${job.next}`] }]);
      const r = await ask((confirmed) => deploy({ version, name: `Stand-in for ${job.object}.${job.field}`, edits: [{ type: 'CustomField', name: `${job.object}.${job.field}`, path: fieldPath(job.object, job.field), base: null, text: made.xml }], options: { confirmed } }, (i) => setState({ says: progress(i), busy: true })));
      if (!r.success) throw { kind: 'invalid', message: r.failures[0]?.problem ?? r.errorMessage ?? 'Salesforce didn’t take it.', name: null };
      const a = await copyAccess(org, send, job.object, job.next, job.field, true);
      setState({ says: `${job.field} shows what ${job.next} has, for ${plural(a.given, 'profile or permission set', 'profiles and permission sets')}.${a.refused.length ? ` Some access wasn’t given: ${a.refused[0]}` : ''}` });
    } catch (e) {
      setState(cancelled(e) ? null : { says: errorText(e), bad: true });
    }
  };
  const count = (x: number | null) => x?.toLocaleString() ?? '?';
  const others = s.orgs.filter((o) => o.username !== org.username);
  const renamed = job.way === 'rename';
  return (
    <>
      <div style={{ ...sheet(t), flex: '0 0 auto', gap: 16, padding: '16px 18px 18px' }}>
        <Section title="What’s true now">
          {!proof ? (busy ? <Loading>{busy}…</Loading> : <div><SecondaryButton onClick={() => void onProof()}>Look once more</SecondaryButton></div>) : (
            <>
              {proof.left.length ? (
                <Note tone="amber">{plural(proof.left.reduce((n, p) => n + p.hits.length, 0), 'place still has', 'places still have')} {job.field}, for this object or not certain: {proof.left.slice(0, 8).map((p) => `${p.name} (${typeLabel(p.type)}, line ${p.hits[0].line})`).join(', ')}{proof.left.length > 8 && ` and ${proof.left.length - 8} more files`}.</Note>
              ) : <Note tone="green">No Apex, page, component or email template has {job.object}.{job.field} any more{proof.missed.length ? ', as far as it could be read' : ''}.</Note>}
              {proof.missed.length > 0 && <Note tone="amber">{proof.missed.join('. ')}.</Note>}
              {proof.sameId !== null && (proof.sameId ? <Hint>It’s the same field as before: Salesforce kept its ID, {job.id}.</Hint> : <Note tone="red">The field has another ID than before. Look at it in Setup before going on.</Note>)}
              {job.filled !== null && proof.after !== null ? (job.filled === proof.after ? <Hint>{count(proof.after)} records have a value, as many as before.</Hint> : <Note tone="amber">{count(proof.after)} records have a value. Before it were {count(job.filled)}: people or code may have changed some meanwhile.</Note>) : <Hint tone="amber">The records with a value couldn’t be counted, so compare them yourself.</Hint>}
            </>
          )}
        </Section>
        {renamed && (
          <Section title="Before anyone deploys again">
            <Note tone="amber"><strong>Files with the old name bring the old field back.</strong> Deploying {job.object} from a project folder, a branch or another org that still has {job.field} makes that field again, empty, and points formulas, rules and list views at it.</Note>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              {project && proof && <SecondaryButton onClick={() => setFiles(!files)} aria-expanded={files}>{files ? 'Hide the project folder' : 'Change the project folder'}</SecondaryButton>}
              {others.length > 0 && <Select label="Rename it in another org" value="" plain options={[{ value: '', label: 'Rename it in another org…' }, ...others.map((o) => ({ value: o.username, label: o.name }))]} onChange={(u) => { if (!u) return; onLeave(); act.setActive(u); }} />}
            </div>
            {!project && <Hint>This org has no project folder linked, on Connections. Change the name in your files and branches too.</Hint>}
          </Section>
        )}
        {renamed ? (
          <Section title={`Does something outside still read ${job.field}?`}>
            <Hint>The old name is free now. A formula field with that name can show the new field’s values, so tools outside keep reading while they move over. Nobody can write to it: a system that saves in {job.field} gets an error until it uses {job.next}.{job.lookup && ` Queries through ${job.field.replace(/__c$/i, '__r')} don’t work with it.`} Delete it when nothing reads it.</Hint>
            {state && (state.bad ? <Note tone="red">{state.says}</Note> : state.busy ? <Loading>{state.says.replace(/…$/, '')}…</Loading> : <Note tone="green">{state.says}</Note>)}
            {(!state || state.bad) && <div><SecondaryButton onClick={() => void make()}>Make the stand-in</SecondaryButton></div>}
          </Section>
        ) : (
          <Section title={`When can ${job.field} go?`}>
            <Hint>Move the systems outside first: what they save in {job.field} doesn’t reach {job.next} by itself. Then change the layouts and reports, delete old flow versions that name it (Flows does that), ask Where Used, and delete it in Setup. Setup keeps it for 15 days.</Hint>
          </Section>
        )}
      </div>
      {files && project && proof && <div style={{ ...sheet(t), flex: '0 0 520px', overflow: 'hidden' }}><RenameProject project={project} object={job.object} field={job.field} world={proof.world} others={proof.others} next={job.next} label={job.label} /></div>}
      {askDialog}
      {sendDialog}
    </>
  );
}
