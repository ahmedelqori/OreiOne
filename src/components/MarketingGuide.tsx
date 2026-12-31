// How to make the API access Marketing Cloud Engagement needs, for somebody who never did:
// the steps, a drawing of the boxes to tick, a message for the admin, and what usually goes wrong.

import { BookOpen, Check, Copy, ExternalLink } from 'lucide-react';
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { McAccount } from '../lib/marketing';
import { FIRST_REQUEST, forAdmin, LINKS, NEEDS, permissions, PROBLEMS, STEPS, type Need, type Permission } from '../lib/marketing-guide';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle, Fold } from './BackupParts';
import { Footer, Modal } from './Dialogs';
import { Hint } from './DataIO';
import { Failed, type Asked } from './MarketingParts';
import { Placeholder, Working } from './Page';
import { PrimaryButton, SecondaryButton } from './ui';

export function GuideButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SecondaryButton type="button" onClick={() => setOpen(true)}><BookOpen size={14} strokeWidth={2} aria-hidden />Show me how to create it</SecondaryButton>
      {open && <MarketingGuide onClose={() => setOpen(false)} />}
    </>
  );
}

/** What an Engagement page shows until there's an account: `children` say what it needs one for. The sign-in itself is on Contacts & Data. */
export function SignInFirst({ accounts, children }: { accounts: Asked<McAccount[]>; children: ReactNode }) {
  const { act } = useStore();
  if (accounts.error !== null) return <div style={{ padding: '14px 18px' }}><Failed error={accounts.error} onRetry={accounts.again} /></div>;
  if (accounts.busy || !accounts.data) return <div style={{ paddingTop: 6 }}><Working /></div>;
  return (
    <Placeholder>
      <p style={{ margin: '0 0 12px', maxWidth: 520 }}>{children}</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <PrimaryButton onClick={() => act.showView('marketing')}>Sign in to Marketing Cloud</PrimaryButton>
        <GuideButton />
      </div>
    </Placeholder>
  );
}

