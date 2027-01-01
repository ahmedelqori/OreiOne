// One member as a profile: who they are and how to reach them, their tier, and their
// transactions as a list to filter. It only reads.

import { AtSign, Award, Cake, Copy, ExternalLink, FileText, Gift, List, Mail, MapPin, Phone, ScrollText, Smartphone, Tag, Ticket, UserRound, type LucideIcon } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { ANY_JOURNAL, compareBalances, DETAIL_MAX, entriesQuery, journalsQuery, memberQueries, num, points, profileQueries, statusTone, str, type Answer, type JournalFilter, type Row } from '../lib/loyalty';
import { balances, moved, plus, signed, towardsNext } from '../lib/loyalty-debug';
import { formatDay } from '../lib/orgs';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { ItemBody, JournalCount, JournalFilters, journalTitle, useRead, when, type Ctx } from './Loyalty';
import { BalanceChart, Face, nameGradient, Pill, Ring, TypeIcon } from './LoyaltyLook';
import { ErrorAlert, RunError, ToolButton, useCopy } from './Page';
import { lineTab, SearchField } from './Panels';
import { openInSalesforce } from './RecordViewer';
import { Spinner } from './ui';

type Shown = 'feed' | 'points' | 'rewards' | 'about';
const TABS: { key: Shown; label: string; Icon: LucideIcon }[] = [
  { key: 'feed', label: 'Transactions', Icon: List },
  { key: 'points', label: 'Points', Icon: ScrollText },
  { key: 'rewards', label: 'Rewards', Icon: Gift },
  { key: 'about', label: 'About', Icon: UserRound },
];
const most = (a: Answer | undefined) => `${a?.records?.length ?? '–'}${(a?.records?.length ?? 0) >= DETAIL_MAX ? '+' : ''}`;

