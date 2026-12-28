// Tests chrome://authenticator in the browser. Usage: node authenticator_test.mjs [outdir] [folder for screenshots]
// The code that needs no browser is tested by authenticator_logic_test.mjs. No windows, except for the last part, which opens a small one
// to right-click a page. The accounts are made up. Backups go to a file only, never into the real folders of OneDrive and the others.
import {browser, sleep} from './cdp.mjs';
import {exe} from './browser.mjs';
import {execFile, spawn} from 'node:child_process';
import {createHmac} from 'node:crypto';
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const build = process.argv[2] ?? 'Baseline', PAGE = 'chrome://authenticator/', HEADLESS = ['--headless=new', '--window-size=1100,800'];
let failed = 0; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); failed += !ok; };
const until = async (test, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const r = await test(); if (r) return r; } return false; };
const temp = () => mkdtempSync(join(tmpdir(), 'qwauth-')), remove = dir => { try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {} };
const totp = (key, digits = 6, algorithm = 'sha1') => { const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000))); const h = createHmac(algorithm, key).update(m).digest(); return String((h.readUInt32BE(h.at(-1) & 15) & 0x7fffffff) % 10 ** digits).padStart(digits, '0'); };

// Pictures of QR codes: an otpauth link, and the two halves of an export as Google Authenticator makes it.
const QR_ONE = 'iVBORw0KGgoAAAANSUhEUgAAALQAAAC0AQAAAAAVtjufAAABfklEQVR42u2XMY4kMQwDy4vJqR/M/581P6BfUBf04nDBhgIuWScNKyAEtkjRR34694ufz299vX7OmTlz5hzu5Zwzq/hRbuBTh/dEF/t/ASfkM3LwdjjZ563JHMPQXf5fz2cuzgFP9v+7peUgB4tdxD9yIP9KF9I1/aKq1RQtee6L+CmEaoXUkFX8SikG2wa62z8xtU2opLrbf7ChUpHYTX5ecLmDHO90PKeb+kWREpq0YrPMf5HQh6ACWeTnC8iVvBlz807KLj9RUiiNlWZ3foBSY6Mx2/o1oSZpK5Hl+W/QpKlg2273X4xSlQaW/UFbQ7FpzTZ+8kjsEUDi7vz7odd3Og7Cnd39xQl8AHJzHDqr+ytgngFqk8R1/8cW2+9Vtu3/FU2UJLv+9gAjwQjCNj+qIC2RuKqv7/xML0zvyCSz7c9BsQKRTX6+8zN3OiDnnjDdzre8mw850ndnPz87Y7jF09nfj7Fpa5NkNf/8zc+fcN+FAdjzn/P7vv6v9T+GT3ymAH49lAAAAABJRU5ErkJggg==';
const QR_PHONE_1 = 'iVBORw0KGgoAAAANSUhEUgAAANQAAADUAQAAAADMpTC1AAACAElEQVR42u2YQaoeMQyDvzy6/3KDuf+x5gbKCdRF/keh0KWhhWYxiwTG2JFkxav8aZ0v/rz+n/01Z2utvdZm7X3YrM1ea+2xeLboQV7Wu3tObIfy+wEsOT0L3XjI3RqtdXiEc3Jcmz1+t/scejb7id/hxupZdlfPkex3UdhlCC+rLPB3aQEzpS9t8+blhRB479ZMfrQGiKkgUqjYDMULTQyhhRhAOhbPqm2qbSmkHcyvbVMC0ERpGY0XaCmxUYK2g/eXSGxbqUSaQbwIYLnIbEp0KL8vANOwm607x13OlJ7RJvfrxQ5S08F61iYITVsqbTqIT2hqVEMsqIN8p9JQWq3k5j0VT9DmEh4/Ojp3f7HoR9kgWgb5oGxDOZ/OHjZnz/FBqzG1GIwd4zu9St1gwYiCg/wjtpKqCknNIP9ibW5moaSdw8vt6bXXs2hIYwb5AGJK2jRVIoP6UrxN10j5lHWwnmqwUq0hHc3vozFpKCZpmlG8iMSm1wg661/8oASudMfEUX+mkaQlSa+ZmfTX9/dXP6vaTva/aKu3/9n7WJr115T6ETY62B9+vf9Oz8PpCs9tgmdwPsGJQFh9gJwzNw9hbfC827PMeR/OonN+V5RcAtL4jdlMzkMkhg2+7eLp4DykQc5hh24e6H7XXD3v8znVBEl6XxJTfPg/b/2Hz34CdEwfIKVdclYAAAAASUVORK5CYII=';
const QR_PHONE_2 = 'iVBORw0KGgoAAAANSUhEUgAAANQAAADUAQAAAADMpTC1AAACB0lEQVR42u2Yu40eMQyEPx6cDzvY/svaDoYVjAP+lxi4kIANeJMFpGAgzkMUK/z0zRc/f//3/pq9qmpgurqnpovepSM8JXTX82ZATcZKDs9ezfvqpcQzvL1Lp7UWr2RAluk7/n7trxncAC1Gd3gkShSwrRDHnyVf4FUo0J/RAvIcnS9JDFIUQfS9dqSX7m4M1NREPTQ9d/zFciwnkMhK4iv+SL4dgWDFYoPO6onsCNtyqWamcQ794EhJrOCAInDO6qk4YCyc+KPXQzyLCCsgZEUSd3qJndWLbSOM4ku8EG1N45WscqfPAc90E1QoBtM+vI/6wSbVIOjpZ6bv8iXERFIcs/I55A+DZH0iZqWjQz+gsBoN3gQ9O98XvNDiKUyrKTdNH94PKEjxJtkm2mGeWSBHNpDPXX+oF8WJiWPFy14u80zCyV4SiRTDIZ5DQDLEVjaz7/hDW0TFStDH/Yd4bP/gxLY3Zg7Ph6VgyWCiGJ3yp23RiO0gf1R753cFe32I0RJ62A9uAYOdWJZ8qM9ECBw5jqJw579fMK0M0EO7NIN5fNl/CnsbieUPdOi/JNt/on0bWSF39SxQqIxoKD/QKp3OJ6bVAhPg/TSGh/OJx8N4CsQwBX06L3jbDcIziM/o4HAe8rgFTGO9COYQL+YlZhamgeAz/wGSs28jiELO3iv1f976T+/9BqsVCdhAT3j4AAAAAElFTkSuQmCC';

