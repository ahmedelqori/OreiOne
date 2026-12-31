// The Channels page, Templates and messages: each one's language, state, use and results,
// how it looks with test values, and what differs between two of them.

import { useState, type ReactNode } from 'react';
import { compareTexts, allTexts, count, failRate, percent, smsOf, splitBy, STATE, textFindings, type ChannelId, type Finding, type Tally, type Template, type TemplateText } from '../lib/channels';
import { fill, htmlText, linksOf, longLinks, marks, slots } from '../lib/message-text';
import type { ToneKey } from '../lib/orgs';
import { useUi } from '../theme/theme';
import { Body, Findings, PartError, type At } from './ChannelsParts';
import { full, Muted, useRead, when } from './ConsentParts';
import { Labeled } from './DataIO';
import { Grid, Link } from './Loyalty';
import { Title } from './MarketingParts';
import { Working } from './Page';
import { Badge, SearchField, Section, Select } from './Panels';
import { fieldStyle, sheet } from './ui';

const TONE: Record<(typeof STATE)[keyof typeof STATE]['tone'], ToneKey> = { ok: 'gray', neutral: 'gray', warn: 'amber', bad: 'red' };
const named = (x: Template) => `${x.name}${x.language ? ` · ${x.language}` : ''}`;

export function Templates({ at, channel, tallies }: { at: At; channel: ChannelId; tallies: readonly Tally[] }) {
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const got = useRead(`${at.source.key} ${at.tick} ${channel}`, () => at.source.templates(channel));
  const pad = (content: ReactNode) => <div style={{ padding: '14px 18px' }}>{content}</div>;
  if (got.loading) return pad(<Working />);
  if (got.error) return pad(<PartError what="the messages" error={got.error} at={at} />);
  const { list, notes, findings } = got.value!;
  if (!list.length) return pad(<div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}><Muted>There are no messages for this channel here.</Muted>{notes.map((n) => <Muted key={n}>{n}</Muted>)}</div>);
  const wanted = search.trim().toLowerCase();
  const found = list.filter((x) => named(x).toLowerCase().includes(wanted));
  const one = list.find((x) => x.id === picked);
  if (one) return <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}><One key={one.id} at={at} one={one} list={list} tallies={tallies} onBack={() => setPicked(null)} /></div>;
  const kinds = list.some((x) => x.category);
  const langs = list.some((x) => x.language);
  return (
    <Body>
      {findings.length > 0 && <Findings list={findings} />}
      <div>
        <SearchField value={search} onChange={setSearch} placeholder="Name or language" width={260} />
        <Grid
          head={['Message', ...(langs ? ['Language'] : []), ...(kinds ? ['Kind'] : []), 'State', 'Used by', 'Changed']}
          rows={found.slice(0, MOST).map((x) => ({
            key: x.id,
            onClick: () => setPicked(x.id),
            cells: [<Link key="n" title={x.name} onClick={() => setPicked(x.id)}>{x.name}</Link>, ...(langs ? [x.language || '–'] : []), ...(kinds ? [x.category || '–'] : []), <Badge key="s" tone={TONE[STATE[x.state].tone]}>{STATE[x.state].label}</Badge>, usedBy(x), x.modified ? when(x.modified) : '–'],
          }))}
        />
        {!found.length && <Muted>No message has that in its name.</Muted>}
        {found.length > MOST && <Muted>The first {MOST} of {found.length.toLocaleString()}. Search to find another.</Muted>}
      </div>
      {notes.map((n) => (
        <Muted key={n}>{n}</Muted>
      ))}
    </Body>
  );
}
const MOST = 200;
const usedBy = (x: Template) => (x.usedBy === null ? 'Not known' : full(x.usedBy.filter((u) => u.running).map((u) => u.name).join(', ') || 'Nothing running'));

