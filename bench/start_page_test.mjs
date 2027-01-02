// Tests that the start page and the extensions page lead to QuickWeb's extension store and not to Google's, in new profiles and in those of an older QuickWeb. Usage: node start_page_test.mjs [outdir] [older outdir, up to 0.3.5] [folder for screenshots]
// Opens small windows. The profiles are thrown away.
import {exe} from './browser.mjs';
import {sleep} from './cdp.mjs';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const [build = 'Baseline', older = 'Released', shots] = process.argv.slice(2);
const OLD = 'https://chrome.google.com/webstore?hl=en', STORE = 'https://quickweb.zetalon.com/store/', OWN = 'https://example.com/';
const DEFAULTS = ['YouTube https://www.youtube.com/', 'Amazon https://www.amazon.com/', 'Claude https://claude.ai/', 'GitHub https://github.com/', 'Wikipedia https://www.wikipedia.org/'];
let failed = 0; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); failed += !ok; };

// The shortcuts on the start page, as "title address". `more` gets a function that opens another page and looks in it.
const shortcuts = async (which, dir, shot, more) => {
  rmSync(join(dir, 'DevToolsActivePort'), {force: true});
  const proc = spawn(exe(which), [`--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--lang=en-US', '--disable-component-update', '--window-size=1000,760', '--window-position=40,40', 'chrome://newtab'], {stdio: 'ignore'});
  const ended = new Promise(r => proc.once('exit', r));
  try {
    let port; for (let i = 0; i < 80 && !port; i++) { await sleep(250); try { port = readFileSync(join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} }
    await sleep(4000);  // also for what is read from the history
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'), ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; });
    let n = 0; const wait = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); wait.get(m.id)?.(m.result); };
    const send = (method, params = {}) => new Promise(r => { wait.set(++n, r); ws.send(JSON.stringify({id: n, method, params})); });
    const look = async () => (await send('Runtime.evaluate', {returnByValue: true, expression: `(() => { const list = [], walk = root => { for (const e of root.querySelectorAll('*')) { if (e.localName === 'a' && e.closest('.tile')) list.push((e.closest('.tile')?.title ?? '') + ' ' + e.href); if (e.shadowRoot) walk(e.shadowRoot); } }; walk(document); return {ready: !!document.querySelector('ntp-app')?.shadowRoot, list, where: location.href + ' ' + document.readyState}; })()`})).result.value;
    let found = await look(); for (let i = 0; i < 64 && !found.ready; i++) { await sleep(250); found = await look(); if (found.ready) { await sleep(2000); found = await look(); } }
    if (!found.ready) throw new Error(`the start page did not load: ${found.where}`);
    if (shots && shot) writeFileSync(join(shots, shot), (await send('Page.captureScreenshot')).data, 'base64');
    if (more) await more(async (address, js, name) => {
      await send('Page.navigate', {url: address}); await sleep(2500);
      const value = (await send('Runtime.evaluate', {returnByValue: true, awaitPromise: true, expression: `(async () => { const all = (root = document) => [...root.querySelectorAll('*')].flatMap(e => e.shadowRoot ? [e, ...all(e.shadowRoot)] : [e]), sleep = ms => new Promise(r => setTimeout(r, ms)); ${js} })()`})).result.value;
      if (shots) writeFileSync(join(shots, name), (await send('Page.captureScreenshot')).data, 'base64'); return value;
    });
    send('Browser.close'); await Promise.race([ended, sleep(10000)]);
    return found.list;
  } finally { proc.kill(); }
};
const profile = async (name, prepare, test) => {
  const dir = mkdtempSync(join(tmpdir(), 'qwstart-'));
  try {
    if (prepare) {
      const before = await shortcuts(older, dir); check(`${name}: the older QuickWeb shows Google's store`, before.some(s => s.endsWith(OLD)), before.join(', '));
      const file = join(dir, 'Default', 'Preferences'), prefs = JSON.parse(readFileSync(file, 'utf8')); prepare(prefs); writeFileSync(file, JSON.stringify(prefs));
    }
    await test(dir);
  } catch (e) { check(name, false, e.message); } finally { try { rmSync(dir, {recursive: true, force: true, maxRetries: 10, retryDelay: 300}); } catch { console.log(`could not remove ${dir}`); } }
};
const saved = links => prefs => { prefs.custom_links = {...prefs.custom_links, initialized: true, list: links.map(([url, title, isMostVisited]) => ({url, title, isMostVisited}))}; };
const google = list => list.some(s => s.includes('chrome.google.com')), store = list => list.filter(s => s === `Extension Store ${STORE}`).length;

if (!existsSync(exe(older))) throw new Error(`no older QuickWeb in ${older}`);
await Promise.all([
  profile('other pages', null, dir => shortcuts(build, dir, null, async look => {
    const links = await look('chrome://extensions/', `return all().filter(e => e.localName === 'a' && /^http/.test(e.href)).map(e => e.textContent.trim() + ' ' + e.href)`, 'extensions.png');
    check('extensions page: both links go to our store', links.length === 2 && links.every(l => l === `Extension Store ${STORE}`), links.join(', '));
    const themes = await look('chrome://customize-chrome-side-panel.top-chrome/', `all().find(e => e.id === 'editThemeButton')?.click(); await sleep(2000); const found = all(); return {open: found.some(e => e.id === 'classicChromeTile'), google: found.some(e => e.id === 'chromeWebStoreTile')}`, 'customize.png');
    check("customize panel: no themes from Google's store", themes.open && !themes.google, JSON.stringify(themes));
  })),
  profile('new profile', null, async dir => {
    for (const time of ['first', 'second']) { const l = await shortcuts(build, dir, 'new.png'); check(`new profile: QuickWeb's store and the default shortcuts at the ${time} start`, l.join() === [`Extension Store ${STORE}`, ...DEFAULTS].join(), l.join(', ')); }
  }),
  profile('older profile', () => {}, async dir => { const l = await shortcuts(build, dir, 'older.png'); check("older profile: QuickWeb's store instead of Google's, and nothing else new", l.join() === `Extension Store ${STORE}`, l.join(', ')); }),
  profile('removed', prefs => { prefs.ntp = {...prefs.ntp, most_visited_blacklist: {[createHash('md5').update(OLD).digest('hex')]: null}}; }, async dir => {
    for (const time of ['first', 'second']) { const l = await shortcuts(build, dir); check(`removed: no store at the ${time} start`, !store(l) && !google(l), l.join(', ')); }
  }),
  profile('saved', saved([[OWN, 'Mine', false], [OLD, 'Web Store', true]]), async dir => { const l = await shortcuts(build, dir, 'saved.png'); check("saved: QuickWeb's store, next to the user's own shortcut", store(l) === 1 && !google(l) && l.includes(`Mine ${OWN}`), l.join(', ')); }),
  profile('own', saved([[OLD, 'My store', false]]), async dir => { const l = await shortcuts(build, dir); check("own: a shortcut that the user made to Google's store stays", l.includes(`My store ${OLD}`), l.join(', ')); }),
]);
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
