import { describe, expect, it } from 'vitest';
import { forAdmin, NEEDS, permissions } from './marketing-guide';

describe('the guide to Marketing Cloud access', () => {
  it('asks for Read only until something should change', () => {
    const look = permissions(['look', 'channels', 'content']);
    expect(look.flatMap((p) => p.ways).every((w) => w === 'Read')).toBe(true);
    expect(look.map((p) => p.name)).toContain('Journeys');
    expect(permissions(['look', 'change']).find((p) => p.name === 'Journeys')?.ways).toEqual(['Read', 'Write', 'Activate/Stop/Pause/Resume/Send/Schedule']);
    // What Change safely needs to run an automation and to clear a data extension.
    expect(permissions(['change']).filter((p) => ['Automations', 'Data Extensions'].includes(p.name)).map((p) => p.ways)).toEqual([['Read', 'Write', 'Execute'], ['Read', 'Write']]);
  });
  it('never asks to send emails or messages, and never for the same box twice', () => {
    const all = permissions(NEEDS.map((n) => n.key));
    expect(all.filter((p) => p.group === 'Channels').flatMap((p) => p.ways)).not.toContain('Send');
    expect(all.filter((p) => p.group === 'Channels').every((p) => p.ways.join() === 'Read')).toBe(true);
    expect(new Set(all.map((p) => p.name)).size).toBe(all.length);
  });
  it('writes a message that lists the boxes and says what they can’t do', () => {
    expect(forAdmin(['look'])).toContain('- Automation > Journeys: Read\n');
    expect(forAdmin(['look'])).toContain('can’t change or send anything');
    expect(forAdmin(['look', 'change'])).not.toContain('can’t change or send anything');
  });
});
