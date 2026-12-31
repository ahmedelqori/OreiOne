// Copies a query or a data extension from one business unit to another: it looks at what's
// there first, checks the SQL against that business unit's data extensions, and saves a backup
// of what it replaces.

import { useState } from 'react';
import type { McAccount, McNewQuery, McNewTable } from '../lib/marketing';
import type { Change, Picture } from '../lib/mc-picture';
import { backupFile, blockComments, checkQuery, notChecked, likeColumns, limitAfter, type Finding } from '../lib/mc-safe';
import { emptySetup, keptWords, readColumns, readQuery, readTable, tableByName, targetOf, withColumns, type Mode, type Query, type Setup, type Table } from '../lib/mc-setup';
import { plural } from '../lib/orgs';
import { Hint, Note } from './DataIO';
import { useMarketingChange } from './MarketingChange';
import type { SetupState } from './MarketingData';
import { Outcome, useWork } from './MarketingSafe';
import { useRemembered } from './Page';
import { Section, Select } from './Panels';
import { PrimaryButton, SecondaryButton } from './ui';
import { BackupFolder } from './WorkshopParts';

type Plan =
  | { kind: 'query'; there: Query | null; make: McNewQuery; found: Finding[]; open: string[]; target: Table | null }
  | { kind: 'table'; there: Table | null; make: McNewTable; missing: string[]; sendable: boolean; kept: string };
