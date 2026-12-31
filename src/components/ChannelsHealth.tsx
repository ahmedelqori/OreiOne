// The Channels page, Health: what one channel sent and lost, why, and what to do about it.

import { FileDown } from 'lucide-react';
import { Fragment, useState, type ReactNode } from 'react';
import { FAULT, REASONS, RETRY, retryOf, todoOf } from '../lib/channel-codes';
import { addDays, change, changeOf, count, ENOUGH, failRate, failures, FAIL_RULE, PEOPLE_MAX, percent, perDay, rateOf, spans, splitBy, totals, within, type Cause, type ChannelId, type Period, type Results, type Tally } from '../lib/channels';
import { maskText } from '../lib/phones';
import { useUi } from '../theme/theme';
import { Body, Days, PartError, shown, type At } from './ChannelsParts';
import { full, Muted, useRead, when } from './ConsentParts';
import { Grid, Link } from './Loyalty';
import { MenuButton, saveItems, useTableExport, Working } from './Page';
import { Badge, Meter, Section, StatCard, StatRow } from './Panels';
import { Switch } from './ui';

const MANY = 8;

export function Health({ at, channel, days, results, open, setOpen }: { at: At; channel: ChannelId; days: Period; results: Results; open: boolean; setOpen: (on: boolean) => void }) {
  const { now, before } = spans(days, results.to);
  const mine = results.tallies.filter((x) => x.channel === channel);
  const list = mine.filter((x) => within(x.day, now));
  const old = totals(mine.filter((x) => within(x.day, before)));
  const all = totals(list);
  const rate = failRate(channel, all);
  const groups = failures(list);
  const enough = all.sent + all.notSent >= ENOUGH && old.sent + old.notSent >= ENOUGH;
  const [picked, setPicked] = useState<{ key: string; cause: Cause; label: string } | null>(null);
  const notes = results.notes.filter((n) => channelNote(n, channel));
  const lastDay = list.reduce((a, x) => (x.day > a ? x.day : a), '');

  if (!all.sent && !all.notSent)
    return (
      <Body>
        <Muted>
          Nothing was sent on this channel in the last {days} days{old.sent ? `, and ${count(old.sent, 'message')} in the ${days} days before. If that’s a surprise, look at the journeys and campaigns first, then at Set up right?` : ' or the days before.'}
          {at.org && !old.sent && (at.org.kind === 'sandbox' || at.org.kind === 'scratch') ? ' That’s usual in a sandbox: results aren’t copied from production.' : ''}
        </Muted>
        <Notes list={notes} />
      </Body>
    );

  const part = (label: string, value: number | null, was: number | null, title?: string) => value !== null && <StatCard label={label} value={percent(rateOf(value, all))} title={title ?? `${value.toLocaleString()} of ${(all.delivered ?? all.sent - all.failed).toLocaleString()} that arrived`} sub={change(rateOf(value, all), rateOf(was, old), enough) ?? value.toLocaleString()} />;
  return (
    <Body>
      <StatRow inner min={118}>
        <StatCard label="Sent" value={all.sent.toLocaleString()} sub={changeOf(all.sent, old.sent) ?? undefined} title={`${old.sent.toLocaleString()} in the ${days} days before`} />
        {all.delivered !== null && <StatCard label="Arrived" value={percent(all.sent ? all.delivered / all.sent : null)} sub={change(all.sent ? all.delivered / all.sent : null, old.sent && old.delivered !== null ? old.delivered / old.sent : null, enough) ?? all.delivered.toLocaleString()} title={channel === 'email' ? 'Sent without a bounce. It can still be in the spam folder.' : `${all.delivered.toLocaleString()} arrived on the phone`} />}
        {part(channel === 'whatsapp' || channel === 'rcs' ? 'Read' : channel === 'inapp' ? 'Seen' : 'Opened', all.opened, old.opened, channel === 'email' ? 'Apple’s Mail opens emails by itself, so this is too high.' : undefined)}
        {part('Clicked', all.clicked, old.clicked)}
        {part('Answered', all.answered, old.answered)}
        {part('Unsubscribed', all.left, old.left)}
        <StatCard label={channel === 'email' ? 'Bounced' : 'Failed'} value={percent(rate)} tone={rate !== null && rate >= 0.1 && all.sent + all.notSent >= ENOUGH ? 'red' : undefined} sub={change(rate, failRate(channel, old), enough) ?? all.failed.toLocaleString()} title={FAIL_RULE(channel)} />
        <StatCard label="Kept out before" value={all.notSent.toLocaleString()} sub={changeOf(all.notSent, old.notSent) ?? undefined} title="Left out before sending: opted out, no address, an empty value" />
        {all.parts !== null && all.sent > 0 && <StatCard label="SMS per message" value={(all.parts / all.sent).toLocaleString(undefined, { maximumFractionDigits: 1 })} sub={`${all.parts.toLocaleString()} SMS paid`} title="A long message, or one with an emoji, is sent and paid as several" />}
      </StatRow>
      <Days days={perDay(list, [now[0], results.to])} failed={channel === 'email' ? 'bounced or kept out' : 'failed or kept out'} />

      <Section title="Why messages didn’t arrive" aside={groups.length ? 'What only we can fix comes first' : undefined}>
        {groups.length ? (
          groups.map((g) => <Group key={g.reason} g={g} most={Math.max(...groups.map((x) => x.count))} picked={picked?.key ?? null} onPick={(key, cause) => setPicked(picked?.key === key ? null : { key, cause, label: g.label })} people={picked && <People key={picked.key} at={at} channel={channel} days={days} cause={picked.cause} label={picked.label} open={open} setOpen={setOpen} />} />)
        ) : (
          <Muted>Every message arrived, as far as the results say.</Muted>
        )}
      </Section>

      <Split title="By sender" none="Sender not known" list={list} by={(x) => x.sender} channel={channel} />
      <Split title="By message" none="Message not known" list={list} by={(x) => x.template} channel={channel} />
      <Notes list={[...(lastDay && lastDay < addDays(results.to, -2) ? [`The last results are from ${lastDay}.`] : []), ...notes]} />
    </Body>
  );
}

