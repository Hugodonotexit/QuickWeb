// Signs a release, so that installed copies of QuickWeb update to it. Usage:
//   node release.mjs            writes quickweb-update.txt for QuickWebSetup.exe
//   node release.mjs --new-key  makes the signing key, once
// Upload both files to the GitHub release v<version>. Copies older than the release find it there within a day.
//
// The key is in ~/.quickweb, outside this repository. Whoever has it can install programs on every PC with QuickWeb,
// so never share it. Without it, installed copies can't update any more, so keep a backup.
import {createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

const HERE = import.meta.dirname, SRC = join(HERE, 'chromium', 'src'), SETUP = join(HERE, 'QuickWebSetup.exe');
const KEY = join(homedir(), '.quickweb', 'update-signing-key.pem'), PREFIX = 'QuickWeb update\n';
const fail = message => { console.error(message); process.exit(1); };
const rawPublicKey = key => createPublicKey(key).export({type: 'spki', format: 'der'}).subarray(-32);

if (process.argv.includes('--new-key')) {
  if (existsSync(KEY)) fail(`There is a key already: ${KEY}`);
  mkdirSync(join(KEY, '..'), {recursive: true});
  const {privateKey} = generateKeyPairSync('ed25519');
  writeFileSync(KEY, privateKey.export({type: 'pkcs8', format: 'pem'}), {flag: 'wx', mode: 0o600});
  console.log(`Made ${KEY}\nPublic key for chrome/installer/util/update_manifest.cc:`);
  const bytes = [...rawPublicKey(privateKey)].map(b => `0x${b.toString(16).padStart(2, '0')}`);
  for (let i = 0; i < 32; i += 8) console.log(`    ${bytes.slice(i, i + 8).join(', ')}${i < 24 ? ',' : ''}`);
  process.exit(0);
}

if (!existsSync(KEY)) fail(`The signing key is missing: ${KEY}`);
const key = createPrivateKey(readFileSync(KEY));
const source = readFileSync(join(SRC, 'chrome/installer/util/update_manifest.cc'), 'utf8');
const builtIn = source.match(/kUpdatePublicKey = \{([^}]*)\}/)[1].match(/0x[0-9a-f]{2}/gi).map(Number);
if (!rawPublicKey(key).equals(Buffer.from(builtIn))) fail('The browser is built with another public key than this one.');

const read = (file, pattern) => readFileSync(join(SRC, file), 'utf8').match(pattern);
const version = read('chrome/app/theme/chromium/BRANDING', /^QUICKWEB_VERSION=(\S+)/m)[1];
const chromium = read('chrome/VERSION', /MAJOR=(\d+)\s+MINOR=(\d+)\s+BUILD=(\d+)\s+PATCH=(\d+)/).slice(1).join('.');
const setup = readFileSync(SETUP);
// The installer's resources contain names and values as UTF-16, with zeros in between.
const inside = name => { const n = Buffer.from(name + '\0', 'utf16le'), i = setup.indexOf(n); return i < 0 ? '' : setup.subarray(i + n.length, i + n.length + 80).toString('utf16le').replace(/^\0+/, '').split('\0')[0]; };
for (const [name, wanted] of [['QuickWebVersion', version], ['FileVersion', chromium]]) {
  if (inside(name) !== wanted) fail(`QuickWebSetup.exe has ${name} "${inside(name)}" instead of ${wanted}. Run installer.cmd first.`);
}

const json = JSON.stringify({version, chromium, url: `https://github.com/Hugodonotexit/QuickWeb/releases/download/v${version}/QuickWebSetup.exe`,
  size: setup.length, sha256: createHash('sha256').update(setup).digest('hex')});
const signature = sign(null, Buffer.from(PREFIX + json), key);
if (!verify(null, Buffer.from(PREFIX + json), createPublicKey(key), signature)) fail('The signature is wrong.');
writeFileSync(join(HERE, 'quickweb-update.txt'), `${signature.toString('base64')}\n${json}`);
console.log(`Signed QuickWeb ${version} (Chromium ${chromium}). Upload QuickWebSetup.exe and quickweb-update.txt to the release v${version}.\n${json}`);
