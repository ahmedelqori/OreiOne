// The Library of the Marketing Code page: all the code of a business unit, or of an org with Marketing
// Cloud Next, read once and kept on screen only. Find in it, check it all, look at its CloudPages, and
// compare versions.

import { ExternalLink, FileDown, FileInput, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Backend } from '../lib/backend';
import { getBackend } from '../lib/backend';
import { LEVELS, type Level } from '../lib/code-check';
import { BAD_COLUMNS, badCells, checkItem, compareItems, findIn, formSafety, KINDS, openCode, readActivities, readContent, readSnapshot, snapshotText, tablesIn, usedIn, worstFirst, type Bad, type Change, type FindWhat, type Item, type ItemKind, type OpenCode, type Part } from '../lib/code-library';
import { codePalette, codeVars } from '../lib/code-themes';
import { diffTexts, foldRows } from '../lib/diff';
import { highlightHtml, MAX_HIGHLIGHT } from '../lib/highlight';
import { readNext } from '../lib/code-next';
import type { McAccount, Raw } from '../lib/marketing';
import { plural } from '../lib/orgs';
import type { Cloud } from '../lib/page-groups';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { LEVEL_TONE, PlaceRow } from './MarketingCodeParts';
import { SignInFirst } from './MarketingGuide';
import { Failed, Title, type Asked } from './MarketingParts';
import { NoConnection, PickHint, Placeholder, ToolButton, useTableExport, Working } from './Page';
import { ago, Badge, SearchField, Section, Select, stamp, Tabs } from './Panels';
import { cut } from './TaskParts';
import { PrimaryButton, SecondaryButton, sheet, srOnly } from './ui';

/** Where code is read from: a business unit of Engagement, or a Salesforce org with Marketing Cloud Next. */
interface Where {
  key: string;
  label: string;
  account: string;
  org: Org | null;
}
const unitOf = (a: McAccount): Where => ({ key: `mc:${a.name}`, label: a.name, account: a.name, org: null });
const orgOf = (o: Org): Where => ({ key: `org:${o.username}`, label: o.name, account: '', org: o });

// Each list is asked for on its own, so one the package may not read doesn't take the others away.
const SOURCES: { key: string; label: string; read: (b: Backend, account: string) => Promise<{ items: Item[]; count: number }> }[] = [
  ...(['emails', 'blocks', 'messages', 'pages'] as const).map((kind) => ({ key: kind, label: { emails: 'Emails and templates', blocks: 'Blocks', messages: 'SMS, push and WhatsApp', pages: 'CloudPages and code resources' }[kind], read: async (b: Backend, account: string) => ({ ...(await b.marketingCodeContent(account, kind).then((r) => ({ items: readContent(r.items), count: Math.max(0, r.count - r.items.length) }))) }) })),
  ...[false, true].map((queries) => ({ key: queries ? 'queries' : 'scripts', label: queries ? 'Query activities' : 'Script activities', read: async (b: Backend, account: string) => b.marketingCodeActivities(account, queries).then((r) => ({ items: readActivities(r.items as Raw[], queries), count: Math.max(0, r.count - r.items.length) })) })),
];
interface Got {
  /** Where it's from: a Where's key, and its name in words. */
  from: string;
  account: string;
  next: boolean;
  /** The org's address, for Next. */
  home: string;
  at: string;
  items: Item[];
  errors: { label: string; error: unknown }[];
  /** How many Marketing Cloud has beyond what was read. */
  left: number;
}
type Step = (done: number, of: number) => void;
async function readAll(where: Where, onStep: Step, stop: () => boolean): Promise<Got> {
  const { account, org } = where;
  const base = { from: where.key, account: org?.name ?? where.label, next: !!org, home: org?.instanceUrl ?? '', left: 0 };
  if (org) {
    const r = await readNext(org, onStep, stop).catch((error: unknown) => ({ items: [], unread: [], error }));
    const errors = 'error' in r ? [{ label: 'all its content', error: r.error }] : r.unread.map((u) => ({ label: plural(u.count, 'thing', 'things'), error: { kind: 'command', name: null, message: u.why } }));
    return { ...base, at: new Date().toISOString(), items: r.items, errors };
  }
  const b = await getBackend();
  let n = 0;
  const step = () => onStep(++n, SOURCES.length);
  const got = await Promise.all(
    SOURCES.map((s) =>
      s.read(b, account).then(
        (r) => (step(), { ...r, error: null as unknown, label: s.label }),
        (error: unknown) => (step(), { items: [] as Item[], count: 0, error, label: s.label }),
      ),
    ),
  );
  return { ...base, at: new Date().toISOString(), items: got.flatMap((g) => g.items), errors: got.filter((g) => g.error !== null), left: got.reduce((n, g) => n + g.count, 0) };
}

