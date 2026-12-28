// Looks after the catalogue of chrome://store. Usage:
//   node store/store.mjs check          checks every extension in catalog.json against where it comes from
//   node store/store.mjs sign           signs catalog.json; copies of QuickWeb use it once it is on the main branch
//   node store/store.mjs pack <folder>  makes a package that QuickWeb hosts itself, out of an unpacked extension
// Only the holder of the signing key can sign or pack. See README.md for how to suggest an extension.
import {createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify} from 'node:crypto';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {execFileSync} from 'node:child_process';

const HERE = import.meta.dirname, KEYS = join(homedir(), '.quickweb'), KEY = join(KEYS, 'update-signing-key.pem');
const CATALOG = join(HERE, 'catalog.json'), SIGNED = join(HERE, 'quickweb-store.txt'), PREFIX = 'QuickWeb store\n';
const PACKAGES = join(HERE, 'packages'), UPDATES = join(HERE, 'updates.xml');
const BUNDLED = join(HERE, '../chromium/src/chrome/browser/resources/quickweb_store/quickweb-store.txt');
const HOST = 'https://raw.githubusercontent.com/Hugodonotexit/QuickWeb/main/store/';
const fail = message => { console.error(message); process.exit(1); };
const sha256 = data => createHash('sha256').update(data).digest('hex');
const catalog = JSON.parse(readFileSync(CATALOG, 'utf8'));

// The parts of a CRX file, version 3: a header in protobuf with the keys and signatures, and a ZIP.
function readCrx(data) {
  if (data.toString('latin1', 0, 4) !== 'Cr24' || data.readUInt32LE(4) !== 3) throw new Error('is not a CRX3 file');
  const size = data.readUInt32LE(8);
  return {header: data.subarray(12, 12 + size), zip: data.subarray(12 + size)};
}

// Reads one file of a ZIP. An extension's manifest is small, so there is no need for more than this.
async function readZip(zip, name) {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  let at = zip.readUInt32LE(end + 16);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    const [size, nameLength, extra, comment] = [zip.readUInt32LE(at + 20), ...[28, 30, 32].map(o => zip.readUInt16LE(at + o))];
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) === name) {
      const local = zip.readUInt32LE(at + 42), start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + size), {inflateRawSync} = await import('node:zlib');
      return zip.readUInt16LE(at + 10) ? inflateRawSync(data) : data;
    }
    at += 46 + nameLength + extra + comment;
  }
  throw new Error(`has no ${name}`);
}

