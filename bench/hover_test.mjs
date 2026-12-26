// Tests that an inactive tab loads when the mouse rests on it, and no other tab does. Usage: node hover_test.mjs [outdir]
// Opens a small window for a few seconds. It places the window under the mouse, so leave that alone meanwhile.
import {browser, sleep} from './cdp.mjs';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
const build = process.argv[2] ?? 'Baseline';
let failed = 0; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); failed += !ok; };
let hits = []; const srv = createServer((q, r) => { hits.push(q.url); r.setHeader('content-type', 'text/html'); r.setHeader('cache-control', 'no-store'); r.end(`<title>page${q.url.slice(1)}</title>`); }); await new Promise(r => srv.listen(0, '127.0.0.1', r));
try {
  await browser(build, {state: {performance_tuning: {active_tab_limit: 1}}, flags: ['--window-size=900,500', '--window-position=60,60', '--force-renderer-accessibility']}, async ({ev, pid}) => {
    for (const n of [1, 2, 3]) { await ev(`await chrome.tabs.create({url:'http://127.0.0.1:${srv.address().port}/${n}'})`); await sleep(600); }
    const state = async () => Object.fromEntries(await ev(`return (await chrome.tabs.query({})).map(t=>[t.title,t.discarded])`));
    for (let i = 0; i < 40 && !(await state()).page2; i++) await sleep(250); hits = []; // the tab limit makes them inactive
    const hover = (tab, secs) => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'hover.ps1', '-BrowserPid', String(pid), '-Tab', tab, '-Seconds', String(secs)], {encoding: 'utf8'}).trim();
    let s = await state(); check('two tabs are inactive', s.page1 && s.page2 && !s.page3, JSON.stringify(s));
    const h = hover('page1', 1.5); await sleep(800); s = await state();
    check('the tab under the mouse loaded', !s.page1 && hits.includes('/1'), `${h} ${JSON.stringify(s)}`); check('the other one did not', s.page2 && !hits.includes('/2'));
    check('the current tab did not change', await ev(`return (await chrome.tabs.query({active:true}))[0].title`) === 'page3');
  });
} catch (e) { check('no errors', false, e.message); }
srv.close(); srv.closeAllConnections(); console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