const VIEWS = [
  { key: 'find', label: 'Find' },
  { key: 'check', label: 'Check all' },
  { key: 'pages', label: 'CloudPages' },
  { key: 'versions', label: 'Versions' },
] as const;
type View = (typeof VIEWS)[number]['key'];
interface Shown {
  item: Item;
  part?: string;
  line?: number;
}

export function LibraryTab({ cloud, visible, accounts, org, onOpen }: { cloud: Cloud; visible: boolean; accounts: Asked<McAccount[]>; org: Org | null; onOpen: (o: OpenCode) => void }) {
  const { t } = useUi();
  const { s } = useStore();
  const [name, setName] = useState('');
  const [got, setGot] = useState<Got | null>(null);
  const [busy, setBusy] = useState<[done: number, of: number] | null>(null);
  const [view, setView] = useState<View>('find');
  const [shown, setShown] = useState<Shown | null>(null);
  const asked = useRef(0);
  const all = cloud === 'next' ? (org ? [orgOf(org)] : []) : (accounts.data ?? []).map(unitOf);
  const where = all.find((a) => a.key === name) ?? all[0] ?? null;
  const read = async () => {
    if (!where) return;
    const turn = ++asked.current;
    setBusy([0, 0]);
    try {
      const next = await readAll(where, (...n) => asked.current === turn && setBusy(n), () => asked.current !== turn);
      if (asked.current === turn) {
        setGot(next);
        setShown(null);
      }
    } finally {
      if (asked.current === turn) setBusy(null);
    }
  };
  // What another place has isn't this one's. That goes for a read that hasn't ended, too.
  const here = got && got.from === where?.key ? got : null;
  const key = where?.key;
  useEffect(() => {
    asked.current++;
    setBusy(null);
    setShown(null);
  }, [key]);
  // Nothing came, not even a list: there's nothing to look in, and an empty list would look like proof.
  const nothing = !!here && !here.items.length && here.errors.length > 0 && new Set(here.errors.map((e) => errorText(e.error))).size === 1;
  const views = here?.next ? VIEWS.filter((v) => v.key !== 'pages') : [...VIEWS];
  const at = views.some((v) => v.key === view) ? view : 'find';
  if (!where)
    return (
      <div style={{ ...sheet(t), flex: 1 }}>
        {cloud === 'next' ? <NoConnection what="see its code" /> : <SignInFirst accounts={accounts}>For the emails, blocks, messages, CloudPages, scripts and queries of a business unit. Sign in to it first. Its package needs Read under Documents and Images and under Automations. Write works without it.</SignInFirst>}
      </div>
    );
  return (
    <>
      <div style={{ ...sheet(t), flex: '1.1 1 0' }}>
        <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 14px' }}>
          {all.length > 1 ? <Select label="Where the code is" value={where.key} onChange={setName} width={230} options={all.map((a) => ({ value: a.key, label: a.label }))} /> : <strong style={{ ...cut, flex: '0 1 auto', fontSize: 13, fontWeight: 600 }}>{where.label}</strong>}
          <span style={{ flex: '1 1 60px', minWidth: 0, fontSize: 12, color: t.text2 }}>{here && !nothing && busy === null && `${plural(here.items.length, 'thing', 'things')}, read ${ago(here.at)}`}</span>
          {here && <ToolButton Icon={RefreshCw} disabled={busy !== null} onClick={() => void read()}>Read again</ToolButton>}
        </div>
        {busy !== null && <div style={{ padding: '0 14px 10px' }}><Working /><Hint>{!busy[1] ? 'Reading the lists…' : where.org ? `Reading the code: ${busy[0].toLocaleString()} of ${plural(busy[1], 'thing', 'things')}.` : `Reading the code: ${busy[0]} of ${busy[1]} lists. A big account takes a minute or two.`}</Hint></div>}
        {!here && busy === null && (
          <div style={{ padding: '0 0 16px' }}>
            <PickHint title={`Read the code of ${where.org?.name ?? where.label}`}>{where.org ? 'Emails, templates, blocks, SMS and WhatsApp messages of the workspaces you’re a member of, one request each.' : 'Emails, templates, blocks, SMS, push and WhatsApp messages, CloudPages, code resources, scripts and queries.'} It only reads, and what it read is gone when you close OreiOne.</PickHint>
            <div style={{ padding: '0 18px' }}><PrimaryButton onClick={() => void read()} style={{ height: 28, fontSize: 12.5 }}>Read it</PrimaryButton></div>
          </div>
        )}
        {here && nothing && <div style={{ ...scroll, padding: '4px 14px 14px' }}><Failed error={here.errors[0].error} onRetry={() => void read()} /></div>}
        {here && !nothing && (
          <>
            <div style={{ flex: '0 0 auto', padding: '0 14px', borderBottom: `1px solid ${t.divider}` }}>
              <Tabs line items={views} value={at} onChange={setView} label="Library" />
            </div>
            {(here.errors.length > 0 || here.left > 0) && (
              <div style={{ flex: '0 0 auto', maxHeight: 210, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 14px 0' }}>
                {[...new Set(here.errors.map((e) => errorText(e.error)))].map((why) => <Note key={why} tone="amber">Missing here: {here.errors.filter((e) => errorText(e.error) === why).map((e) => e.label).join(', ')}. {why}</Note>)}
                {here.left > 0 && <Note tone="amber">{plural(here.left, 'more thing isn’t', 'more things aren’t')} read: OreiOne stops at 3,000 of each kind.</Note>}
              </div>
            )}
            {at === 'find' && <Find key={here.from} got={here} shown={shown} onShow={setShown} />}
            {at === 'check' && <CheckAll key={here.at} got={here} visible={visible} shown={shown} onShow={setShown} />}
            {at === 'pages' && <Pages got={here} shown={shown} onShow={setShown} />}
            {at === 'versions' && <Versions key={`v${here.at}`} got={here} places={here.next ? s.orgs.filter((o) => o.username !== where.org?.username).map(orgOf) : (accounts.data ?? []).map(unitOf).filter((a) => a.key !== here.from)} />}
          </>
        )}
      </div>
      {here && !nothing && at !== 'versions' && (
        <div style={{ ...sheet(t), flex: '1 1 0' }}>
          {shown ? <One key={`${shown.item.kind}${shown.item.id}${shown.item.key}`} shown={shown} items={here.items} onShow={setShown} onOpen={onOpen} /> : <PickHint title="Pick something on the left">{here.next ? 'Its code shows here, with where its merge fields come from.' : 'Its code shows here, with the data extensions it uses.'}</PickHint>}
        </div>
      )}
    </>
  );
}

const scroll = { flex: '1 1 auto', minHeight: 0, overflowY: 'auto' } as const;
const WHAT: { value: FindWhat; label: string }[] = [
  { value: 'text', label: 'Any text' },
  { value: 'function', label: 'A function' },
  { value: 'table', label: 'A data extension' },
  { value: 'link', label: 'A link' },
];
const DRAWN = 400;

function Row({ on, onClick, title, sub, children }: { on: boolean; onClick: () => void; title: string; sub: ReactNode; children?: ReactNode }) {
  const { t } = useUi();
  return (
    <button type="button" className={on ? undefined : 'od-act'} aria-pressed={on} title={title} onClick={onClick} style={{ width: '100%', display: 'block', padding: '6px 8px', border: 0, borderRadius: t.rowRadius, background: on ? t.codeBg : 'transparent', color: t.text, fontSize: 13, textAlign: 'left' }}>
      <span style={{ ...cut, display: 'block' }}>{title}</span>
      <span style={{ display: 'block', fontSize: 11.5, lineHeight: 1.45, color: t.text2 }}>{sub}</span>
      {children}
    </button>
  );
}
const about = (i: Item) => [KINDS[i.kind].one, i.folder, i.modified && `changed ${ago(i.modified)}`].filter(Boolean).join(' · ');

function Find({ got, shown, onShow }: { got: Got; shown: Shown | null; onShow: (s: Shown) => void }) {
  const { t, tone } = useUi();
  const [q, setQ] = useState('');
  const [what, setWhat] = useState<FindWhat>('text');
  const [kind, setKind] = useState<ItemKind | 'all'>('all');
  const kinds = useMemo(() => [...new Set(got.items.map((i) => i.kind))], [got]);
  const items = useMemo(() => (kind === 'all' ? got.items : got.items.filter((i) => i.kind === kind)), [got, kind]);
  const found = useMemo(() => findIn(items, q, what), [items, q, what]);
  const byName = useMemo(() => (q.trim() ? items.filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase())) : items), [items, q]);
  const [bg] = tone('amber');
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', gap: 8, padding: '10px 14px' }}>
        <div style={{ flex: '1 1 150px', minWidth: 0 }}><SearchField value={q} onChange={setQ} placeholder="Find in the code" width="100%" /></div>
        <Select label="What to find" value={what} onChange={setWhat} options={got.next ? WHAT.filter((w) => w.value !== 'table').map((w) => (w.value === 'function' ? { ...w, label: 'A helper or function' } : w)) : WHAT} width={140} />
        <Select label="Kind" value={kind} onChange={setKind} width={130} options={[{ value: 'all', label: 'Everything' }, ...kinds.map((k) => ({ value: k, label: KINDS[k].many }))]} />
      </div>
      <div style={{ ...scroll, padding: '0 6px 10px' }}>
        {q.trim() ? (
          <>
            <div role="status" style={{ padding: '2px 8px 6px' }}><Hint>{found.hits.length ? `${found.more ? 'The first ' : ''}${plural(found.hits.length, 'place', 'places')} in ${plural(found.items, 'thing', 'things')}.` : 'The code that was read doesn’t have this.'}</Hint></div>
            {found.hits.slice(0, DRAWN).map((h, i) => (
              <Row key={i} on={shown?.item === h.item && shown.part === h.part.name && shown.line === h.line} onClick={() => onShow({ item: h.item, part: h.part.name, line: h.line })} title={h.item.name} sub={`${KINDS[h.item.kind].one} · ${h.part.name}, line ${h.line}`}>
                <span style={{ ...cut, display: 'block', marginTop: 2, fontFamily: t.mono, fontSize: 11.5 }}>{h.shown.slice(0, h.at)}<mark style={{ background: bg, color: 'inherit', borderRadius: 2 }}>{h.shown.slice(h.at, h.at + h.length)}</mark>{h.shown.slice(h.at + h.length)}</span>
              </Row>
            ))}
            {what === 'text' && byName.length > 0 && <div style={{ padding: '10px 8px 4px' }}><Hint>With this in the name</Hint></div>}
            {what === 'text' && byName.slice(0, 50).map((i) => <Row key={`${i.kind}${i.id}${i.key}`} on={false} onClick={() => onShow({ item: i })} title={i.name} sub={about(i)} />)}
          </>
        ) : (
          <>
            {items.slice(0, DRAWN).map((i) => <Row key={`${i.kind}${i.id}${i.key}`} on={shown?.item === i} onClick={() => onShow({ item: i })} title={i.name} sub={about(i)} />)}
            {items.length > DRAWN && <Placeholder>The first {DRAWN} of {items.length.toLocaleString()}. Search to find another.</Placeholder>}
            {!items.length && <Placeholder>{got.errors.length ? 'Nothing could be read.' : got.next && kind === 'all' ? 'There’s no code in the workspaces you’re a member of.' : 'There’s no code of this kind here.'}</Placeholder>}
          </>
        )}
      </div>
    </>
  );
}

