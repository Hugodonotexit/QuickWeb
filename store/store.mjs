// Looks after the extension store at https://quickweb.zetalon.com/store/. Usage:
//   node store/store.mjs mirror         gets the newest versions from the Chrome Web Store
//   node store/store.mjs refresh        gets the newest versions of what developers have published, from GitHub
//   node store/store.mjs sign           signs the list that QuickWeb reads
//   node store/store.mjs build          writes the website to store/build/store
//   node store/store.mjs publish        uploads that to the server
//   node store/store.mjs update         all of the above
//   node store/store.mjs queue          shows what developers have sent and waits for a look
//   node store/store.mjs accept <repository>            takes it into the store, with the next update
//   node store/store.mjs decline <repository> <reason>  or doesn't, or takes it out again
// See README.md.
import {createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify} from 'node:crypto';
import {copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {CHROMIUM, readCrx, readDay, readFiles, readManifest, readZip, writeCrx} from './crx.mjs';
import {isNewer, permissionsOf, Problem, readExtension, Trouble} from './github.mjs';
import {abilitiesOf, buildSite, slugOf, TAKEN} from './site.mjs';
import {askSocket, declinedNote, HOST, pack, reasonsToLook, updatesXml, waitsNote} from './updates.mjs';

const HERE = import.meta.dirname, KEYS = join(homedir(), '.quickweb'), KEY = join(KEYS, 'update-signing-key.pem');
const CATALOG = join(HERE, 'catalog.json'), PACKAGED = join(HERE, 'packages.json'), SIGNED = join(HERE, 'catalog.txt'), PREFIX = 'QuickWeb store\n';
const BUILD = join(HERE, 'build'), MIRROR = join(BUILD, 'mirror'), PACKED = join(BUILD, 'packages'), REVIEW = join(BUILD, 'review');
const SERVER = process.env.QUICKWEB_STORE_SERVER ?? 'second', SERVER_FOLDER = process.env.QUICKWEB_STORE_FOLDER ?? '/srv/quickweb-store';
// Names and the like come from strangers: control characters could make the terminal show something else.
const say = text => console.log(String(text).replace(/[^\P{C}\n]/gu, '?'));
const fail = message => { throw new Error(message); };
const sha256 = data => createHash('sha256').update(data).digest('hex');
const readJson = (file, otherwise) => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : otherwise;
const writeJson = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const catalog = readJson(CATALOG);
// The package that belongs to each ID: file, version, sha256, size, whether it is Chrome's, and otherwise where its code is.
const packages = readJson(PACKAGED, {});
const save = () => {
  writeJson(CATALOG, catalog);
  writeJson(PACKAGED, Object.fromEntries(catalog.items.filter(item => packages[item.id]).map(item => [item.id, packages[item.id]])));
};

const FIELDS = ['id', 'name', 'summary', 'author', 'category', 'license', 'homepage', 'source'];
function problemsOf(item) {
  const problems = FIELDS.filter(field => typeof item[field] !== 'string' || !item[field]).map(field => `${field} is missing`);
  if (problems.length) return problems;
  if (!/^[a-p]{32}$/.test(item.id)) problems.push('the id is wrong');
  for (const field of ['homepage', 'source']) if (!/^https:\/\//.test(item[field])) problems.push(`the ${field} has to be https`);
  if (!slugOf(item) || TAKEN.includes(slugOf(item))) problems.push('the name can\'t be used as an address');
  if (catalog.items.some(other => other !== item && (other.id === item.id || slugOf(other) === slugOf(item)))) problems.push('the store already has one with this name');
  return problems;
}

async function download(item) {
  const url = `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=${CHROMIUM}.0.0.0&acceptformat=crx3&x=` + encodeURIComponent(`id=${item.id}&uc`);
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
        say(`ok   ${item.name}${await fn(item) ?? ''}`);
      } catch (error) { bad++; say(`BAD  ${item.name}: ${error.message}`); }
    }
  }));
  if (bad) fail(`${bad} of ${items.length} have a problem.`);
}

