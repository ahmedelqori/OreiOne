// Service Cloud → Setup check: each part of the setup, what's wrong with it, what to do,
// and its page in Setup. The rules, processes and addresses are files, which take longer:
// the rest shows while they're read.

import { CircleCheck, CircleDashed, ExternalLink, RefreshCw, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { many } from '../lib/service';
import { reader, readGone, readSetup, serviceFiles, worldOf } from '../lib/service-load';
import { setupParts, type SetupPart } from '../lib/service-setup';
import { useUi } from '../theme/theme';
import { Hint } from './DataIO';
import { Grid } from './Loyalty';
import { LinkButton, Loading } from './OrgInfoParts';
import { ErrorAlert, Pane, Placeholder, SHEETS } from './Page';
import { Failed, SHOWN, useLoad, type Ctx } from './ServiceParts';
import { listRow, sheet } from './ui';

/** Parts that are nothing without their files. */
const IN_FILES = new Set(['assignment', 'responses', 'escalation', 'email']);
const NO_FILES = { texts: new Map<string, string>() };
const NOBODY = new Set<string>();

export function SetupTab({ c }: { c: Ctx }) {
  const { t, tone } = useUi();
  const [key, setKey] = useState('queues');
  const base = useLoad(c, 'setup', async () => {
    const w = await worldOf(c.org, c.tick);
    return { w, ...(await readSetup(reader(c.org).rows, w)) };
  });
  const files = useLoad(c, 'files', async () => {
    const read = await serviceFiles(c.org, await worldOf(c.org, c.tick), c.tick);
    return { read, gone: await readGone(reader(c.org).rows, read) };
  });
  const parts = useMemo(() => (base.value ? setupParts({ ...base.value, files: files.value?.read ?? NO_FILES, gone: files.value?.gone ?? NOBODY, now: new Date() }) : null), [base.value, files.value]);
  if (base.error) return <Failed c={c} error={base.error} />;
  if (!parts) return <Pane><Placeholder>Reading how service is set up…</Placeholder></Pane>;
  const waits = (p: SetupPart) => IN_FILES.has(p.key) && !files.value && files.loading;
  const p = parts.find((x) => x.key === key) ?? parts[0];
  const amber = tone('amber')[1];
  const look: Record<SetupPart['state'], { Icon: LucideIcon; color: string }> = { ok: { Icon: CircleCheck, color: tone('green')[1] }, look: { Icon: TriangleAlert, color: amber }, none: { Icon: CircleDashed, color: t.text2 }, off: { Icon: CircleDashed, color: t.text2 }, unknown: { Icon: TriangleAlert, color: t.text2 } };
  const bad = parts.filter((x) => x.state === 'look').length;
  const under = (x: SetupPart) => (waits(x) ? 'Reading…' : x.state === 'off' ? 'Not switched on' : x.state === 'unknown' ? 'Couldn’t read it' : x.state === 'look' ? many(x.findings.length, 'thing to look at', 'things to look at') : x.state === 'none' ? 'None' : 'Looks good');
  const unread = parts.filter((x) => x.state === 'unknown' && !waits(x)).length;
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '0 0 220px' }}>
        <div role="status" style={{ padding: '12px 16px', borderBottom: `1px solid ${t.divider}`, fontSize: 13, fontWeight: 600, color: bad ? amber : t.text }}>{bad ? `${many(bad, 'part needs', 'parts need')} a look` : files.loading ? 'Still reading' : unread ? `${many(unread, 'part', 'parts')} couldn’t be read` : 'Nothing found'}</div>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '6px 0' }}>
          {parts.map((x) => {
            const { Icon, color } = waits(x) ? { Icon: RefreshCw, color: t.text2 } : look[x.state];
            return (
              <button key={x.key} type="button" aria-pressed={p.key === x.key} className={p.key === x.key ? undefined : 'od-row'} onClick={() => setKey(x.key)} style={{ ...listRow(t, p.key === x.key), display: 'flex', gap: 9, padding: '7px 10px', border: 0, color: t.text, fontSize: 13, textAlign: 'left' }}>
                <Icon size={16} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', marginTop: 1, color }} />
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block' }}>{x.title}</span>
                  <span style={{ fontSize: 11.5, color: t.text2 }}>{under(x)}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 14, padding: '16px 18px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{p.title}</h2>
              <Hint>{p.what}</Hint>
            </div>
            <LinkButton Icon={ExternalLink} onClick={() => c.setup(p.page, `${p.title} in Setup`)}>Open in Setup</LinkButton>
          </div>
          {waits(p) ? (
            <Loading>Reading the files. This takes about a minute, more on a slow org…</Loading>
          ) : (
            <>
              {p.findings.slice(0, SHOWN).map((f) => (
                <div key={f.text} style={{ display: 'flex', gap: 8, fontSize: 13, lineHeight: 1.45 }}>
                  <TriangleAlert size={15} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', marginTop: 2, color: amber }} />
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}><span style={{ color: amber }}>{f.text}</span> <span style={{ color: t.text2 }}>{f.fix}</span></span>
                </div>
              ))}
              {p.state === 'unknown' ? <ErrorAlert>{p.say}</ErrorAlert> : p.state === 'none' && !p.say ? <Hint>None in this org.</Hint> : p.say && <Hint>{p.say}</Hint>}
              {p.rows.length > 0 && <Grid head={p.head} rows={p.rows.slice(0, SHOWN).map((cells, i) => ({ key: String(i), cells: cells.map((x, n) => <span key={n} title={x}>{x}</span>) }))} />}
              {p.rows.length > SHOWN && <Hint>The first {SHOWN} of {p.rows.length.toLocaleString('en-US')} show here.</Hint>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
