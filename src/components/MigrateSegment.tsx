// “Make this segment”: the typed rules of a list in SQL. What can be said and what can't, how many people that is next
// to the list's own number, and only then the segment.

import { useState } from 'react';
import { assetKey, type Asset } from '../lib/assets';
import { request } from '../lib/direct';
import { choiceOf, goes } from '../lib/migration';
import { compareCounts, type TypedRules } from '../lib/migration-audience';
import { refused } from '../lib/migration-bring';
import { apiName } from '../lib/migration-graph';
import { countSql, firstRefresh, readMade, saySegment, SCHEDULES, segmentBody, segmentNameTrouble, segmentPath, SEGMENTS_PATH, segmentSql, type SaidLine, type Schedule } from '../lib/migration-segment';
import type { ToneKey } from '../lib/orgs';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { runSql } from './ConsentParts';
import { Hint, Labeled, Note } from './DataIO';
import { cancelled, useSend } from './Direct';
import { Grid } from './Loyalty';
import { keepMade, madeHere, waitABit } from './MigrateBring';
import { count, useKept, type Desk } from './MigrateParts';
import { useCopy } from './Page';
import { Badge, Section, Select } from './Panels';
import { fieldStyle, PrimaryButton, SecondaryButton, Spinner } from './ui';

const LINE: Record<SaidLine['state'], { words: string; tone: ToneKey }> = { said: { words: 'In the segment', tone: 'green' }, send: { words: 'The send does it', tone: 'slate' }, not: { words: 'Can’t be said', tone: 'red' } };

