// The Understand the Business page: reads the active org once and tells what the
// company follows, how a record lives, who works in it, what runs by itself, its
// words, and what to ask in the workshop. The rules are in lib/business*.ts. It
// only reads. The last reading stays in memory; answers are kept on this Mac.

import { ChevronRight, Copy, FileDown, Play, Plus, Square, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { autoSentence, linksOf, WHO, type Auto, type Lang, type Reading } from '../lib/business';
import { orgIo, readBusiness, type Progress } from '../lib/business-load';
import { areaOf, businessBrief, businessDocument, businessSheets, drawn, DRAWN, growthSvg, kindWord, lifeSvg, mapSvg, type Ink } from '../lib/business-report';
import { inShort, labelOf, lifeLines, loadNotes, moversLine, objectOf, questionsOf, TOPICS, UNSEEN, workLine, type Note, type Notes } from '../lib/business-words';
import { companyOf } from '../lib/dictionary';
import { errorText, type Org } from '../lib/types';
import { useStore, type View } from '../state/store';
import { useUi } from '../theme/theme';
import { Modal } from './Dialogs';
import { Grid } from './Loyalty';
import { MenuButton, NoConnection, PageShell, Placeholder, rowsText, RunError, SHEETS, ToolButton, useCopy, useRemembered } from './Page';
import { Badge, stamp, Tabs } from './Panels';
import { PAGES } from './Sidebar';
import { CloseButton, fieldStyle, IconButton, PrimaryButton, SecondaryButton, sheet, Spinner, Switch } from './ui';

/** The last reading of each org, until the app closes. */
const kept = new Map<string, Reading>();
const NONE: Notes = { given: {}, own: [] };
/** Rows of a list before "Show all". */
const FEW = 12;
const PARTS = [['follow', 'What they follow'], ['lives', 'How a record lives'], ['who', 'Who does what'], ['runs', 'What runs by itself'], ['words', 'Their words'], ['ask', 'What to ask'], ['missed', 'What wasn’t read']] as const;

export function BusinessView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Understand the Business" org={null}>
        <NoConnection what="understand it" />
      </PageShell>
    );
  // The key starts over for another org, so nothing of the last one stays on screen.
  return <Business key={active.username} visible={visible} org={active} />;
}

const Wrap = ({ children }: { children: ReactNode }) => <span style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{children}</span>;

/** Something behind one click: where a fact comes from, or the list under it. */
function More({ label, children }: { label: string; children: ReactNode }) {
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 4, padding: 0, border: 0, background: 'transparent', color: t.text2, fontFamily: 'inherit', fontSize: 12, cursor: 'pointer' }}>
        <ChevronRight size={12} aria-hidden style={{ transform: open ? 'rotate(90deg)' : 'none' }} />
        {label}
      </button>
      {open && <div style={{ paddingLeft: 16 }}>{children}</div>}
    </div>
  );
}

/** A long list, cut until asked. */
function Few<T>({ items, children }: { items: readonly T[]; children: (shown: readonly T[]) => ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <>
      {children(all ? items : items.slice(0, FEW))}
      {items.length > FEW && (
        <SecondaryButton onClick={() => setAll(!all)} style={{ alignSelf: 'flex-start', height: 26, fontSize: 12.5 }}>
          {all ? 'Show fewer' : `Show all ${items.length.toLocaleString()}`}
        </SecondaryButton>
      )}
    </>
  );
}

