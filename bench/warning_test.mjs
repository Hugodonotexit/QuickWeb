// Tests the warnings about dangerous sites. Usage: node warning_test.mjs [outdir] [folder for screenshots]
// Takes about 90 seconds, because the browser waits a minute before it looks for a newer list. Needs openssl, which comes with Git.
// Opens small windows. All addresses lead to servers on this computer, so nothing is sent outside and the real list isn't downloaded.
import {exe} from './browser.mjs';
import {execFileSync, spawn} from 'node:child_process';
import {createHash, createPublicKey, X509Certificate} from 'node:crypto';
import {createServer} from 'node:http';
import {createServer as createSecureServer} from 'node:https';
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (test, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await test()) return true; return false; };
let failed = 0; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); failed += !ok; };
const remove = dir => { try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {} };

const hosts = []; // The sites that were really asked for a page.
const web = createServer((q, r) => {
  hosts.push(q.headers.host);
  if (q.url === '/go') { r.writeHead(302, {location: 'http://redirected.bad-site.example/'}); r.end(); return; }
  r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(`<!doctype html><title>Page of ${q.headers.host}</title><p>Hello`);
});
await new Promise(r => web.listen(0, '127.0.0.1', r)); const port = web.address().port;

// The file that the browser keeps: a mark, the number of sites, and the sorted first 8 bytes of the SHA-256 of each.
const fileName = 'QuickWeb Dangerous Sites';
const writeList = (dir, sites) => {
  const hashes = sites.map(s => createHash('sha256').update(s).digest().readBigUInt64LE()).sort((a, b) => a < b ? -1 : 1);
  const data = Buffer.alloc(16 + 8 * hashes.length); data.write('QWSITES1'); data.writeBigUInt64LE(BigInt(hashes.length), 8);
  hashes.forEach((h, i) => data.writeBigUInt64LE(h, 16 + 8 * i)); writeFileSync(join(dir, fileName), data);
};
const newProfile = () => mkdtempSync(join(tmpdir(), 'qwwarn-'));

