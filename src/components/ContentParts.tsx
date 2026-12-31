// What the tabs of the Marketing Content page share: reading an org's content once,
// an email as people see it, and the button that publishes.

import { ImageDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { decoded, EMAIL, FORM, fieldsOf, FRAGMENT, KINDS, publishBodies, SMS, type Body, type Channel, type Doc, type Item } from '../lib/cms';
import { checkItem, checkLanguages, type Around, type Problem } from '../lib/cms-check';
import { loadFlows, loadList, loadSetting, loadTexts, type Flows, type List, type Setting, type Texts } from '../lib/cms-load';
import { CMS, filled, framePage, hasDark, htmlOf, pictureAddresses, smsParts } from '../lib/cms-preview';
import { each } from '../lib/direct';
import { errorText, type Org } from '../lib/types';
import { useUi } from '../theme/theme';
import { useWidth } from './AnalyzerResults';
import { DialogTitle } from './BackupParts';
import { Footer, Modal } from './Dialogs';
import { cancelled, type Send } from './Direct';
import { ErrorAlert, ToolButton } from './Page';
import { Select, Tabs } from './Panels';
import { PrimaryButton, SecondaryButton, Spinner } from './ui';

/** More than this is read only after asking: it's one request each. */
const AUTO = 1000;

export interface Content {
  list: List | null;
  error: unknown;
  texts: Texts;
  /** Every item was read, or refused. */
  complete: boolean;
  done: number;
  /** True while there's too much to read without asking. */
  waiting: boolean;
  readAll: () => void;
  setting: Setting | null;
  flows: Flows | null;
  flowError: unknown;
  /** Reads some items again, after a change. */
  again: (ids: readonly string[]) => Promise<void>;
}
const NOTHING: Texts = { docs: new Map(), unread: new Map() };

/** Everything the page knows about one org. `tick` reads it all again. */
export function useContent(org: Org, tick: number): Content {
  const [list, setList] = useState<List | null>(null);
  /** The list whose texts are read: a change re-reads only its own items. */
  const [toRead, setToRead] = useState<List | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [texts, setTexts] = useState<Texts>(NOTHING);
  const [done, setDone] = useState(0);
  const [complete, setComplete] = useState(false);
  const [asked, setAsked] = useState(false);
  const [setting, setSetting] = useState<Setting | null>(null);
  const [flows, setFlows] = useState<Flows | null>(null);
  const [flowError, setFlowError] = useState<unknown>(null);
  const waiting = !!list && list.items.length > AUTO && !asked;

  useEffect(() => {
    let stop = false;
    setError(null);
    setComplete(false);
    setDone(0);
    loadList(org).then(
      (l) => {
        if (stop) return;
        setList(l);
        setToRead(l);
      },
      (e: unknown) => !stop && setError(e),
    );
    void loadSetting(org).then((x) => !stop && setSetting(x));
    return () => {
      stop = true;
    };
  }, [org.username, tick]);

  // The texts first: they're what people look at. The flows after that.
  useEffect(() => {
    if (!toRead || waiting) return;
    let stop = false;
    const over = () => stop;
    void loadTexts(org, toRead.items, (t, n) => (setTexts(t), setDone(n)), over).then((t) => {
      if (stop) return;
      setTexts(t);
      setDone(toRead.items.length);
      setComplete(true);
      setFlowError(null);
      loadFlows(org, over).then((f) => !stop && setFlows(f), (e: unknown) => !stop && setFlowError(e));
    });
    return () => {
      stop = true;
    };
  }, [toRead, waiting]);

  const again = async (ids: readonly string[]) => {
    const fresh = await loadList(org);
    const got = await loadTexts(org, fresh.items.filter((i) => ids.includes(i.id)), () => {}, () => false);
    setList(fresh);
    setTexts((t) => ({ docs: new Map([...t.docs, ...got.docs]), unread: new Map([...t.unread, ...got.unread]) }));
  };
  return { list, error, texts, complete, done, waiting, readAll: () => setAsked(true), setting, flows, flowError, again };
}

export const blockFinder = (items: readonly Item[], docs: ReadonlyMap<string, Doc>) => {
  const by = new Map(items.filter((i) => i.type === FRAGMENT).map((i) => [i.key, i.id]));
  return (key: string): Body | null => docs.get(by.get(key) ?? '')?.body ?? null;
};

/** What's wrong with each item that was read. */
export function useProblems(org: Org, c: Content): Map<string, Problem[]> {
  return useMemo(() => {
    const items = c.list?.items ?? [];
    const around: Around = { instanceUrl: org.instanceUrl, orgId: org.orgId, graphs: c.setting?.graphs ?? null, blockOf: blockFinder(items, c.texts.docs) };
    const languages = c.complete ? checkLanguages(items, c.texts.docs, around) : new Map<string, Problem[]>();
    return new Map(items.flatMap((i) => {
      const d = c.texts.docs.get(i.id);
      return d ? [[i.id, [...checkItem(i, d, around), ...(languages.get(i.id) ?? [])]] as const] : [];
    }));
  }, [org, c.list, c.texts, c.complete, c.setting]);
}

/* ---- An email as people see it ---- */

export interface Looks {
  width: 'desktop' | 'phone';
  dark: 'light' | 'dark';
}
/** Pictures got while the app runs, by org and address. A refused one is asked again. */
const gotBefore = new Map<string, string>();

/** The pictures of some HTML, once the person asks for them. */
export function usePictures(org: Org, html: string, channels: readonly Channel[], on: boolean) {
  const [got, setGot] = useState<{ of: string; pictures: Map<string, string>; refused: [string, string][]; busy: boolean } | null>(null);
  useEffect(() => {
    if (!on) return;
    let stop = false;
    const pictures = new Map<string, string>();
    const refused: [string, string][] = [];
    const show = (busy: boolean) => !stop && setGot({ of: html, pictures: new Map(pictures), refused: [...refused], busy });
    show(true);
    void (async () => {
      const b = await getBackend();
      await each(
        pictureAddresses(html), 4,
        async (at) => {
          const kept = `${org.username} ${at}`;
          // A key, or the address the editor uses for one: this org's own picture.
          const key = at.startsWith(CMS) ? at.slice(CMS.length) : (/^\/cms\/media\/(MC\w+)/.exec(at)?.[1] ?? '');
          try {
            const data = gotBefore.get(kept) ?? (key ? await b.contentPicture(org.target, key, channels.map((c) => c.id)) : await b.webPicture(decoded(at)));
            gotBefore.set(kept, data);
            pictures.set(at, data);
          } catch (e) {
            refused.push([at, errorText(e)]);
          }
          show(true);
        },
        () => stop,
      );
      show(false);
    })();
    return () => {
      stop = true;
    };
  }, [org.username, html, on]);
  return on && got?.of === html ? got : null;
}

const WIDE = 700;
const NARROW = 375;

/** The email in a frame where nothing runs, loads or opens. An SMS as a message. */
export function Preview({ org, item, doc, channels, blockOf, looks, pictures, height = 560 }: { org: Org; item: Pick<Item, 'type' | 'name'>; doc: Doc; channels: readonly Channel[]; blockOf: (key: string) => Body | null; looks: Looks; pictures: boolean; height?: number }) {
  const { t } = useUi();
  const [box, width] = useWidth(600);
  const html = useMemo(() => (item.type === SMS ? '' : filled(htmlOf(doc.body, blockOf), fieldsOf(doc.body))), [doc, item.type, blockOf]);
  const loaded = usePictures(org, html, channels, pictures);
  const source = useMemo(() => framePage(html, looks.dark === 'dark', loaded?.pictures), [html, looks.dark, loaded?.pictures]);
  const muted = { fontSize: 12, lineHeight: 1.5, color: t.text2, overflowWrap: 'anywhere' as const };
  if (item.type === SMS) {
    const message = filled(String(doc.body.messageContent ?? ''), fieldsOf(doc.body)).replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    const { characters, parts, unicode } = smsParts(message);
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div dir="auto" style={{ alignSelf: 'flex-start', maxWidth: 300, padding: '10px 14px', borderRadius: 16, background: t.codeBg, fontSize: 13.5, lineHeight: 1.45, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{message || 'Nothing in it.'}</div>
        <span style={muted}>
          {characters} characters, {parts === 1 ? 'one message' : `sent and paid as ${parts} messages`}
          {unicode ? '. Its letters or signs take more room than plain ones.' : '.'} Merge fields change the length.
        </span>
      </div>
    );
  }
  if (!html) return <span style={muted}>There’s nothing in it to show.</span>;
  const wanted = looks.width === 'phone' ? NARROW : WIDE;
  const scale = Math.min(1, (width || wanted) / wanted);
  return (
    <div ref={box} style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
      <div style={{ width: wanted * scale, height, margin: '0 auto', overflow: 'hidden', borderRadius: t.cardRadius, border: `1px solid ${t.divider}` }}>
        <iframe title={`Preview of ${item.name}`} sandbox="" srcDoc={source} style={{ width: wanted, height: height / scale, border: 0, transform: `scale(${scale})`, transformOrigin: '0 0', background: looks.dark === 'dark' ? '#1b1b1b' : '#fff' }} />
      </div>
      {loaded?.busy && <span role="status" style={{ ...muted, display: 'flex', alignItems: 'center', gap: 6 }}><Spinner size={11} /> Loading pictures…</span>}
      {!!loaded?.refused.length && (
        <details style={muted}>
          <summary>{loaded.refused.length === 1 ? 'A picture didn’t load' : `${loaded.refused.length} pictures didn’t load`}. People who get the email may not see {loaded.refused.length === 1 ? 'it' : 'them'} either.</summary>
          {loaded.refused.map(([at, why]) => <div key={at} style={{ marginTop: 4 }}>{at}: {why}</div>)}
        </details>
      )}
      {looks.dark === 'dark' && !hasDark(html) && item.type !== FORM && <span style={muted}>This email has no dark look of its own. Some apps turn its colors around by themselves, which can’t be shown here.</span>}
      {item.type === EMAIL && !doc.body.rawHtml && <span style={muted}>Put together from its blocks. Fonts, colors and spacing from the brand can differ in the real one.</span>}
    </div>
  );
}

export function LookBar({ looks, onLooks, pictures, onPictures }: { looks: Looks; onLooks: (l: Looks) => void; pictures: boolean; onPictures: () => void }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      <Tabs label="Width" items={[{ key: 'desktop', label: 'Desktop' }, { key: 'phone', label: 'Phone' }]} value={looks.width} onChange={(width) => onLooks({ ...looks, width })} />
      <Tabs label="Colors" items={[{ key: 'light', label: 'Light' }, { key: 'dark', label: 'Dark' }]} value={looks.dark} onChange={(dark) => onLooks({ ...looks, dark })} />
      <ToolButton Icon={ImageDown} disabled={pictures} onClick={onPictures} title="Asks each picture’s site for it, as opening the email does. That can count as an open.">
        {pictures ? 'Pictures on' : 'Load pictures'}
      </ToolButton>
    </div>
  );
}

/* ---- Publishing ---- */

/** Publishing is what people notice, so it always asks. `onDone` gets what went live. */
export function PublishButton({ items, org, send, onDone }: { items: readonly { id: string; name: string; space: string }[]; org: Org; send: Send; onDone: (ids: string[]) => void }) {
  const { t } = useUi();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [live, setLive] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const publish = async () => {
    setAsking(false);
    setBusy(true);
    setError(null);
    const done: string[] = [];
    try {
      // One workspace at a time: the ones before a refusal did go live.
      for (const body of publishBodies(items, 'Published with OreiOne')) {
        await send('POST', 'connect/cms/contents/publish', body);
        done.push(...(body.variantIds as string[]));
      }
      if (alive.current) setLive(true);
    } catch (e) {
      if (alive.current && !cancelled(e)) setError(done.length ? { kind: 'command', name: null, message: `${done.length} of ${items.length} were published, then Salesforce stopped: ${errorText(e)}` } : e);
    }
    if (alive.current) setBusy(false);
    if (done.length) onDone(done);
  };
  const count = items.length === 1 ? 'it' : `these ${items.length}`;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {live ? (
        <span role="status" style={{ fontSize: 12.5 }}>Salesforce is publishing {items.length === 1 ? 'it' : `all ${items.length}`} in {org.name}. That can take a minute.</span>
      ) : (
        <SecondaryButton disabled={busy || !items.length} onClick={() => setAsking(true)} style={{ alignSelf: 'flex-start' }}>
          {busy && <Spinner size={12} />} Publish {count} in {org.name}…
        </SecondaryButton>
      )}
      {error !== null && <ErrorAlert>{errorText(error)}</ErrorAlert>}
      {asking && (
        <Modal labelledBy="content-publish" onClose={() => setAsking(false)}>
          <DialogTitle id="content-publish" title={`Publish in ${org.name}?`} onClose={() => setAsking(false)} />
          <div style={{ padding: '0 24px', fontSize: 13, lineHeight: 1.5 }}>
            Flows that send {items.length === 1 ? 'it use' : 'these use'} the new version from now on.
            <Names names={items.map((i) => i.name)} />
            <span style={{ color: t.text2 }}>Older versions stay in Salesforce CMS.</span>
          </div>
          <Footer>
            <SecondaryButton onClick={() => setAsking(false)}>Cancel</SecondaryButton>
            <PrimaryButton onClick={() => void publish()}>Publish</PrimaryButton>
          </Footer>
        </Modal>
      )}
    </div>
  );
}

