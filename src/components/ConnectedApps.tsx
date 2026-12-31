// The Connected Apps page: the apps that can get into the active org, who signed in
// with each and who may, and taking either back (src/lib/connected-apps.ts).

import { Download, ExternalLink, RefreshCw, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { ACCESS, APPS, lastUse, look, readApps, SIGN_INS, SIGN_INS_MAX, unused, UNUSED_DAYS, type App, type Holder, type SignIn } from '../lib/connected-apps';
import { each, queryAll, read as readAnswer } from '../lib/direct';
import { HOLDERS } from '../lib/fields';
import { quoted, str, type Row } from '../lib/loyalty';
import { plural } from '../lib/orgs';
import { toCsv } from '../lib/soql';
import { errorText, type Org } from '../lib/types';
import { day, when } from '../lib/users';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Hint, Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { cancelled, useSend } from './Direct';
import { Loading } from './OrgInfoParts';
import { NoConnection, PageShell, PickHint, Placeholder, RunError, SHEETS, ToolButton } from './Page';
import { SearchField, Section, Select } from './Panels';
import { useRoomFor } from './RecordViewer';
import { cut } from './TaskParts';
import { IconButton, PrimaryButton, SecondaryButton, sheet, Switch } from './ui';

type Show = 'all' | 'look' | 'unused' | 'open' | 'outside';
type Ask = { what: 'revoke'; list: SignIn[] } | { what: 'remove'; app: App; holder: Holder };
interface Giver {
  id: string;
  name: string;
  profile: boolean;
}
interface Work {
  done: number;
  total: number;
  running: boolean;
  failed: { name: string; why: string }[];
}
const small = { height: 28, fontSize: 12.5 } as const;

export function ConnectedAppsView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Connected Apps" org={null}>
        <NoConnection what="see what's connected to it" />
      </PageShell>
    );
  return <Apps key={active.username} visible={visible} org={active} />;
}

