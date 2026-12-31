// Rename a Field, in the project folder: the same places in the project's files, shown
// first and then written. Nothing goes to an org.

import { FolderPen } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { getBackend } from '../lib/backend';
import { plural } from '../lib/orgs';
import { firstTicks, projectEdits, readParts, settle, type Part } from '../lib/rename';
import type { World } from '../lib/rename-read';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Loading } from './OrgInfoParts';
import { ErrorAlert } from './Page';
import { Places } from './Rename';
import { PrimaryButton, SecondaryButton } from './ui';

/** `others`: objects of the org with a field of the same name. */
export function RenameProject({ project, object, field, world, others, next, label }: { project: string; object: string; field: string; world: World; others: string[]; next: string; label: string }) {
  const { act } = useStore();
  const { t } = useUi();
  const [parts, setParts] = useState<Part[] | null>(null);
  const [ticks, setTicks] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState('');
  const [done, setDone] = useState(0);
  const [saving, setSaving] = useState(false);

  const read = async () => {
    setError('');
    setParts(null);
    setDone(0);
    try {
      const files = await (await getBackend()).renameProjectRead(project, field);
      // Salesforce's list is about the org's files, so only the names decide here.
      const all = settle(readParts(files.map((f) => ({ ...f, type: '', name: f.path })), world), world, others, null, null).filter((p) => p.hits.some((h) => h.who !== 'other'));
      setParts(all);
      setTicks(firstTicks(all));
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => void read(), [project, object, field]); // eslint-disable-line react-hooks/exhaustive-deps

  const edits = useMemo(() => (parts ? projectEdits(parts, ticks, world, next, label) : []), [parts, ticks, next, label, world]);
  const write = async () => {
    setSaving(true);
    setError('');
    try {
      const n = await (await getBackend()).renameProjectSave(project, edits);
      setDone(n);
      act.toast(`Changed ${plural(n, 'file', 'files')} in the project`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, padding: '16px 18px 20px' }}>
        <Hint>Files in {project} that name {object}.{field}. Here layouts, permission sets, flows and reports have the name as text, so they’re in the list too.</Hint>
        {error && <ErrorAlert action={<SecondaryButton onClick={() => void read()} style={{ height: 26, fontSize: 12.5 }}>Look again</SecondaryButton>}>{error}</ErrorAlert>}
        {!parts && !error && <Loading>Reading the project…</Loading>}
        {parts && !parts.length && <Hint>No file in the project’s package folders has {field} for {object}.</Hint>}
        {done > 0 ? <Note tone="green">{plural(done, 'file is', 'files are')} changed. Git shows what changed, and can take it back. Other branches still have the old name.</Note> : parts && <Places parts={parts} next={next} ticks={ticks} onTicks={setTicks} locked={saving} />}
      </div>
      {parts && parts.length > 0 && !done && (
        <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 12, padding: '11px 18px', borderTop: `1px solid ${t.divider}` }}>
          <PrimaryButton onClick={() => void write()} disabled={!edits.length || saving}><FolderPen size={14} strokeWidth={2} aria-hidden />{saving ? 'Writing…' : `Change ${plural(edits.length, 'file', 'files')}`}</PrimaryButton>
          <Hint>Commit your other work first, so this is easy to see and to take back. Rename the field in the org before you deploy these.</Hint>
        </div>
      )}
    </>
  );
}
