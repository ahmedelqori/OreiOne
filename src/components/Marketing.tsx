// Contacts & Data: Marketing Cloud Engagement's contacts, journeys, automations and data
// extensions, and what the whole setup does together (MarketingData.tsx). It has its own sign-in,
// so it doesn't use the active org. Only the Change safely and What changed tabs change something,
// after the person allowed that for the account here and said yes to each change.

import { FileDown, RefreshCw, UserRound } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { EVENT_COLUMNS, eventCells, readContact, type McAccount } from '../lib/marketing';
import { plural } from '../lib/orgs';
import { refreshProps } from '../lib/refresh';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Labeled, Note } from './DataIO';
import { AutomationsTab } from './MarketingAutomations';
import { ExtensionsTab } from './MarketingExtensions';
import { GuideButton, MarketingGuide } from './MarketingGuide';
import { AllowChanges } from './MarketingChange';
import { DATA_TABS, DataTabs } from './MarketingData';
import { JourneysTab } from './MarketingJourneys';
import { Answer, Events, Failed, Title, useAsk } from './MarketingParts';
import { ErrorAlert, MenuButton, PageShell, PickHint, Placeholder, saveItems, SHEETS, useRemembered, useTableExport } from './Page';
import { Select, Tabs } from './Panels';
import { fieldStyle, IconButton, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

const TABS = [
  { key: 'contact', label: 'Contact' },
  { key: 'journeys', label: 'Journeys' },
  { key: 'automations', label: 'Automations' },
  { key: 'extensions', label: 'Data extensions' },
  ...DATA_TABS,
] as const;
type Tab = (typeof TABS)[number]['key'];

export function MarketingView({ visible }: { visible: boolean }) {
  const { act } = useStore();
  const { t, mac } = useUi();
  const [prefs, savePrefs] = useRemembered<{ account: string; tab: Tab }>('mdivo-sf.marketing', (raw) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    return { account: typeof r.account === 'string' ? r.account : '', tab: TABS.find((x) => x.key === r.tab)?.key ?? 'contact' };
  });
  const [changed, setChanged] = useState(0);
  const [adding, setAdding] = useState(false);
  const [guide, setGuide] = useState(false);
  const [allowing, setAllowing] = useState(false);
  const [tick, setTick] = useState(0);
  const [asked, setAsked] = useState({ key: '', seq: 0 });
  const accounts = useAsk(visible, changed, (b) => b.marketingAccounts());
  const all = accounts.data;
  const account = all?.find((a) => a.name === prefs.account) ?? all?.[0] ?? null;
  const reread = () => setChanged((n) => n + 1);

  if (!account || adding)
    return (
      <PageShell visible={visible} title="Contacts & Data" bare>
        <div style={SHEETS}>
          <div style={{ ...sheet(t), flex: 1, overflowY: 'auto', padding: '16px 18px 20px' }}>
            {accounts.error !== null && !all ? (
              <Failed error={accounts.error} onRetry={accounts.again} />
            ) : !all ? (
              <Spinner size={14} />
            ) : (
              <SignInForm
                accounts={all}
                onCancel={account ? () => setAdding(false) : undefined}
                onDone={(name, unread) => {
                  savePrefs({ account: name });
                  setAdding(false);
                  reread();
                  if (unread.length) act.toast(`Signed in, but this package may not read ${unread.join(' or ')}. Tick Read for that in its API Integration.`, 'error');
                  else act.toast(`Signed in to ${name}`);
                }}
              />
            )}
          </div>
        </div>
      </PageShell>
    );

  const { tab } = prefs;
  const signOut = async () => {
    try {
      await (await getBackend()).marketingSignOut(account.name);
      act.toast(`Signed out of ${account.name}`);
    } catch (e) {
      act.toast(errorText(e), 'error');
    }
    reread();
  };
  const forbid = async () => {
    try {
      await (await getBackend()).marketingAllowChanges(account.name, false, '');
      act.toast(`OreiOne can’t change anything in ${account.name} now`);
    } catch (e) {
      act.toast(errorText(e), 'error');
    }
    reread();
  };
  const panel = (key: Tab, label: string, body: ReactNode) => (
    <div role="tabpanel" aria-label={label} style={{ flex: '1 1 auto', minHeight: 0, display: tab === key ? 'flex' : 'none' }}>{body}</div>
  );
  const on = (key: Tab) => visible && tab === key;
  return (
    <PageShell
      visible={visible}
      title="Contacts & Data"
      sub={<span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{account.name}{account.mid ? ` · MID ${account.mid}` : ''}{account.changes && ' · changes allowed'}</span>}
      bare
      right={
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <Tabs items={[...TABS]} value={tab} onChange={(next) => savePrefs({ tab: next })} label="Contacts & Data" />
          <MenuButton
            Icon={UserRound}
            iconOnly
            label="Business units"
            items={[
              ...all!.filter((a) => a.name !== account.name).map((a) => ({ label: `Switch to ${a.name}`, onPick: () => savePrefs({ account: a.name }) })),
              { label: 'Add a business unit…', onPick: () => setAdding(true) },
              { label: 'How to create the access…', onPick: () => setGuide(true) },
              account.changes ? { label: `Don’t allow changes in ${account.name}`, onPick: () => void forbid() } : { label: `Allow changes in ${account.name}…`, onPick: () => setAllowing(true) },
              { label: `Sign out of ${account.name}`, onPick: () => void signOut(), danger: true },
            ]}
          />
          <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Refresh this tab' })} onClick={() => setTick((n) => n + 1)} style={{ width: 28, height: 28, border: t.btnBorder, background: t.btnBg }}>
            <RefreshCw size={15} strokeWidth={2} />
          </IconButton>
        </div>
      }
    >
      {guide && <MarketingGuide onClose={() => setGuide(false)} />}
      {/* The key starts over for another business unit, so nothing of the last one stays on screen. */}
      <div key={`${account.name} ${account.mid} ${account.subdomain}`} style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {panel('contact', 'Contact', <ContactTab account={account.name} visible={on('contact')} tick={tick} asked={asked} />)}
        {panel('journeys', 'Journeys', <JourneysTab account={account.name} visible={on('journeys')} tick={tick} onContact={(key) => { setAsked((a) => ({ key, seq: a.seq + 1 })); savePrefs({ tab: 'contact' }); }} />)}
        {panel('automations', 'Automations', <AutomationsTab account={account.name} visible={on('automations')} tick={tick} />)}
        {panel('extensions', 'Data extensions', <ExtensionsTab account={account.name} visible={on('extensions')} tick={tick} />)}
        <DataTabs account={account} all={all!} visible={visible} tab={tab} tick={tick} onAccounts={reread} />
      </div>
      {allowing && <AllowChanges account={account} onClose={() => setAllowing(false)} onDone={() => { setAllowing(false); reread(); }} />}
    </PageShell>
  );
}

