// Puts the store on the web: the packages, the pages, and the lists that QuickWeb reads. nginx serves `folder` as it is.
import {createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign} from 'node:crypto';
import {existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {readCrx, readDay, readManifest, readZip, writeCrx} from '../crx.mjs';
import {buildSite, iconOf, slugOf} from '../site.mjs';
import {updatesXml} from '../updates.mjs';

const PREFIX = 'QuickWeb store\n', WEEK = 7 * 86400000;
const sha256 = data => createHash('sha256').update(data).digest('hex');
// Nobody ever gets half a file.
const write = (file, data, mode = 0o644) => { const part = join(dirname(file), `.new-${process.pid}`); writeFileSync(part, data, {mode, flush: true}); renameSync(part, file); };
const readList = file => { const text = readFileSync(file, 'utf8'); return {text, ...JSON.parse(text.slice(text.indexOf('\n') + 1))}; };

export class Shelf {
  #facts = new Map();  // what the website needs from a package, by its file

  // `state`: the keys and all packages. No other user can read it.
  constructor({folder, state}) {
    this.folder = folder; this.state = state;
    for (const path of [folder, join(folder, 'files'), join(folder, 'icons')]) mkdirSync(path, {recursive: true});
    for (const name of ['keys', 'packages']) mkdirSync(join(state, name), {recursive: true, mode: 0o700});
    this.packages = join(state, 'packages');
    // Signs the list of the store. QuickWeb has the public half, so a new key needs a new version of QuickWeb.
    const file = join(state, 'keys', 'list.pem');
    if (!existsSync(file)) {
      if (existsSync(join(folder, 'list.txt'))) throw new Error(`${file} is missing. Get it back from a backup: QuickWeb doesn't believe any other key.`);
      write(file, generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'pem'}), 0o600);
    }
    this.key = createPrivateKey(readFileSync(file));
    write(join(folder, 'list-key.txt'), `${createPublicKey(this.key).export({format: 'der', type: 'spki'}).subarray(-32).toString('base64')}\n`);
  }

  // Puts a package here. The hash is part of the name: a file on the website never changes.
  put(item, version, data) {
    const hash = sha256(data), file = `${slugOf(item)}-${version}-${hash.slice(0, 8)}.crx`;
    this.#read(file, data);  // so that nothing gets in that would stop the website
    write(join(this.packages, file), data);
    return {file, version, sha256: hash, size: data.length};
  }
  // The same for the files of a developer's extension. `id` is GitHub's number of the repository. The key decides the ID
  // of the extension, so it keeps its own for ever.
  putZip(item, version, zip, id, isNew) {
    const file = join(this.state, 'keys', `github-${id}.pem`);
    if (!existsSync(file)) {
      if (!isNew) throw new Error(`${file} is missing. Get it back from a backup: without it, ${item.name} can't be updated.`);
      write(file, generateKeyPairSync('rsa', {modulusLength: 2048}).privateKey.export({type: 'pkcs8', format: 'pem'}), 0o600);
    }
    const {id: extension, crx} = writeCrx(zip, createPrivateKey(readFileSync(file)));
    return {id: extension, ...this.put(item, version, crx), chrome: false};
  }

  #read(file, data = readFileSync(join(this.packages, file))) {
    const {zip} = readCrx(data), manifest = readManifest(zip);
    const facts = {manifest, date: readDay(zip), iconData: Buffer.from(iconOf(manifest, name => readZip(zip, name)))};
    this.#facts.set(file, facts);
    return facts;
  }
  factsOf({file, sha256: hash}) {
    const known = this.#facts.get(file);
    if (known) return known;
    const data = readFileSync(join(this.packages, file));
    if (sha256(data) !== hash) throw new Error(`${file} has been changed.`);
    return this.#read(file, data);
  }

  // QuickWeb never goes back to a list with a lower version than one it has seen.
  #sign(items) {
    const file = join(this.state, 'list.txt'), old = existsSync(file) ? readList(file) : {version: 100, items: []};
    if (JSON.stringify(old.items) === JSON.stringify(items)) return old.text;
    const json = JSON.stringify({version: old.version + 1, items}), text = `${sign(null, Buffer.from(PREFIX + json), this.key).toString('base64')}\n${json}`;
    write(file, text);
    return text;
  }

  // `items`: all of the store. `kept`: packages that aren't in it but may come back.
  publish(items, kept = []) {
    const at = (...path) => join(this.folder, ...path), now = new Date();
    const site = buildSite(items.map(item => ({...item, ...this.factsOf(item)})));
    site.set('updates.xml', Buffer.from(updatesXml(items.filter(item => !item.chrome))));
    const list = this.#sign(items.map(({id, file, sha256, chrome}) => ({id, file, sha256, chrome})));
    // Packages and pictures first, and the list last, so that nothing ever leads to something that isn't there yet.
    for (const {file} of items) if (!existsSync(at('files', file))) write(at('files', file), readFileSync(join(this.packages, file)));
    for (const [name, data] of [...site, ['list.txt', Buffer.from(list)]]) if (!existsSync(at(name)) || !readFileSync(at(name)).equals(data)) write(at(name), data);

    // Pages of extensions that are gone go at once. Packages and pictures stay for a week, for those who have an old page open.
    const used = new Set([...site.keys(), ...items.map(({file}) => `files/${file}`)]);
    for (const name of used) if (/^(files|icons)\//.test(name)) utimesSync(at(name), now, now);
    // QuickWeb before 0.3.3 reads this list, which another key has signed. It stays, with its packages.
    if (existsSync(at('catalog.txt'))) for (const {file} of readList(at('catalog.txt')).items) used.add(`files/${file}`);
    for (const name of readdirSync(this.folder)) if (name.endsWith('.html') && !used.has(name)) rmSync(at(name));
    for (const folder of ['files', 'icons']) for (const name of readdirSync(at(folder))) {
      if (!used.has(`${folder}/${name}`) && now - statSync(at(folder, name)).mtimeMs > WEEK) rmSync(at(folder, name));
    }
    const needed = new Set([...items, ...kept].map(({file}) => file));
    for (const name of readdirSync(this.packages)) if (!needed.has(name)) { rmSync(join(this.packages, name)); this.#facts.delete(name); }
  }
}