function CheckAll({ got, visible, shown, onShow }: { got: Got; visible: boolean; shown: Shown | null; onShow: (s: Shown) => void }) {
  const { t } = useUi();
  const { save } = useTableExport(() => {});
  const [bad, setBad] = useState<Bad[]>([]);
  const [done, setDone] = useState(0);
  const [level, setLevel] = useState<Level | 'all'>('all');
  // A few at a time, so the page never stands still.
  useEffect(() => {
    if (!visible || done >= got.items.length) return;
    const id = setTimeout(() => {
      const out: Bad[] = [];
      const until = performance.now() + 30;
      let n = done;
      while (n < got.items.length && performance.now() < until) out.push(...checkItem(got.items[n++], got.home));
      if (out.length) setBad((b) => [...b, ...out]);
      setDone(n);
    }, 0);
    return () => clearTimeout(id);
  }, [visible, done, got]);
  const ready = done >= got.items.length;
  const sorted = useMemo(() => (ready ? worstFirst(bad) : []), [bad, ready]);
  const list = level === 'all' ? sorted.filter((b) => b.finding.level !== 'tip') : sorted.filter((b) => b.finding.level === level);
  const count = (l: Level) => sorted.filter((b) => b.finding.level === l).length;
  if (!ready) return <div style={{ padding: 14 }}><Working /><Hint>Checking {done.toLocaleString()} of {got.items.length.toLocaleString()}…</Hint></div>;
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 14px' }}>
        <Select label="How bad" value={level} onChange={setLevel} width={190} options={[{ value: 'all', label: 'All but tips' }, ...LEVELS.map((l) => ({ value: l.key, label: plural(count(l.key), l.one, l.many).replace(/^./, (c) => c.toUpperCase()) }))]} />
        <span style={{ flex: '1 1 40px' }} />
        <ToolButton Icon={FileDown} disabled={!sorted.length} title="Everything found, with tips, and without the code itself" onClick={() => void save('excel', `Code check ${got.account}`, BAD_COLUMNS, badCells(sorted))}>Save for Excel</ToolButton>
      </div>
      <div style={{ ...scroll, padding: '0 10px 12px' }}>
        {count('secret') > 0 && level === 'all' && <div style={{ padding: '0 4px 8px' }}><Note tone="red">{plural(count('secret'), 'secret is', 'secrets are')} written in the code. Whoever could read this code had {count('secret') === 1 ? 'it' : 'them'}, so change {count('secret') === 1 ? 'it' : 'them'} in the system {count('secret') === 1 ? 'it opens' : 'they open'}.</Note></div>}
        {list.slice(0, DRAWN).map((b, i) => (
          <PlaceRow key={i} at={{ from: 0, to: 0 }} onShow={() => onShow({ item: b.item, part: b.part.name, line: b.line })} tone={LEVEL_TONE[b.finding.level]}>
            <strong style={{ fontWeight: 600, textDecoration: shown?.item === b.item && shown.line === b.line ? 'underline' : undefined }}>{b.item.name}</strong> <span style={{ color: t.text2 }}>{[KINDS[b.item.kind].one, b.part.name].filter((x, n, all) => all.indexOf(x) === n).join(', ')}, line {b.line}</span><br />{b.finding.message}
          </PlaceRow>
        ))}
        {list.length > DRAWN && <Placeholder>The first {DRAWN} of {list.length.toLocaleString()}. The Excel file has them all.</Placeholder>}
        {!list.length && <Placeholder>{level === 'all' ? `Nothing bad was found in ${plural(got.items.length, 'thing', 'things')}. The checks read the code and don’t run it.` : 'None of these.'}</Placeholder>}
      </div>
    </>
  );
}

