// Builds the website of the store in build/store, to look at it here and for bench/store_test.mjs, with the copies in
// catalog.json and a key of its own. The real one is made on the server, by server/server.mjs. Usage: node build.mjs [--new]
// Gets the packages that aren't in build/mirror yet from the Chrome Web Store, or all of them with --new.
import {mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {readCrx, readManifest} from './crx.mjs';
import {newestCopy} from './server/copies.mjs';
import {Shelf} from './server/shelf.mjs';
import {slugOf} from './site.mjs';

const here = import.meta.dirname, mirror = join(here, 'build', 'mirror'), {items} = JSON.parse(readFileSync(join(here, 'catalog.json'), 'utf8'));
mkdirSync(mirror, {recursive: true});
const shelf = new Shelf({folder: join(here, 'build', 'store'), state: join(here, 'build', 'state')}), entries = [];
for (const item of items) {
  const its = new RegExp(`^${slugOf(item)}-\\d[^/]*\\.crx$`), [had] = readdirSync(mirror).filter(name => its.test(name));
  let data;
  if (had && !process.argv.includes('--new')) {
    data = readFileSync(join(mirror, had));
  } else {
    const copy = await newestCopy(item.id);
    data = copy.data;
    if (had) rmSync(join(mirror, had));
    writeFileSync(join(mirror, `${slugOf(item)}-${copy.version}.crx`), data);
    console.log(`${item.name} ${copy.version}`);
  }
  entries.push({...item, ...shelf.put(item, readManifest(readCrx(data).zip).version, data), chrome: true});
}
shelf.publish(entries);
console.log(`${entries.length} extensions in ${shelf.folder}`);