function Business({ visible, org }: { visible: boolean; org: Org }) {
  const { act } = useStore();
  const { t } = useUi();
  const [reading, setReading] = useState<Reading | null>(() => kept.get(org.username) ?? null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [brief, setBrief] = useState(false);
  const company = companyOf(org.instanceUrl ?? '', org.username);
  const [saved, save] = useRemembered<{ all: Record<string, Notes> }>('mdivo-sf.business.notes', (raw) => ({ all: loadNotes((raw as { all?: unknown } | null)?.all) }));
  const notes = saved.all[company] ?? NONE;
  const stop = useRef(false);
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => () => void (stop.current = true), []);

  const read = async () => {
    stop.current = false;
    setError(null);
    setProgress({ answers: 0, doing: 'The org' });
    try {
      const got = await readBusiness(org, orgIo(org), () => stop.current, setProgress);
      kept.set(org.username, got);
      setReading(got);
    } catch (e) {
      setError(e);
    }
    setProgress(null);
  };
  const change = (patch: (n: Notes) => Notes) => save((prev) => ({ all: { ...prev.all, [company]: patch(prev.all[company] ?? NONE) } }));
  const file = (lang: Lang) => `Understanding ${org.name}${lang === 'fr' ? ' (FR)' : ''}`;
  const workbook = async (lang: Lang) => {
    if (!reading) return;
    try {
      const name = await (await getBackend()).saveWorkbook(file(lang), businessSheets(reading, notes, lang));
      act.toast(`Saved ${name} in Downloads`);
    } catch (e) {
      act.toast(`Couldn’t save: ${errorText(e)}`, 'error');
    }
  };
  // Only this list scrolls: scrollIntoView would push the window's own bar out of sight too.
  const go = (part: string) => {
    const [box, at] = [page.current, page.current?.querySelector(`#business-${part}`)];
    if (box && at) box.scrollBy({ top: at.getBoundingClientRect().top - box.getBoundingClientRect().top, behavior: 'smooth' });
  };
  const panel = { ...sheet(t), flex: '0 0 auto', padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 10 } as const;

  return (
    <PageShell
      visible={visible}
      title="Understand the Business"
      org={org}
      bare
      right={
        progress ? (
          <>
            <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, fontSize: 12.5, color: t.text2 }}>
              <Spinner size={12} />
              {`${progress.doing} · ${progress.answers.toLocaleString()} answers`}
            </span>
            <ToolButton Icon={Square} onClick={() => ((stop.current = true), act.toast('Stopping. What was read so far will show'))}>Stop</ToolButton>
          </>
        ) : (
          <>
            {reading && (
              <MenuButton
                Icon={FileDown}
                label="Take it with you"
                groups={[
                  { label: 'Document', items: [{ label: 'Document in English', onPick: () => void act.saveFile(file('en'), 'html', businessDocument(reading, notes, 'en')) }, { label: 'Document in French', onPick: () => void act.saveFile(file('fr'), 'html', businessDocument(reading, notes, 'fr')) }] },
                  { label: 'Excel, a sheet for each list', items: [{ label: 'Excel in English', onPick: () => void workbook('en') }, { label: 'Excel in French', onPick: () => void workbook('fr') }] },
                  { label: 'AI assistant', items: [{ label: 'Copy a brief for an AI assistant…', onPick: () => setBrief(true) }] },
                ]}
              />
            )}
            <PrimaryButton onClick={() => void read()}>
              <Play size={13} aria-hidden />
              {reading ? 'Read it again' : 'Read this org'}
            </PrimaryButton>
          </>
        )
      }
    >
      <div ref={page} style={{ ...SHEETS, flexDirection: 'column', overflowY: 'auto' }}>
        {error !== null && (
          <div style={panel}>
            <RunError error={error} org={org} onRetry={() => void read()} />
          </div>
        )}
        {reading ? (
          <Story r={reading} notes={notes} change={change} go={go} show={act.showView} />
        ) : (
          !error && (
            <div style={panel}>
              <Placeholder>{progress ? 'Reading the org. The story shows when it’s done, usually within two minutes.' : 'What does this company follow, who works in it, how does a record live here, and what should you ask? This reads the org’s objects, counts, statuses, flows and groups of users, and tells it in one page. It never reads what a record says, and changes nothing.'}</Placeholder>
            </div>
          )
        )}
      </div>
      {brief && reading && <Brief r={reading} notes={notes} onClose={() => setBrief(false)} />}
    </PageShell>
  );
}