export function Names({ names }: { names: readonly string[] }) {
  return (
    <ul style={{ maxHeight: 200, overflowY: 'auto', margin: '8px 0', padding: '0 0 0 18px', overflowWrap: 'anywhere' }}>
      {names.map((n, i) => <li key={`${n} ${i}`}>{n}</li>)}
    </ul>
  );
}

/** Problems as a list: what, what to do, where. */
export function ProblemList({ problems }: { problems: readonly Problem[] }) {
  const { t, tone } = useUi();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, userSelect: 'text', WebkitUserSelect: 'text' }}>
      {problems.map((p) => (
        <div key={p.what} style={{ display: 'flex', gap: 10, fontSize: 12.5, lineHeight: 1.5 }}>
          <span style={{ flex: '0 0 34px', fontWeight: 600, color: tone(p.level === 'fix' ? 'red' : 'amber')[1] }}>{p.level === 'fix' ? 'Fix' : 'Look'}</span>
          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <strong style={{ fontWeight: 600 }}>{p.what}.</strong> <span style={{ color: t.text2 }}>{p.todo}</span>
            {p.at?.slice(0, 5).map((a) => <div key={a} dir="auto" style={{ fontFamily: t.mono, fontSize: 11.5, color: t.text2 }}>{a}</div>)}
            {(p.at?.length ?? 0) > 5 && <div style={{ fontSize: 11.5, color: t.text2 }}>and {p.at!.length - 5} more</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

export const Muted = ({ children }: { children: ReactNode }) => {
  const { t } = useUi();
  return <span style={{ fontSize: 12.5, lineHeight: 1.5, color: t.text2, overflowWrap: 'anywhere' }}>{children}</span>;
};

/* ---- Filters ---- */

export const kindsIn = (items: readonly Item[]) => Object.keys(KINDS).filter((k) => items.some((i) => i.type === k));
const spaceOptions = (items: readonly Item[]) => {
  const by = new Map(items.map((i) => [i.space.id, i.space]));
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ value: s.id, label: [...by.values()].filter((x) => x.name === s.name).length > 1 ? `${s.name} (${s.api})` : s.name }));
};
export function SpaceSelect({ items, value, onChange }: { items: readonly Item[]; value: string; onChange: (id: string) => void }) {
  return <Select label="Workspace" value={value} onChange={onChange} options={[{ value: '', label: 'All workspaces' }, ...spaceOptions(items)]} />;
}
export function KindSelect({ items, value, onChange }: { items: readonly Item[]; value: string; onChange: (type: string) => void }) {
  return <Select label="Kind" value={value} onChange={onChange} options={[{ value: '', label: 'All kinds' }, ...kindsIn(items).map((k) => ({ value: k, label: KINDS[k]!.many }))]} />;
}

const STATUS: Record<string, string> = { Revised: 'Published, with a newer draft' };
export const statusWords = (i: Pick<Item, 'status'>) => STATUS[i.status] ?? i.status;
