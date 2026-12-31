// Service Cloud → Needs a look: the reasons on the left, their cases on the right. Each
// reason shows as soon as it's read, and one that fails says so by itself.

import { FileDown } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { many, type Within } from '../lib/service';
import { reader, readLooks, worldOf } from '../lib/service-load';
import { ISSUE_KEYS, ISSUES, together, type Issue, type Look } from '../lib/service-look';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Grid, Link } from './Loyalty';
import { Loading } from './OrgInfoParts';
import { MenuButton, Pane, Placeholder, saveItems, SHEETS, useTableExport } from './Page';
import { SearchField, Select } from './Panels';
import { WITHIN } from './Service';
import { Failed, More, old, SHOWN, useLoad, type Ctx } from './ServiceParts';
import { listRow, sheet, Spinner } from './ui';

type Looks = Partial<Record<Issue, Look>>;

export function LookTab({ c, within, onWithin, days, onDays }: { c: Ctx; within: Within; onWithin: (w: Within) => void; days: string; onDays: (d: string) => void }) {
  const { t, tone } = useUi();
  const { save } = useTableExport(() => {});
  const [issue, setIssue] = useState<Issue | ''>('');
  const [search, setSearch] = useState('');
  const [looks, setLooks] = useState<Looks>({});
  const run = useRef(0);
  const { error, loading } = useLoad(c, `${within} ${days}`, async () => {
    const mine = ++run.current;
    const w = await worldOf(c.org, c.tick);
    if (mine === run.current) setLooks({});
    await readLooks(c.org, w, reader(c.org).rows, within, days, new Date(), c.tick, (k, look) => mine === run.current && setLooks((p) => ({ ...p, [k]: look })));
    return true;
  });
  const all = useMemo(() => together(looks), [looks]);
  if (error) return <Failed c={c} error={error} />;
  if (!Object.keys(looks).length) return <Pane><Placeholder>Looking for cases that need a look…</Placeholder></Pane>;
  const q = search.trim().toLowerCase();
  const list = all.filter((x) => (!issue || x.is.includes(issue)) && (!q || `${x.number} ${x.subject} ${x.owner} ${x.status}`.toLowerCase().includes(q)));
  const failed = ISSUE_KEYS.filter((k) => looks[k]?.error);
  const one = issue ? looks[issue] : undefined;
  const waiting = ISSUE_KEYS.filter((k) => !looks[k]).length;
  const item = (k: Issue | '', label: string, look: Look | undefined, n: number) => (
    <button key={k} type="button" aria-pressed={issue === k} className={issue === k ? undefined : 'od-row'} title={look?.off} onClick={() => setIssue(k)} style={{ ...listRow(t, issue === k), display: 'flex', gap: 8, padding: '7px 10px', border: 0, color: n ? t.text : t.text2, fontSize: 13, textAlign: 'left' }}>
      <span style={{ flex: 1, minWidth: 0 }}>{label}</span>
      <span style={{ color: look?.error ? tone('amber')[1] : t.text2, fontVariantNumeric: 'tabular-nums' }}>{!look ? <Spinner size={11} /> : look.error ? 'Failed' : look.off ? 'Off' : `${n.toLocaleString('en-US')}${look.cut ? '+' : ''}`}</span>
    </button>
  );
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '0 0 220px' }}>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '8px 0' }}>
          {item('', 'Any of these', {}, all.length)}
          <div style={{ margin: '6px 16px', borderTop: `1px solid ${t.divider}` }} />
          {ISSUE_KEYS.map((k) => item(k, ISSUES[k].label, looks[k], all.filter((x) => x.is.includes(k)).length))}
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 14px 10px 18px', borderBottom: `1px solid ${t.divider}` }}>
          <h2 role="status" style={{ flex: '1 1 130px', minWidth: 'max-content', margin: 0, fontSize: 15, fontWeight: 600 }}>{issue === 'email' ? many(list.length, 'email', 'emails') : `${many(list.length, 'case needs', 'cases need')} a look`}</h2>
          <Select plain label="Almost due" value={within} onChange={onWithin} options={WITHIN} />
          <Select plain label="Quiet for" value={days} onChange={onDays} options={['3', '7', '14', '30'].map((value) => ({ value, label: `Quiet for ${value} days` }))} />
          <SearchField value={search} onChange={setSearch} placeholder="Find a case" width={130} />
          <MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, 'Cases to look at', ['Case', 'Subject', 'Status', 'Owner', 'Created', 'Needs a look', 'Why', 'Id'], list.map((x) => [x.number, x.subject, x.status, x.owner, x.created.slice(0, 10), x.is.map((k) => ISSUES[k].label).join(', '), x.is.map((k) => x.reasons[k]).join('; '), x.id]))).map((m) => ({ ...m, disabled: !list.length }))} />
        </div>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 18px 16px' }}>
          {issue && <Hint>{ISSUES[issue].what}</Hint>}
          {one?.cut && <Hint tone="amber">{one.cut}</Hint>}
          {one?.error ? <Note tone="amber">This couldn’t be read: {errorText(one.error)}</Note> : !issue && failed.length > 0 && <Note tone="amber">Not checked, because Salesforce didn’t answer: {failed.map((k) => ISSUES[k].label.toLowerCase()).join(', ')}. Click one to see why.</Note>}
          {!issue && waiting > 0 && loading && <Loading>{many(waiting, 'more reason is', 'more reasons are')} being checked…</Loading>}
          {list.length ? (
            <Grid
              head={['Case', 'Needs a look', 'Subject', 'Status', 'Owner', 'Age']}
              rows={list.slice(0, SHOWN).map((x) => {
                const go = () => (x.number ? c.openCase(x.id) : c.open(x.id, 'the email'));
                return {
                  key: x.id, onClick: go,
                  cells: [
                    <Link key="n" title={x.number ? 'See its story' : 'Open it in Salesforce'} onClick={go}>{x.number || 'Email'}</Link>,
                    <span key="w" title={x.is.map((k) => x.reasons[k]).join('\n')} style={{ color: tone('amber')[1] }}>{issue ? x.reasons[issue] : x.is.map((k) => ISSUES[k].label).slice(0, 2).join(', ')}{!issue && x.is.length > 2 && <span style={{ color: t.text2 }}> and {x.is.length - 2} more</span>}</span>,
                    <span key="s" title={x.subject}>{x.subject}</span>,
                    x.status, x.owner, old(x.created).replace(' old', ''),
                  ],
                };
              })}
            />
          ) : (
            !one?.error && (one || !waiting || q) && <Placeholder>{one?.off ?? (q ? 'No cases match.' : issue ? (issue === 'email' ? 'No such emails.' : 'No case has this.') : 'Nothing found by the checks that could run.')}</Placeholder>
          )}
          {issue && !one && <Loading>Reading…</Loading>}
          <More n={list.length} />
        </div>
      </div>
    </div>
  );
}
