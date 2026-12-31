// Changing data extensions of Marketing Cloud: clear one after its rows are saved, change how
// long rows are kept, make a new one, and move and describe many at once.

import { useMemo, useState } from 'react';
import type { McKeep, McNewTable } from '../lib/marketing';
import { autosOf, impactOf } from '../lib/mc-impact';
import { backupFile, columnLine, folderToMake, likeColumns, limitAfter, planTidy, readColumnList, readFolders, tidyLines, type Folder } from '../lib/mc-safe';
import { columnsOf, keptWords, readColumns, readTable, type Kept, type Table } from '../lib/mc-setup';
import { plural } from '../lib/orgs';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { Hint, Labeled, Note } from './DataIO';
import { NumberField } from './Dialogs';
import { TableField } from './MarketingData';
import { Answer, Title, useAsk } from './MarketingParts';
import { BODY, Outcome, Touches, useWork, type Safe } from './MarketingSafe';
import { DataTable, Working, type TableSort } from './Page';
import { Section, Select } from './Panels';
import { fieldStyle, PrimaryButton, SecondaryButton, Switch } from './ui';
import { Back } from './WorkshopFix';
import { BackupFolder, WasNow } from './WorkshopParts';

const UNITS: Kept['unit'][] = ['Days', 'Weeks', 'Months', 'Years'];
const START: McKeep = { length: 6, unit: 'Months' };
const eachWords = (k: McKeep) => keptWords({ ...k, each: true, reset: false });

