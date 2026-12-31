// The question before a deploy or a validation is sent: which tests run, what to
// ignore, and the one for production. Deploy & Retrieve asks it for the active
// connection, and Ship.tsx for each production org.

import { CloudUpload } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { folderName } from '../lib/analyzer';
import type { DeployInput } from '../lib/backend';
import { TEST_LEVELS, parseTests, testProblem, type Item, type TestLevel } from '../lib/deploy';
import { isSfError, type Org, type ProductionOrg } from '../lib/types';
import { cmd, useStore, type Actions } from '../state/store';
import { useUi } from '../theme/theme';
import { ProjectError } from './DeployParts';
import { Footer, Modal, Note } from './Dialogs';
import { CloseButton, CmdLine, PrimaryButton, SecondaryButton, Spinner, Switch, fieldStyle } from './ui';

/** The choices that stay the same from one deploy to the next. */
export interface TestPrefs {
  testLevel: TestLevel;
  tests: string;
  ignoreWarnings: boolean;
}

/** What to send, whichever org it goes to. */
export interface Sending extends TestPrefs {
  project: string;
  items: Item[];
  version: string | null;
  checkOnly: boolean;
  ignoreConflicts: boolean;
  /** The project's files as they were compared, when they have to be the same still. */
  fingerprint?: string | null;
}

export function sendLine(org: Org, w: Sending): string {
  const named = w.testLevel === 'RunSpecifiedTests' ? parseTests(w.tests) : [];
  const flags = [w.testLevel !== 'default' && ` --test-level ${w.testLevel}`, named.map((x) => ` --tests ${x}`).join(''), w.checkOnly && ' --dry-run', w.ignoreWarnings && ' --ignore-warnings', w.ignoreConflicts && ' --ignore-conflicts'].filter(Boolean).join('');
  return cmd.deployStart(org.target, w.project, flags);
}

/** Starts it. Returns the deployment's ID, or null when the project has nothing for what's picked. */
export async function sendDeploy(act: Actions, org: Org, w: Sending, confirmed: string | null): Promise<string | null> {
  const input: DeployInput = {
    project: w.project,
    target: org.username,
    items: w.items,
    version: w.version,
    testLevel: w.testLevel === 'default' ? null : w.testLevel,
    tests: w.testLevel === 'RunSpecifiedTests' ? parseTests(w.tests) : [],
    checkOnly: w.checkOnly,
    ignoreWarnings: w.ignoreWarnings,
    ignoreConflicts: w.ignoreConflicts,
    confirmed,
    fingerprint: w.fingerprint ?? null,
  };
  const r = await act.tool(org, sendLine(org, w), (b) => b.deployStart(input));
  const { id } = (r.result ?? {}) as { id?: unknown };
  return typeof id === 'string' && id ? id : null;
}

export function DialogHead({ id, title, sub, onClose }: { id: string; title: string; sub?: ReactNode; onClose: () => void }) {
  const { t } = useUi();
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '18px 24px 14px' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <h2 id={id} style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>
          {title}
        </h2>
        {sub && <div style={{ marginTop: 4, fontSize: 12.5, lineHeight: 1.45, color: t.text2 }}>{sub}</div>}
      </div>
      <CloseButton onClick={onClose} />
    </div>
  );
}

/** Which tests run, and their names when the person picks them. */
export function TestChoice({ prefs, savePrefs, items }: { prefs: TestPrefs; savePrefs: (p: Partial<TestPrefs>) => void; items: Item[] }) {
  const { t } = useUi();
  const level = prefs.testLevel;
  const tests = parseTests(prefs.tests);
  const testClasses = (items.find((i) => i.type === 'ApexClass')?.members ?? []).filter((m) => /test/i.test(m) && m !== '*');
  const levelInfo = TEST_LEVELS.find((l) => l.value === level) ?? TEST_LEVELS[0];
  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <label htmlFor="od-d-level" style={{ fontSize: 12.5, fontWeight: 600 }}>
          Apex tests
        </label>
        <select id="od-d-level" value={level} onChange={(e) => savePrefs({ testLevel: e.target.value as TestLevel })} style={{ ...fieldStyle(t), height: 28 }}>
          {TEST_LEVELS.map((l) => (
            <option key={l.value} value={l.value}>
              {l.label}
            </option>
          ))}
        </select>
        <span style={{ fontSize: 12, lineHeight: 1.4, color: t.text2 }}>{levelInfo.hint}</span>
      </div>
      {level === 'RunSpecifiedTests' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label htmlFor="od-d-tests" style={{ fontSize: 12.5, fontWeight: 600 }}>
            Test classes to run
          </label>
          <textarea id="od-d-tests" value={prefs.tests} onChange={(e) => savePrefs({ tests: e.target.value })} rows={3} placeholder="AccountServiceTest, OpportunityTriggerTest" spellCheck={false} style={{ ...fieldStyle(t), height: 'auto', minHeight: 64, padding: '7px 10px', fontFamily: t.mono, fontSize: 12.5, resize: 'vertical' }} />
          <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 12, color: t.text2 }}>
            Commas, spaces or one per line. A method too: Class.method.
            {testClasses.length > 0 && (
              <button type="button" className="od-act" onClick={() => savePrefs({ tests: [...new Set([...tests, ...testClasses])].join(', ') })} style={{ height: 22, padding: '0 6px', border: 0, borderRadius: 6, background: 'transparent', color: t.accentText, fontSize: 12, fontWeight: 600 }}>
                Add the {testClasses.length} test {testClasses.length === 1 ? 'class' : 'classes'} picked
              </button>
            )}
          </span>
        </div>
      )}
    </>
  );
}

