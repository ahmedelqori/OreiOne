// Data Cloud → Credits: how much is used (the Digital Wallet of a production
// org, kept day by day), what uses it in the active org (an estimate), easy
// savings, and what a planned thing would cost. It only reads.

import { Download } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { byCard, days, EVERY, EXPORT_COLUMNS, exportRows, forecast, longDay, paceWords, plan as planCost, PLANS, prices, ARRIVES, RATES, TRAPS, addDays, type Every, type History, type Plan, type Prices, type Pricing, type RateKey, type Reading } from '../lib/credits';
import { countsKept, keepPricing, keepReading, keepTodaysCounts, keepWallet, pricingOf, SHARES, walletOf } from '../lib/credits-store';
import { countsOf, estimate, readData, savings, totals, type Counts, type Data, type Use } from '../lib/credits-uses';
import { noDataCloud } from '../lib/datacloud';
import { limited } from '../lib/datacloud-compare';
import { request } from '../lib/direct';
import { cardName, normalizeWallet, units, usageTone, type Wallet, type WalletCard } from '../lib/orginfo';
import { isProd } from '../lib/prod-lock';
import type { Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Grid, Link } from './Loyalty';
import { ErrorAlert, Placeholder, RunError, ScrollSheets, ToolButton, useRemembered, useTableExport } from './Page';
import { Meter, Section, Select } from './Panels';
import { fieldStyle, SecondaryButton, sheet, Spinner, Switch } from './ui';

/** Reads of the org side by side. More, and Salesforce starts refusing. */
const AT_ONCE = 6;
/** Lines of the estimate shown before asking for the rest. */
const FIRST = 12;

type Card = WalletCard & { key: string };
interface Got {
  data: Data;
  counts: Counts;
  at: number;
}

/** Salesforce's own words can run to a page: the start says what happened. */
const short = (message: string) => (message.length > 180 ? `${message.slice(0, 180)}…` : message);
const percent = (share: number) => (share > 0 && share < 0.01 ? 'under 1%' : `${Math.round(share * 100)}%`);
const credits = (x: number) => (x > 0 && x < 1 ? 'under 1' : units(Math.round(x)));
const cardTitle = (c: Pick<Card, 'name' | 'env'>) => (c.env ? `${c.name} (${c.env.toLowerCase()})` : c.name);
/** The cards as they were last read, for when a read fails or hasn't happened yet. */
const fromHistory = (history: History): Card[] =>
  Object.entries(history)
    .filter(([, r]) => r.length)
    .map(([key, r]) => {
      const [developerName, env, model] = key.split('|');
      const { used, total } = r[r.length - 1];
      return { key, developerName, name: cardName(developerName), env, model, used, total, share: total > 0 ? used / total : null, alerts: [] };
    });

