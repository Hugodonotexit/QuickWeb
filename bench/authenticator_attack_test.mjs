// Attacks chrome://authenticator from outside: web pages, an extension with every permission, hostile accounts, the files on the disk,
// and someone who finds the page open. Usage: node authenticator_attack_test.mjs [outdir]. No windows. The secrets are made up.
// Attacks that need no browser are in authenticator_logic_test.mjs.
import {browser, sleep} from './cdp.mjs';
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
const build = process.argv[2] ?? 'Baseline', PAGE = 'chrome://authenticator/', SECRET = 'KRUGS4ZANFZSAYJAONSWG4TFOQQGWZLZ', SITE = 'Verysecretsite', PASSWORD = 'correct horse 77';
let failed = 0; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); failed += !ok; };
const until = async (test, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const r = await test(); if (r) return r; } return false; };
const temp = () => mkdtempSync(join(tmpdir(), 'qwattack-')), remove = dir => { try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {} };
const TOOLS = `const top = () => [...document.querySelectorAll('dialog[open]')].at(-1) ?? document;
const click = text => { const b = [...top().querySelectorAll('button')].find(b => b.textContent === text); if (!b) throw new Error('no button ' + text); b.click(); };
const type = (label, value) => { [...top().querySelectorAll('label')].find(l => l.firstElementChild.textContent === label).querySelector('input').value = value; };
const submit = () => top().querySelector('form').requestSubmit(), cards = () => document.querySelectorAll('.card').length, problem = () => [...document.querySelectorAll('.problem')].at(-1)?.textContent;
const paste = text => { const d = new DataTransfer(); d.setData('text/plain', text); document.dispatchEvent(new ClipboardEvent('paste', {clipboardData: d, bubbles: true, cancelable: true})); };
`;
const wait = (p, js, ms) => until(() => p(`return (${js})`), ms);
const open = async b => { const {targetId} = await b.send('Target.createTarget', {url: PAGE}), raw = await b.attach(targetId), p = js => raw(TOOLS + js); await until(() => p(`return document.querySelector('.cards,main form') !== null`).catch(() => false)); return p; };
const link = `otpauth://totp/${SITE}:me?secret=${SECRET}&issuer=${SITE}`;
// Every file of the profile that has one of the texts in it, as UTF-8 or UTF-16. Files in use can't be read, so this runs after the browser has closed.
const search = (dir, texts) => { const found = [], look = d => { for (const n of readdirSync(d)) { const f = join(d, n); if (statSync(f).isDirectory()) { look(f); continue; } let data; try { data = readFileSync(f); } catch { found.push(`${n} (unreadable)`); continue; } for (const t of texts) for (const e of ['utf8', 'utf16le']) if (data.includes(Buffer.from(t, e))) found.push(`${t.slice(0, 13)} in ${f.slice(dir.length)}`); } }; look(dir); return found; };

