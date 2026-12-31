import { describe, expect, it } from 'vitest';
import { checkTemplate, SAMPLE_TEMPLATE, type Part } from './template-check';

const run = (part: Part, text: string, kind: 'template' | 'gear' = 'template') => checkTemplate({ kind, hbs: '', client: '', server: '', [part]: text })[part];
const all = (part: Part, text: string, kind?: 'gear') => run(part, text, kind).map((f) => f.message).join('\n');
const outer = (inner: string) => `<div data-evg-campaign-id="{{campaign}}" data-evg-experience-id="{{experience}}" data-evg-user-group="{{userGroup}}">${inner}</div>`;
const client = (apply: string, rest = 'reset: () => { Evergage.cashDom("#a").remove(); }, control: () => {}') => `registerTemplate({ apply: ${apply}, ${rest} });`;
const good = '(context, template) => { return Evergage.DisplayUtils.bind("a").pageElementLoaded("#z").then((el) => { Evergage.cashDom(el).html(template(context)); }); }';

describe('checking a template', () => {
  it('finds the mistakes of the example, and only those', () => {
    const r = checkTemplate(SAMPLE_TEMPLATE);
    expect(r.hbs.map((f) => `${f.level} ${f.rule}`)).toEqual(['warning Statistics', 'warning Not escaped', 'warning Not escaped', 'tip Statistics', 'tip Statistics']);
    expect(r.client.map((f) => `${f.level} ${f.rule}`)).toEqual(['warning Statistics', 'warning Stops when missing', 'warning Control group', 'tip Flicker']);
    expect(r.server.map((f) => `${f.level} ${f.rule}`)).toEqual(['tip Personal data']);
  });
  it('has nothing to say about a clean one', () => {
    expect(run('hbs', outer('<a href="{{url}}">{{title}}</a>'))).toEqual([]);
    expect(run('client', client(good))).toEqual([]);
    expect(run('server', 'export class A { run(context) { return { title: "x" }; } }')).toEqual([]);
  });
  it('its corrections give text it accepts', () => {
    let t = SAMPLE_TEMPLATE.hbs;
    for (let i = 0; i < 9; i++) {
      const fix = run('hbs', t).find((f) => f.fix)?.fix;
      if (!fix) break;
      for (const e of [...fix.edits].reverse()) t = t.slice(0, e.from) + e.text + t.slice(e.to);
    }
    expect(run('hbs', t).filter((f) => f.level !== 'tip')).toEqual([]);
    expect(t).toContain('alt="{{name}}"');
  });
  it('checks the Handlebars', () => {
    expect(all('hbs', outer('{{#if a}}x'))).not.toBe('');
    expect(all('hbs', outer('<a onclick="go(\'{{id}}\')">a</a>'))).toContain('inside code');
    expect(all('hbs', outer('<script>x()</script>'))).toContain('doesn’t run');
    expect(all('hbs', outer('<button data-evg-dismissal>x</button>'))).toBe('');
    expect(all('hbs', '<!-- data-evg-campaign-id --><div></div>')).toContain('aren’t counted');
  });
  it('takes own counting for what it is', () => {
    expect(checkTemplate({ kind: 'template', hbs: '<div>a</div>', client: `Evergage.sendStat({}); ${client(good)}`, server: '' }).hbs).toEqual([]);
  });
  it('checks the client code', () => {
    expect(all('client', 'const a = 1;')).toContain('registerTemplate()');
    expect(all('client', client(good, 'reset: () => {}'))).toContain('reset does nothing');
    expect(all('client', client(good, 'reset: () => { x(); }, control: () => { Evergage.cashDom("#a").html("b"); }'))).toContain('for the control group');
    expect(all('client', client(good).replace('template(context)', '"<b>" + context.name + "</b>"'))).toContain('it escapes them');
    expect(all('client', 'if (context.isControl) {}')).toContain('userGroup');
    expect(all('client', client('myApply'))).toBe('');
    expect(all('client', 'setInterval(() => a(), 50)', 'gear')).toContain('Nothing stops this');
  });
  it('asks less of a gear', () => {
    expect(run('client', 'window.acme = 1;', 'gear')).toEqual([]);
  });
  it('never fails on half a text', () => {
    for (const p of ['hbs', 'client', 'server'] as const) for (let i = 0; i < SAMPLE_TEMPLATE[p].length; i += 5) expect(() => run(p, SAMPLE_TEMPLATE[p].slice(0, i))).not.toThrow();
  });
});