// Runs in the page before each step.
const TOOLS = `const top = () => [...document.querySelectorAll('dialog[open]')].at(-1) ?? document;
const button = (text, root = top()) => [...root.querySelectorAll('button')].find(b => b.textContent === text);
const click = (text, root) => { const b = button(text, root); if (!b) throw new Error('no button ' + text); b.click(); };
const fields = () => [...top().querySelectorAll('label')], type = (label, value) => { const f = fields().find(l => l.firstElementChild.textContent === label); if (!f) throw new Error('no field ' + label); f.querySelector('input,select').value = value; };
const submit = () => top().querySelector('form').requestSubmit();
const names = () => [...document.querySelectorAll('.card')].map(c => c.querySelector('.issuer').textContent + '/' + c.querySelector('.name').textContent).join();
const codeOf = name => [...document.querySelectorAll('.card')].find(c => c.querySelector('.issuer').textContent === name)?.querySelector('.code').textContent.replace(' ', '');
const toast = () => document.querySelector('.toast').textContent;
const paste = data => document.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true, cancelable: true}));
const pasteText = text => { const d = new DataTransfer(); d.setData('text/plain', text); paste(d); };
const png = b => new File([Uint8Array.from(atob(b), c => c.charCodeAt(0))], 'code.png', {type: 'image/png'});
`;
const withTools = page => js => page(TOOLS + js);
const wait = (p, js, ms) => until(() => p(`return (${js})`), ms);
const shooter = (send, id) => async name => { if (!process.argv[3]) return; const {sessionId} = await send('Target.attachToTarget', {targetId: id, flatten: true}); writeFileSync(join(process.argv[3], name), (await send('Page.captureScreenshot', {}, sessionId)).data, 'base64'); };
const open = async b => { const {targetId} = await b.send('Target.createTarget', {url: PAGE}); const p = withTools(await b.attach(targetId)); await until(() => p(`return document.querySelector('.cards,form') !== null`).catch(() => false), 10000); return Object.assign(p, {shot: shooter(b.send, targetId), id: targetId}); };
const preferences = dir => readFileSync(join(dir, 'Default', 'Preferences'), 'utf8');

