// The Channels page, Explain a code: paste an error, read what it means, whose fault it is
// and whether to send again. It works without any sign-in.

import { useState } from 'react';
import { CODES, explain, FAULT, faultOf, FROM, fromIn, reasonLabel, RETRY, retryOf, todoOf, type Code, type From } from '../lib/channel-codes';
import type { Cloud } from '../lib/page-groups';
import { useUi } from '../theme/theme';
import { Body } from './ChannelsParts';
import { full, Muted } from './ConsentParts';
import { Grid } from './Loyalty';
import { Select, Section } from './Panels';
import { fieldStyle } from './ui';

const CHANNEL_OF: Partial<Record<From, string>> = { whatsapp: 'whatsapp', sms: 'sms', twilio: 'sms', smtp: 'email', bounce: 'email', fcm: 'push', apns: 'push' };
const label = (c: Code) => reasonLabel(c.reason, CHANNEL_OF[c.from] ?? '');

export function Codes({ cloud }: { cloud: Cloud }) {
  const { t } = useUi();
  const lists = fromIn(cloud);
  const [text, setText] = useState('');
  const [from, setFrom] = useState<From>('whatsapp');
  const all = explain(text);
  const own = all.filter((c) => lists.includes(c.from));
  // A code only the other cloud has is still explained: its list says whose it is.
  const found = own.length ? own : all;
  return (
    <Body>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <input aria-label="An error code or text" value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste a code or a whole error: 131026, 550 5.1.1, BadDeviceToken, 30007…" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} maxLength={2000} style={{ ...fieldStyle(t), height: 32, fontSize: 13.5 }} />
        <Muted>Email servers and bounces, SMS, WhatsApp and push. Nothing you paste leaves this Mac.</Muted>
      </div>
      {text.trim() && !found.length && <Muted>No code in that is one this page knows. Codes it doesn’t know stay with their provider: ask them, with the whole text.</Muted>}
      {found.length > 1 && <Muted>{found.length} meanings: the same number says something else at another provider.</Muted>}
      {found.map((c) => (
        <div key={`${c.from} ${c.code} ${c.means}`} style={{ border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, lineHeight: 1.5, userSelect: 'text', WebkitUserSelect: 'text', overflowWrap: 'anywhere' }}>
          <strong style={{ fontSize: 13.5, fontWeight: 600 }}>{c.code} · {label(c)}</strong>
          <span>{c.means}</span>
          <span>{todoOf(c)}</span>
          <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 12px' }}>
            {[['Whose fault', FAULT[faultOf(c)]], ['Send again?', RETRY[retryOf(c)]], ['From', FROM[c.from]]].map(([k, v]) => (
              <div key={k} style={{ display: 'contents' }}>
                <dt style={{ color: t.text2 }}>{k}</dt>
                <dd style={{ margin: 0 }}>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
      {!text.trim() && (
        <Section title="All the codes" aside={<Select label="Provider" value={from} options={lists.map((f) => ({ value: f, label: FROM[f] }))} onChange={setFrom} plain />}>
          <Grid head={['Code', 'What it means', 'Kind']} rows={CODES.filter((c) => c.from === from).map((c) => ({ key: c.code, cells: [full(c.code), full(c.means), label(c)], onClick: () => setText(c.code) }))} />
          {from === 'smtp' && <Muted>Codes like 5.1.1 or 4.2.2 are explained too, about 50 of them: type one above.</Muted>}
        </Section>
      )}
    </Body>
  );
}
