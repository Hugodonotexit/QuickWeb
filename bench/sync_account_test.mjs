// Tests sync with a Zetalon account: three new profiles, the real settings and sign-in pages, and test servers.
// Usage: node sync_account_test.mjs [outdir] [sync server] [account server]
// Both servers come from test/account.mjs build/quickweb ~/zetalon.com --keep 3299 3298 in quickweb.zetalon.com, freshly started. It also makes the account below.
// Its addresses must be reached with a tunnel. The account server only takes forms from its own address, port 3298, and this test listens there, to break signing out:
//   ssh -N -L 3299:127.0.0.1:3299 -L 3297:127.0.0.1:3298 HOST
// SHOTS=folder saves pictures.
import {exe} from './browser.mjs';
import {spawn} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createServer, request} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const [build = 'Baseline', server = 'http://127.0.0.1:3299', accounts = 'http://127.0.0.1:3297'] = process.argv.slice(2), {SHOTS} = process.env;
const PAGE = 'http://127.0.0.1:3298', NAME = 'tester', PASSWORD = 'correct horse battery', SETTINGS = 'chrome://settings/people';
const sleep = ms => new Promise(r => setTimeout(r, ms)), SECRET = 'qwtest' + Math.random().toString(36).slice(2, 10);
let failed = 0;
const check = (name, ok, info = '') => { failed += !ok; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${ok ? '' : info}`); return ok; };
const until = async (f, seconds) => { let v; for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(300)) { try { v = await f(); if (v) return v; } catch {} } return false; };
const DEEP = `const $=(s,r=document)=>{const e=r.querySelector(s);if(e)return e;for(const n of r.querySelectorAll('*'))if(n.shadowRoot){const f=$(s,n.shadowRoot);if(f)return f}return null};const section=()=>$('settings-sync-code-section');const part=s=>section()?.shadowRoot.querySelector(s);const wait=async s=>{for(let i=0;i<30&&!part(s);i++)await new Promise(r=>setTimeout(r,100));return part(s)};`;

// Stands between the browsers and the account server, to break signing out.
let breakRevoke = false, revoked = 0;
const target = new URL(accounts);
const proxy = createServer((q, s) => {
  if (q.url.startsWith('/account/revoke')) { if (breakRevoke) { s.writeHead(503).end(); return; } revoked++; }
  const r = request({host: target.hostname, port: target.port, path: q.url, method: q.method, headers: {...q.headers, 'x-forwarded-proto': 'https'}}, a => { s.writeHead(a.statusCode, a.headers); a.pipe(s); });
  r.on('error', () => s.destroy()); q.pipe(r);
});

// And another one in front of the sync server, to know the code and the token that a browser gets.
let given;
const syncProxy = createServer((q, s) => {
  const to = new URL(server), r = request({host: to.hostname, port: to.port, path: q.url, method: q.method, headers: q.headers}, a => {
    s.writeHead(a.statusCode, a.headers); a.pipe(s);
    if (q.url === '/sync/account' && a.statusCode === 200) { let text = ''; a.on('data', d => { text += d; }); a.on('end', () => { given = JSON.parse(text); }); }
  });
  r.on('error', () => s.destroy()); q.pipe(r);
});

class Browser {
  constructor(name) { this.name = name; this.dir = mkdtempSync(join(tmpdir(), `qwacct-${name}-`)); }
  async start() {
    spawn(exe(build), [`--user-data-dir=${this.dir}`, '--window-size=900,760', '--window-position=40,40', '--remote-debugging-port=0', '--no-first-run', '--disable-component-update',
      `--sync-url=http://127.0.0.1:${syncProxy.address().port}/sync`, `--quickweb-account-url=${PAGE}`, SETTINGS], {stdio: 'ignore'});
    await this.connect();
  }
  async connect(old) {
    if (!await until(async () => { const [port, path] = readFileSync(join(this.dir, 'DevToolsActivePort'), 'utf8').trim().split('\n'); if (path === old) return false;
      this.path = path; this.ws = new WebSocket(`ws://127.0.0.1:${port}${path}`); await new Promise((r, j) => { this.ws.onopen = r; this.ws.onerror = j; }); return true; }, 40)) throw new Error(`${this.name}: the browser did not start`);
    this.id = 0; this.waiting = new Map(); this.tabs = {};
    this.ws.onmessage = e => { const m = JSON.parse(e.data); this.waiting.get(m.id)?.(m.result ?? {error: m.error}); this.waiting.delete(m.id); };
    this.ws.onclose = () => { for (const r of this.waiting.values()) r({error: 'closed'}); };
  }
  restarted() { return this.connect(this.path); }
  send(method, params = {}, sessionId) { return new Promise((r, j) => { const t = setTimeout(() => j(new Error(`${this.name}: no answer to ${method} ${params.expression?.slice(DEEP.length + 13) ?? ''}`)), 30_000); this.waiting.set(++this.id, v => { clearTimeout(t); r(v); }); this.ws.send(JSON.stringify({id: this.id, method, params, sessionId})); }); }
  async eval(tab, code) {
    if (!this.tabs[tab]) { const {targetId} = await this.send('Target.createTarget', {url: tab}); this.tabs[tab] = (await this.send('Target.attachToTarget', {targetId, flatten: true})).sessionId; await sleep(1500); }
    const r = await this.send('Runtime.evaluate', {expression: `(async()=>{${DEEP}${code}})()`, awaitPromise: true, returnByValue: true, userGesture: true}, this.tabs[tab]);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'error');
    return r.result?.value;
  }
  page(code) { return this.eval(SETTINGS, code); }
  click(id) { return this.page(`const e=await wait('${id}');if(!e)throw new Error('no ${id}');setTimeout(()=>e.click(),50);return true`); }
  status() { return this.page(`return section().status_`); }
  text() { return this.page(`return section().shadowRoot.textContent.replace(/\\s+/g,' ')`); }
  account() { return this.page(`return JSON.stringify(section().account_)`); }
  async shot(name) { if (!SHOTS) return; await this.send('Page.bringToFront', {}, this.tabs[SETTINGS]); await sleep(600); const {data} = await this.send('Page.captureScreenshot', {}, this.tabs[SETTINGS]); if (data) writeFileSync(join(SHOTS, `account_${name}.png`), Buffer.from(data, 'base64')); }
  // The whole way: the dialog, the page of the account server in the same tab, and back in the settings.
  async signIn({shots = false, as = NAME} = {}) {
    await this.click('#signIn'); await sleep(700); if (shots) await this.shot('dialog');
    await this.click('#signInConfirm');
    const at = () => this.page(`return location.href`);
    if (!await until(async () => (await at()).startsWith('http://127.0.0.1'), 15)) throw new Error('the sign-in page did not open: ' + await at());
    await sleep(800); if (shots) await this.shot('page');
    let asked = false;
    for (let i = 0; i < 3 && (await at()).startsWith('http://127.0.0.1'); i++) {
      asked = await this.page(`const p=document.querySelector('input[type=password]');if(p){document.querySelector('input[name=name]').value='${as}';p.value='${PASSWORD}'}
        const f=p?.form??(!document.body.textContent.includes('Continue as ${as}')&&document.querySelector('form[action*=sign-out]')||document.querySelector('form'));setTimeout(()=>f.requestSubmit(f.querySelector('button:not([name=cancel])')),50);return !!p`) || asked;
      await sleep(2000);
    }
    if (!await until(async () => (await at()).startsWith('chrome://settings'), 15)) throw new Error('it did not lead back to the settings: ' + await at());
    await until(() => this.page(`return !!section()`), 10);
    return asked;
  }
  addBookmark(t) { return this.eval('chrome://bookmarks', `await chrome.bookmarks.create({parentId:'1',title:'${t}',url:'https://${t}.example/'});return true`); }
  hasBookmark(t) { return this.eval('chrome://bookmarks', `return (await chrome.bookmarks.search('${t}')).length===1`); }
  prefs() { return readFileSync(join(this.dir, 'Default', 'Preferences'), 'utf8'); }
  async close() { try { this.send('Browser.close'); } catch {} await sleep(3000); try { rmSync(this.dir, {recursive: true, force: true, maxRetries: 10, retryDelay: 300}); } catch {} }
}