const accounts = async () => {
  const dir = temp(), files = temp(); let backup;
  try {
    await browser(build, {flags: HEADLESS, dir, keep: true}, async b => {
      await b.send('Browser.setDownloadBehavior', {behavior: 'allow', downloadPath: files});
      const p = await open(b);
      check('the page opens empty', await p(`return document.title + '|' + document.querySelector('.middle h2')?.textContent`) === 'Authenticator|No accounts yet', await p(`return document.body.innerText.slice(0, 200)`));
      await p.shot('empty.png');
      await p(`pasteText('otpauth://totp/GitHub:me@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub')`);
      check('a pasted link adds an account', await wait(p, `names() === 'GitHub/me@example.com'`), await p('return names() + "|" + toast()'));
      const key = Buffer.from('Hello!\xde\xad\xbe\xef', 'latin1');
      check('its code is right', await until(async () => await p(`return codeOf('GitHub')`) === totp(key)), await p(`return codeOf('GitHub')`));
      await p(`const d = new DataTransfer(); d.items.add(png('${QR_ONE}')); document.dispatchEvent(new DragEvent('drop', {dataTransfer: d, bubbles: true, cancelable: true}))`);
      check('a dropped picture of a QR code adds one', await wait(p, `names().includes('Picture/me@example.com')`), await p('return toast()'));
      await p(`const d = new DataTransfer(); d.items.add(png('${QR_ONE}')); paste(d)`);
      check('the same one isn\'t added twice', await wait(p, `toast() === 'Already in your list.'`), await p('return toast()'));
      await p(`const d = new DataTransfer(); d.items.add(png('${QR_PHONE_1}')); paste(d)`);
      check('Google Authenticator\'s export: the first of two codes', await wait(p, `toast().includes('Read 1 of 2')`), await p('return toast()'));
      await p(`const d = new DataTransfer(); d.items.add(png('${QR_PHONE_2}')); paste(d)`);
      check('and the second', await wait(p, `names().includes('Phone A/a@') && names().includes('Phone B/b@')`), await p('return names()'));
      check('with the right codes', await until(async () => await p(`return codeOf('Phone A') + codeOf('Phone B')`) === totp('phone key one') + totp('phone key two')));
      await p(`click('Add account'); click('Or type it in'); type('Website or app', 'Typed'); type('Account name', 'long'); type('Setup key or otpauth:// link', 'gezd gnbv gy3t qojq gezd gnbv gy3t qojq gezd gnbv gy3t qojq geza'); type('Algorithm', 'SHA256'); type('Digits', '8'); submit()`);
      const code = await until(async () => await p(`return codeOf('Typed')`) === totp('1234567890'.repeat(4).slice(0, 32), 8, 'sha256'));
      check('one typed in, with SHA-256 and 8 digits', code, await p(`return codeOf('Typed') + toast() + (document.querySelector('.problem')?.textContent ?? '')`));
      await wait(p, `!document.querySelector('dialog')`);
      await p(`click('Add account'); click('Or type it in'); type('Setup key or otpauth:// link', 'not a key!'); submit()`); 
      check('a wrong key is refused', await wait(p, `document.querySelector('.problem')?.textContent === 'This setup key isn’t valid.'`));
      await p(`click('Cancel')`);
      await p(`pasteText('otpauth://hotp/Counter:x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Counter&counter=0')`);
      const first = await wait(p, `codeOf('Counter') === '755224'`); await p(`click('Next code')`);
      check('codes that change with each use', first && await wait(p, `codeOf('Counter') === '287082'`), await p(`return codeOf('Counter')`));

      const {sessionId} = await b.send('Target.attachToTarget', {targetId: p.id, flatten: true});
      const press = async (key, text) => { await b.send('Input.dispatchKeyEvent', {type: 'keyDown', key, text}, sessionId); await b.send('Input.dispatchKeyEvent', {type: 'keyUp', key}, sessionId); };
      await b.send('Page.bringToFront', {}, sessionId); await p(`document.activeElement.blur(); `); await press('/', '/'); for (const c of 'phone') await press(c, c);
      check('/ jumps to the search', await wait(p, `names() === 'Phone A/a@example.com,Phone B/b@example.com'`), await p(`return names() + '|' + document.querySelector('[type=search]').value`));
      await press('Escape'); check('Esc ends it', await wait(p, `document.querySelectorAll('.card').length === 6`));
      await p.shot('accounts.png');
      await sleep(500);

      const q = await open(b);
      check('a second tab shows the same', await wait(q, `document.querySelectorAll('.card').length === 6`));
      await p(`click('Settings')`); await sleep(300); await p.shot('settings.png');
      check('the settings', await p(`return top().innerText.includes('OneDrive') && top().innerText.includes('Dropbox') && top().innerText.includes('Google Drive') && top().innerText.includes('Sync isn’t on')`));
      await p(`click('Set password'); type('Password', 'short'); type('Repeat password', 'short'); submit()`).catch(e => check('Set password', false, e));
      check('a short password is refused', await wait(p, `[...document.querySelectorAll('.problem')].at(-1)?.textContent === 'Use at least 8 characters.'`));
      await p(`type('Password', 'correct horse'); type('Repeat password', 'correct horse'); submit()`);
      check('a password locks the other tab', await wait(q, `button('Unlock') && !document.querySelector('.card')`, 10000));
      await q.shot('locked.png');
      check('nothing of the accounts is left in it', !/GitHub|Phone|example/.test(await q('return document.documentElement.outerHTML')));
      await q(`document.querySelector('input[type=password]').value = 'wrong horse'; document.querySelector('main form').requestSubmit()`);
      check('a wrong password is refused', await wait(q, `document.querySelector('.problem').textContent === 'Wrong password.'`));
      await q(`document.querySelector('input[type=password]').value = 'correct horse'; document.querySelector('main form').requestSubmit()`);
      check('the right one opens it', await wait(q, `document.querySelectorAll('.card').length === 6`));

      await p(`click('Close')`).catch(() => {}); await sleep(200); await p(`if (!document.querySelector('dialog')) click('Settings'); [...document.querySelectorAll('.place')].find(e => e.firstElementChild.textContent === 'File').querySelector('button').click()`);
      const file = await until(() => readdirSync(files).find(f => /^quickweb-authenticator-.*json$/.test(f)));
      backup = file && readFileSync(join(files, file), 'utf8');
      check('a backup to a file is encrypted', !!backup && !/JBSW|GitHub|example/.test(backup), file);
      await p(`document.querySelectorAll('dialog').forEach(d => d.close()); const c = [...document.querySelectorAll('.card')].find(c => c.querySelector('.issuer').textContent === 'GitHub'); click('Remove', c); submit()`);
      check('an account can be removed', await wait(p, `!names().includes('GitHub')`) && await wait(q, `!names().includes('GitHub')`));
      await q(`const d = new DataTransfer(); d.items.add(new File([${JSON.stringify(backup || '')}], 'b.json', {type: 'application/json'})); paste(d)`);
      check('and comes back from the backup', await wait(q, `names().includes('GitHub')`) && await wait(p, `names().includes('GitHub')`), await q('return toast()'));
      await p(`click('Lock now')`); check('Lock now locks', await wait(p, `button('Unlock') && !document.querySelector('.card')`));
    });
    const saved = preferences(dir);
    check('the profile holds no secrets', saved.includes('quickweb_authenticator') && !/JBSWY3|GitHub|example\.com/.test(JSON.stringify(JSON.parse(saved).quickweb_authenticator)));
    await browser(build, {flags: [...HEADLESS, '--lang=de'], dir, keep: true}, async b => {
      const p = await open(b);
      check('locked after a restart, and in German', await p(`return document.documentElement.lang + '|' + !!button('Entsperren')`) === 'de|true', await p('return document.body.innerText.slice(0, 200)'));
      await p(`document.querySelector('input[type=password]').value = 'correct horse'; document.querySelector('main form').requestSubmit()`);
      check('the accounts are still there', await wait(p, `document.querySelectorAll('.card').length === 6`));
    });
    // Another PC.
    await browser(build, {flags: HEADLESS}, async b => {
      const p = await open(b);
      await p(`const d = new DataTransfer(); d.items.add(new File([${JSON.stringify(backup || '')}], 'b.json', {type: 'application/json'})); paste(d)`);
      check('another PC asks for the password of the backup', await wait(p, `button('Restore')`) && await p(`return !names()`));
      await p(`type('Password', 'wrong horse'); submit()`);
      check('a wrong one restores nothing', await wait(p, `document.querySelector('.problem')?.textContent === 'Wrong password.'`) && await p(`return !names()`));
      await p(`type('Password', 'correct horse'); submit()`);
      check('the right one restores everything', await wait(p, `document.querySelectorAll('.card').length === 6`), await p('return names()'));
    });
  } finally { remove(dir); remove(files); }
};

