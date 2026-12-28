// Looks after the extension store at https://quickweb.zetalon.com/store/. Usage:
//   node store/store.mjs check          checks what catalog.json says; needs no key, for suggestions
//   node store/store.mjs mirror         gets the newest version of every extension
//   node store/store.mjs sign           signs the list that QuickWeb reads
//   node store/store.mjs build          writes the website to store/build/store
//   node store/store.mjs publish        uploads that to the server
//   node store/store.mjs update         mirror, sign, build and publish
//   node store/store.mjs pack <folder>  packages an extension of our own
// See README.md.
import {createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify} from 'node:crypto';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {readCrx, readDay, readManifest, readZip} from './crx.mjs';
import {buildSite} from './site.mjs';

const HERE = import.meta.dirname, KEYS = join(homedir(), '.quickweb'), KEY = join(KEYS, 'update-signing-key.pem');
const CATALOG = join(HERE, 'catalog.json'), PACKAGED = join(HERE, 'packages.json'), SIGNED = join(HERE, 'catalog.txt'), PREFIX = 'QuickWeb store\n';
const OWN = join(HERE, 'packages'), BUILD = join(HERE, 'build'), MIRROR = join(BUILD, 'mirror');
const HOST = 'https://quickweb.zetalon.com/store/', SERVER = process.env.QUICKWEB_STORE_SERVER ?? 'second', SERVER_FOLDER = '/srv/quickweb-store';
const fail = message => { throw new Error(message); };
const sha256 = data => createHash('sha256').update(data).digest('hex');
const readJson = (file, otherwise) => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : otherwise;
const writeJson = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const catalog = readJson(CATALOG);
// The package that belongs to each ID: file, version, sha256, size, and whether it is Chrome's.
const packages = readJson(PACKAGED, {});
const writePackages = () => writeJson(PACKAGED, Object.fromEntries(catalog.items.filter(item => packages[item.id]).map(item => [item.id, packages[item.id]])));
const slugOf = name => name.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const FIELDS = ['id', 'name', 'summary', 'about', 'author', 'category', 'license', 'homepage', 'source'];
// Addresses of the website that aren't extensions.
const TAKEN = ['index', 'add', 'remove', 'files', 'icons', 'needs-quickweb', 'not-found', 'catalog', 'store'];
function problemsOf(item) {
  const problems = FIELDS.filter(field => typeof item[field] !== 'string' || !item[field]).map(field => `${field} is missing`);
  if (problems.length) return problems;
  if (!/^[a-p]{32}$/.test(item.id)) problems.push('the id is wrong');
  for (const field of ['homepage', 'source']) if (!/^https:\/\//.test(item[field])) problems.push(`the ${field} has to be https`);
  if (!slugOf(item.name) || TAKEN.includes(slugOf(item.name))) problems.push('the name can\'t be used as an address');
  if (catalog.items.filter(other => other.id === item.id || slugOf(other.name) === slugOf(item.name)).length > 1) problems.push('it is there twice');
  return problems;
}

async function download(item) {
  const url = 'https://clients2.google.com/service/update2/crx?response=redirect&prodversion=159.0.0.0&acceptformat=crx3&x=' + encodeURIComponent(`id=${item.id}&uc`);
  const answer = await fetch(url), data = Buffer.from(await answer.arrayBuffer());
  if (!answer.ok || !data.length) fail(`can't be downloaded (${answer.status})`);
  const manifest = readManifest(readCrx(data).zip);
  if (manifest.manifest_version !== 3) fail(`uses Manifest V${manifest.manifest_version}, which doesn't run any more`);
  if (!/^\d+(\.\d+){0,3}$/.test(manifest.version)) fail('has a strange version');
  return {data, manifest};
}

// Does something for every extension, four at a time, and says how it went.
async function forEach(items, fn) {
  const queue = [...items]; let bad = 0;
  await Promise.all(Array.from({length: 4}, async () => {
    for (let item; (item = queue.shift());) {
      try {
        const problems = problemsOf(item);
        if (problems.length) fail(problems.join(', '));
        console.log(`ok   ${item.name}${await fn(item) ?? ''}`);
      } catch (error) { bad++; console.log(`BAD  ${item.name}: ${error.message}`); }
    }
  }));
  if (bad) fail(`${bad} of ${items.length} have a problem.`);
}

const isOwn = item => packages[item.id]?.chrome === false;

const check = () => forEach(catalog.items, async item => { if (!isOwn(item)) await download(item); });

async function mirror() {
  mkdirSync(MIRROR, {recursive: true});
  try {
    await forEach(catalog.items, async item => {
      if (isOwn(item)) return;
      const {data, manifest} = await download(item), old = packages[item.id], hash = sha256(data);
      // The hash is part of the name: a file that is on the server never changes.
      const file = `${slugOf(item.name)}-${manifest.version}-${hash.slice(0, 8)}.crx`;
      writeFileSync(join(MIRROR, file), data);
      if (old?.sha256 === hash) return;
      packages[item.id] = {file, version: manifest.version, sha256: hash, size: data.length, chrome: true};
      return `: ${old ? old.version + ' -> ' : ''}${manifest.version}`;
    });
  } finally {
    writePackages();
  }
}

// Reads a package that is on this computer, and makes sure that it is the right one.
function readPackage(item) {
  const entry = packages[item.id], file = entry && join(entry.chrome ? MIRROR : OWN, entry.file);
  if (!entry || !existsSync(file)) fail(`${item.name} has no package here. Run: node store/store.mjs mirror`);
  const data = readFileSync(file);
  if (sha256(data) !== entry.sha256) fail(`The package of ${item.name} has been changed.`);
  return {file, data, entry};
}

function readKey() {
  if (!existsSync(KEY)) fail(`The signing key is missing: ${KEY}`);
  return createPrivateKey(readFileSync(KEY));
}

function signCatalog() {
  for (const item of catalog.items) if (problemsOf(item).length) fail(`${item.name || item.id}: ${problemsOf(item).join(', ')}`);
  // Only what QuickWeb needs: the rest is on the website.
  const items = catalog.items.map(item => { const {file, sha256, chrome} = readPackage(item).entry; return {id: item.id, file, sha256, chrome}; });
  const old = existsSync(SIGNED) ? JSON.parse(readFileSync(SIGNED, 'utf8').split('\n').slice(1).join('\n')) : {version: 0};
  if (JSON.stringify(old.items) === JSON.stringify(items)) return console.log(`Still version ${old.version}: nothing has changed.`);
  // QuickWeb never goes back to a catalogue with a lower version than one it has seen.
  const json = JSON.stringify({version: old.version + 1, items}), key = readKey(), signature = sign(null, Buffer.from(PREFIX + json), key);
  if (!verify(null, Buffer.from(PREFIX + json), createPublicKey(key), signature)) fail('The signature is wrong.');
  writeFileSync(SIGNED, `${signature.toString('base64')}\n${json}`);
  console.log(`Signed version ${old.version + 1} with ${items.length} extensions.`);
}

function build() {
  const out = join(BUILD, 'store');
  rmSync(out, {recursive: true, force: true});
  mkdirSync(join(out, 'files'), {recursive: true});
  const signed = readFileSync(SIGNED, 'utf8'), {version, items} = JSON.parse(signed.split('\n').slice(1).join('\n'));
  const extensions = catalog.items.map(item => {
    const {file, data, entry} = readPackage(item);
    if (items.find(other => other.id === item.id)?.sha256 !== entry.sha256) fail(`${item.name} isn't signed. Run: node store/store.mjs sign`);
    copyFileSync(file, join(out, 'files', entry.file));
    const {zip} = readCrx(data), manifest = readManifest(zip);
    return {...item, ...entry, slug: slugOf(item.name), date: readDay(zip), manifest, read: name => readZip(zip, name)};
  });
  buildSite(out, extensions);
  copyFileSync(SIGNED, join(out, 'catalog.txt'));
  // What the browser asks for when it looks for newer versions of our own extensions. Those from the Chrome Web Store get theirs from there.
  const apps = extensions.filter(item => !item.chrome).map(item =>
      `  <app appid="${item.id}">\n    <updatecheck codebase="${HOST}files/${item.file}" version="${item.version}" hash_sha256="${item.sha256}"/>\n  </app>\n`);
  writeFileSync(join(out, 'updates.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">\n${apps.join('')}</gupdate>\n`);
  console.log(`Built the website for version ${version} with ${extensions.length} extensions.`);
}

function publish() {
  if (!existsSync(join(BUILD, 'store', 'catalog.txt'))) fail('Run first: node store/store.mjs build');
  const ssh = (command, input) => execFileSync('ssh', [SERVER, command], {input, encoding: 'utf8', maxBuffer: 1 << 24, stdio: ['pipe', 'pipe', 'inherit']});
  const there = new Set(ssh(`test -w ${SERVER_FOLDER} && cd ${SERVER_FOLDER} && mkdir -p store/files store/icons && find store/files store/icons -type f`).split('\n'));
  const all = readdirSync(join(BUILD, 'store'), {recursive: true, withFileTypes: true}).filter(e => e.isFile())
      .map(e => join(e.parentPath, e.name).slice(BUILD.length + 1).replaceAll('\\', '/')).filter(name => !there.has(name));
  // Packages and pictures first, and the catalogue last, so that nothing ever points to something that isn't there yet.
  const late = name => name === 'store/catalog.txt' ? 2 : /^store\/(files|icons)\//.test(name) ? 0 : 1;
  for (const step of [0, 1, 2]) {
    const names = all.filter(name => late(name) === step);
    if (!names.length) continue;
    const tar = execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-c', '-f', '-', '-C', BUILD, ...names], {maxBuffer: 1 << 30});
    // Unpacked beside the old files and then moved, so that nobody gets half a file.
    ssh(`set -e; cd ${SERVER_FOLDER}; rm -rf .new; mkdir .new; tar -x -f - -C .new --no-same-owner --no-same-permissions; chmod -R u=rwX,go=rX .new; cd .new; find store -type f | while IFS= read -r f; do mkdir -p "../$(dirname "$f")"; mv -f "$f" "../$f"; done; cd ..; rm -rf .new`, tar);
  }
  console.log(`Uploaded ${all.length} files to ${SERVER}.`);
}

// A field of protobuf that holds bytes.
function field(number, data) {
  const varint = value => { const bytes = []; do { bytes.push(value % 128 | (value > 127 ? 128 : 0)); value = Math.floor(value / 128); } while (value); return Buffer.from(bytes); };
  return Buffer.concat([varint(number * 8 + 2), varint(data.length), data]);
}

function pack(folder) {
  if (!folder || !existsSync(join(folder, 'manifest.json'))) fail('Name a folder with a manifest.json in it.');
  folder = resolve(folder);
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')), slug = slugOf(manifest.name), keyFile = join(KEYS, 'extensions', `${slug}.pem`);
  if (manifest.manifest_version !== 3) fail('The extension has to use Manifest V3.');
  if (manifest.update_url !== HOST + 'updates.xml') fail(`Its manifest.json needs "update_url": "${HOST}updates.xml", or it never updates.`);
  if (!slug) fail('The name has to have letters.');
  // The key decides the ID, so an extension keeps its own for ever.
  if (!existsSync(keyFile)) {
    mkdirSync(join(KEYS, 'extensions'), {recursive: true});
    writeFileSync(keyFile, generateKeyPairSync('rsa', {modulusLength: 2048}).privateKey.export({type: 'pkcs8', format: 'pem'}), {flag: 'wx', mode: 0o600});
    console.log(`Made ${keyFile}. Keep a backup: without it, the extension can't be updated.`);
  }
  const key = createPrivateKey(readFileSync(keyFile)), publicKey = createPublicKey(key).export({type: 'spki', format: 'der'});
  const rawId = createHash('sha256').update(publicKey).digest().subarray(0, 16);
  const id = [...rawId.toString('hex')].map(digit => String.fromCharCode(97 + parseInt(digit, 16))).join('');

  const work = mkdtempSync(join(tmpdir(), 'quickweb-pack-'));
  let zip;
  try {
    // The tar of Windows writes ZIP files too.
    execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-c', '-f', join(work, 'a.zip'), '-C', folder, ...readdirSync(folder).filter(name => !name.startsWith('.'))]);
    zip = readFileSync(join(work, 'a.zip'));
  } finally {
    rmSync(work, {recursive: true});
  }
  const signedData = field(1, rawId), size = Buffer.alloc(4);
  size.writeUInt32LE(signedData.length);
  const signature = sign('sha256', Buffer.concat([Buffer.from('CRX3 SignedData\0'), size, signedData, zip]), key);
  const header = Buffer.concat([field(2, Buffer.concat([field(1, publicKey), field(2, signature)])), field(10000, signedData)]);
  const start = Buffer.alloc(12);
  start.write('Cr24'); start.writeUInt32LE(3, 4); start.writeUInt32LE(header.length, 8);
  const crx = Buffer.concat([start, header, zip]), hash = sha256(crx), file = `${slug}-${manifest.version}-${hash.slice(0, 8)}.crx`;
  mkdirSync(OWN, {recursive: true});
  writeFileSync(join(OWN, file), crx);

  if (!catalog.items.some(other => other.id === id)) {
    catalog.items.push({id, name: manifest.name, summary: manifest.description ?? '', about: '', author: '', category: '', license: '', homepage: manifest.homepage_url ?? '', source: ''});
    writeJson(CATALOG, catalog);
  }
  packages[id] = {file, version: manifest.version, sha256: hash, size: crx.length, chrome: false};
  writePackages();
  console.log(`Made packages/${file} with the ID ${id}. Fill in what is missing in catalog.json, then sign, build and publish.`);
}

const COMMANDS = {check, mirror, sign: signCatalog, build, publish, pack: () => pack(process.argv[3]), update: async () => { await mirror(); signCatalog(); build(); publish(); }};
try {
  await (COMMANDS[process.argv[2]] ?? (() => fail(`Usage: node store/store.mjs ${Object.keys(COMMANDS).join(' | ')}`)))();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
