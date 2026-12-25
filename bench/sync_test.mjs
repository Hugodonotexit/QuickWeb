// Tests sync with a sync code: two new profiles, the real settings page, and a sync server.
// Usage: node sync_test.mjs [outdir] [server, such as http://127.0.0.1:3299]     Without a server it uses the real one, and leaves a test account there.
// Opens windows, because Chromium takes 50 s to restart itself without one.
// A test server should run with POLL_SECONDS=10. Set CHECK to a command that prints everything the server stores, and RESET to one that deletes its accounts.
import {exe} from './browser.mjs';
import {spawn, execSync} from 'node:child_process';
import {mkdtempSync, rmSync, readFileSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const [build = 'Baseline', server] = process.argv.slice(2), {CHECK, RESET, SHOTS} = process.env;
const sleep = ms => new Promise(r => setTimeout(r, ms)), SECRET = 'qwtest' + Math.random().toString(36).slice(2, 10);
let failed = 0;
const check = (name, ok, info = '') => { failed += !ok; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${ok ? '' : info}`); return ok; };
const until = async (f, seconds) => { let v; for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(300)) { try { v = await f(); if (v) return v; } catch (e) { v = e.message; } } return false; };
const DEEP = `const $=(s,r=document)=>{const e=r.querySelector(s);if(e)return e;for(const n of r.querySelectorAll('*'))if(n.shadowRoot){const f=$(s,n.shadowRoot);if(f)return f}return null};const section=()=>$('settings-sync-code-section');const part=s=>section()?.shadowRoot.querySelector(s);`;

class Browser {
  constructor(name) { this.name = name; this.dir = mkdtempSync(join(tmpdir(), `qwsync-${name}-`)); this.portFile = join(this.dir, 'DevToolsActivePort'); }
  async start() {
    spawn(exe(build), [`--user-data-dir=${this.dir}`, '--window-size=900,700', '--window-position=40,40', '--remote-debugging-port=0', '--no-first-run', '--disable-component-update', ...(server ? [`--sync-url=${server}/sync`] : []), 'chrome://settings/people'], {stdio: 'ignore'});
    await this.connect();
  }
  async connect(oldPort) { // Also after the browser has restarted itself.
    const ok = await until(async () => { const [port, path] = readFileSync(this.portFile, 'utf8').trim().split('\n'); if (path === oldPort) return false;
      this.path = path; this.ws = new WebSocket(`ws://127.0.0.1:${port}${path}`); await new Promise((r, j) => { this.ws.onopen = r; this.ws.onerror = () => j(new Error('no connection')); }); return true; }, 30);
    if (!ok) throw new Error(`${this.name}: the browser did not start`);
    this.id = 0; this.waiting = new Map(); this.sessions = {};
    this.ws.onmessage = e => { const m = JSON.parse(e.data); this.waiting.get(m.id)?.(m.result ?? {error: m.error}); this.waiting.delete(m.id); };
  }
  send(method, params = {}, sessionId) { return new Promise(r => { this.waiting.set(++this.id, r); this.ws.send(JSON.stringify({id: this.id, method, params, sessionId})); }); }
  async eval(url, expression) {
    if (!this.sessions[url]) {
      const {targetId} = await this.send('Target.createTarget', {url});
      this.sessions[url] = (await this.send('Target.attachToTarget', {targetId, flatten: true})).sessionId; await sleep(1500);
    }
    const r = await this.send('Runtime.evaluate', {expression: `(async()=>{${DEEP}${expression}})()`, awaitPromise: true, returnByValue: true, userGesture: true}, this.sessions[url]);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'error');
    return r.result?.value;
  }
  settings(expression) { return this.eval('chrome://settings/people', expression); }
  status() { return this.settings(`return section().status_`); }
  async shot(name) { if (!SHOTS) return; await sleep(500); const {data} = await this.send('Page.captureScreenshot', {}, this.sessions['chrome://settings/people']); (await import('node:fs')).writeFileSync(join(SHOTS, name + '.png'), Buffer.from(data, 'base64')); }
  addBookmark(title) { return this.eval('chrome://bookmarks', `await chrome.bookmarks.create({parentId:'1',title:'${title}',url:'https://${title}.example/'});return true`); }
  hasBookmark(title) { return this.eval('chrome://bookmarks', `return (await chrome.bookmarks.search('${title}')).length===1`); }
  async restarted() { await this.connect(this.path); }
  async close() { try { this.send('Browser.close'); } catch {} await sleep(3000); try { rmSync(this.dir, {recursive: true, force: true, maxRetries: 10, retryDelay: 300}); } catch {} }
}

