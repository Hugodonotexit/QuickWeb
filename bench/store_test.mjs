// Tests the extension store: its website, and what QuickWeb does with it. Usage: node store_test.mjs [outdir] [folder for screenshots] [--only=website,install,outsiders,forged,others]
// First run `node ../store/build.mjs`: this serves the website from ../store/build on this computer.
// Opens small windows, because the questions before adding and removing are windows of their own; they are answered without the mouse.
// The profiles are thrown away. The list is signed with the key that build.mjs made, which QuickWeb only takes from a store on this computer.
// Needs openssl, which comes with Git.
import {exe} from './browser.mjs';
import {sleep} from './cdp.mjs';
import {readCrx, writeCrx, writeZip} from '../store/crx.mjs';
import {execFile, execFileSync, spawn} from 'node:child_process';
import {createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, X509Certificate} from 'node:crypto';
import {createServer} from 'node:https';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {extname, join} from 'node:path';
const [build = 'Baseline', shots] = process.argv.slice(2).filter(a => !a.startsWith('--')), only = process.argv.find(a => a.startsWith('--only='))?.slice(7).split(',');
let failed = 0; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); failed += !ok; };
const until = async (test, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const r = await test(); if (r) return r; } return false; };
const temp = () => mkdtempSync(join(tmpdir(), 'qwstore-')), remove = dir => { try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {} };
const HOST = 'https://quickweb.zetalon.com', SITE = '../store/build', items = JSON.parse(readFileSync('../store/catalog.json', 'utf8')).items, text = readFileSync(`${SITE}/store/list.txt`, 'utf8'), catalog = JSON.parse(text.slice(text.indexOf('\n')));
const listKey = createPrivateKey(readFileSync(`${SITE}/state/keys/list.pem`)), listKeyText = createPublicKey(listKey).export({type: 'spki', format: 'der'}).subarray(-32).toString('base64');
const vimium = catalog.items.find(i => i.file.startsWith('vimium-')), id = vimium.id;

