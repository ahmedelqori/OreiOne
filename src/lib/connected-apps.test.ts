import { describe, expect, it } from 'vitest';
import { lastUse, look, readApps, unused } from './connected-apps';

const now = Date.parse('2026-12-31T00:00:00Z');
const token = (Id: string, AppName: string, LastUsedDate: string | null, IsActive = true, CreatedDate = '2026-01-01T00:00:00.000+0000') => ({ Id, AppName, UserId: `u${Id}`, User: { Name: `P${Id}`, Username: `p${Id}@x`, IsActive }, LastUsedDate, CreatedDate, UseCount: 3 });

describe('connected apps', () => {
  const apps = readApps(
    [{ Id: '0H41', Name: 'Slack', OptionsAllowAdminApprovedUsersOnly: false }, { Id: '0H42', Name: 'Billing', OptionsAllowAdminApprovedUsersOnly: true }, { Id: '0H43', Name: 'Mule', OptionsAllowAdminApprovedUsersOnly: true }, { Id: '0H44', Name: 'Slack', OptionsAllowAdminApprovedUsersOnly: true }],
    [token('1', 'Slack', '2026-02-01T00:00:00.000+0000', false), token('2', 'Slack', '2026-12-30T00:00:00.000+0000'), token('3', 'Data Loader', null)],
    [{ Id: '0J1', ParentId: '0PS1', SetupEntityId: '0H43', Parent: { Label: '00ex', IsOwnedByProfile: true, Profile: { Name: 'Integration' } } }, { Id: '0J2', ParentId: '0PS2', SetupEntityId: 'gone', Parent: null }],
  );
  const named = (name: string) => apps.find((a) => a.name === name)!;

  it('puts sign-ins and access with their app, once', () => {
    expect(apps.map((a) => [a.name, a.id, a.signIns.length])).toEqual([['Billing', '0H42', 0], ['Data Loader', '', 1], ['Mule', '0H43', 0], ['Slack', '0H41', 2], ['Slack', '0H44', 0]]);
    expect(named('Mule').access).toEqual([{ id: '0J1', parent: '0PS1', name: 'Integration', profile: true }]);
    expect(lastUse(named('Slack'))).toBe('2026-12-30T00:00:00.000+0000');
  });
  it('says what to look at', () => {
    expect(look(named('Slack'), now).map((f) => f.what)).toEqual(['1 sign-in belongs to people who are switched off', '1 sign-in wasn’t used for 90 days', 'Anybody in the org can use it']);
    expect(look(named('Billing'), now).map((f) => f.what)).toEqual(['Nobody is approved to use it']);
    expect(look(named('Mule'), now)).toEqual([]);
  });
  it('gives a new sign-in time before it counts as unused', () => {
    const s = named('Data Loader').signIns[0];
    expect([unused(s, now), unused({ ...s, made: '2026-12-20T00:00:00Z' }, now)]).toEqual([true, false]);
  });
});
