// The Share access dialog: a connection's login link, access token, SFDX auth URL or
// login file. The core copies or saves each one, so the secret never shows here.

import { useState, type ReactNode } from 'react';
import { shareCommand, signInCommand, type Share } from '../lib/access';
import { startPage } from '../lib/orgs';
import { errorText, isSfError, type Org, type ProductionOrg } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Footer, Modal, Note } from './Dialogs';
import { ShowSaved, useCopy } from './Page';
import { CmdLine, PrimaryButton, SecondaryButton, Spinner } from './ui';

type What = 'link' | Share;

const WAYS: { what: What; title: string; about: string; button: string }[] = [
  { what: 'link', title: 'Login link', about: 'A front-door link that opens the org in any browser, already signed in.', button: 'Copy link' },
  { what: 'token', title: 'Access token', about: 'For Postman, scripts and API calls. Works until your session ends.', button: 'Copy token' },
  { what: 'file', title: 'Login file for sf (JSON)', about: 'Signs the Salesforce CLI in on another computer. Works until the access is revoked.', button: 'Save file' },
  { what: 'authUrl', title: 'SFDX auth URL', about: 'The same sign-in as the file, as text. For CI secrets.', button: 'Copy URL' },
];

export function AccessDialog() {
  const { s } = useStore();
  const o = s.orgs.find((x) => x.username === s.accessOf);
  return o ? <Access o={o} /> : null;
}

function Access({ o }: { o: Org }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const copy = useCopy();
  const [busy, setBusy] = useState<What | null>(null);
  const [done, setDone] = useState<{ what: What; text: string; command: string | null } | null>(null);
  const [error, setError] = useState<{ what: What; text: string } | null>(null);
  const [ask, setAsk] = useState<{ what: Share; org: ProductionOrg } | null>(null);

  const run = async (what: What, confirmed: string | null = null) => {
    setBusy(what);
    setDone(null);
    setError(null);
    setAsk(null);
    try {
      if (what === 'link') {
        const r = await act.tool(o, cmd.loginLink(o), (b, target) => b.orgCopyLink(target, startPage(o)));
        const once = (r.result as { once?: boolean } | null)?.once;
        setDone({ what, text: once ? 'Copied. The link works once.' : 'Copied. The link works until your session ends.', command: null });
      } else {
        const r = await act.tool(o, shareCommand(o.username, what), (b, target) => b.orgShareAccess(target, what, confirmed));
        const file = (r.result as { file?: string } | null)?.file;
        setDone({ what, text: file ? `Saved “${file}” in your Downloads folder.` : 'Copied.', command: signInCommand(what, o.instanceUrl, file) });
      }
    } catch (e) {
      if (what !== 'link' && isSfError(e) && e.kind === 'production' && e.production) setAsk({ what, org: e.production });
      else setError({ what, text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const below = (what: What): ReactNode => {
    if (error?.what === what)
      return (
        <span role="alert" style={{ color: t.danger, overflowWrap: 'anywhere' }}>
          {error.text}
        </span>
      );
    if (ask?.what === what)
      return (
        <>
          <Note>
            {ask.org.orgId ? `${ask.org.orgName ?? o.name} is a production org` : `mdivo-sf couldn't check what kind of org ${o.name} is, so it treats it as production`}. Whoever gets this can change live data as you.
          </Note>
          <div style={{ display: 'flex', gap: 8 }}>
            <PrimaryButton danger onClick={() => run(ask.what, ask.org.confirm)}>
              Continue
            </PrimaryButton>
            <SecondaryButton onClick={() => setAsk(null)}>Cancel</SecondaryButton>
          </div>
        </>
      );
    if (done?.what !== what) return null;
    return (
      <>
        <div role="status" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 8px' }}>
          <span style={{ overflowWrap: 'anywhere' }}>{done.text}</span>
          {what === 'file' && <ShowSaved />}
        </div>
        {done.command && (
          <>
            <CmdLine label={what === 'token' ? 'To use it in sf, run this and paste the token when asked' : what === 'file' ? 'To sign in, run this in the folder with the file' : 'To sign in on a Mac, copy the URL and run this'}>{done.command}</CmdLine>
            {/* Copying the command would replace a secret that was just copied. */}
            {what === 'file' && (
              <SecondaryButton onClick={() => copy(done.command ?? '', 'the command')} style={{ alignSelf: 'flex-start' }}>
                Copy command
              </SecondaryButton>
            )}
          </>
        )}
      </>
    );
  };

  const close = () => act.closeDialog();
  return (
    <Modal onClose={close} labelledBy="od-access-title" width={560}>
      <DialogTitle id="od-access-title" title={`Share access to ${o.name}`} sub={o.username} onClose={close} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '0 24px', fontSize: 13, lineHeight: 1.45 }}>
        <Note>Whoever has one of these is signed in as you, with everything you can do in this org. Treat it like your password.</Note>
        {WAYS.map((w) => (
          <section key={w.what} aria-label={w.title} style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 12, borderTop: `1px solid ${t.divider}` }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{w.title}</div>
                <div style={{ fontSize: 12.5, color: t.text2 }}>{w.about}</div>
              </div>
              <SecondaryButton onClick={() => run(w.what)} disabled={busy !== null} style={{ flex: '0 0 auto', minWidth: 104, justifyContent: 'center' }}>
                {busy === w.what ? <Spinner size={14} /> : w.button}
              </SecondaryButton>
            </div>
            {below(w.what)}
            {s.settings.showCommands && <CmdLine label={null}>{w.what === 'link' ? cmd.loginLink(o) : shareCommand(o.username, w.what)}</CmdLine>}
          </section>
        ))}
        <span style={{ fontSize: 12.5, color: t.text2 }}>
          To take back a file or auth URL, revoke the Salesforce CLI in that org: Setup → Connected Apps OAuth Usage. That signs you out of it here too. Removing the connection in mdivo-sf doesn’t revoke it.
        </span>
      </div>
      <Footer>
        <PrimaryButton onClick={close}>Done</PrimaryButton>
      </Footer>
    </Modal>
  );
}