const plain = async () => {
  const dir = temp();
  try {
    const link = 'otpauth://totp/Plainsite:me@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Plainsite';
    await browser(build, {flags: HEADLESS, dir, keep: true}, async b => { const p = await open(b); await p(`pasteText('${link}')`); await wait(p, `names().includes('Plainsite')`); await sleep(500); });
    const saved = preferences(dir);
    check('without a password, Windows encrypts them', /"quickweb_authenticator":\{"local":"[A-Za-z0-9+/=]{100,}"/.test(saved) && !/JBSWY3|Plainsite/.test(saved), saved.match(/"quickweb_authenticator":.{60}/)?.[0]);
    writeFileSync(join(dir, 'Default', 'Preferences'), saved.replace(/("quickweb_authenticator":\{"local":")[^"]+/, `$1${Buffer.from('v10' + 'x'.repeat(80)).toString('base64')}`));
    await browser(build, {flags: [...HEADLESS, '--lang=ja'], dir, keep: true}, async b => {
      const p = await open(b);
      check('damaged data gives a message, and is not overwritten', await p(`return !document.querySelector('.card') && !!document.querySelector('.middle h1') && document.documentElement.lang`) === 'ja', await p('return document.body.innerText'));
    });
  } finally { remove(dir); }
};

// "Scan QR code for Authenticator" in the menu of a web page.
const scan = async () => {
  const dir = temp(), web = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<title>Set up</title><h1>Scan this</h1><canvas id=c width=400 height=400></canvas><script>const i = new Image; i.onload = () => c.getContext('2d').drawImage(i, 50, 50); i.src = 'data:image/png;base64,${QR_ONE}'</script>`); });
  await new Promise(r => web.listen(0, '127.0.0.1', r));
  const proc = spawn(exe(build), [`--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--lang=en-US', '--disable-component-update', '--window-size=1000,800', '--window-position=40,40', '--enable-logging', `--log-file=${join(dir, 'log.txt')}`, `http://127.0.0.1:${web.address().port}/`], {stdio: 'ignore'});
  let ws;
  try {
    const lines = await until(() => { try { const l = readFileSync(join(dir, 'DevToolsActivePort'), 'utf8').trim().split('\n'); return l.length === 2 && l; } catch {} }, 20000);
    ws = new WebSocket(`ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`); await new Promise(r => ws.onopen = r);
    let id = 0; const pend = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); pend.delete(m.id); };
    const send = (method, params = {}, sessionId) => new Promise(r => { pend.set(++id, m => r(m.result)); ws.send(JSON.stringify({id, method, params, sessionId})); });
    const target = async part => (await send('Target.getTargets')).targetInfos.find(t => t.type === 'page' && t.url.includes(part));
    const {targetId} = await until(() => target('127.0.0.1')), {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true}); await sleep(1500);
    const at = {x: 300, y: 30, button: 'right', clickCount: 1}; 
    let out = ''; await until(async () => { send('Input.dispatchMouseEvent', {type: 'mousePressed', ...at}, sessionId); send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...at}, sessionId); await sleep(700); out = await new Promise(r => execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'menu.ps1', '-BrowserPid', proc.pid, '-Click', 'Scan QR code for Authenticator'], (e, out) => r(out))); return out.includes('CLICKED'); }, 20000);
    check('a web page\'s menu has the item', out.includes('CLICKED'), out.includes('CLICKED') ? '' : out.replace(/\s+/g, ' '));
    const page = await until(() => target('chrome://authenticator'));
    check('it opens the authenticator', !!page);
    const {sessionId: s} = await send('Target.attachToTarget', {targetId: page.targetId, flatten: true});
    const names = async () => (await send('Runtime.evaluate', {expression: `[...document.querySelectorAll('.issuer')].map(e => e.textContent) + '|' + document.querySelector('.toast')?.textContent`}, s)).result.value;
    check('with the account of the code', await until(async () => (await names()).startsWith('Picture|'), 12000), await names() + (readFileSync(join(dir, 'log.txt'), 'utf8').match(/No picture.*/)?.[0] ?? ''));
  } finally {
    const gone = new Promise(r => proc.once('exit', r)); if (ws) ws.send(JSON.stringify({id: 1e9, method: 'Browser.close'})); else proc.kill();
    await Promise.race([gone, sleep(8000)]); await sleep(300); web.close(); web.closeAllConnections(); remove(dir);
  }
};

for (const r of await Promise.allSettled([accounts(), plain(), scan()])) if (r.reason) check('no errors', false, r.reason.stack);
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
