// Whether the data of each wave is there: a wave whose fields aren't where they have to be isn't ready, whatever else
// is done. What wasn't read is a question for a person, never a yes.

import { assetKey } from './assets';
import { assetsOf, choiceOf, goes, type Migration } from './migration';
import { compareCounts, isAudience, NO_RULES, recipeOf } from './migration-audience';
import { same, type Cloud } from './migration-cloud';
import { dataOf } from './migration-data';
import type { GroundCheck } from './migration-ground';
import { lackingFor, type Needs } from './migration-places';
import type { Point, State } from './migration-ready';

const some = (x: number, one: string, many: string) => `${x.toLocaleString('en')} ${x === 1 ? one : many}`;
const wave = (w: number) => (w ? `Wave ${w}` : 'What’s in no wave');

export function dataPoints(m: Migration, cloud: Cloud | null, needs: Needs, checks: readonly GroundCheck[]): Point[] {
  const point = (id: string, title: string, text: string, state: State, names: readonly string[] = [], firm = false, tab: Point['tab'] = 'data'): Point => ({ id, phase: 'before', title, text, state, items: names.slice(0, 5), more: Math.max(0, names.length - 5), ...(firm ? { firm } : {}), tab });
  if (!cloud) return needs.rows.length ? [point('data', 'The data is in Data Cloud', 'Data Cloud wasn’t read yet.', 'unknown')] : [];
  const out: Point[] = [];

  // ---- The ground
  const of = (s: GroundCheck['state']) => checks.filter((c) => c.state === s).map((c) => c.title);
  const [missing, unread, look] = [of('missing'), of('unread'), of('look')];
  out.push(point('data-ground', 'Data Cloud is ready', missing.length ? `${some(missing.length, 'thing is', 'things are')} missing.` : unread.length ? `${some(unread.length, 'check', 'checks')} couldn’t say, or nobody asked.` : look.length ? `Nothing is missing. ${some(look.length, 'thing is', 'things are')} worth a look.` : 'Every check is good.', missing.length ? 'open' : unread.length ? 'unknown' : 'done', missing.length ? missing : unread.length ? unread : look, true));
  if (cloud.none) return out;

  // ---- The graph
  if (needs.rows.some((r) => r.hows.some((h) => h === 'text' || h === 'decision'))) {
    const { graph, state } = needs.chosen;
    const made = graph && Object.values(dataOf(m).made).find((x) => x.kind === 'graph' && x.orgId === cloud.orgId && same(x.name, graph.name));
    const title = 'The data graph is made and filled';
    out.push(
      state === 'none' ? point('data-graph', title, 'No graph is on the Unified Individual, so no text can use a field.', 'open', [], true)
        : !graph ? point('data-graph', title, state === 'unread' ? 'The graphs couldn’t be read.' : 'Say which graph messages use.', 'unknown')
          : made && !made.full ? point('data-graph', title, `${graph.label} was made for this move, and nobody saw it filled yet. Look under Data, The data graph.`, 'open', [], true)
            : /fail|error/i.test(graph.status ?? '') ? point('data-graph', title, `${graph.label} failed its last run.`, 'open', [], true)
              : point('data-graph', title, made ? `${graph.label} is filled.` : graph.status ? `${graph.label} was there before the move, and its state is ${graph.status.toLowerCase()}.` : `The state of ${graph.label} wasn’t read.`, made || /ready|active/i.test(graph.status ?? '') ? 'done' : 'unknown'),
    );
  }

  // ---- Wave after wave
  const going = assetsOf(m).filter((a) => goes(choiceOf(m, assetKey(a))));
  const waveOf = (k: string) => choiceOf(m, k).wave || 0;
  const waves = [...new Set(going.map((a) => waveOf(assetKey(a))))].sort((a, b) => (a || Infinity) - (b || Infinity));
  for (const w of waves) {
    const keys = new Set(going.map(assetKey).filter((k) => waveOf(k) === w));
    const rows = needs.rows.filter((r) => r.need.uses.some((u) => keys.has(u.asset)));
    if (rows.length) {
      // What the same field lacks for another wave isn't this one's problem.
      const short = [...keys].flatMap((k) => lackingFor(needs, k));
      const names = (enough: false | null) => [...new Set(short.filter((x) => x.enough === enough).map((x) => x.row.need.label))];
      const [gone, unsure] = [names(false), names(null)];
      out.push(point(`data-wave:${w}`, `${wave(w)} has its data`, gone.length ? `${some(gone.length, 'field isn’t', 'fields aren’t')} where ${gone.length === 1 ? 'it has' : 'they have'} to be, of ${rows.length}. It can’t start before.` : unsure.length ? `${some(unsure.length, 'field', 'fields')} of ${rows.length} couldn’t be checked.` : `All ${rows.length} fields are where they have to be.`, gone.length ? 'open' : unsure.length ? 'unknown' : 'done', gone.length ? gone : unsure, true));
    }
    const lists = going.filter((a) => keys.has(assetKey(a)) && isAudience(a) && recipeOf(a, m.rules[assetKey(a)] ?? NO_RULES).becomes === 'segment');
    if (!lists.length) continue;
    const all = cloud.segments.got;
    const uncounted = lists.filter((a) => typeof a.usage?.members !== 'number').map((a) => a.name);
    const off = lists.flatMap((a) => {
      const api = m.rules[assetKey(a)]?.segment ?? '';
      const s = all?.find((x) => same(x.api, api));
      if (!api) return [`${a.name}: no segment yet`];
      if (!s) return all ? [`${a.name}: its segment isn’t in this org`] : [];
      if (s.members === null) return [`${a.name}: not counted`];
      const c = compareCounts(a.usage?.members ?? null, !!a.atLeast, s.members);
      return c && c.tone !== 'green' ? [`${a.name}: ${c.text}`] : [];
    });
    out.push(point(`data-segments:${w}`, `The segments of ${w ? `wave ${w}` : 'what’s in no wave'} have the same people as before`, off.length ? `${off.length} of ${lists.length} ${lists.length === 1 ? 'doesn’t' : 'don’t'}. Where the numbers differ for a good reason, say it in a note.` : !all ? `The segments couldn’t be read: ${cloud.segments.why}` : uncounted.length ? `${some(uncounted.length, 'list wasn’t', 'lists weren’t')} counted in what was read, so there’s nothing to compare.` : `All ${lists.length} do.`, off.length ? 'open' : all && !uncounted.length ? 'done' : 'unknown', off.length || !all ? off : uncounted, false, 'audiences'));
  }
  return out;
}