const start = async (dir, url, extra = [], rules = `MAP * 127.0.0.1:${port}`) => {
  const pf = join(dir, 'DevToolsActivePort'); rmSync(pf, {force: true}); let lines;
  const proc = spawn(exe(process.argv[2] ?? 'Baseline'), [`--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-component-update', '--lang=en-US',
    '--disable-features=HttpsUpgrades,HttpsFirstBalancedMode,HttpsFirstBalancedModeAutoEnable', '--window-size=1000,750', '--window-position=40,40', `--host-resolver-rules=${rules}`, ...extra, url], {stdio: 'ignore'});
  for (let i = 0; i < 300 && lines?.length !== 2; i++) { await sleep(50); if (existsSync(pf)) lines = readFileSync(pf, 'utf8').trim().split('\n'); }
  const ws = new WebSocket(`ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`); await new Promise(r => ws.onopen = r);
  let id = 0; const pend = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.j(new Error(m.error.message)) : p.r(m.result); } };
  // A browser that crashes or hangs fails the test instead of stopping it.
  let ended; ws.onclose = () => { ended = new Error('the browser has ended'); for (const p of pend.values()) p.j(ended); pend.clear(); };
  const send = (method, params = {}, sessionId) => new Promise((r, j) => {
    if (ended) return j(ended);
    const n = ++id, timer = setTimeout(() => { pend.delete(n); j(new Error(`no answer to ${method}`)); }, 15000);
    pend.set(n, {r: v => { clearTimeout(timer); r(v); }, j: e => { clearTimeout(timer); j(e); }}); ws.send(JSON.stringify({id: n, method, params, sessionId}));
  });
  const attach = async targetId => {
    const {sessionId: s} = await send('Target.attachToTarget', {targetId, flatten: true});
    const js = async expression => { const r = await send('Runtime.evaluate', {expression, returnByValue: true}, s).catch(e => ({result: {value: `${e}`}})); return r.exceptionDetails ? r.exceptionDetails.exception?.description : r.result.value; };
    return {js, go: async to => { await send('Page.navigate', {url: to}, s).catch(() => {}); await sleep(1200); },
      // 'warning', or the title of the page.
      state: () => js(`document.querySelector('#primary-button') ? 'warning' : document.title`),
      shot: async file => { if (process.argv[3]) writeFileSync(join(process.argv[3], file), (await send('Page.captureScreenshot', {}, s)).data, 'base64'); }};
  };
  const open = async to => { const t = await attach((await send('Target.createTarget', {url: to})).targetId); await sleep(1200); return t; };
  const close = async () => {
    const reports = join(dir, 'Crashpad', 'reports'), dumps = existsSync(reports) ? readdirSync(reports).filter(f => f.endsWith('.dmp')).length : 0;
    if (ended || dumps) check('the browser doesn\'t crash', false, `${dumps} crash reports`);
    if (proc.exitCode !== null) return;
    const gone = new Promise(r => proc.once('exit', r)); send('Browser.close').catch(() => {}); await Promise.race([gone, sleep(8000)]); if (proc.exitCode === null) proc.kill(); await sleep(400);
  };
  return {send, attach, open, close};
};

const warnings = async () => {
  const dir = newProfile(); writeList(dir, ['bad-site.example', 'news.bbc.co.uk', 'other-bad.example']);
  const b = await start(dir, 'about:blank');
  try {
    const t = await b.open('http://good-site.example/');
    check('other sites open', await t.state() === 'Page of good-site.example', await t.state());
    await t.go('http://login.bad-site.example/account');
    check('a site on the list gives a warning', await t.state() === 'warning', await t.state());
    check('the site is not contacted', !hosts.includes('login.bad-site.example'));
    const text = await t.js('document.body.innerText');
    check('the warning names the site', text.includes('bad-site.example is on a list of sites'), text.split('\n').filter(Boolean).slice(0, 3).join(' / '));
    check('it doesn\'t mention Google', !/google|chrome|safe browsing/i.test(text));
    await t.shot('warning.png');
    await t.js(`document.querySelector('#details-button').click()`); await sleep(500);
    const details = await t.js('document.body.innerText');
    check('its details say where the list is from', details.includes('Phishing.Database') && details.includes('continue anyway'));
    await t.shot('details.png');
    await t.js(`document.querySelector('#primary-button').click()`); await sleep(1200);
    check('Back to safety goes back', await t.state() === 'Page of good-site.example', await t.state());
    await t.go('http://good-site.example/go');
    check('a redirect to a site on the list gives a warning', await t.state() === 'warning' && !hosts.includes('redirected.bad-site.example'), await t.state());
    await t.js(`document.querySelector('#details-button').click(); document.querySelector('#proceed-link').click()`); await sleep(1500);
    check('it can be opened anyway', await t.state() === 'Page of redirected.bad-site.example', await t.state());
    await t.go('http://bad-site.example/second');
    check('the choice holds for the whole site in that tab', await t.state() === 'Page of bad-site.example', await t.state());
    await t.go('http://other-bad.example/');
    check('but not for other sites', await t.state() === 'warning', await t.state());
    const t2 = await b.open('http://bad-site.example/');
    check('and not in other tabs', await t2.state() === 'warning', await t2.state());
    await t2.js(`document.querySelector('#primary-button').click()`); await sleep(1500);
    check('Back to safety opens a new tab page if there is nothing to go back to', /^chrome:\/\/new/.test(await t2.js('location.href')), await t2.js('location.href'));
    await t2.go('http://news.bbc.co.uk/');
    check('popular sites are never warned about', await t2.state() === 'Page of news.bbc.co.uk', await t2.state());
    // Settings > Privacy and security > Security.
    const s = await b.open('chrome://settings/security'); await sleep(2000);
    await s.js(`globalThis.box = () => { const find = n => { for (const e of n.querySelectorAll('*')) { if (e.id === 'siteWarningsToggle') return e; const f = e.shadowRoot && find(e.shadowRoot); if (f) return f; } }; return find(document); }; 0`);
    const toggle = await s.js('JSON.stringify([box()?.label, box()?.checked, box()?.getBoundingClientRect().width > 100])');
    check('Settings has a switch that is on', toggle === '["Warn about dangerous sites",true,true]', toggle);
    await s.shot('settings.png');
    await s.js('box().click()'); await sleep(700);
    await t2.go('http://bad-site.example/off');
    check('no warnings after switching it off', await t2.state() === 'Page of bad-site.example', await t2.state());
    await s.js('box().click()'); await sleep(700);
    await t2.go('http://good-site.example/'); await t2.go('http://bad-site.example/on');
    check('warnings are back after switching it on', await t2.state() === 'warning', await t2.state());
  } finally { await b.close(); remove(dir); }
};

const atStart = async () => {
  const dir = newProfile(); writeList(dir, ['first-bad.example']);
  const b = await start(dir, 'http://first-bad.example/');
  try {
    let t; await until(async () => { t = (await b.send('Target.getTargets')).targetInfos.find(t => t.type === 'page' && t.url.includes('first-bad')); return t; }, 8000);
    await sleep(1500); const state = t && await (await b.attach(t.targetId)).state();
    check('the first page of a new window gives a warning', state === 'warning', state);
  } finally { await b.close(); remove(dir); }
};

// A server that says it is the one with the list.
const keys = newProfile(), key = join(keys, 'key.pem'), cert = join(keys, 'cert.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=phish.co.za', '-addext', 'subjectAltName=DNS:phish.co.za'], {stdio: 'ignore', env: {...process.env, MSYS_NO_PATHCONV: '1'}});
const spki = createHash('sha256').update(createPublicKey(new X509Certificate(readFileSync(cert)).toString()).export({type: 'spki', format: 'der'})).digest('base64');
const listServer = async list => {
  const seen = [], server = createSecureServer({key: readFileSync(key), cert: readFileSync(cert)}, (q, r) => {
    seen.push({url: q.url, headers: q.headers});
    if (q.headers['if-none-match'] === '"one"') { r.writeHead(304, {etag: '"one"'}); r.end(); return; }
    r.writeHead(200, {'content-type': 'text/plain', etag: '"one"'}); r.end(list);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return {seen, server, args: [[`--ignore-certificate-errors-spki-list=${spki}`], `MAP phish.co.za 127.0.0.1:${server.address().port}, MAP * 127.0.0.1:${port}`]};
};
const many = n => Array.from({length: n}, (_, i) => `site-${i}.example`).join('\n');

const download = async () => {
  const dir = newProfile(), file = join(dir, fileName), l = await listServer(`${many(12000)}\nnew-bad.example\n`);
  const local = () => JSON.parse(readFileSync(join(dir, 'Local State'), 'utf8')).quickweb_site_warnings;
  try {
    let b = await start(dir, 'about:blank', ...l.args);
    try {
      check('a new profile downloads the list', await until(() => existsSync(file), 25000) && statSync(file).size === 16 + 8 * 12001, l.seen[0]?.url);
      check('without cookies or a referrer', l.seen.length === 1 && !l.seen[0].headers.cookie && !l.seen[0].headers.referer, JSON.stringify(l.seen[0]?.headers));
      await sleep(500); const t = await b.open('http://new-bad.example/');
      check('and uses it right away', await t.state() === 'warning', await t.state());
    } finally { await b.close(); }
    check('the time and version of the list are kept', local()?.etag === '"one"' && local()?.last_check !== undefined, JSON.stringify(local()));
    // As if the list was from long ago.
    const state = JSON.parse(readFileSync(join(dir, 'Local State'), 'utf8')); state.quickweb_site_warnings.last_check = '1'; writeFileSync(join(dir, 'Local State'), JSON.stringify(state));
    const old = statSync(file).mtimeMs; b = await start(dir, 'about:blank', ...l.args);
    try {
      check('an old list is checked after a minute', await until(() => l.seen.length === 2, 75000) && l.seen[1].headers['if-none-match'] === '"one"', `${l.seen.length} requests`);
      await sleep(1000); const t = await b.open('http://new-bad.example/');
      check('and kept if there is nothing new', await t.state() === 'warning' && statSync(file).mtimeMs === old, await t.state());
    } finally { await b.close(); }
    check('the time of the check is kept', local()?.last_check > 1, JSON.stringify(local()));
  } finally { l.server.close(); l.server.closeAllConnections(); remove(dir); }
};

const broken = async () => {
  const dir = newProfile(), l = await listServer(`<html>\n${many(50)}\n`), b = await start(dir, 'about:blank', ...l.args);
  try {
    const asked = await until(() => l.seen.length, 25000); await sleep(2000);
    const t = await b.open('http://site-1.example/');
    check('a list that is far too short is refused', asked && !existsSync(join(dir, fileName)) && await t.state() === 'Page of site-1.example', await t.state());
  } finally { await b.close(); l.server.close(); l.server.closeAllConnections(); remove(dir); }
};

for (const r of await Promise.allSettled([warnings(), atStart(), download(), broken()])) if (r.reason) check('no errors', false, r.reason.stack);
remove(keys); web.close(); web.closeAllConnections();
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