export function CreditsTab({ visible, org, tick }: { visible: boolean; org: Org; tick: number }) {
  const { t } = useUi();
  const [again, setAgain] = useState(0);
  const [prefs, savePrefs] = useRemembered<{ wallet: string; card: string }>('mdivo-sf.credits', (raw) => {
    const r = (raw ?? {}) as { wallet?: unknown; card?: unknown };
    return { wallet: typeof r.wallet === 'string' ? r.wallet : '', card: typeof r.card === 'string' ? r.card : '' };
  });
  const [pricing, setPricing] = useState(() => pricingOf(org.username));
  const sandbox = !isProd(org);
  const price = useMemo(() => prices(pricing, sandbox), [pricing, sandbox]);
  const wallet = useWallet(visible, org, prefs.wallet, tick);

  // The card everything is compared with: the chosen one, or the one that counts this kind of org.
  const env = sandbox ? 'Sandbox' : 'Production';
  const wanted = pricing.plan === 'flex' ? /flex/i : /data/i;
  const card =
    wallet.cards.find((c) => c.key === prefs.card) ??
    wallet.cards.find((c) => c.env === env && c.total > 0 && wanted.test(c.developerName) && !/storage/i.test(c.developerName)) ??
    wallet.cards.find((c) => c.total > 0) ??
    wallet.cards[0] ??
    null;
  const readings = card ? (wallet.history[card.key] ?? []) : [];
  const pace = forecast(readings).pace;

  const [got, setGot] = useState<Got | null>(null);
  const [step, setStep] = useState('');
  // A read takes a while on a big org, so it carries on when another tab is shown.
  const due = `${tick} ${again}`;
  const asked = useRef<string | null>(null);
  const run = useRef(0);
  useEffect(
    () => () => {
      run.current++;
      asked.current = null;
    },
    [],
  );
  useEffect(() => {
    if (!visible || asked.current === due) return;
    asked.current = due;
    const mine = ++run.current;
    const stopped = () => run.current !== mine;
    void readData(
      limited((path) => request(org, 'GET', path), AT_ONCE, stopped),
      async (spaces) => (await getBackend()).datacloudMaps(org.target, spaces),
      (what) => !stopped() && setStep(what),
      stopped,
    ).then((data) => {
      if (stopped()) return;
      const at = Date.now();
      // Only a whole read is worth keeping: a part that failed would look like a drop.
      const counts = data.streams && data.identity ? keepTodaysCounts(org.username, countsOf(data), at) : countsKept(org.username);
      setGot({ data, counts, at });
      setStep('');
    });
  }, [visible, org, due]);
  const uses = useMemo(() => (got ? estimate(got.data, price, got.counts, got.at) : []), [got, price]);
  const saved = useMemo(() => (got ? savings(got.data, uses, got.counts, got.at) : []), [got, uses]);

  const offCloud = got?.data.failed.find((f) => f.part === 'Data streams' && noDataCloud(f.error));
  const panel = (children: ReactNode) => <div style={{ ...sheet(t), flex: '0 0 auto', gap: 12, padding: '14px 18px 16px' }}>{children}</div>;
  const reading = (
    <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}>
      <Spinner size={12} /> {step || 'Reading…'}
    </span>
  );
  return (
    <div role="tabpanel" aria-label="Credits" style={{ flex: '1 1 auto', minHeight: 0, display: visible ? 'flex' : 'none', flexDirection: 'column' }}>
      <ScrollSheets>
        {panel(<Used org={org} wallet={wallet} card={card} onCard={(key) => savePrefs({ card: key })} onWallet={(username) => savePrefs({ wallet: username, card: '' })} />)}
        {offCloud ? (
          panel(
            <Section title="What uses it">
              <Placeholder>Data Cloud isn’t on in {org.name}, or your user can’t see it. Switch to an org with Data Cloud to see what uses the credits there.</Placeholder>
              <SecondaryButton onClick={() => setAgain((n) => n + 1)} style={{ alignSelf: 'flex-start' }}>
                Try again
              </SecondaryButton>
            </Section>,
          )
        ) : (
          <>
            {panel(got ? <Uses org={org} data={got.data} uses={uses} price={price} card={card} perDay={pace?.perDay ?? null} busy={step} onRetry={() => setAgain((n) => n + 1)} /> : <Section title="What uses it">{reading}</Section>)}
            {panel(
              <Section title="Easy savings" aside={saved.length ? `${saved.length} to look at` : undefined}>
                {!got ? (
                  reading
                ) : saved.length ? (
                  <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
                    {saved.map((s, i) => (
                      <li key={s.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', columnGap: 14, padding: '8px 0', borderTop: i ? `1px solid ${t.divider}` : 0, fontSize: 12.5, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
                        <strong style={{ fontWeight: 600 }}>{s.title}</strong>
                        <span style={{ whiteSpace: 'nowrap', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{s.credits === null ? 'Cost not known' : s.credits === 0 ? 'Costs no credits' : s.credits < 1 ? 'Under 1 credit a month' : `About ${credits(s.credits)} a month`}</span>
                        <span style={{ gridColumn: '1 / -1', color: t.text2 }}>
                          {s.text} Change it in {s.where}.
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span style={{ fontSize: 12.5, color: t.text2 }}>Nothing stands out in what could be read. That isn’t proof there’s nothing to save.</span>
                )}
                <span style={{ fontSize: 12, color: t.text2 }}>Nothing is changed from here.</span>
              </Section>,
            )}
          </>
        )}
        {panel(<Calculator uses={uses} price={price} card={card} />)}
        {panel(<PriceTable org={org} sandbox={sandbox} pricing={pricing} price={price} onChange={(next) => (keepPricing(org.username, next), setPricing(next))} />)}
      </ScrollSheets>
    </div>
  );
}

// ---------------------------------------------------------------------------
// How much is used
// ---------------------------------------------------------------------------

interface Read {
  /** The production org it's read from, and the ones it could be. */
  from: Org | null;
  choices: Org[];
  cards: Card[];
  history: History;
  /** When the cards are from, if not from now. */
  old: string | null;
  data: Wallet | null;
  error: unknown;
  loading: boolean;
  reload(): void;
  changed(): void;
}

/** Digital Wallet answers only in production, so it's read from a production org, whichever org the page works on. */
function useWallet(visible: boolean, org: Org, chosen: string, tick: number): Read {
  const { s, act } = useStore();
  const choices = s.orgs.filter(isProd);
  const from = choices.find((o) => o.username === chosen) ?? (isProd(org) ? org : null);
  const who = from?.username ?? '';
  const [got, setGot] = useState<{ key: string; who: string; data: Wallet | null; error: unknown } | null>(null);
  const [tries, setTries] = useState(0);
  const [, setVersion] = useState(0);
  const key = `${who} ${tick} ${tries}`;
  const due = visible && !!from && got?.key !== key;
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!due || !from) return;
    let stop = false;
    setLoading(true);
    act
      .tool(from, cmd.orgWallet(from.target), (b, target) => b.orgWallet(target))
      .then((r) => {
        const data = normalizeWallet(r.result);
        if (data.available) keepReading(who, data.cards, Date.now());
        if (!stop) setGot({ key, who, data, error: null });
      })
      .catch((error) => !stop && setGot({ key, who, data: null, error }))
      .finally(() => !stop && setLoading(false));
    return () => {
      stop = true;
      setLoading(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due, key]);
  const mine = got?.who === who ? got : null;
  const history = who ? walletOf(who).history : {};
  const live = mine?.data?.available ? byCard(mine.data.cards) : [];
  const saved = fromHistory(history);
  const last = Object.values(history)
    .map((r) => r[r.length - 1]?.day ?? '')
    .sort()
    .pop();
  return {
    from,
    choices,
    cards: live.length ? live : saved,
    history,
    old: !live.length && last ? last : null,
    data: mine?.data ?? null,
    error: mine?.error ?? null,
    loading,
    reload: () => setTries((n) => n + 1),
    changed: () => setVersion((n) => n + 1),
  };
}

function Used({ org, wallet, card, onCard, onWallet }: { org: Org; wallet: Read; card: Card | null; onCard: (key: string) => void; onWallet: (username: string) => void }) {
  const { t, tone } = useUi();
  const table = useTableExport(() => {});
  const { from, choices, cards, history } = wallet;
  const kept = from ? walletOf(from.username) : null;
  const keep = (patch: Parameters<typeof keepWallet>[1]) => from && (keepWallet(from.username, patch), wallet.changed());
  const readings = card ? (history[card.key] ?? []) : [];
  const last: Reading | null = readings[readings.length - 1] ?? null;
  const f = forecast(readings);
  const words = last && kept ? paceWords(f, last, kept.end) : null;
  const name = (key: string) => {
    const c = cards.find((x) => x.key === key);
    return c ? c.name : cardName(key.split('|')[0]);
  };
  return (
    <Section title="How much is used">
      {!choices.length ? (
        <Placeholder>Salesforce gives the Digital Wallet to production orgs only, and none is connected. Add your production org under Connections to see what’s used. The rest of this tab works on {org.name}.</Placeholder>
      ) : (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}>
          <span>Wallet read from</span>
          <Select plain label="Production org to read the wallet from" value={from?.username ?? ''} options={[...(from ? [] : [{ value: '', label: 'Choose a production org' }]), ...choices.map((o) => ({ value: o.username, label: o.name }))]} onChange={onWallet} width={240} />
          {wallet.loading && <Spinner size={12} />}
          {!from && <span>Salesforce gives it to production orgs only. The rest of this tab stays on {org.name}.</span>}
        </div>
      )}
      {from && wallet.error !== null && <RunError error={wallet.error} org={from} onRetry={wallet.reload} />}
      {from && wallet.data && (!wallet.data.available || !wallet.data.cards.length) && (
        <div style={{ fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>
          {wallet.data.available ? 'No consumption cards in this org yet.' : `The Digital Wallet isn’t available to your user in ${from.name}.`}
          {!wallet.data.available && wallet.data.message && <span style={{ display: 'block', fontFamily: t.mono, fontSize: 11.5, overflowWrap: 'anywhere' }}>Salesforce said: {wallet.data.message}</span>}
        </div>
      )}
      {from && !cards.length && wallet.loading && <Placeholder>Reading the Digital Wallet of {from.name}…</Placeholder>}
      {wallet.old && <span style={{ fontSize: 12, color: tone('amber')[1] }}>These are the readings kept on this Mac, last on {longDay(wallet.old)}.</span>}
      {cards.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 8 }}>
          {cards.map((c) => (
            <button key={c.key} type="button" aria-pressed={c.key === card?.key} onClick={() => onCard(c.key)} style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5, padding: '10px 12px', textAlign: 'left', border: `1px solid ${c.key === card?.key ? t.accent : t.divider}`, borderRadius: t.cardRadius, background: 'transparent', color: t.text }}>
              <span title={cardTitle(c)} style={{ fontSize: 12, color: t.text2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cardTitle(c)}</span>
              <span style={{ fontSize: 19, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                {units(c.used)} <span style={{ fontSize: 12.5, fontWeight: 400, color: t.text2 }}>{c.total > 0 ? `of ${units(c.total)} used` : 'used, no fixed entitlement'}</span>
              </span>
              {c.share !== null && (
                <>
                  <Meter value={c.share} tone={usageTone(c.share)} height={6} label={`${c.name} used`} />
                  <span style={{ fontSize: 12, color: t.text2 }}>
                    {percent(c.share)} used · {units(Math.max(0, c.total - c.used))} left
                  </span>
                </>
              )}
            </button>
          ))}
        </div>
      )}
      {card && last && kept && words && (
        <>
          <div style={{ fontSize: 13, lineHeight: 1.5 }}>
            <strong style={{ fontWeight: 600 }}>{cardTitle(card)}.</strong> {words.pace} {words.verdict && <span style={{ color: words.short ? tone('red')[1] : undefined, fontWeight: words.short ? 600 : 400 }}>{words.verdict}</span>}
          </div>
          {readings.length > 1 && <Line readings={readings} runsOut={f.pace?.runsOut ?? null} perDay={f.pace?.perDay ?? 0} end={kept.end} />}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 12.5 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: t.text2 }}>
              Contract ends
              <input type="date" value={kept.end} onChange={(e) => keep({ end: e.target.value })} style={{ ...fieldStyle(t), width: 150 }} />
            </label>
            <ToolButton Icon={Download} onClick={() => void table.save('excel', 'Data Cloud credits', EXPORT_COLUMNS, exportRows(history, name))}>
              Save readings as Excel
            </ToolButton>
          </div>
        </>
      )}
      {from && kept && (cards.length > 0 || kept.watch) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 12.5, color: t.text2 }}>
          <Switch on={kept.watch} onClick={() => keep({ watch: !kept.watch, checked: '' })} title="Read it once a day while OreiOne is open" hint="A note in the bell when the share below is passed, or when it would run out before the contract ends." />
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            Tell me from
            <Select plain label="Share used worth a note" value={String(kept.at)} options={SHARES.map((x) => ({ value: String(x), label: `${x * 100}% used` }))} onChange={(v) => keep({ at: Number(v) })} />
          </label>
        </div>
      )}
      {readings.length > 0 && (
        <details style={{ fontSize: 12.5, color: t.text2 }}>
          <summary>
            {readings.length} {readings.length === 1 ? 'reading' : 'readings'} of this card, one a day
          </summary>
          <Grid head={['Day', 'Used', 'Entitlement']} right={[1, 2]} rows={[...readings].reverse().slice(0, 31).map((r) => ({ key: r.day, cells: [r.day, r.used.toLocaleString(), r.total ? r.total.toLocaleString() : '–'] }))} />
        </details>
      )}
    </Section>
  );
}