const LIVE = { never: { label: 'Not published', tone: 'gray' }, same: { label: 'Published', tone: 'green' }, changed: { label: 'Changed since it was published', tone: 'amber' }, maybe: { label: 'Published, maybe changed since', tone: 'amber' } } as const;

function Pages({ got, shown, onShow }: { got: Got; shown: Shown | null; onShow: (s: Shown) => void }) {
  const pages = useMemo(() => got.items.filter((i) => i.kind === 'page' || i.kind === 'resource').map((item) => ({ item, unsafe: item.parts.flatMap((p) => formSafety(p.text) ?? []).filter((x) => !x.ok).length })).sort((a, b) => b.unsafe - a.unsafe), [got]);
  return (
    <>
      <div style={{ flex: '0 0 auto', padding: '10px 14px 6px' }}><Hint>Marketing Cloud’s API can’t publish a page. New content is only served after somebody publishes it in CloudPages.</Hint></div>
      <div style={{ ...scroll, padding: '0 6px 10px' }}>
        {pages.map(({ item, unsafe }) => (
          <Row key={item.id} on={shown?.item === item} onClick={() => onShow({ item })} title={item.name} sub={[KINDS[item.kind].one, item.folder, item.url].filter(Boolean).join(' · ')}>
            <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
              {item.live && <Badge tone={LIVE[item.live].tone}>{LIVE[item.live].label}</Badge>}
              {unsafe > 0 && <Badge tone="red">{plural(unsafe, 'risk', 'risks')} with what people type</Badge>}
            </span>
          </Row>
        ))}
        {!pages.length && <Placeholder>{got.errors.length ? 'The CloudPages couldn’t be read.' : 'This business unit gives no CloudPages. Pages made in the old Microsites aren’t in its API.'}</Placeholder>}
      </div>
    </>
  );
}