export function TablePane({ safe, table, onLike }: { safe: Safe; table: Table; onLike: () => void }) {
  const { t } = useUi();
  const { account, s, setup, ask, folder, onFolder } = safe;
  const work = useWork();
  const [tick, setTick] = useState(0);
  const [typed, setTyped] = useState('');
  const [keep, setKeep] = useState<McKeep>(table.kept ? { length: table.kept.length, unit: table.kept.unit } : START);
  const rows = useAsk(true, `${table.key} ${tick}`, async (b) => Number((await b.marketingRows(account, table.key, 1, 1, null)).count));
  const many = rows.data !== null && Number.isFinite(rows.data) ? rows.data : null;
  const same = table.kept?.length === keep.length && table.kept.unit === keep.unit;
  const clear = () =>
    work.run(async (b, say) => {
      const n = many!;
      const yes = await ask({
        title: `Clear ${table.name}?`,
        button: `Take out ${n.toLocaleString()} ${n === 1 ? 'row' : 'rows'}`,
        danger: true,
        body: (
          <>
            <p style={{ margin: 0 }}>All rows go out. First they’re saved as a CSV file in {folder}, then all are read a second time and compared. Nothing is cleared when a row is missing there, or was added or changed meanwhile, or while an automation that writes to it runs. To put the rows back, import that file in Contact Builder.</p>
            <Touches s={s} tableKey={table.key} />
          </>
        ),
      });
      say(`Saving ${n.toLocaleString()} rows, then reading them once more`);
      const got = await b.marketingTableClear(account, yes, table.key, typed.trim(), n, folder, autosOf(impactOf(s, table)));
      setTyped('');
      setTick((x) => x + 1);
      const file = `Its ${got.saved.toLocaleString()} rows are in ${got.path}. To put them back, import that file in Contact Builder. They’re personal data: keep it safe.`;
      if (got.left === 0) return { tone: 'green', text: `It’s empty now. ${file}` };
      return { tone: 'amber', text: `${got.answered ? 'Marketing Cloud took it' : 'No answer came'}, and ${got.left === null ? 'how many rows are left couldn’t be read' : `it still has ${got.left.toLocaleString()} rows. Clearing can take a moment`}. Look again before you clear it once more. ${file}` };
    });
  const saveRows = () =>
    work.run(async (b, say) => {
      say('Saving the rows');
      const got = await b.marketingTableBackup(account, table.key, table.name, folder);
      return { tone: 'green', text: `${got.saved.toLocaleString()} rows are in ${got.path}. They’re personal data: keep the file safe.` };
    });
  const retain = () =>
    work.run(async (b, say) => {
      const yes = await ask({
        title: `Change how long ${table.name} keeps its rows?`,
        button: 'Change it',
        danger: true,
        body: <><WasNow field="Rows" was={keptWords(table.kept)} now={eachWords(keep)} /><p style={{ margin: 0 }}>Rows that are too old by the new rule can be deleted soon after. That can’t be taken back: only the settings are saved first, in {folder}, not the rows.</p></>,
      });
      say('Saving a backup');
      const backup = await b.marketingBackup(folder, backupFile(`${table.name} settings`), 'json', JSON.stringify(table, null, 2));
      say('Changing it');
      const got = await b.marketingTableChange(account, yes, table.key, table.modified, { folder: null, description: null, keep });
      if (!got.now) return { tone: 'amber', text: 'It was sent, but what’s there now couldn’t be read. Read the setup again and look.' };
      const now = readTable(got.now);
      setup.patch((x) => ({ ...x, tables: x.tables.map((o) => (o.key === now.key ? now : o)) }));
      const { good, text } = limitAfter(keep, table.kept, now);
      return { tone: good ? 'green' : 'red', text: good ? `Changed. ${text} The old settings are in ${backup}: to go back, choose that time here again.` : `${text} The old settings are in ${backup}.` };
    });
  return (
    <>
      {work.busy && <Working />}
      <Title sub={[table.key, keptWords(table.kept, table.until)].join(' · ')} aside={<SecondaryButton style={{ height: 28, fontSize: 12.5 }} onClick={onLike}>Make one like it…</SecondaryButton>}>{table.name}</Title>
      <div style={BODY}>
        <Outcome work={work} />
        <Section title="What it touches"><Touches s={s} tableKey={table.key} /></Section>
        <BackupFolder folder={folder} onPick={onFolder} of="data extension" />
        <Section title="Clear it">
          <Answer of={rows}>{() => <Hint>{many === null ? 'Marketing Cloud doesn’t say how many rows it has.' : many === 0 ? 'It’s empty.' : `It has ${many.toLocaleString()} ${many === 1 ? 'row' : 'rows'}.`}</Hint>}</Answer>
          {!!many && (
            <>
              <Labeled label={`Type its name to clear it: ${table.name}`}>
                <input value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} autoComplete="off" style={{ ...fieldStyle(t), width: '100%', maxWidth: 380 }} />
              </Labeled>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <PrimaryButton danger disabled={!!work.busy || !folder || typed.trim() !== table.name} onClick={() => void clear()}>Save the rows, then clear it…</PrimaryButton>
                <SecondaryButton disabled={!!work.busy || !folder} onClick={() => void saveRows()}>Only save the rows</SecondaryButton>
              </div>
            </>
          )}
        </Section>
        <Section title="How long rows are kept">
          {table.kept?.sure ? (
            <>
              <KeepFields keep={keep} onChange={setKeep} />
              <Hint>Only the time changes. Taking the limit off is done in Contact Builder.</Hint>
              <SecondaryButton disabled={!!work.busy || !folder || same} onClick={() => void retain()} style={{ alignSelf: 'flex-start' }}>Change how long…</SecondaryButton>
            </>
          ) : (
            <>
              <Hint>{keptWords(table.kept, table.until)}.</Hint>
              <Hint tone={table.kept || table.until ? 'amber' : undefined}>{table.kept || table.until ? 'With this kind of limit, the data extension itself can be deleted with its rows. Salesforce’s own pages contradict each other about which setting does that, so OreiOne doesn’t change it. Only Contact Builder shows which it is here.' : 'OreiOne only changes the time where each row is deleted on its own day already. Set a limit in Contact Builder.'}</Hint>
            </>
          )}
        </Section>
      </div>
    </>
  );
}

function KeepFields({ keep, onChange }: { keep: McKeep; onChange: (k: McKeep) => void }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 13 }}>
      Delete each row after
      <NumberField label="How long" value={keep.length} min={1} max={999} onChange={(length) => onChange({ ...keep, length })} />
      <Select label="Unit" value={keep.unit} onChange={(unit) => onChange({ ...keep, unit })} options={UNITS.map((u) => ({ value: u, label: u.toLowerCase() }))} />
    </div>
  );
}

