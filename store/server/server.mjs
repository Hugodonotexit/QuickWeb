// The service behind the extension store. Reads extensions from GitHub, copies from the Chrome Web Store, signs, and writes
// the website; nginx serves that. People reach it through https://dev.zetalon.com only: see door.mjs.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {openDoor} from './door.mjs';
import {Extensions, PAUSE} from './extensions.mjs';
import {Shelf} from './shelf.mjs';

const {STORE_FOLDER = '/srv/quickweb-store/store', STATE_DIRECTORY = '/var/lib/quickweb-store', DATABASE_URL = 'postgresql://quickweb-store@/quickweb_store?host=/var/run/postgresql'} = process.env;
const extensions = new Extensions({
  database: DATABASE_URL, state: STATE_DIRECTORY, shelf: new Shelf({folder: STORE_FOLDER, state: STATE_DIRECTORY}),
  copies: JSON.parse(readFileSync(join(import.meta.dirname, '..', 'catalog.json'), 'utf8')).items,
});
await extensions.open();
const door = openDoor(extensions);
door.on('error', error => { console.error(error); process.exit(1); });

// Does something again and again, with a pause that it gives itself.
const timers = new Set();
async function keep(name, work) {
  let pause = 60000;
  try { pause = await work() ?? pause; } catch (error) { console.error(`${name}:`, error); }
  timers.add(setTimeout(() => keep(name, work), pause));
}
// What is new in the service itself, or went wrong the last time, gets onto the website too.
keep('copies', async () => { await extensions.refreshCopies(); await extensions.publish(); return 3600000; });
keep('updates', async () => await extensions.refreshOne() ? PAUSE : 60000);
console.log('Ready');

for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { for (const timer of timers) clearTimeout(timer); door.close(() => extensions.close().finally(() => process.exit(0))); setTimeout(() => process.exit(0), 5000).unref(); });
