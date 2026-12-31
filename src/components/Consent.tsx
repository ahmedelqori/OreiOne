// The Consent page: will Marketing Cloud Next send to this person? Who the address,
// number or ID is, what Salesforce and Data Cloud hold, and the answer for each
// subscription. It only reads, and keeps nothing once you leave it. Its other tab:
// ConsentSegments.tsx.

import { ExternalLink, RefreshCw, Search, TriangleAlert } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import {
  allSubs, answers, askedOf, cloudSql, DOUBT, emailSql, feedNotes, findPeople, FROM, fromOf, noObject, phoneSql, readRecords, readShared, readSources, readSubs, RULES, SOURCES_SQL, statusWords, SUBS_SOQL, unchecked, VERDICT, whoOf,
  type Answer, type Asked, type Cloud, type Consent, type Found, type Person, type Sub, type Verdict, type Who,
} from '../lib/consent';
import { noDataCloud } from '../lib/datacloud';
import { queryAll } from '../lib/direct';
import type { ToneKey } from '../lib/orgs';
import { isRecordId } from '../lib/records';
import { refreshProps } from '../lib/refresh';
import { rowsOf } from '../lib/trace';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { ConsentHistory } from './ConsentHistory';
import { CloudError, full, Muted, RunErrorFor, useRead, when, type Read } from './ConsentParts';
import { ForSegments } from './ConsentSegments';
import { Grid } from './Loyalty';
import { ErrorAlert, NoConnection, PageLine, PageShell, Placeholder, RunError, SHEETS, Working } from './Page';
import { Badge, Section, Tabs } from './Panels';
import { openInSalesforce } from './RecordViewer';
import { fieldStyle, IconButton, listRow, PrimaryButton, sheet } from './ui';

export function ConsentView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  // Unmounted when you leave, so what was typed and what was found are gone.
  if (!visible) return null;
  if (!active)
    return (
      <PageShell visible title="Consent" org={null}>
        <NoConnection what="check someone’s consent" />
      </PageShell>
    );
  return <Pages key={active.username} org={active} />;
}

const TABS = [
  { key: 'person', label: 'Check a person' },
  { key: 'segments', label: 'For segments' },
] as const;
type Tab = (typeof TABS)[number]['key'];

function Pages({ org }: { org: Org }) {
  const { mac } = useUi();
  const [tab, setTab] = useState<Tab>('person');
  // A tab starts reading once it's opened, and keeps what it has while another one shows.
  const opened = useRef(new Set<Tab>());
  opened.current.add(tab);
  const [asked, setAsked] = useState<{ a: Asked; n: number } | null>(null);
  const [round, setRound] = useState(0);
  const count = useRef(0);
  const run = (a: Asked | null) => setAsked(a && { a, n: ++count.current });
  const panel = (key: Tab, content: ReactNode) =>
    opened.current.has(key) && (
      <div role="tabpanel" aria-label={TABS.find((x) => x.key === key)!.label} style={{ flex: '1 1 auto', minHeight: 0, display: tab === key ? 'flex' : 'none' }}>
        {content}
      </div>
    );
  return (
    <PageShell
      visible
      title="Consent"
      org={org}
      bare
      right={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Tabs items={[...TABS]} value={tab} onChange={setTab} label="Consent" />
          {(tab === 'segments' || asked) && (
            <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: tab === 'person' ? 'Check this person again' : 'Check this org again' })} onClick={() => (tab === 'person' ? run(asked!.a) : setRound((n) => n + 1))}>
              <RefreshCw size={14} />
            </IconButton>
          )}
        </div>
      }
    >
      {panel('person', <Check org={org} asked={asked} run={run} />)}
      {panel('segments', <ForSegments org={org} round={round} onRetry={() => setRound((n) => n + 1)} />)}
    </PageShell>
  );
}

interface Point {
  value: string;
  party: string;
  source: string;
}

