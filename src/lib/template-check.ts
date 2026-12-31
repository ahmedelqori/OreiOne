// What's commonly wrong in a campaign template of Marketing Cloud Personalization (Interaction Studio):
// its Handlebars, the code that runs in the browser, and the code that runs on the server. For a gear, only
// what's true of any code on a page is checked. Nothing is run.

import type { Span } from './amp-parse';
import { checkHtml, checkSecrets, type Finding, type Level } from './code-check';
import { bodyOf, Code, prop, textOf } from './sitemap-read';
import { missingElements, needsJquery, PERSONAL, selectorsIn, weakSelectors } from './sitemap-check';
import { eachNode, parseStache } from './stache-parse';

export type Part = 'hbs' | 'client' | 'server';
export type Kind = 'template' | 'gear';
export interface TemplateText {
  kind: Kind;
  hbs: string;
  client: string;
  server: string;
}

const RANK: Record<Level, number> = { secret: 0, error: 1, warning: 2, tip: 3 };

export function checkTemplate(t: TemplateText): Record<Part, Finding[]> {
  const list = () => {
    const all: Finding[] = [];
    return { all, add: (at: Span, level: Level, rule: string, message: string, fix?: Finding['fix']) => void all.push({ from: at.from, to: Math.max(at.to, at.from + 1), level, rule, message, fix }) };
  };
  const secrets = (text: string, open: boolean): Finding[] =>
    checkSecrets(text).map((f) => ({ ...f, message: `${f.message.split('. ')[0]}. ${open ? 'Everybody who visits the site can read it.' : 'Everybody who can open the template can read it.'} Remove it, and change it now that it was here.` }));
  const own = /\bsendStat\s*\(/.test(t.client);
  const done = (x: Finding[]) => x.sort((a, b) => RANK[a.level] - RANK[b.level] || a.from - b.from);
  const gear = t.kind === 'gear';

  // --- Handlebars -----------------------------------------------------------
  const h = list();
  if (t.hbs.trim() && !gear) {
    const text = t.hbs;
    const { body, problems } = parseStache(text, 'hbs');
    for (const p of problems) h.add(p, 'error', 'Can’t be read', p.message);
    // Only what's really in the page counts, not what's in a comment.
    const html = text.replace(/<!--[\s\S]*?-->|\{\{!--[\s\S]*?--\}\}|\{\{![^}]*\}\}/g, (m) => ' '.repeat(m.length));
    const first = /<[a-z][^\s>]*/i.exec(html);
    const at = { from: first?.index ?? 0, to: (first?.index ?? 0) + (first?.[0].length ?? 1) };
    const lacks = (['campaign', 'experience', 'userGroup'] as const).filter((x) => !html.includes(`data-evg-${x === 'userGroup' ? 'user-group' : `${x}-id`}`));
    const tag = (x: string) => `data-evg-${x === 'userGroup' ? 'user-group' : `${x}-id`}="{{${x}}}"`;
    if (lacks.length && !own) h.add(at, 'warning', 'Statistics', `Views and clicks aren’t counted without ${lacks.map(tag).join(' ')} on the outer element.`, first ? { label: 'Add them', edits: [{ from: at.to, to: at.to, text: ` ${lacks.map(tag).join(' ')}` }] } : undefined);
    eachNode(body, (n) => {
      if (n.t !== 'value') return;
      const before = html.slice(0, n.from);
      const open = /<[a-z][^<>]*$/i.exec(before)?.[0] ?? '';
      if (n.raw) h.add(n, 'warning', 'Not escaped', `Three braces put “${n.name}” in the page as HTML, so whoever writes it can run code there. Use two, unless it’s formatted text that only your own people write.`, text.slice(n.from, n.from + 3) === '{{{' && text.slice(n.to - 3, n.to) === '}}}' ? { label: 'Use two braces', edits: [{ from: n.from, to: n.from + 3, text: '{{' }, { from: n.to - 3, to: n.to, text: '}}' }] } : undefined);
      else if (/\son\w+\s*=\s*(?:"[^"]*|'[^']*)$/i.test(open)) h.add(n, 'warning', 'Not escaped', `“${n.name}” is inside code here. Escaping is for HTML and doesn’t protect code. Put it in a data- attribute and read it from the client code.`);
      else if (/\s[\w-]+\s*=\s*$/.test(open)) h.add(n, 'warning', 'Not escaped', `“${n.name}” needs quotes around it: a space in it ends the attribute, and what follows becomes a new one.`, { label: 'Add quotes', edits: [{ from: n.from, to: n.from, text: '"' }, { from: n.to, to: n.to, text: '"' }] });
    });
    const script = /<script\b[^>]*>/i.exec(html);
    if (script) h.add({ from: script.index, to: script.index + script[0].length }, 'warning', 'Scripts', 'A script that’s put in the page this way doesn’t run. Put its code in the client code.');
    for (const m of html.matchAll(/<button\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) if (!/data-evg-(clickthrough|ignore-clickthrough|dismissal)/.test(m[0]) && !own) h.add({ from: m.index, to: m.index + 7 }, 'tip', 'Statistics', 'Only links are counted by themselves. Write data-evg-clickthrough on this button, or data-evg-dismissal when it closes the message.');
    eachNode(body, (n) => {
      if (n.t === 'block' && n.name === 'each' && /<a\b|<img\b/i.test(html.slice(n.from, n.to)) && !/data-evg-item-id/.test(html) && /item|product|rec|promo|article/i.test(text.slice(n.nameAt.to, n.openTo))) h.add({ from: n.from, to: n.openTo }, 'tip', 'Statistics', 'These look like catalog items. Without data-evg-item-id and data-evg-item-type on each, it isn’t counted which one was shown or clicked.');
    });
    h.all.push(...checkHtml(html, null), ...secrets(text, true));
  }

  // --- Client code ----------------------------------------------------------
  const k = list();
  if (t.client.trim()) {
    const c = new Code(t.client);
    const w = c.words;
    const sdk = w.some((x) => x.text === 'SalesforceInteractions') ? 'SalesforceInteractions' : 'Evergage';
    if (c.problems[0]) k.add(c.problems[0].at, 'error', 'Can’t be read', c.problems[0].message);
    const top = w[0] ?? { from: 0, to: 1 };
    const call = c.calls(/^registerTemplate$/)[0];
    const given = call?.args[0] ? c.value(...call.args[0]) : null;
    if (!gear && !call) k.add(top, 'error', 'Template', 'Nothing calls registerTemplate(), so the campaign shows nothing. Give it apply, reset and control.');
    if (!gear && given?.t === 'obj') {
      const span = { from: w[call.word].from, to: w[call.word].to };
      const f = (name: string) => {
        const n = prop(given, name);
        // A name that isn't made in this text says nothing about what it does.
        return n ? { n, body: bodyOf(c, n) } : null;
      };
      const apply = f('apply');
      const reset = f('reset');
      const control = f('control');
      const code = (x: { body: { a: number; b: number } | null } | null) => (x?.body ? w.slice(x.body.a, x.body.b) : []);
      const shows = (x: typeof apply) => code(x).find((y, i, all) => (/^(html|append|prepend|after|before|replaceWith)$/.test(y.text) && all[i - 1]?.text === '.' && all[i + 1]?.text === '(') || /^(innerHTML|insertAdjacentHTML)$/.test(y.text));
      if (!apply) k.add(span, 'error', 'Template', 'There is no apply, so nothing is shown.');
      else if (apply.body?.kind === 'block' && !code(apply).some((x) => x.text === 'return')) k.add(apply.n, 'warning', 'Statistics', `apply gives nothing back, so the view is counted before anything is on the page, and also when the place isn’t there. Return ${sdk}.DisplayUtils.bind(…).pageElementLoaded(…).then(…).`);
      if (!reset) k.add(span, 'error', 'Template', 'There is no reset. The site can’t take the message away again, for example when the page changes without loading.');
      else if (reset.body?.kind === 'block' && reset.body.b <= reset.body.a) k.add(reset.n, 'warning', 'Template', 'reset does nothing, so the message stays when the page changes without loading, or is there twice.');
      if (!control) k.add(span, 'warning', 'Control group', 'There is no control. People in the control group see nothing, which is right, but check in the campaign’s statistics that their views are counted: without them there is nothing to compare with.');
      else {
        const seen = shows(control);
        if (seen) k.add(seen, 'warning', 'Control group', 'This changes the page for the control group. They should see the page as it always was, or the comparison is worth nothing. Fine when it only marks what’s already there.');
      }
      const late = code(apply).find((x, i, all) => x.text === 'setTimeout' && all[i + 1]?.text === '(');
      if (late) k.add(late, 'tip', 'Flicker', `A fixed wait is too long for some and too short for others, so people see the page change. ${sdk}.DisplayUtils has pageElementLoaded for this.`);
    }
    for (const x of w) if (x.text === 'isControl') k.add(x, 'warning', 'Control group', 'isControl isn’t in the documentation of this product. Here it’s userGroup, with the value "Control".');
    for (let i = 0; i < w.length; i++) {
      const into = (w[i].text === 'innerHTML' && w[i + 1]?.text === '=') || (/^(html|append|prepend|insertAdjacentHTML)$/.test(w[i].text) && w[i - 1]?.text === '.' && w[i + 1]?.text === '(');
      if (!into) continue;
      const end = w[i + 1].text === '(' ? c.close(i + 1) : w.findIndex((x, j) => j > i && x.text === ';');
      const inside = w.slice(i + 2, end < 0 ? w.length : end);
      const glued = inside.some((x) => x.kind === 'template' && /\$\{/.test(x.text)) || (inside.some((x) => x.text === '+') && inside.some((x) => x.kind === 'str' && x.text.includes('<')));
      if (glued) k.add(w[i], 'warning', 'Not escaped', 'This puts values in the page as HTML. Let the Handlebars do it: it escapes them.');
    }
    const every = c.calls(/^setInterval$/)[0];
    if (every && !c.calls(/^clearInterval$/).length) k.add(w[every.word], 'warning', 'Goes on', 'Nothing stops this. It runs as long as the page is open.');
    k.all.push(...missingElements(c, sdk, () => 'Then the message isn’t shown.'), ...needsJquery(c, sdk), ...weakSelectors(selectorsIn(c)), ...secrets(t.client, true));
  }

  // --- Server code ----------------------------------------------------------
  const s = list();
  if (t.server.trim()) {
    const c = new Code(t.server);
    const w = c.words;
    if (c.problems[0]) s.add(c.problems[0].at, 'error', 'Can’t be read', c.problems[0].message);
    const run = c.calls(/^run$/).find((x) => w[x.word - 1]?.text !== '.');
    const open = run ? w.findIndex((x, i) => i > c.close(run.open) && x.text === '{' && x.depth === w[run.word].depth) : -1;
    if (run && open > 0 && !gear) {
      const inside = w.slice(open + 1, c.close(open));
      const back = inside.find((x) => x.text === 'return');
      if (!back) s.add(w[run.word], 'warning', 'Template', 'run gives nothing back, so the Handlebars gets nothing from it.');
      else {
        const bad = w.slice(w.indexOf(back), Math.min(c.close(open), w.length)).find((x) => x.kind === 'word' && PERSONAL.test(x.text));
        if (bad) s.add(bad, 'tip', 'Personal data', `What run gives back goes to the visitor’s browser, where any script on the page can read it. Leave ${textOf(c, bad)} out if the message doesn’t show it.`);
      }
    }
    s.all.push(...secrets(t.server, false));
  }
  return { hbs: done(h.all), client: done(k.all), server: done(s.all) };
}

export const SAMPLE_TEMPLATE: TemplateText = {
  kind: 'template',
  hbs: `<div id="acme-hero" data-evg-campaign-id="{{campaign}}" data-evg-experience-id="{{experience}}">
  <h2>{{header}}</h2>
  <p>{{{subheader}}}</p>
  {{#each products}}
    <a href="{{url}}"><img src="{{imageUrl}}" alt={{name}}></a>
  {{/each}}
  <button>{{ctaText}}</button>
</div>
`,
  client: `(function() {
  function apply(context, template) {
    const html = template(context);
    setTimeout(() => {
      document.querySelector("#home-hero").insertAdjacentHTML("afterbegin", html);
    }, 1500);
  }

  function reset(context, template) {
    Evergage.cashDom("#acme-hero").remove();
  }

  registerTemplate({
    apply: apply,
    reset: reset
  });
})();
`,
  server: `export class AcmeHero implements CampaignTemplateComponent {
  @title("Header")
  header: string;

  run(context: CampaignComponentContext) {
    return { products: [], email: context.user.attributes.emailAddress };
  }
}
`,
};