// ---------------------------------------------------------------------------
// Signing in
// ---------------------------------------------------------------------------

function SignInForm({ accounts, onDone, onCancel }: { accounts: McAccount[]; onDone: (name: string, unread: string[]) => void; onCancel?: () => void }) {
  const { t } = useUi();
  const [form, setForm] = useState({ name: '', subdomain: '', id: '', secret: '', mid: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const input = (key: keyof typeof form, more: { type?: string; placeholder?: string } = {}) => <input {...more} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} style={{ ...fieldStyle(t), width: '100%' }} />;
  const name = form.name.trim();
  const same = accounts.some((a) => a.name === name);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          onDone(name, await (await getBackend()).marketingSignIn(form));
        } catch (x) {
          setError(x);
          setBusy(false);
        }
      }}
      style={{ maxWidth: 560, display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <div>
        <h2 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 600 }}>{accounts.length ? 'Add a business unit' : 'Sign in to Marketing Cloud'}</h2>
        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: t.text2 }}>For Marketing Cloud Engagement, with Journey Builder and Automation Studio. It has a sign-in of its own, made once by an admin. OreiOne only reads, until you let it change things.</p>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <GuideButton />
        <Hint>Step by step, with the boxes to tick and a message for your admin.</Hint>
      </div>
      <Labeled label="A name for it">{input('name', { placeholder: 'Like Retail France' })}</Labeled>
      {same && <Hint tone="amber">You already have {name}. This replaces its sign-in.</Hint>}
      <Labeled label="Authentication Base URI, or only the subdomain">{input('subdomain', { placeholder: 'https://mc….auth.marketingcloudapis.com' })}</Labeled>
      <Labeled label="Client ID">{input('id')}</Labeled>
      <Labeled label="Client secret">{input('secret', { type: 'password' })}</Labeled>
      <Labeled label="Business unit’s MID, if it isn’t the one the package was made in">{input('mid', { placeholder: 'A number, in Setup under Business Units' })}</Labeled>
      <Hint>The secret is kept in your Mac’s Keychain and is only sent to Marketing Cloud.</Hint>
      {error !== null && <ErrorAlert>{errorText(error)}</ErrorAlert>}
      <div style={{ display: 'flex', gap: 8 }}>
        <PrimaryButton type="submit" disabled={busy || !name || !form.subdomain.trim() || !form.id.trim() || !form.secret.trim()}>{busy && <Spinner size={12} color="currentColor" />} Sign in</PrimaryButton>
        {onCancel && <SecondaryButton type="button" onClick={onCancel}>Cancel</SecondaryButton>}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// One contact