function Story({ r, notes, change, go, show }: { r: Reading; notes: Notes; change: (patch: (n: Notes) => Notes) => void; go: (part: string) => void; show: (v: View) => void }) {
  const { t } = useUi();
  const ink: Ink = { text: t.text, quiet: t.text2, line: t.divider, box: t.codeBg, accent: t.accent };
  const short = useMemo(() => inShort(r), [r]);
  const questions = useMemo(() => questionsOf(r), [r]);
  const label = (name: string) => labelOf(r, name);
  const panel = { ...sheet(t), flex: '0 0 auto', padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12} as const;
  const quiet = { margin: 0, fontSize: 12.5, lineHeight: 1.5, color: t.text2 } as const;
  const body = { margin: 0, fontSize: 13, lineHeight: 1.55, userSelect: 'text' } as const;
  const part = (key: (typeof PARTS)[number][0], intro: string, children: ReactNode, link?: View) => (
    <section id={`business-${key}`} aria-label={PARTS.find((p) => p[0] === key)![1]} style={panel}>
      <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: '4px 12px' }}>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{PARTS.find((p) => p[0] === key)![1]}</h2>
        {link && (
          <button type="button" onClick={() => show(link)} style={{ marginLeft: 'auto', padding: 0, border: 0, background: 'transparent', color: t.accentText, fontFamily: 'inherit', fontSize: 12.5, cursor: 'pointer' }}>
            Open {PAGES.find((p) => p.view === link)?.label}
          </button>
        )}
      </div>
      {intro && <p style={quiet}>{intro}</p>}
      {children}
    </section>
  );
  const h = (text: string) => <h3 style={{ margin: '4px 0 0', fontSize: 13, fontWeight: 600 }}>{text}</h3>;
  const picture = (svg: string) => <div style={{ overflowX: 'auto', padding: '4px 0' }} dangerouslySetInnerHTML={{ __html: svg }} />;
  const unread = (what: string) => <p style={quiet}>{what} couldn’t be read. The last part says why.</p>;

  const follow = () => {
    const others = r.objects.filter((o) => !r.main.includes(o.name));
    const links = linksOf(r.objects, new Set(r.main));
    return (
      <>
        {r.main.length > 0 ? picture(mapSvg(r, 'en', ink)) : <p style={quiet}>No business object with records was found. Your user may not see them.</p>}
        {r.main.length > 0 && (
          <Grid
            head={['Object', 'Area', 'Records', 'New in 90 days', 'New by month', 'Score']}
            right={[2, 3, 5]}
            rows={r.main.map((n) => {
              const o = objectOf(r, n)!;
              const f = r.facts[n];
              return { key: n, cells: [<span key="o" title={o.about || o.name}>{o.label}</span>, <span key="a" title={areaOf(r, n)?.objects.find((x) => x.name === n)?.why[0]}>{areaOf(r, n)?.name[0] ?? ''}</span>, o.records.toLocaleString(), f?.recent?.toLocaleString() ?? 'Not read', f?.months ? <span key="g" style={{ display: 'inline-block', height: 28 }} dangerouslySetInnerHTML={{ __html: growthSvg(f.months, r.at, 'en', ink) }} /> : 'Not read', <span key="s" title={r.scores[n].why[0]}>{r.scores[n].total}</span>] };
            })}
          />
        )}
        {r.main.length > 0 && (
          <More label="Why these, and how they’re tied">
            <p style={quiet}>The score adds up to 100: records (25), new ones in 90 days (25), automations that start on it (20), accounts that work on it (15) and other objects that point to it (15). Counts are Salesforce’s own, close and not exact. The paler bar is this month, not over yet.</p>
            <Grid head={['Object', 'Why', 'Description']} rows={r.main.map((n) => ({ key: n, cells: [label(n), <Wrap key="w">{r.scores[n].why[0]}</Wrap>, <Wrap key="d">{objectOf(r, n)!.about || 'None'}</Wrap>] }))} />
            {links.length > 0 && <p style={{ ...quiet, marginTop: 8 }}>{links.map((l) => `${label(l.from)} → ${label(l.to)} (${l.label})`).join(' · ')}</p>}
          </More>
        )}
        {r.areas.length > 0 && (
          <More label={`Every business object with records, by area (${r.areas.reduce((n, a) => n + a.objects.length, 0)})`}>
            <Grid head={['Area', 'Objects']} rows={r.areas.map((a) => ({ key: a.key, cells: [a.name[0], <Wrap key="o">{a.objects.map((o, i) => <span key={o.name} title={`Here because ${o.why[0]}`}>{i > 0 && ', '}{label(o.name)}</span>)}</Wrap>] }))} />
          </More>
        )}
        {others.length > 0 && (
          <More label={`Objects left out of the picture (${others.length})`}>
            <p style={quiet}>Lower scores, objects that run Salesforce itself, and those whose name says they’re technical, like logs and templates.</p>
            <Few items={others}>{(shown) => <Grid head={['Object', 'API name', 'Whose', 'Records']} right={[3]} rows={shown.map((o) => ({ key: o.name, cells: [o.label, o.name, kindWord(o.kind, 'en'), o.records.toLocaleString()] }))} />}</Few>
            {r.empty > 0 && <p style={{ ...quiet, marginTop: 8 }}>{r.empty.toLocaleString()} more of their own objects have no record.</p>}
          </More>
        )}
        {h('What’s Salesforce’s and what’s installed')}
        <p style={body}>{r.clouds.length ? <>In use: {r.clouds.map((c, i) => <span key={c.name} title={c.proof[0]}>{i > 0 && ', '}{c.name}</span>)}.</> : 'No record says which cloud is in use.'}{r.packages ? ` ${r.packages.length ? `Installed packages: ${r.packages.join(', ')}.` : 'No package is installed.'}` : ''}</p>
        {!r.packages && unread('Installed packages')}
        {r.clouds.length > 0 && <More label="How it knows, and licenses in use">
          <Grid head={['Cloud', 'Because there are']} rows={r.clouds.map((c) => ({ key: c.name, cells: [c.name, c.proof[0]] }))} />
          {r.licenses && <Few items={r.licenses}>{(shown) => <Grid head={['License', 'Used', 'Bought']} right={[1, 2]} rows={shown.map((l, i) => ({ key: `${i}`, cells: [l.name, l.used.toLocaleString(), l.total.toLocaleString()] }))} />}</Few>}
        </More>}
      </>
    );
  };

  const lives = () => {
    const all = r.main.filter((n) => r.facts[n]?.life);
    // A path with one step is a line, not a picture.
    const with_ = all.filter((n) => drawn(r.facts[n].life!).length > 1);
    const flat = all.filter((n) => !with_.includes(n));
    const without = r.main.filter((n) => !r.facts[n]?.life);
    return (
      <>
        {!all.length && <p style={quiet}>None of the main objects has a list that looks like a status and could be counted.</p>}
        {with_.map((n) => {
          const o = objectOf(r, n)!;
          const life = r.facts[n].life!;
          return (
            <div key={n} style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 10, borderBottom: `1px solid ${t.divider}` }}>
              {h(`${o.label} · ${life.label}`)}
              {picture(lifeSvg(life, 'en', ink))}
              {drawn(life).length > DRAWN && <p style={quiet}>The picture has the first {DRAWN} of {drawn(life).length}. The list below has them all.</p>}
              <p style={body}>{lifeLines(o, life).map((l) => l[0]).join(' ')} {moversLine(r, o, life)[0]}</p>
              <More label="The numbers behind it">
                <p style={quiet}>{`${o.name}.${life.field} was chosen because ${life.why[0]}.`}{life.other ? ` ${life.other.label} also looks like a status${life.other.differ ? `, and they disagree on ${life.other.differ.toLocaleString()} records` : ''}.` : ''} Round boxes are where records stop. “Usual days” is the middle one of the stays that history tells.</p>
                <Grid head={['Status', 'Records', 'Untouched for 90 days', 'Usual days here', 'Last change']} right={[1, 2, 3]} rows={life.stages.map((s) => ({ key: s.value || '(none)', cells: [s.value ? `${s.label}${s.offered ? '' : ' (no longer offered)'}` : 'Empty', s.n.toLocaleString(), s.stuck === null ? '' : s.stuck.toLocaleString(), s.days === null ? '' : s.days < 1 ? 'Under 1' : Math.round(s.days).toLocaleString(), s.last.slice(0, 10)] }))} />
                {o.recordTypes.length > 0 && <p style={{ ...quiet, marginTop: 8 }}>Record types: {o.recordTypes.join(', ')}. The path above mixes them.</p>}
              </More>
            </div>
          );
        })}
        {flat.length > 0 && <p style={quiet}>All in one status, so there’s no path to show: {flat.map((n) => `${label(n)} (${drawn(r.facts[n].life!)[0]?.label || 'empty'})`).join(', ')}.</p>}
        {without.length > 0 && <p style={quiet}>No status found or counted on {without.map(label).join(', ')}.</p>}
      </>
    );
  };

  const who = () => {
    const p = r.people;
    const chips = (items: { name: string; users: number }[] | null, none: string) => (items ? <p style={body}>{items.length ? items.slice(0, 12).map((x) => `${x.name} (${x.users})`).join(', ') + (items.length > 12 ? ` and ${items.length - 12} more` : '') : none}</p> : <p style={quiet}>Not read.</p>);
    return (
      <>
        {p.profiles ? <Few items={p.profiles}>{(shown) => <Grid head={['Group (profile)', 'Kind', 'Users', 'Signed in, 30 days', 'What they do']} right={[2, 3]} rows={shown.map((g) => ({ key: g.name, cells: [g.name, g.who === 'people' ? WHO.people[0] : <Badge key="w" tone={g.who === 'outside' ? 'amber' : 'gray'}>{WHO[g.who][0]}</Badge>, g.users.toLocaleString(), g.seen?.toLocaleString() ?? 'Not read', <Wrap key="l">{workLine(r, g.name)[0]}</Wrap>] }))} />}</Few> : unread('Groups of users')}
        {h('Queues')}
        {p.queues ? p.queues.length ? <Grid head={['Queue', 'Takes', 'Members']} right={[2]} rows={p.queues.map((q) => ({ key: q.name, cells: [q.name, <Wrap key="o">{q.objects.join(', ')}</Wrap>, q.members] }))} /> : <p style={quiet}>There are none.</p> : unread('Queues')}
        {h('Approvals')}
        {p.approvals ? p.approvals.length ? <Few items={p.approvals}>{(shown) => <Grid head={['On', 'Process', 'Result', 'Number']} right={[3]} rows={shown.map((a, i) => ({ key: `${i}`, cells: [a.on, a.name || 'Made with a flow', a.status.replace(/([a-z])([A-Z])/g, '$1 $2'), a.n.toLocaleString()] }))} />}</Few> : <p style={quiet}>Nobody ever asked for one.</p> : unread('Approvals')}
        {h('Other systems')}
        {p.apps ? <p style={body}>{p.apps.length ? `Signed in during the last 30 days: ${p.apps.slice(0, 15).map((a) => `${a.name} (${rowsText(a.logins, 'time', 'times')})`).join(', ')}.` : 'Nothing signed in during the last 30 days.'}{p.credentials?.length ? ` Named credentials, for calling out: ${p.credentials.join(', ')}.` : ''}</p> : unread('What signs in')}
        <More label="Roles, departments and permission sets">
          {h('Roles')}{chips(p.roles, 'Nobody has a role.')}
          {h('Departments')}{chips(p.departments, 'No user has a department filled in.')}
          {h('Permission sets and groups')}{chips(p.sets, 'None is given.')}
        </More>
      </>
    );
  };

  const runs = () => {
    if (!r.autos) return unread('What runs by itself');
    const alone = r.autos.filter((a) => a.starts !== 'called' && a.starts !== 'person');
    const rest = r.autos.filter((a) => !alone.includes(a));
    const rows = (list: readonly Auto[]) => (
      <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {list.map((a) => (
          <li key={`${a.kind}${a.name}`} style={body}>
            <strong style={{ fontWeight: 600 }}>{a.label}</strong> {a.email && <Badge tone="slate">Email</Badge>} {autoSentence(a)[0]}
            {a.about && <span style={{ display: 'block', color: t.text2, fontSize: 12.5, overflowWrap: 'anywhere' }}>{a.about}</span>}
          </li>
        ))}
      </ul>
    );
    const groups = new Map<string, Auto[]>();
    for (const a of alone) { const key = a.object ? label(a.object) : a.starts === 'time' ? 'On a schedule' : 'When something happens'; groups.set(key, [...(groups.get(key) ?? []), a]); }
    return (
      <>
        {!alone.length && <p style={quiet}>Nothing was found that starts by itself.</p>}
        {[...groups].sort((a, b) => b[1].length - a[1].length).map(([key, all]) => (
          <div key={key} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {h(`${key} (${all.length})`)}
            <Few items={all}>{rows}</Few>
          </div>
        ))}
        {rest.length > 0 && <More label={`Opened by a person or called by something else (${rest.length})`}><Few items={rest}>{rows}</Few></More>}
      </>
    );
  };

  const words = () => {
    const of = (kind: string) => r.terms.filter((x) => x.kind === kind);
    const table = (items: Reading['terms'], none: string) => <Few items={items}>{(shown) => <Grid head={['Word', 'What it means here', 'Where']} rows={shown.map((x, i) => ({ key: `${x.word}${i}`, cells: [<Wrap key="a">{x.word}</Wrap>, <Wrap key="b">{x.meaning || <span style={{ color: t.text2 }}>{none}</span>}</Wrap>, <Wrap key="c">{x.where.slice(0, 3).join(', ')}{x.where.length > 3 ? ` and ${x.where.length - 3} more` : ''}</Wrap>] }))} />}</Few>;
    const [things, abbreviations, fields] = [[...of('renamed'), ...of('object')], of('short'), of('field')];
    return (
      <>
        {h(`Things (${things.length})`)}
        {things.length ? table(things, 'No description') : <p style={quiet}>No object of their own.</p>}
        {h(`Abbreviations (${abbreviations.length})`)}
        {abbreviations.length ? table(abbreviations, 'Nobody spells it out') : <p style={quiet}>None found in labels.</p>}
        {h('Words to agree on')}
        {r.clashes.length ? <Few items={r.clashes}>{(shown) => <ul style={{ ...body, paddingLeft: 18 }}>{shown.map((c, i) => <li key={i}><strong style={{ fontWeight: 600 }}>{c.words.join(' / ')}</strong>: {c.about[0]}</li>)}</ul>}</Few> : <p style={quiet}>No word used for two things, and no lookup that renames an object.</p>}
        {fields.length > 0 && <More label={`Fields somebody explained (${fields.length})`}>{table(fields, '')}</More>}
      </>
    );
  };

  return (
    <>
      <section aria-label="In short" style={{ ...panel, gap: 10 }}>
        <Tabs label="Go to" value={'' as string} onChange={go} items={PARTS.map(([key, name]) => ({ key: key as string, label: name }))} style={{ alignSelf: 'flex-start' }} />
        <h2 style={{ margin: '4px 0 0', fontSize: 16, fontWeight: 600 }}>In short</h2>
        {short.map((l, i) => <p key={i} title={l.proof[0]} style={{ ...body, fontSize: 14 }}>{l.text[0]}</p>)}
        <More label="Where this comes from">
          <ul style={{ ...quiet, paddingLeft: 18 }}>{short.map((l, i) => <li key={i}>{l.proof[0]}</li>)}</ul>
        </More>
        <p style={quiet}>{`Read ${stamp(r.at)} in ${r.seconds} s${r.stopped ? ', stopped before the end: parts are missing' : ''}. ${r.missed.length ? `${r.missed.length} ${r.missed.length === 1 ? 'thing' : 'things'} couldn’t be read, listed at the end.` : 'Everything it asked for was answered.'}`}</p>
      </section>
      {part('follow', 'The objects that matter most here. The bigger the score, the more it’s used. Lines go from a record to the one it belongs to.', follow(), 'schema')}
      {part('lives', 'Where records of the main objects stand today, and how they got there.', lives())}
      {part('who', 'By group, never by person. What they do is counted on the main objects over the last year.', who(), 'users')}
      {part('runs', 'Without what installed packages run. What Apex code does isn’t told here, and times are as the org stores them.', runs(), 'flows')}
      {part('words', 'Labels, descriptions and help texts from the org.', words(), 'dictionary')}
      {part('ask', 'Each question comes from a fact read here. Ticks and answers stay on this Mac, shared by this company’s orgs.', <Ask questions={questions} notes={notes} change={change} />)}
      {part('missed', '', (
        <>
          {r.missed.length ? <Grid head={['What', 'Why']} rows={r.missed.map((m, i) => ({ key: `${i}`, cells: [<Wrap key="a">{m.what[0]}</Wrap>, <Wrap key="b">{m.why[0]}</Wrap>] }))} /> : <p style={quiet}>Everything it asked for was answered.</p>}
          {h('What no reading can see')}
          <ul style={{ ...quiet, paddingLeft: 18 }}>{UNSEEN.map((x) => <li key={x[0]}>{x[0]}</li>)}</ul>
        </>
      ))}
    </>
  );
}

