// Copies of open-source extensions from the Chrome Web Store, unchanged: QuickWeb only takes them with its signature.
import {CHROMIUM, readCrx, readManifest} from '../crx.mjs';

const MAX = 64 << 20;
// The tests bring a store of their own.
const STORE = process.env.QUICKWEB_STORE_TEST_CHROME ?? 'https://clients2.google.com', HOSTS = process.env.QUICKWEB_STORE_TEST_CHROME ? /^127\.0\.0\.1$/ : /^clients2\.google(usercontent)?\.com$/;

// Gives the newest version, {url, version, data}, or nothing if it is still the one from `url`.
export async function newestCopy(id, url) {
  const signal = AbortSignal.timeout(120000);
  const answer = await fetch(`${STORE}/service/update2/crx?response=redirect&prodversion=${CHROMIUM}.0.0.0&acceptformat=crx3&x=${encodeURIComponent(`id=${id}&uc`)}`, {redirect: 'manual', signal});
  await answer.body?.cancel();
  const to = answer.headers.get('location');
  if (!to) throw new Error(`the Chrome Web Store doesn't have it (${answer.status})`);
  if (to === url) return;
  if (!HOSTS.test(new URL(to).hostname)) throw new Error(`the Chrome Web Store leads to ${new URL(to).hostname}`);
  const file = await fetch(to, {redirect: 'error', signal});
  if (!file.ok) throw new Error(`can't be downloaded (${file.status})`);
  const parts = []; let size = 0;
  for await (const part of file.body) {
    if ((size += part.length) > MAX) throw new Error('is too large');
    parts.push(part);
  }
  const data = Buffer.concat(parts), {manifest_version, version} = readManifest(readCrx(data).zip);
  if (manifest_version !== 3) throw new Error(`uses Manifest V${manifest_version}, which doesn't run any more`);
  if (!/^\d+(\.\d+){0,3}$/.test(version)) throw new Error('has a strange version');
  return {url: to, version, data};
}
