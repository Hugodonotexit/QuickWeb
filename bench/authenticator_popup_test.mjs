// Tests the authenticator in the menu of extensions, and its small popup. Usage: node authenticator_popup_test.mjs [outdir]
// Shows no windows, and has its own clipboard. The accounts are made up.
import {sleep} from './cdp.mjs';
import {exe} from './browser.mjs';
import {crashes, desk, ownStation, until} from './desk.mjs';
import {spawn} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
ownStation();
const build = process.argv[2] ?? 'Baseline', TAB = 'chrome://authenticator/', POPUP = TAB + '#popup';
let failed = 0; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${ok ? '' : JSON.stringify(info)}`); failed += !ok; };
// No extensions here, unlike with browser() of cdp.mjs, because the menu once was hidden without any.
const start = async (flags, fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'qwpop-')), proc = spawn(exe(build), [`--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--lang=en-US', '--disable-component-update', '--window-size=1000,800', '--window-position=20,20', ...flags, 'about:blank'], {stdio: 'ignore'});
  let ws, d;
  try {
    const lines = await until(() => { try { const l = readFileSync(join(dir, 'DevToolsActivePort'), 'utf8').trim().split('\n'); return l.length === 2 && l; } catch {} }, 20000);
    ws = new WebSocket(`ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`); await new Promise(r => ws.onopen = r);
    let id = 0; const pend = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); pend.delete(m.id); };
    const send = (method, params = {}, sessionId) => new Promise((r, j) => { pend.set(++id, m => m.error ? j(new Error(m.error.message)) : r(m.result)); ws.send(JSON.stringify({id, method, params, sessionId})); });
    const targets = async url => (await send('Target.getTargets')).targetInfos.filter(t => t.url === url);
    const attach = async url => { const t = await until(async () => (await targets(url))[0]); if (!t) throw new Error('no ' + url); const {sessionId} = await send('Target.attachToTarget', {targetId: t.targetId, flatten: true}); const js = async code => { const r = await send('Runtime.evaluate', {expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true, userGesture: true}, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; }; return Object.assign(js, {id: t.targetId, sessionId}); };
    d = desk(proc.pid); await until(async () => (await d.list()).some(l => l.startsWith('Button|Extensions')), 15000);
    // Presses buttons as people do, so that the page may write to the clipboard.
    const click = async (js, selector) => { const {x, y} = await js(`const r = document.querySelector('${selector}').getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}`); for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', {type, x, y, button: 'left', clickCount: 1}, js.sessionId); };
    await fn({d, send, targets, attach, click, proc, open: async () => { await d.press('Button', '^Extensions'); return await d.tryPress('Button|MenuItem', '^Authenticator$') && until(async () => (await d.run('windows')).some(t => /^Authenticator$/.test(t))); }, shown: async () => (await d.run('windows')).some(t => /^Authenticator$/.test(t))});
  } finally { d?.end(); const gone = new Promise(r => proc.once('exit', r)); if (ws) ws.send(JSON.stringify({id: 1e9, method: 'Browser.close'})); else proc.kill(); const clean = await Promise.race([gone, sleep(8000)]); check('it closes without a crash', clean === 0, clean ?? 'still open'); proc.kill(); await sleep(300); check('no crash reports', !crashes(dir).length, crashes(dir)); try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {} }
};
const button = text => `[...document.querySelectorAll('button')].find(b => b.textContent === '${text}')`;