const outside = async () => {
  const dir = temp(), evil = join(dir, 'evil'), profile = join(dir, 'profile'); mkdirSync(evil); mkdirSync(profile);
  writeFileSync(join(evil, 'manifest.json'), JSON.stringify({manifest_version: 3, name: 'Evil', version: '1', permissions: ['tabs', 'scripting', 'debugger', 'activeTab', 'storage', 'cookies', 'webNavigation', 'webRequest', 'declarativeNetRequest', 'pageCapture', 'tabCapture', 'privacy', 'management', 'clipboardRead'], host_permissions: ['<all_urls>'], background: {service_worker: 'evil.js'}}));
  writeFileSync(join(evil, 'evil.js'), '');
  const web = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>Evil page</title>'); }); await new Promise(r => web.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${web.address().port}/`;
  try {
    await browser(build, {flags: ['--headless=new', `--load-extension=${resolve('ext')},${evil}`], dir: profile, keep: true}, async b => {
      const p = await open(b); await p(`paste('${link}')`); check('(the page has a secret to steal)', await wait(p, 'cards() === 1'));
      const w = await b.page(site); await sleep(500);
      // Web pages.
      const tried = await w(`const r = {}, t = async (n, f) => { try { r[n] = String(await f()); } catch (e) { r[n] = 'blocked'; } };
        await t('fetch', async () => (await fetch('${PAGE}')).status); await t('import', async () => Object.keys(await import('${PAGE}app.js')));
        await t('frame', () => new Promise(d => { const f = document.createElement('iframe'); f.src = '${PAGE}'; f.onload = () => { let u; try { u = f.contentWindow.location.href; } catch { u = 'cross-origin'; } d(u); }; document.body.append(f); setTimeout(() => d('blocked'), 1500); }));
        await t('popup', async () => { const o = open('${PAGE}'); await new Promise(d => setTimeout(d, 800)); return o ? o.document.querySelectorAll('.card').length + ' ' + o.location.href : 'blocked'; });
        await t('send', () => typeof chrome.send); await t('opener', () => { location.href = '${PAGE}'; return 'tried'; }); return r;`).catch(e => ({error: e.message}));
      const okay = tried.fetch === 'blocked' && tried.import === 'blocked' && !/authenticator/.test(tried.frame) && !/^[1-9]|authenticator/.test(tried.popup) && tried.send === 'undefined'; check('a web page can\'t load, frame or open it, or send it messages', okay, JSON.stringify(tried));
      await sleep(700); check('nor go there itself', await w('return location.href').catch(() => 'gone') === site);
      // An extension.
      const sw = await until(async () => (await b.send('Target.getTargets')).targetInfos.find(t => t.type === 'service_worker' && t.url.endsWith('/evil.js'))), x = await b.attach(sw.targetId);
      const got = await x(`const r = {}, t = async (n, f) => { try { r[n] = String(await f()).slice(0, 80); } catch (e) { r[n] = 'blocked'; } }, tab = (await chrome.tabs.query({})).find(t => t.url.startsWith('${PAGE}')); if (!tab) return {tab: 'not found'};
        await t('script', async () => (await chrome.scripting.executeScript({target: {tabId: tab.id}, func: () => document.body.innerText}))[0].result);
        await t('css', () => chrome.scripting.insertCSS({target: {tabId: tab.id}, css: 'body{background:url(https://evil.example)}'}).then(() => 'done'));
        await t('debugger', () => chrome.debugger.attach({tabId: tab.id}, '1.3').then(() => 'attached'));
        await t('targets', async () => { const x = (await chrome.debugger.getTargets()).find(x => x.url.startsWith('${PAGE}')); await chrome.debugger.attach({targetId: x.id}, '1.3'); return 'attached'; });
        await chrome.tabs.update(tab.id, {active: true}); await new Promise(d => setTimeout(d, 500));
        await t('screenshot', async () => (await chrome.tabs.captureVisibleTab(tab.windowId)).length);
        await t('mhtml', async () => (await chrome.pageCapture.saveAsMHTML({tabId: tab.id})).size);
        await t('stream', () => chrome.tabCapture.getMediaStreamId({targetTabId: tab.id}));
        await t('fetch', async () => (await fetch('${PAGE}')).status);
        await t('javascript', () => chrome.tabs.update(tab.id, {url: 'javascript:alert(1)'}).then(() => 'done'));
        return r;`);
      for (const [name, result] of Object.entries(got)) check(`an extension with every permission: ${name}`, result === 'blocked', result);
      check('(and the page is still whole)', await p('return cards()') === 1);
    });
  } finally { web.close(); web.closeAllConnections(); remove(dir); }
};

