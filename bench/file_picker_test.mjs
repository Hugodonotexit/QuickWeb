// Tests the panel with recent files that comes up when a page asks for a file. Usage: node file_picker_test.mjs [outdir]
// Shows no windows, and has its own clipboard and download folder.
import {browser, sleep} from './cdp.mjs';
import {crashes, desk, ownStation, until} from './desk.mjs';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
if (process.env.ONLY !== 'wheel') ownStation();
const build = process.argv[2] ?? 'Baseline';
let failed = 0; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${ok ? '' : JSON.stringify(info)}`); failed += !ok; };
const temp = mkdtempSync(join(tmpdir(), 'qwpick-')), PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const page = `<title>Up</title><style>input{display:block;height:40px;width:300px}</style><input type=file id=one><input type=file id=many multiple><input type=file id=pictures accept="image/*"><input type=file id=odd accept=".zzz"><input type=file id=folder webkitdirectory>
<script>window.log = []; for (const i of document.querySelectorAll('input')) { i.onchange = async () => log.push([...i.files].map(f => f.name + ':' + f.size).join()); i.oncancel = () => log.push('cancel'); } window.bytes = async id => [...new Uint8Array(await document.getElementById(id).files[0].arrayBuffer()).slice(0, 4)] + '';</script>`;
const web = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(page); }); await new Promise(r => web.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${web.address().port}/`;