/** What the list of a business unit didn't have in it: then something that isn't found can be there all the same. */
type Cut = { cut: string };
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function CopyAcross({ change, was, now, across, all, account, setup, onAccounts }: { change: Change; was: Picture; now: Picture; across: boolean; all: McAccount[]; account: McAccount; setup: SetupState; onAccounts: () => void }) {
  // The side to copy from: the newer one, unless only the older one has it.
  const [back, setBack] = useState(!change.now);
  const from = back ? was : now;
  const item = back ? change.was : change.now;
  const others = all.filter((a) => a.name !== from.account);
  const [to, setTo] = useState((across ? (back ? now : was).account : '') || '');
  const target = others.find((a) => a.name === to) ?? null;
  const [ask, dialog] = useMarketingChange(target, onAccounts);
  const [prefs, savePrefs] = useRemembered<{ folder: string }>('mdivo-sf.marketing-safe', (raw) => ({ folder: typeof (raw as { folder?: unknown } | null)?.folder === 'string' ? (raw as { folder: string }).folder : '' }));
  const [plan, setPlan] = useState<(Plan & Cut) | null>(null);
  const work = useWork();
  if (!others.length) return <Hint>Sign in to another business unit to copy it there.</Hint>;
  if (!item) return null;
  const setting = (k: string) => item.settings.find(([x]) => x === k)?.[1] ?? '';
  const look = () =>
    work.run(async (b, say) => {
      setPlan(null);
      say(`Looking in ${target!.name}`);
      const listed = await b.marketingTables(target!.name);
      const tables = listed.items.map(readTable);
      const short = (what: string) => `Not all ${what} of ${target!.name} could be listed, so what isn’t found here can be there all the same.`;
      if (change.part === 'queries') {
        const queries = await b.marketingActivities(target!.name, 'queries');
        const there = queries.items.map((x) => readQuery(x)).find((q) => same(q.key, item.key) || same(q.name, item.name)) ?? null;
        const sql = blockComments(item.text);
        let s: Setup = { ...emptySetup(), tables, unread: listed.more ? [{ part: 'data extensions', why: '' }] : [] };
        // One that's there keeps writing where it writes now, and that can be another data extension than here.
        const into = (there ? targetOf(s, there.target) : tables.find((x) => same(x.name, setting('Writes to')) || same(x.key, setting('Writes to')))) ?? null;
        const name = there ? there.target.name || there.target.key : setting('Writes to');
        // The checks say less without the columns.
        const named = [into?.key ?? '', ...readQuery({ queryText: sql }).read.tables.map((x) => tableByName(s, x.name)?.key ?? '')];
        s = await withColumns(b, target!.name, s, named).catch(() => s);
        const mode = setting('How') as Mode;
        const columns = into ? (s.columns.get(into.key.toLowerCase()) ?? null) : null;
        const found = checkQuery(sql, { name, columns }, there ? there.mode : mode, s);
        const cut = listed.more ? short('data extensions') : queries.items.length < queries.count ? short('queries') : '';
        setPlan({ kind: 'query', there, found, open: notChecked(sql, columns ? null : name, s), target: into, cut, make: { name: item.name, key: item.key.slice(0, 36), description: setting('Description'), sql, target: into?.key ?? '', mode } });
        return;
      }
      const source = all.find((a) => a.name === from.account);
      if (!source) throw { kind: 'command', name: null, message: `Sign in to ${from.account} too: its columns are read there.` };
      say(`Reading ${item.name} in ${source.name}`);
      const original = (await b.marketingTables(source.name)).items.map(readTable).find((x) => same(x.key, item.key));
      if (!original) throw { kind: 'command', name: null, message: `${item.name} isn’t in ${source.name} anymore.` };
      const read = await b.marketingColumns(source.name, [original.key]);
      const columns = likeColumns(readColumns(read.items));
      if (read.more || !columns.length) throw { kind: 'command', name: null, message: `Not all columns of ${item.name} could be read in ${source.name}, so it can’t be copied.` };
      const there = tables.find((x) => same(x.key, original.key) || same(x.name, original.name)) ?? null;
      const has = there ? readColumns((await b.marketingColumns(target!.name, [there.key])).items) : [];
      const { kept } = original;
      setPlan({ kind: 'table', there, cut: listed.more ? short('data extensions') : '', kept: kept && !kept.sure ? keptWords(kept) : keptWords(null, original.until) === keptWords(null) ? '' : keptWords(null, original.until), sendable: original.sendable, missing: there ? columns.filter((c) => !has.some((h) => same(h.name, c.name))).map((c) => c.name) : [], make: { name: original.name, key: original.key.slice(0, 36), description: original.description, folder: null, columns, sendBy: null, keep: kept?.sure ? { length: kept.length, unit: kept.unit } : null, atEnd: kept?.sure ? false : null } });
    });
  const copy = () =>
    work.run(async (b, say) => {
      const name = target!.name;
      if (plan!.kind === 'query') {
        const { there, make, target: into } = plan!;
        const yes = await ask({
          title: `${there ? 'Replace the SQL of' : 'Make'} ${make.name} in ${name}?`,
          button: there ? 'Replace it' : 'Make it',
          danger: there?.mode === 'Overwrite',
          body: <p style={{ margin: 0 }}>{there ? `It ${there.mode === 'Overwrite' ? 'overwrites' : 'writes to'} ${there.target.name} there, and that stays. Its SQL as it is now is saved in ${prefs.folder} first.` : `It writes to ${into!.name} (${make.mode.toLowerCase()}). Nothing runs it until somebody puts it in an automation.`}</p>,
        });
        let backup = '';
        if (there) {
          say('Saving a backup');
          backup = ` The old one is in ${await b.marketingBackup(prefs.folder, backupFile(`${name} ${there.name}`), 'sql', there.sql)}: open it under Change safely and save it to put it back.`;
        }
        say('Copying it');
        const got = there ? await b.marketingQuerySave(name, yes, there.id, { modified: there.modified, text: there.sql }, make.sql) : await b.marketingQueryCreate(name, yes, make);
        if (!got.now) return { tone: 'amber', text: `It was sent, but what’s there now couldn’t be read. Look in ${name} before you copy it again.${backup}` };
        const now = readQuery(got.now);
        if (name === account.name) setup.patch((s) => ({ ...s, queries: [...s.queries.filter((q) => q.id !== now.id), now] }));
        setPlan(null);
        return now.sql.trim() === make.sql.trim() ? { tone: 'green', text: `${name} has it now.${backup}` } : { tone: 'red', text: `${name} has another SQL in it than this one. Look there.${backup}` };
      }
      const { make } = plan!;
      const yes = await ask({ title: `Make ${make.name} in ${name}?`, button: 'Make it', body: <p style={{ margin: 0 }}>It gets the same {plural(make.columns.length, 'column', 'columns')} and no rows. {make.keep ? keptWords({ ...make.keep, each: true, reset: false }) : 'Its rows are kept for good'}.{plan!.kind === 'table' && plan!.kept ? ` The original has another limit, which isn’t copied: ${plan!.kept.charAt(0).toLowerCase()}${plan!.kept.slice(1)}.` : ''}</p> });
      say('Making it');
      const got = await b.marketingTableCreate(name, yes, make);
      if (!got.now) return { tone: 'amber', text: `It was sent, but it isn’t there to read yet. Look in ${name} before you copy it again.` };
      const now = readTable(got.now);
      if (name === account.name) setup.patch((s) => ({ ...s, tables: [...s.tables.filter((x) => x.key !== now.key), now].sort((x, z) => x.name.localeCompare(z.name)) }));
      setPlan(null);
      const limit = make.keep && limitAfter(make.keep, null, now);
      if (limit && !limit.good) return { tone: 'red', text: `${name} has it now, empty. ${limit.text}` };
      return { tone: 'green', text: `${name} has it now, empty${plan!.sendable ? '. The original is for sending: set that in Contact Builder' : ''}.` };
    });
  const stuck = !!plan && (plan.kind === 'query' ? !plan.there && !plan.target : !!plan.there);
  return (
    <Section title="Copy it to another business unit">
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        {change.was && change.now && across && <Select label="Which one" value={back ? 'was' : 'now'} onChange={(v) => { setBack(v === 'was'); setTo(v === 'was' ? now.account : was.account); setPlan(null); }} options={[{ value: 'now', label: `The one of ${now.account}` }, { value: 'was', label: `The one of ${was.account}` }]} />}
        <Select label="Copy to" value={target?.name ?? ''} onChange={(v) => { setTo(v); setPlan(null); }} options={[{ value: '', label: 'Copy to…' }, ...others.map((a) => ({ value: a.name, label: `To ${a.name}` }))]} />
        <SecondaryButton disabled={!target || !!work.busy} onClick={() => void look()}>Look there first</SecondaryButton>
      </div>
      <Outcome work={work} />
      {plan?.kind === 'query' && (
        <>
          <Hint>{plan.there ? (plan.there.sql.trim() === plan.make.sql.trim() ? 'It has the same SQL there already.' : `It’s there already with other SQL, and ${plan.there.mode === 'Overwrite' ? 'overwrites' : 'writes to'} ${plan.there.target.name}.`) : plan.target ? `It isn’t there yet. It will write to ${plan.target.name}.` : ''}</Hint>
          {!plan.there && !plan.target && <Note tone="red">{target?.name} has no data extension “{setting('Writes to')}”. Copy that one first.</Note>}
          {plan.open.length > 0 && <Hint tone="amber">Not checked: the columns of {plan.open.join(', ')}.</Hint>}
          {plan.found.map((f) => <Hint key={f.text} tone={f.level === 'bad' ? 'red' : 'amber'}>{f.text}</Hint>)}
          {plan.there && <BackupFolder folder={prefs.folder} onPick={(folder) => savePrefs({ folder })} of="query" />}
        </>
      )}
      {plan?.kind === 'table' && (plan.there ? <Note tone="amber">It’s there already{plan.missing.length ? `, without ${plan.missing.join(', ')}. Columns of a data extension that exists are added in Contact Builder` : ', with all of these columns'}.</Note> : <Hint>It isn’t there yet. It gets {plan.make.columns.map((c) => c.name).join(', ')}.</Hint>)}
      {plan?.cut && <Hint tone="amber">{plan.cut}</Hint>}
      {plan && !stuck && <PrimaryButton disabled={!!work.busy || (plan.kind === 'query' && !!plan.there && (!prefs.folder || plan.there.sql.trim() === plan.make.sql.trim()))} onClick={() => void copy()} style={{ alignSelf: 'flex-start' }}>Copy it…</PrimaryButton>}
      {dialog}
    </Section>
  );
}