const FIELDS = ['id', 'name', 'summary', 'author', 'category', 'license', 'homepage'];
function problemsOf(item) {
  const problems = FIELDS.filter(field => typeof item[field] !== 'string' || !item[field]).map(field => `${field} is missing`);
  if (!/^[a-p]{32}$/.test(item.id)) problems.push('the id is wrong');
  if (!/^https:\/\//.test(item.homepage)) problems.push('the homepage has to be https');
  if (item.package && !(/^https:\/\//.test(item.package.url) && /^[0-9a-f]{64}$/.test(item.package.sha256))) problems.push('the package is wrong');
  if (catalog.items.filter(other => other.id === item.id).length > 1) problems.push('it is there twice');
  return problems;
}

async function check(item) {
  const problems = problemsOf(item);
  if (problems.length) return problems.join(', ');
  try {
    const url = item.package?.url ?? 'https://clients2.google.com/service/update2/crx?response=redirect&prodversion=159.0.0.0&acceptformat=crx3&x=' +
        encodeURIComponent(`id=${item.id}&uc`);
    const local = item.package && join(HERE, item.package.url.replace(HOST, ''));
    let data;
    if (local && existsSync(local)) {
      data = readFileSync(local);
    } else {
      const answer = await fetch(url);
      data = Buffer.from(await answer.arrayBuffer());
      if (!answer.ok || !data.length) return `can't be downloaded (${answer.status})`;
    }
    if (item.package && sha256(data) !== item.package.sha256) return 'the package has another sha256';
    const manifest = JSON.parse((await readZip(readCrx(data).zip, 'manifest.json')).toString('utf8').replace(/^\uFEFF/, ''));
    if (manifest.manifest_version !== 3) return `uses Manifest V${manifest.manifest_version}, which doesn't run any more`;
    return '';
  } catch (error) {
    return error.message;
  }
}

function readKey() {
  if (!existsSync(KEY)) fail(`The signing key is missing: ${KEY}`);
  return createPrivateKey(readFileSync(KEY));
}

// A field of protobuf that holds bytes.
function field(number, data) {
  const varint = value => { const bytes = []; do { bytes.push(value % 128 | (value > 127 ? 128 : 0)); value = Math.floor(value / 128); } while (value); return Buffer.from(bytes); };
  return Buffer.concat([varint(number * 8 + 2), varint(data.length), data]);
}

function pack(folder) {
  if (!folder || !existsSync(join(folder, 'manifest.json'))) fail('Name a folder with a manifest.json in it.');
  folder = resolve(folder);
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
  if (manifest.manifest_version !== 3) fail('The extension has to use Manifest V3.');
  if (manifest.update_url !== HOST + 'updates.xml') fail(`Its manifest.json needs "update_url": "${HOST}updates.xml", or it never updates.`);
  // The key decides the ID, so an extension keeps its own for ever.
  const slug = manifest.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), keyFile = join(KEYS, 'extensions', `${slug}.pem`);
  if (!slug) fail('The name has to have letters.');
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
  const crx = Buffer.concat([start, header, zip]), name = `${slug}-${manifest.version}.crx`;
  mkdirSync(PACKAGES, {recursive: true});
  writeFileSync(join(PACKAGES, name), crx);

  const packageUrl = `${HOST}packages/${name}`;
  let item = catalog.items.find(other => other.id === id);
  if (!item) catalog.items.push(item = {id, name: manifest.name, summary: manifest.description ?? '', author: '', category: '', license: '', homepage: manifest.homepage_url ?? ''});
  item.package = {url: packageUrl, sha256: sha256(crx)};
  writeFileSync(CATALOG, JSON.stringify(catalog, null, 2) + '\n');
  console.log(`Made packages/${name} with the ID ${id}. Fill in what is missing in catalog.json, then check and sign.`);
}

function signCatalog() {
  for (const item of catalog.items) if (problemsOf(item).length) fail(`${item.name || item.id}: ${problemsOf(item).join(', ')}`);
  const key = readKey(), old = existsSync(SIGNED) ? JSON.parse(readFileSync(SIGNED, 'utf8').split('\n').slice(1).join('\n')) : {version: 0, items: []};
  if (JSON.stringify(old.items) === JSON.stringify(catalog.items)) return console.log('Nothing has changed.');
  // QuickWeb only accepts a catalogue with a higher version than the one it has.
  catalog.version = old.version + 1;
  writeFileSync(CATALOG, JSON.stringify(catalog, null, 2) + '\n');
  const json = JSON.stringify(catalog), signature = sign(null, Buffer.from(PREFIX + json), key);
  if (!verify(null, Buffer.from(PREFIX + json), createPublicKey(key), signature)) fail('The signature is wrong.');
  const text = `${signature.toString('base64')}\n${json}`;
  writeFileSync(SIGNED, text);
  if (existsSync(join(BUNDLED, '..'))) writeFileSync(BUNDLED, text);

  // What the browser asks for when it looks for newer versions of the extensions that QuickWeb hosts.
  const apps = catalog.items.filter(item => item.package).map(item =>
      `  <app appid="${item.id}">\n    <updatecheck codebase="${item.package.url}" version="${item.package.url.match(/-([\d.]+)\.crx$/)[1]}" hash_sha256="${item.package.sha256}"/>\n  </app>\n`);
  writeFileSync(UPDATES, `<?xml version="1.0" encoding="UTF-8"?>\n<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">\n${apps.join('')}</gupdate>\n`);
  console.log(`Signed version ${catalog.version} with ${catalog.items.length} extensions.`);
}

switch (process.argv[2]) {
  case 'check': {
    const results = await Promise.all(catalog.items.map(async item => [item.name, await check(item)]));
    for (const [name, problem] of results) console.log(problem ? `BAD  ${name}: ${problem}` : `ok   ${name}`);
    process.exitCode = results.some(([, problem]) => problem) ? 1 : 0;
    break;
  }
  case 'sign': signCatalog(); break;
  case 'pack': pack(process.argv[3]); break;
  default: fail('Usage: node store/store.mjs check | sign | pack <folder>');
}
