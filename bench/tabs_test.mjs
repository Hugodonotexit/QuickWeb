// End-to-end test of the active tab limit in the real browser. Usage: node tabs_test.mjs [outdir]
// Uses a local web server and a throwaway profile. Never attaches to the tabs themselves,
// because tabs with DevTools attached are protected from being unloaded.
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
const build = process.argv[2] ?? 'Baseline';
const EXE = `${join(import.meta.dirname, "..")}\\chromium\\src\\out\\${build}\\chrome.exe`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const srv = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<title>${q.url}</title><h1>${q.url}</h1>`); });
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
let failed = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); failed += !ok; };

async function run(limit, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'qwtabs-'));
  if (limit !== undefined) writeFileSync(join(dir, 'Local State'), JSON.stringify({performance_tuning: {active_tab_limit: limit}}));
  const proc = spawn(EXE, ['--headless=new', `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run',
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
    const open = async (n, from = 0) => { const ids = []; for (let i = 0; i < n; i++) { await ev(`await chrome.tabs.create({url:'${base}/t${from + i}',active:true})`); ids.push(`/t${from + i}`); await sleep(350); } return ids; };
    const tabs = () => ev(`return (await chrome.tabs.query({})).map(t=>({id:t.id,u:t.title,off:t.discarded,on:t.active}))`);
    // Tabs are named by title, because their id changes when they are unloaded.
    const update = (name, props) => ev(`const t=(await chrome.tabs.query({})).find(t=>t.title==='${name}');await chrome.tabs.update(t.id,${props})`);
    await fn({ev, open, tabs, update});
  } finally { const gone = new Promise(r => proc.once('exit', r)); send('Browser.close').catch(() => {}); await Promise.race([gone, sleep(6000)]); await sleep(300); try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {} }
}
const loaded = t => t.filter(x => !x.off), names = t => loaded(t).map(x => x.u).join(' ');

await Promise.all([
  run(undefined, async ({ev, open, tabs, update}) => {
    // The blank first tab isn't a web page, so it is protected and would use up one place. Replace it.
    const blank = await ev(`return (await chrome.tabs.query({}))[0].id`);
    const ids = await open(1); await ev(`await chrome.tabs.remove(${blank})`);
    ids.push(...await open(8, 1)); await sleep(2500);
    let t = await tabs();
    check('default limit is 5', loaded(t).length === 5, names(t));
    check('newest tabs stay active', ids.slice(4).every(i => !t.find(x => x.u === i).off));
    await update(ids[0], '{active:true}'); await sleep(2500); t = await tabs();
    check('returning to an inactive tab reloads it', !t.find(x => x.u === ids[0]).off && t.find(x => x.u === ids[0]).u === '/t0');
    check('limit still holds afterwards', loaded(t).length === 5 && t.find(x => x.u === ids[4]).off, names(t));
  }),
  run(2, async ({ev, open, tabs, update}) => {
    const [a] = await open(1); await update(a, '{autoDiscardable:false}');
    const [p] = await open(1, 1); await update(p, '{pinned:true}');
    const ids = await open(4, 2); await sleep(2500); const t = await tabs();
    check('kept-active tab is never unloaded', !t.find(x => x.u === a).off, names(t));
    check('pinned tab is never unloaded', !t.find(x => x.u === p).off);
    check('other tabs make room (only the visible one remains)', ids.slice(0, -1).every(i => t.find(x => x.u === i).off) && !t.find(x => x.u === ids.at(-1)).off);
  }),
  run(0, async ({open, tabs}) => { await open(9); await sleep(2500); const t = await tabs(); check('limit 0 means no limit', loaded(t).length === t.length, `${loaded(t).length}/${t.length}`); }),
]).catch(e => { console.log('ERROR', e.message); failed++; });
srv.close(); console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
