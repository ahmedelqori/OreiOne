// Public Links, what changes something: a new link, a file replaced behind its address, and ending a link. Each says
// first what people with the address get afterwards. Nothing here deletes a file.

import { FileUp } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { queryAll } from '../lib/direct';
import { formatBytes } from '../lib/logs';
import { cautions, day, ended, endingOf, endOf, endOfDay, idList, innerWord, isLasting, keyOf, linksSoql, makeLink, ownUses, readLinks, readVersions, typeText, versionsSoql, type FileVersion, type PickedFile, type PublicLink } from '../lib/public-links';
import { findFiles, loadCarried, type Found, type OrgFile } from '../lib/public-links-load';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { RunErrorFor, useRead, when } from './ConsentParts';
import { Hint, Labeled, Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { cancelled, useSend, type Guard, type Send } from './Direct';
import { Grid } from './Loyalty';
import { Check, count, named, SideRow } from './MigrateParts';
import { ToolButton, Working } from './Page';
import { Address, LookInEmails, type Mail } from './PublicLinkFile';
import { fieldStyle, PrimaryButton, SecondaryButton, Spinner } from './ui';

/** A question with what follows from it. `what` is what production is told. It closes by itself unless `run` gives something to show. */
function Ask({ org, title, sub, what, action, danger, ready = true, run, onClose, children }: { org: Org; title: string; sub?: string; what: string; action: string; danger?: boolean; ready?: boolean; run: (send: Send, guard: Guard) => Promise<ReactNode>; onClose: () => void; children: ReactNode }) {
  const [send, dialog, guard] = useSend(org, what);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<ReactNode>(null);
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      const say = await run(send, guard);
      if (say) setDone(say);
      else onClose();
    } catch (e) {
      if (!cancelled(e)) setError(errorText(e));
    }
    setBusy(false);
  };
  return (
    <>
      <Modal labelledBy="public-ask" width={580} onClose={() => !busy && onClose()}>
        <DialogTitle id="public-ask" title={title} sub={sub} onClose={() => !busy && onClose()} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '0 24px', fontSize: 13, lineHeight: 1.5 }}>
          {done ?? children}
          {error && <Note tone="red">{error}</Note>}
        </div>
        <Footer>
          {done ? <PrimaryButton onClick={onClose}>Close</PrimaryButton> : (
            <>
              <SecondaryButton disabled={busy} onClick={onClose}>Cancel</SecondaryButton>
              <PrimaryButton danger={danger} disabled={busy || !ready} onClick={() => void go()}>{busy && <Spinner size={12} color="currentColor" />}{action}</PrimaryButton>
            </>
          )}
        </Footer>
      </Modal>
      {dialog}
    </>
  );
}

/** Which emails have this address, before it's cut off: looked up, or knowingly not. */
function useUsedBy(link: PublicLink, mail: Mail): [known: boolean, say: ReactNode] {
  const [skip, setSkip] = useState(false);
  const items = mail.uses?.by.get(keyOf(link)) ?? [];
  if (mail.uses && !mail.looking) return [true, items.length ? <Note tone="amber">{named(items.map((i) => i.name))} {items.length === 1 ? 'has' : 'have'} this address. Change {items.length === 1 ? 'it' : 'them'} first.</Note> : <Hint>None of the {mail.uses.read.toLocaleString()} emails and pages that were read has this address.{mail.uses.unread ? ` ${mail.uses.unread.toLocaleString()} couldn’t be read.` : ''}</Hint>];
  return [skip, <><Hint tone="amber">Which emails have this address isn’t known yet.</Hint><LookInEmails mail={mail} /><Check on={skip} onChange={setSkip}>Go on without looking</Check></>];
}
/** The file's own address names a version, so it dies with the change. The emails that have it, once they were read. */
function OwnAddress({ links, mail }: { links: PublicLink[]; mail: Mail }) {
  const names = [...new Set(links.flatMap((l) => ownUses(l, mail.uses).now.map((i) => i.name)))];
  if (!links.length) return null;
  if (names.length) return <Note tone="amber">{named(names)} {names.length === 1 ? 'has' : 'have'} the address of the file itself, which stops working then. Put the page’s address there first.</Note>;
  return (
    <>
      <Hint>The page’s address stays. The file’s own address changes, and whoever has the old one gets nothing any more. {mail.uses ? `None of the ${mail.uses.read.toLocaleString()} emails and pages that were read has it.` : 'Whether an email has it isn’t known yet.'}</Hint>
      {!mail.uses && <LookInEmails mail={mail} />}
    </>
  );
}
const NotYours = ({ link, me }: { link: PublicLink; me: Found['me'] }) => (me && link.byId && link.byId !== me.id ? <Hint tone="amber">{link.by || 'Somebody else'} made this link. Salesforce lets only that person change or delete it, so it may refuse.</Hint> : null);
const path = (l: PublicLink) => `sobjects/ContentDistribution/${l.id}`;

