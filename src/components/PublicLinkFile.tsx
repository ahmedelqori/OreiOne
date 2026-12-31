// Public Links, one file: each of its links with both addresses and what stands out, the emails that have them, its
// versions, and who has it inside Salesforce.

import { ArrowLeft, Copy, FileUp, Link2, Mails } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { kindOf, type Item } from '../lib/cms';
import { queryAll } from '../lib/direct';
import { formatBytes } from '../lib/logs';
import { day, ended, flagOf, isOpen, keyOf, notThere, ownUses, readOpens, readShares, readVersions, sayFlag, sharesSoql, typeText, versionsSoql, viewsSoql, whereOf, type FileVersion, type Flag, type Opens, type PickedFile, type PublicLink, type Uses } from '../lib/public-links';
import type { Found } from '../lib/public-links-load';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { RunErrorFor, useRead, when } from './ConsentParts';
import { Hint, Note } from './DataIO';
import { Grid } from './Loyalty';
import { count, Facts, named } from './MigrateParts';
import { ToolButton, useCopy, Working } from './Page';
import { Badge, Section } from './Panels';
import { DeleteDialog, EndDialog, FollowDialog, NewLinkDialog, ReplaceDialog } from './PublicLinkDialogs';
import { IconButton, SecondaryButton, Spinner } from './ui';

/** What was found in the emails and pages, once somebody asked. */
export interface Mail {
  uses: Uses | null;
  /** How far it is. Empty: it isn't reading. */
  looking: string;
  error: unknown;
  look: () => void;
}

export function Address({ url, what }: { url: string; what: string }) {
  const copy = useCopy();
  const { t } = useUi();
  if (!url) return <Hint>Salesforce doesn’t show it to you: the file isn’t yours, or isn’t shared with you.</Hint>;
  return (
    <span style={{ display: 'flex', alignItems: 'flex-start', gap: 4 }}>
      <span style={{ flex: '0 1 auto', minWidth: 0, fontFamily: t.mono, fontSize: 12, lineHeight: 1.5, overflowWrap: 'anywhere' }}>{url}</span>
      <IconButton label={`Copy ${what}`} onClick={() => void copy(url, what)}><Copy size={13} strokeWidth={2} /></IconButton>
    </span>
  );
}

/** The button that reads the emails, how far it is, and what couldn't be read. */
export function LookInEmails({ mail }: { mail: Mail }) {
  if (mail.looking) return <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}><Spinner size={12} /> {mail.looking}</span>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
      {mail.uses ? (
        <Hint>{count(mail.uses.read, 'email, page or block', 'emails, pages and blocks')} of Marketing Cloud Next read.{mail.uses.unread ? ` ${mail.uses.unread.toLocaleString()} couldn’t be read.` : ''} Other systems, websites and paper aren’t in this.</Hint>
      ) : (
        <Hint>Reads every email, SMS, form and landing page of Marketing Cloud Next once, for all files together.</Hint>
      )}
      {mail.error !== null && <Hint tone="red">{notThere(mail.error) ? 'This org has no marketing content, or you can’t use it.' : errorText(mail.error)}</Hint>}
      <ToolButton Icon={Mails} onClick={mail.look}>{mail.uses ? 'Look again' : 'Look in emails'}</ToolButton>
    </div>
  );
}