export function MakeSegment({ desk, asset: a, rules, segments, onMade }: { desk: Desk; asset: Asset; rules: TypedRules; segments: readonly { api: string; name: string }[] | null; onMade: (api: string) => void }) {
  const { t } = useUi();
  const copy = useCopy();
  const { m, org } = desk;
  const { cloud, needs, loading } = desk.data;
  const key = assetKey(a);
  const [name, setName] = useKept(`segment name ${m.id} ${key}`, a.name);
  const [schedule, setSchedule] = useKept<Schedule>(`segment every ${m.id} ${key}`, 'NoRefresh');
  /** The count, for exactly this SQL in this org. */
  const [counted, setCounted] = useKept<{ where: string; org: string; people: number } | null>(`segment count ${m.id} ${key}`, null);
  const [busy, setBusy] = useState('');
  const [said, setSaid] = useState<{ tone: 'green' | 'amber' | 'red'; text: string } | null>(null);
  const [send, dialog] = useSend(org, `Makes a new segment “${name}” in Data Cloud. Nothing that exists is changed, and nobody is written to.`);
  const id = `${cloud?.orgId ?? ''} segment ${key}`;
  const made = madeHere(desk, 'segment').find(([k]) => k === id)?.[1];
  if (!goes(choiceOf(m, key))) return <Section title="Make this segment"><Hint>Decide in the plan that it goes over, and its rules can be tried here.</Hint></Section>;
  if (!rules.lines.some((l) => l.what)) return null;
  if (!cloud) return <Section title="Make this segment"><Hint>{loading ? <><Spinner size={11} /> Reading Data Cloud…</> : 'Data Cloud wasn’t read.'}</Hint></Section>;
  if (cloud.none) return null;

  const { lines, where } = saySegment(m, rules, needs, cloud);
  const now = counted?.where === where && counted.org === org.username ? counted.people : null;
  const cmp = compareCounts(a.usage?.members ?? null, !!a.atLeast, now);
  const trouble = segments ? segmentNameTrouble(name, segments) : 'The org’s segments weren’t read, so whether the name is free isn’t known.';
  const cant = lines.filter((l) => l.state === 'not').length;
  const counts = async () => {
    setBusy('count');
    setSaid(null);
    try {
      const rows = await runSql(org, countSql(where));
      const n = Number(rows[0]?.people_in_segment);
      if (!rows.length || !Number.isFinite(n)) throw { kind: 'command', name: null, message: 'No number came back.' };
      setCounted({ where, org: org.username, people: n });
    } catch (e) {
      setSaid({ tone: 'amber', text: `They couldn’t be counted: ${errorText(e)}` });
    }
    setBusy('');
  };
  /** Until it's made, then its first count. Reading can be repeated, the two requests can't. */
  const follow = async (api: string) => {
    let s = readMade(await request(org, 'GET', segmentPath(api)));
    for (let i = 0; i < 10 && s && !/active/i.test(s.status); i++) { await waitABit(3000); s = readMade(await request(org, 'GET', segmentPath(api))); }
    return s;
  };
  const make = async () => {
    const api = apiName(name);
    setBusy('make');
    setSaid(null);
    keepMade(desk, id, { kind: 'segment', name: api, what: a.name, unsure: true });
    try {
      await send('POST', SEGMENTS_PATH, segmentBody(name, where, schedule, m.name));
    } catch (e) {
      setBusy('');
      if (refused(e)) { keepMade(desk, id, null); return setSaid(cancelled(e) ? null : { tone: 'red', text: `Salesforce refused it, so nothing was made: ${errorText(e)}` }); }
      return setSaid({ tone: 'amber', text: `No clear answer came, so it may be there or not: ${errorText(e)} Look it up in a minute. It isn’t sent again.` });
    }
    await arrived(api);
  };
  const arrived = async (api: string) => {
    keepMade(desk, id, { kind: 'segment', name: api, what: a.name });
    onMade(api);
    try {
      const s = await follow(api);
      if (!s || !/active/i.test(s.status)) setSaid({ tone: 'amber', text: 'It’s made, and Salesforce is still working on it. Count it later in its own page.' });
      else if (s.members !== null) setSaid({ tone: 'green', text: `It’s made, with ${count(s.members, 'person', 'people')} in it.` });
      else {
        await send('POST', `${segmentPath(api)}/actions/count`, {});
        setSaid({ tone: 'green', text: 'It’s made, and Salesforce is counting it. Its number shows below after “Count again”.' });
      }
    } catch (e) {
      setSaid({ tone: 'amber', text: `It’s made, but its count couldn’t be started: ${errorText(e)}` });
    }
    onMade(api);
    setBusy('');
  };
  const lookUp = async () => {
    setBusy('look');
    setSaid(null);
    try {
      const s = readMade(await request(org, 'GET', segmentPath(made!.name)));
      if (s) { keepMade(desk, id, { kind: 'segment', name: s.api, what: a.name }); onMade(s.api); }
      setSaid(s ? { tone: 'green', text: 'It’s there.' } : { tone: 'amber', text: 'It isn’t there.' });
    } catch (e) {
      setSaid({ tone: 'amber', text: `It isn’t there, or not yet: ${errorText(e)}` });
    }
    setBusy('');
  };
  return (
    <Section title="Make this segment" aside="On the Unified Individual, from the rules above">
      <Grid head={['Condition', '', 'Note']} rows={lines.map((l, i) => ({ key: `${i} ${l.text}`, cells: [<span key="t" style={{ whiteSpace: 'normal' }}>{l.text}</span>, <Badge key="s" tone={LINE[l.state].tone}>{LINE[l.state].words}</Badge>, <span key="n" style={{ whiteSpace: 'normal' }}>{l.note}</span>] }))} />
      {!where && <Note tone="amber">{cant ? `${count(cant, 'condition', 'conditions')} can’t be said, so there is nothing to make: without ${cant === 1 ? 'it' : 'them'} the segment would have too many people, or the wrong ones. Change ${cant === 1 ? 'it' : 'them'} above, or make the segment by hand with the recipe.` : 'What’s left would be everybody. A send to all checks consent by itself.'}</Note>}
      {rules.note.trim() && where && <Note tone="amber">“Anything else on the screen” isn’t in the segment: {rules.note.trim()}</Note>}
      {where && (
        <>
          <details>
            <summary style={{ fontSize: 12.5, color: t.text2 }}>The SQL</summary>
            <pre style={{ margin: '6px 0', padding: '8px 10px', borderRadius: t.rowRadius, background: t.codeBg, fontFamily: t.mono, fontSize: 11.5, lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{segmentSql(where)}</pre>
            <SecondaryButton onClick={() => void copy(segmentSql(where), 'the SQL')} style={{ height: 26, fontSize: 12.5 }}>Copy</SecondaryButton>
          </details>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <SecondaryButton disabled={!!busy} title="One query on Data Cloud. It uses a few of the org’s credits, and changes nothing" onClick={() => void counts()} style={{ height: 28 }}>{busy === 'count' ? <><Spinner size={11} /> Counting…</> : now === null ? 'Count them first' : 'Count again'}</SecondaryButton>
            <Hint>{now === null ? 'How many people that is, before anything is made.' : `${count(now, 'person', 'people')} in ${org.name}.${cmp ? '' : ' The members of the list weren’t read.'}`}</Hint>
          </div>
          {cmp && <Note tone={cmp.tone}>{cmp.text.replace('. Was it published?', '. Is the data in, and is this the right org?')}.</Note>}
        </>
      )}
      {made ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 13 }}>{made.unsure ? <Badge tone="amber">Not seen yet</Badge> : <Badge tone="green">Made</Badge>} {made.name}, {new Date(made.at).toLocaleString()}</span>
          {made.unsure && !busy && <SecondaryButton onClick={() => void lookUp()} style={{ height: 26, fontSize: 12.5 }}>Is it there?</SecondaryButton>}
          {busy !== 'make' && <SecondaryButton title="The segment stays in the org. This only lets you make another one here" onClick={() => { keepMade(desk, id, null); setSaid(null); }} style={{ height: 26, fontSize: 12.5 }}>Make another</SecondaryButton>}
          {busy === 'make' && <Spinner size={11} />}
        </div>
      ) : where && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 12 }}>
          <Labeled label="Its name" style={{ flex: '1 1 200px', maxWidth: 300 }}><input aria-label="Its name" value={name} maxLength={60} spellCheck={false} onChange={(e) => setName(e.target.value)} style={{ ...fieldStyle(t), width: '100%', height: 28, fontSize: 13 }} /></Labeled>
          <Labeled label="Refreshed"><Select plain label="Refreshed" value={schedule} onChange={setSchedule} options={(Object.keys(SCHEDULES) as Schedule[]).map((k) => ({ value: k, label: SCHEDULES[k] }))} width={230} /></Labeled>
          <PrimaryButton disabled={!!busy || now === null || !!trouble} onClick={() => void make()}>{busy === 'make' ? 'Making it…' : `Make it in ${org.name}`}</PrimaryButton>
        </div>
      )}
      {!made && where && trouble && <Hint tone="amber">{trouble}</Hint>}
      {!made && where && schedule !== 'NoRefresh' && <Hint>First on {firstRefresh(new Date()).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}, then {SCHEDULES[schedule].toLowerCase()} with no end. Each time costs credits.</Hint>}
      {where && <Hint>Nobody has tried yet whether a segment-triggered flow accepts a segment made with SQL. Try it with one before you make them all.</Hint>}
      {said && <Note tone={said.tone}>{said.text}</Note>}
      {dialog}
    </Section>
  );
}