function Ask({ questions, notes, change }: { questions: ReturnType<typeof questionsOf>; notes: Notes; change: (patch: (n: Notes) => Notes) => void }) {
  const { t } = useUi();
  const [own, setOwn] = useState('');
  const give = (id: string, patch: Partial<Note>) => change((n) => ({ ...n, given: { ...n.given, [id]: { ...(n.given[id] ?? { done: false, answer: '' }), ...patch } } }));
  const add = () => {
    if (!own.trim()) return;
    change((n) => ({ ...n, own: [...n.own, { id: `own:${Date.now()}`, ask: own.trim() }] }));
    setOwn('');
  };
  const line = (id: string, ask: string, fact: string, remove?: () => void) => {
    const note = notes.given[id] ?? { done: false, answer: '' };
    return (
      <div key={id} style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '8px 0', borderTop: `1px solid ${t.divider}` }}>
        <input type="checkbox" aria-label={`Asked: ${ask}`} checked={note.done} onChange={() => give(id, { done: !note.done })} style={{ marginTop: 3 }} />
        <div style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <span style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.45, overflowWrap: 'anywhere', color: note.done ? t.text2 : t.text }}>{ask}</span>
          {fact && <span style={{ fontSize: 12.5, color: t.text2, overflowWrap: 'anywhere' }}>{fact}</span>}
          <input aria-label={`Answer to: ${ask}`} value={note.answer} placeholder="Answer" onChange={(e) => give(id, { answer: e.target.value })} style={{ ...fieldStyle(t), width: '100%' }} />
        </div>
        {remove && <IconButton label={`Remove: ${ask}`} onClick={remove}><X size={13} aria-hidden /></IconButton>}
      </div>
    );
  };
  const topics = TOPICS.map((x) => ({ ...x, all: questions.filter((q) => q.topic === x.key) })).filter((x) => x.all.length);
  // An answer to a question this reading no longer raises isn't lost.
  const past = Object.entries(notes.given).filter(([id, n]) => n.answer && !questions.some((q) => q.id === id) && !notes.own.some((q) => q.id === id));
  const h = (text: string) => <h3 style={{ margin: '4px 0 6px', fontSize: 13, fontWeight: 600 }}>{text}</h3>;
  return (
    <>
      {!topics.length && <p style={{ margin: 0, fontSize: 12.5, color: t.text2 }}>What was read raises no question. That isn’t proof that everything is clear.</p>}
      {topics.map((x) => <div key={x.key}>{h(x.name[0])}{x.all.map((q) => line(q.id, q.ask[0], q.fact[0]))}</div>)}
      <div>
        {h('Your own')}
        {notes.own.map((q) => line(q.id, q.ask, '', () => change((n) => ({ given: Object.fromEntries(Object.entries(n.given).filter(([id]) => id !== q.id)), own: n.own.filter((x) => x.id !== q.id) }))))}
        <form onSubmit={(e) => (e.preventDefault(), add())} style={{ display: 'flex', gap: 8, paddingTop: 6 }}>
          <input aria-label="Your question" value={own} placeholder="Add a question" onChange={(e) => setOwn(e.target.value)} style={{ ...fieldStyle(t), flex: '1 1 auto', minWidth: 0 }} />
          <SecondaryButton type="submit" disabled={!own.trim()} style={{ height: 28 }}><Plus size={13} aria-hidden />Add</SecondaryButton>
        </form>
      </div>
      {past.length > 0 && <More label={`Answers to questions this reading didn’t raise (${past.length})`}><ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5 }}>{past.map(([id, n]) => <li key={id}>{id.replace(/^\w+:?/, '') || id}: {n.answer}</li>)}</ul></More>}
    </>
  );
}