async function readCloud(org: Org, who: Who): Promise<Cloud> {
  const b = await getBackend();
  const run = async (sql: string) => rowsOf(await b.datacloudRows(org.target, 'default', sql));
  const sql = cloudSql(who);
  const [rows, sources] = await Promise.all([sql ? run(sql) : [], run(SOURCES_SQL)]);
  return { rows: readShared(rows), sources: readSources(sources) };
}

async function readPoints(org: Org, who: Who): Promise<{ points: Point[]; failed: string[] }> {
  const b = await getBackend();
  const failed: string[] = [];
  const asked = [emailSql(who), phoneSql(who)].map(async (sql, i) => {
    if (!sql) return [];
    try {
      return rowsOf(await b.datacloudRows(org.target, 'default', sql)) as unknown as Point[];
    } catch (e) {
      failed.push(`${i ? 'Phone' : 'Email'} contact points couldn’t be read: ${errorText(e)}`);
      return [];
    }
  });
  return { points: (await Promise.all(asked)).flat(), failed };
}

function Check({ org, asked, run }: { org: Org; asked: { a: Asked; n: number } | null; run: (a: Asked | null) => void }) {
  const { t } = useUi();
  const [text, setText] = useState('');
  const [bad, setBad] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const query = (soql: string) => queryAll(org, soql);

  const at = asked ? String(asked.n) : null;
  const found = useRead<Found>(at, () => findPeople(asked!.a, query));
  const subs = useRead<Sub[]>(at, () => query(SUBS_SOQL).then(readSubs));
  const people = found.value?.people ?? [];
  const person = people.length === 1 ? people[0] : (people.find((p) => p.id === pick) ?? null);
  // An ID that found nothing leaves nothing to look up; an address or number can still be asked about.
  const who = asked && found.value && (person || (!people.length && asked.a.kind !== 'id')) ? whoOf(asked.a, person) : null;
  const k = who ? `${asked!.n} ${person?.id ?? ''}` : null;
  const records = useRead<Consent[]>(k, () => readRecords(who!, query));
  const cloud = useRead<Cloud>(k, () => readCloud(org, who!));
  const points = useRead(k, () => readPoints(org, who!));

  const loading = found.loading || records.loading || cloud.loading || points.loading;
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: 1, minWidth: 0 }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const a = askedOf(text);
            setBad(!a);
            setPick(null);
            run(a);
          }}
          style={{ display: 'flex', gap: 8, padding: '12px 14px 12px 18px', borderBottom: `1px solid ${t.divider}` }}
        >
          <input
            aria-label="Email address, phone number or record ID"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setBad(false);
            }}
            autoFocus
            maxLength={80}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder="Email address, phone number, or a contact, lead, account or individual ID"
            style={{ ...fieldStyle(t), flex: 1, minWidth: 0, height: 32, fontSize: 13.5 }}
          />
          <PrimaryButton type="submit" disabled={!text.trim() || loading} style={{ height: 32 }}>
            <Search size={14} strokeWidth={2} aria-hidden /> Check
          </PrimaryButton>
        </form>
        {loading && (
          <div style={{ paddingTop: 6 }}>
            <Working />
          </div>
        )}
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
          {bad && (
            <div style={{ padding: '12px 18px 0' }}>
              <ErrorAlert>That isn’t an email address, a phone number, or the ID of a contact, lead, person account or individual.</ErrorAlert>
            </div>
          )}
          {!asked ? (
            <Placeholder>
              Find out whether Marketing Cloud Next will send to someone, and why. You’ll see who they are, their consent in Salesforce and in Data Cloud, and an answer for each subscription.
              <br />
              It only reads. The Data Cloud queries use your org’s credits. Nothing you type is kept once you leave the page.
              <br />
              <PageLine view="moveconsent" link="Move its consent">Coming from Pardot?</PageLine>
            </Placeholder>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 22, padding: '14px 18px 22px', userSelect: 'text', WebkitUserSelect: 'text' }}>
              <People org={org} asked={asked.a} found={found} picked={person?.id ?? null} onPick={setPick} onRetry={() => run(asked.a)} />
              {who && (
                <>
                  <Answers org={org} who={who} subs={subs} records={records} cloud={cloud} points={points.value?.points ?? []} onRetry={() => run(asked.a)} />
                  <Records org={org} records={records} subs={allSubs(subs.value ?? null, records.value ?? null, null)} onRetry={() => run(asked.a)} />
                  <CloudPart org={org} who={who} cloud={cloud} points={points} subs={allSubs(subs.value ?? null, null, cloud.value ?? null)} onRetry={() => run(asked.a)} />
                  {!(cloud.error !== undefined && noDataCloud(cloud.error)) && <ConsentHistory org={org} who={who} at={k!} subs={subs.value ?? null} onRetry={() => run(asked.a)} />}
                  <Rules />
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function People({ org, asked, found, picked, why = 'duplicates are often why consent looks wrong', onPick, onRetry }: { org: Org; asked: Asked; found: Read<Found>; picked: string | null; /** Why it matters who it is. */ why?: string; onPick: (id: string) => void; onRetry: () => void }) {
  const { t } = useUi();
  const { act } = useStore();
  const f = found.value;
  if (!f) return found.error ? <RunError error={found.error} org={org} onRetry={onRetry} /> : null;
  // The same refusal for contacts and leads is one problem, not two.
  const failed = [...new Map(f.failed.map((x) => [errorText(x.error), { error: x.error, what: f.failed.filter((y) => errorText(y.error) === errorText(x.error)).map((y) => y.what) }])).values()];
  return (
    <Section title="Who that is" aside={f.people.length > 1 ? `${f.people.length} matches. Choose one: ${why}.` : undefined}>
      {failed.map((x) => (
        <RunErrorFor key={x.what.join()} what={x.what.join(', ')} error={x.error} org={org} onRetry={onRetry} />
      ))}
      {!f.people.length && (
        <Muted>
          {asked.kind === 'id'
            ? 'Nothing with this ID was found.'
            : `${failed.length ? 'Nobody was found in what could be read' : `No contact, lead or person account has this ${asked.kind === 'email' ? 'email address' : 'phone number'}`}. Consent is still looked up by the ${asked.kind === 'email' ? 'address' : 'number'} itself.`}
        </Muted>
      )}
      {f.people.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '0 -8px', padding: 0 }}>
          {f.people.map((p) => (
            <li key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button type="button" className={picked === p.id ? undefined : 'od-row'} aria-pressed={picked === p.id} onClick={() => onPick(p.id)} style={{ ...listRow(t, picked === p.id), flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 10px', padding: '6px 8px', border: 0, color: t.text, textAlign: 'left', fontSize: 12.5, width: 'auto', margin: 0 }}>
                <strong style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{p.name}</strong>
                <span style={{ color: t.text2 }}>{p.converted ? 'Converted lead' : p.type}</span>
                <span style={{ color: t.text2, overflowWrap: 'anywhere' }}>{[...p.emails, ...p.phones].join(' · ') || 'No email or phone'}</span>
                <span style={{ color: t.text2 }}>{linkWords(p, f)}</span>
              </button>
              <IconButton label={`Open ${p.name} in Salesforce`} onClick={() => void openInSalesforce(act, org, p.id)}>
                <ExternalLink size={13} />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {f.absent.length > 0 && <Muted>Not in this org, or hidden from you: {f.absent.join(' and ')}.</Muted>}
    </Section>
  );
}

const linkWords = (p: Person, f: Found) => {
  if (p.type === 'Individual') return 'No contact, lead or person account is linked to it';
  if (p.individual === undefined) return 'The link to an individual couldn’t be read';
  if (!p.individual) return 'Not linked to an individual';
  return f.individuals[p.individual] ? `Linked to individual ${f.individuals[p.individual]}` : 'Linked to an individual';
};

const TONE: Record<Verdict, ToneKey> = { send: 'green', skip: 'red', unknown: 'amber' };

function Answers({ org, who, subs, records, cloud, points, onRetry }: { org: Org; who: Who; subs: Read<Sub[]>; records: Read<Consent[]>; cloud: Read<Cloud>; points: Point[]; onRetry: () => void }) {
  const { t, tone } = useUi();
  if (subs.loading || records.loading || cloud.loading)
    return (
      <Section title="Will it be sent?">
        <Muted>Working it out…</Muted>
      </Section>
    );
  const all = allSubs(subs.value ?? null, records.value ?? null, cloud.value ?? null);
  const list: Answer[] = answers(all, who, records.value ?? null, cloud.value ?? null, org.orgId);
  const doubted = list.some((a) => !a.sure);
  // Only what's this person's own: a search by address can bring back other people's.
  const theirs = (id: string) => who.ids.some((x) => x.slice(0, 15) === id.slice(0, 15));
  const left = unchecked(who, [...(records.value ?? []).map((r) => r.value), ...points.filter((p) => theirs(p.party ?? '')).map((p) => p.value ?? '')]);
  return (
    <Section title="Will it be sent?" aside="Consent only">
      {subs.error !== undefined &&
        (noObject(subs.error) ? <Muted>This org has no communication subscriptions, or you can’t see them.</Muted> : <RunErrorFor what="the subscriptions" error={subs.error} org={org} onRetry={onRetry} />)}
      {!list.length && subs.error === undefined && <Muted>This org has no communication subscription channel types. A marketing send needs one.</Muted>}
      {left.length > 0 && <Muted>Also found for this person, and not answered below: {left.join(', ')}. A send may use it: check it by itself.</Muted>}
      {doubted && <Muted>“Not certain” here mostly means the answer rests on finding nothing: {DOUBT}</Muted>}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {list.map((a, i) => (
          <li key={a.key} style={{ padding: '10px 0', borderTop: i ? `1px solid ${t.divider}` : 0, fontSize: 13, lineHeight: 1.5 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 10px' }}>
              <strong style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{a.sub.name}</strong>
              {a.value && <span style={{ fontSize: 12.5, color: t.text2, overflowWrap: 'anywhere' }}>{a.value}</span>}
              <span style={{ flex: 1 }} />
              {!a.sure && <Badge tone="gray">Not certain</Badge>}
              <Badge tone={a.risk ? 'red' : TONE[a.verdict]}>{VERDICT[a.verdict]}</Badge>
            </div>
            <div style={{ overflowWrap: 'anywhere' }}>{a.why}</div>
            {a.risk && (
              <div style={{ display: 'flex', gap: 6, color: tone('red')[1] }}>
                <TriangleAlert size={14} aria-hidden style={{ flex: '0 0 auto', marginTop: 3 }} />
                <span>{a.risk}</span>
              </div>
            )}
            {a.todo && <div style={{ color: t.text2 }}>To do: {a.todo}</div>}
            {a.notes.map((n) => (
              <div key={n.text} style={{ fontSize: 12.5, color: t.text2, overflowWrap: 'anywhere' }}>
                {n.text}
                {!n.sure && ' (Not certain.)'}
              </div>
            ))}
          </li>
        ))}
      </ul>
    </Section>
  );
}

const named = (subs: Sub[], id: string) => subs.find((s) => s.id.slice(0, 15) === id.slice(0, 15))?.name ?? id;
function Records({ org, records, subs, onRetry }: { org: Org; records: Read<Consent[]>; subs: Sub[]; onRetry: () => void }) {
  const { act } = useStore();
  const list = records.value;
  return (
    <Section title="In Salesforce" aside={list?.length ? `${list.length} consent record${list.length === 1 ? '' : 's'}. Click one to open it.` : undefined}>
      {records.loading ? (
        <Muted>Reading the consent records…</Muted>
      ) : !list ? (
        noObject(records.error) ? (
          <Muted>This org has no consent records object (Communication Subscription Consent), or you can’t see it.</Muted>
        ) : (
          <RunErrorFor what="the consent records" error={records.error} org={org} onRetry={onRetry} />
        )
      ) : !list.length ? (
        <Muted>No consent record for this person or this address or number.</Muted>
      ) : (
        <Grid
          head={['Subscription', 'Address or number', 'Status', 'Captured from', 'Captured', 'Created', 'Last changed', 'Filed under']}
          rows={list.map((r) => ({
            key: r.id,
            onClick: () => void openInSalesforce(act, org, r.id),
            cells: [full(named(subs, r.sub)), full(r.value || '—'), statusWords(r.status), full(r.source || '—'), when(r.capturedAt) || '—', full(`${r.createdBy}, ${when(r.createdAt)}`), full(`${r.changedBy}, ${when(r.changedAt)}`), full(r.giver || '—')],
          }))}
        />
      )}
    </Section>
  );
}

function CloudPart({ org, who, cloud, points, subs, onRetry }: { org: Org; who: Who; cloud: Read<Cloud>; points: Read<{ points: Point[]; failed: string[] }>; subs: Sub[]; onRetry: () => void }) {
  const c = cloud.value;
  const p = cloud.error !== undefined && noDataCloud(cloud.error) ? undefined : points.value;
  const held = p?.points.filter((x) => x.value) ?? [];
  const whose = (party: string) => (!party ? 'No party' : who.ids.some((id) => id.slice(0, 15) === party.slice(0, 15)) ? 'This person' : party);
  return (
    <Section title="In Data Cloud" aside="Default data space. It can be about 15 minutes behind.">
      {cloud.loading ? (
        <Muted>Reading Data Cloud…</Muted>
      ) : !c ? (
        <CloudError org={org} error={cloud.error} onRetry={onRetry} />
      ) : (
        <>
          {!c.rows.length ? (
            <Muted>No consent row for this person or this address or number.</Muted>
          ) : (
            <Grid
              head={['Subscription', 'Address or number', 'Status', 'Came from', 'How', 'Captured']}
              rows={c.rows.map((r, i) => ({
                key: `${i} ${r.source}`,
                cells: [full(named(subs, r.sub)), full(r.value || '—'), statusWords(r.status), <span title={r.source}>{FROM[fromOf(r.source, org.orgId)]}</span>, full([r.how, isRecordId(r.by) ? '' : r.by].filter(Boolean).join(', ') || '—'), when(r.at) || '—'],
              }))}
            />
          )}
          {feedNotes(c, org.orgId).map((n) => (
            <Muted key={n}>{n}</Muted>
          ))}
          <Muted>{c.sources.length ? `All consent rows in Data Cloud, by where they came from: ${c.sources.map((s) => `${s.name} (${s.rows.toLocaleString()})`).join(' · ')}.` : 'Data Cloud has no consent rows at all.'}</Muted>
        </>
      )}
      {p?.failed.map((x) => <Muted key={x}>{x}</Muted>)}
      {held.length > 0 && <Grid head={['Contact point', 'Came from', 'Belongs to']} rows={held.map((x, i) => ({ key: String(i), cells: [full(x.value), full(x.source || '—'), full(whose(x.party))] }))} />}
      {p && p.points.length > held.length && <Muted>{p.points.length - held.length} contact point{p.points.length - held.length === 1 ? ' has' : 's have'} no address or number in Data Cloud.</Muted>}
      {p && !p.points.length && !p.failed.length && <Muted>No contact point in Data Cloud for this person or this address or number.</Muted>}
    </Section>
  );
}

function Rules() {
  const { t } = useUi();
  return (
    <Section title="How this is decided">
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, fontSize: 12.5, lineHeight: 1.6 }}>
        {RULES.map((r) => (
          <li key={r.text} style={{ display: 'grid', gridTemplateColumns: '80px minmax(0, 1fr)', columnGap: 10 }}>
            <span style={{ color: t.text2 }}>{r.sure ? 'Verified' : 'Not certain'}</span>
            <span>{r.text}</span>
          </li>
        ))}
      </ul>
      <Muted>Not looked at: whether they’re in the send’s segment, suppressions, bounces, send limits and the Email Opt Out checkbox. The send’s consent cache itself can’t be read: only Update Consent on the person’s record shows it.</Muted>
    </Section>
  );
}
