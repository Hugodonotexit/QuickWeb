// Tests chrome://store. Usage: node store_test.mjs [outdir] [folder for screenshots] [--signed]
// Opens a small window, because the question before installing is a window of its own; it is answered without the mouse.
// Installs one real extension from the Chrome Web Store, so it needs the network. The profile is thrown away.
// --signed also tests a newer catalogue and an extension that QuickWeb hosts itself. For that it signs a catalogue with the real key, only in memory.
// Needs openssl, which comes with Git.
import {exe} from './browser.mjs';
import {sleep} from './cdp.mjs';
import {execFile, execFileSync, spawn} from 'node:child_process';
import {createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, X509Certificate} from 'node:crypto';
import {createServer} from 'node:https';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
const [build = 'Baseline', shots] = process.argv.slice(2).filter(a => !a.startsWith('--')), signed = process.argv.includes('--signed');
let failed = 0; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); failed += !ok; };
const until = async (test, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { const r = await test(); if (r) return r; } return false; };
const temp = () => mkdtempSync(join(tmpdir(), 'qwstore-')), remove = dir => { try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {} };
const catalog = JSON.parse(readFileSync('../store/catalog.json', 'utf8')), text = readFileSync('../store/quickweb-store.txt', 'utf8');

const start = async (flags, fn) => {
  const dir = temp(), proc = spawn(exe(build), [`--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--lang=en-US', '--disable-component-update', '--window-size=1100,850', '--window-position=40,40', ...flags, 'about:blank'], {stdio: 'ignore'});
  let ws;
  try {
    const lines = await until(() => { try { const l = readFileSync(join(dir, 'DevToolsActivePort'), 'utf8').trim().split('\n'); return l.length === 2 && l; } catch {} }, 20000);
    ws = new WebSocket(`ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`); await new Promise(r => ws.onopen = r);
    let id = 0; const pend = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); pend.delete(m.id); }; ws.onclose = () => { for (const p of pend.values()) p({error: 1}); };
    const send = (method, params = {}, sessionId) => new Promise((r, j) => { pend.set(++id, m => m.error ? j(new Error(m.error.message ?? 'the browser has ended')) : r(m.result)); ws.send(JSON.stringify({id, method, params, sessionId})); });
    const {targetId} = await send('Target.createTarget', {url: 'chrome://store/'}), {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
    const p = async js => { const r = await send('Runtime.evaluate', {expression: `(() => {${js}})()`, returnByValue: true}, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
    await until(() => p(`return document.querySelectorAll('#items article').length`).catch(() => 0), 10000);
    // Answers the question of the installer; gives what it says.
    const answer = name => new Promise(r => execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'uia.ps1', '-BrowserPid', proc.pid, '-Click', name], (e, out) => r(out)));
    const shot = async name => { if (shots) writeFileSync(join(shots, name), (await send('Page.captureScreenshot', {}, sessionId)).data, 'base64'); };
    return await fn({p, answer, shot, dir});
  } finally {
    const gone = new Promise(r => proc.once('exit', r)); if (ws?.readyState === 1) ws.send(JSON.stringify({id: 1e9, method: 'Browser.close'})); else proc.kill();
    await Promise.race([gone, sleep(8000)]); await sleep(300); remove(dir);
  }
};
const label = (p, id) => p(`return document.querySelector('button[data-id="${id}"]')?.textContent`), press = (p, id) => p(`document.querySelector('button[data-id="${id}"]').click()`), message = p => p(`return document.querySelector('#message').textContent`);

const cert = temp(), keyFile = join(cert, 'key.pem'), certFile = join(cert, 'cert.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile, '-out', certFile, '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], {stdio: 'ignore', env: {...process.env, MSYS_NO_PATHCONV: '1'}});
const spki = createHash('sha256').update(createPublicKey(new X509Certificate(readFileSync(certFile)).toString()).export({type: 'spki', format: 'der'})).digest('base64');
const serve = async files => {
  const seen = [], server = createServer({key: readFileSync(keyFile), cert: readFileSync(certFile)}, (q, r) => { seen.push(q.url); const f = files[q.url]; r.writeHead(f ? 200 : 404); r.end(f); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = `https://localhost:${server.address().port}`;
  return {seen, base, flags: [`--ignore-certificate-errors-spki-list=${spki}`, `--quickweb-store-url=${base}/list`], close: () => { server.close(); server.closeAllConnections(); }};
};

const shop = () => start([], async ({p, answer, shot}) => {
  const count = () => p(`return document.querySelectorAll('#items article').length`), n = catalog.items.length;
  check('every extension is there', await count() === n, `${await count()} of ${n}`); await shot('store.png');
  await p(`const s = document.querySelector('#search'); s.value = 'bitwarden'; s.dispatchEvent(new Event('input'))`);
  const found = await p(`return [...document.querySelectorAll('#items h2')].map(e => e.textContent).join()`); check('search', /Bitwarden/.test(found) && await count() < 4, found);
  await p(`const s = document.querySelector('#search'); s.value = 'zzzz'; s.dispatchEvent(new Event('input'))`); check('nothing found', await p(`return !document.querySelector('#empty').hidden`));
  await p(`const s = document.querySelector('#search'); s.value = ''; s.dispatchEvent(new Event('input')); document.querySelectorAll('#categories button')[1].click()`);
  const first = await p(`return document.querySelectorAll('#categories button')[1].textContent`); check('categories', await count() === catalog.items.filter(i => i.category === first).length, first);
  await p(`document.querySelector('#categories button').click()`);
  const item = catalog.items.find(i => /ublock origin lite/i.test(i.name)) ?? catalog.items[0], id = item.id;
  await press(p, id); check('it says it is busy', await label(p, id) === 'Adding…');
  const said = await answer('^Cancel$'); check('it asks before installing', /CLICKED/.test(said) && said.includes(item.name), said.replace(/\s+/g, ' ').slice(0, 260));
  check('Cancel installs nothing', await until(async () => await label(p, id) === 'Add') && !await message(p), await message(p));
  await press(p, id); await answer('^Add extension$');
  check('Add extension installs it', await until(async () => await label(p, id) === 'Added', 20000) && (await message(p)).includes('has been added'), await message(p)); await shot('added.png');
  await press(p, id); check('then the button leads to its settings', await until(() => p(`return location.href.startsWith('chrome://extensions/?id=${id}')`).catch(() => false)));
});

const forged = async () => {
  // A newer catalogue with one extension, signed by someone else.
  const json = JSON.stringify({version: 9999, items: [catalog.items[0]]}), {privateKey} = generateKeyPairSync('ed25519');
  const s = await serve({'/list': `${sign(null, Buffer.from('QuickWeb store\n' + json), privateKey).toString('base64')}\n${json}`});
  try { await start(s.flags, async ({p}) => { await until(() => s.seen.length); await sleep(1500); check('a catalogue with a wrong signature is refused', s.seen.length === 1 && await p(`return document.querySelectorAll('#items article').length`) === catalog.items.length, `${s.seen.length} requests`); }); } finally { s.close(); }
  const t = await serve({'/list': text.replace('"items"', '"items" ')});
  try { await start(t.flags, async ({p}) => { await until(() => t.seen.length); await sleep(1500); check('and so is a changed one', t.seen.length === 1 && await p(`return document.querySelectorAll('#items article').length`) === catalog.items.length); }); } finally { t.close(); }
};

const hosted = async () => {
  // Packs a small extension the way store.mjs does.
  const key = generateKeyPairSync('rsa', {modulusLength: 2048}), der = key.publicKey.export({type: 'spki', format: 'der'}), raw = createHash('sha256').update(der).digest().subarray(0, 16), id = [...raw.toString('hex')].map(d => String.fromCharCode(97 + parseInt(d, 16))).join('');
  const dir = temp(), src = join(dir, 'src'); mkdirSync(src); writeFileSync(join(src, 'manifest.json'), JSON.stringify({manifest_version: 3, name: 'Hosted here', version: '1.0', description: 'A test', permissions: ['tabs']}));
  execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-c', '-f', join(dir, 'a.zip'), '-C', src, 'manifest.json']); const zip = readFileSync(join(dir, 'a.zip')); remove(dir);
  const field = (n, d) => { const v = x => { const b = []; do { b.push(x % 128 | (x > 127 ? 128 : 0)); x = Math.floor(x / 128); } while (x); return Buffer.from(b); }; return Buffer.concat([v(n * 8 + 2), v(d.length), d]); };
  const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, data = field(1, raw), sig = sign('sha256', Buffer.concat([Buffer.from('CRX3 SignedData\0'), u32(data.length), data, zip]), key.privateKey);
  const header = Buffer.concat([field(2, Buffer.concat([field(1, der), field(2, sig)])), field(10000, data)]), crx = Buffer.concat([Buffer.from('Cr24'), u32(3), u32(header.length), header, zip]);
  const files = {'/good.crx': crx, '/bad.crx': Buffer.concat([crx, Buffer.from('x')])}, s = await serve(files), hash = createHash('sha256').update(crx).digest('hex');
  const item = (id, name, url) => ({id, name, summary: 'A test', author: 'Me', category: 'Test', license: 'MIT', homepage: 'https://example.com/', package: {url: s.base + url, sha256: hash}});
  const update = createPrivateKey(readFileSync(join(homedir(), '.quickweb', 'update-signing-key.pem')));
  const list = version => { for (const url of ['good', 'bad']) { const json = JSON.stringify({version, items: [item(id, 'Hosted here', `/${url}.crx`)]}); files[`/${url}`] = `${sign(null, Buffer.from('QuickWeb store\n' + json), update).toString('base64')}\n${json}`; } };
  list(catalog.version + 1);
  try {
    files['/list'] = files['/bad'];
    await start(s.flags, async ({p}) => {
      check('a newer catalogue replaces the old one', await until(async () => await p(`return document.querySelectorAll('#items article').length`) === 1));
      await press(p, id); check('a package that isn\'t the one in the catalogue is refused', await until(async () => (await message(p)).includes('couldn\'t be added'), 10000), await message(p));
    });
    files['/list'] = files['/good'];
    await start(s.flags, async ({p, answer}) => {
      await until(() => label(p, id)); await press(p, id); const said = await answer('^Add extension$');
      check('a package that QuickWeb hosts can be installed', await until(async () => await label(p, id) === 'Added', 10000), `${await message(p)} ${said.replace(/\s+/g, ' ').slice(0, 200)}`);
    });
  } finally { s.close(); }
};

for (const r of await Promise.allSettled([shop(), forged(), ...(signed ? [hosted()] : [])])) if (r.reason) check('no errors', false, r.reason.stack);
remove(cert); console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