function Apps({ visible, org }: { visible: boolean; org: Org }) {
  const { act } = useStore();
  const { t, tone } = useUi();
  const [apps, setApps] = useState<App[] | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<Show>('all');
  const [picked, setPicked] = useState('');
  const [ask, setAsk] = useState<Ask | null>(null);
  const [work, setWork] = useState<Work | null>(null);
  const [saving, setSaving] = useState(false);
  const stop = useRef(false);
  const reading = useRef(0);
  const [send, dialog, confirm] = useSend(org, 'This changes which outside systems and people can get into the org.');
  const now = Date.now();

  const read = async (): Promise<App[] | null> => {
    const my = ++reading.current;
    setError(null);
    const unread: string[] = [];
    let first: unknown = null;
    const part = (what: string, soql: string) => queryAll(org, soql).catch((e): Row[] => {
      first ??= e;
      unread.push(`${what}: ${errorText(e)}`);
      return [];
    });
    const [a, b, c] = await Promise.all([part('The list of apps couldn’t be read', APPS), part('The sign-ins couldn’t be read', SIGN_INS), part('Who’s approved couldn’t be read', ACCESS)]);
    if (my !== reading.current) return null;
    if (unread.length === 3) {
      setError(first);
      return null;
    }
    const next = readApps(a, b, c);
    setMissing(unread);
    setApps(next);
    return next;
  };
  useEffect(() => {
    void read();
    return () => {
      stop.current = true;
      reading.current++;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Revokes each sign-in, then reads the org again to see that they're gone. */
  const revoke = async (list: SignIn[]) => {
    stop.current = false;
    const failed: Work['failed'] = [];
    const sent: SignIn[] = [];
    let done = 0;
    const say = (running: boolean) => setWork({ done, total: list.length, running, failed: [...failed] });
    say(true);
    await each(list, 3, async (x) => {
      try {
        const rows = await queryAll(org, `SELECT Id, DeleteToken FROM OauthToken WHERE UserId = '${quoted(x.userId)}' AND AppName = '${quoted(x.app)}'`);
        const key = str(rows.find((r) => str(r, 'Id') === x.id), 'DeleteToken');
        if (!key) throw { kind: 'command', name: null, message: 'Salesforce didn’t give what’s needed to revoke it. Revoke it in Setup, on the person’s page.' };
        const b = await getBackend();
        const r = await confirm((confirmed) => b.apiSend(org.target, { method: 'POST', path: '/services/oauth2/revoke', headers: [['Content-Type', 'application/x-www-form-urlencoded']], body: `token=${encodeURIComponent(key)}`, confirmed }));
        // What it says when it worked doesn't matter: the org is read again below.
        if (r.status >= 300) readAnswer(r);
        sent.push(x);
      } catch (e) {
        if (cancelled(e)) stop.current = true;
        else failed.push({ name: `${x.user}, ${x.app}`, why: errorText(e) });
      }
      done++;
      say(true);
    }, () => stop.current);
    const after = await read();
    const still = new Set((after ?? []).flatMap((a) => a.signIns.map((s) => s.id)));
    for (const x of sent) if (still.has(x.id)) failed.push({ name: `${x.user}, ${x.app}`, why: 'Salesforce accepted it, but the sign-in is still listed.' });
    say(false);
  };
  const change = async (job: () => Promise<unknown>, said: string) => {
    setSaving(true);
    try {
      await job();
      act.toast(said);
      await read();
    } catch (e) {
      if (!cancelled(e)) act.toast(errorText(e), 'error');
    } finally {
      setSaving(false);
    }
  };
  const setup = (page: string) => act.tool(org, cmd.openRecord(org.target, `lightning/setup/${page}`), (b, target) => b.orgOpen(target, 'setupPage', false, page)).catch((e) => act.toast(`Couldn’t open Setup: ${errorText(e)}`, 'error'));

  const q = search.trim().toLowerCase();
  const shown = useMemo(
    () =>
      (apps ?? []).filter((a) => {
        if (q && ![a.name, ...a.signIns.flatMap((s) => [s.user, s.username])].some((x) => x.toLowerCase().includes(q))) return false;
        return show === 'all' || (show === 'look' ? look(a, now).length > 0 : show === 'unused' ? a.signIns.some((s) => unused(s, now)) : show === 'open' ? a.open === true : !a.id);
      }),
    [apps, q, show], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const total = (apps ?? []).reduce((n, a) => n + a.signIns.length, 0);
  const old = shown.flatMap((a) => a.signIns.filter((s) => unused(s, now)));
  const one = apps?.find((a) => a.key === picked);
  const busy = !!work?.running || saving;
  const body = useRef<HTMLDivElement | null>(null);
  const wide = useRoomFor(body, 980, true);
  const GRID = wide ? 'minmax(0, 1.6fr) 130px 70px 104px minmax(0, 1.1fr)' : 'minmax(0, 1fr) 62px 96px';
  const cell = { ...cut, padding: '0 10px 0 0' } as const;
  const save = () => void act.saveFile(`Connected apps of ${org.name}`, 'csv', toCsv(['App', 'Who can use it', 'Person', 'Username', 'Switched off', 'Last used', 'Times used', 'Signed in'], shown.flatMap((a) => (a.signIns.length ? a.signIns : [null]).map((s) => [a.name, who(a), s?.user ?? '', s?.username ?? '', s ? (s.active ? 'No' : 'Yes') : '', s?.used ?? '', s ? String(s.count) : '', s?.made ?? '']))));
  return (
    <PageShell visible={visible} title="Connected Apps" org={org} sub={apps ? `${plural(apps.length, 'app', 'apps')}, ${plural(total, 'sign-in', 'sign-ins')}` : undefined} bare right={<ToolButton Icon={RefreshCw} onClick={() => void read()} disabled={busy}>Refresh</ToolButton>}>
      <div ref={body} style={SHEETS}>
        <div style={{ ...sheet(t), flex: '1 1 0' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 12px', borderBottom: `1px solid ${t.divider}` }}>
            <SearchField value={search} onChange={setSearch} placeholder="Find an app or a person" width={200} />
            <Select label="Show" value={show} onChange={setShow} width={180} options={[{ value: 'all', label: 'All apps' }, { value: 'look', label: 'With something to look at' }, { value: 'unused', label: 'With unused sign-ins' }, { value: 'open', label: 'Open to anybody' }, { value: 'outside', label: 'Only known by sign-ins' }]} />
            <span style={{ flex: 1 }} />
            {old.length > 0 && <ToolButton Icon={Trash2} disabled={busy} onClick={() => setAsk({ what: 'revoke', list: old })}>Revoke {old.length} unused…</ToolButton>}
            <ToolButton Icon={Download} disabled={!shown.length} onClick={save} title="Save the apps shown and their sign-ins as CSV">Save</ToolButton>
          </div>
          {work && (
            <div role="status" style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '9px 16px', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 28 }}>
                <span style={{ flex: 1 }}>Revoked {Math.max(0, work.done - work.failed.length).toLocaleString()} of {work.total.toLocaleString()}{work.failed.length > 0 && <span style={{ color: tone('red')[1] }}>, {work.failed.length} didn’t work</span>}{!work.running && work.done < work.total && '. Stopped.'}</span>
                {work.running ? <SecondaryButton onClick={() => (stop.current = true)} style={small}>Stop</SecondaryButton> : <SecondaryButton onClick={() => setWork(null)} style={small}>Done</SecondaryButton>}
              </div>
              {work.failed.slice(0, 5).map((f, i) => <span key={i} style={{ overflowWrap: 'anywhere', color: t.text2 }}><strong style={{ fontWeight: 600, color: t.text }}>{f.name}</strong> {f.why}</span>)}
              {work.failed.length > 5 && <Hint>And {work.failed.length - 5} more.</Hint>}
            </div>
          )}
          {missing.length > 0 && <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 12px', borderBottom: `1px solid ${t.divider}` }}>{missing.map((m) => <Note key={m} tone="amber">{m}</Note>)}</div>}
          {error !== null ? (
            <div style={{ padding: 14 }}><RunError error={error} org={org} onRetry={() => void read()} /></div>
          ) : !apps ? (
            <div style={{ padding: '10px 16px' }}><Loading>Reading what’s connected to {org.name}…</Loading></div>
          ) : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: GRID, padding: '8px 16px', borderBottom: `1px solid ${t.divider}`, fontSize: 12, color: t.text2 }}>
                {['App', ...(wide ? ['Who can use it'] : []), 'Sign-ins', 'Last used', ...(wide ? ['To look at'] : [])].map((h) => <span key={h}>{h}</span>)}
              </div>
              <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '4px 6px' }}>
                {!shown.length && <Placeholder>{apps.length ? 'No apps match.' : 'Nothing is connected to this org.'}</Placeholder>}
                {shown.map((a) => {
                  const found = look(a, now);
                  return (
                    <button key={a.key} type="button" aria-pressed={a.key === picked} className={a.key === picked ? undefined : 'od-row'} onClick={() => setPicked(a.key)} style={{ width: '100%', display: 'grid', gridTemplateColumns: GRID, alignItems: 'center', minHeight: 36, padding: '0 10px', border: 0, borderRadius: t.rowRadius, background: a.key === picked ? t.codeBg : 'transparent', color: t.text, fontSize: 12.5, textAlign: 'left' }}>
                      <span title={a.name} style={{ ...cell, fontSize: 13, fontWeight: 500 }}>{a.name}</span>
                      {wide && <span style={{ ...cell, color: t.text2 }}>{who(a)}</span>}
                      <span style={{ color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{a.signIns.length || ''}</span>
                      <span style={{ ...cell, color: t.text2 }}>{day(lastUse(a)) || (a.signIns.length ? 'Never' : '')}</span>
                      {wide && <span style={{ ...cell, color: found.length ? tone('amber')[1] : t.text2 }}>{found.length ? plural(found.length, 'thing', 'things') : ''}</span>}
                    </button>
                  );
                })}
              </div>
              <div style={{ padding: '7px 16px', borderTop: `1px solid ${t.divider}` }}>
                <Hint tone={total >= SIGN_INS_MAX ? 'amber' : undefined}>{total >= SIGN_INS_MAX ? `Salesforce gives only the first ${SIGN_INS_MAX.toLocaleString()} sign-ins, so some are missing here.` : 'Salesforce shows other people’s sign-ins only if you may customize the application.'}</Hint>
              </div>
            </>
          )}
        </div>
        {(wide || one) && (
          <div style={{ ...sheet(t), flex: wide ? '0 0 380px' : '0 0 320px' }}>
            {one ? (
              <Detail
                key={one.key}
                a={one}
                org={org}
                now={now}
                busy={busy}
                onClose={() => setPicked('')}
                onSetup={(page) => void setup(page)}
                onRevoke={(list) => setAsk({ what: 'revoke', list })}
                onRemove={(holder) => setAsk({ what: 'remove', app: one, holder })}
                onAdd={(set) => void change(() => send('POST', 'sobjects/SetupEntityAccess', { ParentId: set.id, SetupEntityId: one.id }), `${set.name} can use ${one.name}`)}
              />
            ) : (
              <PickHint title="Pick an app">You’ll see who signed in with it and who may use it, and you can take either back.</PickHint>
            )}
          </div>
        )}
      </div>
      {ask?.what === 'revoke' && <Revoke list={ask.list} org={org} onClose={() => setAsk(null)} onGo={(list) => { setAsk(null); void revoke(list); }} />}
      {ask?.what === 'remove' && (
        <Modal labelledBy="apps-remove" onClose={() => setAsk(null)}>
          <DialogTitle id="apps-remove" title={`Take ${ask.app.name} away from ${ask.holder.name}?`} sub={`On ${org.name}`} onClose={() => setAsk(null)} />
          <p style={{ margin: 0, padding: '0 24px', fontSize: 13, lineHeight: 1.5 }}>{ask.app.open === false ? 'People who have it only from there can’t use the app any more, and an integration that runs as one of them stops.' : 'Anybody can use this app now, so this changes nothing until it’s limited to approved people.'} You can add it back afterwards.</p>
          <Footer>
            <SecondaryButton onClick={() => setAsk(null)}>Cancel</SecondaryButton>
            <PrimaryButton danger onClick={() => { const { app, holder } = ask; setAsk(null); void change(() => send('DELETE', `sobjects/SetupEntityAccess/${holder.id}`), `Took ${app.name} away from ${holder.name}`); }}>Take away</PrimaryButton>
          </Footer>
        </Modal>
      )}
      {dialog}
    </PageShell>
  );
}

const who = (a: App) => (a.open === null ? 'Not known' : a.open ? 'Anybody' : 'Approved people');

function Detail({ a, org, now, busy, onClose, onSetup, onRevoke, onRemove, onAdd }: { a: App; org: Org; now: number; busy: boolean; onClose: () => void; onSetup: (page: string) => void; onRevoke: (list: SignIn[]) => void; onRemove: (h: Holder) => void; onAdd: (s: Giver) => void }) {
  const { t, tone } = useUi();
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [sets, setSets] = useState<Giver[] | string | null>(null);
  const found = look(a, now);
  const chosen = a.signIns.filter((s) => marked.has(s.id));
  const quick = (label: string, list: SignIn[]) => list.length > 0 && list.length < a.signIns.length && <button type="button" onClick={() => setMarked(new Set(list.map((s) => s.id)))} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12 }}>{label}</button>;
  useEffect(() => {
    if (!a.id) return;
    let gone = false;
    queryAll(org, HOLDERS)
      .then((rows) => !gone && setSets(rows.map((r) => ({ id: str(r, 'Id'), profile: r.IsOwnedByProfile === true, name: (r.IsOwnedByProfile === true && str(r, 'Profile.Name')) || str(r, 'Label') })).sort((x, y) => x.name.localeCompare(y.name))))
      .catch((e) => !gone && setSets(errorText(e)));
    return () => {
      gone = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const free = Array.isArray(sets) ? sets.filter((s) => !a.access.some((h) => h.parent === s.id)) : [];
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 20, padding: '14px 18px 18px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <h2 style={{ flex: 1, margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{a.name}</h2>
          <IconButton label="Close" onClick={onClose}><X size={14} strokeWidth={2.2} /></IconButton>
        </div>
        <Hint>{a.id ? [`${who(a)} can use it`, a.changed && `changed ${day(a.changed)}`].filter(Boolean).join(', ') : 'The org’s list of connected apps doesn’t have it. It may never have been installed, or be an external client app.'}</Hint>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          {a.id && <SecondaryButton onClick={() => onSetup('ConnectedApplication/home')} title="Who may use it, how long a sign-in lasts and from which addresses" style={small}><ExternalLink size={13} strokeWidth={2} aria-hidden /> Policies in Setup</SecondaryButton>}
          <SecondaryButton onClick={() => onSetup('ConnectedAppsUsage/home')} title="Setup’s list of apps in use, where one can be blocked or installed" style={small}><ExternalLink size={13} strokeWidth={2} aria-hidden /> Block in Setup</SecondaryButton>
        </div>
      </div>
      {found.length > 0 && (
        <Section title="To look at">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {found.map((f) => (
              <div key={f.what} style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 12.5, lineHeight: 1.45 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: tone('amber')[1] }}>{f.what}</span>
                <span>{f.why}</span>
              </div>
            ))}
          </div>
        </Section>
      )}
      <Section title="Sign-ins" aside={a.signIns.length}>
        {!a.signIns.length ? (
          <Hint>Nobody is signed in with it.</Hint>
        ) : (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 12px', minHeight: 28 }}>
              {chosen.length ? (
                <>
                  <PrimaryButton danger disabled={busy} onClick={() => onRevoke(chosen)} style={small}>Revoke {chosen.length}…</PrimaryButton>
                  <SecondaryButton onClick={() => setMarked(new Set())} style={small}>Clear</SecondaryButton>
                </>
              ) : (
                <>
                  {quick('Pick unused', a.signIns.filter((s) => unused(s, now)))}
                  {quick('Pick switched-off people', a.signIns.filter((s) => !s.active))}
                  <button type="button" onClick={() => setMarked(new Set(a.signIns.map((s) => s.id)))} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12 }}>Pick all</button>
                </>
              )}
            </div>
            <div>
              {a.signIns.slice(0, 300).map((s) => (
                <label key={s.id} title={`${s.username}\nSigned in ${when(s.made)}`} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 42, borderTop: `1px solid ${t.divider}`, fontSize: 12.5 }}>
                  <input type="checkbox" aria-label={`Pick the sign-in of ${s.user}`} checked={marked.has(s.id)} disabled={busy} onChange={() => setMarked((was) => (was.has(s.id) ? new Set([...was].filter((x) => x !== s.id)) : new Set([...was, s.id])))} style={{ flex: '0 0 auto', width: 14, height: 14, margin: 0, accentColor: t.accent }} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ ...cut, display: 'block', fontWeight: 500 }}>{s.user}{!s.active && <span style={{ marginLeft: 8, fontWeight: 400, color: tone('amber')[1] }}>Switched off</span>}</span>
                    <span style={{ ...cut, display: 'block', fontSize: 12, color: unused(s, now) ? tone('amber')[1] : t.text2 }}>{s.used ? `Used ${when(s.used)}` : 'Never used'}</span>
                  </span>
                  <span style={{ fontSize: 12, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{s.count ? plural(s.count, 'use', 'uses') : ''}</span>
                </label>
              ))}
              {a.signIns.length > 300 && <Hint>The newest 300 are here. “Pick all” takes them all.</Hint>}
            </div>
          </>
        )}
      </Section>
      {a.id && (
        <Section title="Approved" aside={a.access.length}>
          {a.open && <Hint>Anybody can use this app, so this list counts only once you limit it to approved people, in its policies in Setup.</Hint>}
          <div>
            {a.access.map((h) => (
              <div key={h.id} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32, borderTop: `1px solid ${t.divider}`, fontSize: 12.5 }}>
                <span style={{ ...cut, flex: 1 }}>{h.name}</span>
                <span style={{ fontSize: 12, color: t.text2 }}>{h.profile ? 'Profile' : 'Permission set'}</span>
                <IconButton label={`Take it away from ${h.name}`} disabled={busy} onClick={() => onRemove(h)}><X size={13} strokeWidth={2.2} /></IconButton>
              </div>
            ))}
          </div>
          {typeof sets === 'string' ? <Hint tone="amber">The permission sets couldn’t be read: {sets}</Hint> : (
            <Select plain label="Approve a profile or permission set" value="" onChange={(v) => { const x = free.find((s) => s.id === v); if (x && !busy) onAdd(x); }} width="100%" options={[{ value: '', label: sets ? 'Approve a profile or permission set…' : 'Reading…' }, ...free.map((s) => ({ value: s.id, label: s.name, group: s.profile ? 'Profiles' : 'Permission sets' }))]} />
          )}
        </Section>
      )}
    </div>
  );
}