interface Change {
  org: Org;
  link: PublicLink;
  me: Found['me'];
  onClose: () => void;
  onDone: () => void;
}

export function EndDialog({ org, link, me, mail, onClose, onDone }: Change & { mail: Mail }) {
  const { t } = useUi();
  const [how, setHow] = useState<'day' | 'now' | 'never'>('day');
  const [date, setDate] = useState('');
  const [known, usedBy] = useUsedBy(link, mail);
  const row = (key: typeof how, label: string) => (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input type="radio" name="link-end" checked={how === key} onChange={() => setHow(key)} style={{ margin: 0, accentColor: t.accent }} />{label}</label>
  );
  return (
    <Ask
      org={org} title="When does this link end?" sub={link.title} what="This changes until when anybody can open a file." action={how === 'now' ? 'End it now' : 'Change it'} danger={how === 'now'} ready={how === 'never' || (known && (how === 'now' || !!date))} onClose={onClose}
      run={async (send) => {
        // A time that has passed ends it at once: tried. Two minutes, because this Mac's clock may be ahead.
        await send('PATCH', path(link), endOf(how === 'never' ? null : how === 'now' ? new Date(Date.now() - 120_000).toISOString() : endOfDay(date)));
        onDone();
        return null;
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        {row('day', 'At the end of')}
        <input type="date" aria-label="The last day" value={date} min={new Date().toLocaleDateString('en-CA')} onChange={(e) => { setDate(e.target.value); setHow('day'); }} style={{ ...fieldStyle(t), width: 160 }} />
      </div>
      {row('now', 'Now')}
      {row('never', 'Never: open for ever')}
      {ended(link) && how !== 'now' && <Note tone="amber">It’s closed now. Whoever still has its address can open “{link.title}” again.</Note>}
      {how !== 'never' && <Note tone="amber">From then on the address opens nothing: in emails that were sent, on websites and on paper. People read “This content delivery has expired.” The file stays in Salesforce, and “Never” opens the same address again.</Note>}
      {how !== 'never' && usedBy}
      <NotYours link={link} me={me} />
    </Ask>
  );
}

export function DeleteDialog({ org, link, me, mail, onClose, onDone }: Change & { mail: Mail }) {
  // Salesforce's own help: without this licence, "deleting a content delivery deletes the source file". Tried this way,
  // the file stayed, in a library and in the person's own files. It's looked at afterwards all the same.
  const sure = me?.licence === true;
  const [copy, setCopy] = useState(false);
  const [known, usedBy] = useUsedBy(link, mail);
  return (
    <Ask
      org={org} title="Delete this link?" sub={link.title} what="This deletes a public link." action="Delete the link" danger ready={known && (sure || copy)} onClose={onClose}
      run={async (send) => {
        await send('DELETE', path(link));
        onDone();
        const left = await queryAll(org, `SELECT Id FROM ContentDocument WHERE Id = ${idList([link.file])}`).catch(() => null);
        if (left?.length) return null;
        return <Note tone="red">{left ? 'The link is deleted, and its file went with it. An admin can bring the file back from the recycle bin for 15 days.' : 'The link is deleted. Whether its file is still there couldn’t be read: look in Salesforce.'}</Note>;
      }}
    >
      <Note tone="red">Its address stops working at once and never comes back: in emails that were sent, on websites and on paper. A new link gets another address. The file stays in Salesforce.</Note>
      <Hint>An end date does the same, can be taken back, and keeps how often it was opened.</Hint>
      {!sure && (
        <>
          <Hint tone="amber">{me ? 'You don’t have the Salesforce CRM Content licence' : 'Your licences couldn’t be read'}. Salesforce’s help says that without it a file goes with its link. When this was tried, the file stayed, and OreiOne looks afterwards.</Hint>
          <Check on={copy} onChange={setCopy}>I have a copy of the file</Check>
        </>
      )}
      {usedBy}
      <NotYours link={link} me={me} />
    </Ask>
  );
}

export function FollowDialog({ org, link, me, mail, onClose, onDone }: Change & { mail: Mail }) {
  return (
    <Ask
      org={org} title="Follow new versions?" sub={link.title} what="This changes which version of a file anybody can open." action="Follow new versions" onClose={onClose}
      run={async (send) => {
        await send('PATCH', path(link), { PreferencesLinkLatestVersion: true });
        onDone();
        return null;
      }}
    >
      <span>{link.newest > link.number ? `People who have this address get version ${link.newest} from now on, not version ${link.number}.` : `People get version ${link.number} as before, and each new version as soon as it’s there.`}</span>
      {link.newest > link.number ? <OwnAddress links={[link]} mail={mail} /> : <Hint>Both addresses stay the same for now.</Hint>}
      <NotYours link={link} me={me} />
    </Ask>
  );
}

export function NewLinkDialog({ org, libraries, file, onClose, onMade }: { org: Org; libraries: ReadonlyMap<string, string>; file?: OrgFile; onClose: () => void; onMade: () => void }) {
  const { t } = useUi();
  const [words, setWords] = useState('');
  const [asked, setAsked] = useState('');
  const [picked, setPicked] = useState<OrgFile | null>(file ?? null);
  const [ends, setEnds] = useState('');
  const [n, setN] = useState(0);
  const rows = (q: string) => queryAll(org, q);
  const linksOf = async (id: string) => readLinks(await rows(linksSoql(`ContentDocumentId = ${idList([id])}`)));
  const list = useRead(asked ? `${asked}|${n}` : null, () => findFiles(org, asked));
  const there = useRead(picked ? `${picked.id}|${n}` : null, () => linksOf(picked!.id));
  const has = there.value?.find(isLasting);
  const word = picked && innerWord(picked.title);
  return (
    <Ask
      org={org} title="New public link" sub={picked ? `${picked.title}, ${typeText(picked.type)}, ${formatBytes(picked.size)}` : 'For a file that’s in Salesforce already'} what="This lets anybody open a file of this org without signing in." action="Make it public" ready={!!picked && !!there.value && !has} onClose={onClose}
      run={async (send) => {
        // Made since this opened, by an earlier try whose answer got lost or by a colleague: that one will do.
        const since = (await linksOf(picked!.id)).find((l) => isLasting(l) || !there.value!.some((x) => x.id === l.id));
        const link = since ?? (await makeLink({ rows, send: (m, p, b) => send(m, p, b) }, picked!.version, picked!.title, ends ? endOfDay(ends) : null));
        onMade();
        return <><Note tone="green">Anybody with this address can open “{picked!.title}” now.</Note><Address url={link.page} what="the address" />{link.password && <Hint tone="amber">This org puts a password on it. Look at the file in Salesforce for it.</Hint>}</>;
      }}
    >
      {!picked ? (
        <>
          <form onSubmit={(e) => { e.preventDefault(); setAsked(words.trim()); }} style={{ display: 'flex', gap: 8 }}>
            <input aria-label="The file’s name" autoFocus value={words} placeholder="A part of its name" spellCheck={false} onChange={(e) => setWords(e.target.value)} style={{ ...fieldStyle(t), flex: 1, minWidth: 0 }} />
            <SecondaryButton type="submit" disabled={!words.trim()}>Find</SecondaryButton>
          </form>
          {list.loading && <Working />}
          {list.error !== undefined && <RunErrorFor what="the files" error={list.error} org={org} onRetry={() => setN(n + 1)} />}
          {list.value && (
            <div style={{ maxHeight: 240, overflowY: 'auto' }}>
              {list.value.map((f) => <SideRow key={f.id} on={false} label={f.title} end={`${typeText(f.type)}, ${f.library ? (libraries.get(f.library) ?? 'a library') : f.owner}`} onPick={() => setPicked(f)} />)}
              {!list.value.length && <Hint>No file you can see has “{asked}” in its name.</Hint>}
            </div>
          )}
          <Hint>{list.value?.length === 50 ? 'The first 50 show. ' : ''}A file that you only see on a record isn’t found here: open it in Salesforce and choose “Public link” there.</Hint>
        </>
      ) : there.loading ? <Working /> : there.error !== undefined ? <RunErrorFor what="whether it has a link already" error={there.error} org={org} onRetry={() => setN(n + 1)} /> : has ? (
        <><Note tone="green">It’s public already, and its address follows new versions. Use that one, so that there’s only one to look after.</Note><Address url={has.page} what="the address" /></>
      ) : (
        <>
          <Note tone="amber">Anybody who gets the address can open and download this file, without signing in. People pass addresses on.</Note>
          {word && <Note tone="amber">“{word}” is in its name. Is it meant for everybody?</Note>}
          {!!there.value?.filter((l) => !l.gone).length && <Hint>It has {count(there.value.length, 'link', 'links')} already that {there.value.length === 1 ? 'ends, asks for a password or stays' : 'end, ask for a password or stay'} on one version. People who have {there.value.length === 1 ? 'that address' : 'those addresses'} keep what they have.</Hint>}
          <Labeled label="Last day (leave empty for ever)" style={{ maxWidth: 220 }}><input type="date" value={ends} min={new Date().toLocaleDateString('en-CA')} onChange={(e) => setEnds(e.target.value)} style={fieldStyle(t)} /></Labeled>
          <Hint>The address follows the file: a new version shows at the same place. No password.</Hint>
        </>
      )}
    </Ask>
  );
}

export function ReplaceDialog({ org, file, newest, links, me, mail, first, onClose, onDone }: { org: Org; file: PublicLink; newest: FileVersion; links: PublicLink[]; me: Found['me']; mail: Mail; first: PickedFile; onClose: () => void; onDone: () => void }) {
  const { t } = useUi();
  const { act } = useStore();
  const [picked, setPicked] = useState(first);
  const [typed, setTyped] = useState<string | null>(null);
  const [n, setN] = useState(0);
  const own = useRead(`${newest.id}|${n}`, () => loadCarried(org, newest.id));
  const title = typed ?? own.value?.title ?? file.title;
  const names = Object.keys(own.value?.fields ?? {}).map((f) => (f === 'RecordTypeId' ? 'record type' : f.replace(/__c$/, '').replaceAll('_', ' ')));
  const another = () => getBackend().then((b) => b.orgFilePick()).then((p) => p && setPicked(p), (e: unknown) => act.toast(errorText(e), 'error'));
  const live = links.filter((l) => !l.gone);
  return (
    <Ask
      org={org} title="Replace the file, keep the link" sub="Whoever has the page’s address gets the new file at once. The old one stays in Salesforce, as an earlier version." what="People who have a public address get another file from now on." action="Replace it" ready={!!own.value && !!title.trim()} onClose={onClose}
      run={async (_send, guard) => {
        const [at] = readVersions(await queryAll(org, versionsSoql(file.file)));
        // An earlier try whose answer got lost, or a colleague. Another version on top would hide it.
        if (at && at.id !== newest.id) {
          onDone();
          return <Note tone="amber">Version {at.number} was added since you opened this, by {at.by || 'somebody'} on {when(at.made)}. Nothing was sent: look whether it’s the one you want.</Note>;
        }
        const b = await getBackend();
        const id = await guard((confirmed) => b.orgFileUpload(org.target, { address: null, path: picked.path, document: file.file, library: null, title: title.trim(), fileName: picked.name.normalize('NFC'), description: own.value!.description, fields: own.value!.fields, confirmed }));
        onDone();
        // What people get now is read, not guessed.
        const now = await queryAll(org, linksSoql(`ContentDocumentId = ${idList([file.file])}`)).then(readLinks, () => null);
        if (!now) return <Note tone="amber">The new version is there. What people get with the address couldn’t be read back: open the address once.</Note>;
        const moved = live.filter((l) => now.find((x) => x.id === l.id)?.page !== l.page);
        const follows = now.filter((l) => l.follows);
        const arrived = follows.every((l) => l.newestId.slice(0, 15) === id.slice(0, 15));
        const same = follows.some((l) => live.find((x) => x.id === l.id)?.direct === l.direct);
        return (
          <>
            {!arrived ? <Note tone="red">The new version is in Salesforce, but isn’t the one people get yet. Look at the file there.</Note> : moved.length ? <Note tone="red">The new version is there, and {count(moved.length, 'address has', 'addresses have')} changed. Compare it with what people have.</Note> : <Note tone="green">Done: version {now[0]?.newest || newest.number + 1} is there, and {follows.length ? 'whoever opens the page’s address gets it' : 'no link follows it yet'}. {count(live.length, 'address', 'addresses')} stayed the same.</Note>}
            {follows.length > 0 && !same && <Hint>The address of the file itself changed, and the one from before stopped working. The page’s address is the one to give people.</Hint>}
          </>
        );
      }}
    >
      <Grid head={['', 'Now', 'New']} rows={[
        { key: 'f', cells: ['File', <span key="a" title={file.title}>{file.title}</span>, <span key="b" title={picked.path}>{picked.name}</span>] },
        { key: 't', cells: ['Type', typeText(newest.type), typeText(endingOf(picked.name))] },
        { key: 's', cells: ['Size', formatBytes(newest.size), formatBytes(picked.size)] },
        { key: 'v', cells: ['Version', `${newest.number}, of ${day(newest.made)}`, newest.number + 1] },
      ]} />
      <div><ToolButton Icon={FileUp} onClick={() => void another()}>Choose another file…</ToolButton></div>
      {cautions(newest, picked, links).map((c) => <Note key={c} tone="amber">{c}</Note>)}
      <OwnAddress links={live.filter((l) => l.follows)} mail={mail} />
      <Labeled label="Name people see on its page"><input value={title} maxLength={255} onChange={(e) => setTyped(e.target.value)} style={fieldStyle(t)} /></Labeled>
      {own.loading ? <Working /> : own.error !== undefined ? <RunErrorFor what="what the org noted on the file" error={own.error} org={org} onRetry={() => setN(n + 1)} /> : names.length > 0 && <Hint>What your org noted on it goes along ({names.join(', ')}): Salesforce doesn’t say whether it copies that by itself.</Hint>}
      {file.owner && me && <Hint>Salesforce may make you its owner. It’s {file.owner} now.</Hint>}
    </Ask>
  );
}