/** Used over time, the pace carried on as dashes, and the entitlement as a line to reach. */
function Line({ readings, runsOut, perDay, end }: { readings: readonly Reading[]; runsOut: string | null; perDay: number; end: string }) {
  const { t } = useUi();
  const [at, setAt] = useState<number | null>(null);
  const first = readings[0];
  const last = readings[readings.length - 1];
  const span = Math.max(1, days(first.day, last.day));
  // Ahead as far as the run-out or the contract's end, whichever comes first, and no further than twice what's known.
  const ahead = [runsOut, end].filter((d): d is string => !!d && d > last.day).sort()[0];
  const until = ahead && perDay > 0 ? addDays(last.day, Math.min(days(last.day, ahead), Math.max(60, span * 2))) : last.day;
  const width = Math.max(1, days(first.day, until));
  const top = Math.max(last.total, last.used + perDay * days(last.day, until), ...readings.map((r) => r.used)) * 1.06 || 1;
  const x = (day: string) => (days(first.day, day) / width) * 100;
  const y = (v: number) => 100 - (v / top) * 100;
  const shown = at === null ? last : readings[at];
  const stroke = { fill: 'none', vectorEffect: 'non-scaling-stroke' as const };
  return (
    <figure style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
      <figcaption style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 12, color: t.text2 }}>
        <span style={{ color: t.text, fontVariantNumeric: 'tabular-nums' }}>
          {longDay(shown.day)}: {units(shown.used)} used
        </span>
        <span style={{ flex: 1 }} />
        <span>
          <i style={{ display: 'inline-block', width: 14, marginRight: 4, verticalAlign: 'middle', borderTop: `2px solid ${t.accent}` }} />
          Used
        </span>
        {until !== last.day && (
          <span>
            <i style={{ display: 'inline-block', width: 14, marginRight: 4, verticalAlign: 'middle', borderTop: `2px dashed ${t.accent}` }} />
            At this pace
          </span>
        )}
        {last.total > 0 && (
          <span>
            <i style={{ display: 'inline-block', width: 14, marginRight: 4, verticalAlign: 'middle', borderTop: `1px solid ${t.text2}` }} />
            Entitlement, {units(last.total)}
          </span>
        )}
      </figcaption>
      <div
        style={{ position: 'relative', height: 140, borderBottom: `1px solid ${t.divider}`, margin: '0 4px' }}
        onMouseLeave={() => setAt(null)}
        onMouseMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const share = ((e.clientX - box.left) / box.width) * 100;
          setAt(readings.reduce((best, r, i) => (Math.abs(x(r.day) - share) < Math.abs(x(readings[best].day) - share) ? i : best), 0));
        }}
      >
        <svg role="img" aria-label={`Used went from ${units(first.used)} on ${longDay(first.day)} to ${units(last.used)} on ${longDay(last.day)}`} width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" style={{ display: 'block', overflow: 'visible' }}>
          {last.total > 0 && <line x1="0" x2="100" y1={y(last.total)} y2={y(last.total)} stroke={t.text2} strokeWidth="1" {...stroke} />}
          <polyline points={readings.map((r) => `${x(r.day)},${y(r.used)}`).join(' ')} stroke={t.accent} strokeWidth="2" strokeLinejoin="round" {...stroke} />
          {until !== last.day && <line x1={x(last.day)} y1={y(last.used)} x2={x(until)} y2={y(last.used + perDay * days(last.day, until))} stroke={t.accent} strokeWidth="2" strokeDasharray="5 4" {...stroke} />}
        </svg>
        <span aria-hidden style={{ position: 'absolute', left: `${x(shown.day)}%`, top: `${y(shown.used)}%`, width: 8, height: 8, margin: -4, borderRadius: '50%', background: t.accent }} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: t.text2 }}>
        <span>{longDay(first.day)}</span>
        <span>{longDay(until)}</span>
      </div>
    </figure>
  );
}

