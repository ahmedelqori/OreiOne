import { describe, expect, it } from 'vitest';
import { question } from './direct';

describe('a question that leaves with its page', () => {
  const asked = () => {
    let shown: { about: string; answer: (yes: boolean) => void } | null = null;
    const q = question<string>((x) => void (shown = x));
    return { q, shown: () => shown };
  };
  it('is answered by a person, and is gone after that', async () => {
    const { q, shown } = asked();
    q.open();
    for (const yes of [true, false]) {
      const answer = q.ask('acme');
      expect(shown()?.about).toBe('acme');
      shown()!.answer(yes);
      expect([await answer, shown()]).toEqual([yes ? 'yes' : 'no', null]);
    }
  });
  it('ends when the page goes, and isn’t asked where nobody sees it', async () => {
    const { q, shown } = asked();
    q.open();
    const answer = q.ask('acme');
    q.close();
    expect([await answer, shown()]).toEqual(['left', null]);
    expect([await q.ask('acme'), shown()]).toEqual(['left', null]);
    // Back on the page, it's asked again.
    q.open();
    const again = q.ask('acme');
    shown()!.answer(true);
    expect(await again).toBe('yes');
  });
  it('is one question for two that need the same yes', async () => {
    const { q, shown } = asked();
    q.open();
    const both = Promise.all([q.ask('acme'), q.ask('acme')]);
    shown()!.answer(true);
    expect(await both).toEqual(['yes', 'yes']);
  });
});
