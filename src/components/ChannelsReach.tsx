// The Channels page, Who can't be reached: how many people a channel doesn't get to, why,
// and whether another one would.

import { FileDown } from 'lucide-react';
import { useState } from 'react';
import { count, groupBy, PEOPLE_MAX, REACH, type ChannelId, type OtherWay, type ReachKind } from '../lib/channels';
import { maskText } from '../lib/phones';
import { useUi } from '../theme/theme';
import { Body, Findings, PartError, shown, type At } from './ChannelsParts';
import { full, Muted, useRead } from './ConsentParts';
import { Grid } from './Loyalty';
import { MenuButton, saveItems, useTableExport, Working } from './Page';
import { Section } from './Panels';
import { Switch } from './ui';

const ORDER = Object.keys(REACH) as ReachKind[];
const CONSENT: Record<OtherWay['consent'], string> = { in: 'opted in', out: 'opted out', unknown: 'consent not known' };
const others = (list: OtherWay[] | null, open: boolean) => (list === null ? 'Couldn’t be looked up' : list.length ? list.map((o) => `${o.channel === 'sms' ? 'Mobile' : 'Email'} ${shown(o.address, open)}, ${CONSENT[o.consent]}`).join('; ') : 'None');

export function ReachTab({ at, channel, open, setOpen }: { at: At; channel: ChannelId; open: boolean; setOpen: (on: boolean) => void }) {
  const { t } = useUi();
  const [picked, setPicked] = useState<ReachKind | null>(null);
  const got = useRead(`${at.source.key} ${at.tick} ${channel}`, () => at.source.reach(channel));
  if (got.loading) return <Body><Working /></Body>;
  if (got.error) return <Body><PartError what="who can’t be reached" error={got.error} at={at} /></Body>;
  const { counts, findings } = got.value!;
  if (!counts.length) return <Body><Muted>{at.source.cloud === 'engagement' ? 'Marketing Cloud Engagement gives nothing to count this with on this channel.' : 'There’s nothing to count on this channel.'}</Muted></Body>;
  const errors = [...groupBy(counts.filter((c) => c.error), (c) => JSON.stringify(c.error)).values()];
  const list = [...counts].sort((a, b) => (b.people ?? -1) - (a.people ?? -1) || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  return (
    <Body>
      <Muted>One person can be in more than one of these.{channel === 'email' || channel === 'push' || channel === 'inapp' ? '' : ' Numbers are judged by the rules of 45 countries: a number that looks right can still be switched off.'}</Muted>
      {errors.map((same) => (
        <PartError key={same[0].kind} what={same.map((c) => `“${REACH[c.kind].label}”`).join(', ')} error={same[0].error} at={at} />
      ))}
      <div>
        {list.map((c) => {
          const can = !!c.people;
          const on = picked === c.kind;
          return (
            <div key={c.kind} style={{ borderBottom: `1px solid ${t.divider}` }}>
              <button type="button" className={can && !on ? 'od-act' : undefined} disabled={!can} aria-expanded={can ? on : undefined} onClick={() => setPicked(on ? null : c.kind)} style={{ width: '100%', display: 'flex', alignItems: 'baseline', gap: 12, padding: '9px 10px', border: 0, borderRadius: t.rowRadius, background: on ? t.codeBg : 'transparent', textAlign: 'left', fontSize: 12.5, lineHeight: 1.5, color: t.text }}>
                <span style={{ flex: '0 0 78px', textAlign: 'right', fontSize: 15, fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: can ? t.text : t.text2 }}>{c.people === null ? '?' : c.people.toLocaleString()}</span>
                <span style={{ minWidth: 0 }}>
                  <span style={{ fontWeight: 600 }}>{REACH[c.kind].label}</span>
                  {c.people === null && ' (not known)'}
                  <span style={{ display: 'block', color: t.text2 }}>{can ? `${REACH[c.kind].todo} ` : ''}{c.note}.</span>
                </span>
              </button>
              {on && <List key={c.kind} at={at} channel={channel} kind={c.kind} open={open} setOpen={setOpen} />}
            </div>
          );
        })}
      </div>
      {findings.length > 0 && (
        <Section title="What this says about the set-up">
          <Findings list={findings} />
        </Section>
      )}
    </Body>
  );
}

function List({ at, channel, kind, open, setOpen }: { at: At; channel: ChannelId; kind: ReachKind; open: boolean; setOpen: (on: boolean) => void }) {
  const table = useTableExport(() => undefined);
  const got = useRead(`${at.source.key} ${at.tick} ${channel} ${kind}`, () => at.source.reachList(channel, kind));
  if (got.loading) return <Working />;
  if (got.error) return <div style={{ padding: '0 10px 12px' }}><PartError what="these people" error={got.error} at={at} /></div>;
  const list = got.value ?? [];
  const elsewhere = list.some((p) => p.others !== null);
  const reachable = list.filter((p) => p.others?.some((o) => o.consent === 'in')).length;
  const other = channel === 'email' ? 'mobile number' : 'email address';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '4px 10px 14px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px' }}>
        <Muted>
          {list.length >= PEOPLE_MAX ? `The first ${PEOPLE_MAX.toLocaleString()} are listed.` : `${count(list.length, 'row')}.`} {elsewhere ? `${count(reachable, 'person', 'people')} can be written to another way: opted in, with an ${other}.`.replace('an mobile', 'a mobile') : at.source.cloud === 'engagement' ? 'Whether they can be reached on another channel isn’t known here: Engagement keeps each channel apart.' : ''}
        </Muted>
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 12 }}>
          <Switch on={open} onClick={() => setOpen(!open)} title="Show numbers and addresses" />
          <MenuButton Icon={FileDown} iconOnly label="Save these people" items={saveItems((as) => void table.save(as, REACH[kind].label, ['Person', 'Number or address', 'What’s wrong', ...(elsewhere ? ['Another way'] : []), 'What to do'], list.map((p) => [p.id, shown(p.address, open), open ? p.detail : maskText(p.detail), ...(elsewhere ? [others(p.others, open)] : []), REACH[kind].todo])))} />
        </span>
      </div>
      <Grid head={['Person', 'Number or address', 'What’s wrong', ...(elsewhere ? ['Another way'] : [])]} rows={list.slice(0, 100).map((p, i) => ({ key: String(i), cells: [full(p.id || 'Not known'), shown(p.address, open) || '–', full((open ? p.detail : maskText(p.detail)) || '–'), ...(elsewhere ? [full(others(p.others, open))] : [])] }))} />
      {list.length > 100 && <Muted>The first 100 are shown. The file has them all.</Muted>}
    </div>
  );
}
