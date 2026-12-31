// The Channels page, Set up right?: what's wrong with a channel's senders, domains and
// templates, why it matters and where to fix it. And where Engagement's results are.

import { FolderOpen } from 'lucide-react';
import { useRef, useState } from 'react';
import { CHANNEL, count, worstFirst, type ChannelId, type Finding, type Setup, type Tally } from '../lib/channels';
import { NEEDS_TEXT, recognise, type Feed, type FeedKind } from '../lib/channels-engagement';
import { readExtensions, type Extension } from '../lib/marketing';
import { getBackend } from '../lib/backend';
import { parseCsv } from '../lib/tasks';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { Body, Findings, PartError, type At } from './ChannelsParts';
import { full, Muted, type Read } from './ConsentParts';
import { Hint, Note } from './DataIO';
import { Grid } from './Loyalty';
import { Working } from './Page';
import { SearchField, Section } from './Panels';
import { PrimaryButton, SecondaryButton, Spinner } from './ui';

export function SetUp({ at, channel, setup, tallies }: { at: At; channel: ChannelId; setup: Read<Setup>; tallies: readonly Tally[] }) {
  if (setup.loading) return <Body><Working /></Body>;
  if (setup.error) return <Body><PartError what="how this channel is set up" error={setup.error} at={at} /></Body>;
  const mine = setup.value?.[channel];
  if (!mine) return <Body><Muted>Nothing of this channel is set up here.</Muted></Body>;
  const { senders, problems } = mine;
  const sent = tallies.filter((x) => x.parts && x.sent);
  const each = sent.reduce((n, x) => n + x.parts!, 0) / Math.max(1, sent.reduce((n, x) => n + x.sent, 0));
  const extra: Finding[] = channel === 'sms' && each > 1.2 ? [{ level: 'warn', title: `Each message costs ${each.toLocaleString(undefined, { maximumFractionDigits: 1 })} SMS on average`, why: 'Over 160 letters, or 70 with an emoji or a curly quote, a message is sent and paid as several.', where: 'shorten the long ones. Templates and messages says how long each is' }] : [];
  const findings = worstFirst([...mine.findings, ...extra]);
  const words = CHANNEL[channel];
  const facts = [...new Set((senders ?? []).flatMap((s) => s.facts.map(([k]) => k)))];
  return (
    <Body>
      {problems.map((p) => (
        <PartError key={p.what} what={p.what} error={p.error} at={at} />
      ))}
      <Section title="What was checked" aside={findings.length ? undefined : 'Nothing to say'}>
        {findings.length ? <Findings list={findings} /> : <Muted>{problems.length ? 'What could be read has nothing wrong in it.' : 'There’s nothing to check on this channel here.'}</Muted>}
      </Section>
      {senders && (
        <Section title={words.senders[0].toUpperCase() + words.senders.slice(1)} aside={senders.length.toLocaleString()}>
          {senders.length ? <Grid head={['Name', 'More', ...facts]} rows={senders.slice(0, 200).map((s) => ({ key: s.key, cells: [full(s.name), full(s.sub), ...facts.map((f) => s.facts.find(([k]) => k === f)?.[1] ?? '–')] }))} /> : <Muted>None.</Muted>}
        </Section>
      )}
    </Body>
  );
}

const SMS_COLUMNS = 'MobileMessageTrackingID, Mobile, SubscriberKey, ActionDateTime, Delivered, Undelivered, Inbound, SMSStandardStatusCodeId, Description, Name, ShortCode';
const HOW: Record<FeedKind, string[]> = {
  whatsapp: [
    'In Automation Studio, make a Data Extract activity of the type “ChatMessaging Detail Extract”: Channel Type WHATSAPP, Channel ID your number without signs, and Include Tracking Detail on. (If the type isn’t listed, Salesforce Support switches it on.)',
    'After it, add a File Transfer activity that moves the file to your import location.',
    'Then import the “tracking” file into a data extension with the same column names. Keep 180 days of rows.',
    'Let the automation run every night, and pick that data extension here.',
  ],
  sms: [
    `Make a data extension with these columns: ${SMS_COLUMNS}.`,
    `In Automation Studio, make a SQL Query activity that overwrites it: SELECT ${SMS_COLUMNS} FROM _SMSMessageTracking WHERE ActionDateTime > DATEADD(day, -180, GETDATE())`,
    'Let the automation run every night, and pick that data extension here.',
  ],
};
const MOST_BYTES = 100_000_000;