/** Shows exactly what will be copied, before it is. */
function Brief({ r, notes, onClose }: { r: Reading; notes: Notes; onClose: () => void }) {
  const { t } = useUi();
  const [lang, setLang] = useState<Lang>('en');
  const [answers, setAnswers] = useState(false);
  const copy = useCopy();
  const text = useMemo(() => businessBrief(r, lang, answers ? notes : null), [r, lang, answers, notes]);
  return (
    <Modal onClose={onClose} labelledBy="business-brief" width={760}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <h2 id="business-brief" style={{ margin: 0, flex: '1 1 auto', fontSize: 15, fontWeight: 600 }}>A brief for an AI assistant</h2>
          <CloseButton onClick={onClose} />
        </div>
        <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>
          This is exactly what goes to the clipboard. No record’s content is in it. {r.masked ? 'Users’ full names, email addresses and phone numbers were replaced in every label and description.' : 'Users’ names couldn’t all be read, so a name in a label or description may still be there.'} The company’s own name can be in labels: read it before you paste it anywhere.
        </p>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
          <Tabs label="Language" value={lang} onChange={setLang} items={[{ key: 'en', label: 'English' }, { key: 'fr', label: 'French' }]} />
          <Switch on={answers} onClick={() => setAnswers(!answers)} title="Add my questions and answers" />
        </div>
        <pre tabIndex={0} aria-label="The brief" style={{ margin: 0, maxHeight: 'min(320px, 34vh)', overflow: 'auto', padding: '10px 12px', borderRadius: t.fieldRadius, border: `1px solid ${t.divider}`, background: t.fieldBg, fontFamily: t.mono, fontSize: 11.5, lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' }}>{text}</pre>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10 }}>
          <span style={{ marginRight: 'auto', fontSize: 12, color: t.text2 }}>{text.length.toLocaleString()} characters</span>
          <PrimaryButton onClick={() => void copy(text, 'the brief')}><Copy size={13} aria-hidden />Copy the brief</PrimaryButton>
        </div>
      </div>
    </Modal>
  );
}
