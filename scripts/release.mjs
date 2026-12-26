// Makes a new version of OreiOne in release/<version>, ready to upload:
// the signed update, latest.json that tells it exists, and a zip for new people.
// It uploads nothing itself.
//
//   npm run release 0.2.0 "What's new, in a sentence or two."
//
// Once, before the first one: put the address latest.json will have in
// src-tauri/tauri.conf.json, plugins.updater.endpoints. Copies of the app
// made before that never look for updates.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const run = (cmd, args, env) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
const stop = (why) => {
  console.error(why);
  process.exit(1);
};
const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
};

const [version = '', notes = ''] = process.argv.slice(2);
const { version: now } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const [endpoint] = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')).plugins.updater.endpoints;
const key = path.join(homedir(), 'Library/Application Support/com.mdivo.sf/updates-owner.key');
const out = path.join(root, 'release', version);

if (!/^\d+\.\d+\.\d+$/.test(version) || !notes.trim()) stop('Say the version and what is new: npm run release 0.2.0 "What\'s new."');
if (!newer(version, now)) stop(`The version has to be newer than ${now}.`);
if (!endpoint?.startsWith('https://')) stop('Put the https address of latest.json in plugins.updater.endpoints of src-tauri/tauri.conf.json first.');
if (!existsSync(key)) stop(`The update key isn't at ${key}. Without it, people's copies refuse the update.`);
if (execFileSync('git', ['status', '--porcelain'], { cwd: root }).length) stop('Commit your changes first, so the version matches what is in git.');
if (existsSync(out)) stop(`${out} is already there.`);

// tauri.conf.json takes its version from package.json.
run('npm', ['version', version, '--no-git-tag-version']);
try {
  run('npm', ['run', 'tauri', '--', 'build', '--bundles', 'app', '--config', '{"bundle":{"createUpdaterArtifacts":true}}'], { TAURI_SIGNING_PRIVATE_KEY: key, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '' });
} catch {
  run('git', ['checkout', '--', 'package.json', 'package-lock.json']);
  stop('The build failed, so the version is as it was.');
}

const built = path.join(process.env.CARGO_TARGET_DIR ?? path.join(root, 'src-tauri/target'), 'release/bundle/macos');
const file = `OreiOne-${version}.app.tar.gz`;
mkdirSync(out, { recursive: true });
renameSync(path.join(built, 'OreiOne.app.tar.gz'), path.join(out, file));
run('ditto', ['-c', '-k', '--keepParent', path.join(built, 'OreiOne.app'), path.join(out, 'OreiOne.zip')]);
// On GitHub, "latest" moves with each release, so the update needs its own release's address.
const github = /^(https:\/\/github\.com\/[^/]+\/[^/]+\/releases)\/latest\/download\//.exec(endpoint);
const latest = {
  version,
  notes: notes.trim(),
  pub_date: new Date().toISOString(),
  platforms: {
    [`darwin-${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}`]: {
      url: github ? `${github[1]}/download/v${version}/${file}` : new URL(file, endpoint).href,
      signature: readFileSync(path.join(built, 'OreiOne.app.tar.gz.sig'), 'utf8'),
    },
  },
};
writeFileSync(path.join(out, 'latest.json'), JSON.stringify(latest, null, 2));

console.log(`
OreiOne ${version} is in ${out}

1. ${github ? `Make a GitHub release with the tag v${version} and add all three files to it.` : `Upload ${file} and OreiOne.zip first, then latest.json, to ${new URL('.', endpoint).href}`}
   People's copies see it at their next start, or within a day.
2. Commit package.json and package-lock.json, which now say ${version}.

OreiOne.zip is for people who don't have the app yet.`);