export function MarketingGuide({ onClose }: { onClose: () => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const [needs, setNeeds] = useState<Need[]>(['look']);
  const copy = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(
      () => act.toast(`Copied ${what}`),
      () => act.toast('Couldn’t copy. Try again.', 'error'),
    );
  const ticks = permissions(needs);
  const line: CSSProperties = { display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 13, lineHeight: 1.45 };
  return (
    <Modal labelledBy="mc-guide" onClose={onClose} width={720}>
      <DialogTitle id="mc-guide" title="Create the access in Marketing Cloud" sub="About five minutes, once, by an admin. It’s for Marketing Cloud Engagement; Marketing Cloud Next uses your org’s own connection." onClose={onClose} />
      <div style={{ padding: '4px 24px 16px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
        <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <legend style={{ padding: 0, marginBottom: 6, fontSize: 13, fontWeight: 600 }}>What do you want to do?</legend>
          {NEEDS.map((n) => (
            <label key={n.key} style={line}>
              <input type="checkbox" checked={needs.includes(n.key)} onChange={() => setNeeds((was) => (was.includes(n.key) ? was.filter((k) => k !== n.key) : [...was, n.key]))} style={{ margin: 0, accentColor: t.accent }} />
              <span>{n.label}. <span style={{ color: t.text2 }}>{n.hint}.</span></span>
            </label>
          ))}
        </fieldset>
        <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {STEPS.map((s, i) => (
            <li key={s.title} style={{ display: 'grid', gridTemplateColumns: '24px minmax(0, 1fr)', gap: 10 }}>
              <span aria-hidden style={{ width: 24, height: 24, borderRadius: 12, display: 'grid', placeItems: 'center', background: t.accent, color: '#fff', fontSize: 12, fontWeight: 600 }}>{i + 1}</span>
              <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <strong style={{ fontSize: 13.5, fontWeight: 600, lineHeight: '24px' }}>{s.title}</strong>
                <span style={{ fontSize: 13, lineHeight: 1.5, color: t.text2 }}>{s.text}</span>
                {i === 0 && <Path parts={['Setup', 'Apps', 'Installed Packages']} />}
                {i === 1 && <Path parts={['New', 'OreiOne', 'Save']} />}
                {i === 2 && <Path parts={['Add Component', 'API Integration', 'Server-to-Server']} />}
                {i === 3 && (ticks.length ? <Boxes list={ticks} /> : <Hint tone="amber">Pick at the top what you want to do.</Hint>)}
              </div>
            </li>
          ))}
        </ol>
        <section aria-label="When it doesn’t work" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <strong style={{ fontSize: 13, fontWeight: 600 }}>When it doesn’t work</strong>
          {PROBLEMS.map((p) => (
            <div key={p.says} style={{ fontSize: 13, lineHeight: 1.5 }}>{p.says}: <span style={{ color: t.text2 }}>{p.means}</span></div>
          ))}
        </section>
        <Fold title="Use it in Postman or a script" count={2}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 0' }}>
            <pre style={{ margin: 0, padding: 12, overflowX: 'auto', borderRadius: 8, background: t.fieldBg, fontFamily: t.mono, fontSize: 11.5, lineHeight: 1.5 }}>{FIRST_REQUEST}</pre>
            <div><SecondaryButton onClick={() => void copy(FIRST_REQUEST, 'the two requests')}><Copy size={13} strokeWidth={2} aria-hidden />Copy</SecondaryButton></div>
          </div>
        </Fold>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', fontSize: 12.5 }}>
          <span style={{ color: t.text2 }}>Salesforce’s own pages:</span>
          {LINKS.map((l) => (
            <button key={l.url} type="button" onClick={() => act.openUrl(l.url)} style={{ border: 0, padding: 0, background: 'none', color: t.accentText, font: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 4 }}>{l.label}<ExternalLink size={11} strokeWidth={2} aria-hidden /></button>
          ))}
        </div>
      </div>
      <Footer>
        <SecondaryButton disabled={!ticks.length} onClick={() => void copy(forAdmin(needs), 'the message')}><Copy size={13} strokeWidth={2} aria-hidden />Copy a message for the admin</SecondaryButton>
        <PrimaryButton onClick={onClose}>I have the three values</PrimaryButton>
      </Footer>
    </Modal>
  );
}

/** Where to click, one after the other. */
function Path({ parts }: { parts: string[] }) {
  const { t } = useUi();
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontSize: 12 }}>
      {parts.flatMap((p, i): ReactNode[] => [
        ...(i ? [<span key={`${p} arrow`} aria-hidden style={{ color: t.text2 }}>→</span>] : []),
        <span key={p} style={{ padding: '3px 9px', borderRadius: 6, border: t.btnBorder, background: t.btnBg, fontWeight: 500 }}>{p}</span>,
      ])}
    </div>
  );
}

/** The permission list as Marketing Cloud shows it, with the right boxes ticked. */
function Boxes({ list }: { list: Permission[] }) {
  const { t } = useUi();
  const groups = [...new Set(list.map((p) => p.group))];
  return (
    <div role="group" aria-label="The boxes to tick" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 10, padding: 12, borderRadius: 8, border: t.btnBorder }}>
      {groups.map((g) => (
        <div key={g} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <span style={{ fontSize: 11.5, fontWeight: 600, color: t.text2 }}>{g}</span>
          {list.filter((p) => p.group === g).map((p) => (
            <div key={p.name} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', fontSize: 12.5 }}>
              <span style={{ flex: '0 0 138px' }}>{p.name}</span>
              {p.ways.map((w) => (
                <span key={w} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span aria-hidden style={{ width: 13, height: 13, borderRadius: 3, display: 'grid', placeItems: 'center', background: t.accent, color: '#fff' }}><Check size={10} strokeWidth={3} /></span>{w}
                </span>
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