/** Code that can be read and copied, with a line marked. */
function CodeBlock({ code, line }: { code: string; line?: number }) {
  const { s } = useStore();
  const { t, dark, tone } = useUi();
  const mark = useRef<HTMLDivElement>(null);
  const pal = codePalette(s.settings.codeTheme, dark);
  const html = useMemo(() => (code.length <= MAX_HIGHLIGHT ? highlightHtml(code, 'mc') : null), [code]);
  useEffect(() => {
    mark.current?.scrollIntoView({ block: 'center' });
  }, [line, code]);
  const style = { margin: 0, padding: '10px 14px', fontFamily: t.mono, fontSize: 12, lineHeight: '18px', whiteSpace: 'pre', userSelect: 'text', WebkitUserSelect: 'text' } as const;
  return (
    <div className="od-editor" style={{ position: 'relative', width: 'max-content', minWidth: '100%', ...codeVars(pal), color: pal.fg || t.text, background: pal.bg || undefined }}>
      {line !== undefined && <div ref={mark} aria-hidden style={{ position: 'absolute', left: 0, right: 0, top: 10 + (line - 1) * 18, height: 18, background: tone('amber')[0], opacity: 0.6 }} />}
      {html !== null ? <pre style={{ ...style, position: 'relative' }} dangerouslySetInnerHTML={{ __html: html }} /> : <pre style={{ ...style, position: 'relative' }}>{code}</pre>}
    </div>
  );
}

