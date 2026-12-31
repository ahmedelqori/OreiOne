import { describe, expect, it } from 'vitest';
import { canStopSignIn, errorDetail, errorText, type SfError } from './types';

const busy = (signIn: boolean | null): SfError => ({
  kind: 'portBusy',
  message: 'Port 1717 is taken.',
  name: null,
  portBusy: { port: 1717, holder: signIn === null ? null : { pid: 4821, app: 'node', signIn } },
});

describe('canStopSignIn', () => {
  it('is true only for an earlier sf sign-in holding the port', () => {
    expect(canStopSignIn(busy(true))).toBe(true);
    expect(canStopSignIn(busy(false))).toBe(false);
    expect(canStopSignIn(busy(null))).toBe(false);
  });

  it('is false for other errors', () => {
    expect(canStopSignIn({ kind: 'command', message: 'Cannot start the OAuth redirect server on port 1717.', name: 'PortInUseError' })).toBe(false);
    expect(canStopSignIn(new Error('x'))).toBe(false);
    expect(canStopSignIn(null)).toBe(false);
  });

  it('keeps the message from the core', () => {
    expect(errorText(busy(true))).toBe('Port 1717 is taken.');
  });

  it('says what’s wrong with a Data Cloud query, not its JSON', () => {
    const said = (message: string) => errorText({ kind: 'command', name: null, message });
    const json = '{"errorMessage":"INVALID_ARGUMENT: unknown column \\"id\\" [TraceId:1]","primaryMessage":"unknown column \\"id\\"","customerHint":"Did you mean \\"id__c\\"?","customerDetail":"\\nline 1, column 8: SELECT id';
    expect(said(`${json}"}`)).toBe('Unknown column "id" (line 1, column 8). Did you mean "id__c"?');
    // The core keeps the first 500 characters.
    expect(said(json)).toBe('Unknown column "id". Did you mean "id__c"?');
    expect(said('{"other":1}')).toBe('{"other":1}');
  });
});

describe('errorDetail', () => {
  const blocked: SfError = { kind: 'network', message: "Couldn't check for a new version. This network may be blocking npm.", name: null, detail: 'io: invalid peer certificate: UnknownIssuer' };

  it('keeps the technical text apart from the message', () => {
    expect(errorDetail(blocked)).toBe('io: invalid peer certificate: UnknownIssuer');
    expect(errorText(blocked)).not.toContain('certificate');
  });

  it('is nothing for other errors', () => {
    expect(errorDetail(busy(true))).toBeUndefined();
    expect(errorDetail(new Error('x'))).toBeUndefined();
    expect(errorDetail(null)).toBeUndefined();
  });
});

it('says in words that a connection dropped, and keeps other messages', () => {
  const e = (message: string) => ({ kind: 'command', message, name: null });
  expect(errorText(e('fetch failed'))).toContain('look first whether it went through');
  expect(errorText(e('The fetch failed for row 3'))).toBe('The fetch failed for row 3');
});
