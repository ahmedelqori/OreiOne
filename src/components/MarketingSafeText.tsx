// Changing a query or a script of Marketing Cloud: an editor that checks as you type, what's
// different from now, a backup, the save, and what Marketing Cloud has afterwards.

import { useEffect, useMemo, useRef, useState } from 'react';
import { scriptTraps } from '../lib/mc-scripts';
import { backupFile, blockComments, checkQuery, columnsToRead, followQuery, notChecked, readValidation, type Finding } from '../lib/mc-safe';
import { runsNext } from '../lib/mc-impact';
import { around, columnsOf, knownIn, readQuery, readScriptActivity, targetOf, type Query, type Script } from '../lib/mc-setup';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { CodeEditor } from './CodeEditor';
import { Hint } from './DataIO';
import { DiffView } from './DeployParts';
import { Title } from './MarketingParts';
import { BODY, Outcome, Touches, useWork, type Safe } from './MarketingSafe';
import { Working } from './Page';
import { Badge, Section } from './Panels';
import { PrimaryButton, SecondaryButton } from './ui';
import { BackupFolder } from './WorkshopParts';

const isQuery = (x: Query | Script): x is Query => 'sql' in x;
const small = { height: 28, fontSize: 12.5 };

export function TextPane({ safe, of }: { safe: Safe; of: Query | Script }) {
  const { t } = useUi();
  const { account, s, setup, ask, folder, onFolder } = safe;
  const query = isQuery(of) ? of : null;
  const there = query ? query.sql : (of as Script).code;
  const [text, setText] = useState(there);
  const [old, setOld] = useState<string | null>(null);
  const [checked, setChecked] = useState<{ text: string; said: string[] | null } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const work = useWork();
  const target = query ? (targetOf(s, query.target) ?? null) : null;
  const { columns } = setup;
  useEffect(() => {
    // Its checks say less without the columns, and that shows below.
    if (target) void columns(around(s, target)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.at, target?.key, columns]);
  // The tables that are only in the SQL as it's typed. Once each: when it fails, the checks say what they miss.
  const more = query ? columnsToRead(text, s).join('\n') : '';
  useEffect(() => {
    if (!more) return;
    const id = setTimeout(() => void columns(more.split('\n')).catch(() => {}), 600);
    return () => clearTimeout(id);
  }, [more, columns]);
  const cols = target ? columnsOf(s, target) : null;
  const found = useMemo<Finding[]>(() => (query ? checkQuery(text, { name: query.target.name || query.target.key, columns: cols }, query.mode, s) : scriptTraps(text).map((x) => ({ level: 'care', text: `Line ${x.line}: ${x.title}. ${x.why}` }))), [query, text, cols, s]);
  const open = useMemo(() => (query ? notChecked(text, cols ? null : query.target.name || query.target.key, s) : []), [query, text, cols, s]);
  const changed = text !== there;
  const what = query ? 'query' : 'script';
  const dashes = found.some((f) => f.text.startsWith('It has a “--” comment'));

  const save = (next: string, title: string, button: string) =>
    work.run(async (b, say) => {
      const yes = await ask({
        title,
        button,
        danger: query?.mode === 'Overwrite',
        body: (
          <>
            <p style={{ margin: 0 }}>{runsNext(s, of.id)}</p>
            {target && <Touches s={s} tableKey={target.key} />}
            <Hint>First the {what} as it is now is saved in {folder}. To put it back, open that file here and save it.</Hint>
          </>
        ),
      });
      say('Saving a backup');
      const backup = await b.marketingBackup(folder, backupFile(of.name), query ? 'sql' : 'js', there);
      say('Saving it');
      const was = { modified: of.modified, text: there };
      const got = query ? await b.marketingQuerySave(account, yes, of.id, was, next) : await b.marketingScriptSave(account, yes, of.id, was, next);
      if (!got.now) return { tone: 'amber', text: `It was sent, but what’s there now couldn’t be read. Read the setup again and look before you save once more. The old one is in ${backup}.` };
      const raw = got.now;
      const now = query ? readQuery(raw) : readScriptActivity(raw);
      const has = isQuery(now) ? now.sql : now.code;
      setup.patch((x) => (isQuery(now) ? { ...x, queries: x.queries.map((o) => (o.id === of.id ? readQuery(raw, knownIn(x)) : o)) } : { ...x, scripts: x.scripts.map((o) => (o.id === of.id ? now : o)) }));
      if (has.trim() !== next.trim()) return { tone: 'red', text: `${got.answered ? 'Marketing Cloud answered' : 'No answer came'}, but it doesn’t have your ${what} now. Compare them below. The old one is in ${backup}: open it with “Open a file…” and save it to put it back.` };
      setOld(there);
      return { tone: 'green', text: `${got.answered ? '' : 'No answer came, so OreiOne looked. '}Saved, and Marketing Cloud has it now. ${runsNext(s, of.id)} The old one is in ${backup}. To put it back later, use “Open a file…” here and save it.` };
    });
  const validate = () =>
    work.run(async (b, say) => {
      say('Asking Marketing Cloud');
      const said = readValidation(await b.marketingQueryCheck(account, text));
      setChecked({ text, said });
    });
  const runNow = () =>
    work.run(async (b, say) => {
      const yes = await ask({
        title: `Run ${of.name} once now?`,
        button: 'Run it once',
        danger: query!.mode === 'Overwrite',
        body: (
          <>
            <p style={{ margin: 0 }}>{query!.mode === 'Overwrite' ? `It takes out all rows of ${query!.target.name} and writes its own.` : query!.mode === 'Append' ? `It adds its rows to ${query!.target.name}, also when they’re there already.` : `It updates and adds rows in ${query!.target.name}.`} Nothing is saved first, and this can’t be taken back from here. “Only save the rows”, under Data extensions, keeps them.</p>
            {target && <Touches s={s} tableKey={target.key} />}
          </>
        ),
      });
      say('Starting the query');
      const got = await b.marketingQueryRun(account, yes, of.id, { modified: of.modified, text: there });
      if (!got.task) return { tone: 'amber', text: `${got.answered ? 'It was started, but Marketing Cloud gave no number to follow it by.' : 'No answer came. It may have started.'} Look at ${query!.target.name} before you run it again.` };
      const end = await followQuery(b, account, got.task, say);
      if (!end) return { tone: 'amber', text: 'It was started, but OreiOne didn’t see it finish. Look at its data extension before you run it again.' };
      return { tone: end.ok ? 'green' : 'red', text: end.words };
    });
  const bring = async (f: File | undefined) => {
    if (!f) return;
    try {
      setText(await f.text());
    } catch (e) {
      work.tell({ tone: 'red', text: errorText(e) });
    }
  };
  return (
    <>
      {work.busy && <Working />}
      <Title sub={query ? `${query.mode ?? 'Writes to'} ${query.mode ? '→ ' : ''}${query.target.name || query.target.key}` : 'Script'}>{of.name}</Title>
      <div style={BODY}>
        <Outcome work={work} />
        <CodeEditor
          id={`mc-safe-${of.id}`}
          label={query ? 'SQL' : 'Script'}
          value={text}
          onChange={setText}
          onRun={() => query && !work.busy && void validate()}
          height={230}
          noWrap
          indent={2}
          lineNumbers
          lang={query ? 'sql' : 'apex'}
          copyWhat={what}
          toolbar={
            <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {query && <SecondaryButton style={small} disabled={!!work.busy || !text.trim() || dashes} title={dashes ? 'Change the -- comments first' : undefined} onClick={() => void validate()}>Check in Marketing Cloud</SecondaryButton>}
              {dashes && <SecondaryButton style={small} onClick={() => setText(blockComments(text))}>Turn -- into /* */</SecondaryButton>}
              <SecondaryButton style={small} onClick={() => file.current?.click()}>Open a file…</SecondaryButton>
              {changed && <SecondaryButton style={small} onClick={() => setText(there)}>Undo all</SecondaryButton>}
            </div>
          }
        />
        <input ref={file} type="file" aria-label={`Open a ${what} from a file`} accept={query ? '.sql,.txt' : '.js,.ssjs,.html,.txt'} style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void bring(f); }} />
        <Section title="Checks">
          {found.map((f) => (
            <div key={f.text} style={{ display: 'flex', alignItems: 'baseline', gap: 8, fontSize: 12.5, lineHeight: 1.45 }}>
              <Badge tone={f.level === 'bad' ? 'red' : 'amber'}>{f.level === 'bad' ? 'Won’t work' : 'Look at it'}</Badge>
              <span style={{ minWidth: 0, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{f.text}</span>
            </div>
          ))}
          {!found.length && <Hint>{query ? (open.length ? 'OreiOne found nothing wrong in what it could check.' : 'OreiOne found nothing wrong.') : 'None of the usual traps of this engine found.'}</Hint>}
          {open.length > 0 && <Hint tone="amber">Not checked: the columns of {open.join(', ')}.</Hint>}
          {query && checked && (checked.text !== text ? <Hint>It changed since Marketing Cloud checked it.</Hint> : checked.said === null ? <Hint tone="amber">Marketing Cloud gave an answer OreiOne can’t read.</Hint> : checked.said.length ? <Hint tone="red">Marketing Cloud says: {checked.said.join(' ')}</Hint> : <Hint>Marketing Cloud says it’s valid.</Hint>)}
        </Section>
        <Section title="What it touches">
          <Hint>{runsNext(s, of.id)}</Hint>
          {query ? <Touches s={s} tableKey={target?.key ?? ''} /> : (of as Script).calls.length > 0 && <Hint>It names {[...new Set((of as Script).calls.map((c) => c.of ?? 'one that’s put together while it runs'))].join(', ')}. That’s a search of its text, not proof.</Hint>}
        </Section>
        {changed && (
          <Section title="Now and after">
            <div style={{ border: `1px solid ${t.divider}`, borderRadius: t.fieldRadius, overflow: 'auto', maxHeight: 340 }}>
              <DiffView file={{ path: of.name, state: 'changed', type: query ? 'Query' : 'Script', name: of.name, binary: false }} sides={{ binary: false, tooLarge: false, org: there, project: text }} dir="deploy" loading={false} error={null} names={{ old: 'Now', new: 'After', legend: 'Red is there now, green is what you save.' }} />
            </div>
          </Section>
        )}
        <BackupFolder folder={folder} onPick={onFolder} of={what} />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <PrimaryButton disabled={!!work.busy || !changed || !folder || !text.trim() || dashes} onClick={() => void save(text, `Save the new ${what} in ${of.name}?`, 'Save it')}>Save…</PrimaryButton>
          {old !== null && old !== there && <SecondaryButton disabled={!!work.busy || !folder} onClick={() => { const back = query ? blockComments(old) : old; setText(back); void save(back, `Put the old ${what} back in ${of.name}?`, 'Put it back'); }}>Put the old one back…</SecondaryButton>}
          {query && <SecondaryButton disabled={!!work.busy || changed} title={changed ? 'Save it first' : undefined} onClick={() => void runNow()}>Run it once now…</SecondaryButton>}
        </div>
        {found.some((f) => f.level === 'bad') && changed && <Hint tone="amber">You can save it all the same, but it probably fails when it runs.</Hint>}
        {old !== null && query && /--/.test(old) && <Hint>The old one has “--” comments. Marketing Cloud refuses those from outside, so they go back as /* */.</Hint>}
      </div>
    </>
  );
}