function One({ at, one, list, tallies, onBack }: { at: At; one: Template; list: Template[]; tallies: readonly Tally[]; onBack: () => void }) {
  const { t } = useUi();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [other, setOther] = useState('');
  const got = useRead(`${at.source.key} ${at.tick} ${one.id}`, () => at.source.text(one));
  const second = list.find((x) => x.id === other) ?? null;
  const with2 = useRead(second && `${at.source.key} ${at.tick} ${second.id}`, () => at.source.text(second!));
  const results = splitBy(tallies.filter((x) => x.template === one.name), (x) => x.template)[0];
  const last = tallies.filter((x) => x.template === one.name && x.sent).reduce((a, x) => (x.day > a ? x.day : a), '');
  const text = got.value;
  const names = (x: TemplateText) => slots(...allTexts(x), x.body ? '' : htmlText(x.html)).filter((s) => !s.calc).map((s) => s.name);
  const values = text ? { ...text.defaults, ...typed } : typed;
  const facts: [string, ReactNode][] = [
    ['State', STATE[one.state].label],
    ...(one.category ? [['Kind', one.category] as [string, ReactNode]] : []),
    ['Used by', one.usedBy === null ? 'Not known' : one.usedBy.length ? one.usedBy.map((u) => `${u.name}${u.running ? '' : ' (not running)'}`).join(', ') : 'Nothing that has sent it'],
    ['Last sent', last || 'Not in this time'],
    ...(results ? [['Results', `${results.totals.sent.toLocaleString()} sent, ${percent(failRate(one.channel, results.totals))} ${one.channel === 'email' ? 'bounced' : 'failed'}`] as [string, ReactNode]] : []),
  ];
  return (
    <>
      <div style={{ padding: '10px 18px 0', fontSize: 12.5 }}>
        <Link onClick={onBack}>All messages</Link>
      </div>
      <Title sub={one.language || undefined} aside={list.length > 1 && <Select plain label="Compare with" value={other} options={[{ value: '', label: 'Compare with…' }, ...list.filter((x) => x.id !== one.id).sort((a, b) => Number(b.name === one.name) - Number(a.name === one.name)).slice(0, 300).map((x) => ({ value: x.id, label: named(x) }))]} onChange={setOther} width={190} />}>{one.name}</Title>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18, padding: '14px 18px 22px' }}>
        <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '3px 14px', fontSize: 12.5, lineHeight: 1.5 }}>
          {facts.map(([k, v]) => (
            <div key={k} style={{ display: 'contents' }}>
              <dt style={{ color: t.text2 }}>{k}</dt>
              <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{v}</dd>
            </div>
          ))}
        </dl>
        {got.loading && <Working />}
        {!!got.error && <PartError what="its text" error={got.error} at={at} />}
        {text && (
          <>
            {second && (
              <Section title={`Beside ${named(second)}`}>
                {with2.loading ? <Working /> : with2.error ? <PartError what="the other one’s text" error={with2.error} at={at} /> : <Compare a={readable(text)} b={readable(with2.value!)} names={names} one={named(one)} two={named(second)} />}
              </Section>
            )}
            {names(text).length > 0 && (
              <Section title="Test values" aside="Only for the picture below: nothing is sent">
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
                  {names(text).map((n) => (
                    <Labeled key={n} label={n}>
                      <input value={values[n] ?? ''} onChange={(e) => setTyped({ ...typed, [n]: e.target.value })} placeholder="Empty" autoComplete="off" spellCheck={false} style={{ ...fieldStyle(t), height: 28, fontSize: 12.5, minWidth: 0 }} />
                    </Labeled>
                  ))}
                </div>
              </Section>
            )}
            <Look channel={one.channel} text={text} values={values} />
            <Findings list={[...textFindings(one.channel, text, values, names(text)), ...more(one.channel, text, values)]} />
            {one.state === 'changed' && <Muted>Someone changed it since it was published. What’s shown may be the new text, and people still get the old one.</Muted>}
            {text.notes.map((n) => <Muted key={n}>{n}</Muted>)}
          </>
        )}
      </div>
    </>
  );
}
const readable = (x: TemplateText): TemplateText => (x.body || !x.html ? x : { ...x, body: htmlText(x.html) });

/** What depends on the channel: how many SMS, links, a way to unsubscribe. */
function more(channel: ChannelId, text: TemplateText, values: Record<string, string>): Finding[] {
  const out: Finding[] = [];
  if (channel === 'sms') {
    const size = smsOf(text, values);
    if (size.parts) out.push({ level: size.parts > 1 ? 'warn' : 'ok', title: `${count(size.chars, 'letter')}: ${size.parts === 1 ? 'one SMS' : `sent and paid as ${size.parts} SMS`}`, ...(size.odd.length ? { why: `${size.odd.slice(0, 6).join(' ')} ${size.odd.length === 1 ? 'isn’t' : 'aren’t'} in the basic letters of SMS, so only ${size.parts > 1 ? 67 : 70} fit in one instead of ${size.parts > 1 ? 153 : 160}.` } : {}), where: 'shorten it, or replace those letters' });
    const long = longLinks(text.body);
    if (long.length) out.push({ level: 'warn', title: 'A link written out in full', why: `It takes ${long[0].length} letters.`, where: 'switch link shortening on' });
  }
  if (channel === 'email' && text.html) {
    const links = linksOf(text.html);
    const stop = links.some((l) => /unsub|opt.?out|preference|desabo|désabo|desins|désins|إلغاء/i.test(`${l.url} ${l.text}`));
    out.push(stop ? { level: 'ok', title: 'It has a link to unsubscribe' } : { level: 'warn', title: 'No link to unsubscribe was found', why: 'A marketing email must have one. A layout or footer around it may add it.', where: 'The email’s footer' });
    out.push({ level: 'unseen', title: 'One-click unsubscribe (the List-Unsubscribe header)', why: 'Google and Yahoo ask for it from who sends 5,000 a day or more.', where: 'the source of a received email' });
  }
  return out;
}