export function PublicFile({ org, links: read, flags, found, mail, tick, onBack, onChanged }: { org: Org; links: PublicLink[]; flags: Map<string, Flag[]>; found: Found; mail: Mail; tick: number; onBack: () => void; onChanged: () => void }) {
  const { t } = useUi();
  const { act } = useStore();
  const [ask, setAsk] = useState<{ what: 'end' | 'delete' | 'follow'; link: PublicLink } | { what: 'new' } | { what: 'replace'; picked: PickedFile; newest: FileVersion } | null>(null);
  const [n, setN] = useState(0);
  const id = read[0]!.file;
  const here = read.some((l) => !l.gone || l.gone === 'link');
  const key = here ? `${id}|${tick}|${n}` : null;
  const versions = useRead(key, async () => readVersions(await queryAll(org, versionsSoql(id))));
  const shares = useRead(key, async () => readShares(await queryAll(org, sharesSoql(id))));
  const opens = useRead(key, async () => readOpens(await queryAll(org, viewsSoql(id))));
  const newest = versions.value?.find((v) => v.newest);
  // The versions are read again sooner than the list after a change.
  const links = read.map((l) => (newest ? { ...l, newest: newest.number } : l));
  const file = links.find((l) => l.follows && !l.gone) ?? links[0]!;
  // The dialog keeps the version it's about: once that's replaced, the list has a newer one.
  const pick = (v: FileVersion) =>
    getBackend().then((b) => b.orgFilePick()).then((picked) => picked && setAsk({ what: 'replace', picked, newest: v }), (e: unknown) => act.toast(errorText(e), 'error'));
  const close = () => setAsk(null);
  const broken = (l: PublicLink) => Number(!!flags.get(l.id)?.includes('broken'));
  const part = (what: string, read: { error?: unknown; loading: boolean }, body: ReactNode) => (read.loading ? <Working /> : read.error !== undefined ? <RunErrorFor what={what} error={read.error} org={org} onRetry={() => setN(n + 1)} /> : body);
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: `1px solid ${t.divider}` }}>
        <SecondaryButton onClick={onBack} style={{ height: 28 }}><ArrowLeft size={13} strokeWidth={2} aria-hidden /> Links</SecondaryButton>
        <h2 style={{ flex: '1 1 160px', minWidth: 0, margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{file.title}</h2>
        {here && !links.some((l) => isOpen(l) && l.follows) && <ToolButton Icon={Link2} onClick={() => setAsk({ what: 'new' })}>New link…</ToolButton>}
        {here && <ToolButton Icon={FileUp} disabled={!newest} onClick={() => newest && void pick(newest)} title="Adds a version. The address stays the same">Replace the file…</ToolButton>}
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 20, padding: '14px 18px 20px' }}>
        <Facts rows={[['File', [typeText(newest?.type ?? file.type), formatBytes(newest?.size ?? file.size), newest && `version ${newest.number}`].filter(Boolean).join(', ')], ['Kept in', whereOf(file, found.libraries)], ['Owner', file.owner && `${file.owner}${file.ownerOff ? ' (inactive)' : ''}`]]} />
        {/* What has to be done comes first. */}
        {[...links].sort((a, b) => broken(b) - broken(a)).map((l) => <LinkCard key={l.id} l={l} many={links.filter((x) => !x.gone).length} flags={flags.get(l.id) ?? []} opens={opens.value?.get(l.id)} mail={mail} onAsk={(what) => setAsk({ what, link: l })} />)}
        <Section title="Where it’s used"><LookInEmails mail={mail} /></Section>
        {here && (
          <Section title="Versions" aside="A new version keeps the address">
            {part('its versions', versions, <Grid head={['Version', 'Added', 'By', 'Type', 'Size', 'What changed']} right={[0]} rows={(versions.value ?? []).map((v) => ({ key: v.id, cells: [v.number, when(v.made), v.by, typeText(v.type), formatBytes(v.size), <span key="w" title={v.why}>{v.why}</span>] }))} />)}
          </Section>
        )}
        {here && (
          <Section title="Who has it inside Salesforce" aside="This changes nothing for people with a public address">
            {part('who has it', shares, <Grid head={['Shared with', 'What it is', 'They may']} rows={(shares.value ?? []).map((s) => ({ key: s.id, cells: [<span key="n" title={s.name}>{s.name}</span>, s.what, s.may] }))} />)}
          </Section>
        )}
      </div>
      {ask?.what === 'end' && <EndDialog org={org} link={ask.link} me={found.me} mail={mail} onClose={close} onDone={onChanged} />}
      {ask?.what === 'delete' && <DeleteDialog org={org} link={ask.link} me={found.me} mail={mail} onClose={close} onDone={onChanged} />}
      {ask?.what === 'follow' && <FollowDialog org={org} link={ask.link} me={found.me} mail={mail} onClose={close} onDone={onChanged} />}
      {ask?.what === 'new' && <NewLinkDialog org={org} libraries={found.libraries} file={{ id: file.file, version: newest?.id || file.newestId, title: file.title, type: file.type, size: file.size, library: file.library, owner: file.owner }} onClose={close} onMade={onChanged} />}
      {ask?.what === 'replace' && <ReplaceDialog org={org} file={file} newest={ask.newest} links={links} me={found.me} mail={mail} first={ask.picked} onClose={close} onDone={onChanged} />}
    </>
  );
}