/**
 * `mode` says beforehand whether it only checks, and hides that choice; `children`
 * go on top, and `wait` says why it can't be sent yet. `send` sends it another
 * way than straight away, and gives its ID.
 */
export function DeployDialog({ org, project, items, count, version, prefs, savePrefs, compared, onClose, onStarted, mode, wait, send, children }: { org: Org; project: string; items: Item[]; count: number; version: string | null; prefs: TestPrefs; savePrefs: (p: Partial<TestPrefs>) => void; compared: boolean; onClose: () => void; onStarted: (id: string) => void; mode?: 'check' | 'deploy'; wait?: string | null; send?: (w: Sending, confirmed: string | null) => Promise<string | null>; children?: ReactNode }) {
  const { s, act } = useStore();
  const { t, tone } = useUi();
  const [checkOnly, setCheckOnly] = useState(mode === 'check');
  const [ignoreConflicts, setIgnoreConflicts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [askProd, setAskProd] = useState<ProductionOrg | null>(null);
  const [nothing, setNothing] = useState(false);
  const problem = testProblem(prefs.testLevel, prefs.tests) ?? wait ?? null;
  const sending: Sending = { project, items, version, testLevel: prefs.testLevel, tests: prefs.tests, ignoreWarnings: prefs.ignoreWarnings, checkOnly, ignoreConflicts };

  // What is being sent can't be called back from here, so the dialog stays until its ID is known.
  const sent = useRef(false);
  const close = () => !sent.current && onClose();
  const go = async (confirmed: string | null) => {
    if (sent.current) return;
    sent.current = true;
    setBusy(true);
    setError(null);
    setNothing(false);
    try {
      const id = await (send ? send(sending, confirmed) : sendDeploy(act, org, sending, confirmed));
      if (id) onStarted(id);
      else setNothing(true);
    } catch (e) {
      if (isSfError(e) && e.kind === 'production' && e.production) setAskProd(e.production);
      else setError(e);
    } finally {
      sent.current = false;
      setBusy(false);
    }
  };
  const [warnBg, warnFg] = tone('amber');
  return (
    <Modal onClose={close} labelledBy="od-deploy-title" width={580}>
      <DialogHead id="od-deploy-title" title={`${checkOnly ? 'Validate' : 'Deploy'} ${count.toLocaleString()} ${count === 1 ? 'item' : 'items'} to ${org.name}`} sub={<>From {folderName(project)}. Salesforce {checkOnly ? 'checks it all and saves nothing' : 'saves all of it, or none of it if anything fails'}.</>} onClose={close} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '0 24px' }}>
        {!compared && <Note>You haven’t compared these with {org.name}. Compare shows each file the deploy changes before anything happens.</Note>}
        {children}
        {!mode && <Switch on={checkOnly} onClick={() => setCheckOnly((v) => !v)} title="Validate only" hint="Runs the deploy and its tests, then rolls it all back. If it passes with tests, you can quick deploy it within 10 days without running them again." />}
        <TestChoice prefs={prefs} savePrefs={savePrefs} items={items} />
        <Switch on={prefs.ignoreWarnings} onClick={() => savePrefs({ ignoreWarnings: !prefs.ignoreWarnings })} title="Deploy even with warnings" hint="Warnings don’t stop the deploy. Errors still do." />
        {org.tracksSource && <Switch on={ignoreConflicts} onClick={() => setIgnoreConflicts((v) => !v)} title="Ignore conflicts" hint={`Deploys even files that changed in ${org.name} since you last retrieved them, replacing those changes.`} />}
        {s.settings.showCommands && <CmdLine>{sendLine(org, sending)}</CmdLine>}
        {askProd && (
          <div role="alert" style={{ padding: '9px 12px', borderRadius: t.bannerRadius, background: warnBg, color: warnFg, fontSize: 13, lineHeight: 1.45 }}>
            <strong>{askProd.orgId ? `${org.name} is a production org.` : `OreiOne couldn’t check what kind of org ${org.name} is,`}</strong> {askProd.orgId ? `Salesforce reports it as ${askProd.orgName ?? 'this org'}${askProd.edition ? ` (${askProd.edition})` : ''}.` : 'so it treats it as production.'} The deploy changes it for everyone who uses it.{!mode && ' Validate only doesn’t need this.'}
          </div>
        )}
        {nothing && <Note>Nothing to deploy: the project has no files for what’s picked.</Note>}
        {error !== null && <ProjectError error={error} org={org} project={project} onIgnored={() => setError(null)} />}
      </div>
      <Footer>
        <SecondaryButton onClick={close} disabled={busy} title={busy ? 'It’s being sent. You can stop it once Salesforce has it.' : undefined}>
          Cancel
        </SecondaryButton>
        <PrimaryButton danger={!!askProd && !checkOnly} onClick={() => go(checkOnly ? null : (askProd?.confirm ?? null))} disabled={busy || !!problem} title={problem ?? undefined}>
          {busy ? <Spinner size={13} color="#ffffff" /> : <CloudUpload size={14} strokeWidth={2.2} aria-hidden />}
          {busy ? 'Starting…' : checkOnly ? 'Validate' : askProd ? 'Deploy to production' : 'Deploy'}
        </PrimaryButton>
      </Footer>
    </Modal>
  );
}