function Words({ text, values, whatsapp }: { text: string; values: Record<string, string>; whatsapp?: boolean }) {
  const { tone } = useUi();
  const [bg, fg] = tone('red');
  const pieces = (part: string) =>
    fill(part, values).map((p, i) => {
      if (p.kind === 'empty') return <mark key={i} title={`${p.text} is empty`} style={{ padding: '0 4px', borderRadius: 3, background: bg, color: fg }}>{p.text}: empty</mark>;
      if (p.kind === 'calc') return <span key={i} title={p.text} style={{ textDecoration: 'underline dotted' }}>(worked out when sent)</span>;
      return <span key={i}>{p.text}</span>;
    });
  if (!whatsapp) return <>{pieces(text)}</>;
  return <>{marks(text).map((m, i) => <span key={i} style={{ fontWeight: m.bold ? 600 : undefined, fontStyle: m.italic ? 'italic' : undefined, textDecoration: m.strike ? 'line-through' : undefined }}>{pieces(m.text)}</span>)}</>;
}

function Look({ channel, text, values }: { channel: ChannelId; text: TemplateText; values: Record<string, string> }) {
  const { t } = useUi();
  const whatsapp = channel === 'whatsapp';
  const w = (s: string) => <Words text={s} values={values} whatsapp={whatsapp} />;
  const { subject, header, body, footer, buttons } = readable(text);
  if (![subject, header, body, footer].some(Boolean)) return null;
  const words = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' } as const;
  if (channel === 'email')
    return (
      <Section title="How it reads" aside="The words only: pictures and layout are left out">
        <div style={{ ...words, border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden', fontSize: 13, lineHeight: 1.55 }}>
          <div style={{ padding: '10px 14px', borderBottom: `1px solid ${t.divider}`, background: t.codeBg }}>
            <div style={{ fontWeight: 600 }}>{subject ? w(subject) : 'No subject'}</div>
            {header && <div style={{ color: t.text2 }}>{w(header)}</div>}
          </div>
          <div style={{ padding: '12px 14px', maxHeight: 420, overflowY: 'auto' }}>{w(body)}</div>
        </div>
      </Section>
    );
  return (
    <Section title="How it looks on a phone" aside="Roughly">
      <div style={{ ...words, width: 290, maxWidth: '100%', boxSizing: 'border-box', padding: 14, borderRadius: 18, border: `1px solid ${t.divider}`, background: t.codeBg, fontSize: 13.5, lineHeight: 1.45 }}>
        <div style={{ ...sheet(t), borderRadius: 12, padding: '9px 12px' }}>
          {(subject || header) && <div style={{ fontWeight: 600, marginBottom: 3 }}>{w(subject || header)}</div>}
          <div>{w(body)}</div>
          {footer && <div style={{ marginTop: 5, fontSize: 12, color: t.text2 }}>{w(footer)}</div>}
        </div>
        {buttons.map((b, i) => (
          <div key={i} title={b.value ? `Sends or opens: ${b.value}` : undefined} style={{ ...sheet(t), borderRadius: 12, marginTop: 5, padding: '7px 12px', textAlign: 'center', color: t.accentText }}>{w(b.text)}</div>
        ))}
      </div>
      {buttons.some((b) => b.value) && <Muted>{buttons.filter((b) => b.value).map((b) => `${b.text} → ${b.value}`).join(' · ')}</Muted>}
    </Section>
  );
}

function Compare({ a, b, names, one, two }: { a: TemplateText; b: TemplateText; names: (x: TemplateText) => string[]; one: string; two: string }) {
  const diff = compareTexts(a, b, names);
  if (!diff.length) return <Muted>They say the same, with the same values and buttons.</Muted>;
  const cell = (s: string) => (s ? <span title={s} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{s}</span> : '–');
  return <Grid head={['What differs', one, two]} rows={diff.map((d) => ({ key: d.what, cells: [full(d.what), cell(d.a), cell(d.b)] }))} />;
}