const opened = (o: Opens) => [`${o.looked.toLocaleString()} looked at its page`, `${count(o.downloaded, 'download', 'downloads')}`, ...(o.own ? [`${o.own.toLocaleString()} of these by people signed in to this org`] : [])].join(', ');

function LinkCard({ l, many, flags, opens, mail, onAsk }: { l: PublicLink; many: number; flags: Flag[]; opens?: Opens; mail: Mail; onAsk: (what: 'end' | 'delete' | 'follow') => void }) {
  const { t } = useUi();
  const used = mail.uses?.by.get(keyOf(l)) ?? [];
  const own = ownUses(l, mail.uses);
  const names = (items: Item[]) => named(items.map((i) => i.name));
  return (
    <section aria-label={`Link made on ${day(l.made)}`} style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '12px 14px', border: `1px solid ${t.divider}`, borderRadius: t.cardRadius }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '4px 12px' }}>
        <strong style={{ fontSize: 13, fontWeight: 600 }}>Link made on {day(l.made)}{l.by && ` by ${l.by}`}</strong>
        {flags.length ? flags.map((f) => <Badge key={f} tone={flagOf(f).tone}>{flagOf(f).label}</Badge>) : <Badge tone="green">Open to anybody</Badge>}
      </div>
      {flags.filter((f) => f !== 'broken').map((f) => (f === 'gone' || f === 'pinned' ? <Note key={f} tone={f === 'gone' ? 'red' : 'amber'}>{sayFlag(f, l, many)}</Note> : <Hint key={f}>{sayFlag(f, l, many)}</Hint>))}
      {!isOpen(l) && used.length > 0 && <Note tone="red">{names(used)} still {used.length === 1 ? 'has' : 'have'} this address, and it opens nothing. Put another one there.</Note>}
      {isOpen(l) && own.old.length > 0 && <Note tone="red">{names(own.old)} {own.old.length === 1 ? 'has' : 'have'} the address of the file itself from before it was replaced. It opens nothing any more: put the page’s address there.</Note>}
      {isOpen(l) && l.follows && own.now.length > 0 && <Note tone="amber">{names(own.now)} {own.now.length === 1 ? 'has' : 'have'} the address of the file itself. It stops working as soon as the file is replaced: put the page’s address there.</Note>}
      {/* Above each other, not in the list below: they're long, and the window may be small. */}
      {([['Page with a preview', l.page, 'the page’s address'], ['The file itself', l.direct, 'the file’s own address']] as const).map(([label, url, what]) => (
        <div key={label}><span style={{ fontSize: 12, fontWeight: 600, color: t.text2 }}>{label}</span><Address url={url} what={what} /></div>
      ))}
      {l.direct && l.follows && isOpen(l) && <Hint>Give people the page’s address. The file’s own address changes with each new version, and the one from before stops working.</Hint>}
      <Facts
        rows={[
          ['Gives people', l.follows ? 'Always the newest version' : `Version ${l.number}`],
          ['Opened', l.opened ? <span key="o" title="Salesforce counts a download through the file’s own address twice">{count(l.opened, 'time', 'times')}, last on {day(l.last)}{opens && `. ${opened(opens)}`}</span> : 'Never'],
          [ended(l) ? 'Ended' : 'Ends', l.ends ? day(l.ends) : 'Never'],
          ['In emails', !mail.uses ? 'Not looked yet' : used.length ? used.map((i) => `${i.name} (${kindOf(i.type)}, ${i.space.name})`).join(' · ') : 'In none that was read'],
        ]}
      />
      {!l.gone && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {!l.follows && <SecondaryButton onClick={() => onAsk('follow')} style={{ height: 28, fontSize: 12.5 }}>Follow new versions…</SecondaryButton>}
          <SecondaryButton onClick={() => onAsk('end')} style={{ height: 28, fontSize: 12.5 }}>Change its end…</SecondaryButton>
          <SecondaryButton danger onClick={() => onAsk('delete')} style={{ height: 28, fontSize: 12.5 }}>Delete the link…</SecondaryButton>
        </div>
      )}
    </section>
  );
}