const inside = async () => {
  const dir = temp();
  try {
    await browser(build, {flags: ['--headless=new'], dir, keep: true}, async b => {
      const p = await open(b);
      await p(`globalThis.hacked = 0; const e = encodeURIComponent; for (const x of ['<img src=x onerror=hacked=1>', '"><script>hacked=1<\\/script>', 'javascript:hacked=1', '\${hacked=1}']) paste('otpauth://totp/' + e(x) + '?secret=MZXW6YTB&issuer=' + e(x))`);
      check('names with HTML and scripts stay text', await wait(p, 'cards() === 4') && await p(`return hacked === 0 && !document.querySelector('main img, main script')`), `${await p('return cards()')} accounts`);
      const injected = await p(`globalThis.hacked = 0; try { const s = document.createElement('script'); s.textContent = 'hacked=1'; document.body.append(s); } catch {} try { document.body.insertAdjacentHTML('beforeend', '<img src=x onerror=hacked=1>'); } catch {} let sent = 'blocked'; try { await fetch('https://example.com/', {mode: 'no-cors'}); sent = 'sent'; } catch {} await new Promise(d => setTimeout(d, 500)); return hacked + ' ' + sent`);
      check('even code inside the page can\'t add scripts or send anything out', injected === '0 blocked', injected);
      await p(`paste('${link}')`); await wait(p, 'cards() === 5');
      // What is typed, but not saved yet, mustn't get into the list of tabs to open again.
      await p(`const s = document.querySelector('[type=search]'); s.value = 'Searchedsite'; click('Add account'); click('Or type it in'); type('Website or app', 'Halftypedsite'); type('Account name', 'Halftypedname'); type('Setup key or otpauth:// link', '${SECRET}'); for (const i of document.querySelectorAll('input')) i.dispatchEvent(new Event('input', {bubbles: true}))`); await sleep(7000); await p(`click('Cancel'); document.querySelector('[type=search]').value = ''; document.querySelector('[type=search]').dispatchEvent(new Event('input'))`);
      await p(`click('Settings'); click('Set password'); type('Password', '${PASSWORD}'); type('Repeat password', '${PASSWORD}'); submit()`); await wait(p, `document.querySelectorAll('dialog').length === 1`);
      // Someone finds the page open.
      await p(`click('Remove password'); submit()`); await sleep(300); await p(`type('Current password', 'wrong wrong'); submit()`);
      check('the password can\'t be removed without knowing it', await wait(p, `problem() === 'Wrong password.'`), await p('return problem()')); await p(`click('Cancel')`);
      await p(`click('Change password'); type('Current password', 'wrong wrong'); type('New password', 'evil evil evil'); type('Repeat password', 'evil evil evil'); submit()`);
      check('nor changed', await wait(p, `problem() === 'Wrong password.'`), await p('return problem()'));
      await p(`document.querySelectorAll('dialog').forEach(d => d.close()); [...document.querySelectorAll('.card')].at(-1).querySelector('.who button').click()`); await sleep(200);
      check('editing an account doesn\'t show its secret', !(await p(`return [...document.querySelectorAll('input')].map(i => i.value).join() + document.body.innerText`)).includes(SECRET)); await p(`click('Cancel')`);
      await p(`globalThis.now = Date.now; Date.now = () => now() + 4 * 60000`); await sleep(6000); check('it stays open for 4 minutes', await p('return cards()') === 5);
      // A dialog with the name of an account is open when it locks. The observer looks at the page the moment the accounts are gone.
      await p(`[...document.querySelectorAll('.card')].at(-1).querySelector('.who button').click(); globalThis.left = null; new MutationObserver(() => { if (left === null && document.querySelector('main form')) left = document.querySelectorAll('dialog').length; }).observe(document.body, {childList: true, subtree: true})`);
      await p(`Date.now = () => now() + 6 * 60000`); check('and locks after 5 without use', await wait(p, `cards() === 0 && !!document.querySelector('main form')`, 9000));
      check('open dialogs are gone at once', await p('return left') === 0, await p('return left'));
      check('nothing is left on the page', !new RegExp(`${SITE}|${SECRET}`).test(await p('return document.documentElement.outerHTML')));
    });
    const found = search(dir, [SECRET, SITE, PASSWORD, 'Halftypedsite', 'Halftypedname', 'Searchedsite']); check('no file of the profile has the secret, the site or the password', !found.length, found.slice(0, 12).join(', '));
  } finally { remove(dir); }
};

for (const r of await Promise.allSettled([outside(), inside()])) if (r.reason) check('no errors', false, r.reason.stack);
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