const a = new Browser('a'), b = new Browser('b');
try {
  await Promise.all([a.start(), b.start()]);
  check('sync is off in a new profile', await until(async () => await a.status() === 'off', 15), await a.status());
  await a.shot('sync_off');
  await a.settings(`part('#create').click()`);
  const code = await until(() => a.settings(`return part('#code')?.textContent.trim()`), 10);
  check('a new code is shown', /^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/.test(code), code);
  await a.shot('sync_create');
  await a.settings(`setTimeout(()=>part('#turnOnConfirm').click(),100)`);
  await a.restarted();
  check('the first browser is syncing after the restart', await until(async () => await a.status() === 'on', 60), await a.status());
  await a.shot('sync_on');
  const prefs = readFileSync(join(a.dir, 'Default', 'Preferences'), 'utf8');
  check('the code is not readable in the profile', !prefs.includes(code) && !prefs.includes(code.replaceAll('-', '')));
  await a.addBookmark(SECRET + 'a');
  await a.eval('chrome://password-manager/passwords', `await chrome.passwordsPrivate.addPassword({url:'https://${SECRET}.example/',username:'${SECRET}user',password:'${SECRET}pass',note:'',useAccountStore:false});return true`);

  const enter = text => b.settings(`part('#enter')?.click();await new Promise(r=>setTimeout(r,500));const i=part('#codeInput');i.value='${text}';i.dispatchEvent(new Event('input'));await new Promise(r=>setTimeout(r,300));setTimeout(()=>part('#turnOnConfirm').click(),100)`);
  await enter((code[0] === 'A' ? 'B' : 'A') + code.slice(1));
  check('a mistyped code is refused', await until(() => b.settings(`return part('#codeInput').invalid`), 5) && await b.status() === 'off');
  await b.shot('sync_wrong');
  await enter(' ' + code.toLowerCase().replaceAll('-', ' '));
  await b.restarted();
  check('the second browser is syncing after the restart', await until(async () => await b.status() === 'on', 60), await b.status());
  check('it receives the bookmark', await until(() => b.hasBookmark(SECRET + 'a'), 40));
  check('it receives the password', await until(() => b.eval('chrome://password-manager/passwords', `return JSON.stringify(await chrome.passwordsPrivate.getCredentialGroups()).includes('${SECRET}user')`), 40));
  await b.addBookmark(SECRET + 'b');
  check('changes go the other way', await until(() => a.hasBookmark(SECRET + 'b'), 150));
  if (CHECK) {
    const stored = execSync(CHECK, {encoding: 'latin1', maxBuffer: 1e9, shell: true});
    check('the server stores items', stored.length > 2000, stored.length); check('the server can read none of them', !stored.includes(SECRET), 'found in plain text');
  }

  await b.settings(`part('#turnOff').click();await new Promise(r=>setTimeout(r,500));setTimeout(()=>part('#turnOffConfirm').click(),100)`);
  await b.restarted();
  check('sync is off after turning it off', await until(async () => await b.status() === 'off', 15), await b.status());
  check('the bookmarks stay', await b.hasBookmark(SECRET + 'a') && await b.hasBookmark(SECRET + 'b'));
  if (RESET) {
    execSync(RESET, {shell: true}); await a.addBookmark(SECRET + 'c');
    check('sync turns off when the server has deleted the data', await until(async () => await a.status() === 'off', 60), await a.status());
    check('the bookmarks stay then too', await a.hasBookmark(SECRET + 'a') && await a.hasBookmark(SECRET + 'c'));
  }
} catch (e) { failed++; console.log('FAIL ', e.message); }
finally { await Promise.all([a.close(), b.close()]); }
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