const main = () => start(['--use-fake-device-for-media-stream'], async t => {
  const {d} = t;
  check('the puzzle button is there without extensions', (await d.list()).some(l => l.startsWith('Button|Extensions')), await d.list());
  check('its menu opens the popup', await t.open(), await d.list());
  let p = await t.attach(POPUP); await until(() => p(`return !!document.querySelector('.middle h2')`));
  check('the menu is gone', !(await d.list()).some(l => l.includes('Manage extensions')));
  check('an empty one offers to add an account', await p(`return !!${button('Add account')}`), await p('return document.body.innerText'));
  await p(`${button('Add account')}.click(); ${button('Or type it in')}.click()`); check('right there', await until(() => p(`return !!document.querySelector('dialog[open] input[required]')`)));
  await d.run('key', '^Authenticator$', 27); check('where Esc only closes the dialog', await until(() => p(`return !document.querySelector('dialog')`)) && await t.shown());
  await p(`${button('Add account')}.click(); ${button('Or type it in')}.click(); const i = document.querySelectorAll('dialog[open] input'); i[0].value = 'Typed'; i[2].value = 'gezd gnbv gy3t qojq'; document.querySelector('dialog[open] form').requestSubmit()`); check('a key that is typed in', await until(() => p(`return document.querySelector('.issuer')?.textContent === 'Typed' && !document.querySelector('dialog')`)), await p('return document.body.innerText'));
  // The camera is a pretend one.
  await p(`${button('Add key')}.click(); ${button('Use camera')}.click()`); check('the camera works there', await until(() => p(`return document.querySelector('video')?.videoWidth > 0`)), await p('return document.body.innerText')); await p(`${button('Close')}.click()`);
  await until(() => p(`return !document.querySelector('dialog')`)); await p(`${button('Add key')}.click()`); await t.click(p, 'dialog[open] .main'); check('a dialog to choose a picture opens', await until(async () => (await d.run('dialogs')).length > 0, 10000), await d.run('windows'));
  await sleep(500); check('and leaves the popup open', await t.shown()); await d.run('closedialogs'); check('also when it is gone', await until(async () => !(await d.run('dialogs')).length) && (await sleep(500), await t.shown()), await d.run('windows'));
  await p(`${button('Open in a tab')}.click()`); const page = await t.attach(TAB); check('"Open in a tab"', !!page); check('which closes the popup', await until(async () => !await t.shown()));
  await until(() => page(`return document.querySelectorAll('.card').length === 1`)); await page(`${button('Remove')}.click(); document.querySelector('dialog form').requestSubmit()`); await until(() => page(`return !!document.querySelector('.middle h2')`));
  const add = s => page(`const d = new DataTransfer(); d.setData('text/plain', '${s}'); document.dispatchEvent(new ClipboardEvent('paste', {clipboardData: d, bubbles: true, cancelable: true}))`);
  await add('otpauth://totp/GitHub:me@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub'); await until(() => page(`return document.querySelectorAll('.card').length === 1`)); await add('otpauth://totp/Steam:you@example.com?secret=GEZDGNBVGY3TQOJQ&issuer=Shop'); await until(() => page(`return document.querySelectorAll('.card').length === 2`));

  // Right after the new tab, the button does nothing here.
  await sleep(1000); check('it opens beside the tab', await t.open()); p = await t.attach(POPUP); check('the popup shows the accounts', await until(() => p(`return document.querySelectorAll('.card').length === 2`)));
  check('and only what is needed for codes', await p(`return [...document.querySelectorAll('button')].filter(b => b.checkVisibility()).map(b => b.className === 'code' || /^[0-9 ]+$/.test(b.textContent) ? 'code' : b.textContent).join()`) === 'Add key,Open in a tab,,code,,code', await p(`return [...document.querySelectorAll('button')].filter(b => b.checkVisibility()).map(b => b.textContent).join()`));
  await d.run('copytext', 'before'); const code = await p(`return document.querySelector('.code').textContent.replace(/ /g, '')`); await t.click(p, '.code'); check('a click copies the code', await until(async () => (await d.run('pasted'))[0] === code), [code, await d.run('pasted')]);
  check('and leaves the popup open', await t.shown(), [await d.run('windows'), await d.list()]);
  await p(`const s = document.querySelector('[type=search]'); s.value = 'shop'; s.dispatchEvent(new Event('input'))`); check('the search', await p(`return document.querySelectorAll('.card').length`) === 1);
  const width = await p('return [innerWidth, document.documentElement.scrollWidth, document.documentElement.scrollHeight]'); check('nothing sticks out to the side', width[1] <= width[0], width);
  await d.run('key', '^Authenticator$', 27); check('Esc first clears the search', await until(() => p(`return document.querySelectorAll('.card').length === 2`)) && await t.shown());
  await d.run('key', '^Authenticator$', 27);
  check('Esc closes it', await until(async () => !await t.shown(), 2000));
  check('and ends its page', await until(async () => !(await t.targets(POPUP)).length, 3000), await t.targets(POPUP)); await t.open(); p = await t.attach(POPUP); check('it opens again with everything', await until(() => p(`return document.querySelectorAll('.card').length + document.querySelector('[type=search]').value === '2'`)));
  await p(`document.querySelectorAll('.move')[1].focus(); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowUp', bubbles: true, cancelable: true}))`); check('the order can be changed, and the tab follows', await until(() => page(`return [...document.querySelectorAll('.issuer')].map(e => e.textContent).join() === 'Shop,GitHub'`)), await page(`return [...document.querySelectorAll('.issuer')].map(e => e.textContent).join()`));
  await p(`${button('Open in a tab')}.click()`); check('"Open in a tab" goes to the tab that is open', await until(async () => !await t.shown()) && (await t.targets(TAB)).length === 1, await t.targets(TAB));

  // With a password.
  await page(`${button('Settings')}.click(); ${button('Set password')}.click(); const top = [...document.querySelectorAll('dialog[open]')].at(-1); top.querySelectorAll('input').forEach(i => i.value = 'correct horse'); top.querySelector('form').requestSubmit()`);
  await until(() => page(`return !document.querySelector('dialog form input[type=password]')`), 10000); await sleep(1000); await t.open(); p = await t.attach(POPUP); await until(() => p(`return !!${button('Unlock')}`));
  check('it asks for the password, and nothing else', await p(`return [...document.querySelectorAll('button')].filter(b => b.checkVisibility()).map(b => b.textContent).join()`) === 'Unlock', await p('return document.body.innerText'));
  await p(`document.querySelector('input[type=password]').value = 'correct horse'; document.querySelector('main form').requestSubmit()`); check('and opens with it', await until(() => p(`return document.querySelectorAll('.card').length === 2`)));
  check('in the order from before', await p(`return [...document.querySelectorAll('.issuer')].map(e => e.textContent).join()`) === 'Shop,GitHub');
  check('without Lock now', await p(`return !${button('Lock now')}`)); await d.run('key', '^Authenticator$', 27); await until(async () => !await t.shown() && !(await t.targets(POPUP)).length);
  await sleep(1000); await t.open(); p = await t.attach(POPUP); check('closing it locks it', await until(() => p(`return !!${button('Unlock')} && !document.querySelector('.card')`)));

  // The main menu. The popup is still open, and closing the browser with it must not crash.
  await t.send('Target.createTarget', {url: 'about:blank'});
  const menu = async name => { await d.press('Button|MenuItem', '^(Customize and control )?QuickWeb$'); await d.tryPress('MenuItem', name); await sleep(700); const l = (await d.list()).filter(l => l.startsWith('MenuItem')).map(l => l.split('|')[1]); await d.press('Button|MenuItem', '^(Customize and control )?QuickWeb$').catch(() => {}); await sleep(400); return l; };
  // First, because a menu that was open can still be in the list.
  const others = await menu('^Passwords and autofill'); check('it isn\'t under Passwords and autofill', others.some(i => /password manager/i.test(i)) && !others.some(i => /^Authenticator/.test(i)), others);
  const items = await menu('^Extensions'); check('but under Extensions in the main menu', items.some(i => /^Authenticator/.test(i)), items);
  await t.open(); check('open while the browser closes', await t.shown());
});

const incognito = () => start(['--incognito'], async t => { check('it opens from an incognito window', await t.open(), await t.d.list()); const p = await t.attach(POPUP); check('and works there', await until(() => p(`return !!document.querySelector('.middle h2')`))); });

for (const f of [main, incognito]) try { await f(); } catch (e) { check('no errors', false, e.stack); }
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