const all = ['a', 'b', 'c'].map(n => new Browser(n)), [a, b, c] = all;
try {
  await new Promise((r, j) => proxy.on('error', j).listen(new URL(PAGE).port, '127.0.0.1', r));
  await new Promise(r => syncProxy.listen(0, '127.0.0.1', r));
  await Promise.all(all.map(x => x.start()));
  check('sync is off in a new profile', await until(async () => await a.status() === 'off', 15));
  await a.shot('off');

  // ---- signing in, and changing one's mind
  check('the password is asked for', await a.signIn({shots: true}));
  check('then the settings ask before anything syncs', await until(async () => JSON.parse(await a.account()).state === 'ready', 15), await a.account());
  check('they show whose account it is', (await a.text()).includes(`“${NAME}”`));
  check('sync is still off', await a.status() === 'off');
  await a.shot('accept');
  await a.click('#acceptCancel');
  check('Cancel leaves it off', await until(async () => JSON.parse(await a.account()).state === 'none', 5) && await a.status() === 'off');
  await sleep(1500);
  check('and signs out: the password is asked for again', await a.signIn());
  await until(async () => JSON.parse(await a.account()).state === 'ready', 15);
  await a.click('#accept'); await a.restarted();
  check('the first browser is syncing after the restart', await until(async () => await a.status() === 'on', 60), await a.status());
  check('the settings name the account', (await a.text()).includes(`“${NAME}”`));
  check('no button to save the code again', await a.page(`return !part('#signIn')`));
  await a.shot('on');
  const stored = await until(() => { const p = a.prefs(); return p.includes('quickweb_account_token') && p; }, 30);
  check('the code and the token are not readable in the profile', given?.sync_code.length === 32 && given.token && stored && !stored.includes(given.sync_code) && !stored.includes(given.token));
  await a.addBookmark(SECRET + 'a');

  // ---- the second computer
  await b.signIn(); await until(async () => JSON.parse(await b.account()).state === 'ready', 15);
  await b.click('#accept'); await b.restarted();
  check('the second browser is syncing after signing in', await until(async () => await b.status() === 'on', 60), await b.status());
  check('it receives the bookmark', await until(() => b.hasBookmark(SECRET + 'a'), 60));
  await b.addBookmark(SECRET + 'b');
  check('changes go the other way', await until(() => a.hasBookmark(SECRET + 'b'), 150));

  // ---- a browser with another code
  await c.click('#create'); await c.page(`return !!await wait('#code')`); await c.click('#turnOnConfirm'); await c.restarted();
  check('a new sync code works by itself', await until(async () => await c.status() === 'on', 60), await c.status());
  await c.shot('code_on');
  await c.signIn();
  check('an account with another code is refused', await until(async () => JSON.parse(await c.account()).state === 'other-code', 15), await c.account());
  check('sync goes on with the old code', await c.status() === 'on' && JSON.parse(await c.account()).name === '');
  await c.shot('other_code');

  // ---- saving that code in an account without one
  const other = 'linker' + SECRET.slice(6);
  const joined = await fetch(PAGE + '/account/join', {method: 'POST', redirect: 'manual', headers: {Origin: PAGE}, body: new URLSearchParams({name: other, password: PASSWORD, again: PASSWORD})});
  given = null; await c.signIn({as: other});
  check('a code can be saved in an account', await until(async () => JSON.parse(await c.account()).name === other, 15), joined.status + await c.account());
  check('sync stays on, without a restart', await c.status() === 'on' && given?.name === other);
  await c.shot('saved');

  // ---- turning it off
  const before = b.path;
  breakRevoke = true;
  await b.click('#turnOff'); await sleep(500); await b.shot('turn_off');
  await b.click('#turnOffConfirm');
  check('it says so when signing out fails', await b.page(`return !!await wait('#signOutFailed')`) && await b.status() === 'on');
  await b.shot('sign_out_failed');
  breakRevoke = false; await b.click('#turnOff'); await sleep(500);
  const count = revoked; await b.click('#turnOffConfirm'); await b.restarted();
  check('turning it off signs out', revoked === count + 1, revoked - count);
  check('sync is off after turning it off', before !== b.path && await until(async () => await b.status() === 'off', 15), await b.status());
  check('the bookmarks stay', await b.hasBookmark(SECRET + 'a') && await b.hasBookmark(SECRET + 'b'));
  check('the browser is signed out of Zetalon', await b.signIn());
} catch (e) { failed++; console.log('FAIL ', e.stack); }
finally { await Promise.all(all.map(x => x.close())); proxy.close(); syncProxy.close(); }
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
