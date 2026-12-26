// Tests tab islands: tabs opened from a page's links are grouped, and the group goes away by itself. Usage: node islands_test.mjs [outdir]
import {browser, sleep} from './cdp.mjs';
import {createServer} from 'node:http';
import {mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const build = process.argv[2] ?? 'Baseline';
let failed = 0; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); failed += !ok; };
const srv = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<title>${q.url}</title><body style="margin:0"><a href="${q.url}1" style="position:absolute;left:0;top:0;width:200px;height:100px">link</a><a href="${q.url}2" target=_blank style="position:absolute;left:0;top:100px;width:200px;height:100px">new tab</a>`); });
await new Promise(r => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
const run = async (name, off, fn) => { const dir = mkdtempSync(join(tmpdir(), 'qwisl-'));
  if (off) { mkdirSync(join(dir, 'Default')); writeFileSync(join(dir, 'Default', 'Preferences'), JSON.stringify({tab_islands: {enabled: false}})); }
  try { await browser(build, {flags: ['--headless=new'], dir, keep: true}, async b => {
    const {ev, send} = b;
    b.tabs = async () => (await ev(`return (await chrome.tabs.query({})).map(t=>[t.title,t.groupId,t.id])`)).filter(t => t[0].startsWith('/'));
    b.group = async t => (await b.tabs()).find(x => x[0] === t)?.[1];
    b.open = async u => { const {targetId} = await send('Target.createTarget', {url: base + u}); const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true}); await sleep(700);
      return async (y, ctrl) => { for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', {type, x: 50, y, button: 'left', clickCount: 1, modifiers: ctrl ? 2 : 0}, sessionId); await sleep(900); }; };
    b.close = async t => { await ev(`await chrome.tabs.remove(${(await b.tabs()).find(x => x[0] === t)[2]})`); await sleep(700); };
    await fn(b); });
  } catch (e) { check(`${name}: no errors`, false, e.message); }
  const prefs = JSON.parse(readFileSync(join(dir, 'Default', 'Preferences'), 'utf8'));
  try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {} return prefs; };
const on = run('on', false, async b => {
  const {ev, tabs, group, open, close} = b, reopen = async () => { await ev(`await chrome.sessions.restore()`); await sleep(1200); };
  const click = await open('/a'), other = await open('/b');
  check('tabs opened by hand are not grouped', (await tabs()).every(t => t[1] === -1), JSON.stringify(await tabs()));
  await ev(`await chrome.tabs.update(${(await tabs()).find(t => t[0] === '/a')[2]},{active:true})`);
  await click(50, true); const g = await group('/a');
  check('a link opened with Ctrl joins its page', g > -1 && await group('/a1') === g, JSON.stringify(await tabs()));
  await ev(`await chrome.tabs.update(${(await tabs()).find(t => t[0] === '/a')[2]},{active:true})`);
  await click(150, false); check('so does a link that opens a new tab', await group('/a2') === g, JSON.stringify(await tabs()));
  check('other tabs stay out', await group('/b') === -1);
  await ev(`await chrome.tabs.update(${(await tabs()).find(t => t[0] === '/b')[2]},{active:true})`);
  await ev(`await chrome.tabGroups.update(${g},{collapsed:true})`); await sleep(300); check('it folds up', await ev(`return (await chrome.tabGroups.get(${g})).collapsed`));
  await ev(`await chrome.tabGroups.update(${g},{collapsed:false})`);
  await close('/a1'); check('it stays while two tabs are left', await group('/a') === g);
  await close('/a2'); check('and goes away with only one', await group('/a') === -1, JSON.stringify(await tabs()));
  await reopen(); check('reopening one closed tab makes no group', (await tabs()).length === 3 && (await tabs()).every(t => t[1] === -1), JSON.stringify(await tabs()));
  await other(50, true); const n = await group('/b'); check('another page gets its own group', n > -1 && n !== g);
  await ev(`await chrome.tabGroups.update(${n},{title:'Trip'})`); await close('/b1'); check('a named group stays with one tab', await group('/b') === n);
});
const off = run('off', true, async ({open, tabs, group}) => { const click = await open('/c'); await click(50, true); check('nothing is grouped when turned off', (await tabs()).length === 2 && await group('/c') === -1, JSON.stringify(await tabs())); });
await Promise.all([on, off]);
srv.close(); srv.closeAllConnections(); console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