// ---------------------------------------------------------------------------

function ContactTab({ account, visible, tick, asked }: { account: string; visible: boolean; tick: number; asked: { key: string; seq: number } }) {
  const { t } = useUi();
  const [text, setText] = useState('');
  const [looked, setLooked] = useState({ key: '', seq: 0 });
  const look = (key: string) => key.trim() && setLooked((l) => ({ key: key.trim(), seq: l.seq + 1 }));
  useEffect(() => {
    if (!asked.key) return;
    setText(asked.key);
    look(asked.key);
  }, [asked]);
  return (
    <div style={{ ...SHEETS, flexDirection: 'column' }}>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          look(text);
        }}
        style={{ ...sheet(t), flex: '0 0 auto', flexDirection: 'row', alignItems: 'center', gap: 8, padding: 14 }}
      >
        <input aria-label="Contact key" value={text} onChange={(e) => setText(e.target.value)} placeholder="A contact key" spellCheck={false} autoCapitalize="off" autoCorrect="off" style={{ ...fieldStyle(t), flex: 1, minWidth: 0, height: 32, fontSize: 14 }} />
        <PrimaryButton type="submit" disabled={!text.trim()} style={{ height: 32 }}>Look up</PrimaryButton>
      </form>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        {looked.key ? <History key={looked.key} account={account} contact={looked.key} visible={visible} tick={`${tick} ${looked.seq}`} /> : <PickHint title="What happened to this contact?">Type a contact key to see each journey step they went through, and the whole error where one failed. The key has to be exact, with its capital letters.</PickHint>}
      </div>
    </div>
  );
}

function History({ account, contact, visible, tick }: { account: string; contact: string; visible: boolean; tick: string }) {
  const { save } = useTableExport(() => {});
  const [journey, setJourney] = useState('');
  const [bad, setBad] = useState(false);
  const got = useAsk(visible, tick, async (b) => {
    const r = await b.marketingContact(account, contact);
    return { events: readContact(r.items), more: r.more };
  });
  const events = got.data?.events ?? [];
  const journeys = [...new Set(events.map((e) => e.journey))].sort((a, b) => a.localeCompare(b));
  const inJourney = events.filter((e) => !journeys.includes(journey) || e.journey === journey);
  const problems = inJourney.filter((e) => e.outcome === 'failed').length;
  const shown = bad ? inJourney.filter((e) => e.outcome === 'failed') : inJourney;
  return (
    <>
      <Title
        sub={got.data && `${plural(inJourney.length, 'step', 'steps')}, ${problems ? plural(problems, 'problem', 'problems') : 'no problems'}`}
        aside={
          events.length > 0 && (
            <>
              <Select label="Journey" value={journeys.includes(journey) ? journey : ''} onChange={setJourney} width={170} options={[{ value: '', label: 'All journeys' }, ...journeys.map((j) => ({ value: j, label: j }))]} />
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                <input type="checkbox" checked={bad} onChange={(e) => setBad(e.target.checked)} style={{ margin: 0 }} /> Only problems
              </label>
              <MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, 'Contact history', EVENT_COLUMNS, eventCells(shown))).map((m) => ({ ...m, disabled: !shown.length }))} />
            </>
          )
        }
      >
        {contact}
      </Title>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, padding: '8px 18px 16px' }}>
        <Answer of={got}>
          {(data) => (
            <>
              {data.more && <Note tone="amber">Marketing Cloud has more than OreiOne reads for one contact, so some steps are missing here.</Note>}
              {shown.length ? <Events events={shown} /> : <Placeholder>{events.length ? 'No problems in these steps.' : 'Marketing Cloud has no journey steps for this key in the last 30 days. Check the key, and that it’s the right business unit.'}</Placeholder>}
            </>
          )}
        </Answer>
        <Hint>Marketing Cloud keeps 30 days of journey history, so what happened before isn’t here. Neither are messages sent outside journeys.</Hint>
      </div>
    </>
  );
}