async function mirror() {
  mkdirSync(MIRROR, {recursive: true});
  try {
    await forEach(catalog.items.filter(item => !item.repository), async item => {
      const {data, manifest} = await download(item), old = packages[item.id], hash = sha256(data);
      // The hash is part of the name: a file that is on the server never changes.
      const file = `${slugOf(item)}-${manifest.version}-${hash.slice(0, 8)}.crx`;
      writeFileSync(join(MIRROR, file), data);
      if (old?.sha256 === hash) return;
      packages[item.id] = {file, version: manifest.version, sha256: hash, size: data.length, chrome: true};
      return `: ${old ? old.version + ' -> ' : ''}${manifest.version}`;
    });
  } finally {
    save();
  }
}

const fileOf = entry => join(entry.chrome ? MIRROR : PACKED, entry.file);

// Gets the packages that aren't on this computer back from the store.
async function restore() {
  for (const {id, name} of catalog.items) {
    const entry = packages[id];
    if (!entry || existsSync(fileOf(entry))) continue;
    const answer = await fetch(`${HOST}files/${entry.file}`), data = Buffer.from(await answer.arrayBuffer());
    if (!answer.ok || sha256(data) !== entry.sha256) fail(`The package of ${name} is neither here nor in the store.`);
    mkdirSync(join(fileOf(entry), '..'), {recursive: true});
    writeFileSync(fileOf(entry), data);
  }
}

// Reads a package that is on this computer, and makes sure that it is the right one.
function readPackage(item) {
  const entry = packages[item.id], file = entry && fileOf(entry);
  if (!entry || !existsSync(file)) fail(`${item.name} has no package here. Run: node store/store.mjs mirror`);
  const data = readFileSync(file);
  if (sha256(data) !== entry.sha256) fail(`The package of ${item.name} has been changed.`);
  return {file, data, entry};
}

function readKey() {
  if (!existsSync(KEY)) fail(`The signing key is missing: ${KEY}`);
  return createPrivateKey(readFileSync(KEY));
}

async function signCatalog() {
  await restore();
  for (const item of catalog.items) if (problemsOf(item).length) fail(`${item.name || item.id}: ${problemsOf(item).join(', ')}`);
  // Only what QuickWeb needs: the rest is on the website.
  const items = catalog.items.map(item => { const {file, sha256, chrome} = readPackage(item).entry; return {id: item.id, file, sha256, chrome}; });
  const old = existsSync(SIGNED) ? JSON.parse(readFileSync(SIGNED, 'utf8').split('\n').slice(1).join('\n')) : {version: 0};
  if (JSON.stringify(old.items) === JSON.stringify(items)) return say(`Still version ${old.version}: nothing has changed.`);
  // QuickWeb never goes back to a catalogue with a lower version than one it has seen.
  const json = JSON.stringify({version: old.version + 1, items}), key = readKey(), signature = sign(null, Buffer.from(PREFIX + json), key);
  if (!verify(null, Buffer.from(PREFIX + json), createPublicKey(key), signature)) fail('The signature is wrong.');
  writeFileSync(SIGNED, `${signature.toString('base64')}\n${json}`);
  say(`Signed version ${old.version + 1} with ${items.length} extensions.`);
}

async function build() {
  await restore();
  const out = join(BUILD, 'store');
  rmSync(out, {recursive: true, force: true});
  mkdirSync(join(out, 'files'), {recursive: true});
  const signed = readFileSync(SIGNED, 'utf8'), {version, items} = JSON.parse(signed.split('\n').slice(1).join('\n'));
  const extensions = catalog.items.map(item => {
    const {file, data, entry} = readPackage(item);
    if (items.find(other => other.id === item.id)?.sha256 !== entry.sha256) fail(`${item.name} isn't signed. Run: node store/store.mjs sign`);
    copyFileSync(file, join(out, 'files', entry.file));
    const {zip} = readCrx(data), manifest = readManifest(zip);
    return {...item, ...entry, slug: slugOf(item), date: readDay(zip), manifest, read: name => readZip(zip, name)};
  });
  buildSite(out, extensions);
  copyFileSync(SIGNED, join(out, 'catalog.txt'));
  // The server replaces this one, and the versions on the pages, when it has something newer: see server/update.mjs.
  writeFileSync(join(out, 'updates.xml'), updatesXml(extensions.filter(item => !item.chrome)));
  const own = catalog.items.filter(item => item.repository);
  writeJson(join(BUILD, 'state.json'), {items: own, packages: Object.fromEntries(own.map(({id}) => [id, packages[id]]))});
  say(`Built the website for version ${version} with ${extensions.length} extensions.`);
}

