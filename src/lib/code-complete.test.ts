import { describe, expect, it } from 'vitest';
import { completeCode, functionAt, type CodeContext } from './code-complete';
import { tokenize } from './highlight';

const c: CodeContext = { cloud: 'engagement', fields: ['FirstName', 'Points'], data: null, tables: [{ name: 'Orders', fields: ['OrderNo', 'Total'] }] };
/** The caret is where | stands. */
const at = (s: string, o: Partial<CodeContext> = {}) => completeCode(s.replace('|', ''), s.indexOf('|'), { ...c, ...o })?.items.map((i) => i.label) ?? [];
const help = (s: string) => functionAt(s.replace('|', ''), s.indexOf('|'))?.name ?? null;

describe('completeCode', () => {
  it('suggests what fits the place', () => {
    expect(at('%%[ set @a = Prop| ]%%')[0]).toBe('ProperCase');
    expect(at('%%[ set @city = 1 set @b = @c| ]%%')).toEqual(['@city']);
    expect(at('%%=Fir|=%%')).toContain('FirstName');
    expect(at('Hi %%Fir|')).toContain('%%FirstName%%');
    expect(at('%%=Lookup("Or|=%%')).toEqual(['Orders']);
    expect(at('%%=Lookup("Orders","T|=%%')).toEqual(['Total']);
    expect(at('Hello wor|')).toEqual([]);
    expect(at('Platform.Load("Core","1");\nPlatform.Function.Inse|')).toContain('Platform.Function.InsertData');
  });
  it('knows helpers and data', () => {
    const next = { cloud: 'next' as const, data: { Person: { FirstName: 'Ana', City: '' }, Orders: [{}] } };
    expect(at('{{Person.F|', next)).toEqual(['Person.FirstName']);
    expect(at('{{upp|', next)).toEqual(['uppercase']);
    expect(at('{{#ea|', next)[0]).toBe('each');
    expect(at('{!$o|', next)).toEqual(['{!$organization.Address}']);
  });
});
describe('functionAt', () => {
  it('finds the function around the caret', () => {
    expect(help('%%=Prop|erCase(x)=%%')).toBe('ProperCase');
    expect(help('%%=Concat(ProperCase(x), |)=%%')).toBe('Concat');
    expect(help('%%=Lookup("A(b", "|c")=%%')).toBe('Lookup');
    expect(help('{{format x |}}')).toBe('format');
    expect(help('<p>Lookup|</p>')).toBeNull();
  });
});
describe('colors', () => {
  const kinds = (s: string) => tokenize(s, 'mc').filter(([k]) => k).map(([k, x]) => `${k}:${x}`);
  it('never changes the text', () => {
    for (const s of ['%%[ set @a = "x', '<p title="{{x}}">%%=v(@a)=%%</p>{{#if a}}{{else}}{{!-- c --}}', 'Platform.Load("Core","1"); // hi\nvar a = `x', '<script runat="server">var a = 1; /* x */</script>', '{{', '<', "it's %%name%% 5 < 6"]) expect(tokenize(s, 'mc').map((x) => x[1]).join('')).toBe(s);
  });
  it('tells the parts apart', () => {
    expect(kinds('%%[ set @a = Lookup("A") ]%%')).toEqual(['a:%%[', 'k:set', 'v:@a', 'f:Lookup', 's:"A"', 'a:]%%']);
    expect(kinds('{{fallback Name "x"}}')).toEqual(['a:{{', 'f:fallback', 'v:Name', 's:"x"', 'a:}}']);
  });
});
