import { describe, expect, it } from 'vitest';
import { envOf, guessEnv, orgArt, placeImage } from './org-look';
import type { Kind } from './types';

const org = (kind: Kind, instanceHost: string, alias: string | null = null, username = 'a@b.com') => ({ kind, instanceHost, alias, username });

describe('org looks', () => {
  it('guesses the environment', () => {
    const box = (name: string, alias?: string, username?: string) => guessEnv(org('sandbox', `acme--${name}.sandbox.my.salesforce.com`, alias, username));
    expect(['dev1', 'sit', 'uat', 'preprod', 'staging', 'full'].map((n) => box(n))).toEqual(['dev', 'sit', 'uat', 'preprod', 'preprod', null]);
    expect(box('full', 'acme_sit')).toBe('sit');
    expect(box('full', undefined, 'dev.team@acme.com.uat')).toBe('uat');
    expect(box('transit')).toBe(null);
    expect(guessEnv(org('prod', 'acme.my.salesforce.com', 'acme-uat'))).toBe('prod');
    expect(guessEnv(org('scratch', 'x.scratch.my.salesforce.com'))).toBe('dev');
  });

  it('prefers the chosen environment', () => {
    expect(envOf(org('sandbox', 'acme--uat.sandbox.my.salesforce.com'), { 'a@b.com': { env: 'sit' } })).toBe('sit');
  });

  it('draws every org differently, and the same each time', () => {
    const names = Array.from({ length: 200 }, (_, i) => `admin@acme.com.dev${i}`);
    expect(new Set(names.map((n) => JSON.stringify(orgArt(n)))).size).toBeGreaterThan(197);
    expect(orgArt('a@b.com')).toEqual(orgArt('a@b.com'));
    expect(orgArt('a@b.com', 1)).not.toEqual(orgArt('a@b.com'));
    for (const n of names) for (const c of orgArt(n)) expect(c.back).not.toBe(c.fill);
  });

  it('fills the square with photos and keeps wide logos whole', () => {
    expect(placeImage(512, 256 * 1.5)).toMatchObject({ y: 0, h: 128 });
    expect(placeImage(400, 100)).toEqual({ x: 0, y: 48, w: 128, h: 32 });
  });
});