// What the server says about the updates that it makes itself, or undefined if it doesn't.
const askUpdater = ssh => { const text = ssh('cat /var/lib/quickweb-store/status.json 2> /dev/null || true'); return text ? JSON.parse(text) : undefined; };
const sshText = (command, input) => execFileSync('ssh', [SERVER, command], {input, encoding: 'utf8', maxBuffer: 1 << 24, stdio: ['pipe', 'pipe', 'inherit']});

// The server signs updates with the keys of the extensions, so it needs a copy of each. Never of the key in KEY.
async function sendKeys(ssh) {
  const here = catalog.items.filter(item => item.repository);
  if (!here.length) return;
  if (ssh('test -d /var/lib/quickweb-store/inbox && echo yes || true').trim() !== 'yes') return say('The server doesn\'t make updates by itself: server/install.sh hasn\'t set that up.');
  const there = askUpdater(ssh)?.keys ?? [];
  for (const {name, repository: {id}} of here) {
    if (there.includes(id)) continue;
    // Its group can read it until the server has taken it, a moment later.
    ssh(`set -e; umask 027; cd /var/lib/quickweb-store/inbox; cat > .github-${id}; mv -f .github-${id} github-${id}.pem`, readFileSync(join(KEYS, 'extensions', `github-${id}.pem`)));
    say(`Gave the server the key of ${name}.`);
  }
}

async function publish() {
  if (!existsSync(join(BUILD, 'store', 'catalog.txt'))) fail('Run first: node store/store.mjs build');
  const ssh = sshText;
  const there = new Set(ssh(`test -w ${SERVER_FOLDER} && cd ${SERVER_FOLDER} && mkdir -p store/files store/icons && find store/files store/icons -type f`).split('\n'));
  const all = readdirSync(join(BUILD, 'store'), {recursive: true, withFileTypes: true}).filter(e => e.isFile())
      .map(e => join(e.parentPath, e.name).slice(BUILD.length + 1).replaceAll('\\', '/')).filter(name => !there.has(name));
  await sendKeys(ssh);
  // Packages and pictures first, and the catalogue last, so that nothing ever points to something that isn't there yet.
  // The server looks for new versions when the catalogue changes, so what it needs for that comes just before.
  const late = name => name === 'store/catalog.txt' ? 2 : /^store\/(files|icons)\//.test(name) ? 0 : 1;
  for (const step of [0, 1, 2]) {
    const names = [...step === 2 ? ['state.json'] : [], ...all.filter(name => late(name) === step)];
    if (!names.length) continue;
    const tar = execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-c', '-f', '-', '-C', BUILD, ...names], {maxBuffer: 1 << 30});
    // Unpacked beside the old files and then moved, so that nobody gets half a file.
    ssh(`set -e; cd ${SERVER_FOLDER}; rm -rf .new; mkdir .new; tar -x -f - -C .new --no-same-owner --no-same-permissions; chmod -R u=rwX,go=rX .new; cd .new; [ ! -f state.json ] || mv -f state.json ../; find store -type f | while IFS= read -r f; do mkdir -p "../$(dirname "$f")"; mv -f "$f" "../$f"; done; cd ..; rm -rf .new`, tar);
  }
  // Pages of extensions that are gone go at once. Packages and pictures stay for a week, for those who have an old page open.
  const keep = readdirSync(join(BUILD, 'store'), {recursive: true}).map(name => name.replaceAll('\\', '/')).filter(name => /^[a-z0-9-]+\.html$|^(files|icons)\/./.test(name));
  if (!keep.includes('index.html')) fail('The website in store/build isn\'t complete.');
  ssh(`set -e; cd ${SERVER_FOLDER}; cat > .keep; cd store; { find * -maxdepth 0 -type f -name '*.html'; find files icons -type f -mtime +7; } | { grep -vxFf ../.keep || true; } | xargs -r -d '\\n' rm -f --; rm ../.keep`, keep.join('\n') + '\n');
  say(`Uploaded ${all.length} files to ${SERVER}.`);
  await report(catalog.items.filter(item => item.repository).map(item => ({repository: item.repository.id, version: packages[item.id].version, address: slugOf(item)})));
}

