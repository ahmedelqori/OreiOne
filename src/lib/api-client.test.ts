import { describe, expect, it } from 'vitest';
import { CATALOG, curl, headersFor, paramsOf, problemWith, restEndpoints, START, wire, withParams, type ApiRequest } from './api-client';

const req = (over: Partial<ApiRequest>): ApiRequest => ({ ...START, ...over });

describe('API client', () => {
  it('sends addresses once encoded, never twice', () => {
    expect(wire("/services/data/v{{version}}/query?q=SELECT Id FROM Account WHERE Name LIKE 'A%'", '68.0')).toBe("/services/data/v68.0/query?q=SELECT%20Id%20FROM%20Account%20WHERE%20Name%20LIKE%20'A%25'");
    expect(wire('/x?q=a%26b&n=é#{y}', '68.0')).toBe('/x?q=a%26b&n=%C3%A9%23%7By%7D');
  });

  it('keeps the address and its parameters together', () => {
    const path = '/services/data/v68.0/query?q=SELECT Id FROM Account WHERE Name = \'A%26B\'&x=1';
    expect(paramsOf(path)).toEqual([['q', "SELECT Id FROM Account WHERE Name = 'A&B'"], ['x', '1']]);
    expect(withParams(path, paramsOf(path))).toBe(path);
    expect(paramsOf(withParams('/a', [['q', '1+1=2'], ['', ''], ['b', '50%']]))).toEqual([['q', '1+1=2'], ['b', '50%']]);
    expect(withParams(path, [])).toBe('/services/data/v68.0/query');
  });

  it('says what’s wrong before sending', () => {
    expect(problemWith(req({ path: 'https://evil.example' }))).toMatch(/Start the address/);
    expect(problemWith(req({ path: '//evil.example' }))).toMatch(/Start the address/);
    expect(problemWith(req({ path: '/a/{RecordId}' }))).toBe('Fill in {RecordId} in the address.');
    expect(problemWith(req({ path: '/search?q=FIND {Acme}' }))).toBeNull();
    expect(problemWith(req({ path: '/a/{{token}}' }))).toMatch(/Only/);
    expect(problemWith(req({ method: 'POST', body: '{a' }))).toMatch(/valid JSON/);
    expect(problemWith(req({ method: 'POST', body: '<a/>', headers: [['content-type', 'text/xml']] }))).toBeNull();
    // Every sample is ready to send, or says what to fill in.
    for (const { request } of CATALOG.flatMap((g) => g.items)) expect(problemWith(request) ?? 'Fill in').toMatch(/^Fill in/);
  });

  it('asks for JSON unless told otherwise, and leaves the token out of cURL', () => {
    expect(headersFor(req({ method: 'POST', body: '{}', headers: [['accept', 'text/csv'], ['', 'x']] }))).toEqual([['accept', 'text/csv'], ['Content-Type', 'application/json']]);
    const text = curl(req({ method: 'POST', path: '/a b', body: '{"n":"O\'Neil"}' }), 'https://a.my.salesforce.com/', '68.0');
    expect(text).toContain("curl -X POST 'https://a.my.salesforce.com/a%20b'");
    expect(text).toContain('Bearer $ACCESS_TOKEN');
    expect(text).toContain(`--data-raw '{"n":"O'\\''Neil"}'`);
  });

  it('finds what an Apex REST class answers', () => {
    const body = "// @RestResource(urlMapping='/no/*')\n@RestResource(urlMapping = '/orders/v1/*')\nglobal class A { @HttpGet global static void a() {} /* @HttpPut */ @HttpPost global static void b() {} }";
    expect(restEndpoints('A', null, body).map((e) => [e.request.method, e.request.path])).toEqual([['GET', '/services/apexrest/orders/v1/'], ['POST', '/services/apexrest/orders/v1/']]);
    expect(restEndpoints('A', 'ns', body)[0].request.path).toBe('/services/apexrest/ns/orders/v1/');
    expect(restEndpoints('A', 'ns', '(hidden)')).toEqual([]);
  });
});
