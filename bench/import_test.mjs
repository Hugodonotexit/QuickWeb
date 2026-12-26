// Tests importing from Google Chrome and Opera, "launch when Windows starts" and quickweb:// addresses.
// Usage: node import_test.mjs [outdir]
// Uses made-up profiles in a throwaway Windows user folder, never the real ones.
import {exe} from './browser.mjs';
import {spawn, execFile, execFileSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {deflateSync, crc32} from 'node:zlib';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const EXE = exe(process.argv[2] ?? 'Baseline');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${ok ? '' : info}`); failed += !ok; };
const home = mkdtempSync(join(tmpdir(), 'qwimp-')), local = join(home, 'AppData', 'Local'), roaming = join(home, 'AppData', 'Roaming');
const env = {...process.env, USERPROFILE: home, LOCALAPPDATA: local, APPDATA: roaming};
mkdirSync(join(home, 'AppData', 'LocalLow'), {recursive: true}); mkdirSync(join(home, 'Desktop')); mkdirSync(join(home, 'Documents')); mkdirSync(join(home, 'Downloads'));

const chromeTime = ms => (BigInt(Math.round(ms)) + 11644473600000n) * 1000n, now = Date.now(), hour = 3600e3;
const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(data.length); c.writeUInt32BE(crc32(b)); return Buffer.concat([l, b, c]); };
const png = (() => { const h = Buffer.alloc(13); h.writeUInt32BE(16, 0); h.writeUInt32BE(16, 4); h[8] = 8; h[9] = 2;
  const rows = Buffer.concat(Array.from({length: 16}, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(48, 200)])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]); })();
const url = (name, u) => ({type: 'url', name, url: u, date_added: String(chromeTime(now - 48 * hour))}), folder = (name, ...children) => ({type: 'folder', name, children});
function profile(dir, {history, bookmarks, account}) {
  mkdirSync(dir, {recursive: true});
  const save = (f, roots) => writeFileSync(join(dir, f), JSON.stringify({version: 1, checksum: '', roots}));
  if (bookmarks) save('Bookmarks', bookmarks);
  if (account) save('AccountBookmarks', account);
  if (!history) return;
  let db = new DatabaseSync(join(dir, 'History'));
  db.exec('CREATE TABLE urls(id INTEGER PRIMARY KEY AUTOINCREMENT,url LONGVARCHAR,title LONGVARCHAR,visit_count INTEGER DEFAULT 0 NOT NULL,typed_count INTEGER DEFAULT 0 NOT NULL,last_visit_time INTEGER NOT NULL,hidden INTEGER DEFAULT 0 NOT NULL)');
  const add = db.prepare('INSERT INTO urls(url,title,visit_count,typed_count,last_visit_time,hidden) VALUES(?,?,?,?,?,?)');
  for (const [u, title, hidden = 0] of history) add.run(u, title, 7, 2, chromeTime(now - hour), hidden);
  db.close();
  db = new DatabaseSync(join(dir, 'Favicons'));
  db.exec(`CREATE TABLE favicons(id INTEGER PRIMARY KEY,url LONGVARCHAR NOT NULL,icon_type INTEGER DEFAULT 1);
    CREATE TABLE favicon_bitmaps(id INTEGER PRIMARY KEY,icon_id INTEGER NOT NULL,last_updated INTEGER DEFAULT 0,image_data BLOB,width INTEGER DEFAULT 0,height INTEGER DEFAULT 0);
    CREATE TABLE icon_mapping(id INTEGER PRIMARY KEY,page_url LONGVARCHAR NOT NULL,icon_id INTEGER)`);
  db.prepare('INSERT INTO favicons VALUES(1,?,1)').run('https://icons.test/f.png');
  db.prepare('INSERT INTO favicon_bitmaps VALUES(1,1,0,?,16,16)').run(png);
  db.prepare('INSERT INTO icon_mapping VALUES(1,?,1)').run(history[0][0]);
  db.close();
}
const chrome = join(local, 'Google', 'Chrome', 'User Data'), opera = join(roaming, 'Opera Software', 'Opera Stable');
profile(join(chrome, 'Default'), {history: [['https://chrome-history.test/a', 'Chrome page'], ['https://hidden.test/', 'Hidden', 1], ['chrome://settings/', 'Settings']],
  bookmarks: {bookmark_bar: folder('Bookmarks bar', url('Bar one', 'https://bar1.test/'), folder('Work', url('Deep é漢', 'https://deep.test/'), folder('Empty'))), other: folder('Other bookmarks', url('Other one', 'https://other.test/')), synced: folder('Mobile bookmarks')},
  account: {bookmark_bar: folder('Bookmarks bar', url('Account one', 'https://account.test/')), other: folder('Other bookmarks'), synced: folder('Mobile bookmarks')}});
profile(join(chrome, 'Profile 1'), {history: [['https://second.test/', 'Second profile']]});
writeFileSync(join(chrome, 'Local State'), JSON.stringify({profile: {info_cache: {Default: {name: 'Home'}, 'Profile 1': {name: 'School'}, '..\\..\\Evil': {name: 'Evil'}, Gone: {name: 'Gone'}}}}));
profile(join(opera, 'Default'), {history: [['https://opera-history.test/', 'Opera page']],
  bookmarks: {bookmark_bar: folder('Bookmarks bar', url('Opera bar', 'https://operabar.test/')), other: folder('Other'), synced: folder('Mobile'),
    custom_root: {speedDial: folder('Speed Dial', folder('Group', url('Dial', 'https://dial.test/'), url('Internal', 'opera://startpage/'))), trash: folder('Trash', url('Deleted', 'https://trash.test/')), userRoot: folder('My folders', url('Mine', 'https://mine.test/'))}}});
writeFileSync(join(opera, 'Local State'), JSON.stringify({profile: {info_cache: {Default: {name: 'Your Opera'}}}}));

const ext = join(home, 'ext'); mkdirSync(ext);
writeFileSync(join(ext, 'manifest.json'), JSON.stringify({manifest_version: 3, name: 'Import test', version: '1', permissions: ['bookmarks', 'history'], background: {service_worker: 'sw.js'}})); writeFileSync(join(ext, 'sw.js'), '');
const find = `const find=(r,q)=>{const x=r.querySelector(q);if(x)return x;for(const e of r.querySelectorAll('*'))if(e.shadowRoot){const y=find(e.shadowRoot,q);if(y)return y}return null};const dlg=find(document,'settings-import-data-dialog');const root=dlg&&dlg.shadowRoot;const sel=root&&root.querySelector('select');`;

async function browser(fn) {
  const dir = mkdtempSync(join(home, 'profile-'));
  const proc = spawn(EXE, ['--headless=new', `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--lang=en-US', '--disable-component-update', `--load-extension=${ext}`, 'about:blank'], {stdio: 'ignore', env});
  const pf = join(dir, 'DevToolsActivePort'); let lines;
  for (let i = 0; i < 200; i++) { await sleep(100); if (existsSync(pf)) { lines = readFileSync(pf, 'utf8').trim().split('\n'); if (lines.length === 2) break; } }
  const ws = new WebSocket(`ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.j(new Error(m.error.message)) : p.r(m.result); } };
  const send = (method, params = {}, sessionId) => new Promise((r, j) => { const i = ++id; pend.set(i, {r, j}); ws.send(JSON.stringify({id: i, method, params, sessionId})); });
  const attach = async targetId => { const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
    return async js => { const r = await send('Runtime.evaluate', {expression: `(async()=>{${js}})()`, awaitPromise: true, returnByValue: true}, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; }; };
  try {
    let sw; for (let i = 0; i < 50 && !sw; i++) { sw = (await send('Target.getTargets')).targetInfos.find(t => t.type === 'service_worker' && t.url.endsWith('/sw.js')); if (!sw) await sleep(200); }
    const page = await attach((await send('Target.createTarget', {url: 'chrome://settings/importData'})).targetId);
    await fn({ev: await attach(sw.targetId), page});
  } finally { const gone = new Promise(r => proc.once('exit', r)); send('Browser.close').catch(() => {}); await Promise.race([gone, sleep(8000)]); }
  return dir;
}
const options = async page => { let o; for (let i = 0; i < 60 && !o?.length; i++) { await sleep(200); o = await page(`${find} return sel?[...sel.options].map(o=>o.text.trim()):[]`); } return o; };
async function importFrom(page, name) {
  await page(`${find} sel.selectedIndex=[...sel.options].findIndex(o=>o.text.trim()==='${name}');sel.dispatchEvent(new Event('change'));`); await sleep(300);
  await page(`${find} root.querySelector('#import').click()`);
  for (let i = 0; i < 100; i++) { await sleep(200); const s = await page(`${find} return dlg.importStatus_`); if (s === 'succeeded' || s === 'failed') return s; }
  return 'timed out';
}
const flat = `const flat=(n,p='')=>n.flatMap(x=>x.url?[p+x.title+'='+x.url]:x.children?.length?flat(x.children,p+(x.title||'')+'>'):[p+(x.title||'')+'>(empty)']);`;
async function state(ev) { await sleep(500); return ev(`${flat} return {b:flat(await chrome.bookmarks.getTree()),h:(await chrome.history.search({text:'',maxResults:100,startTime:0})).map(x=>x.url+'|'+x.title+'|'+x.visitCount+'|'+x.typedCount)}`); }
const icons = dir => { const db = new DatabaseSync(join(dir, 'Default', 'Favicons'), {readOnly: true}); const r = db.prepare('SELECT m.page_url p,length(b.image_data) n FROM icon_mapping m JOIN favicon_bitmaps b ON b.icon_id=m.icon_id').all(); db.close(); return r.filter(x => x.n > 0).map(x => x.p); };

async function fromChrome() {
  const lock = new DatabaseSync(join(chrome, 'Default', 'History')); lock.exec('BEGIN EXCLUSIVE'); // as if Chrome is running
  let s;
  const dir = await browser(async ({page, ev}) => {
    const o = await options(page);
    check('the list has both Chrome profiles and Opera', ['Google Chrome - Home', 'Google Chrome - School', 'Opera'].every(n => o.includes(n)) && !o.some(n => /Evil|Gone|GX/.test(n)), JSON.stringify(o));
    const r = await importFrom(page, 'Google Chrome - Home'); check('importing from Chrome while it is running succeeds', r === 'succeeded', r);
    s = await state(ev);
  });
  lock.exec('ROLLBACK'); lock.close();
  const b = s.b.join('\n'), h = s.h.join('\n');
  check('bookmarks bar, folders and account bookmarks are there', />[^>]*bar>Bar one=https:\/\/bar1\.test\/$/mi.test(b) && />Work>Deep é漢=/.test(b) && /Work>Empty>\(empty\)/.test(b) && /Account one=/.test(b), b);
  check('other bookmarks are in their own folder', /\(Google Chrome\)>Other bookmarks>Other one=/.test(b), b);
  check('history has the page with its title and counts', h === 'https://chrome-history.test/a|Chrome page|7|2', h);
  check('the icon of the page is there', icons(dir).includes('https://chrome-history.test/a'), JSON.stringify(icons(dir)));
}
async function fromOpera() {
  let s; await browser(async ({page, ev}) => { await options(page); const r = await importFrom(page, 'Opera'); check('importing from Opera succeeds', r === 'succeeded', r); s = await state(ev); });
  const b = s.b.join('\n');
  check('bookmarks and Speed Dial are there, without the bin and Opera\'s own pages', /Opera bar=/.test(b) && />Speed Dial>Group>Dial=/.test(b) && />Mine=/.test(b) && !/Deleted|Internal/.test(b), b);
  check('history is there', s.h.join().startsWith('https://opera-history.test/|Opera page|'), s.h.join());
}
async function firstRun() { // the question at the first start, in a window
  const dir = join(home, 'first-run'), book = () => { try { return readFileSync(join(dir, 'Default', 'Bookmarks'), 'utf8'); } catch { return ''; } };
  const proc = spawn(EXE, [`--user-data-dir=${dir}`, '--lang=en-US', '--force-renderer-accessibility', '--window-size=1000,700', 'about:blank'], {stdio: 'ignore', env});
  const click = name => new Promise(r => execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'uia.ps1', '-BrowserPid', proc.pid, '-Click', name], (e, out) => r(out.trim())));
  try {
    const q = await click('^Import$'); check('the first start asks to import from another browser', /CLICKED Import/.test(q) && /ComboBox \[Import from\] Opera/.test(q), q);
    const done = await click('^(OK|Done)$'); check('it says when it is done', /Import finished[^]*CLICKED/.test(done), done);
    for (let i = 0; i < 40 && !/operabar\.test/.test(book()); i++) await sleep(250);
    check('the bookmarks were imported', /operabar\.test/.test(book()), book());
  } finally { execFile('taskkill', ['/PID', String(proc.pid), '/T', '/F'], () => {}); await sleep(1000); }
}
async function startup() { // the setting only exists for the normal profile folder, which is in the throwaway user folder here
  const KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
  const entries = () => { const o = execFileSync('reg', ['query', KEY], {encoding: 'utf8'}); return o.split(/\r?\n/).filter(l => /QuickWebAutoLaunch/.test(l)).map(l => l.trim()); };
  const uia = (pid, ...a) => new Promise(r => execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'uia.ps1', '-BrowserPid', pid, ...a], (e, out) => r(out.trim())));
  // On the command line, settings pages are refused, so an extension opens the page.
  const opener = join(home, 'opener'); mkdirSync(opener);
  writeFileSync(join(opener, 'manifest.json'), JSON.stringify({manifest_version: 3, name: 'Opener', version: '1', background: {service_worker: 'sw.js'}}));
  writeFileSync(join(opener, 'sw.js'), "chrome.runtime.onInstalled.addListener(() => chrome.tabs.create({url: 'quickweb://settings/onStartup'}));");
  const before = entries(), added = () => entries().filter(e => !before.includes(e));
  const proc = spawn(EXE, ['--no-first-run', '--lang=en-US', '--force-renderer-accessibility', '--window-size=1100,800', `--load-extension=${opener}`, 'about:blank'], {stdio: 'ignore', env});
  const until = async f => { for (let i = 0; i < 40 && !f(); i++) await sleep(250); return f(); };
  try {
    const on = await uia(proc.pid, '-Toggle', 'when Windows starts');
    check('quickweb://settings opens and is shown that way', /ADDRESS quickweb:\/\/settings\/onStartup/.test(on), on);
    check('"launch when Windows starts" is off at first', /BEFORE Off\s+AFTER On/.test(on), on);
    check('turning it on registers QuickWeb', await until(() => added().length === 1) && /quickweb\.exe"? --startup-foreground-launch$/.test(added()[0]), added().join());
    const off = await uia(proc.pid, '-Toggle', 'when Windows starts');
    check('turning it off removes it', /BEFORE On\s+AFTER Off/.test(off) && await until(() => !added().length), off + added().join());
  } finally {
    execFile('taskkill', ['/PID', String(proc.pid), '/T', '/F'], () => {}); await sleep(1000);
    for (const e of added()) execFileSync('reg', ['delete', KEY, '/v', e.split(/\s{2,}/)[0], '/f']);
  }
}
for (const r of await Promise.allSettled([fromChrome(), fromOpera(), startup(), firstRun()])) if (r.status === 'rejected') { console.log('ERROR', r.reason?.stack ?? r.reason); failed++; }
await sleep(500); try { rmSync(home, {recursive: true, force: true, maxRetries: 8, retryDelay: 400}); } catch {}
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
