// Makes the owner's key pair for activation keys (src-tauri/src/activation.rs), once.
// The private half goes to mdivo-sf's settings folder on this Mac and is never shown.
// The public half goes into the app, which can only check keys with it, not make them.
//
//   node scripts/make-owner-key.mjs

import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const dir = path.join(homedir(), 'Library/Application Support/com.mdivo.sf');
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
mkdirSync(dir, { recursive: true });
// "wx": an owner key that's there is never replaced, or every key given out would stop working.
writeFileSync(path.join(dir, 'activation-owner.key'), privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), { mode: 0o600, flag: 'wx' });
writeFileSync(new URL('../src-tauri/src/activation.pub', import.meta.url), publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64'));
console.log(`The private key is in ${dir}/activation-owner.key. Keep a copy somewhere safe.`);