const slug = (name: string) => name.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36);

export function NewTablePane({ safe, like, onClose, onMade }: { safe: Safe; like: Table | null; onClose: () => void; onMade: (key: string) => void }) {
  const { t } = useUi();
  const { account, s, setup, ask } = safe;
  const work = useWork();
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [about, setAbout] = useState('');
  const [from, setFrom] = useState<Table | null>(like);
  const [text, setText] = useState<string | null>(null);
  const [folder, setFolder] = useState(like?.folder ?? '');
  const [sendBy, setSendBy] = useState('');
  const [keep, setKeep] = useState<McKeep | null>(null);
  const folders = useAsk(true, account, async (b) => readFolders((await b.marketingFolders(account)).items));
  const copied = useAsk(!!from, from?.key ?? '', async () => {
    const got = await setup.columns([from!.key]);
    return { key: from!.key, lines: likeColumns(columnsOf(got, from) ?? []).map(columnLine).join('\n') };
  });
  const list = text ?? (from && copied.data?.key === from.key ? copied.data.lines : '');
  const { columns, problems } = useMemo(() => readColumnList(list), [list]);
  const shown = key || slug(name);
  const area = { ...fieldStyle(t), height: 'auto', padding: 8, fontFamily: t.mono, fontSize: 12, resize: 'vertical' } as const;
  const wide = { ...fieldStyle(t), width: '100%' };
  const taken = s.tables.some((x) => x.name.toLowerCase() === name.trim().toLowerCase() || x.key.toLowerCase() === shown.toLowerCase());
  const make = () =>
    work.run(async (b, say) => {
      const table: McNewTable = { name: name.trim(), key: shown, description: about, folder: Number(folder) || null, columns, sendBy: sendBy || null, keep, atEnd: null };
      const yes = await ask({ title: `Make the data extension ${table.name}?`, button: 'Make it', body: <p style={{ margin: 0 }}>It gets {plural(columns.length, 'column', 'columns')} and no rows. {keep ? `${eachWords(keep)}. ` : ''}{columns.some((c) => c.key) ? `Its key is ${columns.filter((c) => c.key).map((c) => c.name).join(', ')}.` : 'It has no key, so a query can’t update it.'} Nothing is saved first: to undo it, delete it in Contact Builder.</p> });
      say('Making it');
      const got = await b.marketingTableCreate(account, yes, table);
      if (!got.now) return { tone: 'amber', text: 'It was sent, but it isn’t there to read yet. Read the setup again and look before you make it once more.' };
      const now = readTable(got.now);
      const made = Array.isArray(got.now.fields) ? readColumns(got.now.fields) : [];
      setup.patch((x) => ({ ...x, tables: [...x.tables.filter((o) => o.key !== now.key), now].sort((a, z) => a.name.localeCompare(z.name)), columns: made.length ? new Map(x.columns).set(now.key.toLowerCase(), made) : x.columns }));
      const missing = columns.filter((c) => !made.some((m) => m.name.toLowerCase() === c.name.toLowerCase()));
      if (made.length && missing.length) return { tone: 'red', text: `It’s there, but without ${missing.map((c) => c.name).join(', ')}.` };
      const limit = keep && limitAfter(keep, null, now);
      if (limit && !limit.good) return { tone: 'red', text: `It’s there. ${limit.text}` };
      onMade(now.key);
    });
  return (
    <>
      {work.busy && <Working />}
      <Title aside={<Back onClick={onClose} />}>New data extension</Title>
      <div style={BODY}>
        <Outcome work={work} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
          <Labeled label="Name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} style={wide} /></Labeled>
          <Labeled label="Key"><input value={shown} onChange={(e) => setKey(e.target.value)} maxLength={36} spellCheck={false} style={wide} /></Labeled>
          <Labeled label="Description"><input value={about} onChange={(e) => setAbout(e.target.value)} maxLength={200} style={wide} /></Labeled>
          <Labeled label="Folder"><Select label="Folder" value={folder} onChange={setFolder} width="100%" options={[{ value: '', label: 'The top folder' }, ...(folders.data ?? []).map((f) => ({ value: f.id, label: f.path }))]} /></Labeled>
        </div>
        {folders.error !== null && <Hint tone="amber">The folders couldn’t be read. {errorText(folders.error)}</Hint>}
        {taken && name.trim() && <Note tone="red">There’s already a data extension with this name or key.</Note>}
        <Section title="Columns">
          <Labeled label="Like another data extension"><TableField id="mc-safe-like" tables={s.tables} value={from} onPick={(x) => { setFrom(x); if (x) setText(null); }} /></Labeled>
          <textarea aria-label="Columns, one on each line" value={list} onChange={(e) => setText(e.target.value)} rows={9} spellCheck={false} placeholder={'ContactKey, Text, 50, key\nSpent, Decimal(10,2)\nLastOrder, Date'} style={area} />
          {copied.error !== null && <Hint tone="amber">Its columns couldn’t be read. {errorText(copied.error)}</Hint>}
          {problems.map((p) => <Hint key={p} tone="red">{p}</Hint>)}
          <Hint>{columns.length ? `${plural(columns.length, 'column', 'columns')}: ${columns.map((c) => c.name).slice(0, 12).join(', ')}${columns.length > 12 ? '…' : ''}` : 'One on each line: name, type, length, and “key” or “required”. You can paste them from a sheet.'}</Hint>
        </Section>
        <Section title="For sending and keeping">
          <Labeled label="Send to the people of"><Select label="Send to the people of" value={columns.some((c) => c.name === sendBy) ? sendBy : ''} onChange={setSendBy} options={[{ value: '', label: 'It’s not for sending' }, ...columns.map((c) => ({ value: c.name, label: `${c.name}, as the subscriber key` }))]} /></Labeled>
          <Switch on={!!keep} onClick={() => setKeep(keep ? null : START)} title="Delete each row after some time" hint="Each on its own day. The other ways are set in Contact Builder, when you make it there." />
          {keep && <KeepFields keep={keep} onChange={setKeep} />}
        </Section>
        <PrimaryButton disabled={!!work.busy || !name.trim() || !shown || !columns.length || problems.length > 0 || taken} onClick={() => void make()} style={{ alignSelf: 'flex-start' }}>Make it…</PrimaryButton>
      </div>
    </>
  );
}