export function MemberProfile({ c, id, title, row }: { c: Ctx; id: string; title: string; row: Row | undefined }) {
  const { t, tone } = useUi();
  const { act } = useStore();
  const who = useRead(c, useMemo(() => profileQueries(id), [id]));
  const did = useRead(c, useMemo(() => memberQueries(id), [id]));
  const [tab, setTab] = useState<Shown>('feed');
  const [profile, contacts, accounts, ladder, vouchers, promotions, badges] = who.answers ?? [];
  const [held, tiers, ledger, journals, sums] = did.answers ?? [];
  const me = profile?.records?.[0] ?? row;
  const person = contacts?.records?.[0];
  const account = accounts?.records?.[0];
  const name = str(person, 'Name') || str(account, 'Name') || str(row, 'Contact.Name') || str(row, 'Account.Name') || title;
  const spend = (held?.records ?? []).filter((r) => str(r, 'LoyaltyProgramCurrency.CurrencyType') !== 'Qualifying');
  const check = sums && held?.records ? compareBalances(spend, [sums], id) : null;
  const tier = tiers?.records?.[0];
  const next = towardsNext(tier, ladder?.records ?? [], held?.records ?? []);
  const reach: [LucideIcon, string, string][] = [
    [Mail, 'email', str(person, 'Email') || str(row, 'Contact.Email') || str(account, 'PersonEmail')],
    [Smartphone, 'mobile number', str(person, 'MobilePhone') || str(account, 'PersonMobilePhone')],
    [Phone, 'phone number', str(person, 'Phone') || str(account, 'Phone')],
    [MapPin, 'address', [str(person, 'MailingCity') || str(account, 'BillingCity'), str(person, 'MailingCountry') || str(account, 'BillingCountry')].filter(Boolean).join(', ')],
    [Cake, 'birthday', formatDay(str(person, 'Birthdate'))],
    [Tag, 'referral code', str(me, 'ReferralCode')],
  ];
  const problem = did.error ?? null;
  const stat = (value: ReactNode, label: string) => (
    <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 64 }}>
      <strong style={{ fontSize: 18, fontWeight: 650, fontVariantNumeric: 'tabular-nums' }}>{value}</strong>
      <span style={{ fontSize: 12, color: t.text2 }}>{label}</span>
    </span>
  );
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}>
      <div aria-hidden style={{ height: 84, background: nameGradient(name), opacity: 0.85 }} />
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '12px 18px', padding: '0 22px', marginTop: -46 }}>
        <span style={{ position: 'relative', display: 'grid', borderRadius: '50%', background: t.contentBg, padding: 4 }}>
          <Ring share={next?.share ?? (tier ? 1 : 0)} size={108} width={5} label={next ? `${Math.round(next.share * 100)}% of the way to ${next.next}` : tier ? str(tier, 'LoyaltyTier.Name') : 'No tier'}>
            <Face name={name} size={90} />
          </Ring>
          {tier && <span style={{ position: 'absolute', bottom: -4, left: '50%', transform: 'translateX(-50%)', maxWidth: 116, padding: '2px 10px', borderRadius: 11, border: `2px solid ${t.contentBg}`, background: t.accent, color: '#fff', fontSize: 11.5, fontWeight: 650, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{str(tier, 'LoyaltyTier.Name')}</span>}
        </span>
        <div style={{ flex: '1 1 auto', display: 'flex', justifyContent: 'center', gap: 22, paddingBottom: 6 }}>
          {stat(journals?.records ? num(journals.records[0], 'n').toLocaleString() : '–', num(journals?.records?.[0], 'n') === 1 ? 'transaction' : 'transactions')}
          {stat(spend.length ? points(num(spend[0], 'PointsBalance')) : '–', spend.length ? str(spend[0], 'LoyaltyProgramCurrency.Name') : 'points')}
          {stat(most(vouchers), vouchers?.records?.length === 1 ? 'voucher' : 'vouchers')}
        </div>
        <div style={{ display: 'flex', gap: 6, paddingBottom: 8 }}>
          <ToolButton Icon={FileText} onClick={() => c.view(id, 'LoyaltyProgramMember')}>All fields</ToolButton>
          <ToolButton Icon={ExternalLink} onClick={() => void openInSalesforce(act, c.org, id, 'the member')}>Open</ToolButton>
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '16px 22px 14px' }}>
        <div>
          <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 9 }}>
            <h2 style={{ margin: 0, fontSize: 19, fontWeight: 650, userSelect: 'text', WebkitUserSelect: 'text' }}>{name}</h2>
            {str(me, 'MemberStatus') && <Pill tone={statusTone(str(me, 'MemberStatus'))}>{str(me, 'MemberStatus')}</Pill>}
          </span>
          <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 12px', marginTop: 2, fontSize: 12.5, color: t.text2, userSelect: 'text', WebkitUserSelect: 'text' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}><AtSign size={12} strokeWidth={2} aria-hidden />{str(me, 'MembershipNumber') || title}</span>
            {[str(person, 'Title'), str(me, 'Program.Name'), str(me, 'EnrollmentDate') && `Joined ${formatDay(str(me, 'EnrollmentDate').slice(0, 10))}`].filter(Boolean).map((x) => <span key={x}>{x}</span>)}
          </span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>{reach.map(([Icon, what, value]) => value && <Chip key={what} Icon={Icon} what={what} value={value} />)}</div>
        {next && <span style={{ fontSize: 12.5, color: t.text2 }}><strong style={{ fontWeight: 600, color: t.text }}>{points(next.left)}</strong> to go until {next.next}</span>}
        {problem && <RunError error={problem} org={c.org} onRetry={c.again} />}
        {contacts?.error && <span style={{ fontSize: 12.5, color: t.text2 }}>Their contact couldn’t be read: {contacts.error.message}</span>}
        {check?.off.map((b) => (
          <ErrorAlert key={b.id}>{b.currency}: the balance is {points(b.balance)}, but the ledger adds up to {points(b.ledger)}. That’s {points(Math.abs(b.balance - b.ledger))} {b.balance > b.ledger ? 'too many' : 'too few'} in the balance.</ErrorAlert>
        ))}
      </div>
      <div role="tablist" aria-label="About this member" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0 24px', borderTop: `1px solid ${t.divider}`, borderBottom: `1px solid ${t.divider}` }}>
        {TABS.map(({ key, label, Icon }) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} style={lineTab(t, tab === key, 40)}><Icon size={14} strokeWidth={2} aria-hidden /> {label}</button>
        ))}
      </div>
      <div role="tabpanel" aria-label={TABS.find((x) => x.key === tab)!.label} style={{ padding: '16px 22px 24px' }}>
        {tab === 'feed' && <MemberJournals c={c} member={id} />}
        {tab === 'points' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            <Some a={held} empty="No points account.">{(rows) => rows.map((r) => <Wallet key={str(r, 'Id')} r={r} ledger={ledger?.records ?? []} ok={!!check?.checked && !check.off.length && str(r, 'LoyaltyProgramCurrency.CurrencyType') !== 'Qualifying'} />)}</Some>
            <Some a={ledger} empty="No points in or out yet.">{(rows) => <LedgerList c={c} rows={rows} />}</Some>
          </div>
        )}
        {tab === 'rewards' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 12 }}>
            {(tiers?.records ?? []).map((r) => <Card key={str(r, 'Id')} Icon={Award} title={str(r, 'LoyaltyTier.Name')} sub={str(r, 'LoyaltyTierGroup.Name')} foot={str(r, 'TierExpirationDate') ? `Until ${formatDay(str(r, 'TierExpirationDate').slice(0, 10))}` : 'No end'} onClick={() => c.view(str(r, 'Id'), 'LoyaltyMemberTier')} />)}
            {(vouchers?.records ?? []).map((r) => <Card key={str(r, 'Id')} Icon={Ticket} title={str(r, 'VoucherDefinition.Name') || 'Voucher'} sub={str(r, 'VoucherCode')} status={str(r, 'Status')} foot={str(r, 'ExpirationDate') && `Expires ${formatDay(str(r, 'ExpirationDate'))}`} onClick={() => c.view(str(r, 'Id'), 'Voucher')} />)}
            {(promotions?.records ?? []).map((r) => <Card key={str(r, 'Id')} Icon={Gift} title={str(r, 'Promotion.Name')} sub="Enrolled" onClick={() => c.view(str(r, 'PromotionId'), 'Promotion')} />)}
            {(badges?.records ?? []).map((r) => <Card key={str(r, 'Id')} Icon={Award} title={str(r, 'LoyaltyProgramBadge.Name')} sub="Badge" status={str(r, 'Status')} onClick={() => c.view(str(r, 'Id'), 'LoyaltyProgramMemberBadge')} />)}
            {who.answers && did.answers && ![tiers, vouchers, promotions, badges].some((a) => a?.records?.length) && <span style={{ fontSize: 12.5, color: t.text2 }}>No tier, vouchers, promotions or badges.</span>}
            {[vouchers, promotions, badges].flatMap((a, i) => (a?.error ? [<span key={i} style={{ fontSize: 12.5, color: tone('amber')[1] }}>Couldn’t read the {['vouchers', 'promotions', 'badges'][i]}: {a.error.message}</span>] : []))}
          </div>
        )}
        {tab === 'about' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {([['Member', me], ['Contact', person], ['Account', account]] as const).map(([head, r]) => r && <Facts key={head} head={head} row={r} />)}
          </div>
        )}
      </div>
    </div>
  );
}