const cert = temp(), keyFile = join(cert, 'key.pem'), certFile = join(cert, 'cert.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile, '-out', certFile, '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], {stdio: 'ignore', env: {...process.env, MSYS_NO_PATHCONV: '1'}});
const spki = createHash('sha256').update(createPublicKey(new X509Certificate(readFileSync(certFile)).toString()).export({type: 'spki', format: 'der'})).digest('base64');
const TYPES = {'.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain'};
const CSP = "default-src 'none'; script-src 'self'; img-src 'self'; style-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
// The website, with the rules of the real server. `other` replaces files.
const serve = async (other = {}) => {
  other = {'/logo.svg': readFileSync('../branding/logo.svg'), ...other}; const seen = [], server = createServer({key: readFileSync(keyFile), cert: readFileSync(certFile)}, (q, r) => {
    const path = q.url.split('?')[0]; seen.push(path);
    const name = path === '/store/' ? '/store/index.html' : /^\/store\/(add|remove)\//.test(path) ? '/store/needs-quickweb.html' : path, file = [name, name + '.html'].find(f => extname(f) && existsSync(SITE + f));
    const data = other[path] ?? (file && !path.includes('..') ? readFileSync(SITE + file) : undefined);
    const type = TYPES[extname(other[path] ? path : file ?? '')] ?? 'application/octet-stream';
    r.writeHead(data === undefined ? 404 : 200, {'Content-Type': other[path] && !extname(path) ? TYPES['.html'] : type, ...path.startsWith('/store/') ? {'Content-Security-Policy': CSP} : {}}); r.end(data);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = `https://localhost:${server.address().port}`;
  return {seen, other, base, close: () => { server.close(); server.closeAllConnections(); }};
};

const start = async (site, fn, {dir = temp(), keep = false, flags = []} = {}) => {
  rmSync(join(dir, 'DevToolsActivePort'), {force: true});  // of the time before
  const proc = spawn(exe(build), [`--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--lang=en-US', '--disable-component-update', '--window-size=1100,850', '--window-position=40,40', `--ignore-certificate-errors-spki-list=${spki}`, `--quickweb-store-url=${site.base}/store/`, `--quickweb-store-key=${listKeyText}`, ...flags, 'about:blank'], {stdio: 'ignore'});
  let ws;
  try {
    const lines = await until(() => { try { const l = readFileSync(join(dir, 'DevToolsActivePort'), 'utf8').trim().split('\n'); return l.length === 2 && l; } catch {} }, 20000);
    ws = new WebSocket(`ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`); await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('no connection to the browser')); });
    let n = 0; const pend = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); pend.delete(m.id); }; ws.onclose = () => { for (const p of pend.values()) p({error: 1}); };
    const send = (method, params = {}, sessionId) => new Promise((r, j) => { pend.set(++n, m => m.error ? j(new Error(m.error.message ?? 'the browser has ended')) : r(m.result)); ws.send(JSON.stringify({id: n, method, params, sessionId})); });
    const open = async (path, browserContextId) => {
      const {targetId} = await send('Target.createTarget', {url: 'about:blank', browserContextId}), {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
      const run = async (js, userGesture = false) => { const r = await send('Runtime.evaluate', {expression: `(() => {${js}})()`, returnByValue: true, userGesture}, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
      const page = {
        run, go: async path => { const url = /^\w+:/.test(path) ? path : site.base + path; await send('Page.navigate', {url}, sessionId); await until(() => run(`return location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`).catch(() => false)); },
        press: (gesture = true) => run(`document.querySelector('#button').click()`, gesture), label: () => run(`return document.querySelector('#button')?.textContent`).catch(() => ''), status: () => run(`return document.querySelector('#status')?.textContent`).catch(() => ''),
        title: () => run('return document.title').catch(() => ''), state: () => run('return document.documentElement.dataset.quickwebStore'),
        shot: async (name, size) => { if (!shots) return; if (size) { await send('Emulation.setDeviceMetricsOverride', {width: size[0], height: size[1], deviceScaleFactor: 1, mobile: size[0] < 600}, sessionId); await sleep(300); } writeFileSync(join(shots, name), (await send('Page.captureScreenshot', {}, sessionId)).data, 'base64'); if (size) await send('Emulation.clearDeviceMetricsOverride', {}, sessionId); },
      };
      await page.go(path); return page;
    };
    // Answers a question of the browser; gives what it says.
    const answer = name => new Promise(r => execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'uia.ps1', '-BrowserPid', proc.pid, '-Click', name], (e, out) => r(out)));
    return await fn({open, answer, send});
  } finally {
    const gone = new Promise(r => proc.once('exit', r)); if (ws?.readyState === 1) ws.send(JSON.stringify({id: 1e9, method: 'Browser.close'})); else proc.kill();
    await Promise.race([gone, sleep(8000)]); await sleep(300); if (!keep) remove(dir);
  }
};
const ADD = 'Add to QuickWeb', REMOVE = 'Remove from QuickWeb';

const website = async () => {
  const site = await serve(); try { await start(site, async ({open}) => {
    const p = await open('/store/'), count = () => p.run(`return document.querySelectorAll('.card:not([hidden])').length`), type = value => p.run(`const s = document.querySelector('#search'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('input'))`);
    check('every extension is there, with its icon', await count() === items.length && await until(() => p.run(`document.querySelectorAll('.card img').forEach(i => i.loading = 'eager'); return [...document.querySelectorAll('img')].every(i => i.complete && i.naturalWidth)`)), `${await count()} of ${items.length}`);
    check('QuickWeb isn\'t told to download QuickWeb', await until(() => p.run(`return getComputedStyle(document.querySelector('.needs')).display === 'none'`)));
    await p.shot('store.png', [1280, 900]); await p.shot('store_phone.png', [390, 844]);
    await type('bitwarden'); check('search', await count() === 1, await p.run(`return document.querySelector('.card:not([hidden]) h3').textContent`)); await type('zzzz'); check('nothing found', await count() === 0 && await p.run(`return document.querySelector('#empty').textContent.includes('zzzz')`)); await type('');
    const links = await p.run(`return [...document.querySelectorAll('.card h3 a')].map(a => a.getAttribute('href'))`), bad = [];
    for (const link of links) { await p.go(link); const ok = await p.run(`return document.querySelector('#button').dataset.id.length === 32 && document.querySelector('.facts dd').textContent && document.querySelector('.item__head img').naturalWidth && document.documentElement.scrollWidth <= innerWidth`); if (!ok) bad.push(link); }
    check('every extension has a page', links.length === items.length && !bad.length, bad.join());
    await p.go('/store/bitwarden'); await p.shot('item.png', [1280, 900]); await p.shot('item_phone.png', [390, 844]);
  }); } finally { site.close(); }
};

const install = async () => {
  const site = await serve(); try { await start(site, async ({open, answer}) => {
    const p = await open('/store/vimium'); check('the button', await p.label() === ADD);
    await p.press(); check('it says it is busy', await until(async () => await p.label() === 'Adding…', 2000));
    let said = await answer('^Cancel$'); check('it asks before adding', /CLICKED/.test(said) && said.includes('Vimium'), said.replace(/\s+/g, ' ').slice(0, 300));
    check('Cancel adds nothing', await until(async () => await p.label() === ADD) && !await p.status(), await p.status());
    await p.press(); await answer('^Add extension$'); check('Add extension adds it', await until(async () => await p.label() === REMOVE, 20000), await p.status()); await p.shot('added.png');
    check('the page stayed where it was', await p.run('return location.pathname') === '/store/vimium');
    await p.go('/store/'); check('the list shows it', await until(() => p.run(`return document.querySelector('[data-item="${id}"] .card__state').textContent === 'Added'`)));
    check('the website only learns about its own', await p.run(`return Object.keys(JSON.parse(document.documentElement.dataset.quickwebStore).items).join()`) === id);
    await p.go('/store/vimium'); await until(async () => await p.label() === REMOVE); await p.press(); said = await answer('^Cancel$'); check('it asks before removing', /CLICKED/.test(said) && await p.label() === REMOVE, said.replace(/\s+/g, ' ').slice(0, 200));
    await sleep(1500); await p.press(); await answer('^Remove$'); check('Remove removes it', await until(async () => await p.label() === ADD));
  }); } finally { site.close(); }
};

const outsiders = async () => {
  const EXPLAINED = 'That button only works in QuickWeb - QuickWeb', link = `<title>x</title><a id="button" href="/store/add/${id}">x</a><a id="store" href="/store/vimium">x</a>`;
  const site = await serve({'/evil': link, '/store': link}); try { await start(site, async ({open, send}) => {
    const p = await open('/store/vimium'); await until(() => p.state());
    await p.press(false); check('a script can\'t press the button', await until(async () => await p.title() === EXPLAINED), await p.title());
    for (const path of ['/evil', `${site.base.replace('localhost', '127.0.0.1')}/evil`]) { await p.go(path); await p.press(); check(`nor can another page (${path.slice(0, 14)})`, await until(async () => await p.title() === EXPLAINED), await p.title()); }
    await p.go('/evil'); check('other pages learn nothing', await p.state() === undefined);
    await p.run(`document.querySelector('#store').click()`, true); check('a link from elsewhere leads to a working page', await until(() => p.state().catch(() => 0)) && await p.label() === ADD);
    await p.go(`/store/add/${id}`); check('an address that was typed is explained', await p.title() === EXPLAINED); check('no package was downloaded', !site.seen.some(path => path.endsWith('.crx')));
    const {browserContextId} = await send('Target.createBrowserContext'), q = await open('/store/vimium', browserContextId);
    check('Incognito says why it can\'t', await until(async () => /normal window/.test(await q.status())) && await q.run(`return document.querySelector('#button').hidden`), await q.status());
  }); } finally { site.close(); }
};

const sealed = (json, key) => `${sign(null, Buffer.from('QuickWeb store\n' + json), key).toString('base64')}\n${json}`;
const forged = async () => {
  const site = await serve(), other = site.other, refuse = async (p, name) => { const n = site.seen.length; await p.press(); check(name, await until(async () => /couldn't be downloaded|couldn't be added/.test(await p.status())) && await p.label() === ADD && site.seen.length > n, await p.status()); };
  try { await start(site, async ({open}) => {
    const p = await open('/store/vimium'); await until(() => p.state());
    other['/store/list.txt'] = sealed(JSON.stringify({...catalog, version: 9999}), generateKeyPairSync('ed25519').privateKey); await refuse(p, 'a catalogue signed by someone else is refused');
    other['/store/list.txt'] = text.replace('"items"', '"items" '); await refuse(p, 'and so is a changed one');
    check('nothing was downloaded', !site.seen.some(path => path.endsWith('.crx'))); delete other['/store/list.txt'];
    const file = `/store/files/${vimium.file}`; other[file] = readFileSync(`${SITE}/store/files/${catalog.items.find(i => i.file.startsWith('stylus-')).file}`); await refuse(p, 'another package in its place is refused');
    other[file] = Buffer.concat([readFileSync(SITE + file), Buffer.from('x')]); await refuse(p, 'and so is a changed package'); await p.shot('refused.png');
  }); } finally { site.close(); }
};

const others = async () => {
  // Two versions of a small extension, packed as the store does it.
  const {privateKey} = generateKeyPairSync('rsa', {modulusLength: 2048}), sha256 = data => createHash('sha256').update(data).digest('hex');
  const [first, second] = ['1.0', '1.1'].map(version => writeCrx(writeZip(new Map([['manifest.json', Buffer.from(JSON.stringify({manifest_version: 3, name: 'Our own', version, description: 'A test', permissions: ['tabs'], update_url: `${HOST}/store/updates.xml`}))]])), privateKey)), own = first.id, hash = sha256(first.crx);
  const list = (version, chrome) => sealed(JSON.stringify({version, items: [{id: own, file: 'own-1.0.crx', sha256: hash, chrome}]}), listKey);
  const other = {'/store/own.html': readFileSync(`${SITE}/store/vimium.html`, 'utf8').replaceAll(id, own), '/store/files/own-1.0.crx': first.crx, '/store/files/own-1.1.crx': second.crx, '/store/list.txt': list(catalog.version + 1, true)}, site = await serve(other), profile = temp();
  try {
    await start(site, async ({open, answer}) => {
      const p = await open('/store/own.html'); await until(() => p.state()); await p.press();
      check('a package without Google\'s signature can\'t pass for one from the Chrome Web Store', await until(async () => /couldn't be added/.test(await p.status())), await p.status());
      site.other['/store/list.txt'] = list(catalog.version + 2, false); await p.press(); const said = await answer('^Add extension$');
      check('an extension of our own can be added', await until(async () => await p.label() === REMOVE), said.replace(/\s+/g, ' ').slice(0, 200));
      await p.go('/store/vimium'); await p.press(); check('one that was taken out can\'t', await until(async () => /can't find it in the store/.test(await p.status())), await p.status());
    }, {dir: profile, keep: true});
    delete site.other['/store/list.txt'];
    // What the store writes for the updates. The browser looks there every few hours, or when it is told to.
    const updates = (version, sum) => site.other['/store/updates.xml'] = `<?xml version="1.0" encoding="UTF-8"?>\n<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">\n  <app appid="${own}">\n    <updatecheck codebase="${HOST}/store/files/own-${version}.crx" version="${version}" hash_sha256="${sum}"/>\n  </app>\n</gupdate>\n`;
    await start(site, async ({open}) => {
      const p = await open('/store/vimium'); await until(() => p.state()); await p.press(); check('an older catalogue is refused, also after a restart', await until(async () => /couldn't be downloaded/.test(await p.status())), await p.status());
      await p.go('chrome://extensions/'); const info = async () => { await p.run(`chrome.developerPrivate.getExtensionsInfo().then(all => { const e = all.find(e => e.id === '${own}'); window.found = e && e.version + ' ' + e.state; })`); await sleep(200); return p.run('return window.found'); }, look = () => p.run(`chrome.developerPrivate.autoUpdate().catch(() => {})`);
      check('our own is still there, and on', await until(async () => await info() === '1.0 ENABLED'), await info());
      const got = `/store/files/own-1.1.crx`, theirs = writeCrx(readCrx(second.crx).zip, generateKeyPairSync('rsa', {modulusLength: 2048}).privateKey).crx;
      site.other[got] = theirs; updates('1.1', sha256(theirs)); await look(); await until(() => site.seen.includes(got)); await sleep(1500); check('an update with someone else\'s signature is refused', site.seen.includes(got) && await info() === '1.0 ENABLED', await info());
      site.other[got] = second.crx; updates('1.1', sha256(second.crx)); check('it gets its new version from the store', await until(async () => { await look(); await sleep(1000); return await info() === '1.1 ENABLED'; }, 20000), await info());
    }, {dir: profile, flags: [`--host-resolver-rules=MAP quickweb.zetalon.com:443 ${site.base.slice(8).replace('localhost', '127.0.0.1')}`]});
  } finally { site.close(); }
};

const tests = {website, install, outsiders, forged, others};
for (const group of only ? [only.map(name => tests[name])] : [[website, install], [outsiders, forged], [others]]) for (const r of await Promise.allSettled(group.map(f => { const began = Date.now(); return f().finally(() => console.log(`      ${f.name}: ${Math.round((Date.now() - began) / 1000)} s`)); }))) if (r.reason) check('no errors', false, r.reason.stack);
remove(cert); console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
