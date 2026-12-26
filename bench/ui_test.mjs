// Tests the tab menu (opens a small window) and the Settings page. Usage: node ui_test.mjs [outdir] [screenshot dir]
// Uses a local web server and a throwaway profile. Never attaches to the tabs themselves,
// because tabs with DevTools attached are protected from being unloaded.
import {exe} from './browser.mjs';
import {spawn, execFile} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
const build = process.argv[2] ?? 'Baseline';
const EXE = exe(build);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const srv = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<title>${q.url}</title><h1>${q.url}</h1>`); });
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
let failed = 0;
let HEADFUL = false;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); failed += !ok; };

async function run(limit, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'qwtabs-'));
  if (limit !== undefined) writeFileSync(join(dir, 'Local State'), JSON.stringify({performance_tuning: {active_tab_limit: limit}}));
  const proc = spawn(EXE, [...(HEADFUL ? ['--window-size=1100,700', '--window-position=40,40'] : ['--headless=new']), `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run',
    '--disable-component-update', `--load-extension=${resolve('ext')}`, 'about:blank'], {stdio: 'ignore'});
  const pf = join(dir, 'DevToolsActivePort'); let lines;
  for (let i = 0; i < 150; i++) { await sleep(100); if (existsSync(pf)) { lines = readFileSync(pf, 'utf8').trim().split('\n'); if (lines.length === 2) break; } }
  const ws = new WebSocket(`ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.j(new Error(m.error.message)) : p.r(m.result); } };
  const send = (method, params = {}, sessionId) => new Promise((r, j) => { const i = ++id; pend.set(i, {r, j}); ws.send(JSON.stringify({id: i, method, params, sessionId})); });
  try {
    let sw; for (let i = 0; i < 50 && !sw; i++) { sw = (await send('Target.getTargets')).targetInfos.find(t => t.type === 'service_worker' && t.url.endsWith('/sw.js')); if (!sw) await sleep(200); }
    if (!sw) throw new Error('test extension did not load');
    const {sessionId} = await send('Target.attachToTarget', {targetId: sw.targetId, flatten: true});
    const ev = async js => { const r = await send('Runtime.evaluate', {expression: `(async()=>{${js}})()`, awaitPromise: true, returnByValue: true}, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
    const open = async (n, from = 0) => { const ids = []; for (let i = 0; i < n; i++) { ids.push(await ev(`return (await chrome.tabs.create({url:'${base}/t${from + i}',active:true})).id`)); await sleep(350); } return ids; };
    const tabs = () => ev(`return (await chrome.tabs.query({})).map(t=>({id:t.id,u:t.title,off:t.discarded,on:t.active}))`);
    await fn({ev, open, tabs, send, pid: proc.pid});
  } finally { const gone = new Promise(r => proc.once('exit', r)); send('Browser.close').catch(() => {}); await Promise.race([gone, sleep(6000)]); await sleep(300); try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {} }
}

const menu = (pid, tab, click) => new Promise(r => execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'menu.ps1', '-BrowserPid', pid, '-TabName', tab, ...(click ? ['-Click', click] : [])], (e, out) => r(out.trim().split(/\r?\n/))));
const has = (m, name) => m.find(l => l.toLowerCase().startsWith(`item ${name.toLowerCase()}|`));
const exact = (m, name) => has(m, name)?.slice(5).split('|')[0];
try {
  await run(undefined, async ({send, ev}) => { // Settings
    const {targetId} = await send('Target.createTarget', {url: 'chrome://settings/performance'});
    const {sessionId: s} = await send('Target.attachToTarget', {targetId, flatten: true});
    const js = async e => (await send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true}, s)).result.value;
    const find = `const find=(r,q)=>{const x=r.querySelector(q);if(x)return x;for(const e of r.querySelectorAll('*')){if(e.shadowRoot){const y=find(e.shadowRoot,q);if(y)return y}}return null};const d=find(document,'#activeTabLimit');const sel=d&&d.shadowRoot.querySelector('select');`;
    let v; for (let i = 0; i < 40 && !v; i++) { await sleep(250); v = await js(`(()=>{${find}return sel&&sel.value?{v:sel.value,o:[...sel.options].filter(o=>!o.hidden).map(o=>o.text.trim())}:null})()`); }
    check('Settings shows the limit, default 5', v?.v === '5', JSON.stringify(v?.o));
    await js(`(()=>{${find}sel.value='3';sel.dispatchEvent(new Event('change'));d.scrollIntoView({block:'center'})})()`); await sleep(500);
    const pref = await js(`new Promise(r=>chrome.settingsPrivate.getPref('performance_tuning.active_tab_limit',p=>r(p.value)))`);
    check('changing it saves the new value', pref === 3, `now ${pref}`);
    if (process.argv[3]) writeFileSync(join(process.argv[3], 'settings.png'), Buffer.from((await send('Page.captureScreenshot', {}, s)).data, 'base64'));
  });
  HEADFUL = true;
  await run(0, async ({ev, open, tabs, pid}) => { // Menu
    await open(3); await sleep(800); const get = async i => (await ev(`const t=(await chrome.tabs.query({})).find(t=>t.title==='/t${i}');return {off:t.discarded,keep:!t.autoDiscardable,on:t.active}`));
    let m = await menu(pid, '/t0'); const keep = exact(m, 'Keep tab always active'), inactive = exact(m, 'Make tab inactive');
    check('menu has both new items', !!keep && !!inactive, m.filter(l => /active/i.test(l)).join(', ') || m.join(', '));
    await menu(pid, '/t0', keep); await sleep(400); check('"Keep tab always active" works', (await get(0)).keep);
    m = await menu(pid, '/t0'); check('the tab says it is always active', /^TAB .*Always active/m.test(m.join('\n')), m[0]); const stop = exact(m, 'Stop keeping tab active'); check('item changes to "Stop keeping"', !!stop);
    await menu(pid, '/t0', stop); await sleep(400); check('"Stop keeping tab active" works', !(await get(0)).keep);
    await menu(pid, '/t1', inactive); await sleep(800); check('"Make tab inactive" works on a background tab', (await get(1)).off);
    m = await menu(pid, '/t1'); check('the tab says it is inactive', /^TAB .*Inactive tab/m.test(m.join('\n')), m[0]); check('it is greyed out once inactive', has(m, inactive)?.endsWith('False'), has(m, inactive));
    await menu(pid, '/t2', inactive); await sleep(800); const a = await get(2); check('works on the current tab, after switching away', a.off && !a.on);
    check('switched to the last used loaded tab', (await get(0)).on);
  });
} catch (e) { console.log('ERROR', e.message); failed++; }
srv.close(); console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