export function TidyPane({ safe, onClose }: { safe: Safe; onClose: () => void }) {
  const { t } = useUi();
  const { account, s, setup, ask, folder, onFolder } = safe;
  const work = useWork();
  const [text, setText] = useState('');
  const [tick, setTick] = useState(0);
  const [sort, setSort] = useState<TableSort>(null);
  const folders = useAsk(true, tick, async (b) => readFolders((await b.marketingFolders(account)).items));
  const plan = useMemo(() => {
    const rows = text.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(l.includes('\t') ? '\t' : ';').map((c) => c.trim()));
    return folders.data ? planTidy(rows, s.tables, folders.data) : null;
  }, [text, s.tables, folders.data]);
  const make = [...new Set((plan?.lines ?? []).flatMap((l) => (l.make ? [l.make] : [])))];
  const lost = make.filter((p) => !folderToMake(p, folders.data ?? []));
  const go = () =>
    work.run(async (b, say) => {
      const { lines } = plan!;
      const yes = await ask({
        title: `Change ${plural(lines.length, 'data extension', 'data extensions')}?`,
        button: 'Change them',
        body: <><p style={{ margin: 0 }}>Only their folder and description change. Queries find a data extension by its name, and journeys and imports by its ID, so nothing stops working. How they are now is saved in {folder} first.</p>{make.length > 0 && <p style={{ margin: 0 }}>New folders: {make.join(', ')}.</p>}</>,
      });
      say('Saving a backup');
      const backup = await b.marketingBackup(folder, backupFile('Data extensions before tidying'), 'txt', tidyLines(lines, folders.data!));
      const made = new Map<string, string>();
      let known: Folder[] = folders.data!;
      for (const path of make) {
        say(`Making the folder ${path}`);
        const to = folderToMake(path, known);
        if (!to) continue;
        let { parent } = to;
        for (const name of to.names) {
          const got = await b.marketingFolderCreate(account, yes, Number(parent.id), name);
          if (!got.id) throw { kind: 'command', name: null, message: `The folder ${name} isn’t there after it was made, so nothing was moved. Look in Contact Builder.` };
          parent = { id: got.id, name, path: `${parent.path} / ${name}` };
          if (!known.some((f) => f.id === parent.id)) known = [...known, parent];
        }
        made.set(path, parent.id);
      }
      const failed: string[] = [];
      let done = 0;
      for (const l of lines) {
        say(`Changing ${++done} of ${lines.length}`);
        const to = Number(l.folder?.id ?? (l.make ? made.get(l.make) : '')) || null;
        try {
          const got = await b.marketingTableChange(account, yes, l.table.key, l.table.modified, { folder: to, description: l.description, keep: null });
          if (!got.now) throw { kind: 'command', name: null, message: 'What’s there now couldn’t be read.' };
          const now = readTable(got.now);
          setup.patch((x) => ({ ...x, tables: x.tables.map((o) => (o.key === now.key ? now : o)) }));
          if ((to && now.folder !== String(to)) || (l.description !== null && now.description !== l.description)) failed.push(`${l.table.name}: it isn’t changed.`);
        } catch (e) {
          failed.push(`${l.table.name}: ${errorText(e)}`);
        }
      }
      setTick((n) => n + 1);
      const good = lines.length - failed.length;
      return { tone: failed.length ? 'red' : 'green', text: `${good} of ${lines.length} are changed. How they were is in ${backup}. To put them back, paste its lines here${lines.some((l) => l.description !== null && !l.table.description) ? '. A description that was empty can only be emptied in Contact Builder' : ''}.${failed.length ? ` ${failed.slice(0, 5).join(' ')}${failed.length > 5 ? ` And ${failed.length - 5} more.` : ''}` : ''}` };
    });
  return (
    <>
      {work.busy && <Working />}
      <Title aside={<Back onClick={onClose} />}>Tidy many data extensions</Title>
      <div style={BODY}>
        <Outcome work={work} />
        <Labeled label="Paste three columns from a sheet: data extension, folder, description">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={7} spellCheck={false} placeholder={'Orders; Reports; All orders since 2024\nCalls to make; Care plans / Calls'} style={{ ...fieldStyle(t), width: '100%', height: 'auto', padding: 8, fontFamily: t.mono, fontSize: 12, resize: 'vertical' }} />
        </Labeled>
        <Answer of={folders}>{() => null}</Answer>
        {plan?.problems.map((p) => <Hint key={p} tone="red">{p}</Hint>)}
        {lost.map((p) => <Hint key={p} tone="red">It isn’t clear where the new folder “{p}” goes. Write its whole path.</Hint>)}
        {plan && plan.lines.length > 0 && (
          <Section title={`${plural(plan.lines.length, 'data extension changes', 'data extensions change')}${plan.same ? `, ${plan.same} ${plan.same === 1 ? 'is' : 'are'} right already` : ''}`}>
            <DataTable
              columns={['Data extension', 'Folder now', 'New folder', 'New description']}
              rows={plan.lines.map((l) => [l.table.name, folders.data?.find((f) => f.id === l.table.folder)?.path ?? '', l.folder?.path ?? (l.make ? `${l.make} (new)` : ''), l.description ?? ''])}
              max={200}
              sort={sort}
              onSort={setSort}
            />
          </Section>
        )}
        {plan && !plan.lines.length && plan.same > 0 && !plan.problems.length && <Hint>All of them are right already.</Hint>}
        <BackupFolder folder={folder} onPick={onFolder} of="folders and descriptions" />
        <PrimaryButton disabled={!!work.busy || !folder || !plan?.lines.length || lost.length > 0} onClick={() => void go()} style={{ alignSelf: 'flex-start' }}>Change them…</PrimaryButton>
      </div>
    </>
  );
}