/** One way to reach them: a click copies it. */
function Chip({ Icon, what, value }: { Icon: LucideIcon; what: string; value: string }) {
  const { t } = useUi();
  const copy = useCopy();
  return (
    <button type="button" className="od-act od-frow" title={`Copy the ${what}`} aria-label={`Copy the ${what}, ${value}`} onClick={() => void copy(value, `the ${what}`)} style={{ maxWidth: '100%', display: 'inline-flex', alignItems: 'center', gap: 7, height: 28, padding: '0 11px', border: `1px solid ${t.divider}`, borderRadius: 14, background: 'transparent', color: t.text, fontSize: 12.5 }}>
      <Icon size={13} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', color: t.accentText }} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value}</span>
      <Copy className="od-frow-copy" size={11} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', color: t.text2 }} />
    </button>
  );
}

function Some({ a, empty, children }: { a: Answer | undefined; empty: string; children: (rows: Row[]) => ReactNode }) {
  const { t } = useUi();
  if (a?.error) return <ErrorAlert>{a.error.message}</ErrorAlert>;
  return a?.records?.length ? <>{children(a.records)}</> : <span style={{ fontSize: 12.5, color: t.text2 }}>{a ? empty : 'Reading…'}</span>;
}

/** Their transactions, with the filters of the Transactions tab and the points each one moved. */
function MemberJournals({ c, member }: { c: Ctx; member: string }) {
  const { t, tone } = useUi();
  const [filter, setFilter] = useState<JournalFilter>(ANY_JOURNAL);
  const list = useRead(c, [journalsQuery(filter, c.kinds?.path, member)], filter.search ? 300 : 0);
  const answer = list.answers?.[0];
  const rows = answer?.records;
  const entries = useRead(c, rows?.length ? [entriesQuery(rows.map((r) => str(r, 'Id')))] : null);
  const ledger = entries.fresh ? entries.answers?.[0]?.records : undefined;
  const gave = (r: Row) => moved((ledger ?? []).filter((l) => str(l, 'TransactionJournalId') === str(r, 'Id')));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 6 }}>
        <SearchField value={filter.search} onChange={(search) => setFilter({ ...filter, search })} placeholder="TJ or external no." label="Search their transactions" width="100%" />
        <JournalFilters c={c} filter={filter} onFilter={setFilter} />
      </div>
      <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 24, padding: '2px 10px 4px', borderBottom: `1px solid ${t.divider}`, fontSize: 12, color: t.text2 }}>
        {list.loading ? <><Spinner size={11} /> Reading…</> : rows && <JournalCount n={rows.length} narrowed={JSON.stringify(filter) !== JSON.stringify(ANY_JOURNAL)} onClear={() => setFilter(ANY_JOURNAL)} />}
      </div>
      {list.error || answer?.error ? <RunError error={list.error ?? answer?.error} org={c.org} onRetry={c.again} /> : null}
      {entries.error ? <ErrorAlert>The points couldn’t be read: {errorText(entries.error)}</ErrorAlert> : null}
      {rows && !rows.length && !list.loading && <span style={{ padding: '6px 10px', fontSize: 12.5, color: t.text2 }}>No transactions match.</span>}
      <div style={{ opacity: list.loading ? 0.6 : 1 }}>
        {rows?.map((r) => (
          <button key={str(r, 'Id')} type="button" className="od-row" onClick={() => c.journal(str(r, 'Id'))} title={str(r, 'ErrorDescription') || undefined} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '7px 10px', border: 0, borderRadius: t.rowRadius, color: t.text, textAlign: 'left' }}>
            <ItemBody
              r={{
                id: str(r, 'Id'),
                title: journalTitle(r),
                sub: [str(r, 'Name'), str(r, 'Partner.Name'), str(r, 'ErrorDescription')].filter(Boolean).join(' · '),
                status: str(r, 'Status'),
                at: str(r, 'ActivityDate'),
                icon: <TypeIcon type={str(r, 'JournalType.Name')} size={34} />,
                points: (
                  <span style={{ flex: '0 0 auto', textAlign: 'right', fontSize: 13.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                    {gave(r).map((m, _, all) => <span key={m.currency} title={m.currency} style={{ display: 'block', color: tone(m.n < 0 ? 'red' : 'green')[1] }}>{plus(m.n)}{all.length > 1 && <span style={{ fontSize: 11.5, fontWeight: 400 }}> {m.currency}</span>}</span>)}
                  </span>
                ),
              }}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

function Wallet({ r, ledger, ok }: { r: Row; ledger: Row[]; ok: boolean }) {
  const { t } = useUi();
  const name = str(r, 'LoyaltyProgramCurrency.Name');
  const line = balances(ledger, name, num(r, 'PointsBalance') + num(r, 'EscrowPointsBalance'));
  const parts = [['In escrow', 'EscrowPointsBalance'], ['Accrued', 'TotalPointsAccrued'], ['Redeemed', 'TotalPointsRedeemed'], ['Expired', 'TotalPointsExpired']] as const;
  return (
    <section aria-label={name} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '4px 18px' }}>
        <strong style={{ fontSize: 24, fontWeight: 650, fontVariantNumeric: 'tabular-nums' }}>{points(num(r, 'PointsBalance'))}</strong>
        <span style={{ fontSize: 13 }}>{name}</span>
        {ok && <Pill tone="green">Matches the ledger</Pill>}
        <span style={{ flex: 1 }} />
        {parts.map(([label, f]) => num(r, f) !== 0 && <span key={f} style={{ fontSize: 12, color: t.text2 }}>{label} <strong style={{ fontWeight: 600, color: t.text }}>{points(num(r, f))}</strong></span>)}
      </div>
      {line && line.length > 1 && <BalanceChart line={line} name={name} />}
    </section>
  );
}

export function LedgerList({ c, rows }: { c: Ctx; rows: Row[] }) {
  const { t, tone } = useUi();
  return (
    <div>
      {rows.map((r) => {
        const n = signed(r);
        return (
          <button key={str(r, 'Id')} type="button" className="od-row" disabled={!str(r, 'TransactionJournalId')} onClick={() => c.journal(str(r, 'TransactionJournalId'))} style={{ width: '100%', display: 'grid', gridTemplateColumns: '30px 1fr auto', alignItems: 'center', gap: 11, padding: '7px 8px', border: 0, borderRadius: t.rowRadius, color: t.text, fontSize: 12.5, textAlign: 'left', opacity: 1 }}>
            <TypeIcon type={n === null ? '' : n < 0 ? 'Debit' : 'Credit'} size={30} />
            <span style={{ minWidth: 0 }}>
              <span style={{ display: 'block' }}>{str(r, 'EventType')}{str(r, 'TransactionJournal.Name') && ` · ${str(r, 'TransactionJournal.Name')}`}</span>
              <span style={{ fontSize: 12, color: t.text2 }}>{when(str(r, 'ActivityDate'))}{str(r, 'ExpiryDate') && ` · expires ${formatDay(str(r, 'ExpiryDate').slice(0, 10))}`}</span>
            </span>
            <span style={{ textAlign: 'right' }}>
              <strong style={{ display: 'block', fontSize: 14, fontWeight: 650, fontVariantNumeric: 'tabular-nums', color: n === null ? undefined : tone(n < 0 ? 'red' : 'green')[1] }}>{n === null ? points(num(r, 'Points')) : plus(n)}</strong>
              <span style={{ fontSize: 11.5, color: t.text2 }}>{str(r, 'LoyaltyProgramCurrency.Name')}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Card({ Icon, title, sub, foot, status, onClick }: { Icon: LucideIcon; title: string; sub: string; foot?: string; status?: string; onClick: () => void }) {
  const { t } = useUi();
  return (
    <button type="button" className="od-act" onClick={onClick} style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8, padding: 14, border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, background: 'transparent', color: t.text, textAlign: 'left' }}>
      <span style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span aria-hidden style={{ width: 34, height: 34, display: 'grid', placeItems: 'center', borderRadius: 10, background: t.chipBg, color: t.accentText }}><Icon size={18} strokeWidth={2} /></span>
        {status && <Pill tone={/Active|Issued/.test(status) ? 'green' : 'gray'}>{status}</Pill>}
      </span>
      <span style={{ width: '100%' }}>
        <strong style={{ display: 'block', fontSize: 13, fontWeight: 600, overflowWrap: 'anywhere' }}>{title}</strong>
        <span style={{ fontSize: 12, color: t.text2, overflowWrap: 'anywhere' }}>{sub}</span>
      </span>
      {foot && <span style={{ fontSize: 12, color: t.text2 }}>{foot}</span>}
    </button>
  );
}

const SYSTEM = /^(attributes|IsDeleted|SystemModstamp|PhotoUrl|Last(Viewed|Referenced)Date|JigsawContactId|Jigsaw|CleanStatus|MasterRecordId)$/;
/** Every value of a record that has one, as small tiles. */
export function Facts({ head, row }: { head: string; row: Row }) {
  const { t } = useUi();
  const facts = Object.entries(row).filter(([k, v]) => !SYSTEM.test(k) && v !== null && v !== '' && typeof v !== 'object');
  return (
    <section aria-label={head}>
      <h3 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 600 }}>{head}</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 6 }}>
        {facts.map(([k, v]) => (
          <div key={k} style={{ minWidth: 0, padding: '7px 10px', borderRadius: 8, background: t.codeBg }}>
            <div title={k} style={{ fontSize: 11, color: t.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k}</div>
            <div style={{ fontSize: 12.5, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