const NOTE_OF: [string, ChannelId][] = [['Email:', 'email'], ['SMS:', 'sms'], ['WhatsApp:', 'whatsapp']];
/** A note that starts with a channel's name is about that one only. */
export const channelNote = (note: string, channel: ChannelId): boolean => {
  const of = NOTE_OF.find(([start]) => note.startsWith(start));
  return !of || of[1] === channel;
};
export function Notes({ list }: { list: readonly string[] }) {
  if (!list.length) return null;
  return (
    <Section title="About these numbers">
      {list.map((n) => (
        <Muted key={n}>{n}</Muted>
      ))}
    </Section>
  );
}

function Group({ g, most, picked, onPick, people }: { g: ReturnType<typeof failures>[number]; most: number; picked: string | null; onPick: (key: string, c: Cause) => void; people: ReactNode }) {
  const { t } = useUi();
  const rule = REASONS[g.reason];
  const ours = rule.fault === 'us' && g.reason !== 'data';
  return (
    <div style={{ border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, padding: '11px 14px 12px', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5, lineHeight: 1.5 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 10px' }}>
        <strong style={{ fontSize: 13, fontWeight: 600 }}>{g.label}</strong>
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{count(g.count, 'message')}</span>
        <Badge tone={ours ? 'red' : 'gray'}>{rule.fault === 'us' ? 'Ours to fix' : FAULT[rule.fault]}</Badge>
      </div>
      <Meter value={g.count / most} tone={ours ? 'red' : 'slate'} />
      <span>{rule.todo}</span>
      {g.causes.map((c) => {
        const key = `${g.reason} ${c.code} ${c.why}`;
        const own = c.known?.todo;
        return (
          <Fragment key={key}>
            <div style={{ display: 'flex', gap: 10, paddingTop: 8, borderTop: `1px solid ${t.divider}` }}>
              <div style={{ flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>
                {c.known ? c.known.means : maskText(c.why) || 'No reason given.'} <span style={{ color: t.text2 }}>{c.known ? (c.known.code === c.code || /^\d/.test(c.known.code) ? `Code ${c.known.code}` : c.known.code) : c.code ? `Code ${c.code}, which this page doesn’t know` : ''}</span>
                {own && <div>{own}</div>}
                {c.templates.some((x) => x.name) && <div style={{ color: t.text2 }}>On {c.templates.slice(0, 3).map((x) => `${x.name || 'an unnamed message'} (${x.count.toLocaleString()})`).join(', ')}{c.templates.length > 3 ? ` and ${c.templates.length - 3} more` : ''}</div>}
              </div>
              <span style={{ flex: '0 0 auto', whiteSpace: 'nowrap' }}>
                <Link onClick={() => onPick(key, c)} title="The people it happened to">{picked === key ? 'Hide' : `Show ${count(c.count, 'message')}`}</Link>
              </span>
            </div>
            {picked === key && people}
          </Fragment>
        );
      })}
    </div>
  );
}

function People({ at, channel, days, cause, label, open, setOpen }: { at: At; channel: ChannelId; days: Period; cause: Cause; label: string; open: boolean; setOpen: (on: boolean) => void }) {
  const table = useTableExport(() => undefined);
  const got = useRead(`${at.source.key} ${at.tick} ${channel} ${days} ${cause.code} ${cause.why}`, () => at.source.people(channel, days, cause.raws));
  if (got.loading) return <Working />;
  if (got.error) return <PartError what="these people" error={got.error} at={at} />;
  const list = got.value ?? [];
  if (!list.length) return <Muted>The people can’t be listed: {at.source.cloud === 'engagement' ? 'Marketing Cloud only gives the number for this reason.' : 'the results changed since, or don’t say who it was.'}</Muted>;
  const again = list.some((h) => h.again);
  const what = cause.known ? `${cause.known.means} ${todoOf(cause.known)}` : cause.why;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px' }}>
        <Muted>{list.length >= PEOPLE_MAX ? `The newest ${PEOPLE_MAX.toLocaleString()}` : count(list.length, 'message')}{cause.known ? `. Send again? ${RETRY[retryOf(cause.known)]}` : ''}</Muted>
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 12 }}>
          <Switch on={open} onClick={() => setOpen(!open)} title="Show numbers and addresses" />
          <MenuButton Icon={FileDown} iconOnly label="Save these people" items={saveItems((as) => void table.save(as, label, ['Person', 'Number or address', 'When', 'Message', 'What happened', 'Send again?', 'What to do'], list.map((h) => [h.id, shown(h.address, open), h.when, h.template, open ? h.why : maskText(h.why), h.again ?? (cause.known ? RETRY[retryOf(cause.known)] : ''), what])))} />
        </span>
      </div>
      <Grid head={['Person', 'Number or address', 'When', 'What the provider said', ...(again ? ['Send again?'] : [])]} rows={list.slice(0, 100).map((h, i) => ({ key: `${i}`, cells: [full(h.id || 'Not known'), shown(h.address, open) || '–', when(h.when), full(open ? h.why : maskText(h.why)), ...(again ? [full(h.again ?? '–')] : [])] }))} />
      {list.length > 100 && <Muted>The first 100 are shown. The file has them all.</Muted>}
    </div>
  );
}

function Split({ title, none, list, by, channel }: { title: string; none: string; list: Tally[]; by: (t: Tally) => string; channel: ChannelId }) {
  const { tone } = useUi();
  const [all, setAll] = useState(false);
  const rows = splitBy(list, by);
  if (rows.length < 2 && !rows[0]?.key) return null;
  const opened = rows.some((r) => r.totals.opened !== null);
  return (
    <Section title={title} aside={rows.length > 1 ? rows.length.toLocaleString() : undefined}>
      <Grid
        head={[title.slice(3)[0].toUpperCase() + title.slice(4), 'Sent', 'Arrived', ...(opened ? [channel === 'whatsapp' || channel === 'rcs' ? 'Read' : 'Opened'] : []), 'Kept out', channel === 'email' ? 'Bounced' : 'Failed']}
        right={[1, 2, 3, 4, 5]}
        rows={(all ? rows : rows.slice(0, MANY)).map((r) => ({
          key: r.key,
          cells: [
            full(r.key || none),
            r.totals.sent.toLocaleString(),
            percent(r.totals.delivered === null || !r.totals.sent ? null : r.totals.delivered / r.totals.sent),
            ...(opened ? [percent(rateOf(r.totals.opened, r.totals))] : []),
            r.totals.notSent.toLocaleString(),
            <span key="f" style={{ color: (r.rate ?? 0) >= 0.1 && r.totals.sent + r.totals.notSent >= ENOUGH ? tone('red')[1] : undefined }}>{percent(r.rate)}</span>,
          ],
        }))}
      />
      {rows.length > MANY && !all && (
        <span>
          <Link onClick={() => setAll(true)}>Show all {rows.length.toLocaleString()}</Link>
        </span>
      )}
    </Section>
  );
}