/** Where this account's SMS or WhatsApp results are: found by name, or a file for now. */
export function Connect({ account, kind, onFeed }: { account: string; kind: FeedKind; onFeed: (feed: Feed) => void }) {
  const { t } = useUi();
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<Extension[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const file = useRef<HTMLInputElement | null>(null);
  const label = kind === 'sms' ? 'SMS' : 'WhatsApp';
  const run = async (what: string, job: () => Promise<void>) => {
    setBusy(what);
    setProblem(null);
    try {
      await job();
    } catch (e) {
      setProblem(errorText(e));
    }
    setBusy(null);
  };
  const look = () => run('search', async () => setFound(readExtensions((await (await getBackend()).marketingExtensions(account, search)).items, search)));
  const wrong = (name: string) => setProblem(`“${name}” isn’t a table of ${label} results: it needs the columns ${NEEDS_TEXT[kind]}.`);
  const pick = (x: Extension) =>
    run(x.key, async () => {
      const fields = await (await getBackend()).marketingFields(account, x.key);
      if (recognise(fields.map((f) => String(f.Name))) !== kind) return wrong(x.name);
      onFeed({ kind, name: x.name, key: x.key });
    });
  const take = (f: File) =>
    run('file', async () => {
      if (f.size > MOST_BYTES) return setProblem('That file is too big to read here (100 MB at most).');
      const [columns = [], ...rows] = parseCsv(await f.text());
      if (recognise(columns) !== kind) return wrong(f.name);
      onFeed({ kind, name: f.name, table: { columns, rows } });
    });
  return (
    <Body>
      <Muted>Marketing Cloud Engagement doesn’t give {label} results to other apps. It can put them in a data extension every night, and this page reads them there. You do that once.</Muted>
      <Section title="Already in a data extension">
        <form onSubmit={(e) => { e.preventDefault(); void look(); }} style={{ display: 'flex', gap: 8, maxWidth: 460 }}>
          <SearchField value={search} onChange={setSearch} placeholder="Part of the data extension’s name" width="100%" />
          <PrimaryButton type="submit" disabled={busy !== null || search.trim().length < 2} style={{ height: 28 }}>{busy === 'search' ? <Spinner size={12} /> : 'Find'}</PrimaryButton>
        </form>
        {found && !found.length && <Muted>No data extension has that in its name.</Muted>}
        {found?.slice(0, 30).map((x) => (
          <div key={x.key} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5 }}>
            <span style={{ flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' }}>{x.name}</span>
            <SecondaryButton onClick={() => void pick(x)} disabled={busy !== null} style={{ height: 26, fontSize: 12.5 }}>{busy === x.key ? <Spinner size={12} /> : 'Use this one'}</SecondaryButton>
          </div>
        ))}
        {(found?.length ?? 0) > 30 && <Muted>The first 30 of {found!.length}. Type more of the name.</Muted>}
      </Section>
      <Section title="In a file">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <SecondaryButton onClick={() => file.current?.click()} disabled={busy !== null}>
            <FolderOpen size={14} aria-hidden /> Open a CSV file…
          </SecondaryButton>
          <Hint>For a look now. It stays in this window only, and is forgotten when you close it.</Hint>
          <input
            ref={file}
            type="file"
            accept=".csv,.txt,.tsv"
            aria-label={`A file with ${label} results`}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void take(f);
            }}
            style={{ display: 'none' }}
          />
        </div>
      </Section>
      {problem && <Note tone="red">{problem}</Note>}
      <Section title="Set it up once" aside="In Marketing Cloud">
        <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, lineHeight: 1.5, userSelect: 'text', WebkitUserSelect: 'text' }}>
          {HOW[kind].map((step) => (
            <li key={step} style={{ overflowWrap: 'anywhere', color: t.text }}>{step}</li>
          ))}
        </ol>
        <Muted>The results then go up to yesterday. The page recognises the data extension by its columns: {NEEDS_TEXT[kind]}.</Muted>
      </Section>
    </Body>
  );
}
export const peopleOf = (n: number | null): string => (n === null ? 'Not known' : count(n, 'person', 'people'));
