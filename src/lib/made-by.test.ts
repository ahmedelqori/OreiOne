// OreiOne is made by one person. Others are contributors in package.json (AGENTS.md).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');

it('names only its maker as the maker', () => {
  expect(JSON.parse(read('package.json')).author).toBe('Ahmed EL Qori');
  expect(read('src-tauri/Cargo.toml')).toContain('\nauthors = ["Ahmed EL Qori"]\n');
  expect(JSON.parse(read('src-tauri/tauri.conf.json')).bundle.copyright).toBe('Copyright 2026 Ahmed EL Qori. Licensed under Apache 2.0.');
  expect(read('NOTICE').split('\n')[1]).toBe('Copyright 2026 Ahmed EL Qori');
  expect(read('README.md')).toContain('\nMade by Ahmed EL Qori. Not made by,');
  expect(read('src/components/Dialogs.tsx')).toContain('>Made by Ahmed EL Qori</p>');
});
