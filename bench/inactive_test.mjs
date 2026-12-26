// Tests that a tab made inactive from its menu stays inactive while the mouse rests on it, until it is opened, and that
// a tab the tab limit made inactive still loads. Usage: node inactive_test.mjs [outdir]
// Opens a small window for a few seconds. It places the window under the mouse, so leave that alone meanwhile.
import {browser, sleep} from './cdp.mjs';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
const build = process.argv[2] ?? 'Baseline';
let failed = 0; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); failed += !ok; };
const srv = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<title>page${q.url.slice(1)}</title>`); }); await new Promise(r => srv.listen(0, '127.0.0.1', r));
const ps = (file, ...args) => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, ...args.map(String)], {encoding: 'utf8'}).trim();
const run = (limit, fn) => browser(build, {state: {performance_tuning: {active_tab_limit: limit}}, flags: ['--window-size=900,500', '--window-position=60,60', '--force-renderer-accessibility']}, async ({ev, pid}) => {
  for (const n of [1, 2, 3]) { await ev(`await chrome.tabs.create({url:'http://127.0.0.1:${srv.address().port}/${n}'})`); await sleep(700); }
  await fn({ev, pid, off: async n => (await ev(`return (await chrome.tabs.query({})).find(t=>t.title==='page${n}').discarded`)),
    hover: n => ps('hover.ps1', '-BrowserPid', pid, '-Tab', `page${n}`, '-Seconds', 2)});
});
try {
  await run(0, async ({ev, pid, off, hover}) => {
    ps('menu.ps1', '-BrowserPid', pid, '-TabName', 'page1', '-Click', 'Make tab inactive'); await sleep(800);
    check('the menu made it inactive', await off(1));
    hover(1); await sleep(800); check('it stays inactive under the mouse', await off(1));
    hover(2); hover(1); await sleep(800); check('also when the mouse comes back', await off(1));
    await ev(`const t=(await chrome.tabs.query({})).find(t=>t.title==='page1');await chrome.tabs.update(t.id,{active:true})`); await sleep(1000);
    check('it loads when it is opened', !await off(1));
  });
  await run(2, async ({off, hover}) => {
    for (let i = 0; i < 40 && !await off(1); i++) await sleep(250);
    check('the tab limit made one inactive', await off(1));
    hover(1); await sleep(800); check('that one loads under the mouse', !await off(1));
  });
} catch (e) { check('no errors', false, e.message); }
srv.close(); srv.closeAllConnections(); console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
