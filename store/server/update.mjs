// Gets the new versions of what developers have published from GitHub, signs them and puts them into the store. Runs on the server
// once a day, and after every `store.mjs publish`. New extensions, and versions that ask for more, wait for the maintainer.
// It has the keys of the developers' extensions, and only those. The key that signs QuickWeb and the list of the store (catalog.txt)
// stays with the maintainer. So the list keeps the version that the maintainer has accepted: QuickWeb adds that one, checks its
// signature, and then gets the newest from updates.xml, as with every update.
import {createHash, createPrivateKey} from 'node:crypto';
import {existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {readCrx, readDay, readManifest, writeCrx} from '../crx.mjs';
import {isNewer, Problem, readExtension, Trouble} from '../github.mjs';
import {factsOf, slugOf} from '../site.mjs';
import {askSocket, declinedNote, pack, reasonsToLook, updatesXml, waitsNote} from '../updates.mjs';

const FOLDER = process.env.STORE_FOLDER || '/srv/quickweb-store', PUBLIC = join(FOLDER, 'store'), STATE = process.env.STATE_DIRECTORY || '/var/lib/quickweb-store';
const ADMIN = process.env.ADMIN || '/run/quickweb-developers/admin.sock', ACCEPTED = join(FOLDER, 'state.json');
const KEYS = join(STATE, 'keys'), INBOX = join(STATE, 'inbox'), PACKED = join(STATE, 'packages'), OWN = join(STATE, 'updates.json');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const readJson = (file, otherwise) => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : otherwise;
// Nobody ever gets half a file.
const write = (file, data, mode = 0o644) => { const part = join(file, '..', `.update-${process.pid}`); writeFileSync(part, data, {mode}); renameSync(part, file); };
const say = text => console.log(String(text).replace(/[^\P{C}\n]/gu, '?'));

// Keys come from store.mjs, which leaves them in a folder that others can write to, but not read. One that is here is never replaced.
function takeKeys() {
  for (const name of existsSync(INBOX) ? readdirSync(INBOX) : []) {
    if (!/^github-\d+\.pem$/.test(name)) continue;
    try {
      const key = readFileSync(join(INBOX, name));
      createPrivateKey(key);
      if (!existsSync(join(KEYS, name))) write(join(KEYS, name), key, 0o600);
    } catch (error) { say(`BAD  ${name}: ${error.message}`); }
    rmSync(join(INBOX, name), {force: true});
  }
}

async function update() {
  const {items, packages} = readJson(ACCEPTED, {items: [], packages: {}}), own = readJson(OWN, {}), next = {}, notes = [], problems = [];
  let sent = [];
  try { sent = await askSocket(ADMIN, 'extensions'); } catch (error) { problems.push(`The service for developers doesn't answer: ${error.message}`); }

  for (const item of items) {
    const {repository, id, name} = item, accepted = packages[id], from = sent.find(other => other.repository.id === repository.id);
    // What was made here counts until the maintainer has accepted something as new.
    let mine = own[repository.id];
    if (mine && (mine.id !== id || !isNewer(mine.version, accepted.version))) mine = undefined;
    if (mine) next[repository.id] = mine;
    const note = text => notes.push({repository: repository.id, note: text});
    if (from?.state === 'leaving') continue;
    try {
      const keyFile = join(KEYS, `github-${repository.id}.pem`);
      if (!existsSync(keyFile)) throw new Error('its key isn\'t here');
      const extension = await readExtension(repository.id, from?.developer ?? item.developer), {version} = extension;
      if (accepted.declined?.version === version) { note(declinedNote(accepted.declined)); continue; }
      if (!isNewer(version, (mine ?? accepted).version)) { note(null); continue; }
      const package_ = readFileSync(join(PUBLIC, 'files', accepted.file));
      if (sha256(package_) !== accepted.sha256) throw new Error('its package has been changed');
      const reasons = reasonsToLook(extension, item, readManifest(readCrx(package_).zip));
      if (reasons.length) { note(waitsNote(version, reasons)); say(`     ${name} ${version} waits for a look: ${reasons.join('; ')}`); continue; }
      const zip = pack(extension), made = writeCrx(zip, createPrivateKey(readFileSync(keyFile)));
      if (made.id !== id) throw new Error('its key is the wrong one');
      const hash = sha256(made.crx), file = `${slugOf(item)}-${version}-${hash.slice(0, 8)}.crx`;
      write(join(PACKED, file), made.crx);
      next[repository.id] = {id, file, version, sha256: hash, size: made.crx.length, date: readDay(zip), from: extension.from, fromUrl: extension.fromUrl, license: extension.license, homepage: extension.homepage, source: extension.source};
      note(null);
      say(`ok   ${name}: ${(mine ?? accepted).version} -> ${version}`);
    } catch (error) {
      if (error instanceof Problem) note(error.message); else problems.push(`${name}: ${error.message}`);
      // Trouble is over by tomorrow, and a Problem is for its developer. Everything else is for the maintainer.
      say(`${error instanceof Problem || error instanceof Trouble ? '    ' : 'BAD '} ${name}: ${error.message}`);
      if (!(error instanceof Problem || error instanceof Trouble)) process.exitCode = 1;
    }
  }

  // Packages first, then what leads to them. Always all of it, because publish brings back the pages with the accepted versions.
  const current = items.map(item => ({...item, ...packages[item.id], ...next[item.repository.id]}));
  for (const {file} of Object.values(next)) if (!existsSync(join(PUBLIC, 'files', file))) write(join(PUBLIC, 'files', file), readFileSync(join(PACKED, file)));
  write(OWN, JSON.stringify(next, null, 2), 0o600);
  if (existsSync(ACCEPTED)) write(join(PUBLIC, 'updates.xml'), updatesXml(current));
  for (const item of current) {
    const page = join(PUBLIC, `${slugOf(item)}.html`);
    if (!next[item.repository.id] || !existsSync(page)) continue;
    const before = readFileSync(page, 'utf8'), after = before.replace(/<dl class="facts">[^]*?<\/dl>/, () => factsOf(item));
    if (after !== before) write(page, after);
  }
  const keep = new Set(Object.values(next).map(({file}) => file));
  for (const file of readdirSync(PACKED)) if (!keep.has(file)) rmSync(join(PACKED, file));

  try {
    await askSocket(ADMIN, 'report', {updated: current.map(({repository, version}) => ({repository: repository.id, version})), notes});
  } catch (error) { problems.push(`The service for developers doesn't know about this yet: ${error.message}`); }
  // For store.mjs: what is here, and which keys.
  write(join(STATE, 'status.json'), JSON.stringify({time: new Date().toISOString(), keys: readdirSync(KEYS).map(name => Number(/^github-(\d+)\.pem$/.exec(name)?.[1])).filter(Boolean),
    versions: current.map(({name, version}) => ({name, version})), problems}, null, 2), 0o640);
  say(`${Object.keys(next).length} of ${items.length} are newer than what was accepted.`);
}

for (const folder of [KEYS, PACKED]) mkdirSync(folder, {recursive: true, mode: 0o700});
const stamp = () => existsSync(ACCEPTED) ? statSync(ACCEPTED).mtimeMs : 0;
// If something is published meanwhile, once more.
for (let seen, i = 0; i < 3 && seen !== stamp(); i++) {
  seen = stamp();
  takeKeys();
  await update();
}