function Revoke({ list: all, org, onClose, onGo }: { list: SignIn[]; org: Org; onClose: () => void; onGo: (list: SignIn[]) => void }) {
  const { t } = useUi();
  const [mine, setMine] = useState(false);
  const own = all.filter((s) => s.username.toLowerCase() === org.username.toLowerCase());
  const list = mine ? all : all.filter((s) => !own.includes(s));
  const recent = list.filter((s) => !unused(s, Date.now())).length;
  return (
    <Modal labelledBy="apps-revoke" onClose={onClose}>
      <DialogTitle id="apps-revoke" title={`Revoke ${plural(list.length, 'sign-in', 'sign-ins')}?`} sub={`On ${org.name}`} onClose={onClose} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '0 24px', fontSize: 13, lineHeight: 1.5 }}>
        <span>The app loses its way in as that person, right away. This can’t be undone: someone has to sign in from the app again.</span>
        {recent > 0 && <Note tone="amber">{recent === list.length ? (recent === 1 ? 'It was' : 'All of them were') : `${recent.toLocaleString()} of them ${recent === 1 ? 'was' : 'were'}`} used in the last {UNUSED_DAYS} days. An integration that uses one stops.</Note>}
        {list.length > 0 && (
          <div style={{ maxHeight: 180, overflowY: 'auto', padding: '4px 12px', borderRadius: t.rowRadius, background: t.codeBg, fontSize: 12.5 }}>
            {list.slice(0, 100).map((s) => (
              <div key={s.id} style={{ display: 'flex', gap: 12, padding: '4px 0' }}>
                <span style={{ ...cut, flex: 1 }}>{s.user}, {s.app}</span>
                <span style={{ color: t.text2 }}>{s.used ? day(s.used) : 'Never used'}</span>
              </div>
            ))}
            {list.length > 100 && <Hint>And {list.length - 100} more.</Hint>}
          </div>
        )}
        {own.length > 0 && <Switch on={mine} onClick={() => setMine(!mine)} title={`Include your own (${own.length})`} hint="OreiOne and the Salesforce CLI may be using one of them. Without it, you’d have to sign in to this org again." />}
      </div>
      <Footer>
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton danger disabled={!list.length} onClick={() => onGo(list)}>Revoke {list.length}</PrimaryButton>
      </Footer>
    </Modal>
  );
}