// Talks to the service for developers. Its door for the maintainer is a file on the server, so that only ssh leads there.
async function askServer(path, body) {
  if (process.env.QUICKWEB_STORE_ADMIN) return askSocket(process.env.QUICKWEB_STORE_ADMIN, path, body);
  const data = body && JSON.stringify(body);
  return JSON.parse(execFileSync('ssh', [SERVER, `curl -sS --fail-with-body -m 30 --unix-socket /run/quickweb-developers/admin.sock ${data ? '-H "Content-Type: application/json" --data-binary @- ' : ''}http://admin/${path}`],
      {input: data ?? '', encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['pipe', 'pipe', 'pipe']}));
}

// What developers should know about their extensions, by the number of the repository.
const notes = new Map();
// Tells the service, and with `live` also what is in the store now.
async function report(live) {
  try {
    await askServer('report', {live, notes: [...notes].map(([repository, note]) => ({repository, note}))});
  } catch (error) { say(`The service for developers doesn't know about this yet: ${error.message.trim()}`); }
}

const find = repository => catalog.items.find(item => item.repository?.id === repository.id);

// Takes an extension into the catalogue, or a new version of it.
function take({name, summary, about, author, category, license, homepage, source, developer, repository, version, from, fromUrl}, zip) {
  const keyFile = join(KEYS, 'extensions', `github-${repository.id}.pem`);
  // The key decides the ID, so an extension keeps its own for ever.
  if (!existsSync(keyFile)) {
    if (find(repository)) fail(`The key of ${name} is missing: ${keyFile}`);
    mkdirSync(join(KEYS, 'extensions'), {recursive: true});
    writeFileSync(keyFile, generateKeyPairSync('rsa', {modulusLength: 2048}).privateKey.export({type: 'pkcs8', format: 'pem'}), {flag: 'wx', mode: 0o600});
    say(`Made ${keyFile}. Keep a backup: without it, ${name} can't be updated.`);
  }
  const {id, crx} = writeCrx(zip, createPrivateKey(readFileSync(keyFile))), hash = sha256(crx), old = find(repository);
  const item = {id, name, summary, about, author, category, license, homepage, source, developer, repository};
  if (old) catalog.items[catalog.items.indexOf(old)] = item; else catalog.items.push(item);
  const problems = problemsOf(item);
  if (problems.length) {
    if (old) catalog.items[catalog.items.indexOf(item)] = old; else catalog.items.pop();
    throw new Problem(`${name}: ${problems.join(', ')}.`);
  }
  const file = `${slugOf(item)}-${version}-${hash.slice(0, 8)}.crx`;
  mkdirSync(PACKED, {recursive: true});
  writeFileSync(join(PACKED, file), crx);
  packages[id] = {file, version, sha256: hash, size: crx.length, chrome: false, from, fromUrl};
  save();
}

// Keeps what was read until the maintainer has had a look: that is then what gets into the store, whatever happens on GitHub meanwhile.
function keepForReview(extension, reasons) {
  const {files, ...about} = extension, name = join(REVIEW, String(extension.repository.id));
  mkdirSync(REVIEW, {recursive: true});
  writeFileSync(`${name}.zip`, pack(extension));
  writeJson(`${name}.json`, {...about, reasons});
}
const reviews = () => existsSync(REVIEW) ? readdirSync(REVIEW).filter(name => name.endsWith('.json')).map(name => readJson(join(REVIEW, name))) : [];
const dropReview = id => { for (const type of ['json', 'zip']) rmSync(join(REVIEW, `${id}.${type}`), {force: true}); };