// ---------------------------------------------------------------------------
// What uses it
// ---------------------------------------------------------------------------

function Uses({ org, data, uses, price, card, perDay, busy, onRetry }: { org: Org; data: Data; uses: Use[]; price: Prices; card: Card | null; perDay: number | null; busy: string; onRetry: () => void }) {
  const { t, tone } = useUi();
  const [all, setAll] = useState(false);
  const sum = totals(uses, price);
  const flat = sum.main + sum.apart;
  const share = (x: number) => (flat ? percent(x / flat) : '0%');
  const explained = perDay && perDay > 0 ? sum.main / 30 / perDay : null;
  const other = card && card.env && card.env !== (isProd(org) ? 'Production' : 'Sandbox');
  const nothing = !data.streams && !data.transforms && !data.insights && !data.identity && !data.segments;
  if (nothing)
    return (
      <Section title="What uses it">
        <RunError error={data.failed[0]?.error} org={org} onRetry={onRetry} />
      </Section>
    );
  return (
    <Section title="What uses it" aside={`Estimate for ${org.name}`}>
      {busy && (
        <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}>
          <Spinner size={12} /> {busy}
        </span>
      )}
      <div style={{ fontSize: 13, lineHeight: 1.5 }}>
        <strong style={{ fontWeight: 600 }}>{sum.main > 0 && sum.main < 1 ? 'Under 1 credit' : `About ${credits(sum.main)} credits`} a month</strong> for what can be estimated
        {sum.apart > 0 && `, and ${credits(sum.apart)} more on the Segments and Activations card`}
        {sum.unknown > 0 && `. ${sum.unknown} ${sum.unknown === 1 ? 'thing isn’t' : 'things aren’t'} estimated`}.
        {explained !== null && card && (
          <span style={{ display: 'block', color: explained > 1.2 ? tone('amber')[1] : undefined }}>
            {explained > 1.2
              ? `That’s ${explained.toFixed(1)} times what ${cardTitle(card)} shows being used, so some rows or prices here are higher than the real ones.`
              : explained > 0.9
                ? `That’s about what ${cardTitle(card)} shows being used, ${units(Math.round(perDay!))} a day.`
                : `That explains about ${percent(explained)} of the ${units(Math.round(perDay!))} a day used on ${cardTitle(card)}.`}
            {other && ` That card doesn’t count this kind of org: choose the ${isProd(org) ? 'production' : 'sandbox'} card above.`}
          </span>
        )}
        <span style={{ display: 'block', fontSize: 12, color: t.text2 }}>
          Worked out from rows and schedules, not measured: rows × 30 days × the price per million below. The wallet also counts every other org on the contract{isProd(org) ? '' : ' (all sandboxes together)'}, queries, data actions, real-time and unstructured data, none of which is here.
        </span>
      </div>
      {data.failed.map((f) => (
        <ErrorAlert key={f.part}>
          {f.part}: couldn’t be read. {short((f.error as { message?: string }).message ?? String(f.error))}
        </ErrorAlert>
      ))}
      {uses.length ? (
        <>
          <Grid
            head={['What, and which numbers', 'Rows a day', 'Runs', 'Credits a month']}
            right={[1, 3]}
            rows={(all ? uses : uses.slice(0, FIRST)).map((u) => ({
              key: u.key,
              cells: [
                <span key="n" style={{ display: 'block', minWidth: 150, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                  <strong style={{ fontWeight: 600 }}>{u.name}</strong> <span style={{ color: t.text2 }}>· {u.kind}</span>
                  <span style={{ display: 'block', fontSize: 11.5, color: t.text2 }}>{u.basis}</span>
                </span>,
                u.rowsPerDay === null ? '–' : units(Math.round(u.rowsPerDay)),
                <span key="s" style={{ display: 'block', minWidth: 70, whiteSpace: 'normal' }}>{u.schedule}</span>,
                u.credits === null ? (
                  <span key="c" style={{ color: t.text2 }}>{u.byHand ? 'On demand' : 'Not known'}</span>
                ) : price[u.rate].value === 0 ? (
                  <span key="c" style={{ color: t.text2 }}>Free</span>
                ) : (
                  <span key="c">
                    {credits(u.credits)}
                    <span style={{ display: 'block', fontSize: 11.5, color: t.text2 }}>{share(u.credits)} of total</span>
                  </span>
                ),
              ],
            }))}
          />
          {uses.length > FIRST && <Link onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${uses.length}`}</Link>}
        </>
      ) : (
        <span style={{ fontSize: 12.5, color: t.text2 }}>{data.failed.length ? 'Nothing to show from what could be read.' : 'No data streams, transforms, insights, rulesets or segments are listed.'}</span>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------
// What will it cost?
// ---------------------------------------------------------------------------

function Calculator({ uses, price, card }: { uses: Use[]; price: Prices; card: Card | null }) {
  const { t, tone } = useUi();
  const [key, setKey] = useState<RateKey>('batchTransform');
  const [rows, setRows] = useState('1000000');
  const [every, setEvery] = useState<Every>('day');
  const [from, setFrom] = useState('');
  const arrives = ARRIVES.includes(key);
  const count = Math.max(0, Number(rows) || 0);
  const month = planCost(key, count, every, price);
  const once = !arrives && every === 'once';
  const apart = price[key].apart;
  const left = card && card.total > 0 ? Math.max(0, card.total - card.used) : null;
  const fill = uses.filter((u) => (ARRIVES.includes(u.rate) ? u.rowsPerDay : u.perRun) !== null);
  return (
    <Section title="What will it cost?">
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
        <Select plain label="What" value={key} options={RATES.map((r) => ({ value: r.key, label: r.label }))} onChange={(v) => (setKey(v), setFrom(''))} width={280} />
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: t.text2 }}>
          <input type="number" min={0} value={rows} onChange={(e) => (setRows(e.target.value), setFrom(''))} aria-label={arrives ? 'Rows a day' : 'Rows each time'} style={{ ...fieldStyle(t), width: 130 }} />
          {arrives ? 'rows a day' : 'rows each time'}
        </label>
        {!arrives && <Select plain label="How often" value={every} options={EVERY.map((e) => ({ value: e.value, label: e.label }))} onChange={setEvery} />}
        {fill.length > 0 && (
          <Select
            plain
            label="Fill the rows from something in this org"
            value={from}
            options={[{ value: '', label: 'Fill rows from…' }, ...fill.map((u) => ({ value: u.key, label: `${u.name} (${u.kind.toLowerCase()})` }))]}
            onChange={(v) => {
              const u = fill.find((x) => x.key === v);
              setFrom(v);
              if (!u) return;
              setKey(u.rate);
              setRows(String(Math.round(ARRIVES.includes(u.rate) ? u.rowsPerDay! : u.perRun!)));
              // Its own schedule, when it's one of the choices.
              const times = u.rowsPerDay && u.perRun ? (u.rowsPerDay / u.perRun) * 30 : null;
              const own = EVERY.find((e) => times !== null && Math.abs(e.times - times) < e.times / 100);
              if (u.rate === 'unification') setEvery('once');
              else if (own) setEvery(own.value);
            }}
            width={220}
          />
        )}
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.5 }} aria-live="polite">
        <strong style={{ fontSize: 19, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{price[key].value === 0 ? 'Free' : `${month > 0 && month < 1 ? 'Under 1' : Math.round(month).toLocaleString()} credits`}</strong>
        {price[key].value > 0 && <span style={{ color: t.text2 }}> {once ? 'once' : 'a month'}</span>}
        {price[key].value > 0 && apart && <span style={{ display: 'block', color: t.text2 }}>Paid from the Segments and Activations card, not from Data Cloud credits.</span>}
        {price[key].value > 0 && !apart && left !== null && card && (
          <span style={{ display: 'block', color: month > left ? tone('red')[1] : t.text2 }}>
            {left ? `${month / left < 0.01 ? 'Under 1%' : percent(month / left)} of the ${units(left)} left on ${cardTitle(card)}${once ? '' : ', each month'}.` : `Nothing is left on ${cardTitle(card)}.`}
          </span>
        )}
        <span style={{ display: 'block', fontSize: 12, color: t.text2 }}>
          {count.toLocaleString()} rows{arrives ? ' a day × 30' : once ? '' : ` × ${EVERY.find((e) => e.value === every)!.times} a month`} at {price[key].value.toLocaleString()} credits a million. {TRAPS[key]}
        </span>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------

function PriceTable({ org, sandbox, pricing, price, onChange }: { org: Org; sandbox: boolean; pricing: Pricing; price: Prices; onChange: (p: Pricing) => void }) {
  const { t } = useUi();
  const changed = Object.keys(pricing.changed).length;
  const set = (key: RateKey, text: string) => {
    const { [key]: _, ...rest } = pricing.changed;
    const value = Number(text);
    onChange({ ...pricing, changed: text.trim() === '' || !Number.isFinite(value) || value < 0 || value === price[key].list ? rest : { ...rest, [key]: value } });
  };
  return (
    <Section title="Prices" aside="Credits for a million rows">
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 12.5, color: t.text2 }}>
        <span>Your contract counts in</span>
        <Select plain label="How the contract counts" value={pricing.plan} options={(Object.keys(PLANS) as Plan[]).map((p) => ({ value: p, label: PLANS[p].label }))} onChange={(plan) => onChange({ plan, changed: {} })} />
        <span>
          {sandbox ? 'Sandbox' : 'Production'} prices, for {org.name}.
        </span>
        {changed > 0 && (
          <Link onClick={() => onChange({ ...pricing, changed: {} })}>
            Back to the published prices ({changed} changed)
          </Link>
        )}
      </div>
      <details style={{ fontSize: 12.5 }}>
        <summary style={{ color: t.text2 }}>See or change the prices</summary>
        <Grid
          head={['What', 'Price', 'Published']}
          right={[2]}
          rows={RATES.map((r) => ({
            key: r.key,
            cells: [
              <span key="n" style={{ whiteSpace: 'normal' }}>{r.label}</span>,
              // Kept as typed until the field is left, so a half-typed number isn't thrown away.
              <input key={`${pricing.plan} ${price[r.key].value}`} type="number" min={0} step="any" defaultValue={price[r.key].value} aria-label={`Price of ${r.label}`} onBlur={(e) => set(r.key, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && set(r.key, e.currentTarget.value)} style={{ ...fieldStyle(t), width: 110, fontWeight: r.key in pricing.changed ? 600 : 400 }} />,
              price[r.key].list.toLocaleString(),
            ],
          }))}
        />
      </details>
      <span style={{ fontSize: 12, lineHeight: 1.5, color: t.text2, userSelect: 'text', WebkitUserSelect: 'text', overflowWrap: 'anywhere' }}>
        Published prices are from Salesforce’s {PLANS[pricing.plan].sources.map((s) => `${s.what} (${s.date}): ${s.url}`).join(' and its ')}. Your contract can say otherwise: type your own over them.
        {pricing.plan === 'flex' && ' Flex Credits get cheaper past 300,000 a month of one type; this uses the first price.'}
      </span>
    </Section>
  );
}