function One({ shown, items, onShow, onOpen }: { shown: Shown; items: Item[]; onShow: (s: Shown) => void; onOpen: (o: OpenCode) => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const { item } = shown;
  const [picked, setPicked] = useState(shown.part ?? item.parts[0]?.name ?? '');
  useEffect(() => {
    if (shown.part) setPicked(shown.part);
  }, [shown]);
  const part: Part | undefined = item.parts.find((p) => p.name === picked) ?? item.parts[0];
  const facts = useMemo(() => {
    const tables = new Map<string, { name: string; reads: boolean; writes: boolean }>();
    for (const p of item.parts) for (const u of tablesIn(p.text, item.kind, item.fills)) {
      const x = tables.get(u.name.toLowerCase()) ?? { name: u.name, reads: false, writes: false };
      tables.set(u.name.toLowerCase(), { ...x, reads: x.reads || u.reads, writes: x.writes || u.writes });
    }
    return { tables: [...tables.values()], safety: item.kind === 'page' || item.kind === 'resource' ? item.parts.flatMap((p) => formSafety(p.text) ?? []) : [], used: usedIn(item, items) };
  }, [item, items]);
  const named = (list: typeof facts.tables) => list.map((x) => x.name).join(', ');
  const reads = facts.tables.filter((x) => x.reads);
  const writes = facts.tables.filter((x) => x.writes);
  return (
    <>
      <Title sub={about(item)} aside={part && <ToolButton Icon={FileInput} onClick={() => onOpen(openCode(item, part))} title="Try it and change a copy under Write. Marketing Cloud keeps its own">Open in Write</ToolButton>}>{item.name}</Title>
      <div style={{ flex: '0 1 auto', maxHeight: '45%', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 18px', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.5 }}>
        {item.key && <span style={{ overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}><span style={{ color: t.text2 }}>{item.cloud ? 'Content key:' : 'Customer key:'}</span> {item.key}</span>}
        {(item.kind === 'page' || item.kind === 'resource') && (
          <>
            <span style={{ overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}><span style={{ color: t.text2 }}>Address:</span> {item.url ?? 'Marketing Cloud doesn’t say it here. CloudPages shows it.'}</span>
            {item.live && <span><Badge tone={LIVE[item.live].tone}>{LIVE[item.live].label}</Badge>{item.live === 'maybe' && <span style={{ color: t.text2 }}> The two times are too close to tell.</span>}</span>}
          </>
        )}
        {item.cloud ? <span style={{ overflowWrap: 'anywhere' }}><span style={{ color: t.text2 }}>Merge fields come from:</span> {item.data?.join(', ') || 'no data graph or Apex class'}</span> : <span style={{ overflowWrap: 'anywhere' }}><span style={{ color: t.text2 }}>Reads data extensions:</span> {named(reads) || 'none by name'}</span>}
        {writes.length > 0 && <span style={{ overflowWrap: 'anywhere' }}><span style={{ color: t.text2 }}>Writes to:</span> {named(writes)}</span>}
        {item.kind === 'block' && (facts.used.length ? (
          <span style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 10px' }}><span style={{ color: t.text2 }}>Used in:</span>{facts.used.slice(0, 30).map((u) => <button key={`${u.kind}${u.id}${u.key}`} type="button" onClick={() => onShow({ item: u })} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12.5, textAlign: 'left' }}>{u.name}</button>)}</span>
        ) : <span style={{ color: t.text2 }}>{item.cloud ? 'Nothing that was read uses it.' : 'No code that was read puts it in by its key, ID or name. Emails it was dragged into have their own copy.'}</span>)}
        {facts.safety.length > 0 && <div>{facts.safety.map((x, i) => <PlaceRow key={i} at={null} onShow={() => undefined} tone={x.ok ? 'green' : 'red'}>{x.text}</PlaceRow>)}</div>}
        {item.url && <div><SecondaryButton onClick={() => act.openUrl(item.url!)} style={{ height: 26, fontSize: 12.5 }}><ExternalLink size={13} strokeWidth={2} aria-hidden /> Open the page</SecondaryButton></div>}
      </div>
      {item.parts.length > 1 && <div style={{ flex: '0 0 auto', padding: '0 18px', borderBottom: `1px solid ${t.divider}` }}><Tabs line items={item.parts.map((p) => ({ key: p.name, label: p.name }))} value={part?.name ?? ''} onChange={setPicked} label="Parts" /></div>}
      <div style={{ flex: '1 1 auto', minHeight: 80, overflow: 'auto' }}>
        {part ? <CodeBlock code={part.text} line={shown.part === part.name ? shown.line : undefined} /> : <Placeholder>Marketing Cloud gives no code for it.</Placeholder>}
      </div>
    </>
  );
}

const STATE = { added: { label: 'New', tone: 'green' }, removed: { label: 'Gone', tone: 'red' }, changed: { label: 'Changed', tone: 'amber' } } as const;

function Versions({ got, places }: { got: Got; places: Where[] }) {
  const { act } = useStore();
  const { t } = useUi();
  const input = useRef<HTMLInputElement>(null);
  const [other, setOther] = useState<{ label: string; items: Item[]; missing: string[] } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const result = useMemo(() => (other ? compareItems(other.items, got.items) : null), [other, got]);
  const change = result?.changes.find((c) => c.key === open) ?? null;
  // Leaving the tab stops a read that takes one request for each thing.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  const withPlace = async (key: string) => {
    const place = places.find((x) => x.key === key);
    if (!place) return;
    setBusy(true);
    setError('');
    const r = await readAll(place, () => undefined, () => gone.current);
    setBusy(false);
    if (r.errors.length && !r.items.length) setError(errorText(r.errors[0].error));
    else setOther({ label: r.account, items: r.items, missing: r.errors.map((e) => e.label) });
  };
  return (
    <div style={{ ...scroll, padding: '12px 14px 18px', display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Section title="Keep this version">
        <Hint>One file with all the code of {got.account} as it is now. Any secrets in the code are in the file too, so keep it where only you can open it.</Hint>
        <div><ToolButton Icon={FileDown} onClick={() => void act.saveFile(`Code of ${got.account}`, 'json', snapshotText({ account: got.account, at: got.at, items: got.items }))}>Save the version</ToolButton></div>
      </Section>
      <Section title="What’s different">
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          aria-hidden
          tabIndex={-1}
          style={srOnly}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setError('');
            f.text().then((x) => {
              const s = readSnapshot(x);
              if (s && s.items.length && got.items.length && !!s.items[0].cloud !== got.next) setError(`This version is of ${got.next ? 'Marketing Cloud Engagement' : 'Marketing Cloud Next'}, so there’s nothing to compare.`);
              else if (s) setOther({ label: `${s.account}, ${s.at ? stamp(s.at) : 'an earlier version'}`, items: s.items, missing: [] });
              else setError('This file isn’t a version saved here.');
            }).catch(() => setError('Couldn’t read this file.'));
          }}
        />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <ToolButton Icon={FileInput} onClick={() => input.current?.click()} disabled={busy}>Compare with a saved version</ToolButton>
          {places.length > 0 && <Select label={got.next ? 'Compare with another org' : 'Compare with another business unit'} value="" onChange={(v) => v && void withPlace(v)} width={220} options={[{ value: '', label: got.next ? 'Compare with an org' : 'Compare with a business unit' }, ...places.map((a) => ({ value: a.key, label: a.org?.name ?? a.label }))]} />}
        </div>
        {busy && <Working />}
        {error && <Note tone="red">{error}</Note>}
        {other && result && !busy && (
          <>
            <Hint>From {other.label} to {got.account} now: {plural(result.changes.length, 'thing is', 'things are')} different, {result.same.toLocaleString()} the same.</Hint>
            {other.missing.length > 0 && <Note tone="amber">{other.missing.join(', ')} couldn’t be read there, so they show as new here.</Note>}
            <div>
              {result.changes.slice(0, DRAWN).map((c) => (
                <div key={c.key}>
                  <Row on={c.key === open} onClick={() => setOpen(c.key === open ? null : c.key)} title={c.name} sub={<><Badge tone={STATE[c.state].tone}>{STATE[c.state].label}</Badge> {KINDS[c.kind].one}{c.parts.length > 0 && `, ${c.parts.map((p) => p.name).join(', ')}`}</>} />
                  {change && c.key === open && <Difference change={change} />}
                </div>
              ))}
              {!result.changes.length && <Placeholder>All the code is the same.</Placeholder>}
            </div>
          </>
        )}
        {!other && !busy && <span style={{ fontSize: 12.5, color: t.text2 }}>Pick what to compare with.</span>}
      </Section>
    </div>
  );
}

function Difference({ change }: { change: Change }) {
  const { t, tone } = useUi();
  const [part, setPart] = useState(change.parts[0]?.name ?? '');
  const p = change.parts.find((x) => x.name === part) ?? change.parts[0];
  const blocks = useMemo(() => (p ? foldRows(diffTexts(p.before, p.after).rows, 2) : []), [p]);
  if (!p) return <div style={{ padding: '4px 8px 10px' }}><Hint>It has no code.</Hint></div>;
  return (
    <div style={{ margin: '4px 8px 12px', border: `1px solid ${t.divider}`, borderRadius: t.bannerRadius, overflow: 'hidden' }}>
      {change.parts.length > 1 && <div style={{ padding: '0 10px', borderBottom: `1px solid ${t.divider}` }}><Tabs line items={change.parts.map((x) => ({ key: x.name, label: x.name }))} value={p.name} onChange={setPart} label="Parts" /></div>}
      <div style={{ maxHeight: 320, overflow: 'auto', fontFamily: t.mono, fontSize: 12, lineHeight: '18px' }}>
        <div style={{ width: 'max-content', minWidth: '100%' }}>
          {blocks.map((b, i) => b.kind === 'fold' ? <div key={i} style={{ padding: '2px 10px', color: t.text2, background: t.codeBg }}>{plural(b.rows.length, 'line', 'lines')} the same</div> : b.rows.map((r, j) => (
            <div key={`${i}-${j}`} style={{ padding: '0 10px', whiteSpace: 'pre', background: r.kind === 'add' ? tone('green')[0] : r.kind === 'del' ? tone('red')[0] : undefined }}><span aria-label={r.kind === 'add' ? 'New' : r.kind === 'del' ? 'Before' : undefined}>{r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ' '}</span> {r.text}</div>
          )))}
        </div>
      </div>
    </div>
  );
}