async function listSent() {
  try {
    return await askServer('extensions');
  } catch (error) {
    say(`The service for developers doesn't answer: ${error.message.trim()}`);
    return [];
  }
}

// Reads one extension from GitHub. What is wrong with it goes to its developer.
async function read(repository, developer) {
  try {
    const extension = await readExtension(repository.id, developer);
    notes.set(repository.id, null);
    return extension;
  } catch (error) {
    if (!(error instanceof Problem) && !(error instanceof Trouble)) throw error;
    say(`     ${repository.name}: ${error.message}`);
    if (error instanceof Problem) notes.set(repository.id, error.message);
  }
}

async function refresh() {
  await restore();
  const sent = await listSent();
  for (const {repository, state} of sent) {
    const item = state === 'leaving' && find(repository);
    if (!item) continue;
    catalog.items.splice(catalog.items.indexOf(item), 1);
    save();
    say(`     ${item.name} leaves the store, as its developer wants.`);
  }
  await forEach(catalog.items.filter(item => item.repository), async item => {
    const extension = await read(item.repository, sent.find(other => other.repository.id === item.repository.id)?.developer ?? item.developer), entry = packages[item.id];
    if (!extension) return ': stays as it is';
    if (entry.declined?.version === extension.version) {
      notes.set(item.repository.id, declinedNote(entry.declined));
      return `: ${extension.version} was declined`;
    }
    if (!isNewer(extension.version, entry.version)) {
      // These don't change what the extension does, so they don't need a new version.
      const {about, category, homepage, license, developer} = extension;
      Object.assign(item, {about, category, homepage, license, developer});
      save();
      return;
    }
    const reasons = reasonsToLook(extension, item, readManifest(readCrx(readPackage(item).data).zip));
    if (!reasons.length) {
      take(extension, pack(extension));
      dropReview(item.repository.id);
      return `: ${entry.version} -> ${extension.version}`;
    }
    keepForReview(extension, reasons);
    notes.set(item.repository.id, waitsNote(extension.version, reasons));
    return `: ${extension.version} waits for a look`;
  });
  const waiting = reviews().filter(({repository}) => find(repository)).length + sent.filter(({repository, state}) => state === 'waiting' && !find(repository)).length;
  if (waiting) say(`${waiting} waiting for a look: node store/store.mjs queue`);
  if (notes.size) await report();
}