// A browser whose downloads are the given files, from old to new.
const withFiles = async (names, prefs, fn) => {
  const dir = mkdtempSync(join(temp, 'p-')), folder = join(dir, 'files'); mkdirSync(join(dir, 'Default'), {recursive: true}); mkdirSync(folder);
  for (const n of names) { writeFileSync(join(folder, n), /png$/.test(n) ? PNG : 'x'.repeat(n.length)); await sleep(30); }
  writeFileSync(join(dir, 'Default', 'Preferences'), JSON.stringify({download: {default_directory: folder}, ...prefs}));
  await browser(build, {dir, keep: true, flags: ['--no-default-browser-check', '--window-size=1100,800', '--window-position=20,20']}, async b => {
    const d = desk(b.pid), {targetId} = await b.send('Target.createTarget', {url}), js = await b.attach(targetId), {sessionId} = await b.send('Target.attachToTarget', {targetId, flatten: true});
    await until(() => js('return document.readyState === "complete" && !!window.bytes'));
    const ask = async id => { const {x, y} = await js(`log.length = 0; const r = document.getElementById('${id}').getBoundingClientRect(); return {x: r.x + 40, y: r.y + 15}`); for (const type of ['mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', {type, x, y, button: 'left', clickCount: 1}, sessionId); };
    const END = /^Button\|(Open File Explorer|Select \d+ files?)\|/;
    // The files of the panel, and its last button.
    const panel = async () => { const l = await d.list(), at = l.findIndex(e => END.test(e)); if (at < 0) return null; const from = l.findIndex(e => /^Text\|(Clipboard|Downloads)\|/.test(e)); return {all: l.slice(from, at + 1).filter(e => !e.startsWith('Pane')).map(e => e.replace(/\|$/, '')), files: l.slice(from, at).filter(e => /^(Button|CheckBox)/.test(e)).map(e => e.split('|')[1]), end: l[at].split('|')[1]}; };
    const open = async id => { await ask(id); return until(panel); }, gone = () => until(async () => !await panel()), log = () => until(() => js('return log.length && log.join(";")'), 5000), ready = () => sleep(700);
    try { await fn({b, d, js, ask, open, panel, gone, log, ready, folder, targetId}); } finally { await d.run('closedialogs').catch(() => {}); d.end(); }
  });
  check('no crash reports', !crashes(dir).length, crashes(dir));
};
const dialog = d => until(async () => (await d.run('dialogs')).length > 0, 10000);

const choosing = () => withFiles(['old.txt', 'middle.png', 'half.crdownload', 'new.pdf'], {}, async t => {
  const {d, js} = t;
  let p = await t.open('one');
  check('the newest download comes first, without unfinished ones', p?.files + '' === 'new.pdf,middle.png,old.txt', p); check('File Explorer comes last', p?.end === 'Open File Explorer', p);
  await d.press('Button', '^new.pdf$').catch(() => {});
  await t.ready(); if (!await t.panel()) { console.log('NOTE  the early click came too late to be ignored'); p = await t.open('one'); await t.ready(); }
  await d.press('Button', '^middle.png$'); check('a click uploads the file', await t.log() === `middle.png:${PNG.length}`, await js('return log')); check('and closes the panel', await t.gone());

  p = await t.open('many'); check('several files get check boxes', p?.all.filter(e => e.startsWith('CheckBox')).length === 3 && p.all.every(e => !e.endsWith('|On')), p);
  await t.ready(); await d.press('CheckBox', '^old.txt$'); await d.press('CheckBox', '^new.pdf$');
  p = await until(async () => { const p = await t.panel(); return p?.end === 'Select 2 files' && p; }); check('the last one counts them', !!p && p.all.filter(e => e.endsWith('|On')).length === 2, await t.panel());
  await d.press('CheckBox', '^old.txt$'); check('a second click takes one back', !!await until(async () => (await t.panel())?.end === 'Select 1 file'));
  await d.press('CheckBox', '^old.txt$'); await until(async () => (await t.panel())?.end === 'Select 2 files'); await d.press('Button', '^Select 2 files$');
  check('and uploads them', await t.log() === 'new.pdf:7,old.txt:7', await js('return log')); await t.gone();

  p = await t.open('pictures'); check('only files of the kind the page wants', p?.files + '' === 'middle.png', p);
  await t.ready(); await d.run('key', 'Choose a file to upload', 27); check('Esc closes it', await t.gone()); check('and tells the page', await t.log() === 'cancel', await js('return log'));

  await t.open('one'); await t.ready(); await d.press('Button', '^Open File Explorer$'); check('the last one opens File Explorer', await dialog(d)); check('and the panel is gone', await t.gone());
  await d.run('closedialogs'); check('cancelling that tells the page', await t.log() === 'cancel', await js('return log'));
  await t.ask('odd'); check('no fitting files: File Explorer comes right away', await dialog(d) && !await t.panel()); await d.run('closedialogs'); await t.log();
  await t.ask('folder'); check('so it does for folders', await dialog(d) && !await t.panel()); await d.run('closedialogs'); await t.log();

  let away = 0; for (let i = 0; i < 6; i++) { if (!await t.open('one')) break; await js(`setTimeout(() => location.href = '${url}?${i}', 50)`); away += !!await t.gone() && !!await until(() => js(`return location.search === "?${i}" && !!window.bytes`).catch(() => false)); } check('it closes when the page goes away', away === 6, away);
  await t.open('one'); const {targetId} = await t.b.send('Target.createTarget', {url: 'about:blank'}); check('and when the tab does', await until(async () => !await t.panel(), 3000)); await t.b.send('Target.closeTarget', {targetId}); await sleep(300);
  p = await t.open('one'); check('it opens again after that', p?.files.length === 3, p); await t.b.send('Target.closeTarget', {targetId: t.targetId}); check('closing the tab closes it', await t.gone());
});

const clipboard = () => withFiles(['a.txt', 'b.png'], {}, async t => {
  const {d, js} = t;
  await d.run('copypicture'); let p = await t.open('one');
  check('a copied picture comes first', p?.all.slice(0, 3) + '' === 'Text|Clipboard,Button|Copied picture,Text|Downloads' && p.files + '' === 'Copied picture,b.png,a.txt', p);
  await t.ready(); await d.press('Button', '^Copied picture$'); const got = await t.log(); check('and is uploaded as a PNG file', /^image\.png:\d+$/.test(got) && await js('return bytes("one")') === '137,80,78,71', got);
  p = await t.open('many'); await t.ready(); await d.press('CheckBox', '^Copied picture$'); await d.press('CheckBox', '^a.txt$'); await until(async () => (await t.panel())?.end === 'Select 2 files'); await d.press('Button', '^Select 2'); const both = await t.log(); check('also with others', /^image\.png:\d+,a\.txt:5$/.test(both), both);
  await d.run('copypicture', 'ExcludeClipboardContentFromMonitorProcessing'); p = await t.open('one'); check('unless its program keeps it private', p?.files + '' === 'b.png,a.txt', p); await d.run('key', 'Choose a file', 27); await t.gone();
  const file = join(t.folder, 'b.png'); await d.run('copyfile', file); p = await t.open('one'); check('a copied picture file comes first, and once', p?.files + '' === 'b.png,a.txt' && p.all[0] === 'Text|Clipboard', p); await d.run('key', 'Choose a file', 27); await t.gone();
  await d.run('copyfile', join(t.folder, 'a.txt')); p = await t.open('one'); check('other copied files don\'t', p?.all[0] === 'Text|Downloads', p); await d.run('key', 'Choose a file', 27); await t.gone();
  await d.run('copytext', 'hello'); p = await t.open('one'); check('nor does text', p?.all[0] === 'Text|Downloads', p); await d.run('key', 'Choose a file', 27); await t.gone();
});

const many = () => withFiles(Array.from({length: 40}, (_, i) => `f${String(i).padStart(2, '0')}.txt`), {}, async t => {
  await t.d.run('copytext', 'x'); const p = await t.open('one'); check('with many files, the newest 24', p?.files.length === 24 && p.files[0] === 'f39.txt' && p.files[23] === 'f16.txt', p);
  await t.ready(); await t.d.run('reach', 'Button', '^f16.txt$'); check('also those further right, by scrolling', await t.log() === 'f16.txt:7', await t.d.list());
  await t.open('one'); await t.ready(); for (let i = 0; i < 20; i++) await t.d.run('key', 'Choose a file', 39); await sleep(300); await t.d.run('key', 'Choose a file', 32); check('and with the arrow keys', await t.log() === 'f19.txt:7', await t.js('return log')); await t.gone();
  check('open while the browser closes', !!await t.open('one'));
});

const off = () => withFiles(['a.txt'], {quickweb_file_picker: {enabled: false}}, async t => { await t.ask('one'); check('turned off, File Explorer comes right away', await dialog(t.d) && !await t.panel()); });

// Needs a screen, or a hidden desktop: ONLY=wheel node file_picker_test.mjs <build>
const wheel = () => withFiles(Array.from({length: 40}, (_, i) => `f${String(i).padStart(2, '0')}.txt`), {}, async t => {
  await t.open('one'); await t.ready(); const left = async () => +(await t.d.run('left', '^f38.txt$'))[0], at = [await left()];
  for (const by of [-120, -120, 120]) { await t.d.run('wheel', '^f36.txt$', by); await sleep(500); at.push(await left()); }
  check('the mouse wheel scrolls, both ways', at[1] < at[0] && at[2] < at[1] && at[3] === at[1], at);
});

// They share the clipboard and the list of dialogs, so one after the other.
const run = async f => { try { await f(); } catch (e) { check('no errors', false, e.stack); } };
for (const f of [clipboard, choosing, off, many, wheel].filter(f => process.env.ONLY ? f.name === process.env.ONLY : f !== wheel)) await run(f);
web.close(); web.closeAllConnections(); try { rmSync(temp, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