// Things in the code that deserve a second look. They can all be harmless.
function lookAt(files) {
  const code = [...files].filter(([name]) => /\.(m?js|cjs|html?)$/i.test(name)).map(([name, data]) => [name, data.toString('utf8')]);
  const those = test => code.filter(([, text]) => test(text)).map(([name]) => name).slice(0, 8).join(', ');
  const hosts = new Set(code.flatMap(([, text]) => [...text.matchAll(/\b(?:https?|wss?):\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)].map(([, host]) => host.toLowerCase())));
  return Object.entries({
    'Runs text as code': those(text => /\beval\s*\(|new\s+Function\s*\(/.test(text)),
    'Made hard to read': those(text => /\b_0x[0-9a-f]{4}/.test(text)),
    'Squeezed code': those(text => text.split('\n').some(line => line.length > 5000)),
    'WebAssembly': [...files.keys()].filter(name => name.endsWith('.wasm')).slice(0, 8).join(', '),
    'Websites in it': [...hosts].sort().slice(0, 25).join(', ') + (hosts.size > 25 ? ` and ${hosts.size - 25} more` : ''),
  }).filter(([, value]) => value);
}

function show(e) {
  const name = join(REVIEW, String(e.repository.id)), zip = readFileSync(`${name}.zip`), files = readFiles(zip, {maxFiles: 1e5, maxSize: 1 << 30});
  say(`\n${e.name} ${e.version}  (${e.reasons.join('; ')})\n  ${e.summary}`);
  for (const [title, value] of [['Repository', `${e.source}  ${e.stars} stars, since ${e.created}`], ['Read from', e.fromUrl], ['Account', e.developer], ['Category', e.category], ['Licence', e.license], ['Can', abilitiesOf(e.manifest).join('; ') || 'nothing special'],
    ['Permissions', [...permissionsOf(e.manifest)].join(', ') || 'none'], ['Files', `${files.size}, in ${name}.zip`], ...lookAt(files)]) say(`  ${title.padEnd(18)}${value}`);
  say(`  node store/store.mjs accept ${e.repository.name}`);
  // Only what has been shown can be accepted.
  writeJson(`${name}.json`, {...e, shown: sha256(zip)});
}

async function queue() {
  if (catalog.items.some(item => item.repository)) await refresh();  // new versions can wait too
  if (!process.env.QUICKWEB_STORE_ADMIN) {
    const status = askUpdater(sshText);
    if (status) say(`The server last looked for new versions on ${new Date(status.time).toLocaleString()}.${status.problems.map(problem => `\n     ${problem}`).join('')}`);
  }
  const sent = await listSent();
  for (const {repository, state, developer} of sent) {
    if (state !== 'waiting' || find(repository)) continue;
    const extension = await read(repository, developer);
    if (extension) keepForReview(extension, ['new in the store']); else dropReview(repository.id);
  }
  for (const {repository} of reviews()) if (!find(repository) && !sent.some(other => other.repository.id === repository.id && other.state === 'waiting')) dropReview(repository.id);
  await report();
  const list = reviews();
  for (const e of list) show(e);
  say(list.length ? '' : 'Nothing is waiting.');
}

const named = (list, name) => list.find(entry => entry.repository?.name.toLowerCase() === name.toLowerCase());

function accept(names) {
  if (!names.length) fail('Say which: node store/store.mjs accept owner/name');
  for (const name of names) {
    const review = named(reviews(), name) ?? fail(`${name} isn't waiting. Run: node store/store.mjs queue`);
    const zip = readFileSync(join(REVIEW, `${review.repository.id}.zip`));
    if (review.shown !== sha256(zip)) fail(`There's something newer of ${name}. Have a look first: node store/store.mjs queue`);
    take(review, zip);
    dropReview(review.repository.id);
    say(`${review.name} ${review.version} gets into the store with the next: node store/store.mjs update`);
  }
}

async function decline([name = '', ...words]) {
  const reason = words.join(' '), review = named(reviews(), name), item = review ? find(review.repository) : named(catalog.items, name);  // it can have another name by now
  if (!reason) fail('Say which, and why: node store/store.mjs decline owner/name "The reason, for its developer."');
  if (!review && !item) fail(`${name} isn't waiting, and isn't in the store.`);
  const {repository} = review ?? item;
  if (review && item) {
    // Only the new version. The one in the store stays.
    packages[item.id].declined = {version: review.version, reason};
    notes.set(repository.id, declinedNote(packages[item.id].declined));
    await report();
    say(`${item.name} stays at ${packages[item.id].version}. The server hears it with the next: node store/store.mjs update`);
  } else {
    if (item) catalog.items.splice(catalog.items.indexOf(item), 1);
    await askServer('report', {declined: [{repository: repository.id, reason}]});
    say(item ? `${item.name} leaves the store with the next: node store/store.mjs update` : `Declined ${review.name}.`);
  }
  dropReview(repository.id);
  save();
}

const COMMANDS = {mirror, refresh, sign: signCatalog, build, publish, queue, accept: () => accept(process.argv.slice(3)), decline: () => decline(process.argv.slice(3)),
  update: async () => { for (const step of [mirror, refresh, signCatalog, build, publish]) await step(); }};
try {
  await (COMMANDS[process.argv[2]] ?? (() => fail(`Usage: node store/store.mjs ${Object.keys(COMMANDS).join(' | ')}`)))();
} catch (error) {
  say(error.message);
  process.exitCode = 1;
}
